//! Device-local sign-in checks. Only a known key name or a local sign-in
//! binding selects the provider. Never take a URL, header or value from Check now.
use super::*;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch("CREATE TABLE IF NOT EXISTS provider_key_checks(
        space_id TEXT NOT NULL, key_name TEXT NOT NULL, provider TEXT NOT NULL,
        outcome TEXT NOT NULL, checked_at INTEGER NOT NULL, PRIMARY KEY(space_id,key_name),
        FOREIGN KEY(space_id,key_name) REFERENCES local_space_secrets(space_id,key_name) ON DELETE CASCADE);
        CREATE TRIGGER IF NOT EXISTS provider_key_reset AFTER UPDATE ON local_space_secrets BEGIN
            DELETE FROM provider_key_checks WHERE space_id=new.space_id AND key_name=new.key_name;
        END;")?;
    // A key given to an agent belongs to that provider from then on, checked or not. One for a server of
    // the owner's own says nothing about the provider. NOT EXISTS, not OR IGNORE: SQLite uses the
    // conflict rule of the statement that fired the trigger, so saving a profile again would fail.
    for (name, when) in [("insert", "INSERT"), ("update", "UPDATE OF auth_secret")] {
        let trigger = format!("provider_key_bound_{name}");
        let sql = format!("CREATE TRIGGER {trigger} AFTER {when} ON agent_profiles WHEN new.auth_secret<>'' AND new.custom_api='' BEGIN
            INSERT INTO provider_key_checks SELECT k.space_id,k.key_name,s.provider,'unchecked',0
            FROM sessions s JOIN local_space_secrets k ON k.key_name=new.auth_secret
              AND k.space_id=(SELECT space_id FROM local_spaces WHERE workspace_id=s.workspace_id ORDER BY onboarded_at DESC,rowid DESC LIMIT 1)
            WHERE s.id=new.session_id AND s.provider IN ('Claude','Codex','Grok','Agy')
              AND NOT EXISTS(SELECT 1 FROM provider_key_checks c WHERE c.space_id=k.space_id AND c.key_name=k.key_name);
        END");
        let previous: Option<String> = db.query_row(
            "SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?1",
            [&trigger], |r| r.get(0),
        ).optional()?;
        if previous.as_deref() != Some(sql.as_str()) {
            db.execute_batch(&format!("DROP TRIGGER IF EXISTS {trigger}; {sql};"))?;
        }
    }
    Ok(())
}

struct Binding {
    provider: Option<&'static str>,
    agents: Vec<String>,
    router: bool,
    conflict: bool,
}

fn binding(db: &Connection, space: &str, name: &str) -> Result<Binding> {
    let agents = query(db, "SELECT s.name,s.provider,a.custom_api AS custom FROM agent_profiles a
        JOIN sessions s ON s.id=a.session_id",
        "WHERE a.auth_secret=?2 AND ?1=(SELECT space_id FROM local_spaces WHERE workspace_id=s.workspace_id
        ORDER BY onboarded_at DESC,rowid DESC LIMIT 1)
        AND NOT EXISTS(SELECT 1 FROM deleted_sessions d WHERE d.session_id=s.id) ORDER BY s.name",
        params![space,name])?;
    let router: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM turn_router WHERE space_id=?1
        AND enabled=1 AND secret_key=?2)",
        params![space, name],
        |r| r.get(0),
    )?;
    // An alias remains private and tied to its provider after an agent
    // switches login or is removed. Saving a replacement resets the binding.
    let previous: Option<String> = db
        .query_row(
            "SELECT provider FROM provider_key_checks WHERE space_id=?1 AND key_name=?2",
            params![space, name],
            |r| r.get(0),
        )
        .optional()?;
    // A custom login always wins over automatic recognition, even for a
    // conventional-looking name. Never send a gateway key to a public API.
    if previous.as_deref() == Some("custom")
        || agents.iter().any(|a| !field(a, "custom").is_empty())
    {
        return Ok(Binding {
            provider: Some("custom"),
            conflict: false,
            router,
            agents: agents.iter().map(|a| field(a, "name").to_owned()).collect(),
        });
    }
    let mut providers = ["Claude", "Codex", "Grok", "Agy"].into_iter().filter(|p| {
        crate::agent_launch::api_key_vars(p).contains(&name)
            || previous.as_deref() == Some(*p)
            || agents.iter().any(|a| a["provider"] == *p)
            || (router && *p == "Claude")
    });
    let provider = providers.next();
    let conflict = providers.next().is_some();
    Ok(Binding {
        provider,
        conflict,
        router,
        agents: agents.iter().map(|a| field(a, "name").to_owned()).collect(),
    })
}

