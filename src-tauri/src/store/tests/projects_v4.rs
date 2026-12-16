use super::*;

fn rows(value: &Value) -> &[Value] {
    value.as_array().unwrap()
}

#[test]
fn board_keeps_peer_questions_visible_until_an_anchored_reply() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Studio");
    let a = managed(&store, &ws, "Session A");
    let b = managed(&store, &ws, "Session B");
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Shared change"}),
        )
        .unwrap();
    let post = |p: Value| store.apply("message.post", p).unwrap();
    let ask = |text: &str| {
        post(
            json!({"taskId":task["id"],"sessionId":a["id"],"recipientId":b["id"],"kind":"question","body":text}),
        )
    };
    let reply = |q: &Value| post(json!({"replyTo":q["id"],"sessionId":b["id"],"body":"Found it."}));
    let old = ask("Which file?");
    let next = ask("Which branch?");
    reply(&next);
    for target in ["you", "Supplier"] {
        store.apply("input.create", json!({"taskId":task["id"],"sessionId":a["id"],"target":target,"label":"Which logo?"})).unwrap();
    }
    for _ in 0..105 {
        post(json!({"taskId":task["id"],"kind":"note","body":"Progress"}));
    }
    let board = || {
        store
            .apply("snapshot", json!({"boardWorkspace":ws["id"]}))
            .unwrap()
    };
    let first = board();
    assert_eq!(rows(&first["boardExchanges"]).len(), 1);
    assert_eq!(first["boardExchanges"][0]["questionId"], old["id"]);
    assert_eq!(first["boardExchanges"][0]["unanswered"], 1);
    let answer = reply(&old);
    let second = board();
    assert_eq!(second["boardExchanges"][0]["replyId"], answer["id"]);
    assert_eq!(second["boardExchanges"][0]["replySessionId"], b["id"]);
    assert_eq!(second["boardExchanges"][0]["unanswered"], 0);
    assert!(store
        .apply("snapshot", json!({}))
        .unwrap()
        .get("boardExchanges")
        .is_none());
}

fn stages(store: &Store, project: &Value) -> Vec<Value> {
    rows(&store.apply("snapshot", json!({})).unwrap()["projectStages"])
        .iter()
        .filter(|s| s["workspaceId"] == project["id"])
        .cloned()
        .collect()
}

#[test]
fn v3_migration_keeps_ids_history_and_uncertain_approval_context() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("century.sqlite3");
    let old = Connection::open(&path).unwrap();
    old.execute_batch(include_str!("../schema.sql")).unwrap();
    old.execute_batch(include_str!("../handoffs.sql")).unwrap();
    old.execute_batch(include_str!("../collaboration.sql"))
        .unwrap();
    old.execute(
        "INSERT INTO workspaces VALUES('repo','Legacy',?1,0)",
        [dir.path().to_str().unwrap()],
    )
    .unwrap();
    old.execute_batch("INSERT INTO tasks VALUES('card','repo','Original card','Saved goal','review',5);
        INSERT INTO sessions VALUES('agent','repo','Original agent','Codex','managed','waiting','old-run','card','',6);
        INSERT INTO task_participants VALUES('card','agent');
        INSERT INTO requests VALUES('approval','agent','old-run','provider-key','Allow test','detail','pending',7);
        INSERT INTO messages(id,task_id,author,kind,body,created_at) VALUES('msg','card','You','note','Existing context',8);
        PRAGMA user_version=3;").unwrap();
    drop(old);
    let store = Store::open(&path).unwrap();
    let snapshot = store.apply("snapshot", json!({})).unwrap();
    let repo = rows(&snapshot["workspaces"])
        .iter()
        .find(|w| w["id"] == "repo")
        .unwrap();
    assert_eq!(repo["folderless"], false);
    assert_eq!(repo["path"], dir.path().to_str().unwrap());
    let workflow = stages(&store, repo);
    assert_eq!(
        workflow
            .iter()
            .map(|s| field(s, "stage"))
            .collect::<Vec<_>>(),
        ["open", "in_progress", "review", "done"]
    );
    assert_eq!(workflow[2]["label"], "In review");
    assert_eq!(workflow[3]["done"], true);
    assert_eq!(
        store
            .apply("task.thread", json!({"taskId":"card"}))
            .unwrap()[0]["id"],
        "msg"
    );
    let request = store
        .apply("request.get", json!({"id":"approval"}))
        .unwrap();
    assert_eq!(request["workspaceId"], "repo");
    assert_eq!(request["taskId"], Value::Null);
    assert_eq!(request["status"], "pending");
    assert_eq!(request["runId"], "old-run");
    assert_eq!(
        store
            .apply("request.get", json!({"id":"sample-approval"}))
            .unwrap()["taskId"],
        "sample-retry"
    );
    assert_eq!(members_on(&store, &json!({"id":"card"})), ["agent"]);
    assert!(rows(&snapshot["inputs"]).is_empty());
    let db = store.db.lock().unwrap();
    assert_eq!(
        db.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
            .unwrap(),
        migration::VERSION
    );
    assert!(db
        .pragma_query_value(None, "foreign_keys", |r| r.get::<_, bool>(0))
        .unwrap());
    assert!(!db
        .prepare("PRAGMA foreign_key_check")
        .unwrap()
        .exists([])
        .unwrap());
}

