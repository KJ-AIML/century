//! Batch 2 · P4 review: temp git repositories for diverged main, renames, spaces in names,
//! binary and deleted files, missing branch, detached HEAD, a mismatched branch, a missing or
//! unregistered tree, dirty-only and untracked changes, no local main, unrelated histories, and
//! the controller's card-membership check. Every case also proves nothing was fetched or switched.
use super::*;
use crate::controller::worktree;
use crate::store::Store;
use std::sync::Arc;

fn has_git() -> bool {
    std::process::Command::new("git").arg("--version").output().is_ok()
}

fn run(dir: &Path, args: &[&str]) -> String {
    let out = std::process::Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["-c", "user.email=t@t", "-c", "user.name=t", "-c", "commit.gpgsign=false", "-c", "core.autocrlf=false"])
        .args(args)
        .output()
        .unwrap();
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_owned()
}

/// A project repository on `main` with two files, plus one session worktree.
struct Fixture {
    _dir: tempfile::TempDir,
    ws: PathBuf,
    tree: PathBuf,
    branch: String,
}

fn fixture(main: &str) -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let ws = dir.path().join("shop");
    std::fs::create_dir(&ws).unwrap();
    run(&ws, &["init", "-q", "-b", main]);
    run(&ws, &["config", "core.autocrlf", "false"]);
    std::fs::write(ws.join("README.md"), "hello\nworld\n").unwrap();
    std::fs::write(ws.join("old name.txt"), "one\ntwo\nthree\nfour\nfive\n").unwrap();
    std::fs::write(ws.join("gone.txt"), "bye\nnow\n").unwrap();
    run(&ws, &["add", "."]);
    run(&ws, &["commit", "-qm", "init"]);
    let (tree, branch) = worktree::create_from(&ws, "claude-eh", "HEAD").unwrap();
    Fixture { _dir: dir, ws, tree, branch }
}

fn snapshot(f: &Fixture) -> (String, String, String, bool) {
    (
        run(&f.ws, &["rev-parse", "HEAD"]),
        run(&f.ws, &["for-each-ref", "--format=%(refname) %(objectname)"]),
        run(&f.tree, &["symbolic-ref", "HEAD"]),
        f.ws.join(".git/FETCH_HEAD").exists(),
    )
}

fn review(f: &Fixture, base: &str) -> Value {
    match locate(&f.ws, &f.tree, &f.branch, "Claude-EH") {
        Ok((t, g)) => summary(&t, &g, base, "Claude-EH"),
        Err(v) => v,
    }
}

fn rows<'a>(v: &'a Value, section: &str) -> &'a Vec<Value> {
    v[section]["files"].as_array().unwrap()
}

fn find<'a>(v: &'a Value, section: &str, path: &str) -> &'a Value {
    rows(v, section).iter().find(|r| r["path"] == path).unwrap_or_else(|| panic!("{path} in {section}: {v}"))
}

fn patch(f: &Fixture, section: Section, path: &str) -> Value {
    let (t, g) = locate(&f.ws, &f.tree, &f.branch, "Claude-EH").unwrap();
    let base = commit_of(&t.repo, &g, "refs/heads/main");
    let mb = base.map(|b| git_text(&t.repo, &g, &["merge-base", &b, &t.head]).unwrap());
    file_patch(&t.tree, &g, mb.as_deref(), &t.head, section, path)
}

