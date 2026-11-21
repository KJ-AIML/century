CREATE TABLE IF NOT EXISTS provider_turn_usage (
    session_id TEXT NOT NULL REFERENCES sessions(id),
    run_id TEXT NOT NULL, turn_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
    model TEXT, at INTEGER NOT NULL,
    input INTEGER NOT NULL, cached INTEGER NOT NULL, output INTEGER NOT NULL, reasoning INTEGER NOT NULL,
    context_used INTEGER, context_window INTEGER,
    PRIMARY KEY (session_id,run_id,turn_id),
    UNIQUE (session_id,run_id,ordinal)
);
CREATE INDEX IF NOT EXISTS provider_turn_time ON provider_turn_usage(session_id,at);
CREATE TABLE IF NOT EXISTS provider_quota_windows (
    session_id TEXT NOT NULL REFERENCES sessions(id), account TEXT,
    scope TEXT NOT NULL, slot TEXT NOT NULL, label TEXT NOT NULL,
    used INTEGER NOT NULL, minutes INTEGER, resets_at INTEGER, at INTEGER NOT NULL,
    PRIMARY KEY(session_id,scope,slot)
);
CREATE TABLE IF NOT EXISTS provider_task_plans (
    session_id TEXT NOT NULL REFERENCES sessions(id), task_id TEXT NOT NULL REFERENCES tasks(id),
    run_id TEXT NOT NULL, turn_id TEXT NOT NULL, ordinal INTEGER NOT NULL,
    steps TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(session_id,task_id)
);
CREATE TABLE IF NOT EXISTS provider_import_sources (
    provider TEXT NOT NULL, fingerprint BLOB NOT NULL, session_id TEXT NOT NULL REFERENCES sessions(id),
    PRIMARY KEY(provider,fingerprint), UNIQUE(session_id)
);
CREATE TABLE IF NOT EXISTS provider_import_usage (
    session_id TEXT NOT NULL REFERENCES sessions(id), fingerprint BLOB NOT NULL,
    at INTEGER NOT NULL, model TEXT, input INTEGER NOT NULL, cached INTEGER, cache_write INTEGER,
    output INTEGER NOT NULL, reasoning INTEGER, cost_usd REAL,
    PRIMARY KEY(session_id,fingerprint)
);
CREATE INDEX IF NOT EXISTS provider_import_time ON provider_import_usage(session_id,at);
