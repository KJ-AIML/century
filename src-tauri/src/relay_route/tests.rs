//! S6b gate: two recording mock relays (plus the legacy relay) serve the SAME Space, channel,
//! device and message IDs with distinct marker strings in their data and secrets. Every
//! request each one receives (path, auth secret / token, body) must hold none of the other
//! relays' markers.
use super::mock::Transport;
use super::*;
use crate::store::Store;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const ALPHA: &str = "0a000000-0000-4000-8000-00000000000a";
const BRAVO: &str = "0b000000-0000-4000-8000-00000000000b";
/// Every relay calls its Space this, and its message and device IDs are shared too.
const SPACE: &str = "space-1";

#[derive(Clone)]
struct Relay {
    /// Profile ID, or None for the legacy relay config.
    id: Option<&'static str>,
    origin: &'static str,
    mark: &'static str,
    secret: String,
    token: String,
    room: String,
    /// Local identities learnt while the test runs (Space, agent, card IDs): markers too.
    extra: Vec<String>,
}

impl Relay {
    fn new(id: Option<&'static str>, origin: &'static str, mark: &'static str, hex: char, room: &str) -> Self {
        Self {
            id,
            origin,
            mark,
            secret: format!("S3cret-{mark}-key"),
            token: hex.to_string().repeat(64),
            room: room.to_owned(),
            extra: Vec::new(),
        }
    }
    fn markers(&self) -> Vec<String> {
        let mut out = vec![
            self.mark.to_owned(),
            self.secret.to_lowercase(),
            self.origin.trim_start_matches("https://").to_owned(),
            self.token.clone(),
            self.room.clone(),
        ];
        out.extend(self.id.map(str::to_owned));
        out.extend(self.extra.iter().map(|s| s.to_lowercase()));
        out
    }
}

struct Mock {
    relays: Mutex<Vec<Relay>>,
    log: Mutex<Vec<(String, String, Value)>>,
    store: Store,
    /// A relay profile whose generation moves while its next sync call runs (rotation).
    bump: Mutex<Option<String>>,
    /// SQL another process runs while the vault waits for the person.
    during_vault: Mutex<Option<&'static str>>,
}

impl Mock {
    fn relay(&self, origin: &str) -> Option<Relay> {
        self.relays.lock().unwrap().iter().find(|r| r.origin == origin).cloned()
    }
    fn records(&self, origin: &str) -> Vec<(String, Value)> {
        self.log
            .lock()
            .unwrap()
            .iter()
            .filter(|(o, _, _)| o == origin)
            .map(|(_, op, v)| (op.clone(), v.clone()))
            .collect()
    }
    fn sync_calls(&self, origin: &str) -> Vec<Value> {
        self.records(origin)
            .into_iter()
            .filter(|(op, v)| op == "relay-api" && v["path"] == "/v1/spaces/sync")
            .map(|(_, v)| v)
            .collect()
    }
    fn clear(&self) {
        self.log.lock().unwrap().clear();
    }
    fn learn(&self, origin: &str, ids: &[&str]) {
        let mut relays = self.relays.lock().unwrap();
        let relay = relays.iter_mut().find(|r| r.origin == origin).unwrap();
        relay.extra.extend(ids.iter().map(|s| s.to_string()));
    }

    fn assert_isolated_or_empty(&self) {
        if !self.log.lock().unwrap().is_empty() {
            self.assert_isolated();
        }
    }

    /// Every recorded request to one relay lacks the markers of every other relay.
    fn assert_isolated(&self) {
        let relays = self.relays.lock().unwrap().clone();
        let log = self.log.lock().unwrap();
        assert!(!log.is_empty());
        for (origin, op, record) in log.iter() {
            let text = record.to_string().to_lowercase();
            for other in relays.iter().filter(|r| r.origin != origin) {
                for marker in other.markers() {
                    assert!(
                        !text.contains(&marker),
                        "{op} to {origin} carries {marker} of {}: {text}",
                        other.origin
                    );
                }
            }
        }
    }

    fn answer(&self, relay: &Relay, op: &str, b: &Value) -> Result<Value, String> {
        let (origin, mark, room) = (relay.origin, relay.mark, relay.room.as_str());
        Ok(match op {
            "relay-check" => json!({"ok": true, "service": "century-relay", "changes": 1}),
            "relay-create" => json!({"roomId": format!("hosted-{mark}"), "url": format!("{origin}/r/hosted-{mark}"),
                "adminToken": relay.token, "tokens": [relay.token, relay.token], "ca": "system"}),
            "relay-invite" => json!({"tokens": [relay.token, relay.token], "url": b["url"], "roomId": format!("hosted-{mark}")}),
            "relay-revoke" => json!({"ok": true}),
            "enroll" => json!({"taskId": b["invite"]["taskId"], "liveAfter": 0}),
            "sync" => json!({"taskId": b["hostTask"], "members": [], "messages": [{"id": "msg-1", "body": format!("from {mark}")}],
                "acked": [], "more": false}),
            "file-upload" => json!({"id": uuid::Uuid::new_v4().to_string()}),
            "file-get" => json!({}),
            "relay-api" => {
                let path = b["path"].as_str().unwrap_or_default();
                let method = b["method"].as_str().unwrap_or_default();
                if let Some(id) = path_space_id(path).filter(|id| *id != "sync") {
                    if id != SPACE && !id.starts_with("remote-") {
                        return Err("Space not found.".into());
                    }
                }
                match (method, path.split('?').next().unwrap_or_default()) {
                    ("GET", "/v1/spaces") => json!({"spaces": [{"id": SPACE, "name": format!("Space {mark}")}]}),
                    ("POST", "/v1/spaces") => json!({"space": {"id": SPACE, "name": format!("Space {mark}")}}),
                    ("POST", "/v1/spaces/sync") => {
                        if let Some(bumped) = self.bump.lock().unwrap().take() {
                            self.store.test_execute(
                                "UPDATE relay_profiles SET generation=generation+1 WHERE id=?1",
                                &[&bumped],
                            );
                        }
                        let mut spaces = serde_json::Map::new();
                        for s in b["body"]["spaces"].as_array().into_iter().flatten() {
                            spaces.insert(
                                s["id"].as_str().unwrap().to_owned(),
                                json!({"rev": 2, "metaRev": 1, "presence": format!("p-{mark}"),
                                    "rooms": {room: [3, 1]}, "devices": []}),
                            );
                        }
                        json!({"spaces": spaces})
                    }
                    ("GET", p) if p == format!("/v1/spaces/{SPACE}") => json!({
                        "space": {"id": SPACE, "name": format!("Space {mark}"), "slug": SPACE,
                            "wsFolderName": format!("{mark}-ws"), "pinnedBrief": format!("Brief {mark}")},
                        "channels": [{"id": "general", "kind": "chat", "name": "general",
                            "topic": format!("topic {mark}"), "roomId": room}],
                        "files": [{"relPath": format!("docs/{mark}.md"), "content": format!("doc {mark}")}],
                        "issues": [], "boardCards": [], "devices": []}),
                    ("POST", p) if p.ends_with("/join-token") => json!({"roomId": room,
                        "url": format!("{origin}/r/{room}"), "ca": "system", "token": relay.token, "title": "general"}),
                    ("GET", p) if p.ends_with("/messages") => json!({"meta": []}),
                    ("DELETE", p) if p.ends_with("/files") => json!({"ok": true, "removed": b["body"]["ids"].as_array().map(Vec::len),
                        "freed": 1, "deleted": [], "used": 0, "count": 0, "cap": 1}),
                    ("PUT", p) if p.ends_with("/files") => json!({"file": {"relPath": b["body"]["relPath"]}}),
                    _ => json!({"ok": true, "from": mark}),
                }
            }
            other => return Err(format!("unexpected bridge op {other}")),
        })
    }
}

