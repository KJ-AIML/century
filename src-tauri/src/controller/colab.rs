//! Colab computers on the desktop (crate::colab): one worker per machine starts it, keeps the
//! connection, saves its agents' work to git here every few minutes, and stops it when idle.
//!
//! The owner's own VM (`colab.vm`) goes the same way, but Century never turns it on or off.
//!
//! Ops: `colab.state`, `colab.vm {address, port, key, use, keyName, spaceId, accept?}`, `colab.start {use, machine, idleMinutes, limitMinutes, keyName, model}`,
//! `colab.stop {name, force?}`, `colab.terminal {name}`, `agent.computer.set {sessionId, computer}`.
//! The screen, for the owner: `colab.look {name, after}`, `colab.hold {name, on}`, `colab.hands {name,
//! acts}`. Its files: `colab.files {name, path}`, `colab.save {name, path}`, `colab.send {name, path}`.
use super::{field, is_in_app, tuning, worktree, Controller, Reply};
use crate::agent_launch::{self, Profile};
use crate::colab::live::{self, Live};
use crate::colab::{self, computer, Bridge, Cli, Known, Link, Shell, Via, HOME};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex, Weak};
use std::time::{Duration, Instant};

const SAVE_EVERY: Duration = Duration::from_secs(5 * 60);
const CHECK_EVERY: Duration = Duration::from_secs(60);
/// The machine ends itself this long after its time is up. Before that, Century saves and stops it.
const ENDS_LATER_MS: i64 = 3 * 60_000;
const TIME_UP: &str = "Its time was up, so it stopped. Work saved to git is still here.";
/// What an agent needs to start there: its tool, installed from npm.
const TOOLS: &[(&str, &str, &str)] = &[
    ("Claude", "claude", "@anthropic-ai/claude-code"),
    ("Codex", "codex", "@openai/codex"),
    ("OpenCode", "opencode", "opencode-ai"),
];
/// How long the other hands get to stop when the screen changes hands.
const HANDS_OVER: Duration = Duration::from_secs(15);
const NOT_ON: &str = "That computer is not connected yet.";

#[derive(Default)]
struct Machine {
    state: &'static str,
    step: String,
    error: String,
    /// What a VM says it is.
    about: String,
    shell: Option<Shell>,
    /// Its screen, while the owner looks at it.
    live: Option<Arc<Live>>,
    /// The owner said stop: the worker waits until the computer is gone, or goes on if it could not be stopped.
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

/// The name of an agent's folder on the machine, and the branch here its work is saved to. `branches`:
/// the ones here now; a renamed agent keeps the branch it has.
fn places(session: &Value, branches: &str) -> Result<(String, String), String> {
    let short: String = field(session, "id")?.chars().filter(char::is_ascii_alphanumeric).take(8).collect();
    let mine = branches.lines().map(str::trim).find(|b| b.starts_with("colab/") && b.ends_with(&format!("-{short}")));
    let branch = mine.map_or_else(|| Ok::<_, String>(format!("colab/{}-{short}", worktree::slug(field(session, "name")?))), |b| Ok(b.to_owned()))?;
    Ok((format!("agent-{short}"), branch))
}

fn places_in(cwd: &Path, session: &Value) -> Result<(String, String), String> {
    places(session, &worktree::git_non_interactive(cwd, &["for-each-ref", "--format=%(refname:short)", "refs/heads/colab/"]).unwrap_or_default())
}

/// The repository an agent works in: its own worktree, the project's folder, or the one repository a
/// Space workspace keeps in `repos/`.
fn one_repo(cwd: PathBuf) -> Result<PathBuf, String> {
    let mut repos: Vec<PathBuf> = std::fs::read_dir(cwd.join("repos")).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| p.join(".git").exists()).collect();
    if cwd.join(".git").exists() || repos.is_empty() {
        return Ok(cwd);
    }
    // A worktree next to its repository has a `.git` file, not a folder.
    if repos.iter().any(|p| p.join(".git").is_dir()) {
        repos.retain(|p| p.join(".git").is_dir());
    }
    if repos.len() > 1 {
        let mut names: Vec<_> = repos.iter().filter_map(|p| Some(p.file_name()?.to_string_lossy().into_owned())).collect();
        names.sort();
        return Err(format!("This Space has more than one repository ({}). For now an agent works on another computer only in a Space with one.", names.join(", ")));
    }
    Ok(repos.remove(0))
}

fn commit_of(repo: &Path, name: &str) -> String {
    worktree::git_non_interactive(repo, &["rev-parse", "-q", "--verify", name]).unwrap_or_default()
}

/// Puts saved work (`now`) on the agent's branch, and says which. A branch that is checked out, or has
/// commits Century did not put there (its last save was `last`), stays as it is: the work goes to `branch-2`.
fn keep(repo: &Path, branch: &str, last: &str, now: &str) -> Result<String, String> {
    let open = worktree::git_non_interactive(repo, &["worktree", "list", "--porcelain"])?;
    for n in 1..100 {
        let name = if n == 1 { branch.to_owned() } else { format!("{branch}-{n}") };
        let full = format!("refs/heads/{name}");
        let tip = commit_of(repo, &full);
        if tip == now {
            return Ok(name);
        }
        let ours = || tip == last || worktree::git_non_interactive(repo, &["merge-base", "--is-ancestor", &tip, now]).is_ok();
        if !tip.is_empty() && (open.lines().any(|l| l.strip_prefix("branch ") == Some(&full)) || !ours()) {
            continue;
        }
        let was = if tip.is_empty() { "0".repeat(now.len()) } else { tip };
        worktree::git_non_interactive(repo, &["update-ref", "-m", "Century: saved from Colab", &full, now, &was])?;
        return Ok(name);
    }
    Err(format!("There are too many branches named {branch}."))
}

