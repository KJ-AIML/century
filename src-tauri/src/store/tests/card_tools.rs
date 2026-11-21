use super::*;
use base64::{engine::general_purpose::STANDARD, Engine};
use std::fs;

fn create_card(store: &Store, project: &Value, title: &str) -> String {
    store
        .apply(
            "task.create",
            json!({"workspaceId":project["id"],"title":title}),
        )
        .unwrap()["id"]
        .as_str()
        .unwrap()
        .to_owned()
}

#[test]
fn card_tools_steps_scope_hierarchy_and_persistence() {
    let (dir, store) = fresh();
    let project = store
        .apply(
            "project.create",
            json!({"name":"A project with no checkout"}),
        )
        .unwrap();
    let task = create_card(&store, &project, "Build the page");
    let other = create_card(&store, &project, "Different task");
    let parent = store
        .apply(
            "step.add",
            json!({"taskId":task,"title":"Verify the result"}),
        )
        .unwrap();
    assert_eq!(parent["parentId"], Value::Null);
    let child = store
        .apply(
            "step.add",
            json!({"taskId":task,"parentId":parent["id"],"title":"Try keyboard input"}),
        )
        .unwrap();
    assert!(store
        .apply(
            "step.add",
            json!({"taskId":other,"parentId":parent["id"],"title":"Wrong card"})
        )
        .is_err());
    assert!(store
        .apply(
            "step.add",
            json!({"taskId":task,"parentId":child["id"],"title":"Too deep"})
        )
        .is_err());
    assert!(store
        .apply(
            "step.toggle",
            json!({"taskId":other,"id":child["id"],"done":true})
        )
        .is_err());
    assert!(store
        .apply(
            "step.toggle",
            json!({"taskId":task,"id":child["id"],"done":"false"})
        )
        .is_err());
    let args = json!({"taskId":task,"id":child["id"],"done":true});
    assert_eq!(
        store.apply("step.toggle", args.clone()).unwrap()["done"],
        true
    );
    assert_eq!(store.apply("step.toggle", args).unwrap()["done"], true);
    let rows = store.apply("task.steps", json!({"taskId":task})).unwrap();
    assert_eq!(rows[0]["done"], true);
    assert_eq!(rows[1]["parentId"], parent["id"]);
    store
        .apply(
            "step.add",
            json!({"taskId":task,"parentId":parent["id"],"title":"Check focus"}),
        )
        .unwrap();
    let rows = store.apply("task.steps", json!({"taskId":task})).unwrap();
    assert_eq!(rows[0]["done"], false);
    assert_eq!(rows[1]["done"], true);
    assert_eq!(rows[2]["done"], false);
    drop(store);
    let store = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    assert_eq!(
        store.apply("task.steps", json!({"taskId":task})).unwrap(),
        rows
    );
    assert!(store
        .apply("step.add", json!({"taskId":task,"title":"  "}))
        .is_err());
    assert_eq!(
        store.apply("task.steps", json!({"taskId":other})).unwrap(),
        json!([])
    );
}

