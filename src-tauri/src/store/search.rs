//! ⌘K search (`search.query`): one SQLite FTS5 index over this device's board.
//!
//! The index uses the `trigram` tokenizer, so any substring of three or more characters
//! matches. That is what makes Thai (written without spaces between words) searchable.
//! `search_docs` maps a stable `(kind, ref)` to the FTS rowid; triggers on the source tables
//! keep both current. Space issues, files, board cards and channel names live on the relay;
//! `cache_space` stores what this device last saw from `desktop.spaceDetail` so they are
//! searchable offline. Joined Space channels already mirror their messages into `messages`.
//!
//! User input never reaches FTS5 syntax: every term is a double-quoted phrase with its quotes
//! doubled, short terms use bound `LIKE` patterns with escaped wildcards.
use super::{now, optional, required, Result, Store};
use rusqlite::{params, types::Value as SqlValue, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::HashSet;

/// Bump when the index definition or the trigger set changes: the index is rebuilt on open.
const INDEX_VERSION: i64 = 1;
const MAX_QUERY: usize = 200;
const MAX_TERMS: usize = 8;
const CANDIDATES: i64 = 400;
const AGENT_MAX_LIMIT: i64 = 8;
const AGENT_KINDS: &[&str] = &["decision", "result", "question"];
/// Indexed text per Space file; larger files are indexed up to this many characters.
const FILE_INDEX_CHARS: usize = 100_000;

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS search_meta (single INTEGER PRIMARY KEY CHECK(single=1), version INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS search_docs (
    id INTEGER PRIMARY KEY, kind TEXT NOT NULL, ref TEXT NOT NULL, UNIQUE(kind, ref)
);
CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(title, body, tokenize='trigram');
CREATE TABLE IF NOT EXISTS search_space_items (
    space_id TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('channel','issue','file','card')),
    item_id TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL,
    channel_id TEXT NOT NULL DEFAULT '', space_name TEXT NOT NULL DEFAULT '',
    meta TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL,
    PRIMARY KEY(space_id, kind, item_id)
);
";

/// One indexed source: table, kind, the ref/title/body expressions over NEW/OLD and the
/// columns whose updates re-index the row.
struct Source {
    table: &'static str,
    kind: &'static str,
    key: &'static str,
    title: &'static str,
    body: &'static str,
    columns: &'static str,
}

const SOURCES: &[Source] = &[
    Source { table: "workspaces", kind: "'project'", key: "{}.id", title: "{}.name", body: "coalesce({}.path,'')", columns: "name, path" },
    Source { table: "tasks", kind: "'task'", key: "{}.id", title: "{}.title", body: "{}.goal", columns: "title, goal" },
    Source { table: "sessions", kind: "'session'", key: "{}.id", title: "{}.name", body: "{}.provider", columns: "name, provider" },
    Source { table: "messages", kind: "'message'", key: "{}.id", title: "''", body: "{}.body", columns: "body" },
    Source {
        table: "search_space_items",
        kind: "'sp-'||{}.kind",
        key: "{}.space_id||'/'||{}.item_id",
        title: "{}.title",
        body: "{}.body",
        columns: "title, body, kind, space_id, item_id",
    },
];

fn on(expr: &str, row: &str) -> String {
    expr.replace("{}", row)
}

fn remove_sql(s: &Source) -> String {
    let (kind, key) = (on(s.kind, "OLD"), on(s.key, "OLD"));
    format!(
        "DELETE FROM search_fts WHERE rowid=(SELECT id FROM search_docs WHERE kind={kind} AND ref={key});
         DELETE FROM search_docs WHERE kind={kind} AND ref={key};"
    )
}

fn add_sql(s: &Source) -> String {
    let (kind, key, title, body) = (on(s.kind, "NEW"), on(s.key, "NEW"), on(s.title, "NEW"), on(s.body, "NEW"));
    format!(
        "INSERT OR IGNORE INTO search_docs(kind, ref) VALUES({kind}, {key});
         DELETE FROM search_fts WHERE rowid=(SELECT id FROM search_docs WHERE kind={kind} AND ref={key});
         INSERT INTO search_fts(rowid, title, body)
           VALUES((SELECT id FROM search_docs WHERE kind={kind} AND ref={key}), {title}, {body});"
    )
}

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(SCHEMA)?;
    for s in SOURCES {
        let t = s.table;
        let triggers = [
            (format!("search_{t}_ai"), format!("CREATE TRIGGER search_{t}_ai AFTER INSERT ON {t} BEGIN {} END", add_sql(s))),
            (format!("search_{t}_ad"), format!("CREATE TRIGGER search_{t}_ad AFTER DELETE ON {t} BEGIN {} END", remove_sql(s))),
            (
                format!("search_{t}_au"),
                format!("CREATE TRIGGER search_{t}_au AFTER UPDATE OF {} ON {t} BEGIN {} {} END", s.columns, remove_sql(s), add_sql(s)),
            ),
        ];
        for (name, sql) in triggers {
            // Rewrite a trigger only when it differs. Dropping and recreating it on every
            // open (each century-board call) changed the schema, so every other connection
            // had to re-prepare its statements.
            let current: Option<String> = db
                .query_row("SELECT sql FROM sqlite_master WHERE type='trigger' AND name=?1", [&name], |r| r.get(0))
                .optional()?;
            if current.as_deref() != Some(sql.as_str()) {
                db.execute_batch(&format!("DROP TRIGGER IF EXISTS {name}; {sql};"))?;
            }
        }
    }
    let version: Option<i64> = db
        .query_row("SELECT version FROM search_meta WHERE single=1", [], |r| r.get(0))
        .optional()?;
    if version != Some(INDEX_VERSION) {
        rebuild(db)?;
        db.execute(
            "INSERT OR REPLACE INTO search_meta(single, version) VALUES(1, ?1)",
            [INDEX_VERSION],
        )?;
    }
    Ok(())
}

