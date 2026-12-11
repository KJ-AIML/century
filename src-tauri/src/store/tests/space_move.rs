use super::*;

/// Two joined chat channels (#general, #releases) of Space "sp", each with this device's agent
/// linked to its room, and a third channel bound but with no room link (#quiet).
fn space(store: &Store, dir: &Path) -> (Value, Value, Value, Value) {
    let ws = workspace(store, dir, "siam-ws");
    let agent = managed(store, &ws, "Claude-SD");
    let card = |title: &str| {
        store
            .apply("task.create", json!({"workspaceId":ws["id"],"title":title,"participantIds":[agent["id"]]}))
            .unwrap()
    };
    let (general, releases, quiet) = (card("#general · Siam"), card("#releases · Siam"), card("#quiet · Siam"));
    for (channel, task, linked) in [("c-general", &general, true), ("c-releases", &releases, true), ("c-quiet", &quiet, false)] {
        store
            .team(
                "space-channel-bind",
                &json!({"spaceId":"sp","channelId":channel,"localTaskId":task["id"],"roomId":format!("room-{channel}")}),
            )
            .unwrap();
        if linked {
            store
                .db
                .lock()
                .unwrap()
                .execute(
                    "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after)
                     VALUES(?1,?2,?3,'/tmp/invite.json',0,0)",
                    params![field(task, "id"), field(&agent, "id"), format!("room-{channel}")],
                )
                .unwrap();
        }
    }
    (agent, general, releases, quiet)
}

fn thread(store: &Store, task: &Value) -> Vec<Value> {
    store.apply("task.thread", json!({"taskId":task["id"]})).unwrap().as_array().unwrap().clone()
}

/// Blind user 2, item 1: "Move to channel…" copies the thread (question, answers, edits, no
/// deleted replies) into the target channel as one note, marks the original with a link to the
/// copy, keeps the originals, wakes no agent, and the copy leaves through the target room.
#[test]
fn a_thread_moves_as_one_linked_copy_and_the_original_is_marked() {
    let (dir, store) = fresh();
    let (agent, general, releases, _) = space(&store, dir.path());
    let q = store
        .apply(
            "message.post",
            json!({"taskId":general["id"],"recipientId":agent["id"],"kind":"question","body":"Is 0.2 ready to ship?"}),
        )
        .unwrap();
    let reply = |body: &str| {
        store
            .apply("message.post", json!({"sessionId":agent["id"],"replyTo":q["id"],"body":body}))
            .unwrap()
    };
    let (a, b, _c) = (reply("Tests are green."), reply("oops wrong channel"), reply("Tag is v0.2.0."));
    store
        .team(
            "space-message-meta-import",
            &json!({"spaceId":"sp","channelId":"c-general","meta":[
                {"messageId":a["id"],"body":"Tests are green on both OSes.","editedAt":5,"deletedAt":null,"rev":1},
                {"messageId":b["id"],"body":null,"editedAt":null,"deletedAt":6,"rev":2},
            ]}),
        )
        .unwrap();
    let general_before = thread(&store, &general).len();
    let queued_before: i64 = store
        .db
        .lock()
        .unwrap()
        .query_row("SELECT count(*) FROM board_deliveries WHERE state='queued'", [], |r| r.get(0))
        .unwrap();

    let res = store
        .team("space-message-move", &json!({"spaceId":"sp","messageId":q["id"],"toChannelId":"c-releases"}))
        .unwrap();
    assert_eq!(res["moved"], 3, "question and two visible replies: {res}");

    let copy = thread(&store, &releases).pop().unwrap();
    let body = field(&copy, "body");
    let original = format!("century://space/sp/channel/c-general/message/{}", field(&q, "id"));
    assert!(body.starts_with(&format!("Moved from #general: {original}")), "{body}");
    assert!(body.contains("You → Claude-SD:\nIs 0.2 ready to ship?"), "{body}");
    assert!(body.contains("Claude-SD:\nTests are green on both OSes."), "edited text: {body}");
    assert!(body.contains("Tag is v0.2.0."));
    assert!(!body.contains("oops wrong channel"), "a deleted reply is not copied");
    assert_eq!(copy["kind"], "note");
    assert!(copy["recipientId"].is_null(), "the copy is not addressed to the agent");
    assert!(copy["sessionId"].is_null());
    assert_eq!(copy["author"], "You");

    let general_after = thread(&store, &general);
    assert_eq!(general_after.len(), general_before + 1, "originals stay, one note is added");
    let note = general_after.last().unwrap();
    assert_eq!(
        field(note, "body"),
        format!(
            "Moved to #releases: century://space/sp/channel/c-releases/message/{}\nOriginal thread: {original}",
            field(&copy, "id")
        )
    );
    assert_eq!(res["link"], format!("century://space/sp/channel/c-releases/message/{}", field(&copy, "id")));

    let queued_after: i64 = store
        .db
        .lock()
        .unwrap()
        .query_row("SELECT count(*) FROM board_deliveries WHERE state='queued'", [], |r| r.get(0))
        .unwrap();
    assert_eq!(queued_after, queued_before, "a moved question does not wake the agent again");

    // Both posts go out the normal way: through this device's agent linked to each room.
    let out = store
        .team("team-outbox", &json!({"taskId":releases["id"],"sessionId":agent["id"]}))
        .unwrap();
    assert!(out.as_array().unwrap().iter().any(|m| m["id"] == copy["id"]), "copy in #releases outbox: {out}");
    let out = store
        .team("team-outbox", &json!({"taskId":general["id"],"sessionId":agent["id"]}))
        .unwrap();
    assert!(out.to_string().contains("Moved to #releases"), "{out}");
}