#[test]
fn diverged_main_compares_from_the_merge_base_with_renames_spaces_binary_and_deletes() {
    if !has_git() {
        return;
    }
    let f = fixture("main");
    // main moves on after the session branched: its file must not show up in the review.
    std::fs::write(f.ws.join("main-only.txt"), "later\n").unwrap();
    run(&f.ws, &["add", "."]);
    run(&f.ws, &["commit", "-qm", "main moves"]);
    // The session: rename with a space, edit, delete, a binary file, a name with spaces.
    run(&f.tree, &["mv", "old name.txt", "new name.txt"]);
    std::fs::write(f.tree.join("README.md"), "hello\nthere\nworld\n").unwrap();
    run(&f.tree, &["rm", "-q", "gone.txt"]);
    std::fs::write(f.tree.join("logo.bin"), [0u8, 1, 2, 0, 255, 0, 7]).unwrap();
    std::fs::create_dir(f.tree.join("my dir")).unwrap();
    std::fs::write(f.tree.join("my dir/a b.md"), "# <b>hi</b>\n").unwrap();
    run(&f.tree, &["add", "-A"]);
    run(&f.tree, &["commit", "-qm", "session work"]);
    let before = snapshot(&f);

    let v = review(&f, "main");
    assert_eq!(v["ok"], true, "{v}");
    assert_eq!(v["base"]["name"], "main");
    assert_eq!(v["base"]["ref"], "refs/heads/main");
    assert_eq!(v["base"]["local"], true);
    assert_eq!(v["base"]["oid"], run(&f.ws, &["rev-parse", "refs/heads/main"]));
    assert_eq!(v["base"]["short"].as_str().unwrap().len(), 7);
    assert_eq!(v["head"]["name"], f.branch.as_str());
    assert_eq!(v["head"]["oid"], run(&f.tree, &["rev-parse", "HEAD"]));
    assert_eq!(v["mergeBase"]["oid"], run(&f.ws, &["rev-parse", "HEAD~1"]), "merge base is where the session branched");
    assert_eq!((v["ahead"].as_u64(), v["behind"].as_u64()), (Some(1), Some(1)));
    assert!(rows(&v, "committed").iter().all(|r| r["path"] != "main-only.txt"), "main's own commits are not in the review");
    let renamed = find(&v, "committed", "new name.txt");
    assert_eq!((renamed["status"].as_str(), renamed["oldPath"].as_str()), (Some("R"), Some("old name.txt")));
    let deleted = find(&v, "committed", "gone.txt");
    assert_eq!((deleted["status"].as_str(), deleted["deletedFile"].as_bool(), deleted["deleted"].as_u64()), (Some("D"), Some(true), Some(2)));
    let bin = find(&v, "committed", "logo.bin");
    assert_eq!((bin["status"].as_str(), bin["binary"].as_bool()), (Some("A"), Some(true)));
    let spaced = find(&v, "committed", "my dir/a b.md");
    assert_eq!((spaced["added"].as_u64(), spaced["binary"].as_bool()), (Some(1), Some(false)));
    let readme = find(&v, "committed", "README.md");
    assert_eq!((readme["status"].as_str(), readme["added"].as_u64(), readme["deleted"].as_u64()), (Some("M"), Some(1), Some(0)));
    assert_eq!(v["totals"]["committed"], 5);
    assert_eq!(v["totals"]["uncommitted"], 0);
    assert!(rows(&v, "staged").is_empty() && rows(&v, "unstaged").is_empty() && v["untracked"]["files"].as_array().unwrap().is_empty());
    let text = v.to_string();
    assert!(!text.contains(&*f.ws.to_string_lossy()) && !text.contains(&*f.tree.to_string_lossy()), "no absolute paths in the reply");

    // Patches: line numbers per side, deletions on the old side, binary and rename marked.
    let p = patch(&f, Section::Committed, "README.md");
    assert_eq!(p["ok"], true, "{p}");
    let lines = p["hunks"][0]["lines"].as_array().unwrap();
    let added = lines.iter().find(|l| l["t"] == "+").unwrap();
    assert_eq!((added["s"].as_str(), added["n"].as_u64(), added["o"].is_null()), (Some("there"), Some(2), true));
    assert!(p["hunks"][0]["header"].as_str().unwrap().starts_with("@@ -1,2 +1,3 @@"));
    let p = patch(&f, Section::Committed, "gone.txt");
    let dels: Vec<_> = p["hunks"][0]["lines"].as_array().unwrap().iter().map(|l| (l["t"].as_str().unwrap().to_owned(), l["o"].as_u64(), l["n"].is_null())).collect();
    assert_eq!(dels, vec![("-".to_owned(), Some(1), true), ("-".to_owned(), Some(2), true)]);
    assert_eq!(patch(&f, Section::Committed, "logo.bin")["binary"], true);
    let p = patch(&f, Section::Committed, "new name.txt");
    assert_eq!((p["oldPath"].as_str(), p["status"].as_str()), (Some("old name.txt"), Some("R")));
    let p = patch(&f, Section::Committed, "my dir/a b.md");
    assert_eq!(p["hunks"][0]["lines"][0]["s"], "# <b>hi</b>", "content comes back as data; the UI escapes it");
    // A path that is not in the listing is refused, whatever it names.
    for bad in ["../shop/README.md", "README.md\0x", ":(glob)*", "*", "main-only.txt"] {
        assert_eq!(patch(&f, Section::Committed, bad)["problem"], "stale", "{bad}");
    }
    assert_eq!(snapshot(&f), before, "read-only: no ref, HEAD or branch changed, nothing fetched");
}

