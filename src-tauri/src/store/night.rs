//! The night shift and routines: work an agent starts while the owner is not there.
//!
//! A shift belongs to one project on this device. The owner ticks cards and who does each; when it
//! starts, every agent gets its first card as a post, and the next one when that is answered. The
//! rules: a part of the plan is kept (`keep`, on top of the stop line), an amount per agent on an API
//! key (`usd`), questions stay in Needs you without a notice until the end, nothing is merged (the
//! brief says so; Century cannot enforce it), and at `end_min` no more cards are handed out.
//!
//! A card is one of this computer's own, or one on the Space's #task-board (`space_id`). A Space card
//! has no conversation here, so its agent is briefed in the channel it shares with this computer
//! (`thread_id`). Another computer may have taken or finished it meanwhile: `night.next` names the
//! Space cards the next tick would hand out, and the tick gets what their board says now.
//!
//! A routine is one brief for one agent at set days and a time. Its answers are posts on its own card.
//! A time that passed while Century was closed or the computer slept is recorded as missed, never
//! caught up. Three runs in a row without an answer turn it off.
//!
//! Ops (the app itself only): `night.shift {workspaceId, keep?, usd?, startMin?, endMin?, nightly?}`,
//! `night.card {workspaceId, taskId, sessionId?, picked, spaceId?, title?, rank?}`, `night.go {workspaceId, action: "plan" |
//! "now" | "stop"}`, `routine.save`, `routine.enable {id, enabled}`, `routine.delete {id}`,
//! `routine.run {id}`, `night.folders` (projects whose newest commit the next tick needs) and
//! `night.tick {commits, board}` → `{start: [session ids], awake}` (`board`: per Space card
//! `{stage, assigneeId, title}`, `{gone}`, or `{offline}`). Just before the app starts one of those,
//! `night.wanted {sessionId}` → its row, or null when it should stay off after all; and
//! `night.unstarted {sessionId}` when it could not be started.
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
            task_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL DEFAULT '', space_id TEXT NOT NULL DEFAULT '',
            title TEXT NOT NULL DEFAULT '', rank REAL NOT NULL DEFAULT 0,
            session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
            picked INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
            message_id TEXT, sent_at INTEGER NOT NULL DEFAULT 0, answer_id TEXT, done_at INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS night_pass(session_id TEXT PRIMARY KEY, shift_at INTEGER NOT NULL);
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
    space_cards(db)?;
    add_column(db, "routines", "last_day", "TEXT NOT NULL DEFAULT ''")
}

/// Boards made before Space cards tied every row to a card of this computer.
fn space_cards(db: &Connection) -> Result<()> {
    let has: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info('night_cards') WHERE name='space_id')", [], |r| r.get(0))?;
    if !has {
        db.execute_batch(
            "DROP TRIGGER IF EXISTS night_cards_of_task;
             CREATE TABLE night_cards_new(
                workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
                task_id TEXT PRIMARY KEY, thread_id TEXT NOT NULL DEFAULT '', space_id TEXT NOT NULL DEFAULT '',
                title TEXT NOT NULL DEFAULT '', rank REAL NOT NULL DEFAULT 0,
                session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                picked INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
                message_id TEXT, sent_at INTEGER NOT NULL DEFAULT 0, answer_id TEXT, done_at INTEGER NOT NULL DEFAULT 0);
             INSERT INTO night_cards_new(workspace_id,task_id,session_id,picked,state,note,message_id,sent_at,answer_id,done_at)
                SELECT workspace_id,task_id,session_id,picked,state,note,message_id,sent_at,answer_id,done_at FROM night_cards;
             DROP TABLE night_cards;
             ALTER TABLE night_cards_new RENAME TO night_cards;",
        )?;
    }
    db.execute_batch(
        "CREATE TRIGGER IF NOT EXISTS night_cards_of_task AFTER DELETE ON tasks
         BEGIN DELETE FROM night_cards WHERE task_id=old.id AND space_id=''; END;",
    )?;
    Ok(())
}

