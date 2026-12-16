use super::*;

pub(super) const THREAD_MESSAGES: &str = "SELECT m.id,m.seq,m.reply_to AS replyTo,m.quote_of AS quoteOf,m.anchor,m.quote_part AS quotePart,m.task_id AS taskId,m.author,m.session_id AS sessionId,
    m.recipient_id AS recipientId,m.kind,m.body,m.created_at AS createdAt,
    coalesce(m.attachments,'[]') AS attachments,h.id AS handoffId,
    h.delivery AS handoffDelivery,h.context AS handoffContext,
    i.id AS inputId,i.target AS inputTarget,i.answer_id AS inputAnswerId,
    (SELECT count(*) FROM board_deliveries d WHERE d.message_id=m.id AND d.state IN ('queued','claimed')) AS queuedCount,
    (SELECT count(*) FROM board_deliveries d WHERE d.message_id=m.id AND d.state='delivered') AS deliveredCount,
    (SELECT count(*) FROM board_deliveries d WHERE d.message_id=m.id AND d.state='uncertain') AS uncertainCount
    FROM messages m LEFT JOIN handoffs h ON h.message_id=m.id
    LEFT JOIN project_inputs i ON i.question_id=m.id";

const HANDOFFS: &str = "SELECT id,task_id AS taskId,session_id AS sessionId,run_id AS runId,
    message_id AS messageId,delivery FROM handoffs";

pub(super) fn recover_local_preparations(db: &Connection) -> Result<()> {
    // Neither path writes to a remote session before finish commits. A managed turn may already have reached its provider.
    let pending = query(
        db,
        HANDOFFS,
        "WHERE delivery='pending' AND session_id IN
        (SELECT id FROM sessions WHERE mode IN ('linked','sample'))",
        [],
    )?;
    for record in pending {
        finish(
            db,
            &json!({"id":record["id"],"delivery":"failed","detail":"Century closed while preparing the context."}),
        )?;
    }
    Ok(())
}

pub(super) fn prepare(db: &Connection, p: &Value) -> Result<Value> {
    let task_id = required(p, "taskId", 160)?;
    let session_id = required(p, "sessionId", 160)?;
    let task = by_id(db, TASKS, task_id)?;
    let session = by_id(db, SESSIONS, session_id)?;
    same_workspace(&session, field(&task, "workspaceId"))?;
    let outstanding: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM handoffs WHERE task_id=?1 AND session_id=?2 AND delivery='pending')",
        params![task_id,session_id],|r| r.get(0))?;
    if outstanding {
        return Err(
            "A handoff to this session is still awaiting confirmation. Its context is on the task."
                .into(),
        );
    }

    // Capture before writing the audit message. Later conversation and handoffs cannot change this snapshot.
    let text = context(db, task_id)?;
    let id = new_id();
    let audit = post_message(
        db,
        &json!({
            "taskId":task_id,"author":"Century","recipientId":session_id,"kind":"handoff",
            "body":format!("Handoff to {} is awaiting confirmation.",field(&session,"name"))
        }),
    )?;
    db.execute(
        "INSERT INTO handoffs(id,task_id,session_id,run_id,message_id,context,delivery,updated_at)
        VALUES(?1,?2,?3,?4,?5,?6,'pending',?7)",
        params![
            id,
            task_id,
            session_id,
            field(&session, "runId"),
            field(&audit, "id"),
            text,
            now()
        ],
    )?;
    Ok(json!({"id":id,"context":text}))
}

pub(super) fn finish(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "id", 160)?;
    let delivery = choice(
        required(p, "delivery", 24)?,
        &["sent", "copied", "sample", "failed"],
        "handoff result",
    )?;
    let handoff = by_id(db, HANDOFFS, id)?;
    if handoff["delivery"] == delivery {
        return Ok(json!({"id":id,"delivery":delivery}));
    }
    if handoff["delivery"] != "pending" {
        return Err("A different result is already recorded for this handoff.".into());
    }
    let task_id = field(&handoff, "taskId");
    let session = by_id(db, SESSIONS, field(&handoff, "sessionId"))?;
    let name = field(&session, "name");
    let description = match (delivery, field(&session, "mode")) {
        ("sent", "managed") => format!("Submitted task context to {name}."),
        ("copied", "linked") => format!("Prepared context to copy into {name}."),
        ("sample", "sample") => format!("Prepared the sample handoff for {name}."),
        ("failed", _) => {
            let reason = optional(p, "detail", 2048)?.unwrap_or("The handoff did not complete.");
            format!("Could not hand off to {name}. {reason}")
        }
        _ => return Err("This handoff result does not match the destination session.".into()),
    };
    let timestamp = now();
    if delivery != "failed" {
        if handoff["runId"] != session["runId"] {
            return Err("The handoff was prepared for an earlier run.".into());
        }
        collaboration::join(db, task_id, field(&session, "id"))?;
        db.execute(
            "UPDATE sessions SET task_id=?2,updated_at=?3 WHERE id=?1",
            params![field(&session, "id"), task_id, timestamp],
        )?;
    }
    db.execute(
        "UPDATE handoffs SET delivery=?2,updated_at=?3 WHERE id=?1",
        params![id, delivery, timestamp],
    )?;
    db.execute(
        "UPDATE messages SET body=?2 WHERE id=?1",
        params![field(&handoff, "messageId"), description],
    )?;
    if delivery != "failed" {
        // A listener can advance its cursor while a pending audit is hidden. Publish it at a new sequence.
        db.execute(
            "UPDATE messages SET seq=(SELECT max(seq)+1 FROM messages) WHERE id=?1",
            [field(&handoff, "messageId")],
        )?;
    }
    db.execute(
        "UPDATE tasks SET updated_at=?2 WHERE id=?1",
        params![task_id, timestamp],
    )?;
    Ok(json!({"id":id,"delivery":delivery}))
}
