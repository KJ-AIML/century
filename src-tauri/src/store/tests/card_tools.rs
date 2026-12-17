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

// ---------------------------------------------------------------- Batch 2 P3: work panel files

fn png_header(width: u32, height: u32) -> Vec<u8> {
    let mut bytes = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR".to_vec();
    bytes.extend(width.to_be_bytes());
    bytes.extend(height.to_be_bytes());
    bytes.extend([8, 2, 0, 0, 0, 0, 0, 0, 0]);
    bytes
}

#[test]
fn card_tools_panel_view_validates_paths_and_reports_states() {
    let (dir, store) = fresh();
    let root = dir.path().join("checkout");
    fs::create_dir_all(root.join("docs")).unwrap();
    fs::write(dir.path().join("outside.md"), "outside").unwrap();
    let project = workspace(&store, &root, "Panel files");
    let task = create_card(&store, &project, "Read in the panel");
    let other = create_card(&store, &project, "Another card");
    let view =
        |task: &str, path: &str| store.apply("file.view", json!({"taskId":task,"path":path}));
    fs::write(
        root.join("docs/plan.md"),
        "# Plan\n<script>alert(1)</script>",
    )
    .unwrap();
    fs::write(root.join("long.rs"), "// line\n".repeat(20_000)).unwrap();
    fs::write(root.join("broken.txt"), b"valid then \xff\xfe broken").unwrap();
    fs::write(root.join("huge.png"), png_header(6000, 5000)).unwrap();
    let mut big = png_header(100, 100);
    big.resize(4 * 1024 * 1024 + 1, 0);
    fs::write(root.join("big.png"), big).unwrap();
    fs::write(root.join("small.png"), png_header(1440, 900)).unwrap();
    fs::write(root.join("report.pdf"), b"%PDF-1.7\n").unwrap();
    fs::write(root.join("gone.md"), "soon gone").unwrap();
    store.apply("message.post", json!({"taskId":task,"author":"You","kind":"reference",
        "body":"See docs/plan.md long.rs broken.txt huge.png big.png small.png report.pdf gone.md"})).unwrap();

    // Markdown and code arrive as text (the panel renders them inertly); code is capped at 128 KiB.
    let plan = view(&task, "docs/plan.md").unwrap();
    assert_eq!(
        (plan["state"].as_str(), plan["kind"].as_str()),
        (Some("ok"), Some("markdown"))
    );
    assert_eq!(plan["text"], "# Plan\n<script>alert(1)</script>");
    let code = view(&task, "long.rs").unwrap();
    assert_eq!(code["truncated"], true);
    assert_eq!(code["text"].as_str().unwrap().len(), 128 * 1024);
    assert_eq!(view(&task, "small.png").unwrap()["width"], 1440);
    // Malformed UTF-8, oversize and huge images are errors, never partial bytes.
    for (path, words) in [
        ("broken.txt", "UTF-8"),
        ("huge.png", "24 megapixels"),
        ("big.png", "4 MiB"),
    ] {
        let out = view(&task, path).unwrap();
        assert_eq!(out["state"], "error", "{path}: {out}");
        assert!(out["reason"].as_str().unwrap().contains(words), "{out}");
        assert!(out.get("text").is_none() && out.get("dataUrl").is_none());
    }
    // PDF has no preview yet: metadata only.
    let pdf = view(&task, "report.pdf").unwrap();
    assert_eq!(
        (pdf["state"].as_str(), pdf["kind"].as_str()),
        (Some("ok"), Some("file"))
    );
    assert!(pdf.get("text").is_none() && pdf.get("dataUrl").is_none());
    // Moved or deleted: the unavailable state (frame 08a), not an error.
    fs::remove_file(root.join("gone.md")).unwrap();
    let gone = view(&task, "gone.md").unwrap();
    assert_eq!(gone["state"], "unavailable", "{gone}");
    // Only files linked on this card are readable by path.
    assert!(view(&other, "docs/plan.md").is_err());
    fs::write(root.join("unlinked.md"), "not on the card").unwrap();
    assert!(view(&task, "unlinked.md").is_err());
    for bad in [
        "../outside.md",
        "docs/../../outside.md",
        "/etc/passwd",
        r"C:\Windows\win.ini",
        "C:outside.md",
        r"\\server\share\x.md",
        "//server/share/x.md",
        r"\\?\C:\x.md",
        "docs/plan.md:secret",
        "docs/plan.md::$DATA",
        ".env",
        ".git/config",
        "id_rsa",
        "docs/plan.md.",
        "NUL",
    ] {
        assert!(view(&task, bad).is_err(), "{bad}");
        assert!(
            crate::store::card_tools::select_for_test(&store, &task, bad).is_err(),
            "{bad}"
        );
    }
    assert!(
        store.apply("file.view", json!({"taskId":task})).is_err(),
        "a path or selection is required"
    );
}

