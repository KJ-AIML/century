//! What people and agents write on a Space's board card: comments, source links, evidence and
//! reviews. The relay keeps them with the card's moves (relay/src/card-activity.ts), so every
//! computer in the Space reads the same card.
//!
//! The chat stays the place to talk. A note someone else writes on an agent's card also goes to that
//! agent as one short post in its channel, which points at the card; the card points back at the
//! first post about it. An agent writing on its own card tells nobody, so two agents never answer
//! each other in a loop.

use crate::space_work::{clip, delivery_channel, find_card, id_arg, local_space_for_cli, plain_id, space_detail, text, Ctx};
use crate::store::Store;
use crate::team::Team;
use serde_json::{json, Value};
use std::path::Path;

const OLD_RELAY: &str = "This Space's relay does not keep notes on cards yet. Deploy the latest relay first.";
const NO_PICTURES: &str = "This Space's relay does not keep pictures on cards yet. Deploy the latest relay first.";
/// The relay's limit (card-activity.ts).
const MAX_PICTURES: usize = 4;
const KINDS: &str = "comment, source, evidence, approve or changes";

/// How a picture gets to the relay and back (card_pictures.rs): `(space, card, {path} | {id, mime})`.
struct Pictures<'a> {
    send: &'a dyn Fn(&str, &str, &Value) -> Result<Value, String>,
    fetch: &'a dyn Fn(&str, &str, &Value) -> Result<std::path::PathBuf, String>,
}

struct Writer<'a> {
    name: &'a str,
    /// An agent's session; a person has none.
    session: Option<&'a str>,
}

pub(crate) fn dispatch(team: &Team, op: &str, p: &Value) -> Result<Value, String> {
    let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
    let cx = Ctx { store: team.store(), relay: &relay };
    window_op(&cx, op, p)
}

fn window_op(cx: &Ctx, op: &str, p: &Value) -> Result<Value, String> {
    let space_id = id_arg(p, "spaceId")?;
    let card_id = id_arg(p, "cardId")?;
    match op {
        "desktop.spaceCardActivity" => read(cx, space_id, card_id),
        "desktop.spaceCardNote" => {
            let detail = space_detail(cx, space_id)?;
            let name = p["author"].as_str().map(str::trim).filter(|s| !s.is_empty()).unwrap_or("You");
            write(cx, space_id, &detail, find_card(&detail, card_id)?, p, &Writer { name, session: None })
        }
        "desktop.spaceCardNoteDelete" => {
            let id = id_arg(p, "noteId")?;
            (cx.relay)("DELETE", &format!("/v1/spaces/{space_id}/board/{card_id}/activity/{id}"), None)
        }
        _ => Err(format!("Unknown card operation: {op}")),
    }
}

/// The card's activity, and the first post about it in a channel this computer has.
fn read(cx: &Ctx, space_id: &str, card_id: &str) -> Result<Value, String> {
    let mut out = (cx.relay)("GET", &format!("/v1/spaces/{space_id}/board/{card_id}/activity"), None)?;
    out["conversation"] = cx.store.team("space-card-chat", &json!({"spaceId": space_id, "cardId": card_id}))?;
    Ok(out)
}

/// Who did it, for the row the relay writes when a card moves or changes hands.
pub(crate) fn signed(cx: &Ctx, space_id: &str, mut patch: Value, name: &str, id: &str) -> Value {
    if patch.is_object() {
        patch["by"] = json!(if name.trim().is_empty() { "You" } else { name.trim() });
        patch["byId"] = json!(id);
        patch["device"] = device(cx, space_id);
    }
    patch
}

fn device(cx: &Ctx, space_id: &str) -> Value {
    cx.store.team("space-device-info", &json!({"spaceId": space_id})).map(|d| d["deviceName"].clone()).unwrap_or(Value::Null)
}

