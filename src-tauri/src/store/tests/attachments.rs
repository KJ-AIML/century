use super::*;

#[test]
fn desktop_room_sync_does_not_advertise_excerpt_support() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Desktop");
    let local = managed(&store, &ws, "Claude-A");
    let card = store.apply("task.create",json!({"workspaceId":ws["id"],"title":"Group",
        "participantIds":[local["id"]]})).unwrap();
    store.test_execute("INSERT INTO team_host_config VALUES(1,'https://localhost','ca')", &[]);
    let grant = store.team("team-invite",&json!({"taskId":card["id"]})).unwrap();
    let mut request = json!({"op":"enroll","token":grant["token"],"localSessionId":new_id(),
        "deviceId":new_id(),"platform":"linux","device":"Other","name":"Remote","provider":"Codex",
        "posts":[],"after":0});
    store.team("team-call",&request).unwrap();
    request["op"] = json!("sync");
    let page = store.team("team-call",&request).unwrap();
    assert_eq!(page["quoteOf"],1);
    assert!(page["anchorVersion"].is_null());
}

#[test]
fn unstage_only_removes_unposted_excerpts() {
    let (dir, store) = fresh();
    let (card, _) = linked_card(&store, dir.path());
    let p = json!({"taskId":card["id"],"id":FILE_A,"name":"lines.txt","mime":"text/plain","size":9,"excerpt":true,"excerptPost":new_id()});
    store.team("attachment-save",&p).unwrap();
    assert_eq!(store.team("attachment-unstage",&p).unwrap()["id"],FILE_A);
    assert!(store.team("attachment-row",&p).is_err());
    save(&store,&card,FILE_A,"text/plain","regular.txt");
    assert!(store.team("attachment-unstage",&p).unwrap().is_null());
    assert!(store.team("attachment-row",&p).is_ok());
}

#[test]
fn outbox_keeps_excerpt_with_comment_across_batch_limit() {
    let (dir, store) = fresh();
    let (card, local) = linked_card(&store, dir.path());
    let task = field(&card, "id");
    store.test_execute("INSERT INTO quote_support SELECT task_id,session_id FROM team_links", &[]);
    store.test_execute("INSERT INTO anchor_support SELECT task_id,session_id FROM team_links", &[]);
    for _ in 0..5 {
        store.apply("message.post", json!({"taskId":task,"kind":"note","body":"Earlier"})).unwrap();
    }
    let parent = new_id();
    store.team("attachment-save", &json!({"taskId":task,"id":FILE_A,"name":"lines.txt",
        "mime":"text/plain","size":9,"roomId":"room-1","excerpt":true,"excerptPost":parent})).unwrap();
    store.test_execute("UPDATE staged_excerpts SET staged_at=staged_at-3600000", &[]);
    let saved = store.apply("message.post",json!({"taskId":task,"kind":"note","body":"Comment",
        "quoteOf":parent,"excerptId":FILE_A,"anchor":{"version":1,"kind":"code","path":"a.rs",
        "startLine":1,"endLine":1,"contentHash":"b".repeat(64)}})).unwrap();
    let outbox = || store.team("team-outbox",&json!({"taskId":task,"sessionId":local["id"]})).unwrap();
    let first = outbox();
    assert_eq!(first.as_array().unwrap().len(), 5);
    for post in first.as_array().unwrap() {
        store.test_execute("INSERT INTO team_seen(task_id,message_id) VALUES(?1,?2)", &[task,field(post,"id")]);
    }
    let next = outbox();
    assert_eq!(next[0]["quotePart"], true);
    assert_eq!(next[0]["id"], parent);
    assert_eq!(next[1]["quoteOf"], parent);
    assert_eq!(next[1]["id"], saved["id"]);
}

const REMOTE: &str = "22222222-2222-4222-8222-222222222222";
const FILE_A: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const FILE_B: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

