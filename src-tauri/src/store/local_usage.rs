use rusqlite::{Connection, OpenFlags};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use std::env;
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const WINDOW_DAYS_MS: i64 = 30 * 86_400_000;
const MAX_SCAN_FILE: u64 = 64 * 1024 * 1024;
const MAX_LINE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_FILES_PER_PROVIDER: usize = 300;
const PICOS_PER_USD: f64 = 1_000_000_000_000.0;

// ---------------------------------------------------------------------------
// Built-in API list-price catalog (sourced from Apache-2.0 agent-hud-open)
// ---------------------------------------------------------------------------

struct PriceRates {
    input: u64,
    cache_write: u64,
    cache_read: u64,
    output: u64,
}

struct PriceTier {
    from: u64,
    rates: PriceRates,
}

struct PriceSchedule {
    rates: PriceRates,
    tiers: Vec<PriceTier>,
}

struct PriceCatalog {
    checked_on: String,
    models: HashMap<String, PriceSchedule>,
    aliases: HashMap<String, String>,
}

fn parse_rates(v: &Value) -> Option<PriceRates> {
    Some(PriceRates {
        input: v["input"].as_u64()?,
        cache_write: v["cacheWrite"].as_u64().unwrap_or(0),
        cache_read: v["cacheRead"].as_u64().unwrap_or(0),
        output: v["output"].as_u64()?,
    })
}

fn price_catalog() -> &'static PriceCatalog {
    static CATALOG: OnceLock<PriceCatalog> = OnceLock::new();
    CATALOG.get_or_init(|| {
        let raw: Value = serde_json::from_str(include_str!("pricing_catalog.json"))
            .expect("bundled pricing_catalog.json must be valid");
        let checked_on = raw["checkedOn"].as_str().unwrap_or("").to_owned();
        let mut models = HashMap::new();
        if let Some(obj) = raw["models"].as_object() {
            for (name, entry) in obj {
                let Some(intl) = entry["prices"].get("international") else {
                    continue;
                };
                let Some(rates) = parse_rates(&intl["rates"]) else {
                    continue;
                };
                let tiers = intl["tiers"]
                    .as_array()
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|t| {
                                Some(PriceTier {
                                    from: t["from"].as_u64()?,
                                    rates: parse_rates(&t["rates"])?,
                                })
                            })
                            .collect()
                    })
                    .unwrap_or_default();
                models.insert(name.to_lowercase(), PriceSchedule { rates, tiers });
            }
        }
        let mut aliases = HashMap::new();
        if let Some(obj) = raw["aliases"].as_object() {
            for (k, v) in obj {
                if let Some(target) = v.as_str() {
                    aliases.insert(k.to_lowercase(), target.to_lowercase());
                }
            }
        }
        PriceCatalog {
            checked_on,
            models,
            aliases,
        }
    })
}

fn normalize_model_key(raw: &str) -> String {
    let mut name = raw.trim().split('#').next().unwrap_or("").to_lowercase();
    // Strip common provider prefixes like "anthropic/", "openai/", "google/", "x-ai/", "deepseek/"
    if let Some((prefix, rest)) = name.split_once('/') {
        if matches!(
            prefix,
            "anthropic" | "openai" | "google" | "xai" | "x-ai" | "deepseek" | "qwen" | "moonshot" | "minimax" | "zhipu"
        ) {
            name = rest.to_owned();
        }
    }
    if name.ends_with("[1m]") {
        name.truncate(name.len() - 4);
    }
    let bytes = name.as_bytes();
    let compact_date = bytes
        .len()
        .checked_sub(9)
        .filter(|at| bytes[*at] == b'-' && bytes[*at + 1..].iter().all(u8::is_ascii_digit));
    let dashed_date = bytes.len().checked_sub(11).filter(|at| {
        bytes[*at] == b'-'
            && bytes[*at + 5] == b'-'
            && bytes[*at + 8] == b'-'
            && bytes[*at + 1..*at + 5].iter().all(u8::is_ascii_digit)
            && bytes[*at + 6..*at + 8].iter().all(u8::is_ascii_digit)
            && bytes[*at + 9..].iter().all(u8::is_ascii_digit)
    });
    if let Some(at) = compact_date.or(dashed_date) {
        name.truncate(at);
    }
    name
}

fn lookup_price_schedule(model: &str) -> Option<&'static PriceSchedule> {
    let cat = price_catalog();
    let base = normalize_model_key(model);
    if base.is_empty() {
        return None;
    }
    let resolve = |candidate: &str| -> Option<&'static PriceSchedule> {
        let key = cat.aliases.get(candidate).map(String::as_str).unwrap_or(candidate);
        cat.models.get(key)
    };
    if let Some(hit) = resolve(&base) {
        return Some(hit);
    }
    // Strip effort suffixes like -low / -medium / -high / -max
    for suffix in ["-low", "-medium", "-high", "-max", "-thinking"] {
        if let Some(trimmed) = base.strip_suffix(suffix) {
            if let Some(hit) = resolve(trimmed) {
                return Some(hit);
            }
        }
    }
    None
}

pub(super) fn estimate_row_cost_usd(
    model: Option<&str>,
    input_total: i64,
    cached: Option<i64>,
    cache_write: Option<i64>,
    output: i64,
) -> Option<(f64, bool)> {
    let raw_model = model?;
    let lower = raw_model.to_lowercase();
    if lower.ends_with(":free") || lower.ends_with("-free") {
        return Some((0.0, false));
    }
    let schedule = lookup_price_schedule(raw_model)?;
    let read = cached.unwrap_or(0).max(0).min(input_total.max(0)) as u64;
    let write = cache_write
        .unwrap_or(0)
        .max(0)
        .min((input_total.max(0) as u64).saturating_sub(read) as i64) as u64;
    let fresh_in = (input_total.max(0) as u64).saturating_sub(read).saturating_sub(write);
    let out = output.max(0) as u64;
    let prompt = fresh_in.saturating_add(read).saturating_add(write);
    let rates = schedule
        .tiers
        .iter()
        .rposition(|t| prompt >= t.from)
        .map(|i| &schedule.tiers[i].rates)
        .unwrap_or(&schedule.rates);
    let picos: u128 = (fresh_in as u128) * (rates.input as u128)
        + (read as u128) * (rates.cache_read as u128)
        + (write as u128) * (rates.cache_write as u128)
        + (out as u128) * (rates.output as u128);
    Some((picos as f64 / PICOS_PER_USD, true))
}

