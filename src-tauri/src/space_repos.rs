//! Space repositories on this device (Round 2, Part A):
//!
//! - `desktop.spaceReposStatus { spaceId, wsPath? }`: checks each repo in the Space's
//!   `blueprint.repos` against `<ws>/repos/<name>` and reports `"cloned"`, `"missing"`, or
//!   `"conflict"` (folder exists without a matching `origin` remote), plus `gitAvailable`.
//! - `desktop.spaceRepoClone { spaceId, name?, wsPath? }`: clones one missing repo (or all
//!   missing repos if `name` is omitted) into `<ws>/repos/<name>`, never overwriting an existing
//!   folder. Reuses `controller::worktree` git runner (`CREATE_NO_WINDOW`, `GIT_TERMINAL_PROMPT=0`).

use crate::controller::worktree;
use crate::team::Team;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub(crate) fn dispatch(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "desktop.spaceReposStatus" => repos_status(team, p),
        "desktop.spaceRepoClone" => clone_repo_op(team, p),
        _ => Err(format!("Unknown space repos operation: {op}")),
    }
}

fn space_id(p: &Value) -> Result<&str, String> {
    p["spaceId"]
        .as_str()
        .map(str::trim)
        .filter(|id| !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        .ok_or_else(|| "Missing or invalid spaceId.".to_owned())
}

fn resolve_ws_path(team: &Team, space_id: &str, p: &Value) -> Option<PathBuf> {
    if let Some(raw) = p["wsPath"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
        return Some(PathBuf::from(raw));
    }
    let local = team.store().team("space-local-get", &json!({"spaceId": space_id})).ok()?;
    local["local"]["localWsPath"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
}

pub(crate) fn repo_state(ws_path: Option<&Path>, name: &str, url: &str, branch: Option<&str>) -> Value {
    let target = ws_path.map(|w| w.join("repos").join(name));
    let (state, actual_origin) = match target.as_deref() {
        None => ("missing", None),
        Some(dir) if !dir.exists() => ("missing", None),
        Some(dir) => {
            if let Some(origin) = worktree::remote_url(dir) {
                if worktree::normalize_git_url(&origin) == worktree::normalize_git_url(url) {
                    ("cloned", Some(origin))
                } else {
                    ("conflict", Some(origin))
                }
            } else {
                ("conflict", None)
            }
        }
    };
    json!({
        "name": name,
        "url": url,
        "branch": branch.unwrap_or(""),
        "state": state,
        "path": target.map(|t| t.to_string_lossy().into_owned()).unwrap_or_default(),
        "actualOrigin": actual_origin,
    })
}

/// Finds a repo under `<ws>/repos/` whose `origin` remote matches `remote_url` (normalized).
pub(crate) fn find_matching_repo(ws_path: &Path, remote_url: &str) -> Option<(String, PathBuf)> {
    let want = worktree::normalize_git_url(remote_url);
    if want.is_empty() {
        return None;
    }
    let repos_dir = ws_path.join("repos");
    let entries = std::fs::read_dir(&repos_dir).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::to_owned) else {
            continue;
        };
        if name.starts_with('.') || name.ends_with(".century-worktrees") {
            continue;
        }
        if let Some(origin) = worktree::remote_url(&path) {
            if worktree::normalize_git_url(&origin) == want {
                return Some((name, path));
            }
        }
    }
    None
}

fn space_repos_list(detail: &Value) -> Vec<(String, String, Option<String>)> {
    detail["space"]["blueprint"]["repos"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|r| {
            let name = r["name"].as_str()?.trim().to_owned();
            let url = r["url"].as_str()?.trim().to_owned();
            if name.is_empty() || url.is_empty() {
                return None;
            }
            let branch = r["branch"].as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned);
            Some((name, url, branch))
        })
        .collect()
}

fn repos_status(team: &Team, p: &Value) -> Result<Value, String> {
    let sid = space_id(p)?;
    let detail = team.space_api("GET", &format!("/v1/spaces/{sid}"), None)?;
    let ws = resolve_ws_path(team, sid, p);
    let git_ok = worktree::git_available();
    let list = space_repos_list(&detail);
    let repos: Vec<Value> = list
        .iter()
        .map(|(name, url, branch)| repo_state(ws.as_deref(), name, url, branch.as_deref()))
        .collect();
    Ok(json!({
        "spaceId": sid,
        "wsPath": ws.as_ref().map(|w| w.to_string_lossy().into_owned()).unwrap_or_default(),
        "gitAvailable": git_ok,
        "repos": repos,
    }))
}

