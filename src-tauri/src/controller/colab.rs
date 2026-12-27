//! Colab computers on the desktop (crate::colab): one worker per machine starts it, keeps the
//! connection, saves its agents' work to git here every few minutes, and stops it when idle.
//!
//! Ops: `colab.state`, `colab.start {use, machine, idleMinutes, keyName, model}`,
//! `colab.stop {name, force?}`, `colab.terminal {name}`, `agent.computer.set {sessionId, computer}`.
use super::{field, is_in_app, tuning, worktree, Controller, Reply};
use crate::agent_launch::{self, Profile};
use crate::colab::{self, Bridge, Cli, Link, Shell, HOME};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

const SAVE_EVERY: Duration = Duration::from_secs(5 * 60);
const CHECK_EVERY: Duration = Duration::from_secs(60);
/// What an agent needs to start there: its tool, installed from npm.
const TOOLS: &[(&str, &str, &str)] = &[
    ("Claude", "claude", "@anthropic-ai/claude-code"),
    ("Codex", "codex", "@openai/codex"),
    ("OpenCode", "opencode", "opencode-ai"),
];
const NOT_ON: &str = "That Colab computer is not connected yet.";

#[derive(Default)]
struct Machine {
    state: &'static str,
    step: String,
    error: String,
    shell: Option<Shell>,
    /// The owner said stop: the worker ends and drops the connection.
    ending: bool,
}

#[derive(Default)]
pub(super) struct Desk {
    machines: Mutex<BTreeMap<String, Machine>>,
    bridge: Mutex<Option<Arc<Bridge>>>,
    /// The last answer about the owner's Colab account: units left, or why it can't be used.
    account: Mutex<Option<(Instant, Result<f64, String>)>>,
    /// One save per agent at a time.
    saving: Mutex<()>,
}

fn locked<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn tool(provider: &str) -> Option<&'static str> {
    TOOLS.iter().find(|t| t.0 == provider).map(|t| t.1)
}

fn plain(value: &str, extra: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && value.starts_with(|c: char| c.is_ascii_alphanumeric())
        && value.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
}

/// Where an agent's folder is on the machine, and the branch here its work is saved to. `branches`:
/// the ones here now; a renamed agent keeps the branch it has.
fn places(session: &Value, branches: &str) -> Result<(String, String), String> {
    let short: String = field(session, "id")?.chars().filter(char::is_ascii_alphanumeric).take(8).collect();
    let mine = branches.lines().map(str::trim).find(|b| b.starts_with("colab/") && b.ends_with(&format!("-{short}")));
    let branch = mine.map_or_else(|| Ok::<_, String>(format!("colab/{}-{short}", worktree::slug(field(session, "name")?))), |b| Ok(b.to_owned()))?;
    Ok((format!("/content/agent-{short}"), branch))
}

fn places_in(cwd: &Path, session: &Value) -> Result<(String, String), String> {
    places(session, &worktree::git_non_interactive(cwd, &["for-each-ref", "--format=%(refname:short)", "refs/heads/colab/"]).unwrap_or_default())
}

impl Controller {
    fn colab_dir(&self) -> PathBuf {
        self.db.parent().unwrap_or(Path::new(".")).join("colab")
    }

    fn colab_rows(&self) -> Vec<Value> {
        self.store.apply("colab.rows", json!({})).ok().and_then(|v| v.as_array().cloned()).unwrap_or_default()
    }

    fn colab_edit(&self, name: &str, edit: impl FnOnce(&mut Machine)) {
        if let Some(machine) = locked(&self.colab.machines).get_mut(name) {
            edit(machine);
        }
        (self.changed)();
    }

    fn colab_known(&self, name: &str, state: &'static str, step: &str) {
        locked(&self.colab.machines).insert(name.to_owned(), Machine { state, step: step.into(), ..Machine::default() });
        (self.changed)();
    }

    /// This agent runs on a Colab computer that is not connected now.
    pub(super) fn colab_waits(&self, id: &str) -> bool {
        self.store.apply("session.get", json!({"sessionId": id}))
            .is_ok_and(|s| is_there(&s) && self.colab_shell(s["computer"].as_str().unwrap_or("")).is_err())
    }