/// Where the agent goes on from: the newest of its branches, else what is committed here now.
fn start_from(repo: &Path, branch: &str) -> Result<String, String> {
    let (one, more) = (format!("refs/heads/{branch}"), format!("refs/heads/{branch}-*"));
    let newest = worktree::git_non_interactive(repo, &["for-each-ref", "--sort=-committerdate", "--count=1", "--format=%(objectname)", &one, &more]).unwrap_or_default();
    Some(newest).filter(|c| !c.is_empty()).or_else(|| Some(commit_of(repo, "HEAD")).filter(|c| !c.is_empty()))
        .ok_or_else(|| "This project needs git and one commit before an agent can work on another computer.".into())
}

impl Controller {
    fn colab_repo(&self, session: &Value) -> Result<PathBuf, String> {
        one_repo(self.session_cwd(session)?)
    }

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

    /// Ends an agent's terminal, and its way to the board from Colab.
    fn colab_close(&self, id: &str) {
        self.terminals.close_key(&format!("session:{id}"));
        if let Some(bridge) = &*locked(&self.colab.bridge) {
            bridge.revoke(id);
        }
    }

    fn colab_shell(&self, name: &str) -> Result<Shell, String> {
        locked(&self.colab.machines).get(name).filter(|m| m.state == "online").and_then(|m| m.shell.clone()).ok_or_else(|| NOT_ON.into())
    }

    /// The connection to a computer with a screen.
    fn colab_desk(&self, p: &Value) -> Result<Shell, String> {
        let name = field(p, "name")?;
        if !self.colab_rows().iter().any(|r| r["name"] == name && r["use"] == "desk") {
            return Err("That computer has no screen.".into());
        }
        self.colab_shell(name)
    }

    fn colab_live(&self, p: &Value) -> Result<Arc<Live>, String> {
        let shell = self.colab_desk(p)?;
        let mut machines = locked(&self.colab.machines);
        let m = machines.get_mut(field(p, "name")?).filter(|m| m.state == "online").ok_or(NOT_ON)?;
        if let Some(live) = m.live.as_ref().filter(|l| !l.is_over()) {
            return Ok(live.clone());
        }
        let made = Arc::new(Live::open(&shell)?);
        m.live = Some(made.clone());
        Ok(made)
    }

