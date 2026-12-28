//! Only generated leaf names under docs/decisions. Hold the destination while
//! staging bytes and publish a complete file without replacing existing work.
use super::*;
use std::io::Write;

#[cfg(windows)]
fn windows_path(path: &Path) -> String {
    let text = path.to_string_lossy().replace('/', "\\");
    text.trim_start_matches(r"\\?\")
        .trim_end_matches('\\')
        .to_lowercase()
}

fn project(root: &Path) -> Result<PathBuf> {
    if !handle::local_directory(root) || root.parent().is_none() {
        return Err(RESTRICTED.into());
    }
    let actual = root.canonicalize()?;
    #[cfg(windows)]
    {
        if windows_path(&actual) != windows_path(root) {
            return Err(RESTRICTED.into());
        }
        for path in actual.ancestors() {
            if handle::reparse(&fs::symlink_metadata(path)?) {
                return Err(RESTRICTED.into());
            }
        }
    }
    #[cfg(unix)]
    if actual != root {
        return Err(RESTRICTED.into());
    }
    Ok(actual)
}

fn check_leaf(name: &str) -> Result<()> {
    if Path::new(name).file_name() != Some(name.as_ref())
        || !name.ends_with(".md")
        || name.contains([':', '\\', '/'])
    {
        return Err(RESTRICTED.into());
    }
    Ok(())
}

pub(in crate::store) fn status(root: &Path, name: &str, body: &[u8]) -> Result<&'static str> {
    check_leaf(name)?;
    let root = project(root)?;
    let mut parent = root.clone();
    for leaf in ["docs", "decisions"] {
        parent.push(leaf);
        match fs::symlink_metadata(&parent) {
            Ok(meta) if meta.is_dir() && !handle::reparse(&meta) => (),
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok("new"),
            _ => return Err(RESTRICTED.into()),
        }
    }
    let relative = Path::new("docs/decisions").join(name);
    let Some((file, _)) = handle::open_regular(&root, &relative)? else {
        return Ok("new");
    };
    let mut current = vec![];
    file.take(body.len() as u64 + 1).read_to_end(&mut current)?;
    Ok(if current == body { "same" } else { "different" })
}

pub(in crate::store) fn write(root: &Path, name: &str, body: &[u8]) -> Result<()> {
    check_leaf(name)?;
    let mut dir = project(root)?;
    #[cfg(windows)]
    let mut held = {
        // No FILE_SHARE_DELETE on any ancestor: a junction cannot be swapped
        // into the path while the Windows temp file is being published.
        let mut guards = vec![];
        for path in dir.ancestors().collect::<Vec<_>>().into_iter().rev() {
            guards.push(handle::hold_directory(path)?);
        }
        guards
    };
    #[cfg(unix)]
    let mut held = vec![handle::hold_directory(&dir)?];
    for leaf in ["docs", "decisions"] {
        dir.push(leaf);
        #[cfg(unix)]
        let created = {
            use std::os::fd::AsRawFd;
            let child = std::ffi::CString::new(leaf)?;
            // SAFETY: the parent stays open and the child is a fixed C string.
            if unsafe { libc::mkdirat(held.last().unwrap().as_raw_fd(), child.as_ptr(), 0o755) }
                == 0
            {
                Ok(())
            } else {
                Err(std::io::Error::last_os_error())
            }
        };
        #[cfg(windows)]
        let created = fs::create_dir(&dir);
        if let Err(e) = created {
            if e.kind() != ErrorKind::AlreadyExists {
                return Err(e.into());
            }
        }
        held.push(handle::hold_directory(&dir)?);
    }
    publish(held.last().unwrap(), &dir, name, body)
}

#[cfg(windows)]
fn publish(_: &File, dir: &Path, name: &str, body: &[u8]) -> Result<()> {
    let mut tmp = tempfile::NamedTempFile::new_in(dir)?;
    if handle::verified_path(tmp.as_file(), tmp.path(), false)? != tmp.path() {
        return Err(RESTRICTED.into());
    }
    tmp.write_all(body)?;
    tmp.as_file().sync_all()?;
    tmp.persist_noclobber(dir.join(name))?;
    Ok(())
}

#[cfg(unix)]
fn publish(parent: &File, dir: &Path, name: &str, body: &[u8]) -> Result<()> {
    use std::ffi::CString;
    use std::os::fd::{AsRawFd, FromRawFd};
    let fd = parent.as_raw_fd();
    let tmp = format!(".century-{}.tmp", uuid::Uuid::new_v4());
    let staged = CString::new(tmp.as_str())?;
    let target = CString::new(name)?;
    // SAFETY: all operations use the held directory and single-component
    // C strings. The descriptor returned by openat has exactly one owner.
    let raw = unsafe {
        libc::openat(
            fd,
            staged.as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o644 as libc::c_int,
        )
    };
    if raw < 0 {
        return Err(std::io::Error::last_os_error().into());
    }
    let mut file = unsafe { File::from_raw_fd(raw) };
    let result = (|| -> Result<()> {
        file.write_all(body)?;
        file.sync_all()?;
        let path = dir.join(&tmp);
        if handle::verified_path(&file, &path, false)? != path {
            return Err(RESTRICTED.into());
        }
        #[cfg(target_vendor = "apple")]
        let rc = unsafe {
            libc::renameatx_np(fd, staged.as_ptr(), fd, target.as_ptr(), libc::RENAME_EXCL)
        };
        #[cfg(all(target_os = "linux", target_env = "gnu"))]
        let rc = unsafe {
            libc::renameat2(
                fd,
                staged.as_ptr(),
                fd,
                target.as_ptr(),
                libc::RENAME_NOREPLACE,
            )
        };
        #[cfg(not(any(target_vendor = "apple", all(target_os = "linux", target_env = "gnu"))))]
        let rc = unsafe { libc::linkat(fd, staged.as_ptr(), fd, target.as_ptr(), 0) };
        if rc != 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok(())
    })();
    if result.is_err()
        || !cfg!(any(
            target_vendor = "apple",
            all(target_os = "linux", target_env = "gnu")
        ))
    {
        unsafe {
            libc::unlinkat(fd, staged.as_ptr(), 0);
        }
    }
    result
}
