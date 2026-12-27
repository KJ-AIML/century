//! What is already in the folder picked in "Set up <Space> on this device", step 1. Read only.
//!
//! - `desktop.spaceFolderScan { spaceId, relayId?, pathMode, customBase, wsFolderName }` (the
//!   folder choice as `desktop.spaceOnboard` takes it): the folder's own folders and git
//!   checkouts, which of them the Space knows, and the Space files that differ here.
//! - `desktop.spaceFolderCompare { ..., relPath }`: both versions of one of those files.

use crate::controller::worktree;
use crate::space_repos;
use crate::spaces;
use crate::team::Team;
use serde_json::{json, Value};
use std::path::Path;

const ENTRIES_MAX: usize = 200;
const FILES_MAX: usize = 500;

pub(crate) fn dispatch(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    let detail = space_repos::space_detail(team, p)?;
    let root = spaces::setup_ws_dir(team, p, detail["space"]["wsFolderName"].as_str().unwrap_or("space-ws"))?;
    match op {
        "desktop.spaceFolderScan" => scan(&root, &detail),
        "desktop.spaceFolderCompare" => spaces::compare_file(&root, p, &detail),
        _ => Err(format!("Unknown space scan operation: {op}")),
    }
}

/// The visible folders right under `dir` as `(name, is a link)`, sorted; and whether `dir` has
/// any content at all, hidden files included.
fn visible_folders(dir: &Path) -> Result<(Vec<(String, bool)>, bool), String> {
    let entries = std::fs::read_dir(dir).map_err(|e| format!("Century can't read that folder: {e}"))?;
    let (mut folders, mut any) = (Vec::new(), false);
    for entry in entries.flatten() {
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            any = true;
            continue;
        };
        // What the OS leaves in a folder someone just made does not count as content.
        any |= ![".DS_Store", ".localized", "desktop.ini", "Thumbs.db"].contains(&name.as_str());
        if name.starts_with('.') || name == "node_modules" || name.ends_with(".century-worktrees") {
            continue;
        }
        if entry.path().is_dir() {
            folders.push((name, entry.file_type().is_ok_and(|t| t.is_symlink())));
        }
    }
    folders.sort();
    folders.truncate(ENTRIES_MAX);
    Ok((folders, any))
}

/// Files below `dir`, hidden ones and links left out, counted up to [`FILES_MAX`].
fn count_files(dir: &Path) -> usize {
    let (mut stack, mut files, mut seen) = (vec![dir.to_path_buf()], 0, 0);
    while let Some(next) = stack.pop() {
        for entry in std::fs::read_dir(&next).into_iter().flatten().flatten() {
            seen += 1;
            if files >= FILES_MAX || seen > FILES_MAX * 10 {
                return files;
            }
            if entry.file_name().to_string_lossy().starts_with('.') {
                continue;
            }
            match entry.file_type() {
                Ok(t) if t.is_dir() => stack.push(entry.path()),
                Ok(t) if t.is_file() => files += 1,
                _ => {}
            }
        }
    }
    files
}

