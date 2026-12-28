//! KJ's real use (item 14): what an agent is doing between turns, for the one status.
//!
//! - `session.listen {sessionId, seconds}` / `session.listen-end {sessionId}`: `century-board
//!   wait` records that the agent sits in its wait loop (on call, waiting for messages) and when
//!   it returns. A Claude Code terminal shows its spinner while that command runs, so the
//!   terminal's output alone made a waiting agent look "working". A wait that was killed never
//!   ends: the row expires at start + timeout (+ a little).
//! - Snapshot annotations on every session: `listening` (inside a wait now) and `awaitingReply`
//!   (the newest question addressed to it, in the last ten minutes, has no answer and the agent
//!   has posted nothing since: it is thinking / replying). `readSeq`: the newest post its
//!   `century-board wait` went past, so the owner's post can say "Seen" (ui/views.js).
//! - On-call wake (KJ's real use, 2026-12-22: Claude-Mac ended its turn after 30 min of waits
//!   and never saw #1584): `session.oncall` lists, per terminal agent, the inbox rows it has not
//!   handled yet (`pending`: not past its wait cursor, not replied to, nothing posted on that
//!   card since) and whether it sits in a wait; controller/oncall_wake.rs types one fixed line
//!   into an idle in-app terminal. `session.idle {sessionIds}` records which in-app terminals
//!   are output-quiet, so a quiet agent is never "Thinking / replying…" (here and in the Space
//!   heartbeat); the set is rewritten only when it changes and cleared by `startup.reconcile`.
use super::*;

