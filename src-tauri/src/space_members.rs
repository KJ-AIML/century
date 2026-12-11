//! `desktop.spaceChannelMembers`: devices and agents for the Members drawer.
//!
//! The relay serves `GET /v1/spaces/:spaceId/channels/:channelId/members`
//! (see docs/team/2026-12-09-thor-members-api.md). A relay deployed before
//! that endpoint answers the route with a bare 404 "Not found."; then the list
//! is rebuilt from what this device already has: the Space detail (device
//! heartbeats) and the channel roster mirrored into the local board.
//! Every answer carries `source` ("relay" or "fallback") so the UI can say
//! "Update the relay to see members" without dropping the list.

use crate::team::Team;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::time::{SystemTime, UNIX_EPOCH};

/// Same window as the relay's Space presence.
pub(crate) const ONLINE_WINDOW_MS: i64 = 90_000;

/// The relay's catch-all answer for an unknown route. Space/channel misses on a
/// current relay say "Space not found." / "Channel not found." instead.
const OLD_RELAY_404: &str = "Not found.";

pub(crate) fn channel_members(
    team: &Team,
    space_id: &str,
    channel_id: &str,
) -> Result<Value, String> {
    if !is_plain_id(space_id) || !is_plain_id(channel_id) {
        return Err("Missing or invalid Space or channel id.".into());
    }
    let device = team
        .store()
        .team("space-device-info", &json!({"spaceId": space_id}))?;
    let this_device = device["deviceId"].as_str().unwrap_or_default().to_owned();
    let path = format!("/v1/spaces/{space_id}/channels/{channel_id}/members");
    match team.relay_api("GET", &path, None) {
        Ok(remote) => Ok(finish_relay(remote, &this_device)),
        Err(err) if is_missing_route(&err) => {
            let detail = team.relay_api("GET", &format!("/v1/spaces/{space_id}"), None)?;
            let roster = team.store().team(
                "space-channel-roster",
                &json!({"spaceId": space_id, "channelId": channel_id}),
            )?;
            fallback_members(&detail, &roster, &device, channel_id, now_ms())
        }
        Err(err) => Err(err),
    }
}

/// Ids go into a relay URL path, so only letters, digits and dashes pass.
fn is_plain_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

pub(crate) fn is_missing_route(err: &str) -> bool {
    err.trim() == OLD_RELAY_404
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Century has ten session states; the drawer shows four.
pub(crate) fn normalize_status(raw: &str) -> &'static str {
    match raw.trim().to_ascii_lowercase().as_str() {
        "working" | "running" => "running",
        "ready" | "review" | "connected" | "idle" => "idle",
        "waiting" => "waiting",
        _ => "unknown",
    }
}

fn text(v: &Value, max: usize) -> String {
    v.as_str()
        .unwrap_or_default()
        .trim()
        .chars()
        .take(max)
        .collect()
}

fn agent(
    id: &str,
    name: &str,
    provider: &str,
    status: &str,
    in_channel: bool,
    last_seen: i64,
) -> Value {
    json!({
        "id": id,
        "name": name,
        "provider": provider,
        "status": normalize_status(status),
        "inChannel": in_channel,
        "lastSeen": last_seen,
    })
}

/// Blind user 3 #1: a device that left the Space on itself. A current relay drops its row
/// (`left: true` in the last presence); an older relay keeps the last heartbeat, which a
/// leaving device sends with no folder and no agents, so it would still count as online for
/// 90 s. A device set up in a Space always heartbeats its folder, so "online, no folder, no
/// agents" can only be that last heartbeat.
pub(crate) fn departed(device: &Value) -> bool {
    if device["left"].as_bool() == Some(true) {
        return true;
    }
    let path = device["wsPath"]
        .as_str()
        .or_else(|| device["workspace"]["path"].as_str())
        .unwrap_or_default();
    let no_agents = device["agents"].as_array().is_none_or(|a| a.is_empty());
    device["online"].as_bool() == Some(true) && path.trim().is_empty() && no_agents
}

