//! Project memory: short facts every agent on a project reads, kept in one readable file,
//! `rules/MEMORY.md`. Spaces already sync `rules/`, so the relay needs no route of its own.
//!
//! An agent suggests a fact (`century-board remember`): a post in the conversation that ends with a
//! tagged line. Nothing is saved until the owner presses Remember in Century's window
//! (`desktop.memoryChange`); the CLI has no command that writes the file. Whether a suggestion was
//! accepted or turned down is read from the file itself, so every device agrees.
//!
//! The file is edited in place: headings and lines people wrote by hand stay where they are. A
//! note is a `- ` line; the indented line under it says who, when and what it is about, and ends
//! with the same as JSON in a comment.

use crate::prompts::one_line;
use crate::space_work::Ctx;
use crate::spaces;
use crate::store::Store;
use crate::team::Team;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::Path;
use std::sync::Mutex;

pub const FILE: &str = "rules/MEMORY.md";
pub const NOTES_MAX: usize = 60;
pub const FACT_MAX: usize = 300;
/// Characters of notes an agent is given when it starts; newer notes first.
const READ_MAX: usize = 8_000;
const REF_MAX: usize = 300;
const NO_MAX: usize = 100;
pub(crate) const TAG: &str = "century-memory:";
const NO_OPEN: &str = "<!-- century-not-remembered ";
const HEADER: &str = "# Project memory\n\nEvery agent on this project reads this before it starts. Century keeps it; the owner approves each note.\n";

#[derive(Debug, Clone, PartialEq)]
pub(crate) struct Note {
    pub id: String,
    pub text: String,
    pub by: String,
    pub at: i64,
    pub reference: String,
    pub task: String,
    pub message: String,
    /// What the file it points to looked like when the note was saved.
    pub sum: String,
    /// Its lines in the file: first, and one past the last.
    lines: (usize, usize),
}

fn hash(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    let mut hex = format!("{:x}", Sha256::digest(bytes));
    hex.truncate(16);
    hex
}

pub(crate) fn plain_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}

fn unix_lines(text: &str) -> String {
    text.replace("\r\n", "\n")
}

/// `<!-- {json} -->` at the end of a line.
fn comment(line: &str) -> Option<Value> {
    let inner = line.trim_end().strip_suffix("-->")?;
    let from = inner.rfind("<!-- {")?;
    serde_json::from_str(inner[from + 5..].trim()).ok()
}

pub(crate) fn notes(file: &str) -> Vec<Note> {
    let file = unix_lines(file);
    let lines: Vec<&str> = file.lines().collect();
    let mut out: Vec<Note> = Vec::new();
    let mut fenced = false;
    let mut i = 0;
    while i < lines.len() {
        if lines[i].trim_start().starts_with("```") {
            fenced = !fenced;
        }
        let Some(first) = lines[i].strip_prefix("- ").or_else(|| lines[i].strip_prefix("* ")).filter(|_| !fenced) else {
            i += 1;
            continue;
        };
        let mut end = i + 1;
        while end < lines.len() && lines[end].starts_with([' ', '\t']) && !lines[end].trim().is_empty() {
            end += 1;
        }
        let meta = lines[i + 1..end].iter().rev().find_map(|l| comment(l));
        let mut text = first.trim().to_owned();
        for l in lines[i + 1..end].iter().filter(|l| comment(l).is_none()) {
            text.push(' ');
            text.push_str(l.trim());
        }
        let meta = meta.unwrap_or(Value::Null);
        let word = |key: &str, max: usize| one_line(meta[key].as_str().unwrap_or(""), max);
        let id = word("id", 65);
        if !text.trim().is_empty() {
            let id = if plain_id(&id) && !out.iter().any(|n| n.id == id) { id } else { format!("h{}{}", hash(text.as_bytes()), out.len()) };
            out.push(Note {
                id,
                text: one_line(&text, 2_000),
                by: word("by", 80),
                at: meta["at"].as_i64().unwrap_or(0),
                reference: word("ref", REF_MAX),
                task: word("task", 160),
                message: word("message", 160),
                sum: word("sum", 64),
                lines: (i, end),
            });
        }
        i = end;
    }
    out
}

