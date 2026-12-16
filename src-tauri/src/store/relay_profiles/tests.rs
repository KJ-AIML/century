use super::*;
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    io::Write,
    net::TcpListener,
};

#[derive(Default)]
pub(super) struct Fake {
    pub(super) values: RefCell<HashMap<String, String>>,
    pub(super) locked: Cell<bool>,
}
impl Vault for Fake {
    fn read(&self, id: &str) -> Result<String> {
        if self.locked.get() {
            return Err(LOCKED.into());
        }
        self.values
            .borrow()
            .get(id)
            .cloned()
            .ok_or_else(|| LOCKED.into())
    }
    fn write(&self, id: &str, key: &str) -> Result<()> {
        if self.locked.get() {
            return Err(LOCKED.into());
        }
        self.values.borrow_mut().insert(id.into(), key.into());
        Ok(())
    }
    fn delete(&self, id: &str) -> Result<()> {
        if self.locked.get() {
            return Err(LOCKED.into());
        }
        self.values.borrow_mut().remove(id);
        Ok(())
    }
}

fn fixture() -> Store {
    // Listing profiles now also reads Space bindings and the local team outbox.
    let store = Store::open(Path::new(":memory:")).unwrap();
    initialize(&store.db.lock().unwrap()).unwrap();
    store
}
fn ok(_: &str, key: &str) -> Result<Value> {
    if key == "invalid" {
        return Err("refused".into());
    }
    Ok(json!({"count":0,"names":[]}))
}

#[test]
fn origin_rules() {
    assert_eq!(
        origin("https://EXAMPLE.org:443/").unwrap(),
        "https://example.org"
    );
    for valid in [
        "http://127.0.0.1:3210",
        "http://[::1]:123",
        "http://localhost:3000",
    ] {
        assert!(origin(valid).is_ok())
    }
    for bad in [
        "file:///tmp",
        "https://user:pw@host",
        "http://localhost.evil",
        "https://@host",
        "http://example.com",
        "https://host/a/..",
        "https://host?x",
        "https://host#x",
        "https://host\\@evil",
    ] {
        assert!(origin(bad).is_err(), "{bad}");
    }
}

#[test]
fn vault_is_scoped_and_locked_access_fails_closed() {
    let store = fixture();
    let v = Fake::default();
    let call = |op, p| store.profiles(op, &p, &v, ok);
    let add = json!({"label":"Work","origin":"https://example.org","secret":"credential-one"});
    assert!(call("relay.test", add.clone()).is_ok());
    assert!(v.values.borrow().is_empty());
    v.locked.set(true);
    assert!(call("relay.add", add.clone()).is_err());
    assert_eq!(call("relay.list", json!({})).unwrap(), json!([]));
    v.locked.set(false);
    let rows = call("relay.add", add.clone()).unwrap();
    let id = field(&rows[0], "id");
    assert!(!rows.to_string().contains("credential-one"));
    assert!(rows[0].get("secret_ref").is_none());
    assert_eq!(v.read(id).unwrap(), "credential-one");
    call("relay.add", add).unwrap();
    assert_eq!(v.values.borrow().len(), 2);
    assert!(call(
        "relay.rotate",
        json!({"id":id,"origin":"https://elsewhere","secret":"different"})
    )
    .is_err());
    assert!(call("relay.rotate", json!({"id":id,"secret":"invalid"})).is_err());
    assert_eq!(v.read(id).unwrap(), "credential-one");
    call("relay.rotate", json!({"id":id,"secret":"different"})).unwrap();
    assert_eq!(v.read(id).unwrap(), "different");
    assert!(call("relay.disconnect", json!({"id":id,"generation":1})).is_err());
    call("relay.rename", json!({"id":id,"label":"New"})).unwrap();
    call("relay.disconnect", json!({"id":id})).unwrap();
    v.locked.set(true);
    let retry = call("relay.retry", json!({"id":id})).unwrap();
    assert_eq!(
        retry
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["id"] == id)
            .unwrap()["state"],
        "locked"
    );
    assert!(call("relay.remove", json!({"id":id})).is_err());
    v.locked.set(false);
    call("relay.retry", json!({"id":id})).unwrap();
    assert_eq!(
        call("relay.remove", json!({"id":id}))
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );
    assert!(v.read(id).is_err());
}

#[test]
fn every_dependency_blocks_removal_and_force_preserves_it() {
    for kind in ["space", "room", "invite", "pending", "revocation"] {
        let store = fixture();
        let v = Fake::default();
        let rows = store
            .profiles(
                "relay.add",
                &json!({"label":"Work","origin":"https://work.example","secret":"value"}),
                &v,
                ok,
            )
            .unwrap();
        let id = field(&rows[0], "id");
        store
            .db
            .lock()
            .unwrap()
            .execute(
                "INSERT INTO relay_profile_refs(relay_id,kind,local_id) VALUES(?1,?2,'local')",
                params![id, kind],
            )
            .unwrap();
        assert!(store
            .profiles("relay.remove", &json!({"id":id}), &v, ok)
            .is_err());
        assert!(v.read(id).is_ok());
        assert_eq!(
            store
                .profiles("relay.remove", &json!({"id":id,"force":true}), &v, ok)
                .unwrap(),
            json!([])
        );
        let rail = store
            .profiles("relay.list", &json!({"includeRemovedSpaces":true}), &v, ok)
            .unwrap();
        if kind == "space" {
            assert_eq!(rail[0]["state"], "removed");
            assert_eq!(rail[0]["spaces"][0]["localSpaceId"], "local");
        } else {
            assert_eq!(rail, json!([]));
        }
        let offline: i64 = store
            .db
            .lock()
            .unwrap()
            .query_row(
                "SELECT count(*) FROM relay_profile_work WHERE online=0",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(offline, 1);
        assert!(v.read(id).is_err());
    }
}

#[test]
#[ignore = "writes a temporary random profile in the OS credential vault"]
fn native_vault_round_trip() {
    let id = new_id();
    let key = new_id();
    Device.write(&id, &key).unwrap();
    let saved = Device.read(&id);
    Device.delete(&id).unwrap();
    assert!(saved.is_ok_and(|value| value == key));
    assert!(Device.read(&id).is_err());
}

#[test]
fn redirect_is_not_followed() {
    let sink = TcpListener::bind("127.0.0.1:0").unwrap();
    let dest = sink.local_addr().unwrap();
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", server.local_addr().unwrap());
    let worker = std::thread::spawn(move || {
        let (mut conn, _) = server.accept().unwrap();
        let mut buf = [0; 2048];
        let n = conn.read(&mut buf).unwrap();
        assert!(String::from_utf8_lossy(&buf[..n]).starts_with("GET /v1/spaces "));
        write!(conn,"HTTP/1.1 302 Found\r\nLocation: http://{dest}/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").unwrap();
    });
    assert!(probe(&url, "fixture")
        .unwrap_err()
        .to_string()
        .contains("redirect"));
    worker.join().unwrap();
    sink.set_nonblocking(true).unwrap();
    assert_eq!(
        sink.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}
