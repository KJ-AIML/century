//! KJ's real use (item 14): what an agent is doing between turns, for the one status.
//!
//! - `session.listen {sessionId, seconds}` / `session.listen-end {sessionId}`: `century-board
//!   wait` records that the agent sits in its wait loop (on call, waiting for messages) and when
//!   it returns. A Claude Code terminal shows its spinner while that command runs, so the
//!   terminal's output alone made a waiting agent look "working". A wait that was killed never
//!   ends: the row expires at start + timeout (+ a little).
//! - Snapshot annotations on every session: `listening` (inside a wait now) and `awaitingReply`
//!   (the newest question addressed to it, in the last ten minutes, has no answer and the agent
//!   has posted nothing since: it is thinking / replying).
use super::*;

const AWAIT_WINDOW_MS: i64 = 10 * 60 * 1000;
const GRACE_MS: i64 = 5_000;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS session_listening (
            session_id TEXT PRIMARY KEY,
            started_at INTEGER NOT NULL,
            until INTEGER NOT NULL
        );",
    )?;
    Ok(())
}

pub(super) fn listen(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    let session = required(p, "sessionId", 160)?;
    by_id(db, SESSIONS, session)?;
    let at = now();
    if op == "session.listen" {
        let seconds = p["seconds"].as_i64().unwrap_or(30).clamp(0, 24 * 3600);
        db.execute(
            "INSERT INTO session_listening(session_id,started_at,until) VALUES(?1,?2,?3)
             ON CONFLICT(session_id) DO UPDATE SET started_at=excluded.started_at, until=excluded.until",
            params![session, at, at + seconds * 1000 + GRACE_MS],
        )?;
    } else {
        db.execute("DELETE FROM session_listening WHERE session_id=?1", [session])?;
    }
    Ok(json!({"sessionId": session, "listening": op == "session.listen"}))
}

pub(super) fn annotate(db: &Connection, sessions: &mut Value) -> Result<()> {
    let at = now();
    let listening: std::collections::HashSet<String> = query(
        db,
        "SELECT session_id AS id FROM session_listening",
        "WHERE until > ?1",
        [at],
    )?
    .into_iter()
    .map(|r| field(&r, "id").to_owned())
    .collect();
    let waiting: std::collections::HashMap<String, Value> = query(
        db,
        "SELECT q.recipient_id AS id, q.id AS messageId, q.created_at AS since FROM messages q",
        "WHERE q.kind='question' AND q.recipient_id IS NOT NULL AND q.created_at > ?1
           AND q.seq = (SELECT MAX(seq) FROM messages x WHERE x.kind='question' AND x.recipient_id=q.recipient_id)
           AND NOT EXISTS (SELECT 1 FROM messages r WHERE r.reply_to=q.id)
           AND NOT EXISTS (SELECT 1 FROM messages a WHERE a.session_id=q.recipient_id AND a.seq > q.seq)",
        [at - AWAIT_WINDOW_MS],
    )?
    .into_iter()
    .map(|r| (field(&r, "id").to_owned(), r))
    .collect();
    for session in sessions.as_array_mut().into_iter().flatten() {
        let id = field(session, "id").to_owned();
        session["listening"] = json!(listening.contains(&id));
        if let Some(q) = waiting.get(&id) {
            session["awaitingReply"] = json!({"messageId": q["messageId"], "since": q["since"]});
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::store::Store;
    use serde_json::{json, Value};

    fn session<'a>(snap: &'a Value, id: &str) -> &'a Value {
        snap["sessions"].as_array().unwrap().iter().find(|s| s["id"] == id).unwrap()
    }

    #[test]
    fn a_wait_marks_the_agent_listening_and_a_question_marks_it_replying() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("board.db")).unwrap();
        let folder = dir.path().join("ws");
        std::fs::create_dir_all(&folder).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "Century", "path": folder})).unwrap();
        let cal = store
            .apply("session.create", json!({"workspaceId": ws["id"], "provider": "Claude", "mode": "linked", "name": "Cal", "locator": "t"}))
            .unwrap()["id"].as_str().unwrap().to_owned();
        let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "#general · Century"})).unwrap();
        store.apply("task.participate", json!({"taskId": task["id"], "sessionId": cal, "joined": true})).unwrap();
        let snap = || store.apply("snapshot", json!({})).unwrap();
        assert_eq!(session(&snap(), &cal)["listening"], false);
        assert!(session(&snap(), &cal).get("awaitingReply").is_none());

        // century-board wait: listening until it returns (or its timeout passes).
        store.apply("session.listen", json!({"sessionId": cal, "seconds": 600})).unwrap();
        assert_eq!(session(&snap(), &cal)["listening"], true);
        store.apply("session.listen-end", json!({"sessionId": cal})).unwrap();
        assert_eq!(session(&snap(), &cal)["listening"], false);
        store.apply("session.listen", json!({"sessionId": cal, "seconds": 0})).unwrap();
        // A zero-second wait expires after the grace period only; still listening now.
        assert_eq!(session(&snap(), &cal)["listening"], true);
        assert!(store.apply("session.listen", json!({"sessionId": "nobody"})).is_err());

        // A question to Cal: replying until Cal answers it.
        let q = store.apply("message.post", json!({"taskId": task["id"], "kind": "question", "recipientId": cal, "body": "ทำไรจาร"})).unwrap();
        assert_eq!(session(&snap(), &cal)["awaitingReply"]["messageId"], q["id"]);
        store.apply("message.post", json!({"sessionId": cal, "replyTo": q["id"], "body": "Reading the board."})).unwrap();
        assert!(session(&snap(), &cal).get("awaitingReply").is_none(), "answered");
        // A note to everyone ("Ok นอนรอไปก่อนนะ") asks nothing of Cal.
        store.apply("message.post", json!({"taskId": task["id"], "kind": "note", "body": "Ok นอนรอไปก่อนนะ"})).unwrap();
        assert!(session(&snap(), &cal).get("awaitingReply").is_none());
        // Any later post by the agent also counts as its answer.
        store.apply("message.post", json!({"taskId": task["id"], "kind": "question", "recipientId": cal, "body": "status?"})).unwrap();
        assert!(session(&snap(), &cal).get("awaitingReply").is_some());
        store.apply("message.post", json!({"taskId": task["id"], "sessionId": cal, "kind": "note", "body": "All green."})).unwrap();
        assert!(session(&snap(), &cal).get("awaitingReply").is_none());
    }
}
