//! Native notifications and the dock / taskbar badge (W2 notifications).
//!
//! The UI decides *what* deserves a notification (ui/notify.js: Needs you items, @mentions of
//! you, cards or issues assigned to you, sync conflicts, finished agent turns). This module
//! validates each request, applies a last-line rate limit, remembers where a click should go,
//! and talks to the OS through Tauri's official notification plugin:
//!
//! - `desktop.notify {kind,title,body,target?,sound?}` shows one notification. A click on it
//!   focuses the main window and emits `century-notification-open` with `target`.
//! - `desktop.badge {count}` sets the macOS dock badge, or a dot overlay on the Windows taskbar
//!   button (Windows has no numeric badge API for unpackaged apps).
//!
//! The windowless E2E host records both instead (`desktop.notifyLog` returns what was recorded),
//! so the real-use harness can assert that a mention produced a notification event.
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

pub const KINDS: &[&str] = &["needs", "mention", "assigned", "conflict", "turn", "test"];
const TITLE_MAX: usize = 120;
const BODY_MAX: usize = 400;
const TARGET_MAX: usize = 2048;
/// At most this many notifications per rolling minute reach the OS; the UI already coalesces
/// bursts, this only guards against a runaway caller.
const BURST: usize = 8;
const WINDOW_MS: u64 = 60_000;
const LOG_MAX: usize = 50;
const TARGETS_MAX: usize = 200;
pub const BADGE_MAX: i64 = 9999;

/// One validated notification request.
#[derive(Debug, Clone, PartialEq)]
pub struct Note {
    pub kind: String,
    pub title: String,
    pub body: String,
    pub target: Value,
    pub sound: bool,
}

