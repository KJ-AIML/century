use super::*;
use std::collections::{BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

mod workspace;
pub(super) use workspace::decisions;
pub(crate) mod edit;
pub(super) use workspace::reveal_folder;
use workspace::{mentions, relative_path, ProjectFiles, MISSING, REPLACED};

pub(crate) fn source_name(name: &str) -> bool {
    matches!(workspace::kind(name), "markdown" | "text" | "html")
}

pub(crate) fn media_file(root: PathBuf, path: &Path, cached: bool) -> Result<std::fs::File> {
    if cached {
        return workspace::cached_file(&root, path.strip_prefix(&root)?);
    }
    let mut files = ProjectFiles::named_by_post(Some(root))?;
    let relative = files.picked_path(path)?;
    let (file, actual) = files.opened(&relative)?;
    if actual != path {
        return Err(REPLACED.into());
    }
    Ok(file)
}

pub(crate) fn located_preview(root: PathBuf, path: &Path) -> Result<Value> {
    let mut files = ProjectFiles::new(Some(root.clone()))?;
    let usual = match files.picked_path(path) {
        Ok(relative) => files.row(&relative)?.map(|_| relative),
        Err(_) => None,
    };
    let mut result = if let Some(relative) = usual {
        files.preview(&relative)?
    } else {
        // Read only: without a baseHash the panel offers no editing.
        let mut files = ProjectFiles::named_by_post(Some(root))?;
        let relative = files.picked_path(path)?;
        let mut shown = files.preview(&relative)?;
        shown.as_object_mut().map(|o| o.remove("baseHash"));
        shown
    };
    result["state"] = json!("ok");
    Ok(result)
}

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

// Batch 2 P3: "Open file" in the work panel reads other project files without attaching or
// sharing them. The local picker issues a short-lived selection ID bound to the card, the
// verified project root, the relative path and the identity of the file that was picked.
// Every read re-resolves the root and re-checks all of these on the opened handle.
const SELECTION_TTL: Duration = Duration::from_secs(30 * 60);
const SELECTION_CAP: usize = 64;
const OUTSIDE: &str = "This file is outside the project's preview rules.";

#[derive(Clone)]
struct Selection {
    task: String,
    root: PathBuf,
    path: String,
    identity: String,
    expires: Instant,
}

static SELECTIONS: LazyLock<Mutex<HashMap<String, Selection>>> = LazyLock::new(Mutex::default);

fn select_path(project: &mut ProjectFiles, task: &str, path: &str) -> Result<Value> {
    let private = workspace::editing::env_name(path);
    let row = if private { json!({"kind":"text","exists":true}) } else { project.row(path)?.ok_or(OUTSIDE)? };
    if row["exists"] != true {
        return Err("Choose an existing file inside this project's folder.".into());
    }
    let identity = if private { project.env_identity(path)? } else { project.identity(path)? };
    let root = project.root()?.to_owned();
    let id = new_id();
    let mut map = SELECTIONS
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let now = Instant::now();
    map.retain(|_, s| s.expires > now);
    while map.len() >= SELECTION_CAP {
        let Some(oldest) = map
            .iter()
            .min_by_key(|(_, s)| s.expires)
            .map(|(k, _)| k.clone())
        else {
            break;
        };
        map.remove(&oldest);
    }
    map.insert(
        id.clone(),
        Selection {
            task: task.to_owned(),
            root,
            path: path.to_owned(),
            identity,
            expires: now + SELECTION_TTL,
        },
    );
    Ok(json!({"selectionId":id,"path":path,"kind":row["kind"],"private":private}))
}

/// Test hook for the picker: select a relative path as if the owner had picked it.
#[cfg(test)]
pub(super) fn select_for_test(store: &Store, task: &str, path: &str) -> Result<Value> {
    let mut project = ProjectFiles::new(task_root(store, task)?)?;
    select_path(&mut project, task, &relative_path(path)?)
}

#[cfg(test)]
pub(super) fn pick_editor_for_test(store: &Store, task: &str, path: &Path) -> Result<Value> {
    let mut project = ProjectFiles::new(task_root(store,task)?)?;
    let relative = project.editor_path(path)?;
    select_path(&mut project,task,&relative)
}

/// Expire only this selection so independent picker tests can run in parallel.
#[cfg(test)]
pub(super) fn expire_selection_for_test(id: &str) {
    if let Ok(mut map) = SELECTIONS.lock() {
        let past = Instant::now();
        if let Some(s) = map.get_mut(id) {
            s.expires = past;
        }
    }
}

fn unavailable(path: &str, reason: &str) -> Value {
    json!({"state":"unavailable","path":path,"reason":reason})
}

/// `file.view {taskId, path | selectionId}`: a preview with a `state` the panel renders.
/// "ok" (the preview), "unavailable" (moved, deleted, replaced or the folder changed),
/// "expired" (pick it again) or "error" (too large, not text, restricted). A path that
/// fails validation, or a selection from another card, is rejected outright.
fn view(store: &Store, task: &str, p: &Value) -> Result<Value> {
    let mut project = ProjectFiles::new(task_root(store, task)?)?;
    let (path, expect) = if let Some(id) = optional(p, "selectionId", 160)? {
        let now = Instant::now();
        let picked = SELECTIONS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .get(id)
            .filter(|s| s.expires > now)
            .cloned();
        let Some(sel) = picked else {
            return Ok(
                json!({"state":"expired","reason":"This file was opened a while ago. Open it again to keep reading."}),
            );
        };
        if sel.task != task {
            return Err("This file was opened on another card.".into());
        }
        if project.root().ok() != Some(sel.root.as_path()) {
            return Ok(unavailable(
                &sel.path,
                "The project folder changed since this file was opened.",
            ));
        }
        (sel.path, Some(sel.identity))
    } else {
        let path = requested_file(p)?;
        if !linked_paths(store, task)?.contains(&path) {
            return Err("Attach this file or reference it on the selected card first.".into());
        }
        (path, None)
    };
    if let Some(identity) = expect.as_deref().filter(|_| workspace::editing::env_name(&path)) {
        return project.env_view(&path, identity, p["showValues"] == true);
    }
    let Some(row) = project.row(&path)? else {
        return Ok(json!({"state":"error","path":path,"reason":OUTSIDE}));
    };
    if row["exists"] != true {
        return Ok(unavailable(&path, MISSING));
    }
    match project.preview_as(&path, expect.as_deref()) {
        Ok(mut out) => {
            out["state"] = json!("ok");
            Ok(out)
        }
        Err(e) => {
            let reason = e.to_string();
            let state = if reason == MISSING || reason == REPLACED {
                "unavailable"
            } else {
                "error"
            };
            Ok(json!({"state":state,"path":path,"kind":row["kind"],"reason":reason}))
        }
    }
}

fn browse(store: &Store, task: &str) -> Result<Value> {
    let mut project = ProjectFiles::new(task_root(store, task)?)?;
    let root = project.root()?.to_owned();
    let Some(picked) = rfd::FileDialog::new()
        .set_title("Open a file from this project")
        .set_directory(&root)
        .pick_file()
    else {
        return Ok(Value::Null);
    };
    let path = project.editor_path(Path::new(&picked))?;
    select_path(&mut project, task, &path)
}

pub(super) fn files(store: &Store, op: &str, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    if op == "peer.files" {
        verify_peer(store, p)?;
    }
    // Reading in the panel never attaches, shares or records the file on the card.
    if op == "file.view" {
        return view(store, task, p);
    }
    if op == "file.browse" {
        return browse(store, task);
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
