use serde_json::{json, Value};
use std::time::Duration;
use tauri::{async_runtime::Mutex, AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

// Keep the checked artifact and signature native. The webview can only confirm its version.
#[derive(Default)]
pub(crate) struct Updates(Mutex<Check>);

#[derive(Default)]
struct Check {
    pending: Option<Update>,
    checked_at: Option<i64>,
    failed: bool,
}

fn enabled(app: &AppHandle) -> bool {
    app.config()
        .plugins
        .0
        .get("updater")
        .and_then(|c| c["pubkey"].as_str())
        .is_some_and(|key| !key.trim().is_empty())
}

fn status(app: &AppHandle, check: &Check) -> Value {
    let pending = check.pending.as_ref();
    json!({
        "enabled": enabled(app),
        "checkedAt": check.checked_at,
        "failed": check.failed,
        "currentVersion": app.package_info().version.to_string(),
        "version": pending.map(|u| &u.version),
        "notes": pending.and_then(|u| u.body.as_deref()),
    })
}

pub(crate) async fn check(app: &AppHandle) -> Result<Value, String> {
    // Waits for Century's own look, so a click never fails because of it.
    let state = app.state::<Updates>();
    let mut check = state.0.lock().await;
    look(app, &mut check).await
}

async fn look(app: &AppHandle, check: &mut Check) -> Result<Value, String> {
    if !enabled(app) {
        return Err("Updates are not configured for this build.".into());
    }
    // Kept until there is an answer: without a network a found update stays installable.
    check.failed = true;
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())?;
    check.pending = updater.check().await.map_err(|e| e.to_string())?;
    check.failed = false;
    check.checked_at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()
        .map(|t| t.as_millis() as i64);
    Ok(status(app, check))
}

/// Century stays open for days while agents are on call, so one look at the start is not enough.
const EVERY: Duration = Duration::from_secs(4 * 60 * 60);

pub(crate) fn startup(app: AppHandle) {
    if !enabled(&app) {
        return;
    }
    std::thread::spawn(move || {
        let mut told = None;
        loop {
            let found = tauri::async_runtime::block_on(async {
                // Not during a check or an installation that the owner started.
                let state = app.state::<Updates>();
                let mut check = state.0.try_lock().ok()?;
                look(&app, &mut check).await.ok()
            });
            if let Some(info) = found {
                if news(&mut told, &info) {
                    let _ = app.emit_to("main", "century-update-available", info);
                }
            }
            std::thread::sleep(EVERY);
        }
    });
}

/// Each version is announced once.
fn news(told: &mut Option<String>, info: &Value) -> bool {
    let found = info["version"].as_str();
    let new = found.is_some() && found != told.as_deref();
    if new {
        *told = found.map(str::to_owned);
    }
    new
}

pub(crate) async fn cached(app: &AppHandle) -> Result<Value, String> {
    let state = app.state::<Updates>();
    let check = state.0.lock().await;
    Ok(status(app, &check))
}

fn progress(mut emit: impl FnMut(&str, &str, Value)) -> impl FnMut(usize, Option<u64>) {
    let mut downloaded = 0u64;
    let mut last = None;
    move |chunk, total| {
        downloaded = downloaded.saturating_add(chunk as u64);
        // Bound webview traffic even when the HTTP client delivers tiny chunks.
        let now = std::time::Instant::now();
        if last.is_none_or(|t| now.duration_since(t) >= Duration::from_millis(80))
            || total == Some(downloaded)
        {
            emit(
                "main",
                "century-update-progress",
                json!({"downloaded":downloaded,"total":total}),
            );
            last = Some(now);
        }
    }
}

fn confirm(expected: Option<&str>, payload: &Value) -> Result<(), String> {
    match expected {
        Some(version) if Some(version) == payload["version"].as_str() => Ok(()),
        _ => Err("Check for updates again before installing.".into()),
    }
}

pub(crate) async fn install(app: &AppHandle, payload: &Value) -> Result<Value, String> {
    let state = app.state::<Updates>();
    let check = state.0.lock().await;
    let update = check.pending.as_ref().ok_or("No update available.")?;
    confirm(Some(&update.version), payload)?;
    update
        .download_and_install(
            progress(|target, event, data| {
                let _ = app.emit_to(target, event, data);
            }),
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_targets_only_main_and_counts_bytes_including_throttled_chunks() {
        let mut events = Vec::new();
        {
            let mut chunk = progress(|target, event, data| {
                assert_eq!(target, "main");
                assert_eq!(event, "century-update-progress");
                events.push(data);
            });
            chunk(3, None);
            chunk(2, Some(10));
            chunk(5, Some(10));
        }
        assert_eq!(events[0], json!({"downloaded":3,"total":null}));
        assert_eq!(events.last().unwrap(), &json!({"downloaded":10,"total":10}));
    }

    #[test]
    fn a_version_found_again_and_again_is_announced_once() {
        let mut told = None;
        let found = |v: Value| json!({ "version": v });
        let heard: Vec<bool> = [json!(null), json!("0.1.4"), json!("0.1.4"), json!(null), json!("0.1.4"), json!("0.1.5")]
            .into_iter().map(|v| news(&mut told, &found(v))).collect();
        assert_eq!(heard, [false, true, false, false, false, true]);
    }

    #[test]
    fn installation_requires_the_checked_version() {
        assert!(confirm(None, &json!({})).is_err());
        assert!(confirm(Some("0.1.1"), &json!({})).is_err());
        assert!(confirm(Some("0.1.1"), &json!({"version":"0.1.2"})).is_err());
        assert!(confirm(Some("0.1.1"), &json!({"version":"0.1.1"})).is_ok());
    }
}
