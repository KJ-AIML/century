//! Context care for long-running agents (KJ's real use, 2026-12-13): an agent stays On call for
//! hours, every `century-board wait` return adds to its context, and a CLI whose context fills
//! up stops. This module holds the pure parts, shared by the desktop (controller/context_care.rs,
//! store/context_care.rs) and the `century-board` CLI:
//!
//! - the meter: Claude Code's statusLine JSON (`context_window.used_percentage`), Codex token
//!   counts (`last.totalTokens` / `modelContextWindow`), and a best-effort read of other CLIs'
//!   footers ("37% context left", "context 62%");
//!   Display only: Claude Code and Codex compact themselves; Century never drives a compaction.
//! - "stopped because the context is full" from a CLI's last lines: the safety net when a CLI
//!   could not compact; the owner restarts it with a summary (`handoff_summary`);
//! - leaner on-call: long bodies shortened with a `century-board read ID` pointer, repeated
//!   Century notes folded into one.
use regex::Regex;
use serde_json::{json, Value};
use std::sync::OnceLock;

/// The meter turns to its warning color from here.
pub const WARN_AT: f64 = 80.0;

/// Put before the kickoff of a session the owner restarted with a summary (fixed text: the
/// summary itself stays on the board, read with `century-board handoff`).
pub const HANDOFF_POINTER: &str = "Century restarted you in a fresh session because your context was full: you are the same agent with the same name, cards and channels. First run century-board handoff to read the summary of your previous session, then continue.";

/// Put before the kickoff when Century was closed and opened again and the CLI continues its own
/// conversation (store/conversations.rs).
pub const CONTINUED_POINTER: &str = "Century was closed and opened again, and this is your own earlier conversation, continued. Commands, waits and subagents that were running have stopped. First check what you had promised or left unfinished, look at its real state now because it may have changed, and finish it. A row marked handled was read, which does not mean its work is done.";

/// Back on an agy CLI account it used before (store/conversations.rs): that conversation goes on.
pub const RETURNED_POINTER: &str = "The owner put you back on an account you used before, and this is your own earlier conversation there, continued. You may have worked on another account since: your cards, channels and inbox say what happened. Check what you had promised or left unfinished, look at its real state now, and finish it. A row marked handled was read, which does not mean its work is done.";

/// The same, when the earlier conversation could not be continued: the summary stands in for it.
pub const REOPENED_POINTER: &str = "Century was closed and opened again, and your earlier conversation could not be continued: you are the same agent with the same name, cards and channels. First run century-board handoff to read the summary of what came before, check what you had promised or left unfinished, and finish it. A row marked handled was read, which does not mean its work is done.";

/// One context reading.
#[derive(Clone, Debug, PartialEq)]
pub struct Meter {
    /// Percent of the context window in use (0-100).
    pub pct: f64,
    pub used: Option<i64>,
    pub window: Option<i64>,
}

fn clamp_pct(n: f64) -> Option<f64> {
    n.is_finite().then(|| (n * 10.0).round() / 10.0).map(|n| n.clamp(0.0, 100.0))
}

/// Claude Code's statusLine payload (2.1.x): `context_window.used_percentage` (or
/// `remaining_percentage`, or tokens over `context_window_size`). None before the first message.
pub fn from_statusline(v: &Value) -> Option<Meter> {
    let cw = &v["context_window"];
    if !cw.is_object() {
        return None;
    }
    let window = cw["context_window_size"].as_i64().filter(|n| *n > 0);
    let usage = &cw["current_usage"];
    let from_usage = usage.is_object().then(|| {
        ["input_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"]
            .iter()
            .filter_map(|k| usage[*k].as_i64())
            .sum::<i64>()
    });
    let used = cw["total_input_tokens"].as_i64().filter(|n| *n > 0).or(from_usage.filter(|n| *n > 0));
    let pct = cw["used_percentage"]
        .as_f64()
        .or_else(|| cw["remaining_percentage"].as_f64().map(|r| 100.0 - r))
        .or_else(|| Some(used? as f64 * 100.0 / window? as f64))?;
    Some(Meter { pct: clamp_pct(pct)?, used, window })
}