fn write(cx: &Ctx, space_id: &str, detail: &Value, card: &Value, note: &Value, by: &Writer) -> Result<Value, String> {
    if detail["cardActivity"] != 1 {
        return Err(OLD_RELAY.into());
    }
    let card_id = text(&card["id"]);
    if !plain_id(card_id) {
        return Err("The card has an invalid ID.".into());
    }
    let row = json!({
        // Its own ID: sending again after a lost answer does not write it twice.
        "id": note["id"].as_str().map(str::to_owned).unwrap_or_else(|| format!("ca-{}", uuid::Uuid::new_v4())),
        "kind": note["kind"], "body": note["body"], "verdict": note["verdict"].as_str().unwrap_or(""),
        "links": if note["links"].is_array() { note["links"].clone() } else { json!([]) },
        "pictures": if note["pictures"].is_array() { note["pictures"].clone() } else { json!([]) },
        "author": by.name, "authorId": by.session.unwrap_or(""), "device": device(cx, space_id),
    });
    let mut out = (cx.relay)("POST", &format!("/v1/spaces/{space_id}/board/{card_id}/activity"), Some(&row))?;
    // The note is on the card whatever happens to the post about it.
    out["told"] = if out["existing"] == true { Value::Null } else { tell(cx, space_id, detail, card, &row, by).unwrap_or(Value::Null) };
    Ok(out)
}

/// One short post to the agent whose card it is, unless that agent wrote the note.
fn tell(cx: &Ctx, space_id: &str, detail: &Value, card: &Value, row: &Value, by: &Writer) -> Result<Value, String> {
    let holder = text(&card["assigneeId"]);
    if holder.is_empty() || by.session == Some(holder) {
        return Ok(Value::Null);
    }
    let Some((task_id, channel)) = delivery_channel(cx.store, space_id, holder, detail)? else { return Ok(Value::Null) };
    let what = match (text(&row["kind"]), text(&row["verdict"])) {
        ("review", "approved") => "approved your card",
        ("review", _) => "asks for changes on your card",
        ("source", _) => "added a source to your card",
        ("evidence", _) => "added evidence to your card",
        _ => "commented on your card",
    };
    let id = text(&card["id"]);
    let words = text(&row["body"]);
    let quote = if words.is_empty() { String::new() } else { format!("\n\n{}", clip(words, 600)) };
    let body = format!(
        "@{} {} {what} \"{}\".{quote}\n\nRead the card: century-board card-show {id}\nAnswer on the card: century-board card-note {id} --body TEXT",
        text(&card["assignee"]), by.name, clip(text(&card["title"]), 120),
    );
    let mut post = json!({"taskId": task_id, "kind": "question", "recipientId": holder, "body": body});
    match by.session {
        Some(session) => post["sessionId"] = json!(session),
        None => post["author"] = json!(clip(by.name, 80)),
    }
    let message = cx.store.apply("message.post", post)?;
    Ok(json!({"taskId": task_id, "channel": channel, "messageId": message["id"], "agent": card["assignee"]}))
}

// ------------------------------------------------------------------ century-board

pub fn agent_command(db: &Path, op: &str, args: &[String]) -> Result<Value, String> {
    let store = Store::open(db)?;
    let team = Team::detached(store, db.to_path_buf());
    let relay = |method: &str, path: &str, body: Option<&Value>| team.space_api(method, path, body);
    let cx = Ctx { store: team.store(), relay: &relay };
    let pictures = Pictures {
        send: &|space, card, p| crate::card_pictures::send(&team, space, card, p),
        fetch: &|space, card, p| crate::card_pictures::fetch(&team, space, card, p),
    };
    agent_op(&cx, &pictures, op, args, std::env::var("CENTURY_SESSION_ID").ok().as_deref())
}

