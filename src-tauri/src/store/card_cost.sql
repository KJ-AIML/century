-- A roster has no join date. Start observing existing assignments at migration
-- time, never backdate them to the creation of the card or the current run.
CREATE TABLE IF NOT EXISTS card_holds (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    started INTEGER NOT NULL, ended INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS open_card_hold ON card_holds(task_id,session_id) WHERE ended IS NULL;
CREATE VIEW IF NOT EXISTS active_card_holders AS
    SELECT p.task_id,p.session_id FROM task_participants p JOIN tasks t ON t.id=p.task_id
    JOIN project_stages s ON s.workspace_id=t.workspace_id AND s.stage=t.stage
    WHERE t.archived_at IS NULL AND s.done=0 AND substr(t.title,1,1)<>'#'
    AND NOT EXISTS (SELECT 1 FROM deleted_sessions d WHERE d.session_id=p.session_id);
CREATE TRIGGER IF NOT EXISTS card_hold_join AFTER INSERT ON task_participants BEGIN
    INSERT OR IGNORE INTO card_holds SELECT task_id,session_id,CAST(unixepoch('subsec')*1000 AS INTEGER),NULL
    FROM active_card_holders WHERE task_id=new.task_id AND session_id=new.session_id;
END;
CREATE TRIGGER IF NOT EXISTS card_hold_leave AFTER DELETE ON task_participants BEGIN
    UPDATE card_holds SET ended=CAST(unixepoch('subsec')*1000 AS INTEGER)
    WHERE task_id=old.task_id AND session_id=old.session_id AND ended IS NULL;
END;
CREATE TRIGGER IF NOT EXISTS card_hold_move AFTER UPDATE OF stage,archived_at ON tasks
WHEN old.stage<>new.stage OR old.archived_at IS NOT new.archived_at BEGIN
    UPDATE card_holds SET ended=CAST(unixepoch('subsec')*1000 AS INTEGER)
    WHERE task_id=new.id AND ended IS NULL AND NOT EXISTS
    (SELECT 1 FROM active_card_holders WHERE task_id=new.id);
    INSERT OR IGNORE INTO card_holds SELECT task_id,session_id,CAST(unixepoch('subsec')*1000 AS INTEGER),NULL
    FROM active_card_holders WHERE task_id=new.id;
END;
CREATE TRIGGER IF NOT EXISTS card_hold_delete AFTER INSERT ON deleted_sessions BEGIN
    UPDATE card_holds SET ended=new.deleted_at WHERE session_id=new.session_id AND ended IS NULL;
END;
INSERT OR IGNORE INTO card_holds SELECT task_id,session_id,CAST(unixepoch('subsec')*1000 AS INTEGER),NULL
FROM active_card_holders;
DELETE FROM card_holds WHERE ended < (unixepoch()-32*86400)*1000;
