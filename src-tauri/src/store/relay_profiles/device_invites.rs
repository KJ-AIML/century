//! Device invites are not room invitations. The one-time token can only
//! preview/redeem. The resulting Space credential never crosses desktop IPC.
use super::*;
use crate::team::{base64url_decode, encode_invite_code, Team};

const INVALID: &str = "Invalid device invite code.";

fn uuid(value: &Value) -> Result<&str> {
    let id = value.as_str().ok_or(INVALID)?;
    if Uuid::parse_str(id)?.to_string() != id {
        return Err(INVALID.into());
    }
    Ok(id)
}

fn credential<'a>(value: &'a Value, prefix: &str) -> Result<&'a str> {
    let key = value.as_str().ok_or(INVALID)?;
    let part = key.strip_prefix(prefix).ok_or(INVALID)?;
    if part.len() != 64
        || !part
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    {
        return Err(INVALID.into());
    }
    Ok(key)
}

fn decode(raw: &str) -> Result<Value> {
    let compact: String = raw
        .trim()
        .strip_prefix("century1:")
        .ok_or(INVALID)?
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect();
    let v: Value = serde_json::from_slice(&base64url_decode(&compact)?)?;
    let home = v["origin"].as_str().ok_or(INVALID)?;
    if v["kind"] != "space-device"
        || !home.starts_with("https://")
        || origin(home)? != home
        || v.as_object().map(|o| o.len()) != Some(4)
    {
        return Err(INVALID.into());
    }
    uuid(&v["spaceId"])?;
    credential(&v["token"], "ci1_")?;
    Ok(v)
}

fn public_error(message: String) -> &'static str {
    for error in [
        INVALID,
        "Device invite already used.",
        "Device invite revoked.",
        "Device invite expired.",
        "Device access revoked.",
        "Too many active device invites.",
        "Remove only this device.",
    ] {
        if message.contains(error) {
            return error;
        }
    }
    "Device invite relay unavailable."
}

impl Store {
    pub(crate) fn device_invite(
        &self,
        team: &Team,
        op: &str,
        p: &Value,
    ) -> std::result::Result<Value, String> {
        self.invitation(team, op, p).map_err(|e| e.to_string())
    }

