use rusqlite::{params, Connection, OptionalExtension, Params, TransactionBehavior};
use serde_json::{json, Map, Value};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use uuid::Uuid;

mod agent_activity;
mod checkpoints;
mod agent_prompts;
mod agent_autostart;
mod agent_profiles;
mod relay_profiles;
use relay_profiles::migration;
mod relay_routes;
mod relay_stats;
pub mod attachments;
mod away;
mod board_order;
mod board_rev;
mod card_proposals;
pub(crate) mod card_transfer;
mod memory;
pub(crate) mod card_tools;
mod collaboration;
mod claude_usage;
mod context_care;
pub mod conversations;
mod handoff;
pub(crate) mod guest;
mod insights;
mod key_check;
pub(crate) mod live_quotas;
pub(crate) mod local_usage;
mod paused;
pub(crate) mod phone_notify;
mod usage_import;
mod project_admin;
mod projects;
mod reader;
mod named_posts;
mod read_marks;
mod presence;
mod room;
mod search;
mod team_mirror;
mod turns;
mod quotes;
mod sample;
mod session_admin;
mod space_channels;
mod space_rejoin;
mod space_move;
mod night;
mod remote;
mod stop_line;
mod colab;
mod colab_ask;
mod swaps;
mod space_local;
mod task_admin;
#[cfg(test)]
mod tests;

/// Raw SQL for tests of modules outside the store (e.g. a team link a relay room would create).
#[cfg(test)]
impl Store {
    pub(crate) fn test_execute(&self, sql: &str, args: &[&str]) -> usize {
        let db = self.db.lock().unwrap();
        db.execute(sql, rusqlite::params_from_iter(args.iter())).unwrap()
    }
}

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;

const WORKSPACES: &str =
    "SELECT id,name,coalesce(path,'') AS path,sample,path IS NULL AS folderless FROM workspaces";
// Deleted sessions keep their rows for history but disappear from every lookup.
const SESSIONS: &str = "SELECT * FROM (SELECT id,workspace_id AS workspaceId,name,provider,mode,status,
    run_id AS runId,task_id AS taskId,locator,updated_at AS updatedAt,
    (SELECT path FROM session_worktrees w WHERE w.session_id=sessions.id) AS worktree,
    (SELECT branch FROM session_worktrees w WHERE w.session_id=sessions.id) AS branch,
    (SELECT model FROM session_settings c WHERE c.session_id=sessions.id) AS model,
    (SELECT effort FROM session_settings c WHERE c.session_id=sessions.id) AS effort,
    (SELECT runner FROM session_settings c WHERE c.session_id=sessions.id) AS runner,
    (SELECT computer FROM colab_agents c WHERE c.session_id=sessions.id) AS computer,
    CASE WHEN status='failed' OR (mode='managed' AND status='offline') THEN (SELECT body FROM logs l
      WHERE l.session_id=sessions.id AND l.role='system' ORDER BY l.seq DESC LIMIT 1) END AS statusReason FROM sessions
    WHERE id NOT IN (SELECT session_id FROM deleted_sessions))";
// `rank` orders cards inside a column, highest first (see store/board_order.rs).
const TASKS: &str =
    "SELECT id,workspace_id AS workspaceId,title,goal,stage,updated_at AS updatedAt,rank,
    archived_at AS archivedAt FROM tasks";
const MESSAGES: &str = "SELECT id,seq,task_id AS taskId,author,session_id AS sessionId,
    recipient_id AS recipientId,reply_to AS replyTo,quote_of AS quoteOf,anchor,quote_part AS quotePart,kind,body,created_at AS createdAt,
    coalesce(attachments,'[]') AS attachments FROM messages";
macro_rules! request_columns {
    ($detail:literal) => {
        concat!("SELECT id,session_id AS sessionId,run_id AS runId,provider_key AS providerKey,label,",
            $detail,",status,created_at AS createdAt,task_id AS taskId,
            (SELECT workspace_id FROM sessions WHERE sessions.id=requests.session_id) AS workspaceId FROM requests")
    };
}
const REQUESTS: &str = request_columns!("detail");
const REQUEST_HEADERS: &str = request_columns!("rowid AS storageRow");
const KINDS: &[&str] = &[
    "note",
    "question",
    "reference",
    "decision",
    "result",
    "handoff",
];
const STATUSES: &[&str] = &[
    "starting",
    "ready",
    "working",
    "waiting",
    "review",
    "offline",
    "unknown",
    "stopped",
    "failed",
    "connected",
];
const LOG_LIMIT: i64 = 160;

/// The board holds the relay secret, Space secrets and room admin tokens, so the database and
/// its WAL / shared-memory files are readable by this user only (SQLite gives new -wal / -shm
/// files the database file's mode). Windows keeps the per-user profile ACLs.
fn restrict_to_owner(path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut files = vec![path.to_path_buf()];
        for suffix in ["-wal", "-shm", "-journal"] {
            let mut name = path.as_os_str().to_owned();
            name.push(suffix);
            files.push(std::path::PathBuf::from(name));
        }
        for file in files.iter().filter(|f| f.is_file()) {
            let _ = std::fs::set_permissions(file, std::fs::Permissions::from_mode(0o600));
        }
    }
    #[cfg(not(unix))]
    let _ = path;
}

#[derive(Clone)]
pub struct Store {
    db: Arc<Mutex<Connection>>,
    /// Set when this process runs a board command for an agent on another machine (guest.rs).
    guest: Option<Arc<str>>,
}

impl Store {
    pub fn open(path: &Path) -> std::result::Result<Self, String> {
        Self::initialize(path).map_err(|err| err.to_string())
    }

