//! Another machine as one of the owner's computers: from Google Colab, or a Linux VM of their own.
//!
//! The VM (`Via::Vm`) is reached with the owner's own SSH key, as the account they gave. Century puts
//! its things in that account's ~/.century, takes no more rights than it has and never turns it off.
//!
//! The owner's own `colab` CLI starts and stops it. Colab takes one SSH connection per machine, so
//! Century keeps a single one open (`Link`) and does everything through it: a private SSH server on
//! the machine's loopback (agents' terminals, git, commands), the model server's port, and the way
//! back to the board. An agent there has no board of its own: its `century-board` is `remote.py`,
//! which hands each command to `Bridge`; that runs the real one here, as that agent only.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Output, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub(crate) mod computer;
pub(crate) mod live;

const REMOTE: &str = include_str!("colab/remote.py");
/// Ports on the Colab machine (loopback): Century's SSH server, the board, the model server.
const SSH_PORT: u16 = 47022;
const BOARD_PORT: u16 = 47023;
const MODEL_PORT: u16 = 11434;
/// Century's folder there, as a shell writes it. `Shell::home` is the whole path.
pub(crate) const HOME: &str = "~/.century";
const HOST: &str = "century-colab";
const NODE: &str = "https://nodejs.org/dist/latest-v22.x";
/// Where Colab keeps node and npm (its own login shell adds these, Century's SSH server does not),
/// and where Century puts them on a VM.
const PATH: &str = "export PATH=/opt/bin:/tools/node/bin:$HOME/.century/npm/bin:$HOME/.century/node/bin:$PATH; ";
const MAX_REQUEST: u64 = 80 * 1024 * 1024;

fn locked<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// `cmd` with a time limit: its output, or an error when it does not finish.
fn finish(mut cmd: Command, input: Option<&[u8]>, limit: Duration) -> Result<Output, String> {
    let name = Path::new(cmd.get_program()).file_name().unwrap_or_default().to_string_lossy().into_owned();
    cmd.stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() }).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("Could not run {name}: {e}"))?;
    let (mut out, mut err) = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
    let (out, err) = (std::thread::spawn(move || { let mut b = vec![]; let _ = out.read_to_end(&mut b); b }),
        std::thread::spawn(move || { let mut b = vec![]; let _ = err.read_to_end(&mut b); b }));
    if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
        let input = input.to_vec();
        std::thread::spawn(move || stdin.write_all(&input));
    }
    let end = Instant::now() + limit;
    loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            return Ok(Output { status, stdout: out.join().unwrap_or_default(), stderr: err.join().unwrap_or_default() });
        }
        if Instant::now() > end {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("{name} took too long."));
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn last_line(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    text.lines().map(str::trim).rfind(|l| !l.is_empty()).unwrap_or("No reason given.").chars().take(300).collect()
}

// ------------------------------------------------------------------ the owner's colab CLI

pub(crate) struct Cli(PathBuf);

impl Cli {
    pub(crate) fn find() -> Result<Self, String> {
        if cfg!(windows) {
            return Err("Colab computers work on a Mac for now.".into());
        }
        #[cfg(unix)]
        {
            let path = crate::native_console::augmented_path()?;
            if let Some(exe) = std::env::split_paths(&path).map(|d| d.join("colab")).find(|p| p.is_file()) {
                return Ok(Self(exe));
            }
        }
        Err("Install Google's Colab command line tool (google-colab-cli), sign in with it once, then try again.".into())
    }

    fn call(&self, args: &[&str], limit: u64) -> Result<String, String> {
        let mut cmd = Command::new(&self.0);
        crate::agent_env::clean(&mut cmd).args(args);
        let out = finish(cmd, None, Duration::from_secs(limit))?;
        let text = String::from_utf8_lossy(&out.stdout).into_owned() + &String::from_utf8_lossy(&out.stderr);
        if out.status.success() { Ok(text) } else { Err(format!("Colab: {}", last_line(text.as_bytes()))) }
    }