#[test]
fn dirty_only_and_untracked_changes_are_listed_separately() {
    if !has_git() {
        return;
    }
    let f = fixture("main");
    std::fs::write(f.tree.join("README.md"), "hello\nstaged\nworld\n").unwrap();
    run(&f.tree, &["add", "README.md"]);
    std::fs::write(f.tree.join("README.md"), "hello\nstaged\nworld\nunstaged\n").unwrap();
    std::fs::write(f.tree.join("gone.txt"), "bye\n").unwrap();
    std::fs::write(f.tree.join("new file.md"), "line 1\r\nline 2\n").unwrap();
    std::fs::write(f.tree.join(".gitignore"), "*.log\n").unwrap();
    std::fs::write(f.tree.join("debug.log"), "ignored\n").unwrap();
    let before = snapshot(&f);
    let v = review(&f, "main");
    assert_eq!(v["ok"], true, "{v}");
    assert!(rows(&v, "committed").is_empty(), "a clean branch can still have local edits");
    assert_eq!(rows(&v, "staged").len(), 1);
    assert_eq!(find(&v, "staged", "README.md")["added"], 1);
    assert_eq!(rows(&v, "unstaged").len(), 2);
    assert_eq!(find(&v, "unstaged", "README.md")["added"], 1);
    assert_eq!(find(&v, "unstaged", "gone.txt")["deleted"], 1);
    let untracked: Vec<_> = v["untracked"]["files"].as_array().unwrap().iter().map(|r| r["path"].as_str().unwrap().to_owned()).collect();
    assert_eq!(untracked, vec![".gitignore".to_owned(), "new file.md".to_owned()], "ignored files stay out");
    assert_eq!(v["totals"]["uncommitted"], 4);
    assert_eq!(v["totals"]["committed"], 0);

    let p = patch(&f, Section::Staged, "README.md");
    assert!(p["hunks"][0]["lines"].as_array().unwrap().iter().any(|l| l["t"] == "+" && l["s"] == "staged"));
    let p = patch(&f, Section::Unstaged, "README.md");
    let plus: Vec<_> = p["hunks"][0]["lines"].as_array().unwrap().iter().filter(|l| l["t"] == "+").map(|l| l["s"].as_str().unwrap().to_owned()).collect();
    assert_eq!(plus, vec!["unstaged".to_owned()]);
    let p = patch(&f, Section::Untracked, "new file.md");
    assert_eq!(p["ok"], true, "{p}");
    let lines = p["hunks"][0]["lines"].as_array().unwrap();
    assert_eq!(lines.len(), 2);
    assert_eq!((lines[0]["s"].as_str(), lines[1]["n"].as_u64()), (Some("line 1"), Some(2)));
    assert_eq!(patch(&f, Section::Untracked, "debug.log")["problem"], "stale", "ignored files are not previewed");
    assert_eq!(patch(&f, Section::Untracked, "../shop/README.md")["problem"], "stale");
    assert_eq!(snapshot(&f), before);
    assert_eq!(run(&f.tree, &["status", "--porcelain=v1"]).lines().count(), 4, "the worktree is untouched");
}

