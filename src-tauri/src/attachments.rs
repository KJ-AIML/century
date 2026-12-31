//! Chat attachments on the desktop: `attachment.add` / `attachment.get` / `attachment.open` /
//! `attachment.reveal`, and what `century-board` prints for them.
//!
//! A card linked to a relay room (a Space channel, or a Cloud Relay group) uploads each file to
//! the room (`POST /r/<room>/v1/files`, team-bridge `file-upload`) and other devices download
//! it on demand (`file-get`). A Local card keeps its files on this device only. Either way the
//! bytes are cached under `<app data>/attachments/<room or card>/<id>.<ext>` (0600), named from
//! the ID and a safe extension only (store/attachments.rs).

use crate::store::attachments::{
    cache_ext, clean_name, detect, is_image, magic_matches, public, valid_id, MAX_FILE_BYTES,
};
use crate::team::Team;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::io::Read;
use std::path::{Path, PathBuf};
use uuid::Uuid;

/// `dataUrl` (inline preview) for images up to the full file cap: the window has no asset
/// protocol, so a large image can only show this way.
const DATA_URL_LIMIT: u64 = MAX_FILE_BYTES;
/// `text` (a preview) for text-like files up to this size.
const TEXT_PREVIEW_LIMIT: u64 = 200 * 1024;
const TEXT_MIMES: &[&str] = &["text/plain", "text/markdown", "text/csv", "application/json"];

fn cache_root(team: &Team) -> PathBuf {
    team.db_path()
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."))
        .join("attachments")
}

/// `<root>/<key>/`, created private. `key` is a room or card ID (never a file name).
pub(crate) fn cache_dir(team: &Team, key: &str) -> Result<PathBuf, String> {
    if key.is_empty() || key.len() > 160 || !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Invalid attachment folder.".into());
    }
    let root = cache_root(team);
    let dir = root.join(key);
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not prepare the attachment cache: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&root, std::fs::Permissions::from_mode(0o700));
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    Ok(dir)
}

pub(crate) fn write_private(path: &Path, bytes: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(|e| format!("Could not cache the file: {e}"))?;
    file.write_all(bytes).map_err(|e| format!("Could not cache the file: {e}"))
}

/// The relay link (team binding) of a card: its room ID and invitation, if it has one.
fn room_link(team: &Team, task: &str) -> Result<Option<(String, Value)>, String> {
    let links = team.store().team("team-bindings", &json!({}))?;
    for link in links.as_array().into_iter().flatten() {
        if link["taskId"] == task {
            if let (Some(room), Some(path)) = (link["hostTask"].as_str(), link["path"].as_str()) {
                if let Ok(invite) = crate::team::read_invite(Path::new(path)) {
                    return Ok(Some((room.to_owned(), invite)));
                }
            }
        }
    }
    Ok(None)
}

pub(crate) fn read_source(p: &Value) -> Result<(Vec<u8>, String), String> {
    let given_name = p["name"].as_str().filter(|s| !s.trim().is_empty());
    if let Some(path) = p["path"].as_str().filter(|s| !s.trim().is_empty()) {
        let path = Path::new(path);
        if !path.is_absolute() {
            return Err("Choose a file by its full path.".into());
        }
        let meta = std::fs::metadata(path).map_err(|e| format!("Could not read the file: {e}"))?;
        if !meta.is_file() {
            return Err("Choose a file, not a folder.".into());
        }
        if meta.len() > MAX_FILE_BYTES {
            return Err("Files are 25 MB at most.".into());
        }
        let mut bytes = Vec::with_capacity(meta.len() as usize);
        std::fs::File::open(path)
            .and_then(|f| f.take(MAX_FILE_BYTES + 1).read_to_end(&mut bytes))
            .map_err(|e| format!("Could not read the file: {e}"))?;
        let name = given_name
            .map(str::to_owned)
            .or_else(|| path.file_name().map(|n| n.to_string_lossy().into_owned()))
            .unwrap_or_else(|| "file".into());
        return Ok((bytes, name));
    }
    let data = p["dataBase64"].as_str().ok_or("Choose a file to attach.")?;
    // `data:image/png;base64,....` or the bare base64 text.
    let data = data.split_once("base64,").map(|(_, b)| b).unwrap_or(data);
    if data.len() as u64 > MAX_FILE_BYTES / 3 * 4 + 8 {
        return Err("Files are 25 MB at most.".into());
    }
    let bytes = STANDARD
        .decode(data.trim())
        .map_err(|_| "The file data is not valid base64.".to_owned())?;
    Ok((bytes, given_name.unwrap_or("file").to_owned()))
}

fn valid_excerpt(mime: &str, bytes: &[u8]) -> bool {
    match mime {
        "image/png" => bytes.len() <= 512 * 1024 && bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "text/plain" => bytes.len() <= 128 * 1024 && !bytes.contains(&0) &&
            std::str::from_utf8(bytes).is_ok_and(|s| s.replace("\r\n","\n").replace('\r',"\n").lines().count() <= 100),
        _ => false,
    }
}

