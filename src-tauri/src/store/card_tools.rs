use super::*;
use std::collections::BTreeSet;
use std::path::PathBuf;

mod workspace;
pub(super) use workspace::reveal_folder;
use workspace::{mentions, relative_path, ProjectFiles};

const STEP_ROWS: &str = "SELECT id,parent_id AS parentId,title,done FROM card_steps";

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(include_str!("card_tools.sql"))?;
    if db.execute(
        "INSERT OR IGNORE INTO card_file_index_versions(version) VALUES(2)",
        [],
    )? != 0
    {
        // Replay older derived indexes per card on first use. The original
        // messages and deliberately attached filenames remain authoritative.
        db.execute("DELETE FROM card_file_mentions", [])?;
        db.execute("DELETE FROM card_file_cursors", [])?;
    }
    Ok(())
}

pub(super) fn peer_access(db: &Connection, p: &Value) -> Result<()> {
    let task = required(p, "taskId", 160)?;
    let session = required(p, "sessionId", 160)?;
    let run = optional(p, "runId", 160)?;
    let joined:bool=db.query_row(
        "SELECT EXISTS(
            SELECT 1 FROM task_participants p
            JOIN tasks t ON t.id=p.task_id JOIN sessions s ON s.id=p.session_id AND s.workspace_id=t.workspace_id
            WHERE p.task_id=?1 AND p.session_id=?2 AND (?3 IS NULL OR s.run_id=?3)
        )",params![task,session,run],|r|r.get(0))?;
    if !joined {
        return Err("This session and run must be a participant on the selected card.".into());
    }
    Ok(())
}

fn verify_peer(store: &Store, p: &Value) -> Result<()> {
    let db = store
        .db
        .lock()
        .map_err(|_| "The local board connection is unavailable.")?;
    peer_access(&db, p)
}

fn requested_file(p: &Value) -> Result<String> {
    // Unlike IDs and labels, file names may legitimately begin with spaces.
    relative_path(
        p["path"]
            .as_str()
            .ok_or("A project-relative file path is required.")?,
    )
}

pub(super) fn steps(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    by_id(db, TASKS, task)?;
    if op == "task.steps" {
        return Ok(json!(query(
            db,
            STEP_ROWS,
            "WHERE task_id=?1 ORDER BY seq",
            [task]
        )?));
    }
    let id = if op == "step.add" {
        let title = required(p, "title", 300)?;
        let parent = optional(p, "parentId", 160)?;
        if let Some(parent) = parent {
            let allowed:bool = db.query_row("SELECT EXISTS(SELECT 1 FROM card_steps WHERE id=?1 AND task_id=?2 AND parent_id IS NULL)",params![parent,task],|r|r.get(0))?;
            if !allowed {
                return Err("Choose a top-level step on this card.".into());
            }
        }
        let id = new_id();
        db.execute(
            "INSERT INTO card_steps(id,task_id,parent_id,title) VALUES(?1,?2,?3,?4)",
            params![id, task, parent, title],
        )?;
        if let Some(parent) = parent {
            db.execute("UPDATE card_steps SET done=0 WHERE id=?1", [parent])?;
        }
        id
    } else {
        let id = required(p, "id", 160)?;
        let done = p["done"].as_bool().ok_or("done must be true or false.")?;
        if db.execute(
            "UPDATE card_steps SET done=?3 WHERE id=?1 AND task_id=?2",
            params![id, task, done],
        )? == 0
        {
            return Err("This step does not belong to the selected card.".into());
        }
        db.execute(
            "UPDATE card_steps SET done=?2 WHERE parent_id=?1",
            params![id, done],
        )?;
        db.execute(
            "UPDATE card_steps AS parent SET done=NOT EXISTS(
            SELECT 1 FROM card_steps child WHERE child.parent_id=parent.id AND child.done=0)
            WHERE parent.id=(SELECT parent_id FROM card_steps WHERE id=?1)",
            [id],
        )?;
        id.to_owned()
    };
    db.execute(
        "UPDATE tasks SET updated_at=?2 WHERE id=?1",
        params![task, now()],
    )?;
    by_id(db, STEP_ROWS, &id)
}