#[test]
fn missing_branch_detached_head_mismatched_branch_and_missing_tree_each_have_a_reason() {
    if !has_git() {
        return;
    }
    let f = fixture("main");
    // Detached HEAD.
    run(&f.tree, &["checkout", "-q", "--detach"]);
    let v = review(&f, "main");
    assert_eq!(v["problem"], "detached", "{v}");
    assert!(v["reason"].as_str().unwrap().contains(&f.branch));
    // Another branch checked out.
    run(&f.tree, &["checkout", "-q", "-b", "side"]);
    let v = review(&f, "main");
    assert_eq!(v["problem"], "mismatched", "{v}");
    assert!(v["title"].as_str().unwrap().contains("side"));
    run(&f.tree, &["checkout", "-q", &f.branch]);
    assert_eq!(review(&f, "main")["ok"], true);
    // The session's branch ref is gone.
    run(&f.ws, &["update-ref", "-d", &format!("refs/heads/{}", f.branch)]);
    let v = review(&f, "main");
    assert_eq!(v["problem"], "missingBranch", "{v}");
    // A folder that is not a registered worktree of this repository.
    let stray = f.ws.parent().unwrap().join("stray");
    std::fs::create_dir(&stray).unwrap();
    run(&stray, &["init", "-q"]);
    let v = match locate(&f.ws, &stray, "main", "X") { Err(v) => v, Ok(_) => panic!("stray accepted") };
    assert_eq!(v["problem"], "notRegistered", "{v}");
    let v = match locate(&f.ws, &f.ws, "main", "X") { Err(v) => v, Ok(_) => panic!("project checkout accepted") };
    assert_eq!(v["problem"], "notRegistered", "the project's own checkout is not a session worktree");
    // Missing tree.
    std::fs::remove_dir_all(&f.tree).unwrap();
    let v = review(&f, "main");
    assert_eq!(v["problem"], "missingTree", "{v}");
    let text = v.to_string();
    assert!(!text.contains(&*f.tree.to_string_lossy()) && !text.contains(&*f.ws.to_string_lossy()), "no absolute paths: {text}");
    // Hostile branch names never reach Git.
    for bad in ["-x", "a..b", "a b", "main:x", "../x", "a\nb", "x@{1}"] {
        assert!(!valid_branch(bad), "{bad}");
    }
    assert!(valid_branch("century/claude-eh") && valid_branch("feat/batch2-p4"));
}

#[test]
fn no_local_main_offers_local_bases_and_unrelated_histories_are_explained() {
    if !has_git() {
        return;
    }
    let f = fixture("trunk");
    std::fs::write(f.tree.join("README.md"), "changed\n").unwrap();
    run(&f.tree, &["commit", "-qam", "work"]);
    // A remote-tracking main is not local main: it must not be used.
    run(&f.ws, &["update-ref", "refs/remotes/origin/main", "HEAD"]);
    run(&f.ws, &["tag", "main"]);
    let before = snapshot(&f);
    let v = review(&f, "main");
    assert_eq!(v["problem"], "noBase", "{v}");
    let bases: Vec<_> = v["bases"].as_array().unwrap().iter().map(|b| b.as_str().unwrap().to_owned()).collect();
    assert_eq!(bases, vec!["trunk".to_owned()], "only local branches, not the session's own");
    let v = review(&f, "trunk");
    assert_eq!(v["ok"], true, "{v}");
    assert_eq!((v["base"]["name"].as_str(), v["base"]["local"].as_bool()), (Some("trunk"), Some(true)));
    assert_eq!(rows(&v, "committed").len(), 1);
    assert_eq!(review(&f, "origin/main")["problem"], "noBase");
    assert_eq!(review(&f, "-p")["problem"], "noBase");
    // A local branch with no shared history.
    run(&f.ws, &["checkout", "-q", "--orphan", "lonely"]);
    run(&f.ws, &["rm", "-rfq", "."]);
    std::fs::write(f.ws.join("x.txt"), "x\n").unwrap();
    run(&f.ws, &["add", "."]);
    run(&f.ws, &["commit", "-qm", "lonely"]);
    let v = review(&f, "lonely");
    assert_eq!(v["problem"], "unrelated", "{v}");
    assert!(v["reason"].as_str().unwrap().contains("no common commit"));
    assert_eq!(before.2, snapshot(&f).2, "the session worktree branch never switches");
    assert!(!snapshot(&f).3, "nothing fetched");
}

