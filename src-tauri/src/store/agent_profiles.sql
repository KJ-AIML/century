-- Agent profiles (docs/team/2026-12-11-loki-agent-profiles.md): per session, the owner's role,
-- persona, custom instructions, tool policy and MCP servers. MCP servers name the local secrets
-- they need (local_space_secrets key names), never their values.
CREATE TABLE IF NOT EXISTS agent_profiles (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id),
    role TEXT NOT NULL DEFAULT '',
    persona TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '',
    instructions_private INTEGER NOT NULL DEFAULT 0,
    template TEXT NOT NULL DEFAULT '',
    tools_allow TEXT NOT NULL DEFAULT '[]',
    tools_deny TEXT NOT NULL DEFAULT '[]',
    mcp_servers TEXT NOT NULL DEFAULT '[]',
    mcp_exclusive INTEGER NOT NULL DEFAULT 0,
    -- Sign-in: '' = the CLI's own login (subscription); else the local secret key name holding an API key.
    custom_api TEXT NOT NULL DEFAULT '',
    auth_secret TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL DEFAULT 0
);

-- Profile templates the owner saved on this device only, never synced (the built-in ones live in
-- code). The full setup (Batch 1 S4): provider, model and effort are optional ('' = session
-- default); MCP servers and tool rules name secrets, never hold them. agent_profiles.rs adds the
-- newer columns to older databases.
CREATE TABLE IF NOT EXISTS agent_profile_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT '',
    persona TEXT NOT NULL DEFAULT '',
    instructions TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);
