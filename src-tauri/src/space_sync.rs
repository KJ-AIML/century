//! W3 perf: the one background loop that talks to the Cloud Relay.
//!
//! Before W3 every device synced every channel room every 4 s and heartbeat every Space every
//! 28 s, whether anything changed or not (~100k relay requests a day for one idle device with
//! two Spaces). Now one `POST /v1/spaces/sync` call per tick carries this device's heartbeat
//! for every Space it is set up in and answers what changed: the Space revision, the message
//! meta revision, presence, and each chat room's [last seq, member rev]. A room is synced only
//! when its seq or rev moved, or when this device has posts waiting (checked locally every 2 s,
//! no network). The tick slows down when the window is hidden and speeds up while the user is
//! active or a conversation is moving.
//!
//! A relay without the sync route (deployed before W3) is detected from `/health` and served
//! by the old loops at gentler rates (legacy mode), rechecked every 30 minutes.
use crate::team::Team;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

/// What the window reports (`desktop.spaceActivity`). The engine starts at `Visible`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Activity {
    /// Focused and touched in the last [`ACTIVE_FOR`].
    Active,
    /// On screen, or not reported (the headless E2E host).
    Visible,
    /// Minimised, hidden or the screen is locked.
    Hidden,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Mode {
    /// Relay not configured or not probed yet.
    Unknown,
    /// The relay has `POST /v1/spaces/sync`.
    Changes,
    /// An older relay: per-room syncs and per-Space heartbeats, at gentler rates.
    Legacy,
}

/// An "active" report lasts this long without a new one.
pub(crate) const ACTIVE_FOR: Duration = Duration::from_secs(90);
/// A detected change keeps the fast cadence this long (a conversation is moving).
pub(crate) const HOT_FOR: Duration = Duration::from_secs(90);
/// Local outbox check (SQLite only, no network).
const OUTBOX_EVERY: Duration = Duration::from_secs(2);
/// Rooms the hub vouches for are still read this often, as a safety net.
const SAFETY_EVERY: Duration = Duration::from_secs(30 * 60);
/// Legacy mode re-probes `/health` this often (the lead may deploy the new relay meanwhile).
const REPROBE_EVERY: Duration = Duration::from_secs(30 * 60);
/// Legacy mode keeps the old per-Space heartbeat period.
const LEGACY_HEARTBEAT: Duration = Duration::from_secs(28);
/// Most pages read from one room in one go (12 messages a page).
const PAGE_BURST: usize = 50;

/// The sync call period. Hidden stays under the hub's 90 s online window even with jitter.
pub(crate) fn changes_every(activity: Activity, hot: bool) -> Duration {
    match (activity, hot) {
        (Activity::Active, _) | (_, true) => Duration::from_secs(5),
        (Activity::Visible, false) => Duration::from_secs(15),
        (Activity::Hidden, false) => Duration::from_secs(55),
    }
}

/// Per-room sync period when the relay cannot say what changed (legacy relay, or a team room
/// that is not a Space channel). Hidden stays under the room's 45 s online window.
pub(crate) fn room_every(activity: Activity, hot: bool) -> Duration {
    match (activity, hot) {
        (Activity::Active, _) | (_, true) => Duration::from_secs(8),
        (Activity::Visible, false) => Duration::from_secs(15),
        (Activity::Hidden, false) => Duration::from_secs(30),
    }
}

/// 90%..105% of `base`, so devices started together drift apart and a hidden tick never
/// passes the presence window.
pub(crate) fn jitter(base: Duration, seed: u64) -> Duration {
    let permille = 900 + (seed % 151);
    base * permille as u32 / 1000
}

fn seed() -> u64 {
    let b = uuid::Uuid::new_v4().into_bytes();
    u64::from_le_bytes([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7]])
}

#[derive(Default, Clone)]
struct SpaceSeen {
    rev: i64,
    meta_rev: i64,
    presence: String,
    devices: Option<Value>,
    missing: bool,
    /// Sum of the member revs of the Space's chat rooms (who is in which channel).
    room_rev: i64,
    /// Bumped whenever rev, meta rev or presence moves; the UI compares this one number.
    version: u64,
}

#[derive(Default)]
struct BindingSeen {
    /// The room [seq, rev] this binding last read up to.
    synced: Option<(i64, i64)>,
    outbox: String,
    last: Option<Instant>,
    failures: u32,
    retry_at: Option<Instant>,
}

