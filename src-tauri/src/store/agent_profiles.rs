//! Agent profiles: per session, the owner's role, persona, custom instructions, tool policy and
//! MCP servers (`agent.profile.get/set`, `agent.templates.list/save/delete`), the fenced owner
//! block agents read (`agent.profile.brief`), and the launch data with this device's secrets
//! resolved (`agent.profile.launch`, Rust callers only: the desktop dispatch never routes it).
//! Launch mechanisms per provider: crate::agent_launch.
use super::{by_id, now, optional, query, required, Result, SESSIONS};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(include_str!("agent_profiles.sql"))?;
    let has_auth = db
        .prepare("PRAGMA table_info(agent_profiles)")?
        .query_map([], |row| row.get::<_, String>(1))?
        .filter_map(std::result::Result::ok)
        .any(|name| name == "auth_secret");
    if !has_auth {
        db.execute("ALTER TABLE agent_profiles ADD COLUMN auth_secret TEXT NOT NULL DEFAULT ''", [])?;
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
            mcp_exclusive AS mcpExclusive, auth_secret AS authSecret, updated_at AS updatedAt FROM agent_profiles",
        "WHERE session_id=?1",
        [id],
    )?
    .pop();
    let parse = |v: &Value| serde_json::from_str::<Value>(v.as_str().unwrap_or("[]")).unwrap_or_else(|_| json!([]));
    Ok(match row {
        Some(r) => json!({
            "sessionId": id, "provider": session["provider"], "mode": session["mode"],
            "workspaceId": session["workspaceId"],
            "role": r["role"], "persona": r["persona"], "instructions": r["instructions"],
            "instructionsPrivate": r["instructionsPrivate"].as_i64().unwrap_or(0) != 0,
            "template": r["template"],
            "tools": {"allow": parse(&r["toolsAllow"]), "deny": parse(&r["toolsDeny"])},
            "mcpServers": parse(&r["mcpServers"]),
            "mcpExclusive": r["mcpExclusive"].as_i64().unwrap_or(0) != 0,
            "auth": auth(r["authSecret"].as_str().unwrap_or(""), session["provider"].as_str().unwrap_or("")),
            "updatedAt": r["updatedAt"],
        }),
        None => json!({
            "sessionId": id, "provider": session["provider"], "mode": session["mode"],
            "workspaceId": session["workspaceId"],
            "role": "", "persona": "", "instructions": "", "instructionsPrivate": false, "template": "",
            "tools": {"allow": [], "deny": []}, "mcpServers": [], "mcpExclusive": false,
            "auth": auth("", session["provider"].as_str().unwrap_or("")), "updatedAt": 0,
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
            "SELECT space_id FROM local_spaces WHERE workspace_id=?1 ORDER BY onboarded_at LIMIT 1",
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
        .chain(out["auth"]["secret"].as_str().map(str::to_owned))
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
    Ok(out)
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
/// tools?: {allow, deny}, mcpServers?, mcpExclusive?}`: omitted fields keep their value.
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
    let auth_secret = match p.get("auth").filter(|v| !v.is_null()) {
        Some(a) if text(a, "mode") == "apiKey" => {
            let key = text(a, "secret").trim();
            if !secret_key(key) {
                return Err("Pick the API key from this device's secrets.".into());
            }
            let provider = text(&current, "provider");
            if crate::agent_launch::api_key_vars(provider).is_empty() {
                return Err(format!("API key sign-in is not supported by {provider}. It keeps its own login.").into());
            }
            key.to_owned()
        }
        Some(a) if matches!(text(a, "mode"), "" | "subscription") => String::new(),
        Some(_) => return Err("Sign-in is a subscription or an API key.".into()),
        None => current["auth"]["secret"].as_str().unwrap_or("").to_owned(),
    };
    db.execute(
        "INSERT INTO agent_profiles(session_id,role,persona,instructions,instructions_private,template,
            tools_allow,tools_deny,mcp_servers,mcp_exclusive,updated_at,auth_secret)
         VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)
         ON CONFLICT(session_id) DO UPDATE SET role=?2,persona=?3,instructions=?4,instructions_private=?5,
            template=?6,tools_allow=?7,tools_deny=?8,mcp_servers=?9,mcp_exclusive=?10,updated_at=?11,auth_secret=?12",
        params![
            id, role, persona, instructions, private, template,
            json!(allow).to_string(), json!(deny).to_string(), json!(mcp).to_string(), exclusive, now(), auth_secret
        ],
    )?;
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
    if let Some(key) = row["auth"]["secret"].as_str() {
        match secret(key)? {
            Some(value) => api_key = json!({"secret": key, "value": value}),
            None => warnings.push(format!(
                "API key sign-in: the secret {key} is not saved on this device, so the agent uses its own login this time."
            )),
        }
    }
    Ok(json!({
        "role": row["role"], "persona": row["persona"], "instructions": row["instructions"],
        "allow": row["tools"]["allow"], "deny": row["tools"]["deny"], "exclusive": row["mcpExclusive"],
        "servers": resolved, "warnings": warnings, "apiKey": api_key,
    }))
}

/// Snapshot sessions carry their role (badges in chips, @mentions, members) and whether a
/// profile is set.
pub(super) fn annotate(db: &Connection, sessions: &mut Value) -> Result<()> {
    let Some(list) = sessions.as_array_mut() else { return Ok(()) };
    let mut stmt = db.prepare_cached(
        "SELECT session_id, role, persona<>'' OR instructions<>'' OR mcp_servers<>'[]'
            OR tools_allow<>'[]' OR tools_deny<>'[]' OR auth_secret<>'', auth_secret FROM agent_profiles",
    )?;
    type Row = (String, bool, String);
    let rows: std::collections::HashMap<String, Row> = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get::<_, String>(1)?, r.get::<_, bool>(2)?, r.get::<_, String>(3)?))))?
        .collect::<rusqlite::Result<_>>()?;
    for s in list {
        if let Some((role, more, key)) = s["id"].as_str().and_then(|id| rows.get(id)) {
            if !role.is_empty() {
                s["role"] = json!(role);
            }
            if !key.is_empty() {
                // The secret's name only: which billing this agent uses.
                s["authKey"] = json!(key);
            }
            s["hasProfile"] = json!(!role.is_empty() || *more);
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

fn templates(db: &Connection) -> Result<Value> {
    let mut out: Vec<Value> = BUILTIN
        .iter()
        .map(|(id, en, th)| json!({
            "id": id, "builtin": true,
            "name": en[0], "role": en[1], "persona": en[2], "instructions": en[3],
            "th": {"name": th[0], "role": th[1], "persona": th[2], "instructions": th[3]},
        }))
        .collect();
    let saved = query(
        db,
        "SELECT id, name, role, persona, instructions, updated_at AS updatedAt FROM agent_profile_templates",
        "ORDER BY name COLLATE NOCASE, id",
        [],
    )?;
    for mut t in saved {
        t["builtin"] = json!(false);
        out.push(t);
    }
    Ok(json!(out))
}

/// `agent.templates.save {id?, name, role, persona, instructions}`: a new template, or an update
/// of a saved one. Built-in templates stay as they are.
fn save_template(db: &Connection, p: &Value) -> Result<Value> {
    let name = one_line(required(p, "name", 60).map_err(|_| "Name the template (up to 60 characters).")?, "template name", 60)?;
    let role = one_line(optional(p, "role", ROLE_LIMIT)?.unwrap_or(""), "role", ROLE_LIMIT)?;
    let persona = block(optional(p, "persona", PERSONA_LIMIT)?.unwrap_or(""), "persona", PERSONA_LIMIT)?;
    let instructions = block(optional(p, "instructions", INSTRUCTIONS_LIMIT)?.unwrap_or(""), "instructions", INSTRUCTIONS_LIMIT)?;
    if role.is_empty() && persona.is_empty() && instructions.is_empty() {
        return Err("A template needs a role, a persona or instructions.".into());
    }
    let id = match optional(p, "id", 80)? {
        Some(id) if BUILTIN.iter().any(|(b, _, _)| *b == id) => {
            return Err("Built-in templates stay as they are. Save it under a new name.".into())
        }
        Some(id) => id.to_owned(),
        None => {
            let taken: Option<String> = db
                .query_row("SELECT id FROM agent_profile_templates WHERE name=?1 COLLATE NOCASE", [&name], |r| r.get(0))
                .optional()?;
            taken.unwrap_or_else(|| format!("t-{}", uuid::Uuid::new_v4().simple()))
        }
    };
    let at = now();
    db.execute(
        "INSERT INTO agent_profile_templates(id,name,role,persona,instructions,created_at,updated_at)
         VALUES(?1,?2,?3,?4,?5,?6,?6)
         ON CONFLICT(id) DO UPDATE SET name=?2,role=?3,persona=?4,instructions=?5,updated_at=?6",
        params![id, name, role, persona, instructions, at],
    )?;
    Ok(json!({"id": id, "builtin": false, "name": name, "role": role, "persona": persona,
        "instructions": instructions, "updatedAt": at}))
}

fn delete_template(db: &Connection, id: &str) -> Result<Value> {
    if BUILTIN.iter().any(|(b, _, _)| *b == id) {
        return Err("Built-in templates cannot be deleted.".into());
    }
    let n = db.execute("DELETE FROM agent_profile_templates WHERE id=?1", [id])?;
    Ok(json!({"id": id, "deleted": n > 0}))
}
