//! The century-board command, close titles, and the Space route on both computers.
use super::*;
use std::cell::{Cell, RefCell};

#[test]
fn close_titles_are_found_and_numbered_ones_are_not() {
    assert!(close_titles("Write the release notes", "write release notes"));
    assert!(close_titles("แก้หน้าเข้าสู่ระบบ", "แก้หน้า เข้าสู่ระบบ"));
    assert!(!close_titles("Phase 1: login", "Phase 2: login"));
    assert!(!close_titles("Write the release notes", "Test on Windows"));
    assert!(!close_titles("Fix login on Mac", "Fix login on iOS"));
    assert!(!close_titles("", "") && !close_titles("...", "!!!") && !close_titles("x", "y"));
}

#[test]
fn untrusted_cards_are_bounded_and_a_bad_list_cannot_be_added() {
    let spec = |cards: Value| crate::prompts::checked_spec(&json!({"kind": "choice", "title": "t", "options": [{"id": "reject", "label": "No"}], "cards": cards})).unwrap();
    let ok = spec(json!([{"title": "a\n\u{7}b", "goal": "g".repeat(9000), "assignee": "x".repeat(300), "assigneeId": "../x", "extra": 1}]));
    let card = &ok["cards"][0];
    assert_eq!(card["title"], "a b");
    assert_eq!(card["goal"].as_str().unwrap().chars().count(), GOAL_MAX + 1);
    assert_eq!(card["assignee"].as_str().unwrap().chars().count(), NAME_MAX + 1);
    assert!(card["assigneeId"].is_null() && card["extra"].is_null());
    assert!(spec(json!([{"goal": "no title"}]))["cards"].is_null());
    assert!(spec(json!(vec![json!({"title": "x"}); 13]))["cards"].is_null());
    // The strict check names the problem.
    assert!(cards_input(&json!([{"title": "A", "due": "x"}])).unwrap_err().contains("unknown field \"due\""));
    assert!(cards_input(&json!([{"title": "A"}, {"title": "a!"}])).unwrap_err().contains("repeats"));
    assert!(cards_input(&json!(["A"])).is_err() && cards_input(&json!("A")).is_err());
    assert!(cards_input(&json!([{"title": "A", "goal": "g".repeat(1201)}])).is_err());
}

/// One Space on a relay both computers use. `knows_id`: the relay returns the same card for an id
/// it has. `lose`: the next card is stored but its answer never arrives.
struct Hub {
    cards: RefCell<Vec<Value>>,
    posts: Cell<usize>,
    knows_id: bool,
    lose: Cell<bool>,
    down: Cell<bool>,
}

impl Hub {
    fn new(knows_id: bool) -> Self {
        Self { cards: RefCell::new(vec![json!({"id": "b0", "title": "Record a demo", "body": "", "stage": "open"})]), posts: Cell::new(0), knows_id, lose: Cell::new(false), down: Cell::new(false) }
    }
    fn call(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
        if self.down.get() {
            return Err("The relay is unreachable.".into());
        }
        match (method, path) {
            ("GET", "/v1/spaces/sp1") => Ok(json!({"space": {"id": "sp1", "name": "Crew"}, "issues": [], "boardCards": *self.cards.borrow(),
                "channels": [{"id": "c-general", "name": "general", "kind": "chat"}, {"id": "c-board", "name": "task-board", "kind": "board"}]})),
            ("POST", "/v1/spaces/sp1/board") => {
                self.posts.set(self.posts.get() + 1);
                let mut card = body.unwrap().clone();
                assert_eq!(card["channelId"], "c-board");
                let mut cards = self.cards.borrow_mut();
                if self.knows_id {
                    if let Some(c) = cards.iter().find(|c| c["id"] == card["id"]) {
                        return Ok(json!({"card": c, "existing": true}));
                    }
                } else {
                    card["id"] = json!(format!("random-{}", cards.len()));
                }
                cards.push(card.clone());
                if self.lose.replace(false) {
                    return Err("Timed out.".into());
                }
                Ok(json!({"card": card}))
            }
            _ => Err(format!("unexpected {method} {path}")),
        }
    }
    fn titles(&self) -> Vec<String> {
        self.cards.borrow().iter().map(|c| c["title"].as_str().unwrap().to_owned()).collect()
    }
}