    fn initialize(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent().filter(|p| !p.as_os_str().is_empty()) {
            std::fs::create_dir_all(parent)?;
        }
        let mut db = Connection::open(path)?;
        db.busy_timeout(Duration::from_secs(5))?;
        let mut backup = migration::backup(&db, path)?;
        if backup.is_none() {
            db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;")?;
        }
        restrict_to_owner(path);
        // SQLite requires foreign keys disabled *before* the transaction that rebuilds
        // a referenced parent. Other connections keep enforcing their own constraints.
        let before: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
        db.pragma_update(None, "foreign_keys", before >= 4)?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let version: i64 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
        if version > migration::VERSION {
            return Err("This workspace database was written by a newer Century version.".into());
        }
        if version == 0 {
            tx.execute_batch(include_str!("store/schema.sql"))?;
        }
        session_admin::initialize(&tx)?;
        if version < 2 {
            tx.execute_batch(include_str!("store/handoffs.sql"))?;
            tx.pragma_update(None, "user_version", 2)?;
        }
        let new_sample = !tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM workspaces WHERE id='sample')",
            [],
            |r| r.get::<_, bool>(0),
        )?;
        if new_sample {
            sample::seed(&tx)?;
        }
        if version < 3 {
            tx.execute_batch(include_str!("store/collaboration.sql"))?;
            tx.execute("INSERT INTO task_participants(task_id,session_id) SELECT task_id,id FROM sessions WHERE task_id IS NOT NULL",[])?;
            tx.pragma_update(None, "user_version", 3)?;
        }
        if version < 3 || new_sample {
            sample::upgrade_conversation(&tx)?;
            // Preserve earlier direct inbox history. Historical posts can never enqueue provider turns.
            tx.execute("INSERT OR IGNORE INTO board_deliveries(message_id,session_id,run_id,state)
                SELECT m.id,s.id,s.run_id,'inbox' FROM messages m JOIN sessions s ON s.id=m.recipient_id
                WHERE ?1 OR s.workspace_id='sample'",[version<3])?;
        }
        if version < 4 {
            tx.execute_batch(include_str!("store/projects.sql"))?;
            for workspace in query(&tx, "SELECT id FROM workspaces", "", [])? {
                projects::install_stages(&tx, field(&workspace, "id"), None)?;
            }
            tx.pragma_update(None, "user_version", 4)?;
        } else if new_sample {
            projects::install_stages(&tx, "sample", None)?;
        }
        if version < 4 || new_sample {
            // This built-in request has a known task. Earlier real approvals did
            // not record one, and the session could have changed focus since then.
            tx.execute(
                "UPDATE requests SET task_id='sample-retry' WHERE id='sample-approval'
                AND session_id='sample-tests' AND provider_key='sample-lost-reply'
                AND EXISTS(SELECT 1 FROM tasks WHERE id='sample-retry' AND workspace_id='sample')",
                [],
            )?;
        }
        if before < 4 && tx.prepare("PRAGMA foreign_key_check")?.exists([])? {
            return Err(
                "The board contains broken references. The project migration was rolled back."
                    .into(),
            );
        }
        card_tools::initialize(&tx)?;
        tx.execute_batch(include_str!("store/room.sql"))?;
        relay_profiles::initialize(&tx)?;
        relay_routes::initialize(&tx)?;
        team_mirror::initialize(&tx)?;
        tx.execute_batch(include_str!("store/insights.sql"))?;
        tx.execute_batch("CREATE INDEX IF NOT EXISTS logs_session_time ON logs(session_id, created_at);")?;
        board_order::initialize(&tx)?;
        task_admin::initialize(&tx)?;
        agent_activity::initialize(&tx)?;
        checkpoints::initialize(&tx)?;
        read_marks::initialize(&tx)?;
        named_posts::initialize(&tx)?;
        search::initialize(&tx)?;
        space_channels::initialize(&tx)?;
        space_rejoin::initialize(&tx)?;
        attachments::initialize(&tx)?;
        quotes::initialize(&tx)?;
        agent_profiles::initialize(&tx)?;
        agent_autostart::initialize(&tx)?;
        agent_prompts::initialize(&tx)?;
        phone_notify::initialize(&tx)?;
        card_proposals::initialize(&tx)?;
        context_care::initialize(&tx)?;
        claude_usage::initialize(&tx)?;
        conversations::initialize(&tx)?;
        away::initialize(&tx)?;
        tx.execute_batch(include_str!("store/card_cost.sql"))?;
        swaps::initialize(&tx)?;
        stop_line::initialize(&tx)?;
        paused::initialize(&tx)?;
        colab::initialize(&tx)?;
        colab_ask::initialize(&tx)?;
        night::initialize(&tx)?;
        remote::initialize(&tx)?;
        card_transfer::initialize(&tx)?;
        memory::initialize(&tx)?;
        turns::initialize(&tx)?;
        key_check::initialize(&tx)?;
        session_admin::run_space_agents_in_century(&tx)?;
        migration::prepare(&tx, backup.as_ref().map(|b| b.name.as_str()))?;
        if version != migration::VERSION {
            tx.pragma_update(None, "user_version", migration::VERSION)?;
        }
        tx.commit()?;
        if let Some(copy) = &mut backup {
            copy.keep();
        }
        db.pragma_update(None, "foreign_keys", true)?;
        migration::resume(&mut db)?;
        if backup.is_some() {
            // Closing releases the exclusive upgrade lock. Old binaries now reject
            // the version before they can start background or detached writers.
            drop(db);
            return Self::initialize(path);
        }
        Ok(Self {
            db: Arc::new(Mutex::new(db)),
            guest: guest::from_env(),
        })
    }

    /// SQLite's `data_version`: changes when another connection commits. Cheap (no
    /// transaction), so `century-board wait` can skip the inbox query when nothing moved.
    pub fn data_version(&self) -> std::result::Result<i64, String> {
        let db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        db.pragma_query_value(None, "data_version", |r| r.get(0)).map_err(|err| err.to_string())
    }

    /// Whether this process runs a board command for an agent on another machine.
    pub(crate) fn for_guest(&self) -> bool {
        self.guest.is_some()
    }

    pub fn apply(&self, op: &str, p: Value) -> std::result::Result<Value, String> {
        self.run(op, &p).map_err(|err| err.to_string())
    }

    fn run(&self, op: &str, p: &Value) -> Result<Value> {
        if !p.is_object() {
            return Err("Expected an object for this operation.".into());
        }
        if let Some(guest) = &self.guest {
            guest::check(&*self.db.lock().map_err(|_| "The local board connection is unavailable.")?, guest, p)?;
        }
        if matches!(op, "task.files" | "task.skills" | "peer.files" | "file.preview" | "file.view" | "file.browse" | "file.attach" | "file.pick" | "file.reveal") {
            return card_tools::files(self, op, p);
        }
        if op == "project.reveal" {
            // Read the folder in a short transaction; Finder / Explorer opens outside the lock.
            let dir = {
                let mut db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
                let tx = db.transaction_with_behavior(TransactionBehavior::Deferred)?;
                project_admin::folder(&tx, p)?
            };
            card_tools::reveal_folder(&dir)?;
            return Ok(Value::Bool(true));
        }
        let behavior = match op {
            "task.steps" | "peer.steps" => TransactionBehavior::Deferred,
            "remote.get" | "remote.scope" | "remote.check" | "snapshot" | "workspace.get" | "session.get" | "session.logs" | "session.log" | "message.read"
            | "session.inbox" | "task.get" | "task.thread" | "task.context" | "request.get"
            | "task.members" | "session.tasks" | "quotas.claude" | "paused.holds" | "insights.read" | "search.query" | "search.agent" => TransactionBehavior::Deferred,
            op if agent_profiles::read_only(op) || agent_autostart::read_only(op) || agent_prompts::read_only(op)
                || turns::read_only(op) || memory::read_only(op) || context_care::read_only(op) || conversations::read_only(op) || agent_activity::read_only(op) => TransactionBehavior::Deferred,
            _ => TransactionBehavior::Immediate,
        };
        let mut db = self
            .db
            .lock()
            .map_err(|_| "The local board connection is unavailable.")?;
        let scan = op == "unread.named" && named_posts::behind(&db);
        let behavior = if op == "unread.named" && !scan { TransactionBehavior::Deferred } else { behavior };
        let tx = db.transaction_with_behavior(behavior)?;
        let result = match op {
            "task.steps" | "step.add" | "step.toggle" => card_tools::steps(&tx, op, p)?,
            "session.listen" | "session.listen-end" => agent_activity::listen(&tx, op, p)?,
            "session.oncall" => agent_activity::oncall(&tx)?,
            "session.idle" => agent_activity::set_idle(&tx, p)?,
            "session.checkpoint.get" => checkpoints::get(&tx, p)?,
            "session.checkpoint.set" => checkpoints::set_enabled(&tx, p)?,
            "session.checkpoint.mark" => checkpoints::mark(&tx, p)?,
            "session.checkpoint.hint" => checkpoints::mark_hint(&tx, p)?,
            op if agent_profiles::is_op(op) => agent_profiles::op(&tx, op, p)?,
            op if agent_autostart::is_op(op) => agent_autostart::op(&tx, op, p)?,
            op if agent_prompts::is_op(op) => agent_prompts::op(&tx, op, p)?,
            op if card_proposals::is_op(op) => card_proposals::op(&tx, op, p)?,
            op if turns::is_op(op) => turns::op(&tx, op, p)?,
            "quotas.claude" => claude_usage::account(&tx)?,
            op if context_care::is_op(op) => context_care::op(&tx, op, p)?,
            op if conversations::is_op(op) => conversations::op(&tx, op, p)?,
            op if away::is_op(op) => away::op(&tx, op, p)?,
            op if night::is_op(op) => night::op(&tx, op, p)?,
            op if op.starts_with("remote.") => remote::op(&tx, op, p)?,
            op if paused::is_op(op) => paused::op(&tx, op, p)?,
            op if stop_line::is_op(op) => stop_line::op(&tx, op, p)?,
            op if colab::is_op(op) => colab::op(&tx, op, p)?,
            op if swaps::is_op(op) => swaps::op(&tx, op, p)?,
            op if memory::is_op(op) => memory::op(&tx, op, p)?,
            "unread.counts" => read_marks::counts(&tx, p)?,
            "unread.mark" => read_marks::mark(&tx, p)?,
            "unread.named" => named_posts::named(&tx, p, scan)?,
            "unread.namedSeen" => named_posts::seen(&tx, p)?,
            "insights.read" => insights::read(&tx, p)?,
            "search.query" => search::query(&tx, p)?,
            "search.agent" => search::agent(&tx, p)?,
            "provider.usage" | "provider.quota" | "provider.plan" => insights::write(&tx, op, p)?,
            "peer.steps" | "peer.step-add" | "peer.step-done" => {
                card_tools::peer_access(&tx,p)?;
                let action=match op {"peer.steps"=>"task.steps","peer.step-add"=>"step.add",_=>"step.toggle"};
                card_tools::steps(&tx,action,p)?
            }
            "snapshot" => {
                let mut data = snapshot(&tx, optional(p, "signalWorkspace", 160)?)?;
                // The UI asks for archived cards only where it shows them (the Board's
                // Archived section): `archivedWorkspace` scopes them, `false` skips them.
                match p.get("archivedWorkspace") {
                    Some(Value::Bool(false)) => data["archivedTasks"] = json!([]),
                    Some(_) => {
                        let workspace = required(p, "archivedWorkspace", 160)?;
                        data["archivedTasks"] = json!(query(&tx, TASKS,
                            "WHERE archived_at IS NOT NULL AND workspace_id=?1 ORDER BY archived_at DESC, id", [workspace])?);
                    }
                    None => {
                        data["archivedTasks"] = json!(query(&tx, TASKS,
                            "WHERE archived_at IS NOT NULL ORDER BY archived_at DESC, id", [])?);
                    }
                }
                if let Some(workspace) = optional(p, "boardWorkspace", 160)? {
                    data["boardWorkspace"] = json!(workspace);
                    data["boardExchanges"] = json!(query(
                        &tx,
                        include_str!("store/board_exchanges.sql"),
                        "",
                        [workspace],
                    )?);
                }
                data
            }
            "workspace.get" => by_id(&tx, WORKSPACES, required(p, "workspaceId", 160)?)?,
            "workspace.create" => projects::create(&tx, p, true)?,
            "project.create" => projects::create(&tx, p, false)?,
            "project.attach" => projects::attach(&tx, p)?,
            "project.rename" => project_admin::rename(&tx, p)?,
            "project.remove" => project_admin::remove(&tx, p)?,
            "idea.capture" => projects::capture(&tx, p)?,
            "idea.assign" => projects::assign(&tx, p)?,
            "input.create" => projects::create_input(&tx, p)?,
            "input.answer" => projects::answer_input(&tx, p)?,
            "task.get" => by_id(&tx, TASKS, required(p, "taskId", 160)?)?,
            "task.create" => create_task(&tx, p)?,
            "task.move" => board_order::move_task(&tx, p)?,
            "task.participate" => collaboration::participate(&tx, p)?,
            "task.archive" => task_admin::archive(&tx, p)?,
            "task.delete" => task_admin::delete(&tx, p)?,
            "task.members" => collaboration::members(&tx, p)?,
            "session.tasks" => {
                let id = required(p, "sessionId", 160)?;
                by_id(&tx, SESSIONS, id)?;
                Value::Array(query(
                    &tx,
                    TASKS,
                    "WHERE id IN (SELECT task_id FROM task_participants WHERE session_id=?1)
                    ORDER BY updated_at DESC,id",
                    [id],
                )?)
            }
            "board.claim" => collaboration::claim(&tx)?,
            "board.finish" => collaboration::finish(&tx, p)?,
            "task.thread" => {
                let id = required(p, "taskId", 160)?;
                by_id(&tx, TASKS, id)?;
                // Optional paging (long channels): `limit` newest posts, older than `beforeSeq`.
                // Without either the whole thread comes back, oldest first, as before.
                let limit = p.get("limit").and_then(Value::as_i64);
                let before = p.get("beforeSeq").and_then(Value::as_i64);
                let mut rows = if limit.is_none() && before.is_none() {
                    query(
                        &tx,
                        handoff::THREAD_MESSAGES,
                        "WHERE m.task_id=?1 ORDER BY m.seq",
                        [id],
                    )?
                } else {
                    query(
                        &tx,
                        handoff::THREAD_MESSAGES,
                        "WHERE m.seq IN (SELECT seq FROM messages WHERE task_id=?1 AND seq<?2
                            ORDER BY seq DESC LIMIT ?3) ORDER BY m.seq",
                        params![id, before.unwrap_or(i64::MAX), limit.map_or(-1, |n| n.clamp(1, 10_000))],
                    )?
                };
                // Turn-taking: the routing line becomes `route`, roots carry owner / lease.
                turns::annotate_thread(&tx, id, &mut rows)?;
                attachments::mark_deleted(&tx, id, &mut rows)?;
                if limit.is_some() || before.is_some() {
                    quotes::preview_older(&tx, id, &mut rows)?;
                }
                Value::Array(rows)
            }
            "task.context" => Value::String(context(&tx, required(p, "taskId", 160)?)?),
            "handoff.prepare" => handoff::prepare(&tx, p)?,
            "handoff.finish" => handoff::finish(&tx, p)?,
            "message.post" => post_message(&tx, p)?,
            // `century-board read ID`: one message in full (wait and inbox shorten long ones).
            "message.read" => {
                let id = required(p, "messageId", 160)?;
                query(&tx, MESSAGES, "WHERE id=?1 OR (length(?1)>=8 AND id LIKE ?1||'%')", [id])?
                    .pop()
                    .ok_or("No message with that ID on this board.")?
            }
            "session.create" => create_session(&tx, p)?,
            "session.restart" => restart_session(&tx, p)?,
            "session.get" => by_id(&tx, SESSIONS, required(p, "sessionId", 160)?)?,
            "session.rename" => session_admin::rename(&tx, p)?,
            "session.delete" => session_admin::delete(&tx, p)?,
            "session.worktree" => session_admin::worktree(&tx, p)?,
            "session.worktree.clear" => session_admin::clear_worktree(&tx, p)?,
            "session.configure" => session_admin::configure(&tx, p)?,
            "session.status" => update_status(&tx, p)?,
            "session.logs" => reader::logs(&tx, p)?,
            "session.log" => reader::log(&tx, p)?,
            "session.inbox" => collaboration::inbox(&tx, p)?,
            "session.attach" => attach_session(&tx, p)?,
            "log.add" => {
                let session = bound_session(&tx, p)?;
                let role = required(p, "role", 40)?;
                let body = p
                    .get("body")
                    .and_then(Value::as_str)
                    .ok_or("Missing log body.")?;
                add_log(&tx, field(&session, "id"), role, body, now())?;
                Value::Bool(true)
            }
            "request.open" => open_request(&tx, p)?,
            "request.get" => by_id(&tx, REQUESTS, required(p, "id", 160)?)?,
            "request.begin" => begin_request(&tx, p)?,
            "request.reopen" => {
                let request = bound_request(&tx, p)?;
                if tx.execute(
                    "UPDATE requests SET status='pending' WHERE id=?1 AND status='sending'",
                    [field(&request, "id")],
                )? == 0
                {
                    return Err("This request is no longer awaiting confirmation.".into());
                }
                by_id(&tx, REQUESTS, field(&request, "id"))?
            }
            "request.resolve" => {
                let session = bound_session(&tx, p)?;
                resolve_request(&tx, &session, required(p, "providerKey", 2048)?)?;
                Value::Bool(true)
            }
            "request.expire" => {
                expire_requests(
                    &tx,
                    required(p, "sessionId", 160)?,
                    required(p, "runId", 160)?,
                )?;
                Value::Bool(true)
            }
            "sample.answer" => sample::answer(&tx, p)?,
            "startup.reconcile" => {
                handoff::recover_local_preparations(&tx)?;
                // A new desktop process has no terminals yet: none of them is quiet.
                tx.execute("DELETE FROM session_idle", [])?;
                tx.execute(
                    "UPDATE board_deliveries SET state='uncertain' WHERE state='claimed'",
                    [],
                )?;
                tx.execute(
                    "UPDATE board_deliveries SET state='inbox' WHERE state='queued'",
                    [],
                )?;
                tx.execute(
                    "UPDATE requests SET status='expired' WHERE status IN ('pending','sending')
                    AND session_id IN (SELECT id FROM sessions WHERE mode='managed')",
                    [],
                )?;
                tx.execute(
                    "UPDATE sessions SET status='offline',updated_at=?1 WHERE mode='managed'
                    AND status NOT IN ('stopped','failed','offline')",
                    [now()],
                )?;
                // A new desktop process has no handle to a previously launched native terminal.
                tx.execute("UPDATE sessions SET status='unknown' WHERE mode='linked' AND status='connected'", [])?;
                Value::Bool(true)
            }
            _ => return Err(format!("Unknown board operation: {op}").into()),
        };
        tx.commit()?;
        Ok(result)
    }
}

