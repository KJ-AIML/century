use super::*;
use crate::store::search::{fuzzy, like_pattern, match_expression, snippet, terms};

fn find(store: &Store, q: &str, scope: &str) -> Vec<Value> {
    store
        .apply("search.query", json!({"q": q, "scope": scope}))
        .unwrap()["results"]
        .as_array()
        .unwrap()
        .clone()
}

fn kinds_ids(rows: &[Value]) -> Vec<(String, String)> {
    rows.iter()
        .map(|r| (field(r, "kind").to_owned(), r["id"].as_str().unwrap_or("").to_owned()))
        .collect()
}

fn post(store: &Store, task: &Value, body: &str) -> Value {
    store
        .apply("message.post", json!({"taskId": task["id"], "body": body}))
        .unwrap()
}

#[test]
fn search_finds_projects_tasks_sessions_and_message_text_with_a_snippet() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Northwind Launch");
    let jackal = managed(&store, &ws, "Jackal");
    let task = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "Fix caption overlap", "goal": "Windows title bar buttons cover the hint"}))
        .unwrap();
    let message = post(&store, &task, "The maximize button covers the Ctrl K hint on WebView2 at 1040 px.");

    let rows = find(&store, "northwind", "all");
    assert_eq!(kinds_ids(&rows)[0], ("project".into(), field(&ws, "id").into()));

    let rows = find(&store, "caption", "all");
    assert_eq!(kinds_ids(&rows)[0], ("task".into(), field(&task, "id").into()));
    assert_eq!(rows[0]["projectName"], "Northwind Launch");

    // Goal text is searchable too.
    assert!(kinds_ids(&find(&store, "title bar", "tasks")).contains(&("task".into(), field(&task, "id").into())));

    let rows = find(&store, "webview2", "messages");
    assert_eq!(kinds_ids(&rows), vec![("message".into(), field(&message, "id").into())]);
    assert_eq!(rows[0]["taskId"], task["id"]);
    assert_eq!(rows[0]["title"], "Fix caption overlap");
    assert!(field(&rows[0], "snippet").contains("WebView2"), "{}", rows[0]);

    let rows = find(&store, "jackal", "all");
    assert_eq!(kinds_ids(&rows)[0], ("session".into(), field(&jackal, "id").into()));
    // Scopes filter kinds.
    assert!(find(&store, "jackal", "messages").is_empty());
    assert!(find(&store, "webview2", "tasks").is_empty());
    assert!(store.apply("search.query", json!({"q": "x", "scope": "nope"})).is_err());
    // An empty query returns nothing rather than everything.
    assert!(find(&store, "   ", "all").is_empty());
}

#[test]
fn thai_text_without_spaces_is_found_by_substring() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "ทีมเซนจูรี่");
    let task = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "แก้ปุ่มบนแถบหัวเรื่อง", "goal": "ปุ่มขยายหน้าต่างทับช่องค้นหา"}))
        .unwrap();
    let message = post(&store, &task, "ประชุมทีมพรุ่งนี้เวลาสิบโมงเช้าที่ห้องใหญ่");

    let rows = find(&store, "พรุ่งนี้", "messages");
    assert_eq!(kinds_ids(&rows), vec![("message".into(), field(&message, "id").into())]);
    assert!(field(&rows[0], "snippet").contains("พรุ่งนี้"));
    // A word in the middle of a Thai run, in a title and in a goal.
    assert_eq!(field(&find(&store, "แถบหัว", "tasks")[0], "id"), field(&task, "id"));
    assert_eq!(field(&find(&store, "ช่องค้นหา", "tasks")[0], "id"), field(&task, "id"));
    assert_eq!(field(&find(&store, "เซนจูรี่", "all")[0], "kind"), "project");
    // Mixed Thai and English terms are ANDed.
    post(&store, &task, "สรุป build ผ่านแล้วบน Windows");
    assert_eq!(find(&store, "ผ่านแล้ว windows", "messages").len(), 1);
    assert!(find(&store, "ผ่านแล้ว macos", "messages").is_empty());
    // Two-character terms fall back to a literal LIKE match.
    assert_eq!(find(&store, "สิบ", "messages").len(), 1);
}