    /// Compute units left; an error when nobody is signed in.
    pub(crate) fn units(&self) -> Result<f64, String> {
        let text = self.call(&["usage"], 40).map_err(|_| "Sign in once with the colab command in a terminal, then try again.")?;
        balance(&text).ok_or_else(|| "Sign in once with the colab command in a terminal, then try again.".into())
    }

    pub(crate) fn is_running(&self, name: &str) -> Result<bool, String> {
        Ok(lists(&self.call(&["sessions"], 40)?, name))
    }

    pub(crate) fn start(&self, name: &str, machine: &str) -> Result<(), String> {
        let gpu = machine.to_ascii_uppercase();
        let mut args = vec!["new", "-s", name];
        if machine != "cpu" {
            args.extend(["--gpu", &gpu]);
        }
        self.call(&args, 240).map(drop)
    }

    pub(crate) fn stop(&self, name: &str) -> Result<(), String> {
        match self.call(&["stop", "-s", name], 60) {
            Err(e) if self.is_running(name).unwrap_or(true) => Err(e),
            _ => Ok(()),
        }
    }
}

fn balance(text: &str) -> Option<f64> {
    text.lines().find_map(|l| l.split_once("balance:")?.1.split_whitespace().next()?.replace(',', "").parse().ok())
}

fn lists(text: &str, name: &str) -> bool {
    text.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_')).any(|word| word == name)
}

// ------------------------------------------------------------------ where the machine is

/// The way to a machine, from its row in the store.
pub(crate) enum Via {
    Colab(Cli),
    Vm { address: String, port: u16, key: String },
}

impl Via {
    pub(crate) fn of(row: &Value) -> Result<Self, String> {
        if row["source"] != "vm" {
            return Cli::find().map(Self::Colab);
        }
        let text = |k: &str| row[k].as_str().unwrap_or("").to_owned();
        Ok(Self::Vm { address: text("address"), port: row["sshPort"].as_u64().unwrap_or(22) as u16, key: text("sshKey") })
    }

    pub(crate) fn is_vm(&self) -> bool {
        matches!(self, Self::Vm { .. })
    }

    /// A VM is the owner's to turn on and off, so for Century it is always there.
    pub(crate) fn is_running(&self, name: &str) -> Result<bool, String> {
        match self { Self::Colab(cli) => cli.is_running(name), Self::Vm { .. } => Ok(true) }
    }

    pub(crate) fn start(&self, name: &str, machine: &str) -> Result<(), String> {
        match self { Self::Colab(cli) => cli.start(name, machine), Self::Vm { .. } => Ok(()) }
    }

    pub(crate) fn stop(&self, name: &str) -> Result<(), String> {
        match self { Self::Colab(cli) => cli.stop(name), Self::Vm { .. } => Ok(()) }
    }
}

/// `user@host` in words SSH takes for nothing else.
pub(crate) fn address(text: &str) -> Result<(&str, &str), String> {
    let fine = |s: &str, more: &str| !s.is_empty() && s.len() <= 253 && s.starts_with(|c: char| c.is_ascii_alphanumeric() || c == '_') && s.chars().all(|c| c.is_ascii_alphanumeric() || more.contains(c));
    text.split_once('@').filter(|(user, host)| fine(user, "._-") && fine(host, ".-")).ok_or_else(|| "Write the address as user@host, for example agent@vm.example.com.".into())
}

/// The private keys in ~/.ssh that have their public half beside them. Names only.
pub(crate) fn ssh_keys() -> Vec<String> {
    let Some(home) = std::env::var_os("HOME") else { return Vec::new() };
    let mut names: Vec<String> = std::fs::read_dir(Path::new(&home).join(".ssh")).into_iter().flatten().flatten()
        .filter_map(|e| Some(e.file_name().to_str()?.strip_suffix(".pub")?.to_owned()).filter(|n| e.path().with_file_name(n).is_file())).collect();
    names.sort();
    names
}

/// The host key a VM shows, checked against the owner's known_hosts.
#[derive(Debug, PartialEq)]
pub(crate) enum Known {
    Yes(String),
    /// Never seen from this device: its fingerprint, for the owner to compare.
    New(String, String),
}

