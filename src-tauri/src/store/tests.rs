use super::*;
use std::sync::Barrier;
use tempfile::TempDir;

mod agent_profiles;
mod board_order;
mod card_transfer_tests;
mod card_tools;
mod projects_v4;
mod reader;
mod session_admin;
mod insights;
mod usage_import;
mod space_members;
mod named_posts;
mod read_marks;
mod space_channels;
mod space_move;
mod search;
mod space_rebind;
mod secrets_at_rest;
mod task_admin;
mod live_fix;
mod attachments;
mod ux_user1;
mod project_admin;
mod space_local;
mod space_rejoin;
mod addressed;
mod turns;
mod perf;
mod away;

fn members_on(store: &Store, task: &Value) -> Vec<String> {
    store
        .apply("task.members", json!({"taskId":task["id"]}))
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .map(|row| field(row, "id").to_owned())
        .collect()
}

#[test]
fn v2_upgrade_preserves_personal_history_and_links_the_shared_example() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("century.sqlite3");
    let db = Connection::open(&path).unwrap();
    db.execute_batch(include_str!("schema.sql")).unwrap();
    db.execute_batch(include_str!("handoffs.sql")).unwrap();
    sample::seed(&db).unwrap();
    db.execute_batch("UPDATE sessions SET name='My Codex' WHERE id='sample-tests';
        UPDATE sessions SET task_id='sample-importer' WHERE id='sample-review';
        INSERT INTO messages(id,task_id,author,session_id,recipient_id,kind,body,created_at)
        VALUES('mine','sample-retry','Claude · Implementation','sample-implementation','sample-tests','note','A personal annotation.',10);
        PRAGMA user_version=2;").unwrap();
    let original: String = db
        .query_row(
            "SELECT id FROM messages WHERE task_id='sample-retry' AND kind='question' LIMIT 1",
            [],
            |r| r.get(0),
        )
        .unwrap();
    drop(db);
    let store = Store::open(&path).unwrap();
    let snapshot = store.apply("snapshot", json!({})).unwrap();
    let rows = snapshot["sessions"].as_array().unwrap();
    let session = |id: &str| rows.iter().find(|s| s["id"] == id).unwrap();
    assert_eq!(session("sample-tests")["name"], "My Codex");
    assert_eq!(session("sample-review")["taskId"], "sample-importer");
    assert_eq!(session("sample-implementation")["name"], "Claude 1");
    let members = members_on(&store, &json!({"id":"sample-retry"}));
    assert_eq!(members.len(), 3);
    let thread = store
        .apply("task.thread", json!({"taskId":"sample-retry"}))
        .unwrap();
    let rows = thread.as_array().unwrap();
    let custom = rows.iter().find(|m| m["id"] == "mine").unwrap();
    assert_eq!(custom["author"], "Claude · Implementation");
    assert_eq!(custom["body"], "A personal annotation.");
    assert!(rows
        .iter()
        .any(|m| m["replyTo"] == original && m["author"] == "My Codex"));
    assert!(rows
        .iter()
        .any(|m| m["kind"] == "reply" && m["sessionId"] == "sample-review"));
    let inbox = store
        .apply(
            "session.inbox",
            json!({"sessionId":"sample-tests","after":0}),
        )
        .unwrap();
    assert!(inbox.as_array().unwrap().iter().any(|m| m["id"] == "mine"));
    assert_eq!(store.apply("board.claim", json!({})).unwrap(), Value::Null);
    drop(store);
    let again = Store::open(&path)
        .unwrap()
        .apply("task.thread", json!({"taskId":"sample-retry"}))
        .unwrap();
    assert_eq!(again, thread);
}

