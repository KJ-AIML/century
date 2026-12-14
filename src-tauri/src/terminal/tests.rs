use super::*;

#[test]
fn reads_evicted_bytes_in_bounded_batches_and_preserves_split_utf8() {
    let mut output = Output::default();
    let stream: Vec<_> = (0..OUTPUT_HISTORY + 23).map(|i| (i % 251) as u8).collect();
    output.append(&stream);
    let first = output.read(0).unwrap();
    assert_eq!(first["truncated"], true);
    assert_eq!(first["next"], (23 + READ_BATCH) as u64);
    assert_eq!(
        STANDARD.decode(first["data"].as_str().unwrap()).unwrap(),
        stream[23..23 + READ_BATCH]
    );
    let end = output.end;
    let bytes = "🍊".as_bytes();
    output.append(&bytes[..2]);
    let left = output.read(end).unwrap();
    assert_eq!(
        STANDARD.decode(left["data"].as_str().unwrap()).unwrap(),
        bytes[..2]
    );
    output.append(&bytes[2..]);
    output.eof = true;
    assert_eq!(output.read(23).unwrap()["exited"], false);
    let right = output.read(left["next"].as_u64().unwrap()).unwrap();
    assert_eq!(
        STANDARD.decode(right["data"].as_str().unwrap()).unwrap(),
        bytes[2..]
    );
    assert_eq!(right["exited"], true);
    assert!(output.read(output.end + 1).is_err());
}

#[test]
fn strips_ansi_and_detects_interactive_attention_without_false_positives() {
    let raw = b"\x1b]0;Claude Code\x07\x1b[33mDo you want to run \x1b[1mnpm test\x1b[0m?\r\n\x1b[32m> 1. Yes\x1b[0m\r\n  2. No\r\n";
    let plain = strip_ansi(raw);
    assert!(plain.contains("Do you want to run npm test?"));
    assert!(!plain.contains("\x1b"));

    // Positive detections across Claude / Agy / Grok / PowerShell patterns.
    assert!(detect_attention(&plain).unwrap().contains("Do you want to run npm test?"));
    assert!(detect_attention("Tool request: bash\nAllow once  |  Allow always  |  Deny").is_some());
    assert!(detect_attention("Overwrite existing file? [y/N]").is_some());
    assert!(detect_attention("Proceed with deployment? (yes/no)").is_some());
    assert!(detect_attention("Press Enter to continue...").is_some());
    // Codex in a terminal: its first-run folder trust prompt and its command approval menu.
    let trust = detect_attention(include_str!("fixtures/codex-trust.txt")).unwrap();
    assert!(trust.starts_with("Do you trust the contents of this directory?"), "{trust}");
    let approval = detect_attention(include_str!("fixtures/codex-cli.txt")).unwrap();
    assert!(!approval.is_empty(), "{approval}");

    // Zero false positives on ordinary build, test, git output, or echoed commands that returned to an idle shell prompt.
    assert!(detect_attention("   Compiling century v0.8.1\ntest result: ok. 72 passed; 0 failed").is_none());
    assert!(detect_attention("PS C:\\work\\century> git status\nnothing to commit, working tree clean").is_none());
    assert!(detect_attention("1. Install dependencies\n2. Build release binary").is_none());
    assert!(detect_attention("Allow once | Allow always\nPS C:\\work\\century>").is_none());
    // ConPTY cursor-positioning CSI breaks repainted lines cleanly instead of mashing them together.
    let repainted = strip_ansi(b"\x1b[1;1HLine one\x1b[2;1HDo you want to proceed? (y/n)");
    assert_eq!(detect_attention(&repainted).as_deref(), Some("Do you want to proceed? (y/n)"));
}

#[test]
fn output_signal_tracks_working_unread_attention_and_input_reset() {
    let mut output = Output::default();
    let base = Instant::now();
    // Initial empty terminal is connected with no unread bytes.
    assert_eq!(output.signal(base)["state"], "connected");
    assert_eq!(output.signal(base)["unread"], false);

    // Writing visible prompt output marks working + unread immediately.
    output.append(b"\x1b[36mDo you want to allow this command? (y/n)\x1b[0m\r\n");
    let now = Instant::now();
    let s1 = output.signal(now);
    assert_eq!(s1["state"], "working");
    assert_eq!(s1["unread"], true);
    assert!(s1["hint"].is_null(), "never alert mid-stream while working");

    // Once output settles beyond WORKING_WINDOW, the prompt surfaces as attention.
    let settled = now + WORKING_WINDOW + Duration::from_millis(200);
    let s2 = output.signal(settled);
    assert_eq!(s2["state"], "attention");
    assert!(s2["hint"].as_str().unwrap().contains("Do you want to allow this command?"));

    // Reading catches up unread; sending keyboard input clears the attention state.
    let _ = output.read(0).unwrap();
    assert_eq!(output.signal(settled)["unread"], false);
    output.mark_input();
    let s3 = output.signal(settled);
    assert_eq!(s3["state"], "connected");
    assert!(s3["hint"].is_null());
}

