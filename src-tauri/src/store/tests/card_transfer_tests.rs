use super::*;
use crate::store::card_transfer::command;
use std::fs;

#[test]
fn atomic_import_and_selective_undo() {
    let (dir, s) = fresh();
    let ws = workspace(&s, dir.path(), "Board");
    let w = &ws["id"];
    let add = |cards: Value| {
        command(
            &s,
            "desktop.cardTransfer.add",
            &json!({"workspaceId":w,"cards":cards}),
        )
    };
    let list = || {
        s.apply("snapshot", json!({})).unwrap()["tasks"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|t| t["workspaceId"] == *w)
            .cloned()
            .collect::<Vec<_>>()
    };
    assert!(add(json!([{"title":""},{"title":"valid"}])).is_err());
    assert!(list().is_empty());
    let batch = add(json!([{"title":"remove"},{"title":"move"},{"title":"post"},{"title":"join"}]))
        .unwrap();
    add(json!([{"title":"separate"}])).unwrap();
    for t in list() {
        let id = &t["id"];
        match field(&t, "title") {
            "move" => {
                for stage in ["done", "open"] {
                    s.apply("task.move", json!({"taskId":id,"stage":stage}))
                        .unwrap();
                }
            }
            "post" => {
                s.apply("message.post", json!({"taskId":id,"body":"Reviewed"}))
                    .unwrap();
            }
            "join" => {
                let agent = managed(&s, &ws, "Dev");
                s.apply(
                    "task.participate",
                    json!({"taskId":id,"sessionId":agent["id"],"joined":true}),
                )
                .unwrap();
            }
            _ => {}
        }
    }
    let undo = || {
        command(
            &s,
            "desktop.cardTransfer.undo",
            &json!({"workspaceId":w,"batch":batch["batch"]}),
        )
        .unwrap()
    };
    assert_eq!(undo()["removed"], 1);
    assert_eq!(undo()["removed"], 0);
    assert_eq!(list().len(), 4);
    assert!(list().iter().all(|t| t["title"] != "remove"));
}

#[test]
fn export_is_reviewed_scoped_and_never_clobbers() {
    let (dir, s) = fresh();
    let ws = workspace(&s, dir.path(), "Board");
    let w = &ws["id"];
    for stage in ["open", "done", "done"] {
        let task=s.apply("task.create",json!({"workspaceId":w,"stage":stage,"title":"../ทดสอบ <script>","goal":"API_KEY=examplelong"})).unwrap();
        for (kind, body) in [
            ("note", "Not included"),
            ("decision", "Use <a>"),
            ("result", "Done abc1234"),
        ] {
            s.apply(
                "message.post",
                json!({"taskId":task["id"],"kind":kind,"body":body}),
            )
            .unwrap();
        }
    }
    let preview = || {
        command(
            &s,
            "desktop.cardTransfer.preview",
            &json!({"workspaceId":w}),
        )
        .unwrap()
    };
    let write = |token: &Value| {
        command(
            &s,
            "desktop.cardTransfer.write",
            &json!({"workspaceId":w,"tokens":[token]}),
        )
    };
    let files = preview();
    assert_eq!(files.as_array().unwrap().len(), 2);
    assert_ne!(files[0]["name"], files[1]["name"]);
    assert_eq!(files[0]["secret"], true);
    assert!(!dir.path().join("docs").exists());
    assert!(write(&json!("../../oops")).is_err());
    write(&files[0]["token"]).unwrap();
    let file = dir
        .path()
        .join("docs/decisions")
        .join(field(&files[0], "name"));
    let md = fs::read_to_string(&file).unwrap();
    for expected in [
        "## Goal",
        "## Decisions",
        "Use \\<a\\>",
        "## Results",
        "## Commits",
        "abc1234",
    ] {
        assert!(md.contains(expected), "{md}")
    }
    assert!(!md.contains("Not included"));
    assert_eq!(preview()[0]["status"], "same");
    fs::write(&file, "changed").unwrap();
    assert_eq!(preview()[0]["status"], "different");
    assert!(write(&files[0]["token"]).is_err());
    assert_eq!(fs::read_to_string(file).unwrap(), "changed");
    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let outside = tempfile::tempdir().unwrap();
        let docs = dir.path().join("docs");
        fs::rename(&docs, dir.path().join("backup")).unwrap();
        symlink(outside.path(), docs).unwrap();
        assert!(write(&files[1]["token"]).is_err());
        assert_eq!(fs::read_dir(outside.path()).unwrap().count(), 0);
    }
}

#[test]
fn drop_only_reads_once_and_stale_selection_cannot_write() {
    let (dir, s) = fresh();
    let ws = workspace(&s, dir.path(), "Board");
    let csv = dir.path().join("list.csv");
    fs::write(&csv, "title\nReview").unwrap();
    crate::store::card_transfer::remember_drop(&[csv]);
    let drop = || command(&s, "desktop.cardTransfer.drop", &json!({}));
    assert_eq!(drop().unwrap(), json!({"csv":true,"text":"title\nReview"}));
    assert!(drop().is_err());
    let card = s
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Test","stage":"done"}),
        )
        .unwrap();
    let preview = || {
        command(
            &s,
            "desktop.cardTransfer.preview",
            &json!({"workspaceId":ws["id"]}),
        )
        .unwrap()
    };
    let files = preview();
    assert_eq!(files[0]["secret"], false);
    s.apply(
        "message.post",
        json!({"taskId":card["id"],"kind":"result","body":"client_secret=example"}),
    )
    .unwrap();
    assert_eq!(preview()[0]["secret"], true);
    assert!(command(
        &s,
        "desktop.cardTransfer.write",
        &json!({"workspaceId":ws["id"],"tokens":[files[0]["token"]]})
    )
    .is_err());
    assert!(!dir.path().join("docs").exists());
}
