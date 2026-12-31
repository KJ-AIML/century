//! "Run this for me": an agent asks the owner to run a command it cannot run itself (a sign-in in
//! a browser, a password, a Heli permission). `century-board run-for-me` opens the request, the
//! owner reads the whole command in Needs you and presses Run in terminal, and it runs there, in a
//! terminal of Century's own that the owner can type in. The agent hears back only when the owner
//! presses Done.
//!
//! What keeps this safe:
//! - Nothing here starts a command. Only the owner does (`run.start`, controller/run_requests.rs), on
//!   the computer the agent runs on: in its window, or from another of the owner's devices once the
//!   owner turned that on there (crate::remote), which has to send back the command it showed. An
//!   answer that comes as a post in the conversation can only decline.
//! - The command is stored when the request is made and never changes, so what the owner read is
//!   what runs. It may hold no hidden or control characters, and no keys (it is posted in the
//!   conversation).
//! - Century records how the command ended; the terminal's text is not sent to the agent.
//! - For a Heli permission the agent names the action, the folders and the time. Century writes the
//!   command from those. An approval command the agent writes openly is refused, but no filter can
//!   say what a script does. The window says so, and names what looks like a file in the command.
//! - The folders are checked again when it starts (`unchanged`).
use crate::prompts::{clip, one_line};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// The fenced block the answer carries in the agent's inbox.
pub const FENCE: &str = "century-run";
pub const COMMAND_MAX: usize = 2_000;
const LINES_MAX: usize = 20;
const TITLE_MAX: usize = 120;
const WHY_MAX: usize = 600;
const ACTIONS_MAX: usize = 8;
const FOLDERS_MAX: usize = 8;
const HELI_COMMANDS_MAX: usize = 16;
/// The longest a permission asked for here may last.
pub const MINUTES_MAX: i64 = 24 * 60;
/// Requests of one agent that may wait at the same time.
pub const OPEN_MAX: usize = 5;

/// The key of the terminal a request runs in.
pub fn terminal_key(id: &str) -> String {
    format!("run:{id}")
}

/// Characters a reader cannot see, or that reorder what they see.
/// The longest folder a request may show.
const FOLDER_CHARS: usize = 1_000;

fn hidden(c: char) -> bool {
    (c.is_control() && c != '\n' && c != '\t')
        || matches!(c, '\u{00AD}' | '\u{034F}' | '\u{061C}' | '\u{115F}' | '\u{1160}' | '\u{17B4}' | '\u{17B5}' | '\u{180B}'..='\u{180F}'
            | '\u{200B}'..='\u{200F}' | '\u{2028}'..='\u{202E}' | '\u{2060}'..='\u{206F}' | '\u{3164}' | '\u{FE00}'..='\u{FE0F}'
            | '\u{FEFF}' | '\u{FFA0}' | '\u{FFF0}'..='\u{FFFB}' | '\u{E0000}'..='\u{E0FFF}')
        || (c.is_whitespace() && !matches!(c, ' ' | '\n' | '\t'))
}

