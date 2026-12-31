//! Chat attachments (images and files) on messages.
//!
//! A message row carries `attachments`: a JSON array of `{ id, kind, name, mime, size, w?, h? }`
//! (at most 8). Each attachment of a card has a row in `chat_attachments` (its type, size,
//! sha256 and the relay room it lives in, if any), written by `attachment.add` (crate
//! `attachments.rs`) or by a room sync that brought a post with files from another device.
//! The bytes are cached under the app data folder, named from the ID only.
//!
//! Files are untrusted: the type comes from the first bytes and an allow-list (never SVG,
//! HTML or script), names lose any path, and the cache extension is from a safe list.

use super::*;

pub const MAX_FILE_BYTES: u64 = 25 * 1024 * 1024;
pub const MAX_ATTACHMENTS: usize = 8;
const NAME_MAX: usize = 120;

pub const IMAGE_MIMES: &[&str] = &["image/png", "image/jpeg", "image/webp", "image/gif"];
const DOCX: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX: &str = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PPTX: &str = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
pub const OCTET: &str = "application/octet-stream";

/// The types a room accepts (relay/src/files.ts FILE_MIMES), with their cache extension.
const TYPES: &[(&str, &str)] = &[
    ("image/png", "png"),
    ("image/jpeg", "jpg"),
    ("image/webp", "webp"),
    ("image/gif", "gif"),
    ("application/pdf", "pdf"),
    ("text/plain", "txt"),
    ("text/markdown", "md"),
    ("text/csv", "csv"),
    ("application/json", "json"),
    ("application/zip", "zip"),
    (DOCX, "docx"),
    (XLSX, "xlsx"),
    (PPTX, "pptx"),
    (OCTET, "bin"),
];

/// Extensions a cached `application/octet-stream` file never keeps: opening them with the
/// default app could run code (or render active content).
const RISKY_EXT: &[&str] = &[
    "app", "applescript", "appref-ms", "bash", "bat", "cmd", "com", "command", "cpl", "csh", "desktop",
    "dll", "dmg", "docm", "dylib", "exe", "fish", "hta", "htm", "html", "img", "inetloc", "iso", "jar",
    "js", "jse", "ksh", "library-ms", "lnk", "mht", "mhtml", "mjs", "mpkg", "msi", "msp", "php", "pif",
    "pkg", "pl", "pptm", "ps1", "psm1", "py", "pyw", "rb", "reg", "scpt", "scr", "settingcontent-ms",
    "sh", "shtml", "so", "svg", "svgz", "terminal", "tool", "url", "vb", "vbe", "vbs", "vhd", "vhdx",
    "webloc", "workflow", "ws", "wsf", "wsh", "xhtml", "xlsm", "xml", "xsl", "zsh",
];

pub fn is_image(mime: &str) -> bool {
    IMAGE_MIMES.contains(&mime)
}

pub fn kind_of(mime: &str) -> &'static str {
    if is_image(mime) {
        "image"
    } else {
        "file"
    }
}

pub fn allowed(mime: &str) -> bool {
    TYPES.iter().any(|(m, _)| *m == mime)
}

fn zip_magic(b: &[u8]) -> bool {
    b.starts_with(b"PK\x03\x04") || b.starts_with(b"PK\x05\x06")
}

/// Whether the first bytes are what `mime` says (the relay checks the same).
pub fn magic_matches(mime: &str, b: &[u8]) -> bool {
    match mime {
        "image/png" => b.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]),
        "image/jpeg" => b.starts_with(&[0xff, 0xd8, 0xff]),
        "image/gif" => b.starts_with(b"GIF87a") || b.starts_with(b"GIF89a"),
        "image/webp" => b.len() >= 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WEBP",
        "application/pdf" => b.starts_with(b"%PDF-"),
        "application/zip" | DOCX | XLSX | PPTX => zip_magic(b),
        other => allowed(other),
    }
}

fn extension(name: &str) -> String {
    name.rsplit_once('.')
        .map(|(stem, ext)| if stem.is_empty() { "" } else { ext })
        .unwrap_or("")
        .to_ascii_lowercase()
}