/// `attachment.add { taskId, path? | dataBase64?, name?, mime?, excerpt? }` -> the attachment object.
pub(crate) fn add(team: &Team, p: &Value) -> Result<Value, String> {
    let task = p["taskId"].as_str().filter(|s| !s.is_empty()).ok_or("Missing taskId.")?;
    team.store().apply("task.get", json!({"taskId": task}))?;
    let (bytes, raw_name) = read_source(p)?;
    if bytes.is_empty() {
        return Err("The file is empty.".into());
    }
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err("Files are 25 MB at most.".into());
    }
    let name = clean_name(&raw_name);
    let mime = detect(&bytes, &name, p["mime"].as_str());
    let excerpt = p["excerpt"] == true;
    if excerpt && !p["excerptPost"].as_str().is_some_and(valid_id) {
        return Err("Missing excerpt post ID.".into());
    }
    if excerpt && (!p["path"].is_null() || !valid_excerpt(&mime,&bytes)) {
        return Err("Choose a PNG up to 512 KiB or up to 100 lines of plain text (128 KiB).".into());
    }
    let (w, h) = if is_image(&mime) {
        let size = imagesize::blob_size(&bytes).map_err(|_| "This image could not be read.".to_owned())?;
        (Some(size.width as i64), Some(size.height as i64))
    } else {
        (None, None)
    };
    let sha = format!("{:x}", Sha256::digest(&bytes));
    let link = room_link(team, task)?;
    let room = link.as_ref().map(|(room, _)| room.clone());
    // The same bytes on this card again: one file.
    let found = team.store().team("attachment-find", &json!({"taskId": task, "sha256": sha, "roomId": room}))?;
    if !excerpt && !found.is_null() {
        let mut out = public(&found);
        out["name"] = json!(name);
        return Ok(out);
    }
    let key = room.clone().unwrap_or_else(|| task.to_owned());
    let dir = cache_dir(team, &key)?;
    let ext = cache_ext(&mime, &name);
    let id = if let Some((_, invite)) = &link {
        let staging = dir.join(format!(".upload-{}", Uuid::new_v4()));
        write_private(&staging, &bytes)?;
        let sent = team.file_bridge(
            "file-upload",
            task,
            &json!({"invite": invite, "file": staging, "mime": mime, "name": name, "excerptPost": if excerpt { p["excerptPost"].clone() } else { Value::Null }}),
        );
        let uploaded = match sent {
            Ok(v) => v,
            Err(err) => {
                let _ = std::fs::remove_file(&staging);
                return Err(err);
            }
        };
        if excerpt && uploaded["mime"] != mime {
            let _ = std::fs::remove_file(&staging);
            return Err("A fresh, unposted excerpt is required.".into());
        }
        let id = uploaded["id"].as_str().filter(|id| valid_id(id)).map(str::to_owned);
        let Some(id) = id else {
            let _ = std::fs::remove_file(&staging);
            return Err("The Cloud Relay did not return a file ID.".into());
        };
        let target = dir.join(format!("{id}.{ext}"));
        if target.exists() {
            let _ = std::fs::remove_file(&staging);
        } else if std::fs::rename(&staging, &target).is_err() {
            let _ = std::fs::remove_file(&staging);
        }
        id
    } else {
        let id = Uuid::new_v4().to_string();
        write_private(&dir.join(format!("{id}.{ext}")), &bytes)?;
        id
    };
    team.store().team(
        "attachment-save",
        &json!({"taskId": task, "id": id, "name": name, "mime": mime, "size": bytes.len(),
            "w": w, "h": h, "sha256": sha, "roomId": room,"excerpt":excerpt,"excerptPost":p["excerptPost"]}),
    )
}

/// Uploads the files that waiting posts of this link need and its room does not have. A post with
/// such a file is refused by the relay, and every later post of the link waits behind it.
pub(crate) fn send_waiting(team: &Team, link: &Value, invite: &Value) -> Result<(), String> {
    let (task, room) = (link["taskId"].as_str().ok_or("Missing taskId.")?, link["hostTask"].as_str().ok_or("Missing room.")?);
    let rows = team.store().team("attachment-waiting", &json!({"taskId": task, "sessionId": link["sessionId"], "roomId": room}))?;
    for row in rows.as_array().into_iter().flatten() {
        let (id, mime, name) = (row["id"].as_str().unwrap_or(""), row["mime"].as_str().unwrap_or(""), row["name"].as_str().unwrap_or("file"));
        let ext = cache_ext(mime, name);
        let file = cache_dir(team, row["roomId"].as_str().unwrap_or(task))?.join(format!("{id}.{ext}"));
        let mut moved = json!({"taskId": task, "id": id, "roomId": room});
        match std::fs::metadata(&file) {
            Ok(_) => {
                let sent = team.file_bridge("file-upload", task,
                    &json!({"invite": invite, "file": file, "mime": mime, "name": name, "excerptPost": row["excerptPost"]}))?;
                let to = sent["id"].as_str().filter(|id| valid_id(id)).ok_or("The Cloud Relay did not return a file ID.")?;
                let kept = cache_dir(team, room)?.join(format!("{to}.{ext}"));
                if !kept.exists() {
                    write_private(&kept, &std::fs::read(&file).map_err(|e| format!("Could not read the file: {e}"))?)?;
                }
                moved["to"] = json!(to);
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("Could not read the file: {e}")),
        }
        team.store().team("attachment-moved", &moved)?;
    }
    Ok(())
}

/// Only a dedicated, still-unposted excerpt can be removed by this operation.
pub(crate) fn unstage(team: &Team, p: &Value) -> Result<Value, String> {
    let row = team.store().team("attachment-unstage", p)?;
    if let Some(id) = row["id"].as_str().filter(|s| valid_id(s)) {
        let key = row["roomId"].as_str().or(row["taskId"].as_str()).ok_or("Missing card.")?;
        let ext = cache_ext(row["mime"].as_str().unwrap_or(""), row["name"].as_str().unwrap_or(""));
        let path = cache_dir(team, key)?.join(format!("{id}.{ext}"));
        if let Err(err) = std::fs::remove_file(path) {
            if err.kind() != std::io::ErrorKind::NotFound { return Err(err.to_string()); }
        }
    }
    Ok(Value::Null)
}

