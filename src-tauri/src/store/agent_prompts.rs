//! Agent requests on the board (crate::prompts has the shapes; docs/team/2026-12-11-loki-terminal-prompts.md).
//!
//! One row per request in `agent_prompts`. The agent's device owns the row; other devices see
//! the request as a card post in the channel and answer with a post (crate::prompts markers).
//!
//! Ops:
//! - `prompt.open {sessionId, runId, source, spec, ref?}`: a new request (`ref`: the PTY screen
//!   fingerprint or the Codex request id; an open request with the same ref is returned again).
//!   Posts the card in the agent's current conversation.
//! - `prompt.poll {id}`: the Claude hook's heartbeat; returns `{status, answer}` and marks an
//!   answer delivered.
//! - `prompt.answer {id, choice?, text?, answers?}`: an answer from this device ("You").
//! - `prompt.relay {taskId, messageId, choice?, text?, answers?}`: an answer to another
//!   device's request (posts the answer post; that device applies it).
//! - `prompt.close {id, status}`: answered in the terminal, timed out, moved on, stopped.
//! - `prompt.deliveries` / `prompt.delivered {id}`: answers the controller still has to type
//!   into a terminal or send to Codex.
//! - `prompt.stale`: closes Claude requests whose hook stopped polling (answered in the terminal).
//! - `prompt.pending {sessionId?}`: open requests (the controller's PTY watcher).
//! - `prompt.unwait {id}`: `century-board ask --wait` gave up waiting; the answer now goes to
//!   the agent's inbox (returns the row, which may already be answered).
//!
//! Source `run` (`century-board run-for-me`, crate::run_request): a command the owner is asked to
//! run. It waits through a restart of the agent; an answer from another device can only decline.
//!
//! Source `ask` (`century-board ask`): an agent's own structured question(s) for the owner.
//! `prompt.open {sessionId, runId?, source: "ask", spec, wait?, taskId?, replyTo?}` checks the
//! spec strictly (crate::prompts::ask_spec) and posts the card under the owner's message that
//! asked for it. The answer reaches the agent either through `prompt.poll` (the command waits)
//! or, when nothing waits, as a reply in its inbox with the answers in a fenced JSON block.
use super::{by_id, clipped, new_id, now, optional, query, required, save_message_with_id, Result, SESSIONS, TASKS};
use crate::prompts::{self, Tag};
use crate::run_request;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_prompts (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL,
            run_id TEXT NOT NULL,
            task_id TEXT,
            message_id TEXT,
            source TEXT NOT NULL,
            ref TEXT NOT NULL DEFAULT '',
            spec TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending',
            answer TEXT,
            answer_label TEXT NOT NULL DEFAULT '',
            answered_by TEXT NOT NULL DEFAULT '',
            answered_device TEXT NOT NULL DEFAULT '',
            answered_at INTEGER,
            delivered INTEGER NOT NULL DEFAULT 0,
            created_at INTEGER NOT NULL,
            seen_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS agent_prompts_open ON agent_prompts(status, session_id);",
    )?;
    Ok(())
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("prompt.") || op.starts_with("setup.")
}

pub(super) fn read_only(op: &str) -> bool {
    matches!(op, "prompt.pending" | "prompt.deliveries" | "prompt.recent")
}

pub(super) const PROMPTS: &str = "SELECT p.id,p.session_id AS sessionId,p.run_id AS runId,p.task_id AS taskId,
    p.message_id AS messageId,p.source,p.ref,p.spec,p.status,p.answer,p.answer_label AS answerLabel,
    p.answered_by AS answeredBy,p.answered_device AS answeredDevice,p.answered_at AS answeredAt,
    p.delivered,p.created_at AS createdAt,s.name AS agent,s.provider,s.workspace_id AS workspaceId
    FROM agent_prompts p JOIN sessions s ON s.id=p.session_id";

/// A row with its JSON columns parsed.
pub(super) fn row(db: &Connection, id: &str) -> Result<Value> {
    let mut rows = query(db, PROMPTS, "WHERE p.id=?1", [id])?;
    let mut r = rows.pop().ok_or("This request no longer exists.")?;
    expand(&mut r);
    Ok(r)
}

pub(super) fn expand(r: &mut Value) {
    for key in ["spec", "answer"] {
        if let Some(text) = r[key].as_str() {
            r[key] = serde_json::from_str(text).unwrap_or(Value::Null);
        }
    }
}

