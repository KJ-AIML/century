use super::*;
use std::collections::HashSet;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS team_identity(slot INTEGER PRIMARY KEY CHECK(slot=1),device_id TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS team_proxies(
           id TEXT PRIMARY KEY REFERENCES sessions(id),host_task TEXT NOT NULL,
           device TEXT NOT NULL,platform TEXT NOT NULL,last_seen INTEGER NOT NULL DEFAULT 0);
         CREATE TABLE IF NOT EXISTS team_seen(
           task_id TEXT NOT NULL REFERENCES tasks(id),message_id TEXT NOT NULL REFERENCES messages(id),
           PRIMARY KEY(task_id,message_id));
         CREATE TABLE IF NOT EXISTS team_room_members(
           host_task TEXT NOT NULL,session_id TEXT NOT NULL,
           PRIMARY KEY(host_task,session_id));",
    )?;
    db.execute(
        "INSERT OR IGNORE INTO team_identity VALUES(1,?1)",
        [new_id()],
    )?;
    // Remote agents a linked room still lists come back on their cards (an earlier build hid
    // them, or they were deleted here while still in the room).
    restore_room_members(db)?;
    // Earlier builds left proxies behind after their last channel. Clear them once per open.
    retire_orphan_proxies(db)?;
    Ok(())
}

/// Mirrored agents that a room this device is linked to listed on its last read
/// (`team_room_members`, written by `sync_roster`).
const LISTED: &str = "SELECT m.session_id FROM team_room_members m
    JOIN team_links l ON l.host_task=m.host_task
    WHERE NOT EXISTS(SELECT 1 FROM team_revocations r WHERE r.task_id=l.task_id AND r.session_id=l.session_id)";

/// Whether `id` is a mirrored agent that one of this device's linked rooms still lists.
pub(super) fn listed_by_a_room(db: &Connection, id: &str) -> Result<bool> {
    Ok(db
        .prepare(&format!("SELECT 1 FROM ({LISTED}) WHERE session_id=?1"))?
        .exists([id])?)
}

/// Puts every mirrored agent a linked room lists back on that room's card and in the agent
/// lists. Returns how many hidden agents came back.
pub(super) fn restore_room_members(db: &Connection) -> Result<usize> {
    db.execute(
        "INSERT OR IGNORE INTO task_participants(task_id,session_id)
         SELECT DISTINCT l.task_id, m.session_id FROM team_room_members m
         JOIN team_links l ON l.host_task=m.host_task
         JOIN team_proxies p ON p.id=m.session_id
         JOIN tasks t ON t.id=l.task_id
         WHERE NOT EXISTS(SELECT 1 FROM team_revocations r WHERE r.task_id=l.task_id AND r.session_id=l.session_id)",
        [],
    )?;
    Ok(db.execute(
        &format!(
            "DELETE FROM deleted_sessions WHERE session_id IN (SELECT id FROM team_proxies)
             AND session_id IN ({LISTED})"
        ),
        [],
    )?)
}

/// A mirrored remote agent (a `team_proxies` row) that is no longer a member of any local
/// card, and that no linked room lists any more (`team_room_members`), leaves the agent lists: it is deleted the way `session.delete` deletes a session,
/// so posts it wrote keep their author and references. Local sessions are never touched.
/// The proxy row stays as the record of where the agent came from; when a room lists the
/// agent again, `upsert_proxy` brings it back.
pub(super) fn retire_orphan_proxies(db: &Connection) -> Result<usize> {
    const ORPHANS: &str = "SELECT p.id FROM team_proxies p WHERE
        NOT EXISTS(SELECT 1 FROM task_participants t WHERE t.session_id=p.id)
        AND p.id NOT IN (SELECT session_id FROM deleted_sessions)
        AND p.id NOT IN (SELECT id FROM team_host_proxies)
        AND p.id NOT IN (SELECT m.session_id FROM team_room_members m
            JOIN team_links l ON l.host_task=m.host_task)";
    db.execute(
        &format!("UPDATE sessions SET status='offline',task_id=NULL WHERE id IN ({ORPHANS})"),
        [],
    )?;
    db.execute(
        &format!("UPDATE board_deliveries SET state='inbox' WHERE state='queued' AND session_id IN ({ORPHANS})"),
        [],
    )?;
    db.execute(&format!("UPDATE team_proxies SET last_seen=0 WHERE id IN ({ORPHANS})"), [])?;
    Ok(db.execute(
        &format!("INSERT OR IGNORE INTO deleted_sessions(session_id,deleted_at) SELECT id,?1 FROM ({ORPHANS})"),
        [now()],
    )?)
}

