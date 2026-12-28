//! "While you were away" and "Ready to check": what the owner comes back to.
//!
//! - `card_moves`: every change of a card's column. A trigger writes it, so a move made by the app,
//!   the `century-board` command or an older Century is recorded the same way.
//! - `owner_presence`: when the owner last really touched this computer. An open window does not count;
//!   the UI sends `presence.touch` for a key or a click.
//! - `owner_away`: the last time the owner was gone for `AWAY_AFTER` or longer, until they say Got it.
//!
//! Nothing here is written by an AI: every line is counted from the database.
use super::*;

/// Gone this long before the summary is worth showing.
const AWAY_AFTER: i64 = 30 * 60 * 1000;
/// An unseen summary keeps its start, but never reaches back further than this.
const AWAY_LIMIT: i64 = 7 * 24 * 60 * 60 * 1000;
const KEEP_MOVES: i64 = 90 * 24 * 60 * 60 * 1000;
const RESULT_CHARS: usize = 1200;

/// The column where work waits for the owner: the standard one, or one a project named itself.
/// The last column (`done`) never is.
const REVIEW_STAGE: &str = "(p.done=0 AND (p.stage='review' OR lower(p.label) LIKE '%review%' OR p.label LIKE '%ตรวจ%'))";

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS owner_presence(
            id INTEGER PRIMARY KEY CHECK(id=1), last_touch_at INTEGER NOT NULL);
         CREATE TABLE IF NOT EXISTS owner_away(
            id INTEGER PRIMARY KEY CHECK(id=1), from_at INTEGER NOT NULL, until_at INTEGER NOT NULL, seen_at INTEGER);
         CREATE TABLE IF NOT EXISTS card_moves(
            seq INTEGER PRIMARY KEY, task_id TEXT NOT NULL, from_stage TEXT NOT NULL,
            to_stage TEXT NOT NULL, moved_at INTEGER NOT NULL);
         CREATE INDEX IF NOT EXISTS card_moves_task ON card_moves(task_id, seq);
         CREATE INDEX IF NOT EXISTS card_moves_time ON card_moves(moved_at);
         CREATE TRIGGER IF NOT EXISTS card_moves_record AFTER UPDATE OF stage ON tasks
         WHEN old.stage<>new.stage BEGIN
            INSERT INTO card_moves(task_id,from_stage,to_stage,moved_at)
            VALUES(new.id,old.stage,new.stage,new.updated_at);
         END;",
    )?;
    db.execute("DELETE FROM card_moves WHERE moved_at<?1", [now() - KEEP_MOVES])?;
    Ok(())
}

pub(super) fn is_op(op: &str) -> bool {
    matches!(op, "presence.touch" | "away.seen")
}

pub(super) fn op(db: &Connection, op: &str, _p: &Value) -> Result<Value> {
    match op {
        "presence.touch" => touch(db, now()),
        "away.seen" => {
            db.execute("UPDATE owner_away SET seen_at=?1 WHERE id=1 AND seen_at IS NULL", [now()])?;
            Ok(json!({"ok": true}))
        }
        _ => Err("Unknown away operation.".into()),
    }
}

/// The owner is here. Returns whether they just came back from being away.
pub(super) fn touch(db: &Connection, at: i64) -> Result<Value> {
    let last: Option<i64> =
        db.query_row("SELECT last_touch_at FROM owner_presence WHERE id=1", [], |r| r.get(0)).optional()?;
    let back = last.is_some_and(|last| at - last >= AWAY_AFTER);
    if let (true, Some(last)) = (back, last) {
        // A summary nobody confirmed grows instead of being replaced: its news is still news.
        let open: Option<i64> = db
            .query_row("SELECT from_at FROM owner_away WHERE id=1 AND seen_at IS NULL", [], |r| r.get(0))
            .optional()?;
        let from = open.map_or(last, |from| from.min(last)).max(at - AWAY_LIMIT);
        db.execute(
            "INSERT INTO owner_away(id,from_at,until_at,seen_at) VALUES(1,?1,?2,NULL)
             ON CONFLICT(id) DO UPDATE SET from_at=excluded.from_at,until_at=excluded.until_at,seen_at=NULL",
            params![from, at],
        )?;
    }
    db.execute(
        "INSERT INTO owner_presence(id,last_touch_at) VALUES(1,?1)
         ON CONFLICT(id) DO UPDATE SET last_touch_at=max(last_touch_at,excluded.last_touch_at)",
        [at],
    )?;
    Ok(json!({"back": back}))
}

/// The agent behind a card at a moment: whoever posted on it last. Not known is better than guessed.
fn worker(db: &Connection, task: &str, before: i64) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT session_id FROM messages WHERE task_id=?1 AND session_id IS NOT NULL AND created_at<=?2
             ORDER BY seq DESC LIMIT 1",
            params![task, before],
            |r| r.get(0),
        )
        .optional()?)
}

