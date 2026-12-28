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
    // the owner's own says nothing about the provider.
    for (name, when) in [("insert", "INSERT"), ("update", "UPDATE OF auth_secret")] {
        let trigger = format!("provider_key_bound_{name}");
        let sql = format!("CREATE TRIGGER {trigger} AFTER {when} ON agent_profiles WHEN new.auth_secret<>'' AND new.custom_api='' BEGIN
            INSERT OR IGNORE INTO provider_key_checks SELECT k.space_id,k.key_name,s.provider,'unchecked',0
            FROM sessions s JOIN local_space_secrets k ON k.key_name=new.auth_secret
              AND k.space_id=(SELECT space_id FROM local_spaces WHERE workspace_id=s.workspace_id ORDER BY onboarded_at DESC,rowid DESC LIMIT 1)
            WHERE s.id=new.session_id AND s.provider IN ('Claude','Codex','Grok','Agy');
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
