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
        "space-channel-closed" => closed(db, p),
        "space-message-meta-import" => meta_import(db, p),
        "space-message-meta-cursor" => meta_cursor(db, required(p, "taskId", 160)?),
        "space-message-overlay" => {
            let mut rows = p["rows"].clone();
            if let Value::Array(list) = &mut rows {
                overlay(db, list)?;
            }
            Ok(rows)
        }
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

/// W3: the relay's message overlay (edit / delete, see relay `channel_message_meta`), kept per
/// message so agents reading through `century-board` see what people see in the app.
pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS local_message_meta (
           message_id TEXT PRIMARY KEY,
           space_id TEXT NOT NULL,
           channel_id TEXT NOT NULL,
           body TEXT,
           edited_at INTEGER,
           deleted_at INTEGER,
           rev INTEGER NOT NULL DEFAULT 0
         );
         CREATE INDEX IF NOT EXISTS local_message_meta_channel ON local_message_meta(space_id, channel_id, rev);",
    )?;
    Ok(())
}

/// Rows of `GET .../channels/:c/messages` (or one edit / delete / pin answer). Pin-only rows
/// carry no text and change nothing an agent reads, but they still move the cursor.
fn meta_import(db: &Connection, p: &Value) -> Result<Value> {
    let space = required(p, "spaceId", 160)?;
    let channel = required(p, "channelId", 160)?;
    let mut saved = 0;
    for row in p["meta"].as_array().into_iter().flatten().take(2000) {
        let Some(message) = row["messageId"].as_str().filter(|id| !id.is_empty() && id.len() <= 160) else {
            continue;
        };
        saved += db.execute(
            "INSERT INTO local_message_meta(message_id,space_id,channel_id,body,edited_at,deleted_at,rev)
             VALUES(?1,?2,?3,?4,?5,?6,?7)
             ON CONFLICT(message_id) DO UPDATE SET body=excluded.body, edited_at=excluded.edited_at,
               deleted_at=excluded.deleted_at, rev=max(rev, excluded.rev)
             WHERE excluded.rev >= local_message_meta.rev",
            params![
                message,
                space,
                channel,
                row["body"].as_str(),
                row["editedAt"].as_i64(),
                row["deletedAt"].as_i64(),
                row["rev"].as_i64().unwrap_or(0)
            ],
        )?;
    }
    Ok(json!({"saved": saved}))
}

/// The Space channel of a card and the last overlay revision seen for it, or null.
fn meta_cursor(db: &Connection, task: &str) -> Result<Value> {
    let bound = channel_of_task(db, task)?;
    if bound.is_null() {
        return Ok(Value::Null);
    }
    let rev: i64 = db.query_row(
        "SELECT coalesce(max(rev),0) FROM local_message_meta WHERE space_id=?1 AND channel_id=?2",
        params![field(&bound, "spaceId"), field(&bound, "channelId")],
        |r| r.get(0),
    )?;
    Ok(json!({"spaceId": bound["spaceId"], "channelId": bound["channelId"], "rev": rev}))
}

/// Message rows (`id`, `body`) as people see them: edited text (`edited: true`), or
/// "[deleted]" (`deleted: true`).
pub(super) fn overlay(db: &Connection, rows: &mut [Value]) -> Result<()> {
    let mut stmt = db.prepare_cached(
        "SELECT body, deleted_at FROM local_message_meta WHERE message_id=?1
         AND (deleted_at IS NOT NULL OR body IS NOT NULL)",
    )?;
    for row in rows.iter_mut() {
        let Some(id) = row["id"].as_str().map(str::to_owned) else { continue };
        let found = stmt
            .query_row([&id], |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<i64>>(1)?)))
            .optional()?;
        match found {
            Some((_, Some(_))) => {
                row["body"] = json!("[deleted]");
                row["deleted"] = json!(true);
            }
            Some((Some(body), None)) => {
                row["body"] = json!(body);
                row["edited"] = json!(true);
            }
            _ => {}
        }
    }
    Ok(())
}

/// W3: a Space channel was deleted. Its local card stops syncing (room links dropped), loses
/// the channel binding and is archived (`task.archive`); its conversation stays.
///
/// - `{taskId}`: the room answered 410 "channel deleted" to a sync of this card;
/// - `{spaceId, channelId}`: this device deleted the channel;
/// - `{spaceId, liveChannelIds}`: a Space detail; bound channels it no longer lists are
///   closed (another device deleted them, also on a relay that keeps the room open).
///   An empty list closes nothing.
fn closed(db: &Connection, p: &Value) -> Result<Value> {
    let tasks: Vec<String> = if let Some(task) = optional(p, "taskId", 160)? {
        vec![task.to_owned()]
    } else {
        let space = required(p, "spaceId", 160)?;
        if let Some(channel) = optional(p, "channelId", 160)? {
            db.prepare("SELECT local_task_id FROM local_space_channels WHERE space_id=?1 AND channel_id=?2")?
                .query_map(params![space, channel], |r| r.get(0))?
                .collect::<std::result::Result<_, _>>()?
        } else {
            let live: Vec<&str> = p["liveChannelIds"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .collect();
            if live.is_empty() {
                return Ok(json!({"closed": []}));
            }
            db.prepare("SELECT channel_id, local_task_id FROM local_space_channels WHERE space_id=?1 ORDER BY channel_id")?
                .query_map([space], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
                .collect::<std::result::Result<Vec<_>, _>>()?
                .into_iter()
                .filter(|(channel, _)| !live.contains(&channel.as_str()))
                .map(|(_, task)| task)
                .collect()
        }
    };
    let mut closed = Vec::new();
    for task in tasks {
        db.execute("DELETE FROM team_revocations WHERE task_id=?1", [&task])?;
        db.execute("DELETE FROM team_links WHERE task_id=?1", [&task])?;
        db.execute("DELETE FROM local_space_channels WHERE local_task_id=?1", [&task])?;
        if db.prepare("SELECT 1 FROM tasks WHERE id=?1")?.exists([&task])? {
            super::task_admin::archive(db, &json!({"taskId": task, "archived": true}))?;
            closed.push(task);
        }
    }
    Ok(json!({"closed": closed}))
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
    super::team_mirror::retire_orphan_proxies(db)?;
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
