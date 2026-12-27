//! Where somebody named you (`@You`, `@YourName`) on a LOCAL card and you have not seen it: the @ mark
//! on the card, its sidebar row and its project (ui/named-marks.js). Space channels keep their own
//! counts (read_marks.rs), so their conversations are left out here.
//!
//! Each naming post is remembered by itself and is seen only when that post was on screen: opening
//! the card at its newest posts does not clear a mark further up. Per device, like the read marks.
//! Posts are read once, from `named_scan.seq` on; what was there before the first start with this
//! table counts as seen. A post that carries an agent's request is left out: it waits in Needs you.
//!
//! - `unread.named {names:[..]}` -> `{tasks:{taskId:{workspaceId,mentions,ids:[..]}}}`, oldest first
//! - `unread.namedSeen {taskId, messageIds:[..]}` -> `{seen: n}`
use super::{now, read_marks, required, Result};
use rusqlite::{params, Connection};
use serde_json::{json, Map, Value};

/// Post IDs handed out per card, and accepted in one `unread.namedSeen`.
const IDS_MAX: usize = 50;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS named_scan(id INTEGER PRIMARY KEY CHECK(id=1), seq INTEGER NOT NULL);
         INSERT OR IGNORE INTO named_scan(id,seq) SELECT 1,coalesce(max(seq),0) FROM messages;
         CREATE TABLE IF NOT EXISTS named_posts(
            message_id TEXT PRIMARY KEY,
            task_id TEXT NOT NULL,
            seen_at INTEGER
         );
         CREATE INDEX IF NOT EXISTS named_posts_open ON named_posts(task_id) WHERE seen_at IS NULL;",
    )?;
    Ok(())
}

/// After posts were deleted: sequence numbers are used again, so the next post must still be read.
pub(super) fn rewind(db: &Connection) -> Result<()> {
    db.execute(
        "UPDATE named_scan SET seq=(SELECT coalesce(max(seq),0) FROM messages)
         WHERE seq>(SELECT coalesce(max(seq),0) FROM messages)",
        [],
    )?;
    Ok(())
}

/// A post that is drawn as something else (a request card, or folded into one).
fn tagged(body: &str) -> bool {
    body.lines().any(|line| ["century-request:", "century-answer:", "century-request-status:"].iter().any(|tag| line.starts_with(tag)))
}

/// Are there posts to read, or were some deleted? When not, `named` only reads, so a repaint does not
/// take the write lock from an agent that is posting.
pub(super) fn behind(db: &Connection) -> bool {
    db.query_row("SELECT (SELECT seq FROM named_scan)<>(SELECT coalesce(max(seq),0) FROM messages)", [], |r| r.get(0)).unwrap_or(true)
}

/// `scan`: read the new posts first (needs the write lock).
pub(super) fn named(db: &Connection, p: &Value, scan: bool) -> Result<Value> {
    let Some(pattern) = read_marks::mention_pattern(p)? else {
        return Ok(json!({"tasks": {}}));
    };
    if scan {
        rewind(db)?;
    }
    let from: i64 = db.query_row("SELECT seq FROM named_scan", [], |r| r.get(0))?;
    let last: i64 = db.query_row("SELECT coalesce(max(seq),0) FROM messages", [], |r| r.get(0))?;
    if scan && last > from {
        let mut new = db.prepare_cached(
            "SELECT id,task_id,body FROM messages WHERE seq>?1 AND instr(body,'@')>0
             AND (session_id IS NOT NULL OR author NOT IN ('You','Century'))
             AND task_id NOT IN (SELECT local_task_id FROM local_space_channels) ORDER BY seq",
        )?;
        let mut rows = new.query([from])?;
        while let Some(row) = rows.next()? {
            let body: String = row.get(2)?;
            if read_marks::mentions(&body, &pattern) && !tagged(&body) {
                db.execute(
                    "INSERT OR IGNORE INTO named_posts(message_id,task_id) VALUES(?1,?2)",
                    params![row.get::<_, String>(0)?, row.get::<_, String>(1)?],
                )?;
            }
        }
        db.execute("UPDATE named_scan SET seq=?1", [last])?;
    }
    let mut open = db.prepare_cached(
        "SELECT n.message_id,n.task_id,t.workspace_id FROM named_posts n
         JOIN messages m ON m.id=n.message_id JOIN tasks t ON t.id=n.task_id
         WHERE n.seen_at IS NULL AND t.archived_at IS NULL AND n.task_id NOT IN (SELECT local_task_id FROM local_space_channels) ORDER BY m.seq",
    )?;
    let mut tasks = Map::new();
    let mut rows = open.query([])?;
    while let Some(row) = rows.next()? {
        let entry = tasks
            .entry(row.get::<_, String>(1)?)
            .or_insert(json!({"workspaceId": row.get::<_, String>(2)?, "mentions": 0, "ids": []}));
        entry["mentions"] = json!(entry["mentions"].as_u64().unwrap_or(0) + 1);
        if let Some(ids) = entry["ids"].as_array_mut().filter(|ids| ids.len() < IDS_MAX) {
            ids.push(json!(row.get::<_, String>(0)?));
        }
    }
    Ok(json!({ "tasks": tasks }))
}

pub(super) fn seen(db: &Connection, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    let ids = p["messageIds"].as_array().ok_or("messageIds must be a list.")?;
    if ids.len() > IDS_MAX {
        return Err(format!("Up to {IDS_MAX} messageIds.").into());
    }
    let mut count = 0;
    for id in ids {
        let id = id.as_str().ok_or("messageIds must be post IDs.")?;
        count += db.execute(
            "UPDATE named_posts SET seen_at=?3 WHERE message_id=?1 AND task_id=?2 AND seen_at IS NULL",
            params![id, task, now()],
        )?;
    }
    Ok(json!({ "seen": count }))
}
