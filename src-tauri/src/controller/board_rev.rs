//! `board.rev`: one opaque string that moves whenever anything the window's `snapshot` shows
//! may have changed, so the idle refresh can skip the snapshot (and the open thread) when it
//! did not. Board writes and time-expiring rows come from the store (store/board_rev.rs); the
//! rest is the live state this controller adds to the snapshot: in-app terminals and their
//! signals, managed runs (offline vs starting), the auto-resume report and the installed CLIs.
use super::Controller;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::hash::{Hash, Hasher};

impl Controller {
    pub(super) fn board_rev(&self) -> Result<String, String> {
        let board = self.store.board_rev()?;
        // Sorted: a HashMap's order is not stable between calls.
        let signals: BTreeMap<String, String> =
            self.terminals.signals().into_iter().map(|(key, sig)| (key, sig.to_string())).collect();
        let parts = json!({
            "board": board,
            "terminals": self.terminals.active_tasks(),
            "signals": signals,
            "runs": self.runtime.live_runs(),
            "autostart": self.resume_report(),
            "tools": crate::store::local_usage::detect_tools_cached(),
        });
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        parts.to_string().hash(&mut hasher);
        Ok(format!("{:016x}", hasher.finish()))
    }
}

/// `task.thread` with `known` ({post id: hash} from the window's last read): the same rows,
/// computed in full as before (delivery counts, turn owner and lease, quotes and pages are
/// derived from the whole thread), but only the rows whose content changed cross to the
/// window. `ids` is the full window in order, so deletions and re-ordered posts apply too.
pub(super) fn thread_delta(rows: Value, known: &serde_json::Map<String, Value>) -> Value {
    let rows = match rows {
        Value::Array(rows) => rows,
        other => return other,
    };
    let mut ids = Vec::with_capacity(rows.len());
    let mut changed = Vec::new();
    let mut hashes = serde_json::Map::new();
    for row in rows {
        let id = row["id"].as_str().unwrap_or_default().to_owned();
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        row.to_string().hash(&mut hasher);
        let hash = format!("{:016x}", hasher.finish());
        if known.get(&id).and_then(Value::as_str) != Some(hash.as_str()) {
            hashes.insert(id.clone(), json!(hash));
            changed.push(row);
        }
        ids.push(json!(id));
    }
    json!({"ids": ids, "rows": changed, "hashes": hashes})
}
