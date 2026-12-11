use super::*;
use crate::store::Store;
use std::cell::RefCell;

const SP: &str = "5b0e7c1a-0000-4000-8000-000000000001";

struct Device {
    _dir: tempfile::TempDir,
    store: Store,
    ws: String,
    agent: String,
    general: String,
    folder: std::path::PathBuf,
}

/// A device set up in Space SP: #general bound to a card its agent is linked to.
fn device() -> Device {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("board.db")).unwrap();
    let folder = dir.path().join("crew-ws");
    std::fs::create_dir_all(&folder).unwrap();
    let ws = store.apply("workspace.create", json!({"name": "Launch Crew", "path": folder})).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let agent = store
        .apply("session.create", json!({"workspaceId": ws, "provider": "Claude", "mode": "linked", "name": "Claude-B", "locator": "t"}))
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let general = store
        .apply("task.create", json!({"workspaceId": ws, "title": "#general · Launch Crew", "participantIds": [agent]}))
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    store
        .team("space-bind-save", &json!({"spaceId": SP, "slug": "launch-crew", "name": "Launch Crew", "workspaceId": ws, "localWsPath": folder}))
        .unwrap();
    store
        .team("space-channel-bind", &json!({"spaceId": SP, "channelId": "c-general", "localTaskId": general, "roomId": "room-1"}))
        .unwrap();
    store.team("space-secret-set", &json!({"spaceId": SP, "keyName": "SPACE_TOOL_KEY", "value": "v"})).unwrap();
    store.test_execute(
        "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after) VALUES(?1,?2,'room-1','/tmp/i.json',0,0)",
        &[&general, &agent],
    );
    Device { _dir: dir, store, ws, agent, general, folder }
}

/// Records each relay call and answers with `answer(method, path, body)`.
struct Relay<F: Fn(&str, &str, &Value) -> Result<Value, String>> {
    calls: RefCell<Vec<(String, String, Value)>>,
    answer: F,
}

impl<F: Fn(&str, &str, &Value) -> Result<Value, String>> Relay<F> {
    fn new(answer: F) -> Self {
        Self { calls: RefCell::default(), answer }
    }

    fn run<T>(&self, dev: &Device, f: impl FnOnce(&Ctx) -> T) -> T {
        let relay = |m: &str, p: &str, b: Option<&Value>| {
            let body = b.cloned().unwrap_or(Value::Null);
            self.calls.borrow_mut().push((m.to_owned(), p.to_owned(), body.clone()));
            (self.answer)(m, p, &body)
        };
        let cx = Ctx { store: &dev.store, relay: &relay };
        f(&cx)
    }

    fn calls(&self) -> Vec<(String, String, Value)> {
        self.calls.borrow().clone()
    }
}

fn local_space(dev: &Device) -> Value {
    dev.store.team("space-local-get", &json!({"spaceId": SP})).unwrap()
}

#[test]
fn update_sends_only_the_given_fields_and_renames_the_space_here() {
    let dev = device();
    let relay = Relay::new(|_, _, body: &Value| {
        Ok(json!({"ok": true, "space": {"id": SP, "name": body["name"].as_str().unwrap_or("Launch Crew"), "color": "jade"}}))
    });
    let res = relay
        .run(&dev, |cx| update(cx, &json!({"spaceId": SP, "name": "  Crew  ", "color": "jade", "icon": null})))
        .unwrap();
    assert_eq!(res["space"]["name"], "Crew");
    assert_eq!(
        relay.calls(),
        vec![("PATCH".to_owned(), format!("/v1/spaces/{SP}"), json!({"name": "Crew", "color": "jade"}))]
    );
    assert_eq!(local_space(&dev)["local"]["name"], "Crew");

    // Without a name the local row keeps its name.
    relay.run(&dev, |cx| update(cx, &json!({"spaceId": SP, "description": ""}))).unwrap();
    assert_eq!(relay.calls()[1].2, json!({"description": ""}));
    assert_eq!(local_space(&dev)["local"]["name"], "Crew");

    for (p, err) in [
        (json!({"spaceId": SP}), "Choose what to change in this Space."),
        (json!({"spaceId": SP, "name": " "}), "Enter a name for this Space."),
        (json!({"spaceId": SP, "color": 3}), "color must be text."),
        (json!({"spaceId": "../x", "name": "A"}), "Missing or invalid spaceId."),
    ] {
        assert_eq!(relay.run(&dev, |cx| update(cx, &p)).unwrap_err(), err);
    }
    assert_eq!(relay.calls().len(), 2, "invalid requests never reach the relay");
}

#[test]
fn update_on_an_old_relay_says_to_update_it() {
    let dev = device();
    for old in ["Not found.", "Send the Space settings to change."] {
        let relay = Relay::new(move |_, _, _: &Value| Err(old.to_owned()));
        assert_eq!(relay.run(&dev, |cx| update(cx, &json!({"spaceId": SP, "name": "Crew"}))).unwrap_err(), UPDATE_RELAY_EDIT);
    }
    let relay = Relay::new(|_, _, _: &Value| Err("Use a Space color from the list.".to_owned()));
    assert_eq!(
        relay.run(&dev, |cx| update(cx, &json!({"spaceId": SP, "color": "teal"}))).unwrap_err(),
        "Use a Space color from the list."
    );
    assert_eq!(local_space(&dev)["local"]["name"], "Launch Crew");
}

