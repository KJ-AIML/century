use crate::team::Team;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;

pub(crate) fn dispatch_space(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    match op {
        "desktop.spaceInviteDevice" | "desktop.spaceRevokeDeviceInvite"
        | "desktop.spacePreviewDeviceInvite" | "desktop.spaceRedeemDeviceInvite" => {
            team.store().device_invite(team, op, p)
        }
        "desktop.spaceDefaults" => defaults(team),
        "desktop.spaceCheckTools" => Ok(json!({ "tools": check_tools() })),
        "desktop.spaceList" => list_spaces(team, p),
        "desktop.spaceCreate" => create_space(team, p),
        "desktop.spaceDetail" => space_detail(team, p),
        "desktop.spaceCreateChannel" => create_channel(team, p),
        "desktop.spaceOnboard" => onboard_space(team, p),
        "desktop.spaceJoinChannel" => join_space_channel(team, p),
        "desktop.spaceSyncResources" => sync_space_resources(team, p),
        "desktop.spaceFileSave" => save_space_file(team, p),
        "desktop.spaceFileDelete" => delete_space_file(team, p),
        "desktop.spaceFileHistory" => space_file_history(team, p),
        "desktop.spaceSyncConflict" => sync_conflict(team, p),
        "desktop.spaceSyncResolve" => sync_resolve(team, p),
        "desktop.spaceIssueCreate" => issue_create(team, p),
        "desktop.spaceIssueUpdate" => issue_update(team, p),
        "desktop.spaceBoardCreate" => board_create(team, p),
        "desktop.spaceBoardUpdate" => board_update(team, p),
        "desktop.spaceBoardDelete" => board_delete(team, p),
        "desktop.spaceCardActivity" | "desktop.spaceCardNote" | "desktop.spaceCardNoteDelete" => crate::card_notes::dispatch(team, op, p),
        "desktop.spaceCardPicture" | "desktop.spaceCardPictureGet" => crate::card_pictures::dispatch(team, op, p),
        "desktop.spaceSecretSet" => team.store().save_checked_secret(p),
        "desktop.spaceSecretCheck" => {
            let result = team.store().check_saved_key(
                p["spaceId"].as_str().unwrap_or(""), p["keyName"].as_str().unwrap_or(""), None);
            Ok(json!({"outcome":result}))
        }
        // Only non-provider secrets can be revealed in the desktop UI.
        "desktop.spaceSecretList" => team.store().team("space-secret-list", p),
        "desktop.spaceSecretGet" => team.store().team("space-secret-reveal", p),
        "desktop.spaceSecretDelete" => team.store().team("space-secret-delete", p),
        // Space settings: edit, leave on this device, delete everywhere (space_admin.rs).
        "desktop.spaceUpdate" | "desktop.spaceLeave" | "desktop.spaceDelete" => {
            crate::space_admin::dispatch(team, op, p)
        }
        "desktop.spaceSetupApply" | "desktop.spaceSetupReject" => crate::setup_propose::dispatch(team, op, p),
        "desktop.spaceReposStatus" | "desktop.spaceRepoClone" | "desktop.spaceRepoInspect"
        | "desktop.spaceRepoLink" | "desktop.spaceRepoUnlink" => crate::space_repos::dispatch(team, op, p),
        "desktop.spaceFolderScan" | "desktop.spaceFolderCompare" => crate::space_scan::dispatch(team, op, p),
        "desktop.spaceHeartbeat" => heartbeat(team, p),
        // W3 perf: the window's state and Spaces shown (sets the sync cadence), and the
        // local "what changed" numbers the UI compares before reading anything from the relay.
        "desktop.spaceActivity" => Ok(team.sync_engine().set_activity(p)),
        "desktop.spaceSyncState" => {
            let mut state = team.sync_engine().state();
            team.store().offline_counts(&mut state).map_err(|e| e.to_string())?;
            Ok(state)
        }
        // Issue -> work (space_work.rs): Start work, Assign to agent, the agent picker.
        "desktop.spaceIssueStart" | "desktop.spaceIssueAssign" | "desktop.spaceAgents"
        | "desktop.spaceSettingsUpdate" | "desktop.spaceCardAssign" => {
            crate::space_work::dispatch(team, op, p)
        }
        "desktop.spaceChannelUpdate"
        | "desktop.spaceChannelTurns"
        | "desktop.spaceChannelDelete"
        | "desktop.spaceChannelOrder"
        | "desktop.spaceMessageMeta"
        | "desktop.spaceMessageEdit"
        | "desktop.spaceMessageDelete"
        | "desktop.spaceMessagePin"
        | "desktop.spaceMessageMove"
        | "desktop.spaceChannelFiles"
        | "desktop.spaceChannelFilesDelete" => crate::space_channels::dispatch(team, op, p),
        "desktop.spaceChannelRemoveMember" => {
            crate::space_channel_admin::remove_channel_member(team, p)
        }
        "desktop.spaceChannelMembers" => crate::space_members::channel_members(
            team,
            req_id(p, "spaceId")?,
            req_id(p, "channelId")?,
        ),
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
    crate::agent_env::clean(&mut cmd).args(args);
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

/// Discovery: the Spaces of one relay. S6b: `relayId` chooses a profile explicitly; without it
/// the legacy relay is listed as before. Spaces already set up here carry this device's ID.
fn list_spaces(team: &Team, p: &Value) -> Result<Value, String> {
    let relay = crate::relay_route::requested_relay(p)?;
    let ctx = team.profile_context(relay)?;
    let mut remote = team.relay_call(&ctx, "GET", "/v1/spaces", None)?;
    if let Some(relay) = relay {
        remote["relayId"] = json!(relay);
        let ids: Vec<&str> = remote["spaces"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|s| s["id"].as_str())
            .collect();
        team.store()
            .relay_route("route-seen", &json!({"relayId": relay, "ids": ids}))?;
        for space in remote["spaces"].as_array_mut().into_iter().flatten() {
            let Some(id) = space["id"].as_str().map(str::to_owned) else { continue };
            if let Ok(local) = team.space_context(&id, Some(relay)) {
                space["localSpaceId"] = json!(local.local_space_id);
            }
        }
    }
    Ok(remote)
}

/// S6b: `relayId` creates the Space on that profile; without it, on the legacy relay.
fn create_space(team: &Team, p: &Value) -> Result<Value, String> {
    let relay = crate::relay_route::requested_relay(p)?;
    let ctx = team.profile_context(relay)?;
    let body = crate::space_channel_admin::space_create_body(p);
    let mut res = team.relay_call(&ctx, "POST", "/v1/spaces", Some(&body))?;
    if let Some(relay) = relay {
        res["relayId"] = json!(relay);
        // The new Space's ID is this profile's from now on, never the legacy relay's.
        let id = res["space"]["id"].as_str().or(res["id"].as_str());
        team.store()
            .relay_route("route-seen", &json!({"relayId": relay, "ids": [id]}))?;
    }
    Ok(res)
}

/// The Space as `/v1/spaces/{id}` answers it, with this device's view of it. A Space bound to
/// a relay profile answers with this device's ID (`space.id`) and the relay's (`remoteSpaceId`).
fn space_detail(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let ctx = team.space_context(space_id, crate::relay_route::requested_relay(p)?)?;
    let path_id = ctx.path_id.clone().unwrap_or_else(|| space_id.to_owned());
    let mut remote = team.relay_call(&ctx, "GET", &format!("/v1/spaces/{path_id}"), None)?;
    if let Some(relay) = &ctx.relay_id {
        remote["relayId"] = json!(relay);
        remote["remoteSpaceId"] = json!(ctx.remote_space_id);
        team.store().relay_route(
            "route-seen",
            &json!({"relayId": relay, "ids": [ctx.remote_space_id]}),
        )?;
        let Some(local) = ctx.local_space_id.as_deref() else {
            // Not set up on this device: only keys saved in the setup screen are here.
            let early = team.store().team("space-local-get", &json!({"spaceId": ctx.remote_space_id}))?;
            remote["secretKeys"] = early["secretKeys"].clone();
            return Ok(remote);
        };
        if remote["space"].is_object() {
            remote["space"]["id"] = json!(local);
        }
    }
    let space_id = path_id.as_str();
    crate::space_channels::close_deleted(team, space_id, &remote);
    // Blind user 3 #1: a device that left is not listed, not counted online.
    crate::space_members::drop_departed(&mut remote["devices"]);
    let local = team
        .store()
        .team("space-local-get", &json!({"spaceId": space_id}))?;
    remote["local"] = local["local"].clone();
    remote["localChannels"] = local["channels"].clone();
    remote["secretKeys"] = local["secretKeys"].clone();
    crate::space_channels::reconcile_titles(team, space_id, &remote);
    // Turn-taking: each joined chat channel takes the mode the relay stores for it.
    if remote["channelTurns"] == 1 {
        let _ = team.store().apply("turn.import", json!({"spaceId": space_id, "channels": remote["channels"]}));
    }
    // ⌘K search: keep what this device last saw of the Space (issues, files, channels, cards).
    if let Err(error) = team.store().cache_space_for_search(space_id, &remote) {
        eprintln!("Search cache for Space {space_id}: {error}");
    }
    Ok(remote)
}

fn create_channel(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    team.space_api_for(p, "POST", &format!("/v1/spaces/{space_id}/channels"), Some(p))
}

/// What the relay says when a save was made on top of an older version (relay/src/space-hub.ts).
pub(crate) const FILE_MOVED_ON: &str = "This file was changed in the Space since you opened it.";

fn save_space_file(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let rel_path = p["relPath"]
        .as_str()
        .map(str::trim)
        .filter(|s| is_syncable_rel_path(s))
        .ok_or("Files must be inside docs/, rules/ or share-resources/.")?;
    let content = p["content"].as_str().ok_or("Missing file content.")?;
    let device = team.store().team("space-device-info", &json!({}))?;
    let updated_by = p["updatedBy"]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| device["deviceName"].as_str())
        .unwrap_or("Teammate");

    let mut body = json!({
        "relPath": rel_path,
        "content": content,
        "updatedBy": updated_by,
    });
    // The version this text was written on top of: the relay refuses the save when it has moved on.
    if let Some(base) = p["baseVersion"].as_u64() {
        body["baseVersion"] = json!(base);
    }
    let joined = team.local_space_for(p, space_id)?;
    let saved = team.space_api_for(p, "PUT", &format!("/v1/spaces/{space_id}/files"), Some(&body))?;

    // Also mirror the saved file into the local ./xxx-ws/ folder if this Space is onboarded.
    if let Some(Ok(local)) = joined.map(|id| team.store().team("space-local-get", &json!({"spaceId": id}))) {
        if let Some(ws_path) = local["local"]["localWsPath"].as_str() {
            let _ = write_saved_file(Path::new(ws_path), rel_path, content);
        }
    }
    Ok(saved)
}

/// `desktop.spaceFileHistory {spaceId, relPath, version?}`: the earlier copies the relay keeps of a
/// file (newest first), or the text of one. Going back is an ordinary save of that text.
fn space_file_history(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let rel_path = p["relPath"]
        .as_str()
        .map(str::trim)
        .filter(|s| is_syncable_rel_path(s))
        .ok_or("Files must be inside docs/, rules/ or share-resources/.")?;
    let mut path = format!("/v1/spaces/{space_id}/files/history?path={}", encoded(rel_path));
    if let Some(version) = p["version"].as_u64() {
        path.push_str(&format!("&version={version}"));
    }
    team.space_api("GET", &path, None)
}

/// A path as one query value: every byte that is not plainly safe is percent-encoded (dots too: a relay
/// path never holds "..").
fn encoded(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'~' | b'/' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

pub(crate) const UPDATE_RELAY_FILE_DELETE: &str =
    "This Cloud Relay can't delete Space files yet. Update the relay, then try again.";

/// `desktop.spaceFileDelete {spaceId, relPath}`: the file leaves the Space (devices set up later
/// never get it). This device's copy goes too unless it was changed here since the last sync;
/// other devices keep theirs (a sync never deletes a file on a device).
fn delete_space_file(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let rel_path = p["relPath"]
        .as_str()
        .map(str::trim)
        .filter(|s| is_syncable_rel_path(s))
        .ok_or("Files must be inside docs/, rules/ or share-resources/.")?;
    let joined = team.local_space_for(p, space_id)?;
    let mut res = team
        .space_api_for(p, "DELETE", &format!("/v1/spaces/{space_id}/files"), Some(&json!({ "relPath": rel_path })))
        .map_err(|err| {
            if crate::space_channels::is_missing_route(&err) {
                UPDATE_RELAY_FILE_DELETE.to_owned()
            } else {
                err
            }
        })?;
    let local = match joined {
        Some(id) => team.store().team("space-local-get", &json!({"spaceId": id}))?,
        None => Value::Null,
    };
    res["localCopy"] = json!(match local["local"]["localWsPath"].as_str() {
        Some(ws) => remove_synced_copy(Path::new(ws), rel_path)?,
        None => "none",
    });
    Ok(res)
}

/// Removes this device's copy of a file deleted from the Space when it still holds what the
/// last sync wrote: "removed", "kept" (changed here since; never thrown away) or "none".
fn remove_synced_copy(root: &Path, rel: &str) -> Result<&'static str, String> {
    if !is_syncable_rel_path(rel) {
        return Err(format!("Blocked unsafe relative path: {rel}"));
    }
    ensure_no_symlink(root, rel)?;
    let full = root.join(rel);
    let Ok(bytes) = std::fs::read(&full) else { return Ok("none") };
    let mut manifest = read_manifest(root);
    let synced = manifest.get(rel).and_then(Value::as_str).is_some_and(|hash| same_text_hash(&bytes, hash));
    if !synced {
        return Ok("kept");
    }
    std::fs::remove_file(&full).map_err(|e| format!("Could not remove {}: {e}", full.display()))?;
    manifest.remove(rel);
    write_manifest(root, manifest)?;
    Ok("removed")
}

fn issue_create(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let device = team.store().team("space-device-info", &json!({}))?;
    let mut payload = p.clone();
    if payload["device"].as_str().unwrap_or("").is_empty() {
        payload["device"] = device["deviceName"].clone();
    }
    team.space_api(
        "POST",
        &format!("/v1/spaces/{space_id}/issues"),
        Some(&payload),
    )
}

fn issue_update(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let issue_id = req_id(p, "issueId")?;
    let mut res = team.space_api(
        "PATCH",
        &format!("/v1/spaces/{space_id}/issues/{issue_id}"),
        Some(p),
    )?;
    // Blind user 2 #3: the linked card follows (Fixed/Closed -> Done, reopened -> back out).
    if let Some(status) = p["status"].as_str() {
        let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
        let cx = crate::space_work::Ctx { store: team.store(), relay: &relay };
        if let Ok(Some(stage)) = crate::space_work::card_follows_issue(&cx, space_id, issue_id, status) {
            if res.is_object() {
                res["cardStage"] = json!(stage);
            }
        }
    }
    Ok(res)
}

fn board_create(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    team.space_api("POST", &format!("/v1/spaces/{space_id}/board"), Some(p))
}

fn board_update(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let card_id = req_id(p, "cardId")?;
    let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
    let cx = crate::space_work::Ctx { store: team.store(), relay: &relay };
    let signed = crate::card_notes::signed(&cx, space_id, p.clone(), p["by"].as_str().unwrap_or(""), "");
    let mut res = team.space_api(
        "PATCH",
        &format!("/v1/spaces/{space_id}/board/{card_id}"),
        Some(&signed),
    )?;
    // W3: a Space set to "close" closes the open issue of a card moved to done; blind user 2
    // #3: a card taken back out of done reopens its finished issue.
    // `wasStage` (the board's drag sends it): a move between non-done columns needs no look.
    let was = p["wasStage"].as_str().unwrap_or("done");
    if let Some(stage) = p["stage"].as_str().filter(|stage| *stage == "done" || was == "done") {
        let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
        let cx = crate::space_work::Ctx { store: team.store(), relay: &relay };
        if let Ok(follow) = crate::space_work::issue_follows_card(&cx, space_id, card_id, stage) {
            for (k, v) in follow.as_object().into_iter().flatten() {
                res[k] = v.clone();
            }
        }
    }
    Ok(res)
}

/// Delete a Space card. The answer lists the issues that were on it (`unlinkedIssues`): the
/// relay clears their card link itself; a relay without that list gets the ones this device
/// sees linked, from the detail read before the delete.
fn board_delete(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let card_id = req_id(p, "cardId")?;
    let before = team
        .space_api("GET", &format!("/v1/spaces/{space_id}"), None)
        .map(|detail| crate::space_work::issues_on_card(&detail, card_id))
        .unwrap_or_default();
    let mut res = team.space_api(
        "DELETE",
        &format!("/v1/spaces/{space_id}/board/{card_id}"),
        None,
    )?;
    if !res["unlinkedIssues"].is_array() {
        res["unlinkedIssues"] = json!(before);
    }
    Ok(res)
}

/// Presence for every Space this device is set up in, whatever the window shows (QA play O2):
/// the app's background loop calls this, so a device on Local, or with its window hidden, still
/// shows online in the members drawer and the chat chips.
///
/// S6b: only the legacy relay's Spaces (`ids`); Spaces on a relay profile heartbeat in their
/// own partition's sync call.
pub(crate) fn heartbeat_all(team: &Team, ids: &[String]) -> usize {
    let mut sent = 0;
    for id in ids {
        if heartbeat(team, &json!({"spaceId": id})).is_ok() {
            sent += 1;
        }
    }
    sent
}

/// Blind user 3 #1: Century is quitting. Each Space this device is set up in hears "offline"
/// now (a current relay marks the device offline at once and keeps its agents listed; an older
/// relay takes it as a heartbeat and the device goes offline after its 90 s window). Waits at
/// most `wait` so a slow relay never holds the quit.
pub(crate) fn offline_all(team: &std::sync::Arc<Team>, wait: std::time::Duration) {
    let (done, finished) = std::sync::mpsc::channel();
    let team = team.clone();
    std::thread::spawn(move || {
        if let Ok(Value::Array(ids)) = team.store().team("space-local-ids", &json!({})) {
            for id in ids.iter().filter_map(Value::as_str) {
                if let Ok(mut info) = team.store().team("space-device-info", &json!({"spaceId": id})) {
                    info["offline"] = json!(true);
                    let _ = team.space_api("POST", &format!("/v1/spaces/{id}/presence"), Some(&info));
                }
            }
        }
        let _ = done.send(());
    });
    let _ = finished.recv_timeout(wait);
}

fn heartbeat(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let info = team
        .store()
        .team("space-device-info", &json!({"spaceId": space_id}))?;
    team.space_api(
        "POST",
        &format!("/v1/spaces/{space_id}/presence"),
        Some(&info),
    )
}

fn onboard_space(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    // S6b: with `relayId` the Space is set up from that profile. A Space new to this device
    // gets a fresh local ID (two relays can issue the same Space IDs); the relay's ID is kept
    // as its remote ID. Without it, as before (legacy relay, local ID = relay ID).
    let ctx = team.space_context(space_id, crate::relay_route::requested_relay(p)?)?;
    let path_id = ctx.path_id.clone().unwrap_or_else(|| space_id.to_owned());
    let detail = team.relay_call(&ctx, "GET", &format!("/v1/spaces/{path_id}"), None)?;
    let local_id = match (&ctx.relay_id, &ctx.local_space_id) {
        (Some(_), None) => uuid::Uuid::new_v4().to_string(),
        (_, Some(local)) => local.clone(),
        (None, None) => space_id.to_owned(),
    };
    let space_id = local_id.as_str();
    let space = &detail["space"];
    let space_name = space["name"].as_str().unwrap_or("Space");
    let space_slug = space["slug"].as_str().unwrap_or("space");
    let default_ws_name = space["wsFolderName"].as_str().unwrap_or("space-ws");

    let ws_dir = setup_ws_dir(team, p, default_ws_name)?;
    let ws_name = ws_dir.file_name().and_then(|n| n.to_str()).unwrap_or(default_ws_name).to_owned();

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
    let report = scaffold_workspace(&ws_dir, &folders, &files)?;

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
            "relayId": ctx.relay_id,
            "remoteSpaceId": ctx.relay_id.as_ref().and(ctx.remote_space_id.as_ref()),
        }),
    )?;

    // Keys saved in the setup screen were kept under the relay's ID: the Space has its own now.
    if let (Some(_), None, Some(remote)) = (&ctx.relay_id, &ctx.local_space_id, &ctx.remote_space_id) {
        team.store().team("space-secret-adopt", &json!({"fromSpaceId": remote, "spaceId": space_id}))?;
    }
    if let Some(secrets) = p["secrets"].as_object() {
        for (k, v) in secrets {
            if let Some(val) = v.as_str().filter(|s| !s.trim().is_empty()) {
                let _ = team.store().save_checked_secret(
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
        // A retry after a failed onboarding reuses the clean session it already
        // created (same name and provider, local, in this Space's workspace).
        let info = team
            .store()
            .team("space-device-info", &json!({"spaceId": space_id}))?;
        let reused = info["agents"].as_array().into_iter().flatten().find(|a| {
            a["name"].as_str() == Some(agent_name) && a["provider"].as_str() == Some(provider)
        });
        if let Some(id) = reused.and_then(|a| a["id"].as_str()) {
            id.to_owned()
        } else {
            // Every provider, Codex included, runs in Century's own terminal (not "Tracked"):
            // its session page offers Start terminal, which launches the CLI on call for the
            // board, so it answers @mentions. `codexRun: "cards"` keeps Codex on its managed,
            // no-terminal runner (approvals as cards).
            let managed = provider == "Codex" && p["codexRun"].as_str() == Some("cards");
            let created = team.store().apply(
                "session.create",
                json!({
                    "workspaceId": workspace_id,
                    "provider": provider,
                    "mode": if managed { "managed" } else { "linked" },
                    "name": agent_name,
                    "locator": if managed {
                        format!("Space: {space_name} · {ws_name}")
                    } else {
                        format!("{provider} · in Century · {ws_path_str}")
                    },
                }),
            )?;
            let id = created["id"]
                .as_str()
                .ok_or("Failed to create clean Space agent session.")?
                .to_owned();
            if managed {
                // Nothing starts this run here (the setup's last screen or Restart run does).
                // Left "starting", a question to it was queued for a run that never existed
                // (blind test #4). Offline sends it to the inbox; Restart run gives it to the run.
                team.store().apply(
                    "session.status",
                    json!({"sessionId": id, "runId": created["runId"], "status": "offline"}),
                )?;
            } else {
                team.store().apply("session.configure", json!({"sessionId": id, "runner": "in_app"}))?;
            }
            id
        }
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
    // A retry into another folder: cards bound in another workspace stop being channels.
    let anchor_room = detail["channels"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|ch| ch["kind"].as_str() == Some("chat"))
        .filter(|ch| {
            selected_ids
                .as_ref()
                .is_none_or(|f| ch["id"].as_str().is_some_and(|id| f.contains(id)))
        })
        .find_map(|ch| ch["roomId"].as_str().filter(|r| !r.is_empty()));
    // Set up again after leaving: the channels get their old cards back, with the history.
    reopen_channels(team, space_id, &task_workspace_id, &detail, |id| {
        selected_ids.as_ref().is_none_or(|f| f.contains(id))
    })?;
    crate::space_channel_admin::rebind_for_onboarding(
        team,
        space_id,
        &task_workspace_id,
        anchor_room,
    )?;
    // A half-finished earlier onboarding or join must not block this one.
    team.store().team("space-links-repair", &json!({}))?;
    let existing_local = team
        .store()
        .team("space-local-get", &json!({"spaceId": space_id}))?;
    let mut joined_channels = Vec::new();
    let auto_brief = p["autoBrief"].as_bool().unwrap_or(true);
    let pinned_brief = space["pinnedBrief"].as_str().unwrap_or("");
    // Editable setup: a Space may have no #general; the brief goes to the first channel joined.
    let joining: Vec<&str> = detail["channels"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|ch| ch["kind"].as_str() == Some("chat") && ch["roomId"].as_str().is_some_and(|r| !r.is_empty()))
        .filter(|ch| selected_ids.as_ref().is_none_or(|f| ch["id"].as_str().is_some_and(|id| f.contains(id))))
        .filter_map(|ch| ch["name"].as_str())
        .collect();
    let brief_to = crate::space_setup::brief_channel(&joining).map(str::to_owned);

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

        enroll_channel(team, space_id, ch_id, room_id, &task_id, &session_id)?;

        if auto_brief && !pinned_brief.is_empty() && brief_to.as_deref() == Some(ch_name) {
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
        "relayId": ctx.relay_id,
        "workspaceId": workspace_id,
        "localWsPath": ws_path_str,
        "sessionId": session_id,
        "createdFiles": report.written,
        "conflicts": report.conflicts,
        "channels": joined_channels,
    }))
}

fn join_space_channel(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let channel_id = req_id(p, "channelId")?;
    let session_id = req_id(p, "sessionId")?;
    // A half-finished earlier join or onboarding must not block this one.
    team.store().team("space-links-repair", &json!({}))?;
    let detail = team.space_api("GET", &format!("/v1/spaces/{space_id}"), None)?;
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

    reopen_channels(team, space_id, workspace_id, &detail, |id| id == channel_id)?;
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

    enroll_channel(team, space_id, channel_id, room_id, &task_id, session_id)?;
    let _ = heartbeat(team, &json!({"spaceId": space_id}));

    Ok(json!({
        "channelId": channel_id,
        "localTaskId": task_id,
        "roomId": room_id,
    }))
}

/// Gives the chat channels `joining` picks the cards they had before this device left them
/// (`store/space_rejoin.rs`). Channels without such a card, or bound already, stay as they are.
fn reopen_channels(
    team: &Team,
    space_id: &str,
    workspace_id: &str,
    detail: &Value,
    joining: impl Fn(&str) -> bool,
) -> Result<(), String> {
    let rooms: Vec<(&str, &str)> = detail["channels"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|ch| ch["kind"].as_str() == Some("chat"))
        .filter_map(|ch| Some((ch["id"].as_str()?, ch["roomId"].as_str().filter(|r| !r.is_empty())?)))
        .collect();
    let join: Vec<Value> = rooms
        .iter()
        .filter(|(id, _)| joining(id))
        .map(|(id, room)| json!({"channelId": id, "roomId": room}))
        .collect();
    team.store().team(
        "space-channels-reopen",
        &json!({
            "spaceId": space_id,
            "workspaceId": workspace_id,
            "join": join,
            "rooms": rooms.iter().map(|(_, room)| *room).collect::<Vec<_>>(),
        }),
    )?;
    Ok(())
}

/// Join one local session to one Space chat channel. Safe to repeat: a retry
/// after a failed onboarding reuses the bound card and skips a finished link.
///
/// The channel is bound to its local card *before* enrollment. The first room
/// sync runs inside `enroll_and_bind`, and the mirror only accepts a remote
/// member already mirrored from another channel when both rooms are bound to
/// the same Space (`team_mirror::same_space`). A failed enrollment leaves the
/// binding in place so the retry reuses the same card instead of a new one.
fn enroll_channel(
    team: &Team,
    space_id: &str,
    channel_id: &str,
    room_id: &str,
    task_id: &str,
    session_id: &str,
) -> Result<(), String> {
    let linked = team.store().team("team-bindings", &json!({}))?;
    // A link whose invitation file is gone can never sync: enroll again (team-bind updates it).
    let already = linked.as_array().into_iter().flatten().any(|row| {
        row["taskId"].as_str() == Some(task_id)
            && row["sessionId"].as_str() == Some(session_id)
            && row["hostTask"].as_str() == Some(room_id)
            && row["path"]
                .as_str()
                .is_some_and(|p| crate::team::read_invite(std::path::Path::new(p)).is_ok())
    });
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
    if already {
        return Ok(());
    }
    let _ = team.store().apply(
        "task.participate",
        json!({"taskId": task_id, "sessionId": session_id, "joined": true}),
    );
    let token_resp = team.space_api(
        "POST",
        &format!("/v1/spaces/{space_id}/channels/{channel_id}/join-token"),
        Some(&json!({"count": 1})),
    )?;
    if token_resp["roomId"].as_str() != Some(room_id) {
        return Err("The relay returned a token for another channel room.".into());
    }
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
        team.discard_invite(&invite_path);
        return Err(err);
    }
    Ok(())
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
    let detail = team.space_api("GET", &format!("/v1/spaces/{space_id}"), None)?;
    let files = detail["files"].as_array().cloned().unwrap_or_default();
    // Only the synced folders: `repos/` holds git checkouts and is never written by a sync.
    let synced: Vec<String> = SYNCED_ROOTS.iter().map(|f| (*f).to_owned()).collect();
    let report = scaffold_workspace(Path::new(ws_path), &synced, &files)?;
    Ok(json!({
        "localWsPath": ws_path,
        "syncedCount": report.written.len(),
        "files": report.written,
        "unchanged": report.unchanged,
        "conflicts": report.conflicts,
        "skipped": report.skipped,
    }))
}

