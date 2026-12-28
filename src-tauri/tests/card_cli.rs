use century_app::store::Store;
use serde_json::{json, Value};
use std::process::Command;

#[test]
fn two_board_terminals_share_steps_and_keep_their_card_identity() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("isolated-board.sqlite3");
    let store = Store::open(&db).unwrap();
    let outside = store
        .apply(
            "task.create",
            json!({"workspaceId":"sample","title":"Another card"}),
        )
        .unwrap();
    let run = |session: &str, args: &[&str]| -> Result<Value, String> {
        let actor = store.apply("session.get", json!({"sessionId":session}))?;
        let output = Command::new(env!("CARGO_BIN_EXE_century-board"))
            .args(args)
            .env("CENTURY_BOARD_DB", &db)
            .env("CENTURY_SESSION_ID", session)
            .env("CENTURY_RUN_ID", actor["runId"].as_str().unwrap())
            .output()
            .unwrap();
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).into_owned());
        }
        serde_json::from_slice(&output.stdout).map_err(|err| err.to_string())
    };
    let task = "sample-retry";
    let author = "sample-tests";
    let peer = "sample-review";
    let parent = run(
        author,
        &["step-add", task, "--title", "Document shared work"],
    )
    .unwrap();
    let id = parent["id"].as_str().unwrap();
    let child = run(
        peer,
        &[
            "step-add",
            task,
            "--parent",
            id,
            "--title",
            "Publish the example",
        ],
    )
    .unwrap();
    let child_id = child["id"].as_str().unwrap();
    assert_eq!(child["parentId"], id);
    run(peer, &["step-done", task, child_id]).unwrap();
    let steps = run(author, &["steps", task]).unwrap();
    let steps = steps.as_array().unwrap();
    assert!(steps.iter().any(|s| s["id"] == id && s["done"] == true));
    assert!(steps
        .iter()
        .any(|s| s["id"] == child_id && s["done"] == true));
    assert_eq!(
        run(author, &["step-done", task, child_id, "--open"]).unwrap()["done"],
        false
    );
    assert!(run(peer, &["files", task]).unwrap().is_array());
    assert!(run(peer, &["steps", task, "--session", author]).is_err());
    assert!(run(peer, &["files", outside["id"].as_str().unwrap()]).is_err());
}

#[test]
fn agents_add_and_move_cards_at_the_end_of_a_column_by_default() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("order-board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store
        .apply("workspace.create", json!({"name":"Agents","path":temp.path()}))
        .unwrap();
    let ws = ws["id"].as_str().unwrap();
    let run = |args: &[&str]| -> Result<Value, String> {
        let output = Command::new(env!("CARGO_BIN_EXE_century-board"))
            .args(args)
            .env("CENTURY_BOARD_DB", &db)
            .output()
            .unwrap();
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).into_owned());
        }
        serde_json::from_slice(&output.stdout).map_err(|err| err.to_string())
    };
    let column = |stage: &str| -> Vec<String> {
        let mut rows: Vec<Value> = run(&["tasks", ws]).unwrap().as_array().unwrap().iter()
            .filter(|t| t["stage"] == stage).cloned().collect();
        rows.sort_by(|a, b| b["rank"].as_f64().unwrap().total_cmp(&a["rank"].as_f64().unwrap()));
        rows.iter().map(|t| t["title"].as_str().unwrap().to_owned()).collect()
    };
    let first = run(&["card-add", ws, "--title", "First"]).unwrap();
    run(&["card-add", ws, "--title", "Second", "--goal", "Write it"]).unwrap();
    let third = run(&["card-add", ws, "--title", "Third"]).unwrap();
    assert_eq!(column("open"), ["First", "Second", "Third"]);
    run(&["card-add", ws, "--title", "Urgent", "--top"]).unwrap();
    assert_eq!(column("open"), ["Urgent", "First", "Second", "Third"]);
    let id = |card: &Value| card["id"].as_str().unwrap().to_owned();
    run(&["move", &id(&third), "open", "--before", &id(&first)]).unwrap();
    assert_eq!(column("open"), ["Urgent", "Third", "First", "Second"]);
    run(&["move", &id(&first), "review"]).unwrap();
    run(&["move", &id(&third), "review"]).unwrap();
    assert_eq!(column("review"), ["First", "Third"]);
    run(&["move", &id(&third), "review", "--top"]).unwrap();
    assert_eq!(column("review"), ["Third", "First"]);
    assert!(run(&["move", &id(&third), "shipped"]).is_err());
    assert!(run(&["card-add", ws]).is_err());
}

