use super::*;

pub(super) const STAGES: &str =
    "SELECT workspace_id AS workspaceId,stage,label,position,done FROM project_stages";
pub(super) const IDEAS: &str = "SELECT id,title,created_at AS createdAt FROM ideas";
pub(super) const INPUTS: &str = "SELECT id,workspace_id AS workspaceId,task_id AS taskId,
    session_id AS sessionId,run_id AS runId,target,label,question_id AS questionId,created_at AS createdAt
    FROM project_inputs";

pub(super) fn install_stages(
    db: &Connection,
    workspace: &str,
    stages: Option<&Value>,
) -> Result<()> {
    let labels = stages
        .filter(|v| !v.is_null())
        .map(|v| v.as_array().ok_or("stages must be a list of stage names."))
        .transpose()?;
    let mut insert = db.prepare_cached(
        "INSERT INTO project_stages(workspace_id,stage,label,position,done)
        VALUES(?1,?2,?3,?4,?5)",
    )?;
    let Some(labels) = labels.filter(|v| !v.is_empty()) else {
        for (index, (id, label)) in [
            ("open", "Open"),
            ("in_progress", "In progress"),
            ("review", "In review"),
            ("done", "Done"),
        ]
        .into_iter()
        .enumerate()
        {
            insert.execute(params![workspace, id, label, index as i64, id == "done"])?;
        }
        return Ok(());
    };
    if labels.len() > 32 {
        return Err("A project can have up to 32 stages.".into());
    }
    let mut seen = std::collections::HashSet::new();
    for (position, value) in labels.iter().enumerate() {
        let label = value
            .as_str()
            .ok_or("Each stage must have a text name.")?
            .trim();
        if label.is_empty() || label.chars().count() > 80 || label.contains('\0') {
            return Err(
                "Stage names must contain between 1 and 80 characters of plain text.".into(),
            );
        }
        if !seen.insert(label.to_lowercase()) {
            return Err("Give each stage a distinct name.".into());
        }
        insert.execute(params![
            workspace,
            new_id(),
            label,
            position as i64,
            position + 1 == labels.len()
        ])?;
    }
    Ok(())
}

pub(super) fn task_stage(
    db: &Connection,
    workspace: &str,
    selected: Option<&str>,
) -> Result<String> {
    db.query_row(
        "SELECT stage FROM project_stages WHERE workspace_id=?1 AND (?2 IS NULL OR stage=?2)
        ORDER BY position LIMIT 1",
        params![workspace, selected],
        |r| r.get(0),
    )
    .optional()?
    .ok_or_else(|| "Choose a stage in this project.".into())
}

fn workspace_with_path(db: &Connection, path: &str) -> Result<Option<String>> {
    Ok(db
        .query_row("SELECT id FROM workspaces WHERE path=?1", [path], |r| {
            r.get(0)
        })
        .optional()?)
}

pub(super) fn create(db: &Connection, p: &Value, open_existing: bool) -> Result<Value> {
    let name = required(p, "name", 120)?;
    let path = if open_existing {
        Some(workspace_path(required(p, "path", 32768)?)?)
    } else {
        optional(p, "path", 32768)?
            .map(workspace_path)
            .transpose()?
    };
    if let Some(path) = &path {
        if let Some(id) = workspace_with_path(db, path)? {
            if open_existing {
                return by_id(db, WORKSPACES, &id);
            }
            return Err("This folder already belongs to another project.".into());
        }
    }
    let id = new_id();
    db.execute(
        "INSERT INTO workspaces(id,name,path,sample) VALUES(?1,?2,?3,0)",
        params![id, name, path],
    )?;
    install_stages(db, &id, p.get("stages"))?;
    by_id(db, WORKSPACES, &id)
}

