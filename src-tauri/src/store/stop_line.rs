//! The stop line: when an agent's plan is nearly used up (or an agent on an API key has spent its
//! monthly amount), Century stops starting new work for it by itself and asks the owner.
//!
//! What it holds: waking an idle agent for another agent's post, starting it again when Century
//! opens. What it cannot do: end a turn the CLI is in, or stop an agent that sits in
//! `century-board wait` from reading its posts. Something the owner writes always goes through.
//!
//! Ops (the app itself only):
//! - `stopline.set {percent?, usd?}`: 0 turns a line off.
//! - `stopline.note {accounts}`: the quota reading the app just made (live_quotas.rs), by provider.
//! - `stopline.spent {rows: [{sessionId, usd, nightUsd, nightSince}]}`: this month's cost of the agents
//!   on an API key, and since their shift began.
//! - `stopline.check {sessionId, what: "wake" | "start"}` → bool; a hold is remembered for the owner.
//! - `stopline.pass {sessionId}`: the owner says go on (until the reset, or the end of the month;
//!   for a shift's rule until that shift ends).
//! - `stopline.keys`: the agents on an API key whose cost must be counted, and since when.
//! - `stopline.forget {sessionId}`: the owner started or stopped it by hand.
//! - `stopline.release`: holds that no longer apply go away; answers the agents to start now.
use super::*;

const PERCENT: f64 = 5.0;
/// A reading older than this says nothing about now.
const FRESH_MS: i64 = 6 * 3_600_000;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS stop_line(k TEXT PRIMARY KEY, v REAL NOT NULL);
         CREATE TABLE IF NOT EXISTS plan_readings(provider TEXT PRIMARY KEY, left_pct REAL NOT NULL, reset_at INTEGER NOT NULL, read_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS key_spend(session_id TEXT PRIMARY KEY, month TEXT NOT NULL, usd REAL NOT NULL);
         CREATE TABLE IF NOT EXISTS stop_line_pass(session_id TEXT PRIMARY KEY, until INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS stop_line_held(session_id TEXT PRIMARY KEY, what TEXT NOT NULL, since INTEGER NOT NULL);",
    )?;
    // The night shift came after the stop line.
    night::add_column(db, "key_spend", "night_usd", "REAL NOT NULL DEFAULT 0")?;
    night::add_column(db, "key_spend", "night_since", "INTEGER NOT NULL DEFAULT 0")
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("stopline.")
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "stopline.set" => {
            for (key, max) in [("percent", 50.0), ("usd", 1_000_000.0)] {
                if p[key].is_null() {
                    continue;
                }
                let v = p[key].as_f64().filter(|v| (0.0..=max).contains(v)).ok_or("Choose an amount for the stop line.")?;
                db.execute("INSERT INTO stop_line(k,v) VALUES(?1,?2) ON CONFLICT(k) DO UPDATE SET v=excluded.v", params![key, v])?;
            }
            snapshot(db)
        }
        "stopline.note" => note(db, p),
        "stopline.spent" => {
            let month = this_month(db)?;
            db.execute("DELETE FROM key_spend", [])?;
            for row in p["rows"].as_array().into_iter().flatten() {
                if let (Some(id), Some(usd)) = (row["sessionId"].as_str(), row["usd"].as_f64()) {
                    db.execute("INSERT OR REPLACE INTO key_spend(session_id,month,usd,night_usd,night_since) VALUES(?1,?2,?3,?4,?5)",
                        params![id, month, usd, row["nightUsd"].as_f64().unwrap_or(0.0), row["nightSince"].as_i64().unwrap_or(0)])?;
                }
            }
            Ok(json!(true))
        }
        "stopline.check" => check(db, required(p, "sessionId", 160)?, required(p, "what", 10)?),
        "stopline.pass" => {
            let id = required(p, "sessionId", 160)?;
            // In a shift "go on" is for that shift. It lifts the owner's own line only when that is reached too.
            let night = over_night(db, id)?;
            if let Some((_, rule)) = &night {
                night::pass(db, id, rule)?;
            }
            let line = over(db, id)?;
            if night.is_some() && line.is_none() {
                return Ok(json!(true));
            }
            let until = match line {
                Some(line) if line["resetAt"].as_i64().unwrap_or(0) > now() => line["resetAt"].as_i64().unwrap_or(0),
                Some(line) if !line["usd"].is_null() => month_end(db)?,
                _ => now() + 5 * 3_600_000,
            };
            db.execute("INSERT OR REPLACE INTO stop_line_pass(session_id,until) VALUES(?1,?2)", params![id, until])?;
            // The hold itself goes at the next release, which also starts an agent that was kept off.
            Ok(json!(true))
        }
        "stopline.forget" => {
            db.execute("DELETE FROM stop_line_held WHERE session_id=?1", [required(p, "sessionId", 160)?])?;
            Ok(json!(true))
        }
        // The controller reads the transcripts only when a dollar line is set and an agent uses a key.
        "stopline.keys" => {
            if setting(db, "usd", 0.0)? <= 0.0 && !night::running(db)? {
                return Ok(json!([]));
            }
            let since: i64 = db.query_row("SELECT unixepoch('now','localtime','start of month','utc')*1000", [], |r| r.get(0))?;
            let ids = query(db, "SELECT session_id AS id FROM agent_profiles", "WHERE auth_secret<>'' AND session_id NOT IN (SELECT session_id FROM deleted_sessions)", [])?;
            ids.into_iter().map(|r| Ok(json!({"id": r["id"], "since": since, "nightSince": night::rule(db, field(&r, "id"))?.map(|n| n.since)}))).collect::<Result<Vec<_>>>().map(Value::Array)
        }
        "stopline.release" => release(db),
        _ => Err("Unknown stop line action.".into()),
    }
}

