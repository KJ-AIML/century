CREATE TABLE handoffs (
    id TEXT PRIMARY KEY,
    task_id TEXT NOT NULL REFERENCES tasks(id),
    session_id TEXT NOT NULL REFERENCES sessions(id),
    run_id TEXT NOT NULL,
    message_id TEXT NOT NULL UNIQUE REFERENCES messages(id),
    context TEXT NOT NULL,
    delivery TEXT NOT NULL CHECK(delivery IN ('pending','sent','copied','sample','failed')),
    updated_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX handoffs_pending ON handoffs(task_id,session_id) WHERE delivery='pending';
