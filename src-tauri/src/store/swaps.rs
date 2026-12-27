//! "Swap this agent": one agent's open work goes to another, and can be given back.
//!
//! Ops (the app's own window only, through crate::swap):
//! - `swap.plan {sessionId}`: the agent's open cards with their steps, the questions still waiting
//!   for it, and its branch.
//! - `swap.start {sessionId, toId, held, spaceCards}`: the replacement joins every open card and
//!   gets one message on each: the goal, the steps left, the branch, what the first agent said last.
//! - `swap.held {id, held}`: whether Century could stop the first agent.
//! - `swap.back {id}`: the first agent gets the cards back that are still open.
//!
//! The first agent stays on its cards, so their history keeps its name. While a swap is open it is
//! on hold ([`ON_HOLD`]): turn-taking gives its threads to the replacement (turns.rs), posts to
//! everyone on a card skip it, queued messages wait (collaboration.rs), and Century does not start it
//! by itself (agent_autostart.rs). Only the owner naming it still reaches its inbox.
use super::*;

/// The agents on hold, for `… NOT IN (ON_HOLD)`.
pub(super) const ON_HOLD: &str = "SELECT from_id FROM agent_swaps WHERE returned_at IS NULL";
const MAX_CARDS: i64 = 50;
const LAST_WORDS: usize = 700;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS agent_swaps(
            id TEXT PRIMARY KEY, from_id TEXT NOT NULL, to_id TEXT NOT NULL, cards TEXT NOT NULL,
            held INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, returned_at INTEGER);
         CREATE UNIQUE INDEX IF NOT EXISTS agent_swaps_open ON agent_swaps(from_id) WHERE returned_at IS NULL;",
    )?;
    Ok(())
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("swap.")
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "swap.plan" => plan(db, required(p, "sessionId", 160)?),
        "swap.check" => check(db, p).map(|_| json!(true)),
        "swap.start" => start(db, p),
        "swap.held" => {
            let held = p["held"].as_bool().ok_or("Missing held.")?;
            db.execute("UPDATE agent_swaps SET held=?2 WHERE id=?1", params![required(p, "id", 160)?, held])?;
            Ok(json!(true))
        }
        "swap.list" => snapshot(db),
        "swap.returnable" => {
            let swap = by_id(db, SWAPS, required(p, "id", 160)?)?;
            match handed_on(db, field(&swap, "toId"))? {
                Some(next) => {
                    let to = agent(db, field(&swap, "toId"))?;
                    Err(format!("{0} handed this work on to {next}. Give it back to {0} first.", field(&to, "name")).into())
                }
                None => Ok(json!(true)),
            }
        }
        "swap.back" => back(db, required(p, "id", 160)?),
        _ => Err("Unknown swap action.".into()),
    }
}

const SWAPS: &str = "SELECT * FROM (SELECT id,from_id AS fromId,to_id AS toId,cards,held,created_at AS createdAt,
    returned_at AS returnedAt FROM agent_swaps)";

fn parsed(mut row: Value) -> Value {
    row["cards"] = serde_json::from_str(field(&row, "cards")).unwrap_or_else(|_| json!([]));
    row["held"] = json!(row["held"].as_i64().unwrap_or(0) != 0);
    row
}

/// Open swaps of agents that still exist. One whose replacement was deleted stays, so the first agent
/// can have its work back (`toGone`).
pub(super) fn snapshot(db: &Connection) -> Result<Value> {
    let rows = query(
        db,
        SWAPS,
        "WHERE returnedAt IS NULL AND fromId NOT IN (SELECT session_id FROM deleted_sessions) ORDER BY createdAt",
        [],
    )?;
    let mut out = Vec::new();
    for row in rows {
        let mut row = parsed(row);
        let to = agent(db, field(&row, "toId"))?;
        row["toName"] = to["name"].clone();
        row["toGone"] = json!(to["gone"] == true);
        out.push(row);
    }
    Ok(Value::Array(out))
}

/// A session, or what is left of a deleted one: `{id, name, gone: true}`.
fn agent(db: &Connection, id: &str) -> Result<Value> {
    if let Ok(session) = by_id(db, SESSIONS, id) {
        return Ok(session);
    }
    let name: Option<String> = db.query_row("SELECT name FROM sessions WHERE id=?1", [id], |r| r.get(0)).optional()?;
    Ok(json!({"id": id, "name": name.unwrap_or_else(|| "An agent".into()), "gone": true}))
}

