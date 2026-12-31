//! Request lifecycle: open (card in the agent's conversation), answer once from any surface,
//! outcomes, Claude hook heartbeat, remote answers, Codex approvals and what other devices see.
use super::*;
use crate::store::Store;
use tempfile::TempDir;

fn setup() -> (TempDir, Store, Value, Value) {
    let dir = TempDir::new().unwrap();
    let store = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    let ws = store.apply("workspace.create", json!({"name": "Prompts", "path": dir.path()})).unwrap();
    let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Release"})).unwrap();
    let loki = store
        .apply("session.create", json!({"workspaceId": ws["id"], "name": "Loki", "provider": "Claude",
            "mode": "linked", "locator": "Claude · in Century · /x", "taskId": task["id"]}))
        .unwrap();
    (dir, store, task, loki)
}

fn bash_spec() -> Value {
    crate::prompts::from_claude_hook(&json!({"hook_event_name": "PermissionRequest", "tool_name": "Bash",
        "tool_input": {"command": "git push origin main"},
        "permission_suggestions": [{"type": "addRules", "rules": [{"toolName": "Bash", "ruleContent": "git push:*"}], "behavior": "allow", "destination": "localSettings"}]}))
    .unwrap()
}

fn open(store: &Store, loki: &Value, source: &str, reference: &str) -> Value {
    store
        .apply("prompt.open", json!({"sessionId": loki["id"], "runId": loki["runId"], "source": source, "ref": reference, "spec": bash_spec()}))
        .unwrap()
}

fn thread(store: &Store, task: &Value) -> Vec<Value> {
    store.apply("task.thread", json!({"taskId": task["id"]})).unwrap().as_array().unwrap().clone()
}

#[test]
fn a_request_posts_its_card_where_the_owner_talked_to_the_agent() {
    let (_dir, store, task, loki) = setup();
    // The owner talked to Loki on another card: the request goes there.
    let other = store.apply("task.create", json!({"workspaceId": task["workspaceId"], "title": "Chat"})).unwrap();
    store.apply("task.participate", json!({"taskId": other["id"], "sessionId": loki["id"], "joined": true})).unwrap();
    store.apply("message.post", json!({"taskId": other["id"], "author": "You", "recipientId": loki["id"], "kind": "question", "body": "deploy it"})).unwrap();
    let p = open(&store, &loki, "claude", "");
    assert_eq!(p["taskId"], other["id"]);
    assert_eq!(p["status"], "pending");
    assert_eq!(p["spec"]["options"][1]["scope"], "Bash(git push:*)");
    let posts = thread(&store, &other);
    let card = posts.last().unwrap();
    assert_eq!(card["id"], p["messageId"]);
    assert_eq!(card["sessionId"], loki["id"]);
    assert!(card["body"].as_str().unwrap().starts_with("Loki needs your answer: Allow Bash command?"));
    // The card wakes no agent: no board delivery for it.
    let deliveries: i64 = store.db.lock().unwrap()
        .query_row("SELECT count(*) FROM board_deliveries WHERE message_id=?1", [card["id"].as_str().unwrap()], |r| r.get(0)).unwrap();
    assert_eq!(deliveries, 0);
    let snap = store.apply("snapshot", json!({})).unwrap();
    assert_eq!(snap["prompts"][0]["id"], p["id"]);
    assert_eq!(snap["prompts"][0]["agent"], "Loki");
}

#[test]
fn quoted_approval_is_still_pending_and_paged_preview_is_scoped() {
    let (_dir, store, task, loki) = setup();
    let approval = open(&store, &loki, "claude", "");
    let comment = store.apply("message.post", json!({"taskId":task["id"],"quoteOf":approval["messageId"],
        "anchor":{"kind":"code","version":1,"path":"src/main.rs","contentHash":"b".repeat(64),"startLine":3,"endLine":4},
        "body":"Yes, that is the command I meant."})).unwrap();
    assert_eq!(store.apply("prompt.poll", json!({"id":approval["id"]})).unwrap()["status"], "pending");
    let page = store.apply("task.thread", json!({"taskId":task["id"],"limit":1})).unwrap();
    assert_eq!(page[0]["id"], comment["id"]);
    assert_eq!(page[0]["quotePreview"]["id"], approval["messageId"]);
    assert!(!page[0]["quotePreview"]["body"].as_str().unwrap().contains("century-request:"));
    assert_eq!(store.apply("snapshot",json!({})).unwrap()["prompts"][0]["id"],approval["id"]);
}

#[test]
fn the_first_answer_wins_and_the_outcome_is_posted() {
    let (_dir, store, task, loki) = setup();
    let p = open(&store, &loki, "claude", "");
    let id = p["id"].as_str().unwrap();
    assert!(store.apply("prompt.answer", json!({"id": id, "choice": "maybe"})).is_err());
    let done = store.apply("prompt.answer", json!({"id": id, "choice": "deny", "text": "not on main", "device": "Mac"})).unwrap();
    assert_eq!(done["status"], "answered");
    assert_eq!(done["answerLabel"], "Deny: not on main");
    assert_eq!(done["answeredBy"], "You");
    assert_eq!(done["answeredDevice"], "Mac");
    let again = store.apply("prompt.answer", json!({"id": id, "choice": "allow"})).unwrap_err();
    assert!(again.starts_with("Already answered: Deny: not on main · by You on Mac"), "{again}");
    let status = thread(&store, &task).last().unwrap().clone();
    assert!(status["body"].as_str().unwrap().starts_with("Answered: Deny: not on main · by You on Mac"));
    // The hook reads the answer once and it counts as delivered.
    let polled = store.apply("prompt.poll", json!({"id": id})).unwrap();
    assert_eq!(polled["status"], "answered");
    assert_eq!(polled["answer"]["choice"], "deny");
    assert_eq!(store.apply("prompt.deliveries", json!({})).unwrap(), json!([]));
}

