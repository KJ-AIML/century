-- Additive to schema 4. Older Century builds can continue to use the board.
CREATE TABLE IF NOT EXISTS card_steps (
    seq INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES card_steps(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0 CHECK(done IN (0,1))
);
CREATE INDEX IF NOT EXISTS card_steps_order ON card_steps(task_id, seq);
CREATE TABLE IF NOT EXISTS card_attachments (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    PRIMARY KEY(task_id, path)
);
CREATE TABLE IF NOT EXISTS card_file_mentions (
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    PRIMARY KEY(task_id, path)
);
CREATE TABLE IF NOT EXISTS card_file_cursors (
    task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS card_file_index_versions (
    version INTEGER PRIMARY KEY
);