/// Who has this agent's turns on a card now: itself, or while it is on hold the agent that took over,
/// if that one is on the card.
pub(super) fn stand_in(db: &Connection, task: &str, id: &str) -> Result<Option<String>> {
    let mut at = id.to_owned();
    // A replacement can hand its own work on; a few steps are plenty.
    for _ in 0..8 {
        let next: Option<String> = db.query_row("SELECT to_id FROM agent_swaps WHERE from_id=?1 AND returned_at IS NULL", [&at], |r| r.get(0)).optional()?;
        let Some(next) = next else {
            if at == id {
                return Ok(Some(at));
            }
            let here: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM task_participants WHERE task_id=?1 AND session_id=?2)", params![task, at], |r| r.get(0))?;
            return Ok(here.then_some(at));
        };
        at = next;
    }
    Ok(None)
}

const OPEN_CARDS: &str = "SELECT * FROM (SELECT t.id,t.title,t.goal,t.stage,t.updated_at AS updatedAt,
        (SELECT count(*) FROM card_steps c WHERE c.task_id=t.id AND c.parent_id IS NULL) AS steps,
        (SELECT count(*) FROM card_steps c WHERE c.task_id=t.id AND c.parent_id IS NULL AND c.done=1) AS stepsDone
     FROM tasks t LEFT JOIN project_stages g ON g.workspace_id=t.workspace_id AND g.stage=t.stage
     WHERE t.archived_at IS NULL AND coalesce(g.done,0)=0 AND substr(t.title,1,1)<>'#'
       AND t.id NOT IN (SELECT local_task_id FROM local_space_channels))";

/// Cards (not channels) this agent is on that are not finished.
fn open_cards(db: &Connection, session: &str) -> Result<Vec<Value>> {
    query(
        db,
        OPEN_CARDS,
        "WHERE id IN (SELECT task_id FROM task_participants WHERE session_id=?1) ORDER BY updatedAt DESC,id LIMIT ?2",
        params![session, MAX_CARDS],
    )
}

/// Messages addressed to the agent that it has not dealt with, outside its open cards.
fn waiting(db: &Connection, session: &str, cards: &[Value]) -> Result<Vec<Value>> {
    let mut inbox = collaboration::inbox(db, &json!({"sessionId": session}))?;
    let rows = inbox.as_array_mut().map(std::mem::take).unwrap_or_default();
    Ok(rows
        .into_iter()
        .filter(|m| m["handled"] != true && m["author"] != "Century" && !cards.iter().any(|c| c["id"] == m["taskId"]))
        .collect())
}

fn plan(db: &Connection, id: &str) -> Result<Value> {
    let session = by_id(db, SESSIONS, id)?;
    let cards = open_cards(db, id)?;
    let waiting = waiting(db, id, &cards)?.len();
    let cards: Vec<Value> = cards
        .into_iter()
        .map(|c| json!({"id": c["id"], "title": c["title"], "stage": c["stage"], "steps": c["steps"], "stepsDone": c["stepsDone"]}))
        .collect();
    Ok(json!({"sessionId": id, "cards": cards, "waiting": waiting, "branch": session["branch"], "workspaceId": session["workspaceId"]}))
}

fn is_proxy(db: &Connection, id: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM team_proxies WHERE id=?1) OR EXISTS(SELECT 1 FROM team_host_proxies WHERE id=?1)",
        [id],
        |r| r.get(0),
    )?)
}

fn on_hold(db: &Connection, id: &str) -> Result<bool> {
    Ok(db.query_row("SELECT EXISTS(SELECT 1 FROM agent_swaps WHERE from_id=?1 AND returned_at IS NULL)", [id], |r| r.get(0))?)
}

/// The name of the agent this one handed its own work to, while it is on hold.
fn handed_on(db: &Connection, id: &str) -> Result<Option<String>> {
    let next: Option<String> = db.query_row("SELECT to_id FROM agent_swaps WHERE from_id=?1 AND returned_at IS NULL", [id], |r| r.get(0)).optional()?;
    // A deleted agent can't be given anything back, so its own swap no longer stands in the way.
    match next {
        Some(next) if by_id(db, SESSIONS, id).is_ok() => Ok(Some(field(&agent(db, &next)?, "name").to_owned())),
        _ => Ok(None),
    }
}

