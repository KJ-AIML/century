//! Per-agent connection details. Public profile data never carries a credential.
//! A test sends only a fixed, short prompt to the explicitly selected endpoint.
use serde_json::{json, Value};
use std::time::Duration;

const BAD_URL: &str = "Use HTTPS or local HTTP without credentials, query strings or fragments.";
const BAD_MODEL: &str = "Enter a plain model ID supported by this server.";
const BAD_PROTOCOL: &str = "This agent does not support that API format.";

pub(crate) fn validate(provider: &str, auth: &Value) -> Result<Value, &'static str> {
    let raw = auth["baseUrl"].as_str().ok_or(BAD_URL)?;
    if raw.len() > 1024
        || !raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b":/.-_[]~".contains(&b))
        || raw.split('/').any(|s| matches!(s, "." | ".."))
        || !raw
            .split_once("://")
            .is_some_and(|(_, r)| !r.is_empty() && !r.starts_with('/'))
    {
        return Err(BAD_URL);
    }
    let url = tauri::Url::parse(raw).map_err(|_| BAD_URL)?;
    let host = url.host_str().ok_or(BAD_URL)?;
    let local = matches!(host, "localhost" | "127.0.0.1" | "[::1]");
    if !(url.scheme() == "https" || url.scheme() == "http" && local)
        || url.port() == Some(0)
        || url.cannot_be_a_base()
        || url.username() != ""
        || url.password().is_some()
    {
        return Err(BAD_URL);
    }
    let model = auth["model"].as_str().ok_or(BAD_MODEL)?;
    if model.len() > 160
        || !model
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        || !model
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-:/".contains(&b))
        || model.contains("..")
        || model.contains("//")
    {
        return Err(BAD_MODEL);
    }
    let format = match provider {
        "Claude" => "anthropic-messages",
        "Codex" => "openai-responses",
        "Grok" | "OpenCode" => "openai-completions",
        "Agy" => "google-generative-ai",
        "Pi" => match auth["format"].as_str().unwrap_or("openai-completions") {
            f @ ("openai-completions"
            | "openai-responses"
            | "anthropic-messages"
            | "google-generative-ai") => f,
            _ => return Err(BAD_PROTOCOL),
        },
        _ => return Err(BAD_PROTOCOL),
    };
    if format == "google-generative-ai" && model.contains(['/', ':']) {
        return Err(BAD_MODEL);
    }
    Ok(json!({"baseUrl":url.as_str().trim_end_matches('/'),"model":model,"format":format}))
}

pub(crate) fn test(provider: &str, config: &Value, key: Option<&str>) -> &'static str {
    let base = config["baseUrl"].as_str().unwrap_or("");
    #[cfg(test)]
    assert!(base.starts_with("http://127.0.0.1:"));
    let model = config["model"].as_str().unwrap_or("");
    let prompt = "Reply OK.";
    let messages = json!([{"role":"user","content":prompt}]);
    let format = config["format"].as_str().unwrap_or("");
    let (path, body, header) = match format {
        "anthropic-messages" => (
            "v1/messages".into(),
            json!({"model":model,"max_tokens":16,"messages":messages}),
            if provider == "Claude" || key.is_some_and(|k| k.contains("sk-ant-oat")) {
                "authorization"
            } else {
                "x-api-key"
            },
        ),
        "openai-responses" => (
            "responses".into(),
            json!({"model":model,"input":prompt,"max_output_tokens":16,"store":false}),
            "authorization",
        ),
        "openai-completions" => (
            "chat/completions".into(),
            json!({"model":model,"messages":messages,"max_tokens":16}),
            "authorization",
        ),
        "google-generative-ai" => (
            format!("v1beta/models/{model}:generateContent"),
            json!({"contents":[{"parts":[{"text":prompt}]}],"generationConfig":{"maxOutputTokens":16}}),
            "x-goog-api-key",
        ),
        _ => return "format",
    };
    let agent: ureq::Agent = ureq::Agent::config_builder()
        .proxy(None)
        .max_redirects(0)
        .timeout_global(Some(Duration::from_secs(12)))
        .http_status_as_error(false)
        .build()
        .into();
    let mut request = agent
        .post(format!("{base}/{path}"))
        .header("content-type", "application/json");
    if format == "anthropic-messages" {
        request = request.header("anthropic-version", "2023-06-01");
    }
    if let Some(key) = key.or((format == "anthropic-messages").then_some("century-local")) {
        let secret = if header == "authorization" {
            format!("Bearer {key}")
        } else {
            key.to_owned()
        };
        let Ok(mut value) = ureq::http::HeaderValue::from_str(&secret) else {
            return "refused";
        };
        value.set_sensitive(true);
        request = request.header(header, value);
    }
    let Ok(mut response) = request.send(body.to_string()) else {
        return "offline";
    };
    match response.status().as_u16() {
        401 | 403 => return "refused",
        404 | 405 | 501 => return "route",
        429 => return "limited",
        300..=399 => return "redirect",
        200 => (),
        _ => return "unavailable",
    }
    let Ok(bytes) = response
        .body_mut()
        .with_config()
        .limit(256 * 1024)
        .read_to_vec()
    else {
        return "unavailable";
    };
    let Ok(v) = serde_json::from_slice::<Value>(&bytes) else {
        return "format";
    };
    // Reasoning can exhaust the test budget before any visible text.
    let chat = v["choices"][0]["message"].is_object();
    let answered = match format {
        "anthropic-messages" => v["type"] == "message" && v["content"].is_array(),
        "openai-responses" => v["object"] == "response" && v["output"].is_array(),
        "google-generative-ai" => v["candidates"].is_array(),
        _ => chat,
    };
    if answered {
        "ok"
    } else if format == "openai-responses" && chat {
        "chat"
    } else {
        "format"
    }
}