pub(super) fn annotate(db: &Connection, space: &str, row: &mut Value) -> Result<()> {
    let name = field(row, "keyName");
    let b = binding(db, space, name)?;
    let Some(provider) = b.provider else {
        return Ok(());
    };
    let last = db
        .query_row(
            "SELECT outcome,checked_at FROM provider_key_checks
        WHERE space_id=?1 AND key_name=?2 AND provider=?3",
            params![space, name, provider],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
        )
        .optional()?;
    let (outcome, at) = if provider == "custom" {
        ("custom".to_owned(), 0)
    } else if b.conflict {
        ("conflict".to_owned(), 0)
    } else {
        last.unwrap_or_else(|| ("unchecked".to_owned(), 0))
    };
    row["check"] =
        json!({"provider":provider,"agents":b.agents,"router":b.router,"outcome":outcome,"at":at});
    Ok(())
}

pub(super) fn is_provider(db: &Connection, space: &str, name: &str) -> Result<bool> {
    Ok(binding(db, space, name)?.provider.is_some())
}

const OWN_SERVER_KEY: &str = "This key is for your own server, so it is not sent to a public provider. Choose another key, or save this one again under Tools & secrets if it changed.";
const PROVIDER_KEY: &str = "This key is used with a public provider, so it is not sent to your own server. Save the server's key under its own name.";

/// A key for the owner's own server never signs in to a public provider.
pub(super) fn for_provider(db: &Connection, space: &str, name: &str) -> Result<()> {
    match binding(db, space, name)?.provider {
        Some("custom") => Err(OWN_SERVER_KEY.into()),
        _ => Ok(()),
    }
}

/// A public provider's key never goes to a server of the owner's own: one the provider accepted, or
/// that the routing assistant, a Colab computer's agents or another agent than `session` signs in
/// with. A familiar name alone says nothing, because gateways ask for names like OPENAI_API_KEY too;
/// nor does being chosen for a Colab computer whose agents all have a server of their own (`key_for`).
fn for_own_server(db: &Connection, space: &str, name: &str, session: &str) -> Result<()> {
    let public: bool = db.query_row(
        "SELECT EXISTS(SELECT 1 FROM provider_key_checks WHERE space_id=?1 AND key_name=?2 AND provider<>'custom' AND outcome IN ('ok','limited'))
             OR EXISTS(SELECT 1 FROM turn_router WHERE space_id=?1 AND enabled=1 AND secret_key=?2)
             OR EXISTS(SELECT 1 FROM colab_computers WHERE space_id=?1 AND key_name=?2 AND key_for<>'')
             OR EXISTS(SELECT 1 FROM agent_profiles a JOIN sessions s ON s.id=a.session_id
                WHERE a.auth_secret=?2 AND a.custom_api='' AND s.id<>?3
                AND ?1=(SELECT space_id FROM local_spaces WHERE workspace_id=s.workspace_id ORDER BY onboarded_at DESC,rowid DESC LIMIT 1)
                AND NOT EXISTS(SELECT 1 FROM deleted_sessions d WHERE d.session_id=s.id))",
        params![space, name, session],
        |r| r.get(0),
    )?;
    if public { Err(PROVIDER_KEY.into()) } else { Ok(()) }
}

/// Before a Custom API is tested or saved with a key. Also keeps the key private from then on.
pub(super) fn bind_own_server(db: &Connection, space: &str, name: &str, session: &str) -> Result<()> {
    for_own_server(db, space, name, session)?;
    db.execute("INSERT OR REPLACE INTO provider_key_checks(space_id,key_name,provider,outcome,checked_at)
        VALUES(?1,?2,'custom','custom',0)", params![space, name])?;
    Ok(())
}

// One read-only models request, no inference. No provider body or transport
// diagnostic is ever returned to the app, even if it echoes a credential.
fn endpoint(provider: &str) -> Option<&'static str> {
    match provider {
        "Claude" => Some("https://api.anthropic.com/v1/models"),
        "Codex" => Some("https://api.openai.com/v1/models"),
        "Grok" => Some("https://api.grok.com/v1/models"),
        "Agy" => Some("https://generativelanguage.googleapis.com/v1beta/models"),
        _ => None,
    }
}

