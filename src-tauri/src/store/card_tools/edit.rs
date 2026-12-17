//! Editor operations are only registered on the desktop dispatch path.
use super::*;
use crate::{attachments, team::Team};
use std::fs::File;

pub(crate) fn recover(db: &Path) {
    workspace::editing::recover(db);
}

static SAVING: Mutex<()> = Mutex::new(());

pub(crate) fn command(team: &Team, op: &str, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    let resource = p["resource"].as_str().ok_or("Missing file.")?;
    if op == "file.saveCopy" {
        return copy_dialog(team, task, resource);
    }
    let _lock = SAVING
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if let Some(located) = resource.strip_prefix("located:") {
        let (message, wanted) = located.split_once(':').ok_or(OUTSIDE)?;
        let (root, target) = attachments::located_target(
            team,
            &json!({"taskId":task,"messageId":message,"path":wanted}),
        )?;
        let mut files = ProjectFiles::new(Some(root))?;
        let path = files.picked_path(&target)?;
        if files.root()?.join(&path) != target {
            return Err(OUTSIDE.into());
        }
        let shown = files.preview(&path)?;
        return write(&mut files, task, &path, p, &shown, None);
    }
    save(team.store(), task, resource, p)
}

pub(in crate::store) fn save(
    store: &Store,
    task: &str,
    resource: &str,
    p: &Value,
) -> Result<Value> {
    if resource.starts_with("attachment:") {
        return Err("Attachments are read-only.".into());
    }
    let mut files = ProjectFiles::new(task_root(store, task)?)?;
    let id = optional(p, "selectionId", 160)?;
    let query = json!({"path":resource,"selectionId":id,"showValues":true});
    let shown = view(store, task, &query)?;
    if shown["state"] != "ok" || shown["path"] != resource {
        return Err(shown["reason"]
            .as_str()
            .unwrap_or(OUTSIDE)
            .to_owned()
            .into());
    }
    write(&mut files, task, resource, p, &shown, id)
}

fn write(
    files: &mut ProjectFiles,
    task: &str,
    path: &str,
    p: &Value,
    shown: &Value,
    id: Option<&str>,
) -> Result<Value> {
    let base = p["baseHash"]
        .as_str()
        .ok_or("Reopen the file before saving.")?;
    if shown["baseHash"].as_str() != Some(base) {
        return Err("This file changed on disk. Your edits were not saved. Reopen it to review the changes.".into());
    }
    let text = p["text"].as_str().ok_or("Missing text.")?;
    let selections = || {
        SELECTIONS
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    };
    let expected = if let Some(id) = id {
        let root = files.root()?;
        Some(
            selections()
                .get(id)
                .filter(|s| {
                    s.task == task && s.root == root && s.path == path && s.expires > Instant::now()
                })
                .ok_or(OUTSIDE)?
                .identity
                .clone(),
        )
    } else {
        None
    };
    let (identity, hash) = files.replace_text(path, expected.as_deref(), base, text)?;
    if let Some(id) = id {
        if let Some(sel) = selections()
            .get_mut(id)
            .filter(|s| Some(&s.identity) == expected.as_ref())
        {
            sel.identity = identity;
            sel.expires = Instant::now() + SELECTION_TTL;
        }
    }
    Ok(json!({"baseHash":hash}))
}

fn copy_dialog(team: &Team, task: &str, resource: &str) -> Result<Value> {
    let (message, id) = resource
        .strip_prefix("attachment:")
        .and_then(|s| s.split_once(':'))
        .ok_or(OUTSIDE)?;
    let row = team.store().team(
        "attachment-row",
        &json!({"taskId":task,"messageId":message,"id":id}),
    )?;
    let name = row["name"].as_str().ok_or(OUTSIDE)?;
    let mut files = ProjectFiles::new(task_root(team.store(), task)?)?;
    let root = files.root()?.to_owned();
    let Some(target) = rfd::FileDialog::new()
        .set_title("Save a new copy inside this project")
        .set_directory(&root)
        .set_file_name(name)
        .save_file()
    else {
        return Ok(Value::Null);
    };
    if target.extension() != Path::new(name).extension() {
        return Err("Keep the original file extension.".into());
    }
    let (_, cached) = attachments::ensure_cached(team, task, id)?;
    let source: File = media_file(
        team.db_path().parent().ok_or(OUTSIDE)?.to_owned(),
        &cached,
        true,
    )?;
    let path = files.copy_new(&target, source)?;
    Ok(json!({"path":path}))
}
