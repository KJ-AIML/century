//! A used-up plan pauses every agent on it, once; the owner starts them again (store/paused.rs).
use super::*;

struct Board {
    store: Store,
    _dir: tempfile::TempDir,
    path: std::path::PathBuf,
    spaces: Vec<Value>,
}

impl Board {
    fn new(spaces: usize) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("board.db");
        let store = Store::open(&path).unwrap();
        let spaces = (0..spaces).map(|i| {
            let folder = dir.path().join(format!("p{i}"));
            std::fs::create_dir(&folder).unwrap();
            store.apply("workspace.create", json!({"name": format!("P{i}"), "path": folder})).unwrap()
        }).collect();
        Self { store, path, _dir: dir, spaces }
    }
    fn ask(&self, op: &str, p: Value) -> Value {
        self.store.apply(op, p).unwrap_or_else(|e| panic!("{op}: {e}"))
    }
    fn agent(&self, space: usize, name: &str, provider: &str) -> String {
        let s = self.ask("session.create", json!({"workspaceId": self.spaces[space]["id"], "name": name, "provider": provider, "mode": "linked", "locator": "t"}));
        self.ask("session.configure", json!({"sessionId": s["id"], "runner": "in_app"}));
        self.ask("agent.autostart.mark", json!({"sessionId": s["id"], "running": true}));
        s["id"].as_str().unwrap().to_owned()
    }
    fn sql(&self, sql: &str) {
        rusqlite::Connection::open(&self.path).unwrap().execute_batch(sql).unwrap();
    }
    fn paused(&self) -> Value {
        self.ask("snapshot", json!({}))["paused"].clone()
    }
    fn names(&self) -> Vec<String> {
        let data = self.ask("snapshot", json!({}));
        data["paused"]["agents"].as_array().unwrap().iter()
            .map(|a| data["sessions"].as_array().unwrap().iter().find(|s| s["id"] == a["sessionId"]).unwrap()["name"].as_str().unwrap().to_owned()).collect()
    }
}

const OUT: &str = "You've hit your weekly limit";

#[test]
fn one_agent_at_its_limit_pauses_its_account_everywhere_with_one_notice() {
    let b = Board::new(2);
    let (crab, loki) = (b.agent(0, "Crab", "Claude"), b.agent(1, "Loki", "Claude"));
    let (_codex, keyed, off) = (b.agent(0, "Hussle", "Codex"), b.agent(1, "Keyed", "Claude"), b.agent(1, "Off", "Claude"));
    b.ask("agent.autostart.mark", json!({"sessionId": off, "running": false}));
    b.sql(&format!("INSERT INTO agent_profiles(session_id,auth_secret,updated_at) VALUES('{keyed}','K',0) ON CONFLICT(session_id) DO UPDATE SET auth_secret='K'"));
    let out = |id: &str, why: &str| b.ask("paused.out", json!({"sessionId": id, "why": why}));

    assert_eq!(out(&keyed, OUT), false, "an API key is not the plan");
    assert_eq!(out(&crab, "You've hit your Opus limit"), false, "the other models go on");
    assert!(b.names().is_empty());
    assert_eq!(out(&crab, OUT), true);
    assert_eq!(b.names(), ["Crab", "Loki"], "not another CLI, a key, or one that was off");
    let since = b.paused()["plans"][0]["since"].clone();
    assert_eq!(out(&loki, OUT), true);
    let plans = b.paused()["plans"].clone();
    assert_eq!((plans.as_array().unwrap().len(), &plans[0]["since"], plans[0]["backAt"].as_i64()), (1, &since, Some(0)), "one notice however many say it");
    b.ask("paused.seen", json!({"account": "Claude"}));
    out(&loki, OUT);
    assert_eq!(b.paused()["plans"][0]["seen"], 1, "read is read");
    // Nothing starts or wakes them, and the stop line has no item of its own for them.
    assert_eq!(b.ask("stopline.check", json!({"sessionId": loki, "what": "wake"})), true);
    assert_eq!(b.ask("snapshot", json!({}))["stopLine"]["held"], json!([]));

    // The reset: a new notice, and still nobody starts.
    b.sql("UPDATE plans_out SET reset_at=1");
    let done = b.ask("paused.tick", json!({}));
    assert_eq!((&done["changed"], &done["freed"]), (&json!(true), &json!([])));
    let plan = b.paused()["plans"][0].clone();
    assert!(plan["backAt"].as_i64().unwrap() > 0 && plan["seen"] == 0);
    assert_eq!(b.names(), ["Crab", "Loki"]);
    assert_eq!(b.ask("paused.tick", json!({}))["changed"], false);

    // One project at a time. The one the limit cut off is told to go on.
    b.ask("context.state", json!({"sessionId": crab, "state": "limit", "reason": OUT}));
    assert_eq!(b.ask("paused.start", json!({"account": "Claude", "workspaceId": b.spaces[0]["id"]}))["freed"], json!([{"id": crab, "cut": true}]));
    assert_eq!(b.names(), ["Loki"]);
    assert_eq!(b.ask("paused.start", json!({"account": "Claude"}))["freed"], json!([{"id": loki, "cut": false}]));
    assert_eq!(b.paused(), json!({"plans": [], "agents": []}), "the notice goes with the last one");
    assert!(b.store.apply("paused.start", json!({})).is_err());
}

