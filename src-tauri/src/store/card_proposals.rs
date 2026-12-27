//! Suggested cards on the board (crate::card_proposals has the rules; the proposal itself is an
//! `agent_prompts` row with source `cards`).
//!
//! `card_proposal_items` is the ledger that makes adding a card happen once: `sending` before a
//! card goes to a Space relay, `added` with the card's id after. Cards on a local board are
//! written in the same transaction as their ledger row and the answer.
//!
//! - `cards.place {taskId}`: the board this conversation belongs to: `{spaceId | null}`, from
//!   this device's stored binding.
//! - `cards.propose {sessionId, taskId, cards, runId?}`: an agent's proposal.
//! - `cards.add {taskId, messageId, picks}`: the owner's choice on a card outside a Space.
//! - `cards.claim` / `cards.sent` / `cards.record`: the same for a Space, around the relay calls.
//!
//! Adding is refused for a caller that names a session: agents do not confirm.
use super::agent_prompts::{current_run, expand, post, post_human, request_post, row, this_device, PROMPTS};
use super::{by_id, new_id, now, optional, query, required, save_message_with_id, Result, SESSIONS, TASKS};
use crate::card_proposals::{self as cards, FENCE};
use crate::prompts;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS card_proposal_items(
            proposal_id TEXT NOT NULL,
            idx INTEGER NOT NULL,
            state TEXT NOT NULL,
            card_id TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL,
            assignee TEXT NOT NULL DEFAULT '',
            known TEXT NOT NULL DEFAULT '[]',
            updated_at INTEGER NOT NULL,
            PRIMARY KEY(proposal_id, idx)
        );",
    )?;
    Ok(())
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("cards.")
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    if op == "cards.propose" {
        return propose(db, p);
    }
    if op == "cards.place" {
        let task = required(p, "taskId", 160)?;
        by_id(db, TASKS, task).map_err(|_| "That card is not on this board.")?;
        return Ok(json!({"spaceId": space_of(db, task)?}));
    }
    if !p["sessionId"].is_null() {
        return Err("Only the owner adds suggested cards.".into());
    }
    match op {
        "cards.add" => add(db, p),
        "cards.claim" => claim(db, p),
        "cards.sent" => {
            let changed = db.execute(
                "UPDATE card_proposal_items SET state='added',card_id=?3,updated_at=?4 WHERE proposal_id=?1 AND idx=?2 AND state='sending'",
                params![required(p, "id", 64)?, p["i"].as_i64(), required(p, "cardId", 160)?, now()],
            )?;
            Ok(json!(changed == 1))
        }
        "cards.record" => record(db, p),
        _ => Err(format!("Unknown board operation: {op}").into()),
    }
}

fn space_of(db: &Connection, task: &str) -> Result<Option<String>> {
    Ok(db
        .query_row("SELECT space_id FROM local_space_channels WHERE local_task_id=?1 LIMIT 1", [task], |r| r.get(0))
        .optional()?)
}

// ------------------------------------------------------------------ proposing

