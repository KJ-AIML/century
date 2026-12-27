use super::*;

struct Night {
    _dir: tempfile::TempDir,
    store: Store,
    ws: String,
}

impl Night {
    fn new() -> Self {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("board.db")).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "W", "path": dir.path()})).unwrap()["id"].as_str().unwrap().to_owned();
        Self { _dir: dir, store, ws }
    }
    fn op(&self, op: &str, mut p: Value) -> Value {
        p["workspaceId"] = json!(self.ws);
        self.store.apply(op, p).unwrap()
    }
    fn agent(&self, name: &str, provider: &str) -> String {
        self.op("session.create", json!({"name": name, "provider": provider, "mode": "linked", "locator": format!("{provider} · in Century · x")}))["id"].as_str().unwrap().to_owned()
    }
    fn card(&self, title: &str) -> String {
        self.op("task.create", json!({"title": title}))["id"].as_str().unwrap().to_owned()
    }
    fn sql(&self, sql: &str) {
        self.store.db.lock().unwrap().execute_batch(sql).unwrap();
    }
    fn tick(&self) -> Value {
        self.store.apply("night.tick", json!({})).unwrap()
    }
    fn night(&self) -> Value {
        self.store.apply("snapshot", json!({})).unwrap()["night"].clone()
    }
    fn state(&self, task: &str) -> String {
        let night = self.night();
        let row = night["cards"].as_array().unwrap().iter().find(|c| c["taskId"] == task).unwrap().clone();
        format!("{}{}", field(&row, "state"), if row["note"] == "" { String::new() } else { format!(":{}", field(&row, "note")) })
    }
    fn reply(&self, task: &str, agent: &str, body: &str) {
        let night = self.night();
        let id = night["cards"].as_array().unwrap().iter().find(|c| c["taskId"] == task).unwrap()["messageId"].clone();
        self.store.apply("message.post", json!({"author": "x", "sessionId": agent, "replyTo": id, "body": body})).unwrap();
    }
}

#[test]
fn a_shift_hands_out_one_card_per_agent_and_the_next_when_it_is_answered() {
    let n = Night::new();
    let (molt, jackal) = (n.agent("Molt", "Claude"), n.agent("Jackal", "Codex"));
    let (a, b, c) = (n.card("A"), n.card("B"), n.card("C"));
    assert!(n.store.apply("night.go", json!({"workspaceId": n.ws, "action": "now"})).is_err(), "nothing ticked");
    assert!(n.store.apply("night.card", json!({"workspaceId": n.ws, "taskId": a, "picked": true})).is_err(), "nobody chosen");
    for (task, agent) in [(&a, &molt), (&b, &molt), (&c, &jackal)] {
        n.op("night.card", json!({"taskId": task, "sessionId": agent, "picked": true}));
    }
    n.op("night.go", json!({"action": "now"}));
    let done = n.tick();
    assert_eq!((done["awake"].as_bool(), done["start"].as_array().unwrap().len()), (Some(true), 2));
    let states = [n.state(&a), n.state(&b), n.state(&c)];
    assert_eq!(states.iter().filter(|s| *s == "sent").count(), 2, "{states:?}");
    let (first, next) = if n.state(&a) == "sent" { (&a, &b) } else { (&b, &a) };
    assert_eq!(n.tick()["start"], json!([]), "one card at a time");
    let inbox = n.store.apply("session.inbox", json!({"sessionId": molt})).unwrap();
    assert!(inbox.to_string().contains("Night shift until"), "the brief is in its inbox");

    n.reply(first, &molt, "Done, tests pass.");
    assert_eq!(n.tick()["start"], json!([molt]));
    assert_eq!((n.state(first), n.state(next)), ("done".into(), "sent".into()));
    let night = n.night();
    assert!(night["cards"].as_array().unwrap().iter().any(|c| c["answer"] == "Done, tests pass."));

    // At the end nothing more is handed out, and what was not answered stays visible.
    n.sql("UPDATE night_shifts SET ends_at=1");
    assert_eq!(n.tick(), json!({"start": [], "awake": false}));
    let night = n.night();
    assert_eq!((night["shifts"][0]["state"].as_str(), n.state(next)), (Some("off"), "sent".into()));

    // The next shift starts clean: finished cards are gone, the others are handed out again.
    n.op("night.go", json!({"action": "now"}));
    n.tick();
    assert_eq!(n.night()["cards"].as_array().unwrap().len(), 2);
}

