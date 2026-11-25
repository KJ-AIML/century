//! Optional per-session git worktrees. Each session gets its own branch and checkout
//! beside the project folder, so parallel agents never edit the same files.
use std::path::{Path, PathBuf};
use std::process::Command;

/// Lowercase letters, digits and single dashes; never empty.
pub(super) fn slug(name: &str) -> String {
    let mut out = String::new();
    for ch in name.chars().flat_map(char::to_lowercase) {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let out = out.trim_end_matches('-').chars().take(40).collect::<String>();
    if out.is_empty() { "session".into() } else { out }
}

/// Where the worktree for `label` lives: `<parent>/<repo>.century-worktrees/<label>`,
/// outside the repository so it never shows up as untracked files.
pub(super) fn plan(repo: &Path, label: &str) -> Result<(PathBuf, String), String> {
    let folder = repo
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("The project folder has no name to place worktrees beside.")?;
    let parent = repo.parent().ok_or("The project folder has no parent folder for worktrees.")?;
    let path = parent.join(format!("{folder}.century-worktrees")).join(label);
    Ok((path, format!("century/{label}")))
}

fn git(repo: &Path, args: &[&str]) -> Result<String, String> {
    let mut command = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flash from the GUI app
    }
    let output = command
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .map_err(|e| format!("Git is needed for a session worktree: {e}"))?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
    } else {
        Err(format!(
            "git {} failed: {}",
            args.first().copied().unwrap_or(""),
            String::from_utf8_lossy(&output.stderr).trim()
        ))
    }
}

/// Create a new branch from the project's current HEAD in its own worktree.
pub(super) fn create(repo: &Path, label: &str) -> Result<(PathBuf, String), String> {
    if git(repo, &["rev-parse", "--is-inside-work-tree"]).as_deref() != Ok("true") {
        return Err("A session worktree needs the project folder to be a git repository.".into());
    }
    git(repo, &["rev-parse", "--verify", "HEAD"])
        .map_err(|_| "Make a first commit before giving sessions their own worktrees.".to_string())?;
    let (path, branch) = plan(repo, label)?;
    if path.exists() {
        return Err(format!("{} already exists.", path.display()));
    }
    let target = path.to_string_lossy().into_owned();
    git(repo, &["worktree", "add", "-b", &branch, &target, "HEAD"])?;
    Ok((path, branch))
}

/// Best-effort rollback when session creation fails after creating a worktree.
pub(super) fn remove(repo: &Path, path: &Path, branch: &str) {
    let target = path.to_string_lossy().into_owned();
    if git(repo, &["worktree", "remove", "--force", &target]).is_err() && path.exists() {
        let _ = std::fs::remove_dir_all(path);
        let _ = git(repo, &["worktree", "prune"]);
    }
    let _ = git(repo, &["branch", "-D", branch]);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slugs_are_safe_branch_and_folder_names() {
        assert_eq!(slug("Claude · Lead"), "claude-lead");
        assert_eq!(slug("  ¿¿  "), "session");
        assert_eq!(slug("Codex/Builder #2"), "codex-builder-2");
        let (path, branch) = plan(Path::new("C:/work/shop"), "claude-lead-1a2b").unwrap();
        assert_eq!(branch, "century/claude-lead-1a2b");
        assert!(path.ends_with(Path::new("shop.century-worktrees/claude-lead-1a2b")));
    }

    #[test]
    fn creates_a_branch_worktree_beside_the_repository() {
        let dir = tempfile::TempDir::new().unwrap();
        let repo = dir.path().join("shop");
        std::fs::create_dir(&repo).unwrap();
        if Command::new("git").arg("--version").output().is_err() {
            return; // git is not installed on this machine
        }
        let run = |args: &[&str]| assert!(Command::new("git").arg("-C").arg(&repo).args(args)
            .output().unwrap().status.success(), "{args:?}");
        // A plain folder is refused with a clear message.
        assert!(create(&repo, "a").unwrap_err().contains("git repository"));
        run(&["init", "-q"]);
        assert!(create(&repo, "a").unwrap_err().contains("first commit"));
        std::fs::write(repo.join("README.md"), "hi").unwrap();
        run(&["add", "."]);
        run(&["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"]);
        let (path, branch) = create(&repo, "claude-lead-1").unwrap();
        assert!(path.join("README.md").is_file());
        assert_eq!(git(&path, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap(), branch);
        assert!(create(&repo, "claude-lead-1").unwrap_err().contains("already exists"));
        // Rollback removes both the worktree directory and its branch cleanly.
        remove(&repo, &path, &branch);
        assert!(!path.exists(), "removed worktree directory should be gone");
        assert!(git(&repo, &["rev-parse", "--verify", &branch]).is_err(), "removed branch should be gone");
    }
}
