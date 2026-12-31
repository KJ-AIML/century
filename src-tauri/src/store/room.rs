use super::*;
use sha2::{Digest, Sha256};

impl Store {
    pub(crate) fn require_local_agent(&self, id: &str) -> std::result::Result<(), String> {
        let db = self.db.lock().map_err(|_| "Board unavailable.")?;
        let remote = db
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM team_host_proxies WHERE id=?1
            UNION ALL SELECT 1 FROM team_proxies WHERE id=?1)",
                [id],
                |r| r.get::<_, bool>(0),
            )
            .map_err(|e| e.to_string())?;
        if remote {
            Err(
                "This agent runs on another device. Address it in the shared team conversation."
                    .into(),
            )
        } else {
            Ok(())
        }
    }
    // The private board CLI and desktop pairing flow use these operations. The
    // HTTPS gateway exposes only team-call. It cannot dispatch local Store ops.
    pub fn team(&self, op: &str, p: &Value) -> std::result::Result<Value, String> {
        let mut db = self.db.lock().map_err(|_| "Board unavailable.")?;
        if let Some(guest) = &self.guest {
            super::guest::check(&db, guest, p).map_err(|e| e.to_string())?;
        }
        let behavior = if matches!(
            op,
            "team-bindings"
                | "team-outbox"
                | "team-identity"
                | "team-check-invite"
                | "relay-config-get"
                | "relay-room-get"
                | "team-local-members"
                | "team-is-proxy"
                | "space-local-get"
                | "space-secret-list"
                | "space-secret-get"
                | "space-local-ids"
                | "space-local-list"
                | "space-card-chat"
                | "space-device-info"
                | "space-channel-roster"
                | "space-message-meta-cursor"
                | "space-message-overlay"
                | "attachment-row"
                | "attachment-find"
                | "attachment-waiting"
                | "attachment-deleted-cursor"
                | "attachment-message-task"
                | "attachment-message-paths"
        ) {
            TransactionBehavior::Deferred
        } else {
            TransactionBehavior::Immediate
        };
        let tx = db
            .transaction_with_behavior(behavior)
            .map_err(|e| e.to_string())?;
        let result = local(&tx, op, p).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(result)
    }
}