fn setting(db: &Connection, key: &str, default: f64) -> Result<f64> {
    Ok(db.query_row("SELECT v FROM stop_line WHERE k=?1", [key], |r| r.get(0)).optional()?.unwrap_or(default))
}
fn this_month(db: &Connection) -> Result<String> {
    Ok(db.query_row("SELECT strftime('%Y-%m','now','localtime')", [], |r| r.get(0))?)
}
fn month_end(db: &Connection) -> Result<i64> {
    Ok(db.query_row("SELECT unixepoch('now','localtime','start of month','+1 month','utc')*1000", [], |r| r.get(0))?)
}

/// The lowest 5-hour or weekly window of each CLI's own account (as ui/swap.js reads it).
fn note(db: &Connection, p: &Value) -> Result<Value> {
    let mut lowest: std::collections::BTreeMap<String, (f64, i64)> = Default::default();
    for account in p["accounts"].as_array().into_iter().flatten() {
        let provider = account["provider"].as_str().unwrap_or("");
        if account["id"] != format!("native:{provider}") || account["status"] == "error" {
            continue;
        }
        for group in account["groups"].as_array().into_iter().flatten() {
            if group["title"].as_str().unwrap_or("").to_lowercase().contains("review") {
                continue;
            }
            for row in group["rows"].as_array().into_iter().flatten() {
                let label = row["label"].as_str().unwrap_or("").to_lowercase();
                let Some(left) = row["remainingPercent"].as_f64().filter(|_| label == "5-hour limit" || label == "weekly limit") else { continue };
                let reset = row["resetAtMs"].as_i64().unwrap_or(0);
                lowest.entry(provider.to_owned()).and_modify(|seen| if left < seen.0 { *seen = (left, reset) }).or_insert((left, reset));
            }
        }
    }
    for (provider, (left, reset)) in lowest {
        // Read about once a minute: a write only when it says something new (the window redraws on writes).
        db.execute(
            "INSERT INTO plan_readings(provider,left_pct,reset_at,read_at) VALUES(?1,?2,?3,?4)
             ON CONFLICT(provider) DO UPDATE SET left_pct=excluded.left_pct,reset_at=excluded.reset_at,read_at=excluded.read_at
             WHERE left_pct<>excluded.left_pct OR reset_at<>excluded.reset_at OR read_at<excluded.read_at-600000",
            params![provider, left, reset, now()],
        )?;
    }
    Ok(json!(true))
}