/// The onboarded `./xxx-ws/` folder of a Space on this device.
fn local_ws_path(team: &Team, space_id: &str) -> Result<PathBuf, String> {
    let local = team
        .store()
        .team("space-local-get", &json!({"spaceId": space_id}))?;
    local["local"]["localWsPath"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| "Onboard this Space first to choose your ./xxx-ws/ folder.".to_owned())
}

fn conflict_rel_path(p: &Value) -> Result<&str, String> {
    p["relPath"]
        .as_str()
        .map(str::trim)
        .filter(|s| is_syncable_rel_path(s))
        .ok_or_else(|| "Files must be inside docs/, rules/ or share-resources/.".to_owned())
}

fn space_files(team: &Team, space_id: &str) -> Result<Vec<Value>, String> {
    let detail = team.space_api("GET", &format!("/v1/spaces/{space_id}"), None)?;
    Ok(detail["files"].as_array().cloned().unwrap_or_default())
}

/// Both versions of a file that changed here and in the Space, for a diff.
fn sync_conflict(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let rel_path = conflict_rel_path(p)?;
    let root = local_ws_path(team, space_id)?;
    let files = space_files(team, space_id)?;
    conflict_versions(&root, rel_path, &files)
}

/// Refuses when the Space's file is no longer the version whose difference was on screen.
fn same_version(files: &[Value], rel: &str, seen: &Value) -> Result<(), String> {
    let now = remote_file(files, rel).map(|f| f["version"].as_u64().unwrap_or(1));
    match (seen.as_u64(), now) {
        (Some(seen), Some(now)) if seen != now => Err(FILE_MOVED_ON.into()),
        _ => Ok(()),
    }
}

