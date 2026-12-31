//! Remote actions: the owner's phone (or another computer) asks this computer to do something with
//! the agents it runs. Off until the owner turns it on here (`desktop.remoteSet`).
//!
//! One WebSocket per relay to `GET /v1/link` (relay/src/link.ts). The relay only passes frames on and
//! stamps who sent them; it opens a link for the full relay password only.
//!
//! What keeps this in bounds:
//! - [`ACTIONS`] is the whole list. Anything else is refused, and each action names the parameters it
//!   takes, so nothing else of a request reaches the controller. Not in it: keys and settings, files on
//!   disk, folders, updates, removing projects, and this switch itself.
//! - An order is only about a project of a Space on the relay it came through (store/remote.rs checks
//!   every ID it names). Local projects, and Spaces of another relay, are out of reach.
//! - A command an agent asked for runs only when the order holds the same command.
//! - Agents have no way in: the `century-board` command has nothing that sends or answers here.
//! - Each order is written down with the device it came from, and Settings shows the last ones. The
//!   device's name is what that device says it is. The relay password is what is checked.
use crate::controller::Controller;
use crate::team::Team;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tungstenite::{client::IntoClientRequest, http, Message, WebSocket};

/// How often the switch and the relays are looked at.
const LOOK_EVERY: Duration = Duration::from_secs(2);
const PING_EVERY: Duration = Duration::from_secs(30);
/// Nothing heard for this long: the connection is gone, whatever the socket says.
const SILENT: Duration = Duration::from_secs(75);
const BACKOFF: [u64; 5] = [2, 5, 15, 30, 60];
/// A relay that has no link yet, or refuses this device.
const LATER: Duration = Duration::from_secs(10 * 60);
/// Orders worked on at the same time, for one relay.
const AT_ONCE: usize = 16;
/// The relay's largest frame, with room for the envelope.
const RESULT_MAX: usize = 240 * 1024;

/// An action: its name on the link, the operation behind it here ("" is handled in [`act`]), the
/// parameters it takes, and whether it changes something (then it is written down).
struct Action(&'static str, &'static str, &'static [&'static str], bool);

const ACTIONS: &[Action] = &[
    Action("board", "", &[], false),
    Action("agent.create", "", &["workspaceId", "name", "provider", "mode", "taskId", "model", "effort", "worktree", "firstMessage"], true),
    Action("agent.start", "session.reopen", &["sessionId"], true),
    Action("agent.stop", "", &["sessionId"], true),
    Action("agent.model", "session.configure", &["sessionId", "model", "effort", "restart"], true),
    Action("agent.models", "session.models", &["workspaceId", "provider"], false),
    Action("agent.look", "", &["sessionId", "promptId", "at"], false),
    Action("agent.type", "", &["sessionId", "promptId", "data"], true),
    Action("agent.log", "session.logs", &["sessionId"], false),
    Action("run.start", "", &["promptId", "command"], true),
    Action("run.stop", "run.stop", &["promptId"], true),
    Action("prompt.answer", "prompt.answer", &["promptId", "choice", "text", "answers", "selected", "other"], true),
    Action("work.status", "worktree.status", &["sessionId"], false),
    Action("work.changes", "review.summary", &["taskId", "sessionId", "base", "scope"], false),
    Action("work.file", "review.file", &["taskId", "sessionId", "base", "scope", "section", "path", "head"], false),
    Action("work.commit", "worktree.commit", &["sessionId", "message"], true),
    Action("work.merge", "worktree.merge", &["sessionId"], true),
    Action("night.shift", "desktop.nightShift", &["workspaceId", "keep", "usd", "startMin", "endMin", "nightly"], true),
    Action("night.card", "desktop.nightCard", &["workspaceId", "taskId", "sessionId", "picked", "spaceId", "title", "rank"], true),
    Action("night.go", "desktop.nightGo", &["workspaceId", "action"], true),
    Action("routine.save", "desktop.routineSave", &["routineId", "workspaceId", "sessionId", "title", "body", "days", "atMin", "onlyNew"], true),
    Action("routine.enable", "desktop.routineEnable", &["routineId", "enabled"], true),
    Action("routine.delete", "desktop.routineDelete", &["routineId"], true),
    Action("routine.run", "desktop.routineRun", &["routineId"], true),
    Action("memory.get", "desktop.memoryGet", &["workspaceId"], false),
    Action("memory.change", "desktop.memoryChange", &["workspaceId", "action", "id", "text", "ref", "replaces", "taskId", "messageId"], true),
    Action("usage", "insights.read", &["workspaceId", "byCard"], false),
    Action("quotas", "", &["workspaceId"], false),
];