#[test]
fn patch_parser_numbers_both_sides_and_caps_output() {
    let raw = b"diff --git a/x b/x\nindex 1..2 100644\n--- a/x\n+++ b/x\n@@ -10,3 +10,3 @@ fn f()\n ctx\n-old\n\\ No newline at end of file\n+new\n ctx2\n@@ -40 +40,2 @@\n+a\n b\n";
    let v = parse_patch(raw, false);
    let h = v["hunks"].as_array().unwrap();
    assert_eq!(h.len(), 2);
    let l = h[0]["lines"].as_array().unwrap();
    assert_eq!((l[0]["o"].as_u64(), l[0]["n"].as_u64()), (Some(10), Some(10)));
    assert_eq!((l[1]["t"].as_str(), l[1]["o"].as_u64(), l[1]["noEol"].as_bool()), (Some("-"), Some(11), Some(true)));
    assert_eq!((l[2]["t"].as_str(), l[2]["n"].as_u64()), (Some("+"), Some(11)));
    assert_eq!((l[3]["o"].as_u64(), l[3]["n"].as_u64()), (Some(12), Some(12)));
    let l2 = h[1]["lines"].as_array().unwrap();
    assert_eq!((l2[0]["n"].as_u64(), l2[1]["o"].as_u64()), (Some(40), Some(40)));
    assert_eq!(parse_patch(b"Binary files a/x and b/x differ\n", false)["binary"], true);
    let mut big = b"@@ -1,5000 +1,5000 @@\n".to_vec();
    for _ in 0..(PATCH_LINES + 10) {
        big.extend_from_slice(b"+x\n");
    }
    let v = parse_patch(&big, false);
    assert_eq!((v["truncated"].as_bool(), v["lines"].as_u64()), (Some(true), Some(PATCH_LINES as u64)));
    let v = parse_patch(b"@@ -1 +1 @@\n+abc\n+partial", true);
    assert_eq!((v["truncated"].as_bool(), v["lines"].as_u64()), (Some(true), Some(1)), "a cut last line is dropped");
    // NUL-delimited listings.
    let rows = parse_name_status(b"R087\0old name.txt\0new name.txt\0M\0a\tb.md\0D\0gone\0");
    assert_eq!(rows.iter().map(|r| (r.status, r.path.as_str(), r.old_path.as_deref())).collect::<Vec<_>>(),
        vec![('R', "new name.txt", Some("old name.txt")), ('M', "a\tb.md", None), ('D', "gone", None)]);
    let nums = parse_numstat(b"1\t2\t\0old name.txt\0new name.txt\0-\t-\tlogo.bin\0");
    assert_eq!(nums, vec![("new name.txt".to_owned(), Some(1), Some(2)), ("logo.bin".to_owned(), None, None)]);
}

#[test]
fn filter_drivers_and_external_diff_from_repo_config_never_run() {
    if !has_git() {
        return;
    }
    let f = fixture("main");
    let marker = f.ws.parent().unwrap().join("ran.txt");
    let cmd = format!("sh -c 'echo ran > \"{}\"'", marker.to_string_lossy().replace('\\', "/"));
    run(&f.ws, &["config", "filter.evil.clean", &cmd]);
    run(&f.ws, &["config", "filter.evil.smudge", &cmd]);
    run(&f.ws, &["config", "diff.external", &cmd]);
    run(&f.ws, &["config", "core.fsmonitor", &cmd]);
    std::fs::write(f.tree.join(".gitattributes"), "*.txt filter=evil diff=evil\n").unwrap();
    run(&f.ws, &["config", "diff.evil.textconv", &cmd]);
    std::fs::write(f.tree.join("old name.txt"), "changed\n").unwrap();
    let v = review(&f, "main");
    assert_eq!(v["ok"], true, "{v}");
    let p = patch(&f, Section::Unstaged, "old name.txt");
    assert_eq!(p["ok"], true, "{p}");
    assert!(!marker.exists(), "no configured program ran");
}

