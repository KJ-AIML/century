//! Context care on the desktop (crate::context_care, store/context_care.rs). Claude Code and
//! Codex compact their own context; Century never drives a compaction. This light loop only
//!
//! - shows the meter: Claude Code's statusLine reading arrives through `century-board
//!   status-line`, a managed Codex run's through its token usage (store/insights.rs), and other
//!   CLIs' through their footer when it shows one (read here);
//! - notices an agent that stopped because its context is full (its last lines say so, still
//!   running at its prompt or exited) and marks it "full": a Needs you item and the chip
//!   "Stopped · context full" with [Restart with summary];
//! - clears "full" once the agent is back in its `century-board wait` by itself.
//!
//! Restart with summary (the owner's click only) keeps the Century session (id, name, profile,
//! cards, channels, ownership) and its read cursor: the fresh session's kickoff reads the
//! summary (`century-board handoff`) and its inbox, where every row it had not handled is still
//! waiting.
use super::{field, Controller, Reply};
use crate::context_care as care;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// How the loop paces itself.
#[derive(Clone, Debug)]
pub struct CareTiming {
    pub tick: Duration,
    /// A screen this still counts as settled for "context full".
    pub settled: Duration,
}

impl CareTiming {
    pub fn desktop() -> Self {
        Self { tick: Duration::from_secs(2), settled: Duration::from_secs(3) }
    }
}

#[derive(Default)]
pub(super) struct Desk {
    /// Ended terminals already checked (key -> output size).
    ended: Mutex<HashMap<String, u64>>,
    /// Last footer reading per session (only changes are recorded).
    screen: Mutex<HashMap<String, i64>>,
    /// Agents whose pause ended, and when (controller/paused.rs).
    pub(super) released: Mutex<HashMap<String, Instant>>,
}

fn int(v: &Value) -> i64 {
    v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)).unwrap_or(0)
}

impl Controller {
    /// Starts the context care loop in the background (the desktop and the E2E host).
    pub fn start_context_care(self: &Arc<Self>, timing: CareTiming) {
        let weak = Arc::downgrade(self);
        let spawned = std::thread::Builder::new().name("century-context".into()).spawn(move || loop {
            std::thread::sleep(timing.tick);
            let Some(core) = weak.upgrade() else { break };
            if core.closing.load(Ordering::Acquire) {
                core.night_rest();
                break;
            }
            core.care_tick(&timing);
            core.stop_line_tick();
            core.paused_tick();
            core.night_tick();
        });
        if let Err(error) = spawned {
            eprintln!("Start context care: {error}");
        }
    }

    fn care_state(&self, id: &str, state: &str, reason: &str) {
        if let Err(error) = self.store.apply("context.state", json!({"sessionId": id, "state": state, "reason": reason})) {
            eprintln!("Context state: {error}");
        }
    }

    fn care_note(&self, id: &str, body: String) {
        if let Ok(session) = self.store.apply("session.get", json!({"sessionId": id})) {
            let _ = self.store.apply("log.add", json!({"sessionId": id, "runId": session["runId"], "role": "system", "body": body}));
        }
    }

    fn mark_full(&self, id: &str, why: &str) {
        self.care_state(id, "full", why);
        self.care_note(id, format!("Stopped because its context is full ({why}). Restart with summary starts a fresh session that keeps its name, cards and channels."));
    }

