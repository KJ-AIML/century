//! Natural turn-taking in group channels (docs/team/2026-12-12-loki-turn-taking.md).
//!
//! KJ's real use: a post that named no one woke every agent in #general; two agents both did
//! the work and both sent him a choice card. A channel now has a mode (Channel settings):
//! - `routed` (default for Space chat channels): a person's unaddressed post goes to one agent
//!   (the only one on call, or the one whose profile clearly fits), else to nobody with a
//!   "Who should take this?" chip under the post;
//! - `mentions`: unaddressed posts wake nobody;
//! - `open`: everyone, as before, with the thread lease and the one-question rule;
//! - `pipeline`: an ordered list of agents; a post goes to the first, each one's result to the
//!   next.
//! A plain task card (not a Space channel) keeps `legacy`: exactly the earlier rules.
//!
//! Every decision is made once, on the device where the post is written, and recorded in the
//! post itself as its last line: `century-route: {"v":1,"to":[ids],"by":"…","hop":n}`. Other
//! devices read that line (collaboration::audience) instead of deciding again; a post from an
//! older Century has no line and keeps the old rules. Later choices (the chip, a new thread
//! owner) are small person posts ending in `century-turn: {"v":1,"id":post,…}`: they wake
//! nobody themselves and every device applies them to its own agents.
//!
//! Thread owner and lease come from the room's posts, so every device computes the same owner
//! and "handling" state without a relay store: the owner is the agent the thread was routed or
//! handed to, else the first agent that replied; its lease runs ten minutes from its latest
//! activity in the thread. Replies of other agents during the lease are held (shown collapsed).
use super::{by_id, collaboration, field, new_id, now, optional, query, required, save_message_with_id, Result, MESSAGES, TASKS};
use rusqlite::{params, Connection, OptionalExtension};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};

pub(super) const ROUTE_TAG: &str = "century-route:";
pub(super) const TURN_TAG: &str = "century-turn:";
/// How long an owner keeps a thread after its latest activity there.
pub(super) const LEASE_MS: i64 = 10 * 60_000;
/// Agent-to-agent handoffs in a row before Century stops the chain.
pub(super) const DEFAULT_HOPS: i64 = 6;
const MODES: &[&str] = &["routed", "mentions", "open", "pipeline"];
/// Router: the best agent needs this many points and this lead over the next one.
const STRONG: i64 = 3;
const LEAD: i64 = 2;

pub(super) fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "CREATE TABLE IF NOT EXISTS turn_settings (
            task_id TEXT PRIMARY KEY,
            mode TEXT NOT NULL,
            pipeline TEXT NOT NULL DEFAULT '[]',
            hops INTEGER NOT NULL DEFAULT 6,
            shared INTEGER NOT NULL DEFAULT 0,
            updated_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS turn_router (
            space_id TEXT PRIMARY KEY,
            enabled INTEGER NOT NULL DEFAULT 0,
            secret_key TEXT NOT NULL DEFAULT '',
            model TEXT NOT NULL DEFAULT '',
            threshold REAL NOT NULL DEFAULT 0.7,
            updated_at INTEGER NOT NULL
        );",
    )?;
    Ok(())
}

pub(super) fn is_op(op: &str) -> bool {
    op.starts_with("turn.")
}

pub(super) fn read_only(op: &str) -> bool {
    matches!(op, "turn.settings.get" | "turn.router.get" | "turn.plan" | "turn.thread")
}

pub(super) fn op(db: &Connection, op: &str, p: &Value) -> Result<Value> {
    match op {
        "turn.settings.get" => Ok(settings(db, required(p, "taskId", 160)?)?.to_json()),
        "turn.settings.set" => set_settings(db, required(p, "taskId", 160)?, p, false),
        "turn.import" => import(db, p),
        "turn.router.get" => router(db, required(p, "spaceId", 160)?),
        "turn.router.set" => set_router(db, p),
        "turn.plan" => plan(db, p),
        "turn.assign" => assign(db, p),
        "turn.owner" => change_owner(db, p),
        "turn.thread" => {
            let task = required(p, "taskId", 160)?;
            by_id(db, TASKS, task)?;
            Ok(json!(threads(db, task)?.into_values().map(|t| t.to_json()).collect::<Vec<_>>()))
        }
        _ => Err(format!("Unknown board operation: {op}").into()),
    }
}

// ---------------------------------------------------------------- settings

#[derive(Debug, Clone, PartialEq)]
pub(super) struct Settings {
    /// `legacy` (a plain card), or one of MODES.
    pub mode: String,
    pub pipeline: Vec<String>,
    pub hops: i64,
    /// Saved on the relay (every device) rather than only here.
    pub shared: bool,
    pub default: bool,
}

impl Settings {
    fn to_json(&self) -> Value {
        json!({"mode": self.mode, "pipeline": self.pipeline, "hops": self.hops, "shared": self.shared, "default": self.default})
    }
}

fn is_channel(db: &Connection, task: &str) -> Result<bool> {
    Ok(db
        .prepare("SELECT 1 FROM local_space_channels WHERE local_task_id=?1 AND kind='chat'")?
        .exists([task])?)
}

