//! Conversational comments have no answer, approval or turn-taking side effects.
use super::*;
mod anchor;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    if !db
        .prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name='quote_of'")?
        .exists([])?
    {
        // Keep a dangling ID for unavailable originals. Rendering always checks the task.
        db.execute("ALTER TABLE messages ADD COLUMN quote_of TEXT", [])?;
    }
    if !db.prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name='quote_part'")?.exists([])? {
        db.execute("ALTER TABLE messages ADD COLUMN quote_part INTEGER NOT NULL DEFAULT 0", [])?;
    }
    if !db.prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name='anchor'")?.exists([])? {
        db.execute("ALTER TABLE messages ADD COLUMN anchor TEXT", [])?;
    }
    db.execute_batch("CREATE TABLE IF NOT EXISTS anchor_support (
        task_id TEXT NOT NULL, session_id TEXT NOT NULL, PRIMARY KEY(task_id,session_id),
        FOREIGN KEY(task_id,session_id) REFERENCES team_links(task_id,session_id) ON DELETE CASCADE
    );")?;
    db.execute_batch("CREATE INDEX IF NOT EXISTS message_quotes ON messages(task_id,quote_of);
        CREATE TABLE IF NOT EXISTS quote_support (
            task_id TEXT NOT NULL, session_id TEXT NOT NULL, PRIMARY KEY(task_id,session_id),
            FOREIGN KEY(task_id,session_id) REFERENCES team_links(task_id,session_id) ON DELETE CASCADE
        );")?;
    Ok(())
}

// Resolve only the immediate original outside this page. Never persist a copy or
// return a post from another task, even if a message was moved after quoting.
pub(super) fn preview_older(db: &Connection, task: &str, rows: &mut [Value]) -> Result<()> {
    let visible: std::collections::HashSet<_> =
        rows.iter().map(|r| field(r, "id").to_owned()).collect();
    for row in rows {
        let Some(id) = row["quoteOf"].as_str().or_else(|| row["replyTo"].as_str()) else {
            continue;
        };
        if visible.contains(id) {
            continue;
        }
        let mut parent = query(
            db,
            "SELECT id,author,body,attachments,task_id AS taskId FROM messages",
            "WHERE id=?1 AND task_id=?2",
            params![id, task],
        )?;
        space_channels::overlay(db, &mut parent)?;
        turns::annotate(&mut parent);
        if let Some(mut preview) = parent.pop() {
            let text: String = field(&preview, "body")
                .lines()
                .next()
                .unwrap_or_default()
                .chars()
                .take(150)
                .collect();
            preview["body"] = json!(text);
            if row["anchor"].is_null() || preview["deleted"] == true {
                preview.as_object_mut().unwrap().remove("attachments");
            }
            preview.as_object_mut().unwrap().remove("route");
            row["quotePreview"] = preview;
        }
    }
    Ok(())
}

fn parent(db: &Connection, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    let target = required(p, "quoteOf", 160)?;
    if !p["replyTo"].is_null() || optional(p, "kind", 24)?.unwrap_or("note") != "note" {
        return Err("A quoted comment must be a note without replyTo.".into());
    }
    let body = p["body"].as_str().unwrap_or_default();
    if agent_prompts::is_marker(body)
        || turns::route_of(body).is_some()
        || turns::turn_of(body).is_some()
    {
        return Err("A comment cannot carry an action or routing marker.".into());
    }
    let original = by_id(db, MESSAGES, target)?;
    if original["taskId"] != task
        || db
            .prepare(
                "SELECT 1 FROM local_message_meta WHERE message_id=?1 AND deleted_at IS NOT NULL",
            )?
            .exists([target])?
    {
        return Err("Message unavailable.".into());
    }
    Ok(original)
}

pub(super) fn validate<'a>(db: &Connection, p: &'a Value, id: &str) -> Result<Option<&'a str>> {
    if p["quoteOf"].is_null() {
        if !p["anchor"].is_null() { return Err("A comment anchor requires a quote.".into()); }
        return Ok(None);
    }
    let original = parent(db, p)?;
    anchor::validate(db, &original, &p["anchor"])?;
    let target = required(p, "quoteOf", 160)?;
    if target == id
        || (original["recipientId"].is_string() && original["recipientId"] != p["recipientId"])
    {
        return Err("Invalid quote target or recipient.".into());
    }
    if let Some(sender) = p["sessionId"].as_str() {
        if original["recipientId"].is_string()
            && original["recipientId"] != sender
            && original["sessionId"] != sender
        {
            return Err("This message belongs to another recipient.".into());
        }
    }
    Ok(Some(target))
}

