mod autostart;
mod board;
mod board_rev;
#[cfg_attr(windows, allow(dead_code))]
mod colab;
mod context_care;
mod conversations;
use conversations::Start;
mod models;
mod profiles;
mod night;
pub(crate) mod remote;
mod oncall_wake;
mod prompt_watch;
mod review;
mod run_requests;
mod paused;
mod stop_line;
pub(crate) mod worktree;

fn tuning(session: &Value) -> crate::native_console::Tuning {
    crate::native_console::Tuning {
        model: session["model"].as_str().unwrap_or("").to_owned(),
        effort: session["effort"].as_str().unwrap_or("").to_owned(),
    }
}

/// Marks a legacy session whose agent CLI runs in Century's own terminal (in its locator).
const IN_APP: &str = "in Century";
const IN_APP_DELIMITED: &str = " · in Century · ";

fn is_in_app(session: &Value) -> bool {
    match session["runner"].as_str().unwrap_or("") {
        "in_app" => true,
        "native" | "external" => false,
        _ => session["locator"].as_str().unwrap_or("").contains(IN_APP_DELIMITED),
    }
}
/// Which providers may run how. Codex runs managed (app-server, no terminal, approvals as
/// cards) or, like the others, in Century's terminal or a native one. Ok(true): a terminal.
fn check_runner(mode: &str, provider: &str, in_app: bool, start_terminal: bool) -> Result<bool, String> {
    if mode == "managed" && provider != "Codex" {
        return Err(
            "Only Codex runs without a terminal. Agy, Claude, OpenCode, Pi, and Grok run in a terminal.".into(),
        );
    }
    if in_app && start_terminal {
        return Err("Choose either Century's terminal or a separate native terminal.".into());
    }
    if !(in_app || start_terminal) {
        return Ok(false);
    }
    if mode != "linked" || !matches!(provider, "Claude" | "Codex" | "Grok" | "Agy" | "OpenCode" | "Pi") {
        return Err("Choose Agy, Claude, Codex, OpenCode, Pi, or Grok for a terminal.".into());
    }
    Ok(true)
}
#[cfg(test)]
mod tests;
use crate::runtime::{RunEvent, Runtime, Sink, SubmitError};
use crate::store::Store;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
pub use autostart::Timing;
pub use context_care::CareTiming;

type Reply = Result<Value, String>;
type Changed = Arc<dyn Fn() + Send + Sync>;

/// What putting an agent on hold did.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Hold {
    Stopped,
    /// It was not running, so nothing is started when it gets its work back.
    WasOff,
    /// It runs somewhere Century can't stop it.
    Outside,
}

pub struct Controller {
    store: Store,
    runtime: Arc<Runtime>,
    db: PathBuf,
    changed: Changed,
    board: board::BoardWorker,
    terminals: Arc<crate::terminal::Terminals>,
    /// Agent requests: screen menus, answer delivery, Claude hook outcomes (prompt_watch.rs).
    prompts: Arc<prompt_watch::PromptDesk>,
    /// Phone notifications for waiting owner items (phone_notify.rs).
    phone: Arc<crate::phone_notify::PhoneDesk>,
    /// Auto-resume (controller/autostart.rs): agents this process started, the ones being
    /// resumed now, the report for the window, and whether Century is closing.
    started: Mutex<HashSet<String>>,
    resuming: Mutex<HashSet<String>>,
    resume: Mutex<Value>,
    closing: AtomicBool,
    /// Context care: what the watcher already saw (controller/context_care.rs).
    care: context_care::Desk,
    /// The stop line (controller/stop_line.rs).
    stops: stop_line::Desk,
    /// Colab computers (controller/colab.rs).
    colab: colab::Desk,
    /// The night shift and routines (controller/night.rs).
    night: night::Desk,
}

impl Controller {
    pub fn new(store: Store, db: PathBuf, changed: Changed) -> Result<Self, String> {
        let runtime = Arc::new(Runtime::new());
        let board = board::BoardWorker::start(store.clone(), runtime.clone(), changed.clone())?;
        let terminals = Arc::new(crate::terminal::Terminals::default());
        let prompts = prompt_watch::PromptDesk::start(store.clone(), terminals.clone(), runtime.clone(), changed.clone());
        let phone = crate::phone_notify::PhoneDesk::start(store.clone(), changed.clone());
        Ok(Self {
            store,
            db,
            changed,
            runtime,
            board,
            terminals,
            prompts,
            phone,
            started: Mutex::default(),
            resuming: Mutex::default(),
            resume: Mutex::new(Value::Null),
            closing: AtomicBool::new(false),
            care: context_care::Desk::default(),
            stops: stop_line::Desk::default(),
            colab: colab::Desk::default(),
            night: night::Desk::default(),
        })
    }

