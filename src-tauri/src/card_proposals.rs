//! Suggested cards: an agent proposes several cards at once and nothing reaches the board until
//! the owner ticks and confirms (`century-board cards-propose`).
//!
//! The proposal travels the way agent questions and Space setup proposals do (crate::prompts,
//! setup_propose.rs): a row in `agent_prompts` on the agent's device and a tagged post in the
//! conversation, so the relay needs no new route. The request keeps the kind `choice` with one
//! option, "do not use": a Century from before this feature shows the readable list and can only
//! turn it down, never add the cards.
//!
//! Who creates the cards when the owner confirms (`desktop.cardsAdd`):
//! - a conversation bound to a Space channel: the owner's device adds them to that Space's
//!   #task-board, then tells the agent's device with the answer post;
//! - any other card: the agent's device adds them to the project the card belongs to. When the
//!   owner is on another computer, the answer post carries the choice there.
//!
//! The Space always comes from this device's stored binding of the conversation, never from the
//! post. Each card is written to a ledger before it is sent (store/card_proposals.rs), so a double
//! click, a retry or a restart adds it once.

use crate::prompts::{clip, one_line, DETAIL_MAX};
use crate::space_work::Ctx;
use crate::store::Store;
use crate::team::Team;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Mutex;

pub const CARDS_MAX: usize = 12;
/// The relay's limit for a card title.
pub const TITLE_MAX: usize = 200;
const GOAL_MAX: usize = 1_200;
const NAME_MAX: usize = 80;
/// The fenced block the agent's inbox message carries.
pub(crate) const FENCE: &str = "century-cards";
const SIMILAR: f64 = 0.82;

pub(crate) fn count_cards(n: usize) -> String {
    if n == 1 { "1 card".into() } else { format!("{n} cards") }
}

/// Bounds the cards of a request from any device. Post bodies are untrusted.
pub fn checked_cards(cards: &Value) -> Result<Value, String> {
    let rows = cards.as_array().ok_or("The cards must be a list.")?;
    if rows.is_empty() || rows.len() > CARDS_MAX {
        return Err(format!("Suggest 1 to {CARDS_MAX} cards at a time (got {}).", rows.len()));
    }
    let mut out = Vec::new();
    for (i, row) in rows.iter().enumerate() {
        let title = one_line(row["title"].as_str().unwrap_or(""), TITLE_MAX + 1);
        if title.trim().is_empty() {
            return Err(format!("Card {} needs a \"title\".", i + 1));
        }
        if title.chars().count() > TITLE_MAX {
            return Err(format!("Card {}: keep the title to {TITLE_MAX} characters and put the rest in \"goal\".", i + 1));
        }
        let mut card = json!({"title": title, "goal": clip(row["goal"].as_str().unwrap_or("").trim(), GOAL_MAX)});
        for key in ["assignee", "similar"] {
            let max = if key == "assignee" { NAME_MAX } else { TITLE_MAX };
            let text = one_line(row[key].as_str().unwrap_or(""), max);
            if !text.is_empty() {
                card[key] = json!(text);
            }
        }
        if let Some(id) = row["assigneeId"].as_str().filter(|id| plain_id(id)) {
            card["assigneeId"] = json!(id);
        }
        out.push(card);
    }
    Ok(json!(out))
}

