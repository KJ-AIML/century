//! Phone notifications ("Tell my phone" — Round 2).
//!
//! Sends a minimal alert to the owner's phone via Telegram, Discord, or ntfy when an item has
//! waited on the owner for 2 minutes with no human interaction on this computer.
//!
//! Security & privacy invariants:
//! - All secrets (Telegram bot token + chat ID, Discord webhook URL, ntfy server + topic + token)
//!   live exclusively in the OS keyring (`Century.PhoneNotify`). They are NEVER written to SQLite,
//!   logs, error strings, snapshots, or returned to the UI.
//! - Notification payloads contain ONLY agent name, card title, and kind of wait — never commands,
//!   prompt text, question bodies, or paths.
//! - HTTPS only (except ntfy on `http://127.0.0.1`), Discord restricted to Discord's own domains
//!   and webhook paths, redirects disabled (`max_redirects(0)`), and a strict request timeout.
//! - Each waiting item is sent at most once; answered items before 2 minutes are never sent.
//! - Transient failures retry up to 3 times with increasing backoff; 5 consecutive failed items
//!   auto-disable notifications and store a sanitized reason for Needs you to display.
use crate::store::phone_notify::WaitingItem;
use crate::store::Store;
use serde_json::{json, Value};
use std::fmt;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const KEYRING_SERVICE: &str = "Century.PhoneNotify";
const KEYRING_ACCOUNT: &str = "default";
const VAULT_LOCKED: &str = "Device vault is locked or unavailable.";

/// How long an item must wait (and how long since the last human touch) before alerting the phone.
pub const WAIT_DELAY_MS: i64 = 120_000;
/// Increasing backoff delays (ms) for up to 3 retries after an initial failure.
pub const RETRY_BACKOFFS_MS: [i64; 3] = [10_000, 30_000, 90_000];
/// Consecutive permanently failed items before auto-disabling phone notifications.
pub const MAX_CONSECUTIVE_FAILURES: i64 = 5;
const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);
const POLL_INTERVAL: Duration = Duration::from_secs(5);
const STOP_SLICE: Duration = Duration::from_millis(250);

const DISCORD_HOSTS: &[&str] = &[
    "discord.com",
    "discordapp.com",
    "canary.discord.com",
    "ptb.discord.com",
];

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

// ------------------------------------------------------------------ keyring vault

pub trait Vault: Send + Sync {
    fn read(&self) -> Result<Option<String>, String>;
    fn write(&self, secret: &str) -> Result<(), String>;
    fn delete(&self) -> Result<(), String>;
}

pub struct OsKeyring;

fn keyring_entry() -> Result<keyring::Entry, String> {
    // Never select keyring's fallback mock store on unsupported platforms.
    if !cfg!(any(
        target_os = "windows",
        target_os = "macos",
        target_os = "linux"
    )) {
        return Err(VAULT_LOCKED.into());
    }
    keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT).map_err(|_| VAULT_LOCKED.into())
}

impl Vault for OsKeyring {
    fn read(&self) -> Result<Option<String>, String> {
        match keyring_entry()?.get_password() {
            Ok(val) => Ok(Some(val)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(VAULT_LOCKED.into()),
        }
    }

    fn write(&self, secret: &str) -> Result<(), String> {
        keyring_entry()?.set_password(secret).map_err(|_| VAULT_LOCKED.into())
    }

    fn delete(&self) -> Result<(), String> {
        match keyring_entry()?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(VAULT_LOCKED.into()),
        }
    }
}

// ------------------------------------------------------------------ validated secret config

#[derive(Clone, PartialEq, Eq)]
pub enum SecretConfig {
    Telegram {
        bot_token: String,
        chat_id: String,
    },
    Discord {
        webhook_url: String,
    },
    Ntfy {
        server: String,
        topic: String,
        token: Option<String>,
    },
}

