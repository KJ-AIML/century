//! Agent requests ("Loki needs your answer"): the shapes shared by every source and device
//! (docs/team/2026-12-11-loki-terminal-prompts.md).
//!
//! A request comes from one of three sources and is answered the same way everywhere:
//!
//! - `claude`: Claude Code's own `PermissionRequest` hook (`century-board prompt-hook`, set up
//!   with `--settings`). Permission prompts (Allow once / Always allow / Deny) and
//!   AskUserQuestion questions arrive as structured data; the answer goes back as the hook's
//!   decision. The terminal dialog stays open meanwhile: whichever answers first wins.
//! - `pty`: any other terminal agent whose output stalls on a choice menu (terminal/menu.rs);
//!   the answer is typed into its terminal.
//! - `codex`: a managed Codex approval (`requests`, `approval.answer`).
//!
//! Requests travel between devices as ordinary channel posts, so the relay needs no new route:
//! the agent posts a request card (`century-request:` line), any device posts an answer
//! (`century-answer:` line, people only), and the agent's device posts the outcome
//! (`century-request-status:` line). Post bodies are untrusted: every field is checked and
//! bounded here, and the UI escapes all of it.
use serde_json::{json, Map, Value};

pub const REQUEST_TAG: &str = "century-request: ";
pub const ANSWER_TAG: &str = "century-answer: ";
pub const STATUS_TAG: &str = "century-request-status: ";

/// How long a Claude hook waits for an answer from Century before it leaves the question to
/// the terminal (`CENTURY_PROMPT_TIMEOUT_SECS` overrides it, for tests).
pub const HOOK_WAIT_SECS: u64 = 15 * 60;
/// Claude's own limit for the hook command: longer than the wait, so the hook always exits first.
pub const HOOK_TIMEOUT_SECS: u64 = 3600;
/// A pending Claude request whose hook stopped polling this long ago was answered in the
/// terminal (Claude stops the hook when the dialog closes).
pub const HOOK_STALE_MS: i64 = 6_000;

const TITLE_MAX: usize = 300;
const DETAIL_MAX: usize = 1_500;
const LABEL_MAX: usize = 300;
const TEXT_MAX: usize = 2_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tag {
    Request,
    Answer,
    Status,
}

pub fn clip(text: &str, max: usize) -> String {
    let clean: String = text.chars().filter(|c| *c == '\n' || !c.is_control()).collect();
    match clean.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", &clean[..end]),
        None => clean,
    }
}

fn one_line(text: &str, max: usize) -> String {
    clip(&text.split_whitespace().collect::<Vec<_>>().join(" "), max)
}

/// Hides values that look like credentials before a command is shown in a channel.
pub fn redact(text: &str) -> String {
    static PATTERN: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = PATTERN.get_or_init(|| regex::Regex::new(
        r#"(?ix)
        (sk-[a-z0-9_-]{12,}|sk_(?:live|test)_[a-z0-9]{8,}|gh[pousr]_[a-z0-9]{16,}|github_pat_[a-z0-9_]{16,}
        |xox[abprs]-[a-z0-9-]{8,}|AKIA[0-9A-Z]{16}|AIza[0-9a-z_-]{20,}|glpat-[a-z0-9_-]{12,})
        |((?:bearer|token|password|passwd|secret|api[_-]?key)\s*[=:]?\s*)("[^"]+"|'[^']+'|[^\s"']{6,})"#,
    )
    .expect("valid redaction pattern"));
    re.replace_all(text, |c: &regex::Captures| match c.get(2) {
        Some(lead) => format!("{}[hidden]", lead.as_str()),
        None => "[hidden]".to_owned(),
    })
    .into_owned()
}