pub(super) fn settings(db: &Connection, task: &str) -> Result<Settings> {
    let row: Option<(String, String, i64, bool)> = db
        .query_row(
            "SELECT mode,pipeline,hops,shared FROM turn_settings WHERE task_id=?1",
            [task],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .optional()?;
    if let Some((mode, pipeline, hops, shared)) = row {
        let pipeline: Vec<String> = serde_json::from_str(&pipeline).unwrap_or_default();
        return Ok(Settings { mode, pipeline, hops, shared, default: false });
    }
    let mode = if is_channel(db, task)? { "routed" } else { "legacy" };
    Ok(Settings { mode: mode.into(), pipeline: vec![], hops: DEFAULT_HOPS, shared: false, default: true })
}

/// Checks a `{mode, pipeline, hops}` value (from the UI or the relay).
pub(super) fn checked(v: &Value) -> Result<(String, Vec<String>, i64)> {
    let mode = v["mode"].as_str().unwrap_or("");
    if !MODES.contains(&mode) {
        return Err("Choose who answers: routed, mentions, open or pipeline.".into());
    }
    let mut pipeline = Vec::new();
    for id in v["pipeline"].as_array().into_iter().flatten() {
        let id = id.as_str().filter(|s| crate::prompts::valid_id(s)).ok_or("Pipeline steps are agent ids.")?;
        if !pipeline.iter().any(|x| x == id) {
            pipeline.push(id.to_owned());
        }
    }
    if pipeline.len() > 8 {
        return Err("A pipeline has at most 8 steps.".into());
    }
    if mode == "pipeline" && pipeline.is_empty() {
        return Err("Pick the first agent of the pipeline.".into());
    }
    let hops = v["hops"].as_i64().unwrap_or(DEFAULT_HOPS);
    if !(1..=20).contains(&hops) {
        return Err("Handoffs in a row: 1 to 20.".into());
    }
    Ok((mode.to_owned(), pipeline, hops))
}

fn set_settings(db: &Connection, task: &str, p: &Value, shared: bool) -> Result<Value> {
    by_id(db, TASKS, task)?;
    let (mode, pipeline, hops) = checked(p)?;
    let shared = shared || p["shared"] == true;
    db.execute(
        "INSERT INTO turn_settings(task_id,mode,pipeline,hops,shared,updated_at) VALUES(?1,?2,?3,?4,?5,?6)
         ON CONFLICT(task_id) DO UPDATE SET mode=excluded.mode,pipeline=excluded.pipeline,hops=excluded.hops,
           shared=excluded.shared,updated_at=excluded.updated_at",
        params![task, mode, json!(pipeline).to_string(), hops, shared, now()],
    )?;
    Ok(settings(db, task)?.to_json())
}

/// `turn.import {spaceId, channels}`: the Space detail's channels carry `turns` on a relay that
/// stores them (`channelTurns`); each bound chat channel takes them.
fn import(db: &Connection, p: &Value) -> Result<Value> {
    let space = required(p, "spaceId", 160)?;
    let mut n = 0;
    for ch in p["channels"].as_array().into_iter().flatten() {
        let (Some(id), true) = (ch["id"].as_str(), ch["turns"].is_object()) else { continue };
        let task: Option<String> = db
            .query_row(
                "SELECT local_task_id FROM local_space_channels WHERE space_id=?1 AND channel_id=?2",
                params![space, id],
                |r| r.get(0),
            )
            .optional()?;
        let Some(task) = task else { continue };
        let Ok((mode, pipeline, hops)) = checked(&ch["turns"]) else { continue };
        let now_set = settings(db, &task)?;
        if now_set.default || now_set.mode != mode || now_set.pipeline != pipeline || now_set.hops != hops || !now_set.shared {
            set_settings(db, &task, &ch["turns"], true)?;
            n += 1;
        }
    }
    Ok(json!({"updated": n}))
}

fn space_of(db: &Connection, task: &str) -> Result<Option<String>> {
    Ok(db
        .query_row("SELECT space_id FROM local_space_channels WHERE local_task_id=?1", [task], |r| r.get(0))
        .optional()?)
}

fn router(db: &Connection, space: &str) -> Result<Value> {
    let row = db
        .query_row(
            "SELECT enabled,secret_key,model,threshold FROM turn_router WHERE space_id=?1",
            [space],
            |r| Ok(json!({"enabled": r.get::<_, bool>(0)?, "secretKey": r.get::<_, String>(1)?,
                "model": r.get::<_, String>(2)?, "threshold": r.get::<_, f64>(3)?})),
        )
        .optional()?;
    let mut out = row.unwrap_or_else(|| json!({"enabled": false, "secretKey": "", "model": "", "threshold": 0.7}));
    out["spaceId"] = json!(space);
    Ok(out)
}

fn set_router(db: &Connection, p: &Value) -> Result<Value> {
    let space = required(p, "spaceId", 160)?;
    let enabled = p["enabled"] == true;
    let key = optional(p, "secretKey", 80)?.unwrap_or("");
    if enabled && key.is_empty() {
        return Err("Pick the saved API key the routing assistant uses.".into());
    }
    if enabled {
        super::key_check::for_provider(db, space, key)?;
    }
    let model = optional(p, "model", 80)?.unwrap_or("");
    let threshold = p["threshold"].as_f64().unwrap_or(0.7);
    if !(0.0..=1.0).contains(&threshold) {
        return Err("Confidence is between 0 and 1.".into());
    }
    db.execute(
        "INSERT INTO turn_router(space_id,enabled,secret_key,model,threshold,updated_at) VALUES(?1,?2,?3,?4,?5,?6)
         ON CONFLICT(space_id) DO UPDATE SET enabled=excluded.enabled,secret_key=excluded.secret_key,
           model=excluded.model,threshold=excluded.threshold,updated_at=excluded.updated_at",
        params![space, enabled, key, model, threshold, now()],
    )?;
    router(db, space)
}

// ---------------------------------------------------------------- markers

fn tagged(body: &str, tag: &str) -> Option<Value> {
    let line = body.trim_end().rsplit('\n').next()?.trim();
    let value: Value = serde_json::from_str(line.strip_prefix(tag)?.trim()).ok()?;
    (value["v"] == 1).then_some(value)
}

/// The routing line a post was written with.
pub(super) fn route_of(body: &str) -> Option<Value> {
    tagged(body, ROUTE_TAG).filter(|v| v["to"].is_array())
}

/// A later choice about another post (chip pick, new owner).
pub(super) fn turn_of(body: &str) -> Option<Value> {
    tagged(body, TURN_TAG).filter(|v| v["id"].as_str().is_some_and(crate::prompts::valid_id))
}

/// The post's text without its routing line.
pub(super) fn strip(body: &str) -> &str {
    if route_of(body).is_some() || turn_of(body).is_some() {
        let text = body.trim_end();
        text[..text.rfind('\n').unwrap_or(0)].trim_end()
    } else {
        body
    }
}

fn ids(v: &Value, key: &str) -> Vec<String> {
    v[key].as_array().into_iter().flatten().filter_map(|x| x.as_str().map(str::to_owned)).collect()
}

/// Rows for people and agents: the routing line becomes `route` (and `turnMarker` for a later
/// choice); the text loses it.
pub(super) fn annotate(rows: &mut [Value]) {
    for row in rows {
        let Some(body) = row["body"].as_str().map(str::to_owned) else { continue };
        if let Some(route) = route_of(&body) {
            row["route"] = route;
        } else if let Some(turn) = turn_of(&body) {
            row["turnMarker"] = turn;
        } else {
            continue;
        }
        row["body"] = json!(strip(&body));
    }
}

// ---------------------------------------------------------------- threads

#[derive(Debug, Clone)]
pub(super) struct Post {
    pub id: String,
    pub session: Option<String>,
    pub reply_to: Option<String>,
    pub at: i64,
    pub route: Option<Value>,
    pub turn: Option<Value>,
    /// A top-level post's addressees: its recipient, else the agents it @mentions.
    pub addressed: Vec<String>,
    /// An agent's request card (`century-request:`): never folded as a held reply.
    pub request: bool,
}

fn posts(db: &Connection, task: &str) -> Result<Vec<Post>> {
    let roster = collaboration::roster(db, task)?;
    let mut stmt = db.prepare_cached(
        "SELECT id,session_id,reply_to,created_at,recipient_id,body FROM messages WHERE task_id=?1 AND quote_of IS NULL AND quote_part=0 ORDER BY seq",
    )?;
    let rows = stmt
        .query_map([task], |r| {
            let body: String = r.get(5)?;
            let reply_to: Option<String> = r.get(2)?;
            let recipient: Option<String> = r.get(4)?;
            let turn = turn_of(&body);
            // Derived from the post itself, so threads from before turn-taking get it too.
            let addressed = match (&reply_to, &turn, recipient) {
                (None, None, Some(to)) => vec![to],
                (None, None, None) => collaboration::mentioned(&body, &roster).ids,
                _ => vec![],
            };
            Ok(Post {
                id: r.get(0)?,
                session: r.get(1)?,
                at: r.get(3)?,
                route: route_of(&body),
                request: matches!(crate::prompts::marker(&body), Some((crate::prompts::Tag::Request, _))),
                turn,
                addressed,
                reply_to,
            })
        })?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(rows)
}

#[derive(Debug, Clone, Default, PartialEq)]
pub(super) struct Thread {
    pub root: String,
    pub owner: Option<String>,
    /// The owner's latest activity in the thread plus LEASE_MS (0 without an owner).
    pub lease_until: i64,
    /// The latest post in the thread (root or reply) is not the owner's: it is working on it.
    pub waiting_on_owner: bool,
    /// Agents' replies posted while another agent held the thread.
    pub held: Vec<String>,
    /// The agents the first post went to (routed, addressed or picked): their replies are
    /// never held, and another agent's reply in such a thread always is.
    pub addressees: Vec<String>,
    /// The chip's pick (`everyone` → all), if someone picked.
    pub picked: Option<Vec<String>>,
    pub picked_everyone: bool,
}

impl Thread {
    pub fn handling(&self, at: i64) -> bool {
        self.owner.is_some() && self.waiting_on_owner && at < self.lease_until
    }
    fn to_json(&self) -> Value {
        json!({"rootId": self.root, "owner": self.owner, "leaseUntil": self.lease_until,
            "handling": self.handling(now()), "held": self.held, "picked": self.picked, "pickedEveryone": self.picked_everyone})
    }
}

/// Owner, lease and held replies of every thread in a card (pure: from the posts alone).
pub(super) fn thread_states(posts: &[Post]) -> HashMap<String, Thread> {
    let mut out: HashMap<String, Thread> = HashMap::new();
    let mut last: HashMap<String, i64> = HashMap::new();
    for p in posts {
        // A root: a top-level post that is not a later choice.
        if p.reply_to.is_none() && p.turn.is_none() {
            let mut t = Thread { root: p.id.clone(), ..Default::default() };
            // Owner: the agent(s) the post went to: its routing line, else its recipient or
            // @mentions. Only an unaddressed post is owned by the first agent that replies.
            let to = p.route.as_ref().map(|r| ids(r, "to")).filter(|to| !to.is_empty()).unwrap_or_else(|| p.addressed.clone());
            if let Some(first) = to.first() {
                t.owner = Some(first.clone());
                t.waiting_on_owner = true;
                last.insert(p.id.clone(), p.at);
            }
            t.addressees = to;
            out.insert(p.id.clone(), t);
            continue;
        }
        if let (Some(turn), None) = (&p.turn, &p.session) {
            let Some(t) = out.get_mut(turn["id"].as_str().unwrap_or_default()) else { continue };
            if let Some(owner) = turn["owner"].as_str() {
                t.owner = Some(owner.to_owned());
                t.waiting_on_owner = true;
                last.insert(t.root.clone(), p.at);
            } else if turn["to"].is_array() || turn["everyone"] == true {
                let to = ids(turn, "to");
                t.picked_everyone = turn["everyone"] == true;
                if to.len() == 1 && !t.picked_everyone && t.owner.is_none() {
                    t.owner = Some(to[0].clone());
                    t.waiting_on_owner = true;
                    last.insert(t.root.clone(), p.at);
                }
                for id in &to {
                    if !t.addressees.contains(id) {
                        t.addressees.push(id.clone());
                    }
                }
                t.picked = Some(to);
            }
            continue;
        }
        let Some(root) = p.reply_to.as_deref() else { continue };
        let Some(t) = out.get_mut(root) else { continue };
        match (&p.session, &t.owner) {
            (Some(agent), None) => {
                t.owner = Some(agent.clone());
                t.waiting_on_owner = false;
                last.insert(root.to_owned(), p.at);
            }
            (Some(agent), Some(owner)) if agent == owner || t.addressees.contains(agent) => {
                t.waiting_on_owner = false;
                last.insert(root.to_owned(), p.at);
            }
            (Some(_), Some(_)) => {
                // Another agent's reply: held while the owner's lease runs, and always in a
                // thread that named its agents. A request card is the agent's question to
                // the owner: never folded.
                let leased = p.at < last.get(root).copied().unwrap_or(0) + LEASE_MS;
                if !p.request && (leased || !t.addressees.is_empty()) {
                    t.held.push(p.id.clone());
                }
            }
            (None, owner) => {
                t.waiting_on_owner = owner.is_some();
                if owner.as_ref().is_some_and(|o| p.route.as_ref().is_some_and(|r| ids(r, "to").contains(o))) {
                    last.insert(root.to_owned(), p.at);
                }
            }
        }
    }
    for t in out.values_mut() {
        if t.owner.is_some() {
            t.lease_until = last.get(&t.root).copied().unwrap_or(0) + LEASE_MS;
        }
    }
    out
}

pub(super) fn threads(db: &Connection, task: &str) -> Result<HashMap<String, Thread>> {
    Ok(thread_states(&posts(db, task)?))
}

/// The thread a post belongs to: its question when it is a reply, else itself.
pub(super) fn root_of(db: &Connection, message: &str) -> Result<String> {
    let mut current = message.to_owned();
    let mut visited = std::collections::HashSet::new();
    let mut stmt = db.prepare_cached("SELECT p.id FROM messages m JOIN messages p
        ON p.id=coalesce(m.quote_of,m.reply_to) AND p.task_id=m.task_id WHERE m.id=?1")?;
    while visited.len() < 64 && visited.insert(current.clone()) {
        let parent: Option<String> = stmt.query_row([&current], |r| r.get(0)).optional()?;
        let Some(parent) = parent else { return Ok(current) };
        current = parent;
    }
    Err("Invalid or excessively nested thread.".into())
}

/// `task.thread` rows: `route` / `turnMarker`, and on each thread root its `turn` (owner,
/// lease, pick), and `held` on replies posted while another agent held the thread.
pub(super) fn annotate_thread(db: &Connection, task: &str, rows: &mut [Value]) -> Result<()> {
    annotate(rows);
    if settings(db, task)?.mode == "legacy" {
        return Ok(());
    }
    let states = threads(db, task)?;
    let held: HashSet<&String> = states.values().flat_map(|t| t.held.iter()).collect();
    for row in rows.iter_mut() {
        let id = row["id"].as_str().unwrap_or_default().to_owned();
        if let Some(t) = states.get(&id) {
            row["turn"] = t.to_json();
        }
        if held.contains(&id) {
            row["held"] = json!(true);
        }
    }
    Ok(())
}

// ---------------------------------------------------------------- router

#[derive(Debug, Clone, Default)]
pub(super) struct Card {
    pub id: String,
    pub name: String,
    pub role: String,
    pub persona: String,
    pub instructions: String,
    pub on_call: bool,
    pub recent: bool,
}

#[derive(Debug, PartialEq)]
pub(super) enum Pick {
    One(String, &'static str),
    Ask,
}

const STOP: &[&str] = &[
    "the", "and", "for", "with", "you", "your", "are", "this", "that", "from", "have", "will", "into",
    "when", "what", "before", "after", "not", "any", "all", "can", "should", "must", "use", "each",
    "then", "them", "they", "its", "our", "out", "about", "only", "also", "more", "than", "unless",
    "ask", "owner", "agent", "please", "make", "keep", "never", "always", "first", "help", "work",
    "need", "does", "done", "like", "just", "some", "other", "their", "there", "here", "who", "how",
];

fn stem(word: &str) -> String {
    let n = word.chars().count();
    word.chars().take(n.saturating_sub(2).max(4).min(n)).collect()
}

fn words(text: &str, min: usize) -> Vec<String> {
    let mut out: Vec<String> = text
        .to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.chars().count() >= min && !STOP.contains(w) && !w.chars().all(|c| c.is_ascii_digit()))
        .map(stem)
        .collect();
    out.sort();
    out.dedup();
    out
}

/// How well a post fits an agent's card: its name said plainly (4), each role word (3), each
/// persona / instructions word (1), and 1 for an agent that took a thread here recently.
pub(super) fn score(post: &str, card: &Card) -> i64 {
    let text = post.to_lowercase();
    let mut points = 0;
    let name = card.name.to_lowercase();
    if name.chars().count() >= 2 && words(&text, 1).iter().any(|w| *w == stem(&name)) || text.contains(&format!("{name},")) {
        points += 4;
    }
    let role = words(&card.role, 3);
    for w in &role {
        if text.contains(w.as_str()) {
            points += 3;
        }
    }
    for w in words(&format!("{} {}", card.persona, card.instructions), 4) {
        if !role.contains(&w) && text.contains(w.as_str()) {
            points += 1;
        }
    }
    points + i64::from(card.recent)
}

/// Rule-based, deterministic routing of an unaddressed top-level post.
pub(super) fn pick(post: &str, cards: &[Card]) -> Pick {
    let on_call: Vec<&Card> = cards.iter().filter(|c| c.on_call).collect();
    if cards.len() == 1 {
        return Pick::One(cards[0].id.clone(), "single");
    }
    if on_call.len() == 1 {
        return Pick::One(on_call[0].id.clone(), "single");
    }
    let pool: Vec<&Card> = if on_call.is_empty() { cards.iter().collect() } else { on_call };
    let mut scored: Vec<(i64, &Card)> = pool.iter().map(|c| (score(post, c), *c)).collect();
    scored.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.id.cmp(&b.1.id)));
    match scored.as_slice() {
        [(best, card), rest @ ..] if *best >= STRONG && rest.first().is_none_or(|(next, _)| best - next >= LEAD) => {
            Pick::One(card.id.clone(), "rule")
        }
        _ => Pick::Ask,
    }
}

