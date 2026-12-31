//! Agent profiles: per session, the owner's role, persona, custom instructions, tool policy and
//! MCP servers (`agent.profile.get/set`), the agent library on this device
//! (`agent.templates.list/save/delete/apply/keep`, Batch 1 S4), the fenced owner
//! block agents read (`agent.profile.brief`), and the launch data with this device's secrets
//! resolved (`agent.profile.launch`, Rust callers only: the desktop dispatch never routes it).
//! Launch mechanisms per provider: crate::agent_launch.
use super::{by_id, choice, now, optional, query, required, Result, SESSIONS};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(include_str!("agent_profiles.sql"))?;
    // Columns added after the first release: (table, column, declaration).
    const ADDED: &[(&str, &str, &str)] = &[
        ("agent_profiles", "custom_api", "TEXT NOT NULL DEFAULT ''"),
        ("agent_profiles", "auth_secret", "TEXT NOT NULL DEFAULT ''"),
        // Agy: the AGY Swap account its CLI runs on (crate::agy_accounts); '' = the computer's own.
        ("agent_profiles", "agy_account", "TEXT NOT NULL DEFAULT ''"),
        // When the session last took its template: a later template update is drift.
        ("agent_profiles", "template_at", "INTEGER NOT NULL DEFAULT 0"),
        ("agent_profile_templates", "provider", "TEXT NOT NULL DEFAULT ''"),
        ("agent_profile_templates", "model", "TEXT NOT NULL DEFAULT ''"),
        ("agent_profile_templates", "effort", "TEXT NOT NULL DEFAULT ''"),
        ("agent_profile_templates", "mcp_servers", "TEXT NOT NULL DEFAULT '[]'"),
        ("agent_profile_templates", "tools_allow", "TEXT NOT NULL DEFAULT '[]'"),
        ("agent_profile_templates", "tools_deny", "TEXT NOT NULL DEFAULT '[]'"),
        ("agent_profile_templates", "source", "TEXT NOT NULL DEFAULT ''"),
    ];
    for (table, column, decl) in ADDED {
        let has = db
            .prepare(&format!("PRAGMA table_info({table})"))?
            .query_map([], |row| row.get::<_, String>(1))?
            .filter_map(std::result::Result::ok)
            .any(|name| name == *column);
        if !has {
            db.execute(&format!("ALTER TABLE {table} ADD COLUMN {column} {decl}"), [])?;
        }
    }
    Ok(())
}

const ROLE_LIMIT: usize = 60;
const PERSONA_LIMIT: usize = 1200;
const INSTRUCTIONS_LIMIT: usize = 8000;
/// What other devices see through the relay member list.
const SHARED_PERSONA: usize = 160;
const SHARED_INSTRUCTIONS: usize = 1500;

pub(super) fn is_op(op: &str) -> bool {
    matches!(
        op,
        "agent.profile.get" | "agent.profile.set" | "agent.profile.brief" | "agent.profile.launch"
            | "agent.templates.list" | "agent.templates.save" | "agent.templates.delete"
            | "agent.templates.apply" | "agent.templates.keep"
    )
}

pub(super) fn read_only(op: &str) -> bool {
    matches!(op, "agent.profile.get" | "agent.profile.brief" | "agent.profile.launch" | "agent.templates.list")
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "agent.profile.get" => get(db, required(p, "sessionId", 160)?),
        "agent.profile.set" => set(db, p),
        "agent.profile.brief" => {
            let row = stored(db, required(p, "sessionId", 160)?)?;
            Ok(crate::agent_launch::owner_block(text(&row, "role"), text(&row, "persona"), text(&row, "instructions"))
                .map(Value::String)
                .unwrap_or(Value::Null))
        }
        "agent.profile.launch" => launch(db, required(p, "sessionId", 160)?),
        "agent.templates.list" => templates(db),
        "agent.templates.save" => save_template(db, p),
        "agent.templates.delete" => delete_template(db, required(p, "id", 80)?),
        "agent.templates.apply" => apply_template(db, p),
        "agent.templates.keep" => keep_mine(db, required(p, "sessionId", 160)?),
        _ => Err("Unknown agent profile operation.".into()),
    }
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v[key].as_str().unwrap_or("")
}

fn clip(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((end, _)) => format!("{}…", text[..end].trim_end()),
        None => text.to_owned(),
    }
}

