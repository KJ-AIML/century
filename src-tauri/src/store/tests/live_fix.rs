//! KJ's live session (Mac + Windows PC, Space MIB): the states his Mac board was in.
use super::*;

fn invite(dir: &Path, name: &str) -> String {
    let path = dir.join(name);
    std::fs::write(
        &path,
        json!({"url": "https://relay.example/r/room", "ca": "system", "token": "0".repeat(64), "taskId": "room"}).to_string(),
    )
    .unwrap();
    path.to_string_lossy().into_owned()
}

fn link(store: &Store, task: &str, session: &str, room: &str, path: &str) {
    let db = store.db.lock().unwrap();
    db.execute("INSERT OR IGNORE INTO task_participants(task_id,session_id) VALUES(?1,?2)", params![task, session])
        .unwrap();
    db.execute(
        "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after) VALUES(?1,?2,?3,?4,0,0)",
        params![task, session, room, path],
    )
    .unwrap();
}

fn bind(store: &Store, channel: &str, task: &str, room: &str) {
    store
        .team("space-channel-bind", &json!({"spaceId": "mib", "channelId": channel, "localTaskId": task, "roomId": room}))
        .unwrap();
}

fn card(store: &Store, ws: &Value, title: &str) -> String {
    field(&store.apply("task.create", json!({"workspaceId": ws["id"], "title": title})).unwrap(), "id").to_owned()
}

#[test]
fn relay_counters_follow_the_outbox_and_profile_generation() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Counters");
    let a = managed(&store, &ws, "Agent A");
    let b = managed(&store, &ws, "Agent B");
    let general = card(&store, &ws, "#general");
    let group = card(&store, &ws, "Team");
    let legacy = card(&store, &ws, "Legacy");
    for id in ["home", "work"] {
        store.test_execute(
            "INSERT INTO relay_profiles(id,label,canonical_origin,secret_ref,state,generation,created_at)
             VALUES(?1,?1,'https://'||?1||'.example',?1,'connected',2,0)",
            &[id],
        );
    }
    store.team("space-bind-save", &json!({
        "spaceId":"mib","slug":"mib","name":"MIB","workspaceId":ws["id"],
        "localWsPath":"/w","relayId":"home","remoteSpaceId":"remote"
    })).unwrap();
    bind(&store, "general", &general, "room-general");
    store.relay_route("route-bind-room", &json!({"taskId":group,"relayId":"work"})).unwrap();
    for task in [&general, &group, &legacy] {
        link(&store, task, field(&a, "id"), "shared", &invite(dir.path(), "a.json"));
    }
    link(&store, &general, field(&b, "id"), "shared", &invite(dir.path(), "b.json"));
    let list = || store.relay_profile("relay.list", &json!({})).unwrap();
    let post = |task: &str| {
        store.apply("message.post", json!({"taskId": task, "author":"You", "body":"hello"})).unwrap();
    };
    store.record_relay_sync("home", 1).unwrap();
    assert!(list()[0]["lastSync"].is_null());
    store.record_relay_sync("home", 2).unwrap();
    let last = list()[0]["lastSync"].as_i64().unwrap();
    assert!(last > 0 && list()[1]["lastSync"].is_null());
    store.test_execute("UPDATE relay_profiles SET state='disconnected',last_sync=123 WHERE id='home'", &[]);
    store.record_relay_sync("home", 2).unwrap();
    for _ in 0..8 { post(&general); }
    post(&group);
    post(&legacy);
    let rows = list();
    assert_eq!(rows[0]["lastSync"], 123);
    assert_eq!(rows[0]["waiting"], 8);
    assert_eq!(rows[1]["waiting"], 1);
    let mut state = json!({"relays":{"home":{"paused":true},"work":{"unreachable":false}}});
    store.offline_counts(&mut state).unwrap();
    assert_eq!(state["relays"]["home"]["waiting"], 8);
    assert!(state["relays"]["work"]["waiting"].is_null());
    store.test_execute(
        "INSERT INTO team_seen(task_id,message_id) SELECT task_id,id FROM messages WHERE task_id=?1 LIMIT 1",
        &[&general],
    );
    store.test_execute("INSERT INTO team_revocations VALUES(?1,?2)", &[&group,field(&a,"id")]);
    state["relays"]["work"]["unreachable"] = json!(true);
    store.offline_counts(&mut state).unwrap();
    assert_eq!(state["relays"]["home"]["waiting"], 7);
    assert_eq!(state["relays"]["work"]["waiting"], 0);
    assert_eq!(list()[0]["waiting"], 7);
}

