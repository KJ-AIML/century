//! `century-board computer`: an agent on this device uses another computer of the owner. It
//! runs commands there and works its screen, over the link Century's window holds open.
//!
//! Such a computer is started for this alone (`use: desk`). No agent runs on it and no key goes to
//! it, because its desktop user can do anything there. An agent reaches those of its own Space only.
use super::{Shell, HOME};
use crate::store::Store;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

const DESKTOP: &str = include_str!("desktop.sh");
const SCREEN: &str = include_str!("screen.py");
const MAX_FILE: u64 = 25 * 1024 * 1024;
/// Pictures kept for each agent, so an older one it was told about can still be opened.
const KEPT: usize = 20;
/// Under the two minutes most agents give a command.
const WAIT: u64 = 60;
const USAGE: &str = "Usage: century-board computer list | request --for TEXT | stop | run COMMAND | job JOB | stop-job JOB | screenshot | click X Y | move X Y | drag X Y TO_X TO_Y | scroll X Y up|down|left|right | type TEXT | key KEYS | send FILE | fetch PATH (options: century-board --help)";

/// Units an hour, as ui/colab.js has them. Measured, not published by Google.
const RATES: [(&str, f64); 4] = [("cpu", 0.08), ("t4", 1.32), ("l4", 2.73), ("a100", 11.77)];

/// Asks the owner, or starts it when an earlier yes still counts.
fn request(store: &Store, session: &str, asked: &Value) -> Result<Value, String> {
    let rate = RATES.iter().find(|r| Some(r.0) == asked["machine"].as_str()).map_or(0.0, |r| r.1);
    let most = (rate * asked["minutes"].as_f64().unwrap_or(60.0) / 6.0).ceil() / 10.0;
    let units = super::Cli::find()?.units()?;
    if units < most {
        return Err(format!("That can cost {most:.1} units and {units:.1} are left. Ask for a smaller machine or less time."));
    }
    let mut p = asked.clone();
    p["sessionId"] = json!(session);
    p["runId"] = json!(std::env::var("CENTURY_RUN_ID").ok().filter(|r| !r.trim().is_empty()));
    (p["most"], p["units"]) = (json!(most), json!(units));
    Ok(json!(match store.apply("colab.ask", p)?["status"].as_str() {
        Some("starting") => "It is starting. You get a message in your inbox when it is ready, in about two minutes.",
        _ => "The owner is asked. You get a message in your inbox with the answer, and one when it is ready. Go on with other work until then.",
    }))
}

/// The desktop and the helper, on a computer that was just connected. Quick when they are there.
pub(crate) fn prepare(shell: &Shell) -> Result<(), String> {
    // Said to both, never guessed there: the owner's VM may have a user "desk", or be signed in as root.
    let (kind, screen) = if shell.vm { ("vm", SCREEN.replacen("COLAB = True", "COLAB = False", 1)) } else { ("colab", SCREEN.into()) };
    shell.run(&format!("cat > {HOME}/bin/screen.py"), Some(screen.as_bytes()), 40)?;
    shell.run(&format!("cat > {HOME}/bin/desktop.sh && bash {HOME}/bin/desktop.sh {kind}"), Some(DESKTOP.as_bytes()), 900)
        .map(drop).map_err(|e| format!("Could not set up its desktop: {e}"))
}

/// Ends the desktop on a computer that stays on.
pub(crate) fn close(shell: &Shell) {
    let _ = shell.run(&format!("[ -f {HOME}/bin/desktop.sh ] && bash {HOME}/bin/desktop.sh vm stop"), None, 30);
}

/// Whether a command still runs there. When it can't be asked, it counts as busy.
pub(crate) fn busy(shell: &Shell) -> bool {
    ask(shell, &json!({"do": "busy"}), 30).map_or(true, |a| a["busy"] != 0)
}

pub(crate) fn ask(shell: &Shell, request: &Value, limit: u64) -> Result<Value, String> {
    let text = shell.run(&format!("python3 {HOME}/bin/screen.py"), Some(request.to_string().as_bytes()), limit)?;
    let answer: Value = serde_json::from_str(&text).map_err(|_| "The computer's answer did not arrive whole.")?;
    match answer["problem"].as_str() {
        Some(problem) => Err(problem.to_owned()),
        None => Ok(answer),
    }
}

