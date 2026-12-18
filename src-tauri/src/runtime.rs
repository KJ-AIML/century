mod approval_details;
mod measurements;
pub(crate) mod models;
mod process;
mod protocol;

use process::Process;
use protocol::{Driver, Failure};
use serde_json::Value;
use std::collections::HashMap;
use std::io::{self, BufRead, BufReader};
use std::path::Path;
use std::process::ChildStdin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Debug, Clone, PartialEq)]
pub enum RunEvent {
    Catalog,
    Usage(Value),
    Quota(Value),
    Plan(Value),
    Status(String),
    Text {
        role: String,
        body: String,
    },
    Approval {
        key: String,
        label: String,
        detail: String,
        task_id: Option<String>,
    },
    Resolved {
        key: String,
    },
}

pub type Sink = Arc<dyn Fn(RunEvent) + Send + Sync>;
#[derive(Debug, PartialEq, Eq)]
pub enum SubmitError {
    Rejected(String),
    Uncertain(String),
}

impl std::fmt::Display for SubmitError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Rejected(message) | Self::Uncertain(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for SubmitError {}

type Reply = mpsc::Sender<Result<(), SubmitError>>;
const MAX_FRAME: usize = 16 * 1024 * 1024;

enum Action {
    Frame(Value),
    Models {
        config: Option<Value>,
        reply: mpsc::Sender<Result<Value, String>>,
    },
    End(String),
    Send {
        text: String,
        guide: Option<String>,
        task_id: Option<String>,
        reply: Reply,
    },
    Answer {
        key: String,
        allow: bool,
        reply: Reply,
    },
    Stop(Reply),
}

struct Run {
    id: String,
    inbox: mpsc::SyncSender<Action>,
    alive: AtomicBool,
    process: Process,
}

#[derive(Default)]
pub struct Runtime {
    runs: Mutex<HashMap<String, Arc<Run>>>,
    closing: AtomicBool,
}

impl Runtime {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn start(
        &self,
        session_id: &str,
        run_id: &str,
        cwd: &Path,
        db: &Path,
        sink: Sink,
    ) -> Result<(), String> {
        self.start_with(session_id, run_id, cwd, db, sink, &[], &[])
    }

    /// `start` with a session profile's `-c` overrides (MCP servers) and the environment that
    /// carries their secrets (crate::agent_launch::codex_overrides). Neither holds owner prose.
    #[allow(clippy::too_many_arguments)]
    pub fn start_with(
        &self,
        session_id: &str,
        run_id: &str,
        cwd: &Path,
        db: &Path,
        sink: Sink,
        args: &[String],
        env: &[(String, String)],
    ) -> Result<(), String> {
        if !cwd.is_absolute() || !cwd.is_dir() {
            return Err("Select an existing checkout folder for the Codex session.".into());
        }
        let mut command = process::command(cwd, db, session_id, run_id)?;
        command.args(args);
        for (key, value) in env {
            command.env(key, value);
        }
        self.launch(session_id, run_id, cwd, command, sink, process::board_root(db))
    }

    fn launch(
        &self,
        session_id: &str,
        run_id: &str,
        cwd: &Path,
        mut command: std::process::Command,
        sink: Sink,
        board_root: Option<String>,
    ) -> Result<(), String> {
        let mut runs = self
            .runs
            .lock()
            .map_err(|_| "Session registry is unavailable.")?;
        if self.closing.load(Ordering::Acquire) {
            return Err("Century is closing its managed sessions.".into());
        }
        runs.retain(|_, run| run.alive.load(Ordering::Acquire));
        if runs.contains_key(session_id) {
            return Err("This session already has a live Codex connection.".into());
        }
        let mut child = command
            .spawn()
            .map_err(|e| format!("Could not launch the installed Codex CLI ({e})."))?;
        let input = child.stdin.take().expect("piped provider stdin");
        let output = child.stdout.take().expect("piped provider stdout");
        let mut errors = child.stderr.take().expect("piped provider stderr");
        let (tx, rx) = mpsc::sync_channel(16);
        let run = Arc::new(Run {
            id: run_id.into(),
            inbox: tx.clone(),
            alive: AtomicBool::new(true),
            process: Process::new(child),
        });
        let mut driver = Driver::new(input, cwd, sink.clone()).with_board_root(board_root);
        if let Err(failure) = driver.initialize() {
            return Err(match failure {
                Failure::Connection(s) | Failure::Invalid(s) => s,
            });
        }
        // CLI diagnostics may include private environment details. Drain stderr, store only structured protocol events.
        thread::Builder::new()
            .name("century-codex-stderr".into())
            .spawn(move || {
                let _ = io::copy(&mut errors, &mut io::sink());
            })
            .map_err(|e| e.to_string())?;
        thread::Builder::new()
            .name("century-codex-stdout".into())
            .spawn(move || {
                let mut reader = BufReader::new(output);
                let mut frame = Vec::with_capacity(8192);
                let exit = loop {
                    match read_frame(&mut reader, &mut frame, MAX_FRAME) {
                        Ok(false) => break "The Codex process closed its connection.".to_owned(),
                        Ok(true) => match serde_json::from_slice::<Value>(&frame) {
                            Ok(value) if relevant(&value) => {
                                if tx.send(Action::Frame(value)).is_err() {
                                    return;
                                }
                            }
                            Ok(_) => {}
                            Err(error) => {
                                break format!(
                                    "Codex sent an unreadable protocol message ({error})."
                                )
                            }
                        },
                        Err(e) => break format!("Could not read a Codex protocol message ({e})."),
                    }
                };
                let _ = tx.send(Action::End(exit));
            })
            .map_err(|e| e.to_string())?;
        let running = run.clone();
        thread::Builder::new()
            .name("century-codex-run".into())
            .spawn(move || drive(rx, &running, driver, sink))
            .map_err(|e| e.to_string())?;
        runs.insert(session_id.into(), run);
        Ok(())
    }

    fn call(
        &self,
        session_id: &str,
        run_id: &str,
        make: impl FnOnce(Reply) -> Action,
    ) -> Result<(), SubmitError> {
        let run = self
            .runs
            .lock()
            .map_err(|_| SubmitError::Rejected("Session registry is unavailable.".into()))?
            .get(session_id)
            .filter(|run| run.id == run_id && run.alive.load(Ordering::Acquire))
            .cloned()
            .ok_or_else(|| {
                SubmitError::Rejected("This Codex run is no longer connected.".into())
            })?;
        deliver(&run.inbox, make)
    }

    pub fn submit(&self, session_id: &str, run_id: &str, text: &str) -> Result<(), SubmitError> {
        self.submit_with_context(session_id, run_id, text, None, None)
    }

    pub(crate) fn submit_with_context(
        &self,
        session_id: &str,
        run_id: &str,
        text: &str,
        guide: Option<String>,
        task_id: Option<&str>,
    ) -> Result<(), SubmitError> {
        self.call(session_id, run_id, |reply| Action::Send {
            text: text.to_owned(),
            guide,
            task_id: task_id.map(str::to_owned),
            reply,
        })
    }

    pub(crate) fn is_live(&self, session: &str, run_id: &str) -> bool {
        self.runs.lock().is_ok_and(|runs| {
            runs.get(session)
                .is_some_and(|run| run.id == run_id && run.alive.load(Ordering::Acquire))
        })
    }

    /// Every managed run and whether it is alive, sorted: part of `board.rev`, since the snapshot
    /// shows a managed session as offline when its run is not live.
    pub(crate) fn live_runs(&self) -> Vec<(String, String, bool)> {
        let mut out: Vec<_> = self.runs.lock().map_or_else(|_| Vec::new(), |runs| {
            runs.iter().map(|(session, run)| (session.clone(), run.id.clone(), run.alive.load(Ordering::Acquire))).collect()
        });
        out.sort_unstable();
        out
    }

    /// Whether a session has a live Codex run (any run id): auto-resume at quit and launch.
    pub(crate) fn has_live(&self, session: &str) -> bool {
        self.runs
            .lock()
            .is_ok_and(|runs| runs.get(session).is_some_and(|run| run.alive.load(Ordering::Acquire)))
    }

    pub(crate) fn model_options(
        &self,
        session: &str,
        run_id: &str,
        config: Option<Value>,
    ) -> Result<Value, String> {
        let run = self
            .runs
            .lock()
            .map_err(|_| "Session registry unavailable.")?
            .get(session)
            .filter(|run| run.id == run_id && run.alive.load(Ordering::Acquire))
            .cloned();
        let Some(run) = run else {
            return if config.is_none() {
                Ok(models::unavailable("This managed session is offline."))
            } else {
                Err("This managed session is offline.".into())
            };
        };
        let (tx, rx) = mpsc::channel();
        run.inbox
            .send(Action::Models { config, reply: tx })
            .map_err(|_| "The Codex run has ended.")?;
        rx.recv()
            .map_err(|_| "The Codex run closed while reading its options.".to_string())?
    }

    pub(crate) fn has_live_runs(&self) -> bool {
        self.runs
            .lock()
            .is_ok_and(|runs| runs.values().any(|run| run.alive.load(Ordering::Acquire)))
    }

    pub(crate) fn shutdown(&self) {
        self.closing.store(true, Ordering::Release);
        let runs: Vec<_> = self
            .runs
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .cloned()
            .collect();
        for run in runs {
            run.alive.store(false, Ordering::Release);
            run.process.terminate();
        }
    }

    pub fn send(&self, session_id: &str, run_id: &str, text: &str) -> Result<(), String> {
        self.submit(session_id, run_id, text)
            .map_err(|error| error.to_string())
    }

    pub fn answer(
        &self,
        session_id: &str,
        run_id: &str,
        key: &str,
        allow: bool,
    ) -> Result<(), String> {
        self.call(session_id, run_id, |reply| Action::Answer {
            key: key.into(),
            allow,
            reply,
        })
        .map_err(|error| error.to_string())
    }

    pub fn stop(&self, session_id: &str, run_id: &str) -> Result<(), String> {
        self.call(session_id, run_id, Action::Stop)
            .map_err(|error| error.to_string())
    }
}

fn deliver(
    inbox: &mpsc::SyncSender<Action>,
    make: impl FnOnce(Reply) -> Action,
) -> Result<(), SubmitError> {
    let (tx, rx) = mpsc::channel();
    inbox
        .send(make(tx))
        .map_err(|_| SubmitError::Rejected("This Codex run has closed.".into()))?;
    rx.recv().map_err(|_| {
        SubmitError::Uncertain("The Codex connection closed before confirming delivery.".into())
    })?
}

impl Drop for Runtime {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn relevant(frame: &Value) -> bool {
    frame.get("id").is_some()
        || matches!(
            frame["method"].as_str(),
            Some(
                "serverRequest/resolved"
                    | "account/rateLimits/updated"
                    | "account/updated"
                    | "thread/tokenUsage/updated"
                    | "turn/plan/updated"
                    | "turn/started"
                    | "turn/completed"
                    | "item/started"
                    | "item/completed"
                    | "error"
            )
        )
}

fn read_frame(reader: &mut impl BufRead, frame: &mut Vec<u8>, limit: usize) -> io::Result<bool> {
    frame.clear();
    loop {
        let chunk = reader.fill_buf()?;
        if chunk.is_empty() {
            return Ok(!frame.is_empty());
        }
        let end = chunk.iter().position(|&b| b == b'\n');
        let count = end.unwrap_or(chunk.len());
        if count > limit.saturating_sub(frame.len()) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "protocol frame exceeded its size limit",
            ));
        }
        frame.extend_from_slice(&chunk[..count]);
        reader.consume(count + usize::from(end.is_some()));
        if end.is_some() {
            if frame.iter().all(u8::is_ascii_whitespace) {
                frame.clear();
                continue;
            }
            return Ok(true);
        }
    }
}

