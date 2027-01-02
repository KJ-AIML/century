//! Non-secret persistence for phone notifications (`phone_notify_config` and
//! `phone_notify_items`).
//!
//! Secrets (Telegram bot token/chat ID, Discord webhook URL, ntfy server/topic/token) NEVER
//! enter SQLite: they live only in the OS keyring (`crate::phone_notify`). This module stores
//! only non-secret configuration metadata, circuit-breaker status (shown in Needs you when
//! auto-disabled after 5 consecutive failed items), and per-item deduplication / retry state.
use super::{now, Result, Store};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

const RETENTION_MS: i64 = 30 * 86_400_000;

/// Non-secret status stored in SQLite and returned to the UI / snapshot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Status {
    pub configured: bool,
    pub app: Option<String>,
    pub enabled: bool,
    pub lang: String,
    pub consecutive_failures: i64,
    pub disabled_reason: Option<String>,
    pub disabled_at: Option<i64>,
    pub last_sent_at: Option<i64>,
    pub last_error: Option<String>,
}

impl Default for Status {
    fn default() -> Self {
        Self {
            configured: false,
            app: None,
            enabled: false,
            lang: "en".into(),
            consecutive_failures: 0,
            disabled_reason: None,
            disabled_at: None,
            last_sent_at: None,
            last_error: None,
        }
    }
}

impl Status {
    pub fn to_json(&self) -> Value {
        json!({
            "configured": self.configured,
            "app": self.app,
            "enabled": self.enabled,
            "lang": self.lang,
            "consecutiveFailures": self.consecutive_failures,
            "disabledReason": self.disabled_reason,
            "disabledAt": self.disabled_at,
            "lastSentAt": self.last_sent_at,
            "lastError": self.last_error,
        })
    }
}

/// One open owner-waiting item (only non-sensitive fields: NEVER commands or question text).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WaitingItem {
    pub item_key: String,
    pub agent: String,
    pub card: Option<String>,
    pub wait_kind: String,
    pub created_at: i64,
}

/// Stored delivery / retry record for one waiting item.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemState {
    pub status: String,
    pub attempts: u32,
    pub next_attempt_at: i64,
}

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS phone_notify_config (
            single INTEGER PRIMARY KEY CHECK(single=1),
            app TEXT CHECK(app IS NULL OR app IN ('telegram','discord','ntfy')),
            enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0, 1)),
            lang TEXT NOT NULL DEFAULT 'en' CHECK(lang IN ('en','th')),
            consecutive_failures INTEGER NOT NULL DEFAULT 0,
            disabled_reason TEXT NOT NULL DEFAULT '',
            disabled_at INTEGER,
            last_sent_at INTEGER,
            last_error TEXT NOT NULL DEFAULT '',
            updated_at INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE IF NOT EXISTS phone_notify_items (
            item_key TEXT PRIMARY KEY,
            status TEXT NOT NULL CHECK(status IN ('pending','sent','failed')),
            attempts INTEGER NOT NULL DEFAULT 0,
            next_attempt_at INTEGER NOT NULL DEFAULT 0,
            sent_at INTEGER,
            updated_at INTEGER NOT NULL
        );",
    )?;
    let has_lang: bool = db
        .prepare("SELECT 1 FROM pragma_table_info('phone_notify_config') WHERE name='lang'")?
        .exists([])?;
    if !has_lang {
        db.execute_batch(
            "ALTER TABLE phone_notify_config ADD COLUMN lang TEXT NOT NULL DEFAULT 'en' CHECK(lang IN ('en','th'));",
        )?;
    }
    Ok(())
}

fn non_empty(s: String) -> Option<String> {
    let t = s.trim();
    (!t.is_empty()).then(|| t.to_owned())
}

pub(super) fn status_from_db(db: &Connection) -> Result<Status> {
    let row = db
        .query_row(
            "SELECT app, enabled, lang, consecutive_failures, disabled_reason, disabled_at, last_sent_at, last_error
             FROM phone_notify_config WHERE single=1",
            [],
            |r| {
                let app: Option<String> = r.get(0)?;
                let configured = app.is_some();
                Ok(Status {
                    configured,
                    app,
                    enabled: configured && r.get::<_, i64>(1)? != 0,
                    lang: r.get(2)?,
                    consecutive_failures: r.get(3)?,
                    disabled_reason: non_empty(r.get::<_, String>(4)?),
                    disabled_at: r.get(5)?,
                    last_sent_at: r.get(6)?,
                    last_error: non_empty(r.get::<_, String>(7)?),
                })
            },
        )
        .optional()?;
    Ok(row.unwrap_or_default())
}