/// Agents of a card who could take a post (not its author), with what the router reads.
fn cards(db: &Connection, task: &str, author: Option<&str>, extra: &Value) -> Result<Vec<Card>> {
    let rows = query(
        db,
        "SELECT s.id,s.name,s.status,coalesce(a.role,'') AS role,coalesce(a.persona,'') AS persona,
            coalesce(a.instructions,'') AS instructions FROM task_participants p JOIN sessions s ON s.id=p.session_id
            LEFT JOIN agent_profiles a ON a.session_id=s.id",
        "WHERE p.task_id=?1 AND s.name<>'' AND s.mode<>'sample'
           AND s.id NOT IN (SELECT session_id FROM deleted_sessions) ORDER BY s.name COLLATE NOCASE,s.id",
        [task],
    )?;
    let recent: HashSet<String> = {
        let since = now() - 30 * 60_000;
        let mut stmt = db.prepare_cached(
            "SELECT DISTINCT m.session_id FROM messages m JOIN messages q ON q.id=m.reply_to
             WHERE m.task_id=?1 AND m.session_id IS NOT NULL AND q.session_id IS NULL AND m.created_at>?2",
        )?;
        let ids = stmt.query_map(params![task, since], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        ids
    };
    let given: HashMap<&str, &Value> = extra
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|c| c["id"].as_str().map(|id| (id, c)))
        .collect();
    Ok(rows
        .into_iter()
        .filter(|r| Some(field(r, "id")) != author)
        .map(|r| {
            let id = field(&r, "id").to_owned();
            let text = |k: &str| {
                let own = r[k].as_str().unwrap_or("");
                if own.is_empty() {
                    given.get(id.as_str()).and_then(|c| c[k].as_str()).unwrap_or("").chars().take(1600).collect()
                } else {
                    own.to_owned()
                }
            };
            Card {
                name: field(&r, "name").to_owned(),
                role: text("role"),
                persona: text("persona"),
                instructions: text("instructions"),
                on_call: !matches!(r["status"].as_str(), Some("offline" | "stopped" | "failed")),
                recent: recent.contains(&id),
                id,
            }
        })
        .collect())
}