    fn colab_owner(&self, name: &str, what: &str) -> Result<bool, String> {
        Ok(self.store.apply("colab.screen-owner", json!({"name": name, "do": what}))? == true)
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
            "colab.vm" => self.colab_vm(p),
            "colab.stop" => self.colab_stop(field(p, "name")?, p["force"] == true),
            "colab.terminal" => {
                let name = field(p, "name")?;
                let shell = self.colab_shell(name)?;
                let args = shell.terminal(&format!("cd {}; exec bash -l", shell.trees));
                let key = format!("colab:{name}");
                let id = self.open_ssh(&key, args)?;
                Ok(json!({"taskId": key, "terminalId": id}))
            }
            "colab.look" => {
                let (name, live) = (field(p, "name")?, self.colab_live(p)?);
                let mine = self.colab_owner(name, "keep")?;
                if mine && !live.holds() && !live.hold(true, HANDS_OVER) {
                    // A new connection to a screen that is still the owner's.
                    self.colab_owner(name, "give")?;
                }
                let mut seen = live.look(p["after"].as_u64().unwrap_or(0), Duration::from_millis(700));
                if seen["over"] == true {
                    if let Some(m) = locked(&self.colab.machines).get_mut(name) {
                        m.live = None;
                    }
                    return Err("The screen is not connected.".into());
                }
                let row = self.colab_rows().into_iter().find(|r| r["name"] == name).ok_or(NOT_ON)?;
                (seen["mine"], seen["by"]) = (row["screenMine"].clone(), row["screenBy"].clone());
                Ok(seen)
            }
            "colab.hold" => {
                let name = field(p, "name")?;
                if p["on"] != true {
                    // What the owner still has typing there stops first. When it does not say so, the
                    // connection goes, and with it everything that came over it.
                    // In a statement of its own: the lock must be free again while this waits, and below.
                    let live = locked(&self.colab.machines).get(name).and_then(|m| m.live.clone());
                    if let Some(live) = live.filter(|l| l.holds()) {
                        if !live.hold(false, HANDS_OVER) {
                            if let Some(m) = locked(&self.colab.machines).get_mut(name) {
                                m.live = None;
                            }
                        }
                    }
                    return Ok(json!(self.colab_owner(name, "give")?));
                }
                let live = self.colab_live(p)?;
                // First no agent may begin anything new, then what one is doing ends.
                if !self.colab_owner(name, "take")? {
                    return Err("That computer has no screen.".into());
                }
                if !live.hold(true, HANDS_OVER) {
                    self.colab_owner(name, "give")?;
                    return Err("The screen did not change hands in time. Try again.".into());
                }
                Ok(json!(true))
            }
            "colab.hands" => {
                let name = field(p, "name")?;
                let acts = live::allowed(&p["acts"])?;
                if !self.colab_owner(name, "keep")? {
                    return Err("Take control of the screen first.".into());
                }
                let live = self.colab_live(p)?;
                if !live.holds() {
                    return Err("Take control of the screen first.".into());
                }
                live.tell(acts)?;
                let _ = self.store.apply("colab.touch", json!({"name": name}));
                Ok(json!(true))
            }
            "colab.files" => computer::ask(&self.colab_desk(p)?, &json!({"do": "names", "path": p["path"]}), 40),
            "colab.save" => {
                let (shell, path) = (self.colab_desk(p)?, field(p, "path")?);
                let name = path.rsplit('/').next().unwrap_or("file");
                let Some(to) = rfd::FileDialog::new().set_title("Save on this device").set_file_name(name).save_file() else { return Ok(Value::Null) };
                computer::bring(&shell, path, &to)?;
                Ok(json!({"path": to}))
            }
            "colab.send" => {
                let (shell, folder) = (self.colab_desk(p)?, field(p, "path")?);
                let Some(file) = rfd::FileDialog::new().set_title("Send a file to this computer").pick_file() else { return Ok(Value::Null) };
                let name = file.file_name().unwrap_or_default().to_string_lossy();
                computer::carry(&shell, &file, &format!("{folder}/{name}"))
            }
            "agent.computer.set" => {
                let id = field(p, "sessionId")?;
                self.store.require_local_agent(id)?;
                let session = self.store.apply("session.get", json!({"sessionId": id}))?;
                let computer = p["computer"].as_str().unwrap_or("");
                if !computer.is_empty() && (tool(field(&session, "provider")?).is_none() || session["mode"] != "linked") {
                    return Err("Only Claude, Codex and OpenCode terminal agents can run on another computer.".into());
                }
                let was = session["computer"].as_str().unwrap_or("").to_owned();
                if was != computer {
                    let mut note = String::new();
                    let on_branch = |branch: &str| format!("Its work from {was} is on the git branch {branch} of this project.");
                    if self.colab_rows().iter().any(|r| r["name"] == was.as_str()) {
                        // Google closed it: there is nothing left to save, and nothing to wait for.
                        let gone = self.colab_shell(&was).is_err() && matches!(self.colab_via(&was).and_then(|via| via.is_running(&was)), Ok(false));
                        match self.colab_save(&was, &session) {
                            Ok(Some(branch)) => note = on_branch(&branch),
                            Ok(None) => {}
                            Err(_) if gone || p["force"] == true => note = format!("It left {was} without a last save. Work saved before that is on its git branch."),
                            Err(e) => return Err(format!("Its work on {was} could not be saved, so it stays there. {e}")),
                        }
                    }
                    self.store.apply("colab.place", json!({"sessionId": id, "computer": computer}))?;
                    // It ran where it was until now; the owner starts it in the new place.
                    let live = self.terminals.is_live(&format!("session:{id}"));
                    self.colab_close(id);
                    if let Ok(shell) = self.colab_shell(&was) {
                        // What it did since, then its keys go and its folder there is set aside.
                        if let Ok(Some(branch)) = self.colab_save(&was, &session) {
                            note = on_branch(&branch);
                        }
                        let left = self.colab_repo(&session).and_then(|cwd| places_in(&cwd, &session)).and_then(|(tree, _)| shell.helper(&format!("leave {id} {}/{tree}", shell.trees), None, 60));
                        if let (Err(error), true) = (left, shell.vm) {
                            note = format!("{note} Its API key may still be on {was}, until you disconnect that computer. {error}").trim().to_owned();
                        }
                    } else if colab::keys_sent(&self.colab_dir(), &was) {
                        note = format!("{note} Its API key may still be on {was}, until you disconnect that computer.").trim().to_owned();
                    }
                    if !note.is_empty() {
                        let _ = self.store.apply("log.add", json!({"sessionId": id, "runId": session["runId"], "role": "system", "body": note}));
                    }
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
            row["about"] = json!(m.map_or("", |m| &m.about));
            row["url"] = json!(row["port"].as_u64().filter(|p| *p > 0).map(|p| format!("http://localhost:{p}")));
            for agent in row["agents"].as_array_mut().into_iter().flatten() {
                let id = agent["id"].as_str().unwrap_or("").to_owned();
                let on = signals.get(&format!("session:{id}")).is_some_and(|s| s["state"] == "working");
                agent["working"] = json!(on && !bridge.as_ref().and_then(|b| b.seen(&id)).is_some_and(|s| s.0));
            }
        }
        Ok(json!({"available": account.is_ok(), "why": account.as_ref().err(), "units": account.as_ref().ok(), "vm": cfg!(unix), "sshKeys": colab::ssh_keys(), "computers": rows}))
    }

    fn colab_via(&self, name: &str) -> Result<Via, String> {
        Via::of(&self.colab_rows().into_iter().find(|r| r["name"] == name).ok_or("That computer is already gone.")?)
    }

    /// Adds the owner's own VM. The first time it answers with the machine's fingerprint, and connects
    /// only when that comes back as `accept`.
    fn colab_vm(self: &Arc<Self>, p: &Value) -> Reply {
        if cfg!(not(unix)) {
            return Err("Your own VM works on a Mac for now.".into());
        }
        let target = p["address"].as_str().unwrap_or("").trim();
        let (_, host) = colab::address(target)?;
        let port = p["port"].as_u64().filter(|n| (1..=65535).contains(n)).ok_or("Enter a port from 1 to 65535.")? as u16;
        let (kind, key, space, file) = (field(p, "use")?, p["keyName"].as_str().unwrap_or(""), p["spaceId"].as_str().unwrap_or(""), p["key"].as_str().unwrap_or(""));
        if !matches!(kind, "agents" | "desk") {
            return Err("Choose what the computer is for.".into());
        }
        if kind == "agents" {
            if key.is_empty() {
                return Err("Choose the API key its agents sign in with.".into());
            }
            self.colab_key(space, key)?;
        }
        if !file.is_empty() && !colab::ssh_keys().iter().any(|k| k == file) {
            return Err("That SSH key is no longer on this device.".into());
        }
        let file = if file.is_empty() { String::new() } else { std::env::var("HOME").map(|h| format!("{h}/.ssh/{file}")).map_err(|e| e.to_string())? };
        let rows = self.colab_rows();
        if let Some(same) = rows.iter().find(|r| r["source"] == "vm" && r["address"] == target && r["sshPort"] == port) {
            return Err(format!("That computer is here already, as {}.", same["name"].as_str().unwrap_or("")));
        }
        let host_key = match colab::host_key(host, port)? {
            Known::Yes(host_key) => host_key,
            Known::New(host_key, print) if p["accept"] == print.as_str() => host_key,
            Known::New(_, print) => return Ok(json!({"fingerprint": print})),
        };
        let name = vm_name(host, |n| rows.iter().any(|r| r["name"] == n));
        colab::trust(&self.colab_dir(), &name, &host_key)?;
        self.store.apply("colab.add", json!({"name": name, "use": kind, "machine": "vm", "idleMinutes": 0, "keyName": if kind == "agents" { key } else { "" },
            "spaceId": space, "source": "vm", "address": target, "sshPort": port, "sshKey": file}))?;
        self.colab_known(&name, "starting", "Connecting…");
        self.colab_worker(&name, true);
        Ok(json!({"name": name}))
    }

    fn colab_start(self: &Arc<Self>, p: &Value) -> Reply {
        let (kind, machine) = (field(p, "use")?, field(p, "machine")?);
        let (idle, limit) = (p["idleMinutes"].as_i64().unwrap_or(30), p["limitMinutes"].as_i64().unwrap_or(0));
        let (key, model) = (p["keyName"].as_str().unwrap_or(""), p["model"].as_str().unwrap_or("").trim());
        if !matches!(kind, "agents" | "model" | "desk") || !matches!(machine, "cpu" | "t4" | "l4" | "a100") || !(0..=1440).contains(&idle) || !(0..=1440).contains(&limit) {
            return Err("Choose what the Colab computer is for.".into());
        }
        // Any name the Space saved it under; `colab_key` looks it up below.
        if kind == "agents" && key.is_empty() {
            return Err("Choose the API key its agents sign in with.".into());
        }
        let space = p["spaceId"].as_str().unwrap_or("");
        if kind == "agents" {
            self.colab_key(space, key)?;
        }
        if kind == "model" && !plain(model, "._-:/", 200) {
            return Err("Enter the model's name as Ollama lists it, for example qwen3:8b.".into());
        }
        *locked(&self.colab.account) = None;
        self.colab_account()?;
        let base = match kind { "agents" => "colab-agents", "desk" => "colab-desktop", _ => "colab-model" };
        let taken: Vec<String> = self.colab_rows().iter().filter_map(|r| r["name"].as_str().map(str::to_owned)).collect();
        let name = (1..).map(|n| if n == 1 { base.to_owned() } else { format!("{base}-{n}") }).find(|n| !taken.contains(n)).unwrap();
        let port = if kind == "model" { colab::free_port()? } else { 0 };
        self.store.apply("colab.add", json!({"allowed": p["allowed"], "name": name, "use": kind, "machine": machine, "idleMinutes": idle, "limitMinutes": limit,
            "keyName": if kind == "agents" { key } else { "" }, "spaceId": space, "model": if kind == "model" { model } else { "" }, "port": port}))?;
        self.colab_known(&name, "starting", "Asking Google for a computer…");
        self.colab_worker(&name, true);
        Ok(self.colab_rows().into_iter().find(|r| r["name"] == name.as_str()).unwrap_or(Value::Null))
    }

    /// Starts the computers the owner allowed agents to have.
    fn colab_allowed(self: &Arc<Self>, again: bool) {
        for row in self.store.apply("colab.wanted", json!({"again": again})).ok().and_then(|v| v.as_array().cloned()).unwrap_or_default() {
            let started = self.colab_start(&json!({"use": "desk", "machine": row["machine"], "limitMinutes": row["minutes"], "spaceId": row["spaceId"], "allowed": row["id"]}));
            if let Err(error) = started {
                let _ = self.store.apply("colab.ready", json!({"id": row["id"], "error": error}));
            }
            (self.changed)();
        }
    }

    /// Machines from before Century was closed: connected again when Google still has them.
    pub fn resume_colab(self: &Arc<Self>) {
        let weak = Arc::downgrade(self);
        let _ = std::thread::Builder::new().name("century-colab-asked".into()).spawn(move || {
            let mut again = true;
            while let Some(c) = weak.upgrade().filter(|c| !c.closing.load(Ordering::Acquire)) {
                c.colab_allowed(std::mem::take(&mut again));
                drop(c);
                std::thread::sleep(Duration::from_secs(2));
            }
        });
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
                if settled(&weak, &name) {
                    if let Some(core) = weak.upgrade() {
                        let _ = core.store.apply("colab.ready", json!({"name": name, "error": error}));
                        core.colab_edit(&name, |m| *m = Machine { state: "failed", error, ..Machine::default() });
                    }
                }
            }
        });
    }

    fn colab_stop(self: &Arc<Self>, name: &str, force: bool) -> Reply {
        let row = self.colab_rows().into_iter().find(|r| r["name"] == name).ok_or("That computer is already gone.")?;
        let via = Via::of(&row);
        let agents = row["agents"].as_array().is_some_and(|a| !a.is_empty());
        if !force && agents && self.colab_shell(name).is_err() && via.as_ref().map_err(Clone::clone)?.is_running(name)? {
            return Err("It is not connected, so its latest work can't be saved.".into());
        }
        if !force && self.colab_shell(name).is_ok() {
            self.colab_edit(name, |m| m.step = "Saving its work to git…".into());
            let saved = self.colab_save_all(name, &row);
            self.colab_edit(name, |m| m.step.clear());
            saved.map_err(|e| format!("Its work could not be saved. {e}"))?;
        }
        for agent in row["agents"].as_array().into_iter().flatten() {
            self.colab_close(agent["id"].as_str().unwrap_or(""));
        }
        self.terminals.close_key(&format!("colab:{name}"));
        let mut keys_left = false;
        if row["source"] == "vm" {
            // It stays on: the keys that were sent there and the desktop Century started go now.
            if let Ok(shell) = self.colab_shell(name) {
                for agent in row["agents"].as_array().into_iter().flatten() {
                    // Sets its folder aside. Whether the keys are gone is asked below, for all at once.
                    let _ = places(agent, "").and_then(|(tree, _)| shell.helper(&format!("leave {} {}/{tree}", field(agent, "id")?, shell.trees), None, 60));
                }
                if row["use"] == "desk" {
                    computer::close(&shell);
                }
            }
            if colab::keys_sent(&self.colab_dir(), name) {
                if let Err(error) = self.colab_shell(name).and_then(|shell| shell.helper("forget", None, 60)) {
                    if !force {
                        self.start_held(&row_agents(self, name));
                        return Err(format!("The API keys on that computer could not be removed. {error}"));
                    }
                    keys_left = true;
                }
            }
        }
        let mut was = "failed";
        self.colab_edit(name, |m| {
            was = m.state;
            m.ending = true;
            m.state = "saving";
            m.step = "Stopping…".into();
        });
        if let Err(error) = via.and_then(|via| via.stop(name)) {
            // Still running and still using units: never shown as gone, and its work is still saved.
            let mut on = false;
            self.colab_edit(name, |m| {
                on = m.shell.is_some();
                m.ending = false;
                m.state = if on { "online" } else { was };
                m.step.clear();
                m.error = format!("It may still be running and using compute units. {error}");
            });
            if on {
                self.start_held(&row_agents(self, name));
            }
            return Err(error);
        }
        self.store.apply("colab.remove", json!({"name": name}))?;
        colab::forget(&self.colab_dir(), name);
        locked(&self.colab.machines).remove(name);
        *locked(&self.colab.account) = None;
        (self.changed)();
        Ok(json!({"keysLeft": keys_left}))
    }

    fn colab_save_all(&self, name: &str, row: &Value) -> Result<(), String> {
        // One agent's trouble never keeps another's work from being saved.
        let failed: Vec<String> = row["agents"].as_array().into_iter().flatten().filter_map(|agent| {
            let saved = self.store.apply("session.get", json!({"sessionId": agent["id"]})).and_then(|session| self.colab_save(name, &session));
            saved.err().map(|e| format!("{}: {e}", field(agent, "name").unwrap_or("Agent")))
        }).collect();
        if !failed.is_empty() {
            return Err(failed.join(" "));
        }
        self.store.apply("colab.touch", json!({"name": name, "what": "saved"}))?;
        Ok(())
    }

    /// An agent's folder there, unfinished files too, onto its own branch here, which it returns; None
    /// when it never started there. No other branch, and nothing in the project's folder, changes.
    fn colab_save(&self, name: &str, session: &Value) -> Result<Option<String>, String> {
        let shell = self.colab_shell(name)?;
        let _one = locked(&self.colab.saving);
        let cwd = self.colab_repo(session)?;
        let (id, (tree, branch)) = (field(session, "id")?, places_in(&cwd, session)?);
        shell.helper(&format!("save {id} {}/{tree}", shell.trees), None, 180)?;
        if shell.run(&format!("git -C {HOME}/repos/{id}.git rev-parse -q --verify saved || true"), None, 30)?.is_empty() {
            return Ok(None);
        }
        let kept = format!("refs/century/colab/{id}");
        let last = commit_of(&cwd, &kept);
        shell.git(&cwd, &["fetch", "-q", "--no-tags", "--no-write-fetch-head", &colab::repo_url(id), &format!("+refs/heads/saved:{kept}")], 600)?;
        keep(&cwd, &branch, &last, &commit_of(&cwd, &kept)).map(Some)
    }

    /// Whether anything happened there lately: an agent worked, or the model answered.
    fn colab_active(&self, row: &Value, answered: &mut i64) -> bool {
        if row["use"] == "model" {
            let Ok(shell) = self.colab_shell(row["name"].as_str().unwrap_or("")) else { return true };
            let now = shell.helper("busy", None, 30).ok().and_then(|n| n.parse().ok()).unwrap_or(*answered);
            return std::mem::replace(answered, now) != now;
        }
        if row["use"] == "desk" {
            // What agents do with it is noted when they do it (colab/computer.rs); here, what still runs.
            let Ok(shell) = self.colab_shell(row["name"].as_str().unwrap_or("")) else { return true };
            return computer::busy(&shell);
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
        let command = tool(provider).ok_or("Only Claude, Codex and OpenCode terminal agents can run on another computer.")?;
        let profile = self.colab_profile(id, provider, computer)?;
        let prepared = self.prepared(id, run, provider, &profile)?;
        let default = crate::native_console::Tuning::default();
        let tune = if prepared.as_ref().is_some_and(|p| p.custom_model) { default } else { tuning(session) };
        let exe = PathBuf::from(format!("{}/bin/{command}", shell.home));
        let mut args = crate::native_console::launch_argv_with(&exe, true, &tune, prepared.as_ref(), None)?;
        args.insert(0, command.into());
        // Paths on this Mac, as they are over there.
        let here = agent_launch::state_dir(&self.db, id)?;
        let there = format!("{}/agents/{id}", shell.home);
        let board = super::board::cli_path()?.to_string_lossy().into_owned();
        let moved = |text: &str| text.replace(&*here.to_string_lossy(), &there).replace(&board, &format!("{}/bin/century-board", shell.home));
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

        let cwd = self.colab_repo(session)?;
        let (tree, branch) = places_in(&cwd, session)?;
        let tree = format!("{}/{tree}", shell.trees);
        self.colab_code(&shell, &cwd, id, &tree, &branch)?;
        let who = |key: &str, other: &str| worktree::git_non_interactive(&cwd, &["config", key]).ok().filter(|v| !v.is_empty()).unwrap_or_else(|| other.into());
        let spec = json!({"provider": provider, "tree": tree, "branch": branch, "files": files, "env": env,
            "args": args.iter().map(|a| moved(a)).collect::<Vec<_>>(),
            "gitName": who("user.name", "Century"), "gitEmail": who("user.email", "century@localhost")});
        if shell.vm {
            colab::sending_keys(&self.colab_dir(), computer)?;
        }
        shell.helper(&format!("agent {id}"), Some(spec.to_string().as_bytes()), 300).map_err(|e| format!("Could not prepare the agent on {computer}: {e}"))?;
        let _ = self.store.apply("colab.touch", json!({"name": computer}));
        self.open_ssh(&key, shell.terminal(&format!("exec python3 {HOME}/bin/century-remote.py run {id}")))
    }

    /// The project's code over there, once (see `start_from`). Files that are not committed, and ignored ones, stay on this device.
    fn colab_code(&self, shell: &Shell, cwd: &Path, id: &str, tree: &str, branch: &str) -> Result<(), String> {
        if shell.run(&format!("[ -d {tree}/.git ] && echo there || true"), None, 30)? == "there" {
            return Ok(());
        }
        let from = start_from(cwd, branch)?;
        shell.run(&format!("git init -q --bare {HOME}/repos/{id}.git"), None, 30)?;
        shell.git(cwd, &["push", "-q", "--no-verify", "-f", &colab::repo_url(id), &format!("{from}:refs/heads/start")], 1800)?;
        Ok(())
    }

    fn colab_key(&self, space: &str, name: &str) -> Result<String, String> {
        let secret = self.store.team("space-secret-get", &json!({"spaceId": space, "keyName": name})).ok();
        secret.as_ref().and_then(|s| s["value"].as_str()).filter(|v| !v.is_empty()).map(str::to_owned)
            .ok_or_else(|| format!("The key {name} is not saved on this device for this Space."))
    }

    /// The agent's own sign-in, or the key chosen for this computer. Never a subscription login.
    fn colab_profile(&self, id: &str, provider: &str, computer: &str) -> Result<Profile, String> {
        let raw = self.store.apply("agent.profile.launch", json!({"sessionId": id}))?;
        let mut profile = Profile::from_value(&raw);
        if let Some(api) = &profile.custom {
            let url = api["baseUrl"].as_str().unwrap_or("");
            if ["http://localhost", "http://127.", "http://[::1]"].iter().any(|l| url.starts_with(l)) {
                return Err("This agent's Custom API address is on this device, so it can't be reached from another computer.".into());
            }
        } else if provider == "OpenCode" {
            return Err("Give this OpenCode agent a Custom API first. Another computer has no other sign-in for it.".into());
        } else {
            let mut space = raw["spaceId"].as_str().unwrap_or("").to_owned();
            let shared = profile.api_key.is_none();
            if shared {
                // Chosen in the Space the computer was started from, whatever Space the agent is in.
                let row = self.colab_rows().into_iter().find(|r| r["name"] == computer).ok_or(NOT_ON)?;
                space = row["spaceId"].as_str().unwrap_or("").to_owned();
                let name = field(&row, "keyName")?;
                profile.api_key = Some((name.to_owned(), self.colab_key(&space, name)?));
            }
            let (name, key) = profile.api_key.clone().unwrap();
            self.store.key_fits_provider(&space, &name)?;
            let status = self.store.check_saved_key(&space, &name, Some((provider, &key)));
            // A key whose provider nobody named belongs to the first agent that used it there.
            if status == "conflict" || (shared && self.store.apply("colab.key-for", json!({"name": computer, "provider": provider}))? != provider) {
                return Err(format!("The key {name} belongs to another provider. Give this agent its own key."));
            }
            profile.warnings.extend(super::profiles::key_warning(status).map(str::to_owned));
        }
        Ok(profile)
    }
}