// ---------------------------------------------------------------------------
// Helpers & Executable Detection
// ---------------------------------------------------------------------------

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn real_file(path: &Path) -> bool {
    path.metadata()
        .is_ok_and(|meta| meta.is_file() && meta.len() > 0)
}

fn executable_file(path: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        return path
            .metadata()
            .is_ok_and(|meta| meta.is_file() && meta.len() > 0 && (meta.permissions().mode() & 0o111) != 0);
    }
    #[cfg(not(unix))]
    real_file(path)
}

fn user_home() -> Option<PathBuf> {
    env::var_os("USERPROFILE")
        .or_else(|| env::var_os("HOME"))
        .map(PathBuf::from)
}

#[cfg(windows)]
fn env_dir(key: &str) -> Option<PathBuf> {
    env::var_os(key).filter(|v| !v.is_empty()).map(PathBuf::from)
}

fn path_dirs() -> Vec<PathBuf> {
    let raw = env::var_os("PATH").unwrap_or_default();
    env::split_paths(&raw)
        .filter(|p| p.is_absolute())
        .collect()
}

#[cfg(unix)]
fn append_unix_search_dirs(dirs: &mut Vec<PathBuf>) {
    for p in crate::native_console::unix_extra_bin_dirs() {
        if !dirs.contains(&p) {
            dirs.push(p);
        }
    }
}

/// The native codex.exe that npm's `codex.cmd` shim wraps, in the same layout the managed
/// runner looks in (runtime/process.rs): `node_modules/@openai/codex/node_modules/@openai/
/// codex-win32-<arch>/vendor/<triple>/bin/codex.exe` beside the shim.
#[cfg(windows)]
fn native_codex_beside_shim(shim: &Path) -> Option<PathBuf> {
    let (arch, triple) = if cfg!(target_arch = "aarch64") {
        ("arm64", "aarch64-pc-windows-msvc")
    } else {
        ("x64", "x86_64-pc-windows-msvc")
    };
    let exe = shim
        .parent()?
        .join("node_modules")
        .join("@openai")
        .join("codex")
        .join("node_modules")
        .join("@openai")
        .join(format!("codex-win32-{arch}"))
        .join("vendor")
        .join(triple)
        .join("bin")
        .join("codex.exe");
    real_file(&exe).then_some(exe)
}

pub(crate) fn find_native_executable(provider: &str) -> Result<PathBuf, String> {
    let mut dirs = path_dirs();
    let home = user_home();

    #[cfg(windows)]
    let names: &[&str] = {
        let local_app = env_dir("LOCALAPPDATA");
        let app_data = env_dir("APPDATA");
        match provider {
            "Claude" => {
                if let Some(h) = &home {
                    dirs.push(h.join(".local").join("bin"));
                }
                &["claude.exe", "claude.cmd"]
            }
            "Grok" => {
                if let Some(h) = &home {
                    dirs.push(h.join(".grok").join("bin"));
                }
                &["grok.exe", "grok.cmd"]
            }
            "Agy" => {
                if let Some(local) = &local_app {
                    dirs.push(local.join("agy").join("bin"));
                }
                if let Some(h) = &home {
                    dirs.push(h.join(".local").join("bin"));
                }
                &["agy.exe", "agy.cmd"]
            }
            "OpenCode" => {
                if let Some(roaming) = &app_data {
                    dirs.push(roaming.join("npm"));
                }
                if let Some(local) = &local_app {
                    dirs.push(local.join("opencode"));
                    dirs.push(local.join("ai.opencode.desktop").join("opencode"));
                }
                if let Some(h) = &home {
                    dirs.push(h.join(".opencode").join("bin"));
                    dirs.push(h.join(".local").join("bin"));
                }
                &["opencode.exe", "opencode.cmd"]
            }
            "Pi" => {
                if let Some(roaming) = &app_data {
                    dirs.push(roaming.join("npm"));
                }
                if let Some(h) = &home {
                    dirs.push(h.join(".local").join("bin"));
                }
                &["pi.exe", "pi.cmd"]
            }
            "Codex" => {
                if let Some(roaming) = &app_data {
                    dirs.push(roaming.join("npm"));
                }
                &["codex.exe", "codex.cmd"]
            }
            _ => return Err("Unsupported tool.".into()),
        }
    };

    #[cfg(unix)]
    let names: &[&str] = {
        let _ = &home;
        append_unix_search_dirs(&mut dirs);
        match provider {
            "Claude" => &["claude"],
            "Grok" => &["grok"],
            "Agy" => &["agy"],
            "OpenCode" => &["opencode"],
            "Pi" => &["pi"],
            "Codex" => &["codex"],
            _ => return Err("Unsupported tool.".into()),
        }
    };

    for dir in dirs {
        for name in names {
            let candidate = dir.join(name);
            if executable_file(&candidate) {
                // npm's codex.cmd is a batch shim: launched through cmd.exe it gets no kickoff,
                // board folder or model, so it never goes on call. Use the binary it wraps.
                #[cfg(windows)]
                if *name == "codex.cmd" {
                    if let Some(exe) = native_codex_beside_shim(&candidate) {
                        return Ok(exe);
                    }
                }
                return Ok(candidate);
            }
        }
    }
    Err(format!(
        "Install {provider} on PATH or link its existing terminal by location."
    ))
}

/// `detect_tools` for the refresh snapshot: reuses a result up to 60 s old, so each
/// refresh no longer probes every PATH folder for six CLIs. `tools.detect` stays fresh
/// and updates this cache.
pub(crate) fn detect_tools_cached() -> Vec<Value> {
    if let Ok(cache) = TOOLS_CACHE.lock() {
        if let Some((at, tools)) = cache.as_ref() {
            if at.elapsed() < std::time::Duration::from_secs(60) {
                return tools.clone();
            }
        }
    }
    detect_tools()
}

