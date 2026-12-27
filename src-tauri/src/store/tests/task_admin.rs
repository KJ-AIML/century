use super::*;

fn ids(snapshot: &Value, key: &str) -> Vec<String> {
    snapshot[key]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| field(t, "id").to_owned())
        .collect()
}

fn count(store: &Store, sql: &str, id: &str) -> i64 {
    store.db.lock().unwrap().query_row(sql, [id], |r| r.get(0)).unwrap()
}

fn search_ids(store: &Store, q: &str) -> Vec<String> {
    store.apply("search.query", json!({"q": q}))
        .unwrap()["results"]
        .as_array()
        .unwrap()
        .iter()
        .map(|r| format!("{}:{}", field(r, "kind"), r["taskId"].as_str().unwrap_or(field(r, "id"))))
        .collect()
}

fn set_status(store: &Store, session: &Value, status: &str) {
    store.db.lock().unwrap()
        .execute("UPDATE sessions SET status=?2 WHERE id=?1", params![field(session, "id"), status])
        .unwrap();
}

#[test]
fn archive_hides_a_card_everywhere_and_restores_it_with_its_history() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Archive Lab");
    let agent = managed(&store, &ws, "Thor");
    let task = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "Stray zebracard", "participantIds": [agent["id"]]}))
        .unwrap();
    let id = field(&task, "id").to_owned();
    store.apply("message.post", json!({"taskId": id, "body": "zebrafinding kept"})).unwrap();
    store.apply("step.add", json!({"taskId": id, "title": "Check"})).unwrap();
    assert_eq!(search_ids(&store, "zebracard"), vec![format!("task:{id}")]);

    let archived = store.apply("task.archive", json!({"taskId": id, "archived": true})).unwrap();
    assert!(archived["archivedAt"].as_i64().is_some());
    let snap = store.apply("snapshot", json!({"signalWorkspace": ws["id"]})).unwrap();
    assert!(!ids(&snap, "tasks").contains(&id));
    assert_eq!(ids(&snap, "archivedTasks"), vec![id.clone()]);
    assert!(snap["messages"].as_array().unwrap().iter().all(|m| m["taskId"] != id.as_str()));
    assert!(snap["overviewMessages"].as_array().unwrap().iter().all(|m| m["taskId"] != id.as_str()));
    assert!(search_ids(&store, "zebracard").is_empty());
    assert!(search_ids(&store, "zebrafinding").is_empty());
    // Everything is kept and still readable by ID.
    assert_eq!(store.apply("task.thread", json!({"taskId": id})).unwrap().as_array().unwrap().len(), 1);
    assert_eq!(store.apply("task.steps", json!({"taskId": id})).unwrap()["steps"].as_array().map_or(1, Vec::len), 1);
    assert_eq!(members_on(&store, &task), vec![field(&agent, "id").to_owned()]);
    // Archiving twice keeps the first time.
    let again = store.apply("task.archive", json!({"taskId": id, "archived": true})).unwrap();
    assert_eq!(again["archivedAt"], archived["archivedAt"]);

    let restored = store.apply("task.archive", json!({"taskId": id, "archived": false})).unwrap();
    assert!(restored["archivedAt"].is_null());
    let snap = store.apply("snapshot", json!({})).unwrap();
    assert!(ids(&snap, "tasks").contains(&id));
    assert!(ids(&snap, "archivedTasks").is_empty());
    assert_eq!(search_ids(&store, "zebrafinding"), vec![format!("message:{id}")]);

    assert!(store.apply("task.archive", json!({"taskId": id})).is_err());
    assert!(store.apply("task.archive", json!({"taskId": "missing", "archived": true})).is_err());
}

