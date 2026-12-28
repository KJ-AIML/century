use super::*;
use crate::store::away::touch;

const MIN: i64 = 60_000;

fn card(store: &Store, ws: &Value, title: &str) -> Value {
    store.apply("task.create", json!({"workspaceId": ws["id"], "title": title})).unwrap()
}
fn to(store: &Store, card: &Value, stage: &str) {
    store.apply("task.move", json!({"taskId": card["id"], "stage": stage})).unwrap();
}
fn say(store: &Store, card: &Value, agent: &Value, kind: &str, body: &str) -> Value {
    store
        .apply("message.post", json!({"taskId": card["id"], "sessionId": agent["id"], "kind": kind, "body": body}))
        .unwrap()
}
fn snap(store: &Store) -> Value {
    store.apply("snapshot", json!({})).unwrap()
}
/// The owner left `ago` minutes before now and is back now.
fn come_back(store: &Store, ago: i64) -> Value {
    let db = store.db.lock().unwrap();
    db.execute("INSERT OR REPLACE INTO owner_presence VALUES(1,?1)", [now() - ago * MIN]).unwrap();
    touch(&db, now() + 1).unwrap()
}

#[test]
fn a_short_break_is_not_being_away_and_got_it_clears_the_summary() {
    let (_dir, store) = fresh();
    assert_eq!(store.apply("presence.touch", json!({})).unwrap()["back"], false, "the first touch is not a return");
    assert_eq!(come_back(&store, 29)["back"], false);
    assert!(snap(&store)["away"].is_null());
    assert_eq!(come_back(&store, 45)["back"], true);
    assert!(snap(&store)["away"].is_object());
    store.apply("away.seen", json!({})).unwrap();
    assert!(snap(&store)["away"].is_null());
}

#[test]
fn the_summary_says_which_agent_brought_which_card_where() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Alpha");
    let (loki, molt) = (managed(&store, &ws, "Loki"), managed(&store, &ws, "Molt"));
    let (a, b, c, d) = (card(&store, &ws, "A"), card(&store, &ws, "B"), card(&store, &ws, "C"), card(&store, &ws, "D"));
    say(&store, &a, &loki, "result", "A is ready");
    say(&store, &b, &molt, "result", "B is finished");
    to(&store, &a, "review");
    to(&store, &b, "review");
    to(&store, &b, "done");
    // Moved on again, or only started: not news about finished work.
    to(&store, &c, "review");
    to(&store, &c, "in_progress");
    to(&store, &d, "review");
    come_back(&store, 60);
    let away = snap(&store)["away"].clone();
    let find = |id: &Value| away["cards"].as_array().unwrap().iter().find(|row| row["taskId"] == *id).cloned();
    assert_eq!(find(&a["id"]).unwrap()["sessionId"], loki["id"]);
    assert_eq!(find(&a["id"]).unwrap()["done"], false);
    assert_eq!(find(&b["id"]).unwrap()["sessionId"], molt["id"]);
    assert_eq!(find(&b["id"]).unwrap()["done"], true);
    assert!(find(&c["id"]).is_none());
    assert!(find(&d["id"]).unwrap()["sessionId"].is_null(), "nobody posted, so nobody is named");
}

#[test]
fn an_unseen_summary_keeps_its_start_and_names_agents_that_stopped() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Alpha");
    let loki = managed(&store, &ws, "Loki");
    come_back(&store, 300);
    let first = snap(&store)["away"]["from"].as_i64().unwrap();
    come_back(&store, 40);
    assert_eq!(snap(&store)["away"]["from"].as_i64().unwrap(), first);
    {
        let db = store.db.lock().unwrap();
        db.execute("UPDATE sessions SET status='failed',updated_at=?2 WHERE id=?1", params![field(&loki, "id"), now() - 10 * MIN]).unwrap();
    }
    assert_eq!(snap(&store)["away"]["stopped"][0]["sessionId"], loki["id"]);
}

#[test]
fn review_lists_waiting_cards_oldest_first_with_the_agents_words() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Alpha");
    let loki = managed(&store, &ws, "Loki");
    let (a, b) = (card(&store, &ws, "A"), card(&store, &ws, "B"));
    say(&store, &a, &loki, "result", "Fixed the overlap.\ncentury-turn: {\"x\":1}");
    say(&store, &a, &loki, "question", "Anything else?");
    to(&store, &b, "review");
    to(&store, &a, "review");
    {
        let db = store.db.lock().unwrap();
        db.execute("UPDATE card_moves SET moved_at=moved_at-?2 WHERE task_id=?1", params![field(&a, "id"), 5 * MIN]).unwrap();
    }
    let rows = snap(&store)["review"].as_array().unwrap().iter().filter(|r| r["workspaceId"] == ws["id"]).cloned().collect::<Vec<_>>();
    assert_eq!(rows.iter().map(|r| field(r, "title")).collect::<Vec<_>>(), ["A", "B"]);
    assert_eq!(rows[0]["sessionId"], loki["id"]);
    assert_eq!(rows[0]["result"]["body"], "Fixed the overlap.");
    assert!(rows[1]["result"].is_null());
    to(&store, &a, "done");
    assert!(snap(&store)["review"].as_array().unwrap().iter().all(|r| r["taskId"] != a["id"]));
}

#[test]
fn a_projects_own_review_column_counts_and_its_last_column_does_not() {
    let (dir, store) = fresh();
    let ws = store
        .apply("workspace.create", json!({"name": "Thai", "path": dir.path(), "stages": ["ทำ", "รอตรวจ", "ตรวจแล้ว"]}))
        .unwrap();
    let stages = snap(&store)["projectStages"].as_array().unwrap().iter().filter(|s| s["workspaceId"] == ws["id"]).cloned().collect::<Vec<_>>();
    let a = card(&store, &ws, "A");
    to(&store, &a, field(&stages[1], "stage"));
    assert!(snap(&store)["review"].as_array().unwrap().iter().any(|r| r["taskId"] == a["id"]));
    to(&store, &a, field(&stages[2], "stage"));
    assert!(snap(&store)["review"].as_array().unwrap().iter().all(|r| r["taskId"] != a["id"]));
}
