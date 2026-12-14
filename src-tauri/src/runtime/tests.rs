use super::*;
use serde_json::json;
use std::io::{Cursor, Write};

mod reader;
mod workbench;

#[derive(Clone, Default)]
struct Wire(Arc<Mutex<Vec<u8>>>);

impl Write for Wire {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

struct Fixture {
    driver: Driver<Wire>,
    wire: Wire,
    events: Arc<Mutex<Vec<RunEvent>>>,
}

impl Fixture {
    fn new(thread_id: &str) -> Self {
        let wire = Wire::default();
        let events = Arc::new(Mutex::new(Vec::new()));
        let event_log = events.clone();
        let mut driver = Driver::new(
            wire.clone(),
            Path::new("sample"),
            Arc::new(move |event| event_log.lock().unwrap().push(event)),
        );
        driver.initialize().unwrap();
        driver
            .receive(json!({"id":"century/initialize","result":{"userAgent":"mock"}}))
            .unwrap();
        driver
            .receive(json!({"id":"century/thread","result":{"thread":{"id":thread_id}}}))
            .unwrap();
        Self {
            driver,
            wire,
            events,
        }
    }

    fn frames(&self) -> Vec<Value> {
        serde_json::Deserializer::from_slice(&self.wire.0.lock().unwrap())
            .into_iter::<Value>()
            .map(Result::unwrap)
            .collect()
    }

    fn start_turn(&mut self, turn_id: &str) {
        self.driver
            .send("Inspect the shared working copy.")
            .unwrap();
        self.driver
            .receive(json!({"id":"century/turn/1","result":{"turn":{"id":turn_id}}}))
            .unwrap();
    }