/// Re-index every source row (first open, or a new `INDEX_VERSION`).
fn rebuild(db: &Connection) -> Result<()> {
    db.execute_batch("DELETE FROM search_docs; DELETE FROM search_fts;")?;
    for s in SOURCES {
        let (kind, key, title, body) = (on(s.kind, "x"), on(s.key, "x"), on(s.title, "x"), on(s.body, "x"));
        db.execute_batch(&format!(
            "INSERT OR IGNORE INTO search_docs(kind, ref) SELECT {kind}, {key} FROM {t} x;
             INSERT INTO search_fts(rowid, title, body)
               SELECT d.id, {title}, {body} FROM {t} x JOIN search_docs d ON d.kind={kind} AND d.ref={key};",
            t = s.table
        ))?;
    }
    Ok(())
}

impl Store {
    /// Keeps a searchable copy of a Space's channels, issues, files and board cards, as last
    /// returned by the relay (`desktop.spaceDetail`). Items gone from the relay are dropped.
    pub fn cache_space_for_search(&self, space_id: &str, detail: &Value) -> std::result::Result<(), String> {
        let mut db = self.db.lock().map_err(|_| "The local board connection is unavailable.")?;
        let tx = db.transaction().map_err(|e| e.to_string())?;
        cache_space(&tx, space_id, detail).map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())
    }
}

fn text(v: &Value, key: &str) -> String {
    match &v[key] {
        Value::String(s) => s.clone(),
        Value::Number(n) => n.to_string(),
        _ => String::new(),
    }
}

