use super::{handle, Result};
use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::path::{Component, Path, PathBuf};

const UNVERIFIED: &str = "Could not safely identify this checkout's Git exclusion file.";

// Resolve Git's optional relative pointers lexically. Never follow a junction
// or query a network path to find out where a pointer leads.
fn pointer(base: &Path, raw: &str) -> Result<PathBuf> {
    let raw = raw.trim_end_matches(['\r', '\n']);
    if raw.is_empty() || raw.chars().any(char::is_control) {
        return Err(UNVERIFIED.into());
    }
    let raw = Path::new(raw);
    let mut path = if raw.is_absolute() {
        if !handle::local_directory(raw) {
            return Err(UNVERIFIED.into());
        }
        raw.ancestors().last().ok_or(UNVERIFIED)?.canonicalize()?
    } else {
        base.to_owned()
    };
    for part in raw.components() {
        match part {
            Component::Normal(name) => {
                if name
                    .to_str()
                    .ok_or(UNVERIFIED)?
                    .contains([':', '<', '>', '"', '|', '?', '*'])
                {
                    return Err(UNVERIFIED.into());
                }
                path.push(name);
            }
            Component::ParentDir if path.pop() => {}
            Component::CurDir => {}
            Component::Prefix(_) | Component::RootDir if raw.is_absolute() => {}
            _ => return Err(UNVERIFIED.into()),
        }
    }
    if !handle::local_directory(&path) {
        return Err(UNVERIFIED.into());
    }
    #[cfg(windows)]
    if path.as_os_str().to_string_lossy().contains('~') {
        return handle::expand_git_short_name(&path);
    }
    #[cfg(target_os = "macos")]
    if raw.is_absolute() {
        for link in ["/var", "/tmp", "/etc"] {
            if let Ok(rest) = path.strip_prefix(link) {
                let mut private = PathBuf::from("/private").join(link.trim_start_matches('/'));
                if !rest.as_os_str().is_empty() {
                    private.push(rest);
                }
                return Ok(private);
            }
        }
    }
    Ok(path)
}

fn read_pointer(file: File) -> Result<String> {
    let mut value = String::new();
    file.take(32_769).read_to_string(&mut value)?;
    if value.len() > 32_768 {
        return Err(UNVERIFIED.into());
    }
    Ok(value)
}

fn same_path(left: &Path, right: &Path) -> bool {
    left == right || (cfg!(windows) && left.as_os_str().eq_ignore_ascii_case(right.as_os_str()))
}

pub(super) fn named_source(root: &Path, relative: &Path) -> Result<Option<(File, PathBuf)>> {
    let opened = handle::open_regular(root, relative)?;
    if let Some((_, actual)) = &opened {
        if !same_path(actual, &root.join(relative)) {
            return Err(UNVERIFIED.into());
        }
    }
    Ok(opened)
}

// Open only fixed Git administrative filenames and check every parent,
// including the ones outside the attached worktree, for reparse points.
fn admin_file(path: &Path) -> Result<Option<(File, PathBuf)>> {
    let volume = path.ancestors().last().ok_or(UNVERIFIED)?;
    named_source(volume, path.strip_prefix(volume)?)
}

fn admin_pointer(admin: &Path, name: &str) -> Result<PathBuf> {
    let (file, _) = admin_file(&admin.join(name))?.ok_or(UNVERIFIED)?;
    pointer(admin, &read_pointer(file)?)
}

pub(super) fn repository_file(root: &Path) -> Result<Option<(File, PathBuf)>> {
    let dot_git = root.join(".git");
    match fs::symlink_metadata(&dot_git) {
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(e.into()),
        Ok(meta) if handle::reparse(&meta) => return Err(UNVERIFIED.into()),
        Ok(meta) if meta.is_dir() => return named_source(root, Path::new(".git/info/exclude")),
        Ok(_) => {}
    }
    let (file, _) = named_source(root, Path::new(".git"))?.ok_or(UNVERIFIED)?;
    let reference = read_pointer(file)?;
    let admin = pointer(root, reference.strip_prefix("gitdir: ").ok_or(UNVERIFIED)?)?;

    // A submodule can use its containing checkout's .git/modules directory.
    if root.ancestors().skip(1).any(|ancestor| {
        admin
            .strip_prefix(ancestor.join(".git/modules"))
            .is_ok_and(|name| !name.as_os_str().is_empty())
    }) {
        return admin_file(&admin.join("info/exclude"));
    }

    // A linked worktree has a two-way relationship and a shared Git directory.
    // Verify both before reading exactly 'info/exclude' from that directory.
    let worktrees = admin.parent().ok_or(UNVERIFIED)?;
    let common = worktrees.parent().ok_or(UNVERIFIED)?;
    if worktrees.file_name().and_then(|name| name.to_str()) != Some("worktrees")
        || !same_path(&admin_pointer(&admin, "gitdir")?, &dot_git)
        || !same_path(&admin_pointer(&admin, "commondir")?, common)
    {
        return Err(UNVERIFIED.into());
    }
    admin_file(&common.join("info/exclude"))
}
