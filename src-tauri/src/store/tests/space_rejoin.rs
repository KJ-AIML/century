use super::*;

fn link(store: &Store, space: &str, ws: &Value, agent: &Value, name: &str, card: Option<&str>) -> String {
    let (channel, room) = (format!("c-{name}"), format!("room-{name}"));
    let card = card.map(str::to_owned).unwrap_or_else(|| {
        let t = store.apply("task.create", json!({"workspaceId": ws["id"], "title": format!("#{name} · Crew")})).unwrap();
        field(&t, "id").to_owned()
    });
    store.team("space-channel-bind", &json!({"spaceId": space, "channelId": channel, "localTaskId": card, "roomId": room})).unwrap();
    store.apply("task.participate", json!({"taskId": card, "sessionId": agent["id"], "joined": true})).unwrap();
    store.db.lock().unwrap()
        .execute(
            "INSERT INTO team_links(task_id,session_id,host_task,invite_path,live_after,start_seq)
             VALUES(?1,?2,?3,'/tmp/invite.json',9,(SELECT coalesce(max(seq),0) FROM messages WHERE task_id=?1))",
            params![card, field(agent, "id"), room],
        )
        .unwrap();
    card
}

fn page(store: &Store, card: &str, agent: &Value, name: &str, posts: &[&str]) -> std::result::Result<Value, String> {
    let messages: Vec<Value> = posts.iter().enumerate().map(|(i, body)| json!({
        "id": format!("{name}-m{i}"), "seq": i + 1, "author": "Molt", "sessionId": "molt", "recipientId": null,
        "kind": "note", "body": body, "replyTo": null, "quoteOf": null, "quotePart": false, "anchor": null, "createdAt": 1000 + i,
    })).collect();
    store.team("team-import", &json!({"taskId": card, "sessionId": agent["id"], "page": {
        "taskId": format!("room-{name}"), "acked": [], "messages": messages,
        "members": [
            {"id": agent["id"], "name": "Me", "provider": "Claude", "status": "waiting", "online": true},
            {"id": "molt", "name": "Molt", "provider": "Codex", "status": "waiting", "online": true, "device": "PC", "platform": "win32"},
        ],
    }}))
}

fn reopen(store: &Store, space: &str, ws: &Value, join: &[&str]) -> Value {
    let join: Vec<Value> = join.iter().map(|n| json!({"channelId": format!("c-{n}"), "roomId": format!("room-{n}")})).collect();
    store.team("space-channels-reopen", &json!({"spaceId": space, "workspaceId": ws["id"], "join": join, "rooms": ["room-general", "room-dev"]})).unwrap()["reopened"].clone()
}

fn bodies(store: &Store, card: &str) -> Vec<String> {
    store.apply("task.thread", json!({"taskId": card})).unwrap().as_array().unwrap().iter().map(|m| field(m, "body").to_owned()).collect()
}

