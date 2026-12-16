use super::*;

// Count all unsent posts, including replies and quotes waiting on a parent.
// team_mirror::outbox is capped at six deliverable messages per agent. A human
// post can have several eligible agents but must count just once.
pub(super) fn waiting(db: &Connection, relay: &str) -> Result<i64> {
    let mut stmt = db.prepare_cached(
        "WITH tasks_on_relay(task) AS (
           SELECT c.local_task_id FROM local_space_channels c
           JOIN local_spaces s ON s.space_id=c.space_id WHERE s.relay_id=?1
           UNION SELECT local_id FROM relay_profile_refs WHERE relay_id=?1 AND kind='room'
         ), waiting(id) AS (
           SELECT m.id FROM tasks_on_relay t
           JOIN team_links l ON l.task_id=t.task
           JOIN messages m ON m.task_id=l.task_id AND m.seq>l.start_seq
           WHERE (m.session_id=l.session_id OR (m.session_id IS NULL AND EXISTS(
              SELECT 1 FROM task_participants p WHERE p.task_id=l.task_id AND p.session_id=l.session_id)))
           AND NOT EXISTS(SELECT 1 FROM team_revocations r
              WHERE r.task_id=l.task_id AND r.session_id=l.session_id)
           AND NOT EXISTS(SELECT 1 FROM team_seen v WHERE v.task_id=m.task_id AND v.message_id=m.id)
           AND (m.recipient_id IS NULL OR EXISTS(SELECT 1 FROM task_participants p
              WHERE p.task_id=m.task_id AND p.session_id=m.recipient_id
              AND (p.session_id IN (SELECT id FROM team_proxies)
                OR p.session_id IN (SELECT session_id FROM team_links WHERE task_id=m.task_id))))
           UNION SELECT local_id FROM relay_profile_refs WHERE relay_id=?1 AND kind='pending'
         ) SELECT count(*) FROM waiting",
    )?;
    Ok(stmt.query_row([relay], |r| r.get(0))?)
}

impl Store {
    /// A stale response after rotation, disconnection or removal can't advance the clock.
    pub(crate) fn record_relay_sync(&self, id: &str, generation: i64) -> Result<()> {
        let db = self.db.lock().map_err(|_| "Relay database unavailable.")?;
        db.execute(
            "UPDATE relay_profiles SET last_sync=?3 WHERE id=?1 AND generation=?2 AND state='connected'",
            params![id, generation, now()],
        )?;
        Ok(())
    }

    /// Signal a changed queue to the banner while the offline flags stay the same.
    /// Skip the database entirely during ordinary connected polling.
    pub(crate) fn offline_counts(&self, state: &mut Value) -> Result<()> {
        if let Some(relays) = state["relays"].as_object_mut() {
            for (id, flags) in relays {
                if flags["unreachable"] == true || flags["paused"] == true {
                    let db = self.db.lock().map_err(|_| "Relay database unavailable.")?;
                    flags["waiting"] = json!(waiting(&db, id)?);
                }
            }
        }
        Ok(())
    }
}
