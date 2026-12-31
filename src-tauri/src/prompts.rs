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
/// A question's own text. It is also the key its answer comes back under, so ui/requests.js
/// (`QUESTION_MAX`) must keep all of it, with the "…" that `clip` adds.
const QUESTION_MAX: usize = 1_000;
pub(crate) const DETAIL_MAX: usize = 1_500;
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

pub(crate) fn one_line(text: &str, max: usize) -> String {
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
    if !matches!(kind, "permission" | "question" | "choice" | "text" | "setup" | "run") {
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
        if o["trust"] == true && kind == "choice" {
            out["trust"] = json!(true);
        }
        options.push(out);
    }
    let mut questions = Vec::new();
    for q in spec["questions"].as_array().into_iter().flatten().take(4) {
        let text = one_line(q["question"].as_str().unwrap_or(""), QUESTION_MAX);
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
        let mut out = json!({"question": text, "header": one_line(q["header"].as_str().unwrap_or(""), 40),
            "multiSelect": q["multiSelect"] == true, "options": choices});
        // `century-board ask`: a recommended option (one of the labels) and whether a free-text
        // "Other" answer is allowed (yes unless the agent said no).
        if let Some(rec) = q["recommended"].as_str().map(|r| one_line(r, LABEL_MAX)) {
            if out["options"].as_array().is_some_and(|o| o.iter().any(|o| o["label"] == rec.as_str())) {
                out["recommended"] = json!(rec);
            }
        }
        if q["other"] == false {
            out["other"] = json!(false);
        }
        questions.push(out);
    }
    let text = spec["text"] == true;
    if options.is_empty() && questions.is_empty() && !text && !matches!(kind, "setup" | "run") {
        return Err("A request needs options or a text answer.".into());
    }
    let mut out = json!({
        "kind": kind, "title": title,
        "detail": clip(spec["detail"].as_str().unwrap_or(""), DETAIL_MAX),
        "options": options, "questions": questions, "text": text,
    });
    if spec["ask"] == true && kind == "question" {
        out["ask"] = json!(true);
    }
    // A first-run trust prompt (terminal/menu.rs Trust): which kind, and the CLI that asks.
    if let Some(trust) = spec["trust"].as_str().filter(|t| kind == "choice" && matches!(*t, "folder" | "hooks")) {
        out["trust"] = json!(trust);
        if let Some(cli) = spec["cli"].as_str().filter(|c| matches!(*c, "Claude" | "Codex" | "Grok" | "Agy" | "OpenCode" | "Pi")) {
            out["cli"] = json!(cli);
        }
    }
    // Suggested cards (card_proposals.rs): a list that no longer checks out is dropped, and the
    // request stays a plain one that can only be turned down.
    if kind == "choice" && spec["cards"].is_array() {
        if let Ok(cards) = crate::card_proposals::checked_cards(&spec["cards"]) {
            out["cards"] = cards;
        }
    }
    // A computer an agent asks for (store/colab_ask.rs): what the card shows about it.
    let asked = &spec["computer"];
    if kind == "choice" && matches!(asked["machine"].as_str(), Some("cpu" | "t4" | "l4" | "a100")) {
        out["computer"] = json!({"machine": asked["machine"], "minutes": asked["minutes"].as_i64().unwrap_or(60),
            "most": asked["most"].as_f64().unwrap_or(0.0), "units": asked["units"].as_f64().unwrap_or(0.0),
            "instead": asked["instead"].as_str().map(|n| one_line(n, 60))});
    }
    // A command the owner is asked to run (crate::run_request).
    if kind == "run" {
        out["run"] = crate::run_request::checked(&spec["run"]).ok_or("This command request is not readable.")?;
    }
    if kind == "setup" {
        if spec.get("proposal").is_some() {
            out["proposal"] = spec["proposal"].clone();
        }
        if spec.get("before").is_some() {
            out["before"] = spec["before"].clone();
        }
        if spec.get("steps").is_some() {
            out["steps"] = spec["steps"].clone();
        }
        if let Some(id) = spec["spaceId"].as_str().filter(|s| !s.is_empty()) {
            out["spaceId"] = json!(id);
        }
        if options.is_empty() {
            out["options"] = json!([
                {"id": "apply", "label": "Apply for everyone"},
                {"id": "reject", "label": "Reject"}
            ]);
        }
    }
    Ok(out)
}