    pub fn dispatch(&self, op: &str, p: Value) -> Reply {
        if !p.is_object() {
            return Err("Invalid desktop request.".into());
        }
        let result = match op {
            // Agent profiles (controller/profiles.rs).
            op if op.starts_with("agent.") => return self.profile_op(op, &p),
            // Phone notifications (phone_notify.rs).
            "phone.notify.status" => return self.phone.status(),
            "phone.notify.save" => return self.phone.save(&p),
            "phone.notify.delete" => return self.phone.delete(),
            "phone.notify.test" => return self.phone.send_test(&p),
            "task.steps" | "task.files" | "task.skills" | "file.preview" | "file.view" | "file.browse" | "file.reveal" => {
                return self.store.apply(op, p);
            }
            "step.add" | "step.toggle" | "file.attach" | "file.pick" => self.store.apply(op, p)?,
            "insights.read" => return self.store.apply(op, pick(&p, &["workspaceId", "byCard"])),
            "search.query" => {
                return self.store.apply(op, pick(&p, &["q", "scope", "limit", "includeSample"]))
            }
            "insights.local" => return Ok(crate::store::local_usage::scan_local_usage(&self.store)),
            "quotas.live" => {
                let mut live = crate::store::live_quotas::fetch_live_quotas(&p);
                self.add_claude_usage(&mut live, p["accountId"].as_str().unwrap_or(""));
                let _ = self.store.apply("stopline.note", json!({"accounts": live["accounts"]}));
                return Ok(live);
            }
            "quotas.pickDir" => {
                let picked = rfd::FileDialog::new()
                    .set_title("Select local provider credentials folder")
                    .pick_folder()
                    .map(|path| path.to_string_lossy().into_owned());
                return Ok(json!({ "path": picked }));
            }
            "insights.exportFile" => {
                let content = field(&p, "content")?;
                let ext = if p["ext"].as_str() == Some("csv") { "csv" } else { "md" };
                let default_name = p["fileName"].as_str().unwrap_or(if ext == "csv" {
                    "century-usage-30d.csv"
                } else {
                    "century-usage-30d.md"
                });
                // The report is only written where the user picks in the save dialog: the window
                // can't name a path itself (no silent writes anywhere on disk).
                let filter_name = if ext == "csv" {
                    "CSV Report"
                } else {
                    "Markdown Report"
                };
                let Some(path) = rfd::FileDialog::new()
                    .set_title("Export Century Usage & Cost Report")
                    .set_file_name(default_name)
                    .add_filter(filter_name, &[ext])
                    .save_file()
                else {
                    return Ok(json!({ "cancelled": true }));
                };
                std::fs::write(&path, content)
                    .map_err(|e| format!("Could not write report: {e}"))?;
                return Ok(json!({ "saved": true, "path": path.to_string_lossy() }));
            }
            "tools.detect" => return Ok(json!(crate::store::local_usage::detect_tools())),
            "insights.importUsage" | "insights.importClaude" => {
                let project = field(&p, "workspaceId")?;
                let id = field(&p, "sessionId")?;
                let (provider, _) = self.store.import_target(project, id)?;
                if op == "insights.importClaude" && provider != "Claude" {
                    return Err("Choose a Claude session.".into());
                }
                let title = if provider == "Grok" {
                    "Select Grok's original updates.jsonl for this checkout"
                } else {
                    "Select a Claude Code transcript for this checkout"
                };
                let Some(path) = rfd::FileDialog::new()
                    .set_title(title)
                    .add_filter("Local usage transcript", &["jsonl"])
                    .pick_file()
                else {
                    return Ok(json!({"cancelled":true,"added":0,"updated":0,"unchanged":0}));
                };
                let result = self.store.import_selected(project, id, &path)?;
                (self.changed)();
                return Ok(result);
            }
            "model.options" | "model.configure" => {
                let id = field(&p, "sessionId")?;
                let session = self.store.apply("session.get", json!({"sessionId":id}))?;
                let run = field(&session, "runId")?;
                if p.get("runId").is_some_and(|v| v != run) {
                    return Err("The model selection belongs to an earlier run.".into());
                }
                if session["mode"] != "managed" || session["provider"] != "Codex" {
                    let reason = "This session manages its model and permissions in its own host.";
                    return if op == "model.options" {
                        Ok(crate::runtime::models::unavailable(reason))
                    } else {
                        Err(reason.into())
                    };
                }
                let config =
                    (op == "model.configure").then(|| pick(&p, &["model", "effort", "permission"]));
                let mut options = self.runtime.model_options(id, run, config)?;
                options["runId"] = json!(run);
                return Ok(options);
            }
            "desktop.localPages" => {
                let task = field(&p, "taskId")?;
                let members = self.store.apply("task.members", json!({"taskId":task}))?;
                return crate::local_page::discovery::list(task, &members, &p["retryUrl"], |key| {
                    self.terminals.recent_output(key)
                });
            }
            "terminal.open" => {
                let size = crate::terminal::Dimensions::parse(&p)?;
                // A command an agent asked for: only `run.start` starts it, never opening its tab.
                if let Some(key) = p["taskId"].as_str().filter(|k| k.starts_with("run:")) {
                    let id = self.terminals.id_of(key).ok_or("This command is not running.")?;
                    return Ok(json!({"taskId": key, "terminalId": id}));
                }
                if let Some(session_id) = p["taskId"].as_str().and_then(|s| s.strip_prefix("session:")) {
                    return self.open_in_app(session_id, Some(size));
                }
                let (key, project) = if let Some(task_id) = p["taskId"]
                    .as_str()
                    .filter(|s| !s.trim().is_empty() && !s.starts_with("ws:"))
                {
                    let task = self.store.apply("task.get", json!({"taskId":task_id}))?;
                    let project = self
                        .store
                        .apply("workspace.get", json!({"workspaceId":task["workspaceId"]}))?;
                    (task_id.to_owned(), project)
                } else {
                    let ws_id = p["workspaceId"]
                        .as_str()
                        .filter(|s| !s.trim().is_empty())
                        .or_else(|| p["taskId"].as_str().and_then(|s| s.strip_prefix("ws:")))
                        .ok_or("Missing taskId or workspaceId.")?;
                    let project = self
                        .store
                        .apply("workspace.get", json!({"workspaceId":ws_id}))?;
                    (format!("ws:{ws_id}"), project)
                };
                if project["sample"] == true {
                    return Err("Open a terminal from your own project.".into());
                }
                let path = project["path"]
                    .as_str()
                    .filter(|s| project["folderless"] != true && !s.trim().is_empty())
                    .ok_or("Attach a folder to this project before opening its terminal.")?;
                let cwd = checked_directory(path)?;
                let id = self.terminals.open(&key, &cwd, &self.db, size)?;
                return Ok(json!({"taskId":key,"terminalId":id}));
            }
            "terminal.read" | "terminal.write" | "terminal.resize" | "terminal.close" => {
                let terminal = field(&p, "terminalId")?;
                // End agent: the owner stopped it, so it does not come back at the next launch.
                let ended = (op == "terminal.close")
                    .then(|| self.terminals.key_of(terminal))
                    .flatten()
                    .and_then(|key| key.strip_prefix("session:").map(str::to_owned));
                let out = self.terminals.interact(op, terminal, &p)?;
                // The owner typed something to a paused agent (store/paused.rs).
                if op == "terminal.write" && p["data"].as_str().is_some_and(|d| d.contains('\r')) {
                    if let Some(id) = self.terminals.key_of(terminal).as_deref().and_then(|k| k.strip_prefix("session:")) {
                        let _ = self.store.apply("paused.free", json!({"sessionId": id}));
                    }
                }
                if let Some(id) = ended {
                    self.mark_running(&id, false);
                }
                return Ok(out);
            }
            // The idle refresh's change gate (controller/board_rev.rs).
            "board.rev" => return Ok(json!({"rev": self.board_rev()?})),
            "snapshot" => {
                // Read before the data: a write in between moves the next `board.rev`, never hides.
                let rev = self.board_rev()?;
                // The restart report is read before the sessions: it says "done" only after every
                // session's reason is saved, so a "done" report never comes with a missing reason.
                let resume = self.resume_report();
                let mut data = self.store.apply(op, p)?;
                data["boardRev"] = json!(rev);
                let active_terms = self.terminals.active_tasks();
                let signals = self.terminals.signals();
                // Derive live status, working/attention state, and unread output for in-app ConPTY
                // sessions directly from the live terminal registry.
                if let Some(sessions) = data["sessions"].as_array_mut() {
                    for session in sessions.iter_mut() {
                        // A managed session created without starting its run (a Space
                        // onboarding) is not starting anything: show it as offline, with
                        // Restart run, instead of "Starting" for ever.
                        if session["mode"] == "managed"
                            && session["status"] == "starting"
                            && !self.runtime.is_live(
                                session["id"].as_str().unwrap_or_default(),
                                session["runId"].as_str().unwrap_or_default(),
                            )
                        {
                            session["status"] = json!("offline");
                        }
                        if is_in_app(session) {
                            let key = session["id"].as_str().map(|id| format!("session:{id}"));
                            if let Some(sig) = key.as_deref().and_then(|k| signals.get(k)) {
                                let state = sig["state"].as_str().unwrap_or("connected");
                                // Item 14: the spinner of a terminal agent inside `century-board
                                // wait` is not work: it is on call, waiting for messages.
                                session["status"] = json!(in_app_status(state, session["listening"] == true));
                                session["terminalUnread"] = json!(sig["unread"].as_bool().unwrap_or(false));
                                if let Some(hint) = sig["hint"].as_str() {
                                    session["terminalAttention"] = json!(hint);
                                }
                            } else {
                                session["status"] = json!("stopped");
                                session["terminalUnread"] = json!(false);
                                // Why the automatic start at launch did not work.
                                if let Some(why) = session["autostartReason"].as_str().map(str::to_owned) {
                                    session["statusReason"] = json!(why);
                                } else if let Some(tail) = key.as_deref().and_then(|k| self.terminals.exit_tail(k)) {
                                    // Its last lines; the window shows them only when it knows the reason.
                                    session["exitTail"] = json!(tail);
                                }
                            }
                        }
                    }
                }
                self.add_run_states(&mut data);
                data["terminalTasks"] = json!(active_terms);
                data["terminalSignals"] = json!(signals);
                data["appVersion"] = json!(env!("CARGO_PKG_VERSION"));
                if !resume.is_null() {
                    data["autostart"] = resume;
                }
                data["installedTools"] = json!(crate::store::local_usage::detect_tools_cached());
                return Ok(data);
            }
            // Batch 2 P4: read-only review of a session branch vs local main (controller/review.rs).
            "review.summary" | "review.file" => return self.review_op(op, &p),
            "worktree.status" => {
                let id = field(&p, "sessionId")?;
                let mut out = self.worktree_info(id, false)?;
                // Only another device needs it: it reads every changed file.
                if p["seen"] == true && out["exists"] == true {
                    let (_, repo, tree, branch) = self.worktree_context(id)?;
                    out["seen"] = json!(worktree::seen(&repo, &tree, &branch).ok());
                }
                return Ok(out);
            }
            "worktree.diff" => return self.worktree_info(field(&p, "sessionId")?, true),
            "worktree.commit" => self.worktree_commit(&p)?,
            "worktree.merge" => self.worktree_merge(&p)?,
            "worktree.remove" => self.worktree_remove(&p)?,
            "session.checkpoint.set" => self.store.apply("session.checkpoint.set", p)?,
            "task.thread" => {
                let known = p.get("known").and_then(Value::as_object).cloned();
                let mut rows = self.store.apply(op, p)?;
                crate::local_page::annotate_thread(&mut rows, |id| self.store.require_local_agent(id).is_ok());
                return Ok(match known {
                    Some(known) => board_rev::thread_delta(rows, &known),
                    None => rows,
                });
            }
            "task.context" | "session.logs" | "session.log" | "request.get" => {
                return self.store.apply(op, p)
            }
            "task.members" => return self.store.apply(op, pick(&p, &["taskId"])),
            // W2 notifications: per-device read marks; reading never wakes the board worker.
            "unread.counts" => return self.store.apply(op, pick(&p, &["names", "taskIds"])),
            "unread.mark" => return self.store.apply(op, pick(&p, &["taskId", "seq"])),
            // The owner touched this computer; a write a minute, so it does not wake the board worker.
            "presence.touch" | "away.seen" => return self.store.apply(op, json!({})),
            "unread.named" => return self.store.apply(op, pick(&p, &["names"])),
            "unread.namedSeen" => return self.store.apply(op, pick(&p, &["taskId", "messageIds"])),
            "session.inbox" => return self.store.apply(op, pick(&p, &["sessionId", "after"])),
            "session.connection" => {
                self.store.require_local_agent(field(&p,"sessionId")?)?;
                let session = self.store.apply("session.get", pick(&p, &["sessionId"]))?;
                return Ok(json!(board::connection(&self.db, &session)?));
            }
            "board.installSkill" => {
                let ws = self.store.apply(
                    "workspace.get",
                    json!({"workspaceId": field(&p, "workspaceId")?}),
                )?;
                return Ok(board::install_skill(&self.db, &ws)?);
            }
            "board.taskBrief" => {
                let task_id = field(&p, "taskId")?;
                let task = self.store.apply("task.get", json!({"taskId": task_id}))?;
                let ws = self.store.apply(
                    "workspace.get",
                    json!({"workspaceId": field(&task, "workspaceId")?}),
                )?;
                let members = self
                    .store
                    .apply("task.members", json!({"taskId": task_id}))?
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
                let steps = self
                    .store
                    .apply("task.steps", json!({"taskId": task_id}))?
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
                let session = match p["sessionId"].as_str().filter(|s| !s.trim().is_empty()) {
                    Some(sid) => self.store.apply("session.get", json!({"sessionId": sid})).ok(),
                    None => None,
                };
                let mut brief = board::task_brief(
                    &self.db,
                    &task,
                    &ws,
                    &members,
                    &steps,
                    session.as_ref(),
                )?;
                if let Some(notes) = crate::memory::for_project(&ws) {
                    brief = format!("{notes}\n{brief}");
                }
                if let Some(sid) = session.as_ref().and_then(|x| x["id"].as_str()) {
                    brief = self.with_owner(sid, brief);
                }
                return Ok(json!({ "taskId": task_id, "brief": brief }));
            }
            "workspace.pick" => {
                return Ok(rfd::FileDialog::new()
                    .set_title("Open a Century workspace")
                    .pick_folder()
                    .map(|dir| Value::String(dir.to_string_lossy().into_owned()))
                    .unwrap_or(Value::Null))
            }
            "workspace.create" => {
                let path = checked_directory(field(&p, "path")?)?;
                let mut ws = self
                    .store
                    .apply(op, json!({"name":p["name"],"path":path}))?;
                if p["installSkill"].as_bool().unwrap_or(false) {
                    if let Ok(skill) = board::install_skill(&self.db, &ws) {
                        ws["skillInstalled"] = skill["installed"].clone();
                    }
                }
                ws
            }
            "project.create" => {
                let mut ws = self
                    .store
                    .apply(op, pick(&p, &["name", "stages", "path"]))?;
                if p["installSkill"].as_bool().unwrap_or(false)
                    && ws["folderless"] != true
                    && ws["sample"] != true
                {
                    if let Ok(skill) = board::install_skill(&self.db, &ws) {
                        ws["skillInstalled"] = skill["installed"].clone();
                    }
                }
                ws
            }
            "project.attach" => {
                let mut ws = self.store.apply(op, pick(&p, &["workspaceId", "path"]))?;
                if p["installSkill"].as_bool().unwrap_or(false) {
                    if let Ok(skill) = board::install_skill(&self.db, &ws) {
                        ws["skillInstalled"] = skill["installed"].clone();
                    }
                }
                ws
            }
            "project.rename" => self.store.apply(op, pick(&p, &["workspaceId", "name"]))?,
            // Removes the project from Century only; files on disk stay where they are.
            "project.remove" => {
                let mut removed = self.store.apply(op, pick(&p, &["workspaceId"]))?;
                if let Some(ids) = removed.as_object_mut().and_then(|o| o.remove("sessionIds")) {
                    for id in ids.as_array().into_iter().flatten().filter_map(Value::as_str) {
                        self.terminals.close_key(&format!("session:{id}"));
                        self.mark_running(id, false);
                    }
                }
                removed
            }
            "project.reveal" => return self.store.apply(op, pick(&p, &["workspaceId"])),
            "idea.capture" => self.store.apply(op, pick(&p, &["title"]))?,
            "idea.assign" => self.store.apply(op, pick(&p, &["id", "workspaceId"]))?,
            "input.create" => self
                .store
                .apply(op, pick(&p, &["taskId", "sessionId", "target", "label"]))?,
            "input.answer" => self.store.apply(op, pick(&p, &["id", "body"]))?,
            "task.create" => self.store.apply(
                op,
                pick(
                    &p,
                    &["workspaceId", "title", "goal", "stage", "participantIds"],
                ),
            )?,
            "task.move" => self.store.apply(
                op,
                pick(&p, &["taskId", "stage", "before", "fromStage", "position"]),
            )?,
            "task.participate" => self
                .store
                .apply(op, pick(&p, &["taskId", "sessionId", "joined"]))?,
            "task.archive" => self.store.apply(op, pick(&p, &["taskId", "archived"]))?,
            "task.delete" => self.store.apply(op, pick(&p, &["taskId"]))?,
            "message.post" => {
                let mut post = pick(&p, &["taskId", "body", "kind", "recipientId", "replyTo", "quoteOf", "anchor", "excerptId", "attachments", "agentCards", "routeHint"]);
                post["author"] = json!("You");
                self.store.apply(op, post)?
            }
            "session.create" => self.new_session(&p)?,
            "session.reopen" => self.reopen_session(&p)?,
            "session.runInCentury" => return self.run_in_century(field(&p, "sessionId")?),
            // Context care (controller/context_care.rs).
            "session.context.restart" => return self.context_restart(field(&p, "sessionId")?),
            "session.rename" => self.store.apply(op, pick(&p, &["sessionId", "name"]))?,
            "session.models" => models::catalog(field(&p, "provider")?)?,
            "session.configure" => {
                let id = field(&p, "sessionId")?;
                let session = self.store.apply("session.get", json!({"sessionId": id}))?;
                let model = p["model"].as_str().unwrap_or("").trim();
                let effort = p["effort"].as_str().unwrap_or("").trim();
                models::check(field(&session, "provider")?, model, effort)?;
                let row = self.store.apply(op, json!({"sessionId": id, "model": model, "effort": effort}))?;
                // An agent in Century's terminal restarts on the new model when asked.
                if p["restart"].as_bool().unwrap_or(false) && is_in_app(&session) {
                    self.terminals.close_key(&format!("session:{id}"));
                    self.open_in_app(id, None)?;
                }
                row
            }
            "session.delete" => {
                let id = field(&p, "sessionId")?;
                let session = self.store.apply("session.get", json!({"sessionId": id}))?;
                if session["mode"] == "managed" {
                    // A run that already ended has nothing to stop.
                    let _ = self.runtime.stop(id, field(&session, "runId")?);
                }
                self.terminals.close_key(&format!("session:{id}"));
                self.mark_running(id, false);
                let deleted = self.store.apply(op, json!({"sessionId": id}))?;
                crate::agent_launch::clear_files(&self.db, id);
                deleted
            }
            "session.send" | "session.stop" => {
                let id = field(&p, "sessionId")?;
                let run = field(&p, "runId")?;
                let session = self.live_managed(id, run)?;
                if op == "session.stop" {
                    // Stop run: the owner stopped it, so it does not come back at the next launch.
                    self.mark_running(id, false);
                    if self.runtime.is_live(id, run) {
                        self.runtime.stop(id, run)?;
                    } else {
                        // Nothing is connected to stop (never started, or the process went
                        // away): stop the card so it offers Restart run instead of "Starting".
                        let sink = self.sink(id, run);
                        sink(RunEvent::Text {
                            role: "system".into(),
                            body: "Stopped. The Codex run was not connected.".into(),
                        });
                        sink(RunEvent::Status("stopped".into()));
                    }
                } else {
                    let prompt = field(&p, "text")?;
                    if prompt.len() > 65_536 {
                        return Err("The prompt is too long.".into());
                    }
                    let task_id = if p.get("taskId").is_some_and(|v| !v.is_null()) {
                        let requested = field(&p, "taskId")?;
                        let members = self
                            .store
                            .apply("task.members", json!({"taskId":requested}))?;
                        if !members
                            .as_array()
                            .is_some_and(|rows| rows.iter().any(|row| row["id"] == id))
                        {
                            return Err("Choose a session participating in this task.".into());
                        }
                        Some(requested)
                    } else {
                        session["taskId"].as_str()
                    };
                    let guide = self.session_guide(&session, task_id)?;
                    self.runtime
                        .submit_with_context(id, run, prompt, guide, task_id)
                        .map_err(|e| e.to_string())?;
                }
                json!(true)
            }
            "approval.answer" => self.answer(&p)?,
            // Agent requests (crate::prompts): answer one of this device's, or another device's
            // through its channel (`prompt.relay`).
            "prompt.answer" => return self.answer_prompt(&p),
            "run.start" => return self.run_start(&p),
            "run.stop" => return self.run_stop(&p),
            "prompt.relay" => self.store.apply(op, pick(&p, &["taskId", "messageId", "choice", "text", "answers", "selected", "other"]))?,
            "task.handoff" => self.handoff(&p)?,
            // Turn-taking in channels (store/turns.rs).
            "turn.settings.get" | "turn.thread" | "turn.router.get" | "turn.plan" => return self.store.apply(op, p),
            "turn.settings.set" => self.store.apply(op, pick(&p, &["taskId", "mode", "pipeline", "hops", "shared"]))?,
            "turn.router.set" => self.store.apply(op, pick(&p, &["spaceId", "enabled", "secretKey", "model", "threshold"]))?,
            "turn.assign" => self.store.apply(op, pick(&p, &["taskId", "messageId", "to", "everyone"]))?,
            "turn.owner" => self.store.apply(op, pick(&p, &["taskId", "messageId", "sessionId"]))?,
            _ => return Err("Unknown desktop action.".into()),
        };
        let _ = self.board.wake.try_send(());
        (self.changed)();
        Ok(result)
    }

