use super::*;

fn set(store: &Store, key: &str, value: &str) {
    store.team("space-secret-set", &json!({"spaceId": "sp1", "keyName": key, "value": value})).unwrap();
}

#[test]
fn secrets_list_get_and_delete_stay_per_space_on_this_device() {
    let (_dir, store) = fresh();
    set(&store, "SPACE_TOOL_KEY", "tool-1");
    set(&store, "CENTURY_RELAY_SECRET", "relay-1");
    store.team("space-secret-set", &json!({"spaceId": "sp2", "keyName": "OTHER", "value": "x"})).unwrap();

    let list = store.team("space-secret-list", &json!({"spaceId": "sp1"})).unwrap();
    let keys: Vec<&str> = list["keys"].as_array().unwrap().iter().map(|k| field(k, "keyName")).collect();
    assert_eq!(keys, ["CENTURY_RELAY_SECRET", "SPACE_TOOL_KEY"]);
    assert!(list["keys"][0]["updatedAt"].as_i64().unwrap() > 0);
    assert!(list["keys"][0].get("value").is_none(), "the list never carries values");

    assert_eq!(
        store.team("space-secret-get", &json!({"spaceId": "sp1", "keyName": "SPACE_TOOL_KEY"})).unwrap(),
        json!({"keyName": "SPACE_TOOL_KEY", "value": "tool-1"})
    );
    assert_eq!(
        store.team("space-secret-get", &json!({"spaceId": "sp1", "keyName": "OTHER"})).unwrap_err(),
        "No secret named OTHER is saved for this Space on this device."
    );
    assert_eq!(
        store.team("space-secret-delete", &json!({"spaceId": "sp1", "keyName": "SPACE_TOOL_KEY"})).unwrap(),
        json!({"deleted": true})
    );
    assert_eq!(
        store.team("space-secret-delete", &json!({"spaceId": "sp1", "keyName": "SPACE_TOOL_KEY"})).unwrap(),
        json!({"deleted": false})
    );
    let left = store.team("space-secret-list", &json!({"spaceId": "sp1"})).unwrap();
    assert_eq!(left["keys"].as_array().unwrap().len(), 1);
    assert_eq!(store.team("space-secret-list", &json!({"spaceId": "none"})).unwrap(), json!({"keys": []}));
    assert!(store.team("space-secret-list", &json!({})).is_err());
}

#[test]
fn forget_unbinds_the_space_archives_its_channel_cards_and_keeps_the_project() {
    let (dir, store) = fresh();
    let folder = dir.path().join("crew-ws");
    std::fs::create_dir_all(&folder).unwrap();
    let ws = workspace(&store, &folder, "Launch Crew");
    let agent = managed(&store, &ws, "Claude-B");
    let general = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "#general · Launch Crew", "participantIds": [agent["id"]]}))
        .unwrap();
    let plain = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Plain card"})).unwrap();
    store
        .team("space-bind-save", &json!({"spaceId": "sp1", "slug": "crew", "name": "Launch Crew", "workspaceId": ws["id"], "localWsPath": folder}))
        .unwrap();
    store
        .team("space-channel-bind", &json!({"spaceId": "sp1", "channelId": "c-general", "localTaskId": general["id"], "roomId": "room-1"}))
        .unwrap();
    set(&store, "SPACE_TOOL_KEY", "tool-1");
    store.db.lock().unwrap()
        .execute(
            "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after)
             VALUES(?1,?2,'room-1','/tmp/invite.json',0,0)",
            params![field(&general, "id"), field(&agent, "id")],
        )
        .unwrap();

    assert_eq!(
        store.team("space-local-rename", &json!({"spaceId": "sp1", "name": "Crew"})).unwrap(),
        json!({"renamed": true})
    );
    assert_eq!(store.team("space-local-get", &json!({"spaceId": "sp1"})).unwrap()["local"]["name"], "Crew");

    let out = store.team("space-forget", &json!({"spaceId": "sp1"})).unwrap();
    assert_eq!(out["workspaceId"], ws["id"]);
    assert_eq!(out["localWsPath"], folder.to_string_lossy().as_ref());
    assert_eq!(out["left"], json!([{"channelId": "c-general", "sessionId": agent["id"]}]));
    assert_eq!(out["closed"], json!([general["id"]]));

    let local = store.team("space-local-get", &json!({"spaceId": "sp1"})).unwrap();
    assert!(local["local"].is_null());
    assert_eq!(local["channels"], json!([]));
    assert_eq!(local["secretKeys"], json!([]));
    let db = store.db.lock().unwrap();
    let links: i64 = db.query_row("SELECT count(*) FROM team_links", [], |r| r.get(0)).unwrap();
    assert_eq!(links, 0);
    drop(db);
    // The project, its cards (the channel card archived) and the agent stay.
    store.apply("workspace.get", json!({"workspaceId": ws["id"]})).unwrap();
    assert!(store.apply("task.get", json!({"taskId": general["id"]})).unwrap()["archivedAt"].is_i64());
    assert!(store.apply("task.get", json!({"taskId": plain["id"]})).unwrap()["archivedAt"].is_null());
    store.apply("session.get", json!({"sessionId": agent["id"]})).unwrap();
    assert!(folder.is_dir());

    // Forgetting again, or a Space this device never had, changes nothing.
    let again = store.team("space-forget", &json!({"spaceId": "sp1"})).unwrap();
    assert!(again["workspaceId"].is_null());
    assert_eq!(again["left"], json!([]));
    assert_eq!(again["closed"], json!([]));
}

#[test]
fn a_key_saved_before_setup_moves_to_the_spaces_own_id() {
    let tmp = tempfile::tempdir().unwrap();
    let store = Store::open(&tmp.path().join("test.sqlite3")).unwrap();
    let set = |space: &str, key: &str, value: &str| store.team("space-secret-set", &json!({"spaceId": space, "keyName": key, "value": value})).unwrap();
    let keys = |space: &str| store.team("space-local-get", &json!({"spaceId": space})).unwrap()["secretKeys"].clone();
    let adopt = |from: &str, to: &str| store.team("space-secret-adopt", &json!({"fromSpaceId": from, "spaceId": to})).unwrap()["moved"].clone();
    set("relay-id", "E2E_KEY", "typed early");
    set("relay-id", "OTHER", "early");
    set("own-id", "OTHER", "mine");
    assert_eq!(adopt("relay-id", "own-id"), json!(2));
    assert_eq!(keys("own-id"), json!(["E2E_KEY", "OTHER"]));
    assert_eq!(keys("relay-id"), json!([]));
    let value: String = store.db.lock().unwrap().query_row("SELECT value FROM local_space_secrets WHERE key_name='OTHER'", [], |r| r.get(0)).unwrap();
    assert_eq!(value, "mine", "a value the Space already has stays");

    // Another Space of this device has that very ID: its keys are never taken.
    let ws = store.apply("workspace.create", json!({"name": "Crew", "path": tmp.path()})).unwrap();
    store.team("space-bind-save", &json!({"spaceId": "legacy", "slug": "crew", "name": "Crew", "workspaceId": ws["id"], "localWsPath": tmp.path()})).unwrap();
    set("legacy", "K", "v");
    assert_eq!(adopt("legacy", "own-id"), json!(0));
    assert_eq!(keys("legacy"), json!(["K"]));
    assert_eq!(adopt("own-id", "own-id"), json!(0));
    assert_eq!(keys("own-id"), json!(["E2E_KEY", "OTHER"]));
}