pub(crate) fn host_key(host: &str, port: u16) -> Result<Known, String> {
    let port = port.to_string();
    let run = |program: &str, args: &[&str], input: Option<&[u8]>| {
        let mut cmd = Command::new(program);
        cmd.args(args);
        finish(cmd, input, Duration::from_secs(20)).map(|o| String::from_utf8_lossy(&o.stdout).into_owned())
    };
    let shown = run("ssh-keyscan", &["-T", "10", "-p", &port, "-t", "ed25519,ecdsa,rsa", host], None)?;
    let at = if port == "22" { host.to_owned() } else { format!("[{host}]:{port}") };
    judged(&shown, &run("ssh-keygen", &["-F", &at], None)?, |line| {
        run("ssh-keygen", &["-lf", "-"], Some(line.as_bytes())).map(|t| t.split_whitespace().nth(1).unwrap_or("").to_owned())
    })
}

/// `shown`: what the machine offers; `known`: the lines this device has for that address.
fn judged(shown: &str, known: &str, print: impl Fn(&str) -> Result<String, String>) -> Result<Known, String> {
    let keys = |text: &str| -> Vec<String> {
        text.lines().filter(|l| !l.starts_with('#')).filter_map(|l| {
            let words: Vec<&str> = l.split_whitespace().collect();
            let kind = words.iter().position(|w| w.starts_with("ssh-") || w.starts_with("ecdsa-"))?;
            Some(format!("{} {}", words[kind], words.get(kind + 1)?))
        }).collect()
    };
    let marked = |mark: &str| known.lines().filter(|l| l.split_whitespace().next() == Some(mark)).collect::<Vec<_>>().join("\n");
    let (revoked, authority) = (keys(&marked("@revoked")), marked("@cert-authority"));
    let plain = known.lines().filter(|l| !l.starts_with('@')).collect::<Vec<_>>().join("\n");
    let (shown, known) = (keys(shown), keys(&plain));
    if shown.iter().any(|k| revoked.contains(k)) {
        return Err("Your known_hosts marks that computer's key as revoked, so Century does not connect to it.".into());
    }
    if let Some(key) = shown.iter().find(|k| known.contains(k)) {
        return Ok(Known::Yes(key.clone()));
    }
    let key = ["ssh-ed25519", "ecdsa-", "ssh-rsa"].iter().find_map(|t| shown.iter().find(|k| k.starts_with(t))).ok_or("Nothing answers with SSH at that address and port.")?;
    if !known.is_empty() {
        return Err("That computer shows a different key than the one in your known_hosts. If you did not reinstall it, someone may be in between. Check it with ssh in a terminal first.".into());
    }
    if !authority.is_empty() {
        return Err("Your known_hosts trusts that computer through a certificate authority, which Century can't check. Add the computer's own key to known_hosts first.".into());
    }
    let print = print(&format!("x {key}\n"))?;
    if !print.starts_with("SHA256:") {
        return Err("That computer's key could not be read.".into());
    }
    Ok(Known::New(key.clone(), print))
}

/// Keeps the host key the owner agreed to. Connections to this computer accept no other.
pub(crate) fn trust(dir: &Path, name: &str, key: &str) -> Result<(), String> {
    crate::agent_launch::private_dir(dir)?;
    crate::agent_launch::write_private(&dir.join(format!("{name}.known")), &format!("{name} {key}\n"))
}

/// What Century keeps on this device to reach it.
pub(crate) fn forget(dir: &Path, name: &str) {
    for end in ["conf", "known", "sent"] {
        let _ = std::fs::remove_file(dir.join(format!("{name}.{end}")));
    }
}

/// Whether an agent's keys were ever put on this computer, so that they have to be removed there.
pub(crate) fn keys_sent(dir: &Path, name: &str) -> bool {
    dir.join(format!("{name}.sent")).exists()
}

pub(crate) fn sending_keys(dir: &Path, name: &str) -> Result<(), String> {
    crate::agent_launch::write_private(&dir.join(format!("{name}.sent")), "")
}

