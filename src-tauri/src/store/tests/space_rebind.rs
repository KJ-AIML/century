use super::*;

/// Device state after an onboarding into folder X: the #general and #dev cards live in X's
/// workspace, `local` is linked to #general's room, and `molt` (Windows) is mirrored from it.
fn onboarded_in_x(store: &Store, root: &Path) -> (Value, Value, Value, Value, Value) {
    std::fs::create_dir_all(root.join("x")).unwrap();
    std::fs::create_dir_all(root.join("y")).unwrap();
    let wx = workspace(store, &root.join("x"), "Space X");
    let wy = workspace(store, &root.join("y"), "Space Y");
    let local = managed(store, &wx, "Claude-R");
    let general = store
        .apply(
            "task.create",
            json!({"workspaceId":wx["id"],"title":"#general","participantIds":[local["id"]]}),
        )
        .unwrap();
    let dev = store
        .apply(
            "task.create",
            json!({"workspaceId":wx["id"],"title":"#dev"}),
        )
        .unwrap();
    for (ch, task, room) in [
        ("general", &general, "room-general"),
        ("dev", &dev, "room-dev"),
    ] {
        store
            .team(
                "space-channel-bind",
                &json!({"spaceId":"sp","channelId":ch,"localTaskId":task["id"],"roomId":room}),
            )
            .unwrap();
    }
    {
        let db = store.db.lock().unwrap();
        db.execute(
            "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after)
             VALUES(?1,?2,'room-general','/tmp/invite.json',0,0)",
            params![field(&general, "id"), field(&local, "id")],
        )
        .unwrap();
        db.execute(
            "INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at)
             VALUES('molt',?1,'Molt','Codex','linked','waiting','r','KJ-WIN',1)",
            [field(&wx, "id")],
        )
        .unwrap();
        db.execute(
            "INSERT INTO team_proxies(id,host_task,device,platform,last_seen) VALUES('molt','room-dev','KJ-WIN','win32',42)",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO task_participants(task_id,session_id) VALUES(?1,'molt')",
            [field(&general, "id")],
        )
        .unwrap();
    }
    (wx, wy, local, general, dev)
}

fn bound_tasks(store: &Store) -> Vec<String> {
    store
        .team("space-local-get", &json!({"spaceId":"sp"}))
        .unwrap()["channels"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["localTaskId"].as_str().unwrap().to_owned())
        .collect()
}