/// Tokens in the context over the window (managed Codex).
pub fn from_tokens(used: Option<i64>, window: Option<i64>) -> Option<Meter> {
    let (u, w) = (used.filter(|n| *n >= 0)?, window.filter(|n| *n > 0)?);
    Some(Meter { pct: clamp_pct(u as f64 * 100.0 / w as f64)?, used: Some(u), window: Some(w) })
}

fn screen_patterns() -> &'static [(Regex, bool)] {
    static P: OnceLock<Vec<(Regex, bool)>> = OnceLock::new();
    P.get_or_init(|| {
        vec![
            // Codex TUI footer: "37% context left". (true: the number is what is left.)
            (Regex::new(r"(?i)(\d{1,3}(?:\.\d+)?)\s*%\s*context left").unwrap(), true),
            (Regex::new(r"(?i)context left[:\s]+(\d{1,3}(?:\.\d+)?)\s*%").unwrap(), true),
            // "context 62%", "Context: 62%", "ctx 62%", "62% context used".
            (Regex::new(r"(?i)\b(?:context|ctx)\s*(?:used)?[:\s]\s*(\d{1,3}(?:\.\d+)?)\s*%").unwrap(), false),
            (Regex::new(r"(?i)(\d{1,3}(?:\.\d+)?)\s*%\s*(?:of\s+)?context(?:\s+used)?\b").unwrap(), false),
        ]
    })
}

/// Best effort for CLIs without a usage channel: a context figure in the last screen lines.
pub fn from_screen(lines: &[String]) -> Option<f64> {
    let tail: Vec<&String> = lines.iter().rev().filter(|l| !l.trim().is_empty()).take(6).collect();
    for line in tail {
        for (re, left) in screen_patterns() {
            if let Some(n) = re.captures(line).and_then(|c| c[1].parse::<f64>().ok()) {
                if n <= 100.0 {
                    return clamp_pct(if *left { 100.0 - n } else { n });
                }
            }
        }
    }
    None
}

/// "Stopped because the context is full": a short reason when a CLI's last lines say so.
pub fn context_full(text: &str) -> Option<&'static str> {
    let lower = text.to_ascii_lowercase();
    const SIGNS: [(&str, &str); 11] = [
        ("prompt is too long", "Prompt is too long"),
        ("conversation too long", "Conversation too long"),
        ("context_length_exceeded", "Context length exceeded"),
        ("contextwindowexceeded", "Context window exceeded"),
        ("maximum context length", "Maximum context length reached"),
        ("context window exceeded", "Context window exceeded"),
        ("exceeds the context window", "Context window exceeded"),
        ("exceeded the context window", "Context window exceeded"),
        ("ran out of room in the model's context window", "Context window exceeded"),
        ("context limit", "Context limit reached"),
        ("input is too long", "Input is too long"),
    ];
    SIGNS.iter().find(|(sign, _)| lower.contains(sign)).map(|(_, why)| *why)
}

