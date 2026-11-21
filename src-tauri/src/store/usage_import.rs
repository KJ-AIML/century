use super::*;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs::File;
use std::io::{BufRead, BufReader, Read};
use std::path::PathBuf;

const MAX_FILE: u64 = 128 * 1024 * 1024;
const MAX_LINE: u64 = 8 * 1024 * 1024;
const MAX_RECORDS: usize = 100_000;

#[derive(Clone)]
struct Count {
    at: i64,
    model: Option<String>,
    input: i64,
    cached: Option<i64>,
    written: Option<i64>,
    output: i64,
    reasoning: Option<i64>,
    usd: Option<f64>,
}
struct Batch {
    external: Option<String>,
    project_proved: bool,
    rows: BTreeMap<[u8; 32], Count>,
}

fn digest(parts: &[&str]) -> [u8; 32] {
    let mut hash = Sha256::new();
    for p in parts {
        hash.update((p.len() as u64).to_be_bytes());
        hash.update(p.as_bytes());
    }
    hash.finalize().into()
}
fn id(v: &Value) -> Option<&str> {
    v.as_str().filter(|v| {
        !v.is_empty()
            && v.len() <= 240
            && v.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"-_./:@+".contains(&b))
    })
}
fn count(v: &Value) -> Option<i64> {
    v.as_i64()
        .filter(|n| *n >= 0 && *n <= 9_007_199_254_740_991)
}
fn money(v: &Value) -> Option<f64> {
    v.as_f64().filter(|v| v.is_finite() && *v >= 0.)
}
fn timestamp(v: &Value) -> Option<i64> {
    let at = if let Some(text) = v.as_str() {
        chrono::DateTime::parse_from_rfc3339(text)
            .ok()?
            .timestamp_millis()
    } else {
        let n = v.as_f64()?;
        if !n.is_finite() || n <= 0. {
            return None;
        }
        (if n < 1e12 { n * 1000. } else { n }) as i64
    };
    (at > 0 && at <= 253_402_300_799_999).then_some(at)
}

impl Batch {
    fn identify(&mut self, name: &str) -> Result<()> {
        if self
            .external
            .as_deref()
            .is_some_and(|current| current != name)
        {
            return Err("This file contains several provider sessions. Select one original session transcript.".into());
        }
        self.external.get_or_insert_with(|| name.into());
        Ok(())
    }
    fn add(&mut self, key: [u8; 32], mut row: Count) -> Result<()> {
        if let Some(prior) = self.rows.get(&key) {
            if row.input < prior.input || row.output < prior.output {
                return Ok(());
            }
            row.at = row.at.min(prior.at);
            row.usd = row.usd.or(prior.usd);
        } else if self.rows.len() >= MAX_RECORDS {
            return Err("This transcript exceeds 100,000 usage records.".into());
        }
        self.rows.insert(key, row);
        Ok(())
    }
}

fn local(path: &Path) -> bool {
    if !path.is_absolute() {
        return false;
    }
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        return matches!(path.components().next(),Some(Component::Prefix(p)) if matches!(p.kind(),Prefix::Disk(_)|Prefix::VerbatimDisk(_)));
    }
    #[cfg(not(windows))]
    {
        true
    }
}

fn check_cwd(raw: &str, checkout: &Path) -> Result<()> {
    let cwd = Path::new(raw.trim());
    if !local(cwd)
        || !cwd
            .canonicalize()
            .is_ok_and(|path| path.starts_with(checkout))
    {
        return Err(
            "The transcript's working directory does not match the selected project.".into(),
        );
    }
    Ok(())
}