/// The type of a file from its first bytes and name: an image or PDF by magic, a known
/// text / office / zip type by extension (zip types checked by magic), otherwise
/// `application/octet-stream`. `hint` (a declared type) is used only when it is on the
/// allow-list and the bytes agree.
pub fn detect(bytes: &[u8], name: &str, hint: Option<&str>) -> String {
    for mime in ["image/png", "image/jpeg", "image/gif", "image/webp", "application/pdf"] {
        if magic_matches(mime, bytes) {
            return mime.to_owned();
        }
    }
    let by_ext = match extension(name).as_str() {
        "txt" | "log" => Some("text/plain"),
        "md" | "markdown" => Some("text/markdown"),
        "csv" => Some("text/csv"),
        "json" => Some("application/json"),
        "zip" => Some("application/zip"),
        "docx" => Some(DOCX),
        "xlsx" => Some(XLSX),
        "pptx" => Some(PPTX),
        _ => None,
    };
    if let Some(mime) = by_ext.filter(|m| magic_matches(m, bytes)) {
        return mime.to_owned();
    }
    if let Some(h) = hint.map(|h| h.split(';').next().unwrap_or("").trim().to_ascii_lowercase()) {
        if allowed(&h) && !is_image(&h) && h != "application/pdf" && magic_matches(&h, bytes) {
            return h;
        }
    }
    OCTET.to_owned()
}

/// A display name: no directories, no control characters, no leading dots, 120 characters.
pub fn clean_name(raw: &str) -> String {
    let no_control: String = raw.chars().filter(|c| !c.is_control()).collect();
    let last = no_control.rsplit(['/', '\\']).next().unwrap_or("");
    let mut name = last.trim().trim_start_matches('.').trim().to_owned();
    if name.chars().count() > NAME_MAX {
        let ext = name
            .rfind('.')
            .filter(|dot| *dot > 0 && name.len() - dot <= 11)
            .map(|dot| name[dot..].to_owned())
            .unwrap_or_default();
        let keep = NAME_MAX - ext.chars().count();
        name = name.chars().take(keep).collect::<String>() + &ext;
        if !name.ends_with(&ext) {
            name.push_str(&ext);
        }
        name = name.chars().take(NAME_MAX).collect();
    }
    if name.is_empty() {
        "file".into()
    } else {
        name
    }
}

/// The cache file extension: from the type, or for `application/octet-stream` the
/// original one when it is short, plain and not one that runs code.
pub fn cache_ext(mime: &str, name: &str) -> String {
    let fixed = TYPES.iter().find(|(m, _)| *m == mime).map(|(_, e)| *e).unwrap_or("bin");
    if mime != OCTET {
        return fixed.to_owned();
    }
    let ext = extension(name);
    if !ext.is_empty()
        && ext.len() <= 8
        && ext.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && !RISKY_EXT.contains(&ext.as_str())
    {
        ext
    } else {
        "bin".into()
    }
}

pub fn valid_id(id: &str) -> bool {
    Uuid::parse_str(id).is_ok_and(|u| u.hyphenated().to_string() == id)
}

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS chat_attachments(
           task_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
           mime TEXT NOT NULL, size INTEGER NOT NULL, w INTEGER, h INTEGER, sha256 TEXT,
           room_id TEXT, remote INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
           PRIMARY KEY(task_id,id));
         CREATE INDEX IF NOT EXISTS chat_attachments_sha ON chat_attachments(task_id,sha256);
         CREATE TABLE IF NOT EXISTS staged_excerpts(
           task_id TEXT NOT NULL,id TEXT NOT NULL,staged_at INTEGER NOT NULL,PRIMARY KEY(task_id,id),
           FOREIGN KEY(task_id,id) REFERENCES chat_attachments(task_id,id) ON DELETE CASCADE);
         CREATE TABLE IF NOT EXISTS deleted_room_files(
           room_id TEXT NOT NULL, id TEXT NOT NULL, seq INTEGER NOT NULL,
           deleted_by TEXT NOT NULL, deleted_at INTEGER NOT NULL, PRIMARY KEY(room_id,id));
         CREATE INDEX IF NOT EXISTS deleted_room_files_seq ON deleted_room_files(room_id,seq);",
    )?;
    if !db.prepare("SELECT 1 FROM pragma_table_info('staged_excerpts') WHERE name='post_id'")?.exists([])? {
        db.execute("ALTER TABLE staged_excerpts ADD COLUMN post_id TEXT", [])?;
    }
    let has_column = db
        .prepare("SELECT 1 FROM pragma_table_info('messages') WHERE name='attachments'")?
        .exists([])?;
    if !has_column {
        db.execute("ALTER TABLE messages ADD COLUMN attachments TEXT", [])?;
    }
    Ok(())
}

