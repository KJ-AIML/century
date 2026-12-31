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
    for op in ["desktop.remoteSet", "desktop.spaceSecretGet", "relay.list", "relay.add", "relay.phoneCode", "file.save", "project.remove", "session.delete", "snapshot",
        "terminal.open", "terminal.write", "workspace.create", "worktree.remove", "desktop.spaceFileSave", "", "session.reopen"] {
        assert!(r.ask(op, json!({"sessionId": r.agent, "workspaceId": r.ws, "on": true})).unwrap_err().contains("does not do that"), "{op}");
    }
    // Every action but `board` names what it is about, or it could not be checked.
    for Action(name, _, keys, ..) in ACTIONS.iter().filter(|a| a.0 != "board") {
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
    let suggest = |ws: &str, fact: &str| r.team.store().test_execute(
        "INSERT INTO memory_suggestions(id,workspace_id,task_id,message_id,session_id,agent,fact,ref,replaces,created_at) VALUES(?2,?1,?3,'m',?4,'Loki',?2,'','',1)",
        &[ws, fact, &r.task, &r.agent]);
    suggest(&r.ws, "Ask first");
    suggest(ws["id"].as_str().unwrap(), "Private fact");
    let board = r.ask("board", json!({})).unwrap();
    let text = board.to_string();
    assert!(!text.contains("Secret agent") && !text.contains("Private"), "{text}");
    assert_eq!(board["memory"], json!([{"id": "Ask first", "workspaceId": r.ws, "sessionId": r.agent, "agent": "Loki", "fact": "Ask first", "ref": "", "replaces": "", "createdAt": 1}]));
    // The one folder in it is the one the command runs in: the owner approves command and folder together.
    let mut rest = board.clone();
    let cwd = rest["prompts"][0]["spec"]["run"].as_object_mut().unwrap().remove("cwd").unwrap();
    assert!(Path::new(cwd.as_str().unwrap()).is_absolute());
    no_folders(&r, &rest);
    for tool in board["tools"].as_array().unwrap() {
        assert!(tool.as_object().unwrap().keys().all(|k| ["provider", "installed", "supportsManaged"].contains(&&**k)), "{tool}");
    }
    assert_eq!(board["spaces"][0]["spaceId"], "sp1");
    assert_eq!(board["on"], json!([{"taskId": r.task, "sessionId": r.agent}]));
    assert_eq!((&board["prompts"][0]["id"], &board["prompts"][0]["spec"]["run"]["command"]), (&json!(id), &json!("echo hi")));
}

/// No absolute path in any text of an answer, on any system.
fn no_folders(r: &Rig, v: &Value) {
    match v {
        Value::Object(o) => o.values().for_each(|v| no_folders(r, v)),
        Value::Array(a) => a.iter().for_each(|v| no_folders(r, v)),
        Value::String(s) => assert!(!Path::new(s).is_absolute() && !s.contains(&*r.dir.path().to_string_lossy()), "{s}"),
        _ => {}
    }
}

fn keys(v: &Value) -> Vec<&str> {
    v.as_object().unwrap().keys().map(|k| &**k).collect()
}

