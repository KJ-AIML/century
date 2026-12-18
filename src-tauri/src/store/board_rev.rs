//! A cheap "did anything the snapshot shows change?" marker for the window's idle refresh
//! (`board.rev` in controller.rs). The board part covers:
//!
//! - commits by other connections (`century-board`, a second Store): SQLite `data_version`;
//! - writes through this connection (the app's own ops, the team mirror, the board worker),
//!   which `data_version` does not count: `total_changes()` of the connection;
//! - snapshot fields that expire with the clock instead of a write: agents on call
//!   (`session_listening.until`), unanswered direct questions inside the await window,
//!   answered requests shown for ten minutes;
//! - project folders missing on disk (`workspaces[].missing`), a filesystem check.
//!
//! Anything else the snapshot derives from time (remote requests older than a day) is caught
//! by the window's once-a-minute full refresh.
use super::{agent_activity, now, Result, Store};
use serde_json::{json, Value};
use std::path::Path;

impl Store {
    pub fn board_rev(&self) -> std::result::Result<Value, String> {
        self.board_rev_parts().map_err(|err| err.to_string())
    }

    fn board_rev_parts(&self) -> Result<Value> {
        let db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        let version: i64 = db.pragma_query_value(None, "data_version", |r| r.get(0))?;
        let own = db.total_changes();
        let at = now();
        let timed: (i64, i64, i64) = db.query_row(
            "SELECT (SELECT count(*) FROM session_listening WHERE until>?1),
                (SELECT count(*) FROM messages WHERE recipient_id IS NOT NULL AND kind='question' AND created_at>?2),
                (SELECT count(*) FROM agent_prompts WHERE status<>'pending' AND answered_at>?3)",
            rusqlite::params![at, at - agent_activity::AWAIT_WINDOW_MS, at - 600_000],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )?;
        let mut missing = Vec::new();
        let mut rows = db.prepare_cached("SELECT id,coalesce(path,''),sample,path IS NULL FROM workspaces ORDER BY id")?;
        let mut cursor = rows.query([])?;
        while let Some(row) = cursor.next()? {
            let (id, path, sample, folderless): (String, String, bool, bool) = (row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?);
            if !sample && !folderless && !path.is_empty() && !Path::new(&path).is_dir() {
                missing.push(id);
            }
        }
        Ok(json!({"dataVersion": version, "ownChanges": own, "timed": [timed.0, timed.1, timed.2], "missing": missing}))
    }
}
