use century_app::store::Store;
use serde_json::{json, Value};
use std::{fs, path::Path, process::Command};

fn group(folder: &Path) -> (Store, Value, Value) {
    fs::create_dir(folder).unwrap();
    let store = Store::open(&folder.join("board.db")).unwrap();
    let workspace = store
        .apply("workspace.create", json!({"name":"Studio","path":folder}))
        .unwrap();
    let task = store
        .apply(
            "task.create",
            json!({"workspaceId":workspace["id"],"title":"Team Group Chat · Studio"}),
        )
        .unwrap();
    (store, workspace, task)
}

fn agent(store: &Store, workspace: &Value, task: &Value, name: &str) -> Value {
    let session = store
        .apply(
            "session.create",
            json!({
                "workspaceId":workspace["id"],"taskId":task["id"],"name":name,
                "provider":"Claude","mode":"linked","locator":"Test provider"
            }),
        )
        .unwrap();
    store
        .apply(
            "session.configure",
            json!({"sessionId":session["id"],"runner":"external"}),
        )
        .unwrap();
    session["id"].clone()
}

#[test]
#[ignore = "starts two isolated boards and a TLS gateway; requires Node.js and OpenSSL"]
fn guest_agent_replies_on_the_hosts_team_card() {
    let temp = tempfile::tempdir().unwrap();
    let host = temp.path().join("host");
    let guest = temp.path().join("guest");
    let (host_store, host_project, host_task) = group(&host);
    let (guest_store, guest_project, guest_task) = group(&guest);
    let host_agent = agent(&host_store, &host_project, &host_task, "Claude Designer");
    let designer = agent(&guest_store, &guest_project, &guest_task, "Claude Designer");
    let reviewer = agent(&guest_store, &guest_project, &guest_task, "Claude Reviewer");
    let fixture = json!({
        "temp":temp.path(),"hostDb":host.join("board.db"),"guestDb":guest.join("board.db"),
        "hostTask":host_task["id"],"guestTask":guest_task["id"],
        "hostAgent":host_agent,"designer":designer,"reviewer":reviewer
    });
    let config = temp.path().join("fixture.json");
    fs::write(&config, serde_json::to_vec(&fixture).unwrap()).unwrap();
    drop(host_store);
    drop(guest_store);
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let status = Command::new("node")
        .current_dir(root)
        .arg(root.join("tests/team-chat.mjs"))
        .arg(config)
        .env("CENTURY_BOARD_BIN", env!("CARGO_BIN_EXE_century-board"))
        .env_remove("CENTURY_SESSION_ID")
        .env_remove("CENTURY_RUN_ID")
        .status()
        .unwrap();
    assert!(status.success(), "two-board group chat fixture failed");
}