/// The stored row (defaults when the session has none yet). Errors for an unknown session.
fn stored(db: &Connection, id: &str) -> Result<Value> {
    let session = by_id(db, SESSIONS, id)?;
    let row = query(
        db,
        "SELECT role, persona, instructions, instructions_private AS instructionsPrivate, template,
            tools_allow AS toolsAllow, tools_deny AS toolsDeny, mcp_servers AS mcpServers,
            mcp_exclusive AS mcpExclusive, custom_api AS customApi, auth_secret AS authSecret, agy_account AS agyAccount, template_at AS templateAt,
            updated_at AS updatedAt FROM agent_profiles",
        "WHERE session_id=?1",
        [id],
    )?
    .pop();
    let parse = |v: &Value| serde_json::from_str::<Value>(v.as_str().unwrap_or("[]")).unwrap_or_else(|_| json!([]));
    let custom = row.as_ref().and_then(|r| r["customApi"].as_str()).filter(|v|!v.is_empty())
        .map(|raw| -> Result<Value> {
            let mut api = crate::custom_api::validate(text(&session,"provider"), &serde_json::from_str(raw)?)?;
            api["mode"] = json!("custom");
            api["secret"] = row.as_ref().unwrap()["authSecret"].clone();
            Ok(api)
        }).transpose()?;
    Ok(match row {
        Some(r) => json!({
            "sessionId": id, "provider": session["provider"], "mode": session["mode"],
            "workspaceId": session["workspaceId"],
            "role": r["role"], "persona": r["persona"], "instructions": r["instructions"],
            "instructionsPrivate": r["instructionsPrivate"].as_i64().unwrap_or(0) != 0,
            "template": r["template"], "templateAt": r["templateAt"],
            "tools": {"allow": parse(&r["toolsAllow"]), "deny": parse(&r["toolsDeny"])},
            "mcpServers": parse(&r["mcpServers"]),
            "mcpExclusive": r["mcpExclusive"].as_i64().unwrap_or(0) != 0,
            "auth": custom.unwrap_or_else(|| auth(text(&r,"authSecret"), text(&session,"provider"))),
            "agyAccount": r["agyAccount"], "updatedAt": r["updatedAt"],
        }),
        None => json!({
            "sessionId": id, "provider": session["provider"], "mode": session["mode"],
            "workspaceId": session["workspaceId"],
            "role": "", "persona": "", "instructions": "", "instructionsPrivate": false, "template": "", "templateAt": 0,
            "tools": {"allow": [], "deny": []}, "mcpServers": [], "mcpExclusive": false,
            "auth": auth("", session["provider"].as_str().unwrap_or("")), "agyAccount": "", "updatedAt": 0,
        }),
    })
}

/// Sign-in as the UI shows it: subscription (the CLI's own login) or an API key from a secret.
fn auth(secret: &str, provider: &str) -> Value {
    let vars = crate::agent_launch::api_key_vars(provider);
    if secret.is_empty() {
        json!({"mode": "subscription", "secret": Value::Null, "env": vars})
    } else {
        json!({"mode": "apiKey", "secret": secret, "env": vars})
    }
}

fn is_remote(db: &Connection, id: &str) -> Result<bool> {
    Ok(db.query_row(
        "SELECT EXISTS(SELECT 1 FROM team_host_proxies WHERE id=?1 UNION ALL SELECT 1 FROM team_proxies WHERE id=?1)",
        [id],
        |r| r.get(0),
    )?)
}

/// The Space whose Tools & secrets this session's MCP servers read (its workspace's Space).
fn space_of(db: &Connection, workspace: &str) -> Result<Option<String>> {
    Ok(db
        .query_row(
            "SELECT space_id FROM local_spaces WHERE workspace_id=?1 ORDER BY onboarded_at DESC, rowid DESC LIMIT 1",
            [workspace],
            |r| r.get(0),
        )
        .optional()?)
}

