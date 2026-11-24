-- A deleted session leaves every roster but keeps its history. Messages, logs,
-- approvals and usage rows still reference the original session row.
CREATE TABLE IF NOT EXISTS deleted_sessions (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id),
    deleted_at INTEGER NOT NULL
);

-- A session that runs in its own git worktree. The worktree stays on disk when the
-- session is deleted, so no work is lost.
CREATE TABLE IF NOT EXISTS session_worktrees (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id),
    path TEXT NOT NULL,
    branch TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