    fn colab_shell(&self, name: &str) -> Result<Shell, String> {
        locked(&self.colab.machines).get(name).filter(|m| m.state == "online").and_then(|m| m.shell.clone()).ok_or_else(|| NOT_ON.into())
    }

    fn colab_bridge(&self) -> Result<Arc<Bridge>, String> {
        let mut slot = locked(&self.colab.bridge);
        if let Some(bridge) = &*slot {
            return Ok(bridge.clone());
        }
        let made = Arc::new(Bridge::start(super::board::cli_path()?, self.db.clone(), self.colab_dir().join("in"))?);
        *slot = Some(made.clone());
        Ok(made)
    }

    pub fn colab_op(self: &Arc<Self>, op: &str, p: &Value) -> Reply {
        match op {
            "colab.state" => self.colab_state(),
            "colab.start" => self.colab_start(p),
            "colab.stop" => self.colab_stop(field(p, "name")?, p["force"] == true),
            "colab.terminal" => {
                let name = field(p, "name")?;
                let args = self.colab_shell(name)?.terminal("cd /content; exec bash -l");
                let key = format!("colab:{name}");
                let id = self.open_ssh(&key, args)?;
                Ok(json!({"taskId": key, "terminalId": id}))
            }
            "agent.computer.set" => {
                let id = field(p, "sessionId")?;
                self.store.require_local_agent(id)?;
                let session = self.store.apply("session.get", json!({"sessionId": id}))?;
                let computer = p["computer"].as_str().unwrap_or("");
                if !computer.is_empty() && (tool(field(&session, "provider")?).is_none() || session["mode"] != "linked") {
                    return Err("Only Claude, Codex and OpenCode terminal agents can run on a Colab computer.".into());
                }
                let was = session["computer"].as_str().unwrap_or("").to_owned();
                if was != computer {
                    if self.colab_rows().iter().any(|r| r["name"] == was.as_str()) {
                        self.colab_save(&was, &session).map_err(|e| format!("Its work on {was} could not be saved, so it stays there. {e}"))?;
                        let branch = self.session_cwd(&session).and_then(|cwd| places_in(&cwd, &session))?.1;
                        let _ = self.store.apply("log.add", json!({"sessionId": id, "runId": session["runId"], "role": "system",
                            "body": format!("Its work from {was} is on the git branch {branch} of this project.")}));
                    }
                    self.store.apply("colab.place", json!({"sessionId": id, "computer": computer}))?;
                    // It ran where it was until now; the owner starts it in the new place.
                    let live = self.terminals.is_live(&format!("session:{id}"));
                    self.terminals.close_key(&format!("session:{id}"));
                    if live {
                        self.open_in_app(id, None)?;
                    }
                }
                (self.changed)();
                Ok(json!({"computer": computer}))
            }
            _ => Err("Unknown Colab action.".into()),
        }
    }

    fn colab_account(&self) -> Result<f64, String> {
        let mut slot = locked(&self.colab.account);
        if let Some((at, answer)) = &*slot {
            if at.elapsed() < Duration::from_secs(if answer.is_ok() { 300 } else { 15 }) {
                return answer.clone();
            }
        }
        let answer = Cli::find().and_then(|cli| cli.units());
        *slot = Some((Instant::now(), answer.clone()));
        answer
    }

    fn colab_state(&self) -> Reply {
        let account = self.colab_account();
        let signals = self.terminals.signals();
        let mut rows = self.colab_rows();
        let machines = locked(&self.colab.machines);
        let bridge = locked(&self.colab.bridge).clone();
        for row in &mut rows {
            let m = machines.get(row["name"].as_str().unwrap_or(""));
            row["state"] = json!(m.map_or("lost", |m| m.state));
            row["step"] = json!(m.map_or("", |m| &m.step));
            row["error"] = json!(m.map_or("", |m| &m.error));
            row["url"] = json!(row["port"].as_u64().filter(|p| *p > 0).map(|p| format!("http://localhost:{p}")));
            for agent in row["agents"].as_array_mut().into_iter().flatten() {
                let id = agent["id"].as_str().unwrap_or("").to_owned();
                let on = signals.get(&format!("session:{id}")).is_some_and(|s| s["state"] == "working");
                agent["working"] = json!(on && !bridge.as_ref().and_then(|b| b.seen(&id)).is_some_and(|s| s.0));
            }
        }
        Ok(json!({"available": account.is_ok(), "why": account.as_ref().err(), "units": account.as_ref().ok(), "computers": rows}))
    }