pub(super) fn add_column(db: &Connection, table: &str, column: &str, decl: &str) -> Result<()> {
    let has: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM pragma_table_info(?1) WHERE name=?2)", [table, column], |r| r.get(0))?;
    if !has {
        db.execute(&format!("ALTER TABLE {table} ADD COLUMN {column} {decl}"), [])?;
    }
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
            let id = required(p, "taskId", 160)?;
            let space = optional(p, "spaceId", 160)?.unwrap_or("");
            if space.is_empty() {
                same_workspace(&by_id(db, TASKS, id)?, &ws)?;
            } else if !db.query_row("SELECT EXISTS(SELECT 1 FROM local_spaces WHERE space_id=?1 AND workspace_id=?2)", [space, &ws], |r| r.get::<_, bool>(0))? {
                return Err("That Space does not use this project.".into());
            } else if !crate::space_work::plain_id(id) {
                return Err("The card has an invalid ID.".into());
            }
            let picked = p["picked"].as_bool().ok_or("Missing picked.")?;
            let agent = match optional(p, "sessionId", 160)? {
                Some(agent) => {
                    worker(db, &ws, agent)?;
                    agent.to_owned()
                }
                None => db.query_row("SELECT session_id FROM night_cards WHERE task_id=?1", [id], |r| r.get(0)).optional()?.ok_or("Choose who does this card.")?,
            };
            let thread = if space.is_empty() { String::new() } else {
                match channel(db, space, &agent)? {
                    Some(thread) => thread,
                    None if !picked => String::new(),
                    None => return Err("That agent is in no channel of this Space here. Add it to #general first.".into()),
                }
            };
            let title = if space.is_empty() { "" } else { required(p, "title", 200)? };
            // A card already handed out in this shift keeps its state, unless another agent gets it.
            db.execute(
                "INSERT INTO night_cards(workspace_id,task_id,session_id,picked,space_id,thread_id,title,rank) VALUES(?1,?2,?3,?4,?5,?6,?7,?8)
                 ON CONFLICT(task_id) DO UPDATE SET workspace_id=excluded.workspace_id,space_id=excluded.space_id,title=excluded.title,rank=excluded.rank,
                   thread_id=CASE WHEN session_id=excluded.session_id AND message_id IS NOT NULL THEN thread_id ELSE excluded.thread_id END,picked=excluded.picked,session_id=excluded.session_id,
                   state=CASE WHEN session_id=excluded.session_id AND (excluded.picked=0 OR (SELECT state FROM night_shifts WHERE workspace_id=?1)='running') THEN state ELSE '' END,
                   message_id=CASE WHEN session_id=excluded.session_id THEN message_id END,note=''",
                params![ws, id, agent, picked, space, thread, title, p["rank"].as_f64().unwrap_or(0.0)],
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
        "night.next" => next_space_cards(db),
        "night.tick" => tick(db, p),
        "night.wanted" => wanted(db, required(p, "sessionId", 160)?),
        "night.unstarted" => {
            db.execute(
                "UPDATE night_cards SET state='held',note='start' WHERE state='sent' AND session_id=?1
                 AND workspace_id IN (SELECT workspace_id FROM night_shifts WHERE state='running')",
                [required(p, "sessionId", 160)?],
            )?;
            Ok(json!(true))
        }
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
    c.sent_at AS sentAt,c.answer_id AS answerId,c.done_at AS doneAt,c.space_id AS spaceId,c.thread AS threadId,c.name AS title,s.name FROM
    (SELECT n.*,CASE WHEN n.space_id='' THEN t.title ELSE n.title END AS name,CASE WHEN n.space_id='' THEN n.task_id ELSE n.thread_id END AS thread,
       CASE WHEN n.space_id='' THEN t.rank ELSE n.rank END AS place FROM night_cards n LEFT JOIN tasks t ON t.id=n.task_id AND n.space_id='' AND t.archived_at IS NULL
       WHERE n.space_id<>'' OR t.id IS NOT NULL) c
    JOIN sessions s ON s.id=c.session_id AND s.id NOT IN (SELECT session_id FROM deleted_sessions)";
/// Space cards first, each board in its own order.
const IN_ORDER: &str = "ORDER BY c.space_id='',c.place DESC,c.task_id";
const ROUTINES: &str = "SELECT * FROM (SELECT id,workspace_id AS workspaceId,session_id AS sessionId,task_id AS taskId,title,body,days,at_min AS atMin,
    only_new AS onlyNew,enabled,off_reason AS offReason,fails,last_due AS lastDue,last_day AS lastDay,created_at AS createdAt FROM routines
    WHERE session_id NOT IN (SELECT session_id FROM deleted_sessions))";
