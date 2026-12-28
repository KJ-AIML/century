//! Setting a Space up again after this device left it, or joining a channel again after it
//! was closed here. `space_channels::closed` archives the channel's card with its messages, and
//! a message ID exists once per device: a new card for the same room could never import the
//! room's history ("Conflicting team message identity"). So the room's old card comes back.
use super::*;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    // `task_id` is empty once the card is deleted: the room is still known as that relay's.
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS closed_channel_cards(
           room_id TEXT NOT NULL, relay TEXT NOT NULL,
           task_id TEXT REFERENCES tasks(id) ON DELETE SET NULL,
           PRIMARY KEY(room_id,relay));",
    )?;
    Ok(())
}

/// The origin of a Space's relay ("" when none is known). Two relays can hold the same room IDs
/// (a copied database), so a room is only ever known together with its relay. The origin, not
/// the profile ID: a relay removed and added again is the same relay.
fn relay_of(db: &Connection, space: &str) -> Result<String> {
    let url: Option<String> = db
        .query_row(
            "SELECT coalesce((SELECT p.canonical_origin FROM local_spaces s JOIN relay_profiles p ON p.id=s.relay_id
                 WHERE s.space_id=?1),
               (SELECT url FROM team_relay_config WHERE single=1
                 AND NOT EXISTS(SELECT 1 FROM local_spaces WHERE space_id=?1 AND relay_id IS NOT NULL)))",
            [space],
            |r| r.get(0),
        )?;
    Ok(url.map(|u| crate::relay_route::origin_of(&u).unwrap_or(u)).unwrap_or_default())
}

