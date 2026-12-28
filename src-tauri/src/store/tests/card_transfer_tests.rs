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
            ("result", "Done commit abc1234"),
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

#[test]
fn linked_project_transfers_local_cards_but_never_its_channels() {
    let (dir, s) = fresh();
    let ws = workspace(&s, dir.path(), "Linked");
    let w = field(&ws, "id");
    s.db.lock()
        .unwrap()
        .execute(
            "INSERT INTO local_spaces(space_id,slug,name,workspace_id,local_ws_path,onboarded_at)
         VALUES('sp','local','Local',?1,?2,1)",
            params![w, field(&ws, "path")],
        )
        .unwrap();
    let batch = command(
        &s,
        "desktop.cardTransfer.add",
        &json!({"workspaceId":w,"cards":[{"title":"Channel"},{"title":"Unused"}]}),
    )
    .unwrap();
    let channel: String =
        s.db.lock()
            .unwrap()
            .query_row(
                "SELECT id FROM tasks WHERE workspace_id=?1 AND title='Channel'",
                [w],
                |r| r.get(0),
            )
            .unwrap();
    s.db.lock()
        .unwrap()
        .execute(
            "INSERT INTO local_space_channels(space_id,channel_id,local_task_id,room_id,kind)
        VALUES('sp','c',?1,'room','chat')",
            [&channel],
        )
        .unwrap();
    let undone = command(
        &s,
        "desktop.cardTransfer.undo",
        &json!({"workspaceId":w,"batch":batch["batch"]}),
    )
    .unwrap();
    assert_eq!(undone["removed"], 1);
    s.apply("task.move", json!({"taskId":channel,"stage":"done"}))
        .unwrap();
    s.apply(
        "task.create",
        json!({"workspaceId":w,"title":"Local","stage":"done"}),
    )
    .unwrap();
    let preview = command(
        &s,
        "desktop.cardTransfer.preview",
        &json!({"workspaceId":w}),
    )
    .unwrap();
    assert_eq!(preview.as_array().unwrap().len(), 1);
    assert!(field(&preview[0], "name").ends_with("-local.md"));
    let saved = command(
        &s,
        "desktop.cardTransfer.write",
        &json!({"workspaceId":w,"tokens":[preview[0]["token"]]}),
    )
    .unwrap();
    assert_eq!(saved["written"], 1);
}

#[test]
fn preview_respects_edits_deletion_and_metadata() {
    let (dir, s) = fresh();
    let ws = workspace(&s, dir.path(), "Board");
    let t = s
        .apply(
            "task.create",
            json!({"workspaceId":ws["id"],"title":"Review","stage":"done"}),
        )
        .unwrap();
    let post = |body: &str| {
        s.apply(
            "message.post",
            json!({"taskId":t["id"],"kind":"result","body":body}),
        )
        .unwrap()
    };
    let edited = post("old text");
    let deleted = post("deleted text");
    s.db.lock()
        .unwrap()
        .execute(
            "INSERT INTO local_message_meta(message_id,space_id,channel_id,body,deleted_at)
      VALUES (?1,'s','c','latest text',NULL),(?2,'s','c',NULL,42)",
            params![field(&edited, "id"), field(&deleted, "id")],
        )
        .unwrap();
    post("Public\ncentury-checkpoint: {\"commit\":\"aabbccdd\",\"private\":1}\ninternal");
    post("Other\n```century-answers\ninternal");
    post("century-input: internal");
    post("Hash 1234567812345678");
    let preview = command(
        &s,
        "desktop.cardTransfer.preview",
        &json!({"workspaceId":ws["id"]}),
    )
    .unwrap();
    let text = field(&preview[0], "body");
    assert!(text.contains("latest text") && text.contains("Public") && text.contains("Other"));
    for bad in [
        "old text",
        "deleted text",
        "century-",
        "private",
        "internal",
    ] {
        assert!(!text.contains(bad), "{text}")
    }
    assert_eq!(text.split_once("## Commits").unwrap().1.trim(), "aabbccdd");
}

