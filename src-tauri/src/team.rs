use crate::store::Store;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, OnceLock,
};
use std::time::Duration;

pub(crate) struct Team {
    store: Store,
    db: PathBuf,
    stopping: AtomicBool,
    syncing: Mutex<HashSet<(String, String)>>,
    enrollment: Mutex<()>,
    node: OnceLock<PathBuf>,
}

impl Team {
    pub(crate) fn start(store: Store, db: PathBuf) -> Arc<Self> {
        let team = Arc::new(Self {
            store,
            db,
            stopping: AtomicBool::new(false),
            syncing: Mutex::default(),
            enrollment: Mutex::default(),
            node: OnceLock::new(),
        });
        let background = team.clone();
        std::thread::spawn(move || {
            while !background.stopping.load(Ordering::Acquire) {
                if let Ok(Value::Array(links)) = background.store.team("team-bindings", &json!({}))
                {
                    for link in links {
                        background.schedule(link);
                    }
                }
                std::thread::sleep(Duration::from_secs(4));
            }
        });
        team
    }

    pub(crate) fn stop(&self) {
        self.stopping.store(true, Ordering::Release);
    }

    fn schedule(self: &Arc<Self>, link: Value) {
        let key = (
            link["taskId"].as_str().unwrap_or_default().to_owned(),
            link["sessionId"].as_str().unwrap_or_default().to_owned(),
        );
        if !self.syncing.lock().is_ok_and(|mut s| s.insert(key.clone())) {
            return;
        }
        let team = self.clone();
        std::thread::spawn(move || {
            if let Err(error) = team.sync(&link) {
                // Keep the failure attached to the local membership across reconnects.
                let _ = team.store.team(
                    "team-error",
                    &json!({"taskId":key.0,"sessionId":key.1,"error":error}),
                );
            }
            if let Ok(mut active) = team.syncing.lock() {
                active.remove(&key);
            }
        });
    }

    pub(crate) fn invite(&self, p: &Value) -> Result<Value, String> {
        let Some(path) = rfd::FileDialog::new()
            .set_title("Save one session invitation")
            .set_file_name("century-team.json")
            .add_filter("Century team invitation", &["json"])
            .save_file()
        else {
            return Ok(json!(false));
        };
        let invite = self.store.team("team-invite", p)?;
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options
            .open(&path)
            .map_err(|e| format!("Choose a new private invitation file: {e}"))?;
        file.write_all(invite.to_string().as_bytes())
            .map_err(|e| e.to_string())?;
        Ok(json!(true))
    }

    pub(crate) fn join(&self, p: &Value) -> Result<Value, String> {
        let mut identity = self.store.team("team-identity", p)?;
        let Some(path) = rfd::FileDialog::new()
            .set_title("Join the team with this local session")
            .add_filter("Century team invitation", &["json"])
            .pick_file()
        else {
            return Ok(json!(false));
        };
        identity["invite"] = read_invite(&path)?;
        let enrollment = self
            .enrollment
            .lock()
            .map_err(|_| "Team pairing unavailable.")?;
        self.store.team(
            "team-check-invite",
            &json!({"taskId":p["taskId"],
            "hostTask":identity["invite"]["taskId"],"invite":identity["invite"]}),
        )?;
        let enrolled = self.bridge("enroll", &identity)?;
        let mut link = p.clone();
        link["hostTask"] = enrolled["taskId"].clone();
        link["liveAfter"] = enrolled["liveAfter"].clone();
        link["path"] = json!(path);
        link["expectedInvite"] = identity["invite"].take();
        self.store.team("team-bind", &link)?;
        drop(enrollment);
        link["after"] = json!(0);
        self.sync(&link)?;
        Ok(json!(true))
    }

    fn sync(&self, link: &Value) -> Result<(), String> {
        let path = link["path"]
            .as_str()
            .ok_or("Missing invitation location.")?;
        let mut binding = self.store.team("team-identity", link)?;
        for key in ["taskId", "hostTask", "after", "path"] {
            binding[key] = link[key].clone();
        }
        binding["invite"] = read_invite(Path::new(path))?;
        self.store.team("team-check-invite", &binding)?;
        self.bridge("sync", &binding)?;
        Ok(())
    }

    fn bridge(&self, op: &str, binding: &Value) -> Result<Value, String> {
        const SCRIPT:&str=concat!(include_str!("../../tools/team-bridge.cjs"),
            "\nrunStdin().catch(e=>{console.error(e.message);process.exitCode=e.status===403?3:1});");
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let board = exe.with_file_name(if cfg!(windows) {
            "century-board.exe"
        } else {
            "century-board"
        });
        if !board.is_file() {
            return Err(format!(
                "Place the matching Century board executable at {}.",
                board.display()
            ));
        }
        if self.node.get().is_none() {
            let _ = self.node.set(find_node()?);
        }
        let mut command = Command::new(self.node.get().ok_or("Node.js unavailable.")?);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        #[cfg(target_os = "macos")]
        command.env("PATH", crate::native_console::augmented_path()?);
        let mut child = command
            .args(["--input-type=commonjs", "-e", SCRIPT])
            .env("CENTURY_BOARD_DB", &self.db)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| {
                format!(
                    "Could not start the Century team bridge. Check the Node.js installation: {e}"
                )
            })?;
        let input = json!({"op":op,"boardPath":board,"binding":binding});
        let written = child
            .stdin
            .take()
            .ok_or("Bridge unavailable.")?
            .write_all(input.to_string().as_bytes());
        let output = child.wait_with_output().map_err(|e| e.to_string())?;
        written.map_err(|e| e.to_string())?;
        if op == "sync" && output.status.code() == Some(3) {
            return self.store.team("team-revoked", binding);
        }
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
        }
        serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())
    }
}

fn find_node() -> Result<PathBuf, String> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    #[allow(unused_mut)]
    let mut dirs: Vec<_> = std::env::split_paths(&path)
        .filter(|p| p.is_absolute())
        .collect();
    #[cfg(target_os = "macos")]
    dirs.extend(crate::native_console::unix_extra_bin_dirs());
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    for node in dirs
        .into_iter()
        .map(|p| p.join(name))
        .filter(|p| p.is_file())
    {
        let mut probe = Command::new(&node);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            probe.creation_flags(0x0800_0000);
        }
        if let Ok(out) = probe.arg("--version").output() {
            let version = String::from_utf8_lossy(&out.stdout);
            if out.status.success()
                && version
                    .trim()
                    .trim_start_matches('v')
                    .split('.')
                    .next()
                    .and_then(|s| s.parse::<u32>().ok())
                    .is_some_and(|v| v >= 22)
            {
                return Ok(node);
            }
        }
    }
    Err("Install Node.js 22 or later to connect this session to another Century.".into())
}

pub(crate) fn read_invite(path: &Path) -> Result<Value, String> {
    let file =
        File::open(path).map_err(|e| format!("Could not read the selected invitation: {e}"))?;
    if file.metadata().map_err(|e| e.to_string())?.len() > 65536 {
        return Err("Invitation too large.".into());
    }
    let mut bytes = Vec::new();
    file.take(65537)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map_err(|_| "Invalid invitation JSON.".to_owned())
}
