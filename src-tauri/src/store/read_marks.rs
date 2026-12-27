//! Per-device read marks for conversations (W2 notifications): unread and @mention counts for
//! the Space sidebar, the "New messages" divider and mark-as-read on view.
//!
//! A mark is the highest message `seq` this device has seen in a task's conversation. It lives in
//! this device's board database only, so two computers keep their own unread state. A task seen
//! for the first time starts read up to its latest post: joining a channel never shows its whole
//! history as unread. Your own posts (no session, author "You") and Century's own notes never
//! count; posts by agents and by people on other devices (a proxy session, or a Space relay post
//! authored "You · <device>") do.
//!
//! - `unread.counts {names:[..], taskIds?:[..]}` → `{tasks:{taskId:{unread,mentions,readSeq,lastSeq,firstUnreadSeq}}}`
//! - `unread.mark {taskId, seq?}` → `{taskId, readSeq}`; marks only move forward.
use super::{by_id, now, required, Result, TASKS};
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Map, Value};

const NAMES_MAX: usize = 8;
const NAME_LIMIT: usize = 80;
const TASKS_MAX: usize = 500;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS read_marks(
            task_id TEXT PRIMARY KEY,
            seq INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );",
    )?;
    Ok(())
}

/// The names that mean "you" in a post (`@You`, your profile name), as one regex. Same shape as
/// the UI's mention highlight (ui/views.js): `@Name` not preceded by a word character or `@`, and
/// not followed by a word character; case-sensitive.
pub(super) fn mention_pattern(p: &Value) -> Result<Option<Regex>> {
    let names = match &p["names"] {
        Value::Null => Vec::new(),
        Value::Array(list) => list.iter().map(|v| v.as_str().ok_or("names must be text.")).collect::<std::result::Result<Vec<_>, _>>()?,
        _ => return Err("names must be a list.".into()),
    };
    if names.len() > NAMES_MAX {
        return Err(format!("Up to {NAMES_MAX} names.").into());
    }
    let mut names: Vec<&str> = names.into_iter().map(str::trim).filter(|n| !n.is_empty()).collect();
    if names.iter().any(|n| n.chars().count() > NAME_LIMIT || n.contains('\0')) {
        return Err(format!("Each name must contain up to {NAME_LIMIT} characters.").into());
    }
    if names.is_empty() {
        return Ok(None);
    }
    names.sort_by_key(|n| std::cmp::Reverse(n.len()));
    names.dedup();
    let alternatives = names.iter().map(|n| regex::escape(n)).collect::<Vec<_>>().join("|");
    Ok(Some(Regex::new(&format!(r"(?:^|[^\w@])@(?:{alternatives})(?:$|[^\w])"))?))
}

/// True when `body` mentions you outside code.
pub(super) fn mentions(body: &str, pattern: &Regex) -> bool {
    let mut text = String::with_capacity(body.len());
    for (i, block) in body.split("```").enumerate() {
        if i % 2 == 0 {
            for (j, span) in block.split('`').enumerate() {
                text.push_str(if j % 2 == 0 { span } else { " " });
            }
        }
        text.push(' ');
    }
    pattern.is_match(&text)
}

fn task_ids(db: &Connection, p: &Value) -> Result<Vec<String>> {
    match &p["taskIds"] {
        Value::Null => {
            let mut statement = db.prepare_cached("SELECT DISTINCT task_id FROM messages")?;
            let rows = statement.query_map([], |r| r.get::<_, String>(0))?;
            Ok(rows.collect::<rusqlite::Result<_>>()?)
        }
        Value::Array(list) if list.len() <= TASKS_MAX => list
            .iter()
            .map(|v| v.as_str().filter(|s| s.len() <= 160).map(str::to_owned).ok_or_else(|| "taskIds must be task IDs.".into()))
            .collect(),
        Value::Array(_) => Err(format!("Up to {TASKS_MAX} taskIds.").into()),
        _ => Err("taskIds must be a list.".into()),
    }
}

