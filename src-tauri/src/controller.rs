use crate::runtime::{RunEvent, Runtime, Sink, SubmitError};
use crate::store::Store;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Arc;

type Reply = Result<Value, String>;
type Changed = Arc<dyn Fn() + Send + Sync>;

pub struct Controller {
    store: Store,
    runtime: Runtime,
    db: PathBuf,
    changed: Changed,
}

impl Controller {
    pub fn new(store: Store, db: PathBuf, changed: Changed) -> Self {
        Self {
            store,
            db,
            changed,
            runtime: Runtime::new(),
        }
    }

    pub fn dispatch(&self, op: &str, p: Value) -> Reply {
        if !p.is_object() {
            return Err("Invalid desktop request.".into());
        }
        let result = match op {
            "snapshot" => return self.store.apply("snapshot", json!({})),
            "task.thread" | "task.context" | "session.logs" => return self.store.apply(op, p),
            "workspace.pick" => {
                return Ok(rfd::FileDialog::new()
                    .set_title("Open a Century workspace")
                    .pick_folder()
                    .map(|dir| Value::String(dir.to_string_lossy().into_owned()))
                    .unwrap_or(Value::Null))
            }
            "workspace.create" => {
                let path = checked_directory(field(&p, "path")?)?;
                self.store
                    .apply(op, json!({"name":p["name"],"path":path}))?
            }
            "task.create" => self
                .store
                .apply(op, pick(&p, &["workspaceId", "title", "goal", "stage"]))?,
            "task.move" => self.store.apply(op, pick(&p, &["taskId", "stage"]))?,
            "message.post" => {
                let mut post = pick(&p, &["taskId", "body", "kind", "recipientId"]);
                post["author"] = json!("You");
                self.store.apply(op, post)?
            }
            "session.create" => self.new_session(&p)?,
            "session.send" | "session.stop" => {
                let id = field(&p, "sessionId")?;
                let run = field(&p, "runId")?;
                self.live_managed(id, run)?;
                if op == "session.stop" {
                    self.runtime.stop(id, run)?;
                } else {
                    let prompt = field(&p, "text")?;
                    if prompt.len() > 65_536 {
                        return Err("The prompt is too long.".into());
                    }
                    self.runtime.send(id, run, prompt)?;
                }
                json!(true)
            }
            "approval.answer" => self.answer(&p)?,
            "task.handoff" => self.handoff(&p)?,
            _ => return Err("Unknown desktop action.".into()),
        };
        (self.changed)();
        Ok(result)
    }

    fn live_managed(&self, id: &str, run: &str) -> Reply {
        let session = self.store.apply("session.get", json!({"sessionId":id}))?;
        if session["mode"] != "managed" {
            return Err("This session uses its original host for input.".into());
        }
        if session["runId"] != run {
            return Err("The request belongs to a previous run.".into());
        }
        Ok(session)
    }

    fn new_session(&self, p: &Value) -> Reply {
        let ws = self.store.apply(
            "workspace.get",
            json!({"workspaceId":field(p,"workspaceId")?}),
        )?;
        let mode = field(p, "mode")?;
        let provider = field(p, "provider")?;
        let start_terminal = p["openTerminal"].as_bool().unwrap_or(false);
        let sample = ws["sample"].as_bool().unwrap_or(false);
        if sample != (mode == "sample") {
            return Err("Choose a real workspace to start or link a live session. Sample sessions belong in Retry Lab.".into());
        }
        if mode == "managed" && provider != "Codex" {
            return Err(
                "The in-app console supports Codex. Claude and Grok use their native terminal."
                    .into(),
            );
        }
        let native = if start_terminal {
            if mode != "linked" || !matches!(provider, "Claude" | "Grok") {
                return Err("Choose Claude or Grok for a native terminal.".into());
            }
            Some(native_executable(provider)?)
        } else {
            None
        };
        let mut record = pick(
            p,
            &[
                "workspaceId",
                "name",
                "provider",
                "mode",
                "taskId",
                "locator",
            ],
        );
        if native.is_some() {
            record["locator"] = json!(format!("{provider} terminal · {}", field(&ws, "path")?));
        }
        if mode == "linked" {
            field(&record, "locator")
                .map_err(|_| "Enter the terminal or IDE location.".to_string())?;
        }
        let path = if mode == "managed" || native.is_some() {
            Some(checked_directory(field(&ws, "path")?)?)
        } else {
            None
        };
        let session = self.store.apply("session.create", record)?;
        let id = field(&session, "id")?;
        let run = field(&session, "runId")?;
        let sink = self.sink(id, run);
        let started = if let (Some(exe), Some(cwd)) = (native, path.as_ref()) {
            self.launch_native(exe, cwd, id, run, sink.clone())
        } else if let Some(cwd) = path {
            self.runtime.start(id, run, &cwd, &self.db, sink.clone())
        } else {
            Ok(())
        };
        if let Err(error) = started {
            sink(RunEvent::Text {
                role: "system".into(),
                body: error.clone(),
            });
            sink(RunEvent::Status("failed".into()));
            return Err(error);
        }
        self.store.apply("session.get", json!({"sessionId":id}))
    }