/// Bounds for `century-board ask` (like Claude Code's AskUserQuestion).
pub const ASK_QUESTIONS_MAX: usize = 4;
pub const ASK_OPTIONS_MIN: usize = 2;
pub const ASK_OPTIONS_MAX: usize = 6;
pub const ASK_HEADER_MAX: usize = 30;
/// The fenced block an answer to `century-board ask` carries in the agent's inbox.
pub const ASK_ANSWER_FENCE: &str = "century-answers";

/// A `century-board ask` input checked strictly (errors name what to fix) into a request spec.
///
/// Input: `{title?, detail?, questions: [{question, header, options: [label | {label,
/// description?}], multiSelect? | multi?, recommended?: label | 1-based number, other?: bool}]}`,
/// or one question object, or an array of questions.
pub fn ask_spec(input: &Value) -> Result<Value, String> {
    let questions: Vec<Value> = match input {
        Value::Array(list) => list.clone(),
        Value::Object(o) if o.contains_key("questions") => {
            input["questions"].as_array().cloned().ok_or("\"questions\" must be a list.")?
        }
        Value::Object(o) if o.contains_key("question") => vec![input.clone()],
        _ => return Err("Give the questions as JSON: {\"questions\": [{\"question\", \"header\", \"options\"}]}.".into()),
    };
    if questions.is_empty() || questions.len() > ASK_QUESTIONS_MAX {
        return Err(format!("Ask 1 to {ASK_QUESTIONS_MAX} questions (got {}).", questions.len()));
    }
    let mut out = Vec::new();
    for (i, q) in questions.iter().enumerate() {
        let n = i + 1;
        let text = one_line(q["question"].as_str().unwrap_or(""), QUESTION_MAX);
        if text.is_empty() {
            return Err(format!("Question {n} needs its \"question\" text."));
        }
        if out.iter().any(|o: &Value| o["question"] == text.as_str()) {
            return Err(format!("Question {n} repeats an earlier question."));
        }
        let header = one_line(q["header"].as_str().unwrap_or(""), 200);
        if header.is_empty() {
            return Err(format!("Question {n} needs a short \"header\" (for example \"Language\")."));
        }
        if header.chars().count() > ASK_HEADER_MAX {
            return Err(format!("Question {n}: keep the header to {ASK_HEADER_MAX} characters."));
        }
        let raw = q["options"].as_array().ok_or(format!("Question {n} needs \"options\"."))?;
        if raw.len() < ASK_OPTIONS_MIN || raw.len() > ASK_OPTIONS_MAX {
            return Err(format!("Question {n} needs {ASK_OPTIONS_MIN} to {ASK_OPTIONS_MAX} options (got {}).", raw.len()));
        }
        let mut options: Vec<Value> = Vec::new();
        for o in raw {
            let (label, description) = match o {
                Value::String(s) => (s.as_str(), ""),
                _ => (o["label"].as_str().unwrap_or(""), o["description"].as_str().unwrap_or("")),
            };
            let label = one_line(label, LABEL_MAX);
            if label.is_empty() {
                return Err(format!("Question {n}: every option needs a label."));
            }
            if options.iter().any(|o| o["label"] == label.as_str()) {
                return Err(format!("Question {n}: option \"{label}\" is listed twice."));
            }
            options.push(json!({"label": label, "description": one_line(description, LABEL_MAX)}));
        }
        let multi = q["multiSelect"] == true || q["multi"] == true;
        let mut row = json!({"question": text, "header": header, "multiSelect": multi, "options": options});
        match &q["recommended"] {
            Value::Null => {}
            Value::Number(k) => {
                let k = k.as_u64().filter(|k| *k >= 1 && (*k as usize) <= raw.len())
                    .ok_or(format!("Question {n}: \"recommended\" is an option number from 1 to {}.", raw.len()))?;
                row["recommended"] = row["options"][k as usize - 1]["label"].clone();
            }
            Value::String(s) => {
                let s = one_line(s, LABEL_MAX);
                let found = row["options"].as_array().unwrap().iter().find(|o| o["label"] == s.as_str()
                    || o["label"].as_str().is_some_and(|l| l.eq_ignore_ascii_case(&s)))
                    .map(|o| o["label"].clone());
                match (found, s.parse::<usize>()) {
                    (Some(label), _) => row["recommended"] = label,
                    (None, Ok(k)) if k >= 1 && k <= raw.len() => row["recommended"] = row["options"][k - 1]["label"].clone(),
                    _ => return Err(format!("Question {n}: \"recommended\" must be one of its options.")),
                }
            }
            _ => return Err(format!("Question {n}: \"recommended\" must be one of its options.")),
        }
        if q["other"] == false {
            row["other"] = json!(false);
        }
        out.push(row);
    }
    let title = match input["title"].as_str().map(|t| one_line(t, TITLE_MAX)).filter(|t| !t.is_empty()) {
        Some(t) => t,
        None if out.len() == 1 => out[0]["question"].as_str().unwrap_or("").to_owned(),
        None => out.iter().filter_map(|q| q["header"].as_str()).collect::<Vec<_>>().join(" · "),
    };
    let any_other = out.iter().any(|q| q["other"] != false);
    checked_spec(&json!({"kind": "question", "ask": true, "title": title,
        "detail": input["detail"].as_str().unwrap_or(""), "questions": out, "options": [], "text": any_other}))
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
        let (mut selected, mut others) = (Map::new(), Map::new());
        for q in spec["questions"].as_array().into_iter().flatten() {
            let key = q["question"].as_str().unwrap_or("");
            let labels: Vec<&str> = q["options"].as_array().into_iter().flatten().filter_map(|o| o["label"].as_str()).collect();
            // Picked options and a free-text "Other", when the form sent them apart.
            let picks: Vec<String> = answer["selected"][key].as_array().into_iter().flatten()
                .filter_map(|v| v.as_str().map(str::to_owned)).collect();
            if picks.iter().any(|p| !labels.contains(&p.as_str())) {
                return Err(format!("Choose from the options: {key}"));
            }
            if picks.len() > 1 && q["multiSelect"] != true {
                return Err(format!("Choose one answer: {key}"));
            }
            let other = clip(answer["other"][key].as_str().unwrap_or("").trim(), TEXT_MAX);
            let mut given = answer["answers"][key].as_str().map(|s| clip(s.trim(), TEXT_MAX)).unwrap_or_default();
            if given.is_empty() {
                let mut parts = picks.clone();
                if !other.is_empty() {
                    parts.push(other.clone());
                }
                given = parts.join(", ");
            }
            if given.is_empty() {
                return Err(format!("Answer: {key}"));
            }
            // An answer that is not one of the options (or a list of them) is an "Other" answer.
            let is_options = picks.is_empty() && other.is_empty()
                && (labels.contains(&given.as_str()) || (q["multiSelect"] == true && given.split(", ").all(|p| labels.contains(&p))));
            let free = if !other.is_empty() { other.clone() } else if picks.is_empty() && !is_options { given.clone() } else { String::new() };
            if q["other"] == false && !free.is_empty() {
                return Err(format!("Choose from the options: {key}"));
            }
            if !picks.is_empty() {
                selected.insert(key.to_owned(), json!(picks));
            }
            if !other.is_empty() {
                others.insert(key.to_owned(), json!(other));
            }
            answers.insert(key.to_owned(), json!(given));
        }
        out["answers"] = Value::Object(answers);
        if !selected.is_empty() {
            out["selected"] = Value::Object(selected);
        }
        if !others.is_empty() {
            out["other"] = Value::Object(others);
        }
        return Ok(out);
    }
    if spec["kind"] == "run" {
        return crate::run_request::checked_answer(answer, &text);
    }
    if spec["kind"] == "setup" {
        let choice = answer["choice"].as_str().unwrap_or("");
        if !matches!(choice, "apply" | "reject") {
            return Err("Choose Apply for everyone or Reject.".into());
        }
        let mut out = json!({"choice": choice});
        if let Some(status) = answer["setupStatus"].as_str() {
            out["setupStatus"] = json!(status);
        }
        if answer.get("report").is_some() {
            out["report"] = answer["report"].clone();
        }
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
    if spec["kind"] == "run" {
        return crate::run_request::answer_label(answer);
    }
    if spec["kind"] == "setup" {
        let status = answer["setupStatus"].as_str().unwrap_or_else(|| match answer["choice"].as_str() {
            Some("reject") => "rejected",
            _ => "applied",
        });
        return match status {
            "rejected" => "Rejected".into(),
            "failed" => {
                let step = answer["report"]["failed"]["label"].as_str().unwrap_or("");
                let err = answer["report"]["failed"]["error"].as_str().unwrap_or("");
                match (step.is_empty(), err.is_empty()) {
                    (false, false) => one_line(&format!("Apply failed: {step} — {err}"), LABEL_MAX),
                    (false, true) => one_line(&format!("Apply failed: {step}"), LABEL_MAX),
                    (true, false) => one_line(&format!("Apply failed: {err}"), LABEL_MAX),
                    (true, true) => "Apply failed".into(),
                }
            }
            _ => "Applied for everyone".into(),
        };
    }
    if spec["ask"] == true && answer["answers"].is_object() {
        // "Language: Both · Content: Full guide": each header with its answer.
        let parts: Vec<String> = ask_result(spec, answer).iter()
            .map(|r| format!("{}: {}", r["header"].as_str().unwrap_or(""), r["answer"].as_str().unwrap_or("")))
            .collect();
        return one_line(&parts.join(" · "), LABEL_MAX);
    }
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

/// A checked answer to a question request, per question in order, for the agent that asked:
/// `[{header, question, answer, selected: [labels], other}]` (`other` is the free text, or "").
pub fn ask_result(spec: &Value, answer: &Value) -> Vec<Value> {
    spec["questions"].as_array().into_iter().flatten().map(|q| {
        let key = q["question"].as_str().unwrap_or("");
        let given = answer["answers"][key].as_str().unwrap_or("").to_owned();
        let labels: Vec<&str> = q["options"].as_array().into_iter().flatten().filter_map(|o| o["label"].as_str()).collect();
        let (selected, other): (Vec<String>, String) = match answer["selected"][key].as_array() {
            Some(picks) => (picks.iter().filter_map(|p| p.as_str().map(str::to_owned)).collect(),
                answer["other"][key].as_str().unwrap_or("").to_owned()),
            None if answer["other"][key].is_string() => (vec![], answer["other"][key].as_str().unwrap_or("").to_owned()),
            None if labels.contains(&given.as_str()) => (vec![given.clone()], String::new()),
            None if q["multiSelect"] == true && !given.is_empty() && given.split(", ").all(|p| labels.contains(&p)) => {
                (given.split(", ").map(str::to_owned).collect(), String::new())
            }
            None => (vec![], given.clone()),
        };
        json!({"header": q["header"], "question": key, "answer": given, "selected": selected, "other": other})
    }).collect()
}

/// What `century-board ask` prints and what the agent's inbox reply carries once answered.
pub fn ask_answer(id: &str, spec: &Value, answer: &Value, by: &str, device: &str) -> Value {
    json!({"id": id, "status": "answered", "answers": ask_result(spec, answer), "by": by, "device": device})
}

/// The reply in the agent's inbox when it did not wait for the answer: the answers in words,
/// then the same JSON `century-board ask --wait` prints, in a fenced block.
pub fn ask_reply_body(id: &str, spec: &Value, answer: &Value, by: &str, device: &str) -> String {
    let mut text = String::from("Answer to your question:");
    for r in ask_result(spec, answer) {
        text.push_str(&format!("\n- {}: {}", r["header"].as_str().unwrap_or(""), r["answer"].as_str().unwrap_or("")));
    }
    format!("{text}\n```{ASK_ANSWER_FENCE}\n{}\n```", ask_answer(id, spec, answer, by, device))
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
    let mut text = match spec["cards"].as_array() {
        Some(cards) => format!("{agent} suggests {} for the board. Nothing is added until you choose.", crate::card_proposals::count_cards(cards.len())),
        None if spec["run"].is_object() => format!("{agent} asks you to run a command: {}", spec["title"].as_str().unwrap_or("")),
        None if spec["computer"].is_object() => format!("{agent} wants a computer: {}", spec["title"].as_str().unwrap_or("")),
        None => format!("{agent} needs your answer: {}", spec["title"].as_str().unwrap_or("")),
    };
    if let Some(detail) = spec["detail"].as_str().filter(|d| !d.is_empty()) {
        text.push('\n');
        text.push_str(&clip(detail, if spec["cards"].is_array() { DETAIL_MAX } else { 400 }));
    }
    let labels: Vec<String> = spec["options"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|o| o["label"].as_str().map(str::to_owned))
        .collect();
    if !labels.is_empty() && !spec["cards"].is_array() {
        text.push_str(&format!("\nOptions: {}", labels.join(" / ")));
    }
    if let Some(command) = spec["run"]["command"].as_str() {
        text.push_str(&format!("\nCommand: {command}"));
    }
    if spec["kind"] == "setup" {
        text.push_str("\nApply for everyone / Reject");
    }
    if spec["ask"] == true {
        // Readable without the card (an older device, the CLI's thread).
        for q in spec["questions"].as_array().into_iter().flatten() {
            let options: Vec<&str> = q["options"].as_array().into_iter().flatten().filter_map(|o| o["label"].as_str()).collect();
            text.push_str(&format!("\n{}: {}", q["header"].as_str().unwrap_or(""), options.join(" / ")));
        }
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
        "replied" => "Answered in the conversation".to_owned(),
        _ => "The agent stopped before an answer".to_owned(),
    };
    let tagged = json!({"v": 1, "id": id, "status": status, "label": one_line(label, LABEL_MAX),
        "by": one_line(by, 120), "device": one_line(device, 80), "at": at});
    format!("{line}\n{STATUS_TAG}{tagged}")
}

/// The outcome of suggested cards: `added` lists every card added so far, so each device shows
/// the same list (crate::card_proposals).
pub(crate) fn cards_status_body(id: &str, label: &str, by: &str, device: &str, at: i64, added: &[Value]) -> String {
    let tagged = json!({"v": 1, "id": id, "status": "answered", "label": one_line(label, LABEL_MAX),
        "by": one_line(by, 120), "device": one_line(device, 80), "at": at, "added": added});
    format!("{label} · by {by} on {device}\n{STATUS_TAG}{tagged}")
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
    fn a_trust_prompt_keeps_its_kind_cli_and_trusting_option_only_when_valid() {
        let spec = checked_spec(&json!({"kind": "choice", "title": "Codex asks to trust this folder", "trust": "folder", "cli": "Codex",
            "options": [{"id": "0", "label": "Yes, continue", "trust": true}, {"id": "1", "label": "No, quit"}]})).unwrap();
        assert_eq!((spec["trust"].as_str(), spec["cli"].as_str()), (Some("folder"), Some("Codex")));
        assert_eq!(spec["options"][0]["trust"], true);
        assert!(spec["options"][1].get("trust").is_none());
        let odd = checked_spec(&json!({"kind": "permission", "title": "x", "trust": "everything", "cli": "<b>",
            "options": [{"id": "allow", "label": "Allow", "trust": true}]})).unwrap();
        assert!(odd.get("trust").is_none() && odd.get("cli").is_none() && odd["options"][0].get("trust").is_none());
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

    /// KJ's real ask (Loki, on call): three choices, each with a pick.
    fn kj_ask() -> Value {
        json!({"questions": [
            {"question": "Which language should the guide be in?", "header": "Language", "options": ["English", "Thai", "Both"], "recommended": 3},
            {"question": "What should it cover?", "header": "Content", "multiSelect": true,
             "options": [{"label": "Setup", "description": "install and sign in"}, {"label": "Daily use"}, {"label": "Troubleshooting"}], "recommended": "Troubleshooting"},
            {"question": "Where should I save it?", "header": "Where to save", "options": ["docs/guide.md", "Desktop"], "recommended": "docs/guide.md", "other": false}
        ]})
    }

    #[test]
    fn ask_input_is_checked_strictly_into_a_question_spec() {
        let spec = ask_spec(&kj_ask()).unwrap();
        assert_eq!(spec["kind"], "question");
        assert_eq!(spec["ask"], true);
        assert_eq!(spec["title"], "Language · Content · Where to save");
        assert_eq!(spec["questions"][0]["recommended"], "Both");
        assert_eq!(spec["questions"][1]["recommended"], "Troubleshooting");
        assert_eq!(spec["questions"][1]["multiSelect"], true);
        assert_eq!(spec["questions"][1]["options"][0]["description"], "install and sign in");
        assert_eq!(spec["questions"][2]["other"], false);
        assert!(spec["questions"][0].get("other").is_none(), "Other is allowed by default");
        // One question: its text is the title; the bare object form works too.
        let one = ask_spec(&json!({"question": "Ship today?", "header": "Ship", "options": ["Yes", "No"]})).unwrap();
        assert_eq!(one["title"], "Ship today?");
        // What is refused, with a reason the agent can act on.
        let q = |opts: Value| json!({"questions": [{"question": "Q?", "header": "H", "options": opts}]});
        assert!(ask_spec(&q(json!(["Only one"]))).unwrap_err().contains("2 to 6 options"));
        assert!(ask_spec(&q(json!(["1", "2", "3", "4", "5", "6", "7"]))).unwrap_err().contains("2 to 6 options"));
        assert!(ask_spec(&q(json!(["Same", "Same"]))).unwrap_err().contains("listed twice"));
        assert!(ask_spec(&q(json!(["A", ""]))).unwrap_err().contains("needs a label"));
        let five = json!({"questions": (0..5).map(|i| json!({"question": format!("Q{i}?"), "header": "H", "options": ["a", "b"]})).collect::<Vec<_>>()});
        assert!(ask_spec(&five).unwrap_err().contains("1 to 4 questions"));
        assert!(ask_spec(&json!({"questions": []})).unwrap_err().contains("1 to 4 questions"));
        assert!(ask_spec(&json!({"questions": [{"question": "Q?", "options": ["a", "b"]}]})).unwrap_err().contains("header"));
        assert!(ask_spec(&json!({"questions": [{"question": "Q?", "header": "A header that is far too long to fit", "options": ["a", "b"]}]})).unwrap_err().contains("30 characters"));
        assert!(ask_spec(&json!({"questions": [{"question": "Q?", "header": "H", "options": ["a", "b"], "recommended": 3}]})).is_err());
        assert!(ask_spec(&json!({"questions": [{"question": "Q?", "header": "H", "options": ["a", "b"], "recommended": "c"}]})).is_err());
        assert!(ask_spec(&json!({"questions": [{"question": "Q?", "header": "H", "options": ["a", "b"]}, {"question": "Q?", "header": "H", "options": ["a", "b"]}]})).unwrap_err().contains("repeats"));
        assert!(ask_spec(&json!("just text")).is_err());
        // A spec from another device keeps recommended / other only when they make sense.
        let forged = checked_spec(&json!({"kind": "question", "title": "x", "ask": true, "questions": [
            {"question": "Q?", "options": [{"label": "a"}, {"label": "b"}], "recommended": "zzz", "other": "no"}]})).unwrap();
        assert!(forged["questions"][0].get("recommended").is_none());
        assert!(forged["questions"][0].get("other").is_none());
    }

    #[test]
    fn ask_answers_are_checked_and_read_back_per_question() {
        let spec = ask_spec(&kj_ask()).unwrap();
        let [a, b, c] = ["Which language should the guide be in?", "What should it cover?", "Where should I save it?"];
        // From the card: picks and Other apart.
        let answer = checked_answer(&spec, &json!({
            "selected": {a: ["Thai"], b: ["Setup", "Troubleshooting"], c: ["Desktop"]},
            "other": {b: "FAQ"}})).unwrap();
        assert_eq!(answer["answers"][a], "Thai");
        assert_eq!(answer["answers"][b], "Setup, Troubleshooting, FAQ");
        assert_eq!(answer_label(&spec, &answer), "Language: Thai · Content: Setup, Troubleshooting, FAQ · Where to save: Desktop");
        let out = ask_answer("p-1", &spec, &answer, "You", "Mac");
        assert_eq!(out["status"], "answered");
        assert_eq!(out["answers"][1], json!({"header": "Content", "question": b, "answer": "Setup, Troubleshooting, FAQ",
            "selected": ["Setup", "Troubleshooting"], "other": "FAQ"}));
        assert_eq!(out["answers"][2]["selected"], json!(["Desktop"]));
        // Only strings (an older card or another device): read back the same way.
        let plain = checked_answer(&spec, &json!({"answers": {a: "Both", b: "Setup, Daily use", c: "Desktop"}})).unwrap();
        let rows = ask_result(&spec, &plain);
        assert_eq!(rows[0]["selected"], json!(["Both"]));
        assert_eq!(rows[1]["selected"], json!(["Setup", "Daily use"]));
        let free = checked_answer(&spec, &json!({"answers": {a: "French", b: "Setup", c: "Desktop"}})).unwrap();
        assert_eq!(ask_result(&spec, &free)[0], json!({"header": "Language", "question": a, "answer": "French", "selected": [], "other": "French"}));
        // Refused: a missing answer, two picks on a single choice, a pick that is not an option,
        // free text where Other is off.
        assert!(checked_answer(&spec, &json!({"selected": {a: ["Thai"], b: ["Setup"]}})).is_err());
        assert!(checked_answer(&spec, &json!({"selected": {a: ["Thai", "Both"], b: ["Setup"], c: ["Desktop"]}})).is_err());
        assert!(checked_answer(&spec, &json!({"selected": {a: ["Klingon"], b: ["Setup"], c: ["Desktop"]}})).is_err());
        assert!(checked_answer(&spec, &json!({"selected": {a: ["Thai"], b: ["Setup"]}, "other": {c: "Dropbox"}})).is_err());
        assert!(checked_answer(&spec, &json!({"answers": {a: "Thai", b: "Setup", c: "Dropbox"}})).is_err());
        // The inbox reply: words, then the JSON in a fenced block.
        let body = ask_reply_body("p-1", &spec, &answer, "You", "Mac");
        assert!(body.starts_with("Answer to your question:\n- Language: Thai\n- Content: Setup, Troubleshooting, FAQ\n- Where to save: Desktop\n```century-answers\n"), "{body}");
        let block = body.split("```century-answers\n").nth(1).unwrap().trim_end_matches("\n```");
        assert_eq!(serde_json::from_str::<Value>(block).unwrap(), out);
        assert!(marker(&body).is_none(), "the reply is a normal post, not a request marker");
    }

    #[test]
    fn an_ask_card_post_lists_its_questions_in_words() {
        let spec = ask_spec(&kj_ask()).unwrap();
        let body = request_body("Loki", "p-1", &spec);
        assert!(body.starts_with("Loki needs your answer: Language · Content · Where to save\nLanguage: English / Thai / Both\nContent: Setup / Daily use / Troubleshooting\n"), "{body}");
        let (_, tagged) = marker(&body).unwrap();
        assert_eq!(tagged["ask"], true);
        assert_eq!(checked_spec(&tagged).unwrap()["questions"][0]["recommended"], "Both");
    }

    #[test]
    fn redaction_hides_common_credentials() {
        let out = redact("curl -H 'Authorization: Bearer abcdef123456' --password=hunter22 sk-ant-api03-ABCDEFGHIJKLMNOP AKIAABCDEFGHIJKLMNOP");
        assert!(!out.contains("abcdef123456") && !out.contains("hunter22") && !out.contains("ABCDEFGHIJKLMNOP"), "{out}");
        assert_eq!(redact("npm test"), "npm test");
    }

    #[test]
    fn a_long_question_is_kept_and_its_answer_accepted() {
        let ask = |text: &str| ask_spec(&json!({"question": text, "header": "Start", "options": ["Sun", "Desk"]})).unwrap();
        // Longer than a title, inside the question limit: nothing is lost.
        let text = "ก".repeat(700);
        let spec = ask(&text);
        assert_eq!(spec["questions"][0]["question"], text.as_str());
        assert_eq!(spec["title"].as_str().unwrap().chars().count(), TITLE_MAX + 1);
        // Over the limit: clipped once, and checking the spec again (another device) keeps the key.
        let spec = ask(&"ก".repeat(QUESTION_MAX + 50));
        let key = spec["questions"][0]["question"].as_str().unwrap().to_owned();
        assert_eq!(key.chars().count(), QUESTION_MAX + 1);
        assert_eq!(checked_spec(&spec).unwrap()["questions"], spec["questions"]);
        let mut other = Map::new();
        other.insert(key.clone(), json!("my own"));
        assert_eq!(checked_answer(&spec, &json!({"other": other})).unwrap()["answers"][&key], "my own");
    }
}
