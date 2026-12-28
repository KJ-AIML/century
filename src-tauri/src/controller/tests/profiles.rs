//! Agent profiles through the desktop controller: the `agent.*` actions, the owner block in the
//! guide and the task brief, the launch pieces each provider gets, Check, and cleanup.
use super::*;

struct Rig {
    _folder: tempfile::TempDir,
    #[cfg_attr(not(unix), allow(dead_code))]
    db: PathBuf,
    store: Store,
    controller: Controller,
    ws: Value,
}

fn rig() -> Rig {
    let folder = tempfile::tempdir().unwrap();
    let db = folder.path().join("board.sqlite3");
    let store = Store::open(&db).unwrap();
    let ws = store.apply("workspace.create", json!({"name": "Crew", "path": folder.path()})).unwrap();
    let controller = Controller::new(store.clone(), db.clone(), Arc::new(|| {})).unwrap();
    Rig { _folder: folder, db, store, controller, ws }
}

impl Rig {
    fn agent(&self, provider: &str, name: &str) -> Value {
        let mode = if provider == "Codex" { "managed" } else { "linked" };
        self.store
            .apply("session.create", json!({"workspaceId": self.ws["id"], "provider": provider, "mode": mode,
                "name": name, "locator": format!("{provider} terminal")}))
            .unwrap()
    }
    fn set(&self, id: &Value, profile: Value) -> Value {
        let mut p = profile;
        p["sessionId"] = id.clone();
        self.controller.dispatch("agent.profile.set", p).unwrap()
    }
}

#[test]
fn profile_actions_round_trip_and_badge_the_session() {
    let r = rig();
    let cal = r.agent("Claude", "Cal");
    let saved = r.set(&cal["id"], json!({"role": "Dev review", "persona": "Terse.", "restart": true}));
    assert_eq!(saved["role"], "Dev review");
    assert_eq!(r.controller.dispatch("agent.profile.get", json!({"sessionId": cal["id"]})).unwrap()["persona"], "Terse.");
    let snap = r.controller.dispatch("snapshot", json!({})).unwrap();
    let row = snap["sessions"].as_array().unwrap().iter().find(|s| s["id"] == cal["id"]).unwrap();
    assert_eq!(row["role"], "Dev review");
    let logs = r.store.apply("session.logs", json!({"sessionId": cal["id"]})).unwrap().to_string();
    assert!(logs.contains("applies from the next turn"), "{logs}");
    let list = r.controller.dispatch("agent.templates.list", json!({})).unwrap();
    assert_eq!(list.as_array().unwrap().len(), 5);
    assert!(r.controller.dispatch("agent.profile.launch", json!({"sessionId": cal["id"]})).is_err(),
        "the launch data (with secrets) is never a desktop action");
}

#[test]
fn the_guide_and_the_task_brief_lead_with_the_owner_block() {
    let r = rig();
    let codex = r.agent("Codex", "Molt");
    let id = codex["id"].as_str().unwrap();
    // No profile, no cards: no context at all (unchanged behaviour).
    assert!(r.controller.session_guide(&codex, None).unwrap().is_none());
    r.set(&codex["id"], json!({"role": "Researcher", "instructions": "Cite files."}));
    let only = r.controller.session_guide(&codex, None).unwrap().unwrap();
    assert!(only.starts_with("Owner profile for this session.") && only.ends_with("</century-owner-profile>"), "{only}");

    let task = r.store.apply("task.create", json!({"workspaceId": r.ws["id"], "title": "Survey", "participantIds": [id]})).unwrap();
    let guide = r.controller.session_guide(&codex, None).unwrap().unwrap();
    let owner = guide.find("<century-owner-profile>").unwrap();
    let board = guide.find("Century workspace context").unwrap();
    assert!(owner < board, "{guide}");
    assert!(guide.contains("Role: Researcher") && guide.contains("Cite files."));

    let brief = r.controller.dispatch("board.taskBrief", json!({"taskId": task["id"], "sessionId": id})).unwrap();
    let brief = brief["brief"].as_str().unwrap();
    assert!(brief.starts_with("Owner profile for this session."), "{brief}");
    assert!(brief.contains("# Century Task Brief: Survey"));
    let plain = r.controller.dispatch("board.taskBrief", json!({"taskId": task["id"]})).unwrap();
    assert!(plain["brief"].as_str().unwrap().starts_with("# Century Task Brief"));
}

