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

#[test]
fn agent_search_is_strictly_scoped_to_own_project_or_space_and_never_leaks_others() {
    let (dir, store) = fresh();
    let dir_a = dir.path().join("alpha");
    let dir_b = dir.path().join("beta");
    std::fs::create_dir_all(&dir_a).unwrap();
    std::fs::create_dir_all(&dir_b).unwrap();
    let ws_a = workspace(&store, &dir_a, "Project Alpha");
    let ws_b = workspace(&store, &dir_b, "Project Beta");
    assert_ne!(ws_a["id"], ws_b["id"]);

    let card_a_joined = store
        .apply("task.create", json!({"workspaceId": ws_a["id"], "title": "Alpha Joined"}))
        .unwrap();
    let card_a_other = store
        .apply("task.create", json!({"workspaceId": ws_a["id"], "title": "Alpha Other"}))
        .unwrap();
    let card_a_archived = store
        .apply("task.create", json!({"workspaceId": ws_a["id"], "title": "Alpha Archived"}))
        .unwrap();
    let card_a_chan = store
        .apply("task.create", json!({"workspaceId": ws_a["id"], "title": "#general · Space Alpha"}))
        .unwrap();
    let card_b = store
        .apply("task.create", json!({"workspaceId": ws_b["id"], "title": "Beta Secret"}))
        .unwrap();
    let card_b_chan = store
        .apply("task.create", json!({"workspaceId": ws_b["id"], "title": "#general · Space Beta"}))
        .unwrap();

    // Agent A joins card_a_joined only; unjoined agent belongs to ws_a with no joined cards.
    let agent_a = store.apply("session.create", json!({
        "workspaceId": ws_a["id"], "name": "Crab", "provider": "Claude",
        "mode": "linked", "locator": "Claude", "taskId": card_a_joined["id"]
    })).unwrap();
    let agent_unjoined = managed(&store, &ws_a, "Fresh");

    let m_joined = store.apply("message.post", json!({
        "taskId": card_a_joined["id"], "sessionId": agent_a["id"], "kind": "decision",
        "body": "Decision on nebula protocol for Alpha joined card"
    })).unwrap();
    let m_other = store.apply("message.post", json!({
        "taskId": card_a_other["id"], "kind": "result",
        "body": "Result on nebula protocol for Alpha unjoined card"
    })).unwrap();
    let m_chan = store.apply("message.post", json!({
        "taskId": card_a_chan["id"], "kind": "question",
        "body": "Question on nebula protocol in Space Alpha channel"
    })).unwrap();
    let m_deleted = store.apply("message.post", json!({
        "taskId": card_a_chan["id"], "kind": "decision",
        "body": "Deleted nebula secret in Space Alpha channel"
    })).unwrap();
    store.apply("message.post", json!({
        "taskId": card_a_archived["id"], "kind": "decision",
        "body": "Archived nebula decision in Alpha"
    })).unwrap();
    store.apply("task.archive", json!({"taskId": card_a_archived["id"], "archived": true})).unwrap();
    store.apply("message.post", json!({
        "taskId": card_b["id"], "kind": "decision",
        "body": "Beta private nebula decision must never leak"
    })).unwrap();
    store.apply("message.post", json!({
        "taskId": card_b_chan["id"], "kind": "decision",
        "body": "Space Beta nebula decision must never leak"
    })).unwrap();

    // Bind two separate Spaces to the two workspaces (after posting, since unbound channel cards have no relay room link).
    store.db.lock().unwrap().execute(
        "INSERT INTO local_spaces(space_id,slug,name,workspace_id,local_ws_path,cred_mode,onboarded_at)
         VALUES('sp-a','alpha','Space Alpha',?1,'/tmp/a','local',1),
               ('sp-b','beta','Space Beta',?2,'/tmp/b','local',2)",
        params![field(&ws_a, "id"), field(&ws_b, "id")],
    ).unwrap();
    store.team("space-channel-bind", &json!({
        "spaceId": "sp-a", "channelId": "ch-a", "localTaskId": card_a_chan["id"], "roomId": "room-a"
    })).unwrap();
    store.team("space-channel-bind", &json!({
        "spaceId": "sp-b", "channelId": "ch-b", "localTaskId": card_b_chan["id"], "roomId": "room-b"
    })).unwrap();
    store.cache_space_for_search("sp-a", &json!({
        "space": {"id": "sp-a", "name": "Space Alpha"},
        "channels": [{"id": "ch-a", "name": "general", "kind": "chat", "topic": ""}]
    })).unwrap();
    store.team("space-message-meta-import", &json!({
        "spaceId": "sp-a", "channelId": "ch-a",
        "meta": [{"messageId": m_deleted["id"], "body": null, "editedAt": null, "deletedAt": 999, "rev": 1}]
    })).unwrap();

    // Even if another project has >400 matching messages, Alpha's own matches are never crowded out.
    {
        let db = store.db.lock().unwrap();
        for i in 0..420 {
            db.execute(
                "INSERT INTO messages(id,task_id,author,kind,body,created_at) VALUES(?1,?2,'Outsider','decision',?3,?4)",
                params![format!("beta-flood-{i}"), field(&card_b, "id"), format!("nebula noise {i}"), 1000 + i],
            ).unwrap();
        }
    }

    // 1) Without project=true, agent_a searches its joined card(s) only.
    let joined = store.apply("search.agent", json!({
        "sessionId": agent_a["id"], "q": "nebula", "project": false
    })).unwrap();
    assert_eq!(joined["scope"], "joined");
    let rows = joined["results"].as_array().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0]["id"], m_joined["id"]);

    // 2) With project=true, agent_a sees all active cards & Space Alpha channels, NEVER Beta / archived / deleted.
    let wide = store.apply("search.agent", json!({
        "sessionId": agent_a["id"], "q": "nebula", "project": true
    })).unwrap();
    assert_eq!(wide["scope"], "space");
    let rows = wide["results"].as_array().unwrap();
    let ids: Vec<&str> = rows.iter().filter_map(|r| r["id"].as_str()).collect();
    assert_eq!(ids.len(), 3, "only the 3 live Alpha/Space-Alpha posts: {rows:?}");
    assert!(ids.contains(&field(&m_joined, "id")));
    assert!(ids.contains(&field(&m_other, "id")));
    assert!(ids.contains(&field(&m_chan, "id")));
    let chan_row = rows.iter().find(|r| r["id"] == m_chan["id"]).unwrap();
    assert_eq!(chan_row["channel"], "general");

    // 3) An unjoined session in Alpha falls back to Alpha/Space-Alpha only, never Beta or sample.
    let fresh_res = store.apply("search.agent", json!({
        "sessionId": agent_unjoined["id"], "q": "nebula"
    })).unwrap();
    assert_eq!(fresh_res["results"].as_array().unwrap().len(), 3);
    let sample_leak = store.apply("search.agent", json!({
        "sessionId": agent_a["id"], "q": "retry", "project": true
    })).unwrap();
    assert!(sample_leak["results"].as_array().unwrap().is_empty(), "sample project never leaks to real project agents");

    // 4) Deleted or unknown session is refused.
    assert!(store.apply("search.agent", json!({"sessionId": "missing", "q": "nebula"})).is_err());
    store.apply("session.delete", json!({"sessionId": agent_unjoined["id"]})).unwrap();
    assert!(store.apply("search.agent", json!({"sessionId": agent_unjoined["id"], "q": "nebula"})).is_err());
}

