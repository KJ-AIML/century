//! Auto-resume on launch (KJ's real use, 2026-12-11). After Century quits (an update, a
//! restart) or crashes, the local agents that were running in its terminal or as managed Codex
//! runs come back by themselves once the window is up: the same provider, profile, MCP servers,
//! API-key environment and worktree, because they start through the same paths as Run in
//! Century and Restart run. One at a time, a little apart, and the window gets one notice
//! ("Restarted Cal, Codex-MI").
//!
//! What is remembered (store/agent_autostart.rs): an agent is "running" from the moment Century
//! starts it until the owner stops it (End agent, Stop run, delete). At a clean quit an agent
//! whose process had already ended is forgotten too. A crash keeps every flag.
//!
//! A terminal agent continues its own conversation when Century knows it (controller/conversations.rs);
//! else a new one starts with a summary from the board.
//!
//! No loops: a CLI that is missing stops at once with the reason; one that exits right after it
//! starts (not signed in, a bad flag) is tried at most `tries` times with a growing pause, then
//! left Offline with the reason and the Run in Century / Restart run button. Giving up clears the
//! flag, so the next launch does not try again either.
use super::{field, Controller, Start};
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Weak};
use std::time::Duration;

/// How the resume paces itself.
#[derive(Clone, Debug)]
pub struct Timing {
    /// Before the first start (the window comes up first).
    pub delay: Duration,
    /// Between two agents.
    pub gap: Duration,
    /// How long a started agent must stay up to count as started.
    pub settle: Duration,
    /// The first pause after a failed try; it doubles each time.
    pub backoff: Duration,
    pub tries: u32,
    /// Test harnesses only: provider executables must come from this folder.
    pub exe_root: Option<PathBuf>,
}

impl Timing {
    pub fn desktop() -> Self {
        Self {
            delay: Duration::from_millis(2500),
            gap: Duration::from_millis(1500),
            settle: Duration::from_secs(4),
            backoff: Duration::from_secs(3),
            tries: 3,
            exe_root: None,
        }
    }
}

/// One try at starting an agent.
#[derive(Debug, PartialEq)]
pub(super) enum Attempt {
    Up,
    /// It started and went away, or the start failed in a way a later try may not.
    Retry(String),
    /// Trying again cannot help (the CLI is missing, Century is closing).
    Stop(String),
}

/// The pause after failed try `n` (1-based): base, 2×base, 4×base … at most a minute.
pub(super) fn backoff(base: Duration, n: u32) -> Duration {
    base.saturating_mul(1u32 << n.saturating_sub(1).min(16)).min(Duration::from_secs(60))
}

/// Tries `attempt` up to `tries` times, pausing with `sleep` (false: stop now) in between.
/// `Ok(tries used)`, or the reason it gave up.
pub(super) fn with_backoff(
    tries: u32,
    base: Duration,
    mut attempt: impl FnMut(u32) -> Attempt,
    mut sleep: impl FnMut(Duration) -> bool,
) -> Result<u32, String> {
    let tries = tries.max(1);
    let mut last = String::new();
    for n in 1..=tries {
        match attempt(n) {
            Attempt::Up => return Ok(n),
            Attempt::Stop(reason) => return Err(reason),
            Attempt::Retry(reason) => {
                last = reason;
                if n < tries && !sleep(backoff(base, n)) {
                    return Err(last);
                }
            }
        }
    }
    Err(format!("{} Gave up after {tries} tries.", last.trim_end()))
}

fn name_of(row: &Value) -> String {
    row["name"].as_str().filter(|s| !s.trim().is_empty()).unwrap_or("Agent").to_owned()
}

impl Controller {
    /// Remember that Century started (true) or the owner stopped (false) this agent.
    pub(super) fn mark_running(&self, id: &str, running: bool) {
        if let Err(error) = self.store.apply("agent.autostart.mark", json!({"sessionId": id, "running": running})) {
            eprintln!("Remember agent start: {error}");
        }
        // Started or stopped by hand: nothing is kept off any more.
        let _ = self.store.apply("stopline.forget", json!({"sessionId": id}));
        let _ = self.store.apply("paused.free", json!({"sessionId": id}));
        let mut started = self.started.lock().unwrap_or_else(|e| e.into_inner());
        if running {
            started.insert(id.to_owned());
        } else {
            started.remove(id);
        }
    }