/// Marks all currently waiting items as already handled so enabling or saving a new phone
/// notification config never floods the owner with stale backlog items.
fn baseline_open_items(db: &Connection, ts: i64) -> Result<()> {
    for item in waiting_items_from_db(db)? {
        db.execute(
            "INSERT OR IGNORE INTO phone_notify_items(item_key, status, attempts, next_attempt_at, sent_at, updated_at)
             VALUES(?1, 'sent', 0, 0, ?2, ?2)",
            params![item.item_key, ts],
        )?;
    }
    Ok(())
}

pub(super) fn waiting_items_from_db(db: &Connection) -> Result<Vec<WaitingItem>> {
    // During a night shift its agents' questions wait for the morning without a notice.
    use super::night::QUIET;
    let mut items = Vec::new();

    // 1. Open managed approvals (`requests`).
    {
        let mut stmt = db.prepare(&format!(
            "SELECT r.id, s.name, t.title, r.created_at
             FROM requests r
             JOIN sessions s ON s.id = r.session_id
             JOIN workspaces w ON w.id = s.workspace_id
             LEFT JOIN tasks t ON t.id = coalesce(r.task_id, s.task_id)
               AND t.workspace_id = w.id AND t.archived_at IS NULL
             WHERE r.status IN ('pending', 'sending')
               AND w.sample = 0
               AND s.id NOT IN (SELECT session_id FROM deleted_sessions) AND s.id NOT IN ({QUIET})
             ORDER BY r.created_at ASC, r.id ASC",
        ))?;
        let rows = stmt.query_map([], |r| {
            Ok(WaitingItem {
                item_key: format!("approval:{}", r.get::<_, String>(0)?),
                agent: r.get(1)?,
                card: r.get(2)?,
                wait_kind: "approval".into(),
                created_at: r.get(3)?,
            })
        })?;
        for row in rows {
            items.push(row?);
        }
    }

    // 2. Open owner input requests (`project_inputs` where target = 'you').
    {
        let mut stmt = db.prepare(&format!(
            "SELECT i.id, s.name, t.title, i.created_at
             FROM project_inputs i
             JOIN sessions s ON s.id = i.session_id
             JOIN workspaces w ON w.id = i.workspace_id
             JOIN tasks t ON t.id = i.task_id AND t.workspace_id = w.id AND t.archived_at IS NULL
             WHERE i.answer_id IS NULL
               AND i.target = 'you'
               AND w.sample = 0
               AND s.id NOT IN (SELECT session_id FROM deleted_sessions) AND s.id NOT IN ({QUIET})
             ORDER BY i.created_at ASC, i.id ASC",
        ))?;
        let rows = stmt.query_map([], |r| {
            Ok(WaitingItem {
                item_key: format!("input:{}", r.get::<_, String>(0)?),
                agent: r.get(1)?,
                card: r.get(2)?,
                wait_kind: "input".into(),
                created_at: r.get(3)?,
            })
        })?;
        for row in rows {
            items.push(row?);
        }
    }

    // 3. Open agent prompts (`agent_prompts`, excluding `source='codex'` already in `requests`).
    {
        let mut stmt = db.prepare(&format!(
            "SELECT p.id, s.name, t.title, p.source, p.created_at
             FROM agent_prompts p
             JOIN sessions s ON s.id = p.session_id
             JOIN workspaces w ON w.id = s.workspace_id
             LEFT JOIN tasks t ON t.id = p.task_id
               AND t.workspace_id = w.id AND t.archived_at IS NULL
             WHERE p.status = 'pending'
               AND p.source <> 'codex'
               AND w.sample = 0
               AND s.id NOT IN (SELECT session_id FROM deleted_sessions) AND s.id NOT IN ({QUIET})
             ORDER BY p.created_at ASC, p.id ASC",
        ))?;
        let rows = stmt.query_map([], |r| {
            let source: String = r.get(3)?;
            let wait_kind = match source.as_str() {
                "ask" | "run" => "question",
                "setup" => "setup",
                _ => "approval",
            };
            Ok(WaitingItem {
                item_key: format!("prompt:{}", r.get::<_, String>(0)?),
                agent: r.get(1)?,
                card: r.get(2)?,
                wait_kind: wait_kind.into(),
                created_at: r.get(4)?,
            })
        })?;
        for row in rows {
            items.push(row?);
        }
    }

    // 4. Agents stopped because their context is full or their plan ran out (`session_context.state`).
    {
        let mut stmt = db.prepare(&format!(
            "SELECT sc.session_id, s.name, t.title, sc.state_at, sc.state
             FROM session_context sc
             JOIN sessions s ON s.id = sc.session_id
             JOIN workspaces w ON w.id = s.workspace_id
             LEFT JOIN tasks t ON t.id = s.task_id
               AND t.workspace_id = w.id AND t.archived_at IS NULL
             WHERE sc.state IN ('full','limit')
               AND w.sample = 0
               AND s.id NOT IN (SELECT session_id FROM deleted_sessions) AND s.id NOT IN ({QUIET})
               AND NOT (sc.state = 'limit' AND s.id IN ({paused}))
             ORDER BY sc.state_at ASC, sc.session_id ASC",
            paused = super::paused::HELD,
        ))?;
        let rows = stmt.query_map([], |r| {
            let sid: String = r.get(0)?;
            let state_at: i64 = r.get(3)?;
            Ok(WaitingItem {
                item_key: format!("context:{sid}:{state_at}"),
                agent: r.get(1)?,
                card: r.get(2)?,
                wait_kind: if r.get::<_, String>(4)? == "limit" { "limit" } else { "context_full" }.into(),
                created_at: state_at,
            })
        })?;
        for row in rows {
            items.push(row?);
        }
    }

    // 5. A plan that ran out or is back: once for all its agents (paused.rs).
    {
        let mut stmt = db.prepare("SELECT account, provider, since, back_at FROM plans_out WHERE seen = 0 ORDER BY since")?;
        let rows = stmt.query_map([], |r| {
            let (account, since, back): (String, i64, i64) = (r.get(0)?, r.get(2)?, r.get(3)?);
            let at = if back > 0 { back } else { since };
            Ok(WaitingItem {
                item_key: format!("plan:{account}:{at}"),
                agent: r.get(1)?,
                card: None,
                wait_kind: if back > 0 { "plan_back" } else { "plan_out" }.into(),
                created_at: at,
            })
        })?;
        for row in rows {
            items.push(row?);
        }
    }

    items.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.item_key.cmp(&b.item_key)));
    Ok(items)
}