    fn colab_start(self: &Arc<Self>, p: &Value) -> Reply {
        let (kind, machine) = (field(p, "use")?, field(p, "machine")?);
        let idle = p["idleMinutes"].as_i64().unwrap_or(30);
        let (key, model) = (p["keyName"].as_str().unwrap_or(""), p["model"].as_str().unwrap_or("").trim());
        if !matches!(kind, "agents" | "model") || !matches!(machine, "cpu" | "t4" | "l4" | "a100") || !(0..=1440).contains(&idle) {
            return Err("Choose what the Colab computer is for.".into());
        }
        if kind == "agents" && !plain(key, "_", 120) {
            return Err("Choose the API key its agents sign in with.".into());
        }
        if kind == "model" && !plain(model, "._-:/", 200) {
            return Err("Enter the model's name as Ollama lists it, for example qwen3:8b.".into());
        }
        *locked(&self.colab.account) = None;
        self.colab_account()?;
        let base = if kind == "agents" { "colab-agents" } else { "colab-model" };
        let taken: Vec<String> = self.colab_rows().iter().filter_map(|r| r["name"].as_str().map(str::to_owned)).collect();
        let name = (1..).map(|n| if n == 1 { base.to_owned() } else { format!("{base}-{n}") }).find(|n| !taken.contains(n)).unwrap();
        let port = if kind == "model" { colab::free_port()? } else { 0 };
        self.store.apply("colab.add", json!({"name": name, "use": kind, "machine": machine, "idleMinutes": idle,
            "keyName": if kind == "agents" { key } else { "" }, "model": if kind == "model" { model } else { "" }, "port": port}))?;
        self.colab_known(&name, "starting", "Asking Google for a computer…");
        self.colab_worker(&name, true);
        Ok(self.colab_rows().into_iter().find(|r| r["name"] == name.as_str()).unwrap_or(Value::Null))
    }

    /// Machines from before Century was closed: connected again when Google still has them.
    pub fn resume_colab(self: &Arc<Self>) {
        for row in self.colab_rows() {
            if let Some(name) = row["name"].as_str() {
                self.colab_known(name, "lost", "Connecting again…");
                self.colab_worker(name, false);
            }
        }
    }

    fn colab_worker(self: &Arc<Self>, name: &str, create: bool) {
        let (weak, name) = (Arc::downgrade(self), name.to_owned());
        let _ = std::thread::Builder::new().name("century-colab".into()).spawn(move || {
            if let Err(error) = work(&weak, &name, create) {
                if let Some(core) = weak.upgrade() {
                    core.colab_edit(&name, |m| {
                        if !m.ending {
                            *m = Machine { state: "failed", error, ..Machine::default() };
                        }
                    });
                }
            }
        });
    }