fn secret_names(db: &Connection, space: Option<&str>) -> Result<Vec<String>> {
    let Some(space) = space else { return Ok(Vec::new()) };
    let mut stmt = db.prepare("SELECT key_name FROM local_space_secrets WHERE space_id=?1 ORDER BY key_name")?;
    let names = stmt.query_map([space], |r| r.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(names)
}

/// Secret key names a server needs.
fn needed(server: &Value) -> Vec<String> {
    let mut keys: Vec<String> = server["env"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|e| e["secret"].as_str().map(str::to_owned))
        .collect();
    if let Some(k) = server["bearerSecret"].as_str().filter(|k| !k.is_empty()) {
        keys.push(k.to_owned());
    }
    keys
}

fn get(db: &Connection, id: &str) -> Result<Value> {
    let mut out = stored(db, id)?;
    let space = space_of(db, text(&out, "workspaceId"))?;
    let names = secret_names(db, space.as_deref())?;
    let mut missing: Vec<String> = out["mcpServers"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(needed)
        .chain(out["auth"]["secret"].as_str().filter(|s| !s.is_empty()).map(str::to_owned))
        .filter(|k| !names.contains(k))
        .collect();
    missing.sort();
    missing.dedup();
    let remote = is_remote(db, id)?;
    out["spaceId"] = json!(space);
    out["secretKeys"] = json!(names);
    out["missingSecrets"] = json!(missing);
    out["support"] = crate::agent_launch::support(text(&out, "provider"));
    out["editable"] = json!(!remote && out["mode"] != "sample");
    out["drift"] = drift(db, &out)?;
    Ok(out)
}

/// The saved template this session came from, when it changed after the session took it
/// (built-in templates never change). The session keeps its own copy until the owner applies.
fn drift(db: &Connection, profile: &Value) -> Result<Value> {
    let id = text(profile, "template");
    if id.is_empty() || is_builtin(id) {
        return Ok(Value::Null);
    }
    let row: Option<(String, i64)> = db
        .query_row("SELECT name, updated_at FROM agent_profile_templates WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))
        .optional()?;
    Ok(match row {
        Some((name, at)) if at > profile["templateAt"].as_i64().unwrap_or(0) => json!({"templateId": id, "name": name, "updatedAt": at}),
        _ => Value::Null,
    })
}

fn one_line(value: &str, key: &str, limit: usize) -> Result<String> {
    let value = value.trim();
    if value.chars().count() > limit || value.chars().any(char::is_control) {
        return Err(format!("Keep the {key} to one line of up to {limit} characters.").into());
    }
    Ok(value.to_owned())
}

fn block(value: &str, key: &str, limit: usize) -> Result<String> {
    let value = value.trim();
    if value.chars().count() > limit || value.contains('\0') {
        return Err(format!("Keep the {key} under {limit} characters.").into());
    }
    Ok(value.replace("\r\n", "\n"))
}

/// A tool name or rule as a CLI takes it: `Read`, `Bash(git *)`, `mcp__github__search`, `-bash`.
pub(crate) fn tool_token(value: &str) -> bool {
    !value.is_empty()
        && value.chars().count() <= 120
        && value.chars().all(|c| c.is_ascii_alphanumeric() || " _.:*()/@=+-".contains(c))
        && !value.starts_with(' ')
        && !value.ends_with(' ')
}

fn tool_list(p: &Value, key: &str) -> Result<Vec<String>> {
    let Some(list) = p.get(key).filter(|v| !v.is_null()) else { return Ok(Vec::new()) };
    let list = list.as_array().ok_or_else(|| format!("tools.{key} must be a list."))?;
    if list.len() > 30 {
        return Err("Use at most 30 tools in each list.".into());
    }
    let mut out = Vec::new();
    for item in list {
        let name = item.as_str().map(str::trim).unwrap_or("");
        if name.is_empty() {
            continue;
        }
        if !tool_token(name) {
            return Err(format!("\"{}\" is not a tool name the CLI accepts. Use letters, digits and ( ) * : / . _ - only, no commas or quotes.", clip(name, 40)).into());
        }
        if !out.iter().any(|x: &String| x == name) {
            out.push(name.to_owned());
        }
    }
    Ok(out)
}

fn name_token(value: &str, max: usize) -> bool {
    !value.is_empty() && value.len() <= max && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn env_var(value: &str) -> bool {
    let mut chars = value.chars();
    value.len() <= 64
        && chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || c == '_')
}

fn secret_key(value: &str) -> bool {
    let mut chars = value.chars();
    value.len() <= 120
        && chars.next().is_some_and(|c| c.is_ascii_alphabetic() || c == '_')
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-'))
}

fn plain(value: &str, limit: usize) -> bool {
    value.chars().count() <= limit && !value.chars().any(char::is_control)
}

fn servers(list: &Value) -> Result<Vec<Value>> {
    let list = list.as_array().ok_or("mcpServers must be a list.")?;
    if list.len() > 12 {
        return Err("Use at most 12 MCP servers for one agent.".into());
    }
    let mut out: Vec<Value> = Vec::new();
    for s in list {
        let name = text(s, "name").trim();
        if !name_token(name, 40) {
            return Err("Name each MCP server with letters, digits, - or _ (up to 40).".into());
        }
        if out.iter().any(|x| x["name"] == name) {
            return Err(format!("Two MCP servers are named {name}.").into());
        }
        let transport = match text(s, "transport") {
            "" | "stdio" => "stdio",
            "http" => "http",
            _ => return Err("An MCP server runs a command (stdio) or has a URL (http).".into()),
        };
        if transport == "http" {
            let url = text(s, "url").trim();
            let ok = (url.starts_with("https://") || url.starts_with("http://"))
                && url.len() <= 2000
                && !url.chars().any(|c| c.is_whitespace() || c.is_control() || c == '"');
            if !ok {
                return Err(format!("Give {name} an http:// or https:// address.").into());
            }
            let bearer = text(s, "bearerSecret").trim();
            if !bearer.is_empty() && !secret_key(bearer) {
                return Err(format!("{name}: choose the bearer token from this device's secrets.").into());
            }
            out.push(json!({"name": name, "transport": "http", "url": url,
                "bearerSecret": if bearer.is_empty() { Value::Null } else { json!(bearer) }}));
            continue;
        }
        let command = text(s, "command").trim();
        if command.is_empty() || !plain(command, 1000) {
            return Err(format!("Give {name} the command that starts it, for example npx.").into());
        }
        let args: Vec<String> = match s.get("args").filter(|v| !v.is_null()) {
            None => Vec::new(),
            Some(v) => v
                .as_array()
                .ok_or("MCP server args must be a list.")?
                .iter()
                .map(|a| a.as_str().unwrap_or("").to_owned())
                .collect(),
        };
        if args.len() > 40 || args.iter().any(|a| !plain(a, 1000)) {
            return Err(format!("{name}: use at most 40 arguments, each on one line.").into());
        }
        let mut env = Vec::new();
        for e in s["env"].as_array().into_iter().flatten() {
            let secret = text(e, "secret").trim();
            let var = match text(e, "var").trim() {
                "" => secret,
                v => v,
            };
            if !secret_key(secret) {
                return Err(format!("{name}: pick each environment value from this device's secrets.").into());
            }
            if !env_var(var) || crate::agent_launch::reserved_env(var) {
                return Err(format!("{name}: {var} cannot be set for an MCP server. Use a name like GITHUB_TOKEN.").into());
            }
            env.push(json!({"var": var, "secret": secret}));
        }
        if env.len() > 20 {
            return Err(format!("{name}: use at most 20 environment values.").into());
        }
        out.push(json!({"name": name, "transport": "stdio", "command": command, "args": args, "env": env}));
    }
    Ok(out)
}

/// `agent.profile.set {sessionId, role?, persona?, instructions?, instructionsPrivate?, template?,
/// tools?: {allow, deny}, mcpServers?, mcpExclusive?, agyAccount?}`: omitted fields keep their value.
fn set(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    let current = stored(db, id)?;
    if current["mode"] == "sample" {
        return Err("Sample sessions keep their recorded setup.".into());
    }
    if is_remote(db, id)? {
        return Err("This agent runs on another device. Its owner sets its profile there.".into());
    }
    let pick = |key: &str| p.get(key).filter(|v| !v.is_null()).and_then(Value::as_str).map(str::to_owned);
    let role = one_line(&pick("role").unwrap_or_else(|| text(&current, "role").to_owned()), "role", ROLE_LIMIT)?;
    let persona = block(&pick("persona").unwrap_or_else(|| text(&current, "persona").to_owned()), "persona", PERSONA_LIMIT)?;
    let instructions = block(
        &pick("instructions").unwrap_or_else(|| text(&current, "instructions").to_owned()),
        "instructions",
        INSTRUCTIONS_LIMIT,
    )?;
    let private = p["instructionsPrivate"].as_bool().unwrap_or(current["instructionsPrivate"] == true);
    let template = match optional(p, "template", 80)? {
        Some(t) => t.to_owned(),
        None if p.get("template").is_some() => String::new(),
        None => text(&current, "template").to_owned(),
    };
    // Taking another template starts a new copy; the same one keeps its date (drift stays).
    let template_at = if template == text(&current, "template") { current["templateAt"].as_i64().unwrap_or(0) } else { version(db, &template)? };
    let (allow, deny) = match p.get("tools").filter(|v| !v.is_null()) {
        Some(tools) => (tool_list(tools, "allow")?, tool_list(tools, "deny")?),
        None => (
            serde_json::from_value(current["tools"]["allow"].clone()).unwrap_or_default(),
            serde_json::from_value(current["tools"]["deny"].clone()).unwrap_or_default(),
        ),
    };
    let mcp = match p.get("mcpServers").filter(|v| !v.is_null()) {
        Some(list) => servers(list)?,
        None => current["mcpServers"].as_array().cloned().unwrap_or_default(),
    };
    let exclusive = p["mcpExclusive"].as_bool().unwrap_or(current["mcpExclusive"] == true);
    let account = pick("agyAccount").unwrap_or_else(|| text(&current, "agyAccount").to_owned());
    if !account.is_empty() && (text(&current, "provider") != "Agy" || !crate::agy_accounts::valid(&account)) {
        return Err("Choose an agy CLI account from the list.".into());
    }
    let login = p.get("auth").filter(|v| !v.is_null()).unwrap_or(&current["auth"]);
    let mut custom = String::new();
    let auth_secret = match login {
        a if text(a, "mode") == "custom" => {
            let config = crate::custom_api::validate(text(&current,"provider"), a)?;
            let key = text(a,"secret");
            if !key.is_empty() {
                if !secret_key(key) || !secret_names(db, space_of(db,text(&current,"workspaceId"))?.as_deref())?.iter().any(|s|s==key) {
                    return Err("Choose a saved key for this server.".into());
                }
            }
            custom = config.to_string();
            key.to_owned()
        }
        a if text(a, "mode") == "apiKey" => {
            let key = text(a, "secret").trim();
            if !secret_key(key) {
                return Err("Pick the API key from this device's secrets.".into());
            }
            let provider = text(&current, "provider");
            if crate::agent_launch::api_key_vars(provider).is_empty() {
                return Err(format!("API key sign-in is not supported by {provider}. It keeps its own login.").into());
            }
            // Only a new choice: other edits stay possible, and a launch checks again.
            if p.get("auth").is_some_and(|v| !v.is_null()) {
                if let Some(space) = space_of(db, text(&current,"workspaceId"))? {
                    super::key_check::for_provider(db, &space, key)?;
                }
            }
            key.to_owned()
        }
        a if matches!(text(a, "mode"), "" | "subscription") => String::new(),
        _ => return Err("Choose a sign-in method.".into()),
    };
    db.execute(
        "INSERT INTO agent_profiles(session_id,role,persona,instructions,instructions_private,template,
            tools_allow,tools_deny,mcp_servers,mcp_exclusive,updated_at,auth_secret,template_at,custom_api,agy_account)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)
         ON CONFLICT(session_id) DO UPDATE SET role=?2,persona=?3,instructions=?4,instructions_private=?5,
            template=?6,tools_allow=?7,tools_deny=?8,mcp_servers=?9,mcp_exclusive=?10,updated_at=?11,auth_secret=?12,
            template_at=?13,custom_api=?14,agy_account=?15",
        params![
            id, role, persona, instructions, private, template,
            json!(allow).to_string(), json!(deny).to_string(), json!(mcp).to_string(), exclusive, now(), auth_secret,
            template_at, custom, account
        ],
    )?;
    if !custom.is_empty() && !auth_secret.is_empty() {
        // Private even after its last session switches sign-in methods.
        if let Some(space) = space_of(db, text(&current,"workspaceId"))? {
            super::key_check::bind_own_server(db, &space, &auth_secret, id)?;
        }
    }
    get(db, id)
}

/// The profile with this device's secret values resolved, for a launch. A server whose secret is
/// missing is left out with a warning (names only).
fn launch(db: &Connection, id: &str) -> Result<Value> {
    let row = stored(db, id)?;
    let space = space_of(db, text(&row, "workspaceId"))?;
    let secret = |key: &str| -> Result<Option<String>> {
        let Some(space) = space.as_deref() else { return Ok(None) };
        Ok(db
            .query_row(
                "SELECT value FROM local_space_secrets WHERE space_id=?1 AND key_name=?2",
                params![space, key],
                |r| r.get::<_, String>(0),
            )
            .optional()?)
    };
    let mut warnings = Vec::new();
    let mut resolved = Vec::new();
    'servers: for s in row["mcpServers"].as_array().into_iter().flatten() {
        let name = text(s, "name");
        let mut env = Vec::new();
        for e in s["env"].as_array().into_iter().flatten() {
            match secret(text(e, "secret"))? {
                Some(value) => env.push(json!({"var": e["var"], "value": value})),
                None => {
                    warnings.push(format!(
                        "MCP server {name} was left out: the secret {} is not saved on this device{}.",
                        text(e, "secret"),
                        if space.is_none() { " (this project is not in a Space)" } else { "" }
                    ));
                    continue 'servers;
                }
            }
        }
        let bearer = match s["bearerSecret"].as_str().filter(|k| !k.is_empty()) {
            Some(key) => match secret(key)? {
                Some(value) => json!(value),
                None => {
                    warnings.push(format!("MCP server {name} was left out: the secret {key} is not saved on this device."));
                    continue;
                }
            },
            None => Value::Null,
        };
        resolved.push(json!({"name": name, "transport": s["transport"], "command": s["command"], "args": s["args"],
            "url": s["url"], "env": env, "bearer": bearer}));
    }
    // API key sign-in: the value goes to the launch only (process environment).
    let mut api_key = Value::Null;
    if let Some(key) = row["auth"]["secret"].as_str().filter(|s|!s.is_empty()) {
        match secret(key)? {
            Some(value) => api_key = json!({"secret": key, "value": value}),
            None if row["auth"]["mode"] == "custom" => return Err("Choose a saved key for this server.".into()),
            None => warnings.push(format!(
                "API key sign-in: the secret {key} is not saved on this device, so the agent uses its own login this time."
            )),
        }
    }
    Ok(json!({
        "role": row["role"], "persona": row["persona"], "instructions": row["instructions"],
        "allow": row["tools"]["allow"], "deny": row["tools"]["deny"], "exclusive": row["mcpExclusive"],
        "servers": resolved, "warnings": warnings, "apiKey": api_key, "customApi": (row["auth"]["mode"]=="custom").then_some(&row["auth"]), "spaceId": space, "provider": row["provider"],
        "agyAccount": if row["auth"]["mode"] == "subscription" { row["agyAccount"].clone() } else { Value::Null },
    }))
}