pub(crate) fn now_ms() -> i64 {
    now()
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
fn new_id() -> String {
    Uuid::new_v4().to_string()
}

fn required<'a>(p: &'a Value, key: &str, limit: usize) -> Result<&'a str> {
    optional(p, key, limit)?.ok_or_else(|| format!("{} is required.", key).into())
}

fn message_body(p: &Value) -> Result<&str> {
    let text = p["body"].as_str().ok_or("body must be text.")?;
    if text.trim().is_empty() {
        return Err("body is required.".into());
    }
    if text.chars().count() > 32_768 || text.contains('\0') {
        return Err("body must contain up to 32768 characters of plain text.".into());
    }
    Ok(text)
}

fn optional<'a>(p: &'a Value, key: &str, limit: usize) -> Result<Option<&'a str>> {
    let Some(value) = p.get(key).filter(|v| !v.is_null()) else {
        return Ok(None);
    };
    let text = value
        .as_str()
        .ok_or_else(|| format!("{key} must be text."))?
        .trim();
    if text.chars().count() > limit || text.contains('\0') {
        return Err(format!("{key} must contain up to {limit} characters of plain text.").into());
    }
    Ok((!text.is_empty()).then_some(text))
}

fn choice<'a>(value: &'a str, options: &[&str], field: &str) -> Result<&'a str> {
    if options.contains(&value) {
        Ok(value)
    } else {
        Err(format!("Unknown {field}: {value}").into())
    }
}