#[test]
fn card_tools_panel_selection_is_bound_and_never_attaches() {
    let (dir, store) = fresh();
    let root = dir.path().join("checkout");
    fs::create_dir_all(root.join("src")).unwrap();
    fs::write(root.join(".gitignore"), "private.md\n").unwrap();
    fs::write(root.join("src/lib.rs"), "fn main() {}\n").unwrap();
    fs::write(root.join("private.md"), "ignored").unwrap();
    fs::write(dir.path().join("outside.md"), "outside").unwrap();
    let project = workspace(&store, &root, "Browse");
    let task = create_card(&store, &project, "Browse files");
    let other = create_card(&store, &project, "Other card");
    let select = |path: &str| crate::store::card_tools::select_for_test(&store, &task, path);
    let open =
        |task: &str, id: &Value| store.apply("file.view", json!({"taskId":task,"selectionId":id}));

    let picked = select("src/lib.rs").unwrap();
    let id = picked["selectionId"].clone();
    assert_eq!(
        (picked["path"].as_str(), picked["kind"].as_str()),
        (Some("src/lib.rs"), Some("text"))
    );
    let out = open(&task, &id).unwrap();
    assert_eq!(
        (out["state"].as_str(), out["text"].as_str()),
        (Some("ok"), Some("fn main() {}\n"))
    );
    // Browsing never attaches or shares: the card's files and its thread are unchanged.
    assert_eq!(
        store.apply("task.files", json!({"taskId":task})).unwrap(),
        json!([])
    );
    assert_eq!(
        store
            .apply("task.thread", json!({"taskId":task}))
            .unwrap()
            .as_array()
            .map(Vec::len),
        Some(0)
    );
    assert!(store
        .apply("file.preview", json!({"taskId":task,"path":"src/lib.rs"}))
        .is_err());
    // Bound to the card.
    assert!(open(&other, &id).is_err());
    assert_eq!(open(&task, &json!("made-up")).unwrap()["state"], "expired");
    // Ignored or private entries and hard links cannot be selected.
    assert!(select("private.md").is_err());
    assert!(select("missing.md").is_err());
    fs::hard_link(dir.path().join("outside.md"), root.join("alias.md")).unwrap();
    assert!(select("alias.md").is_err());
    // Replaced since it was picked: a different file at the same path is not read.
    fs::remove_file(root.join("src/lib.rs")).unwrap();
    fs::write(root.join("src/lib.rs"), "replaced").unwrap();
    let swapped = open(&task, &id).unwrap();
    assert_eq!(swapped["state"], "unavailable", "{swapped}");
    assert!(swapped.get("text").is_none());
    // Moved: unavailable.
    let id = select("src/lib.rs").unwrap()["selectionId"].clone();
    fs::rename(root.join("src/lib.rs"), root.join("src/moved.rs")).unwrap();
    assert_eq!(open(&task, &id).unwrap()["state"], "unavailable");
    // Becomes ignored after it was picked: refused at the next read.
    fs::write(root.join("note.md"), "note").unwrap();
    let id = select("note.md").unwrap()["selectionId"].clone();
    fs::write(root.join(".gitignore"), "private.md\nnote.md\n").unwrap();
    assert_eq!(open(&task, &id).unwrap()["state"], "error");
    // Short-lived.
    fs::write(root.join("later.md"), "later").unwrap();
    let id = select("later.md").unwrap()["selectionId"].clone();
    assert_eq!(open(&task, &id).unwrap()["state"], "ok");
    crate::store::card_tools::expire_selection_for_test(id.as_str().unwrap());
    assert_eq!(open(&task, &id).unwrap()["state"], "expired");
}