// ------------------------------------------------------------------ the one connection

/// The open connection to a machine. Dropping it ends it, and every terminal on it.
pub(crate) struct Link {
    child: Child,
    _hold: ChildStdin,
    shell: Shell,
    /// What a VM says it is: "Ubuntu 24.04.1 LTS".
    pub(crate) about: String,
}

impl Drop for Link {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub(crate) fn free_port() -> Result<u16, String> {
    Ok(TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map_err(|e| e.to_string())?.port())
}

fn conf_quote(path: &Path) -> Result<String, String> {
    let text = path.to_str().filter(|t| !t.contains(['"', '\n', '%', '\''])).ok_or("The app data folder path contains characters SSH cannot quote.")?;
    Ok(format!("\"{text}\""))
}

impl Link {
    /// Connects, starts Century's own SSH server on the machine and puts the helper there.
    pub(crate) fn open(via: &Via, dir: &Path, name: &str, bridge: u16, model_port: u16) -> Result<Self, String> {
        crate::agent_launch::private_dir(dir)?;
        let cli = match via {
            Via::Colab(cli) => cli,
            Via::Vm { address, port, key } => return Self::open_vm(address, *port, key, dir, name, bridge),
        };
        let key = dir.join("key");
        if !key.is_file() {
            let mut cmd = Command::new("ssh-keygen");
            cmd.args(["-q", "-t", "ed25519", "-N", "", "-C", "century", "-f"]).arg(&key);
            let made = finish(cmd, None, Duration::from_secs(20))?;
            if !made.status.success() {
                return Err(format!("Could not make a key for Colab: {}", last_line(&made.stderr)));
            }
        }
        let public = std::fs::read_to_string(dir.join("key.pub")).map_err(|e| e.to_string())?;
        let port = free_port()?;
        let (conf, known) = (dir.join(format!("{name}.conf")), dir.join(format!("{name}.known")));
        let mut forwards = format!("  LocalForward 127.0.0.1:{port} 127.0.0.1:{SSH_PORT}\n  RemoteForward 127.0.0.1:{BOARD_PORT} 127.0.0.1:{bridge}\n");
        if model_port > 0 {
            forwards.push_str(&format!("  LocalForward 127.0.0.1:{model_port} 127.0.0.1:{MODEL_PORT}\n"));
        }
        let k = conf_quote(&key)?;
        // The outer hop runs inside Google's own signed-in tunnel, so its host key says nothing; the
        // inner one is pinned to the key read through it.
        crate::agent_launch::write_private(&conf, &format!(
            "Host century-tunnel\n  HostName colab\n  ProxyCommand {} ssh --proxy-mode -s {name} -i {k}\n  StrictHostKeyChecking no\n  UserKnownHostsFile /dev/null\n  ExitOnForwardFailure yes\n{forwards}\
             Host {HOST}\n  HostName 127.0.0.1\n  Port {port}\n  StrictHostKeyChecking yes\n  UserKnownHostsFile {}\n\
             Host *\n  User root\n  IdentityFile {k}\n  IdentitiesOnly yes\n  LogLevel ERROR\n  ConnectTimeout 30\n  ServerAliveInterval 20\n  ServerAliveCountMax 3\n",
            conf_quote(&cli.0)?, conf_quote(&known)?,
        ))?;
        let setup = format!(
            "set -e; umask 077; mkdir -p {HOME}/ssh {HOME}/bin {HOME}/repos /run/sshd; cd {HOME}/ssh; [ -f host ] || ssh-keygen -q -t ed25519 -N '' -f host; \
             echo '{}' > allowed; kill -0 $(cat pid 2>/dev/null) 2>/dev/null || /usr/sbin/sshd -f /dev/null -o ListenAddress=127.0.0.1 -o Port={SSH_PORT} \
             -o HostKey={HOME}/ssh/host -o AuthorizedKeysFile={HOME}/ssh/allowed -o PasswordAuthentication=no -o KbdInteractiveAuthentication=no \
             -o MaxStartups=50 -o PidFile={HOME}/ssh/pid; echo CENTURY $(cut -d' ' -f1,2 host.pub); exec cat >/dev/null", public.trim());
        let (link, host) = Self::hold(conf, &setup, "/root/.century", "/content")?;
        crate::agent_launch::write_private(&known, &format!("[127.0.0.1]:{port} {host}\n"))?;
        link.ready()
    }