    fn approval(&mut self, id: Value, thread: &str, turn: &str) {
        self.driver
            .receive(
                json!({"id":id,"method":"item/commandExecution/requestApproval","params":{
            "threadId":thread,"turnId":turn,"itemId":"cmd","command":"cargo test"}}),
            )
            .unwrap();
    }
}

#[test]
fn standalone_initialize_preserves_provider_instructions_and_settings() {
    let fixture = Fixture::new("thread-a");
    let frames = fixture.frames();
    assert_eq!(frames[0]["method"], "initialize");
    assert_eq!(frames[1]["method"], "initialized");
    assert_eq!(frames[2]["method"], "thread/start");
    assert_eq!(frames[2]["params"]["cwd"], "sample");
    assert!(frames[2]["params"].get("developerInstructions").is_none());
    assert!(frames[2]["params"].get("approvalPolicy").is_none());
    assert!(frames[2]["params"].get("sandbox").is_none());
}

#[test]
fn board_context_is_a_separate_input_when_membership_changes() {
    let mut fixture = Fixture::new("thread-a");
    fixture
        .driver
        .send_with_context(
            "Keep my prompt exactly.",
            Some("Task A. Read the members."),
            None,
        )
        .unwrap();
    let input = fixture.frames().pop().unwrap()["params"]["input"].clone();
    assert_eq!(input[0]["text"], "Keep my prompt exactly.");
    assert_eq!(input[1]["text"], "Task A. Read the members.");
    fixture.driver.receive(json!({"method":"turn/completed","params":{"threadId":"thread-a","turn":{"id":"a1","status":"completed"}}})).unwrap();
    fixture
        .driver
        .send_with_context("Next.", Some("Task A. Read the members."), None)
        .unwrap();
    assert_eq!(
        fixture.frames().pop().unwrap()["params"]["input"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    fixture.driver.receive(json!({"method":"turn/completed","params":{"threadId":"thread-a","turn":{"id":"a2","status":"completed"}}})).unwrap();
    fixture
        .driver
        .send_with_context("Look at B.", Some("Task B. Read the members."), None)
        .unwrap();
    assert_eq!(
        fixture.frames().pop().unwrap()["params"]["input"][1]["text"],
        "Task B. Read the members."
    );
}

#[test]
fn two_sessions_reusing_request_ids_receive_only_their_own_one_time_answers() {
    let mut a = Fixture::new("thread-a");
    let mut b = Fixture::new("thread-b");
    a.start_turn("a1");
    b.start_turn("b1");
    a.approval(json!(7), "thread-a", "a1");
    a.approval(json!(7), "thread-a", "a1");
    b.approval(json!("7"), "thread-b", "b1");
    assert!(a.driver.answer("\"7\"", true).is_err());
    assert!(b.driver.answer("7", true).is_err());
    a.driver.answer("7", true).unwrap();
    assert!(a.driver.answer("7", false).is_err());
    b.driver.answer("\"7\"", false).unwrap();
    assert_eq!(
        a.frames().last().unwrap(),
        &json!({"id":7,"result":{"decision":"accept"}})
    );
    assert_eq!(
        b.frames().last().unwrap(),
        &json!({"id":"7","result":{"decision":"decline"}})
    );
    assert_eq!(
        a.events
            .lock()
            .unwrap()
            .iter()
            .filter(|e| matches!(e, RunEvent::Approval { .. }))
            .count(),
        1
    );
    a.driver.receive(json!({"method":"serverRequest/resolved","params":{"threadId":"thread-a","requestId":7}})).unwrap();
    assert!(a
        .events
        .lock()
        .unwrap()
        .contains(&RunEvent::Resolved { key: "7".into() }));
    assert!(!b
        .events
        .lock()
        .unwrap()
        .iter()
        .any(|e| matches!(e, RunEvent::Resolved { .. })));
    assert!(a.driver.answer("7", true).is_err());
}

#[test]
fn mismatched_turn_cannot_raise_a_prompt_or_finish_active_work() {
    let mut fixture = Fixture::new("thread");
    fixture.start_turn("current");
    fixture.approval(json!(9), "thread", "stale-turn");
    assert!(fixture.frames().last().unwrap().get("error").is_some());
    fixture.driver.receive(json!({"method":"turn/completed","params":{"threadId":"thread","turn":{"id":"stale-turn","status":"completed"}}})).unwrap();
    assert!(fixture.driver.send("still busy").is_err());
    assert!(!fixture
        .events
        .lock()
        .unwrap()
        .iter()
        .any(|e| matches!(e, RunEvent::Approval { .. })));
    assert!(Runtime::new()
        .answer("session", "old-run", "9", true)
        .is_err());
}

#[test]
fn an_approval_only_names_a_card_when_the_submitted_turn_is_identified() {
    let mut f = Fixture::new("thread");
    f.approval(json!(1), "thread", "idle");
    assert!(f.frames().last().unwrap().get("error").is_some());
    f.driver
        .send_with_context("Inspect B.", None, Some("B"))
        .unwrap();
    f.driver
        .receive(
            json!({"method":"turn/started","params":{"threadId":"thread","turn":{"id":"turn-b"}}}),
        )
        .unwrap();
    f.approval(json!(2), "thread", "turn-b");
    f.driver
        .receive(json!({"id":"century/turn/1","result":{"turn":{"id":"turn-b"}}}))
        .unwrap();
    f.approval(json!(3), "thread", "turn-b");
    f.driver.receive(json!({"method":"turn/completed","params":{"threadId":"thread","turn":{"id":"turn-b","status":"completed"}}})).unwrap();
    f.driver.send("A session-level message.").unwrap();
    f.driver
        .receive(json!({"id":"century/turn/2","result":{"turn":{"id":"unscoped"}}}))
        .unwrap();
    f.approval(json!(4), "thread", "unscoped");
    let events = f.events.lock().unwrap();
    let approvals: Vec<_> = events
        .iter()
        .filter_map(|e| match e {
            RunEvent::Approval { key, task_id, .. } => Some((key.as_str(), task_id.as_deref())),
            _ => None,
        })
        .collect();
    assert_eq!(approvals, [("2", None), ("3", Some("B")), ("4", None)]);
}

#[test]
fn turn_completion_publishes_final_text_once_and_allows_next_turn() {
    let mut fixture = Fixture::new("thread");
    fixture.start_turn("first");
    let item = json!({"id":"m","type":"agentMessage","text":"One queued job remains."});
    fixture.driver.receive(json!({"method":"item/completed","params":{"threadId":"thread","turnId":"first","item":item}})).unwrap();
    fixture.driver.receive(json!({"method":"turn/completed","params":{"threadId":"thread","turn":{"id":"first","status":"completed","items":[item]}}})).unwrap();
    assert_eq!(
        fixture
            .events
            .lock()
            .unwrap()
            .iter()
            .filter(|e| matches!(e,RunEvent::Text{role,..} if role == "agent"))
            .count(),
        1
    );
    assert!(fixture
        .events
        .lock()
        .unwrap()
        .contains(&RunEvent::Status("review".into())));
    fixture.driver.send("Continue from the result.").unwrap();
    assert_eq!(fixture.frames().last().unwrap()["method"], "turn/start");
}

#[test]
fn failed_and_rejected_turns_show_the_diagnostic_for_review_and_allow_retry() {
    let mut fixture = Fixture::new("thread");
    fixture.start_turn("first");
    fixture.driver.receive(json!({
        "method":"turn/completed","params":{"threadId":"thread","turn":{"id":"first","status":"failed",
        "error":{"message":"The test directory was unavailable."}}}
    })).unwrap();
    fixture.driver.send("Try the test again.").unwrap();
    fixture
        .driver
        .receive(json!({
            "id":"century/turn/2","error":{"code":-32000,"message":"Could not start the retry."}
        }))
        .unwrap();
    let events = fixture.events.lock().unwrap();
    for diagnostic in [
        "The test directory was unavailable.",
        "Could not start the retry.",
    ] {
        assert!(events.windows(2).any(|pair| {
            pair[0]
                == RunEvent::Text {
                    role: "system".into(),
                    body: diagnostic.into(),
                }
                && pair[1] == RunEvent::Status("review".into())
        }));
    }
    drop(events);
    fixture
        .driver
        .send("Run after reviewing the diagnostic.")
        .unwrap();
    assert_eq!(fixture.frames().last().unwrap()["id"], "century/turn/3");
}

#[test]
fn frames_and_multibyte_text_remain_bounded() {
    let mut data = BufReader::with_capacity(3, Cursor::new(b"\n  \nhello\r\nabcdefghij"));
    let mut frame = Vec::new();
    assert!(read_frame(&mut data, &mut frame, 7).unwrap());
    assert_eq!(frame, b"hello\r");
    assert!(read_frame(&mut data, &mut frame, 7).is_err());
    assert_eq!(protocol::bounded("abc🧑", 4), "abc…");
}

#[test]
fn distinguishes_failure_to_enqueue_from_losing_confirmation_after_enqueue() {
    let runtime = Runtime::new();
    assert!(matches!(
        runtime.submit("missing", "old", "text"),
        Err(SubmitError::Rejected(_))
    ));
    let (tx, rx) = mpsc::sync_channel(1);
    drop(rx);
    let send = |reply| Action::Send {
        text: "text".into(),
        guide: None,
        task_id: None,
        reply,
    };
    assert!(matches!(deliver(&tx, send), Err(SubmitError::Rejected(_))));
    let (tx, rx) = mpsc::sync_channel(1);
    let disconnect = thread::spawn(move || {
        drop(rx.recv().unwrap());
    });
    assert!(matches!(deliver(&tx, send), Err(SubmitError::Uncertain(_))));
    disconnect.join().unwrap();
}

impl Runtime {
    pub(crate) fn launch_fixture(
        &self,
        session: &str,
        run: &str,
        checkout: &Path,
        sink: Sink,
    ) -> Result<(), String> {
        use std::process::{Command, Stdio};
        let mut cmd = Command::new("node");
        cmd.args(["-e", include_str!("fixture.cjs")])
            .current_dir(checkout)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        self.launch(session, run, checkout, cmd, sink, None)
    }
}

#[test]
#[ignore = "requires Node.js for an offline, two-process provider fixture"]
fn two_private_stdio_processes_share_a_checkout_and_resume_independently() {
    let checkout = tempfile::tempdir().unwrap();
    let runtime = Runtime::new();
    let start = |session, run| {
        let (tx, rx) = mpsc::channel();
        runtime
            .launch_fixture(
                session,
                run,
                checkout.path(),
                Arc::new(move |event| {
                    let _ = tx.send(event);
                }),
            )
            .unwrap();
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(10)).unwrap(),
            RunEvent::Status("ready".into())
        );
        rx
    };
    let a = start("session-a", "run-a");
    let b = start("session-b", "run-b");
    for (session, run, events) in [("session-a", "run-a", &a), ("session-b", "run-b", &b)] {
        runtime.send(session, run, "test the working copy").unwrap();
        let mut saw_approval = false;
        loop {
            match events.recv_timeout(Duration::from_secs(5)).unwrap() {
                RunEvent::Approval { key, detail, .. } => {
                    assert_eq!(key, "7");
                    assert!(detail.contains("cargo test"));
                    saw_approval = true;
                }
                RunEvent::Status(s) if s == "waiting" => break,
                _ => {}
            }
        }
        assert!(saw_approval);
    }
    assert!(runtime.answer("session-b", "run-a", "7", true).is_err());
    runtime.answer("session-a", "run-a", "7", true).unwrap();
    let until_review = |events: &mpsc::Receiver<RunEvent>, expected| {
        let mut got_reply = false;
        let mut resolved = false;
        loop {
            match events.recv_timeout(Duration::from_secs(5)).unwrap() {
                RunEvent::Resolved { key } if key == "7" => resolved = true,
                RunEvent::Text { role, body } if role == "agent" && body == expected => {
                    got_reply = true
                }
                RunEvent::Status(s) if s == "review" => break,
                _ => {}
            }
        }
        assert!(got_reply && resolved);
    };
    until_review(&a, "Fixture received accept");
    assert!(b.try_recv().is_err());
    assert!(runtime.answer("session-a", "run-a", "7", true).is_err());
    runtime.answer("session-b", "run-b", "7", false).unwrap();
    until_review(&b, "Fixture received decline");
    runtime.stop("session-a", "run-a").unwrap();
    runtime.stop("session-b", "run-b").unwrap();
    assert!(runtime.send("session-a", "run-a", "stale request").is_err());
}

// Opt in explicitly on a machine with Codex CLI installed. Uses an empty temporary provider
// profile and private stdio. No thread or model turn is created by this handshake.
#[test]
#[ignore = "requires an installed Codex CLI"]
fn installed_cli_negotiates_private_stdio() {
    let temp = tempfile::tempdir().unwrap();
    let mut cmd = process::command(
        temp.path(),
        &temp.path().join("board.sqlite3"),
        "check-session",
        "check-run",
    )
    .unwrap();
    cmd.env("CODEX_HOME", temp.path())
        .env_remove("OPENAI_API_KEY")
        .env_remove("CODEX_API_KEY");
    let mut child = cmd.spawn().unwrap();
    let mut input = child.stdin.take().unwrap();
    let stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let owned = Process::new(child);
    let _drain = thread::spawn(move || io::copy(&mut stderr, &mut io::sink()));
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = Vec::new();
        while matches!(read_frame(&mut reader, &mut line, MAX_FRAME), Ok(true)) {
            if let Ok(data) = serde_json::from_slice::<Value>(&line) {
                if data["id"] == "hello" {
                    let _ = tx.send(data);
                    break;
                }
            }
        }
    });
    writeln!(input,"{}",json!({"id":"hello","method":"initialize","params":{"clientInfo":{"name":"century_test","version":"0.1"}}})).unwrap();
    input.flush().unwrap();
    let response = rx.recv_timeout(Duration::from_secs(20));
    drop(input);
    owned.terminate();
    assert!(response.unwrap()["result"]["userAgent"].is_string());
}