/// Suggestions the owner turned down, as the file says.
pub(crate) fn turned_down(file: &str) -> Vec<String> {
    unix_lines(file)
        .lines()
        .rev()
        .find_map(|l| l.strip_prefix(NO_OPEN)?.trim_end().strip_suffix("-->").map(str::to_owned))
        .and_then(|list| serde_json::from_str::<Vec<String>>(list.trim()).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|id| plain_id(id))
        .collect()
}

/// YYYY-MM-DD (UTC) of a time in milliseconds.
fn day(at: i64) -> String {
    let days = at.div_euclid(86_400_000) + 719_468;
    let era = days.div_euclid(146_097);
    let doe = days.rem_euclid(146_097);
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{:02}", doy - (153 * mp + 2) / 5 + 1)
}

fn meta_line(n: &Note) -> String {
    let mut meta = json!({"id": n.id, "by": n.by, "at": n.at});
    for (key, value) in [("ref", &n.reference), ("task", &n.task), ("message", &n.message), ("sum", &n.sum)] {
        if !value.is_empty() {
            meta[key] = json!(value);
        }
    }
    // "-->" would end the comment early.
    let meta = meta.to_string().replace('>', "\\u003e");
    let about = if n.reference.is_empty() { String::new() } else { format!(", see {}", n.reference) };
    format!("  {}, {}{about} <!-- {meta} -->", n.by, day(n.at))
}

fn joined(lines: Vec<String>) -> String {
    let mut text = lines.join("\n");
    text.truncate(text.trim_end().len());
    text.push('\n');
    text
}

/// One change to the file's text.
#[derive(Debug, Clone)]
pub(crate) enum Edit {
    Add { note: Note, replaces: String },
    Remove(String),
    /// Still true: the file it points to is remembered as it is now.
    Keep(String, String),
    TurnDown(String),
}

const GONE: &str = "That note is no longer in the project memory.";

pub(crate) fn edit(file: &str, change: &Edit) -> Result<String, String> {
    let file = unix_lines(file);
    let had = notes(&file);
    let mut lines: Vec<String> = file.lines().map(str::to_owned).collect();
    match change {
        Edit::Add { note, replaces } => {
            if had.iter().any(|n| n.id == note.id) {
                return Ok(file); // Pressed on two devices: it is there already.
            }
            if had.iter().any(|n| n.text.to_lowercase() == note.text.to_lowercase() && n.id != *replaces) {
                return Err("The project memory already says that.".into());
            }
            let old = had.iter().find(|n| !replaces.is_empty() && n.id == *replaces);
            if old.is_none() && had.len() >= NOTES_MAX {
                return Err(format!("The project memory holds {NOTES_MAX} notes. Delete one that no longer matters first."));
            }
            let new = [format!("- {}", note.text), meta_line(note)];
            if let Some(old) = old {
                lines.splice(old.lines.0..old.lines.1, new);
            } else {
                if lines.iter().all(|l| l.trim().is_empty()) {
                    lines = HEADER.lines().map(str::to_owned).chain([String::new()]).collect();
                }
                let at = had.last().map_or_else(
                    || lines.iter().position(|l| l.starts_with(NO_OPEN)).unwrap_or(lines.len()),
                    |n| n.lines.1,
                );
                let gap = had.is_empty() && at > 0 && !lines[at - 1].trim().is_empty();
                lines.splice(at..at, gap.then(String::new).into_iter().chain(new));
            }
        }
        Edit::Remove(id) => {
            let n = had.iter().find(|n| n.id == *id).ok_or(GONE)?;
            lines.drain(n.lines.0..n.lines.1);
        }
        Edit::Keep(id, sum) => {
            let mut n = had.iter().find(|n| n.id == *id).ok_or(GONE)?.clone();
            n.sum.clone_from(sum);
            let at = (n.lines.0 + 1..n.lines.1).find(|i| comment(&lines[*i]).is_some()).ok_or(GONE)?;
            lines[at] = meta_line(&n);
        }
        Edit::TurnDown(id) => {
            let mut no = turned_down(&file);
            if no.contains(id) {
                return Ok(file);
            }
            no.push(id.clone());
            let extra = no.len().saturating_sub(NO_MAX);
            no.drain(..extra);
            lines.retain(|l| !l.starts_with(NO_OPEN));
            if lines.last().is_some_and(|l| !l.trim().is_empty()) {
                lines.push(String::new());
            }
            lines.push(format!("{NO_OPEN}{} -->", json!(no)));
        }
    }
    Ok(joined(lines))
}