#[test]
fn every_answer_holds_the_listed_fields_and_no_folders() {
    let r = rig();
    r.on();
    let store = r.team.store();
    let git = |dir: &Path, args: &[&str]| {
        let out = std::process::Command::new("git").arg("-C").arg(dir)
            .args(["-c", "user.name=T", "-c", "user.email=t@example.test", "-c", "commit.gpgsign=false"]).args(args).output().unwrap();
        assert!(out.status.success(), "{args:?} {}", String::from_utf8_lossy(&out.stderr));
    };
    let repo = r.dir.path().join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    std::fs::write(repo.join("a.txt"), "one\n").unwrap();
    git(&repo, &["init", "-q", "-b", "main"]);
    git(&repo, &["add", "-A"]);
    git(&repo, &["commit", "-qm", "one"]);
    let tree = r.dir.path().join("sentinel-tree");
    git(&repo, &["worktree", "add", "-q", "-b", "side", tree.to_str().unwrap()]);
    std::fs::write(tree.join("b.txt"), "two\n").unwrap();
    store.test_execute("UPDATE workspaces SET path=?1 WHERE id=?2", &[repo.to_str().unwrap(), &r.ws]);
    store.test_execute("UPDATE sessions SET locator='sentinel-locator'", &[]);
    store.apply("session.worktree", json!({"sessionId": r.agent, "path": tree, "branch": "side"})).unwrap();
    // The row the window gets does hold them, so this test would notice.
    let own = store.apply("session.get", json!({"sessionId": r.agent})).unwrap().to_string();
    assert!(own.contains("sentinel-locator") && own.contains("sentinel-tree"), "{own}");

    let session = r.ask("agent.model", json!({"sessionId": r.agent, "model": "", "effort": ""})).unwrap();
    assert_eq!(session["id"], json!(r.agent));
    let status = r.ask("work.status", json!({"sessionId": r.agent})).unwrap();
    assert_eq!((&status["branch"], &status["dirtyCount"]), (&json!("side"), &json!(1)));
    let changes = r.ask("work.changes", json!({"sessionId": r.agent, "taskId": r.task, "base": "main"})).unwrap();
    assert_eq!((&changes["ok"], &changes["untracked"]["files"][0]["path"]), (&json!(true), &json!("b.txt")));
    let file = r.ask("work.file", json!({"sessionId": r.agent, "taskId": r.task, "base": "main", "section": "untracked", "path": "b.txt"})).unwrap();
    assert_eq!(file["hunks"][0]["lines"][0]["s"], "two");
    let id = r.command("echo hi");
    let answered = r.ask("prompt.answer", json!({"promptId": id, "choice": "decline", "text": "no"})).unwrap();
    assert_eq!(answered["status"], "answered");
    assert!(answered.get("ref").is_none() && answered.get("runId").is_none(), "{answered}");
    let mut answered = answered;
    answered["spec"]["run"].as_object_mut().unwrap().remove("cwd");
    let made = r.ask("agent.create", json!({"workspaceId": r.ws, "name": "New", "provider": "Pi", "worktree": true}));
    let memory = r.ask("memory.get", json!({"workspaceId": r.ws})).unwrap();
    let log = r.ask("agent.log", json!({"sessionId": r.agent})).unwrap();
    let night = r.ask("night.shift", json!({"workspaceId": r.ws, "keep": 20})).unwrap();
    assert_eq!(night, json!(true));
    for v in [&session, &status, &changes, &file, &answered, &memory, &log] {
        no_folders(&r, v);
        assert!(!v.to_string().contains("sentinel"), "{v}");
    }
    // Pi may not be on this computer: then it is the error that must be clean.
    let made = made.unwrap_or_else(|e| json!(e));
    no_folders(&r, &made);
    // Only what was shown is committed: without that, or after a new file, a change or another main branch, nothing is written.
    let head = || std::process::Command::new("git").arg("-C").arg(&tree).args(["rev-parse", "HEAD"]).output().unwrap().stdout;
    let (before, seen) = (head(), status["seen"].clone());
    let commit = |seen: &Value| r.ask("work.commit", json!({"sessionId": r.agent, "message": "two", "seen": seen}));
    let look = || r.ask("work.status", json!({"sessionId": r.agent})).unwrap()["seen"].clone();
    assert_eq!(look(), seen, "looking changes nothing");
    assert!(commit(&Value::Null).unwrap_err().contains("Read the changed files"));
    std::fs::write(tree.join("later.txt"), "x").unwrap();
    assert!(commit(&seen).unwrap_err().contains("Something changed"));
    std::fs::remove_file(tree.join("later.txt")).unwrap();
    assert_eq!(look(), seen);
    let time = std::fs::metadata(tree.join("b.txt")).unwrap().modified().unwrap();
    std::fs::write(tree.join("b.txt"), "owt\n").unwrap();
    std::fs::File::options().write(true).open(tree.join("b.txt")).unwrap().set_modified(time).unwrap();
    assert!(commit(&seen).unwrap_err().contains("Something changed"), "the same name, size and time, other text");
    let objects = || std::process::Command::new("git").arg("-C").arg(&repo).args(["count-objects"]).output().unwrap().stdout;
    let count = objects();
    look();
    assert_eq!(objects(), count, "looking writes nothing into the repository");
    git(&repo, &["checkout", "-q", "-b", "other"]);
    let there = look();
    git(&repo, &["checkout", "-q", "main"]);
    assert!(commit(&there).unwrap_err().contains("Something changed"), "another main branch");
    assert_eq!(head(), before);
    no_folders(&r, &commit(&look()).unwrap_or_else(|e| json!(e)));
    if head() == before {
        git(&tree, &["add", "-A"]); // no Git name on this computer
        git(&tree, &["commit", "-qm", "two"]);
    }
    let merge = |seen: &Value| r.ask("work.merge", json!({"sessionId": r.agent, "seen": seen}));
    let ready = look();
    assert!(merge(&Value::Null).unwrap_err().contains("Read the changed files"));
    git(&repo, &["checkout", "-q", "other"]);
    assert!(merge(&ready).unwrap_err().contains("Something changed"), "it would go into another branch");
    git(&repo, &["checkout", "-q", "main"]);
    git(&tree, &["commit", "-q", "--allow-empty", "-m", "three"]);
    assert!(merge(&ready).unwrap_err().contains("Something changed"), "a commit that was not shown");
    assert!(!repo.join("b.txt").exists());
    // The worktree is gone: every answer about it is an error or a problem, still without its folder.
    std::fs::remove_dir_all(&tree).unwrap();
    for (op, p) in [("work.status", json!({"sessionId": r.agent})), ("work.changes", json!({"sessionId": r.agent, "taskId": r.task, "base": "main"})),
        ("work.commit", json!({"sessionId": r.agent, "message": "x", "seen": "x"})), ("work.merge", json!({"sessionId": r.agent, "seen": "x"}))] {
        let v = r.ask(op, p).unwrap_or_else(|e| json!(e));
        no_folders(&r, &v);
        assert!(!v.to_string().contains("sentinel"), "{op} {v}");
    }
    r.core.shutdown();
}

