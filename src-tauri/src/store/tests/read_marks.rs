use super::*;

fn counts(store: &Store, task: &Value) -> Value {
    store
        .apply("unread.counts", json!({"names":["You","KJ"],"taskIds":[task["id"]]}))
        .unwrap()["tasks"][task["id"].as_str().unwrap()]
        .clone()
}

#[test]
fn unread_and_mentions_count_posts_by_others_since_the_read_mark() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Channels");
    let alice = managed(&store, &ws, "Alice");
    let task = store
        .apply("task.create", json!({"workspaceId":ws["id"],"title":"#general","participantIds":[alice["id"]]}))
        .unwrap();
    let post = |session: Option<&Value>, body: &str| {
        let mut p = json!({"taskId":task["id"],"body":body});
        if let Some(s) = session {
            p["sessionId"] = s["id"].clone();
        }
        store.apply("message.post", p).unwrap()
    };
    let history = post(Some(&alice), "History before this device looked.");

    // First sight: the existing history is read.
    let first = counts(&store, &task);
    assert_eq!(first["unread"], 0);
    assert_eq!(first["readSeq"], history["seq"]);
    assert_eq!(first["firstUnreadSeq"], Value::Null);

    post(None, "My own post never counts, even @KJ.");
    store
        .apply("message.post", json!({"taskId":task["id"],"author":"Century","kind":"note","body":"System note @KJ"}))
        .unwrap();
    let a = post(Some(&alice), "Build is green.");
    post(Some(&alice), "@KJ can you approve the release?");
    post(Some(&alice), "Run `@KJ test` later.");
    // A Space relay post from a person on another device has no session but its own author.
    store
        .apply("message.post", json!({"taskId":task["id"],"author":"You · Mac B","kind":"note","body":"@You review please"}))
        .unwrap();
    let now = counts(&store, &task);
    assert_eq!(now["unread"], 4);
    assert_eq!(now["mentions"], 2);
    assert_eq!(now["firstUnreadSeq"], a["seq"]);
    let last = now["lastSeq"].as_i64().unwrap();

    // Marking reads up to a seq; marks never move backwards and never pass the last post.
    let marked = store.apply("unread.mark", json!({"taskId":task["id"],"seq":a["seq"]})).unwrap();
    assert_eq!(marked["readSeq"], a["seq"]);
    assert_eq!(counts(&store, &task)["unread"], 3);
    store.apply("unread.mark", json!({"taskId":task["id"],"seq":0})).unwrap();
    assert_eq!(counts(&store, &task)["unread"], 3, "an older seq does not unread");
    let all = store.apply("unread.mark", json!({"taskId":task["id"],"seq":last + 50})).unwrap();
    assert_eq!(all["readSeq"], last);
    assert_eq!(counts(&store, &task)["unread"], 0);
    post(Some(&alice), "@You one more");
    store.apply("unread.mark", json!({"taskId":task["id"]})).unwrap();
    assert_eq!(counts(&store, &task)["unread"], 0, "no seq marks the whole conversation");

    // Without taskIds every conversation with posts is reported; unknown tasks are skipped.
    let every = store.apply("unread.counts", json!({})).unwrap();
    assert!(every["tasks"][task["id"].as_str().unwrap()].is_object());
    let unknown = store.apply("unread.counts", json!({"taskIds":["nope"]})).unwrap();
    assert_eq!(unknown["tasks"], json!({}));
    assert!(store.apply("unread.mark", json!({"taskId":"nope"})).is_err());
    assert!(store.apply("unread.mark", json!({"taskId":task["id"],"seq":-1})).is_err());
    assert!(store.apply("unread.mark", json!({"taskId":task["id"],"seq":"3"})).is_err());
    assert!(store.apply("unread.counts", json!({"taskIds":"x"})).is_err());
    assert!(store.apply("unread.counts", json!({"names":"KJ"})).is_err());

    // The marks belong to this board file: reopening keeps them.
    drop(store);
    let again = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    assert_eq!(counts(&again, &task)["unread"], 0);
}