#[test]
fn card_tools_scopes_mentions_attachments_ignores_and_previews() {
    let (dir, store) = fresh();
    let root = dir.path().join("workspace");
    let docs = root.join("docs");
    fs::create_dir_all(&docs).unwrap();
    fs::write(root.join(".gitignore"), "*.personal.txt\n/reports/\n").unwrap();
    fs::write(
        docs.join(".gitignore"),
        "ignored*.txt\n!ignored-public.txt\n",
    )
    .unwrap();
    let project = workspace(&store, &root, "Project");
    let task = create_card(&store, &project, "Read docs");
    let other = create_card(&store, &project, "Another task");
    let note = "docs/แบบทดสอบ สอง.md";
    fs::write(root.join(note), "# ไฟล์บนการ์ด").unwrap();
    fs::write(docs.join("ignored-one.txt"), "ignored").unwrap();
    fs::write(docs.join("ignored-public.txt"), "public").unwrap();
    fs::write(root.join("local.personal.txt"), "ignored").unwrap();
    fs::write(root.join("secret.json"), "restricted").unwrap();
    store.apply("message.post",json!({"taskId":task,"author":"You","kind":"reference","body":format!("Read \x60{note}\x60 and [the next file](docs/missing.rs). Also docs/ignored-one.txt docs/ignored-public.txt secret.json local.personal.txt.")})).unwrap();
    let card = json!({"taskId":task});
    let rows = store.apply("task.files", card.clone()).unwrap();
    assert_eq!(rows.as_array().unwrap().len(), 3, "{rows}");
    assert!(rows
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["path"] == "docs/missing.rs" && r["exists"] == false));
    assert!(rows
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["path"] == note && r["kind"] == "markdown" && r["exists"] == true));
    assert_eq!(
        store
            .apply("file.preview", json!({"taskId":task,"path":note}))
            .unwrap()["text"],
        "# ไฟล์บนการ์ด"
    );
    assert!(store
        .apply("file.preview", json!({"taskId":other,"path":note}))
        .is_err());
    let html = "new page (v2).html";
    fs::write(root.join(html), "<h1>Hello</h1><script>example()</script>").unwrap();
    assert!(store
        .apply("file.preview", json!({"taskId":task,"path":html}))
        .is_err());
    let args = json!({"taskId":task,"path":html});
    let attached = store.apply("file.attach", args.clone()).unwrap();
    assert_eq!(attached["kind"], "html");
    assert_eq!(store.apply("file.attach", args.clone()).unwrap(), attached);
    let current = store.apply("file.preview", args.clone()).unwrap();
    assert!(current.get("dataUrl").is_none());
    assert_eq!(current["text"], "<h1>Hello</h1><script>example()</script>");
    for unsafe_path in [
        "../outside.md",
        r"C:\Windows\notepad.exe",
        r"\\remote\share\x",
        r"\Device\something",
        "a.txt:stream",
        "NUL.txt",
        "CoM¹.md",
        ".git/config",
        ".env",
        "id_ed25519",
        "config/credentials.json",
        "secret.json",
        "local.personal.txt",
        "docs/ignored-one.txt",
        "nonexistent.md",
    ] {
        assert!(
            store
                .apply("file.attach", json!({"taskId":task,"path":unsafe_path}))
                .is_err(),
            "{unsafe_path}"
        );
    }
    // An explicit attachment remains persisted, but ignore rule changes are
    // respected at the next preview even if the entry was already shown.
    fs::write(root.join(".ignore"), "new page (v2).html\n").unwrap();
    assert!(store.apply("file.preview", args.clone()).is_err());
    assert!(store
        .apply("task.files", card.clone())
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["path"] != html));
    fs::write(root.join(".ignore"), "").unwrap();
    store
        .apply(
            "message.post",
            json!({"taskId":task,"author":"You","kind":"note","body":"Also consider notes.md."}),
        )
        .unwrap();
    drop(store);
    let store = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    assert_eq!(
        store.apply("file.preview", args).unwrap()["text"],
        current["text"]
    );
    assert!(store
        .apply("task.files", card)
        .unwrap()
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["path"] == "notes.md"));
}