pub(super) fn this_device() -> String {
    super::team_mirror::device_label()
}

/// The conversation an agent's request goes to: where the owner last talked with it (the
/// newest post to or from it), else its focus card, else any card it is on.
pub(super) fn current_task(db: &Connection, session: &str) -> Result<Option<String>> {
    let latest: Option<String> = db
        .query_row(
            "SELECT m.task_id FROM messages m JOIN tasks t ON t.id=m.task_id
             WHERE t.archived_at IS NULL AND (m.session_id=?1 OR m.recipient_id=?1
               OR m.id IN (SELECT message_id FROM board_deliveries WHERE session_id=?1))
             ORDER BY m.seq DESC LIMIT 1",
            [session],
            |r| r.get(0),
        )
        .optional()?;
    if latest.is_some() {
        return Ok(latest);
    }
    Ok(db
        .query_row(
            "SELECT coalesce((SELECT s.task_id FROM sessions s JOIN tasks t ON t.id=s.task_id
                WHERE s.id=?1 AND t.archived_at IS NULL),
              (SELECT p.task_id FROM task_participants p JOIN tasks t ON t.id=p.task_id
                WHERE p.session_id=?1 AND t.archived_at IS NULL ORDER BY t.updated_at DESC LIMIT 1))",
            [session],
            |r| r.get(0),
        )
        .optional()?
        .flatten())
}

/// A post that only Century reads as a request card / answer / outcome: it is never queued for
/// an agent (no board delivery), so no agent is woken by it.
pub(super) fn is_marker(body: &str) -> bool {
    prompts::marker(body).is_some()
}