    fn colab_stop(&self, name: &str, force: bool) -> Reply {
        let row = self.colab_rows().into_iter().find(|r| r["name"] == name).ok_or("That Colab computer is already gone.")?;
        let agents = row["agents"].as_array().is_some_and(|a| !a.is_empty());
        if !force && agents && self.colab_shell(name).is_err() && Cli::find()?.is_running(name)? {
            return Err("It is not connected, so its latest work can't be saved.".into());
        }
        if !force && self.colab_shell(name).is_ok() {
            self.colab_edit(name, |m| m.step = "Saving its work to git…".into());
            let saved = self.colab_save_all(name, &row);
            self.colab_edit(name, |m| m.step.clear());
            saved.map_err(|e| format!("Its work could not be saved. {e}"))?;
        }
        for agent in row["agents"].as_array().into_iter().flatten() {
            self.terminals.close_key(&format!("session:{}", agent["id"].as_str().unwrap_or("")));
        }
        self.terminals.close_key(&format!("colab:{name}"));
        self.colab_edit(name, |m| {
            m.ending = true;
            m.state = "saving";
            m.step = "Stopping…".into();
        });
        if let Err(error) = Cli::find().and_then(|cli| cli.stop(name)) {
            // Still running and still using units: never shown as gone.
            self.colab_edit(name, |m| {
                m.state = "failed";
                m.step.clear();
                m.error = format!("It may still be running and using compute units. {error}");
            });
            return Err(error);
        }
        self.store.apply("colab.remove", json!({"name": name}))?;
        locked(&self.colab.machines).remove(name);
        *locked(&self.colab.account) = None;
        (self.changed)();
        Ok(json!(true))
    }

    fn colab_save_all(&self, name: &str, row: &Value) -> Result<(), String> {
        for agent in row["agents"].as_array().into_iter().flatten() {
            let session = self.store.apply("session.get", json!({"sessionId": agent["id"]}))?;
            self.colab_save(name, &session).map_err(|e| format!("{}: {e}", field(agent, "name").unwrap_or("Agent")))?;
        }
        self.store.apply("colab.touch", json!({"name": name, "what": "saved"}))?;
        Ok(())
    }

    /// An agent's folder there, unfinished files too, onto its own branch here. No other branch,
    /// and nothing in the project's folder, changes.
    fn colab_save(&self, name: &str, session: &Value) -> Result<(), String> {
        let shell = self.colab_shell(name)?;
        let _one = locked(&self.colab.saving);
        let cwd = self.session_cwd(session)?;
        let (id, (tree, branch)) = (field(session, "id")?, places_in(&cwd, session)?);
        shell.helper(&format!("save {id} {tree}"), None, 180)?;
        if shell.run(&format!("git -C {HOME}/repos/{id}.git rev-parse -q --verify saved || true"), None, 30)?.is_empty() {
            return Ok(()); // It never started there.
        }
        shell.git(&cwd, &["fetch", "-q", "--no-tags", "--no-write-fetch-head", &colab::repo_url(id), &format!("+refs/heads/saved:refs/heads/{branch}")], 600)?;
        Ok(())
    }

    /// Whether anything happened there lately: an agent worked, or the model answered.
    fn colab_active(&self, row: &Value, answered: &mut i64) -> bool {
        if row["use"] == "model" {
            let Ok(shell) = self.colab_shell(row["name"].as_str().unwrap_or("")) else { return true };
            let now = shell.helper("busy", None, 30).ok().and_then(|n| n.parse().ok()).unwrap_or(*answered);
            return std::mem::replace(answered, now) != now;
        }
        let (signals, bridge) = (self.terminals.signals(), locked(&self.colab.bridge).clone());
        row["agents"].as_array().into_iter().flatten().any(|a| {
            let id = a["id"].as_str().unwrap_or("");
            let working = signals.get(&format!("session:{id}")).is_some_and(|s| s["state"] == "working");
            match bridge.as_ref().and_then(|b| b.seen(id)) {
                // On call in `century-board wait`: its spinner turns, but nothing happens.
                Some((true, last)) => last < CHECK_EVERY,
                Some((false, last)) => working || last < CHECK_EVERY,
                None => working,
            }
        })
    }

    /// A local `ssh` in Century's own terminal.
    fn open_ssh(&self, key: &str, args: Vec<String>) -> Result<String, String> {
        #[cfg(unix)]
        {
            let session = key.strip_prefix("session:").unwrap_or(key).to_owned();
            let program = crate::terminal::Program::Agent { exe: "/usr/bin/ssh".into(), args, session, run: String::new(), env: Vec::new() };
            self.terminals.open_keyed(key, &std::env::temp_dir(), &self.db, crate::terminal::Dimensions::AGENT, program)
        }
        #[cfg(not(unix))]
        {
            let _ = (key, args);
            Err("Colab computers work on a Mac for now.".into())
        }
    }

