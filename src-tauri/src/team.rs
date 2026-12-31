use crate::store::Store;
use serde_json::{json, Value};
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex, OnceLock,
};
use uuid::Uuid;

const INVITE_CODE_PREFIX: &str = "century1:";

pub(crate) struct Team {
    store: Store,
    db: PathBuf,
    stopping: AtomicBool,
    enrollment: Mutex<()>,
    node: OnceLock<PathBuf>,
    sync: crate::space_sync::Engine,
    remote: crate::remote::Links,
}

impl Team {
    pub(crate) fn start(store: Store, db: PathBuf) -> Arc<Self> {
        let team = Arc::new(Self {
            store,
            db,
            stopping: AtomicBool::new(false),
            enrollment: Mutex::default(),
            node: OnceLock::new(),
            sync: crate::space_sync::Engine::default(),
            remote: crate::remote::Links::default(),
        });
        // W3 perf: one loop for Space presence, "what changed" and room syncs (space_sync.rs).
        // It runs from the app itself (not from whichever view is open), so a device on Local,
        // or with its window hidden, still heartbeats its Spaces (QA play O2).
        let background = team.clone();
        std::thread::spawn(move || crate::space_sync::run(background));
        team
    }

    pub(crate) fn sync_engine(&self) -> &crate::space_sync::Engine {
        &self.sync
    }

    pub(crate) fn remote(&self) -> &crate::remote::Links {
        &self.remote
    }

    pub(crate) fn is_stopping(&self) -> bool {
        self.stopping.load(Ordering::Acquire)
    }

    /// A Team for one call from the `century-board` CLI: relay access, no background room sync.
    pub(crate) fn detached(store: Store, db: PathBuf) -> Self {
        Self {
            store,
            db,
            stopping: AtomicBool::new(true),
            enrollment: Mutex::default(),
            node: OnceLock::new(),
            sync: crate::space_sync::Engine::default(),
            remote: crate::remote::Links::default(),
        }
    }

    pub(crate) fn stop(&self) {
        self.stopping.store(true, Ordering::Release);
        self.sync.kick();
    }

    pub(crate) fn store(&self) -> &Store {
        &self.store
    }

    pub(crate) fn db_path(&self) -> &Path {
        &self.db
    }

    pub(crate) fn invite(&self, p: &Value) -> Result<Value, String> {
        let Some(path) = rfd::FileDialog::new()
            .set_title("Save one session invitation")
            .set_file_name("century-team.json")
            .add_filter("Century team invitation", &["json"])
            .save_file()
        else {
            return Ok(json!(false));
        };
        let invite = self.store.team("team-invite", p)?;
        write_private_json(&path, &invite)?;
        Ok(json!(true))
    }

    pub(crate) fn join(&self, p: &Value) -> Result<Value, String> {
        let _ = self.store.team("team-identity", p)?;
        let Some(path) = rfd::FileDialog::new()
            .set_title("Join the team with this local session")
            .add_filter("Century team invitation", &["json"])
            .pick_file()
        else {
            return Ok(json!(false));
        };
        let invite = read_invite(&path)?;
        self.join_bound(p, &path, invite)?;
        Ok(json!(true))
    }

    pub(crate) fn join_code(&self, p: &Value) -> Result<Value, String> {
        let _ = self.store.team("team-identity", p)?;
        let raw = p["code"]
            .as_str()
            .ok_or("Paste an invite code first.")?;
        let invite = decode_invite_code(raw)?;
        let path = self.persist_managed_invite(&invite)?;
        if let Err(err) = self.join_bound(p, &path, invite) {
            self.discard_invite(&path);
            return Err(err);
        }
        Ok(json!(true))
    }