#[test]
fn same_provider_memberships_snapshot_fanout_and_inverse_replies() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Repo");
    let new = || {
        store
            .apply(
                "session.create",
                json!({"workspaceId":ws["id"],"provider":"Codex","mode":"managed","name":""}),
            )
            .unwrap()
    };
    let alice = new();
    let bob = new();
    let later = new();
    assert_eq!(alice["name"], "Codex 1");
    assert_eq!(bob["name"], "Codex 2");
    let task=store.apply("task.create",json!({"workspaceId":ws["id"],"title":"Joint edit","participantIds":[alice["id"],bob["id"],bob["id"]]})).unwrap();
    assert_eq!(members_on(&store, &task).len(), 2);
    let partial = json!({"workspaceId":ws["id"],"title":"Must roll back","participantIds":[alice["id"],"sample-tests"]});
    assert!(store.apply("task.create", partial).is_err());
    assert!(!store.apply("snapshot", json!({})).unwrap()["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .any(|t| t["title"] == "Must roll back"));
    let focus = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Other focus"}),
        )
        .unwrap();
    store
        .apply(
            "session.attach",
            json!({"sessionId":later["id"],"taskId":focus["id"]}),
        )
        .unwrap();
    let q=store.apply("message.post",json!({"taskId":task["id"],"sessionId":alice["id"],"kind":"question","body":"@Codex 2 is this the same ID?"})).unwrap();
    let inbox = |recipient: &Value| {
        store
            .apply(
                "session.inbox",
                json!({"sessionId":recipient["id"],"after":0}),
            )
            .unwrap()
    };
    assert_eq!(inbox(&alice), json!([]));
    assert_eq!(inbox(&bob)[0]["id"], q["id"]);
    let join = json!({"taskId":task["id"],"sessionId":later["id"],"joined":true});
    store.apply("task.participate", join.clone()).unwrap();
    store.apply("task.participate", join).unwrap();
    assert_eq!(members_on(&store, &task).len(), 3);
    assert_eq!(inbox(&later), json!([]));
    assert_eq!(
        store
            .apply("session.get", json!({"sessionId":later["id"]}))
            .unwrap()["taskId"],
        focus["id"]
    );
    let reply = store
        .apply(
            "message.post",
            json!({"replyTo":q["id"],"sessionId":bob["id"],"body":"Yes, in retry.rs."}),
        )
        .unwrap();
    assert_eq!(reply["taskId"], task["id"]);
    assert_eq!(reply["kind"], "reply");
    assert_eq!(reply["replyTo"], q["id"]);
    assert_eq!(inbox(&alice)[0]["id"], reply["id"]);
    assert_eq!(inbox(&bob).as_array().unwrap().len(), 1);
    assert!(store
        .apply(
            "message.post",
            json!({"replyTo":q["id"],"taskId":focus["id"],"body":"wrong task"})
        )
        .is_err());
    assert!(store
        .apply(
            "message.post",
            json!({"replyTo":q["id"],"recipientId":later["id"],"body":"wrong recipient"})
        )
        .is_err());
    assert!(store
        .apply(
            "message.post",
            json!({"replyTo":reply["id"],"body":"wrong parent kind"})
        )
        .is_err());
    let human=store.apply("message.post",json!({"taskId":task["id"],"recipientId":bob["id"],"kind":"question","body":"Any news?"})).unwrap();
    let to_human = store
        .apply(
            "message.post",
            json!({"replyTo":human["id"],"sessionId":bob["id"],"body":"The test passed."}),
        )
        .unwrap();
    assert!(to_human["recipientId"].is_null());
    assert!(inbox(&later).as_array().unwrap().is_empty());
    assert_eq!(inbox(&alice).as_array().unwrap().len(), 1);
    let left = json!({"taskId":task["id"],"sessionId":later["id"],"joined":false});
    store.apply("task.participate", left.clone()).unwrap();
    store.apply("task.participate", left).unwrap();
    assert_eq!(members_on(&store, &task).len(), 2);
}