#[test]
fn unlisted_fields_and_account_names_are_dropped() {
    let row = json!({"id": "s", "name": "Loki", "locator": "/x", "worktree": "/y", "path": "/z", "later": 1});
    for op in ["agent.create", "agent.start", "agent.model"] {
        assert_eq!(keys(&shown(op, &row)), ["id", "name"], "{op}");
    }
    for Action(op, .., fields) in ACTIONS {
        let v = shown(op, &json!({"path": "/z", "locator": "/x", "later": 1}));
        assert!(if fields.is_empty() { v == true } else { !v.to_string().contains("later") && !v.to_string().contains("/x") }, "{op} {v}");
    }
    assert_eq!(shown("agent.log", &json!([{"role": "a", "body": "b", "path": "/z"}])), json!([{"role": "a", "body": "b"}]));
    assert_eq!(shown("quotas", &json!({"fetchedAt": 1, "scannedDirs": ["/keys"], "accounts": [{"id": "cred:Claude:me@example.test.json",
        "label": "me@example.test", "provider": "Claude", "plan": "Max", "status": "ok", "error": "/keys/a", "groups": [{"title": "G", "description": "d",
        "rows": [{"label": "Weekly", "remainingPercent": 40, "account": "me"}]}]}]})),
        json!({"fetchedAt": 1, "accounts": [{"provider": "Claude", "plan": "Max", "status": "ok", "groups": [{"title": "G", "rows": [{"label": "Weekly", "remainingPercent": 40}]}]}]}));
}

#[test]
fn folders_are_cut_out_of_errors() {
    let r = rig();
    r.on();
    let folders = Folders::of(&r.team, "", &Value::Null);
    // The project's folder as the board has it.
    let project = r.team.store().apply("workspace.get", json!({"workspaceId": r.ws})).unwrap()["path"].as_str().unwrap().to_owned();
    let said = folders.cut(&format!("fatal: cannot open '{}'", Path::new(&project).join("x.txt").display()));
    assert!(said.starts_with("fatal: cannot open '[project]") && said.ends_with("x.txt'"), "{said}");
    let mut v = json!({"problem": "failed", "reason": project, "files": [{"path": "src/a.rs"}]});
    folders.cut_in(&mut v);
    assert_eq!(v, json!({"problem": "failed", "reason": "[project]", "files": [{"path": "src/a.rs"}]}));
}