/// Plain text for the OS: control characters removed, the title on one line, both bounded.
fn clean(text: &str, max: usize, one_line: bool) -> String {
    let mut out = String::with_capacity(text.len().min(max * 4));
    for ch in text.chars() {
        if ch == '\n' && !one_line {
            out.push('\n');
        } else if ch.is_control() || ch.is_whitespace() {
            if !out.ends_with(' ') && !out.ends_with('\n') && !out.is_empty() {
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

pub fn parse(p: &Value) -> Result<Note, String> {
    if !p.is_object() {
        return Err("Invalid notification request.".into());
    }
    let kind = p["kind"].as_str().unwrap_or("");
    if !KINDS.contains(&kind) {
        return Err("Unknown notification kind.".into());
    }
    let title = clean(p["title"].as_str().unwrap_or(""), TITLE_MAX, true);
    if title.is_empty() {
        return Err("A notification needs a title.".into());
    }
    let body = clean(p["body"].as_str().unwrap_or(""), BODY_MAX, false);
    let target = match &p["target"] {
        Value::Null => json!({}),
        Value::Object(_) => p["target"].clone(),
        _ => return Err("A notification target must be an object.".into()),
    };
    if target.to_string().len() > TARGET_MAX {
        return Err("The notification target is too large.".into());
    }
    let sound = match &p["sound"] {
        Value::Null => true,
        Value::Bool(on) => *on,
        _ => return Err("sound must be true or false.".into()),
    };
    Ok(Note { kind: kind.into(), title, body, target, sound })
}

/// The badge count from `{count}`: a whole number, clamped to 0..=9999.
pub fn badge_count(p: &Value) -> Result<i64, String> {
    let count = p["count"]
        .as_i64()
        .or_else(|| p["count"].as_u64().map(|_| BADGE_MAX))
        .ok_or("The badge count must be a whole number.")?;
    Ok(count.clamp(0, BADGE_MAX))
}

/// What the dock shows: nothing at zero, "99+" past 99.
pub fn badge_label(count: i64) -> Option<String> {
    match count {
        i64::MIN..=0 => None,
        1..=99 => Some(count.to_string()),
        _ => Some("99+".into()),
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Default)]
struct Inner {
    next_id: i32,
    sent: VecDeque<u64>,
    targets: VecDeque<(i32, Value)>,
    log: VecDeque<Value>,
    badge: i64,
}

/// Rate limit, click targets and a short log of what was sent, shared by the window and the
/// headless host.
#[derive(Default)]
pub struct Outbox {
    inner: Mutex<Inner>,
}

impl Outbox {
    /// Admits `note` at `now` unless the rolling minute is full. Returns the notification id a
    /// click reports back, or `None` when the note was dropped by the rate limit.
    pub fn admit(&self, note: &Note, now: u64) -> Option<i32> {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        while inner.sent.front().is_some_and(|at| now.saturating_sub(*at) >= WINDOW_MS) {
            inner.sent.pop_front();
        }
        if inner.sent.len() >= BURST {
            return None;
        }
        inner.sent.push_back(now);
        inner.next_id = inner.next_id.wrapping_add(1).max(1);
        let id = inner.next_id;
        inner.targets.push_back((id, note.target.clone()));
        if inner.targets.len() > TARGETS_MAX {
            inner.targets.pop_front();
        }
        inner.log.push_back(json!({
            "id": id, "kind": note.kind, "title": note.title, "body": note.body,
            "target": note.target, "sound": note.sound, "at": now,
        }));
        if inner.log.len() > LOG_MAX {
            inner.log.pop_front();
        }
        Some(id)
    }

    /// Where a click on notification `id` should go.
    pub fn target(&self, id: i32) -> Option<Value> {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.targets.iter().rev().find(|(n, _)| *n == id).map(|(_, t)| t.clone())
    }

    pub fn set_badge(&self, count: i64) {
        self.inner.lock().unwrap_or_else(|e| e.into_inner()).badge = count;
    }

    pub fn log(&self) -> Value {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        json!({"notes": inner.log.iter().cloned().collect::<Vec<_>>(), "badge": inner.badge})
    }
}

/// The windowless host: record instead of showing. `None` for every other op.
pub fn headless(outbox: &Outbox, op: &str, p: &Value) -> Option<Result<Value, String>> {
    Some(match op {
        "desktop.notify" => parse(p).map(|note| match outbox.admit(&note, now_ms()) {
            Some(id) => json!({"id": id, "shown": false, "recorded": true}),
            None => json!({"shown": false, "limited": true}),
        }),
        "desktop.badge" => badge_count(p).map(|count| {
            outbox.set_badge(count);
            json!({"count": count, "label": badge_label(count)})
        }),
        "desktop.notifyLog" => Ok(outbox.log()),
        _ => return None,
    })
}

/// A filled circle in RGBA for the Windows taskbar overlay. Colour: the brand coral
/// (`--brand-coral`, #f86a4b), the same as the accent default.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn dot_icon(size: u32) -> Vec<u8> {
    let mut rgba = vec![0u8; (size * size * 4) as usize];
    let c = (size as f32 - 1.0) / 2.0;
    let r = size as f32 / 2.0 - 0.5;
    for y in 0..size {
        for x in 0..size {
            let d = ((x as f32 - c).powi(2) + (y as f32 - c).powi(2)).sqrt();
            let alpha = (r - d + 0.5).clamp(0.0, 1.0);
            let i = ((y * size + x) * 4) as usize;
            rgba[i..i + 4].copy_from_slice(&[0xf8, 0x6a, 0x4b, (alpha * 255.0) as u8]);
        }
    }
    rgba
}

/// The bundle identifier (`tauri.conf.json` → `identifier`). On Windows it is also the
/// AppUserModelID: the NSIS and MSI installers stamp it on the Start-menu shortcut, and the
/// notification plugin sends toasts under it outside `target\{debug,release}`.
pub const APP_ID: &str = "dev.century.desktop";

/// The AppUserModelID this process should claim, from the folder holding the executable.
/// A cargo build (`…/target/debug` or `…/target/release`) claims none, the same rule the
/// notification plugin uses, so dev runs keep the shell's default identity and toasts.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn process_app_id(exe_dir: &std::path::Path) -> Option<&'static str> {
    let mut parts = exe_dir.components().rev().map(|c| c.as_os_str().to_string_lossy().to_ascii_lowercase());
    let leaf = parts.next().unwrap_or_default();
    let parent = parts.next().unwrap_or_default();
    let dev_build = parent == "target" && (leaf == "debug" || leaf == "release");
    (!dev_build).then_some(APP_ID)
}

/// Windows: claim the installed AppUserModelID before any window exists, so the taskbar
/// button (and its overlay badge) groups with the installer's Start-menu shortcut and the
/// toasts the plugin sends under the same id. Must run first thing in `run()`.
#[cfg(windows)]
pub fn claim_process_app_id() {
    use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
    let Some(dir) = std::env::current_exe().ok().and_then(|exe| exe.parent().map(|d| d.to_owned())) else {
        return;
    };
    if let Some(id) = process_app_id(&dir) {
        let wide: Vec<u16> = id.encode_utf16().chain(std::iter::once(0)).collect();
        // SAFETY: `wide` is a NUL-terminated UTF-16 string that outlives the call.
        unsafe { SetCurrentProcessExplicitAppUserModelID(wide.as_ptr()) };
    }
}

/// The real window: notification plugin, dock badge and taskbar overlay.
pub mod desktop {
    use super::*;
    use tauri::{AppHandle, Emitter, Manager, Wry};
    use tauri_plugin_notification::NotificationExt;

    pub const OPEN_EVENT: &str = "century-notification-open";

    pub fn show(app: &AppHandle<Wry>, outbox: &Outbox, p: &Value) -> Result<Value, String> {
        let note = parse(p)?;
        let Some(id) = outbox.admit(&note, now_ms()) else {
            return Ok(json!({"shown": false, "limited": true}));
        };
        let mut builder = app.notification().builder().id(id).title(&note.title);
        if !note.body.is_empty() {
            builder = builder.body(&note.body);
        }
        if note.sound {
            // No sound name means a silent notification on both platforms.
            #[cfg(target_os = "macos")]
            {
                builder = builder.sound("NSUserNotificationDefaultSoundName");
            }
            #[cfg(windows)]
            {
                builder = builder.sound("Default");
            }
        }
        builder.show().map_err(|e| format!("The notification could not be shown: {e}"))?;
        Ok(json!({"id": id, "shown": true}))
    }

    pub fn badge(app: &AppHandle<Wry>, outbox: &Outbox, p: &Value) -> Result<Value, String> {
        let count = badge_count(p)?;
        outbox.set_badge(count);
        let window = app.get_webview_window("main").ok_or("The Century window is not open.")?;
        #[cfg(target_os = "macos")]
        window.set_badge_label(badge_label(count)).map_err(|e| e.to_string())?;
        #[cfg(windows)]
        {
            let icon = (count > 0).then(|| tauri::image::Image::new_owned(dot_icon(16), 16, 16));
            window.set_overlay_icon(icon).map_err(|e| e.to_string())?;
        }
        #[cfg(not(any(target_os = "macos", windows)))]
        let _ = window.set_badge_count((count > 0).then_some(count));
        Ok(json!({"count": count, "label": badge_label(count)}))
    }

    /// A click on a notification: bring the window forward and tell the UI what to open.
    pub fn listen(app: &AppHandle<Wry>) -> Result<(), String> {
        let handle = app.clone();
        app.notification()
            .on_action(move |performed| {
                if performed.action_id() != "tap" {
                    return;
                }
                let target = performed
                    .notification()
                    .map(|n| n.id())
                    .and_then(|id| handle.try_state::<crate::Desktop>().and_then(|d| d.outbox.target(id)))
                    .unwrap_or_else(|| json!({}));
                if let Some(window) = handle.get_webview_window("main") {
                    let _ = window.unminimize();
                    let _ = window.show();
                    let _ = window.set_focus();
                }
                let _ = handle.emit(OPEN_EVENT, target);
            })
            .map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_request_is_validated_and_cleaned() {
        let note = parse(&json!({"kind":"mention","title":"  #general\n· Claude-B \u{7}","body":"line one\nline\ttwo","target":{"taskId":"t1"}})).unwrap();
        assert_eq!(note.title, "#general · Claude-B");
        assert_eq!(note.body, "line one\nline two");
        assert_eq!(note.target, json!({"taskId":"t1"}));
        assert!(note.sound, "sound defaults to on");
        assert_eq!(parse(&json!({"kind":"test","title":"x","sound":false})).unwrap().target, json!({}));
        assert!(!parse(&json!({"kind":"test","title":"x","sound":false})).unwrap().sound);
        assert_eq!(parse(&json!({"kind":"spam","title":"x"})).unwrap_err(), "Unknown notification kind.");
        assert_eq!(parse(&json!({"kind":"needs","title":"  "})).unwrap_err(), "A notification needs a title.");
        assert!(parse(&json!({"kind":"needs","title":"x","target":"t"})).is_err());
        assert!(parse(&json!({"kind":"needs","title":"x","sound":"yes"})).is_err());
        assert!(parse(&json!({"kind":"needs","title":"x","target":{"big":"y".repeat(3000)}})).is_err());
        assert!(parse(&json!([])).is_err());
        let long = parse(&json!({"kind":"needs","title":"a".repeat(500),"body":"b".repeat(900)})).unwrap();
        assert_eq!(long.title.chars().count(), TITLE_MAX + 1);
        assert!(long.title.ends_with('…') && long.body.ends_with('…'));
        assert_eq!(long.body.chars().count(), BODY_MAX + 1);
    }

    #[test]
    fn the_app_id_matches_the_bundle_and_skips_cargo_builds() {
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], APP_ID, "the AUMID is the bundle identifier");
        let p = std::path::Path::new;
        assert_eq!(process_app_id(p("/repo/src-tauri/target/release")), None);
        assert_eq!(process_app_id(p("/repo/src-tauri/target/debug")), None);
        assert_eq!(process_app_id(p("/Users/me/AppData/Local/Century")), Some(APP_ID));
        assert_eq!(process_app_id(p("/Applications/Century.app/Contents/MacOS")), Some(APP_ID));
        assert_eq!(process_app_id(p("/tmp/ct/release")), Some(APP_ID), "only target/release counts");
        #[cfg(windows)]
        assert_eq!(process_app_id(p(r"C:\src\century\src-tauri\Target\Release")), None);
    }

    #[test]
    fn the_badge_count_is_bounded_and_labelled() {
        assert_eq!(badge_count(&json!({"count":3})), Ok(3));
        assert_eq!(badge_count(&json!({"count":-4})), Ok(0));
        assert_eq!(badge_count(&json!({"count":123456})), Ok(BADGE_MAX));
        assert_eq!(badge_count(&json!({"count":u64::MAX})), Ok(BADGE_MAX));
        assert!(badge_count(&json!({"count":"3"})).is_err());
        assert!(badge_count(&json!({"count":1.5})).is_err());
        assert_eq!(badge_label(0), None);
        assert_eq!(badge_label(7).as_deref(), Some("7"));
        assert_eq!(badge_label(99).as_deref(), Some("99"));
        assert_eq!(badge_label(100).as_deref(), Some("99+"));
    }

    #[test]
    fn a_burst_is_rate_limited_per_rolling_minute() {
        let outbox = Outbox::default();
        let note = parse(&json!({"kind":"mention","title":"Hi","target":{"taskId":"t"}})).unwrap();
        let ids: Vec<_> = (0..BURST as u64).map(|i| outbox.admit(&note, 1_000 + i).unwrap()).collect();
        assert_eq!(ids, (1..=BURST as i32).collect::<Vec<_>>());
        assert_eq!(outbox.admit(&note, 2_000), None, "the minute is full");
        assert_eq!(outbox.admit(&note, 1_000 + WINDOW_MS - 1), None);
        assert!(outbox.admit(&note, 1_000 + WINDOW_MS).is_some(), "the oldest left the window");
        assert_eq!(outbox.target(1), Some(json!({"taskId":"t"})));
        assert_eq!(outbox.target(999), None);
        let log = outbox.log();
        assert_eq!(log["notes"].as_array().unwrap().len(), BURST + 1);
        assert_eq!(log["notes"][0]["kind"], "mention");
    }

    #[test]
    fn the_headless_host_records_notifications_and_the_badge() {
        let outbox = Outbox::default();
        let shown = headless(&outbox, "desktop.notify", &json!({"kind":"mention","title":"@You in #general","body":"B: hi","target":{"taskId":"t"}})).unwrap().unwrap();
        assert_eq!(shown["recorded"], true);
        assert_eq!(headless(&outbox, "desktop.badge", &json!({"count":4})).unwrap().unwrap()["label"], "4");
        assert!(headless(&outbox, "desktop.notify", &json!({"kind":"nope","title":"x"})).unwrap().is_err());
        let log = headless(&outbox, "desktop.notifyLog", &json!({})).unwrap().unwrap();
        assert_eq!(log["badge"], 4);
        assert_eq!(log["notes"][0]["title"], "@You in #general");
        assert_eq!(log["notes"][0]["target"]["taskId"], "t");
        assert!(headless(&outbox, "snapshot", &json!({})).is_none());
    }

    #[test]
    fn the_overlay_dot_is_a_round_coral_mark() {
        let px = dot_icon(16);
        assert_eq!(px.len(), 16 * 16 * 4);
        let at = |x: usize, y: usize| &px[(y * 16 + x) * 4..(y * 16 + x) * 4 + 4];
        assert_eq!(at(0, 0)[3], 0, "corners stay transparent");
        assert_eq!(at(8, 8), &[0xf8, 0x6a, 0x4b, 255]);
        assert_eq!(at(0, 8)[3] > 0, at(15, 8)[3] > 0, "symmetric edges");
    }
}