/// The cached file of one attachment (downloaded from the room when missing).
pub(crate) fn ensure_cached(team: &Team, task: &str, id: &str) -> Result<(Value, PathBuf), String> {
    if !valid_id(id) {
        return Err("Invalid attachment ID.".into());
    }
    let row = team.store().team("attachment-row", &json!({"taskId": task, "id": id}))?;
    let mime = row["mime"].as_str().unwrap_or("application/octet-stream").to_owned();
    let name = row["name"].as_str().unwrap_or("file").to_owned();
    let room = row["roomId"].as_str().map(str::to_owned);
    let dir = cache_dir(team, room.as_deref().unwrap_or(task))?;
    let path = dir.join(format!("{id}.{}", cache_ext(&mime, &name)));
    if path.is_file() {
        return Ok((row, path));
    }
    if !row["deletedAt"].is_null() {
        return Err("This file was deleted to free space.".into());
    }
    let Some(room) = room else {
        return Err("This file is no longer on this device.".into());
    };
    let (linked_room, invite) = room_link(team, task)?
        .ok_or("This card is no longer linked to its channel, so the file cannot be downloaded.")?;
    if linked_room != room {
        return Err("This file belongs to another room.".into());
    }
    let staging = dir.join(format!(".download-{}", Uuid::new_v4()));
    let fetched = team.file_bridge("file-get", task, &json!({"invite": invite, "id": id, "dest": staging}));
    let checked = fetched.and_then(|_| {
        let bytes = std::fs::read(&staging).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_FILE_BYTES || Some(bytes.len() as i64) != row["size"].as_i64() {
            return Err("The downloaded file does not match its message.".to_owned());
        }
        if !magic_matches(&mime, &bytes) {
            return Err("The downloaded file does not match its type.".to_owned());
        }
        Ok(())
    });
    if let Err(err) = checked {
        let _ = std::fs::remove_file(&staging);
        return Err(err);
    }
    if std::fs::rename(&staging, &path).is_err() {
        let _ = std::fs::remove_file(&staging);
        if !path.is_file() {
            return Err("Could not cache the file.".into());
        }
    }
    Ok((row, path))
}

fn described(row: &Value, path: &Path) -> Value {
    let mut out = public(row);
    out["path"] = json!(path);
    if is_image(row["mime"].as_str().unwrap_or("")) && out.get("w").is_none() {
        if let Ok(size) = imagesize::size(path) {
            out["w"] = json!(size.width);
            out["h"] = json!(size.height);
        }
    }
    out
}

/// `attachment.get { taskId, id, dataUrl? }` -> `{ id, kind, name, mime, size, w?, h?, path,
/// dataUrl? (images, when asked), text? (text, Markdown, CSV and JSON up to 200 KB, UTF-8 lossy) }`.
pub(crate) fn get(team: &Team, p: &Value) -> Result<Value, String> {
    let task = p["taskId"].as_str().filter(|s| !s.is_empty()).ok_or("Missing taskId.")?;
    let id = p["id"].as_str().ok_or("Missing id.")?;
    let (row, path) = ensure_cached(team, task, id)?;
    let mut out = described(&row, &path);
    // Files imported before the relay supplied hashes need a digest before an
    // anchored quote can be queued. Pin the downloaded bytes once.
    if row["remote"] == 1 && row["sha256"].is_null() && p["dataUrl"] == true {
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        team.store().team("attachment-digest",&json!({"taskId":task,"id":id,
            "sha256":format!("{:x}",Sha256::digest(&bytes))}))?;
    }
    let mime = row["mime"].as_str().unwrap_or("");
    if p["dataUrl"] == true && is_image(mime) && row["size"].as_u64().is_some_and(|n| n <= DATA_URL_LIMIT) {
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        out["dataUrl"] = json!(format!("data:{mime};base64,{}", STANDARD.encode(bytes)));
    }
    let source = p["sourceText"] == true && mime == "application/octet-stream" && row["name"].as_str()
        .is_some_and(|name| crate::store::card_tools::source_name(name));
    if (TEXT_MIMES.contains(&mime) || source) && row["size"].as_u64().is_some_and(|n| n <= TEXT_PREVIEW_LIMIT) {
        let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
        // Hash original bytes, not a lossy UTF-8 round trip.
        out["contentHash"] = json!(format!("{:x}", Sha256::digest(&bytes)));
        if !source || (!bytes.contains(&0) && std::str::from_utf8(&bytes).is_ok()) {
            out["text"] = json!(String::from_utf8_lossy(&bytes));
        }
    }
    Ok(out)
}

/// `attachment.open` (default app) and `attachment.reveal` (Finder / Explorer).
pub(crate) fn open_or_reveal(team: &Team, p: &Value, reveal: bool, launch: bool) -> Result<Value, String> {
    let task = p["taskId"].as_str().filter(|s| !s.is_empty()).ok_or("Missing taskId.")?;
    let id = p["id"].as_str().ok_or("Missing id.")?;
    let (row, path) = ensure_cached(team, task, id)?;
    if launch {
        if reveal {
            crate::store::attachments::reveal(&path)?;
        } else {
            open_default(&path)?;
        }
    }
    let mut out = described(&row, &path);
    out[if reveal { "revealed" } else { "opened" }] = json!(launch);
    Ok(out)
}

fn open_default(path: &Path) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let mut command = std::process::Command::new("/usr/bin/open");
    #[cfg(windows)]
    let mut command = std::process::Command::new("explorer.exe");
    #[cfg(all(not(windows), not(target_os = "macos")))]
    let mut command = std::process::Command::new("xdg-open");
    command
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("Could not open the file: {e}"))
}

/// File types a post's path may open with the default app: documents, images, media and
/// archives, never programs, scripts, app bundles, shortcuts or web pages.
const OPENABLE: &[&str] = &[
    "pdf", "md", "markdown", "txt", "csv", "tsv", "json", "log", "rtf", "png", "jpg", "jpeg", "gif", "webp", "heic", "bmp", "tif", "tiff",
    "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "pages", "numbers", "key", "epub",
    "mp3", "wav", "m4a", "mp4", "mov", "webm", "zip",
];