#[test]
fn the_kept_part_of_the_plan_holds_cards_until_the_reset() {
    let n = Night::new();
    let molt = n.agent("Molt", "Claude");
    let a = n.card("A");
    n.op("night.card", json!({"taskId": a, "sessionId": molt, "picked": true}));
    let read = |left: i64| n.store.apply("stopline.note", json!({"accounts": [{"id": "native:Claude", "provider": "Claude", "groups": [{"title": "Usage", "rows": [
        {"label": "5-hour limit", "remainingPercent": left, "resetAtMs": now() + 3_600_000}]}]}]})).unwrap();
    read(25);
    n.op("night.go", json!({"action": "now"}));
    assert_eq!(n.tick()["start"], json!([]));
    assert_eq!(n.state(&a), "held:line", "30% is kept, above the 5% stop line");
    read(90);
    assert_eq!(n.tick()["start"], json!([molt]));
    // While it works, other agents' posts do not wake it below the kept part either.
    read(25);
    assert_eq!(n.store.apply("stopline.check", json!({"sessionId": molt, "what": "wake"})).unwrap(), true);
    n.op("night.go", json!({"action": "stop"}));
    assert_eq!(n.store.apply("stopline.check", json!({"sessionId": molt, "what": "wake"})).unwrap(), false);
}

#[test]
fn an_agent_on_a_key_stops_at_the_nights_amount() {
    let n = Night::new();
    let molt = n.agent("Molt", "Claude");
    let (a, b) = (n.card("A"), n.card("B"));
    n.sql(&format!("INSERT INTO agent_profiles(session_id,auth_secret,updated_at) VALUES('{molt}','ANTHROPIC_API_KEY',1)"));
    for t in [&a, &b] {
        n.op("night.card", json!({"taskId": t, "sessionId": molt, "picked": true}));
    }
    n.op("night.go", json!({"action": "now"}));
    assert_eq!(n.store.apply("stopline.keys", json!({})).unwrap()[0]["id"], molt.as_str(), "counted even without a monthly line");
    let spent = |usd: f64| n.store.apply("stopline.spent", json!({"rows": [{"sessionId": molt, "usd": usd}]})).unwrap();
    spent(40.0);
    n.tick();
    let first = if n.state(&a) == "sent" { &a } else { &b };
    spent(43.5);
    n.reply(first, &molt, "done");
    n.tick();
    assert_eq!(n.state(if first == &a { &b } else { &a }), "held:line", "$3.50 of tonight's $3");
}

#[test]
fn a_planned_shift_starts_on_time_or_says_it_was_missed() {
    let n = Night::new();
    let molt = n.agent("Molt", "Claude");
    n.op("night.card", json!({"taskId": n.card("A"), "sessionId": molt, "picked": true}));
    n.op("night.go", json!({"action": "plan"}));
    let starts = int(&n.night()["shifts"][0], "startsAt");
    assert!(starts > now() && starts <= now() + 24 * 60 * MINUTE + 60 * MINUTE);
    assert_eq!(n.tick()["awake"], false);
    n.sql(&format!("UPDATE night_shifts SET starts_at={}", now() - 5 * 60 * MINUTE));
    assert_eq!(n.tick()["start"], json!([]));
    let s = n.night()["shifts"][0].clone();
    assert_eq!((s["state"].as_str(), s["note"].as_str()), (Some("off"), Some("missed")));
    // Every night: missed once, planned again.
    n.op("night.shift", json!({"nightly": true}));
    n.sql(&format!("UPDATE night_shifts SET starts_at={}", now() - MINUTE));
    assert_eq!(n.tick()["start"], json!([molt]));
    n.op("night.go", json!({"action": "stop"}));
    assert_eq!(n.night()["shifts"][0]["state"], "planned");
}