#[cfg(unix)]
#[test]
fn terminal_launches_get_each_providers_profile_mechanism() {
    use crate::native_console::{launch_argv_with, Tuning};
    let r = rig();
    let cal = r.agent("Claude", "Cal");
    let (id, run) = (cal["id"].as_str().unwrap(), cal["runId"].as_str().unwrap());
    // Without a profile only the request bridge is added: Claude's permission prompts and
    // questions also go to Century (a private settings file with the PermissionRequest hook).
    let bare = r.controller.terminal_profile(id, run).unwrap().unwrap();
    assert!(bare.system_file.is_none());
    assert_eq!(bare.args.len(), 1);
    assert!(bare.args[0].starts_with("--settings=") && bare.args[0].ends_with("claude-settings.json"));
    let argv = launch_argv_with(Path::new("/usr/local/bin/claude"), false, &Tuning::default(), Some(&bare), None).unwrap();
    assert_eq!(argv[0], "--append-system-prompt");
    assert_eq!(argv[2], bare.args[0]);
    let hook: Value = serde_json::from_str(&std::fs::read_to_string(bare.args[0].trim_start_matches("--settings=")).unwrap()).unwrap();
    assert!(hook["hooks"]["PermissionRequest"][0]["hooks"][0]["command"].as_str().unwrap().ends_with("century-board\" prompt-hook"));
    // Other providers still get nothing without a profile.
    let pi = r.agent("Pi", "Pia");
    assert!(r.controller.terminal_profile(pi["id"].as_str().unwrap(), pi["runId"].as_str().unwrap()).unwrap().is_none());
    r.store.team("space-bind-save", &json!({"spaceId": "sp", "slug": "crew", "name": "Crew",
        "workspaceId": r.ws["id"], "localWsPath": "/tmp"})).unwrap();
    r.store.team("space-secret-set", &json!({"spaceId": "sp", "keyName": "GH_PAT", "value": "ghp_launch_secret"})).unwrap();
    r.set(&cal["id"], json!({"role": "Infrastructure", "persona": "Calm.",
        "tools": {"allow": ["Read"], "deny": ["WebFetch"]},
        "mcpServers": [
            {"name": "github", "command": "npx", "args": ["-y", "server-github"], "env": [{"var": "GITHUB_TOKEN", "secret": "GH_PAT"}]},
            {"name": "jira", "command": "jira-mcp", "env": [{"var": "JIRA_TOKEN", "secret": "MISSING"}]}]}));
    let prepared = r.controller.terminal_profile(id, run).unwrap().unwrap();
    let argv = launch_argv_with(Path::new("/usr/local/bin/claude"), true, &Tuning::default(), Some(&prepared), None).unwrap();
    assert_eq!(argv[0], "--append-system-prompt-file");
    let system = std::fs::read_to_string(&argv[1]).unwrap();
    assert!(system.contains("century-board inbox") && system.contains("Role: Infrastructure"));
    assert!(argv[2].starts_with("--mcp-config=") && argv[2].ends_with("mcp.json"));
    assert_eq!(&argv[3..5], &["--allowedTools=Read".to_owned(), "--disallowedTools=WebFetch".to_owned()]);
    assert!(argv.last().unwrap().contains("on call for your task board"));
    assert!(!argv.iter().any(|a| a.contains("ghp_launch_secret") || a.contains("Calm.")), "no secret or owner prose in argv");
    let mcp = std::fs::read_to_string(argv[2].trim_start_matches("--mcp-config=")).unwrap();
    assert!(mcp.contains("ghp_launch_secret") && !mcp.contains("jira"), "{mcp}");
    let logs = r.store.apply("session.logs", json!({"sessionId": id})).unwrap().to_string();
    assert!(logs.contains("MCP server jira was left out: the secret MISSING"), "{logs}");
    assert!(!logs.contains("ghp_launch_secret"));

    let grok = r.agent("Grok", "Gus");
    r.set(&grok["id"], json!({"role": "Sales", "mcpServers": [{"name": "x", "command": "x"}]}));
    let gp = r.controller.terminal_profile(grok["id"].as_str().unwrap(), grok["runId"].as_str().unwrap()).unwrap().unwrap();
    let gargv = launch_argv_with(Path::new("/usr/local/bin/grok"), true, &Tuning::default(), Some(&gp), None).unwrap();
    assert_eq!(&gargv[..2], &["--rules".to_owned(), crate::agent_launch::POINTER.to_owned()]);
    assert!(gargv.last().unwrap().contains(crate::agent_launch::POINTER));
    let glogs = r.store.apply("session.logs", json!({"sessionId": grok["id"]})).unwrap().to_string();
    assert!(glogs.contains("MCP servers not supported by Grok"), "{glogs}");

    // Deleting the session removes its profile files.
    let dir = crate::agent_launch::state_dir(&r.db, id).unwrap();
    assert!(dir.join("mcp.json").exists());
    r.controller.dispatch("session.delete", json!({"sessionId": id})).unwrap();
    assert!(!dir.exists());
}

