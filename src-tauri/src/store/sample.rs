use super::*;

pub(super) fn seed(db: &Connection) -> Result<()> {
    let t = now();
    db.execute("INSERT INTO workspaces(id,name,path,sample) VALUES('sample','Retry Lab','sample://retry-lab',1)",[])?;
    let tasks = [
        (
            "sample-retry",
            "Stabilize the retry loop",
            "Reuse one job ID across retries when an acknowledgement gets lost.",
            "in_progress",
            4,
        ),
        (
            "sample-duplicates",
            "Test duplicate submissions",
            "Show that two attempts after a lost reply leave one queued job.",
            "in_progress",
            2,
        ),
        (
            "sample-importer",
            "Review the batch importer",
            "Check whether the batch importer creates a new ID on each retry.",
            "open",
            15,
        ),
        (
            "sample-docs",
            "Document the retry contract",
            "Review the note explaining when callers choose the job ID.",
            "review",
            19,
        ),
        (
            "sample-fixture",
            "Capture the lost-reply fixture",
            "Keep a test fixture that accepts a job and drops the first reply.",
            "done",
            35,
        ),
    ];
    for (id, title, goal, stage, age) in tasks {
        db.execute("INSERT INTO tasks(id,workspace_id,title,goal,stage,updated_at) VALUES(?1,'sample',?2,?3,?4,?5)",
            params![id,title,goal,stage,t-age*60_000])?;
    }
    let sessions = [
        (
            "sample-implementation",
            "Claude · Implementation",
            "Claude",
            "working",
            "sample-run-implementation",
            "sample-retry",
            4,
        ),
        (
            "sample-tests",
            "Codex · Queue tests",
            "Codex",
            "waiting",
            "sample-run-tests",
            "sample-duplicates",
            1,
        ),
        (
            "sample-review",
            "Grok · Review",
            "Grok",
            "review",
            "sample-run-review",
            "sample-docs",
            6,
        ),
    ];
    for (id, name, provider, status, run, task, age) in sessions {
        db.execute("INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,task_id,locator,updated_at)
            VALUES(?1,'sample',?2,?3,'sample',?4,?5,?6,'',?7)",params![id,name,provider,status,run,task,t-age*60_000])?;
    }
    let messages = [
        ("sample-fixture","sample-tests",None,"result","The sample fixture can now accept a job and drop the first acknowledgement.",35),
        ("sample-docs","sample-review",None,"note","The draft contract says the caller picks the job ID once. The regression test is the remaining reference.",19),
        ("sample-retry","sample-implementation",Some("sample-tests"),"question","I’m editing src/jobs/retry.rs. If the queue accepts my job but I never get the reply, what happens when I send it again?",12),
        ("sample-retry","sample-tests",Some("sample-implementation"),"reference","The consumer deduplicates by job ID. The current loop creates a new ID on each attempt, so the second attempt can enqueue the same work again.",9),
        ("sample-duplicates","sample-tests",Some("sample-implementation"),"result","Before the edit, the lost-reply fixture recorded 2 attempts and 2 different jobs.",8),
        ("sample-retry","sample-implementation",Some("sample-tests"),"decision","I moved ID creation outside the loop in src/jobs/retry.rs. Please run the lost-reply test against this checkout.",4),
        ("sample-importer","sample-implementation",Some("sample-review"),"question","Does the batch importer choose its ID inside the retry loop too?",3),
    ];
    for (task, session, recipient, kind, body, age) in messages {
        db.execute(
            "INSERT INTO messages(id,task_id,author,session_id,recipient_id,kind,body,created_at)
            SELECT ?1,?2,name,id,?4,?5,?6,?7 FROM sessions WHERE id=?3",
            params![
                new_id(),
                task,
                session,
                recipient,
                kind,
                body,
                t - age * 60_000
            ],
        )?;
    }
    db.execute("INSERT INTO requests(id,session_id,run_id,provider_key,label,detail,status,created_at)
        VALUES('sample-approval','sample-tests','sample-run-tests','sample-lost-reply','Run the lost-reply test',
        'cargo test lost_reply_keeps_one_job
Check that retrying a lost acknowledgement leaves one queued job.
Working folder: sample://retry-lab','pending',?1)",[t-60_000])?;
    add_log(db,"sample-implementation","agent","I moved job ID creation outside the retry loop. Codex can run the regression against our shared files.",t-4*60_000)?;
    add_log(db,"sample-tests","agent","The original loop queued two jobs after a lost acknowledgement. The updated loop is ready for the same test.",t-2*60_000)?;
    add_log(
        db,
        "sample-tests",
        "system",
        "Sample approval requested for cargo test lost_reply_keeps_one_job.",
        t - 60_000,
    )?;
    add_log(
        db,
        "sample-review",
        "agent",
        "The retry contract is ready to review. The batch importer is the next open question.",
        t - 6 * 60_000,
    )?;
    Ok(())
}

pub(super) fn upgrade_conversation(db: &Connection) -> Result<()> {
    let sessions = [
        (
            "sample-implementation",
            "Claude · Implementation",
            "Claude 1",
            "sample-retry",
        ),
        (
            "sample-tests",
            "Codex · Queue tests",
            "Codex 1",
            "sample-duplicates",
        ),
        ("sample-review", "Grok · Review", "Grok 1", "sample-docs"),
    ];
    for (id, old, name, focus) in sessions {
        db.execute("UPDATE sessions SET name=?2 WHERE id=?1 AND workspace_id='sample' AND mode='sample' AND name=?3",
            params![id,name,old])?;
        let moved=db.execute("UPDATE sessions SET task_id='sample-retry' WHERE id=?1 AND workspace_id='sample' AND mode='sample'
            AND task_id=?2 AND NOT EXISTS (SELECT 1 FROM handoffs WHERE session_id=?1 AND task_id=?2 AND delivery IN ('sent','copied','sample'))",
            params![id,focus])?;
        if moved > 0 && focus != "sample-retry" {
            db.execute(
                "DELETE FROM task_participants WHERE task_id=?1 AND session_id=?2",
                params![focus, id],
            )?;
        }
        db.execute("INSERT OR IGNORE INTO task_participants(task_id,session_id) SELECT t.id,s.id FROM tasks t JOIN sessions s
            ON s.workspace_id=t.workspace_id WHERE t.id='sample-retry' AND t.workspace_id='sample' AND s.id=?1 AND s.mode='sample'",[id])?;
    }
    // Early builds generated IDs for seed messages. Match the first exact baseline on its original card;
    // subsequent posts from the same person keep the name and text that were recorded at the time.
    let originals=[
        ("sample-fixture","sample-tests","Codex · Queue tests","result","The sample fixture can now accept a job and drop the first acknowledgement."),
        ("sample-docs","sample-review","Grok · Review","note","The draft contract says the caller picks the job ID once. The regression test is the remaining reference."),
        ("sample-retry","sample-implementation","Claude · Implementation","question","I’m editing src/jobs/retry.rs. If the queue accepts my job but I never get the reply, what happens when I send it again?"),
        ("sample-retry","sample-tests","Codex · Queue tests","reference","The consumer deduplicates by job ID. The current loop creates a new ID on each attempt, so the second attempt can enqueue the same work again."),
        ("sample-duplicates","sample-tests","Codex · Queue tests","result","Before the edit, the lost-reply fixture recorded 2 attempts and 2 different jobs."),
        ("sample-retry","sample-implementation","Claude · Implementation","decision","I moved ID creation outside the loop in src/jobs/retry.rs. Please run the lost-reply test against this checkout."),
        ("sample-importer","sample-implementation","Claude · Implementation","question","Does the batch importer choose its ID inside the retry loop too?"),
    ];
    let mut first_question = None;
    for (task, sender, old, kind, body) in originals {
        let original:Option<String>=db.query_row("SELECT m.id FROM messages m JOIN sessions s ON s.id=m.session_id
            JOIN tasks t ON t.id=m.task_id WHERE m.task_id=?1 AND m.session_id=?2 AND m.author=?3 AND m.kind=?4 AND m.body=?5
            AND s.workspace_id='sample' AND s.mode='sample' AND t.workspace_id='sample' ORDER BY m.seq LIMIT 1",
            params![task,sender,old,kind,body],|r|r.get(0)).optional()?;
        if let Some(id) = original {
            db.execute(
                "UPDATE messages SET author=(SELECT name FROM sessions WHERE id=?2) WHERE id=?1",
                params![id, sender],
            )?;
            if task == "sample-retry" && kind == "question" {
                first_question = Some(id.clone());
            }
            if task == "sample-retry" && kind == "reference" {
                if let Some(q) = &first_question {
                    db.execute(
                        "UPDATE messages SET kind='reply',reply_to=?2 WHERE id=?1",
                        params![id, q],
                    )?;
                }
            }
        }
    }
    db.execute("UPDATE requests SET detail='cargo test lost_reply_keeps_one_job' WHERE id='sample-approval'
        AND session_id='sample-tests' AND detail='Codex · Queue tests wants to run cargo test lost_reply_keeps_one_job in the sample checkout.'",[])?;
    let conversation=[
        ("sample-check-insert","sample-review","sample-implementation","question",None,
            "I can see two sends in src/jobs/retry.rs. Which part of the queue tells us whether we actually stored two jobs?",1),
        ("sample-explain-insert","sample-implementation","sample-review","reply",Some("sample-check-insert"),
            "Count the consumer inserts after its ID check. The caller can send twice even when the queue correctly keeps a single job.",2),
        ("sample-ask-trace","sample-tests","sample-review","question",None,
            "What did your trace show before we moved the ID? I want to compare the same two attempts in our next run.",3),
        ("sample-trace-reply","sample-review","sample-tests","reply",Some("sample-ask-trace"),
            "I saw two accepted IDs for one logical job. Drop the first acknowledgement again and compare the number of stored IDs after the retry.",4),
    ];
    let time: i64 = db.query_row(
        "SELECT coalesce(max(created_at),?1) FROM messages WHERE task_id='sample-retry'",
        [now()],
        |r| r.get(0),
    )?;
    for (id, sender, recipient, kind, parent, body, order) in conversation {
        db.execute("INSERT OR IGNORE INTO messages(id,task_id,author,session_id,recipient_id,kind,reply_to,body,created_at)
            SELECT ?1,t.id,s.name,s.id,r.id,?4,?5,?6,?7 FROM tasks t JOIN sessions s ON s.workspace_id=t.workspace_id AND s.id=?2
            JOIN sessions r ON r.workspace_id=t.workspace_id AND r.id=?3 WHERE t.id='sample-retry' AND t.workspace_id='sample'
            AND s.mode='sample' AND r.mode='sample' AND (?5 IS NULL OR EXISTS (SELECT 1 FROM messages WHERE id=?5 AND task_id=t.id AND kind='question'))",
            params![id,sender,recipient,kind,parent,body,time+order])?;
    }
    Ok(())
}

pub(super) fn answer(db: &Connection, p: &Value) -> Result<Value> {
    let allow = p
        .get("allow")
        .and_then(Value::as_bool)
        .ok_or("Choose approve or decline.")?;
    let request = bound_request(db, p)?;
    let session = by_id(db, SESSIONS, field(&request, "sessionId"))?;
    if session["mode"] != "sample" {
        return Err("This approval belongs to a live provider.".into());
    }
    begin_request(db, p)?;
    resolve_request(db, &session, field(&request, "providerKey"))?;
    let session_id = field(&session, "id");
    let t = now();
    let body = if allow {
        "Sample test passed. Two attempts used the same job ID and left exactly one job in the queue."
    } else {
        "Sample test skipped. The request to run the lost-reply test was declined."
    };
    add_log(db, session_id, "system", body, t)?;
    let task = if request["id"] == "sample-approval" {
        Some("sample-retry")
    } else {
        session["taskId"].as_str()
    };
    if let Some(task) = task {
        post_message(
            db,
            &json!({"taskId":task,"sessionId":session_id,"kind":"result","body":body}),
        )?;
    }
    if !has_open_requests(db, session_id, field(&session, "runId"))? {
        db.execute(
            "UPDATE sessions SET status=?2,updated_at=?3 WHERE id=?1",
            params![session_id, if allow { "review" } else { "ready" }, t],
        )?;
    }
    Ok(Value::Bool(true))
}
