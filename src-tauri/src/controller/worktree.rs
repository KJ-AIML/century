//! Optional per-session git worktrees. Each session gets its own branch and checkout
//! beside the project folder, so parallel agents never edit the same files.
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

const DIFF_BYTE_LIMIT: usize = 256 * 1024;
pub(crate) const CHECKPOINT_MAX_FILE_BYTES: u64 = 20 * 1024 * 1024; // 20 MB

/// Lowercase letters, digits and single dashes; never empty.
pub(crate) fn slug(name: &str) -> String {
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

/// Single hidden-window git runner shared across worktrees, repo cloning, and auto checkpoints.
pub(crate) fn git_command(cwd: Option<&Path>, args: &[&str], non_interactive: bool) -> Result<Output, String> {
    git_command_env(cwd, args, non_interactive, &[])
}

fn git_command_env(cwd: Option<&Path>, args: &[&str], non_interactive: bool, env: &[(&str, std::ffi::OsString)]) -> Result<Output, String> {
    let mut command = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flash from the GUI app
    }
    if non_interactive {
        command.env("GIT_TERMINAL_PROMPT", "0");
    }
    if let Some(dir) = cwd {
        command.arg("-C").arg(dir);
    }
    command
        .envs(env.iter().map(|(k, v)| (k, v)))
        .args(args)
        .output()
        .map_err(|e| format!("Git is needed for this operation: {e}"))
}

pub(crate) fn git_available() -> bool {
    git_command(None, &["--version"], true).is_ok_and(|o| o.status.success())
}

pub(crate) fn git_raw(repo: &Path, args: &[&str]) -> Result<Output, String> {
    git_command(Some(repo), args, false)
}