impl Transport for Mock {
    fn bridge(&self, op: &str, binding: &Value) -> Result<Value, String> {
        let url = binding["url"]
            .as_str()
            .or_else(|| binding["invite"]["url"].as_str())
            .unwrap_or_default();
        let origin = origin_of(url).ok_or("no origin")?;
        let relay = self.relay(&origin).ok_or_else(|| format!("no relay at {origin}"))?;
        let mut record = binding.clone();
        if op == "sync" {
            // What the Node bridge sends with a room sync: this binding's local outbox.
            record["posts"] = self.store.team("team-outbox", binding).unwrap_or(Value::Null);
        }
        if op == "file-upload" {
            record["bytes"] = json!(std::fs::read_to_string(binding["file"].as_str().unwrap()).unwrap_or_default());
        }
        self.log.lock().unwrap().push((origin.clone(), op.to_owned(), record));
        self.answer(&relay, op, binding)
    }
    fn secret(&self, secret_ref: &str) -> Option<String> {
        if let Some(sql) = self.during_vault.lock().unwrap().take() {
            self.store.test_execute(sql, &[]);
        }
        self.relays
            .lock()
            .unwrap()
            .iter()
            .find(|r| r.id == Some(secret_ref))
            .map(|r| r.secret.clone())
    }
}

struct Fixture {
    dir: tempfile::TempDir,
    db: PathBuf,
    team: Arc<Team>,
    mock: Arc<Mock>,
}

fn fixture(relays: Vec<Relay>) -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("board.db");
    let store = Store::open(&db).unwrap();
    for r in &relays {
        match r.id {
            Some(id) => {
                store.test_execute(
                    "INSERT INTO relay_profiles(id,label,canonical_origin,secret_ref,state,generation,created_at)
                    VALUES(?1,?2,?3,?1,'connected',1,0)",
                    &[id, r.mark, r.origin],
                );
            }
            None => {
                // Reproduce a pre-migration singleton for the legacy isolation cases.
                store.test_execute("DELETE FROM relay_upgrade", &[]);
                store
                    .team("relay-config-set", &json!({"url": r.origin, "secret": r.secret}))
                    .unwrap();
            }
        }
    }
    let mock = Arc::new(Mock {
        relays: Mutex::new(relays),
        log: Mutex::default(),
        store: store.clone(),
        bump: Mutex::default(),
        during_vault: Mutex::default(),
    });
    mock::install(&db, mock.clone());
    let team = Arc::new(Team::detached(store, db.clone()));
    Fixture { dir, db, team, mock }
}

struct Joined {
    space: String,
    agent: String,
    channel: String,
    workspace: String,
}

fn onboard(f: &Fixture, relay: &Relay) -> Result<Joined, String> {
    let out = crate::spaces::dispatch_space(
        &f.team,
        "desktop.spaceOnboard",
        &json!({"spaceId": SPACE, "relayId": relay.id, "wsFolderName": format!("{}-ws", relay.mark),
            "pathMode": "custom", "customBase": f.dir.path().join("base"), "agentMode": "clean",
            "provider": "Claude", "agentName": format!("Agent {}", relay.mark), "channelIds": ["general"]}),
    )?;
    let ws = f
        .team
        .store()
        .team("space-local-get", &json!({"spaceId": out["spaceId"]}))?["local"]["workspaceId"]
        .as_str()
        .unwrap()
        .to_owned();
    Ok(Joined {
        space: out["spaceId"].as_str().unwrap().to_owned(),
        agent: out["sessionId"].as_str().unwrap().to_owned(),
        channel: out["channels"][0]["localTaskId"].as_str().unwrap().to_owned(),
        workspace: ws,
    })
}

fn post(f: &Fixture, j: &Joined, body: &str) {
    f.team
        .store()
        .apply("message.post", json!({"taskId": j.channel, "sessionId": j.agent, "body": body}))
        .unwrap();
}

fn alpha() -> Relay {
    Relay::new(Some(ALPHA), "https://relay-alpha.test", "alphamark", 'a', "room-alpha")
}
fn bravo() -> Relay {
    Relay::new(Some(BRAVO), "https://relay-bravo.test", "bravomark", 'b', "room-bravo")
}
fn legacy() -> Relay {
    Relay::new(None, "https://legacy.test", "legacymark", 'c', "room-legacy")
}

