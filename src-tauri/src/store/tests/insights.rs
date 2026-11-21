use super::*;

#[test]
fn cumulative_reports_are_idempotent_scoped_and_readable_after_reopen() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Measurements");
    let session = managed(&store, &ws, "A");
    let concurrent = managed(&store, &ws, "B");
    let read = |s: &Store, ws: &Value| {
        s.apply("insights.read", json!({"workspaceId":ws["id"]}))
            .unwrap()
    };
    let add = |s: &Value, number: i64, counts: Value| {
        store.apply("provider.usage",json!({"sessionId":s["id"],"runId":s["runId"],
        "report":{"turn":format!("turn-{number}"),"number":number,"model":"test-model","counts":counts,"contextUsed":12,"contextWindow":1000}})).unwrap()
    };
    add(&session, 1, json!([100, 50, 25, 7]));
    add(&session, 1, json!([125, 60, 35, 8]));
    add(&session, 1, json!([110, 51, 27, 7]));
    add(&session, 2, json!([225, 90, 45, 10]));
    add(&session, 2, json!([225, 90, 45, 10]));
    add(&concurrent, 1, json!([200, 100, 60, 6]));
    add(&session, 4, json!([300, 100, 80, 25])); // unknown preceding turn
    assert!(store
        .apply(
            "provider.usage",
            json!({"sessionId":session["id"],"runId":"unrelated","report":{}})
        )
        .is_err());
    let quota = |s: &Value, replace: bool, windows: Value| {
        store
            .apply(
                "provider.quota",
                json!({"sessionId":s["id"],"runId":s["runId"],
        "report":{"account":"private-account","replace":replace,"windows":windows}}),
            )
            .unwrap()
    };
    let window = |slot: &str, used: i64, duration: Value| json!({"scope":"codex","slot":slot,"label":slot,"usedPercent":used,"windowMinutes":duration,"resetsAt":2000000000000i64});
    quota(
        &session,
        true,
        json!([
            window("primary", 20, json!(300)),
            window("secondary", 30, json!(10080))
        ]),
    );
    quota(&session, false, json!([window("primary", 21, Value::Null)]));
    quota(
        &concurrent,
        true,
        json!([window("primary", 22, json!(300))]),
    );
    let data = read(&store, &ws);
    assert_eq!(data["accounts"].as_array().unwrap().len(), 1);
    assert_eq!(data["accounts"][0]["windows"].as_array().unwrap().len(), 2);
    assert!(!data.to_string().contains("private-account"));
    assert_eq!(data["usage"].as_array().unwrap().len(), 4);
    let turns: Vec<_> = data["usage"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|u| u["sessionId"] == session["id"])
        .collect();
    assert_eq!(turns[0]["input"], 125);
    assert_eq!(turns[1]["input"], 100);
    assert_eq!(turns[1]["cachedInput"], 30);
    assert_eq!(turns[1]["output"], 10);
    assert_eq!(turns[1]["reasoningOutput"], 2);
    assert!(turns[1]["costUsd"].is_null());
    assert!(turns[2]["input"].is_null());
    assert_eq!(
        read(&store, &json!({"id":"sample"}))["source"],
        "unavailable"
    );
    drop(store);
    let reopened = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    assert_eq!(read(&reopened, &ws), data);
}