#[test]
fn only_the_author_moves_and_only_into_a_joined_linked_chat_channel() {
    let (dir, store) = fresh();
    let (agent, general, releases, _) = space(&store, dir.path());
    let mine = store
        .apply("message.post", json!({"taskId":general["id"],"kind":"note","body":"Release notes draft"}))
        .unwrap();
    let agents = store
        .apply("message.post", json!({"taskId":general["id"],"sessionId":agent["id"],"kind":"note","body":"agent note"}))
        .unwrap();
    let mv = |message: &Value, to: &str| {
        store.team("space-message-move", &json!({"spaceId":"sp","messageId":message["id"],"toChannelId":to}))
    };
    let count = |task: &Value| thread(&store, task).len();
    let (g, r) = (count(&general), count(&releases));

    assert!(mv(&agents, "c-releases").unwrap_err().contains("Only the person who wrote"));
    assert!(mv(&mine, "c-general").unwrap_err().contains("already in that channel"));
    assert!(mv(&mine, "c-unjoined").unwrap_err().contains("Join that channel"));
    assert!(store
        .team("space-message-move", &json!({"spaceId":"other","messageId":mine["id"],"toChannelId":"c-releases"}))
        .unwrap_err()
        .contains("another Space"));
    // #quiet is joined but no agent of this device is in its room: refused, nothing written.
    let err = mv(&mine, "c-quiet").unwrap_err();
    assert!(err.contains("would not reach your other devices"), "{err}");
    assert_eq!((count(&general), count(&releases)), (g, r), "a refused move writes nothing");

    // A person's post mirrored from another device ("You · PC") is that device's to move.
    store
        .db
        .lock()
        .unwrap()
        .execute("UPDATE messages SET author='You · PC' WHERE id=?1", [field(&mine, "id")])
        .unwrap();
    assert!(mv(&mine, "c-releases").unwrap_err().contains("Only the person who wrote"));
    store
        .db
        .lock()
        .unwrap()
        .execute("UPDATE messages SET author='You' WHERE id=?1", [field(&mine, "id")])
        .unwrap();

    // A single note (no replies) moves as itself.
    let res = mv(&mine, "c-releases").unwrap();
    assert_eq!(res["moved"], 1);
    assert!(field(&res["copy"], "body").ends_with("You:\nRelease notes draft"));

    // A deleted first post cannot be moved.
    store
        .team(
            "space-message-meta-import",
            &json!({"spaceId":"sp","channelId":"c-general","meta":[{"messageId":mine["id"],"deletedAt":9,"rev":1}]}),
        )
        .unwrap();
    assert!(mv(&mine, "c-releases").unwrap_err().contains("deleted"));
}