pub(super) fn cache_space(db: &Connection, space_id: &str, detail: &Value) -> Result<()> {
    if space_id.is_empty() || space_id.len() > 160 {
        return Err("spaceId is required.".into());
    }
    let space_name = text(&detail["space"], "name");
    let mut rows: Vec<(&str, String, String, String, String, String)> = Vec::new();
    let list = |key: &str| detail[key].as_array().cloned().unwrap_or_default();
    for c in list("channels") {
        let meta = json!({"channelKind": text(&c, "kind")}).to_string();
        rows.push(("channel", text(&c, "id"), text(&c, "name"), text(&c, "topic"), text(&c, "id"), meta));
    }
    for i in list("issues") {
        let meta = json!({"number": i["number"], "status": text(&i, "status"), "priority": text(&i, "priority")}).to_string();
        rows.push(("issue", text(&i, "id"), text(&i, "title"), text(&i, "body"), text(&i, "channelId"), meta));
    }
    for f in list("files") {
        let path = text(&f, "relPath");
        let body: String = text(&f, "content").chars().take(FILE_INDEX_CHARS).collect();
        let meta = json!({"version": f["version"], "updatedBy": text(&f, "updatedBy")}).to_string();
        rows.push(("file", path.clone(), path, body, String::new(), meta));
    }
    for b in list("boardCards") {
        let meta = json!({"stage": text(&b, "stage")}).to_string();
        rows.push(("card", text(&b, "id"), text(&b, "title"), text(&b, "body"), text(&b, "channelId"), meta));
    }
    rows.retain(|r| !r.1.is_empty() && r.1.len() <= 512);
    let keep: HashSet<(String, String)> = rows.iter().map(|r| (r.0.to_owned(), r.1.clone())).collect();
    let mut existing = db.prepare("SELECT kind, item_id FROM search_space_items WHERE space_id=?1")?;
    let stale: Vec<(String, String)> = existing
        .query_map([space_id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Vec<_>>>()?
        .into_iter()
        .filter(|k| !keep.contains(k))
        .collect();
    for (kind, id) in stale {
        db.execute(
            "DELETE FROM search_space_items WHERE space_id=?1 AND kind=?2 AND item_id=?3",
            params![space_id, kind, id],
        )?;
    }
    let at = now();
    for (kind, id, title, body, channel, meta) in rows {
        // Only rewrite changed rows, so the FTS index is not churned on every refresh.
        db.execute(
            "INSERT INTO search_space_items(space_id,kind,item_id,title,body,channel_id,space_name,meta,updated_at)
             VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)
             ON CONFLICT(space_id,kind,item_id) DO UPDATE SET title=excluded.title, body=excluded.body,
               channel_id=excluded.channel_id, space_name=excluded.space_name, meta=excluded.meta,
               updated_at=excluded.updated_at
             WHERE title IS NOT excluded.title OR body IS NOT excluded.body OR channel_id IS NOT excluded.channel_id
               OR space_name IS NOT excluded.space_name OR meta IS NOT excluded.meta",
            params![space_id, kind, id, title, body, channel, space_name, meta, at],
        )?;
    }
    Ok(())
}

/// Terms of a query: whitespace separated, de-duplicated, lowercased, at most `MAX_TERMS`.
pub(super) fn terms(q: &str) -> Vec<String> {
    let mut seen = HashSet::new();
    q.split_whitespace()
        .map(|t| t.to_lowercase())
        .filter(|t| seen.insert(t.clone()))
        .take(MAX_TERMS)
        .collect()
}

/// An FTS5 MATCH expression that is a conjunction of literal phrases: `"a" "b""c"`.
/// Every FTS5 operator, column filter, `*`, `^` or `NEAR` in the input stays literal text.
pub(super) fn match_expression(terms: &[String]) -> Option<String> {
    let long: Vec<String> = terms
        .iter()
        .filter(|t| t.chars().count() >= 3)
        .map(|t| format!("\"{}\"", t.replace('"', "\"\"")))
        .collect();
    (!long.is_empty()).then(|| long.join(" "))
}

/// A `LIKE` pattern matching `term` literally anywhere (escape character `\`).
pub(super) fn like_pattern(term: &str) -> String {
    let mut out = String::from("%");
    for c in term.chars() {
        if matches!(c, '%' | '_' | '\\') {
            out.push('\\');
        }
        out.push(c);
    }
    out.push('%');
    out
}

fn scope_kinds(scope: &str) -> Result<&'static [&'static str]> {
    Ok(match scope {
        "all" => &["project", "task", "session", "message", "sp-channel", "sp-issue", "sp-file", "sp-card"],
        "messages" => &["message"],
        "tasks" => &["task", "sp-issue", "sp-card"],
        "files" => &["sp-file"],
        _ => return Err(format!("Unknown search scope: {scope}").into()),
    })
}

