//! Context care (crate::context_care): each agent's context meter (display only: the CLIs
//! compact themselves), "stopped because its context is full", and the handoff summary a session
//! the owner restarted reads.
//!
//! Ops:
//! - `context.report {sessionId, payload | pct, used, window, source}`: a reading. `payload` is
//!   Claude Code's statusLine JSON (`century-board status-line`).
//! - `context.state {sessionId, state, reason}`: '' | restarting | full | limit (its plan ran out), or `restarted` (back to
//!   '' and the restart counted).
//! - `context.handoff.set {sessionId, body}` (Century), `context.handoff.read {sessionId}` (the
//!   fresh session, `century-board handoff`, marks it read), `context.handoff.get {sessionId}`.
//! - `context.summary {sessionId}`: a handoff Century writes from the board.
//! - `context.facts {}`: what the watcher needs about every agent Century runs.
use super::{by_id, field, now, optional, query, required, Result, SESSIONS};
use crate::context_care as care;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS session_context (
            session_id TEXT PRIMARY KEY,
            pct REAL,
            used INTEGER,
            window INTEGER,
            source TEXT NOT NULL DEFAULT '',
            reported_at INTEGER NOT NULL DEFAULT 0,
            state TEXT NOT NULL DEFAULT '',
            reason TEXT NOT NULL DEFAULT '',
            state_at INTEGER NOT NULL DEFAULT 0,
            restarts INTEGER NOT NULL DEFAULT 0,
            handoff TEXT NOT NULL DEFAULT '',
            handoff_at INTEGER NOT NULL DEFAULT 0,
            handoff_pending INTEGER NOT NULL DEFAULT 0
        );",
    )?;
    Ok(())
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("context.")
}

pub(super) fn read_only(op: &str) -> bool {
    matches!(op, "context.facts" | "context.summary" | "context.handoff.get" | "context.get")
}

const STATES: [&str; 4] = ["", "restarting", "full", "limit"];
use crate::context_care::HANDOFF_LIMIT;

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "context.report" => {
            let id = required(p, "sessionId", 160)?;
            by_id(db, SESSIONS, id)?;
            let (meter, source) = if p["payload"].is_object() {
                super::claude_usage::note(db, &p["payload"])?;
                (care::from_statusline(&p["payload"]), "statusline")
            } else {
                let source = optional(p, "source", 24)?.unwrap_or("screen");
                let meter = match p["pct"].as_f64() {
                    Some(pct) => Some(care::Meter { pct: pct.clamp(0.0, 100.0), used: p["used"].as_i64(), window: p["window"].as_i64() }),
                    None => care::from_tokens(p["used"].as_i64(), p["window"].as_i64()),
                };
                (meter, source)
            };
            let Some(m) = meter else { return Ok(json!({"sessionId": id, "recorded": false})) };
            db.execute(
                "INSERT INTO session_context(session_id,pct,used,window,source,reported_at) VALUES(?1,?2,?3,?4,?5,?6)
                 ON CONFLICT(session_id) DO UPDATE SET pct=excluded.pct,used=coalesce(excluded.used,used),
                   window=coalesce(excluded.window,window),source=excluded.source,reported_at=excluded.reported_at",
                params![id, m.pct, m.used, m.window, source, now()],
            )?;
            Ok(json!({"sessionId": id, "recorded": true, "pct": m.pct}))
        }
        "context.state" => {
            let id = required(p, "sessionId", 160)?;
            by_id(db, SESSIONS, id)?;
            let state = p["state"].as_str().ok_or("Missing state.")?;
            let reason: String = p["reason"].as_str().unwrap_or("").chars().take(300).collect();
            let at = now();
            if state == "restarted" {
                // A fresh session: its old reading no longer applies.
                db.execute(
                    "INSERT INTO session_context(session_id,restarts,state_at) VALUES(?1,1,?2)
                     ON CONFLICT(session_id) DO UPDATE SET state='',reason='',state_at=?2,restarts=restarts+1,pct=NULL,used=NULL",
                    params![id, at],
                )?;
            } else if STATES.contains(&state) {
                db.execute(
                    "INSERT INTO session_context(session_id,state,reason,state_at) VALUES(?1,?2,?3,?4)
                     ON CONFLICT(session_id) DO UPDATE SET state=excluded.state,reason=excluded.reason,state_at=excluded.state_at",
                    params![id, state, reason, at],
                )?;
            } else {
                return Err("Unknown context state.".into());
            }
            row(db, id)
        }
        "context.handoff.set" => {
            let id = required(p, "sessionId", 160)?;
            by_id(db, SESSIONS, id)?;
            let body = p["body"].as_str().map(str::trim).filter(|b| !b.is_empty()).ok_or("Write the handoff summary.")?;
            if body.len() > HANDOFF_LIMIT {
                return Err(format!("Keep the handoff under {HANDOFF_LIMIT} characters.").into());
            }
            db.execute(
                "INSERT INTO session_context(session_id,handoff,handoff_at,handoff_pending) VALUES(?1,?2,?3,1)
                 ON CONFLICT(session_id) DO UPDATE SET handoff=excluded.handoff,handoff_at=excluded.handoff_at,handoff_pending=1",
                params![id, body, now()],
            )?;
            Ok(json!({"sessionId": id, "saved": true}))
        }
        "context.handoff.get" | "context.handoff.read" => {
            let id = required(p, "sessionId", 160)?;
            by_id(db, SESSIONS, id)?;
            let found: Option<(String, i64, bool)> = db
                .query_row(
                    "SELECT handoff,handoff_at,handoff_pending FROM session_context WHERE session_id=?1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;
            let (body, at, pending) = found.unwrap_or_default();
            if op == "context.handoff.read" && pending {
                db.execute("UPDATE session_context SET handoff_pending=0 WHERE session_id=?1", [id])?;
            }
            Ok(json!({"sessionId": id, "body": body, "at": at, "pending": pending}))
        }
        "context.get" => row(db, required(p, "sessionId", 160)?),
        "context.summary" => summary(db, required(p, "sessionId", 160)?),
        "context.facts" => facts(db),
        _ => Err("Unknown context action.".into()),
    }
}