fn task_root(store: &Store, task: &str) -> Result<Option<PathBuf>> {
    let db = store
        .db
        .lock()
        .map_err(|_| "The local board connection is unavailable.")?;
    let path: Option<String> = db.query_row(
        "SELECT CASE WHEN w.sample=0 THEN w.path END FROM tasks t JOIN workspaces w ON w.id=t.workspace_id WHERE t.id=?1",
        [task], |r|r.get(0),
    ).optional()?.ok_or("The selected task no longer exists.")?;
    Ok(path.map(PathBuf::from))
}

// A card's transcript is append-only. Scan only posts newer than its cursor,
// including posts written by an older desktop or a separate board CLI.
fn linked_paths(store: &Store, task: &str) -> Result<BTreeSet<String>> {
    let mut db = store
        .db
        .lock()
        .map_err(|_| "The local board connection is unavailable.")?;
    let (after, last): (i64, i64) = db.query_row(
        "SELECT coalesce((SELECT seq FROM card_file_cursors WHERE task_id=?1),0),
                coalesce((SELECT max(seq) FROM messages WHERE task_id=?1),0)",
        [task],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )?;
    if last > after {
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        {
            let mut posts = tx.prepare_cached(
                "SELECT body FROM messages WHERE task_id=?1 AND seq>?2 AND seq<=?3",
            )?;
            let mut insert = tx.prepare_cached(
                "INSERT OR IGNORE INTO card_file_mentions(task_id,path) VALUES(?1,?2)",
            )?;
            let mut rows = posts.query(params![task, after, last])?;
            while let Some(row) = rows.next()? {
                for path in mentions(row.get_ref(0)?.as_str()?) {
                    insert.execute(params![task, path])?;
                }
            }
        }
        tx.execute("INSERT INTO card_file_cursors(task_id,seq) VALUES(?1,?2) ON CONFLICT(task_id) DO UPDATE SET seq=max(seq,excluded.seq)",params![task,last])?;
        tx.commit()?;
    }
    let mut stmt = db.prepare_cached("SELECT path FROM card_attachments WHERE task_id=?1 UNION SELECT path FROM card_file_mentions WHERE task_id=?1")?;
    let paths = stmt
        .query_map([task], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    Ok(paths)
}

pub(super) fn files(store: &Store, op: &str, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    if op == "peer.files" {
        verify_peer(store, p)?;
    }
    let folder = task_root(store, task)?;
    let mut project = ProjectFiles::new(folder)?;
    if op == "task.skills" {
        return project.skills();
    }
    if op == "file.attach" || op == "file.pick" {
        let root = project.root()?;
        let path = if op == "file.pick" {
            let Some(picked) = rfd::FileDialog::new()
                .set_title("Attach a file to this card")
                .set_directory(root)
                .pick_file()
            else {
                return Ok(Value::Null);
            };
            project.picked_path(&picked)?
        } else {
            requested_file(p)?
        };
        let row = project
            .row(&path)?
            .ok_or("This file is outside the project's preview rules.")?;
        if row["exists"] != true {
            return Err("Choose an existing file inside this project's folder.".into());
        }
        let mut db = store
            .db
            .lock()
            .map_err(|_| "The local board connection is unavailable.")?;
        let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let added = tx.execute(
            "INSERT OR IGNORE INTO card_attachments(task_id,path) VALUES(?1,?2)",
            params![task, path],
        )?;
        if added != 0 {
            tx.execute(
                "UPDATE tasks SET updated_at=?2 WHERE id=?1",
                params![task, now()],
            )?;
        }
        tx.commit()?;
        return Ok(row);
    }
    let paths = linked_paths(store, task)?;
    if matches!(op, "task.files" | "peer.files") {
        let mut rows = Vec::new();
        for path in paths {
            if let Some(row) = project.row(&path)? {
                rows.push(row);
            }
        }
        if op == "peer.files" {
            verify_peer(store, p)?;
        }
        return Ok(Value::Array(rows));
    }
    let path = requested_file(p)?;
    if !paths.contains(&path) {
        return Err("Attach this file or reference it on the selected card first.".into());
    }
    match op {
        "file.preview" => project.preview(&path),
        "file.reveal" => project.reveal(&path),
        _ => Err("Unknown card file action.".into()),
    }
}
