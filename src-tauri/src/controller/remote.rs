//! What the owner's other devices do with this computer's agents (crate::remote decides whether they
//! may, and has checked that the agent belongs to a Space of the relay the order came through).
use super::{field, is_in_app, Controller, Reply};
use serde_json::{json, Map, Value};
use std::collections::HashSet;
use std::time::{Duration, Instant};

/// Most characters typed at once. Long text belongs in the conversation.
const TYPED_MAX: usize = 4_000;
/// How long `look` waits for the screen to change, and how often it checks.
const LOOK_WAIT: Duration = Duration::from_secs(12);
const LOOK_EVERY: Duration = Duration::from_millis(200);

pub(crate) const SESSION: &[&str] = &["id", "workspaceId", "name", "provider", "mode", "status", "statusReason", "runId", "taskId", "model", "effort",
    "branch", "updatedAt", "listening", "terminalAttention", "context", "autostartReason", "exitTail"];
pub(crate) const PROMPT: &[&str] = &["id", "taskId", "sessionId", "messageId", "source", "spec", "status", "answer", "answerLabel", "answeredBy",
    "answeredDevice", "answeredAt", "createdAt", "terminal"];
const SHIFT: &[&str] = &["workspaceId", "keep", "usd", "startMin", "endMin", "nightly", "state", "startsAt", "endsAt", "lastFrom", "lastUntil", "note"];
const NIGHT_CARD: &[&str] = &["workspaceId", "taskId", "sessionId", "picked", "state", "note", "sentAt", "doneAt", "spaceId", "threadId", "title", "name", "answer"];
const ROUTINE: &[&str] = &["id", "workspaceId", "sessionId", "taskId", "title", "body", "days", "atMin", "onlyNew", "enabled", "offReason", "fails", "lastDue", "runs"];

const SUGGESTION: &[&str] = &["id", "workspaceId", "sessionId", "agent", "fact", "ref", "replaces", "createdAt"];

/// Only these fields leave the computer: no folders, no keys, nothing added to the board later.
pub(crate) fn only(row: &Value, keys: &[&str]) -> Value {
    let mut out = Map::new();
    for key in keys {
        if let Some(v) = row.get(*key).filter(|v| !v.is_null()) {
            out.insert((*key).to_owned(), v.clone());
        }
    }
    Value::Object(out)
}

/// A request as its post in the channel shows it (crate::prompts::checked_spec names every field). The
/// command and its folders are in it: the owner approves exactly those.
pub(crate) fn prompt_shown(row: &Value) -> Value {
    let mut out = only(row, PROMPT);
    out["spec"] = crate::prompts::checked_spec(&row["spec"]).unwrap_or(Value::Null);
    out
}

fn key_of(p: &Value) -> Result<String, String> {
    match p["promptId"].as_str() {
        Some(id) => Ok(crate::run_request::terminal_key(id)),
        None => Ok(format!("session:{}", field(p, "sessionId")?)),
    }
}

