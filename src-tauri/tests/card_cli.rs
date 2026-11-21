use century_app::store::Store;
use serde_json::{json, Value};
use std::process::Command;

#[test]
fn two_board_terminals_share_steps_and_keep_their_card_identity() {
    let temp = tempfile::tempdir().unwrap();
    let db = temp.path().join("isolated-board.sqlite3");
    let store = Store::open(&db).unwrap();
    let outside = store
        .apply(
            "task.create",
            json!({"workspaceId":"sample","title":"Another card"}),
        )
        .unwrap();
    let run = |session: &str, args: &[&str]| -> Result<Value, String> {
        let actor = store.apply("session.get", json!({"sessionId":session}))?;
        let output = Command::new(env!("CARGO_BIN_EXE_century-board"))
            .args(args)
            .env("CENTURY_BOARD_DB", &db)
            .env("CENTURY_SESSION_ID", session)
            .env("CENTURY_RUN_ID", actor["runId"].as_str().unwrap())
            .output()
            .unwrap();
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).into_owned());
        }
        serde_json::from_slice(&output.stdout).map_err(|err| err.to_string())
    };
    let task = "sample-retry";
    let author = "sample-tests";
    let peer = "sample-review";
    let parent = run(
        author,
        &["step-add", task, "--title", "Document shared work"],
    )
    .unwrap();
    let id = parent["id"].as_str().unwrap();
    let child = run(
        peer,
        &[
            "step-add",
            task,
            "--parent",
            id,
            "--title",
            "Publish the example",
        ],
    )
    .unwrap();
    let child_id = child["id"].as_str().unwrap();
    assert_eq!(child["parentId"], id);
    run(peer, &["step-done", task, child_id]).unwrap();
    let steps = run(author, &["steps", task]).unwrap();
    let steps = steps.as_array().unwrap();
    assert!(steps.iter().any(|s| s["id"] == id && s["done"] == true));
    assert!(steps
        .iter()
        .any(|s| s["id"] == child_id && s["done"] == true));
    assert_eq!(
        run(author, &["step-done", task, child_id, "--open"]).unwrap()["done"],
        false
    );
    assert!(run(peer, &["files", task]).unwrap().is_array());
    assert!(run(peer, &["steps", task, "--session", author]).is_err());
    assert!(run(peer, &["files", outside["id"].as_str().unwrap()]).is_err());
}