/// Codex 0.17x ignores the legacy writable_roots flag, so the board folder rides on each turn's
/// sandboxPolicy (KJ, 2026-12-14: `century-board` failed with "attempt to write a readonly
/// database" inside a managed Codex session).
fn board_fixture(sandbox: Value) -> Fixture {
    let wire = Wire::default();
    let events = Arc::new(Mutex::new(Vec::new()));
    let event_log = events.clone();
    let mut driver = Driver::new(
        wire.clone(),
        Path::new("sample"),
        Arc::new(move |event| event_log.lock().unwrap().push(event)),
    )
    .with_board_root(Some("/Users/kj/Library/Application Support/Century".into()));
    driver.initialize().unwrap();
    driver
        .receive(json!({"id":"century/initialize","result":{"userAgent":"mock"}}))
        .unwrap();
    driver
        .receive(json!({"id":"century/thread","result":{"thread":{"id":"thread-a"},"sandbox":sandbox}}))
        .unwrap();
    Fixture { driver, wire, events }
}

#[test]
fn a_workspace_write_turn_adds_the_board_folder_to_the_sandbox() {
    let mut fixture = board_fixture(json!({"type":"workspaceWrite","writableRoots":["/extra"],"networkAccess":false}));
    fixture.driver.send("Post on the board.").unwrap();
    let turn = fixture.frames().pop().unwrap();
    assert_eq!(turn["method"], "turn/start");
    assert_eq!(turn["params"]["sandboxPolicy"]["type"], "workspaceWrite");
    assert_eq!(
        turn["params"]["sandboxPolicy"]["writableRoots"],
        json!(["/extra", "/Users/kj/Library/Application Support/Century"])
    );
    assert_eq!(turn["params"]["sandboxPolicy"]["networkAccess"], false);
}