fn grok_directory(path: &Path, checkout: &Path) -> Result<String> {
    if path.file_name().and_then(|v| v.to_str()) != Some("updates.jsonl") {
        return Err("Choose the original Grok updates.jsonl file.".into());
    }
    let session = path.parent().ok_or("Invalid Grok session directory.")?;
    let group = session.parent().ok_or("Invalid Grok project directory.")?;
    let encoded = group
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("Invalid Grok working directory.")?;
    let decoded = percent_encoding::percent_decode_str(encoded).decode_utf8()?;
    if Path::new(decoded.as_ref()).is_absolute() {
        check_cwd(&decoded, checkout)?;
    } else {
        // xAI stores long cwd names as hashes with a small .cwd marker in the group.
        let marker = group.join(".cwd");
        let meta = std::fs::symlink_metadata(&marker)
            .map_err(|_| "Select the transcript in its original Grok project directory.")?;
        if !meta.is_file() || meta.len() > 8192 {
            return Err("Invalid Grok working directory marker.".into());
        }
        let mut text = String::new();
        File::open(marker)?.take(8193).read_to_string(&mut text)?;
        if text.len() > 8192 {
            return Err("Invalid Grok working directory marker.".into());
        }
        check_cwd(&text, checkout)?;
    }
    Ok(session
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or("Invalid Grok session id.")?
        .into())
}

fn claude(row: &Value, batch: &mut Batch, checkout: &Path) -> Result<()> {
    if row["type"] != "assistant" {
        return Ok(());
    }
    let message = &row["message"];
    let u = &message["usage"];
    let Some(model) = id(&message["model"]) else {
        return Ok(());
    }; // excludes synthetic <...> placeholders
    if !u.is_object() {
        return Ok(());
    }
    let session =
        id(&row["sessionId"]).ok_or("A Claude usage record is missing its session id.")?;
    batch.identify(session)?;
    if let Some(cwd) = row["cwd"].as_str() {
        check_cwd(cwd, checkout)?;
        batch.project_proved = true;
    }
    let at = timestamp(&row["timestamp"])
        .ok_or("A Claude usage record is missing a valid timestamp.")?;
    let msg = id(&message["id"])
        .or_else(|| id(&row["requestId"]))
        .ok_or("A Claude usage record has no stable message or request id.")?;
    let mut add = |usage: &Value, model: &str, position: &str, cost: Option<f64>| -> Result<()> {
        let Some(raw) = count(&usage["input_tokens"]) else {
            return Ok(());
        };
        let Some(output) = count(&usage["output_tokens"]) else {
            return Ok(());
        };
        let cached = count(&usage["cache_read_input_tokens"]).unwrap_or(0);
        let written = count(&usage["cache_creation_input_tokens"]).unwrap_or(0);
        let input = raw
            .checked_add(cached)
            .and_then(|v| v.checked_add(written))
            .ok_or("Invalid Claude input count.")?;
        batch.add(
            digest(&["claude", session, msg, position]),
            Count {
                at,
                model: Some(model.into()),
                input,
                cached: Some(cached),
                written: Some(written),
                output,
                reasoning: None,
                usd: cost,
            },
        )
    };
    add(u, model, "main", money(&row["costUSD"]))?;
    for (i, step) in u["iterations"].as_array().into_iter().flatten().enumerate() {
        if step["type"] == "advisor_message" {
            if let Some(m) = id(&step["model"]) {
                add(step, m, &format!("advisor-{i}"), None)?;
            }
        }
    }
    Ok(())
}

