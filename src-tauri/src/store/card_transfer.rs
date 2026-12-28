//! Local project boards only. The native window is the sole caller.
use super::*;
use card_tools::decisions;
use sha2::{Digest, Sha256};
use std::path::PathBuf;
use std::time::Instant;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    // A stage change is permanent evidence of work, even after a move back.
    db.execute_batch("CREATE TABLE IF NOT EXISTS imported_cards(
        task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
        batch TEXT NOT NULL, touched INTEGER NOT NULL DEFAULT 0);
        CREATE INDEX IF NOT EXISTS imported_batch ON imported_cards(batch);
        CREATE TRIGGER IF NOT EXISTS imported_changed AFTER UPDATE OF stage,title,goal,workspace_id ON tasks
        WHEN old.stage IS NOT new.stage OR old.title IS NOT new.title OR old.goal IS NOT new.goal
          OR old.workspace_id IS NOT new.workspace_id
        BEGIN UPDATE imported_cards SET touched=1 WHERE task_id=new.id; END;
        CREATE TRIGGER IF NOT EXISTS imported_joined AFTER INSERT ON task_participants
        BEGIN UPDATE imported_cards SET touched=1 WHERE task_id=new.task_id; END;
        CREATE TRIGGER IF NOT EXISTS imported_post AFTER INSERT ON messages
        BEGIN UPDATE imported_cards SET touched=1 WHERE task_id=new.task_id; END;")?;
    Ok(())
}

// A native drop grants a single, short-lived read. Never accept a file path from JS.
static DROP: Mutex<Option<(Instant, PathBuf)>> = Mutex::new(None);
pub(crate) fn remember_drop(paths: &[PathBuf]) {
    if let Ok(mut slot) = DROP.lock() {
        *slot = match paths {
            [path] => Some((Instant::now(), path.clone())),
            _ => None,
        };
    }
}