/// A card linked to relay room `room-1` through the local agent `local`.
fn linked_card(store: &Store, root: &Path) -> (Value, Value) {
    let ws = workspace(store, root, "Images");
    let local = managed(store, &ws, "Claude-A");
    let card = store
        .apply("task.create", json!({"workspaceId":ws["id"],"title":"#general","participantIds":[local["id"]]}))
        .unwrap();
    let db = store.db.lock().unwrap();
    db.execute(
        "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after)
         VALUES(?1,?2,'room-1','/tmp/invite.json',0,0)",
        params![field(&card, "id"), field(&local, "id")],
    )
    .unwrap();
    drop(db);
    (card, local)
}

fn save(store: &Store, task: &Value, id: &str, mime: &str, name: &str) -> Value {
    store
        .team(
            "attachment-save",
            &json!({"taskId":task["id"],"id":id,"name":name,"mime":mime,"size":10,"w":640,"h":480,
                "sha256":"ab","roomId":"room-1"}),
        )
        .unwrap()
}

#[test]
fn a_post_carries_the_files_added_to_its_card_and_syncs_them() {
    let (dir, store) = fresh();
    let (card, local) = linked_card(&store, dir.path());
    let image = save(&store, &card, FILE_A, "image/png", "../shot.png");
    assert_eq!(image, json!({"id":FILE_A,"kind":"image","name":"shot.png","mime":"image/png","size":10,"w":640,"h":480}));
    let pdf = save(&store, &card, FILE_B, "application/pdf", "spec.pdf");
    assert_eq!(pdf["kind"], "file");
    assert!(pdf.get("w").is_none(), "only images have a size in pixels");

    // A post may be files only; the IDs come from attachment.add.
    let post = store
        .apply("message.post", json!({"taskId":card["id"],"kind":"note","body":"","attachments":[FILE_A, {"id":FILE_B}]}))
        .unwrap();
    assert_eq!(post["body"], "");
    assert_eq!(post["attachments"], json!([image, pdf]));
    let thread = store.apply("task.thread", json!({"taskId":card["id"]})).unwrap();
    assert_eq!(thread[0]["attachments"], post["attachments"]);
    let snap = store.apply("snapshot", json!({})).unwrap();
    let row = snap["messages"].as_array().unwrap().iter().find(|m| m["id"] == post["id"]).unwrap();
    assert_eq!(row["attachments"], post["attachments"]);
    // A post without files has an empty list.
    let plain = store.apply("message.post", json!({"taskId":card["id"],"body":"hi"})).unwrap();
    assert_eq!(plain["attachments"], json!([]));

    // The room outbox sends the attachments with the post.
    let outbox = store.team("team-outbox", &json!({"taskId":card["id"],"sessionId":local["id"]})).unwrap();
    let sent = outbox.as_array().unwrap().iter().find(|m| m["id"] == post["id"]).unwrap();
    assert_eq!(sent["attachments"], post["attachments"]);

    // Unknown files, too many files, and an empty post without files are refused.
    let unknown = store.apply("message.post", json!({"taskId":card["id"],"body":"x","attachments":[REMOTE]}));
    assert!(unknown.unwrap_err().contains("Add the file to this card"));
    let nine: Vec<_> = (0..9).map(|_| json!(FILE_A)).collect();
    assert!(store.apply("message.post", json!({"taskId":card["id"],"body":"x","attachments":nine})).is_err());
    assert!(store.apply("message.post", json!({"taskId":card["id"],"body":"  "})).is_err());
    // A file of another card is not this card's.
    let other = store.apply("task.create", json!({"workspaceId":card["workspaceId"],"title":"other"})).unwrap();
    assert!(store.apply("message.post", json!({"taskId":other["id"],"body":"x","attachments":[FILE_A]})).is_err());
}