    fn invitation(&self, team: &Team, op: &str, p: &Value) -> Result<Value> {
        if matches!(
            op,
            "desktop.spaceInviteDevice"
                | "desktop.spaceRevokeDeviceInvite"
                | "relay.devices"
                | "relay.removeDevice"
        ) {
            let local = uuid(&p["spaceId"])?;
            let ctx = team.space_context(local, crate::relay_route::requested_relay(p)?)?;
            if ctx.is_legacy()
                || ctx.local_space_id.as_deref() != Some(local)
                || !ctx.origin.starts_with("https://")
            {
                return Err("Set up this Space on a connected HTTPS relay first.".into());
            }
            if op == "relay.devices" {
                let res = team
                    .relay_call(&ctx, "GET", &format!("/v1/spaces/{local}/devices"), None)
                    .map_err(public_error)?;
                let mut devices = Vec::new();
                for d in res["devices"].as_array().ok_or(INVALID)? {
                    devices.push(json!({"id":uuid(&d["id"])?,"label":required(d,"label",80)?,
                        "joinedAt":d["joinedAt"].as_i64().ok_or(INVALID)?,
                        "lastSeen":d["lastSeen"].as_i64().ok_or(INVALID)?}));
                }
                let caller = if res["deviceId"].is_null() {
                    None
                } else {
                    Some(uuid(&res["deviceId"])?)
                };
                let this = self.team("space-device-info", &json!({"spaceId":local}))?;
                return Ok(json!({"devices":devices,"canManage":res["canManage"] == true,
                    "deviceId":caller,"thisDeviceId":this["deviceId"]}));
            }
            if op == "relay.removeDevice" {
                let id = uuid(&p["deviceId"])?;
                team.relay_call(
                    &ctx,
                    "DELETE",
                    &format!("/v1/spaces/{local}/devices/{id}"),
                    None,
                )
                .map_err(public_error)?;
                return Ok(json!({"removed":true}));
            }
            let path = format!("/v1/spaces/{local}/device-invites");
            if op == "desktop.spaceRevokeDeviceInvite" {
                let id = uuid(&p["id"])?;
                let res = team
                    .relay_call(&ctx, "DELETE", &format!("{path}/{id}"), None)
                    .map_err(public_error)?;
                if res["revoked"] != true {
                    return Err(INVALID.into());
                }
                return Ok(json!({"revoked":true}));
            }
            let device = self.team("space-device-info", &json!({}))?;
            let body = json!({"inviter":device["deviceName"],"label":ctx.label});
            let res = team
                .relay_call(&ctx, "POST", &path, Some(&body))
                .map_err(public_error)?;
            let token = credential(&res["token"], "ci1_")?;
            let code = encode_invite_code(&json!({"kind":"space-device","origin":ctx.origin,
                "spaceId":uuid(&json!(ctx.remote_space_id))?,"token":token}))?;
            return Ok(
                json!({"id":uuid(&res["id"])?,"code":code,"expiresAt":res["expiresAt"].as_i64().ok_or(INVALID)?,
                "origin":ctx.origin,"label":ctx.label}),
            );
        }
        let raw = required(p, "code", 4096).map_err(|_| INVALID)?;
        let invite = decode(raw).map_err(|_| INVALID)?;
        let space = uuid(&invite["spaceId"])?;
        let home = required(&invite, "origin", 2048)?;
        let call = |action: &str, body: Value| {
            team.bridge_public(
                "relay-api",
                &json!({
                    "url":home,"secret":invite["token"],"method":"POST","body":body,
                    "path":format!("/v1/spaces/{space}/device-invites/{action}")
                }),
            )
            .map_err(public_error)
        };
        if op == "desktop.spacePreviewDeviceInvite" {
            let res = call("preview", json!({}))?;
            if res["spaceId"] != space {
                return Err(INVALID.into());
            }
            let names = |key: &str, chat_only: bool| {
                res[key]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|v| !chat_only || v["kind"] == "chat")
                    .filter_map(|v| v["name"].as_str())
                    .map(str::to_owned)
                    .collect::<Vec<_>>()
            };
            return Ok(
                json!({"spaceId":space,"origin":home,"label":required(&res,"label",80)?,
                "name":required(&res,"name",160)?,"inviter":required(&res,"inviter",160)?,"inviterVerified":false,
                "expiresAt":res["expiresAt"].as_i64().ok_or(INVALID)?,
                "channels":names("channels",false),"chatChannels":names("channels",true),
                "members":names("members",false),
                "agentCount":res["agentCount"].as_u64().unwrap_or_default()}),
            );
        }
        if op != "desktop.spaceRedeemDeviceInvite" || p["origin"] != home || p["spaceId"] != space {
            return Err(INVALID.into());
        }
        // Verify that the vault can round-trip before consuming a one-use code.
        // Do not hold the board mutex across network I/O.
        let id = new_id();
        let marker = new_id();
        Device.write(&id, &marker)?;
        let save = || -> Result<Value> {
            if Device.read(&id)? != marker {
                return Err(LOCKED.into());
            }
            let device = self.team("space-device-info", &json!({}))?;
            let res = call("redeem", json!({"device":device["deviceName"]}))?;
            if res["spaceId"] != space {
                return Err(INVALID.into());
            }
            let label = required(&res, "label", 80)?;
            let key = credential(&res["key"], "cd1_")?;
            Device.write(&id, key)?;
            if Device.read(&id)? != key {
                return Err(LOCKED.into());
            }
            let mut db = self
                .db
                .lock()
                .map_err(|_| "Profile database unavailable.")?;
            let tx = db.transaction()?;
            tx.execute("INSERT INTO relay_profiles(id,label,canonical_origin,secret_ref,state,generation,created_at)
                VALUES(?1,?2,?3,?1,'connected',1,?4)",params![id,label,home,now()])?;
            tx.execute(
                "INSERT INTO relay_device_grants(relay_id,device_id) VALUES(?1,?2)",
                params![id, uuid(&res["deviceId"])?],
            )?;
            tx.execute(
                "INSERT INTO relay_known_ids(id,relay_id) VALUES(?1,?2)",
                params![space, id],
            )?;
            tx.commit()?;
            Ok(json!({"spaceId":space,"relayId":id}))
        };
        let result = save();
        if result.is_err() && Device.delete(&id).is_err() {
            eprintln!("Could not remove the incomplete device invite credential from the vault.");
        }
        result
    }
}