pub(crate) fn plain_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 160 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// An agent's own list, checked strictly (errors name what to fix).
pub fn cards_input(input: &Value) -> Result<Value, String> {
    let rows = match input {
        Value::Array(_) => input,
        Value::Object(o) if o.contains_key("cards") => &input["cards"],
        _ => return Err("Give the cards as a JSON list: [{\"title\", \"goal\"?, \"assignee\"?}].".into()),
    };
    let mut titles: Vec<String> = Vec::new();
    for (i, row) in rows.as_array().into_iter().flatten().enumerate() {
        let n = i + 1;
        let fields = row.as_object().ok_or(format!("Card {n} must be {{\"title\", \"goal\"?, \"assignee\"?}}."))?;
        for (key, value) in fields {
            if !matches!(key.as_str(), "title" | "goal" | "assignee") {
                return Err(format!("Card {n}: unknown field \"{key}\". Use title, goal and assignee."));
            }
            if !value.is_string() && !value.is_null() {
                return Err(format!("Card {n}: \"{key}\" must be text."));
            }
        }
        if row["goal"].as_str().is_some_and(|g| g.trim().chars().count() > GOAL_MAX) {
            return Err(format!("Card {n}: keep the goal to {GOAL_MAX} characters."));
        }
        let key = normal(row["title"].as_str().unwrap_or(""));
        if !key.is_empty() && titles.contains(&key) {
            return Err(format!("Card {n} repeats an earlier title."));
        }
        titles.push(key);
    }
    checked_cards(rows)
}

/// The request a proposal is stored and posted as (see the top of this file).
pub(crate) fn spec(cards: &Value) -> Value {
    let rows = cards.as_array().map(Vec::as_slice).unwrap_or_default();
    let list: Vec<String> = rows
        .iter()
        .enumerate()
        .map(|(i, c)| format!("{}. {}", i + 1, clip(c["title"].as_str().unwrap_or(""), 90)))
        .collect();
    json!({
        "kind": "choice",
        "title": format!("Suggested: {}", count_cards(rows.len())),
        "detail": clip(&format!("{}\nTo choose and add them, open this in the newest Century.", list.join("\n")), DETAIL_MAX),
        "options": [{"id": "reject", "label": "Do not use these cards"}],
        "cards": cards,
    })
}

/// The owner's choice, checked against the proposal: `[{i, title, assignee, assigneeId}]`.
pub(crate) fn checked_picks(cards: &Value, picks: &Value) -> Result<Vec<Value>, String> {
    let rows = picks.as_array().filter(|p| !p.is_empty()).ok_or("Tick at least one card.")?;
    if rows.len() > CARDS_MAX {
        return Err(format!("Add at most {CARDS_MAX} cards."));
    }
    let mut out: Vec<Value> = Vec::new();
    for row in rows {
        let i = row["i"].as_u64().ok_or("Choose from the suggested cards.")?;
        let card = cards.get(i as usize).filter(|c| c.is_object()).ok_or("Choose from the suggested cards.")?;
        if out.iter().any(|p| p["i"] == i) {
            return Err("A suggested card is chosen twice.".into());
        }
        let title = one_line(row["title"].as_str().unwrap_or(card["title"].as_str().unwrap_or("")), TITLE_MAX + 1);
        if title.trim().is_empty() {
            return Err("Every card needs a title.".into());
        }
        if title.chars().count() > TITLE_MAX {
            return Err(format!("Keep each card title to {TITLE_MAX} characters."));
        }
        let name = one_line(row["assignee"].as_str().unwrap_or(""), NAME_MAX);
        let who = row["assigneeId"].as_str().filter(|id| !name.is_empty() && plain_id(id)).unwrap_or("");
        out.push(json!({"i": i, "title": title, "assignee": name, "assigneeId": who}));
    }
    out.sort_by_key(|p| p["i"].as_u64());
    Ok(out)
}

/// The cards an answer or outcome post says were added: `[{i, id, title, assignee}]`.
pub(crate) fn checked_added(cards: &Value, added: &Value) -> Vec<Value> {
    let mut out: Vec<Value> = Vec::new();
    for row in added.as_array().into_iter().flatten().take(CARDS_MAX) {
        let Some(i) = row["i"].as_u64().filter(|i| cards.get(*i as usize).is_some()) else { continue };
        let Some(id) = row["id"].as_str().filter(|id| plain_id(id)) else { continue };
        if out.iter().any(|a| a["i"] == i) {
            continue;
        }
        out.push(json!({"i": i, "id": id, "title": one_line(row["title"].as_str().unwrap_or(""), TITLE_MAX),
            "assignee": one_line(row["assignee"].as_str().unwrap_or(""), NAME_MAX)}));
    }
    out
}

