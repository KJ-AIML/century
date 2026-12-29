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
    let since = n.store.apply("stopline.keys", json!({})).unwrap()[0]["nightSince"].clone();
    assert_eq!(since, n.night()["shifts"][0]["lastFrom"]);
    let spent = |usd: f64, night: f64| n.store.apply("stopline.spent", json!({"rows": [{"sessionId": molt, "usd": usd, "nightUsd": night, "nightSince": since}]})).unwrap();
    let check = || n.store.apply("stopline.check", json!({"sessionId": molt, "what": "wake"})).unwrap() == true;
    let pass = || n.store.apply("stopline.pass", json!({"sessionId": molt})).unwrap();
    n.sql("INSERT INTO stop_line(k,v) VALUES('usd',50)");
    n.tick();
    let first = if n.state(&a) == "sent" { &a } else { &b };
    spent(3.5, 3.5);
    n.reply(first, &molt, "done");
    n.tick();
    assert_eq!(n.state(if first == &a { &b } else { &a }), "held:line", "$3.50 of tonight's $3, from the very first reading");
    assert!(check());
    let why = n.store.apply("snapshot", json!({})).unwrap()["stopLine"]["held"][0]["why"].clone();
    assert_eq!((why["night"].as_bool(), why["line"].as_f64()), (Some(true), Some(3.0)));

    // "Continue anyway" on the night's amount is for this shift, and leaves the monthly line alone.
    pass();
    assert!(!check());
    spent(51.0, 9.0);
    assert!(check(), "past $50 this month");
    pass();
    assert!(!check());
    // Neither the shift's pass nor the monthly one reaches into the next shift.
    n.op("night.go", json!({"action": "stop"}));
    std::thread::sleep(std::time::Duration::from_millis(5));
    n.op("night.go", json!({"action": "now"}));
    let since = n.store.apply("stopline.keys", json!({})).unwrap()[0]["nightSince"].clone();
    assert!(!check(), "nothing counted in this shift yet");
    n.store.apply("stopline.spent", json!({"rows": [{"sessionId": molt, "usd": 55.0, "nightUsd": 3.0, "nightSince": since}]})).unwrap();
    assert!(check());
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
    let began = |ago: i64| n.sql(&format!("UPDATE night_shifts SET starts_at={0},start_min=CAST(strftime('%H',{0}/1000,'unixepoch','localtime') AS INTEGER)*60+strftime('%M',{0}/1000,'unixepoch','localtime')", now() - ago));
    began(5 * 60 * MINUTE);
    assert_eq!(n.tick()["start"], json!([]));
    let s = n.night()["shifts"][0].clone();
    assert_eq!((s["state"].as_str(), s["note"].as_str()), (Some("off"), Some("missed")));
    // Every night: missed once, planned again.
    n.op("night.shift", json!({"nightly": true}));
    began(MINUTE);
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
    let again = || n.sql(&format!("UPDATE routines SET last_due={},last_day=''", now() - 26 * 60 * MINUTE));
    again();
    assert_eq!(n.tick()["start"], json!([loki]));
    assert_eq!(n.tick()["start"], json!([]), "once");
    assert_eq!(runs(), ["sent"]);
    // The clocks went back, or the computer moved west: the same time of the same day again.
    n.sql("UPDATE routines SET last_due=1");
    assert_eq!((n.tick()["start"].clone(), runs()), (json!([]), vec!["sent".to_owned()]));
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
    n.sql(&format!("UPDATE routine_runs SET state='done' WHERE state='sent'; UPDATE routines SET last_due={}, last_day='', at_min={}", now() - 40 * 60 * MINUTE, (h * 60 + m + 1440 - 60) % 1440));
    assert_eq!(n.tick()["start"], json!([]));
    assert_eq!(runs()[0], "missed");
    // By hand it runs whatever the time.
    assert_eq!(n.store.apply("routine.run", json!({"id": id})).unwrap()["start"], json!([loki]));
    // Again before it answered: the older run does not stay open.
    n.store.apply("routine.run", json!({"id": id})).unwrap();
    assert_eq!(runs()[..2], ["sent", "skippedagain"]);

    // New words do not skip a time that is due; a new time waits for its next one.
    n.sql("UPDATE routines SET last_due=5");
    let row = n.night()["routines"][0].clone();
    let save = |min: i64| n.op("routine.save", json!({"id": id, "sessionId": loki, "title": "Dawn", "body": "B", "days": 127, "atMin": min}));
    assert_eq!(save(int(&row, "atMin"))["lastDue"], 5);
    assert!(int(&save((int(&row, "atMin") + 1) % 1440), "lastDue") > 5);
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

