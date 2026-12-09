use crate::team::Team;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;

pub(crate) fn dispatch_space(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "desktop.spaceDefaults" => defaults(team),
        "desktop.spaceCheckTools" => Ok(json!({ "tools": check_tools() })),
        "desktop.spaceList" => list_spaces(team),
        "desktop.spaceCreate" => create_space(team, p),
        "desktop.spaceDetail" => space_detail(team, p),
        "desktop.spaceCreateChannel" => create_channel(team, p),
        "desktop.spaceOnboard" => onboard_space(team, p),
        "desktop.spaceJoinChannel" => join_space_channel(team, p),
        "desktop.spaceSyncResources" => sync_space_resources(team, p),
        "desktop.spaceFileSave" => save_space_file(team, p),
        "desktop.spaceIssueCreate" => issue_create(team, p),
        "desktop.spaceIssueUpdate" => issue_update(team, p),
        "desktop.spaceBoardCreate" => board_create(team, p),
        "desktop.spaceBoardUpdate" => board_update(team, p),
        "desktop.spaceSecretSet" => team.store().team("space-secret-set", p),
        "desktop.spaceHeartbeat" => heartbeat(team, p),
        _ => Err(format!("Unknown space operation: {op}")),
    }
}

fn default_workspaces_root(team: &Team) -> PathBuf {
    team.db_path()
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
        .join("workspaces")
}

fn defaults(team: &Team) -> Result<Value, String> {
    let root = default_workspaces_root(team);
    let device = team.store().team("space-device-info", &json!({}))?;
    Ok(json!({
        "defaultBase": root.to_string_lossy(),
        "platform": std::env::consts::OS,
        "deviceName": device["deviceName"],
    }))
}

fn check_tools() -> Vec<Value> {
    let probes: &[(&str, &[&str], bool)] = &[
        ("git", &["--version"], true),
        ("node", &["--version"], true),
        ("cargo", &["--version"], false),
        ("wrangler", &["--version"], false),
        ("gh", &["--version"], false),
    ];
    probes
        .iter()
        .map(|(name, args, required)| {
            let version = probe_tool(name, args);
            json!({
                "name": name,
                "required": required,
                "ok": version.is_some(),
                "version": version.unwrap_or_else(|| "not found".to_owned()),
            })
        })
        .collect()
}

fn probe_tool(name: &str, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new(name);
    cmd.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    #[cfg(target_os = "macos")]
    if let Ok(path) = crate::native_console::augmented_path() {
        cmd.env("PATH", path);
    }
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    let line = String::from_utf8_lossy(&out.stdout)
        .lines()
        .next()
        .unwrap_or("")
        .trim()
        .to_owned();
    if line.is_empty() {
        Some("installed".to_owned())
    } else {
        Some(line.chars().take(60).collect())
    }
}

fn list_spaces(team: &Team) -> Result<Value, String> {
    let remote = team.relay_api("GET", "/v1/spaces", None)?;
    Ok(remote)
}

fn create_space(team: &Team, p: &Value) -> Result<Value, String> {
    team.relay_api("POST", "/v1/spaces", Some(p))
}

fn space_detail(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let mut remote = team.relay_api("GET", &format!("/v1/spaces/{space_id}"), None)?;
    let local = team
        .store()
        .team("space-local-get", &json!({"spaceId": space_id}))?;
    remote["local"] = local["local"].clone();
    remote["localChannels"] = local["channels"].clone();
    remote["secretKeys"] = local["secretKeys"].clone();
    Ok(remote)
}

fn create_channel(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    team.relay_api("POST", &format!("/v1/spaces/{space_id}/channels"), Some(p))
}

fn save_space_file(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let rel_path = p["relPath"]
        .as_str()
        .map(str::trim)
        .filter(|s| is_safe_rel_path(s))
        .ok_or("Invalid relative file path.")?;
    let content = p["content"].as_str().ok_or("Missing file content.")?;
    let device = team.store().team("space-device-info", &json!({}))?;
    let updated_by = p["updatedBy"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| device["deviceName"].as_str())
        .unwrap_or("Teammate");

    let saved = team.relay_api(
        "PUT",
        &format!("/v1/spaces/{space_id}/files"),
        Some(&json!({
            "relPath": rel_path,
            "content": content,
            "updatedBy": updated_by,
        })),
    )?;

    // Also mirror the saved file into the local ./xxx-ws/ folder if this Space is onboarded.
    if let Ok(local) = team
        .store()
        .team("space-local-get", &json!({"spaceId": space_id}))
    {
        if let Some(ws_path) = local["local"]["localWsPath"].as_str() {
            let _ = write_safe_rel_file(Path::new(ws_path), rel_path, content);
        }
    }
    Ok(saved)
}