/// `turn.plan {taskId, body, agentCards?}`: what the router would do with a person's
/// unaddressed post, for the desktop to ask the optional AI router before posting.
fn plan(db: &Connection, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    by_id(db, TASKS, task)?;
    let s = settings(db, task)?;
    let body = p["body"].as_str().unwrap_or("");
    let list = cards(db, task, None, &p["agentCards"])?;
    let ask = s.mode == "routed" && !addressed(db, task, body)? && pick(body, &list) == Pick::Ask && list.len() > 1;
    let ai = match space_of(db, task)? {
        Some(space) => router(db, &space)?,
        None => json!({"enabled": false}),
    };
    Ok(json!({"mode": s.mode, "ask": ask, "ai": ai,
        "cards": list.iter().map(|c| json!({"id": c.id, "name": c.name, "role": c.role,
            "persona": c.persona.chars().take(300).collect::<String>(),
            "instructions": c.instructions.chars().take(600).collect::<String>()})).collect::<Vec<_>>()}))
}

/// The post names someone: `@Name` or `@everyone`.
fn addressed(db: &Connection, task: &str, body: &str) -> Result<bool> {
    let named = collaboration::mentioned(body, &collaboration::roster(db, task)?);
    Ok(named.everyone || !named.ids.is_empty())
}