#[test]
fn provider_deliveries_wait_for_approvals_and_never_replay_uncertain_claims() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Repo");
    let agent = managed(&store, &ws, "Agent 1");
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Peer approval","participantIds":[agent["id"]]}),
        )
        .unwrap();
    let question = store
        .apply(
            "message.post",
            json!({"taskId":task["id"],"kind":"question","body":"How does this retry?"}),
        )
        .unwrap();
    let poll = |s: &Store| s.apply("board.claim", json!({})).unwrap();
    assert!(poll(&store).is_null());
    request(&store, &agent, "cmd");
    let status = |value: &str| {
        store
            .apply(
                "session.status",
                json!({"sessionId":agent["id"],"runId":agent["runId"],"status":value}),
            )
            .unwrap()
    };
    status("ready");
    assert!(poll(&store).is_null());
    store
        .apply(
            "request.resolve",
            json!({"sessionId":agent["id"],"runId":agent["runId"],"providerKey":"cmd"}),
        )
        .unwrap();
    assert!(poll(&store).is_null());
    status("review");
    let other = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    let barrier = Arc::new(Barrier::new(2));
    let contenders = [store.clone(), other].map(|s| {
        let b = barrier.clone();
        std::thread::spawn(move || {
            b.wait();
            s.apply("board.claim", json!({})).unwrap()
        })
    });
    let mut claimed = contenders
        .into_iter()
        .map(|t| t.join().unwrap())
        .filter(|x| !x.is_null());
    let claim = claimed.next().unwrap();
    assert!(claimed.next().is_none());
    assert_eq!(claim["messageId"], question["id"]);
    assert_eq!(claim["runId"], agent["runId"]);
    let finish = |c: &Value, outcome: &str| json!({"messageId":c["messageId"],"sessionId":c["sessionId"],"runId":c["runId"],"claimId":c["claimId"],"outcome":outcome});
    let mut wrong = finish(&claim, "delivered");
    wrong["runId"] = json!("other-run");
    assert!(store.apply("board.finish", wrong).is_err());
    store
        .apply("board.finish", finish(&claim, "queued"))
        .unwrap();
    assert!(poll(&store).is_null());
    let db = Connection::open(dir.path().join("century.sqlite3")).unwrap();
    db.execute(
        "UPDATE board_deliveries SET next_attempt=0 WHERE message_id=?1",
        [field(&question, "id")],
    )
    .unwrap();
    let retry = poll(&store);
    assert_ne!(retry["claimId"], claim["claimId"]);
    assert!(store
        .apply("board.finish", finish(&claim, "delivered"))
        .is_err());
    store
        .apply("board.finish", finish(&retry, "uncertain"))
        .unwrap();
    store
        .apply("board.finish", finish(&retry, "uncertain"))
        .unwrap();
    assert!(poll(&store).is_null());
    let thread = || {
        store
            .apply("task.thread", json!({"taskId":task["id"]}))
            .unwrap()
    };
    assert_eq!(thread()[0]["uncertainCount"], 1);
    store
        .apply(
            "message.post",
            json!({"taskId":task["id"],"kind":"question","body":"Another question"}),
        )
        .unwrap();
    assert!(!poll(&store).is_null());
    store.apply("startup.reconcile", json!({})).unwrap();
    // The approval's request card and its outcome are posts too (agent_prompts).
    let another = thread().as_array().unwrap().iter().find(|m| m["body"] == "Another question").cloned().unwrap();
    assert_eq!(another["uncertainCount"], 1);
    assert!(poll(&store).is_null());
}

#[test]
fn inbox_cursor_pages_in_order_and_sees_confirmed_handoffs() {
    let (_dir, store) = fresh();
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":"sample","title":"Cursor","participantIds":["sample-review"]}),
        )
        .unwrap();
    let inbox = |after: Option<i64>| {
        store
            .apply(
                "session.inbox",
                json!({"sessionId":"sample-review","after":after}),
            )
            .unwrap()
    };
    let start = inbox(None).as_array().unwrap().last().unwrap()["seq"]
        .as_i64()
        .unwrap();
    let handoff = store
        .apply(
            "handoff.prepare",
            json!({"taskId":task["id"],"sessionId":"sample-review"}),
        )
        .unwrap();
    for n in 0..205 {
        store
            .apply(
                "message.post",
                json!({"taskId":task["id"],"body":format!("Note {n}")}),
            )
            .unwrap();
    }
    let p1 = inbox(Some(start));
    assert_eq!(p1.as_array().unwrap().len(), 200);
    assert_eq!(p1[0]["body"], "Note 0");
    let end1 = p1[199]["seq"].as_i64().unwrap();
    let p2 = inbox(Some(end1));
    assert_eq!(p2.as_array().unwrap().len(), 5);
    assert_eq!(p2[4]["body"], "Note 204");
    let end2 = p2[4]["seq"].as_i64().unwrap();
    assert_eq!(inbox(Some(end2)), json!([]));
    let tail = inbox(None);
    assert_eq!(tail[0]["body"], "Note 5");
    store
        .apply(
            "handoff.finish",
            json!({"id":handoff["id"],"delivery":"sample"}),
        )
        .unwrap();
    let published = inbox(Some(end2));
    assert_eq!(published.as_array().unwrap().len(), 1);
    assert_eq!(published[0]["kind"], "handoff");
    assert!(store
        .apply(
            "session.inbox",
            json!({"sessionId":"sample-review","after":-1})
        )
        .is_err());
}

