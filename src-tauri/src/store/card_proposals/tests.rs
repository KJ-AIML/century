//! Suggested cards on this device: propose, confirm once, some of them, later, from another
//! device, and who may not.
use super::*;
use crate::store::Store;
use tempfile::TempDir;

struct Board {
    dir: TempDir,
    store: Store,
    ws: Value,
    task: Value,
    loki: Value,
    mira: Value,
}

fn setup() -> Board {
    let dir = TempDir::new().unwrap();
    let store = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    let ws = store.apply("workspace.create", json!({"name": "Shop", "path": dir.path()})).unwrap();
    let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Plan the launch"})).unwrap();
    let agent = |name: &str| {
        store.apply("session.create", json!({"workspaceId": ws["id"], "name": name, "provider": "Claude",
            "mode": "linked", "locator": "Claude · in Century", "taskId": task["id"]})).unwrap()
    };
    let (loki, mira) = (agent("Loki"), agent("Mira"));
    Board { dir, store, ws, task, loki, mira }
}

impl Board {
    fn propose(&self, cards: Value) -> std::result::Result<Value, String> {
        self.store.apply("cards.propose", json!({"sessionId": self.loki["id"], "taskId": self.task["id"], "cards": cards}))
    }
    fn three(&self) -> Value {
        self.propose(json!([{"title": "Write the notes", "goal": "One page"}, {"title": "Record a demo", "assignee": "mira"}, {"title": "Pick a date"}])).unwrap()
    }
    fn add(&self, p: &Value, picks: Value) -> std::result::Result<Value, String> {
        self.store.apply("cards.add", json!({"taskId": p["taskId"], "messageId": p["messageId"], "picks": picks}))
    }
    fn titles(&self) -> Vec<String> {
        self.store.apply("snapshot", json!({})).unwrap()["tasks"].as_array().unwrap().iter()
            .filter(|t| t["workspaceId"] == self.ws["id"]).map(|t| t["title"].as_str().unwrap().to_owned()).collect()
    }
    fn inbox(&self, who: &Value) -> Vec<Value> {
        self.store.apply("session.inbox", json!({"sessionId": who["id"], "after": 0})).unwrap().as_array().unwrap().clone()
    }
    fn thread(&self) -> Vec<Value> {
        self.store.apply("task.thread", json!({"taskId": self.task["id"]})).unwrap().as_array().unwrap().clone()
    }
    fn told(&self) -> Vec<Value> {
        self.inbox(&self.loki).iter().filter_map(|m| {
            let body = m["body"].as_str()?;
            let json = body.split("```century-cards\n").nth(1)?.strip_suffix("\n```")?;
            Some(serde_json::from_str(json).unwrap())
        }).collect()
    }
}

#[test]
fn a_proposal_is_a_post_and_a_request_but_no_card() {
    let b = setup();
    let p = b.three();
    assert_eq!((p["source"].as_str(), p["status"].as_str()), (Some("cards"), Some("pending")));
    assert_eq!(b.titles(), ["Plan the launch"], "nothing reaches the board");
    let post = b.thread().last().unwrap().clone();
    assert_eq!(post["id"], p["messageId"]);
    let body = post["body"].as_str().unwrap();
    assert!(body.starts_with("Loki suggests 3 cards for the board.") && body.contains("1. Write the notes") && body.contains("3. Pick a date"), "{body}");
    // The assignee is matched to an agent of this project.
    assert_eq!(p["spec"]["cards"][1]["assignee"], "Mira");
    assert_eq!(p["spec"]["cards"][1]["assigneeId"], b.mira["id"]);
    // An older Century reads a request that can only be turned down.
    assert_eq!(p["spec"]["kind"], "choice");
    assert_eq!(p["spec"]["options"], json!([{"id": "reject", "label": "Do not use these cards"}]));
    // The same command again is the same proposal.
    assert_eq!(b.three()["id"], p["id"]);
    assert_eq!(b.store.apply("snapshot", json!({})).unwrap()["prompts"].as_array().unwrap().len(), 1);
}