// ---------------------------------------------------------------- the decision

/// Decides who a new local post is a turn for and writes it into the post (its last line).
/// Called by `message.post` before saving. Leaves the payload alone when the old rules apply.
pub(super) fn decide(db: &Connection, p: &mut Value) -> Result<()> {
    if p["route"] == false || optional(p, "recipientId", 160)?.is_some() {
        return Ok(());
    }
    let body = p["body"].as_str().unwrap_or("").to_owned();
    if crate::prompts::marker(&body).is_some() || route_of(&body).is_some() || turn_of(&body).is_some() {
        return Ok(());
    }
    let parent = match optional(p, "replyTo", 160)? {
        Some(id) => Some(by_id(db, MESSAGES, id)?),
        None => None,
    };
    // A reply to an agent's question goes to that agent, as before.
    if parent.as_ref().is_some_and(|q| q["sessionId"].is_string()) {
        return Ok(());
    }
    let task = match &parent {
        Some(q) => field(q, "taskId").to_owned(),
        None => optional(p, "taskId", 160)?.unwrap_or_default().to_owned(),
    };
    if task.is_empty() {
        return Ok(());
    }
    let s = settings(db, &task)?;
    if s.mode == "legacy" {
        return Ok(());
    }
    let sender = optional(p, "sessionId", 160)?.map(str::to_owned);
    let named = collaboration::mentioned(&body, &collaboration::roster(db, &task)?);
    let route = match &sender {
        None => person_route(db, &task, &s, p, parent.as_ref(), &named)?,
        Some(agent) => agent_route(db, &task, &s, p, agent, &named)?,
    };
    // A person's post in a channel is a question an agent can answer in its thread.
    if sender.is_none() && parent.is_none() && p["kind"].as_str().unwrap_or("note") == "note" {
        p["kind"] = json!("question");
    }
    let Some(route) = route else { return Ok(()) };
    let text = if body.trim().is_empty() { String::new() } else { body.trim_end().to_owned() };
    p["body"] = json!(format!("{text}\n{ROUTE_TAG} {route}"));
    Ok(())
}

