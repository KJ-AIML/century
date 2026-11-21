use rusqlite::{params, Connection, OptionalExtension};
use serde_json::Value;
use std::collections::HashMap;

// Large file patches and commands may appear only on item/started. Keep normal
// turns in memory and spill large or numerous pending items to a private,
// automatically deleted SQLite temporary database until the turn ends.
#[derive(Default)]
pub(super) struct PendingItems {
    small: HashMap<String, StartedItem>,
    spill: Option<Connection>,
}

struct StartedItem {
    detail: String,
    cwd: Option<String>,
}

impl PendingItems {
    pub(super) fn remember(
        &mut self,
        id: &str,
        detail: String,
        cwd: Option<&str>,
    ) -> rusqlite::Result<()> {
        let cwd = cwd.filter(|path| !path.is_empty());
        let bytes = detail.len().saturating_add(cwd.map_or(0, str::len));
        if self.spill.is_none() && self.small.len() < 64 && bytes <= 4096 {
            self.small.insert(
                id.to_owned(),
                StartedItem {
                    detail,
                    cwd: cwd.map(str::to_owned),
                },
            );
            return Ok(());
        }
        if self.spill.is_none() {
            let mut db = Connection::open("")?;
            db.execute_batch(
                "CREATE TABLE items(id TEXT PRIMARY KEY, detail TEXT NOT NULL, cwd TEXT)",
            )?;
            let tx = db.transaction()?;
            for (key, item) in &self.small {
                tx.execute(
                    "INSERT INTO items VALUES(?1,?2,?3)",
                    params![key, item.detail, item.cwd],
                )?;
            }
            tx.commit()?;
            self.spill = Some(db);
            self.small.clear();
        }
        self.spill
            .as_ref()
            .expect("temporary item database")
            .execute(
                "INSERT OR REPLACE INTO items VALUES(?1,?2,?3)",
                params![id, detail, cwd],
            )?;
        Ok(())
    }

    pub(super) fn get(&self, id: &str) -> rusqlite::Result<Option<String>> {
        match &self.spill {
            Some(db) => db
                .query_row("SELECT detail FROM items WHERE id=?1", [id], |r| r.get(0))
                .optional(),
            None => Ok(self.small.get(id).map(|item| item.detail.clone())),
        }
    }

    fn cwd(&self, id: &str) -> rusqlite::Result<Option<String>> {
        match &self.spill {
            Some(db) => Ok(db
                .query_row("SELECT cwd FROM items WHERE id=?1", [id], |r| {
                    r.get::<_, Option<String>>(0)
                })
                .optional()?
                .flatten()),
            None => Ok(self.small.get(id).and_then(|item| item.cwd.clone())),
        }
    }

    pub(super) fn remove(&mut self, id: &str) -> rusqlite::Result<()> {
        if let Some(db) = &self.spill {
            db.execute("DELETE FROM items WHERE id=?1", [id])?;
        } else {
            self.small.remove(id);
        }
        Ok(())
    }
}

fn printable(value: &Value) -> String {
    value
        .as_str()
        .map_or_else(|| value.to_string(), str::to_owned)
}

pub(super) fn changes(value: &Value) -> String {
    let Some(files) = value.as_array() else {
        return printable(value);
    };
    let mut blocks = Vec::with_capacity(files.len());
    for file in files {
        let Some(fields) = file.as_object() else {
            blocks.push(printable(file));
            continue;
        };
        let mut lines = Vec::new();
        if let Some(path) = fields.get("path") {
            lines.push(printable(path));
        }
        for (key, value) in fields
            .iter()
            .filter(|(key, _)| key.as_str() != "path" && key.as_str() != "diff")
        {
            lines.push(format!("{key}: {}", printable(value)));
        }
        if let Some(diff) = fields.get("diff") {
            lines.push(printable(diff));
        }
        blocks.push(lines.join("\n"));
    }
    blocks.join("\n\n")
}

pub(super) fn describe(
    params: &Value,
    file_request: bool,
    items: &PendingItems,
) -> rusqlite::Result<String> {
    let mut lines = Vec::new();
    let command = params
        .get("command")
        .filter(|v| !v.is_null() && v.as_str() != Some(""));
    let files = params
        .get("changes")
        .filter(|v| !v.is_null() && !v.as_array().is_some_and(Vec::is_empty));
    if let Some(command) = command {
        lines.push(printable(command));
    }
    if let Some(files) = files {
        lines.push(changes(files));
    }
    if (file_request && files.is_none()) || (!file_request && command.is_none()) {
        if let Some(id) = params["itemId"].as_str() {
            lines.extend(items.get(id)?);
        }
    }
    if let Some(reason) = params["reason"].as_str() {
        lines.push(reason.to_owned());
    }
    let cwd = match params["cwd"].as_str().filter(|path| !path.is_empty()) {
        Some(path) => Some(path.to_owned()),
        None if !file_request => params["itemId"]
            .as_str()
            .map(|id| items.cwd(id))
            .transpose()?
            .flatten(),
        None => None,
    };
    if let Some(path) = cwd {
        lines.push(format!("Working folder: {path}"));
    }
    if let Some(path) = params["grantRoot"].as_str() {
        lines.push(format!("Requested folder: {path}"));
    }
    if let Some(fields) = params.as_object() {
        for (key, value) in fields {
            if matches!(
                key.as_str(),
                "command"
                    | "changes"
                    | "reason"
                    | "cwd"
                    | "grantRoot"
                    | "threadId"
                    | "turnId"
                    | "itemId"
                    | "availableDecisions"
            ) || value.is_null()
            {
                continue;
            }
            let name = match key.as_str() {
                "networkApprovalContext" => "Network",
                "additionalPermissions" => "Additional permissions",
                other => other,
            };
            lines.push(format!("{name}: {}", printable(value)));
        }
    }
    if lines.iter().all(String::is_empty) {
        return Ok(format!(
            "Codex requested approval for item {}.",
            params["itemId"].as_str().unwrap_or("in this turn")
        ));
    }
    Ok(lines.join("\n"))
}