/// Parameters that name something, checked by `remote.check` before anything happens.
const NAMES: [&str; 6] = ["workspaceId", "taskId", "sessionId", "promptId", "routineId", "spaceId"];

/// Which relays this computer is linked to, for Settings.
#[derive(Default)]
pub(crate) struct Links(Mutex<BTreeMap<String, Link>>);

#[derive(Clone, PartialEq, Eq, Debug)]
struct Link {
    /// The relay as it was when this link was wanted; another one means a new link.
    print: String,
    label: String,
    state: &'static str,
}

impl Links {
    fn all(&self) -> std::sync::MutexGuard<'_, BTreeMap<String, Link>> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn wanted(&self, key: &str, print: &str) -> bool {
        self.all().get(key).is_some_and(|l| l.print == print)
    }

    fn say(&self, key: &str, print: &str, state: &'static str) {
        if let Some(link) = self.all().get_mut(key).filter(|l| l.print == print) {
            link.state = state;
        }
    }
}

/// `desktop.remoteGet` and `desktop.remoteSet {on}`.
pub(crate) fn settings(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    if op == "desktop.remoteSet" {
        team.store().apply("remote.set", json!({"on": p["on"]}))?;
    }
    let mut out = team.store().apply("remote.get", json!({}))?;
    out["relays"] = team.remote().all().iter().map(|(id, l)| json!({"relayId": id, "label": l.label, "state": l.state})).collect();
    Ok(out)
}

fn pick(p: &Value, keys: &[&str]) -> Map<String, Value> {
    keys.iter().filter_map(|k| Some(((*k).to_owned(), p.get(*k).filter(|v| !v.is_null())?.clone()))).collect()
}

/// One order from another device, checked and done.
fn act(team: &Arc<Team>, core: &Arc<Controller>, relay: &str, from: &Value, op: &str, params: &Value) -> Result<Value, String> {
    let Action(name, inner, keys, changes) = ACTIONS.iter().find(|a| a.0 == op).ok_or("This computer does not do that for another device.")?;
    let mut p = pick(params, keys);
    let store = team.store();
    let mut named = pick(params, &NAMES);
    named.retain(|k, _| p.contains_key(k));
    let target = NAMES.iter().rev().find_map(|k| named.get(*k)).cloned().unwrap_or(Value::Null);
    if *name == "board" {
        let on = store.apply("remote.get", json!({}))?["on"] == true;
        if !on {
            return Err("This computer does not take orders from other devices.".into());
        }
        return core.remote_board(&store.apply("remote.scope", json!({"relay": relay}))?);
    }
    named.insert("relay".into(), json!(relay));
    store.apply("remote.check", Value::Object(named))?;
    if *changes {
        // Before it is done, so an order that ends this program is on the list too.
        store.apply("remote.note", json!({"relay": relay, "deviceId": from["from"], "device": from["fromName"], "op": name, "target": target}))?;
    }
    for (theirs, ours) in [("promptId", "id"), ("routineId", "id")] {
        if !inner.is_empty() {
            if let Some(id) = p.remove(theirs) {
                p.insert(ours.into(), id);
            }
        }
    }
    let id = || p.get("sessionId").and_then(Value::as_str).ok_or("Missing sessionId.");
    match *name {
        "agent.create" => {
            // Always inside Century, in the project's own folder.
            if p.get("mode").is_none_or(|m| m != "managed") {
                p.insert("mode".into(), json!("linked"));
                p.insert("inApp".into(), json!(true));
            }
            crate::route(team, core, "session.create", Value::Object(p))
        }
        "agent.stop" => core.remote_stop(id()?),
        "agent.look" => core.remote_look(&Value::Object(p)),
        "agent.type" => core.remote_type(&Value::Object(p)),
        "run.start" => core.remote_run(&Value::Object(p)),
        "quotas" => crate::route(team, core, "quotas.live", json!({})),
        "memory.get" | "memory.change" => {
            let mut out = crate::route(team, core, inner, Value::Object(p))?;
            if let Some(o) = out.as_object_mut() {
                o.remove("path");
            }
            Ok(out)
        }
        _ => crate::route(team, core, inner, Value::Object(p)),
    }
}

