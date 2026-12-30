//! S6b relay routing. Every relay call goes through a [`RelayContext`] resolved from trusted
//! local storage (store/relay_routes.rs): the Space, room or card decides the relay, never a
//! URL from a request payload or the profile currently selected in the UI. A Space bound to a
//! profile only ever talks to that profile's origin with that profile's secret; a Space with
//! no binding keeps the legacy single relay config exactly as before. No fallback between them.
use crate::team::Team;
use serde_json::{json, Value};

/// Where one piece of work is allowed to go.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct RelayContext {
    /// `None`: the legacy single relay config.
    pub relay_id: Option<String>,
    pub generation: i64,
    /// The profile's canonical origin (empty for legacy: read when sending).
    pub origin: String,
    pub label: String,
    /// The ID callers put in `/v1/spaces/{id}` (this device's ID, or the relay's for a Space
    /// not joined here), and the relay's ID it becomes on the wire.
    pub path_id: Option<String>,
    pub remote_space_id: Option<String>,
    pub local_space_id: Option<String>,
    /// The `relay_profile_work` row that must be online before sending (kind, local id).
    pub work: Option<(String, String)>,
}

/// The key of a sync partition: the profile ID, or "" for the legacy relay.
pub(crate) const LEGACY: &str = "";

impl RelayContext {
    fn from_store(v: &Value) -> Result<Self, String> {
        let text = |k: &str| v[k].as_str().filter(|s| !s.is_empty()).map(str::to_owned);
        let work = match (v["ref"]["kind"].as_str(), v["ref"]["localId"].as_str()) {
            (Some(kind), Some(local)) => Some((kind.to_owned(), local.to_owned())),
            _ => None,
        };
        let ctx = Self {
            relay_id: text("relayId"),
            generation: v["generation"].as_i64().unwrap_or(0),
            origin: text("origin").unwrap_or_default(),
            label: text("label").unwrap_or_default(),
            path_id: text("pathId"),
            remote_space_id: text("remoteSpaceId"),
            local_space_id: text("localSpaceId"),
            work,
        };
        if ctx.relay_id.is_some() && ctx.origin.is_empty() {
            return Err("Relay profile unavailable.".into());
        }
        Ok(ctx)
    }

    pub(crate) fn is_legacy(&self) -> bool {
        self.relay_id.is_none()
    }

    pub(crate) fn key(&self) -> &str {
        self.relay_id.as_deref().unwrap_or(LEGACY)
    }

    /// The path as the relay knows it. A Space context only reaches its own Space
    /// (`/v1/spaces/{id}...`, this device's ID turned into the relay's); a relay-wide context
    /// only lists, creates and syncs.
    pub(crate) fn relay_path(&self, path: &str) -> Result<String, String> {
        if !path.starts_with('/') || path.contains("..") {
            return Err("Invalid relay API path.".into());
        }
        match (&self.path_id, &self.remote_space_id) {
            (Some(id), Some(remote)) => {
                if path_space_id(path) != Some(id.as_str()) {
                    return Err("This relay call belongs to another Space.".into());
                }
                let rest = &path["/v1/spaces/".len() + id.len()..];
                Ok(format!("/v1/spaces/{remote}{rest}"))
            }
            _ => {
                let bare = path.split('?').next().unwrap_or(path);
                if matches!(bare, "/v1/spaces" | "/v1/spaces/sync") {
                    Ok(path.to_owned())
                } else {
                    Err("Choose a Space for this relay call.".into())
                }
            }
        }
    }

    /// A body leaves without local-only fields: the relay profile ID, and this device's Space
    /// ID becomes the relay's.
    fn relay_body(&self, body: Option<&Value>) -> Option<Value> {
        let mut body = body.cloned()?;
        if let Some(map) = body.as_object_mut() {
            map.remove("relayId");
            if let (Some(local), Some(remote)) = (&self.local_space_id, &self.remote_space_id) {
                if map.get("spaceId").and_then(Value::as_str) == Some(local.as_str()) {
                    map.insert("spaceId".into(), json!(remote));
                }
            }
        }
        Some(body)
    }
}

