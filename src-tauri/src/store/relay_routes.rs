//! S6b relay routing: which relay a Space, a room or a task belongs to, read only from
//! trusted local storage. A Space bound to a relay profile has its own local ID; the relay's
//! ID is kept as `remote_space_id`, unique per profile, because two relays can issue the
//! same IDs. Spaces without a binding keep using the legacy single relay config as before
//! (their local ID is the relay's ID). Nothing here ever falls back from a profile to the
//! legacy relay or to another profile.
use super::*;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    let has = |column: &str| -> Result<bool> {
        Ok(db
            .prepare("SELECT 1 FROM pragma_table_info('local_spaces') WHERE name=?1")?
            .exists([column])?)
    };
    if !has("relay_id")? {
        db.execute_batch(
            "ALTER TABLE local_spaces ADD COLUMN relay_id TEXT
            REFERENCES relay_profiles(id) ON DELETE RESTRICT;",
        )?;
    }
    if !has("remote_space_id")? {
        db.execute_batch("ALTER TABLE local_spaces ADD COLUMN remote_space_id TEXT;")?;
    }
    // Every Space ID ever bound to or discovered on a profile (this device's and the relay's).
    // Kept after leave and force-remove, so such an ID is never sent to the legacy relay.
    db.execute_batch(
        "CREATE UNIQUE INDEX IF NOT EXISTS local_spaces_relay_remote
        ON local_spaces(relay_id, remote_space_id) WHERE relay_id IS NOT NULL;
        CREATE TABLE IF NOT EXISTS relay_known_ids(
        id TEXT NOT NULL, relay_id TEXT NOT NULL, PRIMARY KEY(id, relay_id));
        INSERT OR IGNORE INTO relay_known_ids(id, relay_id)
        SELECT space_id, relay_id FROM local_spaces WHERE relay_id IS NOT NULL
        UNION ALL SELECT remote_space_id, relay_id FROM local_spaces
        WHERE relay_id IS NOT NULL AND remote_space_id IS NOT NULL;",
    )?;
    Ok(())
}

const UNAVAILABLE: &str = "Relay profile unavailable.";
const INCOMPLETE: &str = "This Space's relay binding is incomplete. It stays offline.";

/// A profile, without its secret. Removed profiles never route anything.
fn profile(db: &Connection, id: &str) -> Result<Value> {
    db.query_row(
        "SELECT id,label,canonical_origin,state,generation,secret_ref FROM relay_profiles
        WHERE id=?1 AND state!='removed'",
        [id],
        |r| {
            Ok(json!({
                "relayId": r.get::<_, String>(0)?,
                "label": r.get::<_, String>(1)?,
                "origin": r.get::<_, String>(2)?,
                "state": r.get::<_, String>(3)?,
                "generation": r.get::<_, i64>(4)?,
                "secretRef": r.get::<_, String>(5)?,
            }))
        },
    )
    .optional()?
    .ok_or_else(|| UNAVAILABLE.into())
}

fn legacy() -> Value {
    json!({"relayId": null, "generation": 0})
}