// ------------------------------------------------------------------ close titles

fn normal(title: &str) -> String {
    let lower = title.to_lowercase();
    let words: Vec<&str> = lower.split(|c: char| !(c.is_alphanumeric() || is_thai_mark(c))).filter(|w| !w.is_empty()).collect();
    let main: Vec<&str> = words.iter().copied().filter(|w| !matches!(*w, "a" | "an" | "the")).collect();
    if main.is_empty() { words.join(" ") } else { main.join(" ") }
}

/// Thai tone marks and vowel signs belong to the word they are written on.
fn is_thai_mark(c: char) -> bool {
    ('\u{0e31}'..='\u{0e4e}').contains(&c)
}

fn numbers(text: &str) -> Vec<&str> {
    text.split(|c: char| !c.is_ascii_digit()).filter(|n| !n.is_empty()).collect()
}

/// Whether two card titles say nearly the same thing. "Phase 1" and "Phase 2" do not.
pub(crate) fn close_titles(a: &str, b: &str) -> bool {
    let (a, b) = (normal(a), normal(b));
    if a.is_empty() || b.is_empty() || numbers(&a) != numbers(&b) {
        return false;
    }
    if a == b {
        return true;
    }
    let pairs = |s: &str| {
        let chars: Vec<char> = s.chars().collect();
        chars.windows(2).map(|w| (w[0], w[1])).collect::<Vec<_>>()
    };
    let (pa, mut pb) = (pairs(&a), pairs(&b));
    let total = pa.len() + pb.len();
    if total == 0 {
        return false;
    }
    let mut shared = 0;
    for pair in &pa {
        if let Some(at) = pb.iter().position(|p| p == pair) {
            pb.swap_remove(at);
            shared += 1;
        }
    }
    (2 * shared) as f64 / total as f64 >= SIMILAR
}

/// Sets each card's `similar` to the title of a close open card, or removes it.
pub(crate) fn mark_similar(cards: &mut Value, open: &[String]) {
    for card in cards.as_array_mut().into_iter().flatten() {
        let title = card["title"].as_str().unwrap_or("").to_owned();
        let Some(row) = card.as_object_mut() else { continue };
        match open.iter().find(|t| close_titles(&title, t)) {
            Some(found) => row.insert("similar".into(), json!(one_line(found, TITLE_MAX))),
            None => row.remove("similar"),
        };
    }
}

fn open_space_cards(detail: &Value) -> Vec<String> {
    detail["boardCards"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["stage"] != "done")
        .filter_map(|c| c["title"].as_str().map(str::to_owned))
        .collect()
}

// ------------------------------------------------------------------ century-board cards-propose

const USAGE: &str = "Usage: century-board cards-propose TASK_ID --json '[{\"title\", \"goal\"?, \"assignee\"?}]' | --stdin [--session SESSION_ID]";

pub fn agent_command(db: &Path, args: &[String]) -> Result<Value, String> {
    let store = Store::open(db)?;
    let team = Team::detached(store, db.to_path_buf());
    let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
    let cx = Ctx { store: team.store(), relay: &relay };
    propose(&cx, args, std::env::var("CENTURY_SESSION_ID").ok().as_deref(), std::env::var("CENTURY_RUN_ID").ok().as_deref(), || {
        use std::io::Read;
        let mut input = String::new();
        std::io::stdin().take(65537).read_to_string(&mut input).map_err(|e| e.to_string())?;
        Ok(input)
    })
}