/// Called while the card is still bound: remembers which card holds the room's messages.
pub(super) fn remember_card(db: &Connection, task: &str) -> Result<()> {
    let bound: Vec<(String, String)> = db
        .prepare(
            "SELECT space_id,room_id FROM local_space_channels
             WHERE local_task_id=?1 AND room_id<>'' AND EXISTS(SELECT 1 FROM tasks WHERE id=?1)",
        )?
        .query_map([task], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    for (space, room) in bound {
        db.execute(
            "INSERT INTO closed_channel_cards(room_id,relay,task_id) VALUES(?1,?2,?3)
             ON CONFLICT(room_id,relay) DO UPDATE SET task_id=excluded.task_id",
            params![room, relay_of(db, &space)?, task],
        )?;
    }
    Ok(())
}

/// Binds the old cards of `join` (`[{channelId, roomId}]`) to the Space again: restored from
/// the archive and moved to `workspaceId`. This device's agents that were on them are not in
/// the rooms any more, so they leave the cards; the caller enrolls the chosen one.
///
/// Members mirrored from `rooms` (every room of the Space) that this device left on this relay
/// move along and are anchored to the first joined room, as in `space-rebind`.
/// A channel that is bound already, or was never closed here on this relay, is left alone. An
/// old card someone restored from the archive is in use as a local card: nothing is taken from
/// it, and setup stops with what to do.
pub(super) fn reopen(db: &Connection, p: &Value) -> Result<Value> {
    let space = required(p, "spaceId", 160)?;
    let target = required(p, "workspaceId", 160)?;
    by_id(db, WORKSPACES, target)?;
    let relay = relay_of(db, space)?;
    let mut reopened = Vec::new();
    let mut anchor = None;
    for row in p["join"].as_array().into_iter().flatten() {
        let channel = required(row, "channelId", 160)?;
        let room = required(row, "roomId", 160)?;
        anchor.get_or_insert(room);
        let card: Option<String> = db
            .query_row(
                "SELECT task_id FROM closed_channel_cards c WHERE room_id=?1 AND relay=?4 AND task_id IS NOT NULL
                 AND NOT EXISTS(SELECT 1 FROM local_space_channels b
                     WHERE b.room_id=?1 OR b.local_task_id=c.task_id OR (b.space_id=?2 AND b.channel_id=?3))
                 AND NOT EXISTS(SELECT 1 FROM team_links l WHERE l.host_task=?1 OR l.task_id=c.task_id)",
                params![room, space, channel, relay],
                |r| r.get(0),
            )
            .optional()?;
        let Some(card) = card else { continue };
        let old = by_id(db, TASKS, &card)?;
        if old["archivedAt"].is_null() {
            return Err(format!(
                "The old chat card “{}” of this Space is in use on this computer. Archive that card, then try again.",
                field(&old, "title")
            )
            .into());
        }
        db.execute(
            "UPDATE sessions SET task_id=NULL WHERE task_id=?1 AND id NOT IN (SELECT id FROM team_proxies)",
            [&card],
        )?;
        db.execute(
            "DELETE FROM task_participants WHERE task_id=?1 AND session_id NOT IN (SELECT id FROM team_proxies)",
            [&card],
        )?;
        super::task_admin::archive(db, &json!({"taskId": card, "archived": false}))?;
        if field(&old, "workspaceId") != target {
            let stage = projects::task_stage(db, target, None)?;
            let rank = board_order::edge_rank(db, target, &stage, false, &card)?;
            db.execute(
                "UPDATE tasks SET workspace_id=?2, stage=?3, rank=?4, updated_at=?5 WHERE id=?1",
                params![card, target, stage, rank, now()],
            )?;
        }
        db.execute(
            "INSERT INTO local_space_channels(space_id,channel_id,local_task_id,room_id,kind) VALUES(?1,?2,?3,?4,'chat')",
            params![space, channel, card, room],
        )?;
        reopened.push(json!({"channelId": channel, "taskId": card}));
    }
    if let Some(anchor) = anchor {
        for room in p["rooms"].as_array().into_iter().flatten().filter_map(Value::as_str) {
            let members: Vec<String> = db
                .prepare(
                    "SELECT id FROM team_proxies WHERE host_task=?1
                     AND NOT EXISTS(SELECT 1 FROM team_links WHERE host_task=?1)
                     AND NOT EXISTS(SELECT 1 FROM local_space_channels WHERE room_id=?1 AND space_id<>?3)
                     AND EXISTS(SELECT 1 FROM closed_channel_cards WHERE room_id=?1 AND relay=?2)
                     AND NOT EXISTS(SELECT 1 FROM closed_channel_cards WHERE room_id=?1 AND relay<>?2)",
                )?
                .query_map([room, relay.as_str(), space], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            for id in members {
                db.execute(
                    "DELETE FROM task_participants WHERE session_id=?1
                     AND task_id IN (SELECT id FROM tasks WHERE workspace_id<>?2)",
                    params![id, target],
                )?;
                db.execute(
                    "UPDATE sessions SET workspace_id=?2, task_id=NULL WHERE id=?1 AND workspace_id<>?2",
                    params![id, target],
                )?;
                db.execute("UPDATE team_proxies SET host_task=?2 WHERE id=?1", params![id, anchor])?;
            }
        }
    }
    Ok(json!({"reopened": reopened}))
}

/// A mirrored member is known by the room it was first seen in, and another channel room may
/// list it only while this device is linked to that first room (`team_mirror::same_space`).
/// When the last link to `room` goes, its members move to another linked room of the Space.
/// Otherwise every other channel stopped syncing ("Remote ID conflicts with a local session").
pub(super) fn keep_members_known(db: &Connection, space: &str, room: &str) -> Result<()> {
    db.execute(
        "UPDATE team_proxies SET host_task=(SELECT min(c.room_id) FROM local_space_channels c
             JOIN team_links l ON l.task_id=c.local_task_id AND l.host_task=c.room_id WHERE c.space_id=?1)
         WHERE host_task=?2 AND NOT EXISTS(SELECT 1 FROM team_links WHERE host_task=?2)
         AND EXISTS(SELECT 1 FROM local_space_channels c
             JOIN team_links l ON l.task_id=c.local_task_id AND l.host_task=c.room_id WHERE c.space_id=?1)",
        params![space, room],
    )?;
    Ok(())
}

/// The same for a channel an earlier build closed: a member whose first room has no link here
/// moves to a linked channel room that listed it on its last read.
pub(super) fn repair_members(db: &Connection) -> Result<()> {
    const LISTING: &str = "FROM team_room_members m JOIN team_links l ON l.host_task=m.host_task
        JOIN local_space_channels c ON c.room_id=m.host_task AND c.local_task_id=l.task_id
        WHERE m.session_id=team_proxies.id";
    db.execute(
        &format!(
            "UPDATE team_proxies SET host_task=(SELECT min(m.host_task) {LISTING})
             WHERE NOT EXISTS(SELECT 1 FROM team_links WHERE host_task=team_proxies.host_task)
             AND EXISTS(SELECT 1 {LISTING})"
        ),
        [],
    )?;
    Ok(())
}