/// A file of this device onto the computer, beside one that has its name already.
pub(crate) fn carry(shell: &Shell, file: &Path, to: &str) -> Result<Value, String> {
    ask(shell, &json!({"do": "put", "new": true, "to": to, "data": packed(file)?}), 600)
}

/// A file of the computer onto this device, where the owner chose in the system's own window.
pub(crate) fn bring(shell: &Shell, path: &str, to: &Path) -> Result<(), String> {
    let bytes = data(&ask(shell, &json!({"do": "get", "path": path}), 600)?, "data")?;
    std::fs::write(to, bytes).map_err(|e| format!("Could not save {}: {e}", to.display()))
}

fn packed(file: &Path) -> Result<String, String> {
    let size = std::fs::metadata(file).map_err(|e| format!("Could not read {}: {e}", file.display()))?;
    if !size.is_file() || size.len() > MAX_FILE {
        return Err("Send one file of 25 MB at most. Pack a folder into one file first.".into());
    }
    Ok(STANDARD.encode(std::fs::read(file).map_err(|e| e.to_string())?))
}

/// What the agent typed, as the request the helper takes; `on` and `out` stay here.
#[derive(Debug, Default, PartialEq)]
struct Call {
    request: Value,
    on: Option<String>,
    out: Option<PathBuf>,
    send: Option<PathBuf>,
}

fn parse(args: &[String], stdin: &mut dyn FnMut() -> Result<String, String>) -> Result<Call, String> {
    let (op, rest) = args.split_first().ok_or(USAGE)?;
    let options: &[&str] = match op.as_str() {
        "run" => &["--in", "--wait"],
        "job" => &["--from", "--wait"],
        "click" => &["--button", "--count"],
        "scroll" => &["--steps"],
        "request" => &["--for", "--machine", "--hours", "--task"],
        "send" => &["--to"],
        "fetch" => &["--out"],
        _ => &[],
    };
    let (mut call, mut words, mut given) = (Call::default(), Vec::<String>::new(), std::collections::HashMap::<&str, String>::new());
    let mut at = rest.iter();
    // The words of a command or a text may start with dashes: options are read until the first of them.
    while let Some(word) = at.next() {
        if word == "--stdin" && matches!(op.as_str(), "run" | "type") && words.is_empty() {
            words.push(stdin()?);
        } else if word == "--on" || options.contains(&word.as_str()) {
            let value = at.next().ok_or_else(|| format!("{word} needs a value."))?.clone();
            if word == "--on" { call.on = Some(value) } else { given.insert(word, value); }
        } else if word.starts_with("--") && words.is_empty() && !matches!(op.as_str(), "type") {
            return Err(format!("Unknown option {word}. {USAGE}"));
        } else {
            words.push(word.clone());
        }
    }
    let number = |text: &str, max: i64| text.parse::<i64>().ok().filter(|n| (0..=max).contains(n)).ok_or_else(|| format!("{text} is not a number from 0 to {max}."));
    let option = |name: &str, other: i64, max: i64| given.get(name).map_or(Ok(other), |v| number(v, max));
    let word = |n: usize| words.get(n).map(String::as_str).ok_or(USAGE);
    let xy = |n: usize| -> Result<(i64, i64), String> { Ok((number(word(n)?, 1279)?, number(word(n + 1)?, 799)?)) };
    let count = |n: usize| if words.len() == n { Ok(()) } else { Err(USAGE.to_owned()) };
    let job = || word(0).and_then(|id| if id.len() == 10 && id.starts_with("j-") && id[2..].bytes().all(|b| b.is_ascii_hexdigit()) { Ok(id) } else { Err("That is not a job's ID.") });
    let mut request = match op.as_str() {
        "list" | "stop" => { count(0)?; json!({}) }
        "request" => {
            count(0)?;
            let machine = given.get("--machine").map_or("cpu", String::as_str);
            if !RATES.iter().any(|r| r.0 == machine) {
                return Err("Choose the machine: cpu, t4, l4 or a100.".into());
            }
            json!({"why": given.get("--for").ok_or("Say what it is for: --for TEXT.")?, "machine": machine,
                "minutes": option("--hours", 1, 12)?.max(1) * 60, "taskId": given.get("--task")})
        }
        "run" => {
            if words.is_empty() || words.iter().all(|w| w.trim().is_empty()) {
                return Err(USAGE.into());
            }
            json!({"id": format!("j-{}", &uuid::Uuid::new_v4().simple().to_string()[..8]), "command": words.join(" "),
                "folder": given.get("--in").cloned().unwrap_or_default(), "wait": option("--wait", WAIT as i64, 600)?})
        }
        "job" => { count(1)?; json!({"id": job()?, "from": option("--from", 0, i64::MAX)?, "wait": option("--wait", 0, 600)?}) }
        "stop-job" => { count(1)?; json!({"id": job()?}) }
        "screenshot" => { count(0)?; json!({}) }
        "click" => {
            count(2)?;
            let ((x, y), button) = (xy(0)?, given.get("--button").map_or("left", String::as_str));
            if !matches!(button, "left" | "middle" | "right") {
                return Err("The button is left, middle or right.".into());
            }
            json!({"x": x, "y": y, "button": button, "count": option("--count", 1, 3)?.max(1)})
        }
        "move" => { count(2)?; let (x, y) = xy(0)?; json!({"x": x, "y": y}) }
        "drag" => { count(4)?; let ((x, y), (to_x, to_y)) = (xy(0)?, xy(2)?); json!({"x": x, "y": y, "toX": to_x, "toY": to_y}) }
        "scroll" => {
            count(3)?;
            let ((x, y), direction) = (xy(0)?, word(2)?);
            if !matches!(direction, "up" | "down" | "left" | "right") {
                return Err("Scroll up, down, left or right.".into());
            }
            json!({"x": x, "y": y, "direction": direction, "steps": option("--steps", 5, 50)?.max(1)})
        }
        "type" => { word(0)?; json!({"text": words.join(" ")}) }
        "key" => { count(1)?; json!({"keys": word(0)?}) }
        "send" => {
            count(1)?;
            let file = PathBuf::from(word(0)?);
            let name = file.file_name().ok_or("Choose a file.")?.to_string_lossy().into_owned();
            let to = given.get("--to").map_or(name.clone(), |to| if to.ends_with('/') { format!("{to}{name}") } else { to.clone() });
            call.send = Some(file);
            json!({"to": to})
        }
        "fetch" => { count(1)?; call.out = given.get("--out").map(PathBuf::from); json!({"path": word(0)?}) }
        _ => return Err(USAGE.into()),
    };
    request["do"] = json!(match op.as_str() { "screenshot" => "look", "send" => "put", "fetch" => "get", other => other });
    call.request = request;
    Ok(call)
}