fn listed(store: &Store, id: &str) -> bool {
    store.apply("snapshot", json!({})).unwrap()["sessions"]
        .as_array()
        .unwrap()
        .iter()
        .any(|s| s["id"] == id)
}

fn links_to(store: &Store, room: &str) -> Vec<String> {
    let db = store.db.lock().unwrap();
    let mut stmt = db.prepare("SELECT task_id FROM team_links WHERE host_task=?1 ORDER BY task_id").unwrap();
    stmt.query_map([room], |r| r.get(0)).unwrap().map(|r| r.unwrap()).collect()
}

fn bound(store: &Store, channel: &str) -> Option<String> {
    store.db.lock().unwrap()
        .query_row("SELECT local_task_id FROM local_space_channels WHERE channel_id=?1", [channel], |r| r.get(0))
        .optional()
        .unwrap()
}

/// Bug 2: Agy-MI (SAM) was hidden on the Mac although #general still listed it.
#[test]
fn a_remote_agent_a_linked_room_lists_cannot_vanish_and_comes_back_at_start() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("century.sqlite3");
    let store = Store::open(&path).unwrap();
    let ws = workspace(&store, dir.path(), "MIB");
    let codex = managed(&store, &ws, "Codex-MI");
    let general = card(&store, &ws, "#general · MIB");
    let file = invite(dir.path(), "general.json");
    link(&store, &general, field(&codex, "id"), "room-general", &file);
    bind(&store, "general", &general, "room-general");
    {
        let db = store.db.lock().unwrap();
        team_mirror::sync_roster(&db, &general, "room-general", field(&ws, "id"), &[
            json!({"id": codex["id"], "name": "Codex-MI", "provider": "Codex", "device": "KJ-Air"}),
            json!({"id": "agy", "name": "Agy-MI", "provider": "Agy", "device": "SAM", "platform": "win32", "online": 1}),
        ])
        .unwrap();
    }
    assert!(listed(&store, "agy"));
    let refused = store.apply("session.delete", json!({"sessionId": "agy"})).unwrap_err();
    assert!(refused.contains("SAM"), "{refused}");
    assert!(listed(&store, "agy"), "a live room member stays listed");

    // What KJ's board had: hidden the way session.delete hides, card membership gone.
    {
        let db = store.db.lock().unwrap();
        db.execute("DELETE FROM task_participants WHERE session_id='agy'", []).unwrap();
        db.execute("UPDATE sessions SET status='stopped' WHERE id='agy'", []).unwrap();
        db.execute("INSERT INTO deleted_sessions(session_id,deleted_at) VALUES('agy',1)", []).unwrap();
    }
    assert!(!listed(&store, "agy"));
    drop(store);
    let store = Store::open(&path).unwrap();
    assert!(listed(&store, "agy"), "start brings back what a linked room lists");
    assert!(members_on(&store, &json!({"id": general})).contains(&"agy".to_owned()));

    // A member the room no longer lists is retired as before.
    {
        let db = store.db.lock().unwrap();
        team_mirror::sync_roster(&db, &general, "room-general", field(&ws, "id"), &[
            json!({"id": codex["id"], "name": "Codex-MI", "provider": "Codex", "device": "KJ-Air"}),
        ])
        .unwrap();
    }
    assert!(!listed(&store, "agy"));
    store.apply("session.delete", json!({"sessionId": codex["id"]})).unwrap();
}

