//! Auto-resume on launch (KJ's real use, 2026-12-11): which local agents were running when
//! Century quit or crashed, so the next launch starts them again the same way.
//!
//! One row per session in `agent_autostart`:
//! - `running`: the agent is meant to be running. Set when Century starts it (Run in Century,
//!   Start terminal, Restart run, a new session); cleared when the owner stops it (End agent,
//!   Stop run, delete) and, at a clean quit, for an agent whose process had already ended. A
//!   crash keeps the flag, so a crash resumes like a quit.
//! - `enabled`: the Agent profile setting "Start automatically when Century opens" (default on).
//! - `reason`: why the last automatic start did not work (shown on the session; '' when it did).
//!
//! Ops (Rust callers only, except `get` / `set` through the Agent profile):
//! `agent.autostart.get {sessionId}`, `agent.autostart.set {sessionId, enabled}`,
//! `agent.autostart.mark {sessionId, running}`, `agent.autostart.ended {sessionIds}`,
//! `agent.autostart.pending`, `agent.autostart.result {sessionId, reason, gaveUp}`.
use super::{by_id, now, query, required, Result, SESSIONS};
use rusqlite::{params, Connection};
use serde_json::{json, Value};

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_autostart (
            session_id TEXT PRIMARY KEY,
            enabled INTEGER NOT NULL DEFAULT 1,
            running INTEGER NOT NULL DEFAULT 0,
            reason TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL DEFAULT 0
        );",
    )?;
    Ok(())
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("agent.autostart.")
}

pub(super) fn read_only(op: &str) -> bool {
    matches!(op, "agent.autostart.get" | "agent.autostart.pending")
}

/// Sessions Century can start again by itself: its own terminal agents and managed Codex runs
/// on this device (not another device's agents, samples or deleted sessions).
pub(super) const ELIGIBLE: &str = "s.id NOT IN (SELECT session_id FROM deleted_sessions)
    AND s.id NOT IN (SELECT id FROM team_proxies) AND s.id NOT IN (SELECT id FROM team_host_proxies)
    AND s.workspace_id NOT IN (SELECT id FROM workspaces WHERE sample=1 OR path IS NULL)
    AND (s.mode='managed' OR (s.mode='linked' AND (
        coalesce((SELECT runner FROM session_settings c WHERE c.session_id=s.id),'')='in_app'
        OR (coalesce((SELECT runner FROM session_settings c WHERE c.session_id=s.id),'')=''
            AND s.locator LIKE '% · in Century · %'))))";

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "agent.autostart.get" => get(db, required(p, "sessionId", 160)?),
        "agent.autostart.set" => {
            let id = required(p, "sessionId", 160)?;
            by_id(db, SESSIONS, id)?;
            let enabled = p["enabled"].as_bool().ok_or("Choose on or off for starting automatically.")?;
            db.execute(
                "INSERT INTO agent_autostart(session_id,enabled,updated_at) VALUES(?1,?2,?3)
                 ON CONFLICT(session_id) DO UPDATE SET enabled=excluded.enabled,updated_at=excluded.updated_at",
                params![id, enabled, now()],
            )?;
            get(db, id)
        }
        "agent.autostart.mark" => {
            let id = required(p, "sessionId", 160)?;
            let running = p["running"].as_bool().ok_or("Missing running.")?;
            // A start by hand clears the reason an earlier automatic start gave.
            db.execute(
                "INSERT INTO agent_autostart(session_id,running,updated_at) VALUES(?1,?2,?3)
                 ON CONFLICT(session_id) DO UPDATE SET running=excluded.running,
                   reason=CASE WHEN excluded.running=1 THEN '' ELSE reason END,updated_at=excluded.updated_at",
                params![id, running, now()],
            )?;
            Ok(json!(true))
        }
        "agent.autostart.ended" => {
            // A clean quit: these agents' processes had ended before Century closed.
            let ids = p["sessionIds"].as_array().ok_or("Missing sessionIds.")?;
            for id in ids.iter().filter_map(Value::as_str) {
                db.execute(
                    "UPDATE agent_autostart SET running=0,updated_at=?2 WHERE session_id=?1",
                    params![id, now()],
                )?;
            }
            Ok(json!(true))
        }
        "agent.autostart.pending" => Ok(Value::Array(query(
            db,
            "SELECT s.id,s.name,s.provider,s.mode,s.run_id AS runId FROM sessions s
             JOIN agent_autostart a ON a.session_id=s.id",
            &format!("WHERE a.running=1 AND a.enabled=1 AND {ELIGIBLE} AND s.id NOT IN ({}) ORDER BY s.updated_at DESC, s.id", super::swaps::ON_HOLD),
            [],
        )?)),
        "agent.autostart.result" => {
            let id = required(p, "sessionId", 160)?;
            let reason = p["reason"].as_str().unwrap_or("").trim();
            let reason: String = reason.chars().take(400).collect();
            let gave_up = p["gaveUp"].as_bool().unwrap_or(false);
            // Giving up clears `running`: the next launch does not try again until the owner
            // starts the agent by hand. No restart loops across launches either.
            db.execute(
                "UPDATE agent_autostart SET reason=?2,running=CASE WHEN ?3 THEN 0 ELSE running END,
                   updated_at=?4 WHERE session_id=?1",
                params![id, reason, gave_up, now()],
            )?;
            Ok(json!(true))
        }
        _ => Err("Unknown agent start action.".into()),
    }
}