    /// A change made outside `dispatch` (lib.rs `route`): wake deliveries and repaint.
    pub(crate) fn board_changed(&self) {
        let _ = self.board.wake.try_send(());
        (self.changed)();
    }

    fn session_guide(
        &self,
        session: &Value,
        joining: Option<&str>,
    ) -> Result<Option<String>, String> {
        let rows = self
            .store
            .apply("session.tasks", json!({"sessionId":field(session,"id")?}))?;
        let mut tasks = rows
            .as_array()
            .cloned()
            .ok_or("Cannot read session task memberships.")?;
        if let Some(task) = joining.filter(|id| !tasks.iter().any(|row| row["id"] == *id)) {
            tasks.push(json!({"id":task}));
        }
        let guide = board::guide(&self.db, session, &tasks)?;
        let notes = self.store.apply("memory.place", json!({"sessionId": session["id"]})).ok()
            .and_then(|place| crate::memory::for_agents(std::path::Path::new(place["path"].as_str()?)));
        let guide = match (notes, guide) {
            (Some(notes), Some(guide)) => Some(format!("{notes}\n{guide}")),
            (notes, guide) => notes.or(guide),
        };
        // The owner's profile leads the context; a changed profile reaches the next turn.
        let id = field(session, "id")?;
        Ok(match guide {
            Some(text) => Some(self.with_owner(id, text)),
            None => profiles::owner_prefix(&self.store, id, String::new())
                .strip_suffix("\n\n")
                .map(str::to_owned),
        })
    }