/// `cards-propose` through the real command: a proposal, never a card; and no command accepts one.
#[test]
fn an_agent_suggests_cards_and_has_no_way_to_add_them() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("isolated-board.sqlite3");
    let store = Store::open(&db).unwrap();
    let run = |args: &[&str]| {
        let out = Command::new(env!("CARGO_BIN_EXE_century-board"))
            .args(args)
            .env("CENTURY_BOARD_DB", &db)
            .env("CENTURY_SESSION_ID", "sample-tests")
            .env_remove("CENTURY_RUN_ID")
            .output()
            .unwrap();
        (out.status.success(), String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned())
    };
    let before = store.apply("snapshot", json!({})).unwrap()["tasks"].as_array().unwrap().len();
    let (ok, out, err) = run(&["cards-propose", "sample-retry", "--json", r#"[{"title":"Write the notes"},{"title":"Pick a date","goal":"A Friday"}]"#]);
    assert!(ok, "{err}");
    let row: Value = serde_json::from_str(&out).unwrap();
    assert_eq!((row["status"].as_str(), row["cards"].as_u64()), (Some("pending"), Some(2)));
    let (id, message) = (row["id"].as_str().unwrap(), row["messageId"].as_str().unwrap());
    for args in [
        vec!["cards-add", "sample-retry", message],
        vec!["cards.add", "sample-retry", message],
        vec!["cards-accept", id],
        vec!["cards-propose", "sample-retry", "--accept", id],
    ] {
        assert!(!run(&args).0, "{args:?}");
    }
    let snap = store.apply("snapshot", json!({})).unwrap();
    assert_eq!(snap["tasks"].as_array().unwrap().len(), before);
    assert_eq!(snap["prompts"][0]["status"], "pending");
    let (_, help, _) = run(&["--help"]);
    assert!(help.contains("cards-propose TASK_ID --json JSON | --stdin") && help.contains("create one card directly") && help.contains("more than three"));
}

/// What the Colab bridge runs (colab.rs): however its options are written, a command from another
/// machine acts as its own agent, in its own project, and opens no file of this device.
#[test]
fn a_command_from_another_machine_can_not_reach_past_its_own_agent() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("isolated-board.sqlite3");
    let store = Store::open(&db).unwrap();
    let make = |name: &str| {
        let folder = temp.path().join(name);
        std::fs::create_dir(&folder).unwrap();
        let ws = store.apply("workspace.create", json!({"name": name, "path": folder})).unwrap()["id"].as_str().unwrap().to_owned();
        let who = store.apply("session.create", json!({"workspaceId": ws, "name": name, "provider": "Claude", "mode": "linked", "locator": name})).unwrap()["id"].as_str().unwrap().to_owned();
        let card = store.apply("task.create", json!({"workspaceId": ws, "title": name, "goal": "g"})).unwrap()["id"].as_str().unwrap().to_owned();
        store.apply("task.participate", json!({"taskId": card, "sessionId": who, "joined": true})).unwrap();
        (who, card)
    };
    let ((me, card), (other, elsewhere)) = (make("Me"), make("Other"));
    let (sent, private) = (temp.path().join("sent"), temp.path().join("private.txt"));
    std::fs::create_dir(&sent).unwrap();
    std::fs::write(sent.join("note.txt"), "from colab").unwrap();
    std::fs::write(&private, "PRIVATE").unwrap();
    let private = private.to_str().unwrap();
    let run = |args: &[&str]| {
        let out = Command::new(env!("CARGO_BIN_EXE_century-board")).args(args).env("CENTURY_BOARD_DB", &db).env("CENTURY_DB", &db)
            .env("CENTURY_SESSION_ID", &me).env("CENTURY_RUN_ID", "").env("CENTURY_BOARD_GUEST", &sent).output().unwrap();
        (out.status.success(), String::from_utf8_lossy(&out.stdout).into_owned() + &String::from_utf8_lossy(&out.stderr))
    };
    for args in [
        vec!["inbox"], vec!["inbox", "--after", "0", &me], vec!["thread", &card], vec!["post", &card, "--body", "hello"],
        vec!["post", &card, "--body", "a file", "--file", sent.join("note.txt").to_str().unwrap()],
    ] {
        let (ok, text) = run(&args);
        assert!(ok, "{args:?}: {text}");
    }
    for args in [
        vec!["inbox", "--after", "0", &other], vec!["inbox", "--full", &other], vec!["wait", "--after", "0", "--timeout", "0", &other],
        vec!["profile", &other], vec!["joined", &other], vec!["thread", &elsewhere], vec!["context", &elsewhere], vec!["members", &elsewhere],
        vec!["post", &card, "--to", "--body", "--session", &other, "--body", "x"], vec!["ask", &card, "--for", "you", "--body", "x", "--session", &other],
        vec!["steps", &card, "--session", &other], vec!["step-add", &card, "--parent", "x", "--title", "t", "--session", &other],
        vec!["memory", "--session", &other], vec!["setup", "show", "--space", "x", "--session", &other], vec!["issues", "--session", &other],
        vec!["search", "g", "--session", &other], vec!["card-add", "sample", "--title", "x"],
        vec!["post", &card, "--body", "x", "--file", private], vec!["post", &card, "--to", "--file", "--body", "x", "--image", private],
    ] {
        let (ok, text) = run(&args);
        assert!(!ok && !text.contains("PRIVATE"), "{args:?}: {text}");
    }
    let (ok, text) = run(&["share", "--session", &me, private]);
    assert!(!ok && !text.contains("PRIVATE"), "{text}");
}

