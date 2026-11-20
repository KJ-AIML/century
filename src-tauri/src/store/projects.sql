-- SQLite cannot remove the legacy NOT NULL constraint in place. Rebuild the
-- parent with its original name and IDs under the initialization transaction.
CREATE TABLE workspaces_v4 (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT COLLATE NOCASE UNIQUE,
    sample INTEGER NOT NULL CHECK(sample IN (0,1))
);
INSERT INTO workspaces_v4(id,name,path,sample) SELECT id,name,path,sample FROM workspaces;
DROP TABLE workspaces;
ALTER TABLE workspaces_v4 RENAME TO workspaces;

CREATE TABLE project_stages (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id), stage TEXT NOT NULL, label TEXT NOT NULL,
    position INTEGER NOT NULL CHECK(position>=0), done INTEGER NOT NULL CHECK(done IN (0,1)),
    PRIMARY KEY(workspace_id,stage), UNIQUE(workspace_id,position)
);
CREATE UNIQUE INDEX project_final_stage ON project_stages(workspace_id) WHERE done=1;
CREATE INDEX tasks_project_stage ON tasks(workspace_id,stage);
CREATE INDEX sessions_project ON sessions(workspace_id);

CREATE TABLE ideas (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at INTEGER NOT NULL,
    assigned_task_id TEXT UNIQUE REFERENCES tasks(id)
);
CREATE INDEX ideas_unassigned ON ideas(created_at DESC,id) WHERE assigned_task_id IS NULL;

CREATE TABLE project_inputs (
    id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL REFERENCES workspaces(id),
    task_id TEXT NOT NULL REFERENCES tasks(id), session_id TEXT NOT NULL REFERENCES sessions(id),
    run_id TEXT NOT NULL, target TEXT NOT NULL, label TEXT NOT NULL,
    question_id TEXT NOT NULL UNIQUE REFERENCES messages(id),
    created_at INTEGER NOT NULL, answer_id TEXT UNIQUE REFERENCES messages(id)
);
CREATE INDEX inputs_open ON project_inputs(created_at DESC,id) WHERE answer_id IS NULL;
ALTER TABLE requests ADD COLUMN task_id TEXT REFERENCES tasks(id);
CREATE INDEX requests_open_run ON requests(session_id,run_id) WHERE status IN ('pending','sending');