// Manual Debug ensures secrets can never be formatted into logs or panics.
impl fmt::Debug for SecretConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "SecretConfig({}:<redacted>)", self.app_name())
    }
}

impl SecretConfig {
    pub fn app_name(&self) -> &'static str {
        match self {
            Self::Telegram { .. } => "telegram",
            Self::Discord { .. } => "discord",
            Self::Ntfy { .. } => "ntfy",
        }
    }

    pub fn to_secret_json(&self) -> String {
        match self {
            Self::Telegram { bot_token, chat_id } => json!({
                "app": "telegram",
                "botToken": bot_token,
                "chatId": chat_id,
            })
            .to_string(),
            Self::Discord { webhook_url } => json!({
                "app": "discord",
                "webhookUrl": webhook_url,
            })
            .to_string(),
            Self::Ntfy { server, topic, token } => {
                let mut v = json!({
                    "app": "ntfy",
                    "server": server,
                    "topic": topic,
                });
                if let Some(tok) = token {
                    v["token"] = json!(tok);
                }
                v.to_string()
            }
        }
    }

    pub fn from_secret_json(raw: &str) -> Result<Self, String> {
        let v: Value = serde_json::from_str(raw)
            .map_err(|_| "Stored phone notification configuration is corrupted.")?;
        validate_config(&v).map_err(|_| "Stored phone notification configuration is corrupted.".into())
    }
}

