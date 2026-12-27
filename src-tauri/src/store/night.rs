//! The night shift and routines: work an agent starts while the owner is not there.
//!
//! A shift belongs to one project on this device. The owner ticks cards and who does each; when it
//! starts, every agent gets its first card as a post, and the next one when that is answered. The
//! rules: a part of the plan is kept (`keep`, on top of the stop line), an amount per agent on an API
//! key (`usd`), questions stay in Needs you without a notice until the end, nothing is merged (the
//! brief says so; Century cannot enforce it), and at `end_min` no more cards are handed out.
//!
//! A routine is one brief for one agent at set days and a time. Its answers are posts on its own card.
//! A time that passed while Century was closed or the computer slept is recorded as missed, never
//! caught up. Three runs in a row without an answer turn it off.
//!
//! Ops (the app itself only): `night.shift {workspaceId, keep?, usd?, startMin?, endMin?, nightly?}`,
//! `night.card {workspaceId, taskId, sessionId?, picked}`, `night.go {workspaceId, action: "plan" |
//! "now" | "stop"}`, `routine.save`, `routine.enable {id, enabled}`, `routine.delete {id}`,
//! `routine.run {id}`, `night.folders` (projects whose newest commit the next tick needs) and
//! `night.tick {commits}` → `{start: [session ids], awake}`.
use super::*;

const MINUTE: i64 = 60_000;
/// A start this late still happens; later it is missed.
const LATE_SHIFT: i64 = 60 * MINUTE;
const LATE_ROUTINE: i64 = 30 * MINUTE;
/// A routine's agent that said nothing for this long did not do it.
const NO_ANSWER: i64 = 180 * MINUTE;
const FAILS: i64 = 3;

