//! The request watcher (docs/team/2026-12-11-loki-terminal-prompts.md): a light background
//! loop, about once a second, that
//!
//! 1. reads each running agent terminal's screen and opens a request when it stalls on a choice
//!    menu (terminal/menu.rs), or a "the terminal is waiting" request with its last lines and a
//!    text box when the old attention check fires but the menu cannot be read; it closes the
//!    request when the menu leaves the screen (answered in the terminal);
//! 2. types answers chosen anywhere (this device, Needs you, a notification, another device)
//!    into the terminal, or sends them to managed Codex;
//! 3. closes Claude hook requests whose hook stopped (answered in the terminal);
//! 4. tells the window when requests appear or change (the Claude hook runs in its own process);
//! 5. wakes an idle in-app terminal agent with unread posts and records which terminals are
//!    quiet (oncall_wake.rs).
use super::oncall_wake::{self, Wake};
use super::{field, Changed};
use crate::runtime::Runtime;
use crate::store::Store;
use crate::terminal::{menu, ScreenView, Terminals};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

/// Output still this long before a menu on screen counts as waiting for an answer.
const SETTLED: Duration = Duration::from_millis(1500);
const TICK: Duration = Duration::from_millis(700);
/// A request whose menu is missing this many ticks in a row was answered in the terminal.
const GONE_AFTER: u8 = 2;

pub(super) struct PromptDesk {
    store: Store,
    terminals: Arc<Terminals>,
    runtime: Arc<Runtime>,
    changed: Changed,
    deliver: Mutex<()>,
    misses: Mutex<HashMap<String, u8>>,
    seen: Mutex<String>,
    wake: Mutex<Wake>,
    /// The quiet terminals last written to the store (`session.idle`), and ticks since the
    /// last on-call check.
    quiet: Mutex<(Vec<String>, u8)>,
    stop: AtomicBool,
    thread: Mutex<Option<JoinHandle<()>>>,
}

impl PromptDesk {
    pub(super) fn start(store: Store, terminals: Arc<Terminals>, runtime: Arc<Runtime>, changed: Changed) -> Arc<Self> {
        let desk = Arc::new(Self {
            store,
            terminals,
            runtime,
            changed,
            deliver: Mutex::new(()),
            misses: Mutex::default(),
            seen: Mutex::default(),
            wake: Mutex::default(),
            quiet: Mutex::default(),
            stop: AtomicBool::new(false),
            thread: Mutex::new(None),
        });
        let weak = Arc::downgrade(&desk);
        let handle = thread::Builder::new()
            .name("century-prompts".into())
            .spawn(move || loop {
                thread::sleep(TICK);
                let Some(desk) = weak.upgrade() else { break };
                if desk.stop.load(Ordering::Acquire) {
                    break;
                }
                desk.tick();
            })
            .ok();
        *desk.thread.lock().unwrap() = handle;
        desk
    }

    pub(super) fn stop(&self) {
        self.stop.store(true, Ordering::Release);
        if let Some(handle) = self.thread.lock().unwrap().take() {
            if handle.thread().id() != thread::current().id() {
                let _ = handle.join();
            }
        }
    }

    fn tick(&self) {
        let mut touched = false;
        if let Ok(Value::Array(ids)) = self.store.apply("prompt.stale", json!({})) {
            touched |= !ids.is_empty();
        }
        let pending = self.store.apply("prompt.pending", json!({})).unwrap_or(json!([]));
        let pending = pending.as_array().cloned().unwrap_or_default();
        let views = self.terminals.screens();
        for view in &views {
            touched |= self.watch(view, &pending).unwrap_or(false);
        }
        touched |= self.oncall(&views, &pending);
        touched |= self.expire_closed_terminals(&pending);
        touched |= self.deliver_all();
        // Requests the Claude hook opened (another process) and outcomes from other devices.
        let signature = self
            .store
            .apply("prompt.pending", json!({}))
            .map(|rows| rows.as_array().into_iter().flatten().filter_map(|r| r["id"].as_str().map(str::to_owned)).collect::<Vec<_>>().join(","))
            .unwrap_or_default();
        let mut seen = self.seen.lock().unwrap();
        if *seen != signature {
            *seen = signature;
            touched = true;
        }
        drop(seen);
        if touched {
            (self.changed)();
        }
    }