pub(super) fn identity(db: &Connection, task: &str, session: &str) -> Result<Value> {
    let card = by_id(db, TASKS, task)?;
    let actor = by_id(db, SESSIONS, session)?;
    same_workspace(&actor, field(&card, "workspaceId"))?;
    let proxy = db.prepare("SELECT 1 FROM team_proxies WHERE id=?1 UNION ALL SELECT 1 FROM team_host_proxies WHERE id=?1")?.exists([session])?;
    if proxy || actor["mode"] == "sample" {
        return Err("Choose an existing local agent session.".into());
    }
    let device_id: String = db.query_row(
        "SELECT device_id FROM team_identity WHERE slot=1",
        [],
        |r| r.get(0),
    )?;
    Ok(
        json!({"sessionId":session,"name":actor["name"],"provider":actor["provider"],"status":actor["status"],
        "deviceId":device_id,"device":device_label()}),
    )
}

pub(super) fn device_label() -> String {
    static LABEL: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    LABEL.get_or_init(read_device_label).clone()
}

fn read_device_label() -> String {
    let device = ["COMPUTERNAME", "HOSTNAME"]
        .iter()
        .find_map(|key| std::env::var(key).ok())
        .or_else(|| std::fs::read_to_string("/etc/hostname").ok())
        .or_else(|| {
            #[cfg(target_os = "macos")]
            {
                return std::process::Command::new("/bin/hostname")
                    .output()
                    .ok()
                    .filter(|o| o.status.success())
                    .and_then(|o| String::from_utf8(o.stdout).ok());
            }
            #[cfg(not(target_os = "macos"))]
            {
                None
            }
        })
        .unwrap_or_else(|| std::env::consts::OS.to_owned());
    let label: String = device
        .trim()
        .chars()
        .filter(|c| !c.is_control())
        .take(64)
        .collect();
    if label.is_empty() {
        std::env::consts::OS.to_owned()
    } else {
        label
    }
}