fn propose(
    cx: &Ctx,
    args: &[String],
    env_session: Option<&str>,
    env_run: Option<&str>,
    stdin: impl FnOnce() -> Result<String, String>,
) -> Result<Value, String> {
    let (task, rest) = args.split_first().filter(|(t, _)| !t.starts_with("--")).ok_or(USAGE)?;
    let (mut text, mut piped, mut session) = (None, false, None);
    let mut it = rest.iter();
    while let Some(flag) = it.next() {
        match flag.as_str() {
            "--stdin" => piped = true,
            "--json" => text = Some(it.next().ok_or("Missing value for --json.")?.clone()),
            "--session" => session = Some(it.next().ok_or("Missing value for --session.")?.clone()),
            _ => return Err(format!("Unknown option {flag}.\n{USAGE}")),
        }
    }
    if text.as_deref() == Some("-") {
        text = None;
        piped = true;
    }
    if text.is_some() == piped {
        return Err("Give the cards one way: --json JSON or --stdin.".into());
    }
    let text = match text {
        Some(text) => text,
        None => stdin()?,
    };
    if text.len() > 65_536 {
        return Err("The cards JSON is too long.".into());
    }
    let input: Value = serde_json::from_str(&text).map_err(|e| format!("The cards JSON is not valid: {e}."))?;
    let mut cards = cards_input(&input)?;
    let session = session.as_deref().or(env_session).map(str::trim).filter(|s| !s.is_empty())
        .ok_or("Supply --session or set CENTURY_SESSION_ID.")?;
    let place = cx.store.apply("cards.place", json!({"taskId": task}))?;
    if let Some(space) = place["spaceId"].as_str() {
        // Offline is fine: the proposal still goes out, only without the "similar" notes.
        if let Ok(detail) = (cx.relay)("GET", &format!("/v1/spaces/{space}"), None) {
            mark_similar(&mut cards, &open_space_cards(&detail));
        }
    }
    let mut open = json!({"sessionId": session, "taskId": task, "cards": cards});
    if env_session == Some(session) {
        if let Some(run) = env_run.filter(|r| !r.trim().is_empty()) {
            open["runId"] = json!(run);
        }
    }
    let opened = cx.store.apply("cards.propose", open)?;
    Ok(json!({"id": opened["id"], "status": opened["status"], "taskId": opened["taskId"], "messageId": opened["messageId"],
        "cards": cards.as_array().map_or(0, Vec::len),
        "next": "Nothing is on the board yet. The owner ticks the cards to add. What was added (with card IDs) and what was not arrives in your inbox as a ```century-cards block (century-board wait). Do not create these cards yourself."}))
}

// ------------------------------------------------------------------ the owner's choice

/// One confirmation at a time: a second click waits here, then finds the cards already added.
static CONFIRMING: Mutex<()> = Mutex::new(());

/// `desktop.cardsAdd {taskId, messageId, picks}` and `desktop.cardsDismiss {taskId, messageId}`,
/// from the owner's window only (lib.rs `route`). The century-board CLI has no such command.
pub(crate) fn dispatch(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
    let cx = Ctx { store: team.store(), relay: &relay };
    decide(&cx, op, p)
}

fn decide(cx: &Ctx, op: &str, p: &Value) -> Result<Value, String> {
    let _one = CONFIRMING.lock().unwrap_or_else(|e| e.into_inner());
    let target = json!({"taskId": p["taskId"], "messageId": p["messageId"]});
    match op {
        "desktop.cardsDismiss" => {
            let mut p = target;
            p["choice"] = json!("reject");
            cx.store.apply("prompt.relay", p)
        }
        "desktop.cardsAdd" => {
            let mut request = target;
            request["picks"] = p["picks"].clone();
            let place = cx.store.apply("cards.place", json!({"taskId": p["taskId"]}))?;
            match place["spaceId"].as_str() {
                Some(space) => add_to_space(cx, space, request, p["author"].as_str()),
                None => cx.store.apply("cards.add", request),
            }
        }
        _ => Err(format!("Unknown desktop action: {op}")),
    }
}