struct Inner {
    activity: Activity,
    activity_at: Instant,
    watch: Vec<String>,
    mode: Mode,
    probed_at: Option<Instant>,
    spaces: HashMap<String, SpaceSeen>,
    rooms: HashMap<String, (i64, i64)>,
    bindings: HashMap<(String, String), BindingSeen>,
    running: HashSet<(String, String)>,
    hot_until: Option<Instant>,
    unreachable: bool,
    kick: bool,
    /// Relay requests made by this loop, by kind (shown in `desktop.spaceSyncState`).
    requests: HashMap<&'static str, u64>,
    started: Instant,
}

pub(crate) struct Engine {
    inner: Mutex<Inner>,
    wake: Condvar,
}

impl Default for Engine {
    fn default() -> Self {
        let now = Instant::now();
        Self {
            inner: Mutex::new(Inner {
                activity: Activity::Visible,
                activity_at: now,
                watch: Vec::new(),
                mode: Mode::Unknown,
                probed_at: None,
                spaces: HashMap::new(),
                rooms: HashMap::new(),
                bindings: HashMap::new(),
                running: HashSet::new(),
                hot_until: None,
                unreachable: false,
                kick: false,
                requests: HashMap::new(),
                started: now,
            }),
            wake: Condvar::new(),
        }
    }
}

fn binding_key(link: &Value) -> (String, String) {
    (
        link["taskId"].as_str().unwrap_or_default().to_owned(),
        link["sessionId"].as_str().unwrap_or_default().to_owned(),
    )
}

impl Inner {
    fn effective_activity(&self, now: Instant) -> Activity {
        if self.activity == Activity::Active && now.duration_since(self.activity_at) > ACTIVE_FOR {
            Activity::Visible
        } else {
            self.activity
        }
    }
    fn hot(&self, now: Instant) -> bool {
        self.hot_until.is_some_and(|t| t > now)
    }
    fn count(&mut self, kind: &'static str) {
        *self.requests.entry(kind).or_default() += 1;
    }
}

impl Engine {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// `desktop.spaceActivity {state, watch}`: the window's state and the Spaces it shows.
    pub(crate) fn set_activity(&self, p: &Value) -> Value {
        let now = Instant::now();
        let mut inner = self.lock();
        let next = match p["state"].as_str() {
            Some("active") => Activity::Active,
            Some("hidden") => Activity::Hidden,
            Some("visible") => Activity::Visible,
            _ => inner.activity,
        };
        // Waking up (hidden -> on screen, or the first touch) reads the relay right away.
        let was = inner.effective_activity(now);
        if next != Activity::Hidden && was != next && was != Activity::Active {
            inner.kick = true;
        }
        inner.activity = next;
        inner.activity_at = now;
        if let Some(list) = p["watch"].as_array() {
            let mut seen = HashSet::new();
            inner.watch = list
                .iter()
                .filter_map(Value::as_str)
                .filter(|s| !s.is_empty() && s.len() <= 64 && seen.insert(s.to_string()))
                .take(16)
                .map(str::to_owned)
                .collect();
        }
        let kick = inner.kick;
        drop(inner);
        if kick {
            self.wake.notify_all();
        }
        self.state()
    }

    /// The relay URL or secret changed: forget what the old one could do and probe again now.
    pub(crate) fn relay_changed(&self) {
        let mut inner = self.lock();
        inner.mode = Mode::Unknown;
        inner.probed_at = None;
        inner.kick = true;
        drop(inner);
        self.wake.notify_all();
    }

    /// Reads the relay on the next loop turn (a local post, a new channel, a Space opened).
    pub(crate) fn kick(&self) {
        self.lock().kick = true;
        self.wake.notify_all();
    }