const BOTH_CHANGED: &str = "MEMORY.md was changed here by hand and in the Space. Open Resources, choose which copy to keep, then try again.";

/// The Space's copy with the notes this device's file got by hand put after its own. A note Century wrote
/// that the Space no longer has was deleted on another device, so it stays gone. Any other difference is
/// for a person to settle: nothing written by hand is dropped silently.
fn merged(space: &str, mine: &str) -> Result<String, String> {
    let mut out = unix_lines(space);
    let mine = unix_lines(mine);
    let known: HashSet<String> = notes(&out).into_iter().map(|n| n.text.to_lowercase()).collect();
    let ids: HashSet<String> = notes(&out).into_iter().map(|n| n.id).collect();
    let own = notes(&mine);
    let has: HashSet<&str> = space.lines().map(str::trim_end).collect();
    let covered = |i: usize| own.iter().any(|n| (n.lines.0..n.lines.1).contains(&i) && (n.by.is_empty() || !ids.contains(&n.id)));
    if mine.lines().enumerate().any(|(i, l)| !l.trim().is_empty() && !l.starts_with(NO_OPEN) && !has.contains(l.trim_end()) && !covered(i)) {
        return Err(BOTH_CHANGED.into());
    }
    for mut note in own {
        if !note.by.is_empty() || known.contains(&note.text.to_lowercase()) || ids.contains(&note.id) {
            continue;
        }
        note.by = "You".into();
        note.at = crate::store::now_ms();
        if let Ok(next) = edit(&out, &Edit::Add { note, replaces: String::new() }) {
            out = next;
        }
    }
    Ok(out)
}

// ------------------------------------------------------------------ what a note points to

/// The project's own path behind a reference: `src/auth.rs`, `src/auth.rs:20`, `cloud/relay`.
fn reference_path(reference: &str) -> Option<String> {
    let path = reference.trim().replace('\\', "/");
    let path = match path.rsplit_once(':') {
        Some((head, line)) if !line.is_empty() && line.bytes().all(|b| b.is_ascii_digit() || b == b'-') => head.to_owned(),
        _ => path,
    };
    let path = path.trim_start_matches("./").trim_end_matches('/').to_owned();
    spaces::is_safe_rel_path(&path).then_some(path)
}

/// A short mark of the file or folder now: None when it can't be told (not in this checkout,
/// a folder outside git, a link out of the project).
fn sum_of(root: &Path, reference: &str) -> Option<String> {
    let rel = reference_path(reference)?;
    let full = root.join(&rel).canonicalize().ok()?;
    if !full.starts_with(root.canonicalize().ok()?) {
        return None;
    }
    let meta = std::fs::metadata(&full).ok()?;
    if meta.is_file() {
        if meta.len() > 4 * 1024 * 1024 {
            return None;
        }
        let bytes = std::fs::read(&full).ok()?;
        return Some(hash(&spaces::to_lf(&bytes)));
    }
    let tree = crate::controller::worktree::git(&full, &["rev-parse", "HEAD:./"]).ok()?;
    let tree: String = tree.trim().chars().take(16).collect();
    (!tree.is_empty()).then_some(tree)
}

/// Whether what the note points to is different from when it was saved.
fn changed(root: &Path, n: &Note) -> bool {
    if n.sum.is_empty() {
        return false;
    }
    match sum_of(root, &n.reference) {
        Some(now) => now != n.sum,
        // Gone, when the folder it was in is still here. A repo this device never cloned says nothing.
        None => reference_path(&n.reference).is_some_and(|rel| {
            let full = root.join(rel);
            !full.exists() && full.parent().is_some_and(Path::is_dir)
        }),
    }
}

// ------------------------------------------------------------------ what agents read