/// Agents at work in a running shift: their questions wait without a notice.
pub(super) const QUIET: &str = "SELECT c.session_id FROM night_cards c JOIN night_shifts n ON n.workspace_id=c.workspace_id
    WHERE n.state='running' AND c.picked=1";

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS night_shifts(
            workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
            keep REAL NOT NULL DEFAULT 30, usd REAL NOT NULL DEFAULT 3,
            start_min INTEGER NOT NULL DEFAULT 1380, end_min INTEGER NOT NULL DEFAULT 420, nightly INTEGER NOT NULL DEFAULT 0,
            state TEXT NOT NULL DEFAULT 'off', starts_at INTEGER NOT NULL DEFAULT 0, ends_at INTEGER NOT NULL DEFAULT 0,
            last_from INTEGER NOT NULL DEFAULT 0, last_until INTEGER NOT NULL DEFAULT 0, note TEXT NOT NULL DEFAULT '');
         CREATE TABLE IF NOT EXISTS night_cards(
            workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
            task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
            session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
            picked INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
            message_id TEXT, sent_at INTEGER NOT NULL DEFAULT 0, answer_id TEXT, done_at INTEGER NOT NULL DEFAULT 0, base_usd REAL);
         CREATE TABLE IF NOT EXISTS routines(
            id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
            session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, task_id TEXT,
            title TEXT NOT NULL, body TEXT NOT NULL, days INTEGER NOT NULL, at_min INTEGER NOT NULL, only_new INTEGER NOT NULL DEFAULT 0,
            enabled INTEGER NOT NULL DEFAULT 1, off_reason TEXT NOT NULL DEFAULT '', fails INTEGER NOT NULL DEFAULT 0,
            last_due INTEGER NOT NULL, created_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS routine_runs(
            seq INTEGER PRIMARY KEY, routine_id TEXT NOT NULL REFERENCES routines(id) ON DELETE CASCADE,
            at INTEGER NOT NULL, state TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', task_id TEXT, message_id TEXT, answer_id TEXT);
         CREATE INDEX IF NOT EXISTS routine_runs_of ON routine_runs(routine_id, seq);",
    )?;
    Ok(())
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("night.") || op.starts_with("routine.")
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "night.shift" => {
            let ws = project(db, p)?;
            for (key, column, max) in [("keep", "keep", 90.0), ("usd", "usd", 1000.0), ("startMin", "start_min", 1439.0), ("endMin", "end_min", 1439.0), ("nightly", "nightly", 1.0)] {
                if p[key].is_null() {
                    continue;
                }
                let v = p[key].as_f64().or(p[key].as_bool().map(f64::from)).filter(|v| (0.0..=max).contains(v)).ok_or("That rule can't be saved.")?;
                db.execute(&format!("UPDATE night_shifts SET {column}=?2 WHERE workspace_id=?1"), params![ws, v])?;
            }
            // A changed time moves the shift that is planned or running.
            let row = shift(db, &ws)?;
            if row["state"] == "planned" && !(p["startMin"].is_null() && p["nightly"].is_null()) || row["state"] == "off" && p["nightly"] == true {
                plan(db, &ws)?;
            }
            if row["state"] == "running" && !p["endMin"].is_null() {
                db.execute("UPDATE night_shifts SET ends_at=?2 WHERE workspace_id=?1", params![ws, next_at(db, int(&row, "endMin"))?])?;
            }
            Ok(json!(true))
        }
        "night.card" => {
            let ws = project(db, p)?;
            let task = by_id(db, TASKS, required(p, "taskId", 160)?)?;
            same_workspace(&task, &ws)?;
            let id = field(&task, "id");
            let picked = p["picked"].as_bool().ok_or("Missing picked.")?;
            let agent = match optional(p, "sessionId", 160)? {
                Some(agent) => {
                    worker(db, &ws, agent)?;
                    agent.to_owned()
                }
                None => db.query_row("SELECT session_id FROM night_cards WHERE task_id=?1", [id], |r| r.get(0)).optional()?.ok_or("Choose who does this card.")?,
            };
            // A card already handed out in this shift keeps its state, unless another agent gets it.
            db.execute(
                "INSERT INTO night_cards(workspace_id,task_id,session_id,picked) VALUES(?1,?2,?3,?4)
                 ON CONFLICT(task_id) DO UPDATE SET workspace_id=excluded.workspace_id,picked=excluded.picked,session_id=excluded.session_id,
                   state=CASE WHEN session_id=excluded.session_id AND (excluded.picked=0 OR (SELECT state FROM night_shifts WHERE workspace_id=?1)='running') THEN state ELSE '' END,
                   note=''",
                params![ws, id, agent, picked],
            )?;
            Ok(json!(true))
        }
        "night.go" => {
            let ws = project(db, p)?;
            let picked: i64 = db.query_row("SELECT count(*) FROM night_cards WHERE workspace_id=?1 AND picked=1 AND state<>'done'", [&ws], |r| r.get(0))?;
            match p["action"].as_str() {
                Some("stop") if shift(db, &ws)?["state"] == "running" => finish(db, &ws, now())?,
                Some("stop") => {
                    db.execute("UPDATE night_shifts SET state='off',nightly=0,note='' WHERE workspace_id=?1", [&ws])?;
                }
                _ if picked == 0 => return Err("Tick at least one card first.".into()),
                Some("plan") => plan(db, &ws)?,
                Some("now") => begin(db, &ws)?,
                _ => return Err("Unknown shift action.".into()),
            }
            Ok(json!(true))
        }
        "routine.save" => save_routine(db, p),
        "routine.enable" => {
            let on = p["enabled"].as_bool().ok_or("Missing enabled.")?;
            let id = required(p, "id", 160)?;
            // Turned on again, it waits for its next time.
            db.execute("UPDATE routines SET enabled=?2,off_reason='',fails=0,last_due=?3 WHERE id=?1", params![id, on, now()])?;
            Ok(json!(true))
        }
        "routine.delete" => {
            db.execute("DELETE FROM routine_runs WHERE routine_id=?1", [required(p, "id", 160)?])?;
            db.execute("DELETE FROM routines WHERE id=?1", [required(p, "id", 160)?])?;
            Ok(json!(true))
        }
        "routine.run" => {
            let r = by_id(db, ROUTINES, required(p, "id", 160)?)?;
            Ok(json!({"start": [run_routine(db, &r, now())?]}))
        }
        "night.folders" => folders(db),
        "night.tick" => tick(db, p),
        _ => Err("Unknown night shift action.".into()),
    }
}