/// What this agent is over: `{left, resetAt}` of its plan or `{usd, line}` of its key; None when it may
/// go on. The owner's own line, without what a night shift adds.
fn over(db: &Connection, session: &str) -> Result<Option<Value>> {
    let Some((provider, key)) = account(db, session)? else { return Ok(None) };
    if key {
        let line = setting(db, "usd", 0.0)?;
        let usd: Option<f64> = db.query_row("SELECT usd FROM key_spend WHERE session_id=?1 AND month=?2", params![session, this_month(db)?], |r| r.get(0)).optional()?;
        return Ok(usd.filter(|usd| line > 0.0 && *usd >= line).map(|usd| json!({"usd": usd, "line": line})));
    }
    plan_at(db, &provider, setting(db, "percent", PERCENT)?)
}

/// The same for the rules of a running shift, with `night: true`; None once the owner said go on in it.
fn over_night(db: &Connection, session: &str) -> Result<Option<(Value, night::Rule)>> {
    let (Some(rule), Some((provider, key))) = (night::rule(db, session)?, account(db, session)?) else { return Ok(None) };
    let why = if key {
        db.query_row("SELECT night_usd FROM key_spend WHERE session_id=?1 AND night_since=?2", params![session, rule.since], |r| r.get::<_, f64>(0))
            .optional()?
            .filter(|usd| rule.usd > 0.0 && *usd >= rule.usd)
            .map(|usd| json!({"usd": usd, "line": rule.usd}))
    } else {
        plan_at(db, &provider, rule.keep)?.map(|mut why| {
            why["line"] = json!(rule.keep);
            why
        })
    };
    Ok(why.map(|mut why| {
        why["night"] = json!(true);
        (why, rule)
    }))
}