    fn live_managed(&self, id: &str, run: &str) -> Reply {
        let session = self.store.apply("session.get", json!({"sessionId":id}))?;
        if session["mode"] != "managed" {
            return Err("This session uses its original host for input.".into());
        }
        if session["runId"] != run {
            return Err("The request belongs to a previous run.".into());
        }
        Ok(session)
    }

    fn new_session(&self, p: &Value) -> Reply {
        let ws = self.store.apply(
            "workspace.get",
            json!({"workspaceId":field(p,"workspaceId")?}),
        )?;
        let mode = field(p, "mode")?;
        let provider = field(p, "provider")?;
        let start_terminal = p["openTerminal"].as_bool().unwrap_or(false);
        // Claude, Codex, Grok, Agy, OpenCode or Pi inside Century's own terminal instead of a
        // separate window. Codex can also run managed (app-server, no terminal; mode "managed").
        let in_app = p["inApp"].as_bool().unwrap_or(false);
        let sample = ws["sample"].as_bool().unwrap_or(false);
        if sample != (mode == "sample") {
            return Err("Choose a real workspace to start or link a live session. Sample sessions belong in Retry Lab.".into());
        }
        let native = if check_runner(mode, provider, in_app, start_terminal)? {
            Some(crate::store::local_usage::find_native_executable(provider)?)
        } else {
            None
        };
        let mut record = pick(
            p,
            &[
                "workspaceId",
                "name",
                "provider",
                "mode",
                "taskId",
                "locator",
            ],
        );
        if native.is_some() {
            record["locator"] = json!(format!("{provider} terminal · {}", field(&ws, "path")?));
        }
        if mode == "linked" {
            field(&record, "locator")
                .map_err(|_| "Enter the terminal or IDE location.".to_string())?;
        }
        let mut path = if mode == "managed" || native.is_some() {
            Some(checked_directory(field(&ws, "path")?)?)
        } else {
            None
        };
        // An optional first message is posted on the card as a direct question to the new
        // session before it starts. Managed runs pick it up from their board delivery;
        // native terminals get a fixed kickoff telling them to read their inbox.
        let first = p["firstMessage"].as_str().map(str::trim).filter(|s| !s.is_empty());
        if let Some(text) = first {
            if text.len() > 12_000 {
                return Err("Keep the first message under 12,000 characters.".into());
            }
            if p["taskId"].as_str().is_none_or(|t| t.trim().is_empty()) {
                return Err("Choose a task so the first message has a card to go on.".into());
            }
        }
        let model = p["model"].as_str().unwrap_or("").trim();
        let effort = p["effort"].as_str().unwrap_or("").trim();
        models::check(provider, model, effort)?;
        // Optional: run this session on its own branch in its own git worktree.
        let custom_repo = p["worktreeRepo"]
            .as_str()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(PathBuf::from);
        let repo_root = custom_repo.or_else(|| path.clone());
        let own_worktree = if p["worktree"].as_bool().unwrap_or(false) {
            let repo = repo_root
                .as_ref()
                .ok_or("Only a Codex or native terminal session can have its own worktree.")?;
            let label = match p["worktreeLabel"].as_str().map(str::trim).filter(|s| !s.is_empty()) {
                Some(l) => l.to_owned(),
                None => {
                    let stamp = std::time::SystemTime::now()
                        .duration_since(std::time::UNIX_EPOCH)
                        .map(|d| d.as_micros() % 0x100_0000)
                        .unwrap_or(0);
                    let name = p["name"].as_str().filter(|s| !s.trim().is_empty()).unwrap_or(provider);
                    format!("{}-{stamp:06x}", worktree::slug(name))
                }
            };
            let start_point = p["worktreeStartPoint"]
                .as_str()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("HEAD");
            let (tree, branch) = worktree::create_from(repo, &label, start_point)?;
            path = Some(tree.clone());
            Some((tree, branch))
        } else {
            None
        };
        if native.is_some() {
            if let Some(cwd) = path.as_ref() {
                record["locator"] = json!(if in_app {
                    format!("{provider} · {IN_APP} · {}", cwd.display())
                } else {
                    format!("{provider} terminal · {}", cwd.display())
                });
            }
        }
        let runner = if in_app {
            "in_app"
        } else if start_terminal {
            "native"
        } else if mode == "linked" {
            "external"
        } else {
            ""
        };
        let setup_res: Result<(Value, crate::native_console::Tuning), String> = (|| {
            let session = self.store.apply("session.create", record)?;
            let id = field(&session, "id")?;
            let tune = if model.is_empty() && effort.is_empty() && runner.is_empty() {
                tuning(&session)
            } else {
                let mut cfg = json!({"sessionId": id, "model": model, "effort": effort});
                if !runner.is_empty() {
                    cfg["runner"] = json!(runner);
                }
                tuning(&self.store.apply("session.configure", cfg)?)
            };
            if let Some(account) = p["agyAccount"].as_str().filter(|a| !a.is_empty()) {
                self.store.apply("agent.profile.set", json!({"sessionId": id, "agyAccount": account}))?;
            }
            if let Some((tree, branch)) = &own_worktree {
                self.store.apply(
                    "session.worktree",
                    json!({"sessionId": id, "path": tree.to_string_lossy(), "branch": branch}),
                )?;
            }
            if let Some(text) = first {
                self.store.apply(
                    "message.post",
                    json!({"taskId": field(p, "taskId")?, "author": "You", "recipientId": id,
                        "kind": "question", "body": text}),
                )?;
            }
            Ok((session, tune))
        })();
        let (session, tune) = match setup_res {
            Ok(pair) => pair,
            Err(err) => {
                if let (Some(repo), Some((tree, branch))) = (repo_root.as_ref(), own_worktree.as_ref()) {
                    worktree::remove(repo, tree, branch);
                }
                return Err(err);
            }
        };
        let id = field(&session, "id")?;
        let run = field(&session, "runId")?;
        // Stay on call: the agent reads its inbox and keeps waiting on the board. In-app
        // agents always do; a separate terminal does when asked or when it has a first message.
        let on_call = in_app || first.is_some() || p["onCall"].as_bool().unwrap_or(false);
        let kickoff = on_call
            && native.as_ref().is_some_and(|exe| crate::native_console::supports_kickoff(exe));
        let sink = self.sink(id, run);
        if !in_app {
            self.refresh_skill(id); // start_in_app does it for the others.
        }
        let started = if let (true, Some(exe), Some(cwd)) = (in_app, native.as_ref(), path.as_ref()) {
            self.start_in_app(id, run, exe, cwd, kickoff, None, &tune, Start::New).map(|_| {
                sink(RunEvent::Status("connected".into()));
                sink(RunEvent::Text {
                    role: "system".into(),
                    body: "Started in Century's terminal and put on call for the board. Open it from the session or the terminal dock.".into(),
                });
            })
        } else if let (Some(exe), Some(cwd)) = (native, path.as_ref()) {
            self.launch_native(exe, cwd, id, run, sink.clone(), kickoff, &tune)
        } else if let Some(cwd) = path {
            let (args, env) = self.codex_profile(id, run)?;
            self.runtime.start_with(id, run, &cwd, &self.db, sink.clone(), &args, &env)
        } else {
            Ok(())
        };
        if let Err(error) = started {
            sink(RunEvent::Text {
                role: "system".into(),
                body: error.clone(),
            });
            sink(RunEvent::Status("failed".into()));
            return Err(error);
        }
        if in_app || mode == "managed" {
            self.mark_running(id, true);
        }
        self.store.apply("session.get", json!({"sessionId":id}))
    }