/// The computer meant: the one named, or the only one there is.
fn choose<'a>(rows: &'a [Value], on: Option<&str>) -> Result<&'a str, String> {
    let names: Vec<&str> = rows.iter().filter_map(|r| r["name"].as_str()).collect();
    match (on, names.as_slice()) {
        (_, []) => Err("There is no computer for you. Ask the owner for one: century-board computer request --for TEXT.".into()),
        (Some(on), _) => names.iter().find(|n| **n == on).copied().ok_or_else(|| format!("There is no computer {on} for you. Choose one with --on: {}.", names.join(", "))),
        (None, [one]) => Ok(one),
        (None, _) => Err(format!("There are several. Choose one with --on: {}.", names.join(", "))),
    }
}

/// A job as the agent reads it: what it printed, then how it stands.
fn told(a: &Value) -> String {
    let (job, next) = (a["job"].as_str().unwrap_or(""), a["next"].as_i64().unwrap_or(0));
    let mut text = String::new();
    if a["skipped"].as_i64().unwrap_or(0) > 0 {
        text.push_str(&format!("[{} earlier bytes are not shown]\n", a["skipped"]));
    }
    text.push_str(a["output"].as_str().unwrap_or(""));
    if !text.is_empty() && !text.ends_with('\n') {
        text.push('\n');
    }
    text + &if a["running"] == true {
        format!("[{job} is still running. Look again: century-board computer job {job} --from {next} --wait 60]")
    } else if a["stopped"] == true {
        format!("[{job} was stopped]")
    } else {
        format!("[{job} ended with exit code {}]", a["exit"])
    }
}