#[test]
fn agent_search_caps_at_eight_filters_kind_handles_thai_and_roundtrips_with_read() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Thai Project");
    let card = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "แผนงานหลัก"})).unwrap();
    let agent = managed(&store, &ws, "Beckham");

    for i in 0..10 {
        let kind = match i % 3 {
            0 => "decision",
            1 => "result",
            _ => "question",
        };
        store.apply("message.post", json!({
            "taskId": card["id"], "sessionId": agent["id"], "kind": kind,
            "body": format!("บันทึกครั้งที่ {i}: ตกลงใช้ดัชนีเดิมสำหรับค้นหาภาษาไทย สิบ")
        })).unwrap();
    }

    // Default and >8 limit both cap at 8.
    let all = store.apply("search.agent", json!({"sessionId": agent["id"], "q": "ค้นหาภาษาไทย", "limit": 25})).unwrap();
    let rows = all["results"].as_array().unwrap();
    assert_eq!(rows.len(), 8);
    for row in rows {
        assert_eq!(row["author"], "Beckham");
        assert_eq!(row["card"], "แผนงานหลัก");
        assert_eq!(row["taskId"], card["id"]);
        assert!(row["createdAt"].as_i64().is_some());
        assert!(row["snippet"].as_str().unwrap().contains("ค้นหาภาษาไทย"));
        let full = store.apply("message.read", json!({"messageId": row["id"]})).unwrap();
        assert_eq!(full["id"], row["id"]);
    }

    // Kind filtering works for decision, result, question and rejects unknown kinds.
    for kind in ["decision", "result", "question"] {
        let filtered = store.apply("search.agent", json!({
            "sessionId": agent["id"], "q": "ค้นหาภาษาไทย", "kind": kind
        })).unwrap();
        let list = filtered["results"].as_array().unwrap();
        assert!(!list.is_empty());
        assert!(list.iter().all(|r| r["kind"] == kind));
    }
    assert!(store.apply("search.agent", json!({"sessionId": agent["id"], "q": "ค้นหาภาษาไทย", "kind": "note"})).is_err());

    // Two-character Thai query uses LIKE fallback cleanly and honors limit < 8.
    let short = store.apply("search.agent", json!({"sessionId": agent["id"], "q": "สิบ", "limit": 3})).unwrap();
    assert_eq!(short["results"].as_array().unwrap().len(), 3);
}
