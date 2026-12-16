use super::*;

const A: &str = "0a000000-0000-4000-8000-00000000000a";
const B: &str = "0b000000-0000-4000-8000-00000000000b";

fn fixture() -> (tempfile::TempDir, Store, String) {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("board.db")).unwrap();
    for (id, origin) in [(A, "https://a.test"), (B, "https://b.test")] {
        store.test_execute(
            "INSERT INTO relay_profiles(id,label,canonical_origin,secret_ref,state,generation,created_at)
            VALUES(?1,?1,?2,?1,'connected',1,0)",
            &[id, origin],
        );
    }
    let folder = dir.path().join("ws");
    std::fs::create_dir_all(&folder).unwrap();
    let ws = store
        .apply("workspace.create", json!({"name": "W", "path": folder}))
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    (dir, store, ws)
}

fn bind(store: &Store, ws: &str, local: &str, relay: Option<&str>, remote: &str) -> std::result::Result<Value, String> {
    store.team(
        "space-bind-save",
        &json!({"spaceId": local, "slug": "s", "name": format!("Space {local}"), "workspaceId": ws,
            "localWsPath": "/w", "relayId": relay, "remoteSpaceId": remote}),
    )
}

fn route(store: &Store, op: &str, p: Value) -> std::result::Result<Value, String> {
    store.relay_route(op, &p)
}

#[test]
fn spaces_resolve_from_their_stored_binding_only() {
    let (_dir, store, ws) = fixture();
    bind(&store, &ws, "space-1", None, "").unwrap();
    bind(&store, &ws, "local-a", Some(A), "space-1").unwrap();
    bind(&store, &ws, "local-b", Some(B), "space-1").unwrap();

    let legacy = route(&store, "route-space", json!({"spaceId": "space-1"})).unwrap();
    assert_eq!(legacy["relayId"], Value::Null);
    assert_eq!(legacy["remoteSpaceId"], "space-1");
    let a = route(&store, "route-space", json!({"spaceId": "local-a"})).unwrap();
    assert_eq!((a["relayId"].as_str(), a["remoteSpaceId"].as_str(), a["origin"].as_str()), (Some(A), Some("space-1"), Some("https://a.test")));
    assert!(a.get("secret").is_none());
    // Discovery by the relay's ID finds the Space set up from that relay.
    let found = route(&store, "route-space", json!({"spaceId": "space-1", "relayId": B})).unwrap();
    assert_eq!(found["localSpaceId"], "local-b");
    // Conflicting relay for a bound Space; unknown profile; removed profile.
    assert!(route(&store, "route-space", json!({"spaceId": "local-a", "relayId": B})).is_err());
    assert!(route(&store, "route-space", json!({"spaceId": "x", "relayId": "0c000000-0000-4000-8000-00000000000c"})).is_err());
    // A legacy Space cannot be rebound; a bound Space cannot move.
    assert!(bind(&store, &ws, "space-1", Some(A), "space-9").is_err());
    assert!(bind(&store, &ws, "local-a", Some(B), "space-1").is_err());
    // The same relay ID twice on one profile is one Space.
    assert!(bind(&store, &ws, "local-a2", Some(A), "space-1").is_err());
    // A relay's ID bound to a profile is never treated as a legacy Space.
    store.test_execute("DELETE FROM local_spaces WHERE space_id='space-1'", &[]);
    assert!(route(&store, "route-space", json!({"spaceId": "space-1"})).unwrap_err().contains("Choose the relay"));
}

#[test]
fn refs_follow_the_spaces_and_block_removal_until_they_leave() {
    let (_dir, store, ws) = fixture();
    bind(&store, &ws, "local-a", Some(A), "space-1").unwrap();
    let refs = store.relay_profile("relay.list", &json!({})).unwrap();
    let a = refs.as_array().unwrap().iter().find(|r| r["id"] == A).unwrap();
    assert_eq!(a["blocked"], true);
    assert_eq!(a["spaces"][0]["label"], "Space local-a");
    assert!(store
        .relay_profile("relay.remove", &json!({"id": A, "generation": 1}))
        .unwrap_err()
        .contains("in use"));
    store.team("space-forget", &json!({"spaceId": "local-a"})).unwrap();
    let refs = store.relay_profile("relay.list", &json!({})).unwrap();
    assert_eq!(refs[0]["blocked"], false);
}

#[test]
fn paused_or_rotated_profiles_refuse_work_and_incomplete_bindings_stay_offline() {
    let (_dir, store, ws) = fixture();
    bind(&store, &ws, "local-a", Some(A), "space-1").unwrap();
    let check = |generation: i64| {
        route(&store, "route-check", json!({"relayId": A, "generation": generation, "kind": "space", "localId": "local-a"}))
    };
    assert!(check(1).is_ok());
    assert!(check(0).unwrap_err().contains("changed"));
    store.test_execute("UPDATE relay_profiles SET state='unreachable' WHERE id=?1", &[A]);
    assert!(check(1).unwrap_err().contains("paused"));
    // Without its ref row the Space never routes anywhere (and never falls back to legacy).
    store.test_execute("DELETE FROM relay_profile_refs WHERE local_id='local-a'", &[]);
    assert!(route(&store, "route-space", json!({"spaceId": "local-a"})).is_err());
    let parts = route(&store, "route-partitions", json!({})).unwrap();
    assert_eq!(parts["spaces"][0]["bound"], 0);
}

#[test]
fn cards_follow_their_space_or_hosted_room() {
    let (_dir, store, ws) = fixture();
    bind(&store, &ws, "local-a", Some(A), "space-1").unwrap();
    let task = |title: &str| {
        store.apply("task.create", json!({"workspaceId": ws, "title": title})).unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned()
    };
    let channel = task("#general");
    store
        .team("space-channel-bind", &json!({"spaceId": "local-a", "channelId": "general", "localTaskId": channel, "roomId": "room-1"}))
        .unwrap();
    assert_eq!(route(&store, "route-task", json!({"taskId": channel})).unwrap()["relayId"], A);
    let group = task("Group");
    assert_eq!(route(&store, "route-task", json!({"taskId": group})).unwrap()["relayId"], Value::Null);
    route(&store, "route-bind-room", json!({"taskId": group, "relayId": B})).unwrap();
    let ctx = route(&store, "route-task", json!({"taskId": group})).unwrap();
    assert_eq!((ctx["relayId"].as_str(), ctx["ref"]["kind"].as_str()), (Some(B), Some("room")));
    // A channel card cannot also be bound to another relay's room.
    assert!(route(&store, "route-bind-room", json!({"taskId": channel, "relayId": B})).is_err());
    let parts = route(&store, "route-partitions", json!({})).unwrap();
    assert_eq!(parts["tasks"].as_array().unwrap().len(), 2);
}
