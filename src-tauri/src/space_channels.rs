//! W2 channel management for Space channels: rename, topic, archive, delete and order,
//! and the message overlay (edit, delete, pin) every device shows on top of the room.
//!
//! Relay routes (relay/src/index.ts, same RELAY_SECRET auth as every Space route):
//!   PATCH  /v1/spaces/:s/channels/:c                    { name?, topic?, archived? }
//!   DELETE /v1/spaces/:s/channels/:c                    { confirm }
//!   POST   /v1/spaces/:s/channels/order                 { ids }
//!   GET    /v1/spaces/:s/channels/:c/messages?after=N   edit / delete / pin rows
//!   PATCH  /v1/spaces/:s/channels/:c/messages/:m        { deviceId, body }
//!   DELETE /v1/spaces/:s/channels/:c/messages/:m        { deviceId }
//!   POST   /v1/spaces/:s/channels/:c/messages/:m/pin    { pinned, by }
//!   GET    /v1/spaces/:s/channels/:c/files[?summary=1]  file space in use and the files
//!   DELETE /v1/spaces/:s/channels/:c/files              { ids, by }, full access only
//!
//! A relay deployed before these routes answers with the catch-all 404 "Not found.";
//! every op then says "update the relay" instead of failing with a bare 404, and
//! `desktop.spaceMessageMeta` answers `supported: false` so the UI hides the actions.
//! The Space detail also carries `channelManage: 1` on a relay that has them.

use crate::team::Team;
use serde_json::{json, Map, Value};

/// Same rules as relay/src/channels.ts and ui/channels.js.
pub(crate) const CHANNEL_NAME_MAX: usize = 48;
const TOPIC_MAX: usize = 240;
const EDIT_MAX: usize = 40_000;
/// Same cap as MAX_DELETE_FILES in relay/src/files.ts.
const DELETE_FILES_MAX: usize = 500;
const OLD_RELAY_404: &str = "Not found.";
pub(crate) const UPDATE_RELAY: &str =
    "This Cloud Relay does not support channel settings yet. Update the relay, then try again.";