/// The tagged line of a post body, if it is a request, answer or status post.
pub fn marker(body: &str) -> Option<(Tag, Value)> {
    let line = body.trim_end().rsplit('\n').next()?.trim();
    let (tag, rest) = if let Some(r) = line.strip_prefix(REQUEST_TAG.trim_end()) {
        (Tag::Request, r)
    } else if let Some(r) = line.strip_prefix(ANSWER_TAG.trim_end()) {
        (Tag::Answer, r)
    } else if let Some(r) = line.strip_prefix(STATUS_TAG.trim_end()) {
        (Tag::Status, r)
    } else {
        return None;
    };
    let value: Value = serde_json::from_str(rest.trim()).ok()?;
    let id = value["id"].as_str()?;
    (value["v"] == 1 && valid_id(id)).then_some((tag, value))
}

pub fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

/// Checks and bounds a request spec (from a hook, the screen parser or another device).
pub fn checked_spec(spec: &Value) -> Result<Value, String> {
    let kind = spec["kind"].as_str().unwrap_or("");
    if !matches!(kind, "permission" | "question" | "choice" | "text") {
        return Err("Unknown request kind.".into());
    }
    let title = one_line(spec["title"].as_str().unwrap_or(""), TITLE_MAX);
    if title.is_empty() {
        return Err("A request needs a question.".into());
    }
    let mut options = Vec::new();
    for o in spec["options"].as_array().into_iter().flatten().take(9) {
        let id = o["id"].as_str().unwrap_or("");
        let label = one_line(o["label"].as_str().unwrap_or(""), LABEL_MAX);
        if id.is_empty() || id.len() > 16 || label.is_empty() {
            return Err("Each option needs an id and a label.".into());
        }
        let mut out = json!({"id": id, "label": label});
        for key in ["scope", "description"] {
            if let Some(text) = o[key].as_str().filter(|s| !s.trim().is_empty()) {
                out[key] = json!(one_line(text, LABEL_MAX));
            }
        }
        if o["reason"] == true {
            out["reason"] = json!(true);
        }
        options.push(out);
    }
    let mut questions = Vec::new();
    for q in spec["questions"].as_array().into_iter().flatten().take(4) {
        let text = one_line(q["question"].as_str().unwrap_or(""), TITLE_MAX);
        let choices: Vec<Value> = q["options"]
            .as_array()
            .into_iter()
            .flatten()
            .take(6)
            .filter_map(|o| {
                let label = one_line(o["label"].as_str()?, LABEL_MAX);
                (!label.is_empty()).then(|| json!({"label": label, "description": one_line(o["description"].as_str().unwrap_or(""), LABEL_MAX)}))
            })
            .collect();
        if text.is_empty() || choices.is_empty() {
            return Err("Each question needs its text and options.".into());
        }
        questions.push(json!({"question": text, "header": one_line(q["header"].as_str().unwrap_or(""), 40),
            "multiSelect": q["multiSelect"] == true, "options": choices}));
    }
    let text = spec["text"] == true;
    if options.is_empty() && questions.is_empty() && !text {
        return Err("A request needs options or a text answer.".into());
    }
    Ok(json!({
        "kind": kind, "title": title,
        "detail": clip(spec["detail"].as_str().unwrap_or(""), DETAIL_MAX),
        "options": options, "questions": questions, "text": text,
    }))
}

/// Checks an answer against its request: `{choice?, text?, answers?}`.
pub fn checked_answer(spec: &Value, answer: &Value) -> Result<Value, String> {
    let text = clip(answer["text"].as_str().unwrap_or("").trim(), TEXT_MAX);
    let mut out = json!({});
    if !text.is_empty() {
        out["text"] = json!(text);
    }
    if spec["kind"] == "question" {
        let mut answers = Map::new();
        for q in spec["questions"].as_array().into_iter().flatten() {
            let key = q["question"].as_str().unwrap_or("");
            let given = answer["answers"][key].as_str().map(|s| clip(s.trim(), TEXT_MAX)).unwrap_or_default();
            if given.is_empty() {
                return Err(format!("Answer: {key}"));
            }
            answers.insert(key.to_owned(), json!(given));
        }
        out["answers"] = Value::Object(answers);
        return Ok(out);
    }
    match answer["choice"].as_str() {
        Some(choice) => {
            let option = spec["options"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|o| o["id"] == choice)
                .ok_or("Choose one of the request's options.")?;
            out["choice"] = json!(choice);
            if option["reason"] != true && spec["kind"] != "text" {
                out.as_object_mut().unwrap().remove("text");
            }
        }
        None if spec["text"] == true => {}
        None => return Err("Choose one of the request's options.".into()),
    }
    Ok(out)
}