/// The Space ID of a `/v1/spaces/{id}[/...][?...]` path.
pub(crate) fn path_space_id(path: &str) -> Option<&str> {
    let rest = path.strip_prefix("/v1/spaces/")?;
    let end = rest.find(['/', '?']).unwrap_or(rest.len());
    Some(&rest[..end]).filter(|id| !id.is_empty())
}

/// `scheme://host[:port]` of a URL, as relay profiles store it.
pub(crate) fn origin_of(url: &str) -> Option<String> {
    let url = tauri::Url::parse(url).ok()?;
    url.host_str()?;
    Some(url.origin().ascii_serialization())
}

/// A relay ID from a payload: only ever used to choose a profile for new work (create,
/// discovery, a first join), and checked against the stored binding everywhere else.
pub(crate) fn requested_relay(p: &Value) -> Result<Option<&str>, String> {
    match p.get("relayId") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.trim().is_empty() => Ok(None),
        Some(Value::String(s)) if s.len() <= 64 && uuid::Uuid::parse_str(s.trim()).is_ok() => {
            Ok(Some(s.trim()))
        }
        Some(_) => Err("Invalid relayId.".into()),
    }
}

impl Team {
    /// The relay of a Space: `space_id` is this device's ID, or with `relay_id` the relay's ID
    /// of a Space being discovered or joined.
    pub(crate) fn space_context(
        &self,
        space_id: &str,
        relay_id: Option<&str>,
    ) -> Result<RelayContext, String> {
        let v = self.store().relay_route(
            "route-space",
            &json!({"spaceId": space_id, "relayId": relay_id}),
        )?;
        RelayContext::from_store(&v)
    }

    /// The relay of a local card (a Space channel or a hosted / joined room).
    pub(crate) fn task_context(&self, task_id: &str) -> Result<RelayContext, String> {
        let v = self
            .store()
            .relay_route("route-task", &json!({"taskId": task_id}))?;
        RelayContext::from_store(&v)
    }

    /// A relay-wide context: a profile chosen explicitly, or the legacy relay.
    pub(crate) fn profile_context(&self, relay_id: Option<&str>) -> Result<RelayContext, String> {
        let v = self
            .store()
            .relay_route("route-profile", &json!({"relayId": relay_id}))?;
        RelayContext::from_store(&v)
    }

    /// Fails unless the profile is still on the same generation and online for this work.
    /// Returns the stored profile (with its secret reference, never the secret).
    pub(crate) fn ensure_online(&self, ctx: &RelayContext) -> Result<Value, String> {
        let Some(relay) = &ctx.relay_id else {
            return Ok(Value::Null);
        };
        let (kind, local) = ctx
            .work
            .as_ref()
            .map(|(k, l)| (Some(k.as_str()), Some(l.as_str())))
            .unwrap_or((None, None));
        let checked = self.store().relay_route(
            "route-check",
            &json!({"relayId": relay, "generation": ctx.generation, "kind": kind, "localId": local}),
        )?;
        if checked["origin"].as_str() != Some(ctx.origin.as_str()) {
            return Err("Relay changed. This work stays queued.".into());
        }
        Ok(checked)
    }

    /// The URL and secret for one operation of this context, read just before sending.
    pub(crate) fn credentials(&self, ctx: &RelayContext) -> Result<(String, String), String> {
        if ctx.is_legacy() {
            let cfg = self.store().team("relay-config-get", &json!({}))?;
            let url = cfg["url"].as_str().unwrap_or("").trim().to_owned();
            let secret = cfg["secret"].as_str().unwrap_or("").trim().to_owned();
            if url.is_empty() || secret.is_empty() {
                return Err("Configure your Cloud Relay URL and access secret first.".into());
            }
            return Ok((url, secret));
        }
        let checked = self.ensure_online(ctx)?;
        let secret_ref = checked["secretRef"].as_str().ok_or("Relay profile unavailable.")?;
        let secret = self.relay_secret(secret_ref, ctx.generation)?;
        // The vault may have waited for the person. Meanwhile the profile can have been changed,
        // paused or removed, also by another process.
        self.ensure_online(ctx)?;
        Ok((ctx.origin.clone(), secret))
    }

    fn relay_secret(&self, secret_ref: &str, generation: i64) -> Result<String, String> {
        #[cfg(test)]
        if let Some(mock) = mock::find(self.db_path()) {
            return mock
                .secret(secret_ref)
                .ok_or_else(|| "Device vault is locked or unavailable.".to_owned());
        }
        self.store().relay_secret(secret_ref, generation)
    }