/// The notes that fit in what an agent is given: the newest ones, by their place in the file.
fn fitting(list: &[Note]) -> HashSet<String> {
    let mut order: Vec<(usize, &Note)> = list.iter().enumerate().collect();
    order.sort_by_key(|(i, n)| std::cmp::Reverse((n.at, *i)));
    let mut left = READ_MAX;
    let mut out = HashSet::new();
    for (_, n) in order {
        let size = n.text.chars().count() + n.reference.chars().count() + 10;
        if size > left {
            break;
        }
        left -= size;
        out.insert(n.id.clone());
    }
    out
}

/// What an agent reads when it starts, or None when the project has no notes.
pub fn for_agents(root: &Path) -> Option<String> {
    let list = notes(&spaces::local_text(root, FILE).ok()??.0);
    if list.is_empty() {
        return None;
    }
    let fits = fitting(&list);
    let mut out = String::from("Project memory (rules/MEMORY.md): what the owner wants every agent on this project to know\n");
    for n in list.iter().filter(|n| fits.contains(&n.id)) {
        out.push_str("- ");
        out.push_str(&n.text);
        if !n.reference.is_empty() {
            out.push_str(&format!(" (see {})", n.reference));
        }
        if changed(root, n) {
            out.push_str(" [that file changed since; check it is still true]");
        }
        out.push('\n');
    }
    if fits.len() < list.len() {
        out.push_str(&format!("{} older notes did not fit here. Read them in {FILE}.\n", list.len() - fits.len()));
    }
    Some(out)
}

/// The project's notes for an agent's brief, from a project row.
pub fn for_project(workspace: &Value) -> Option<String> {
    if workspace["folderless"] == true || workspace["sample"] == true {
        return None;
    }
    for_agents(Path::new(workspace["path"].as_str().filter(|p| !p.trim().is_empty())?))
}

// ------------------------------------------------------------------ suggestions

pub(crate) fn suggestion_body(agent: &str, s: &Value) -> String {
    let mut text = format!("{agent} suggests remembering: {}", s["fact"].as_str().unwrap_or(""));
    if let Some(about) = s["ref"].as_str().filter(|r| !r.is_empty()) {
        text.push_str(&format!("\nSee {about}"));
    }
    format!("{text}\n{TAG}{s}")
}

/// The suggestion a post carries, bounded: posts come from any device.
pub(crate) fn suggestion(body: &str) -> Option<Value> {
    let line = body.trim_end().rsplit('\n').next()?.trim().strip_prefix(TAG)?;
    let raw: Value = serde_json::from_str(line).ok()?;
    let id = raw["id"].as_str().filter(|id| plain_id(id))?;
    let fact = one_line(raw["fact"].as_str()?, FACT_MAX);
    if raw["v"] != 1 || fact.trim().is_empty() {
        return None;
    }
    let replaces = raw["replaces"].as_str().filter(|id| plain_id(id)).unwrap_or("");
    Some(json!({"v": 1, "id": id, "fact": fact, "ref": one_line(raw["ref"].as_str().unwrap_or(""), REF_MAX), "replaces": replaces}))
}

/// A key or password written out. Talking about one ("never print the token") is fine.
pub(crate) fn has_secret(text: &str) -> bool {
    static PATTERN: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    PATTERN
        .get_or_init(|| {
            regex::Regex::new(
                r"(?ix)\b(sk-[a-z0-9_-]{12,}|sk_(live|test)_[a-z0-9]{8,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[a-z0-9_]{16,}
                |xox[abprs]-[a-z0-9-]{8,}|AKIA[0-9A-Z]{16}|AIza[0-9a-z_-]{20,}|glpat-[a-z0-9_-]{12,})
                |\b(token|password|passwd|secret|api[_-]?key)\s*[=:]\s*\S{6,}|\bbearer\s+[a-z0-9._-]{16,}",
            )
            .expect("valid pattern")
        })
        .is_match(text)
}

