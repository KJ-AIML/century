//! Hold the verified destination until the OS commits the staged file.
//! Startup only touches interrupted saves recorded under the desktop lock.
use super::*;
use std::io;
use std::sync::OnceLock;

static JOURNAL: OnceLock<PathBuf> = OnceLock::new();
const PREFIX: &str = ".century-save-";

pub(crate) fn recover(db: &Path) {
    let folder = JOURNAL.get_or_init(|| db.with_extension("pending-saves"));
    let Ok(entries) = fs::read_dir(folder) else {
        return;
    };
    for entry in entries.flatten() {
        if entry.file_type().is_ok_and(|ty| ty.is_file())
            && entry
                .file_name()
                .to_str()
                .is_some_and(|s| uuid::Uuid::parse_str(s).is_ok())
        {
            let _ = recover_one(&entry.path());
        }
    }
}

fn recover_one(record: &Path) -> Result<()> {
    if !record.exists() {
        return Ok(());
    }
    let (path, id): (PathBuf, String) = serde_json::from_reader(File::open(record)?.take(65536))?;
    let parent = path.parent().ok_or(RESTRICTED)?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or(RESTRICTED)?;
    let uuid = name.strip_prefix(PREFIX).ok_or(RESTRICTED)?;
    if uuid::Uuid::parse_str(uuid)?.to_string() != uuid || !handle::local_directory(parent) {
        return Err(RESTRICTED.into());
    }
    let dir = handle::hold_directory(parent)?;
    if let Some((file, actual)) = handle::open_regular(parent, Path::new(name))? {
        if actual != path || handle::identity(&file)? != id {
            return Err(REPLACED.into());
        }
        drop(file);
        remove(&dir, &path)?;
    }
    fs::remove_file(record)?;
    Ok(())
}

pub(super) fn lock(path: &Path, identity: &str) -> Result<File> {
    let mut opts = fs::OpenOptions::new();
    opts.read(true).write(true).truncate(false);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::*;
        opts.share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    let file = opts.open(path)?;
    verify(&file, path, identity)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if file.metadata()?.uid() != unsafe { libc::geteuid() } {
            return Err("Only files you own can be saved.".into());
        }
        file.try_lock()?;
    }
    Ok(file)
}

fn verify(file: &File, path: &Path, id: &str) -> Result<()> {
    if handle::identity(file)? != id || handle::verified_path(file, path, false)? != path {
        return Err(REPLACED.into());
    }
    Ok(())
}

pub(super) struct Stage<'a> {
    dir: &'a File,
    path: PathBuf,
    file: Option<File>,
    id: String,
    committed: bool,
    record: Option<PathBuf>,
}

impl<'a> Stage<'a> {
    pub(super) fn new(dir: &'a File, parent: &Path, original: &File) -> Result<Self> {
        let token = uuid::Uuid::new_v4();
        let path = parent.join(format!("{PREFIX}{token}"));
        let file = create(dir, &path)?;
        let id = handle::identity(&file)?;
        let mut stage = Self {
            dir,
            path,
            file: Some(file),
            id,
            committed: false,
            record: None,
        };
        let file = stage.file.as_ref().unwrap();
        verify(file, &stage.path, &stage.id)?;
        prepare(original, file, &stage.path)?;
        if let Some(folder) = JOURNAL.get() {
            // An offline project must not block saves to other projects.
            fs::create_dir_all(folder)?;
            let record = folder.join(token.to_string());
            let mut out = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&record)?;
            stage.record = Some(record);
            serde_json::to_writer(&mut out, &(&stage.path, &stage.id))?;
            out.sync_all()?;
        }
        Ok(stage)
    }

    pub(super) fn identity(&self) -> String {
        self.id.clone()
    }

    pub(super) fn write(&mut self, bytes: &[u8], _perms: fs::Permissions) -> Result<()> {
        let file = self.file.as_mut().unwrap();
        file.write_all(bytes)?;
        #[cfg(unix)]
        file.set_permissions(_perms)?;
        file.sync_all()?;
        Ok(())
    }

    pub(super) fn commit(mut self, target: &Path, original: &File, id: &str) -> Result<()> {
        verify(original, target, id)?;
        verify(self.file.as_ref().unwrap(), &self.path, &self.id)?;
        // ReplaceFileW needs exclusive access to the replacement. The original
        // remains open without write sharing, but with delete sharing.
        drop(self.file.take());
        replace(self.dir, &self.path, target)?;
        self.committed = true;
        Ok(())
    }
}