const ROW: &str = "SELECT task_id AS taskId,id,kind,name,mime,size,w,h,sha256,room_id AS roomId,remote,
    (SELECT d.deleted_at FROM deleted_room_files d WHERE d.room_id=chat_attachments.room_id AND d.id=chat_attachments.id) AS deletedAt
    FROM chat_attachments";

/// The public shape of one attachment (what messages carry and `attachment.add` returns).
pub fn public(row: &Value) -> Value {
    let mut out = json!({
        "id": row["id"], "kind": row["kind"], "name": row["name"], "mime": row["mime"], "size": row["size"],
    });
    if row["kind"] == "image" {
        if let (Some(w), Some(h)) = (row["w"].as_i64(), row["h"].as_i64()) {
            out["w"] = json!(w);
            out["h"] = json!(h);
        }
    }
    out
}

/// Store ops for `attachments.rs`: `attachment-save`, `attachment-row`, `attachment-find`.
pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    if op == "attachment-message-paths" {
        // An agent's post and its project folder, for the file paths it names
        // (crate::attachments::located): only agents' posts on a real project folder.
        let task = required(p, "taskId", 160)?;
        let message = by_id(db, MESSAGES, required(p, "messageId", 160)?)?;
        if message["taskId"] != task || message["sessionId"].is_null() {
            return Ok(json!({"body": "", "root": null}));
        }
        let root: Option<String> = db.query_row(
            "SELECT CASE WHEN w.sample=0 THEN w.path END FROM tasks t JOIN workspaces w ON w.id=t.workspace_id WHERE t.id=?1",
            [task], |r| r.get(0)).optional()?.flatten();
        return Ok(json!({"body": message["body"], "root": root}));
    }
    if op == "attachment-message-task" {
        // The card of a message (century-board reply --file attaches to the question's card).
        let message = by_id(db, MESSAGES, required(p, "messageId", 160)?)?;
        return Ok(message["taskId"].clone());
    }
    if op == "attachment-deleted" {
        // This device's own delete: shown at once, but without moving the cursor (seq 0). The
        // next sync page may still name files another device deleted before.
        let mut files = p["files"].clone();
        for file in files.as_array_mut().into_iter().flatten() {
            file["seq"] = json!(0);
        }
        import_deleted(db, required(p, "roomId", 160)?, &files)?;
        return Ok(Value::Null);
    }
    if op == "attachment-deleted-cursor" {
        let last: i64 = db.query_row(
            "SELECT coalesce(max(seq),0) FROM deleted_room_files WHERE room_id=?1",
            [required(p, "roomId", 160)?], |r| r.get(0))?;
        return Ok(json!(last));
    }
    let task = required(p, "taskId", 160)?;
    match op {
        // Files of the posts this link sends next that its room does not have: they were added
        // before the card was linked (or in another room), so they were never uploaded there.
        "attachment-waiting" => {
            let room = required(p, "roomId", 160)?;
            let mut out: Vec<Value> = Vec::new();
            for post in team_mirror::outbox(db, task, required(p, "sessionId", 160)?)?.as_array().into_iter().flatten() {
                for item in post["attachments"].as_array().into_iter().flatten() {
                    let Some(mut row) = query(db, ROW, "WHERE task_id=?1 AND id=?2 AND remote=0 AND room_id IS NOT ?3",
                        params![task, field(item, "id"), room])?.pop() else { continue };
                    if out.iter().any(|o| o["id"] == row["id"]) { continue; }
                    if post["quotePart"] == true { row["excerptPost"] = post["id"].clone(); }
                    out.push(row);
                }
            }
            Ok(json!(out))
        }
        // The posts not sent yet name the uploaded file (`to`). Without `to` the file is gone from
        // this device, and they go out without it. The old row stays for a window that still shows it.
        "attachment-moved" => {
            let from = required(p, "id", 64)?;
            let to = optional(p, "to", 64)?;
            if let Some(to) = to {
                if !valid_id(to) { return Err("Invalid attachment ID.".into()); }
                db.execute(
                    "INSERT INTO chat_attachments(task_id,id,kind,name,mime,size,w,h,sha256,room_id,remote,created_at)
                     SELECT task_id,?3,kind,name,mime,size,w,h,sha256,?4,0,created_at FROM chat_attachments WHERE task_id=?1 AND id=?2
                     ON CONFLICT(task_id,id) DO UPDATE SET room_id=excluded.room_id,remote=0",
                    params![task, from, to, required(p, "roomId", 160)?])?;
            }
            let posts = query(db, MESSAGES, "AS m WHERE task_id=?1 AND EXISTS(SELECT 1 FROM json_each(m.attachments) a
                WHERE json_extract(a.value,'$.id')=?2) AND NOT EXISTS(SELECT 1 FROM team_seen s WHERE s.task_id=?1 AND s.message_id=m.id)",
                params![task, from])?;
            for post in posts {
                let mut items = post["attachments"].as_array().cloned().unwrap_or_default();
                let lost = items.iter().find(|i| i["id"] == from).map(|i| field(i, "name").to_owned()).unwrap_or_default();
                match to {
                    Some(to) => items.iter_mut().filter(|i| i["id"] == from).for_each(|i| i["id"] = json!(to)),
                    None => items.retain(|i| i["id"] != from),
                }
                let list = (!items.is_empty()).then(|| json!(items).to_string());
                // A post of only that file still needs words.
                db.execute("UPDATE messages SET attachments=?2,body=CASE WHEN trim(body)='' AND ?2 IS NULL THEN ?3 ELSE body END WHERE id=?1",
                    params![field(&post, "id"), list, lost])?;
                if let Some(to) = to {
                    db.execute("UPDATE messages SET anchor=json_set(anchor,'$.attachmentId',?3) WHERE task_id=?1
                        AND json_extract(anchor,'$.attachmentId')=?2 AND quote_of=?4", params![task, from, to, field(&post, "id")])?;
                }
            }
            Ok(Value::Null)
        }
        "attachment-unstage" => {
            let id = required(p,"id",64)?;
            let row = query(db, ROW, "WHERE task_id=?1 AND id=?2 AND remote=0
                AND EXISTS(SELECT 1 FROM staged_excerpts WHERE task_id=?1 AND id=?2)
                AND NOT EXISTS(SELECT 1 FROM messages m,json_each(m.attachments) a
                    WHERE m.task_id=?1 AND json_extract(a.value,'$.id')=?2)",params![task,id])?.pop();
            if row.is_some() {
                db.execute("DELETE FROM chat_attachments WHERE task_id=?1 AND id=?2",params![task,id])?;
            }
            Ok(row.unwrap_or(Value::Null))
        }
        "attachment-digest" => {
            db.execute("UPDATE chat_attachments SET sha256=?3 WHERE task_id=?1 AND id=?2 AND sha256 IS NULL AND remote=1",
                params![task,required(p,"id",64)?,required(p,"sha256",64)?])?;
            Ok(Value::Null)
        }
        "attachment-row" => {
            if let Some(message) = p.get("messageId") {
                let post = by_id(db, MESSAGES, message.as_str().ok_or("Missing message.")?)?;
                let items = &post["attachments"];
                if post["taskId"] != task || !items.as_array().is_some_and(|a| a.iter().any(|item| item["id"] == p["id"])) {
                    return Err("Attachment is not on this post.".into());
                }
            }
            let id = required(p, "id", 64)?;
            query(db, ROW, "WHERE task_id=?1 AND id=?2", params![task, id])?
                .pop()
                .ok_or_else(|| "That file is not on this card.".into())
        }
        "attachment-find" => Ok(query(
            db,
            ROW,
            "WHERE task_id=?1 AND sha256=?2 AND remote=0 AND room_id IS ?3
             AND NOT EXISTS(SELECT 1 FROM deleted_room_files d WHERE d.room_id=?3 AND d.id=chat_attachments.id)
             AND NOT EXISTS(SELECT 1 FROM staged_excerpts s WHERE s.task_id=?1 AND s.id=chat_attachments.id)
             AND NOT EXISTS(SELECT 1 FROM messages m,json_each(m.attachments) a
                WHERE m.task_id=?1 AND m.quote_part=1 AND json_extract(a.value,'$.id')=chat_attachments.id)
             ORDER BY created_at LIMIT 1",
            params![task, required(p, "sha256", 64)?, optional(p, "roomId", 160)?],
        )?
        .pop()
        .unwrap_or(Value::Null)),
        "attachment-save" => {
            by_id(db, TASKS, task)?;
            let id = required(p, "id", 64)?;
            if !valid_id(id) {
                return Err("Invalid attachment ID.".into());
            }
            let mime = required(p, "mime", 120)?;
            if !allowed(mime) {
                return Err("This file type is not supported.".into());
            }
            let size = p["size"].as_i64().filter(|n| *n > 0 && *n as u64 <= MAX_FILE_BYTES).ok_or("Invalid file size.")?;
            let name = clean_name(optional(p, "name", 400)?.unwrap_or("file"));
            let dims = |k: &str| p[k].as_i64().filter(|n| *n > 0 && *n <= 100_000);
            let (w, h) = if is_image(mime) { (dims("w"), dims("h")) } else { (None, None) };
            db.execute(
                "INSERT INTO chat_attachments(task_id,id,kind,name,mime,size,w,h,sha256,room_id,remote,created_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,0,?11)
                 ON CONFLICT(task_id,id) DO UPDATE SET remote=0,
                   sha256=coalesce(chat_attachments.sha256,excluded.sha256),
                   w=coalesce(chat_attachments.w,excluded.w),h=coalesce(chat_attachments.h,excluded.h)",
                params![task, id, kind_of(mime), name, mime, size, w, h, optional(p, "sha256", 64)?,
                    optional(p, "roomId", 160)?, now()],
            )?;
            if p["excerpt"] == true {
                if db.prepare("SELECT 1 FROM messages m,json_each(m.attachments) a WHERE m.task_id=?1 AND json_extract(a.value,'$.id')=?2")?
                    .exists(params![task,id])? {
                    return Err("This excerpt has already been posted.".into());
                }
                let post = required(p, "excerptPost", 64)?;
                if !valid_id(post) { return Err("Missing excerpt post ID.".into()); }
                db.execute("INSERT OR REPLACE INTO staged_excerpts(task_id,id,staged_at,post_id) VALUES(?1,?2,?3,?4)",
                    params![task,id,now(),post])?;
            }
            let row = query(db, ROW, "WHERE task_id=?1 AND id=?2", params![task, id])?
                .pop()
                .ok_or("The file was not saved.")?;
            let mut out = public(&row);
            // The name given now (a deduplicated upload keeps its first row).
            out["name"] = json!(name);
            Ok(out)
        }
        _ => Err("Unknown attachment operation.".into()),
    }
}

