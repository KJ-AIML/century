//! Space repositories on this device (Round 2, Part A):
//!
//! - `desktop.spaceReposStatus { spaceId, wsPath? }`: checks each repo in the Space's
//!   `blueprint.repos` against `<ws>/repos/<name>` and reports `"cloned"`, `"missing"`, or
//!   `"conflict"` (folder exists without a matching `origin` remote), plus `gitAvailable`.
//! - `desktop.spaceRepoClone { spaceId, name?, wsPath? }`: clones one missing repo (or all
//!   missing repos if `name` is omitted) into `<ws>/repos/<name>`, never overwriting an existing
//!   folder. Reuses `controller::worktree` git runner (`CREATE_NO_WINDOW`, `GIT_TERMINAL_PROMPT=0`).
//! - `desktop.spaceRepoInspect { spaceId, name, path }`: reads a folder the owner picked and says
//!   whether it is a checkout of that Space repo. Changes nothing.
//! - `desktop.spaceRepoLink { spaceId, name, path, wsPath? }`: uses that checkout where it is:
//!   `<ws>/repos/<name>` becomes a directory link to it (symlink; junction on Windows), so agents,
//!   status and checkpoints find it like a clone. The checkout is never moved, copied or edited.
//! - `desktop.spaceRepoUnlink { spaceId, name, wsPath? }`: removes only that link, never a folder.

use crate::controller::worktree;
use crate::team::Team;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

pub(crate) fn dispatch(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "desktop.spaceReposStatus" => repos_status(team, p),
        "desktop.spaceRepoClone" => clone_repo_op(team, p),
        "desktop.spaceRepoInspect" => {
            let (_, url) = listed_repo(team, p)?;
            Ok(inspect(picked_path(p)?, &url)?.1)
        }
        "desktop.spaceRepoLink" => {
            let (name, url) = listed_repo(team, p)?;
            let ws = resolve_ws_path(team, space_id(p)?, p)
                .ok_or("Set up this Space on this device first to choose your workspace folder.")?;
            link(&ws, &name, &url, picked_path(p)?)
        }
        "desktop.spaceRepoUnlink" => {
            let name = p["name"].as_str().map(str::trim).unwrap_or("");
            let ws = resolve_ws_path(team, space_id(p)?, p).ok_or("This Space is not set up on this device.")?;
            unlink(&ws, name)
        }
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
        return Some(crate::spaces::expand_home(raw));
    }
    let local = team.store().team("space-local-get", &json!({"spaceId": space_id})).ok()?;
    local["local"]["localWsPath"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
}

/// The Space as its relay has it. The setup wizard sends `relayId` for a Space this device has
/// not joined yet; it is read from that relay, like `desktop.spaceOnboard` does.
pub(crate) fn space_detail(team: &Team, p: &Value) -> Result<Value, String> {
    let sid = space_id(p)?;
    match crate::relay_route::requested_relay(p)? {
        None => team.space_api("GET", &format!("/v1/spaces/{sid}"), None),
        Some(relay) => {
            let ctx = team.space_context(sid, Some(relay))?;
            let path_id = ctx.path_id.clone().unwrap_or_else(|| sid.to_owned());
            team.relay_call(&ctx, "GET", &format!("/v1/spaces/{path_id}"), None)
        }
    }
}

/// The Space repo `name` names, as `(name, url)`.
fn listed_repo(team: &Team, p: &Value) -> Result<(String, String), String> {
    let name = p["name"].as_str().map(str::trim).unwrap_or("");
    let detail = space_detail(team, p)?;
    space_repos_list(&detail)
        .into_iter()
        .find(|(n, _, _)| n == name && crate::space_setup::repo_name_ok(n))
        .map(|(n, url, _)| (n, url))
        .ok_or_else(|| format!("Repository \"{name}\" is not listed in this Space."))
}

fn picked_path(p: &Value) -> Result<&Path, String> {
    p["path"]
        .as_str()
        .map(Path::new)
        .filter(|path| path.is_absolute())
        .ok_or_else(|| "Choose a folder first.".to_owned())
}

/// The folder a link at `target` points to, or `None` when `target` is not a link.
fn link_target(target: &Path) -> Option<PathBuf> {
    let meta = std::fs::symlink_metadata(target).ok()?;
    meta.file_type().is_symlink().then(|| std::fs::read_link(target).unwrap_or_else(|_| target.to_path_buf()))
}