    /// Straight to the owner's VM. Commands share this connection where the system allows it.
    fn open_vm(target: &str, port: u16, key: &str, dir: &Path, name: &str, bridge: u16) -> Result<Self, String> {
        let (user, host) = address(target)?;
        let (conf, known) = (dir.join(format!("{name}.conf")), dir.join(format!("{name}.known")));
        // A port of its own each time: after a lost connection the machine may still hold the last one.
        let board = 20_000 + (uuid::Uuid::new_v4().as_u128() % 12_000) as u16;
        let identity = if key.is_empty() { String::new() } else { format!("  IdentityFile {}\n  IdentitiesOnly yes\n", conf_quote(Path::new(key))?) };
        // The system's limit for a socket's path, with what ssh adds while it makes one.
        let socket = dir.join(format!("{name}.s"));
        let _ = std::fs::remove_file(&socket);
        let share = if socket.as_os_str().len() <= 80 { format!("  ControlPath {}\n", conf_quote(&socket)?) } else { String::new() };
        let master = if share.is_empty() { "" } else { "  ControlMaster yes\n" };
        crate::agent_launch::write_private(&conf, &format!(
            "Host century-tunnel\n{master}  ExitOnForwardFailure yes\n  RemoteForward 127.0.0.1:{board} 127.0.0.1:{bridge}\n\
             Host *\n  HostName {host}\n  Port {port}\n  User {user}\n  HostKeyAlias {name}\n  StrictHostKeyChecking yes\n  UserKnownHostsFile {}\n\
             \x20 GlobalKnownHostsFile /dev/null\n  BatchMode yes\n{identity}{share}  LogLevel ERROR\n  ConnectTimeout 20\n  ServerAliveInterval 20\n  ServerAliveCountMax 3\n",
            conf_quote(&known)?,
        ))?;
        let setup = format!(
            "umask 077; [ \"$(uname -s)\" = Linux ] || {{ echo 'That computer does not run Linux.' >&2; exit 1; }}; command -v python3 git >/dev/null || {{ echo 'Install python3 and git on that computer first.' >&2; exit 1; }}; \
             mkdir -p {HOME}/bin {HOME}/repos {HOME}/work && echo {board} > {HOME}/board-port && . /etc/os-release; echo \"CENTURY $HOME|$PRETTY_NAME\"; exec cat >/dev/null");
        let (mut link, said) = Self::hold(conf, &setup, "", "")?;
        let (home, about) = said.split_once('|').unwrap_or((&said, ""));
        if !home.starts_with('/') || home.contains(['\'', '"', ' ', '\\']) {
            return Err("Century can't use that account's home folder.".into());
        }
        link.shell.home = format!("{home}/.century");
        link.shell.trees = format!("{home}/.century/work");
        link.shell.vm = true;
        link.about = about.chars().take(60).collect();
        link.ready()
    }