    /// Starts a session's agent on its Colab computer, in Century's own terminal.
    #[cfg(unix)]
    pub(super) fn start_on_colab(&self, session: &Value, run: &str) -> Result<String, String> {
        let (id, provider, computer) = (field(session, "id")?, field(session, "provider")?, field(session, "computer")?);
        let key = format!("session:{id}");
        if self.terminals.is_live(&key) {
            return self.open_ssh(&key, Vec::new()); // Reused: nothing is started twice.
        }
        let shell = self.colab_shell(computer)?;
        let command = tool(provider).ok_or("Only Claude, Codex and OpenCode terminal agents can run on a Colab computer.")?;
        let profile = self.colab_profile(id, provider, computer)?;
        let prepared = self.prepared(id, run, provider, &profile)?;
        let default = crate::native_console::Tuning::default();
        let tune = if prepared.as_ref().is_some_and(|p| p.custom_model) { default } else { tuning(session) };
        let exe = PathBuf::from(format!("{HOME}/bin/{command}"));
        let mut args = crate::native_console::launch_argv_with(&exe, true, &tune, prepared.as_ref(), None)?;
        args.insert(0, command.into());
        // Paths on this Mac, as they are over there.
        let here = agent_launch::state_dir(&self.db, id)?;
        let there = format!("{HOME}/agents/{id}");
        let board = super::board::cli_path()?.to_string_lossy().into_owned();
        let moved = |text: &str| text.replace(&*here.to_string_lossy(), &there).replace(&board, &format!("{HOME}/bin/century-board"));
        let mut files = serde_json::Map::new();
        for entry in std::fs::read_dir(&here).into_iter().flatten().flatten().filter(|e| e.path().is_file()) {
            let text = std::fs::read_to_string(entry.path()).map_err(|e| e.to_string())?;
            files.insert(entry.file_name().to_string_lossy().into_owned(), json!(moved(&text)));
        }
        let mut env = serde_json::Map::new();
        for (name, value) in prepared.map(|p| [p.env, p.secret_env].concat()).unwrap_or_default() {
            env.insert(name, json!(moved(&value)));
        }
        env.insert("CENTURY_SESSION_ID".into(), json!(id));
        env.insert("CENTURY_RUN_ID".into(), json!(run));
        env.insert("CENTURY_BRIDGE_TOKEN".into(), json!(self.colab_bridge()?.admit(id, run)));

        let cwd = self.session_cwd(session)?;
        let (tree, branch) = places_in(&cwd, session)?;
        self.colab_code(&shell, &cwd, id, &tree, &branch)?;
        let who = |key: &str, other: &str| worktree::git_non_interactive(&cwd, &["config", key]).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| other.into());
        let spec = json!({"provider": provider, "tree": tree, "branch": branch, "files": files, "env": env,
            "args": args.iter().map(|a| moved(a)).collect::<Vec<_>>(),
            "gitName": who("user.name", "Century"), "gitEmail": who("user.email", "century@localhost")});
        shell.helper(&format!("agent {id}"), Some(spec.to_string().as_bytes()), 300).map_err(|e| format!("Could not prepare the agent on {computer}: {e}"))?;
        let _ = self.store.apply("colab.touch", json!({"name": computer}));
        self.open_ssh(&key, shell.terminal(&format!("exec python3 {HOME}/bin/century-remote.py run {id}")))
    }

    /// The project's code over there, once: the agent's saved branch when it has one, else what is
    /// committed here now. Files that are not committed, and ignored ones, stay on this device.
    fn colab_code(&self, shell: &Shell, cwd: &Path, id: &str, tree: &str, branch: &str) -> Result<(), String> {
        if shell.run(&format!("[ -d {tree}/.git ] && echo there || true"), None, 30)? == "there" {
            return Ok(());
        }
        let saved = format!("refs/heads/{branch}");
        let from = match worktree::git_non_interactive(cwd, &["rev-parse", "-q", "--verify", &saved]) {
            Ok(_) => saved,
            Err(_) => worktree::git_non_interactive(cwd, &["rev-parse", "HEAD"]).map_err(|_| "This project needs git and one commit before an agent can work on a Colab computer.")?,
        };
        shell.run(&format!("git init -q --bare {HOME}/repos/{id}.git"), None, 30)?;
        shell.git(cwd, &["push", "-q", "--no-verify", "-f", &colab::repo_url(id), &format!("{from}:refs/heads/start")], 1800)?;
        Ok(())
    }

    /// The agent's own sign-in, or the key chosen for this computer. Never a subscription login.
    fn colab_profile(&self, id: &str, provider: &str, computer: &str) -> Result<Profile, String> {
        let raw = self.store.apply("agent.profile.launch", json!({"sessionId": id}))?;
        let mut profile = Profile::from_value(&raw);
        if let Some(api) = &profile.custom {
            let url = api["baseUrl"].as_str().unwrap_or("");
            if ["http://localhost", "http://127.", "http://[::1]"].iter().any(|l| url.starts_with(l)) {
                return Err("This agent's Custom API address is on this device, so it can't be reached from a Colab computer.".into());
            }
        } else if provider == "OpenCode" {
            return Err("Give this OpenCode agent a Custom API first. A Colab computer has no other sign-in for it.".into());
        } else {
            if profile.api_key.is_none() {
                let row = self.colab_rows().into_iter().find(|r| r["name"] == computer).ok_or(NOT_ON)?;
                let name = field(&row, "keyName")?;
                let secret = self.store.team("space-secret-get", &json!({"spaceId": raw["spaceId"], "keyName": name})).ok();
                let value = secret.as_ref().and_then(|s| s["value"].as_str()).filter(|v| !v.is_empty())
                    .ok_or_else(|| format!("The key {name} is not saved on this device for this Space."))?;
                profile.api_key = Some((name.to_owned(), value.to_owned()));
            }
            let (name, key) = profile.api_key.clone().unwrap();
            if self.store.check_saved_key(raw["spaceId"].as_str().unwrap_or(""), &name, Some((provider, &key))) == "conflict" {
                return Err(format!("The key {name} belongs to another provider. Give this agent its own key."));
            }
        }
        Ok(profile)
    }
}