pub(crate) fn git(repo: &Path, args: &[&str]) -> Result<String, String> {
    let output = git_raw(repo, args)?;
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

pub(crate) fn git_non_interactive(repo: &Path, args: &[&str]) -> Result<String, String> {
    let output = git_command(Some(repo), args, true)?;
    if output.status.success() {
        Ok(String::from_utf8_lossy(&output.stdout).trim().to_owned())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_owned();
        let msg = if !stderr.is_empty() { stderr } else { stdout };
        Err(format!("git {} failed: {msg}", args.first().copied().unwrap_or("")))
    }
}

fn git_readonly(repo: &Path, args: &[&str]) -> Result<String, String> {
    let mut full = Vec::with_capacity(args.len() + 1);
    full.push("--no-optional-locks");
    full.extend_from_slice(args);
    git(repo, &full)
}

/// Current checked-out branch in the main project repository.
pub(super) fn base_branch(repo: &Path) -> Result<String, String> {
    git_readonly(repo, &["symbolic-ref", "--short", "HEAD"])
        .map_err(|_| "Check out a branch in the main repository before merging or inspecting worktrees.".to_string())
}

fn ahead_behind(tree: &Path, base: &str) -> (u32, u32) {
    if base.is_empty() {
        return (0, 0);
    }
    let range = format!("{base}...HEAD");
    let Ok(counts) = git_readonly(tree, &["rev-list", "--left-right", "--count", &range]) else {
        return (0, 0);
    };
    let mut parts = counts.split_whitespace();
    let behind = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let ahead = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    (ahead, behind)
}

fn porcelain_lines(dir: &Path, include_untracked: bool) -> Vec<String> {
    let args: &[&str] = if include_untracked {
        &["status", "--porcelain=v1"]
    } else {
        &["status", "--porcelain=v1", "--untracked-files=no"]
    };
    git_readonly(dir, args)
        .unwrap_or_default()
        .lines()
        .map(str::trim_end)
        .filter(|l| !l.is_empty())
        .map(ToOwned::to_owned)
        .collect()
}

/// Create a new branch from the project's current HEAD in its own worktree.
#[cfg_attr(not(test), allow(dead_code))]
pub(super) fn create(repo: &Path, label: &str) -> Result<(PathBuf, String), String> {
    create_from(repo, label, "HEAD")
}

/// Create a new branch from `start_point` (e.g. `HEAD` or `origin/century/foo`) in its own worktree.
pub(crate) fn create_from(repo: &Path, label: &str, start_point: &str) -> Result<(PathBuf, String), String> {
    if git(repo, &["rev-parse", "--is-inside-work-tree"]).as_deref() != Ok("true") {
        return Err("A session worktree needs the project folder to be a git repository.".into());
    }
    git(repo, &["rev-parse", "--verify", start_point]).map_err(|_| {
        if start_point == "HEAD" {
            "Make a first commit before giving sessions their own worktrees.".to_string()
        } else {
            format!("Git ref {start_point} was not found in this repository.")
        }
    })?;
    let (path, branch) = plan(repo, label)?;
    if path.exists() {
        return Err(format!("{} already exists.", path.display()));
    }
    let target = path.to_string_lossy().into_owned();
    git(repo, &["worktree", "add", "-b", &branch, &target, start_point])?;
    copy_included(repo, &path);
    Ok((path, branch))
}

/// The file in which a project lists what else a new worktree needs, in .gitignore's syntax.
const INCLUDE: &str = ".worktreeinclude";
const INCLUDE_MAX_FILES: usize = 500;
const INCLUDE_MAX_BYTES: u64 = 50 * 1024 * 1024;

const INCLUDE_MAX_LIST: u64 = 1024 * 1024;

/// Copies local files such as `.env`, which git does not bring along. Only files that git ignores
/// in the project AND in the new worktree (its branch can have another `.gitignore`, and a file it
/// does not ignore would be committed), and that `.worktreeinclude` names; never a link, and never
/// over a file that is there. The worktree is good without them, so nothing here fails it.
/// Returns how many were copied.
fn copy_included(repo: &Path, tree: &Path) -> usize {
    let Ok(root) = git_readonly(repo, &["rev-parse", "--show-toplevel"]).map(PathBuf::from) else { return 0 };
    let list = root.join(INCLUDE);
    if !list.symlink_metadata().is_ok_and(|m| m.is_file()) {
        return 0;
    }
    let mut names = named_files(&root, &list).unwrap_or_default();
    // git refuses a whole list when one name is behind a link.
    // A copied .gitignore could undo, for the files copied with it, what is checked next.
    let rules = |n: &String| n.rsplit('/').next().is_some_and(|f| f.eq_ignore_ascii_case(".gitignore"));
    names.retain(|n| !rules(n) && real_folders(&root, n) && real_folders(tree, n));
    let names = ignored(tree, &ignored(&root, &names));
    let (mut files, mut left) = (0, INCLUDE_MAX_BYTES);
    for name in &names {
        if files == INCLUDE_MAX_FILES {
            eprintln!("century: {INCLUDE} names too much; copied {files} files into {}", tree.display());
            break;
        }
        match copy_new(&root, tree, name, left) {
            Ok(bytes) => {
                files += 1;
                left -= bytes;
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => {
                eprintln!("century: {name} was not copied into {}: {e}", tree.display());
                // It grew while it was read: what is left was spent on it.
                if e.kind() == std::io::ErrorKind::FileTooLarge {
                    break;
                }
            }
        }
    }
    files
}

/// The untracked files that `list` names. Reads a bounded part of git's answer.
fn named_files(root: &Path, list: &Path) -> std::io::Result<Vec<String>> {
    let mut from = std::ffi::OsString::from("--exclude-from=");
    from.push(list);
    let mut child = git_piped(root)
        .args(["--no-optional-locks", "ls-files", "--others", "--ignored", "-z"])
        .arg(from)
        .stdin(Stdio::null())
        .spawn()?;
    let mut out = Vec::new();
    let read = child.stdout.take().map(|o| o.take(INCLUDE_MAX_LIST).read_to_end(&mut out));
    let _ = child.kill(); // Nothing to stop unless the answer was longer than the bound.
    let _ = child.wait();
    read.transpose()?;
    if out.len() as u64 == INCLUDE_MAX_LIST {
        eprintln!("century: {INCLUDE} names too much; only the first files are looked at");
    }
    // A name that was cut off has no end mark. A repository inside is listed as a folder ("x/").
    let whole = out.iter().rposition(|b| *b == 0).map_or(0, |end| end + 1);
    Ok(names(&out[..whole]).filter(|n| !n.ends_with('/')).collect())
}

/// Those of `names` that git ignores in the checkout `dir`; empty when git cannot tell.
fn ignored(dir: &Path, list: &[String]) -> Vec<String> {
    if list.is_empty() {
        return Vec::new();
    }
    let ask = || -> std::io::Result<Vec<String>> {
        let mut child = git_piped(dir).args(["check-ignore", "-z", "--stdin"]).stdin(Stdio::piped()).spawn()?;
        let (stdin, input) = (child.stdin.take(), list.join("\0") + "\0");
        // On its own thread: git answers while it still reads.
        let writer = std::thread::spawn(move || stdin.map(|mut s| s.write_all(input.as_bytes())));
        let out = child.wait_with_output()?;
        let _ = writer.join();
        if !out.status.success() {
            return Ok(Vec::new()); // 1: none is ignored. 128: git failed.
        }
        Ok(names(&out.stdout).collect())
    };
    ask().unwrap_or_default()
}

fn names(list: &[u8]) -> impl Iterator<Item = String> + '_ {
    list.split(|b| *b == 0).filter(|n| !n.is_empty()).filter_map(|n| String::from_utf8(n.to_vec()).ok())
}

fn git_piped(dir: &Path) -> Command {
    let mut command = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    command.arg("-C").arg(dir).stdout(Stdio::piped()).stderr(Stdio::null());
    command
}

/// Every folder of `name` under `root` is a real folder or not there yet: no link, no junction.
fn real_folders(root: &Path, name: &str) -> bool {
    Path::new(name).ancestors().skip(1).filter(|p| !p.as_os_str().is_empty()).all(|p| {
        match root.join(p).symlink_metadata() {
            Ok(m) => m.is_dir(),
            Err(e) => e.kind() == std::io::ErrorKind::NotFound,
        }
    })
}

/// Copies one regular file of at most `max` bytes to a place where nothing is yet.
fn copy_new(root: &Path, tree: &Path, name: &str, max: u64) -> std::io::Result<u64> {
    let mut read = std::fs::OpenOptions::new();
    read.read(true);
    let mut write = std::fs::OpenOptions::new();
    write.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        read.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        read.custom_flags(windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let source = read.open(root.join(name))?;
    let meta = source.metadata()?;
    if !meta.is_file() {
        return Err(std::io::Error::other("it is not a regular file"));
    }
    if meta.len() > max {
        return Err(std::io::Error::other("the files are too large together"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        write.mode(meta.permissions().mode() & 0o777);
    }
    let target = tree.join(name);
    if let Some(folder) = target.parent() {
        std::fs::create_dir_all(folder)?;
    }
    if !real_folders(tree, name) {
        return Err(std::io::Error::other("its folder is a link"));
    }
    let mut copy = write.open(&target)?;
    // What is read counts, not the size from before: the file can grow meanwhile.
    let done = std::io::copy(&mut source.take(max.saturating_add(1)), &mut copy)
        .and_then(|n| if n > max { Err(std::io::ErrorKind::FileTooLarge.into()) } else { Ok(n) });
    if done.is_err() {
        drop(copy);
        let _ = std::fs::remove_file(&target);
    }
    done
}

/// Returns the `origin` remote URL of a repository, if configured.
pub(crate) fn remote_url(repo: &Path) -> Option<String> {
    git_readonly(repo, &["config", "--get", "remote.origin.url"])
        .ok()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            git_readonly(repo, &["remote", "get-url", "origin"])
                .ok()
                .filter(|s| !s.trim().is_empty())
        })
}

/// Normalizes a git remote URL so `https://`, `ssh://`, `git@host:path`, and trailing `.git`/`/` match.
pub(crate) fn normalize_git_url(raw: &str) -> String {
    let s = raw.trim().trim_end_matches('/');
    let stripped = s.strip_suffix(".git").unwrap_or(s);
    if let Some(rest) = stripped
        .strip_prefix("https://")
        .or_else(|| stripped.strip_prefix("http://"))
        .or_else(|| stripped.strip_prefix("ssh://"))
    {
        let without_user = match rest.find('/') {
            Some(slash) => {
                let auth = &rest[..slash];
                let path = &rest[slash + 1..];
                let host = auth.rsplit('@').next().unwrap_or(auth);
                format!("{}/{}", host.to_ascii_lowercase(), path.trim_end_matches('/'))
            }
            None => rest.rsplit('@').next().unwrap_or(rest).to_ascii_lowercase(),
        };
        return without_user;
    }
    if let Some(rest) = stripped.strip_prefix("git@") {
        if let Some(colon) = rest.find(':') {
            let host = rest[..colon].to_ascii_lowercase();
            let path = rest[colon + 1..].trim_start_matches('/').trim_end_matches('/');
            return format!("{host}/{path}");
        }
    }
    stripped.replace('\\', "/").to_ascii_lowercase()
}

/// Clones `url` into `target` (which must not already exist), non-interactively.
pub(crate) fn clone_repo(url: &str, branch: Option<&str>, target: &Path) -> Result<(), String> {
    if target.exists() {
        return Err(format!("Folder {} already exists.", target.display()));
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("Could not create repos folder: {e}"))?;
    }
    let target_str = target.to_string_lossy().into_owned();
    let mut args: Vec<&str> = vec!["clone"];
    if let Some(b) = branch.filter(|s| !s.trim().is_empty()) {
        args.push("--branch");
        args.push(b);
    }
    args.push("--");
    args.push(url);
    args.push(&target_str);
    let output = git_command(None, &args, true)?;
    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        Err(if stderr.is_empty() { "git clone failed.".into() } else { stderr })
    }
}

