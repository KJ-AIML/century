use super::{by_id, expire_requests, field, now, required, Result, SESSIONS};
use rusqlite::{params, Connection};
use serde_json::{json, Value};

pub(super) const NAME_LIMIT: usize = 100;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(include_str!("session_admin.sql"))?;
    let has_runner: bool = db
        .prepare("PRAGMA table_info(session_settings)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .filter_map(std::result::Result::ok)
        .any(|name| name == "runner");
    if !has_runner {
        db.execute(
            "ALTER TABLE session_settings ADD COLUMN runner TEXT NOT NULL DEFAULT ''",
            [],
        )?;
    }
    Ok(())
}

/// Runs once the team tables exist (after `team_mirror::initialize`).
pub(super) fn run_space_agents_in_century(db: &Connection) -> Result<()> {
    // Space onboarding of earlier builds created its clean Claude / Agy / Grok / OpenCode / Pi
    // agent as a session Century only tracks ("Tracked", nothing answers @mentions). It is
    // Century's own agent, so it runs in Century's terminal like a new one does.
    db.execute(
        "INSERT INTO session_settings(session_id,runner)
         SELECT s.id,'in_app' FROM sessions s WHERE s.mode='linked' AND s.locator LIKE 'Space: %'
           AND s.provider IN ('Claude','Grok','Agy','OpenCode','Pi')
           AND s.id NOT IN (SELECT id FROM team_proxies) AND s.id NOT IN (SELECT id FROM team_host_proxies)
           AND s.id NOT IN (SELECT session_id FROM deleted_sessions)
         ON CONFLICT(session_id) DO UPDATE SET runner='in_app' WHERE runner=''",
        [],
    )?;
    Ok(())
}

/// `session.rename {sessionId,name}` changes the display name only. Earlier posts
/// keep the author name they were written with.
pub(super) fn rename(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    by_id(db, SESSIONS, id)?;
    let name = p
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .ok_or("Enter a name for this session.")?;
    if name.chars().count() > NAME_LIMIT {
        return Err(format!("Use at most {NAME_LIMIT} characters for a session name.").into());
    }
    if name.chars().any(char::is_control) {
        return Err("A session name must fit on one line.".into());
    }
    db.execute("UPDATE sessions SET name=?2 WHERE id=?1", params![id, name])?;
    by_id(db, SESSIONS, id)
}

/// `session.worktree {sessionId,path,branch}` records the git worktree a session runs in.
/// The desktop creates the worktree first; this only remembers where it is.
pub(super) fn worktree(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    by_id(db, SESSIONS, id)?;
    let path = required(p, "path", 4096)?;
    let branch = required(p, "branch", 255)?;
    db.execute(
        "INSERT INTO session_worktrees(session_id,path,branch,created_at) VALUES(?1,?2,?3,?4)
         ON CONFLICT(session_id) DO UPDATE SET path=?2,branch=?3",
        params![id, path, branch, now()],
    )?;
    by_id(db, SESSIONS, id)
}

/// `session.worktree.clear {sessionId}` removes the worktree link after it has been removed from disk.
pub(super) fn clear_worktree(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    by_id(db, SESSIONS, id)?;
    db.execute("DELETE FROM session_worktrees WHERE session_id=?1", [id])?;
    by_id(db, SESSIONS, id)
}

/// A model or effort value as it may appear on a provider's command line:
/// letters, digits, `.`, `_`, `-`, `:` and `/`; empty means the provider default.
pub(super) fn launch_token(value: &str) -> bool {
    value.len() <= 80
        && value.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':' | '/'))
}

/// `session.configure {sessionId, model?, effort?, runner?}` stores what a terminal agent
/// starts with and how Century launches it. Omitted fields keep their existing value.
pub(super) fn configure(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    let existing = by_id(db, SESSIONS, id)?;
    let model = match p.get("model") {
        Some(v) => v.as_str().unwrap_or("").trim().to_owned(),
        None => existing["model"].as_str().unwrap_or("").to_owned(),
    };
    let effort = match p.get("effort") {
        Some(v) => v.as_str().unwrap_or("").trim().to_owned(),
        None => existing["effort"].as_str().unwrap_or("").to_owned(),
    };
    let runner = match p.get("runner") {
        Some(v) => v.as_str().unwrap_or("").trim().to_owned(),
        None => existing["runner"].as_str().unwrap_or("").to_owned(),
    };
    if !launch_token(&model) || !launch_token(&effort) {
        return Err("Choose a model and effort from the provider's list.".into());
    }
    if !matches!(runner.as_str(), "" | "in_app" | "native" | "external") {
        return Err("Unsupported session runner.".into());
    }
    db.execute(
        "INSERT INTO session_settings(session_id,model,effort,runner) VALUES(?1,?2,?3,?4)
         ON CONFLICT(session_id) DO UPDATE SET model=?2,effort=?3,runner=?4",
        params![id, model, effort, runner],
    )?;
    by_id(db, SESSIONS, id)
}

/// `session.delete {sessionId}` removes a session from every roster and task.
/// Its posts, transcript and usage history remain readable on their cards.
/// The caller stops a live managed run first.
pub(super) fn delete(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    let session = by_id(db, SESSIONS, id)?;
    if session["mode"] == "sample" {
        return Err("Sample sessions belong to the recorded example and stay available.".into());
    }
    // A mirrored agent of another device that a channel room still lists cannot be deleted
    // here: it would vanish from the lists (and from @mentions) while it is still in the room.
    if super::team_mirror::listed_by_a_room(db, id)? {
        let device: String = db
            .query_row("SELECT device FROM team_proxies WHERE id=?1", [id], |r| r.get(0))
            .unwrap_or_else(|_| "another device".into());
        return Err(format!(
            "{} runs on {device} and is still in one of your channels, so it stays here. \
             It leaves when {device} removes it from the channel.",
            field(&session, "name")
        )
        .into());
    }
    let run = field(&session, "runId");
    expire_requests(db, id, run)?;
    db.execute(
        "UPDATE board_deliveries SET state='inbox' WHERE session_id=?1 AND state='queued'",
        [id],
    )?;
    db.execute("DELETE FROM task_participants WHERE session_id=?1", [id])?;
    db.execute(
        "UPDATE sessions SET status='stopped',updated_at=?2 WHERE id=?1",
        params![id, now()],
    )?;
    db.execute(
        "INSERT OR IGNORE INTO deleted_sessions(session_id,deleted_at) VALUES(?1,?2)",
        params![id, now()],
    )?;
    Ok(json!({"id": id, "deleted": true}))
}