fn field<'a>(record: &'a Value, key: &str) -> &'a str {
    record[key]
        .as_str()
        .expect("text field in board projection")
}

fn clipped(text: &str, limit: usize) -> String {
    if let Some((end, _)) = text.char_indices().nth(limit) {
        format!("{}…", &text[..end])
    } else {
        text.to_owned()
    }
}

// Every projection and WHERE clause is a private constant. All user values are bound parameters.
fn query(db: &Connection, base: &str, clause: &str, params: impl Params) -> Result<Vec<Value>> {
    use rusqlite::types::ValueRef;
    let mut statement = db.prepare_cached(&format!("{base} {clause}"))?;
    let names: Vec<String> = statement
        .column_names()
        .into_iter()
        .map(str::to_owned)
        .collect();
    let rows = statement.query_map(params, |r| {
        let mut out = Map::with_capacity(names.len());
        for (index, key) in names.iter().enumerate() {
            let value = match r.get_ref(index)? {
                ValueRef::Null => Value::Null,
                ValueRef::Integer(n)
                    if matches!(key.as_str(), "sample" | "folderless" | "done" | "quotePart") =>
                {
                    Value::Bool(n != 0)
                }
                ValueRef::Integer(n) => Value::from(n),
                ValueRef::Real(n) => Value::from(n),
                ValueRef::Text(_) if key == "anchor" => {
                    serde_json::from_str(&r.get::<_, String>(index)?).unwrap_or(Value::Null)
                }
                // Chat attachments are stored as a JSON array (store/attachments.rs).
                ValueRef::Text(_) if key == "attachments" => {
                    serde_json::from_str(&r.get::<_, String>(index)?).unwrap_or_else(|_| json!([]))
                }
                ValueRef::Text(_) => Value::String(r.get::<_, String>(index)?),
                ValueRef::Blob(_) => {
                    return Err(rusqlite::Error::InvalidColumnType(
                        index,
                        key.clone(),
                        rusqlite::types::Type::Blob,
                    ))
                }
            };
            out.insert(key.clone(), value);
        }
        Ok(Value::Object(out))
    })?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

fn by_id(db: &Connection, base: &str, id: &str) -> Result<Value> {
    query(db, base, "WHERE id=?1", [id])?
        .pop()
        .ok_or_else(|| "The requested record no longer exists.".into())
}

/// Batch 1 S3: a project whose folder is gone from disk says so (`missing`), so the Ctrl+P
/// switcher can offer Locate… instead of opening a broken project. Local check only.
fn mark_missing_folders(workspaces: &mut Value) {
    for ws in workspaces.as_array_mut().into_iter().flatten() {
        let path = ws["path"].as_str().unwrap_or("").to_owned();
        let skip = ws["sample"] == true || ws["folderless"] == true || path.is_empty();
        ws["missing"] = Value::Bool(!skip && !Path::new(&path).is_dir());
    }
}

fn snapshot(db: &Connection, signal_workspace: Option<&str>) -> Result<Value> {
    // Previews never show a request card's tagged line (crate::prompts): only its words.
    let messages =
        "SELECT id,seq,task_id AS taskId,author,session_id AS sessionId,recipient_id AS recipientId,reply_to AS replyTo,quote_of AS quoteOf,anchor,quote_part AS quotePart,
        kind,substr(CASE
            WHEN instr(body,char(10)||'century-request: {')>0 THEN substr(body,1,instr(body,char(10)||'century-request: {')-1)
            WHEN instr(body,char(10)||'century-answer: {')>0 THEN substr(body,1,instr(body,char(10)||'century-answer: {')-1)
            WHEN instr(body,char(10)||'century-request-status: {')>0 THEN substr(body,1,instr(body,char(10)||'century-request-status: {')-1)
            WHEN instr(body,char(10)||'century-memory:{')>0 THEN substr(body,1,instr(body,char(10)||'century-memory:{')-1)
            WHEN instr(body,char(10)||'century-route: {')>0 THEN substr(body,1,instr(body,char(10)||'century-route: {')-1)
            WHEN instr(body,char(10)||'century-turn: {')>0 THEN substr(body,1,instr(body,char(10)||'century-turn: {')-1)
            WHEN instr(body,char(10)||'```century-answers'||char(10))>0 THEN substr(body,1,instr(body,char(10)||'```century-answers'||char(10))-1)
            WHEN instr(body,char(10)||'```century-setup'||char(10))>0 THEN substr(body,1,instr(body,char(10)||'```century-setup'||char(10))-1)
            WHEN instr(body,char(10)||'```century-run'||char(10))>0 THEN substr(body,1,instr(body,char(10)||'```century-run'||char(10))-1)
            WHEN instr(body,char(10)||'```century-cards'||char(10))>0 THEN substr(body,1,instr(body,char(10)||'```century-cards'||char(10))-1)
            ELSE body END,1,360) AS body,created_at AS createdAt,
            coalesce(attachments,'[]') AS attachments FROM messages";
    let mut data = json!({
        "workspaces": query(db,WORKSPACES,"ORDER BY sample DESC, name COLLATE NOCASE, id",[])?,
        "sessions": query(db,SESSIONS,"ORDER BY updatedAt DESC, id",[])?,
        "tasks": query(db,TASKS,"WHERE archived_at IS NULL ORDER BY updated_at DESC, id",[])?,
        "projectStages": query(db,projects::STAGES,"ORDER BY workspace_id,position",[])?,
        "ideas": query(db,projects::IDEAS,"WHERE assigned_task_id IS NULL ORDER BY created_at DESC,id",[])?,
        "inputs": query(db,projects::INPUTS,"WHERE answer_id IS NULL
            AND session_id NOT IN (SELECT session_id FROM deleted_sessions) ORDER BY created_at DESC,id",[])?,
        "participants": query(db,"SELECT task_id AS taskId,session_id AS sessionId FROM task_participants","ORDER BY task_id,session_id",[])?,
        "teamLinks": query(db,"SELECT task_id AS taskId,session_id AS sessionId,last_error AS error,EXISTS(SELECT 1 FROM anchor_support a WHERE a.task_id=l.task_id AND a.session_id=l.session_id) AS anchorVersion FROM team_links l","",[])?,
        "desktopHosts": query(db,"SELECT DISTINCT task_id AS taskId FROM room_grants","",[] )?,
        "teamRelay": room::relay_snapshot(db)?,
        "teamRelayRooms": query(db,"SELECT task_id AS taskId,room_id AS roomId,url FROM team_relay_rooms","",[])?,
        "localSpaces": room::spaces_snapshot(db)?,
        "messages": query(db,messages,"WHERE seq IN (SELECT seq FROM messages WHERE task_id NOT IN
            (SELECT id FROM tasks WHERE archived_at IS NOT NULL) ORDER BY seq DESC LIMIT 100) ORDER BY seq",[])?,
        "requests": reader::requests(db)?,
        "prompts": agent_prompts::snapshot(db)?,
        "review": away::review(db)?,
        "away": away::snapshot(db)?,
        "swaps": swaps::snapshot(db)?,
        "stopLine": stop_line::snapshot(db)?,
        "paused": paused::snapshot(db)?,
        "night": night::snapshot(db)?,
        "memory": memory::snapshot(db)?,
        "phoneNotify": phone_notify::snapshot(db)?,
        // The name this device signs answers with, so the UI can say "This Mac" for it.
        "thisDevice": team_mirror::device_label(),
        "thisPlatform": match std::env::consts::OS { "macos" => "darwin", "windows" => "win32", os => os },
    });
    mark_missing_folders(&mut data["workspaces"]);
    room::add_presence(db, &mut data["sessions"])?;
    agent_activity::annotate(db, &mut data["sessions"])?;
    checkpoints::annotate(db, &mut data["sessions"])?;
    agent_profiles::annotate(db, &mut data["sessions"])?;
    agent_autostart::annotate(db, &mut data["sessions"])?;
    context_care::annotate(db, &mut data["sessions"])?;
    if let Some(workspace) = signal_workspace {
        // Other busy workspaces must not push a visible conversation out of the overview.
        // Include each reply's question even when it predates the hundred recent posts.
        let recent = "WHERE seq IN (
            WITH recent AS (
                SELECT m.seq,m.task_id,coalesce(m.reply_to,m.quote_of) AS reply_to FROM messages m
                JOIN tasks t ON t.id=m.task_id WHERE t.workspace_id=?1 AND t.archived_at IS NULL
                ORDER BY m.seq DESC LIMIT 100
            )
            SELECT seq FROM recent UNION SELECT q.seq FROM recent r
            JOIN messages q ON q.id=r.reply_to AND q.task_id=r.task_id
        ) ORDER BY seq";
        data["overviewWorkspace"] = json!(workspace);
        data["overviewMessages"] = json!(query(db, messages, recent, [workspace])?);
        // The transcript is already bounded per session. Return counts only,
        // scoped to the visible checkout and at most twelve bins per session.
        // The newest log time comes from one index lookup per session (logs_session_time),
        // so only the last hour of rows is read instead of every log row in the checkout.
        let bins = "WITH last AS (
                SELECT (max((SELECT max(l.created_at) FROM logs l WHERE l.session_id=s.id)) / 300000) * 300000 AS bucket
                FROM sessions s WHERE s.workspace_id=?1
            ), samples AS (
                SELECT l.session_id, (l.created_at / 300000) * 300000 AS bucket
                FROM sessions s JOIN logs l ON l.session_id=s.id, last
                WHERE s.workspace_id=?1 AND l.created_at >= last.bucket - 3300000
            ) SELECT session_id AS sessionId, bucket AS bucketStart, count(*) AS count
              FROM samples GROUP BY session_id, bucket ORDER BY session_id, bucket";
        data["signalLogBins"] = json!(query(db, bins, "", [workspace])?);
    }
    Ok(data)
}