pub(super) const AWAIT_WINDOW_MS: i64 = 10 * 60 * 1000;
const GRACE_MS: i64 = 5_000;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS session_listening (
            session_id TEXT PRIMARY KEY,
            started_at INTEGER NOT NULL,
            until INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS session_read_cursor (
            session_id TEXT PRIMARY KEY,
            after INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS session_idle (
            session_id TEXT PRIMARY KEY,
            since INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS messages_reply ON messages(reply_to) WHERE reply_to IS NOT NULL;",
    )?;
    // The waiting `century-board` process: a wait killed by an interrupt (Esc in the CLI)
    // never says it ended; the desk sees its process gone and ends it (oncall_wake.rs).
    if !db.prepare("SELECT 1 FROM pragma_table_info('session_listening') WHERE name='pid'")?.exists([])? {
        db.execute_batch("ALTER TABLE session_listening ADD COLUMN pid INTEGER")?;
    }
    Ok(())
}

/// Only inbox rows this recent can wake an agent or show as missed.
pub(super) const PENDING_WINDOW_MS: i64 = 24 * 3600 * 1000;

pub(super) fn read_only(op: &str) -> bool {
    op == "session.oncall"
}

/// Per terminal agent with unhandled inbox rows of its current run: `seq` (the newest), `since`
/// (the oldest one's time), `count` and `byPerson` (1 when a person wrote one of them). A row is
/// handled when the agent's wait cursor went past it, it replied to it, or it posted on that card
/// after it.
pub(super) fn pending(db: &Connection) -> Result<Vec<Value>> {
    query(
        db,
        "SELECT d.session_id AS sessionId, MAX(m.seq) AS seq, MIN(m.created_at) AS since, count(*) AS count,
                MAX(m.session_id IS NULL) AS byPerson
         FROM board_deliveries d JOIN sessions s ON s.id=d.session_id AND s.run_id=d.run_id
         JOIN messages m ON m.id=d.message_id
         LEFT JOIN session_read_cursor c ON c.session_id=d.session_id",
        "WHERE d.state='inbox' AND s.mode='linked' AND m.created_at > ?1
           AND m.seq > coalesce(c.after, 0)
           AND m.session_id IS NOT d.session_id
           AND NOT EXISTS (SELECT 1 FROM messages r WHERE r.reply_to=m.id AND r.session_id=d.session_id)
           AND NOT EXISTS (SELECT 1 FROM messages a WHERE a.task_id=m.task_id AND a.session_id=d.session_id AND a.seq>m.seq)
           AND NOT EXISTS (SELECT 1 FROM handoffs h WHERE h.message_id=m.id AND h.delivery IN ('pending','failed'))
         GROUP BY d.session_id",
        [now() - PENDING_WINDOW_MS],
    )
}

fn listening_ids(db: &Connection) -> Result<std::collections::HashSet<String>> {
    Ok(query(db, "SELECT session_id AS id FROM session_listening", "WHERE until > ?1", [now()])?
        .into_iter()
        .map(|r| field(&r, "id").to_owned())
        .collect())
}

pub(super) fn oncall(db: &Connection) -> Result<Value> {
    let listening = listening_ids(db)?;
    let mut rows = pending(db)?;
    for row in &mut rows {
        row["listening"] = json!(listening.contains(field(row, "sessionId")));
    }
    let waits = query(db, "SELECT session_id AS sessionId, pid FROM session_listening", "WHERE until > ?1 AND pid IS NOT NULL", [now()])?;
    Ok(json!({"pending": rows, "waits": waits}))
}

/// The in-app terminals that are output-quiet now (the whole set).
pub(super) fn set_idle(db: &Connection, p: &Value) -> Result<Value> {
    let ids: Vec<&str> = p["sessionIds"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    let at = now();
    let keep = serde_json::to_string(&ids).unwrap_or_default();
    db.execute("DELETE FROM session_idle WHERE session_id NOT IN (SELECT value FROM json_each(?1))", [&keep])?;
    for id in ids {
        db.execute("INSERT OR IGNORE INTO session_idle(session_id,since) VALUES(?1,?2)", params![id, at])?;
    }
    Ok(json!(true))
}

pub(super) fn listen(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    let session = required(p, "sessionId", 160)?;
    by_id(db, SESSIONS, session)?;
    let at = now();
    if op == "session.listen" {
        let seconds = p["seconds"].as_i64().unwrap_or(30).clamp(0, 24 * 3600);
        let pid = p["pid"].as_i64().filter(|n| *n > 0);
        db.execute(
            "INSERT INTO session_listening(session_id,started_at,until,pid) VALUES(?1,?2,?3,?4)
             ON CONFLICT(session_id) DO UPDATE SET started_at=excluded.started_at, until=excluded.until, pid=excluded.pid",
            params![session, at, at + seconds * 1000 + GRACE_MS, pid],
        )?;
        // Blind user 3 #5: the wait cursor outlives the agent, so after a restart its inbox can
        // say which rows it already read.
        if let Some(after) = p["after"].as_i64().filter(|n| *n >= 0) {
            db.execute(
                "INSERT INTO session_read_cursor(session_id,after) VALUES(?1,?2)
                 ON CONFLICT(session_id) DO UPDATE SET after=max(after,excluded.after)",
                params![session, after],
            )?;
        }
    } else {
        db.execute("DELETE FROM session_listening WHERE session_id=?1", [session])?;
    }
    Ok(json!({"sessionId": session, "listening": op == "session.listen"}))
}

/// Blind user 3 #5: `handled: true` on inbox rows this agent already dealt with: it replied to
/// it, or a `century-board wait` of its went past it. A restarted agent reads its inbox from the
/// top (the kickoff runs `century-board inbox`) and skips these instead of answering twice.
pub(super) fn mark_handled(db: &Connection, session: &str, rows: &mut [Value]) -> Result<()> {
    let cursor: i64 = db
        .query_row("SELECT after FROM session_read_cursor WHERE session_id=?1", [session], |r| r.get(0))
        .optional()?
        .unwrap_or(0);
    let mut replied = db.prepare("SELECT 1 FROM messages WHERE reply_to=?1 AND session_id=?2 LIMIT 1")?;
    for row in rows {
        let seq = row["seq"].as_i64().unwrap_or(0);
        let handled = seq <= cursor || replied.exists(params![field(row, "id"), session])?;
        row["handled"] = json!(handled);
    }
    Ok(())
}

/// Blind user 3 #4: what each of this device's agents is doing, for its Space heartbeat, so the
/// other devices can say it too (they cannot see its `century-board wait`): `activity`
/// ("listening" in a wait, "replying" to an unanswered question, else absent) and
/// `lastActiveAt` (its newest post). Both change only when the agent does something, so an
/// idle Space keeps the same presence fingerprint.
pub(super) fn share(db: &Connection, agents: &mut [Value]) -> Result<()> {
    let ids: Vec<Value> = agents.iter().map(|a| json!({"id": a["id"]})).collect();
    let mut rows = Value::Array(ids);
    annotate(db, &mut rows)?;
    let mut last = db.prepare("SELECT MAX(created_at) FROM messages WHERE session_id=?1")?;
    for (agent, row) in agents.iter_mut().zip(rows.as_array().into_iter().flatten()) {
        let activity = if row.get("awaitingReply").is_some() {
            "replying"
        } else if row["listening"] == true {
            "listening"
        } else {
            ""
        };
        if !activity.is_empty() {
            agent["activity"] = json!(activity);
        }
        let id = agent["id"].as_str().unwrap_or_default().to_owned();
        if let Some(at) = last.query_row([&id], |r| r.get::<_, Option<i64>>(0))? {
            agent["lastActiveAt"] = json!(at);
        }
    }
    Ok(())
}

pub(super) fn annotate(db: &Connection, sessions: &mut Value) -> Result<()> {
    let at = now();
    let listening = listening_ids(db)?;
    let idle: std::collections::HashSet<String> = query(db, "SELECT session_id AS id FROM session_idle", "", [])?
        .into_iter()
        .map(|r| field(&r, "id").to_owned())
        .collect();
    let read: std::collections::HashMap<String, Value> = query(db, "SELECT session_id AS id, after FROM session_read_cursor", "", [])?
        .into_iter()
        .map(|r| (field(&r, "id").to_owned(), r["after"].clone()))
        .collect();
    let pending: std::collections::HashMap<String, Value> =
        pending(db)?.into_iter().map(|r| (field(&r, "sessionId").to_owned(), r)).collect();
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
        if let Some(after) = read.get(&id) {
            session["readSeq"] = after.clone();
        }
        // A quiet terminal outside a wait is idle, not thinking (2026-12-22: Claude-Mac showed
        // "Thinking / replying…" for minutes while it sat at its prompt).
        if let Some(q) = waiting.get(&id).filter(|_| !idle.contains(&id)) {
            session["awaitingReply"] = json!({"messageId": q["messageId"], "since": q["since"]});
        }
        // Unhandled inbox rows: a native terminal Century cannot type into shows Needs you.
        if let Some(p) = pending.get(&id) {
            session["pendingInbox"] = json!({"seq": p["seq"], "since": p["since"], "count": p["count"]});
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
        // The newest post a wait went past; an older cursor never takes it back.
        assert!(session(&snap(), &cal).get("readSeq").is_none());
        for after in [7, 3] {
            store.apply("session.listen", json!({"sessionId": cal, "seconds": 0, "after": after})).unwrap();
            assert_eq!(session(&snap(), &cal)["readSeq"], 7);
        }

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

    #[test]
    fn a_restarted_agent_sees_what_it_already_handled() {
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
        let ask = |body: &str| store.apply("message.post", json!({"taskId": task["id"], "kind": "question", "recipientId": cal, "body": body})).unwrap();
        let answered = ask("list the files");
        store.apply("message.post", json!({"sessionId": cal, "replyTo": answered["id"], "body": "docs/ and rules/."})).unwrap();
        let read = ask("what OS are you on?");
        // The agent's wait went past message N (it read it), then Century quit.
        store.apply("session.listen", json!({"sessionId": cal, "seconds": 600, "after": read["seq"]})).unwrap();
        store.apply("session.listen", json!({"sessionId": cal, "seconds": 600, "after": 0})).unwrap();
        let fresh = ask("while you were away");
        // Restart: the kickoff reads the inbox without a cursor.
        let inbox = store.apply("session.inbox", json!({"sessionId": cal})).unwrap();
        let flag = |id: &Value| inbox.as_array().unwrap().iter().find(|m| m["id"] == *id).unwrap()["handled"].clone();
        assert_eq!(flag(&answered["id"]), true, "it replied");
        assert_eq!(flag(&read["id"]), true, "its wait cursor went past it (and never moves back)");
        assert_eq!(flag(&fresh["id"]), false, "new since the restart");
        let after = store.apply("session.inbox", json!({"sessionId": cal, "after": read["seq"]})).unwrap();
        assert_eq!(after.as_array().unwrap().len(), 1);
        assert_eq!(after[0]["handled"], false);
    }

    #[test]
    fn oncall_lists_unhandled_inbox_rows_and_a_quiet_terminal_is_not_replying() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("board.db")).unwrap();
        let folder = dir.path().join("ws");
        std::fs::create_dir_all(&folder).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "Century", "path": folder})).unwrap();
        let mk = |name: &str| store
            .apply("session.create", json!({"workspaceId": ws["id"], "provider": "Claude", "mode": "linked", "name": name, "locator": "t"}))
            .unwrap()["id"].as_str().unwrap().to_owned();
        let (cal, eh) = (mk("Cal"), mk("Eh"));
        let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "#general · Century"})).unwrap();
        for id in [&cal, &eh] {
            store.apply("task.participate", json!({"taskId": task["id"], "sessionId": id, "joined": true})).unwrap();
        }
        let oncall = || store.apply("session.oncall", json!({})).unwrap();
        let mine = |v: &Value| v["pending"].as_array().unwrap().iter().find(|r| r["sessionId"] == cal.as_str()).cloned();
        assert!(mine(&oncall()).is_none());
        // The 2026-12-22 shape: Cal's wait went past #N, then ended; Eh asks Cal.
        let old = store.apply("message.post", json!({"taskId": task["id"], "sessionId": eh, "kind": "question", "recipientId": cal, "body": "@Cal first"})).unwrap();
        store.apply("session.listen", json!({"sessionId": cal, "seconds": 600, "after": old["seq"]})).unwrap();
        store.apply("session.listen-end", json!({"sessionId": cal})).unwrap();
        assert!(mine(&oncall()).is_none(), "its wait cursor went past it");
        let q = store.apply("message.post", json!({"taskId": task["id"], "sessionId": eh, "kind": "question", "recipientId": cal, "body": "@Cal is the Mac connected?"})).unwrap();
        let row = mine(&oncall()).expect("unhandled");
        assert_eq!((row["seq"].clone(), row["listening"].clone(), row["count"].clone()), (q["seq"].clone(), json!(false), json!(1)));
        assert_eq!(row["since"], q["createdAt"]);
        let snap = || store.apply("snapshot", json!({})).unwrap();
        assert_eq!(session(&snap(), &cal)["pendingInbox"]["seq"], q["seq"]);
        // In a wait: listed as listening (no wake).
        store.apply("session.listen", json!({"sessionId": cal, "seconds": 600})).unwrap();
        assert_eq!(mine(&oncall()).unwrap()["listening"], true);
        store.apply("session.listen-end", json!({"sessionId": cal})).unwrap();

        // Status truth: a question it has not answered is "replying" only while its terminal is busy.
        assert!(session(&snap(), &cal).get("awaitingReply").is_some());
        store.apply("session.idle", json!({"sessionIds": [cal]})).unwrap();
        assert!(session(&snap(), &cal).get("awaitingReply").is_none(), "quiet terminal: idle, not thinking");
        let info = |store: &Store| store.apply("snapshot", json!({})).unwrap();
        assert!(session(&info(&store), &eh).get("awaitingReply").is_none());
        store.apply("session.idle", json!({"sessionIds": []})).unwrap();
        assert!(session(&snap(), &cal).get("awaitingReply").is_some(), "busy again (the wake made it work)");
        store.apply("session.idle", json!({"sessionIds": [cal]})).unwrap();
        store.apply("startup.reconcile", json!({})).unwrap();
        assert!(session(&snap(), &cal).get("awaitingReply").is_some(), "a new process knows no quiet terminals");

        // Handled: it replied.
        store.apply("message.post", json!({"sessionId": cal, "replyTo": q["id"], "body": "Yes."})).unwrap();
        assert!(mine(&oncall()).is_none());
        assert!(session(&snap(), &cal).get("pendingInbox").is_none());
        // Handled: it posted on that card after a person's post to everyone.
        let note = store.apply("message.post", json!({"taskId": task["id"], "kind": "note", "body": "Status, anyone?"})).unwrap();
        assert_eq!(mine(&oncall()).unwrap()["seq"], note["seq"]);
        store.apply("message.post", json!({"taskId": task["id"], "sessionId": cal, "kind": "note", "body": "Green."})).unwrap();
        assert!(mine(&oncall()).is_none());
        // Rows of an earlier run never wake the new one (its kickoff reads the inbox).
        store.apply("message.post", json!({"taskId": task["id"], "sessionId": eh, "kind": "question", "recipientId": cal, "body": "@Cal later"})).unwrap();
        assert!(mine(&oncall()).is_some());
        store.apply("session.restart", json!({"sessionId": cal})).unwrap();
        assert!(mine(&oncall()).is_none());
    }

    #[test]
    fn the_heartbeat_says_what_each_agent_is_doing() {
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
        store.team("space-bind-save", &json!({"spaceId": "sp", "slug": "c", "name": "C", "workspaceId": ws["id"], "localWsPath": folder})).unwrap();
        let agent = |store: &Store| {
            let info = store.team("space-device-info", &json!({"spaceId": "sp"})).unwrap();
            info["agents"].as_array().unwrap().iter().find(|a| a["id"] == cal.as_str()).unwrap().clone()
        };
        assert!(agent(&store).get("activity").is_none());
        assert!(agent(&store).get("lastActiveAt").is_none());
        store.apply("session.listen", json!({"sessionId": cal, "seconds": 600})).unwrap();
        assert_eq!(agent(&store)["activity"], "listening");
        let q = store.apply("message.post", json!({"taskId": task["id"], "kind": "question", "recipientId": cal, "body": "status?"})).unwrap();
        assert_eq!(agent(&store)["activity"], "replying", "an unanswered question beats the wait");
        let a = store.apply("message.post", json!({"sessionId": cal, "replyTo": q["id"], "body": "All green."})).unwrap();
        assert_eq!(agent(&store)["activity"], "listening");
        assert_eq!(agent(&store)["lastActiveAt"], a["createdAt"]);
    }
}
