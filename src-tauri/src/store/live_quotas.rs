use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn user_home() -> Option<PathBuf> {
    env::var_os("USERPROFILE")
        .or_else(|| env::var_os("HOME"))
        .map(PathBuf::from)
}

fn parse_ts(v: &Value) -> Option<i64> {
    if let Some(text) = v.as_str() {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return None;
        }
        if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(trimmed) {
            return Some(dt.timestamp_millis());
        }
        if let Ok(n) = trimmed.parse::<f64>() {
            if n.is_finite() && n > 0.0 {
                return Some((if n < 1e12 { n * 1000.0 } else { n }) as i64);
            }
        }
        return None;
    }
    let n = v.as_f64()?;
    if !n.is_finite() || n <= 0.0 {
        return None;
    }
    Some((if n < 1e12 { n * 1000.0 } else { n }) as i64)
}

fn num_f64(v: &Value) -> Option<f64> {
    if let Some(n) = v.as_f64() {
        return n.is_finite().then_some(n);
    }
    if let Some(s) = v.as_str() {
        let cleaned = s.trim().trim_end_matches('%');
        if let Ok(n) = cleaned.parse::<f64>() {
            return n.is_finite().then_some(n);
        }
    }
    None
}

fn str_field<'a>(v: &'a Value, keys: &[&str]) -> Option<&'a str> {
    for k in keys {
        if let Some(s) = v.get(*k).and_then(Value::as_str).map(str::trim) {
            if !s.is_empty() {
                return Some(s);
            }
        }
    }
    None
}

fn clamp_pct(v: f64) -> f64 {
    (v.clamp(0.0, 100.0) * 10.0).round() / 10.0
}

// ---------------------------------------------------------------------------
// Secure native HTTPS helper via system curl (stdin config -K -)
// Tokens NEVER appear in command-line arguments.
// ---------------------------------------------------------------------------

fn curl_escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '"' => out.push_str("\\\""),
            '\r' | '\n' => {}
            other => out.push(other),
        }
    }
    out.push('"');
    out
}