#[test]
fn a_hook_that_stops_polling_was_answered_in_the_terminal() {
    let (_dir, store, task, loki) = setup();
    let p = open(&store, &loki, "claude", "");
    let id = p["id"].as_str().unwrap();
    assert_eq!(store.apply("prompt.stale", json!({})).unwrap(), json!([]));
    store.db.lock().unwrap().execute("UPDATE agent_prompts SET seen_at=0 WHERE id=?1", [id]).unwrap();
    assert_eq!(store.apply("prompt.stale", json!({})).unwrap(), json!([id]));
    let closed = store.apply("prompt.answer", json!({"id": id, "choice": "allow"})).unwrap_err();
    assert!(closed.contains("answered in the terminal"), "{closed}");
    assert!(thread(&store, &task).last().unwrap()["body"].as_str().unwrap().starts_with("Answered in the terminal"));
    // Timeouts and stops close the same way, once.
    let q = open(&store, &loki, "claude", "");
    store.apply("prompt.close", json!({"id": q["id"], "status": "timeout"})).unwrap();
    store.apply("prompt.close", json!({"id": q["id"], "status": "terminal"})).unwrap();
    assert_eq!(store.apply("prompt.poll", json!({"id": q["id"]})).unwrap()["status"], "timeout");
    assert!(store.apply("prompt.close", json!({"id": q["id"], "status": "bogus"})).is_err());
}

#[test]
fn a_pty_menu_opens_once_per_screen_and_answers_wait_for_delivery() {
    let (_dir, store, _task, loki) = setup();
    let spec = json!({"kind": "choice", "title": "Where should this build go?", "detail": "",
        "options": [{"id": "0", "label": "staging"}, {"id": "1", "label": "production"}], "text": false});
    let open = |reference: &str| store.apply("prompt.open", json!({"sessionId": loki["id"], "runId": loki["runId"], "source": "pty", "ref": reference, "spec": spec})).unwrap();
    let a = open("fp-1");
    assert_eq!(open("fp-1")["id"], a["id"]);
    store.apply("prompt.answer", json!({"id": a["id"], "choice": "1"})).unwrap();
    let pending = store.apply("prompt.deliveries", json!({})).unwrap();
    assert_eq!(pending[0]["id"], a["id"]);
    assert_eq!(pending[0]["answer"]["choice"], "1");
    store.apply("prompt.delivered", json!({"id": a["id"]})).unwrap();
    assert_eq!(store.apply("prompt.deliveries", json!({})).unwrap(), json!([]));
    // The same screen again later is a new request.
    assert_ne!(open("fp-1")["id"], a["id"]);
    // A stopped run closes its open requests.
    store.apply("session.status", json!({"sessionId": loki["id"], "runId": loki["runId"], "status": "stopped"})).unwrap();
    assert_eq!(store.apply("prompt.pending", json!({})).unwrap(), json!([]));
    // A request from an earlier run is refused.
    assert!(store.apply("prompt.open", json!({"sessionId": loki["id"], "runId": "old", "source": "pty", "spec": spec})).is_err());
}

#[test]
fn a_person_on_another_device_answers_and_agents_cannot() {
    let (_dir, store, task, loki) = setup();
    let p = open(&store, &loki, "pty", "fp");
    let id = p["id"].as_str().unwrap();
    let db = store.db.lock().unwrap();
    let body = crate::prompts::answer_body(id, "Allow once", &json!({"choice": "allow"}), "SAM");
    // An agent's post with an answer line is ignored.
    let by_agent = save_message_with_id(&db, &json!({"taskId": task["id"], "sessionId": loki["id"], "kind": "note", "body": body}), "forged").unwrap();
    on_imported(&db, &by_agent).unwrap();
    assert_eq!(row(&db, id).unwrap()["status"], "pending");
    // A person's answer from SAM (the relay names human authors "You · DEVICE").
    let human = save_message_with_id(&db, &json!({"taskId": task["id"], "kind": "note", "body": body, "author": "You"}), "remote-answer").unwrap();
    db.execute("UPDATE messages SET author='You · SAM' WHERE id='remote-answer'", []).unwrap();
    let human = by_id(&db, super::super::MESSAGES, human["id"].as_str().unwrap()).unwrap();
    on_imported(&db, &human).unwrap();
    let r = row(&db, id).unwrap();
    assert_eq!((r["status"].as_str(), r["answeredBy"].as_str(), r["answeredDevice"].as_str()), (Some("answered"), Some("You"), Some("SAM")));
    assert_eq!(r["delivered"], 0);
    // A second answer from anywhere changes nothing.
    let late = crate::prompts::answer_body(id, "Deny", &json!({"choice": "deny"}), "Mac");
    let late = save_message_with_id(&db, &json!({"taskId": task["id"], "kind": "note", "body": late, "author": "You"}), "late").unwrap();
    on_imported(&db, &late).unwrap();
    assert_eq!(row(&db, id).unwrap()["answerLabel"], "Allow once");
}