/// The `attachments` of a new local post: IDs (or objects with an `id`) of files added to this
/// card with `attachment.add`. Returns the JSON to store, or None.
pub(super) fn for_post(db: &Connection, task: &str, p: &Value) -> Result<Option<String>> {
    let Some(list) = p.get("attachments").filter(|v| !v.is_null()) else {
        return Ok(None);
    };
    let list = list.as_array().ok_or("attachments must be a list.")?;
    if list.len() > MAX_ATTACHMENTS {
        return Err(format!("Attach at most {MAX_ATTACHMENTS} files to one message.").into());
    }
    let mut out: Vec<Value> = Vec::new();
    for item in list {
        let id = item.as_str().or_else(|| item["id"].as_str()).ok_or("Each attachment needs its id.")?;
        if out.iter().any(|a| a["id"] == id) {
            continue;
        }
        let row = query(db, ROW, "WHERE task_id=?1 AND id=?2", params![task, id])?
            .pop()
            .ok_or("Add the file to this card before posting it.")?;
        let mut entry = public(&row);
        if let Some(name) = item["name"].as_str().filter(|s| !s.trim().is_empty()) {
            entry["name"] = json!(clean_name(name));
        }
        out.push(entry);
    }
    Ok((!out.is_empty()).then(|| Value::Array(out).to_string()))
}