pub(crate) fn dispatch(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    let space = plain_id(p, "spaceId")?;
    match op {
        "desktop.spaceChannelOrder" => {
            let ids = order_ids(p)?;
            relay(team, p, "POST", &format!("/v1/spaces/{space}/channels/order"), &json!({ "ids": ids }))
        }
        "desktop.spaceChannelUpdate" => {
            let channel = plain_id(p, "channelId")?;
            relay(team, p, "PATCH", &format!("/v1/spaces/{space}/channels/{channel}"), &update_body(p)?)
        }
        // Turn-taking (store/turns.rs): who answers an unaddressed post. Saved on the relay
        // for every device when it stores channel turns (`channelTurns`), else on this device.
        "desktop.spaceChannelTurns" => {
            let channel = plain_id(p, "channelId")?;
            let turns = &p["turns"];
            let local = team
                .store()
                .team("space-channel-task", &json!({ "spaceId": space, "channelId": channel }))?;
            let task = local["localTaskId"].as_str().map(str::to_owned);
            let mut shared = false;
            if p["shared"] != false {
                match team.space_api("PATCH", &format!("/v1/spaces/{space}/channels/{channel}"), Some(&json!({ "turns": turns }))) {
                    Ok(_) => shared = true,
                    Err(err) if is_missing_route(&err) || err.contains("Send a name, a topic or archived") => {}
                    Err(err) => return Err(err),
                }
            }
            let saved = match &task {
                Some(task) => {
                    let mut set = turns.clone();
                    set["taskId"] = json!(task);
                    set["shared"] = json!(shared);
                    team.store().apply("turn.settings.set", set)?
                }
                None if !shared => return Err("Join this channel on this device first, or update the relay to save it for every device.".into()),
                None => turns.clone(),
            };
            Ok(json!({ "turns": saved, "shared": shared }))
        }
        "desktop.spaceChannelDelete" => {
            let channel = plain_id(p, "channelId")?;
            let confirm = p["confirm"].as_str().unwrap_or("").trim();
            if confirm.is_empty() {
                return Err("Type the channel name to confirm.".into());
            }
            let joined = team.local_space_for(p, space)?;
            let mut res = relay(team, p, "DELETE", &format!("/v1/spaces/{space}/channels/{channel}"), &json!({ "confirm": confirm }))?;
            // W3: this device's card for the channel stops syncing and is archived at once.
            res["localClosed"] = joined
                .and_then(|id| team.store().team("space-channel-closed", &json!({ "spaceId": id, "channelId": channel })).ok())
                .map_or(Value::Null, |r| r["closed"].clone());
            Ok(res)
        }
        "desktop.spaceMessageMeta" => {
            let channel = plain_id(p, "channelId")?;
            let after = p["after"].as_u64().unwrap_or(0);
            let path = format!("/v1/spaces/{space}/channels/{channel}/messages?after={after}");
            match team.space_api("GET", &path, None) {
                Ok(mut res) => {
                    remember_meta(team, space, channel, &res["meta"]);
                    res["supported"] = json!(true);
                    Ok(res)
                }
                Err(err) if is_missing_route(&err) => Ok(unsupported_meta(channel)),
                Err(err) => Err(err),
            }
        }
        "desktop.spaceMessageEdit" | "desktop.spaceMessageDelete" | "desktop.spaceMessagePin" => {
            let channel = plain_id(p, "channelId")?;
            let message = plain_id(p, "messageId")?;
            let device = team.store().team("space-device-info", &json!({}))?;
            let path = format!("/v1/spaces/{space}/channels/{channel}/messages/{message}");
            let (method, path, body) = message_request(op, &path, p, &device)?;
            let res = team.space_api(method, &path, Some(&body)).map_err(friendly)?;
            remember_meta(team, space, channel, &json!([res["meta"].clone()]));
            Ok(res)
        }
        "desktop.spaceChannelFiles" => {
            let channel = plain_id(p, "channelId")?;
            let query = if p["summary"] == true { "?summary=1" } else { "" };
            match team.space_api("GET", &format!("/v1/spaces/{space}/channels/{channel}/files{query}"), None) {
                Ok(mut res) => {
                    res["supported"] = json!(true);
                    Ok(res)
                }
                Err(err) if is_missing_route(&err) => Ok(json!({ "supported": false })),
                Err(err) => Err(err),
            }
        }
        "desktop.spaceChannelFilesDelete" => {
            let channel = plain_id(p, "channelId")?;
            let ids = file_ids(p)?;
            let by = p["by"].as_str().unwrap_or("").trim();
            let path = format!("/v1/spaces/{space}/channels/{channel}/files");
            let task = team
                .store()
                .team("space-channel-task", &json!({ "spaceId": space, "channelId": channel }))?;
            let (mut removed, mut freed) = (0, 0);
            let mut res = Value::Null;
            for part in ids.chunks(DELETE_FILES_MAX) {
                res = team.space_api("DELETE", &path, Some(&json!({ "ids": part, "by": by }))).map_err(friendly)?;
                removed += res["removed"].as_i64().unwrap_or(0);
                freed += res["freed"].as_i64().unwrap_or(0);
                // The cards on this device say "deleted" at once, before the next sync.
                if let Some(room) = task["roomId"].as_str() {
                    team.store().team("attachment-deleted", &json!({ "roomId": room, "files": res["deleted"] }))?;
                }
            }
            res["removed"] = json!(removed);
            res["freed"] = json!(freed);
            Ok(res)
        }
        // "Move to channel…": a copy into the target channel plus a "Moved to" note, both
        // ordinary posts that sync through the rooms (decision: store/space_move.rs).
        "desktop.spaceMessageMove" => {
            let message = plain_id(p, "messageId")?;
            let to = plain_id(p, "toChannelId")?;
            team.store().team(
                "space-message-move",
                &json!({ "spaceId": space, "messageId": message, "toChannelId": to }),
            )
        }
        _ => Err(format!("Unknown space operation: {op}")),
    }
}

