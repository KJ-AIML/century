//! KJ's real use: "@Loki …" (a question to Loki) also reached Wings, and Wings answered Loki's
//! options on its own. A post is a turn only for the agents it addresses.
use super::*;
use crate::store::collaboration::{mentioned, Mentions};

fn inbox_ids(store: &Store, session: &Value) -> Vec<String> {
    store
        .apply("session.inbox", json!({"sessionId":session["id"],"after":0}))
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .map(|m| field(m, "id").to_owned())
        .collect()
}

fn room() -> (TempDir, Store, Value, Value, Value, Value) {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Emblem");
    let loki = managed(&store, &ws, "Loki");
    let wings = managed(&store, &ws, "Wings");
    let agatar = managed(&store, &ws, "Agatar");
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"README","participantIds":[loki["id"],wings["id"],agatar["id"]]}),
        )
        .unwrap();
    (dir, store, task, loki, wings, agatar)
}

#[test]
fn a_mention_reaches_only_the_named_agents() {
    let (_dir, store, task, loki, wings, agatar) = room();
    let ask = store
        .apply(
            "message.post",
            json!({"taskId":task["id"],"kind":"question","body":"@Loki ช่วยเขียน README ก่อนเริ่มขอตัวเลือก"}),
        )
        .unwrap();
    assert_eq!(inbox_ids(&store, &loki), vec![field(&ask, "id").to_owned()]);
    assert!(inbox_ids(&store, &wings).is_empty());
    assert!(inbox_ids(&store, &agatar).is_empty());
    let two = store
        .apply(
            "message.post",
            json!({"taskId":task["id"],"kind":"question","body":"@Loki and @Wings: compare notes"}),
        )
        .unwrap();
    assert!(inbox_ids(&store, &wings).contains(&field(&two, "id").to_owned()));
    assert!(inbox_ids(&store, &agatar).is_empty());
}

#[test]
fn a_post_to_everyone_reaches_every_participant() {
    let (_dir, store, task, loki, wings, agatar) = room();
    for body in ["Status, everyone?", "@Everyone status?"] {
        let post = store
            .apply("message.post", json!({"taskId":task["id"],"kind":"question","body":body}))
            .unwrap();
        for agent in [&loki, &wings, &agatar] {
            assert!(inbox_ids(&store, agent).contains(&field(&post, "id").to_owned()), "{body}");
        }
    }
}

#[test]
fn an_agent_post_wakes_only_the_agents_it_names() {
    let (_dir, store, task, loki, wings, agatar) = room();
    let options = store
        .apply(
            "message.post",
            json!({"taskId":task["id"],"sessionId":loki["id"],"kind":"question","body":"Options: A1 A2 A3"}),
        )
        .unwrap();
    assert!(inbox_ids(&store, &wings).is_empty());
    assert!(inbox_ids(&store, &agatar).is_empty());
    let result = store
        .apply(
            "message.post",
            json!({"taskId":task["id"],"sessionId":loki["id"],"kind":"result","body":"README ready."}),
        )
        .unwrap();
    assert!(inbox_ids(&store, &wings).is_empty());
    let ping = store
        .apply(
            "message.post",
            json!({"taskId":task["id"],"sessionId":loki["id"],"kind":"note","body":"@Wings can you review?"}),
        )
        .unwrap();
    assert_eq!(inbox_ids(&store, &wings), vec![field(&ping, "id").to_owned()]);
    assert!(inbox_ids(&store, &agatar).is_empty());
    // The thread still shows everything to anyone who reads the card later.
    let thread = store.apply("task.thread", json!({"taskId":task["id"]})).unwrap();
    for post in [&options, &result, &ping] {
        assert!(thread.as_array().unwrap().iter().any(|m| m["id"] == post["id"]));
    }
}

#[test]
fn a_reply_reaches_only_the_asker() {
    let (_dir, store, task, loki, wings, agatar) = room();
    let question = store
        .apply(
            "message.post",
            json!({"taskId":task["id"],"sessionId":loki["id"],"kind":"question","body":"Which tone?"}),
        )
        .unwrap();
    let reply = store
        .apply("message.post", json!({"replyTo":question["id"],"body":"Friendly."}))
        .unwrap();
    assert_eq!(inbox_ids(&store, &loki), vec![field(&reply, "id").to_owned()]);
    assert!(inbox_ids(&store, &wings).is_empty());
    assert!(inbox_ids(&store, &agatar).is_empty());
}