/// Both agents, or why this swap cannot happen. Nothing is written.
fn check(db: &Connection, p: &Value) -> Result<(Value, Value)> {
    let from = by_id(db, SESSIONS, required(p, "sessionId", 160)?)?;
    let to = by_id(db, SESSIONS, required(p, "toId", 160)?)?;
    if from["id"] == to["id"] {
        return Err("Choose a different agent to take over.".into());
    }
    same_workspace(&to, field(&from, "workspaceId"))?;
    if from["mode"] == "sample" || to["mode"] == "sample" {
        return Err("Sample agents cannot take over work.".into());
    }
    if is_proxy(db, field(&from, "id"))? {
        return Err("This agent runs on another device. Swap it there.".into());
    }
    if on_hold(db, field(&from, "id"))? {
        return Err(format!("{} already handed its work over. Give it back first.", field(&from, "name")).into());
    }
    if on_hold(db, field(&to, "id"))? {
        return Err(format!("{} is on hold itself. Choose another agent.", field(&to, "name")).into());
    }
    if is_proxy(db, field(&to, "id"))? && !open_cards(db, field(&from, "id"))?.is_empty() {
        return Err(format!("{} runs on another device and cannot open this project's cards. Choose an agent on this device.", field(&to, "name")).into());
    }
    Ok((from, to))
}

fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// The agent's own last words on a card, without the lines Century adds.
fn last_words(db: &Connection, task: &str, session: &str) -> Result<Option<String>> {
    Ok(query(db, MESSAGES, "WHERE task_id=?1 AND session_id=?2 AND body NOT LIKE 'Saved %century-checkpoint:%' ORDER BY seq DESC LIMIT 1", params![task, session])?
        .pop()
        .map(|m| clipped(away::words(field(&m, "body")), LAST_WORDS).to_string())
        .filter(|s| !s.trim().is_empty()))
}

/// Where the work is, in words the next agent can act on.
fn work_place(session: &Value) -> String {
    match session["branch"].as_str().map(str::trim).filter(|b| !b.is_empty()) {
        Some(branch) => format!("Its work is saved on the branch `{branch}`. Bring it into your folder first, for example with `git merge {branch}`."),
        None => "It worked directly in the project folder, so its files are already there.".into(),
    }
}

fn post(db: &Connection, task: &Value, to: &Value, kind: &str, body: String) -> Result<()> {
    post_message(db, &json!({"taskId": task, "author": "Century", "recipientId": to["id"], "kind": kind, "body": body}))?;
    Ok(())
}

fn card_body(db: &Connection, card: &Value, from: &Value, lead: String) -> Result<String> {
    let task = field(card, "id");
    let mut out = format!("{lead}\n");
    let goal = field(card, "goal").trim();
    if !goal.is_empty() {
        out.push_str(&format!("\nGoal: {}\n", clipped(goal, 1200)));
    }
    let total = card["steps"].as_i64().unwrap_or(0);
    if total > 0 {
        let left: Vec<String> = query(db, "SELECT title FROM card_steps", "WHERE task_id=?1 AND parent_id IS NULL AND done=0 ORDER BY seq LIMIT 20", [task])?
            .iter()
            .map(|s| format!("- {}", one_line(field(s, "title"))))
            .collect();
        out.push_str(&format!("\nSteps: {} of {total} done.", card["stepsDone"].as_i64().unwrap_or(0)));
        out.push_str(&if left.is_empty() { "\n".into() } else { format!(" Left:\n{}\n", left.join("\n")) });
    }
    out.push_str(&format!("\n{}\n", work_place(from)));
    if let Some(words) = last_words(db, task, field(from, "id"))? {
        out.push_str(&format!("\nLast from {}:\n{words}\n", field(from, "name")));
    }
    out.push_str(&format!("\nThe whole conversation: century-board thread {task}"));
    Ok(out)
}

