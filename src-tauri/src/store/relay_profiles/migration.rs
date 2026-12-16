//! Upgrade an existing board under exclusive SQLite ownership. The old client
//! refuses user_version > 4. No worker starts until the version gate and all
//! offline holds have committed. A retry always uses the same staged vault ID.
use super::*;
use sha2::{Digest, Sha256};

pub(crate) const VERSION: i64 = 5;

// Armed only after create_new succeeds. An incomplete copy or a rolled-back
// schema upgrade must not leave another private database behind on every retry.
pub(crate) struct Backup {
    pub(crate) name: String,
    temporary: Option<std::path::PathBuf>,
}
impl Backup {
    pub(crate) fn keep(&mut self) {
        self.temporary = None;
    }
}
impl Drop for Backup {
    fn drop(&mut self) {
        if let Some(path) = &self.temporary {
            let _ = std::fs::remove_file(path);
        }
    }
}

pub(crate) fn backup(db: &Connection, path: &Path) -> Result<Option<Backup>> {
    let version: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if version > VERSION {
        return Err("This workspace database was written by a newer Century version.".into());
    }
    if version == 0 || version == VERSION {
        return Ok(None);
    }
    // A WAL writer lock alone still permits old readers. Switching out of WAL
    // needs exclusive access, including through aliases of the same file.
    let busy = "Close other Century clients before upgrading this board.";
    let locking: String = db
        .query_row("PRAGMA locking_mode=EXCLUSIVE", [], |r| r.get(0))
        .map_err(|_| busy)?;
    let journal: String = db
        .query_row("PRAGMA journal_mode=DELETE", [], |r| r.get(0))
        .map_err(|_| busy)?;
    if !locking.eq_ignore_ascii_case("exclusive") || !journal.eq_ignore_ascii_case("delete") {
        return Err(busy.into());
    }
    db.execute_batch("BEGIN EXCLUSIVE; COMMIT;")
        .map_err(|_| busy)?;
    let locked: i64 = db.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if locked != version {
        return Err("The board changed during upgrade. Reopen Century.".into());
    }
    let name = format!("century-before-relays-{}.sqlite", new_id());
    let dest = path.with_file_name(&name);
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    // Beside the board, inheriting the same private profile ACL on Windows.
    drop(options.open(&dest)?);
    let guard = Backup {
        name,
        temporary: Some(dest.clone()),
    };
    db.execute(
        "VACUUM INTO ?1",
        [dest.to_str().ok_or("Invalid backup path.")?],
    )?;
    let copy = Connection::open_with_flags(&dest, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    let ok: String = copy.pragma_query_value(None, "quick_check", |r| r.get(0))?;
    let saved: i64 = copy.pragma_query_value(None, "user_version", |r| r.get(0))?;
    if ok != "ok" || saved != version {
        return Err("The private backup could not be verified. Upgrade cancelled.".into());
    }
    std::fs::File::options()
        .write(true)
        .open(&dest)?
        .sync_all()?;
    Ok(Some(guard))
}

pub(crate) fn prepare(db: &Connection, backup: Option<&str>) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS relay_upgrade(
           single INTEGER PRIMARY KEY CHECK(single=1), profile_id TEXT NOT NULL,
           backup TEXT NOT NULL, state TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS relay_holds(
           kind TEXT NOT NULL, local_id TEXT NOT NULL, reason TEXT NOT NULL,
           PRIMARY KEY(kind,local_id));",
    )?;
    let Some(backup) = backup else {
        if !retired(db)? {
            db.execute("INSERT INTO relay_upgrade VALUES(1,'','','retired')", [])?;
        }
        return Ok(());
    };
    if retired(db)? {
        return Ok(());
    }
    db.execute(
        "INSERT INTO relay_holds SELECT 'space',space_id,'pending'
         FROM local_spaces WHERE relay_id IS NULL",
        [],
    )?;
    db.execute(
        "INSERT INTO relay_holds SELECT 'task',task_id,'pending' FROM (
           SELECT task_id FROM team_links UNION SELECT task_id FROM team_relay_rooms
         ) t WHERE NOT EXISTS(SELECT 1 FROM local_space_channels c WHERE c.local_task_id=t.task_id)
           AND NOT EXISTS(SELECT 1 FROM relay_profile_refs r WHERE r.kind='room' AND r.local_id=t.task_id)", [],
    )?;
    if db
        .prepare("SELECT 1 FROM team_relay_config UNION ALL SELECT 1 FROM relay_holds")?
        .exists([])?
    {
        db.execute(
            "INSERT INTO relay_upgrade VALUES(1,?1,?2,'pending')",
            params![new_id(), backup],
        )?;
    } else {
        db.execute(
            "INSERT INTO relay_upgrade VALUES(1,'',?1,'retired')",
            [backup],
        )?;
    }
    Ok(())
}

