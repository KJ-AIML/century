//! Space channel membership against the relay: leaving a channel, forgetting a stale
//! member from the Members drawer, and moving a Space to another folder on onboarding.
//!
//! The relay route is `DELETE /v1/spaces/:spaceId/channels/:channelId/members/:sessionId`
//! with `{deviceId}` (relay/src/index.ts). A device may always take its own agent out; a
//! member of another device only once it has stopped syncing. A relay deployed before the
//! route answers the catch-all 404 "Not found.": leaving then stays local, as before.

use crate::space_members::is_missing_route;
use crate::team::Team;
use serde_json::{json, Value};

/// Ids go into a relay URL path, so only letters, digits and dashes pass.
fn is_plain_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn member_path(space_id: &str, channel_id: &str, session_id: &str) -> Result<String, String> {
    if ![space_id, channel_id, session_id]
        .iter()
        .all(|id| is_plain_id(id))
    {
        return Err("Missing or invalid Space, channel or agent id.".into());
    }
    Ok(format!(
        "/v1/spaces/{space_id}/channels/{channel_id}/members/{session_id}"
    ))
}

fn device_id(team: &Team) -> Result<String, String> {
    let info = team.store().team("space-device-info", &json!({}))?;
    Ok(info["deviceId"].as_str().unwrap_or_default().to_owned())
}

fn relay_remove(
    team: &Team,
    space_id: &str,
    channel_id: &str,
    session_id: &str,
) -> Result<Value, String> {
    let path = member_path(space_id, channel_id, session_id)?;
    team.relay_api(
        "DELETE",
        &path,
        Some(&json!({ "deviceId": device_id(team)? })),
    )
}

/// The create form sends `description: ""`; leaving it out lets the relay use its default
/// description (also on a relay deployed before it treated "" as missing).
pub(crate) fn space_create_body(p: &Value) -> Value {
    let mut body = p.clone();
    if let Some(map) = body.as_object_mut() {
        let blank = map
            .get("description")
            .is_some_and(|d| d.as_str().is_none_or(|s| s.trim().is_empty()));
        if blank {
            map.remove("description");
        }
    }
    body
}

/// `task.participate {joined:false}` on a Space channel card: tell the relay first, so the
/// other devices drop the agent from the channel on their next room sync and in Members.
/// A live agent of another device is refused by the relay (409) and stays.
pub(crate) fn leave_space_channel(
    team: &Team,
    task_id: &str,
    session_id: &str,
) -> Result<(), String> {
    let bound = team
        .store()
        .team("space-channel-of-task", &json!({"taskId": task_id}))?;
    let (Some(space_id), Some(channel_id)) =
        (bound["spaceId"].as_str(), bound["channelId"].as_str())
    else {
        return Ok(());
    };
    if !is_plain_id(session_id) {
        return Ok(());
    }
    let proxy = team
        .store()
        .team("team-is-proxy", &json!({"sessionId": session_id}))?
        .as_bool()
        .unwrap_or(false);
    match relay_remove(team, space_id, channel_id, session_id) {
        Ok(_) => {}
        Err(err) if is_missing_route(&err) || err.trim() == "Chat channel not found." => {}
        Err(err) => return Err(err),
    }
    if !proxy {
        team.store().team(
            "space-channel-unlink",
            &json!({"taskId": task_id, "sessionId": session_id}),
        )?;
    }
    Ok(())
}

/// `desktop.spaceChannelRemoveMember`: forget a member of a channel from the Members drawer,
/// e.g. this Mac's own session from before a local reset. Owner action (relay secret).
pub(crate) fn remove_channel_member(team: &Team, p: &Value) -> Result<Value, String> {
    let text = |k: &str| p[k].as_str().map(str::trim).unwrap_or_default();
    let (space_id, channel_id, session_id) =
        (text("spaceId"), text("channelId"), text("sessionId"));
    member_path(space_id, channel_id, session_id)?;
    let local = team.store().team(
        "space-channel-task",
        &json!({"spaceId": space_id, "channelId": channel_id}),
    )?;
    let task_id = local["localTaskId"].as_str();
    let is_proxy = team
        .store()
        .team("team-is-proxy", &json!({"sessionId": session_id}))?
        .as_bool()
        .unwrap_or(false);
    let is_local_session = !is_proxy
        && team
            .store()
            .apply("session.get", json!({"sessionId": session_id}))
            .is_ok();
    if is_local_session {
        return Err(
            "This agent runs on this device. Remove it from the channel's member list here.".into(),
        );
    }
    let res = match relay_remove(team, space_id, channel_id, session_id) {
        Ok(res) => res,
        Err(err) if is_missing_route(&err) => {
            return Err("Update the relay to remove members from a channel.".into())
        }
        Err(err) => return Err(err),
    };
    if let (Some(task_id), true) = (task_id, is_proxy) {
        team.store().team(
            "space-channel-forget",
            &json!({"taskId": task_id, "sessionId": session_id}),
        )?;
    }
    Ok(json!({
        "removed": res["removed"].as_bool().unwrap_or(false),
        "sessionId": session_id,
    }))
}

/// Before onboarding enrolls channels into `workspace_id`: channel cards bound in another
/// workspace (a failed attempt in another folder) stop being the Space's channels, and this
/// device's agents linked to them leave the relay rooms. A same-folder retry changes nothing.
pub(crate) fn rebind_for_onboarding(
    team: &Team,
    space_id: &str,
    workspace_id: &str,
    anchor_room: Option<&str>,
) -> Result<Value, String> {
    let out = team.store().team(
        "space-rebind",
        &json!({"spaceId": space_id, "workspaceId": workspace_id, "anchorRoomId": anchor_room}),
    )?;
    for left in out["left"].as_array().into_iter().flatten() {
        let (Some(channel_id), Some(session_id)) =
            (left["channelId"].as_str(), left["sessionId"].as_str())
        else {
            continue;
        };
        // Best effort: an old relay, or an unreachable one, leaves a stale member behind
        // that the Members drawer can remove later.
        let _ = relay_remove(team, space_id, channel_id, session_id);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_blank_description_is_left_out_for_the_relay_default() {
        for blank in [json!(""), json!("   "), Value::Null] {
            let body = space_create_body(
                &json!({"name": "MIB", "wsFolderName": "", "description": blank}),
            );
            assert_eq!(body, json!({"name": "MIB", "wsFolderName": ""}));
        }
        let kept = space_create_body(&json!({"name": "MIB", "description": "Cross-OS"}));
        assert_eq!(kept["description"], "Cross-OS");
        assert_eq!(
            space_create_body(&json!({"name": "MIB"})),
            json!({"name": "MIB"})
        );
    }

    #[test]
    fn member_paths_only_take_plain_ids() {
        assert_eq!(
            member_path("sp-1", "ch-2", "s-3").unwrap(),
            "/v1/spaces/sp-1/channels/ch-2/members/s-3"
        );
        for bad in ["", "a/b", "..", "a?b", "a%2F"] {
            assert!(member_path("sp", "ch", bad).is_err(), "{bad}");
            assert!(member_path(bad, "ch", "s").is_err(), "{bad}");
        }
    }
}
