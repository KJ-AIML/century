//! The file's text, what agents read, and saving on one computer and in a Space.
use super::*;
use std::cell::{Cell, RefCell};

fn note(id: &str, text: &str) -> Note {
    Note { id: id.into(), text: text.into(), by: "You".into(), at: 1_765_497_600_000, reference: String::new(), task: String::new(),
        message: String::new(), sum: String::new(), lines: (0, 0) }
}
fn add(file: &str, n: Note) -> String {
    edit(file, &Edit::Add { note: n, replaces: String::new() }).unwrap()
}

#[test]
fn notes_are_readable_lines_and_hand_written_text_stays() {
    let mut first = note("a1", "Never push to main");
    first.reference = "rules/AGENTS.md".into();
    let file = add("", first);
    assert!(file.starts_with("# Project memory\n"));
    assert!(file.contains("\n- Never push to main\n  You, 2025-12-12, see rules/AGENTS.md <!-- {"), "{file}");
    let file = add(&file, note("b2", "ข้อความต้องมีทั้งไทยและอังกฤษ"));
    let ids = |f: &str| notes(f).into_iter().map(|n| n.id).collect::<Vec<_>>();
    assert_eq!(ids(&file), ["a1", "b2"]);

    // Written by hand: kept, listed, and everything around it is untouched. CRLF too.
    let hand = "# Ours\r\n\r\nRead me.\r\n\r\n- By hand\r\n  and a second line\r\n\r\n## Other\r\ntext\r\n";
    let out = add(hand, note("c3", "New"));
    assert_eq!(notes(&out)[0].text, "By hand and a second line");
    assert!(out.starts_with("# Ours\n\nRead me.\n\n- By hand\n  and a second line\n- New\n") && out.ends_with("## Other\ntext\n"), "{out}");
    let id = notes(&out)[0].id.clone();
    let out = edit(&out, &Edit::Remove(id)).unwrap();
    assert_eq!(ids(&out), ["c3"]);
    assert!(out.contains("## Other\ntext"));
    assert!(notes("```\n- in code\n```\n").is_empty());
}

#[test]
fn replacing_keeping_and_turning_down_change_only_their_own_lines() {
    let file = add(&add("", note("a1", "Old")), note("b2", "Other"));
    let new = edit(&file, &Edit::Add { note: note("c3", "New"), replaces: "a1".into() }).unwrap();
    assert_eq!(notes(&new).iter().map(|n| n.text.as_str()).collect::<Vec<_>>(), ["New", "Other"]);
    let kept = edit(&new, &Edit::Keep("b2".into(), "abc".into())).unwrap();
    assert_eq!((notes(&kept)[1].sum.as_str(), notes(&kept)[1].at), ("abc", 1_765_497_600_000));
    let no = edit(&edit(&kept, &Edit::TurnDown("x-1".into())).unwrap(), &Edit::TurnDown("x-2".into())).unwrap();
    assert_eq!(turned_down(&no), ["x-1", "x-2"]);
    let more = add(&no, note("d4", "After"));
    assert_eq!((notes(&more).len(), turned_down(&more).len()), (3, 2), "a note goes above that line: {more}");
    // Pressed on two computers: once. The same words again: refused.
    assert_eq!(add(&more, note("d4", "After")), more);
    assert!(edit(&more, &Edit::Add { note: note("e5", "after"), replaces: String::new() }).is_err());
    assert!(edit(&more, &Edit::Remove("nope".into())).is_err());
    let mut tricky = note("f6", "Ends");
    tricky.reference = "a-->b".into();
    assert_eq!(notes(&add("", tricky))[0].reference, "a-->b", "the comment can't be closed early");
}

#[test]
fn a_full_memory_says_so_and_the_newest_notes_are_read_first() {
    let mut file = String::new();
    for i in 0..NOTES_MAX {
        let mut n = note(&format!("n{i}"), &format!("{i} {}", "x".repeat(250)));
        n.at += i as i64;
        file = add(&file, n);
    }
    assert!(edit(&file, &Edit::Add { note: note("z", "One more"), replaces: String::new() }).unwrap_err().contains("holds 60 notes"));
    assert!(edit(&file, &Edit::Add { note: note("z", "One more"), replaces: "n1".into() }).is_ok());
    let fits = fitting(&notes(&file));
    assert!(fits.len() > 20 && fits.len() < NOTES_MAX && fits.contains("n59") && !fits.contains("n0"));
    let dir = tempfile::tempdir().unwrap();
    spaces::write_local(dir.path(), FILE, &file).unwrap();
    let read = for_agents(dir.path()).unwrap();
    assert!(read.contains("59 xxx") && !read.contains("- 0 xxx"));
    assert!(read.contains("older notes did not fit here"));
    assert!(for_agents(tempfile::tempdir().unwrap().path()).is_none());
}