pub(crate) fn retired(db: &Connection) -> Result<bool> {
    Ok(db.prepare("SELECT 1 FROM relay_upgrade")?.exists([])?)
}

pub(crate) fn check(db: &Connection, kind: &str, id: &str) -> Result<()> {
    if db
        .prepare("SELECT 1 FROM relay_holds WHERE kind=?1 AND local_id=?2")?
        .exists([kind, id])?
    {
        return Err("This binding is offline pending relay verification.".into());
    }
    Ok(())
}

#[derive(PartialEq, Eq, Clone, Copy)]
enum Proof {
    Unknown,
    Cloud,
    Lan,
    Conflict,
}

fn room_matches(url: &str, home: &str, room: &str) -> bool {
    !home.is_empty()
        && !room.is_empty()
        && room
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        && url == format!("{home}/r/{room}")
}

// Do not trust the current singleton URL or the invite file by itself. Enrollment
// pinned the exact endpoint and CA in team_rooms. A replacement invite, another
// room, or mixed authorities must keep the entire task offline.
fn evidence(db: &Connection, task: &str, expected: Option<&str>, home: &str) -> Result<Proof> {
    let mut proof = Proof::Unknown;
    let hosted = db
        .query_row(
            "SELECT room_id,url FROM team_relay_rooms WHERE task_id=?1",
            [task],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?;
    if let Some((room, url)) = &hosted {
        if expected.is_some_and(|id| id != room) || !room_matches(url, home, room) {
            return Ok(Proof::Conflict);
        }
        proof = Proof::Cloud;
    }
    let mut stmt = db.prepare(
        "SELECT l.host_task,l.invite_path,r.authority FROM team_links l
         LEFT JOIN team_rooms r ON r.host_task=l.host_task WHERE l.task_id=?1",
    )?;
    let mut links = stmt.query([task])?;
    while let Some(row) = links.next()? {
        let room: String = row.get(0)?;
        let path: String = row.get(1)?;
        let authority: Option<Vec<u8>> = row.get(2)?;
        if expected.is_some_and(|id| id != room)
            || hosted.as_ref().is_some_and(|(id, _)| id != &room)
            || !Path::new(&path).is_absolute()
            || path.starts_with("\\\\")
            || path.starts_with("//")
        {
            return Ok(Proof::Conflict);
        }
        let Ok(invite) = crate::team::read_invite(Path::new(&path)) else {
            return Ok(Proof::Conflict);
        };
        let (Some(url), Some(ca)) = (invite["url"].as_str(), invite["ca"].as_str()) else {
            return Ok(Proof::Conflict);
        };
        if invite["token"].as_str().is_none_or(|v| {
            v.len() != 64
                || !v
                    .bytes()
                    .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
        }) {
            return Ok(Proof::Conflict);
        }
        let digest = Sha256::digest(serde_json::to_vec(&json!([url, ca]))?);
        if invite["taskId"] != room || authority.as_deref() != Some(&digest[..]) {
            return Ok(Proof::Conflict);
        }
        let next = if ca == "system" && room_matches(url, home, &room) {
            Proof::Cloud
        } else if expected.is_none()
            && ca.contains("-----BEGIN CERTIFICATE-----")
            && tauri::Url::parse(url).is_ok_and(|u| u.scheme() == "https" && u.path() == "/")
        {
            Proof::Lan
        } else {
            return Ok(Proof::Conflict);
        };
        if proof != Proof::Unknown && proof != next {
            return Ok(Proof::Conflict);
        }
        proof = next;
    }
    Ok(proof)
}

fn space_proof(db: &Connection, id: &str, home: &str) -> Result<Proof> {
    let mut stmt =
        db.prepare("SELECT local_task_id,room_id FROM local_space_channels WHERE space_id=?1")?;
    let mut rows = stmt.query([id])?;
    let mut proof = Proof::Unknown;
    while let Some(row) = rows.next()? {
        let task: String = row.get(0)?;
        let room: String = row.get(1)?;
        match evidence(db, &task, Some(&room), home)? {
            Proof::Cloud => proof = Proof::Cloud,
            Proof::Unknown => (),
            _ => return Ok(Proof::Conflict),
        }
    }
    Ok(proof)
}

fn bind(db: &Connection, space: &str, relay: &str) -> Result<()> {
    let name: String = db.query_row(
        "SELECT name FROM local_spaces WHERE space_id=?1 AND relay_id IS NULL",
        [space],
        |r| r.get(0),
    )?;
    // The singleton's Space ID was both its local and its remote identifier.
    relay_routes::bind_space(
        db,
        &json!({"relayId":relay,"remoteSpaceId":space}),
        space,
        &name,
        None,
    )?;
    db.execute(
        "DELETE FROM relay_holds WHERE kind='space' AND local_id=?1",
        [space],
    )?;
    Ok(())
}

fn resolve(db: &Connection, relay: &str, home: &str, state: &str) -> Result<()> {
    let holds = query(db, "SELECT kind,local_id AS id FROM relay_holds", "", [])?;
    for row in holds {
        let (kind, id) = (field(&row, "kind"), field(&row, "id"));
        db.execute_batch("SAVEPOINT migrate_binding")?;
        if resolve_one(db, relay, home, state, kind, id).is_err() {
            db.execute_batch("ROLLBACK TO migrate_binding")?;
            db.execute(
                "UPDATE relay_holds SET reason='conflicting_invite' WHERE kind=?1 AND local_id=?2",
                [kind, id],
            )?;
        }
        db.execute_batch("RELEASE migrate_binding")?;
    }
    Ok(())
}

fn resolve_one(
    db: &Connection,
    relay: &str,
    home: &str,
    state: &str,
    kind: &str,
    id: &str,
) -> Result<()> {
    let proof = if kind == "space" {
        space_proof(db, id, home)?
    } else {
        evidence(db, id, None, home)?
    };
    if proof == Proof::Lan || (proof == Proof::Cloud && state == "done") {
        if kind == "space" {
            bind(db, id, relay)?;
        } else {
            if proof == Proof::Cloud {
                db.execute(
                    "INSERT INTO relay_profile_refs(relay_id,kind,local_id,label)
                        SELECT ?1,'room',id,title FROM tasks WHERE id=?2",
                    [relay, id],
                )?;
            }
            db.execute(
                "DELETE FROM relay_holds WHERE kind='task' AND local_id=?1",
                [id],
            )?;
        }
    } else {
        let reason = match (state, proof) {
            ("missing_config", _) => "missing_config",
            (_, Proof::Conflict) => "conflicting_invite",
            ("locked_vault", _) => "locked_vault",
            _ => "needs_confirm",
        };
        db.execute(
            "UPDATE relay_holds SET reason=?3 WHERE kind=?1 AND local_id=?2",
            [kind, id, reason],
        )?;
    }
    Ok(())
}

pub(crate) fn resume(db: &mut Connection) -> Result<()> {
    if db
        .prepare("SELECT 1 FROM relay_upgrade WHERE state='pending'")?
        .exists([])?
    {
        finish(db, &Device)?;
    }
    Ok(())
}

fn finish(db: &mut Connection, vault: &dyn Vault) -> Result<()> {
    let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let Some((id, phase)) = tx
        .query_row("SELECT profile_id,state FROM relay_upgrade", [], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })
        .optional()?
    else {
        return Ok(());
    };
    if phase == "retired" {
        return Ok(());
    }
    if phase == "done" {
        let home = tx
            .query_row(
                "SELECT canonical_origin FROM relay_profiles WHERE id=?1 AND state!='removed'",
                [&id],
                |r| r.get::<_, String>(0),
            )
            .optional()?;
        if let Some(home) = home {
            resolve(&tx, &id, &home, "done")?;
        }
        return Ok(tx.commit()?);
    }
    let config = tx
        .query_row("SELECT url,secret FROM team_relay_config", [], |r| {
            Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))
        })
        .optional()?;
    let (raw, key) = config.unwrap_or_default();
    let home = origin(&raw).unwrap_or_default();
    // The migration UUID is committed before any vault write. If the process
    // dies after staging, read back that same credential on the next attempt.
    let state = if !home.starts_with("https://")
        || key.is_empty()
        || key.chars().count() > 512
        || key.contains('\0')
    {
        "missing_config"
    } else if vault.read(&id).is_ok_and(|s| s == key)
        || (vault.write(&id, &key).is_ok() && vault.read(&id).is_ok_and(|s| s == key))
    {
        tx.execute("INSERT INTO relay_profiles(id,label,canonical_origin,secret_ref,state,generation,created_at)
            VALUES(?1,?2,?3,?1,'connected',1,?4)", params![id,home.trim_start_matches("https://"),home,now()])?;
        tx.execute("DELETE FROM team_relay_config", [])?;
        "done"
    } else {
        "locked_vault"
    };
    resolve(&tx, &id, &home, state)?;
    tx.execute("UPDATE relay_upgrade SET state=?1", [state])?;
    Ok(tx.commit()?)
}

