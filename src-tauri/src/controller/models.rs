//! Models and reasoning effort a terminal agent can start with, from the provider's own CLI.
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

static CACHE: Mutex<Option<HashMap<String, Value>>> = Mutex::new(None);

fn efforts(provider: &str) -> &'static [&'static str] {
    match provider {
        "Claude" | "Agy" => &["low", "medium", "high", "xhigh", "max"],
        "Grok" => &["low", "medium", "high"],
        _ => &[],
    }
}

/// `grok models`: "  * grok-4.7 (default)" / "  - grok-4.6".
pub(super) fn parse_grok(text: &str) -> Vec<(String, String)> {
    text.lines()
        .filter_map(|line| {
            let rest = line.trim_start().strip_prefix("* ").or_else(|| line.trim_start().strip_prefix("- "))?;
            let id = rest.split_whitespace().next()?;
            let label = if rest.contains("(default)") { format!("{id} (default)") } else { id.to_owned() };
            Some((id.to_owned(), label))
        })
        .collect()
}

/// `agy models`: "gemini-4-neon-high<TAB>Gemini 4 Neon (High)".
pub(super) fn parse_agy(text: &str) -> Vec<(String, String)> {
    text.lines()
        .filter_map(|line| {
            let (id, label) = line.split_once('\t')?;
            (!id.trim().is_empty()).then(|| (id.trim().to_owned(), label.trim().to_owned()))
        })
        .collect()
}

/// `codex debug models`: `{"models":[{"slug","display_name","visibility","supported_reasoning_levels":[{"effort"}]}]}`.
/// Keeps the models Codex lists in its own picker (`visibility: "list"`), in its order, and the
/// efforts any of them offers, in first-seen order.
pub(super) fn parse_codex(text: &str) -> Result<(Vec<(String, String)>, Vec<String>), String> {
    let value: Value = serde_json::from_str(text.trim())
        .map_err(|e| format!("Could not read the Codex model list ({e})."))?;
    let mut models = Vec::new();
    let mut efforts: Vec<String> = Vec::new();
    for row in value["models"].as_array().into_iter().flatten() {
        let Some(id) = row["slug"].as_str().map(str::trim).filter(|id| !id.is_empty()) else {
            continue;
        };
        if row["visibility"].as_str().is_some_and(|v| v != "list") {
            continue;
        }
        let label = row["display_name"].as_str().map(str::trim).filter(|l| !l.is_empty()).unwrap_or(id);
        models.push((id.to_owned(), label.to_owned()));
        for level in row["supported_reasoning_levels"].as_array().into_iter().flatten() {
            if let Some(effort) = level["effort"].as_str().map(str::trim).filter(|e| !e.is_empty()) {
                if !efforts.iter().any(|e| e == effort) {
                    efforts.push(effort.to_owned());
                }
            }
        }
    }
    Ok((models, efforts))
}

fn run_models(exe: &Path) -> Result<String, String> {
    run_cli(exe, &["models"])
}

fn run_cli(exe: &Path, args: &[&str]) -> Result<String, String> {
    use std::io::Read;
    let mut command = Command::new(exe);
    crate::agent_env::clean(&mut command);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    #[cfg(unix)]
    if let Ok(path) = crate::native_console::augmented_path() {
        command.env("PATH", path);
    }
    let mut child = command.spawn().map_err(|e| format!("Could not list models: {e}"))?;
    let mut out_pipe = child.stdout.take();
    let mut err_pipe = child.stderr.take();
    let out_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut p) = out_pipe.take() {
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });
    let err_reader = std::thread::spawn(move || {
        let mut buf = Vec::new();
        if let Some(mut p) = err_pipe.take() {
            let _ = p.read_to_end(&mut buf);
        }
        buf
    });
    let started = Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait().map_err(|e| e.to_string())? {
            break s;
        }
        if started.elapsed() > Duration::from_secs(25) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("Listing models took too long.".into());
        }
        std::thread::sleep(Duration::from_millis(80));
    };
    let stdout = String::from_utf8_lossy(&out_reader.join().unwrap_or_default()).into_owned();
    let stderr = String::from_utf8_lossy(&err_reader.join().unwrap_or_default()).trim().to_owned();
    if !status.success() {
        let detail = stderr
            .lines()
            .rev()
            .find(|l| !l.trim().is_empty())
            .map(str::trim)
            .unwrap_or("command failed");
        return Err(format!("Could not list models ({detail})."));
    }
    Ok(stdout)
}

