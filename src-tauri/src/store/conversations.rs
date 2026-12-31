//! The CLI's own conversation behind each terminal agent, so Century can continue it after it was
//! closed and opened again (controller/autostart.rs) instead of starting an empty one.
//!
//! One row per session Century started, cleared at every fresh start. The ID comes from the CLI:
//! Claude Code's statusLine JSON (`session_id`), the variable Codex, Grok and Agy set for the
//! commands they run (`from_env`, read by `century-board`), or Century itself for Pi. Never "the
//! newest conversation in this folder": agents of one project share a folder.
//!
//! An Agy agent can move between accounts (crate::agy_accounts), and each account keeps its own
//! conversations. `account` is the one the row's conversation started on; those of the other
//! accounts wait in `agent_past_conversations` until the agent is back there.
//!
//! Ops: `conversation.get {sessionId}` -> `{known, id, moved}`, `conversation.start {sessionId, id?}`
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
        );
        CREATE TABLE IF NOT EXISTS agent_past_conversations (
            session_id TEXT NOT NULL,
            account TEXT NOT NULL,
            conversation_id TEXT NOT NULL,
            PRIMARY KEY(session_id, account)
        );",
    )?;
    let has: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM pragma_table_info('agent_conversations') WHERE name='account')", [], |r| r.get(0))?;
    if !has {
        db.execute_batch("ALTER TABLE agent_conversations ADD COLUMN account TEXT NOT NULL DEFAULT ''")?;
    }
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

/// The account the agent's next start uses, as `agent.profile.launch` gives it.
fn account(db: &Connection, id: &str) -> Result<String> {
    Ok(db
        .query_row(
            "SELECT agy_account FROM agent_profiles WHERE session_id=?1 AND auth_secret='' AND custom_api=''",
            [id],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or_default())
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    let session = by_id(db, SESSIONS, id)?;
    let row: Option<(String, String)> = db
        .query_row("SELECT conversation_id, account FROM agent_conversations WHERE session_id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    match op {
        "conversation.get" => {
            let now_on = account(db, id)?;
            let known = row.is_some();
            // `moved`: the agent's account changed since it last started.
            let (had, moved) = match row {
                Some((had, on)) if on == now_on => (had, false),
                None => (String::new(), false),
                Some(_) => {
                    let past = db
                        .query_row(
                            "SELECT conversation_id FROM agent_past_conversations WHERE session_id=?1 AND account=?2",
                            [id, now_on.as_str()],
                            |r| r.get(0),
                        )
                        .optional()?;
                    (past.unwrap_or_default(), true)
                }
            };
            Ok(json!({"known": known, "id": had, "moved": moved}))
        }
        "conversation.start" => {
            let conversation = p["id"].as_str().filter(|c| valid(c)).unwrap_or("");
            let now_on = account(db, id)?;
            if let Some((had, on)) = row.filter(|(had, on)| *on != now_on && !had.is_empty()) {
                db.execute("INSERT OR REPLACE INTO agent_past_conversations(session_id,account,conversation_id) VALUES(?1,?2,?3)", params![id, on, had])?;
            }
            db.execute("DELETE FROM agent_past_conversations WHERE session_id=?1 AND account=?2", [id, now_on.as_str()])?;
            db.execute(
                "INSERT INTO agent_conversations(session_id,conversation_id,updated_at,account) VALUES(?1,?2,?3,?4)
                 ON CONFLICT(session_id) DO UPDATE SET conversation_id=excluded.conversation_id,updated_at=excluded.updated_at,account=excluded.account",
                params![id, conversation, now(), now_on],
            )?;
            Ok(json!(true))
        }
        "conversation.note" => {
            let conversation = p["id"].as_str().filter(|c| valid(c)).ok_or("Unknown conversation ID.")?;
            // The first one after a start is the agent's own; a later one may be a subagent's.
            // `replace`: Claude Code's statusLine always speaks for the main conversation.
            let open = row.as_ref().is_some_and(|(had, _)| had.is_empty() || (p["replace"] == true && had != conversation));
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
    fn each_account_keeps_its_own_conversation() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("century.sqlite3")).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "P", "path": dir.path().to_string_lossy()})).unwrap();
        let s = store.apply("session.create", json!({"workspaceId": ws["id"], "name": "Vega", "provider": "Agy", "mode": "linked", "locator": "t"})).unwrap();
        let get = || {
            let c = store.apply("conversation.get", json!({"sessionId": s["id"]})).unwrap();
            (c["id"].as_str().unwrap().to_owned(), c["moved"] == true)
        };
        let start = |id: &str| store.apply("conversation.start", json!({"sessionId": s["id"], "id": id})).unwrap();
        let note = |id: &str| store.apply("conversation.note", json!({"sessionId": s["id"], "provider": "Agy", "id": id})).unwrap();
        let profile = |p: Value| {
            let mut p = p;
            p["sessionId"] = s["id"].clone();
            store.apply("agent.profile.set", p).unwrap();
        };
        assert_eq!(get(), (String::new(), false));
        start("");
        note("main-0000001");
        assert_eq!(get(), ("main-0000001".into(), false));

        // Changed while it runs: what it says still belongs to the account it started on.
        profile(json!({"agyAccount": "beck"}));
        assert_eq!(get(), (String::new(), true));
        start("");
        assert_eq!(get(), (String::new(), false));
        profile(json!({"agyAccount": ""}));
        note("beck-0000001");
        assert_eq!(get(), ("main-0000001".into(), true));
        start("main-0000001");
        assert_eq!(get(), ("main-0000001".into(), false));
        profile(json!({"agyAccount": "beck"}));
        assert_eq!(get(), ("beck-0000001".into(), true));

        // An empty start there forgets its old one, and an API key does not use the account.
        start("");
        profile(json!({"auth": {"mode": "apiKey", "secret": "GEMINI_KEY"}}));
        assert_eq!(get(), ("main-0000001".into(), true));
        profile(json!({"auth": {"mode": "subscription"}}));
        assert_eq!(get(), (String::new(), false));
    }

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
        assert_eq!(get(), json!({"known": true, "id": "", "moved": false}), "a fresh start forgets it");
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