/// A fact as an agent or the owner typed it.
pub(crate) fn checked_fact(raw: &str) -> Result<String, String> {
    let fact = one_line(raw, FACT_MAX + 1);
    let fact = fact.trim().trim_start_matches("- ").trim().to_owned();
    if fact.is_empty() {
        return Err("Write what to remember.".into());
    }
    if fact.chars().count() > FACT_MAX {
        return Err(format!("Keep a note to {FACT_MAX} characters: one fact, not a report."));
    }
    if fact.contains("<!--") || fact.contains("-->") {
        return Err("A note can't contain an HTML comment.".into());
    }
    if has_secret(&fact) {
        return Err("That looks like it has a password or key in it. Every agent and device reads this file, so leave it out.".into());
    }
    Ok(fact)
}

fn checked_ref(raw: &str) -> Result<String, String> {
    let about = raw.trim().replace('\\', "/");
    if about.is_empty() {
        return Ok(about);
    }
    if about.chars().count() > REF_MAX || about.contains("--") && about.contains('>') || reference_path(&about).is_none() {
        return Err("Point to a file or folder inside the project, like src/auth.rs.".into());
    }
    Ok(about.trim_start_matches("./").to_owned())
}

const USAGE: &str = "Use century-board remember TASK_ID \"FACT\" [--ref PATH] [--replaces NOTE_ID], or century-board memory to read the notes.";

/// `century-board remember` and `century-board memory`.
pub fn agent_command(db: &Path, op: &str, args: &[String]) -> Result<Value, String> {
    let store = Store::open(db)?;
    let env = |key: &str| std::env::var(key).ok().filter(|v| !v.trim().is_empty());
    cli(&store, op, args, env("CENTURY_SESSION_ID").as_deref(), env("CENTURY_RUN_ID").as_deref())
}

fn cli(store: &Store, op: &str, args: &[String], env_session: Option<&str>, env_run: Option<&str>) -> Result<Value, String> {
    let (mut session, mut about, mut replaces, mut plain) = (None, String::new(), String::new(), Vec::new());
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        let mut value = || it.next().cloned().ok_or(format!("Missing value for {arg}.\n{USAGE}"));
        match arg.as_str() {
            "--session" => session = Some(value()?),
            "--ref" if op == "remember" => about = value()?,
            "--replaces" if op == "remember" => replaces = value()?,
            flag if flag.starts_with("--") => return Err(format!("Unknown option {flag}.\n{USAGE}")),
            _ => plain.push(arg.clone()),
        }
    }
    let session = session.as_deref().or(env_session).ok_or("Supply --session or set CENTURY_SESSION_ID.")?;
    let place = store.apply("memory.place", json!({"sessionId": session}))?;
    let root = place["path"].as_str().ok_or("This project has no folder yet, so it can't keep notes.")?;
    let file = spaces::local_text(Path::new(root), FILE)?.map(|f| f.0).unwrap_or_default();
    let list = notes(&file);
    if op == "memory" {
        if !plain.is_empty() {
            return Err(USAGE.into());
        }
        return Ok(json!(list.iter().map(|n| json!({"id": n.id, "note": n.text, "by": n.by, "ref": n.reference,
            "refChanged": changed(Path::new(root), n)})).collect::<Vec<_>>()));
    }
    let [task, fact] = plain.as_slice() else { return Err(USAGE.into()) };
    let fact = checked_fact(fact)?;
    let about = checked_ref(&about)?;
    if !about.is_empty() && !Path::new(root).join(reference_path(&about).unwrap_or_default()).exists() {
        return Err(format!("There is no {about} in the project folder. Give --ref a path from there, or leave it out."));
    }
    if !replaces.is_empty() && !list.iter().any(|n| n.id == replaces) {
        return Err("No note has that ID. See them with century-board memory.".into());
    }
    if list.iter().any(|n| n.text.to_lowercase() == fact.to_lowercase()) {
        return Err("The project memory already says that.".into());
    }
    let mut ask = json!({"sessionId": session, "taskId": task, "fact": fact, "ref": about, "replaces": replaces});
    if let (Some(run), true) = (env_run, env_session == Some(session)) {
        ask["runId"] = json!(run);
    }
    let mut made = store.apply("memory.suggest", ask)?;
    made["next"] = json!("Not saved yet. The owner decides; go on with your work and do not wait or ask about it. Never write rules/MEMORY.md yourself.");
    Ok(made)
}