    fn reopen_session(&self, p: &Value) -> Reply {
        self.store.require_local_agent(field(p,"sessionId")?)?;
        let id = field(p, "sessionId")?;
        let session = self.store.apply("session.get", json!({"sessionId": id}))?;
        if is_in_app(&session) {
            self.open_in_app(id, None)?;
            return self.store.apply("session.get", json!({"sessionId": id}));
        }
        let ws = self.store.apply(
            "workspace.get",
            json!({"workspaceId": field(&session, "workspaceId")?}),
        )?;
        if ws["sample"] == true {
            return Err("Sample sessions cannot be reopened.".into());
        }
        let path = ws["path"]
            .as_str()
            .filter(|s| ws["folderless"] != true && !s.trim().is_empty())
            .ok_or("Attach a folder to this project before reopening its terminal.")?;
        // A session with its own worktree reopens there, as long as the folder still exists.
        let cwd = match session["worktree"].as_str().filter(|t| Path::new(t).is_dir()) {
            Some(tree) => checked_directory(tree)?,
            None => checked_directory(path)?,
        };
        let old_run = field(&session, "runId")?;
        let mode = field(&session, "mode")?;
        let provider = field(&session, "provider")?;
        self.refresh_skill(id);
        let (active_run, started) = if mode == "managed" {
            let _ = self.runtime.stop(id, old_run);
            let restarted = self.store.apply("session.restart", json!({"sessionId": id}))?;
            let new_run = field(&restarted, "runId")?.to_owned();
            let sink = self.sink(id, &new_run);
            let res = self.codex_profile(id, &new_run).and_then(|(args, env)| {
                self.runtime.start_with(id, &new_run, &cwd, &self.db, sink.clone(), &args, &env)
            });
            (new_run, res)
        } else if matches!(provider, "Claude" | "Grok" | "Agy" | "OpenCode" | "Pi" | "Codex") {
            let exe = crate::store::local_usage::find_native_executable(provider)?;
            let sink = self.sink(id, old_run);
            let res = self.launch_native(exe, &cwd, id, old_run, sink.clone(), false, &tuning(&session));
            (old_run.to_owned(), res)
        } else {
            return Err(format!("Cannot automatically launch a terminal for {provider}."));
        };
        if let Err(error) = started {
            let sink = self.sink(id, &active_run);
            sink(RunEvent::Text {
                role: "system".into(),
                body: error.clone(),
            });
            sink(RunEvent::Status("failed".into()));
            return Err(error);
        }
        if mode == "managed" {
            self.mark_running(id, true);
        }
        self.store.apply("session.get", json!({"sessionId": id}))
    }

