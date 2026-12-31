//! Local relay profiles. Only the native desktop route can invoke these operations.
//! The legacy singleton is imported by migration during an exclusive schema upgrade.
use super::*;
mod device_invites;
mod keys;
pub(crate) mod migration;
mod one_question;
mod phone;
use std::io::Read;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS relay_profiles(
        id TEXT PRIMARY KEY, label TEXT NOT NULL, canonical_origin TEXT NOT NULL,
        secret_ref TEXT NOT NULL UNIQUE, state TEXT NOT NULL CHECK(state IN
        ('connected','disconnected','unreachable','locked','removed')),
        generation INTEGER NOT NULL, created_at INTEGER NOT NULL, last_sync INTEGER);
        CREATE TABLE IF NOT EXISTS relay_device_grants(
        relay_id TEXT PRIMARY KEY REFERENCES relay_profiles(id) ON DELETE CASCADE, device_id TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS relay_profile_refs(
        relay_id TEXT NOT NULL REFERENCES relay_profiles(id) ON DELETE RESTRICT,
        kind TEXT NOT NULL CHECK(kind IN ('space','room','invite','pending','revocation')),
        local_id TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', channels INTEGER NOT NULL DEFAULT 0,
        agents INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(relay_id,kind,local_id));
        CREATE VIEW IF NOT EXISTS relay_profile_work AS
        SELECT r.*,p.generation,p.state='connected' AS online FROM relay_profile_refs r
        JOIN relay_profiles p ON p.id=r.relay_id;",
    )?;
    Ok(())
}

const LOCKED: &str = "Device vault is locked or unavailable.";

trait Vault {
    fn read(&self, id: &str) -> Result<String>;
    fn write(&self, id: &str, secret: &str) -> Result<()>;
    fn delete(&self, id: &str) -> Result<()>;
    /// A key just checked for this generation, so that sync does not ask for it again.
    fn remember(&self, _id: &str, _generation: i64, _key: &str) {}
}

struct Device;
fn entry(id: &str) -> Result<keyring::Entry> {
    // Never select keyring's fallback mock store on unsupported platforms.
    if !cfg!(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "linux"
    )) {
        return Err(LOCKED.into());
    }
    Uuid::parse_str(id)?;
    keyring::Entry::new("Century.Relay", id).map_err(|_| LOCKED.into())
}

impl Vault for Device {
    fn read(&self, id: &str) -> Result<String> {
        let key = entry(id)?;
        // Only macOS asks the person about each program.
        let line = if cfg!(target_os = "macos") { one_question::line(id) } else { None };
        one_question::ask(line.as_deref(), || key.get_password().map_err(|_| LOCKED.into()))
    }
    fn write(&self, id: &str, secret: &str) -> Result<()> {
        keys::forget(id);
        entry(id)?.set_password(secret).map_err(|_| LOCKED.into())
    }
    fn delete(&self, id: &str) -> Result<()> {
        keys::forget(id);
        match entry(id)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(LOCKED.into()),
        }
    }
    fn remember(&self, id: &str, generation: i64, key: &str) {
        keys::remember(id, generation, key);
    }
}

fn origin(raw: &str) -> Result<String> {
    let invalid = "Enter a relay origin without credentials, path, query or fragment.";
    let authority = raw
        .split_once("://")
        .ok_or(invalid)?
        .1
        .trim_end_matches('/');
    if authority.contains(['@', '\\', '/', '?', '#']) || raw.chars().any(char::is_whitespace) {
        return Err(invalid.into());
    }
    let url = tauri::Url::parse(raw).map_err(|_| invalid)?;
    let host = url.host_str().ok_or(invalid)?;
    let loopback = host == "localhost"
        || host
            .trim_matches(['[', ']'])
            .parse::<std::net::IpAddr>()
            .is_ok_and(|ip| ip.is_loopback());
    if url.scheme() != "https" && !(url.scheme() == "http" && loopback) {
        return Err("HTTPS is required outside loopback.".into());
    }
    if url.port() == Some(0)
        || url.path() != "/"
        || url.password().is_some()
        || !url.username().is_empty()
    {
        return Err(invalid.into());
    }
    Ok(url.origin().ascii_serialization())
}

fn probe(origin: &str, secret: &str) -> Result<Value> {
    probe_tls(origin, secret, ureq::tls::TlsConfig::default())
}