/// `{provider, models:[{id,label}], efforts:[...]}` — cached once non-empty for the app's lifetime.
pub(super) fn catalog(provider: &str) -> Result<Value, String> {
    if let Some(hit) = CACHE.lock().unwrap().as_ref().and_then(|c| c.get(provider)).cloned() {
        return Ok(hit);
    }
    let mut listed_efforts: Option<Vec<String>> = None;
    let models: Vec<(String, String)> = match provider {
        // Claude Code has no list command; these aliases always mean the latest of each family.
        "Claude" => ["fable", "opus", "sonnet", "haiku"]
            .iter()
            .map(|m| (m.to_string(), format!("{}{}", m[..1].to_uppercase(), &m[1..])))
            .collect(),
        "Grok" | "Agy" => {
            let exe = crate::store::local_usage::find_native_executable(provider)?;
            let text = run_models(&exe)?;
            let parsed = if provider == "Grok" { parse_grok(&text) } else { parse_agy(&text) };
            if parsed.is_empty() {
                return Err(format!("{provider} returned no models. Check that its CLI is signed in."));
            }
            parsed
        }
        // Codex has no `models` command; `codex debug models` prints its catalog as JSON.
        "Codex" => {
            let exe = crate::store::local_usage::find_native_executable(provider)?;
            let (parsed, efforts) = parse_codex(&run_cli(&exe, &["debug", "models"])?)?;
            if parsed.is_empty() {
                return Err("Codex returned no models. Check that its CLI is signed in.".into());
            }
            listed_efforts = Some(efforts);
            parsed
        }
        _ => Vec::new(),
    };
    let efforts = listed_efforts
        .unwrap_or_else(|| efforts(provider).iter().map(|e| (*e).to_owned()).collect());
    let value = json!({
        "provider": provider,
        "models": models.iter().map(|(id, label)| json!({"id": id, "label": label})).collect::<Vec<_>>(),
        "efforts": efforts,
    });
    CACHE.lock().unwrap().get_or_insert_with(HashMap::new).insert(provider.to_owned(), value.clone());
    Ok(value)
}

/// Gateways define their own model IDs. Agy still resolves a CLI catalog
/// alias before issuing a Gemini request, so it cannot take an arbitrary ID.
pub(super) fn custom(provider: &str, login: &Value) -> Result<Value,String> {
    let api = crate::custom_api::validate(provider, login)?;
    if provider == "Agy" {
        check(provider, api["model"].as_str().unwrap_or(""), "")
            .map_err(|_| "Choose a model listed by Agy.")?;
    }
    Ok(api)
}