    /// One agent terminal: open, keep or close its screen request. Returns whether anything changed.
    fn watch(&self, view: &ScreenView, pending: &[Value]) -> Result<bool, String> {
        let Some(session_id) = view.key.strip_prefix("session:") else { return Ok(false) };
        let mine: Vec<&Value> = pending.iter().filter(|p| p["sessionId"] == session_id).collect();
        // Claude Code's own hook owns its prompts: no second request from the screen.
        if mine.iter().any(|p| p["source"] == "claude") {
            return Ok(false);
        }
        let open = mine.iter().find(|p| p["source"] == "pty").copied();
        let settled = view.idle.is_some_and(|d| d >= SETTLED);
        let menu = menu::parse(&view.lines);
        let fingerprint = menu.as_ref().map(|m| m.fingerprint());
        // The old attention check, only while its line is still on screen.
        let fallback = (menu.is_none() && settled)
            .then(|| view.hint.clone())
            .flatten()
            .filter(|hint| {
                let probe: String = hint.trim_end_matches('…').chars().take(24).collect();
                let probe = probe.split_whitespace().collect::<Vec<_>>().join(" ");
                view.lines.iter().any(|l| l.split_whitespace().collect::<Vec<_>>().join(" ").contains(&probe))
            });
        let wanted = match (&fingerprint, &fallback) {
            (Some(fp), _) => Some(fp.clone()),
            (None, Some(hint)) => Some(format!("text:{hint}")),
            _ => None,
        };
        if let Some(open) = open {
            let same = wanted.as_deref() == open["ref"].as_str();
            if same {
                self.misses.lock().unwrap().remove(session_id);
                return Ok(false);
            }
            let mut misses = self.misses.lock().unwrap();
            let count = misses.entry(session_id.to_owned()).or_default();
            *count += 1;
            if *count < GONE_AFTER {
                return Ok(false);
            }
            misses.remove(session_id);
            drop(misses);
            let status = if wanted.is_some() { "changed" } else { "terminal" };
            self.store.apply("prompt.close", json!({"id": open["id"], "status": status}))?;
            if wanted.is_none() || !settled {
                return Ok(true);
            }
        }
        if !settled {
            return Ok(open.is_some());
        }
        let session = self.store.apply("session.get", json!({"sessionId": session_id}))?;
        let provider = session["provider"].as_str().unwrap_or("The agent");
        let (spec, reference) = match (menu, fallback) {
            (Some(m), _) => (menu_spec(&m, provider), m.fingerprint()),
            (None, Some(hint)) => (text_spec(&hint, &view.lines), format!("text:{hint}")),
            _ => return Ok(open.is_some()),
        };
        // A Claude request answered a moment ago: its dialog may still be on screen.
        if session["provider"] == "Claude" && self.recent_claude(session_id) {
            return Ok(false);
        }
        self.store.apply(
            "prompt.open",
            json!({"sessionId": session_id, "runId": field(&session, "runId")?, "source": "pty", "ref": reference, "spec": spec}),
        )?;
        Ok(true)
    }