pub(super) fn attach(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "workspaceId", 160)?;
    let workspace = by_id(db, WORKSPACES, id)?;
    if workspace["sample"] == true {
        return Err("The sample project uses its own demonstration data.".into());
    }
    let path = workspace_path(required(p, "path", 32768)?)?;
    if let Some(owner) = workspace_with_path(db, &path)? {
        if owner == id {
            return Ok(workspace);
        }
        return Err("This folder already belongs to another project.".into());
    }
    // Batch 1 S3: Locate… re-points a project whose folder is gone from disk.
    let gone = !Path::new(workspace["path"].as_str().unwrap_or("")).is_dir();
    if workspace["folderless"] != true && !gone {
        return Err("This project already has an attached folder.".into());
    }
    db.execute(
        "UPDATE workspaces SET path=?2 WHERE id=?1",
        params![id, path],
    )?;
    by_id(db, WORKSPACES, id)
}

pub(super) fn capture(db: &Connection, p: &Value) -> Result<Value> {
    let title = required(p, "title", 240)?;
    let id = new_id();
    db.execute(
        "INSERT INTO ideas(id,title,created_at) VALUES(?1,?2,?3)",
        params![id, title, now()],
    )?;
    by_id(db, IDEAS, &id)
}

pub(super) fn assign(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "id", 160)?;
    let workspace = required(p, "workspaceId", 160)?;
    let (title, assigned): (String, Option<String>) = db
        .query_row(
            "SELECT title,assigned_task_id FROM ideas WHERE id=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or("This idea no longer exists.")?;
    if let Some(task) = assigned {
        let task = by_id(db, TASKS, &task)?;
        if task["workspaceId"] == workspace {
            return Ok(task);
        }
        return Err("This idea was already assigned to a different project.".into());
    }
    let task = create_task(db, &json!({"workspaceId":workspace,"title":title}))?;
    db.execute(
        "UPDATE ideas SET assigned_task_id=?2 WHERE id=?1",
        params![id, field(&task, "id")],
    )?;
    Ok(task)
}

pub(super) fn create_input(db: &Connection, p: &Value) -> Result<Value> {
    let task = by_id(db, TASKS, required(p, "taskId", 160)?)?;
    let workspace = field(&task, "workspaceId");
    let session = by_id(db, SESSIONS, required(p, "sessionId", 160)?)?;
    same_workspace(&session, workspace)?;
    let run = field(&session, "runId");
    if optional(p, "runId", 160)?.is_some_and(|requested| requested != run) {
        return Err("This question belongs to a different session run.".into());
    }
    let label = required(p, "label", 4096)?;
    let target = required(p, "target", 160)?;
    let target = if target.eq_ignore_ascii_case("you") {
        "you"
    } else {
        target
    };
    // An input is addressed to the owner or to a named external party. Posting its
    // question on the card must not call every participating agent into a new turn.
    let question = save_message(
        db,
        &json!({"taskId":task["id"],"sessionId":session["id"],
        "kind":"question","body":label}),
    )?;
    let id = new_id();
    db.execute("INSERT INTO project_inputs(id,workspace_id,task_id,session_id,run_id,target,label,question_id,created_at)
        VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)",params![id,workspace,field(&task,"id"),field(&session,"id"),run,
            target,label,field(&question,"id"),question["createdAt"].as_i64()])?;
    by_id(db, INPUTS, &id)
}