#[cfg(windows)]
mod conpty {
    use super::*;
    use crate::{controller::Controller, store::Store};
    use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::{Duration, Instant};
    use windows_sys::Win32::Foundation::{WAIT_OBJECT_0, WAIT_TIMEOUT};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };

    struct Client {
        id: String,
        cursor: u64,
        bytes: Vec<u8>,
        exited: bool,
    }

    impl Client {
        fn open(core: &Controller, task: &str) -> Self {
            let opened = core
                .dispatch(
                    "terminal.open",
                    json!({"taskId":task,"cols":215,"rows":37,"path":"C:\\"}),
                )
                .unwrap();
            assert_eq!(opened["taskId"], task);
            Self {
                id: opened["terminalId"].as_str().unwrap().into(),
                cursor: 0,
                bytes: Vec::new(),
                exited: false,
            }
        }

        fn send(&self, core: &Controller, input: &str) {
            core.dispatch("terminal.write", json!({"terminalId":self.id,"data":input}))
                .unwrap();
        }

        fn wait(&mut self, core: &Controller, needle: &str, exit: bool) -> String {
            let limit = Instant::now() + Duration::from_secs(18);
            loop {
                let reply = core
                    .dispatch(
                        "terminal.read",
                        json!({"terminalId":self.id,"after":self.cursor}),
                    )
                    .unwrap();
                assert_eq!(reply["truncated"], false);
                let chunk = STANDARD.decode(reply["data"].as_str().unwrap()).unwrap();
                self.cursor = reply["next"].as_u64().unwrap();
                let old_len = self.bytes.len();
                self.bytes.extend_from_slice(&chunk);
                self.exited = reply["exited"].as_bool().unwrap();
                // This fixture stands in for xterm's normal response to a cursor-position query.
                if !self.exited
                    && self.bytes[old_len.saturating_sub(3)..]
                        .windows(4)
                        .any(|part| part == b"\x1b[6n")
                {
                    self.send(core, "\x1b[1;1R");
                }
                let transcript = String::from_utf8_lossy(&self.bytes);
                if transcript.contains(needle) && (!exit || self.exited) {
                    return transcript.into_owned();
                }
                assert!(
                    Instant::now() < limit && !self.exited,
                    "Missing {needle:?}; exited={}: {transcript:?}",
                    self.exited
                );
                std::thread::sleep(Duration::from_millis(30));
            }
        }
    }

    #[test]
    fn real_powershell_tasks_keep_folders_input_size_and_descendants_separate() {
        let temp = tempfile::tempdir().unwrap();
        let db = temp.path().join("isolated board.sqlite");
        let changes = Arc::new(AtomicUsize::new(0));
        let events = changes.clone();
        let core = Controller::new(
            Store::open(&db).unwrap(),
            db.clone(),
            Arc::new(move || {
                events.fetch_add(1, Ordering::Relaxed);
            }),
        )
        .unwrap();
        let make_task = |name: &str| {
            let path = temp.path().join(name);
            std::fs::create_dir(&path).unwrap();
            let project = core
                .dispatch("workspace.create", json!({"path":path,"name":name}))
                .unwrap();
            let task = core
                .dispatch(
                    "task.create",
                    json!({"workspaceId":project["id"],"title":name}),
                )
                .unwrap();
            task["id"].as_str().unwrap().to_owned()
        };
        let left_task = make_task("folder one");
        let right_task = make_task("folder-สอง");
        let missing_task = make_task("folder removed during test");
        std::fs::remove_dir(temp.path().join("folder removed during test")).unwrap();
        let before = changes.load(Ordering::Relaxed);
        assert!(core
            .dispatch(
                "terminal.open",
                json!({"taskId":missing_task,"cols":80,"rows":24})
            )
            .is_err());
        assert!(core
            .dispatch(
                "terminal.open",
                json!({"taskId":"sample-retry","cols":80,"rows":24})
            )
            .is_err());
        assert!(core
            .dispatch(
                "terminal.open",
                json!({"taskId":"unknown-task","cols":80,"rows":24})
            )
            .is_err());
        let mut left = Client::open(&core, &left_task);
        let mut right = Client::open(&core, &right_task);
        assert_ne!(left.id, right.id);
        assert_eq!(left.id, Client::open(&core, &left_task).id);
        // ConPTY can position the cursor after the prompt with a VT sequence.
        left.wait(&core, "folder one>", false);
        right.wait(&core, "folder-สอง>", false);
        for shell in [&left, &right] {
            shell.send(
                &core,
                "if(Get-Module PSReadLine){ Set-PSReadLineOption -HistorySaveStyle SaveNothing }\r",
            );
        }
        let where_am_i = "Write-Output ('PTY-' + 'CWD=' + (Get-Item (Get-Location)).Name)\r";
        left.send(&core, where_am_i);
        right.send(&core, where_am_i);
        left.wait(&core, "PTY-CWD=folder one", false);
        right.wait(&core, "PTY-CWD=folder-สอง", false);
        // Verify every input code unit independently of how conhost paints combining marks.
        right.send(&core, "Write-Output ('KEY-' + 'IN=' + (('พร้อม'.ToCharArray() | ForEach-Object { [int]$_ }) -join ','))\r");
        let code_units = "พร้อม"
            .encode_utf16()
            .map(|c| c.to_string())
            .collect::<Vec<_>>()
            .join(",");
        right.wait(&core, &format!("KEY-IN={code_units}"), false);
        right.send(&core,"Write-Output ('READ-'+'READY'); $entered=[Console]::ReadLine(); Write-Output ('READ-'+'UNITS='+(($entered.ToCharArray() | ForEach-Object { [int]$_ }) -join ','))\r");
        right.wait(&core, "READ-READY", false);
        right.send(&core, "พร้อม🍊\r");
        let cooked_units = "พร้อม🍊"
            .encode_utf16()
            .map(|c| c.to_string())
            .collect::<Vec<_>>()
            .join(",");
        right.wait(&core, &format!("READ-UNITS={cooked_units}"), false);

        core.dispatch(
            "terminal.resize",
            json!({"terminalId":left.id,"cols":117,"rows":29}),
        )
        .unwrap();
        left.send(&core, "Write-Output ('SIZE-' + 'NOW=' + [Console]::WindowWidth + 'x' + [Console]::WindowHeight)\r");
        left.wait(&core, "SIZE-NOW=117x29", false);
        right.send(&core, "Write-Output ('SIZE-' + 'NOW=' + [Console]::WindowWidth + 'x' + [Console]::WindowHeight)\r");
        right.wait(&core, "SIZE-NOW=215x37", false);

        left.send(
            &core,
            "Write-Output ('TASK-' + 'ID=' + $env:CENTURY_TASK_ID)\r",
        );
        left.wait(&core, &format!("TASK-ID={left_task}"), false);
        right.send(
            &core,
            "Write-Output ('TASK-' + 'ID=' + $env:CENTURY_TASK_ID)\r",
        );
        right.wait(&core, &format!("TASK-ID={right_task}"), false);
        left.send(
            &core,
            "Write-Output ('DB-' + 'FILE=' + $env:CENTURY_BOARD_DB)\r",
        );
        left.wait(&core, &format!("DB-FILE={}", db.display()), false);
        let exe = std::env::current_exe().unwrap();
        // The complete path can wrap, so print a Boolean comparison with the expected directory.
        let expected = exe
            .parent()
            .unwrap()
            .display()
            .to_string()
            .replace('\'', "''");
        left.send(
            &core,
            &format!(
                "Write-Output ('BIN-' + 'FIRST=' + ($env:PATH.Split(';')[0] -eq '{expected}'))\r"
            ),
        );
        left.wait(&core, "BIN-FIRST=True", false);
        left.send(&core, "Write-Output ('AGENT-' + 'EMPTY=' + (!$env:CENTURY_SESSION_ID -and !$env:CENTURY_RUN_ID))\r");
        left.wait(&core, "AGENT-EMPTY=True", false);

        left.send(&core,"$sub = Start-Process -FilePath (Get-Process -Id $PID).Path -ArgumentList '-NoProfile -Command Start-Sleep 25' -WindowStyle Hidden -PassThru\r");
        left.send(
            &core,
            "Write-Output ('CHILD-' + 'ID=' + $sub.Id + '-END' + '-CHILD')\r",
        );
        let transcript = left.wait(&core, "-END-CHILD", false);
        let pid = transcript
            .split("CHILD-ID=")
            .nth(1)
            .unwrap()
            .split_once("-END-CHILD")
            .unwrap()
            .0
            .parse::<u32>()
            .unwrap();
        let child = unsafe {
            let handle = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
            assert!(!handle.is_null());
            OwnedHandle::from_raw_handle(handle)
        };
        assert_eq!(
            unsafe { WaitForSingleObject(child.as_raw_handle(), 0) },
            WAIT_TIMEOUT
        );
        core.dispatch("terminal.close", json!({"terminalId":left.id}))
            .unwrap();
        assert_eq!(
            unsafe { WaitForSingleObject(child.as_raw_handle(), 3000) },
            WAIT_OBJECT_0
        );
        assert!(core
            .dispatch(
                "terminal.write",
                json!({"terminalId":left.id,"data":"stale"})
            )
            .is_err());
        right.send(&core, "Write-Output ('FINAL-' + 'RIGHT'); exit\r");
        let right_out = right.wait(&core, "FINAL-RIGHT", true);
        assert!(!right_out.contains("CHILD-ID="));
        let reopened = Client::open(&core, &right_task);
        assert_ne!(right.id, reopened.id);
        assert!(core
            .dispatch("terminal.close", json!({"terminalId":right.id}))
            .is_err());
        core.shutdown();
        assert!(core
            .dispatch("terminal.read", json!({"terminalId":reopened.id,"after":0}))
            .is_err());
        assert_eq!(changes.load(Ordering::Relaxed), before);
    }
}