#[test]
fn overview_finds_a_reply_and_its_older_question_in_the_visible_workspace() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Shared checkout");
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Read the same file"}),
        )
        .unwrap();
    let post = |payload| store.apply("message.post", payload).unwrap();
    let question = post(json!({"taskId":task["id"],"kind":"question","body":"Where is the key?"}));
    for _ in 0..101 {
        post(json!({"taskId":task["id"],"body":"Progress"}));
    }
    let reply = post(json!({"replyTo":question["id"],"body":"In the consumer."}));
    for _ in 0..101 {
        post(json!({"taskId":"sample-fixture","body":"Activity in another workspace"}));
    }
    let snapshot = store
        .apply("snapshot", json!({"signalWorkspace":ws["id"]}))
        .unwrap();
    assert_eq!(snapshot["overviewWorkspace"], ws["id"]);
    let rows = snapshot["overviewMessages"].as_array().unwrap();
    assert_eq!(rows.len(), 101);
    assert_eq!(rows.first().unwrap()["id"], question["id"]);
    assert_eq!(rows.last().unwrap()["id"], reply["id"]);
    assert!(rows.iter().all(|message| message["taskId"] == task["id"]));
    assert!(snapshot["messages"]
        .as_array()
        .unwrap()
        .iter()
        .all(|message| message["taskId"] != task["id"]));
}

#[test]
fn signal_snapshot_returns_only_requested_workspace_counts() {
    let (_dir, store) = fresh();
    let plain = store.apply("snapshot", json!({})).unwrap();
    assert!(plain.get("signalLogBins").is_none());
    let scoped = store
        .apply("snapshot", json!({"signalWorkspace":"sample"}))
        .unwrap();
    let bins = scoped["signalLogBins"].as_array().unwrap();
    assert_eq!(
        bins.iter()
            .map(|b| b["count"].as_i64().unwrap())
            .sum::<i64>(),
        4
    );
    assert!(bins
        .iter()
        .all(|b| b["bucketStart"].as_i64().unwrap() % 300_000 == 0 && b.get("body").is_none()));
    let other = store
        .apply("snapshot", json!({"signalWorkspace":"other"}))
        .unwrap();
    assert_eq!(other["signalLogBins"], json!([]));
}

#[test]
fn handoffs_keep_the_submitted_snapshot_and_retry_only_definite_failures() {
    let (dir, store) = fresh();
    store
        .apply(
            "session.attach",
            json!({"sessionId":"sample-review","taskId":"sample-docs"}),
        )
        .unwrap();
    let to = json!({"taskId":"sample-retry","sessionId":"sample-review"});
    let first = store.apply("handoff.prepare", to.clone()).unwrap();
    let session = || {
        store
            .apply("session.get", json!({"sessionId":"sample-review"}))
            .unwrap()
    };
    assert_eq!(session()["taskId"], "sample-docs");
    let another = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    assert!(another.apply("handoff.prepare", to.clone()).is_err());
    assert!(store
        .apply(
            "handoff.finish",
            json!({"id":first["id"],"delivery":"sent"})
        )
        .is_err());
    let inbox = store
        .apply("session.inbox", json!({"sessionId":"sample-review"}))
        .unwrap();
    assert!(inbox
        .as_array()
        .unwrap()
        .iter()
        .all(|m| m["kind"] != "handoff"));
    let fail = json!({"id":first["id"],"delivery":"failed","detail":"Destination was busy."});
    store.apply("handoff.finish", fail.clone()).unwrap();
    another.apply("handoff.finish", fail).unwrap();
    assert_eq!(session()["taskId"], "sample-docs");

    store
        .apply(
            "message.post",
            json!({"taskId":"sample-retry","body":"New evidence arrived after the first attempt."}),
        )
        .unwrap();
    let second = store.apply("handoff.prepare", to).unwrap();
    assert_ne!(first["id"], second["id"]);
    assert!(field(&second, "context").contains("New evidence arrived"));
    let confirm = json!({"id":second["id"],"delivery":"sample"});
    store.apply("handoff.finish", confirm.clone()).unwrap();
    another.apply("handoff.finish", confirm).unwrap();
    assert_eq!(session()["taskId"], "sample-retry");
    assert!(store
        .apply(
            "handoff.finish",
            json!({"id":second["id"],"delivery":"failed"})
        )
        .is_err());
    let thread = store
        .apply("task.thread", json!({"taskId":"sample-retry"}))
        .unwrap();
    let audits = thread
        .as_array()
        .unwrap()
        .iter()
        .filter(|row| row["kind"] == "handoff")
        .collect::<Vec<_>>();
    assert_eq!(audits.len(), 2);
    assert_eq!(audits[0]["handoffDelivery"], "failed");
    assert_eq!(audits[0]["handoffContext"], first["context"]);
    assert_eq!(audits[1]["handoffDelivery"], "sample");
    assert_eq!(audits[1]["handoffContext"], second["context"]);
    let new_context = store
        .apply("task.context", json!({"taskId":"sample-retry"}))
        .unwrap();
    assert_eq!(
        new_context
            .as_str()
            .unwrap()
            .matches("Conversation and evidence")
            .count(),
        1
    );
}