fn local(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    let task = || required(p, "taskId", 160);
    let session = || required(p, "sessionId", 160);
    match op {
        "team-config" => {
            db.execute(
                "INSERT OR REPLACE INTO team_host_config(single,url,ca) VALUES(1,?1,?2)",
                params![required(p, "url", 1024)?, required(p, "ca", 32768)?],
            )?;
            Ok(json!(true))
        }
        "relay-config-get" => {
            if migration::retired(db)? { return Ok(Value::Null); }
            let row = db
                .query_row(
                    "SELECT url,secret FROM team_relay_config WHERE single=1",
                    [],
                    |r| Ok(json!({"url": r.get::<_, String>(0)?, "secret": r.get::<_, String>(1)?})),
                )
                .optional()?;
            Ok(row.unwrap_or(Value::Null))
        }
        "relay-config-set" => {
            if migration::retired(db)? {
                return Err("This board uses relay profiles. Open Settings to manage them.".into());
            }
            let raw_url = optional(p, "url", 512)?.unwrap_or("").trim_end_matches('/');
            if raw_url.is_empty() {
                db.execute("DELETE FROM team_relay_config WHERE single=1", [])?;
                return Ok(json!({"url": "", "hasSecret": false}));
            }
            if !raw_url.starts_with("https://")
                || raw_url.len() <= 8
                || raw_url.contains('@')
                || raw_url.contains('?')
                || raw_url.contains('#')
                || raw_url.chars().any(|c| c.is_control() || c.is_whitespace())
            {
                return Err("Cloud Relay URL must be a valid https:// address.".into());
            }
            let existing_secret: Option<String> = db
                .query_row(
                    "SELECT secret FROM team_relay_config WHERE single=1",
                    [],
                    |r| r.get(0),
                )
                .optional()?;
            let secret = if p["clearSecret"] == true {
                String::new()
            } else if let Some(next) = optional(p, "secret", 512)? {
                next.to_owned()
            } else {
                existing_secret.unwrap_or_default()
            };
            db.execute(
                "INSERT OR REPLACE INTO team_relay_config(single,url,secret) VALUES(1,?1,?2)",
                params![raw_url, secret],
            )?;
            Ok(json!({"url": raw_url, "hasSecret": !secret.is_empty()}))
        }
        "relay-room-get" => {
            let t = task()?;
            let room = by_id(db, TASKS, t)?;
            if by_id(db, WORKSPACES, field(&room, "workspaceId"))?["sample"] == true {
                return Err("Choose a real project group.".into());
            }
            let existing = db
                .query_row(
                    "SELECT room_id,url,admin_token FROM team_relay_rooms WHERE task_id=?1",
                    [t],
                    |r| {
                        Ok(json!({
                            "roomId": r.get::<_, String>(0)?,
                            "url": r.get::<_, String>(1)?,
                            "adminToken": r.get::<_, String>(2)?,
                        }))
                    },
                )
                .optional()?;
            Ok(json!({
                "taskId": t,
                "title": room["title"],
                "room": existing,
            }))
        }
        "relay-room-save" => {
            let t = task()?;
            let room = by_id(db, TASKS, t)?;
            if by_id(db, WORKSPACES, field(&room, "workspaceId"))?["sample"] == true {
                return Err("Choose a real project group.".into());
            }
            let room_id = required(p, "roomId", 160)?;
            let url = required(p, "url", 1024)?;
            let admin_token = required(p, "adminToken", 64)?;
            if db
                .prepare("SELECT 1 FROM room_grants WHERE task_id=?1")?
                .exists([t])?
            {
                return Err("This group is already hosted on a local LAN gateway.".into());
            }
            db.execute(
                "INSERT OR REPLACE INTO team_relay_rooms(task_id,room_id,url,admin_token,created_at)
                 VALUES(?1,?2,?3,?4,?5)",
                params![t, room_id, url, admin_token, now()],
            )?;
            Ok(json!(true))
        }
        "team-local-members" => {
            let t = task()?;
            let room = by_id(db, TASKS, t)?;
            if by_id(db, WORKSPACES, field(&room, "workspaceId"))?["sample"] == true {
                return Err("Choose a real project group.".into());
            }
            let linked = query(
                db,
                "SELECT l.session_id AS id FROM team_links l
                 WHERE l.task_id=?1 AND NOT EXISTS(SELECT 1 FROM team_revocations r
                 WHERE r.task_id=l.task_id AND r.session_id=l.session_id)",
                "ORDER BY l.session_id",
                [t],
            )?;
            let unlinked = query(
                db,
                "SELECT p.session_id AS id FROM task_participants p
                 JOIN sessions s ON s.id=p.session_id
                 WHERE p.task_id=?1 AND s.mode<>'sample'
                 AND s.id NOT IN (SELECT session_id FROM deleted_sessions)
                 AND s.id NOT IN (SELECT id FROM team_proxies)
                 AND s.id NOT IN (SELECT id FROM team_host_proxies)
                 AND NOT EXISTS(SELECT 1 FROM team_links l
                   WHERE l.task_id=p.task_id AND l.session_id=p.session_id
                   AND NOT EXISTS(SELECT 1 FROM team_revocations r
                     WHERE r.task_id=l.task_id AND r.session_id=l.session_id))",
                "ORDER BY p.session_id",
                [t],
            )?;
            Ok(json!({
                "title": room["title"],
                "linked": linked.into_iter().map(|r| r["id"].clone()).collect::<Vec<_>>(),
                "unlinked": unlinked.into_iter().map(|r| r["id"].clone()).collect::<Vec<_>>(),
            }))
        }
        "team-is-proxy" => {
            let s = session()?;
            let is_proxy = db
                .prepare("SELECT 1 FROM team_proxies WHERE id=?1")?
                .exists([s])?;
            Ok(json!(is_proxy))
        }
        "space-bind-save" => {
            let space_id = required(p, "spaceId", 160)?;
            let slug = required(p, "slug", 80)?;
            let name = required(p, "name", 120)?;
            let workspace_id = required(p, "workspaceId", 160)?;
            let local_ws_path = required(p, "localWsPath", 2048)?;
            let cred_mode = optional(p, "credMode", 24)?.unwrap_or("local");
            let prior = super::relay_routes::prior(db, space_id)?;
            db.execute(
                "INSERT INTO local_spaces(space_id,slug,name,workspace_id,local_ws_path,cred_mode,onboarded_at)
                 VALUES(?1,?2,?3,?4,?5,?6,?7)
                 ON CONFLICT(space_id) DO UPDATE SET
                   slug=excluded.slug,
                   name=excluded.name,
                   workspace_id=excluded.workspace_id,
                   local_ws_path=excluded.local_ws_path,
                   cred_mode=excluded.cred_mode",
                params![space_id, slug, name, workspace_id, local_ws_path, cred_mode, now()],
            )?;
            // S6b: a Space set up with an explicit relay profile is bound to it for good.
            super::relay_routes::bind_space(db, p, space_id, name, prior)?;
            Ok(json!(true))
        }
        "space-channel-bind" => {
            let space_id = required(p, "spaceId", 160)?;
            let channel_id = required(p, "channelId", 160)?;
            let local_task_id = required(p, "localTaskId", 160)?;
            let room_id = required(p, "roomId", 160)?;
            let kind = optional(p, "kind", 24)?.unwrap_or("chat");
            if super::relay_routes::room_clash(db, room_id, space_id)? {
                return Err("This channel's room ID is already used by another relay on this device. Nothing was merged.".into());
            }
            db.execute(
                "INSERT INTO local_space_channels(space_id,channel_id,local_task_id,room_id,kind)
                 VALUES(?1,?2,?3,?4,?5)
                 ON CONFLICT(space_id,channel_id) DO UPDATE SET
                   local_task_id=excluded.local_task_id,
                   room_id=excluded.room_id,
                   kind=excluded.kind",
                params![space_id, channel_id, local_task_id, room_id, kind],
            )?;
            Ok(json!(true))
        }
        // W2: bound channel cards follow a rename ("#{name} · {Space}"). Only titles that
        // still look like a channel card ("#...") and changed are rewritten.
        "space-channel-titles" => {
            let space_id = required(p, "spaceId", 160)?;
            let mut changed = 0;
            for row in p["titles"].as_array().into_iter().flatten().take(200) {
                let channel_id = required(row, "channelId", 160)?;
                let title = required(row, "title", 400)?;
                changed += db.execute(
                    "UPDATE tasks SET title=?1 WHERE id=(SELECT local_task_id FROM local_space_channels
                     WHERE space_id=?2 AND channel_id=?3) AND title<>?1 AND substr(title,1,1)='#'",
                    params![title, space_id, channel_id],
                )?;
            }
            Ok(json!({"changed": changed}))
        }
        "space-secret-set" => {
            let space_id = required(p, "spaceId", 160)?;
            let key_name = required(p, "keyName", 120)?;
            let value = optional(p, "value", 4096)?.unwrap_or("");
            if value.is_empty() {
                db.execute(
                    "DELETE FROM local_space_secrets WHERE space_id=?1 AND key_name=?2",
                    params![space_id, key_name],
                )?;
                Ok(json!({"spaceId": space_id, "keyName": key_name, "configured": false}))
            } else {
                db.execute(
                    "INSERT INTO local_space_secrets(space_id,key_name,value,updated_at)
                     VALUES(?1,?2,?3,?4)
                     ON CONFLICT(space_id,key_name) DO UPDATE SET
                       value=excluded.value, updated_at=excluded.updated_at",
                    params![space_id, key_name, value, now()],
                )?;
                Ok(json!({"spaceId": space_id, "keyName": key_name, "configured": true}))
            }
        }
        // Keys typed before the Space was set up here, under the ID it had then. A Space of this
        // device that has that very ID keeps its own.
        "space-secret-adopt" => {
            let (from, to) = (required(p, "fromSpaceId", 160)?, required(p, "spaceId", 160)?);
            let taken: bool = db.query_row(
                "SELECT ?1=?2 OR EXISTS(SELECT 1 FROM local_spaces WHERE space_id=?1)", params![from, to], |r| r.get(0))?;
            if taken { return Ok(json!({"moved": 0})); }
            db.execute(
                "INSERT INTO local_space_secrets(space_id,key_name,value,updated_at)
                 SELECT ?2,key_name,value,updated_at FROM local_space_secrets WHERE space_id=?1
                 ON CONFLICT(space_id,key_name) DO NOTHING", params![from, to])?;
            let moved = db.execute("DELETE FROM local_space_secrets WHERE space_id=?1", [from])?;
            Ok(json!({"moved": moved}))
        }
        // Every Space this device is set up in (the background presence heartbeat).
        "space-local-ids" => {
            let mut stmt = db.prepare("SELECT space_id FROM local_spaces ORDER BY space_id")?;
            let ids = stmt
                .query_map([], |r| r.get::<_, String>(0))?
                .collect::<std::result::Result<Vec<_>, _>>()?;
            Ok(json!(ids))
        }
        "space-local-get" => {
            let space_id = required(p, "spaceId", 160)?;
            let row = db
                .query_row(
                    "SELECT space_id,slug,name,workspace_id,local_ws_path,cred_mode,onboarded_at
                     FROM local_spaces WHERE space_id=?1",
                    [space_id],
                    |r| {
                        Ok(json!({
                            "spaceId": r.get::<_, String>(0)?,
                            "slug": r.get::<_, String>(1)?,
                            "name": r.get::<_, String>(2)?,
                            "workspaceId": r.get::<_, String>(3)?,
                            "localWsPath": r.get::<_, String>(4)?,
                            "credMode": r.get::<_, String>(5)?,
                            "onboardedAt": r.get::<_, i64>(6)?,
                        }))
                    },
                )
                .optional()?;
            let channels = query(
                db,
                "SELECT channel_id AS channelId, local_task_id AS localTaskId, room_id AS roomId, kind
                 FROM local_space_channels",
                "WHERE space_id=?1",
                [space_id],
            )?;
            let secrets = query(
                db,
                "SELECT key_name AS keyName FROM local_space_secrets",
                "WHERE space_id=?1 ORDER BY key_name",
                [space_id],
            )?;
            Ok(json!({
                "local": row,
                "channels": channels,
                "secretKeys": secrets.into_iter().map(|r| r["keyName"].clone()).collect::<Vec<_>>(),
            }))
        }
        // Every Space this device is set up for (century-board finds an agent's Space by its workspace).
        // Newest first: a deleted Space may have left its row on the same folder as its successor.
        "space-local-list" => Ok(json!(query(
            db,
            "SELECT space_id AS spaceId, name, workspace_id AS workspaceId, local_ws_path AS localWsPath FROM local_spaces",
            "ORDER BY onboarded_at DESC, rowid DESC",
            [],
        )?)),
        // The posts about a board card in the Space's channels on this device: the first one and how
        // many (a card's brief and the notes on it name its ID).
        "space-card-chat" => {
            let space_id = required(p, "spaceId", 160)?;
            let card_id = required(p, "cardId", 160)?;
            let rows = query(
                db,
                "SELECT m.id AS messageId, m.task_id AS taskId, m.author, substr(m.body,1,300) AS excerpt, m.created_at AS createdAt,
                        count(*) OVER () AS posts FROM messages m
                 JOIN local_space_channels c ON c.local_task_id=m.task_id",
                "WHERE c.space_id=?1 AND instr(m.body,?2)>0 ORDER BY m.seq LIMIT 1",
                [space_id, card_id],
            )?;
            Ok(rows.into_iter().next().unwrap_or(Value::Null))
        }
        // Who this device has in a Space channel: its own sessions plus the
        // remote members mirrored from the channel room on the last sync. The
        // members drawer uses it when the relay has no members endpoint yet.
        "space-channel-roster" => {
            let space_id = required(p, "spaceId", 160)?;
            let channel_id = required(p, "channelId", 160)?;
            let joined = db
                .prepare("SELECT 1 FROM local_space_channels WHERE space_id=?1 AND channel_id=?2")?
                .exists([space_id, channel_id])?;
            let members = query(
                db,
                "SELECT s.id, s.name, s.provider, s.status,
                        COALESCE(tp.device, hp.device) AS device,
                        COALESCE(tp.platform, hp.platform) AS platform,
                        COALESCE(tp.last_seen, hp.last_seen, s.updated_at) AS lastSeen,
                        (tp.id IS NOT NULL OR hp.id IS NOT NULL) AS remote
                 FROM local_space_channels c
                 JOIN task_participants p ON p.task_id=c.local_task_id
                 JOIN sessions s ON s.id=p.session_id
                 LEFT JOIN team_proxies tp ON tp.id=s.id
                 LEFT JOIN team_host_proxies hp ON hp.id=s.id",
                "WHERE c.space_id=?1 AND c.channel_id=?2 AND s.mode<>'sample'
                 AND s.id NOT IN (SELECT session_id FROM deleted_sessions)
                 ORDER BY s.name",
                [space_id, channel_id],
            )?;
            let members: Vec<Value> = members
                .into_iter()
                .map(|mut m| {
                    m["remote"] = json!(m["remote"].as_i64().unwrap_or(0) != 0);
                    m
                })
                .collect();
            Ok(json!({ "joined": joined, "members": members }))
        }
        "space-device-info" => {
            let space_id = optional(p, "spaceId", 160)?;
            let device_id: String = db.query_row(
                "SELECT coalesce((SELECT d.device_id FROM relay_device_grants d
                 JOIN local_spaces s ON s.relay_id=d.relay_id WHERE s.space_id=?1),
                 device_id) FROM team_identity WHERE slot=1",
                [space_id.as_deref()],
                |r| r.get(0),
            )?;
            let (ws_path, agents) = if let Some(sid) = space_id {
                let binding: Option<(String, String)> = db
                    .query_row(
                        "SELECT workspace_id, local_ws_path FROM local_spaces WHERE space_id=?1",
                        [sid],
                        |r| Ok((r.get(0)?, r.get(1)?)),
                    )
                    .optional()?;
                if let Some((ws_id, path)) = binding {
                    let list = query(
                        db,
                        "SELECT id, name, provider, status FROM sessions",
                        "WHERE workspace_id=?1 AND mode<>'sample'
                         AND id NOT IN (SELECT session_id FROM deleted_sessions)
                         AND id NOT IN (SELECT id FROM team_proxies)
                         AND id NOT IN (SELECT id FROM team_host_proxies)
                         ORDER BY name",
                        [&ws_id],
                    )?;
                    let mut list = list;
                    super::agent_profiles::share(db, &mut list)?;
                    super::agent_activity::share(db, &mut list)?;
                    (path, list)
                } else {
                    (String::new(), Vec::new())
                }
            } else {
                (String::new(), Vec::new())
            };
            Ok(json!({
                "deviceId": device_id,
                "deviceName": team_mirror::device_label(),
                "platform": platform_name(),
                "wsPath": ws_path,
                "agents": agents,
            }))
        }
        "team-invite" => {
            let t = task()?;
            let room = by_id(db, TASKS, t)?;
            if by_id(db, WORKSPACES, field(&room, "workspaceId"))?["sample"] == true {
                return Err("Choose a real project group.".into());
            }
            if db
                .prepare("SELECT 1 FROM team_links WHERE task_id=?1")?
                .exists([t])?
            {
                return Err("Create new invitations on the computer hosting this group.".into());
            }
            let (url, ca) = db
                .query_row(
                    "SELECT url,ca FROM team_host_config WHERE single=1",
                    [],
                    |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
                )
                .optional()?
                .ok_or("Start the Century team gateway on this computer first.")?;
            let token = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
            db.execute(
                "INSERT INTO room_grants(token_hash,task_id,created_at) VALUES(?1,?2,?3)",
                params![Sha256::digest(token.as_bytes()).as_slice(), t, now()],
            )?;
            Ok(json!({"url":url,"ca":ca,"token":token,"taskId":t,"title":room["title"]}))
        }
        "team-identity" => team_mirror::identity(db, task()?, session()?),
        "team-check-invite" => {
            checked_authority(db, task()?, required(p, "hostTask", 160)?, &p["invite"])?;
            Ok(json!(true))
        }
        "team-bind" => {
            let (t, s) = (task()?, session()?);
            team_mirror::identity(db, t, s)?;
            let remote = required(p, "hostTask", 160)?;
            let live_after = p["liveAfter"]
                .as_i64()
                .filter(|n| *n >= 0)
                .ok_or("Invalid enrollment cursor.")?;
            let invite_path = required(p, "path", 32768)?;
            let invite = super::super::team::read_invite(Path::new(invite_path))?;
            if p.get("expectedInvite")
                .is_some_and(|expected| expected != &invite)
            {
                return Err("The invitation file changed during enrollment. Restore the selected invitation and try again.".into());
            }
            let authority = checked_authority(db, t, remote, &invite)?;
            db.execute(
                "INSERT OR IGNORE INTO team_rooms(host_task,authority) VALUES(?1,?2)",
                params![remote, authority.as_slice()],
            )?;
            collaboration::join(db, t, s)?;
            db.execute("INSERT INTO team_links(task_id,session_id,host_task,invite_path,live_after,start_seq)
                VALUES(?1,?2,?3,?4,?5,(SELECT coalesce(max(seq),0) FROM messages WHERE task_id=?1))
                ON CONFLICT(task_id,session_id) DO UPDATE SET invite_path=excluded.invite_path,
                start_seq=CASE WHEN live_after<>excluded.live_after OR EXISTS(SELECT 1 FROM team_revocations
                    WHERE task_id=?1 AND session_id=?2) THEN excluded.start_seq ELSE start_seq END,
                live_after=max(live_after,excluded.live_after),last_error=NULL",
                params![t,s,remote,invite_path,live_after])?;
            db.execute(
                "DELETE FROM team_revocations WHERE task_id=?1 AND session_id=?2",
                params![t, s],
            )?;
            Ok(json!(true))
        }
        "team-bindings" => Ok(json!(query(
            db,
            "SELECT task_id AS taskId,session_id AS sessionId,host_task AS hostTask,
            invite_path AS path,after_seq AS after FROM team_links l",
            "WHERE NOT EXISTS(SELECT 1 FROM team_revocations r
            WHERE r.task_id=l.task_id AND r.session_id=l.session_id)
            AND NOT EXISTS(SELECT 1 FROM relay_holds h WHERE h.kind='task' AND h.local_id=l.task_id)
            AND NOT EXISTS(SELECT 1 FROM local_space_channels c JOIN relay_holds h
                ON h.kind='space' AND h.local_id=c.space_id WHERE c.local_task_id=l.task_id)
            ORDER BY task_id,session_id",
            []
        )?)),
        "team-revoked" => {
            let affected=db.execute("UPDATE team_links SET last_error='Membership revoked by the host.' WHERE task_id=?1
                AND session_id=?2 AND invite_path=?3",params![task()?,session()?,required(p,"path",32768)?])?;
            if affected == 1 {
                db.execute(
                    "INSERT OR IGNORE INTO team_revocations VALUES(?1,?2)",
                    params![task()?, session()?],
                )?;
            }
            Ok(json!(true))
        }
        "team-error" => {
            db.execute(
                "UPDATE team_links SET last_error=?3 WHERE task_id=?1 AND session_id=?2",
                params![
                    task()?,
                    session()?,
                    p["error"].as_str().map(|s| clipped(s, 240))
                ],
            )?;
            Ok(json!(true))
        }
        "team-outbox" => team_mirror::outbox(db, task()?, session()?),
        "team-import" => {
            let result = team_mirror::import(db, p)?;
            db.execute("UPDATE team_links SET last_error=NULL WHERE task_id=?1 AND session_id=?2 AND last_error IS NOT NULL",
                params![task()?,session()?])?;
            Ok(result)
        }
        "team-call" => call(db, p),
        "space-channel-of-task" | "space-channel-task" | "space-channel-unlink"
        | "space-channel-forget" | "space-channel-closed" | "space-rebind"
        | "space-message-meta-import" | "space-message-meta-cursor" | "space-message-overlay"
        | "space-links-repair" | "space-channels-reopen" => {
            super::space_channels::op(db, op, p)
        }
        "space-message-move" => super::space_move::move_thread(db, p),
        "attachment-waiting" | "attachment-moved" | "attachment-unstage" | "attachment-digest" | "attachment-save" | "attachment-row" | "attachment-find" | "attachment-deleted" | "attachment-deleted-cursor" | "attachment-message-task" | "attachment-message-paths" => {
            super::attachments::op(db, op, p)
        }
        "space-secret-list" | "space-secret-get" | "space-secret-reveal" | "space-secret-delete" | "space-local-rename"
        | "space-forget" => super::space_local::op(db, op, p),
        _ => Err("Unknown team operation.".into()),
    }
}