fn start(db: &Connection, p: &Value) -> Result<Value> {
    let (from, to) = check(db, p)?;
    let (from_id, to_id) = (field(&from, "id"), field(&to, "id"));
    let (from_name, to_name) = (field(&from, "name"), field(&to, "name"));
    let open = open_cards(db, from_id)?;
    let waiting = waiting(db, from_id, &open)?;
    let mut cards: Vec<Value> = Vec::new();
    for card in &open {
        collaboration::join(db, field(card, "id"), to_id)?;
        let lead = format!("{to_name}, you take over this card from {from_name}, who is on hold.");
        post(db, &card["id"], &to, "question", card_body(db, card, &from, lead)?)?;
        cards.push(json!({"kind": "card", "id": card["id"], "title": card["title"]}));
    }
    // Questions in channels both agents are in: pointed out once per channel, not copied.
    let mut rooms: Vec<(String, Vec<&Value>)> = Vec::new();
    for m in &waiting {
        let task = field(m, "taskId");
        match rooms.iter_mut().find(|(id, _)| id == task) {
            Some((_, rows)) => rows.push(m),
            None => rooms.push((task.to_owned(), vec![m])),
        }
    }
    let mut left = 0;
    for (task, rows) in rooms {
        let member: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM task_participants p JOIN tasks t ON t.id=p.task_id
             WHERE p.task_id=?1 AND p.session_id=?2 AND t.archived_at IS NULL)",
            params![task, to_id],
            |r| r.get(0),
        )?;
        if !member {
            left += rows.len();
            continue;
        }
        let lines: Vec<String> = rows
            .iter()
            .map(|m| format!("- #{} {}: {}", m["seq"], field(m, "author"), clipped(&one_line(field(m, "body")), 240)))
            .collect();
        let body = format!(
            "{to_name}, you take over from {from_name}, who is on hold. Still waiting for an answer here:\n{}\n\nRead them in full with century-board thread {task}",
            lines.join("\n")
        );
        post(db, &json!(task), &to, "question", body)?;
        cards.push(json!({"kind": "room", "id": task, "waiting": rows.len()}));
    }
    cards.extend(p["spaceCards"].as_array().cloned().unwrap_or_default());
    if cards.is_empty() {
        return Err(format!("{from_name} has no open work to hand over.").into());
    }
    let id = new_id();
    db.execute(
        "INSERT INTO agent_swaps(id,from_id,to_id,cards,created_at) VALUES(?1,?2,?3,?4,?5)",
        params![id, from_id, to_id, json!(cards).to_string(), now()],
    )?;
    Ok(json!({"id": id, "cards": cards, "notMoved": left}))
}

fn back(db: &Connection, id: &str) -> Result<Value> {
    let swap = parsed(by_id(db, SWAPS, id)?);
    if !swap["returnedAt"].is_null() {
        return Err("This work was already given back.".into());
    }
    let from = by_id(db, SESSIONS, field(&swap, "fromId"))?;
    let to = agent(db, field(&swap, "toId"))?;
    let (from_name, to_name) = (field(&from, "name"), field(&to, "name"));
    if let Some(next) = handed_on(db, field(&to, "id"))? {
        return Err(format!("{to_name} handed this work on to {next}. Give it back to {to_name} first.").into());
    }
    // Every card of this swap that is not finished, also one the replacement left.
    let mut returned = 0;
    for moved in swap["cards"].as_array().into_iter().flatten().filter(|c| c["kind"] == "card") {
        let Some(card) = query(db, OPEN_CARDS, "WHERE id=?1", [field(moved, "id")])?.pop() else { continue };
        collaboration::join(db, field(&card, "id"), field(&from, "id"))?;
        let lead = format!("{from_name}, you have this card back. {to_name} worked on it while you were on hold.");
        post(db, &card["id"], &from, "question", card_body(db, &card, &to, lead)?)?;
        let still_on: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM task_participants WHERE task_id=?1 AND session_id=?2)",
            params![field(&card, "id"), field(&to, "id")],
            |r| r.get(0),
        )?;
        if still_on {
            post(db, &card["id"], &to, "note", format!("{to_name}, {from_name} has this card again. Stop working on it."))?;
        }
        returned += 1;
    }
    db.execute("UPDATE agent_swaps SET returned_at=?2 WHERE id=?1", params![id, now()])?;
    Ok(json!({"id": id, "returned": returned, "held": swap["held"], "fromId": swap["fromId"], "toId": swap["toId"], "cards": swap["cards"]}))
}
