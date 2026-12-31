use super::*;

const A: &str = "0a000000-0000-4000-8000-00000000000a";
const B: &str = "0b000000-0000-4000-8000-00000000000b";

struct Two {
    _dir: tempfile::TempDir,
    store: Store,
}

impl Two {
    fn project(&self, name: &str) -> (String, String, String) {
        let id = |v: Value| v["id"].as_str().unwrap().to_owned();
        let folder = self._dir.path().join(name);
        std::fs::create_dir_all(&folder).unwrap();
        let ws = id(self.store.apply("workspace.create", json!({"name": name, "path": folder})).unwrap());
        let task = id(self.store.apply("task.create", json!({"workspaceId": ws, "title": name})).unwrap());
        let agent = id(self.store.apply("session.create", json!({"workspaceId": ws, "name": name, "provider": "Pi", "mode": "linked", "locator": "Pi", "taskId": task})).unwrap());
        (ws, task, agent)
    }
    fn check(&self, relay: &str, mut p: Value) -> std::result::Result<Value, String> {
        p["relay"] = json!(relay);
        self.store.apply("remote.check", p)
    }
}

fn two() -> Two {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("board.db")).unwrap();
    for id in [A, B] {
        store.test_execute(
            "INSERT INTO relay_profiles(id,label,canonical_origin,secret_ref,state,generation,created_at) VALUES(?1,?1,'https://'||?1||'.test',?1,'connected',1,0)",
            &[id],
        );
    }
    Two { _dir: dir, store }
}

fn bind(t: &Two, ws: &str, local: &str, relay: Option<&str>) {
    t.store.team("space-bind-save", &json!({"spaceId": local, "slug": "s", "name": local, "workspaceId": ws, "localWsPath": "/w",
        "relayId": relay, "remoteSpaceId": relay.map(|_| "their-id")})).unwrap();
}

#[test]
fn an_order_reaches_only_the_projects_of_its_own_relay() {
    let t = two();
    let (home, home_card, home_agent) = t.project("Home");
    let (work, _, work_agent) = t.project("Work");
    let (local, local_card, local_agent) = t.project("Only here");
    bind(&t, &home, "space-home", Some(A));
    bind(&t, &work, "space-work", Some(B));

    // Off until the owner turns it on, and off again afterwards.
    assert_eq!(t.store.apply("remote.get", json!({})).unwrap()["on"], false);
    assert!(t.check(A, json!({"sessionId": home_agent})).unwrap_err().contains("does not take orders"));
    t.store.apply("remote.set", json!({"on": true})).unwrap();

    let scope = t.store.apply("remote.scope", json!({"relay": A})).unwrap();
    assert_eq!(scope, json!([{"localId": "space-home", "spaceId": "their-id", "name": "space-home", "workspaceId": home}]));
    assert_eq!(t.store.apply("remote.scope", json!({"relay": ""})).unwrap(), json!([]));

    t.check(A, json!({"sessionId": home_agent, "taskId": home_card, "workspaceId": home, "spaceId": "space-home"})).unwrap();
    t.check(B, json!({"sessionId": work_agent})).unwrap();
    for (relay, p) in [
        (A, json!({"sessionId": work_agent})),
        (B, json!({"sessionId": home_agent})),
        (A, json!({"sessionId": local_agent})),
        (A, json!({"workspaceId": local})),
        (A, json!({"taskId": local_card})),
        (A, json!({"spaceId": "space-work"})),
        (A, json!({"sessionId": "nobody"})),
        ("", json!({"sessionId": home_agent})),
    ] {
        assert_eq!(t.check(relay, p.clone()).unwrap_err(), OUTSIDE, "{relay} {p}");
    }
    // A good name does not carry a bad one, and an order without any name is nobody's.
    assert!(t.check(A, json!({"sessionId": home_agent, "taskId": local_card})).is_err());
    assert!(t.check(A, json!({})).is_err());

    // Two projects of one relay do not mix.
    let (other, other_card, _) = t.project("Other");
    bind(&t, &other, "space-other", None);
    t.store.test_execute("UPDATE local_spaces SET relay_id=?1 WHERE space_id='space-other'", &[A]);
    t.check(A, json!({"taskId": other_card})).unwrap();
    assert!(t.check(A, json!({"sessionId": home_agent, "taskId": other_card})).unwrap_err().contains("different projects"));

    // Another device's agent in this Space is not this computer's to control.
    t.store.test_execute("INSERT INTO team_proxies(id,host_task,device,platform) VALUES(?1,'r','PC','win32')", &[&home_agent]);
    assert_eq!(t.check(A, json!({"sessionId": home_agent})).unwrap_err(), OUTSIDE);

    t.store.apply("remote.set", json!({"on": false})).unwrap();
    assert!(t.check(B, json!({"sessionId": work_agent})).is_err());
}

#[test]
fn a_space_joined_with_a_guest_key_or_on_hold_is_out_of_reach() {
    let t = two();
    let (home, _, agent) = t.project("Home");
    bind(&t, &home, "space-home", Some(A));
    t.store.apply("remote.set", json!({"on": true})).unwrap();
    t.check(A, json!({"sessionId": agent})).unwrap();
    t.store.test_execute("INSERT INTO relay_holds(kind,local_id,reason) VALUES('space','space-home','x')", &[]);
    assert!(t.check(A, json!({"sessionId": agent})).is_err());
    t.store.test_execute("DELETE FROM relay_holds", &[]);
    t.store.test_execute("INSERT INTO relay_device_grants(relay_id,device_id) VALUES(?1,'d')", &[A]);
    assert!(t.check(A, json!({"sessionId": agent})).is_err());
}

#[test]
fn orders_are_kept_with_who_sent_them() {
    let t = two();
    let note = |device: &str, op: &str| t.store.apply("remote.note", json!({"relay": A, "deviceId": device, "device": "Phone", "op": op, "target": "x"})).unwrap();
    note("p1", "agent.type");
    note("p1", "agent.type");
    note("p2", "agent.type");
    for _ in 0..3 {
        note("p1", "agent.start");
        note("p1", "agent.stop");
    }
    let rows = t.store.apply("remote.get", json!({})).unwrap()["orders"].as_array().unwrap().clone();
    assert_eq!(rows.len(), 8);
    let first = rows.last().unwrap();
    assert_eq!((&first["times"], &first["deviceId"], &first["op"]), (&json!(2), &json!("p1"), &json!("agent.type")));
    for i in 0..120 {
        note("p1", if i % 2 == 0 { "agent.start" } else { "agent.stop" });
    }
    let kept: i64 = t.store.db.lock().unwrap().query_row("SELECT count(*) FROM remote_orders", [], |r| r.get(0)).unwrap();
    assert_eq!(kept, KEPT);
}