/// The words for an answer, as the request card shows it ("Deny: not on main").
pub fn answer_label(spec: &Value, answer: &Value) -> String {
    if let Some(answers) = answer["answers"].as_object() {
        return one_line(&answers.values().filter_map(Value::as_str).collect::<Vec<_>>().join(" · "), LABEL_MAX);
    }
    let text = answer["text"].as_str().unwrap_or("");
    let option = answer["choice"].as_str().and_then(|c| {
        spec["options"].as_array().into_iter().flatten().find(|o| o["id"] == c).and_then(|o| o["label"].as_str())
    });
    match (option, text.is_empty()) {
        (Some(label), true) => label.to_owned(),
        (Some(label), false) => one_line(&format!("{label}: {text}"), LABEL_MAX),
        (None, false) => one_line(text, LABEL_MAX),
        (None, true) => "Enter".into(),
    }
}

/// `Bash(git push:*)` for a Claude permission suggestion.
fn scope_of(suggestions: &Value) -> Option<String> {
    let rules: Vec<String> = suggestions
        .as_array()?
        .iter()
        .filter(|s| s["behavior"].as_str().unwrap_or("allow") == "allow")
        .flat_map(|s| s["rules"].as_array().cloned().unwrap_or_default())
        .filter_map(|r| {
            let tool = r["toolName"].as_str()?;
            Some(match r["ruleContent"].as_str() {
                Some(content) if !content.is_empty() => format!("{tool}({content})"),
                _ => tool.to_owned(),
            })
        })
        .collect();
    let modes: Vec<&str> = suggestions
        .as_array()?
        .iter()
        .filter(|s| s["type"] == "setMode")
        .filter_map(|s| s["mode"].as_str())
        .collect();
    if !rules.is_empty() {
        Some(rules.join(", "))
    } else if modes.contains(&"acceptEdits") {
        Some("all edits this session".into())
    } else {
        modes.first().map(|m| format!("mode: {m}"))
    }
}

/// What a tool call is about, in one or a few lines (secrets hidden).
fn tool_detail(tool: &str, input: &Value) -> String {
    let field = |k: &str| input[k].as_str().unwrap_or("").to_owned();
    let text = match tool {
        "Bash" => {
            let cmd = field("command");
            let why = field("description");
            if why.is_empty() { cmd } else { format!("{cmd}\n{why}") }
        }
        "Edit" | "MultiEdit" | "Write" | "Read" | "NotebookEdit" => {
            let path = if input["file_path"].is_string() { field("file_path") } else { field("notebook_path") };
            path
        }
        "WebFetch" => field("url"),
        "WebSearch" => field("query"),
        _ => {
            let mut compact = serde_json::to_string(input).unwrap_or_default();
            if compact == "{}" || compact == "null" {
                compact.clear();
            }
            compact
        }
    };
    clip(&redact(&text), DETAIL_MAX)
}

