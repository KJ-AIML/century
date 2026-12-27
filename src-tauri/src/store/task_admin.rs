//! Archiving and deleting a local task (a board card).
//!
//! - `task.archive {taskId, archived}`: an archived card leaves the board, the sidebar,
//!   Home and search, but keeps its conversation, steps, files and members. The
//!   snapshot lists it under `archivedTasks`, where the Board's Archived section can
//!   restore it (`archived: false`).
//! - `task.delete {taskId}`: removes the card and everything that only belongs to it,
//!   in the caller's transaction. Refused while one of its agents runs, while an
//!   approval on it is open, and while it is linked to a Space channel or a team room
//!   (leave the channel first; archiving is always allowed).

use super::{by_id, field, now, required, Result, TASKS};
use rusqlite::{params, Connection};
use serde_json::{json, Value};

pub(super) const LINKED: &str = "This card is linked to a Space channel or team room. Leave the channel instead, or archive the card.";
pub(super) const RUNNING: &str = "An agent on this card is still running. Stop it first, or archive the card.";
pub(super) const OPEN_REQUEST: &str = "This card has an open approval request. Answer it first, or archive the card.";
pub(super) const SAMPLE: &str = "Sample cards belong to the recorded example. Archive it instead.";

pub(super) fn initialize(db: &Connection) -> Result<()> {
    let has_column = db
        .prepare("PRAGMA table_info(tasks)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .filter_map(std::result::Result::ok)
        .any(|name| name == "archived_at");
    if !has_column {
        db.execute("ALTER TABLE tasks ADD COLUMN archived_at INTEGER", [])?;
    }
    Ok(())
}

pub(super) fn archive(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "taskId", 160)?;
    by_id(db, TASKS, id)?;
    let archived = p["archived"]
        .as_bool()
        .ok_or("Choose whether to archive or restore this card.")?;
    if archived {
        db.execute(
            "UPDATE tasks SET archived_at=?2 WHERE id=?1 AND archived_at IS NULL",
            params![id, now()],
        )?;
    } else {
        db.execute("UPDATE tasks SET archived_at=NULL WHERE id=?1", [id])?;
    }
    by_id(db, TASKS, id)
}

fn exists(db: &Connection, sql: &str, id: &str) -> Result<bool> {
    Ok(db.prepare_cached(sql)?.exists([id])?)
}

pub(super) fn delete(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "taskId", 160)?;
    let task = by_id(db, TASKS, id)?;
    if field(&task, "workspaceId") == "sample" {
        return Err(SAMPLE.into());
    }
    if exists(db, "SELECT 1 FROM local_space_channels WHERE local_task_id=?1", id)?
        || exists(db, "SELECT 1 FROM team_links WHERE task_id=?1", id)?
        || exists(db, "SELECT 1 FROM team_relay_rooms WHERE task_id=?1", id)?
    {
        return Err(LINKED.into());
    }
    if exists(
        db,
        "SELECT 1 FROM sessions s WHERE s.status IN ('starting','working','waiting')
         AND s.id NOT IN (SELECT session_id FROM deleted_sessions)
         AND (s.task_id=?1 OR s.id IN (SELECT session_id FROM task_participants WHERE task_id=?1))",
        id,
    )? {
        return Err(RUNNING.into());
    }
    if exists(db, "SELECT 1 FROM requests WHERE task_id=?1 AND status IN ('pending','sending')", id)? {
        return Err(OPEN_REQUEST.into());
    }
    // Rows that point at this card's messages, then the messages, then rows that point at
    // the card. card_* rows, team_relay_rooms and local_space_channels cascade; the search
    // index follows through its AFTER DELETE triggers on tasks and messages.
    const OWN: &str = "(SELECT id FROM messages WHERE task_id=?1)";
    for sql in [
        format!("DELETE FROM project_inputs WHERE task_id=?1 OR question_id IN {OWN} OR answer_id IN {OWN}"),
        format!("DELETE FROM handoffs WHERE task_id=?1 OR message_id IN {OWN}"),
        format!("DELETE FROM board_deliveries WHERE message_id IN {OWN}"),
        format!("DELETE FROM team_seen WHERE task_id=?1 OR message_id IN {OWN}"),
        format!("UPDATE messages SET reply_to=NULL WHERE reply_to IN {OWN}"),
        "DELETE FROM card_proposal_items WHERE proposal_id IN (SELECT id FROM agent_prompts WHERE task_id=?1)".to_owned(),
        "DELETE FROM agent_prompts WHERE task_id=?1".to_owned(),
        "DELETE FROM messages WHERE task_id=?1".to_owned(),
        "DELETE FROM requests WHERE task_id=?1".to_owned(),
        "DELETE FROM provider_task_plans WHERE task_id=?1".to_owned(),
        "DELETE FROM room_grants WHERE task_id=?1".to_owned(),
        "DELETE FROM task_participants WHERE task_id=?1".to_owned(),
        "DELETE FROM ideas WHERE assigned_task_id=?1".to_owned(),
        "DELETE FROM read_marks WHERE task_id=?1".to_owned(),
        "DELETE FROM named_posts WHERE task_id=?1".to_owned(),
        "UPDATE sessions SET task_id=NULL WHERE task_id=?1".to_owned(),
        "DELETE FROM tasks WHERE id=?1".to_owned(),
    ] {
        db.execute(&sql, [id])?;
    }
    super::named_posts::rewind(db)?;
    Ok(json!({"id": id, "deleted": true}))
}