fn int(row: &Value, key: &str) -> i64 {
    row[key].as_i64().unwrap_or(0)
}
fn flag(row: &Value, key: &str) -> bool {
    int(row, key) != 0
}

/// The project, with a shift row to change.
fn project(db: &Connection, p: &Value) -> Result<String> {
    let id = required(p, "workspaceId", 160)?;
    if by_id(db, WORKSPACES, id)?["sample"] == true {
        return Err("Use one of your own projects.".into());
    }
    db.execute("INSERT OR IGNORE INTO night_shifts(workspace_id) VALUES(?1)", [id])?;
    Ok(id.to_owned())
}

/// Only an agent Century can start by itself on this device.
fn worker(db: &Connection, ws: &str, id: &str) -> Result<()> {
    let ok: bool = db.query_row(
        &format!("SELECT EXISTS(SELECT 1 FROM sessions s WHERE s.id=?1 AND s.workspace_id=?2 AND {})", agent_autostart::ELIGIBLE),
        [id, ws],
        |r| r.get(0),
    )?;
    if ok { Ok(()) } else { Err("Choose an agent Century runs on this computer.".into()) }
}

const SHIFTS: &str = "SELECT * FROM (SELECT workspace_id AS id,workspace_id AS workspaceId,keep,usd,start_min AS startMin,end_min AS endMin,nightly,state,
    starts_at AS startsAt,ends_at AS endsAt,last_from AS lastFrom,last_until AS lastUntil,note FROM night_shifts)";
const CARDS: &str = "SELECT c.workspace_id AS workspaceId,c.task_id AS taskId,c.session_id AS sessionId,c.picked,c.state,c.note,c.message_id AS messageId,
    c.sent_at AS sentAt,c.answer_id AS answerId,c.done_at AS doneAt,c.base_usd AS baseUsd,t.title,s.name FROM night_cards c
    JOIN tasks t ON t.id=c.task_id AND t.archived_at IS NULL
    JOIN sessions s ON s.id=c.session_id AND s.id NOT IN (SELECT session_id FROM deleted_sessions)";
const ROUTINES: &str = "SELECT * FROM (SELECT id,workspace_id AS workspaceId,session_id AS sessionId,task_id AS taskId,title,body,days,at_min AS atMin,
    only_new AS onlyNew,enabled,off_reason AS offReason,fails,last_due AS lastDue,created_at AS createdAt FROM routines
    WHERE session_id NOT IN (SELECT session_id FROM deleted_sessions))";
const RUNS: &str = "SELECT seq,routine_id AS routineId,at,state,note,task_id AS taskId,message_id AS messageId,answer_id AS answerId FROM routine_runs";

fn shift(db: &Connection, ws: &str) -> Result<Value> {
    by_id(db, SHIFTS, ws)
}

/// Local clock time `min` on the day `days` before today, in ms.
fn local(db: &Connection, days: i64, min: i64) -> Result<i64> {
    Ok(db.query_row(
        "SELECT unixepoch(date('now','localtime',?1)||?2,'utc')*1000",
        params![format!("-{days} days"), format!(" {:02}:{:02}:00", min / 60, min % 60)],
        |r| r.get(0),
    )?)
}
/// The next time the clock says `min`.
fn next_at(db: &Connection, min: i64) -> Result<i64> {
    let today = local(db, 0, min)?;
    if today > now() { Ok(today) } else { local(db, -1, min) }
}
fn clock(db: &Connection, at: i64) -> Result<String> {
    Ok(db.query_row("SELECT strftime('%H:%M',?1/1000,'unixepoch','localtime')", [at], |r| r.get(0))?)
}