// Check the local destination before consuming a one-use invitation or sending
// queued messages. Repeat the check inside the transaction that saves the link.
fn checked_authority(
    db: &Connection,
    task: &str,
    remote: &str,
    invite: &Value,
) -> Result<[u8; 32]> {
    if required(invite, "taskId", 160)? != remote {
        return Err("The invitation belongs to another group.".into());
    }
    if db
        .prepare(
            "SELECT 1 FROM team_links WHERE task_id=?1 AND host_task<>?2
        UNION ALL SELECT 1 FROM team_links WHERE host_task=?2 AND task_id<>?1
        UNION ALL SELECT 1 FROM room_grants WHERE task_id=?1",
        )?
        .exists(params![task, remote])?
    {
        return Err("This group already has a different host or local room binding.".into());
    }
    let authority: [u8; 32] = Sha256::digest(serde_json::to_vec(&json!([
        required(invite, "url", 1024)?,
        required(invite, "ca", 32768)?
    ]))?)
    .into();
    if db
        .prepare("SELECT 1 FROM team_rooms WHERE host_task=?1 AND authority<>?2")?
        .exists(params![remote, authority.as_slice()])?
    {
        return Err("This group is already paired with another host identity.".into());
    }
    Ok(authority)
}

fn member(db: &Connection, task: &str, id: &str) -> Result<bool> {
    Ok(db
        .prepare("SELECT 1 FROM task_participants WHERE task_id=?1 AND session_id=?2")?
        .exists(params![task, id])?)
}