    /// At a clean quit: agents Century started whose process had already ended are not resumed.
    pub(super) fn remember_at_quit(&self) {
        let started: Vec<String> = self.started.lock().unwrap_or_else(|e| e.into_inner()).iter().cloned().collect();
        let resuming = self.resuming.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let ended: Vec<String> = started
            .into_iter()
            .filter(|id| !resuming.contains(id))
            .filter(|id| !self.terminals.is_live(&format!("session:{id}")) && !self.runtime.has_live(id))
            .collect();
        if !ended.is_empty() {
            let _ = self.store.apply("agent.autostart.ended", json!({"sessionIds": ended}));
        }
    }

    /// The report the window shows once: `{state, restarted:[{id,name}], failed:[{id,name,reason}]}`.
    pub(super) fn resume_report(&self) -> Value {
        self.resume.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    pub(super) fn report(&self, edit: impl FnOnce(&mut Value)) {
        let mut report = self.resume.lock().unwrap_or_else(|e| e.into_inner());
        edit(&mut report);
        drop(report);
        (self.changed)();
    }

    /// Starts the agents that were running when Century last quit, in the background: those of the
    /// project used last.
    pub fn resume_agents(self: &Arc<Self>, timing: Timing) {
        let pending = match self.store.apply("agent.autostart.pending", json!({})) {
            Ok(Value::Array(rows)) if !rows.is_empty() => rows,
            Ok(_) => return,
            Err(error) => {
                eprintln!("Read agents to restart: {error}");
                return;
            }
        };
        *self.resume.lock().unwrap_or_else(|e| e.into_inner()) =
            json!({"id": uuid::Uuid::new_v4().to_string(), "state": "starting", "restarted": [], "failed": [],
                "pending": pending.iter().map(name_of).collect::<Vec<_>>()});
        (self.changed)();
        let all = pending.len();
        let weak = Arc::downgrade(self);
        let spawned = std::thread::Builder::new().name("century-autostart".into()).spawn(move || {
            if !pause(&weak, timing.delay) {
                return;
            }
            // The project used last; the others wait until the owner wants them (store/paused.rs).
            let Some(rows) = weak.upgrade().and_then(|core| {
                let rows = core.store.apply("paused.launch", json!({})).map_err(|error| eprintln!("Choose agents to restart: {error}")).ok()?;
                let rows = rows.as_array()?.clone();
                core.report(|r| {
                    r["pending"] = rows.iter().map(name_of).collect();
                    r["waiting"] = json!(all.saturating_sub(rows.len()));
                });
                Some(rows)
            }) else { return };
            for (i, row) in rows.iter().enumerate() {
                if i > 0 && !pause(&weak, timing.gap) {
                    return;
                }
                let Some(core) = weak.upgrade() else { return };
                if core.closing.load(Ordering::Acquire) {
                    return;
                }
                core.resume_one(row, &timing, &weak);
            }
            if let Some(core) = weak.upgrade() {
                core.report(|r| r["state"] = json!("done"));
            }
        });
        if let Err(error) = spawned {
            eprintln!("Start the agent restart: {error}");
        }
    }

    /// Starts agents the stop line kept off, now that it no longer applies to them.
    pub(super) fn start_held(self: &Arc<Self>, ids: &[String]) {
        // Only what a launch would start: still meant to be running, not deleted, not swapped out.
        self.start_each(ids.to_vec(), |core, id| {
            let rows = core.store.apply("agent.autostart.pending", json!({})).ok()?;
            rows.as_array()?.iter().find(|r| r["id"] == id).cloned()
        }, |_, _| {});
    }

    /// Starts these agents one after another, in the background. `row` is asked just before each: the owner
    /// may have ended, deleted or swapped it while the one before was starting. `failed` hears of one that
    /// could not be started.
    pub(super) fn start_each(self: &Arc<Self>, ids: Vec<String>, row: fn(&Self, &str) -> Option<Value>, failed: fn(&Self, &str)) {
        if ids.is_empty() {
            return;
        }
        let weak = Arc::downgrade(self);
        let _ = std::thread::Builder::new().name("century-stopline".into()).spawn(move || {
            for (i, id) in ids.iter().enumerate() {
                if i > 0 && !pause(&weak, Timing::desktop().gap) {
                    return;
                }
                let Some(core) = weak.upgrade() else { return };
                if core.closing.load(Ordering::Acquire) {
                    return;
                }
                let Some(row) = row(&core, id) else { continue };
                if !core.resume_one(&row, &Timing::desktop(), &weak) {
                    failed(&core, id);
                }
            }
        });
    }

    /// False when it could not start it, or its Colab computer is not connected.
    fn resume_one(&self, row: &Value, timing: &Timing, weak: &Weak<Controller>) -> bool {
        let (Ok(id), Ok(provider)) = (field(row, "id"), field(row, "provider")) else { return false };
        let (id, provider) = (id.to_owned(), provider.to_owned());
        let name = name_of(row);
        let managed = row["mode"] == "managed";
        // An agent on a Colab computer starts when that computer is connected (controller/colab.rs).
        if self.colab_waits(&id) {
            self.report(|_| {});
            return false;
        }
        // Past the stop line it stays off and the owner is asked; it still counts as running, so it
        // starts after the reset (stop_line_tick) or at the next launch.
        if self.store.apply("stopline.check", json!({"sessionId": id, "what": "start"})).is_ok_and(|held| held == true) {
            self.report(|_| {});
            return true;
        }
        if !self.resuming.lock().unwrap_or_else(|e| e.into_inner()).insert(id.clone()) {
            return true; // Another thread is starting it right now.
        }
        let had = self.conversation(&id);
        // A conversation that cannot be opened again makes the CLI exit: then a new one.
        let resume = std::cell::Cell::new(true);
        let result = with_backoff(
            timing.tries,
            timing.backoff,
            |_| self.try_start(&id, &provider, managed, timing, &resume),
            |d| pause(weak, d),
        );
        self.resuming.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
        if result.is_err() {
            // Signed out, for example, or Century closing: the next start continues it.
            self.keep_conversation(&id, &had);
        }
        if self.closing.load(Ordering::Acquire) {
            return true;
        }
        let started = result.is_ok();
        match result {
            Ok(_) => {
                let _ = self.store.apply("agent.autostart.result", json!({"sessionId": id, "reason": ""}));
                self.report(|r| {
                    if let Some(list) = r["restarted"].as_array_mut() {
                        list.push(json!({"id": id, "name": name}));
                    }
                });
            }
            Err(why) => {
                let button = if managed { "Restart run" } else { "Run in Century" };
                let reason = format!("Not restarted when Century opened: {why} Check that {provider} is installed and signed in, then press {button}.");
                let _ = self.store.apply("agent.autostart.result", json!({"sessionId": id, "reason": reason, "gaveUp": true}));
                // On the session too, where Offline says why (a managed run's last system line).
                if let Ok(session) = self.store.apply("session.get", json!({"sessionId": id})) {
                    let run = session["runId"].clone();
                    let _ = self.store.apply("log.add", json!({"sessionId": id, "runId": run, "role": "system", "body": reason}));
                    if managed && self.runtime.has_live(&id) {
                        // Never leave a half-started run behind a "gave up".
                        let _ = self.runtime.stop(&id, run.as_str().unwrap_or_default());
                    }
                    if managed {
                        let _ = self.store.apply("session.status", json!({"sessionId": id, "runId": run, "status": "failed"}));
                    }
                }
                // Not running now: nothing to forget at quit.
                self.started.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
                self.report(|r| {
                    if let Some(list) = r["failed"].as_array_mut() {
                        list.push(json!({"id": id, "name": name, "reason": reason}));
                    }
                });
            }
        }
        started
    }

    fn try_start(&self, id: &str, provider: &str, managed: bool, timing: &Timing, resume: &std::cell::Cell<bool>) -> Attempt {
        if self.closing.load(Ordering::Acquire) {
            return Attempt::Stop("Century is closing.".into());
        }
        let exe_name = if managed { "Codex" } else { provider };
        let there = self.store.apply("session.get", json!({"sessionId": id})).is_ok_and(|s| super::colab::is_there(&s));
        let exe = match crate::store::local_usage::find_native_executable(exe_name) {
            Ok(exe) => exe,
            Err(_) if there => Default::default(),
            Err(error) => return Attempt::Stop(format!("{exe_name} was not found on this device. {error}")),
        };
        if let Some(root) = &timing.exe_root {
            if !there && !exe.starts_with(root) {
                return Attempt::Stop(format!("{exe_name} was not found on this device."));
            }
        }
        if managed {
            if self.runtime.has_live(id) {
                return Attempt::Up;
            }
            if let Err(error) = self.reopen_session(&json!({"sessionId": id})) {
                return Attempt::Retry(error);
            }
            std::thread::sleep(timing.settle);
            let run = self
                .store
                .apply("session.get", json!({"sessionId": id}))
                .ok()
                .and_then(|s| s["runId"].as_str().map(str::to_owned))
                .unwrap_or_default();
            if self.runtime.is_live(id, &run) {
                Attempt::Up
            } else {
                Attempt::Retry("Codex stopped right after it started.".into())
            }
        } else {
            let key = format!("session:{id}");
            if let Err(error) = self.open_in_app_as(id, None, Start::Again { resume: resume.get() }) {
                return Attempt::Retry(error);
            }
            std::thread::sleep(timing.settle);
            if self.terminals.is_live(&key) {
                return Attempt::Up;
            }
            resume.set(false);
            let tail = self.terminals.exit_tail(&key).map(|t| format!(" Last output: {t}")).unwrap_or_default();
            Attempt::Retry(format!("{provider} closed right after it started.{tail}"))
        }
    }
}

/// Sleeps unless Century is closing (or gone): false means stop.
fn pause(weak: &Weak<Controller>, total: Duration) -> bool {
    let step = Duration::from_millis(100);
    let mut left = total;
    loop {
        match weak.upgrade() {
            Some(core) if !core.closing.load(Ordering::Acquire) => {}
            _ => return false,
        }
        if left.is_zero() {
            return true;
        }
        let now = left.min(step);
        std::thread::sleep(now);
        left -= now;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_cli_that_exits_at_once_is_tried_three_times_with_growing_pauses_then_left_with_a_reason() {
        let mut pauses = Vec::new();
        let mut tries = 0;
        let out = with_backoff(
            3,
            Duration::from_secs(3),
            |_| {
                tries += 1;
                Attempt::Retry("Claude closed right after it started.".into())
            },
            |d| {
                pauses.push(d);
                true
            },
        );
        assert_eq!(tries, 3);
        assert_eq!(pauses, vec![Duration::from_secs(3), Duration::from_secs(6)], "no pause after the last try");
        assert_eq!(out.unwrap_err(), "Claude closed right after it started. Gave up after 3 tries.");
    }

    #[test]
    fn a_missing_cli_stops_at_once_and_a_second_try_that_works_counts() {
        let mut tries = 0;
        let out = with_backoff(3, Duration::ZERO, |_| { tries += 1; Attempt::Stop("Grok was not found on this device.".into()) }, |_| true);
        assert_eq!((tries, out.unwrap_err().as_str()), (1, "Grok was not found on this device."));
        let out = with_backoff(3, Duration::ZERO, |n| if n == 2 { Attempt::Up } else { Attempt::Retry("x".into()) }, |_| true);
        assert_eq!(out, Ok(2));
        // Century closing during a pause ends the loop with the last reason.
        let out = with_backoff(3, Duration::from_secs(1), |_| Attempt::Retry("gone".into()), |_| false);
        assert_eq!(out.unwrap_err(), "gone");
    }

    #[test]
    fn the_pause_doubles_and_is_capped() {
        let base = Duration::from_secs(3);
        assert_eq!(backoff(base, 1), Duration::from_secs(3));
        assert_eq!(backoff(base, 2), Duration::from_secs(6));
        assert_eq!(backoff(base, 3), Duration::from_secs(12));
        assert_eq!(backoff(base, 40), Duration::from_secs(60));
    }
}