#[test]
fn confirming_adds_the_ticked_cards_once_and_tells_the_agent_once() {
    let b = setup();
    let p = b.three();
    let picks = json!([{"i": 0, "title": "Write the release notes"}, {"i": 1, "assignee": "Mira", "assigneeId": b.mira["id"]}]);
    let done = b.add(&p, picks.clone()).unwrap();
    assert_eq!(done["added"].as_array().unwrap().len(), 2);
    // A double click, a retry, and a restart of Century.
    assert_eq!(b.add(&p, picks.clone()).unwrap()["added"], done["added"]);
    let again = Store::open(&b.dir.path().join("century.sqlite3")).unwrap();
    let after = again.apply("cards.add", json!({"taskId": p["taskId"], "messageId": p["messageId"], "picks": picks})).unwrap();
    assert_eq!(after["added"], done["added"]);
    let mut titles = b.titles();
    titles.sort();
    assert_eq!(titles, ["Plan the launch", "Record a demo", "Write the release notes"]);
    let card = b.store.apply("task.get", json!({"taskId": done["added"][0]["id"]})).unwrap();
    assert_eq!(card["goal"], "One page");
    // One message with what was added (and its ids) and what was not.
    let told = b.told();
    assert_eq!(told.len(), 1);
    assert_eq!(told[0]["added"][0]["id"], done["added"][0]["id"]);
    assert_eq!(told[0]["added"][0]["title"], "Write the release notes");
    assert_eq!(told[0]["notAdded"], json!([{"i": 2, "title": "Pick a date"}]));
    // Mira is on her card and hears about it there.
    let mira = b.inbox(&b.mira);
    assert!(mira.iter().any(|m| m["taskId"] == done["added"][1]["id"] && m["body"].as_str().unwrap().contains("Record a demo")));
    // The list is answered, and every device reads the same outcome from the conversation.
    let row = &b.store.apply("snapshot", json!({})).unwrap()["prompts"][0];
    assert_eq!((row["status"].as_str(), row["answerLabel"].as_str()), (Some("answered"), Some("Added 2 of 3 cards")));
    let outcomes: Vec<Value> = b.thread().iter().filter_map(|m| prompts::marker(m["body"].as_str().unwrap()))
        .filter(|(tag, _)| *tag == prompts::Tag::Status).map(|(_, v)| v).collect();
    assert_eq!(outcomes.len(), 1);
    assert_eq!(outcomes[0]["added"], done["added"]);
}

#[test]
fn cards_left_out_can_be_added_later_also_after_do_not_use() {
    let b = setup();
    let p = b.three();
    b.store.apply("prompt.answer", json!({"id": p["id"], "choice": "reject"})).unwrap();
    assert_eq!(b.titles().len(), 1);
    assert_eq!(b.told()[0]["status"], "rejected");
    assert!(b.store.apply("prompt.answer", json!({"id": p["id"], "choice": "reject"})).is_err());
    b.add(&p, json!([{"i": 2}])).unwrap();
    let all = b.add(&p, json!([{"i": 0}, {"i": 2}])).unwrap();
    assert_eq!(all["added"].as_array().unwrap().iter().map(|a| a["i"].as_i64().unwrap()).collect::<Vec<_>>(), [0, 2]);
    assert_eq!(b.titles().len(), 3);
    let told = b.told();
    assert_eq!(told.len(), 3);
    assert_eq!(told[2]["added"].as_array().unwrap().len(), 1, "only what this confirmation added");
}

#[test]
fn an_agent_cannot_confirm_its_own_proposal() {
    let b = setup();
    let p = b.three();
    let picks = json!([{"i": 0}]);
    // The accepting operation refuses a caller that names a session.
    for op in ["cards.add", "cards.claim", "cards.record"] {
        let err = b.store.apply(op, json!({"sessionId": b.loki["id"], "taskId": p["taskId"], "messageId": p["messageId"], "picks": picks})).unwrap_err();
        assert_eq!(err, "Only the owner adds suggested cards.");
    }
    // The general answer operation can only turn a list down.
    for op in ["prompt.answer", "prompt.relay"] {
        let err = b.store.apply(op, json!({"id": p["id"], "taskId": p["taskId"], "messageId": p["messageId"], "choice": "add", "picks": picks,
            "added": [{"i": 0, "id": "x"}]})).unwrap_err();
        assert!(err.contains("by the owner"), "{err}");
    }
    // An answer line in an agent's own post, here or from another device, is not an answer.
    let body = prompts::answer_body(p["id"].as_str().unwrap(), "Add", &json!({"choice": "add", "picks": picks}), "SAM");
    b.store.apply("message.post", json!({"taskId": p["taskId"], "sessionId": b.loki["id"], "body": body})).unwrap();
    b.store.test_import(p["taskId"].as_str().unwrap(), b.loki["id"].as_str(), "", &body);
    assert_eq!(b.titles().len(), 1);
    assert_eq!(b.store.apply("snapshot", json!({})).unwrap()["prompts"][0]["status"], "pending");
}