impl Drop for Stage<'_> {
    fn drop(&mut self) {
        drop(self.file.take());
        if !self.committed && remove(self.dir, &self.path).is_err() {
            return;
        }
        if let Some(record) = self.record.take() {
            let _ = fs::remove_file(record);
        }
    }
}

#[cfg(windows)]
pub(in crate::store::card_tools::workspace) fn create(_: &File, path: &Path) -> Result<File> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_SHARE_READ;
    Ok(fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        .share_mode(FILE_SHARE_READ)
        .open(path)?)
}

#[cfg(windows)]
fn wide(path: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    path.as_os_str().encode_wide().chain([0]).collect()
}

#[cfg(windows)]
fn prepare(original: &File, tmp: &File, path: &Path) -> Result<()> {
    use std::os::windows::{fs::MetadataExt, io::AsRawHandle};
    use std::ptr::null_mut;
    use windows_sys::Win32::{
        Foundation::LocalFree,
        Security::{Authorization::*, *},
        Storage::FileSystem::*,
    };
    fn owner(file: &File) -> Result<Vec<u8>> {
        let mut owner = null_mut();
        let mut descriptor = null_mut();
        // The SID lives inside the descriptor allocated by GetSecurityInfo.
        unsafe {
            let status = GetSecurityInfo(
                file.as_raw_handle(),
                SE_FILE_OBJECT,
                OWNER_SECURITY_INFORMATION,
                &mut owner,
                null_mut(),
                null_mut(),
                null_mut(),
                &mut descriptor,
            );
            if status != 0 {
                return Err(io::Error::from_raw_os_error(status as i32).into());
            }
            let bytes = if owner.is_null() {
                vec![]
            } else {
                std::slice::from_raw_parts(owner.cast::<u8>(), GetLengthSid(owner) as usize)
                    .to_vec()
            };
            LocalFree(descriptor);
            if bytes.is_empty() {
                return Err(RESTRICTED.into());
            }
            Ok(bytes)
        }
    }
    if owner(original)? != owner(tmp)? {
        return Err("Cannot preserve the file owner.".into());
    }
    let attributes = original.metadata()?.file_attributes()
        & (FILE_ATTRIBUTE_HIDDEN
            | FILE_ATTRIBUTE_SYSTEM
            | FILE_ATTRIBUTE_ARCHIVE
            | FILE_ATTRIBUTE_NOT_CONTENT_INDEXED);
    if attributes != 0 && unsafe { SetFileAttributesW(wide(path).as_ptr(), attributes) } == 0 {
        return Err(io::Error::last_os_error().into());
    }
    Ok(())
}

#[cfg(windows)]
fn replace(_: &File, tmp: &Path, target: &Path) -> Result<()> {
    use std::ptr::null;
    use windows_sys::Win32::Storage::FileSystem::ReplaceFileW;
    // No IGNORE_MERGE_ERRORS or IGNORE_ACL_ERRORS: a failed merge must fail the save.
    if unsafe {
        ReplaceFileW(
            wide(target).as_ptr(),
            wide(tmp).as_ptr(),
            null(),
            0,
            null(),
            null(),
        )
    } == 0
    {
        return Err(io::Error::last_os_error().into());
    }
    Ok(())
}

#[cfg(windows)]
fn remove(_: &File, path: &Path) -> Result<()> {
    Ok(fs::remove_file(path)?)
}

#[cfg(unix)]
fn leaf(path: &Path) -> Result<std::ffi::CString> {
    use std::os::unix::ffi::OsStrExt;
    Ok(std::ffi::CString::new(
        path.file_name().ok_or(RESTRICTED)?.as_bytes(),
    )?)
}

#[cfg(unix)]
pub(in crate::store::card_tools::workspace) fn create(dir: &File, path: &Path) -> Result<File> {
    use std::os::fd::{AsRawFd, FromRawFd};
    let fd = unsafe {
        libc::openat(
            dir.as_raw_fd(),
            leaf(path)?.as_ptr(),
            libc::O_RDWR | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o600 as libc::c_int,
        )
    };
    if fd < 0 {
        return Err(io::Error::last_os_error().into());
    }
    Ok(unsafe { File::from_raw_fd(fd) })
}