#[test]
fn another_devices_request_is_listed_until_its_outcome_and_answers_by_post() {
    let (_dir, store, task, _loki) = setup();
    // A mirrored agent from SAM posts a request card in this channel.
    store.test_execute(
        "INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at) VALUES('sam-agent',?1,'Pi','Pi','linked','connected','r','SAM',0)",
        &[task["workspaceId"].as_str().unwrap()],
    );
    store.test_execute("INSERT INTO team_proxies(id,host_task,device,platform) VALUES('sam-agent','host','SAM','win32')", &[]);
    store.test_execute("INSERT INTO task_participants(task_id,session_id) VALUES(?1,'sam-agent')", &[task["id"].as_str().unwrap()]);
    let spec = json!({"kind": "choice", "title": "Deploy where?", "options": [{"id": "0", "label": "staging"}, {"id": "1", "label": "prod"}], "text": false});
    let body = crate::prompts::request_body("Pi", "remote-p", &crate::prompts::checked_spec(&spec).unwrap());
    let card = {
        let db = store.db.lock().unwrap();
        save_message_with_id(&db, &json!({"taskId": task["id"], "sessionId": "sam-agent", "kind": "note", "body": body}), "card-1").unwrap()
    };
    let snap = store.apply("snapshot", json!({})).unwrap();
    let remote: Vec<&Value> = snap["prompts"].as_array().unwrap().iter().filter(|p| p["remote"] == true).collect();
    assert_eq!(remote.len(), 1);
    assert_eq!(remote[0]["id"], "remote-p");
    assert_eq!(remote[0]["messageId"], card["id"]);
    assert_eq!(remote[0]["spec"]["options"][1]["label"], "prod");
    // Answering here posts an answer line (no agent is woken by it).
    let sent = store.apply("prompt.relay", json!({"taskId": task["id"], "messageId": card["id"], "choice": "1"})).unwrap();
    assert_eq!(sent["status"], "sent");
    assert_eq!(sent["answerLabel"], "prod");
    let posted = thread(&store, &task).last().unwrap().clone();
    assert!(posted["sessionId"].is_null());
    let (tag, value) = crate::prompts::marker(posted["body"].as_str().unwrap()).unwrap();
    assert_eq!((tag, value["id"].as_str(), value["choice"].as_str()), (Tag::Answer, Some("remote-p"), Some("1")));
    assert!(store.apply("prompt.relay", json!({"taskId": task["id"], "messageId": card["id"], "choice": "9"})).is_err());
    assert!(store.apply("prompt.relay", json!({"taskId": task["id"], "messageId": posted["id"], "choice": "1"})).is_err());
    // KJ's real use: the answer post itself clears "Needs you · answer", before SAM's outcome syncs.
    let snap = store.apply("snapshot", json!({})).unwrap();
    assert!(!snap["prompts"].as_array().unwrap().iter().any(|p| p["remote"] == true));
    // SAM's outcome post closes it here.
    let status = crate::prompts::status_body("remote-p", "answered", "prod", "You", "Mac", 1);
    {
        let db = store.db.lock().unwrap();
        save_message_with_id(&db, &json!({"taskId": task["id"], "sessionId": "sam-agent", "kind": "note", "body": status}), "status-1").unwrap();
    }
    let snap = store.apply("snapshot", json!({})).unwrap();
    assert!(!snap["prompts"].as_array().unwrap().iter().any(|p| p["remote"] == true));
}

#[test]
fn a_codex_approval_gets_the_same_card_and_closes_with_its_request() {
    let (_dir, store, task, _loki) = setup();
    let codex = store
        .apply("session.create", json!({"workspaceId": task["workspaceId"], "name": "Dev", "provider": "Codex", "mode": "managed", "taskId": task["id"]}))
        .unwrap();
    store.apply("session.status", json!({"sessionId": codex["id"], "runId": codex["runId"], "status": "working"})).unwrap();
    let request = store
        .apply("request.open", json!({"sessionId": codex["id"], "runId": codex["runId"], "providerKey": "k1",
            "label": "Run command?", "detail": "npm publish --token=abcdef123456", "taskId": task["id"]}))
        .unwrap();
    let pending = store.apply("prompt.pending", json!({"sessionId": codex["id"]})).unwrap();
    let card = &pending[0];
    assert_eq!(card["source"], "codex");
    assert_eq!(card["ref"], request["id"]);
    assert_eq!(card["spec"]["options"][0]["label"], "Approve");
    assert!(!card["spec"]["detail"].as_str().unwrap().contains("abcdef123456"));
    // The provider resolved it (answered through Century's approval path): the card closes.
    store.apply("request.resolve", json!({"sessionId": codex["id"], "runId": codex["runId"], "providerKey": "k1"})).unwrap();
    assert_eq!(store.apply("prompt.pending", json!({})).unwrap(), json!([]));
    let snap = store.apply("snapshot", json!({})).unwrap();
    let card = snap["prompts"].as_array().unwrap().iter().find(|p| p["ref"] == request["id"]).unwrap().clone();
    assert_eq!(card["status"], "expired");
}

