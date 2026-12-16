use super::super::tests::Fake;
use super::*;

fn legacy(dir: &Path) -> Store {
    let store = Store::open(&dir.join("board.db")).unwrap();
    store.test_execute("DELETE FROM relay_upgrade", &[]);
    let ws = store
        .apply("workspace.create", json!({"name":"Test","path":dir}))
        .unwrap();
    for id in ["known", "ambiguous", "changed"] {
        store
            .team(
                "space-bind-save",
                &json!({"spaceId":id,"slug":id,"name":id,
            "workspaceId":ws["id"],"localWsPath":dir}),
            )
            .unwrap();
    }
    let session = store
        .apply(
            "session.create",
            json!({"workspaceId":ws["id"],"name":"Member","provider":"Codex","mode":"managed"}),
        )
        .unwrap();
    for (name, url, ca) in [
        ("known", "https://a.example/r/known", "system"),
        ("changed", "https://old.example/r/changed", "system"),
        (
            "lan",
            "https://192.168.1.2:2100",
            "-----BEGIN CERTIFICATE-----",
        ),
    ] {
        let task = store
            .apply("task.create", json!({"workspaceId":ws["id"],"title":name}))
            .unwrap();
        let id = field(&task, "id");
        if name != "lan" {
            store
                .team(
                    "space-channel-bind",
                    &json!({"spaceId":name,"channelId":"general","localTaskId":id,"roomId":name}),
                )
                .unwrap();
        }
        let path = dir.join(format!("{name}.json"));
        std::fs::write(
            &path,
            json!({"taskId":name,"url":url,"ca":ca,"token":"a".repeat(64)}).to_string(),
        )
        .unwrap();
        let db = store.db.lock().unwrap();
        let digest = Sha256::digest(serde_json::to_vec(&json!([url, ca])).unwrap());
        db.execute(
            "INSERT INTO team_rooms VALUES(?1,?2)",
            params![name, &digest[..]],
        )
        .unwrap();
        db.execute(
            "INSERT OR IGNORE INTO task_participants(task_id,session_id) VALUES(?1,?2)",
            params![id, session["id"].as_str()],
        )
        .unwrap();
        db.execute("INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after,after_seq)
           VALUES(?1,?2,?3,?4,0,0,42)",params![id,session["id"].as_str(),name,path.to_str()]).unwrap();
    }
    store
}

fn stage(store: &Store) {
    store
        .team(
            "relay-config-set",
            &json!({"url":"https://a.example","secret":"legacy-value"}),
        )
        .unwrap();
    prepare(&store.db.lock().unwrap(), Some("backup.sqlite")).unwrap();
}

fn info(store: &Store) -> Value {
    store
        .relay_migration("relay.migrationStatus", &json!({}))
        .unwrap()
}

#[test]
fn migration_isolates_mixed_links_and_requires_explicit_confirmation() {
    let dir = tempfile::tempdir().unwrap();
    let store = legacy(dir.path());
    stage(&store);
    let vault = Fake::default();
    finish(&mut store.db.lock().unwrap(), &vault).unwrap();
    let rows = store.relay_profile("relay.list", &json!({})).unwrap();
    let id = field(&rows[0], "id");
    let raw = store.relay_route("route-partitions", &json!({})).unwrap();
    let routes = crate::space_sync::Routes::from_value(&raw);
    let parts = routes.partitions(&[
        ("changed".into(), None),
        ("ambiguous".into(), Some(id.to_owned())),
    ]);
    assert_eq!(parts.len(), 1);
    assert_eq!(parts[0].1.len(), 1);
    assert_eq!(parts[0].1[0].local, "known");
    assert_eq!(vault.read(id).unwrap(), "legacy-value");
    assert_eq!(rows[0]["spaces"][0]["localSpaceId"], "known");
    assert!(store
        .team("relay-config-get", &json!({}))
        .unwrap()
        .is_null());
    assert_eq!(
        store
            .db
            .lock()
            .unwrap()
            .query_row("SELECT count(*) FROM team_relay_config", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        0
    );
    let links = store.team("team-bindings", &json!({})).unwrap();
    assert_eq!(links.as_array().unwrap().len(), 2);
    assert!(links
        .as_array()
        .unwrap()
        .iter()
        .all(|l| l["after"] == 42 && l["hostTask"] != "changed"));
    let status = info(&store);
    assert!(!status.to_string().contains("legacy-value"));
    assert_eq!(status["spaces"][0]["state"], "needs_confirm");
    assert_eq!(status["spaces"][0]["candidateRelayIds"], json!([id]));
    assert_eq!(status["spaces"][1]["reason"], "conflicting_invite");
    let route = |space: &str| store.relay_route("route-space", &json!({"spaceId":space}));
    assert!(route("ambiguous").is_err() && route("changed").is_err());
    assert_eq!(route("known").unwrap()["remoteSpaceId"], "known");
    let confirm = |space: &str| {
        store.relay_migration("relay.confirmSpace", &json!({"spaceId":space,"relayId":id}))
    };
    assert!(confirm("changed").is_err());
    confirm("ambiguous").unwrap();
    assert!(confirm("ambiguous").is_err());
    assert_eq!(route("ambiguous").unwrap()["relayId"], id);
}

#[test]
fn locked_vault_and_interrupted_staging_reuse_one_identity() {
    let dir = tempfile::tempdir().unwrap();
    let store = legacy(dir.path());
    stage(&store);
    let vault = Fake::default();
    vault.locked.set(true);
    finish(&mut store.db.lock().unwrap(), &vault).unwrap();
    assert_eq!(info(&store)["spaces"][0]["reason"], "locked_vault");
    assert_eq!(
        store
            .team("team-bindings", &json!({}))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(store
        .team("relay-config-get", &json!({}))
        .unwrap()
        .is_null());
    assert!(store.team("relay-config-set", &json!({"url":""})).is_err());
    let id: String = store
        .db
        .lock()
        .unwrap()
        .query_row("SELECT profile_id FROM relay_upgrade", [], |r| r.get(0))
        .unwrap();
    vault.locked.set(false);
    vault.write(&id, "legacy-value").unwrap();
    // Crash between the vault write and the SQL commit.
    drop(store);
    let store = Store::open(&dir.path().join("board.db")).unwrap();
    for _ in 0..2 {
        finish(&mut store.db.lock().unwrap(), &vault).unwrap();
    }
    assert_eq!(vault.values.borrow().len(), 1);
    let rows = store.relay_profile("relay.list", &json!({})).unwrap();
    assert_eq!(rows.as_array().unwrap().len(), 1);
    assert_eq!(rows[0]["id"], id);
}

#[test]
fn backup_precedes_version_gate_and_missing_config_stays_offline() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("board.db");
    let old = legacy(dir.path());
    old.test_execute("PRAGMA user_version=4", &[]);
    drop(old);
    let store = Store::open(&path).unwrap();
    assert_eq!(info(&store)["spaces"][0]["reason"], "missing_config");
    let db = store.db.lock().unwrap();
    let name: String = db
        .query_row("SELECT backup FROM relay_upgrade", [], |r| r.get(0))
        .unwrap();
    let backup = Connection::open(dir.path().join(name)).unwrap();
    let version = |conn: &Connection| {
        conn.pragma_query_value(None, "user_version", |r| r.get::<_, i64>(0))
            .unwrap()
    };
    assert_eq!(version(&backup), 4);
    assert!(version(&db) > 4);
    assert_eq!(
        backup
            .query_row("SELECT count(*) FROM team_links", [], |r| r
                .get::<_, i64>(0))
            .unwrap(),
        3
    );
    assert!(!retired(&backup).unwrap());
    drop(db);
    drop(store);
    let reopened = Store::open(&path).unwrap();
    assert_eq!(info(&reopened)["spaces"].as_array().unwrap().len(), 3);
    assert_eq!(
        std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().ends_with(".sqlite"))
            .count(),
        1
    );
}

#[test]
fn fresh_and_relayless_boards_reject_the_singleton() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("board.db");
    let fresh = Store::open(&path).unwrap();
    let reject = |s: &Store| {
        assert_eq!(info(s)["state"], "retired");
        assert!(s
            .team(
                "relay-config-set",
                &json!({"url":"https://x.example","secret":"never"})
            )
            .is_err());
        assert!(s.team("relay-config-get", &json!({})).unwrap().is_null());
    };
    reject(&fresh);
    fresh.test_execute("DELETE FROM relay_upgrade", &[]);
    fresh.test_execute("PRAGMA user_version=4", &[]);
    drop(fresh);
    reject(&Store::open(&path).unwrap());
}

