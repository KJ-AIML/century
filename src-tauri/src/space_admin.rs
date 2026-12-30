//! Managing a whole Space from the desktop (Space settings):
//!
//! - `desktop.spaceUpdate {spaceId, name?, icon?, color?, description?, pinnedBrief?,
//!   requiredKeys?, folders?}`: `PATCH /v1/spaces/:id` with only the fields given; a new name is
//!   also kept for this device's Space row. The last three are the Space-wide setup (space_setup.rs).
//! - `desktop.spaceLeave {spaceId}`: this device only. Its agents leave the Space's channel
//!   rooms (best effort: the relay may be unreachable or the Space deleted), then the Space's
//!   channel bindings, secrets and row are removed here. The Local project and every file stay.
//! - `desktop.spaceDelete {spaceId, confirm}`: `DELETE /v1/spaces/:id {confirm}` on the relay
//!   (every device loses the Space), then the same local cleanup as Leave.
//!
//! Relays deployed before these routes answer PATCH with "Send the Space settings to change."
//! (it only knew `settings`) and DELETE with the catch-all "Not found.".

use crate::space_work::Ctx;
use crate::team::Team;
use serde_json::{json, Map, Value};

pub(crate) const UPDATE_RELAY_EDIT: &str =
    "This Cloud Relay does not support editing Spaces yet. Update the relay, then try again.";
pub(crate) const UPDATE_RELAY_DELETE: &str =
    "This Cloud Relay can't delete Spaces yet. Update the relay, then try again.";
/// What a settings-only relay (W3) answers a PATCH without `settings`.
const SETTINGS_ONLY: &str = "Send the Space settings to change.";
const SPACE_NOT_FOUND: &str = "Space not found.";
const FIELDS: [&str; 4] = ["name", "icon", "color", "description"];

pub(crate) fn dispatch(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
    let cx = Ctx { store: team.store(), relay: &relay };
    match op {
        "desktop.spaceUpdate" => {
            let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api_for(p, method, path, body);
            let local = team.local_space_for(p, space_id(p)?)?;
            update(&Ctx { store: team.store(), relay: &relay }, p, local.as_deref())
        }
        "desktop.spaceLeave" => {
            // S6b: the Space's relay is resolved before its binding is forgotten, and every
            // Leave call (member removal, last presence) goes to that relay only. A paused or
            // removed profile gets no calls at all; nothing ever falls back to the legacy relay.
            let pinned = team.space_context(space_id(p)?, None).map(|mut ctx| {
                // The Space's ref row goes with the forget: check the profile itself instead.
                ctx.work = None;
                ctx
            });
            let relay = |method: &str, path: &str, body: Option<&Value>| match &pinned {
                Ok(ctx) => team.relay_call(ctx, method, path, body),
                Err(err) => Err(err.clone()),
            };
            let cx = Ctx { store: team.store(), relay: &relay };
            // Blind user 3 #1: the "left the Space" note goes out now, before the bindings go.
            let flush = |task: &str| {
                let Ok(Value::Array(links)) = team.store().team("team-bindings", &json!({})) else { return };
                for link in links.iter().filter(|l| l["taskId"] == task) {
                    let _ = team.sync_page(link);
                }
            };
            leave_with(&cx, p, &flush)
        }
        "desktop.spaceDelete" => delete(&cx, p),
        _ => Err(format!("Unknown space operation: {op}")),
    }
}