fn read_drop() -> Result<Value> {
    use std::io::Read;
    let (_, path) = DROP
        .lock()
        .map_err(|_| "drop")?
        .take()
        .filter(|(at, _)| at.elapsed() < Duration::from_secs(15))
        .ok_or("drop")?;
    let ext = path
        .extension()
        .and_then(|v| v.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(ext.as_str(), "csv" | "txt" | "md") || !path.symlink_metadata()?.is_file() {
        return Err("drop".into());
    }
    let mut text = String::new();
    std::fs::File::open(path)?
        .take(1_048_577)
        .read_to_string(&mut text)?;
    if text.len() > 1_048_576 {
        return Err("drop".into());
    }
    Ok(json!({"text":text,"csv":ext=="csv"}))
}

pub(crate) fn command(store: &Store, op: &str, p: &Value) -> Result<Value> {
    if op == "desktop.cardTransfer.drop" {
        return read_drop();
    }
    let ws = required(p, "workspaceId", 160)?;
    let mut db = store.db.lock().map_err(|_| "Board unavailable")?;
    let mutating = matches!(op, "desktop.cardTransfer.add" | "desktop.cardTransfer.undo");
    let tx = db.transaction_with_behavior(if mutating {
        TransactionBehavior::Immediate
    } else {
        TransactionBehavior::Deferred
    })?;
    let path: Option<String> = tx.query_row(
        "SELECT path FROM workspaces WHERE id=?1 AND sample=0
       AND NOT EXISTS(SELECT 1 FROM local_spaces WHERE workspace_id=?1)",
        [ws],
        |r| r.get(0),
    )?;
    let result = match op {
        "desktop.cardTransfer.add" => {
            let rows = p["cards"]
                .as_array()
                .filter(|rows| (1..=500).contains(&rows.len()))
                .ok_or("Invalid list")?;
            let batch = new_id();
            // Insert at the top in reverse so the board matches the preview.
            for row in rows.iter().rev() {
                let task = create_task(
                    &tx,
                    &json!({"workspaceId":ws,"title":row["title"],"goal":row["goal"]}),
                )?;
                tx.execute(
                    "INSERT INTO imported_cards(task_id,batch) VALUES(?1,?2)",
                    params![field(&task, "id"), batch],
                )?;
            }
            json!({"batch":batch,"added":rows.len()})
        }
        "desktop.cardTransfer.undo" => {
            let batch = required(p, "batch", 160)?;
            let mut stmt = tx.prepare(
                "SELECT t.id FROM tasks t JOIN imported_cards i ON t.id=i.task_id
              WHERE t.workspace_id=?1 AND i.batch=?2 AND i.touched=0 AND t.archived_at IS NULL
              AND NOT EXISTS(SELECT 1 FROM messages WHERE task_id=t.id)
              AND NOT EXISTS(SELECT 1 FROM task_participants WHERE task_id=t.id)
              AND NOT EXISTS(SELECT 1 FROM card_steps WHERE task_id=t.id)
              AND NOT EXISTS(SELECT 1 FROM card_attachments WHERE task_id=t.id)
              AND NOT EXISTS(SELECT 1 FROM sessions WHERE task_id=t.id)
              AND NOT EXISTS(SELECT 1 FROM team_relay_rooms WHERE task_id=t.id)
              AND NOT EXISTS(SELECT 1 FROM local_space_channels WHERE local_task_id=t.id)",
            )?;
            let ids = stmt
                .query_map([ws, batch], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            for id in &ids {
                task_admin::delete(&tx, &json!({"taskId":id}))?;
            }
            json!({"removed":ids.len()})
        }
        "desktop.cardTransfer.preview" | "desktop.cardTransfer.write" => {
            let root = PathBuf::from(path.ok_or("No folder")?);
            let files = finished(&tx, ws, &root)?;
            tx.commit()?;
            drop(db);
            return transfer(&root, files, op.ends_with(".write"), p);
        }
        _ => return Err("Unknown operation".into()),
    };
    tx.commit()?;
    Ok(result)
}

struct Decision {
    name: String,
    body: String,
    token: String,
    secret: bool,
}

fn sensitive(text: &str) -> bool {
    static OTHER: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
        regex::Regex::new(r#"(?i)PRIVATE KEY-----|(?:password|secret|token|api[_-]?key)["']?\s*[:=]\s*\S+|://[^/\s:]+:[^/\s@]+@"#).unwrap()
    });
    crate::memory::has_secret(text) || OTHER.is_match(text)
}

fn finished(db: &Connection, ws: &str, root: &Path) -> Result<Vec<Decision>> {
    let mut cards = db.prepare(
        "SELECT t.id,t.title,t.goal,date(t.updated_at/1000,'unixepoch') FROM tasks t
        JOIN project_stages s ON s.workspace_id=t.workspace_id AND s.stage=t.stage
        WHERE t.workspace_id=?1 AND s.done=1 AND t.archived_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM local_space_channels WHERE local_task_id=t.id)
        ORDER BY t.updated_at DESC,t.id",
    )?;
    let mut posts = db.prepare(
        "SELECT kind,body FROM messages WHERE task_id=?1
        AND recipient_id IS NULL AND kind IN ('decision','result') ORDER BY seq",
    )?;
    let mut rows = cards.query([ws])?;
    let mut names = std::collections::HashSet::new();
    let mut files = vec![];
    let sha = regex::Regex::new(r"(?i)\b[0-9a-f]{7,40}\b")?;
    while let Some(card) = rows.next()? {
        let id: String = card.get(0)?;
        let title: String = card.get(1)?;
        let goal: String = card.get(2)?;
        let date: String = card.get(3)?;
        let mut decisions = vec![];
        let mut results = vec![];
        let mut commits = std::collections::BTreeSet::new();
        let mut messages = posts.query([&id])?;
        while let Some(m) = messages.next()? {
            let kind: String = m.get(0)?;
            let raw: String = m.get(1)?;
            let body =
                raw.split_once("\ncentury-checkpoint: ")
                    .map_or(raw.as_str(), |(summary, meta)| {
                        if let Ok(data) = serde_json::from_str::<Value>(meta) {
                            if let Some(hash) = data["commit"].as_str() {
                                commits.insert(hash.to_owned());
                                return summary;
                            }
                        }
                        &raw
                    });
            for hash in sha
                .find_iter(body)
                .map(|m| m.as_str())
                .filter(|s| s.len() >= 12 || s.contains(|c: char| c.is_ascii_alphabetic()))
            {
                commits.insert(hash.to_owned());
            }
            if kind == "decision" {
                &mut decisions
            } else {
                &mut results
            }
            .push(body.to_owned());
        }
        let mut secret = sensitive(&title);
        let mut body = format!("# {}\n", markdown(&title));
        for (heading, content) in [
            ("Goal", goal),
            ("Decisions", decisions.join("\n\n")),
            ("Results", results.join("\n\n")),
            (
                "Commits",
                commits.into_iter().collect::<Vec<_>>().join("\n\n"),
            ),
        ] {
            secret |= sensitive(&content);
            if !content.is_empty() {
                body.push_str(&format!("\n## {heading}\n\n{}\n", markdown(&content)))
            }
        }
        let slug = title
            .to_lowercase()
            .split(|c: char| !c.is_alphanumeric() && !('\u{0e00}'..='\u{0e7f}').contains(&c))
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("-")
            .chars()
            .take(54)
            .collect::<String>();
        let slug = if slug.is_empty() || sensitive(&title) {
            "card"
        } else {
            slug.trim_end_matches('-')
        };
        let base = format!("{date}-{slug}");
        let mut name = format!("{base}.md");
        let mut suffix = 2;
        while !names.insert(name.clone()) {
            name = format!("{base}-{suffix}.md");
            suffix += 1
        }
        let token = format!(
            "{:x}",
            Sha256::digest(format!("{}\0{ws}\0{id}\0{name}\0{body}", root.display()))
        );
        files.push(Decision {
            name,
            body,
            token,
            secret,
        });
    }
    Ok(files)
}

// Render card text literally, including HTML, images and links.
fn markdown(raw: &str) -> String {
    raw.chars()
        .flat_map(|c| {
            matches!(
                c,
                '\\' | '<' | '>' | '[' | ']' | '*' | '_' | '#' | '!' | '`' | '&' | '|' | '~'
            )
            .then_some('\\')
            .into_iter()
            .chain([c])
        })
        .collect()
}

fn transfer(root: &Path, files: Vec<Decision>, write: bool, p: &Value) -> Result<Value> {
    let mut out = vec![];
    let mut selected = vec![];
    let mut tokens = if write {
        p["tokens"]
            .as_array()
            .filter(|a| !a.is_empty())
            .ok_or("Empty selection")?
            .clone()
    } else {
        vec![]
    };
    for f in files {
        if write {
            let Some(i) = tokens.iter().position(|v| v == &f.token) else {
                continue;
            };
            tokens.swap_remove(i);
        }
        let state = decisions::status(root, &f.name, f.body.as_bytes())?;
        if write {
            if state != "new" {
                return Err("Preview changed".into());
            }
            selected.push(f);
        } else {
            out.push(json!({"name":f.name,"token":f.token,"secret":f.secret,"status":state}));
        }
    }
    if !write {
        return Ok(json!(out));
    }
    if !tokens.is_empty() {
        return Err("Preview changed".into());
    }
    for f in &selected {
        decisions::write(root, &f.name, f.body.as_bytes())?;
    }
    Ok(json!({"written":selected.len()}))
}