/// Waits while a stop is being carried out. False when the computer, or Century itself, is gone.
fn settled(weak: &Weak<Controller>, name: &str) -> bool {
    loop {
        let Some(c) = weak.upgrade().filter(|c| !c.closing.load(Ordering::Acquire)) else { return false };
        let ending = locked(&c.colab.machines).get(name).map(|m| m.ending);
        drop(c);
        match ending {
            None => return false,
            Some(false) => return true,
            Some(true) => std::thread::sleep(Duration::from_millis(300)),
        }
    }
}

/// One machine from start to stop. An error is shown on its row.
fn work(weak: &Weak<Controller>, name: &str, create: bool) -> Result<(), String> {
    let core = || weak.upgrade().filter(|c| !c.closing.load(Ordering::Acquire));
    let step = |text: &str| if let Some(c) = weak.upgrade() { c.colab_edit(name, |m| m.step = text.into()) };
    let Some(c) = core() else { return Ok(()) };
    let row = c.colab_rows().into_iter().find(|r| r["name"] == name).ok_or("That computer is already gone.")?;
    let via = Via::of(&row)?;
    let (bridge, dir) = (c.colab_bridge()?, c.colab_dir());
    drop(c);
    let port = row["port"].as_u64().unwrap_or(0) as u16;
    if create {
        via.start(name, row["machine"].as_str().unwrap_or("cpu"))?;
        // Stopped while Google was still starting it: it must not stay on.
        if !settled(weak, name) && weak.upgrade().is_some_and(|c| !c.colab_rows().iter().any(|r| r["name"] == name)) {
            return via.stop(name);
        }
    }
    let (mut tries, mut answered, mut used) = (0, -1, !create);
    loop {
        if !settled(weak, name) {
            return Ok(());
        }
        if !via.is_running(name)? {
            let why = if time_up(&row, crate::store::now_ms()) { TIME_UP } else { "Google closed this Colab computer. Work saved to git is still here." };
            return Err(why.into());
        }
        if tries == 0 {
            step("Connecting…");
        }
        let mut link = match Link::open(&via, &dir, name, bridge.port, port) {
            Ok(link) => link,
            Err(error) => {
                tries += 1;
                // The owner's VM may be off, or this device away from it, for as long as they like. One
                // that never connected has a wrong address, key or account: said at once.
                if if via.is_vm() { !used } else { tries >= 5 } {
                    if !used {
                        // New, with nothing on it: left on, it would only use units.
                        via.stop(name)?;
                    }
                    return Err(error);
                }
                step(&if via.is_vm() { format!("Trying again. {error}") } else { "Connecting…".into() });
                for _ in 0..(5 * tries).min(60) {
                    std::thread::sleep(Duration::from_secs(1));
                    if !settled(weak, name) {
                        return Ok(());
                    }
                }
                continue;
            }
        };
        (tries, used) = (0, true);
        let mut trouble = String::new();
        if let Some(ends) = row["endsAt"].as_i64().filter(|e| *e > 0) {
            // First of all: from here on it stops even if this device sleeps or Century is closed.
            let left = (ends + ENDS_LATER_MS - crate::store::now_ms()).max(30_000) / 1000;
            if let Err(error) = link.shell().helper(&format!("ends {left}"), None, 60) {
                via.stop(name)?;
                return Err(format!("It was stopped, because it could not be given a time limit. {error}"));
            }
        }
        if row["use"] == "model" {
            step("Downloading the model…");
            // The name was checked when the owner typed it.
            link.shell().helper(&format!("model {}", field(&row, "model")?), None, 3600)?;
        } else if row["use"] == "desk" {
            step("Setting up its desktop…");
            if let Err(error) = computer::prepare(&link.shell()) {
                if !via.is_vm() {
                    return Err(error);
                }
                // Commands still work there.
                trouble = format!("It has no screen, but agents can run commands on it. {error}");
            }
        } else {
            step("Installing the agents' tools…");
            colab::install_tools(&link, via.is_vm(), &TOOLS.iter().map(|t| t.2).collect::<Vec<_>>().join(" "))?;
        }
        if !settled(weak, name) {
            return Ok(());
        }
        let Some(c) = core() else { return Ok(()) };
        let shell = link.shell();
        c.colab_edit(name, |m| {
            (m.shell, m.about) = (Some(shell), link.about.clone());
            if !m.ending {
                (m.state, m.step, m.error) = ("online", String::new(), trouble);
            }
        });
        let _ = c.store.apply("colab.touch", json!({"name": name}));
        let _ = c.store.apply("colab.ready", json!({"name": name}));
        let ids: Vec<String> = row_agents(&c, name);
        c.start_held(&ids);
        drop(c);
        let (mut saved, mut checked) = (Instant::now(), Instant::now());
        while link.is_up() {
            std::thread::sleep(Duration::from_secs(1));
            if !settled(weak, name) {
                return Ok(());
            }
            let Some(c) = core() else { return Ok(()) };
            let row = c.colab_rows().into_iter().find(|r| r["name"] == name).unwrap_or_default();
            if let Some(m) = locked(&c.colab.machines).get_mut(name) {
                m.live.take_if(|l| l.unwatched());
            }
            if row["use"] == "agents" && saved.elapsed() > SAVE_EVERY {
                saved = Instant::now();
                let done = c.colab_save_all(name, &row);
                c.colab_edit(name, |m| m.error = done.err().map(|e| format!("Its work was not saved. {e}")).unwrap_or_default());
            }
            if row["stopAsked"] == 1 && c.colab_stop(name, false).is_ok() {
                return Ok(());
            }
            if time_up(&row, crate::store::now_ms()) {
                // The machine is about to end itself, so what can't be saved now is lost either way.
                if c.colab_stop(name, false).is_ok() || c.colab_stop(name, true).is_ok() {
                    return Ok(());
                }
                std::thread::sleep(Duration::from_secs(10));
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
        c.colab_edit(name, |m| {
            (m.shell, m.live) = (None, None);
            if !m.ending {
                (m.state, m.step, m.error) = ("lost", "Connecting again…".into(), String::new());
            }
        });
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

fn time_up(row: &Value, now: i64) -> bool {
    row["endsAt"].as_i64().is_some_and(|ends| ends > 0 && now >= ends)
}

/// Whether this session's agent runs on a Colab computer.
pub(super) fn is_there(session: &Value) -> bool {
    is_in_app(session) && session["computer"].as_str().is_some_and(|c| !c.is_empty())
}

/// A name for the owner's VM from its address. Names with "colab" in front are Colab's own.
fn vm_name(host: &str, taken: impl Fn(&str) -> bool) -> String {
    let first = host.split('.').next().filter(|f| !f.bytes().all(|b| b.is_ascii_digit())).map(worktree::slug).unwrap_or_default();
    let base: String = if first.is_empty() || first.starts_with("colab") { "vm".into() } else { first.chars().take(30).collect() };
    let (mut name, mut n) = (base.clone(), 1);
    while taken(&name) {
        n += 1;
        name = format!("{base}-{n}");
    }
    name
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
        let ends = |at: i64| json!({"endsAt": at});
        assert!(!time_up(&ends(5), 4) && time_up(&ends(5), 5) && !time_up(&ends(0), 9) && !time_up(&json!({}), 9));
        let rex = |name: &str, here: &str| places(&json!({"id": "1a2b-3c4d-5e", "name": name}), here).unwrap();
        assert_eq!(rex("Rex Jr; rm", "colab/other-9f9f9f9f"), ("agent-1a2b3c4d".into(), "colab/rex-jr-rm-1a2b3c4d".into()));
        // Renamed: the same folder and branch, so its work is still its own.
        assert_eq!(rex("Max", "colab/rex-jr-rm-1a2b3c4d\ncolab/other-9f9f9f9f"), ("agent-1a2b3c4d".into(), "colab/rex-jr-rm-1a2b3c4d".into()));
    }

    #[test]
    fn a_vm_gets_a_free_name() {
        assert_eq!(vm_name("studio.example.com", |_| false), "studio");
        assert_eq!(vm_name("studio.example.com", |n| matches!(n, "studio" | "studio-2")), "studio-3");
        for host in ["10.0.0.7", "colab-dev.example.com", "Colab"] {
            assert_eq!(vm_name(host, |n| n == "vm"), "vm-2", "{host}");
        }
    }

    #[test]
    fn saved_work_never_replaces_other_commits() {
        let tmp = tempfile::tempdir().unwrap();
        let repo = tmp.path();
        let git = |args: &[&str]| worktree::git_non_interactive(repo, args).unwrap();
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "user.name", "t"]);
        git(&["config", "user.email", "t@t"]);
        let mut at = 1_700_000_000;
        let mut commit = |parent: &str, text: &str| {
            at += 60;
            std::fs::write(repo.join("a"), text).unwrap();
            git(&["add", "a"]);
            let tree = git(&["write-tree"]);
            let mut args = vec!["-c".to_owned(), "user.useConfigOnly=true".into(), "commit-tree".into(), tree, "-m".into(), text.into()];
            if !parent.is_empty() {
                args.extend(["-p".into(), parent.into()]);
            }
            let out = std::process::Command::new("git").arg("-C").arg(repo).args(&args).env("GIT_COMMITTER_DATE", format!("{at} +0000")).output().unwrap();
            String::from_utf8(out.stdout).unwrap().trim().to_owned()
        };
        let base = commit("", "base");
        git(&["update-ref", "refs/heads/main", &base]);
        assert_eq!(start_from(repo, "colab/rex").unwrap(), base);
        // Two saves of unfinished work: neither has the other as its parent.
        let (one, two) = (commit(&base, "one"), commit(&base, "two"));
        assert_eq!(keep(repo, "colab/rex", "", &one).unwrap(), "colab/rex");
        assert_eq!(keep(repo, "colab/rex", &one, &two).unwrap(), "colab/rex");
        assert_eq!(commit_of(repo, "colab/rex"), two);
        // Someone went on from it here: that stays, and the next save gets its own branch.
        let mine = commit(&two, "mine");
        git(&["update-ref", "refs/heads/colab/rex", &mine]);
        assert_eq!(start_from(repo, "colab/rex").unwrap(), mine, "Colab starts from the newest");
        let three = commit(&base, "three");
        assert_eq!(keep(repo, "colab/rex", &two, &three).unwrap(), "colab/rex-2");
        assert_eq!((commit_of(repo, "colab/rex"), commit_of(repo, "colab/rex-2")), (mine, three.clone()));
        assert_eq!(start_from(repo, "colab/rex").unwrap(), three);
        // Checked out: its files and index would no longer match.
        git(&["reset", "-q", "--hard"]);
        git(&["checkout", "-q", "colab/rex-2"]);
        let four = commit(&three, "four");
        assert_eq!(keep(repo, "colab/rex", &three, &four).unwrap(), "colab/rex-3");
        assert_eq!(commit_of(repo, "HEAD"), three);
    }

    #[test]
    fn a_space_with_one_repository_uses_it() {
        let tmp = tempfile::tempdir().unwrap();
        let ws = tmp.path().to_path_buf();
        assert_eq!(one_repo(ws.clone()).unwrap(), ws);
        std::fs::create_dir_all(ws.join("repos/app/.git")).unwrap();
        std::fs::create_dir_all(ws.join("repos/notes")).unwrap();
        std::fs::create_dir_all(ws.join("repos/app-fix")).unwrap();
        std::fs::write(ws.join("repos/app-fix/.git"), "gitdir: x").unwrap();
        assert_eq!(one_repo(ws.clone()).unwrap(), ws.join("repos/app"));
        std::fs::create_dir_all(ws.join("repos/site/.git")).unwrap();
        assert!(one_repo(ws.clone()).unwrap_err().contains("(app, site)"));
        std::fs::create_dir_all(ws.join(".git")).unwrap();
        assert_eq!(one_repo(ws.clone()).unwrap(), ws);
    }

    /// From an agent's question to a computer that is gone again, with everything real but the owner:
    /// `cargo build --bin century-board && cargo test -- --ignored live_colab_is_asked --nocapture`.
    #[cfg(unix)]
    #[test]
    #[ignore = "starts a real Colab machine on the signed-in account"]
    fn live_colab_is_asked_for_allowed_used_and_given_back() {
        let tmp = tempfile::tempdir().unwrap();
        let db = tmp.path().join("t.db");
        let store = crate::store::Store::open(&db).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "W", "path": tmp.path()})).unwrap()["id"].clone();
        let task = store.apply("task.create", json!({"workspaceId": ws, "title": "Build"})).unwrap()["id"].clone();
        let rex = store.apply("session.create", json!({"workspaceId": ws, "name": "Rex", "provider": "Claude", "mode": "linked", "locator": "r", "taskId": task})).unwrap()["id"].as_str().unwrap().to_owned();
        // Named apart from the owner's own: `colab-desktop` may be theirs.
        store.apply("colab.add", json!({"name": "colab-desktop", "use": "model", "machine": "cpu"})).unwrap();
        store.apply("colab.add", json!({"name": "colab-desktop-2", "use": "model", "machine": "cpu"})).unwrap();
        let core = Arc::new(Controller::new(store.clone(), db.clone(), Arc::new(|| {})).unwrap());
        for name in ["colab-desktop", "colab-desktop-2"] {
            assert!(!Cli::find().unwrap().is_running(name).unwrap());
        }
        const NAME: &str = "colab-desktop-3";
        struct Off;
        impl Drop for Off {
            fn drop(&mut self) {
                let cli = Cli::find().unwrap();
                println!("stop {:?} still running {:?}", cli.stop(NAME), cli.is_running(NAME));
            }
        }
        let exe = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/debug/century-board");
        let board = |args: &[&str]| {
            let mut cmd = std::process::Command::new(&exe);
            crate::agent_env::clean(&mut cmd).args(args).env_remove("CENTURY_RUN_ID").env("CENTURY_BOARD_DB", &db).env("CENTURY_DB", &db).env("CENTURY_SESSION_ID", &rex);
            let out = cmd.output().unwrap();
            let text = String::from_utf8_lossy(&out.stdout).into_owned() + &String::from_utf8_lossy(&out.stderr);
            println!("--- {args:?}\n{text}");
            text
        };
        assert!(board(&["computer", "request", "--for", "Test the Linux build"]).contains("The owner is asked"));
        let card = store.apply("prompt.pending", json!({})).unwrap()[0].clone();
        println!("{}", card["spec"]);
        let _off = Off;
        // Only this loop runs: resume_colab would look for the two made-up ones.
        core.answer_prompt(&json!({"id": card["id"], "choice": "allow"})).unwrap();
        core.colab_allowed(true);
        let t = Instant::now();
        let ready = loop {
            let all = board(&["inbox"]);
            if all.contains("is ready for") || all.contains("did not start") { break all; }
            assert!(t.elapsed() < Duration::from_secs(400));
            std::thread::sleep(Duration::from_secs(10));
        };
        println!("after {:?}", t.elapsed());
        assert!(ready.contains(&format!("{NAME} is ready for")), "{ready}");
        assert!(board(&["computer", "run", "uname -s"]).starts_with("Linux\n"));
        assert!(board(&["computer", "screenshot"]).contains("Open this picture"));
        assert!(board(&["computer", "stop"]).contains("is being stopped"));
        let t = Instant::now();
        while core.colab_rows().iter().any(|r| r["name"] == NAME) {
            assert!(t.elapsed() < Duration::from_secs(90));
            std::thread::sleep(Duration::from_secs(1));
        }
        assert!(!Cli::find().unwrap().is_running(NAME).unwrap());
        // Allowed for the hour: the next one needs no question.
        assert!(board(&["computer", "request", "--for", "Again"]).contains("It is starting"));
        core.shutdown();
    }
}