pub(super) fn outbox(db: &Connection, task: &str, session: &str) -> Result<Value> {
    identity(db, task, session)?;
    let (_, _, start, _) = binding(db, task, session)?;
    let mut rows = query(db,MESSAGES,
        "AS m WHERE task_id=?1 AND seq>?3 AND
         (session_id=?2 OR (session_id IS NULL AND ?2=(SELECT l.session_id FROM team_links l
             JOIN task_participants p USING(task_id,session_id) WHERE l.task_id=?1 AND l.start_seq<m.seq
             AND NOT EXISTS(SELECT 1 FROM team_revocations r WHERE r.task_id=l.task_id AND r.session_id=l.session_id)
             ORDER BY l.last_error IS NOT NULL,l.start_seq,l.session_id LIMIT 1)))
         AND NOT EXISTS(SELECT 1 FROM team_seen WHERE task_id=?1 AND message_id=m.id)
         AND ((m.anchor IS NULL AND m.quote_part=0) OR EXISTS(SELECT 1 FROM anchor_support WHERE task_id=?1 AND session_id=?2))
         AND (m.quote_of IS NULL OR ((EXISTS(SELECT 1 FROM team_seen WHERE task_id=?1 AND message_id=m.quote_of)
             OR EXISTS(SELECT 1 FROM messages p WHERE p.task_id=?1 AND p.id=m.quote_of AND p.quote_part=1))
             AND EXISTS(SELECT 1 FROM quote_support WHERE task_id=?1 AND session_id=?2)))
         AND (m.reply_to IS NULL OR EXISTS(SELECT 1 FROM team_seen WHERE task_id=?1 AND message_id=m.reply_to))
         AND (m.recipient_id IS NULL OR EXISTS(SELECT 1 FROM task_participants p WHERE p.task_id=?1
             AND p.session_id=m.recipient_id AND (p.session_id IN (SELECT id FROM team_proxies)
             OR p.session_id IN (SELECT session_id FROM team_links WHERE task_id=?1))))
         ORDER BY m.seq LIMIT 6",params![task,session,start])?;
    // Never split a freshly committed pair at the outbox limit. The Worker
    // stores one sync request atomically, though readers still paginate it.
    if rows.last().is_some_and(|m| m["quotePart"] == true) { rows.pop(); }
    Ok(json!(rows))
}

fn binding(db: &Connection, task: &str, session: &str) -> Result<(String, i64, i64, i64)> {
    db.query_row(
        "SELECT l.host_task,l.after_seq,l.start_seq,l.live_after FROM team_links l
        JOIN task_participants p USING(task_id,session_id) WHERE l.task_id=?1 AND l.session_id=?2
        AND l.session_id NOT IN (SELECT session_id FROM deleted_sessions)
        AND NOT EXISTS(SELECT 1 FROM team_revocations r WHERE r.task_id=l.task_id AND r.session_id=l.session_id)",
        params![task, session],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
    )
    .optional()?
    .ok_or_else(|| "This session no longer shares this card.".into())
}

/// All callers hold the Store's write transaction. A lost acknowledgement can
/// replay a whole page without duplicating a post or queuing another local turn.
pub(super) fn import(db: &Connection, request: &Value) -> Result<Value> {
    let task = required(request, "taskId", 160)?;
    let session = required(request, "sessionId", 160)?;
    let (host_task, after, start, live_after) = binding(db, task, session)?;
    let page = &request["page"];
    if page["taskId"] != host_task {
        return Err("The reply belongs to a different team room.".into());
    }
    let workspace = by_id(db, TASKS, task)?["workspaceId"]
        .as_str()
        .unwrap()
        .to_owned();
    let members = page["members"].as_array().ok_or("Missing team roster.")?;
    if !members.iter().any(|m| m["id"] == session) {
        return Err("The host removed this team member.".into());
    }
    sync_roster(db, task, &host_task, &workspace, members)?;
    db.execute("DELETE FROM anchor_support WHERE task_id=?1 AND session_id=?2", params![task,session])?;
    if page["anchorVersion"] == 1 && page["quoteOf"] == 1 {
        db.execute("INSERT INTO anchor_support VALUES(?1,?2)", params![task,session])?;
    }
    db.execute("DELETE FROM quote_support WHERE task_id=?1 AND session_id=?2", params![task,session])?;
    if page["quoteOf"] == 1 {
        db.execute("INSERT INTO quote_support VALUES(?1,?2)", params![task,session])?;
    }
    for ack in page["acked"]
        .as_array()
        .ok_or("Missing acknowledgement list.")?
    {
        let id = ack.as_str().ok_or("Invalid acknowledgement.")?;
        let matches = db
            .prepare(
                "SELECT 1 FROM messages WHERE id=?1 AND task_id=?2 AND seq>?3
            AND (session_id IS NULL OR session_id=?4)",
            )?
            .exists(params![id, task, start, session])?;
        if !matches {
            return Err("Invalid acknowledgement for this member.".into());
        }
        remember(db, task, id)?;
    }
    super::attachments::import_deleted(db, &host_task, &page["deletedFiles"])?;
    let mut cursor = after;
    for remote in page["messages"]
        .as_array()
        .ok_or("Missing team conversation.")?
    {
        let seq = remote["seq"]
            .as_i64()
            .filter(|s| *s > 0)
            .ok_or("Invalid board sequence.")?;
        if seq <= after {
            continue;
        }
        if seq <= cursor {
            return Err("Invalid team message order.".into());
        }
        let id = required(remote, "id", 160)?;
        let stored = if db
            .prepare("SELECT 1 FROM messages WHERE id=?1")?
            .exists([id])?
        {
            let existing = by_id(db, MESSAGES, id)?;
            // A reply saved here names who asked; one sent without that name is the same post.
            let unnamed = remote["recipientId"].is_null() && remote["replyTo"].is_string();
            if existing["taskId"] != task
                || (existing["quotePart"] == true) != (remote["quotePart"] == true)
                || ["sessionId", "recipientId", "kind", "body", "replyTo", "quoteOf", "anchor"]
                    .iter()
                    .any(|k| existing[*k] != remote[*k] && !(*k == "recipientId" && unnamed))
            {
                return Err("Conflicting team message identity.".into());
            }
            existing
        } else {
            let saved = import_message(db, task, &host_task, &workspace, remote, id)?;
            // A person's answer from another device to one of this device's agent requests.
            if saved["quoteOf"].is_null() && saved["quotePart"] != true {
                super::agent_prompts::on_imported(db, &saved)?;
            }
            super::memory::on_imported(db, &saved)?;
            super::settle_questions(db, &saved)?;
            saved
        };
        if seq > live_after {
            deliver_to_local_member(db, &stored, session)?;
            // A "Who should take this?" pick or a new thread owner naming this agent.
            super::turns::on_imported(db, &stored, session)?;
        }
        remember(db, task, id)?;
        cursor = seq;
    }
    // Authors seen only in history are mirrored for attribution, not as agents.
    retire_orphan_proxies(db)?;
    db.execute(
        "UPDATE team_links SET after_seq=max(after_seq,?3) WHERE task_id=?1 AND session_id=?2",
        params![task, session, cursor],
    )?;
    Ok(json!({"after":cursor}))
}

fn remember(db: &Connection, task: &str, id: &str) -> Result<()> {
    db.execute(
        "INSERT OR IGNORE INTO team_seen(task_id,message_id) VALUES(?1,?2)",
        params![task, id],
    )?;
    Ok(())
}

pub(super) fn sync_roster(
    db: &Connection,
    task: &str,
    host: &str,
    workspace: &str,
    members: &[Value],
) -> Result<()> {
    let mut active = HashSet::new();
    for member in members {
        let id = required(member, "id", 160)?;
        if !active.insert(id) {
            return Err("Repeated session in the remote roster.".into());
        }
        if db
            .prepare(
                "SELECT 1 FROM team_links WHERE session_id=?1 AND task_id=?2 AND host_task=?3",
            )?
            .exists(params![id, task, host])?
        {
            continue;
        }
        // One of this device's own sessions, deleted here while the room still lists it, is
        // not a remote agent. Mirroring it failed the whole page ("Remote ID conflicts with a
        // local session"), so nothing synced. A live local session still fails the page.
        if db
            .prepare(
                "SELECT 1 FROM deleted_sessions WHERE session_id=?1
                 AND session_id NOT IN (SELECT id FROM team_proxies)
                 AND session_id NOT IN (SELECT id FROM team_host_proxies)",
            )?
            .exists([id])?
        {
            continue;
        }
        upsert_proxy(db, host, workspace, member, true)?;
        collaboration::join(db, task, id)?;
    }
    // What this room lists, so a mirrored agent stays known while the room lists it even
    // when its card membership is lost (see restore_room_members).
    db.execute("DELETE FROM team_room_members WHERE host_task=?1", [host])?;
    for id in &active {
        db.execute(
            "INSERT OR IGNORE INTO team_room_members(host_task,session_id)
             SELECT ?1,?2 WHERE EXISTS(SELECT 1 FROM team_proxies WHERE id=?2)",
            params![host, id],
        )?;
    }
    let previous=query(db,"SELECT p.session_id AS id FROM task_participants p JOIN team_proxies t ON t.id=p.session_id",
        "WHERE p.task_id=?1",[task])?;
    for old in previous {
        let id = field(&old, "id");
        if !active.contains(id) {
            db.execute(
                "DELETE FROM task_participants WHERE task_id=?1 AND session_id=?2",
                params![task, id],
            )?;
        }
    }
    retire_orphan_proxies(db)?;
    Ok(())
}

fn upsert_proxy(
    db: &Connection,
    host: &str,
    workspace: &str,
    member: &Value,
    update: bool,
) -> Result<()> {
    let id = required(member, "id", 160)?;
    let existing: Option<(String, Option<String>)> = db
        .query_row(
            "SELECT s.workspace_id,t.host_task FROM sessions s
        LEFT JOIN team_proxies t ON t.id=s.id WHERE s.id=?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    if let Some((ws, origin)) = &existing {
        // Only an existing *proxy* may be reused (a local session has no origin),
        // and only by a room that shares its host: the same room, a room with the
        // same pinned authority, or another channel room of the same joined Space.
        let related = match origin.as_deref() {
            None => false,
            Some(origin) if origin == host => true,
            Some(origin) => same_authority(db, origin, host)? || same_space(db, origin, host)?,
        };
        if ws != workspace || !related {
            return Err("Remote ID conflicts with a local session.".into());
        }
        if !update {
            return Ok(());
        }
        // A retired proxy that a room lists again comes back (see retire_orphan_proxies).
        db.execute("DELETE FROM deleted_sessions WHERE session_id=?1", [id])?;
    }
    let base = required(member, "name", 160)?;
    let device = optional(member, "device", 160)?.unwrap_or("Remote device");
    let platform = optional(member, "platform", 32)?.unwrap_or("");
    let provider = choice(
        required(member, "provider", 32)?,
        &["Codex", "Claude", "Grok", "Agy", "OpenCode", "Pi", "Other"],
        "provider",
    )?;
    if [base, device, platform]
        .iter()
        .any(|v| v.chars().any(char::is_control))
    {
        return Err("Invalid participant label.".into());
    }
    let mut name = base.to_owned();
    let mut taken = db.prepare(
        "SELECT 1 FROM sessions WHERE workspace_id=?1 AND id<>?2 AND name=?3 COLLATE NOCASE
        AND id NOT IN (SELECT session_id FROM deleted_sessions)",
    )?;
    if taken.exists(params![workspace, id, &name])? {
        name = format!("{base} · {device}");
        let mut n = 2;
        while taken.exists(params![workspace, id, &name])? {
            name = format!("{base} · {device} {n}");
            n += 1;
        }
    }
    let online = member["online"]
        .as_bool()
        .unwrap_or(member["online"].as_i64() == Some(1));
    let status = if online {
        member["status"]
            .as_str()
            .filter(|s| STATUSES.contains(s))
            .unwrap_or("unknown")
    } else {
        "offline"
    };
    db.execute("INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at)
        VALUES(?1,?2,?3,?4,'linked',?5,?6,?7,?8)
        ON CONFLICT(id) DO UPDATE SET name=excluded.name,provider=excluded.provider,status=excluded.status,locator=excluded.locator",
        params![id,workspace,name,provider,status,new_id(),device,now()])?;
    db.execute("INSERT INTO session_settings(session_id,runner) VALUES(?1,'external') ON CONFLICT(session_id) DO UPDATE SET runner='external'",[id])?;
    db.execute("INSERT INTO team_proxies(id,host_task,device,platform,last_seen) VALUES(?1,?2,?3,?4,?5)
        ON CONFLICT(id) DO UPDATE SET device=excluded.device,platform=excluded.platform,last_seen=excluded.last_seen",
        params![id,host,device,platform,if online{now()}else{0}])?;
    Ok(())
}

fn same_authority(db: &Connection, origin: &str, host: &str) -> Result<bool> {
    Ok(db
        .prepare(
            "SELECT 1 FROM team_rooms a
            JOIN team_rooms b ON b.authority=a.authority WHERE a.host_task=?1 AND b.host_task=?2",
        )?
        .exists(params![origin, host])?)
}

// Channel rooms of one Space each have their own relay URL, so their pinned
// authorities differ. Both rooms must be bound to a channel of the same local
// Space *and* linked to that channel's local card through an enrolled member.
fn same_space(db: &Connection, origin: &str, host: &str) -> Result<bool> {
    Ok(db
        .prepare(
            "SELECT 1 FROM local_space_channels a
            JOIN local_space_channels b ON b.space_id=a.space_id
            WHERE a.room_id=?1 AND b.room_id=?2
            AND EXISTS(SELECT 1 FROM team_links WHERE task_id=a.local_task_id AND host_task=?1)
            AND EXISTS(SELECT 1 FROM team_links WHERE task_id=b.local_task_id AND host_task=?2)",
        )?
        .exists(params![origin, host])?)
}

fn import_message(
    db: &Connection,
    task: &str,
    host: &str,
    workspace: &str,
    row: &Value,
    id: &str,
) -> Result<Value> {
    let author = required(row, "author", 320)?;
    let sender = optional(row, "sessionId", 160)?;
    let to = optional(row, "recipientId", 160)?;
    for (peer, label) in [(sender, author), (to, "Former participant")] {
        if let Some(peer) = peer {
            let local = db
                .prepare(
                    "SELECT 1 FROM team_links WHERE task_id=?1 AND session_id=?2 AND host_task=?3",
                )?
                .exists(params![task, peer, host])?;
            if local {
                if sender == Some(peer) {
                    return Err("The remote board cannot create posts as a local agent.".into());
                }
            } else {
                upsert_proxy(
                    db,
                    host,
                    workspace,
                    &json!({"id":peer,"name":clipped(label,120),"provider":"Other"}),
                    false,
                )?;
            }
        }
    }
    // Files on the post (relay room files, downloaded on demand).
    let files = super::attachments::import_remote(db, task, host, &row["attachments"])?;
    // Only trust the relay's authoritative room file digest, never the sender's anchor.
    let referenced = row["anchor"]["attachmentId"].as_str();
    for id in files.iter().map(|file| field(file, "id")).chain(referenced) {
        if let Some(hash) = row["attachmentHashes"][id].as_str().filter(|h| h.len() == 64) {
            db.execute("UPDATE chat_attachments SET sha256=?3 WHERE task_id=?1 AND id=?2 AND remote=1 AND sha256 IS NULL",
                params![task,id,hash])?;
        }
    }
    let mut payload = json!({"taskId":task,"sessionId":sender,"recipientId":to,"kind":row["kind"],
        "body":row["body"],"replyTo":row["replyTo"],"quoteOf":row["quoteOf"],"quotePart":row["quotePart"],"anchor":row["anchor"],"author":clipped(author,130),
        "remoteImport":true});
    if !files.is_empty() {
        payload["attachments"] = json!(files);
    }
    let saved = save_message_with_id(db, &payload, id)?;
    if let Some(time) = row["createdAt"].as_i64() {
        db.execute(
            "UPDATE messages SET author=?2,created_at=?3 WHERE id=?1",
            params![id, author, time],
        )?;
    }
    Ok(saved)
}

fn deliver_to_local_member(db: &Connection, message: &Value, session: &str) -> Result<()> {
    // Request cards, answers and outcomes are for people: they never wake an agent.
    if super::agent_prompts::is_marker(message["body"].as_str().unwrap_or("")) {
        return Ok(());
    }
    if message["sessionId"] == session {
        return Ok(());
    }
    // Only a post addressed to this agent (or a person's post to everyone) is its turn.
    match collaboration::audience(db, message)? {
        collaboration::Audience::Everyone => {}
        collaboration::Audience::Only(ids) if ids.iter().any(|id| id == session) => {}
        _ => return Ok(()),
    }
    if db
        .prepare("SELECT 1 FROM board_deliveries WHERE message_id=?1 AND session_id=?2")?
        .exists(params![field(message, "id"), session])?
    {
        return Ok(());
    }
    // Limit even a broadcast to this locally joined session. Other local runtimes
    // have their own enrollment watermark and may not belong to this remote room.
    let mut delivery = message.clone();
    delivery["recipientId"] = json!(session);
    collaboration::route(db, &delivery, None)
}