/// What happened between leaving and coming back, or null when there is nothing to confirm.
/// `cards`: where each card that moved is now, if it is waiting for a check or finished.
/// `stopped`: agents that ended by failing or losing their run. `saved`: agents whose work was saved to git.
pub(super) fn snapshot(db: &Connection) -> Result<Value> {
    let Some((from, until)) = db
        .query_row("SELECT from_at,until_at FROM owner_away WHERE id=1 AND seen_at IS NULL", [], |r| {
            Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
        })
        .optional()?
    else {
        return Ok(Value::Null);
    };
    let sql = format!(
        "SELECT m.task_id,t.title,t.workspace_id,p.done,m.moved_at FROM card_moves m
         JOIN tasks t ON t.id=m.task_id AND t.stage=m.to_stage AND t.archived_at IS NULL
         JOIN workspaces w ON w.id=t.workspace_id AND w.sample=0
         JOIN project_stages p ON p.workspace_id=t.workspace_id AND p.stage=t.stage
         WHERE m.seq=(SELECT max(seq) FROM card_moves l WHERE l.task_id=m.task_id)
           AND m.moved_at BETWEEN ?1 AND ?2 AND (p.done=1 OR {REVIEW_STAGE})
         ORDER BY m.moved_at DESC LIMIT 200"
    );
    let mut cards = Vec::new();
    for row in db.prepare(&sql)?.query_map(params![from, until], |r| {
        Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, bool>(3)?, r.get::<_, i64>(4)?))
    })? {
        let (task, title, workspace, done, at) = row?;
        let session = worker(db, &task, until)?;
        cards.push(json!({"taskId": task, "title": title, "workspaceId": workspace, "done": done, "at": at, "sessionId": session}));
    }
    let ids = |sql: &str| -> Result<Vec<Value>> {
        Ok(db
            .prepare(sql)?
            .query_map(params![from, until], |r| Ok(json!({"sessionId": r.get::<_, String>(0)?, "at": r.get::<_, i64>(1)?})))?
            .collect::<rusqlite::Result<_>>()?)
    };
    let stopped = ids(
        "SELECT id,updated_at FROM sessions WHERE status IN ('failed','offline') AND mode NOT IN ('sample','linked')
         AND updated_at BETWEEN ?1 AND ?2 AND id NOT IN (SELECT session_id FROM deleted_sessions) ORDER BY updated_at",
    )?;
    let saved = ids(
        "SELECT session_id,last_checkpoint_at FROM session_checkpoints WHERE last_checkpoint_at BETWEEN ?1 AND ?2
         AND session_id NOT IN (SELECT session_id FROM deleted_sessions) ORDER BY last_checkpoint_at",
    )?;
    Ok(json!({"from": from, "until": until, "cards": cards, "stopped": stopped, "saved": saved}))
}

/// A post without the lines Century adds for itself.
pub(super) fn words(body: &str) -> &str {
    let end = ["\ncentury-", "\n```century-"].iter().filter_map(|tag| body.find(tag)).min();
    body[..end.unwrap_or(body.len())].trim()
}

/// Every card waiting for the owner's check, the one that has waited longest first, with who did it
/// and what they said about it.
pub(super) fn review(db: &Connection) -> Result<Value> {
    let sql = format!(
        "SELECT t.id,t.title,t.goal,t.workspace_id,t.stage,
            coalesce((SELECT m.moved_at FROM card_moves m WHERE m.task_id=t.id AND m.to_stage=t.stage ORDER BY m.seq DESC LIMIT 1),t.updated_at) AS since
         FROM tasks t JOIN project_stages p ON p.workspace_id=t.workspace_id AND p.stage=t.stage
         WHERE t.archived_at IS NULL AND {REVIEW_STAGE}
         ORDER BY since,t.id LIMIT 200"
    );
    let mut rows = Vec::new();
    for row in db.prepare(&sql)?.query_map([], |r| {
        Ok(json!({"taskId": r.get::<_, String>(0)?, "title": r.get::<_, String>(1)?, "goal": r.get::<_, String>(2)?,
            "workspaceId": r.get::<_, String>(3)?, "stage": r.get::<_, String>(4)?, "since": r.get::<_, i64>(5)?}))
    })? {
        let mut card = row?;
        let task = field(&card, "taskId").to_owned();
        card["sessionId"] = json!(worker(db, &task, i64::MAX)?);
        // The agent's own result; without one, its last words that are not a question.
        card["result"] = query(
            db,
            MESSAGES,
            "WHERE task_id=?1 AND session_id IS NOT NULL AND kind<>'question' ORDER BY kind='result' DESC,seq DESC LIMIT 1",
            [&task],
        )?
        .pop()
        .map_or(Value::Null, |post| {
            let body = words(field(&post, "body"));
            json!({"id": post["id"], "sessionId": post["sessionId"], "createdAt": post["createdAt"],
                "body": clipped(body, RESULT_CHARS), "attachments": post["attachments"]})
        });
        rows.push(card);
    }
    Ok(json!(rows))
}