/// `path` as people write it: the home folder is `~`, without Windows' `\\?\` prefix.
pub(crate) fn display_path(path: &Path) -> String {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    let text = plain_path(path);
    match home.as_deref().and_then(|h| Path::new(&text).strip_prefix(h).ok().map(Path::to_path_buf)) {
        Some(rest) if !rest.as_os_str().is_empty() => Path::new("~").join(rest).to_string_lossy().into_owned(),
        _ => text,
    }
}

pub(crate) fn plain_path(path: &Path) -> String {
    let text = path.to_string_lossy().into_owned();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC") => rest.to_owned(),
        _ => text,
    }
}

/// A remote URL safe to show: `https://user:token@host/...` loses its credentials.
pub(crate) fn without_credentials(url: &str) -> String {
    let Some((scheme, rest)) = url.split_once("://") else { return url.to_owned() };
    let (auth, path) = rest.split_at(rest.find('/').unwrap_or(rest.len()));
    match auth.rsplit_once('@') {
        Some((user, host)) if !(scheme == "ssh" && user == "git") => format!("{scheme}://{host}{path}"),
        _ => url.to_owned(),
    }
}

/// Reads a picked folder: the checkout's root and what the UI shows about it. `state` is
/// `"match"`, `"different"` (another remote), `"no-remote"` or `"not-git"`.
fn inspect(picked: &Path, url: &str) -> Result<(PathBuf, Value), String> {
    let folder = std::fs::canonicalize(picked).map_err(|_| "Century can't open that folder.".to_owned())?;
    let Ok(top) = worktree::git(&folder, &["rev-parse", "--show-toplevel"]) else {
        let info = json!({"state": "not-git", "path": plain_path(&folder), "display": display_path(&folder)});
        return Ok((folder, info));
    };
    let root = std::fs::canonicalize(&top).unwrap_or_else(|_| PathBuf::from(&top));
    let origin = worktree::remote_url(&root);
    let state = match origin.as_deref() {
        None => "no-remote",
        Some(o) if worktree::normalize_git_url(o) == worktree::normalize_git_url(url) => "match",
        Some(_) => "different",
    };
    // Read only: no index refresh, and no fsmonitor program from the folder's own config.
    let changed = worktree::git(&root, &["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain=v1"])
        .map(|out| out.lines().filter(|l| !l.trim().is_empty()).count())
        .unwrap_or(0);
    let info = json!({
        "state": state,
        "path": plain_path(&root),
        "display": display_path(&root),
        "folder": root.file_name().and_then(|n| n.to_str()).unwrap_or(""),
        "origin": origin.as_deref().map(without_credentials),
        "branch": worktree::git(&root, &["symbolic-ref", "--short", "HEAD"]).unwrap_or_default(),
        "changed": changed,
    });
    Ok((root, info))
}

fn link(ws: &Path, name: &str, url: &str, picked: &Path) -> Result<Value, String> {
    let (root, info) = inspect(picked, url)?;
    if info["state"] != "match" {
        return Err(format!("That folder is not a checkout of {name}."));
    }
    if !ws.is_absolute() {
        return Err("Choose the workspace folder with Browse first.".into());
    }
    let repos = ws.join("repos");
    let target = repos.join(name);
    if std::fs::symlink_metadata(&target).is_ok() {
        return Err(format!("repos/{name} already exists in this workspace."));
    }
    // A link made inside the checkout (it holds the workspace, or is repos/ itself, or repos/ is
    // a link into it) would write to the owner's repository and contain itself.
    let repos_real = repos
        .ancestors()
        .find_map(|dir| std::fs::canonicalize(dir).ok())
        .unwrap_or_else(|| repos.clone());
    if repos_real.starts_with(&root) {
        return Err("The workspace folder is inside that repository. Choose another folder.".into());
    }
    std::fs::create_dir_all(&repos).map_err(|e| format!("Could not create repos folder: {e}"))?;
    make_dir_link(&root, &target).map_err(|e| format!("Could not link repos/{name}: {e}"))?;
    Ok(json!({"ok": true, "repo": repo_state(Some(ws), name, url, None)}))
}

