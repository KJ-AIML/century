//! What is left of the Claude plan, as Claude Code itself reports it. Its statusLine JSON carries
//! `rate_limits` (Pro, Max and Ultra, after the first answer of a session), and every Claude agent
//! Century runs already sends that JSON for its context meter. On macOS the CLI's sign-in is in the
//! Keychain, so there is no file to ask the service with; this needs no sign-in at all.
//!
//! One row per window. Agents report what they saw last, so an idle one can be behind: within one
//! window the highest use counts, and a window that ended earlier says nothing.
use super::*;

const WINDOWS: [(&str, &str); 2] = [("five_hour", "5-hour limit"), ("seven_day", "Weekly limit")];
/// Two reports of the same window may round its reset differently.
const SAME: i64 = 120_000;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    Ok(db.execute_batch("CREATE TABLE IF NOT EXISTS claude_usage(window TEXT PRIMARY KEY, used REAL NOT NULL, reset_at INTEGER NOT NULL, read_at INTEGER NOT NULL);")?)
}

/// Keeps the windows of one statusLine payload.
pub(super) fn note(db: &Connection, payload: &Value) -> Result<()> {
    for (key, _) in WINDOWS {
        let window = &payload["rate_limits"][key];
        let (Some(used), Some(reset)) = (window["used_percentage"].as_f64(), window["resets_at"].as_f64()) else { continue };
        let reset = (reset * 1000.0) as i64;
        if !used.is_finite() || reset <= now() {
            continue;
        }
        db.execute(
            "INSERT INTO claude_usage(window,used,reset_at,read_at) VALUES(?1,?2,?3,?4)
             ON CONFLICT(window) DO UPDATE SET
               used=CASE WHEN excluded.reset_at>reset_at+?5 THEN excluded.used ELSE max(used,excluded.used) END,
               reset_at=max(reset_at,excluded.reset_at), read_at=excluded.read_at
             WHERE excluded.reset_at>=reset_at-?5",
            params![key, used.clamp(0.0, 100.0), reset, now(), SAME],
        )?;
    }
    Ok(())
}

/// The account as the quota screen lists them (live_quotas.rs), or null without a report. A window
/// that has ended since is left out: nobody has said how much of the next one is used.
pub(super) fn account(db: &Connection) -> Result<Value> {
    let (mut rows, mut read) = (Vec::new(), 0);
    for (key, label) in WINDOWS {
        let found: Option<(f64, i64, i64)> = db
            .query_row("SELECT used,reset_at,read_at FROM claude_usage WHERE window=?1 AND reset_at>?2", params![key, now()], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))
            .optional()?;
        if let Some((used, reset, at)) = found {
            let left = ((100.0 - used) * 10.0).round() / 10.0;
            rows.push(json!({"label": label, "remainingPercent": left, "quotaAvailable": left >= 100.0, "resetAtMs": reset}));
            read = read.max(at);
        }
    }
    if rows.is_empty() {
        return Ok(Value::Null);
    }
    Ok(json!({"id": "native:Claude", "provider": "Claude", "label": "Claude Code · local CLI", "plan": null, "status": "ok",
        "groups": [{"title": "CLAUDE MODELS", "description": "As the Claude agents in Century last reported it", "rows": rows}], "fetchedAt": read}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_plan_is_read_from_what_the_agents_report() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("board.db")).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "W", "path": dir.path()})).unwrap();
        let id = store.apply("session.create", json!({"workspaceId": ws["id"], "name": "Molt", "provider": "Claude", "mode": "linked", "locator": "t"})).unwrap()["id"].clone();
        let hour = now() / 1000 + 3600;
        let say = |five: Value, week: Value| store.apply("context.report", json!({"sessionId": id, "payload": {"rate_limits": {"five_hour": five, "seven_day": week}}})).unwrap();
        let window = |used: f64, reset: i64| json!({"used_percentage": used, "resets_at": reset});
        let left = || store.apply("quotas.claude", json!({})).unwrap()["groups"][0]["rows"].as_array().cloned().unwrap_or_default()
            .iter().map(|r| (r["label"].as_str().unwrap().to_owned(), r["remainingPercent"].as_f64().unwrap())).collect::<Vec<_>>();
        let (five, week) = ("5-hour limit".to_owned(), "Weekly limit".to_owned());

        assert_eq!(store.apply("quotas.claude", json!({})).unwrap(), Value::Null, "no report, no claim");
        say(window(23.5, hour), window(41.0, hour * 2));
        assert_eq!(left(), vec![(five.clone(), 76.5), (week.clone(), 59.0)]);
        // An agent that has been idle still shows what it saw then.
        say(window(10.0, hour - 1), Value::Null);
        assert_eq!(left()[0].1, 76.5);
        say(window(99.0, hour - 18_000 + 3_000), Value::Null);
        assert_eq!(left()[0].1, 76.5, "an earlier window is over");
        say(window(2.0, hour + 18_000), Value::Null);
        assert_eq!(left(), vec![(five, 98.0), (week, 59.0)], "the next window starts again");
        say(window(50.0, 1_000), json!({"used_percentage": null}));
        assert_eq!(left()[0].1, 98.0);
    }
}
