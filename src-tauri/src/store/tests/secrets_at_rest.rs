//! The relay secret and Space secrets stay in the local database only: never in the UI
//! snapshot, never in the search index, and the database file is private to this user.
use super::*;

const RELAY_SECRET: &str = "relaysecret-7f3a9c1e5b2d8f4a6c0e";
const SPACE_SECRET: &str = "spacesecret-2b4d6f8a0c1e3a5c7e9b";

fn seed(store: &Store) {
    // Locked migrations may retain the old credential until vault verification.
    store.test_execute("INSERT INTO team_relay_config VALUES(1,'https://relay.example.test',?1)", &[RELAY_SECRET]);
    store
        .team("space-secret-set", &json!({"spaceId": "sp1", "keyName": "OPENAI_KEY", "value": SPACE_SECRET}))
        .unwrap();
}

#[test]
fn secrets_never_reach_the_snapshot_or_the_search_index() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Secret Keeper");
    store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "Rotate keys", "goal": "relaysecret spacesecret"}))
        .unwrap();
    seed(&store);

    let snap = store.apply("snapshot", json!({})).unwrap().to_string();
    assert!(!snap.contains(RELAY_SECRET), "relay secret in the UI snapshot");
    assert!(!snap.contains(SPACE_SECRET), "Space secret in the UI snapshot");
    assert_eq!(store.apply("snapshot", json!({})).unwrap()["teamRelay"]["hasSecret"], false);
    assert!(store.team("relay-config-get", &json!({})).unwrap().is_null());

    for q in [RELAY_SECRET, SPACE_SECRET, "7f3a9c1e5b2d", "2b4d6f8a0c1e"] {
        let rows = store.apply("search.query", json!({"q": q, "scope": "all"})).unwrap();
        assert_eq!(rows["results"].as_array().unwrap().len(), 0, "{q} is searchable: {rows}");
    }
}

#[cfg(unix)]
#[test]
fn the_board_database_is_readable_by_its_owner_only() {
    use std::os::unix::fs::PermissionsExt;
    let dir = TempDir::new().unwrap();
    let db = dir.path().join("century.sqlite3");
    // A database left world-readable by an older build is tightened on the next open.
    std::fs::write(&db, b"").unwrap();
    std::fs::set_permissions(&db, std::fs::Permissions::from_mode(0o644)).unwrap();
    let store = Store::open(&db).unwrap();
    seed(&store);
    for suffix in ["", "-wal", "-shm"] {
        let mut name = db.as_os_str().to_owned();
        name.push(suffix);
        let path = std::path::PathBuf::from(name);
        if path.is_file() {
            let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600, "{} is {:o}", path.display(), mode);
        }
    }
}
