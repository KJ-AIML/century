use super::*;

fn column(store: &Store, workspace: &Value, stage: &str) -> Vec<String> {
    let mut rows: Vec<Value> = store.apply("snapshot", json!({})).unwrap()["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|t| t["workspaceId"] == workspace["id"] && t["stage"] == stage)
        .cloned()
        .collect();
    rows.sort_by(|a, b| b["rank"].as_f64().unwrap().total_cmp(&a["rank"].as_f64().unwrap()));
    rows.iter().map(|t| t["title"].as_str().unwrap().to_owned()).collect()
}

fn card(store: &Store, workspace: &Value, title: &str) -> Value {
    store
        .apply("task.create", json!({"workspaceId":workspace["id"],"title":title}))
        .unwrap()
}

fn mv(store: &Store, p: Value) -> std::result::Result<Value, String> {
    store.apply("task.move", p)
}

#[test]
fn cards_keep_a_stored_order_inside_a_column() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Order");
    let a = card(&store, &ws, "A");
    let b = card(&store, &ws, "B");
    let c = card(&store, &ws, "C");
    // New cards land on top, as the newest-first board showed them.
    assert_eq!(column(&store, &ws, "open"), ["C", "B", "A"]);
    let end = store
        .apply("task.create", json!({"workspaceId":ws["id"],"title":"Z","position":"end"}))
        .unwrap();
    assert_eq!(column(&store, &ws, "open"), ["C", "B", "A", "Z"]);

    let moved = mv(&store, json!({"taskId":a["id"],"stage":"open","before":c["id"],"fromStage":"open"})).unwrap();
    assert_eq!(column(&store, &ws, "open"), ["A", "C", "B", "Z"]);
    assert_eq!(moved["updatedAt"], a["updatedAt"], "a reorder is not card activity");
    mv(&store, json!({"taskId":c["id"],"stage":"open","before":null})).unwrap();
    assert_eq!(column(&store, &ws, "open"), ["A", "B", "Z", "C"]);
    mv(&store, json!({"taskId":c["id"],"stage":"open","before":b["id"]})).unwrap();
    assert_eq!(column(&store, &ws, "open"), ["A", "C", "B", "Z"]);

    // Without `before` a stage change goes to the top; the same stage is a no-op.
    mv(&store, json!({"taskId":b["id"],"stage":"review"})).unwrap();
    mv(&store, json!({"taskId":end["id"],"stage":"review"})).unwrap();
    assert_eq!(column(&store, &ws, "review"), ["Z", "B"]);
    let same = mv(&store, json!({"taskId":a["id"],"stage":"open"})).unwrap();
    assert_eq!(column(&store, &ws, "open"), ["A", "C"]);
    assert_eq!(same["updatedAt"], a["updatedAt"]);
    // Into another column at a position, and at its end.
    mv(&store, json!({"taskId":a["id"],"stage":"review","before":end["id"]})).unwrap();
    mv(&store, json!({"taskId":c["id"],"stage":"review","before":null})).unwrap();
    assert_eq!(column(&store, &ws, "review"), ["A", "Z", "B", "C"]);
    assert!(column(&store, &ws, "open").is_empty());

    // The order survives a restart.
    drop(store);
    let store = Store::open(&dir.path().join("century.sqlite3")).unwrap();
    assert_eq!(column(&store, &ws, "review"), ["A", "Z", "B", "C"]);
}

#[test]
fn a_move_reports_missing_cards_unknown_stages_and_conflicts() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Errors");
    let a = card(&store, &ws, "A");
    let b = card(&store, &ws, "B");
    std::fs::create_dir(dir.path().join("other")).unwrap();
    let other = card(&store, &workspace(&store, &dir.path().join("other"), "Other"), "Elsewhere");
    let conflict = super::super::board_order::CONFLICT;
    assert_eq!(
        mv(&store, json!({"taskId":"missing","stage":"open"})).unwrap_err(),
        "The requested record no longer exists."
    );
    assert_eq!(
        mv(&store, json!({"taskId":a["id"],"stage":"shipped"})).unwrap_err(),
        "Choose a stage in this project."
    );
    // Someone moved the card, or the anchor, meanwhile.
    assert_eq!(mv(&store, json!({"taskId":a["id"],"stage":"done","fromStage":"review"})).unwrap_err(), conflict);
    assert_eq!(mv(&store, json!({"taskId":a["id"],"stage":"review","before":b["id"]})).unwrap_err(), conflict);
    assert_eq!(mv(&store, json!({"taskId":a["id"],"stage":"open","before":"gone"})).unwrap_err(), conflict);
    assert_eq!(mv(&store, json!({"taskId":a["id"],"stage":"open","before":a["id"]})).unwrap_err(), conflict);
    assert_eq!(mv(&store, json!({"taskId":a["id"],"stage":"open","before":other["id"]})).unwrap_err(), conflict);
    assert!(mv(&store, json!({"taskId":a["id"],"stage":"open","before":7})).is_err());
    assert_eq!(column(&store, &ws, "open"), ["B", "A"], "a refused move changes nothing");
}

#[test]
fn an_existing_board_keeps_its_newest_first_order_after_the_upgrade() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Upgrade");
    let ids: Vec<Value> = ["Old", "Mid", "New"].iter().map(|t| card(&store, &ws, t)["id"].clone()).collect();
    drop(store);
    // Rebuild the pre-order schema: no rank column, as an older Century wrote it.
    let path = dir.path().join("century.sqlite3");
    let old = Connection::open(&path).unwrap();
    old.execute_batch("DROP INDEX tasks_column_order; ALTER TABLE tasks DROP COLUMN rank;").unwrap();
    for (index, id) in ids.iter().enumerate() {
        old.execute(
            "UPDATE tasks SET updated_at=?2 WHERE id=?1",
            params![id.as_str().unwrap(), 1_000 + index as i64],
        )
        .unwrap();
    }
    // An older build bumps a card's activity; that sets the newest-first order.
    old.execute("UPDATE tasks SET updated_at=5000 WHERE id=?1", [ids[0].as_str().unwrap()]).unwrap();
    drop(old);
    let store = Store::open(&path).unwrap();
    assert_eq!(column(&store, &ws, "open"), ["Old", "New", "Mid"]);
    let fresh_card = card(&store, &ws, "Fresh");
    assert_eq!(column(&store, &ws, "open"), ["Fresh", "Old", "New", "Mid"]);
    assert!(fresh_card["rank"].as_f64().unwrap() > 5000.0);
}

#[test]
fn position_top_lifts_a_card_inside_its_own_column() {
    let (dir, store) = fresh();
    let ws = workspace(&store, dir.path(), "Top");
    let a = card(&store, &ws, "A");
    card(&store, &ws, "B");
    mv(&store, json!({"taskId":a["id"],"stage":"open","position":"top"})).unwrap();
    assert_eq!(column(&store, &ws, "open"), ["A", "B"]);
    assert!(mv(&store, json!({"taskId":a["id"],"stage":"open","position":"top","before":null})).is_err());
}