fn http_json(
    method: &str,
    url: &str,
    headers: &[(&str, String)],
    body: Option<&str>,
    timeout_secs: u64,
) -> Result<Value, String> {
    #[cfg(windows)]
    let curl_bin = env::var_os("SystemRoot")
        .map(|sr| PathBuf::from(sr).join("System32").join("curl.exe"))
        .filter(|p| p.is_file())
        .unwrap_or_else(|| PathBuf::from("curl.exe"));
    #[cfg(not(windows))]
    let curl_bin = {
        let sys = PathBuf::from("/usr/bin/curl");
        if sys.is_file() {
            sys
        } else {
            PathBuf::from("curl")
        }
    };

    let mut cfg = String::new();
    cfg.push_str(&format!("url = {}\n", curl_escape(url)));
    cfg.push_str(&format!("request = {}\n", curl_escape(method)));
    cfg.push_str(&format!("max-time = {timeout_secs}\n"));
    cfg.push_str("connect-timeout = 6\n");
    cfg.push_str("silent\nshow-error\n");
    cfg.push_str("write-out = \"\\n__CENTURY_HTTP__%{http_code}\"\n");
    for (k, v) in headers {
        cfg.push_str(&format!("header = {}\n", curl_escape(&format!("{k}: {v}"))));
    }
    if let Some(payload) = body {
        cfg.push_str(&format!("data-raw = {}\n", curl_escape(payload)));
    }

    let mut cmd = Command::new(&curl_bin);
    cmd.args(["-K", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Could not launch curl: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(cfg.as_bytes());
    }
    let output = child
        .wait_with_output()
        .map_err(|e| format!("HTTP request failed: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let (raw_body, status_code) = match stdout.rsplit_once("\n__CENTURY_HTTP__") {
        Some((b, code)) => (b.trim(), code.trim().parse::<u16>().unwrap_or(0)),
        None => (stdout.trim(), 0),
    };
    if status_code == 401 || status_code == 403 {
        return Err(format!("Auth expired or unauthorized (HTTP {status_code})"));
    }
    if !(200..300).contains(&status_code) {
        let err_tail = String::from_utf8_lossy(&output.stderr).trim().to_owned();
        if !raw_body.is_empty() {
            if let Ok(v) = serde_json::from_str::<Value>(raw_body) {
                if let Some(msg) = v["error"]["message"]
                    .as_str()
                    .or_else(|| v["message"].as_str())
                    .or_else(|| v["detail"].as_str())
                {
                    return Err(format!("HTTP {status_code}: {msg}"));
                }
            }
        }
        return Err(if status_code > 0 {
            format!("HTTP {status_code}")
        } else if !err_tail.is_empty() {
            err_tail
        } else {
            "Network request failed".into()
        });
    }
    serde_json::from_str(raw_body).map_err(|e| format!("Invalid JSON response: {e}"))
}

// ---------------------------------------------------------------------------
// Credential Discovery (Native CLIs & Optional Local Credential Folders)
// ---------------------------------------------------------------------------

#[derive(Clone)]
struct DiscoveredCredential {
    id: String,
    provider: String, // "Claude" | "Codex" | "Grok" | "Kimi"
    label: String,
    access_token: String,
    account_id: Option<String>,
    user_id: Option<String>,
    plan_hint: Option<String>,
    auth_mode: Option<String>,
    expired_hint: bool,
}

fn is_token_expired(v: &Value, now: i64) -> bool {
    if let Some(exp) = parse_ts(&v["expired"]).or_else(|| parse_ts(&v["expiresAt"])) {
        return exp > 0 && exp < now - 15_000;
    }
    if let (Some(ts), Some(ei)) = (parse_ts(&v["timestamp"]), num_f64(&v["expires_in"])) {
        return (ts + ((ei * 1000.0) as i64)) < now - 15_000;
    }
    false
}

fn parse_cpa_credential(path: &Path, now: i64) -> Option<DiscoveredCredential> {
    let raw = fs::read_to_string(path).ok()?;
    let v: Value = serde_json::from_str(&raw).ok()?;
    if v["disabled"].as_bool() == Some(true) {
        return None;
    }
    let raw_type = str_field(&v, &["type", "provider", "account_type"])?
        .to_lowercase()
        .replace('_', "-");
    let provider = match raw_type.as_str() {
        // Antigravity OAuth tokens must never be extracted or used outside the official runtime.
        "claude" | "anthropic" => "Claude",
        "codex" | "openai" => "Codex",
        "xai" | "x-ai" | "grok" => "Grok",
        "kimi" | "kimi-ai" | "kimi-coding" => "Kimi",
        _ => return None,
    };
    let token = str_field(&v, &["access_token", "accessToken", "token"])
        .or_else(|| str_field(&v["tokens"], &["access_token", "accessToken"]))?
        .to_owned();
    let filename = path
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("credential.json")
        .to_owned();
    let email = str_field(&v, &["email", "account_email", "accountEmail"]).map(ToOwned::to_owned);
    let label = email.unwrap_or_else(|| filename.clone());
    let account_id = str_field(&v, &["account_id", "accountId", "chatgpt_account_id"])
        .or_else(|| str_field(&v["tokens"], &["account_id", "accountId"]))
        .map(ToOwned::to_owned);
    let user_id = str_field(&v, &["sub", "user_id", "userId"]).map(ToOwned::to_owned);
    Some(DiscoveredCredential {
        id: format!("cred:{provider}:{filename}"),
        provider: provider.to_owned(),
        label,
        access_token: token,
        account_id,
        user_id,
        plan_hint: str_field(&v, &["plan", "plan_type", "subscriptionType"]).map(ToOwned::to_owned),
        auth_mode: None,
        expired_hint: is_token_expired(&v, now),
    })
}

fn discover_credentials(extra_dirs: &[PathBuf]) -> (Vec<DiscoveredCredential>, Vec<String>) {
    let now = now_ms();
    let mut creds = Vec::new();
    let mut dirs_used = BTreeSet::new();

    // Only scan user-selected extra credential folders (never silently scrape Downloads/Desktop proxy pools)
    for dir in extra_dirs {
        if !dir.is_dir() {
            continue;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        let mut found_here = false;
        let mut json_files: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.extension().is_some_and(|ext| ext == "json") && p.is_file())
            .collect();
        json_files.sort();
        for file in json_files {
            if let Some(cred) = parse_cpa_credential(&file, now) {
                found_here = true;
                creds.push(cred);
            }
        }
        if found_here {
            dirs_used.insert(dir.to_string_lossy().into_owned());
        }
    }

    if let Some(home) = user_home() {
        // Antigravity OAuth credentials (~/.gemini/oauth_creds.json) are intentionally never
        // read or sent to internal endpoints; check live quota via `/usage` in the official `agy` CLI.

        // Native Claude Code credentials (~/.claude/.credentials.json)
        let claude_path = home.join(".claude").join(".credentials.json");
        if let Ok(raw) = fs::read_to_string(&claude_path) {
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                let oauth = &v["claudeAiOauth"];
                if let Some(token) = str_field(oauth, &["accessToken", "access_token"]) {
                    let sub = str_field(oauth, &["subscriptionType", "rateLimitTier"]).map(|s| {
                        match s.to_lowercase().as_str() {
                            t if t.contains("max") => "Max".to_owned(),
                            t if t.contains("pro") => "Pro".to_owned(),
                            t if t.contains("team") => "Team".to_owned(),
                            t if t.contains("free") => "Free".to_owned(),
                            other => other.to_owned(),
                        }
                    });
                    creds.push(DiscoveredCredential {
                        id: "native:Claude".into(),
                        provider: "Claude".into(),
                        label: "Claude Code · local CLI".into(),
                        access_token: token.to_owned(),
                        account_id: None,
                        user_id: None,
                        plan_hint: sub,
                        auth_mode: Some("oauth".into()),
                        expired_hint: is_token_expired(oauth, now),
                    });
                }
            }
        }

        // Native Codex CLI credentials (~/.codex/auth.json)
        let codex_path = home.join(".codex").join("auth.json");
        if let Ok(raw) = fs::read_to_string(&codex_path) {
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                let mode = str_field(&v, &["auth_mode"]).map(ToOwned::to_owned);
                if let Some(token) = str_field(&v["tokens"], &["access_token", "accessToken"])
                    .or_else(|| str_field(&v, &["access_token", "accessToken"]))
                {
                    creds.push(DiscoveredCredential {
                        id: "native:Codex".into(),
                        provider: "Codex".into(),
                        label: "Codex CLI · local account".into(),
                        access_token: token.to_owned(),
                        account_id: str_field(&v["tokens"], &["account_id", "accountId"])
                            .or_else(|| str_field(&v, &["account_id", "accountId"]))
                            .map(ToOwned::to_owned),
                        user_id: None,
                        plan_hint: None,
                        auth_mode: mode.or_else(|| Some("oauth".into())),
                        expired_hint: false,
                    });
                } else if mode.as_deref() == Some("apikey")
                    || str_field(&v, &["OPENAI_API_KEY"]).is_some()
                {
                    creds.push(DiscoveredCredential {
                        id: "native:Codex".into(),
                        provider: "Codex".into(),
                        label: "Codex CLI · API Key".into(),
                        access_token: String::new(),
                        account_id: None,
                        user_id: None,
                        plan_hint: Some("API Key".into()),
                        auth_mode: Some("apikey".into()),
                        expired_hint: false,
                    });
                }
            }
        }

        // Native Pi credentials (~/.pi/agent/auth.json -> Kimi Coding quota)
        let pi_auth = home.join(".pi").join("agent").join("auth.json");
        if let Ok(raw) = fs::read_to_string(&pi_auth) {
            if let Ok(v) = serde_json::from_str::<Value>(&raw) {
                if let Some(key) = str_field(&v["kimi-coding"], &["key", "access", "access_token"])
                {
                    creds.push(DiscoveredCredential {
                        id: "native:Kimi:pi".into(),
                        provider: "Kimi".into(),
                        label: "Kimi Coding · via Pi".into(),
                        access_token: key.to_owned(),
                        account_id: None,
                        user_id: None,
                        plan_hint: None,
                        auth_mode: Some("key".into()),
                        expired_hint: false,
                    });
                }
            }
        }
    }

    (creds, dirs_used.into_iter().collect())
}

