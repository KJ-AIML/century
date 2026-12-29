//! Pictures on a Space's board card (a screenshot as evidence). The relay keeps them with the card
//! (relay/src/space-hub.ts `addCardPicture`), so every computer in the Space sees them; this
//! computer keeps a private copy of the ones it sent or showed.

use crate::attachments::{cache_dir, read_source, write_private};
use crate::space_work::id_arg;
use crate::store::attachments::{cache_ext, clean_name, detect, is_image, magic_matches, valid_id};
use crate::team::Team;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::path::PathBuf;

/// The relay's limit (card-activity.ts).
const MAX_BYTES: usize = 10 * 1024 * 1024;
const FOLDER: &str = "card-pictures";

/// `desktop.spaceCardPicture {spaceId, cardId, path? | dataBase64?, name?}` keeps one and answers
/// `{id, name, mime, size}` for the note that shows it; `desktop.spaceCardPictureGet {spaceId,
/// cardId, id, mime}` answers `{dataUrl, path}`.
pub(crate) fn dispatch(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    let (space, card) = (id_arg(p, "spaceId")?, id_arg(p, "cardId")?);
    if op == "desktop.spaceCardPicture" {
        return send(team, space, card, p);
    }
    let path = fetch(team, space, card, p)?;
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    Ok(json!({"path": path, "dataUrl": format!("data:{};base64,{}", p["mime"].as_str().unwrap_or(""), STANDARD.encode(bytes))}))
}

fn relay(team: &Team, space: &str, path: &str, mut binding: Value) -> Result<Value, String> {
    let ctx = team.space_context(space, None)?;
    binding["path"] = json!(ctx.relay_path(path)?);
    let (url, secret) = team.credentials(&ctx)?;
    binding["url"] = json!(url);
    binding["secret"] = json!(secret);
    team.bridge_public("card-picture", &binding)
}

pub(crate) fn send(team: &Team, space: &str, card: &str, p: &Value) -> Result<Value, String> {
    let (bytes, raw) = read_source(p)?;
    let name = clean_name(&raw);
    let mime = detect(&bytes, &name, None);
    if !is_image(&mime) {
        return Err("Only PNG, JPEG, WebP and GIF pictures go on a card.".into());
    }
    if bytes.len() > MAX_BYTES {
        return Err("Pictures are 10 MB at most.".into());
    }
    imagesize::blob_size(&bytes).map_err(|_| "This image could not be read.".to_owned())?;
    let dir = cache_dir(team, FOLDER)?;
    let staging = dir.join(format!(".upload-{}", uuid::Uuid::new_v4()));
    write_private(&staging, &bytes)?;
    let sent = relay(team, space, &format!("/v1/spaces/{space}/board/{card}/pictures"), json!({"file": staging, "mime": mime, "name": name}));
    if let Some(id) = sent.as_ref().ok().and_then(|v| v["id"].as_str()).filter(|id| valid_id(id)) {
        let _ = std::fs::rename(&staging, dir.join(format!("{id}.{}", cache_ext(&mime, &name))));
    }
    let _ = std::fs::remove_file(&staging);
    sent
}

/// The picture on this computer, read from the relay the first time.
pub(crate) fn fetch(team: &Team, space: &str, card: &str, picture: &Value) -> Result<PathBuf, String> {
    let id = picture["id"].as_str().filter(|id| valid_id(id)).ok_or("Invalid picture ID.")?;
    let mime = picture["mime"].as_str().filter(|m| is_image(m)).ok_or("This picture has an unknown type.")?;
    let dir = cache_dir(team, FOLDER)?;
    let path = dir.join(format!("{id}.{}", cache_ext(mime, "")));
    if path.is_file() {
        return Ok(path);
    }
    let staging = dir.join(format!(".download-{}", uuid::Uuid::new_v4()));
    let got = relay(team, space, &format!("/v1/spaces/{space}/board/{card}/pictures/{id}"), json!({"dest": staging})).and_then(|_| {
        let bytes = std::fs::read(&staging).map_err(|e| e.to_string())?;
        if !magic_matches(mime, &bytes) {
            return Err("The downloaded file does not match its type.".to_owned());
        }
        std::fs::rename(&staging, &path).map_err(|e| format!("Could not cache the file: {e}"))
    });
    let _ = std::fs::remove_file(&staging);
    // Two readers at once: the other one may have put it there.
    if path.is_file() { Ok(path) } else { got.map(|_| path) }
}