fn call(db: &Connection, p: &Value) -> Result<Value> {
    let denied = "Group invitation unavailable.";
    let hash = Sha256::digest(required(p, "token", 64)?.as_bytes());
    let (task,bound,device_id,mut live_after,issued)=db.query_row(
        "SELECT task_id,session_id,device_id,live_after,created_at FROM room_grants WHERE token_hash=?1",
        [hash.as_slice()],|r|Ok((r.get::<_,String>(0)?,r.get::<_,Option<String>>(1)?,
            r.get::<_,Option<String>>(2)?,r.get::<_,i64>(3)?,r.get::<_,i64>(4)?)))
        .optional()?.ok_or(denied)?;
    let op = required(p, "op", 16)?;
    let id = required(p, "localSessionId", 64)?;
    let device = required(p, "deviceId", 64)?;
    Uuid::parse_str(id).map_err(|_| denied)?;
    Uuid::parse_str(device).map_err(|_| denied)?;
    let platform = choice(
        required(p, "platform", 16)?,
        &["win32", "linux", "darwin"],
        "platform",
    )?;
    if let Some(bound) = bound {
        if id != bound || device_id.as_deref() != Some(device) || !member(db, &task, id)? {
            return Err(denied.into());
        }
    } else {
        if op != "enroll" || now() - issued > 86_400_000 {
            return Err(denied.into());
        }
        enroll(db, &task, id, device, platform, p)?;
        live_after = db.query_row(
            "SELECT coalesce(max(seq),0) FROM messages WHERE task_id=?1",
            [&task],
            |r| r.get(0),
        )?;
        // An explicit new invitation for this session supersedes its previous grant.
        db.execute(
            "DELETE FROM room_grants WHERE task_id=?1 AND session_id=?2",
            params![task, id],
        )?;
        db.execute(
            "UPDATE room_grants SET session_id=?2,device_id=?3,live_after=?4 WHERE token_hash=?1",
            params![hash.as_slice(), id, device, live_after],
        )?;
    }
    db.execute(
        "UPDATE team_host_proxies SET last_seen=?2,platform=?3 WHERE id=?1",
        params![id, now(), platform],
    )?;
    if let Some(status) = p["status"].as_str().filter(|v| STATUSES.contains(v)) {
        db.execute(
            "UPDATE sessions SET status=?2 WHERE id=?1 AND status<>?2",
            params![id, status],
        )?;
    }
    if op == "enroll" {
        return Ok(json!({"taskId":task,"liveAfter":live_after}));
    }
    if op != "sync" {
        return Err("Unknown group operation.".into());
    }
    let after = p["after"]
        .as_i64()
        .filter(|n| *n >= 0)
        .ok_or("Invalid cursor.")?;
    let posts = p["posts"]
        .as_array()
        .filter(|v| v.len() <= 8)
        .ok_or("Invalid outbox.")?;
    let mut acked = Vec::new();
    for post in posts {
        // A member can leave while another device is offline. Return the new
        // roster even when that device still has a draft addressed to them.
        if let Some(to) = post["recipientId"].as_str() {
            if !member(db, &task, to)?
                && !db
                    .prepare("SELECT 1 FROM messages WHERE id=?1")?
                    .exists([post["id"].as_str().unwrap_or("")])?
            {
                continue;
            }
        }
        accept_post(db, &task, id, post)?;
        acked.push(post["id"].clone());
    }
    let messages = query(
        db,
        MESSAGES,
        "WHERE task_id=?1 AND seq>?2 ORDER BY seq LIMIT 12",
        params![task, after],
    )?;
    let host_label = team_mirror::device_label();
    let members=query(db,"SELECT s.id,s.name,s.provider,s.status,
        coalesce(h.device,?2) AS device,coalesce(h.platform,?3) AS platform,
        CASE WHEN h.id IS NULL OR h.last_seen>?4 THEN 1 ELSE 0 END AS online
        FROM sessions s JOIN task_participants p ON s.id=p.session_id LEFT JOIN team_host_proxies h ON h.id=s.id",
        "WHERE p.task_id=?1 AND s.id NOT IN (SELECT session_id FROM deleted_sessions) ORDER BY s.id",
        params![task,host_label,platform_name(),now()-45_000])?;
    Ok(
        json!({"taskId":task,"liveAfter":live_after,"quoteOf":1,"more":messages.len()==12,"members":members,"messages":messages,"acked":acked}),
    )
}

