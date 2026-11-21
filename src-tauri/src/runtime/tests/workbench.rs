use super::*;

fn counters(i: i64) -> Value {
    json!({"inputTokens":i,"cachedInputTokens":2,"outputTokens":4,"reasoningOutputTokens":1,"totalTokens":i+4})
}

#[test]
fn rejected_starts_and_reroutes_preserve_only_observed_usage_attribution() {
    let mut f = Fixture::new("ours");
    f.driver.models.baseline(&json!({"model":"configured"}));
    f.driver.send("Rejected start").unwrap();
    f.driver
        .receive(json!({"id":"century/turn/1","error":{"message":"unavailable"}}))
        .unwrap();
    f.driver.send("Second start").unwrap();
    f.driver
        .receive(json!({"id":"century/turn/2","result":{"turn":{"id":"accepted"}}}))
        .unwrap();
    let update = |tokens| {
        json!({"method":"thread/tokenUsage/updated","params":{"threadId":"ours","turnId":"accepted",
        "tokenUsage":{"total":counters(tokens),"last":counters(tokens),"modelContextWindow":100}}})
    };
    f.driver.receive(update(17)).unwrap();
    f.driver.receive(update(8)).unwrap(); // late frame preceding the final measurement
    f.driver
        .receive(
            json!({"method":"model/rerouted","params":{"threadId":"ours","turnId":"accepted",
        "fromModel":"configured","toModel":"alternate"}}),
        )
        .unwrap();
    let events = f.events.lock().unwrap();
    let reports: Vec<_> = events
        .iter()
        .filter_map(|e| {
            if let RunEvent::Usage(r) = e {
                Some(r)
            } else {
                None
            }
        })
        .collect();
    assert_eq!(reports.len(), 2);
    assert_eq!(reports[0]["model"], "configured");
    assert!(reports[1]["model"].is_null());
    assert_eq!(reports[1]["number"], 1);
    assert_eq!(reports[1]["counts"][0], 17);
}

#[test]
fn only_confirmed_local_turns_contribute_telemetry_and_plans() {
    let mut f = Fixture::new("ours");
    f.driver
        .send_with_context("test", None, Some("card"))
        .unwrap();
    let usage = |thread: &str, turn: &str| {
        json!({"method":"thread/tokenUsage/updated","params":{"threadId":thread,"turnId":turn,
        "tokenUsage":{"last":counters(4),"total":counters(8),"modelContextWindow":1500}}})
    };
    f.driver.receive(usage("other", "mine")).unwrap();
    f.driver.receive(usage("ours", "unowned")).unwrap();
    f.driver
        .receive(json!({"method":"turn/started","params":{"threadId":"ours","turn":{"id":"mine"}}}))
        .unwrap();
    f.driver.receive(usage("ours", "mine")).unwrap();
    assert!(!f
        .events
        .lock()
        .unwrap()
        .iter()
        .any(|event| matches!(event, RunEvent::Usage(_))));
    f.driver
        .receive(json!({"id":"century/turn/1","result":{"turn":{"id":"mine"}}}))
        .unwrap();
    f.driver.receive(json!({"method":"turn/plan/updated","params":{"threadId":"ours","turnId":"mine","plan":[{"step":"Review","status":"completed"}]}})).unwrap();
    f.driver.receive(json!({"method":"turn/completed","params":{"threadId":"ours","turn":{"id":"mine","status":"completed"}}})).unwrap();
    f.driver.receive(usage("ours", "mine")).unwrap();
    f.driver.receive(usage("ours", "wrong")).unwrap();
    let e = f.events.lock().unwrap();
    assert_eq!(
        e.iter().filter(|e| matches!(e, RunEvent::Usage(_))).count(),
        2
    );
    assert!(e.iter().any(|e|matches!(e,RunEvent::Usage(v) if v["turn"]=="mine" && v["counts"]==json!([8,2,4,1]) && v["contextUsed"]==8)));
    assert!(e.iter().any(
        |e| matches!(e,RunEvent::Plan(v) if v["taskId"]=="card" && v["steps"][0]["title"]=="Review")
    ));
}

#[test]
fn selections_validate_catalog_and_restore_sticky_host_overrides() {
    let mut f = Fixture::new("a");
    let defaults = json!({"model":"basic","reasoningEffort":"low","approvalPolicy":{"granular":{"rules":true}}});
    f.driver.models.baseline(&defaults);
    f.driver.receive(json!({"id":"century/requirements","result":{"requirements":{"allowedApprovalPolicies":["untrusted"]}}})).unwrap();
    let model = |id: &str, effort: &str| json!({"id":id,"model":id,"displayName":id,"defaultReasoningEffort":effort,"supportedReasoningEfforts":[{"reasoningEffort":effort}]});
    f.driver.receive(json!({"id":"century/models/1","result":{"data":[model("basic","low")],"nextCursor":"next"}})).unwrap();
    assert_eq!(f.driver.models.options()["editable"], false);
    assert_eq!(f.frames().last().unwrap()["params"]["cursor"], "next");
    f.driver.receive(json!({"id":"century/models/2","result":{"data":[model("deep","high")],"nextCursor":null}})).unwrap();
    let choose = |model: &str, effort: &str, permission: &str| json!({"model":model,"effort":effort,"permission":permission});
    for invalid in [
        choose("basic", "low", "never"),
        choose("absent", "high", ""),
        choose("basic", "high", ""),
        choose("deep", "high", "unrestricted"),
    ] {
        assert!(f.driver.models.configure(&invalid).is_err());
    }
    f.start_turn("original");
    let original = &f
        .frames()
        .into_iter()
        .find(|r| r["method"] == "turn/start")
        .unwrap()["params"];
    assert!(!["model", "effort", "approvalPolicy", "sandboxPolicy"]
        .iter()
        .any(|key| original.get(key).is_some()));
    f.driver.models.configure(&choose("deep", "", "")).unwrap();
    let mut model_only = serde_json::Map::new();
    f.driver.models.apply_to_turn(&mut model_only);
    assert_eq!(model_only["effort"], "high");
    assert!(!model_only.contains_key("approvalPolicy"));
    f.driver
        .models
        .configure(&choose("deep", "high", "untrusted"))
        .unwrap();
    let finish = |id: &str| json!({"method":"turn/completed","params":{"threadId":"a","turn":{"id":id,"status":"completed"}}});
    f.driver.receive(finish("original")).unwrap();
    f.driver.send("two").unwrap();
    let params = f.frames().pop().unwrap()["params"].clone();
    assert_eq!(params["model"], "deep");
    assert_eq!(params["effort"], "high");
    assert_eq!(params["approvalPolicy"], "untrusted");
    assert!(params.get("sandboxPolicy").is_none());
    f.driver
        .receive(json!({"id":"century/turn/2","result":{"turn":{"id":"second"}}}))
        .unwrap();
    f.driver.receive(finish("second")).unwrap();
    f.driver.models.configure(&choose("", "", "")).unwrap();
    f.driver.send("three").unwrap();
    let defaults_sent = f.frames().pop().unwrap()["params"].clone();
    assert_eq!(defaults_sent["model"], "basic");
    assert_eq!(defaults_sent["effort"], "low");
    assert_eq!(defaults_sent["approvalPolicy"], defaults["approvalPolicy"]);
}
