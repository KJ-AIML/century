CREATE TABLE IF NOT EXISTS team_host_config (
    single INTEGER PRIMARY KEY CHECK(single=1), url TEXT NOT NULL, ca TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS team_relay_config (
    single INTEGER PRIMARY KEY CHECK(single=1), url TEXT NOT NULL, secret TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS team_relay_rooms (
    task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    room_id TEXT NOT NULL, url TEXT NOT NULL, admin_token TEXT NOT NULL,
    created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS team_host_proxies (
    id TEXT PRIMARY KEY REFERENCES sessions(id), device_id TEXT NOT NULL, device TEXT NOT NULL,
    platform TEXT NOT NULL, last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS room_grants (
    token_hash BLOB PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id),
    session_id TEXT, device_id TEXT, live_after INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, UNIQUE(task_id,session_id),
    FOREIGN KEY(task_id,session_id) REFERENCES task_participants(task_id,session_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS team_links (
    task_id TEXT NOT NULL, session_id TEXT NOT NULL, host_task TEXT NOT NULL, invite_path TEXT NOT NULL,
    after_seq INTEGER NOT NULL DEFAULT 0, start_seq INTEGER NOT NULL, live_after INTEGER NOT NULL,
    last_error TEXT,
    PRIMARY KEY(task_id,session_id),
    FOREIGN KEY(task_id,session_id) REFERENCES task_participants(task_id,session_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS team_revocations (
    task_id TEXT NOT NULL, session_id TEXT NOT NULL, PRIMARY KEY(task_id,session_id),
    FOREIGN KEY(task_id,session_id) REFERENCES team_links(task_id,session_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS team_rooms (
    host_task TEXT PRIMARY KEY, authority BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS local_spaces (
    space_id TEXT PRIMARY KEY,
    slug TEXT NOT NULL,
    name TEXT NOT NULL,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    local_ws_path TEXT NOT NULL,
    cred_mode TEXT NOT NULL DEFAULT 'local',
    onboarded_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS local_space_channels (
    space_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    local_task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    room_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    PRIMARY KEY(space_id, channel_id)
);
CREATE TABLE IF NOT EXISTS local_space_secrets (
    space_id TEXT NOT NULL,
    key_name TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY(space_id, key_name)
);