    /// Opens the connection and keeps it open; what the machine said after "CENTURY ".
    fn hold(conf: PathBuf, setup: &str, home: &str, trees: &str) -> Result<(Self, String), String> {
        let mut cmd = Command::new("ssh");
        crate::agent_env::clean(&mut cmd).arg("-F").arg(&conf).args(["century-tunnel", setup]);
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| format!("Could not run ssh: {e}"))?;
        let (hold, out, mut err) = (child.stdin.take().unwrap(), child.stdout.take().unwrap(), child.stderr.take().unwrap());
        let link = Self { child, _hold: hold, shell: Shell { conf, home: home.into(), trees: trees.into(), vm: false }, about: String::new() };
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let line = BufReader::new(out).lines().map_while(Result::ok).find_map(|l| l.strip_prefix("CENTURY ").map(str::to_owned));
            let _ = tx.send(line.ok_or(()));
        });
        let why = Arc::new(Mutex::new(String::new()));
        let sink = why.clone();
        std::thread::spawn(move || {
            let mut part = [0u8; 4096];
            while let Ok(n @ 1..) = err.read(&mut part) {
                let mut all = locked(&sink);
                if all.len() < 8192 {
                    all.push_str(&String::from_utf8_lossy(&part[..n]));
                }
            }
        });
        let Ok(Ok(host)) = rx.recv_timeout(Duration::from_secs(60)) else {
            std::thread::sleep(Duration::from_millis(200));
            return Err(format!("Could not connect to the computer: {}", last_line(locked(&why).as_bytes())));
        };
        Ok((link, host))
    }

    fn ready(self) -> Result<Self, String> {
        self.run(&format!("cat > {HOME}/bin/century-remote.py && ln -sf century-remote.py {HOME}/bin/century-board && chmod 700 {HOME}/bin/century-remote.py"), Some(REMOTE.as_bytes()), 40)?;
        Ok(self)
    }

    pub(crate) fn is_up(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }

    pub(crate) fn shell(&self) -> Shell {
        self.shell.clone()
    }

    fn run(&self, script: &str, input: Option<&[u8]>, limit: u64) -> Result<String, String> {
        self.shell.run(script, input, limit)
    }
}

/// Commands on the machine, over the open link. Cheap to copy; useless once the link is gone.
#[derive(Clone)]
pub(crate) struct Shell {
    conf: PathBuf,
    /// Century's folder there, and the folder the agents' projects are in.
    pub(crate) home: String,
    pub(crate) trees: String,
    /// The owner's own computer, not one of Colab's.
    pub(crate) vm: bool,
}

impl Shell {
    /// The link Century's window holds to this computer, for a `century-board` that runs beside it.
    /// Commands fail when it is closed: its port is gone, and the host key is pinned.
    fn beside(dir: &Path, name: &str) -> Self {
        Self { conf: dir.join(format!("{name}.conf")), home: String::new(), trees: String::new(), vm: false }
    }

    /// `script` is Century's own text with checked names in it, never the owner's or an agent's.
    pub(crate) fn run(&self, script: &str, input: Option<&[u8]>, limit: u64) -> Result<String, String> {
        let mut cmd = Command::new("ssh");
        crate::agent_env::clean(&mut cmd).arg("-F").arg(&self.conf).args([HOST, &format!("{PATH}{script}")]);
        let out = finish(cmd, input, Duration::from_secs(limit))?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
        } else {
            // 255 is ssh's own: with nothing said, the connection went.
            Err(if out.status.code() == Some(255) && out.stderr.trim_ascii().is_empty() { "The connection to the computer was lost.".into() } else { last_line(&out.stderr) })
        }
    }

    /// A command that stays open, its input and output with it (live.rs).
    fn open(&self, script: &str) -> Result<Child, String> {
        let mut cmd = Command::new("ssh");
        crate::agent_env::clean(&mut cmd).arg("-F").arg(&self.conf).args([HOST, &format!("{PATH}{script}")]);
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| format!("Could not run ssh: {e}"))
    }

    pub(crate) fn helper(&self, args: &str, input: Option<&[u8]>, limit: u64) -> Result<String, String> {
        self.run(&format!("python3 {HOME}/bin/century-remote.py {args}"), input, limit)
    }

    /// The arguments of a local `ssh` that opens a terminal there.
    pub(crate) fn terminal(&self, command: &str) -> Vec<String> {
        vec!["-F".into(), self.conf.to_string_lossy().into_owned(), "-t".into(), HOST.into(), format!("{PATH}{command}")]
    }

    /// git in `repo` on this device, with the machine as a remote.
    pub(crate) fn git(&self, repo: &Path, args: &[&str], limit: u64) -> Result<String, String> {
        let mut cmd = Command::new("git");
        cmd.arg("-C").arg(repo).args(args).env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_SSH_COMMAND", format!("ssh -F '{}'", self.conf.to_string_lossy()));
        let out = finish(cmd, None, Duration::from_secs(limit))?;
        if out.status.success() {
            Ok(String::from_utf8_lossy(&out.stdout).trim().to_owned())
        } else {
            Err(format!("git {}: {}", args.first().unwrap_or(&""), last_line(&out.stderr)))
        }
    }
}