#[test]
fn delete_removes_every_dependent_row_in_one_transaction() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Delete Lab");
    let agent = managed(&store, &ws, "Thor");
    let keep = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Keeper"})).unwrap();
    let task = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "Duplicate quokkacard", "participantIds": [agent["id"]]}))
        .unwrap();
    let id = field(&task, "id").to_owned();
    set_status(&store, &agent, "working");
    let question = store
        .apply("message.post", json!({"taskId": id, "sessionId": agent["id"], "kind": "question", "body": "quokka question?"}))
        .unwrap();
    store.apply("message.post", json!({"taskId": id, "replyTo": question["id"], "body": "quokka answer"})).unwrap();
    store.apply("message.post", json!({"taskId": id, "recipientId": agent["id"], "body": "quokka direct"})).unwrap();
    store.apply("step.add", json!({"taskId": id, "title": "Step"})).unwrap();
    let approval = store
        .apply("request.open", json!({"sessionId": agent["id"], "runId": agent["runId"], "providerKey": "k",
            "label": "Run", "detail": "d", "taskId": id}))
        .unwrap();
    store.apply("unread.counts", json!({"taskIds": [id]})).unwrap();
    {
        let db = store.db.lock().unwrap();
        db.execute("UPDATE sessions SET task_id=?1 WHERE id=?2", params![id, field(&agent, "id")]).unwrap();
        db.execute(
            "INSERT INTO handoffs(id,task_id,session_id,run_id,message_id,context,delivery,updated_at)
             VALUES('h',?1,?2,'r',?3,'ctx','sent',1)",
            params![id, field(&agent, "id"), field(&question, "id")],
        )
        .unwrap();
        db.execute("INSERT INTO ideas(id,title,created_at,assigned_task_id) VALUES('idea','Idea',1,?1)", [&id]).unwrap();
        db.execute(
            "INSERT INTO provider_task_plans(session_id,task_id,run_id,turn_id,ordinal,steps,at) VALUES(?1,?2,'r','t',1,'[]',1)",
            params![field(&agent, "id"), id],
        )
        .unwrap();
    }

    assert_eq!(store.apply("task.delete", json!({"taskId": id})).unwrap_err(), crate::store::task_admin::RUNNING);
    set_status(&store, &agent, "ready");
    assert_eq!(store.apply("task.delete", json!({"taskId": id})).unwrap_err(), crate::store::task_admin::OPEN_REQUEST);
    store.db.lock().unwrap()
        .execute("UPDATE requests SET status='resolved' WHERE id=?1", [field(&approval, "id")])
        .unwrap();
    // A refused delete changed nothing (the approval's request card is a post too).
    assert_eq!(count(&store, "SELECT count(*) FROM messages WHERE task_id=?1", &id), 4);

    assert_eq!(store.apply("task.delete", json!({"taskId": id})).unwrap(), json!({"id": id, "deleted": true}));
    for sql in [
        "SELECT count(*) FROM tasks WHERE id=?1",
        "SELECT count(*) FROM messages WHERE task_id=?1",
        "SELECT count(*) FROM task_participants WHERE task_id=?1",
        "SELECT count(*) FROM card_steps WHERE task_id=?1",
        "SELECT count(*) FROM requests WHERE task_id=?1",
        "SELECT count(*) FROM handoffs WHERE task_id=?1",
        "SELECT count(*) FROM provider_task_plans WHERE task_id=?1",
        "SELECT count(*) FROM ideas WHERE assigned_task_id=?1",
        "SELECT count(*) FROM read_marks WHERE task_id=?1",
        "SELECT count(*) FROM named_posts WHERE task_id=?1",
        "SELECT count(*) FROM sessions WHERE task_id=?1",
        "SELECT count(*) FROM search_docs WHERE ref=?1",
    ] {
        assert_eq!(count(&store, sql, &id), 0, "{sql}");
    }
    assert!(search_ids(&store, "quokka").is_empty());
    assert!(store.db.lock().unwrap().prepare("PRAGMA foreign_key_check").unwrap().query([]).unwrap().next().unwrap().is_none());
    // The other card, the session and its history elsewhere are untouched.
    store.apply("task.get", json!({"taskId": keep["id"]})).unwrap();
    store.apply("session.get", json!({"sessionId": agent["id"]})).unwrap();
    assert!(store.apply("task.delete", json!({"taskId": id})).is_err());
}