fn validate_telegram(p: &Value) -> Result<SecretConfig, String> {
    let token = p["botToken"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Enter the Telegram bot token.")?;
    if token.len() > 256 || token.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Invalid Telegram bot token.".into());
    }
    let Some((bot_id, secret)) = token.split_once(':') else {
        return Err("Invalid Telegram bot token format.".into());
    };
    if bot_id.len() < 5
        || bot_id.len() > 20
        || !bot_id.bytes().all(|b| b.is_ascii_digit())
        || secret.len() < 10
        || secret.len() > 128
        || !secret.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
    {
        return Err("Invalid Telegram bot token format.".into());
    }

    let chat_id = p["chatId"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Enter the Telegram chat ID.")?;
    let numeric = {
        let digits = chat_id.strip_prefix('-').unwrap_or(chat_id);
        !digits.is_empty() && digits.len() <= 32 && digits.bytes().all(|b| b.is_ascii_digit())
    };
    let username = chat_id
        .strip_prefix('@')
        .is_some_and(|u| u.len() >= 3 && u.len() <= 64 && u.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_'));
    if !numeric && !username {
        return Err("Invalid Telegram chat ID.".into());
    }

    Ok(SecretConfig::Telegram {
        bot_token: token.to_owned(),
        chat_id: chat_id.to_owned(),
    })
}

fn validate_discord(p: &Value) -> Result<SecretConfig, String> {
    let raw = p["webhookUrl"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Enter the Discord webhook URL.")?;
    if raw.len() > 512 || raw.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Invalid Discord webhook URL.".into());
    }
    let url = tauri::Url::parse(raw).map_err(|_| "Invalid Discord webhook URL.")?;
    if url.scheme() != "https" {
        return Err("Discord webhook URL must use HTTPS.".into());
    }
    if !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() || url.port().is_some() {
        return Err("Invalid Discord webhook URL.".into());
    }
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    if !DISCORD_HOSTS.contains(&host.as_str()) {
        return Err("Discord webhook URL must be on a Discord domain.".into());
    }
    let segments: Vec<&str> = url.path().split('/').filter(|s| !s.is_empty()).collect();
    let valid_path = match segments.as_slice() {
        ["api", "webhooks", id, token] => {
            !id.is_empty()
                && id.len() <= 32
                && id.bytes().all(|b| b.is_ascii_digit())
                && token.len() >= 10
                && token.len() <= 200
                && token.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        }
        ["api", ver, "webhooks", id, token] => {
            ver.starts_with('v')
                && ver.len() >= 2
                && ver[1..].bytes().all(|b| b.is_ascii_digit())
                && !id.is_empty()
                && id.len() <= 32
                && id.bytes().all(|b| b.is_ascii_digit())
                && token.len() >= 10
                && token.len() <= 200
                && token.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
        }
        _ => false,
    };
    if !valid_path {
        return Err("Invalid Discord webhook path.".into());
    }
    // Allow no query or only `thread_id=<digits>` (for Discord forum/thread webhooks).
    for (k, v) in url.query_pairs() {
        if k != "thread_id" || v.is_empty() || v.len() > 32 || !v.bytes().all(|b| b.is_ascii_digit()) {
            return Err("Invalid Discord webhook query parameter.".into());
        }
    }
    Ok(SecretConfig::Discord {
        webhook_url: url.as_str().to_owned(),
    })
}

fn validate_ntfy(p: &Value) -> Result<SecretConfig, String> {
    let raw_server = p["server"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Enter the ntfy server address.")?;
    if raw_server.len() > 256 || raw_server.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("Invalid ntfy server address.".into());
    }
    let authority = raw_server
        .split_once("://")
        .ok_or("Invalid ntfy server address.")?
        .1
        .trim_end_matches('/');
    if authority.contains(['@', '\\', '/', '?', '#']) {
        return Err("Enter an ntfy server origin without credentials, path or query.".into());
    }
    let url = tauri::Url::parse(raw_server).map_err(|_| "Invalid ntfy server address.")?;
    let host = url.host_str().ok_or("Invalid ntfy server address.")?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
        || url.port() == Some(0)
    {
        return Err("Enter an ntfy server origin without credentials, path or query.".into());
    }
    let allowed_scheme = url.scheme() == "https" || (url.scheme() == "http" && host == "127.0.0.1");
    if !allowed_scheme {
        return Err("HTTPS is required (http://127.0.0.1 is allowed for local ntfy).".into());
    }

    let topic = p["topic"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or("Enter the ntfy topic.")?;
    if topic.len() > 128
        || topic == "."
        || topic == ".."
        || !topic
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err("Invalid ntfy topic.".into());
    }

    let token = match p.get("token").and_then(Value::as_str).map(str::trim) {
        Some(t) if !t.is_empty() => {
            if t.len() > 512 || t.chars().any(char::is_control) {
                return Err("Invalid ntfy token.".into());
            }
            Some(t.to_owned())
        }
        _ => None,
    };

    Ok(SecretConfig::Ntfy {
        server: url.origin().ascii_serialization(),
        topic: topic.to_owned(),
        token,
    })
}

pub fn validate_lang(raw: &str) -> Result<&'static str, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "en" => Ok("en"),
        "th" => Ok("th"),
        _ => Err("Unsupported language. Use en or th.".into()),
    }
}

pub fn validate_config(p: &Value) -> Result<SecretConfig, String> {
    let app = p["app"]
        .as_str()
        .map(|s| s.trim().to_ascii_lowercase())
        .ok_or("Choose a notification app: telegram, discord or ntfy.")?;
    match app.as_str() {
        "telegram" => validate_telegram(p),
        "discord" => validate_discord(p),
        "ntfy" => validate_ntfy(p),
        _ => Err("Unsupported notification app. Choose telegram, discord or ntfy.".into()),
    }
}

// ------------------------------------------------------------------ minimal privacy-safe message

fn clean_label(text: &str, max: usize) -> String {
    let mut out = String::with_capacity(text.len().min(max * 4));
    for ch in text.chars() {
        if ch.is_control() || ch.is_whitespace() {
            if !out.ends_with(' ') && !out.is_empty() {
                out.push(' ');
            }
        } else {
            out.push(ch);
        }
    }
    let trimmed = out.trim();
    match trimmed.char_indices().nth(max) {
        Some((end, _)) => format!("{}…", trimmed[..end].trim_end()),
        None => trimmed.to_owned(),
    }
}

