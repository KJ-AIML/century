//! Windowless Century backend for the real-use E2E harness (`tests/e2e-real/run.mjs`).
//!
//! Serves the exact `dispatch(op, payload)` routing the desktop window uses over a loopback
//! HTTP endpoint, so a test (or a headless browser running `ui/`) can drive a real device.
//! It refuses to start without an explicit absolute `CENTURY_DB`, so it never opens the
//! owner's real board.
use century_app::headless::{AutostartTiming, CareTiming, Headless};
#[path = "../e2e_host/vault.rs"]
mod vault;
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

const BODY_LIMIT: usize = 8 * 1024 * 1024;

fn main() {
    if let Err(error) = serve() {
        eprintln!("century-e2e-host: {error}");
        std::process::exit(1);
    }
}

fn serve() -> Result<(), String> {
    let db = std::env::var_os("CENTURY_DB")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .ok_or("Set CENTURY_DB to an absolute path of a throwaway board.")?;
    vault::install();
    let changes = Arc::new(AtomicU64::new(0));
    let counter = changes.clone();
    let mut desktop = Headless::open(
        &db,
        Arc::new(move || {
            counter.fetch_add(1, Ordering::Relaxed);
        }),
    )?;
    if let Ok(origin) = std::env::var("CENTURY_E2E_RELAY_ORIGIN") {
        let ca = std::env::var_os("NODE_EXTRA_CA_CERTS").ok_or("Missing fixture certificate")?;
        desktop.pin_fixture(&origin, &std::fs::read(ca).map_err(|e| e.to_string())?)?;
    }
    let desktop = Arc::new(desktop);
    let port: u16 = std::env::var("CENTURY_E2E_PORT")
        .ok()
        .and_then(|p| p.parse().ok())
        .unwrap_or(0);
    // Auto-resume (controller/autostart.rs) only from the harness's fixture folder, so a
    // restarted device never starts a real provider CLI.
    if let Some(root) = autostart_root() {
        desktop.resume_agents(AutostartTiming {
            delay: Duration::from_millis(300),
            gap: Duration::from_millis(300),
            settle: Duration::from_secs(4),
            backoff: Duration::from_millis(500),
            tries: 3,
            exe_root: Some(root),
        });
    }
    // Context care on a fast clock, so a test sees "context full" within a second.
    desktop.start_context_care(CareTiming { tick: Duration::from_millis(400), settled: Duration::from_millis(800) });
    let listener = TcpListener::bind(("127.0.0.1", port)).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    println!("LISTENING {port}");
    let _ = std::io::stdout().flush();
    for stream in listener.incoming().flatten() {
        let desktop = desktop.clone();
        let changes = changes.clone();
        std::thread::spawn(move || {
            if let Ok(true) = handle(stream, &desktop, &changes) {
                desktop.shutdown();
                std::process::exit(0);
            }
        });
    }
    Ok(())
}

/// Returns `Ok(true)` when the client asked the host to stop.
fn handle(mut stream: TcpStream, desktop: &Headless, changes: &AtomicU64) -> Result<bool, String> {
    let mut reader = BufReader::new(stream.try_clone().map_err(|e| e.to_string())?);
    let mut request_line = String::new();
    reader.read_line(&mut request_line).map_err(|e| e.to_string())?;
    let mut length = 0usize;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).map_err(|e| e.to_string())? == 0 || line == "\r\n" {
            break;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("content-length") {
                length = value.trim().parse().map_err(|_| "Bad content-length.")?;
            }
        }
    }
    if length > BODY_LIMIT {
        return reply(&mut stream, 413, &json!({"ok":false,"error":"Request too large."}))
            .map(|_| false);
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body).map_err(|e| e.to_string())?;
    let mut parts = request_line.split_whitespace();
    let (method, path) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    match (method, path) {
        ("GET", "/health") => reply(&mut stream, 200, &json!({"ok":true})).map(|_| false),
        ("GET", "/changes") => reply(
            &mut stream,
            200,
            &json!({"changes": changes.load(Ordering::Relaxed)}),
        )
        .map(|_| false),
        ("POST", "/shutdown") => reply(&mut stream, 200, &json!({"ok":true})).map(|_| true),
        // A command an agent would run. The device's vault lives in this process, so a separate
        // century-board could not open the relay's key.
        ("POST", "/agent") => {
            let request: Value = serde_json::from_slice(&body).map_err(|e| e.to_string())?;
            let answer = match agent_command(&request) {
                Ok(value) => json!({"ok":true,"value":value}),
                Err(error) => json!({"ok":false,"error":error}),
            };
            reply(&mut stream, 200, &answer).map(|_| false)
        }
        ("POST", "/invoke") => {
            let request: Value = serde_json::from_slice(&body).map_err(|e| e.to_string())?;
            let op = request["op"].as_str().unwrap_or_default().to_owned();
            let payload = match request.get("payload") {
                Some(Value::Null) | None => json!({}),
                Some(value) => value.clone(),
            };
            let answer = match blocked(&op, &payload).map_or_else(|| desktop.dispatch(&op, payload), Err) {
                Ok(value) => json!({"ok":true,"value":value}),
                Err(error) => json!({"ok":false,"error":error}),
            };
            reply(&mut stream, 200, &answer).map(|_| false)
        }
        _ => reply(&mut stream, 404, &json!({"ok":false,"error":"Not found."})).map(|_| false),
    }
}