    /// Every third tick: record the quiet terminals (status) and wake idle agents with unread
    /// posts (oncall_wake.rs). Returns whether the quiet set changed.
    fn oncall(&self, views: &[ScreenView], pending: &[Value]) -> bool {
        let mut quiet = self.quiet.lock().unwrap();
        quiet.1 = (quiet.1 + 1) % 3;
        if quiet.1 != 0 {
            return false;
        }
        let mut ids: Vec<String> = views
            .iter()
            .filter(|v| v.idle.is_some_and(|d| d >= oncall_wake::QUIET))
            .filter_map(|v| v.key.strip_prefix("session:").map(str::to_owned))
            .collect();
        ids.sort();
        let changed = ids != quiet.0 && self.store.apply("session.idle", json!({"sessionIds": ids})).is_ok();
        if changed {
            quiet.0 = ids;
        }
        drop(quiet);
        let Ok(oncall) = self.store.apply("session.oncall", json!({})) else { return changed };
        // A wait whose `century-board` process is gone (interrupted in the CLI) has ended.
        let mut ended = Vec::new();
        for wait in oncall["waits"].as_array().into_iter().flatten() {
            let (Some(session), Some(pid)) = (wait["sessionId"].as_str(), wait["pid"].as_u64()) else { continue };
            if !oncall_wake::process_alive(pid as u32)
                && self.store.apply("session.listen-end", json!({"sessionId": session})).is_ok()
            {
                ended.push(session.to_owned());
            }
        }
        let mut changed = changed || !ended.is_empty();
        let now_ms = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
        let now = std::time::Instant::now();
        for row in oncall["pending"].as_array().into_iter().flatten() {
            let Some(session) = row["sessionId"].as_str() else { continue };
            let key = format!("session:{session}");
            let Some(view) = views.iter().find(|v| v.key == key) else { continue };
            let screen = oncall_wake::Screen {
                quiet: view.idle,
                attention: view.hint.is_some()
                    || menu::parse(&view.lines).is_some()
                    || pending.iter().any(|p| p["sessionId"] == session),
            };
            let p = oncall_wake::Pending {
                session: session.to_owned(),
                seq: row["seq"].as_i64().unwrap_or(0),
                since: row["since"].as_i64().unwrap_or(now_ms),
                listening: row["listening"] == true && !ended.iter().any(|e| e == session),
            };
            // Past the stop line, another agent's post waits for the owner's word (store/stop_line.rs).
            if row["byPerson"] != 1
                && self.wake.lock().unwrap().due(&p, &screen, now_ms, now)
                && self.store.apply("stopline.check", json!({"sessionId": session, "what": "wake"})).is_ok_and(|held| held == true)
            {
                changed = true;
                continue;
            }
            if !self.wake.lock().unwrap().decide(&p, &screen, now_ms, now) {
                continue;
            }
            eprintln!("On-call wake: {session} has unread posts up to #{} and sits idle; nudging its terminal.", p.seq);
            let terminals = self.terminals.clone();
            let before = view.lines.clone();
            thread::spawn(move || {
                let typed = terminals.send_keys(&key, oncall_wake::NUDGE).and_then(|()| {
                    thread::sleep(oncall_wake::ENTER_AFTER);
                    let typed = std::time::Instant::now();
                    while !terminals.screens().iter().any(|v| v.key == key && oncall_wake::line_shown(&before, &v.lines)) {
                        if typed.elapsed() >= oncall_wake::SHOWN_WITHIN {
                            return Err("its input box did not take the line, so Enter was not pressed.".into());
                        }
                        thread::sleep(std::time::Duration::from_millis(100));
                    }
                    terminals.send_keys(&key, "\r")
                });
                if let Err(why) = typed {
                    eprintln!("On-call wake {key}: {why}");
                }
            });
        }
        changed
    }

    fn recent_claude(&self, session: &str) -> bool {
        self.store
            .apply("prompt.recent", json!({"sessionId": session}))
            .ok()
            .is_some_and(|v| v == true)
    }

    /// Screen requests of terminals that are no longer running.
    fn expire_closed_terminals(&self, pending: &[Value]) -> bool {
        let live: Vec<String> = self.terminals.screens().into_iter().map(|v| v.key).collect();
        let mut touched = false;
        for p in pending.iter().filter(|p| p["source"] == "pty") {
            let key = format!("session:{}", p["sessionId"].as_str().unwrap_or(""));
            if !live.contains(&key) && self.store.apply("prompt.close", json!({"id": p["id"], "status": "expired"})).is_ok() {
                touched = true;
            }
        }
        touched
    }