/// Escapes Discord markdown metacharacters and breaks auto-link patterns so untrusted agent or
/// card names always render as plain literal text (never clickable links or formatted markdown).
pub fn escape_discord_plain(text: &str) -> String {
    // Break auto-link detection on http://, https://, and www. with a zero-width space.
    let mut broken = String::with_capacity(text.len() + 8);
    let mut rest = text;
    while !rest.is_empty() {
        let lower = rest.to_ascii_lowercase();
        if lower.starts_with("https://") {
            broken.push_str(&rest[..8]);
            broken.push('\u{200B}');
            rest = &rest[8..];
        } else if lower.starts_with("http://") {
            broken.push_str(&rest[..7]);
            broken.push('\u{200B}');
            rest = &rest[7..];
        } else if lower.starts_with("www.") {
            broken.push_str(&rest[..4]);
            broken.push('\u{200B}');
            rest = &rest[4..];
        } else {
            let ch = rest.chars().next().unwrap();
            broken.push(ch);
            rest = &rest[ch.len_utf8()..];
        }
    }
    let mut out = String::with_capacity(broken.len() + 8);
    for ch in broken.chars() {
        if matches!(ch, '\\' | '*' | '_' | '~' | '`' | '|' | '>' | '[' | ']' | '(' | ')') {
            out.push('\\');
        }
        out.push(ch);
    }
    out
}

/// Builds the notification text from ONLY agent name, card title and kind of wait.
/// Commands, prompt text, question bodies and paths are never accepted or included.
pub fn format_waiting_message(item: &WaitingItem, lang: &str, discord_plain: bool) -> String {
    let raw_agent = clean_label(&item.agent, 60);
    let raw_agent = if raw_agent.is_empty() {
        if lang == "th" { "เอเจนต์" } else { "An agent" }
    } else {
        &raw_agent
    };
    let agent = if discord_plain {
        escape_discord_plain(raw_agent)
    } else {
        raw_agent.to_owned()
    };
    let card = item
        .card
        .as_deref()
        .map(|c| clean_label(c, 80))
        .filter(|c| !c.is_empty())
        .map(|c| if discord_plain { escape_discord_plain(&c) } else { c });

    if lang == "th" {
        let phrase = match item.wait_kind.as_str() {
            "question" | "input" => "รอคำตอบจากคุณ",
            "setup" => "รอคุณอนุมัติการตั้งค่า",
            "context_full" => "หยุดเพราะบริบทเต็ม",
            "limit" => "หยุดเพราะโควตาหมด",
            "plan_out" => "หมดโควตา เอเจนต์ที่ใช้อยู่หยุดทั้งหมด",
            "plan_back" => "กลับมาใช้ได้แล้ว เลือกว่าจะเริ่มเอเจนต์ที่ไหน",
            _ => "รอคุณอนุมัติ",
        };
        match card {
            Some(c) => format!("Century: {agent} {phrase} ที่การ์ด \"{c}\""),
            None => format!("Century: {agent} {phrase}"),
        }
    } else {
        let phrase = match item.wait_kind.as_str() {
            "question" => "is waiting for your answer",
            "input" => "is waiting for your input",
            "setup" => "is waiting for setup approval",
            "context_full" => "stopped because its context is full",
            "limit" => "stopped because its plan limit is used up",
            "plan_out" => "is out of quota, and its agents are stopped",
            "plan_back" => "has quota again. Choose which agents start",
            _ => "is waiting for approval",
        };
        match card {
            Some(c) => format!("Century: {agent} {phrase} on \"{c}\"."),
            None => format!("Century: {agent} {phrase}."),
        }
    }
}

pub fn format_test_message(lang: &str) -> &'static str {
    if lang == "th" {
        "Century: ทดสอบการแจ้งเตือนจากเครื่องนี้"
    } else {
        "Century: test notification from this computer."
    }
}

