use century_app::{paths::database_path, store::Store};
use serde_json::{json, Value};
use std::io::{self, Read};
use std::time::{Duration, Instant};

const HELP: &str = "Century local task board

  century-board workspaces
  century-board sessions [WORKSPACE_ID]
  century-board tasks [WORKSPACE_ID]
  century-board thread TASK_ID
  century-board context TASK_ID
  century-board members TASK_ID
  century-board joined [SESSION_ID]
  century-board join TASK_ID [--session SESSION_ID]
  century-board leave TASK_ID [--session SESSION_ID]
  century-board inbox [SESSION_ID] [--after SEQ]
  century-board wait [SESSION_ID] --after SEQ [--timeout SECONDS]
  century-board post TASK_ID --kind question --to SESSION_ID --body TEXT
  century-board post TASK_ID --kind question --body TEXT
  century-board post TASK_ID --kind result --stdin
  century-board reply QUESTION_ID --body TEXT
  century-board ask TASK_ID --session SESSION_ID --for TARGET --body TEXT

Omit --to to address the task participants. Replies return to the original asker.
Use ask with --for you or the name of an external party to put a request on the project.
Use the last inbox row's seq as --after, or 0 to start. Wait returns [] at timeout (default 30 seconds).
The agent's identity comes from CENTURY_SESSION_ID or an explicit --session SESSION_ID.
The board uses the desktop database. CENTURY_BOARD_DB can select an absolute database path.";

fn main() {
    if let Err(message) = execute(std::env::args().skip(1).collect()) {
        eprintln!("{message}");
        std::process::exit(1);
    }
}

fn execute(args: Vec<String>) -> Result<(), String> {
    let op = args.first().map(String::as_str).unwrap_or("--help");
    if matches!(op, "--help" | "-h" | "help") {
        println!("{HELP}");
        return Ok(());
    }
    let db = database_path()?;
    if !db.is_file() {
        return Err("Open Century once to create this workspace board.".into());
    }
    let store = Store::open(&db)?;
    let one_id = || {
        args.get(1)
            .filter(|id| args.len() == 2 && !id.is_empty())
            .map(String::as_str)
            .ok_or_else(|| format!("Expected one identifier after {op}."))
    };
    let result = match op {
        "workspaces" | "sessions" | "tasks" => {
            if args.len() > 2 || (op == "workspaces" && args.len() > 1) {
                return Err(HELP.into());
            }
            let snapshot = store.apply("snapshot", json!({}))?;
            let mut rows = snapshot[op].as_array().cloned().unwrap_or_default();
            if let Some(ws) = args.get(1) {
                rows.retain(|v| v["workspaceId"].as_str() == Some(ws));
            }
            Value::Array(rows)
        }
        "thread" => store.apply("task.thread", json!({"taskId": one_id()?}))?,
        "context" => store.apply("task.context", json!({"taskId": one_id()?}))?,
        "members" => store.apply("task.members", json!({"taskId": one_id()?}))?,
        "joined" => {
            if args.len() > 2 {
                return Err("Supply at most one session ID after joined.".into());
            }
            store.apply(
                "session.tasks",
                json!({"sessionId": identity(args.get(1).map(String::as_str))?}),
            )?
        }
        "join" | "leave" => {
            let (task, rest) = args[1..].split_first().ok_or_else(|| HELP.to_owned())?;
            let explicit = match rest {
                [] => None,
                [flag, id] if flag == "--session" => Some(id.as_str()),
                _ => return Err(HELP.to_owned()),
            };
            store.apply(
                "task.participate",
                json!({
                    "taskId":task, "sessionId":identity(explicit)?, "joined":op == "join"
                }),
            )?
        }
        "inbox" | "wait" => read_inbox(&store, &args[1..], op == "wait")?,
        "post" | "reply" | "ask" => post(&store, &args[1..], op)?,
        _ => return Err(HELP.into()),
    };
    if let Some(text) = result.as_str() {
        println!("{text}");
    } else {
        println!(
            "{}",
            serde_json::to_string_pretty(&result).map_err(|e| e.to_string())?
        );
    }
    Ok(())
}

fn identity(explicit: Option<&str>) -> Result<String, String> {
    explicit
        .map(str::to_owned)
        .or_else(|| std::env::var("CENTURY_SESSION_ID").ok())
        .filter(|id| !id.trim().is_empty())
        .ok_or_else(|| "Supply a session ID or set CENTURY_SESSION_ID.".to_owned())
}