#[test]
fn files_on_a_synced_post_are_remembered_for_download_and_bad_ones_dropped() {
    let (dir, store) = fresh();
    let (card, local) = linked_card(&store, dir.path());
    let message = "33333333-3333-4333-8333-333333333333";
    let page = json!({
        "taskId": "room-1", "files": 1, "more": false, "acked": [],
        "members": [
            {"id": local["id"], "name": "Claude-A", "provider": "Codex", "status": "ready", "device": "A", "platform": "darwin", "online": 1},
            {"id": REMOTE, "name": "Claude-B", "provider": "Claude", "status": "ready", "device": "B", "platform": "win32", "online": 1},
        ],
        "messages": [{
            "id": message, "seq": 1, "taskId": "room-1", "author": "Claude-B", "sessionId": REMOTE,
            "recipientId": null, "replyTo": null, "kind": "note", "body": "", "createdAt": 5,
            "attachmentHashes":{(FILE_A):"a".repeat(64)},
            "attachments": [
                {"id": FILE_A, "kind": "image", "name": "..\\..\\evil.png", "mime": "image/png", "size": 1234, "w": 2, "h": 3},
                {"id": "../../etc/passwd", "kind": "file", "name": "x", "mime": "text/plain", "size": 1},
                {"id": FILE_B, "kind": "image", "name": "logo.svg", "mime": "image/svg+xml", "size": 1},
                {"id": "cccccccc-cccc-4ccc-8ccc-cccccccccccc", "kind": "file", "name": "big.zip", "mime": "application/zip", "size": 999_999_999},
            ],
        }],
    });
    store
        .team("team-import", &json!({"taskId":card["id"],"sessionId":local["id"],"page":page}))
        .unwrap();
    let thread = store.apply("task.thread", json!({"taskId":card["id"]})).unwrap();
    let row = thread.as_array().unwrap().iter().find(|m| m["id"] == message).unwrap();
    assert_eq!(
        row["attachments"],
        json!([{"id":FILE_A,"kind":"image","name":"evil.png","mime":"image/png","size":1234,"w":2,"h":3}])
    );
    let saved = store.team("attachment-row", &json!({"taskId":card["id"],"id":FILE_A})).unwrap();
    assert_eq!(saved["roomId"], "room-1");
    assert_eq!(saved["remote"], 1);
    assert!(store.team("attachment-row", &json!({"taskId":card["id"],"id":FILE_B})).is_err());
    // Replaying an older relay page does not enable quote writes.
    let sync = |page: &Value| store.team("team-import", &json!({"taskId":card["id"],"sessionId":local["id"],"page":page}));
    sync(&page).unwrap();
    let comment = json!({"taskId":card["id"],"quoteOf":message,"body":"About this image"});
    assert!(store.apply("message.post",comment.clone()).is_err());
    let mut current = page.clone();
    current["quoteOf"] = json!(1);
    sync(&current).unwrap();
    let mut anchored = comment.clone();
    anchored["anchor"] = json!({"version":1,"kind":"image","path":"evil.png","contentHash":"a".repeat(64),
        "attachmentId":FILE_A,"x":0,"y":0.25,"w":1,"h":0.5});
    assert!(store.apply("message.post",anchored.clone()).is_err());
    current["anchorVersion"] = json!(1);
    sync(&current).unwrap();
    let mut wrong = anchored.clone();
    wrong["anchor"]["contentHash"] = json!("f".repeat(64));
    assert!(store.apply("message.post",wrong).is_err());
    let sent = store.apply("message.post",anchored.clone()).unwrap();
    let outbox = || store.team("team-outbox", &json!({"taskId":card["id"],"sessionId":local["id"]})).unwrap();
    assert_eq!(outbox()[0]["quoteOf"], message);
    assert_eq!(outbox()[0]["anchor"], anchored["anchor"]);
    sync(&page).unwrap();
    assert_eq!(outbox(), json!([]), "downgraded transport must hold unsent quotes");
    current["acked"] = json!([sent["id"]]);
    current["messages"] = json!([{"id":new_id(),"seq":2,"author":"Claude-B","sessionId":REMOTE,
        "kind":"note","body":"Understood","quoteOf":sent["id"],"anchor":{"version":1,"kind":"code","path":"a.js","startLine":1,"endLine":1,"contentHash":"b".repeat(64)},"recipientId":REMOTE}]);
    sync(&current).unwrap();
    sync(&current).unwrap();
    let rows = store.apply("task.thread",json!({"taskId":card["id"]})).unwrap();
    assert_eq!(rows.as_array().unwrap().len(),3);
    assert_eq!(rows[2]["quoteOf"], sent["id"]);
    assert_eq!(rows[2]["anchor"],current["messages"][0]["anchor"]);
    current["messages"][0]["seq"] = json!(3);
    current["messages"][0]["quoteOf"] = json!(message);
    assert!(sync(&current).is_err(), "a replay cannot change the parent");
}