#[test]
fn two_mock_relays_with_identical_ids_never_see_each_others_markers() {
    let mut relays = vec![legacy(), alpha(), bravo()];
    let f = fixture(relays.clone());
    let mut joined = HashMap::new();
    // Legacy first: its local ID is the relay's ("space-1"); the profiles get fresh local IDs.
    for relay in &relays {
        let j = onboard(&f, relay).unwrap_or_else(|e| panic!("onboard {}: {e}", relay.mark));
        f.mock.learn(relay.origin, &[&j.agent, &j.channel, &j.workspace]);
        if relay.id.is_some() {
            assert_ne!(j.space, SPACE, "a profile Space gets its own local ID");
            f.mock.learn(relay.origin, &[&j.space]);
        } else {
            assert_eq!(j.space, SPACE, "a legacy Space keeps its ID");
        }
        joined.insert(relay.mark, j);
    }
    // Detached v5 clients must not read a singleton. Migrate its original binding
    // first, preserving its local ID even though both newer relays use the same ID.
    const IMPORTED: &str = "0c000000-0000-4000-8000-00000000000c";
    f.team.store().migrate_fixture(IMPORTED);
    relays[0].id = Some(IMPORTED);
    f.mock.relays.lock().unwrap()[0].id = Some(IMPORTED);
    assert_eq!(f.team.space_context(SPACE, None).unwrap().relay_id.as_deref(), Some(IMPORTED));
    let dir = f.dir.path().to_path_buf();
    for relay in &relays {
        let j = &joined[relay.mark];
        let mark = relay.mark;
        // Discovery and detail.
        let list = crate::spaces::dispatch_space(&f.team, "desktop.spaceList", &json!({"relayId": relay.id})).unwrap();
        assert_eq!(list["spaces"][0]["name"], format!("Space {mark}"));
        let detail = crate::spaces::dispatch_space(&f.team, "desktop.spaceDetail", &json!({"spaceId": j.space})).unwrap();
        assert_eq!(detail["space"]["name"], format!("Space {mark}"));
        assert_eq!(detail["space"]["id"], j.space.as_str());
        // Chat post, synced over the channel room.
        post(&f, j, &format!("hello {mark}"));
        // Upload a chat attachment.
        let file = dir.join(format!("file-{mark}.txt"));
        std::fs::write(&file, format!("file body {mark}")).unwrap();
        crate::attachments::add(&f.team, &json!({"taskId": j.channel, "path": file})).unwrap();
        // CLI: share a file and read the message overlay (century-board, detached Team).
        let shared = dir.join(format!("share-{mark}.md"));
        std::fs::write(&shared, format!("shared {mark}")).unwrap();
        crate::space_work::agent_command(
            &f.db,
            "share",
            &[shared.to_string_lossy().into_owned(), "--session".into(), j.agent.clone(), "--space".into(), j.space.clone()],
        )
        .unwrap();
        crate::space_channels::refresh_message_overlay(&f.db, &j.channel);
        // The channel's file space: a list, then a delete in calls of 500 files at most.
        let files = |op: &str, extra: Value| {
            let mut p = json!({"spaceId": j.space, "channelId": "general"});
            p.as_object_mut().unwrap().extend(extra.as_object().unwrap().clone());
            crate::spaces::dispatch_space(&f.team, op, &p)
        };
        assert_eq!(files("desktop.spaceChannelFiles", json!({"summary": true})).unwrap()["supported"], true);
        assert!(files("desktop.spaceChannelFilesDelete", json!({"ids": []})).is_err());
        assert!(files("desktop.spaceChannelFilesDelete", json!({"ids": ["../x"]})).is_err());
        let ids: Vec<String> = (0..501).map(|_| uuid::Uuid::new_v4().to_string()).collect();
        assert_eq!(files("desktop.spaceChannelFilesDelete", json!({"ids": ids, "by": "KJ"})).unwrap()["removed"], 501);
        let sizes: Vec<usize> = f.mock.records(relay.origin).iter()
            .filter(|(_, v)| v["method"] == "DELETE" && v["path"].as_str().is_some_and(|p| p.ends_with("/files")))
            .map(|(_, v)| v["body"]["ids"].as_array().unwrap().len()).collect();
        assert_eq!(sizes, [500, 1]);
        // Invite: host a group chat on this relay (relay-create + enroll its local agent).
        let group = f
            .team
            .store()
            .apply("task.create", json!({"workspaceId": j.workspace, "title": format!("Group {mark}"), "participantIds": [j.agent]}))
            .unwrap()["id"]
            .as_str()
            .unwrap()
            .to_owned();
        f.mock.learn(relay.origin, &[&group]);
        let invite = f.team.relay_invite(&json!({"taskId": group, "relayId": relay.id})).unwrap();
        assert!(invite["url"].as_str().unwrap().starts_with(relay.origin));
        // A second invite reuses the hosted room on the same relay.
        f.team.relay_invite(&json!({"taskId": group})).unwrap();
        // Presence.
        crate::spaces::dispatch_space(&f.team, "desktop.spaceHeartbeat", &json!({"spaceId": j.space})).unwrap();
    }
    // The sync engine: every partition on its own.
    crate::space_sync::test_turn(&f.team);

    for relay in &relays {
        let records = f.mock.records(relay.origin);
        let ops: Vec<&str> = records.iter().map(|(op, _)| op.as_str()).collect();
        for op in ["relay-api", "enroll", "sync", "file-upload", "relay-create", "relay-invite"] {
            assert!(ops.contains(&op), "{} never got {op}: {ops:?}", relay.mark);
        }
        let text = Value::Array(records.iter().map(|(_, v)| v.clone()).collect()).to_string();
        for needle in [format!("hello {}", relay.mark), format!("file body {}", relay.mark), format!("shared {}", relay.mark)] {
            assert!(text.contains(&needle), "{} never got {needle}", relay.mark);
        }
        assert!(text.contains(&format!("/v1/spaces/{SPACE}/presence")));
        // One sync call, about this relay's own Space only, under the relay's ID.
        let syncs = f.mock.sync_calls(relay.origin);
        assert_eq!(syncs.len(), 1, "{}", relay.mark);
        let ids: Vec<&str> = syncs[0]["body"]["spaces"].as_array().unwrap().iter().map(|s| s["id"].as_str().unwrap()).collect();
        assert_eq!(ids, vec![SPACE]);
        assert_eq!(syncs[0]["secret"], relay.secret.as_str());
    }
    f.mock.assert_isolated();

    // Each Space's sync state came from its own relay, under this device's ID.
    let state = f.team.sync_engine().state();
    for relay in &relays {
        let j = &joined[relay.mark];
        assert_eq!(state["spaces"][&j.space]["presence"], format!("p-{}", relay.mark));
    }

    // Leave the Space on A: its member removal and last presence go to A only.
    f.mock.clear();
    let a = &joined["alphamark"];
    crate::spaces::dispatch_space(&f.team, "desktop.spaceLeave", &json!({"spaceId": a.space})).unwrap();
    assert_leave_went_to(&f, "https://relay-alpha.test", &a.agent);
    f.mock.assert_isolated();
}

