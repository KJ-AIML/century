//! Board commands that came from an agent on another machine (colab.rs, `Bridge`). The bridge sets
//! `CENTURY_BOARD_GUEST` to the folder with the files the agent sent. Checked here, on the values a
//! command really uses, so no way of writing its options gets around it.
use super::*;
use std::path::PathBuf;

pub(crate) const ENV: &str = "CENTURY_BOARD_GUEST";
const MINE: &str = "From another computer an agent can only act as itself.";
const PROJECT: &str = "From another computer an agent can only use its own project and Space.";

/// The guest this process acts for. Without a session it is nobody, and every check below refuses.
pub(super) fn from_env() -> Option<Arc<str>> {
    std::env::var_os(ENV).map(|_| std::env::var("CENTURY_SESSION_ID").unwrap_or_default().into())
}

/// Only a file the agent sent along may be opened for it.
pub(crate) fn may_open(path: &Path) -> std::result::Result<(), String> {
    match std::env::var_os(ENV) {
        Some(sent) => inside(&PathBuf::from(sent), path),
        None => Ok(()),
    }
}

fn inside(sent: &Path, path: &Path) -> std::result::Result<(), String> {
    match (sent.canonicalize(), path.canonicalize()) {
        (Ok(sent), Ok(path)) if path.starts_with(&sent) => Ok(()),
        _ => Err("Choose a file that is on the agent's own computer.".into()),
    }
}

/// Its own session, and cards of its own project or Space or that it was added to.
pub(super) fn check(db: &Connection, guest: &str, p: &Value) -> Result<()> {
    if p["sessionId"].as_str().is_some_and(|id| id != guest) {
        return Err(MINE.into());
    }
    let refused = |sql: &str, id: &str| -> Result<()> {
        let ok: Option<bool> = db.query_row(sql, params![id, guest], |r| r.get(0)).optional()?;
        // An unknown id gets the command's own answer.
        if ok == Some(false) { Err(PROJECT.into()) } else { Ok(()) }
    };
    const OWN: &str = "(SELECT workspace_id FROM sessions WHERE id=?2)";
    let task = format!(
        "COALESCE(t.workspace_id={OWN},0)
         OR EXISTS(SELECT 1 FROM task_participants WHERE task_id=t.id AND session_id=?2)
         OR EXISTS(SELECT 1 FROM local_space_channels c JOIN local_spaces s ON s.space_id=c.space_id
                   WHERE c.local_task_id=t.id AND s.workspace_id={OWN})"
    );
    if let Some(id) = p["workspaceId"].as_str() {
        refused(&format!("SELECT COALESCE(id={OWN},0) FROM workspaces WHERE id=?1"), id)?;
    }
    if let Some(id) = p["spaceId"].as_str() {
        refused(&format!("SELECT COALESCE(workspace_id={OWN},0) FROM local_spaces WHERE space_id=?1"), id)?;
    }
    if let Some(id) = p["taskId"].as_str() {
        refused(&format!("SELECT {task} FROM tasks t WHERE t.id=?1"), id)?;
    }
    for key in ["messageId", "replyTo"] {
        if let Some(id) = p[key].as_str() {
            refused(&format!("SELECT {task} FROM messages m JOIN tasks t ON t.id=m.task_id WHERE m.id=?1"), id)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_guest_acts_as_itself_in_its_own_project_only() {
        let tmp = tempfile::tempdir().unwrap();
        let mut store = Store::open(&tmp.path().join("t.db")).unwrap();
        let make = |name: &str| {
            let folder = tmp.path().join(name);
            std::fs::create_dir(&folder).unwrap();
            let ws = store.apply("workspace.create", json!({"name": name, "path": folder})).unwrap()["id"].clone();
            let who = store.apply("session.create", json!({"workspaceId": ws, "name": name, "provider": "Claude", "mode": "linked", "locator": name})).unwrap()["id"].clone();
            let card = store.apply("task.create", json!({"workspaceId": ws, "title": name, "goal": "g"})).unwrap()["id"].clone();
            store.apply("task.participate", json!({"taskId": card, "sessionId": who, "joined": true})).unwrap();
            let post = store.apply("message.post", json!({"sessionId": who, "taskId": card, "body": "hi", "kind": "note"})).unwrap()["id"].clone();
            (ws, who, card, post)
        };
        let (me, other) = (make("Me"), make("Other"));
        store.guest = Some(me.1.as_str().unwrap().into());
        assert!(store.apply("task.thread", json!({"taskId": me.2})).is_ok());
        assert!(store.apply("message.read", json!({"messageId": me.3})).is_ok());
        assert!(store.apply("session.inbox", json!({"sessionId": me.1})).is_ok());
        for (op, p, why) in [
            ("session.inbox", json!({"sessionId": other.1}), MINE),
            ("message.post", json!({"sessionId": other.1, "taskId": me.2, "body": "x", "kind": "note"}), MINE),
            ("task.thread", json!({"taskId": other.2}), PROJECT),
            ("message.read", json!({"messageId": other.3}), PROJECT),
            ("message.post", json!({"sessionId": me.1, "replyTo": other.3, "body": "x"}), PROJECT),
            ("task.participate", json!({"taskId": other.2, "sessionId": me.1, "joined": true}), PROJECT),
            ("task.create", json!({"workspaceId": other.0, "title": "x", "goal": ""}), PROJECT),
        ] {
            assert_eq!(store.apply(op, p).unwrap_err(), why, "{op}");
        }
        assert_eq!(store.team("attachment-message-task", &json!({"messageId": other.3})).unwrap_err(), PROJECT);
        store.guest = Some("".into());
        assert!(store.apply("task.thread", json!({"taskId": me.2})).is_err(), "nobody reads nothing");
    }

    #[test]
    fn only_sent_files_are_opened() {
        let tmp = tempfile::tempdir().unwrap();
        let sent = tmp.path().join("sent");
        std::fs::create_dir_all(sent.join("0")).unwrap();
        std::fs::write(sent.join("0/a.txt"), "a").unwrap();
        std::fs::write(tmp.path().join("private"), "p").unwrap();
        assert_eq!(inside(&sent, &sent.join("0/a.txt")), Ok(()));
        for bad in [tmp.path().join("private"), sent.join("0/../../private"), sent.join("missing"), "/etc/passwd".into()] {
            assert!(inside(&sent, &bad).is_err(), "{bad:?}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(tmp.path().join("private"), sent.join("0/link")).unwrap();
            assert!(inside(&sent, &sent.join("0/link")).is_err());
        }
    }
}