fn status(db: &Connection) -> Result<Value> {
    let candidates = query(
        db,
        "SELECT id,canonical_origin AS origin FROM relay_profiles",
        "WHERE state='connected' ORDER BY id",
        [],
    )?;
    let mut spaces = query(
        db,
        "SELECT s.space_id AS spaceId,s.name,h.reason,
         (SELECT count(*) FROM local_space_channels WHERE space_id=s.space_id) AS channels,
         (SELECT count(DISTINCT l.session_id) FROM team_links l JOIN local_space_channels c
           ON c.local_task_id=l.task_id WHERE c.space_id=s.space_id) AS agents FROM relay_holds h
        JOIN local_spaces s ON h.local_id=s.space_id",
        "WHERE h.kind='space' ORDER BY s.space_id",
        [],
    )?;
    for sp in &mut spaces {
        if sp["reason"] == "locked_vault" {
            let raw: String =
                db.query_row("SELECT url FROM team_relay_config", [], |r| r.get(0))?;
            if let Ok(url) = origin(&raw) {
                sp["origin"] = json!(url);
            }
        }
        let mut ids = Vec::new();
        if sp["reason"] == "needs_confirm" || sp["reason"] == "missing_config" {
            for candidate in &candidates {
                if space_proof(db, field(sp, "spaceId"), field(candidate, "origin"))?
                    != Proof::Conflict
                {
                    ids.push(field(candidate, "id"));
                }
            }
        }
        if !ids.is_empty() {
            sp["state"] = json!("needs_confirm");
            sp["candidateRelayIds"] = json!(ids);
            sp.as_object_mut().unwrap().remove("reason");
        } else {
            sp["state"] = json!("attention");
            if sp["reason"] == "needs_confirm" {
                sp["reason"] = json!("missing_config");
            }
        }
    }
    let phase = db
        .query_row("SELECT state FROM relay_upgrade", [], |r| {
            r.get::<_, String>(0)
        })
        .optional()?;
    let rooms = query(
        db,
        "SELECT h.local_id AS taskId,t.title,h.reason,'attention' AS state FROM relay_holds h
        JOIN tasks t ON t.id=h.local_id",
        "WHERE h.kind='task' ORDER BY h.local_id",
        [],
    )?;
    Ok(json!({"state":phase,"spaces":spaces,"rooms":rooms}))
}