#[test]
fn a_routine_runs_once_per_time_and_never_catches_up() {
    let n = Night::new();
    let loki = n.agent("Loki", "Claude");
    let (h, m) = { let db = n.store.db.lock().unwrap(); db.query_row("SELECT CAST(strftime('%H','now','localtime') AS INTEGER),CAST(strftime('%M','now','localtime') AS INTEGER)", [], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))).unwrap() };
    let r = n.op("routine.save", json!({"sessionId": loki, "title": "Morning", "body": "Sum up the night.", "days": 127, "atMin": h * 60 + m, "onlyNew": true}));
    let id = r["id"].as_str().unwrap();
    let runs = || n.night()["routines"][0]["runs"].as_array().unwrap().iter().map(|r| format!("{}{}", field(r, "state"), field(r, "note"))).collect::<Vec<_>>();
    assert_eq!(n.tick()["start"], json!([]), "a new routine waits for its next time");
    let again = || n.sql(&format!("UPDATE routines SET last_due={}", now() - 26 * 60 * MINUTE));
    again();
    assert_eq!(n.tick()["start"], json!([loki]));
    assert_eq!(n.tick()["start"], json!([]), "once");
    assert_eq!(runs(), ["sent"]);
    again();
    n.tick();
    assert_eq!(runs()[0], "skippedbusy");
    // It answers; with nothing new since, the next time costs nothing.
    let run = n.night()["routines"][0]["runs"][1].clone();
    n.store.apply("message.post", json!({"author": "x", "sessionId": loki, "replyTo": run["messageId"], "body": "All quiet."})).unwrap();
    again();
    n.tick();
    assert_eq!(runs(), ["skippednothing", "skippedbusy", "done"]);
    again();
    let commit = json!({"commits": {n.ws.clone(): now() + 1000}});
    assert_eq!(n.store.apply("night.tick", commit).unwrap()["start"], json!([loki]), "a new commit is something new");

    // Century was closed at its time.
    n.sql(&format!("UPDATE routine_runs SET state='done' WHERE state='sent'; UPDATE routines SET last_due={}, at_min={}", now() - 40 * 60 * MINUTE, (h * 60 + m + 1440 - 60) % 1440));
    assert_eq!(n.tick()["start"], json!([]));
    assert_eq!(runs()[0], "missed");
    // By hand it runs whatever the time.
    assert_eq!(n.store.apply("routine.run", json!({"id": id})).unwrap()["start"], json!([loki]));
}

#[test]
fn a_routine_turns_itself_off_after_three_runs_without_an_answer() {
    let n = Night::new();
    let loki = n.agent("Loki", "Claude");
    let r = n.op("routine.save", json!({"sessionId": loki, "title": "T", "body": "B", "days": 1, "atMin": 0}));
    for _ in 0..3 {
        n.store.apply("routine.run", json!({"id": r["id"]})).unwrap();
        n.sql(&format!("UPDATE routine_runs SET at={} WHERE state='sent'", now() - NO_ANSWER - 1));
        n.tick();
    }
    let row = n.night()["routines"][0].clone();
    assert_eq!((row["enabled"].as_i64(), row["offReason"].as_str()), (Some(0), Some("fails")));
    n.store.apply("routine.enable", json!({"id": r["id"], "enabled": true})).unwrap();
    assert_eq!(n.night()["routines"][0]["fails"], 0);
    assert!(n.store.apply("routine.save", json!({"workspaceId": n.ws, "sessionId": loki, "title": "T", "body": "B", "days": 0, "atMin": 0})).is_err());
}

#[test]
fn questions_of_the_night_do_not_ring_the_phone_until_the_end() {
    let n = Night::new();
    let molt = n.agent("Molt", "Claude");
    let a = n.card("A");
    n.op("night.card", json!({"taskId": a, "sessionId": molt, "picked": true}));
    n.op("night.go", json!({"action": "now"}));
    n.tick();
    n.op("input.create", json!({"taskId": a, "sessionId": molt, "target": "you", "label": "Which one?"}));
    let waiting = || super::super::phone_notify::waiting_items_from_db(&n.store.db.lock().unwrap()).unwrap().len();
    assert_eq!(waiting(), 0);
    n.op("night.go", json!({"action": "stop"}));
    assert_eq!(waiting(), 1);
}