/// Accept only a model and effort the provider offers (empty = its default).
pub(super) fn check(provider: &str, model: &str, effort: &str) -> Result<(), String> {
    if model.is_empty() && effort.is_empty() {
        return Ok(());
    }
    let list = catalog(provider)?;
    let offers = |key: &str, id: &str| {
        list[key].as_array().is_some_and(|rows| {
            rows.iter().any(|row| row.as_str() == Some(id) || row["id"].as_str() == Some(id))
        })
    };
    // Codex also takes a model its list hides (say one set in config.toml): any plain model name.
    let codex_model = provider == "Codex"
        && model.len() <= 80
        && model.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | ':' | '/'));
    if !model.is_empty() && !codex_model && !offers("models", model) {
        return Err(format!("{provider} does not offer the model {model}."));
    }
    if !effort.is_empty() && !offers("efforts", effort) {
        return Err(format!("{provider} does not offer {effort} effort."));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_grok_and_agy_model_lists() {
        let grok = parse_grok("You are logged in.\n\nDefault model: grok-4.7\n\nAvailable models:\n  * grok-4.7 (default)\n  - grok-4.6\n");
        assert_eq!(grok, vec![("grok-4.7".into(), "grok-4.7 (default)".into()), ("grok-4.6".into(), "grok-4.6".into())]);
        let agy = parse_agy("Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\n");
        assert_eq!(agy, vec![("gemini-4-neon-high".into(), "Gemini 4 Neon (High)".into())]);
    }

    #[test]
    fn parses_codex_debug_models_listed_only_with_their_efforts() {
        let text = r#"{"models":[
            {"slug":"gpt-6.3-astra","display_name":"GPT-6.3-Astra","visibility":"list","supported_reasoning_levels":[{"effort":"low"},{"effort":"medium"},{"effort":"ultra"}]},
            {"slug":"gpt-reserve","display_name":"GPT-Reserve","visibility":"hide","supported_reasoning_levels":[{"effort":"secret"}]},
            {"slug":"gpt-6-luna","display_name":"","visibility":"list","supported_reasoning_levels":[{"effort":"medium"},{"effort":"max"}]}
        ]}"#;
        let (models, efforts) = parse_codex(text).unwrap();
        assert_eq!(
            models,
            vec![("gpt-6.3-astra".into(), "GPT-6.3-Astra".into()), ("gpt-6-luna".into(), "gpt-6-luna".into())]
        );
        assert_eq!(efforts, vec!["low", "medium", "ultra", "max"]);
        assert!(parse_codex("not json").is_err());
        assert_eq!(parse_codex("{}").unwrap(), (vec![], vec![]));
    }

    #[test]
    fn claude_offers_family_aliases_and_rejects_others() {
        // Codex's list comes from its CLI; stand one in so the test does not run it.
        CACHE.lock().unwrap().get_or_insert_with(HashMap::new).insert(
            "Codex".into(),
            json!({"provider":"Codex","models":[{"id":"gpt-6.3-astra","label":"GPT-6.3-Astra"}],"efforts":["low","high","ultra"]}),
        );
        assert!(check("Claude", "opus", "max").is_ok());
        assert!(check("Claude", "", "").is_ok());
        assert!(check("Claude", "gpt-9", "").is_err());
        assert!(check("Claude", "opus", "turbo").is_err());
        assert!(check("Codex", "gpt-5.5-codex", "high").is_ok());
        assert!(check("Codex", "gpt --yolo", "").is_err());
        assert!(check("Codex", "", "turbo").is_err());
        assert!(check("Codex", "gpt-6.3-astra", "ultra").is_ok());
    }

    #[test]
    fn run_models_reports_nonzero_exit_instead_of_empty_ok() {
        #[cfg(windows)]
        {
            let dir = tempfile::TempDir::new().unwrap();
            let script = dir.path().join("fail.cmd");
            std::fs::write(&script, "@echo off\r\necho Not logged in 1>&2\r\nexit /b 1\r\n").unwrap();
            let res = run_models(&script);
            assert!(res.is_err());
            assert!(res.unwrap_err().contains("Not logged in"));
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let dir = tempfile::TempDir::new().unwrap();
            let script = dir.path().join("fail.sh");
            std::fs::write(&script, "#!/bin/sh\necho 'Not logged in' 1>&2\nexit 1\n").unwrap();
            let mut perms = std::fs::metadata(&script).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&script, perms).unwrap();
            let res = run_models(&script);
            assert!(res.is_err());
            assert!(res.unwrap_err().contains("Not logged in"));
        }
    }
}
