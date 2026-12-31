//! Commands an agent asks the owner to run (controller/run_requests.rs) with a real shell:
//! nothing runs before `run.start`, the owner can type, and the exit code reaches the agent.
use super::*;
use base64::Engine;

struct Rig {
    folder: tempfile::TempDir,
    controller: Controller,
    store: Store,
    session: Value,
}

fn rig() -> Rig {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store.apply("workspace.create", json!({"name": "Run", "path": folder.path()})).unwrap();
    let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Release"})).unwrap();
    let session = store.apply("session.create", json!({"workspaceId": ws["id"], "name": "Loki", "provider": "Pi",
        "mode": "linked", "locator": "Pi", "taskId": task["id"]})).unwrap();
    let controller = Controller::new(store.clone(), db, Arc::new(|| {})).unwrap();
    Rig { folder, controller, store, session }
}

impl Rig {
    fn ask(&self, command: &str) -> Value {
        self.store.apply("prompt.open", json!({"sessionId": self.session["id"], "source": "run",
            "spec": {"title": "Try it", "why": "Only you can.", "command": command}})).unwrap()["id"].clone()
    }
    fn start(&self, id: &Value) -> Value {
        self.controller.dispatch("run.start", json!({"id": id, "cols": 80, "rows": 24})).unwrap()
    }
    fn terminal(&self, id: &Value) -> Value {
        let snap = self.controller.dispatch("snapshot", json!({})).unwrap();
        snap["prompts"].as_array().unwrap().iter().find(|p| p["id"] == *id).unwrap()["terminal"].clone()
    }
    fn wait(&self, id: &Value, mut ok: impl FnMut(&Value) -> bool) -> Value {
        let deadline = Instant::now() + Duration::from_secs(40);
        loop {
            let state = self.terminal(id);
            if ok(&state) {
                return state;
            }
            assert!(Instant::now() < deadline, "timed out: {state}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }
    fn screen(&self, terminal: &Value) -> String {
        let read = self.controller.dispatch("terminal.read", json!({"terminalId": terminal, "after": 0})).unwrap();
        let raw = base64::engine::general_purpose::STANDARD.decode(read["data"].as_str().unwrap()).unwrap();
        String::from_utf8_lossy(&raw).into_owned()
    }
    fn reply(&self) -> String {
        let inbox = self.store.apply("session.inbox", json!({"sessionId": self.session["id"]})).unwrap();
        inbox.as_array().unwrap().last().unwrap()["body"].as_str().unwrap().to_owned()
    }
}

#[test]
fn nothing_runs_until_the_owner_starts_it() {
    let r = rig();
    let id = r.ask("echo made > made.txt");
    let key = format!("run:{}", id.as_str().unwrap());
    assert!(r.controller.dispatch("terminal.open", json!({"taskId": key, "cols": 80, "rows": 24})).is_err());
    assert!(r.controller.dispatch("run.start", json!({"id": "other", "cols": 80, "rows": 24})).is_err());
    assert!(r.terminal(&id).is_null());
    assert!(!r.folder.path().join("made.txt").exists());
    let started = r.start(&id);
    assert_eq!(started["taskId"], key.as_str());
    let state = r.wait(&id, |s| s["state"] == "finished");
    assert_eq!((state["exit"].as_i64(), state["stopped"].as_bool()), (Some(0), Some(false)));
    assert!(r.folder.path().join("made.txt").exists());
    // Opening its tab shows the same terminal, with the command on top.
    let open = r.controller.dispatch("terminal.open", json!({"taskId": key, "cols": 80, "rows": 24})).unwrap();
    assert_eq!(open["terminalId"], started["terminalId"]);
    assert!(r.screen(&open["terminalId"]).starts_with("$ echo made > made.txt"));
    // Done: the agent hears how it ended, the terminal closes and the request can't run again.
    r.controller.dispatch("prompt.answer", json!({"id": id, "choice": "done", "run": {"exit": 9}})).unwrap();
    assert!(r.reply().contains("Done (finished without errors)"), "{}", r.reply());
    assert!(r.controller.dispatch("terminal.open", json!({"taskId": key, "cols": 80, "rows": 24})).is_err());
    assert!(r.controller.dispatch("run.start", json!({"id": id, "cols": 80, "rows": 24})).is_err());
}

#[cfg(unix)]
#[test]
fn the_owner_types_in_it_and_the_agent_gets_the_exit_code_only() {
    let r = rig();
    let id = r.ask("read code; echo \"got-$code\"; echo \"[${CENTURY_SESSION_ID:-none}]\"; (exit 3)");
    let started = r.start(&id);
    // A second click returns the running one.
    assert_eq!(r.start(&id)["terminalId"], started["terminalId"]);
    assert_eq!(r.terminal(&id)["state"], "running");
    r.controller.dispatch("terminal.write", json!({"terminalId": started["terminalId"], "data": "hunter\n"})).unwrap();
    let state = r.wait(&id, |s| s["state"] == "finished");
    assert_eq!(state["exit"], 3, "{}", r.screen(&started["terminalId"]));
    let screen = r.screen(&started["terminalId"]);
    assert!(screen.contains("got-hunter") && screen.contains("[none]"), "no agent identity in it: {screen}");
    r.controller.dispatch("prompt.answer", json!({"id": id, "choice": "failed"})).unwrap();
    assert!(r.reply().contains("It didn't work (exit code 3)") && !r.reply().contains("hunter"));
}

#[cfg(unix)]
#[test]
fn stop_ends_it_and_it_can_run_again() {
    let r = rig();
    let id = r.ask("sleep 60");
    let first = r.start(&id);
    r.controller.dispatch("run.stop", json!({"id": id})).unwrap();
    let state = r.wait(&id, |s| s["state"] == "finished");
    assert_eq!((state["stopped"].as_bool(), state["exit"].is_null()), (Some(true), true));
    let again = r.start(&id);
    assert_ne!(again["terminalId"], first["terminalId"]);
    assert_eq!(r.terminal(&id)["state"], "running");
    // Answered while it runs: it goes on in the Terminal view.
    r.controller.dispatch("prompt.answer", json!({"id": id, "choice": "done"})).unwrap();
    assert!(r.reply().contains("still running"));
    let key = format!("run:{}", id.as_str().unwrap());
    assert!(r.controller.dispatch("terminal.open", json!({"taskId": key, "cols": 80, "rows": 24})).is_ok());
    r.controller.dispatch("run.stop", json!({"id": id})).unwrap();
}

/// PowerShell keeps an earlier program's exit code: only the last command counts.
#[cfg(windows)]
#[test]
fn the_exit_code_is_the_last_commands() {
    let r = rig();
    for (command, code) in [("cmd /c exit 0\nGet-Item missing-file", 1), ("cmd /c exit 7\nWrite-Host ok", 0), ("cmd /c exit 7", 7), ("if (", 1)] {
        let id = r.ask(command);
        r.start(&id);
        assert_eq!(r.wait(&id, |s| s["state"] == "finished")["exit"], code, "{command}");
        r.controller.dispatch("prompt.answer", json!({"id": id, "choice": "done"})).unwrap();
    }
}

#[cfg(unix)]
#[test]
fn a_folder_swapped_after_the_request_is_refused() {
    let r = rig();
    let (app, other) = (r.folder.path().canonicalize().unwrap().join("app"), tempfile::tempdir().unwrap());
    std::fs::create_dir(&app).unwrap();
    let id = r.store.apply("prompt.open", json!({"sessionId": r.session["id"], "source": "run",
        "spec": {"title": "Try it", "why": "Only you can.", "command": "echo made > made.txt", "cwd": app.to_str().unwrap()}})).unwrap()["id"].clone();
    std::fs::remove_dir(&app).unwrap();
    std::os::unix::fs::symlink(other.path(), &app).unwrap();
    assert!(r.controller.dispatch("run.start", json!({"id": id, "cols": 80, "rows": 24})).unwrap_err().contains("changed after"));
    assert!(!other.path().join("made.txt").exists());
}