/// `{enabled, eligible, running, reason}` for the Agent profile.
fn get(db: &Connection, id: &str) -> Result<Value> {
    by_id(db, SESSIONS, id)?;
    let eligible: bool = db.query_row(
        &format!("SELECT EXISTS(SELECT 1 FROM sessions s WHERE s.id=?1 AND {ELIGIBLE})"),
        [id],
        |r| r.get(0),
    )?;
    let row = query(
        db,
        "SELECT enabled,running,reason FROM agent_autostart",
        "WHERE session_id=?1",
        [id],
    )?
    .pop()
    .unwrap_or_else(|| json!({"enabled": 1, "running": 0, "reason": ""}));
    Ok(json!({
        "enabled": row["enabled"].as_i64().unwrap_or(1) != 0,
        "eligible": eligible,
        "running": row["running"].as_i64().unwrap_or(0) != 0,
        "reason": row["reason"],
    }))
}

/// Snapshot: `autostartReason` on a session whose last automatic start did not work.
pub(super) fn annotate(db: &Connection, sessions: &mut Value) -> Result<()> {
    let Some(list) = sessions.as_array_mut() else { return Ok(()) };
    let mut stmt = db.prepare_cached("SELECT session_id, reason FROM agent_autostart WHERE reason<>''")?;
    let rows: std::collections::HashMap<String, String> = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    for s in list {
        if let Some(reason) = s["id"].as_str().and_then(|id| rows.get(id)) {
            s["autostartReason"] = json!(reason);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::store::Store;
    use serde_json::{json, Value};

    fn ids(list: &Value) -> Vec<String> {
        list.as_array().unwrap().iter().map(|r| r["id"].as_str().unwrap().to_owned()).collect()
    }

    #[test]
    fn running_agents_are_remembered_across_a_restart_and_explicit_stops_are_not_resumed() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("board.sqlite3");
        let (cal, codex, ended, off, tracked, gone);
        {
            let store = Store::open(&db).unwrap();
            let ws = store.apply("workspace.create", json!({"name":"Century","path":dir.path()})).unwrap();
            let make = |name: &str, provider: &str, mode: &str, runner: &str| {
                let s = store
                    .apply("session.create", json!({"workspaceId":ws["id"],"name":name,"provider":provider,"mode":mode,"locator":"t"}))
                    .unwrap();
                if !runner.is_empty() {
                    store.apply("session.configure", json!({"sessionId":s["id"],"runner":runner})).unwrap();
                }
                s["id"].as_str().unwrap().to_owned()
            };
            cal = make("Cal", "Claude", "linked", "in_app");
            codex = make("Codex-MI", "Codex", "managed", "");
            ended = make("Ended", "Claude", "linked", "in_app");
            off = make("Off", "Grok", "linked", "in_app");
            tracked = make("Tracked", "Claude", "linked", "external");
            gone = make("Gone", "Pi", "linked", "in_app");
            for id in [&cal, &codex, &ended, &off, &tracked, &gone] {
                store.apply("agent.autostart.mark", json!({"sessionId": id, "running": true})).unwrap();
            }
            // End agent / Stop run: the owner stopped it.
            store.apply("agent.autostart.mark", json!({"sessionId": ended, "running": false})).unwrap();
            // "Start automatically when Century opens" off.
            let set = store.apply("agent.autostart.set", json!({"sessionId": off, "enabled": false})).unwrap();
            assert_eq!(set["enabled"], false);
            store.apply("session.delete", json!({"sessionId": gone})).unwrap();
            // No clean quit: the board is simply dropped (a crash keeps the flags).
        }
        let store = Store::open(&db).unwrap();
        store.apply("startup.reconcile", json!({})).unwrap();
        let pending = store.apply("agent.autostart.pending", json!({})).unwrap();
        let mut got = ids(&pending);
        got.sort();
        let mut want = vec![cal.clone(), codex.clone()];
        want.sort();
        assert_eq!(got, want, "only running, enabled agents Century itself runs: {pending}");
        let row = pending.as_array().unwrap().iter().find(|r| r["id"] == cal.as_str()).unwrap();
        assert_eq!(row["provider"], "Claude");
        assert_eq!(row["name"], "Cal");
        // The setting reads back for the profile; a tracked session cannot start by itself.
        assert_eq!(store.apply("agent.autostart.get", json!({"sessionId": off})).unwrap()["enabled"], false);
        let fresh = store.apply("agent.autostart.get", json!({"sessionId": tracked})).unwrap();
        assert_eq!(fresh["eligible"], false);
        assert_eq!(store.apply("agent.autostart.get", json!({"sessionId": cal})).unwrap()["eligible"], true);

        // A clean quit after Cal's CLI ended by itself: not resumed next time.
        store.apply("agent.autostart.ended", json!({"sessionIds": [cal]})).unwrap();
        assert_eq!(ids(&store.apply("agent.autostart.pending", json!({})).unwrap()), vec![codex.clone()]);

        // Giving up records the reason and stops the next launch from trying again.
        store
            .apply("agent.autostart.result", json!({"sessionId": codex, "reason": "Codex exited right after it started.", "gaveUp": true}))
            .unwrap();
        assert!(ids(&store.apply("agent.autostart.pending", json!({})).unwrap()).is_empty());
        let snap = store.apply("snapshot", json!({})).unwrap();
        let row = snap["sessions"].as_array().unwrap().iter().find(|s| s["id"] == codex.as_str()).unwrap();
        assert_eq!(row["autostartReason"], "Codex exited right after it started.");
        // Starting it by hand clears the reason and remembers it again.
        store.apply("agent.autostart.mark", json!({"sessionId": codex, "running": true})).unwrap();
        let again = store.apply("agent.autostart.get", json!({"sessionId": codex})).unwrap();
        assert_eq!(again["reason"], "");
        assert_eq!(again["running"], true);
    }

    #[test]
    fn a_question_that_arrives_while_a_terminal_agent_is_down_is_in_its_inbox_after_restart() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("board.sqlite3");
        let (cal, task, seen);
        {
            let store = Store::open(&db).unwrap();
            let ws = store.apply("workspace.create", json!({"name":"Century","path":dir.path()})).unwrap();
            let t = store.apply("task.create", json!({"workspaceId":ws["id"],"title":"#general"})).unwrap();
            task = t["id"].as_str().unwrap().to_owned();
            let s = store
                .apply("session.create", json!({"workspaceId":ws["id"],"name":"Cal","provider":"Claude","mode":"linked","locator":"t","taskId":task}))
                .unwrap();
            cal = s["id"].as_str().unwrap().to_owned();
            store.apply("session.configure", json!({"sessionId":cal,"runner":"in_app"})).unwrap();
            let first = store
                .apply("message.post", json!({"taskId":task,"author":"You","recipientId":cal,"kind":"question","body":"before"}))
                .unwrap();
            // The agent read up to here (its wait cursor), then Century quit.
            seen = first["seq"].as_i64().unwrap();
        }
        let store = Store::open(&db).unwrap();
        store.apply("startup.reconcile", json!({})).unwrap();
        // While Cal is down (before the resume), a question arrives.
        store
            .apply("message.post", json!({"taskId":task,"author":"You · SAM","recipientId":cal,"kind":"question","body":"while you were away"}))
            .unwrap();
        // The restarted agent's kickoff runs `century-board inbox` (no cursor), then waits after
        // the last seq: both see the question; the old cursor does too.
        let all = store.apply("session.inbox", json!({"sessionId": cal})).unwrap();
        assert!(all.as_array().unwrap().iter().any(|m| m["body"] == "while you were away"), "{all}");
        let after = store.apply("session.inbox", json!({"sessionId": cal, "after": seen})).unwrap();
        let bodies: Vec<_> = after.as_array().unwrap().iter().map(|m| m["body"].clone()).collect();
        assert_eq!(bodies, vec![json!("while you were away")]);
    }
}