/// Ids go into relay URL paths: letters, digits and dashes only.
fn space_id(p: &Value) -> Result<&str, String> {
    p["spaceId"]
        .as_str()
        .map(str::trim)
        .filter(|id| !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        .ok_or_else(|| "Missing or invalid spaceId.".to_owned())
}

fn update_body(p: &Value) -> Result<Value, String> {
    let mut body = Map::new();
    for key in FIELDS {
        match p.get(key) {
            None | Some(Value::Null) => {}
            Some(Value::String(text)) => {
                body.insert(key.to_owned(), json!(text.trim()));
            }
            Some(_) => return Err(format!("{key} must be text.")),
        }
    }
    // Editable setup: the brief, the required keys and the starter folders (space_setup.rs).
    crate::space_setup::add_fields(p, &mut body)?;
    if body.is_empty() {
        return Err("Choose what to change in this Space.".into());
    }
    if body.get("name").and_then(Value::as_str).is_some_and(str::is_empty) {
        return Err("Enter a name for this Space.".into());
    }
    Ok(Value::Object(body))
}

/// `local`: this device's ID of the Space, when it has joined it.
pub(crate) fn update(cx: &Ctx, p: &Value, local: Option<&str>) -> Result<Value, String> {
    let space = space_id(p)?;
    let body = update_body(p)?;
    let setup = crate::space_setup::has_setup(&body);
    let res = (cx.relay)("PATCH", &format!("/v1/spaces/{space}"), Some(&body)).map_err(|err| {
        let old_relay = crate::space_channels::is_missing_route(&err) || err.trim() == SETTINGS_ONLY;
        if setup && (old_relay || err.starts_with(crate::space_setup::NO_SPACE_FIELD)) {
            crate::space_setup::UPDATE_RELAY_SETUP.to_owned()
        } else if old_relay {
            UPDATE_RELAY_EDIT.to_owned()
        } else {
            err
        }
    })?;
    if let (Some(sent), Some(local)) = (body["name"].as_str(), local) {
        // The relay's answer is the stored name; this device's Space row follows it.
        let name = res["space"]["name"].as_str().unwrap_or(sent);
        let _ = cx.store.team("space-local-rename", &json!({"spaceId": local, "name": name}));
    }
    if let Some(repos_list) = body.get("repos").and_then(Value::as_array) {
        // Also write the repo list into the generated block of docs/SETUP.md (leave the rest untouched).
        if let Ok(detail) = (cx.relay)("GET", &format!("/v1/spaces/{space}"), None) {
            if let Some(setup_file) = detail["files"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|f| f["relPath"].as_str() == Some("docs/SETUP.md"))
            {
                let existing = setup_file["content"].as_str().unwrap_or("");
                let next = crate::space_setup::update_setup_md_repos(existing, repos_list);
                if next != existing {
                    let device = cx.store.team("space-device-info", &json!({})).unwrap_or_default();
                    let by = device["deviceName"].as_str().unwrap_or("Century");
                    let _ = (cx.relay)(
                        "PUT",
                        &format!("/v1/spaces/{space}/files"),
                        Some(&json!({"relPath": "docs/SETUP.md", "content": next, "updatedBy": by})),
                    );
                }
            }
        }
    }
    Ok(res)
}

/// Local cleanup shared by Leave and Delete; `tell_relay` also takes this device's agents
/// out of the channel rooms first. Relay errors never stop the local cleanup.
fn forget(cx: &Ctx, space: &str, tell_relay: bool) -> Result<Value, String> {
    let out = cx.store.team("space-forget", &json!({"spaceId": space}))?;
    let mut relay_left = 0;
    if tell_relay {
        let device = cx.store.team("space-device-info", &json!({}))?;
        let device_id = device["deviceId"].as_str().unwrap_or_default();
        let mut reachable = true;
        for row in out["left"].as_array().into_iter().flatten() {
            let (Some(channel), Some(session)) = (row["channelId"].as_str(), row["sessionId"].as_str()) else {
                continue;
            };
            let path = format!("/v1/spaces/{space}/channels/{channel}/members/{session}");
            match (cx.relay)("DELETE", &path, Some(&json!({"deviceId": device_id}))) {
                Ok(_) => relay_left += 1,
                // Unreachable, old or the Space is gone: one try is enough, the rest would fail too.
                Err(_) => {
                    reachable = false;
                    break;
                }
            }
        }
        // Blind user 2 (#6): the Space row is gone here, so this device's info for it has no
        // folder and no agents. One last heartbeat with that replaces its old one on the relay:
        // the other devices stop showing its agents "at the table" on their next sync tick,
        // without waiting for the 90 s online window. The sync engine heartbeats only Spaces set
        // up here, so nothing brings the agents back. Works on relays before and after W3.
        if reachable && !out["workspaceId"].is_null() {
            let mut info = cx.store.team("space-device-info", &json!({"spaceId": space}))?;
            // Blind user 3 #1: a current relay drops this device's row at once (no "2 online"
            // left behind); an older relay ignores the flag and keeps the empty heartbeat,
            // which the other devices read as "left" (space_members::departed).
            info["left"] = json!(true);
            let _ = (cx.relay)("POST", &format!("/v1/spaces/{space}/presence"), Some(&info));
        }
    }
    Ok(json!({
        "workspaceId": out["workspaceId"],
        "localWsPath": out["localWsPath"],
        "closedCards": out["closed"],
        "relayLeft": relay_left,
    }))
}

#[cfg(test)]
pub(crate) fn leave(cx: &Ctx, p: &Value) -> Result<Value, String> {
    leave_with(cx, p, &|_| {})
}

/// Blind user 3 #1: one plain note in this device's #general, "PC left the Space.", so the
/// others see why its agents went (notes wake no agent). Returns the #general card.
fn leave_note(cx: &Ctx, space: &str) -> Option<String> {
    let local = cx.store.team("space-local-get", &json!({"spaceId": space})).ok()?;
    local["local"].as_object()?;
    let general = local["channels"].as_array()?.iter().find_map(|ch| {
        let task = ch["localTaskId"].as_str()?;
        let card = cx.store.apply("task.get", json!({"taskId": task})).ok()?;
        card["title"].as_str()?.starts_with("#general ").then(|| task.to_owned())
    })?;
    let device = cx.store.team("space-device-info", &json!({})).ok()?;
    let name = device["deviceName"].as_str().filter(|n| !n.trim().is_empty()).unwrap_or("A device");
    cx.store
        .apply("message.post", json!({"taskId": general, "kind": "note", "body": format!("{name} left the Space."), "route": false}))
        .ok()?;
    Some(general)
}

/// Leave; `flush(task)` sends that card's waiting posts to its room right away.
pub(crate) fn leave_with(cx: &Ctx, p: &Value, flush: &dyn Fn(&str)) -> Result<Value, String> {
    let space = space_id(p)?;
    if let Some(general) = leave_note(cx, space) {
        flush(&general);
    }
    let local = forget(cx, space, true)?;
    Ok(json!({
        "left": true,
        "spaceId": space,
        "workspaceId": local["workspaceId"],
        "localWsPath": local["localWsPath"],
        "closedCards": local["closedCards"],
    }))
}

pub(crate) fn delete(cx: &Ctx, p: &Value) -> Result<Value, String> {
    let space = space_id(p)?;
    let confirm = p["confirm"].as_str().map(str::trim).unwrap_or_default();
    if confirm.is_empty() {
        return Err("Type the Space name to confirm.".into());
    }
    let mut res = match (cx.relay)("DELETE", &format!("/v1/spaces/{space}"), Some(&json!({"confirm": confirm}))) {
        Ok(res) => res,
        Err(err) if crate::space_channels::is_missing_route(&err) => return Err(UPDATE_RELAY_DELETE.into()),
        // Deleted from another device already: only this device's copy is left to remove.
        Err(err) if err.trim() == SPACE_NOT_FOUND => json!({"ok": true, "id": space, "alreadyDeleted": true}),
        Err(err) => return Err(err),
    };
    let local = forget(cx, space, false)?;
    if let Some(map) = res.as_object_mut() {
        map.insert("deleted".into(), json!(true));
        map.insert("spaceId".into(), json!(space));
        map.insert("workspaceId".into(), local["workspaceId"].clone());
        map.insert("localWsPath".into(), local["localWsPath"].clone());
        map.insert("closedCards".into(), local["closedCards"].clone());
    }
    Ok(res)
}

#[cfg(test)]
mod tests;