#[test]
fn mentions_match_the_composer_rules() {
    let roster = vec![
        ("c1".to_owned(), "Claude".to_owned()),
        ("c2".to_owned(), "Claude 2".to_owned()),
        ("l".to_owned(), "Loki".to_owned()),
    ];
    let ids = |body: &str| mentioned(body, &roster).ids;
    assert_eq!(ids("@Claude 2 please"), vec!["c2"]);
    assert_eq!(ids("@Claude, @Loki"), vec!["c1", "l"]);
    assert_eq!(ids("@Lokiช่วยด้วย"), vec!["l"]);
    assert!(ids("mail kj@Loki.dev").is_empty());
    assert!(ids("@Lokis").is_empty());
    assert!(ids("`@Loki` and ```\n@Loki\n```").is_empty());
    assert_eq!(mentioned("@everyone", &roster), Mentions { everyone: true, ..Default::default() });
}

#[test]
fn a_name_nobody_has_is_noticed() {
    let roster = vec![("h".to_owned(), "Hussle".to_owned()), ("c".to_owned(), "Claude 2".to_owned())];
    let unknown = |body: &str| mentioned(body, &roster).unknown;
    assert_eq!(unknown("@Husle ช่วยดู @Hussle @hussle"), vec!["Husle", "hussle"]);
    assert_eq!(unknown("@Loki-2, @Loki-2 and @Claude"), vec!["Loki-2", "Claude"]);
    assert_eq!(unknown("@Lokiช่วยด้วย"), vec!["Loki"]);
    assert_eq!(unknown("@สมชาย ช่วยดู"), vec!["สมชาย"]);
    for fine in ["@You done", "@you", "@Everyone", "@Hussleช่วย", "a@b.co", "@types/node", "@example.com", "`@human`", "@ 5pm", "@2"] {
        assert!(unknown(fine).is_empty(), "{fine}");
    }
}

#[test]
fn an_agent_hears_that_a_name_is_unknown() {
    let (_dir, store, task, loki, _wings, _agatar) = room();
    let task = field(&task, "id");
    let notice = store.mention_notice(task, "@Lokii please look").unwrap();
    assert!(notice.contains("called @Lokii,") && notice.contains(&format!("@{}", field(&loki, "name"))), "{notice}");
    assert_eq!(store.mention_notice(task, "@Loki please look"), None);
    assert_eq!(store.mention_notice(task, "nobody named"), None);
}

/// The PC side of the Space: Wings runs here, Loki is on the Mac. A synced "@Loki" post, and
/// Loki's own options, are not Wings's turn; a synced "@Wings" post and a plain owner post are.
#[test]
fn a_synced_post_is_a_turn_only_for_the_local_agent_it_addresses() {
    const LOKI: &str = "22222222-2222-4222-8222-222222222222";
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Emblem");
    let wings = managed(&store, &ws, "Wings");
    let card = store
        .apply("task.create", json!({"workspaceId":ws["id"],"title":"#general","participantIds":[wings["id"]]}))
        .unwrap();
    store.db.lock().unwrap().execute(
        "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after)
         VALUES(?1,?2,'room-1','/tmp/invite.json',0,0)",
        params![field(&card, "id"), field(&wings, "id")],
    ).unwrap();
    let post = |seq: i64, id: &str, session: Value, author: &str, body: &str| json!({
        "id": id, "seq": seq, "taskId": "room-1", "author": author, "sessionId": session,
        "recipientId": null, "replyTo": null, "kind": "question", "body": body, "createdAt": seq});
    let ids = [
        "31111111-1111-4111-8111-111111111111",
        "32222222-2222-4222-8222-222222222222",
        "33333333-3333-4333-8333-333333333333",
        "34444444-4444-4444-8444-444444444444",
    ];
    let page = json!({
        "taskId": "room-1", "more": false, "acked": [],
        "members": [
            {"id": wings["id"], "name": "Wings", "provider": "Codex", "status": "ready", "device": "EH", "platform": "win32", "online": 1},
            {"id": LOKI, "name": "Loki", "provider": "Claude", "status": "ready", "device": "Mac", "platform": "darwin", "online": 1},
        ],
        "messages": [
            post(1, ids[0], Value::Null, "You · Mac", "@Loki ช่วยเขียน README"),
            post(2, ids[1], json!(LOKI), "Loki", "Options: A1 A2 A3"),
            post(3, ids[2], Value::Null, "You · Mac", "@Wings please review"),
            post(4, ids[3], Value::Null, "You · Mac", "Status, everyone?"),
        ],
    });
    store
        .team("team-import", &json!({"taskId":card["id"],"sessionId":wings["id"],"page":page}))
        .unwrap();
    assert_eq!(inbox_ids(&store, &wings), vec![ids[2].to_owned(), ids[3].to_owned()]);
}