// ---------------------------------------------------------------------------
// Provider Live Quota Fetchers
// ---------------------------------------------------------------------------

fn agy_info_card() -> Value {
    json!({
        "id": "native:Agy",
        "provider": "Agy",
        "label": "Antigravity CLI",
        "plan": null,
        "status": "info",
        "info": "Antigravity has no public quota API. Check live limits inside the official agy CLI using /usage or /quota (offline token stats appear below).",
        "groups": [],
        "fetchedAt": now_ms()
    })
}

fn fetch_claude_quota(cred: &DiscoveredCredential) -> Value {
    let headers = [
        ("Authorization", format!("Bearer {}", cred.access_token)),
        ("Content-Type", "application/json".into()),
        ("anthropic-beta", "oauth-2025-04-20".into()),
    ];

    let profile = http_json(
        "GET",
        "https://api.anthropic.com/api/oauth/profile",
        &headers,
        None,
        8,
    )
    .ok();

    let plan = profile
        .as_ref()
        .and_then(|v| {
            let acc = &v["account"];
            let org = &v["organization"];
            if acc["has_claude_max"].as_bool() == Some(true) {
                Some("Max".to_owned())
            } else if acc["has_claude_pro"].as_bool() == Some(true) {
                Some("Pro".to_owned())
            } else if str_field(org, &["organization_type"]) == Some("claude_team") {
                Some("Team".to_owned())
            } else if acc["has_claude_max"].as_bool() == Some(false)
                && acc["has_claude_pro"].as_bool() == Some(false)
            {
                Some("Free".to_owned())
            } else {
                None
            }
        })
        .or_else(|| cred.plan_hint.clone());

    let usage = match http_json(
        "GET",
        "https://api.anthropic.com/api/oauth/usage",
        &headers,
        None,
        10,
    ) {
        Ok(v) => v,
        Err(err) => {
            let msg = if cred.expired_hint {
                "Claude OAuth token expired — open Claude Code to refresh".into()
            } else {
                err
            };
            return json!({
                "id": cred.id,
                "provider": cred.provider,
                "label": cred.label,
                "plan": plan,
                "status": "error",
                "error": msg,
                "groups": [],
                "fetchedAt": now_ms()
            });
        }
    };

    let mut plan_rows = Vec::new();
    for (key, label) in [
        ("five_hour", "5-hour limit"),
        ("seven_day", "Weekly limit"),
        ("seven_day_opus", "Weekly Opus"),
        ("seven_day_sonnet", "Weekly Sonnet"),
        ("seven_day_oauth_apps", "Weekly OAuth Apps"),
        ("seven_day_cowork", "Weekly Cowork"),
        ("iguana_necktie", "Weekly Fable"),
    ] {
        let Some(win) = usage.get(key).filter(|w| w.is_object()) else {
            continue;
        };
        let Some(used) = num_f64(&win["utilization"]) else {
            continue;
        };
        let rem = clamp_pct(100.0 - used);
        let reset_at = parse_ts(&win["resets_at"]).or_else(|| parse_ts(&win["resetsAt"]));
        plan_rows.push(json!({
            "label": label,
            "remainingPercent": rem,
            "quotaAvailable": rem >= 100.0,
            "resetAtMs": reset_at
        }));
    }

    let mut groups = Vec::new();
    if !plan_rows.is_empty() {
        groups.push(json!({
            "title": "CLAUDE MODELS",
            "description": "Claude Code subscription usage windows",
            "rows": plan_rows
        }));
    }

    let extra = usage.get("extra_usage").or_else(|| usage.get("extraUsage"));
    if let Some(ex) = extra.filter(|e| {
        e["is_enabled"].as_bool() == Some(true) || e["isEnabled"].as_bool() == Some(true)
    }) {
        let used = num_f64(&ex["used_credits"]).or_else(|| num_f64(&ex["usedCredits"]));
        let limit = num_f64(&ex["monthly_limit"]).or_else(|| num_f64(&ex["monthlyLimit"]));
        let rem = num_f64(&ex["utilization"])
            .map(|u| clamp_pct(100.0 - u))
            .or_else(|| match (used, limit) {
                (Some(u), Some(l)) if l > 0.0 => Some(clamp_pct(((l - u) / l) * 100.0)),
                _ => None,
            });
        let detail = match (used, limit) {
            (Some(u), Some(l)) => Some(format!("${:.2} / ${:.2} used", u / 100.0, l / 100.0)),
            _ => None,
        };
        groups.push(json!({
            "title": "EXTRA USAGE",
            "description": detail.unwrap_or_default(),
            "rows": [{
                "label": "Monthly extra usage",
                "remainingPercent": rem,
                "quotaAvailable": false,
                "resetAtMs": Value::Null
            }]
        }));
    }

    json!({
        "id": cred.id,
        "provider": cred.provider,
        "label": cred.label,
        "plan": plan,
        "status": "ok",
        "groups": groups,
        "fetchedAt": now_ms()
    })
}