/// Fetches a single branch from `origin` non-interactively.
pub(crate) fn fetch_branch(repo: &Path, branch: &str) -> Result<(), String> {
    if branch.is_empty() || branch.starts_with('-') {
        return Err("Invalid branch name.".into());
    }
    git_non_interactive(repo, &["fetch", "origin", branch]).map(|_| ())
}

fn is_protected_branch(branch: &str, base: &str) -> bool {
    let b = branch.trim();
    b.is_empty() || b == "main" || b == "master" || (!base.is_empty() && b == base)
}

/// Auto-checkpoint a session's isolated worktree:
/// 1. Never runs on the base/default branch, `main`, or `master`.
/// 2. Stops immediately if `git status --porcelain` is empty.
/// 3. `git add -A`, then unstages any single file larger than 20 MB (`skippedLarge`).
/// 4. Commits `Checkpoint: <agent> on <device>` + short changed file list.
/// 5. `git push -u origin <branch>` (never force, `GIT_TERMINAL_PROMPT=0`). Keeps local commit on push error.
pub(crate) fn checkpoint(
    repo: &Path,
    tree: &Path,
    branch: &str,
    agent_name: &str,
    device_name: &str,
) -> Result<Value, String> {
    if !tree.is_dir() {
        return Err("This session's worktree folder no longer exists on disk.".into());
    }
    let base = base_branch(repo).unwrap_or_default();
    let current_branch = git_readonly(tree, &["symbolic-ref", "--short", "HEAD"]).unwrap_or_default();
    if current_branch.is_empty() || current_branch != branch || is_protected_branch(&current_branch, &base) {
        return Err("Auto checkpoint only runs on a session's own worktree branch, never on the base branch.".into());
    }
    let dirty = porcelain_lines(tree, true);
    if dirty.is_empty() {
        return Ok(json!({ "changed": false }));
    }

    git(tree, &["add", "-A"])?;

    // Unstage any single file larger than 20 MB.
    let staged_out = git_raw(tree, &["diff", "--cached", "--name-only", "-z"])?;
    let mut staged_files: Vec<String> = Vec::new();
    let mut skipped_large: Vec<String> = Vec::new();
    if staged_out.status.success() {
        for raw_path in staged_out.stdout.split(|&b| b == 0) {
            if raw_path.is_empty() {
                continue;
            }
            let rel = String::from_utf8_lossy(raw_path).into_owned();
            let full = tree.join(&rel);
            let too_big = std::fs::metadata(&full)
                .map(|m| m.is_file() && m.len() > CHECKPOINT_MAX_FILE_BYTES)
                .unwrap_or(false);
            if too_big {
                let _ = git(tree, &["reset", "-q", "HEAD", "--", &rel]);
                skipped_large.push(rel);
            } else {
                staged_files.push(rel);
            }
        }
    }

    if staged_files.is_empty() {
        return Ok(json!({
            "changed": false,
            "skippedLarge": skipped_large,
        }));
    }

    let summary_files: Vec<String> = staged_files.iter().take(20).cloned().collect();
    let mut body_lines = summary_files.iter().map(|f| format!("- {f}")).collect::<Vec<_>>();
    if staged_files.len() > 20 {
        body_lines.push(format!("- ...and {} more", staged_files.len() - 20));
    }
    let subject = format!("Checkpoint: {} on {}", agent_name.trim(), device_name.trim());
    let full_msg = format!("{subject}\n\n{}", body_lines.join("\n"));

    if let Err(err) = git(tree, &["commit", "-m", &full_msg]) {
        if err.to_ascii_lowercase().contains("please tell me who you are")
            || err.to_ascii_lowercase().contains("author identity unknown")
        {
            return Err(
                "Git author identity is not configured. Run `git config user.name` and `git config user.email`, then retry."
                    .into(),
            );
        }
        return Err(err);
    }

    let sha = git_readonly(tree, &["rev-parse", "--short", "HEAD"]).unwrap_or_default();
    let repo_name = repo
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("repo")
        .to_owned();
    let origin = remote_url(tree).or_else(|| remote_url(repo));

    let (pushed, push_error) = match origin.as_deref() {
        None => (false, "No origin remote configured.".to_owned()),
        Some(_) => {
            // Double-check branch guard before pushing (never force, never protected branch).
            if is_protected_branch(branch, &base) {
                (false, "Refused to push to the base branch.".to_owned())
            } else {
                match git_non_interactive(tree, &["push", "-u", "origin", branch]) {
                    Ok(_) => (true, String::new()),
                    Err(e) => (false, e),
                }
            }
        }
    };

    Ok(json!({
        "changed": true,
        "repo": repo_name,
        "remote": origin.unwrap_or_default(),
        "branch": branch,
        "commit": sha,
        "fileCount": staged_files.len(),
        "files": summary_files,
        "skippedLarge": skipped_large,
        "pushed": pushed,
        "pushError": push_error,
    }))
}