const RUNS: &str = "SELECT seq,routine_id AS routineId,at,state,note,task_id AS taskId,message_id AS messageId,answer_id AS answerId FROM routine_runs";

fn shift(db: &Connection, ws: &str) -> Result<Value> {
    by_id(db, SHIFTS, ws)
}

/// Local clock time `min` on the day `days` before the one `at` is in (after it when negative), in ms.
fn local(db: &Connection, at: i64, days: i64, min: i64) -> Result<i64> {
    Ok(db.query_row(
        "SELECT unixepoch(date(?1/1000,'unixepoch','localtime',?2)||?3,'utc')*1000",
        params![at, format!("{:+} days", -days), format!(" {:02}:{:02}:00", min / 60, min % 60)],
        |r| r.get(0),
    )?)
}
/// The next time the clock says `min`.
fn next_at(db: &Connection, min: i64) -> Result<i64> {
    let at = now();
    let today = local(db, at, 0, min)?;
    if today > at { Ok(today) } else { local(db, at, -1, min) }
}
/// `was`, moved to where the clock says `min` when the clocks or the time zone changed since it was set.
fn near(db: &Connection, was: i64, min: i64) -> Result<i64> {
    let mut best = local(db, was, 0, min)?;
    for days in [-1, 1] {
        let other = local(db, was, days, min)?;
        if (other - was).abs() < (best - was).abs() {
            best = other;
        }
    }
    Ok(best)
}
fn day_of(db: &Connection, at: i64) -> Result<String> {
    Ok(db.query_row("SELECT date(?1/1000,'unixepoch','localtime')", [at], |r| r.get(0))?)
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
    db.execute("UPDATE night_cards SET state='',note='',message_id=NULL,sent_at=0,answer_id=NULL,done_at=0 WHERE workspace_id=?1", [ws])?;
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

/// What a running shift adds to the stop line for one agent. `since` is when the shift began.
pub(super) struct Rule {
    pub keep: f64,
    pub usd: f64,
    pub since: i64,
}

/// None outside a shift, and when the owner said go on during this one.
pub(super) fn rule(db: &Connection, session: &str) -> Result<Option<Rule>> {
    Ok(db
        .query_row(
            "SELECT n.keep,n.usd,n.last_from FROM night_cards c JOIN night_shifts n ON n.workspace_id=c.workspace_id
             WHERE n.state='running' AND c.picked=1 AND c.session_id=?1
             AND NOT EXISTS(SELECT 1 FROM night_pass p WHERE p.session_id=?1 AND p.shift_at=n.last_from) LIMIT 1",
            [session],
            |r| Ok(Rule { keep: r.get(0)?, usd: r.get(1)?, since: r.get(2)? }),
        )
        .optional()?)
}

/// The owner lets this agent go on until the shift ends.
pub(super) fn pass(db: &Connection, session: &str, rule: &Rule) -> Result<()> {
    db.execute("INSERT OR REPLACE INTO night_pass(session_id,shift_at) VALUES(?1,?2)", params![session, rule.since])?;
    Ok(())
}

pub(super) fn running(db: &Connection) -> Result<bool> {
    Ok(db.query_row("SELECT EXISTS(SELECT 1 FROM night_shifts WHERE state='running')", [], |r| r.get(0))?)
}

/// The agent's channel in a Space, #general first: where a Space card is talked about.
fn channel(db: &Connection, space: &str, session: &str) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT t.id FROM local_space_channels c JOIN tasks t ON t.id=c.local_task_id AND t.archived_at IS NULL
             JOIN task_participants p ON p.task_id=t.id AND p.session_id=?2
             WHERE c.space_id=?1 AND c.kind='chat' ORDER BY ltrim(t.title,'#')<>'general',t.id LIMIT 1",
            [space, session],
            |r| r.get(0),
        )
        .optional()?)
}

