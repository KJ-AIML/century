//! Auto checkpoint on turn end + "Continue here" on another device (Round 2, Part C).
//!
//! Checkpoint cards travel as ordinary thread messages ending with a tagged line:
//! `century-checkpoint: {"v":1,"repo":...,"remote":...,"branch":...,"commit":...}`
//! so they sync through the existing relay without a new route and remain visible when
//! the source device is switched off.

use crate::controller::worktree;
use crate::controller::Controller;
use crate::space_repos;
use crate::store::Store;
use crate::team::Team;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub const CHECKPOINT_TAG: &str = "century-checkpoint: ";
pub const DEBOUNCE_MS: i64 = 120_000; // 2 minutes per session

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Resolves the main git repository root for a worktree path via `git rev-parse --git-common-dir`.
pub(crate) fn repo_root_for_worktree(tree: &Path) -> Option<PathBuf> {
    let common = worktree::git(tree, &["rev-parse", "--git-common-dir"]).ok()?;
    let p = PathBuf::from(&common);
    let abs = if p.is_absolute() { p } else { tree.join(p) };
    let canon = std::fs::canonicalize(&abs).unwrap_or(abs);
    if canon.file_name().and_then(|n| n.to_str()) == Some(".git") {
        canon.parent().map(Path::to_path_buf)
    } else {
        Some(canon)
    }
}

fn find_session_task(store: &Store, session: &Value, hint: Option<&str>) -> Option<String> {
    if let Some(t) = hint.filter(|s| !s.trim().is_empty()) {
        return Some(t.to_owned());
    }
    if let Some(t) = session["taskId"].as_str().filter(|s| !s.trim().is_empty()) {
        return Some(t.to_owned());
    }
    let id = session["id"].as_str()?;
    let snap = store.apply("snapshot", json!({})).ok()?;
    snap["tasks"]
        .as_array()?
        .iter()
        .find(|t| {
            t["archived"] != true
                && t["participants"]
                    .as_array()
                    .is_some_and(|ps| ps.iter().any(|p| p.as_str() == Some(id)))
        })
        .and_then(|t| t["id"].as_str().map(str::to_owned))
}

fn space_auto_checkpoint_enabled(team: Option<&Team>, store: &Store, workspace_id: &str) -> bool {
    let Some(team) = team else {
        return true;
    };
    let Ok(local_list) = store.team("space-local-list", &json!({})) else {
        return true;
    };
    let Some(space_id) = local_list
        .as_array()
        .into_iter()
        .flatten()
        .find(|r| r["workspaceId"].as_str() == Some(workspace_id))
        .and_then(|r| r["spaceId"].as_str())
    else {
        return true;
    };
    let Ok(detail) = team.space_api("GET", &format!("/v1/spaces/{space_id}"), None) else {
        return true;
    };
    detail["space"]["blueprint"]["autoCheckpoint"].as_bool().unwrap_or(true)
}

/// CLI entrypoint (`century-board wait`): runs debounced auto-checkpoint for `session_id`.
pub fn run_from_cli(store: &Store, session_id: &str) -> Result<Value, String> {
    run_for_session(store, None, session_id, false, None)
}