/// Bounded diff for a checkpoint commit or remote branch (for "View diff" on a checkpoint card).
pub(crate) fn commit_diff(repo: &Path, commit_or_ref: &str) -> Result<Value, String> {
    if commit_or_ref.is_empty() || commit_or_ref.starts_with('-') {
        return Err("Invalid git ref.".into());
    }
    let show = git_readonly(repo, &["show", "--stat", "--patch", commit_or_ref])?;
    let (body, truncated) = clamp_utf8(show, DIFF_BYTE_LIMIT);
    Ok(json!({
        "title": format!("Checkpoint · {commit_or_ref}"),
        "ref": commit_or_ref,
        "body": body,
        "truncated": truncated,
    }))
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

/// Live status summary of a session's git worktree relative to the main repository's branch.
pub(super) fn status(repo: &Path, tree: &Path, branch: &str) -> Result<Value, String> {
    let base = base_branch(repo).unwrap_or_default();
    if !tree.is_dir() {
        return Ok(json!({
            "exists": false,
            "path": tree.to_string_lossy(),
            "branch": branch,
            "baseBranch": base,
            "ahead": 0,
            "behind": 0,
            "dirtyCount": 0,
            "dirtyFiles": [],
            "changedFiles": [],
            "stat": "",
            "canMerge": false,
            "mergeBlocker": "Worktree directory is no longer on disk.",
        }));
    }
    let (ahead, behind) = ahead_behind(tree, &base);
    let dirty = porcelain_lines(tree, true);
    let dirty_count = dirty.len();
    let repo_dirty = !porcelain_lines(repo, false).is_empty();
    let range = format!("{base}...HEAD");
    let changed_files: Vec<Value> = if !base.is_empty() && ahead > 0 {
        git_readonly(tree, &["diff", "--name-status", &range])
            .unwrap_or_default()
            .lines()
            .filter_map(|line| {
                let mut parts = line.splitn(2, '\t');
                let code = parts.next()?.trim();
                let file = parts.next()?.trim();
                (!code.is_empty() && !file.is_empty()).then(|| json!({"status": code, "path": file}))
            })
            .take(60)
            .collect()
    } else {
        Vec::new()
    };
    let stat = if !base.is_empty() && ahead > 0 {
        git_readonly(tree, &["diff", "--shortstat", &range]).unwrap_or_default()
    } else {
        String::new()
    };
    let merge_blocker: Option<String> = if base.is_empty() {
        Some("Main repository is on a detached HEAD.".into())
    } else if dirty_count > 0 {
        Some(format!(
            "Commit or discard {} uncommitted {} in the worktree before merging.",
            dirty_count,
            if dirty_count == 1 { "file" } else { "files" }
        ))
    } else if repo_dirty {
        Some(format!("Main repository ({base}) has uncommitted changes to tracked files."))
    } else if ahead == 0 {
        Some(format!("No commits ahead of {base} yet."))
    } else {
        None
    };

    Ok(json!({
        "exists": true,
        "path": tree.to_string_lossy(),
        "branch": branch,
        "baseBranch": base,
        "ahead": ahead,
        "behind": behind,
        "dirtyCount": dirty_count,
        "dirtyFiles": dirty.into_iter().take(30).collect::<Vec<_>>(),
        "changedFiles": changed_files,
        "stat": stat,
        "canMerge": merge_blocker.is_none(),
        "mergeBlocker": merge_blocker,
    }))
}

const CHANGED: &str = "Something changed after you looked at these files. Nothing was done. Read them again first.";

/// A path Git names, from the worktree's folder.
fn git_path(tree: &Path, name: &str) -> Result<PathBuf, String> {
    Ok(tree.join(git_readonly(tree, &["rev-parse", "--git-path", name])?))
}

/// The Git tree that committing everything here would make. Built with an index and an object folder of its
/// own, so looking writes nothing into the repository.
fn tree_to_commit(tree: &Path) -> Result<String, String> {
    let own = tempfile::tempdir().map_err(|e| format!("Could not make a temporary folder: {e}"))?;
    let index = own.path().join("index");
    let real = git_path(tree, "index")?;
    if real.is_file() {
        std::fs::copy(&real, &index).map_err(|e| format!("Could not read the Git index: {e}"))?;
    }
    let objects = own.path().join("objects");
    std::fs::create_dir(&objects).map_err(|e| format!("Could not make a temporary folder: {e}"))?;
    let env = [
        ("GIT_INDEX_FILE", index.into_os_string()),
        ("GIT_OBJECT_DIRECTORY", objects.into_os_string()),
        ("GIT_ALTERNATE_OBJECT_DIRECTORIES", git_path(tree, "objects")?.into_os_string()),
    ];
    for args in [&["add", "-A"][..], &["write-tree"]] {
        let out = git_command_env(Some(tree), args, true, &env)?;
        if !out.status.success() {
            return Err(format!("Could not read the state of this worktree: {}", String::from_utf8_lossy(&out.stderr).trim()));
        }
        if args[0] == "write-tree" {
            return Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned());
        }
    }
    unreachable!()
}

/// Names exactly what `status` showed: both branches with their commits, and the content of every file as
/// `made`. An order from another device sends it back, so nothing is committed or merged that was not on
/// its screen.
fn print(repo: &Path, tree: &Path, branch: &str, made: &str) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    let base = base_branch(repo)?;
    let mut parts = vec![base, branch.to_owned(), made.to_owned()];
    for (dir, name) in [(repo, "HEAD"), (tree, "HEAD"), (repo, branch)] {
        parts.push(git_readonly(dir, &["rev-parse", "--verify", name])?);
    }
    parts.push(git_readonly(tree, &["symbolic-ref", "-q", "HEAD"]).unwrap_or_default());
    Ok(format!("{:x}", Sha256::digest(parts.join("\n").as_bytes())))
}

pub(super) fn seen(repo: &Path, tree: &Path, branch: &str) -> Result<String, String> {
    print(repo, tree, branch, &tree_to_commit(tree)?)
}

/// Refuses when anything changed since `expected` was shown.
pub(super) fn still(repo: &Path, tree: &Path, branch: &str, expected: &str) -> Result<(), String> {
    if seen(repo, tree, branch)? == expected { Ok(()) } else { Err(CHANGED.into()) }
}

/// Git's own lock on the index of a worktree: while it is held, no other Git command stages or commits there.
/// It goes when this is dropped.
struct IndexLock(PathBuf);

impl IndexLock {
    fn take(index: &Path) -> Result<Self, String> {
        let mut name = index.as_os_str().to_owned();
        name.push(".lock");
        let path = PathBuf::from(name);
        match std::fs::OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(_) => Ok(Self(path)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => Err("Git is busy in this worktree. Try again.".into()),
            Err(e) => Err(format!("Could not lock the Git index: {e}")),
        }
    }