/// The agent's answer about a Space card. Its channel has other talk too, so only a reply to the brief
/// counts. `card-move` replies to it as well: it finds the brief by the `card-claim` line in it.
fn space_answer(db: &Connection, c: &Value) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT id FROM messages WHERE task_id=?1 AND session_id=?2 AND seq>(SELECT seq FROM messages WHERE id=?3)
             AND reply_to=?3 ORDER BY seq DESC LIMIT 1",
            [field(c, "threadId"), field(c, "sessionId"), field(c, "messageId")],
            |r| r.get(0),
        )
        .optional()?)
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

/// Asked just before an agent is started for work it was given: the shift may have ended, the owner may
/// have ended the agent, or its plan may have run down while others were starting.
fn wanted(db: &Connection, session: &str) -> Result<Value> {
    let card = query(db, CARDS, "JOIN night_shifts n ON n.workspace_id=c.workspace_id AND n.state='running' WHERE c.session_id=?1 AND c.picked=1 AND c.state='sent'", [session])?.pop();
    let run = query(db, RUNS, "WHERE state='sent' AND routine_id IN (SELECT id FROM routines WHERE session_id=?1) ORDER BY seq DESC LIMIT 1", [session])?.pop();
    let given = card.as_ref().map_or(0, |c| int(c, "sentAt")).max(run.as_ref().map_or(0, |r| int(r, "at")));
    let ended: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM agent_autostart WHERE session_id=?1 AND running=0 AND updated_at>?2)", params![session, given], |r| r.get(0))?;
    if given == 0 || ended {
        return Ok(Value::Null);
    }
    if let Some(why) = blocked(db, session)? {
        if let Some(card) = card {
            db.execute("UPDATE night_cards SET state='held',note=?2 WHERE task_id=?1", params![field(&card, "taskId"), why])?;
        }
        if let Some(run) = run {
            db.execute("UPDATE routine_runs SET state='held',note=?2 WHERE seq=?1", params![int(&run, "seq"), why])?;
        }
        return Ok(Value::Null);
    }
    by_id(db, SESSIONS, session)
}

fn tick(db: &Connection, p: &Value) -> Result<Value> {
    let mut start = Vec::new();
    let at = now();
    for mut s in query(db, SHIFTS, "WHERE state IN ('planned','running')", [])? {
        let (key, column, min) = if s["state"] == "planned" { ("startsAt", "starts_at", "startMin") } else { ("endsAt", "ends_at", "endMin") };
        let moved = near(db, int(&s, key), int(&s, min))?;
        if moved != int(&s, key) {
            db.execute(&format!("UPDATE night_shifts SET {column}=?2 WHERE workspace_id=?1"), params![field(&s, "workspaceId"), moved])?;
            s[key] = json!(moved);
        }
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
        start.extend(hand_out(db, ws, at, &p["board"])?);
    }
    for r in query(db, ROUTINES, "", [])? {
        if let Some(id) = routine_tick(db, &r, &p["commits"], at)? {
            start.push(id);
        }
    }
    Ok(json!({"start": start, "awake": running(db)?}))
}