fn plan(db: &Connection, ws: &str) -> Result<()> {
    let at = next_at(db, int(&shift(db, ws)?, "startMin"))?;
    db.execute("UPDATE night_shifts SET state='planned',starts_at=?2,note='' WHERE workspace_id=?1", params![ws, at])?;
    Ok(())
}

fn begin(db: &Connection, ws: &str) -> Result<()> {
    let until = next_at(db, int(&shift(db, ws)?, "endMin"))?;
    db.execute("DELETE FROM night_cards WHERE workspace_id=?1 AND (picked=0 OR state='done')", [ws])?;
    db.execute("UPDATE night_cards SET state='',note='',message_id=NULL,sent_at=0,answer_id=NULL,done_at=0,base_usd=NULL WHERE workspace_id=?1", [ws])?;
    db.execute(
        "UPDATE night_shifts SET state='running',starts_at=?2,ends_at=?3,last_from=?2,last_until=0,note='' WHERE workspace_id=?1",
        params![ws, now(), until],
    )?;
    Ok(())
}

fn finish(db: &Connection, ws: &str, at: i64) -> Result<()> {
    db.execute("UPDATE night_shifts SET state='off',last_until=?2 WHERE workspace_id=?1", params![ws, at])?;
    if flag(&shift(db, ws)?, "nightly") { plan(db, ws) } else { Ok(()) }
}

/// The rule a running shift adds to the stop line for this agent: `(keep %, $ line, $ at the start)`.
pub(super) fn rule(db: &Connection, session: &str) -> Result<Option<(f64, f64, Option<f64>)>> {
    Ok(db
        .query_row(
            "SELECT max(n.keep),min(n.usd),min(c.base_usd) FROM night_cards c JOIN night_shifts n ON n.workspace_id=c.workspace_id
             WHERE n.state='running' AND c.picked=1 AND c.session_id=?1 HAVING count(*)>0",
            [session],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()?)
}

pub(super) fn running(db: &Connection) -> Result<bool> {
    Ok(db.query_row("SELECT EXISTS(SELECT 1 FROM night_shifts WHERE state='running')", [], |r| r.get(0))?)
}

/// The agent's answer to a brief: its reply, or a result it posted on the card since.
fn answer(db: &Connection, task: &str, session: &str, message: &str) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT id FROM messages WHERE task_id=?1 AND session_id=?2 AND seq>(SELECT seq FROM messages WHERE id=?3)
             AND (reply_to=?3 OR kind='result') ORDER BY seq DESC LIMIT 1",
            [task, session, message],
            |r| r.get(0),
        )
        .optional()?)
}

fn blocked(db: &Connection, session: &str) -> Result<Option<&'static str>> {
    if db.query_row(&format!("SELECT ?1 IN ({})", swaps::ON_HOLD), [session], |r| r.get(0))? {
        return Ok(Some("hold"));
    }
    Ok(stop_line::blocks(db, session)?.then_some("line"))
}

fn send(db: &Connection, task: &str, session: &str, body: &str) -> Result<String> {
    collaboration::join(db, task, session)?;
    let post = post_message(db, &json!({"taskId": task, "author": "You", "recipientId": session, "kind": "question", "body": body}))?;
    Ok(field(&post, "id").to_owned())
}

fn tick(db: &Connection, p: &Value) -> Result<Value> {
    let mut start = Vec::new();
    let at = now();
    for s in query(db, SHIFTS, "WHERE state IN ('planned','running')", [])? {
        let ws = field(&s, "workspaceId");
        if s["state"] == "planned" {
            if int(&s, "startsAt") > at {
                continue;
            }
            let cards: i64 = db.query_row("SELECT count(*) FROM night_cards WHERE workspace_id=?1 AND picked=1 AND state<>'done'", [ws], |r| r.get(0))?;
            let why = if at - int(&s, "startsAt") > LATE_SHIFT { "missed" } else if cards == 0 { "empty" } else { "" };
            if !why.is_empty() {
                db.execute("UPDATE night_shifts SET state='off' WHERE workspace_id=?1", [ws])?;
                if flag(&s, "nightly") {
                    plan(db, ws)?;
                }
                db.execute("UPDATE night_shifts SET note=?2 WHERE workspace_id=?1", params![ws, why])?;
                continue;
            }
            begin(db, ws)?;
        } else if int(&s, "endsAt") <= at {
            settle(db, ws, at)?;
            finish(db, ws, int(&s, "endsAt"))?;
            continue;
        }
        settle(db, ws, at)?;
        start.extend(hand_out(db, ws, at)?);
    }
    for r in query(db, ROUTINES, "", [])? {
        if let Some(id) = routine_tick(db, &r, &p["commits"], at)? {
            start.push(id);
        }
    }
    Ok(json!({"start": start, "awake": running(db)?}))
}