fn fetch_codex_quota(cred: &DiscoveredCredential) -> Value {
    if cred.auth_mode.as_deref() == Some("apikey") || cred.access_token.is_empty() {
        return json!({
            "id": cred.id,
            "provider": cred.provider,
            "label": cred.label,
            "plan": "API Key",
            "status": "info",
            "info": "Signed in with OPENAI_API_KEY (pay-as-you-go API billing, no ChatGPT plan window).",
            "groups": [],
            "fetchedAt": now_ms()
        });
    }

    let mut headers = vec![
        ("Authorization", format!("Bearer {}", cred.access_token)),
        ("Content-Type", "application/json".into()),
        ("User-Agent", "codex-tui/0.149.1".into()),
    ];
    if let Some(acc) = &cred.account_id {
        headers.push(("Chatgpt-Account-Id", acc.clone()));
    }

    let payload = match http_json(
        "GET",
        "https://chatgpt.com/backend-api/wham/usage",
        &headers,
        None,
        10,
    ) {
        Ok(v) => v,
        Err(err) => {
            return json!({
                "id": cred.id,
                "provider": cred.provider,
                "label": cred.label,
                "plan": cred.plan_hint,
                "status": "error",
                "error": err,
                "groups": [],
                "fetchedAt": now_ms()
            });
        }
    };

    let plan = str_field(&payload, &["plan_type", "planType"])
        .map(|p| {
            let mut chars = p.chars();
            match chars.next() {
                Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
                None => p.to_owned(),
            }
        })
        .or_else(|| cred.plan_hint.clone());

    let extract_rl = |rl: &Value| -> Vec<Value> {
        let mut out = Vec::new();
        for (slot, fallback) in [
            ("primary_window", "5-hour limit"),
            ("secondary_window", "Weekly limit"),
        ] {
            let win = rl.get(slot).or_else(|| {
                if slot == "primary_window" {
                    rl.get("primaryWindow")
                } else {
                    rl.get("secondaryWindow")
                }
            });
            let Some(w) = win.filter(|x| x.is_object()) else {
                continue;
            };
            let Some(used) = num_f64(&w["used_percent"]).or_else(|| num_f64(&w["usedPercent"]))
            else {
                continue;
            };
            let secs = num_f64(&w["limit_window_seconds"])
                .or_else(|| num_f64(&w["limitWindowSeconds"]))
                .map(|s| s.round() as i64);
            let label = match secs {
                Some(18_000) => "5-hour limit".into(),
                Some(604_800) => "Weekly limit".into(),
                Some(s) if s >= 28 * 86_400 => "Monthly limit".into(),
                _ => fallback.to_owned(),
            };
            let reset_at = parse_ts(&w["reset_at"])
                .or_else(|| parse_ts(&w["resetAt"]))
                .or_else(|| {
                    num_f64(&w["reset_after_seconds"])
                        .or_else(|| num_f64(&w["resetAfterSeconds"]))
                        .map(|s| now_ms() + (s * 1000.0) as i64)
                });
            let rem = clamp_pct(100.0 - used);
            out.push(json!({
                "label": label,
                "remainingPercent": rem,
                "quotaAvailable": rem >= 100.0,
                "resetAtMs": reset_at
            }));
        }
        out
    };

    let mut groups = Vec::new();
    if let Some(rl) = payload
        .get("rate_limit")
        .or_else(|| payload.get("rateLimit"))
    {
        let rows = extract_rl(rl);
        if !rows.is_empty() {
            groups.push(json!({
                "title": "CODEX MODELS",
                "description": "ChatGPT Codex subscription rate limits",
                "rows": rows
            }));
        }
    }
    if let Some(cr) = payload
        .get("code_review_rate_limit")
        .or_else(|| payload.get("codeReviewRateLimit"))
    {
        let rows = extract_rl(cr);
        if !rows.is_empty() {
            groups.push(json!({
                "title": "CODE REVIEW",
                "description": "Automated code review allowance",
                "rows": rows
            }));
        }
    }

    json!({
        "id": cred.id,
        "provider": cred.provider,
        "label": cred.label,
        "plan": plan,
        "status": "ok",
        "groups": groups,
        "fetchedAt": now_ms()
    })
}