static TOOLS_CACHE: std::sync::Mutex<Option<(std::time::Instant, Vec<Value>)>> = std::sync::Mutex::new(None);

pub(crate) fn detect_tools() -> Vec<Value> {
    let tools = probe_tools();
    if let Ok(mut cache) = TOOLS_CACHE.lock() {
        *cache = Some((std::time::Instant::now(), tools.clone()));
    }
    tools
}

fn probe_tools() -> Vec<Value> {
    const PROVIDERS: [&str; 6] = ["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok"];
    PROVIDERS
        .iter()
        .map(|provider| {
            let found = find_native_executable(provider).ok();
            json!({
                "provider": provider,
                "installed": found.is_some(),
                "path": found.as_ref().map(|p| p.to_string_lossy().into_owned()),
                "supportsManaged": *provider == "Codex",
                "supportsNative": matches!(*provider, "Agy" | "Claude" | "Codex" | "OpenCode" | "Pi" | "Grok")
            })
        })
        .collect()
}

fn parse_ts(v: &Value) -> Option<i64> {
    let at = if let Some(text) = v.as_str() {
        chrono::DateTime::parse_from_rfc3339(text)
            .ok()?
            .timestamp_millis()
    } else {
        let n = v.as_f64()?;
        if !n.is_finite() || n <= 0.0 {
            return None;
        }
        (if n < 1e12 { n * 1000.0 } else { n }) as i64
    };
    (at > 0 && at <= 253_402_300_799_999).then_some(at)
}

fn num_i64(v: &Value) -> Option<i64> {
    v.as_i64()
        .or_else(|| v.as_u64().and_then(|u| i64::try_from(u).ok()))
        .or_else(|| {
            v.as_f64()
                .filter(|f| f.is_finite() && *f >= 0.0)
                .map(|f| f.round() as i64)
        })
        .filter(|n| *n >= 0 && *n <= 9_007_199_254_740_991)
}

fn num_f64(v: &Value) -> Option<f64> {
    v.as_f64().filter(|f| f.is_finite() && *f >= 0.0)
}

fn short_model(v: &Value) -> Option<String> {
    v.as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && s.len() <= 160 && !s.starts_with('<'))
        .map(ToOwned::to_owned)
}

#[derive(Clone)]
struct LocalRow {
    provider: &'static str,
    at: i64,
    model: Option<String>,
    input: i64,
    cached: Option<i64>,
    cache_write: Option<i64>,
    output: i64,
    reasoning: Option<i64>,
    cost_usd: Option<f64>,
    cost_estimated: bool,
    cwd: Option<PathBuf>,
}

impl LocalRow {
    fn enrich_cost(&mut self) {
        if self.cost_usd.is_some() {
            return;
        }
        if let Some((usd, estimated)) = estimate_row_cost_usd(
            self.model.as_deref(),
            self.input,
            self.cached,
            self.cache_write,
            self.output,
        ) {
            self.cost_usd = Some(usd);
            self.cost_estimated = estimated;
        }
    }

    fn to_json(&self) -> Value {
        json!({
            "sessionId": format!("local:{}", self.provider),
            "provider": self.provider,
            "model": self.model,
            "at": self.at,
            "input": self.input,
            "cachedInput": self.cached,
            "cacheWriteInput": self.cache_write,
            "output": self.output,
            "reasoningOutput": self.reasoning,
            "costUsd": self.cost_usd,
            "costEstimated": self.cost_estimated,
            "contextUsed": Value::Null,
            "contextWindow": Value::Null,
            "source": "local"
        })
    }
}

fn collect_recent_files(root: &Path, suffix: &str, since_ms: i64, max_depth: usize) -> Vec<PathBuf> {
    let mut found: Vec<(i64, PathBuf)> = Vec::new();
    fn walk(
        dir: &Path,
        suffix: &str,
        since_ms: i64,
        depth: usize,
        max_depth: usize,
        out: &mut Vec<(i64, PathBuf)>,
    ) {
        if depth > max_depth {
            return;
        }
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                walk(&path, suffix, since_ms, depth + 1, max_depth, out);
            } else if meta.is_file() && meta.len() > 0 && meta.len() <= MAX_SCAN_FILE {
                let name = path
                    .file_name()
                    .and_then(|s| s.to_str())
                    .unwrap_or_default();
                if !name.ends_with(suffix) {
                    continue;
                }
                let mtime = meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);
                if mtime >= since_ms {
                    out.push((mtime, path));
                }
            }
        }
    }
    if root.is_dir() {
        walk(root, suffix, since_ms, 0, max_depth, &mut found);
    }
    found.sort_by(|a, b| b.0.cmp(&a.0));
    found
        .into_iter()
        .take(MAX_FILES_PER_PROVIDER)
        .map(|(_, p)| p)
        .collect()
}

fn each_json_line(path: &Path, mut handle: impl FnMut(&Value)) {
    let Ok(file) = File::open(path) else {
        return;
    };
    let mut reader = BufReader::new(file);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        let Ok(n) = (&mut reader).take(MAX_LINE_BYTES + 1).read_until(b'\n', &mut buf) else {
            break;
        };
        if n == 0 {
            break;
        }
        if buf.len() as u64 > MAX_LINE_BYTES {
            let mut sink = Vec::new();
            let _ = reader.read_until(b'\n', &mut sink);
            continue;
        }
        if buf.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        if let Ok(val) = serde_json::from_slice::<Value>(&buf) {
            handle(&val);
        }
    }
}

// ---------------------------------------------------------------------------
// Provider Scanners (inspired by Apache-2.0 agent-hud-open readers)
// ---------------------------------------------------------------------------