/// "Stopped because the plan's limit is used up": the CLI's own line (it often says when it resets).
/// Only a line that starts with a whole phrase a CLI prints: an agent talking about limits, a diff or
/// test output does not match. `text` runs from the oldest line to the newest.
pub fn limit_reached(text: &str) -> Option<String> {
    static P: OnceLock<Regex> = OnceLock::new();
    let re = P.get_or_init(|| {
        Regex::new(
            r"(?ix)^[\s\u{2500}-\u{27bf}\u{23bf}\u{26a0}\u{fe0f}\u{2022}\u{b7}*|>!]*(?:(?:api\ )?error:?\s*)?(?:
                you(?:'|\u{2019})ve\ (?:hit|reached)\ your\ (?:(?:claude|opus|sonnet|fable|haiku|chatgpt|codex|usage|weekly|daily|session|5-hour|monthly|plan)\ ){0,3}limit\b
                |(?:(?:claude|opus|sonnet|fable|haiku)\ )?(?:ai\ )?(?:5-hour|weekly|daily|session|monthly|usage)\ limit\ reached\b
                |you(?:'|\u{2019})re\ out\ of\ (?:extra\ )?usage\b
                |you(?:'|\u{2019})ve\ run\ out\ of\ (?:credits|usage)\b
                |you\ exceeded\ your\ current\ quota\b
                |you\ have\ exhausted\ your\ (?:capacity|(?:daily\ )?quota)\b
                |(?:\d{3}\s+)?\S{0,20}\binsufficient_quota\b.*\berror)
              |^\W*(?:api\ )?error\b.{0,60}\binsufficient_quota\b",
        )
        .unwrap()
    });
    text.lines()
        .rev()
        .find(|line| re.is_match(line))
        .map(|line| line.trim_matches(|c: char| !c.is_alphanumeric() && !matches!(c, '.' | ')')).chars().take(160).collect())
}

/// The limit of one model ("your Opus limit"): the account still has quota for the others.
pub fn one_model(why: &str) -> bool {
    static P: OnceLock<Regex> = OnceLock::new();
    P.get_or_init(|| Regex::new(r"(?i)\b(?:opus|sonnet|fable|haiku)\b").unwrap()).is_match(why)
}

/// When a limit line says the plan resets, in ms: "resets Jan 4 at 9pm (Asia/Bangkok)", "resets 2pm",
/// "try again at 3:05 PM", "try again in 2 days 3 hours". The CLIs write this computer's own time, which
/// is `offset` ms ahead of UTC. A time without a date is the next one; a date can be over.
pub fn reset_at(why: &str, now: i64, offset: i64) -> Option<i64> {
    static P: OnceLock<(Regex, Regex, Regex)> = OnceLock::new();
    let (at, within, part) = P.get_or_init(|| {
        (
            Regex::new(r"(?i)\b(?:resets?|try again)\s+(?:at\s+|on\s+)?(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:(\d{4}),?\s+)?(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)?\b").unwrap(),
            Regex::new(r"(?i)\b(?:resets?|try again)\s+in\s+((?:\d+\s*[a-z]+[\s,]*(?:and\s+)?)+)").unwrap(),
            Regex::new(r"(?i)(\d+)\s*(d|h|m)[a-z]*").unwrap(),
        )
    });
    if let Some(found) = within.captures(why) {
        let ms: i64 = part.captures_iter(&found[1]).filter_map(|p| Some(p[1].parse::<i64>().ok()?.checked_mul(match &p[2].to_lowercase()[..] { "d" => 86_400_000, "h" => 3_600_000, _ => 60_000 })?)).sum();
        return (ms > 0).then_some(now + ms);
    }
    let found = at.captures(why)?;
    let number = |i: usize| found.get(i).and_then(|m| m.as_str().parse::<u32>().ok());
    let (mut hour, minute) = (number(4)?, number(5).unwrap_or(0));
    match found.get(6).map(|m| m.as_str().to_lowercase()) {
        Some(_) if !(1..=12).contains(&hour) => return None,
        Some(half) => hour = hour % 12 + if half == "pm" { 12 } else { 0 },
        // "resets 5" alone is not a time of day.
        None if found.get(5).is_none() => return None,
        None => {}
    }
    use chrono::Datelike;
    let today = chrono::DateTime::from_timestamp_millis(now + offset)?.date_naive();
    let time = |day: chrono::NaiveDate| Some(day.and_hms_opt(hour, minute, 0)?.and_utc().timestamp_millis() - offset);
    let Some(month) = found.get(1) else {
        return time(today).filter(|at| *at > now).or_else(|| time(today.succ_opt()?));
    };
    let month = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].iter().position(|m| month.as_str().eq_ignore_ascii_case(m))? as u32 + 1;
    let day = |year| chrono::NaiveDate::from_ymd_opt(year, month, number(2)?);
    if let Some(year) = number(3) {
        return time(day(year as i32)?);
    }
    // In December "Jan 4" is next year's, and in January "Dec 30" last year's.
    let this = day(today.year())?;
    time(match (this - today).num_days() {
        far if far < -180 => day(today.year() + 1)?,
        far if far > 180 => day(today.year() - 1)?,
        _ => this,
    })
}

// ------------------------------------------------------------------ leaner on-call

/// Bodies longer than this arrive shortened from `century-board wait` / `inbox`.
pub const BODY_LIMIT: usize = 1200;
/// How much of a long body is kept.
const KEEP: usize = 900;

fn cut_at(text: &str, max: usize) -> usize {
    if text.len() <= max {
        return text.len();
    }
    let mut at = max;
    while !text.is_char_boundary(at) {
        at -= 1;
    }
    // End on a word when one is near.
    match text[..at].rfind(char::is_whitespace) {
        Some(space) if space + 80 >= at => space,
        _ => at,
    }
}

/// A long body: its start, the `century-board ...` command lines from the rest (a brief's
/// claim / move commands stay usable), and how to read all of it.
pub fn shorten_body(body: &str, id: &str, limit: usize) -> Option<String> {
    if body.chars().count() <= limit {
        return None;
    }
    let at = cut_at(body, KEEP.min(limit));
    let (head, rest) = body.split_at(at);
    let commands: Vec<&str> = rest
        .lines()
        .map(str::trim)
        .filter(|l| l.starts_with("century-board ") || l.contains(" century-board "))
        .take(6)
        .collect();
    let more = rest.chars().count();
    let mut out = format!("{}… ({more} more chars, run `century-board read {id}`)", head.trim_end());
    if !commands.is_empty() {
        out.push_str("\n");
        out.push_str(&commands.join("\n"));
    }
    Some(out)
}

/// Folds Century's repeated notes (same body) into the newest one with `repeated: N`, and
/// shortens long bodies. Rows keep their order and sequence numbers, so `--after` still works.
pub fn lean(rows: Vec<Value>, limit: usize) -> Vec<Value> {
    let mut seen: std::collections::HashMap<String, usize> = std::collections::HashMap::new();
    let mut out: Vec<Value> = Vec::with_capacity(rows.len());
    for row in rows {
        let system = row["author"] == "Century" && row["kind"] != "question";
        if system {
            let key = row["body"].as_str().unwrap_or("").to_owned();
            if let Some(&at) = seen.get(&key) {
                let count = out[at]["repeated"].as_i64().unwrap_or(1) + 1;
                let mut newer = row;
                newer["repeated"] = json!(count);
                out[at] = Value::Null;
                seen.insert(key, out.len());
                out.push(newer);
                continue;
            }
            seen.insert(key, out.len());
        }
        out.push(row);
    }
    out.retain(|r| !r.is_null());
    for row in &mut out {
        let id = row["id"].as_str().unwrap_or("").to_owned();
        if let Some(short) = row["body"].as_str().and_then(|b| shorten_body(b, &id, limit)) {
            row["body"] = json!(short);
            row["shortened"] = json!(true);
        }
    }
    out
}

// ------------------------------------------------------------------ handoff summary

/// The most a stored handoff may hold, in bytes.
pub const HANDOFF_LIMIT: usize = 16_000;

/// The newest `lines` that fit in `room` bytes, oldest first, and how many were left out.
fn newest_that_fit(lines: Vec<String>, room: usize) -> (Vec<String>, usize) {
    let (mut kept, mut used) = (Vec::new(), 0);
    let total = lines.len();
    for l in lines.into_iter().rev() {
        used += l.len() + 1;
        if used > room {
            break;
        }
        kept.push(l);
    }
    kept.reverse();
    let left = total - kept.len();
    (kept, left)
}

/// A summary Century writes itself (the agent could not). It always fits `HANDOFF_LIMIT`: Thai
/// takes three bytes a letter, so older lines give way first. `thread` rows are
/// the recent board messages around the agent, `inbox` what is addressed to it and not handled.
pub fn handoff_summary(name: &str, cards: &[Value], thread: &[Value], inbox: &[Value]) -> String {
    let line = |m: &Value| {
        let body: String = m["body"].as_str().unwrap_or("").split_whitespace().collect::<Vec<_>>().join(" ");
        let body = match body.char_indices().nth(240) {
            Some((at, _)) => format!("{}…", &body[..at]),
            None => body,
        };
        format!("- #{} {} ({}): {body}", m["seq"], m["author"].as_str().unwrap_or("?"), m["kind"].as_str().unwrap_or("note"))
    };
    let mut out = format!(
        "Handoff for {name}, written by Century from the board (your previous session is not continued).\n\n"
    );
    out.push_str("Your cards and channels:\n");
    if cards.is_empty() {
        out.push_str("- none joined\n");
    }
    for c in cards {
        let title: String = c["title"].as_str().unwrap_or("Untitled").chars().take(100).collect();
        out.push_str(&format!("- {title} (task {})\n", c["id"].as_str().unwrap_or("")));
    }
    out.push_str("\nAddressed to you and not handled yet:\n");
    if inbox.is_empty() {
        out.push_str("- nothing\n");
    }
    // Room for the closing lines too.
    let room = |used: usize| (HANDOFF_LIMIT - 600).saturating_sub(used);
    let (rows, left) = newest_that_fit(inbox.iter().map(line).collect(), room(out.len()) / 2);
    if left > 0 {
        out.push_str(&format!("- {left} older: run century-board inbox\n"));
    }
    for l in rows {
        out.push_str(&l);
        out.push('\n');
    }
    out.push_str("\nRecent conversation on your cards (oldest first):\n");
    if thread.is_empty() {
        out.push_str("- none\n");
    }
    for l in newest_that_fit(thread.iter().map(line).collect(), room(out.len())).0 {
        out.push_str(&l);
        out.push('\n');
    }
    out.push_str("\nRun century-board profile for the owner's standing instructions, century-board thread TASK_ID for more, and century-board inbox for what is new.");
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_used_up_plan_is_read_from_the_cli_s_own_line_only() {
        let hit = |t: &str| limit_reached(t);
        assert_eq!(hit("  ⎿  You've hit your limit · resets 2pm (Asia/Bangkok)\n> ").unwrap(), "You've hit your limit · resets 2pm (Asia/Bangkok)");
        assert!(hit("Claude usage limit reached. Your limit will reset at 2pm").is_some());
        assert!(hit("5-hour limit reached ∙ resets 2pm").is_some());
        assert!(hit("■ You\u{2019}ve hit your usage limit. Try again at 3:05 PM.").is_some());
        assert!(hit("Error: insufficient_quota").is_some());
        assert!(hit("You have exhausted your capacity on this model.").is_some());
        assert_eq!(hit("5-hour limit reached ∙ resets 2pm\n5-hour limit reached ∙ resets 7pm").unwrap(), "5-hour limit reached ∙ resets 7pm", "the newest line");
        for talk in ["I added a limit to the upload size.", "the weekly limit is shown in Settings", "Rate limit tests pass", "context limit reached",
            "You've hit your retry limit", "You've hit your rate limit for the test server", "+    \"insufficient_quota\" => Limit,", "insufficient_quota: the code for a used-up key",
            "+ // You've hit your limit", "test limits::usage limit reached ... ok", "    \"You've reached your weekly limit\"", "it exhausted your daily patience",
            "The user sees: You've hit your usage limit"] {
            assert_eq!(hit(talk), None, "{talk}");
        }
    }

    #[test]
    fn statusline_payloads_give_the_percentage_claude_computed() {
        let v = json!({"session_id":"x","context_window":{"total_input_tokens":156000,"total_output_tokens":900,
            "context_window_size":200000,"current_usage":{"input_tokens":6000,"output_tokens":900,
            "cache_creation_input_tokens":0,"cache_read_input_tokens":150000},"used_percentage":78,"remaining_percentage":22}});
        assert_eq!(from_statusline(&v), Some(Meter { pct: 78.0, used: Some(156000), window: Some(200000) }));
        // Older payloads without used_percentage: remaining, then tokens over the window.
        let v = json!({"context_window":{"context_window_size":200000,"remaining_percentage":35.5}});
        assert_eq!(from_statusline(&v).unwrap().pct, 64.5);
        let v = json!({"context_window":{"context_window_size":200000,"current_usage":{"input_tokens":1000,
            "cache_creation_input_tokens":500,"cache_read_input_tokens":98500,"output_tokens":7}}});
        assert_eq!(from_statusline(&v), Some(Meter { pct: 50.0, used: Some(100000), window: Some(200000) }));
        // Before the first message: null usage, no reading.
        let v = json!({"context_window":{"context_window_size":200000,"current_usage":null,"used_percentage":null,"remaining_percentage":null,"total_input_tokens":0}});
        assert_eq!(from_statusline(&v), None);
        assert_eq!(from_statusline(&json!({"model":{"id":"m"}})), None);
        // Out of range is clamped.
        assert_eq!(from_statusline(&json!({"context_window":{"used_percentage":130}})).unwrap().pct, 100.0);
    }

    #[test]
    fn codex_tokens_and_terminal_footers() {
        assert_eq!(from_tokens(Some(190_000), Some(258_400)).unwrap().pct, 73.5);
        assert_eq!(from_tokens(Some(1), None), None);
        let lines = |s: &[&str]| s.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(from_screen(&lines(&["› ", "", "  gpt-5 high · 37% context left · ~/repo"])), Some(63.0));
        assert_eq!(from_screen(&lines(&["build  claude-sonnet  ctx 62%"])), Some(62.0));
        assert_eq!(from_screen(&lines(&["Context: 81.5%"])), Some(81.5));
        assert_eq!(from_screen(&lines(&["12% context used"])), Some(12.0));
        assert_eq!(from_screen(&lines(&["Tests: 100% passing", "nothing here"])), None);
        // Only the last lines count: an old figure scrolled up is not the footer.
        let mut many = lines(&["ctx 90%"]);
        many.extend(lines(&["a", "b", "c", "d", "e", "f", "g"]));
        assert_eq!(from_screen(&many), None);
    }

    #[test]
    fn context_full_fixtures_from_each_cli() {
        for (text, why) in [
            ("API Error: 400 {\"type\":\"error\",\"error\":{\"type\":\"invalid_request_error\",\"message\":\"prompt is too long: 208000 tokens > 200000 maximum\"}}", "Prompt is too long"),
            ("  ⎿  Prompt is too long", "Prompt is too long"),
            ("Error: Conversation too long. Press esc twice to go up a few messages and try again.", "Conversation too long"),
            ("stream error: context_length_exceeded", "Context length exceeded"),
            ("Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.", "Context window exceeded"),
            ("error: This model's maximum context length is 128000 tokens.", "Maximum context length reached"),
            ("Error: context limit reached, start a new session", "Context limit reached"),
        ] {
            assert_eq!(context_full(text), Some(why), "{text}");
        }
        assert_eq!(context_full("Got it, on call."), None);
        assert_eq!(context_full("78% used"), None);
    }

    #[test]
    fn long_bodies_are_shortened_with_a_read_pointer_and_keep_their_commands() {
        let brief = format!("{}\n\nWith century-board:\n  century-board card-claim abcd1234        take it\n  century-board card-move abcd1234 done --summary \"x\"", "word ".repeat(400));
        let short = shorten_body(&brief, "m-1", BODY_LIMIT).unwrap();
        assert!(short.len() < 1200, "{}", short.len());
        assert!(short.contains("more chars, run `century-board read m-1`)"));
        assert!(short.contains("century-board card-claim abcd1234"));
        assert!(short.contains("century-board card-move abcd1234 done"));
        assert_eq!(shorten_body("short", "m", BODY_LIMIT), None);
        // Thai text is cut on a character boundary.
        let thai = "สวัสดีครับ".repeat(200);
        assert!(shorten_body(&thai, "t", BODY_LIMIT).unwrap().contains("… ("));
    }

    #[test]
    fn repeated_century_notes_fold_into_the_newest() {
        let rows = vec![
            json!({"id":"a","seq":1,"author":"Century","kind":"note","body":"Routed to Cal"}),
            json!({"id":"b","seq":2,"author":"KJ","kind":"question","body":"hi"}),
            json!({"id":"c","seq":3,"author":"Century","kind":"note","body":"Routed to Cal"}),
            json!({"id":"d","seq":4,"author":"KJ","kind":"note","body":"hi"}),
            json!({"id":"e","seq":5,"author":"KJ","kind":"note","body":"hi"}),
        ];
        let out = lean(rows, BODY_LIMIT);
        let ids: Vec<&str> = out.iter().map(|r| r["id"].as_str().unwrap()).collect();
        assert_eq!(ids, ["b", "c", "d", "e"], "a person's posts are never folded");
        assert_eq!(out[1]["repeated"], 2);
        assert_eq!(out.last().unwrap()["seq"], 5, "the last seq stays for --after");
    }

    #[test]
    fn a_summary_lists_cards_pending_messages_and_recent_conversation() {
        let text = handoff_summary(
            "Cal",
            &[json!({"id":"t1","title":"#general"})],
            &[json!({"seq":3,"author":"KJ","kind":"note","body":"ship it\nplease"})],
            &[json!({"seq":4,"author":"KJ","kind":"question","body":"@Cal status?"})],
        );
        assert!(text.starts_with("Handoff for Cal"));
        assert!(text.contains("- #general (task t1)"));
        assert!(text.contains("- #4 KJ (question): @Cal status?"));
        assert!(text.contains("- #3 KJ (note): ship it please"));
    }

    #[test]
    fn a_summary_of_a_long_thai_channel_fits_and_keeps_the_newest() {
        let rows = |from: i64, n: i64| (from..from + n).map(|i| json!({"seq": i, "author": "KJ", "kind": "question", "body": "ก".repeat(900)})).collect::<Vec<_>>();
        let cards: Vec<Value> = (0..12).map(|i| json!({"id": format!("t{i}"), "title": "ห้อง".repeat(120)})).collect();
        let text = handoff_summary("ปู", &cards, &rows(1000, 20), &rows(1, 200));
        assert!(text.len() <= HANDOFF_LIMIT, "{}", text.len());
        assert!(text.contains("- #1019 ") && text.contains("- #200 ") && !text.contains("- #1 KJ"));
        assert!(text.contains(" older: run century-board inbox") && text.ends_with("for what is new."));
    }

    #[test]
    fn a_limit_line_says_when_the_plan_resets() {
        // 2 Jan 2027 12:11 in Bangkok.
        let (offset, hour) = (7 * 3_600_000, 3_600_000);
        let midnight = chrono::NaiveDate::from_ymd_opt(2027, 1, 2).unwrap().and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp_millis() - offset;
        let now = midnight + 12 * hour + 11 * 60_000;
        let at = |why: &str| reset_at(why, now, offset).map(|t| (t - midnight) as f64 / hour as f64);
        for (why, want) in [
            ("You've hit your weekly limit · resets Jan 4 at 9pm (Asia/Bangkok)", 69.0),
            ("5-hour limit reached ∙ resets 2pm", 14.0),
            ("You've hit your session limit · resets 12:30pm (Asia/Bangkok)", 12.5),
            ("You've hit your session limit · resets 2am", 26.0),
            ("You've hit your usage limit. Try again at 15:05.", 15.0 + 5.0 / 60.0),
            ("You've hit your usage limit. Try again at Jan 7th, 2027 3:30 PM.", 135.5),
            ("You've hit your weekly limit · resets Dec 30 at 9pm", -51.0),
        ] {
            assert!((at(why).unwrap() - want).abs() < 1e-6, "{why}: {:?}", at(why));
        }
        assert_eq!(reset_at("Try again in 2 days 3 hours 5 minutes.", now, offset), Some(now + 51 * hour + 300_000));
        assert_eq!((at("You've hit your usage limit."), at("resets 5"), at("resets 25pm")), (None, None, None));
        assert!(one_model("You've hit your Opus limit · resets 2pm") && !one_model("You've hit your weekly limit"));
    }
}