#[cfg(unix)]
mod pty {
    use super::*;
    use crate::{controller::Controller, store::Store};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::{Duration, Instant};

    struct Client {
        id: String,
        cursor: u64,
        bytes: Vec<u8>,
        exited: bool,
    }

    impl Client {
        fn open(core: &Controller, task: &str) -> Self {
            let opened = core
                .dispatch(
                    "terminal.open",
                    json!({"taskId":task,"cols":140,"rows":34}),
                )
                .unwrap();
            assert_eq!(opened["taskId"], task);
            Self {
                id: opened["terminalId"].as_str().unwrap().into(),
                cursor: 0,
                bytes: Vec::new(),
                exited: false,
            }
        }

        fn send(&self, core: &Controller, input: &str) {
            core.dispatch("terminal.write", json!({"terminalId":self.id,"data":input}))
                .unwrap();
        }

        fn wait(&mut self, core: &Controller, needle: &str, exit: bool) -> String {
            let limit = Instant::now() + Duration::from_secs(15);
            loop {
                let reply = core
                    .dispatch(
                        "terminal.read",
                        json!({"terminalId":self.id,"after":self.cursor}),
                    )
                    .unwrap();
                assert_eq!(reply["truncated"], false);
                let chunk = STANDARD.decode(reply["data"].as_str().unwrap()).unwrap();
                self.cursor = reply["next"].as_u64().unwrap();
                self.bytes.extend_from_slice(&chunk);
                self.exited = reply["exited"].as_bool().unwrap();
                let transcript = String::from_utf8_lossy(&self.bytes);
                if transcript.contains(needle) && (!exit || self.exited) {
                    return transcript.into_owned();
                }
                assert!(
                    Instant::now() < limit && !self.exited,
                    "Missing {needle:?}; exited={}: {transcript:?}",
                    self.exited
                );
                std::thread::sleep(Duration::from_millis(25));
            }
        }
    }

