//! Persisted card order inside a board column (stage).
//!
//! `tasks.rank` is a number per card; a column shows its cards by `rank` *descending*
//! (the highest rank is the top card). Existing boards are migrated with
//! `rank = updated_at`, so a column looks exactly as it did when it was sorted newest
//! first. Ranks only mean something relative to the other cards of the same column.
//!
//! Placement rules (`task.move { taskId, stage, before?, fromStage? }`):
//! - `before` absent: the card goes to the **top** of the new column (today's R5
//!   behaviour, where a moved card was newest and sorted first). A move to the
//!   column the card is already in, without `before`, changes nothing.
//! - `before: "<taskId>"`: directly above that card, which must be in `stage`.
//! - `before: null`: the **end** (bottom) of the column.
//! - `position: "top"` (without `before`): the top, even inside the same column.
//! - `fromStage`: the column the caller saw the card in. A different stored stage
//!   means someone moved it meanwhile and the move is refused as a conflict.
//!
//! `task.create` places a new card at the top, or at the end with `position: "end"`
//! (the `century-board card-add` command uses the end). Posting to a card no longer
//! reorders the column: only creating and moving a card changes its rank.

use super::{by_id, field, now, optional, projects, required, Result, TASKS};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;

pub(super) const CONFLICT: &str = "The board changed while you were moving this card. Refresh and try again.";

pub(super) fn initialize(db: &Connection) -> Result<()> {
    let has_rank = db
        .prepare("PRAGMA table_info(tasks)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .filter_map(std::result::Result::ok)
        .any(|name| name == "rank");
    if !has_rank {
        db.execute("ALTER TABLE tasks ADD COLUMN rank REAL", [])?;
    }
    // Also repairs rows written by an older Century that does not know the column.
    db.execute("UPDATE tasks SET rank=updated_at WHERE rank IS NULL", [])?;
    db.execute_batch("CREATE INDEX IF NOT EXISTS tasks_column_order ON tasks(workspace_id,stage,rank)")?;
    Ok(())
}

/// Rank for a card placed at the top (`end == false`) or the end of a column.
pub(super) fn edge_rank(db: &Connection, workspace: &str, stage: &str, end: bool, except: &str) -> Result<f64> {
    let sql = if end {
        "SELECT coalesce(min(rank),2.0)-1.0 FROM tasks WHERE workspace_id=?1 AND stage=?2 AND id<>?3"
    } else {
        "SELECT coalesce(max(rank),0.0)+1.0 FROM tasks WHERE workspace_id=?1 AND stage=?2 AND id<>?3"
    };
    Ok(db.query_row(sql, params![workspace, stage, except], |r| r.get(0))?)
}

pub(super) fn move_task(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "taskId", 160)?;
    let task = by_id(db, TASKS, id)?;
    let workspace = field(&task, "workspaceId").to_owned();
    let stage = projects::task_stage(db, &workspace, Some(required(p, "stage", 160)?))?;
    if optional(p, "fromStage", 160)?.is_some_and(|from| from != field(&task, "stage")) {
        return Err(CONFLICT.into());
    }
    let changed = stage != field(&task, "stage");
    let top = match optional(p, "position", 8)? {
        None => false,
        Some("top") if p.get("before").is_none() => true,
        Some(_) => return Err("Use position top, or before with a task ID or null.".into()),
    };
    match p.get("before") {
        None if !changed && !top => return Ok(task),
        None => {
            let rank = edge_rank(db, &workspace, &stage, false, id)?;
            set(db, id, &stage, rank, changed)?;
        }
        Some(Value::Null) => {
            let rank = edge_rank(db, &workspace, &stage, true, id)?;
            set(db, id, &stage, rank, changed)?;
        }
        Some(Value::String(before)) => {
            if before == id {
                return Err(CONFLICT.into());
            }
            let anchor: Option<(String, String)> = db
                .query_row("SELECT workspace_id,stage FROM tasks WHERE id=?1", [before], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })
                .optional()?;
            if anchor != Some((workspace.clone(), stage.clone())) {
                return Err(CONFLICT.into());
            }
            // Renumber the column with the card inserted above `before`. Columns hold
            // tens of cards, so one small write per card keeps ranks exact and unique.
            let mut order: Vec<String> = db
                .prepare(
                    "SELECT id FROM tasks WHERE workspace_id=?1 AND stage=?2 AND id<>?3
                    ORDER BY rank DESC, updated_at DESC, id",
                )?
                .query_map(params![workspace, stage, id], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            let at = order.iter().position(|row| row == before).ok_or(CONFLICT)?;
            order.insert(at, id.to_owned());
            let count = order.len();
            for (index, card) in order.iter().enumerate() {
                let rank = (count - index) as f64;
                if card == id {
                    set(db, id, &stage, rank, changed)?;
                } else {
                    db.execute("UPDATE tasks SET rank=?2 WHERE id=?1", params![card, rank])?;
                }
            }
        }
        Some(_) => return Err("Use a task ID or null for before.".into()),
    }
    by_id(db, TASKS, id)
}

fn set(db: &Connection, id: &str, stage: &str, rank: f64, changed: bool) -> Result<()> {
    // A deliberate reorder also keeps an imported card safe from batch undo.
    db.execute("UPDATE imported_cards SET touched=1 WHERE task_id=?1", [id])?;
    // Only a stage change counts as card activity; a reorder keeps updated_at.
    if changed {
        db.execute(
            "UPDATE tasks SET stage=?2,rank=?3,updated_at=?4 WHERE id=?1",
            params![id, stage, rank, now()],
        )?;
    } else {
        db.execute("UPDATE tasks SET rank=?2 WHERE id=?1", params![id, rank])?;
    }
    Ok(())
}