/// A Claude Code `PermissionRequest` hook input as a request spec, or None to leave it to the
/// terminal (an unknown shape).
pub fn from_claude_hook(input: &Value) -> Option<Value> {
    if input["hook_event_name"] != "PermissionRequest" {
        return None;
    }
    let tool = input["tool_name"].as_str().filter(|t| !t.is_empty())?;
    let tool_input = &input["tool_input"];
    if tool == "AskUserQuestion" {
        let questions = tool_input["questions"].as_array().filter(|q| !q.is_empty())?;
        let title = if questions.len() == 1 {
            questions[0]["question"].as_str().unwrap_or("").to_owned()
        } else {
            tool_input["title"].as_str().map(str::to_owned).unwrap_or_else(|| format!("{} questions", questions.len()))
        };
        let spec = json!({"kind": "question", "title": title, "detail": "", "questions": questions, "options": [], "text": true});
        return checked_spec(&spec).ok();
    }
    let label = match tool {
        "Bash" => "Allow Bash command?".to_owned(),
        "Edit" | "MultiEdit" => "Allow file edit?".to_owned(),
        "Write" => "Allow writing a file?".to_owned(),
        "WebFetch" => "Allow fetching a web page?".to_owned(),
        _ => format!("Allow {}?", one_line(tool, 80)),
    };
    let mut options = vec![json!({"id": "allow", "label": "Allow once"})];
    if let Some(scope) = scope_of(&input["permission_suggestions"]) {
        options.push(json!({"id": "always", "label": "Always allow", "scope": scope}));
    }
    options.push(json!({"id": "deny", "label": "Deny", "reason": true}));
    checked_spec(&json!({"kind": "permission", "title": label, "detail": tool_detail(tool, tool_input), "options": options, "text": false})).ok()
}

/// The hook's stdout for an answer: Claude Code's `PermissionRequest` decision.
pub fn claude_decision(input: &Value, answer: &Value) -> Value {
    let decision = if let Some(answers) = answer["answers"].as_object() {
        let mut updated = input["tool_input"].clone();
        if !updated.is_object() {
            updated = json!({});
        }
        updated["answers"] = Value::Object(answers.clone());
        json!({"behavior": "allow", "updatedInput": updated})
    } else {
        match answer["choice"].as_str() {
            Some("allow") => json!({"behavior": "allow"}),
            Some("always") => {
                let rules = input["permission_suggestions"].clone();
                if rules.is_array() {
                    json!({"behavior": "allow", "updatedPermissions": rules})
                } else {
                    json!({"behavior": "allow"})
                }
            }
            _ => {
                let reason = answer["text"].as_str().filter(|t| !t.trim().is_empty());
                json!({"behavior": "deny", "message": match reason {
                    Some(r) => format!("The owner denied this in Century: {r}"),
                    None => "The owner denied this in Century.".to_owned(),
                }})
            }
        }
    };
    json!({"hookSpecificOutput": {"hookEventName": "PermissionRequest", "decision": decision}})
}

/// A request card post: readable text, then the tagged line other devices render from.
pub fn request_body(agent: &str, id: &str, spec: &Value) -> String {
    let mut text = format!("{agent} needs your answer: {}", spec["title"].as_str().unwrap_or(""));
    if let Some(detail) = spec["detail"].as_str().filter(|d| !d.is_empty()) {
        text.push('\n');
        text.push_str(&clip(detail, 400));
    }
    let labels: Vec<String> = spec["options"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|o| o["label"].as_str().map(str::to_owned))
        .collect();
    if !labels.is_empty() {
        text.push_str(&format!("\nOptions: {}", labels.join(" / ")));
    }
    let mut tagged = spec.clone();
    tagged["v"] = json!(1);
    tagged["id"] = json!(id);
    tagged["agent"] = json!(one_line(agent, 120));
    format!("{text}\n{REQUEST_TAG}{tagged}")
}

/// A person's answer from another device.
pub fn answer_body(id: &str, label: &str, answer: &Value, device: &str) -> String {
    let mut tagged = answer.clone();
    tagged["v"] = json!(1);
    tagged["id"] = json!(id);
    tagged["device"] = json!(one_line(device, 80));
    format!("{}\n{ANSWER_TAG}{tagged}", one_line(label, LABEL_MAX))
}