/// The Leave calls (member DELETE, presence `left`) reached `origin`, and only `origin`.
fn assert_leave_went_to(f: &Fixture, origin: &str, agent: &str) {
    let calls: Vec<Value> = f
        .mock
        .records(origin)
        .into_iter()
        .filter(|(op, _)| op == "relay-api")
        .map(|(_, v)| v)
        .collect();
    assert!(calls.iter().any(|c| c["method"] == "DELETE"
        && c["path"] == format!("/v1/spaces/{SPACE}/channels/general/members/{agent}")), "{calls:?}");
    assert!(calls.iter().any(|c| c["path"] == format!("/v1/spaces/{SPACE}/presence") && c["body"]["left"] == true));
    for other in ["https://legacy.test", "https://relay-alpha.test", "https://relay-bravo.test"] {
        if other != origin {
            assert!(f.mock.records(other).is_empty(), "Leave reached {other}");
        }
    }
}

#[test]
fn leave_uses_the_spaces_own_relay_and_skips_a_paused_one() {
    let f = fixture(vec![legacy(), alpha(), bravo()]);
    let a = onboard(&f, &alpha()).unwrap();
    let b = onboard(&f, &bravo()).unwrap();
    f.mock.clear();
    crate::spaces::dispatch_space(&f.team, "desktop.spaceLeave", &json!({"spaceId": a.space})).unwrap();
    assert_leave_went_to(&f, "https://relay-alpha.test", &a.agent);
    // A paused profile: the Space is still forgotten here, and no relay hears anything.
    f.team
        .store()
        .test_execute("UPDATE relay_profiles SET state='disconnected' WHERE id=?1", &[BRAVO]);
    f.mock.clear();
    crate::spaces::dispatch_space(&f.team, "desktop.spaceLeave", &json!({"spaceId": b.space})).unwrap();
    assert!(f.mock.log.lock().unwrap().is_empty(), "nothing is sent for a paused relay");
    let local = f.team.store().team("space-local-get", &json!({"spaceId": b.space})).unwrap();
    assert!(local["local"].is_null());
}

fn propose(f: &Fixture, j: &Joined, tag: Option<&str>) -> (String, Result<Value, String>) {
    let mut spec = json!({"v": 1, "id": "prop-1", "kind": "setup", "proposal": {"summary": "s", "brief": "brief"}});
    if let Some(tag) = tag {
        spec["spaceId"] = json!(tag);
    }
    let post = f
        .team
        .store()
        .apply("message.post", json!({"taskId": j.channel, "sessionId": j.agent,
            "body": format!("Setup proposal\n{}{}", crate::prompts::REQUEST_TAG, spec)}))
        .unwrap();
    let id = post["id"].as_str().or(post["message"]["id"].as_str()).unwrap().to_owned();
    f.mock.clear();
    let out = crate::setup_propose::dispatch(
        &f.team,
        "desktop.spaceSetupApply",
        &json!({"taskId": j.channel, "messageId": id}),
    );
    (id, out)
}

#[test]
fn a_remote_setup_proposal_changes_only_its_cards_space() {
    let f = fixture(vec![legacy(), alpha()]);
    onboard(&f, &legacy()).unwrap();
    let a = onboard(&f, &alpha()).unwrap();
    // A peer's own local ID (unknown here) or another Space: rejected before any I/O.
    for tag in ["0f000000-0000-4000-8000-0000000000ff", SPACE_LEGACY_OTHER] {
        let (_, out) = propose(&f, &a, Some(tag));
        assert!(out.unwrap_err().contains("another Space"), "{tag}");
        assert!(f.mock.log.lock().unwrap().is_empty(), "{tag}");
    }
    // The relay's ID, this device's ID or no tag: the card's own Space on A, nowhere else.
    for tag in [Some(SPACE), Some(a.space.as_str()), None] {
        let (_, _out) = propose(&f, &a, tag);
        assert!(!f.mock.records("https://relay-alpha.test").is_empty(), "{tag:?}");
        assert!(f.mock.records("https://legacy.test").is_empty(), "{tag:?}");
    }
}
const SPACE_LEGACY_OTHER: &str = "space-2";