/// The attachments of a post another device synced: each is checked (ID, allowed type, size,
/// name) and remembered for this card as a relay file of `room`. Malformed entries are
/// dropped; the post itself still arrives. Returns the IDs for `for_post`.
pub(super) fn import_remote(db: &Connection, task: &str, room: &str, raw: &Value) -> Result<Vec<Value>> {
    let mut ids = Vec::new();
    for item in raw.as_array().into_iter().flatten().take(MAX_ATTACHMENTS) {
        let Some(id) = item["id"].as_str().filter(|id| valid_id(id)) else { continue };
        let Some(mime) = item["mime"].as_str().filter(|m| allowed(m)) else { continue };
        let Some(size) = item["size"].as_i64().filter(|n| *n > 0 && *n as u64 <= MAX_FILE_BYTES) else { continue };
        let name = clean_name(item["name"].as_str().unwrap_or("file"));
        let dims = |k: &str| item[k].as_i64().filter(|n| *n > 0 && *n <= 100_000);
        let (w, h) = if is_image(mime) { (dims("w"), dims("h")) } else { (None, None) };
        db.execute(
            "INSERT OR IGNORE INTO chat_attachments(task_id,id,kind,name,mime,size,w,h,sha256,room_id,remote,created_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,NULL,?9,1,?10)",
            params![task, id, kind_of(mime), name, mime, size, w, h, room, now()],
        )?;
        ids.push(json!({"id": id, "name": name}));
    }
    Ok(ids)
}