    /// S6b: a join with an explicit `relayId` binds the card to that profile, and only when
    /// the invitation points at that profile's origin (no secret is ever sent to an endpoint
    /// taken from an invitation). Without one, the join works as before (legacy).
    fn join_bound(&self, p: &Value, path: &Path, invite: Value) -> Result<(), String> {
        let Some(relay) = crate::relay_route::requested_relay(p)? else {
            return self.enroll_and_bind(p, path, invite);
        };
        let task_id = p["taskId"].as_str().filter(|s| !s.is_empty()).ok_or("Missing taskId.")?;
        let ctx = self.profile_context(Some(relay))?;
        if invite["url"].as_str().and_then(crate::relay_route::origin_of).as_deref()
            != Some(ctx.origin.as_str())
        {
            return Err("This invitation is for another relay than the one chosen. Nothing was sent.".into());
        }
        self.ensure_online(&ctx)?;
        let added = self.store.relay_route(
            "route-bind-room",
            &json!({"taskId": task_id, "relayId": relay}),
        )?;
        let joined = self.enroll_and_bind(p, path, invite);
        if joined.is_err() && added["added"] == true {
            let _ = self.store.relay_route(
                "route-unbind-room",
                &json!({"taskId": task_id, "relayId": relay}),
            );
        }
        joined
    }

    pub(crate) fn relay_config(&self, p: &Value) -> Result<Value, String> {
        if self.store.relay_migration("relay.migrationStatus", &json!({}))?["state"].is_string() {
            return Err("This board uses relay profiles. Open Settings to manage them.".into());
        }
        let raw_url = p["url"].as_str().unwrap_or("").trim().trim_end_matches('/');
        let verify = p["verify"].as_bool().unwrap_or(true);
        let mut health = Value::Null;
        if !raw_url.is_empty() && verify {
            // Check the secret too: the one typed now, or the saved one when the field is left
            // empty (the store keeps the saved secret in that case).
            let typed = p["secret"].as_str().unwrap_or("").trim();
            let secret = if !typed.is_empty() || p["clearSecret"] == true {
                typed.to_owned()
            } else {
                self.store.team("relay-config-get", &json!({}))?["secret"]
                    .as_str()
                    .unwrap_or("")
                    .trim()
                    .to_owned()
            };
            health = self.bridge("relay-check", &json!({"url": raw_url, "secret": secret}))?;
        }
        let saved = self.store.team("relay-config-set", p)?;
        // A new or changed relay is probed (sync route or not) on the next loop turn.
        self.sync.relay_changed();
        Ok(json!({
            "url": saved["url"],
            "hasSecret": saved["hasSecret"],
            "health": health,
        }))
    }