fn workspace_path(raw: &str) -> Result<String> {
    let path = Path::new(raw);
    if !path.is_absolute() || !path.is_dir() {
        return Err("Choose an existing folder using its absolute path.".into());
    }
    let canonical = path.canonicalize()?;
    let path = canonical
        .to_str()
        .ok_or("This folder path is not valid Unicode.")?;
    #[cfg(windows)]
    {
        if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
            return Ok(format!(r"\\{rest}"));
        }
        Ok(path.strip_prefix(r"\\?\").unwrap_or(path).to_owned())
    }
    #[cfg(not(windows))]
    Ok(path.to_owned())
}

fn create_task(db: &Connection, p: &Value) -> Result<Value> {
    let workspace = required(p, "workspaceId", 160)?;
    by_id(db, WORKSPACES, workspace)?;
    let title = required(p, "title", 240)?;
    let goal = optional(p, "goal", 8192)?.unwrap_or("");
    let stage = projects::task_stage(db, workspace, optional(p, "stage", 160)?)?;
    let end = match optional(p, "position", 8)? {
        None | Some("top") => false,
        Some("end") => true,
        Some(_) => return Err("Choose top or end for the card position.".into()),
    };
    let id = new_id();
    let rank = board_order::edge_rank(db, workspace, &stage, end, &id)?;
    db.execute(
        "INSERT INTO tasks(id,workspace_id,title,goal,stage,updated_at,rank) VALUES(?1,?2,?3,?4,?5,?6,?7)",
        params![id, workspace, title, goal, stage, now(), rank],
    )?;
    if let Some(value) = p.get("participantIds").filter(|v| !v.is_null()) {
        let participants = value
            .as_array()
            .ok_or("participantIds must be a list of session IDs.")?;
        for entry in participants {
            let session_id = entry
                .as_str()
                .ok_or("Each participant must be a session ID.")?;
            same_workspace(&by_id(db, SESSIONS, session_id)?, workspace)?;
            collaboration::join(db, &id, session_id)?;
        }
    }
    by_id(db, TASKS, &id)
}

fn same_workspace(record: &Value, workspace: &str) -> Result<()> {
    if record["workspaceId"] != workspace {
        return Err("Choose a session and task in the same workspace.".into());
    }
    Ok(())
}

fn create_session(db: &Connection, p: &Value) -> Result<Value> {
    let workspace_id = required(p, "workspaceId", 160)?;
    let workspace = by_id(db, WORKSPACES, workspace_id)?;
    let provider = choice(
        required(p, "provider", 32)?,
        &["Codex", "Claude", "Grok", "Agy", "OpenCode", "Pi", "Other"],
        "provider",
    )?;
    let name = match optional(p, "name", 160)? {
        Some(name) => name.to_owned(),
        None => collaboration::default_name(db, workspace_id, provider)?,
    };
    let mode = choice(
        required(p, "mode", 32)?,
        &["managed", "linked", "sample"],
        "session mode",
    )?;
    if workspace["sample"] == true && mode != "sample" {
        return Err("Open a real folder to start or link a live session.".into());
    }
    if workspace["sample"] != true && mode == "sample" {
        return Err("Sample sessions belong in the sample workspace.".into());
    }
    if mode == "managed" && provider != "Codex" {
        return Err("Choose Codex for a managed session.".into());
    }
    let locator = optional(p, "locator", 4096)?.unwrap_or("");
    let open_terminal = p
        .get("openTerminal")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    if workspace["folderless"] == true && (mode == "managed" || open_terminal) {
        return Err("Attach a folder to this project before launching a tool.".into());
    }
    if mode == "linked" && locator.is_empty() && !open_terminal {
        return Err("Enter the IDE or terminal location for this session.".into());
    }
    let task = optional(p, "taskId", 160)?;
    if let Some(task) = task {
        same_workspace(&by_id(db, TASKS, task)?, workspace_id)?;
    }
    let status = match mode {
        "managed" => "starting",
        "sample" => "ready",
        _ => "unknown",
    };
    let id = new_id();
    db.execute("INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,task_id,locator,updated_at)
        VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)",
        params![id,workspace_id,name,provider,mode,status,new_id(),task,locator,now()])?;
    if let Some(task) = task {
        collaboration::join(db, task, &id)?;
    }
    by_id(db, SESSIONS, &id)
}