/// The relay context of a Space. `spaceId` is this device's ID for a joined Space; with an
/// explicit `relayId` it may also be the relay's ID of a Space not joined here (discovery).
fn space(db: &Connection, space_id: &str, relay_id: Option<&str>) -> Result<Value> {
    migration::check(db, "space", space_id)?;
    let row: Option<(Option<String>, Option<String>)> = db
        .query_row(
            "SELECT relay_id,remote_space_id FROM local_spaces WHERE space_id=?1",
            [space_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    let mut ctx = match row {
        Some((Some(bound), remote)) => {
            if relay_id.is_some_and(|r| r != bound) {
                return Err("This Space belongs to another relay.".into());
            }
            let remote = remote.filter(|r| !r.is_empty()).ok_or(INCOMPLETE)?;
            if !db
                .prepare(
                    "SELECT 1 FROM relay_profile_refs WHERE relay_id=?1 AND kind='space' AND local_id=?2",
                )?
                .exists([&bound, space_id])?
            {
                return Err(INCOMPLETE.into());
            }
            let mut ctx = profile(db, &bound).map_err(|_| INCOMPLETE)?;
            ctx["localSpaceId"] = json!(space_id);
            ctx["remoteSpaceId"] = json!(remote);
            ctx["ref"] = json!({"kind": "space", "localId": space_id});
            ctx
        }
        // With a relay chosen, a legacy Space's ID is just that relay's ID of another Space
        // (legacy local IDs are the legacy relay's IDs, and two relays may issue the same IDs).
        Some((None, _)) if relay_id.is_some() => return discover(db, space_id, relay_id.unwrap_or_default()),
        Some((None, _)) => {
            let mut ctx = legacy();
            ctx["localSpaceId"] = json!(space_id);
            ctx["remoteSpaceId"] = json!(space_id);
            ctx
        }
        None => match relay_id {
            Some(relay) => return discover(db, space_id, relay),
            None => {
                // An ID ever bound to or discovered on a profile (a relay's ID, or this device's
                // ID of a Space since left or whose profile was removed) never goes to legacy.
                if db
                    .prepare(
                        "SELECT 1 FROM local_spaces WHERE relay_id IS NOT NULL AND remote_space_id=?1
                        UNION ALL SELECT 1 FROM relay_known_ids WHERE id=?1",
                    )?
                    .exists([space_id])?
                {
                    return Err("Choose the relay for this Space first.".into());
                }
                let mut ctx = legacy();
                ctx["localSpaceId"] = Value::Null;
                ctx["remoteSpaceId"] = json!(space_id);
                ctx
            }
        },
    };
    ctx["pathId"] = json!(space_id);
    Ok(ctx)
}

/// A relay's ID of a Space on an explicitly chosen profile: the Space set up here from it, or
/// one not set up here yet (discovery, onboarding).
fn discover(db: &Connection, remote: &str, relay: &str) -> Result<Value> {
    let joined: Option<String> = db
        .query_row(
            "SELECT space_id FROM local_spaces WHERE relay_id=?1 AND remote_space_id=?2",
            [relay, remote],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(local) = joined {
        return space(db, &local, Some(relay));
    }
    let mut ctx = profile(db, relay)?;
    ctx["localSpaceId"] = Value::Null;
    ctx["remoteSpaceId"] = json!(remote);
    ctx["pathId"] = json!(remote);
    Ok(ctx)
}

/// The relay context of a local card: its Space channel's binding, or a hosted / joined room
/// bound to a profile. Conflicting bindings fail.
fn task(db: &Connection, task_id: &str) -> Result<Value> {
    migration::check(db, "task", task_id)?;
    let space_id: Option<String> = db
        .query_row(
            "SELECT space_id FROM local_space_channels WHERE local_task_id=?1 ORDER BY space_id LIMIT 1",
            [task_id],
            |r| r.get(0),
        )
        .optional()?;
    let rooms: Vec<String> = db
        .prepare("SELECT relay_id FROM relay_profile_refs WHERE kind='room' AND local_id=?1")?
        .query_map([task_id], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    if rooms.len() > 1 {
        return Err("This card is bound to more than one relay.".into());
    }
    let room = rooms.into_iter().next();
    let mut ctx = match (space_id, room) {
        (Some(space_id), room) => {
            let ctx = space(db, &space_id, None)?;
            if room.is_some_and(|r| ctx["relayId"].as_str() != Some(r.as_str())) {
                return Err("This card is bound to more than one relay.".into());
            }
            ctx
        }
        (None, Some(relay)) => {
            let mut ctx = profile(db, &relay).map_err(|_| INCOMPLETE)?;
            ctx["ref"] = json!({"kind": "room", "localId": task_id});
            ctx
        }
        (None, None) => legacy(),
    };
    ctx["taskId"] = json!(task_id);
    Ok(ctx)
}

/// Whether a profile may send now: still the same generation and online for this work.
fn check(db: &Connection, p: &Value) -> Result<Value> {
    let relay = required(p, "relayId", 64)?;
    let generation = p["generation"].as_i64().ok_or("Relay changed.")?;
    let ctx = profile(db, relay)?;
    if ctx["generation"].as_i64() != Some(generation) {
        return Err("Relay changed. This work stays queued.".into());
    }
    let online = match (p["kind"].as_str(), p["localId"].as_str()) {
        (Some(kind), Some(local)) => db
            .query_row(
                "SELECT online FROM relay_profile_work WHERE relay_id=?1 AND kind=?2 AND local_id=?3",
                params![relay, kind, local],
                |r| r.get::<_, bool>(0),
            )
            .optional()?
            .ok_or(INCOMPLETE)?,
        _ => ctx["state"] == "connected",
    };
    if !online {
        return Err(format!(
            "Relay {} is paused. Its work stays queued on this device.",
            ctx["label"].as_str().unwrap_or("profile")
        )
        .into());
    }
    Ok(ctx)
}

/// Every local Space with its relay, for the sync engine (partition before any payload).
fn partitions(db: &Connection) -> Result<Value> {
    let spaces = query(
        db,
        "SELECT s.space_id AS spaceId, s.relay_id AS relayId, s.remote_space_id AS remoteSpaceId,
        p.state, p.generation, p.canonical_origin AS origin, p.label,
        (r.local_id IS NOT NULL) AS bound
        FROM local_spaces s LEFT JOIN relay_profiles p ON p.id=s.relay_id AND p.state!='removed'
        LEFT JOIN relay_profile_refs r ON r.relay_id=s.relay_id AND r.kind='space' AND r.local_id=s.space_id",
        "ORDER BY s.space_id",
        [],
    )?;
    // Cards bound to a profile (Space channels and rooms), so their room syncs stay with it.
    let tasks = query(
        db,
        "SELECT c.local_task_id AS taskId, s.relay_id AS relayId FROM local_space_channels c
        JOIN local_spaces s ON s.space_id=c.space_id WHERE s.relay_id IS NOT NULL
        UNION SELECT local_id AS taskId, relay_id AS relayId FROM relay_profile_refs",
        "WHERE kind='room'",
        [],
    )?;
    let profiles = query(
        db,
        "SELECT id AS relayId, state, generation FROM relay_profiles",
        "WHERE state!='removed' ORDER BY id",
        [],
    )?;
    let known = query(
        db,
        "SELECT id, relay_id AS relayId FROM relay_known_ids",
        "ORDER BY id, relay_id",
        [],
    )?;
    let holds = query(db, "SELECT kind,local_id AS id FROM relay_holds
        UNION SELECT 'task',c.local_task_id FROM local_space_channels c
        JOIN relay_holds h ON h.kind='space' AND h.local_id=c.space_id", "", [])?;
    Ok(json!({"spaces": spaces, "tasks": tasks, "profiles": profiles, "profileIds": known, "holds":holds}))
}

/// `space-bind-save` with `relayId`: the Space joins that profile for good.
/// `existing` is the Space row's relay before the save (`prior`).
pub(super) fn bind_space(
    db: &Connection,
    p: &Value,
    space_id: &str,
    name: &str,
    existing: Option<Option<String>>,
) -> Result<()> {
    let Some(relay) = optional(p, "relayId", 64)? else {
        // Without a relay the binding never changes (a legacy Space stays legacy).
        return Ok(());
    };
    let remote = required(p, "remoteSpaceId", 160)?;
    profile(db, relay)?;
    match existing {
        Some(Some(bound)) if bound != relay => {
            return Err("This Space belongs to another relay.".into())
        }
        Some(None) => {
            return Err("This Space uses the existing relay setup and cannot change relay.".into())
        }
        _ => {}
    }
    let clash: Option<String> = db
        .query_row(
            "SELECT space_id FROM local_spaces WHERE relay_id=?1 AND remote_space_id=?2",
            [relay, remote],
            |r| r.get(0),
        )
        .optional()?;
    if clash.is_some_and(|local| local != space_id) {
        return Err("This Space is already set up on this device.".into());
    }
    db.execute(
        "UPDATE local_spaces SET relay_id=?2, remote_space_id=?3 WHERE space_id=?1",
        params![space_id, relay, remote],
    )?;
    remember(db, relay, &[space_id, remote])?;
    db.execute(
        "INSERT INTO relay_profile_refs(relay_id,kind,local_id,label) VALUES(?1,'space',?2,?3)
        ON CONFLICT(relay_id,kind,local_id) DO UPDATE SET label=excluded.label",
        params![relay, space_id, name],
    )?;
    Ok(())
}

/// Records Space IDs as belonging to a profile, for good.
fn remember(db: &Connection, relay: &str, ids: &[&str]) -> Result<()> {
    for id in ids.iter().filter(|id| !id.is_empty()).take(500) {
        db.execute(
            "INSERT OR IGNORE INTO relay_known_ids(id, relay_id) VALUES(?1, ?2)",
            params![id, relay],
        )?;
    }
    Ok(())
}

/// The relay a Space row has before `space-bind-save` changes it (None: no row yet).
pub(super) fn prior(db: &Connection, space_id: &str) -> Result<Option<Option<String>>> {
    Ok(db
        .query_row(
            "SELECT relay_id FROM local_spaces WHERE space_id=?1",
            [space_id],
            |r| r.get(0),
        )
        .optional()?)
}

/// The relay key of a card: its Space's profile, its room's profile, or "" (legacy).
const TASK_RELAY: &str = "coalesce((SELECT s.relay_id FROM local_space_channels c
    JOIN local_spaces s ON s.space_id=c.space_id WHERE c.local_task_id=l.task_id LIMIT 1),
    (SELECT r.relay_id FROM relay_profile_refs r WHERE r.kind='room' AND r.local_id=l.task_id), '')";

/// Whether a room ID is already used on this device by a card of another relay. Two relays
/// may issue the same room IDs; until remote identities are mapped per relay such a room is
/// refused before it is bound, enrolled or merged with the other relay's card.
pub(super) fn room_clash(db: &Connection, room: &str, space: &str) -> Result<bool> {
    let own = "coalesce((SELECT relay_id FROM local_spaces WHERE space_id=?2),'')";
    Ok(db
        .prepare(&format!(
            "SELECT 1 FROM local_space_channels c JOIN local_spaces s ON s.space_id=c.space_id
            WHERE c.room_id=?1 AND c.space_id<>?2 AND coalesce(s.relay_id,'')<>{own}
            UNION ALL SELECT 1 FROM team_links l WHERE l.host_task=?1 AND {TASK_RELAY}<>{own}"
        ))?
        .exists([room, space])?)
}

/// The Space left this device: it no longer depends on its relay.
pub(super) fn forget_space(db: &Connection, space_id: &str) -> Result<()> {
    db.execute(
        "DELETE FROM relay_profile_refs WHERE kind='space' AND local_id=?1",
        [space_id],
    )?;
    Ok(())
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "route-space" => space(
            db,
            required(p, "spaceId", 160)?,
            optional(p, "relayId", 64)?,
        ),
        "route-task" => task(db, required(p, "taskId", 160)?),
        "route-profile" => match optional(p, "relayId", 64)? {
            Some(relay) => profile(db, relay),
            None => Ok(legacy()),
        },
        "route-check" => check(db, p),
        "route-partitions" => partitions(db),
        // Discovery on a profile: these relay IDs are that profile's, never the legacy relay's.
        "route-seen" => {
            let relay = required(p, "relayId", 64)?;
            profile(db, relay)?;
            let ids: Vec<&str> = p["ids"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|id| id.len() <= 160)
                .collect();
            remember(db, relay, &ids)?;
            Ok(json!(true))
        }
        "route-bind-room" => {
            let task = required(p, "taskId", 160)?;
            let relay = required(p, "relayId", 64)?;
            profile(db, relay)?;
            let current = self::task(db, task)?;
            match current["relayId"].as_str() {
                Some(r) if r != relay => return Err("This card belongs to another relay.".into()),
                None if db
                    .prepare("SELECT 1 FROM team_relay_rooms WHERE task_id=?1 UNION ALL SELECT 1 FROM team_links WHERE task_id=?1")?
                    .exists([task])? =>
                {
                    return Err("This card already uses the existing relay setup.".into())
                }
                _ => {}
            }
            let label: String = db
                .query_row("SELECT title FROM tasks WHERE id=?1", [task], |r| r.get(0))
                .optional()?
                .unwrap_or_default();
            let added = db.execute(
                "INSERT OR IGNORE INTO relay_profile_refs(relay_id,kind,local_id,label) VALUES(?1,'room',?2,?3)",
                params![relay, task, label],
            )?;
            Ok(json!({"added": added > 0}))
        }
        "route-unbind-room" => {
            let n = db.execute(
                "DELETE FROM relay_profile_refs WHERE kind='room' AND local_id=?1 AND relay_id=?2",
                params![required(p, "taskId", 160)?, required(p, "relayId", 64)?],
            )?;
            Ok(json!({"removed": n > 0}))
        }
        _ => Err("Unknown relay route operation.".into()),
    }
}

impl Store {
    /// Read-only routing lookups and the room binding ops (S6b). Never contacts a relay.
    pub(crate) fn relay_route(&self, op: &str, p: &Value) -> std::result::Result<Value, String> {
        let mut db = self.db.lock().map_err(|_| "Board unavailable.")?;
        let tx = db
            .transaction_with_behavior(if matches!(op, "route-bind-room" | "route-unbind-room" | "route-seen") {
                TransactionBehavior::Immediate
            } else {
                TransactionBehavior::Deferred
            })
            .map_err(|e| e.to_string())?;
        let out = self::op(&tx, op, p).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(out)
    }
}

#[cfg(test)]
mod tests;