/// Cards that were answered are done, also one whose agent the owner started by hand.
fn settle(db: &Connection, ws: &str, at: i64) -> Result<()> {
    for c in query(db, CARDS, "WHERE c.workspace_id=?1 AND c.state IN ('sent','held') AND c.message_id IS NOT NULL", [ws])? {
        let said = if field(&c, "spaceId").is_empty() { answer(db, field(&c, "taskId"), field(&c, "sessionId"), field(&c, "messageId"))? } else { space_answer(db, &c)? };
        if let Some(id) = said {
            db.execute("UPDATE night_cards SET state='done',note='',answer_id=?2,done_at=?3 WHERE task_id=?1", params![field(&c, "taskId"), id, at])?;
        }
    }
    Ok(())
}

/// Space cards the next tick would hand out, for the app to look up on their board first.
fn next_space_cards(db: &Connection) -> Result<Value> {
    let mut out = Vec::new();
    for s in query(db, SHIFTS, "WHERE state='running' OR state='planned' AND startsAt<=?1", [now()])? {
        let mut busy = std::collections::HashSet::new();
        for c in in_line(db, field(&s, "workspaceId"))? {
            // A shift that begins now starts clean, whatever the last one left.
            let fresh = s["state"] == "planned";
            let open = fresh || c["state"] == "" || c["state"] == "held" && c["note"] != "start";
            if !open || busy.contains(field(&c, "sessionId")) {
                busy.insert(field(&c, "sessionId").to_owned());
            } else if !field(&c, "spaceId").is_empty() && (fresh || !c["messageId"].is_string()) {
                out.push(json!({"spaceId": c["spaceId"], "cardId": c["taskId"], "held": !fresh && c["state"] == "held"}));
            }
        }
    }
    Ok(Value::Array(out))
}

fn in_line(db: &Connection, ws: &str) -> Result<Vec<Value>> {
    query(db, CARDS, &format!("WHERE c.workspace_id=?1 AND c.picked=1 AND c.state<>'done' {IN_ORDER}"), [ws])
}

/// Why a Space card is not handed out now, from what its board says.
fn not_free(card: &Value, session: &str) -> Option<&'static str> {
    match card {
        Value::Null => Some("offline"),
        _ if card["offline"] == true => Some("offline"),
        _ if card["gone"] == true => Some("gone"),
        _ if matches!(card["stage"].as_str(), Some("review" | "done")) => Some("finished"),
        // Somebody else is on it. A card that is only assigned may still be given to this agent.
        _ if card["stage"] == "in_progress" && card["assigneeId"].as_str().is_some_and(|id| !id.is_empty() && id != session) => Some("taken"),
        _ => None,
    }
}