fn grok(row: &Value, batch: &mut Batch, directory_session: &str) -> Result<()> {
    if row["method"] != "_x.ai/session/update" {
        return Ok(());
    }
    let params = &row["params"];
    let update = &params["update"];
    if update["sessionUpdate"] != "turn_completed" || !update["usage"].is_object() {
        return Ok(());
    }
    let session = id(&params["sessionId"]).ok_or("Grok usage is missing its session id.")?;
    if session != directory_session {
        return Err("The Grok session id does not match its original directory.".into());
    }
    batch.identify(session)?;
    let prompt = id(&update["prompt_id"]).ok_or("Grok usage is missing its stable prompt id.")?;
    let at = params["_meta"]["agentTimestampMs"]
        .as_i64()
        .filter(|n| *n > 0 && *n <= 253_402_300_799_999)
        .or_else(|| timestamp(&row["timestamp"]))
        .ok_or("Grok usage is missing its timestamp.")?;
    let usage = &update["usage"];
    let models = usage["modelUsage"].as_object().filter(|v| !v.is_empty());
    let parent_cost = money(&usage["costUsdTicks"]);
    let mut add = |values: &Value, model: Option<&str>, fallback: Option<f64>| -> Result<()> {
        let Some(input) = count(&values["inputTokens"]) else {
            return Ok(());
        };
        let Some(output) = count(&values["outputTokens"]) else {
            return Ok(());
        };
        let cached = count(&values["cachedReadTokens"]);
        let written = count(&values["cacheCreationTokens"]);
        let reasoning = count(&values["reasoningTokens"]);
        if cached.unwrap_or(0).saturating_add(written.unwrap_or(0)) > input
            || reasoning.unwrap_or(0) > output
        {
            return Err("Inconsistent Grok token counters.".into());
        }
        let usd = money(&values["costUsdTicks"])
            .or(fallback)
            .map(|ticks| ticks / 10_000_000_000.);
        batch.add(
            digest(&["grok", session, prompt, model.unwrap_or("")]),
            Count {
                at,
                model: model.map(Into::into),
                input,
                cached,
                written,
                output,
                reasoning,
                usd,
            },
        )
    };
    if let Some(models) = models {
        for (model, values) in models {
            let valid = id(&json!(model)).is_some();
            if !valid {
                return Err("Invalid Grok usage model id.".into());
            }
            // An aggregate charge only identifies a model when there is exactly one.
            add(
                values,
                Some(model),
                if models.len() == 1 { parent_cost } else { None },
            )?;
        }
    } else {
        add(usage, None, parent_cost)?;
    }
    Ok(())
}

fn parse(provider: &str, path: &Path, checkout: &Path) -> Result<Batch> {
    if !local(path)
        || !path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|s| s.eq_ignore_ascii_case("jsonl"))
    {
        return Err("Select a local JSONL transcript.".into());
    }
    let path = path.canonicalize()?;
    if !local(&path) {
        return Err("Choose a local transcript.".into());
    }
    let file = File::open(&path)?;
    let meta = file.metadata()?;
    if !meta.is_file() || meta.len() > MAX_FILE {
        return Err("Choose a regular JSONL file smaller than 128 MiB.".into());
    }
    let checkout = checkout.canonicalize()?;
    let grok_id = if provider == "Grok" {
        Some(grok_directory(&path, &checkout)?)
    } else {
        None
    };
    let mut batch = Batch {
        external: None,
        project_proved: grok_id.is_some(),
        rows: BTreeMap::new(),
    };
    let mut reader = BufReader::new(file.take(meta.len()));
    let mut buffer = Vec::new();
    loop {
        buffer.clear();
        if (&mut reader)
            .take(MAX_LINE + 1)
            .read_until(b'\n', &mut buffer)?
            == 0
        {
            break;
        }
        if buffer.len() as u64 > MAX_LINE {
            return Err("A transcript line exceeds 8 MiB. No usage was imported.".into());
        }
        if buffer.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let row: Value = serde_json::from_slice(&buffer)
            .map_err(|_| "The transcript contains an incomplete or invalid JSON line.")?;
        match &grok_id {
            Some(external) => grok(&row, &mut batch, external)?,
            None => claude(&row, &mut batch, &checkout)?,
        }
    }
    if batch.rows.is_empty() {
        return Err("No supported usage records were found in this transcript.".into());
    }
    if !batch.project_proved {
        return Err(
            "This transcript has no working directory to match to the selected project.".into(),
        );
    }
    Ok(batch)
}