fn propose(db: &Connection, p: &Value) -> Result<Value> {
    let session = by_id(db, SESSIONS, required(p, "sessionId", 160)?)?;
    let agent = session["id"].as_str().unwrap_or_default();
    let run = current_run(&session, optional(p, "runId", 160)?)?;
    let task = required(p, "taskId", 160)?;
    let on = by_id(db, TASKS, task).map_err(|_| "That card is not on this board.")?;
    let workspace = on["workspaceId"].as_str().unwrap_or_default();
    if session["workspaceId"] != workspace {
        return Err("That card belongs to another project.".into());
    }
    if on["archivedAt"].is_number() {
        return Err("That card is archived. Suggest cards on an open one.".into());
    }
    let mut list = cards::checked_cards(&p["cards"]).map_err(|e| e.to_string())?;
    for card in list.as_array_mut().into_iter().flatten() {
        if let Some(name) = card["assignee"].as_str().map(str::to_owned) {
            let (id, name) = agent_named(db, workspace, &name)?;
            card["assigneeId"] = json!(id);
            card["assignee"] = json!(name);
        }
    }
    if space_of(db, task)?.is_none() {
        cards::mark_similar(&mut list, &open_titles(db, workspace)?);
    }
    // The same list again while it still waits (a retried command) is the same proposal.
    let mut open = query(db, PROMPTS, "WHERE p.source='cards' AND p.status='pending' AND p.session_id=?1 AND p.task_id=?2", [agent, task])?;
    open.iter_mut().for_each(expand);
    let titles = |cards: &Value| -> Vec<Value> { cards.as_array().into_iter().flatten().map(|c| c["title"].clone()).collect() };
    if let Some(same) = open.into_iter().find(|r| titles(&r["spec"]["cards"]) == titles(&list)) {
        return Ok(same);
    }
    let spec = prompts::checked_spec(&cards::spec(&list)).map_err(|e| e.to_string())?;
    let id = new_id();
    let body = prompts::request_body(session["name"].as_str().unwrap_or("Agent"), &id, &spec);
    if body.chars().count() > 32_768 {
        return Err("These cards are too long together. Shorten the goals or suggest fewer cards.".into());
    }
    let message = post(db, task, Some(agent), "", &body)?["id"].as_str().unwrap_or_default().to_owned();
    db.execute(
        "INSERT INTO agent_prompts(id,session_id,run_id,task_id,message_id,source,ref,spec,created_at,seen_at)
         VALUES(?1,?2,?3,?4,?5,'cards','',?6,?7,?7)",
        params![id, agent, run, task, message, spec.to_string(), now()],
    )?;
    row(db, &id)
}

fn agent_named(db: &Connection, workspace: &str, name: &str) -> Result<(String, String)> {
    let rows = query(db, SESSIONS, "WHERE workspaceId=?1 AND (id=?2 OR name=?2 COLLATE NOCASE) ORDER BY id=?2 DESC, name=?2 DESC",
        [workspace, name.trim_start_matches('@')])?;
    match rows.first() {
        Some(s) => Ok((s["id"].as_str().unwrap_or_default().to_owned(), s["name"].as_str().unwrap_or_default().to_owned())),
        None => Err(format!("No agent named \"{name}\" in this project. Leave \"assignee\" out, or use a name from century-board members.").into()),
    }
}