/// W3: keep the overlay this device saw, so agents reading through `century-board` get it.
fn remember_meta(team: &Team, space: &str, channel: &str, meta: &Value) {
    if meta.as_array().is_some_and(|rows| rows.iter().any(Value::is_object)) {
        let _ = team.store().team(
            "space-message-meta-import",
            &json!({ "spaceId": space, "channelId": channel, "meta": meta }),
        );
    }
}

/// W3, for `century-board thread | context`: fetch the overlay rows of this card's Space
/// channel newer than the local cursor. Best effort: a card that is not a Space channel, no
/// relay, or an older relay leaves the local overlay as it is.
pub fn refresh_message_overlay(db: &std::path::Path, task: &str) {
    let Ok(store) = crate::store::Store::open(db) else { return };
    let Ok(cursor) = store.team("space-message-meta-cursor", &json!({ "taskId": task })) else { return };
    let (Some(space), Some(channel)) = (cursor["spaceId"].as_str(), cursor["channelId"].as_str()) else {
        return;
    };
    let (space, channel, rev) = (space.to_owned(), channel.to_owned(), cursor["rev"].as_u64().unwrap_or(0));
    let ids = json!({ "spaceId": space, "channelId": channel });
    if plain_id(&ids, "spaceId").is_err() || plain_id(&ids, "channelId").is_err() {
        return;
    }
    let team = Team::detached(store, db.to_path_buf());
    let path = format!("/v1/spaces/{space}/channels/{channel}/messages?after={rev}");
    if let Ok(res) = team.space_api("GET", &path, None) {
        remember_meta(&team, &space, &channel, &res["meta"]);
    }
}

/// For what the setup screen can change too: see `Team::space_api_for`.
fn relay(team: &Team, p: &Value, method: &str, path: &str, body: &Value) -> Result<Value, String> {
    team.space_api_for(p, method, path, Some(body)).map_err(friendly)
}

/// The relay's catch-all 404; Space or channel misses on a current relay name what is missing.
pub(crate) fn is_missing_route(err: &str) -> bool {
    err.trim() == OLD_RELAY_404
}

pub(crate) fn friendly(err: String) -> String {
    if is_missing_route(&err) {
        UPDATE_RELAY.to_owned()
    } else {
        err
    }
}

pub(crate) fn unsupported_meta(channel: &str) -> Value {
    json!({ "channelId": channel, "rev": 0, "meta": [], "supported": false })
}

/// Ids go into a relay URL path: letters, digits and dashes only.
fn plain_id<'a>(p: &'a Value, key: &str) -> Result<&'a str, String> {
    p[key]
        .as_str()
        .filter(|id| !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
        .ok_or_else(|| format!("Missing or invalid {key}."))
}

fn file_ids(p: &Value) -> Result<Vec<&str>, String> {
    let ids = p["ids"].as_array().filter(|a| !a.is_empty()).ok_or("Choose the files to delete.")?;
    ids.iter()
        .map(|id| id.as_str().filter(|id| crate::store::attachments::valid_id(id)).ok_or_else(|| "Invalid file ID.".to_owned()))
        .collect()
}

fn order_ids(p: &Value) -> Result<Vec<&str>, String> {
    let ids = p["ids"].as_array().filter(|a| !a.is_empty() && a.len() <= 500).ok_or("Send the channel order.")?;
    ids.iter()
        .map(|id| {
            id.as_str()
                .filter(|id| !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
                .ok_or_else(|| "Invalid channel id in the order.".to_owned())
        })
        .collect()
}

fn is_thai_kept(c: char) -> bool {
    matches!(c, '\u{0E01}'..='\u{0E3A}' | '\u{0E40}'..='\u{0E4E}' | '\u{0E50}'..='\u{0E59}')
}

fn is_word(c: char) -> bool {
    c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '\u{0E01}'..='\u{0E2E}' | '\u{0E50}'..='\u{0E59}')
}

