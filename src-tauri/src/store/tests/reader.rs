use super::*;

#[test]
fn transcript_previews_read_full_text_only_for_the_selected_session_and_row() {
    let (_dir, store) = fresh();
    let session = "sample-tests";
    let add = |role: &str, body: &str| {
        store
            .apply(
                "log.add",
                json!({"sessionId":session,"runId":"sample-run-tests","role":role,"body":body}),
            )
            .unwrap()
    };
    let text = format!(
        " \n{}\0{}\n  final line 🧑‍💻\r\n",
        "ท".repeat(37),
        "🦀".repeat(23_001)
    );
    add("agent", &text);
    add("user", &text);
    add("system", &text);
    // Older releases saved a literal ellipsis where the source had already been lost.
    let legacy = format!("{}…", "x".repeat(4096));
    add("agent", &legacy);
    let full = store
        .apply("session.logs", json!({"sessionId":session}))
        .unwrap();
    let previews = store
        .apply("session.logs", json!({"sessionId":session,"preview":true}))
        .unwrap();
    let rows = previews.as_array().unwrap();
    let n = rows.len();
    for i in [n - 4, n - 3] {
        let row = &rows[i];
        assert_eq!(row["body"], text.chars().take(4000).collect::<String>());
        assert_eq!(row["hasMore"], true);
        assert!(full[i].get("seq").is_none());
        assert_eq!(full[i]["body"], text);
        let read = store
            .apply("session.log", json!({"sessionId":session,"seq":row["seq"]}))
            .unwrap();
        assert_eq!(read["body"], text);
        assert_eq!(read["seq"], row["seq"]);
        assert_eq!(read["createdAt"], full[i]["createdAt"]);
        assert_eq!(read["hasMore"], false);
        assert!(store
            .apply(
                "session.log",
                json!({"sessionId":"sample-review","seq":row["seq"]})
            )
            .is_err());
    }
    assert_eq!(full[n - 2]["body"], clipped(&text, 4096));
    assert_eq!(full[n - 1]["body"], legacy);
    let expired = rows[n - 4]["seq"].clone();
    for i in 0..LOG_LIMIT {
        add("agent", &format!("retained {i}"));
    }
    let batch = store
        .apply("session.logs", json!({"sessionId":session,"preview":true}))
        .unwrap();
    let batch = batch.as_array().unwrap();
    assert_eq!(batch.len(), LOG_LIMIT as usize);
    assert!(batch.iter().all(|r| r["hasMore"] == false));
    assert!(store
        .apply("session.log", json!({"sessionId":session,"seq":expired}))
        .is_err());
    assert!(store
        .apply("session.log", json!({"sessionId":session,"seq":"2"}))
        .is_err());
}

#[test]
fn dashboard_requests_read_bounded_prefixes_and_explicit_lookup_recovers_the_exact_payload() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Approval reader");
    let agent = managed(&store, &ws, "Asker");
    let long = format!(
        "{}{}",
        "🦀".repeat(4000),
        "\0\r\nold tail 文 with spaces \n".repeat(4000)
    );
    let exact = "🦀".repeat(4000);
    let save = |key: &str, body: &str| {
        store
            .apply(
                "request.open",
                json!({"sessionId":agent["id"],"runId":agent["runId"],
        "providerKey":key,"label":"Inspect contents","detail":body}),
            )
            .unwrap()
    };
    let boundary = save("exact", &exact);
    for i in 0..16 {
        save(&format!("large-{i}"), &long);
    }
    let snapshot = store
        .apply(
            "snapshot",
            json!({"signalWorkspace":ws["id"],"boardWorkspace":ws["id"]}),
        )
        .unwrap();
    let requests = snapshot["requests"].as_array().unwrap();
    let mut long_rows = 0;
    for row in requests.iter().filter(|r| r["sessionId"] == agent["id"]) {
        assert_eq!(row["detail"], exact);
        assert!(row.get("storageRow").is_none());
        let full = store.apply("request.get", json!({"id":row["id"]})).unwrap();
        assert_eq!(row["runId"], full["runId"]);
        if row["id"] == boundary["id"] {
            assert_eq!(row["detailTruncated"], false);
            assert_eq!(full["detail"], exact);
        } else {
            assert_eq!(row["detailTruncated"], true);
            assert_eq!(full["detail"], long);
            long_rows += 1;
        }
    }
    assert_eq!(long_rows, 16);
    assert!(!snapshot.to_string().contains("old tail"));
}
