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
const OLD_RELAY_404: &str = "Not found.";
pub(crate) const UPDATE_RELAY: &str =
    "This Cloud Relay does not support channel settings yet. Update the relay, then try again.";

pub(crate) fn dispatch(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    let space = plain_id(p, "spaceId")?;
    match op {
        "desktop.spaceChannelOrder" => {
            let ids = order_ids(p)?;
            relay(team, "POST", &format!("/v1/spaces/{space}/channels/order"), &json!({ "ids": ids }))
        }
        "desktop.spaceChannelUpdate" => {
            let channel = plain_id(p, "channelId")?;
            relay(team, "PATCH", &format!("/v1/spaces/{space}/channels/{channel}"), &update_body(p)?)
        }
        "desktop.spaceChannelDelete" => {
            let channel = plain_id(p, "channelId")?;
            let confirm = p["confirm"].as_str().unwrap_or("").trim();
            if confirm.is_empty() {
                return Err("Type the channel name to confirm.".into());
            }
            relay(team, "DELETE", &format!("/v1/spaces/{space}/channels/{channel}"), &json!({ "confirm": confirm }))
        }
        "desktop.spaceMessageMeta" => {
            let channel = plain_id(p, "channelId")?;
            let after = p["after"].as_u64().unwrap_or(0);
            let path = format!("/v1/spaces/{space}/channels/{channel}/messages?after={after}");
            match team.relay_api("GET", &path, None) {
                Ok(mut res) => {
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
            relay(team, method, &path, &body)
        }
        _ => Err(format!("Unknown space operation: {op}")),
    }
}

fn relay(team: &Team, method: &str, path: &str, body: &Value) -> Result<Value, String> {
    team.relay_api(method, path, Some(body)).map_err(friendly)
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