// ------------------------------------------------------------------ HTTP delivery

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DeliveryError {
    pub message: String,
    pub retryable: bool,
}

impl DeliveryError {
    fn transient(msg: impl Into<String>) -> Self {
        Self { message: msg.into(), retryable: true }
    }
    fn permanent(msg: impl Into<String>) -> Self {
        Self { message: msg.into(), retryable: false }
    }
}

pub trait Sender: Send + Sync {
    fn send(&self, cfg: &SecretConfig, text: &str) -> Result<(), DeliveryError>;
}

pub struct HttpSender {
    timeout: Duration,
    #[cfg(test)]
    test_origin: Option<String>,
}

impl HttpSender {
    pub fn live() -> Self {
        Self {
            timeout: REQUEST_TIMEOUT,
            #[cfg(test)]
            test_origin: None,
        }
    }

    #[cfg(test)]
    fn with_test_origin(origin: String, timeout: Duration) -> Self {
        Self {
            timeout,
            test_origin: Some(origin),
        }
    }

    fn resolve_url(&self, real_url: String) -> String {
        #[cfg(test)]
        if let Some(origin) = &self.test_origin {
            if let Ok(parsed) = tauri::Url::parse(&real_url) {
                let mut out = format!("{}{}", origin.trim_end_matches('/'), parsed.path());
                if let Some(q) = parsed.query() {
                    out.push('?');
                    out.push_str(q);
                }
                return out;
            }
        }
        real_url
    }
}

fn map_ureq_error(err: &ureq::Error) -> DeliveryError {
    // NEVER format `err` directly: its Display/Debug may contain the request URL with secrets.
    match err {
        ureq::Error::Timeout(_) => DeliveryError::transient("Timed out reaching the notification service."),
        ureq::Error::RedirectFailed => DeliveryError::permanent("Redirects are not allowed."),
        ureq::Error::Tls(_) => DeliveryError::transient("TLS error connecting to the notification service."),
        ureq::Error::HostNotFound | ureq::Error::ConnectionFailed | ureq::Error::Io(_) => {
            DeliveryError::transient("Could not connect to the notification service.")
        }
        _ => DeliveryError::transient("Notification request failed."),
    }
}

fn check_status(code: u16) -> Result<(), DeliveryError> {
    match code {
        200..=299 => Ok(()),
        300..=399 => Err(DeliveryError::permanent("Redirects are not allowed.")),
        401 | 403 => Err(DeliveryError::permanent(format!(
            "Notification service rejected the credentials (HTTP {code})."
        ))),
        404 => Err(DeliveryError::permanent(
            "Notification target was not found (HTTP 404).",
        )),
        429 => Err(DeliveryError::transient(
            "Notification service rate-limited the request (HTTP 429).",
        )),
        400..=499 => Err(DeliveryError::permanent(format!(
            "Notification service rejected the request (HTTP {code})."
        ))),
        _ => Err(DeliveryError::transient(format!(
            "Notification service returned HTTP {code}."
        ))),
    }
}