fn scan_agy(home: &Path, since_ms: i64, rows: &mut Vec<LocalRow>, surfaces: &mut BTreeSet<&'static str>) {
    let mut roots = vec![
        ("Desktop", home.join(".gemini").join("antigravity").join("brain")),
        ("IDE", home.join(".gemini").join("antigravity-ide").join("brain")),
        ("CLI", home.join(".gemini").join("antigravity-cli").join("brain")),
    ];
    // Agents on another agy CLI account (crate::agy_accounts) write to that account's own home.
    for profile in crate::agy_accounts::homes(home) {
        roots.push(("CLI", profile.join(".gemini").join("antigravity-cli").join("brain")));
    }
    let mut files: Vec<(i64, &'static str, PathBuf)> = Vec::new();
    for (surface, brain) in roots {
        let Ok(entries) = fs::read_dir(&brain) else {
            continue;
        };
        for entry in entries.flatten() {
            let log = entry
                .path()
                .join(".system_generated")
                .join("logs")
                .join("transcript.jsonl");
            if let Ok(meta) = fs::metadata(&log) {
                if meta.is_file() && meta.len() > 0 && meta.len() <= MAX_SCAN_FILE {
                    let mtime = meta
                        .modified()
                        .ok()
                        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0);
                    if mtime >= since_ms {
                        files.push((mtime, surface, log));
                    }
                }
            }
        }
    }
    files.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, surface, path) in files.into_iter().take(MAX_FILES_PER_PROVIDER) {
        let mut seen_steps: HashMap<i64, LocalRow> = HashMap::new();
        each_json_line(&path, |v| {
            if v["type"] != "PLANNER_RESPONSE" {
                return;
            }
            let Some(at) = parse_ts(&v["created_at"]) else {
                return;
            };
            if at < since_ms {
                return;
            }
            let raw_in = num_i64(&v["input_tokens"]).unwrap_or(0);
            let cached = num_i64(&v["cache_read_tokens"]).unwrap_or(0);
            let output = num_i64(&v["output_tokens"]).unwrap_or(0);
            let input = raw_in.saturating_add(cached);
            if input == 0 && output == 0 {
                return;
            }
            let step = v["step_index"].as_i64().unwrap_or(at);
            let mut row = LocalRow {
                provider: "Agy",
                at,
                model: short_model(&v["model"]),
                input,
                cached: Some(cached),
                cache_write: None,
                output,
                reasoning: None,
                cost_usd: None,
                cwd: None,
                cost_estimated: false,
            };
            row.enrich_cost();
            seen_steps.insert(step, row);
        });
        if !seen_steps.is_empty() {
            surfaces.insert(surface);
            rows.extend(seen_steps.into_values());
        }
    }
}

fn scan_opencode(home: &Path, since_ms: i64, rows: &mut Vec<LocalRow>) {
    let db_path = home
        .join(".local")
        .join("share")
        .join("opencode")
        .join("opencode.db");
    if !real_file(&db_path) {
        return;
    }
    let Ok(db) = Connection::open_with_flags(
        &db_path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return;
    };
    let _ = db.busy_timeout(Duration::from_millis(200));

    let mut seen_ids = HashSet::new();
    let mut v2_sessions = HashSet::new();

    for table in ["session_message", "message"] {
        let is_v2 = table == "session_message";
        let query = if is_v2 {
            "SELECT id, session_id, time_created, data FROM \"session_message\" WHERE json_valid(data) AND type='assistant' AND time_created >= ?1 ORDER BY time_created DESC LIMIT 8000"
        } else {
            "SELECT id, session_id, time_created, data FROM \"message\" WHERE json_valid(data) AND json_extract(data,'$.role')='assistant' AND time_created >= ?1 ORDER BY time_created DESC LIMIT 8000"
        };
        let Ok(mut stmt) = db.prepare(query) else {
            continue;
        };
        let Ok(iter) = stmt.query_map([since_ms], |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                row.get::<_, i64>(2)?,
                row.get::<_, String>(3)?,
            ))
        }) else {
            continue;
        };
        for item in iter.flatten() {
            let (msg_id, session_id, time_created, data_str) = item;
            if !is_v2 && !session_id.is_empty() && v2_sessions.contains(&session_id) {
                continue;
            }
            if !seen_ids.insert(msg_id) {
                continue;
            }
            let Ok(v) = serde_json::from_str::<Value>(&data_str) else {
                continue;
            };
            let tokens = &v["tokens"];
            if !tokens.is_object() {
                continue;
            }
            let raw_in = num_i64(&tokens["input"]).unwrap_or(0);
            let output = num_i64(&tokens["output"]).unwrap_or(0);
            let reasoning = num_i64(&tokens["reasoning"]);
            let cache_read = num_i64(&tokens["cache"]["read"]).unwrap_or(0);
            let cache_write = num_i64(&tokens["cache"]["write"]).unwrap_or(0);
            let input = raw_in
                .saturating_add(cache_read)
                .saturating_add(cache_write);
            if input == 0 && output == 0 {
                continue;
            }
            if is_v2 && !session_id.is_empty() {
                v2_sessions.insert(session_id);
            }
            let model = short_model(&v["model"]["id"]).or_else(|| short_model(&v["modelID"]));
            let cost_usd = num_f64(&v["cost"]).filter(|c| *c > 0.0);
            let at = parse_ts(&v["time"]["created"]).unwrap_or(time_created);
            if at < since_ms {
                continue;
            }
            let mut row = LocalRow {
                provider: "OpenCode",
                at,
                model,
                input,
                cached: Some(cache_read),
                cache_write: Some(cache_write),
                output,
                reasoning,
                cost_usd,
                cwd: v["path"]["cwd"].as_str().map(PathBuf::from),
                cost_estimated: false,
            };
            row.enrich_cost();
            rows.push(row);
        }
    }
}