    fn sink(&self, id: &str, run: &str) -> Sink {
        let store = self.store.clone();
        let (id, run) = (id.to_owned(), run.to_owned());
        let changed = self.changed.clone();
        let wake = self.board.wake.clone();
        Arc::new(move |event| {
            let may_be_ready = matches!(&event, RunEvent::Status(_) | RunEvent::Resolved { .. });
            let result = match event {
                RunEvent::Usage(data) => store.apply("provider.usage",json!({"sessionId":id,"runId":run,"report":data})),
                RunEvent::Quota(data) => store.apply("provider.quota",json!({"sessionId":id,"runId":run,"report":data})),
                RunEvent::Plan(data) => store.apply("provider.plan",json!({"sessionId":id,"runId":run,"report":data})),
                RunEvent::Catalog => Ok(json!(true)),
                RunEvent::Status(status) => {
                    if matches!(status.as_str(),"stopped"|"offline"|"failed") {
                        if let Err(error) = store.apply("request.expire",json!({"sessionId":id,"runId":run})) {eprintln!("Expire requests: {error}");}
                    }
                    let was_working = if matches!(status.as_str(), "ready" | "review") {
                        store
                            .apply("session.get", json!({"sessionId": id}))
                            .ok()
                            .and_then(|s| s["status"].as_str().map(str::to_owned))
                            .is_some_and(|prev| matches!(prev.as_str(), "running" | "working"))
                    } else {
                        false
                    };
                    let applied = store.apply("session.status",json!({"sessionId":id,"runId":run,"status":status}));
                    if was_working && applied.is_ok() {
                        let cp_store = store.clone();
                        let cp_id = id.clone();
                        let cp_changed = changed.clone();
                        let _ = std::thread::Builder::new()
                            .name("century-checkpoint".into())
                            .spawn(move || {
                                if let Ok(res) = crate::checkpoint::run_for_session(&cp_store, None, &cp_id, false, None) {
                                    if res["ok"] == true || res["hintShown"] == true {
                                        cp_changed();
                                    }
                                }
                            });
                    }
                    applied
                }
                RunEvent::Text{role,body} => {
                    // Context care: a run that stopped because its context is full.
                    let full = if role == "system" { crate::context_care::context_full(&body) } else { None };
                    let logged = store.apply("log.add",json!({"sessionId":id,"runId":run,"role":role,"body":body}));
                    if let Some(why) = full {
                        let _ = store.apply("context.state", json!({"sessionId": id, "state": "full", "reason": why}));
                    }
                    logged
                }
                RunEvent::Approval{key,label,detail,task_id} => store.apply("request.open",json!({"sessionId":id,"runId":run,"providerKey":key,"label":label,"detail":detail,"taskId":task_id})),
                RunEvent::Resolved{key} => store.apply("request.resolve",json!({"sessionId":id,"runId":run,"providerKey":key})),
            };
            match result {
                Ok(_) => {
                    if may_be_ready {
                        let _ = wake.try_send(());
                    }
                    changed();
                }
                Err(error) => eprintln!("Update session: {error}"),
            }
        })
    }

    /// `start_in_app_now`, and the conversation it would have continued is kept when it fails.
    #[allow(clippy::too_many_arguments)]
    fn start_in_app(
        &self,
        id: &str,
        run: &str,
        exe: &Path,
        cwd: &Path,
        kickoff: bool,
        size: Option<crate::terminal::Dimensions>,
        tune: &crate::native_console::Tuning,
        start: Start,
    ) -> Result<String, String> {
        self.refresh_skill(id);
        let had = self.conversation(id);
        let out = self.start_in_app_now(id, run, exe, cwd, kickoff, size, tune, start);
        if out.is_err() {
            self.keep_conversation(id, &had);
        }
        out
    }

    /// The agent reads the board skill of the Century that starts it, not of an older one.
    fn refresh_skill(&self, session: &str) {
        let done = self.store.apply("session.get", json!({"sessionId": session}))
            .and_then(|s| self.store.apply("workspace.get", json!({"workspaceId": s["workspaceId"]})))
            .and_then(|ws| board::refresh_skill(&self.db, &ws));
        if let Err(error) = done {
            eprintln!("Board skill: {error}");
        }
    }

    /// Start (or reuse) a session's agent CLI in Century's embedded terminal.
    fn start_in_app_now(
        &self,
        id: &str,
        run: &str,
        exe: &Path,
        cwd: &Path,
        kickoff: bool,
        size: Option<crate::terminal::Dimensions>,
        tune: &crate::native_console::Tuning,
        start: Start,
    ) -> Result<String, String> {
        #[cfg(windows)]
        {
            let profile = self.with_conversation(id, exe, start, self.terminal_profile(id, run)?)?;
            let defaults = crate::native_console::Tuning::default();
            let tune = if profile.as_ref().is_some_and(|p| p.custom_model) { &defaults } else { tune };
            let (app, args) = crate::native_console::launch_with(exe, kickoff, tune, profile.as_ref(), Some(&self.db))?;
            let env = profile.map(|p| [p.env, p.secret_env].concat()).unwrap_or_default();
            self.terminals.open_agent(
                id,
                cwd,
                &self.db,
                size.unwrap_or(crate::terminal::Dimensions::AGENT),
                crate::terminal::Program::Agent { app, args, session: id.into(), run: run.into(), env },
            )
        }
        #[cfg(unix)]
        {
            let session = self.store.apply("session.get", json!({"sessionId": id}))?;
            if colab::is_there(&session) {
                return self.start_on_colab(&session, run);
            }
            let profile = self.with_conversation(id, exe, start, self.terminal_profile(id, run)?)?;
            let defaults = crate::native_console::Tuning::default();
            let tune = if profile.as_ref().is_some_and(|p| p.custom_model) { &defaults } else { tune };
            let args = crate::native_console::launch_argv_with(exe, kickoff, tune, profile.as_ref(), Some(&self.db))?;
            let env = profile.map(|p| [p.env, p.secret_env].concat()).unwrap_or_default();
            self.terminals.open_agent(
                id,
                cwd,
                &self.db,
                size.unwrap_or(crate::terminal::Dimensions::AGENT),
                crate::terminal::Program::Agent {
                    exe: exe.to_path_buf(),
                    args,
                    session: id.into(),
                    run: run.into(),
                    env,
                },
            )
        }
        #[cfg(not(any(windows, unix)))]
        {
            let _ = (id, run, exe, cwd, kickoff, size, tune, start);
            Err("Century's embedded terminal is not supported on this platform.".into())
        }
    }

    /// The working folder for a session: its own worktree when it still exists, else the project.
    fn session_cwd(&self, session: &Value) -> Result<PathBuf, String> {
        if let Some(tree) = session["worktree"].as_str().filter(|t| Path::new(t).is_dir()) {
            return checked_directory(tree);
        }
        let ws = self.store.apply("workspace.get", json!({"workspaceId": field(session, "workspaceId")?}))?;
        let path = ws["path"]
            .as_str()
            .filter(|s| ws["folderless"] != true && ws["sample"] != true && !s.trim().is_empty())
            .ok_or("Attach a folder to this project before starting the session.")?;
        checked_directory(path)
    }

    /// `session.runInCentury {sessionId}`: a tracked terminal agent (Claude, Codex, Grok, Agy,
    /// OpenCode or Pi that Century only records) starts in Century's own terminal, bound to its session
    /// and told to stay on call for the board, so it answers @mentions from then on.
    fn run_in_century(&self, id: &str) -> Reply {
        self.store.require_local_agent(id)?;
        let session = self.store.apply("session.get", json!({"sessionId": id}))?;
        let provider = field(&session, "provider")?;
        if session["mode"] != "linked" || !matches!(provider, "Claude" | "Codex" | "Grok" | "Agy" | "OpenCode" | "Pi") {
            return Err("Only a Claude, Codex, Agy, Grok, OpenCode or Pi terminal session runs in Century's terminal. A Codex session without a terminal runs managed: use Restart run.".into());
        }
        // On a Colab computer the tool is installed there, not here.
        if !colab::is_there(&session) {
            crate::store::local_usage::find_native_executable(provider)?;
        }
        self.session_cwd(&session)?;
        if !is_in_app(&session) {
            self.store.apply("session.configure", json!({"sessionId": id, "runner": "in_app"}))?;
        }
        self.open_in_app(id, None)
    }

    /// Swap: stop an agent Century runs.
    pub(crate) fn hold_agent(&self, id: &str) -> Result<Hold, String> {
        let session = self.store.apply("session.get", json!({"sessionId": id}))?;
        let was_on;
        if session["mode"] == "managed" {
            let run = field(&session, "runId")?;
            was_on = self.runtime.is_live(id, run);
            if was_on {
                self.dispatch("session.stop", json!({"sessionId": id, "runId": run}))?;
            }
        } else if is_in_app(&session) {
            let key = format!("session:{id}");
            was_on = self.terminals.is_live(&key);
            self.terminals.close_key(&key);
        } else {
            return Ok(Hold::Outside);
        }
        self.mark_running(id, false);
        Ok(if was_on { Hold::Stopped } else { Hold::WasOff })
    }