/// Files the relay deleted from `room` to free space (`[{seq, id, by, at}]`). Malformed rows
/// are dropped.
pub(super) fn import_deleted(db: &Connection, room: &str, rows: &Value) -> Result<()> {
    for row in rows.as_array().into_iter().flatten() {
        let Some(id) = row["id"].as_str().filter(|id| valid_id(id)) else { continue };
        let Some(seq) = row["seq"].as_i64().filter(|n| *n >= 0) else { continue };
        let Some(at) = row["at"].as_i64().filter(|n| *n > 0) else { continue };
        let by: String = row["by"].as_str().unwrap_or("").chars().filter(|c| !c.is_control()).take(80).collect();
        db.execute(
            "INSERT INTO deleted_room_files(room_id,id,seq,deleted_by,deleted_at) VALUES(?1,?2,?3,?4,?5)
             ON CONFLICT(room_id,id) DO UPDATE SET seq=max(seq,excluded.seq)",
            params![room, id, seq, by.trim(), at],
        )?;
    }
    Ok(())
}

/// Marks the attachments of thread rows whose file was deleted: `deletedAt` and `deletedBy`.
pub(super) fn mark_deleted(db: &Connection, task: &str, rows: &mut [Value]) -> Result<()> {
    let gone = db
        .prepare_cached(
            "SELECT a.id,d.deleted_by,d.deleted_at FROM deleted_room_files d
             JOIN chat_attachments a ON a.id=d.id AND a.room_id=d.room_id WHERE a.task_id=?1",
        )?
        .query_map([task], |r| Ok((r.get::<_, String>(0)?, (r.get::<_, String>(1)?, r.get::<_, i64>(2)?))))?
        .collect::<std::result::Result<std::collections::HashMap<_, _>, _>>()?;
    if gone.is_empty() {
        return Ok(());
    }
    for item in rows.iter_mut().filter_map(|row| row["attachments"].as_array_mut()).flatten() {
        if let Some((by, at)) = item["id"].as_str().and_then(|id| gone.get(id)) {
            item["deletedBy"] = json!(by);
            item["deletedAt"] = json!(at);
        }
    }
    Ok(())
}

