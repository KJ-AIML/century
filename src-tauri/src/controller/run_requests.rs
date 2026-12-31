//! Commands an agent asked the owner to run (crate::run_request). The window calls these after a
//! click, and the owner's other devices through crate::remote when that is on. No agent and no board
//! command can.
//!
//! - `run.start {id, cols, rows}`: runs the request's stored command in a terminal of its own
//!   (`run:<id>`), or returns the one already running. A finished command runs again.
//! - `run.stop {id}`: ends it and keeps what it showed.
use super::*;
use crate::run_request::terminal_key;

impl Controller {
    pub(super) fn run_start(&self, p: &Value) -> Reply {
        let size = crate::terminal::Dimensions::parse(p)?;
        let id = field(p, "id")?;
        let rows = self.store.apply("prompt.pending", json!({}))?;
        let row = rows
            .as_array()
            .and_then(|rows| rows.iter().find(|r| r["id"] == id && r["source"] == "run"))
            .ok_or("This request is closed.")?;
        let run = &row["spec"]["run"];
        let command = run["command"].as_str().ok_or("This request has no command.")?.to_owned();
        crate::run_request::unchanged(run)?;
        let cwd = checked_directory(run["cwd"].as_str().unwrap_or_default())?;
        let key = terminal_key(id);
        let terminal = self.terminals.open_keyed(&key, &cwd, &self.db, size, crate::terminal::Program::Run { command })?;
        (self.changed)();
        // The command ends by itself, which changes nothing on the board: tell the window.
        let (terminals, changed, watched, started) = (self.terminals.clone(), self.changed.clone(), key.clone(), terminal.clone());
        std::thread::spawn(move || {
            while terminals.id_of(&watched).as_deref() == Some(started.as_str()) && terminals.is_live(&watched) {
                std::thread::sleep(std::time::Duration::from_millis(300));
            }
            changed();
        });
        Ok(json!({"taskId": key, "terminalId": terminal}))
    }

    pub(super) fn run_stop(&self, p: &Value) -> Reply {
        self.terminals.stop_key(&terminal_key(field(p, "id")?));
        (self.changed)();
        Ok(json!(true))
    }

    /// How a request's command is doing here, if it was started.
    pub(super) fn run_state(&self, id: &Value) -> Option<Value> {
        self.terminals.run_state(&terminal_key(id.as_str()?))
    }

    /// The answer is in: a finished terminal closes, one still running stays in the Terminal view.
    pub(super) fn run_answered(&self, row: &Value) {
        if self.run_state(&row["id"]).is_some_and(|run| run["state"] == "finished") {
            if let Some(id) = row["id"].as_str() {
                self.terminals.close_key(&terminal_key(id));
            }
        }
    }

    /// `snapshot.prompts`: how each open request's command is doing (`terminal`).
    pub(super) fn add_run_states(&self, data: &mut Value) {
        for row in data["prompts"].as_array_mut().into_iter().flatten() {
            if row["source"] == "run" && row["status"] == "pending" {
                if let Some(run) = self.run_state(&row["id"]) {
                    row["terminal"] = run;
                }
            }
        }
    }
}