    /// Answers waiting to be typed into a terminal or sent to Codex.
    pub(super) fn deliver_all(&self) -> bool {
        let _guard = self.deliver.lock().unwrap();
        let rows = self.store.apply("prompt.deliveries", json!({})).unwrap_or(json!([]));
        let mut touched = false;
        for row in rows.as_array().into_iter().flatten() {
            let delivered = match row["source"].as_str() {
                Some("pty") => self.type_answer(row),
                Some("codex") => self.send_codex(row),
                _ => Ok(()),
            };
            let id = row["id"].clone();
            match delivered {
                Ok(()) => {
                    let _ = self.store.apply("prompt.delivered", json!({"id": id}));
                }
                Err(why) => {
                    eprintln!("Request {id}: {why}");
                    let _ = self.store.apply("prompt.undelivered", json!({"id": id}));
                }
            }
            touched = true;
        }
        touched
    }

    fn type_answer(&self, row: &Value) -> Result<(), String> {
        let key = format!("session:{}", field(row, "sessionId")?);
        let answer = &row["answer"];
        if row["spec"]["kind"] == "text" {
            let text: String = answer["text"].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).collect();
            return self.terminals.send_keys(&key, &format!("{text}\r"));
        }
        let view = self.terminals.screens().into_iter().find(|v| v.key == key).ok_or("The agent's terminal is closed.")?;
        let menu = menu::parse(&view.lines).filter(|m| Some(m.fingerprint().as_str()) == row["ref"].as_str()).ok_or("The question is no longer on screen.")?;
        let index: usize = answer["choice"].as_str().and_then(|c| c.parse().ok()).ok_or("No option chosen.")?;
        let keys = menu.keys(index).ok_or("That option is not on screen.")?;
        self.terminals.send_keys(&key, &keys)?;
        self.misses.lock().unwrap().remove(field(row, "sessionId")?);
        Ok(())
    }

    fn send_codex(&self, row: &Value) -> Result<(), String> {
        let allow = row["answer"]["choice"] == "allow";
        let request = self.store.apply("request.get", json!({"id": row["ref"]}))?;
        super::answer_codex(&self.store, &self.runtime, &self.changed, &json!({"id": request["id"], "runId": request["runId"], "allow": allow}))?;
        Ok(())
    }
}

impl Drop for PromptDesk {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
    }
}

/// A screen menu as a request: one option per menu line (ids are their positions). A first-run
/// trust prompt says so (`trust`, `cli`, the trusting option marked) so the window shows
/// "Codex asks to trust this folder" with a Trust this folder button; the owner's click types
/// the keys like any other answer.
fn menu_spec(m: &menu::Menu, provider: &str) -> Value {
    if let Some((trust, at)) = m.trust() {
        let options: Vec<Value> = m
            .options
            .iter()
            .enumerate()
            .map(|(i, o)| {
                let mut v = json!({"id": i.to_string(), "label": crate::prompts::redact(&o.label)});
                if i == at {
                    v["trust"] = json!(true);
                }
                v
            })
            .collect();
        let title = match trust {
            menu::Trust::Folder => format!("{provider} asks to trust this folder"),
            menu::Trust::Hooks => format!("{provider} asks to trust its hooks"),
        };
        let mut about = vec![m.question.clone()];
        about.extend(m.detail.iter().cloned());
        return json!({"kind": "choice", "title": title, "detail": crate::prompts::redact(&about.join("\n")),
            "options": options, "text": false, "trust": trust.as_str(), "cli": provider});
    }
    let options: Vec<Value> = m
        .options
        .iter()
        .enumerate()
        .map(|(i, o)| {
            let mut v = json!({"id": i.to_string(), "label": crate::prompts::redact(&o.label)});
            if !o.description.is_empty() {
                v["description"] = json!(o.description);
            }
            v
        })
        .collect();
    json!({"kind": "choice", "title": m.question, "detail": crate::prompts::redact(&m.detail.join("\n")), "options": options, "text": false})
}

/// A prompt the menu reader cannot read: the last screen lines and a text box.
fn text_spec(hint: &str, lines: &[String]) -> Value {
    let shown: Vec<&str> = lines.iter().map(|l| l.trim_end()).filter(|l| !l.trim().is_empty()).collect();
    let tail = shown[shown.len().saturating_sub(12)..].join("\n");
    json!({"kind": "text", "title": hint, "detail": crate::prompts::redact(&tail), "options": [], "text": true})
}