/// The outcome, posted by the agent's device: answered (by whom, where), or left to the
/// terminal (answered there, timed out, stopped).
pub fn status_body(id: &str, status: &str, label: &str, by: &str, device: &str, at: i64) -> String {
    let line = match status {
        "answered" => format!("Answered: {label} · by {by} on {device}"),
        "terminal" => "Answered in the terminal".to_owned(),
        "timeout" => "No answer in time: answer it in the agent's terminal".to_owned(),
        "changed" => "The terminal moved on: this question is no longer on screen".to_owned(),
        _ => "The agent stopped before an answer".to_owned(),
    };
    let tagged = json!({"v": 1, "id": id, "status": status, "label": one_line(label, LABEL_MAX),
        "by": one_line(by, 120), "device": one_line(device, 80), "at": at});
    format!("{line}\n{STATUS_TAG}{tagged}")
}

/// The device name in an imported human author ("You · SAM" → "SAM").
pub fn device_of_author(author: &str) -> Option<&str> {
    author.strip_prefix("You · ").map(str::trim).filter(|d| !d.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bash_hook() -> Value {
        json!({
            "session_id": "abc", "hook_event_name": "PermissionRequest", "tool_name": "Bash",
            "tool_input": {"command": "git push https://x:ghp_abcdefghijklmnopqrstu@github.com/o/r main", "description": "Push"},
            "permission_suggestions": [{"type": "addRules", "rules": [{"toolName": "Bash", "ruleContent": "git push:*"}],
                "behavior": "allow", "destination": "localSettings"}]
        })
    }

    #[test]
    fn a_claude_permission_request_becomes_allow_always_deny_with_its_scope() {
        let spec = from_claude_hook(&bash_hook()).unwrap();
        assert_eq!(spec["kind"], "permission");
        assert_eq!(spec["title"], "Allow Bash command?");
        assert!(spec["detail"].as_str().unwrap().contains("git push"));
        assert!(!spec["detail"].as_str().unwrap().contains("ghp_abc"), "token hidden: {}", spec["detail"]);
        let ids: Vec<&str> = spec["options"].as_array().unwrap().iter().map(|o| o["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["allow", "always", "deny"]);
        assert_eq!(spec["options"][1]["scope"], "Bash(git push:*)");
        assert_eq!(spec["options"][2]["reason"], true);

        let allow = claude_decision(&bash_hook(), &json!({"choice": "allow"}));
        assert_eq!(allow["hookSpecificOutput"]["hookEventName"], "PermissionRequest");
        assert_eq!(allow["hookSpecificOutput"]["decision"], json!({"behavior": "allow"}));
        let always = claude_decision(&bash_hook(), &json!({"choice": "always"}));
        assert_eq!(always["hookSpecificOutput"]["decision"]["updatedPermissions"][0]["rules"][0]["ruleContent"], "git push:*");
        let deny = claude_decision(&bash_hook(), &json!({"choice": "deny", "text": "not on main"}));
        assert_eq!(deny["hookSpecificOutput"]["decision"]["behavior"], "deny");
        assert!(deny["hookSpecificOutput"]["decision"]["message"].as_str().unwrap().ends_with("not on main"));
        // No suggestion: no Always allow.
        let mut plain = bash_hook();
        plain["permission_suggestions"] = Value::Null;
        assert_eq!(from_claude_hook(&plain).unwrap()["options"].as_array().unwrap().len(), 2);
        assert!(from_claude_hook(&json!({"hook_event_name": "Notification"})).is_none());
    }

    #[test]
    fn ask_user_question_answers_go_back_as_updated_input() {
        let hook = json!({"hook_event_name": "PermissionRequest", "tool_name": "AskUserQuestion", "tool_input": {"questions": [
            {"question": "Which database?", "header": "Database", "multiSelect": false,
             "options": [{"label": "Postgres", "description": "server"}, {"label": "SQLite", "description": "file"}]}]}});
        let spec = from_claude_hook(&hook).unwrap();
        assert_eq!(spec["kind"], "question");
        assert_eq!(spec["title"], "Which database?");
        assert_eq!(spec["questions"][0]["options"][1]["label"], "SQLite");
        let answer = checked_answer(&spec, &json!({"answers": {"Which database?": "SQLite"}})).unwrap();
        assert_eq!(answer_label(&spec, &answer), "SQLite");
        let out = claude_decision(&hook, &answer);
        let decision = &out["hookSpecificOutput"]["decision"];
        assert_eq!(decision["behavior"], "allow");
        assert_eq!(decision["updatedInput"]["answers"]["Which database?"], "SQLite");
        assert_eq!(decision["updatedInput"]["questions"][0]["header"], "Database");
        assert!(checked_answer(&spec, &json!({"answers": {}})).is_err());
    }

    #[test]
    fn answers_are_checked_against_the_options() {
        let spec = from_claude_hook(&bash_hook()).unwrap();
        assert!(checked_answer(&spec, &json!({"choice": "nope"})).is_err());
        assert!(checked_answer(&spec, &json!({})).is_err());
        let deny = checked_answer(&spec, &json!({"choice": "deny", "text": " not now "})).unwrap();
        assert_eq!(answer_label(&spec, &deny), "Deny: not now");
        // A reason only goes with Deny.
        let allow = checked_answer(&spec, &json!({"choice": "allow", "text": "x"})).unwrap();
        assert!(allow.get("text").is_none());
        let text = checked_spec(&json!({"kind": "text", "title": "Terminal is waiting", "text": true})).unwrap();
        assert_eq!(answer_label(&text, &checked_answer(&text, &json!({"text": "approve"})).unwrap()), "approve");
        assert!(checked_spec(&json!({"kind": "shell", "title": "x"})).is_err());
        assert!(checked_spec(&json!({"kind": "choice", "title": "x"})).is_err());
    }

    #[test]
    fn markers_round_trip_and_reject_forgeries() {
        let spec = from_claude_hook(&bash_hook()).unwrap();
        let body = request_body("Loki", "p-1", &spec);
        assert!(body.starts_with("Loki needs your answer: Allow Bash command?"));
        let (tag, value) = marker(&body).unwrap();
        assert_eq!(tag, Tag::Request);
        assert_eq!(value["id"], "p-1");
        assert_eq!(value["options"][0]["label"], "Allow once");
        let answer = answer_body("p-1", "Deny: no", &json!({"choice": "deny", "text": "no"}), "SAM");
        let (tag, value) = marker(&answer).unwrap();
        assert_eq!((tag, value["choice"].as_str()), (Tag::Answer, Some("deny")));
        assert_eq!(value["device"], "SAM");
        let status = status_body("p-1", "answered", "Allow once", "You", "Mac", 5);
        assert!(status.starts_with("Answered: Allow once · by You on Mac"));
        assert_eq!(marker(&status).unwrap().0, Tag::Status);
        assert!(marker("century-request: {\"v\":1,\"id\":\"../x\"}").is_none());
        assert!(marker("century-request: not json").is_none());
        assert!(marker("plain post").is_none());
        assert_eq!(device_of_author("You · SAM"), Some("SAM"));
        assert_eq!(device_of_author("Loki"), None);
    }

    #[test]
    fn redaction_hides_common_credentials() {
        let out = redact("curl -H 'Authorization: Bearer abcdef123456' --password=hunter22 sk-ant-api03-ABCDEFGHIJKLMNOP AKIAABCDEFGHIJKLMNOP");
        assert!(!out.contains("abcdef123456") && !out.contains("hunter22") && !out.contains("ABCDEFGHIJKLMNOP"), "{out}");
        assert_eq!(redact("npm test"), "npm test");
    }
}
