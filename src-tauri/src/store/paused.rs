//! Agents that wait for the owner, so a used-up plan is one notice and its return is not a rush.
//!
//! - A plan runs out (one agent says so): every agent on that account is paused, in every project.
//! - The plan is back: they stay paused, and the owner starts a project, or writes to one agent.
//! - Century opens: only the agents of the project used last start; the others are paused too
//!   (`account` '').
//!
//! Paused means Century does not start, wake or give it posts by itself. A message from a person
//! after the pause began, typing in its terminal and starting it by hand all end the pause of that
//! one agent. Nothing is lost: its posts stay in its inbox.
//!
//! Ops (the app itself only):
//! - `paused.out {sessionId, why}` → bool: this agent's plan ran out. False when that is not about a
//!   whole account (an API key, one model's limit, a CLI with many providers); "old" when the reset the
//!   line names is over.
//! - `paused.tick {}` → `{freed: […], changed}`: plans that are back, and agents a person wrote to.
//! - `paused.start {account?, workspaceId?, sessionId?}` → `{freed: […]}`: the owner starts them.
//! - `paused.free {sessionId, launch?}`: started, stopped or typed into by hand. With `launch`, only when it
//!   waits because Century opened (planned work starts it).
//! - `paused.seen {account}`: the notice was read.
//! - `paused.holds {sessionId}` → bool.
//! - `paused.launch {}` → the agents to start now. `paused.here {workspaceId}`: the project on screen.
//!
//! A freed agent is `{id, cut}`; `cut` when the limit stopped it in the middle of its work.
use super::*;
use crate::context_care as care;

/// CLIs whose agents share one plan on this computer.
const ONE_PLAN: [&str; 4] = ["Claude", "Codex", "Agy", "Grok"];
/// A reading this low agrees that the plan is used up; only then can a later one say it is back.
const LOW: f64 = 5.0;
/// A turn that was already under way when the plan ran out is no sign that it is back.
const SETTLE: i64 = 5 * 60_000;
/// The provider's clock and this one differ a little.
const AFTER_RESET: i64 = 60_000;

pub(super) const HELD: &str = "SELECT session_id FROM paused_agents";

pub(super) fn initialize(db: &Connection) -> Result<()> {
    Ok(db.execute_batch(
        "CREATE TABLE IF NOT EXISTS plans_out(account TEXT PRIMARY KEY, provider TEXT NOT NULL, why TEXT NOT NULL,
            reset_at INTEGER NOT NULL, since INTEGER NOT NULL, back_at INTEGER NOT NULL DEFAULT 0,
            low INTEGER NOT NULL DEFAULT 0, seen INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS paused_agents(session_id TEXT PRIMARY KEY, account TEXT NOT NULL, since INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS last_project(id INTEGER PRIMARY KEY CHECK(id=1), workspace_id TEXT NOT NULL);",
    )?)
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("paused.")
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "paused.out" => out(db, required(p, "sessionId", 160)?, p["why"].as_str().unwrap_or("")),
        "paused.tick" => tick(db),
        "paused.start" => {
            let (account, project, one) = (p["account"].as_str(), p["workspaceId"].as_str(), p["sessionId"].as_str());
            if account.is_none() && project.is_none() && one.is_none() {
                return Err("Choose what to start.".into());
            }
            let ids = query(
                db,
                "SELECT p.session_id AS id FROM paused_agents p JOIN sessions s ON s.id=p.session_id",
                "WHERE (?1 IS NULL OR p.account=?1) AND (?2 IS NULL OR s.workspace_id=?2) AND (?3 IS NULL OR s.id=?3) ORDER BY s.updated_at DESC, s.id",
                params![account, project, one],
            )?;
            Ok(json!({"freed": free(db, &ids)?}))
        }
        "paused.free" => {
            let id = required(p, "sessionId", 160)?;
            if p["launch"] == true && out_of_plan(db, id)? {
                return Ok(json!(false));
            }
            Ok(json!(!free(db, &[json!({"id": id})])?.is_empty()))
        }
        "paused.seen" => {
            db.execute("UPDATE plans_out SET seen=1 WHERE account=?1", [required(p, "account", 200)?])?;
            Ok(json!(true))
        }
        "paused.holds" => Ok(json!(holds(db, required(p, "sessionId", 160)?)?)),
        "paused.here" => {
            let id = required(p, "workspaceId", 160)?;
            by_id(db, WORKSPACES, id)?;
            db.execute("INSERT INTO last_project(id,workspace_id) VALUES(1,?1) ON CONFLICT(id) DO UPDATE SET workspace_id=excluded.workspace_id WHERE workspace_id<>excluded.workspace_id", [id])?;
            Ok(json!(true))
        }
        "paused.launch" => launch(db),
        _ => Err("Unknown pause action.".into()),
    }
}