// ------------------------------------------------------------------ the owner's window

/// One change at a time on this device.
static CHANGING: Mutex<()> = Mutex::new(());

/// `desktop.memoryGet {workspaceId}`, `desktop.memoryOpen {workspaceId}` (shows the file in its folder) and `desktop.memoryChange {workspaceId, action, …}`.
pub(crate) fn dispatch(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
    let cx = Ctx { store: team.store(), relay: &relay };
    match op {
        "desktop.memoryGet" => get(&cx, p),
        "desktop.memoryChange" => change(&cx, p),
        "desktop.memoryOpen" => {
            let file = Path::new(&place(&cx, p)?.root).join(FILE);
            if !file.is_file() {
                return Err("There is no file yet. It is made when the first note is saved.".into());
            }
            crate::store::attachments::reveal(&file).map(|()| json!({"ok": true}))
        }
        _ => Err(format!("Unknown desktop action: {op}")),
    }
}

struct Place {
    workspace: String,
    root: String,
    space: Option<String>,
}

fn place(cx: &Ctx, p: &Value) -> Result<Place, String> {
    let found = cx.store.apply("memory.place", json!({"workspaceId": p["workspaceId"]}))?;
    Ok(Place {
        workspace: found["workspaceId"].as_str().unwrap_or_default().to_owned(),
        root: found["path"].as_str().ok_or("Attach a folder to this project first. The notes are a file in it.")?.to_owned(),
        space: found["spaceId"].as_str().map(str::to_owned),
    })
}

/// The Space's copy: its text ("" when there is none) and version (0).
fn space_copy(cx: &Ctx, space: &str) -> Result<(String, u64), String> {
    let detail = (cx.relay)("GET", &format!("/v1/spaces/{space}"), None)?;
    let file = detail["files"].as_array().into_iter().flatten().find(|f| f["relPath"] == FILE);
    Ok(file.map_or((String::new(), 0), |f| (f["content"].as_str().unwrap_or("").to_owned(), f["version"].as_u64().unwrap_or(1))))
}

fn get(cx: &Ctx, p: &Value) -> Result<Value, String> {
    let at = place(cx, p)?;
    let root = Path::new(&at.root);
    let (mut offline, mut differs) = (false, false);
    if let Some(space) = &at.space {
        match space_copy(cx, space) {
            Ok((text, version)) if version > 0 => differs = !spaces::take_synced(root, FILE, &text)?,
            Ok(_) => {}
            Err(_) => offline = true,
        }
    }
    let file = spaces::local_text(root, FILE)?.map(|f| f.0).unwrap_or_default();
    let mut out = shown(cx, &at, &file)?;
    out["offline"] = json!(offline);
    out["differs"] = json!(differs);
    Ok(out)
}

fn shown(cx: &Ctx, at: &Place, file: &str) -> Result<Value, String> {
    let root = Path::new(&at.root);
    let list = notes(file);
    cx.store.apply("memory.settle", json!({"workspaceId": at.workspace, "saved": list.iter().map(|n| &n.id).collect::<Vec<_>>(), "no": turned_down(file)}))?;
    let fits = fitting(&list);
    let rows: Vec<Value> = list.iter().map(|n| json!({"id": n.id, "text": n.text, "by": n.by, "at": n.at, "ref": n.reference,
        "taskId": n.task, "messageId": n.message, "changed": changed(root, n), "fits": fits.contains(&n.id)})).collect();
    Ok(json!({"workspaceId": at.workspace, "spaceId": at.space, "path": root.join(FILE).to_string_lossy(), "exists": !file.is_empty(),
        "notes": rows, "max": NOTES_MAX}))
}

