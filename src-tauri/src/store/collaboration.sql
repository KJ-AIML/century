ALTER TABLE messages ADD COLUMN reply_to TEXT REFERENCES messages(id);
CREATE TABLE task_participants (
    task_id TEXT NOT NULL REFERENCES tasks(id), session_id TEXT NOT NULL REFERENCES sessions(id),
    PRIMARY KEY(task_id,session_id)
);
CREATE INDEX task_participants_session ON task_participants(session_id,task_id);
CREATE TABLE board_deliveries (
    message_id TEXT NOT NULL REFERENCES messages(id),
    session_id TEXT NOT NULL REFERENCES sessions(id), run_id TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('inbox','queued','claimed','delivered','uncertain')),
    claim_id TEXT, next_attempt INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(message_id,session_id)
);
CREATE INDEX board_inbox ON board_deliveries(session_id,message_id);
CREATE INDEX board_queue ON board_deliveries(state,next_attempt) WHERE state='queued';
CREATE UNIQUE INDEX board_run_claim ON board_deliveries(session_id,run_id) WHERE state='claimed';