fn scan_pi(home: &Path, since_ms: i64, rows: &mut Vec<LocalRow>) {
    let root = home.join(".pi").join("agent").join("sessions");
    let mut seen_keys = HashSet::new();
    for path in collect_recent_files(&root, ".jsonl", since_ms, 3) {
        let mut cwd = None;
        let mut copied_before: Option<i64> = None;
        each_json_line(&path, |v| {
            let kind = v["type"].as_str().unwrap_or("");
            if kind == "session" {
                cwd = v["cwd"].as_str().map(PathBuf::from);
                if v["parentSession"].as_str().is_some_and(|s| !s.is_empty()) {
                    if let Some(at) = parse_ts(&v["timestamp"]) {
                        copied_before = Some(at - 1000);
                    }
                }
                return;
            }
            let call = match kind {
                "message" if v["message"]["role"] == "assistant" => &v["message"],
                "model_usage" => v,
                _ => return,
            };
            let u = &call["usage"];
            if !u.is_object() {
                return;
            }
            let Some(at) = parse_ts(&v["timestamp"]).or_else(|| parse_ts(&call["timestamp"])) else {
                return;
            };
            if at < since_ms || copied_before.is_some_and(|cut| at < cut) {
                return;
            }
            let raw_in = num_i64(&u["input"]).unwrap_or(0);
            let cached = num_i64(&u["cacheRead"]).unwrap_or(0);
            let written = num_i64(&u["cacheWrite"]).unwrap_or(0);
            let output = num_i64(&u["output"]).unwrap_or(0);
            let input = raw_in.saturating_add(cached).saturating_add(written);
            if input == 0 && output == 0 {
                return;
            }
            if let Some(key) = call["responseId"]
                .as_str()
                .or_else(|| v["id"].as_str())
                .filter(|s| !s.is_empty())
            {
                if !seen_keys.insert(key.to_owned()) {
                    return;
                }
            }
            let cost_usd = num_f64(&u["cost"]["total"]).filter(|c| *c > 0.0);
            let mut row = LocalRow {
                provider: "Pi",
                at,
                model: short_model(&call["model"]),
                input,
                cached: Some(cached),
                cache_write: Some(written),
                output,
                reasoning: None,
                cost_usd,
                cwd: cwd.clone(),
                cost_estimated: false,
            };
            row.enrich_cost();
            rows.push(row);
        });
    }
}

fn scan_claude(home: &Path, since_ms: i64, rows: &mut Vec<LocalRow>) {
    let root = home.join(".claude").join("projects");
    let mut dedup: HashMap<String, LocalRow> = HashMap::new();
    for path in collect_recent_files(&root, ".jsonl", since_ms, 4) {
        let name = path.file_name().and_then(|s| s.to_str()).unwrap_or("");
        if path.components().any(|c| c.as_os_str() == "subagents") && !name.starts_with("agent-") {
            continue;
        }
        each_json_line(&path, |v| {
            if v["type"] != "assistant" {
                return;
            }
            let msg = &v["message"];
            let u = &msg["usage"];
            if !u.is_object() {
                return;
            }
            let Some(model) = short_model(&msg["model"]) else {
                return;
            };
            let Some(at) = parse_ts(&v["timestamp"]) else {
                return;
            };
            if at < since_ms {
                return;
            }
            let raw_in = num_i64(&u["input_tokens"]).unwrap_or(0);
            let output = num_i64(&u["output_tokens"]).unwrap_or(0);
            let cached = num_i64(&u["cache_read_input_tokens"]).unwrap_or(0);
            let written = num_i64(&u["cache_creation_input_tokens"]).unwrap_or(0);
            let reasoning = num_i64(&u["output_tokens_details"]["thinking_tokens"]);
            let input = raw_in.saturating_add(cached).saturating_add(written);
            if input == 0 && output == 0 {
                return;
            }
            let key = msg["id"]
                .as_str()
                .or_else(|| v["requestId"].as_str())
                .map(|s| s.to_owned())
                .unwrap_or_else(|| format!("{}:{}:{}", at, input, output));
            let cost_usd = num_f64(&v["costUSD"]).filter(|c| *c > 0.0);
            let mut candidate = LocalRow {
                provider: "Claude",
                at,
                model: Some(model),
                input,
                cached: Some(cached),
                cache_write: Some(written),
                output,
                reasoning,
                cost_usd,
                cwd: v["cwd"].as_str().map(PathBuf::from),
                cost_estimated: false,
            };
            candidate.enrich_cost();
            match dedup.get_mut(&key) {
                Some(prev) => {
                    if candidate.input >= prev.input && candidate.output >= prev.output {
                        let cost = candidate.cost_usd.or(prev.cost_usd);
                        let est = candidate.cost_estimated;
                        *prev = candidate;
                        prev.cost_usd = cost;
                        prev.cost_estimated = est;
                    }
                }
                None => {
                    dedup.insert(key, candidate);
                }
            }
        });
    }
    rows.extend(dedup.into_values());
}

fn scan_codex(
    home: &Path,
    since_ms: i64,
    rows: &mut Vec<LocalRow>,
    codex_quota: &mut Option<(i64, Vec<Value>)>,
) {
    let root = home.join(".codex").join("sessions");
    for path in collect_recent_files(&root, ".jsonl", since_ms, 5) {
        let mut cwd = None;
        let mut session_model: Option<String> = None;
        let mut last_total_tokens: i64 = -1;
        each_json_line(&path, |v| {
            let kind = v["type"].as_str().unwrap_or("");
            if matches!(kind, "session_meta" | "turn_context") {
                if let Some(dir) = v["payload"]["cwd"].as_str() {
                    cwd = Some(PathBuf::from(dir));
                }
            }
            if kind == "turn_context" {
                if let Some(m) = short_model(&v["payload"]["model"]) {
                    session_model = Some(m);
                }
                return;
            }
            if kind != "event_msg" || v["payload"]["type"] != "token_count" {
                return;
            }
            let Some(at) = parse_ts(&v["timestamp"]) else {
                return;
            };
            let payload = &v["payload"];
            if let Some(rl) = payload.get("rate_limits").filter(|x| x.is_object()) {
                let mut windows = Vec::new();
                for (slot, default_label) in [
                    ("primary", "Primary window"),
                    ("secondary", "Secondary window"),
                ] {
                    if let Some(win) = rl.get(slot).filter(|x| x.is_object()) {
                        if let Some(used) =
                            num_i64(&win["used_percent"]).filter(|n| (0..=100).contains(n))
                        {
                            let mins = num_i64(&win["window_minutes"]);
                            let resets_at = parse_ts(&win["resets_at"]);
                            let label = match mins {
                                Some(300) => "5-hour window".to_string(),
                                Some(10080) => "Weekly".to_string(),
                                Some(43200) => "30-day window".to_string(),
                                Some(m) if m >= 1440 && m % 1440 == 0 => {
                                    format!("{}-day window", m / 1440)
                                }
                                Some(m) if m >= 60 && m % 60 == 0 => {
                                    format!("{}-hour window", m / 60)
                                }
                                _ => default_label.to_string(),
                            };
                            windows.push(json!({
                                "label": label,
                                "usedPercent": used,
                                "windowMinutes": mins,
                                "resetsAt": resets_at,
                                "observedAt": at
                            }));
                        }
                    }
                }
                if !windows.is_empty()
                    && codex_quota
                        .as_ref()
                        .is_none_or(|(prev_at, _)| at > *prev_at)
                {
                    *codex_quota = Some((at, windows));
                }
            }

            if at < since_ms {
                return;
            }
            let info = &payload["info"];
            if !info.is_object() {
                return;
            }
            let total_tokens = num_i64(&info["total_token_usage"]["total_tokens"]).unwrap_or(0);
            if total_tokens > 0 && total_tokens == last_total_tokens {
                return;
            }
            last_total_tokens = total_tokens;
            let last = &info["last_token_usage"];
            if !last.is_object() {
                return;
            }
            let input = num_i64(&last["input_tokens"]).unwrap_or(0);
            let cached = num_i64(&last["cached_input_tokens"]);
            let written = num_i64(&last["cache_write_input_tokens"]);
            let output = num_i64(&last["output_tokens"]).unwrap_or(0);
            let reasoning = num_i64(&last["reasoning_output_tokens"]);
            if input == 0 && output == 0 {
                return;
            }
            let mut row = LocalRow {
                provider: "Codex",
                at,
                model: session_model.clone().or_else(|| Some("codex".into())),
                input,
                cached,
                cache_write: written,
                output,
                reasoning,
                cost_usd: None,
                cwd: cwd.clone(),
                cost_estimated: false,
            };
            row.enrich_cost();
            rows.push(row);
        });
    }
}