    fn sink(&self, id: &str, run: &str) -> Sink {
        let store = self.store.clone();
        let (id, run) = (id.to_owned(), run.to_owned());
        let changed = self.changed.clone();
        Arc::new(move |event| {
            let result = match event {
                RunEvent::Status(status) => {
                    if matches!(status.as_str(),"stopped"|"offline"|"failed") {
                        if let Err(error) = store.apply("request.expire",json!({"sessionId":id,"runId":run})) {eprintln!("Expire requests: {error}");}
                    }
                    store.apply("session.status",json!({"sessionId":id,"runId":run,"status":status}))
                }
                RunEvent::Text{role,body} => store.apply("log.add",json!({"sessionId":id,"runId":run,"role":role,"body":body})),
                RunEvent::Approval{key,label,detail} => store.apply("request.open",json!({"sessionId":id,"runId":run,"providerKey":key,"label":label,"detail":detail})),
                RunEvent::Resolved{key} => store.apply("request.resolve",json!({"sessionId":id,"runId":run,"providerKey":key})),
            };
            match result {
                Ok(_) => changed(),
                Err(error) => eprintln!("Update session: {error}"),
            }
        })
    }

    fn launch_native(
        &self,
        exe: PathBuf,
        cwd: &Path,
        id: &str,
        run: &str,
        sink: Sink,
    ) -> Result<(), String> {
        let mut cmd = Command::new(exe);
        cmd.current_dir(cwd)
            .env("CENTURY_BOARD_DB", &self.db)
            .env("CENTURY_SESSION_ID", id)
            .env("CENTURY_RUN_ID", run);
        if let (Ok(exe), Some(paths)) = (std::env::current_exe(), std::env::var_os("PATH")) {
            if let Some(parent) = exe.parent() {
                if let Ok(joined) = std::env::join_paths(
                    std::iter::once(parent.to_owned()).chain(std::env::split_paths(&paths)),
                ) {
                    cmd.env("PATH", joined);
                }
            }
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x10);
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Could not open the native terminal: {e}"))?;
        sink(RunEvent::Text {
            role: "system".into(),
            body:
                "Opened the provider in its native terminal. Input and prompts stay in that window."
                    .into(),
        });
        std::thread::spawn(move || {
            let status = match child.wait() {
                Ok(exit) if exit.success() => "stopped",
                Ok(exit) => {
                    sink(RunEvent::Text {
                        role: "system".into(),
                        body: format!("The native terminal exited with {exit}."),
                    });
                    "failed"
                }
                Err(error) => {
                    sink(RunEvent::Text {
                        role: "system".into(),
                        body: format!("The terminal’s exit status is unavailable: {error}"),
                    });
                    "unknown"
                }
            };
            sink(RunEvent::Status(status.into()));
        });
        Ok(())
    }

    fn answer(&self, p: &Value) -> Reply {
        let id = field(p, "id")?;
        let run = field(p, "runId")?;
        let allow = p["allow"]
            .as_bool()
            .ok_or_else(|| "Choose approve or decline.".to_owned())?;
        let request = self.store.apply("request.get", json!({"id":id}))?;
        let session_id = field(&request, "sessionId")?;
        let session = self
            .store
            .apply("session.get", json!({"sessionId":session_id}))?;
        if request["runId"] != run || session["runId"] != run {
            return Err("This approval belongs to an earlier run.".into());
        }
        if session["mode"] == "sample" {
            return self
                .store
                .apply("sample.answer", json!({"id":id,"runId":run,"allow":allow}));
        }
        self.live_managed(session_id, run)?;
        let key = field(&request, "providerKey")?;
        self.store
            .apply("request.begin", json!({"id":id,"runId":run}))?;
        (self.changed)();
        // The provider may have received the reply even if its pipe subsequently closes.
        // Only a resolution or a verified disconnect can settle that ambiguous delivery.
        self.runtime.answer(session_id, run, key, allow)?;
        Ok(json!(true))
    }