/// Snapshot sessions carry their role (badges in chips, @mentions, members), whether a profile is
/// set, and the template it came from (library usage counts, the drift notice).
pub(super) fn annotate(db: &Connection, sessions: &mut Value) -> Result<()> {
    let Some(list) = sessions.as_array_mut() else { return Ok(()) };
    let mut stmt = db.prepare_cached(
        "SELECT p.session_id, p.role, p.persona<>'' OR p.instructions<>'' OR p.mcp_servers<>'[]'
            OR p.tools_allow<>'[]' OR p.tools_deny<>'[]' OR p.auth_secret<>'' OR p.agy_account<>'', p.auth_secret, p.template,
            coalesce(t.updated_at > p.template_at, 0),p.custom_api<>'',p.agy_account
         FROM agent_profiles p LEFT JOIN agent_profile_templates t ON t.id = p.template",
    )?;
    type Row = (String, bool, String, String, bool, bool, String);
    let rows: std::collections::HashMap<String, Row> = stmt
        .query_map([], |r| {
            Ok((r.get::<_, String>(0)?, (r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?)))
        })?
        .collect::<rusqlite::Result<_>>()?;
    for s in list {
        if let Some((role, more, key, template, drift, custom, account)) = s["id"].as_str().and_then(|id| rows.get(id)) {
            if !template.is_empty() {
                s["template"] = json!(template);
                if *drift {
                    s["templateDrift"] = json!(true);
                }
            }
            if !role.is_empty() {
                s["role"] = json!(role);
            }
            if !key.is_empty() {
                // The secret's name only: which billing this agent uses.
                s["authKey"] = json!(key);
            }
            if *custom { s["customApi"] = json!(true); }
            // Signing in again is for the account the agent runs on.
            if !account.is_empty() && key.is_empty() && !*custom {
                s["agyAccount"] = json!(account);
            }
            s["hasProfile"] = json!(!role.is_empty() || *more || *custom);
        }
    }
    Ok(())
}

