//! The night shift and routines on the desktop (store/night.rs): the clock. Every quarter of a minute
//! it hands out what is due and starts the agents that are off, and it keeps the computer awake while a
//! shift runs (a closed lid or the power button still wins).
use super::{pick, stop_line, worktree, Controller, Reply};
use serde_json::{json, Value};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const EVERY: Duration = Duration::from_secs(15);

#[derive(Default)]
pub(super) struct Desk {
    ticked: Mutex<Option<Instant>>,
    awake: Mutex<Awake>,
}

/// Keeps the computer from sleeping by itself. The screen may turn off.
#[derive(Default)]
struct Awake {
    #[cfg(target_os = "macos")]
    helper: Option<std::process::Child>,
    #[cfg(windows)]
    on: bool,
}

impl Awake {
    /// Called from the one loop thread: Windows ties the request to the thread that made it.
    fn set(&mut self, on: bool) {
        #[cfg(target_os = "macos")]
        {
            if !on {
                if let Some(mut helper) = self.helper.take() {
                    let _ = helper.kill();
                    let _ = helper.wait();
                }
            } else if self.helper.as_mut().is_none_or(|h| h.try_wait().map_or(true, |done| done.is_some())) {
                // `-w`: it ends with Century, whatever happens to this process.
                self.helper = std::process::Command::new("/usr/bin/caffeinate").args(["-i", "-w", &std::process::id().to_string()]).spawn().ok();
            }
        }
        #[cfg(windows)]
        if self.on != on {
            use windows_sys::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED};
            unsafe { SetThreadExecutionState(if on { ES_CONTINUOUS | ES_SYSTEM_REQUIRED } else { ES_CONTINUOUS }) };
            self.on = on;
        }
        #[cfg(not(any(target_os = "macos", windows)))]
        let _ = on;
    }
}

/// `desktop.*` names the window uses, the store op behind each and the fields it may send.
const OPS: [(&str, &str, &[&str]); 7] = [
    ("desktop.nightShift", "night.shift", &["workspaceId", "keep", "usd", "startMin", "endMin", "nightly"]),
    ("desktop.nightCard", "night.card", &["workspaceId", "taskId", "sessionId", "picked"]),
    ("desktop.nightGo", "night.go", &["workspaceId", "action"]),
    ("desktop.routineSave", "routine.save", &["id", "workspaceId", "sessionId", "title", "body", "days", "atMin", "onlyNew"]),
    ("desktop.routineEnable", "routine.enable", &["id", "enabled"]),
    ("desktop.routineDelete", "routine.delete", &["id"]),
    ("desktop.routineRun", "routine.run", &["id"]),
];

impl Controller {
    pub fn night_op(self: &Arc<Self>, op: &str, p: &Value) -> Reply {
        let (_, inner, keys) = OPS.iter().find(|(name, ..)| *name == op).ok_or("Unknown night shift action.")?;
        let done = self.store.apply(inner, pick(p, keys))?;
        self.start_for_work(&done["start"]);
        // The next loop turn acts on it.
        *self.night.ticked.lock().unwrap_or_else(|e| e.into_inner()) = None;
        (self.changed)();
        Ok(done)
    }

    /// Part of the context care loop.
    pub(super) fn night_tick(self: &Arc<Self>) {
        if !stop_line::due(&self.night.ticked, EVERY) {
            return;
        }
        let folders = self.store.apply("night.folders", json!({})).unwrap_or_default();
        let commits: serde_json::Map<String, Value> = folders.as_object().into_iter().flatten()
            .filter_map(|(ws, path)| Some((ws.clone(), json!(newest_commit(Path::new(path.as_str()?))?))))
            .collect();
        match self.store.apply("night.tick", json!({"commits": commits})) {
            Ok(done) => {
                self.night.awake.lock().unwrap_or_else(|e| e.into_inner()).set(done["awake"] == true);
                if self.start_for_work(&done["start"]) {
                    (self.changed)();
                }
            }
            Err(error) => eprintln!("Night shift: {error}"),
        }
    }

    /// Agents that just got work in their inbox and are off are started; the others are woken as always.
    fn start_for_work(self: &Arc<Self>, ids: &Value) -> bool {
        let ids: Vec<&str> = ids.as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        self.start_each(ids.iter().map(|id| (*id).to_owned()).collect(), |core, id| {
            let live = core.terminals.is_live(&format!("session:{id}")) || core.runtime.has_live(id);
            (!live).then(|| core.store.apply("session.get", json!({"sessionId": id})).ok()).flatten()
        });
        !ids.is_empty()
    }
}

/// When the newest commit on any branch was made, in ms.
fn newest_commit(repo: &Path) -> Option<i64> {
    let out = worktree::git_non_interactive(repo, &["for-each-ref", "--sort=-committerdate", "--count=1", "--format=%(committerdate:unix)", "refs/heads", "refs/remotes"]).ok()?;
    out.trim().parse::<i64>().ok().map(|s| s * 1000)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_folder_without_git_or_commits_has_nothing_new() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(newest_commit(dir.path()), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_computer_is_kept_awake_only_while_asked() {
        let mut awake = Awake::default();
        awake.set(true);
        let pid = awake.helper.as_ref().map(|h| h.id());
        awake.set(true);
        assert_eq!(awake.helper.as_ref().map(|h| h.id()), pid, "one helper");
        awake.set(false);
        assert!(pid.is_some() && awake.helper.is_none());
    }
}