struct Device {
    _dir: tempfile::TempDir,
    store: Store,
    task: String,
}

/// A computer with #general of the Space, and `Loki` in it: its own agent, or another computer's.
fn device(own_agent: bool) -> Device {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("board.db")).unwrap();
    let ws = store.apply("workspace.create", json!({"name": "Crew", "path": dir.path()})).unwrap()["id"].as_str().unwrap().to_owned();
    let task = store.apply("task.create", json!({"workspaceId": ws, "title": "#general · Crew"})).unwrap()["id"].as_str().unwrap().to_owned();
    store.team("space-bind-save", &json!({"spaceId": "sp1", "slug": "crew", "name": "Crew", "workspaceId": ws, "localWsPath": dir.path()})).unwrap();
    store.team("space-channel-bind", &json!({"spaceId": "sp1", "channelId": "c-general", "localTaskId": task, "roomId": "room-1"})).unwrap();
    let agent = |id: &str, name: &str| {
        store.test_execute("INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at) VALUES(?1,?2,?3,'Claude','linked','connected','r','x',0)", &[id, &ws, name]);
        store.test_execute("INSERT INTO task_participants(task_id,session_id) VALUES(?1,?2)", &[&task, id]);
    };
    agent("loki", "Loki");
    if !own_agent {
        store.test_execute("INSERT INTO team_proxies(id,host_task,device,platform) VALUES('loki','host','SAM','win32')", &[]);
    }
    Device { _dir: dir, store, task }
}

fn run<T>(hub: &Hub, dev: &Device, f: impl FnOnce(&Ctx) -> T) -> T {
    let relay = |m: &str, p: &str, b: Option<&Value>| hub.call(m, p, b);
    f(&Ctx { store: &dev.store, relay: &relay })
}

