use super::*;
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::thread;
use std::time::Duration;

#[test]
fn a_full_queue_preserves_paste_order_and_a_busy_native_pipe_closes() {
    let temp = tempfile::tempdir().unwrap();
    let shell = Arc::new(
        Shell::start(
            temp.path(),
            &temp.path().join("board.sqlite"),
            &Program::Shell {
                task: "paste-card".into(),
            },
            Dimensions { cols: 80, rows: 24 },
            Arc::new(Mutex::new(Output::default())),
        )
        .unwrap(),
    );
    // Pause the native writer behind a one-slot queue to reproduce a full queue deterministically.
    let (gate, paused) = sync_channel(1);
    let native = {
        let mut live = shell.control.0.lock().unwrap();
        std::mem::replace(&mut live.as_mut().unwrap().input, gate)
    };
    let chunks: [&[u8]; 4] = [b"Write-Output (", b"'PASTE-'", b" + 'COMPLETE'", b")\r"];
    shell.write(chunks[0]).unwrap();
    let writer = shell.clone();
    let (started, waiting) = channel();
    let (done, completed) = channel();
    let paste = thread::spawn(move || {
        started.send(()).unwrap();
        let result: Result<(), String> =
            chunks[1..].iter().try_for_each(|chunk| writer.write(chunk));
        done.send(result).unwrap();
    });
    let deadline = Duration::from_secs(8);
    waiting.recv_timeout(deadline).unwrap();
    assert_eq!(
        completed.recv_timeout(Duration::from_millis(100)),
        Err(RecvTimeoutError::Timeout)
    );
    assert!(
        shell.control.0.try_lock().is_ok(),
        "A paste must leave control available."
    );
    for expected in chunks {
        let received = paused.recv_timeout(deadline).unwrap();
        assert_eq!(received, expected);
        native.send(received).unwrap();
    }
    completed.recv_timeout(deadline).unwrap().unwrap();
    paste.join().unwrap();
    shell.control.0.lock().unwrap().as_mut().unwrap().input = native;

    // Exercise a real pipe while application input is in flight. Spaces/backspaces leave
    // no runnable command. Closing must release both the IPC sender and the native writer.
    let writer = shell.clone();
    let (started, waiting) = channel();
    let (done, written) = channel();
    let load = thread::spawn(move || {
        let keys = b" \x08".repeat(32 * 1024);
        writer.write(&keys).unwrap();
        started.send(()).unwrap();
        for _ in 0..128 {
            if writer.write(&keys).is_err() {
                break;
            }
        }
        done.send(()).unwrap();
    });
    waiting.recv_timeout(deadline).unwrap();
    thread::sleep(Duration::from_millis(25));
    let closer = shell.clone();
    let (done, closed) = channel();
    let close = thread::spawn(move || {
        closer.close();
        done.send(()).unwrap();
    });
    written
        .recv_timeout(deadline)
        .expect("A pending paste outlived terminal close.");
    closed
        .recv_timeout(deadline)
        .expect("Closing waited indefinitely for the pipe.");
    assert!(shell.write(b"late").is_err());
    close.join().unwrap();
    load.join().unwrap();
}

#[test]
fn an_in_app_agent_runs_as_its_session_not_as_a_card_shell() {
    let temp = tempfile::tempdir().unwrap();
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    let app = wide(powershell().unwrap().to_str().unwrap());
    let args = wide(
        r#"powershell.exe -NoLogo -NoProfile -Command "Write-Output ('ID=' + $env:CENTURY_SESSION_ID + '|RUN=' + $env:CENTURY_RUN_ID + '|TASK=' + $env:CENTURY_TASK_ID + '|')""#,
    );
    let output = Arc::new(Mutex::new(Output::default()));
    let shell = Shell::start(
        temp.path(),
        &temp.path().join("board.sqlite"),
        &Program::Agent {
            app,
            args,
            session: "session-7".into(),
            run: "run-3".into(),
        },
        Dimensions {
            cols: 120,
            rows: 24,
        },
        output.clone(),
    )
    .unwrap();
    let deadline = std::time::Instant::now() + Duration::from_secs(15);
    let text = loop {
        let out = output.lock().unwrap();
        let text =
            String::from_utf8_lossy(&out.bytes.iter().copied().collect::<Vec<_>>()).into_owned();
        if out.eof || text.contains("TASK=|") || std::time::Instant::now() > deadline {
            break text;
        }
        drop(out);
        thread::sleep(Duration::from_millis(100));
    };
    shell.close();
    assert!(text.contains("ID=session-7|RUN=run-3|TASK=|"), "{text}");
}
