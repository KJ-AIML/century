use super::*;

pub(super) fn join(db: &Connection, task: &str, session: &str) -> Result<()> {
    db.execute(
        "INSERT OR IGNORE INTO task_participants(task_id,session_id) VALUES(?1,?2)",
        params![task, session],
    )?;
    Ok(())
}

pub(super) fn participate(db: &Connection, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    let session = required(p, "sessionId", 160)?;
    let joined = p["joined"]
        .as_bool()
        .ok_or("Choose whether the session is joining or leaving.")?;
    let record = by_id(db, TASKS, task)?;
    same_workspace(
        &by_id(db, SESSIONS, session)?,
        field(&record, "workspaceId"),
    )?;
    if joined {
        join(db, task, session)?;
    } else {
        db.execute(
            "DELETE FROM task_participants WHERE task_id=?1 AND session_id=?2",
            params![task, session],
        )?;
        db.execute(
            "UPDATE sessions SET task_id=NULL,updated_at=?3 WHERE id=?1 AND task_id=?2",
            params![session, task, now()],
        )?;
        team_mirror::retire_orphan_proxies(db)?;
    }
    Ok(json!({"taskId":task,"sessionId":session,"joined":joined}))
}

pub(super) fn members(db: &Connection, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    by_id(db, TASKS, task)?;
    Ok(Value::Array(query(
        db,
        SESSIONS,
        "WHERE id IN (SELECT session_id FROM task_participants WHERE task_id=?1)
        ORDER BY name COLLATE NOCASE,id",
        [task],
    )?))
}

pub(super) fn default_name(db: &Connection, workspace: &str, provider: &str) -> Result<String> {
    let mut stmt = db.prepare_cached("SELECT name FROM sessions WHERE workspace_id=?1")?;
    let existing = stmt
        .query_map([workspace], |r| r.get::<_, String>(0))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    let taken: std::collections::HashSet<_> =
        existing.iter().map(|s| s.to_ascii_lowercase()).collect();
    for n in 1..=taken.len() + 1 {
        let name = format!("{provider} {n}");
        if !taken.contains(&name.to_ascii_lowercase()) {
            return Ok(name);
        }
    }
    unreachable!("N names cannot occupy N + 1 distinct labels")
}

/// Who a post is a turn for (KJ's real use: "@Loki …" reached Wings too).
#[derive(Debug, PartialEq)]
pub(super) enum Audience {
    /// Every participant of the card except the author: a person's post that names no agent.
    Everyone,
    /// Only these sessions: the recipient, the asker a reply answers, or the @mentioned agents.
    Only(Vec<String>),
    /// No agent: an agent's post that names no one, or a reply to a person.
    Nobody,
}

pub(super) fn audience(db: &Connection, message: &Value) -> Result<Audience> {
    if let Some(to) = message["recipientId"].as_str() {
        return Ok(Audience::Only(vec![to.to_owned()]));
    }
    // Turn-taking (store/turns.rs): the posting device decided once and wrote it in the post;
    // a later choice about another post wakes no one itself.
    let body = message["body"].as_str().unwrap_or("");
    if super::turns::turn_of(body).is_some() {
        return Ok(Audience::Nobody);
    }
    if let Some(route) = super::turns::route_of(body) {
        let to: Vec<String> = route["to"].as_array().into_iter().flatten()
            .filter_map(|v| v.as_str().map(str::to_owned)).collect();
        return Ok(if to.is_empty() { Audience::Nobody } else { Audience::Only(to) });
    }
    if message["quoteOf"].is_string() || field(message, "kind") == "reply" {
        return Ok(Audience::Nobody);
    }
    let roster = roster(db, field(message, "taskId"))?;
    let named = mentioned(body, &roster);
    if named.everyone {
        return Ok(Audience::Everyone);
    }
    if !named.ids.is_empty() {
        return Ok(Audience::Only(named.ids));
    }
    Ok(if message["sessionId"].is_string() { Audience::Nobody } else { Audience::Everyone })
}

/// Everyone who can be @mentioned on a card: the named sessions of its workspace.
pub(super) fn roster(db: &Connection, task: &str) -> Result<Vec<(String, String)>> {
    let task = by_id(db, TASKS, task)?;
    let mut stmt = db.prepare_cached(
        "SELECT id,name FROM sessions WHERE workspace_id=?1 AND name<>''
         AND id NOT IN (SELECT session_id FROM deleted_sessions)",
    )?;
    let roster = stmt
        .query_map([field(&task, "workspaceId")], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(roster)
}

#[derive(Debug, Default, PartialEq)]
pub(super) struct Mentions {
    pub ids: Vec<String>,
    pub everyone: bool,
    /// Written like a mention, but no session here has that name.
    pub unknown: Vec<String>,
}

fn word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_'
}

fn outside_code(body: &str) -> String {
    let mut text = String::with_capacity(body.len());
    for (i, block) in body.split("```").enumerate() {
        if i % 2 == 0 {
            for (j, span) in block.split('`').enumerate() {
                text.push_str(if j % 2 == 0 { span } else { " " });
            }
        }
        text.push(' ');
    }
    text
}

