use super::*;

fn count(store: &Store, sql: &str, id: &str) -> i64 {
    store.db.lock().unwrap().query_row(sql, [id], |r| r.get(0)).unwrap()
}

fn workspace_ids(store: &Store) -> Vec<String> {
    store.apply("snapshot", json!({})).unwrap()["workspaces"]
        .as_array()
        .unwrap()
        .iter()
        .map(|w| field(w, "id").to_owned())
        .collect()
}

fn linked(store: &Store, ws: &Value, name: &str) -> Value {
    store
        .apply(
            "session.create",
            json!({"workspaceId": ws["id"], "name": name, "provider": "Claude", "mode": "linked", "locator": "test"}),
        )
        .unwrap()
}

#[test]
fn snapshot_marks_a_project_whose_folder_is_gone() {
    let (dir, store) = fresh();
    let folder = dir.path().join("film-archive");
    std::fs::create_dir(&folder).unwrap();
    let ws = workspace(&store, &folder, "film-archive");
    let missing = |store: &Store| {
        store.apply("snapshot", json!({})).unwrap()["workspaces"]
            .as_array()
            .unwrap()
            .iter()
            .find(|w| w["id"] == ws["id"])
            .unwrap()["missing"]
            .clone()
    };
    assert_eq!(missing(&store), false);
    std::fs::remove_dir(&folder).unwrap();
    assert_eq!(missing(&store), true);
    // Locate…: a project whose folder is gone can be pointed at its new place.
    let moved = dir.path().join("film-archive-moved");
    std::fs::create_dir(&moved).unwrap();
    let located = store.apply("project.attach", json!({"workspaceId": ws["id"], "path": moved})).unwrap();
    assert_eq!(located["id"], ws["id"]);
    assert_eq!(missing(&store), false);
    // A project whose folder is still there keeps refusing a second folder.
    let other = dir.path().join("other");
    std::fs::create_dir(&other).unwrap();
    assert_eq!(
        store.apply("project.attach", json!({"workspaceId": ws["id"], "path": other})).unwrap_err(),
        "This project already has an attached folder."
    );
    // The sample project has no folder on disk and is never "missing".
    let snap = store.apply("snapshot", json!({})).unwrap();
    for w in snap["workspaces"].as_array().unwrap().iter().filter(|w| w["sample"] == true) {
        assert_eq!(w["missing"], false);
    }
}

#[test]
fn rename_trims_checks_the_name_and_keeps_the_folder() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Old name");
    let id = field(&ws, "id").to_owned();
    let renamed = store.apply("project.rename", json!({"workspaceId": id, "name": "  Launch Crew  "})).unwrap();
    assert_eq!(renamed["name"], "Launch Crew");
    assert_eq!(renamed["path"], ws["path"]);
    assert_eq!(store.apply("workspace.get", json!({"workspaceId": id})).unwrap()["name"], "Launch Crew");

    let long = "x".repeat(121);
    assert_eq!(
        store.apply("project.rename", json!({"workspaceId": id, "name": long})).unwrap_err(),
        "Use at most 120 characters for a project name."
    );
    store.apply("project.rename", json!({"workspaceId": id, "name": "y".repeat(120)})).unwrap();
    assert_eq!(
        store.apply("project.rename", json!({"workspaceId": id, "name": "   "})).unwrap_err(),
        "Enter a name for this project."
    );
    assert_eq!(
        store.apply("project.rename", json!({"workspaceId": id, "name": "a\nb"})).unwrap_err(),
        "A project name must fit on one line."
    );
    assert_eq!(
        store.apply("project.rename", json!({"workspaceId": "sample", "name": "Mine"})).unwrap_err(),
        crate::store::project_admin::SAMPLE_RENAME
    );
    assert_eq!(
        store.apply("project.rename", json!({"workspaceId": "missing", "name": "Mine"})).unwrap_err(),
        "This project no longer exists."
    );
}