fn fetch_kimi_quota(cred: &DiscoveredCredential) -> Value {
    let headers = [
        ("Authorization", format!("Bearer {}", cred.access_token)),
        ("Accept", "application/json".into()),
    ];
    let payload = match http_json(
        "GET",
        "https://api.kimi.com/coding/v1/usages",
        &headers,
        None,
        10,
    ) {
        Ok(v) => v,
        Err(err) => {
            return json!({
                "id": cred.id,
                "provider": cred.provider,
                "label": cred.label,
                "plan": cred.plan_hint,
                "status": "error",
                "error": err,
                "groups": [],
                "fetchedAt": now_ms()
            });
        }
    };

    let mut rows = Vec::new();
    let mut items: Vec<Value> = payload["limits"].as_array().cloned().unwrap_or_default();
    if payload["usage"].is_object() {
        let mut u = payload["usage"].clone();
        if u.get("label").is_none() {
            u["label"] = json!("Weekly limit");
        }
        items.push(u);
    }
    for (idx, raw) in items.iter().enumerate() {
        let detail = if raw["detail"].is_object() {
            &raw["detail"]
        } else {
            raw
        };
        let limit = num_f64(&detail["limit"]);
        let used =
            num_f64(&detail["used"]).or_else(|| match (limit, num_f64(&detail["remaining"])) {
                (Some(l), Some(r)) => Some((l - r).max(0.0)),
                _ => None,
            });
        let Some(lim) = limit.filter(|l| *l > 0.0) else {
            continue;
        };
        let rem = clamp_pct(((lim - used.unwrap_or(0.0)).max(0.0) / lim) * 100.0);
        let label = str_field(raw, &["label", "name", "title", "scope"])
            .or_else(|| str_field(detail, &["name", "title", "scope"]))
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| format!("Limit {}", idx + 1));
        let reset_at = parse_ts(&detail["reset_at"])
            .or_else(|| parse_ts(&detail["resetAt"]))
            .or_else(|| parse_ts(&detail["reset_time"]))
            .or_else(|| {
                num_f64(&detail["reset_in"])
                    .or_else(|| num_f64(&detail["ttl"]))
                    .map(|s| now_ms() + (s * 1000.0) as i64)
            });
        rows.push(json!({
            "label": label,
            "remainingPercent": rem,
            "quotaAvailable": rem >= 100.0,
            "resetAtMs": reset_at,
            "detail": format!("{} / {}", used.unwrap_or(0.0).round() as i64, lim.round() as i64)
        }));
    }

    let groups = if rows.is_empty() {
        Vec::new()
    } else {
        vec![json!({
            "title": "KIMI CODING",
            "description": "Kimi Coding plan allowances",
            "rows": rows
        })]
    };

    json!({
        "id": cred.id,
        "provider": cred.provider,
        "label": cred.label,
        "plan": cred.plan_hint.clone().or_else(|| Some("Coding".into())),
        "status": "ok",
        "groups": groups,
        "fetchedAt": now_ms()
    })
}