/// The agents' tools, installed once. On a VM they go to Century's own folder, with Node.js if it has none.
pub(crate) fn install_tools(link: &Link, vm: bool, packages: &str) -> Result<(), String> {
    let npm = if vm {
        format!("{{ command -v npm >/dev/null || {{ case $(uname -m) in x86_64) a=x64;; *) a=arm64;; esac; cd {HOME} && f=$(curl -fsSL {NODE}/SHASUMS256.txt | grep -o \"[0-9a-f]* *node-v[0-9.]*-linux-$a.tar.xz\") \
            && n=${{f##* }} && curl -fsSLO {NODE}/$n && echo \"$f\" | sha256sum -c --quiet && mkdir -p node && tar -xJf $n -C node --strip-components=1 && rm -f $n; }}; }} && npm i -g --silent --prefix {HOME}/npm")
    } else { "npm i -g --silent".into() };
    link.shell().run(&format!("command -v claude >/dev/null && command -v codex >/dev/null && command -v opencode >/dev/null || {{ {npm} {packages}; }}"), None, 900)
        .map(drop).map_err(|e| format!("Could not install the agents' tools: {e}"))
}

pub(crate) fn repo_url(session: &str) -> String {
    format!("{HOST}:{HOME}/repos/{session}.git")
}

// ------------------------------------------------------------------ the board, for agents there

struct Guest {
    session: String,
    run: String,
    waiting: usize,
    active: Instant,
}

/// Runs board commands for agents on Colab computers. Each has its own token, and with it only its
/// own name: no other session, no other project, no file of this device (store/guest.rs).
pub(crate) struct Bridge {
    pub(crate) port: u16,
    guests: Arc<Mutex<HashMap<String, Guest>>>,
}

const COMMANDS: &[&str] = &[
    "joined", "members", "thread", "context", "inbox", "wait", "read", "search", "handoff", "profile", "post", "reply", "ask", "steps",
    "step-add", "step-done", "files", "join", "leave", "card-add", "move", "cards-propose", "memory", "remember", "setup", "issues",
    "issue-claim", "issue-move", "issue-close", "cards", "card-claim", "card-move", "card-show", "card-note", "share", "prompt-hook", "status-line",
    "--help", "-h", "help",
];

/// The commands an agent on another machine may run. Whose name they act in, and which cards and files
/// they reach, is checked where they use them: store/guest.rs.
fn allowed(args: &[String], files: usize) -> Result<(), String> {
    let op = args.first().map(String::as_str).unwrap_or("--help");
    if !COMMANDS.contains(&op) {
        return Err(format!("century-board {op} is not available on another computer."));
    }
    if files > 8 {
        return Err("Attach at most 8 files to one message.".into());
    }
    Ok(())
}

/// The files of one command, gone from this device when it ends, however it ends.
struct Sent(PathBuf);

impl Drop for Sent {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

impl Bridge {
    /// `board`: the century-board program; `db`: the board it opens; `inbox`: a private folder.
    pub(crate) fn start(board: PathBuf, db: PathBuf, inbox: PathBuf) -> Result<Self, String> {
        let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        let guests: Arc<Mutex<HashMap<String, Guest>>> = Arc::default();
        let known = guests.clone();
        std::thread::Builder::new().name("century-colab-board".into()).spawn(move || {
            for stream in listener.incoming().flatten() {
                let (known, board, db, inbox) = (known.clone(), board.clone(), db.clone(), inbox.clone());
                std::thread::spawn(move || {
                    let answer = serve(&stream, &known, &board, &db, &inbox).unwrap_or_else(|e| json!({"code": 1, "stderr": format!("{e}\n")}));
                    let _ = (&stream).write_all(format!("{answer}\n").as_bytes());
                });
            }
        }).map_err(|e| e.to_string())?;
        Ok(Self { port, guests })
    }