fn kj_ask() -> Value {
    json!({"questions": [
        {"question": "Which language?", "header": "Language", "options": ["English", "Thai", "Both"], "recommended": 3},
        {"question": "Where should I save it?", "header": "Where to save", "options": ["docs/guide.md", "Desktop"], "recommended": 1}
    ]})
}

fn ask(store: &Store, loki: &Value, extra: Value) -> std::result::Result<Value, String> {
    let mut p = json!({"sessionId": loki["id"], "source": "ask", "spec": kj_ask()});
    for (k, v) in extra.as_object().unwrap() {
        p[k] = v.clone();
    }
    store.apply("prompt.open", p)
}

#[test]
fn an_agents_ask_posts_its_card_under_the_owners_message() {
    let (_dir, store, task, loki) = setup();
    let trigger = store.apply("message.post", json!({"taskId": task["id"], "author": "You", "recipientId": loki["id"], "kind": "question",
        "body": "before reply give me an option to choose"})).unwrap();
    // No run id from a plain shell: the session's current run is used.
    let p = ask(&store, &loki, json!({})).unwrap();
    assert_eq!((p["source"].as_str(), p["status"].as_str(), p["taskId"].as_str()), (Some("ask"), Some("pending"), task["id"].as_str()));
    assert_eq!(p["runId"], loki["runId"]);
    assert_eq!(p["spec"]["ask"], true);
    assert_eq!(p["spec"]["re"], trigger["id"]);
    let card = thread(&store, &task).last().unwrap().clone();
    assert_eq!(card["id"], p["messageId"]);
    let (tag, tagged) = crate::prompts::marker(card["body"].as_str().unwrap()).unwrap();
    assert_eq!((tag, tagged["re"].clone()), (Tag::Request, trigger["id"].clone()));
    assert_eq!(tagged["questions"][0]["recommended"], "Both");
    // Bad input, a stale run, a card from elsewhere and a message from another card are refused.
    let bad = store.apply("prompt.open", json!({"sessionId": loki["id"], "source": "ask", "spec": {"questions": [{"question": "Q?", "header": "H", "options": ["a"]}]}})).unwrap_err();
    assert!(bad.contains("2 to 6 options"), "{bad}");
    assert!(ask(&store, &loki, json!({"runId": "old"})).unwrap_err().contains("earlier run"));
    assert!(ask(&store, &loki, json!({"taskId": "nope"})).is_err());
    let other = store.apply("task.create", json!({"workspaceId": task["workspaceId"], "title": "Other"})).unwrap();
    let elsewhere = store.apply("message.post", json!({"taskId": other["id"], "author": "You", "kind": "note", "body": "x"})).unwrap();
    assert!(ask(&store, &loki, json!({"replyTo": elsewhere["id"]})).unwrap_err().contains("another conversation"));
    // The card wakes no agent.
    let deliveries: i64 = store.db.lock().unwrap()
        .query_row("SELECT count(*) FROM board_deliveries WHERE message_id=?1", [card["id"].as_str().unwrap()], |r| r.get(0)).unwrap();
    assert_eq!(deliveries, 0);
}

#[test]
fn an_ask_nobody_waits_for_is_answered_in_the_agents_inbox() {
    let (_dir, store, task, loki) = setup();
    let p = ask(&store, &loki, json!({})).unwrap();
    let id = p["id"].as_str().unwrap();
    assert!(store.apply("prompt.answer", json!({"id": id, "selected": {"Which language?": ["Thai", "Both"], "Where should I save it?": ["Desktop"]}})).is_err(),
        "one answer on a single choice");
    let done = store.apply("prompt.answer", json!({"id": id, "device": "Mac",
        "selected": {"Which language?": ["Both"], "Where should I save it?": []}, "other": {"Where should I save it?": "~/Notes"}})).unwrap();
    assert_eq!(done["answerLabel"], "Language: Both · Where to save: ~/Notes");
    assert_eq!(done["delivered"], 1);
    let posts = thread(&store, &task);
    assert!(posts.iter().any(|m| m["body"].as_str().unwrap().starts_with("Answered: Language: Both · Where to save: ~/Notes · by You on Mac")));
    let inbox = store.apply("session.inbox", json!({"sessionId": loki["id"]})).unwrap();
    let rows = inbox.as_array().unwrap();
    assert_eq!(rows.len(), 1, "{inbox}");
    let reply = &rows[0];
    assert_eq!((reply["author"].as_str(), reply["recipientId"].as_str()), (Some("You"), loki["id"].as_str()));
    let body = reply["body"].as_str().unwrap();
    assert!(body.starts_with("Answer to your question:\n- Language: Both\n- Where to save: ~/Notes\n```century-answers\n"), "{body}");
    let block: Value = serde_json::from_str(body.split("```century-answers\n").nth(1).unwrap().trim_end_matches("\n```")).unwrap();
    assert_eq!(block["id"], id);
    assert_eq!(block["answers"][1], json!({"header": "Where to save", "question": "Where should I save it?", "answer": "~/Notes", "selected": [], "other": "~/Notes"}));
    // The first answer won.
    assert!(store.apply("prompt.answer", json!({"id": id, "answers": {"Which language?": "Thai", "Where should I save it?": "Desktop"}})).unwrap_err().starts_with("Already answered"));
}