fn unlink(ws: &Path, name: &str) -> Result<Value, String> {
    if !crate::space_setup::repo_name_ok(name) {
        return Err("Invalid repo name.".into());
    }
    if !ws.is_absolute() {
        return Err("Choose the workspace folder with Browse first.".into());
    }
    let target = ws.join("repos").join(name);
    if link_target(&target).is_none() {
        return Err(format!("repos/{name} is not a linked folder, so Century leaves it alone."));
    }
    // Both calls remove the link itself and fail on a real folder with files.
    #[cfg(windows)]
    let removed = std::fs::remove_dir(&target);
    #[cfg(not(windows))]
    let removed = std::fs::remove_file(&target);
    removed.map_err(|e| format!("Could not unlink repos/{name}: {e}"))?;
    Ok(json!({"ok": true}))
}

#[cfg(not(windows))]
fn make_dir_link(original: &Path, link: &Path) -> Result<(), String> {
    std::os::unix::fs::symlink(original, link).map_err(|e| e.to_string())
}

/// A junction: unlike a symlink it needs no admin rights or Developer Mode.
#[cfg(windows)]
fn make_dir_link(original: &Path, link: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let (from, to) = (plain_path(link).replace('/', "\\"), plain_path(original).replace('/', "\\"));
    // `cmd` would expand %NAME% inside the quotes.
    let unsafe_in_cmd = |s: &str| s.contains(['%', '"']) || s.chars().any(char::is_control);
    if unsafe_in_cmd(&from) || unsafe_in_cmd(&to) {
        return Err("folder names with % can't be linked".into());
    }
    if to.starts_with(r"\\") {
        return Err("a folder on a network drive or in WSL can't be linked. Use one on this PC's own drive".into());
    }
    let out = std::process::Command::new("cmd")
        .raw_arg(format!("/d /v:off /c mklink /J \"{from}\" \"{to}\""))
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .output()
        .map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(())
    } else {
        // mklink's own text is in the console's code page, unreadable here on a Thai Windows.
        Err(format!("Windows refused ({}). Both folders must be on this PC's own NTFS drives", out.status))
    }
}