    pub(crate) fn relay_invite(&self, p: &Value) -> Result<Value, String> {
        let task_id = p["taskId"]
            .as_str()
            .filter(|s| !s.is_empty())
            .ok_or("Missing taskId.")?;
        let room_state = self.store.team("relay-room-get", &json!({"taskId": task_id}))?;
        let title = room_state["title"]
            .as_str()
            .unwrap_or("Team Group Chat")
            .to_owned();
        let members = self
            .store
            .team("team-local-members", &json!({"taskId": task_id}))?;
        let linked: Vec<String> = members["linked"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect();
        let mut to_enroll: Vec<String> = members["unlinked"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str().map(str::to_owned))
            .collect();
        if let Some(extra) = p["sessionId"].as_str().filter(|s| !s.is_empty()) {
            if !linked.iter().any(|id| id == extra) && !to_enroll.iter().any(|id| id == extra) {
                // Validate that the requested session belongs to this project & is local.
                self.store
                    .team("team-identity", &json!({"taskId": task_id, "sessionId": extra}))?;
                to_enroll.push(extra.to_owned());
            }
        }
        if linked.is_empty() && to_enroll.is_empty() {
            return Err(
                "Add at least one local session to this group chat before sharing via Cloud Relay."
                    .into(),
            );
        }
        // S6b: the group's stored relay decides; an explicit relayId only chooses one for a
        // group not hosted yet.
        let bound = self.task_context(task_id)?;
        let ctx = match crate::relay_route::requested_relay(p)? {
            None => bound,
            Some(relay) if bound.relay_id.as_deref() == Some(relay) => bound,
            Some(_) if !bound.is_legacy() => {
                return Err("This group belongs to another relay.".into())
            }
            Some(_) if room_state["room"].is_object() || !linked.is_empty() => {
                return Err("This group already uses the existing relay setup.".into())
            }
            Some(relay) => self.profile_context(Some(relay))?,
        };
        let same_origin = |url: &str| {
            ctx.is_legacy()
                || crate::relay_route::origin_of(url).as_deref() == Some(ctx.origin.as_str())
        };

        let (room_id, room_url, ca, mut tokens): (String, String, String, Vec<String>) =
            if let Some(existing) = room_state["room"].as_object() {
                let url = existing
                    .get("url")
                    .and_then(Value::as_str)
                    .ok_or("Missing Cloud Relay room URL.")?;
                let admin_token = existing
                    .get("adminToken")
                    .and_then(Value::as_str)
                    .ok_or("Missing Cloud Relay admin token.")?;
                if !same_origin(url) {
                    return Err("This group's room is on another relay than its binding. Nothing was sent.".into());
                }
                self.ensure_online(&ctx)?;
                let count = (to_enroll.len() + 1).min(8);
                let resp = self.bridge(
                    "relay-invite",
                    &json!({"url": url, "adminToken": admin_token, "count": count}),
                )?;
                let minted = extract_tokens(&resp)?;
                if !same_origin(resp["url"].as_str().unwrap_or(url)) {
                    return Err("The relay answered with a room on another server.".into());
                }
                (
                    resp["roomId"]
                        .as_str()
                        .unwrap_or(
                            existing
                                .get("roomId")
                                .and_then(Value::as_str)
                                .unwrap_or_default(),
                        )
                        .to_owned(),
                    resp["url"].as_str().unwrap_or(url).to_owned(),
                    resp["ca"].as_str().unwrap_or("system").to_owned(),
                    minted,
                )
            } else {
                if !linked.is_empty() {
                    return Err(
                        "Only the device that created this Cloud Relay room can mint new invite codes."
                            .into(),
                    );
                }
                let (relay_url, relay_secret) = self.credentials(&ctx)?;
                let invite_count = (to_enroll.len() + 1).min(16);
                let resp = self.bridge(
                    "relay-create",
                    &json!({
                        "url": relay_url,
                        "secret": relay_secret,
                        "title": title,
                        "inviteCount": invite_count,
                    }),
                )?;
                let room_id = resp["roomId"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .ok_or("Cloud Relay did not return a room ID.")?
                    .to_owned();
                let room_url = resp["url"]
                    .as_str()
                    .filter(|s| !s.is_empty())
                    .ok_or("Cloud Relay did not return a room URL.")?
                    .to_owned();
                let admin_token = resp["adminToken"]
                    .as_str()
                    .filter(|s| s.len() == 64)
                    .ok_or("Cloud Relay did not return an admin token.")?
                    .to_owned();
                let ca = resp["ca"].as_str().unwrap_or("system").to_owned();
                let minted = extract_tokens(&resp)?;
                if !same_origin(&room_url) {
                    return Err("The relay answered with a room on another server.".into());
                }
                if let Some(relay) = &ctx.relay_id {
                    self.store.relay_route(
                        "route-bind-room",
                        &json!({"taskId": task_id, "relayId": relay}),
                    )?;
                }
                self.store.team(
                    "relay-room-save",
                    &json!({
                        "taskId": task_id,
                        "roomId": room_id,
                        "url": room_url,
                        "adminToken": admin_token,
                    }),
                )?;
                (room_id, room_url, ca, minted)
            };

        let guest_token = tokens
            .pop()
            .ok_or("Cloud Relay did not return an invitation token.")?;
        let mut enrolled_count = 0usize;
        for (session_id, local_token) in to_enroll.into_iter().zip(tokens.into_iter()) {
            let local_invite = json!({
                "url": room_url,
                "ca": ca,
                "token": local_token,
                "taskId": room_id,
                "title": title,
            });
            let path = self.persist_managed_invite(&local_invite)?;
            let bind_req = json!({"taskId": task_id, "sessionId": session_id});
            if let Err(err) = self.enroll_and_bind(&bind_req, &path, local_invite) {
                self.discard_invite(&path);
                return Err(err);
            }
            enrolled_count += 1;
        }

        let guest_invite = json!({
            "url": room_url,
            "ca": ca,
            "token": guest_token,
            "taskId": room_id,
            "title": title,
        });
        let code = encode_invite_code(&guest_invite)?;
        Ok(json!({
            "code": code,
            "roomId": room_id,
            "url": room_url,
            "enrolledCount": enrolled_count,
        }))
    }

    pub(crate) fn relay_revoke_if_hosted(
        &self,
        task_id: &str,
        session_id: &str,
    ) -> Result<(), String> {
        let is_proxy = self
            .store
            .team("team-is-proxy", &json!({"sessionId": session_id}))?
            .as_bool()
            .unwrap_or(false);
        if !is_proxy {
            return Ok(());
        }
        let Ok(room_state) = self.store.team("relay-room-get", &json!({"taskId": task_id})) else {
            return Ok(());
        };
        let Some(existing) = room_state["room"].as_object() else {
            return Ok(());
        };
        let (Some(url), Some(admin_token)) = (
            existing.get("url").and_then(Value::as_str),
            existing.get("adminToken").and_then(Value::as_str),
        ) else {
            return Ok(());
        };
        // S6b: a revocation goes to the room's own relay only, and waits while it is paused.
        self.check_room(task_id, &json!({"url": url}))?;
        self.bridge(
            "relay-revoke",
            &json!({"url": url, "adminToken": admin_token, "sessionId": session_id}),
        )?;
        Ok(())
    }

    pub(crate) fn enroll_and_bind(
        &self,
        p: &Value,
        path: &Path,
        invite: Value,
    ) -> Result<(), String> {
        let mut identity = self.store.team("team-identity", p)?;
        identity["invite"] = invite;
        let enrollment = self
            .enrollment
            .lock()
            .map_err(|_| "Team pairing unavailable.")?;
        self.store.team(
            "team-check-invite",
            &json!({"taskId":p["taskId"],
            "hostTask":identity["invite"]["taskId"],"invite":identity["invite"]}),
        )?;
        self.check_room(
            p["taskId"].as_str().ok_or("Missing taskId.")?,
            &identity["invite"],
        )?;
        let enrolled = self.bridge("enroll", &identity)?;
        let mut link = p.clone();
        link["hostTask"] = enrolled["taskId"].clone();
        link["liveAfter"] = enrolled["liveAfter"].clone();
        link["path"] = json!(path);
        link["expectedInvite"] = identity["invite"].take();
        self.store.team("team-bind", &link)?;
        drop(enrollment);
        link["after"] = json!(0);
        self.sync(&link)?;
        Ok(())
    }

    /// Removes a managed invitation file after a failed join, unless a room link already
    /// uses it: the link was saved before the first sync failed, and the background sync
    /// retries it with this file. (Removing it left a link that could never sync again.)
    pub(crate) fn discard_invite(&self, path: &Path) {
        if !invite_in_use(&self.store.team("team-bindings", &json!({})).unwrap_or(Value::Null), path) {
            let _ = std::fs::remove_file(path);
        }
    }

    pub(crate) fn persist_managed_invite(&self, invite: &Value) -> Result<PathBuf, String> {
        let dir = self
            .db
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."))
            .join("team-invites");
        std::fs::create_dir_all(&dir)
            .map_err(|e| format!("Could not prepare private invite directory: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
        }
        let path = dir.join(format!("{}.json", Uuid::new_v4()));
        write_private_json(&path, invite)?;
        Ok(path)
    }

    fn sync(&self, link: &Value) -> Result<(), String> {
        self.sync_page(link).map(|_| ())
    }

    /// One room page for one binding: sends its outbox and imports what came back. The page
    /// says `more` when the room has newer messages than one page holds.
    pub(crate) fn sync_page(&self, link: &Value) -> Result<Value, String> {
        let path = link["path"]
            .as_str()
            .ok_or("Missing invitation location.")?;
        let mut binding = self.store.team("team-identity", link)?;
        for key in ["taskId", "hostTask", "after", "path"] {
            binding[key] = link[key].clone();
        }
        binding["filesAfter"] = self
            .store
            .team("attachment-deleted-cursor", &json!({"roomId": link["hostTask"]}))?;
        binding["invite"] = read_invite(Path::new(path))?;
        self.store.team("team-check-invite", &binding)?;
        self.check_room(
            link["taskId"].as_str().ok_or("Missing taskId.")?,
            &binding["invite"],
        )?;
        crate::attachments::send_waiting(self, link, &binding["invite"])?;
        self.bridge("sync", &binding)
    }

    /// Chat attachments: `file-upload` / `file-get` against a room (attachments.rs).
    pub(crate) fn file_bridge(&self, op: &str, task: &str, binding: &Value) -> Result<Value, String> {
        if !matches!(op, "file-upload" | "file-get") {
            return Err("Unknown file operation.".into());
        }
        self.check_room(task, &binding["invite"])?;
        self.bridge(op, binding)
    }

    /// A bridge call that needs no board executable (the public relay `/health`).
    pub(crate) fn bridge_public(&self, op: &str, binding: &Value) -> Result<Value, String> {
        self.bridge(op, binding)
    }

    fn bridge(&self, op: &str, binding: &Value) -> Result<Value, String> {
        #[cfg(test)]
        if let Some(mock) = crate::relay_route::mock::find(&self.db) {
            return mock.bridge(op, binding);
        }
        const SCRIPT:&str=concat!(include_str!("../../tools/team-bridge.cjs"),
            "\nrunStdin().catch(e=>{console.error(e.message);process.exitCode=e.status===403?3:e.status===410?4:1});");
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        let board = exe.with_file_name(if cfg!(windows) {
            "century-board.exe"
        } else {
            "century-board"
        });
        if matches!(op, "sync" | "enroll") && !board.is_file() {
            return Err(format!(
                "Place the matching Century board executable at {}.",
                board.display()
            ));
        }
        if self.node.get().is_none() {
            let _ = self.node.set(find_node()?);
        }
        let mut command = Command::new(self.node.get().ok_or("Node.js unavailable.")?);
        crate::agent_env::clean(&mut command);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x0800_0000);
        }
        #[cfg(target_os = "macos")]
        command.env("PATH", crate::native_console::augmented_path()?);
        let mut child = command
            .args(["--input-type=commonjs", "-e", SCRIPT])
            .env("CENTURY_BOARD_DB", &self.db)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| {
                format!(
                    "Could not start the Century team bridge. Check the Node.js installation: {e}"
                )
            })?;
        let input = json!({"op":op,"boardPath":board,"binding":binding});
        let written = child
            .stdin
            .take()
            .ok_or("Bridge unavailable.")?
            .write_all(input.to_string().as_bytes());
        let output = child.wait_with_output().map_err(|e| e.to_string())?;
        written.map_err(|e| e.to_string())?;
        if op == "sync" && output.status.code() == Some(3) {
            return self.store.team("team-revoked", binding);
        }
        if op == "sync" && output.status.code() == Some(4) {
            // W3: the channel was deleted in its Space and the relay closed the room.
            return self
                .store
                .team("space-channel-closed", &json!({"taskId": binding["taskId"]}));
        }
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
        }
        serde_json::from_slice(&output.stdout).map_err(|e| e.to_string())
    }
}