#[test]
fn managed_codex_gets_mcp_overrides_and_secret_env_only() {
    let r = rig();
    let codex = r.agent("Codex", "Molt");
    r.store.team("space-bind-save", &json!({"spaceId": "sp", "slug": "crew", "name": "Crew",
        "workspaceId": r.ws["id"], "localWsPath": "/tmp"})).unwrap();
    r.store.team("space-secret-set", &json!({"spaceId": "sp", "keyName": "GH_PAT", "value": "ghp_codex_secret"})).unwrap();
    r.set(&codex["id"], json!({"tools": {"allow": ["Read"]},
        "mcpServers": [{"name": "github", "command": "npx", "env": [{"var": "GITHUB_TOKEN", "secret": "GH_PAT"}]}]}));
    let (args, env) = r.controller.codex_profile(codex["id"].as_str().unwrap(), codex["runId"].as_str().unwrap()).unwrap();
    assert!(args.contains(&r#"mcp_servers.github.env_vars=["GITHUB_TOKEN"]"#.to_owned()), "{args:?}");
    assert!(!args.join(" ").contains("ghp_codex_secret"));
    assert_eq!(env, vec![("GITHUB_TOKEN".to_owned(), "ghp_codex_secret".to_owned())]);
    let logs = r.store.apply("session.logs", json!({"sessionId": codex["id"]})).unwrap().to_string();
    assert!(logs.contains("Tool policy not supported by Codex"), "{logs}");
    // API key sign-in: the key reaches the app-server environment, never its arguments or logs.
    r.store.team("space-secret-set", &json!({"spaceId": "sp", "keyName": "OPENAI_KEY", "value": "sk-codex-key-1"})).unwrap();
    r.set(&codex["id"], json!({"auth": {"mode": "apiKey", "secret": "OPENAI_KEY"}}));
    let (args, env) = r.controller.codex_profile(codex["id"].as_str().unwrap(), codex["runId"].as_str().unwrap()).unwrap();
    assert!(env.contains(&("CODEX_API_KEY".to_owned(), "sk-codex-key-1".to_owned())));
    assert!(env.contains(&("OPENAI_API_KEY".to_owned(), "sk-codex-key-1".to_owned())));
    assert!(!args.join(" ").contains("sk-codex-key-1"));
    let logs = r.store.apply("session.logs", json!({"sessionId": codex["id"]})).unwrap().to_string();
    assert!(!logs.contains("sk-codex-key-1"));
    assert!(logs.contains("Could not reach the provider"), "offline check warns without blocking launch");
    let list = r.store.team("space-secret-list", &json!({"spaceId":"sp"})).unwrap();
    assert!(list["keys"][0]["check"].is_null());
    assert_eq!(list["keys"][1]["check"]["agents"],json!(["Molt"]));
    assert_eq!(list["keys"][1]["check"]["outcome"],"offline");
    assert!(!list.to_string().contains("sk-codex-key-1"));
}

#[cfg(unix)]
#[test]
fn check_starts_the_saved_server_with_its_secret() {
    let r = rig();
    let cal = r.agent("Claude", "Cal");
    let script = r.db.with_file_name("fake-mcp.cjs");
    std::fs::write(&script, "process.stdin.on('data', (d) => { const q = JSON.parse(String(d).split('\\n')[0]);\n\
        process.stdout.write(JSON.stringify(process.env.TOKEN === 'mcp-check-secret'\n\
          ? {jsonrpc:'2.0', id:q.id, result:{serverInfo:{name:'checker'}}} : {jsonrpc:'2.0', id:q.id, error:{code:1}}) + '\\n'); });").unwrap();
    r.store.team("space-bind-save", &json!({"spaceId": "sp", "slug": "crew", "name": "Crew",
        "workspaceId": r.ws["id"], "localWsPath": "/tmp"})).unwrap();
    r.store.team("space-secret-set", &json!({"spaceId": "sp", "keyName": "TOKEN", "value": "mcp-check-secret"})).unwrap();
    r.set(&cal["id"], json!({"mcpServers": [{"name": "checker", "command": "node", "args": [script.to_string_lossy()],
        "env": [{"var": "TOKEN", "secret": "TOKEN"}]}]}));
    let ok = r.controller.dispatch("agent.mcp.check", json!({"sessionId": cal["id"], "name": "checker"})).unwrap();
    assert_eq!(ok["ok"], true, "{ok}");
    assert!(ok["message"].as_str().unwrap().contains("checker"));
    let missing = r.controller.dispatch("agent.mcp.check", json!({"sessionId": cal["id"], "name": "other"})).unwrap();
    assert_eq!(missing["ok"], false);
}

#[test]
fn custom_api_stays_local_and_skips_standard_checks() {
    let r = rig();
    let agent = r.agent("Codex","Pia");
    r.store.team("space-bind-save", &json!({"spaceId":"sp","slug":"crew","name":"Crew",
        "workspaceId":r.ws["id"],"localWsPath":r._folder.path()})).unwrap();
    let key = json!({"spaceId":"sp","keyName":"MY_GATEWAY","value":"made-up-only"});
    r.store.team("space-secret-set",&key).unwrap();
    let auth = json!({"mode":"custom","baseUrl":"http://localhost:1234/v1/","model":"company/test","secret":"MY_GATEWAY","value":"ignore-me"});
    let saved = r.set(&agent["id"],json!({"auth":auth}));
    assert_eq!(saved["auth"]["baseUrl"],"http://localhost:1234/v1");
    assert!(!saved.to_string().contains("made-up-only"));
    assert!(!saved.to_string().contains("ignore-me"));
    assert_eq!(r.store.check_saved_key("sp","MY_GATEWAY",None),"custom");
    assert_eq!(r.store.save_checked_secret(&key).unwrap()["configured"],true);
    assert_eq!(r.store.check_saved_key("sp","MY_GATEWAY",None),"custom");
    let (args,env)=r.controller.codex_profile(agent["id"].as_str().unwrap(),agent["runId"].as_str().unwrap()).unwrap();
    assert!(args.iter().any(|a|a.contains("localhost:1234/v1")));
    assert!(!args.join(" ").contains("made-up-only"));
    assert_eq!(env.len(),1);
    assert_eq!(env[0].0,"CENTURY_CODEX_KEY");
    let again=r.set(&agent["id"],json!({"role":"Change role only"}));
    assert_eq!(again["auth"],saved["auth"]);
    r.store.team("space-secret-delete",&key).unwrap();
    assert!(r.store.apply("agent.profile.launch",json!({"sessionId":agent["id"]})).is_err());
    let off=r.set(&agent["id"],json!({"auth":{"mode":"subscription"}}));
    assert!(off["auth"]["baseUrl"].is_null());
}
