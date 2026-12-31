//! Agent profiles on the desktop side: the `agent.*` operations the UI sends, and how a launch
//! or a prompt Century builds picks up a session's profile (crate::agent_launch, store
//! agent_profiles.rs). Secrets are resolved here, in Rust, and go only into the 0600 session
//! files or a child process environment.
use super::{field, is_in_app, pick, Controller, Reply};
use crate::agent_launch::{self, Prepared, Profile};
use crate::runtime::RunEvent;
use serde_json::{json, Value};
use std::time::Duration;

/// `-c` overrides and the environment for a managed Codex run.
pub(super) type CodexLaunch = (Vec<String>, Vec<(String, String)>);

/// What the agent's log says about a key that did not check out. It starts anyway.
pub(super) fn key_warning(status: &str) -> Option<&'static str> {
    Some(match status {
        "ok" => return None,
        "refused" => "The provider refused the saved key. Starting the agent anyway.",
        "offline" => "Could not reach the provider to check the key. Starting the agent anyway.",
        "conflict" => "This key is also used for another provider. Give each its own key. Starting the agent anyway.",
        _ => "Could not verify the saved key. Starting the agent anyway.",
    })
}

impl Controller {
    /// `agent.profile.get/set` (with `autostart`), `agent.templates.list/save/delete/apply/keep`,
    /// `agent.mcp.check`.
    pub(super) fn profile_op(&self, op: &str, p: &Value) -> Reply {
        match op {
            "agent.profile.get" => {
                let mut out = self.store.apply(op, pick(p, &["sessionId"]))?;
                out["autostart"] = self.store.apply("agent.autostart.get", pick(p, &["sessionId"]))?;
                Ok(out)
            }
            // The agy CLI accounts of AGY Swap (crate::agy_accounts).
            "agent.agyAccounts" => Ok(crate::agy_accounts::list()),
            "agent.templates.list" => self.store.apply(op, json!({})),
            "agent.templates.save" | "agent.templates.delete" => {
                let out = self.store.apply(op, pick(p, &["id", "name", "role", "persona", "instructions", "provider",
                    "model", "effort", "mcpServers", "tools", "source"]))?;
                (self.changed)();
                Ok(out)
            }
            "agent.templates.keep" => {
                let id = field(p, "sessionId")?;
                self.store.require_local_agent(id)?;
                let out = self.store.apply(op, pick(p, &["sessionId"]))?;
                (self.changed)();
                Ok(out)
            }
            // Apply a library template to a session (Batch 1 S4): same timing as a profile save.
            "agent.templates.apply" => {
                let id = field(p, "sessionId")?;
                self.store.require_local_agent(id)?;
                let session = self.store.apply("session.get", json!({"sessionId": id}))?;
                let mut out = self.store.apply(op, pick(p, &["sessionId", "templateId", "instructions", "lang"]))?;
                if let Some(tune) = out["tune"].as_object().cloned() {
                    let model = tune.get("model").and_then(Value::as_str).unwrap_or("");
                    let effort = tune.get("effort").and_then(Value::as_str).unwrap_or("");
                    // An empty part keeps the session's own (the template leaves it to the session).
                    let model = if model.is_empty() { session["model"].as_str().unwrap_or("") } else { model };
                    let effort = if effort.is_empty() { session["effort"].as_str().unwrap_or("") } else { effort };
                    if model != session["model"].as_str().unwrap_or("") || effort != session["effort"].as_str().unwrap_or("") {
                        // The profile part is saved either way; a model the CLI does not offer is reported.
                        match super::models::check(field(&session, "provider")?, model, effort) {
                            Ok(()) => {
                                self.store.apply("session.configure", json!({"sessionId": id, "model": model, "effort": effort}))?;
                            }
                            Err(e) => out["tuneError"] = json!(e),
                        }
                    }
                }
                let _ = self.store.apply("log.add", json!({"sessionId": id, "runId": session["runId"], "role": "system",
                    "body": "Agent profile saved. It applies from the next turn; MCP servers and tool rules apply when the agent restarts."}));
                if p["restart"].as_bool().unwrap_or(false) && is_in_app(&session) {
                    self.terminals.close_key(&format!("session:{id}"));
                    self.open_in_app(id, None)?;
                }
                (self.changed)();
                Ok(out)
            }
            "agent.api.test" => {
                let id = field(p, "sessionId")?;
                self.store.require_local_agent(id)?;
                let profile = self.store.apply("agent.profile.get", json!({"sessionId":id}))?;
                let provider = field(&profile, "provider")?;
                let login = &p["auth"];
                let api = super::models::custom(provider, login)?;
                let name = login["secret"].as_str().unwrap_or("");
                let secret = if name.is_empty() { Value::Null } else {
                    if !profile["secretKeys"].as_array().is_some_and(|keys| keys.iter().any(|k|k==name)) {
                        return Err("Choose a saved key for this server.".into());
                    }
                    self.store.key_fits_own_server(field(&profile, "spaceId")?, name, id)?;
                    self.store.team("space-secret-get", &json!({"spaceId":profile["spaceId"],"keyName":name}))
                        .map_err(|_| "Choose a saved key for this server.")?
                };
                Ok(json!({"outcome":crate::custom_api::test(provider,&api,secret["value"].as_str())}))
            }
            "agent.profile.set" => {
                let id = field(p, "sessionId")?;
                self.store.require_local_agent(id)?;
                if p["auth"]["mode"] == "custom" {
                    let session = self.store.apply("session.get", json!({"sessionId": id}))?;
                    super::models::custom(field(&session, "provider")?, &p["auth"])?;
                }
                let mut out = self.store.apply(
                    op,
                    pick(p, &["sessionId", "role", "persona", "instructions", "instructionsPrivate", "template",
                        "tools", "mcpServers", "mcpExclusive", "auth", "agyAccount"]),
                )?;
                // "Start automatically when Century opens" (controller/autostart.rs).
                out["autostart"] = match p["autostart"].as_bool() {
                    Some(enabled) => self.store.apply("agent.autostart.set", json!({"sessionId": id, "enabled": enabled}))?,
                    None => self.store.apply("agent.autostart.get", json!({"sessionId": id}))?,
                };
                let session = self.store.apply("session.get", json!({"sessionId": id}))?;
                let _ = self.store.apply("log.add", json!({"sessionId": id, "runId": session["runId"], "role": "system",
                    "body": "Agent profile saved. It applies from the next turn; MCP servers and tool rules apply when the agent restarts."}));
                // Century's terminal restarts the agent with its new profile when asked.
                if p["restart"].as_bool().unwrap_or(false) && is_in_app(&session) {
                    self.terminals.close_key(&format!("session:{id}"));
                    self.open_in_app(id, None)?;
                }
                (self.changed)();
                Ok(out)
            }
            "agent.mcp.check" => {
                let id = field(p, "sessionId")?;
                self.store.require_local_agent(id)?;
                let name = field(p, "name")?;
                let raw = self.store.apply("agent.profile.launch", json!({"sessionId": id}))?;
                let profile = Profile::from_value(&raw);
                let Some(server) = profile.servers.iter().find(|s| s.name == name) else {
                    let why = profile.warnings.iter().find(|w| w.contains(&format!("server {name} ")));
                    return Ok(json!({"ok": false, "message": why.cloned().unwrap_or_else(|| format!("Save the profile with {name} first."))}));
                };
                let session = self.store.apply("session.get", json!({"sessionId": id}))?;
                let cwd = self.session_cwd(&session).unwrap_or_else(|_| std::env::temp_dir());
                Ok(agent_launch::check_server(server, &cwd, Duration::from_secs(12)))
            }
            _ => Err("Unknown agent profile action.".into()),
        }
    }