/// Reveals a cached attachment in Finder / Explorer.
pub(crate) fn reveal(path: &Path) -> std::result::Result<(), String> {
    super::card_tools::reveal_folder(path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0];

    #[test]
    fn types_come_from_bytes_and_a_safe_list() {
        assert_eq!(detect(PNG, "x.jpg", None), "image/png", "magic wins over the name");
        assert_eq!(detect(&[0xff, 0xd8, 0xff, 0xe0], "a", None), "image/jpeg");
        assert_eq!(detect(b"GIF89a....", "a.gif", None), "image/gif");
        assert_eq!(detect(b"RIFF\0\0\0\0WEBPVP8 ", "a.webp", None), "image/webp");
        assert_eq!(detect(b"%PDF-1.7", "spec", None), "application/pdf");
        assert_eq!(detect(b"# Notes", "notes.md", None), "text/markdown");
        assert_eq!(detect(b"a,b", "t.CSV", None), "text/csv");
        assert_eq!(detect(b"PK\x03\x04..", "r.docx", None), DOCX);
        assert_eq!(detect(b"not a zip", "r.docx", None), OCTET, "a zip type needs zip bytes");
        assert_eq!(detect(b"<svg xmlns='http://www.w3.org/2000/svg'/>", "logo.svg", Some("image/svg+xml")), OCTET);
        assert_eq!(detect(b"<html>", "x.html", Some("text/html")), OCTET);
        assert_eq!(detect(b"<html>", "x.png", Some("image/png")), OCTET, "a declared image needs image bytes");
        assert_eq!(detect(b"{}", "data", Some("application/json")), "application/json");
        assert_eq!(kind_of("image/png"), "image");
        assert_eq!(kind_of("application/pdf"), "file");
        assert!(!allowed("image/svg+xml"));
    }

    #[test]
    fn names_and_cache_extensions_are_safe() {
        assert_eq!(clean_name("../../etc/passwd"), "passwd");
        assert_eq!(clean_name("C:\\Users\\kj\\shot.png"), "shot.png");
        assert_eq!(clean_name(".env"), "env");
        assert_eq!(clean_name("a\nb\u{0}.png"), "ab.png");
        assert_eq!(clean_name("ภาพหน้าจอ.png"), "ภาพหน้าจอ.png");
        assert_eq!(clean_name(""), "file");
        let long = clean_name(&format!("{}.png", "x".repeat(300)));
        assert_eq!(long.chars().count(), 120);
        assert!(long.ends_with(".png"));
        assert_eq!(cache_ext("image/jpeg", "x.exe"), "jpg");
        assert_eq!(cache_ext(OCTET, "model.blend"), "blend", "the original extension is kept");
        assert_eq!(cache_ext(OCTET, "run.command"), "bin");
        assert_eq!(cache_ext(OCTET, "page.HTML"), "bin");
        assert_eq!(cache_ext(OCTET, "logo.svg"), "bin");
        assert_eq!(cache_ext(OCTET, "a.b/../c"), "bin");
        assert_eq!(cache_ext(OCTET, "noext"), "bin");
        assert!(valid_id("11111111-1111-4111-8111-111111111111"));
        assert!(!valid_id("../11111111-1111-4111-8111-111111111111"));
        assert!(!valid_id("11111111111141118111111111111111"), "hyphenated form only");
    }
}
