use century_app::{paths::database_path, store::Store};
use serde_json::{json, Value};
use std::io::{self, Read};

const HELP: &str = "Century local task board

  century-board workspaces
  century-board sessions [WORKSPACE_ID]
  century-board tasks [WORKSPACE_ID]
  century-board thread TASK_ID
  century-board context TASK_ID
  century-board inbox [SESSION_ID]
  century-board post TASK_ID --kind question --to SESSION_ID --body TEXT
  century-board post TASK_ID --kind result --stdin

Posts use CENTURY_SESSION_ID or an explicit --session SESSION_ID.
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
        "inbox" => {
            if args.len() > 2 {
                return Err(HELP.into());
            }
            let id = args
                .get(1)
                .cloned()
                .or_else(|| std::env::var("CENTURY_SESSION_ID").ok())
                .ok_or_else(|| "Supply a session ID or set CENTURY_SESSION_ID.".to_owned())?;
            store.apply("session.inbox", json!({"sessionId":id}))?
        }
        "post" => post(&store, &args[1..])?,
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

fn post(store: &Store, args: &[String]) -> Result<Value, String> {
    let task = args.first().ok_or_else(|| HELP.to_owned())?;
    let mut author = std::env::var("CENTURY_SESSION_ID").ok();
    let mut to = None;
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
            "--to" => to = Some(value),
            "--kind" => kind = value,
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
    let author = author.ok_or_else(|| "Supply --session or set CENTURY_SESSION_ID.".to_owned())?;
    let session = store.apply("session.get", json!({"sessionId":author}))?;
    store.apply(
        "message.post",
        json!({
            "taskId": task, "sessionId": author, "author":session["name"], "kind":kind,
            "body":body.ok_or_else(|| "Supply --body or --stdin.".to_owned())?, "recipientId": to
        }),
    )
}