/// Removes departed devices from a `devices` array (Space detail, members answer).
pub(crate) fn drop_departed(devices: &mut Value) {
    if let Some(list) = devices.as_array_mut() {
        list.retain(|d| !departed(d));
    }
}

/// The agent profile summary a device shares in its heartbeat (role, persona, instructions).
fn with_profile(mut row: Value, heartbeat: &Value) -> Value {
    for (key, limit) in [("role", 60), ("persona", 160), ("instructions", 1500)] {
        let value = text(&heartbeat[key], limit + 1);
        if !value.is_empty() {
            row[key] = json!(value);
        }
    }
    row
}

/// Marks exactly one device as this one and re-normalises statuses, so the UI
/// can trust the four values even from a relay that sends something new.
pub(crate) fn finish_relay(mut remote: Value, this_device: &str) -> Value {
    drop_departed(&mut remote["devices"]);
    let mut marked = false;
    for device in remote["devices"].as_array_mut().into_iter().flatten() {
        let mine = !marked && !this_device.is_empty() && device["deviceId"] == this_device;
        marked |= mine;
        device["isThisDevice"] = json!(mine);
        for a in device["agents"].as_array_mut().into_iter().flatten() {
            let status = normalize_status(a["status"].as_str().unwrap_or_default());
            a["status"] = json!(status);
        }
    }
    if !remote["devices"].is_array() {
        remote["devices"] = json!([]);
    }
    remote["source"] = json!("relay");
    remote
}