#[test]
fn a_waiting_ask_gets_its_answer_from_poll_and_unwait_hands_it_to_the_inbox() {
    let (_dir, store, _task, loki) = setup();
    let p = ask(&store, &loki, json!({"wait": true})).unwrap();
    let id = p["id"].as_str().unwrap();
    assert_eq!(store.apply("prompt.poll", json!({"id": id})).unwrap()["status"], "pending");
    store.apply("prompt.answer", json!({"id": id, "device": "Mac", "answers": {"Which language?": "Both", "Where should I save it?": "docs/guide.md"}})).unwrap();
    // The command is waiting: nothing in the inbox, the poll carries the answer.
    assert_eq!(store.apply("session.inbox", json!({"sessionId": loki["id"]})).unwrap(), json!([]));
    let polled = store.apply("prompt.poll", json!({"id": id})).unwrap();
    assert_eq!(polled["status"], "answered");
    assert_eq!(polled["result"]["answers"][0]["selected"], json!(["Both"]));
    assert_eq!((polled["result"]["by"].as_str(), polled["result"]["device"].as_str()), (Some("You"), Some("Mac")));
    // A wait that timed out: the answer goes to the inbox instead.
    let q = ask(&store, &loki, json!({"wait": true})).unwrap();
    let q_id = q["id"].as_str().unwrap();
    assert_eq!(store.apply("prompt.unwait", json!({"id": q_id})).unwrap()["status"], "pending");
    store.apply("prompt.answer", json!({"id": q_id, "answers": {"Which language?": "Thai", "Where should I save it?": "Desktop"}})).unwrap();
    assert_eq!(store.apply("session.inbox", json!({"sessionId": loki["id"]})).unwrap().as_array().unwrap().len(), 1);
    // A wait that died (no poll for a while) does not swallow the answer either.
    let r = ask(&store, &loki, json!({"wait": true})).unwrap();
    store.db.lock().unwrap().execute("UPDATE agent_prompts SET seen_at=0 WHERE id=?1", [r["id"].as_str().unwrap()]).unwrap();
    store.apply("prompt.answer", json!({"id": r["id"], "answers": {"Which language?": "Thai", "Where should I save it?": "Desktop"}})).unwrap();
    assert_eq!(store.apply("session.inbox", json!({"sessionId": loki["id"]})).unwrap().as_array().unwrap().len(), 2);
    // Asks are never closed as "answered in the terminal".
    let s = ask(&store, &loki, json!({"wait": true})).unwrap();
    store.db.lock().unwrap().execute("UPDATE agent_prompts SET seen_at=0 WHERE id=?1", [s["id"].as_str().unwrap()]).unwrap();
    assert_eq!(store.apply("prompt.stale", json!({})).unwrap(), json!([]));
}

#[test]
fn another_device_answers_an_ask_through_the_channel() {
    let (_dir, store, task, loki) = setup();
    let p = ask(&store, &loki, json!({"wait": true})).unwrap();
    let id = p["id"].as_str().unwrap();
    let answer = json!({"selected": {"Which language?": ["Both"], "Where should I save it?": ["docs/guide.md"]}});
    let checked = crate::prompts::checked_answer(&p["spec"], &answer).unwrap();
    let body = crate::prompts::answer_body(id, &crate::prompts::answer_label(&p["spec"], &checked), &checked, "Mac");
    let db = store.db.lock().unwrap();
    let human = save_message_with_id(&db, &json!({"taskId": task["id"], "kind": "note", "body": body, "author": "You"}), "from-mac").unwrap();
    db.execute("UPDATE messages SET author='You · Mac' WHERE id='from-mac'", []).unwrap();
    let human = by_id(&db, super::super::MESSAGES, human["id"].as_str().unwrap()).unwrap();
    on_imported(&db, &human).unwrap();
    let r = row(&db, id).unwrap();
    assert_eq!((r["status"].as_str(), r["answeredDevice"].as_str()), (Some("answered"), Some("Mac")));
    assert_eq!(r["answerLabel"], "Language: Both · Where to save: docs/guide.md");
    assert_eq!(r["answer"]["selected"]["Which language?"], json!(["Both"]));
}

