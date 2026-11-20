use super::*;
use std::sync::Barrier;
use tempfile::TempDir;

#[test]
fn answering_one_of_two_requests_preserves_the_other() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Requests");
    let session = managed(&store, &ws, "Test runner");
    request(&store, &session, "files");
    let next = request(&store, &session, "command");
    let update =
        |key| json!({ "sessionId": session["id"], "runId": session["runId"], "providerKey": key });
    store.apply("request.resolve", update("files")).unwrap();
    let selected = json!({ "sessionId": session["id"] });
    assert_eq!(
        store.apply("session.get", selected.clone()).unwrap()["status"],
        "waiting"
    );
    assert_eq!(
        store
            .apply("request.get", json!({ "id": next["id"] }))
            .unwrap()["status"],
        "pending"
    );
    store.apply("request.resolve", update("command")).unwrap();
    assert_eq!(
        store.apply("session.get", selected).unwrap()["status"],
        "working"
    );
}

fn fresh() -> (TempDir, Store) {
    let dir = TempDir::new().unwrap();
    let store = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    (dir, store)
}

fn workspace(store: &Store, path: &Path, name: &str) -> Value {
    store
        .apply("workspace.create", json!({"name":name,"path":path}))
        .unwrap()
}

fn managed(store: &Store, workspace: &Value, name: &str) -> Value {
    store
        .apply(
            "session.create",
            json!({"workspaceId":workspace["id"],"name":name,"provider":"Codex","mode":"managed"}),
        )
        .unwrap()
}

fn request(store: &Store, session: &Value, key: &str) -> Value {
    store
        .apply(
            "request.open",
            json!({"sessionId":session["id"],"runId":session["runId"],
        "providerKey":key,"label":"Run regression","detail":"cargo test lost_reply"}),
        )
        .unwrap()
}

#[test]
fn one_time_sample_answer_survives_reopen() {
    let (dir, store) = fresh();
    let answer = json!({"id":"sample-approval","runId":"sample-run-tests","allow":true});
    assert_eq!(store.apply("sample.answer", answer.clone()).unwrap(), true);
    assert!(store.apply("sample.answer", answer).is_err());
    drop(store);
    let reopened = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    let snapshot = reopened.apply("snapshot", json!({})).unwrap();
    assert_eq!(snapshot["sessions"].as_array().unwrap().len(), 3);
    assert_eq!(snapshot["requests"].as_array().unwrap().len(), 1);
    assert_eq!(snapshot["requests"][0]["status"], "resolved");
    let thread = reopened
        .apply("task.thread", json!({"taskId":"sample-duplicates"}))
        .unwrap();
    let results = thread
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| field(row, "body").contains("Sample test passed"))
        .count();
    assert_eq!(results, 1);
}

#[test]
fn routing_reuses_provider_keys_only_within_its_own_run() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Checkout");
    let a = managed(&store, &ws, "Agent A");
    let b = managed(&store, &ws, "Agent B");
    let first = request(&store, &a, "1");
    let second = request(&store, &b, "1");
    assert_ne!(first["id"], second["id"]);
    assert_eq!(first, request(&store, &a, "1"));
    assert!(store
        .apply(
            "request.begin",
            json!({"id":first["id"],"runId":b["runId"]})
        )
        .is_err());
    let begin = json!({"id":first["id"],"runId":a["runId"]});
    assert_eq!(
        store.apply("request.begin", begin.clone()).unwrap()["status"],
        "sending"
    );
    assert!(store.apply("request.begin", begin).is_err());
    store
        .apply(
            "request.resolve",
            json!({"sessionId":a["id"],"runId":a["runId"],"providerKey":"1"}),
        )
        .unwrap();
    assert_eq!(request(&store, &a, "1")["status"], "resolved");
    assert_eq!(
        store
            .apply("request.get", json!({"id":second["id"]}))
            .unwrap()["status"],
        "pending"
    );
    let concurrent_connection = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    assert_eq!(
        concurrent_connection
            .apply("session.get", json!({"sessionId":b["id"]}))
            .unwrap()["status"],
        "waiting"
    );
    store.apply("startup.reconcile", json!({})).unwrap();
    assert_eq!(
        store
            .apply("request.get", json!({"id":second["id"]}))
            .unwrap()["status"],
        "expired"
    );
    assert_eq!(
        store
            .apply("request.get", json!({"id":"sample-approval"}))
            .unwrap()["status"],
        "pending"
    );
    assert!(store
        .apply(
            "request.open",
            json!({"sessionId":a["id"],"runId":a["runId"],"providerKey":"2","label":"stale"})
        )
        .is_err());
}