fn drive(rx: mpsc::Receiver<Action>, run: &Run, mut driver: Driver<ChildStdin>, sink: Sink) {
    let start = Instant::now();
    let mut stop_reply = None;
    let (status, explanation) = loop {
        let action = if driver.thread.is_none() {
            let Some(left) = Duration::from_secs(45).checked_sub(start.elapsed()) else {
                break (
                    "failed",
                    Some("Codex did not finish opening the thread within 45 seconds.".to_owned()),
                );
            };
            match rx.recv_timeout(left) {
                Ok(action) => action,
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    break (
                        "failed",
                        Some("Codex did not finish opening the thread within 45 seconds.".into()),
                    )
                }
                Err(_) => break ("offline", None),
            }
        } else {
            match rx.recv() {
                Ok(action) => action,
                Err(_) => break ("offline", None),
            }
        };
        let (result, reply) = match action {
            Action::Frame(frame) => (driver.receive(frame), None),
            Action::Models { config, reply } => {
                let answer = match config {
                    Some(p) => driver.models.configure(&p),
                    None => Ok(driver.models.options()),
                };
                let _ = reply.send(answer);
                continue;
            }
            Action::Send {
                text,
                guide,
                task_id,
                reply,
            } => (
                driver.send_with_context(&text, guide.as_deref(), task_id.as_deref()),
                Some(reply),
            ),
            Action::Answer { key, allow, reply } => (driver.answer(&key, allow), Some(reply)),
            Action::Stop(reply) => {
                stop_reply = Some(reply);
                break ("stopped", None);
            }
            Action::End(reason) => {
                break (
                    if driver.thread.is_none() {
                        "failed"
                    } else {
                        "offline"
                    },
                    Some(reason),
                )
            }
        };
        match result {
            Ok(()) => {
                if let Some(reply) = reply {
                    let _ = reply.send(Ok(()));
                }
            }
            Err(Failure::Invalid(message)) => {
                if let Some(reply) = reply {
                    let _ = reply.send(Err(SubmitError::Rejected(message)));
                }
            }
            Err(Failure::Connection(message)) => {
                if let Some(reply) = reply {
                    let _ = reply.send(Err(SubmitError::Uncertain(message.clone())));
                }
                break ("failed", Some(message));
            }
        }
    };
    run.alive.store(false, Ordering::Release);
    run.process.terminate();
    if let Some(body) = explanation {
        sink(RunEvent::Text {
            role: "system".into(),
            body,
        });
    }
    sink(RunEvent::Status(status.into()));
    if let Some(reply) = stop_reply {
        let _ = reply.send(Ok(()));
    }
}

#[cfg(test)]
mod tests;