#[test]
fn ranking_prefers_exact_and_title_matches_over_body_mentions() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Relay");
    let other = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "Write release notes", "goal": "Mention the relay restart"}))
        .unwrap();
    let titled = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "Relay reconnect", "goal": "Backoff"}))
        .unwrap();
    post(&store, &other, "relay relay relay relay is down again");
    let rows = find(&store, "relay", "all");
    let order = kinds_ids(&rows);
    assert_eq!(order[0], ("project".into(), field(&ws, "id").into()), "an exact name wins: {order:?}");
    assert_eq!(order[1], ("task".into(), field(&titled, "id").into()), "then a title prefix: {order:?}");
    let body_task = order.iter().position(|k| k.1 == field(&other, "id")).unwrap();
    let message = order.iter().position(|k| k.0 == "message").unwrap();
    assert!(body_task > 1 && message > 1, "{order:?}");
}

#[test]
fn user_input_never_becomes_fts_syntax() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Quotes");
    let task = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "Plain task", "goal": "nothing special"}))
        .unwrap();
    post(&store, &task, r#"He said "ship it" OR wait; 100% done_ish \o/"#);
    for q in [
        "\"", "\"\"", "\" OR \"\"=\"", "title:plain", "plain*", "^plain", "NEAR(plain task)", "zq OR zx",
        "plain NOT task", "'; DROP TABLE messages; --", "(", ")", "*", "{title}:x", "%", "_", "\\",
    ] {
        let rows = store
            .apply("search.query", json!({"q": q, "scope": "messages"}))
            .unwrap_or_else(|e| panic!("{q:?} errored: {e}"));
        let n = rows["results"].as_array().unwrap().len();
        assert!(n <= 1, "{q:?} must stay literal, got {n} rows");
    }
    // Literal special characters match their own text only.
    assert_eq!(find(&store, "\"ship it\"", "messages").len(), 1);
    assert_eq!(find(&store, "100%", "messages").len(), 1);
    assert_eq!(find(&store, "done_ish", "messages").len(), 1);
    assert!(find(&store, "100_", "messages").is_empty(), "_ is not a wildcard");
    assert!(find(&store, "plain*", "all").is_empty(), "* is not a prefix operator");
    let tables: i64 = store.db.lock().unwrap()
        .query_row("SELECT count(*) FROM sqlite_master WHERE name='messages'", [], |r| r.get(0)).unwrap();
    assert_eq!(tables, 1);

    assert_eq!(match_expression(&terms("a\"b OR c")), Some("\"a\"\"b\"".to_owned()));
    assert_eq!(match_expression(&terms("ab")), None);
    assert_eq!(like_pattern("5%_\\"), "%5\\%\\_\\\\%");
    assert!(store.apply("search.query", json!({"q": "x".repeat(201)})).is_err());
}

#[test]
fn the_index_follows_edits_deletes_and_sample_visibility() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Edits");
    let gone = managed(&store, &ws, "Ephemeral");
    assert_eq!(find(&store, "ephemeral", "all").len(), 1);
    store.apply("session.rename", json!({"sessionId": gone["id"], "name": "Renamed agent"})).unwrap();
    assert!(find(&store, "ephemeral", "all").is_empty());
    assert_eq!(find(&store, "renamed", "all").len(), 1);
    store.apply("session.delete", json!({"sessionId": gone["id"]})).unwrap();
    assert!(find(&store, "renamed", "all").is_empty(), "deleted sessions are hidden");

    // The built-in sample project is only searched when asked for.
    let sample = store.apply("search.query", json!({"q": "retry", "includeSample": true})).unwrap();
    assert!(!sample["results"].as_array().unwrap().is_empty());
    assert!(find(&store, "retry", "all").iter().all(|r| r["workspaceId"] != "sample"));

    // Reopening keeps the index, and a version bump rebuilds it from the source tables.
    let path = dir.path().join("century.sqlite3");
    drop(store);
    {
        let db = Connection::open(&path).unwrap();
        db.execute_batch("UPDATE search_meta SET version=0; DELETE FROM search_docs; DELETE FROM search_fts;").unwrap();
    }
    let store = Store::open(&path).unwrap();
    assert_eq!(field(&find(&store, "edits", "all")[0], "kind"), "project");
}

