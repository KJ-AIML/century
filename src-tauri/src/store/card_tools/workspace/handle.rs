use super::{Result, RESTRICTED};
use std::fs::{self, File, OpenOptions};
#[cfg(windows)]
use std::io;
use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

#[cfg(windows)]
pub(super) fn local_directory(path: &Path) -> bool {
    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
    let full = path.as_os_str().to_string_lossy();
    let local = full.strip_prefix(r"\\?\").unwrap_or(&full);
    let bytes = local.as_bytes();
    if bytes.len() < 3
        || !bytes[0].is_ascii_alphabetic()
        || bytes[1] != b':'
        || !matches!(bytes[2], b'\\' | b'/')
    {
        return false;
    }
    let drive = [bytes[0] as u16, b':' as u16, b'\\' as u16, 0];
    // Only removable, fixed and RAM drives. Even a drive with a letter can
    // be a network mapping; never prompt the OS to access a remote share.
    if !matches!(unsafe { GetDriveTypeW(drive.as_ptr()) }, 2 | 3 | 6) {
        return false;
    }
    if let Some(win) = std::env::var_os("SystemRoot") {
        let local = local.replace('/', "\\").to_lowercase();
        let win = win.to_string_lossy().trim_end_matches('\\').to_lowercase();
        if local == win
            || local
                .strip_prefix(&win)
                .is_some_and(|s| s.starts_with('\\'))
        {
            return false;
        }
    }
    true
}

#[cfg(not(windows))]
pub(super) fn local_directory(path: &Path) -> bool {
    path.is_absolute()
        && !["/proc", "/dev", "/sys", "/etc"]
            .iter()
            .any(|dir| path.starts_with(dir))
}

pub(super) fn reparse(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
        meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        meta.file_type().is_symlink()
    }
}

pub(super) fn open_regular(root: &Path, relative: &Path) -> Result<Option<(File, PathBuf)>> {
    let mut candidate = root.to_owned();
    let mut pieces = relative.components().peekable();
    while let Some(piece) = pieces.next() {
        let Component::Normal(name) = piece else {
            return Err(RESTRICTED.into());
        };
        candidate.push(name);
        let meta = match fs::symlink_metadata(&candidate) {
            Ok(meta) => meta,
            Err(e) if e.kind() == ErrorKind::NotFound || e.kind() == ErrorKind::NotADirectory => {
                return Ok(None)
            }
            Err(e) => return Err(e.into()),
        };
        if reparse(&meta) {
            return Err(RESTRICTED.into());
        }
        if pieces.peek().is_some() && !meta.is_dir() {
            return Ok(None);
        }
        if pieces.peek().is_none() && !meta.is_file() {
            return Err(RESTRICTED.into());
        }
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ, FILE_SHARE_WRITE,
        };
        options
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(&candidate)?;
    let actual = verified_path(&file, &candidate, false)?;
    if !actual.starts_with(root) || actual == root {
        return Err(RESTRICTED.into());
    }
    Ok(Some((file, actual)))
}

#[cfg(windows)]
pub(super) fn verified_path(file: &File, _hint: &Path, directory: bool) -> Result<PathBuf> {
    use std::ffi::OsString;
    use std::os::windows::{ffi::OsStringExt, io::AsRawHandle};
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, GetFinalPathNameByHandleW, BY_HANDLE_FILE_INFORMATION,
        FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
    };
    let handle = file.as_raw_handle();
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(handle, &mut info) } == 0 {
        return Err(io::Error::last_os_error().into());
    }
    if (!directory && info.nNumberOfLinks != 1)
        || ((info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) != directory
        || (info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0
    {
        return Err(RESTRICTED.into());
    }
    // Validate the actual open handle. A rename or junction swap between a
    // path check and open must never cause an unrelated file to be read.
    let length = unsafe { GetFinalPathNameByHandleW(handle, std::ptr::null_mut(), 0, 0) };
    if length == 0 || length > 32768 {
        return Err(RESTRICTED.into());
    }
    let mut name = vec![0u16; length as usize + 1];
    let written =
        unsafe { GetFinalPathNameByHandleW(handle, name.as_mut_ptr(), name.len() as u32, 0) };
    if written == 0 || written as usize >= name.len() {
        return Err(RESTRICTED.into());
    }
    Ok(OsString::from_wide(&name[..written as usize]).into())
}

#[cfg(unix)]
pub(super) fn verified_path(file: &File, hint: &Path, directory: bool) -> Result<PathBuf> {
    use std::os::unix::fs::MetadataExt;
    let meta = file.metadata()?;
    if (directory && !meta.is_dir()) || (!directory && (!meta.is_file() || meta.nlink() != 1)) {
        return Err(RESTRICTED.into());
    }
    #[cfg(target_os = "linux")]
    let actual = {
        use std::os::fd::AsRawFd;
        fs::read_link(format!("/proc/self/fd/{}", file.as_raw_fd()))?
    };
    #[cfg(not(target_os = "linux"))]
    let actual = hint.canonicalize()?;
    let named = fs::symlink_metadata(hint)?;
    if named.ino() != meta.ino() || named.dev() != meta.dev() {
        return Err(RESTRICTED.into());
    }
    Ok(actual)
}

/// A stable identity for an opened file (volume + file index, or device + inode), so a
/// selection made in the picker can tell when the path now names a different file.
#[cfg(windows)]
pub(super) fn identity(file: &File) -> Result<String> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    if unsafe { GetFileInformationByHandle(file.as_raw_handle(), &mut info) } == 0 {
        return Err(io::Error::last_os_error().into());
    }
    Ok(format!(
        "{:x}:{:x}{:08x}",
        info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow
    ))
}