fn platform_name() -> &'static str {
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        os => os,
    }
}

fn enroll(
    db: &Connection,
    task: &str,
    id: &str,
    device_id: &str,
    platform: &str,
    p: &Value,
) -> Result<()> {
    let room = by_id(db, TASKS, task)?;
    let ws = field(&room, "workspaceId");
    let device = required(p, "device", 100)?;
    let name = required(p, "name", 160)?;
    if device.chars().chain(name.chars()).any(char::is_control) {
        return Err("Invalid member name.".into());
    }
    let provider = choice(
        required(p, "provider", 32)?,
        &["Claude", "Codex", "Agy", "Grok", "OpenCode", "Pi", "Other"],
        "provider",
    )?;
    let exists = db
        .prepare("SELECT 1 FROM sessions WHERE id=?1")?
        .exists([id])?;
    if exists {
        let matches=db.prepare("SELECT 1 FROM team_host_proxies h JOIN sessions s ON s.id=h.id
            WHERE h.id=?1 AND h.device_id=?2 AND s.workspace_id=?3 AND s.id NOT IN (SELECT session_id FROM deleted_sessions)")?
            .exists(params![id,device_id,ws])?;
        if !matches {
            return Err("Session identity already belongs to another member or project.".into());
        }
    } else {
        let mut label = format!("{} · {}", clipped(name, 65), clipped(device, 46));
        if db
            .prepare("SELECT 1 FROM sessions WHERE workspace_id=?1 AND name=?2 COLLATE NOCASE")?
            .exists(params![ws, label])?
        {
            label.push_str(&format!(" ({id})"));
        }
        db.execute("INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at)
            VALUES(?1,?2,?3,?4,'linked','unknown',?5,?6,?7)",params![id,ws,label,provider,new_id(),device,now()])?;
        session_admin::configure(db, &json!({"sessionId":id,"runner":"external"}))?;
        db.execute("INSERT INTO team_host_proxies(id,device_id,device,platform,last_seen) VALUES(?1,?2,?3,?4,?5)",
            params![id,device_id,device,platform,now()])?;
    }
    collaboration::join(db, task, id)?;
    Ok(())
}

fn accept_post(db: &Connection, task: &str, session: &str, p: &Value) -> Result<()> {
    let id = required(p, "id", 64)?;
    Uuid::parse_str(id)?;
    let author = optional(p, "sessionId", 64)?;
    if author.is_some_and(|id| id != session) {
        return Err("Message belongs to another member.".into());
    }
    let body = message_body(p)?;
    let kind = required(p, "kind", 24)?;
    let to = optional(p, "recipientId", 64)?;
    let reply = optional(p, "replyTo", 64)?;
    if let Some(stored) = query(db, MESSAGES, "WHERE id=?1", [id])?.first() {
        if stored["taskId"] != task
            || stored["sessionId"] != p["sessionId"]
            || stored["replyTo"] != p["replyTo"]
            || stored["quoteOf"] != p["quoteOf"]
            || stored["anchor"] != p["anchor"]
            || stored["recipientId"] != p["recipientId"]
            || stored["kind"] != kind
            || stored["body"] != body
        {
            return Err("Conflicting group message ID.".into());
        }
        return Ok(());
    }
    if let Some(to) = to {
        if !member(db, task, to)? {
            return Err("Recipient has left the group.".into());
        }
    }
    if let Some(parent) = optional(p, "quoteOf", 64)? {
        let original = by_id(db, MESSAGES, parent)?;
        if let Some(target) = original["recipientId"].as_str() {
            let same_device = author.is_none() && db.prepare(
                "SELECT 1 FROM team_host_proxies caller JOIN team_host_proxies peer
                 ON caller.device_id=peer.device_id WHERE caller.id=?1 AND peer.id IN (?2,?3)"
            )?.exists(params![session,target,original["sessionId"].as_str()])?;
            if target != session && original["sessionId"] != session && !same_device {
                return Err("This message belongs to another recipient.".into());
            }
        }
    }
    if let Some(parent) = reply {
        let original = by_id(db, MESSAGES, parent)?;
        if original["taskId"] != task
            || kind != "reply"
            || original["recipientId"]
                .as_str()
                .is_some_and(|target| target != session)
        {
            return Err("Question belongs to another group or recipient.".into());
        }
    }
    let label: String = db.query_row(
        "SELECT device FROM team_host_proxies WHERE id=?1",
        [session],
        |r| r.get(0),
    )?;
    let msg = save_message_with_id(
        db,
        &json!({"taskId":task,"sessionId":author,"author":format!("You · {label}"),
        "recipientId":to,"replyTo":reply,"quoteOf":p["quoteOf"],"anchor":p["anchor"],"kind":kind,"body":body}),
        id,
    )?;
    collaboration::route(db, &msg, None)?;
    Ok(())
}

pub(super) fn relay_snapshot(db: &Connection) -> Result<Value> {
    if migration::retired(db)? {
        return Ok(json!({"url":"","hasSecret":false,"migrated":true}));
    }
    let row = db
        .query_row(
            "SELECT url, secret<>'' FROM team_relay_config WHERE single=1",
            [],
            |r| {
                Ok(json!({
                    "url": r.get::<_, String>(0)?,
                    "hasSecret": r.get::<_, bool>(1)?,
                }))
            },
        )
        .optional()?;
    Ok(row.unwrap_or_else(|| json!({"url": "", "hasSecret": false})))
}

pub(super) fn spaces_snapshot(db: &Connection) -> Result<Value> {
    let spaces = query(
        db,
        "SELECT space_id AS spaceId, slug, name, workspace_id AS workspaceId,
         local_ws_path AS localWsPath, cred_mode AS credMode, onboarded_at AS onboardedAt
         FROM local_spaces",
        "ORDER BY onboarded_at ASC",
        [],
    )?;
    let channels = query(
        db,
        "SELECT space_id AS spaceId, channel_id AS channelId, local_task_id AS localTaskId,
         room_id AS roomId, kind FROM local_space_channels",
        "",
        [],
    )?;
    let secrets = query(
        db,
        "SELECT space_id AS spaceId, key_name AS keyName FROM local_space_secrets",
        "ORDER BY space_id, key_name",
        [],
    )?;
    Ok(json!({
        "spaces": spaces,
        "channels": channels,
        "secretKeys": secrets,
    }))
}

pub(super) fn add_presence(db: &Connection, sessions: &mut Value) -> Result<()> {
    let rows = query(
        db,
        "SELECT id,device,platform,last_seen AS lastSeen FROM team_host_proxies
        UNION ALL SELECT id,device,platform,last_seen AS lastSeen FROM team_proxies",
        "",
        [],
    )?;
    let mut peers: std::collections::HashMap<_, _> = rows
        .into_iter()
        .map(|r| (field(&r, "id").to_owned(), r))
        .collect();
    for session in sessions.as_array_mut().into_iter().flatten() {
        if let Some(peer) = peers.remove(field(session, "id")) {
            session["roomPeer"] = peer;
        }
    }
    Ok(())
}