/// KJ's real use: Loki asked with `ask --for you` and a plain-text list; KJ answered "A3 B3 C1"
/// by writing to Loki (not with Reply) and Loki did the work. The question stopped waiting.
#[test]
fn an_owner_question_is_answered_when_the_owner_writes_to_the_agent_or_the_agent_goes_on() {
    let (_dir, store, task, loki) = setup();
    let open_inputs = || store.apply("snapshot", json!({})).unwrap()["inputs"].as_array().unwrap().len();
    let input = store.apply("input.create", json!({"taskId": task["id"], "sessionId": loki["id"], "target": "you",
        "label": "A. Language: (1) English (2) Thai (3) both. Reply with e.g. A3"})).unwrap();
    assert_eq!(open_inputs(), 1);
    // A broadcast note to everyone is not an answer to Loki.
    store.apply("message.post", json!({"taskId": task["id"], "author": "You", "kind": "note", "body": "lunch break"})).unwrap();
    let reply = store.apply("message.post", json!({"taskId": task["id"], "author": "You", "recipientId": loki["id"], "kind": "question", "body": "A3 B3 C1"})).unwrap();
    assert_eq!(open_inputs(), 0, "addressed to Loki: answered");
    let row: Option<String> = store.db.lock().unwrap().query_row("SELECT answer_id FROM project_inputs WHERE id=?1", [input["id"].as_str().unwrap()], |r| r.get(0)).unwrap();
    assert_eq!(row.as_deref(), reply["id"].as_str());

    // The agent going on after the owner spoke (owner's post not addressed to it) settles it too.
    store.apply("input.create", json!({"taskId": task["id"], "sessionId": loki["id"], "target": "you", "label": "Ship it?"})).unwrap();
    assert_eq!(open_inputs(), 1);
    store.apply("message.post", json!({"taskId": task["id"], "sessionId": loki["id"], "kind": "note", "body": "Still checking."})).unwrap();
    assert_eq!(open_inputs(), 1, "the agent posting with no word from the owner leaves it open");
    store.apply("message.post", json!({"taskId": task["id"], "author": "You", "kind": "note", "body": "yes ship"})).unwrap();
    assert_eq!(open_inputs(), 1);
    store.apply("message.post", json!({"taskId": task["id"], "sessionId": loki["id"], "kind": "result", "body": "Shipped."})).unwrap();
    assert_eq!(open_inputs(), 0);
    // An external party's request is not the owner's to settle.
    store.apply("input.create", json!({"taskId": task["id"], "sessionId": loki["id"], "target": "Print studio", "label": "Which file?"})).unwrap();
    store.apply("message.post", json!({"taskId": task["id"], "author": "You", "recipientId": loki["id"], "kind": "question", "body": "the pdf"})).unwrap();
    assert_eq!(open_inputs(), 1);
}

#[test]
fn an_ask_card_answered_by_typing_closes_as_answered_in_the_conversation() {
    let (_dir, store, task, loki) = setup();
    let p = ask(&store, &loki, json!({})).unwrap();
    store.apply("message.post", json!({"taskId": task["id"], "author": "You", "recipientId": loki["id"], "kind": "question", "body": "Both, save to docs"})).unwrap();
    let r = store.apply("snapshot", json!({})).unwrap()["prompts"].as_array().unwrap().iter().find(|x| x["id"] == p["id"]).unwrap().clone();
    assert_eq!(r["status"], "replied");
    assert!(thread(&store, &task).iter().any(|m| m["body"].as_str().unwrap().starts_with("Answered in the conversation\ncentury-request-status: ")));
    assert!(store.apply("prompt.answer", json!({"id": p["id"], "answers": {"Which language?": "Thai", "Where should I save it?": "Desktop"}})).is_err());
    // The agent going on after a person posted closes it too; its own posts alone do not.
    let q = ask(&store, &loki, json!({})).unwrap();
    store.apply("message.post", json!({"taskId": task["id"], "sessionId": loki["id"], "kind": "note", "body": "Waiting for your pick."})).unwrap();
    assert_eq!(store.apply("prompt.poll", json!({"id": q["id"]})).unwrap()["status"], "pending");
    store.apply("message.post", json!({"taskId": task["id"], "author": "You", "kind": "note", "body": "thai please"})).unwrap();
    store.apply("message.post", json!({"taskId": task["id"], "sessionId": loki["id"], "kind": "note", "body": "Writing it in Thai."})).unwrap();
    assert_eq!(store.apply("prompt.poll", json!({"id": q["id"]})).unwrap()["status"], "replied");
    // A card answered with a click is not reopened or closed again by later posts.
    let c = ask(&store, &loki, json!({})).unwrap();
    store.apply("prompt.answer", json!({"id": c["id"], "answers": {"Which language?": "Thai", "Where should I save it?": "Desktop"}})).unwrap();
    store.apply("message.post", json!({"taskId": task["id"], "author": "You", "recipientId": loki["id"], "kind": "question", "body": "thanks"})).unwrap();
    assert_eq!(store.apply("prompt.poll", json!({"id": c["id"]})).unwrap()["status"], "answered");
}