#[test]
fn a_new_card_stays_on_this_computer_only_when_no_space_has_the_project_or_with_local() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("isolated-board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store.apply("workspace.create", json!({"name":"Crew","path":temp.path()})).unwrap()["id"].as_str().unwrap().to_owned();
    let agent = store.apply("session.create", json!({"workspaceId":ws,"provider":"Claude","mode":"linked","name":"Ada","locator":"test"})).unwrap()["id"]
        .as_str().unwrap().to_owned();
    let run = |args: &[&str]| {
        let out = Command::new(env!("CARGO_BIN_EXE_century-board")).args(args)
            .env("CENTURY_BOARD_DB", &db).env("CENTURY_SESSION_ID", &agent).env_remove("CENTURY_RUN_ID").output().unwrap();
        if out.status.success() { Ok(serde_json::from_slice::<Value>(&out.stdout).unwrap()) } else { Err(String::from_utf8_lossy(&out.stderr).into_owned()) }
    };
    let count = || store.apply("snapshot", json!({})).unwrap()["tasks"].as_array().unwrap().iter().filter(|t| t["workspaceId"] == ws.as_str()).count();
    let card = run(&["card-add", &ws, "--title", "No Space yet"]).unwrap();
    assert_eq!(run(&["move", card["id"].as_str().unwrap(), "review"]).unwrap()["stage"], "review");
    assert!(run(&["move", "cp-on-the-space", "review"]).unwrap_err().contains("card-move"));

    // No relay is set up here, so the Space's board cannot be reached: nothing lands locally by surprise.
    store.team("space-bind-save", &json!({"spaceId":"sp1","slug":"crew","name":"Crew","workspaceId":ws,"localWsPath":temp.path()})).unwrap();
    let refused = run(&["card-add", &ws, "--title", "For everyone"]).unwrap_err();
    assert!(refused.contains("#task-board") && refused.contains("--local"), "{refused}");
    assert_eq!(count(), 1);
    assert_eq!(run(&["card-add", &ws, "--title", "Only here", "--local"]).unwrap()["title"], "Only here");
    assert_eq!(count(), 2);
}