fn change(cx: &Ctx, p: &Value) -> Result<Value, String> {
    let _one = CHANGING.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
    let at = place(cx, p)?;
    let root = Path::new(&at.root).to_path_buf();
    let id = p["id"].as_str().unwrap_or_default();
    let wanted = |fact: &str, about: &str| -> Result<Note, String> {
        let reference = checked_ref(about)?;
        Ok(Note { id: String::new(), text: checked_fact(fact)?, by: "You".into(), at: crate::store::now_ms(),
            sum: sum_of(&root, &reference).unwrap_or_default(), reference, task: String::new(), message: String::new(), lines: (0, 0) })
    };
    let ask = || cx.store.apply("memory.get", json!({"id": id, "workspaceId": at.workspace}));
    let edit = match p["action"].as_str().unwrap_or("") {
        "accept" => {
            let s = ask()?;
            let text = p["text"].as_str().or(s["fact"].as_str()).unwrap_or("");
            let mut note = wanted(text, s["ref"].as_str().unwrap_or(""))?;
            note.id = id.to_owned();
            note.by = s["agent"].as_str().filter(|n| !n.is_empty()).unwrap_or("Agent").to_owned();
            note.task = s["taskId"].as_str().unwrap_or("").to_owned();
            note.message = s["messageId"].as_str().unwrap_or("").to_owned();
            Edit::Add { note, replaces: s["replaces"].as_str().unwrap_or("").to_owned() }
        }
        "add" => {
            let mut note = wanted(p["text"].as_str().unwrap_or(""), p["ref"].as_str().unwrap_or(""))?;
            note.id = format!("n{}", uuid::Uuid::new_v4().simple());
            note.task = one_line(p["taskId"].as_str().unwrap_or(""), 160);
            note.message = one_line(p["messageId"].as_str().unwrap_or(""), 160);
            Edit::Add { note, replaces: p["replaces"].as_str().unwrap_or("").to_owned() }
        }
        "dismiss" => {
            ask()?;
            Edit::TurnDown(id.to_owned())
        }
        "remove" => Edit::Remove(id.to_owned()),
        "keep" => {
            let file = spaces::local_text(&root, FILE)?.map(|f| f.0).unwrap_or_default();
            let note = notes(&file).into_iter().find(|n| n.id == id).ok_or(GONE)?;
            Edit::Keep(id.to_owned(), sum_of(&root, &note.reference).unwrap_or_default())
        }
        _ => return Err("Unknown change to the project memory.".into()),
    };
    // Turning one down before the project has any note does not leave a file behind.
    if matches!(edit, Edit::TurnDown(_)) && at.space.is_none() && spaces::local_text(&root, FILE)?.is_none() {
        cx.store.apply("memory.settle", json!({"workspaceId": at.workspace, "saved": [], "no": [id]}))?;
        return shown(cx, &at, "");
    }
    let file = match &at.space {
        None => {
            let file = spaces::local_text(&root, FILE)?.map(|f| f.0).unwrap_or_default();
            let next = self::edit(&file, &edit)?;
            spaces::write_local(&root, FILE, &next)?;
            next
        }
        Some(space) => save_to_space(cx, space, &root, &edit)?,
    };
    shown(cx, &at, &file)
}

/// The change goes on top of the Space's newest copy, so what another device saved meanwhile stays.
fn save_to_space(cx: &Ctx, space: &str, root: &Path, change: &Edit) -> Result<String, String> {
    let device = cx.store.team("space-device-info", &json!({}))?;
    for _ in 0..4 {
        let (text, version) = space_copy(cx, space)?;
        // Notes written into this device's file by hand go along instead of being overwritten.
        let base = match spaces::local_text(root, FILE)? {
            // Only this device changed it: everything written by hand goes along, deletions too.
            Some((mine, _)) if spaces::space_unchanged(root, FILE, &text) => mine,
            Some((mine, _)) if !spaces::is_synced_copy(root, FILE, &text)? => merged(&text, &mine)?,
            _ => text,
        };
        let next = edit(&base, change)?;
        let sent = (cx.relay)("PUT", &format!("/v1/spaces/{space}/files"), Some(&json!({
            "relPath": FILE, "content": next, "updatedBy": device["deviceName"], "baseVersion": version})));
        match sent {
            Ok(_) => {
                spaces::write_saved_file(root, FILE, &next)?;
                return Ok(next);
            }
            Err(err) if err.contains(spaces::FILE_MOVED_ON) => {}
            Err(err) => return Err(err),
        }
    }
    Err("Another device is changing the project memory right now. Try again.".into())
}

#[cfg(test)]
#[path = "memory/tests.rs"]
mod tests;