struct Hit {
    kind: String,
    key: String,
    title: String,
    body: String,
    score: f64,
}

pub(super) fn query(db: &Connection, p: &Value) -> Result<Value> {
    let q = optional(p, "q", MAX_QUERY)?.unwrap_or("");
    let scope = optional(p, "scope", 20)?.unwrap_or("all");
    let kinds = scope_kinds(scope)?;
    let limit = p["limit"].as_i64().unwrap_or(30).clamp(1, 100) as usize;
    let include_sample = p["includeSample"].as_bool().unwrap_or(false);
    let terms = terms(q);
    if terms.is_empty() {
        return Ok(json!({"q": q, "scope": scope, "results": []}));
    }
    let short: Vec<String> = terms.iter().filter(|t| t.chars().count() < 3).map(|t| like_pattern(t)).collect();
    let fts = match_expression(&terms);
    let kind_list = kinds.iter().map(|k| format!("'{k}'")).collect::<Vec<_>>().join(",");
    let mut sql = format!(
        "SELECT d.kind, d.ref, f.title, f.body, {score} FROM search_fts f JOIN search_docs d ON d.id=f.rowid
         WHERE d.kind IN ({kind_list})",
        score = if fts.is_some() { "bm25(search_fts, 8.0, 1.0)" } else { "0.0" }
    );
    let mut args: Vec<String> = Vec::new();
    if let Some(expr) = &fts {
        args.push(expr.clone());
        sql.push_str(&format!(" AND search_fts MATCH ?{}", args.len()));
    }
    for pattern in &short {
        args.push(pattern.clone());
        let n = args.len();
        sql.push_str(&format!(" AND (f.title LIKE ?{n} ESCAPE '\\' OR f.body LIKE ?{n} ESCAPE '\\')"));
    }
    sql.push_str(&format!(" ORDER BY 5 LIMIT {CANDIDATES}"));
    let mut statement = db.prepare(&sql)?;
    let mut hits: Vec<Hit> = statement
        .query_map(rusqlite::params_from_iter(args.iter()), |r| {
            Ok(Hit { kind: r.get(0)?, key: r.get(1)?, title: r.get(2)?, body: r.get(3)?, score: -r.get::<_, f64>(4)? })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let whole = terms.join(" ");
    for hit in &mut hits {
        hit.score += boost(&hit.kind, &hit.title, &whole);
    }
    // Fuzzy names: "cntry" finds "Century". Only for single-word queries, as a fallback.
    if terms.len() == 1 && hits.len() < limit {
        let seen: HashSet<(String, String)> = hits.iter().map(|h| (h.kind.clone(), h.key.clone())).collect();
        let mut names = db.prepare(&format!(
            "SELECT d.kind, d.ref, f.title, f.body FROM search_fts f JOIN search_docs d ON d.id=f.rowid
             WHERE d.kind IN ({kind_list}) AND d.kind IN ('project','task','session','sp-channel') AND f.title<>''"
        ))?;
        let rows = names.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?, r.get::<_, String>(3)?)))?;
        for row in rows {
            let (kind, key, title, body) = row?;
            if seen.contains(&(kind.clone(), key.clone())) {
                continue;
            }
            if let Some(f) = fuzzy(&terms[0], &title) {
                hits.push(Hit { kind, key, title, body, score: f });
            }
        }
    }
    hits.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    let mut results = Vec::new();
    for hit in hits {
        if results.len() >= limit {
            break;
        }
        if let Some(mut row) = resolve(db, &hit, include_sample)? {
            row["score"] = json!((hit.score * 1000.0).round() / 1000.0);
            if !matches!(hit.kind.as_str(), "project" | "session" | "sp-channel") {
                row["snippet"] = json!(snippet(&hit.body, &terms, 160));
            }
            results.push(row);
        }
    }
    Ok(json!({"q": q, "scope": scope, "results": results}))
}