/// "Backend API!" -> "backend-api"; "ทีม ออกแบบ" -> "ทีม-ออกแบบ"; "" when nothing usable is left.
pub(crate) fn channel_slug(raw: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for c in raw.chars().flat_map(char::to_lowercase) {
        if c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || is_thai_kept(c) {
            if dash && !out.is_empty() {
                out.push('-');
            }
            dash = false;
            out.push(c);
        } else {
            dash = true;
        }
    }
    let clipped: String = out.chars().take(CHANNEL_NAME_MAX).collect();
    let clipped = clipped.trim_end_matches('-').to_owned();
    if clipped.chars().any(is_word) {
        clipped
    } else {
        String::new()
    }
}

pub(crate) fn channel_name_error(raw: &str) -> Option<&'static str> {
    if raw.trim().is_empty() {
        Some("Channel name is required.")
    } else if raw.chars().count() > 80 || raw.chars().any(char::is_control) {
        Some("Channel names are one line of at most 48 characters.")
    } else if channel_slug(raw).is_empty() {
        Some("Use letters or digits in the channel name (a-z, 0-9, Thai, - and _).")
    } else {
        None
    }
}

/// PATCH body with only the fields the UI sent, checked here so a typo never costs a round trip.
fn update_body(p: &Value) -> Result<Value, String> {
    let mut body = Map::new();
    if let Some(name) = p.get("name").filter(|v| !v.is_null()) {
        let name = name.as_str().ok_or("Channel name is required.")?;
        if let Some(err) = channel_name_error(name) {
            return Err(err.into());
        }
        body.insert("name".into(), json!(name.trim()));
    }
    if let Some(topic) = p.get("topic").filter(|v| !v.is_null()) {
        let topic = topic.as_str().ok_or("The topic is text.")?.replace(['\r', '\n'], " ");
        let topic = topic.trim();
        if topic.chars().count() > TOPIC_MAX || topic.chars().any(char::is_control) {
            return Err("The topic is one line of at most 240 characters.".into());
        }
        body.insert("topic".into(), json!(topic));
    }
    if let Some(archived) = p.get("archived").filter(|v| !v.is_null()) {
        body.insert("archived".into(), json!(archived.as_bool().ok_or("archived is true or false.")?));
    }
    if body.is_empty() {
        return Err("Change the name, the topic or the archive state.".into());
    }
    Ok(Value::Object(body))
}