/// Cards that were answered are done; the first cost reading of the night is what the night starts from.
fn settle(db: &Connection, ws: &str, at: i64) -> Result<()> {
    db.execute("UPDATE night_cards SET base_usd=(SELECT usd FROM key_spend k WHERE k.session_id=night_cards.session_id) WHERE workspace_id=?1 AND base_usd IS NULL", [ws])?;
    for c in query(db, CARDS, "WHERE c.workspace_id=?1 AND c.state='sent'", [ws])? {
        if let Some(id) = answer(db, field(&c, "taskId"), field(&c, "sessionId"), field(&c, "messageId"))? {
            db.execute("UPDATE night_cards SET state='done',answer_id=?2,done_at=?3 WHERE task_id=?1", params![field(&c, "taskId"), id, at])?;
        }
    }
    Ok(())
}

/// The next card for every agent that has none in hand.
fn hand_out(db: &Connection, ws: &str, at: i64) -> Result<Vec<String>> {
    let cards = query(db, CARDS, "WHERE c.workspace_id=?1 AND c.picked=1 ORDER BY t.rank DESC,t.id", [ws])?;
    let mut busy: std::collections::HashSet<String> = cards.iter().filter(|c| c["state"] == "sent").map(|c| field(c, "sessionId").to_owned()).collect();
    let mut start = Vec::new();
    for c in cards.iter().filter(|c| c["state"] == "" || c["state"] == "held") {
        let (task, session) = (field(c, "taskId"), field(c, "sessionId"));
        if busy.contains(session) {
            continue;
        }
        if let Some(why) = blocked(db, session)? {
            db.execute("UPDATE night_cards SET state='held',note=?2 WHERE task_id=?1 AND (state<>'held' OR note<>?2)", params![task, why])?;
            continue;
        }
        let until = clock(db, int(&shift(db, ws)?, "endsAt"))?;
        let brief = format!(
            "Night shift until {until}. Please work on this card now.\n\n\
             - Work only in your own folder and branch, and commit there. Do not merge, and do not push to main.\n\
             - I am away. Put a question on this card with `century-board ask {task} --for you --body TEXT`, without --wait, and go on with what does not depend on the answer.\n\
             - When it is finished, move the card to review if the project has that column, and reply to this message: what you did, what you tested, what is left. If you are stuck, reply with why."
        );
        let id = send(db, task, session, &brief)?;
        db.execute("UPDATE night_cards SET state='sent',note='',message_id=?2,sent_at=?3 WHERE task_id=?1", params![task, id, at])?;
        busy.insert(session.to_owned());
        start.push(session.to_owned());
    }
    Ok(start)
}

// ------------------------------------------------------------------ routines