    /// Swap: start an agent again after its work came back.
    pub(crate) fn resume_agent(&self, id: &str) -> Reply {
        let _ = self.store.apply("context.state", json!({"sessionId": id, "state": "", "reason": ""}));
        self.reopen_session(&json!({"sessionId": id}))
    }

    fn open_in_app(&self, session_id: &str, size: Option<crate::terminal::Dimensions>) -> Reply {
        self.open_in_app_as(session_id, size, self.start_for(session_id))
    }

    fn open_in_app_as(&self, session_id: &str, size: Option<crate::terminal::Dimensions>, start: Start) -> Reply {
        let session = self.store.apply("session.get", json!({"sessionId": session_id}))?;
        if !is_in_app(&session) {
            return Err("This session runs outside Century. Use Reopen terminal.".into());
        }
        // On a Colab computer the tool is installed there, not here.
        let exe = if colab::is_there(&session) { PathBuf::new() } else { crate::store::local_usage::find_native_executable(field(&session, "provider")?)? };
        let cwd = self.session_cwd(&session)?;
        let run = field(&session, "runId")?;
        let kickoff = crate::native_console::supports_kickoff(&exe);
        let terminal = self.start_in_app(session_id, run, &exe, &cwd, kickoff, size, &tuning(&session), start)?;
        if session["status"] != "connected" {
            let _ = self.store.apply("session.status", json!({"sessionId": session_id, "runId": run, "status": "connected"}));
        }
        self.mark_running(session_id, true);
        Ok(json!({"taskId": format!("session:{session_id}"), "terminalId": terminal}))
    }

