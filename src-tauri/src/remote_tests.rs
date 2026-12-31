use super::*;
use crate::store::Store;

struct Rig {
    dir: tempfile::TempDir,
    team: Arc<Team>,
    core: Arc<Controller>,
    ws: String,
    task: String,
    agent: String,
}

fn rig() -> Rig {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let id = |v: Value| v["id"].as_str().unwrap().to_owned();
    let ws = id(store.apply("workspace.create", json!({"name": "W", "path": dir.path()})).unwrap());
    let task = id(store.apply("task.create", json!({"workspaceId": ws, "title": "Card"})).unwrap());
    let agent = id(store.apply("session.create", json!({"workspaceId": ws, "name": "Loki", "provider": "Pi", "mode": "linked", "locator": "Pi", "taskId": task})).unwrap());
    store.team("space-bind-save", &json!({"spaceId": "sp1", "slug": "w", "name": "W", "workspaceId": ws, "localWsPath": dir.path()})).unwrap();
    let core = Arc::new(Controller::new(store.clone(), db.clone(), Arc::new(|| {})).unwrap());
    let team = Arc::new(Team::detached(store, db));
    Rig { dir, team, core, ws, task, agent }
}

impl Rig {
    fn ask(&self, op: &str, p: Value) -> Result<Value, String> {
        act(&self.team, &self.core, "", &json!({"from": "phone-1", "fromName": "Pixel"}), op, &p)
    }
    fn on(&self) {
        settings(&self.team, "desktop.remoteSet", &json!({"on": true})).unwrap();
    }
    fn command(&self, command: &str) -> String {
        self.team.store().apply("prompt.open", json!({"sessionId": self.agent, "source": "run",
            "spec": {"title": "Try it", "why": "Only you can.", "command": command}})).unwrap()["id"].as_str().unwrap().to_owned()
    }
}

#[test]
fn nothing_is_done_for_another_device_until_the_owner_turns_it_on() {
    let r = rig();
    for Action(name, ..) in ACTIONS {
        let error = r.ask(name, json!({"workspaceId": r.ws, "sessionId": r.agent})).unwrap_err();
        assert!(error.contains("does not take orders"), "{name}: {error}");
    }
    assert!(wanted(&r.team).is_empty());
    assert_eq!(settings(&r.team, "desktop.remoteGet", &json!({})).unwrap()["orders"], json!([]));
    r.on();
    assert_eq!(r.ask("board", json!({})).unwrap()["agents"][0]["name"], "Loki");
}

#[test]
fn only_the_listed_actions_exist() {
    let r = rig();
    r.on();
    for op in ["desktop.remoteSet", "desktop.spaceSecretGet", "relay.list", "relay.add", "file.save", "project.remove", "session.delete", "snapshot",
        "terminal.open", "terminal.write", "workspace.create", "worktree.remove", "desktop.spaceFileSave", "", "session.reopen"] {
        assert!(r.ask(op, json!({"sessionId": r.agent, "workspaceId": r.ws, "on": true})).unwrap_err().contains("does not do that"), "{op}");
    }
    // Every action but `board` names what it is about, or it could not be checked.
    for Action(name, _, keys, _) in ACTIONS.iter().filter(|a| a.0 != "board") {
        assert!(keys.iter().any(|k| NAMES.contains(k)), "{name}");
        assert!(r.ask(name, json!({})).is_err(), "{name}");
    }
}

#[test]
fn the_board_leaves_out_folders_and_other_projects() {
    let r = rig();
    r.on();
    let other = r.dir.path().join("private");
    std::fs::create_dir_all(&other).unwrap();
    let ws = r.team.store().apply("workspace.create", json!({"name": "Private", "path": other})).unwrap();
    r.team.store().apply("session.create", json!({"workspaceId": ws["id"], "name": "Secret agent", "provider": "Pi", "mode": "linked", "locator": "Pi"})).unwrap();
    let id = r.command("echo hi");
    let board = r.ask("board", json!({})).unwrap();
    let text = board.to_string();
    assert!(!text.contains("Secret agent") && !text.contains("Private"), "{text}");
    assert!(!board["agents"].to_string().contains(&*r.dir.path().to_string_lossy()), "{text}");
    assert_eq!(board["spaces"][0]["spaceId"], "sp1");
    assert_eq!(board["on"], json!([{"taskId": r.task, "sessionId": r.agent}]));
    assert_eq!((&board["prompts"][0]["id"], &board["prompts"][0]["spec"]["run"]["command"]), (&json!(id), &json!("echo hi")));
}