/// Scoped search for `century-board search` (`search.agent`): reuses the existing FTS5 trigram
/// index (`search_fts` / `search_docs`) to find messages inside the calling agent's own project
/// or Space only. Never returns results from other projects, other Spaces, archived cards or
/// deleted Space channel messages. Returns at most `AGENT_MAX_LIMIT` (8) short hits, each with
/// who (`author`), when (`createdAt`), which card (`card`, `taskId`) and `id` for `read`.
pub(super) fn agent(db: &Connection, p: &Value) -> Result<Value> {
    let session_id = required(p, "sessionId", 160)?;
    let workspace_id: String = db
        .query_row(
            "SELECT workspace_id FROM sessions
             WHERE id=?1 AND id NOT IN (SELECT session_id FROM deleted_sessions)",
            [session_id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or("Unknown session.")?;
    let space_id: Option<String> = db
        .query_row(
            "SELECT space_id FROM local_spaces WHERE workspace_id=?1 ORDER BY onboarded_at DESC, rowid DESC LIMIT 1",
            [&workspace_id],
            |r| r.get(0),
        )
        .optional()?;
    let q = optional(p, "q", MAX_QUERY)?.unwrap_or("");
    let project = p["project"].as_bool().unwrap_or(false);
    let kind = match optional(p, "kind", 32)? {
        Some(k) if AGENT_KINDS.contains(&k) => Some(k),
        Some(k) => return Err(format!("Unknown search kind: {k}. Use decision, result or question.").into()),
        None => None,
    };
    let limit = p["limit"].as_i64().unwrap_or(AGENT_MAX_LIMIT).clamp(1, AGENT_MAX_LIMIT);
    let has_joined = if project {
        false
    } else {
        db.prepare(
            "SELECT 1 FROM task_participants tp
             JOIN tasks t ON t.id=tp.task_id
             LEFT JOIN local_space_channels c ON c.local_task_id=t.id
             WHERE tp.session_id=?1 AND t.archived_at IS NULL
               AND (t.workspace_id=?2 OR (?3 IS NOT NULL AND c.space_id=?3))
             LIMIT 1",
        )?
        .exists(params![session_id, &workspace_id, space_id.as_deref()])?
    };
    let scope = if !project && has_joined {
        "joined"
    } else if space_id.is_some() {
        "space"
    } else {
        "project"
    };
    let terms = terms(q);
    if terms.is_empty() {
        return Ok(json!({"q": q, "scope": scope, "results": []}));
    }
    let short: Vec<String> = terms.iter().filter(|t| t.chars().count() < 3).map(|t| like_pattern(t)).collect();
    let fts = match_expression(&terms);
    let score = if fts.is_some() { "bm25(search_fts, 8.0, 1.0)" } else { "0.0" };
    let mut sql = format!(
        "SELECT m.id, m.task_id, t.title, m.author, m.kind, m.created_at,
                coalesce(lmm.body, m.body),
                (SELECT i.title FROM search_space_items i
                 WHERE i.space_id=c.space_id AND i.kind='channel' AND i.item_id=c.channel_id),
                {score} AS score
         FROM search_fts f
         JOIN search_docs d ON d.id=f.rowid
         JOIN messages m ON m.id=d.ref
         JOIN tasks t ON t.id=m.task_id
         LEFT JOIN local_space_channels c ON c.local_task_id=t.id
         LEFT JOIN local_message_meta lmm ON lmm.message_id=m.id
         WHERE d.kind='message'
           AND t.archived_at IS NULL
           AND lmm.deleted_at IS NULL"
    );
    let mut args: Vec<SqlValue> = Vec::new();
    let push_text = |args: &mut Vec<SqlValue>, s: String| -> usize {
        args.push(SqlValue::Text(s));
        args.len()
    };
    let ws_idx = push_text(&mut args, workspace_id);
    if let Some(sid) = space_id {
        let sp_idx = push_text(&mut args, sid);
        sql.push_str(&format!(" AND (t.workspace_id=?{ws_idx} OR c.space_id=?{sp_idx})"));
    } else {
        sql.push_str(&format!(" AND t.workspace_id=?{ws_idx}"));
    }
    if scope == "joined" {
        let sess_idx = push_text(&mut args, session_id.to_owned());
        sql.push_str(&format!(
            " AND EXISTS (SELECT 1 FROM task_participants tp WHERE tp.task_id=t.id AND tp.session_id=?{sess_idx})"
        ));
    }
    if let Some(k) = kind {
        let k_idx = push_text(&mut args, k.to_owned());
        sql.push_str(&format!(" AND m.kind=?{k_idx}"));
    }
    if let Some(expr) = &fts {
        let f_idx = push_text(&mut args, expr.clone());
        sql.push_str(&format!(" AND search_fts MATCH ?{f_idx}"));
    }
    for pattern in &short {
        let p_idx = push_text(&mut args, pattern.clone());
        sql.push_str(&format!(" AND coalesce(lmm.body, f.body) LIKE ?{p_idx} ESCAPE '\\'"));
    }
    args.push(SqlValue::Integer(limit));
    let lim_idx = args.len();
    sql.push_str(&format!(" ORDER BY score ASC, m.created_at DESC LIMIT ?{lim_idx}"));
    let mut statement = db.prepare(&sql)?;
    let rows = statement.query_map(rusqlite::params_from_iter(args.iter()), |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, String>(1)?,
            r.get::<_, String>(2)?,
            r.get::<_, String>(3)?,
            r.get::<_, String>(4)?,
            r.get::<_, i64>(5)?,
            r.get::<_, String>(6)?,
            r.get::<_, Option<String>>(7)?,
        ))
    })?;
    let mut results = Vec::new();
    for row in rows {
        let (id, task_id, card, author, msg_kind, created_at, body, channel) = row?;
        let mut item = json!({
            "id": id,
            "kind": msg_kind,
            "author": author,
            "createdAt": created_at,
            "card": card,
            "taskId": task_id,
            "snippet": snippet(&body, &terms, 160),
        });
        if let Some(ch) = channel.filter(|s| !s.is_empty()) {
            item["channel"] = json!(ch);
        }
        results.push(item);
    }
    let mut out = json!({"q": q, "scope": scope, "results": results});
    if let Some(k) = kind {
        out["kind"] = json!(k);
    }
    Ok(out)
}

