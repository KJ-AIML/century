use super::*;

fn trigger_exists(store: &Store, name: &str) -> bool {
    store.db.lock().unwrap()
        .query_row("SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='trigger' AND name=?1)", [name], |r| r.get(0))
        .unwrap()
}

#[test]
fn reopening_the_board_leaves_its_schema_alone_and_repairs_changed_triggers() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("century.sqlite3");
    let schema = |s: &Store| s.db.lock().unwrap().pragma_query_value(None, "schema_version", |r| r.get::<_, i64>(0)).unwrap();
    let store = Store::open(&path).unwrap();
    let trigger = store.db.lock().unwrap()
        .query_row("SELECT name FROM sqlite_master WHERE type='trigger' AND name LIKE 'search_%' LIMIT 1", [], |r| r.get::<_, String>(0))
        .unwrap();
    let before = schema(&store);
    drop(store);
    // Every century-board call opens the board: that must not rewrite the schema, or the
    // app's connection re-prepares all of its statements each time.
    let store = Store::open(&path).unwrap();
    assert_eq!(schema(&store), before, "a second open changes no table, index or trigger");
    store.db.lock().unwrap().execute_batch(&format!("DROP TRIGGER {trigger}")).unwrap();
    drop(store);
    let store = Store::open(&path).unwrap();
    assert!(trigger_exists(&store, &trigger), "a missing or different trigger is still recreated");
}

#[test]
fn archived_cards_are_scoped_to_the_requested_board() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Archive scope");
    let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Old card"})).unwrap();
    store.apply("task.archive", json!({"taskId": task["id"], "archived": true})).unwrap();
    let ids = |p: Value| -> Vec<Value> {
        store.apply("snapshot", p).unwrap()["archivedTasks"].as_array().unwrap().iter().map(|t| t["id"].clone()).collect()
    };
    assert_eq!(ids(json!({})), vec![task["id"].clone()], "callers without the option keep every archived card");
    assert_eq!(ids(json!({"archivedWorkspace": ws["id"]})), vec![task["id"].clone()]);
    assert!(ids(json!({"archivedWorkspace": "sample"})).is_empty());
    assert!(ids(json!({"archivedWorkspace": false})).is_empty());
}

#[test]
fn log_bins_cover_only_the_last_hour_of_the_newest_log() {
    let (_dir, store) = fresh();
    let session = store.db.lock().unwrap()
        .query_row("SELECT id FROM sessions WHERE workspace_id='sample' LIMIT 1", [], |r| r.get::<_, String>(0))
        .unwrap();
    let newest: i64 = store.db.lock().unwrap()
        .query_row("SELECT max(l.created_at) FROM logs l JOIN sessions s ON s.id=l.session_id WHERE s.workspace_id='sample'", [], |r| r.get(0))
        .unwrap();
    let last = newest / 300_000 * 300_000;
    {
        let db = store.db.lock().unwrap();
        // Inside the window (its first bucket) and just outside it.
        db.execute("INSERT INTO logs(session_id,role,body,created_at) VALUES(?1,'out','in',?2)", params![session, last - 3_300_000]).unwrap();
        db.execute("INSERT INTO logs(session_id,role,body,created_at) VALUES(?1,'out','old',?2)", params![session, last - 3_300_001]).unwrap();
    }
    let bins = store.apply("snapshot", json!({"signalWorkspace": "sample"})).unwrap()["signalLogBins"].clone();
    let starts: Vec<i64> = bins.as_array().unwrap().iter().map(|b| b["bucketStart"].as_i64().unwrap()).collect();
    assert!(starts.contains(&(last - 3_300_000)));
    assert!(starts.iter().all(|s| *s >= last - 3_300_000));
    assert_eq!(bins.as_array().unwrap().iter().map(|b| b["count"].as_i64().unwrap()).sum::<i64>(), 5);
}

#[test]
fn board_rev_moves_with_own_writes_other_connections_expiry_and_missing_folders() {
    let (dir, store) = fresh();
    let folder = dir.path().join("project");
    std::fs::create_dir(&folder).unwrap();
    let ws = workspace(&store, &folder, "Rev");
    let rev = || store.board_rev().unwrap();
    let start = rev();
    // Reads (the window's own refresh) leave it alone.
    store.apply("snapshot", json!({})).unwrap();
    store.apply("task.thread", json!({"taskId": "sample-retry", "limit": 5})).unwrap();
    assert_eq!(rev(), start, "a read is not a change");
    // A write through this same connection: data_version alone would not see it.
    let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Gate"})).unwrap();
    let after_own = rev();
    assert_ne!(after_own, start, "the app's own write moves the rev");
    assert_eq!(rev(), after_own, "and it then holds still");
    // Another connection (century-board) commits.
    let other = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    other.apply("message.post", json!({"taskId": task["id"], "kind": "note", "body": "from the CLI"})).unwrap();
    let after_other = rev();
    assert_ne!(after_other, after_own, "another connection's commit moves the rev");
    // An agent on call whose wait runs out: no write, the snapshot's `listening` still changes.
    let session = store.db.lock().unwrap()
        .query_row("SELECT id FROM sessions WHERE workspace_id='sample' LIMIT 1", [], |r| r.get::<_, String>(0))
        .unwrap();
    store.db.lock().unwrap()
        .execute("INSERT OR REPLACE INTO session_listening(session_id,started_at,until) VALUES(?1,?2,?3)",
            params![session, now(), now() + 300])
        .unwrap();
    let listening = rev();
    assert_eq!(rev(), listening);
    std::thread::sleep(Duration::from_millis(400));
    assert_ne!(rev(), listening, "an expired wait moves the rev");
    // A project folder removed on disk (`missing` in the snapshot).
    let before_missing = rev();
    std::fs::remove_dir(&folder).unwrap();
    assert_ne!(rev(), before_missing, "a missing folder moves the rev");
}