fn save_routine(db: &Connection, p: &Value) -> Result<Value> {
    let ws = project(db, p)?;
    let (session, title, body) = (required(p, "sessionId", 160)?, required(p, "title", 120)?, required(p, "body", 4000)?);
    worker(db, &ws, session)?;
    let days = p["days"].as_i64().filter(|d| (1..128).contains(d)).ok_or("Choose at least one day.")?;
    let min = p["atMin"].as_i64().filter(|m| (0..1440).contains(m)).ok_or("Choose a time.")?;
    let only_new = p["onlyNew"] == true;
    let id = match optional(p, "id", 160)? {
        Some(id) => {
            by_id(db, ROUTINES, id)?;
            db.execute(
                "UPDATE routines SET session_id=?2,title=?3,body=?4,days=?5,at_min=?6,only_new=?7,last_due=?8 WHERE id=?1",
                params![id, session, title, body, days, min, only_new, now()],
            )?;
            id.to_owned()
        }
        None => {
            let id = new_id();
            db.execute(
                "INSERT INTO routines(id,workspace_id,session_id,title,body,days,at_min,only_new,last_due,created_at) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?9)",
                params![id, ws, session, title, body, days, min, only_new, now()],
            )?;
            id
        }
    };
    by_id(db, ROUTINES, &id)
}

/// Its last time at or before now, when that was not dealt with yet.
fn due(db: &Connection, r: &Value, at: i64) -> Result<Option<i64>> {
    if !flag(r, "enabled") {
        return Ok(None);
    }
    for back in 0..8 {
        let day: i64 = db.query_row("SELECT CAST(strftime('%w','now','localtime',?1) AS INTEGER)", [format!("-{back} days")], |r| r.get(0))?;
        let when = local(db, back, int(r, "atMin"))?;
        if int(r, "days") >> day & 1 == 1 && when <= at {
            return Ok(Some(when).filter(|w| *w > int(r, "lastDue")));
        }
    }
    Ok(None)
}

/// Project folders whose newest commit decides whether a routine that is due has anything new.
fn folders(db: &Connection) -> Result<Value> {
    let mut out = serde_json::Map::new();
    for r in query(db, ROUTINES, "WHERE onlyNew=1 AND enabled=1", [])? {
        if due(db, &r, now())?.is_some() {
            let ws = field(&r, "workspaceId");
            out.insert(ws.to_owned(), by_id(db, WORKSPACES, ws)?["path"].clone());
        }
    }
    Ok(Value::Object(out))
}

fn record(db: &Connection, r: &Value, at: i64, state: &str, note: &str) -> Result<()> {
    db.execute("INSERT INTO routine_runs(routine_id,at,state,note) VALUES(?1,?2,?3,?4)", params![field(r, "id"), at, state, note])?;
    db.execute(
        "DELETE FROM routine_runs WHERE routine_id=?1 AND seq NOT IN (SELECT seq FROM routine_runs WHERE routine_id=?1 ORDER BY seq DESC LIMIT 30)",
        [field(r, "id")],
    )?;
    Ok(())
}

fn routine_tick(db: &Connection, r: &Value, commits: &Value, at: i64) -> Result<Option<String>> {
    let id = field(r, "id");
    let open = query(db, RUNS, "WHERE routine_id=?1 AND state='sent' ORDER BY seq DESC LIMIT 1", [id])?.pop();
    let mut busy = false;
    if let Some(run) = open {
        if let Some(said) = answer(db, field(&run, "taskId"), field(r, "sessionId"), field(&run, "messageId"))? {
            db.execute("UPDATE routine_runs SET state='done',answer_id=?2 WHERE seq=?1", params![int(&run, "seq"), said])?;
            db.execute("UPDATE routines SET fails=0 WHERE id=?1", [id])?;
        } else if at - int(&run, "at") > NO_ANSWER {
            db.execute("UPDATE routine_runs SET state='failed',note='silent' WHERE seq=?1", [int(&run, "seq")])?;
            db.execute(
                "UPDATE routines SET fails=fails+1,enabled=CASE WHEN fails+1>=?2 THEN 0 ELSE enabled END,off_reason=CASE WHEN fails+1>=?2 THEN 'fails' ELSE off_reason END WHERE id=?1",
                params![id, FAILS],
            )?;
            return Ok(None);
        } else {
            busy = true;
        }
    }
    let Some(when) = due(db, r, at)? else { return Ok(None) };
    db.execute("UPDATE routines SET last_due=?2 WHERE id=?1", params![id, when])?;
    if at - when > LATE_ROUTINE {
        record(db, r, when, "missed", "")?;
    } else if busy {
        record(db, r, at, "skipped", "busy")?;
    } else if let Some(why) = blocked(db, field(r, "sessionId"))? {
        record(db, r, at, "held", why)?;
    } else if flag(r, "onlyNew") && !anything_new(db, r, commits)? {
        record(db, r, at, "skipped", "nothing")?;
    } else {
        return run_routine(db, r, at).map(Some);
    }
    Ok(None)
}