    /// Makes `from` the index, in one step, and gives the lock back.
    fn finish(self, from: &Path, index: &Path) -> std::io::Result<()> {
        std::fs::copy(from, &self.0)?;
        std::fs::rename(&self.0, index)?;
        std::mem::forget(self);
        Ok(())
    }
}

impl Drop for IndexLock {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

/// Commits everything, but only as `expected`. It is staged, compared and committed in an index of its own
/// with the real one locked, so what others write or stage in this very moment is neither taken along nor lost.
/// The project's own hooks run as always and may change files and stage them. True: the commit is then not
/// what was shown.
fn commit_as(repo: &Path, tree: &Path, branch: &str, message: &str, expected: &str) -> Result<bool, String> {
    let index = git_path(tree, "index")?;
    let lock = IndexLock::take(&index)?;
    still(repo, tree, branch, expected)?;
    let own = tempfile::tempdir().map_err(|e| format!("Could not make a temporary folder: {e}"))?;
    let mine = own.path().join("index");
    if index.is_file() {
        std::fs::copy(&index, &mine).map_err(|e| format!("Could not read the Git index: {e}"))?;
    }
    let env = [("GIT_INDEX_FILE", mine.clone().into_os_string())];
    let run = |args: &[&str]| -> Result<String, String> {
        let out = git_command_env(Some(tree), args, true, &env)?;
        if out.status.success() {
            return Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned());
        }
        Err(format!("git {} failed: {}", args[0], String::from_utf8_lossy(&out.stderr).trim()))
    };
    run(&["add", "-A"])?;
    let made = run(&["write-tree"])?;
    if print(repo, tree, branch, &made)? != expected {
        return Err(CHANGED.into());
    }
    run(&["commit", "-m", message])?;
    lock.finish(&mine, &index).map_err(|e| format!("It was committed, but the Git index could not be written: {e}"))?;
    Ok(git_readonly(tree, &["rev-parse", "HEAD^{tree}"])? != made)
}

fn clamp_utf8(mut text: String, max_bytes: usize) -> (String, bool) {
    if text.len() <= max_bytes {
        return (text, false);
    }
    let mut cut = max_bytes;
    while cut > 0 && !text.is_char_boundary(cut) {
        cut -= 1;
    }
    text.truncate(cut);
    text.push_str("\n\n[Diff truncated at 256 KiB.]\n");
    (text, true)
}

/// Bounded unified diff + commit log for viewing in Century's Reader modal.
pub(super) fn diff(repo: &Path, tree: &Path, branch: &str) -> Result<Value, String> {
    if !tree.is_dir() {
        return Err("This session's worktree folder no longer exists on disk.".into());
    }
    let base = base_branch(repo).unwrap_or_default();
    let (ahead, _) = ahead_behind(tree, &base);
    let dirty = porcelain_lines(tree, true);
    let dirty_count = dirty.len();

    let mut sections = Vec::new();
    sections.push(format!(
        "Worktree: {}\nBranch:   {} -> {}\nSummary:  {} ahead · {} uncommitted",
        tree.display(),
        branch,
        if base.is_empty() { "(detached HEAD)" } else { &base },
        ahead,
        dirty_count
    ));

    if !base.is_empty() && ahead > 0 {
        let log_range = format!("{base}..HEAD");
        let log = git_readonly(tree, &["log", "--oneline", "-n", "40", &log_range]).unwrap_or_default();
        if !log.is_empty() {
            sections.push(format!("=== Commits ({ahead}) ===\n{log}"));
        }
        let diff_range = format!("{base}...HEAD");
        let stat = git_readonly(tree, &["diff", "--stat", &diff_range]).unwrap_or_default();
        let patch = git_readonly(tree, &["diff", &diff_range]).unwrap_or_default();
        if !stat.is_empty() || !patch.is_empty() {
            sections.push(format!("=== Committed diff ({diff_range}) ===\n{stat}\n\n{patch}"));
        }
    }

    if dirty_count > 0 {
        let short = dirty.join("\n");
        let unstaged = git_readonly(tree, &["diff", "HEAD"]).unwrap_or_default();
        let mut block = format!("=== Uncommitted changes ({dirty_count}) ===\n{short}");
        if !unstaged.is_empty() {
            block.push_str("\n\n");
            block.push_str(&unstaged);
        }
        // Include bounded previews of untracked text files so newly created agent files are reviewable before commit.
        let untracked: Vec<&str> = dirty
            .iter()
            .filter_map(|line| line.strip_prefix("?? ").map(str::trim))
            .filter(|rel| !rel.is_empty() && !rel.ends_with('/'))
            .take(6)
            .collect();
        if !untracked.is_empty() {
            let mut previews = Vec::new();
            for rel in untracked {
                let full = tree.join(rel);
                if let Ok(bytes) = std::fs::read(&full) {
                    if !bytes.iter().take(1024).any(|&b| b == 0) {
                        let snippet = String::from_utf8_lossy(&bytes[..bytes.len().min(8 * 1024)]);
                        let suffix = if bytes.len() > 8 * 1024 { "\n[file preview truncated at 8 KiB]" } else { "" };
                        previews.push(format!("--- new file: {rel} ---\n{snippet}{suffix}"));
                    }
                }
            }
            if !previews.is_empty() {
                block.push_str("\n\n=== New untracked files ===\n");
                block.push_str(&previews.join("\n\n"));
            }
        }
        sections.push(block);
    }

    if ahead == 0 && dirty_count == 0 {
        sections.push("No committed or uncommitted changes in this worktree yet.".into());
    }

    let (body, truncated) = clamp_utf8(sections.join("\n\n"), DIFF_BYTE_LIMIT);
    Ok(json!({
        "title": format!("Diff · {branch}"),
        "branch": branch,
        "baseBranch": base,
        "ahead": ahead,
        "dirtyCount": dirty_count,
        "body": body,
        "truncated": truncated,
    }))
}