#[test]
fn historical_work_and_refused_delete_survive_batch_undo() {
    let (dir, s) = fresh();
    let ws = workspace(&s, dir.path(), "Board");
    let w = field(&ws, "id");
    let agent = managed(&s, &ws, "Dev");
    let sid = field(&agent, "id");
    let cards: Vec<Value> = [
        "archive",
        "step",
        "file",
        "request",
        "session",
        "protected",
        "unused",
    ]
    .iter()
    .map(|name| json!({"title":name}))
    .collect();
    let batch = command(
        &s,
        "desktop.cardTransfer.add",
        &json!({"workspaceId":w,"cards":cards}),
    )
    .unwrap();
    {
        let db = s.db.lock().unwrap();
        let id = |name: &str| {
            db.query_row(
                "SELECT id FROM tasks WHERE workspace_id=?1 AND title=?2",
                [w, name],
                |r| r.get::<_, String>(0),
            )
            .unwrap()
        };
        db.execute(
            "UPDATE tasks SET archived_at=1 WHERE id=?1",
            [id("archive")],
        )
        .unwrap();
        db.execute(
            "UPDATE tasks SET archived_at=NULL WHERE id=?1",
            [id("archive")],
        )
        .unwrap();
        db.execute(
            "INSERT INTO card_steps(id,task_id,title) VALUES('step',?1,'one')",
            [id("step")],
        )
        .unwrap();
        db.execute("DELETE FROM card_steps WHERE id='step'", [])
            .unwrap();
        db.execute(
            "INSERT INTO card_attachments VALUES(?1,'doc')",
            [id("file")],
        )
        .unwrap();
        db.execute(
            "DELETE FROM card_attachments WHERE task_id=?1",
            [id("file")],
        )
        .unwrap();
        db.execute("INSERT INTO requests(id,session_id,run_id,provider_key,label,detail,status,created_at,task_id)
           VALUES('req',?1,'run','test','test','test','pending',1,?2)",params![sid,id("request")]).unwrap();
        db.execute("DELETE FROM requests WHERE id='req'", [])
            .unwrap();
        db.execute(
            "UPDATE sessions SET task_id=?1 WHERE id=?2",
            params![id("session"), sid],
        )
        .unwrap();
        db.execute("UPDATE sessions SET task_id=NULL WHERE id=?1", [sid])
            .unwrap();
        db.execute_batch(
            "CREATE TRIGGER test_protected BEFORE DELETE ON tasks WHEN old.title='protected'
            BEGIN SELECT RAISE(ABORT,'Protected'); END;",
        )
        .unwrap();
    }
    let r = command(
        &s,
        "desktop.cardTransfer.undo",
        &json!({"workspaceId":w,"batch":batch["batch"]}),
    )
    .unwrap();
    assert_eq!(r["removed"], 1);
    assert_eq!(
        s.db.lock()
            .unwrap()
            .query_row(
                "SELECT count(*) FROM tasks WHERE workspace_id=?1 AND title<>'unused'",
                [w],
                |r| r.get::<_, i64>(0)
            )
            .unwrap(),
        6
    );
}

#[test]
fn refuse_non_directory_and_clean_up_failed_publish() {
    let d = tempfile::tempdir().unwrap();
    let root = d.path().canonicalize().unwrap();
    let docs = root.join("docs");
    fs::write(&docs, "keep").unwrap();
    use crate::store::card_tools::decisions;
    assert!(decisions::status(&root, "file.md", b"").is_err());
    fs::remove_file(&docs).unwrap();
    fs::create_dir(&docs).unwrap();
    let out = docs.join("decisions");
    fs::write(&out, "keep").unwrap();
    assert!(decisions::status(&root, "file.md", b"").is_err());
    fs::remove_file(&out).unwrap();
    decisions::write(&root, "file.md", b"first").unwrap();
    assert!(decisions::write(&root, "file.md", b"second").is_err());
    assert_eq!(fs::read(out.join("file.md")).unwrap(), b"first");
    assert_eq!(fs::read_dir(out).unwrap().count(), 1);
}
