//! The CLI's own conversation behind each terminal agent, so Century can continue it after it was
//! closed and opened again (controller/autostart.rs) instead of starting an empty one.
//!
//! One row per session Century started, cleared at every fresh start. The ID comes from the CLI:
//! Claude Code's statusLine JSON (`session_id`), the variable Codex, Grok and Agy set for the
//! commands they run (`from_env`, read by `century-board`), or Century itself for Pi. Never "the
//! newest conversation in this folder": agents of one project share a folder.
//!
//! Ops: `conversation.get {sessionId}` -> `{known, id}`, `conversation.start {sessionId, id?}`
//! (Century starts the CLI), `conversation.note {sessionId, provider, id, replace?}`.
use super::{by_id, field, now, required, Result, SESSIONS};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_conversations (
            session_id TEXT PRIMARY KEY,
            conversation_id TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL DEFAULT 0
        );",
    )?;
    Ok(())
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("conversation.")
}

pub(super) fn read_only(op: &str) -> bool {
    op == "conversation.get"
}

/// It goes on a command line: letters, digits, `-` and `_` only, and never a flag.
pub(crate) fn valid(id: &str) -> bool {
    (8..=80).contains(&id.len())
        && id.starts_with(|c: char| c.is_ascii_alphanumeric())
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// The provider and conversation a command was run from. Agy's root ID comes first: its
/// subagents have their own.
pub fn from_env(var: impl Fn(&str) -> Option<String>) -> Vec<(&'static str, String)> {
    [("Codex", "CODEX_THREAD_ID"), ("Grok", "GROK_SESSION_ID"), ("Agy", "ANTIGRAVITY_ROOT_CONVERSATION_ID"), ("Agy", "ANTIGRAVITY_CONVERSATION_ID")]
        .into_iter()
        .filter_map(|(provider, name)| Some((provider, var(name).filter(|id| valid(id))?)))
        .collect()
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    let session = by_id(db, SESSIONS, id)?;
    let row: Option<String> = db
        .query_row("SELECT conversation_id FROM agent_conversations WHERE session_id=?1", [id], |r| r.get(0))
        .optional()?;
    match op {
        "conversation.get" => Ok(json!({"known": row.is_some(), "id": row.unwrap_or_default()})),
        "conversation.start" => {
            let conversation = p["id"].as_str().filter(|c| valid(c)).unwrap_or("");
            db.execute(
                "INSERT INTO agent_conversations(session_id,conversation_id,updated_at) VALUES(?1,?2,?3)
                 ON CONFLICT(session_id) DO UPDATE SET conversation_id=excluded.conversation_id,updated_at=excluded.updated_at",
                params![id, conversation, now()],
            )?;
            Ok(json!(true))
        }
        "conversation.note" => {
            let conversation = p["id"].as_str().filter(|c| valid(c)).ok_or("Unknown conversation ID.")?;
            // The first one after a start is the agent's own; a later one may be a subagent's.
            // `replace`: Claude Code's statusLine always speaks for the main conversation.
            let open = row.as_deref().is_some_and(|had| had.is_empty() || (p["replace"] == true && had != conversation));
            // Another tool that this agent runs inherits its CENTURY_SESSION_ID.
            if !open || field(&session, "provider") != required(p, "provider", 40)? {
                return Ok(json!(false));
            }
            db.execute(
                "UPDATE agent_conversations SET conversation_id=?2,updated_at=?3 WHERE session_id=?1",
                params![id, conversation, now()],
            )?;
            Ok(json!(true))
        }
        _ => Err("Unknown conversation action.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::store::Store;

    #[test]
    fn only_the_agents_own_conversation_is_remembered() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("board.db")).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "C", "path": dir.path()})).unwrap();
        let s = store.apply("session.create", json!({"workspaceId": ws["id"], "name": "Cody", "provider": "Codex", "mode": "linked", "locator": "t"})).unwrap();
        let get = || store.apply("conversation.get", json!({"sessionId": s["id"]})).unwrap();
        let note = |provider: &str, id: &str, replace: bool| store.apply("conversation.note", json!({"sessionId": s["id"], "provider": provider, "id": id, "replace": replace}));
        // Not started by Century: nothing to continue.
        assert_eq!(note("Codex", "aaaaaaaa-1", false).unwrap(), false);
        assert_eq!(get()["known"], false);
        store.apply("conversation.start", json!({"sessionId": s["id"]})).unwrap();
        assert_eq!(note("Claude", "bbbbbbbb-1", true).unwrap(), false, "a Claude that this Codex agent runs");
        assert_eq!(note("Codex", "aaaaaaaa-1", false).unwrap(), true);
        assert_eq!(note("Codex", "cccccccc-1", false).unwrap(), false, "a subagent");
        assert_eq!(get()["id"], "aaaaaaaa-1");
        assert_eq!(note("Codex", "dddddddd-1", true).unwrap(), true);
        for bad in ["--resume", "short", "a b c d e f g", "aaaaaaaa\"x", "aaaaaaaa;rm", ""] {
            assert!(note("Codex", bad, true).is_err(), "{bad}");
        }
        assert_eq!(get()["id"], "dddddddd-1");
        store.apply("conversation.start", json!({"sessionId": s["id"]})).unwrap();
        assert_eq!(get(), json!({"known": true, "id": ""}), "a fresh start forgets it");
    }

    #[test]
    fn the_root_conversation_of_agy_wins_over_a_subagents() {
        let env = |name: &str| match name {
            "ANTIGRAVITY_CONVERSATION_ID" => Some("sub-agent-0001".to_owned()),
            "ANTIGRAVITY_ROOT_CONVERSATION_ID" => Some("root-0000001".to_owned()),
            "CODEX_THREAD_ID" => Some("--not-an-id".to_owned()),
            _ => None,
        };
        assert_eq!(from_env(env)[0], ("Agy", "root-0000001".to_owned()));
    }
}