impl Controller {
    /// This computer's side of the given Spaces: agents, open requests and the night plan.
    pub(crate) fn remote_board(&self, spaces: &Value) -> Reply {
        let data = self.dispatch("snapshot", json!({"archivedWorkspace": false}))?;
        let places: HashSet<&str> = spaces.as_array().into_iter().flatten().filter_map(|s| s["workspaceId"].as_str()).collect();
        let here = |v: &Value| v.as_str().is_some_and(|w| places.contains(w));
        let rows = |v: &Value, keep: &dyn Fn(&Value) -> bool, keys: &[&str]| -> Vec<Value> {
            v.as_array().into_iter().flatten().filter(|r| keep(r)).map(|r| only(r, keys)).collect()
        };
        let agents = rows(&data["sessions"], &|s| {
            here(&s["workspaceId"]) && s["mode"] != "sample" && s["id"].as_str().is_some_and(|id| self.store.require_local_agent(id).is_ok())
        }, SESSION);
        let ids: HashSet<&str> = agents.iter().filter_map(|a| a["id"].as_str()).collect();
        let mine = |r: &Value| r["sessionId"].as_str().is_some_and(|id| ids.contains(id));
        let on: Vec<Value> = rows(&data["participants"], &mine, &["taskId", "sessionId"]);
        let night = json!({
            "shifts": rows(&data["night"]["shifts"], &|r| here(&r["workspaceId"]), SHIFT),
            "cards": rows(&data["night"]["cards"], &|r| here(&r["workspaceId"]), NIGHT_CARD),
            "routines": rows(&data["night"]["routines"], &|r| here(&r["workspaceId"]), ROUTINE),
        });
        Ok(json!({
            "computer": data["thisDevice"], "platform": data["thisPlatform"], "version": data["appVersion"],
            "spaces": spaces.as_array().into_iter().flatten().map(|s| only(s, &["localId", "spaceId", "name", "workspaceId"])).collect::<Vec<_>>(),
            "agents": agents, "on": on, "night": night,
            "memory": rows(&data["memory"], &|r| here(&r["workspaceId"]) && r["state"] == "open", SUGGESTION),
            "prompts": data["prompts"].as_array().into_iter().flatten().filter(|r| mine(r)).map(prompt_shown).collect::<Vec<_>>(),
            "tools": rows(&data["installedTools"], &|_| true, &["provider", "installed", "supportsManaged"]),
        }))
    }

    /// Ends an agent. As with End agent in the window, it does not come back at the next launch.
    pub(crate) fn remote_stop(&self, id: &str) -> Reply {
        let session = self.store.apply("session.get", json!({"sessionId": id}))?;
        if session["mode"] == "managed" {
            return self.dispatch("session.stop", json!({"sessionId": id, "runId": session["runId"]}));
        }
        if !is_in_app(&session) {
            return Err("This agent runs in its own window on that computer. End it there.".into());
        }
        self.terminals.close_key(&format!("session:{id}"));
        self.mark_running(id, false);
        self.board_changed();
        Ok(json!(true))
    }

    /// The live screen: waits a moment for a change when the caller has the current one (`at`).
    pub(crate) fn remote_look(&self, p: &Value) -> Reply {
        let key = key_of(p)?;
        let seen = p["at"].as_str().unwrap_or("");
        let started = Instant::now();
        loop {
            let now = self.terminals.look(&key).ok_or("This terminal is closed.")?;
            if now["at"] != seen {
                return Ok(now);
            }
            if started.elapsed() > LOOK_WAIT {
                return Ok(json!({"at": seen, "same": true}));
            }
            std::thread::sleep(LOOK_EVERY);
        }
    }

    /// Text or keys for an agent's terminal, a command's terminal, or a Codex run without a terminal.
    pub(crate) fn remote_type(&self, p: &Value) -> Reply {
        let data = p["data"].as_str().filter(|d| !d.is_empty()).ok_or("Nothing to type.")?;
        if data.chars().count() > TYPED_MAX {
            return Err(format!("Type at most {TYPED_MAX} characters at a time."));
        }
        if p["promptId"].is_null() {
            let session = self.store.apply("session.get", json!({"sessionId": field(p, "sessionId")?}))?;
            if session["mode"] == "managed" {
                return self.dispatch("session.send", json!({"sessionId": session["id"], "runId": session["runId"], "text": data.trim()}));
            }
        }
        self.terminals.send_keys(&key_of(p)?, data)?;
        Ok(json!(true))
    }

    /// `run.start` from another device. It sends the command and folder it showed; both have to be the stored ones.
    pub(crate) fn remote_run(&self, p: &Value) -> Reply {
        let id = field(p, "promptId")?;
        let rows = self.store.apply("prompt.pending", json!({}))?;
        let row = rows.as_array().into_iter().flatten().find(|r| r["id"] == id && r["source"] == "run").ok_or("This request is closed.")?;
        let run = &row["spec"]["run"];
        if run["command"].as_str() != Some(field(p, "command")?) || run["cwd"].as_str() != Some(field(p, "cwd")?) {
            return Err("This is not the command that was asked for. Nothing was run.".into());
        }
        self.dispatch("run.start", json!({"id": id, "cols": 100, "rows": 32}))
    }
}