#[test]
fn facts_and_references_are_checked_and_posts_are_not_trusted() {
    assert_eq!(checked_fact("  - One\n fact ").unwrap(), "One fact");
    assert!(checked_fact("Never print the API token or the secret values").is_ok(), "talking about secrets is fine");
    for bad in ["", &"x".repeat(301), "a --> b", "The key is sk-ant-api03-ABCDEFGHIJKLMNOP", "password: hunter2222"] {
        assert!(checked_fact(bad).is_err(), "{bad}");
    }
    assert_eq!(checked_ref("./src\\auth.rs:20").unwrap(), "src/auth.rs:20");
    for bad in ["../x", "/etc/passwd", "C:/x", "a/../../b"] {
        assert!(checked_ref(bad).is_err(), "{bad}");
    }
    let tagged = |s: Value| format!("hi\n{TAG}{s}");
    assert!(suggestion(&tagged(json!({"v": 1, "id": "a", "fact": "F"}))).is_some());
    assert_eq!(suggestion(&tagged(json!({"v": 1, "id": "a", "fact": "x".repeat(900)}))).unwrap()["fact"].as_str().unwrap().chars().count(), FACT_MAX + 1);
    for bad in [json!({"v": 1, "id": "../a", "fact": "F"}), json!({"v": 2, "id": "a", "fact": "F"}), json!({"v": 1, "id": "a", "fact": " "})] {
        assert!(suggestion(&tagged(bad)).is_none());
    }
    assert!(suggestion("century-memory: is a tag\nand text").is_none());
}

// ------------------------------------------------------------------ with a board

