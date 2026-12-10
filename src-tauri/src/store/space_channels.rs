//! Local Space channel bindings beyond bind/get (room.rs): moving a Space to another
//! workspace folder, leaving a channel, and forgetting a mirrored member.
use super::*;

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "space-channel-of-task" => channel_of_task(db, required(p, "taskId", 160)?),
        "space-channel-task" => channel_task(
            db,
            required(p, "spaceId", 160)?,
            required(p, "channelId", 160)?,
        ),
        "space-channel-unlink" => unlink(
            db,
            required(p, "taskId", 160)?,
            required(p, "sessionId", 160)?,
        ),
        "space-channel-forget" => forget(
            db,
            required(p, "taskId", 160)?,
            required(p, "sessionId", 160)?,
        ),
        "space-rebind" => rebind(
            db,
            required(p, "spaceId", 160)?,
            required(p, "workspaceId", 160)?,
            optional(p, "anchorRoomId", 160)?,
        ),
        _ => Err("Unknown team operation.".into()),
    }
}

/// The Space channel a local card is bound to, or null.
fn channel_of_task(db: &Connection, task: &str) -> Result<Value> {
    Ok(db
        .query_row(
            "SELECT space_id, channel_id, room_id FROM local_space_channels WHERE local_task_id=?1",
            [task],
            |r| {
                Ok(json!({
                    "spaceId": r.get::<_, String>(0)?,
                    "channelId": r.get::<_, String>(1)?,
                    "roomId": r.get::<_, String>(2)?,
                    "localTaskId": task,
                }))
            },
        )
        .optional()?
        .unwrap_or(Value::Null))
}

/// The local card of one Space channel on this device, or null.
fn channel_task(db: &Connection, space: &str, channel: &str) -> Result<Value> {
    Ok(db
        .query_row(
            "SELECT local_task_id, room_id FROM local_space_channels WHERE space_id=?1 AND channel_id=?2",
            [space, channel],
            |r| {
                Ok(json!({
                    "localTaskId": r.get::<_, String>(0)?,
                    "roomId": r.get::<_, String>(1)?,
                }))
            },
        )
        .optional()?
        .unwrap_or(Value::Null))
}

/// A local session left a channel: drop its room link so the sync loop stops and a
/// re-join enrolls again (the relay has already forgotten the member).
fn unlink(db: &Connection, task: &str, session: &str) -> Result<Value> {
    db.execute(
        "DELETE FROM team_revocations WHERE task_id=?1 AND session_id=?2",
        params![task, session],
    )?;
    let n = db.execute(
        "DELETE FROM team_links WHERE task_id=?1 AND session_id=?2",
        params![task, session],
    )?;
    Ok(json!({"unlinked": n > 0}))
}

/// A mirrored member removed from the channel room leaves the local card at once (the next
/// room sync would drop it too). Local sessions leave through `task.participate`.
fn forget(db: &Connection, task: &str, session: &str) -> Result<Value> {
    let proxy = db
        .prepare("SELECT 1 FROM team_proxies WHERE id=?1")?
        .exists([session])?;
    if !proxy {
        return Err(
            "This agent runs on this device. Remove it from the channel's member list here.".into(),
        );
    }
    let n = db.execute(
        "DELETE FROM task_participants WHERE task_id=?1 AND session_id=?2",
        params![task, session],
    )?;
    db.execute(
        "UPDATE team_proxies SET last_seen=0 WHERE id=?1 AND NOT EXISTS
         (SELECT 1 FROM task_participants WHERE session_id=?1)",
        [session],
    )?;
    Ok(json!({"forgotten": n > 0}))
}

/// Onboarding a Space into another folder (a retry after a failed attempt, or a move):
/// channel cards bound in any other workspace move to the target workspace with their
/// history, so the next enrollment reuses them (a new card would re-import the same room
/// messages and clash with the old card's copies).
///
/// - Their room links are dropped; links of this device's sessions are returned as `left`
///   so the caller tells the relay those agents left. Local sessions of the old workspace
///   stop being members of the moved cards. The sessions themselves stay where they are.
/// - Members mirrored from this Space's rooms move along and are anchored to
///   `anchorRoomId`, the first room the onboarding enrolls: `team_mirror::upsert_proxy`
///   then accepts them in every other channel room of the Space (`same_space`).
/// - Nothing is deleted: old folders, sessions and messages stay.
fn rebind(db: &Connection, space: &str, target: &str, anchor: Option<&str>) -> Result<Value> {
    by_id(db, WORKSPACES, target)?;
    let stale = query(
        db,
        "SELECT c.channel_id AS channelId, c.local_task_id AS taskId, c.room_id AS roomId
         FROM local_space_channels c JOIN tasks t ON t.id=c.local_task_id",
        "WHERE c.space_id=?1 AND t.workspace_id<>?2 ORDER BY c.channel_id",
        params![space, target],
    )?;
    if stale.is_empty() {
        return Ok(json!({"rebound": [], "left": []}));
    }
    let mut left = Vec::new();
    for row in &stale {
        let task = field(row, "taskId");
        for link in query(
            db,
            "SELECT session_id AS sessionId FROM team_links l",
            "WHERE task_id=?1 AND NOT EXISTS(SELECT 1 FROM team_proxies p WHERE p.id=l.session_id)
             ORDER BY session_id",
            [task],
        )? {
            left.push(json!({
                "channelId": row["channelId"],
                "sessionId": link["sessionId"],
                "roomId": row["roomId"],
            }));
        }
        db.execute("DELETE FROM team_revocations WHERE task_id=?1", [task])?;
        db.execute("DELETE FROM team_links WHERE task_id=?1", [task])?;
    }
    let proxies = query(
        db,
        "SELECT p.id FROM team_proxies p JOIN sessions s ON s.id=p.id",
        "WHERE s.workspace_id<>?2 AND p.host_task IN
           (SELECT room_id FROM local_space_channels WHERE space_id=?1)",
        params![space, target],
    )?;
    for proxy in &proxies {
        let id = field(proxy, "id");
        db.execute(
            "UPDATE sessions SET workspace_id=?2, task_id=NULL WHERE id=?1",
            params![id, target],
        )?;
        if let Some(room) = anchor {
            db.execute(
                "UPDATE team_proxies SET host_task=?2 WHERE id=?1",
                params![id, room],
            )?;
        }
    }
    let stage = projects::task_stage(db, target, None)?;
    for row in &stale {
        let task = field(row, "taskId");
        db.execute(
            "DELETE FROM task_participants WHERE task_id=?1 AND session_id IN
             (SELECT id FROM sessions WHERE workspace_id<>?2)",
            params![task, target],
        )?;
        db.execute(
            "UPDATE sessions SET task_id=NULL WHERE task_id=?1 AND workspace_id<>?2",
            params![task, target],
        )?;
        let rank = board_order::edge_rank(db, target, &stage, false, task)?;
        db.execute(
            "UPDATE tasks SET workspace_id=?2, stage=?3, rank=?4, updated_at=?5 WHERE id=?1",
            params![task, target, stage, rank, now()],
        )?;
    }
    Ok(json!({
        "rebound": stale.iter().map(|r| r["channelId"].clone()).collect::<Vec<_>>(),
        "left": left,
    }))
}