/// Whether one of the `team-bindings` rows reads its invitation from `path`.
pub(crate) fn invite_in_use(bindings: &Value, path: &Path) -> bool {
    bindings
        .as_array()
        .into_iter()
        .flatten()
        .any(|row| row["path"].as_str().is_some_and(|p| Path::new(p) == path))
}

fn write_private_json(path: &Path, value: &Value) -> Result<(), String> {
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(path)
        .map_err(|e| format!("Choose a new private invitation file: {e}"))?;
    file.write_all(value.to_string().as_bytes())
        .map_err(|e| e.to_string())
}

fn extract_tokens(resp: &Value) -> Result<Vec<String>, String> {
    let list: Vec<String> = resp["tokens"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str().map(str::to_owned))
        .filter(|s| s.len() == 64 && s.chars().all(|c| c.is_ascii_hexdigit()))
        .collect();
    if list.is_empty() {
        return Err("Cloud Relay did not return valid invitation tokens.".into());
    }
    Ok(list)
}

pub(crate) fn encode_invite_code(invite: &Value) -> Result<String, String> {
    let bytes = serde_json::to_vec(invite).map_err(|e| e.to_string())?;
    Ok(format!("{INVITE_CODE_PREFIX}{}", base64url_encode(&bytes)))
}

pub(crate) fn decode_invite_code(raw: &str) -> Result<Value, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Paste an invite code first.".into());
    }
    if trimmed.len() > 65536 {
        return Err("Invitation too large.".into());
    }
    let value: Value = if trimmed.starts_with('{') {
        serde_json::from_str(trimmed).map_err(|_| "Invalid invitation JSON.".to_owned())?
    } else if let Some(encoded) = trimmed.strip_prefix(INVITE_CODE_PREFIX) {
        let compact: String = encoded.chars().filter(|c| !c.is_whitespace()).collect();
        let bytes = base64url_decode(&compact)?;
        serde_json::from_slice(&bytes).map_err(|_| "Invalid Century invite code.".to_owned())?
    } else {
        return Err("Invite code must start with century1: or be valid invitation JSON.".into());
    };
    if !value.is_object()
        || !value["url"].is_string()
        || !value["ca"].is_string()
        || !value["token"].is_string()
        || !value["taskId"].is_string()
    {
        return Err("Invite code is missing required fields.".into());
    }
    Ok(value)
}