/// A commit, or a post by anyone but this routine's agent, since it last ran. Costs no AI call.
fn anything_new(db: &Connection, r: &Value, commits: &Value) -> Result<bool> {
    let last: Option<i64> = db.query_row("SELECT max(at) FROM routine_runs WHERE routine_id=?1 AND state IN ('sent','done','failed')", [field(r, "id")], |r| r.get(0))?;
    let Some(last) = last else { return Ok(true) };
    let ws = field(r, "workspaceId");
    if commits[ws].as_i64().is_some_and(|at| at > last) {
        return Ok(true);
    }
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM messages m JOIN tasks t ON t.id=m.task_id WHERE t.workspace_id=?1 AND m.created_at>?2
         AND m.session_id IS NOT ?3 AND t.id<>coalesce(?4,''))",
        params![ws, last, field(r, "sessionId"), r["taskId"].as_str()],
        |r| r.get(0),
    )?)
}

fn run_routine(db: &Connection, r: &Value, at: i64) -> Result<String> {
    let (id, ws, session) = (field(r, "id"), field(r, "workspaceId"), field(r, "sessionId"));
    let kept: Option<String> = db.query_row("SELECT id FROM tasks WHERE id=?1 AND archived_at IS NULL", [r["taskId"].as_str()], |r| r.get(0)).optional()?;
    let task = match kept {
        Some(task) => task,
        None => {
            let card = create_task(db, &json!({"workspaceId": ws, "title": r["title"], "goal": r["body"], "position": "end"}))?;
            db.execute("UPDATE routines SET task_id=?2 WHERE id=?1", params![id, field(&card, "id")])?;
            field(&card, "id").to_owned()
        }
    };
    let brief = format!(
        "Routine: {}\n\n{}\n\nReply to this message with the result, short. Do not merge, and do not push to main. If there is a decision for me, put it on this card with `century-board ask {task} --for you --body TEXT`.",
        field(r, "title"), field(r, "body")
    );
    let message = send(db, &task, session, &brief)?;
    record(db, r, at, "sent", "")?;
    db.execute(
        "UPDATE routine_runs SET task_id=?2,message_id=?3 WHERE seq=(SELECT max(seq) FROM routine_runs WHERE routine_id=?1)",
        params![id, task, message],
    )?;
    Ok(session.to_owned())
}

/// Snapshot key `night`: `{shifts, cards, routines}`, with what each agent answered and the last runs.
pub(super) fn snapshot(db: &Connection) -> Result<Value> {
    let said = |row: &mut Value| -> Result<()> {
        let body: Option<String> = match row["answerId"].as_str() {
            Some(id) => db.query_row("SELECT body FROM messages WHERE id=?1", [id], |r| r.get(0)).optional()?,
            None => None,
        };
        row["answer"] = json!(body.map(|b| clipped(away::words(&b), 400)));
        Ok(())
    };
    let mut cards = query(db, CARDS, "ORDER BY t.rank DESC,t.id", [])?;
    for c in &mut cards {
        said(c)?;
    }
    let mut routines = query(db, ROUTINES, "ORDER BY createdAt,id", [])?;
    for r in &mut routines {
        let mut runs = query(db, RUNS, "WHERE routine_id=?1 ORDER BY seq DESC LIMIT 5", [field(r, "id")])?;
        for run in &mut runs {
            said(run)?;
        }
        r["runs"] = json!(runs);
    }
    Ok(json!({"shifts": query(db, SHIFTS, "", [])?, "cards": cards, "routines": routines}))
}

#[cfg(test)]
#[path = "tests/night.rs"]
mod tests;