fn read_inbox(store: &Store, args: &[String], wait: bool) -> Result<Value, String> {
    let mut session = None;
    let mut after = None;
    let mut timeout = Duration::from_secs(30);
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--after" => {
                let seq = args
                    .next()
                    .and_then(|value| value.parse::<i64>().ok())
                    .filter(|n| *n >= 0)
                    .ok_or("--after needs a nonnegative message sequence number.")?;
                after = Some(seq);
            }
            "--timeout" if wait => {
                let seconds = args
                    .next()
                    .and_then(|value| value.parse::<u64>().ok())
                    .ok_or("--timeout needs a nonnegative number of seconds.")?;
                timeout = Duration::from_secs(seconds);
            }
            "--session" if session.is_none() => {
                session = Some(args.next().ok_or("Missing session ID.")?.as_str());
            }
            id if session.is_none() && !id.starts_with('-') => session = Some(id),
            _ => return Err(format!("Unexpected inbox argument: {arg}.")),
        }
    }
    if wait && after.is_none() {
        return Err("Pass --after with the last sequence number, or 0 to start.".into());
    }
    let mut request = json!({"sessionId":identity(session)?});
    if let Some(seq) = after {
        request["after"] = json!(seq);
    }
    let started = Instant::now();
    loop {
        let rows = store.apply("session.inbox", request.clone())?;
        let remaining = timeout.saturating_sub(started.elapsed());
        if !wait || remaining.is_zero() || rows.as_array().is_some_and(|r| !r.is_empty()) {
            return Ok(rows);
        }
        std::thread::sleep(remaining.min(Duration::from_millis(350)));
    }
}

fn post(store: &Store, args: &[String], command: &str) -> Result<Value, String> {
    let target = args.first().ok_or_else(|| HELP.to_owned())?;
    let mut author = None;
    let mut to = None;
    let mut requested_from = None;
    let mut kind = String::from("note");
    let mut body = None;
    let mut from_stdin = false;
    let mut it = args[1..].iter();
    while let Some(flag) = it.next() {
        if flag == "--stdin" {
            from_stdin = true;
            continue;
        }
        let value = it
            .next()
            .ok_or_else(|| format!("Missing value for {flag}."))?
            .clone();
        match flag.as_str() {
            "--session" => author = Some(value),
            "--to" if command == "post" => to = Some(value),
            "--kind" if command == "post" => kind = value,
            "--for" if command == "ask" => requested_from = Some(value),
            "--body" => body = Some(value),
            _ => return Err(format!("Unknown option {flag}.")),
        }
    }
    if from_stdin && body.is_some() {
        return Err("Choose one message source, --body or --stdin.".into());
    }
    if from_stdin {
        let mut input = String::new();
        io::stdin()
            .take(65537)
            .read_to_string(&mut input)
            .map_err(|e| e.to_string())?;
        if input.len() > 65536 {
            return Err("The message is too long.".into());
        }
        body = Some(input);
    }
    let session = identity(author.as_deref())?;
    let body = body.ok_or("Supply --body or --stdin.")?;
    if command == "ask" {
        let mut request = json!({"taskId":target,"sessionId":session,"label":body,
            "target":requested_from.ok_or("Use --for you or the external party's name.")?});
        if std::env::var("CENTURY_SESSION_ID").as_deref() == Ok(session.as_str()) {
            if let Ok(run) = std::env::var("CENTURY_RUN_ID") {
                request["runId"] = json!(run);
            }
        }
        return store.apply("input.create", request);
    }
    let mut request = json!({"sessionId":session,"body":body});
    if command == "reply" {
        request["replyTo"] = json!(target);
    } else {
        request["taskId"] = json!(target);
        request["kind"] = json!(kind);
        request["recipientId"] = json!(to);
    }
    store.apply("message.post", request)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ask_uses_the_requested_session_and_external_party() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("board.db")).unwrap();
        let args = [
            "sample-retry",
            "--session",
            "sample-tests",
            "--for",
            "Print studio",
            "--body",
            "Which file can we print?",
        ]
        .map(str::to_owned);
        let input = post(&store, &args, "ask").unwrap();
        assert_eq!(input["sessionId"], "sample-tests");
        assert_eq!(input["workspaceId"], "sample");
        assert_eq!(input["target"], "Print studio");
        assert_eq!(input["label"], "Which file can we print?");
        let missing = [
            "sample-retry",
            "--session",
            "sample-tests",
            "--body",
            "File?",
        ]
        .map(str::to_owned);
        assert!(post(&store, &missing, "ask").is_err());
        assert_eq!(
            store.apply("snapshot", json!({})).unwrap()["inputs"],
            json!([input])
        );
    }
}
