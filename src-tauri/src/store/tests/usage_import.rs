use super::*;
use std::fs;

fn linked(store: &Store, ws: &Value, provider: &str) -> String {
    let session = store
        .apply(
            "session.create",
            json!({"workspaceId":ws["id"],"provider":provider,
            "mode":"linked","locator":"Existing terminal"}),
        )
        .unwrap();
    field(&session, "id").to_owned()
}

fn observations(store: &Store, ws: &Value) -> Vec<Value> {
    store
        .apply("insights.read", json!({"workspaceId":ws["id"]}))
        .unwrap()["usage"]
        .as_array()
        .unwrap()
        .clone()
}

fn write_lines(path: &Path, lines: &[&Value]) {
    fs::write(
        path,
        lines
            .iter()
            .map(|v| v.to_string())
            .collect::<Vec<_>>()
            .join("\n"),
    )
    .unwrap();
}

#[test]
fn claude_import_reopens_deduplicates_and_rejects_a_mixed_project_atomically() {
    let (dir, store) = fresh();
    let second = tempfile::tempdir().unwrap();
    let a = workspace(&store, dir.path(), "A");
    let b = workspace(&store, second.path(), "B");
    let project = field(&a, "id");
    let id = linked(&store, &a, "Claude");
    let other = linked(&store, &b, "Claude");
    let path = dir.path().join("session.jsonl");
    let instant = now();
    let mut row = json!({"type":"assistant","timestamp":chrono::DateTime::from_timestamp_millis(instant).unwrap().to_rfc3339(),
        "cwd":dir.path(),"sessionId":"ext-1","requestId":"req-1","message":{"id":"msg-1",
        "model":"claude-executor","usage":{"input_tokens":20,"cache_read_input_tokens":4,"cache_creation_input_tokens":3,
        "output_tokens":6,"iterations":[{"type":"advisor_message","model":"claude-advisor","input_tokens":3,"output_tokens":1}]},
        "content":[{"text":"fixture-private-canary"}]}});
    write_lines(&path, &[&row, &row]);
    let result = store.import_selected(project, &id, &path).unwrap();
    assert_eq!(result["added"], 2);
    assert_eq!(
        store.import_selected(project, &id, &path).unwrap()["unchanged"],
        2
    );
    row["message"]["usage"]["output_tokens"] = json!(7);
    row["costUSD"] = json!(0.);
    write_lines(&path, &[&row]);
    assert_eq!(
        store.import_selected(project, &id, &path).unwrap()["updated"],
        1
    );
    let data = observations(&store, &a);
    assert_eq!(data.len(), 2);
    assert!(!json!(data).to_string().contains("fixture-private-canary"));
    let recorded = data
        .iter()
        .find(|r| r["model"] == "claude-executor")
        .unwrap();
    assert_eq!(recorded["at"], instant);
    assert_eq!(recorded["input"], 27);
    assert_eq!(recorded["cachedInput"], 4);
    assert_eq!(recorded["cacheWriteInput"], 3);
    assert_eq!(recorded["output"], 7);
    assert!(recorded["reasoningOutput"].is_null());
    assert_eq!(recorded["costUsd"], 0.);
    assert_eq!(recorded["source"], "claude-import");
    let advisor = data
        .iter()
        .find(|r| r["model"] == "claude-advisor")
        .unwrap();
    assert!(advisor["costUsd"].is_null());
    assert_eq!(advisor["input"], 3);
    assert!(store
        .import_selected(field(&b, "id"), &other, &path)
        .is_err());
    let another = linked(&store, &a, "Claude");
    assert!(store.import_selected(project, &another, &path).is_err());
    row["message"]["usage"]["output_tokens"] = json!(10);
    let mut wrong = row.clone();
    wrong["cwd"] = json!(second.path());
    write_lines(&path, &[&row, &wrong]);
    assert!(store.import_selected(project, &id, &path).is_err());
    assert_eq!(observations(&store, &a), data);
    assert!(observations(&store, &b).is_empty());
    drop(store);
    let reopened = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    assert_eq!(observations(&reopened, &a), data);
}

#[test]
fn grok_import_checks_the_native_project_and_converts_reported_cost_ticks() {
    let (dir, store) = fresh();
    let outside = tempfile::tempdir().unwrap();
    let ws = workspace(&store, dir.path(), "Grok project");
    let other = workspace(&store, outside.path(), "Other");
    let id = linked(&store, &ws, "Grok");
    let other_id = linked(&store, &other, "Grok");
    let cwd = dir.path().to_string_lossy();
    let encoded =
        percent_encoding::utf8_percent_encode(&cwd, percent_encoding::NON_ALPHANUMERIC).to_string();
    let folder = outside.path().join(encoded).join("grok-session");
    fs::create_dir_all(&folder).unwrap();
    let path = folder.join("updates.jsonl");
    let instant = now();
    let counts = json!({"inputTokens":120,"outputTokens":50,"cachedReadTokens":40,"cacheCreationTokens":4,"reasoningTokens":20});
    let mut record = json!({"method":"_x.ai/session/update","params":{"sessionId":"grok-session","_meta":{"agentTimestampMs":instant},
        "update":{"sessionUpdate":"turn_completed","prompt_id":"prompt-1","usage":{
            "costUsdTicks":230272000,"modelUsage":{"grok-fixture":counts}}}}});
    write_lines(&path, &[&record, &record]);
    assert_eq!(
        store.import_selected(field(&ws, "id"), &id, &path).unwrap()["added"],
        1
    );
    assert_eq!(
        store.import_selected(field(&ws, "id"), &id, &path).unwrap()["unchanged"],
        1
    );
    let rows = observations(&store, &ws);
    assert_eq!(rows.len(), 1);
    let row = &rows[0];
    assert_eq!(row["model"], "grok-fixture");
    assert_eq!(row["source"], "grok-import");
    assert_eq!(row["at"], instant);
    assert_eq!(row["input"], 120);
    assert_eq!(row["cachedInput"], 40);
    assert_eq!(row["cacheWriteInput"], 4);
    assert_eq!(row["output"], 50);
    assert_eq!(row["reasoningOutput"], 20);
    assert!((row["costUsd"].as_f64().unwrap() - 0.0230272).abs() < 1e-12);
    assert!(store
        .import_selected(field(&other, "id"), &other_id, &path)
        .is_err());
    record["params"]["sessionId"] = json!("another");
    write_lines(&path, &[&record]);
    assert!(store.import_selected(field(&ws, "id"), &id, &path).is_err());
    assert_eq!(observations(&store, &ws), rows);
}