/// Conflict-safe merge of `branch` into the main repository's current branch.
pub(super) fn merge(repo: &Path, tree: &Path, branch: &str) -> Result<Value, String> {
    let base = base_branch(repo)?;
    if base == branch {
        return Err(format!("The main repository is already on {branch}."));
    }
    if tree.is_dir() {
        let dirty = porcelain_lines(tree, true);
        if !dirty.is_empty() {
            return Err(format!(
                "Commit or discard {} uncommitted {} in the worktree before merging.",
                dirty.len(),
                if dirty.len() == 1 { "file" } else { "files" }
            ));
        }
    }
    if !porcelain_lines(repo, false).is_empty() {
        return Err(format!(
            "Main repository ({base}) has uncommitted changes to tracked files. Commit or stash them first."
        ));
    }
    let range = format!("{base}..{branch}");
    let ahead: u32 = git(repo, &["rev-list", "--count", &range])
        .unwrap_or_default()
        .parse()
        .unwrap_or(0);
    if ahead == 0 {
        return Err(format!("Branch {branch} has no new commits ahead of {base}."));
    }

    // Dry-run conflict check via `git merge-tree --write-tree` (Git 2.38+) before touching repo working tree.
    let dry = git_raw(repo, &["merge-tree", "--write-tree", &base, branch])?;
    if !dry.status.success() {
        let combined = format!(
            "{}\n{}",
            String::from_utf8_lossy(&dry.stdout),
            String::from_utf8_lossy(&dry.stderr)
        );
        // Ignore only if an older Git does not recognize `--write-tree`; otherwise report conflicts cleanly!
        let unsupported = combined.to_ascii_lowercase().contains("unknown option")
            || combined.to_ascii_lowercase().contains("usage:");
        if !unsupported {
            let conflicts: Vec<&str> = combined
                .lines()
                .map(str::trim)
                .filter(|l| l.starts_with("CONFLICT"))
                .take(8)
                .collect();
            let detail = if conflicts.is_empty() {
                "Merge conflicts detected; main repository was left untouched.".to_owned()
            } else {
                format!(
                    "Merge conflicts detected (main repository left untouched):\n{}",
                    conflicts.join("\n")
                )
            };
            return Err(detail);
        }
    }

    let message = format!("Merge branch '{branch}' (Century session)");
    let merged = git(repo, &["merge", "--no-ff", "-m", &message, branch]);
    if let Err(err) = merged {
        let _ = git(repo, &["merge", "--abort"]);
        return Err(format!("Merge aborted without modifying {base}: {err}"));
    }
    let commit = git(repo, &["rev-parse", "--short", "HEAD"]).unwrap_or_default();
    Ok(json!({
        "merged": true,
        "branch": branch,
        "baseBranch": base,
        "commit": commit,
        "ahead": ahead,
    }))
}

/// Stage and commit all uncommitted files inside the session's isolated worktree. `expected`: only as
/// [`seen`] named them, with the main repository.
pub(super) fn commit(tree: &Path, branch: &str, message: &str, expected: Option<(&Path, &str)>) -> Result<Value, String> {
    if !tree.is_dir() {
        return Err("This session's worktree folder no longer exists on disk.".into());
    }
    let msg = message.trim();
    if msg.is_empty() {
        return Err("Enter a commit message before committing.".into());
    }
    if msg.len() > 500 {
        return Err("Keep the commit message under 500 characters.".into());
    }
    if msg.contains('\0') {
        return Err("Commit message cannot contain null bytes.".into());
    }
    let dirty = porcelain_lines(tree, true);
    if dirty.is_empty() {
        return Err("No uncommitted changes to commit in this worktree.".into());
    }
    let done = match expected {
        Some((repo, seen)) => commit_as(repo, tree, branch, msg, seen),
        None => git(tree, &["add", "-A"]).and_then(|_| git(tree, &["commit", "-m", msg])).map(|_| false),
    };
    let hooks_changed = done.map_err(|err| {
        let low = err.to_ascii_lowercase();
        if low.contains("please tell me who you are") || low.contains("author identity unknown") {
            return "Git author identity is not configured. Run `git config user.name` and `git config user.email`, then retry.".to_owned();
        }
        err
    })?;
    let head = git_readonly(tree, &["rev-parse", "--short", "HEAD"]).unwrap_or_default();
    Ok(json!({
        "committed": true,
        "branch": branch,
        "commit": head,
        "fileCount": dirty.len(),
        "message": msg,
        "hooksChanged": hooks_changed,
    }))
}