fn fetch_grok_quota(cred: &DiscoveredCredential) -> Value {
    let mut headers = vec![
        ("Authorization", format!("Bearer {}", cred.access_token)),
        ("x-xai-token-auth", "xai-grok-cli".into()),
        ("x-grok-client-version", "0.2.91".into()),
        ("Accept", "*/*".into()),
    ];
    if let Some(uid) = &cred.user_id {
        headers.push(("x-userid", uid.clone()));
    }
    let payload = match http_json(
        "GET",
        "https://cli-chat-proxy.grok.com/v1/billing?format=credits",
        &headers,
        None,
        10,
    ) {
        Ok(v) => v,
        Err(err) => {
            return json!({
                "id": cred.id,
                "provider": cred.provider,
                "label": cred.label,
                "plan": cred.plan_hint,
                "status": "error",
                "error": err,
                "groups": [],
                "fetchedAt": now_ms()
            });
        }
    };
    let cfg = if payload["config"].is_object() {
        &payload["config"]
    } else {
        &payload
    };
    let mut rows = Vec::new();
    if let Some(used) = num_f64(&cfg["usagePercent"]).or_else(|| num_f64(&cfg["usedPercent"])) {
        let rem = clamp_pct(100.0 - used);
        rows.push(json!({
            "label": "Weekly limit",
            "remainingPercent": rem,
            "quotaAvailable": rem >= 100.0,
            "resetAtMs": parse_ts(&cfg["periodEnd"]).or_else(|| parse_ts(&cfg["billingPeriodEnd"]))
        }));
    }
    let groups = if rows.is_empty() {
        Vec::new()
    } else {
        vec![json!({
            "title": "GROK MODELS",
            "description": "xAI Grok CLI billing quota",
            "rows": rows
        })]
    };
    json!({
        "id": cred.id,
        "provider": cred.provider,
        "label": cred.label,
        "plan": cred.plan_hint.clone().or_else(|| Some("SuperGrok".into())),
        "status": "ok",
        "groups": groups,
        "fetchedAt": now_ms()
    })
}