    #[test]
    fn real_posix_pty_tasks_keep_folders_input_size_and_descendants_separate() {
        let temp = tempfile::tempdir().unwrap();
        let db = temp.path().join("isolated board.sqlite");
        let changes = Arc::new(AtomicUsize::new(0));
        let events = changes.clone();
        let core = Controller::new(
            Store::open(&db).unwrap(),
            db.clone(),
            Arc::new(move || {
                events.fetch_add(1, Ordering::Relaxed);
            }),
        )
        .unwrap();
        let make_task = |name: &str| {
            let path = temp.path().join(name);
            std::fs::create_dir(&path).unwrap();
            let project = core
                .dispatch("workspace.create", json!({"path":path,"name":name}))
                .unwrap();
            let task = core
                .dispatch(
                    "task.create",
                    json!({"workspaceId":project["id"],"title":name}),
                )
                .unwrap();
            task["id"].as_str().unwrap().to_owned()
        };
        let left_task = make_task("folder one");
        let right_task = make_task("folder-สอง");
        let missing_task = make_task("folder removed during test");
        std::fs::remove_dir(temp.path().join("folder removed during test")).unwrap();
        let before = changes.load(Ordering::Relaxed);
        assert!(core
            .dispatch("terminal.open", json!({"taskId":missing_task,"cols":80,"rows":24}))
            .is_err());
        assert!(core
            .dispatch("terminal.open", json!({"taskId":"sample-retry","cols":80,"rows":24}))
            .is_err());
        assert!(core
            .dispatch("terminal.open", json!({"taskId":"unknown-task","cols":80,"rows":24}))
            .is_err());

        let mut left = Client::open(&core, &left_task);
        let mut right = Client::open(&core, &right_task);
        assert_ne!(left.id, right.id);
        assert_eq!(left.id, Client::open(&core, &left_task).id);

        left.send(&core, "printf 'PTY-CWD=%s TASK=%s SID=%s RID=%s\\n' \"$(basename \"$PWD\")\" \"$CENTURY_TASK_ID\" \"${CENTURY_SESSION_ID:-none}\" \"${CENTURY_RUN_ID:-none}\"\n");
        right.send(&core, "printf 'PTY-CWD=%s UTF8=%s\\n' \"$(basename \"$PWD\")\" 'พร้อม🍊'\n");
        left.wait(&core, &format!("PTY-CWD=folder one TASK={left_task} SID=none RID=none"), false);
        right.wait(&core, "PTY-CWD=folder-สอง UTF8=พร้อม🍊", false);

        core.dispatch(
            "terminal.resize",
            json!({"terminalId":left.id,"cols":92,"rows":28}),
        )
        .unwrap();
        left.send(&core, "printf 'PTY-SIZE=%s\\n' \"$(stty size)\"\n");
        left.wait(&core, "PTY-SIZE=28 92", false);

        // Spawn a background descendant in left's process group and ensure close tears it down.
        // A space after $! avoids history expansion in interactive macOS Bash.
        // Split the sentinel so the echoed command cannot satisfy the wait.
        left.send(&core, "sleep 60 & printf 'CH%s=%s:%s%s\\n' 'ILD' $! 'END-' 'CHILD'\n");
        let out = left.wait(&core, ":END-CHILD", false);
        let pid = out
            .rsplit("CHILD=")
            .next()
            .unwrap()
            .split(":END-CHILD")
            .next()
            .unwrap()
            .trim()
            .parse::<libc::pid_t>()
            .unwrap();
        assert_eq!(unsafe { libc::kill(pid, 0) }, 0);

        core.dispatch("terminal.close", json!({"terminalId":left.id}))
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(3);
        while Instant::now() < deadline && unsafe { libc::kill(pid, 0) } == 0 {
            std::thread::sleep(Duration::from_millis(25));
        }
        assert_ne!(unsafe { libc::kill(pid, 0) }, 0, "descendant process {pid} should be gone");

        assert!(core
            .dispatch("terminal.write", json!({"terminalId":left.id,"data":"stale"}))
            .is_err());

        right.send(&core, "printf 'FINAL-RIGHT\\n'; exit 0\n");
        let right_out = right.wait(&core, "FINAL-RIGHT", true);
        assert!(!right_out.contains("CHILD-ID="));

        let reopened = Client::open(&core, &right_task);
        assert_ne!(right.id, reopened.id);
        assert!(core
            .dispatch("terminal.close", json!({"terminalId":right.id}))
            .is_err());
        core.shutdown();
        assert!(core
            .dispatch("terminal.read", json!({"terminalId":reopened.id,"after":0}))
            .is_err());
        assert_eq!(changes.load(Ordering::Relaxed), before);
    }
}