    fn worktree_context(&self, session_id: &str) -> Result<(Value, PathBuf, PathBuf, String), String> {
        let session = self.store.apply("session.get", json!({"sessionId": session_id}))?;
        let tree = PathBuf::from(
            session["worktree"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .ok_or("This session does not have its own git worktree.")?,
        );
        let branch = session["branch"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .ok_or("This session's worktree branch is unavailable.")?
            .to_owned();
        let ws = self.store.apply(
            "workspace.get",
            json!({"workspaceId": field(&session, "workspaceId")?}),
        )?;
        let repo = crate::checkpoint::repo_root_for_worktree(&tree)
            .unwrap_or(checked_directory(field(&ws, "path")?)?);
        Ok((session, repo, tree, branch))
    }

    fn worktree_info(&self, session_id: &str, full_diff: bool) -> Reply {
        let (_session, repo, tree, branch) = self.worktree_context(session_id)?;
        if full_diff {
            worktree::diff(&repo, &tree, &branch)
        } else {
            worktree::status(&repo, &tree, &branch)
        }
    }

    fn worktree_commit(&self, p: &Value) -> Reply {
        let id = field(p, "sessionId")?;
        let message = field(p, "message")?;
        let (session, repo, tree, branch) = self.worktree_context(id)?;
        let res = worktree::commit(&tree, &branch, message, p["seen"].as_str().map(|seen| (repo.as_path(), seen)))?;
        let run = field(&session, "runId")?;
        let sha = res["commit"].as_str().unwrap_or("");
        let n = res["fileCount"].as_u64().unwrap_or(0);
        let msg = res["message"].as_str().unwrap_or(message);
        let _ = self.store.apply(
            "log.add",
            json!({
                "sessionId": id,
                "runId": run,
                "role": "system",
                "body": format!(
                    "Committed {n} {} on {branch} ({sha}): {msg}",
                    if n == 1 { "file" } else { "files" }
                ),
            }),
        );
        Ok(res)
    }

    fn worktree_merge(&self, p: &Value) -> Reply {
        let id = field(p, "sessionId")?;
        let remove_after = p["removeAfter"].as_bool().unwrap_or(false);
        let (session, repo, tree, branch) = self.worktree_context(id)?;
        if let Some(seen) = p["seen"].as_str() {
            worktree::still(&repo, &tree, &branch, seen)?;
        }
        let mut res = worktree::merge(&repo, &tree, &branch)?;
        let run = field(&session, "runId")?;
        let base = res["baseBranch"].as_str().unwrap_or("main");
        let commit = res["commit"].as_str().unwrap_or("");
        let _ = self.store.apply(
            "log.add",
            json!({
                "sessionId": id,
                "runId": run,
                "role": "system",
                "body": format!("Merged worktree branch {branch} into {base} ({commit})."),
            }),
        );
        if remove_after {
            if session["mode"] == "managed" {
                let _ = self.runtime.stop(id, run);
            }
            self.terminals.close_key(&format!("session:{id}"));
            self.mark_running(id, false);
            match worktree::clean_remove(&repo, &tree, &branch, false) {
                Ok(_) => {
                    let _ = self.store.apply("session.worktree.clear", json!({"sessionId": id}));
                    res["removed"] = json!(true);
                }
                Err(err) => {
                    res["removed"] = json!(false);
                    res["removeWarning"] = json!(err);
                }
            }
        }
        Ok(res)
    }

    fn worktree_remove(&self, p: &Value) -> Reply {
        let id = field(p, "sessionId")?;
        let force = p["force"].as_bool().unwrap_or(false);
        let (session, repo, tree, branch) = self.worktree_context(id)?;
        let run = field(&session, "runId")?;
        // Close any live process whose cwd is inside this worktree so Windows releases directory handles.
        if session["mode"] == "managed" {
            let _ = self.runtime.stop(id, run);
        }
        self.terminals.close_key(&format!("session:{id}"));
        self.mark_running(id, false);
        let res = worktree::clean_remove(&repo, &tree, &branch, force)?;
        let _ = self.store.apply("session.worktree.clear", json!({"sessionId": id}));
        let _ = self.store.apply(
            "log.add",
            json!({
                "sessionId": id,
                "runId": run,
                "role": "system",
                "body": format!("Removed worktree branch {branch}. Future runs will use the main project folder."),
            }),
        );
        Ok(res)
    }

    fn launch_native(
        &self,
        exe: PathBuf,
        cwd: &Path,
        id: &str,
        run: &str,
        sink: Sink,
        kickoff: bool,
        tune: &crate::native_console::Tuning,
    ) -> Result<(), String> {
        #[cfg_attr(windows, allow(unused_mut))]
        let mut profile = self.terminal_profile(id, run)?;
        #[cfg(not(windows))]
        if profile.as_ref().is_some_and(|p| p.requires_private_env) {
            return Err("Use Century’s terminal for this API connection.".into());
        }
        let defaults = crate::native_console::Tuning::default();
        let tune = if profile.as_ref().is_some_and(|p| p.custom_model) { &defaults } else { tune };
        // The macOS Terminal window starts from a launcher script: an API key would have to be
        // written into it, so that window keeps the CLI's own login.
        #[cfg(not(windows))]
        if let Some(p) = profile.as_mut().filter(|p| !p.secret_env.is_empty()) {
            p.secret_env.clear();
            sink(RunEvent::Text { role: "system".into(), body: "API key sign-in applies in Century's terminal. This separate Terminal window uses the CLI's own login.".into() });
        }
        let child: crate::native_console::NativeChild =
            crate::native_console::start(&exe, cwd, &self.db, id, run, kickoff, tune, profile.as_ref())?;
        sink(RunEvent::Status("connected".into()));
        sink(RunEvent::Text {
            role: "system".into(),
            body: if kickoff {
                "Opened the provider in its native terminal and asked it to read its first message from the board. Permission prompts still appear in that window."
            } else {
                "Opened the provider in its native terminal. Input and prompts stay in that window."
            }
            .into(),
        });
        std::thread::spawn(move || {
            let status = match child.wait() {
                Ok(exit) if exit.success() => "stopped",
                Ok(exit) => {
                    sink(RunEvent::Text {
                        role: "system".into(),
                        body: format!("The native terminal exited with {exit}."),
                    });
                    "failed"
                }
                Err(error) => {
                    sink(RunEvent::Text {
                        role: "system".into(),
                        body: format!("The terminal’s exit status is unavailable: {error}"),
                    });
                    "unknown"
                }
            };
            sink(RunEvent::Status(status.into()));
        });
        Ok(())
    }

    fn answer(&self, p: &Value) -> Reply {
        answer_codex(&self.store, &self.runtime, &self.changed, p)
    }

    /// `prompt.answer {id, choice?, text?, answers?}`: this device's answer to one of its own
    /// agents' requests. A screen request is typed into the terminal and a Codex approval sent
    /// at once; a Claude hook picks its answer up within a second.
    fn answer_prompt(&self, p: &Value) -> Reply {
        let mut given = pick(p, &["id", "choice", "text", "answers", "selected", "other"]);
        if let Some(run) = self.run_state(&p["id"]) {
            given["run"] = run;
        }
        let row = self.store.apply("prompt.answer", given)?;
        if row["source"] == "run" {
            self.run_answered(&row);
        }
        if row["source"] == "codex" {
            let allow = row["answer"]["choice"] == "allow";
            let request = self.store.apply("request.get", json!({"id": row["ref"]}))?;
            match answer_codex(&self.store, &self.runtime, &self.changed, &json!({"id": request["id"], "runId": request["runId"], "allow": allow})) {
                Ok(_) => {
                    let _ = self.store.apply("prompt.delivered", json!({"id": row["id"]}));
                }
                Err(e) => {
                    let _ = self.store.apply("prompt.undelivered", json!({"id": row["id"]}));
                    (self.changed)();
                    return Err(e);
                }
            }
        } else {
            self.prompts.deliver_all();
        }
        let _ = self.board.wake.try_send(());
        (self.changed)();
        self.store.apply("prompt.pending", json!({})).map(|_| row)
    }

    fn handoff(&self, p: &Value) -> Reply {
        let task_id = field(p, "taskId")?;
        let session_id = field(p, "sessionId")?;
        let session = self
            .store
            .apply("session.get", json!({"sessionId":session_id}))?;
        let mode = field(&session, "mode")?;
        if mode == "managed" && !matches!(session["status"].as_str(), Some("ready" | "review")) {
            return Err(
                "This session can receive a handoff when it is ready for a new turn.".into(),
            );
        }
        let guide = if mode == "managed" {
            self.session_guide(&session, Some(task_id))?
        } else {
            None
        };
        let prepared = self.store.apply(
            "handoff.prepare",
            json!({"taskId":task_id,"sessionId":session_id}),
        )?;
        let id = field(&prepared, "id")?;
        let context = field(&prepared, "context")?;
        let delivery = match mode {
            "managed" => {
                match self.runtime.submit_with_context(
                    session_id,
                    field(&session, "runId")?,
                    context,
                    guide,
                    Some(task_id),
                ) {
                    Ok(()) => "sent",
                    Err(SubmitError::Rejected(error)) => {
                        self.store.apply(
                            "handoff.finish",
                            json!({"id":id,"delivery":"failed","detail":error}),
                        )?;
                        (self.changed)();
                        return Err(error);
                    }
                    Err(SubmitError::Uncertain(error)) => {
                        (self.changed)();
                        return Err(format!("Delivery is awaiting confirmation on the task. Check the destination session. {error}"));
                    }
                }
            }
            "sample" => "sample",
            "linked" => "copied",
            _ => return Err("Unsupported destination session.".into()),
        };
        if let Err(error) = self
            .store
            .apply("handoff.finish", json!({"id":id,"delivery":delivery}))
        {
            (self.changed)();
            return Err(format!("The handoff is recorded as pending. Check the destination before sending it again. {error}"));
        }
        // Always checkpoint worktree sessions participating in this task on handoff.finish.
        if let Ok(snap) = self.store.apply("snapshot", json!({})) {
            let participants: Vec<String> = snap["tasks"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|t| t["id"].as_str() == Some(task_id))
                .and_then(|t| t["participants"].as_array())
                .into_iter()
                .flatten()
                .filter_map(|p| p.as_str().map(str::to_owned))
                .collect();
            for pid in participants {
                let _ = crate::checkpoint::run_for_session(&self.store, None, &pid, true, Some(task_id));
            }
        }
        Ok(json!({"context":context,"delivery":delivery}))
    }

    pub fn shutdown(&self) {
        // Once, before the terminals and runs close: what was running at quit comes back.
        if !self.closing.swap(true, Ordering::AcqRel) {
            self.remember_at_quit();
        }
        self.night_rest();
        self.board.request_stop();
        self.prompts.stop();
        self.phone.stop();
        self.terminals.shutdown();
        self.runtime.shutdown();
        self.board.join();
    }
}

impl Drop for Controller {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// `approval.answer {id, runId, allow}`: a managed Codex approval (also its request card).
fn answer_codex(store: &Store, runtime: &Runtime, changed: &Changed, p: &Value) -> Reply {
    let id = field(p, "id")?;
    let run = field(p, "runId")?;
    let allow = p["allow"]
        .as_bool()
        .ok_or_else(|| "Choose approve or decline.".to_owned())?;
    let request = store.apply("request.get", json!({"id":id}))?;
    let session_id = field(&request, "sessionId")?;
    let session = store.apply("session.get", json!({"sessionId":session_id}))?;
    if request["runId"] != run || session["runId"] != run {
        return Err("This approval belongs to an earlier run.".into());
    }
    if session["mode"] == "sample" {
        return store.apply("sample.answer", json!({"id":id,"runId":run,"allow":allow}));
    }
    if session["mode"] != "managed" {
        return Err("This session uses its original host for input.".into());
    }
    let key = field(&request, "providerKey")?;
    store.apply("request.begin", json!({"id":id,"runId":run}))?;
    // The same approval's request card reads "Answered" everywhere (when not answered there).
    for card in store.apply("prompt.pending", json!({"sessionId": session_id}))?.as_array().into_iter().flatten() {
        if card["source"] == "codex" && card["ref"] == id {
            let _ = store.apply("prompt.answer", json!({"id": card["id"], "choice": if allow {"allow"} else {"deny"}}))
                .and_then(|_| store.apply("prompt.delivered", json!({"id": card["id"]})));
        }
    }
    changed();
    // The provider may have received the reply even if its pipe subsequently closes.
    // Only a resolution or a verified disconnect can settle that ambiguous delivery.
    runtime.answer(session_id, run, key, allow)?;
    Ok(json!(true))
}

fn field<'a>(p: &'a Value, name: &str) -> Result<&'a str, String> {
    p[name]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("Missing {name}."))
}

fn pick(p: &Value, keys: &[&str]) -> Value {
    Value::Object(
        keys.iter()
            .filter_map(|key| p.get(*key).map(|val| ((*key).to_owned(), val.clone())))
            .collect(),
    )
}

fn checked_directory(input: &str) -> Result<PathBuf, String> {
    let path = Path::new(input);
    if !path.is_absolute() || !path.is_dir() {
        return Err("Choose an existing folder using its full path.".into());
    }
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("Could not open this folder: {e}"))?;
    #[cfg(windows)]
    {
        let text = canonical.to_string_lossy();
        if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
            return Ok(PathBuf::from(format!(r"\\{unc}")));
        }
        if let Some(normal) = text.strip_prefix(r"\\?\") {
            return Ok(PathBuf::from(normal));
        }
    }
    Ok(canonical)
}

/// The session status for an in-app terminal signal. Item 14: the spinner of a terminal agent
/// inside `century-board wait` (`listening`) is not work: it is on call, waiting for messages.
pub(crate) fn in_app_status(signal: &str, listening: bool) -> &'static str {
    match signal {
        "working" if listening => "connected",
        "working" => "working",
        "attention" => "waiting",
        _ => "connected",
    }
}