#[test]
fn folderless_projects_keep_their_workflows_and_assign_ideas_exactly_once() {
    let (dir, store) = fresh();
    let project = store
        .apply(
            "project.create",
            json!({"name":"Opening","stages":["Design","Sent"]}),
        )
        .unwrap();
    let other = store
        .apply("project.create", json!({"name":"Supplier"}))
        .unwrap();
    assert_eq!(project["folderless"], true);
    assert_eq!(project["path"], "");
    assert!(store
        .apply(
            "project.create",
            json!({"name":"Broken","stages":["Plan"," plan "]})
        )
        .is_err());
    assert!(
        !rows(&store.apply("snapshot", json!({})).unwrap()["workspaces"])
            .iter()
            .any(|w| w["name"] == "Broken")
    );
    let workflow = stages(&store, &project);
    assert_eq!(workflow.len(), 2);
    assert_eq!(workflow[0]["done"], false);
    assert_eq!(workflow[1]["done"], true);
    let idea = store
        .apply("idea.capture", json!({"title":"Describe the collection"}))
        .unwrap();
    let path = dir.path().join("century.sqlite3");
    let peer = Store::open(&path).unwrap();
    assert_eq!(
        peer.apply("snapshot", json!({})).unwrap()["ideas"],
        json!([idea])
    );
    assert_eq!(stages(&peer, &project), workflow);
    let assign = json!({"id":idea["id"],"workspaceId":project["id"]});
    let barrier = Arc::new(Barrier::new(2));
    let arrivals = barrier.clone();
    let duplicate = assign.clone();
    let writer = std::thread::spawn(move || {
        arrivals.wait();
        peer.apply("idea.assign", duplicate).unwrap()
    });
    barrier.wait();
    let task = store.apply("idea.assign", assign).unwrap();
    assert_eq!(writer.join().unwrap(), task);
    assert_eq!(task["stage"], workflow[0]["stage"]);
    let snapshot = store.apply("snapshot", json!({})).unwrap();
    assert_eq!(
        rows(&snapshot["tasks"])
            .iter()
            .filter(|t| t["workspaceId"] == project["id"])
            .count(),
        1
    );
    assert!(rows(&snapshot["ideas"]).is_empty());
    assert!(store
        .apply(
            "idea.assign",
            json!({"id":idea["id"],"workspaceId":other["id"]})
        )
        .is_err());
    assert!(store
        .apply("task.move", json!({"taskId":task["id"],"stage":"done"}))
        .is_err());
    assert_eq!(
        store
            .apply(
                "task.move",
                json!({"taskId":task["id"],"stage":workflow[1]["stage"]})
            )
            .unwrap()["stage"],
        workflow[1]["stage"]
    );
    for (provider, mode, native) in [("Codex", "managed", false), ("Claude", "linked", true)] {
        assert!(store.apply("session.create",json!({"workspaceId":project["id"],"provider":provider,"mode":mode,"openTerminal":native})).is_err());
    }
    let linked=store.apply("session.create",json!({"workspaceId":project["id"],"provider":"Claude","mode":"linked","locator":"IDE A"})).unwrap();
    let body = store
        .apply("task.context", json!({"taskId":task["id"]}))
        .unwrap();
    assert!(body.as_str().unwrap().contains("Stage: Sent"));
    let payload = json!({"workspaceId":project["id"],"path":dir.path()});
    let attached = store.apply("project.attach", payload.clone()).unwrap();
    assert_eq!(attached["id"], project["id"]);
    assert_eq!(attached["folderless"], false);
    assert_eq!(store.apply("project.attach", payload).unwrap(), attached);
    assert!(store
        .apply(
            "project.attach",
            json!({"workspaceId":other["id"],"path":dir.path()})
        )
        .is_err());
    assert_eq!(workspace(&store, dir.path(), "Open existing"), attached);
    assert_eq!(
        store
            .apply("session.get", json!({"sessionId":linked["id"]}))
            .unwrap()["workspaceId"],
        attached["id"]
    );
}