/// Saves a picture in this agent's own folder and drops the oldest ones.
fn keep(folder: &Path, png: &[u8]) -> Result<PathBuf, String> {
    crate::agent_launch::private_dir(folder)?;
    let mut old: Vec<PathBuf> = std::fs::read_dir(folder).map_err(|e| e.to_string())?.flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "png")).collect();
    old.sort();
    for path in old.iter().take(old.len().saturating_sub(KEPT - 1)) {
        let _ = std::fs::remove_file(path);
    }
    // A new name each time: a tool that already opened a path may not look at it again.
    let path = folder.join(format!("screen-{:013}.png", crate::store::now_ms()));
    std::fs::write(&path, png).map_err(|e| format!("Could not save the picture: {e}"))?;
    Ok(path)
}

fn data(answer: &Value, key: &str) -> Result<Vec<u8>, String> {
    STANDARD.decode(answer[key].as_str().unwrap_or("")).map_err(|_| "The computer's answer did not arrive whole.".into())
}

pub fn agent_command(db: &Path, args: &[String]) -> Result<Value, String> {
    let mut call = parse(args, &mut || std::io::read_to_string(std::io::stdin().lock()).map_err(|e| e.to_string()))?;
    let store = Store::open(db)?;
    if store.for_guest() {
        return Err("Only an agent on the owner's own device can use its computers.".into());
    }
    let session = std::env::var("CENTURY_SESSION_ID").ok().filter(|s| !s.is_empty()).ok_or("Set CENTURY_SESSION_ID first: only an agent in Century can use a computer.")?;
    if call.request["do"] == "request" {
        return request(&store, &session, &call.request);
    }
    let rows = store.apply("colab.mine", json!({"sessionId": session}))?.as_array().cloned().unwrap_or_default();
    let dir = db.parent().unwrap_or(Path::new(".")).join("colab");
    if call.request["do"] == "list" {
        let now = crate::store::now_ms();
        return Ok(json!(rows.iter().map(|r| {
            let name = r["name"].as_str().unwrap_or("");
            let ends = r["endsAt"].as_i64().filter(|e| *e > 0).map(|e| ((e - now) / 60_000).max(0));
            json!({"name": name, "machine": r["machine"], "minutesLeft": ends, "ready": ask(&Shell::beside(&dir, name), &json!({"do": "busy"}), 20).is_ok()})
        }).collect::<Vec<_>>()));
    }
    let name = choose(&rows, call.on.as_deref())?;
    if call.request["do"] == "stop" {
        store.apply("colab.stop-ask", json!({"sessionId": session, "name": name}))?;
        return Ok(json!(format!("{name} is being stopped.")));
    }
    if let Some(file) = &call.send {
        call.request["data"] = json!(packed(file)?);
    }
    let kind = call.request["do"].as_str().unwrap_or("").to_owned();
    let on_screen = !matches!(kind.as_str(), "run" | "job" | "stop-job" | "put" | "get" | "look");
    if on_screen {
        store.apply("colab.screen", json!({"name": name, "sessionId": session}))?;
    }
    store.apply("colab.touch", json!({"name": name}))?;
    let limit = call.request["wait"].as_u64().unwrap_or(0) + 120;
    let answer = ask(&Shell::beside(&dir, name), &call.request, limit).map_err(|e| {
        let closed = ["Connection refused", "No such file", "Connection closed", "Can't open user config", "screen.py"].iter().any(|w| e.contains(w));
        if closed && kind != "put" && kind != "get" { format!("{name} is not connected or not ready yet. Look with: century-board computer list") } else { e }
    })?;
    Ok(json!(match kind.as_str() {
        "run" | "job" | "stop-job" => told(&answer),
        "put" => format!("Saved on {name}: {}", answer["path"].as_str().unwrap_or("")),
        "get" => {
            let file = call.out.unwrap_or_else(|| PathBuf::from(Path::new(answer["name"].as_str().unwrap_or("")).file_name().unwrap_or("file".as_ref())));
            let bytes = data(&answer, "data")?;
            // Never over a file of the owner's, and never half of one.
            let mut new = std::fs::OpenOptions::new().write(true).create_new(true).open(&file).map_err(|e| format!("Could not make {}: {e}. Choose another place with --out.", file.display()))?;
            if let Err(e) = std::io::Write::write_all(&mut new, &bytes) {
                let _ = std::fs::remove_file(&file);
                return Err(format!("Could not save {}: {e}", file.display()));
            }
            format!("Saved here: {}", std::path::absolute(&file).unwrap_or(file).display())
        }
        _ => format!("Screen of {name}, 1280 by 800. Open this picture: {}", keep(&crate::agent_launch::state_dir(db, &session)?.join("screens"), &data(&answer, "png")?)?.display()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(line: &[&str]) -> Result<Call, String> {
        parse(&line.iter().map(|w| w.to_string()).collect::<Vec<_>>(), &mut || Ok("from stdin".into()))
    }

    #[test]
    fn what_an_agent_types_becomes_a_checked_request() {
        let run = read(&["run", "--on", "colab-desktop", "--in", "~/app", "ls", "-la", "--color"]).unwrap();
        assert_eq!((run.on.as_deref(), &run.request["command"], &run.request["folder"], &run.request["wait"]), (Some("colab-desktop"), &json!("ls -la --color"), &json!("~/app"), &json!(60)));
        assert_eq!(read(&["run", "--stdin"]).unwrap().request["command"], "from stdin");
        assert_eq!(read(&["type", "--stdin"]).unwrap().request["text"], "from stdin");
        assert_eq!(read(&["click", "10", "20", "--count", "2"]).unwrap().request, json!({"do": "click", "x": 10, "y": 20, "button": "left", "count": 2}));
        assert_eq!(read(&["drag", "1", "2", "3", "4"]).unwrap().request, json!({"do": "drag", "x": 1, "y": 2, "toX": 3, "toY": 4}));
        assert_eq!(read(&["screenshot"]).unwrap().request, json!({"do": "look"}));
        assert_eq!(read(&["send", "/a/b.txt", "--to", "in/"]).unwrap().request, json!({"do": "put", "to": "in/b.txt"}));
        assert_eq!(read(&["fetch", "~/x.png", "--out", "y.png"]).unwrap().out, Some("y.png".into()));
        assert_eq!(read(&["request", "--for", "Test it", "--hours", "2"]).unwrap().request, json!({"do": "request", "why": "Test it", "machine": "cpu", "minutes": 120, "taskId": null}));
        for bad in [&[][..], &["request"], &["request", "--for", "x", "--machine", "tpu"], &["request", "--for", "x", "--hours", "13"], &["run"], &["run", " "], &["click", "1280", "0"], &["click", "-1", "0"], &["click", "1"], &["click", "1", "2", "3"], &["click", "1", "2", "--button", "4"],
            &["scroll", "1", "2", "in"], &["job", "../../etc"], &["job", "j-1234567é"], &["type"], &["dance"], &["run", "--wait"], &["run", "--wait", "601", "ls"], &["run", "--fast", "ls"]] {
            assert!(read(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn the_only_computer_needs_no_name() {
        let rows = |names: &[&str]| names.iter().map(|n| json!({"name": n})).collect::<Vec<_>>();
        assert_eq!(choose(&rows(&["a"]), None).unwrap(), "a");
        assert_eq!(choose(&rows(&["a", "b"]), Some("b")).unwrap(), "b");
        assert!(choose(&rows(&[]), Some("a")).unwrap_err().contains("computer request"));
        assert!(choose(&rows(&["a", "b"]), None).unwrap_err().contains("a, b"));
        assert!(choose(&rows(&["a"]), Some("c")).is_err());
    }

    #[test]
    fn a_job_says_how_it_stands_and_old_pictures_go() {
        assert_eq!(told(&json!({"job": "j-1", "running": false, "exit": 0, "output": "hi"})), "hi\n[j-1 ended with exit code 0]");
        assert!(told(&json!({"job": "j-1", "running": true, "output": "", "next": 7, "skipped": 3})).contains("--from 7"));
        let tmp = tempfile::tempdir().unwrap();
        for n in 0..KEPT + 3 {
            std::fs::write(tmp.path().join(format!("screen-{n:013}.png")), "x").unwrap();
        }
        let last = keep(tmp.path(), b"new").unwrap();
        assert_eq!(std::fs::read(&last).unwrap(), b"new");
        assert_eq!(std::fs::read_dir(tmp.path()).unwrap().count(), KEPT);
    }
}