/// KJ, 2026-12-21: Codex-SAM left PanoLatch's #general, so this Mac retired its proxy
/// (deleted_sessions). The room still held Codex-EH's question to Codex-SAM, and importing it
/// failed with "The requested record no longer exists." on every sync: the Mac never got
/// another #general post and its own posts never went out. History addressed to (or sent by) a
/// retired member must still import.
#[test]
fn history_addressed_to_a_retired_member_still_imports() {
    const EH: &str = "f4323800-0000-4000-8000-000000000001";
    const SAM: &str = "b835d700-0000-4000-8000-000000000002";
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "PanoLatch");
    let mac = managed(&store, &ws, "Claude-Mac");
    let card = store
        .apply("task.create", json!({"workspaceId":ws["id"],"title":"#general","participantIds":[mac["id"]]}))
        .unwrap();
    store.db.lock().unwrap().execute(
        "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after)
         VALUES(?1,?2,'room-1','/tmp/invite.json',0,0)",
        params![field(&card, "id"), field(&mac, "id")],
    ).unwrap();
    let member = |id: &str, name: &str| json!({"id": id, "name": name, "provider": "Codex", "status": "ready", "device": "EH", "platform": "win32", "online": 1});
    let msg = |seq: i64, id: &str, from: &str, to: &str, body: &str| json!({
        "id": id, "seq": seq, "taskId": "room-1", "author": "Codex-EH", "sessionId": from,
        "recipientId": to, "replyTo": null, "kind": "question", "body": body, "createdAt": seq});
    // First page: both Windows agents are members; the Mac makes their proxies.
    let first = json!({"taskId": "room-1", "more": false, "acked": [],
        "members": [member(field(&mac, "id"), "Claude-Mac"), member(EH, "Codex-EH"), member(SAM, "Codex-SAM")],
        "messages": [msg(1, "41111111-1111-4111-8111-111111111111", EH, SAM, "@Codex-SAM audio test")]});
    store.team("team-import", &json!({"taskId":card["id"],"sessionId":mac["id"],"page":first})).unwrap();
    // Codex-SAM leaves; the Mac retires its proxy.
    store.db.lock().unwrap().execute("INSERT OR IGNORE INTO deleted_sessions(session_id) VALUES(?1)", [SAM]).unwrap();
    // The next page still carries posts to and from the departed member.
    let next = json!({"taskId": "room-1", "more": false, "acked": [],
        "members": [member(field(&mac, "id"), "Claude-Mac"), member(EH, "Codex-EH")],
        "messages": [
            msg(2, "42222222-2222-4222-8222-222222222222", EH, SAM, "@Codex-SAM still there?"),
            msg(3, "43333333-3333-4333-8333-333333333333", SAM, EH, "SAM signing off"),
            msg(4, "44444444-4444-4444-8444-444444444444", EH, field(&mac, "id"), "@Claude-Mac hi from EH"),
        ]});
    store.team("team-import", &json!({"taskId":card["id"],"sessionId":mac["id"],"page":next})).unwrap();
    let thread = store.apply("task.thread", json!({"taskId":card["id"]})).unwrap();
    let bodies: Vec<&str> = thread.as_array().unwrap().iter().filter_map(|m| m["body"].as_str()).collect();
    for body in ["@Codex-SAM still there?", "SAM signing off", "@Claude-Mac hi from EH"] {
        assert!(bodies.contains(&body), "{body} missing from {bodies:?}");
    }
    assert_eq!(inbox_ids(&store, &mac), vec!["44444444-4444-4444-8444-444444444444".to_owned()]);
    // A local post to the retired member is still refused.
    assert!(store.apply("message.post", json!({"taskId":card["id"],"kind":"question","recipientId":SAM,"body":"x"})).is_err());
}