/// The next card for every agent that has none in hand. One that could not be started gets no more:
/// ticking its card again tries again.
fn hand_out(db: &Connection, ws: &str, at: i64, board: &Value) -> Result<Vec<String>> {
    let cards = in_line(db, ws)?;
    let mut busy: std::collections::HashSet<String> = cards.iter().filter(|c| c["state"] == "sent" || c["state"] == "held" && c["note"] == "start").map(|c| field(c, "sessionId").to_owned()).collect();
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
        // Held after it was handed out: the brief is in the agent's inbox already.
        if c["messageId"].is_string() {
            db.execute("UPDATE night_cards SET state='sent',note='',sent_at=?2 WHERE task_id=?1", params![task, at])?;
            busy.insert(session.to_owned());
            start.push(session.to_owned());
            continue;
        }
        let space = field(c, "spaceId");
        let mut thread = task.to_owned();
        if !space.is_empty() {
            let found = channel(db, space, session)?;
            if let Some(why) = not_free(&board[task], session).or(found.is_none().then_some("channel")) {
                db.execute("UPDATE night_cards SET state='held',note=?2 WHERE task_id=?1 AND (state<>'held' OR note<>?2)", params![task, why])?;
                continue;
            }
            thread = found.unwrap_or_default();
            // The title may have been changed on the board since it was ticked.
            if let Some(title) = board[task]["title"].as_str() {
                db.execute("UPDATE night_cards SET title=?2 WHERE task_id=?1", params![task, title])?;
            }
        }
        let until = clock(db, int(&shift(db, ws)?, "endsAt"))?;
        let brief = if space.is_empty() { format!(
            "Night shift until {until}. Please work on this card now.\n\n\
             - Work only in your own folder and branch, and commit there. Do not merge, and do not push to main.\n\
             - I am away. Put a question on this card with `century-board ask {task} --for you --body TEXT`, without --wait, and go on with what does not depend on the answer.\n\
             - When it is finished, move the card to review if the project has that column, and reply to this message: what you did, what you tested, what is left. If you are stuck, reply with why."
        ) } else { format!(
            "Night shift until {until}. Please work on this card of the Space's #task-board now: {task}\n\n\
             - Read it with `century-board card-show {task}`, then take it: century-board card-claim {task} (if somebody else has it, leave it and reply with that).\n\
             - Work only in your own folder and branch, and commit there. Do not merge, and do not push to main.\n\
             - I am away. Put a question here with `century-board ask {thread} --for you --body TEXT`, without --wait, and go on with what does not depend on the answer.\n\
             - When it is finished, run `century-board card-move {task} review --summary TEXT`, and reply to this message: what you did, what you tested, what is left. If you are stuck, reply with why. Reply only then."
        ) };
        let id = send(db, &thread, session, &brief)?;
        db.execute("UPDATE night_cards SET state='sent',note='',message_id=?2,sent_at=?3,thread_id=?4 WHERE task_id=?1", params![task, id, at, if space.is_empty() { "" } else { thread.as_str() }])?;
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
                // Only a changed time makes it wait for its next one.
                "UPDATE routines SET session_id=?2,title=?3,body=?4,days=?5,at_min=?6,only_new=?7,
                   last_due=CASE WHEN days<>?5 OR at_min<>?6 THEN ?8 ELSE last_due END,last_day=CASE WHEN at_min<>?6 THEN '' ELSE last_day END WHERE id=?1",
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

/// Its last time at or before `at`, when that was not dealt with yet. Once per calendar day, also when
/// the clocks went back or the computer moved to another time zone.
fn due(db: &Connection, r: &Value, at: i64) -> Result<Option<i64>> {
    if !flag(r, "enabled") {
        return Ok(None);
    }
    for back in 0..8 {
        let day: i64 = db.query_row("SELECT CAST(strftime('%w',?1/1000,'unixepoch','localtime',?2) AS INTEGER)", params![at, format!("-{back} days")], |r| r.get(0))?;
        let when = local(db, at, back, int(r, "atMin"))?;
        if int(r, "days") >> day & 1 == 1 && when <= at {
            return Ok(if when > int(r, "lastDue") && day_of(db, when)? != field(r, "lastDay") { Some(when) } else { None });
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
    let open = query(db, RUNS, "WHERE routine_id=?1 AND (state='sent' OR state='held' AND message_id IS NOT NULL) ORDER BY seq DESC LIMIT 1", [id])?.pop();
    let mut busy = false;
    if let Some(run) = open {
        if let Some(said) = answer(db, field(&run, "taskId"), field(r, "sessionId"), field(&run, "messageId"))? {
            db.execute("UPDATE routine_runs SET state='done',note='',answer_id=?2 WHERE seq=?1", params![int(&run, "seq"), said])?;
            db.execute("UPDATE routines SET fails=0 WHERE id=?1", [id])?;
        } else if run["state"] == "held" {
            // Its agent was kept off after the brief was posted. It may still answer once it runs.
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
    db.execute("UPDATE routines SET last_due=?2,last_day=?3 WHERE id=?1", params![id, when, day_of(db, when)?])?;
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
    // Run by hand before the last one was answered: this one takes its place.
    db.execute("UPDATE routine_runs SET state='skipped',note='again' WHERE routine_id=?1 AND state='sent'", [id])?;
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
    let mut cards = query(db, CARDS, IN_ORDER, [])?;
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