/// Bug 3: joining #dev-macos-win failed with "This group already has a different host or
/// local room binding." after a pre-fix onboarding left a broken link on another card.
#[test]
fn a_half_onboarded_channel_is_repaired_at_start_and_before_a_join() {
    for dangling in [false, true] {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("century.sqlite3");
        let store = Store::open(&path).unwrap();
        let ws = workspace(&store, dir.path(), "MIB");
        let codex = managed(&store, &ws, "Codex-MI");
        let id = field(&codex, "id").to_owned();
        let general = card(&store, &ws, "#general · MIB");
        let good = invite(dir.path(), "general.json");
        link(&store, &general, &id, "room-general", &good);
        bind(&store, "general", &general, "room-general");
        // The first card of #dev-macos-win kept a link to a deleted invitation file ...
        let stale = card(&store, &ws, "#dev-macos-win · MIB");
        let gone = dir.path().join("gone.json").to_string_lossy().into_owned();
        link(&store, &stale, &id, "room-dev", &gone);
        store.team("team-error", &json!({"taskId": stale, "sessionId": id,
            "error": "Could not read the selected invitation: No such file or directory (os error 2)"})).unwrap();
        // ... and the channel is now bound to a newer empty card, or to one that is gone.
        let retry = if dangling { "adef0c95-gone".to_owned() } else { card(&store, &ws, "#dev-macos-win · MIB") };
        if dangling {
            // The row KJ's board had: its card is gone (written without foreign keys).
            let db = store.db.lock().unwrap();
            db.pragma_update(None, "foreign_keys", false).unwrap();
            db.execute("INSERT INTO local_space_channels VALUES('mib','dev',?1,'room-dev','chat')", [&retry]).unwrap();
            db.pragma_update(None, "foreign_keys", true).unwrap();
        } else {
            bind(&store, "dev", &retry, "room-dev");
        }
        let blocked = store.team("team-check-invite", &json!({"taskId": retry, "hostTask": "room-dev",
            "invite": {"taskId": "room-dev", "url": "https://relay.example/r/room-dev", "ca": "system"}}));
        if !dangling {
            assert!(blocked.unwrap_err().contains("different host or local room binding"));
        }

        let store = if dangling {
            drop(store);
            Store::open(&path).unwrap()
        } else {
            store.team("space-links-repair", &json!({})).unwrap();
            store
        };
        assert_eq!(bound(&store, "dev").as_deref(), Some(stale.as_str()), "the card with the room's history keeps the channel");
        assert!(links_to(&store, "room-dev").is_empty(), "the link that could never sync is gone");
        assert_eq!(links_to(&store, "room-general"), vec![general.clone()], "a working link is kept");
        store
            .team("team-check-invite", &json!({"taskId": stale, "hostTask": "room-dev",
                "invite": {"taskId": "room-dev", "url": "https://relay.example/r/room-dev", "ca": "system"}}))
            .unwrap();
        if !dangling {
            let snap = store.apply("snapshot", json!({})).unwrap();
            assert!(snap["archivedTasks"].as_array().unwrap().iter().any(|t| t["id"] == retry.as_str()),
                "the empty retry card is archived, not deleted");
        }
        // Repairing again changes nothing.
        let again = store.team("space-links-repair", &json!({})).unwrap();
        assert_eq!(again["repaired"], json!([]));
    }
}

