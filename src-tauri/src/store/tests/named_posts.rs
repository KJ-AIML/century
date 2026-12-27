use super::*;

fn named(store: &Store) -> Value {
    store.apply("unread.named", json!({"names":["You","KJ"]})).unwrap()["tasks"].clone()
}

fn card(store: &Store, ws: &Value, title: &str, agent: &Value) -> Value {
    store.apply("task.create", json!({"workspaceId":ws["id"],"title":title,"participantIds":[agent["id"]]})).unwrap()
}

fn say(store: &Store, task: &Value, agent: &Value, body: &str) -> Value {
    store.apply("message.post", json!({"taskId":task["id"],"sessionId":agent["id"],"body":body})).unwrap()
}

#[test]
fn a_post_that_names_you_stays_marked_until_that_post_was_seen() {
    let (dir, store) = fresh();
    let (ws, other) = (workspace(&store, dir.path(), "One"), workspace(&store, dir.path(), "Two"));
    let (ada, bob) = (managed(&store, &ws, "Ada"), managed(&store, &other, "Bob"));
    let (task, far) = (card(&store, &ws, "Card", &ada), card(&store, &other, "Far", &bob));
    let id = |v: &Value| v["id"].as_str().unwrap().to_owned();

    // The first post on a new card already counts; your own, Century's and code do not.
    let first = say(&store, &task, &ada, "@You the build is ready");
    store.apply("message.post", json!({"taskId":task["id"],"body":"note to @KJ"})).unwrap();
    store.apply("message.post", json!({"taskId":task["id"],"author":"Century","kind":"note","body":"@KJ"})).unwrap();
    say(&store, &task, &ada, "Plain news, mail you@KJ.dev, run `@KJ`.");
    say(&store, &task, &ada, "Pick @You\ncentury-request: {\"v\":1,\"id\":\"x\"}");
    let second = say(&store, &task, &ada, "@KJ and the notes");
    let away = say(&store, &far, &bob, "@You over here");
    let now = named(&store);
    assert_eq!(now[id(&task)], json!({"workspaceId":ws["id"],"mentions":2,"ids":[first["id"],second["id"]]}));
    assert_eq!(now[id(&far)], json!({"workspaceId":other["id"],"mentions":1,"ids":[away["id"]]}));

    // Seeing the newest does not clear the older one; a post is only seen on its own card.
    let seen = |task: &Value, posts: Value| store.apply("unread.namedSeen", json!({"taskId":task["id"],"messageIds":posts})).unwrap()["seen"].clone();
    assert_eq!(seen(&task, json!([second["id"]])), 1);
    assert_eq!(seen(&task, json!([second["id"], "nope"])), 0);
    assert_eq!(seen(&far, json!([first["id"]])), 0);
    assert_eq!(named(&store)[id(&task)]["ids"], json!([first["id"]]));
    // Reading the conversation's unread count is something else and clears nothing here.
    store.apply("unread.mark", json!({"taskId":task["id"]})).unwrap();
    assert_eq!(named(&store)[id(&task)]["mentions"], 1);
    seen(&task, json!([first["id"]]));
    assert!(named(&store)[id(&task)].is_null());
    assert_eq!(named(&store)[id(&far)]["mentions"], 1);

    for bad in [json!({"taskId":task["id"]}), json!({"messageIds":[]}), json!({"taskId":task["id"],"messageIds":[1]}), json!({"taskId":task["id"],"messageIds":vec!["x"; 51]})] {
        assert!(store.apply("unread.namedSeen", bad).is_err());
    }
    assert!(store.apply("unread.named", json!({"names":"KJ"})).is_err());

    // Kept over a restart. A deleted card gives its number back; the next post is still read.
    drop(store);
    let store = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    assert_eq!(named(&store)[id(&far)]["mentions"], 1);
    store.apply("task.archive", json!({"taskId":far["id"],"archived":true})).unwrap();
    assert_eq!(named(&store), json!({}), "an archived card shows nothing, so its project does not either");
    store.test_execute("UPDATE sessions SET status='ready' WHERE id=?1", &[bob["id"].as_str().unwrap()]);
    store.apply("task.delete", json!({"taskId":far["id"]})).unwrap();
    let again = say(&store, &task, &ada, "@You again");
    assert_eq!(again["seq"], away["seq"]);
    assert_eq!(named(&store), json!({id(&task): {"workspaceId":ws["id"],"mentions":1,"ids":[again["id"]]}}));
}

#[test]
fn an_upgraded_database_starts_seen_and_space_channels_keep_their_own_count() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "One");
    let ada = managed(&store, &ws, "Ada");
    let (task, channel) = (card(&store, &ws, "Card", &ada), card(&store, &ws, "#general", &ada));
    say(&store, &task, &ada, "@You from before the upgrade");
    // As an older version left it.
    store.test_execute("DROP TABLE named_posts", &[]);
    store.test_execute("DROP TABLE named_scan", &[]);
    drop(store);
    let store = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    assert_eq!(named(&store), json!({}));
    store.test_execute("INSERT INTO local_space_channels VALUES('sp','c',?1,'room','chat')", &[channel["id"].as_str().unwrap()]);
    say(&store, &channel, &ada, "@You in a Space");
    let post = say(&store, &task, &ada, "@You after it");
    assert_eq!(named(&store), json!({task["id"].as_str().unwrap(): {"workspaceId":ws["id"],"mentions":1,"ids":[post["id"]]}}));
}

#[test]
fn with_nothing_new_a_repaint_does_not_wait_for_an_agent_that_is_writing() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "One");
    let ada = managed(&store, &ws, "Ada");
    let task = card(&store, &ws, "Card", &ada);
    say(&store, &task, &ada, "@You the build is ready");
    let first = named(&store);
    assert_eq!(first[task["id"].as_str().unwrap()]["mentions"], 1);
    let path: String = store.db.lock().unwrap().query_row("SELECT file FROM pragma_database_list WHERE name='main'", [], |r| r.get(0)).unwrap();
    let agent = rusqlite::Connection::open(path).unwrap();
    agent.execute_batch("BEGIN IMMEDIATE").unwrap();
    assert_eq!(named(&store), first);
    agent.execute_batch("ROLLBACK").unwrap();
}