#[test]
fn remove_forgets_the_project_and_everything_in_it_but_never_its_files() {
    let (dir, store) = fresh();
    let folder = dir.path().join("crew");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(folder.join("README.md"), "keep me").unwrap();
    let other_folder = dir.path().join("other");
    std::fs::create_dir_all(&other_folder).unwrap();
    let ws = workspace(&store, &folder, "Crew");
    let other = workspace(&store, &other_folder, "Other");
    let id = field(&ws, "id").to_owned();
    let jackal = managed(&store, &ws, "Jackal");
    let molt = linked(&store, &ws, "Molt");
    let quiet = linked(&store, &ws, "Quiet");
    let gone = linked(&store, &ws, "Gone");
    let task = store
        .apply("task.create", json!({"workspaceId": id, "title": "Wombatcard", "participantIds": [jackal["id"], molt["id"]]}))
        .unwrap();
    let task_id = field(&task, "id").to_owned();
    let question = store
        .apply("message.post", json!({"taskId": task_id, "sessionId": jackal["id"], "kind": "question", "body": "wombat?"}))
        .unwrap();
    store.apply("message.post", json!({"taskId": task_id, "replyTo": question["id"], "body": "wombat answer"})).unwrap();
    store.apply("message.post", json!({"taskId": task_id, "recipientId": molt["id"], "body": "wombat direct"})).unwrap();
    store.apply("step.add", json!({"taskId": task_id, "title": "Step"})).unwrap();
    store
        .apply("input.create", json!({"taskId": task_id, "sessionId": jackal["id"], "target": "you", "label": "Pick one"}))
        .unwrap();
    store
        .apply("request.open", json!({"sessionId": jackal["id"], "runId": jackal["runId"], "providerKey": "k",
            "label": "Run", "detail": "d", "taskId": task_id}))
        .unwrap();
    store.apply("session.configure", json!({"sessionId": molt["id"], "model": "opus", "effort": ""})).unwrap();
    store.apply("session.worktree", json!({"sessionId": molt["id"], "path": "/tmp/wt", "branch": "b"})).unwrap();
    store.apply("session.delete", json!({"sessionId": gone["id"]})).unwrap();
    store.apply("unread.counts", json!({"taskIds": [task_id]})).unwrap();
    // A post of this project's agent on another project's card, and a reply to it from there.
    let elsewhere = store.apply("task.create", json!({"workspaceId": other["id"], "title": "Elsewhere"})).unwrap();
    let foreign = store
        .apply("message.post", json!({"taskId": elsewhere["id"], "author": "Jackal", "body": "visiting"}))
        .unwrap();
    {
        let db = store.db.lock().unwrap();
        db.execute("UPDATE messages SET session_id=?1 WHERE id=?2", params![field(&jackal, "id"), field(&foreign, "id")]).unwrap();
        db.execute("UPDATE messages SET reply_to=?1 WHERE id=?2", params![field(&question, "id"), field(&foreign, "id")]).unwrap();
        db.execute("UPDATE sessions SET task_id=?1 WHERE id=?2", params![task_id, field(&jackal, "id")]).unwrap();
        db.execute(
            "INSERT INTO handoffs(id,task_id,session_id,run_id,message_id,context,delivery,updated_at)
             VALUES('h',?1,?2,'r',?3,'ctx','sent',1)",
            params![task_id, field(&jackal, "id"), field(&question, "id")],
        )
        .unwrap();
        db.execute("INSERT INTO logs(session_id,role,body,created_at) VALUES(?1,'agent','hi',1)", [field(&jackal, "id")]).unwrap();
        db.execute("INSERT INTO ideas(id,title,created_at,assigned_task_id) VALUES('idea','Idea',1,?1)", [&task_id]).unwrap();
        db.execute(
            "INSERT INTO provider_turn_usage(session_id,run_id,turn_id,ordinal,model,at,input,cached,output,reasoning)
             VALUES(?1,'r','t',1,'m',1,1,0,1,0)",
            [field(&jackal, "id")],
        )
        .unwrap();
        db.execute(
            "INSERT INTO provider_task_plans(session_id,task_id,run_id,turn_id,ordinal,steps,at) VALUES(?1,?2,'r','t',1,'[]',1)",
            params![field(&jackal, "id"), task_id],
        )
        .unwrap();
        db.execute(
            "INSERT INTO team_proxies(id,host_task,device,platform,last_seen) VALUES(?1,'room','KJ-WIN','win32',1)",
            [field(&quiet, "id")],
        )
        .unwrap();
        db.execute(
            "INSERT INTO team_links(task_id,session_id,host_task,invite_path,start_seq,live_after)
             VALUES(?1,?2,'room','/tmp/invite.json',0,0)",
            params![task_id, field(&molt, "id")],
        )
        .unwrap();
        db.execute("UPDATE sessions SET status='working' WHERE id IN (?1,?2)", params![field(&jackal, "id"), field(&molt, "id")])
            .unwrap();
    }

    assert_eq!(
        store.apply("project.remove", json!({"workspaceId": id})).unwrap_err(),
        "Stop the running sessions first: Jackal, Molt."
    );
    store.db.lock().unwrap().execute("UPDATE sessions SET status='stopped' WHERE workspace_id=?1", [&id]).unwrap();
    store
        .team("space-bind-save", &json!({"spaceId": "sp1", "slug": "crew", "name": "Launch Crew", "workspaceId": id, "localWsPath": folder}))
        .unwrap();
    assert_eq!(
        store.apply("project.remove", json!({"workspaceId": id})).unwrap_err(),
        "This project is the folder of the Space \"Launch Crew\" on this device. Leave the Space first (Space settings > Leave Space)."
    );
    // A refused remove changed nothing (the approval's request card is a post too).
    assert_eq!(count(&store, "SELECT count(*) FROM messages WHERE task_id=?1", &task_id), 5);
    store.team("space-forget", &json!({"spaceId": "sp1"})).unwrap();

    let removed = store.apply("project.remove", json!({"workspaceId": id})).unwrap();
    assert_eq!(removed["removed"], true);
    assert_eq!(removed["workspaceId"], id.as_str());
    assert_eq!(removed["path"], ws["path"]);
    let mut closed: Vec<&str> = removed["sessionIds"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
    closed.sort();
    let mut expected = vec![field(&jackal, "id"), field(&molt, "id"), field(&quiet, "id")];
    expected.sort();
    assert_eq!(closed, expected);

    assert!(!workspace_ids(&store).contains(&id));
    assert!(workspace_ids(&store).contains(&field(&other, "id").to_owned()));
    for sql in [
        "SELECT count(*) FROM workspaces WHERE id=?1",
        "SELECT count(*) FROM tasks WHERE workspace_id=?1",
        "SELECT count(*) FROM sessions WHERE workspace_id=?1",
        "SELECT count(*) FROM project_stages WHERE workspace_id=?1",
        "SELECT count(*) FROM project_inputs WHERE workspace_id=?1",
    ] {
        assert_eq!(count(&store, sql, &id), 0, "{sql}");
    }
    for sql in [
        "SELECT count(*) FROM messages WHERE task_id=?1",
        "SELECT count(*) FROM card_steps WHERE task_id=?1",
        "SELECT count(*) FROM requests WHERE task_id=?1",
        "SELECT count(*) FROM handoffs WHERE task_id=?1",
        "SELECT count(*) FROM ideas WHERE assigned_task_id=?1",
        "SELECT count(*) FROM read_marks WHERE task_id=?1",
        "SELECT count(*) FROM team_links WHERE task_id=?1",
        "SELECT count(*) FROM search_docs WHERE ref=?1",
    ] {
        assert_eq!(count(&store, sql, &task_id), 0, "{sql}");
    }
    for table in ["logs", "provider_turn_usage", "deleted_sessions", "session_settings", "session_worktrees"] {
        let sql = format!("SELECT count(*) FROM {table} WHERE session_id IN (?1)");
        for s in [&jackal, &molt, &gone] {
            assert_eq!(count(&store, &sql, field(s, "id")), 0, "{table}");
        }
    }
    assert_eq!(count(&store, "SELECT count(*) FROM team_proxies WHERE id=?1", field(&quiet, "id")), 0);
    assert!(store.db.lock().unwrap().prepare("PRAGMA foreign_key_check").unwrap().query([]).unwrap().next().unwrap().is_none());
    // The other project keeps its card and the visiting post, unattributed.
    let kept = store.apply("task.thread", json!({"taskId": elsewhere["id"]})).unwrap();
    assert_eq!(kept[0]["body"], "visiting");
    assert!(kept[0]["sessionId"].is_null());
    // Files on disk are untouched.
    assert_eq!(std::fs::read_to_string(folder.join("README.md")).unwrap(), "keep me");
    assert_eq!(
        store.apply("project.remove", json!({"workspaceId": id})).unwrap_err(),
        "This project no longer exists."
    );
    // The folder can be opened as a project again.
    workspace(&store, &folder, "Crew again");
}

#[test]
fn remove_refuses_the_sample_project_and_handles_folderless_projects() {
    let (_dir, store) = fresh();
    assert_eq!(
        store.apply("project.remove", json!({"workspaceId": "sample"})).unwrap_err(),
        crate::store::project_admin::SAMPLE_REMOVE
    );
    let draft = store.apply("project.create", json!({"name": "Draft"})).unwrap();
    store.apply("task.create", json!({"workspaceId": draft["id"], "title": "Plan"})).unwrap();
    let removed = store.apply("project.remove", json!({"workspaceId": draft["id"]})).unwrap();
    assert_eq!(removed["path"], "");
    assert!(!workspace_ids(&store).contains(&field(&draft, "id").to_owned()));
}

#[test]
fn reveal_refuses_a_project_without_a_folder_on_disk() {
    let (dir, store) = fresh();
    let draft = store.apply("project.create", json!({"name": "Draft"})).unwrap();
    assert_eq!(
        store.apply("project.reveal", json!({"workspaceId": draft["id"]})).unwrap_err(),
        "This project has no folder yet. Attach a folder first."
    );
    let folder = dir.path().join("moved");
    std::fs::create_dir_all(&folder).unwrap();
    let ws = workspace(&store, &folder, "Moved");
    std::fs::remove_dir(&folder).unwrap();
    let err = store.apply("project.reveal", json!({"workspaceId": ws["id"]})).unwrap_err();
    assert!(err.starts_with("The project folder is missing: "), "{err}");
    assert_eq!(
        store.apply("project.reveal", json!({"workspaceId": "missing"})).unwrap_err(),
        "This project no longer exists."
    );
}