/// The answer frame. The relay drops a frame that is too large, and the phone would wait for ever.
fn answer(to: &Value, id: &Value, done: Result<Value, String>) -> String {
    let frame = match done {
        Ok(result) => json!({"t": "result", "id": id, "to": to, "ok": true, "result": result}),
        Err(error) => json!({"t": "result", "id": id, "to": to, "ok": false, "error": error}),
    };
    let text = frame.to_string();
    if text.len() <= RESULT_MAX {
        return text;
    }
    json!({"t": "result", "id": id, "to": to, "ok": false, "error": "This is too large to send. Open it on that computer."}).to_string()
}

/// Watches the switch and the relays, and keeps one link per relay.
pub(crate) fn start(team: Arc<Team>, core: Arc<Controller>) {
    std::thread::spawn(move || {
        while !team.is_stopping() {
            let next = wanted(&team);
            let fresh: Vec<(String, String)> = {
                let mut links = team.remote().all();
                links.retain(|key, l| next.get(key).is_some_and(|n| n.print == l.print));
                next.into_iter()
                    .filter(|(key, _)| !links.contains_key(key))
                    .collect::<Vec<_>>()
                    .into_iter()
                    .map(|(key, link)| {
                        let print = link.print.clone();
                        links.insert(key.clone(), link);
                        (key, print)
                    })
                    .collect()
            };
            for (key, print) in fresh {
                let (team, core) = (team.clone(), core.clone());
                std::thread::spawn(move || keep(&team, &core, &key, &print));
            }
            std::thread::sleep(LOOK_EVERY);
        }
    });
}

/// The relays to be linked to now: none while the switch is off.
fn wanted(team: &Team) -> BTreeMap<String, Link> {
    let mut out = BTreeMap::new();
    let store = team.store();
    if store.apply("remote.get", json!({})).is_ok_and(|s| s["on"] == true) {
        let routes = store.relay_route("route-partitions", &json!({})).unwrap_or_default();
        for row in routes["spaces"].as_array().into_iter().flatten() {
            let key = row["relayId"].as_str().unwrap_or("");
            if out.contains_key(key) || (!key.is_empty() && row["state"] != "connected") {
                continue;
            }
            if store.apply("remote.scope", json!({"relay": key})).is_ok_and(|s| s.as_array().is_some_and(|s| !s.is_empty())) {
                let print = if key.is_empty() {
                    // The first relay setting has no generation: a changed address or password is another link.
                    let cfg = store.team("relay-config-get", &json!({})).unwrap_or_default();
                    format!("{:x}", Sha256::digest(cfg.to_string()))
                } else {
                    row["generation"].to_string()
                };
                out.insert(key.to_owned(), Link { print, label: row["label"].as_str().unwrap_or("").to_owned(), state: "connecting" });
            }
        }
    }
    out
}

/// Why a link ended, and when to try again.
enum End {
    /// It worked for a while: start over with short waits.
    Dropped,
    Failed,
    /// The relay has no link route yet.
    Old,
    Refused,
}

fn keep(team: &Arc<Team>, core: &Arc<Controller>, key: &str, print: &str) {
    let on = || !team.is_stopping() && team.remote().wanted(key, print);
    let mut tries = 0;
    while on() {
        let end = open(team, key).map_or_else(|end| end, |socket| {
            team.remote().say(key, print, "on");
            let since = Instant::now();
            serve(team, core, key, socket, &on);
            // Another copy of this computer's board that keeps taking the link over is not a reason to hurry.
            if since.elapsed() > SILENT { End::Dropped } else { End::Failed }
        });
        let (state, wait) = match end {
            End::Dropped => {
                tries = 0;
                ("connecting", Duration::from_secs(BACKOFF[0]))
            }
            End::Failed => {
                let wait = BACKOFF[tries.min(BACKOFF.len() - 1)];
                tries += 1;
                ("connecting", Duration::from_secs(wait))
            }
            End::Old => ("old", LATER),
            End::Refused => ("refused", LATER),
        };
        team.remote().say(key, print, state);
        let until = Instant::now() + wait;
        while on() && Instant::now() < until {
            std::thread::sleep(Duration::from_millis(250));
        }
    }
}