#[test]
fn files_deleted_from_a_room_are_marked_and_never_reused() {
    let (dir, store) = fresh();
    let (card, local) = linked_card(&store, dir.path());
    let task = field(&card, "id");
    let save = |id: &str| {
        store.team("attachment-save", &json!({"taskId":task,"id":id,"name":"build.zip","mime":"application/zip",
            "size":9,"sha256":"a".repeat(64),"roomId":"room-1"})).unwrap()
    };
    let find = || store.team("attachment-find", &json!({"taskId":task,"sha256":"a".repeat(64),"roomId":"room-1"})).unwrap();
    let cursor = || store.team("attachment-deleted-cursor", &json!({"roomId":"room-1"})).unwrap();
    save(FILE_A);
    let post = store.apply("message.post", json!({"taskId":task,"body":"Build","attachments":[FILE_A]})).unwrap();
    assert_eq!(find()["id"], FILE_A);
    assert_eq!(cursor(), 0);
    let shown = || {
        let thread = store.apply("task.thread", json!({"taskId":task})).unwrap();
        let row = thread.as_array().unwrap().iter().find(|m| m["id"] == post["id"]).unwrap().clone();
        row["attachments"][0].clone()
    };
    assert!(shown()["deletedAt"].is_null());

    // This device deletes it: shown at once, and the cursor waits for the relay's own list.
    store.team("attachment-deleted", &json!({"roomId":"room-1","files":[{"seq":7,"id":FILE_A,"by":"KJ","at":99}]})).unwrap();
    assert_eq!(shown()["deletedBy"], "KJ");
    assert_eq!(shown()["deletedAt"], 99);
    assert_eq!(shown()["name"], "build.zip", "the post keeps the name");
    assert_eq!(cursor(), 0);
    assert!(find().is_null(), "the same bytes are uploaded again");
    assert_eq!(store.team("attachment-row", &json!({"taskId":task,"id":FILE_A})).unwrap()["deletedAt"], 99);

    // The next sync page names an earlier deletion of another device too; bad rows are dropped.
    let page = json!({"taskId":"room-1","more":false,"acked":[],"messages":[],
        "members":[{"id":local["id"],"name":"Claude-A","provider":"Codex","status":"ready","device":"A","platform":"darwin","online":1}],
        "deletedFiles":[{"seq":3,"id":FILE_B,"by":"Mac\n","at":50},{"seq":7,"id":FILE_A,"by":"KJ","at":99},
            {"seq":8,"id":"../x","by":"","at":1},{"seq":9,"id":FILE_B}]});
    store.team("team-import", &json!({"taskId":task,"sessionId":local["id"],"page":page})).unwrap();
    assert_eq!(cursor(), 7);
    // Another room's list says nothing about this one.
    save(FILE_B);
    assert!(find().is_null());
    assert_eq!(store.team("attachment-deleted-cursor", &json!({"roomId":"room-2"})).unwrap(), 0);
}