#[cfg(unix)]
fn prepare(original: &File, tmp: &File, _: &Path) -> Result<()> {
    use std::os::{fd::AsRawFd, unix::fs::MetadataExt};
    let meta = original.metadata()?;
    if meta.gid() != tmp.metadata()?.gid()
        && unsafe { libc::fchown(tmp.as_raw_fd(), meta.uid(), meta.gid()) } != 0
    {
        return Err(io::Error::last_os_error().into());
    }
    Ok(())
}

#[cfg(unix)]
fn replace(dir: &File, tmp: &Path, target: &Path) -> Result<()> {
    use std::os::fd::AsRawFd;
    let fd = dir.as_raw_fd();
    if unsafe { libc::renameat(fd, leaf(tmp)?.as_ptr(), fd, leaf(target)?.as_ptr()) } != 0 {
        return Err(io::Error::last_os_error().into());
    }
    Ok(())
}

#[cfg(unix)]
fn remove(dir: &File, path: &Path) -> Result<()> {
    use std::os::fd::AsRawFd;
    if unsafe { libc::unlinkat(dir.as_raw_fd(), leaf(path)?.as_ptr(), 0) } != 0 {
        return Err(io::Error::last_os_error().into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn editor_recovery_requires_the_recorded_identity_and_name() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let path = root.join(format!("{PREFIX}{}", uuid::Uuid::new_v4()));
        let record = root.join("save.json");
        fs::write(&path, "temporary").unwrap();
        let id = handle::identity(&File::open(&path).unwrap()).unwrap();
        let record_file =
            |id: &str| fs::write(&record, serde_json::to_vec(&(&path, id)).unwrap()).unwrap();
        record_file("wrong");
        assert!(recover_one(&record).is_err());
        assert!(path.exists());
        record_file(&id);
        recover_one(&record).unwrap();
        assert!(!path.exists() && !record.exists());
    }

    #[test]
    fn editor_busy_target_and_failed_commit_leave_no_temp() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let path = root.join("locked.txt");
        fs::write(&path, "unchanged").unwrap();
        let mut project = ProjectFiles::new(Some(root.clone())).unwrap();
        let id = handle::identity(&File::open(&path).unwrap()).unwrap();
        let locked = lock(&path, &id).unwrap();
        assert!(project
            .replace_text("locked.txt", None, &digest(b"unchanged"), "other")
            .is_err());
        let dir = handle::hold_directory(&root).unwrap();
        let mut stage = Stage::new(&dir, &root, &locked).unwrap();
        stage
            .write(b"new", locked.metadata().unwrap().permissions())
            .unwrap();
        assert!(stage.commit(&path, &locked, "wrong").is_err());
        drop(locked);
        assert_eq!(fs::read_to_string(&path).unwrap(), "unchanged");
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1);
    }

    // A self-relative descriptor has independent owner and DACL offsets. Never
    // index one descriptor with an offset or ACE size read from another.
    #[cfg(windows)]
    #[derive(Debug, PartialEq)]
    struct Access<'a> {
        control: u16,
        owner: &'a [u8],
        revision: u8,
        entries: Vec<&'a [u8]>,
    }

    #[cfg(windows)]
    fn access(data: &[u8]) -> Option<Access<'_>> {
        fn word(bytes: &[u8]) -> Option<usize> {
            Some(u32::from_le_bytes(bytes.try_into().ok()?) as usize)
        }
        let header = data.get(..20)?;
        let control = u16::from_le_bytes([header[2], header[3]]);
        if header[0] != 1 || control & 0x8004 != 0x8004 {
            return None; // Require a self-relative descriptor with a DACL.
        }
        let owner_offset = word(&header[4..8])?;
        let acl_offset = word(&header[16..20])?;
        if owner_offset < 20 || acl_offset < 20 {
            return None;
        }
        let sid = data.get(owner_offset..)?;
        let owner = sid.get(..8 + 4 * usize::from(*sid.get(1)?))?;
        let acl = data.get(acl_offset..)?;
        let head = acl.get(..8)?;
        let size = usize::from(u16::from_le_bytes([head[2], head[3]]));
        let count = u16::from_le_bytes([head[4], head[5]]);
        let mut remaining = acl.get(8..size)?;
        let mut entries = Vec::new();
        for _ in 0..count {
            let ace = remaining.get(..4)?;
            let len = usize::from(u16::from_le_bytes([ace[2], ace[3]]));
            if len < 4 || len % 4 != 0 {
                return None;
            }
            entries.push(remaining.get(..len)?);
            remaining = remaining.get(len..)?;
        }
        Some(Access {
            control,
            owner,
            revision: head[0],
            entries,
        })
    }

    #[cfg(windows)]
    #[test]
    fn editor_windows_descriptor_respects_acl_and_ace_lengths() {
        let mut descriptor = [0u8; 44];
        descriptor[..8].copy_from_slice(&[1, 0, 4, 128, 20, 0, 0, 0]);
        descriptor[16] = 28;
        descriptor[20] = 1;
        descriptor[28..36].copy_from_slice(&[2, 0, 16, 0, 1, 0, 0, 0]);
        descriptor[38] = 8;
        assert_eq!(access(&descriptor).unwrap().entries.len(), 1);
        for end in 0..descriptor.len() {
            assert!(access(&descriptor[..end]).is_none());
        }
        for (index, value) in [(38, 0), (38, 12), (30, 12), (32, 2), (21, 255), (16, 255)] {
            let mut invalid = descriptor;
            invalid[index] = value;
            assert!(access(&invalid).is_none());
        }
    }

    #[cfg(windows)]
    #[test]
    fn editor_windows_preserves_creation_time_hidden_and_alternate_stream() {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::{SetFileAttributesW, FILE_ATTRIBUTE_HIDDEN};
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let path = root.join("note.txt");
        fs::write(&path, "before").unwrap();
        // Freeze this temporary file's inherited permissions as explicit ACEs.
        // Otherwise Windows may re-inherit a different set from the runner's
        // temp folder during replacement. A protected DACL must survive exactly.
        let protected = std::process::Command::new("icacls.exe")
            .arg(&path)
            .arg("/inheritance:d")
            .output()
            .unwrap();
        assert!(protected.status.success(), "icacls failed: {protected:?}");
        let stream = root.join("note.txt:fixture");
        fs::write(&stream, "retained").unwrap();
        assert_ne!(
            unsafe { SetFileAttributesW(wide(&path).as_ptr(), FILE_ATTRIBUTE_HIDDEN) },
            0
        );
        let security = || {
            use windows_sys::Win32::Security::{
                GetFileSecurityW, DACL_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION,
            };
            let flags = OWNER_SECURITY_INFORMATION | DACL_SECURITY_INFORMATION;
            let mut needed = 0;
            unsafe {
                GetFileSecurityW(
                    wide(&path).as_ptr(),
                    flags,
                    std::ptr::null_mut(),
                    0,
                    &mut needed,
                );
                assert!(needed > 0);
                let mut data = vec![0u8; needed as usize];
                assert_ne!(
                    GetFileSecurityW(
                        wide(&path).as_ptr(),
                        flags,
                        data.as_mut_ptr().cast(),
                        needed,
                        &mut needed
                    ),
                    0
                );
                assert!(needed as usize <= data.len());
                data.truncate(needed as usize);
                data
            }
        };
        let original_security = security();
        let before = path.metadata().unwrap();
        let mut project = ProjectFiles::new(Some(root.clone())).unwrap();
        project
            .replace_text("note.txt", None, &digest(b"before"), "after")
            .unwrap();
        let after = path.metadata().unwrap();
        assert_eq!(before.creation_time(), after.creation_time());
        let after_security = security();
        let original = access(&original_security).expect("invalid original security descriptor");
        let saved = access(&after_security).expect("invalid saved security descriptor");
        assert_ne!(original.control & 0x1000, 0, "expected a protected DACL");
        assert_eq!(saved, original, "owner or access rules changed");
        assert_ne!(after.file_attributes() & FILE_ATTRIBUTE_HIDDEN, 0);
        assert_eq!(fs::read_to_string(&stream).unwrap(), "retained");
        assert_eq!(fs::read_to_string(&path).unwrap(), "after");
        assert_eq!(fs::read_dir(root).unwrap().count(), 1);
    }
}
