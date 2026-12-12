//! The request watcher with a real PTY: a terminal program stalls on a numbered menu, the
//! request appears with its options, an answer from Century is typed in and the program goes
//! on; a menu answered in the terminal itself closes its request.
use super::*;
use crate::terminal::{Dimensions, Program, Terminals};

struct Rig {
    _folder: tempfile::TempDir,
    store: Store,
    terminals: Arc<Terminals>,
    desk: Arc<prompt_watch::PromptDesk>,
    session: Value,
    task: Value,
}

fn rig() -> Rig {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store.apply("workspace.create", json!({"name": "Menus", "path": folder.path()})).unwrap();
    let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Deploy"})).unwrap();
    let session = store
        .apply("session.create", json!({"workspaceId": ws["id"], "name": "Pia", "provider": "Pi", "mode": "linked",
            "locator": "Pi · in Century · /x", "taskId": task["id"]}))
        .unwrap();
    let terminals = Arc::new(Terminals::default());
    let changed: Changed = Arc::new(|| {});
    let desk = prompt_watch::PromptDesk::start(store.clone(), terminals.clone(), Arc::new(Runtime::new()), changed);
    Rig { _folder: folder, store, terminals, desk, session, task }
}

#[cfg(unix)]
fn start(r: &Rig, script: &str) {
    let id = r.session["id"].as_str().unwrap();
    r.terminals
        .open_agent(id, r._folder.path(), &r._folder.path().join("board.sqlite3"), Dimensions::AGENT,
            Program::Agent { exe: "/bin/sh".into(), args: vec!["-c".into(), script.into()], session: id.into(),
                run: r.session["runId"].as_str().unwrap().into(), env: vec![] })
        .unwrap();
}

fn screen_has(r: &Rig, text: &str) -> bool {
    r.terminals.screens().iter().any(|v| v.lines.iter().any(|l| l.contains(text)))
}

fn wait_long<T>(mut check: impl FnMut() -> Option<T>) -> T {
    let deadline = Instant::now() + Duration::from_secs(20);
    loop {
        if let Some(v) = check() {
            return v;
        }
        assert!(Instant::now() < deadline, "timed out");
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(unix)]
#[test]
fn a_stalled_menu_becomes_a_request_and_the_answer_is_typed_in() {
    let r = rig();
    start(&r, "printf 'Where should this build go?\\n1) staging\\n2) production\\n#? '; read a; echo \"picked $a\"; sleep 30");
    let request = wait_long(|| {
        let rows = r.store.apply("prompt.pending", json!({})).unwrap();
        rows.as_array().unwrap().first().cloned()
    });
    assert_eq!(request["source"], "pty");
    assert_eq!(request["taskId"], r.task["id"]);
    assert_eq!(request["spec"]["title"], "Where should this build go?");
    assert_eq!(request["spec"]["options"][1]["label"], "production");
    r.store.apply("prompt.answer", json!({"id": request["id"], "choice": "1"})).unwrap();
    r.desk.deliver_all();
    wait_long(|| screen_has(&r, "picked 2").then_some(()));
    let thread = r.store.apply("task.thread", json!({"taskId": r.task["id"]})).unwrap();
    assert!(thread.as_array().unwrap().iter().any(|m| m["body"].as_str().unwrap_or("").starts_with("Answered: production · by You")));
    // It does not come back once the menu is gone.
    std::thread::sleep(Duration::from_millis(2500));
    assert_eq!(r.store.apply("prompt.pending", json!({})).unwrap(), json!([]));
    r.desk.stop();
    r.terminals.shutdown();
}

#[cfg(unix)]
#[test]
fn a_menu_answered_in_the_terminal_closes_its_request() {
    let r = rig();
    start(&r, "printf 'Overwrite existing file? [y/N] '; read a; while true; do echo working $a; sleep 0.2; done");
    let request = wait_long(|| r.store.apply("prompt.pending", json!({})).unwrap().as_array().unwrap().first().cloned());
    assert_eq!(request["spec"]["options"][0]["label"], "Yes (y)");
    // The owner types in the terminal instead.
    r.terminals.send_keys(&format!("session:{}", r.session["id"].as_str().unwrap()), "y\r").unwrap();
    wait_long(|| {
        let polled = r.store.apply("prompt.poll", json!({"id": request["id"]})).unwrap();
        (polled["status"] == "terminal").then_some(())
    });
    let err = r.store.apply("prompt.answer", json!({"id": request["id"], "choice": "0"})).unwrap_err();
    assert!(err.contains("answered in the terminal"));
    r.desk.stop();
    r.terminals.shutdown();
}