fn scan_grok(home: &Path, since_ms: i64, rows: &mut Vec<LocalRow>) {
    let root = home.join(".grok");
    for path in collect_recent_files(&root, "updates.jsonl", since_ms, 5) {
        let mut session_model: Option<String> = None;
        each_json_line(&path, |v| {
            let method = v["method"].as_str().unwrap_or("");
            if !matches!(method, "session/update" | "_x.ai/session/update") {
                return;
            }
            let p = &v["params"];
            let update = &p["update"];
            if let Some(m) = short_model(&update["_meta"]["modelId"])
                .or_else(|| short_model(&p["_meta"]["modelId"]))
            {
                session_model = Some(m);
            }
            if update["sessionUpdate"] != "turn_completed" || !update["usage"].is_object() {
                return;
            }
            let Some(at) = p["_meta"]["agentTimestampMs"]
                .as_i64()
                .or_else(|| parse_ts(&v["timestamp"]))
            else {
                return;
            };
            if at < since_ms {
                return;
            }
            let u = &update["usage"];
            let input = num_i64(&u["inputTokens"]).unwrap_or(0);
            let output = num_i64(&u["outputTokens"]).unwrap_or(0);
            if input == 0 && output == 0 {
                return;
            }
            let cached = num_i64(&u["cachedReadTokens"]).or_else(|| num_i64(&u["cacheReadTokens"]));
            let model = u["modelUsage"]
                .as_object()
                .filter(|o| o.len() == 1)
                .and_then(|o| o.keys().next())
                .cloned()
                .or_else(|| session_model.clone());
            let cost_usd = num_f64(&u["costUsdTicks"])
                .filter(|t| *t > 0.0)
                .map(|t| t / 10_000_000_000.0);
            let mut row = LocalRow {
                provider: "Grok",
                at,
                model,
                input,
                cached,
                cache_write: num_i64(&u["cacheCreationTokens"]),
                output,
                reasoning: num_i64(&u["reasoningTokens"]),
                cost_usd,
                cwd: None,
                cost_estimated: false,
            };
            row.enrich_cost();
            rows.push(row);
        });
    }
}

#[derive(Default)]
struct ProviderSummary {
    reports: usize,
    tokens: i64,
    input: i64,
    cached: i64,
    output: i64,
    cost_usd: f64,
    cost_reports: usize,
    last_at: i64,
}

struct Route {
    path: PathBuf,
    project: String,
    agent: Option<String>,
    provider: Option<String>,
    /// When the agent was deleted: usage after that is not its own.
    until: Option<i64>,
}

fn project_routes(db: &Connection) -> rusqlite::Result<Vec<Route>> {
    // An agent of another device does not run here, and one with its own worktree does not run in the
    // project folder: neither makes the agent that does ambiguous.
    let mut stmt = db.prepare("SELECT w.path,w.id,s.id,s.provider,d.deleted_at FROM workspaces w
        LEFT JOIN sessions s ON s.workspace_id=w.id
            AND s.id NOT IN (SELECT id FROM team_proxies) AND s.id NOT IN (SELECT id FROM team_host_proxies)
            AND s.id NOT IN (SELECT session_id FROM session_worktrees)
        LEFT JOIN deleted_sessions d ON d.session_id=s.id
        WHERE w.path IS NOT NULL AND w.sample=0
        UNION ALL SELECT x.path,s.workspace_id,s.id,s.provider,d.deleted_at FROM session_worktrees x
        JOIN sessions s ON s.id=x.session_id LEFT JOIN deleted_sessions d ON d.session_id=s.id")?;
    let rows = stmt.query_map([], |r| Ok(Route {
        path: PathBuf::from(r.get::<_, String>(0)?),
        project: r.get(1)?, agent: r.get(2)?, provider: r.get(3)?, until: r.get(4)?,
    }))?;
    rows.collect()
}

// Use the deepest matching folder. A provider shared by multiple agents can
// contribute to the project total but cannot identify an individual agent.
fn route<'a>(routes: &'a [Route], cwd: &Path, provider: &str, at: i64) -> Option<(&'a str, Option<&'a str>)> {
    if !cwd.is_absolute() || cwd.components().any(|p| p == std::path::Component::ParentDir) {
        return None;
    }
    let matches = routes.iter().filter(|r| r.path.is_absolute() && cwd.starts_with(&r.path));
    let root = matches.clone().max_by_key(|r| r.path.components().count())?;
    if matches.clone().any(|r| r.path == root.path && r.project != root.project) {
        return None;
    }
    let mut agents = matches.filter(|r| r.path == root.path && r.provider.as_deref() == Some(provider) && r.until.is_none_or(|until| at <= until))
        .filter_map(|r| r.agent.as_deref());
    let first = agents.next();
    Some((&root.project, first.filter(|_| agents.next().is_none())))
}