#[test]
fn a_persons_new_message_starts_only_the_agent_it_is_for() {
    let b = Board::new(1);
    let (crab, loki) = (b.agent(0, "Crab", "Claude"), b.agent(0, "Loki", "Claude"));
    let task = b.ask("task.create", json!({"workspaceId": b.spaces[0]["id"], "title": "T"}));
    for id in [&crab, &loki] {
        b.ask("task.participate", json!({"taskId": task["id"], "sessionId": id, "joined": true}));
    }
    let post = |from: Option<&str>, to: &str| {
        let mut p = json!({"taskId": task["id"], "body": "hello", "kind": "note", "recipientId": to});
        if let Some(from) = from { p["sessionId"] = json!(from); } else { p["author"] = json!("You"); }
        b.ask("message.post", p)
    };
    post(None, &crab);
    b.sql("UPDATE messages SET created_at=created_at-60000");
    b.ask("paused.out", json!({"sessionId": crab, "why": OUT}));
    post(Some(&loki), &crab);
    assert_eq!(b.ask("paused.tick", json!({}))["freed"], json!([]), "what was there before, and other agents' posts, wait");
    std::thread::sleep(std::time::Duration::from_millis(5));
    post(None, &crab);
    assert_eq!(b.ask("paused.tick", json!({}))["freed"], json!([{"id": crab, "cut": false}]));
    assert_eq!(b.names(), ["Loki"]);
    assert_eq!(b.ask("paused.holds", json!({"sessionId": loki})), true);
}

#[test]
fn a_plan_is_back_when_a_reading_or_an_agent_at_work_says_so() {
    let b = Board::new(1);
    let (crab, loki) = (b.agent(0, "Crab", "Claude"), b.agent(0, "Loki", "Claude"));
    let back = || { b.ask("paused.tick", json!({})); b.paused()["plans"][0]["backAt"].as_i64().unwrap() > 0 };
    let reading = |left: f64| b.sql(&format!("INSERT OR REPLACE INTO plan_readings(provider,left_pct,reset_at,read_at) VALUES('Claude',{left},0,{})", now() + 1000));
    b.ask("paused.out", json!({"sessionId": crab, "why": OUT}));
    reading(40.0);
    assert!(!back(), "a reading that never agreed that it ran out says nothing");
    reading(0.0);
    assert!(!back());
    reading(100.0);
    assert!(back(), "reset early, or the owner got more");
    b.ask("paused.out", json!({"sessionId": crab, "why": OUT}));
    assert!(!back(), "it ran out again");
    b.sql(&format!("DELETE FROM plan_readings; INSERT OR REPLACE INTO session_listening(session_id,started_at,until) VALUES('{loki}',{},{})", now() + 1000, now() + 900_000));
    assert!(!back(), "a turn that was under way");
    b.sql("UPDATE session_listening SET started_at=started_at+400000");
    assert!(back());
}

#[test]
fn opening_century_starts_only_the_project_used_last() {
    let b = Board::new(2);
    let (crab, loki) = (b.agent(0, "Crab", "Claude"), b.agent(1, "Loki", "Codex"));
    let launch = || b.ask("paused.launch", json!({})).as_array().unwrap().iter().map(|r| r["id"].as_str().unwrap().to_owned()).collect::<Vec<_>>();
    assert_eq!(launch().len(), 2, "nobody knows which one yet");
    b.ask("paused.here", json!({"workspaceId": b.spaces[1]["id"]}));
    assert_eq!(launch(), [loki.clone()]);
    assert_eq!((b.names(), b.paused()["plans"].clone()), (vec!["Crab".to_owned()], json!([])), "no notice for that");
    b.ask("paused.here", json!({"workspaceId": b.spaces[0]["id"]}));
    assert_eq!(launch(), [crab.clone()]);
    assert_eq!(b.names(), ["Loki"]);
    // Planned work starts it; a used-up plan is not lifted by that.
    b.ask("paused.out", json!({"sessionId": crab, "why": OUT}));
    assert_eq!(b.ask("paused.free", json!({"sessionId": crab, "launch": true})), false);
    assert_eq!(b.ask("paused.free", json!({"sessionId": loki, "launch": true})), true);
    assert_eq!(b.names(), ["Crab"]);
    // And it stays paused at the next launch.
    assert_eq!(launch(), [crab.clone()], "listed, and held when its turn comes");
    assert_eq!(b.ask("stopline.check", json!({"sessionId": crab, "what": "start"})), true);
}

#[test]
fn an_agent_the_stop_line_kept_off_waits_for_the_owner_after_the_reset() {
    let b = Board::new(1);
    let crab = b.agent(0, "Crab", "Claude");
    let read = |left: f64, reset: i64| b.sql(&format!("INSERT OR REPLACE INTO plan_readings(provider,left_pct,reset_at,read_at) VALUES('Claude',{left},{reset},{})", now()));
    read(3.0, now() + 3_600_000);
    assert_eq!(b.ask("stopline.check", json!({"sessionId": crab, "what": "start"})), true);
    read(3.0, now() - 1);
    assert_eq!(b.ask("stopline.release", json!({}))["start"], json!([]));
    assert_eq!(b.names(), ["Crab"]);
    assert!(b.paused()["plans"][0]["backAt"].as_i64().unwrap() > 0);
}
