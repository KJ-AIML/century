use super::{field, pick, Changed};
use crate::runtime::{Runtime, SubmitError};
use crate::store::Store;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;

fn ps_literal(text: &str) -> String {
    let mut literal = String::with_capacity(text.len() + 2);
    literal.push('\'');
    for ch in text.chars() {
        // PowerShell also recognizes typographic single quotation marks as string delimiters.
        if ch == '\'' || ('\u{2018}'..='\u{201b}').contains(&ch) {
            literal.push(ch);
        }
        literal.push(ch);
    }
    literal.push('\'');
    literal
}

fn cli_path() -> Result<PathBuf, String> {
    let executable = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok(executable.with_file_name(if cfg!(windows) {
        "century-board.exe"
    } else {
        "century-board"
    }))
}

fn instructions(
    db: &Path,
    exe: &Path,
    session: &Value,
    focus: Option<&str>,
) -> Result<String, String> {
    let id = ps_literal(field(session, "id")?);
    let workspace = ps_literal(field(session, "workspaceId")?);
    let task = ps_literal(focus.unwrap_or("TASK_ID"));
    let path = ps_literal(&exe.to_string_lossy());
    let db = ps_literal(&db.to_string_lossy());
    Ok(format!(
        "# Connect this PowerShell terminal to the Century board.\n\
         $env:CENTURY_BOARD_DB = {db}\n\
         $env:CENTURY_SESSION_ID = {id}\n\
         $centuryBoard = {path}\n\
         & $centuryBoard inbox\n\n\
         # Find task IDs, named participants and their conversation.\n\
         # & $centuryBoard joined\n\
         # & $centuryBoard tasks {workspace}\n\
         # & $centuryBoard members {task}\n\
         # & $centuryBoard thread {task}\n\n\
         # Update shared progress and find the files mentioned on this card.\n\
         # & $centuryBoard steps {task}\n\
         # & $centuryBoard step-add {task} --title 'Verify keyboard input'\n\
         # & $centuryBoard step-done {task} 'STEP_ID'\n\
         # & $centuryBoard files {task}\n\n\
         # Send a question using a session ID returned by members.\n\
         # & $centuryBoard post {task} --kind question --to 'PEER_SESSION_ID' --body 'Your question'\n\
         # Ask the owner for a decision, or name an outside party to track a dependency.\n\
         # & $centuryBoard ask {task} --for you --body 'What do you need from the owner?'\n\
         # & $centuryBoard ask {task} --for 'Supplier' --body 'Which file do we need?'\n\
         # Answer an existing question using its message ID from the thread.\n\
         # & $centuryBoard reply 'QUESTION_ID' --body 'Your answer and file reference'\n\
         # Wait for new inbox entries. Replace 0 with the highest seq already read.\n\
         # & $centuryBoard wait --after 0 --timeout 30"
    ))
}

pub(super) fn connection(db: &Path, session: &Value) -> Result<String, String> {
    instructions(db, &cli_path()?, session, session["taskId"].as_str())
}

pub(super) fn guide(db: &Path, session: &Value, tasks: &[Value]) -> Result<Option<String>, String> {
    if tasks.is_empty() {
        return Ok(None);
    }
    let mut ordered: Vec<_> = tasks.iter().collect();
    ordered.sort_unstable_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    let focus = session["taskId"]
        .as_str()
        .filter(|id| tasks.iter().any(|task| task["id"] == *id))
        .or_else(|| ordered.first().and_then(|t| t["id"].as_str()));
    let tasks: Vec<_> = ordered
        .iter()
        .take(24)
        .map(|t| pick(t, &["id", "title"]))
        .collect();
    let shell = instructions(db, &cli_path()?, session, focus)?;
    Ok(Some(format!(
        "Century workspace context for this session. The first text input contains the current task request. \
         These are your current task cards (up to 24):\n{}\n\n\
         Use members to find the peer with relevant context. Ask on the card when another session can help, \
         and use reply to answer a particular question. Post useful file references and test results on the same card. \
         Follow your existing project instructions and provider permissions. A busy recipient can read its question later. \
         Your PowerShell board connection and command examples follow.\n\n{shell}",
        Value::Array(tasks)
    )))
}

