use super::*;

#[test]
fn channel_roster_lists_local_and_mirrored_members_of_a_space_channel() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "century-jang-ws");
    let thor = managed(&store, &ws, "Thor");
    let gone = managed(&store, &ws, "Gone");
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"#general","participantIds":[thor["id"],gone["id"]]}),
        )
        .unwrap();
    store
        .apply("session.delete", json!({"sessionId":gone["id"]}))
        .unwrap();

    let before = store
        .team(
            "space-channel-roster",
            &json!({"spaceId":"sp","channelId":"ch"}),
        )
        .unwrap();
    assert_eq!(before, json!({"joined": false, "members": []}));

    store
        .team(
            "space-channel-bind",
            &json!({"spaceId":"sp","channelId":"ch","localTaskId":task["id"],"roomId":"room"}),
        )
        .unwrap();
    {
        let db = store.db.lock().unwrap();
        db.execute(
            "INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at)
             VALUES('molt',?1,'Molt','Codex','remote','waiting','r','Remote',1)",
            [field(&ws, "id")],
        )
        .unwrap();
        db.execute(
            "INSERT INTO team_proxies(id,host_task,device,platform,last_seen) VALUES('molt','room','KJ-WIN','win32',42)",
            [],
        )
        .unwrap();
        db.execute(
            "INSERT INTO task_participants(task_id,session_id) VALUES(?1,'molt')",
            [field(&task, "id")],
        )
        .unwrap();
    }

    let roster = store
        .team(
            "space-channel-roster",
            &json!({"spaceId":"sp","channelId":"ch"}),
        )
        .unwrap();
    assert_eq!(roster["joined"], true);
    let members = roster["members"].as_array().unwrap();
    assert_eq!(
        members.len(),
        2,
        "deleted sessions are left out: {members:?}"
    );
    let molt = members.iter().find(|m| m["id"] == "molt").unwrap();
    assert_eq!(molt["remote"], true);
    assert_eq!(molt["device"], "KJ-WIN");
    assert_eq!(molt["platform"], "win32");
    assert_eq!(molt["lastSeen"], 42);
    let local = members.iter().find(|m| m["id"] == thor["id"]).unwrap();
    assert_eq!(local["remote"], false);
    assert_eq!(local["name"], "Thor");
    assert!(local["device"].is_null());
}