    /// `desktop.spaceSyncState`: local only, no network. The UI polls this and reads a Space
    /// detail, its message meta or its members only when that Space's numbers moved.
    pub(crate) fn state(&self) -> Value {
        let now = Instant::now();
        let inner = self.lock();
        let activity = inner.effective_activity(now);
        let hot = inner.hot(now);
        let spaces: serde_json::Map<String, Value> = inner
            .spaces
            .iter()
            .map(|(id, s)| {
                (
                    id.clone(),
                    json!({"rev": s.rev, "metaRev": s.meta_rev, "presence": s.presence,
                        "roomRev": s.room_rev, "version": s.version, "missing": s.missing}),
                )
            })
            .collect();
        let every = match inner.mode {
            Mode::Changes => changes_every(activity, hot),
            _ => room_every(activity, hot),
        };
        json!({
            "mode": match inner.mode { Mode::Changes => "changes", Mode::Legacy => "legacy", Mode::Unknown => "unknown" },
            "activity": match activity { Activity::Active => "active", Activity::Visible => "visible", Activity::Hidden => "hidden" },
            "hot": hot,
            "everyMs": every.as_millis() as u64,
            "unreachable": inner.unreachable,
            "spaces": spaces,
            "requests": inner.requests,
            "uptimeMs": now.duration_since(inner.started).as_millis() as u64,
        })
    }

    fn wait(&self, timeout: Duration) {
        let inner = self.lock();
        if inner.kick {
            return;
        }
        let _ = self.wake.wait_timeout(inner, timeout);
    }
}

/// The loop. Runs until the Team stops.
pub(crate) fn run(team: Arc<Team>) {
    let engine = team.sync_engine();
    let mut next_tick = Instant::now();
    let mut next_outbox = Instant::now();
    let mut next_heartbeat = Instant::now();
    while !team.is_stopping() {
        let now = Instant::now();
        let bindings = match team.store().team("team-bindings", &json!({})) {
            Ok(Value::Array(rows)) => rows,
            _ => Vec::new(),
        };
        if now >= next_outbox {
            next_outbox = now + OUTBOX_EVERY;
            send_outboxes(&team, &bindings);
        }
        let kicked = std::mem::take(&mut engine.lock().kick);
        if now >= next_tick || kicked {
            tick(&team, &bindings, &mut next_heartbeat);
            let inner = engine.lock();
            let activity = inner.effective_activity(now);
            let every = match inner.mode {
                Mode::Changes => changes_every(activity, inner.hot(now)),
                _ => room_every(activity, inner.hot(now)),
            };
            drop(inner);
            next_tick = Instant::now() + jitter(every, seed());
        }
        uncovered_rooms(&team, &bindings);
        let until = next_tick.min(next_outbox).saturating_duration_since(Instant::now());
        engine.wait(until.min(Duration::from_secs(1)));
    }
}

/// Bindings with local posts waiting go out now, whatever the cadence. A post the relay
/// keeps refusing (same outbox as last time) waits for the normal cadence instead.
fn send_outboxes(team: &Arc<Team>, bindings: &[Value]) {
    for link in bindings {
        let key = binding_key(link);
        let Ok(Value::Array(posts)) = team.store().team(
            "team-outbox",
            &json!({"taskId": key.0, "sessionId": key.1}),
        ) else {
            continue;
        };
        if posts.is_empty() {
            continue;
        }
        let sig = posts
            .iter()
            .filter_map(|p| p["id"].as_str())
            .collect::<Vec<_>>()
            .join(",");
        let engine = team.sync_engine();
        let mut inner = engine.lock();
        let now = Instant::now();
        if inner
            .bindings
            .get(&key)
            .is_some_and(|s| s.outbox == sig || s.retry_at.is_some_and(|t| t > now))
        {
            continue;
        }
        inner.hot_until = Some(Instant::now() + HOT_FOR);
        drop(inner);
        // Recorded only once a read really starts: a read already running may have taken the
        // outbox before this post, so the next turn tries again.
        if sync_binding(team, link.clone(), None) {
            engine.lock().bindings.entry(key).or_default().outbox = sig;
        }
    }
}

fn relay_configured(team: &Team) -> bool {
    team.store()
        .team("relay-config-get", &json!({}))
        .ok()
        .is_some_and(|c| {
            c["url"].as_str().is_some_and(|s| !s.trim().is_empty())
                && c["secret"].as_str().is_some_and(|s| !s.trim().is_empty())
        })
}