/// A Space's one file, and other devices that save it between a read and a write.
#[derive(Default)]
struct Hub {
    file: RefCell<Option<(String, u64)>>,
    meanwhile: RefCell<Vec<String>>,
    down: Cell<bool>,
}
impl Hub {
    fn call(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value, String> {
        if self.down.get() {
            return Err("The relay is unreachable.".into());
        }
        let version = || self.file.borrow().as_ref().map_or(0, |f| f.1);
        match (method, path) {
            ("GET", "/v1/spaces/sp1") => {
                let files: Vec<Value> = self.file.borrow().iter().map(|(text, v)| json!({"relPath": FILE, "content": text, "version": v})).collect();
                if let Some(theirs) = self.meanwhile.borrow_mut().pop() {
                    let v = version();
                    *self.file.borrow_mut() = Some((theirs, v + 1));
                }
                Ok(json!({"space": {"id": "sp1"}, "files": files}))
            }
            ("PUT", "/v1/spaces/sp1/files") => {
                let body = body.unwrap();
                if body["baseVersion"] != version() {
                    return Err(spaces::FILE_MOVED_ON.into());
                }
                let v = version();
                *self.file.borrow_mut() = Some((body["content"].as_str().unwrap().to_owned(), v + 1));
                Ok(json!({"file": {"relPath": FILE, "version": v + 1}}))
            }
            _ => Err(format!("unexpected {method} {path}")),
        }
    }
    fn texts(&self) -> Vec<String> {
        notes(&self.file.borrow().as_ref().unwrap().0).into_iter().map(|n| n.text).collect()
    }
}

struct Board {
    dir: tempfile::TempDir,
    store: Store,
    ws: String,
    task: String,
}
fn board(space: bool) -> Board {
    let dir = tempfile::tempdir().unwrap();
    let store = Store::open(&dir.path().join("board.db")).unwrap();
    let root = dir.path().join("ws");
    std::fs::create_dir_all(root.join("src")).unwrap();
    std::fs::write(root.join("src/auth.rs"), "fn login() {}\n").unwrap();
    let ws = store.apply("workspace.create", json!({"name": "W", "path": root})).unwrap()["id"].as_str().unwrap().to_owned();
    let task = store.apply("task.create", json!({"workspaceId": ws, "title": "Login"})).unwrap()["id"].as_str().unwrap().to_owned();
    store.test_execute("INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at) VALUES('molt',?1,'Molt','Claude','linked','connected','r','x',0)", &[&ws]);
    store.test_execute("INSERT INTO task_participants(task_id,session_id) VALUES(?1,'molt')", &[&task]);
    if space {
        store.team("space-bind-save", &json!({"spaceId": "sp1", "slug": "w", "name": "W", "workspaceId": ws, "localWsPath": root})).unwrap();
    }
    Board { dir, store, ws, task }
}
impl Board {
    fn root(&self) -> std::path::PathBuf {
        self.dir.path().join("ws")
    }
    fn say(&self, args: &[&str]) -> Result<Value, String> {
        cli(&self.store, args[0], &args[1..].iter().map(|s| (*s).to_owned()).collect::<Vec<_>>(), Some("molt"), Some("r"))
    }
    fn with<T>(&self, hub: &Hub, f: impl FnOnce(&Ctx) -> T) -> T {
        let relay = |m: &str, p: &str, b: Option<&Value>| hub.call(m, p, b);
        f(&Ctx { store: &self.store, relay: &relay })
    }
    fn change(&self, hub: &Hub, mut p: Value) -> Result<Value, String> {
        p["workspaceId"] = json!(self.ws);
        self.with(hub, |cx| change(cx, &p))
    }
    fn get(&self, hub: &Hub) -> Value {
        self.with(hub, |cx| get(cx, &json!({"workspaceId": self.ws}))).unwrap()
    }
    fn states(&self) -> Vec<String> {
        self.store.apply("snapshot", json!({})).unwrap()["memory"].as_array().unwrap().iter().map(|s| s["state"].as_str().unwrap().to_owned()).collect()
    }
}

#[test]
fn an_agent_suggests_and_only_the_owner_saves() {
    let (b, hub) = (board(false), Hub::default());
    let made = b.say(&["remember", &b.task, "Login needs a token", "--ref", "src/auth.rs"]).unwrap();
    assert_eq!(made["status"], "open");
    assert!(!b.root().join(FILE).exists(), "nothing is written yet");
    assert_eq!(b.states(), ["open"]);
    // The post is readable, wakes nobody, and saying it again is the same suggestion.
    let thread = b.store.apply("task.thread", json!({"taskId": b.task})).unwrap();
    assert!(thread[0]["body"].as_str().unwrap().starts_with("Molt suggests remembering: Login needs a token\nSee src/auth.rs\n"));
    assert_eq!(b.say(&["remember", &b.task, "login needs a TOKEN"]).unwrap()["id"], made["id"]);

    let id = made["id"].as_str().unwrap();
    let out = b.change(&hub, json!({"action": "accept", "id": id})).unwrap();
    assert_eq!((out["notes"][0]["text"].as_str(), out["notes"][0]["by"].as_str(), out["notes"][0]["changed"].as_bool()), (Some("Login needs a token"), Some("Molt"), Some(false)));
    assert_eq!(b.states(), ["saved"]);
    assert!(b.say(&["remember", &b.task, "Login needs a token"]).unwrap_err().contains("already says that"));
    assert_eq!(b.say(&["memory"]).unwrap()[0]["note"], "Login needs a token");
    assert!(b.change(&hub, json!({"action": "accept", "id": id})).unwrap_err().contains("already answered"));

    // The file it is about changes: asked once, and "still true" settles it.
    std::fs::write(b.root().join("src/auth.rs"), "fn login(token: &str) {}\n").unwrap();
    assert_eq!(b.get(&hub)["notes"][0]["changed"], true);
    assert!(for_agents(&b.root()).unwrap().contains("that file changed since"));
    assert_eq!(b.change(&hub, json!({"action": "keep", "id": id})).unwrap()["notes"][0]["changed"], false);
    std::fs::remove_file(b.root().join("src/auth.rs")).unwrap();
    assert_eq!(b.get(&hub)["notes"][0]["changed"], true, "deleted counts as changed");
    assert_eq!(b.change(&hub, json!({"action": "remove", "id": id})).unwrap()["notes"], json!([]));
}

#[test]
fn a_no_is_kept_and_a_busy_agent_is_held_back() {
    let (b, hub) = (board(false), Hub::default());
    let made = b.say(&["remember", &b.task, "One"]).unwrap();
    b.change(&hub, json!({"action": "dismiss", "id": made["id"]})).unwrap();
    assert!(!b.root().join(FILE).exists(), "a no leaves no file behind");
    assert_eq!(b.states(), ["no"]);
    assert!(b.say(&["remember", &b.task, "One"]).unwrap_err().contains("already said no"));
    for fact in ["Two", "Three", "Four"] {
        b.say(&["remember", &b.task, fact]).unwrap();
    }
    assert!(b.say(&["remember", &b.task, "Five"]).unwrap_err().contains("still wait"));
    for bad in [&["remember", "nope", "x"][..], &["remember", &b.task], &["remember", &b.task, "x", "--ref", "gone.rs"], &["remember", &b.task, "x", "--replaces", "h1"], &["remember", &b.task, "x", "--yes"]] {
        assert!(b.say(bad).is_err(), "{bad:?}");
    }
}

#[test]
fn two_computers_saving_at_once_keep_both_notes() {
    let (b, hub) = (board(true), Hub::default());
    *hub.file.borrow_mut() = Some((add("", note("a1", "First")), 1));
    // Another device saves between this one's read and write, twice.
    let one = add(&add("", note("a1", "First")), note("b2", "Second"));
    let two = add(&one, note("c3", "Third"));
    *hub.meanwhile.borrow_mut() = vec![two, one];
    b.change(&hub, json!({"action": "add", "text": "Mine"})).unwrap();
    assert_eq!(hub.texts(), ["First", "Second", "Third", "Mine"]);
    assert_eq!(notes(&std::fs::read_to_string(b.root().join(FILE)).unwrap()).len(), 4, "this device has it too");

    // A line written by hand into this device's file is not lost.
    let path = b.root().join(FILE);
    let mine = std::fs::read_to_string(&path).unwrap() + "- By hand\n";
    std::fs::write(&path, mine).unwrap();
    assert_eq!(b.get(&hub)["differs"], true);
    b.change(&hub, json!({"action": "add", "text": "Later"})).unwrap();
    assert_eq!(hub.texts(), ["First", "Second", "Third", "Mine", "By hand", "Later"]);

    // Accepted on the other computer: this one learns it from the file.
    let made = b.say(&["remember", &b.task, "Suggested"]).unwrap();
    let there = add(&hub.file.borrow().as_ref().unwrap().0, note(made["id"].as_str().unwrap(), "Suggested"));
    let v = hub.file.borrow().as_ref().unwrap().1 + 1;
    *hub.file.borrow_mut() = Some((there, v));
    b.get(&hub);
    assert_eq!(b.states(), ["saved"]);

    // Offline the notes are still there to read, and a change says why it can't be saved.
    hub.down.set(true);
    let off = b.get(&hub);
    assert_eq!((off["offline"].as_bool(), off["notes"].as_array().unwrap().len()), (Some(true), 7));
    assert!(b.change(&hub, json!({"action": "add", "text": "Offline"})).is_err());
}

#[test]
fn a_file_changed_by_hand_is_never_lost_and_a_deleted_note_stays_gone() {
    let (b, hub) = (board(true), Hub::default());
    b.change(&hub, json!({"action": "add", "text": "First"})).unwrap();
    b.change(&hub, json!({"action": "add", "text": "Second"})).unwrap();
    let path = b.root().join(FILE);
    let space = || hub.file.borrow().as_ref().unwrap().0.clone();
    let there = |text: String| {
        let v = hub.file.borrow().as_ref().unwrap().1;
        *hub.file.borrow_mut() = Some((text, v + 1));
    };
    // Only this device changed the file: a sentence of the owner's own goes along as it is.
    std::fs::write(&path, format!("{}\nOur own words.\n", std::fs::read_to_string(&path).unwrap())).unwrap();
    b.change(&hub, json!({"action": "add", "text": "Third"})).unwrap();
    assert!(space().contains("Our own words."));
    assert_eq!(hub.texts(), ["First", "Second", "Third"]);
    // Deleted on another device while this one got a line by hand: gone stays gone, the line is kept.
    let first = notes(&space())[0].id.clone();
    there(edit(&space(), &Edit::Remove(first)).unwrap());
    std::fs::write(&path, std::fs::read_to_string(&path).unwrap() + "- By hand\n").unwrap();
    b.change(&hub, json!({"action": "add", "text": "Fourth"})).unwrap();
    assert_eq!(hub.texts(), ["Second", "Third", "By hand", "Fourth"]);
    // Words changed on both sides: nothing is written, the owner chooses.
    there(space().replace("Our own words.", "Their words."));
    let mine = std::fs::read_to_string(&path).unwrap().replace("Our own words.", "My words.");
    std::fs::write(&path, &mine).unwrap();
    let before = space();
    assert_eq!(b.change(&hub, json!({"action": "add", "text": "Fifth"})).unwrap_err(), BOTH_CHANGED);
    assert_eq!((space(), std::fs::read_to_string(&path).unwrap()), (before, mine));
}

#[test]
fn agents_start_with_the_notes_and_have_no_command_to_save() {
    let (b, hub) = (board(false), Hub::default());
    b.change(&hub, json!({"action": "add", "text": "Always open a PR"})).unwrap();
    let ws = b.store.apply("workspace.get", json!({"workspaceId": b.ws})).unwrap();
    assert!(for_project(&ws).unwrap().contains("- Always open a PR"));
    let before = std::fs::read_to_string(b.root().join(FILE)).unwrap();
    for op in ["accept", "add", "remove"] {
        let _ = b.say(&[op, &b.task, "x"]);
    }
    assert_eq!(std::fs::read_to_string(b.root().join(FILE)).unwrap(), before, "no command writes the file");
}