/// Bug 1: a post on a device whose channel card has no live agent link stayed there silently.
#[test]
fn a_post_in_a_space_channel_without_a_linked_agent_is_refused_not_lost() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "MIB");
    let agy = managed(&store, &ws, "Agy-MI");
    let general = card(&store, &ws, "#general · MIB");
    bind(&store, "general", &general, "room-general");
    link(&store, &general, field(&agy, "id"), "room-general", &invite(dir.path(), "g.json"));
    store.apply("message.post", json!({"taskId": general, "author": "You", "body": "@Codex-MI first"})).unwrap();
    let outbox = store.team("team-outbox", &json!({"taskId": general, "sessionId": agy["id"]})).unwrap();
    assert_eq!(outbox.as_array().unwrap().len(), 1, "it goes out through Agy-MI");

    store.apply("session.delete", json!({"sessionId": agy["id"]})).unwrap();
    let err = store
        .apply("message.post", json!({"taskId": general, "author": "You", "kind": "question", "body": "@Codex-MI are you there?"}))
        .unwrap_err();
    assert!(err.contains("#general") && err.contains("Join"), "{err}");
    let thread = store.apply("task.thread", json!({"taskId": general})).unwrap();
    assert_eq!(thread.as_array().unwrap().len(), 1, "nothing was stored to sit there unsent");
    // Plain local cards are not affected.
    let local = card(&store, &ws, "Notes");
    store.apply("message.post", json!({"taskId": local, "author": "You", "body": "local only"})).unwrap();
}

/// Bug 5: Cal (Claude) from a Space onboarding was "Tracked · not run by Century".
#[test]
fn a_space_onboarded_terminal_agent_runs_in_century_after_an_update() {
    let dir = TempDir::new().unwrap();
    let path = dir.path().join("century.sqlite3");
    let store = Store::open(&path).unwrap();
    let ws = workspace(&store, dir.path(), "Century");
    let made = |name: &str, provider: &str, locator: &str| {
        field(&store.apply("session.create", json!({"workspaceId": ws["id"], "provider": provider, "mode": "linked",
            "name": name, "locator": locator})).unwrap(), "id").to_owned()
    };
    let cal = made("Cal", "Claude", "Space: CE · century-ws");
    let mine = made("Mine", "Claude", "iTerm · ~/code");
    let set = made("Set", "Agy", "Space: CE · century-ws");
    store.apply("session.configure", json!({"sessionId": set, "runner": "native"})).unwrap();
    assert_eq!(store.apply("session.get", json!({"sessionId": cal})).unwrap()["runner"], Value::Null);
    drop(store);
    let store = Store::open(&path).unwrap();
    let runner = |id: &str| store.apply("session.get", json!({"sessionId": id})).unwrap()["runner"].clone();
    assert_eq!(runner(&cal), "in_app", "Century's own Space agent runs in its terminal");
    assert_eq!(runner(&mine), Value::Null, "a session the owner linked by hand stays tracked");
    assert_eq!(runner(&set), "native", "a chosen runner is kept");
}

/// Bug 1 (PC side): the room still lists this device's own deleted agent; mirroring it as a
/// remote agent failed every page of the new link.
#[test]
fn a_room_listing_this_devices_own_deleted_agent_still_syncs() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "MIB");
    let old = managed(&store, &ws, "Agy-MI");
    let fresh_agent = managed(&store, &ws, "Agy-2");
    let general = card(&store, &ws, "#general · MIB");
    store.apply("session.delete", json!({"sessionId": old["id"]})).unwrap();
    link(&store, &general, field(&fresh_agent, "id"), "room-general", &invite(dir.path(), "g.json"));
    let db = store.db.lock().unwrap();
    team_mirror::sync_roster(&db, &general, "room-general", field(&ws, "id"), &[
        json!({"id": fresh_agent["id"], "name": "Agy-2", "provider": "Agy", "device": "SAM"}),
        json!({"id": old["id"], "name": "Agy-MI", "provider": "Agy", "device": "SAM"}),
        json!({"id": "codex", "name": "Codex-MI", "provider": "Codex", "device": "KJ-Air", "online": 1}),
    ])
    .unwrap();
    let proxies: i64 = db.query_row("SELECT count(*) FROM team_proxies", [], |r| r.get(0)).unwrap();
    assert_eq!(proxies, 1, "only Codex-MI is mirrored");
}