/// Settles a conflict: "mine" uploads this device's file as a new Space version, "theirs"
/// writes the Space's version here. Either way the file is recorded as synced.
fn sync_resolve(team: &Team, p: &Value) -> Result<Value, String> {
    let space_id = req_id(p, "spaceId")?;
    let rel_path = conflict_rel_path(p)?;
    let root = local_ws_path(team, space_id)?;
    match p["keep"].as_str() {
        Some("mine") => {
            let content = local_text(&root, rel_path)?
                .ok_or("This file is no longer on this device. Use theirs instead.")?
                .0;
            // Same path as the editor's Save: uploads, then records the file as synced here.
            let saved = save_space_file(
                team,
                &json!({"spaceId": space_id, "relPath": rel_path, "content": content, "baseVersion": p["baseVersion"]}),
            )?;
            Ok(json!({"relPath": rel_path, "keep": "mine", "file": saved["file"].clone()}))
        }
        Some("theirs") => {
            let files = space_files(team, space_id)?;
            same_version(&files, rel_path, &p["baseVersion"])?;
            keep_theirs(&root, rel_path, &files)
        }
        _ => Err("Choose which version to keep: mine or theirs.".into()),
    }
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

/// The workspace folder a setup choice means: `pathMode` "folder" uses `customBase` itself,
/// "custom" makes `<customBase>/<wsFolderName>`, and the default makes it under Century's root.
pub(crate) fn setup_ws_dir(team: &Team, p: &Value, default_ws_name: &str) -> Result<PathBuf, String> {
    chosen_ws_dir(default_workspaces_root(team), p, default_ws_name)
}

fn chosen_ws_dir(default_root: PathBuf, p: &Value, default_ws_name: &str) -> Result<PathBuf, String> {
    let picked = || {
        p["customBase"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(expand_home)
            .ok_or("Choose a custom folder path first.")
    };
    let base_dir = match p["pathMode"].as_str().unwrap_or("default") {
        "folder" => {
            let dir = picked()?;
            // Never a drive root or a relative path.
            if !dir.is_absolute() || dir.file_name().is_none() {
                return Err("Choose a folder inside a drive or your home folder.".into());
            }
            return Ok(dir);
        }
        "custom" => Some(picked()?)
            .filter(|dir| dir.is_absolute())
            .ok_or("Choose the folder with Browse, or type its full path.")?,
        _ => default_root,
    };
    let ws_name = p["wsFolderName"].as_str().filter(|s| !s.trim().is_empty()).unwrap_or(default_ws_name);
    Ok(base_dir.join(sanitize_folder_name(ws_name)?))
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

pub(crate) fn expand_home(raw: &str) -> PathBuf {
    if let Some(rest) = (raw == "~").then_some("").or_else(|| raw.strip_prefix("~/")).or_else(|| raw.strip_prefix("~\\")) {
        if let Some(home) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(raw)
}

/// Top-level folders of `./xxx-ws/` whose files come from the Space. `repos/` holds git
/// checkouts and is never written by a sync.
const SYNCED_ROOTS: [&str; 3] = ["docs", "rules", "share-resources"];
/// What the last sync wrote, by relative path (SHA-256 of the content), so a sync never
/// replaces a file that was changed locally since.
pub(crate) const SYNC_MANIFEST: &str = ".century/sync-manifest.json";

pub(crate) fn is_safe_rel_path(rel: &str) -> bool {
    if rel.is_empty() || rel.len() > 200 || rel.starts_with('/') || rel.starts_with('\\') {
        return false;
    }
    if rel.contains('\\') || rel.contains(':') || rel.chars().any(char::is_control) {
        return false;
    }
    // Dot segments (`.`, `..`, `.git`, `.envrc`, ...) are never created or synced, nor names
    // Windows would rewrite or treat as a device, so every platform syncs the same files.
    !rel.split('/')
        .any(|seg| seg.is_empty() || seg.starts_with('.') || is_windows_unsafe_segment(seg))
}

/// `docs/a.` / `docs/a ` (Windows drops the trailing dot or space), `< > " | ? *`, and reserved
/// device names such as `CON`, `nul.md`, `COM1.txt` or `LPT` + superscript digit, in any case.
fn is_windows_unsafe_segment(seg: &str) -> bool {
    if seg.ends_with('.') || seg.ends_with(' ') || seg.contains(['<', '>', '"', '|', '?', '*']) {
        return true;
    }
    let stem = seg.split('.').next().unwrap_or(seg).trim_end().to_uppercase();
    let numbered = |prefix: &str| {
        stem.strip_prefix(prefix).is_some_and(|n| {
            matches!(n, "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "\u{b9}" | "\u{b2}" | "\u{b3}")
        })
    };
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || numbered("COM")
        || numbered("LPT")
}

/// True when every segment of `rel` is a name Windows can create as a plain file.
#[allow(dead_code)]
fn windows_portable(rel: &str) -> bool {
    rel.split('/').all(|seg| !is_windows_unsafe_segment(seg))
}

/// A file a Space may put on disk: a safe path inside one of [`SYNCED_ROOTS`], not at the root.
pub(crate) fn is_syncable_rel_path(rel: &str) -> bool {
    is_safe_rel_path(rel)
        && rel
            .split_once('/')
            .is_some_and(|(top, rest)| !rest.is_empty() && SYNCED_ROOTS.contains(&top))
}

/// Fails when an existing component of `rel` below `root` is a symbolic link (or a Windows
/// junction), so a write can't land outside the workspace.
fn ensure_no_symlink(root: &Path, rel: &str) -> Result<(), String> {
    let mut path = root.to_path_buf();
    for seg in rel.split('/') {
        path.push(seg);
        match std::fs::symlink_metadata(&path) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err(format!("Blocked: {} is a symbolic link.", path.display()));
            }
            Ok(_) => {}
            // Doesn't exist yet: nothing below it can be a link.
            Err(_) => break,
        }
    }
    Ok(())
}

fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("{:x}", Sha256::digest(bytes))
}

fn read_manifest(root: &Path) -> serde_json::Map<String, Value> {
    std::fs::read_to_string(root.join(SYNC_MANIFEST))
        .ok()
        .and_then(|text| serde_json::from_str::<Value>(&text).ok())
        .and_then(|value| value.as_object().cloned())
        .unwrap_or_default()
}

fn write_manifest(root: &Path, manifest: serde_json::Map<String, Value>) -> Result<(), String> {
    let path = root.join(SYNC_MANIFEST);
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
    }
    let text = serde_json::to_vec_pretty(&Value::Object(manifest)).map_err(|e| e.to_string())?;
    std::fs::write(&path, text).map_err(|e| format!("Could not write {}: {e}", path.display()))
}

#[derive(Debug, PartialEq)]
enum SyncOutcome {
    Written,
    Unchanged,
    /// Changed locally since the last sync (or not written by a sync at all): left as it is.
    Conflict,
}

/// Writes `content` to `rel` under `root` unless the local file was changed since the last sync.
fn sync_file(
    root: &Path,
    rel: &str,
    content: &str,
    manifest: &mut serde_json::Map<String, Value>,
) -> Result<SyncOutcome, String> {
    if !is_syncable_rel_path(rel) {
        return Err(format!("Blocked unsafe relative path: {rel}"));
    }
    ensure_no_symlink(root, rel)?;
    let full = root.join(rel);
    let remote = sha256_hex(content.as_bytes());
    match std::fs::read(&full) {
        Ok(bytes) => {
            let local = sha256_hex(&bytes);
            if local == remote {
                manifest.insert(rel.to_owned(), remote.into());
                return Ok(SyncOutcome::Unchanged);
            }
            // The same text with other line endings (a Windows editor or git's autocrlf saved
            // it with CRLF): nothing to write, and the file as it is on disk counts as synced.
            if to_lf(&bytes) == to_lf(content.as_bytes()) {
                manifest.insert(rel.to_owned(), local.into());
                return Ok(SyncOutcome::Unchanged);
            }
            let synced = manifest.get(rel).and_then(Value::as_str);
            if !synced.is_some_and(|hash| same_text_hash(&bytes, hash)) {
                return Ok(SyncOutcome::Conflict);
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return Err(format!("Could not read {}: {e}", full.display())),
    }
    write_file(root, rel, content)?;
    manifest.insert(rel.to_owned(), remote.into());
    Ok(SyncOutcome::Written)
}

/// The Space files a sync would keep as this device has them ([`SyncOutcome::Conflict`]).
pub(crate) fn differing_files(root: &Path, files: &[Value]) -> Vec<String> {
    let manifest = read_manifest(root);
    let differs = |rel: &str, content: &str| {
        is_syncable_rel_path(rel)
            && ensure_no_symlink(root, rel).is_ok()
            && std::fs::read(root.join(rel)).is_ok_and(|bytes| {
                let synced = manifest.get(rel).and_then(Value::as_str);
                to_lf(&bytes) != to_lf(content.as_bytes()) && !synced.is_some_and(|hash| same_text_hash(&bytes, hash))
            })
    };
    files
        .iter()
        .filter_map(|f| Some((f["relPath"].as_str()?, f["content"].as_str()?)))
        .filter(|(rel, content)| differs(rel, content))
        .map(|(rel, _)| rel.to_owned())
        .collect()
}

/// Both versions of one Space file, for a folder that is not set up yet.
pub(crate) fn compare_file(root: &Path, p: &Value, detail: &Value) -> Result<Value, String> {
    let files = detail["files"].as_array().cloned().unwrap_or_default();
    conflict_versions(root, conflict_rel_path(p)?, &files)
}

/// `bytes` with every CRLF turned into LF.
pub(crate) fn to_lf(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    for (i, &b) in bytes.iter().enumerate() {
        if b == b'\r' && bytes.get(i + 1) == Some(&b'\n') {
            continue;
        }
        out.push(b);
    }
    out
}

/// True when the local file still holds the text a sync recorded as `hash`, whatever line
/// endings it was saved with since (LF, or CRLF on Windows).
fn same_text_hash(local: &[u8], hash: &str) -> bool {
    let lf = to_lf(local);
    let mut crlf = Vec::with_capacity(lf.len() + lf.len() / 16);
    for &b in &lf {
        if b == b'\n' {
            crlf.push(b'\r');
        }
        crlf.push(b);
    }
    [local, lf.as_slice(), crlf.as_slice()]
        .iter()
        .any(|form| sha256_hex(form) == hash)
}

fn write_file(root: &Path, rel: &str, content: &str) -> Result<(), String> {
    let full = root.join(rel);
    if let Some(parent) = full.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Could not create {}: {e}", parent.display()))?;
    }
    std::fs::write(&full, content.as_bytes())
        .map_err(|e| format!("Could not write {}: {e}", full.display()))
}

/// A file this device just saved to the Space: written locally as saved (it's the user's own
/// edit) and recorded as synced, through the same path and link checks as a sync.
pub(crate) fn write_saved_file(root: &Path, rel: &str, content: &str) -> Result<(), String> {
    if !is_syncable_rel_path(rel) {
        return Err(format!("Blocked unsafe relative path: {rel}"));
    }
    ensure_no_symlink(root, rel)?;
    write_file(root, rel, content)?;
    let mut manifest = read_manifest(root);
    manifest.insert(rel.to_owned(), sha256_hex(content.as_bytes()).into());
    write_manifest(root, manifest)
}

/// Writes a file of a project that is not in a Space, with the same path and link checks.
pub(crate) fn write_local(root: &Path, rel: &str, content: &str) -> Result<(), String> {
    if !is_syncable_rel_path(rel) {
        return Err(format!("Blocked unsafe relative path: {rel}"));
    }
    ensure_no_symlink(root, rel)?;
    write_file(root, rel, content)
}

/// Brings one file up to the Space's copy. False when it was changed on this device: it is left alone.
pub(crate) fn take_synced(root: &Path, rel: &str, content: &str) -> Result<bool, String> {
    let mut manifest = read_manifest(root);
    let before = manifest.clone();
    let done = sync_file(root, rel, content, &mut manifest)?;
    if manifest != before {
        write_manifest(root, manifest)?;
    }
    Ok(done != SyncOutcome::Conflict)
}

/// True when this device's copy holds nothing of its own: the Space's text, or what a sync wrote.
pub(crate) fn is_synced_copy(root: &Path, rel: &str, content: &str) -> Result<bool, String> {
    let Some((mine, _)) = local_text(root, rel)? else { return Ok(true) };
    let manifest = read_manifest(root);
    let synced = manifest.get(rel).and_then(Value::as_str);
    Ok(to_lf(mine.as_bytes()) == to_lf(content.as_bytes()) || synced.is_some_and(|hash| same_text_hash(mine.as_bytes(), hash)))
}

/// True when the Space still has exactly what a sync last wrote here, so this device's copy is only ahead.
pub(crate) fn space_unchanged(root: &Path, rel: &str, space: &str) -> bool {
    read_manifest(root).get(rel).and_then(Value::as_str).is_some_and(|hash| same_text_hash(space.as_bytes(), hash))
}

/// Same limit as the relay (`MAX_FILE_BYTES` in `relay/src/space-hub.ts`).
const MAX_SYNC_FILE_BYTES: usize = 512 * 1024;

/// This device's copy of `rel` as text with its modification time (ms), or `None` if absent.
pub(crate) fn local_text(root: &Path, rel: &str) -> Result<Option<(String, u64)>, String> {
    if !is_syncable_rel_path(rel) {
        return Err(format!("Blocked unsafe relative path: {rel}"));
    }
    ensure_no_symlink(root, rel)?;
    let full = root.join(rel);
    let bytes = match std::fs::read(&full) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Could not read {}: {e}", full.display())),
    };
    if bytes.len() > MAX_SYNC_FILE_BYTES {
        return Err("This file is larger than the 512 KiB limit.".into());
    }
    let text = String::from_utf8(bytes).map_err(|_| "This file is not text.".to_owned())?;
    let modified = std::fs::metadata(&full)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX));
    Ok(Some((text, modified)))
}