fn probe_tls(origin: &str, secret: &str, tls: ureq::tls::TlsConfig) -> Result<Value> {
    let failed = "Relay unreachable.";
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .tls_config(tls)
        .proxy(None)
        .max_redirects(0)
        .http_status_as_error(false)
        .timeout_global(Some(Duration::from_secs(12)))
        .build()
        .into();
    let mut res = agent
        .get(format!("{origin}/v1/spaces"))
        .header("Authorization", format!("Bearer {secret}"))
        .call()
        .map_err(|_| failed)?;
    match res.status().as_u16() {
        200 => (),
        code @ (401 | 403) => return Err(format!("Relay refused the secret ({code}).").into()),
        300..=399 => return Err("Relay redirects are not allowed.".into()),
        _ => return Err(failed.into()),
    }
    let mut bytes = Vec::new();
    res.body_mut()
        .as_reader()
        .take(1_048_577)
        .read_to_end(&mut bytes)
        .map_err(|_| failed)?;
    if bytes.len() > 1_048_576 {
        return Err(failed.into());
    }
    let data: Value = serde_json::from_slice(&bytes).map_err(|_| failed)?;
    let spaces = data["spaces"].as_array().ok_or(failed)?;
    let names: Vec<String> = spaces
        .iter()
        .filter_map(|s| s["name"].as_str())
        .filter(|name| !name.contains(secret))
        .take(12)
        .map(|s| s.chars().take(100).collect())
        .collect();
    Ok(json!({"count":spaces.len(),"names":names}))
}

fn list(db: &Connection, include_removed_spaces: bool) -> Result<Value> {
    let mut rows = query(
        db,
        "SELECT id,label,canonical_origin AS origin,state,generation,last_sync AS lastSync
        FROM relay_profiles",
        "WHERE state!='removed' OR (?1 AND EXISTS (
            SELECT 1 FROM relay_profile_refs WHERE relay_id=relay_profiles.id AND kind='space'
        )) ORDER BY created_at,id",
        [include_removed_spaces],
    )?;
    for row in &mut rows {
        let refs = query(
            db,
            "SELECT kind,label,channels,agents,local_id AS localSpaceId FROM relay_profile_refs",
            "WHERE relay_id=?1 ORDER BY kind,label",
            [field(row, "id")],
        )?;
        row["blocked"] = json!(!refs.is_empty());
        row["canManage"] = json!(db.query_row(
            "SELECT NOT EXISTS(SELECT 1 FROM relay_device_grants WHERE relay_id=?1)",
            [field(row, "id")], |r| r.get::<_, bool>(0))?);
        row["waiting"] = json!(relay_stats::waiting(db, field(row, "id"))?);
        row["spaces"] = json!(refs
            .iter()
            .filter(|r| r["kind"] == "space")
            .collect::<Vec<_>>());
    }
    Ok(Value::Array(rows))
}

impl Store {
    // Called only from Headless. The normal desktop route always uses probe().
    pub(crate) fn fixture_profile(
        &self,
        op: &str,
        p: &Value,
        fixture: &(String, ureq::tls::TlsConfig),
    ) -> std::result::Result<Value, String> {
        self.profiles(op, p, &Device, |url, key| {
            if url == fixture.0 {
                probe_tls(url, key, fixture.1.clone())
            } else {
                probe(url, key)
            }
        })
        .map_err(|e| e.to_string())
    }

    /// S6b: one profile's secret for one relay operation. The OS vault is asked once for each
    /// generation of the profile (see `keys`).
    pub(crate) fn relay_secret(
        &self,
        secret_ref: &str,
        generation: i64,
    ) -> std::result::Result<String, String> {
        keys::read(secret_ref, generation).map_err(|e| e.to_string())
    }

    pub(crate) fn relay_profile(&self, op: &str, p: &Value) -> std::result::Result<Value, String> {
        self.profiles(op, p, &Device, probe)
            .map_err(|e| e.to_string())
    }