fn tick(team: &Arc<Team>, bindings: &[Value], next_heartbeat: &mut Instant) {
    let engine = team.sync_engine();
    if !relay_configured(team) {
        engine.lock().mode = Mode::Unknown;
        return;
    }
    let (mode, probe) = {
        let inner = engine.lock();
        let due = inner
            .probed_at
            .is_none_or(|t| t.elapsed() >= REPROBE_EVERY);
        (inner.mode, inner.mode != Mode::Changes && due)
    };
    let mode = if probe { probe_relay(team) } else { mode };
    match mode {
        Mode::Changes => {
            if let Err(error) = changes(team, bindings) {
                // A relay rolled back to a version without the route: legacy until re-probed.
                if error.contains("Invalid space ID") || error.contains("Not found") {
                    let mut inner = engine.lock();
                    inner.mode = Mode::Legacy;
                    inner.probed_at = Some(Instant::now());
                }
            }
        }
        Mode::Legacy | Mode::Unknown => {
            if Instant::now() >= *next_heartbeat {
                *next_heartbeat = Instant::now() + LEGACY_HEARTBEAT;
                let sent = crate::spaces::heartbeat_all(team);
                let mut inner = engine.lock();
                for _ in 0..sent {
                    inner.count("presence");
                }
            }
            // Legacy rooms are read by `uncovered_rooms` on the room cadence.
        }
    }
}

fn probe_relay(team: &Team) -> Mode {
    let engine = team.sync_engine();
    let cfg = team.store().team("relay-config-get", &json!({})).unwrap_or(Value::Null);
    let url = cfg["url"].as_str().unwrap_or("").trim().to_owned();
    // Without a secret relay-check reads only the public /health.
    let health = team.bridge_public("relay-check", &json!({"url": url}));
    let mut inner = engine.lock();
    inner.count("health");
    inner.probed_at = Some(Instant::now());
    match health {
        Ok(h) => {
            inner.unreachable = false;
            inner.mode = if h["changes"].as_i64().unwrap_or(0) >= 1 {
                Mode::Changes
            } else {
                Mode::Legacy
            };
        }
        Err(_) => {
            inner.unreachable = true;
            // Try again on the next tick rather than in 30 minutes.
            inner.probed_at = None;
            if inner.mode == Mode::Unknown {
                inner.mode = Mode::Legacy;
            }
        }
    }
    inner.mode
}

/// One sync call; then the rooms whose seq or rev moved are read.
fn changes(team: &Arc<Team>, bindings: &[Value]) -> Result<(), String> {
    let engine = team.sync_engine();
    let store = team.store();
    let device = store.team("space-device-info", &json!({}))?;
    let mut ids: Vec<(String, bool)> = Vec::new();
    if let Ok(Value::Array(local)) = store.team("space-local-ids", &json!({})) {
        ids.extend(local.iter().filter_map(Value::as_str).map(|s| (s.to_owned(), true)));
    }
    for id in engine.lock().watch.clone() {
        if !ids.iter().any(|(x, _)| *x == id) {
            ids.push((id, false));
        }
    }
    ids.truncate(32);
    if ids.is_empty() {
        return Ok(());
    }
    let spaces: Vec<Value> = {
        let known = engine.lock().spaces.clone();
        ids.iter()
            .map(|(id, local)| {
                let mut item = json!({
                    "id": id,
                    "presence": known.get(id).map(|s| s.presence.clone()).unwrap_or_default(),
                });
                if *local {
                    if let Ok(info) = store.team("space-device-info", &json!({"spaceId": id})) {
                        item["heartbeat"] = json!({"wsPath": info["wsPath"], "agents": info["agents"]});
                    }
                }
                item
            })
            .collect()
    };
    let body = json!({
        "deviceId": device["deviceId"],
        "deviceName": device["deviceName"],
        "platform": device["platform"],
        "spaces": spaces,
    });
    engine.lock().count("sync");
    let answer = match team.relay_api("POST", "/v1/spaces/sync", Some(&body)) {
        Ok(answer) => answer,
        Err(error) => {
            engine.lock().unreachable = true;
            return Err(error);
        }
    };
    let mut presence_updates = Vec::new();
    {
        let mut inner = engine.lock();
        inner.unreachable = false;
        let mut moved = false;
        for (id, s) in answer["spaces"].as_object().into_iter().flatten() {
            let seen = inner.spaces.entry(id.clone()).or_default();
            let rev = s["rev"].as_i64().unwrap_or(0);
            let meta_rev = s["metaRev"].as_i64().unwrap_or(0);
            let presence = s["presence"].as_str().unwrap_or("").to_owned();
            let missing = s["missing"].as_bool().unwrap_or(false);
            let room_rev: i64 = s["rooms"]
                .as_object()
                .into_iter()
                .flatten()
                .map(|(_, pair)| pair[1].as_i64().unwrap_or(0))
                .sum();
            let first = seen.version == 0;
            if first
                || seen.rev != rev
                || seen.meta_rev != meta_rev
                || seen.presence != presence
                || seen.missing != missing
                || seen.room_rev != room_rev
            {
                if !first {
                    moved = true;
                }
                seen.version += 1;
            }
            seen.rev = rev;
            seen.meta_rev = meta_rev;
            seen.presence = presence;
            seen.missing = missing;
            seen.room_rev = room_rev;
            if let Some(devices) = s.get("devices").filter(|d| d.is_array()) {
                seen.devices = Some(devices.clone());
                presence_updates.push(devices.clone());
            }
            for (room, pair) in s["rooms"].as_object().into_iter().flatten() {
                let seq = pair[0].as_i64().unwrap_or(0);
                let rev = pair[1].as_i64().unwrap_or(0);
                inner.rooms.insert(room.clone(), (seq, rev));
            }
        }
        if moved {
            inner.hot_until = Some(Instant::now() + HOT_FOR);
        }
    }
    for devices in presence_updates {
        let _ = store.apply_remote_presence(&devices);
    }
    // Rooms whose seq / member rev moved since this binding last read them.
    for link in bindings {
        let key = binding_key(link);
        let room = link["hostTask"].as_str().unwrap_or_default();
        let target = {
            let inner = engine.lock();
            let Some(&target) = inner.rooms.get(room) else { continue };
            let seen = inner.bindings.get(&key);
            if seen.and_then(|s| s.synced) == Some(target) {
                continue;
            }
            // Our own post already read: the cursor is at the room's last seq.
            if let Some(s) = seen.and_then(|s| s.synced) {
                let after = link["after"].as_i64().unwrap_or(0);
                if s.1 == target.1 && after >= target.0 {
                    drop(inner);
                    if let Some(b) = engine.lock().bindings.get_mut(&key) {
                        b.synced = Some(target);
                    }
                    continue;
                }
            }
            if seen.is_some_and(|s| s.retry_at.is_some_and(|t| t > Instant::now())) {
                continue;
            }
            target
        };
        sync_binding(team, link.clone(), Some(target));
    }
    Ok(())
}