#[test]
fn card_tools_extracts_attribute_values_and_refreshes_legacy_indexes() {
    let (dir, store) = fresh();
    let checkout = dir.path().join("site");
    fs::create_dir_all(checkout.join("assets")).unwrap();
    for path in [
        "board.html",
        "assets/codex.webp",
        "icons small.svg",
        "report=v2.md",
    ] {
        fs::write(checkout.join(path), "fixture").unwrap();
    }
    let ws = workspace(&store, &checkout, "Archived website");
    let task = create_card(&store, &ws, "Review the page");
    let payload = json!({"taskId":task});
    store
        .apply("file.attach", json!({"taskId":task,"path":"report=v2.md"}))
        .unwrap();
    store.apply("message.post",json!({"taskId":task,"author":"You","kind":"reference",
        "body": "data-board-href=board.html and data-codex-avatar=assets/codex.webp. Also \x60<img src='icons small.svg' alt='preview' data-download=report=v2.md>\x60."})).unwrap();
    let paths = |store: &Store| -> Vec<String> {
        let rows = store.apply("task.files", payload.clone()).unwrap();
        rows.as_array()
            .unwrap()
            .iter()
            .map(|row| {
                assert_eq!(row["exists"], true, "{row}");
                row["path"].as_str().unwrap().to_owned()
            })
            .collect()
    };
    let expected = [
        "assets/codex.webp",
        "board.html",
        "icons small.svg",
        "report=v2.md",
    ];
    assert_eq!(paths(&store), expected);
    {
        let db = store.db.lock().unwrap();
        db.execute("DELETE FROM card_file_index_versions", [])
            .unwrap();
        db.execute("DELETE FROM card_file_mentions WHERE task_id=?1", [&task])
            .unwrap();
        db.execute("INSERT INTO card_file_mentions(task_id,path) VALUES(?1,'data-board-href=board.html'),(?1,'data-codex-avatar=assets/codex.webp')", [&task]).unwrap();
    }
    drop(store);
    let reopened = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    assert_eq!(paths(&reopened), expected);
    let literal = json!({"taskId":task,"path":"report=v2.md"});
    assert_eq!(
        reopened.apply("file.preview", literal).unwrap()["text"],
        "fixture"
    );
}

#[test]
fn card_tools_respects_verified_linked_worktree_excludes() {
    let (dir, store) = fresh();
    let checkout = dir.path().join("linked");
    let shared = dir.path().join("main/.git");
    let admin = shared.join("worktrees/linked");
    fs::create_dir_all(&admin).unwrap();
    fs::create_dir_all(shared.join("info")).unwrap();
    fs::create_dir(&checkout).unwrap();
    fs::write(
        checkout.join(".git"),
        "gitdir: ../main/.git/worktrees/linked\n",
    )
    .unwrap();
    fs::write(admin.join("gitdir"), "../../../../linked/.git\n").unwrap();
    fs::write(admin.join("commondir"), "../..\n").unwrap();
    fs::write(shared.join("info/exclude"), "local-only.txt\n").unwrap();
    fs::write(checkout.join("local-only.txt"), "not shared").unwrap();
    fs::write(checkout.join("shared.md"), "shared").unwrap();
    let ws = workspace(&store, &checkout, "Linked checkout");
    let task = create_card(&store, &ws, "Check the checkout");
    let attach = |path: &str| store.apply("file.attach", json!({"taskId":task,"path":path}));
    assert_eq!(attach("shared.md").unwrap()["exists"], true);
    assert!(attach("local-only.txt").is_err());
    let absolute = |p: &Path| p.to_string_lossy().replace('\\', "/");
    fs::write(
        checkout.join(".git"),
        format!("gitdir: {}\n", absolute(&admin)),
    )
    .unwrap();
    fs::write(admin.join("gitdir"), absolute(&checkout.join(".git"))).unwrap();
    assert_eq!(attach("shared.md").unwrap()["exists"], true);
    assert!(attach("local-only.txt").is_err());
    fs::write(admin.join("gitdir"), "../../../../another/.git\n").unwrap();
    assert!(store
        .apply("file.preview", json!({"taskId":task,"path":"shared.md"}))
        .is_err());
}