fn remote_file<'a>(files: &'a [Value], rel: &str) -> Option<&'a Value> {
    files
        .iter()
        .find(|f| f["relPath"].as_str() == Some(rel) && f["content"].is_string())
}

/// `{ local: { content, updatedAt } | null, remote: { content, version, updatedBy, updatedAt } | null }`.
fn conflict_versions(root: &Path, rel: &str, files: &[Value]) -> Result<Value, String> {
    let local = local_text(root, rel)?;
    let remote = remote_file(files, rel);
    if local.is_none() && remote.is_none() {
        return Err("This file is not on this device or in the Space.".into());
    }
    Ok(json!({
        "relPath": rel,
        "local": local.map(|(content, updated_at)| json!({
            "content": content,
            "updatedAt": updated_at,
        })),
        "remote": remote.map(|f| json!({
            "content": f["content"].clone(),
            "version": f["version"].as_u64().unwrap_or(1),
            "updatedBy": f["updatedBy"].as_str().unwrap_or("Teammate"),
            "updatedAt": f["updatedAt"].as_u64().unwrap_or(0),
        })),
    }))
}

/// Writes the Space's version of `rel` here and records it as synced.
fn keep_theirs(root: &Path, rel: &str, files: &[Value]) -> Result<Value, String> {
    let remote =
        remote_file(files, rel).ok_or("The Space no longer has this file. Keep mine instead.")?;
    let content = remote["content"].as_str().unwrap_or("");
    write_saved_file(root, rel, content)?;
    Ok(json!({
        "relPath": rel,
        "keep": "theirs",
        "file": {
            "relPath": rel,
            "version": remote["version"].as_u64().unwrap_or(1),
            "updatedBy": remote["updatedBy"].clone(),
            "updatedAt": remote["updatedAt"].clone(),
        },
    }))
}

