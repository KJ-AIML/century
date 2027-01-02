//! Agents that wait for the owner (store/paused.rs): the part that types and starts.
use super::{oncall_wake, pick, Controller, Reply};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Typed for an agent the limit stopped in the middle of its work. Fixed text, like the wake line.
const GO_ON: &str = "Century: your plan has quota again and the owner started you. Go on with the work the limit stopped. Then run century-board inbox, handle the rows not marked handled, and go back on call with century-board wait --after SEQ --timeout 600.";
/// The limit line of before is still on the screen for a moment after an agent was started.
pub(super) const OLD_LINE: Duration = Duration::from_secs(120);

impl Controller {
    /// `desktop.pausedStart {account?, workspaceId?, sessionId?}`, `desktop.pausedSeen {account}` and
    /// `desktop.projectHere {workspaceId}`, from the owner's window.
    pub fn paused_op(self: &Arc<Self>, op: &str, p: &Value) -> Reply {
        let done = match op {
            "desktop.pausedStart" => {
                let done = self.store.apply("paused.start", pick(p, &["account", "workspaceId", "sessionId"]))?;
                self.go_on(&done["freed"]);
                done
            }
            "desktop.pausedSeen" => self.store.apply("paused.seen", pick(p, &["account"]))?,
            _ => return self.store.apply("paused.here", pick(p, &["workspaceId"])),
        };
        (self.changed)();
        Ok(done)
    }

    /// Part of the context care loop.
    pub(super) fn paused_tick(self: &Arc<Self>) {
        match self.store.apply("paused.tick", json!({})) {
            Ok(done) => {
                self.go_on(&done["freed"]);
                if done["changed"] == true {
                    (self.changed)();
                }
            }
            Err(error) => eprintln!("Paused agents: {error}"),
        }
    }

    /// Agents whose pause ended: one that is off starts, one the limit cut off goes on. An idle one is
    /// woken for its posts as always (oncall_wake.rs).
    fn go_on(self: &Arc<Self>, freed: &Value) {
        let mut off = Vec::new();
        for row in freed.as_array().into_iter().flatten() {
            let Some(id) = row["id"].as_str() else { continue };
            self.care.released.lock().unwrap_or_else(|e| e.into_inner()).insert(id.to_owned(), Instant::now());
            let key = format!("session:{id}");
            if self.runtime.has_live(id) {
                if row["cut"] == true {
                    let run = self.store.apply("session.get", json!({"sessionId": id})).ok().and_then(|s| s["runId"].as_str().map(str::to_owned)).unwrap_or_default();
                    let _ = self.runtime.submit_with_context(id, &run, "Your plan has quota again and the owner started you. Go on with the work the limit stopped.", None, None);
                }
            } else if !self.terminals.is_live(&key) {
                off.push(id.to_owned());
            } else if row["cut"] == true {
                let before = self.terminals.screens().into_iter().find(|v| v.key == key).map(|v| v.lines).unwrap_or_default();
                let terminals = self.terminals.clone();
                std::thread::spawn(move || {
                    if let Err(why) = oncall_wake::type_line(&terminals, &key, &before, GO_ON) {
                        eprintln!("Go on {key}: {why}");
                    }
                });
            }
        }
        self.start_held(&off);
    }

    /// Whether this agent was started a moment ago.
    pub(super) fn just_released(&self, id: &str) -> bool {
        self.care.released.lock().unwrap_or_else(|e| e.into_inner()).get(id).is_some_and(|at| at.elapsed() < OLD_LINE)
    }
}