/// File paths an agent's post names: absolute ones, project-relative ones and bare file names
/// after a folder it named ("Files in share-resources/x/: a.pdf, b.md"). Pure text handling.
pub(crate) fn mentioned_paths(body: &str) -> Vec<String> {
    static PATH: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let re = PATH.get_or_init(|| {
        regex::Regex::new(r#"(?:[A-Za-z]:[\\/]|~/|/)?(?:[\w.@+-]+[\\/])*[\w@+-][\w.@ +-]*?\.[A-Za-z0-9]{1,8}\b|(?:[A-Za-z]:[\\/]|~/|/)?(?:[\w.@+-]+[\\/])+"#)
            .expect("valid path pattern")
    });
    static URL: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    let url = URL.get_or_init(|| regex::Regex::new(r"(?i)\b[a-z][a-z0-9+.-]*://\S+").expect("valid url pattern"));
    let body = url.replace_all(body, " ");
    let mut out: Vec<String> = Vec::new();
    let mut folders: Vec<String> = Vec::new();
    for m in re.find_iter(&body).take(64) {
        let text = m.as_str().trim();
        if text.contains("://") || text.len() < 3 {
            continue;
        }
        if text.ends_with('/') || text.ends_with('\\') {
            folders.push(text.to_owned());
            continue;
        }
        if !text.contains('/') && !text.contains('\\') {
            for folder in &folders {
                out.push(format!("{folder}{text}"));
            }
        }
        out.push(text.to_owned());
    }
    out.dedup();
    out
}

/// The files a post names that exist on this device, inside the card's project folder (where
/// share-resources/ lives), of a type that is safe to open. Canonical paths, at most 12.
pub(crate) fn locate(root: &Path, body: &str) -> Vec<PathBuf> {
    let Ok(root) = root.canonicalize() else { return Vec::new() };
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from);
    let base = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut found: Vec<PathBuf> = Vec::new();
    for text in mentioned_paths(body) {
        let candidates: Vec<PathBuf> = if let Some(rest) = text.strip_prefix("~/") {
            home.iter().map(|h| h.join(rest)).collect()
        } else if Path::new(&text).is_absolute() {
            vec![PathBuf::from(&text)]
        } else {
            // "emblem-ws/share-resources/x.pdf" when the project folder is emblem-ws.
            let mut c = vec![root.join(&text)];
            if let Some(rest) = text.strip_prefix(&format!("{base}/")) {
                c.push(root.join(rest));
            }
            c
        };
        for path in candidates {
            let Ok(real) = path.canonicalize() else { continue };
            let ext = real.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            let source = real.file_name().and_then(|n| n.to_str()).is_some_and(crate::store::card_tools::source_name);
            if real.starts_with(&root) && real.is_file() && (OPENABLE.contains(&ext.as_str()) || source) && !found.contains(&real) {
                found.push(real);
            }
        }
        if found.len() >= 12 {
            break;
        }
    }
    found
}

fn located_post(team: &Team, p: &Value) -> Result<Value, String> {
    let task = p["taskId"].as_str().filter(|s| !s.is_empty()).ok_or("Missing taskId.")?;
    let message = p["messageId"].as_str().filter(|s| !s.is_empty()).ok_or("Missing messageId.")?;
    team.store().team("attachment-message-paths", &json!({"taskId": task, "messageId": message}))
}

fn located_in(team: &Team, p: &Value) -> Result<Vec<PathBuf>, String> {
    let row = located_post(team, p)?;
    Ok(match row["root"].as_str() {
        Some(root) => locate(Path::new(root), row["body"].as_str().unwrap_or("")),
        None => Vec::new(),
    })
}

/// `file.located {taskId, messageId}`: the files an agent's post names that exist here
/// (`[{path, name, size}]`), so the chat can offer Open / Show in Finder for them.
pub(crate) fn located(team: &Team, p: &Value) -> Result<Value, String> {
    Ok(json!(located_in(team, p)?.iter().map(|path| json!({
        "path": path.to_string_lossy(),
        "name": path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        "size": std::fs::metadata(path).map(|m| m.len()).unwrap_or(0),
    })).collect::<Vec<_>>()))
}

// Match the exact canonical path issued by file.located. Reading it then uses the open-handle
// checks of file.view, and also allows dot folders and Git-ignored ones (ProjectFiles::named_by_post).
pub(crate) fn located_target(team: &Team, p: &Value) -> Result<(PathBuf, PathBuf), String> {
    let row = located_post(team, p)?;
    let root = PathBuf::from(row["root"].as_str().ok_or("Missing project.")?);
    let wanted = p["path"].as_str().ok_or("Missing path.")?;
    let path = locate(&root, row["body"].as_str().unwrap_or("")).into_iter()
        .find(|f| f.to_str() == Some(wanted))
        .ok_or("This file is no longer on this device.")?;
    Ok((root, path))
}

pub(crate) fn media_source(team: &Team, p: &Value) -> Result<(std::fs::File, &'static str), String> {
    let task = p["taskId"].as_str().ok_or("Missing task.")?;
    let mut parts = p["resource"].as_str().unwrap_or("").splitn(3, ':');
    let kind = parts.next().unwrap_or("");
    let message = parts.next().ok_or("Missing message.")?;
    let value = parts.next().ok_or("Missing file.")?;
    let (root, path, name) = match kind {
        "located" => {
            let (root, path) = located_target(team, &json!({"taskId": task, "messageId": message, "path": value}))?;
            (root, path, value.to_owned())
        }
        "attachment" => {
            let row = team.store().team("attachment-row", &json!({"taskId":task,"messageId":message,"id":value}))?;
            let name = row["name"].as_str().unwrap_or("").to_owned();
            let (_, path) = ensure_cached(team, task, value)?;
            let root = team.db_path().parent().ok_or("Missing cache.")?.to_owned();
            (root, path, name)
        }
        _ => return Err("Unsupported media resource.".into()),
    };
    let mime = match Path::new(&name).extension().and_then(|s| s.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "pdf" => "application/pdf",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mov" => "video/quicktime",
        _ => return Err("Unsupported media type.".into()),
    };
    let file = crate::store::card_tools::media_file(root, &path, kind == "attachment").map_err(|e| e.to_string())?;
    Ok((file, mime))
}

pub(crate) fn view_located(team: &Team, p: &Value) -> Result<Value, String> {
    let (root, path) = located_target(team, p)?;
    crate::store::card_tools::located_preview(root, &path).map_err(|e| e.to_string())
}