#[test]
fn rebinding_to_the_same_workspace_changes_nothing() {
    let (dir, store) = fresh();
    let (wx, _, _, general, dev) = onboarded_in_x(&store, dir.path());
    let out = store
        .team(
            "space-rebind",
            &json!({"spaceId":"sp","workspaceId":wx["id"],"anchorRoomId":"room-general"}),
        )
        .unwrap();
    assert_eq!(out, json!({"rebound": [], "left": []}));
    let mut tasks = bound_tasks(&store);
    tasks.sort();
    let mut want = vec![
        field(&general, "id").to_owned(),
        field(&dev, "id").to_owned(),
    ];
    want.sort();
    assert_eq!(tasks, want);
    assert_eq!(
        store
            .team("team-bindings", &json!({}))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn rebinding_to_another_folder_moves_the_channel_cards_with_their_history() {
    let (dir, store) = fresh();
    let (wx, wy, local, general, dev) = onboarded_in_x(&store, dir.path());
    store
        .apply(
            "message.post",
            json!({"taskId":general["id"],"kind":"note","body":"Pinned Space Brief"}),
        )
        .unwrap();
    let out = store
        .team(
            "space-rebind",
            &json!({"spaceId":"sp","workspaceId":wy["id"],"anchorRoomId":"room-general"}),
        )
        .unwrap();
    assert_eq!(out["rebound"], json!(["dev", "general"]));
    // This device's own agent was linked to #general: the caller tells the relay it left.
    assert_eq!(
        out["left"],
        json!([{"channelId":"general","sessionId":local["id"],"roomId":"room-general"}])
    );
    assert!(store
        .team("team-bindings", &json!({}))
        .unwrap()
        .as_array()
        .unwrap()
        .is_empty());
    // Same cards, same bindings, now in the new workspace with their messages.
    let mut tasks = bound_tasks(&store);
    tasks.sort();
    let mut want = vec![
        field(&general, "id").to_owned(),
        field(&dev, "id").to_owned(),
    ];
    want.sort();
    assert_eq!(tasks, want);
    let snap = store.apply("snapshot", json!({})).unwrap();
    for id in &want {
        let task = snap["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["id"] == id.as_str())
            .unwrap();
        assert_eq!(task["workspaceId"], wy["id"]);
    }
    let thread = store
        .apply("task.thread", json!({"taskId":general["id"]}))
        .unwrap();
    assert_eq!(
        thread.as_array().unwrap().len(),
        1,
        "history moves with the card"
    );
    // The old agent stays in folder X but is no longer a member; the mirrored member moved.
    let members = store
        .apply("task.members", json!({"taskId":general["id"]}))
        .unwrap();
    let ids: Vec<_> = members
        .as_array()
        .unwrap()
        .iter()
        .map(|m| m["id"].clone())
        .collect();
    assert_eq!(ids, [json!("molt")]);
    let agent = store
        .apply("session.get", json!({"sessionId":local["id"]}))
        .unwrap();
    assert_eq!(agent["workspaceId"], wx["id"]);
    let db = store.db.lock().unwrap();
    let (ws, host): (String, String) = db
        .query_row(
            "SELECT s.workspace_id, p.host_task FROM sessions s JOIN team_proxies p ON p.id=s.id WHERE s.id='molt'",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(ws, field(&wy, "id"));
    assert_eq!(host, "room-general");
}

#[test]
fn a_half_onboarding_without_links_is_rebound_too() {
    let (dir, store) = fresh();
    let (_, wy, _, general, _) = onboarded_in_x(&store, dir.path());
    store
        .db
        .lock()
        .unwrap()
        .execute("DELETE FROM team_links", [])
        .unwrap();
    let out = store
        .team(
            "space-rebind",
            &json!({"spaceId":"sp","workspaceId":wy["id"]}),
        )
        .unwrap();
    assert_eq!(out["rebound"].as_array().unwrap().len(), 2);
    assert_eq!(out["left"], json!([]));
    let card = store.apply("task.thread", json!({"taskId":general["id"]}));
    assert!(card.is_ok());
    // Without an anchor room the mirrored member keeps its origin room.
    let host: String = store
        .db
        .lock()
        .unwrap()
        .query_row(
            "SELECT host_task FROM team_proxies WHERE id='molt'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(host, "room-dev");
}

#[test]
fn space_channel_lookup_unlink_and_forget() {
    let (dir, store) = fresh();
    let (_, _, local, general, _) = onboarded_in_x(&store, dir.path());
    let found = store
        .team("space-channel-of-task", &json!({"taskId":general["id"]}))
        .unwrap();
    assert_eq!(
        found,
        json!({"spaceId":"sp","channelId":"general","roomId":"room-general","localTaskId":general["id"]})
    );
    assert_eq!(
        store
            .team("space-channel-of-task", &json!({"taskId":"nope"}))
            .unwrap(),
        Value::Null
    );
    let bound = store
        .team(
            "space-channel-task",
            &json!({"spaceId":"sp","channelId":"general"}),
        )
        .unwrap();
    assert_eq!(bound["localTaskId"], general["id"]);

    // Leaving: the local link is dropped so the sync loop stops and a re-join re-enrolls.
    store
        .team(
            "space-channel-unlink",
            &json!({"taskId":general["id"],"sessionId":local["id"]}),
        )
        .unwrap();
    assert!(store
        .team("team-bindings", &json!({}))
        .unwrap()
        .as_array()
        .unwrap()
        .is_empty());

    // Forgetting a mirrored member takes it off the card; a local session is refused.
    let out = store
        .team(
            "space-channel-forget",
            &json!({"taskId":general["id"],"sessionId":"molt"}),
        )
        .unwrap();
    assert_eq!(out, json!({"forgotten": true}));
    assert!(store
        .team(
            "space-channel-forget",
            &json!({"taskId":general["id"],"sessionId":local["id"]}),
        )
        .is_err());
}

/// QA play O2: the background presence heartbeat lists every Space this device is set up in.
#[test]
fn space_local_ids_lists_every_set_up_space() {
    let (dir, store) = fresh();
    assert_eq!(store.team("space-local-ids", &json!({})).unwrap(), json!([]));
    std::fs::create_dir_all(dir.path().join("x")).unwrap();
    let wx = workspace(&store, &dir.path().join("x"), "Space X");
    for id in ["sp-b", "sp-a"] {
        store
            .team(
                "space-bind-save",
                &json!({"spaceId":id,"slug":id,"name":id,"workspaceId":wx["id"],"localWsPath":dir.path().join("x")}),
            )
            .unwrap();
    }
    assert_eq!(
        store.team("space-local-ids", &json!({})).unwrap(),
        json!(["sp-a", "sp-b"])
    );
}
