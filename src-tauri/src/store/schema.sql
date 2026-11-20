CREATE TABLE workspaces (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL COLLATE NOCASE UNIQUE,
    sample INTEGER NOT NULL CHECK(sample IN (0, 1))
);
CREATE TABLE tasks (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    title TEXT NOT NULL, goal TEXT NOT NULL, stage TEXT NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE sessions (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    name TEXT NOT NULL, provider TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL,
    run_id TEXT NOT NULL, task_id TEXT REFERENCES tasks(id), locator TEXT NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE messages (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, task_id TEXT NOT NULL REFERENCES tasks(id),
    author TEXT NOT NULL, session_id TEXT REFERENCES sessions(id), recipient_id TEXT REFERENCES sessions(id),
    kind TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX messages_thread ON messages(task_id, seq);
CREATE INDEX messages_recipient ON messages(recipient_id, seq) WHERE recipient_id IS NOT NULL;
CREATE TABLE requests (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id), run_id TEXT NOT NULL,
    provider_key TEXT NOT NULL, label TEXT NOT NULL, detail TEXT NOT NULL, status TEXT NOT NULL,
    created_at INTEGER NOT NULL, UNIQUE(session_id, run_id, provider_key)
);
CREATE TABLE logs (
    seq INTEGER PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
    role TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX logs_session ON logs(session_id, seq);
