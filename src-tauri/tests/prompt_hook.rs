//! `century-board prompt-hook`, the real binary as Claude Code runs it: a permission prompt and
//! an AskUserQuestion question go to the board, the answer comes back as Claude's decision; no
//! answer in time, or a missing identity, leaves the question to the terminal (no output).
use century_app::store::Store;
use serde_json::{json, Value};
use std::io::Write;
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

struct Rig {
    _dir: tempfile::TempDir,
    db: std::path::PathBuf,
    store: Store,
    session: Value,
}

fn rig() -> Rig {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store.apply("workspace.create", json!({"name": "Hook", "path": dir.path()})).unwrap();
    let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Release"})).unwrap();
    let session = store
        .apply("session.create", json!({"workspaceId": ws["id"], "name": "Loki", "provider": "Claude",
            "mode": "linked", "locator": "Claude · in Century · /x", "taskId": task["id"]}))
        .unwrap();
    Rig { _dir: dir, db, store, session }
}

fn hook(r: &Rig, input: &Value, timeout: Option<&str>) -> Child {
    let mut cmd = Command::new(env!("CARGO_BIN_EXE_century-board"));
    cmd.arg("prompt-hook")
        .env("CENTURY_BOARD_DB", &r.db)
        .env("CENTURY_SESSION_ID", r.session["id"].as_str().unwrap())
        .env("CENTURY_RUN_ID", r.session["runId"].as_str().unwrap())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(t) = timeout {
        cmd.env("CENTURY_PROMPT_TIMEOUT_SECS", t);
    }
    let mut child = cmd.spawn().unwrap();
    child.stdin.take().unwrap().write_all(input.to_string().as_bytes()).unwrap();
    child
}

fn pending(r: &Rig) -> Value {
    let started = Instant::now();
    loop {
        let rows = r.store.apply("prompt.pending", json!({})).unwrap();
        if let Some(row) = rows.as_array().unwrap().first() {
            return row.clone();
        }
        assert!(started.elapsed() < Duration::from_secs(20), "the hook never opened a request");
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn output(child: Child) -> (bool, String) {
    let out = child.wait_with_output().unwrap();
    (out.status.success(), String::from_utf8_lossy(&out.stdout).trim().to_owned())
}

#[test]
fn a_permission_prompt_waits_for_an_answer_from_century() {
    let r = rig();
    let input = json!({"session_id": "c1", "hook_event_name": "PermissionRequest", "tool_name": "Bash",
        "tool_input": {"command": "git push origin main"},
        "permission_suggestions": [{"type": "addRules", "rules": [{"toolName": "Bash", "ruleContent": "git push:*"}], "behavior": "allow", "destination": "localSettings"}]});
    let child = hook(&r, &input, None);
    let request = pending(&r);
    assert_eq!(request["source"], "claude");
    assert_eq!(request["spec"]["options"][1]["scope"], "Bash(git push:*)");
    r.store.apply("prompt.answer", json!({"id": request["id"], "choice": "always"})).unwrap();
    let (ok, stdout) = output(child);
    assert!(ok);
    let decision: Value = serde_json::from_str(&stdout).unwrap();
    assert_eq!(decision["hookSpecificOutput"]["hookEventName"], "PermissionRequest");
    assert_eq!(decision["hookSpecificOutput"]["decision"]["behavior"], "allow");
    assert_eq!(decision["hookSpecificOutput"]["decision"]["updatedPermissions"][0]["rules"][0]["ruleContent"], "git push:*");
}

#[test]
fn a_question_answer_returns_as_updated_input() {
    let r = rig();
    let input = json!({"hook_event_name": "PermissionRequest", "tool_name": "AskUserQuestion", "tool_input": {"questions": [
        {"question": "Ship today?", "header": "Ship", "multiSelect": false, "options": [{"label": "Yes", "description": ""}, {"label": "Tomorrow", "description": ""}]}]}});
    let child = hook(&r, &input, None);
    let request = pending(&r);
    assert_eq!(request["spec"]["kind"], "question");
    r.store.apply("prompt.answer", json!({"id": request["id"], "answers": {"Ship today?": "Tomorrow"}})).unwrap();
    let (_, stdout) = output(child);
    let decision: Value = serde_json::from_str(&stdout).unwrap();
    assert_eq!(decision["hookSpecificOutput"]["decision"]["updatedInput"]["answers"]["Ship today?"], "Tomorrow");
}

#[test]
fn no_answer_in_time_or_no_identity_leaves_the_question_to_the_terminal() {
    let r = rig();
    let input = json!({"hook_event_name": "PermissionRequest", "tool_name": "Write", "tool_input": {"file_path": "/x/a.txt", "content": "hi"}});
    let child = hook(&r, &input, Some("1"));
    let request = pending(&r);
    let (ok, stdout) = output(child);
    assert!(ok && stdout.is_empty(), "{stdout}");
    let polled = r.store.apply("prompt.poll", json!({"id": request["id"]})).unwrap();
    assert_eq!(polled["status"], "timeout");
    let thread = r.store.apply("task.thread", json!({"taskId": request["taskId"]})).unwrap();
    assert!(thread.as_array().unwrap().last().unwrap()["body"].as_str().unwrap().starts_with("No answer in time"));

    // Outside Century (no session) or for another hook event: silent, nothing recorded.
    let out = Command::new(env!("CARGO_BIN_EXE_century-board"))
        .arg("prompt-hook")
        .env("CENTURY_BOARD_DB", &r.db)
        .env_remove("CENTURY_SESSION_ID")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .and_then(|mut c| {
            c.stdin.take().unwrap().write_all(input.to_string().as_bytes())?;
            c.wait_with_output()
        })
        .unwrap();
    assert!(out.status.success() && out.stdout.is_empty());
    assert_eq!(r.store.apply("prompt.pending", json!({})).unwrap(), json!([]));
}

#[test]
fn a_stopped_hook_means_the_terminal_answered() {
    let r = rig();
    let input = json!({"hook_event_name": "PermissionRequest", "tool_name": "Bash", "tool_input": {"command": "ls"}});
    let mut child = hook(&r, &input, None);
    let request = pending(&r);
    // Claude stops the hook when the owner answers in the terminal.
    child.kill().unwrap();
    child.wait().unwrap();
    let started = Instant::now();
    loop {
        let closed = r.store.apply("prompt.stale", json!({})).unwrap();
        if closed.as_array().unwrap().iter().any(|id| *id == request["id"]) {
            break;
        }
        assert!(started.elapsed() < Duration::from_secs(20));
        std::thread::sleep(Duration::from_millis(250));
    }
    let err = r.store.apply("prompt.answer", json!({"id": request["id"], "choice": "allow"})).unwrap_err();
    assert!(err.contains("answered in the terminal"));
}