/// `card-show CARD` and `card-note CARD --body TEXT [--kind KIND] [--link URL_OR_PATH ...] [--picture FILE ...]`.
fn agent_op(cx: &Ctx, pictures: &Pictures, op: &str, args: &[String], env_session: Option<&str>) -> Result<Value, String> {
    let usage = || match op {
        "card-show" => "Usage: century-board card-show CARD".to_owned(),
        _ => format!("Usage: century-board card-note CARD --body TEXT [--kind KIND] [--link URL_OR_PATH ...] [--picture FILE ...] (kind: {KINDS})"),
    };
    let (key, rest) = args.split_first().filter(|(k, _)| !k.starts_with("--")).ok_or_else(usage)?;
    let (mut session, mut space, mut body, mut kind, mut links, mut shots) = (None, None, "", "comment", Vec::new(), Vec::new());
    let mut it = rest.iter();
    while let Some(flag) = it.next() {
        let value = it.next().ok_or_else(usage)?.as_str();
        match flag.as_str() {
            "--session" => session = Some(value),
            "--space" => space = Some(value),
            "--body" if op == "card-note" => body = value,
            "--kind" if op == "card-note" => kind = value,
            "--link" if op == "card-note" => links.push(link(value)),
            "--picture" if op == "card-note" => shots.push(value),
            _ => return Err(usage()),
        }
    }
    let session = session.or(env_session).filter(|s| !s.trim().is_empty()).ok_or("Supply --session or set CENTURY_SESSION_ID.")?;
    let me = cx.store.apply("session.get", json!({"sessionId": session}))?;
    let space_id = local_space_for_cli(cx, text(&me["workspaceId"]), space)?;
    let detail = space_detail(cx, &space_id)?;
    let card = find_card(&detail, key)?;
    if op == "card-show" {
        if detail["cardActivity"] != 1 {
            return Ok(json!({"card": card, "activity": [], "note": OLD_RELAY}));
        }
        let mut read = read(cx, &space_id, text(&card["id"]))?;
        // An agent looks at a picture as a file. One that can't be read now says so in its place.
        for note in read["activity"].as_array_mut().into_iter().flatten() {
            for picture in note["pictures"].as_array_mut().into_iter().flatten() {
                match (pictures.fetch)(&space_id, text(&card["id"]), picture) {
                    Ok(path) => picture["file"] = json!(path),
                    Err(err) => picture["error"] = json!(err),
                }
            }
        }
        return Ok(json!({"card": card, "activity": read["activity"], "more": read["more"], "conversation": read["conversation"]}));
    }
    let (kind, verdict) = match kind {
        "approve" => ("review", "approved"),
        "changes" => ("review", "changes"),
        "comment" | "source" | "evidence" => (kind, ""),
        _ => return Err(format!("Unknown kind {kind}. Use {KINDS}.")),
    };
    // Nobody signs off their own work.
    if verdict == "approved" && text(&card["assigneeId"]) == session {
        return Err("This is your own card: ask a teammate or the owner to review it.".into());
    }
    let mut sent = Vec::new();
    if !shots.is_empty() && detail["cardPictures"] != 1 {
        return Err(NO_PICTURES.into());
    }
    if shots.len() > MAX_PICTURES {
        return Err(format!("At most {MAX_PICTURES} pictures on one note."));
    }
    // All of them are checked before the first is sent.
    let mut paths = Vec::new();
    for file in shots {
        let path = std::path::absolute(file).map_err(|e| format!("{file}: {e}"))?;
        crate::store::guest::may_open(&path)?;
        paths.push(path);
    }
    for path in paths {
        sent.push((pictures.send)(&space_id, text(&card["id"]), &json!({"path": path}))?["id"].clone());
    }
    let note = json!({"kind": kind, "verdict": verdict, "body": body, "links": links, "pictures": sent});
    let out = write(cx, &space_id, &detail, card, &note, &Writer { name: text(&me["name"]), session: Some(session) })?;
    Ok(json!({"card": card["id"], "note": out["item"], "told": out["told"]}))
}

fn link(value: &str) -> Value {
    if value.contains("://") { json!({"url": value}) } else { json!({"path": value}) }
}

#[cfg(test)]
mod tests;