/// Agents Century runs itself: its terminal agents and managed Codex runs on this device.
const CARED: &str = "s.id NOT IN (SELECT session_id FROM deleted_sessions)
    AND s.id NOT IN (SELECT id FROM team_proxies) AND s.id NOT IN (SELECT id FROM team_host_proxies)
    AND (s.mode='managed' OR (s.mode='linked' AND (
        coalesce((SELECT runner FROM session_settings c WHERE c.session_id=s.id),'')='in_app'
        OR (coalesce((SELECT runner FROM session_settings c WHERE c.session_id=s.id),'')=''
            AND s.locator LIKE '% · in Century · %'))))";

fn row(db: &Connection, id: &str) -> Result<Value> {
    Ok(query(
        db,
        "SELECT session_id AS sessionId,pct,used,window,source,reported_at AS reportedAt,state,reason,state_at AS stateAt,
            restarts,handoff_pending AS handoffPending FROM session_context",
        "WHERE session_id=?1",
        [id],
    )?
    .into_iter()
    .next()
    .unwrap_or_else(|| json!({"sessionId": id})))
}

fn facts(db: &Connection) -> Result<Value> {
    let rows = query(
        db,
        &format!(
            "SELECT s.id,s.name,s.provider,s.mode,s.status,s.run_id AS runId,
                coalesce(c.state,'') AS state,coalesce(c.state_at,0) AS stateAt,
                (SELECT started_at FROM session_listening l WHERE l.session_id=s.id AND l.until>?1) AS listeningSince
             FROM sessions s LEFT JOIN session_context c ON c.session_id=s.id WHERE {CARED}"
        ),
        "",
        [now()],
    )?;
    let mut sessions = Value::Array(rows);
    super::agent_activity::annotate(db, &mut sessions)?;
    Ok(sessions)
}