/// `file.openLocated {taskId, messageId, path, reveal?}`: opens (or shows) one of those files;
/// the path must be one the post names (checked again here).
pub(crate) fn open_located(team: &Team, p: &Value, launch: bool) -> Result<Value, String> {
    let wanted = p["path"].as_str().ok_or("Missing path.")?;
    let path = located_in(team, p)?
        .into_iter()
        .find(|f| f.to_string_lossy() == wanted)
        .ok_or("This file is no longer on this device.")?;
    if p["reveal"] != true && !path.extension().and_then(|e| e.to_str())
        .is_some_and(|e| OPENABLE.contains(&e.to_ascii_lowercase().as_str())) {
        return Err("Open source files in the panel.".into());
    }
    if !launch {
        return Ok(json!({"path": path.to_string_lossy(), "opened": false}));
    }
    if p["reveal"] == true {
        crate::store::attachments::reveal(&path)?;
    } else {
        open_default(&path)?;
    }
    Ok(json!(true))
}

/// `file.previewLocated {taskId, messageId, path}` -> `{text}`: the start of a small text file
/// (Markdown, text, CSV, TSV, JSON, log; 200 KB at most) one of those posts names, for the card's
/// Preview. `text` is null for other files.
pub(crate) fn preview_located(team: &Team, p: &Value) -> Result<Value, String> {
    let path = PathBuf::from(open_located(team, p, false)?["path"].as_str().unwrap_or_default());
    let textual = path
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| matches!(e.to_ascii_lowercase().as_str(), "md" | "markdown" | "txt" | "csv" | "tsv" | "json" | "log"));
    let small = std::fs::metadata(&path).is_ok_and(|m| m.len() <= TEXT_PREVIEW_LIMIT);
    if !textual || !small {
        return Ok(json!({"text": null}));
    }
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    Ok(json!({"text": String::from_utf8_lossy(&bytes)}))
}

/// One line an agent reads for an attachment: `[image: PATH (name, WxH)]` or
/// `[file: PATH (name, size)]`, downloading on demand.
fn line(team: &Team, task: &str, attachment: &Value) -> (String, Option<PathBuf>) {
    let id = attachment["id"].as_str().unwrap_or("");
    let kind = attachment["kind"].as_str().unwrap_or("file");
    let name = attachment["name"].as_str().unwrap_or("file");
    match ensure_cached(team, task, id) {
        Ok((row, path)) => {
            let info = described(&row, &path);
            let detail = if kind == "image" {
                match (info["w"].as_i64(), info["h"].as_i64()) {
                    (Some(w), Some(h)) => format!("{name}, {w}x{h}"),
                    _ => name.to_owned(),
                }
            } else {
                format!("{name}, {}", human_size(info["size"].as_u64().unwrap_or(0)))
            };
            (format!("[{kind}: {} ({detail})]", path.display()), Some(path))
        }
        Err(err) => (format!("[{kind} unavailable: {name} ({err})]"), None),
    }
}

fn human_size(n: u64) -> String {
    if n >= 1024 * 1024 {
        format!("{:.1} MB", n as f64 / (1024.0 * 1024.0))
    } else if n >= 1024 {
        format!("{:.1} KB", n as f64 / 1024.0)
    } else {
        format!("{n} B")
    }
}

/// Adds `path` to each attachment and a `files` list of `[image: ...]` / `[file: ...]` lines
/// to each message row that has attachments (century-board thread / inbox / wait).
pub(crate) fn annotate(team: &Team, rows: &mut Value) {
    for row in rows.as_array_mut().into_iter().flatten() {
        let Some(task) = row["taskId"].as_str().map(str::to_owned) else { continue };
        let Some(list) = row["attachments"].as_array_mut().filter(|l| !l.is_empty()) else { continue };
        let mut lines = Vec::new();
        for attachment in list.iter_mut() {
            let (text, path) = line(team, &task, attachment);
            if let Some(path) = path {
                attachment["path"] = json!(path);
            }
            lines.push(json!(text));
        }
        row["files"] = json!(lines);
    }
}

fn cli_team(db: &Path) -> Result<Team, String> {
    let store = crate::store::Store::open(db)?;
    Ok(Team::detached(store, db.to_path_buf()))
}

/// century-board `--image` / `--file`: adds each file to the card, returns the attachment IDs.
pub fn cli_attach(db: &Path, task: &str, paths: &[String]) -> Result<Vec<Value>, String> {
    let team = cli_team(db)?;
    paths
        .iter()
        .map(|path| {
            let absolute = std::path::absolute(path).map_err(|e| format!("{path}: {e}"))?;
            crate::store::guest::may_open(&absolute)?;
            add(&team, &json!({"taskId": task, "path": absolute}))
                .map(|a| json!({"id": a["id"], "name": a["name"]}))
                .map_err(|e| format!("{path}: {e}"))
        })
        .collect()
}

/// century-board thread / inbox / wait: see `annotate`.
pub fn cli_annotate(db: &Path, rows: &mut Value) {
    if let Ok(team) = cli_team(db) {
        annotate(&team, rows);
    }
}

