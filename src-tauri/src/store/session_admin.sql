-- A deleted session leaves every roster but keeps its history. Messages, logs,
-- approvals and usage rows still reference the original session row.
CREATE TABLE IF NOT EXISTS deleted_sessions (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id),
    deleted_at INTEGER NOT NULL
);
