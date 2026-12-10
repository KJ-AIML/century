use super::*;

#[test]
fn bound_channel_cards_follow_a_rename_and_nothing_else_changes() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "launch-crew-ws");
    let card = |title: &str| {
        store
            .apply("task.create", json!({"workspaceId":ws["id"],"title":title}))
            .unwrap()
    };
    let general = card("#general · Launch Crew");
    let dev = card("#dev · Launch Crew");
    let custom = card("Release notes");
    for (channel, task) in [("c-general", &general), ("c-dev", &dev), ("c-custom", &custom)] {
        store
            .team(
                "space-channel-bind",
                &json!({"spaceId":"sp","channelId":channel,"localTaskId":task["id"],"roomId":"room"}),
            )
            .unwrap();
    }
    let title = |task: &Value| {
        store.apply("task.get", json!({"taskId":task["id"]})).unwrap()["title"]
            .as_str()
            .unwrap()
            .to_owned()
    };

    let res = store
        .team(
            "space-channel-titles",
            &json!({"spaceId":"sp","titles":[
                {"channelId":"c-general","title":"#general · Launch Crew"},
                {"channelId":"c-dev","title":"#backend · Launch Crew"},
                {"channelId":"c-custom","title":"#custom · Launch Crew"},
                {"channelId":"c-unbound","title":"#ghost · Launch Crew"},
            ]}),
        )
        .unwrap();
    assert_eq!(res["changed"], 1, "only the renamed channel card changes");
    assert_eq!(title(&dev), "#backend · Launch Crew");
    assert_eq!(title(&general), "#general · Launch Crew");
    assert_eq!(title(&custom), "Release notes", "a card that is not a #channel title is left alone");

    // Another Space's binding with the same channel id is not touched.
    let res = store
        .team(
            "space-channel-titles",
            &json!({"spaceId":"other","titles":[{"channelId":"c-dev","title":"#x · Other"}]}),
        )
        .unwrap();
    assert_eq!(res["changed"], 0);
    assert_eq!(title(&dev), "#backend · Launch Crew");
}

/// W3: a channel deleted in its Space closes on this device. Its card leaves the room (no
/// more sync), loses the channel binding and is archived; the conversation stays.
#[test]
fn a_deleted_channel_unlinks_and_archives_its_card_and_keeps_history() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "launch-crew-ws");
    let agent = managed(&store, &ws, "Claude-LC");
    let card = |title: &str| {
        store
            .apply(
                "task.create",
                json!({"workspaceId":ws["id"],"title":title,"participantIds":[agent["id"]]}),
            )
            .unwrap()
    };
    let general = card("#general · Launch Crew");
    let dev = card("#dev · Launch Crew");
    let qa = card("#qa · Launch Crew");
    for (channel, task) in [("c-general", &general), ("c-dev", &dev), ("c-qa", &qa)] {
        store
            .team(
                "space-channel-bind",
                &json!({"spaceId":"sp","channelId":channel,"localTaskId":task["id"],"roomId":format!("room-{channel}")}),
            )
            .unwrap();
        let db = store.db.lock().unwrap();
        db.execute(
            "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after)
             VALUES(?1,?2,?3,'/tmp/invite.json',0,0)",
            params![field(task, "id"), field(&agent, "id"), format!("room-{channel}")],
        )
        .unwrap();
    }
    store
        .apply(
            "message.post",
            json!({"taskId":dev["id"],"sessionId":agent["id"],"kind":"note","body":"keep me"}),
        )
        .unwrap();
    let links = |task: &Value| -> i64 {
        let db = store.db.lock().unwrap();
        db.query_row("SELECT count(*) FROM team_links WHERE task_id=?1", [field(task, "id")], |r| r.get(0))
            .unwrap()
    };
    let archived = |task: &Value| {
        !store.apply("task.get", json!({"taskId":task["id"]})).unwrap()["archivedAt"].is_null()
    };

    // The room answered "channel deleted" (410) to a sync of #dev.
    let closed = store
        .team("space-channel-closed", &json!({"taskId":dev["id"]}))
        .unwrap();
    assert_eq!(closed["closed"], json!([dev["id"]]));
    assert_eq!(links(&dev), 0, "no more sync for the deleted channel");
    assert!(archived(&dev));
    assert!(store
        .team("space-channel-task", &json!({"spaceId":"sp","channelId":"c-dev"}))
        .unwrap()
        .is_null());
    let history = store.apply("task.thread", json!({"taskId":dev["id"]})).unwrap();
    assert!(history.to_string().contains("keep me"), "history stays: {history}");
    assert_eq!(links(&general), 1);
    assert!(!archived(&general));

    // A Space detail without #qa (deleted on another device, or on an older relay).
    let closed = store
        .team(
            "space-channel-closed",
            &json!({"spaceId":"sp","liveChannelIds":["c-general"]}),
        )
        .unwrap();
    assert_eq!(closed["closed"], json!([qa["id"]]));
    assert!(archived(&qa));
    assert_eq!(links(&qa), 0);
    assert_eq!(links(&general), 1, "a live channel is untouched");

    // Idempotent, and an empty live list (a broken detail) closes nothing.
    let again = store
        .team("space-channel-closed", &json!({"spaceId":"sp","liveChannelIds":[]}))
        .unwrap();
    assert_eq!(again["closed"], json!([]));
    assert!(!archived(&general));
    // The deleting device closes its own card by channel id.
    let own = store
        .team("space-channel-closed", &json!({"spaceId":"sp","channelId":"c-general"}))
        .unwrap();
    assert_eq!(own["closed"], json!([general["id"]]));
}