#[test]
fn delete_refuses_space_channel_and_sample_cards_but_archive_works() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Space Lab");
    let channel = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "#dev-macos-win · MIB"})).unwrap();
    store
        .team("space-channel-bind", &json!({"spaceId": "sp", "channelId": "ch", "localTaskId": channel["id"], "roomId": "room"}))
        .unwrap();
    assert_eq!(store.apply("task.delete", json!({"taskId": channel["id"]})).unwrap_err(), crate::store::task_admin::LINKED);
    store.apply("task.archive", json!({"taskId": channel["id"], "archived": true})).unwrap();
    store.apply("task.get", json!({"taskId": channel["id"]})).unwrap();

    assert_eq!(store.apply("task.delete", json!({"taskId": "sample-retry"})).unwrap_err(), crate::store::task_admin::SAMPLE);
}

#[test]
fn archived_at_is_added_to_an_existing_board() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("century.sqlite3");
    let task = {
        let store = Store::open(&path).unwrap();
        let ws = workspace(&store, dir.path(), "Old");
        let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Old card"})).unwrap();
        // A board from before the column has none of what was later built on it (card_cost.sql) either.
        store.db.lock().unwrap().execute_batch(
            "DROP TRIGGER card_hold_join; DROP TRIGGER card_hold_move; DROP VIEW active_card_holders;
             ALTER TABLE tasks DROP COLUMN archived_at").unwrap();
        task
    };
    let store = Store::open(&path).unwrap();
    let snap = store.apply("snapshot", json!({})).unwrap();
    assert!(ids(&snap, "tasks").contains(&field(&task, "id").to_owned()));
    store.apply("task.archive", json!({"taskId": task["id"], "archived": true})).unwrap();
    drop(store);
    let store = Store::open(&path).unwrap();
    let snap = store.apply("snapshot", json!({})).unwrap();
    assert_eq!(ids(&snap, "archivedTasks"), vec![field(&task, "id").to_owned()]);
}

fn proxy(store: &Store, ws: &Value, task: &Value, id: &str) {
    let db = store.db.lock().unwrap();
    db.execute(
        "INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at)
         VALUES(?1,?2,'Codex-MI','Codex','linked','offline','r','KJ-Air',1)",
        params![id, field(ws, "id")],
    )
    .unwrap();
    db.execute("INSERT INTO team_proxies(id,host_task,device,platform,last_seen) VALUES(?1,'room','KJ-Air','darwin',5)", [id])
        .unwrap();
    db.execute("INSERT INTO task_participants(task_id,session_id) VALUES(?1,?2)", params![field(task, "id"), id]).unwrap();
}

fn listed(store: &Store, id: &str) -> bool {
    ids(&store.apply("snapshot", json!({})).unwrap(), "sessions").contains(&id.to_owned())
}

#[test]
fn a_remote_agent_leaves_the_agent_lists_with_its_last_channel() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Proxy Lab");
    let local = managed(&store, &ws, "Thor");
    let a = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "#a"})).unwrap();
    let b = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "#b"})).unwrap();
    proxy(&store, &ws, &a, "remote");
    store.db.lock().unwrap()
        .execute("INSERT INTO task_participants(task_id,session_id) VALUES(?1,'remote')", [field(&b, "id")])
        .unwrap();
    let said = store
        .apply("message.post", json!({"taskId": a["id"], "sessionId": "remote", "author": "Codex-MI", "body": "from afar"}))
        .unwrap();
    store
        .team("space-channel-bind", &json!({"spaceId": "sp", "channelId": "ch", "localTaskId": a["id"], "roomId": "room"}))
        .unwrap();

    store.team("space-channel-forget", &json!({"taskId": a["id"], "sessionId": "remote"})).unwrap();
    assert!(listed(&store, "remote"), "still a member of #b");
    store.apply("task.participate", json!({"taskId": b["id"], "sessionId": "remote", "joined": false})).unwrap();
    assert!(!listed(&store, "remote"));
    assert_eq!(count(&store, "SELECT count(*) FROM team_proxies WHERE id=?1 AND last_seen=0", "remote"), 1);
    // Posts keep their author and their reference.
    let thread = store.apply("task.thread", json!({"taskId": a["id"]})).unwrap();
    let post = thread.as_array().unwrap().iter().find(|m| m["id"] == said["id"]).unwrap();
    assert_eq!(post["author"], "Codex-MI");
    assert_eq!(post["sessionId"], "remote");
    // A local session without cards is never removed.
    store.apply("task.participate", json!({"taskId": a["id"], "sessionId": local["id"], "joined": false})).unwrap();
    assert!(listed(&store, field(&local, "id")));
}