fn fetch_one(cred: &DiscoveredCredential) -> Value {
    match cred.provider.as_str() {
        "Claude" => fetch_claude_quota(cred),
        "Codex" => fetch_codex_quota(cred),
        "Kimi" => fetch_kimi_quota(cred),
        "Grok" => fetch_grok_quota(cred),
        _ => json!({
            "id": cred.id,
            "provider": cred.provider,
            "label": cred.label,
            "status": "error",
            "error": "Unsupported provider",
            "groups": [],
            "fetchedAt": now_ms()
        }),
    }
}

pub(crate) fn fetch_live_quotas(payload: &Value) -> Value {
    let extra_dirs: Vec<PathBuf> = payload["credentialDirs"]
        .as_array()
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(PathBuf::from)
                .collect()
        })
        .unwrap_or_default();
    let only_id = payload["accountId"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let (mut creds, scanned_dirs) = discover_credentials(&extra_dirs);
    if let Some(target) = only_id {
        creds.retain(|c| c.id == target);
    }

    let mut results: Vec<Value> = std::thread::scope(|scope| {
        let handles: Vec<_> = creds
            .iter()
            .map(|cred| scope.spawn(move || fetch_one(cred)))
            .collect();
        handles.into_iter().filter_map(|h| h.join().ok()).collect()
    });

    if (only_id.is_none() || only_id == Some("native:Agy"))
        && crate::store::local_usage::find_native_executable("Agy").is_ok()
    {
        results.push(agy_info_card());
    }

    json!({
        "fetchedAt": now_ms(),
        "scannedDirs": scanned_dirs,
        "accounts": results
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_extracts_antigravity_oauth_credentials_from_imported_folders() {
        let dir = tempfile::tempdir().unwrap();
        let agy_cred = dir.path().join("antigravity-user.json");
        fs::write(
            &agy_cred,
            r#"{"type":"antigravity","email":"user@example.com","access_token":"secret-token"}"#,
        )
        .unwrap();
        assert!(parse_cpa_credential(&agy_cred, now_ms()).is_none());

        let info = agy_info_card();
        assert_eq!(info["provider"], "Agy");
        assert_eq!(info["status"], "info");
        assert!(info["info"].as_str().unwrap().contains("/usage"));
    }
}
