//! Optional per-session git worktrees. Each session gets its own branch and checkout
//! beside the project folder, so parallel agents never edit the same files.
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

const DIFF_BYTE_LIMIT: usize = 256 * 1024;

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
    let out = out
        .trim_end_matches('-')
        .chars()
        .take(40)
        .collect::<String>();
    if out.is_empty() {
        "session".into()
    } else {
        out
    }
}

/// Where the worktree for `label` lives: `<parent>/<repo>.century-worktrees/<label>`,
/// outside the repository so it never shows up as untracked files.
pub(super) fn plan(repo: &Path, label: &str) -> Result<(PathBuf, String), String> {
    let folder = repo
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or("The project folder has no name to place worktrees beside.")?;
    let parent = repo
        .parent()
        .ok_or("The project folder has no parent folder for worktrees.")?;
    let path = parent
        .join(format!("{folder}.century-worktrees"))
        .join(label);
    Ok((path, format!("century/{label}")))
}

fn git_raw(repo: &Path, args: &[&str]) -> Result<Output, String> {
    let mut command = Command::new("git");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flash from the GUI app
    }
    command
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .map_err(|e| format!("Git is needed for a session worktree: {e}"))
}

fn git(repo: &Path, args: &[&str]) -> Result<String, String> {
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

fn git_readonly(repo: &Path, args: &[&str]) -> Result<String, String> {
    let mut full = Vec::with_capacity(args.len() + 1);
    full.push("--no-optional-locks");
    full.extend_from_slice(args);
    git(repo, &full)
}

/// Current checked-out branch in the main project repository.
pub(super) fn base_branch(repo: &Path) -> Result<String, String> {
    git_readonly(repo, &["symbolic-ref", "--short", "HEAD"]).map_err(|_| {
        "Check out a branch in the main repository before merging or inspecting worktrees."
            .to_string()
    })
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
pub(super) fn create(repo: &Path, label: &str) -> Result<(PathBuf, String), String> {
    if git(repo, &["rev-parse", "--is-inside-work-tree"]).as_deref() != Ok("true") {
        return Err("A session worktree needs the project folder to be a git repository.".into());
    }
    git(repo, &["rev-parse", "--verify", "HEAD"]).map_err(|_| {
        "Make a first commit before giving sessions their own worktrees.".to_string()
    })?;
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
                (!code.is_empty() && !file.is_empty())
                    .then(|| json!({"status": code, "path": file}))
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
        Some(format!(
            "Main repository ({base}) has uncommitted changes to tracked files."
        ))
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
        if base.is_empty() {
            "(detached HEAD)"
        } else {
            &base
        },
        ahead,
        dirty_count
    ));

    if !base.is_empty() && ahead > 0 {
        let log_range = format!("{base}..HEAD");
        let log =
            git_readonly(tree, &["log", "--oneline", "-n", "40", &log_range]).unwrap_or_default();
        if !log.is_empty() {
            sections.push(format!("=== Commits ({ahead}) ===\n{log}"));
        }
        let diff_range = format!("{base}...HEAD");
        let stat = git_readonly(tree, &["diff", "--stat", &diff_range]).unwrap_or_default();
        let patch = git_readonly(tree, &["diff", &diff_range]).unwrap_or_default();
        if !stat.is_empty() || !patch.is_empty() {
            sections.push(format!(
                "=== Committed diff ({diff_range}) ===\n{stat}\n\n{patch}"
            ));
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
                        let suffix = if bytes.len() > 8 * 1024 {
                            "\n[file preview truncated at 8 KiB]"
                        } else {
                            ""
                        };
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
        return Err(format!(
            "Branch {branch} has no new commits ahead of {base}."
        ));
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

/// Stage and commit all uncommitted files inside the session's isolated worktree.
pub(super) fn commit(tree: &Path, branch: &str, message: &str) -> Result<Value, String> {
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
    git(tree, &["add", "-A"])?;
    if let Err(err) = git(tree, &["commit", "-m", msg]) {
        if err
            .to_ascii_lowercase()
            .contains("please tell me who you are")
            || err.to_ascii_lowercase().contains("author identity unknown")
        {
            return Err(
                "Git author identity is not configured. Run `git config user.name` and `git config user.email`, then retry."
                    .into(),
            );
        }
        return Err(err);
    }
    let head = git_readonly(tree, &["rev-parse", "--short", "HEAD"]).unwrap_or_default();
    Ok(json!({
        "committed": true,
        "branch": branch,
        "commit": head,
        "fileCount": dirty.len(),
        "message": msg,
    }))
}

/// Remove a session's worktree and branch safely; refuses uncommitted/unmerged work unless `force` is true.
pub(super) fn clean_remove(
    repo: &Path,
    tree: &Path,
    branch: &str,
    force: bool,
) -> Result<Value, String> {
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
        let run = |args: &[&str]| {
            assert!(
                Command::new("git")
                    .arg("-C")
                    .arg(&repo)
                    .args(args)
                    .output()
                    .unwrap()
                    .status
                    .success(),
                "{args:?}"
            )
        };
        // A plain folder is refused with a clear message.
        assert!(create(&repo, "a").unwrap_err().contains("git repository"));
        run(&["init", "-q"]);
        assert!(create(&repo, "a").unwrap_err().contains("first commit"));
        std::fs::write(repo.join("README.md"), "hi").unwrap();
        run(&["add", "."]);
        run(&[
            "-c",
            "user.email=t@t",
            "-c",
            "user.name=t",
            "commit",
            "-qm",
            "init",
        ]);
        let (path, branch) = create(&repo, "claude-lead-1").unwrap();
        assert!(path.join("README.md").is_file());
        assert_eq!(
            git(&path, &["rev-parse", "--abbrev-ref", "HEAD"]).unwrap(),
            branch
        );
        assert!(create(&repo, "claude-lead-1")
            .unwrap_err()
            .contains("already exists"));
        // Rollback removes both the worktree directory and its branch cleanly.
        remove(&repo, &path, &branch);
        assert!(!path.exists(), "removed worktree directory should be gone");
        assert!(
            git(&repo, &["rev-parse", "--verify", &branch]).is_err(),
            "removed branch should be gone"
        );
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
            let out = Command::new("git")
                .arg("-C")
                .arg(cwd)
                .args(args)
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "{args:?}: {}",
                String::from_utf8_lossy(&out.stderr)
            );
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
        assert!(commit(&tree, &branch, "nothing here")
            .unwrap_err()
            .contains("No uncommitted"));

        // 2. Uncommitted edit blocks merge & safe remove, and shows up in diff().
        std::fs::write(tree.join("feature.txt"), "hello world\n").unwrap();
        let st1 = status(&repo, &tree, &branch).unwrap();
        assert_eq!(st1["dirtyCount"], 1);
        assert_eq!(st1["canMerge"], false);
        assert!(clean_remove(&repo, &tree, &branch, false).is_err());
        let d1 = diff(&repo, &tree, &branch).unwrap();
        let d1_body = d1["body"].as_str().unwrap();
        assert!(d1_body.contains("feature.txt"));
        assert!(
            d1_body.contains("hello world"),
            "untracked new text file content should be previewed in diff"
        );

        // 3. Commit in worktree via worktree::commit -> ahead=1, canMerge=true, safe remove still refuses unmerged commit.
        assert!(commit(&tree, &branch, "   ")
            .unwrap_err()
            .contains("commit message"));
        let committed = commit(&tree, &branch, "add feature").unwrap();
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
        assert_eq!(
            std::fs::read_to_string(repo.join("feature.txt"))
                .unwrap()
                .trim(),
            "hello world"
        );
        let removed = clean_remove(&repo, &tree, &branch, false).unwrap();
        assert_eq!(removed["removed"], true);
        assert!(!tree.exists());

        // 5. Conflict guard leaves main untouched when both branches edit the same line.
        let (ct, cb) = create(&repo, "conflict-test").unwrap();
        std::fs::write(ct.join("README.md"), "branch version\n").unwrap();
        run(&ct, &["add", "README.md"]);
        run(
            &ct,
            &[
                "-c",
                "user.email=t@t",
                "-c",
                "user.name=t",
                "commit",
                "-qm",
                "branch edit",
            ],
        );
        std::fs::write(repo.join("README.md"), "main version\n").unwrap();
        run(&repo, &["add", "README.md"]);
        run(
            &repo,
            &[
                "-c",
                "user.email=t@t",
                "-c",
                "user.name=t",
                "commit",
                "-qm",
                "main edit",
            ],
        );

        let conflict_err = merge(&repo, &ct, &cb).unwrap_err();
        assert!(
            conflict_err.to_ascii_lowercase().contains("conflict"),
            "{conflict_err}"
        );
        assert_eq!(
            std::fs::read_to_string(repo.join("README.md"))
                .unwrap()
                .trim(),
            "main version"
        );
        assert!(
            porcelain_lines(&repo, true).is_empty(),
            "main repo must remain completely clean after refused merge"
        );
        assert!(clean_remove(&repo, &ct, &cb, true).is_ok());
    }
}