impl Sender for HttpSender {
    fn send(&self, cfg: &SecretConfig, text: &str) -> Result<(), DeliveryError> {
        let agent: ureq::Agent = ureq::Agent::config_builder()
            .proxy(None)
            .max_redirects(0)
            .http_status_as_error(false)
            .timeout_global(Some(self.timeout))
            .build()
            .into();

        let response = match cfg {
            SecretConfig::Telegram { bot_token, chat_id } => {
                let url = self.resolve_url(format!("https://api.telegram.org/bot{bot_token}/sendMessage"));
                let body = json!({
                    "chat_id": chat_id,
                    "text": text,
                    "link_preview_options": { "is_disabled": true },
                })
                .to_string();
                agent
                    .post(&url)
                    .header("Content-Type", "application/json")
                    .send(body.as_bytes())
                    .map_err(|e| map_ureq_error(&e))?
            }
            SecretConfig::Discord { webhook_url } => {
                let url = self.resolve_url(webhook_url.clone());
                let body = json!({
                    "content": text,
                    "allowed_mentions": { "parse": [] },
                })
                .to_string();
                agent
                    .post(&url)
                    .header("Content-Type", "application/json")
                    .send(body.as_bytes())
                    .map_err(|e| map_ureq_error(&e))?
            }
            SecretConfig::Ntfy { server, topic, token } => {
                let url = self.resolve_url(format!("{server}/{topic}"));
                let mut req = agent
                    .post(&url)
                    .header("Content-Type", "text/plain; charset=utf-8")
                    .header("Title", "Century");
                if let Some(tok) = token {
                    req = req.header("Authorization", format!("Bearer {tok}"));
                }
                req.send(text.as_bytes()).map_err(|e| map_ureq_error(&e))?
            }
        };

        check_status(response.status().as_u16())
    }
}

// ------------------------------------------------------------------ engine & background desk

#[derive(Clone, Copy, Debug)]
pub struct Timing {
    pub wait_delay_ms: i64,
    pub retry_backoffs_ms: [i64; 3],
    pub max_consecutive_failures: i64,
}

impl Default for Timing {
    fn default() -> Self {
        Self {
            wait_delay_ms: WAIT_DELAY_MS,
            retry_backoffs_ms: RETRY_BACKOFFS_MS,
            max_consecutive_failures: MAX_CONSECUTIVE_FAILURES,
        }
    }
}

pub struct PhoneEngine {
    store: Store,
    vault: Arc<dyn Vault>,
    sender: Arc<dyn Sender>,
    changed: Arc<dyn Fn() + Send + Sync>,
    timing: Timing,
    work_lock: Mutex<()>,
}

impl PhoneEngine {
    pub fn new(
        store: Store,
        vault: Arc<dyn Vault>,
        sender: Arc<dyn Sender>,
        changed: Arc<dyn Fn() + Send + Sync>,
        timing: Timing,
    ) -> Self {
        Self {
            store,
            vault,
            sender,
            changed,
            timing,
            work_lock: Mutex::new(()),
        }
    }

    pub fn status(&self) -> Result<Value, String> {
        Ok(self.store.phone_notify_status()?.to_json())
    }

    pub fn save(&self, p: &Value) -> Result<Value, String> {
        let _guard = self.work_lock.lock().unwrap_or_else(|e| e.into_inner());
        let parsed_lang = match p.get("lang") {
            Some(Value::String(s)) => Some(validate_lang(s)?),
            Some(Value::Null) | None => None,
            Some(_) => return Err("Unsupported language. Use en or th.".into()),
        };
        // Update enabled and/or lang on an existing config (or lang alone) without re-entering secrets.
        if p.get("app").is_none() {
            let enabled = match p.get("enabled") {
                Some(Value::Bool(b)) => Some(*b),
                Some(_) => return Err("enabled must be a boolean.".into()),
                None => None,
            };
            if enabled.is_some() || parsed_lang.is_some() {
                if enabled == Some(true) && self.load_secret()?.is_none() {
                    return Err("Saved phone notification credentials are missing. Re-enter them to enable.".into());
                }
                let st = self.store.phone_notify_update_prefs(enabled, parsed_lang)?;
                (self.changed)();
                return Ok(st.to_json());
            }
        }
        let cfg = validate_config(p)?;
        let enabled = p.get("enabled").and_then(Value::as_bool).unwrap_or(true);
        let lang = parsed_lang.unwrap_or("en");
        self.vault.write(&cfg.to_secret_json())?;
        let st = self.store.phone_notify_save_meta(cfg.app_name(), enabled, lang)?;
        (self.changed)();
        Ok(st.to_json())
    }