#[test]
fn card_tools_text_and_images_are_bounded_and_inert() {
    let (dir, store) = fresh();
    let root = dir.path().join("workspace");
    fs::create_dir(&root).unwrap();
    let project = workspace(&store, &root, "Real project");
    let task = create_card(&store, &project, "Test previews");
    let attach = |path: &str| store.apply("file.attach", json!({"taskId":task,"path":path}));
    let preview = |path: &str| store.apply("file.preview", json!({"taskId":task,"path":path}));
    fs::write(root.join("long.txt"), "界".repeat(50_000)).unwrap();
    attach("long.txt").unwrap();
    let text = preview("long.txt").unwrap();
    assert_eq!(text["truncated"], true);
    assert_eq!(text["size"], 150_000);
    assert_eq!(text["text"].as_str().unwrap().len(), 131_070);
    let raw=STANDARD.decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABAQMAAAAl21bKAAAAA1BMVEUAAACnej3aAAAACklEQVQI12NgAAAAAgAB4iG8MwAAAABJRU5ErkJggg==").unwrap();
    fs::write(root.join("asset.png"), &raw).unwrap();
    attach("asset.png").unwrap();
    let img = preview("asset.png").unwrap();
    assert_eq!(
        img["dataUrl"],
        format!("data:image/png;base64,{}", STANDARD.encode(raw))
    );
    assert!(img.get("text").is_none());
    fs::write(root.join("asset.png"), b"<svg onload='example()'></svg>").unwrap();
    assert!(preview("asset.png").is_err());
    fs::write(
        root.join("details.json"),
        br#"{"refresh_token":"fixture-only-not-an-actual-credential"}"#,
    )
    .unwrap();
    attach("details.json").unwrap();
    assert!(preview("details.json").is_err());
    fs::write(dir.path().join("outside.md"), "outside").unwrap();
    fs::hard_link(dir.path().join("outside.md"), root.join("shortcut.md")).unwrap();
    assert!(attach("shortcut.md").is_err());
    let empty = store
        .apply("project.create", json!({"name":"Idea only"}))
        .unwrap();
    let empty_card = create_card(&store, &empty, "Explore");
    store
        .apply(
            "message.post",
            json!({"taskId":empty_card,"author":"You","kind":"note","body":"Try docs/readme.md"}),
        )
        .unwrap();
    assert_eq!(
        store
            .apply("task.files", json!({"taskId":empty_card}))
            .unwrap(),
        json!([{"path":"docs/readme.md","kind":"markdown","exists":false}])
    );
    assert!(store
        .apply(
            "file.preview",
            json!({"taskId":empty_card,"path":"docs/readme.md"})
        )
        .is_err());
}

#[test]
fn card_tools_inherits_checkout_exclusions_when_project_is_a_subfolder() {
    let (dir, store) = fresh();
    let repo = dir.path().join("repo");
    fs::create_dir_all(repo.join(".git/info")).unwrap();
    let app = repo.join("nested/app");
    fs::create_dir_all(&app).unwrap();
    fs::write(repo.join(".gitignore"), "/nested/app/local.md\n").unwrap();
    fs::write(repo.join(".git/info/exclude"), "machine.txt\n").unwrap();
    for name in ["local.md", "machine.txt", "guide.md"] {
        fs::write(app.join(name), "file").unwrap();
    }
    let project = workspace(&store, &app, "Only this subfolder");
    let task = create_card(&store, &project, "Check references");
    let args = |path: &str| json!({"taskId":task,"path":path});
    assert!(store.apply("file.attach", args("local.md")).is_err());
    assert!(store.apply("file.attach", args("machine.txt")).is_err());
    assert_eq!(
        store.apply("file.attach", args("guide.md")).unwrap()["exists"],
        true
    );
}

#[test]
fn card_tools_peer_commands_require_current_task_membership_and_run() {
    let (_dir, store) = fresh();
    let session = store
        .apply("session.get", json!({"sessionId":"sample-tests"}))
        .unwrap();
    let actor = json!({"taskId":"sample-retry","sessionId":session["id"],"runId":session["runId"]});
    let mut add = actor.clone();
    add["title"] = json!("Peer-owned step");
    let step = store.apply("peer.step-add", add.clone()).unwrap();
    assert_eq!(
        store.apply("peer.steps", actor.clone()).unwrap(),
        json!([step])
    );
    let mut stale = add.clone();
    stale["runId"] = json!("previous-run");
    assert!(store.apply("peer.step-add", stale.clone()).is_err());
    assert!(store.apply("peer.files", stale).is_err());
    let unrelated = store
        .apply(
            "task.create",
            json!({"workspaceId":"sample","title":"Another card"}),
        )
        .unwrap();
    let mut wrong = add.clone();
    wrong["taskId"] = unrelated["id"].clone();
    assert!(store.apply("peer.step-add", wrong.clone()).is_err());
    assert!(store.apply("peer.steps", wrong.clone()).is_err());
    assert!(store.apply("peer.files", wrong).is_err());
    let mut done = actor.clone();
    done["id"] = step["id"].clone();
    done["done"] = json!(true);
    assert_eq!(
        store.apply("peer.step-done", done.clone()).unwrap()["done"],
        true
    );
    assert!(store.apply("peer.files", actor.clone()).unwrap().is_array());
    store
        .apply(
            "task.participate",
            json!({"taskId":"sample-retry","sessionId":"sample-tests","joined":false}),
        )
        .unwrap();
    assert!(store.apply("peer.step-done", done).is_err());
    assert!(store.apply("peer.files", actor).is_err());
}