fn holds_key(text: &str) -> bool {
    static PATTERN: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    PATTERN.get_or_init(|| regex::Regex::new(
        r#"(?ix)
        sk-[a-z0-9_-]{12,}|sk_(?:live|test)_[a-z0-9]{8,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[a-z0-9_]{16,}
        |xox[abprs]-[a-z0-9-]{8,}|AKIA[0-9A-Z]{16}|AIza[0-9a-z_-]{20,}|glpat-[a-z0-9_-]{12,}
        |(?:token|password|passwd|secret|api[_-]?key)\s*=\s*["']?[^\s"'$<]{6,}
        |bearer\s+[a-z0-9._-]{12,}"#,
    ).expect("valid key pattern")).is_match(text)
}

/// Heli commands that approve something, written in plain sight. An agent asks for those with
/// `--heli-permission`. This catches a mistake, not a trick: a script or another spelling passes,
/// so the owner reads every command, and the window says that a program in it can do more.
fn approves_in_heli(command: &str) -> bool {
    static PATTERN: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    PATTERN.get_or_init(|| regex::Regex::new(
        r#"(?i)\bheli(?:-harness)?(?:@\S+|\.cmd|\.exe|\.mjs|\.js)?["']?\s+(?:-\S+\s+)*["']?(?:grant|yolo|governance|run|takeover|uninstall)\b"#,
    ).expect("valid Heli pattern")).is_match(command)
}

/// The command as it runs, or why it is refused. Also checks a request read back from a post.
fn checked_command(raw: &str) -> Result<String, String> {
    let command = raw.replace("\r\n", "\n").trim().to_owned();
    if command.is_empty() {
        return Err("Give the command to run: --command TEXT.".into());
    }
    if command.chars().count() > COMMAND_MAX || command.lines().count() > LINES_MAX {
        return Err(format!("Keep the command to {COMMAND_MAX} characters and {LINES_MAX} lines: the owner reads all of it. Put longer work in a script in the project and ask to run that."));
    }
    if command.chars().any(hidden) {
        return Err("The command has hidden or control characters. Write it as plain text.".into());
    }
    Ok(command)
}

fn action_ok(action: &str) -> bool {
    action.len() <= 64
        && action.starts_with(|c: char| c.is_ascii_lowercase())
        && action.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, '.' | '-' | '_'))
}

/// Folder names a permission may name. The command is hidden behind a summary until the owner asks
/// for it, so nothing in it may mean something to a shell (PowerShell ends a quote at a curly
/// apostrophe too, and `cmd` reads `&` or `%` even in an argument).
fn plain_folder(folder: &str) -> bool {
    !folder.chars().any(|c| hidden(c) || c == '\n' || c == '\t'
        || matches!(c, '\'' | '"' | '`' | '$' | '&' | '|' | '<' | '>' | '^' | '%' | '!' | ';' | '*' | '?' | '\u{2018}'..='\u{201F}'))
}

fn quoted(text: &str, windows: bool) -> String {
    if windows {
        let mut out = String::from("'");
        for c in text.chars() {
            if matches!(c, '\'' | '\u{2018}'..='\u{201B}') {
                out.push(c);
            }
            out.push(c);
        }
        out + "'"
    } else {
        format!("'{}'", text.replace('\'', "'\\''"))
    }
}

/// The commands that give a Heli permission: one per action and folder, each only after the one
/// before it worked. `minutes` None is a single use.
fn heli_command(actions: &[String], folders: &[String], minutes: Option<i64>, windows: bool) -> String {
    let limit = minutes.map_or("--scope once".to_owned(), |m| format!("--minutes {m}"));
    let lines: Vec<String> = folders.iter().flat_map(|folder| {
        let limit = &limit;
        actions.iter().map(move |action| {
            format!("heli grant issue --action {action} --resource {} {limit}", quoted(folder, windows))
        })
    }).collect();
    lines.join(if windows { "\nif ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }\n" } else { " &&\n" })
}

/// `path` as a real folder inside one of the agent's own folders (`own` as the project names them,
/// `roots` as they are on disk). The text is checked first, so a path that openly names another
/// place (a network share) is refused without a lookup. A link inside the project is still followed
/// to see where it leads, and refused when that is outside.
fn inside(path: &str, own: &[&str], roots: &[PathBuf]) -> Result<PathBuf, String> {
    let folder = Path::new(path);
    if !folder.is_absolute() {
        return Err(format!("Use the full path of the folder: {path}"));
    }
    let named = own.iter().filter(|p| !p.trim().is_empty()).any(|p| folder.starts_with(p))
        || roots.iter().any(|root| folder.starts_with(root) || folder.starts_with(plain(root)));
    if !named || folder.components().any(|c| c == std::path::Component::ParentDir) {
        return Err(format!("{path} is outside this project's folder."));
    }
    let real = folder.canonicalize().ok().filter(|f| f.is_dir()).ok_or(format!("There is no folder at {path}"))?;
    if !roots.iter().any(|root| real.starts_with(root)) {
        return Err(format!("{path} is outside this project's folder."));
    }
    Ok(real)
}