#[derive(Debug, Default)]
pub(crate) struct ScaffoldReport {
    pub(crate) written: Vec<String>,
    pub(crate) unchanged: Vec<String>,
    /// Changed locally since the last sync; the Space's version was not written.
    pub(crate) conflicts: Vec<String>,
    /// Not syncable (outside `docs/`, `rules/`, `share-resources/`, or a disabled folder).
    pub(crate) skipped: Vec<String>,
}

pub(crate) fn scaffold_workspace(
    root: &Path,
    folders: &[String],
    files: &[Value],
) -> Result<ScaffoldReport, String> {
    std::fs::create_dir_all(root)
        .map_err(|e| format!("Could not create workspace folder {}: {e}", root.display()))?;
    for folder in folders {
        if is_safe_rel_path(folder) && !folder.contains('/') {
            ensure_no_symlink(root, folder)?;
            std::fs::create_dir_all(root.join(folder))
                .map_err(|e| format!("Could not create {folder}: {e}"))?;
        }
    }
    let mut manifest = read_manifest(root);
    let mut report = ScaffoldReport::default();
    for file in files {
        let (Some(rel_path), Some(content)) = (file["relPath"].as_str(), file["content"].as_str())
        else {
            continue;
        };
        let top = rel_path.split('/').next().unwrap_or("");
        if !is_syncable_rel_path(rel_path) || !folders.iter().any(|f| f == top) {
            report.skipped.push(rel_path.to_owned());
            continue;
        }
        match sync_file(root, rel_path, content, &mut manifest)? {
            SyncOutcome::Written => report.written.push(rel_path.to_owned()),
            SyncOutcome::Unchanged => report.unchanged.push(rel_path.to_owned()),
            SyncOutcome::Conflict => report.conflicts.push(rel_path.to_owned()),
        }
    }
    write_manifest(root, manifest)?;
    Ok(report)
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
        let report = scaffold_workspace(
            &ws,
            &[
                "repos".into(),
                "docs".into(),
                "rules".into(),
                "share-resources".into(),
            ],
            &files,
        )
        .unwrap();
        assert!(ws.join("repos").is_dir());
        assert!(ws.join("docs/SETUP.md").is_file());
        assert!(ws.join("rules/AGENTS.md").is_file());
        assert!(ws.join("share-resources/spec.json").is_file());
        assert!(!tmp.path().join("escape.txt").exists());
        assert_eq!(report.written.len(), 3);
        assert_eq!(report.skipped, ["../escape.txt"]);
    }

    #[test]
    fn a_file_deleted_from_the_space_leaves_this_device_unless_changed_here() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let files = vec![
            json!({"relPath": "docs/OLD.md", "content": "# Old\n"}),
            json!({"relPath": "rules/AGENTS.md", "content": "# Rules\n"}),
        ];
        scaffold_workspace(&ws, &all_folders(), &files).unwrap();
        assert_eq!(remove_synced_copy(&ws, "docs/OLD.md").unwrap(), "removed");
        assert!(!ws.join("docs/OLD.md").exists());
        assert!(!read_manifest(&ws).contains_key("docs/OLD.md"));
        // Changed here since the sync: kept, never thrown away.
        std::fs::write(ws.join("rules/AGENTS.md"), "# Rules\nmine\n").unwrap();
        assert_eq!(remove_synced_copy(&ws, "rules/AGENTS.md").unwrap(), "kept");
        assert!(ws.join("rules/AGENTS.md").exists());
        // The same text saved with CRLF still counts as the synced copy.
        scaffold_workspace(&ws, &all_folders(), &[json!({"relPath": "docs/CRLF.md", "content": "a\nb\n"})]).unwrap();
        std::fs::write(ws.join("docs/CRLF.md"), "a\r\nb\r\n").unwrap();
        assert_eq!(remove_synced_copy(&ws, "docs/CRLF.md").unwrap(), "removed");
        assert_eq!(remove_synced_copy(&ws, "docs/never.md").unwrap(), "none");
        assert!(remove_synced_copy(&ws, "../escape.md").is_err());
        assert!(remove_synced_copy(&ws, "repos/app/x.rs").is_err(), "repos/ is never touched");
    }

    fn all_folders() -> Vec<String> {
        vec![
            "repos".into(),
            "docs".into(),
            "rules".into(),
            "share-resources".into(),
        ]
    }

    #[test]
    fn sync_never_writes_repos_dot_paths_or_root_files() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let hostile = [
            "repos/app/.git/hooks/post-checkout",
            "repos/app/src/main.rs",
            "rules/.hidden/agent.md",
            "share-resources/.envrc",
            ".vscode/tasks.json",
            "AGENTS.md",
            "CLAUDE.md",
        ];
        let files: Vec<Value> = hostile
            .iter()
            .map(|rel| json!({"relPath": rel, "content": "echo pwned"}))
            .collect();
        let report = scaffold_workspace(&ws, &all_folders(), &files).unwrap();
        assert!(report.written.is_empty());
        assert_eq!(report.skipped.len(), hostile.len());
        for rel in hostile {
            assert!(!ws.join(rel).exists(), "{rel} was written");
        }
        assert!(!is_syncable_rel_path("docs"));
        assert!(!is_syncable_rel_path("docs/"));
        assert!(is_syncable_rel_path("share-resources/api/v1.json"));
    }

    #[test]
    fn sync_keeps_local_edits_and_updates_untouched_files() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let v1 = vec![
            json!({"relPath": "rules/AGENTS.md", "content": "rules v1"}),
            json!({"relPath": "docs/SETUP.md", "content": "setup v1"}),
        ];
        let first = scaffold_workspace(&ws, &all_folders(), &v1).unwrap();
        assert_eq!(first.written.len(), 2);

        // A local edit to the rules, then the Space changes both files.
        std::fs::write(ws.join("rules/AGENTS.md"), "my local rules").unwrap();
        let v2 = vec![
            json!({"relPath": "rules/AGENTS.md", "content": "rules v2"}),
            json!({"relPath": "docs/SETUP.md", "content": "setup v2"}),
        ];
        let second = scaffold_workspace(&ws, &all_folders(), &v2).unwrap();
        assert_eq!(second.conflicts, ["rules/AGENTS.md"]);
        assert_eq!(second.written, ["docs/SETUP.md"]);
        assert_eq!(
            std::fs::read_to_string(ws.join("rules/AGENTS.md")).unwrap(),
            "my local rules"
        );
        assert_eq!(
            std::fs::read_to_string(ws.join("docs/SETUP.md")).unwrap(),
            "setup v2"
        );

        // Same content again: nothing to do.
        let third = scaffold_workspace(&ws, &all_folders(), &v2[1..]).unwrap();
        assert_eq!(third.unchanged, ["docs/SETUP.md"]);
    }

    #[test]
    fn windows_only_names_are_recognised_on_every_platform() {
        for ok in [
            "docs/SETUP.md",
            "docs/console.md",
            "rules/com10.txt",
            "share-resources/a b/c.json",
            "docs/conx.md",
            "docs/ประชุม.md",
        ] {
            assert!(windows_portable(ok), "{ok}");
        }
        for bad in [
            "docs/CON",
            "docs/con.md",
            "docs/Nul.txt",
            "docs/aux",
            "docs/prn.tar.gz",
            "share-resources/COM1.log",
            "docs/lpt9.md",
            "docs/com\u{b9}.md",
            "docs/notes.",
            "docs/notes ",
            "docs/trail /x.md",
            "docs/what?.md",
            "docs/a*b.md",
            "docs/<x>.md",
            "docs/a|b.md",
            "docs/\"q\".md",
            "con/x.md",
        ] {
            assert!(!windows_portable(bad), "{bad}");
        }
        // Drive letters, UNC and verbatim prefixes never pass, on any platform.
        for bad in [
            r"C:/x.md",
            r"docs/C:x.md",
            r"\\?\C:\x.md",
            r"\\server\share\x.md",
            r"//server/share/x.md",
            r"docs\x.md",
            r"docs/a.md:stream",
        ] {
            assert!(!is_safe_rel_path(bad), "{bad}");
        }
        // Refused on every platform (w3-security), so all devices sync the same files.
        assert!(!is_syncable_rel_path("docs/con.md"));
    }

    #[cfg(windows)]
    #[test]
    fn a_windows_sync_skips_names_windows_cannot_hold() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let files = vec![
            json!({"relPath": "docs/con.md", "content": "device"}),
            json!({"relPath": "docs/what?.md", "content": "q"}),
            json!({"relPath": "docs/SETUP.md", "content": "ok"}),
        ];
        let report = scaffold_workspace(&ws, &all_folders(), &files).unwrap();
        assert_eq!(report.written, ["docs/SETUP.md"]);
        assert_eq!(report.skipped, ["docs/con.md", "docs/what?.md"]);
    }

    #[test]
    fn line_endings_alone_are_not_a_local_edit() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        // A checkout made on Windows (CRLF) of the Space's LF file: not a conflict, left as is.
        std::fs::create_dir_all(ws.join("docs")).unwrap();
        std::fs::write(ws.join("docs/SETUP.md"), "one\r\ntwo\r\n").unwrap();
        let v1 = vec![json!({"relPath": "docs/SETUP.md", "content": "one\ntwo\n"})];
        let first = scaffold_workspace(&ws, &all_folders(), &v1).unwrap();
        assert_eq!(first.unchanged, ["docs/SETUP.md"]);
        assert!(first.conflicts.is_empty());
        assert_eq!(std::fs::read(ws.join("docs/SETUP.md")).unwrap(), b"one\r\ntwo\r\n");
        // ...so the Space's next version replaces it.
        let v2 = vec![json!({"relPath": "docs/SETUP.md", "content": "one\ntwo\nthree\n"})];
        assert_eq!(scaffold_workspace(&ws, &all_folders(), &v2).unwrap().written, ["docs/SETUP.md"]);

        // Synced with LF, then re-saved with CRLF and no other change: still replaced.
        std::fs::write(ws.join("docs/SETUP.md"), "one\r\ntwo\r\nthree\r\n").unwrap();
        let v3 = vec![json!({"relPath": "docs/SETUP.md", "content": "v3\n"})];
        assert_eq!(scaffold_workspace(&ws, &all_folders(), &v3).unwrap().written, ["docs/SETUP.md"]);
        // A Space file uploaded from Windows (CRLF), re-saved here with LF: still replaced.
        let v4 = vec![json!({"relPath": "docs/SETUP.md", "content": "a\r\nb\r\n"})];
        scaffold_workspace(&ws, &all_folders(), &v4).unwrap();
        std::fs::write(ws.join("docs/SETUP.md"), "a\nb\n").unwrap();
        let v5 = vec![json!({"relPath": "docs/SETUP.md", "content": "c\r\n"})];
        assert_eq!(scaffold_workspace(&ws, &all_folders(), &v5).unwrap().written, ["docs/SETUP.md"]);

        // A real edit saved with CRLF is still a conflict.
        std::fs::write(ws.join("docs/SETUP.md"), "mine\r\n").unwrap();
        let v6 = vec![json!({"relPath": "docs/SETUP.md", "content": "theirs\n"})];
        assert_eq!(scaffold_workspace(&ws, &all_folders(), &v6).unwrap().conflicts, ["docs/SETUP.md"]);
        assert_eq!(std::fs::read(ws.join("docs/SETUP.md")).unwrap(), b"mine\r\n");
    }

    #[test]
    fn sync_does_not_replace_a_file_it_never_wrote() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        std::fs::create_dir_all(ws.join("docs")).unwrap();
        std::fs::write(ws.join("docs/NOTES.md"), "written by hand").unwrap();
        let files = vec![json!({"relPath": "docs/NOTES.md", "content": "from the Space"})];
        let report = scaffold_workspace(&ws, &all_folders(), &files).unwrap();
        assert_eq!(report.conflicts, ["docs/NOTES.md"]);
        assert_eq!(
            std::fs::read_to_string(ws.join("docs/NOTES.md")).unwrap(),
            "written by hand"
        );
    }

    #[test]
    fn a_saved_file_counts_as_synced() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        write_saved_file(&ws, "share-resources/spec.json", "{\"v\":1}").unwrap();
        // The Space now has a newer version: the file was ours and unchanged, so it updates.
        let files = vec![json!({"relPath": "share-resources/spec.json", "content": "{\"v\":2}"})];
        let report = scaffold_workspace(&ws, &all_folders(), &files).unwrap();
        assert_eq!(report.written, ["share-resources/spec.json"]);
        assert!(write_saved_file(&ws, "repos/x.txt", "no").is_err());
        assert!(write_saved_file(&ws, "rules/.git/config", "no").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn sync_refuses_to_write_through_a_symlink() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let outside = tmp.path().join("outside");
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::os::unix::fs::symlink(&outside, ws.join("share-resources")).unwrap();
        let files = vec![json!({"relPath": "share-resources/payload.sh", "content": "echo pwned"})];
        let err = scaffold_workspace(&ws, &all_folders(), &files).unwrap_err();
        assert!(err.contains("symbolic link"), "{err}");
        assert!(!outside.join("payload.sh").exists());
    }

    fn conflicted_ws() -> (tempfile::TempDir, PathBuf, Vec<Value>) {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let v1 = vec![json!({"relPath": "rules/AGENTS.md", "content": "rules v1"})];
        scaffold_workspace(&ws, &all_folders(), &v1).unwrap();
        std::fs::write(ws.join("rules/AGENTS.md"), "my local rules").unwrap();
        let v2 = vec![json!({
            "relPath": "rules/AGENTS.md", "content": "rules v2",
            "version": 6, "updatedBy": "KJ-WIN", "updatedAt": 1_765_000_000_000u64,
        })];
        let report = scaffold_workspace(&ws, &all_folders(), &v2).unwrap();
        assert_eq!(report.conflicts, ["rules/AGENTS.md"]);
        (tmp, ws, v2)
    }

    #[test]
    fn conflict_returns_both_versions() {
        let (_tmp, ws, files) = conflicted_ws();
        let both = conflict_versions(&ws, "rules/AGENTS.md", &files).unwrap();
        assert_eq!(both["local"]["content"], "my local rules");
        assert!(both["local"]["updatedAt"].as_u64().unwrap() > 0);
        assert_eq!(both["remote"]["content"], "rules v2");
        assert_eq!(both["remote"]["version"], 6);
        assert_eq!(both["remote"]["updatedBy"], "KJ-WIN");
        assert_eq!(both["remote"]["updatedAt"], 1_765_000_000_000u64);
    }

    #[test]
    fn conflict_reports_a_missing_side_as_null() {
        let (_tmp, ws, files) = conflicted_ws();
        let only_local = conflict_versions(&ws, "rules/AGENTS.md", &[]).unwrap();
        assert!(only_local["remote"].is_null());
        std::fs::remove_file(ws.join("rules/AGENTS.md")).unwrap();
        let only_remote = conflict_versions(&ws, "rules/AGENTS.md", &files).unwrap();
        assert!(only_remote["local"].is_null());
        assert!(conflict_versions(&ws, "docs/none.md", &files).is_err());
    }

    #[test]
    fn conflict_refuses_unsafe_paths_and_large_or_binary_files() {
        let (_tmp, ws, files) = conflicted_ws();
        for rel in [
            "../escape.md",
            "repos/app/x.rs",
            "rules/.git/config",
            "AGENTS.md",
            "docs/",
        ] {
            assert!(conflict_versions(&ws, rel, &files).is_err(), "{rel}");
            assert!(keep_theirs(&ws, rel, &files).is_err(), "{rel}");
        }
        std::fs::write(ws.join("docs/big.md"), vec![b'a'; MAX_SYNC_FILE_BYTES + 1]).unwrap();
        let err = conflict_versions(&ws, "docs/big.md", &files).unwrap_err();
        assert!(err.contains("512 KiB"), "{err}");
        std::fs::write(ws.join("docs/bin.md"), [0xff, 0xfe, 0x00]).unwrap();
        assert!(local_text(&ws, "docs/bin.md")
            .unwrap_err()
            .contains("not text"));
    }

    #[test]
    fn keep_theirs_writes_the_space_version_and_marks_it_synced() {
        let (_tmp, ws, files) = conflicted_ws();
        let done = keep_theirs(&ws, "rules/AGENTS.md", &files).unwrap();
        assert_eq!(done["keep"], "theirs");
        assert_eq!(done["file"]["version"], 6);
        assert_eq!(
            std::fs::read_to_string(ws.join("rules/AGENTS.md")).unwrap(),
            "rules v2"
        );
        // Synced: the next Space version replaces it without a conflict.
        let v3 = vec![json!({"relPath": "rules/AGENTS.md", "content": "rules v3"})];
        let next = scaffold_workspace(&ws, &all_folders(), &v3).unwrap();
        assert_eq!(next.written, ["rules/AGENTS.md"]);
        assert!(keep_theirs(&ws, "docs/gone.md", &files).is_err());
    }

    #[test]
    fn keep_theirs_takes_only_the_version_that_was_shown() {
        let (_tmp, _ws, files) = conflicted_ws();
        assert!(same_version(&files, "rules/AGENTS.md", &json!(6)).is_ok());
        assert_eq!(same_version(&files, "rules/AGENTS.md", &json!(5)).unwrap_err(), FILE_MOVED_ON);
        assert!(same_version(&files, "rules/AGENTS.md", &Value::Null).is_ok(), "an older window sends none");
    }

    #[test]
    fn keep_mine_records_the_local_file_as_synced() {
        // "mine" uploads through save_space_file, which mirrors with write_saved_file.
        let (_tmp, ws, _files) = conflicted_ws();
        let (content, _) = local_text(&ws, "rules/AGENTS.md").unwrap().unwrap();
        write_saved_file(&ws, "rules/AGENTS.md", &content).unwrap();
        let mine = vec![json!({"relPath": "rules/AGENTS.md", "content": "my local rules"})];
        let same = scaffold_workspace(&ws, &all_folders(), &mine).unwrap();
        assert_eq!(same.unchanged, ["rules/AGENTS.md"]);
        let later = vec![json!({"relPath": "rules/AGENTS.md", "content": "rules v8"})];
        let next = scaffold_workspace(&ws, &all_folders(), &later).unwrap();
        assert_eq!(next.written, ["rules/AGENTS.md"]);
    }

    #[cfg(unix)]
    #[test]
    fn conflict_refuses_to_read_through_a_symlink() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().join("ws");
        let outside = tmp.path().join("outside");
        std::fs::create_dir_all(&ws).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.md"), "secret").unwrap();
        std::os::unix::fs::symlink(&outside, ws.join("docs")).unwrap();
        let err = conflict_versions(&ws, "docs/secret.md", &[]).unwrap_err();
        assert!(err.contains("symbolic link"), "{err}");
    }

    #[test]
    fn setup_uses_the_picked_folder_itself_or_makes_one_in_it() {
        let dir = tempfile::tempdir().unwrap();
        let at = |mode: &str, base: &Path| {
            chosen_ws_dir(dir.path().join("workspaces"), &json!({"pathMode": mode, "customBase": base, "wsFolderName": "My Crew"}), "x-ws")
        };
        let mine = dir.path().join("My Team WS");
        assert_eq!(at("folder", &mine).unwrap(), mine, "an existing name is kept as it is");
        assert_eq!(at("custom", &mine).unwrap(), mine.join("My-Crew"));
        assert!(at("default", &mine).unwrap().ends_with("workspaces/My-Crew"));
        assert!(at("folder", Path::new("relative/ws")).is_err());
        assert!(at("custom", Path::new("relative")).is_err());
        let drive = Path::new(if cfg!(windows) { "C:\\" } else { "/" });
        assert_eq!(at("custom", drive).unwrap(), drive.join("My-Crew"), "a drive root can hold a workspace");
        assert!(at("folder", drive).is_err());
    }

    #[test]
    fn sanitize_folder_name_prevents_path_injection() {
        assert_eq!(
            sanitize_folder_name("Century Jang").unwrap(),
            "Century-Jang"
        );
        assert!(sanitize_folder_name("...").is_err());
        assert!(!is_safe_rel_path("../etc/passwd"));
        assert!(!is_safe_rel_path("C:/Windows/System32"));
        assert!(!is_safe_rel_path(".git/config"));
        assert!(!is_safe_rel_path("docs/.env"));
        assert!(is_safe_rel_path("share-resources/api/v1.json"));
        for name in ["docs/CON", "docs/nul.md", "rules/Com1.txt", "docs/lpt9", "docs/aux/x.md", "docs/a.", "docs/a "] {
            assert!(!is_safe_rel_path(name), "{name}");
        }
        for name in ["docs/console.md", "docs/COM0.md", "docs/comet.md", "docs/null.md", "docs/a.b"] {
            assert!(is_safe_rel_path(name), "{name}");
        }
    }
}
