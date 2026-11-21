use super::*;
use std::time::{Duration, Instant};
mod workbench;

fn wait_for<T>(mut check: impl FnMut() -> Option<T>) -> T {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        if let Some(value) = check() {
            return value;
        }
        assert!(
            Instant::now() < deadline,
            "Timed out waiting for the offline provider"
        );
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
#[ignore = "requires Node.js for a live, offline provider process"]
fn a_group_question_anchors_approval_to_its_card_across_session_focus_changes() {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.db");
    let store = Store::open(&db).unwrap();
    let ws = store
        .apply(
            "workspace.create",
            json!({"name":"Shop","path":folder.path()}),
        )
        .unwrap();
    let card = |title| {
        store
            .apply("task.create", json!({"workspaceId":ws["id"],"title":title}))
            .unwrap()
    };
    let focus = card("A, the current focus");
    let group = card("B, the separate board conversation");
    let session = store
        .apply(
            "session.create",
            json!({"workspaceId":ws["id"],"provider":"Codex",
        "mode":"managed","taskId":focus["id"]}),
        )
        .unwrap();
    let session_id = field(&session, "id").unwrap();
    let run = field(&session, "runId").unwrap();
    store
        .apply(
            "task.participate",
            json!({"taskId":group["id"],"sessionId":session_id,"joined":true}),
        )
        .unwrap();
    let controller = Controller::new(store.clone(), db, Arc::new(|| {})).unwrap();
    controller
        .runtime
        .launch_fixture(
            session_id,
            run,
            folder.path(),
            controller.sink(session_id, run),
        )
        .unwrap();
    let current = || {
        store
            .apply("session.get", json!({"sessionId":session_id}))
            .unwrap()
    };
    wait_for(|| (current()["status"] == "ready").then_some(()));

    let approval = |key: &str| {
        wait_for(|| {
            store.apply("snapshot", json!({})).unwrap()["requests"]
                .as_array()
                .unwrap()
                .iter()
                .find(|r| {
                    r["sessionId"] == session_id && r["runId"] == run && r["providerKey"] == key
                })
                .cloned()
        })
    };
    let finish = |request: &Value| {
        controller
            .dispatch(
                "approval.answer",
                json!({"id":request["id"],"runId":run,"allow":false}),
            )
            .unwrap();
        wait_for(|| (current()["status"] == "review").then_some(()));
    };
    controller.dispatch("message.post",json!({"taskId":group["id"],"kind":"question","body":"Can someone check this card's test?"})).unwrap();
    let from_group = approval("7");
    assert_eq!(from_group["taskId"], group["id"]);
    assert_eq!(from_group["workspaceId"], ws["id"]);
    assert_eq!(current()["taskId"], focus["id"]);
    finish(&from_group);

    controller
        .dispatch(
            "session.send",
            json!({"sessionId":session_id,"runId":run,"text":"Continue the focused task."}),
        )
        .unwrap();
    let direct = approval("8");
    assert_eq!(direct["taskId"], focus["id"]);
    finish(&direct);

    controller
        .runtime
        .send(session_id, run, "A message with no identified source card.")
        .unwrap();
    let unscoped = approval("9");
    assert_eq!(unscoped["taskId"], Value::Null);
    finish(&unscoped);

    controller
        .dispatch(
            "task.handoff",
            json!({"taskId":group["id"],"sessionId":session_id}),
        )
        .unwrap();
    let handoff = approval("10");
    assert_eq!(handoff["taskId"], group["id"]);
    assert_eq!(approval("8")["taskId"], focus["id"]);
    finish(&handoff);
}