fn propose_on(hub: &Hub, dev: &Device) -> Value {
    let args: Vec<String> = [dev.task.as_str(), "--json", r#"[{"title":"Write the notes","goal":"One page"},{"title":"Record the demo"},{"title":"Pick a date"}]"#].map(str::to_owned).to_vec();
    run(hub, dev, |cx| propose(cx, &args, Some("loki"), Some("r"), || unreachable!())).unwrap()
}

fn posts(dev: &Device) -> Vec<Value> {
    dev.store.apply("task.thread", json!({"taskId": dev.task})).unwrap().as_array().unwrap().clone()
}

fn add(hub: &Hub, dev: &Device, message: &Value, picks: Value) -> Result<Value, String> {
    run(hub, dev, |cx| decide(cx, "desktop.cardsAdd", &json!({"taskId": dev.task, "messageId": message, "picks": picks, "author": "KJ"})))
}

fn inbox_cards(dev: &Device) -> Vec<Value> {
    dev.store.apply("session.inbox", json!({"sessionId": "loki", "after": 0})).unwrap().as_array().unwrap().iter()
        .filter_map(|m| m["body"].as_str()?.split("```century-cards\n").nth(1)?.strip_suffix("\n```").map(|j| serde_json::from_str(j).unwrap()))
        .collect()
}

#[test]
fn the_command_checks_its_input_and_names_a_close_space_card() {
    let (hub, dev) = (Hub::new(true), device(true));
    let out = propose_on(&hub, &dev);
    assert_eq!((out["status"].as_str(), out["cards"].as_u64()), (Some("pending"), Some(3)));
    assert!(out["next"].as_str().unwrap().contains("inbox"));
    assert_eq!(hub.posts.get(), 0, "nothing reaches the Space board");
    let spec = &dev.store.apply("snapshot", json!({})).unwrap()["prompts"][0]["spec"];
    assert_eq!(spec["cards"][1]["similar"], "Record a demo");
    let bad = |args: &[&str]| run(&hub, &dev, |cx| propose(cx, &args.iter().map(|s| s.to_string()).collect::<Vec<_>>(), Some("loki"), None, || Ok("[{\"title\":\"From stdin\"}]".into())));
    assert!(bad(&[]).unwrap_err().starts_with("Usage"));
    assert!(bad(&["--json", "[]"]).unwrap_err().starts_with("Usage"));
    assert!(bad(&[&dev.task]).unwrap_err().contains("one way"));
    assert!(bad(&[&dev.task, "--json", "[oops"]).unwrap_err().contains("not valid"));
    assert!(bad(&[&dev.task, "--accept"]).unwrap_err().contains("Unknown option"));
    assert!(bad(&["nope", "--stdin"]).is_err());
    // Offline, the proposal still goes out.
    hub.down.set(true);
    assert_eq!(bad(&[&dev.task, "--stdin"]).unwrap()["status"], "pending");
}

#[test]
fn a_space_proposal_is_added_once_on_the_agents_own_computer() {
    let (hub, dev) = (Hub::new(true), device(true));
    let message = propose_on(&hub, &dev)["messageId"].clone();
    let picks = json!([{"i": 0, "title": "Write the release notes"}, {"i": 2}]);
    let done = add(&hub, &dev, &message, picks.clone()).unwrap();
    assert_eq!(done["added"].as_array().unwrap().len(), 2);
    assert_eq!(add(&hub, &dev, &message, picks).unwrap()["added"], done["added"]);
    assert_eq!(hub.titles(), ["Record a demo", "Write the release notes", "Pick a date"]);
    assert_eq!(hub.cards.borrow()[1]["body"], "One page");
    assert_eq!(hub.cards.borrow()[1]["author"], "KJ");
    let told = inbox_cards(&dev);
    assert_eq!(told.len(), 1);
    assert_eq!(told[0]["notAdded"][0]["title"], "Record the demo");
    // It never lands on the project's own board too.
    assert!(dev.store.apply("cards.add", json!({"taskId": dev.task, "messageId": message, "picks": [{"i": 1}]})).is_err());
}

#[test]
fn an_answer_the_relay_lost_does_not_make_a_second_card() {
    for knows_id in [true, false] {
        let (hub, dev) = (Hub::new(knows_id), device(true));
        let message = propose_on(&hub, &dev)["messageId"].clone();
        hub.lose.set(true);
        assert!(add(&hub, &dev, &message, json!([{"i": 0}, {"i": 2}])).is_err());
        assert_eq!(dev.store.apply("snapshot", json!({})).unwrap()["prompts"][0]["status"], "pending");
        // The owner tries again, perhaps after a restart and with another title.
        let done = add(&hub, &dev, &message, json!([{"i": 0, "title": "Notes"}, {"i": 2}])).unwrap();
        assert_eq!(done["added"].as_array().unwrap().len(), 2);
        assert_eq!(hub.titles(), ["Record a demo", "Write the notes", "Pick a date"], "relay knows ids: {knows_id}");
    }
}

#[test]
fn some_cards_added_before_the_relay_failed_are_kept() {
    let (hub, dev) = (Hub::new(true), device(true));
    let message = propose_on(&hub, &dev)["messageId"].clone();
    let relay = |m: &str, p: &str, b: Option<&Value>| if m == "POST" && b.unwrap()["title"] == "Pick a date" { Err("No.".to_owned()) } else { hub.call(m, p, b) };
    let cx = Ctx { store: &dev.store, relay: &relay };
    let out = decide(&cx, "desktop.cardsAdd", &json!({"taskId": dev.task, "messageId": message, "picks": [{"i": 0}, {"i": 2}]})).unwrap();
    assert_eq!((out["added"].as_array().unwrap().len(), out["failed"]["title"].as_str()), (1, Some("Pick a date")));
    assert_eq!(add(&hub, &dev, &message, json!([{"i": 2}])).unwrap()["added"].as_array().unwrap().len(), 2);
    assert_eq!(hub.titles().len(), 3);
}

#[test]
fn the_owner_on_another_computer_adds_to_the_space_and_the_agent_hears_it() {
    let hub = Hub::new(true);
    let (sam, mac) = (device(true), device(false));
    propose_on(&hub, &sam);
    // The post travels to the Mac through the channel's room.
    let request = posts(&sam).last().unwrap()["body"].as_str().unwrap().to_owned();
    mac.store.test_import(&mac.task, Some("loki"), "", &request);
    let seen = mac.store.apply("snapshot", json!({})).unwrap()["prompts"][0].clone();
    assert_eq!((seen["remote"].as_bool(), seen["spec"]["cards"][0]["title"].as_str()), (Some(true), Some("Write the notes")));
    // With nobody of the Mac in the channel the answer cannot travel: nothing is added.
    assert!(add(&hub, &mac, &seen["messageId"], json!([{"i": 0}])).unwrap_err().contains("would not reach"));
    assert_eq!(hub.posts.get(), 0);
    mac.store.test_execute("INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at) SELECT 'ann',workspace_id,'Ann','Claude','linked','connected','r','x',0 FROM tasks WHERE id=?1", &[&mac.task]);
    mac.store.test_execute("INSERT INTO task_participants(task_id,session_id) VALUES(?1,'ann')", &[&mac.task]);
    mac.store.test_execute("INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after) VALUES(?1,'ann','host','',0,0)", &[&mac.task]);
    let done = add(&hub, &mac, &seen["messageId"], json!([{"i": 0}, {"i": 1}])).unwrap();
    assert_eq!((done["status"].as_str(), done["added"].as_array().unwrap().len()), (Some("sent"), 2));
    assert_eq!(add(&hub, &mac, &seen["messageId"], json!([{"i": 0}])).unwrap()["added"].as_array().unwrap().len(), 2, "again adds nothing");
    assert_eq!(hub.posts.get(), 2);
    assert_eq!(mac.store.apply("snapshot", json!({})).unwrap()["prompts"], json!([]));
    // The answer reaches SAM: the row closes and Loki gets one message, and no second set of cards.
    let answer = posts(&mac).last().unwrap()["body"].as_str().unwrap().to_owned();
    sam.store.test_import(&sam.task, None, "You · Mac", &answer);
    sam.store.test_import(&sam.task, None, "You · Mac", &answer);
    let row = sam.store.apply("snapshot", json!({})).unwrap()["prompts"][0].clone();
    assert_eq!((row["status"].as_str(), row["answeredDevice"].as_str()), (Some("answered"), Some("Mac")));
    assert_eq!(row["answer"]["added"], done["added"]);
    let told = inbox_cards(&sam);
    assert_eq!((told.len(), told[0]["added"].clone()), (1, done["added"].clone()));
    // The owner, now at SAM, asks for the same cards and one more: only the new one is made.
    let message = row["messageId"].clone();
    assert_eq!(add(&hub, &sam, &message, json!([{"i": 1}, {"i": 2}])).unwrap()["added"].as_array().unwrap().len(), 3);
    assert_eq!(hub.posts.get(), 3);
}

#[test]
fn two_computers_confirming_at_once_make_one_card_and_tell_its_agent_once() {
    // The other computer's card lands between this one's look at the board and its own post.
    let (hub, dev) = (Hub::new(true), device(true));
    let message = propose_on(&hub, &dev)["messageId"].clone();
    let relay = |m: &str, p: &str, b: Option<&Value>| {
        if m == "POST" {
            hub.call(m, p, b).unwrap();
        }
        hub.call(m, p, b)
    };
    let cx = Ctx { store: &dev.store, relay: &relay };
    let before = posts(&dev).len();
    let out = decide(&cx, "desktop.cardsAdd", &json!({"taskId": dev.task, "messageId": message, "picks": [{"i": 0, "assignee": "Molt", "assigneeId": "molt"}]})).unwrap();
    assert_eq!(out["added"].as_array().unwrap().len(), 1);
    assert_eq!(hub.titles().len(), 2, "one new card");
    assert!(out["unreached"].is_null(), "this computer did not try to tell the agent: {out}");
    assert!(posts(&dev)[before..].iter().all(|m| !m["body"].as_str().unwrap().starts_with("Assigned a card")));
}

#[test]
fn do_not_use_adds_nothing_to_the_space() {
    let hub = Hub::new(true);
    let sam = device(true);
    propose_on(&hub, &sam);
    let message = posts(&sam).last().unwrap()["id"].clone();
    run(&hub, &sam, |cx| decide(cx, "desktop.cardsDismiss", &json!({"taskId": sam.task, "messageId": message}))).unwrap();
    assert_eq!(inbox_cards(&sam)[0]["status"], "rejected");
    assert_eq!(hub.posts.get(), 0);
}