#[cfg(unix)]
pub(super) fn identity(file: &File) -> Result<String> {
    use std::os::unix::fs::MetadataExt;
    let meta = file.metadata()?;
    Ok(format!("{:x}:{:x}", meta.dev(), meta.ino()))
}

// Git may record a local Windows 8.3 spelling. Expand it using the actual
// handles, holding each parent and refusing to follow any reparse point.
#[cfg(windows)]
pub(super) fn expand_git_short_name(path: &Path) -> Result<PathBuf> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES,
        FILE_SHARE_READ,
    };
    let volume = path.ancestors().last().ok_or(RESTRICTED)?;
    let mut resolved = volume.to_owned();
    let mut handles = Vec::new();
    let mut parts = path.strip_prefix(volume)?.components().peekable();
    while let Some(part) = parts.next() {
        let Component::Normal(name) = part else {
            return Err(RESTRICTED.into());
        };
        let candidate = resolved.join(name);
        let handle = OpenOptions::new()
            .access_mode(FILE_READ_ATTRIBUTES)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS)
            .open(&candidate)?;
        let directory = handle.metadata()?.is_dir();
        let actual = verified_path(&handle, &candidate, directory)?;
        if actual.parent() != Some(resolved.as_path()) || (!directory && parts.peek().is_some()) {
            return Err(RESTRICTED.into());
        }
        resolved = actual;
        handles.push(handle);
    }
    if !local_directory(&resolved) {
        return Err(RESTRICTED.into());
    }
    Ok(resolved)
}

pub(super) fn child_directories(root: &Path, relative: &Path) -> Result<Vec<String>> {
    let mut current = root.to_owned();
    let mut directories = Vec::new();
    for part in relative.components() {
        let Component::Normal(name) = part else {
            return Err(RESTRICTED.into());
        };
        current.push(name);
        let meta = fs::symlink_metadata(&current)?;
        if !meta.is_dir() || reparse(&meta) {
            return Err(RESTRICTED.into());
        }
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(windows)]
        {
            use std::os::windows::fs::OpenOptionsExt;
            use windows_sys::Win32::Storage::FileSystem::{
                FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_READ,
            };
            options
                .share_mode(FILE_SHARE_READ)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT);
        }
        let handle = options.open(&current)?;
        if verified_path(&handle, &current, true)? != current {
            return Err(RESTRICTED.into());
        }
        // Hold each real directory while enumerating its immediate children.
        directories.push(handle);
    }
    #[cfg(target_os = "linux")]
    let current = {
        use std::os::fd::AsRawFd;
        PathBuf::from(format!(
            "/proc/self/fd/{}",
            directories.last().ok_or(RESTRICTED)?.as_raw_fd()
        ))
    };
    let mut names = Vec::new();
    for entry in fs::read_dir(current)?.take(512) {
        let entry = entry?;
        if entry.file_type()?.is_dir() {
            if let Ok(name) = entry.file_name().into_string() {
                names.push(name);
            }
        }
    }
    names.sort();
    Ok(names)
}

#[cfg(windows)]
pub(super) fn reveal(path: &Path) -> Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED,
    };
    use windows_sys::Win32::UI::Shell::{ILCreateFromPathW, ILFree, SHOpenFolderAndSelectItems};
    let text = path.to_str().ok_or("The path is not valid Unicode.")?;
    let display = Path::new(text.strip_prefix(r"\\?\").unwrap_or(text));
    let path: Vec<u16> = display.as_os_str().encode_wide().chain(Some(0)).collect();
    // Selecting an item via the Shell API never executes it and does not
    // interpret the path as command-line arguments.
    let hr = unsafe { CoInitializeEx(std::ptr::null(), COINIT_APARTMENTTHREADED as u32) };
    // A Tauri worker may already have initialized a different apartment.
    if hr < 0 && hr != 0x80010106u32 as i32 {
        return Err("Windows could not open the project folder.".into());
    }
    let item = unsafe { ILCreateFromPathW(path.as_ptr()) };
    let shown = if item.is_null() {
        false
    } else {
        let result = unsafe { SHOpenFolderAndSelectItems(item, 0, std::ptr::null(), 0) };
        unsafe { ILFree(item) };
        result >= 0
    };
    if hr >= 0 {
        unsafe { CoUninitialize() };
    }
    if !shown {
        return Err("Windows could not select this item in Explorer.".into());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub(super) fn reveal(path: &Path) -> Result<()> {
    let status = std::process::Command::new("/usr/bin/open")
        .arg("-R")
        .arg(path)
        .status()
        .map_err(|e| format!("macOS could not open Finder: {e}"))?;
    if !status.success() {
        return Err("macOS could not reveal this item in Finder.".into());
    }
    Ok(())
}

#[cfg(all(not(windows), not(target_os = "macos")))]
pub(super) fn reveal(path: &Path) -> Result<()> {
    let target = path.parent().unwrap_or(path);
    let status = std::process::Command::new("xdg-open")
        .arg(target)
        .status()
        .map_err(|e| format!("Could not open the project folder: {e}"))?;
    if !status.success() {
        return Err("Could not open the project folder.".into());
    }
    Ok(())
}

// Keep the destination directory open through the same-directory rename.
pub(super) fn hold_directory(path: &Path) -> Result<File> {
    let mut opts = OpenOptions::new();
    opts.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ, FILE_SHARE_WRITE,
        };
        opts.access_mode(FILE_READ_ATTRIBUTES)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW);
    }
    let file = opts.open(path)?;
    if verified_path(&file, path, true)? != path {
        return Err(RESTRICTED.into());
    }
    Ok(file)
}