fn base64url_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity((input.len() * 4).div_ceil(3));
    for chunk in input.chunks(3) {
        let b0 = chunk[0];
        let b1 = *chunk.get(1).unwrap_or(&0);
        let b2 = *chunk.get(2).unwrap_or(&0);
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        }
    }
    out
}

pub(crate) fn base64url_decode(input: &str) -> Result<Vec<u8>, String> {
    let trimmed = input.trim_end_matches('=');
    if trimmed.is_empty() || trimmed.len() % 4 == 1 {
        return Err("Invalid Century invite code.".into());
    }
    let mut out = Vec::with_capacity((trimmed.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for byte in trimmed.bytes() {
        let val: u8 = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'-' | b'+' => 62,
            b'_' | b'/' => 63,
            _ => return Err("Invalid Century invite code.".into()),
        };
        buf = (buf << 6) | u32::from(val);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

fn find_node() -> Result<PathBuf, String> {
    let path = std::env::var_os("PATH").unwrap_or_default();
    #[allow(unused_mut)]
    let mut dirs: Vec<_> = std::env::split_paths(&path)
        .filter(|p| p.is_absolute())
        .collect();
    #[cfg(target_os = "macos")]
    dirs.extend(crate::native_console::unix_extra_bin_dirs());
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    for node in dirs
        .into_iter()
        .map(|p| p.join(name))
        .filter(|p| p.is_file())
    {
        let mut probe = Command::new(&node);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            probe.creation_flags(0x0800_0000);
        }
        if let Ok(out) = probe.arg("--version").output() {
            let version = String::from_utf8_lossy(&out.stdout);
            if out.status.success()
                && version
                    .trim()
                    .trim_start_matches('v')
                    .split('.')
                    .next()
                    .and_then(|s| s.parse::<u32>().ok())
                    .is_some_and(|v| v >= 22)
            {
                return Ok(node);
            }
        }
    }
    Err("Install Node.js 22 or later to connect this session to another Century.".into())
}

pub(crate) fn read_invite(path: &Path) -> Result<Value, String> {
    let file =
        File::open(path).map_err(|e| format!("Could not read the selected invitation: {e}"))?;
    if file.metadata().map_err(|e| e.to_string())?.len() > 65536 {
        return Err("Invitation too large.".into());
    }
    let mut bytes = Vec::new();
    file.take(65537)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map_err(|_| "Invalid invitation JSON.".to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invite_code_round_trips_cleanly() {
        let invite = json!({
            "url": "https://century-relay.example.workers.dev/r/11111111-1111-4111-8111-111111111111",
            "ca": "system",
            "token": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            "taskId": "11111111-1111-4111-8111-111111111111",
            "title": "Team Group Chat · ไทย",
        });
        let code = encode_invite_code(&invite).unwrap();
        assert!(code.starts_with(INVITE_CODE_PREFIX));
        assert!(!code.contains('='));
        let decoded = decode_invite_code(&format!("  {code}\n")).unwrap();
        assert_eq!(decoded, invite);
    }

    #[test]
    fn a_failed_join_keeps_the_invitation_a_saved_link_still_uses() {
        let bindings = json!([{"taskId": "t", "sessionId": "s", "path": "/data/team-invites/a.json"}]);
        assert!(invite_in_use(&bindings, Path::new("/data/team-invites/a.json")));
        assert!(!invite_in_use(&bindings, Path::new("/data/team-invites/b.json")));
        assert!(!invite_in_use(&Value::Null, Path::new("/data/team-invites/a.json")));
    }

    #[test]
    fn invite_code_rejects_malformed_inputs() {
        assert!(decode_invite_code("").is_err());
        assert!(decode_invite_code("not-a-code").is_err());
        assert!(decode_invite_code("century1:!!!").is_err());
        assert!(decode_invite_code(r#"{"url":"https://x"}"#).is_err());
    }
}