/// Non-secret summary embedded in `snapshot()["phoneNotify"]` so Needs you can surface an
/// auto-disabled alert without an extra round-trip. Never includes any secret.
pub(super) fn snapshot(db: &Connection) -> Result<Value> {
    Ok(status_from_db(db)?.to_json())
}

impl Store {
    /// Reads the owner's last real interaction timestamp (ms) owned by `store/away.rs`.
    /// Read-only: if `owner_presence` does not exist yet or has no row, returns `None`
    /// (nobody at this computer).
    pub fn phone_notify_last_touch(&self) -> std::result::Result<Option<i64>, String> {
        let db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        let exists: bool = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name='owner_presence')",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        if !exists {
            return Ok(None);
        }
        db.query_row("SELECT last_touch_at FROM owner_presence WHERE id=1", [], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn phone_notify_status(&self) -> std::result::Result<Status, String> {
        let db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        status_from_db(&db).map_err(|e| e.to_string())
    }

    pub fn phone_notify_save_meta(&self, app: &str, enabled: bool, lang: &str) -> std::result::Result<Status, String> {
        let mut db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        let ts = now();
        tx.execute(
            "INSERT INTO phone_notify_config
               (single, app, enabled, lang, consecutive_failures, disabled_reason, disabled_at, last_error, updated_at)
             VALUES (1, ?1, ?2, ?3, 0, '', NULL, '', ?4)
             ON CONFLICT(single) DO UPDATE SET
               app = excluded.app,
               enabled = excluded.enabled,
               lang = excluded.lang,
               consecutive_failures = 0,
               disabled_reason = '',
               disabled_at = NULL,
               last_error = '',
               updated_at = excluded.updated_at",
            params![app, i64::from(enabled), lang, ts],
        )
        .map_err(|e| e.to_string())?;
        if enabled {
            baseline_open_items(&tx, ts).map_err(|e| e.to_string())?;
        }
        let st = status_from_db(&tx).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(st)
    }

    pub fn phone_notify_update_prefs(
        &self,
        enabled: Option<bool>,
        lang: Option<&str>,
    ) -> std::result::Result<Status, String> {
        let mut db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        let current = status_from_db(&tx).map_err(|e| e.to_string())?;
        let ts = now();
        if enabled.is_some() && !current.configured {
            return Err("Configure a phone notification app first.".into());
        }
        let next_lang = lang.unwrap_or(current.lang.as_str());
        if !current.configured {
            // Allow saving `{"lang": "th"}` before an app is configured.
            tx.execute(
                "INSERT INTO phone_notify_config(single, app, enabled, lang, updated_at)
                 VALUES(1, NULL, 0, ?1, ?2)
                 ON CONFLICT(single) DO UPDATE SET lang=excluded.lang, updated_at=excluded.updated_at",
                params![next_lang, ts],
            )
            .map_err(|e| e.to_string())?;
        } else {
            match enabled {
                Some(true) => {
                    tx.execute(
                        "UPDATE phone_notify_config
                         SET enabled=1, lang=?1, consecutive_failures=0, disabled_reason='',
                             disabled_at=NULL, last_error='', updated_at=?2
                         WHERE single=1",
                        params![next_lang, ts],
                    )
                    .map_err(|e| e.to_string())?;
                    if !current.enabled {
                        baseline_open_items(&tx, ts).map_err(|e| e.to_string())?;
                    }
                }
                Some(false) => {
                    tx.execute(
                        "UPDATE phone_notify_config SET enabled=0, lang=?1, updated_at=?2 WHERE single=1",
                        params![next_lang, ts],
                    )
                    .map_err(|e| e.to_string())?;
                }
                None => {
                    tx.execute(
                        "UPDATE phone_notify_config SET lang=?1, updated_at=?2 WHERE single=1",
                        params![next_lang, ts],
                    )
                    .map_err(|e| e.to_string())?;
                }
            }
        }
        let st = status_from_db(&tx).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(st)
    }

    pub fn phone_notify_delete_meta(&self) -> std::result::Result<Status, String> {
        let mut db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM phone_notify_config WHERE single=1", [])
            .map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM phone_notify_items WHERE status='pending'", [])
            .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(Status::default())
    }

    pub fn phone_notify_record_test_ok(&self) -> std::result::Result<(), String> {
        let db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        db.execute(
            "UPDATE phone_notify_config SET consecutive_failures=0, last_error='', updated_at=?1 WHERE single=1",
            params![now()],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// All open items currently waiting on the owner across real (non-sample) projects.
    /// Deliberately selects ONLY agent name, card title, wait kind and timestamp — never
    /// commands, question text, details or secrets.
    pub fn phone_notify_waiting_items(&self) -> std::result::Result<Vec<WaitingItem>, String> {
        let db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        waiting_items_from_db(&db).map_err(|e| e.to_string())
    }

    pub fn phone_notify_item_state(&self, item_key: &str) -> std::result::Result<Option<ItemState>, String> {
        let db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        db.query_row(
            "SELECT status, attempts, next_attempt_at FROM phone_notify_items WHERE item_key=?1",
            [item_key],
            |r| {
                Ok(ItemState {
                    status: r.get(0)?,
                    attempts: r.get::<_, i64>(1)?.max(0) as u32,
                    next_attempt_at: r.get(2)?,
                })
            },
        )
        .optional()
        .map_err(|e| e.to_string())
    }

    /// Drops pending retry rows for items that have already been answered/closed, and prunes
    /// historical rows older than 30 days.
    pub fn phone_notify_prune(&self, active_keys: &[String], now_ms: i64) -> std::result::Result<(), String> {
        let mut db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        let pending: Vec<String> = {
            let mut stmt = tx
                .prepare("SELECT item_key FROM phone_notify_items WHERE status='pending'")
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |r| r.get::<_, String>(0))
                .map_err(|e| e.to_string())?;
            rows.collect::<rusqlite::Result<Vec<_>>>().map_err(|e| e.to_string())?
        };
        for key in pending {
            if !active_keys.iter().any(|k| k == &key) {
                tx.execute("DELETE FROM phone_notify_items WHERE item_key=?1", [&key])
                    .map_err(|e| e.to_string())?;
            }
        }
        let cutoff = now_ms.saturating_sub(RETENTION_MS);
        tx.execute(
            "DELETE FROM phone_notify_items WHERE status <> 'pending' AND updated_at < ?1",
            [cutoff],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn phone_notify_mark_sent(&self, item_key: &str, attempts: u32, now_ms: i64) -> std::result::Result<Status, String> {
        let mut db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO phone_notify_items(item_key, status, attempts, next_attempt_at, sent_at, updated_at)
             VALUES(?1, 'sent', ?2, 0, ?3, ?3)
             ON CONFLICT(item_key) DO UPDATE SET status='sent', attempts=excluded.attempts,
               next_attempt_at=0, sent_at=excluded.sent_at, updated_at=excluded.updated_at",
            params![item_key, i64::from(attempts), now_ms],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE phone_notify_config
             SET consecutive_failures=0, last_sent_at=?1, last_error='', updated_at=?1
             WHERE single=1",
            params![now_ms],
        )
        .map_err(|e| e.to_string())?;
        let st = status_from_db(&tx).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(st)
    }

    pub fn phone_notify_schedule_retry(
        &self,
        item_key: &str,
        attempts: u32,
        next_attempt_at: i64,
        last_error: &str,
        now_ms: i64,
    ) -> std::result::Result<(), String> {
        let mut db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO phone_notify_items(item_key, status, attempts, next_attempt_at, sent_at, updated_at)
             VALUES(?1, 'pending', ?2, ?3, NULL, ?4)
             ON CONFLICT(item_key) DO UPDATE SET status='pending', attempts=excluded.attempts,
               next_attempt_at=excluded.next_attempt_at, updated_at=excluded.updated_at",
            params![item_key, i64::from(attempts), next_attempt_at, now_ms],
        )
        .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE phone_notify_config SET last_error=?1, updated_at=?2 WHERE single=1",
            params![last_error, now_ms],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }

    /// Records a permanently failed item (after exhausting retries or hitting a permanent error).
    /// Auto-disables phone notifications once `consecutive_failures` reaches `disable_after`.
    /// Returns `(updated_status, newly_disabled)`.
    pub fn phone_notify_mark_failed(
        &self,
        item_key: &str,
        attempts: u32,
        reason: &str,
        disable_after: i64,
        now_ms: i64,
    ) -> std::result::Result<(Status, bool), String> {
        let mut db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO phone_notify_items(item_key, status, attempts, next_attempt_at, sent_at, updated_at)
             VALUES(?1, 'failed', ?2, 0, NULL, ?3)
             ON CONFLICT(item_key) DO UPDATE SET status='failed', attempts=excluded.attempts,
               next_attempt_at=0, updated_at=excluded.updated_at",
            params![item_key, i64::from(attempts), now_ms],
        )
        .map_err(|e| e.to_string())?;
        let prev = status_from_db(&tx).map_err(|e| e.to_string())?;
        let failures = prev.consecutive_failures + 1;
        let newly_disabled = prev.enabled && failures >= disable_after;
        if failures >= disable_after {
            tx.execute(
                "UPDATE phone_notify_config
                 SET enabled=0, consecutive_failures=?1, disabled_reason=?2, disabled_at=?3,
                     last_error=?2, updated_at=?3
                 WHERE single=1",
                params![failures, reason, now_ms],
            )
            .map_err(|e| e.to_string())?;
        } else {
            tx.execute(
                "UPDATE phone_notify_config
                 SET consecutive_failures=?1, last_error=?2, updated_at=?3
                 WHERE single=1",
                params![failures, reason, now_ms],
            )
            .map_err(|e| e.to_string())?;
        }
        let st = status_from_db(&tx).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok((st, newly_disabled))
    }
}