/// One machine from start to stop. An error is shown on its row.
fn work(weak: &Weak<Controller>, name: &str, create: bool) -> Result<(), String> {
    let cli = Cli::find()?;
    let core = || weak.upgrade().filter(|c| !c.closing.load(Ordering::Acquire));
    let ending = |c: &Controller| locked(&c.colab.machines).get(name).is_none_or(|m| m.ending);
    let step = |text: &str| if let Some(c) = weak.upgrade() { c.colab_edit(name, |m| m.step = text.into()) };
    let Some(c) = core() else { return Ok(()) };
    let row = c.colab_rows().into_iter().find(|r| r["name"] == name).ok_or("That Colab computer is already gone.")?;
    let (bridge, dir) = (c.colab_bridge()?, c.colab_dir());
    drop(c);
    let port = row["port"].as_u64().unwrap_or(0) as u16;
    if create {
        cli.start(name, row["machine"].as_str().unwrap_or("cpu"))?;
    }
    let (mut tries, mut answered) = (0, -1);
    loop {
        if !cli.is_running(name)? {
            return Err("Google closed this Colab computer. Work saved to git is still here.".into());
        }
        step("Connecting…");
        let mut link = match Link::open(&cli, &dir, name, bridge.port, port) {
            Ok(link) => link,
            Err(error) => {
                tries += 1;
                if tries >= 5 {
                    return Err(error);
                }
                std::thread::sleep(Duration::from_secs(5 * tries));
                if core().is_none_or(|c| ending(&c)) {
                    return Ok(());
                }
                continue;
            }
        };
        tries = 0;
        if row["use"] == "model" {
            step("Downloading the model…");
            // The name was checked when the owner typed it.
            link.shell().helper(&format!("model {}", field(&row, "model")?), None, 3600)?;
        } else {
            step("Installing the agents' tools…");
            let packages = TOOLS.iter().map(|t| t.2).collect::<Vec<_>>().join(" ");
            link.shell().run(&format!("command -v claude codex opencode >/dev/null || npm i -g --silent {packages}"), None, 600)
                .map_err(|e| format!("Could not install the agents' tools: {e}"))?;
        }
        let Some(c) = core() else { return Ok(()) };
        if ending(&c) {
            return Ok(());
        }
        let shell = link.shell();
        c.colab_edit(name, |m| *m = Machine { state: "online", shell: Some(shell), ..Machine::default() });
        let _ = c.store.apply("colab.touch", json!({"name": name}));
        let ids: Vec<String> = row_agents(&c, name);
        c.start_held(&ids);
        drop(c);
        let (mut saved, mut checked) = (Instant::now(), Instant::now());
        while link.is_up() {
            std::thread::sleep(Duration::from_secs(1));
            let Some(c) = core() else { return Ok(()) };
            if ending(&c) {
                return Ok(());
            }
            let row = c.colab_rows().into_iter().find(|r| r["name"] == name).unwrap_or_default();
            if saved.elapsed() > SAVE_EVERY {
                saved = Instant::now();
                let done = c.colab_save_all(name, &row);
                c.colab_edit(name, |m| m.error = done.err().map(|e| format!("Its work was not saved. {e}")).unwrap_or_default());
            }
            if checked.elapsed() > CHECK_EVERY {
                checked = Instant::now();
                if c.colab_active(&row, &mut answered) {
                    let _ = c.store.apply("colab.touch", json!({"name": name}));
                } else if idle(&row, crate::store::now_ms()) {
                    if let Err(error) = c.colab_stop(name, false) {
                        c.colab_edit(name, |m| m.error = format!("It is idle but was not stopped. {error}"));
                    } else {
                        return Ok(());
                    }
                }
            }
        }
        let Some(c) = core() else { return Ok(()) };
        c.colab_edit(name, |m| if !m.ending { *m = Machine { state: "lost", step: "Connecting again…".into(), ..Machine::default() } });
        if ending(&c) {
            return Ok(());
        }
    }
}

