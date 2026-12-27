//! Renaming, removing and revealing a Local project (a workspace).
//!
//! - `project.rename {workspaceId, name}`: the display name only; the folder keeps its name.
//! - `project.remove {workspaceId}`: forgets the project in Century's database, with its
//!   cards, sessions and everything that belongs to them. Files on disk are never touched.
//!   Refused while one of its sessions runs, while a Space on this device uses the project
//!   as its folder (leave the Space first), and for the sample project.
//! - `project.reveal {workspaceId}`: shows the project folder in Finder / Explorer.

use super::{by_id, field, required, Result, WORKSPACES};
use rusqlite::{Connection, OptionalExtension};
use serde_json::{json, Value};
use std::path::Path;

pub(super) const NAME_LIMIT: usize = 120;
pub(super) const SAMPLE_RENAME: &str = "The sample project belongs to the recorded example and keeps its name.";
pub(super) const SAMPLE_REMOVE: &str = "The sample project belongs to the recorded example and stays available.";

fn workspace(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "workspaceId", 160)?;
    by_id(db, WORKSPACES, id).map_err(|_| "This project no longer exists.".into())
}

pub(super) fn rename(db: &Connection, p: &Value) -> Result<Value> {
    let ws = workspace(db, p)?;
    if ws["sample"] == true {
        return Err(SAMPLE_RENAME.into());
    }
    let name = p
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .ok_or("Enter a name for this project.")?;
    if name.chars().count() > NAME_LIMIT {
        return Err(format!("Use at most {NAME_LIMIT} characters for a project name.").into());
    }
    if name.chars().any(char::is_control) {
        return Err("A project name must fit on one line.".into());
    }
    let id = field(&ws, "id");
    db.execute("UPDATE workspaces SET name=?2 WHERE id=?1", [id, name])?;
    by_id(db, WORKSPACES, id)
}