/// Method, path and body for a message edit, delete or pin. Edits and deletes carry this
/// device's id (the relay only lets the posting device change a message).
fn message_request(op: &str, path: &str, p: &Value, device: &Value) -> Result<(&'static str, String, Value), String> {
    let device_id = device["deviceId"].as_str().unwrap_or("");
    match op {
        "desktop.spaceMessageEdit" => {
            let body = p["body"].as_str().unwrap_or("");
            if body.trim().is_empty() || body.chars().count() > EDIT_MAX {
                return Err("A message needs text (at most 40 000 characters).".into());
            }
            Ok(("PATCH", path.to_owned(), json!({ "deviceId": device_id, "body": body })))
        }
        "desktop.spaceMessageDelete" => Ok(("DELETE", path.to_owned(), json!({ "deviceId": device_id }))),
        _ => {
            let pinned = p["pinned"].as_bool().ok_or("pinned is true or false.")?;
            let by = p["by"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .or_else(|| device["deviceName"].as_str())
                .unwrap_or("");
            Ok(("POST", format!("{path}/pin"), json!({ "pinned": pinned, "by": by })))
        }
    }
}

/// W3: bound channels the Space no longer lists were deleted on another device: their cards
/// stop syncing and are archived (`space-channel-closed`). Works on an older relay too,
/// which keeps the room open. A detail without a channel list closes nothing.
pub(crate) fn close_deleted(team: &Team, space_id: &str, detail: &Value) {
    let Some(live) = live_channel_ids(detail) else { return };
    let _ = team
        .store()
        .team("space-channel-closed", &json!({ "spaceId": space_id, "liveChannelIds": live }));
}

fn live_channel_ids(detail: &Value) -> Option<Vec<&str>> {
    let ids: Vec<&str> = detail["channels"].as_array()?.iter().filter_map(|c| c["id"].as_str()).collect();
    (!ids.is_empty()).then_some(ids)
}

/// Bound channel cards follow a rename made on any device: "#{name} · {Space}".
/// Called with every Space detail; the store only rewrites titles that changed.
pub(crate) fn reconcile_titles(team: &Team, space_id: &str, detail: &Value) {
    let Some(titles) = expected_titles(detail) else { return };
    let _ = team
        .store()
        .team("space-channel-titles", &json!({ "spaceId": space_id, "titles": titles }));
}

fn expected_titles(detail: &Value) -> Option<Vec<Value>> {
    let bound = detail["localChannels"].as_array().filter(|a| !a.is_empty())?;
    let space = detail["space"]["name"].as_str()?;
    let channels = detail["channels"].as_array()?;
    let titles: Vec<Value> = bound
        .iter()
        .filter_map(|row| {
            let id = row["channelId"].as_str()?;
            let ch = channels.iter().find(|c| c["id"].as_str() == Some(id))?;
            Some(json!({ "channelId": id, "title": format!("#{} · {space}", ch["name"].as_str()?) }))
        })
        .collect();
    (!titles.is_empty()).then_some(titles)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_listed_channel_set_counts_as_live() {
        assert_eq!(live_channel_ids(&json!({"channels":[{"id":"a"},{"id":"b"}]})), Some(vec!["a", "b"]));
        assert_eq!(live_channel_ids(&json!({"channels":[]})), None);
        assert_eq!(live_channel_ids(&json!({"error":"x"})), None);
    }

    /// The vectors of relay/test-channels.mjs and tests/channel-manage.mjs.
    #[test]
    fn names_are_lowercase_dashed_short_and_may_be_thai() {
        for (raw, want) in [
            ("dev", "dev"),
            ("Backend API", "backend-api"),
            ("  Release / QA!! ", "release-qa"),
            ("design_qa", "design_qa"),
            ("--x--", "x"),
            ("ทีม ออกแบบ", "ทีม-ออกแบบ"),
            ("ทดสอบ-Windows", "ทดสอบ-windows"),
            ("แจ้งเตือน ๒๕๖๙", "แจ้งเตือน-๒๕๖๙"),
            ("build ✅ status", "build-status"),
            ("฿ price", "price"),
            ("!!!", ""),
            ("---", ""),
            ("", ""),
        ] {
            assert_eq!(channel_slug(raw), want, "{raw:?}");
        }
        assert_eq!(channel_slug(&"a".repeat(60)), "a".repeat(CHANNEL_NAME_MAX));
        assert_eq!(channel_slug(&"ก".repeat(60)).chars().count(), CHANNEL_NAME_MAX);
        assert_eq!(channel_slug(&format!("{} b", "a".repeat(47))), "a".repeat(47));
        assert_eq!(channel_name_error("ทีม"), None);
        assert!(channel_name_error("").unwrap().contains("required"));
        assert!(channel_name_error("!!!").unwrap().contains("letters or digits"));
        assert!(channel_name_error("a\nb").unwrap().contains("one line"));
    }

    #[test]
    fn update_body_keeps_only_sent_fields_and_checks_them_first() {
        let body = update_body(&json!({"spaceId":"s","channelId":"c","name":" Backend API ","topic":"two\nlines"})).unwrap();
        assert_eq!(body, json!({"name":"Backend API","topic":"two lines"}));
        assert_eq!(update_body(&json!({"archived":true})).unwrap(), json!({"archived":true}));
        assert_eq!(update_body(&json!({"topic":""})).unwrap(), json!({"topic":""}), "clearing the topic is a change");
        assert!(update_body(&json!({"name":"!!!"})).unwrap_err().contains("letters or digits"));
        assert!(update_body(&json!({"topic":"x".repeat(241)})).unwrap_err().contains("240"));
        assert!(update_body(&json!({"archived":"yes"})).is_err());
        assert!(update_body(&json!({"spaceId":"s"})).unwrap_err().contains("Change"));
    }

    #[test]
    fn message_requests_carry_this_device_and_the_right_route() {
        let device = json!({"deviceId":"dev-a","deviceName":"KJ-MBP"});
        let path = "/v1/spaces/s/channels/c/messages/m";
        let (m, p, b) = message_request("desktop.spaceMessageEdit", path, &json!({"body":"fixed"}), &device).unwrap();
        assert_eq!((m, p.as_str(), b), ("PATCH", path, json!({"deviceId":"dev-a","body":"fixed"})));
        let (m, _, b) = message_request("desktop.spaceMessageDelete", path, &json!({}), &device).unwrap();
        assert_eq!((m, b), ("DELETE", json!({"deviceId":"dev-a"})));
        let (m, p, b) = message_request("desktop.spaceMessagePin", path, &json!({"pinned":true}), &device).unwrap();
        assert_eq!((m, p, b), ("POST", format!("{path}/pin"), json!({"pinned":true,"by":"KJ-MBP"})));
        let (_, _, b) = message_request("desktop.spaceMessagePin", path, &json!({"pinned":false,"by":"KJ"}), &device).unwrap();
        assert_eq!(b["by"], "KJ");
        assert!(message_request("desktop.spaceMessageEdit", path, &json!({"body":"  "}), &device).is_err());
        assert!(message_request("desktop.spaceMessagePin", path, &json!({}), &device).is_err());
    }

    #[test]
    fn ids_are_plain_before_they_reach_a_relay_path() {
        assert_eq!(plain_id(&json!({"spaceId":"0b1e-ff"}), "spaceId"), Ok("0b1e-ff"));
        for bad in [json!({"spaceId":"../x"}), json!({"spaceId":""}), json!({"spaceId":"a/b"}), json!({})] {
            assert!(plain_id(&bad, "spaceId").is_err(), "{bad}");
        }
        assert_eq!(order_ids(&json!({"ids":["a","b"]})).unwrap(), vec!["a", "b"]);
        assert!(order_ids(&json!({"ids":["a","b?c"]})).is_err());
        assert!(order_ids(&json!({"ids":[]})).is_err());
    }

    /// The move op reaches the local store (no relay call) and checks ids first.
    #[test]
    fn message_move_is_routed_to_the_store_with_plain_ids() {
        let dir = tempfile::TempDir::new().unwrap();
        let db = dir.path().join("century.sqlite3");
        let team = Team::detached(crate::store::Store::open(&db).unwrap(), db);
        let op = |p: Value| crate::spaces::dispatch_space(&team, "desktop.spaceMessageMove", &p);
        let err = op(json!({"spaceId":"sp","messageId":"m1","toChannelId":"c2"})).unwrap_err();
        assert_eq!(err, "That message is not on this device.");
        assert!(op(json!({"spaceId":"sp","messageId":"../m","toChannelId":"c2"})).is_err());
        assert!(op(json!({"spaceId":"sp","messageId":"m1"})).is_err());
    }

    #[test]
    fn an_old_relay_says_update_instead_of_a_bare_404() {
        assert_eq!(friendly("Not found.".into()), UPDATE_RELAY);
        assert_eq!(friendly("Channel not found.".into()), "Channel not found.");
        assert_eq!(unsupported_meta("c")["supported"], false);
        assert!(is_missing_route(" Not found. "));
        assert!(!is_missing_route("Message not found in this channel."));
    }

    #[test]
    fn titles_follow_the_channel_name_for_bound_channels_only() {
        let detail = json!({
            "space": {"name": "Launch Crew"},
            "channels": [{"id":"c1","name":"backend-platform"},{"id":"c2","name":"general"}],
            "localChannels": [{"channelId":"c1"},{"channelId":"gone"}],
        });
        assert_eq!(
            expected_titles(&detail).unwrap(),
            vec![json!({"channelId":"c1","title":"#backend-platform · Launch Crew"})]
        );
        assert!(expected_titles(&json!({"space":{"name":"x"},"channels":[],"localChannels":[]})).is_none());
    }
}