pub(super) fn holds(db: &Connection, session: &str) -> Result<bool> {
    Ok(db.query_row("SELECT 1 FROM paused_agents WHERE session_id=?1", [session], |_| Ok(())).optional()?.is_some())
}

/// Paused because its plan ran out (not because Century just opened).
pub(super) fn out_of_plan(db: &Connection, session: &str) -> Result<bool> {
    Ok(db.query_row("SELECT 1 FROM paused_agents WHERE session_id=?1 AND account<>''", [session], |_| Ok(())).optional()?.is_some())
}

/// The plan an agent uses, shared with every agent that has the same one.
fn account(db: &Connection, session: &str) -> Result<Option<String>> {
    let (provider, agy, key): (String, String, bool) = db.query_row(
        "SELECT s.provider, coalesce(p.agy_account,''), coalesce(p.auth_secret,'')<>'' FROM sessions s LEFT JOIN agent_profiles p ON p.session_id=s.id WHERE s.id=?1",
        [session],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    Ok((!key && ONE_PLAN.contains(&provider.as_str())).then(|| if provider == "Agy" && !agy.is_empty() { format!("Agy:{agy}") } else { provider }))
}

fn out(db: &Connection, session: &str, why: &str) -> Result<Value> {
    let Some(account) = account(db, session)?.filter(|_| !care::one_model(why)) else { return Ok(json!(false)) };
    let provider = account.split(':').next().unwrap_or("").to_owned();
    let at = now();
    let offset: i64 = db.query_row("SELECT (unixepoch('now','localtime')-unixepoch('now'))*1000", [], |r| r.get(0))?;
    let mut reset = care::reset_at(why, at, offset).unwrap_or(0);
    if reset > 0 && reset <= at {
        return Ok(json!("old")); // Still on the screen from before.
    }
    if reset == 0 && provider == account {
        reset = db
            .query_row("SELECT reset_at FROM plan_readings WHERE provider=?1 AND left_pct<=?2 AND reset_at>?3", params![provider, LOW, at], |r| r.get(0))
            .optional()?
            .unwrap_or(0);
    }
    // Said again by the next agent: still the same notice.
    db.execute(
        "INSERT INTO plans_out(account,provider,why,reset_at,since) VALUES(?1,?2,?3,?4,?5)
         ON CONFLICT(account) DO UPDATE SET why=excluded.why,
           reset_at=CASE WHEN excluded.reset_at>0 THEN excluded.reset_at WHEN back_at>0 THEN 0 ELSE reset_at END,
           since=CASE WHEN back_at>0 THEN excluded.since ELSE since END,
           seen=CASE WHEN back_at>0 THEN 0 ELSE seen END,
           low=CASE WHEN back_at>0 THEN 0 ELSE low END, back_at=0",
        params![account, provider, why, reset, at],
    )?;
    pause(db, session, &account)?;
    let others = query(
        db,
        "SELECT s.id FROM sessions s JOIN agent_autostart a ON a.session_id=s.id",
        &format!("WHERE a.running=1 AND s.provider=?1 AND {} AND s.id NOT IN ({HELD})", agent_autostart::ELIGIBLE),
        [&provider],
    )?;
    for other in &others {
        let id = field(other, "id");
        if self::account(db, id)?.as_deref() == Some(&account) {
            pause(db, id, &account)?;
        }
    }
    Ok(json!(true))
}

fn pause(db: &Connection, session: &str, account: &str) -> Result<()> {
    db.execute("INSERT OR REPLACE INTO paused_agents(session_id,account,since) VALUES(?1,?2,?3)", params![session, account, now()])?;
    Ok(())
}

/// Its plan reset while the stop line kept it off: it waits for the owner like the others. False when it
/// was the line that moved.
pub(super) fn after_reset(db: &Connection, session: &str) -> Result<bool> {
    let Some(account) = account(db, session)? else { return Ok(false) };
    let provider = account.split(':').next();
    let reset = db
        .query_row("SELECT 1 FROM plan_readings WHERE provider=?1 AND (left_pct>=50 OR (reset_at>0 AND reset_at<=?2))", params![provider, now()], |_| Ok(()))
        .optional()?;
    if reset.is_none() {
        return Ok(false);
    }
    let at = now();
    db.execute(
        "INSERT INTO plans_out(account,provider,why,reset_at,since,back_at) VALUES(?1,?2,'',0,?3,?3) ON CONFLICT(account) DO NOTHING",
        params![account, provider, at],
    )?;
    pause(db, session, &account)?;
    Ok(true)
}

/// An agent on this account went back on call well after the plan ran out: it could finish a turn.
fn works(db: &Connection, account: &str, since: i64) -> Result<bool> {
    for row in query(db, "SELECT session_id AS id FROM session_listening", "WHERE started_at>?1", [since + SETTLE])? {
        if self::account(db, field(&row, "id"))?.as_deref() == Some(account) {
            return Ok(true);
        }
    }
    Ok(false)
}

fn tick(db: &Connection) -> Result<Value> {
    let mut changed = false;
    for row in query(db, "SELECT o.account, o.provider, o.reset_at AS reset, o.since, o.low, r.left_pct AS left, r.read_at AS readAt FROM plans_out o LEFT JOIN plan_readings r ON r.provider=o.account", "WHERE o.back_at=0", [])? {
        let (account, int) = (field(&row, "account"), |k: &str| row[k].as_i64().unwrap_or(0));
        let left = row["left"].as_f64().filter(|_| int("readAt") > int("since"));
        if left.is_some_and(|left| left <= LOW) && int("low") == 0 {
            db.execute("UPDATE plans_out SET low=1 WHERE account=?1", [account])?;
        }
        let reset = int("reset") > 0 && now() >= int("reset") + AFTER_RESET;
        // The owner got more, or the provider reset it early.
        let more = int("low") == 1 && left.is_some_and(|left| left > LOW);
        if reset || more || works(db, account, int("since"))? {
            // A new notice; nobody starts.
            changed |= db.execute("UPDATE plans_out SET back_at=?2,seen=0 WHERE account=?1", params![account, now()])? > 0;
        }
    }
    let wrote = query(
        db,
        "SELECT p.session_id AS id FROM paused_agents p",
        "WHERE EXISTS(SELECT 1 FROM board_deliveries d JOIN messages m ON m.id=d.message_id WHERE d.session_id=p.session_id
            AND m.session_id IS NULL AND m.author<>'Century' AND m.created_at>p.since
            AND NOT EXISTS(SELECT 1 FROM handoffs h WHERE h.message_id=m.id AND h.delivery IN ('pending','failed')))",
        [],
    )?;
    let freed = free(db, &wrote)?;
    Ok(json!({"changed": changed || !freed.is_empty(), "freed": freed}))
}

