use super::*;
use std::time::{Duration, Instant};
mod profiles;
#[cfg(unix)]
mod prompts;
mod run_requests;
mod workbench;

fn wait_for<T>(mut check: impl FnMut() -> Option<T>) -> T {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(value) = check() {
            return value;
        }
        assert!(
            Instant::now() < deadline,
            "Timed out waiting for the offline provider"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
#[ignore = "requires Node.js for a live, offline provider process"]
fn a_group_question_anchors_approval_to_its_card_across_session_focus_changes() {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.db");
    let store = Store::open(&db).unwrap();
    let ws = store
        .apply(
            "workspace.create",
            json!({"name":"Shop","path":folder.path()}),
        )
        .unwrap();
    let card = |title| {
        store
            .apply("task.create", json!({"workspaceId":ws["id"],"title":title}))
            .unwrap()
    };
    let focus = card("A, the current focus");
    let group = card("B, the separate board conversation");
    let session = store
        .apply(
            "session.create",
            json!({"workspaceId":ws["id"],"provider":"Codex",
        "mode":"managed","taskId":focus["id"]}),
        )
        .unwrap();
    let session_id = field(&session, "id").unwrap();
    let run = field(&session, "runId").unwrap();
    store
        .apply(
            "task.participate",
            json!({"taskId":group["id"],"sessionId":session_id,"joined":true}),
        )
        .unwrap();
    let controller = Controller::new(store.clone(), db, Arc::new(|| {})).unwrap();
    controller
        .runtime
        .launch_fixture(
            session_id,
            run,
            folder.path(),
            controller.sink(session_id, run),
        )
        .unwrap();
    let current = || {
        store
            .apply("session.get", json!({"sessionId":session_id}))
            .unwrap()
    };
    wait_for(|| (current()["status"] == "ready").then_some(()));

    let approval = |key: &str| {
        wait_for(|| {
            store.apply("snapshot", json!({})).unwrap()["requests"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| {
                    r["sessionId"] == session_id && r["runId"] == run && r["providerKey"] == key
                })
                .cloned()
        })
    };
    let finish = |request: &Value| {
        controller
            .dispatch(
                "approval.answer",
                json!({"id":request["id"],"runId":run,"allow":false}),
            )
            .unwrap();
        wait_for(|| (current()["status"] == "review").then_some(()));
    };
    controller.dispatch("message.post",json!({"taskId":group["id"],"kind":"question","body":"Can someone check this card's test?"})).unwrap();
    let from_group = approval("7");
    assert_eq!(from_group["taskId"], group["id"]);
    assert_eq!(from_group["workspaceId"], ws["id"]);
    assert_eq!(current()["taskId"], focus["id"]);
    finish(&from_group);

    controller
        .dispatch(
            "session.send",
            json!({"sessionId":session_id,"runId":run,"text":"Continue the focused task."}),
        )
        .unwrap();
    let direct = approval("8");
    assert_eq!(direct["taskId"], focus["id"]);
    finish(&direct);

    controller
        .runtime
        .send(session_id, run, "A message with no identified source card.")
        .unwrap();
    let unscoped = approval("9");
    assert_eq!(unscoped["taskId"], Value::Null);
    finish(&unscoped);

    controller
        .dispatch(
            "task.handoff",
            json!({"taskId":group["id"],"sessionId":session_id}),
        )
        .unwrap();
    let handoff = approval("10");
    assert_eq!(handoff["taskId"], group["id"]);
    assert_eq!(approval("8")["taskId"], focus["id"]);
    finish(&handoff);
}

#[test]
fn snapshot_derives_in_app_status_and_respects_explicit_runner() {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store
        .apply("workspace.create", json!({"name":"Shop","path":folder.path()}))
        .unwrap();
    let controller = Controller::new(store.clone(), db, Arc::new(|| {})).unwrap();

    // An external session whose locator happens to mention "in Century" stays external.
    let ext = controller
        .dispatch(
            "session.create",
            json!({
                "workspaceId": ws["id"],
                "provider": "Claude",
                "mode": "linked",
                "name": "External",
                "locator": "VS Code · running in Century folder",
            }),
        )
        .unwrap();
    assert_eq!(ext["runner"], "external");
    assert!(!is_in_app(&ext));
    assert!(controller
        .dispatch("terminal.open", json!({"taskId": format!("session:{}", field(&ext, "id").unwrap()), "cols": 80, "rows": 24}))
        .is_err());

    // An in-app session whose ConPTY terminal is not currently open reports "stopped", not "connected" or "unknown".
    let in_app = store
        .apply(
            "session.create",
            json!({
                "workspaceId": ws["id"],
                "provider": "Claude",
                "mode": "linked",
                "name": "InApp",
                "locator": "Claude · in Century · C:/shop",
            }),
        )
        .unwrap();
    store
        .apply(
            "session.configure",
            json!({"sessionId": in_app["id"], "runner": "in_app"}),
        )
        .unwrap();
    store
        .apply(
            "session.status",
            json!({"sessionId": in_app["id"], "runId": in_app["runId"], "status": "connected"}),
        )
        .unwrap();

    let snap = controller.dispatch("snapshot", json!({})).unwrap();
    let sessions = snap["sessions"].as_array().unwrap();
    let in_app_row = sessions.iter().find(|s| s["id"] == in_app["id"]).unwrap();
    let ext_row = sessions.iter().find(|s| s["id"] == ext["id"]).unwrap();
    assert_eq!(in_app_row["status"], "stopped");
    assert_eq!(ext_row["status"], "unknown");
}

#[test]
fn failed_session_create_rolls_back_git_worktree_and_branch() {
    if std::process::Command::new("git").arg("--version").output().is_err() {
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let repo = dir.path().join("shop");
    std::fs::create_dir(&repo).unwrap();
    let git = |args: &[&str]| {
        let out = std::process::Command::new("git")
            .arg("-C")
            .arg(&repo)
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    };
    git(&["init", "-q"]);
    std::fs::write(repo.join("README.md"), "hi\n").unwrap();
    git(&["add", "."]);
    git(&["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init"]);

    let db = dir.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store
        .apply("workspace.create", json!({"name":"Shop","path":&repo}))
        .unwrap();
    let controller = Controller::new(store, db, Arc::new(|| {})).unwrap();

    // Pass an invalid taskId so session.create fails AFTER worktree::create would run.
    let err = controller.dispatch(
        "session.create",
        json!({
            "workspaceId": ws["id"],
            "provider": "Codex",
            "mode": "managed",
            "name": "RollbackTest",
            "taskId": "non-existent-task-id",
            "worktree": true,
        }),
    );
    assert!(err.is_err());

    let trees_dir = dir.path().join("shop.century-worktrees");
    let remaining: Vec<_> = std::fs::read_dir(&trees_dir)
        .map(|rd| rd.filter_map(Result::ok).collect())
        .unwrap_or_default();
    assert!(remaining.is_empty(), "worktree folder should be rolled back on error: {remaining:?}");
    let branches = git(&["branch", "--list", "century/*"]);
    assert!(branches.is_empty(), "worktree branch should be deleted on error: {branches}");
}

#[test]
fn run_in_century_only_starts_a_local_terminal_agent() {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store
        .apply("workspace.create", json!({"name":"Century","path":folder.path()}))
        .unwrap();
    let controller = Controller::new(store.clone(), db, Arc::new(|| {})).unwrap();
    let codex = store
        .apply("session.create", json!({"workspaceId": ws["id"], "provider": "Codex", "mode": "managed", "name": "Codex-CE"}))
        .unwrap();
    let err = controller
        .dispatch("session.runInCentury", json!({"sessionId": codex["id"]}))
        .unwrap_err();
    assert!(err.contains("Restart run"), "{err}");
    // A managed session nobody started is shown offline (Restart run), not "Starting" for ever.
    let snap = controller.dispatch("snapshot", json!({})).unwrap();
    let row = snap["sessions"].as_array().unwrap().iter().find(|s| s["id"] == codex["id"]).unwrap().clone();
    assert_eq!(row["status"], "offline");
}

/// Blind test #4: Stop run on a Codex run that is not connected (never started, or its process
/// went away) said only "This Codex run is no longer connected." inside the confirm dialog and
/// left the card on "Starting". It now stops the card, which then offers Restart run.
#[test]
fn stop_on_a_run_that_is_not_connected_marks_the_session_stopped() {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store
        .apply("workspace.create", json!({"name":"Home","path":folder.path()}))
        .unwrap();
    let codex = store
        .apply("session.create", json!({"workspaceId":ws["id"],"name":"PcCodex","provider":"Codex","mode":"managed"}))
        .unwrap();
    let controller = Controller::new(store.clone(), db, Arc::new(|| {})).unwrap();
    controller
        .dispatch("session.stop", json!({"sessionId":codex["id"],"runId":codex["runId"]}))
        .unwrap();
    let row = store.apply("session.get", json!({"sessionId":codex["id"]})).unwrap();
    assert_eq!(row["status"], "stopped");
    controller.shutdown();
}

#[test]
fn project_rename_and_remove_answer_the_ui_shape_and_keep_the_folder() {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let project = folder.path().join("shop");
    std::fs::create_dir_all(&project).unwrap();
    std::fs::write(project.join("notes.md"), "stay").unwrap();
    let ws = store
        .apply("workspace.create", json!({"name":"Shop","path":project}))
        .unwrap();
    let controller = Controller::new(store.clone(), db, Arc::new(|| {})).unwrap();
    controller
        .dispatch(
            "session.create",
            json!({"workspaceId": ws["id"], "provider": "Claude", "mode": "linked", "name": "Jackal", "locator": "t"}),
        )
        .unwrap();
    let renamed = controller
        .dispatch("project.rename", json!({"workspaceId": ws["id"], "name": "Shop 2", "path": "/elsewhere"}))
        .unwrap();
    assert_eq!(renamed["name"], "Shop 2");
    assert_eq!(renamed["path"], ws["path"]);
    let removed = controller.dispatch("project.remove", json!({"workspaceId": ws["id"]})).unwrap();
    assert_eq!(removed, json!({"removed": true, "workspaceId": ws["id"], "path": ws["path"]}));
    let snap = controller.dispatch("snapshot", json!({})).unwrap();
    assert!(snap["workspaces"].as_array().unwrap().iter().all(|w| w["id"] != ws["id"]));
    assert!(snap["sessions"].as_array().unwrap().iter().all(|s| s["workspaceId"] != ws["id"]));
    assert_eq!(std::fs::read_to_string(project.join("notes.md")).unwrap(), "stay");
}

#[test]
fn a_terminal_agent_waiting_for_messages_is_not_working() {
    assert_eq!(crate::controller::in_app_status("working", false), "working");
    assert_eq!(crate::controller::in_app_status("working", true), "connected", "century-board wait spinner");
    assert_eq!(crate::controller::in_app_status("attention", true), "waiting");
    assert_eq!(crate::controller::in_app_status("connected", false), "connected");
}

/// Auto-resume (controller/autostart.rs): Stop run and End agent are remembered as stopped; a
/// clean quit forgets an agent whose process had already ended but keeps one from an earlier
/// launch that is still waiting to be resumed; the Agent profile setting round-trips; a CLI
/// that cannot be found is left Offline with the reason, without a retry loop.
#[test]
fn explicit_stops_are_not_resumed_and_a_missing_cli_gives_up_with_a_reason() {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store.apply("workspace.create", json!({"name":"Century","path":folder.path()})).unwrap();
    let make = |name: &str, provider: &str, mode: &str| {
        let s = store
            .apply("session.create", json!({"workspaceId":ws["id"],"name":name,"provider":provider,"mode":mode,"locator":"t"}))
            .unwrap();
        if mode == "linked" {
            store.apply("session.configure", json!({"sessionId":s["id"],"runner":"in_app"})).unwrap();
        }
        s
    };
    let pending = |store: &Store| -> Vec<String> {
        let mut ids: Vec<String> = store.apply("agent.autostart.pending", json!({})).unwrap().as_array().unwrap()
            .iter().map(|r| r["id"].as_str().unwrap().to_owned()).collect();
        ids.sort();
        ids
    };
    let codex = make("Codex-MI", "Codex", "managed");
    let cal = make("Cal", "Claude", "linked");
    let earlier = make("Earlier", "Grok", "linked");
    let ids = |v: &Value| v["id"].as_str().unwrap().to_owned();
    {
        let controller = Controller::new(store.clone(), db.clone(), Arc::new(|| {})).unwrap();
        controller.mark_running(&ids(&codex), true);
        controller.mark_running(&ids(&cal), true);
        // Running when an earlier launch crashed; this launch has not resumed it (yet).
        store.apply("agent.autostart.mark", json!({"sessionId": earlier["id"], "running": true})).unwrap();
        // Stop run.
        controller.dispatch("session.stop", json!({"sessionId": codex["id"], "runId": codex["runId"]})).unwrap();
        let mut want = vec![ids(&cal), ids(&earlier)];
        want.sort();
        assert_eq!(pending(&store), want);
        // Agent profile: the setting reads back, default on.
        let got = controller.dispatch("agent.profile.get", json!({"sessionId": cal["id"]})).unwrap();
        assert_eq!(got["autostart"]["enabled"], true);
        assert_eq!(got["autostart"]["eligible"], true);
        let saved = controller.dispatch("agent.profile.set", json!({"sessionId": earlier["id"], "role": "Ops", "autostart": false})).unwrap();
        assert_eq!(saved["autostart"]["enabled"], false);
        assert_eq!(pending(&store), vec![ids(&cal)]);
        controller.dispatch("agent.profile.set", json!({"sessionId": earlier["id"], "role": "Ops", "autostart": true})).unwrap();
        // A clean quit: Cal's CLI is not running (it never started here), so it is forgotten.
        controller.shutdown();
        assert_eq!(pending(&store), vec![ids(&earlier)], "the earlier crash survivor stays");
    }
    // Next launch: the CLI is not in the (empty) fixture folder, so it stops at once with why.
    let controller = Arc::new(Controller::new(store.clone(), db.clone(), Arc::new(|| {})).unwrap());
    let bin = tempfile::tempdir().unwrap();
    controller.resume_agents(Timing {
        delay: Duration::ZERO,
        gap: Duration::ZERO,
        settle: Duration::from_millis(10),
        backoff: Duration::from_millis(10),
        tries: 3,
        exe_root: Some(bin.path().to_path_buf()),
    });
    let report = wait_for(|| {
        let snap = controller.dispatch("snapshot", json!({})).unwrap();
        (snap["autostart"]["state"] == "done").then_some(snap)
    });
    let failed = &report["autostart"]["failed"][0];
    assert_eq!(failed["name"], "Earlier");
    let reason = failed["reason"].as_str().unwrap();
    assert!(reason.contains("Grok was not found") && reason.contains("Run in Century"), "{reason}");
    assert!(!reason.contains("Gave up after"), "a missing CLI is not retried: {reason}");
    let row = report["sessions"].as_array().unwrap().iter().find(|s| s["id"] == earlier["id"]).unwrap();
    assert_eq!(row["status"], "stopped");
    assert_eq!(row["statusReason"], reason, "Offline says why");
    assert!(pending(&store).is_empty(), "no retry at the next launch either");
    controller.shutdown();
}

/// Which conversation an agent starts in (controller/conversations.rs).
#[test]
fn an_agent_that_ran_when_century_closed_continues_whoever_starts_it() {
    use crate::controller::conversations::Start;
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store.apply("workspace.create", json!({"name":"Century","path":folder.path()})).unwrap();
    let s = store.apply("session.create", json!({"workspaceId":ws["id"],"name":"Cal","provider":"Claude","mode":"linked","locator":"t"})).unwrap();
    let id = s["id"].as_str().unwrap();
    let ask = |op: &str, mut p: serde_json::Value| { p["sessionId"] = json!(id); store.apply(op, p).unwrap() };
    let controller = Controller::new(store.clone(), db.clone(), Arc::new(|| {})).unwrap();
    let again = Start::Again { resume: true };
    let exe = std::path::Path::new("/nowhere/claude");
    let launch = |start| controller.with_conversation(id, exe, start, None).unwrap().unwrap();
    assert_eq!(controller.start_for(id), Start::New, "never started");
    ask("agent.autostart.mark", json!({"running": true}));
    assert_eq!(controller.start_for(id), again, "opened before its turn in the automatic start");
    ask("agent.autostart.result", json!({"reason": "not signed in", "gaveUp": true}));
    assert_eq!(controller.start_for(id), again, "the automatic start gave up");
    // It continues; a start that fails leaves the conversation and no waiting summary.
    ask("conversation.start", json!({"id": "old-conversation"}));
    let p = launch(again);
    assert_eq!((p.resume.as_deref(), p.reopened), (Some("old-conversation"), false));
    assert!(p.env.iter().any(|(k, _)| k == "CLAUDE_CODE_RESUME_TOKEN_THRESHOLD"));
    let p = launch(Start::Again { resume: false });
    assert_eq!((p.resume, p.reopened, controller.conversation(id).as_str()), (None, true, ""));
    assert_eq!(ask("context.handoff.get", json!({}))["pending"], true);
    controller.keep_conversation(id, "old-conversation");
    assert_eq!(controller.conversation(id), "old-conversation");
    assert_eq!(ask("context.handoff.get", json!({}))["pending"], false);
    // A full conversation is not continued, and the new one does not count as full.
    ask("context.state", json!({"state": "full", "reason": "Prompt is too long"}));
    assert!(launch(again).reopened);
    assert_eq!(ask("context.get", json!({}))["state"], "");
    // Agy back on an account it used before: that conversation goes on, but not over a summary.
    let vega = store.apply("session.create", json!({"workspaceId":ws["id"],"name":"Vega","provider":"Agy","mode":"linked","locator":"t"})).unwrap();
    let vid = vega["id"].as_str().unwrap();
    let agy = std::path::Path::new("/nowhere/agy");
    let start = |p| controller.with_conversation(vid, agy, Start::New, p).unwrap().unwrap();
    let on = |account: &str| store.apply("agent.profile.set", json!({"sessionId": vid, "agyAccount": account})).unwrap();
    store.apply("conversation.start", json!({"sessionId": vid, "id": "main-conversation"})).unwrap();
    on("beck");
    assert_eq!(start(None).resume, None, "a new account starts a new one");
    on("");
    assert_eq!(start(Some(crate::agent_launch::Prepared { handoff: true, ..Default::default() })).resume, None);
    store.apply("conversation.start", json!({"sessionId": vid, "id": "main-conversation"})).unwrap();
    on("beck");
    start(None);
    on("");
    let p = start(None);
    assert_eq!((p.resume.as_deref(), p.lead()), (Some("main-conversation"), Some(crate::context_care::RETURNED_POINTER)));
    assert_eq!(start(None).resume, None, "the next start on the same account is empty, as before");
    // Up since Century opened, or ended by the owner: the next start is empty.
    controller.mark_running(id, true);
    assert_eq!(controller.start_for(id), Start::New);
    controller.mark_running(id, false);
    assert_eq!(controller.start_for(id), Start::New);
    controller.shutdown();
}

#[test]
fn codex_runs_in_a_terminal_or_managed() {
    // Century's terminal and a native terminal accept Codex like the other CLIs.
    assert_eq!(check_runner("linked", "Codex", true, false), Ok(true));
    assert_eq!(check_runner("linked", "Codex", false, true), Ok(true));
    assert_eq!(check_runner("linked", "Claude", true, false), Ok(true));
    // Managed (no terminal, approvals as cards) stays Codex only.
    assert_eq!(check_runner("managed", "Codex", false, false), Ok(false));
    assert!(check_runner("managed", "Claude", false, false).is_err());
    assert!(check_runner("managed", "Codex", true, false).is_err());
    assert!(check_runner("linked", "Other", true, false).is_err());
    assert!(check_runner("linked", "Codex", true, true).is_err());
    assert_eq!(check_runner("linked", "Codex", false, false), Ok(false));

    // Through session.create: the in-app Codex request passes the provider check and stops at
    // the first-message rule (before anything launches), or earlier when codex is not installed.
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store
        .apply("workspace.create", json!({"name":"Shop","path":folder.path()}))
        .unwrap();
    let controller = Controller::new(store, db, Arc::new(|| {})).unwrap();
    for extra in [json!({"inApp": true}), json!({"openTerminal": true})] {
        let mut p = json!({"workspaceId": ws["id"], "provider": "Codex", "mode": "linked",
            "name": "CodexTerm", "firstMessage": "hello"});
        p.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
        let err = controller.dispatch("session.create", p).unwrap_err();
        assert!(err.contains("Choose a task") || err.contains("Install Codex"), "{err}");
    }
    controller.shutdown();
}

#[test]
fn board_rev_moves_with_terminals_and_snapshot_reports_it_first() {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store.apply("workspace.create", json!({"name":"Shop","path":folder.path()})).unwrap();
    let controller = Controller::new(store.clone(), db, Arc::new(|| {})).unwrap();
    let rev = || controller.dispatch("board.rev", json!({})).unwrap()["rev"].as_str().unwrap().to_owned();
    let start = rev();
    assert_eq!(rev(), start, "nothing moved");
    let snap = controller.dispatch("snapshot", json!({})).unwrap();
    assert_eq!(snap["boardRev"], start, "the snapshot carries the rev it was read at");
    assert_eq!(rev(), start, "a snapshot is not a change");
    // An in-app terminal opens: live state only, no board write.
    let opened = controller
        .dispatch("terminal.open", json!({"workspaceId": ws["id"], "cols": 80, "rows": 24}))
        .unwrap();
    let with_terminal = rev();
    assert_ne!(with_terminal, start, "an open terminal moves the rev");
    controller
        .dispatch("terminal.close", json!({"terminalId": opened["terminalId"]}))
        .unwrap();
    wait_for(|| (rev() != with_terminal).then_some(()));
}

#[test]
fn thread_with_known_hashes_sends_only_new_and_changed_posts() {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store.apply("workspace.create", json!({"name":"Shop","path":folder.path()})).unwrap();
    let task = store.apply("task.create", json!({"workspaceId":ws["id"],"title":"Delta"})).unwrap();
    let controller = Controller::new(store.clone(), db, Arc::new(|| {})).unwrap();
    let post = |body: &str| store.apply("message.post", json!({"taskId":task["id"],"kind":"note","body":body})).unwrap();
    let first = post("one");
    post("two");
    let read = |known: &Value| controller.dispatch("task.thread", json!({"taskId":task["id"],"limit":201,"known":known})).unwrap();
    let plain = controller.dispatch("task.thread", json!({"taskId":task["id"],"limit":201})).unwrap();
    assert_eq!(plain.as_array().unwrap().len(), 2, "without `known` the reply is the plain rows, as before");
    let all = read(&json!({}));
    assert_eq!(all["rows"], plain, "an empty `known` sends every row, unchanged");
    let hashes = all["hashes"].clone();
    let same = read(&hashes);
    assert_eq!(same["rows"], json!([]), "nothing changed: no rows cross");
    assert_eq!(same["ids"], all["ids"]);
    let third = post("three");
    let more = read(&hashes);
    assert_eq!(more["rows"].as_array().unwrap().len(), 1);
    assert_eq!(more["rows"][0]["id"], third["id"]);
    assert_eq!(more["ids"].as_array().unwrap().len(), 3);
    // A change to an older post (here its body, as a handoff finish rewrites it) is sent again.
    store.test_execute("UPDATE messages SET body='one, edited' WHERE id=?1", &[first["id"].as_str().unwrap()]);
    let edited = read(&hashes);
    let ids: Vec<&Value> = edited["rows"].as_array().unwrap().iter().map(|r| &r["id"]).collect();
    assert!(ids.contains(&&first["id"]), "the edited post comes back");
    assert_eq!(edited["rows"].as_array().unwrap().iter().find(|r| r["id"] == first["id"]).unwrap()["body"], "one, edited");
    // A removed post leaves the id list.
    store.test_execute("DELETE FROM messages WHERE id=?1", &[third["id"].as_str().unwrap()]);
    let gone = read(&more["hashes"]);
    assert!(!gone["ids"].as_array().unwrap().contains(&third["id"]));
}