/// KJ's real use: the owner answered an agent's question for him by writing to the agent (not
/// with Reply on the question), or the agent went on after the owner spoke. Either way the
/// question is no longer waiting on the owner: its newest open owner question on that card takes
/// the owner's post as its answer (chip, Needs you, status line and counts follow).
///
/// - A post by a person addressed to the agent, or replying to one of its posts, answers it.
/// - A post by the agent after a person posted on the card (after the question) answers it with
///   that person's first such post.
pub(super) fn settle_inputs(db: &Connection, message: &Value) -> Result<()> {
    let body = message["body"].as_str().unwrap_or("");
    if crate::prompts::marker(body).is_some()
        || crate::memory::suggestion(body).is_some()
        || body.contains(&format!("\n```{}\n", crate::prompts::ASK_ANSWER_FENCE))
        || body.contains(&format!("\n```{}\n", crate::setup_propose::SETUP_ANSWER_FENCE))
        || body.contains(&format!("\n```{}\n", crate::card_proposals::FENCE))
        || body.contains(&format!("\n```{}\n", crate::run_request::FENCE))
    {
        return Ok(());
    }
    let task = field(message, "taskId");
    let seq = message["seq"].as_i64().unwrap_or(0);
    let (agent, answer) = match message["sessionId"].as_str() {
        None => {
            let replied: Option<String> = match message["replyTo"].as_str() {
                Some(parent) => db.query_row("SELECT session_id FROM messages WHERE id=?1", [parent], |r| r.get(0)).optional()?.flatten(),
                None => None,
            };
            match message["recipientId"].as_str().map(str::to_owned).or(replied) {
                Some(agent) => (agent, field(message, "id").to_owned()),
                None => return Ok(()),
            }
        }
        Some(agent) => {
            let first: Option<String> = db.query_row(
                "SELECT m.id FROM messages m WHERE m.task_id=?1 AND m.session_id IS NULL AND m.quote_of IS NULL AND m.seq<?3 AND m.seq>(
                   SELECT max(q.seq) FROM project_inputs i JOIN messages q ON q.id=i.question_id
                   WHERE i.task_id=?1 AND i.session_id=?2 AND i.target='you' AND i.answer_id IS NULL)
                 AND m.quote_part=0
                 AND m.body NOT LIKE '%century-answer: {%'
                 AND m.body NOT LIKE '%```century-answers%'
                 AND m.body NOT LIKE '%```century-setup%'
                 AND m.body NOT LIKE '%```century-cards%'
                 AND m.body NOT LIKE '%```century-run%'
                 AND NOT EXISTS (SELECT 1 FROM project_inputs x WHERE x.answer_id=m.id)
                 ORDER BY m.seq LIMIT 1",
                params![task, agent, seq],
                |r| r.get(0),
            ).optional()?;
            match first {
                Some(id) => (agent.to_owned(), id),
                None => return Ok(()),
            }
        }
    };
    if db.prepare("SELECT 1 FROM project_inputs WHERE answer_id=?1")?.exists([&answer])? {
        return Ok(());
    }
    db.execute(
        "UPDATE project_inputs SET answer_id=?3 WHERE id=(
           SELECT i.id FROM project_inputs i JOIN messages q ON q.id=i.question_id
           WHERE i.task_id=?1 AND i.session_id=?2 AND i.target='you' AND i.answer_id IS NULL
             AND q.seq<(SELECT seq FROM messages WHERE id=?3)
           ORDER BY q.seq DESC LIMIT 1)",
        params![task, agent, answer],
    )?;
    Ok(())
}

pub(super) fn input_for_question(db: &Connection, question: &str) -> Result<Option<Value>> {
    Ok(query(db, INPUTS, "WHERE question_id=?1", [question])?.pop())
}

pub(super) fn answer_input(db: &Connection, p: &Value) -> Result<Value> {
    let input = by_id(db, INPUTS, required(p, "id", 160)?)?;
    reply(
        db,
        &input,
        &json!({"replyTo":input["questionId"],"body":message_body(p)?}),
    )
}

pub(super) fn reply(db: &Connection, input: &Value, p: &Value) -> Result<Value> {
    let id = field(input, "id");
    let owner = optional(p, "sessionId", 160)?.is_none();
    if owner {
        let prior: Option<String> = db.query_row(
            "SELECT answer_id FROM project_inputs WHERE id=?1",
            [id],
            |r| r.get(0),
        )?;
        if let Some(prior) = prior {
            let saved = by_id(db, MESSAGES, &prior)?;
            if optional(p, "taskId", 160)?.is_some_and(|v| saved["taskId"] != v)
                || optional(p, "recipientId", 160)?.is_some_and(|v| saved["recipientId"] != v)
            {
                return Err("The task or recipient conflicts with the original question.".into());
            }
            if saved["body"] == message_body(p)? {
                return Ok(saved);
            }
            return Err("This input already has a different answer on its original card.".into());
        }
    }
    let message = save_message(db, p)?;
    if owner {
        db.execute(
            "UPDATE project_inputs SET answer_id=?2 WHERE id=?1",
            params![id, field(&message, "id")],
        )?;
    }
    // The thread and inbox survive a run replacement. Only the original run can
    // receive an automatic turn from a reply to this particular request.
    collaboration::route(db, &message, Some(field(input, "runId")))?;
    Ok(message)
}