#[test]
fn a_command_runs_only_as_it_was_shown_and_can_be_watched_and_typed_in() {
    let r = rig();
    r.on();
    let id = r.command(if cfg!(windows) { "set /p A=" } else { "read A; echo got-$A" });
    let run = r.ask("board", json!({})).unwrap()["prompts"][0]["spec"]["run"].clone();
    let (command, cwd) = (run["command"].clone(), run["cwd"].clone());
    for (command, cwd) in [(json!("echo other"), cwd.clone()), (command.clone(), json!("/elsewhere"))] {
        let error = r.ask("run.start", json!({"promptId": id, "command": command, "cwd": cwd})).unwrap_err();
        assert!(error.contains("Nothing was run"), "{error}");
    }
    assert!(r.ask("run.start", json!({"promptId": id, "command": command})).is_err());
    assert!(r.ask("agent.look", json!({"promptId": id})).is_err());
    r.ask("run.start", json!({"promptId": id, "command": command, "cwd": cwd})).unwrap();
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
    assert_eq!(orders[0]["name"], "Try it");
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
fn the_board_shows_the_exact_folder_a_command_runs_in() {
    let r = rig();
    r.on();
    let odd = r.dir.path().join("Demo  App");
    std::fs::create_dir(&odd).unwrap();
    // As the board keeps the project's folder.
    let real = r.team.store().apply("workspace.get", json!({"workspaceId": r.ws})).unwrap()["path"].as_str().unwrap().to_owned();
    let real = Path::new(&real).join("Demo  App");
    for ask in [json!({"command": "echo hi", "cwd": real}), json!({"heli": {"actions": ["git.push"], "folders": [real]}, "cwd": real})] {
        let mut spec = json!({"title": "Try it", "why": "Only you can."});
        spec.as_object_mut().unwrap().extend(ask.as_object().unwrap().clone());
        r.team.store().apply("prompt.open", json!({"sessionId": r.agent, "source": "run", "spec": spec})).unwrap();
    }
    let stored = r.team.store().apply("prompt.pending", json!({})).unwrap();
    let board = r.ask("board", json!({})).unwrap();
    assert_eq!(board["prompts"].as_array().unwrap().len(), 2);
    for own in stored.as_array().unwrap() {
        let seen = board["prompts"].as_array().unwrap().iter().find(|p| p["id"] == own["id"]).unwrap();
        assert_eq!(own["spec"]["run"], seen["spec"]["run"]);
        if !cfg!(windows) {
            assert_eq!(Path::new(seen["spec"]["run"]["cwd"].as_str().unwrap()), real);
        }
    }
    let folders: Vec<&str> = board["prompts"].as_array().unwrap().iter().filter_map(|p| p["spec"]["run"]["heli"]["folders"][0].as_str()).collect();
    assert!(folders.len() == 1 && folders[0].ends_with("Demo  App"), "{folders:?}");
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

#[test]
fn costs_are_summed_per_agent_and_day_for_the_projects_of_this_relay_only() {
    let r = rig();
    r.on();
    let scope = r.team.store().apply("remote.scope", json!({"relay": ""})).unwrap();
    let row = |ws: &str, at: i64, usd: Value| json!({"workspaceId": ws, "sessionId": r.agent, "provider": "Pi", "at": at, "input": 10, "output": 5, "costUsd": usd, "model": "m", "cwd": "/secret"});
    let day = 86_400_000;
    // 20:00 UTC is the next day in Thailand.
    let local = json!({"cardUsage": [row(&r.ws, day * 100 + 1, json!(0.5)), row(&r.ws, day * 100 + 20 * 3_600_000, json!(1.0)), row(&r.ws, day * 101 + 1, Value::Null), row("other", day * 100, json!(9.0))]});
    let out = r.core.remote_costs(&scope, 420, &local).unwrap();
    assert_eq!(out, json!([
        {"workspaceId": r.ws, "sessionId": r.agent, "name": "Loki", "provider": "Pi", "day": 100, "tokens": 15, "usd": 0.5, "unpriced": 0},
        {"workspaceId": r.ws, "sessionId": r.agent, "name": "Loki", "provider": "Pi", "day": 101, "tokens": 30, "usd": 1.0, "unpriced": 1}]));
    // The agent's own reports count on their day; the day before keeps what its CLI wrote down.
    let today = crate::store::now_ms().div_euclid(day);
    let local = json!({"cardUsage": [row(&r.ws, day * (today - 1) + 1, json!(0.5)), row(&r.ws, day * today + 1, json!(1.0))]});
    r.team.store().test_execute(&format!("INSERT INTO provider_turn_usage(session_id,run_id,turn_id,ordinal,model,at,input,cached,output,reasoning) SELECT id,run_id,'t',1,'m',{},7,0,1,0 FROM sessions WHERE id=?1", day * today + 2), &[&r.agent]);
    let out = r.core.remote_costs(&scope, 0, &local).unwrap();
    let days: Vec<_> = out.as_array().unwrap().iter().map(|d| (d["day"].as_i64().unwrap(), d["tokens"].as_i64().unwrap())).collect();
    assert_eq!(days, [(today - 1, 15), (today, 8)]);
}