#[test]
fn input_answers_close_the_original_request_once_without_resolving_approvals_or_suppliers() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Product");
    let original = managed(&store, &ws, "Claude-like session A");
    let peer = managed(&store, &ws, "Session B");
    let first=store.apply("task.create",json!({"workspaceId":ws["id"],"title":"Product page","participantIds":[original["id"],peer["id"]]})).unwrap();
    let next = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Other work"}),
        )
        .unwrap();
    let mut ask = json!({"taskId":first["id"],"sessionId":original["id"],"target":"YOU","label":"Which logo?"});
    let question = store.apply("input.create", ask.clone()).unwrap();
    assert_eq!(question["target"], "you");
    assert_eq!(question["runId"], original["runId"]);
    ask["target"] = json!("Supplier");
    ask["label"] = json!("Please send a photo.");
    let outside = store.apply("input.create", ask.clone()).unwrap();
    ask["sessionId"] = json!("sample-tests");
    assert!(store.apply("input.create", ask).is_err());
    let status = |s: &Value| {
        store
            .apply(
                "session.status",
                json!({"sessionId":s["id"],"runId":s["runId"],"status":"ready"}),
            )
            .unwrap();
    };
    status(&original);
    status(&peer);
    assert_eq!(store.apply("board.claim", json!({})).unwrap(), Value::Null);
    assert!(rows(
        &store
            .apply("session.inbox", json!({"sessionId":peer["id"]}))
            .unwrap()
    )
    .is_empty());
    store
        .apply(
            "session.attach",
            json!({"sessionId":original["id"],"taskId":first["id"]}),
        )
        .unwrap();
    let approval = store
        .apply(
            "request.open",
            json!({"sessionId":original["id"],"runId":original["runId"],
        "taskId":first["id"],"providerKey":"logo-check","label":"Check the logo"}),
        )
        .unwrap();
    store
        .apply(
            "session.attach",
            json!({"sessionId":original["id"],"taskId":next["id"]}),
        )
        .unwrap();
    assert_eq!(
        store
            .apply("request.get", json!({"id":approval["id"]}))
            .unwrap()["taskId"],
        first["id"]
    );
    let second = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    let arrivals = Arc::new(Barrier::new(2));
    let barrier = arrivals.clone();
    let from_card = json!({"replyTo":question["questionId"],"body":"logo-final.svg"});
    let writer = std::thread::spawn(move || {
        barrier.wait();
        second.apply("message.post", from_card).unwrap()
    });
    arrivals.wait();
    let answer = store
        .apply(
            "input.answer",
            json!({"id":question["id"],"body":"logo-final.svg"}),
        )
        .unwrap();
    assert_eq!(answer, writer.join().unwrap());
    assert_eq!(answer["author"], "You");
    assert_eq!(answer["taskId"], first["id"]);
    assert_eq!(answer["recipientId"], original["id"]);
    assert_eq!(answer["replyTo"], question["questionId"]);
    assert!(store
        .apply(
            "input.answer",
            json!({"id":question["id"],"body":"Different answer"})
        )
        .is_err());
    let thread = store
        .apply("task.thread", json!({"taskId":first["id"]}))
        .unwrap();
    assert_eq!(
        rows(&thread)
            .iter()
            .filter(|m| m["replyTo"] == question["questionId"])
            .count(),
        1
    );
    assert_eq!(thread[0]["inputAnswerId"], answer["id"]);
    assert_eq!(
        store.apply("snapshot", json!({})).unwrap()["inputs"],
        json!([outside])
    );
    assert_eq!(
        store
            .apply("request.get", json!({"id":approval["id"]}))
            .unwrap()["status"],
        "pending"
    );
    assert_eq!(store.apply("board.claim", json!({})).unwrap(), Value::Null);
    store.apply("request.resolve",json!({"sessionId":original["id"],"runId":original["runId"],"providerKey":"logo-check"})).unwrap();
    status(&original);
    let claim = store.apply("board.claim", json!({})).unwrap();
    assert_eq!(claim["messageId"], answer["id"]);
    assert_eq!(claim["sessionId"], original["id"]);
    assert_eq!(claim["runId"], original["runId"]);
    assert_eq!(claim["taskId"], first["id"]);
}