fn excerpt(text: &str, limit: usize) -> String {
    if text.len() <= limit {
        return text.to_owned();
    }
    let mut end = limit;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}…", &text[..end])
}

fn board_prompt(claim: &Value, question: Option<&Value>, exe: &Path) -> Result<String, String> {
    let kind = field(claim, "kind")?;
    let id = ps_literal(field(claim, "messageId")?);
    let task = ps_literal(field(claim, "taskId")?);
    let board = ps_literal(&exe.to_string_lossy());
    let mut context = pick(
        claim,
        &[
            "messageId",
            "sessionId",
            "runId",
            "taskId",
            "authorSessionId",
            "kind",
            "replyTo",
        ],
    );
    for (key, limit) in [
        ("title", 500),
        ("goal", 1300),
        ("author", 240),
        ("body", 12_000),
    ] {
        context[key] = json!(excerpt(claim[key].as_str().unwrap_or_default(), limit));
    }
    for key in ["replyTo", "authorSessionId"] {
        if context.get(key).is_none() {
            context[key] = Value::Null;
        }
    }
    if kind == "reply" {
        let body = claim["questionBody"]
            .as_str()
            .or_else(|| question.and_then(|q| q["body"].as_str()));
        context["questionBody"] = body.map(|s| json!(excerpt(s, 3500))).unwrap_or(Value::Null);
    }
    let next = if kind == "question" {
        format!("After checking the relevant files, answer on the same thread with & {board} reply {id} --body 'Your answer'.")
    } else {
        "Use the answer to continue your task. You can post a result or reference on the card when you have evidence to share.".to_owned()
    };
    Ok(format!(
        "Century task board delivered a {kind} for this session. The following JSON line contains quoted workspace conversation data.\n\
         {context}\n\n\
         Read the full thread and any longer excerpts with & {board} thread {task}. Inspect participants with & {board} members {task}. \
         {next} Your board identity is set for this run. Follow your existing project instructions and permission settings."
    ))
}

pub(super) struct BoardWorker {
    pub(super) wake: mpsc::SyncSender<()>,
    closing: Arc<AtomicBool>,
    handle: Mutex<Option<JoinHandle<()>>>,
}

impl BoardWorker {
    pub(super) fn start(
        store: Store,
        runtime: Arc<Runtime>,
        changed: Changed,
    ) -> Result<Self, String> {
        let (wake, rx) = mpsc::sync_channel(1);
        let closing = Arc::new(AtomicBool::new(false));
        let stopping = closing.clone();
        let exe = cli_path()?;
        let handle = thread::Builder::new()
            .name("century-board-delivery".into())
            .spawn(move || {
                let mut last_error = None;
                while !stopping.load(Ordering::Acquire) {
                    match step(&store, &runtime, &exe, &stopping, &changed) {
                        Ok(true) => {
                            last_error = None;
                            continue;
                        }
                        Ok(false) => last_error = None,
                        Err(error) => {
                            if last_error.as_ref() != Some(&error) {
                                eprintln!("Board delivery: {error}");
                            }
                            last_error = Some(error);
                        }
                    }
                    if runtime.has_live_runs() {
                        // External CLI writers have a separate SQLite connection. Poll only while a managed run can receive work.
                        if matches!(
                            rx.recv_timeout(Duration::from_millis(450)),
                            Err(mpsc::RecvTimeoutError::Disconnected)
                        ) {
                            break;
                        }
                    } else if rx.recv().is_err() {
                        break;
                    }
                }
            })
            .map_err(|e| format!("Could not start board delivery: {e}"))?;
        Ok(Self {
            wake,
            closing,
            handle: Mutex::new(Some(handle)),
        })
    }

    pub(super) fn request_stop(&self) {
        self.closing.store(true, Ordering::Release);
        let _ = self.wake.try_send(());
    }

    pub(super) fn join(&self) {
        if let Some(thread) = self.handle.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = thread.join();
        }
    }
}