#[test]
fn a_setup_proposal_posts_a_card_and_does_not_apply_until_answered() {
    let (_dir, store, task, loki) = setup();
    let detail = json!({
        "space": {"id": "sp1", "pinnedBrief": "Old.", "blueprint": {"folders": ["docs"], "credentials": []}},
        "channels": [{"id": "c1", "name": "general", "kind": "chat", "topic": ""}],
        "files": []
    });
    let spec = crate::setup_propose::check_proposal(&json!({"brief": "New brief.", "channels": {"add": [{"name": "design"}]}}), &detail).unwrap();
    let opened = store.apply("setup.propose", json!({"sessionId": loki["id"], "spec": spec, "taskId": task["id"]})).unwrap();
    assert_eq!(opened["source"], "setup");
    assert_eq!(opened["status"], "pending");
    assert_eq!(opened["spec"]["kind"], "setup");
    let card = thread(&store, &task).last().unwrap().clone();
    assert!(card["body"].as_str().unwrap().contains("Apply for everyone / Reject"));
    let deliveries: i64 = store.db.lock().unwrap()
        .query_row("SELECT count(*) FROM board_deliveries WHERE message_id=?1", [card["id"].as_str().unwrap()], |r| r.get(0)).unwrap();
    assert_eq!(deliveries, 0, "the card wakes no agent");
    store.apply("prompt.answer", json!({"id": opened["id"], "choice": "reject", "setupStatus": "rejected"})).unwrap();
    let polled = store.apply("setup.poll", json!({"id": opened["id"]})).unwrap();
    assert_eq!(polled["status"], "answered");
    assert_eq!(polled["result"]["status"], "rejected");
    let inbox = store.apply("session.inbox", json!({"sessionId": loki["id"]})).unwrap();
    assert!(inbox.to_string().contains("century-setup"), "{inbox}");
    // Snapshot previews strip the fenced ```century-setup JSON block.
    let snap = store.apply("snapshot", json!({})).unwrap();
    let preview = snap["messages"]
        .as_array()
        .unwrap()
        .iter()
        .find(|m| m["body"].as_str().unwrap_or("").starts_with("The owner rejected your Space setup proposal."))
        .expect("setup reply in snapshot");
    assert!(!preview["body"].as_str().unwrap().contains("century-setup"), "{preview}");
    // A ```century-setup reply does not falsely close an unrelated pending ask card.
    let q = ask(&store, &loki, json!({})).unwrap();
    let s2 = store.apply("setup.propose", json!({"sessionId": loki["id"], "spec": spec, "taskId": task["id"]})).unwrap();
    store.apply("prompt.answer", json!({"id": s2["id"], "choice": "reject", "setupStatus": "rejected"})).unwrap();
    store.apply("message.post", json!({"taskId": task["id"], "sessionId": loki["id"], "kind": "note", "body": "Still waiting on your language choice."})).unwrap();
    assert_eq!(store.apply("prompt.poll", json!({"id": q["id"]})).unwrap()["status"], "pending");
    // A failed apply records the failed step and error in answerLabel so the card still shows why it stopped.
    let s3 = store.apply("setup.propose", json!({"sessionId": loki["id"], "spec": spec, "taskId": task["id"]})).unwrap();
    let failed = store.apply("prompt.answer", json!({
        "id": s3["id"], "choice": "apply", "setupStatus": "failed",
        "report": {"ok": false, "failed": {"op": "repos", "label": "Save repos", "error": "relay 500"}, "done": []}
    })).unwrap();
    assert_eq!(failed["answerLabel"], "Apply failed: Save repos — relay 500");
}

#[test]
fn plain_question_survives_setup_and_ask_replies() {
    let (_dir, store, task, loki) = setup();
    let q = store.apply("input.create", json!({"taskId": task["id"], "sessionId": loki["id"], "target": "you", "label": "Which language?"})).unwrap();
    let open = |s: &Store| -> i64 {
        s.db.lock().unwrap().query_row(
            "SELECT count(*) FROM project_inputs WHERE id=?1 AND answer_id IS NULL",
            [q["id"].as_str().unwrap()],
            |r| r.get(0),
        ).unwrap()
    };
    assert_eq!(open(&store), 1);
    let detail = json!({"space": {"id": "sp1", "pinnedBrief": "Old.", "blueprint": {"folders": ["docs"], "credentials": []}},
        "channels": [{"id": "c1", "name": "general", "kind": "chat", "topic": ""}], "files": []});
    let spec = crate::setup_propose::check_proposal(&json!({"brief": "New brief."}), &detail).unwrap();
    let s = store.apply("setup.propose", json!({"sessionId": loki["id"], "spec": spec, "taskId": task["id"]})).unwrap();
    store.apply("prompt.answer", json!({"id": s["id"], "choice": "reject", "setupStatus": "rejected"})).unwrap();
    store.apply("message.post", json!({"taskId": task["id"], "sessionId": loki["id"], "kind": "note", "body": "Still waiting."})).unwrap();
    assert_eq!(open(&store), 1, "plain question stays open after a setup reply");
    let a = ask(&store, &loki, json!({})).unwrap();
    store.apply("prompt.answer", json!({"id": a["id"], "answers": {"Which language?": "Thai", "Where should I save it?": "Desktop"}})).unwrap();
    store.apply("message.post", json!({"taskId": task["id"], "sessionId": loki["id"], "kind": "note", "body": "Still waiting on plain question."})).unwrap();
    assert_eq!(open(&store), 1, "plain question stays open after an ask reply");
}

#[test]
fn direct_setup_block_does_not_close_an_ask() {
    let (_dir, store, task, loki) = setup();
    let q = ask(&store, &loki, json!({})).unwrap();
    let body = crate::setup_propose::setup_reply_body("s1", "rejected", &json!({}), "You", "Mac");
    store.apply("message.post", json!({"taskId": task["id"], "author": "You", "recipientId": loki["id"], "kind": "note", "body": body})).unwrap();
    assert_eq!(store.apply("prompt.poll", json!({"id": q["id"]})).unwrap()["status"], "pending");
}

fn run_ask(store: &Store, loki: &Value, command: &str, extra: Value) -> std::result::Result<Value, String> {
    let mut p = json!({"sessionId": loki["id"], "source": "run",
        "spec": {"title": "Sign in to GitHub", "why": "Only you can sign in.", "command": command}});
    for (k, v) in extra.as_object().unwrap() {
        p[k] = v.clone();
    }
    store.apply("prompt.open", p)
}