#[test]
fn inputs_stay_with_the_asking_run_while_ordinary_board_replies_reach_the_current_session() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Original project");
    let requester = managed(&store, &ws, "Original session");
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Logo"}),
        )
        .unwrap();
    let question=store.apply("input.create",json!({"taskId":task["id"],"sessionId":requester["id"],"label":"File?","target":"Studio"})).unwrap();
    let normal=store.apply("message.post",json!({"taskId":task["id"],"sessionId":requester["id"],"kind":"question","body":"Any thoughts?"})).unwrap();
    let id = field(&requester, "id");
    store
        .db
        .lock()
        .unwrap()
        .execute(
            "UPDATE sessions SET run_id='replacement',status='ready' WHERE id=?1",
            [id],
        )
        .unwrap();
    assert!(store.apply("input.create",json!({"taskId":task["id"],"sessionId":id,"runId":requester["runId"],"label":"Stale","target":"you"})).is_err());
    let relayed = store
        .apply(
            "input.answer",
            json!({"id":question["id"],"body":"The studio supplied art.svg"}),
        )
        .unwrap();
    assert_eq!(
        store
            .apply("session.inbox", json!({"sessionId":id}))
            .unwrap()[0]["id"],
        relayed["id"]
    );
    assert_eq!(store.apply("board.claim", json!({})).unwrap(), Value::Null);
    let delivery: (String, String) = store
        .db
        .lock()
        .unwrap()
        .query_row(
            "SELECT run_id,state FROM board_deliveries WHERE message_id=?1",
            [field(&relayed, "id")],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(
        delivery,
        (field(&requester, "runId").to_owned(), "inbox".to_owned())
    );
    let board = store
        .apply(
            "message.post",
            json!({"replyTo":normal["id"],"body":"Current feedback."}),
        )
        .unwrap();
    let claim = store.apply("board.claim", json!({})).unwrap();
    assert_eq!(claim["messageId"], board["id"]);
    assert_eq!(claim["runId"], "replacement");
}