// Save the consented excerpt and its quote in the caller's single transaction.
// The client reserves the parent UUID once per draft. A lost response cannot
// create a second excerpt, and a rejected quote rolls back both inserts.
fn excerpt(db: &Connection, p: &Value) -> Result<Option<Value>> {
    let id = required(p, "quoteOf", 64)?;
    Uuid::parse_str(id)?;
    let task = required(p, "taskId", 160)?;
    let file = required(p, "excerptId", 64)?;
    if p["anchor"].is_null() || !p["anchor"]["attachmentId"].is_null() ||
       ["sessionId","recipientId","replyTo","attachments"].iter().any(|k| !p[*k].is_null()) ||
       p["kind"] != "note" {
        return Err("Invalid excerpt comment.".into());
    }
    message_body(p)?;
    if let Some(prior) = query(db, MESSAGES, "WHERE id=?1", [id])?.first() {
        if prior["quotePart"] == true && prior["taskId"] == task && prior["sessionId"].is_null() && prior["attachments"][0]["id"] == file {
            let saved = query(db, MESSAGES, "WHERE task_id=?1 AND quote_of=?2 AND session_id IS NULL AND anchor IS NOT NULL", params![task,id])?;
            if let Some(row) = saved.into_iter().find(|m| m["anchor"] == p["anchor"]) {
                return Ok(Some(row));
            }
        }
        return Err("Conflicting excerpt ID.".into());
    }
    // Consume the one-shot receipt issued by attachment.add after checking actual bytes.
    let mime = if p["anchor"]["kind"] == "image" { "image/png" } else { "text/plain" };
    if db.execute("DELETE FROM staged_excerpts WHERE task_id=?1 AND id=?2 AND post_id=?3
        AND EXISTS (SELECT 1 FROM chat_attachments f WHERE f.task_id=?1 AND f.id=?2 AND f.mime=?4
            AND f.remote=0 AND f.size<=CASE WHEN f.mime='image/png' THEN 524288 ELSE 131072 END)
        AND NOT EXISTS (SELECT 1 FROM messages m,json_each(m.attachments) a
            WHERE m.task_id=?1 AND json_extract(a.value,'$.id')=?2)",
        params![task,file,id,mime])? != 1 {
        return Err("A fresh, unposted excerpt is required.".into());
    }
    save_message_with_id(db, &json!({"taskId":task,"quotePart":true,"kind":"note","body":"","attachments":[file]}), id)?;
    Ok(None)
}

pub(super) fn post(db: &Connection, p: &Value) -> Result<Value> {
    if !p["excerptId"].is_null() {
        if let Some(saved) = excerpt(db,p)? { return Ok(saved); }
    }
    let original = parent(db, p)?;
    let task = field(&original, "taskId");
    if !p["anchor"].is_null() && db.prepare("SELECT 1 FROM room_grants WHERE task_id=?1 UNION ALL SELECT 1 FROM team_links l WHERE task_id=?1 AND NOT EXISTS
        (SELECT 1 FROM anchor_support s WHERE s.task_id=l.task_id AND s.session_id=l.session_id)")?.exists([task])? {
        return Err("This room has not confirmed support for anchored comments.".into());
    }
    if db
        .prepare(
            "SELECT 1 FROM team_links l WHERE task_id=?1 AND NOT EXISTS
        (SELECT 1 FROM quote_support s WHERE s.task_id=l.task_id AND s.session_id=l.session_id)",
        )?
        .exists([task])?
    {
        return Err(
            "This room has not confirmed support for quoted replies. Your draft is saved.".into(),
        );
    }
    let mut comment = p.clone();
    let root = turns::root_of(db, field(&original, "id"))?;
    let thread = turns::threads(db, task)?.remove(&root);
    // Never fall back to a broadcast. Preserve a directed recipient across nested quotes.
    let to = original["recipientId"]
        .as_str()
        .or_else(|| thread.as_ref()?.owner.as_deref())
        .or_else(|| original["sessionId"].as_str())
        .or_else(|| thread.as_ref()?.addressees.first().map(String::as_str));
    if optional(p, "recipientId", 160)?.is_some_and(|id| Some(id) != to) {
        return Err("Cannot change the audience of a quoted comment.".into());
    }
    if let Some(sender) = optional(p, "sessionId", 160)? {
        if !db
            .prepare("SELECT 1 FROM task_participants WHERE task_id=?1 AND session_id=?2")?
            .exists(params![task, sender])?
        {
            return Err("Join this task before commenting.".into());
        }
    } else {
        space_channels::ensure_post_reaches_room(db, task, to)?;
    }
    comment["recipientId"] = json!(to);
    let saved = save_message(db, &comment)?;
    collaboration::route(db, &saved, None)?;
    Ok(saved)
}
