//! What this device keeps of a Space beyond its bindings (room.rs): the Space secrets
//! (provider keys are hidden from the desktop UI), the local name, and
//! forgetting a Space on this device (Leave Space / Delete Space).
use super::*;

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    let space = required(p, "spaceId", 160)?;
    match op {
        "space-secret-list" => {
            let mut keys = query(
                db,
                "SELECT key_name AS keyName, updated_at AS updatedAt FROM local_space_secrets",
                "WHERE space_id=?1 ORDER BY key_name",
                [space],
            )?;
            for row in &mut keys {
                key_check::annotate(db, space, row)?;
            }
            Ok(json!({"keys":keys}))
        }
        "space-secret-get" | "space-secret-reveal" => {
            let key = required(p, "keyName", 120)?;
            if op == "space-secret-reveal" && key_check::is_provider(db, space, key)? {
                return Err("Provider keys stay hidden.".into());
            }
            let value: Option<String> = db
                .query_row(
                    "SELECT value FROM local_space_secrets WHERE space_id=?1 AND key_name=?2",
                    params![space, key],
                    |r| r.get(0),
                )
                .optional()?;
            let value = value.ok_or_else(|| format!("No secret named {key} is saved for this Space on this device."))?;
            Ok(json!({"keyName": key, "value": value}))
        }
        "space-secret-delete" => {
            let key = required(p, "keyName", 120)?;
            let n = db.execute(
                "DELETE FROM local_space_secrets WHERE space_id=?1 AND key_name=?2",
                params![space, key],
            )?;
            Ok(json!({"deleted": n > 0}))
        }
        "space-local-rename" => {
            let name = required(p, "name", 120)?;
            let n = db.execute(
                "UPDATE local_spaces SET name=?2 WHERE space_id=?1 AND name<>?2",
                params![space, name],
            )?;
            Ok(json!({"renamed": n > 0}))
        }
        "space-forget" => forget(db, space),
        _ => Err("Unknown team operation.".into()),
    }
}

/// This device stops being in the Space: each channel card stops syncing and is archived
/// (as when a channel is deleted; its history stays readable and can be restored), and the
/// Space's binding, secrets, search cache and message overlay are removed. The Local project
/// and its files stay. `left` lists this device's agents that were linked to a channel room,
/// so the caller can tell the relay. Forgetting a Space this device does not have is a no-op.
fn forget(db: &Connection, space: &str) -> Result<Value> {
    let local = db
        .query_row(
            "SELECT workspace_id, local_ws_path FROM local_spaces WHERE space_id=?1",
            [space],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?;
    let left = query(
        db,
        "SELECT c.channel_id AS channelId, l.session_id AS sessionId
         FROM local_space_channels c JOIN team_links l ON l.task_id=c.local_task_id",
        "WHERE c.space_id=?1 AND NOT EXISTS(SELECT 1 FROM team_proxies p WHERE p.id=l.session_id)
         ORDER BY c.channel_id, l.session_id",
        [space],
    )?;
    let channels: Vec<String> = db
        .prepare("SELECT channel_id FROM local_space_channels WHERE space_id=?1 ORDER BY channel_id")?
        .query_map([space], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let mut closed = Vec::new();
    for channel in channels {
        let out = super::space_channels::op(
            db,
            "space-channel-closed",
            &json!({"spaceId": space, "channelId": channel}),
        )?;
        closed.extend(out["closed"].as_array().cloned().unwrap_or_default());
    }
    for sql in [
        "DELETE FROM local_space_channels WHERE space_id=?1",
        "DELETE FROM local_space_secrets WHERE space_id=?1",
        "DELETE FROM local_message_meta WHERE space_id=?1",
        "DELETE FROM search_space_items WHERE space_id=?1",
        "DELETE FROM local_spaces WHERE space_id=?1",
    ] {
        db.execute(sql, [space])?;
    }
    super::relay_routes::forget_space(db, space)?;
    let (workspace, path) = local.map_or((Value::Null, Value::Null), |(w, p)| (json!(w), json!(p)));
    Ok(json!({
        "spaceId": space,
        "workspaceId": workspace,
        "localWsPath": path,
        "left": left,
        "closed": closed,
    }))
}