/// Starts a task read up to its latest post the first time it is seen. No-op for unknown tasks.
fn ensure_mark(db: &Connection, task: &str) -> Result<()> {
    db.execute(
        "INSERT OR IGNORE INTO read_marks(task_id,seq,updated_at)
         SELECT id,coalesce((SELECT max(seq) FROM messages WHERE task_id=tasks.id),0),?2 FROM tasks WHERE id=?1",
        params![task, now()],
    )?;
    Ok(())
}

pub(super) fn counts(db: &Connection, p: &Value) -> Result<Value> {
    let pattern = mention_pattern(p)?;
    let mut out = Map::new();
    for task in task_ids(db, p)? {
        ensure_mark(db, &task)?;
        let Some(read) = db
            .query_row("SELECT seq FROM read_marks WHERE task_id=?1", [&task], |r| r.get::<_, i64>(0))
            .optional()?
        else {
            continue;
        };
        let last: i64 = db.query_row(
            "SELECT coalesce(max(seq),0) FROM messages WHERE task_id=?1",
            [&task],
            |r| r.get(0),
        )?;
        let mut statement = db.prepare_cached(
            "SELECT seq,body FROM messages WHERE task_id=?1 AND seq>?2
             AND (session_id IS NOT NULL OR author NOT IN ('You','Century')) ORDER BY seq",
        )?;
        let rows = statement
            .query_map(params![task, read], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        let mentioned = pattern
            .as_ref()
            .map_or(0, |re| rows.iter().filter(|(_, body)| mentions(body, re)).count());
        out.insert(
            task,
            json!({
                "unread": rows.len(), "mentions": mentioned, "readSeq": read, "lastSeq": last,
                "firstUnreadSeq": rows.first().map(|(seq, _)| *seq),
            }),
        );
    }
    Ok(json!({ "tasks": out }))
}

pub(super) fn mark(db: &Connection, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    by_id(db, TASKS, task)?;
    let last: i64 = db.query_row(
        "SELECT coalesce(max(seq),0) FROM messages WHERE task_id=?1",
        [task],
        |r| r.get(0),
    )?;
    let seq = match &p["seq"] {
        Value::Null => last,
        value => value.as_i64().filter(|n| *n >= 0).ok_or("seq must be a whole number.")?.min(last),
    };
    db.execute(
        "INSERT INTO read_marks(task_id,seq,updated_at) VALUES(?1,?2,?3)
         ON CONFLICT(task_id) DO UPDATE SET seq=max(seq,excluded.seq),updated_at=excluded.updated_at",
        params![task, seq, now()],
    )?;
    let read: i64 = db.query_row("SELECT seq FROM read_marks WHERE task_id=?1", [task], |r| r.get(0))?;
    Ok(json!({"taskId": task, "readSeq": read}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_mention_matches_names_outside_code_only() {
        let re = mention_pattern(&json!({"names":["You","KJ","KJ Jang"]})).unwrap().unwrap();
        assert!(mentions("@KJ can you check?", &re));
        assert!(mentions("thanks (@You)", &re));
        assert!(mentions("ping @KJ Jang", &re));
        assert!(!mentions("@KJx is someone else", &re));
        assert!(!mentions("mail kj@KJ.dev", &re), "an e-mail address is not a mention");
        assert!(!mentions("run `@KJ test`", &re));
        assert!(!mentions("```\n@You\n```", &re));
        assert!(!mentions("@kj lower case", &re), "case-sensitive like the UI highlight");
        assert!(mention_pattern(&json!({})).unwrap().is_none());
        assert!(mention_pattern(&json!({"names":["  "]})).unwrap().is_none());
        assert!(mention_pattern(&json!({"names":"KJ"})).is_err());
        assert!(mention_pattern(&json!({"names":[1]})).is_err());
        assert!(mention_pattern(&json!({"names":["a","b","c","d","e","f","g","h","i"]})).is_err());
        assert!(mention_pattern(&json!({"names":["x".repeat(81)]})).is_err());
        let special = mention_pattern(&json!({"names":["K.J (lead)"]})).unwrap().unwrap();
        assert!(mentions("hi @K.J (lead) ok", &special));
        assert!(!mentions("hi @KxJ (lead)", &special), "names are literal, not patterns");
    }
}