    pub fn delete(&self) -> Result<Value, String> {
        let _guard = self.work_lock.lock().unwrap_or_else(|e| e.into_inner());
        self.vault.delete()?;
        let st = self.store.phone_notify_delete_meta()?;
        (self.changed)();
        Ok(st.to_json())
    }

    pub fn send_test(&self, p: &Value) -> Result<Value, String> {
        let lang = match p.get("lang") {
            Some(Value::String(s)) => validate_lang(s)?.to_owned(),
            Some(Value::Null) | None => self
                .store
                .phone_notify_status()
                .map(|s| s.lang)
                .unwrap_or_else(|_| "en".to_owned()),
            Some(_) => return Err("Unsupported language. Use en or th.".into()),
        };
        let (cfg, using_saved) = if p.get("app").is_some() {
            (validate_config(p)?, false)
        } else {
            let saved = self
                .load_secret()?
                .ok_or_else(|| "Configure a phone notification app before sending a test.".to_owned())?;
            (saved, true)
        };
        let app = cfg.app_name();
        self.sender
            .send(&cfg, format_test_message(&lang))
            .map_err(|e| e.message)?;
        if using_saved {
            let _ = self.store.phone_notify_record_test_ok();
            (self.changed)();
        }
        Ok(json!({"ok": true, "app": app}))
    }

    fn load_secret(&self) -> Result<Option<SecretConfig>, String> {
        let Some(raw) = self.vault.read()? else {
            return Ok(None);
        };
        Ok(Some(SecretConfig::from_secret_json(&raw)?))
    }

    /// Evaluates waiting items at `now_ms`. Sends notifications for items waiting >= 2 min when
    /// no human has touched this computer in the last 2 min, retries transient failures up to
    /// 3 times with increasing backoff, and auto-disables after 5 consecutive failed items.
    /// Returns the number of notifications sent in this tick.
    pub fn tick_at(&self, now_ms: i64) -> usize {
        let Ok(_guard) = self.work_lock.try_lock() else {
            return 0;
        };
        let Ok(status) = self.store.phone_notify_status() else {
            return 0;
        };
        if !status.configured || !status.enabled {
            return 0;
        }
        let items = match self.store.phone_notify_waiting_items() {
            Ok(v) => v,
            Err(_) => return 0,
        };
        let active_keys: Vec<String> = items.iter().map(|i| i.item_key.clone()).collect();
        let _ = self.store.phone_notify_prune(&active_keys, now_ms);

        // User touched this computer recently (read-only from `owner_presence`, owned by store/away.rs).
        if let Ok(Some(touched)) = self.store.phone_notify_last_touch() {
            if touched > 0 && now_ms.saturating_sub(touched) < self.timing.wait_delay_ms {
                return 0;
            }
        }

        let due: Vec<WaitingItem> = items
            .into_iter()
            .filter(|item| now_ms.saturating_sub(item.created_at) >= self.timing.wait_delay_ms)
            .filter(|item| match self.store.phone_notify_item_state(&item.item_key) {
                Ok(None) => true,
                Ok(Some(st)) => st.status == "pending" && st.next_attempt_at <= now_ms,
                Err(_) => false,
            })
            .collect();
        if due.is_empty() {
            return 0;
        }

        let cfg = match self.load_secret() {
            Ok(Some(c)) => c,
            Ok(None) => {
                let reason = "Phone notification credentials are missing from the device vault.";
                if let Some(first) = due.first() {
                    if let Ok((_, disabled)) = self.store.phone_notify_mark_failed(
                        &first.item_key,
                        1,
                        reason,
                        self.timing.max_consecutive_failures,
                        now_ms,
                    ) {
                        if disabled {
                            (self.changed)();
                        }
                    }
                }
                return 0;
            }
            Err(reason) => {
                if let Some(first) = due.first() {
                    if let Ok((_, disabled)) = self.store.phone_notify_mark_failed(
                        &first.item_key,
                        1,
                        &reason,
                        self.timing.max_consecutive_failures,
                        now_ms,
                    ) {
                        if disabled {
                            (self.changed)();
                        }
                    }
                }
                return 0;
            }
        };

        let is_discord = matches!(cfg, SecretConfig::Discord { .. });
        let mut sent = 0usize;
        for item in due {
            let prev_attempts = self
                .store
                .phone_notify_item_state(&item.item_key)
                .ok()
                .flatten()
                .map(|s| s.attempts)
                .unwrap_or(0);
            let attempt = prev_attempts + 1;
            let text = format_waiting_message(&item, &status.lang, is_discord);
            match self.sender.send(&cfg, &text) {
                Ok(()) => {
                    sent += 1;
                    let _ = self.store.phone_notify_mark_sent(&item.item_key, attempt, now_ms);
                }
                Err(err) => {
                    let max_retries = self.timing.retry_backoffs_ms.len() as u32;
                    if err.retryable && attempt <= max_retries {
                        let delay = self.timing.retry_backoffs_ms[(attempt - 1) as usize];
                        let _ = self.store.phone_notify_schedule_retry(
                            &item.item_key,
                            attempt,
                            now_ms.saturating_add(delay),
                            &err.message,
                            now_ms,
                        );
                    } else {
                        match self.store.phone_notify_mark_failed(
                            &item.item_key,
                            attempt,
                            &err.message,
                            self.timing.max_consecutive_failures,
                            now_ms,
                        ) {
                            Ok((st, newly_disabled)) => {
                                if newly_disabled || !st.enabled {
                                    (self.changed)();
                                    break;
                                }
                            }
                            Err(_) => break,
                        }
                    }
                }
            }
        }
        sent
    }
}

