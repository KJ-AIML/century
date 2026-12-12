//! "Move to channel…" for a thread in a Space chat channel (blind user 2, item 1).
//!
//! Decision: copy, never a true move. Each Space channel is its own relay room and every
//! device in the Space already holds its own copy of every message, so taking a post out of one
//! room and into another cannot be done safely (`team_mirror::import` refuses a replayed id
//! whose task or body changed: "Conflicting team message identity").
//!
//! So, in one write transaction on this device:
//!  1. the thread (the root post and every reply to it, as people see them: edited text, deleted
//!     replies left out) is copied into the target channel's local card as ONE note,
//!     "Moved from #general: <link to the original>", one block per message with its author;
//!  2. the source channel gets a short note, "Moved to #releases: <link to the copy>", with a
//!     link back to the thread's first post.
//!
//! Both are ordinary `message.post` notes from this person, so they reach every device the normal
//! way: `team_mirror::outbox` sends a person's post through this device's agent linked to that
//! channel room (`ensure_post_reaches_room` refuses before anything is written when there is
//! none). The originals stay: deleting is a tombstone only the posting device may set, agent
//! replies are not ours to delete, and a half-deleted thread would be worse than a marked one.
//!
//! The copy is a plain note with no recipient, even when the moved question was addressed to an
//! agent: a note never wakes an agent (`collaboration::route` queues turns only for questions and
//! replies), so the agent does not answer the same question a second time in the new channel,
//! maybe on a device where it is not a member. Its earlier answer is in the copy.
//!
//! Who may move: the person who wrote the thread's first post on this device (a post with no
//! agent session and no "You · device" mirror author), the same rule as Edit and Delete
//! (relay `ownsMessage`, ui/channels.js `isOwnPost`).
use super::*;

/// Message link, same format as ui/channels.js `messageLink` ("Copy link").
pub(super) fn message_link(space: &str, channel: &str, message: &str) -> String {
    format!("century://space/{space}/channel/{channel}/message/{message}")
}

const BODY_MAX: usize = 32_000;
const PART_MAX: usize = 6_000;

pub(super) fn move_thread(db: &Connection, p: &Value) -> Result<Value> {
    let space = required(p, "spaceId", 160)?;
    let message = required(p, "messageId", 160)?;
    let to_channel = required(p, "toChannelId", 160)?;
    let root = by_id(db, MESSAGES, message).map_err(|_| "That message is not on this device.")?;
    let from_task = field(&root, "taskId").to_owned();
    let (from_space, from_channel): (String, String) = db
        .query_row(
            "SELECT space_id, channel_id FROM local_space_channels WHERE local_task_id=?1 AND kind='chat'",
            [&from_task],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?
        .ok_or("Only a message in a Space chat channel can be moved.")?;
    if from_space != space {
        return Err("That message belongs to another Space.".into());
    }
    if from_channel == to_channel {
        return Err("The thread is already in that channel.".into());
    }
    let to_task: String = db
        .query_row(
            "SELECT local_task_id FROM local_space_channels WHERE space_id=?1 AND channel_id=?2 AND kind='chat'",
            params![space, to_channel],
            |r| r.get(0),
        )
        .optional()?
        .ok_or("Join that channel on this device first, then move the thread.")?;
    if !is_own(&root) {
        return Err("Only the person who wrote this message can move its thread.".into());
    }

    let mut rows = vec![root.clone()];
    rows.extend(query(db, MESSAGES, "WHERE reply_to=?1 AND task_id=?2 ORDER BY seq", params![message, from_task])?);
    super::space_channels::overlay(db, &mut rows)?;
    if rows[0]["deleted"] == true {
        return Err("A deleted message cannot be moved.".into());
    }
    let shown: Vec<&Value> = rows.iter().filter(|m| m["deleted"] != true).collect();

    let from_name = channel_name(db, &from_task)?;
    let to_name = channel_name(db, &to_task)?;
    let original = message_link(space, &from_channel, message);
    let body = copy_body(db, &from_name, &original, &shown)?;
    let copy = super::post_message(db, &json!({"taskId": to_task, "kind": "note", "author": "You", "body": body, "route": false}))?;
    let copy_link = message_link(space, to_channel, field(&copy, "id"));
    let note = super::post_message(
        db,
        &json!({"taskId": from_task, "kind": "note", "author": "You", "route": false,
            "body": format!("Moved to {to_name}: {copy_link}\nOriginal thread: {original}")}),
    )?;
    Ok(json!({
        "copy": copy, "note": note, "moved": shown.len(),
        "fromChannelId": from_channel, "toChannelId": to_channel,
        "fromTaskId": from_task, "toTaskId": to_task, "link": copy_link,
    }))
}

/// A post by the person on this device: no agent session, not mirrored from another device
/// (those carry "You · <device>"), not a Needs-you prompt.
fn is_own(m: &Value) -> bool {
    m["sessionId"].is_null() && !m["author"].as_str().unwrap_or("").contains(" · ")
}

/// "#general" from the bound card title "#general · Space" (kept in step with renames by
/// `space-channel-titles`).
fn channel_name(db: &Connection, task: &str) -> Result<String> {
    let title: String = db.query_row("SELECT title FROM tasks WHERE id=?1", [task], |r| r.get(0))?;
    Ok(title
        .split(" · ")
        .next()
        .filter(|t| t.starts_with('#') && t.len() > 1)
        .unwrap_or("#channel")
        .to_owned())
}

fn copy_body(db: &Connection, from: &str, original: &str, rows: &[&Value]) -> Result<String> {
    let mut out = format!("Moved from {from}: {original}\n");
    let mut left = 0;
    for (i, m) in rows.iter().enumerate() {
        let to = match m["recipientId"].as_str() {
            Some(id) => db
                .query_row("SELECT name FROM sessions WHERE id=?1", [id], |r| r.get::<_, String>(0))
                .optional()?
                .map(|n| format!(" → {n}"))
                .unwrap_or_default(),
            None => String::new(),
        };
        let part = format!("\n{}{to}:\n{}\n", field(m, "author"), clipped(field(m, "body").trim(), PART_MAX));
        if out.chars().count() + part.chars().count() > BODY_MAX {
            left = rows.len() - i;
            break;
        }
        out.push_str(&part);
    }
    if left > 0 {
        out.push_str(&format!("\n{left} more not copied. Open the original thread to read them.\n"));
    }
    Ok(out.trim_end().to_owned())
}