fn boost(kind: &str, title: &str, q: &str) -> f64 {
    let t = title.to_lowercase();
    let mut b = match kind {
        "project" | "sp-channel" => 3.0,
        "task" | "session" => 2.0,
        "sp-issue" | "sp-card" => 1.5,
        "sp-file" => 1.0,
        _ => 0.0,
    };
    if t == q {
        b += 12.0;
    } else if t.starts_with(q) {
        b += 8.0;
    } else if t.contains(q) {
        b += 5.0;
    }
    b
}

/// Subsequence match of `q` in `name`, scored for contiguous runs and an early start.
/// None when the characters are spread too thin to be a deliberate abbreviation.
pub(super) fn fuzzy(q: &str, name: &str) -> Option<f64> {
    let needle: Vec<char> = q.to_lowercase().chars().collect();
    let hay: Vec<char> = name.to_lowercase().chars().collect();
    if needle.len() < 2 {
        return None;
    }
    let (mut at, mut first, mut last, mut runs) = (0usize, None, 0usize, 0usize);
    for (i, c) in hay.iter().enumerate() {
        if at < needle.len() && *c == needle[at] {
            if first.is_none() {
                first = Some(i);
            } else if i != last + 1 {
                runs += 1;
            }
            last = i;
            at += 1;
        }
    }
    let first = first?;
    if at < needle.len() {
        return None;
    }
    let span = last - first + 1;
    if span > needle.len() * 3 || runs + 1 > needle.len() * 2 / 3 + 1 {
        return None;
    }
    Some(1.0 + needle.len() as f64 / span as f64 - first as f64 * 0.05 - runs as f64 * 0.2)
}