/// Adds the ticked cards to the Space #task-board, one by one. The ledger knows each card before
/// it is sent; a card whose answer never came back is looked up before it is sent again.
fn add_to_space(cx: &Ctx, space: &str, request: Value, author: Option<&str>) -> Result<Value, String> {
    let detail = (cx.relay)("GET", &format!("/v1/spaces/{space}"), None)?;
    let existing: Vec<Value> = detail["boardCards"].as_array().into_iter().flatten()
        .map(|c| json!({"id": c["id"], "title": c["title"]})).collect();
    let mut claim = request.clone();
    claim["existing"] = json!(existing);
    let claimed = cx.store.apply("cards.claim", claim)?;
    let id = claimed["id"].as_str().unwrap_or_default().to_owned();
    let channel = detail["channels"].as_array().into_iter().flatten().find(|c| c["kind"] == "board").map(|c| c["id"].clone());
    let author = one_line(author.unwrap_or("You"), NAME_MAX);
    let mut failed = Value::Null;
    let mut created = Vec::new();
    for item in claimed["send"].as_array().into_iter().flatten() {
        let found = item["sentBefore"].as_str().and_then(|title| {
            detail["boardCards"].as_array().into_iter().flatten().find(|c| {
                c["id"] == item["key"]
                    || (c["title"] == title && c["body"] == item["goal"]
                        && !item["known"].as_array().is_some_and(|known| known.contains(&c["id"])))
            }).and_then(|c| c["id"].as_str().map(str::to_owned))
        });
        let sent_before = item["sentBefore"].is_string();
        let mut elsewhere = false;
        let card = match found {
            Some(card) => Ok(card),
            None => (cx.relay)("POST", &format!("/v1/spaces/{space}/board"), Some(&json!({
                // A relay that knows `id` returns the same card when it is sent again.
                "id": item["key"], "channelId": channel, "title": item["title"], "body": item["goal"], "stage": "open",
                "assignee": item["assignee"], "assigneeId": item["assigneeId"], "author": author, "position": "end",
            })))
            .and_then(|made| {
                // Already there, and not from this computer: another one confirmed at the same time.
                elsewhere = made["existing"] == true && !sent_before;
                let card = made.get("card").unwrap_or(&made);
                card["id"].as_str().filter(|id| plain_id(id)).map(str::to_owned).ok_or_else(|| "The relay did not return the card.".to_owned())
            }),
        };
        match card {
            Ok(card) => {
                cx.store.apply("cards.sent", json!({"id": id, "i": item["i"], "cardId": card}))?;
                // That computer also tells the assignee.
                if !elsewhere {
                    created.push((item.clone(), card));
                }
            }
            Err(err) => {
                failed = json!({"i": item["i"], "title": item["title"], "error": err});
                break;
            }
        }
    }
    let mut out = cx.store.apply("cards.record", request)?;
    if !failed.is_null() {
        if out["added"].as_array().is_none_or(Vec::is_empty) {
            return Err(failed["error"].as_str().unwrap_or("The cards could not be added.").to_owned());
        }
        out["failed"] = failed;
    }
    // Who does it: the agent gets the card in its inbox, like a card assigned on the board. The
    // agent that suggested the cards already reads who has which in its own message.
    let mut unreached = Vec::new();
    for (item, card) in created {
        let agent = item["assigneeId"].as_str().filter(|a| !a.is_empty() && claimed["agentSessionId"] != *a);
        if let Some(agent) = agent {
            let sent = crate::space_work::assign_card(cx, &json!({"spaceId": space, "cardId": card,
                "assignee": item["assignee"], "assigneeId": agent, "agentId": agent, "author": author}));
            if sent.is_err() {
                unreached.push(item["assignee"].clone());
            }
        }
    }
    if !unreached.is_empty() {
        out["unreached"] = json!(unreached);
    }
    Ok(out)
}

#[cfg(test)]
mod tests;