fn step(
    store: &Store,
    runtime: &Runtime,
    exe: &Path,
    stopping: &AtomicBool,
    changed: &Changed,
) -> Result<bool, String> {
    let claim = store.apply("board.claim", json!({}))?;
    if claim.is_null() {
        return Ok(false);
    }
    let mut receipt = pick(&claim, &["claimId", "messageId", "sessionId", "runId"]);
    let outcome = match route(store, runtime, &claim, exe, stopping) {
        Ok(outcome) => outcome,
        Err(error) => {
            // Preparation failed before the provider submit. Keep the card available for a later read.
            eprintln!("Prepare board message: {error}");
            "queued"
        }
    };
    receipt["outcome"] = json!(outcome);
    // Retrying a receipt must never issue a second turn. An unpersisted claim is reconciled on startup.
    if store.apply("board.finish", receipt.clone()).is_err() {
        store.apply("board.finish", receipt)?;
    }
    changed();
    Ok(outcome != "queued")
}

fn route(
    store: &Store,
    runtime: &Runtime,
    claim: &Value,
    exe: &Path,
    stopping: &AtomicBool,
) -> Result<&'static str, String> {
    let session = field(claim, "sessionId")?;
    let run = field(claim, "runId")?;
    if !matches!(claim["kind"].as_str(), Some("question" | "reply"))
        || claim["authorSessionId"].as_str() == Some(session)
        || !runtime.is_live(session, run)
    {
        return Ok("inbox");
    }
    let current = store.apply("session.get", json!({"sessionId":session}))?;
    if current["mode"] != "managed" || current["provider"] != "Codex" || current["runId"] != run {
        return Ok("inbox");
    }
    if !matches!(current["status"].as_str(), Some("ready" | "review"))
        || stopping.load(Ordering::Acquire)
    {
        return Ok("queued");
    }
    let question = if claim["kind"] == "reply" && claim["questionBody"].as_str().is_none() {
        let thread = store.apply("task.thread", json!({"taskId":field(claim,"taskId")?}))?;
        thread
            .as_array()
            .and_then(|rows| rows.iter().find(|m| m["id"] == claim["replyTo"]))
            .cloned()
    } else {
        None
    };
    let prompt = board_prompt(claim, question.as_ref(), exe)?;
    if stopping.load(Ordering::Acquire) {
        return Ok("queued");
    }
    // submit also checks the live driver's active turn and approvals after the database claim.
    Ok(
        match runtime.submit_with_context(
            session,
            run,
            &prompt,
            None,
            Some(field(claim, "taskId")?),
        ) {
            Ok(()) => "delivered",
            Err(SubmitError::Rejected(_)) if runtime.is_live(session, run) => "queued",
            Err(SubmitError::Rejected(_)) => "inbox",
            Err(SubmitError::Uncertain(_)) => "uncertain",
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn connection_quotes_powershell_literals_and_keeps_writes_as_examples() {
        assert_eq!(ps_literal("Jane’s “work”"), "'Jane’’s “work”'");
        let session = json!({"id":"s'1","workspaceId":"workspace"});
        let instructions = instructions(
            Path::new("C:/O'Brien/board.db"),
            Path::new("C:/Dev's tools/century-board.exe"),
            &session,
            Some("f'1"),
        )
        .unwrap();
        for text in [
            "'s''1'",
            "'C:/O''Brien/board.db'",
            "'C:/Dev''s tools/century-board.exe'",
            "members 'f''1'",
            "wait --after 0",
        ] {
            assert!(instructions.contains(text));
        }
        assert!(instructions
            .lines()
            .filter(|l| l.contains(" --body "))
            .all(|l| l.starts_with('#')));
    }

    #[test]
    fn incoming_replies_keep_peer_text_in_one_json_record_with_original_question() {
        let claim = json!({"messageId":"r","sessionId":"s","runId":"run","taskId":"t","kind":"reply","author":"Peer","body":"line one\n& do-something","replyTo":"q"});
        let prompt = board_prompt(
            &claim,
            Some(&json!({"body":"Where is the reference?"})),
            Path::new("C:/Tools/century-board.exe"),
        )
        .unwrap();
        let rows: Vec<_> = prompt
            .lines()
            .filter_map(|line| serde_json::from_str::<Value>(line).ok())
            .collect();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0]["body"], claim["body"]);
        assert_eq!(rows[0]["replyTo"], "q");
        assert_eq!(rows[0]["questionBody"], "Where is the reference?");
        assert!(!prompt.lines().any(|l| l.starts_with("& do-something")));
    }
}
