//! W3 perf: remote agent presence from the Space sync answer.
//!
//! Rooms now sync only when something changes, so the `online` flag of a room page can be
//! minutes old. The Space hub knows who is online (every device heartbeats it in its sync
//! call), so the sync engine applies that view to the mirrored remote agents here.
use super::*;

impl Store {
    /// Sets the status of mirrored remote agents (`team_proxies`) listed in `devices`
    /// (`[{deviceId, online, agents: [{id, status}]}]`), skipping this device. Returns how
    /// many rows changed.
    pub(crate) fn apply_remote_presence(&self, devices: &Value) -> std::result::Result<usize, String> {
        let mut db = self.db.lock().map_err(|_| "Board unavailable.")?;
        let tx = db
            .transaction_with_behavior(TransactionBehavior::Immediate)
            .map_err(|e| e.to_string())?;
        let changed = presence(&tx, devices).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(changed)
    }
}

fn presence(db: &Connection, devices: &Value) -> Result<usize> {
    let mine: String = db.query_row("SELECT device_id FROM team_identity WHERE slot=1", [], |r| r.get(0))?;
    let mut changed = 0;
    for device in devices.as_array().into_iter().flatten() {
        if device["deviceId"].as_str() == Some(mine.as_str()) {
            continue;
        }
        let online = device["online"].as_bool().unwrap_or(false);
        for agent in device["agents"].as_array().into_iter().flatten() {
            let Some(id) = agent["id"].as_str().filter(|s| !s.is_empty() && s.len() <= 160) else {
                continue;
            };
            let status = if online {
                agent["status"].as_str().filter(|s| STATUSES.contains(s)).unwrap_or("unknown")
            } else {
                "offline"
            };
            changed += db.execute(
                "UPDATE sessions SET status=?2 WHERE id=?1 AND status<>?2
                 AND id IN (SELECT id FROM team_proxies)",
                params![id, status],
            )?;
            db.execute(
                "UPDATE team_proxies SET last_seen=?2 WHERE id=?1",
                params![id, if online { now() } else { 0 }],
            )?;
        }
    }
    Ok(changed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hub_presence_sets_mirrored_remote_agents_only() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(&dir.path().join("p.sqlite3")).unwrap();
        let mine: String = {
            let db = store.db.lock().unwrap();
            db.execute("INSERT INTO workspaces VALUES('w','W','/tmp/w-presence',0)", []).unwrap();
            for (id, status) in [("remote", "ready"), ("local", "ready"), ("gone", "ready")] {
                db.execute(
                    "INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at)
                     VALUES(?1,'w',?1,'Claude','linked',?2,'r','',0)",
                    params![id, status],
                )
                .unwrap();
            }
            for id in ["remote", "gone"] {
                db.execute(
                    "INSERT INTO team_proxies(id,host_task,device,platform,last_seen) VALUES(?1,'room','Mac B','darwin',0)",
                    [id],
                )
                .unwrap();
            }
            db.query_row("SELECT device_id FROM team_identity", [], |r| r.get(0)).unwrap()
        };
        let devices = json!([
            {"deviceId": "b", "online": true, "agents": [{"id": "remote", "status": "working"}, {"id": "local", "status": "working"}]},
            {"deviceId": "c", "online": false, "agents": [{"id": "gone", "status": "working"}]},
            {"deviceId": mine, "online": true, "agents": [{"id": "remote", "status": "waiting"}]},
        ]);
        assert_eq!(store.apply_remote_presence(&devices).unwrap(), 2);
        let status = |id: &str| -> String {
            store.db.lock().unwrap().query_row("SELECT status FROM sessions WHERE id=?1", [id], |r| r.get(0)).unwrap()
        };
        assert_eq!(status("remote"), "working", "an online device's agent takes its heartbeat status");
        assert_eq!(status("gone"), "offline", "an offline device's agents are offline");
        assert_eq!(status("local"), "ready", "a local session is never touched");
        assert_eq!(store.apply_remote_presence(&devices).unwrap(), 0, "unchanged rows are not rewritten");
    }
}