#[test]
fn the_owners_choice_from_another_computer_adds_the_cards_here_once() {
    let b = setup();
    let p = b.three();
    let task = p["taskId"].as_str().unwrap();
    let body = |picks: Value| prompts::answer_body(p["id"].as_str().unwrap(), "Add", &json!({"choice": "add", "picks": picks}), "SAM");
    b.store.test_import(task, None, "You · SAM", &body(json!([{"i": 9}])));
    b.store.test_import(task, None, "You · SAM", &body(json!([])));
    assert_eq!(b.titles().len(), 1, "an invalid choice changes nothing");
    b.store.test_import(task, None, "You · SAM", &body(json!([{"i": 0}, {"i": 1, "assignee": "Gone", "assigneeId": "gone"}])));
    b.store.test_import(task, None, "You · SAM", &body(json!([{"i": 0}, {"i": 1}])));
    assert_eq!(b.titles().len(), 3);
    assert_eq!(b.told().len(), 1);
    let row = &b.store.apply("snapshot", json!({})).unwrap()["prompts"][0];
    assert_eq!(row["answeredDevice"], "SAM");
}

#[test]
fn another_computers_proposal_is_answered_by_post_and_stays_listed_for_days() {
    let b = setup();
    let ws = b.ws["id"].as_str().unwrap();
    let task = b.task["id"].as_str().unwrap();
    b.store.test_execute("INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at) VALUES('sam-agent',?1,'Pi','Pi','linked','connected','r','SAM',0)", &[ws]);
    b.store.test_execute("INSERT INTO team_proxies(id,host_task,device,platform) VALUES('sam-agent','host','SAM','win32')", &[]);
    b.store.test_execute("INSERT INTO task_participants(task_id,session_id) VALUES(?1,'sam-agent')", &[task]);
    let spec = prompts::checked_spec(&cards::spec(&json!([{"title": "One"}, {"title": "Two"}]))).unwrap();
    b.store.test_import(task, Some("sam-agent"), "", &prompts::request_body("Pi", "remote-p", &spec));
    b.store.test_execute("UPDATE messages SET created_at=created_at-3*86400000 WHERE session_id='sam-agent'", &[]);
    let seen = b.store.apply("snapshot", json!({})).unwrap()["prompts"][0].clone();
    assert_eq!((seen["id"].as_str(), seen["remote"].as_bool()), (Some("remote-p"), Some(true)));
    assert_eq!(seen["spec"]["cards"][1]["title"], "Two");
    let sent = b.add(&seen, json!([{"i": 1}])).unwrap();
    assert_eq!(sent["status"], "sent");
    assert_eq!(b.titles(), ["Plan the launch"], "the agent's computer adds them");
    let (tag, answer) = prompts::marker(b.thread().last().unwrap()["body"].as_str().unwrap()).unwrap();
    assert_eq!((tag, answer["picks"][0]["i"].as_i64()), (prompts::Tag::Answer, Some(1)));
    assert_eq!(b.store.apply("snapshot", json!({})).unwrap()["prompts"], json!([]));
}