#[test]
fn card_tools_discovers_only_project_skill_manifests_one_level_down() {
    let (dir, store) = fresh();
    let root = dir.path().join("checkout");
    for rel in [
        "skills/core",
        "skills/incomplete",
        "skills/too/deep",
        ".claude/skills/ignored",
        ".agents/skills/ไทย",
        ".codex/skills/check",
    ] {
        fs::create_dir_all(root.join(rel)).unwrap();
        if rel != "skills/incomplete" {
            fs::write(root.join(rel).join("SKILL.md"), "# Example skill").unwrap();
        }
    }
    fs::write(root.join(".gitignore"), ".claude/skills/ignored/\n").unwrap();
    fs::write(root.join(".codex/skills/check/settings.json"), "{}").unwrap();
    let project = workspace(&store, &root, "Project skills");
    let task = create_card(&store, &project, "Find project skills");
    let rows = store.apply("task.skills", json!({"taskId":task})).unwrap();
    let names: Vec<_> = rows
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["path"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "skills/core/SKILL.md",
            ".agents/skills/ไทย/SKILL.md",
            ".codex/skills/check/SKILL.md"
        ]
    );
    assert!(rows
        .as_array()
        .unwrap()
        .iter()
        .all(|r| r["kind"] == "markdown" && r["exists"] == true));
    assert!(store
        .apply(
            "file.attach",
            json!({"taskId":task,"path":".codex/skills/check/settings.json"})
        )
        .is_err());
    let file = json!({"taskId":task,"path":".codex/skills/check/SKILL.md"});
    store.apply("file.attach", file.clone()).unwrap();
    assert_eq!(
        store.apply("file.preview", file).unwrap()["text"],
        "# Example skill"
    );
}

#[cfg(windows)]
#[test]
#[ignore = "requires permission to create a native Windows directory junction"]
fn card_tools_junction_cannot_attach_preview_or_hide_other_entries() {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    let (dir, store) = fresh();
    let root = dir.path().join("checkout");
    let other = dir.path().join("elsewhere");
    fs::create_dir(&root).unwrap();
    fs::create_dir(&other).unwrap();
    fs::write(other.join("outside.txt"), "outside").unwrap();
    fs::write(root.join("legit.md"), "inside").unwrap();
    let ps = Path::new(&std::env::var_os("SystemRoot").unwrap())
        .join("System32/WindowsPowerShell/v1.0/powershell.exe");
    let create=Command::new(ps).args(["-NoProfile","-NonInteractive","-Command",
        "New-Item -ItemType Junction -Path $env:CENTURY_TEST_JUNCTION -Value $env:CENTURY_TEST_TARGET -ErrorAction Stop | Out-Null"])
        .env("CENTURY_TEST_JUNCTION",root.join("junction")).env("CENTURY_TEST_TARGET",&other).creation_flags(0x08000000).output().unwrap();
    assert!(
        create.status.success(),
        "{}",
        String::from_utf8_lossy(&create.stderr)
    );
    let project = workspace(&store, &root, "Junction checkout");
    let task = create_card(&store, &project, "Keep preview inside this folder");
    let bad = json!({"taskId":task,"path":"junction/outside.txt"});
    store.apply("message.post",json!({"taskId":task,"author":"You","kind":"reference","body":"Read junction/outside.txt and legit.md."})).unwrap();
    assert!(store.apply("file.attach", bad.clone()).is_err());
    assert!(store.apply("file.preview", bad.clone()).is_err());
    assert!(store.apply("file.reveal", bad).is_err());
    assert_eq!(
        store.apply("task.files", json!({"taskId":task})).unwrap(),
        json!([{"path":"legit.md","kind":"markdown","exists":true}])
    );
}