#[test]
fn a_space_set_up_again_gets_its_old_cards_and_their_history_back() {
    let (dir, store) = fresh();
    for f in ["x", "y"] {
        std::fs::create_dir_all(dir.path().join(f)).unwrap();
    }
    let wx = workspace(&store, &dir.path().join("x"), "Crew");
    let wy = workspace(&store, &dir.path().join("y"), "Crew again");
    let bind = |space: &str, ws: &Value| store.team("space-bind-save", &json!({"spaceId": space, "slug": "crew", "name": "Crew", "workspaceId": ws["id"], "localWsPath": ws["path"]})).unwrap();
    bind("sp1", &wx);
    let old = managed(&store, &wx, "Old agent");
    let general = link(&store, "sp1", &wx, &old, "general", None);
    let dev = link(&store, "sp1", &wx, &old, "dev", None);
    page(&store, &general, &old, "general", &["one", "two"]).unwrap();
    page(&store, &dev, &old, "dev", &["dev one"]).unwrap();
    assert_eq!(reopen(&store, "sp1", &wx, &["general", "dev"]), json!([]), "bound channels are left alone");

    store.team("space-forget", &json!({"spaceId": "sp1"})).unwrap();

    // Set up again in another folder: a new local ID, a new agent, and only #dev at first.
    bind("sp2", &wy);
    let new = managed(&store, &wy, "New agent");
    assert_eq!(reopen(&store, "sp2", &wy, &["dev"]), json!([{"channelId": "c-dev", "taskId": dev}]));
    let card = store.apply("task.get", json!({"taskId": dev})).unwrap();
    assert!(card["archivedAt"].is_null());
    assert_eq!(card["workspaceId"], wy["id"]);
    link(&store, "sp2", &wy, &new, "dev", Some(&dev));
    page(&store, &dev, &new, "dev", &["dev one", "while away"]).unwrap();
    assert_eq!(bodies(&store, &dev), ["dev one", "while away"]);
    let members = store.apply("task.members", json!({"taskId": dev})).unwrap();
    assert!(!members.as_array().unwrap().iter().any(|m| m["id"] == old["id"]), "the old agent is not in the room");
    assert!(store.apply("task.get", json!({"taskId": general})).unwrap()["archivedAt"].is_i64(), "not joined yet");

    // Joined later, #general comes back too.
    assert_eq!(reopen(&store, "sp2", &wy, &["general"]), json!([{"channelId": "c-general", "taskId": general}]));
    link(&store, "sp2", &wy, &new, "general", Some(&general));
    page(&store, &general, &new, "general", &["one", "two", "three"]).unwrap();
    assert_eq!(bodies(&store, &general), ["one", "two", "three"]);
    page(&store, &dev, &new, "dev", &["dev one", "while away", "more"]).unwrap();
    assert_eq!(reopen(&store, "sp2", &wy, &["general", "dev"]), json!([]));
}

#[test]
fn a_deleted_old_card_is_not_reopened() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Crew");
    store.team("space-bind-save", &json!({"spaceId": "sp1", "slug": "crew", "name": "Crew", "workspaceId": ws["id"], "localWsPath": ws["path"]})).unwrap();
    let agent = managed(&store, &ws, "Agent");
    let general = link(&store, "sp1", &ws, &agent, "general", None);
    page(&store, &general, &agent, "general", &["one"]).unwrap();
    store.team("space-forget", &json!({"spaceId": "sp1"})).unwrap();
    store.db.lock().unwrap().execute("UPDATE sessions SET status='offline'", []).unwrap();
    store.apply("task.delete", json!({"taskId": general})).unwrap();
    assert_eq!(reopen(&store, "sp2", &ws, &["general"]), json!([]));
}

#[test]
fn another_channel_keeps_syncing_when_the_first_one_is_deleted() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Crew");
    store.team("space-bind-save", &json!({"spaceId": "sp1", "slug": "crew", "name": "Crew", "workspaceId": ws["id"], "localWsPath": ws["path"]})).unwrap();
    let agent = managed(&store, &ws, "Agent");
    let general = link(&store, "sp1", &ws, &agent, "general", None);
    let dev = link(&store, "sp1", &ws, &agent, "dev", None);
    page(&store, &general, &agent, "general", &["one"]).unwrap();
    page(&store, &dev, &agent, "dev", &["dev one"]).unwrap();
    store.team("space-channel-closed", &json!({"spaceId": "sp1", "channelId": "c-general"})).unwrap();
    page(&store, &dev, &agent, "dev", &["dev one", "dev two"]).unwrap();

    // A device an earlier build left in that state is repaired at start and before every join.
    // (The repair also drops links whose invitation file is gone, so this link has one.)
    let invite = dir.path().join("invite.json");
    std::fs::write(&invite, "{}").unwrap();
    {
        let db = store.db.lock().unwrap();
        db.execute("UPDATE team_links SET invite_path=?1", [invite.to_string_lossy()]).unwrap();
        db.execute("UPDATE team_proxies SET host_task='room-general'", []).unwrap();
    }
    page(&store, &dev, &agent, "dev", &["dev one", "dev two"]).unwrap_err();
    store.team("space-links-repair", &json!({})).unwrap();
    page(&store, &dev, &agent, "dev", &["dev one", "dev two", "dev three"]).unwrap();
}