fn summary(db: &Connection, id: &str) -> Result<Value> {
    let session = by_id(db, SESSIONS, id)?;
    let cards = query(
        db,
        "SELECT t.id,t.title FROM task_participants p JOIN tasks t ON t.id=p.task_id",
        "WHERE p.session_id=?1 AND t.archived_at IS NULL ORDER BY t.updated_at DESC LIMIT 12",
        [id],
    )?;
    let recent = query(
        db,
        "SELECT seq,author,kind,body FROM messages",
        "WHERE task_id IN (SELECT task_id FROM task_participants WHERE session_id=?1)
         AND seq IN (SELECT seq FROM messages WHERE task_id IN (SELECT task_id FROM task_participants WHERE session_id=?1)
            ORDER BY seq DESC LIMIT 20) ORDER BY seq",
        [id],
    )?;
    let mut inbox = super::collaboration::inbox(db, &json!({"sessionId": id}))?;
    let open: Vec<Value> = inbox
        .as_array_mut()
        .map(std::mem::take)
        .unwrap_or_default()
        .into_iter()
        .filter(|m| m["handled"] != true)
        .collect();
    let body = care::handoff_summary(field(&session, "name"), &cards, &recent, &open);
    Ok(json!({"sessionId": id, "body": body}))
}

/// `context` on every session that has a reading or a care state, for the meter and chips.
pub(super) fn annotate(db: &Connection, sessions: &mut Value) -> Result<()> {
    let rows = query(
        db,
        "SELECT session_id AS id,pct,used,window,source,reported_at AS reportedAt,state,reason,state_at AS stateAt,restarts
         FROM session_context",
        "WHERE pct IS NOT NULL OR state<>''",
        [],
    )?;
    let by_id: std::collections::HashMap<String, Value> = rows.into_iter().map(|r| (field(&r, "id").to_owned(), r)).collect();
    for s in sessions.as_array_mut().into_iter().flatten() {
        let id = field(s, "id").to_owned();
        let Some(mut c) = by_id.get(&id).cloned() else { continue };
        if let Some(o) = c.as_object_mut() {
            o.remove("id");
        }
        s["context"] = c;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::store::Store;
    use serde_json::{json, Value};

    fn setup() -> (tempfile::TempDir, Store, String, String) {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("board.db")).unwrap();
        let folder = dir.path().join("ws");
        std::fs::create_dir_all(&folder).unwrap();
        let ws = store.apply("workspace.create", json!({"name":"W","path":folder.to_string_lossy()})).unwrap();
        let cal = store
            .apply("session.create", json!({"workspaceId":ws["id"],"name":"Cal","provider":"Claude","mode":"linked","locator":"Claude · in Century · /x"}))
            .unwrap();
        let task = store.apply("task.create", json!({"workspaceId":ws["id"],"title":"#general"})).unwrap();
        store.apply("task.participate", json!({"taskId":task["id"],"sessionId":cal["id"],"joined":true})).unwrap();
        (dir, store, cal["id"].as_str().unwrap().to_owned(), task["id"].as_str().unwrap().to_owned())
    }

    fn session(store: &Store, id: &str) -> Value {
        let snap = store.apply("snapshot", json!({})).unwrap();
        snap["sessions"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap().clone()
    }

    #[test]
    fn a_statusline_reading_reaches_the_session_meter() {
        let (_d, store, cal, _) = setup();
        assert!(session(&store, &cal).get("context").is_none(), "no reading, no meter");
        let payload = json!({"context_window":{"context_window_size":200000,"total_input_tokens":156000,"used_percentage":78}});
        let out = store.apply("context.report", json!({"sessionId": cal, "payload": payload})).unwrap();
        assert_eq!(out["pct"], 78.0);
        let c = &session(&store, &cal)["context"];
        assert_eq!((c["pct"].as_f64(), c["source"].as_str(), c["window"].as_i64()), (Some(78.0), Some("statusline"), Some(200000)));
        // Before the first message Claude sends no figure: nothing is recorded.
        let none = store.apply("context.report", json!({"sessionId": cal, "payload": {"context_window":{"used_percentage":null}}})).unwrap();
        assert_eq!(none["recorded"], false);
        assert!(store.apply("context.report", json!({"sessionId": "nobody", "pct": 3})).is_err());
    }

    #[test]
    fn care_states_and_a_restart_are_recorded() {
        let (_d, store, cal, _) = setup();
        store.apply("context.report", json!({"sessionId": cal, "pct": 88.0, "source": "screen"})).unwrap();
        store.apply("context.state", json!({"sessionId": cal, "state": "full", "reason": "Prompt is too long"})).unwrap();
        let c = &session(&store, &cal)["context"];
        assert_eq!((c["state"].as_str(), c["reason"].as_str()), (Some("full"), Some("Prompt is too long")));
        let done = store.apply("context.state", json!({"sessionId": cal, "state": "restarted"})).unwrap();
        assert_eq!((done["state"].as_str(), done["restarts"].as_i64()), (Some(""), Some(1)));
        assert!(done["pct"].is_null(), "a fresh session's old reading is gone");
        assert!(store.apply("context.state", json!({"sessionId": cal, "state": "exploded"})).is_err());
    }

    #[test]
    fn a_restart_with_summary_keeps_the_identity_and_the_read_cursor() {
        let (_d, store, cal, task) = setup();
        let old = store.apply("message.post", json!({"taskId": task, "author": "You", "recipientId": cal, "kind": "question", "body": "@Cal first"})).unwrap();
        // The agent read up to `old` in its wait, then its context filled up.
        store.apply("session.listen", json!({"sessionId": cal, "seconds": 600, "after": old["seq"]})).unwrap();
        store.apply("context.state", json!({"sessionId": cal, "state": "full", "reason": "Prompt is too long"})).unwrap();
        // While it is down a new question arrives.
        let new = store.apply("message.post", json!({"taskId": task, "author": "You", "recipientId": cal, "kind": "question", "body": "@Cal second"})).unwrap();
        let before = store.apply("session.get", json!({"sessionId": cal})).unwrap();
        // Restart with summary (what controller/context_care.rs does to the board).
        let body = store.apply("context.summary", json!({"sessionId": cal})).unwrap()["body"].as_str().unwrap().to_owned();
        assert!(body.contains("@Cal second") && !body.contains("- #1 You (question): @Cal first"), "only what is not handled: {body}");
        store.apply("context.handoff.set", json!({"sessionId": cal, "body": body})).unwrap();
        store.apply("context.state", json!({"sessionId": cal, "state": "restarted"})).unwrap();
        let after = store.apply("session.get", json!({"sessionId": cal})).unwrap();
        assert_eq!((&after["id"], &after["name"], &after["runId"]), (&before["id"], &before["name"], &before["runId"]));
        assert_eq!(store.apply("task.members", json!({"taskId": task})).unwrap().as_array().unwrap().iter().filter(|m| m["id"] == cal.as_str()).count(), 1);
        // The fresh session's kickoff reads the inbox: the old row is handled, the new one is not.
        let inbox = store.apply("session.inbox", json!({"sessionId": cal})).unwrap();
        let flag = |id: &Value| inbox.as_array().unwrap().iter().find(|m| m["id"] == *id).unwrap()["handled"].clone();
        assert_eq!((flag(&old["id"]), flag(&new["id"])), (json!(true), json!(false)));
        assert!(session(&store, &cal).get("context").is_none(), "no reading yet after the restart");
    }

    #[test]
    fn a_handoff_is_read_once_by_the_fresh_session() {
        let (_d, store, cal, task) = setup();
        store.apply("message.post", json!({"taskId": task, "author": "You", "recipientId": cal, "kind": "question", "body": "@Cal ship the fix"})).unwrap();
        let s = store.apply("context.summary", json!({"sessionId": cal})).unwrap();
        let body = s["body"].as_str().unwrap();
        assert!(body.contains("Handoff for Cal") && body.contains("- #general") && body.contains("@Cal ship the fix"), "{body}");
        store.apply("context.handoff.set", json!({"sessionId": cal, "body": body})).unwrap();
        let first = store.apply("context.handoff.read", json!({"sessionId": cal})).unwrap();
        assert_eq!(first["pending"].as_bool(), Some(true));
        assert_eq!(store.apply("context.handoff.read", json!({"sessionId": cal})).unwrap()["pending"], false);
        assert!(store.apply("context.handoff.set", json!({"sessionId": cal, "body": "  "})).is_err());
    }
}