/// A plain-text excerpt around the first term found in `body` (whitespace collapsed).
/// Highlighting happens in the UI, which escapes the text first.
pub(super) fn snippet(body: &str, terms: &[String], width: usize) -> String {
    let flat: Vec<char> = body.split_whitespace().collect::<Vec<_>>().join(" ").chars().collect();
    let lower: Vec<char> = flat.iter().map(|c| c.to_lowercase().next().unwrap_or(*c)).collect();
    let mut found: Option<usize> = None;
    for term in terms {
        let t: Vec<char> = term.chars().collect();
        if t.is_empty() || t.len() > lower.len() {
            continue;
        }
        if let Some(i) = (0..=lower.len() - t.len()).find(|&i| lower[i..i + t.len()] == t[..]) {
            found = Some(found.map_or(i, |f: usize| f.min(i)));
        }
    }
    let at = found.unwrap_or(0);
    let mut start = at.saturating_sub(width / 3);
    // Never split a base letter from its marks (Thai vowels and tone marks above or below).
    while start > 0 && combining(flat[start]) {
        start -= 1;
    }
    let mut end = (start + width).min(flat.len());
    while end < flat.len() && combining(flat[end]) {
        end += 1;
    }
    let mut out: String = flat[start..end].iter().collect();
    if start > 0 {
        out.insert(0, '…');
    }
    if end < flat.len() {
        out.push('…');
    }
    out
}

/// Combining marks that must stay with the letter before them (Thai, Lao and general diacritics).
fn combining(c: char) -> bool {
    matches!(c, '\u{0300}'..='\u{036F}' | '\u{0E31}' | '\u{0E34}'..='\u{0E3A}' | '\u{0E47}'..='\u{0E4E}'
        | '\u{0EB1}' | '\u{0EB4}'..='\u{0EBC}' | '\u{0EC8}'..='\u{0ECD}' | '\u{200C}' | '\u{200D}')
}