fn participants(db: &Connection, task: &str) -> Result<Vec<String>> {
    let mut stmt = db.prepare_cached(&format!(
        "SELECT p.session_id FROM task_participants p JOIN sessions s ON s.id=p.session_id
         WHERE p.task_id=?1 AND s.id NOT IN (SELECT session_id FROM deleted_sessions)
           AND s.id NOT IN ({}) ORDER BY s.name COLLATE NOCASE,s.id",
        super::swaps::ON_HOLD
    ))?;
    let ids = stmt.query_map([task], |r| r.get(0))?.collect::<rusqlite::Result<Vec<String>>>()?;
    Ok(ids)
}

fn person_route(
    db: &Connection,
    task: &str,
    s: &Settings,
    p: &Value,
    parent: Option<&Value>,
    named: &collaboration::Mentions,
) -> Result<Option<Value>> {
    // A person's @mention always wins (the old rules deliver a top-level one; a reply names
    // its agents here, since a reply alone reaches no one).
    if named.everyone || !named.ids.is_empty() {
        if parent.is_none() {
            return Ok(None);
        }
        let to = if named.everyone { participants(db, task)? } else { named.ids.clone() };
        return Ok(Some(json!({"v": 1, "to": to, "by": "mention"})));
    }
    if let Some(q) = parent {
        // A follow-up in a thread: its owner, never everyone again.
        let root = field(q, "id").to_owned();
        let mut t = threads(db, task)?.remove(&root).unwrap_or_default();
        // An agent on hold does not get its threads: the one that took over does.
        if let Some(owner) = t.owner.take() {
            t.owner = super::swaps::stand_in(db, task, &owner)?;
        }
        if let Some(picked) = t.picked.take() {
            let now: Vec<String> = picked.iter().filter_map(|id| super::swaps::stand_in(db, task, id).transpose()).collect::<Result<_>>()?;
            t.picked = Some(now);
        }
        let to = match (s.mode.as_str(), &t.owner) {
            ("mentions", _) => return Ok(Some(json!({"v": 1, "to": [], "by": "mentions"}))),
            ("open", Some(owner)) if now() < t.lease_until => vec![owner.clone()],
            ("open", _) => return Ok(Some(json!({"v": 1, "to": participants(db, task)?, "by": "open"}))),
            (_, Some(owner)) => vec![owner.clone()],
            (_, None) => t.picked.clone().unwrap_or_default(),
        };
        return Ok(Some(json!({"v": 1, "to": to, "by": "owner"})));
    }
    match s.mode.as_str() {
        "mentions" => Ok(Some(json!({"v": 1, "to": [], "by": "mentions"}))),
        "open" => Ok(None),
        "pipeline" => {
            let members = participants(db, task)?;
            Ok(s.pipeline.iter().find(|id| members.contains(id)).map(|first| json!({"v": 1, "to": [first], "by": "pipeline", "hop": 0})))
        }
        _ => {
            let body = p["body"].as_str().unwrap_or("");
            let list = cards(db, task, None, &p["agentCards"])?;
            if list.is_empty() {
                return Ok(Some(json!({"v": 1, "to": [], "by": "ask"})));
            }
            let picked = match pick(body, &list) {
                Pick::One(id, by) => Some((id, by)),
                Pick::Ask => ai_hint(db, task, p, &list)?.map(|id| (id, "ai")),
            };
            Ok(Some(match picked {
                Some((id, by)) => json!({"v": 1, "to": [id], "by": by}),
                None => json!({"v": 1, "to": [], "by": "ask"}),
            }))
        }
    }
}