/// Runs an auto-checkpoint for `session_id` if eligible.
/// - `force = true` bypasses the 2-minute debounce (used on `handoff.finish` and explicit calls).
pub(crate) fn run_for_session(
    store: &Store,
    team: Option<&Team>,
    session_id: &str,
    force: bool,
    task_id_hint: Option<&str>,
) -> Result<Value, String> {
    let session = store.apply("session.get", json!({"sessionId": session_id}))?;
    if session["mode"] == "sample" || session.get("roomPeer").is_some_and(|v| !v.is_null()) {
        return Ok(json!({"skipped": "not_local"}));
    }

    let state = store.apply("session.checkpoint.get", json!({"sessionId": session_id}))?;
    if state["enabled"] == false {
        return Ok(json!({"skipped": "session_disabled"}));
    }

    let ws_id = session["workspaceId"].as_str().unwrap_or("");
    if !space_auto_checkpoint_enabled(team, store, ws_id) {
        return Ok(json!({"skipped": "space_disabled"}));
    }

    let now = now_ms();
    let last_at = state["lastCheckpointAt"].as_i64().unwrap_or(0);
    if !force && last_at > 0 && now.saturating_sub(last_at) < DEBOUNCE_MS {
        return Ok(json!({"skipped": "debounced"}));
    }

    let tree_str = session["worktree"].as_str().map(str::trim).filter(|s| !s.is_empty());
    let branch_str = session["branch"].as_str().map(str::trim).filter(|s| !s.is_empty());

    // Sessions running directly on the base/default branch are NEVER auto-committed.
    let (Some(tree_s), Some(branch)) = (tree_str, branch_str) else {
        let hint = store.apply("session.checkpoint.hint", json!({"sessionId": session_id}))?;
        let shown_now = hint["alreadyShown"] != true;
        if shown_now {
            if let Some(run_id) = session["runId"].as_str() {
                let _ = store.apply(
                    "log.add",
                    json!({
                        "sessionId": session_id,
                        "runId": run_id,
                        "role": "system",
                        "body": "Turn on Own git worktree so Century can save this work to git.",
                    }),
                );
            }
        }
        return Ok(json!({"skipped": "no_worktree", "hintShown": shown_now}));
    };

    let tree = PathBuf::from(tree_s);
    if !tree.is_dir() {
        return Ok(json!({"skipped": "missing_worktree"}));
    }
    let repo = repo_root_for_worktree(&tree).or_else(|| {
        let ws = store.apply("workspace.get", json!({"workspaceId": ws_id})).ok()?;
        ws["path"].as_str().map(PathBuf::from)
    });
    let Some(repo) = repo else {
        return Ok(json!({"skipped": "no_repo"}));
    };

    let device = store.team("space-device-info", &json!({})).unwrap_or_default();
    let device_name = device["deviceName"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("This device");
    let device_id = device["deviceId"].as_str().unwrap_or("");
    let agent_name = session["name"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("Agent");

    let res = worktree::checkpoint(&repo, &tree, branch, agent_name, device_name)?;
    let changed = res["changed"] == true;
    let skipped_large = res["skippedLarge"].as_array().cloned().unwrap_or_default();
    if !changed && skipped_large.is_empty() {
        return Ok(json!({"skipped": "no_changes"}));
    }

    let _ = store.apply("session.checkpoint.mark", json!({"sessionId": session_id, "at": now}));

    let card = json!({
        "v": 1,
        "repo": res["repo"].as_str().unwrap_or(""),
        "remote": res["remote"].as_str().unwrap_or(""),
        "branch": res["branch"].as_str().unwrap_or(branch),
        "commit": res["commit"].as_str().unwrap_or(""),
        "files": res["fileCount"].as_u64().unwrap_or(0),
        "changed": res["files"],
        "skippedLarge": skipped_large,
        "pushed": res["pushed"] == true,
        "pushError": res["pushError"].as_str().unwrap_or(""),
        "device": device_name,
        "deviceId": device_id,
        "agent": agent_name,
        "provider": session["provider"].as_str().unwrap_or("Claude"),
        "role": session["role"].as_str().unwrap_or(""),
        "sessionId": session_id,
        "at": now,
    });

    if let Some(task_id) = find_session_task(store, &session, task_id_hint) {
        let repo_label = card["repo"].as_str().unwrap_or("repo");
        let sha = card["commit"].as_str().unwrap_or("");
        let n = card["files"].as_u64().unwrap_or(0);
        let headline = if card["pushed"] == true {
            format!(
                "Saved to git · {repo_label} ({branch} · {sha}) · {n} {}",
                if n == 1 { "file" } else { "files" }
            )
        } else {
            format!(
                "Saved locally · {repo_label} ({branch} · {sha}) · {n} {}",
                if n == 1 { "file" } else { "files" }
            )
        };
        let body = format!("{headline}\n{CHECKPOINT_TAG}{card}");
        let _ = store.apply(
            "message.post",
            json!({
                "taskId": task_id,
                "sessionId": session_id,
                "kind": "result",
                "body": body,
                "route": false,
            }),
        );
    }

    Ok(json!({
        "ok": true,
        "card": card,
    }))
}

/// "Continue here" on another device:
/// 1. Find the repo under `<ws>/repos/` matching the card's `origin` URL (else return `needsClone: true`).
/// 2. `git fetch origin <branch>`.
/// 3. Create a NEW session worktree from `origin/<branch>` on a new branch `century/<label>`.
/// 4. Create a session with the same agent profile and a handoff-style first message.
/// 5. Post "<agent> continues on <this device> from <branch>" in the thread.
pub(crate) fn continue_here(team: &Team, core: &Controller, p: &Value) -> Result<Value, String> {
    let space_id = p["spaceId"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Missing spaceId.")?;
    let task_id = p["taskId"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Missing taskId.")?;
    let card = &p["card"];
    let remote = card["remote"].as_str().map(str::trim).unwrap_or("");
    let source_branch = card["branch"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Checkpoint card has no branch.")?;
    let source_repo = card["repo"].as_str().map(str::trim).unwrap_or("");
    let commit = card["commit"].as_str().unwrap_or("");
    let source_device = card["device"].as_str().unwrap_or("another device");
    let agent_name = card["agent"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Agent");
    let provider = card["provider"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Claude");
    let role = card["role"].as_str().unwrap_or("");

    let local = team
        .store()
        .team("space-local-get", &json!({"spaceId": space_id}))?;
    let ws_path_str = local["local"]["localWsPath"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or("Set up this Space on this device first.")?;
    let workspace_id = local["local"]["workspaceId"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or("Space workspace is not bound on this device.")?;
    let ws_path = PathBuf::from(ws_path_str);

    let matched = if !remote.is_empty() {
        space_repos::find_matching_repo(&ws_path, remote)
    } else if !source_repo.is_empty() {
        let candidate = ws_path.join("repos").join(source_repo);
        candidate.is_dir().then(|| (source_repo.to_owned(), candidate))
    } else {
        None
    };

    let Some((repo_name, repo_path)) = matched else {
        return Ok(json!({
            "ok": false,
            "needsClone": true,
            "repo": source_repo,
            "remote": remote,
            "spaceId": space_id,
        }));
    };

    worktree::fetch_branch(&repo_path, source_branch)?;

    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_micros() % 0x100_0000)
        .unwrap_or(0);
    let label = format!("{}-{stamp:06x}", worktree::slug(agent_name));
    let start_point = format!("origin/{source_branch}");

    let changed_list: Vec<&str> = card["changed"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .take(15)
        .collect();
    let files_summary = if changed_list.is_empty() {
        String::new()
    } else {
        format!("\nChanged files: {}", changed_list.join(", "))
    };
    let first_message = format!(
        "Continuing work from branch `{source_branch}` in `{repo_name}` (commit `{commit}`, saved by {agent_name} on {source_device}).{files_summary}\n\nContinue the work from this branch."
    );

    let mode = p["mode"].as_str().unwrap_or("linked");
    let skip_launch = p["skipLaunch"].as_bool().unwrap_or(false);
    let create_payload = json!({
        "workspaceId": workspace_id,
        "provider": provider,
        "mode": mode,
        "name": agent_name,
        "role": role,
        "locator": format!("{provider} · {repo_name}"),
        "taskId": task_id,
        "worktree": true,
        "worktreeRepo": repo_path.to_string_lossy(),
        "worktreeStartPoint": start_point,
        "worktreeLabel": label,
        "firstMessage": first_message,
        "inApp": !skip_launch && mode == "linked",
        "startTerminal": false,
    });
    let session = core.dispatch("session.create", create_payload)?;

    let device = team
        .store()
        .team("space-device-info", &json!({}))
        .unwrap_or_default();
    let this_device = device["deviceName"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or("this device");

    let note = format!("{agent_name} continues on {this_device} from {source_branch}");
    let _ = team.store().apply(
        "message.post",
        json!({
            "taskId": task_id,
            "kind": "note",
            "body": note,
            "route": false,
        }),
    );

    Ok(json!({
        "ok": true,
        "session": session,
        "repo": repo_name,
        "sourceBranch": source_branch,
        "branch": session["branch"],
        "worktree": session["worktree"],
    }))
}

/// View diff for a checkpoint card (fetches `origin/<branch>` if needed).
pub(crate) fn diff_card(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = p["spaceId"].as_str().map(str::trim).filter(|s| !s.is_empty());
    let remote = p["remote"].as_str().map(str::trim).unwrap_or("");
    let repo_name = p["repo"].as_str().map(str::trim).unwrap_or("");
    let branch = p["branch"].as_str().map(str::trim).unwrap_or("");
    let commit = p["commit"].as_str().map(str::trim).unwrap_or("");

    let mut repo_path: Option<PathBuf> = None;
    if let Some(sid) = space_id {
        if let Ok(local) = team.store().team("space-local-get", &json!({"spaceId": sid})) {
            if let Some(ws) = local["local"]["localWsPath"].as_str().filter(|s| !s.is_empty()) {
                let ws_path = Path::new(ws);
                if !remote.is_empty() {
                    repo_path = space_repos::find_matching_repo(ws_path, remote).map(|(_, p)| p);
                }
                if repo_path.is_none() && !repo_name.is_empty() {
                    let cand = ws_path.join("repos").join(repo_name);
                    if cand.is_dir() {
                        repo_path = Some(cand);
                    }
                }
            }
        }
    }
    let Some(repo) = repo_path else {
        return Err("Clone this repository on this device first to view its diff.".into());
    };

    if !commit.is_empty() && worktree::commit_diff(&repo, commit).is_ok() {
        return worktree::commit_diff(&repo, commit);
    }
    if !branch.is_empty() {
        let _ = worktree::fetch_branch(&repo, branch);
        if !commit.is_empty() {
            if let Ok(d) = worktree::commit_diff(&repo, commit) {
                return Ok(d);
            }
        }
        return worktree::commit_diff(&repo, &format!("origin/{branch}"));
    }
    Err("Could not find that commit in the local repository.".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    fn run_git(cwd: &Path, args: &[&str]) {
        let out = Command::new("git").arg("-C").arg(cwd).args(args).output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    fn init_repo_with_bare_origin(dir: &Path) -> (PathBuf, PathBuf) {
        let bare = dir.join("origin.git");
        std::fs::create_dir_all(&bare).unwrap();
        run_git(&bare, &["init", "--bare", "-q"]);

        let repo = dir.join("loom-pitch");
        std::fs::create_dir_all(&repo).unwrap();
        run_git(&repo, &["init", "-q", "-b", "main"]);
        run_git(&repo, &["config", "user.email", "test@century.local"]);
        run_git(&repo, &["config", "user.name", "Test"]);
        std::fs::write(repo.join("README.md"), "# Pitch\n").unwrap();
        run_git(&repo, &["add", "."]);
        run_git(&repo, &["commit", "-qm", "init"]);
        run_git(&repo, &["remote", "add", "origin", bare.to_str().unwrap()]);
        run_git(&repo, &["push", "-u", "origin", "main"]);
        (repo, bare)
    }

    #[test]
    fn checkpoint_skips_clean_and_large_files_and_pushes_to_origin() {
        if !worktree::git_available() {
            return;
        }
        let dir = tempfile::TempDir::new().unwrap();
        let (repo, bare) = init_repo_with_bare_origin(dir.path());
        let (tree, branch) = worktree::create_from(&repo, "cutter-1", "HEAD").unwrap();

        // 1. Clean tree -> no commit
        let clean = worktree::checkpoint(&repo, &tree, &branch, "Cutter", "PC").unwrap();
        assert_eq!(clean["changed"], false);

        // 2. Edit a normal file + add a >20 MB file -> normal file committed & pushed, big file skipped
        std::fs::write(tree.join("slides.md"), "# Slide 1\n").unwrap();
        let big_file = tree.join("huge.bin");
        let f = std::fs::File::create(&big_file).unwrap();
        f.set_len(worktree::CHECKPOINT_MAX_FILE_BYTES + 1024).unwrap();
        drop(f);

        let res = worktree::checkpoint(&repo, &tree, &branch, "Cutter", "PC").unwrap();
        assert_eq!(res["changed"], true);
        assert_eq!(res["pushed"], true);
        assert_eq!(res["fileCount"], 1);
        assert_eq!(res["files"], json!(["slides.md"]));
        assert_eq!(res["skippedLarge"], json!(["huge.bin"]));

        // Verify the branch actually landed on the bare remote without force
        let remote_sha = worktree::git(&bare, &["rev-parse", "--short", &branch]).unwrap();
        assert_eq!(remote_sha, res["commit"].as_str().unwrap());

        // 3. Never commits/pushes on base branch
        std::fs::write(repo.join("dirty.txt"), "nope").unwrap();
        assert!(worktree::checkpoint(&repo, &repo, "main", "Cutter", "PC").is_err());

        // 4. Push failure keeps local commit and reports error
        run_git(&tree, &["remote", "set-url", "origin", "https://127.0.0.1:1/nonexistent.git"]);
        std::fs::write(tree.join("slides.md"), "# Slide 2\n").unwrap();
        let fail_res = worktree::checkpoint(&repo, &tree, &branch, "Cutter", "PC").unwrap();
        assert_eq!(fail_res["changed"], true);
        assert_eq!(fail_res["pushed"], false);
        assert!(!fail_res["pushError"].as_str().unwrap().is_empty());
        // Local commit was kept!
        let head = worktree::git(&tree, &["rev-parse", "--short", "HEAD"]).unwrap();
        assert_eq!(head, fail_res["commit"].as_str().unwrap());
    }

    #[test]
    fn continue_here_creates_new_branch_from_origin_branch() {
        if !worktree::git_available() {
            return;
        }
        let dir = tempfile::TempDir::new().unwrap();
        let (repo_a, bare) = init_repo_with_bare_origin(dir.path());
        let (tree_a, branch_a) = worktree::create_from(&repo_a, "cutter-pc", "HEAD").unwrap();
        std::fs::write(tree_a.join("deck.html"), "<h1>Deck</h1>").unwrap();
        let cp = worktree::checkpoint(&repo_a, &tree_a, &branch_a, "Cutter", "PC").unwrap();
        assert_eq!(cp["pushed"], true);

        // Clone bare into repo_b (simulating device B)
        let repo_b = dir.path().join("mac-ws").join("repos").join("loom-pitch");
        worktree::clone_repo(bare.to_str().unwrap(), Some("main"), &repo_b).unwrap();
        worktree::fetch_branch(&repo_b, &branch_a).unwrap();

        // Create a NEW worktree from origin/<branch_a> on a NEW branch
        let (tree_b, branch_b) = worktree::create_from(&repo_b, "cutter-mac", &format!("origin/{branch_a}")).unwrap();
        assert_ne!(branch_a, branch_b);
        assert_eq!(std::fs::read_to_string(tree_b.join("deck.html")).unwrap(), "<h1>Deck</h1>");
    }

    #[test]
    fn non_worktree_session_never_auto_commits_and_logs_one_time_hint() {
        let dir = tempfile::TempDir::new().unwrap();
        let store = Store::open(&dir.path().join("board.db")).unwrap();
        let ws_dir = dir.path().join("ws");
        std::fs::create_dir_all(&ws_dir).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "S", "path": ws_dir})).unwrap();
        let sess = store
            .apply("session.create", json!({"workspaceId": ws["id"], "provider": "Claude", "mode": "linked", "name": "Cal", "locator": "t"}))
            .unwrap();
        let sid = sess["id"].as_str().unwrap();

        let first = run_for_session(&store, None, sid, false, None).unwrap();
        assert_eq!(first["skipped"], "no_worktree");
        assert_eq!(first["hintShown"], true);

        let second = run_for_session(&store, None, sid, false, None).unwrap();
        assert_eq!(second["skipped"], "no_worktree");
        assert_eq!(second["hintShown"], false, "hint is shown only once");
    }
}