pub(crate) fn repo_state(ws_path: Option<&Path>, name: &str, url: &str, branch: Option<&str>) -> Value {
    let target = ws_path.map(|w| w.join("repos").join(name));
    let linked = target.as_deref().and_then(link_target);
    let (state, actual_origin) = match target.as_deref() {
        None => ("missing", None),
        // The linked folder was moved or deleted, or its drive is not connected.
        Some(dir) if linked.is_some() && !dir.exists() => ("broken", None),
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
        "linkedTo": linked.as_deref().map(display_path),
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

pub(crate) fn space_repos_list(detail: &Value) -> Vec<(String, String, Option<String>)> {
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
    let detail = space_detail(team, p)?;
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
    let detail = space_detail(team, p)?;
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
        if target.exists() || link_target(&target).is_some() {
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
                "error": if already { Value::Null } else { if st["state"] == "broken" {
                    json!("The linked folder was not found. Unlink it first.")
                } else {
                    json!("Folder already exists with a different remote.")
                } },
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

    const URL: &str = "https://github.com/org/loom-pitch.git";

    /// A committed checkout at `dir` whose origin is `origin`.
    fn checkout(dir: &Path, origin: &str) {
        std::fs::create_dir_all(dir).unwrap();
        for args in [
            &["init", "-q", "-b", "main"][..],
            &["config", "user.email", "t@example.com"],
            &["config", "user.name", "T"],
            &["remote", "add", "origin", origin],
            &["commit", "-q", "--allow-empty", "-m", "first"],
        ] {
            worktree::git(dir, args).unwrap();
        }
    }

    #[test]
    fn a_picked_folder_is_read_without_changing_it() {
        if !worktree::git_available() {
            return;
        }
        let dir = tempfile::TempDir::new().unwrap();
        let mine = dir.path().join("my code");
        checkout(&mine, "https://me:ghp_secret@github.com/org/loom-pitch");
        std::fs::create_dir_all(mine.join("src")).unwrap();
        std::fs::write(mine.join("src/new.txt"), "x").unwrap();

        // A subfolder resolves to the checkout's root; credentials never reach the UI.
        let (root, info) = inspect(&mine.join("src"), URL).unwrap();
        assert_eq!(root, std::fs::canonicalize(&mine).unwrap());
        assert_eq!((info["state"].as_str(), info["branch"].as_str()), (Some("match"), Some("main")));
        assert_eq!(info["changed"], 1);
        assert_eq!(info["origin"], "https://github.com/org/loom-pitch");

        assert_eq!(inspect(&mine, "https://github.com/org/other.git").unwrap().1["state"], "different");
        let plain = dir.path().join("plain");
        std::fs::create_dir_all(&plain).unwrap();
        assert_eq!(inspect(&plain, URL).unwrap().1["state"], "not-git");
        assert!(inspect(&dir.path().join("gone"), URL).is_err());
    }

    #[test]
    fn a_linked_checkout_works_like_a_clone_and_unlink_keeps_it() {
        if !worktree::git_available() {
            return;
        }
        let dir = tempfile::TempDir::new().unwrap();
        let (ws, mine) = (dir.path().join("loom-ws"), dir.path().join("my code"));
        checkout(&mine, "git@github.com:org/loom-pitch.git");
        std::fs::write(mine.join("draft.txt"), "not committed").unwrap();

        let out = link(&ws, "loom-pitch", URL, &mine).unwrap();
        assert_eq!(out["repo"]["state"], "cloned");
        assert!(out["repo"]["linkedTo"].as_str().unwrap().ends_with("my code"));
        assert!(link(&ws, "loom-pitch", URL, &mine).unwrap_err().contains("already exists"));

        // Checkpoints and "Continue here" find it, and its worktrees stay in the workspace.
        let (name, path) = find_matching_repo(&ws, URL).unwrap();
        assert_eq!(name, "loom-pitch");
        let (tree, _) = worktree::create_from(&path, "agent-1", "HEAD").unwrap();
        assert!(tree.starts_with(ws.join("repos")));
        assert_eq!(
            crate::checkpoint::repo_root_for_worktree(&tree).unwrap(),
            std::fs::canonicalize(&mine).unwrap()
        );

        unlink(&ws, "loom-pitch").unwrap();
        assert_eq!(repo_state(Some(&ws), "loom-pitch", URL, None)["state"], "missing");
        assert_eq!(std::fs::read_to_string(mine.join("draft.txt")).unwrap(), "not committed");
        assert!(mine.join(".git").is_dir());
    }

    #[test]
    fn link_and_unlink_refuse_what_they_should_not_touch() {
        if !worktree::git_available() {
            return;
        }
        let dir = tempfile::TempDir::new().unwrap();
        let (ws, mine, other) = (dir.path().join("ws"), dir.path().join("mine"), dir.path().join("other"));
        checkout(&mine, URL);
        checkout(&other, "https://github.com/org/other.git");
        assert!(link(&ws, "loom-pitch", URL, &other).is_err());
        assert!(!ws.exists(), "a refused link makes nothing");
        assert!(link(&mine.join("ws"), "loom-pitch", URL, &mine).unwrap_err().contains("inside that repository"));

        // repos/ is the checkout itself, or a link into it: nothing is written there.
        let odd = dir.path().join("odd");
        checkout(&odd.join("repos"), URL);
        assert!(link(&odd, "loom-pitch", URL, &odd.join("repos")).unwrap_err().contains("inside that repository"));
        #[cfg(unix)]
        {
            let via = dir.path().join("via");
            std::fs::create_dir_all(&via).unwrap();
            std::os::unix::fs::symlink(&mine, via.join("repos")).unwrap();
            assert!(link(&via, "loom-pitch", URL, &mine).unwrap_err().contains("inside that repository"));
            assert!(std::fs::symlink_metadata(mine.join("loom-pitch")).is_err());
        }

        // A real clone is never removed by unlink.
        let clone = ws.join("repos/loom-pitch");
        checkout(&clone, URL);
        assert!(unlink(&ws, "loom-pitch").is_err());
        assert!(unlink(&ws, "../../mine").is_err());
        assert!(clone.join(".git").is_dir());
    }

    #[test]
    fn a_link_to_a_folder_that_went_away_is_broken_and_can_be_unlinked() {
        if !worktree::git_available() {
            return;
        }
        let dir = tempfile::TempDir::new().unwrap();
        let (ws, mine) = (dir.path().join("ws"), dir.path().join("mine"));
        checkout(&mine, URL);
        link(&ws, "loom-pitch", URL, &mine).unwrap();
        std::fs::rename(&mine, dir.path().join("moved")).unwrap();
        assert_eq!(repo_state(Some(&ws), "loom-pitch", URL, None)["state"], "broken");
        unlink(&ws, "loom-pitch").unwrap();
        assert_eq!(repo_state(Some(&ws), "loom-pitch", URL, None)["state"], "missing");
    }
}