#[test]
fn handoff_link_and_audit_rollback_together() {
    let (dir, store) = fresh();
    store
        .apply(
            "session.attach",
            json!({"sessionId":"sample-review","taskId":"sample-docs"}),
        )
        .unwrap();
    let p = json!({"taskId":"sample-retry","sessionId":"sample-review"});
    let prepare = store.apply("handoff.prepare", p.clone()).unwrap();
    let fail_write = Connection::open(dir.path().join("century.sqlite3")).unwrap();
    fail_write
        .execute_batch(
            "CREATE TRIGGER busy_audit BEFORE UPDATE OF body ON messages BEGIN
        SELECT RAISE(ABORT,'fixture: interrupted audit write'); END;",
        )
        .unwrap();
    let finish = json!({"id":prepare["id"],"delivery":"sample"});
    assert!(store.apply("handoff.finish", finish.clone()).is_err());
    let old = store
        .apply("session.get", json!({"sessionId":"sample-review"}))
        .unwrap();
    assert_eq!(old["taskId"], "sample-docs");
    assert!(store.apply("handoff.prepare", p).is_err());
    fail_write.execute_batch("DROP TRIGGER busy_audit").unwrap();
    store.apply("handoff.finish", finish).unwrap();
    let thread = store
        .apply("task.thread", json!({"taskId":"sample-retry"}))
        .unwrap();
    assert_eq!(
        thread.as_array().unwrap().last().unwrap()["handoffDelivery"],
        "sample"
    );
}

#[test]
fn v1_board_migrates_and_a_restart_preserves_uncertain_managed_turns() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("century.sqlite3");
    let original = Connection::open(&path).unwrap();
    original.execute_batch(include_str!("schema.sql")).unwrap();
    original
        .execute(
            "INSERT INTO workspaces(id,name,path,sample) VALUES('old','Old workspace',?1,0)",
            [dir.path().to_str().unwrap()],
        )
        .unwrap();
    original.pragma_update(None, "user_version", 1).unwrap();
    drop(original);
    let store = Store::open(&path).unwrap();
    let ws = store
        .apply("workspace.get", json!({"workspaceId":"old"}))
        .unwrap();
    let live = managed(&store, &ws, "Live agent");
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":"old","title":"Handoff migration"}),
        )
        .unwrap();
    let dest = json!({"taskId":task["id"],"sessionId":live["id"]});
    store.apply("handoff.prepare", dest.clone()).unwrap();
    let demo = json!({"taskId":"sample-retry","sessionId":"sample-review"});
    store.apply("handoff.prepare", demo.clone()).unwrap();
    drop(store);
    let reopened = Store::open(&path).unwrap();
    reopened.apply("startup.reconcile", json!({})).unwrap();
    assert!(reopened.apply("handoff.prepare", dest).is_err());
    assert!(reopened.apply("handoff.prepare", demo).is_ok());
}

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
        .apply("task.thread", json!({"taskId":"sample-retry"}))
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