#[test]
fn shared_checkout_has_atomic_posts_and_independent_threads() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Shared");
    assert_eq!(ws, workspace(&store, dir.path(), "Open again"));
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Check retry","goal":"Keep the ID stable"}),
        )
        .unwrap();
    let a = managed(&store, &ws, "Implementation");
    let b = managed(&store, &ws, "Tests");
    let other = workspace(
        &store,
        &{
            let path = dir.path().join("other");
            std::fs::create_dir(&path).unwrap();
            path
        },
        "Other folder",
    );
    let wrong = managed(&store, &other, "Other agent");
    let payload = json!({"taskId":task["id"],"sessionId":a["id"],"recipientId":wrong["id"],"body":"wrong workspace"});
    assert!(store.apply("message.post", payload).is_err());
    assert!(store
        .apply(
            "session.attach",
            json!({"sessionId":wrong["id"],"taskId":task["id"]})
        )
        .is_err());

    let second_db = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    let barrier = Arc::new(Barrier::new(2));
    let workers=[(store.clone(),a.clone(),b.clone()),(second_db,b.clone(),a.clone())].map(|(db,sender,recipient)| {
        let task=task.clone();
        let ready=barrier.clone();
        std::thread::spawn(move || {
            ready.wait();
            for n in 0..25 {
                db.apply("message.post",json!({"taskId":task["id"],"sessionId":sender["id"],"recipientId":recipient["id"],
                    "kind":"question","body":format!("Question {n}")})).unwrap();
            }
        })
    });
    for worker in workers {
        worker.join().unwrap();
    }
    let thread = store
        .apply("task.thread", json!({"taskId":task["id"]}))
        .unwrap();
    assert_eq!(thread.as_array().unwrap().len(), 50);
    let inbox = store
        .apply("session.inbox", json!({"sessionId":a["id"]}))
        .unwrap();
    assert_eq!(inbox.as_array().unwrap().len(), 25);
    assert!(inbox
        .as_array()
        .unwrap()
        .iter()
        .all(|m| m["author"] == "Tests"));
    let context = store
        .apply("task.context", json!({"taskId":task["id"]}))
        .unwrap();
    assert!(context.as_str().unwrap().contains("Keep the ID stable"));
}

#[test]
fn old_evidence_survives_chat_and_logs_are_bounded() {
    let (_dir, store) = fresh();
    store.apply("message.post",json!({"taskId":"sample-retry","kind":"result","body":"Verified two sends produced one queued job."})).unwrap();
    for i in 0..(LOG_LIMIT + 5) {
        store.apply("log.add",json!({"sessionId":"sample-tests","runId":"sample-run-tests","role":"system","body":format!("line {i}")})).unwrap();
        store
            .apply(
                "message.post",
                json!({"taskId":"sample-retry","kind":"note","body":format!("comment {i}")}),
            )
            .unwrap();
    }
    let logs = store
        .apply("session.logs", json!({"sessionId":"sample-tests"}))
        .unwrap();
    assert_eq!(logs.as_array().unwrap().len(), LOG_LIMIT as usize);
    assert_eq!(logs[0]["body"], "line 5");
    let handoff = store
        .apply("task.context", json!({"taskId":"sample-retry"}))
        .unwrap();
    assert!(handoff.as_str().unwrap().contains("Verified two sends"));
    assert!(handoff.as_str().unwrap().contains("moved ID creation"));
    assert!(handoff.as_str().unwrap().contains("src/jobs/retry.rs"));
}