    /// False when the line is from before.
    fn mark_limit(&self, id: &str, why: &str) -> bool {
        if self.just_released(id) {
            return false;
        }
        if self.store.apply("paused.out", json!({"sessionId": id, "why": why})).is_ok_and(|done| done == "old") {
            // Looked at again in a while.
            self.care.released.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_owned(), Instant::now());
            return false;
        }
        self.care_state(id, "limit", why);
        self.care_note(id, format!("Stopped because its plan limit is used up: {why}"));
        true
    }

    fn care_tick(&self, timing: &CareTiming) {
        let facts = match self.store.apply("context.facts", json!({})) {
            Ok(Value::Array(rows)) => rows,
            _ => return,
        };
        let screens: HashMap<String, crate::terminal::ScreenView> =
            self.terminals.screens().into_iter().map(|v| (v.key.clone(), v)).collect();
        let mut touched = false;
        for f in &facts {
            let Ok(id) = field(f, "id") else { continue };
            touched |= self.care_one(f, id, screens.get(&format!("session:{id}")), timing);
        }
        // A terminal that ended: did it say its context was full?
        for (key, size, tail) in self.terminals.ended() {
            let Some(id) = key.strip_prefix("session:") else { continue };
            let mut seen = self.care.ended.lock().unwrap_or_else(|e| e.into_inner());
            if seen.get(&key) == Some(&size) {
                continue;
            }
            seen.insert(key.clone(), size);
            drop(seen);
            let clear = facts.iter().any(|f| f["id"] == id && f["state"] == "");
            if !clear {
                continue;
            }
            if let Some(why) = care::context_full(&tail) {
                self.mark_full(id, why);
                touched = true;
            } else if let Some(why) = care::limit_reached(&tail) {
                touched |= self.mark_limit(id, &why);
            }
        }
        if touched {
            (self.changed)();
        }
    }

    /// One agent. Returns whether anything the window shows changed.
    fn care_one(&self, f: &Value, id: &str, view: Option<&crate::terminal::ScreenView>, timing: &CareTiming) -> bool {
        let managed = f["mode"] == "managed";
        let state = f["state"].as_str().unwrap_or("");
        let listening = f["listening"] == true;
        // Best-effort meter from a footer (CLIs without a usage channel; Claude has its statusLine).
        if let (Some(v), false, false) = (view, managed, f["provider"] == "Claude") {
            if let Some(pct) = care::from_screen(&v.lines) {
                let mut last = self.care.screen.lock().unwrap_or_else(|e| e.into_inner());
                if last.get(id) != Some(&(pct.round() as i64)) {
                    last.insert(id.to_owned(), pct.round() as i64);
                    drop(last);
                    let _ = self.store.apply("context.report", json!({"sessionId": id, "pct": pct, "source": "screen"}));
                    return true;
                }
            }
        }
        // Recovered by itself (its CLI compacted, or its plan has room again, and it is back in its wait).
        if matches!(state, "full" | "limit") && listening && int(&f["listeningSince"]) > int(&f["stateAt"]) {
            self.care_state(id, "", "");
            return true;
        }
        // Stopped because the context is full, still running at its prompt.
        let settled = view.is_some_and(|v| v.idle.is_some_and(|d| d >= timing.settled));
        if state.is_empty() && !listening && settled && !managed {
            if let Some(v) = view {
                let tail = last_lines(&v.lines);
                if let Some(why) = care::context_full(&tail.join("\n")) {
                    self.mark_full(id, why);
                    return true;
                }
                if let Some(why) = care::limit_reached(&tail.join("\n")) {
                    return self.mark_limit(id, &why);
                }
            }
        }
        // It went on after its limit reset: the line has left the end of its screen.
        if state == "limit" {
            if let Some(v) = view.filter(|v| v.idle.is_none_or(|d| d < timing.settled)) {
                let tail = last_lines(&v.lines);
                if !tail.is_empty() && care::limit_reached(&tail.join("\n")).is_none() {
                    self.care_state(id, "", "");
                    return true;
                }
            }
        }
        false
    }

    /// `session.context.restart {sessionId}`: [Restart with summary], the owner's click.
    pub(super) fn context_restart(&self, id: &str) -> Reply {
        self.store.require_local_agent(id)?;
        let out = self.restart_with_summary(id)?;
        (self.changed)();
        Ok(out)
    }

    /// A fresh session of the same agent with a summary of the previous one, written by Century
    /// from the board. Same Century session (id, name, profile, cards, channels, ownership) and
    /// the same read cursor.
    fn restart_with_summary(&self, id: &str) -> Reply {
        let session = self.store.apply("session.get", json!({"sessionId": id}))?;
        let managed = session["mode"] == "managed";
        if !managed && !super::is_in_app(&session) {
            return Err("Century restarts agents it runs: its terminal agents and managed Codex runs.".into());
        }
        let body = self.store.apply("context.summary", json!({"sessionId": id}))?["body"].as_str().unwrap_or("").to_owned();
        self.store.apply("context.handoff.set", json!({"sessionId": id, "body": body}))?;
        self.care_state(id, "restarting", "summary");
        let name = session["name"].as_str().unwrap_or("the agent").to_owned();
        self.care_note(id, format!("Restarting {name} in a fresh session with a summary of the previous one. Same name, cards and channels; nothing addressed to it is lost."));
        let started = if managed {
            self.reopen_session(&json!({"sessionId": id})).map(|_| self.give_codex_summary(id, &body))
        } else {
            self.terminals.close_key(&format!("session:{id}"));
            self.open_in_app_as(id, None, super::Start::New).map(|_| ())
        };
        match started {
            Ok(()) => {
                self.care_state(id, "restarted", "");
                Ok(json!({"sessionId": id, "restarted": true}))
            }
            Err(error) => {
                self.care_state(id, "full", "restart failed");
                Err(error)
            }
        }
    }

    /// Managed Codex: the summary is the fresh run's first turn, once its thread is open.
    fn give_codex_summary(&self, id: &str, body: &str) {
        let (store, runtime, id) = (self.store.clone(), self.runtime.clone(), id.to_owned());
        let text = format!(
            "Century restarted you in a fresh session because your context was full: you are the same agent with the same name, cards and channels. The summary of your previous session:\n\n{body}\n\nStay on call: Century gives you each new board message as a turn."
        );
        let spawned = std::thread::Builder::new().name("century-handoff".into()).spawn(move || {
            let until = Instant::now() + Duration::from_secs(90);
            while Instant::now() < until {
                let run = store
                    .apply("session.get", json!({"sessionId": id}))
                    .ok()
                    .and_then(|s| s["runId"].as_str().map(str::to_owned))
                    .unwrap_or_default();
                match runtime.submit_with_context(&id, &run, &text, None, None) {
                    Ok(()) => {
                        let _ = store.apply("context.handoff.read", json!({"sessionId": id}));
                        return;
                    }
                    Err(crate::runtime::SubmitError::Uncertain(_)) => return,
                    Err(crate::runtime::SubmitError::Rejected(_)) => std::thread::sleep(Duration::from_millis(800)),
                }
            }
        });
        if let Err(error) = spawned {
            eprintln!("Give the summary: {error}");
        }
    }
}

/// The last lines with text on them, oldest first.
fn last_lines(lines: &[String]) -> Vec<&str> {
    let mut tail: Vec<&str> = lines.iter().rev().filter(|l| !l.trim().is_empty()).take(8).map(String::as_str).collect();
    tail.reverse();
    tail
}