/// Its CLI, and whether it uses an API key.
fn account(db: &Connection, session: &str) -> Result<Option<(String, bool)>> {
    Ok(db
        .query_row(
            "SELECT s.provider, coalesce(p.auth_secret,'')<>'' FROM sessions s LEFT JOIN agent_profiles p ON p.session_id=s.id WHERE s.id=?1",
            [session],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

fn plan_at(db: &Connection, provider: &str, line: f64) -> Result<Option<Value>> {
    let reading = db
        .query_row("SELECT left_pct, reset_at, read_at FROM plan_readings WHERE provider=?1", [provider], |r| Ok((r.get::<_, f64>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)))
        .optional()?;
    Ok(reading
        // After the reset, or with an old reading and no reset time, nobody knows: go on.
        .filter(|(left, reset, read)| line > 0.0 && *left <= line && if *reset > 0 { *reset > now() } else { now() - read < FRESH_MS })
        .map(|(left, reset, _)| json!({"left": left, "resetAt": reset})))
}

/// Why this agent must wait now: past the owner's line, or a shift's, and nobody said go on.
fn stops(db: &Connection, session: &str) -> Result<Option<Value>> {
    if !passed(db, session)? {
        if let Some(why) = over(db, session)? {
            return Ok(Some(why));
        }
    }
    Ok(over_night(db, session)?.map(|(why, _)| why))
}

fn passed(db: &Connection, session: &str) -> Result<bool> {
    Ok(db.query_row("SELECT 1 FROM stop_line_pass WHERE session_id=?1 AND until>?2", params![session, now()], |_| Ok(())).optional()?.is_some())
}

/// Whether new work must wait, without remembering a hold (the night shift keeps its own list).
pub(super) fn blocks(db: &Connection, session: &str) -> Result<bool> {
    Ok(paused::out_of_plan(db, session)? || stops(db, session)?.is_some())
}

fn check(db: &Connection, session: &str, what: &str) -> Result<Value> {
    // Paused (paused.rs): its plan's own notice covers it.
    if paused::holds(db, session)? {
        return Ok(json!(true));
    }
    if stops(db, session)?.is_none() {
        return Ok(json!(false));
    }
    // A start that is held stays a start: going on then means starting it. One held at its prompt
    // when Century closed becomes a start at the next launch.
    db.execute(
        "INSERT INTO stop_line_held(session_id,what,since) VALUES(?1,?2,?3)
         ON CONFLICT(session_id) DO UPDATE SET what='start',since=excluded.since WHERE excluded.what='start' AND what<>'start'",
        params![session, what, now()],
    )?;
    Ok(json!(true))
}

fn release(db: &Connection) -> Result<Value> {
    let (mut start, mut gone) = (Vec::new(), 0);
    let held = query(db, "SELECT session_id AS id, what FROM stop_line_held", "", [])?;
    let waiting = if held.is_empty() { vec![] } else { agent_activity::pending(db)? };
    for row in held {
        let id = field(&row, "id");
        // Nothing left to wake it for: it read the posts itself, or they are old.
        let idle = row["what"] == "wake" && !waiting.iter().any(|w| w["sessionId"] == row["id"]);
        if idle || stops(db, id)?.is_none() {
            gone += db.execute("DELETE FROM stop_line_held WHERE session_id=?1", [id])?;
            // After a reset the owner chooses who starts (paused.rs), unless they said go on.
            if row["what"] == "start" && (passed(db, id)? || !paused::after_reset(db, id)?) {
                start.push(id.to_owned());
            }
        }
    }
    Ok(json!({"start": start, "changed": gone > 0}))
}

/// Snapshot key `stopLine`: the two lines and what is held now, each with why.
pub(super) fn snapshot(db: &Connection) -> Result<Value> {
    let mut held = Vec::new();
    for mut row in query(db, "SELECT h.session_id AS sessionId, h.what, h.since FROM stop_line_held h JOIN sessions s ON s.id=h.session_id",
        "WHERE h.session_id NOT IN (SELECT session_id FROM deleted_sessions) AND h.session_id NOT IN (SELECT from_id FROM agent_swaps WHERE returned_at IS NULL) ORDER BY h.since", [])? {
        let id = field(&row, "sessionId").to_owned();
        if let Some(why) = stops(db, &id)? {
            row["why"] = why;
            held.push(row);
        }
    }
    Ok(json!({"percent": setting(db, "percent", PERCENT)?, "usd": setting(db, "usd", 0.0)?, "held": held}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reading(left: f64, reset: i64) -> Value {
        json!({"accounts": [
            {"id": "native:Claude", "provider": "Claude", "status": "ok", "groups": [
                {"title": "Usage", "rows": [{"label": "Weekly limit", "remainingPercent": 80, "resetAtMs": reset}, {"label": "5-hour limit", "remainingPercent": left, "resetAtMs": reset}]},
                {"title": "Code review", "rows": [{"label": "Weekly limit", "remainingPercent": 0, "resetAtMs": reset}]}]},
            {"id": "other", "provider": "Codex", "groups": [{"title": "Usage", "rows": [{"label": "5-hour limit", "remainingPercent": 0, "resetAtMs": reset}]}]}]})
    }

    #[test]
    fn work_is_held_past_the_line_until_the_reset_or_the_owner_says_go_on() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("board.db")).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "W", "path": dir.path()})).unwrap();
        let mk = |name: &str, provider: &str| {
            store.apply("session.create", json!({"workspaceId": ws["id"], "name": name, "provider": provider, "mode": "linked", "locator": "t"})).unwrap()["id"].as_str().unwrap().to_owned()
        };
        let (molt, jackal, kite) = (mk("Molt", "Claude"), mk("Jackal", "Codex"), mk("Kite", "Claude"));
        let check = |id: &str, what: &str| store.apply("stopline.check", json!({"sessionId": id, "what": what})).unwrap() == true;
        let held = || store.apply("snapshot", json!({})).unwrap()["stopLine"]["held"].clone();
        let hour = now() + 3_600_000;

        assert!(!check(&molt, "wake"), "no reading, no claim");
        store.apply("stopline.note", reading(6.0, hour)).unwrap();
        assert!(!check(&molt, "wake"), "6% is above the 5% line");
        store.apply("stopline.note", reading(4.0, hour)).unwrap();
        assert!(check(&molt, "wake") && check(&kite, "start"));
        assert!(!check(&jackal, "wake"), "another account of the same CLI is not this one");
        assert_eq!((held()[0]["why"]["left"].as_f64(), held().as_array().unwrap().len()), (Some(4.0), 2));

        store.apply("stopline.pass", json!({"sessionId": kite})).unwrap();
        assert_eq!(held().as_array().unwrap().len(), 1);
        assert_eq!(store.apply("stopline.release", json!({})).unwrap()["start"], json!([kite]), "and it is started now");
        assert_eq!(held(), json!([]), "no post waits for Molt any more");
        assert!(!check(&kite, "wake"), "the owner said go on");
        assert!(check(&molt, "wake"), "for that agent only");

        // The window reset: the hold goes away by itself.
        store.apply("stopline.note", reading(4.0, now() - 1)).unwrap();
        assert!(!check(&molt, "wake"));
        assert_eq!(held(), json!([]));
        store.apply("stopline.release", json!({})).unwrap();

        // Held at its prompt, then Century restarts: after the reset it waits for the owner, not forgotten.
        store.apply("stopline.note", reading(4.0, hour)).unwrap();
        assert!(check(&molt, "wake") && check(&molt, "start") && check(&molt, "wake"));
        assert_eq!(held()[0]["what"], "start");
        store.apply("stopline.note", reading(4.0, now() - 1)).unwrap();
        assert_eq!(store.apply("stopline.release", json!({})).unwrap()["start"], json!([]));
        assert!(check(&molt, "start"), "paused (paused.rs)");
        assert_eq!(store.apply("paused.start", json!({"account": "Claude"})).unwrap()["freed"][0]["id"], json!(molt));
        // A line that moved is no reset: it is started.
        store.apply("stopline.note", reading(4.0, hour)).unwrap();
        assert!(check(&molt, "start"));
        store.apply("stopline.set", json!({"percent": 2})).unwrap();
        assert_eq!(store.apply("stopline.release", json!({})).unwrap()["start"], json!([molt]));
        store.apply("stopline.set", json!({"percent": 5})).unwrap();
        // Ended by hand, nothing is held for it.
        store.apply("stopline.note", reading(4.0, hour)).unwrap();
        assert!(check(&molt, "wake"));
        store.apply("stopline.forget", json!({"sessionId": molt})).unwrap();
        assert_eq!(held(), json!([]));

        store.apply("stopline.note", reading(4.0, hour)).unwrap();
        store.apply("stopline.set", json!({"percent": 0})).unwrap();
        assert!(!check(&molt, "wake"), "off");
        assert!(store.apply("stopline.set", json!({"percent": 80})).is_err());

        // An agent on an API key has a dollar line, and the plan does not count for it.
        store.apply("stopline.set", json!({"percent": 5, "usd": 20})).unwrap();
        store.db.lock().unwrap().execute("INSERT INTO agent_profiles(session_id,auth_secret,updated_at) VALUES(?1,'ANTHROPIC_API_KEY',1)", [&molt]).unwrap();
        assert!(!check(&molt, "wake"));
        assert_eq!(store.apply("stopline.keys", json!({})).unwrap()[0]["id"], molt.as_str());
        store.apply("stopline.spent", json!({"rows": [{"sessionId": molt, "usd": 20.5}]})).unwrap();
        assert!(check(&molt, "start"));
        assert_eq!(held()[0]["why"], json!({"usd": 20.5, "line": 20.0}));
        store.apply("stopline.set", json!({"usd": 50})).unwrap();
        assert_eq!(held(), json!([]));
    }
}