/// Rooms the hub cannot vouch for (legacy relay, not a Space channel, or not linked yet) are
/// read on the room cadence; rooms it does vouch for are still read every 30 minutes.
fn uncovered_rooms(team: &Arc<Team>, bindings: &[Value]) {
    let engine = team.sync_engine();
    let now = Instant::now();
    let due: Vec<(Value, Option<(i64, i64)>)> = {
        let inner = engine.lock();
        let activity = inner.effective_activity(now);
        let every = room_every(activity, inner.hot(now));
        bindings
            .iter()
            .filter(|link| {
                let key = binding_key(link);
                let seen = inner.bindings.get(&key);
                if seen.is_some_and(|s| s.retry_at.is_some_and(|t| t > now)) {
                    return false;
                }
                let last = seen.and_then(|s| s.last);
                let covered = inner.mode == Mode::Changes
                    && inner.rooms.contains_key(link["hostTask"].as_str().unwrap_or_default());
                let period = if covered { SAFETY_EVERY } else { every };
                last.is_none_or(|t| now.duration_since(t) >= period)
            })
            .map(|link| {
                let target = (inner.mode == Mode::Changes)
                    .then(|| inner.rooms.get(link["hostTask"].as_str().unwrap_or_default()).copied())
                    .flatten();
                (link.clone(), target)
            })
            .collect()
    };
    for (link, target) in due {
        sync_binding(team, link, target);
    }
}

