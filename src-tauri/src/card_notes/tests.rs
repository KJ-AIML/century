use super::*;
use crate::space_work::tests::{args, device, with, Device, FakeHub};

/// Without pictures, as most notes are.
fn agent_op(cx: &Ctx, op: &str, a: &[String], me: Option<&str>) -> Result<Value, String> {
    let none = Pictures { send: &|_, _, _| panic!("no picture"), fetch: &|_, _, _| panic!("no picture") };
    super::agent_op(cx, &none, op, a, me)
}

fn hub(holder: &str) -> FakeHub {
    let hub = FakeHub::new(true);
    {
        let mut detail = hub.detail.borrow_mut();
        detail["cardActivity"] = json!(1);
        detail["boardCards"][0]["assignee"] = json!("Claude-B");
        detail["boardCards"][0]["assigneeId"] = json!(holder);
    }
    hub
}

fn posts(dev: &Device) -> Vec<Value> {
    dev.store.apply("task.thread", json!({"taskId": dev.general})).unwrap().as_array().unwrap().clone()
}

#[test]
fn a_note_on_an_agents_card_reaches_that_agent_and_points_back_at_the_card() {
    let dev = device();
    let hub = hub(&dev.agent);
    let said = with(&hub, &dev, |cx| window_op(cx, "desktop.spaceCardNote", &json!({"spaceId": "sp1", "cardId": "b0", "author": "KJ",
        "kind": "review", "verdict": "changes", "body": "Fix the label"}))).unwrap();
    let row = hub.notes.borrow()[0].clone();
    assert_eq!((&row["author"], &row["authorId"], &row["verdict"], &row["body"]), (&json!("KJ"), &json!(""), &json!("changes"), &json!("Fix the label")));
    assert!(row["id"].as_str().unwrap().starts_with("ca-") && row["device"].as_str().is_some_and(|d| !d.is_empty()), "{row}");
    assert_eq!(said["told"]["channel"], "general");
    let post = posts(&dev).pop().unwrap();
    assert_eq!((&post["recipientId"], &post["kind"]), (&json!(dev.agent), &json!("question")));
    let body = post["body"].as_str().unwrap();
    assert!(body.starts_with("@Claude-B KJ asks for changes on your card \"Unrelated\".\n\nFix the label") && body.contains("card-show b0"), "{body}");

    // The card reads back with its note and the post about it.
    let shown = with(&hub, &dev, |cx| agent_op(cx, "card-show", &args(&["b0"]), Some(&dev.agent))).unwrap();
    assert_eq!(shown["activity"].as_array().unwrap().len(), 1);
    assert_eq!((&shown["conversation"]["messageId"], &shown["conversation"]["taskId"], &shown["conversation"]["posts"]), (&post["id"], &json!(dev.general), &json!(1)));
}

#[test]
fn an_agent_writes_on_its_own_card_without_telling_itself_and_cannot_approve_it() {
    let dev = device();
    let hub = hub(&dev.agent);
    let me = Some(dev.agent.as_str());
    let out = with(&hub, &dev, |cx| agent_op(cx, "card-note", &args(&["b0", "--body", "12 of 12 pass", "--kind", "evidence",
        "--link", "https://github.com/a/b/pull/7", "--link", "share-resources/report.md"]), me)).unwrap();
    assert_eq!(out["told"], Value::Null);
    assert!(posts(&dev).is_empty(), "no post in the chat");
    let row = hub.notes.borrow()[0].clone();
    assert_eq!((&row["kind"], &row["author"], &row["authorId"]), (&json!("evidence"), &json!("Claude-B"), &json!(dev.agent)));
    assert_eq!(row["links"], json!([{"url": "https://github.com/a/b/pull/7"}, {"path": "share-resources/report.md"}]));
    assert!(with(&hub, &dev, |cx| agent_op(cx, "card-note", &args(&["b0", "--kind", "approve"]), me)).unwrap_err().contains("your own card"));
    // A teammate may, and the holder is told by that teammate.
    with(&hub, &dev, |cx| agent_op(cx, "card-note", &args(&["b0", "--kind", "approve"]), Some(&dev.lonely))).unwrap();
    let post = posts(&dev).pop().unwrap();
    assert_eq!((&post["sessionId"], &post["recipientId"]), (&json!(dev.lonely), &json!(dev.agent)));
    assert!(post["body"].as_str().unwrap().contains("Claude-Dev approved your card"));
}