/// A folder as people and shells write it (Windows' canonical form has a `\\?\` prefix).
fn plain(path: &Path) -> String {
    let text = path.to_string_lossy();
    match text.strip_prefix(r"\\?\UNC\") {
        Some(rest) => format!(r"\\{rest}"),
        None => text.strip_prefix(r"\\?\").unwrap_or(&text).to_owned(),
    }
}

/// Checked again right before the command runs: its folders are still the ones the owner read
/// (none was moved, or replaced by a link to somewhere else). Another folder put at the same path
/// passes, as does one swapped while the command runs.
pub(crate) fn unchanged(run: &Value) -> Result<(), String> {
    let folders = run["heli"]["folders"].as_array().into_iter().flatten().chain([&run["cwd"]]);
    for folder in folders.map(|f| f.as_str().unwrap_or("")) {
        if !Path::new(folder).canonicalize().is_ok_and(|real| real.is_dir() && plain(&real) == folder) {
            return Err("The folder of this command changed after it was asked for. Decline it and let the agent ask again.".into());
        }
    }
    Ok(())
}

/// What `century-board run-for-me` asked for, checked strictly into a request spec:
/// `{title, why, command | heli: {actions, folders?, minutes?}, cwd?}`. `folders` are the agent's
/// own (its worktree and its project's folder), the first one is where the command runs by default.
pub fn spec(input: &Value, own: &[&str]) -> Result<Value, String> {
    let title = one_line(input["title"].as_str().unwrap_or(""), 10_000);
    if title.is_empty() || title.chars().count() > TITLE_MAX {
        return Err(format!("Say what the command does in a short title: --title TEXT ({TITLE_MAX} characters at most)."));
    }
    let why = clip(input["why"].as_str().unwrap_or("").trim(), WHY_MAX);
    if why.is_empty() {
        return Err("Say why the owner has to run it: --why TEXT.".into());
    }
    let roots: Vec<PathBuf> = own.iter().filter(|p| !p.trim().is_empty()).filter_map(|p| Path::new(p).canonicalize().ok()).collect();
    let first = roots.first().ok_or("This project has no folder to run a command in.")?;
    let cwd = match input["cwd"].as_str().filter(|c| !c.trim().is_empty()) {
        Some(cwd) => inside(cwd, own, &roots)?,
        None => first.clone(),
    };
    let shown = plain(&cwd);
    if shown.chars().any(|c| hidden(c) || c == '\n' || c == '\t') || holds_key(&shown) {
        return Err("The folder's name has hidden characters or looks like a key.".into());
    }
    if shown.chars().count() > FOLDER_CHARS {
        return Err("The folder's path is too long to show the owner. Use a shorter one.".into());
    }
    let mut run = json!({"cwd": shown});
    if input["heli"].is_object() {
        if input["command"].is_string() {
            return Err("Use --command or --heli-permission, not both.".into());
        }
        let list = |key: &str| -> Vec<String> {
            let mut out: Vec<String> = Vec::new();
            for item in input["heli"][key].as_array().into_iter().flatten().filter_map(Value::as_str) {
                if !out.iter().any(|o| o == item) {
                    out.push(item.to_owned());
                }
            }
            out
        };
        let actions = list("actions");
        if actions.is_empty() || actions.len() > ACTIONS_MAX || !actions.iter().all(|a| action_ok(a)) {
            return Err(format!("Name 1 to {ACTIONS_MAX} Heli actions as Heli prints them, for example --heli-permission git.push."));
        }
        let mut folders: Vec<String> = Vec::new();
        for folder in list("folders") {
            let folder = plain(&inside(&folder, own, &roots)?);
            if !folders.contains(&folder) {
                folders.push(folder);
            }
        }
        if folders.is_empty() {
            folders.push(plain(&cwd));
        }
        if folders.len() > FOLDERS_MAX || folders.len() * actions.len() > HELI_COMMANDS_MAX {
            return Err(format!("Ask for fewer permissions at once ({HELI_COMMANDS_MAX} at most: actions times folders)."));
        }
        if folders.iter().any(|f| f.chars().count() > FOLDER_CHARS) {
            return Err("A folder's path is too long to show the owner. Use a shorter one.".into());
        }
        if let Some(odd) = folders.iter().find(|f| !plain_folder(f)) {
            return Err(format!("A permission can't be asked for this folder, because its name has quotes or signs a shell reads: {odd}"));
        }
        let minutes = match &input["heli"]["minutes"] {
            Value::Null => None,
            m => Some(m.as_i64().filter(|m| (1..=MINUTES_MAX).contains(m)).ok_or(format!("--minutes is 1 to {MINUTES_MAX} (24 hours)."))?),
        };
        run["command"] = json!(heli_command(&actions, &folders, minutes, cfg!(windows)));
        run["heli"] = json!({"actions": actions, "folders": folders, "minutes": minutes});
    } else {
        let command = checked_command(input["command"].as_str().unwrap_or(""))?;
        if approves_in_heli(&command) {
            return Err("Heli leaves its approvals to a person, so do not write that command. Ask for the permission instead: --heli-permission ACTION --folder PATH --minutes N.".into());
        }
        run["command"] = json!(command);
    }
    if holds_key(run["command"].as_str().unwrap_or("")) || holds_key(&title) || holds_key(&why) {
        return Err("This request is posted in the conversation, so it may not hold a key or password. Let the command ask for it, or read it from the environment.".into());
    }
    Ok(json!({"kind": "run", "title": title, "detail": why, "options": [], "questions": [], "text": false, "run": run}))
}

/// The `run` part of a spec read back from a post or a row, bounded; None when it does not hold.
pub(crate) fn checked(run: &Value) -> Option<Value> {
    // A Heli request on Windows and one for many folders is longer than an agent may write.
    let command = run["command"].as_str().filter(|c| !c.trim().is_empty() && c.len() <= 32_000 && !c.chars().any(hidden))?;
    // A folder is shown as it is or not at all: the owner approves this one, not one with a similar name.
    let folder = |v: &Value| v.as_str().filter(|f| f.chars().count() <= FOLDER_CHARS && !f.chars().any(|c| hidden(c) || matches!(c, '\n' | '\t'))).map(str::to_owned);
    let mut out = json!({"command": command, "cwd": folder(&run["cwd"])?});
    if run["heli"].is_object() {
        let rows = |key: &str| run["heli"][key].as_array().map(Vec::as_slice).unwrap_or_default();
        let actions: Vec<String> = rows("actions").iter().filter_map(Value::as_str).take(ACTIONS_MAX).map(|s| one_line(s, 1_000)).collect();
        if rows("folders").len() > FOLDERS_MAX {
            return None;
        }
        let folders = rows("folders").iter().map(folder).collect::<Option<Vec<_>>>()?;
        out["heli"] = json!({"actions": actions, "folders": folders, "minutes": run["heli"]["minutes"].as_i64()});
    }
    Some(out)
}

/// The owner's answer: `done`, `failed` or `decline`, with a note. `run` is how the command ended,
/// recorded by Century (`{exit: N | null, stopped}`), or null when it was not run here.
pub(crate) fn checked_answer(answer: &Value, note: &str) -> Result<Value, String> {
    let choice = answer["choice"].as_str().filter(|c| matches!(*c, "done" | "failed" | "decline")).ok_or("Choose Done, It didn't work or Decline.")?;
    let mut out = json!({"choice": choice});
    if !note.is_empty() {
        out["text"] = json!(note);
    }
    if answer["run"].is_object() && choice != "decline" {
        out["run"] = json!({"exit": answer["run"]["exit"].as_i64(), "stopped": answer["run"]["stopped"] == true, "running": answer["run"]["state"] == "running"});
    }
    Ok(out)
}

pub(crate) fn answer_label(answer: &Value) -> String {
    match answer["choice"].as_str() {
        Some("done") => "Done",
        Some("failed") => "It didn't work",
        _ => "Declined",
    }
    .to_owned()
}

/// What `run-for-me --wait` prints and what the inbox reply carries.
pub(crate) fn result(id: &str, answer: &Value, by: &str, device: &str) -> Value {
    let run = &answer["run"];
    json!({"id": id, "status": "answered", "result": answer["choice"], "ranInCentury": run.is_object(),
        "exitCode": run["exit"], "stopped": run["stopped"] == true, "stillRunning": run["running"] == true, "note": answer["text"].as_str().unwrap_or(""), "by": by, "device": device})
}

/// The reply in the agent's inbox: the outcome in words, then the same as JSON.
pub(crate) fn reply_body(id: &str, spec: &Value, answer: &Value, by: &str, device: &str) -> String {
    let run = &answer["run"];
    let ended = match (run.is_object(), run["exit"].as_i64(), run["stopped"] == true) {
        (false, ..) => String::new(),
        (true, _, true) => " (the owner stopped it)".into(),
        (true, Some(0), _) => " (finished without errors)".into(),
        (true, Some(code), _) => format!(" (exit code {code})"),
        (true, None, _) if run["running"] == true => " (the command is still running, so there is no exit code)".into(),
        (true, None, _) => " (it ended without an exit code)".into(),
    };
    let mut text = format!("Your command request \"{}\": {}{ended}.", spec["title"].as_str().unwrap_or(""), answer_label(answer));
    if let Some(note) = answer["text"].as_str() {
        text.push_str(&format!("\nNote: {note}"));
    }
    if answer["choice"] == "decline" {
        text.push_str("\nDo not ask again for the same command; find another way or ask what the owner prefers.");
    }
    format!("{text}\n```{FENCE}\n{}\n```", result(id, answer, by, device))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(extra: Value, root: &Path) -> Result<Value, String> {
        let mut input = json!({"title": "Sign in to GitHub", "why": "Only you can sign in."});
        for (k, v) in extra.as_object().unwrap() {
            input[k] = v.clone();
        }
        spec(&input, &["", root.to_str().unwrap()])
    }

    #[test]
    fn a_command_is_kept_exactly_and_runs_in_the_projects_folder() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("repo")).unwrap();
        let root = plain(&dir.path().canonicalize().unwrap());
        let out = ask(json!({"command": "  gh auth login --web\r\ngh auth status  "}), dir.path()).unwrap();
        assert_eq!(out["kind"], "run");
        assert_eq!(out["run"]["command"], "gh auth login --web\ngh auth status");
        assert_eq!(out["run"]["cwd"], root.as_str());
        let repo = dir.path().join("repo");
        let sub = ask(json!({"command": "ls", "cwd": repo.to_str().unwrap()}), dir.path()).unwrap();
        assert!(sub["run"]["cwd"].as_str().unwrap().ends_with("repo"));
        for cwd in ["repo", "/", "//server/share", r"\\server\share", dir.path().join("missing").to_str().unwrap(), dir.path().join("..").to_str().unwrap()] {
            assert!(ask(json!({"command": "ls", "cwd": cwd}), dir.path()).is_err(), "{cwd}");
        }
        // The same spec reads back from a post.
        assert_eq!(crate::prompts::checked_spec(&out).unwrap()["run"], out["run"]);
        assert!(crate::prompts::checked_spec(&json!({"kind": "run", "title": "x", "run": {"command": "ls\u{202e}", "cwd": "/"}})).is_err());
        assert!(crate::prompts::checked_spec(&json!({"kind": "run", "title": "x"})).is_err());
        // Folders are exact, or the request is not readable.
        let odd = dir.path().join("Demo  App");
        std::fs::create_dir(&odd).unwrap();
        for input in [json!({"command": "ls", "cwd": odd}), json!({"heli": {"actions": ["git.push"], "folders": [odd]}, "cwd": odd})] {
            let run = ask(input, dir.path()).unwrap();
            assert!(run["run"]["cwd"].as_str().unwrap().ends_with("Demo  App"), "{run}");
            assert_eq!(crate::prompts::checked_spec(&run).unwrap()["run"], run["run"]);
        }
        for bad in ["/a\nb".to_owned(), "/a\u{202e}b".to_owned(), "x".repeat(FOLDER_CHARS + 1)] {
            assert!(checked(&json!({"command": "ls", "cwd": bad})).is_none());
            assert!(checked(&json!({"command": "ls", "cwd": "/", "heli": {"actions": ["a"], "folders": [bad]}})).is_none());
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_link_does_not_lead_out_of_the_project() {
        let (dir, other) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let link = dir.path().join("link");
        std::os::unix::fs::symlink(other.path(), &link).unwrap();
        assert!(ask(json!({"command": "ls", "cwd": link.to_str().unwrap()}), dir.path()).unwrap_err().contains("outside"));
    }

    #[test]
    fn hidden_characters_keys_and_long_commands_are_refused() {
        let dir = tempfile::tempdir().unwrap();
        for bad in ["", "   ", "ls \u{202e}fdp", "ls\u{200b}", "ls \u{1b}[8m; rm x", "ls\rrm x", "ls\u{a0}-l", "echo \u{e0041}"] {
            assert!(ask(json!({"command": bad}), dir.path()).is_err(), "{bad:?}");
        }
        assert!(ask(json!({"command": "x".repeat(COMMAND_MAX + 1)}), dir.path()).unwrap_err().contains("script"));
        assert!(ask(json!({"command": vec!["ls"; LINES_MAX + 1].join("\n")}), dir.path()).is_err());
        for key in ["git clone https://x:ghp_abcdefghijklmnopqrstu@github.com/o/r", "TOKEN=abcdef123 make", "curl -H 'Authorization: Bearer abcdefabcdef123'"] {
            assert!(ask(json!({"command": key}), dir.path()).unwrap_err().contains("key or password"), "{key}");
        }
        for fine in ["kubectl create secret generic app", "gh auth login --with-token < token.txt", "TOKEN=$MY_TOKEN make", "npm install -g ภาษาไทย"] {
            ask(json!({"command": fine}), dir.path()).unwrap();
        }
        assert!(ask(json!({"command": "ls", "title": ""}), dir.path()).is_err());
        assert!(ask(json!({"command": "ls", "why": " "}), dir.path()).is_err());
    }

    #[test]
    fn a_heli_permission_is_written_by_century_and_never_by_the_agent() {
        let dir = tempfile::tempdir().unwrap();
        let odd = dir.path().join("my app (ภาษาไทย)");
        std::fs::create_dir(&odd).unwrap();
        for name in ["it's", "it\u{2019}s", "a$(x)", "a&b", "a%b", "a;b"] {
            let folder = dir.path().join(name);
            std::fs::create_dir(&folder).unwrap();
            let refused = ask(json!({"heli": {"actions": ["git.push"], "folders": [folder.to_str().unwrap()]}}), dir.path());
            assert!(refused.unwrap_err().contains("signs a shell reads"), "{name}");
        }
        let heli = |h: Value| ask(json!({"heli": h}), dir.path());
        let out = heli(json!({"actions": ["git.push", "git.push", "gh.pr-create"], "folders": [odd.to_str().unwrap()], "minutes": 1440})).unwrap();
        let command = out["run"]["command"].as_str().unwrap();
        assert_eq!(command.matches("--action").count(), 2, "{command}");
        assert!(command.contains("--action git.push --resource '") && command.contains("--minutes 1440"), "{command}");
        assert_eq!(out["run"]["heli"]["actions"], json!(["git.push", "gh.pr-create"]));
        assert!(heli(json!({"actions": ["git.push"]})).unwrap()["run"]["command"].as_str().unwrap().ends_with("--scope once"));
        for bad in [json!({"actions": []}), json!({"actions": ["git.push; rm x"]}), json!({"actions": ["--scope"]}), json!({"actions": ["git.push"], "minutes": 0}),
            json!({"actions": ["git.push"], "minutes": 1441}), json!({"actions": ["git.push"], "folders": ["/"]})] {
            assert!(heli(bad.clone()).is_err(), "{bad}");
        }
        assert!(ask(json!({"command": "ls", "heli": {"actions": ["git.push"]}}), dir.path()).is_err());
        for own in ["heli yolo on", "cd x && heli  grant issue --action git.push", "npx heli-harness@1.2 yolo on"] {
            assert!(ask(json!({"command": own}), dir.path()).unwrap_err().contains("--heli-permission"), "{own}");
        }
        ask(json!({"command": "heli doctor"}), dir.path()).unwrap();
    }

    #[test]
    fn heli_commands_quote_folders_and_stop_at_the_first_failure() {
        let (a, f) = (vec!["git.push".to_owned(), "git.tag".to_owned()], vec!["/a/it's $(x)".to_owned()]);
        let unix = heli_command(&a, &f, Some(5), false);
        assert!(unix.contains("--resource '/a/it'\\''s $(x)' --minutes 5 &&\n"), "{unix}");
        let win = heli_command(&a, &f, None, true);
        assert!(heli_command(&a, &["C:\\it\u{2019}s".to_owned()], None, true).contains("'C:\\it\u{2019}\u{2019}s'"));
        assert!(win.contains("--resource '/a/it''s $(x)' --scope once\nif ($LASTEXITCODE -ne 0)"), "{win}");
    }

    #[test]
    fn its_folders_are_checked_again_before_it_runs() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("app")).unwrap();
        let app = dir.path().join("app");
        let out = ask(json!({"command": "ls", "cwd": app.to_str().unwrap()}), dir.path()).unwrap();
        unchanged(&out["run"]).unwrap();
        std::fs::rename(&app, dir.path().join("moved")).unwrap();
        assert!(unchanged(&out["run"]).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.path().join("moved"), &app).unwrap();
            assert!(unchanged(&out["run"]).unwrap_err().contains("changed after"), "a link in its place");
        }
    }

    #[test]
    fn answers_say_how_the_command_ended() {
        let spec = json!({"title": "Sign in"});
        let answer = |v: Value| checked_answer(&v, v["note"].as_str().unwrap_or("")).unwrap();
        let done = answer(json!({"choice": "done", "run": {"exit": 0, "stopped": false}, "note": "as KJ"}));
        let body = reply_body("p-1", &spec, &done, "You", "Mac");
        assert!(body.starts_with("Your command request \"Sign in\": Done (finished without errors).\nNote: as KJ\n```century-run\n{"), "{body}");
        let block: Value = serde_json::from_str(body.split("```century-run\n").nth(1).unwrap().trim_end_matches("\n```")).unwrap();
        assert_eq!((&block["result"], &block["exitCode"], &block["ranInCentury"]), (&json!("done"), &json!(0), &json!(true)));
        assert!(reply_body("p", &spec, &answer(json!({"choice": "failed", "run": {"exit": 2}})), "You", "Mac").contains("It didn't work (exit code 2)"));
        assert!(reply_body("p", &spec, &answer(json!({"choice": "done"})), "You", "Mac").contains(": Done.\n"));
        let early = answer(json!({"choice": "done", "run": {"state": "running", "exit": null}}));
        let body = reply_body("p", &spec, &early, "You", "Mac");
        assert!(body.contains("still running") && body.contains("\"stillRunning\":true"), "{body}");
        let no = answer(json!({"choice": "decline", "run": {"exit": 0}}));
        assert!(no.get("run").is_none());
        assert!(checked_answer(&json!({"choice": "apply"}), "").is_err());
    }
}