#[test]
fn opening_the_board_retires_orphan_proxies_left_by_earlier_builds() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("century.sqlite3");
    let (local, kept) = {
        let store = Store::open(&path).unwrap();
        let ws = workspace(&store, dir.path(), "Old");
        let local = managed(&store, &ws, "Thor");
        let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "#general"})).unwrap();
        proxy(&store, &ws, &task, "orphan");
        proxy(&store, &ws, &task, "kept");
        store.db.lock().unwrap().execute("DELETE FROM task_participants WHERE session_id='orphan'", []).unwrap();
        assert!(listed(&store, "orphan"));
        (field(&local, "id").to_owned(), "kept")
    };
    let store = Store::open(&path).unwrap();
    assert!(!listed(&store, "orphan"));
    assert!(listed(&store, kept));
    assert!(listed(&store, &local));
}

#[test]
fn a_retired_proxy_comes_back_when_a_room_lists_it_again() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Proxy Lab");
    let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "#a"})).unwrap();
    proxy(&store, &ws, &task, "remote");
    store.apply("task.participate", json!({"taskId": task["id"], "sessionId": "remote", "joined": false})).unwrap();
    assert!(!listed(&store, "remote"));
    {
        let db = store.db.lock().unwrap();
        team_mirror::sync_roster(&db, field(&task, "id"), "room", field(&ws, "id"),
            &[json!({"id": "remote", "name": "Codex-MI", "provider": "Codex", "device": "KJ-Air"})]).unwrap();
    }
    assert!(listed(&store, "remote"));
    assert_eq!(members_on(&store, &task), vec!["remote".to_owned()]);
}

#[test]
fn thread_pages_return_the_newest_posts_oldest_first() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Paging Lab");
    let task = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "Long channel"}))
        .unwrap();
    for n in 0..30 {
        store
            .apply("message.post", json!({"taskId": task["id"], "body": format!("Post {n}")}))
            .unwrap();
    }
    let bodies = |v: Value| v.as_array().unwrap().iter().map(|m| field(m, "body").to_owned()).collect::<Vec<_>>();
    let seqs = |v: &Value| v.as_array().unwrap().iter().map(|m| m["seq"].as_i64().unwrap()).collect::<Vec<_>>();
    let full = store.apply("task.thread", json!({"taskId": task["id"]})).unwrap();
    assert_eq!(full.as_array().unwrap().len(), 30, "no paging arguments: the whole thread");
    let page = store.apply("task.thread", json!({"taskId": task["id"], "limit": 10})).unwrap();
    assert_eq!(bodies(page.clone()), (20..30).map(|n| format!("Post {n}")).collect::<Vec<_>>());
    let first = seqs(&page)[0];
    let earlier = store
        .apply("task.thread", json!({"taskId": task["id"], "limit": 10, "beforeSeq": first}))
        .unwrap();
    assert_eq!(bodies(earlier), (10..20).map(|n| format!("Post {n}")).collect::<Vec<_>>());
    let rest = store.apply("task.thread", json!({"taskId": task["id"], "beforeSeq": first})).unwrap();
    assert_eq!(rest.as_array().unwrap().len(), 20, "beforeSeq alone: everything older");
    assert_eq!(seqs(&full)[20..], seqs(&page)[..]);
}