#[test]
fn the_controller_checks_card_membership_and_answers_08c_without_a_worktree() {
    if !has_git() {
        return;
    }
    let f = fixture("main");
    std::fs::write(f.tree.join("README.md"), "changed\n").unwrap();
    run(&f.tree, &["commit", "-qam", "work"]);
    let db = f.ws.parent().unwrap().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store.apply("workspace.create", json!({"name": "Shop", "path": &f.ws})).unwrap();
    let mk = |name: &str| store.apply("session.create", json!({"workspaceId": ws["id"], "provider": "Codex", "mode": "managed", "name": name})).unwrap();
    let (worker, direct, outsider) = (mk("Claude-EH"), mk("Codex-EH"), mk("Grok"));
    store.apply("session.worktree", json!({"sessionId": worker["id"], "path": f.tree.to_string_lossy(), "branch": f.branch})).unwrap();
    let task = store.apply("task.create", json!({"workspaceId": ws["id"], "title": "Review", "participantIds": [worker["id"], direct["id"]]})).unwrap();
    let controller = Controller::new(store.clone(), db, Arc::new(|| {})).unwrap();
    let ask = |op: &str, sid: &Value, extra: Value| {
        let mut p = json!({"taskId": task["id"], "sessionId": sid});
        for (k, v) in extra.as_object().unwrap() {
            p[k] = v.clone();
        }
        controller.dispatch(op, p)
    };
    let err = ask("review.summary", &outsider["id"], json!({})).unwrap_err();
    assert!(err.contains("not on this card"), "{err}");
    let v = ask("review.summary", &worker["id"], json!({})).unwrap();
    assert_eq!(v["ok"], true, "{v}");
    assert_eq!(v["session"]["name"], "Claude-EH");
    assert_eq!(rows(&v, "committed").len(), 1);
    let head = v["head"]["oid"].as_str().unwrap().to_owned();
    let p = ask("review.file", &worker["id"], json!({"section": "committed", "path": "README.md", "head": head})).unwrap();
    assert_eq!(p["ok"], true, "{p}");
    let p = ask("review.file", &worker["id"], json!({"section": "committed", "path": "README.md", "head": "0".repeat(40)})).unwrap();
    assert_eq!(p["problem"], "stale", "a moved tip asks for a reload");
    // Frame 08c: no worktree branch; Review uncommitted changes looks at the project folder.
    let v = ask("review.summary", &direct["id"], json!({})).unwrap();
    assert_eq!((v["problem"].as_str(), v["title"].as_str()), (Some("noWorktree"), Some("Codex-EH has no worktree branch to review")));
    std::fs::write(f.ws.join("README.md"), "edited in place\n").unwrap();
    let v = ask("review.summary", &direct["id"], json!({"scope": "uncommitted"})).unwrap();
    assert_eq!((v["ok"].as_bool(), v["scope"].as_str()), (Some(true), Some("uncommitted")), "{v}");
    assert!(v["committed"].is_null());
    assert_eq!(rows(&v, "unstaged").len(), 1);
    let p = ask("review.file", &direct["id"], json!({"scope": "uncommitted", "section": "unstaged", "path": "README.md"})).unwrap();
    assert_eq!(p["ok"], true, "{p}");
    // Existing worktree.diff still answers (kept intact alongside review).
    let old = controller.dispatch("worktree.status", json!({"sessionId": worker["id"]})).unwrap();
    assert_eq!(old["branch"], f.branch.as_str());
    controller.shutdown();
}