fn restart_session(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    let current = by_id(db, SESSIONS, id)?;
    let old_run = field(&current, "runId");
    expire_requests(db, id, old_run)?;
    let next_run = new_id();
    let status = if current["mode"] == "managed" {
        "starting"
    } else {
        "connected"
    };
    db.execute(
        "UPDATE sessions SET run_id=?2, status=?3, updated_at=?4 WHERE id=?1",
        params![id, next_run, status, now()],
    )?;
    if current["mode"] == "managed" {
        // Questions put to this agent while its run was down (blind test #4: "@PcCodex hi"
        // before anyone started it) become turns of the new run, unless it already answered.
        db.execute(
            "UPDATE board_deliveries SET state='queued',run_id=?2,next_attempt=0
             WHERE session_id=?1 AND state IN ('inbox','queued') AND run_id<>?2 AND message_id IN (
               SELECT m.id FROM messages m WHERE m.recipient_id=?1 AND m.kind='question' AND m.created_at>?3
               AND NOT EXISTS (SELECT 1 FROM messages r WHERE r.reply_to=m.id AND r.session_id=?1))",
            params![id, next_run, now() - 86_400_000],
        )?;
    }
    by_id(db, SESSIONS, id)
}

fn bound_session(db: &Connection, p: &Value) -> Result<Value> {
    let session = by_id(db, SESSIONS, required(p, "sessionId", 160)?)?;
    if session["runId"] != required(p, "runId", 160)? {
        return Err("This notification belongs to a different run.".into());
    }
    Ok(session)
}

fn ended(status: &str) -> bool {
    matches!(status, "offline" | "stopped" | "failed")
}

