//! Only generated leaf names under docs/decisions. Hold each directory during
//! creation and use the editor's exclusive, directory-relative create.
use super::*;
use std::io::Write;

fn project(root: &Path) -> Result<PathBuf> {
    if !handle::local_directory(root) || root.parent().is_none() {
        return Err(RESTRICTED.into());
    }
    // Project paths were canonicalized on attach (without the Windows prefix).
    let actual = root.canonicalize()?;
    #[cfg(windows)]
    let expected = PathBuf::from(format!(r"\\?\{}", root.display()));
    #[cfg(not(windows))]
    let expected = root;
    if actual != expected {
        return Err(RESTRICTED.into());
    }
    Ok(actual)
}

pub(in crate::store) fn status(root: &Path, name: &str, body: &[u8]) -> Result<&'static str> {
    let root = project(root)?;
    let relative = Path::new("docs/decisions").join(name);
    let Some((file, _)) = handle::open_regular(&root, &relative)? else {
        return Ok("new");
    };
    let mut current = vec![];
    file.take(body.len() as u64 + 1).read_to_end(&mut current)?;
    Ok(if current == body { "same" } else { "different" })
}

pub(in crate::store) fn write(root: &Path, name: &str, body: &[u8]) -> Result<()> {
    if Path::new(name).file_name() != Some(name.as_ref()) {
        return Err(RESTRICTED.into());
    }
    let mut dir = project(root)?;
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
    let path = dir.join(name);
    let mut file = editing::replace::create(held.last().unwrap(), &path)?;
    if handle::verified_path(&file, &path, false)? != path {
        return Err(RESTRICTED.into());
    }
    file.write_all(body)?;
    file.sync_all()?;
    Ok(())
}