fn probe(provider: &str, value: &str, #[cfg(test)] stub: Option<&str>) -> &'static str {
    let Some(url) = endpoint(provider) else {
        return "unchecked";
    };
    #[cfg(test)]
    let url = {
        assert!(url.starts_with("https://"));
        let Some(local) = stub else { return "offline" };
        assert!(local.starts_with("http://127.0.0.1:"));
        local
    };
    if value.is_empty() || !value.bytes().all(|c| c.is_ascii_graphic()) {
        return "format";
    }
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(3)))
        .http_status_as_error(false)
        .build()
        .into();
    let mut req = agent.get(url);
    let (header, secret) = match provider {
        "Claude" => {
            req = req.header("anthropic-version", "2023-06-01");
            ("x-api-key", value.to_owned())
        }
        "Agy" => ("x-goog-api-key", value.to_owned()),
        _ => ("authorization", format!("Bearer {value}")),
    };
    let Ok(mut sensitive) = ureq::http::HeaderValue::from_str(&secret) else {
        return "format";
    };
    sensitive.set_sensitive(true);
    match req
        .header(header, sensitive)
        .call()
        .map(|r| r.status().as_u16())
    {
        Ok(200) => "ok",
        Ok(401 | 403) => "refused",
        Ok(429) => "limited",
        Ok(300..=399) => "redirect",
        Ok(400) if provider == "Agy" => "refused",
        Ok(_) => "unavailable",
        Err(_) => "offline",
    }
}

impl Store {
    pub(crate) fn save_checked_secret(&self, p: &Value) -> std::result::Result<Value, String> {
        let result = self.team("space-secret-set", p)?;
        if result["configured"] == true {
            self.check_saved_key(field(&result, "spaceId"), field(&result, "keyName"), None);
        }
        Ok(result)
    }

    /// Whether a Custom API of `session` may be sent this key.
    pub(crate) fn key_fits_own_server(&self, space: &str, name: &str, session: &str) -> std::result::Result<(), String> {
        let db = self.db.lock().map_err(|_| "Could not read the saved key.")?;
        for_own_server(&db, space, name, session).map_err(|e| e.to_string())
    }

    /// What to tell the owner when a sign-in to a public provider must not get this key.
    pub(crate) fn key_fits_provider(&self, space: &str, name: &str) -> std::result::Result<(), String> {
        let db = self.db.lock().map_err(|_| "Could not read the saved key.")?;
        for_provider(&db, space, name).map_err(|e| e.to_string())
    }