/// The optional AI router's answer (the desktop asked it before posting): an agent on the card
/// with enough confidence, else nothing (the chip).
fn ai_hint(db: &Connection, task: &str, p: &Value, list: &[Card]) -> Result<Option<String>> {
    let hint = &p["routeHint"];
    let Some(id) = hint["to"].as_str() else { return Ok(None) };
    let threshold = match space_of(db, task)? {
        Some(space) => router(db, &space)?["threshold"].as_f64().unwrap_or(0.7),
        None => 0.7,
    };
    let sure = hint["confidence"].as_f64().unwrap_or(0.0) >= threshold;
    Ok((sure && list.iter().any(|c| c.id == id)).then(|| id.to_owned()))
}

/// How many agent handoffs in a row led to this agent's turn: the hop of the newest post
/// delivered to it here (0 when a person's post woke it).
fn trigger_hop(db: &Connection, task: &str, agent: &str) -> Result<i64> {
    let row: Option<(Option<String>, String)> = db
        .query_row(
            "SELECT m.session_id,m.body FROM board_deliveries d JOIN messages m ON m.id=d.message_id
             WHERE d.session_id=?1 AND m.task_id=?2 ORDER BY m.seq DESC LIMIT 1",
            params![agent, task],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?;
    Ok(match row {
        None | Some((None, _)) => 0,
        Some((Some(_), body)) => route_of(&body).and_then(|r| r["hop"].as_i64()).unwrap_or(1),
    })
}

fn agent_route(
    db: &Connection,
    task: &str,
    s: &Settings,
    p: &Value,
    agent: &str,
    named: &collaboration::Mentions,
) -> Result<Option<Value>> {
    let mut to: Vec<String> = if named.everyone {
        participants(db, task)?.into_iter().filter(|id| id != agent).collect()
    } else {
        named.ids.iter().filter(|id| *id != agent).cloned().collect()
    };
    let mut by = "mention";
    if to.is_empty() && !named.everyone {
        // Pipeline: an agent's result (or its answer in the thread) goes to the next step.
        let kind = p["kind"].as_str().unwrap_or(if p["replyTo"].is_string() { "reply" } else { "note" });
        let next = (s.mode == "pipeline" && matches!(kind, "result" | "reply"))
            .then(|| s.pipeline.iter().position(|id| id == agent))
            .flatten()
            .and_then(|i| s.pipeline.get(i + 1));
        match next {
            Some(next) if participants(db, task)?.contains(next) => {
                to = vec![next.clone()];
                by = "pipeline";
            }
            _ => return Ok(None),
        }
    }
    let hop = trigger_hop(db, task, agent)? + 1;
    if hop > s.hops {
        return Ok(Some(json!({"v": 1, "to": [], "by": "hops", "hop": hop, "limit": s.hops, "wanted": to})));
    }
    Ok(Some(json!({"v": 1, "to": to, "by": by, "hop": hop})))
}

// ---------------------------------------------------------------- later choices

/// Queues `message` for `session` as its turn (once).
fn deliver(db: &Connection, message: &Value, session: &str) -> Result<()> {
    let mut turn = message.clone();
    turn["recipientId"] = json!(session);
    turn["kind"] = json!("question");
    collaboration::route(db, &turn, None)
}

fn is_remote(db: &Connection, id: &str) -> Result<bool> {
    Ok(db
        .prepare("SELECT 1 FROM team_proxies WHERE id=?1 UNION ALL SELECT 1 FROM team_host_proxies WHERE id=?1")?
        .exists([id])?)
}

fn person_root(db: &Connection, task: &str, id: &str) -> Result<Value> {
    let post = by_id(db, MESSAGES, id).map_err(|_| "That post is no longer here.")?;
    if post["taskId"] != task || !post["sessionId"].is_null() || !post["replyTo"].is_null() || !post["quoteOf"].is_null() {
        return Err("Pick an agent for a person's post in this channel.".into());
    }
    Ok(post)
}

fn post_choice(db: &Connection, task: &str, text: &str, turn: Value) -> Result<Value> {
    super::space_channels::ensure_post_reaches_room(db, task, None)?;
    let body = format!("{text}\n{TURN_TAG} {turn}");
    let saved = save_message_with_id(db, &json!({"taskId": task, "kind": "note", "body": body, "author": "You"}), &new_id())?;
    let mut rows = [saved];
    annotate(&mut rows);
    let [saved] = rows;
    Ok(saved)
}

/// `turn.assign {taskId, messageId, to: [ids] | everyone: true}`: the "Who should take this?"
/// chip. Delivers the post to this device's picked agents now; other devices apply the choice
/// post when it arrives.
fn assign(db: &Connection, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    let post = person_root(db, task, required(p, "messageId", 160)?)?;
    let members = participants(db, task)?;
    let everyone = p["everyone"] == true;
    let to: Vec<String> = if everyone { members.clone() } else { ids(p, "to") };
    if to.is_empty() || to.iter().any(|id| !members.contains(id)) {
        return Err("Pick an agent of this channel.".into());
    }
    let names = names(db, &to)?;
    let text = if everyone { "Asked everyone to take this.".to_owned() } else { format!("Asked {} to take this.", names.join(", ")) };
    let turn = json!({"v": 1, "id": post["id"], "to": if everyone { json!([]) } else { json!(to) }, "everyone": everyone});
    let saved = post_choice(db, task, &text, turn)?;
    for id in &to {
        if !is_remote(db, id)? {
            deliver(db, &post, id)?;
        }
    }
    Ok(saved)
}

/// `turn.owner {taskId, messageId, sessionId}`: "Owner: Loki ▾" → another agent owns the thread
/// from now on, and gets the thread's question as its turn.
fn change_owner(db: &Connection, p: &Value) -> Result<Value> {
    let task = required(p, "taskId", 160)?;
    let post = person_root(db, task, required(p, "messageId", 160)?)?;
    let owner = required(p, "sessionId", 160)?;
    if !participants(db, task)?.iter().any(|id| id == owner) {
        return Err("Pick an agent of this channel.".into());
    }
    let name = names(db, &[owner.to_owned()])?.pop().unwrap_or_default();
    let saved = post_choice(db, task, &format!("{name} owns this thread now."), json!({"v": 1, "id": post["id"], "owner": owner}))?;
    if !is_remote(db, owner)? {
        deliver(db, &post, owner)?;
    }
    Ok(saved)
}

fn names(db: &Connection, ids: &[String]) -> Result<Vec<String>> {
    let mut out = Vec::new();
    for id in ids {
        let name: Option<String> = db.query_row("SELECT name FROM sessions WHERE id=?1", [id], |r| r.get(0)).optional()?;
        out.push(name.unwrap_or_else(|| "an agent".into()));
    }
    Ok(out)
}

/// A choice post from another device (team_mirror import): this device's agent it names gets
/// the post it is about as its turn.
pub(super) fn on_imported(db: &Connection, message: &Value, session: &str) -> Result<()> {
    let Some(turn) = turn_of(message["body"].as_str().unwrap_or("")) else { return Ok(()) };
    if !message["sessionId"].is_null() {
        return Ok(());
    }
    let named = turn["owner"].as_str() == Some(session)
        || turn["everyone"] == true
        || ids(&turn, "to").iter().any(|id| id == session);
    if !named {
        return Ok(());
    }
    let Ok(post) = by_id(db, MESSAGES, turn["id"].as_str().unwrap_or_default()) else { return Ok(()) };
    if post["taskId"] != message["taskId"] || !post["sessionId"].is_null() {
        return Ok(());
    }
    deliver(db, &post, session)
}

// ---------------------------------------------------------------- one question per thread

/// Open `century-board ask` cards in the thread of `message` on this card: (agent, card post,
/// request id), this device's and other devices'.
pub(super) fn open_asks(db: &Connection, task: &str, root: &str) -> Result<Vec<(String, String, String)>> {
    let mut out = Vec::new();
    let local = query(
        db,
        "SELECT p.session_id AS agent,p.message_id AS card,p.id,p.spec FROM agent_prompts p",
        "WHERE p.source='ask' AND p.status='pending' AND p.task_id=?1 AND p.message_id IS NOT NULL",
        [task],
    )?;
    for row in local {
        let spec: Value = serde_json::from_str(row["spec"].as_str().unwrap_or("{}")).unwrap_or_default();
        if let Some(re) = spec["re"].as_str() {
            if root_of(db, re)? == root {
                out.push((field(&row, "agent").to_owned(), field(&row, "card").to_owned(), field(&row, "id").to_owned()));
            }
        }
    }
    for row in super::agent_prompts::remote_open(db)? {
        if row["taskId"] != task || row["spec"]["ask"] != true {
            continue;
        }
        let post = by_id(db, MESSAGES, field(&row, "messageId"))?;
        let Some((_, raw)) = crate::prompts::marker(post["body"].as_str().unwrap_or("")) else { continue };
        if let Some(re) = raw["re"].as_str() {
            if root_of(db, re)? == root {
                out.push((field(&row, "sessionId").to_owned(), field(&row, "messageId").to_owned(), field(&row, "id").to_owned()));
            }
        }
    }
    Ok(out)
}

/// The one-question rule for `century-board ask` in a channel: a second agent's question joins
/// the open card (`joins`: the card's post); the same agent asking again is refused.
pub(super) fn one_question(db: &Connection, task: &str, trigger: Option<&str>, agent: &str, tagged: &mut Value) -> Result<()> {
    let Some(trigger) = trigger else { return Ok(()) };
    if settings(db, task)?.mode == "legacy" {
        return Ok(());
    }
    let root = root_of(db, trigger)?;
    let open = open_asks(db, task, &root)?;
    if let Some((_, _, id)) = open.iter().find(|(who, _, _)| who == agent) {
        return Err(format!(
            "Already asked: card {} is still open in this thread. Wait for its answer (century-board wait) before asking again.",
            &id[..id.len().min(8)]
        )
        .into());
    }
    if let Some((_, card, _)) = open.first() {
        tagged["joins"] = json!(card);
    }
    Ok(())
}