#[test]
fn clock_times_are_right_at_any_hour() {
    let n = Night::new();
    let db = n.store.db.lock().unwrap();
    let day = 24 * 60 * MINUTE;
    for hour in 0..24 {
        let at = now() / day * day + hour * 60 * MINUTE;
        let (before, today, after) = (local(&db, at, 1, 600).unwrap(), local(&db, at, 0, 600).unwrap(), local(&db, at, -1, 600).unwrap());
        assert!(before < today && today < after && after - before <= 50 * 60 * MINUTE, "hour {hour}");
        assert_eq!((clock(&db, today).unwrap().as_str(), clock(&db, after).unwrap().as_str()), ("10:00", "10:00"));
        // The clocks changed by an hour since it was planned.
        assert_eq!(near(&db, today + 60 * MINUTE, 600).unwrap(), today);
        assert_eq!(near(&db, today - 60 * MINUTE, 600).unwrap(), today);
    }
    for min in 0..1440 {
        let next = next_at(&db, min).unwrap();
        assert!(next > now() - MINUTE && next <= now() + 25 * 60 * MINUTE, "{min}");
    }
}

#[test]
fn a_go_on_from_the_day_does_not_reach_into_the_shift() {
    let n = Night::new();
    let molt = n.agent("Molt", "Claude");
    let read = |left: i64| n.store.apply("stopline.note", json!({"accounts": [{"id": "native:Claude", "provider": "Claude", "groups": [{"title": "Usage", "rows": [
        {"label": "5-hour limit", "remainingPercent": left, "resetAtMs": now() + 3_600_000}]}]}]})).unwrap();
    let check = || n.store.apply("stopline.check", json!({"sessionId": molt, "what": "wake"})).unwrap() == true;
    read(4);
    assert!(check());
    n.store.apply("stopline.pass", json!({"sessionId": molt})).unwrap();
    assert!(!check());
    n.op("night.card", json!({"taskId": n.card("A"), "sessionId": molt, "picked": true}));
    n.op("night.go", json!({"action": "now"}));
    assert!(check(), "the shift keeps its own part");
    n.store.apply("stopline.pass", json!({"sessionId": molt})).unwrap();
    assert!(!check(), "unless the owner says so in the shift");
}

#[test]
fn an_agent_is_asked_about_again_just_before_it_starts() {
    let n = Night::new();
    let molt = n.agent("Molt", "Claude");
    let a = n.card("A");
    n.op("night.card", json!({"taskId": a, "sessionId": molt, "picked": true}));
    let read = |left: i64| n.store.apply("stopline.note", json!({"accounts": [{"id": "native:Claude", "provider": "Claude", "groups": [{"title": "Usage", "rows": [
        {"label": "5-hour limit", "remainingPercent": left, "resetAtMs": now() + 3_600_000}]}]}]})).unwrap();
    let wanted = || n.store.apply("night.wanted", json!({"sessionId": molt})).unwrap()["id"] == molt.as_str();
    let mark = |ago: i64| n.sql(&format!("INSERT OR REPLACE INTO agent_autostart(session_id,running,updated_at) VALUES('{molt}',0,{})", now() - ago));
    let posts = || n.night()["cards"][0]["messageId"].clone();
    assert!(!wanted(), "nothing was given to it");
    mark(MINUTE);
    n.op("night.go", json!({"action": "now"}));
    n.tick();
    assert!(wanted(), "off since before the shift");
    let brief = posts();
    // Its plan ran down while others were starting: the card waits, and is not sent twice.
    read(20);
    assert!(!wanted());
    assert_eq!(n.state(&a), "held:line");
    read(90);
    assert_eq!(n.tick()["start"], json!([molt]));
    assert_eq!((n.state(&a), posts()), ("sent".into(), brief.clone()));
    // It could not be started: no loop, until the owner ticks the card again.
    n.store.apply("night.unstarted", json!({"sessionId": molt})).unwrap();
    assert_eq!((n.tick()["start"].clone(), n.state(&a)), (json!([]), "held:start".into()));
    n.op("night.card", json!({"taskId": a, "picked": true}));
    assert_eq!(n.tick()["start"], json!([molt]));
    // The owner ended it, or the shift.
    mark(-MINUTE);
    assert!(!wanted());
    mark(MINUTE);
    assert!(wanted());
    n.op("night.go", json!({"action": "stop"}));
    assert!(!wanted());
}