/// The Space heartbeat's agent rows get what other devices may see: role, a persona summary and
/// the instructions unless they are private. Never MCP servers, tools or secrets.
pub(super) fn share(db: &Connection, agents: &mut [Value]) -> Result<()> {
    for a in agents.iter_mut() {
        let Some(id) = a["id"].as_str().map(str::to_owned) else { continue };
        let row: Option<(String, String, String, bool)> = db
            .query_row(
                "SELECT role, persona, instructions, instructions_private FROM agent_profiles WHERE session_id=?1",
                [&id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .optional()?;
        let Some((role, persona, instructions, private)) = row else { continue };
        if !role.is_empty() {
            a["role"] = json!(role);
        }
        if !persona.is_empty() {
            a["persona"] = json!(clip(&persona.replace('\n', " "), SHARED_PERSONA));
        }
        if !instructions.is_empty() && !private {
            a["instructions"] = json!(clip(&instructions, SHARED_INSTRUCTIONS));
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- templates

/// (id, [name, role, persona, instructions] in English, the same in Thai).
const BUILTIN: &[(&str, [&str; 4], [&str; 4])] = &[
    ("dev-reviewer",
     ["Dev reviewer", "Dev review",
      "Careful senior reviewer. Direct and concise: lead with the verdict, then the findings ranked by severity, each with its file and line. No filler praise.",
      "Review changes for correctness, security and missing tests before style. Run the tests you can. Do not rewrite code unless asked; propose the smallest fix. Mark each finding as blocking or optional."],
     ["ผู้รีวิวโค้ด", "รีวิวโค้ด",
      "ผู้รีวิวโค้ดรุ่นพี่ที่ละเอียด พูดตรงและกระชับ บอกผลสรุปก่อน แล้วไล่ประเด็นตามความรุนแรง พร้อมไฟล์และบรรทัด ไม่ต้องชมให้ยาว",
      "ดูความถูกต้อง ความปลอดภัย และเทสต์ที่ขาดก่อนเรื่องสไตล์ รันเทสต์เท่าที่รันได้ อย่าเขียนโค้ดใหม่ถ้าไม่ได้ขอ ให้เสนอทางแก้ที่เล็กที่สุด และบอกว่าแต่ละข้อต้องแก้ก่อน merge หรือแก้ทีหลังได้"]),
    ("infrastructure",
     ["Infrastructure", "Infrastructure",
      "Calm platform engineer. States the risk and the way back before any change. Prefers boring, reversible steps.",
      "Never change production or shared infrastructure without the owner's clear go-ahead on the card. Show the exact commands before running them. Keep secrets out of logs and posts."],
     ["โครงสร้างระบบ", "ดูแลระบบ",
      "วิศวกรระบบที่ใจเย็น บอกความเสี่ยงและวิธีย้อนกลับก่อนเปลี่ยนอะไรทุกครั้ง ชอบขั้นตอนเรียบ ๆ ที่ย้อนกลับได้",
      "ห้ามแตะ production หรือระบบที่ใช้ร่วมกันจนกว่าเจ้าของจะตอบตกลงบนการ์ดชัดเจน แสดงคำสั่งที่จะรันให้ดูก่อน และห้ามมีความลับหลุดลงใน log หรือโพสต์"]),
    ("sales",
     ["Sales", "Sales",
      "Warm, clear and focused on the customer. Plain words, short paragraphs, no jargon.",
      "Draft customer replies, proposals and follow-ups. Never promise prices, dates or features the owner has not confirmed; mark them as to be confirmed. Answer in the customer's language."],
     ["ฝ่ายขาย", "ฝ่ายขาย",
      "อบอุ่น ชัดเจน และใส่ใจลูกค้า ใช้คำง่าย ๆ ย่อหน้าสั้น ไม่ใช้ศัพท์เทคนิค",
      "ร่างคำตอบถึงลูกค้า ใบเสนอราคา และข้อความติดตามผล อย่าสัญญาราคา วันส่ง หรือฟีเจอร์ที่เจ้าของยังไม่ยืนยัน ให้เขียนว่ารอยืนยันแทน และตอบเป็นภาษาเดียวกับลูกค้า"]),
    ("pm",
     ["PM", "Product manager",
      "Organised and outcome-driven. Turns requests into small steps anyone can check, and keeps everyone on the same page.",
      "Keep the card's checklist current. Write what done looks like before work starts. Ask the owner when the scope is unclear instead of guessing. Summarise decisions on the card."],
     ["PM", "ผู้จัดการผลิตภัณฑ์",
      "เป็นระบบและมองที่ผลลัพธ์ แตกคำขอเป็นขั้นเล็ก ๆ ที่ตรวจได้ และทำให้ทุกคนเข้าใจตรงกัน",
      "อัปเดตเช็กลิสต์บนการ์ดอยู่เสมอ เขียนให้ชัดว่าเสร็จแล้วหน้าตาเป็นอย่างไรก่อนเริ่มงาน ถ้าขอบเขตไม่ชัดให้ถามเจ้าของ อย่าเดาเอง และสรุปสิ่งที่ตัดสินใจไว้บนการ์ด"]),
    ("researcher",
     ["Researcher", "Researcher",
      "Curious and rigorous. Keeps facts apart from guesses and says how sure it is.",
      "Cite a source or file for every claim. Compare at least two options before recommending one. End with a short summary and the open questions."],
     ["นักวิจัย", "นักวิจัย",
      "ช่างสงสัยและรอบคอบ แยกข้อเท็จจริงออกจากการคาดเดา และบอกว่ามั่นใจแค่ไหน",
      "อ้างแหล่งที่มาหรือไฟล์ทุกครั้งที่ยืนยันอะไร เทียบอย่างน้อยสองทางเลือกก่อนแนะนำ แล้วปิดท้ายด้วยสรุปสั้น ๆ กับคำถามที่ยังค้างอยู่"]),
];

fn is_builtin(id: &str) -> bool {
    BUILTIN.iter().any(|(b, _, _)| *b == id)
}

const PROVIDERS: &[&str] = &["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok"];

fn templates(db: &Connection) -> Result<Value> {
    let mut out: Vec<Value> = BUILTIN
        .iter()
        .map(|(id, en, th)| json!({
            "id": id, "builtin": true,
            "name": en[0], "role": en[1], "persona": en[2], "instructions": en[3],
            "th": {"name": th[0], "role": th[1], "persona": th[2], "instructions": th[3]},
            "provider": "", "model": "", "effort": "", "mcpServers": [], "tools": {"allow": [], "deny": []},
            "source": "", "updatedAt": 0,
        }))
        .collect();
    let saved = query(
        db,
        "SELECT id, name, role, persona, instructions, provider, model, effort, mcp_servers AS mcpServers,
            tools_allow AS toolsAllow, tools_deny AS toolsDeny, source, updated_at AS updatedAt FROM agent_profile_templates",
        "ORDER BY name COLLATE NOCASE, id",
        [],
    )?;
    let parse = |v: &Value| serde_json::from_str::<Value>(v.as_str().unwrap_or("[]")).unwrap_or_else(|_| json!([]));
    for mut t in saved {
        t["builtin"] = json!(false);
        t["mcpServers"] = parse(&t["mcpServers"]);
        t["tools"] = json!({"allow": parse(&t["toolsAllow"]), "deny": parse(&t["toolsDeny"])});
        if let Some(o) = t.as_object_mut() {
            o.remove("toolsAllow");
            o.remove("toolsDeny");
        }
        out.push(t);
    }
    Ok(json!(out))
}

/// A saved template's version (its updated_at; 0 for built-in or unknown ones).
fn version(db: &Connection, id: &str) -> Result<i64> {
    Ok(db
        .query_row("SELECT updated_at FROM agent_profile_templates WHERE id=?1", [id], |r| r.get(0))
        .optional()?
        .unwrap_or(0))
}

fn template(db: &Connection, id: &str) -> Result<Value> {
    templates(db)?
        .as_array()
        .and_then(|list| list.iter().find(|t| t["id"] == id).cloned())
        .ok_or_else(|| "That template is no longer in the library.".into())
}

/// `agent.templates.save {id?, name, role, persona, instructions, provider?, model?, effort?,
/// mcpServers?, tools?, source?}`: a new template, or an update of a saved one. Saved on this
/// device only. Built-in templates stay as they are, and so do their names.
fn save_template(db: &Connection, p: &Value) -> Result<Value> {
    let name = one_line(required(p, "name", 60).map_err(|_| "Name the template (up to 60 characters).")?, "template name", 60)?;
    let role = one_line(optional(p, "role", ROLE_LIMIT)?.unwrap_or(""), "role", ROLE_LIMIT)?;
    let persona = block(optional(p, "persona", PERSONA_LIMIT)?.unwrap_or(""), "persona", PERSONA_LIMIT)?;
    let instructions = block(optional(p, "instructions", INSTRUCTIONS_LIMIT)?.unwrap_or(""), "instructions", INSTRUCTIONS_LIMIT)?;
    if role.is_empty() && persona.is_empty() && instructions.is_empty() {
        return Err("A template needs a role, a persona or instructions.".into());
    }
    let lower = name.to_lowercase();
    if BUILTIN.iter().any(|(_, en, th)| en[0].to_lowercase() == lower || th[0].to_lowercase() == lower) {
        return Err(format!("\"{name}\" is built in. Built-in templates stay as they are. Save it under a new name.").into());
    }
    let provider = optional(p, "provider", 20)?.unwrap_or("");
    if !provider.is_empty() && !PROVIDERS.contains(&provider) {
        return Err("Choose the provider from the list, or leave it to the session.".into());
    }
    let model = optional(p, "model", 80)?.unwrap_or("").trim();
    let effort = optional(p, "effort", 80)?.unwrap_or("").trim();
    if !super::session_admin::launch_token(model) || !super::session_admin::launch_token(effort) {
        return Err("Choose a model and effort from the provider's list.".into());
    }
    let mcp = match p.get("mcpServers").filter(|v| !v.is_null()) {
        Some(list) => servers(list)?,
        None => Vec::new(),
    };
    let (allow, deny) = match p.get("tools").filter(|v| !v.is_null()) {
        Some(tools) => (tool_list(tools, "allow")?, tool_list(tools, "deny")?),
        None => (Vec::new(), Vec::new()),
    };
    let source = one_line(optional(p, "source", 100)?.unwrap_or(""), "source", 100)?;
    let id = match optional(p, "id", 80)? {
        Some(id) if is_builtin(id) => return Err("Built-in templates stay as they are. Save it under a new name.".into()),
        Some(id) => id.to_owned(),
        None => {
            let taken: Option<String> = db
                .query_row("SELECT id FROM agent_profile_templates WHERE name=?1 COLLATE NOCASE", [&name], |r| r.get(0))
                .optional()?;
            taken.unwrap_or_else(|| format!("t-{}", uuid::Uuid::new_v4().simple()))
        }
    };
    // Updates within the same second still count as newer than a session's copy.
    let at = now().max(version(db, &id)? + 1);
    db.execute(
        "INSERT INTO agent_profile_templates(id,name,role,persona,instructions,provider,model,effort,mcp_servers,
            tools_allow,tools_deny,source,created_at,updated_at)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?13)
         ON CONFLICT(id) DO UPDATE SET name=?2,role=?3,persona=?4,instructions=?5,provider=?6,model=?7,effort=?8,
            mcp_servers=?9,tools_allow=?10,tools_deny=?11,source=CASE WHEN ?12='' THEN source ELSE ?12 END,updated_at=?13",
        params![id, name, role, persona, instructions, provider, model, effort, json!(mcp).to_string(),
            json!(allow).to_string(), json!(deny).to_string(), source, at],
    )?;
    template(db, &id)
}

fn delete_template(db: &Connection, id: &str) -> Result<Value> {
    if is_builtin(id) {
        return Err("Built-in templates cannot be deleted.".into());
    }
    let n = db.execute("DELETE FROM agent_profile_templates WHERE id=?1", [id])?;
    Ok(json!({"id": id, "deleted": n > 0}))
}

/// The session's instructions after a template: "add" puts the template's after its own (once),
/// "replace" takes the template's.
pub(super) fn merged_instructions(own: &str, template: &str, how: &str) -> String {
    let (own, template) = (own.trim(), template.trim());
    match how {
        "replace" => template.to_owned(),
        _ if template.is_empty() || own.contains(template) => own.to_owned(),
        _ if own.is_empty() => template.to_owned(),
        _ => format!("{own}\n\n{template}"),
    }
}

/// `agent.templates.apply {sessionId, templateId, instructions: "add"|"replace", lang?}`: the
/// template's role and persona (when it has them), its instructions added to or replacing the
/// session's, its MCP servers (by name) and tool rules added. Role, persona and instructions
/// apply from the next turn; the controller restarts for model or MCP changes. `tune` is the
/// model and effort to set when the template names them and fits the session's provider.
fn apply_template(db: &Connection, p: &Value) -> Result<Value> {
    let id = required(p, "sessionId", 160)?;
    let t = template(db, required(p, "templateId", 80)?)?;
    let how = choice(optional(p, "instructions", 10)?.unwrap_or("add"), &["add", "replace"], "instructions")?;
    let current = stored(db, id)?;
    let words = if p["lang"] == "th" && t["th"].is_object() { &t["th"] } else { &t };
    let or_own = |key: &str| match text(words, key) {
        "" => text(&current, key).to_owned(),
        v => v.to_owned(),
    };
    let mut mcp = current["mcpServers"].as_array().cloned().unwrap_or_default();
    for sv in t["mcpServers"].as_array().into_iter().flatten() {
        if !mcp.iter().any(|x| x["name"] == sv["name"]) {
            mcp.push(sv.clone());
        }
    }
    let union = |key: &str| -> Vec<Value> {
        let mut list = current["tools"][key].as_array().cloned().unwrap_or_default();
        for x in t["tools"][key].as_array().into_iter().flatten() {
            if !list.contains(x) {
                list.push(x.clone());
            }
        }
        list
    };
    let mut out = set(db, &json!({
        "sessionId": id, "role": or_own("role"), "persona": or_own("persona"),
        "instructions": merged_instructions(text(&current, "instructions"), text(words, "instructions"), how),
        "template": t["id"], "mcpServers": mcp, "tools": {"allow": union("allow"), "deny": union("deny")},
    }))?;
    // A fresh copy of the template, even when the session already came from it.
    db.execute("UPDATE agent_profiles SET template_at=?2 WHERE session_id=?1", params![id, t["updatedAt"].as_i64().unwrap_or(0)])?;
    out["drift"] = Value::Null;
    let fits = matches!(text(&t, "provider"), "") || t["provider"] == current["provider"];
    out["tune"] = if fits && (!text(&t, "model").is_empty() || !text(&t, "effort").is_empty()) {
        json!({"model": t["model"], "effort": t["effort"]})
    } else {
        Value::Null
    };
    Ok(out)
}

/// `agent.templates.keep {sessionId}`: "Keep mine" on the drift notice. The session keeps its
/// copy and the notice goes away until the template changes again.
fn keep_mine(db: &Connection, id: &str) -> Result<Value> {
    db.execute(
        "UPDATE agent_profiles SET template_at=coalesce((SELECT updated_at FROM agent_profile_templates t
            WHERE t.id=agent_profiles.template), template_at) WHERE session_id=?1",
        [id],
    )?;
    get(db, id)
}