use crate::agent_launch::{write_private, Prepared, Profile};
use std::path::Path;

pub(crate) fn codex(p: &Profile, args: &mut Vec<String>, env: &mut Vec<(String, String)>) {
    let Some(api) = &p.custom else { return };
    let base = api["baseUrl"].as_str().unwrap_or("");
    let model = api["model"].as_str().unwrap_or("");
    let mut setting =
        |name: &str, value: &str| args.extend(["-c".to_owned(), format!("{name}='{value}'")]);
    setting("model_provider", "century");
    setting("model", model);
    setting("model_providers.century.name", "Century");
    setting("model_providers.century.base_url", base);
    setting("model_providers.century.wire_api", "responses");
    if let Some((_, key)) = &p.api_key {
        setting("model_providers.century.env_key", "CENTURY_CODEX_KEY");
        env.push(("CENTURY_CODEX_KEY".into(), key.clone()));
    }
}

pub(crate) fn opencode(config: &mut Value, api: &Value) {
    let model = api["model"].as_str().unwrap_or("");
    config["provider"] = json!({"century":{
        "npm":"@ai-sdk/openai-compatible","name":"Century",
        "options":{"baseURL":api["baseUrl"],"apiKey":"{env:CENTURY_OPENCODE_KEY}"},
        "models":{(model):{"name":model}}
    }});
    config["model"] = json!(format!("century/{model}"));
    config["small_model"] = config["model"].clone();
}