/// Removes the workspace row and every row that references it, its cards or its sessions,
/// in the caller's transaction (foreign keys on). Answers `sessionIds` too, so the desktop
/// can close their terminals; the controller drops that field from the reply.
pub(super) fn remove(db: &Connection, p: &Value) -> Result<Value> {
    let ws = workspace(db, p)?;
    if ws["sample"] == true {
        return Err(SAMPLE_REMOVE.into());
    }
    let id = field(&ws, "id").to_owned();
    let running: Vec<String> = db
        .prepare(
            "SELECT name FROM sessions WHERE workspace_id=?1 AND status IN ('starting','working','waiting')
             AND id NOT IN (SELECT session_id FROM deleted_sessions) ORDER BY name COLLATE NOCASE, id",
        )?
        .query_map([&id], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    if !running.is_empty() {
        return Err(format!("Stop the running sessions first: {}.", running.join(", ")).into());
    }
    let space: Option<String> = db
        .query_row(
            "SELECT name FROM local_spaces WHERE workspace_id=?1 ORDER BY onboarded_at LIMIT 1",
            [&id],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(space) = space {
        return Err(format!(
            "This project is the folder of the Space \"{space}\" on this device. Leave the Space first (Space settings > Leave Space)."
        )
        .into());
    }
    let sessions: Vec<String> = db
        .prepare("SELECT id FROM sessions WHERE workspace_id=?1 AND id NOT IN (SELECT session_id FROM deleted_sessions) ORDER BY id")?
        .query_map([&id], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;

    // The same cleanup as `task.delete`, for every card and session of the project at once.
    // Rows pointing at messages go first, then the messages, then rows pointing at cards and
    // sessions, then the cards, sessions, stages and the project. card_*, team_relay_rooms,
    // local_space_channels and team_revocations cascade; the search index follows through
    // its AFTER DELETE triggers on tasks and messages.
    const T: &str = "(SELECT id FROM tasks WHERE workspace_id=?1)";
    const S: &str = "(SELECT id FROM sessions WHERE workspace_id=?1)";
    const M: &str = "(SELECT id FROM messages WHERE task_id IN (SELECT id FROM tasks WHERE workspace_id=?1))";
    for sql in [
        // A post of this project's agent on another project's card keeps its text, unattributed.
        format!("UPDATE messages SET session_id=NULL WHERE session_id IN {S} AND task_id NOT IN {T}"),
        format!("UPDATE messages SET recipient_id=NULL WHERE recipient_id IN {S} AND task_id NOT IN {T}"),
        format!("DELETE FROM project_inputs WHERE workspace_id=?1 OR task_id IN {T} OR session_id IN {S}
            OR question_id IN {M} OR answer_id IN {M}"),
        format!("DELETE FROM handoffs WHERE task_id IN {T} OR session_id IN {S} OR message_id IN {M}"),
        format!("DELETE FROM board_deliveries WHERE message_id IN {M} OR session_id IN {S}"),
        format!("DELETE FROM team_seen WHERE task_id IN {T} OR message_id IN {M}"),
        format!("UPDATE messages SET reply_to=NULL WHERE reply_to IN {M}"),
        format!("DELETE FROM card_proposal_items WHERE proposal_id IN (SELECT id FROM agent_prompts WHERE task_id IN {T} OR session_id IN {S})"),
        format!("DELETE FROM agent_prompts WHERE task_id IN {T} OR session_id IN {S}"),
        format!("DELETE FROM messages WHERE task_id IN {T}"),
        format!("DELETE FROM requests WHERE task_id IN {T} OR session_id IN {S}"),
        format!("DELETE FROM logs WHERE session_id IN {S}"),
        format!("DELETE FROM provider_task_plans WHERE task_id IN {T} OR session_id IN {S}"),
        format!("DELETE FROM provider_turn_usage WHERE session_id IN {S}"),
        format!("DELETE FROM provider_quota_windows WHERE session_id IN {S}"),
        format!("DELETE FROM provider_import_sources WHERE session_id IN {S}"),
        format!("DELETE FROM provider_import_usage WHERE session_id IN {S}"),
        format!("DELETE FROM room_grants WHERE task_id IN {T} OR session_id IN {S}"),
        format!("DELETE FROM team_revocations WHERE task_id IN {T} OR session_id IN {S}"),
        format!("DELETE FROM team_links WHERE task_id IN {T} OR session_id IN {S}"),
        format!("DELETE FROM task_participants WHERE task_id IN {T} OR session_id IN {S}"),
        format!("DELETE FROM ideas WHERE assigned_task_id IN {T}"),
        format!("DELETE FROM read_marks WHERE task_id IN {T}"),
        format!("DELETE FROM named_posts WHERE task_id IN {T}"),
        format!("DELETE FROM deleted_sessions WHERE session_id IN {S}"),
        format!("DELETE FROM session_worktrees WHERE session_id IN {S}"),
        format!("DELETE FROM session_settings WHERE session_id IN {S}"),
        format!("DELETE FROM team_proxies WHERE id IN {S}"),
        format!("DELETE FROM team_host_proxies WHERE id IN {S}"),
        format!("UPDATE sessions SET task_id=NULL WHERE task_id IN {T}"),
        "DELETE FROM sessions WHERE workspace_id=?1".to_owned(),
        "DELETE FROM tasks WHERE workspace_id=?1".to_owned(),
        "DELETE FROM project_stages WHERE workspace_id=?1".to_owned(),
        "DELETE FROM workspaces WHERE id=?1".to_owned(),
    ] {
        db.execute(&sql, [&id])?;
    }
    super::named_posts::rewind(db)?;
    Ok(json!({
        "removed": true,
        "workspaceId": id,
        "path": ws["path"],
        "sessionIds": sessions,
    }))
}

/// The folder of a project, checked: a folderless project or a missing folder is an error.
pub(super) fn folder(db: &Connection, p: &Value) -> Result<std::path::PathBuf> {
    let ws = workspace(db, p)?;
    let path = field(&ws, "path");
    if ws["folderless"] == true || path.is_empty() {
        return Err("This project has no folder yet. Attach a folder first.".into());
    }
    let dir = Path::new(path);
    if !dir.is_dir() {
        return Err(format!("The project folder is missing: {path}").into());
    }
    Ok(dir.canonicalize()?)
}