    fn launch_profile(&self, id: &str) -> Result<Profile, String> {
        let raw = self.store.apply("agent.profile.launch", json!({"sessionId": id}))?;
        let mut profile = Profile::from_value(&raw);
        if profile.custom.is_some() { return Ok(profile); }
        if let (Some((name, key)), Some(space), Some(provider)) = (
            &profile.api_key, raw["spaceId"].as_str(), raw["provider"].as_str(),
        ) {
            self.store.key_fits_provider(space, name)?;
            let status = self.store.check_saved_key(space, name, Some((provider, key)));
            profile.warnings.extend(key_warning(status).map(str::to_owned));
        }
        Ok(profile)
    }

    fn note(&self, id: &str, run: &str, notes: &[String]) {
        for body in notes {
            (self.sink(id, run))(RunEvent::Text { role: "system".into(), body: body.clone() });
        }
    }

    /// A terminal agent's profile pieces (system prompt file, MCP / tool flags, pointer).
    pub(super) fn terminal_profile(&self, id: &str, run: &str) -> Result<Option<Prepared>, String> {
        let session = self.store.apply("session.get", json!({"sessionId": id}))?;
        self.prepared(id, run, field(&session, "provider")?, &self.launch_profile(id)?)
    }

    pub(super) fn prepared(&self, id: &str, run: &str, provider: &str, profile: &Profile) -> Result<Option<Prepared>, String> {
        let mut prepared = agent_launch::prepare(&self.db, id, provider, profile, crate::native_console::board_guide())?;
        // Claude Code asks Century too: permission prompts and questions also appear in the
        // agent's conversation (crate::prompts). The terminal dialog stays as it was.
        let mut bridged = false;
        if provider == "Claude" {
            match super::board::cli_path().and_then(|board| agent_launch::claude_prompt_settings(&self.db, id, &board)) {
                Ok(arg) => {
                    prepared.args.push(arg);
                    bridged = true;
                }
                Err(e) => prepared.notes.push(format!("Permission prompts stay in the terminal only: {e}")),
            }
        }
        // Context care: restarted with a summary (the owner's click), the kickoff says to read it first.
        prepared.handoff = self
            .store
            .apply("context.handoff.get", json!({"sessionId": id}))
            .is_ok_and(|h| h["pending"] == true);
        self.note(id, run, &prepared.notes);
        Ok((!profile.is_empty() || bridged || prepared.handoff).then_some(prepared))
    }