/// W3: agents read channel messages through the CLI. The relay's edit / delete overlay is
/// kept locally per message and applied to `task.context` and to rows passed through
/// `space-message-overlay` (thread, inbox): edited text, or "[deleted]".
#[test]
fn the_edit_and_delete_overlay_reaches_agent_reads() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "launch-crew-ws");
    let agent = managed(&store, &ws, "Claude-LC");
    let card = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"#general · Launch Crew","participantIds":[agent["id"]]}),
        )
        .unwrap();
    store
        .team(
            "space-channel-bind",
            &json!({"spaceId":"sp","channelId":"c-general","localTaskId":card["id"],"roomId":"room"}),
        )
        .unwrap();
    let post = |kind: &str, body: &str| {
        store
            .apply(
                "message.post",
                json!({"taskId":card["id"],"sessionId":agent["id"],"kind":kind,"body":body}),
            )
            .unwrap()
    };
    let (a, b, c) = (post("result", "Deploy at 5pm"), post("note", "secret typo"), post("note", "pinned only"));

    let cursor = store
        .team("space-message-meta-cursor", &json!({"taskId":card["id"]}))
        .unwrap();
    assert_eq!(cursor, json!({"spaceId":"sp","channelId":"c-general","rev":0}));
    store
        .team(
            "space-message-meta-import",
            &json!({"spaceId":"sp","channelId":"c-general","meta":[
                {"messageId":a["id"],"body":"Deploy at 6pm","editedAt":5,"deletedAt":null,"rev":3},
                {"messageId":b["id"],"body":null,"editedAt":null,"deletedAt":9,"rev":4},
                {"messageId":c["id"],"body":null,"editedAt":null,"deletedAt":null,"pinnedAt":7,"rev":5},
            ]}),
        )
        .unwrap();
    assert_eq!(
        store.team("space-message-meta-cursor", &json!({"taskId":card["id"]})).unwrap()["rev"],
        5
    );

    let thread = store.apply("task.thread", json!({"taskId":card["id"]})).unwrap();
    let shown = store
        .team("space-message-overlay", &json!({"rows": thread}))
        .unwrap();
    let body = |id: &Value| {
        shown.as_array().unwrap().iter().find(|m| m["id"] == *id).unwrap().clone()
    };
    assert_eq!(body(&a["id"])["body"], "Deploy at 6pm");
    assert_eq!(body(&a["id"])["edited"], true);
    assert_eq!(body(&b["id"])["body"], "[deleted]");
    assert_eq!(body(&b["id"])["deleted"], true);
    assert_eq!(body(&c["id"])["body"], "pinned only", "a pin changes no text");
    assert!(body(&c["id"]).get("edited").is_none());

    let context = store.apply("task.context", json!({"taskId":card["id"]})).unwrap();
    let context = context.as_str().unwrap();
    assert!(context.contains("Deploy at 6pm") && !context.contains("Deploy at 5pm"), "{context}");
    assert!(context.contains("[deleted]") && !context.contains("secret typo"), "{context}");

    // A later edit of the same message replaces the earlier one; an unbound card has no cursor.
    store
        .team(
            "space-message-meta-import",
            &json!({"spaceId":"sp","channelId":"c-general","meta":[
                {"messageId":a["id"],"body":"Deploy at 7pm","editedAt":6,"deletedAt":null,"rev":6}]}),
        )
        .unwrap();
    let context = store.apply("task.context", json!({"taskId":card["id"]})).unwrap();
    assert!(context.as_str().unwrap().contains("Deploy at 7pm"));
    let other = store
        .apply("task.create", json!({"workspaceId":ws["id"],"title":"Local card"}))
        .unwrap();
    assert!(store
        .team("space-message-meta-cursor", &json!({"taskId":other["id"]}))
        .unwrap()
        .is_null());
}