fn issue_create(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let device = team.store().team("space-device-info", &json!({}))?;
    let mut payload = p.clone();
    if payload["device"].as_str().unwrap_or("").is_empty() {
        payload["device"] = device["deviceName"].clone();
    }
    team.relay_api(
        "POST",
        &format!("/v1/spaces/{space_id}/issues"),
        Some(&payload),
    )
}

fn issue_update(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let issue_id = req_id(p, "issueId")?;
    team.relay_api(
        "PATCH",
        &format!("/v1/spaces/{space_id}/issues/{issue_id}"),
        Some(p),
    )
}

fn board_create(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    team.relay_api("POST", &format!("/v1/spaces/{space_id}/board"), Some(p))
}

fn board_update(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let card_id = req_id(p, "cardId")?;
    team.relay_api(
        "PATCH",
        &format!("/v1/spaces/{space_id}/board/{card_id}"),
        Some(p),
    )
}

fn heartbeat(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let info = team
        .store()
        .team("space-device-info", &json!({"spaceId": space_id}))?;
    team.relay_api(
        "POST",
        &format!("/v1/spaces/{space_id}/presence"),
        Some(&info),
    )
}

fn onboard_space(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let detail = team.relay_api("GET", &format!("/v1/spaces/{space_id}"), None)?;
    let space = &detail["space"];
    let space_name = space["name"].as_str().unwrap_or("Space");
    let space_slug = space["slug"].as_str().unwrap_or("space");
    let default_ws_name = space["wsFolderName"].as_str().unwrap_or("space-ws");

    let ws_name = sanitize_folder_name(
        p["wsFolderName"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or(default_ws_name),
    )?;
    let path_mode = p["pathMode"].as_str().unwrap_or("default");
    let base_dir = if path_mode == "custom" {
        let raw = p["customBase"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or("Choose a custom folder path first.")?;
        expand_home(raw)
    } else {
        default_workspaces_root(team)
    };
    let ws_dir = base_dir.join(&ws_name);

    let folders: Vec<String> = p["folders"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .filter(|s| is_safe_rel_path(s))
                .map(str::to_owned)
                .collect()
        })
        .unwrap_or_else(|| {
            vec![
                "repos".into(),
                "docs".into(),
                "rules".into(),
                "share-resources".into(),
            ]
        });

    let files = detail["files"].as_array().cloned().unwrap_or_default();
    let created_files = scaffold_workspace(&ws_dir, &folders, &files)?;

    // Ensure a local Century workspace exists for this ./xxx-ws/ folder.
    let ws_path_str = ws_dir.to_string_lossy().into_owned();
    let workspace = ensure_workspace(team, space_name, &ws_path_str)?;
    let workspace_id = workspace["id"]
        .as_str()
        .ok_or("Could not resolve Space workspace ID.")?
        .to_owned();

    // Save local Space binding & optional secrets.
    let cred_mode = p["credMode"].as_str().unwrap_or("local");
    team.store().team(
        "space-bind-save",
        &json!({
            "spaceId": space_id,
            "slug": space_slug,
            "name": space_name,
            "workspaceId": workspace_id,
            "localWsPath": ws_path_str,
            "credMode": cred_mode,
        }),
    )?;

    if let Some(secrets) = p["secrets"].as_object() {
        for (k, v) in secrets {
            if let Some(val) = v.as_str().filter(|s| !s.trim().is_empty()) {
                let _ = team.store().team(
                    "space-secret-set",
                    &json!({"spaceId": space_id, "keyName": k, "value": val.trim()}),
                );
            }
        }
    }

    // Create a clean fresh session bound to this ./xxx-ws/ OR use the selected existing session.
    let agent_mode = p["agentMode"].as_str().unwrap_or("clean");
    let session_id = if agent_mode == "existing" {
        let existing_id = p["existingSessionId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("Choose an existing session to attach.")?;
        existing_id.to_owned()
    } else {
        let provider = p["provider"].as_str().unwrap_or("Codex");
        let agent_name = p["agentName"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("Agent");
        let mode = if provider == "Codex" {
            "managed"
        } else {
            "linked"
        };
        let created = team.store().apply(
            "session.create",
            json!({
                "workspaceId": workspace_id,
                "provider": provider,
                "mode": mode,
                "name": agent_name,
                "locator": format!("Space: {space_name} · {ws_name}"),
            }),
        )?;
        created["id"]
            .as_str()
            .ok_or("Failed to create clean Space agent session.")?
            .to_owned()
    };

    // Determine which workspace holds the channel tasks (matches the chosen session's workspace!).
    let session_row = team
        .store()
        .apply("session.get", json!({"sessionId": session_id}))?;
    let task_workspace_id = session_row["workspaceId"]
        .as_str()
        .unwrap_or(&workspace_id)
        .to_owned();

    // Join selected chat channels in 1 click!
    let selected_ids: Option<HashSet<String>> = p["channelIds"].as_array().map(|arr| {
        arr.iter()
            .filter_map(Value::as_str)
            .map(str::to_owned)
            .collect()
    });
    let existing_local = team
        .store()
        .team("space-local-get", &json!({"spaceId": space_id}))?;
    let mut joined_channels = Vec::new();
    let auto_brief = p["autoBrief"].as_bool().unwrap_or(true);
    let pinned_brief = space["pinnedBrief"].as_str().unwrap_or("");

    for ch in detail["channels"].as_array().into_iter().flatten() {
        if ch["kind"].as_str() != Some("chat") {
            continue;
        }
        let Some(ch_id) = ch["id"].as_str() else {
            continue;
        };
        if let Some(filter) = &selected_ids {
            if !filter.contains(ch_id) {
                continue;
            }
        }
        let ch_name = ch["name"].as_str().unwrap_or("general");
        let ch_topic = ch["topic"].as_str().unwrap_or("");
        let room_id = ch["roomId"].as_str().unwrap_or("");
        if room_id.is_empty() {
            continue;
        }

        let local_task_id = existing_local["channels"]
            .as_array()
            .and_then(|arr| {
                arr.iter()
                    .find(|row| row["channelId"].as_str() == Some(ch_id))
                    .and_then(|row| row["localTaskId"].as_str())
                    .map(str::to_owned)
            });

        let task_id = match local_task_id {
            Some(id) if team.store().apply("task.thread", json!({"taskId": id})).is_ok() => id,
            _ => {
                let task = team.store().apply(
                    "task.create",
                    json!({
                        "workspaceId": task_workspace_id,
                        "title": format!("#{ch_name} · {space_name}"),
                        "goal": if ch_topic.is_empty() { pinned_brief } else { ch_topic },
                    }),
                )?;
                task["id"]
                    .as_str()
                    .ok_or("Could not create local channel card.")?
                    .to_owned()
            }
        };

        let _ = team.store().apply(
            "task.participate",
            json!({"taskId": task_id, "sessionId": session_id, "joined": true}),
        );

        let token_resp = team.relay_api(
            "POST",
            &format!("/v1/spaces/{space_id}/channels/{ch_id}/join-token"),
            Some(&json!({"count": 1})),
        )?;
        let invite = json!({
            "url": token_resp["url"],
            "ca": token_resp["ca"].as_str().unwrap_or("system"),
            "token": token_resp["token"],
            "taskId": token_resp["roomId"],
            "title": token_resp["title"],
        });
        let invite_path = team.persist_managed_invite(&invite)?;
        if let Err(err) = team.enroll_and_bind(
            &json!({"taskId": task_id, "sessionId": session_id}),
            &invite_path,
            invite,
        ) {
            let _ = std::fs::remove_file(&invite_path);
            return Err(err);
        }

        team.store().team(
            "space-channel-bind",
            &json!({
                "spaceId": space_id,
                "channelId": ch_id,
                "localTaskId": task_id,
                "roomId": room_id,
                "kind": "chat",
            }),
        )?;

        if auto_brief && !pinned_brief.is_empty() && ch_name == "general" {
            let thread = team
                .store()
                .apply("task.thread", json!({"taskId": task_id}))
                .unwrap_or(json!([]));
            if thread.as_array().is_some_and(|rows| rows.is_empty()) {
                let _ = team.store().apply(
                    "message.post",
                    json!({
                        "taskId": task_id,
                        "kind": "note",
                        "body": format!("Pinned Space Brief — {pinned_brief}\nLocal Workspace: {ws_path_str}"),
                    }),
                );
            }
        }

        joined_channels.push(json!({
            "channelId": ch_id,
            "name": ch_name,
            "localTaskId": task_id,
            "roomId": room_id,
        }));
    }

    // Report online presence immediately.
    let _ = heartbeat(team, &json!({"spaceId": space_id}));

    Ok(json!({
        "spaceId": space_id,
        "workspaceId": workspace_id,
        "localWsPath": ws_path_str,
        "sessionId": session_id,
        "createdFiles": created_files,
        "channels": joined_channels,
    }))
}

fn join_space_channel(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let channel_id = req_id(p, "channelId")?;
    let session_id = req_id(p, "sessionId")?;
    let detail = team.relay_api("GET", &format!("/v1/spaces/{space_id}"), None)?;
    let space_name = detail["space"]["name"].as_str().unwrap_or("Space");
    let ch = detail["channels"]
        .as_array()
        .and_then(|arr| arr.iter().find(|c| c["id"].as_str() == Some(channel_id)))
        .ok_or("Channel not found in this Space.")?;
    if ch["kind"].as_str() != Some("chat") {
        return Err("Only chat channels require agent enrollment.".into());
    }
    let ch_name = ch["name"].as_str().unwrap_or("channel");
    let ch_topic = ch["topic"].as_str().unwrap_or("");
    let room_id = ch["roomId"]
        .as_str()
        .ok_or("Channel is missing its room ID.")?;

    let session_row = team
        .store()
        .apply("session.get", json!({"sessionId": session_id}))?;
    let workspace_id = session_row["workspaceId"]
        .as_str()
        .ok_or("Session workspace missing.")?;

    let existing_local = team
        .store()
        .team("space-local-get", &json!({"spaceId": space_id}))?;
    let existing_task = existing_local["channels"].as_array().and_then(|arr| {
        arr.iter()
            .find(|r| r["channelId"].as_str() == Some(channel_id))
            .and_then(|r| r["localTaskId"].as_str())
            .map(str::to_owned)
    });

    let task_id = match existing_task {
        Some(id) if team.store().apply("task.thread", json!({"taskId": id})).is_ok() => id,
        _ => {
            let task = team.store().apply(
                "task.create",
                json!({
                    "workspaceId": workspace_id,
                    "title": format!("#{ch_name} · {space_name}"),
                    "goal": ch_topic,
                }),
            )?;
            task["id"]
                .as_str()
                .ok_or("Failed to create local channel card.")?
                .to_owned()
        }
    };

    let _ = team.store().apply(
        "task.participate",
        json!({"taskId": task_id, "sessionId": session_id, "joined": true}),
    );

    let token_resp = team.relay_api(
        "POST",
        &format!("/v1/spaces/{space_id}/channels/{channel_id}/join-token"),
        Some(&json!({"count": 1})),
    )?;
    let invite = json!({
        "url": token_resp["url"],
        "ca": token_resp["ca"].as_str().unwrap_or("system"),
        "token": token_resp["token"],
        "taskId": token_resp["roomId"],
        "title": token_resp["title"],
    });
    let invite_path = team.persist_managed_invite(&invite)?;
    if let Err(err) = team.enroll_and_bind(
        &json!({"taskId": task_id, "sessionId": session_id}),
        &invite_path,
        invite,
    ) {
        let _ = std::fs::remove_file(&invite_path);
        return Err(err);
    }

    team.store().team(
        "space-channel-bind",
        &json!({
            "spaceId": space_id,
            "channelId": channel_id,
            "localTaskId": task_id,
            "roomId": room_id,
            "kind": "chat",
        }),
    )?;
    let _ = heartbeat(team, &json!({"spaceId": space_id}));

    Ok(json!({
        "channelId": channel_id,
        "localTaskId": task_id,
        "roomId": room_id,
    }))
}

fn sync_space_resources(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let local = team
        .store()
        .team("space-local-get", &json!({"spaceId": space_id}))?;
    let ws_path = local["local"]["localWsPath"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or("Onboard this Space first to choose your ./xxx-ws/ folder.")?;
    let detail = team.relay_api("GET", &format!("/v1/spaces/{space_id}"), None)?;
    let files = detail["files"].as_array().cloned().unwrap_or_default();
    let written = scaffold_workspace(
        Path::new(ws_path),
        &["repos".into(), "docs".into(), "rules".into(), "share-resources".into()],
        &files,
    )?;
    Ok(json!({
        "localWsPath": ws_path,
        "syncedCount": written.len(),
        "files": written,
    }))
}

fn ensure_workspace(team: &Team, name: &str, path: &str) -> Result<Value, String> {
    let snap = team.store().apply("snapshot", json!({}))?;
    if let Some(found) = snap["workspaces"].as_array().and_then(|list| {
        list.iter()
            .find(|w| w["sample"] != true && w["path"].as_str() == Some(path))
    }) {
        return Ok(found.clone());
    }
    team.store().apply(
        "workspace.create",
        json!({
            "name": name,
            "path": path,
        }),
    )
}

fn req_id<'a>(p: &'a Value, key: &str) -> Result<&'a str, String> {
    p[key]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 160 && !s.contains('/') && !s.contains(".."))
        .ok_or_else(|| format!("Missing or invalid {key}."))
}

fn sanitize_folder_name(raw: &str) -> Result<String, String> {
    let cleaned: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.') {
                c
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = cleaned.trim_matches(|c| c == '.' || c == '-');
    if trimmed.is_empty() || trimmed.len() > 80 {
        return Err("Workspace folder name must use letters, digits, '-' or '_'.".into());
    }
    Ok(trimmed.to_owned())
}

fn expand_home(raw: &str) -> PathBuf {
    if let Some(rest) = raw.strip_prefix("~/").or_else(|| raw.strip_prefix("~\\")) {
        if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(raw)
}

fn is_safe_rel_path(rel: &str) -> bool {
    if rel.is_empty() || rel.len() > 200 || rel.starts_with('/') || rel.starts_with('\\') {
        return false;
    }
    if rel.contains('\\') || rel.contains(':') || rel.chars().any(char::is_control) {
        return false;
    }
    !rel.split('/').any(|seg| seg.is_empty() || seg == "." || seg == "..")
}

fn write_safe_rel_file(root: &Path, rel_path: &str, content: &str) -> Result<(), String> {
    if !is_safe_rel_path(rel_path) {
        return Err(format!("Blocked unsafe relative path: {rel_path}"));
    }
    let full = root.join(rel_path);
    if let Some(parent) = full.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
    }
    std::fs::write(&full, content.as_bytes())
        .map_err(|e| format!("Could not write {}: {e}", full.display()))
}

pub(crate) fn scaffold_workspace(
    root: &Path,
    folders: &[String],
    files: &[Value],
) -> Result<Vec<String>, String> {
    std::fs::create_dir_all(root)
        .map_err(|e| format!("Could not create workspace folder {}: {e}", root.display()))?;
    for folder in folders {
        if is_safe_rel_path(folder) {
            std::fs::create_dir_all(root.join(folder))
                .map_err(|e| format!("Could not create {folder}: {e}"))?;
        }
    }
    let mut written = Vec::new();
    for file in files {
        let Some(rel_path) = file["relPath"].as_str() else {
            continue;
        };
        let Some(content) = file["content"].as_str() else {
            continue;
        };
        if !is_safe_rel_path(rel_path) {
            continue;
        }
        // Only write starter files whose top-level folder is enabled (or always write root files).
        let top = rel_path.split('/').next().unwrap_or("");
        if !folders.is_empty() && rel_path.contains('/') && !folders.iter().any(|f| f == top) {
            continue;
        }
        write_safe_rel_file(root, rel_path, content)?;
        written.push(rel_path.to_owned());
    }
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scaffold_creates_starter_layout_and_blocks_traversal() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("century-jang-ws");
        let files = vec![
            json!({"relPath": "docs/SETUP.md", "content": "# Setup"}),
            json!({"relPath": "rules/AGENTS.md", "content": "# Rules"}),
            json!({"relPath": "../escape.txt", "content": "nope"}),
            json!({"relPath": "share-resources/spec.json", "content": "{}"}),
        ];
        let written = scaffold_workspace(
            &ws,
            &["repos".into(), "docs".into(), "rules".into(), "share-resources".into()],
            &files,
        )
        .unwrap();
        assert!(ws.join("repos").is_dir());
        assert!(ws.join("docs/SETUP.md").is_file());
        assert!(ws.join("rules/AGENTS.md").is_file());
        assert!(ws.join("share-resources/spec.json").is_file());
        assert!(!tmp.path().join("escape.txt").exists());
        assert_eq!(written.len(), 3);
    }

    #[test]
    fn sanitize_folder_name_prevents_path_injection() {
        assert_eq!(sanitize_folder_name("Century Jang").unwrap(), "Century-Jang");
        assert!(sanitize_folder_name("...").is_err());
        assert!(!is_safe_rel_path("../etc/passwd"));
        assert!(!is_safe_rel_path("C:/Windows/System32"));
        assert!(is_safe_rel_path("share-resources/api/v1.json"));
    }
}