    /// Managed Codex: `-c mcp_servers.*` overrides and the environment that carries their secrets.
    pub(super) fn codex_profile(&self, id: &str, run: &str) -> Result<CodexLaunch, String> {
        let profile = self.launch_profile(id)?;
        let mut notes = profile.warnings.clone();
        if !profile.allow.is_empty() || !profile.deny.is_empty() {
            notes.push("Tool policy not supported by Codex: Codex has no per-session tool allow list.".into());
        }
        self.note(id, run, &notes);
        let (mut args, mut env) = agent_launch::codex_overrides(&profile);
        if profile.custom.is_some() {
            crate::custom_api::codex(&profile, &mut args, &mut env);
        } else {
            env.extend(agent_launch::api_key_env("Codex", &profile));
        }
        Ok((args, env))
    }

    /// The fenced owner block, put before a prompt Century builds for this session.
    pub(super) fn with_owner(&self, session_id: &str, text: String) -> String {
        owner_prefix(&self.store, session_id, text)
    }
}

/// Shared with the board worker: `<owner block>\n\n<text>`, or the text unchanged.
pub(super) fn owner_prefix(store: &crate::store::Store, session_id: &str, text: String) -> String {
    match store.apply("agent.profile.brief", json!({"sessionId": session_id})) {
        Ok(Value::String(block)) => format!("{block}\n\n{text}"),
        _ => text,
    }
}
