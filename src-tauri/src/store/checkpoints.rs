//! Per-session auto-checkpoint state:
//! - `enabled` (default 1 / on): per-session off switch in the session menu.
//! - `last_checkpoint_at`: epoch ms of the last auto-checkpoint (for 2-minute debounce).
//! - `hint_shown`: one-time hint flag for sessions running directly on a base/default branch.

use super::*;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS session_checkpoints (
            session_id TEXT PRIMARY KEY,
            enabled INTEGER NOT NULL DEFAULT 1,
            last_checkpoint_at INTEGER NOT NULL DEFAULT 0,
            hint_shown INTEGER NOT NULL DEFAULT 0
        );",
    )?;
    Ok(())
}

pub(super) fn get(db: &Connection, p: &Value) -> Result<Value> {
    let session = required(p, "sessionId", 160)?;
    by_id(db, SESSIONS, session)?;
    let row = db
        .query_row(
            "SELECT enabled, last_checkpoint_at, hint_shown FROM session_checkpoints WHERE session_id=?1",
            [session],
            |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)),
        )
        .optional()?;
    let (enabled, last_at, hint_shown) = row.unwrap_or((1, 0, 0));
    Ok(json!({
        "sessionId": session,
        "enabled": enabled != 0,
        "lastCheckpointAt": last_at,
        "hintShown": hint_shown != 0,
    }))
}

pub(super) fn set_enabled(db: &Connection, p: &Value) -> Result<Value> {
    let session = required(p, "sessionId", 160)?;
    by_id(db, SESSIONS, session)?;
    let enabled = p["enabled"].as_bool().unwrap_or(true);
    let flag: i64 = if enabled { 1 } else { 0 };
    db.execute(
        "INSERT INTO session_checkpoints(session_id, enabled, last_checkpoint_at, hint_shown)
         VALUES(?1, ?2, 0, 0)
         ON CONFLICT(session_id) DO UPDATE SET enabled=excluded.enabled",
        params![session, flag],
    )?;
    Ok(json!({"sessionId": session, "enabled": enabled}))
}

pub(super) fn mark(db: &Connection, p: &Value) -> Result<Value> {
    let session = required(p, "sessionId", 160)?;
    by_id(db, SESSIONS, session)?;
    let at = p["at"].as_i64().unwrap_or_else(now);
    db.execute(
        "INSERT INTO session_checkpoints(session_id, enabled, last_checkpoint_at, hint_shown)
         VALUES(?1, 1, ?2, 0)
         ON CONFLICT(session_id) DO UPDATE SET last_checkpoint_at=excluded.last_checkpoint_at",
        params![session, at],
    )?;
    Ok(json!({"sessionId": session, "lastCheckpointAt": at}))
}

pub(super) fn mark_hint(db: &Connection, p: &Value) -> Result<Value> {
    let session = required(p, "sessionId", 160)?;
    by_id(db, SESSIONS, session)?;
    let already: i64 = db
        .query_row(
            "SELECT hint_shown FROM session_checkpoints WHERE session_id=?1",
            [session],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0);
    if already == 0 {
        db.execute(
            "INSERT INTO session_checkpoints(session_id, enabled, last_checkpoint_at, hint_shown)
             VALUES(?1, 1, 0, 1)
             ON CONFLICT(session_id) DO UPDATE SET hint_shown=1",
            [session],
        )?;
    }
    Ok(json!({"sessionId": session, "alreadyShown": already != 0}))
}

pub(super) fn annotate(db: &Connection, sessions: &mut Value) -> Result<()> {
    let disabled: std::collections::HashSet<String> = query(
        db,
        "SELECT session_id AS id FROM session_checkpoints",
        "WHERE enabled = 0",
        [],
    )?
    .into_iter()
    .map(|r| field(&r, "id").to_owned())
    .collect();
    for session in sessions.as_array_mut().into_iter().flatten() {
        let id = field(session, "id").to_owned();
        session["autoCheckpoint"] = json!(!disabled.contains(&id));
    }
    Ok(())
}