    /// A new token for this agent's run; the ones before stop working.
    pub(crate) fn admit(&self, session: &str, run: &str) -> String {
        let token = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
        let mut guests = locked(&self.guests);
        guests.retain(|_, g| g.session != session);
        guests.insert(token.clone(), Guest { session: session.into(), run: run.into(), waiting: 0, active: Instant::now() });
        token
    }

    /// The agent no longer runs on Colab: whatever it left behind there can't use the board as it.
    pub(crate) fn revoke(&self, session: &str) {
        locked(&self.guests).retain(|_, g| g.session != session);
    }

    /// Whether the agent sits in `century-board wait`, and how long ago it last did anything else.
    pub(crate) fn seen(&self, session: &str) -> Option<(bool, Duration)> {
        locked(&self.guests).values().find(|g| g.session == session).map(|g| (g.waiting > 0, g.active.elapsed()))
    }
}

fn serve(stream: &TcpStream, guests: &Mutex<HashMap<String, Guest>>, board: &Path, db: &Path, inbox: &Path) -> Result<Value, String> {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(120)));
    let mut line = String::new();
    BufReader::new(stream.take(MAX_REQUEST)).read_line(&mut line).map_err(|_| "The request did not arrive.")?;
    let ask: Value = serde_json::from_str(&line).map_err(|_| "The request is not valid.")?;
    let token = ask["token"].as_str().unwrap_or("");
    let (session, run) = locked(guests).get(token).map(|g| (g.session.clone(), g.run.clone())).ok_or("This agent is no longer connected to Century.")?;
    let mut args: Vec<String> = ask["args"].as_array().into_iter().flatten().filter_map(|a| a.as_str().map(str::to_owned)).collect();
    let files = ask["files"].as_array().cloned().unwrap_or_default();
    allowed(&args, files.len())?;
    let waits = args.first().is_some_and(|a| a == "wait");
    let mark = |by: i64| {
        if let Some(g) = locked(guests).get_mut(token) {
            if waits { g.waiting = g.waiting.saturating_add_signed(by as isize) } else { g.active = Instant::now() }
        }
    };
    let sent = Sent(inbox.join(uuid::Uuid::new_v4().to_string()));
    for (i, file) in files.iter().enumerate() {
        let name = Path::new(file["name"].as_str().unwrap_or("")).file_name().map(|n| n.to_string_lossy().into_owned()).filter(|n| !n.starts_with('.')).unwrap_or_else(|| "file".into());
        let data = STANDARD.decode(file["data"].as_str().unwrap_or("")).map_err(|_| "The file did not arrive whole.")?;
        let folder = sent.0.join(i.to_string());
        crate::agent_launch::private_dir(&folder)?;
        std::fs::write(folder.join(&name), data).map_err(|e| e.to_string())?;
        for arg in args.iter_mut().filter(|a| **a == format!("@century-file:{i}")) {
            *arg = folder.join(&name).to_string_lossy().into_owned();
        }
    }
    let mut cmd = Command::new(board);
    crate::agent_env::clean(&mut cmd).args(&args).env("CENTURY_BOARD_DB", db).env("CENTURY_DB", db)
        .env("CENTURY_SESSION_ID", &session).env("CENTURY_RUN_ID", &run).env(crate::store::guest::ENV, &sent.0);
    let input = STANDARD.decode(ask["stdin"].as_str().unwrap_or("")).unwrap_or_default();
    mark(1);
    // Longer than the CLI's own longest wait and the permission hook's.
    let done = finish(cmd, Some(&input), Duration::from_secs(2 * 3600));
    mark(-1);
    let done = done?;
    Ok(json!({"code": done.status.code().unwrap_or(1), "stdout": String::from_utf8_lossy(&done.stdout), "stderr": String::from_utf8_lossy(&done.stderr)}))
}

#[cfg(test)]
mod tests;