#[test]
fn failed_initialization_does_not_accumulate_backups() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("board.db");
    let store = Store::open(&path).unwrap();
    store.test_execute("DELETE FROM relay_upgrade", &[]);
    store.test_execute(
        "INSERT INTO team_relay_config VALUES(1,'https://a.example','private')",
        &[],
    );
    store.test_execute("CREATE TRIGGER fail_init BEFORE INSERT ON relay_upgrade BEGIN SELECT RAISE(ABORT,'fixture'); END",&[]);
    store.test_execute("PRAGMA user_version=4", &[]);
    drop(store);
    for _ in 0..2 {
        assert!(Store::open(&path).err().unwrap().contains("fixture"));
        assert!(!std::fs::read_dir(dir.path())
            .unwrap()
            .flatten()
            .any(|f| f.file_name().to_string_lossy().ends_with(".sqlite")));
    }
}

#[test]
fn one_bad_space_does_not_block_an_unrelated_room_or_leak_its_secret() {
    let dir = tempfile::tempdir().unwrap();
    let store = legacy(dir.path());
    let room = |id: &str, url: &str| {
        let db = store.db.lock().unwrap();
        let task: String = db
            .query_row("SELECT id FROM tasks WHERE title=?1", [id], |r| r.get(0))
            .unwrap();
        db.execute(
            "INSERT INTO team_relay_rooms VALUES(?1,?2,?3,'admin-private',1)",
            params![task, id, url],
        )
        .unwrap();
    };
    let ws: String = store
        .db
        .lock()
        .unwrap()
        .query_row("SELECT workspace_id FROM local_spaces LIMIT 1", [], |r| {
            r.get(0)
        })
        .unwrap();
    for name in ["match", "conflict"] {
        store
            .apply("task.create", json!({"workspaceId":ws,"title":name}))
            .unwrap();
    }
    room("match", "https://a.example/r/match");
    room("conflict", "https://b.example/r/conflict");
    stage(&store);
    let secret = "ก่อน migration";
    store.test_execute("UPDATE team_relay_config SET secret=?1", &[secret]);
    store.test_execute("CREATE TRIGGER fail_bind BEFORE INSERT ON relay_profile_refs WHEN NEW.kind='space' BEGIN SELECT RAISE(ABORT,'fixture'); END",&[]);
    let vault = Fake::default();
    finish(&mut store.db.lock().unwrap(), &vault).unwrap();
    let status = info(&store);
    assert_eq!(status["rooms"].as_array().unwrap().len(), 1);
    assert_eq!(status["rooms"][0]["title"], "conflict");
    assert_eq!(status["rooms"][0]["reason"], "conflicting_invite");
    assert!(!status.to_string().contains("private"));
    assert_eq!(status["spaces"][2]["reason"], "conflicting_invite");
    let profiles = store.relay_profile("relay.list", &json!({})).unwrap();
    assert_eq!(vault.read(field(&profiles[0], "id")).unwrap(), secret);
    let db = store.db.lock().unwrap();
    assert!(db
        .prepare("SELECT 1 FROM local_spaces WHERE space_id='known' AND relay_id IS NULL")
        .unwrap()
        .exists([])
        .unwrap());
    assert!(db
        .prepare("SELECT 1 FROM relay_profile_refs WHERE kind='room' AND label='match'")
        .unwrap()
        .exists([])
        .unwrap());
}

#[test]
fn upgrade_refuses_active_old_client_and_future_versions() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("board.db");
    let old = Store::open(&path).unwrap();
    old.test_execute("PRAGMA user_version=4", &[]);
    let alias = dir.path().join("another");
    std::fs::create_dir(&alias).unwrap();
    let alias = alias.join("..").join("board.db");
    let other = Connection::open(&alias).unwrap();
    other.busy_timeout(Duration::from_millis(20)).unwrap();
    assert!(backup(&other, &alias).is_err());
    drop(other);
    old.test_execute("PRAGMA user_version=6", &[]);
    drop(old);
    assert!(Store::open(&path).err().unwrap().contains("newer"));
}