impl Store {
    pub(crate) fn import_target(
        &self,
        project: &str,
        id: &str,
    ) -> std::result::Result<(String, PathBuf), String> {
        let ws = self.apply("workspace.get", json!({"workspaceId":project}))?;
        let peer = self.apply("session.get", json!({"sessionId":id}))?;
        if peer["workspaceId"] != project
            || ws["sample"] == true
            || !matches!(peer["mode"].as_str(), Some("native" | "linked"))
        {
            return Err("Select a native or linked session belonging to this project.".into());
        }
        let provider = peer["provider"]
            .as_str()
            .filter(|s| matches!(*s, "Claude" | "Grok"))
            .ok_or("Choose a Claude or Grok session for transcript import.")?;
        let path = ws["path"]
            .as_str()
            .filter(|p| !p.is_empty())
            .ok_or("Attach this project's checkout before importing a transcript.")?;
        Ok((provider.into(), PathBuf::from(path)))
    }

    pub(crate) fn import_selected(
        &self,
        project: &str,
        id: &str,
        path: &Path,
    ) -> std::result::Result<Value, String> {
        let (provider, checkout) = self.import_target(project, id)?;
        // Disk I/O and JSON parsing happen outside the board's SQLite lock. No
        // message content, filenames, account tokens or external ids are persisted.
        let input = parse(&provider, path, &checkout).map_err(|e| e.to_string())?;
        let save = || -> Result<Value> {
            let mut db = self.db.lock().map_err(|_| "The board is unavailable.")?;
            let tx = db.transaction_with_behavior(TransactionBehavior::Immediate)?;
            let peer = by_id(&tx, SESSIONS, id)?;
            if peer["workspaceId"] != project
                || peer["provider"] != provider
                || by_id(&tx, WORKSPACES, project)?["path"].as_str() != checkout.to_str()
            {
                return Err("The selected project or session has changed.".into());
            }
            let external = input
                .external
                .as_deref()
                .ok_or("Missing transcript identity.")?;
            let identity = digest(&[&provider, external]);
            tx.execute("INSERT OR IGNORE INTO provider_import_sources(provider,fingerprint,session_id) VALUES(?,?,?)",params![provider,&identity[..],id])?;
            let bound:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM provider_import_sources WHERE provider=? AND fingerprint=? AND session_id=?)",params![provider,&identity[..],id],|r|r.get(0))?;
            if !bound {
                return Err(
                    "This transcript or Century session is already linked to a different session."
                        .into(),
                );
            }
            let (mut added, mut updated, mut unchanged) = (0, 0, 0);
            {
                let mut insert=tx.prepare("INSERT OR IGNORE INTO provider_import_usage(session_id,fingerprint,at,model,input,cached,cache_write,output,reasoning,cost_usd) VALUES(?,?,?,?,?,?,?,?,?,?)")?;
                let mut update=tx.prepare("UPDATE provider_import_usage SET at=min(at,?3),model=?4,input=?5,cached=coalesce(?6,cached),cache_write=coalesce(?7,cache_write),
                    output=?8,reasoning=coalesce(?9,reasoning),cost_usd=coalesce(?10,cost_usd) WHERE session_id=?1 AND fingerprint=?2 AND ?5>=input AND ?8>=output AND
                    (?5>input OR ?8>output OR (?6 IS NOT NULL AND ?6 IS NOT cached) OR (?7 IS NOT NULL AND ?7 IS NOT cache_write) OR (?9 IS NOT NULL AND ?9 IS NOT reasoning) OR (?10 IS NOT NULL AND ?10 IS NOT cost_usd))")?;
                for (fingerprint, r) in input.rows {
                    let args = params![
                        id,
                        &fingerprint[..],
                        r.at,
                        r.model,
                        r.input,
                        r.cached,
                        r.written,
                        r.output,
                        r.reasoning,
                        r.usd
                    ];
                    if insert.execute(args)? != 0 {
                        added += 1;
                    } else if update.execute(args)? != 0 {
                        updated += 1;
                    } else {
                        unchanged += 1;
                    }
                }
            }
            tx.commit()?;
            Ok(json!({"cancelled":false,"added":added,"updated":updated,"unchanged":unchanged}))
        };
        save().map_err(|e| e.to_string())
    }
}