#[test]
fn limits_and_projects_are_kept_apart() {
    let b = setup();
    let many: Vec<Value> = (0..13).map(|i| json!({"title": format!("Card number {i}")})).collect();
    assert!(b.propose(json!(many)).unwrap_err().contains("1 to 12"));
    assert!(b.propose(json!([])).is_err());
    assert!(b.propose(json!([{"title": "x".repeat(201)}])).unwrap_err().contains("200"));
    assert!(b.propose(json!([{"title": "A", "assignee": "Nobody"}])).unwrap_err().contains("No agent named"));
    // Another project's agent, card and people.
    let other = b.store.apply("workspace.create", json!({"name": "Other", "path": b.dir.path().join("..")})).unwrap();
    let theirs = b.store.apply("task.create", json!({"workspaceId": other["id"], "title": "Elsewhere"})).unwrap();
    let nora = b.store.apply("session.create", json!({"workspaceId": other["id"], "name": "Nora", "provider": "Claude", "mode": "linked", "locator": "x"})).unwrap();
    let err = b.store.apply("cards.propose", json!({"sessionId": b.loki["id"], "taskId": theirs["id"], "cards": [{"title": "A"}]})).unwrap_err();
    assert!(err.contains("another project"), "{err}");
    assert!(b.propose(json!([{"title": "A", "assignee": "Nora"}])).is_err());
    let p = b.three();
    assert!(b.add(&p, json!([{"i": 0, "assignee": "Nora", "assigneeId": nora["id"]}])).is_err());
    assert_eq!(b.titles().len(), 1, "a refused choice adds nothing");
    assert!(b.store.apply("cards.add", json!({"taskId": theirs["id"], "messageId": p["messageId"], "picks": [{"i": 0}]})).is_err());
    assert!(b.add(&p, json!([])).is_err() && b.add(&p, json!([{"i": 3}])).is_err() && b.add(&p, json!([{"i": 0}, {"i": 0}])).is_err());
}

#[test]
fn a_close_open_card_is_named_and_the_note_follows_the_board() {
    let b = setup();
    let p = b.propose(json!([{"title": "Plan the launch."}, {"title": "Record a demo"}])).unwrap();
    assert_eq!(p["spec"]["cards"][0]["similar"], "Plan the launch");
    assert!(p["spec"]["cards"][1]["similar"].is_null());
    b.store.apply("task.archive", json!({"taskId": b.task["id"], "archived": false})).unwrap();
    let demo = b.store.apply("task.create", json!({"workspaceId": b.ws["id"], "title": "Record the demo"})).unwrap();
    let cards = |b: &Board| b.store.apply("snapshot", json!({})).unwrap()["prompts"][0]["spec"]["cards"].clone();
    assert_eq!(cards(&b)[1]["similar"], "Record the demo");
    b.store.apply("task.archive", json!({"taskId": demo["id"], "archived": true})).unwrap();
    assert!(cards(&b)[1]["similar"].is_null());
}

#[test]
fn a_stopped_agent_leaves_its_proposal_and_a_deleted_card_takes_it_away() {
    let b = setup();
    let p = b.three();
    b.store.apply("session.status", json!({"sessionId": b.loki["id"], "runId": b.loki["runId"], "status": "stopped"})).unwrap();
    assert_eq!(b.store.apply("snapshot", json!({})).unwrap()["prompts"][0]["status"], "pending");
    b.add(&p, json!([{"i": 0}])).unwrap();
    for s in [&b.loki, &b.mira] {
        b.store.apply("session.status", json!({"sessionId": s["id"], "runId": s["runId"], "status": "stopped"})).unwrap();
    }
    b.store.apply("task.delete", json!({"taskId": b.task["id"]})).unwrap();
    let left: i64 = b.store.db.lock().unwrap().query_row("SELECT count(*) FROM card_proposal_items", [], |r| r.get(0)).unwrap();
    assert_eq!(left, 0);
}

#[test]
fn an_existing_board_gets_the_table_and_an_older_century_still_opens_it() {
    let b = setup();
    let version = |s: &Store| -> i64 { s.db.lock().unwrap().query_row("PRAGMA user_version", [], |r| r.get(0)).unwrap() };
    let before = version(&b.store);
    b.store.test_execute("DROP TABLE card_proposal_items", &[]);
    drop(b.store);
    let again = Store::open(&b.dir.path().join("century.sqlite3")).unwrap();
    assert_eq!(version(&again), before, "no new schema version: an older app is not locked out");
    let p = again.apply("cards.propose", json!({"sessionId": b.loki["id"], "taskId": b.task["id"], "cards": [{"title": "A new one"}]})).unwrap();
    again.apply("cards.add", json!({"taskId": p["taskId"], "messageId": p["messageId"], "picks": [{"i": 0}]})).unwrap();
}