/// The connection: plain only to this computer itself, as the relay settings allow.
enum Pipe {
    Plain(TcpStream),
    Tls(Box<rustls::StreamOwned<rustls::ClientConnection, TcpStream>>),
}

impl Pipe {
    fn socket(&self) -> &TcpStream {
        match self {
            Pipe::Plain(s) => s,
            Pipe::Tls(s) => &s.sock,
        }
    }
}

impl std::io::Read for Pipe {
    fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
        match self {
            Pipe::Plain(s) => s.read(buf),
            Pipe::Tls(s) => s.read(buf),
        }
    }
}

impl std::io::Write for Pipe {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        match self {
            Pipe::Plain(s) => s.write(buf),
            Pipe::Tls(s) => s.write(buf),
        }
    }
    fn flush(&mut self) -> std::io::Result<()> {
        match self {
            Pipe::Plain(s) => s.flush(),
            Pipe::Tls(s) => s.flush(),
        }
    }
}

fn open(team: &Team, key: &str) -> Result<WebSocket<Pipe>, End> {
    let ctx = team.profile_context(Some(key).filter(|k| !k.is_empty())).map_err(|_| End::Failed)?;
    let (url, secret) = team.credentials(&ctx).map_err(|_| End::Failed)?;
    let me = team.store().team("space-device-info", &json!({})).map_err(|_| End::Failed)?;
    let url = link_url(&url, &me).ok_or(End::Failed)?;
    connect(&url, &secret)
}

/// The address of the link on the relay at `base`.
fn link_url(base: &str, me: &Value) -> Option<tauri::Url> {
    let mut url = tauri::Url::parse(base).ok()?;
    let local = matches!(url.host_str()?, "localhost" | "127.0.0.1" | "[::1]");
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return None;
    }
    url.set_path("/v1/link");
    url.set_fragment(None);
    url.query_pairs_mut()
        .clear()
        .append_pair("device", me["deviceId"].as_str()?)
        .append_pair("name", me["deviceName"].as_str().unwrap_or("Computer"))
        .append_pair("platform", std::env::consts::OS)
        .append_pair("serves", "1");
    Some(url)
}

fn connect(url: &tauri::Url, secret: &str) -> Result<WebSocket<Pipe>, End> {
    let host = url.host_str().ok_or(End::Failed)?.trim_matches(['[', ']']).to_owned();
    let port = url.port_or_known_default().ok_or(End::Failed)?;
    let mut tcp = None;
    for at in (host.as_str(), port).to_socket_addrs().map_err(|_| End::Failed)? {
        if let Ok(s) = TcpStream::connect_timeout(&at, Duration::from_secs(8)) {
            tcp = Some(s);
            break;
        }
    }
    let tcp = tcp.ok_or(End::Failed)?;
    let slow = Some(Duration::from_secs(12));
    tcp.set_read_timeout(slow).and_then(|_| tcp.set_write_timeout(slow)).map_err(|_| End::Failed)?;
    let _ = tcp.set_nodelay(true);
    let tls = url.scheme() == "https";
    let pipe = if tls {
        let mut roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
        // The other relay calls go through Node, which reads this too (a company's own certificate).
        if let Some(own) = std::env::var_os("NODE_EXTRA_CA_CERTS") {
            use rustls::pki_types::{pem::PemObject, CertificateDer};
            for cert in CertificateDer::pem_file_iter(own).into_iter().flatten().flatten() {
                let _ = roots.add(cert);
            }
        }
        let config = rustls::ClientConfig::builder_with_provider(Arc::new(rustls::crypto::aws_lc_rs::default_provider()))
            .with_safe_default_protocol_versions()
            .map_err(|_| End::Failed)?
            .with_root_certificates(roots)
            .with_no_client_auth();
        let name = rustls::pki_types::ServerName::try_from(host).map_err(|_| End::Failed)?;
        let session = rustls::ClientConnection::new(Arc::new(config), name).map_err(|_| End::Failed)?;
        Pipe::Tls(Box::new(rustls::StreamOwned::new(session, tcp)))
    } else {
        Pipe::Plain(tcp)
    };
    let mut address = url.clone();
    address.set_scheme(if tls { "wss" } else { "ws" }).map_err(|_| End::Failed)?;
    let mut request = address.as_str().into_client_request().map_err(|_| End::Failed)?;
    let bearer = http::HeaderValue::from_str(&format!("Bearer {secret}")).map_err(|_| End::Refused)?;
    request.headers_mut().insert("Authorization", bearer);
    match tungstenite::client(request, pipe) {
        Ok((socket, _)) => Ok(socket),
        Err(tungstenite::HandshakeError::Failure(tungstenite::Error::Http(answer))) => Err(match answer.status().as_u16() {
            // Before the link: "not found", or the old answer of a relay that knows no such path.
            404 | 405 | 426 => End::Old,
            401 | 403 => End::Refused,
            _ => End::Failed,
        }),
        Err(_) => Err(End::Failed),
    }
}