fn starts_with_name(rest: &str, name: &str) -> bool {
    rest.starts_with(name) && !rest[name.len()..].chars().next().is_some_and(word)
}

/// The name in "@name …" as far as it can be told. Not the owner, and not a package or an address
/// ("@types/node", "@example.com").
fn unknown_name(rest: &str) -> Option<String> {
    let first = rest.chars().next().filter(|c| c.is_alphabetic())?;
    let part = |c: char| if first.is_ascii() { word(c) || c == '-' } else { !c.is_whitespace() && !c.is_ascii_punctuation() };
    let end = rest.find(|c| !part(c)).unwrap_or(rest.len());
    let (name, after) = rest.split_at(end);
    let mut after = after.chars();
    let joined = match after.next() {
        Some('/') => true,
        Some('.') => after.next().is_some_and(word),
        _ => false,
    };
    let name = name.trim_end_matches('-');
    (!joined && !name.eq_ignore_ascii_case("you") && name.chars().count() <= 40).then(|| name.to_owned())
}

impl Store {
    /// What an agent hears after a post that names nobody here: otherwise it waits for an answer
    /// from somebody who was never told. None when every name is known.
    pub fn mention_notice(&self, task: &str, body: &str) -> Option<String> {
        let db = self.db.lock().ok()?;
        let roster = roster(&db, task).ok()?;
        let unknown = mentioned(body, &roster).unknown;
        if unknown.is_empty() {
            return None;
        }
        let mut names: Vec<String> = roster.into_iter().map(|(_, n)| format!("@{n}")).collect();
        names.sort();
        names.dedup();
        let more = names.len().saturating_sub(12);
        names.truncate(12);
        let list = names.join(", ") + &if more > 0 { format!(" and {more} more") } else { String::new() };
        let asked = unknown.iter().map(|n| format!("@{n}")).collect::<Vec<_>>().join(", ");
        Some(format!("Posted, but no agent here is called {asked}, so no agent was told by that name. Names here: {list}."))
    }
}

/// `@Name` outside code, matched like the composer's mention chips (ui/views.js
/// mentionedSessions): not after an ASCII word character or `@`, not before an ASCII word
/// character, longest name first, case-sensitive. `@Everyone` / `@everyone` address everyone.
/// Two sessions with one name are both addressed.
pub(super) fn mentioned(body: &str, roster: &[(String, String)]) -> Mentions {
    let text = outside_code(body);
    let mut names: Vec<&str> = roster.iter().map(|(_, n)| n.as_str()).collect();
    names.extend(["Everyone", "everyone"]);
    names.sort_by_key(|n| std::cmp::Reverse(n.len()));
    names.dedup();
    let mut out = Mentions::default();
    for (at, _) in text.match_indices('@') {
        if text[..at].chars().next_back().is_some_and(|c| word(c) || c == '@') {
            continue;
        }
        let rest = &text[at + 1..];
        let Some(name) = names.iter().find(|n| starts_with_name(rest, n)) else {
            if let Some(name) = unknown_name(rest).filter(|n| !out.unknown.contains(n)) {
                out.unknown.push(name);
            }
            continue;
        };
        let people: Vec<&String> = roster.iter().filter(|(_, n)| n == name).map(|(id, _)| id).collect();
        if people.is_empty() {
            out.everyone = true;
        }
        for id in people {
            if !out.ids.contains(id) {
                out.ids.push(id.clone());
            }
        }
    }
    out
}

pub(super) fn route(db: &Connection, message: &Value, original_run: Option<&str>) -> Result<()> {
    let sender = message["sessionId"].as_str();
    let kind = field(message, "kind");
    let audience = audience(db, message)?;
    // An agent's @mention asks that agent to act, whatever the post's kind.
    let wake = matches!(kind, "question" | "reply")
        || (message["recipientId"].is_null() && matches!(audience, Audience::Only(_)));
    let targets = match audience {
        Audience::Nobody => return Ok(()),
        Audience::Only(ids) => ids,
        Audience::Everyone => {
            let mut stmt = db.prepare_cached(&format!(
                "SELECT session_id FROM task_participants WHERE task_id=?1 AND session_id NOT IN ({})",
                super::swaps::ON_HOLD
            ))?;
            let ids = stmt
                .query_map([field(message, "taskId")], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            ids
        }
    };
    for to in targets.iter().filter(|id| Some(id.as_str()) != sender) {
        db.execute("INSERT OR IGNORE INTO board_deliveries(message_id,session_id,run_id,state)
            SELECT ?1,s.id,coalesce(?4,s.run_id),CASE WHEN ?2 AND s.mode='managed'
                AND (?4 IS NULL OR ?4=s.run_id) AND s.status NOT IN ('offline','stopped','failed')
                THEN 'queued' ELSE 'inbox' END FROM sessions s WHERE s.id=?3",
            params![field(message,"id"),wake,to,original_run])?;
    }
    Ok(())
}

pub(super) fn inbox(db: &Connection, p: &Value) -> Result<Value> {
    let session = required(p, "sessionId", 160)?;
    by_id(db, SESSIONS, session)?;
    let after = match p.get("after") {
        None | Some(Value::Null) => None,
        Some(v) => Some(
            v.as_i64()
                .filter(|n| *n >= 0)
                .ok_or("after must be a non-negative integer message sequence.")?,
        ),
    };
    // The cursor order uses the persistent message sequence. Pending and failed handoffs stay on their task.
    let page_order = if after.is_some() { "ASC" } else { "DESC" };
    let clause = format!(
        "WHERE seq IN (SELECT m.seq FROM messages m JOIN board_deliveries d ON d.message_id=m.id
        WHERE d.session_id=?1 AND m.seq>?2 AND NOT EXISTS (
            SELECT 1 FROM handoffs h WHERE h.message_id=m.id AND h.delivery IN ('pending','failed'))
        ORDER BY m.seq {page_order} LIMIT 200) ORDER BY seq"
    );
    let mut rows = query(db, MESSAGES, &clause, params![session, after.unwrap_or(0)])?;
    super::agent_activity::mark_handled(db, session, &mut rows)?;
    super::turns::annotate(&mut rows);
    Ok(Value::Array(rows))
}