/// Owns the background thread that periodically runs `PhoneEngine::tick_at`.
pub struct PhoneDesk {
    engine: Arc<PhoneEngine>,
    stop: Arc<AtomicBool>,
    thread: Mutex<Option<JoinHandle<()>>>,
}

impl PhoneDesk {
    pub fn start(store: Store, changed: Arc<dyn Fn() + Send + Sync>) -> Arc<Self> {
        let engine = Arc::new(PhoneEngine::new(
            store,
            Arc::new(OsKeyring),
            Arc::new(HttpSender::live()),
            changed,
            Timing::default(),
        ));
        let stop = Arc::new(AtomicBool::new(false));
        let weak = Arc::downgrade(&engine);
        let stop_bg = stop.clone();
        let handle = thread::Builder::new()
            .name("century-phone-notify".into())
            .spawn(move || {
                let slices = (POLL_INTERVAL.as_millis() / STOP_SLICE.as_millis()).max(1);
                loop {
                    for _ in 0..slices {
                        if stop_bg.load(Ordering::Acquire) {
                            return;
                        }
                        thread::sleep(STOP_SLICE);
                    }
                    let Some(eng) = weak.upgrade() else { break };
                    if stop_bg.load(Ordering::Acquire) {
                        break;
                    }
                    eng.tick_at(now_ms());
                }
            })
            .ok();
        Arc::new(Self {
            engine,
            stop,
            thread: Mutex::new(handle),
        })
    }

    pub fn stop(&self) {
        self.stop.store(true, Ordering::Release);
        if let Some(handle) = self.thread.lock().unwrap_or_else(|e| e.into_inner()).take() {
            if handle.thread().id() != thread::current().id() {
                let _ = handle.join();
            }
        }
    }

    pub fn status(&self) -> Result<Value, String> {
        self.engine.status()
    }

    pub fn save(&self, p: &Value) -> Result<Value, String> {
        self.engine.save(p)
    }

    pub fn delete(&self) -> Result<Value, String> {
        self.engine.delete()
    }

    pub fn send_test(&self, p: &Value) -> Result<Value, String> {
        self.engine.send_test(p)
    }
}

#[cfg(test)]
mod tests;