fn update_status(db: &Connection, p: &Value) -> Result<Value> {
    let current = bound_session(db, p)?;
    let id = field(&current, "id");
    let run = field(&current, "runId");
    let incoming = choice(required(p, "status", 24)?, STATUSES, "status")?;
    if current["mode"] == "managed" && ended(field(&current, "status")) {
        return Ok(current);
    }
    let mut status = incoming;
    if ended(status) {
        expire_requests(db, id, run)?;
        db.execute("UPDATE board_deliveries SET state='inbox' WHERE session_id=?1 AND run_id=?2 AND state='queued'",params![id,run])?;
    } else if matches!(status, "ready" | "working" | "review") && has_open_requests(db, id, run)? {
        status = "waiting";
    }
    db.execute(
        "UPDATE sessions SET status=?2,updated_at=?3 WHERE id=?1",
        params![id, status, now()],
    )?;
    by_id(db, SESSIONS, id)
}

fn attach_session(db: &Connection, p: &Value) -> Result<Value> {
    let task_id = required(p, "taskId", 160)?;
    let session_id = required(p, "sessionId", 160)?;
    let session = by_id(db, SESSIONS, session_id)?;
    let task = by_id(db, TASKS, task_id)?;
    same_workspace(&session, field(&task, "workspaceId"))?;
    collaboration::join(db, task_id, session_id)?;
    db.execute(
        "UPDATE sessions SET task_id=?2,updated_at=?3 WHERE id=?1",
        params![session_id, task_id, now()],
    )?;
    by_id(db, SESSIONS, session_id)
}

fn post_message(db: &Connection, p: &Value) -> Result<Value> {
    if p["quotePart"] == true { return Err("Only a consented excerpt can create a quote part.".into()); }
    if p["quoteOf"].is_null() && (!p["anchor"].is_null() || !p["excerptId"].is_null()) {
        return Err("A comment anchor requires a quote.".into());
    }
    if !p["quoteOf"].is_null() {
        return quotes::post(db, p);
    }
    if let Some(question) = optional(p, "replyTo", 160)? {
        if let Some(input) = projects::input_for_question(db, question)? {
            return projects::reply(db, &input, p);
        }
    }
    if optional(p, "sessionId", 160)?.is_none() {
        let (task, to) = match optional(p, "replyTo", 160)? {
            Some(parent) => {
                let parent = by_id(db, MESSAGES, parent)?;
                (field(&parent, "taskId").to_owned(), parent["sessionId"].as_str().map(str::to_owned))
            }
            None => (
                optional(p, "taskId", 160)?.unwrap_or_default().to_owned(),
                optional(p, "recipientId", 160)?.map(str::to_owned),
            ),
        };
        space_channels::ensure_post_reaches_room(db, &task, to.as_deref())?;
    }
    // Turn-taking: who this post is a turn for, decided once here and written into it.
    let mut p = p.clone();
    turns::decide(db, &mut p)?;
    let message = save_message(db, &p)?;
    collaboration::route(db, &message, None)?;
    settle_questions(db, &message)?;
    let mut shown = [message];
    turns::annotate(&mut shown);
    let [message] = shown;
    Ok(message)
}

/// A post that answers an agent's open question by other means than its card or Reply button
/// (projects::settle_inputs, agent_prompts::settle_asks).
fn settle_questions(db: &Connection, message: &Value) -> Result<()> {
    if message["quotePart"] == true || !message["quoteOf"].is_null() || agent_prompts::is_marker(message["body"].as_str().unwrap_or("")) {
        return Ok(());
    }
    projects::settle_inputs(db, message)?;
    agent_prompts::settle_asks(db, message)
}

fn save_message(db: &Connection, p: &Value) -> Result<Value> {
    save_message_with_id(db, p, &new_id())
}

fn save_message_with_id(db: &Connection, p: &Value, id: &str) -> Result<Value> {
    let quote = quotes::validate(db, p, id)?;
    let reply_to = optional(p, "replyTo", 160)?;
    let parent = reply_to.map(|id| by_id(db, MESSAGES, id)).transpose()?;
    let requested_task = optional(p, "taskId", 160)?;
    let requested_recipient = optional(p, "recipientId", 160)?;
    let (task_id, recipient_id, kind) = if let Some(question) = &parent {
        if question["kind"] != "question" {
            return Err("A reply must refer to a question.".into());
        }
        let task = field(question, "taskId");
        let recipient = question["sessionId"].as_str();
        if requested_task.is_some_and(|v| v != task)
            || requested_recipient.is_some_and(|v| Some(v) != recipient)
        {
            return Err("The task or recipient conflicts with the original question.".into());
        }
        (task, recipient, "reply")
    } else {
        let kind = choice(
            optional(p, "kind", 24)?.unwrap_or("note"),
            KINDS,
            "message kind",
        )?;
        (
            requested_task.ok_or("taskId is required.")?,
            requested_recipient,
            kind,
        )
    };
    let task = by_id(db, TASKS, task_id)?;
    let workspace_id = field(&task, "workspaceId");
    let attachments = attachments::for_post(db, task_id, p)?;
    // A post with files may have no text.
    let body = match (&attachments, p["body"].as_str()) {
        (Some(_), None) => "",
        (Some(_), Some(text)) if text.trim().is_empty() => "",
        _ => message_body(p)?,
    };
    let session_id = optional(p, "sessionId", 160)?;
    // A room's history may name a member this device has since retired (deleted_sessions: it
    // left the room, retire_orphan_proxies). Importing that history must not fail: one post to
    // a departed member stopped KJ's whole #general room at one sequence (2026-12-21). Local
    // posts still need a live session.
    let imported = p["remoteImport"] == true;
    let lookup = |id: &str| -> Result<Value> {
        match by_id(db, SESSIONS, id) {
            Ok(row) => Ok(row),
            Err(_) if imported => db
                .query_row("SELECT workspace_id,name FROM sessions WHERE id=?1", [id], |r| {
                    Ok(json!({"id":id,"workspaceId":r.get::<_, String>(0)?,"name":r.get::<_, String>(1)?}))
                })
                .optional()?
                .ok_or_else(|| "The requested record no longer exists.".into()),
            Err(e) => Err(e),
        }
    };
    let sender = session_id.map(lookup).transpose()?;
    if let Some(s) = &sender {
        same_workspace(s, workspace_id)?;
    }
    if let Some(id) = recipient_id {
        same_workspace(&lookup(id)?, workspace_id)?;
    }
    let author = match &sender {
        Some(s) => field(s, "name"),
        None => optional(p, "author", 160)?.unwrap_or("You"),
    };
    let t = now();
    db.execute(
        "INSERT INTO messages(id,task_id,author,session_id,recipient_id,kind,body,created_at,reply_to,attachments,quote_of,anchor,quote_part)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13)",
        params![id, task_id, author, session_id, recipient_id, kind, body, t,reply_to,attachments,quote,
            p.get("anchor").filter(|a| !a.is_null()).map(Value::to_string),p["quotePart"] == true],
    )?;
    db.execute(
        "UPDATE tasks SET updated_at=?2 WHERE id=?1",
        params![task_id, t],
    )?;
    by_id(db, MESSAGES, &id)
}