#[test]
fn leave_tells_the_relay_then_forgets_the_space_here_and_keeps_the_project() {
    let dev = device();
    let device_id = dev.store.team("space-device-info", &json!({})).unwrap()["deviceId"].clone();
    let relay = Relay::new(|_, _, _: &Value| Ok(json!({"removed": true})));
    let res = relay.run(&dev, |cx| leave(cx, &json!({"spaceId": SP}))).unwrap();
    assert_eq!(res["left"], true);
    assert_eq!(res["workspaceId"], dev.ws.as_str());
    assert_eq!(res["localWsPath"], dev.folder.to_string_lossy().as_ref());
    assert_eq!(
        relay.calls(),
        vec![(
            "DELETE".to_owned(),
            format!("/v1/spaces/{SP}/channels/c-general/members/{}", dev.agent),
            json!({"deviceId": device_id}),
        )]
    );
    let local = local_space(&dev);
    assert!(local["local"].is_null());
    assert_eq!(local["channels"], json!([]));
    assert_eq!(local["secretKeys"], json!([]));
    dev.store.apply("workspace.get", json!({"workspaceId": dev.ws})).unwrap();
    assert!(dev.store.apply("task.get", json!({"taskId": dev.general})).unwrap()["archivedAt"].is_i64());
    assert!(dev.folder.is_dir());

    // Idempotent: nothing left to tell the relay.
    let again = relay.run(&dev, |cx| leave(cx, &json!({"spaceId": SP}))).unwrap();
    assert_eq!(again["left"], true);
    assert!(again["workspaceId"].is_null());
    assert_eq!(relay.calls().len(), 1);
}

#[test]
fn leave_works_when_the_relay_is_unreachable_or_the_space_is_gone() {
    for err in ["error sending request: connection refused", "Space not found."] {
        let dev = device();
        let relay = Relay::new(move |_, _, _: &Value| Err(err.to_owned()));
        let res = relay.run(&dev, |cx| leave(cx, &json!({"spaceId": SP}))).unwrap();
        assert_eq!(res["left"], true);
        assert_eq!(res["workspaceId"], dev.ws.as_str());
        assert!(local_space(&dev)["local"].is_null());
    }
}

#[test]
fn delete_needs_the_name_deletes_on_the_relay_and_cleans_up_here() {
    let dev = device();
    let relay = Relay::new(|_, _, body: &Value| {
        if body["confirm"] == "Launch Crew" {
            Ok(json!({"ok": true, "id": SP, "roomsClosed": 1}))
        } else {
            Err("Type the Space name to confirm.".to_owned())
        }
    });
    assert_eq!(relay.run(&dev, |cx| delete(cx, &json!({"spaceId": SP, "confirm": "  "}))).unwrap_err(), "Type the Space name to confirm.");
    assert!(relay.calls().is_empty());
    assert_eq!(relay.run(&dev, |cx| delete(cx, &json!({"spaceId": SP, "confirm": "Launch"}))).unwrap_err(), "Type the Space name to confirm.");
    assert!(!local_space(&dev)["local"].is_null(), "a refused delete keeps this device's Space");

    let res = relay.run(&dev, |cx| delete(cx, &json!({"spaceId": SP, "confirm": "Launch Crew"}))).unwrap();
    assert_eq!(res["deleted"], true);
    assert_eq!(res["roomsClosed"], 1);
    assert_eq!(res["workspaceId"], dev.ws.as_str());
    assert_eq!(relay.calls()[1], ("DELETE".to_owned(), format!("/v1/spaces/{SP}"), json!({"confirm": "Launch Crew"})));
    assert_eq!(relay.calls().len(), 2, "no member calls for a deleted Space");
    assert!(local_space(&dev)["local"].is_null());
    dev.store.apply("workspace.get", json!({"workspaceId": dev.ws})).unwrap();
}

#[test]
fn delete_on_an_old_relay_or_an_already_deleted_space() {
    let dev = device();
    let old = Relay::new(|_, _, _: &Value| Err("Not found.".to_owned()));
    assert_eq!(old.run(&dev, |cx| delete(cx, &json!({"spaceId": SP, "confirm": "Launch Crew"}))).unwrap_err(), UPDATE_RELAY_DELETE);
    assert!(!local_space(&dev)["local"].is_null());

    let gone = Relay::new(|_, _, _: &Value| Err("Space not found.".to_owned()));
    let res = gone.run(&dev, |cx| delete(cx, &json!({"spaceId": SP, "confirm": "Launch Crew"}))).unwrap();
    assert_eq!(res["deleted"], true);
    assert_eq!(res["alreadyDeleted"], true);
    assert!(local_space(&dev)["local"].is_null());
}