/// Titles of the project's cards that are not finished.
fn open_titles(db: &Connection, workspace: &str) -> Result<Vec<String>> {
    Ok(db
        .prepare_cached(
            "SELECT t.title FROM tasks t WHERE t.workspace_id=?1 AND t.archived_at IS NULL AND NOT EXISTS
               (SELECT 1 FROM project_stages s WHERE s.workspace_id=t.workspace_id AND s.stage=t.stage AND s.done<>0)
             ORDER BY t.updated_at DESC",
        )?
        .query_map([workspace], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?)
}

/// Keeps the "similar card" note of waiting proposals on a local board true: a card made or
/// finished since then changes it.
pub(super) fn refresh_similar(db: &Connection, rows: &mut [Value]) -> Result<()> {
    for r in rows.iter_mut().filter(|r| r["source"] == "cards" && r["status"] == "pending") {
        if space_of(db, r["taskId"].as_str().unwrap_or_default())?.is_none() {
            let titles = open_titles(db, r["workspaceId"].as_str().unwrap_or_default())?;
            cards::mark_similar(&mut r["spec"]["cards"], &titles);
        }
    }
    Ok(())
}

// ------------------------------------------------------------------ the owner's choice

/// The proposal behind a post: this device's own (`mine`), or another device's as its post says.
struct Proposal {
    id: String,
    task: String,
    spec: Value,
    mine: Option<Value>,
    agent: String,
}

fn proposal(db: &Connection, p: &Value) -> Result<Proposal> {
    let task = required(p, "taskId", 160)?;
    let (post, tagged) = request_post(db, task, required(p, "messageId", 160)?)?;
    let id = tagged["id"].as_str().unwrap_or_default().to_owned();
    let mine = row(db, &id).ok();
    let spec = match &mine {
        Some(r) if r["source"] != "cards" || r["taskId"] != task || r["messageId"] != post["id"] => return Err(NOT_CARDS.into()),
        Some(r) => r["spec"].clone(),
        None => prompts::checked_spec(&tagged).map_err(|e| e.to_string())?,
    };
    if !spec["cards"].is_array() {
        return Err(NOT_CARDS.into());
    }
    Ok(Proposal { id, task: task.to_owned(), spec, mine, agent: post["sessionId"].as_str().unwrap_or_default().to_owned() })
}

const NOT_CARDS: &str = "That post does not suggest cards.";

/// What the ledger says was added, in the proposal's order.
fn added(db: &Connection, id: &str) -> Result<Vec<Value>> {
    let rows = query(db, "SELECT idx AS i,card_id AS id,title,assignee FROM card_proposal_items", "WHERE proposal_id=?1 AND state='added' ORDER BY idx", [id])?;
    Ok(rows)
}

fn add(db: &Connection, p: &Value) -> Result<Value> {
    let it = proposal(db, p)?;
    if space_of(db, &it.task)?.is_some() {
        return Err("These cards belong on the Space's task board.".into());
    }
    let picks = cards::checked_picks(&it.spec["cards"], &p["picks"]).map_err(|e| e.to_string())?;
    match &it.mine {
        Some(r) => {
            let new = create(db, r, &picks, true)?;
            finish(db, r, &new, "You", &this_device())?;
            Ok(json!({"id": it.id, "status": "answered", "added": added(db, &it.id)?}))
        }
        None => {
            // The agent's device owns this board: it adds the cards when the choice arrives.
            let label = format!("Add {}", cards::count_cards(picks.len()));
            let body = prompts::answer_body(&it.id, &label, &json!({"choice": "add", "picks": picks}), &this_device());
            let saved = post_human(db, &it.task, &body)?;
            Ok(json!({"id": it.id, "status": "sent", "messageId": saved["id"], "added": []}))
        }
    }
}

/// Creates the picked cards that are not on the project's board yet. `strict`: an assignee that is
/// gone is an error (this window), not left out (a choice from another device).
fn create(db: &Connection, r: &Value, picks: &[Value], strict: bool) -> Result<Vec<Value>> {
    let id = r["id"].as_str().unwrap_or_default();
    let have = added(db, id)?;
    let mut new = Vec::new();
    for pick in picks.iter().filter(|p| !have.iter().any(|h| h["i"] == p["i"])) {
        let goal = r["spec"]["cards"][pick["i"].as_u64().unwrap_or(0) as usize]["goal"].as_str().unwrap_or("");
        let who = pick["assigneeId"].as_str().filter(|w| !w.is_empty());
        let agent = match who.map(|w| by_id(db, SESSIONS, w)).transpose() {
            Ok(Some(s)) if s["workspaceId"] == r["workspaceId"] => Some(s),
            Ok(None) => None,
            _ if strict => return Err(format!("{} is no longer in this project. Choose someone else.", pick["assignee"].as_str().unwrap_or("That agent")).into()),
            _ => None,
        };
        let mut card = json!({"workspaceId": r["workspaceId"], "title": pick["title"], "goal": goal, "position": "end"});
        if let Some(s) = &agent {
            card["participantIds"] = json!([s["id"]]);
        }
        let made = super::create_task(db, &card)?;
        let name = agent.as_ref().map_or("", |s| s["name"].as_str().unwrap_or(""));
        db.execute(
            "INSERT INTO card_proposal_items(proposal_id,idx,state,card_id,title,assignee,updated_at) VALUES(?1,?2,'added',?3,?4,?5,?6)",
            params![id, pick["i"].as_i64(), made["id"].as_str(), pick["title"].as_str(), name, now()],
        )?;
        // The agent that got the card hears about it on the card. The one that suggested it reads
        // it in its own message.
        if let Some(s) = agent.as_ref().filter(|s| s["id"] != r["sessionId"]) {
            let body = format!("The owner gave you this card: {}{}{goal}", pick["title"].as_str().unwrap_or(""), if goal.is_empty() { "" } else { "\n\n" });
            let saved = save_message_with_id(db, &json!({"taskId": made["id"], "kind": "question", "body": body, "author": "You", "recipientId": s["id"]}), &new_id())?;
            super::collaboration::route(db, &saved, None)?;
        }
        new.push(json!({"i": pick["i"], "id": made["id"], "title": pick["title"], "assignee": name}));
    }
    Ok(new)
}

/// Before the relay calls for a Space: writes each card to add as `sending` and returns it.
fn claim(db: &Connection, p: &Value) -> Result<Value> {
    let it = proposal(db, p)?;
    let picks = cards::checked_picks(&it.spec["cards"], &p["picks"]).map_err(|e| e.to_string())?;
    if it.mine.is_none() {
        // The agent's device must hear about the cards: check that before any is made.
        super::space_channels::ensure_post_reaches_room(db, &it.task, None)?;
    }
    let mut told = it.mine.as_ref().map(|r| added_in(&it.spec, &r["answer"])).unwrap_or_default();
    told.extend(added_in_thread(db, &it)?);
    let have = added(db, &it.id)?;
    let mut send = Vec::new();
    for pick in picks {
        let i = pick["i"].as_i64().unwrap_or(0);
        if have.iter().any(|h| h["i"] == i) {
            continue;
        }
        if let Some(there) = told.iter().find(|h| h["i"] == i) {
            // Another of the owner's devices added it.
            keep(db, &it.id, there)?;
            continue;
        }
        let before: Option<(String, String)> = db
            .query_row("SELECT title,known FROM card_proposal_items WHERE proposal_id=?1 AND idx=?2", params![it.id, i], |r| Ok((r.get(0)?, r.get(1)?)))
            .optional()?;
        let known = match &before {
            Some((_, known)) => serde_json::from_str(known).unwrap_or(json!([])),
            None => json!(p["existing"].as_array().into_iter().flatten().filter(|c| c["title"] == pick["title"]).map(|c| c["id"].clone()).collect::<Vec<_>>()),
        };
        db.execute(
            "INSERT INTO card_proposal_items(proposal_id,idx,state,title,assignee,known,updated_at) VALUES(?1,?2,'sending',?3,?4,?5,?6)
             ON CONFLICT(proposal_id,idx) DO UPDATE SET assignee=excluded.assignee,updated_at=excluded.updated_at",
            params![it.id, i, pick["title"].as_str(), pick["assignee"].as_str(), known.to_string(), now()],
        )?;
        let mut item = pick.clone();
        item["goal"] = it.spec["cards"][i as usize]["goal"].clone();
        item["key"] = json!(format!("cp-{}-{i}", it.id));
        item["known"] = known;
        if let Some((title, _)) = before {
            // Sent before, answer unknown: it keeps the title it was sent with.
            item["title"] = json!(title);
            item["sentBefore"] = json!(title);
        }
        send.push(item);
    }
    Ok(json!({"id": it.id, "agentSessionId": it.agent, "send": send}))
}

/// Marks a card another device added.
fn keep(db: &Connection, id: &str, card: &Value) -> Result<bool> {
    Ok(db.execute(
        "INSERT INTO card_proposal_items(proposal_id,idx,state,card_id,title,assignee,updated_at) VALUES(?1,?2,'added',?3,?4,?5,?6)
         ON CONFLICT(proposal_id,idx) DO UPDATE SET state='added',card_id=excluded.card_id,title=excluded.title,
           assignee=excluded.assignee,updated_at=excluded.updated_at WHERE state<>'added'",
        params![id, card["i"].as_i64(), card["id"].as_str(), card["title"].as_str(), card["assignee"].as_str().unwrap_or(""), now()],
    )? == 1)
}

fn added_in(spec: &Value, answer: &Value) -> Vec<Value> {
    cards::checked_added(&spec["cards"], &answer["added"])
}

/// Cards that people's answers and the agent device's outcomes in this conversation say were added.
fn added_in_thread(db: &Connection, it: &Proposal) -> Result<Vec<Value>> {
    let posts: Vec<(Option<String>, String)> = db
        .prepare("SELECT session_id,body FROM messages WHERE task_id=?1 AND instr(body,?2)>0 AND quote_of IS NULL ORDER BY seq")?
        .query_map(params![it.task, it.id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    let mut out = Vec::new();
    for (session, body) in posts {
        let ok = match prompts::marker(&body) {
            Some((prompts::Tag::Answer, v)) if session.is_none() && v["id"] == it.id.as_str() => Some(v),
            Some((prompts::Tag::Status, v)) if session.as_deref() == Some(&it.agent) && v["id"] == it.id.as_str() => Some(v),
            _ => None,
        };
        if let Some(v) = ok {
            out.extend(added_in(&it.spec, &v));
        }
    }
    Ok(out)
}

/// After the relay calls: the outcome in the conversation, or the answer to the agent's device.
fn record(db: &Connection, p: &Value) -> Result<Value> {
    let it = proposal(db, p)?;
    let all = added(db, &it.id)?;
    let told = match &it.mine {
        Some(r) => added_in(&it.spec, &r["answer"]),
        None => added_in_thread(db, &it)?,
    };
    let new: Vec<Value> = all.iter().filter(|a| !told.iter().any(|t| t["i"] == a["i"])).cloned().collect();
    if new.is_empty() {
        return Ok(json!({"id": it.id, "status": if all.is_empty() { "pending" } else { "answered" }, "added": all}));
    }
    match &it.mine {
        Some(r) => {
            finish(db, r, &new, "You", &this_device())?;
            Ok(json!({"id": it.id, "status": "answered", "added": all}))
        }
        None => {
            let body = prompts::answer_body(&it.id, &label(&it.spec, all.len()), &json!({"choice": "add", "added": all}), &this_device());
            let saved = post_human(db, &it.task, &body)?;
            Ok(json!({"id": it.id, "status": "sent", "messageId": saved["id"], "added": all}))
        }
    }
}

fn label(spec: &Value, n: usize) -> String {
    let total = spec["cards"].as_array().map_or(0, Vec::len);
    if n == total { format!("Added {}", cards::count_cards(n)) } else { format!("Added {n} of {}", cards::count_cards(total)) }
}

/// Records the outcome on the agent's device, posts it for every device and tells the agent once.
/// `new` are the cards this confirmation added; nothing new changes nothing.
fn finish(db: &Connection, r: &Value, new: &[Value], by: &str, device: &str) -> Result<()> {
    if new.is_empty() {
        return Ok(());
    }
    let id = r["id"].as_str().unwrap_or_default();
    let all = added(db, id)?;
    let words = label(&r["spec"], all.len());
    let t = now();
    db.execute(
        "UPDATE agent_prompts SET status='answered',answer=?2,answer_label=?3,answered_by=?4,answered_device=?5,answered_at=?6,delivered=1 WHERE id=?1",
        params![id, json!({"choice": "add", "added": all}).to_string(), words, super::clipped(by, 120), super::clipped(device, 80), t],
    )?;
    let Some(task) = r["taskId"].as_str() else { return Ok(()) };
    let status = prompts::cards_status_body(id, &words, by, device, t, &all);
    post(db, task, r["sessionId"].as_str(), "", &status)?;
    let mut text = if new.len() == all.len() {
        format!("The owner chose from your suggested cards. {words}:")
    } else {
        format!("The owner added {} more of your suggested cards:", new.len())
    };
    for c in new {
        text.push_str(&format!("\n- {} (card {}){}", c["title"].as_str().unwrap_or(""), c["id"].as_str().unwrap_or(""),
            c["assignee"].as_str().filter(|a| !a.is_empty()).map(|a| format!(" for {a}")).unwrap_or_default()));
    }
    tell_agent(db, r, task, text, &all, new, by, device)
}

/// "Do not use", from this device or another one. The list stays in the conversation, and its
/// cards can still be added from there.
pub(super) fn dismiss(db: &Connection, r: &Value, p: &Value, by: &str, device: &str) -> Result<Value> {
    if p["choice"] != "reject" {
        return Err("Suggested cards are added from the list, by the owner.".into());
    }
    let id = r["id"].as_str().unwrap_or_default();
    if r["status"] != "pending" {
        return Err(format!("Already answered: {}.", r["answerLabel"].as_str().unwrap_or("")).into());
    }
    let (words, t) = ("Not used", now());
    db.execute(
        "UPDATE agent_prompts SET status='answered',answer=?2,answer_label=?3,answered_by=?4,answered_device=?5,answered_at=?6,delivered=1 WHERE id=?1",
        params![id, json!({"choice": "reject", "added": []}).to_string(), words, super::clipped(by, 120), super::clipped(device, 80), t],
    )?;
    if let Some(task) = r["taskId"].as_str() {
        post(db, task, r["sessionId"].as_str(), "", &prompts::cards_status_body(id, words, by, device, t, &[]))?;
        tell_agent(db, r, task, "The owner did not use your suggested cards. Nothing was added.".into(), &[], &[], by, device)?;
    }
    row(db, id)
}

#[allow(clippy::too_many_arguments)]
fn tell_agent(db: &Connection, r: &Value, task: &str, mut text: String, all: &[Value], new: &[Value], by: &str, device: &str) -> Result<()> {
    let left: Vec<Value> = r["spec"]["cards"].as_array().into_iter().flatten().enumerate()
        .filter(|(i, _)| !all.iter().any(|a| a["i"] == *i))
        .map(|(i, c)| json!({"i": i, "title": c["title"]}))
        .collect();
    if !left.is_empty() && !new.is_empty() {
        text.push_str("\nNot added:");
        for c in &left {
            text.push_str(&format!("\n- {}", c["title"].as_str().unwrap_or("")));
        }
    }
    if !left.is_empty() {
        text.push_str("\nDo not create the others yourself: the owner can still add them from the list.");
    }
    let result = json!({"id": r["id"], "status": if all.is_empty() { "rejected" } else { "answered" },
        "added": new, "notAdded": left, "by": by, "device": device});
    let saved = save_message_with_id(db, &json!({"taskId": task, "kind": "note", "body": format!("{text}\n```{FENCE}\n{result}\n```"),
        "author": "You", "recipientId": r["sessionId"]}), &new_id())?;
    super::collaboration::route(db, &saved, None)
}

/// A person's choice from another device, for one of this device's proposals. In a Space the other
/// device already added the cards and says which; elsewhere they are created here, once.
pub(super) fn on_imported(db: &Connection, r: &Value, answer: &Value, message: &Value) -> Result<()> {
    let task = message["taskId"].as_str().unwrap_or_default();
    let device = prompts::device_of_author(message["author"].as_str().unwrap_or("")).map(str::to_owned)
        .or_else(|| answer["device"].as_str().map(str::to_owned)).unwrap_or_else(|| "another device".into());
    let new = if space_of(db, task)?.is_some() {
        let mut new = Vec::new();
        for card in added_in(&r["spec"], answer) {
            if keep(db, r["id"].as_str().unwrap_or_default(), &card)? {
                new.push(card);
            }
        }
        new
    } else {
        // An invalid choice is ignored, like any other late or invalid answer.
        match cards::checked_picks(&r["spec"]["cards"], &answer["picks"]) {
            Ok(picks) => create(db, r, &picks, false)?,
            Err(_) => return Ok(()),
        }
    };
    finish(db, r, &new, "You", &device)
}

/// A post arriving from another device, for tests: a person's (`agent` None) or an agent's.
#[cfg(test)]
impl super::Store {
    pub(crate) fn test_import(&self, task: &str, agent: Option<&str>, author: &str, body: &str) {
        let db = self.db.lock().unwrap();
        let saved = save_message_with_id(&db, &json!({"taskId": task, "sessionId": agent, "kind": "note", "body": body, "author": author}), &new_id()).unwrap();
        super::agent_prompts::on_imported(&db, &saved).unwrap();
    }
}

#[cfg(test)]
mod tests;