#[test]
fn a_command_runs_only_as_it_was_shown_and_can_be_watched_and_typed_in() {
    let r = rig();
    r.on();
    let id = r.command(if cfg!(windows) { "set /p A=" } else { "read A; echo got-$A" });
    let error = r.ask("run.start", json!({"promptId": id, "command": "echo other"})).unwrap_err();
    assert!(error.contains("Nothing was run"), "{error}");
    assert!(r.ask("agent.look", json!({"promptId": id})).is_err());
    let command = r.ask("board", json!({})).unwrap()["prompts"][0]["spec"]["run"]["command"].clone();
    r.ask("run.start", json!({"promptId": id, "command": command})).unwrap();
    let seen = r.ask("agent.look", json!({"promptId": id})).unwrap();
    assert!(seen["lines"].as_array().unwrap().len() == 32 && seen["live"] == true, "{seen}");
    if cfg!(windows) {
        r.ask("run.stop", json!({"promptId": id})).unwrap();
        return;
    }
    r.ask("agent.type", json!({"promptId": id, "data": "phone\r"})).unwrap();
    let deadline = Instant::now() + Duration::from_secs(20);
    let mut at = seen["at"].clone();
    loop {
        let now = r.ask("agent.look", json!({"promptId": id, "at": at})).unwrap();
        if now["lines"].to_string().contains("got-phone") {
            break;
        }
        at = now["at"].clone();
        assert!(Instant::now() < deadline, "{now}");
    }
    assert!(r.ask("agent.type", json!({"promptId": id, "data": "x".repeat(4001)})).is_err());
    let orders = settings(&r.team, "desktop.remoteGet", &json!({})).unwrap()["orders"].clone();
    assert_eq!((&orders[0]["device"], &orders[0]["op"], &orders[0]["target"]), (&json!("Pixel"), &json!("agent.type"), &json!(id)));
    assert!(!orders.to_string().contains("phone\\r"), "what was typed is not written down");
    r.core.shutdown();
}

#[test]
fn a_link_goes_only_to_a_safe_address_with_no_password_in_it() {
    let me = json!({"deviceId": "d1", "deviceName": "KJ’s Mac & co"});
    let url = link_url("https://relay.example/old?x=1#y", &me).unwrap();
    assert_eq!(url.path(), "/v1/link");
    assert_eq!(url.query_pairs().find(|(k, _)| k == "name").unwrap().1, "KJ’s Mac & co");
    assert!(url.query_pairs().all(|(k, _)| ["device", "name", "platform", "serves"].contains(&&*k)));
    assert!(link_url("http://127.0.0.1:8787", &me).is_some());
    assert!(link_url("http://relay.example", &me).is_none());
    assert!(link_url("https://relay.example", &json!({})).is_none());
}

#[test]
fn an_answer_too_large_for_the_relay_says_so() {
    let (to, id) = (json!("p"), json!("c1"));
    let big = answer(&to, &id, Ok(json!("ก".repeat(200_000))));
    assert!(big.len() < 1000 && big.contains("too large") && big.contains("\"c1\""));
    let small = serde_json::from_str::<Value>(&answer(&to, &id, Ok(json!(1)))).unwrap();
    assert_eq!(small, json!({"t": "result", "id": "c1", "to": "p", "ok": true, "result": 1}));
}

#[test]
fn a_link_is_wanted_for_each_relay_with_a_space_and_again_when_the_relay_changes() {
    let r = rig();
    r.on();
    let first = wanted(&r.team);
    assert_eq!(first.keys().collect::<Vec<_>>(), [""]);
    let relay = "0a000000-0000-4000-8000-00000000000a";
    let store = r.team.store();
    store.test_execute("INSERT INTO relay_profiles(id,label,canonical_origin,secret_ref,state,generation,created_at) VALUES(?1,'Home','https://a.test',?1,'connected',1,0)", &[relay]);
    store.team("space-bind-save", &json!({"spaceId": "sp2", "slug": "x", "name": "X", "workspaceId": r.ws, "localWsPath": "/w", "relayId": relay, "remoteSpaceId": "far"})).unwrap();
    let second = wanted(&r.team);
    assert_eq!((second.len(), second[""].print == first[""].print, &*second[relay].label), (2, true, "Home"));
    // A new password is a new generation, so the old link ends. A paused relay has none.
    store.test_execute("UPDATE relay_profiles SET generation=2 WHERE id=?1", &[relay]);
    assert_ne!(wanted(&r.team)[relay].print, second[relay].print);
    store.test_execute("UPDATE relay_profiles SET state='disconnected' WHERE id=?1", &[relay]);
    assert!(!wanted(&r.team).contains_key(relay));
}