    /// One relay API call for one context: its origin, its secret, its Space.
    pub(crate) fn relay_call(
        &self,
        ctx: &RelayContext,
        method: &str,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, String> {
        let path = ctx.relay_path(path)?;
        let body = ctx.relay_body(body);
        let (url, secret) = self.credentials(ctx)?;
        self.bridge_public(
            "relay-api",
            &json!({"url": url, "secret": secret, "method": method, "path": path, "body": body}),
        )
    }

    /// A relay call about the Space in `path` (`/v1/spaces/{id}...`, this device's ID),
    /// routed by that Space's stored binding. This replaces the old global relay lookup.
    pub(crate) fn space_api(
        &self,
        method: &str,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, String> {
        let id = path_space_id(path).ok_or("Invalid relay API path.")?;
        let ctx = self.space_context(id, None)?;
        self.relay_call(&ctx, method, path, body)
    }

    /// `space_api` for what the setup screen can change before this device has joined the Space:
    /// there is no binding yet, so the request names the relay (`relayId`). For a joined Space the
    /// stored binding decides, and another relay's name is refused.
    pub(crate) fn space_api_for(
        &self,
        p: &Value,
        method: &str,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, String> {
        let id = path_space_id(path).ok_or("Invalid relay API path.")?;
        let ctx = self.space_context(id, requested_relay(p)?)?;
        // The relay's ID of a Space joined here: its context goes by this device's ID.
        let known = ctx.path_id.as_deref().unwrap_or(id);
        let path = format!("/v1/spaces/{known}{}", &path["/v1/spaces/".len() + id.len()..]);
        self.relay_call(&ctx, method, &path, body)
    }

    /// This device's own ID of the Space that `space_api_for` changes: what a change does here
    /// (files, name, cards) goes by it. None before the Space is joined. The ID in the request
    /// can also be the one of another relay's Space on this device.
    pub(crate) fn local_space_for(&self, p: &Value, space_id: &str) -> Result<Option<String>, String> {
        Ok(self.space_context(space_id, requested_relay(p)?)?.local_space_id)
    }

    /// Before a room operation (enroll, sync, file upload / download): the invitation must
    /// point at the card's bound relay, and that relay must be online. Legacy cards pass.
    pub(crate) fn check_room(&self, task_id: &str, invite: &Value) -> Result<RelayContext, String> {
        let ctx = self.task_context(task_id)?;
        if ctx.is_legacy() {
            return Ok(ctx);
        }
        let origin = invite["url"].as_str().and_then(origin_of);
        if origin.as_deref() != Some(ctx.origin.as_str()) {
            return Err("This invitation points at another relay than this card's. Nothing was sent.".into());
        }
        self.ensure_online(&ctx)?;
        Ok(ctx)
    }
}

/// Tests replace the Node bridge and the OS vault of one database with recording mock relays.
#[cfg(test)]
pub(crate) mod mock {
    use serde_json::Value;
    use std::path::{Path, PathBuf};
    use std::sync::{Arc, Mutex, OnceLock};

    pub(crate) trait Transport: Send + Sync {
        fn bridge(&self, op: &str, binding: &Value) -> Result<Value, String>;
        fn secret(&self, secret_ref: &str) -> Option<String>;
    }

    type Registry = Mutex<Vec<(PathBuf, Arc<dyn Transport>)>>;
    fn registry() -> &'static Registry {
        static REG: OnceLock<Registry> = OnceLock::new();
        REG.get_or_init(Registry::default)
    }

    pub(crate) fn install(db: &Path, transport: Arc<dyn Transport>) {
        let mut reg = registry().lock().unwrap_or_else(|e| e.into_inner());
        reg.retain(|(p, _)| p != db);
        reg.push((db.to_path_buf(), transport));
    }

    pub(crate) fn find(db: &Path) -> Option<Arc<dyn Transport>> {
        let reg = registry().lock().unwrap_or_else(|e| e.into_inner());
        reg.iter().find(|(p, _)| p == db).map(|(_, t)| t.clone())
    }
}

#[cfg(test)]
mod tests;