    fn handoff(&self, p: &Value) -> Reply {
        let task_id = field(p, "taskId")?;
        let session_id = field(p, "sessionId")?;
        let session = self
            .store
            .apply("session.get", json!({"sessionId":session_id}))?;
        let mode = field(&session, "mode")?;
        if mode == "managed" && !matches!(session["status"].as_str(), Some("ready" | "review")) {
            return Err(
                "This session can receive a handoff when it is ready for a new turn.".into(),
            );
        }
        let prepared = self.store.apply(
            "handoff.prepare",
            json!({"taskId":task_id,"sessionId":session_id}),
        )?;
        let id = field(&prepared, "id")?;
        let context = field(&prepared, "context")?;
        let delivery = match mode {
            "managed" => {
                match self
                    .runtime
                    .submit(session_id, field(&session, "runId")?, context)
                {
                    Ok(()) => "sent",
                    Err(SubmitError::Rejected(error)) => {
                        self.store.apply(
                            "handoff.finish",
                            json!({"id":id,"delivery":"failed","detail":error}),
                        )?;
                        (self.changed)();
                        return Err(error);
                    }
                    Err(SubmitError::Uncertain(error)) => {
                        (self.changed)();
                        return Err(format!("Delivery is awaiting confirmation on the task. Check the destination session. {error}"));
                    }
                }
            }
            "sample" => "sample",
            "linked" => "copied",
            _ => return Err("Unsupported destination session.".into()),
        };
        if let Err(error) = self
            .store
            .apply("handoff.finish", json!({"id":id,"delivery":delivery}))
        {
            (self.changed)();
            return Err(format!("The handoff is recorded as pending. Check the destination before sending it again. {error}"));
        }
        Ok(json!({"context":context,"delivery":delivery}))
    }

    pub fn shutdown(&self) {
        if let Ok(snapshot) = self.store.apply("snapshot", json!({})) {
            for row in snapshot["sessions"]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|s| s["mode"] == "managed")
            {
                if let (Some(id), Some(run)) = (row["id"].as_str(), row["runId"].as_str()) {
                    let _ = self.runtime.stop(id, run);
                }
            }
        }
    }
}

fn field<'a>(p: &'a Value, name: &str) -> Result<&'a str, String> {
    p[name]
        .as_str()
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| format!("Missing {name}."))
}

fn pick(p: &Value, keys: &[&str]) -> Value {
    Value::Object(
        keys.iter()
            .filter_map(|key| p.get(*key).map(|val| ((*key).to_owned(), val.clone())))
            .collect(),
    )
}

fn checked_directory(input: &str) -> Result<PathBuf, String> {
    let path = Path::new(input);
    if !path.is_absolute() || !path.is_dir() {
        return Err("Choose an existing folder using its full path.".into());
    }
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("Could not open this folder: {e}"))?;
    #[cfg(windows)]
    {
        let text = canonical.to_string_lossy();
        if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
            return Ok(PathBuf::from(format!(r"\\{unc}")));
        }
        if let Some(normal) = text.strip_prefix(r"\\?\") {
            return Ok(PathBuf::from(normal));
        }
    }
    Ok(canonical)
}

fn native_executable(provider: &str) -> Result<PathBuf, String> {
    let executable = match provider {
        "Claude" => "claude.exe",
        "Grok" => "grok.exe",
        _ => return Err("Unsupported native tool.".into()),
    };
    let paths = std::env::var_os("PATH").unwrap_or_default();
    let mut directories: Vec<_> = std::env::split_paths(&paths)
        .filter(|p| p.is_absolute())
        .collect();
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        let base = PathBuf::from(profile);
        directories.push(base.join(if provider == "Claude" {
            ".local/bin"
        } else {
            ".grok/bin"
        }));
    }
    directories
        .into_iter()
        .map(|d| d.join(executable))
        .find(|p| p.is_file())
        .ok_or_else(|| format!("Install {provider} or link its existing terminal by location."))
}