#[cfg(windows)]
fn junction(link: &Path, target: &Path) -> bool {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("cmd")
        .arg("/C")
        .arg("mklink")
        .arg("/J")
        .arg(link)
        .arg(target)
        .creation_flags(0x08000000)
        .output();
    matches!(out, Ok(o) if o.status.success())
}

#[cfg(windows)]
#[test]
fn card_tools_panel_junction_and_symlink_escapes_are_refused() {
    let (dir, store) = fresh();
    let root = dir.path().join("checkout");
    let outside = dir.path().join("elsewhere");
    fs::create_dir_all(root.join("docs")).unwrap();
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("notes.md"), "outside secret").unwrap();
    fs::write(root.join("docs/notes.md"), "inside").unwrap();
    let project = workspace(&store, &root, "Junctions");
    let task = create_card(&store, &project, "Escape attempts");
    if !junction(&root.join("link"), &outside) {
        eprintln!("SKIP: could not create a directory junction here");
        return;
    }
    store
        .apply(
            "message.post",
            json!({"taskId":task,"author":"You","kind":"reference",
        "body":"Read link/notes.md and docs/notes.md"}),
        )
        .unwrap();
    assert!(store
        .apply("file.view", json!({"taskId":task,"path":"link/notes.md"}))
        .map(|v| v["state"] != "ok")
        .unwrap_or(true));
    assert!(crate::store::card_tools::select_for_test(&store, &task, "link/notes.md").is_err());
    // Replacement during open: the picked folder is swapped for a junction to the outside.
    let id = crate::store::card_tools::select_for_test(&store, &task, "docs/notes.md").unwrap()
        ["selectionId"]
        .clone();
    let before = store.apply("file.view", json!({"taskId":task,"selectionId":id})).unwrap();
    let original = fs::read(outside.join("notes.md")).unwrap();
    fs::rename(root.join("docs"), root.join("docs-old")).unwrap();
    assert!(junction(&root.join("docs"), &outside));
    let payload = json!({"selectionId":id,"baseHash":before["baseHash"],"text":"unexpected"});
    assert!(crate::store::card_tools::edit::save(&store,&task,"docs/notes.md",&payload).is_err());
    assert_eq!(fs::read(outside.join("notes.md")).unwrap(),original);
    assert_eq!(fs::read_dir(&outside).unwrap().count(),1);
    let out = store.apply("file.view", json!({"taskId":task,"selectionId":id}));
    assert!(
        out.as_ref()
            .map(|v| v["state"] != "ok" && v.get("text").is_none())
            .unwrap_or(true),
        "{out:?}"
    );
    let linked = store.apply("file.view", json!({"taskId":task,"path":"docs/notes.md"}));
    assert!(
        linked
            .as_ref()
            .map(|v| v["state"] != "ok" && v.get("text").is_none())
            .unwrap_or(true),
        "{linked:?}"
    );
    // A file symlink (needs Developer Mode or admin; skipped otherwise).
    if std::os::windows::fs::symlink_file(outside.join("notes.md"), root.join("sym.md")).is_ok() {
        assert!(crate::store::card_tools::select_for_test(&store, &task, "sym.md").is_err());
    } else {
        eprintln!("SKIP symlink part: creating symlinks needs Developer Mode here");
    }
}