/// Reads orders and sends answers until the link ends.
fn serve(team: &Arc<Team>, core: &Arc<Controller>, relay: &str, mut socket: WebSocket<Pipe>, on: &dyn Fn() -> bool) {
    let (done, answers) = mpsc::channel::<String>();
    let busy = Arc::new(AtomicUsize::new(0));
    let mut heard = Instant::now();
    let mut pinged = Instant::now();
    while on() && heard.elapsed() < SILENT {
        // An idle link sleeps in `read`; while an order is being worked on, its answer goes out at once.
        let wait = if busy.load(Ordering::Acquire) > 0 { 40 } else { 1000 };
        if socket.get_ref().socket().set_read_timeout(Some(Duration::from_millis(wait))).is_err() {
            return;
        }
        match socket.read() {
            Ok(Message::Text(text)) => {
                heard = Instant::now();
                if let Some(frame) = serde_json::from_str::<Value>(&text).ok().filter(|f| f["t"] == "call") {
                    take(team, core, relay, frame, &done, &busy);
                }
            }
            Ok(Message::Close(_)) => return,
            Ok(_) => heard = Instant::now(),
            Err(tungstenite::Error::Io(e)) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
            Err(_) => return,
        }
        while let Ok(text) = answers.try_recv() {
            if socket.send(Message::text(text)).is_err() {
                return;
            }
        }
        if pinged.elapsed() > PING_EVERY {
            pinged = Instant::now();
            // The relay answers this one without waking up (setWebSocketAutoResponse).
            if socket.send(Message::text("ping")).is_err() {
                return;
            }
        }
    }
    let _ = socket.close(None);
    let _ = socket.flush();
}

fn take(team: &Arc<Team>, core: &Arc<Controller>, relay: &str, frame: Value, done: &mpsc::Sender<String>, busy: &Arc<AtomicUsize>) {
    if busy.fetch_add(1, Ordering::AcqRel) >= AT_ONCE {
        let _ = done.send(answer(&frame["from"], &frame["id"], Err("This computer is busy. Try again in a moment.".into())));
        busy.fetch_sub(1, Ordering::AcqRel);
        return;
    }
    /// Counts down even if the order's code panics.
    struct Working(Arc<AtomicUsize>);
    impl Drop for Working {
        fn drop(&mut self) {
            self.0.fetch_sub(1, Ordering::AcqRel);
        }
    }
    let working = Working(busy.clone());
    let (team, core, relay, done) = (team.clone(), core.clone(), relay.to_owned(), done.clone());
    std::thread::spawn(move || {
        let working = working;
        let op = frame["op"].as_str().unwrap_or("").to_owned();
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| act(&team, &core, &relay, &frame, &op, &frame["params"])))
            .unwrap_or_else(|_| Err("It did not work on that computer.".into()));
        // Sent before it stops counting, so the loop is still awake to pass it on.
        let _ = done.send(answer(&frame["from"], &frame["id"], result));
        std::thread::sleep(Duration::from_millis(60));
        drop(working);
    });
}

#[cfg(test)]
#[path = "remote_tests.rs"]
mod tests;