    fn profiles(
        &self,
        op: &str,
        p: &Value,
        vault: &dyn Vault,
        test: impl Fn(&str, &str) -> Result<Value>,
    ) -> Result<Value> {
        let lock = || self.db.lock().map_err(|_| "Profile database unavailable.");
        if op == "relay.list" {
            return list(&*lock()?, p["includeRemovedSpaces"] == true);
        }
        let secret = || -> Result<&str> {
            let s = required(p, "secret", 1200)?;
            if !s.bytes().all(|b| b.is_ascii_graphic()) {
                return Err("Invalid relay secret.".into());
            }
            Ok(s)
        };
        let label = || required(p, "label", 80);
        if matches!(op, "relay.add" | "relay.test") {
            if op == "relay.add" {
                label()?;
            }
            let url = origin(required(p, "origin", 2048)?)?;
            let key = secret()?;
            let result = test(&url, key)?;
            if op == "relay.test" {
                return Ok(result);
            }
            let id = new_id();
            let mut db = lock()?;
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            tx.execute("INSERT INTO relay_profiles(id,label,canonical_origin,secret_ref,state,generation,created_at)
                VALUES(?1,?2,?3,?1,'connected',1,?4)",params![id,label()?,url,now()])?;
            vault.write(&id, key)?;
            if let Err(e) = tx.commit() {
                vault.delete(&id)?;
                return Err(e.into());
            }
            return list(&db, false);
        }

        let id = required(p, "id", 64)?;
        let (url,mut version,before,named):(String,i64,String,String)=lock()?.query_row(
            "SELECT canonical_origin,generation,state,label FROM relay_profiles WHERE id=?1 AND state!='removed'",
            [id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).optional()?.ok_or("Relay profile unavailable.")?;
        if p.get("origin").is_some() || p.get("generation").is_some_and(|g| g != version) {
            return Err("Relay changed. Refresh before editing.".into());
        }
        if op == "relay.phoneCode" {
            if before != "connected" {
                return Err("Connect this relay first.".into());
            }
            return phone::code(&url, &named, &vault.read(id)?);
        }
        // Never hold the board connection while contacting a server.
        let mut next = "disconnected";
        let mut checked = None;
        if op == "relay.retry" {
            next = match vault.read(id) {
                Err(_) => "locked",
                Ok(key) if test(&url, &key).is_ok() => {
                    checked = Some(key);
                    "connected"
                }
                Ok(_) => "unreachable",
            };
        }
        if op == "relay.rotate" {
            test(&url, secret()?)?;
            checked = Some(secret()?.to_owned());
            next = "connected";
        }
        let mut db = lock()?;
        let mut tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
        let unchanged = |tx: &Connection, version: i64| -> Result<()> {
            let same = tx
                .prepare("SELECT 1 FROM relay_profiles WHERE id=?1 AND generation=?2 AND state!='removed'")?
                .exists(params![id, version])?;
            if same { Ok(()) } else { Err("Relay changed. Refresh before editing.".into()) }
        };
        unchanged(&tx, version)?;
        let mut name = None;
        match op {
            "relay.rename" => name = Some(label()?),
            "relay.disconnect" | "relay.retry" => (),
            "relay.rotate" => {
                name = optional(p, "label", 80)?;
            }
            "relay.remove" => {
                if p["force"] != true
                    && tx
                        .prepare("SELECT 1 FROM relay_profile_refs WHERE relay_id=?1")?
                        .exists([id])?
                {
                    return Err("Relay is still in use.".into());
                }
                // A tombstone keeps every reference and queued item offline under its original ID.
                next = "removed";
            }
            _ => return Err("Unknown relay operation.".into()),
        }
        if matches!(op, "relay.rotate" | "relay.remove") {
            // The vault and the board can't change together. Pause the profile first: if this
            // program stops in between, no process goes on with the key it remembers.
            let set = |tx: &Connection, state: &str| {
                tx.execute(
                    "UPDATE relay_profiles SET state=?2,generation=generation+1 WHERE id=?1",
                    params![id, state],
                )
            };
            set(&tx, "disconnected")?;
            tx.commit()?;
            version += 1;
            // Taken before the vault and held to the end: another process can't bring the
            // profile back with the key that is being replaced.
            tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            unchanged(&tx, version)?;
            let changed = match op {
                "relay.rotate" => vault.write(id, secret()?),
                _ => vault.delete(id),
            };
            if let Err(e) = changed {
                set(&tx, &before)?;
                tx.commit()?;
                return Err(e);
            }
        }
        tx.execute(
            "UPDATE relay_profiles SET label=coalesce(?2,label),
            state=coalesce(?3,state),generation=generation+1 WHERE id=?1",
            params![id, name, (op != "relay.rename").then_some(next)],
        )?;
        tx.commit()?;
        if let Some(key) = checked {
            vault.remember(id, version + 1, &key);
        }
        list(&db, false)
    }
}

#[cfg(test)]
mod tests;
