//! Remote actions: whether this computer takes orders from the owner's other devices, which of its
//! projects each relay reaches, and what was ordered (crate::remote does the work).
//!
//! - `remote.get` / `remote.set {on}`: the switch, off until the owner turns it on here.
//! - `remote.scope {relay}`: the Spaces of one relay on this computer ("" is the first relay setting).
//! - `remote.check {relay, sessionId?, workspaceId?, taskId?, promptId?, routineId?, spaceId?}`: every
//!   named thing belongs to a Space of that relay, and an agent runs on this computer.
//! - `remote.note {relay, deviceId, device, op, target}`: the list of orders shown in Settings.
use super::*;

const KEPT: i64 = 100;
/// The same order again within this time is one line (typing, for example).
const SAME: i64 = 10 * 60_000;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS remote_control(id INTEGER PRIMARY KEY CHECK(id=1),on_at INTEGER);
         CREATE TABLE IF NOT EXISTS remote_orders(
           seq INTEGER PRIMARY KEY,at INTEGER NOT NULL,relay TEXT NOT NULL,device_id TEXT NOT NULL,
           device TEXT NOT NULL,op TEXT NOT NULL,target TEXT NOT NULL,times INTEGER NOT NULL DEFAULT 1);",
    )?;
    Ok(())
}

/// A Space on hold (an unfinished relay move) and one this computer joined with a guest key are left out.
const IN_SCOPE: &str = "FROM local_spaces s WHERE coalesce(s.relay_id,'')=?1
    AND NOT EXISTS(SELECT 1 FROM relay_holds h WHERE h.kind='space' AND h.local_id=s.space_id)
    AND NOT EXISTS(SELECT 1 FROM relay_device_grants g WHERE g.relay_id=s.relay_id)";

pub(super) fn is_on(db: &Connection) -> Result<bool> {
    Ok(db.query_row("SELECT EXISTS(SELECT 1 FROM remote_control WHERE id=1 AND on_at IS NOT NULL)", [], |r| r.get(0))?)
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "remote.get" => Ok(json!({
            "on": is_on(db)?,
            "orders": query(db, "SELECT seq,at,device,device_id AS deviceId,op,target,times,
                coalesce((SELECT name FROM sessions WHERE id=target),(SELECT name FROM workspaces WHERE id=target),
                  (SELECT json_extract(spec,'$.title') FROM agent_prompts WHERE id=target),'') AS name FROM remote_orders", "ORDER BY seq DESC LIMIT 30", [])?,
        })),
        "remote.set" => {
            let on = p["on"].as_bool().ok_or("Say on or off.")?;
            db.execute(
                "INSERT INTO remote_control VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET on_at=excluded.on_at",
                [on.then(now)],
            )?;
            Ok(json!({"on": on}))
        }
        "remote.scope" => {
            let relay = p["relay"].as_str().ok_or("Missing relay.")?;
            let rows = query(
                db,
                &format!("SELECT s.space_id AS localId,coalesce(s.remote_space_id,s.space_id) AS spaceId,s.name,s.workspace_id AS workspaceId {IN_SCOPE}"),
                "ORDER BY s.name,s.space_id",
                [relay],
            )?;
            Ok(json!(rows))
        }
        "remote.check" => {
            check(db, p)?;
            Ok(json!(true))
        }
        "remote.note" => {
            let text = |key: &str, max: usize| clipped(p[key].as_str().unwrap_or(""), max).to_owned();
            let (relay, id, device, what, target) = (text("relay", 64), text("deviceId", 64), text("device", 80), text("op", 64), text("target", 160));
            let again = db.execute(
                "UPDATE remote_orders SET at=?6,times=times+1 WHERE seq=(SELECT max(seq) FROM remote_orders)
                 AND relay=?1 AND device_id=?2 AND device=?3 AND op=?4 AND target=?5 AND at>?6-?7",
                params![relay, id, device, what, target, now(), SAME],
            )?;
            if again == 0 {
                db.execute(
                    "INSERT INTO remote_orders(relay,device_id,device,op,target,at) VALUES(?1,?2,?3,?4,?5,?6)",
                    params![relay, id, device, what, target, now()],
                )?;
                db.execute("DELETE FROM remote_orders WHERE seq<=(SELECT max(seq) FROM remote_orders)-?1", [KEPT])?;
            }
            Ok(json!(true))
        }
        _ => Err("Unknown remote control action.".into()),
    }
}

const OUTSIDE: &str = "That is not in a Space this device can control.";

fn check(db: &Connection, p: &Value) -> Result<()> {
    if !is_on(db)? {
        return Err("This computer does not take orders from other devices.".into());
    }
    let relay = p["relay"].as_str().ok_or("Missing relay.")?;
    // Each thing by the project it belongs to. A missing one and one outside give the same answer.
    let places = [
        ("workspaceId", "SELECT id FROM workspaces WHERE id=?2 AND sample=0"),
        ("taskId", "SELECT workspace_id FROM tasks WHERE id=?2"),
        ("sessionId", "SELECT workspace_id FROM sessions WHERE id=?2 AND mode<>'sample'
            AND id NOT IN (SELECT session_id FROM deleted_sessions)
            AND id NOT IN (SELECT id FROM team_proxies) AND id NOT IN (SELECT id FROM team_host_proxies)"),
        ("promptId", "SELECT s.workspace_id FROM agent_prompts a JOIN sessions s ON s.id=a.session_id WHERE a.id=?2"),
        ("routineId", "SELECT workspace_id FROM routines WHERE id=?2"),
        ("spaceId", "SELECT workspace_id FROM local_spaces WHERE space_id=?2"),
    ];
    let mut named: Option<String> = None;
    for (key, place) in places {
        let Some(id) = optional(p, key, 160)? else { continue };
        let found: Option<String> = db
            .query_row(&format!("SELECT s.workspace_id {IN_SCOPE} AND s.workspace_id=({place})"), params![relay, id], |r| r.get(0))
            .optional()?;
        let found = found.ok_or(OUTSIDE)?;
        // One order is about one project: an agent of one Space is never put on another's card.
        if named.as_ref().is_some_and(|n| *n != found) {
            return Err("These belong to different projects.".into());
        }
        named = Some(found);
        if key == "spaceId" {
            let inside: bool = db.query_row(&format!("SELECT EXISTS(SELECT 1 {IN_SCOPE} AND s.space_id=?2)"), params![relay, id], |r| r.get(0))?;
            if !inside {
                return Err(OUTSIDE.into());
            }
        }
    }
    if named.is_none() {
        return Err("Say which project this is about.".into());
    }
    Ok(())
}

#[cfg(test)]
#[path = "tests/remote.rs"]
mod tests;