#[test]
fn notes_are_refused_clearly_and_moves_say_who_moved() {
    let dev = device();
    let hub = hub("");
    let me = Some(dev.agent.as_str());
    let run = |op: &str, a: &[&str]| with(&hub, &dev, |cx| agent_op(cx, op, &args(a), me));
    assert!(run("card-note", &["b0", "--kind", "move", "--body", "x"]).unwrap_err().contains("approve or changes"));
    for bad in [vec!["--body", "x"], vec!["b0", "--body"], vec!["b0", "--oops", "x"]] {
        assert!(run("card-note", &bad).unwrap_err().starts_with("Usage"));
    }
    assert!(run("card-show", &["b0", "--body", "x"]).unwrap_err().starts_with("Usage"));
    assert!(run("card-show", &["nope"]).unwrap_err().contains("not on this Space's board"));
    // A card nobody has: the note is kept and nobody is told.
    assert_eq!(run("card-note", &["b0", "--body", "x"]).unwrap()["told"], Value::Null);
    with(&hub, &dev, |cx| crate::space_work::agent_op(cx, "card-claim", &args(&["b0"]), me)).unwrap();
    let card = hub.cards().into_iter().find(|c| c["id"] == "b0").unwrap();
    assert_eq!((&card["by"], &card["byId"]), (&json!("Claude-B"), &json!(dev.agent)));
    // An older relay: nothing is sent.
    hub.detail.borrow_mut()["cardActivity"] = Value::Null;
    let sent = hub.notes.borrow().len();
    assert!(run("card-note", &["b0", "--body", "x"]).unwrap_err().contains("Deploy the latest relay"));
    assert_eq!(hub.notes.borrow().len(), sent);
    assert_eq!(run("card-show", &["b0"]).unwrap()["activity"], json!([]));
}

#[test]
fn an_agents_pictures_go_to_the_relay_first_and_come_back_as_files() {
    let dev = device();
    let hub = hub(&dev.agent);
    let me = Some(dev.agent.as_str());
    let seen = std::cell::RefCell::new(Vec::new());
    let pictures = Pictures {
        send: &|space, card, p| {
            seen.borrow_mut().push((space.to_owned(), card.to_owned(), p["path"].as_str().unwrap().to_owned()));
            Ok(json!({"id": "pic-1"}))
        },
        fetch: &|_, _, p| if p["id"] == "pic-1" { Ok("/cache/pic-1.png".into()) } else { Err("Gone.".into()) },
    };
    let run = |op: &str, a: &[&str]| with(&hub, &dev, |cx| super::agent_op(cx, &pictures, op, &args(a), me));
    // A full path of this system: Windows adds the drive to one that starts with a slash.
    let file = std::path::absolute("/tmp/after.png").unwrap().to_string_lossy().into_owned();
    let note = ["b0", "--kind", "evidence", "--picture", file.as_str()];
    assert!(run("card-note", &note).unwrap_err().contains("does not keep pictures"));
    assert!(seen.borrow().is_empty(), "an older relay gets nothing");
    hub.detail.borrow_mut()["cardPictures"] = json!(1);
    assert!(run("card-note", &["b0", "--picture", "/a", "--picture", "/b", "--picture", "/c", "--picture", "/d", "--picture", "/e"]).unwrap_err().contains("At most 4"));
    assert!(seen.borrow().is_empty(), "nothing is sent for a note that would be refused");
    run("card-note", &note).unwrap();
    assert_eq!(*seen.borrow(), [("sp1".to_owned(), "b0".to_owned(), file.clone())]);
    assert_eq!(hub.notes.borrow()[0]["pictures"], json!(["pic-1"]));
    hub.notes.borrow_mut()[0]["pictures"] = json!([{"id": "pic-1"}, {"id": "pic-2"}]);
    let shown = run("card-show", &["b0"]).unwrap();
    assert_eq!(shown["activity"][0]["pictures"], json!([{"id": "pic-1", "file": "/cache/pic-1.png"}, {"id": "pic-2", "error": "Gone."}]));
}