#[cfg(unix)]
#[test]
fn card_tools_panel_symlink_escapes_are_refused() {
    let (dir, store) = fresh();
    let root = dir.path().join("checkout");
    let outside = dir.path().join("elsewhere");
    fs::create_dir_all(root.join("docs")).unwrap();
    fs::create_dir_all(&outside).unwrap();
    fs::write(outside.join("notes.md"), "outside secret").unwrap();
    fs::write(root.join("docs/notes.md"), "inside").unwrap();
    std::os::unix::fs::symlink(&outside, root.join("link")).unwrap();
    std::os::unix::fs::symlink(outside.join("notes.md"), root.join("sym.md")).unwrap();
    let project = workspace(&store, &root, "Symlinks");
    let task = create_card(&store, &project, "Escape attempts");
    assert!(crate::store::card_tools::select_for_test(&store, &task, "link/notes.md").is_err());
    assert!(crate::store::card_tools::select_for_test(&store, &task, "sym.md").is_err());
    let id = crate::store::card_tools::select_for_test(&store, &task, "docs/notes.md").unwrap()
        ["selectionId"]
        .clone();
    let before = store.apply("file.view", json!({"taskId":task,"selectionId":id})).unwrap();
    let original = fs::read(outside.join("notes.md")).unwrap();
    fs::rename(root.join("docs"), root.join("docs-old")).unwrap();
    std::os::unix::fs::symlink(&outside, root.join("docs")).unwrap();
    let payload = json!({"selectionId":id,"baseHash":before["baseHash"],"text":"unexpected"});
    assert!(crate::store::card_tools::edit::save(&store,&task,"docs/notes.md",&payload).is_err());
    assert_eq!(fs::read(outside.join("notes.md")).unwrap(),original);
    assert_eq!(fs::read_dir(&outside).unwrap().count(),1);
    let out = store.apply("file.view", json!({"taskId":task,"selectionId":id}));
    assert!(
        out.as_ref()
            .map(|v| v["state"] != "ok" && v.get("text").is_none())
            .unwrap_or(true),
        "{out:?}"
    );
}

#[test]
fn card_tools_editor_saves_only_authorized_files_and_refreshes_picker_identity() {
    use crate::store::card_tools::{edit::save, pick_editor_for_test};
    let (dir, store) = fresh();
    let root = dir.path().join("checkout");
    fs::create_dir_all(&root).unwrap();
    let project = workspace(&store, &root, "Editor");
    let task = create_card(&store, &project, "Local editing");
    let other = create_card(&store, &project, "Other card");
    for path in [".env.local", "picked.md"] {
        fs::write(root.join(path), "KEY=before").unwrap();
        let picked = pick_editor_for_test(&store, &task, &root.join(path)).unwrap();
        let id = &picked["selectionId"];
        let query = json!({"taskId":task,"selectionId":id});
        let original = store.apply("file.view", query.clone()).unwrap();
        if path == ".env.local" {
            assert!(!original.to_string().contains("before"));
            assert!(store.apply("file.view", json!({"taskId":task,"path":path,"showValues":true})).is_err());
        }
        let p = json!({"selectionId":id,"baseHash":original["baseHash"],"text":"KEY=after"});
        assert!(save(&store, &other, path, &p).is_err());
        assert!(save(&store, &task, "different.md", &p).is_err());
        let result = save(&store, &task, path, &p).unwrap();
        let now = store.apply("file.view", query).unwrap();
        assert_eq!(now["baseHash"], result["baseHash"]);
        assert_eq!(fs::read_to_string(root.join(path)).unwrap(), "KEY=after");
        assert!(save(&store,&task,path,&p).is_err());
    }
    fs::write(root.join("linked.md"), "start").unwrap();
    store.apply("message.post", json!({"taskId":task,"kind":"reference","body":"See linked.md"})).unwrap();
    let shown = store.apply("file.view", json!({"taskId":task,"path":"linked.md"})).unwrap();
    let p = json!({"baseHash":shown["baseHash"],"text":"saved"});
    assert!(save(&store, &other, "linked.md", &p).is_err());
    save(&store, &task, "linked.md", &p).unwrap();
    assert_eq!(fs::read_to_string(root.join("linked.md")).unwrap(), "saved");
}