#[test]
fn other_sandboxes_are_left_to_codex() {
    for sandbox in [json!({"type":"readOnly"}), json!({"type":"dangerFullAccess"}), Value::Null,
        json!({"type":"workspaceWrite","writableRoots":["/Users/kj/Library/Application Support/Century"]})] {
        let mut fixture = board_fixture(sandbox);
        fixture.driver.send("Post on the board.").unwrap();
        assert!(fixture.frames().pop().unwrap()["params"].get("sandboxPolicy").is_none());
    }
}

#[test]
fn an_escalation_offering_cancel_instead_of_decline_is_shown_and_answered_with_cancel() {
    let mut fixture = Fixture::new("thread-a");
    fixture.start_turn("turn-a");
    fixture
        .driver
        .receive(json!({"id":7,"method":"item/commandExecution/requestApproval","params":{
            "threadId":"thread-a","turnId":"turn-a","itemId":"cmd","command":"century-board thread T",
            "availableDecisions":["accept",{"acceptWithExecpolicyAmendment":{"execpolicy_amendment":["century-board"]}},"cancel"]}}))
        .unwrap();
    let key = fixture
        .events
        .lock()
        .unwrap()
        .iter()
        .find_map(|e| match e {
            RunEvent::Approval { key, .. } => Some(key.clone()),
            _ => None,
        })
        .expect("the request becomes a card");
    fixture.driver.answer(&key, false).unwrap();
    let answer = fixture.frames().pop().unwrap();
    assert_eq!(answer["id"], 7);
    assert_eq!(answer["result"]["decision"], "cancel");
}
