use super::*;

#[test]
#[ignore = "uses an offline Node provider over private stdio"]
fn managed_workbench_receives_live_catalog_quotas_and_the_selected_turn() {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store
        .apply(
            "workspace.create",
            json!({"name":"Workbench","path":folder.path()}),
        )
        .unwrap();
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Measure an offline turn"}),
        )
        .unwrap();
    let session = store
        .apply(
            "session.create",
            json!({"workspaceId":ws["id"],"provider":"Codex","mode":"managed","taskId":task["id"]}),
        )
        .unwrap();
    let controller = Controller::new(store.clone(), db, Arc::new(|| {})).unwrap();
    let id = field(&session, "id").unwrap();
    let run = field(&session, "runId").unwrap();
    let read = || {
        controller
            .dispatch("insights.read", json!({"workspaceId":ws["id"]}))
            .unwrap()
    };
    controller
        .runtime
        .launch_fixture(id, run, folder.path(), controller.sink(id, run))
        .unwrap();
    let options = wait_for(|| {
        controller
            .dispatch("model.options", json!({"sessionId":id}))
            .ok()
            .filter(|v| v["editable"] == true)
    });
    assert_eq!(options["models"].as_array().unwrap().len(), 2);
    let accounts = wait_for(|| {
        read()["accounts"]
            .as_array()
            .cloned()
            .filter(|v| !v.is_empty())
    });
    assert_eq!(accounts[0]["windows"][0]["usedPercent"], 23);
    assert_eq!(accounts[0]["windows"][0]["resetsAt"], 2000000000000i64);
    let choice = json!({"sessionId":id,"runId":run,"model":"fixture-deep","effort":"high","permission":"untrusted"});
    let mut stale = choice.clone();
    stale["runId"] = json!("unrelated");
    assert!(controller.dispatch("model.configure", stale).is_err());
    controller.dispatch("model.configure", choice).unwrap();
    assert!(controller
        .dispatch(
            "session.send",
            json!({"sessionId":id,"runId":run,"text":"settings-proof","taskId":"sample-retry"})
        )
        .is_err());
    controller
        .dispatch(
            "session.send",
            json!({"sessionId":id,"runId":run,"text":"settings-proof","taskId":task["id"]}),
        )
        .unwrap();
    let report = wait_for(|| {
        let v = read();
        (v["plans"].as_array().is_some_and(|p| !p.is_empty())
            && v["usage"].as_array().is_some_and(|u| u.len() == 1))
        .then_some(v)
    });
    assert_eq!(report["usage"][0]["model"], "fixture-deep");
    assert_eq!(report["usage"][0]["input"], 120);
    assert_eq!(report["plans"][0]["taskId"], task["id"]);
    assert_eq!(report["plans"][0]["steps"][0]["status"], "inProgress");
    let proof = wait_for(|| {
        let logs = store
            .apply("session.logs", json!({"sessionId":id}))
            .unwrap();
        logs.as_array()?
            .iter()
            .filter(|r| r["role"] == "agent")
            .find_map(|r| serde_json::from_str::<Value>(r["body"].as_str()?).ok())
    });
    assert_eq!(proof["model"], "fixture-deep");
    assert_eq!(proof["effort"], "high");
    assert_eq!(proof["approvalPolicy"], "untrusted");
    assert!(proof.get("sandboxPolicy").is_none());
    controller.shutdown();
}