pub(crate) fn scan_local_usage(store: &super::Store) -> Value {
    let now = now_ms();
    let since = now - WINDOW_DAYS_MS;
    let month = now - 32 * 86_400_000;
    let tools = detect_tools();
    let mut rows = Vec::new();
    let mut codex_quota: Option<(i64, Vec<Value>)> = None;
    let mut agy_surfaces = BTreeSet::new();

    if let Some(home) = user_home() {
        scan_agy(&home, since, &mut rows, &mut agy_surfaces);
        scan_opencode(&home, month, &mut rows);
        scan_pi(&home, month, &mut rows);
        scan_claude(&home, month, &mut rows);
        scan_codex(&home, month, &mut rows, &mut codex_quota);
        scan_grok(&home, since, &mut rows);
    }

    rows.sort_by_key(|r| r.at);

    // Keep paths inside the backend and preserve the existing rolling 30-day charts.
    let routes = store.db.lock().ok().and_then(|db| project_routes(&db).ok()).unwrap_or_default();
    let card_usage: Vec<_> = rows.iter().filter_map(|r| {
        let (project, agent) = route(&routes, r.cwd.as_deref()?, r.provider, r.at)?;
        let mut row = r.to_json();
        row["workspaceId"] = json!(project);
        row["sessionId"] = json!(agent);
        Some(row)
    }).collect();
    rows.retain(|r| r.at >= since);
    let mut stats: BTreeMap<&str, ProviderSummary> = BTreeMap::new();
    for r in &rows {
        let entry = stats.entry(r.provider).or_default();
        entry.reports += 1;
        entry.tokens += r.input + r.output;
        entry.input += r.input;
        entry.cached += r.cached.unwrap_or(0);
        entry.output += r.output;
        if let Some(usd) = r.cost_usd {
            entry.cost_usd += usd;
            entry.cost_reports += 1;
        }
        entry.last_at = entry.last_at.max(r.at);
    }

    let mut sessions = Vec::new();
    let mut accounts = Vec::new();
    for tool in &tools {
        let provider = tool["provider"].as_str().unwrap_or("");
        let installed = tool["installed"].as_bool().unwrap_or(false);
        let summary = stats.get(provider);
        let reports = summary.map_or(0, |s| s.reports);
        let tokens = summary.map_or(0, |s| s.tokens);
        let last_at = summary.map_or(0, |s| s.last_at);
        let cache_hit_pct = summary
            .filter(|s| s.input > 0 && s.cached > 0)
            .map(|s| ((s.cached as f64 / s.input as f64) * 100.0).round() as i64);
        let recent_cost = summary
            .filter(|s| s.cost_reports > 0)
            .map(|s| s.cost_usd);
        if !installed && reports == 0 {
            continue;
        }
        let sid = format!("local:{provider}");
        let surfaces: Vec<&str> = if provider == "Agy" {
            agy_surfaces.iter().copied().collect()
        } else {
            Vec::new()
        };
        let host_label = if cfg!(target_os = "macos") { "this Mac" } else { "this PC" };
        sessions.push(json!({
            "id": sid,
            "name": format!("{provider} · {host_label}"),
            "provider": provider,
            "mode": "local",
            "installed": installed,
            "path": tool["path"],
            "recentReports": reports,
            "recentTokens": tokens,
            "recentCostUsd": recent_cost,
            "cacheHitPct": cache_hit_pct,
            "surfaces": surfaces,
            "lastActiveAt": if last_at > 0 { json!(last_at) } else { Value::Null }
        }));
        let (observed_at, windows) = if provider == "Codex" {
            match &codex_quota {
                Some((at, w)) => (json!(at), w.clone()),
                None => (
                    if last_at > 0 { json!(last_at) } else { Value::Null },
                    Vec::new(),
                ),
            }
        } else {
            (
                if last_at > 0 { json!(last_at) } else { Value::Null },
                Vec::new(),
            )
        };
        accounts.push(json!({
            "sessionId": sid,
            "provider": provider,
            "label": format!("{provider} · {host_label}"),
            "observedAt": observed_at,
            "installed": installed,
            "recentReports": reports,
            "recentTokens": tokens,
            "recentCostUsd": recent_cost,
            "cacheHitPct": cache_hit_pct,
            "windows": windows
        }));
    }

    let usage: Vec<Value> = rows.iter().map(LocalRow::to_json).collect();
    json!({
        "scannedAt": now,
        "cardUsage": card_usage,
        "windowDays": 30,
        "catalogCheckedOn": price_catalog().checked_on,
        "tools": tools,
        "sessions": sessions,
        "accounts": accounts,
        "usage": usage,
        "source": "local"
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// npm on Windows installs Codex as a `codex.cmd` shim. A batch shim gets no kickoff,
    /// so a terminal Codex started from it never went on call and board posts never reached it.
    #[cfg(windows)]
    #[test]
    fn codex_npm_shim_resolves_to_the_packaged_codex_exe() {
        let npm = tempfile::tempdir().unwrap();
        let shim = npm.path().join("codex.cmd");
        std::fs::write(&shim, "@echo off\r\n").unwrap();
        // Without the packaged binary the shim stays the answer.
        assert_eq!(native_codex_beside_shim(&shim), None);
        let exe = npm.path().join("node_modules/@openai/codex/node_modules/@openai")
            .join(format!("codex-win32-{}", if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" }))
            .join("vendor")
            .join(if cfg!(target_arch = "aarch64") { "aarch64-pc-windows-msvc" } else { "x86_64-pc-windows-msvc" })
            .join("bin/codex.exe");
        std::fs::create_dir_all(exe.parent().unwrap()).unwrap();
        std::fs::write(&exe, b"MZ").unwrap();
        let found = native_codex_beside_shim(&shim).expect("packaged codex.exe");
        assert_eq!(found, exe);
        assert!(crate::native_console::supports_kickoff(&found), "the packaged exe gets the on-call kickoff");
        assert!(!crate::native_console::supports_kickoff(&shim));
    }

    #[test]
    fn detect_tools_lists_all_six_providers() {
        let tools = detect_tools();
        let names: Vec<_> = tools
            .iter()
            .filter_map(|t| t["provider"].as_str())
            .collect();
        assert_eq!(names, ["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok"]);
    }

    #[test]
    fn pricing_catalog_estimates_known_and_free_models() {
        let (free_usd, free_est) =
            estimate_row_cost_usd(Some("deepseek-v4.1-flash-free"), 1_000_000, Some(0), None, 100_000)
                .unwrap();
        assert_eq!(free_usd, 0.0);
        assert!(!free_est);

        let (claude_usd, claude_est) = estimate_row_cost_usd(
            Some("anthropic/claude-opus-4-6-20260301"),
            1_000_000,
            Some(500_000),
            None,
            100_000,
        )
        .unwrap();
        assert!(claude_usd > 0.0);
        assert!(claude_est);

        let (grok_usd, grok_est) =
            estimate_row_cost_usd(Some("grok-4.5-latest"), 500_000, Some(100_000), None, 50_000)
                .unwrap();
        assert!(grok_usd > 0.0);
        assert!(grok_est);
    }
}

#[cfg(test)]
mod card_cost {
    use super::*;

    #[test]
    fn folder_is_scoped_and_ambiguous_agents_stay_unknown() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let mut routes = ["a", "b", "b"].map(|id| Route {
            path: root.into(),
            project: "one".into(),
            agent: Some(id.into()),
            provider: Some("Claude".into()),
            until: None,
        });
        assert_eq!(route(&routes, root, "Claude", 10), Some(("one", None)));
        assert_eq!(route(&routes, &root.join("../other"), "Claude", 10), None);
        assert_eq!(route(&routes, &root.with_extension("other"), "Claude", 10), None);
        routes[2].path = root.join("wt");
        assert_eq!(route(&routes, &root.join("wt/src"), "Claude", 10), Some(("one", Some("b"))));
        // A deleted agent: what came after its end belongs to the one still there.
        routes[2].path = root.into();
        (routes[1].until, routes[2].until) = (Some(9), Some(9));
        assert_eq!(route(&routes, root, "Claude", 9), Some(("one", None)));
        assert_eq!(route(&routes, root, "Claude", 10), Some(("one", Some("a"))));
    }

    #[test]
    fn agents_elsewhere_do_not_hide_the_one_that_works_in_the_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let store = super::super::Store::open(&tmp.path().join("t.db")).unwrap();
        let ws = store.apply("workspace.create", json!({"name": "W", "path": tmp.path()})).unwrap();
        // As Century keeps it: on Windows without the \\?\ a canonical path starts with.
        let folder = PathBuf::from(ws["path"].as_str().unwrap());
        let mk = |name: &str| store.apply("session.create", json!({"workspaceId": ws["id"], "name": name, "provider": "Claude", "mode": "linked", "locator": "t"})).unwrap()["id"].as_str().unwrap().to_owned();
        let (here, far, tree) = (mk("Here"), mk("Far"), mk("Tree"));
        let db = store.db.lock().unwrap();
        db.execute("INSERT INTO team_proxies(id,host_task,device,platform,last_seen) VALUES(?1,'r','PC','win32',1)", [&far]).unwrap();
        db.execute("INSERT INTO session_worktrees(session_id,path,branch,created_at) VALUES(?1,?2,'b',1)", [&tree, &folder.join("wt").to_string_lossy().into_owned()]).unwrap();
        let routes = project_routes(&db).unwrap();
        assert_eq!(route(&routes, &folder, "Claude", 1).unwrap().1, Some(here.as_str()));
        assert_eq!(route(&routes, &folder.join("wt"), "Claude", 1).unwrap().1, Some(tree.as_str()));
    }

    #[test]
    fn claude_log_keeps_cwd_only_in_the_backend() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join(".claude/projects/a");
        fs::create_dir_all(&root).unwrap();
        let message = json!({"type":"assistant","timestamp":now_ms(),"cwd":tmp.path(),
            "message":{"id":"m","model":"claude-sonnet-4","usage":{"input_tokens":11,"output_tokens":5}}});
        fs::write(root.join("test.jsonl"), format!("{message}\n{message}\n")).unwrap();
        let mut rows = Vec::new();
        scan_claude(tmp.path(), 0, &mut rows);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].cwd.as_deref(), Some(tmp.path()));
        assert!(rows[0].to_json().get("cwd").is_none());
    }

    #[test]
    fn holds_follow_membership_completion_and_reopening() {
        let tmp = tempfile::tempdir().unwrap();
        let store = crate::store::Store::open(&tmp.path().join("test.sqlite3")).unwrap();
        let db = store.db.lock().unwrap();
        db.execute_batch("INSERT INTO workspaces(id,name,path,sample) VALUES('w','w',NULL,0);
            INSERT INTO project_stages VALUES('w','open','Open',0,0),('w','done','Done',1,1);
            INSERT INTO tasks(id,workspace_id,title,goal,stage,updated_at) VALUES('t','w','test','','open',1);
            INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at)
            VALUES('a','w','agent','Claude','linked','idle','run','',1);
            INSERT INTO task_participants VALUES('t','a');").unwrap();
        let read = || crate::store::insights::read(&db, &json!({"workspaceId":"w","byCard":true})).unwrap();
        assert!(read()["holds"][0]["started"].is_i64());
        db.execute_batch("UPDATE tasks SET stage='done' WHERE id='t'").unwrap();
        assert!(read()["holds"][0]["ended"].is_i64());
        assert_eq!(read()["holds"][0]["done"], true);
        db.execute_batch("UPDATE tasks SET stage='open' WHERE id='t';
            DELETE FROM task_participants WHERE task_id='t'").unwrap();
        let data = read();
        let holds = data["holds"].as_array().unwrap();
        assert_eq!(holds.len(), 2);
        assert!(holds.iter().all(|h| h["ended"].is_i64()));
    }
}