/// Rebuilds the drawer list from the Space detail and the local channel roster.
pub(crate) fn fallback_members(
    detail: &Value,
    roster: &Value,
    this: &Value,
    channel_id: &str,
    now: i64,
) -> Result<Value, String> {
    let channel = detail["channels"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|c| c["id"] == channel_id)
        .ok_or("Channel not found.")?;
    let this_id = text(&this["deviceId"], 64);
    let members: Vec<&Value> = roster["members"].as_array().into_iter().flatten().collect();
    let in_channel: HashSet<&str> = members.iter().filter_map(|m| m["id"].as_str()).collect();
    let cutoff = now - ONLINE_WINDOW_MS;

    let mut devices: Vec<Value> = Vec::new();
    let mut listed: HashSet<String> = HashSet::new();
    for d in detail["devices"].as_array().into_iter().flatten() {
        let device_id = text(&d["deviceId"], 64);
        if device_id.is_empty() {
            continue;
        }
        if departed(d) {
            continue;
        }
        let last_seen = d["lastSeen"].as_i64().unwrap_or(0);
        let path = text(&d["wsPath"], 240);
        let mut agents = Vec::new();
        for a in d["agents"].as_array().into_iter().flatten() {
            let name = text(&a["name"], 80);
            if name.is_empty() {
                continue;
            }
            let id = text(&a["id"], 64);
            if !id.is_empty() && !listed.insert(id.clone()) {
                continue;
            }
            let joined = !id.is_empty() && in_channel.contains(id.as_str());
            agents.push(with_profile(
                agent(
                    &id,
                    &name,
                    &text(&a["provider"], 40),
                    a["status"].as_str().unwrap_or_default(),
                    joined,
                    last_seen,
                ),
                a,
            ));
        }
        devices.push(json!({
            "deviceId": device_id,
            "deviceName": match text(&d["deviceName"], 80) { n if n.is_empty() => "Device".to_owned(), n => n },
            "platform": match text(&d["platform"], 24) { p if p.is_empty() => "unknown".to_owned(), p => p },
            "isThisDevice": false,
            "online": last_seen > cutoff,
            "lastSeen": last_seen,
            "workspace": { "onboarded": !path.is_empty(), "path": path },
            "agents": agents,
        }));
    }

    // Channel members the heartbeats do not carry: this device's own sessions,
    // and remote agents last seen in the room (grouped by their device name).
    for m in &members {
        let id = text(&m["id"], 64);
        if id.is_empty() || listed.contains(&id) {
            continue;
        }
        listed.insert(id.clone());
        let remote = m["remote"] == true;
        let last_seen = m["lastSeen"].as_i64().unwrap_or(0);
        let row = agent(
            &id,
            &text(&m["name"], 80),
            &text(&m["provider"], 40),
            m["status"].as_str().unwrap_or_default(),
            true,
            last_seen,
        );
        let (key, name, platform) = if remote {
            let name = text(&m["device"], 80);
            (format!("room:{name}"), name, text(&m["platform"], 24))
        } else {
            (
                this_id.clone(),
                text(&this["deviceName"], 80),
                text(&this["platform"], 24),
            )
        };
        let slot = devices.iter().position(|d| {
            d["deviceId"] == key.as_str()
                || (remote && !name.is_empty() && d["deviceName"] == name.as_str())
        });
        match slot {
            Some(i) => devices[i]["agents"].as_array_mut().unwrap().push(row),
            None => {
                let path = if remote {
                    String::new()
                } else {
                    text(&this["wsPath"], 240)
                };
                devices.push(json!({
                    "deviceId": key,
                    "deviceName": if name.is_empty() { "Device".to_owned() } else { name },
                    "platform": if platform.is_empty() { "unknown".to_owned() } else { platform },
                    "isThisDevice": false,
                    "online": false,
                    "lastSeen": if remote { last_seen } else { 0 },
                    "workspace": { "onboarded": !path.is_empty(), "path": path },
                    "agents": [row],
                }));
            }
        }
    }

    let mut out = json!({
        "channel": { "id": channel_id, "name": text(&channel["name"], 80) },
        "fetchedAt": now,
        "devices": devices,
    });
    out = finish_relay(out, &this_id);
    out["source"] = json!("fallback");
    out["channelRosterKnown"] = json!(roster["joined"] == true);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_mapping_matches_the_members_api_table() {
        for (raw, want) in [
            ("working", "running"),
            ("ready", "idle"),
            ("review", "idle"),
            ("connected", "idle"),
            ("waiting", "waiting"),
            ("starting", "unknown"),
            ("offline", "unknown"),
            ("stopped", "unknown"),
            ("failed", "unknown"),
            ("unknown", "unknown"),
            ("", "unknown"),
            ("brand-new-state", "unknown"),
            (" Working ", "running"),
        ] {
            assert_eq!(normalize_status(raw), want, "{raw}");
        }
    }

    #[test]
    fn ids_must_be_plain_before_they_reach_a_relay_path() {
        assert!(is_plain_id("6f1c2b8e-3a4d-4c5e-9f10-111111111111"));
        for bad in ["", "a/b", "a?x=1", "a#b", "..", "a%2F", &"a".repeat(65)] {
            assert!(!is_plain_id(bad), "{bad}");
        }
    }

    #[test]
    fn only_the_catch_all_404_counts_as_an_old_relay() {
        assert!(is_missing_route("Not found."));
        assert!(!is_missing_route("Channel not found."));
        assert!(!is_missing_route("Space not found."));
        assert!(!is_missing_route("Invalid relay access secret."));
        assert!(!is_missing_route("Century team host returned HTTP 502."));
    }

    #[test]
    fn relay_answer_marks_exactly_one_device_and_normalises_statuses() {
        let remote = json!({
            "channel": {"id": "c", "name": "general"},
            "fetchedAt": 1,
            "devices": [
                {"deviceId": "me", "agents": [{"id": "a", "status": "working"}]},
                {"deviceId": "me", "agents": []},
                {"deviceId": "other", "agents": [{"id": "b", "status": "sleeping"}]}
            ]
        });
        let out = finish_relay(remote, "me");
        assert_eq!(out["source"], "relay");
        let flags: Vec<_> = out["devices"]
            .as_array()
            .unwrap()
            .iter()
            .map(|d| d["isThisDevice"].clone())
            .collect();
        assert_eq!(flags, [json!(true), json!(false), json!(false)]);
        assert_eq!(out["devices"][0]["agents"][0]["status"], "running");
        assert_eq!(out["devices"][2]["agents"][0]["status"], "unknown");
        assert_eq!(finish_relay(json!({}), "me")["devices"], json!([]));
    }

    fn detail(now: i64) -> Value {
        json!({
            "channels": [{"id": "ch", "name": "general"}, {"id": "board", "name": "task-board"}],
            "devices": [
                {"deviceId": "mac", "deviceName": "KJ MacBook Air", "platform": "darwin",
                 "wsPath": "/Users/kj/ws/century-jang-ws", "lastSeen": now - 10_000,
                 "agents": [{"id": "thor", "name": "Thor", "provider": "Claude", "status": "working"},
                            {"id": "scout", "name": "Scout", "provider": "Codex", "status": "ready"}]},
                {"deviceId": "mini", "deviceName": "Studio Mini", "platform": "darwin",
                 "wsPath": "", "lastSeen": now - 120_000, "agents": []},
                {"deviceId": "win", "deviceName": "KJ-WIN", "platform": "win32",
                 "wsPath": "D:\\KJ\\workspaces\\century-jang-ws", "lastSeen": now - 30_000,
                 "agents": [{"name": "Loki", "provider": "Claude", "status": "stopped"}]}
            ]
        })
    }

    #[test]
    fn fallback_builds_the_list_from_space_detail_and_the_local_roster() {
        let now = 1_765_280_000_000;
        let this = json!({"deviceId": "mac", "deviceName": "KJ MacBook Air", "platform": "darwin",
                          "wsPath": "/Users/kj/ws/century-jang-ws"});
        let roster = json!({"joined": true, "members": [
            {"id": "thor", "name": "Thor", "provider": "Claude", "status": "working", "remote": false, "lastSeen": now},
            {"id": "jackal", "name": "Jackal", "provider": "Codex", "status": "waiting", "remote": false, "lastSeen": now},
            {"id": "molt", "name": "Molt", "provider": "Codex", "status": "waiting", "remote": true,
             "device": "KJ-WIN", "platform": "win32", "lastSeen": now - 50_000},
            {"id": "pi", "name": "Pi", "provider": "Pi", "status": "offline", "remote": true,
             "device": "Old Laptop", "platform": "linux", "lastSeen": now - 86_400_000}
        ]});
        let out = fallback_members(&detail(now), &roster, &this, "ch", now).unwrap();
        assert_eq!(out["source"], "fallback");
        assert_eq!(out["channelRosterKnown"], true);
        assert_eq!(out["channel"], json!({"id": "ch", "name": "general"}));
        assert_eq!(out["fetchedAt"], now);
        let devices = out["devices"].as_array().unwrap();
        let find = |id: &str| devices.iter().find(|d| d["deviceId"] == id).unwrap();

        let mac = find("mac");
        assert_eq!(mac["isThisDevice"], true);
        assert_eq!(mac["online"], true);
        assert_eq!(
            mac["workspace"],
            json!({"onboarded": true, "path": "/Users/kj/ws/century-jang-ws"})
        );
        let names: Vec<_> = mac["agents"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| {
                (
                    a["name"].clone(),
                    a["inChannel"].clone(),
                    a["status"].clone(),
                )
            })
            .collect();
        assert_eq!(
            names,
            [
                (json!("Thor"), json!(true), json!("running")),
                (json!("Scout"), json!(false), json!("idle")),
                (json!("Jackal"), json!(true), json!("waiting")),
            ]
        );

        let mini = find("mini");
        assert_eq!(mini["online"], false, "90 s window");
        assert_eq!(mini["workspace"]["onboarded"], false);

        let win = find("win");
        assert_eq!(win["online"], true);
        assert_eq!(
            win["workspace"]["path"],
            "D:\\KJ\\workspaces\\century-jang-ws"
        );
        let win_agents: Vec<_> = win["agents"]
            .as_array()
            .unwrap()
            .iter()
            .map(|a| a["name"].clone())
            .collect();
        assert_eq!(
            win_agents,
            [json!("Loki"), json!("Molt")],
            "room agents join their device by name"
        );
        assert_eq!(win["agents"][1]["inChannel"], true);

        let laptop = find("room:Old Laptop");
        assert_eq!(laptop["online"], false);
        assert_eq!(laptop["platform"], "linux");
        assert_eq!(laptop["lastSeen"], now - 86_400_000);
        assert_eq!(laptop["agents"][0]["status"], "unknown");
        assert_eq!(
            devices.iter().filter(|d| d["isThisDevice"] == true).count(),
            1
        );
    }

    #[test]
    fn fallback_without_a_local_channel_still_lists_devices() {
        let now = 1_000_000;
        let this = json!({"deviceId": "elsewhere", "deviceName": "New PC", "platform": "win32", "wsPath": ""});
        let roster = json!({"joined": false, "members": []});
        let out = fallback_members(&detail(now), &roster, &this, "ch", now).unwrap();
        assert_eq!(out["channelRosterKnown"], false);
        let devices = out["devices"].as_array().unwrap();
        assert_eq!(devices.len(), 3);
        assert!(devices.iter().all(|d| d["isThisDevice"] == false));
        assert!(devices
            .iter()
            .flat_map(|d| d["agents"].as_array().unwrap())
            .all(|a| a["inChannel"] == false));
        assert_eq!(
            fallback_members(&detail(now), &roster, &this, "missing", now).unwrap_err(),
            "Channel not found."
        );
    }

    #[test]
    fn a_device_that_left_is_gone_from_the_lists() {
        // Current relay: the row is gone or marked left. Older relay: the leaving device's last
        // heartbeat (online, no folder, no agents) is still there.
        let mut devices = json!([
            {"deviceId": "mac", "online": true, "wsPath": "/ws", "agents": [{"id": "a"}]},
            {"deviceId": "pc", "online": true, "wsPath": "", "agents": []},
            {"deviceId": "old", "online": false, "wsPath": "", "agents": []},
            {"deviceId": "gone", "online": true, "wsPath": "/ws", "agents": [], "left": true},
            {"deviceId": "set-up", "online": true, "wsPath": "/ws", "agents": []}
        ]);
        drop_departed(&mut devices);
        let ids: Vec<_> = devices.as_array().unwrap().iter().map(|d| d["deviceId"].clone()).collect();
        assert_eq!(ids, [json!("mac"), json!("old"), json!("set-up")]);
        // The members answer uses `workspace.path`.
        let out = finish_relay(
            json!({"devices": [
                {"deviceId": "pc", "online": true, "workspace": {"onboarded": false, "path": ""}, "agents": []},
                {"deviceId": "me", "online": true, "workspace": {"onboarded": true, "path": "/ws"}, "agents": []}
            ]}),
            "me",
        );
        assert_eq!(out["devices"].as_array().unwrap().len(), 1);
        // The fallback rebuilds from the Space detail and skips it too.
        let now = 1_000_000;
        let detail = json!({"channels": [{"id": "ch", "name": "general"}], "devices": [
            {"deviceId": "pc", "deviceName": "PC", "online": true, "wsPath": "", "lastSeen": now - 1000, "agents": []}
        ]});
        let roster = json!({"joined": true, "members": []});
        let this = json!({"deviceId": "me", "deviceName": "Mac", "platform": "darwin", "wsPath": "/ws"});
        let out = fallback_members(&detail, &roster, &this, "ch", now).unwrap();
        assert!(out["devices"].as_array().unwrap().iter().all(|d| d["deviceName"] != "PC"));
    }
}