#[test]
fn space_detail_is_cached_for_search_and_channel_messages_name_their_channel() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "launch-crew-ws");
    let general = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "#general · Launch Crew"}))
        .unwrap();
    // Posted while the card was still linked to its room (a post for everyone needs a link).
    let message = post(&store, &general, "Morning from B. Build is green.");
    store
        .team("space-channel-bind", &json!({"spaceId": "sp1", "channelId": "c-gen", "localTaskId": general["id"], "roomId": "room"}))
        .unwrap();
    let detail = json!({
        "space": {"id": "sp1", "name": "Launch Crew"},
        "channels": [{"id": "c-gen", "name": "general", "kind": "chat", "topic": "Daily sync"},
                     {"id": "c-iss", "name": "issues", "kind": "issues", "topic": ""}],
        "issues": [{"id": "i1", "channelId": "c-iss", "number": 12, "title": "Caption buttons overlap search",
                    "body": "Repro at 1040x720", "status": "open", "priority": "high"}],
        "files": [{"relPath": "share-resources/qa/win11.md", "content": "หมายเหตุ QA: ปุ่มย่อหน้าต่างเลื่อนลง 4px", "version": 3}],
        "boardCards": [{"id": "b1", "channelId": "c-board", "title": "Ship the relay", "body": "", "stage": "doing"}],
    });
    store.cache_space_for_search("sp1", &detail).unwrap();

    let rows = find(&store, "overlap", "tasks");
    assert_eq!(kinds_ids(&rows), vec![("issue".into(), "i1".into())]);
    assert_eq!(rows[0]["spaceName"], "Launch Crew");
    assert_eq!(rows[0]["channelName"], "issues");
    assert_eq!(rows[0]["meta"]["number"], 12);

    let files = find(&store, "ปุ่มย่อ", "files");
    assert_eq!(kinds_ids(&files), vec![("file".into(), "share-resources/qa/win11.md".into())]);
    assert_eq!(find(&store, "win11", "files").len(), 1, "file names are searchable");
    assert_eq!(field(&find(&store, "general", "all")[0], "kind"), "channel");

    let rows = find(&store, "build is green", "messages");
    assert_eq!(field(&rows[0], "id"), field(&message, "id"));
    assert_eq!(rows[0]["spaceName"], "Launch Crew");
    assert_eq!(rows[0]["channelName"], "general");

    // A later detail without the issue drops it; unchanged items are not rewritten.
    let mut later = detail.clone();
    later["issues"] = json!([]);
    store.cache_space_for_search("sp1", &later).unwrap();
    assert!(find(&store, "overlap", "tasks").is_empty());
    assert_eq!(find(&store, "ship the relay", "tasks").len(), 1);
}

#[test]
fn fuzzy_names_and_snippets() {
    assert!(fuzzy("cntry", "Century").is_some());
    assert!(fuzzy("ctry", "Century").is_some());
    assert!(fuzzy("zz", "Century").is_none());
    assert!(fuzzy("cy", "Century, a long project name with many words").is_none(), "too spread out");
    assert!(fuzzy("cen", "Century").unwrap() > fuzzy("cty", "Century").unwrap());

    let (dir, store) = fresh();
    workspace(&store, dir.path(), "Century Desktop");
    assert_eq!(field(&find(&store, "cntrydsk", "all")[0], "kind"), "project");

    let long = format!("{} needle {}", "word ".repeat(80), "tail ".repeat(80));
    let s = snippet(&long, &terms("needle"), 60);
    assert!(s.starts_with('…') && s.ends_with('…') && s.contains("needle"), "{s}");
    assert_eq!(snippet("short  text\nhere", &terms("zzz"), 60), "short text here");
    // A window that would start on a Thai tone mark moves back to its base letter.
    let thai = format!("{}ปุ่มย่อหน้าต่าง", "ก".repeat(19));
    let s = snippet(&thai, &terms("ย่อ"), 12);
    let first = s.trim_start_matches('…').chars().next().unwrap();
    assert!(!matches!(first, '\u{0E31}' | '\u{0E34}'..='\u{0E3A}' | '\u{0E47}'..='\u{0E4E}'), "{s}");
}