/// Remove a session's worktree and branch safely; refuses uncommitted/unmerged work unless `force` is true.
pub(super) fn clean_remove(repo: &Path, tree: &Path, branch: &str, force: bool) -> Result<Value, String> {
    if !force {
        if tree.is_dir() {
            let dirty = porcelain_lines(tree, true);
            if !dirty.is_empty() {
                return Err(format!(
                    "Worktree has {} uncommitted {}. Commit them or choose Force remove.",
                    dirty.len(),
                    if dirty.len() == 1 { "file" } else { "files" }
                ));
            }
        }
        if let Ok(base) = base_branch(repo) {
            if base != branch {
                let range = format!("{base}..{branch}");
                let ahead: u32 = git(repo, &["rev-list", "--count", &range])
                    .unwrap_or_default()
                    .parse()
                    .unwrap_or(0);
                if ahead > 0 {
                    return Err(format!(
                        "Branch {branch} still has {ahead} unmerged {} ahead of {base}. Merge first or choose Force remove.",
                        if ahead == 1 { "commit" } else { "commits" }
                    ));
                }
            }
        }
    }

    if tree.exists() {
        let target = tree.to_string_lossy().into_owned();
        let rm_args: &[&str] = if force {
            &["worktree", "remove", "--force", &target]
        } else {
            &["worktree", "remove", &target]
        };
        let mut last_err = None;
        for attempt in 0..4 {
            match git(repo, rm_args) {
                Ok(_) => {
                    last_err = None;
                    break;
                }
                Err(err) => {
                    last_err = Some(err);
                    if attempt < 3 {
                        std::thread::sleep(std::time::Duration::from_millis(150));
                    }
                }
            }
        }
        if let Some(err) = last_err {
            if force {
                let _ = std::fs::remove_dir_all(tree);
                let _ = git(repo, &["worktree", "prune"]);
            } else {
                return Err(err);
            }
        }
    } else {
        let _ = git(repo, &["worktree", "prune"]);
    }

    if git(repo, &["rev-parse", "--verify", branch]).is_ok() {
        let flag = if force { "-D" } else { "-d" };
        let _ = git(repo, &["branch", flag, branch]);
    }
    Ok(json!({
        "removed": true,
        "branch": branch,
        "path": tree.to_string_lossy(),
    }))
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

    #[test]
    fn a_guarded_commit_neither_takes_nor_loses_what_others_stage() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        for args in [&["init", "-q", "-b", "main"][..], &["config", "user.name", "T"], &["config", "user.email", "t@example.test"], &["config", "commit.gpgsign", "false"]] {
            git(&repo, args).unwrap();
        }
        std::fs::write(repo.join("a.txt"), "one\n").unwrap();
        git(&repo, &["add", "-A"]).unwrap();
        git(&repo, &["commit", "-qm", "one"]).unwrap();
        let (tree, branch) = create(&repo, "side").unwrap();
        std::fs::write(tree.join("b.txt"), "two\n").unwrap();
        let index = git_path(&tree, "index").unwrap();
        let lock = PathBuf::from(format!("{}.lock", index.display()));

        // Another Git command is at work: nothing is done, and its lock stays.
        let shown = seen(&repo, &tree, &branch).unwrap();
        std::fs::write(&lock, "theirs").unwrap();
        assert!(commit(&tree, &branch, "x", Some((&repo, &shown))).unwrap_err().contains("busy"));
        assert_eq!(std::fs::read(&lock).unwrap(), b"theirs");
        std::fs::remove_file(&lock).unwrap();

        // A refusal leaves what was staged exactly as it was, and no lock.
        git(&tree, &["add", "b.txt"]).unwrap();
        let staged = std::fs::read(&index).unwrap();
        std::fs::write(tree.join("later.txt"), "x").unwrap();
        assert_eq!(commit(&tree, &branch, "x", Some((&repo, &shown))).unwrap_err(), CHANGED);
        assert_eq!(std::fs::read(&index).unwrap(), staged);
        assert!(!lock.exists());

        // While it commits, after everything was compared, another command can't stage a file into it.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let hook = repo.join(".git/hooks/pre-commit");
            std::fs::create_dir_all(hook.parent().unwrap()).unwrap();
            std::fs::write(&hook, "#!/bin/sh\necho x > during.txt\nif env -u GIT_INDEX_FILE git add during.txt 2>/dev/null; then echo in > ../staged; fi\nexit 0\n").unwrap();
            std::fs::set_permissions(&hook, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let shown = seen(&repo, &tree, &branch).unwrap();
        assert_eq!(commit(&tree, &branch, "two", Some((&repo, &shown))).unwrap()["hooksChanged"], false);
        assert_eq!(git(&tree, &["show", "--format=", "--name-only", "HEAD"]).unwrap(), "b.txt\nlater.txt");
        assert!(!lock.exists());
        #[cfg(unix)]
        {
            assert!(!tree.parent().unwrap().join("staged").exists());
            assert_eq!(porcelain_lines(&tree, true), ["?? during.txt"], "the index is the one of the commit");

            // A formatter in a hook stages its own result: it counts, and it is said.
            std::fs::write(repo.join(".git/hooks/pre-commit"), "#!/bin/sh\necho neat > b.txt\ngit add b.txt\n").unwrap();
            std::fs::write(tree.join("b.txt"), "messy\n").unwrap();
            let shown = seen(&repo, &tree, &branch).unwrap();
            assert_eq!(commit(&tree, &branch, "three", Some((&repo, &shown))).unwrap()["hooksChanged"], true);
            assert_eq!(git(&tree, &["show", "HEAD:b.txt"]).unwrap(), "neat");
            assert!(porcelain_lines(&tree, true).is_empty() && !lock.exists());
        }
    }

    #[test]
    fn a_new_worktree_gets_the_ignored_files_the_project_names() {
        if Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let dir = tempfile::TempDir::new().unwrap();
        let repo = dir.path().join("shop");
        std::fs::create_dir_all(repo.join("api")).unwrap();
        let write = |name: &str, text: &str| std::fs::write(repo.join(name), text).unwrap();
        let run = |args: &[&str]| assert!(Command::new("git").arg("-C").arg(&repo).args(args)
            .output().unwrap().status.success(), "{args:?}");
        run(&["init", "-q"]);
        write(".gitignore", ".env*\n*.log\n");
        write("README.md", "committed");
        run(&["add", "."]);
        run(&["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"]);
        write(".env", "KEY=1");
        write("api/.env.local", "KEY=2");
        write("big.log", "not named");
        write("draft.txt", "named, but git does not ignore it");
        write("README.md", "changed here only");
        // Without the list nothing is copied.
        let (plain, _) = create(&repo, "plain").unwrap();
        assert!(!plain.join(".env").exists());
        write(".worktreeinclude", "# local settings\n.env*\ndraft.txt\nREADME.md\n");
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc/hosts", repo.join(".env.link")).unwrap();
        let (tree, _) = create(&repo, "full").unwrap();
        assert_eq!(std::fs::read_to_string(tree.join(".env")).unwrap(), "KEY=1");
        assert_eq!(std::fs::read_to_string(tree.join("api/.env.local")).unwrap(), "KEY=2");
        assert_eq!(std::fs::read_to_string(tree.join("README.md")).unwrap(), "committed");
        for stays in ["big.log", "draft.txt", ".env.link", ".worktreeinclude"] {
            assert!(tree.join(stays).symlink_metadata().is_err(), "{stays}");
        }
        assert_eq!(git(&tree, &["status", "--porcelain"]).unwrap(), "", "the new worktree is clean");
        assert_eq!(copy_included(&repo, &tree), 0, "never over a file that is there");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |p: &Path| p.metadata().unwrap().permissions().mode() & 0o777;
            std::fs::set_permissions(repo.join(".env"), std::fs::Permissions::from_mode(0o600)).unwrap();
            let (out, (other, _)) = (dir.path().join("out"), create(&repo, "linked").unwrap());
            assert_eq!(mode(&other.join(".env")), 0o600, "a private file stays private");
            std::fs::create_dir(&out).unwrap();
            std::fs::remove_dir_all(other.join("api")).unwrap();
            std::fs::remove_file(other.join(".env")).unwrap();
            std::os::unix::fs::symlink(&out, other.join("api")).unwrap();
            assert_eq!(copy_included(&repo, &other), 1);
            assert!(!out.join(".env.local").exists(), "never through a link out of the worktree");
        }
        // Too large: no part of it stays, and the next one still fits.
        assert!(copy_new(&repo, &dir.path().join("small"), ".env", 4).is_err());
        assert!(!dir.path().join("small/.env").exists());
        assert_eq!(copy_new(&repo, &dir.path().join("small"), ".env", 5).unwrap(), 5);
        assert!(copy_new(&repo, &dir.path().join("small"), "api", 5).is_err(), "a folder is not a file");
        // Local rules of a folder are not copied: they could undo the ones that were checked.
        write(".worktreeinclude", ".env*\napi/.gitignore\nhuge.log\n");
        write(".gitignore", ".env*\n*.log\napi/.gitignore\n");
        write("api/.gitignore", "!.env.other\n");
        write("api/.env.kept", "KEY=3");
        std::fs::File::create(repo.join("huge.log")).unwrap().set_len(INCLUDE_MAX_BYTES + 1).unwrap();
        run(&["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "rules", ".gitignore"]);
        let (rules, _) = create(&repo, "rules").unwrap();
        assert!(rules.join("api/.env.kept").exists());
        assert!(!rules.join("api/.gitignore").exists() && !rules.join("huge.log").exists());
        assert_eq!(git(&rules, &["status", "--porcelain"]).unwrap(), "", "clean after the whole copy");
        // A branch that does not ignore .env must not get one: `git add -A` would commit it.
        run(&["checkout", "-q", "-b", "older"]);
        write(".gitignore", "api/\n");
        write(".worktreeinclude", ".env*\n");
        run(&["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "other rules", ".gitignore"]);
        run(&["checkout", "-q", "-"]);
        let (old, _) = create_from(&repo, "old", "older").unwrap();
        assert!(!old.join(".env").exists());
        assert!(old.join("api/.env.local").exists(), "both ignore this one");
        assert_eq!(git(&old, &["status", "--porcelain"]).unwrap(), "");
    }

    #[test]
    fn status_diff_conflict_guard_clean_merge_and_safe_remove() {
        if Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let dir = tempfile::TempDir::new().unwrap();
        let repo = dir.path().join("shop");
        std::fs::create_dir(&repo).unwrap();
        let run = |cwd: &Path, args: &[&str]| {
            let out = Command::new("git").arg("-C").arg(cwd).args(args).output().unwrap();
            assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
        };
        run(&repo, &["init", "-q", "-b", "main"]);
        run(&repo, &["config", "user.email", "t@t"]);
        run(&repo, &["config", "user.name", "t"]);
        std::fs::write(repo.join("README.md"), "line 1\n").unwrap();
        run(&repo, &["add", "."]);
        run(&repo, &["commit", "-qm", "init"]);

        // 1. Clean newly created worktree: 0 ahead, cannot merge yet, commit refuses empty tree.
        let (tree, branch) = create(&repo, "claude-feat").unwrap();
        let st0 = status(&repo, &tree, &branch).unwrap();
        assert_eq!(st0["exists"], true);
        assert_eq!(st0["baseBranch"], "main");
        assert_eq!(st0["ahead"], 0);
        assert_eq!(st0["dirtyCount"], 0);
        assert_eq!(st0["canMerge"], false);
        assert!(commit(&tree, &branch, "nothing here", None).unwrap_err().contains("No uncommitted"));

        // 2. Uncommitted edit blocks merge & safe remove, and shows up in diff().
        std::fs::write(tree.join("feature.txt"), "hello world\n").unwrap();
        let st1 = status(&repo, &tree, &branch).unwrap();
        assert_eq!(st1["dirtyCount"], 1);
        assert_eq!(st1["canMerge"], false);
        assert!(clean_remove(&repo, &tree, &branch, false).is_err());
        let d1 = diff(&repo, &tree, &branch).unwrap();
        let d1_body = d1["body"].as_str().unwrap();
        assert!(d1_body.contains("feature.txt"));
        assert!(d1_body.contains("hello world"), "untracked new text file content should be previewed in diff");

        // 3. Commit in worktree via worktree::commit -> ahead=1, canMerge=true, safe remove still refuses unmerged commit.
        assert!(commit(&tree, &branch, "   ", None).unwrap_err().contains("commit message"));
        let committed = commit(&tree, &branch, "add feature", None).unwrap();
        assert_eq!(committed["committed"], true);
        assert_eq!(committed["fileCount"], 1);
        let st2 = status(&repo, &tree, &branch).unwrap();
        assert_eq!(st2["ahead"], 1);
        assert_eq!(st2["dirtyCount"], 0);
        assert_eq!(st2["canMerge"], true);
        assert_eq!(st2["changedFiles"][0]["path"], "feature.txt");
        let d2 = diff(&repo, &tree, &branch).unwrap();
        assert!(d2["body"].as_str().unwrap().contains("add feature"));
        assert!(d2["body"].as_str().unwrap().contains("+hello world"));
        assert!(clean_remove(&repo, &tree, &branch, false).is_err());

        // 4. Merge cleanly into main, then safe remove succeeds without force.
        let merged = merge(&repo, &tree, &branch).unwrap();
        assert_eq!(merged["merged"], true);
        assert_eq!(merged["baseBranch"], "main");
        assert_eq!(std::fs::read_to_string(repo.join("feature.txt")).unwrap().trim(), "hello world");
        let removed = clean_remove(&repo, &tree, &branch, false).unwrap();
        assert_eq!(removed["removed"], true);
        assert!(!tree.exists());

        // 5. Conflict guard leaves main untouched when both branches edit the same line.
        let (ct, cb) = create(&repo, "conflict-test").unwrap();
        std::fs::write(ct.join("README.md"), "branch version\n").unwrap();
        run(&ct, &["add", "README.md"]);
        run(&ct, &["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "branch edit"]);
        std::fs::write(repo.join("README.md"), "main version\n").unwrap();
        run(&repo, &["add", "README.md"]);
        run(&repo, &["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "main edit"]);

        let conflict_err = merge(&repo, &ct, &cb).unwrap_err();
        assert!(conflict_err.to_ascii_lowercase().contains("conflict"), "{conflict_err}");
        assert_eq!(std::fs::read_to_string(repo.join("README.md")).unwrap().trim(), "main version");
        assert!(porcelain_lines(&repo, true).is_empty(), "main repo must remain completely clean after refused merge");
        assert!(clean_remove(&repo, &ct, &cb, true).is_ok());
    }
}