/// century-board context: the files of the card's latest posts, one line each.
pub fn cli_context_lines(db: &Path, task: &str) -> Result<Vec<String>, String> {
    let team = cli_team(db)?;
    let rows = team.store().apply("task.thread", json!({"taskId": task, "limit": 200}))?;
    let mut out = Vec::new();
    for row in rows.as_array().into_iter().flatten().rev() {
        for attachment in row["attachments"].as_array().into_iter().flatten() {
            if out.len() >= 16 {
                break;
            }
            let (text, _) = line(&team, task, attachment);
            out.push(format!("- {}: {text}", row["author"].as_str().unwrap_or("Someone")));
        }
    }
    out.reverse();
    Ok(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn excerpt_bytes_are_bounded_before_upload() {
        assert!(super::valid_excerpt("text/plain","a\r\n".repeat(100).as_bytes()));
        assert!(!super::valid_excerpt("text/plain","a\r".repeat(101).as_bytes()));
        assert!(!super::valid_excerpt("text/plain",&vec![b'a';128*1024+1]));
        assert!(!super::valid_excerpt("image/png",&vec![0;512*1024+1]));
        assert!(!super::valid_excerpt("text/html",b"not a snippet"));
    }
    use super::*;

    /// A 2x3 PNG header (enough for the dimension reader and the magic check).
    fn png() -> Vec<u8> {
        let mut b = vec![0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13];
        b.extend_from_slice(b"IHDR");
        b.extend_from_slice(&2u32.to_be_bytes());
        b.extend_from_slice(&3u32.to_be_bytes());
        b.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0]);
        b
    }

    fn local_card(dir: &Path) -> (Team, String) {
        let db = dir.join("data").join("century.sqlite3");
        let store = crate::store::Store::open(&db).unwrap();
        std::fs::create_dir_all(dir.join("ws")).unwrap();
        let ws = store.apply("workspace.create", json!({"name":"Local","path":dir.join("ws")})).unwrap();
        let card = store.apply("task.create", json!({"workspaceId":ws["id"],"title":"Local card"})).unwrap();
        (Team::detached(store, db), card["id"].as_str().unwrap().to_owned())
    }

    #[test]
    fn paths_in_a_post_are_read_like_kj_s_tennis_brothers_message() {
        let body = "Files in emblem-ws/share-resources/tennis-brothers/: story.pdf, notes.md, cover.png. Full path: /Users/kj/emblem-ws/share-resources/tennis-brothers/story.pdf. See https://example.com/a.pdf";
        let found = mentioned_paths(body);
        assert!(found.contains(&"emblem-ws/share-resources/tennis-brothers/story.pdf".to_owned()), "{found:?}");
        assert!(found.contains(&"emblem-ws/share-resources/tennis-brothers/cover.png".to_owned()), "{found:?}");
        assert!(found.contains(&"/Users/kj/emblem-ws/share-resources/tennis-brothers/story.pdf".to_owned()), "{found:?}");
        assert!(!found.iter().any(|f| f.contains("example.com")), "{found:?}");
        assert!(mentioned_paths("All tests pass, nothing to share.").is_empty());
    }

    #[test]
    fn an_agents_post_offers_the_files_it_names_that_exist_in_the_project() {
        let dir = tempfile::tempdir().unwrap();
        let (team, task) = local_card(dir.path());
        let shared = dir.path().join("ws/share-resources/tennis-brothers");
        std::fs::create_dir_all(&shared).unwrap();
        for name in ["story.pdf", "notes.md", "cover.png", "run.command"] {
            std::fs::write(shared.join(name), b"x").unwrap();
        }
        std::fs::write(dir.path().join("outside.pdf"), b"x").unwrap();
        let ws = dir.path().join("ws").canonicalize().unwrap();
        let store = team.store();
        let session = store.apply("session.create", json!({"workspaceId": store.apply("task.get", json!({"taskId": task})).unwrap()["workspaceId"],
            "name": "Loki", "provider": "Claude", "mode": "linked", "locator": "Claude", "taskId": task})).unwrap();
        let body = format!("Files in ws/share-resources/tennis-brothers/: story.pdf, notes.md, cover.png, run.command, missing.pdf. Full path: {}/share-resources/tennis-brothers/story.pdf. Also {}",
            ws.display(), dir.path().join("outside.pdf").display());
        let post = store.apply("message.post", json!({"taskId": task, "sessionId": session["id"], "kind": "result", "body": body})).unwrap();
        let rows = located(&team, &json!({"taskId": task, "messageId": post["id"]})).unwrap();
        let names: Vec<&str> = rows.as_array().unwrap().iter().map(|r| r["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["story.pdf", "notes.md", "cover.png"], "inside the project, existing, safe to open; once each");
        let note = json!({"taskId": task, "messageId": post["id"], "path": rows[1]["path"]});
        let shown = view_located(&team, &note).unwrap();
        assert_eq!(shown["kind"], "markdown");
        assert_eq!(shown["text"], "x");
        assert_eq!(shown["state"], "ok");
        for bad in ["../outside.pdf", "notes.md:stream", "C:/other.txt", "//host/share/test.md"] {
            let mut forged = note.clone();
            forged["path"] = json!(bad);
            assert!(view_located(&team, &forged).is_err());
        }
        let story = rows[0]["path"].as_str().unwrap().to_owned();
        let media = |file: &str| media_source(&team, &json!({"taskId":task, "resource":format!("located:{}:{file}",post["id"].as_str().unwrap())}));
        assert_eq!(media(&story).unwrap().1, "application/pdf");
        assert!(media(rows[1]["path"].as_str().unwrap()).is_err());
        assert!(media("../outside.pdf").is_err());
        assert_eq!(open_located(&team, &json!({"taskId": task, "messageId": post["id"], "path": story}), false).unwrap()["opened"], false);
        // Only a path the post names; never a program, never outside the project.
        for path in [shared.join("run.command"), dir.path().join("outside.pdf")] {
            assert!(open_located(&team, &json!({"taskId": task, "messageId": post["id"], "path": path.canonicalize().unwrap()}), false).is_err());
        }
        // Item 4 (KJ's real use): a small Markdown file it names has a preview; a PDF has none.
        let notes = rows[1]["path"].as_str().unwrap().to_owned();
        let preview = |path: &str| preview_located(&team, &json!({"taskId": task, "messageId": post["id"], "path": path})).unwrap();
        assert_eq!(preview(&notes)["text"], "x");
        assert!(preview(&story)["text"].is_null());
        assert!(preview_located(&team, &json!({"taskId": task, "messageId": post["id"], "path": dir.path().join("outside.pdf")})).is_err());
        let resource = format!("located:{}:{notes}", post["id"].as_str().unwrap());
        let save = json!({"taskId":task,"resource":resource,"baseHash":shown["baseHash"],"text":"new"});
        let command = crate::store::card_tools::edit::command;
        command(&team,"file.save",&save).unwrap();
        assert_eq!(preview(&notes)["text"], "new");
        assert!(command(&team,"file.save",&save).unwrap_err().to_string().contains("changed on disk"));
        let mut forged = save.clone();
        forged["resource"] = json!("attachment:m:a");
        assert!(command(&team,"file.save",&forged).is_err());
        // A person's post gets no file links (only agents' posts are read).
        let mine = store.apply("message.post", json!({"taskId": task, "kind": "note", "body": body})).unwrap();
        assert_eq!(located(&team, &json!({"taskId": task, "messageId": mine["id"]})).unwrap(), json!([]));
    }

    // The owner's bug: agents kept their output in `.loom-dev/`, the post showed a card for each
    // file, and Open in the panel said "outside the project's preview rules".
    #[test]
    fn the_panel_opens_files_a_post_names_in_hidden_and_ignored_folders() {
        let dir = tempfile::tempdir().unwrap();
        let (team, task) = local_card(dir.path());
        let ws = dir.path().join("ws").canonicalize().unwrap();
        let write = |path: &str, bytes: &[u8]| {
            let file = ws.join(path);
            std::fs::create_dir_all(file.parent().unwrap()).unwrap();
            std::fs::write(file, bytes).unwrap();
        };
        write(".gitignore", b"renders/\n");
        let open = [".loom-dev/site/notes/motion.md", "renders/plan.md", ".loom-dev/clip.pdf"];
        let closed = [".git/notes.md", ".ssh/notes.md", ".env.d/notes.md", ".config/notes.md", ".loom-dev/secrets/notes.md",
            ".loom-dev/passwords.md", ".loom-dev/.hidden.md", ".loom-dev/token.md"];
        for path in open.iter().chain(&closed) { write(path, b"x"); }
        write(".loom-dev/token.md", b"ghp_abcdefghijklmnopqrstuvwxyz0123456789");
        let store = team.store();
        let session = store.apply("session.create", json!({"workspaceId": store.apply("task.get", json!({"taskId": task})).unwrap()["workspaceId"],
            "name": "Soup", "provider": "Claude", "mode": "linked", "locator": "Claude", "taskId": task})).unwrap();
        let post = |path: &str| {
            let body = format!("Done: {}", ws.join(path).display());
            let id = store.apply("message.post", json!({"taskId": task, "sessionId": session["id"], "kind": "result", "body": body})).unwrap()["id"].clone();
            json!({"taskId": task, "messageId": id, "path": ws.join(path).to_str().unwrap()})
        };
        for path in &open[..2] {
            let p = post(path);
            let shown = view_located(&team, &p).unwrap();
            assert_eq!((shown["state"].as_str(), shown["text"].as_str()), (Some("ok"), Some("x")), "{path}");
            assert!(shown["baseHash"].is_null(), "read only: {path}");
            let save = json!({"taskId": task, "resource": format!("located:{}:{}", p["messageId"].as_str().unwrap(), p["path"].as_str().unwrap()),
                "baseHash": "x", "text": "new"});
            assert!(crate::store::card_tools::edit::command(&team, "file.save", &save).is_err());
        }
        let p = post(open[2]);
        let resource = format!("located:{}:{}", p["messageId"].as_str().unwrap(), p["path"].as_str().unwrap());
        assert_eq!(media_source(&team, &json!({"taskId": task, "resource": resource})).unwrap().1, "application/pdf");
        for path in closed {
            assert!(view_located(&team, &post(path)).is_err(), "{path} stays closed");
        }
    }

    #[test]
    fn media_attachment_must_belong_to_the_post() {
        let dir = tempfile::tempdir().unwrap();
        let (team, task) = local_card(dir.path());
        let path = dir.path().join("demo.webm");
        std::fs::write(&path, b"webm fixture").unwrap();
        let added = add(&team, &json!({"taskId":task,"path":path})).unwrap();
        let id = added["id"].as_str().unwrap();
        let post = team.store().apply("message.post", json!({"taskId":task,"kind":"note","body":"","attachments":[id]})).unwrap();
        let resource = format!("attachment:{}:{id}",post["id"].as_str().unwrap());
        let p = json!({"taskId":task,"resource":resource});
        assert_eq!(media_source(&team,&p).unwrap().1,"video/webm");
        assert!(media_source(&team,&json!({"taskId":task,"resource":format!("attachment:other:{id}")})).is_err());
        let data = crate::media::command(&team,"main","file.mediaUrl",&p).unwrap();
        crate::media::command(&team,"main","file.releaseMedia",&data).unwrap();
        let req = tauri::http::Request::builder().uri(format!("/{}",data["token"].as_str().unwrap())).body(vec![]).unwrap();
        assert_eq!(crate::media::serve("main",req).status(),404);
    }

    #[test]
    fn a_local_card_keeps_its_files_on_this_device_in_a_private_cache() {
        let dir = tempfile::tempdir().unwrap();
        let (team, task) = local_card(dir.path());
        let src = dir.path().join("shot.png");
        std::fs::write(&src, png()).unwrap();
        let added = add(&team, &json!({"taskId": task, "path": src})).unwrap();
        assert_eq!(added["kind"], "image");
        assert_eq!(added["name"], "shot.png");
        assert_eq!(added["mime"], "image/png");
        assert_eq!((added["w"].as_i64(), added["h"].as_i64()), (Some(2), Some(3)));
        let id = added["id"].as_str().unwrap();
        // The same bytes again (from base64, another name): the same file.
        let again = add(&team, &json!({"taskId": task, "dataBase64": format!("data:image/png;base64,{}", STANDARD.encode(png())), "name": "copy.png"})).unwrap();
        assert_eq!(again["id"], id);
        assert_eq!(again["name"], "copy.png");

        let got = get(&team, &json!({"taskId": task, "id": id, "dataUrl": true})).unwrap();
        let path = PathBuf::from(got["path"].as_str().unwrap());
        assert_eq!(path, dir.path().join("data").join("attachments").join(&task).join(format!("{id}.png")));
        assert_eq!(std::fs::read(&path).unwrap(), png());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        assert!(got["dataUrl"].as_str().unwrap().starts_with("data:image/png;base64,iVBORw0KGgo"));
        assert!(got.get("text").is_none());
        // A large image (20 MB) still comes as a dataUrl, only when asked.
        let mut big = png();
        big.resize(20 * 1024 * 1024, 0);
        let big_src = dir.path().join("big.png");
        std::fs::write(&big_src, &big).unwrap();
        let big = add(&team, &json!({"taskId": task, "path": big_src})).unwrap();
        let shown = get(&team, &json!({"taskId": task, "id": big["id"], "dataUrl": true})).unwrap();
        assert!(shown["dataUrl"].as_str().unwrap().len() > 20 * 1024 * 1024);
        assert!(get(&team, &json!({"taskId": task, "id": big["id"]})).unwrap().get("dataUrl").is_none());
        // Headless open / reveal return the cached path without launching anything.
        let opened = open_or_reveal(&team, &json!({"taskId": task, "id": id}), false, false).unwrap();
        assert_eq!(opened["path"], got["path"]);
        assert_eq!(opened["opened"], false);

        // A post with the image; century-board shows a readable path.
        let post = team.store().apply("message.post", json!({"taskId": task, "body": "look", "attachments": [id]})).unwrap();
        let mut rows = json!([post]);
        annotate(&team, &mut rows);
        assert_eq!(rows[0]["files"][0], json!(format!("[image: {} (shot.png, 2x3)]", path.display())));
        assert_eq!(rows[0]["attachments"][0]["path"], json!(path));
    }

    #[test]
    fn any_file_type_is_attached_safely_and_caps_hold() {
        let dir = tempfile::tempdir().unwrap();
        let (team, task) = local_card(dir.path());
        let md = dir.path().join("notes.md");
        std::fs::write(&md, "# Notes\n").unwrap();
        let note = add(&team, &json!({"taskId": task, "path": md})).unwrap();
        assert_eq!((note["kind"].as_str(), note["mime"].as_str()), (Some("file"), Some("text/markdown")));
        assert!(note.get("w").is_none());
        // Text-like files come with a preview (UTF-8, lossy); never a dataUrl.
        let preview = get(&team, &json!({"taskId": task, "id": note["id"], "dataUrl": true})).unwrap();
        assert_eq!(preview["text"], "# Notes\n");
        assert!(preview.get("dataUrl").is_none());
        let csv = dir.path().join("t.csv");
        std::fs::write(&csv, b"a,\xff\n").unwrap();
        let csv = add(&team, &json!({"taskId": task, "path": csv})).unwrap();
        assert_eq!(get(&team, &json!({"taskId": task, "id": csv["id"]})).unwrap()["text"], "a,\u{fffd}\n");
        let long = dir.path().join("long.txt");
        std::fs::write(&long, "x".repeat(200 * 1024 + 1)).unwrap();
        let long = add(&team, &json!({"taskId": task, "path": long})).unwrap();
        assert!(get(&team, &json!({"taskId": task, "id": long["id"]})).unwrap().get("text").is_none(), "over 200 KB: no preview");
        // SVG and HTML are never images or pages: bytes, cached as .bin.
        let svg = dir.path().join("logo.svg");
        std::fs::write(&svg, "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>").unwrap();
        let logo = add(&team, &json!({"taskId": task, "path": svg, "mime": "image/svg+xml"})).unwrap();
        assert_eq!((logo["kind"].as_str(), logo["mime"].as_str()), (Some("file"), Some("application/octet-stream")));
        let cached = get(&team, &json!({"taskId": task, "id": logo["id"]})).unwrap();
        assert!(cached["path"].as_str().unwrap().ends_with(".bin"));
        assert!(cached.get("dataUrl").is_none());
        assert!(cached.get("text").is_none(), "octet-stream never previews as text");
        let source = get(&team, &json!({"taskId":task,"id":logo["id"],"sourceText":true})).unwrap();
        assert!(source["text"].as_str().unwrap().starts_with("<svg"));
        assert!(source.get("dataUrl").is_none());
        // A name with a path loses it; the cache path comes from the ID only.
        let evil = add(&team, &json!({"taskId": task, "dataBase64": STANDARD.encode(b"hello"), "name": "../../../etc/passwd.txt"})).unwrap();
        assert_eq!(evil["name"], "passwd.txt");
        let cached = get(&team, &json!({"taskId": task, "id": evil["id"]})).unwrap();
        assert!(cached["path"].as_str().unwrap().starts_with(dir.path().join("data").join("attachments").to_str().unwrap()));
        let mut rows = json!([team.store().apply("message.post", json!({"taskId": task, "body": "", "attachments": [note["id"]]})).unwrap()]);
        annotate(&team, &mut rows);
        assert!(rows[0]["files"][0].as_str().unwrap().starts_with("[file: "), "{rows}");
        assert!(rows[0]["files"][0].as_str().unwrap().ends_with("(notes.md, 8 B)]"), "{rows}");

        // Caps and bad input.
        let big = dir.path().join("big.bin");
        std::fs::File::create(&big).unwrap().set_len(MAX_FILE_BYTES + 1).unwrap();
        assert!(add(&team, &json!({"taskId": task, "path": big})).unwrap_err().contains("25 MB"));
        let empty = dir.path().join("empty.txt");
        std::fs::write(&empty, "").unwrap();
        assert!(add(&team, &json!({"taskId": task, "path": empty})).is_err());
        assert!(add(&team, &json!({"taskId": task, "path": "relative.png"})).is_err());
        let broken = dir.path().join("broken.png");
        std::fs::write(&broken, &png()[..10]).unwrap();
        assert!(add(&team, &json!({"taskId": task, "path": broken})).unwrap_err().contains("could not be read"));
        assert!(get(&team, &json!({"taskId": task, "id": "../x"})).is_err());
        assert!(get(&team, &json!({"taskId": task, "id": "11111111-1111-4111-8111-111111111111"})).is_err());
    }
}