fn context(db: &Connection, id: &str) -> Result<String> {
    use std::fmt::Write;
    let task = by_id(db, TASKS, id)?;
    let workspace = by_id(db, WORKSPACES, field(&task, "workspaceId"))?;
    let stage_label: String = db.query_row(
        "SELECT label FROM project_stages WHERE workspace_id=?1 AND stage=?2",
        params![field(&workspace, "id"), field(&task, "stage")],
        |r| r.get(0),
    )?;
    let checkout = if workspace["folderless"] == true {
        "No folder attached"
    } else {
        field(&workspace, "path")
    };
    let mut out = format!(
        "Task: {}\nTask ID: {}\nWorkspace: {}\nCheckout: {}\nStage: {}\nGoal: {}\n",
        field(&task, "title"),
        id,
        field(&workspace, "name"),
        checkout,
        stage_label,
        field(&task, "goal")
    );
    // Keep decisions and evidence available after newer conversation pushes them off the overview.
    let mut rows = query(db,MESSAGES,"WHERE seq IN (
        SELECT seq FROM (SELECT seq,kind,ROW_NUMBER() OVER (PARTITION BY kind ORDER BY seq DESC) AS rank
        FROM messages WHERE task_id=?1) WHERE rank<=CASE WHEN kind IN ('note','handoff') THEN 2 ELSE 5 END)
        ORDER BY seq",[id])?;
    // W3: Space channel edits and deletes (the relay overlay) as people see them.
    space_channels::overlay(db, &mut rows)?;
    if !rows.is_empty() {
        out.push_str("\nConversation and evidence\n");
    }
    for row in rows {
        writeln!(
            &mut out,
            "- [{}] {}: {}",
            field(&row, "kind"),
            field(&row, "author"),
            clipped(field(&row, "body"), 850)
        )?;
    }
    Ok(out)
}

fn add_log(db: &Connection, id: &str, role: &str, body: &str, at: i64) -> Result<()> {
    // Provider messages are reader content. System and tool telemetry retain
    // their existing per-row cap as well as the shared per-session count cap.
    let telemetry;
    let stored = if matches!(role, "agent" | "user") {
        body
    } else {
        telemetry = clipped(body, 4096);
        &telemetry
    };
    db.execute(
        "INSERT INTO logs(session_id,role,body,created_at) VALUES(?1,?2,?3,?4)",
        params![id, role, stored, at],
    )?;
    db.execute(
        "DELETE FROM logs WHERE session_id=?1 AND seq<=(SELECT seq FROM logs WHERE
        session_id=?1 ORDER BY seq DESC LIMIT 1 OFFSET ?2)",
        params![id, LOG_LIMIT],
    )?;
    Ok(())
}

fn has_open_requests(db: &Connection, id: &str, run: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS (SELECT 1 FROM requests WHERE session_id=?1 AND run_id=?2
        AND status IN ('pending','sending'))",
        params![id, run],
        |r| r.get(0),
    )?)
}

fn expire_requests(db: &Connection, id: &str, run: &str) -> Result<()> {
    db.execute("UPDATE requests SET status='expired' WHERE session_id=?1 AND run_id=?2 AND status IN ('pending','sending')",params![id,run])?;
    agent_prompts::expire_run(db, id, run)?;
    Ok(())
}

fn open_request(db: &Connection, p: &Value) -> Result<Value> {
    let session = bound_session(db, p)?;
    let id = field(&session, "id");
    let run = field(&session, "runId");
    let key = required(p, "providerKey", 2048)?;
    if let Some(old) = query(
        db,
        REQUESTS,
        "WHERE session_id=?1 AND run_id=?2 AND provider_key=?3",
        params![id, run, key],
    )?
    .pop()
    {
        return Ok(old);
    }
    if session["mode"] == "linked" || ended(field(&session, "status")) {
        return Err("This run cannot receive an approval request.".into());
    }
    let label = p
        .get("label")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Missing request label.")?;
    let detail = p.get("detail").and_then(Value::as_str).unwrap_or("");
    let task = match optional(p, "taskId", 160)? {
        Some(id) => {
            same_workspace(&by_id(db, TASKS, id)?, field(&session, "workspaceId"))?;
            Some(id)
        }
        None if session["mode"] == "sample" && p.get("taskId").is_none() => {
            session["taskId"].as_str()
        }
        None => None,
    };
    let request_id = new_id();
    let t = now();
    db.execute(
        "INSERT INTO requests(id,session_id,run_id,provider_key,label,detail,status,created_at,task_id)
        VALUES(?1,?2,?3,?4,?5,?6,'pending',?7,?8)",
        params![
            request_id,
            id,
            run,
            key,
            clipped(label, 512),
            detail,
            t,
            task
        ],
    )?;
    db.execute(
        "UPDATE sessions SET status='waiting',updated_at=?2 WHERE id=?1",
        params![id, t],
    )?;
    if session["mode"] == "managed" {
        // The same request card as every other agent's, in its conversation (agent_prompts).
        let spec = json!({"kind": "permission", "title": clipped(label, 280), "detail": crate::prompts::redact(detail),
            "options": [{"id": "allow", "label": "Approve"}, {"id": "deny", "label": "Decline"}], "text": false});
        agent_prompts::op(db, "prompt.open", &json!({"sessionId": id, "runId": run, "source": "codex",
            "ref": request_id, "spec": spec, "taskId": task}))?;
    }
    by_id(db, REQUESTS, &request_id)
}

fn bound_request(db: &Connection, p: &Value) -> Result<Value> {
    let request = by_id(db, REQUESTS, required(p, "id", 160)?)?;
    let session = by_id(db, SESSIONS, field(&request, "sessionId"))?;
    if request["runId"] != required(p, "runId", 160)?
        || request["runId"] != session["runId"]
        || ended(field(&session, "status"))
    {
        return Err("This request belongs to a run that is no longer active.".into());
    }
    Ok(request)
}

fn begin_request(db: &Connection, p: &Value) -> Result<Value> {
    let request = bound_request(db, p)?;
    let id = field(&request, "id");
    if db.execute(
        "UPDATE requests SET status='sending' WHERE id=?1 AND status='pending'",
        [id],
    )? == 0
    {
        return Err("This request has already been answered or expired.".into());
    }
    by_id(db, REQUESTS, id)
}

fn resolve_request(db: &Connection, session: &Value, key: &str) -> Result<()> {
    let id = field(session, "id");
    let run = field(session, "runId");
    let changed = db.execute(
        "UPDATE requests SET status='resolved' WHERE session_id=?1 AND run_id=?2
        AND provider_key=?3 AND status IN ('pending','sending')",
        params![id, run, key],
    )?;
    agent_prompts::settle_codex(db, id, run, key)?;
    if changed > 0 && !has_open_requests(db, id, run)? {
        db.execute(
            "UPDATE sessions SET status='working',updated_at=?2 WHERE id=?1 AND status='waiting'",
            params![id, now()],
        )?;
    }
    Ok(())
}