#[test]
fn answers_terminal_queries_only_while_no_viewer_reads_the_terminal() {
    let mut output = Output { respond: true, ..Output::default() };
    // Nobody watching: the queries are answered (CPR at the cursor) and not stored.
    let answers = output.append(b"ab\x1b[6n\x1b[c\x1b]11;?\x07cd");
    assert_eq!(answers, b"\x1b[1;3R\x1b[?1;2c\x1b]11;rgb:0f0f/0f0f/1010\x07");
    assert_eq!(STANDARD.decode(output.read(0).unwrap()["data"].as_str().unwrap()).unwrap(), b"abcd");
    // The window just read it: xterm.js answers, so the query stays in the output for it.
    let end = output.end;
    assert!(output.append(b"\x1b[6n").is_empty());
    assert_eq!(STANDARD.decode(output.read(end).unwrap()["data"].as_str().unwrap()).unwrap(), b"\x1b[6n");
    // The window stopped reading a while ago: answered here again.
    output.last_read_at = Some(Instant::now() - reply::VIEWER_WINDOW - Duration::from_millis(10));
    assert_eq!(output.append(b"\x1b[>0q"), b"\x1bP>|xterm.js(6.0.0)\x1b\\");
    // Windows (ConPTY answers): stored as is, never answered here.
    let mut conpty = Output::default();
    assert!(conpty.append(b"\x1b[6n").is_empty());
    assert_eq!(conpty.end, 4);
}