/// Ends the pause of these agents (`{id}` rows). Those that were not paused are left out.
fn free(db: &Connection, rows: &[Value]) -> Result<Vec<Value>> {
    let mut freed = Vec::new();
    for row in rows {
        let id = field(row, "id");
        if db.execute("DELETE FROM paused_agents WHERE session_id=?1", [id])? > 0 {
            let cut = db.execute("UPDATE session_context SET state='',reason='',state_at=?2 WHERE session_id=?1 AND state='limit'", params![id, now()])? > 0;
            freed.push(json!({"id": id, "cut": cut}));
        }
    }
    // A plan that is back and has nobody waiting is done.
    db.execute("DELETE FROM plans_out WHERE back_at>0 AND account NOT IN (SELECT account FROM paused_agents)", [])?;
    Ok(freed)
}

/// Century just opened. Agents a used-up plan paused stay paused.
fn launch(db: &Connection) -> Result<Value> {
    db.execute("DELETE FROM paused_agents WHERE account=''", [])?;
    let rows = agent_autostart::op(db, "agent.autostart.pending", &json!({}))?;
    let rows = rows.as_array().cloned().unwrap_or_default();
    let last: Option<String> = db
        .query_row(
            "SELECT coalesce((SELECT workspace_id FROM last_project),
                (SELECT t.workspace_id FROM messages m JOIN tasks t ON t.id=m.task_id WHERE m.session_id IS NULL AND m.author<>'Century' ORDER BY m.seq DESC LIMIT 1))",
            [],
            |r| r.get(0),
        )
        .optional()?
        .flatten();
    let mut start = Vec::new();
    for row in rows {
        let id = field(&row, "id");
        let project: String = db.query_row("SELECT workspace_id FROM sessions WHERE id=?1", [id], |r| r.get(0))?;
        if last.as_ref().is_none_or(|last| *last == project) {
            start.push(row);
        } else if !holds(db, id)? {
            pause(db, id, "")?;
        }
    }
    Ok(Value::Array(start))
}

/// Snapshot key `paused`: `{plans: [{account, provider, why, resetAt, since, backAt, seen}], agents: [{sessionId, account, since, waiting}]}`.
pub(super) fn snapshot(db: &Connection) -> Result<Value> {
    let plans = query(db, "SELECT account, provider, why, reset_at AS resetAt, since, back_at AS backAt, seen FROM plans_out", "ORDER BY since", [])?;
    let mut agents = query(db, "SELECT p.session_id AS sessionId, p.account, p.since FROM paused_agents p JOIN sessions s ON s.id=p.session_id",
        "WHERE p.session_id NOT IN (SELECT session_id FROM deleted_sessions) ORDER BY s.name", [])?;
    let posts = if agents.is_empty() { vec![] } else { agent_activity::pending(db)? };
    for agent in &mut agents {
        agent["waiting"] = posts.iter().find(|p| p["sessionId"] == agent["sessionId"]).map_or(json!(0), |p| p["count"].clone());
    }
    Ok(json!({"plans": plans, "agents": agents}))
}

#[cfg(test)]
#[path = "tests/paused.rs"]
mod tests;
