//! The night shift and routines on the desktop (store/night.rs): the clock. Every quarter of a minute
//! it hands out what is due and starts the agents that are off, and it keeps the computer awake while a
//! shift runs (a closed lid or the power button still wins).
use super::{pick, stop_line, worktree, Controller, Reply};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const EVERY: Duration = Duration::from_secs(15);

#[derive(Default)]
pub(super) struct Desk {
    ticked: Mutex<Option<Instant>>,
    awake: Mutex<Awake>,
    /// What each Space's board said, and when it was asked.
    boards: Mutex<HashMap<String, (Instant, Value)>>,
}

/// A Space card that has to wait (its relay is off, somebody else has it) is looked up again this often.
const LOOK_AGAIN: Duration = Duration::from_secs(60);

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

/// Century going away lets the computer sleep again. On Windows the request ends with its thread.
impl Drop for Awake {
    fn drop(&mut self) {
        self.set(false);
    }
}

/// `desktop.*` names the window uses, the store op behind each and the fields it may send.
const OPS: [(&str, &str, &[&str]); 7] = [
    ("desktop.nightShift", "night.shift", &["workspaceId", "keep", "usd", "startMin", "endMin", "nightly"]),
    ("desktop.nightCard", "night.card", &["workspaceId", "taskId", "sessionId", "picked", "spaceId", "title", "rank"]),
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
            .filter_map(|(ws, path)| Some((ws.clone(), json!(newest_in(Path::new(path.as_str()?))?))))
            .collect();
        match self.store.apply("night.tick", json!({"commits": commits, "board": self.night_board()})) {
            Ok(done) => {
                self.night.awake.lock().unwrap_or_else(|e| e.into_inner()).set(done["awake"] == true);
                if self.start_for_work(&done["start"]) {
                    (self.changed)();
                }
            }
            Err(error) => eprintln!("Night shift: {error}"),
        }
    }

    /// What the Space boards say about the cards that are next. Asked before the tick, so a slow relay
    /// never holds this computer's board.
    fn night_board(&self) -> Value {
        let next = self.store.apply("night.next", json!({})).unwrap_or_default();
        let next: Vec<(&str, &str, bool)> = next.as_array().into_iter().flatten().filter_map(|c| Some((c["spaceId"].as_str()?, c["cardId"].as_str()?, c["held"] == true))).collect();
        let mut boards = self.night.boards.lock().unwrap_or_else(|e| e.into_inner());
        // A card that is about to go out for the first time is always looked up; one that waits, once a minute.
        boards.retain(|space, (at, _)| at.elapsed() < LOOK_AGAIN && next.iter().any(|(s, ..)| s == space) && next.iter().all(|(s, _, held)| s != space || *held));
        let mut out = serde_json::Map::new();
        for (space, card, _) in next {
            let (_, cards) = boards.entry(space.to_owned()).or_insert_with(|| (Instant::now(), self.space_cards(space)));
            out.insert(card.to_owned(), on_board(cards, card));
        }
        Value::Object(out)
    }

    /// The cards on a Space's #task-board, or null when its relay can't be reached.
    fn space_cards(&self, space: &str) -> Value {
        let team = crate::team::Team::detached(self.store.clone(), self.db.clone());
        team.space_api("GET", &format!("/v1/spaces/{space}"), None).map_or(Value::Null, |detail| detail["boardCards"].clone())
    }

    /// The computer may sleep again (Century is closing).
    pub(super) fn night_rest(&self) {
        self.night.awake.lock().unwrap_or_else(|e| e.into_inner()).set(false);
    }

    /// Agents that just got work in their inbox and are off are started; the others are woken as always.
    fn start_for_work(self: &Arc<Self>, ids: &Value) -> bool {
        let ids: Vec<&str> = ids.as_array().into_iter().flatten().filter_map(Value::as_str).collect();
        for id in &ids {
            let _ = self.store.apply("paused.free", json!({"sessionId": id, "launch": true}));
        }
        let row = |core: &Self, id: &str| {
            let live = core.terminals.is_live(&format!("session:{id}")) || core.runtime.has_live(id);
            let row = (!live).then(|| core.store.apply("night.wanted", json!({"sessionId": id})).ok()).flatten()?;
            row.is_object().then_some(row)
        };
        self.start_each(ids.iter().map(|id| (*id).to_owned()).collect(), row, |core, id| {
            let _ = core.store.apply("night.unstarted", json!({"sessionId": id}));
            (core.changed)();
        });
        !ids.is_empty()
    }
}

fn on_board(cards: &Value, id: &str) -> Value {
    match cards.as_array() {
        None => json!({"offline": true}),
        Some(cards) => cards.iter().find(|c| c["id"] == id).map_or(json!({"gone": true}), |c| pick(c, &["stage", "assigneeId", "title"])),
    }
}

/// When the newest commit on any branch was made, in ms.
fn newest_commit(repo: &Path) -> Option<i64> {
    let out = worktree::git_non_interactive(repo, &["for-each-ref", "--sort=-committerdate", "--count=1", "--format=%(committerdate:unix)", "refs/heads", "refs/remotes"]).ok()?;
    out.trim().parse::<i64>().ok().map(|s| s * 1000)
}

/// The same for a project folder: its own repository, or the ones a Space workspace keeps in `repos/`.
fn newest_in(folder: &Path) -> Option<i64> {
    let inside = std::fs::read_dir(folder.join("repos")).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.join(".git").exists());
    std::iter::once(folder.to_owned()).chain(inside).filter_map(|p| newest_commit(&p)).max()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_card_is_looked_up_on_its_board() {
        let cards = json!([{"id": "a", "stage": "open", "assigneeId": "x", "title": "A", "body": "long"}]);
        assert_eq!(on_board(&cards, "a"), json!({"stage": "open", "assigneeId": "x", "title": "A"}));
        assert_eq!(on_board(&cards, "b"), json!({"gone": true}));
        assert_eq!(on_board(&Value::Null, "a"), json!({"offline": true}));
    }

    #[test]
    fn a_folder_without_git_or_commits_has_nothing_new() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(newest_in(dir.path()), None);
    }

    #[test]
    fn a_space_workspace_has_its_commits_in_repos() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().join("repos/app");
        std::fs::create_dir_all(&repo).unwrap();
        for args in [&["init", "-q"][..], &["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "x"]] {
            assert!(std::process::Command::new("git").arg("-C").arg(&repo).args(args).status().unwrap().success());
        }
        assert!(newest_in(dir.path()).is_some());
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
