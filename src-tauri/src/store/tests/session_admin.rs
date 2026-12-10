use super::*;

fn roster(store: &Store) -> Vec<Value> {
    store.apply("snapshot", json!({})).unwrap()["sessions"]
        .as_array()
        .unwrap()
        .clone()
}

#[test]
fn rename_changes_the_display_name_and_keeps_earlier_post_authors() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Checkout");
    let alice = managed(&store, &ws, "Alice");
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Rename","participantIds":[alice["id"]]}),
        )
        .unwrap();
    store
        .apply(
            "message.post",
            json!({"taskId":task["id"],"sessionId":alice["id"],"body":"Before the rename."}),
        )
        .unwrap();

    let renamed = store
        .apply(
            "session.rename",
            json!({"sessionId":alice["id"],"name":"  Reviewer  "}),
        )
        .unwrap();
    assert_eq!(renamed["name"], "Reviewer");
    assert_eq!(
        renamed["updatedAt"], alice["updatedAt"],
        "renaming is not activity"
    );
    assert!(roster(&store)
        .iter()
        .any(|s| s["id"] == alice["id"] && s["name"] == "Reviewer"));
    let thread = store
        .apply("task.thread", json!({"taskId":task["id"]}))
        .unwrap();
    assert_eq!(thread[0]["author"], "Alice");

    for bad in ["", "   ", "line\nbreak"] {
        assert!(store
            .apply(
                "session.rename",
                json!({"sessionId":alice["id"],"name":bad})
            )
            .is_err());
    }
    let long = "x".repeat(crate::store::session_admin::NAME_LIMIT + 1);
    assert!(store
        .apply(
            "session.rename",
            json!({"sessionId":alice["id"],"name":long})
        )
        .is_err());
    assert!(store
        .apply(
            "session.rename",
            json!({"sessionId":"missing","name":"Nobody"})
        )
        .is_err());
}

#[test]
fn delete_hides_the_session_and_keeps_its_history_after_reopen() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Checkout");
    let alice = managed(&store, &ws, "Alice");
    let bob = managed(&store, &ws, "Bob");
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Pair","participantIds":[alice["id"],bob["id"]]}),
        )
        .unwrap();
    store
        .apply("message.post", json!({"taskId":task["id"],"sessionId":alice["id"],"kind":"question","body":"Which file?"}))
        .unwrap();
    let pending = request(&store, &alice, "approve-1");
    let input = store
        .apply("input.create", json!({"taskId":task["id"],"sessionId":alice["id"],"target":"you","label":"Pick a logo"}))
        .unwrap();

    let gone = store
        .apply("session.delete", json!({"sessionId":alice["id"]}))
        .unwrap();
    assert_eq!(gone["deleted"], true);

    // Gone from every roster and lookup.
    assert!(!roster(&store).iter().any(|s| s["id"] == alice["id"]));
    assert_eq!(
        members_on(&store, &task),
        vec![field(&bob, "id").to_owned()]
    );
    assert!(store
        .apply("session.get", json!({"sessionId":alice["id"]}))
        .is_err());
    assert!(store
        .apply(
            "message.post",
            json!({"taskId":task["id"],"sessionId":alice["id"],"body":"ghost"})
        )
        .is_err());
    assert!(store
        .apply(
            "task.participate",
            json!({"taskId":task["id"],"sessionId":alice["id"],"joined":true})
        )
        .is_err());
    assert!(store
        .apply("session.delete", json!({"sessionId":alice["id"]}))
        .is_err());

    // Its open approval is expired and its open input leaves the queue.
    assert_eq!(
        store
            .apply("request.get", json!({"id":pending["id"]}))
            .unwrap()["status"],
        "expired"
    );
    let snapshot = store.apply("snapshot", json!({})).unwrap();
    assert!(!snapshot["inputs"]
        .as_array()
        .unwrap()
        .iter()
        .any(|i| i["id"] == input["id"]));

    // The conversation keeps the original post and author.
    drop(store);
    let reopened = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    let thread = reopened
        .apply("task.thread", json!({"taskId":task["id"]}))
        .unwrap();
    assert!(thread
        .as_array()
        .unwrap()
        .iter()
        .any(|m| m["body"] == "Which file?" && m["author"] == "Alice"));
    assert!(!roster(&reopened).iter().any(|s| s["id"] == alice["id"]));
    assert!(roster(&reopened).iter().any(|s| s["id"] == bob["id"]));
}

#[test]
fn sample_sessions_cannot_be_deleted() {
    let (_dir, store) = fresh();
    assert!(store
        .apply("session.delete", json!({"sessionId":"sample-tests"}))
        .is_err());
    assert!(roster(&store).iter().any(|s| s["id"] == "sample-tests"));
}

#[test]
fn a_session_remembers_its_worktree_and_keeps_it_after_delete() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Checkout");
    let alice = managed(&store, &ws, "Alice");
    assert!(alice["worktree"].is_null());
    let row = store
        .apply("session.worktree", json!({"sessionId":alice["id"],"path":"C:/w/shop.century-worktrees/alice-1","branch":"century/alice-1"}))
        .unwrap();
    assert_eq!(row["branch"], "century/alice-1");
    assert!(roster(&store)
        .iter()
        .any(|s| s["id"] == alice["id"] && s["worktree"] == "C:/w/shop.century-worktrees/alice-1"));
    assert!(store
        .apply(
            "session.worktree",
            json!({"sessionId":alice["id"],"path":"","branch":"x"})
        )
        .is_err());
    store
        .apply("session.delete", json!({"sessionId":alice["id"]}))
        .unwrap();
    let kept: i64 = store
        .db
        .lock()
        .unwrap()
        .query_row(
            "SELECT count(*) FROM session_worktrees WHERE session_id=?1",
            [field(&alice, "id")],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(
        kept, 1,
        "the worktree record stays with the deleted session's history"
    );
}

#[test]
fn a_session_stores_a_safe_model_and_effort() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Checkout");
    let s = managed(&store, &ws, "Agent");
    assert!(s["model"].is_null() && s["effort"].is_null());
    let row = store
        .apply("session.configure", json!({"sessionId":s["id"],"model":"gemini-4-neon-high","effort":"xhigh","runner":"in_app"}))
        .unwrap();
    assert_eq!(
        (
            row["model"].as_str(),
            row["effort"].as_str(),
            row["runner"].as_str()
        ),
        (Some("gemini-4-neon-high"), Some("xhigh"), Some("in_app"))
    );
    // Clearing model & effort keeps the explicit runner intact.
    let row = store
        .apply(
            "session.configure",
            json!({"sessionId":s["id"],"model":"","effort":""}),
        )
        .unwrap();
    assert_eq!(row["model"], "", "empty returns to the provider default");
    assert_eq!(
        row["runner"], "in_app",
        "omitted runner keeps its saved value"
    );
    assert!(store
        .apply(
            "session.configure",
            json!({"sessionId":s["id"],"runner":"bogus"})
        )
        .is_err());
    for bad in [
        "opus --dangerously-skip-permissions",
        "a\"b",
        "x y",
        "$(whoami)",
    ] {
        assert!(
            store
                .apply(
                    "session.configure",
                    json!({"sessionId":s["id"],"model":bad})
                )
                .is_err(),
            "{bad}"
        );
    }
}