#[test]
fn watched_ids_reach_the_legacy_relay_only_when_positively_legacy() {
    let f = fixture(vec![legacy(), alpha()]);
    // (a) A Space whose profile was force-removed: its local ID is never sent to legacy.
    let locals = bind_many(&f, ALPHA, 1);
    f.team
        .store()
        .test_execute("UPDATE relay_profiles SET state='removed' WHERE id=?1", &[ALPHA]);
    f.team.sync_engine().set_activity(&json!({"watch": [locals[0], "fresh-legacy"]}));
    crate::space_sync::test_turn(&f.team);
    let legacy_ids: Vec<String> = f
        .mock
        .sync_calls("https://legacy.test")
        .iter()
        .flat_map(|s| s["body"]["spaces"].as_array().cloned().unwrap_or_default())
        .map(|s| s["id"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(legacy_ids, vec!["fresh-legacy".to_owned()]);
    assert!(f.mock.records("https://relay-alpha.test").is_empty());
}

#[test]
fn a_space_discovered_on_a_profile_is_watched_only_on_that_profile() {
    let f = fixture(vec![legacy(), alpha()]);
    // (b) Discovery on A: "space-1" is A's ID now, never the legacy relay's.
    crate::spaces::dispatch_space(&f.team, "desktop.spaceList", &json!({"relayId": ALPHA})).unwrap();
    f.team.sync_engine().set_activity(&json!({"watch": [SPACE]}));
    f.mock.clear();
    crate::space_sync::test_turn(&f.team);
    assert!(f.mock.sync_calls("https://legacy.test").is_empty());
    assert!(f.mock.sync_calls("https://relay-alpha.test").is_empty());
    // Watched with its relay: synced on A only, under "{relay}:{id}".
    f.team
        .sync_engine()
        .set_activity(&json!({"watch": [{"spaceId": SPACE, "relayId": ALPHA}]}));
    crate::space_sync::test_turn(&f.team);
    let syncs = f.mock.sync_calls("https://relay-alpha.test");
    assert_eq!(syncs.len(), 1);
    assert_eq!(syncs[0]["body"]["spaces"][0]["id"], SPACE);
    assert!(syncs[0]["body"]["spaces"][0].get("heartbeat").is_none());
    assert!(f.mock.sync_calls("https://legacy.test").is_empty());
    let state = f.team.sync_engine().state();
    assert_eq!(state["spaces"][format!("{ALPHA}:{SPACE}")]["presence"], "p-alphamark");
    // Paused: skipped.
    f.team
        .store()
        .test_execute("UPDATE relay_profiles SET state='disconnected' WHERE id=?1", &[ALPHA]);
    f.mock.clear();
    crate::space_sync::test_turn(&f.team);
    assert!(f.mock.sync_calls("https://relay-alpha.test").is_empty());
    f.mock.assert_isolated_or_empty();
}

#[test]
fn an_agent_cli_reaches_only_spaces_on_its_own_relay() {
    let f = fixture(vec![legacy(), alpha(), bravo()]);
    onboard(&f, &legacy()).unwrap();
    let a = onboard(&f, &alpha()).unwrap();
    let b = onboard(&f, &bravo()).unwrap();
    let file = f.dir.path().join("x.md");
    std::fs::write(&file, "x").unwrap();
    f.mock.clear();
    for target in [b.space.as_str(), SPACE] {
        let err = crate::space_work::agent_command(
            &f.db,
            "share",
            &[file.to_string_lossy().into_owned(), "--session".into(), a.agent.clone(), "--space".into(), target.into()],
        )
        .unwrap_err();
        assert!(err.contains("another relay"), "{target}: {err}");
    }
    assert!(f.mock.log.lock().unwrap().is_empty());
    crate::space_work::agent_command(
        &f.db,
        "share",
        &[file.to_string_lossy().into_owned(), "--session".into(), a.agent.clone(), "--space".into(), a.space.clone()],
    )
    .unwrap();
    assert!(!f.mock.records("https://relay-alpha.test").is_empty());
    f.mock.assert_isolated();
}

#[test]
fn a_paused_relay_keeps_its_work_queued_while_the_others_sync() {
    let f = fixture(vec![alpha(), bravo()]);
    let a = onboard(&f, &alpha()).unwrap();
    let b = onboard(&f, &bravo()).unwrap();
    f.team
        .store()
        .test_execute("UPDATE relay_profiles SET state='disconnected' WHERE id=?1", &[BRAVO]);
    f.mock.clear();
    post(&f, &a, "fresh alphamark");
    post(&f, &b, "queued bravomark");
    crate::space_sync::test_turn(&f.team);
    assert!(f.mock.records("https://relay-bravo.test").is_empty(), "nothing reaches a paused relay");
    assert_eq!(f.mock.sync_calls("https://relay-alpha.test").len(), 1);
    let alpha_text = Value::Array(f.mock.records("https://relay-alpha.test").into_iter().map(|(_, v)| v).collect()).to_string();
    assert!(alpha_text.contains("fresh alphamark"));
    // B's post is still waiting in its outbox, and direct calls fail before any I/O.
    let outbox = f
        .team
        .store()
        .team("team-outbox", &json!({"taskId": b.channel, "sessionId": b.agent}))
        .unwrap();
    assert!(outbox.to_string().contains("queued bravomark"));
    let profile = |id: &str| {
        let rows = f.team.store().relay_profile("relay.list", &json!({})).unwrap();
        rows.as_array().unwrap().iter().find(|row| row["id"] == id).unwrap().clone()
    };
    assert!(profile(ALPHA)["lastSync"].is_number());
    assert!(profile(BRAVO)["lastSync"].is_null());
    // Onboarding can queue a pinned brief as well as the explicit post.
    let queued = outbox.as_array().unwrap().len();
    assert_eq!(profile(BRAVO)["waiting"], queued);
    let sync = crate::spaces::dispatch_space(&f.team, "desktop.spaceSyncState", &json!({})).unwrap();
    assert_eq!(sync["relays"][BRAVO]["waiting"], queued);
    let err = crate::spaces::dispatch_space(&f.team, "desktop.spaceDetail", &json!({"spaceId": b.space})).unwrap_err();
    assert!(err.contains("paused"), "{err}");
    let link = json!({"taskId": b.channel, "sessionId": b.agent});
    let links = f.team.store().team("team-bindings", &json!({})).unwrap();
    let link = links.as_array().unwrap().iter().find(|l| l["taskId"] == link["taskId"]).unwrap().clone();
    assert!(f.team.sync_page(&link).unwrap_err().contains("paused"));
    assert!(f.mock.records("https://relay-bravo.test").is_empty());
    assert_eq!(f.team.sync_engine().state()["relays"][BRAVO]["paused"], true);
    f.mock.assert_isolated();

    // Back online: B's queued post goes to B, and only to B.
    f.team
        .store()
        .test_execute("UPDATE relay_profiles SET state='connected' WHERE id=?1", &[BRAVO]);
    f.mock.clear();
    crate::space_sync::test_turn(&f.team);
    let bravo_text = Value::Array(f.mock.records("https://relay-bravo.test").into_iter().map(|(_, v)| v).collect()).to_string();
    assert!(bravo_text.contains("queued bravomark"));
    assert!(profile(BRAVO)["lastSync"].is_number());
    // The mock returns no acknowledgements. Reconnecting alone can't clear posts.
    assert_eq!(profile(BRAVO)["waiting"], queued);
    f.mock.assert_isolated();
}

fn bind_many(f: &Fixture, relay: &str, n: usize) -> Vec<String> {
    let folder = f.dir.path().join("many");
    std::fs::create_dir_all(&folder).unwrap();
    let ws = f
        .team
        .store()
        .apply("workspace.create", json!({"name": "Many", "path": folder}))
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    (0..n)
        .map(|i| {
            let local = uuid::Uuid::new_v4().to_string();
            f.team
                .store()
                .team(
                    "space-bind-save",
                    &json!({"spaceId": local, "slug": format!("s{i}"), "name": format!("S{i}"), "workspaceId": ws,
                        "localWsPath": folder, "relayId": relay, "remoteSpaceId": format!("remote-{i}")}),
                )
                .unwrap();
            local
        })
        .collect()
}

#[test]
fn thirty_three_spaces_on_one_relay_take_two_sync_requests() {
    let f = fixture(vec![alpha()]);
    let locals = bind_many(&f, ALPHA, 33);
    crate::space_sync::test_turn(&f.team);
    let syncs = f.mock.sync_calls("https://relay-alpha.test");
    let sizes: Vec<usize> = syncs.iter().map(|s| s["body"]["spaces"].as_array().unwrap().len()).collect();
    assert_eq!(sizes, vec![32, 1]);
    let state = f.team.sync_engine().state();
    for local in &locals {
        assert_eq!(state["spaces"][local]["presence"], "p-alphamark", "{local}");
    }
    // The relay only ever saw its own IDs, never this device's.
    let text = Value::Array(syncs).to_string();
    assert!(locals.iter().all(|l| !text.contains(l.as_str())));
}

#[test]
fn a_profile_changed_while_the_vault_waits_sends_nothing() {
    let f = fixture(vec![alpha()]);
    bind_many(&f, ALPHA, 1);
    for sql in [
        "UPDATE relay_profiles SET generation=generation+1",
        "UPDATE relay_profiles SET state='disconnected'",
    ] {
        let row = f.team.store().relay_route("route-profile", &json!({"relayId": ALPHA})).unwrap();
        let ctx = RelayContext::from_store(&row).unwrap();
        assert!(f.team.credentials(&ctx).is_ok());
        *f.mock.during_vault.lock().unwrap() = Some(sql);
        assert!(f.team.credentials(&ctx).is_err(), "{sql}");
    }
}

#[test]
fn a_sync_answer_from_an_older_generation_is_ignored() {
    let f = fixture(vec![alpha()]);
    let locals = bind_many(&f, ALPHA, 2);
    *f.mock.bump.lock().unwrap() = Some(ALPHA.to_owned());
    crate::space_sync::test_turn(&f.team);
    assert_eq!(f.mock.sync_calls("https://relay-alpha.test").len(), 1);
    let state = f.team.sync_engine().state();
    for local in &locals {
        assert!(state["spaces"].get(local).is_none(), "stale answer applied for {local}");
    }
    // The next turn runs on the new generation and is applied.
    crate::space_sync::test_turn(&f.team);
    let state = f.team.sync_engine().state();
    assert_eq!(state["spaces"][&locals[0]]["presence"], "p-alphamark");
}

#[test]
fn identical_room_ids_on_two_relays_fail_closed_before_enrollment() {
    let mut b = bravo();
    b.room = "room-alpha".into();
    let f = fixture(vec![alpha(), b.clone()]);
    onboard(&f, &alpha()).unwrap();
    let err = onboard(&f, &b).err().expect("a second relay's identical room is never merged");
    assert!(err.contains("another relay"), "{err}");
    let ops: Vec<String> = f.mock.records(b.origin).into_iter().map(|(op, _)| op).collect();
    assert!(!ops.iter().any(|op| op == "enroll" || op == "sync"), "{ops:?}");
}

#[test]
fn invite_endpoints_and_unbound_ids_never_reach_another_relay() {
    let f = fixture(vec![alpha(), bravo()]);
    let a = onboard(&f, &alpha()).unwrap();
    f.mock.clear();
    // A room invitation for B never enrolls or syncs a card bound to A.
    let invite = json!({"url": "https://relay-bravo.test/r/room-alpha", "ca": "system",
        "token": "b".repeat(64), "taskId": "room-alpha"});
    let err = f.team.check_room(&a.channel, &invite).unwrap_err();
    assert!(err.contains("another relay"), "{err}");
    // A join with an explicit profile only accepts that profile's origin.
    let code = crate::team::encode_invite_code(&invite).unwrap();
    let err = f
        .team
        .join_code(&json!({"code": code, "relayId": ALPHA, "taskId": a.channel, "sessionId": a.agent}))
        .unwrap_err();
    assert!(err.contains("another relay"), "{err}");
    // The relay's ID of a Space bound to a profile is never sent to the legacy relay, and a
    // bound Space never moves to another profile.
    let err = f.team.space_api("GET", &format!("/v1/spaces/{SPACE}"), None).unwrap_err();
    assert!(err.contains("Choose the relay"), "{err}");
    let err = f.team.space_context(&a.space, Some(BRAVO)).unwrap_err();
    assert!(err.contains("another relay"), "{err}");
    // A context only reaches its own Space.
    let ctx = f.team.space_context(&a.space, None).unwrap();
    assert!(f.team.relay_call(&ctx, "GET", "/v1/spaces/other", None).is_err());
    assert!(f.mock.log.lock().unwrap().is_empty(), "nothing was sent");
}

#[test]
fn paths_are_translated_only_for_their_own_space() {
    let ctx = RelayContext {
        relay_id: Some(ALPHA.into()),
        generation: 1,
        origin: "https://relay-alpha.test".into(),
        label: "A".into(),
        path_id: Some("local-1".into()),
        remote_space_id: Some("space-1".into()),
        local_space_id: Some("local-1".into()),
        work: None,
    };
    assert_eq!(ctx.relay_path("/v1/spaces/local-1").unwrap(), "/v1/spaces/space-1");
    assert_eq!(
        ctx.relay_path("/v1/spaces/local-1/channels/c/messages?after=3").unwrap(),
        "/v1/spaces/space-1/channels/c/messages?after=3"
    );
    assert!(ctx.relay_path("/v1/spaces/local-10").is_err());
    assert!(ctx.relay_path("/v1/spaces/sync").is_err());
    assert!(ctx.relay_path("/v1/spaces/local-1/../x").is_err());
    let body = ctx.relay_body(Some(&json!({"spaceId": "local-1", "relayId": ALPHA, "x": 1}))).unwrap();
    assert_eq!(body, json!({"spaceId": "space-1", "x": 1}));
    let wide = RelayContext { path_id: None, remote_space_id: None, local_space_id: None, ..ctx };
    assert!(wide.relay_path("/v1/spaces/sync").is_ok());
    assert!(wide.relay_path("/v1/spaces").is_ok());
    assert!(wide.relay_path("/v1/spaces/space-1").is_err());
    assert_eq!(path_space_id("/v1/spaces/abc?x=1"), Some("abc"));
    assert_eq!(origin_of("https://Relay.Example:443/r/x").as_deref(), Some("https://relay.example"));
    assert!(requested_relay(&json!({"relayId": "../x"})).is_err());
    assert_eq!(requested_relay(&json!({"relayId": ""})).unwrap(), None);
    let _ = Path::new("");
}

/// The setup screen changes a Space before this device has joined it: folders and repos ticked in
/// step 1, the brief, files and channels. Each goes to the relay the screen names.
#[test]
fn setup_edits_reach_the_named_relay_before_the_space_is_joined() {
    let f = fixture(vec![legacy(), alpha(), bravo()]);
    crate::spaces::dispatch_space(&f.team, "desktop.spaceDetail", &json!({"spaceId": SPACE, "relayId": ALPHA})).unwrap();
    let edits = [
        ("desktop.spaceUpdate", json!({"folders": ["repos", "docs", "designs"], "repos": [{"name": "site", "url": "https://github.com/org/site.git"}]})),
        ("desktop.spaceUpdate", json!({"pinnedBrief": "Read rules first."})),
        ("desktop.spaceFileSave", json!({"relPath": "docs/a.md", "content": "x"})),
        ("desktop.spaceFileDelete", json!({"relPath": "docs/a.md"})),
        ("desktop.spaceCreateChannel", json!({"name": "qa", "kind": "chat"})),
        ("desktop.spaceChannelUpdate", json!({"channelId": "general", "topic": "t"})),
        ("desktop.spaceChannelOrder", json!({"ids": ["general"]})),
        ("desktop.spaceChannelDelete", json!({"channelId": "qa", "confirm": "qa"})),
    ];
    let send = |op: &str, edit: &Value, space: &str, relay: Option<&str>| {
        let mut p = edit.clone();
        p["spaceId"] = json!(space);
        if let Some(relay) = relay {
            p["relayId"] = json!(relay);
        }
        crate::spaces::dispatch_space(&f.team, op, &p)
    };
    for (op, edit) in &edits {
        f.mock.clear();
        assert!(send(op, edit, SPACE, None).unwrap_err().contains("Choose the relay"), "{op}");
        assert!(f.mock.log.lock().unwrap().is_empty(), "{op}: nothing without a relay");
        send(op, edit, SPACE, Some(ALPHA)).unwrap_or_else(|e| panic!("{op}: {e}"));
        let log = f.mock.log.lock().unwrap();
        assert!(!log.is_empty() && log.iter().all(|(origin, _, _)| origin == "https://relay-alpha.test"), "{op}");
        assert!(log.iter().all(|(_, _, sent)| sent["body"].get("relayId").is_none()), "{op}: the profile stays here");
    }
    // Joined: its own relay with or without the name, and by either ID; never another one.
    let joined = onboard(&f, &alpha()).unwrap();
    for (op, edit) in &edits {
        f.mock.clear();
        send(op, edit, &joined.space, None).unwrap_or_else(|e| panic!("{op}: {e}"));
        send(op, edit, &joined.space, Some(ALPHA)).unwrap_or_else(|e| panic!("{op}: {e}"));
        send(op, edit, SPACE, Some(ALPHA)).unwrap_or_else(|e| panic!("{op}: {e}"));
        assert!(send(op, edit, &joined.space, Some(BRAVO)).is_err(), "{op}");
        assert!(f.mock.log.lock().unwrap().iter().all(|(origin, _, _)| origin == "https://relay-alpha.test"), "{op}");
    }
}

/// Two relays may issue the same Space ID. An edit of one of them must not change the other one's
/// folder, name or cards on this device, before or after it is joined.
#[test]
fn setup_edits_change_only_their_own_space_on_this_device() {
    let f = fixture(vec![legacy(), alpha()]);
    let old = onboard(&f, &legacy()).unwrap();
    assert_eq!(old.space, SPACE);
    let folder = |id: &str| {
        let row = f.team.store().team("space-local-get", &json!({"spaceId": id})).unwrap();
        PathBuf::from(row["local"]["localWsPath"].as_str().unwrap())
    };
    let name = |id: &str| f.team.store().team("space-local-get", &json!({"spaceId": id})).unwrap()["local"]["name"].clone();
    let closed = |task: &str| f.team.store().apply("snapshot", json!({})).unwrap()["tasks"]
        .as_array().unwrap().iter().find(|t| t["id"] == task).map(|t| json!([t["archivedAt"], t["status"]]));
    let edit = |op: &str, mut p: Value, space: &str| {
        p["spaceId"] = json!(space);
        p["relayId"] = json!(ALPHA);
        crate::spaces::dispatch_space(&f.team, op, &p).unwrap_or_else(|e| panic!("{op}: {e}"))
    };
    let legacy_dir = folder(SPACE);
    let doc = legacy_dir.join("docs/legacymark.md");
    let before = (std::fs::read_to_string(&doc).unwrap(), name(SPACE), closed(&old.channel));
    assert!(before.1.is_string() && before.2.is_some());
    let untouched = |when: &str| {
        assert_eq!((std::fs::read_to_string(&doc).unwrap(), name(SPACE), closed(&old.channel)), before, "{when}");
        assert!(!legacy_dir.join("docs/new.md").exists(), "{when}");
    };
    let all = |space: &str| {
        edit("desktop.spaceFileSave", json!({"relPath": "docs/new.md", "content": "alpha"}), space);
        edit("desktop.spaceFileSave", json!({"relPath": "docs/legacymark.md", "content": "alpha"}), space);
        edit("desktop.spaceFileDelete", json!({"relPath": "docs/legacymark.md"}), space);
        edit("desktop.spaceUpdate", json!({"name": "Renamed"}), space);
        edit("desktop.spaceChannelDelete", json!({"channelId": "general", "confirm": "general"}), space)
    };
    assert_eq!(all(SPACE)["localClosed"], Value::Null, "nothing of it is here yet");
    untouched("before Alpha is joined");
    // Joined, and still named by the relay's ID: its own folder, name and card change.
    let new = onboard(&f, &alpha()).unwrap();
    let card = closed(&new.channel);
    all(SPACE);
    assert_eq!(std::fs::read_to_string(folder(&new.space).join("docs/new.md")).unwrap(), "alpha");
    assert_eq!(name(&new.space), "Renamed");
    assert_ne!(closed(&new.channel), card, "its channel's card is closed");
    untouched("after Alpha is joined");
}

#[test]
fn ids_known_to_a_profile_never_resolve_to_the_legacy_relay() {
    let f = fixture(vec![legacy(), alpha()]);
    // Discovered on A.
    crate::spaces::dispatch_space(&f.team, "desktop.spaceList", &json!({"relayId": ALPHA})).unwrap();
    // Bound to A, then left; and bound to A whose profile was force-removed later.
    let left = bind_many(&f, ALPHA, 2);
    f.team.store().team("space-forget", &json!({"spaceId": left[0]})).unwrap();
    f.mock.clear();
    for id in [SPACE, left[0].as_str()] {
        let err = f.team.space_api("GET", &format!("/v1/spaces/{id}"), None).unwrap_err();
        assert!(err.contains("Choose the relay"), "{id}: {err}");
        assert!(crate::spaces::dispatch_space(&f.team, "desktop.spaceDetail", &json!({"spaceId": id})).is_err());
    }
    f.team
        .store()
        .test_execute("UPDATE relay_profiles SET state='removed' WHERE id=?1", &[ALPHA]);
    assert!(f.team.space_api("GET", &format!("/v1/spaces/{}", left[1]), None).is_err());
    // An agent outside every Space cannot reach them with --space either.
    let folder = f.dir.path().join("loose");
    std::fs::create_dir_all(&folder).unwrap();
    let ws = f.team.store().apply("workspace.create", json!({"name": "Loose", "path": folder})).unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let agent = f
        .team
        .store()
        .apply("session.create", json!({"workspaceId": ws, "provider": "Claude", "mode": "linked", "name": "Loose", "locator": "t"}))
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let file = f.dir.path().join("y.md");
    std::fs::write(&file, "y").unwrap();
    for id in [SPACE, left[0].as_str()] {
        assert!(crate::space_work::agent_command(
            &f.db,
            "share",
            &[file.to_string_lossy().into_owned(), "--session".into(), agent.clone(), "--space".into(), id.into()],
        )
        .is_err());
    }
    assert!(f.mock.log.lock().unwrap().is_empty(), "nothing reached any relay");
}

#[test]
fn a_space_created_on_a_profile_is_never_watched_on_legacy() {
    let f = fixture(vec![legacy(), alpha()]);
    crate::spaces::dispatch_space(&f.team, "desktop.spaceCreate", &json!({"relayId": ALPHA, "name": "New"})).unwrap();
    f.team.sync_engine().set_activity(&json!({"watch": [SPACE]}));
    f.mock.clear();
    crate::space_sync::test_turn(&f.team);
    assert!(f.mock.sync_calls("https://legacy.test").is_empty());
    assert!(f.team.space_api("GET", &format!("/v1/spaces/{SPACE}"), None).is_err());
}

#[test]
fn a_watch_pair_naming_the_wrong_relay_is_dropped() {
    let f = fixture(vec![legacy(), alpha(), bravo()]);
    onboard(&f, &legacy()).unwrap();
    bind_many(&f, BRAVO, 1); // relay ID "remote-0" belongs to B only
    f.team.sync_engine().set_activity(&json!({"watch": [
        {"spaceId": SPACE, "relayId": ALPHA},
        {"spaceId": "remote-0", "relayId": ALPHA},
    ]}));
    f.mock.clear();
    crate::space_sync::test_turn(&f.team);
    assert!(f.mock.sync_calls("https://relay-alpha.test").is_empty());
    // The legacy Space still syncs on legacy, and B only with its own Space.
    let legacy_ids: Vec<Value> = f.mock.sync_calls("https://legacy.test")[0]["body"]["spaces"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["id"].clone())
        .collect();
    assert_eq!(legacy_ids, vec![json!(SPACE)]);
    f.mock.assert_isolated();
}

/// A file added before its card was linked was never uploaded: the relay refused the post, and every
/// later post of that link waited behind it.
#[test]
fn files_added_before_the_link_are_uploaded_before_their_post_goes_out() {
    let relay = alpha();
    let f = fixture(vec![relay.clone()]);
    let j = onboard(&f, &relay).unwrap();
    let store = f.team.store();
    let shot = f.dir.path().join("notes.txt");
    std::fs::write(&shot, "the notes").unwrap();
    let add = |name: &str, text: &str| {
        std::fs::write(&shot, text).unwrap();
        let file = crate::attachments::add(&f.team, &json!({"taskId": j.channel, "path": shot, "name": name})).unwrap();
        // As it was saved before the link: in the card's own folder, with no room.
        let id = file["id"].as_str().unwrap().to_owned();
        let from = crate::attachments::cache_dir(&f.team, &relay.room).unwrap().join(format!("{id}.txt"));
        std::fs::rename(from, crate::attachments::cache_dir(&f.team, &j.channel).unwrap().join(format!("{id}.txt"))).unwrap();
        store.test_execute("UPDATE chat_attachments SET room_id=NULL WHERE id=?1", &[&id]);
        id
    };
    let (kept, gone) = (add("notes.txt", "the notes"), add("gone.txt", "other notes"));
    std::fs::remove_file(crate::attachments::cache_dir(&f.team, &j.channel).unwrap().join(format!("{gone}.txt"))).unwrap();
    for (body, id) in [("See this", &kept), ("And this", &gone)] {
        store.apply("message.post", json!({"taskId": j.channel, "sessionId": j.agent, "body": body, "attachments": [id]})).unwrap();
    }
    let link = store.team("team-bindings", &json!({})).unwrap()[0].clone();
    f.mock.clear();
    f.team.sync_page(&link).unwrap();
    let log = f.mock.records(relay.origin);
    assert_eq!(log.iter().map(|(op, _)| op.as_str()).collect::<Vec<_>>(), ["file-upload", "sync"]);
    assert_eq!(log[0].1["bytes"], "the notes");
    // The first post is the pinned brief.
    let posts: Vec<Value> = log[1].1["posts"].as_array().unwrap()[1..].to_vec();
    let sent = posts[0]["attachments"][0]["id"].as_str().unwrap_or_else(|| panic!("{posts:?}"));
    assert_ne!(sent, kept);
    assert_eq!((posts[0]["body"].as_str(), posts[0]["attachments"][0]["name"].as_str()), (Some("See this"), Some("notes.txt")));
    assert_eq!(posts[1]["body"], "And this");
    assert!(posts[1]["attachments"].as_array().is_none_or(|a| a.is_empty()), "{posts:?}");
    // It opens from this device under its new name, and is not uploaded again.
    let (_, path) = crate::attachments::ensure_cached(&f.team, &j.channel, sent).unwrap();
    assert_eq!(std::fs::read_to_string(path).unwrap(), "the notes");
    f.mock.clear();
    f.team.sync_page(&link).unwrap();
    assert_eq!(f.mock.records(relay.origin).len(), 1);
}