#[test]
fn a_routine_held_after_its_brief_can_still_be_answered() {
    let n = Night::new();
    let loki = n.agent("Loki", "Claude");
    let r = n.op("routine.save", json!({"sessionId": loki, "title": "T", "body": "B", "days": 127, "atMin": 0}));
    n.store.apply("routine.run", json!({"id": r["id"]})).unwrap();
    n.store.apply("stopline.note", json!({"accounts": [{"id": "native:Claude", "provider": "Claude", "groups": [{"title": "Usage", "rows": [
        {"label": "5-hour limit", "remainingPercent": 2, "resetAtMs": now() + 3_600_000}]}]}]})).unwrap();
    assert!(n.store.apply("night.wanted", json!({"sessionId": loki})).unwrap().is_null());
    let run = || n.night()["routines"][0]["runs"][0].clone();
    assert_eq!((run()["state"].as_str(), run()["note"].as_str()), (Some("held"), Some("line")));
    n.tick();
    assert_eq!(run()["state"], "held");
    n.store.apply("message.post", json!({"author": "x", "sessionId": loki, "replyTo": run()["messageId"], "body": "Late, but done."})).unwrap();
    n.tick();
    assert_eq!((run()["state"].as_str(), run()["answer"].as_str()), (Some("done"), Some("Late, but done.")));
}