fn scan(root: &Path, detail: &Value) -> Result<Value, String> {
    let is_repo = root.join(".git").exists();
    let mut out = json!({
        "path": space_repos::plain_path(root),
        "display": space_repos::display_path(root),
        "exists": root.is_dir(), "empty": true, "isRepo": is_repo, "workspace": false,
        "folders": [], "repos": [], "differs": [],
    });
    if root.is_file() {
        return Err("That is a file. Choose a folder.".into());
    }
    if !root.is_dir() {
        return Ok(out);
    }
    let space = &detail["space"];
    let known: Vec<&str> = match space["blueprint"]["folders"].as_array() {
        Some(list) => list.iter().filter_map(Value::as_str).collect(),
        None => vec!["repos", "docs", "rules", "share-resources"],
    };
    let space_repos = space_repos::space_repos_list(detail);
    let checkout = |at: String, path: &Path| {
        let origin = worktree::remote_url(path);
        let same = |url: &str| origin.as_deref().is_some_and(|o| worktree::normalize_git_url(o) == worktree::normalize_git_url(url));
        json!({
            "at": at,
            "path": space_repos::plain_path(path),
            "name": path.file_name().and_then(|n| n.to_str()).unwrap_or(""),
            "origin": origin.as_deref().map(space_repos::without_credentials),
            "branch": worktree::git(path, &["symbolic-ref", "--short", "HEAD"]).unwrap_or_default(),
            "spaceRepo": space_repos.iter().find(|(_, url, _)| same(url)).map(|(name, _, _)| name),
        })
    };

    let (top, any) = visible_folders(root)?;
    let (mut folders, mut repos) = (Vec::new(), Vec::new());
    for (name, link) in &top {
        let path = root.join(name);
        if path.join(".git").exists() {
            repos.push(checkout(name.clone(), &path));
            continue;
        }
        // macOS and Windows treat Docs/ and docs/ as the same folder.
        let of_space = known.iter().find(|k| k.eq_ignore_ascii_case(name));
        folders.push(json!({"name": name, "known": of_space, "link": link, "files": of_space.map(|_| count_files(&path))}));
        if name.eq_ignore_ascii_case("repos") {
            for (child, _) in visible_folders(&path).map(|(list, _)| list).unwrap_or_default() {
                let dir = path.join(&child);
                if dir.join(".git").exists() {
                    repos.push(checkout(format!("repos/{child}"), &dir));
                }
            }
        }
    }
    let familiar = folders.iter().filter(|f| !f["known"].is_null()).count();
    // The folder itself is the workspace, rather than the place to make one in: Century set it
    // up before, it has the Space's folder name, or it is laid out like one. One familiar name is
    // not enough: Visual Studio keeps every project in source/repos/.
    let named = root.file_name().and_then(|n| n.to_str())
        .is_some_and(|n| space["wsFolderName"].as_str().is_some_and(|ws| ws.eq_ignore_ascii_case(n)));
    let workspace = root.join(spaces::SYNC_MANIFEST).is_file()
        || (!is_repo && space_repos::display_path(root) != space_repos::plain_path(&spaces::expand_home("~")) && (named || familiar >= 2));
    let files = detail["files"].as_array().cloned().unwrap_or_default();
    out["empty"] = json!(!any && !is_repo);
    out["workspace"] = json!(workspace);
    out["differs"] = json!(spaces::differing_files(root, &files));
    out["folders"] = Value::Array(folders);
    out["repos"] = Value::Array(repos);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn detail() -> Value {
        json!({
            "space": {"wsFolderName": "crew-ws", "blueprint": {
                "folders": ["repos", "docs", "rules", "share-resources"],
                "repos": [{"name": "app", "url": "https://github.com/org/app.git"}, {"name": "api", "url": "https://github.com/org/api.git"}],
            }},
            "files": [
                {"relPath": "docs/SETUP.md", "content": "space setup\n"},
                {"relPath": "docs/SAME.md", "content": "same\n"},
                {"relPath": "rules/AGENTS.md", "content": "rules\n"},
            ],
        })
    }

    fn repo(dir: &Path, origin: &str) {
        std::fs::create_dir_all(dir).unwrap();
        worktree::git(dir, &["init", "-q", "-b", "main"]).unwrap();
        worktree::git(dir, &["remote", "add", "origin", origin]).unwrap();
    }

    fn tree(dir: &Path) -> Vec<String> {
        let mut all = Vec::new();
        let mut stack = vec![dir.to_path_buf()];
        while let Some(next) = stack.pop() {
            for e in std::fs::read_dir(next).unwrap().flatten() {
                all.push(e.path().to_string_lossy().into_owned());
                if e.file_type().unwrap().is_dir() {
                    stack.push(e.path());
                }
            }
        }
        all.sort();
        all
    }

    #[test]
    fn an_existing_folder_is_described_and_left_alone() {
        if !worktree::git_available() {
            return;
        }
        let dir = tempfile::TempDir::new().unwrap();
        let ws = dir.path().join("my-team");
        std::fs::create_dir_all(ws.join("docs/deep")).unwrap();
        std::fs::create_dir_all(ws.join("designs")).unwrap();
        std::fs::write(ws.join("docs/SETUP.md"), "my own setup\n").unwrap();
        std::fs::write(ws.join("docs/SAME.md"), "same\r\n").unwrap();
        std::fs::write(ws.join("docs/deep/a.md"), "a").unwrap();
        repo(&ws.join("repos/app"), "git@github.com:org/app.git");
        repo(&ws.join("api"), "https://me:token@github.com/org/api");
        repo(&ws.join("landing"), "https://me:token@github.com/org/landing.git");
        let before = tree(&ws);

        let out = scan(&ws, &detail()).unwrap();
        assert_eq!((&out["exists"], &out["empty"], &out["workspace"]), (&json!(true), &json!(false), &json!(true)));
        assert_eq!(out["differs"], json!(["docs/SETUP.md"]), "line endings alone are not a difference");
        let folders: Vec<_> = out["folders"].as_array().unwrap().iter().map(|f| (f["name"].as_str().unwrap(), f["known"].as_str(), f["files"].as_u64())).collect();
        assert_eq!(folders, [("designs", None, None), ("docs", Some("docs"), Some(3)), ("repos", Some("repos"), folders[2].2)]);
        let repos: Vec<_> = out["repos"].as_array().unwrap().iter().map(|r| (r["at"].as_str().unwrap(), r["spaceRepo"].as_str())).collect();
        assert_eq!(repos, [("api", Some("api")), ("landing", None), ("repos/app", Some("app"))]);
        assert!(!out.to_string().contains("token"), "credentials in a remote never reach the window");
        assert_eq!(tree(&ws), before, "a scan writes nothing");
    }

    #[test]
    fn only_a_workspace_like_folder_is_used_itself() {
        if !worktree::git_available() {
            return;
        }
        let dir = tempfile::TempDir::new().unwrap();
        let state = |name: &str| {
            let out = scan(&dir.path().join(name), &detail()).unwrap();
            (out["exists"] == true, out["empty"] == true, out["workspace"] == true)
        };
        assert_eq!(state("nothing"), (false, true, false));
        std::fs::create_dir_all(dir.path().join("fresh")).unwrap();
        std::fs::write(dir.path().join("fresh/.DS_Store"), "").unwrap();
        assert_eq!(state("fresh"), (true, true, false));
        std::fs::create_dir_all(dir.path().join("Developer/some-app")).unwrap();
        assert_eq!(state("Developer"), (true, false, false));
        std::fs::create_dir_all(dir.path().join("crew-ws/notes")).unwrap();
        assert_eq!(state("crew-ws"), (true, false, true));
        std::fs::create_dir_all(dir.path().join("source/repos")).unwrap();
        assert_eq!(state("source"), (true, false, false));
        std::fs::create_dir_all(dir.path().join("hidden/.config")).unwrap();
        assert_eq!(state("hidden"), (true, false, false));
        std::fs::write(dir.path().join("file"), "x").unwrap();
        assert!(scan(&dir.path().join("file"), &detail()).is_err());
        // A plain repository with docs/ and rules/ is a project, not a workspace.
        repo(&dir.path().join("project"), "https://github.com/org/x.git");
        std::fs::create_dir_all(dir.path().join("project/docs")).unwrap();
        std::fs::create_dir_all(dir.path().join("project/rules")).unwrap();
        assert_eq!(state("project"), (true, false, false));
    }
}