    /// Drop the database lock before I/O. A concurrent replacement, removal
    /// or newer check must not inherit this answer.
    pub(crate) fn check_saved_key(
        &self,
        space: &str,
        name: &str,
        launch: Option<(&str, &str)>,
    ) -> &'static str {
        let Ok(db) = self.db.lock() else {
            return "unavailable";
        };
        let Ok(b) = binding(&db, space, name) else {
            return "unavailable";
        };
        if b.conflict {
            return "conflict";
        }
        let Some(provider) = b.provider else {
            return "unchecked";
        };
        if provider == "custom" {
            // A new value forgot what the key is for. While an agent's server uses it, that stays.
            let _ = db.execute("INSERT OR IGNORE INTO provider_key_checks(space_id,key_name,provider,outcome,checked_at)
                VALUES(?1,?2,'custom','custom',0)", params![space, name]);
            return "custom";
        }
        let Ok((value, updated)) = db.query_row(
            "SELECT value,updated_at FROM local_space_secrets
            WHERE space_id=?1 AND key_name=?2",
            params![space, name],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)),
        ) else {
            return "unchecked";
        };
        if launch.is_some_and(|(owner, key)| owner != provider || key != value) {
            return "conflict";
        }
        let at = now();
        drop(db);
        let outcome = probe(
            provider,
            &value,
            #[cfg(test)]
            None,
        );
        if let Ok(db) = self.db.lock() {
            let _ = db.execute(
                "INSERT INTO provider_key_checks
                SELECT space_id,key_name,?3,?4,?5 FROM local_space_secrets
                WHERE space_id=?1 AND key_name=?2 AND updated_at=?6 AND value=?7
                ON CONFLICT(space_id,key_name) DO UPDATE SET provider=excluded.provider,
                outcome=excluded.outcome,checked_at=excluded.checked_at
                WHERE excluded.checked_at>=provider_key_checks.checked_at",
                params![space, name, provider, outcome, at, updated, value],
            );
        }
        outcome
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;

    #[test]
    fn headers_only_no_redirects_and_no_response_content() {
        for (provider, header, code, expected) in [
            ("Claude", "x-api-key: ", 200, "ok"),
            ("Codex", "authorization: bearer ", 401, "refused"),
            ("Agy", "x-goog-api-key: ", 403, "refused"),
            ("Grok", "authorization: bearer ", 307, "redirect"),
            ("Claude", "x-api-key: ", 429, "limited"),
            ("Agy", "x-goog-api-key: ", 503, "unavailable"),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/v1/models", listener.local_addr().unwrap());
            let target = url.clone();
            let handler = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let mut lines = BufReader::new(&stream).lines().map(|line| line.unwrap());
                assert!(lines.next().unwrap().starts_with("GET /v1/models HTTP"));
                let headers: Vec<_> = lines
                    .take_while(|l| !l.is_empty())
                    .map(|l| l.to_ascii_lowercase())
                    .collect();
                assert!(headers.contains(&format!("{header}invented")));
                assert_eq!(headers.iter().filter(|l| l.contains("invented")).count(), 1);
                write!(stream,"HTTP/1.1 {code} Test\r\nLocation: {target}\r\nConnection: close\r\nContent-Length: 8\r\n\r\ninvented").unwrap();
            });
            assert_eq!(probe(provider, "invented", Some(&url)), expected);
            handler.join().unwrap();
        }
        assert_eq!(
            probe("Codex", "invented", Some("http://127.0.0.1:0/")),
            "offline"
        );
        assert_eq!(probe("Unknown", "invented", None), "unchecked");
    }

    #[test]
    fn custom_router_key_stays_private_after_unbinding() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(&tmp.path().join("test.sqlite3")).unwrap();
        let p = json!({"spaceId":"w","keyName":"MY_MODEL","value":"invented"});
        let list = || store.team("space-secret-list", &p).unwrap();
        store.save_checked_secret(&p).unwrap();
        assert!(list()["keys"][0]["check"].is_null());
        store
            .apply(
                "turn.router.set",
                json!({"spaceId":"w","enabled":true,"secretKey":"MY_MODEL"}),
            )
            .unwrap();
        assert_eq!(store.check_saved_key("w", "MY_MODEL", None), "offline");
        assert_eq!(list()["keys"][0]["check"]["router"], true);
        store
            .apply("turn.router.set", json!({"spaceId":"w","enabled":false}))
            .unwrap();
        assert_eq!(list()["keys"][0]["check"]["provider"], "Claude");
        assert!(store.team("space-secret-reveal", &p).is_err());
        assert_eq!(
            store.check_saved_key("w", "MY_MODEL", Some(("Codex", "invented"))),
            "conflict"
        );
    }

    #[test]
    fn own_server_keys_and_provider_keys_never_cross() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("test.sqlite3");
        let store = Store::open(&path).unwrap();
        let ws = store.apply("workspace.create", json!({"name":"W","path":tmp.path()})).unwrap()["id"].clone();
        store.team("space-bind-save", &json!({"spaceId":"w","slug":"w","name":"W","workspaceId":ws,"localWsPath":tmp.path()})).unwrap();
        let secret = |name: &str| store.team("space-secret-set", &json!({"spaceId":"w","keyName":name,"value":"invented"})).unwrap();
        for name in ["GATEWAY", "PUBLIC", "ROUTER", "PROVEN", "OPENAI_API_KEY"] { secret(name); }
        let agent = |name: &str, provider: &str| store.apply("session.create", json!({"workspaceId":ws,"name":name,"provider":provider,"mode":"linked","locator":name})).unwrap()["id"].as_str().unwrap().to_owned();
        let (a, b, c) = (agent("A", "Claude"), agent("B", "Codex"), agent("C", "Codex"));
        let sign_in = |id: &str, auth: Value| store.apply("agent.profile.set", json!({"sessionId":id,"auth":auth})).map(|_| ()).map_err(|e| e.to_string());
        let own = |key: &str| json!({"mode":"custom","baseUrl":"https://gateway.example.org","model":"m","secret":key});
        let public = |key: &str| json!({"mode":"apiKey","secret":key});

        // The owner's server first: no provider, routing assistant or launch gets its key.
        sign_in(&a, own("GATEWAY")).unwrap();
        assert_eq!(sign_in(&b, public("GATEWAY")).unwrap_err(), OWN_SERVER_KEY);
        assert_eq!(sign_in(&a, public("GATEWAY")).unwrap_err(), OWN_SERVER_KEY);
        assert_eq!(store.apply("turn.router.set", json!({"spaceId":"w","enabled":true,"secretKey":"GATEWAY"})).unwrap_err().to_string(), OWN_SERVER_KEY);
        assert_eq!(store.key_fits_provider("w", "GATEWAY").unwrap_err(), OWN_SERVER_KEY);
        // Still so when no agent uses it any more, until its value is saved again.
        sign_in(&a, json!({"mode":"subscription"})).unwrap();
        assert_eq!(sign_in(&b, public("GATEWAY")).unwrap_err(), OWN_SERVER_KEY);
        secret("GATEWAY");
        sign_in(&b, public("GATEWAY")).unwrap();

        // A new value while the owner's server uses the key does not make it public later.
        secret("ROTATED");
        sign_in(&a, own("ROTATED")).unwrap();
        store.save_checked_secret(&json!({"spaceId":"w","keyName":"ROTATED","value":"invented-2"})).unwrap();
        sign_in(&a, json!({"mode":"subscription"})).unwrap();
        assert_eq!(sign_in(&b, public("ROTATED")).unwrap_err(), OWN_SERVER_KEY);
        assert!(store.team("space-secret-reveal", &json!({"spaceId":"w","keyName":"ROTATED"})).is_err());

        // Chosen for a Colab computer: public only once an agent there signed in to a provider with it.
        secret("MACHINE");
        store.apply("colab.add", json!({"name":"colab-agents","use":"agents","machine":"cpu","keyName":"MACHINE","spaceId":"w"})).unwrap();
        store.key_fits_own_server("w", "MACHINE", &a).unwrap();
        store.apply("colab.key-for", json!({"name":"colab-agents","provider":"Claude"})).unwrap();
        assert_eq!(sign_in(&a, own("MACHINE")).unwrap_err(), PROVIDER_KEY);

        // A provider's first: the owner's server does not get it, and what is known about it stays.
        sign_in(&b, public("PUBLIC")).unwrap();
        store.apply("turn.router.set", json!({"spaceId":"w","enabled":true,"secretKey":"ROUTER"})).unwrap();
        let db = Connection::open(&path).unwrap();
        db.execute("INSERT INTO provider_key_checks VALUES('w','PROVEN','Codex','ok',1)", []).unwrap();
        for key in ["PUBLIC", "ROUTER", "PROVEN"] {
            assert_eq!(sign_in(&a, own(key)).unwrap_err(), PROVIDER_KEY, "{key}");
            assert_eq!(store.key_fits_own_server("w", key, &a).unwrap_err(), PROVIDER_KEY, "{key}");
        }
        assert_eq!(db.query_row("SELECT provider FROM provider_key_checks WHERE key_name='PUBLIC'", [], |r| r.get::<_, String>(0)).unwrap(), "Codex");
        // Its own agent may turn it into a server's key, and a familiar name is not a reason to refuse.
        sign_in(&b, own("PUBLIC")).unwrap();
        sign_in(&c, own("OPENAI_API_KEY")).unwrap();
    }

    #[test]
    fn custom_alias_skips_public_provider_triggers_on_insert_and_update() {
        let tmp = tempfile::tempdir().unwrap();
        let path = tmp.path().join("test.sqlite3");
        let store = Store::open(&path).unwrap();
        let ws = store.apply("workspace.create", json!({"name":"W","path":tmp.path()})).unwrap()["id"].clone();
        store.team("space-bind-save", &json!({"spaceId":"w","slug":"w","name":"W","workspaceId":ws,"localWsPath":tmp.path()})).unwrap();
        let db = Connection::open(&path).unwrap();
        for provider in ["Claude", "Codex"] {
            let agent = store.apply("session.create", json!({"workspaceId":ws,"name":provider,"provider":provider,"mode":"linked","locator":provider})).unwrap()["id"].as_str().unwrap().to_owned();
            let alias = format!("GATEWAY_{}", provider.to_uppercase());
            store.team("space-secret-set", &json!({"spaceId":"w","keyName":alias,"value":"invented"})).unwrap();
            db.execute("INSERT INTO agent_profiles(session_id,custom_api,auth_secret) VALUES(?1,'{}',?2)", params![agent,alias]).unwrap();
            db.execute("UPDATE agent_profiles SET auth_secret=?2 WHERE session_id=?1", params![agent,alias]).unwrap();
            assert_eq!(db.query_row("SELECT count(*) FROM provider_key_checks WHERE key_name=?1", [&alias], |r| r.get::<_,i64>(0)).unwrap(), 0);
            assert_eq!(store.check_saved_key("w", &alias, None), "custom");
        }
    }

    #[test]
    fn a_key_given_to_an_agent_belongs_to_that_provider() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(&tmp.path().join("test.sqlite3")).unwrap();
        let ws = store.apply("workspace.create", json!({"name":"W","path":tmp.path()})).unwrap()["id"].clone();
        store.team("space-bind-save", &json!({"spaceId":"w","slug":"w","name":"W","workspaceId":ws,"localWsPath":tmp.path()})).unwrap();
        store.team("space-secret-set", &json!({"spaceId":"w","keyName":"TEAM_KEY","value":"invented"})).unwrap();
        let agent = store.apply("session.create", json!({"workspaceId":ws,"name":"A","provider":"Codex","mode":"linked","locator":"t"})).unwrap()["id"].clone();
        store.apply("agent.profile.set", json!({"sessionId":agent,"auth":{"mode":"apiKey","secret":"TEAM_KEY"}})).unwrap();
        let check = store.team("space-secret-list", &json!({"spaceId":"w"})).unwrap()["keys"][0]["check"].clone();
        assert_eq!((check["provider"].as_str(), check["outcome"].as_str()), (Some("Codex"), Some("unchecked")));
        // The next save of the same profile, and a second agent on that key, are saved too.
        store.apply("agent.profile.set", json!({"sessionId":agent,"role":"Reviewer"})).unwrap();
        let second = store.apply("session.create", json!({"workspaceId":ws,"name":"B","provider":"Codex","mode":"linked","locator":"u"})).unwrap()["id"].clone();
        store.apply("agent.profile.set", json!({"sessionId":second,"auth":{"mode":"apiKey","secret":"TEAM_KEY"}})).unwrap();
        assert_eq!(store.check_saved_key("w", "TEAM_KEY", Some(("Claude", "invented"))), "conflict");
    }

    #[test]
    fn result_belongs_to_saved_version_and_never_exposes_the_key() {
        let tmp = tempfile::tempdir().unwrap();
        let store = Store::open(&tmp.path().join("test.sqlite3")).unwrap();
        let p = json!({"spaceId":"w","keyName":"OPENAI_API_KEY","value":"invented"});
        let list = || store.team("space-secret-list", &p).unwrap();
        store.save_checked_secret(&p).unwrap();
        assert_eq!(list()["keys"][0]["check"]["outcome"], "offline");
        assert!(list()["keys"][0]["check"]["at"].as_i64().unwrap() > 0);
        assert!(!list().to_string().contains("invented"));
        assert!(store.team("space-secret-reveal", &p).is_err());
        store.team("space-secret-set", &p).unwrap();
        assert_eq!(list()["keys"][0]["check"]["outcome"], "unchecked");
        assert_eq!(
            store.check_saved_key("w", "OPENAI_API_KEY", Some(("Claude", "invented"))),
            "conflict"
        );
        store.team("space-secret-delete", &p).unwrap();
        assert_eq!(list()["keys"], json!([]));
    }
}