#[test]
fn a_command_for_the_owner_waits_once_and_its_outcome_reaches_the_inbox() {
    let (_dir, store, task, loki) = setup();
    let p = run_ask(&store, &loki, "gh auth login --web", json!({})).unwrap();
    assert_eq!((p["source"].as_str(), p["status"].as_str(), p["taskId"].as_str()), (Some("run"), Some("pending"), task["id"].as_str()));
    let card = thread(&store, &task).last().unwrap().clone();
    let body = card["body"].as_str().unwrap();
    assert!(body.starts_with("Loki asks you to run a command: Sign in to GitHub\nOnly you can sign in.\nCommand: gh auth login --web"), "{body}");
    // The same command again is the same request; a stale run and another project's card are refused.
    assert_eq!(run_ask(&store, &loki, "gh auth login --web", json!({"wait": true})).unwrap()["id"], p["id"]);
    assert!(run_ask(&store, &loki, "ls", json!({"runId": "old"})).is_err());
    assert!(run_ask(&store, &loki, "ls", json!({"taskId": "nope"})).is_err());
    // The owner writing in the conversation, or the agent going on, does not close it.
    store.apply("message.post", json!({"taskId": task["id"], "author": "You", "recipientId": loki["id"], "kind": "note", "body": "one minute"})).unwrap();
    store.apply("message.post", json!({"taskId": task["id"], "sessionId": loki["id"], "kind": "note", "body": "ok, doing the rest"})).unwrap();
    // Nor does a restart of the agent.
    expire_run(&store.db.lock().unwrap(), loki["id"].as_str().unwrap(), loki["runId"].as_str().unwrap()).unwrap();
    assert_eq!(store.apply("prompt.pending", json!({})).unwrap().as_array().unwrap().len(), 1);
    let done = store.apply("prompt.answer", json!({"id": p["id"], "device": "Mac", "choice": "done", "text": "as KJ", "run": {"exit": 0, "stopped": false}})).unwrap();
    assert_eq!((done["answerLabel"].as_str(), done["delivered"].as_i64()), (Some("Done"), Some(1)));
    let inbox = store.apply("session.inbox", json!({"sessionId": loki["id"]})).unwrap();
    let reply = inbox.as_array().unwrap().last().unwrap()["body"].as_str().unwrap().to_owned();
    assert!(reply.starts_with("Your command request \"Sign in to GitHub\": Done (finished without errors).\nNote: as KJ\n```century-run\n"), "{reply}");
    assert!(store.apply("prompt.answer", json!({"id": p["id"], "choice": "failed"})).unwrap_err().starts_with("Already answered"));
}

#[test]
fn an_agent_has_at_most_five_commands_waiting() {
    let (_dir, store, _task, loki) = setup();
    for n in 0..crate::run_request::OPEN_MAX {
        run_ask(&store, &loki, &format!("echo {n}"), json!({})).unwrap();
    }
    assert!(run_ask(&store, &loki, "echo more", json!({})).unwrap_err().contains("already wait"));
    run_ask(&store, &loki, "echo 0", json!({})).unwrap();
}

#[test]
fn a_waiting_command_request_gets_its_outcome_from_poll() {
    let (_dir, store, _task, loki) = setup();
    let p = run_ask(&store, &loki, "sudo true", json!({"wait": true})).unwrap();
    store.apply("prompt.poll", json!({"id": p["id"]})).unwrap();
    store.apply("prompt.answer", json!({"id": p["id"], "choice": "failed", "run": {"exit": 1}})).unwrap();
    let polled = store.apply("prompt.poll", json!({"id": p["id"]})).unwrap();
    assert_eq!((&polled["result"]["result"], &polled["result"]["exitCode"]), (&json!("failed"), &json!(1)));
    assert_eq!(store.apply("session.inbox", json!({"sessionId": loki["id"]})).unwrap(), json!([]));
}

#[test]
fn another_device_can_only_decline_a_command() {
    let (_dir, store, task, loki) = setup();
    let p = run_ask(&store, &loki, "gh auth login", json!({})).unwrap();
    let id = p["id"].as_str().unwrap();
    let from = |choice: &str, key: &str| {
        let body = crate::prompts::answer_body(id, "x", &json!({"choice": choice}), "SAM");
        let db = store.db.lock().unwrap();
        save_message_with_id(&db, &json!({"taskId": task["id"], "kind": "note", "body": body, "author": "You"}), key).unwrap();
        db.execute("UPDATE messages SET author='You · SAM' WHERE id=?1", [key]).unwrap();
        let post = by_id(&db, super::super::MESSAGES, key).unwrap();
        on_imported(&db, &post).unwrap();
        row(&db, id).unwrap()["status"].as_str().unwrap().to_owned()
    };
    assert_eq!(from("done", "says-done"), "pending");
    assert_eq!(from("failed", "says-failed"), "pending");
    assert_eq!(from("decline", "says-no"), "answered");
    let inbox = store.apply("session.inbox", json!({"sessionId": loki["id"]})).unwrap();
    assert!(inbox[0]["body"].as_str().unwrap().contains("Declined.\nDo not ask again"), "{inbox}");
}