pub(crate) fn launch(
    provider: &str,
    p: &Profile,
    dir: &Path,
    out: &mut Prepared,
) -> Result<(), String> {
    if provider == "Agy" && (p.api_key.is_some() || p.custom.is_some()) {
        let file = dir.join("gemini.json");
        write_private(&file, r#"{"modelProvider":"gemini"}"#)?;
        out.args.extend([
            "--no-server".into(),
            "--settings".into(),
            file.to_string_lossy().into_owned(),
        ]);
        out.requires_private_env = true;
    }
    let Some(api) = &p.custom else { return Ok(()) };
    out.requires_private_env = true;
    let base = api["baseUrl"].as_str().ok_or(BAD_URL)?;
    let model = api["model"].as_str().ok_or(BAD_MODEL)?;
    // A non-secret placeholder prevents SDKs from falling back to an inherited
    // credential when a local server needs no authentication.
    let key = p
        .api_key
        .as_ref()
        .map(|(_, v)| v.as_str())
        .unwrap_or("century-local");
    let mut var =
        |name: &str, value: &str| out.secret_env.push((name.to_owned(), value.to_owned()));
    match provider {
        "Claude" => {
            var("ANTHROPIC_BASE_URL", base);
            var("ANTHROPIC_AUTH_TOKEN", key);
            var("ANTHROPIC_API_KEY", "");
            var("ANTHROPIC_DEFAULT_HAIKU_MODEL", model);
            var("ANTHROPIC_DEFAULT_SONNET_MODEL", model);
            var("ANTHROPIC_DEFAULT_OPUS_MODEL", model);
        }
        "Codex" => codex(p, &mut out.args, &mut out.secret_env),
        "Grok" => {
            // GROK_CONFIG_PATH only overlays soft settings. Model endpoints
            // must come from config.toml in this session's own Grok home.
            let home = dir.join("grok");
            crate::agent_launch::private_dir(&home)?;
            let config = format!(
                r#"[models]
default = "century"
web_search = "century"
[model.century]
model = "{model}"
base_url = "{base}"
env_key = "CENTURY_GROK_KEY"
api_backend = "chat_completions"
"#
            );
            write_private(&home.join("config.toml"), &config)?;
            var("GROK_HOME", &home.to_string_lossy());
            var("CENTURY_GROK_KEY", key);
            out.args.extend(["--model".into(), "century".into()]);
        }
        "Agy" => {
            var("GOOGLE_GEMINI_BASE_URL", base);
            var("GEMINI_API_KEY", key);
        }
        "OpenCode" => var("CENTURY_OPENCODE_KEY", key),
        "Pi" => {
            var("CENTURY_PI_API_KEY", key);
            let file = dir.join("pi-provider.js");
            let spec = json!({"baseUrl":base,"api":api["format"],"models":[{
                "id":model,"name":model,"reasoning":false,"input":["text"],
                "contextWindow":32768,"maxTokens":4096,
                "cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0}
            }]});
            write_private(&file,&format!("export default function(pi) {{ pi.registerProvider('century-custom', {{ ...{spec}, apiKey: process.env.CENTURY_PI_API_KEY }}); }}"))?;
            out.args.extend([
                "-e".into(),
                file.to_string_lossy().into_owned(),
                "--provider".into(),
                "century-custom".into(),
            ]);
        }
        _ => return Err(BAD_PROTOCOL.into()),
    }
    if !matches!(provider, "Codex" | "OpenCode" | "Grok") {
        out.args.extend(["--model".into(), model.to_owned()]);
    } else if provider == "OpenCode" {
        out.args
            .extend(["--model".into(), format!("century/{model}")]);
    }
    out.custom_model = true;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agent_launch::{prepare, state_dir};
    use std::io::{BufRead, BufReader, Read, Write};
    use std::net::TcpListener;

    #[test]
    fn strict_addresses_and_model_ids() {
        for url in [
            "https://u:p@host",
            "http://host",
            "http://localhost.example.org",
            "https://site/?api_key=bad",
            "https://site/#bad",
            "file:///tmp",
            "https://site/../test",
            "https://host/abc%0d",
            "https://host/\n",
            "https://site/$(cmd)",
            "https://host:0",
            "https:///bad",
            "http://[::2]",
        ] {
            assert_eq!(
                validate("Claude", &json!({"baseUrl":url,"model":"m"})),
                Err(BAD_URL)
            );
        }
        for url in [
            "https://gateway.example/api",
            "http://localhost:9876/v1",
            "http://127.0.0.1:8787",
            "http://[::1]:8080",
        ] {
            assert!(validate("Claude", &json!({"baseUrl":url,"model":"vendor/name-1.2"})).is_ok());
        }
        for model in ["", "--help", "model;echo", "m'bad", "a/../b", "m\n"] {
            assert_eq!(
                validate(
                    "Codex",
                    &json!({"baseUrl":"https://example.org","model":model})
                ),
                Err(BAD_MODEL)
            );
        }
    }

    #[test]
    fn per_agent_launch_never_writes_the_api_key() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("store.sqlite3");
        for provider in ["Claude", "Codex", "OpenCode", "Agy", "Pi", "Grok"] {
            let api = validate(
                provider,
                &json!({"baseUrl":"http://localhost:8000/v1","model":"example"}),
            )
            .unwrap();
            let p = Profile {
                custom: Some(api),
                api_key: Some(("MY_GATEWAY".into(), "made-up-only".into())),
                ..Default::default()
            };
            let prepared = prepare(&db, provider, provider, &p, "board").unwrap();
            assert!(prepared.requires_private_env && prepared.custom_model);
            assert!(!prepared.args.join(" ").contains("made-up-only"));
            assert!(!prepared.env.iter().any(|(_, v)| v.contains("made-up-only")));
            assert!(prepared.secret_env.iter().any(|(_, v)| v == "made-up-only"));
            let path = state_dir(&db, provider).unwrap();
            for file in [
                "opencode.json",
                "gemini.json",
                "pi-provider.js",
                "grok/config.toml",
            ] {
                let file = path.join(file);
                if !file.exists() {
                    continue;
                }
                let body = std::fs::read_to_string(&file).unwrap();
                assert!(!body.contains("made-up-only"));
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    assert_eq!(
                        std::fs::metadata(file).unwrap().permissions().mode() & 0o777,
                        0o600
                    );
                }
            }
            match provider {
                "Codex" => assert!(prepared
                    .args
                    .iter()
                    .any(|a| a.ends_with("wire_api='responses'"))),
                "Grok" => assert!(std::fs::read_to_string(path.join("grok/config.toml"))
                    .unwrap()
                    .contains("CENTURY_GROK_KEY")),
                "OpenCode" => assert!(std::fs::read_to_string(path.join("opencode.json"))
                    .unwrap()
                    .contains("{env:CENTURY_OPENCODE_KEY}")),
                "Pi" => assert!(std::fs::read_to_string(path.join("pi-provider.js"))
                    .unwrap()
                    .contains("process.env.CENTURY_PI_API_KEY")),
                "Claude" => {
                    let env = |name: &str| {
                        prepared
                            .secret_env
                            .iter()
                            .find(|(k, _)| k == name)
                            .unwrap()
                            .1
                            .as_str()
                    };
                    assert!(env("ANTHROPIC_BASE_URL").ends_with("/v1"));
                    assert_eq!(env("ANTHROPIC_AUTH_TOKEN"), "made-up-only");
                    assert_eq!(env("ANTHROPIC_API_KEY"), "");
                }
                "Agy" => assert!(prepared.args.iter().any(|a| a == "--no-server")),
                _ => unreachable!(),
            }
        }
    }

    #[test]
    fn local_stub_checks_protocol_and_reply_and_never_follows_redirects() {
        for (provider, path, header, status, response, expected) in [
            (
                "Claude",
                "/v1/messages",
                "authorization",
                200,
                json!({"type":"message","content":[]}),
                "ok",
            ),
            (
                "Pi",
                "/v1/messages",
                "x-api-key",
                200,
                json!({"type":"message","content":[{"text":"OK"}]}),
                "ok",
            ),
            (
                "Claude",
                "/v1/messages",
                "authorization",
                200,
                json!({"content":[]}),
                "format",
            ),
            (
                "Codex",
                "/responses",
                "authorization",
                200,
                json!({"object":"response","output":[{"type":"reasoning"}]}),
                "ok",
            ),
            (
                "Codex",
                "/responses",
                "authorization",
                200,
                json!({"object":"response","output":[{"content":[{"text":"OK"}]}]}),
                "ok",
            ),
            (
                "Codex",
                "/responses",
                "authorization",
                200,
                json!({"choices":[{"message":{"content":"","reasoning":"thinking"}}]}),
                "chat",
            ),
            (
                "Pi",
                "/chat/completions",
                "authorization",
                200,
                json!({"choices":[{"message":{"content":"","reasoning":"thinking"}}]}),
                "ok",
            ),
            (
                "Agy",
                "/v1beta/models/demo:generateContent",
                "x-goog-api-key",
                200,
                json!({"candidates":[]}),
                "ok",
            ),
            (
                "Grok",
                "/chat/completions",
                "authorization",
                307,
                json!({}),
                "redirect",
            ),
            (
                "OpenCode",
                "/chat/completions",
                "authorization",
                403,
                json!({"error":"made-up-only"}),
                "refused",
            ),
        ] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let base = format!("http://{}", listener.local_addr().unwrap());
            let format = if path == "/v1/messages" {
                "anthropic-messages"
            } else {
                "openai-completions"
            };
            let api = validate(
                provider,
                &json!({"baseUrl":base,"model":"demo","format":format}),
            )
            .unwrap();
            let thread = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let mut reader = BufReader::new(&stream);
                let mut line = String::new();
                reader.read_line(&mut line).unwrap();
                assert!(line.starts_with(&format!("POST {path} HTTP/")));
                let mut found = false;
                let mut length = None;
                loop {
                    line.clear();
                    if reader.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                        break;
                    }
                    if let Some(size) = line.to_ascii_lowercase().strip_prefix("content-length:") {
                        length = Some(size.trim().parse::<usize>().unwrap());
                    }
                    let prefix = if header == "authorization" {
                        "Bearer "
                    } else {
                        ""
                    };
                    if line
                        .trim()
                        .eq_ignore_ascii_case(&format!("{header}: {prefix}made-up-only"))
                    {
                        found = true;
                    }
                }
                assert!(found, "{provider} {header}");
                reader.read_exact(&mut vec![0; length.unwrap()]).unwrap();
                let body = response.to_string();
                write!(stream,"HTTP/1.1 {status} Test\r\nLocation: {base}/elsewhere\r\nConnection: close\r\nContent-Length: {}\r\n\r\n{body}",body.len()).unwrap();
            });
            let outcome = test(provider, &api, Some("made-up-only"));
            thread.join().unwrap();
            assert_eq!(outcome, expected, "{provider} {path}");
        }
    }
}