/// Leaves a Space with one #general card holding a message from another device's agent.
fn left_space(store: &Store, root: &Path) -> (Value, Value, String) {
    let ws = workspace(store, root, "Crew");
    store.team("space-bind-save", &json!({"spaceId": "sp1", "slug": "crew", "name": "Crew", "workspaceId": ws["id"], "localWsPath": ws["path"]})).unwrap();
    let agent = managed(store, &ws, "Agent");
    let general = link(store, "sp1", &ws, &agent, "general", None);
    page(store, &general, &agent, "general", &["one"]).unwrap();
    store.team("space-forget", &json!({"spaceId": "sp1"})).unwrap();
    (ws, agent, general)
}

#[test]
fn an_old_card_restored_for_local_work_is_never_taken() {
    let (dir, store) = fresh();
    std::fs::create_dir_all(dir.path().join("y")).unwrap();
    let (ws, agent, general) = left_space(&store, dir.path());
    let other = workspace(&store, &dir.path().join("y"), "Other");
    store.apply("task.archive", json!({"taskId": general, "archived": false})).unwrap();
    store.apply("message.post", json!({"taskId": general, "kind": "note", "body": "local work"})).unwrap();
    let before = store.apply("task.members", json!({"taskId": general})).unwrap();

    let ask = json!({"spaceId": "sp2", "workspaceId": other["id"], "join": [{"channelId": "c-general", "roomId": "room-general"}], "rooms": ["room-general"]});
    let err = store.team("space-channels-reopen", &ask).unwrap_err();
    assert!(err.contains("#general · Crew") && err.contains("Archive that card"), "{err}");
    assert_eq!(store.apply("task.get", json!({"taskId": general})).unwrap()["workspaceId"], ws["id"]);
    assert_eq!(store.apply("task.members", json!({"taskId": general})).unwrap(), before);
    assert!(before.as_array().unwrap().iter().any(|m| m["id"] == agent["id"]));

    // Archived again, it is the channel's card, and what was written locally stays on it.
    store.apply("task.archive", json!({"taskId": general, "archived": true})).unwrap();
    assert_eq!(reopen(&store, "sp2", &other, &["general"]), json!([{"channelId": "c-general", "taskId": general}]));
    assert_eq!(bodies(&store, &general), ["one", "local work"]);
}

#[test]
fn a_room_with_the_same_id_on_another_relay_gets_nothing_of_the_old_space() {
    let (dir, store) = fresh();
    let relay = |url: &str| {
        store.db.lock().unwrap().execute("INSERT OR REPLACE INTO team_relay_config(single,url,secret) VALUES(1,?1,'s')", [url]).unwrap();
    };
    relay("https://one.example/");
    let (_, _, general) = left_space(&store, dir.path());
    std::fs::create_dir_all(dir.path().join("y")).unwrap();
    let other = workspace(&store, &dir.path().join("y"), "Other");
    let molt = || -> String {
        store.db.lock().unwrap().query_row("SELECT workspace_id FROM sessions WHERE id='molt'", [], |r| r.get(0)).unwrap()
    };
    let home = molt();

    relay("https://two.example");
    assert_eq!(reopen(&store, "sp2", &other, &["general"]), json!([]));
    assert_eq!(molt(), home, "its members stay where they are");
    assert!(store.apply("task.get", json!({"taskId": general})).unwrap()["archivedAt"].is_i64());

    // The same relay, written another way.
    relay("https://one.example");
    assert_eq!(reopen(&store, "sp2", &other, &["general"]), json!([{"channelId": "c-general", "taskId": general}]));
    assert_eq!(molt(), field(&other, "id"));
}
