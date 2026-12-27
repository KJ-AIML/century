//! Suggestions for the project memory (crate::memory has the rules and the file itself).
//!
//! `memory_suggestions` lists what the posts in this device's conversations suggest, so the page and
//! the line under a post need no scan. `state` is what the file last said: `open`, `saved` or `no`.
//!
//! - `memory.place {sessionId | workspaceId}`: the project's folder, and its Space if it has one.
//! - `memory.suggest {sessionId, taskId, fact, ref, replaces, runId?}`
//! - `memory.get {id, workspaceId}`: one that is still open.
//! - `memory.settle {workspaceId, saved, no}`: what the file says now.
use super::agent_prompts::{current_run, post};
use super::{by_id, field, new_id, now, optional, query, required, Result, SESSIONS, TASKS, WORKSPACES};
use crate::memory;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

/// Open suggestions one agent may have waiting, so a busy agent can't fill the page.
const OPEN_MAX: i64 = 3;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS memory_suggestions(
            id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, task_id TEXT NOT NULL, message_id TEXT NOT NULL,
            session_id TEXT NOT NULL, agent TEXT NOT NULL, fact TEXT NOT NULL, ref TEXT NOT NULL,
            replaces TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL);
         CREATE INDEX IF NOT EXISTS memory_suggestions_place ON memory_suggestions(workspace_id, state);",
    )?;
    Ok(())
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("memory.")
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "memory.place" => place(db, p),
        "memory.suggest" => suggest(db, p),
        "memory.get" => query(db, ROWS, "WHERE id=?1 AND workspaceId=?2 AND state='open'", [required(p, "id", 64)?, required(p, "workspaceId", 160)?])?
            .pop()
            .ok_or_else(|| "That suggestion was already answered.".into()),
        "memory.settle" => settle(db, p),
        _ => Err("Unknown project memory action.".into()),
    }
}

pub(super) fn read_only(op: &str) -> bool {
    matches!(op, "memory.place" | "memory.get")
}

const ROWS: &str = "SELECT * FROM (SELECT id,workspace_id AS workspaceId,task_id AS taskId,message_id AS messageId,
    session_id AS sessionId,agent,fact,ref,replaces,state,created_at AS createdAt FROM memory_suggestions)";

/// Open ones, and the newest answered ones so the line under a post can say what became of it.
pub(super) fn snapshot(db: &Connection) -> Result<Value> {
    Ok(json!(query(
        db,
        ROWS,
        "WHERE taskId IN (SELECT id FROM tasks) AND (state='open' OR id IN
            (SELECT id FROM memory_suggestions WHERE state<>'open' ORDER BY created_at DESC LIMIT 200)) ORDER BY createdAt, id",
        [],
    )?))
}

fn place(db: &Connection, p: &Value) -> Result<Value> {
    let workspace = match optional(p, "sessionId", 160)? {
        Some(session) => field(&by_id(db, SESSIONS, session)?, "workspaceId").to_owned(),
        None => required(p, "workspaceId", 160)?.to_owned(),
    };
    let row = by_id(db, WORKSPACES, &workspace)?;
    let path = field(&row, "path");
    let has_folder = row["folderless"] != true && row["sample"] != true && !path.trim().is_empty();
    let space: Option<String> = db
        .query_row("SELECT space_id FROM local_spaces WHERE workspace_id=?1 ORDER BY onboarded_at DESC LIMIT 1", [&workspace], |r| r.get(0))
        .optional()?;
    Ok(json!({"workspaceId": workspace, "path": has_folder.then_some(path), "spaceId": space}))
}

fn suggest(db: &Connection, p: &Value) -> Result<Value> {
    let session = by_id(db, SESSIONS, required(p, "sessionId", 160)?)?;
    current_run(&session, optional(p, "runId", 160)?)?;
    let agent = field(&session, "id");
    let on = by_id(db, TASKS, required(p, "taskId", 160)?).map_err(|_| "That card is not on this board.")?;
    if on["workspaceId"] != session["workspaceId"] {
        return Err("That card belongs to another project.".into());
    }
    let (workspace, task) = (field(&on, "workspaceId"), field(&on, "id"));
    let fact = required(p, "fact", 4 * memory::FACT_MAX)?;
    let same = query(db, ROWS, "WHERE workspaceId=?1 AND state<>'saved' AND lower(fact)=lower(?2)", [workspace, fact])?;
    if let Some(row) = same.first() {
        return if row["state"] == "no" {
            Err("The owner already said no to remembering that.".into())
        } else {
            Ok(json!({"id": row["id"], "status": "open", "messageId": row["messageId"]}))
        };
    }
    let open: i64 = db.query_row("SELECT count(*) FROM memory_suggestions WHERE session_id=?1 AND state='open'", [agent], |r| r.get(0))?;
    if open >= OPEN_MAX {
        return Err(format!("{OPEN_MAX} of your suggestions still wait for the owner. Suggest more after they are answered.").into());
    }
    let tagged = json!({"v": 1, "id": new_id(), "fact": fact, "ref": p["ref"].as_str().unwrap_or(""), "replaces": p["replaces"].as_str().unwrap_or("")});
    let saved = post(db, task, Some(agent), "", &memory::suggestion_body(field(&session, "name"), &tagged))?;
    record(db, &saved)?;
    Ok(json!({"id": tagged["id"], "status": "open", "messageId": saved["id"]}))
}

/// A post from another device's agent that suggests a note.
pub(super) fn on_imported(db: &Connection, message: &Value) -> Result<()> {
    record(db, message)
}

fn record(db: &Connection, message: &Value) -> Result<()> {
    // Only agents suggest. A person adds a note with a click.
    let (Some(session), Some(s)) = (message["sessionId"].as_str(), memory::suggestion(field(message, "body"))) else { return Ok(()) };
    let task = field(message, "taskId");
    db.execute(
        "INSERT OR IGNORE INTO memory_suggestions(id,workspace_id,task_id,message_id,session_id,agent,fact,ref,replaces,created_at)
         SELECT ?1,t.workspace_id,t.id,?3,?4,?5,?6,?7,?8,?9 FROM tasks t WHERE t.id=?2",
        params![field(&s, "id"), task, field(message, "id"), session, field(message, "author"), field(&s, "fact"), field(&s, "ref"),
            field(&s, "replaces"), message["createdAt"].as_i64().unwrap_or_else(now)],
    )?;
    Ok(())
}

fn settle(db: &Connection, p: &Value) -> Result<Value> {
    let workspace = required(p, "workspaceId", 160)?;
    let mut changed = 0;
    for (list, state) in [("saved", "saved"), ("no", "no")] {
        for id in p[list].as_array().into_iter().flatten().filter_map(Value::as_str) {
            changed += db.execute(
                "UPDATE memory_suggestions SET state=?3 WHERE id=?1 AND workspace_id=?2 AND state='open'",
                params![id, workspace, state],
            )?;
        }
    }
    Ok(json!(changed))
}