/// `{sessionId, args}`: the century-board commands that talk to the relay, as that agent.
fn agent_command(request: &Value) -> Result<Value, String> {
    let db = std::env::var_os("CENTURY_DB").map(PathBuf::from).ok_or("Missing CENTURY_DB.")?;
    let session = request["sessionId"].as_str().ok_or("Missing sessionId.")?;
    let args: Vec<String> = serde_json::from_value(request["args"].clone()).map_err(|e| e.to_string())?;
    let (op, rest) = args.split_first().ok_or("Missing args.")?;
    if op == "card-add" {
        let flag = |name: &str| rest.iter().position(|a| a == name).and_then(|i| rest.get(i + 1));
        let card = json!({"title": flag("--title"), "goal": flag("--goal"), "stage": flag("--stage")});
        let project = rest.first().ok_or("Missing the project.")?;
        return century_app::space_work::add_card(&db, project, &card, Some(session))?.ok_or_else(|| "That project is in no Space.".into());
    }
    if op == "setup" {
        let args: Vec<String> = rest.iter().cloned().chain(["--session".to_owned(), session.to_owned()]).collect();
        return century_app::setup_propose::agent_command(&db, &args);
    }
    let rest: Vec<String> = rest.iter().cloned().chain(["--session".to_owned(), session.to_owned()]).collect();
    century_app::space_work::agent_command(&db, op, &rest)
}

/// Ops that open a native dialog, Finder or a terminal window would take over the owner's
/// screen, so the headless host refuses them; the UI harness stubs their answers instead.
fn blocked(op: &str, payload: &Value) -> Option<String> {
    let dialog = matches!(
        op,
        "workspace.pick"
            | "file.pick"
            | "file.browse"
            | "file.reveal"
            | "project.reveal"
            | "desktop.memoryOpen"
            | "quotas.pickDir"
            | "insights.importUsage"
            | "insights.importClaude"
            | "desktop.teamInvite"
            | "desktop.teamJoin"
            | "desktop.voiceTyping"
    ) || (op == "insights.exportFile" && payload["path"].as_str().is_none_or(str::is_empty))
        || (matches!(op, "session.create" | "session.reopen")
            && (payload["openTerminal"] == true
                || (payload["mode"] == "managed" && !codex_stand_in())));
    dialog.then(|| format!("{op} opens a window or starts an agent; the E2E host refuses it."))
}

/// A managed Codex run may start only when the harness put a stand-in `codex` first on PATH
/// and names that folder in CENTURY_E2E_CODEX_STAND_IN (tests/blind, tests/e2e-real ux1), so
/// the real Codex CLI never runs here.
fn codex_stand_in() -> bool {
    let Some(dir) = std::env::var_os("CENTURY_E2E_CODEX_STAND_IN").map(PathBuf::from) else {
        return false;
    };
    let first = std::env::var_os("PATH")
        .and_then(|path| std::env::split_paths(&path).next());
    dir.is_absolute() && first.as_deref() == Some(dir.as_path()) && dir.join("codex").is_file()
}

/// CENTURY_E2E_AUTOSTART_BIN: an absolute fixture folder that is first on PATH.
fn autostart_root() -> Option<PathBuf> {
    let dir = std::env::var_os("CENTURY_E2E_AUTOSTART_BIN").map(PathBuf::from)?;
    let first = std::env::var_os("PATH").and_then(|path| std::env::split_paths(&path).next());
    (dir.is_absolute() && first.as_deref() == Some(dir.as_path())).then_some(dir)
}

fn reply(stream: &mut TcpStream, status: u16, body: &Value) -> Result<(), String> {
    let bytes = body.to_string();
    let head = format!(
        "HTTP/1.1 {status} OK\r\ncontent-type: application/json\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
        bytes.len()
    );
    stream
        .write_all(head.as_bytes())
        .and_then(|_| stream.write_all(bytes.as_bytes()))
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dialogs_and_agent_launches_never_reach_the_backend() {
        for op in ["workspace.pick", "file.pick", "file.browse", "file.reveal", "project.reveal", "desktop.memoryOpen", "quotas.pickDir", "desktop.teamInvite"] {
            assert!(blocked(op, &json!({})).is_some(), "{op}");
        }
        assert!(blocked("insights.exportFile", &json!({})).is_some());
        assert!(blocked("insights.exportFile", &json!({"path": "/tmp/x.md"})).is_none());
        assert!(blocked("session.create", &json!({"mode": "managed"})).is_some());
        assert!(blocked("session.create", &json!({"mode": "linked", "openTerminal": true})).is_some());
        assert!(blocked("session.create", &json!({"mode": "linked"})).is_none());
        assert!(blocked("desktop.spaceOnboard", &json!({})).is_none());
    }
}