#[test]
fn a_database_from_before_the_night_shift_gets_its_columns() {
    let n = Night::new();
    let molt = n.agent("Molt", "Claude");
    n.sql(&format!("DROP TABLE key_spend; CREATE TABLE key_spend(session_id TEXT PRIMARY KEY, month TEXT NOT NULL, usd REAL NOT NULL); INSERT INTO key_spend VALUES('{molt}','2026-12',4)"));
    let path = n._dir.path().join("board.db");
    let Night { _dir, store, .. } = n;
    drop(store);
    for _ in 0..2 {
        let store = Store::open(&path).unwrap();
        let usd: (f64, f64) = store.db.lock().unwrap().query_row("SELECT usd,night_usd FROM key_spend", [], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        assert_eq!(usd, (4.0, 0.0));
    }
}

/// A Space on this project, with #general and #dev.
fn space(n: &Night) -> (String, String) {
    let (general, dev) = (n.card("#general"), n.card("#dev"));
    n.sql(&format!(
        "INSERT INTO local_spaces(space_id,slug,name,workspace_id,local_ws_path,onboarded_at) VALUES('sp','s','S','{}','/x',1);
         INSERT INTO local_space_channels(space_id,channel_id,local_task_id,room_id,kind) VALUES('sp','c1','{general}','r1','chat'),('sp','c2','{dev}','r2','chat');", n.ws));
    (general, dev)
}
fn space_tick(n: &Night, board: Value) -> Value {
    n.store.apply("night.tick", json!({"board": board})).unwrap()
}

#[test]
fn a_space_card_is_briefed_in_the_agents_channel_and_done_when_it_answers() {
    let n = Night::new();
    let molt = n.agent("Molt", "Claude");
    let (general, dev) = space(&n);
    let pick = |id: &str, title: &str| n.store.apply("night.card", json!({"workspaceId": n.ws, "taskId": id, "spaceId": "sp", "title": title, "rank": 5.0, "sessionId": molt, "picked": true}));
    assert!(pick("cp-1", "Pictures").unwrap_err().contains("in no channel"));
    n.sql(&format!("INSERT INTO task_participants(task_id,session_id) VALUES('{dev}','{molt}')"));
    assert!(pick("cp 1", "Pictures").is_err(), "not an ID");
    assert!(n.store.apply("night.card", json!({"workspaceId": n.ws, "taskId": "cp-1", "spaceId": "other", "title": "x", "sessionId": molt, "picked": true})).is_err());
    pick("cp-1", "Pictures").unwrap();
    let own = n.card("Own");
    n.op("night.card", json!({"taskId": own, "sessionId": molt, "picked": true}));

    n.op("night.go", json!({"action": "now"}));
    assert_eq!(n.store.apply("night.next", json!({})).unwrap(), json!([{"spaceId": "sp", "cardId": "cp-1", "held": false}]));
    assert_eq!(space_tick(&n, json!({"cp-1": {"stage": "open", "assigneeId": "", "title": "Pictures 2"}}))["start"], json!([molt]));
    assert_eq!((n.state("cp-1"), n.state(&own)), ("sent".into(), "".into()), "Space cards first, one at a time");
    let row = n.night()["cards"][0].clone();
    assert_eq!((field(&row, "title"), field(&row, "threadId"), field(&row, "spaceId")), ("Pictures 2", dev.as_str(), "sp"));
    let inbox = n.store.apply("session.inbox", json!({"sessionId": molt})).unwrap().to_string();
    assert!(inbox.contains("century-board card-claim cp-1 ") && inbox.contains(&format!("ask {dev}")));
    assert_eq!(n.store.apply("night.next", json!({})).unwrap(), json!([]));

    // Other talk of the agent in the channel is no answer; a reply to the brief is, and card-move replies to it.
    n.store.apply("message.post", json!({"taskId": dev, "author": "Molt", "sessionId": molt, "kind": "result", "body": "Done: card \"Other\""})).unwrap();
    n.tick();
    assert_eq!(n.state("cp-1"), "sent");
    n.store.apply("message.post", json!({"taskId": dev, "author": "Molt", "sessionId": molt, "kind": "result", "body": "Ready for review: card \"Pictures 2\""})).unwrap();
    n.tick();
    assert_eq!(n.state("cp-1"), "sent", "another card may have the same name");
    let brief = row["messageId"].as_str().unwrap();
    n.store.apply("message.post", json!({"author": "Molt", "sessionId": molt, "replyTo": brief, "body": "Ready for review: card \"Pictures 2\"\nTested."})).unwrap();
    assert_eq!(n.tick()["start"], json!([molt]));
    assert_eq!((n.state("cp-1"), n.state(&own)), ("done".into(), "sent".into()));
    // #general comes first once the agent is in it.
    n.sql(&format!("INSERT INTO task_participants(task_id,session_id) VALUES('{general}','{molt}')"));
    assert_eq!(channel(&n.store.db.lock().unwrap(), "sp", &molt).unwrap(), Some(general));
}

#[test]
fn a_space_card_somebody_else_took_or_that_cannot_be_read_waits_and_the_next_one_goes() {
    let n = Night::new();
    let molt = n.agent("Molt", "Claude");
    let (general, _) = space(&n);
    n.sql(&format!("INSERT INTO task_participants(task_id,session_id) VALUES('{general}','{molt}')"));
    for (id, rank) in [("cp-1", 9), ("cp-2", 8)] {
        n.op("night.card", json!({"taskId": id, "spaceId": "sp", "title": id, "rank": rank, "sessionId": molt, "picked": true}));
    }
    n.op("night.go", json!({"action": "now"}));
    assert_eq!(space_tick(&n, json!({}))["start"], json!([]));
    assert_eq!((n.state("cp-1"), n.state("cp-2")), ("held:offline".into(), "held:offline".into()));
    assert_eq!(n.store.apply("night.next", json!({})).unwrap().as_array().unwrap().len(), 2, "looked up again");
    let free = json!({"stage": "open", "assigneeId": "", "title": "cp"});
    for (card, state) in [(json!({"stage": "in_progress", "assigneeId": "else"}), "held:taken"), (json!({"stage": "done"}), "held:finished"), (json!({"gone": true}), "held:gone")] {
        n.sql("UPDATE night_cards SET state='',message_id=NULL");
        assert_eq!(space_tick(&n, json!({"cp-1": card, "cp-2": free}))["start"], json!([molt]));
        assert_eq!((n.state("cp-1"), n.state("cp-2")), (state.into(), "sent".into()));
    }
}

#[test]
fn an_older_board_keeps_its_night_cards_and_a_deleted_card_leaves_the_shift() {
    let n = Night::new();
    let molt = n.agent("Molt", "Claude");
    let (a, b) = (n.card("A"), n.card("B"));
    n.sql(&format!("DROP TABLE night_cards;
        CREATE TABLE night_cards(workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE, task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
            session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, picked INTEGER NOT NULL DEFAULT 1, state TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '',
            message_id TEXT, sent_at INTEGER NOT NULL DEFAULT 0, answer_id TEXT, done_at INTEGER NOT NULL DEFAULT 0);
        INSERT INTO night_cards(workspace_id,task_id,session_id,state,sent_at) VALUES('{0}','{a}','{molt}','sent',7),('{0}','{b}','{molt}','',0);", n.ws));
    for _ in 0..2 {
        initialize(&n.store.db.lock().unwrap()).unwrap();
    }
    assert_eq!((n.state(&a), n.night()["cards"].as_array().unwrap().len()), ("sent".into(), 2));
    n.store.apply("task.delete", json!({"taskId": a})).unwrap();
    n.sql(&format!("DELETE FROM tasks WHERE id='{a}'"));
    let left: i64 = n.store.db.lock().unwrap().query_row("SELECT count(*) FROM night_cards", [], |r| r.get(0)).unwrap();
    assert_eq!(left, 1);
}