fn clone_repo_op(team: &Team, p: &Value) -> Result<Value, String> {
    let sid = space_id(p)?;
    if !worktree::git_available() {
        return Ok(json!({
            "ok": false,
            "gitMissing": true,
            "error": "Git is not installed on this device. Check Tools to install Git first.",
            "results": [],
        }));
    }
    let ws = resolve_ws_path(team, sid, p)
        .ok_or("Set up this Space on this device first to choose your workspace folder.")?;
    let detail = team.space_api("GET", &format!("/v1/spaces/{sid}"), None)?;
    let list = space_repos_list(&detail);
    let only = p["name"].as_str().map(str::trim).filter(|s| !s.is_empty());

    let targets: Vec<_> = match only {
        Some(want) => list.into_iter().filter(|(n, _, _)| n == want).collect(),
        None => list,
    };
    if only.is_some() && targets.is_empty() {
        return Err(format!("Repository \"{}\" is not listed in this Space.", only.unwrap()));
    }

    let mut results = Vec::new();
    let mut all_ok = true;
    for (name, url, branch) in targets {
        if !crate::space_setup::repo_name_ok(&name) {
            all_ok = false;
            results.push(json!({"name": name, "ok": false, "state": "error", "error": "Invalid repo name."}));
            continue;
        }
        let target = ws.join("repos").join(&name);
        if target.exists() {
            let st = repo_state(Some(&ws), &name, &url, branch.as_deref());
            let already = st["state"] == "cloned";
            if !already {
                all_ok = false;
            }
            results.push(json!({
                "name": name,
                "ok": already,
                "state": st["state"],
                "path": st["path"],
                "skipped": already,
                "error": if already { Value::Null } else { json!("Folder already exists with a different remote.") },
            }));
            continue;
        }
        match worktree::clone_repo(&url, branch.as_deref(), &target) {
            Ok(()) => {
                results.push(json!({
                    "name": name,
                    "ok": true,
                    "state": "cloned",
                    "path": target.to_string_lossy(),
                }));
            }
            Err(err) => {
                all_ok = false;
                results.push(json!({
                    "name": name,
                    "ok": false,
                    "state": "missing",
                    "path": target.to_string_lossy(),
                    "error": err,
                }));
            }
        }
    }

    Ok(json!({
        "ok": all_ok,
        "gitMissing": false,
        "results": results,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    #[test]
    fn remote_url_matching_normalizes_https_ssh_and_dot_git() {
        assert_eq!(
            worktree::normalize_git_url("https://github.com/KJ-AIML/loom-pitch.git"),
            worktree::normalize_git_url("git@github.com:KJ-AIML/loom-pitch")
        );
        assert_eq!(
            worktree::normalize_git_url("ssh://git@github.com/KJ-AIML/loom-pitch.git/"),
            worktree::normalize_git_url("https://GitHub.com/KJ-AIML/loom-pitch")
        );
        assert_ne!(
            worktree::normalize_git_url("https://github.com/KJ-AIML/loom-pitch.git"),
            worktree::normalize_git_url("https://github.com/KJ-AIML/other.git")
        );
    }

    #[test]
    fn repo_state_distinguishes_missing_cloned_and_conflict() {
        if !worktree::git_available() {
            return;
        }
        let dir = tempfile::TempDir::new().unwrap();
        let ws = dir.path().join("loom-ws");
        std::fs::create_dir_all(ws.join("repos")).unwrap();

        // Missing
        let s0 = repo_state(Some(&ws), "loom-pitch", "https://github.com/org/loom-pitch.git", Some("main"));
        assert_eq!(s0["state"], "missing");

        // Folder exists but not a git repo -> conflict
        let target = ws.join("repos").join("loom-pitch");
        std::fs::create_dir_all(&target).unwrap();
        let s1 = repo_state(Some(&ws), "loom-pitch", "https://github.com/org/loom-pitch.git", Some("main"));
        assert_eq!(s1["state"], "conflict");

        // Git repo with different origin -> conflict
        let run = |args: &[&str]| assert!(Command::new("git").arg("-C").arg(&target).args(args).output().unwrap().status.success());
        run(&["init", "-q"]);
        run(&["remote", "add", "origin", "https://github.com/org/other.git"]);
        let s2 = repo_state(Some(&ws), "loom-pitch", "https://github.com/org/loom-pitch.git", Some("main"));
        assert_eq!(s2["state"], "conflict");
        assert_eq!(s2["actualOrigin"], "https://github.com/org/other.git");

        // Matching origin (even in SSH format) -> cloned, and find_matching_repo finds it
        run(&["remote", "set-url", "origin", "git@github.com:org/loom-pitch.git"]);
        let s3 = repo_state(Some(&ws), "loom-pitch", "https://github.com/org/loom-pitch.git", Some("main"));
        assert_eq!(s3["state"], "cloned");
        let found = find_matching_repo(&ws, "https://github.com/org/loom-pitch").unwrap();
        assert_eq!(found.0, "loom-pitch");
        assert_eq!(found.1, target);
    }
}