pub(super) fn claim(db: &Connection) -> Result<Value> {
    let base="SELECT d.message_id AS messageId,d.session_id AS sessionId,d.run_id AS runId,
        m.task_id AS taskId,t.title,t.goal,m.author,m.session_id AS authorSessionId,m.kind,m.body,
        m.reply_to AS replyTo,m.quote_of AS quoteOf,q.body AS questionBody
        FROM board_deliveries d JOIN messages m ON m.id=d.message_id JOIN tasks t ON t.id=m.task_id
        JOIN sessions s ON s.id=d.session_id AND s.run_id=d.run_id LEFT JOIN messages q ON q.id=m.reply_to";
    let mut rows=query(db,base,"WHERE d.state='queued' AND d.next_attempt<=?1 AND s.mode='managed'
        AND s.status IN ('ready','review')
        AND s.id NOT IN (SELECT from_id FROM agent_swaps WHERE returned_at IS NULL)
        AND s.id NOT IN (SELECT session_id FROM paused_agents)
        AND NOT EXISTS(SELECT 1 FROM requests a WHERE a.session_id=s.id AND a.run_id=s.run_id AND a.status IN ('pending','sending'))
        AND NOT EXISTS(SELECT 1 FROM board_deliveries other WHERE other.session_id=s.id AND other.run_id=s.run_id AND other.state='claimed')
        ORDER BY m.seq,d.session_id LIMIT 1",[now()])?;
    let Some(mut record) = rows.pop() else {
        return Ok(Value::Null);
    };
    if let Some(body) = record["body"].as_str().map(str::to_owned) {
        record["body"] = Value::String(super::turns::strip(&body).to_owned());
    }
    let claim_id = new_id();
    db.execute(
        "UPDATE board_deliveries SET state='claimed',claim_id=?3
        WHERE message_id=?1 AND session_id=?2 AND state='queued'",
        params![
            field(&record, "messageId"),
            field(&record, "sessionId"),
            claim_id
        ],
    )?;
    record["claimId"] = Value::String(claim_id);
    Ok(record)
}

pub(super) fn finish(db: &Connection, p: &Value) -> Result<Value> {
    let message = required(p, "messageId", 160)?;
    let session = required(p, "sessionId", 160)?;
    let run = required(p, "runId", 160)?;
    let claim = required(p, "claimId", 160)?;
    let outcome = choice(
        required(p, "outcome", 32)?,
        &["delivered", "queued", "uncertain", "inbox"],
        "delivery outcome",
    )?;
    let (state,stored_claim): (String,Option<String>)=db.query_row(
        "SELECT state,claim_id FROM board_deliveries WHERE message_id=?1 AND session_id=?2 AND run_id=?3",
        params![message,session,run],|r|Ok((r.get(0)?,r.get(1)?))).optional()?.ok_or("This board delivery belongs to another run.")?;
    if Some(claim) != stored_claim.as_deref() {
        return Err("This board delivery claim has been replaced.".into());
    }
    if state == outcome && stored_claim.is_some() {
        return Ok(Value::Bool(true));
    }
    if state != "claimed" {
        return Err("This board delivery is no longer claimed.".into());
    }
    let target = by_id(db, SESSIONS, session)?;
    let next = if outcome == "queued" && (target["runId"] != run || ended(field(&target, "status")))
    {
        "inbox"
    } else {
        outcome
    };
    db.execute("UPDATE board_deliveries SET state=?4,next_attempt=?5 WHERE message_id=?1 AND session_id=?2 AND run_id=?3",
        params![message,session,run,next,if next=="queued"{now()+750}else{0}])?;
    Ok(Value::Bool(true))
}