impl Store {
    pub(crate) fn relay_migration(
        &self,
        op: &str,
        p: &Value,
    ) -> std::result::Result<Value, String> {
        self.migration(op, p).map_err(|e| e.to_string())
    }

    fn migration(&self, op: &str, p: &Value) -> Result<Value> {
        let mut db = self.db.lock().map_err(|_| "Board unavailable.")?;
        match op {
            "relay.migrationRetry" => finish(&mut db, &Device)?,
            "relay.confirmSpace" => {
                let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
                let space = required(p, "spaceId", 160)?;
                let relay = required(p, "relayId", 64)?;
                let home: String = tx.query_row(
                    "SELECT canonical_origin FROM relay_profiles WHERE id=?1 AND state='connected'",
                    [relay],
                    |r| r.get(0),
                )?;
                if !tx.prepare("SELECT 1 FROM relay_holds WHERE kind='space' AND local_id=?1 AND reason IN ('needs_confirm','missing_config')")?.exists([space])?
                    || space_proof(&tx,space,&home)? == Proof::Conflict {
                    return Err("This Space cannot be confirmed for that relay.".into());
                }
                bind(&tx, space, relay)?;
                tx.commit()?;
            }
            "relay.migrationStatus" => (),
            _ => return Err("Unknown migration action.".into()),
        }
        status(&db)
    }
}

#[cfg(test)]
impl Store {
    /// Test the upgrade boundary with the recording relay adapter's fixed vault ID.
    pub(crate) fn migrate_fixture(&self, id: &str) {
        let mut db = self.db.lock().unwrap();
        prepare(&db, Some("fixture.sqlite")).unwrap();
        db.execute(
            "UPDATE relay_upgrade SET profile_id=?1 WHERE state='pending'",
            [id],
        )
        .unwrap();
        finish(&mut db, &super::tests::Fake::default()).unwrap();
    }
}

#[cfg(test)]
mod tests;