/// Turns one index hit into the row the palette shows; None for rows that are hidden here
/// (deleted sessions, the sample project unless asked for, records that no longer exist).
fn resolve(db: &Connection, hit: &Hit, include_sample: bool) -> Result<Option<Value>> {
    let sample_ok = |sample: bool| include_sample || !sample;
    let row = match hit.kind.as_str() {
        "project" => db
            .query_row("SELECT id, name, sample FROM workspaces WHERE id=?1", [&hit.key], |r| {
                Ok((json!({"kind": "project", "id": r.get::<_, String>(0)?, "title": r.get::<_, String>(1)?, "workspaceId": r.get::<_, String>(0)?}), r.get::<_, bool>(2)?))
            })
            .optional()?,
        "task" => db
            .query_row(
                "SELECT t.id, t.title, t.workspace_id, w.name, w.sample, t.stage, t.updated_at,
                   c.space_id, c.channel_id, coalesce((SELECT name FROM local_spaces s WHERE s.space_id=c.space_id),
                     (SELECT space_name FROM search_space_items i WHERE i.space_id=c.space_id AND i.kind='channel' AND i.item_id=c.channel_id))
                 FROM tasks t JOIN workspaces w ON w.id=t.workspace_id
                 LEFT JOIN local_space_channels c ON c.local_task_id=t.id WHERE t.id=?1 AND t.archived_at IS NULL",
                [&hit.key],
                |r| {
                    Ok((json!({"kind": "task", "id": r.get::<_, String>(0)?, "title": r.get::<_, String>(1)?,
                        "workspaceId": r.get::<_, String>(2)?, "projectName": r.get::<_, String>(3)?,
                        "stage": r.get::<_, String>(5)?, "updatedAt": r.get::<_, i64>(6)?,
                        "spaceId": r.get::<_, Option<String>>(7)?, "channelId": r.get::<_, Option<String>>(8)?,
                        "spaceName": r.get::<_, Option<String>>(9)?}), r.get::<_, bool>(4)?))
                },
            )
            .optional()?,
        "session" => db
            .query_row(
                "SELECT s.id, s.name, s.workspace_id, w.name, w.sample, s.provider, s.status FROM sessions s
                 JOIN workspaces w ON w.id=s.workspace_id
                 WHERE s.id=?1 AND s.id NOT IN (SELECT session_id FROM deleted_sessions)",
                [&hit.key],
                |r| {
                    Ok((json!({"kind": "session", "id": r.get::<_, String>(0)?, "title": r.get::<_, String>(1)?,
                        "workspaceId": r.get::<_, String>(2)?, "projectName": r.get::<_, String>(3)?,
                        "provider": r.get::<_, String>(5)?, "status": r.get::<_, String>(6)?}), r.get::<_, bool>(4)?))
                },
            )
            .optional()?,
        "message" => db
            .query_row(
                "SELECT m.id, m.task_id, t.title, t.workspace_id, w.name, w.sample, m.author, m.kind, m.created_at,
                   c.space_id, c.channel_id, coalesce((SELECT name FROM local_spaces s WHERE s.space_id=c.space_id),
                     (SELECT space_name FROM search_space_items i WHERE i.space_id=c.space_id AND i.kind='channel' AND i.item_id=c.channel_id)),
                   (SELECT i.title FROM search_space_items i WHERE i.space_id=c.space_id AND i.kind='channel' AND i.item_id=c.channel_id)
                 FROM messages m JOIN tasks t ON t.id=m.task_id JOIN workspaces w ON w.id=t.workspace_id
                 LEFT JOIN local_space_channels c ON c.local_task_id=t.id WHERE m.id=?1 AND t.archived_at IS NULL",
                [&hit.key],
                |r| {
                    Ok((json!({"kind": "message", "id": r.get::<_, String>(0)?, "taskId": r.get::<_, String>(1)?,
                        "title": r.get::<_, String>(2)?, "workspaceId": r.get::<_, String>(3)?,
                        "projectName": r.get::<_, String>(4)?, "author": r.get::<_, String>(6)?,
                        "messageKind": r.get::<_, String>(7)?, "createdAt": r.get::<_, i64>(8)?,
                        "spaceId": r.get::<_, Option<String>>(9)?, "channelId": r.get::<_, Option<String>>(10)?,
                        "spaceName": r.get::<_, Option<String>>(11)?, "channelName": r.get::<_, Option<String>>(12)?}), r.get::<_, bool>(5)?))
                },
            )
            .optional()?,
        kind if kind.starts_with("sp-") => {
            let Some((space, item)) = hit.key.split_once('/') else { return Ok(None) };
            db.query_row(
                "SELECT i.title, i.channel_id, i.space_name, i.meta, i.updated_at,
                   (SELECT c.title FROM search_space_items c WHERE c.space_id=i.space_id AND c.kind='channel' AND c.item_id=i.channel_id)
                 FROM search_space_items i WHERE i.space_id=?1 AND i.kind=?2 AND i.item_id=?3",
                params![space, &kind[3..], item],
                |r| {
                    let meta: Value = serde_json::from_str(&r.get::<_, String>(3)?).unwrap_or(Value::Null);
                    Ok((json!({"kind": &kind[3..], "id": item, "title": r.get::<_, String>(0)?, "spaceId": space,
                        "channelId": r.get::<_, String>(1)?, "spaceName": r.get::<_, String>(2)?, "meta": meta,
                        "updatedAt": r.get::<_, i64>(4)?, "channelName": r.get::<_, Option<String>>(5)?}), false))
                },
            )
            .optional()?
        }
        _ => None,
    };
    Ok(row.and_then(|(value, sample)| sample_ok(sample).then_some(value)))
}