fn row_agents(core: &Controller, name: &str) -> Vec<String> {
    core.colab_rows().iter().filter(|r| r["name"] == name)
        .flat_map(|r| r["agents"].as_array().cloned().unwrap_or_default())
        .filter_map(|a| a["id"].as_str().map(str::to_owned)).collect()
}

fn idle(row: &Value, now: i64) -> bool {
    let minutes = row["idleMinutes"].as_i64().unwrap_or(0);
    minutes > 0 && now - row["activeAt"].as_i64().unwrap_or(now) >= minutes * 60_000
}

/// Whether this session's agent runs on a Colab computer.
pub(super) fn is_there(session: &Value) -> bool {
    is_in_app(session) && session["computer"].as_str().is_some_and(|c| !c.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_times_are_checked_before_anything_is_started() {
        assert!(plain("qwen3:0.6b", "._-:/", 200) && plain("hf.co/unsloth/Qwen3-GGUF:Q4_K_M", "._-:/", 200));
        for bad in ["", "a b", "a;b", "$(x)", "-s", "a'b", "a\nb"] {
            assert!(!plain(bad, "._-:/", 200), "{bad}");
        }
        let row = |minutes: i64| json!({"idleMinutes": minutes, "activeAt": 0});
        assert!(!idle(&row(30), 30 * 60_000 - 1) && idle(&row(30), 30 * 60_000));
        assert!(!idle(&row(0), i64::MAX / 2), "0 is never");
        let rex = |name: &str, here: &str| places(&json!({"id": "1a2b-3c4d-5e", "name": name}), here).unwrap();
        assert_eq!(rex("Rex Jr; rm", "colab/other-9f9f9f9f"), ("/content/agent-1a2b3c4d".into(), "colab/rex-jr-rm-1a2b3c4d".into()));
        // Renamed: the same folder and branch, so its work is still its own.
        assert_eq!(rex("Max", "colab/rex-jr-rm-1a2b3c4d\ncolab/other-9f9f9f9f"), ("/content/agent-1a2b3c4d".into(), "colab/rex-jr-rm-1a2b3c4d".into()));
    }
}