/// Reads one room for one binding on its own thread (several pages when more are waiting),
/// unless that binding is already being read. Returns whether a read started.
fn sync_binding(team: &Arc<Team>, link: Value, target: Option<(i64, i64)>) -> bool {
    let key = binding_key(&link);
    let engine = team.sync_engine();
    {
        let mut inner = engine.lock();
        if !inner.running.insert(key.clone()) {
            return false;
        }
        inner.bindings.entry(key.clone()).or_default().last = Some(Instant::now());
    }
    let team = team.clone();
    std::thread::spawn(move || {
        let engine = team.sync_engine();
        let mut link = link;
        let mut result = Ok(());
        for _ in 0..PAGE_BURST {
            engine.lock().count("room");
            match team.sync_page(&link) {
                Ok(page) => {
                    if !page["more"].as_bool().unwrap_or(false) {
                        break;
                    }
                    // Next page from the cursor the import just stored.
                    let fresh = team
                        .store()
                        .team("team-bindings", &json!({}))
                        .ok()
                        .and_then(|rows| {
                            rows.as_array()?
                                .iter()
                                .find(|r| binding_key(r) == key)
                                .cloned()
                        });
                    match fresh {
                        Some(next) => link = next,
                        None => break,
                    }
                }
                Err(error) => {
                    result = Err(error);
                    break;
                }
            }
        }
        // The room page sets remote agents from the room's own (possibly old) presence; the
        // hub's view is fresher.
        let cached: Vec<Value> = engine
            .lock()
            .spaces
            .values()
            .filter_map(|s| s.devices.clone())
            .collect();
        for devices in cached {
            let _ = team.store().apply_remote_presence(&devices);
        }
        let mut inner = engine.lock();
        inner.running.remove(&key);
        let seen = inner.bindings.entry(key.clone()).or_default();
        seen.last = Some(Instant::now());
        match result {
            Ok(()) => {
                seen.failures = 0;
                seen.retry_at = None;
                if target.is_some() {
                    seen.synced = target;
                }
            }
            Err(error) => {
                seen.failures = seen.failures.saturating_add(1);
                let backoff = 5u64.saturating_mul(1 << seen.failures.min(6)).min(300);
                seen.retry_at = Some(Instant::now() + Duration::from_secs(backoff));
                // Waiting posts go out again once the back-off is over.
                seen.outbox.clear();
                drop(inner);
                // Keep the failure attached to the local membership across reconnects.
                let _ = team.store().team(
                    "team-error",
                    &json!({"taskId": key.0, "sessionId": key.1, "error": error}),
                );
            }
        }
    });
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cadence_slows_down_when_hidden_and_speeds_up_when_active_or_hot() {
        assert_eq!(changes_every(Activity::Active, false), Duration::from_secs(5));
        assert_eq!(changes_every(Activity::Visible, false), Duration::from_secs(15));
        assert_eq!(changes_every(Activity::Hidden, false), Duration::from_secs(55));
        assert_eq!(changes_every(Activity::Hidden, true), Duration::from_secs(5));
        assert_eq!(room_every(Activity::Hidden, false), Duration::from_secs(30));
        // Requests a day for an idle (hidden) device: one sync call per tick.
        let per_day = 86_400 / changes_every(Activity::Hidden, false).as_secs();
        assert!(per_day <= 2_000, "{per_day}");
    }

    #[test]
    fn jitter_stays_inside_the_presence_windows() {
        for s in 0..1000u64 {
            let hidden = jitter(changes_every(Activity::Hidden, false), s);
            assert!(hidden >= Duration::from_millis(49_500) && hidden <= Duration::from_millis(57_750), "{hidden:?}");
            // The hub keeps a device online 90 s; the room keeps a member online 45 s.
            assert!(hidden < Duration::from_secs(90));
            assert!(jitter(room_every(Activity::Hidden, false), s) < Duration::from_secs(45));
        }
    }

    #[test]
    fn activity_reports_expire_and_waking_up_kicks_a_read() {
        let engine = Engine::default();
        let state = engine.state();
        assert_eq!(state["activity"], "visible");
        assert_eq!(state["mode"], "unknown");
        engine.set_activity(&json!({"state": "hidden"}));
        assert_eq!(engine.state()["everyMs"], 30_000);
        assert!(!engine.lock().kick);
        engine.set_activity(&json!({"state": "active", "watch": ["a", "a", "", "b"]}));
        assert!(engine.lock().kick, "coming back reads the relay at once");
        assert_eq!(engine.lock().watch, vec!["a".to_owned(), "b".to_owned()]);
        assert_eq!(engine.state()["activity"], "active");
        engine.lock().activity_at = Instant::now() - ACTIVE_FOR - Duration::from_secs(1);
        assert_eq!(engine.state()["activity"], "visible", "an old active report counts as visible");
        engine.lock().mode = Mode::Changes;
        assert_eq!(engine.state()["everyMs"], 15_000);
        engine.lock().hot_until = Some(Instant::now() + HOT_FOR);
        assert_eq!(engine.state()["everyMs"], 5_000);
        engine.lock().kick = false;
        engine.relay_changed();
        assert_eq!(engine.state()["mode"], "unknown", "a new relay is probed again");
        assert!(engine.lock().kick && engine.lock().probed_at.is_none());
    }
}