pub(super) fn post(db: &Connection, task: &str, session: Option<&str>, author: &str, body: &str) -> Result<Value> {
    let mut payload = json!({"taskId": task, "kind": "note", "body": body, "author": author});
    if let Some(s) = session {
        payload["sessionId"] = json!(s);
    }
    save_message_with_id(db, &payload, &new_id())
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "setup.propose" => {
            let mut p = p.clone();
            p["source"] = json!("setup");
            open(db, &p)
        }
        "prompt.open" => open(db, p),
        "setup.poll" | "prompt.poll" => {
            let id = required(p, "id", 80)?;
            db.execute("UPDATE agent_prompts SET seen_at=?2 WHERE id=?1", params![id, now()])?;
            let r = row(db, id)?;
            if r["status"] == "answered" {
                db.execute("UPDATE agent_prompts SET delivered=1 WHERE id=?1", [id])?;
            }
            let mut out = json!({"status": r["status"], "answer": r["answer"]});
            if r["source"] == "ask" && r["status"] == "answered" {
                out["result"] = prompts::ask_answer(id, &r["spec"], &r["answer"],
                    r["answeredBy"].as_str().unwrap_or(""), r["answeredDevice"].as_str().unwrap_or(""));
            }
            if r["source"] == "run" && r["status"] == "answered" {
                out["result"] = run_request::result(id, &r["answer"],
                    r["answeredBy"].as_str().unwrap_or(""), r["answeredDevice"].as_str().unwrap_or(""));
            }
            if r["source"] == "setup" && r["status"] == "answered" {
                let status = r["answer"]["setupStatus"].as_str().unwrap_or_else(|| {
                    if r["answer"]["choice"] == "reject" { "rejected" } else { "applied" }
                });
                out["result"] = crate::setup_propose::setup_result(id, status, &r["answer"]["report"],
                    r["answeredBy"].as_str().unwrap_or(""), r["answeredDevice"].as_str().unwrap_or(""));
            }
            Ok(out)
        }
        "prompt.answer" => {
            let id = required(p, "id", 80)?;
            let by = optional(p, "by", 120)?.unwrap_or("You");
            let device = optional(p, "device", 80)?.map(str::to_owned).unwrap_or_else(this_device);
            answer(db, id, p, by, &device)
        }
        "prompt.relay" => relay(db, p),
        "prompt.unwait" => {
            let id = required(p, "id", 80)?;
            db.execute("UPDATE agent_prompts SET ref='' WHERE id=?1 AND source IN ('ask','setup','run')", [id])?;
            let r = row(db, id)?;
            if r["status"] == "answered" && r["delivered"] == 0 {
                // Answered just before the wait ended: the command prints it now.
                db.execute("UPDATE agent_prompts SET delivered=1 WHERE id=?1", [id])?;
            }
            Ok(r)
        }
        "prompt.close" => {
            let id = required(p, "id", 80)?;
            let status = required(p, "status", 16)?;
            if !matches!(status, "terminal" | "timeout" | "expired" | "changed" | "replied") {
                return Err("Unknown request outcome.".into());
            }
            close(db, id, status)?;
            row(db, id)
        }
        "prompt.deliveries" => {
            let mut rows = query(db, PROMPTS, "WHERE p.status='answered' AND p.delivered=0 AND p.source IN ('pty','codex') ORDER BY p.answered_at", [])?;
            rows.iter_mut().for_each(expand);
            Ok(json!(rows))
        }
        "prompt.delivered" => {
            db.execute("UPDATE agent_prompts SET delivered=1 WHERE id=?1", [required(p, "id", 80)?])?;
            Ok(json!(true))
        }
        "prompt.recent" => {
            let session = required(p, "sessionId", 160)?;
            Ok(json!(db.prepare("SELECT 1 FROM agent_prompts WHERE session_id=?1 AND source='claude'
                AND (status='pending' OR answered_at>?2)")?.exists(params![session, now() - 4_000])?))
        }
        "prompt.undelivered" => {
            // An answer that could not be typed: the terminal moved on or closed.
            let id = required(p, "id", 80)?;
            let r = row(db, id)?;
            db.execute("UPDATE agent_prompts SET status='changed',delivered=1 WHERE id=?1 AND status='answered' AND delivered=0", [id])?;
            if let Some(task) = r["taskId"].as_str() {
                let body = prompts::status_body(id, "changed", "", "", "", now());
                post(db, task, r["sessionId"].as_str(), "", &body)?;
            }
            row(db, id)
        }
        "prompt.stale" => {
            let ids: Vec<String> = db
                .prepare("SELECT id FROM agent_prompts WHERE source='claude' AND status='pending' AND seen_at<?1")?
                .query_map([now() - prompts::HOOK_STALE_MS], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            for id in &ids {
                close(db, id, "terminal")?;
            }
            Ok(json!(ids))
        }
        "prompt.pending" => {
            let mut rows = match optional(p, "sessionId", 160)? {
                Some(s) => query(db, PROMPTS, "WHERE p.status='pending' AND p.session_id=?1 ORDER BY p.created_at", [s])?,
                None => query(db, PROMPTS, "WHERE p.status='pending' ORDER BY p.created_at", [])?,
            };
            rows.iter_mut().for_each(expand);
            Ok(json!(rows))
        }
        _ => Err(format!("Unknown board operation: {op}").into()),
    }
}

fn open(db: &Connection, p: &Value) -> Result<Value> {
    let session = by_id(db, SESSIONS, required(p, "sessionId", 160)?)?;
    let id_s = session["id"].as_str().unwrap_or_default().to_owned();
    let source = required(p, "source", 16)?;
    if !matches!(source, "claude" | "pty" | "codex" | "ask" | "setup" | "run") {
        return Err("Unknown request source.".into());
    }
    // An agent's own question may come from a shell that does not know its run.
    let run = match (source, optional(p, "runId", 160)?) {
        ("ask" | "setup" | "run", None) => session["runId"].as_str().unwrap_or_default().to_owned(),
        (_, Some(run)) => run.to_owned(),
        (_, None) => return Err("runId is required.".into()),
    };
    let run = run.as_str();
    if session["runId"] != run {
        return Err("This request belongs to an earlier run.".into());
    }
    if source == "ask" {
        return open_ask(db, p, &session, run);
    }
    if source == "setup" {
        return open_setup(db, p, &session, run);
    }
    if source == "run" {
        return open_run(db, p, &session, run);
    }
    let reference = optional(p, "ref", 2048)?.unwrap_or("");
    if !reference.is_empty() {
        let open: Option<String> = db
            .query_row(
                "SELECT id FROM agent_prompts WHERE session_id=?1 AND run_id=?2 AND ref=?3 AND status='pending'",
                params![id_s, run, reference],
                |r| r.get(0),
            )
            .optional()?;
        if let Some(existing) = open {
            return row(db, &existing);
        }
    }
    let spec = prompts::checked_spec(&p["spec"]).map_err(|e| e.to_string())?;
    let task = match optional(p, "taskId", 160)? {
        Some(t) => {
            let task = by_id(db, TASKS, t)?;
            (task["workspaceId"] == session["workspaceId"]).then(|| t.to_owned())
        }
        None => None,
    }
    .or(current_task(db, &id_s)?);
    let id = new_id();
    let t = now();
    let message = match &task {
        Some(task) => {
            let body = prompts::request_body(session["name"].as_str().unwrap_or("Agent"), &id, &spec);
            Some(post(db, task, Some(&id_s), "", &body)?["id"].as_str().unwrap_or_default().to_owned())
        }
        None => None,
    };
    db.execute(
        "INSERT INTO agent_prompts(id,session_id,run_id,task_id,message_id,source,ref,spec,created_at,seen_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?9)",
        params![id, id_s, run, task, message, source, reference, spec.to_string(), t],
    )?;
    row(db, &id)
}

/// The run an agent's own request belongs to; a plain shell does not know it.
pub(super) fn current_run(session: &Value, given: Option<&str>) -> Result<String> {
    let run = session["runId"].as_str().unwrap_or_default();
    if given.is_some_and(|g| g != run) {
        return Err("This request belongs to an earlier run.".into());
    }
    Ok(run.to_owned())
}

/// `century-board ask`: the card goes to the card / channel the agent names, else where the owner
/// last talked to it, under the owner's message that asked (the newest one addressed to it).
fn open_ask(db: &Connection, p: &Value, session: &Value, run: &str) -> Result<Value> {
    let id_s = session["id"].as_str().unwrap_or_default();
    let spec = prompts::ask_spec(&p["spec"]).map_err(|e| e.to_string())?;
    let task = match optional(p, "taskId", 160)? {
        Some(t) => {
            let task = by_id(db, TASKS, t).map_err(|_| "That card is not on this board.")?;
            if task["workspaceId"] != session["workspaceId"] {
                return Err("That card belongs to another project.".into());
            }
            Some(t.to_owned())
        }
        None => current_task(db, id_s)?,
    }
    .ok_or("Join a card first, or pass the card ID: century-board ask TASK_ID ...")?;
    let trigger: Option<String> = match optional(p, "replyTo", 160)? {
        Some(m) => {
            let post = by_id(db, super::MESSAGES, m).map_err(|_| "That message is not on this board.")?;
            if post["taskId"] != task.as_str() {
                return Err("That message is in another conversation.".into());
            }
            Some(m.to_owned())
        }
        None => db
            .query_row(
                "SELECT m.id FROM messages m WHERE m.task_id=?1 AND m.session_id IS NULL AND m.quote_of IS NULL AND m.quote_part=0 AND (m.recipient_id=?2
                   OR m.id IN (SELECT message_id FROM board_deliveries WHERE session_id=?2))
                 ORDER BY m.seq DESC LIMIT 1",
                params![task, id_s],
                |r| r.get(0),
            )
            .optional()?,
    };
    let mut tagged = spec.clone();
    if let Some(m) = &trigger {
        tagged["re"] = json!(m);
    }
    // One open question per thread (store/turns.rs): another agent's open card takes this one
    // as an extra section; the same agent asking again is refused.
    super::turns::one_question(db, &task, trigger.as_deref(), id_s, &mut tagged)?;
    let id = new_id();
    let t = now();
    let body = prompts::request_body(session["name"].as_str().unwrap_or("Agent"), &id, &tagged);
    let message = post(db, &task, Some(id_s), "", &body)?["id"].as_str().unwrap_or_default().to_owned();
    let waiting = if p["wait"] == true { "wait" } else { "" };
    db.execute(
        "INSERT INTO agent_prompts(id,session_id,run_id,task_id,message_id,source,ref,spec,created_at,seen_at)
         VALUES(?1,?2,?3,?4,?5,'ask',?6,?7,?8,?8)",
        params![id, id_s, run, task, message, waiting, tagged.to_string(), t],
    )?;
    row(db, &id)
}

/// `century-board setup propose`: a pending Space setup change. The agent never applies it.
fn open_setup(db: &Connection, p: &Value, session: &Value, run: &str) -> Result<Value> {
    let id_s = session["id"].as_str().unwrap_or_default();
    let spec = prompts::checked_spec(&p["spec"]).map_err(|e| e.to_string())?;
    if spec["kind"] != "setup" {
        return Err("A setup proposal needs kind \"setup\".".into());
    }
    let task = match optional(p, "taskId", 160)? {
        Some(t) => {
            let task = by_id(db, TASKS, t).map_err(|_| "That card is not on this board.")?;
            if task["workspaceId"] != session["workspaceId"] {
                return Err("That card belongs to another project.".into());
            }
            Some(t.to_owned())
        }
        None => current_task(db, id_s)?,
    }
    .ok_or("Join a card first, or pass the card ID: century-board setup propose TASK_ID ...")?;
    let id = new_id();
    let t = now();
    let body = prompts::request_body(session["name"].as_str().unwrap_or("Agent"), &id, &spec);
    let message = post(db, &task, Some(id_s), "", &body)?["id"].as_str().unwrap_or_default().to_owned();
    let waiting = if p["wait"] == true { "wait" } else { "" };
    db.execute(
        "INSERT INTO agent_prompts(id,session_id,run_id,task_id,message_id,source,ref,spec,created_at,seen_at)
         VALUES(?1,?2,?3,?4,?5,'setup',?6,?7,?8,?8)",
        params![id, id_s, run, task, message, waiting, spec.to_string(), t],
    )?;
    row(db, &id)
}

/// `century-board run-for-me`: a command for the owner, on the card the agent names or where the
/// owner last talked to it. Asking for the same command again returns the open request.
fn open_run(db: &Connection, p: &Value, session: &Value, run: &str) -> Result<Value> {
    let id_s = session["id"].as_str().unwrap_or_default();
    let project = by_id(db, super::WORKSPACES, session["workspaceId"].as_str().unwrap_or_default())?;
    if project["sample"] == true {
        return Err("The sample project has no folder to run a command in.".into());
    }
    let own = [session["worktree"].as_str().unwrap_or(""), if project["folderless"] == true { "" } else { project["path"].as_str().unwrap_or("") }];
    let spec = run_request::spec(&p["spec"], &own)?;
    let task = match optional(p, "taskId", 160)? {
        Some(t) => {
            let task = by_id(db, TASKS, t).map_err(|_| "That card is not on this board.")?;
            if task["workspaceId"] != session["workspaceId"] {
                return Err("That card belongs to another project.".into());
            }
            Some(t.to_owned())
        }
        None => current_task(db, id_s)?,
    }
    .ok_or("Join a card first, or pass the card ID: century-board run-for-me TASK_ID ...")?;
    let mut open = query(db, PROMPTS, "WHERE p.status='pending' AND p.source='run' AND p.session_id=?1 ORDER BY p.created_at", [id_s])?;
    open.iter_mut().for_each(expand);
    if let Some(same) = open.iter().find(|r| r["spec"]["run"] == spec["run"]) {
        return Ok(same.clone());
    }
    if open.len() >= run_request::OPEN_MAX {
        return Err(format!("{} of your command requests already wait for the owner. Wait for those first.", open.len()).into());
    }
    let id = new_id();
    let t = now();
    let body = prompts::request_body(session["name"].as_str().unwrap_or("Agent"), &id, &spec);
    let message = post(db, &task, Some(id_s), "", &body)?["id"].as_str().unwrap_or_default().to_owned();
    let waiting = if p["wait"] == true { "wait" } else { "" };
    db.execute(
        "INSERT INTO agent_prompts(id,session_id,run_id,task_id,message_id,source,ref,spec,created_at,seen_at)
         VALUES(?1,?2,?3,?4,?5,'run',?6,?7,?8,?8)",
        params![id, id_s, run, task, message, waiting, spec.to_string(), t],
    )?;
    row(db, &id)
}

/// Records the first answer and posts the outcome in the request's conversation.
fn answer(db: &Connection, id: &str, p: &Value, by: &str, device: &str) -> Result<Value> {
    let r = row(db, id)?;
    if r["source"] == "cards" {
        // Only "do not use" goes this way; adding is `cards.add` (store/card_proposals.rs).
        return super::card_proposals::dismiss(db, &r, p, by, device);
    }
    if r["status"] != "pending" {
        return Err(match r["status"].as_str() {
            Some("answered") => format!("Already answered: {} · by {} on {}.",
                r["answerLabel"].as_str().unwrap_or(""), r["answeredBy"].as_str().unwrap_or(""), r["answeredDevice"].as_str().unwrap_or("")),
            _ => "This request is closed: it was answered in the terminal or the agent moved on.".to_owned(),
        }
        .into());
    }
    let spec = &r["spec"];
    let answer = prompts::checked_answer(spec, p).map_err(|e| e.to_string())?;
    let label = prompts::answer_label(spec, &answer);
    let t = now();
    db.execute(
        "UPDATE agent_prompts SET status='answered',answer=?2,answer_label=?3,answered_by=?4,answered_device=?5,answered_at=?6
         WHERE id=?1 AND status='pending'",
        params![id, answer.to_string(), label, clipped(by, 120), clipped(device, 80), t],
    )?;
    if let Some(task) = r["taskId"].as_str() {
        let body = prompts::status_body(id, "answered", &label, by, device, t);
        post(db, task, r["sessionId"].as_str(), "", &body)?;
        // An agent's own question that nothing waits for (no live `ask --wait`): the answer
        // arrives in its inbox as a reply addressed to it.
        let seen: i64 = db.query_row("SELECT seen_at FROM agent_prompts WHERE id=?1", [id], |r| r.get(0))?;
        let waiting = r["ref"] == "wait" && seen > now() - prompts::HOOK_STALE_MS;
        if matches!(r["source"].as_str(), Some("ask" | "run")) && !waiting {
            if let Some(agent) = r["sessionId"].as_str() {
                let body = if r["source"] == "run" {
                    run_request::reply_body(id, spec, &answer, by, device)
                } else {
                    prompts::ask_reply_body(id, spec, &answer, by, device)
                };
                let saved = save_message_with_id(db, &json!({"taskId": task, "kind": "note", "body": body,
                    "author": "You", "recipientId": agent}), &new_id())?;
                super::collaboration::route(db, &saved, None)?;
                db.execute("UPDATE agent_prompts SET delivered=1 WHERE id=?1", [id])?;
            }
        }
        if r["source"] == "computer" {
            super::colab_ask::answered(db, &r, &answer)?;
        }
        if r["source"] == "setup" && !waiting {
            if let Some(agent) = r["sessionId"].as_str() {
                let status = answer["setupStatus"].as_str().unwrap_or_else(|| {
                    if answer["choice"] == "reject" { "rejected" } else { "applied" }
                });
                let report = if answer.get("report").is_some() { answer["report"].clone() } else { json!({}) };
                let body = crate::setup_propose::setup_reply_body(id, status, &report, by, device);
                let saved = save_message_with_id(db, &json!({"taskId": task, "kind": "note", "body": body,
                    "author": "You", "recipientId": agent}), &new_id())?;
                super::collaboration::route(db, &saved, None)?;
                db.execute("UPDATE agent_prompts SET delivered=1 WHERE id=?1", [id])?;
            }
        }
    }
    row(db, id)
}

fn close(db: &Connection, id: &str, status: &str) -> Result<()> {
    let r = row(db, id)?;
    if r["status"] != "pending" {
        return Ok(());
    }
    db.execute("UPDATE agent_prompts SET status=?2,answered_at=?3 WHERE id=?1 AND status='pending'", params![id, status, now()])?;
    if let Some(task) = r["taskId"].as_str() {
        let body = prompts::status_body(id, status, "", "", "", now());
        post(db, task, r["sessionId"].as_str(), "", &body)?;
    }
    Ok(())
}

/// Closes every open request of a run (the agent stopped or restarted). Suggested cards and
/// commands for the owner stay: nothing in the run waits for them, and the answer goes to the inbox.
pub(super) fn expire_run(db: &Connection, session: &str, run: &str) -> Result<()> {
    let ids: Vec<String> = db
        .prepare("SELECT id FROM agent_prompts WHERE session_id=?1 AND run_id=?2 AND status='pending' AND source NOT IN ('cards','run')")?
        .query_map(params![session, run], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for id in ids {
        close(db, &id, "expired")?;
    }
    Ok(())
}

/// A Codex approval the provider resolved: its request card closes if nobody answered it here.
pub(super) fn settle_codex(db: &Connection, session: &str, run: &str, key: &str) -> Result<()> {
    let ids: Vec<String> = db
        .prepare(
            "SELECT p.id FROM agent_prompts p JOIN requests r ON r.id=p.ref
             WHERE p.source='codex' AND p.status='pending' AND r.session_id=?1 AND r.run_id=?2 AND r.provider_key=?3",
        )?
        .query_map(params![session, run, key], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for id in ids {
        close(db, &id, "expired")?;
    }
    Ok(())
}

/// The request card post a remote request id came in (this device's copy of the channel).
pub(super) fn request_post(db: &Connection, task: &str, message: &str) -> Result<(Value, Value)> {
    let post = by_id(db, super::MESSAGES, message)?;
    if post["taskId"] != task {
        return Err("This request is not in that conversation.".into());
    }
    match prompts::marker(post["body"].as_str().unwrap_or("")) {
        Some((Tag::Request, spec)) if post["sessionId"].is_string() => Ok((post, spec)),
        _ => Err("That post is not an agent's request.".into()),
    }
}

/// Answers another device's request: an answer post in the same conversation. The agent's
/// device applies the first answer and posts the outcome.
fn relay(db: &Connection, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    let message = required(p, "messageId", 160)?;
    let (post, spec) = request_post(db, task, message)?;
    let id = spec["id"].as_str().unwrap_or_default().to_owned();
    if let Ok(local) = row(db, &id) {
        // Our own agent after all: answer here.
        let _ = local;
        return answer(db, &id, p, "You", &this_device());
    }
    let checked = prompts::checked_spec(&spec).map_err(|e| e.to_string())?;
    let answer = prompts::checked_answer(&checked, p).map_err(|e| e.to_string())?;
    if checked["kind"] == "run" && answer["choice"] != "decline" {
        return Err("Run this on the computer the agent is on.".into());
    }
    let label = prompts::answer_label(&checked, &answer);
    super::space_channels::ensure_post_reaches_room(db, task, None)?;
    let body = prompts::answer_body(&id, &label, &answer, &this_device());
    let saved = post_human(db, task, &body)?;
    Ok(json!({"id": id, "status": "sent", "answerLabel": label, "messageId": saved["id"], "agentSessionId": post["sessionId"]}))
}

pub(super) fn post_human(db: &Connection, task: &str, body: &str) -> Result<Value> {
    save_message_with_id(db, &json!({"taskId": task, "kind": "note", "body": body, "author": "You"}), &new_id())
}

/// A post that arrived from another device: a person's answer to one of this device's open
/// requests is applied (first answer wins), by "You" on that device.
pub(super) fn on_imported(db: &Connection, message: &Value) -> Result<()> {
    let Some((Tag::Answer, answer)) = prompts::marker(message["body"].as_str().unwrap_or("")) else {
        return Ok(());
    };
    // Only people answer: a post by an agent (any session) never does.
    if !message["sessionId"].is_null() {
        return Ok(());
    }
    let id = answer["id"].as_str().unwrap_or_default();
    let Ok(r) = row(db, id) else { return Ok(()) };
    if r["source"] == "cards" && r["taskId"] == message["taskId"] && answer["choice"] == "add" {
        return super::card_proposals::on_imported(db, &r, &answer, message);
    }
    if r["status"] != "pending" || r["taskId"] != message["taskId"] {
        return Ok(());
    }
    // A command runs only on this computer, so only its owner here can say how it went.
    if r["source"] == "run" && answer["choice"] != "decline" {
        return Ok(());
    }
    let author = message["author"].as_str().unwrap_or("");
    let device = prompts::device_of_author(author)
        .map(str::to_owned)
        .or_else(|| answer["device"].as_str().map(str::to_owned))
        .unwrap_or_else(|| "another device".into());
    // A late or invalid answer is ignored: the card already shows the outcome.
    let _ = self::answer(db, id, &answer, "You", &device);
    Ok(())
}

/// An agent's own question (`century-board ask`) answered by writing instead of clicking: a
/// person's post addressed to the agent (or replying to its post) after the card, or the agent
/// posting again after a person did, closes the card as "Answered in the conversation".
/// The posts are already in the agent's inbox, so nothing else is delivered.
pub(super) fn settle_asks(db: &Connection, message: &Value) -> Result<()> {
    let body = message["body"].as_str().unwrap_or("");
    if is_marker(body)
        || crate::memory::suggestion(body).is_some()
        || body.contains(&format!("\n```{}\n", prompts::ASK_ANSWER_FENCE))
        || body.contains(&format!("\n```{}\n", crate::setup_propose::SETUP_ANSWER_FENCE))
        || body.contains(&format!("\n```{}\n", crate::card_proposals::FENCE))
        || body.contains(&format!("\n```{}\n", run_request::FENCE))
    {
        return Ok(());
    }
    let task = message["taskId"].as_str().unwrap_or_default();
    let seq = message["seq"].as_i64().unwrap_or(0);
    let agent = match message["sessionId"].as_str() {
        Some(agent) => agent.to_owned(),
        None => {
            let replied: Option<String> = match message["replyTo"].as_str() {
                Some(parent) => db.query_row("SELECT session_id FROM messages WHERE id=?1", [parent], |r| r.get(0)).optional()?.flatten(),
                None => None,
            };
            match message["recipientId"].as_str().map(str::to_owned).or(replied) {
                Some(agent) => agent,
                None => return Ok(()),
            }
        }
    };
    let by_agent = message["sessionId"].is_string();
    let ids: Vec<String> = db
        .prepare(
            "SELECT p.id FROM agent_prompts p JOIN messages c ON c.id=p.message_id
             WHERE p.source='ask' AND p.status='pending' AND p.session_id=?1 AND p.task_id=?2 AND c.seq<?3
               AND (?4=0 OR EXISTS (SELECT 1 FROM messages h WHERE h.task_id=?2 AND h.session_id IS NULL AND h.quote_of IS NULL
                 AND h.quote_part=0
                 AND h.seq>c.seq AND h.seq<?3 AND h.body NOT LIKE '%century-answer: {%'
                 AND h.body NOT LIKE '%```century-answers%'
                 AND h.body NOT LIKE '%```century-setup%'
                 AND h.body NOT LIKE '%```century-cards%'
                 AND h.body NOT LIKE '%```century-run%'))",
        )?
        .query_map(params![agent, task, seq, by_agent as i64], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for id in ids {
        close(db, &id, "replied")?;
    }
    Ok(())
}

/// Requests from another device's agents that are still open here (no outcome post yet).
pub(super) fn remote_open(db: &Connection) -> Result<Vec<Value>> {
    let posts = query(
        db,
        "SELECT m.id AS messageId,m.task_id AS taskId,m.session_id AS sessionId,m.body,m.created_at AS createdAt,
            t.workspace_id AS workspaceId FROM messages m JOIN tasks t ON t.id=m.task_id",
        "WHERE m.body LIKE '%century-request: {%' AND m.session_id IS NOT NULL AND t.archived_at IS NULL
           AND (m.created_at>?1 OR (m.created_at>?2 AND m.body LIKE '%\"cards\":[{%')) AND (m.session_id IN (SELECT id FROM team_proxies) OR m.session_id IN (SELECT id FROM team_host_proxies))
         ORDER BY m.seq DESC LIMIT 40",
        // Suggested cards wait longer than a question does.
        [now() - 86_400_000, now() - 14 * 86_400_000],
    )?;
    let mut out = Vec::new();
    for mut post in posts {
        let Some((Tag::Request, spec)) = prompts::marker(post["body"].as_str().unwrap_or("")) else { continue };
        let Ok(spec_checked) = prompts::checked_spec(&spec) else { continue };
        let id = spec["id"].as_str().unwrap_or_default();
        // Closed by the agent device's outcome, or already answered by a person (on this
        // device or one that synced): "Needs you · answer" clears with the answer post.
        let closed = db
            .prepare("SELECT 1 FROM messages WHERE task_id=?1 AND ((body LIKE ?2 AND session_id IS NOT NULL)
                OR (body LIKE ?3 AND session_id IS NULL))")?
            .exists(params![post["taskId"].as_str(), format!("%century-request-status: {{\"%\"id\":\"{id}\"%"),
                format!("%century-answer: {{%\"id\":\"{id}\"%")])?;
        if closed {
            continue;
        }
        post.as_object_mut().unwrap().remove("body");
        post["id"] = json!(id);
        post["spec"] = spec_checked;
        post["agent"] = spec["agent"].clone();
        post["remote"] = json!(true);
        post["status"] = json!("pending");
        out.push(post);
    }
    Ok(out)
}

/// `snapshot.prompts`: this device's open requests and the ones answered in the last minutes
/// (so a card can show its outcome), newest last.
pub(super) fn snapshot(db: &Connection) -> Result<Value> {
    let mut rows = query(
        db,
        PROMPTS,
        "WHERE (p.status='pending' OR p.answered_at>?1) AND p.session_id NOT IN (SELECT session_id FROM deleted_sessions)
           AND NOT (p.source='cards' AND p.task_id IN (SELECT id FROM tasks WHERE archived_at IS NOT NULL))
         ORDER BY p.created_at LIMIT 60",
        [now() - 600_000],
    )?;
    rows.iter_mut().for_each(expand);
    super::card_proposals::refresh_similar(db, &mut rows)?;
    let mut all = rows;
    all.extend(remote_open(db)?);
    Ok(json!(all))
}

#[cfg(test)]
mod tests;
