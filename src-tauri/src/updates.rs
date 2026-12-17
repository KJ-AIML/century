use serde_json::{json, Value};
use std::time::Duration;
use tauri::{async_runtime::Mutex, AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

// Keep the checked artifact and signature native. The webview can only confirm its version.
#[derive(Default)]
pub(crate) struct Updates(Mutex<Option<Update>>);

fn status(app: &AppHandle, pending: Option<&Update>) -> Value {
    json!({
        "currentVersion": app.package_info().version.to_string(),
        "version": pending.map(|u| &u.version),
        "notes": pending.and_then(|u| u.body.as_deref()),
    })
}

pub(crate) async fn check(app: &AppHandle) -> Result<Value, String> {
    let state = app.state::<Updates>();
    let mut pending = state
        .0
        .try_lock()
        .map_err(|_| "Update already in progress.")?;
    if app.config().plugins.0["updater"]["pubkey"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .is_empty()
    {
        return Err("Updates are not configured for this build.".into());
    }
    let updater = app
        .updater_builder()
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| e.to_string())?;
    *pending = updater.check().await.map_err(|e| e.to_string())?;
    Ok(status(app, pending.as_ref()))
}

pub(crate) fn startup(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        if let Ok(info) = check(&app).await {
            if info["version"].is_string() {
                let _ = app.emit_to("main", "century-update-available", info);
            }
        }
    });
}

pub(crate) async fn cached(app: &AppHandle) -> Result<Value, String> {
    let state = app.state::<Updates>();
    let pending = state.0.lock().await;
    Ok(status(app, pending.as_ref()))
}

fn confirm(expected: Option<&str>, payload: &Value) -> Result<(), String> {
    match expected {
        Some(version) if Some(version) == payload["version"].as_str() => Ok(()),
        _ => Err("Check for updates again before installing.".into()),
    }
}

pub(crate) async fn install(app: &AppHandle, payload: &Value) -> Result<Value, String> {
    let state = app.state::<Updates>();
    let pending = state
        .0
        .try_lock()
        .map_err(|_| "Update already in progress.")?;
    let update = pending.as_ref().ok_or("No update available.")?;
    confirm(Some(&update.version), payload)?;
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    app.restart()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installation_requires_the_checked_version() {
        assert!(confirm(None, &json!({})).is_err());
        assert!(confirm(Some("0.1.1"), &json!({})).is_err());
        assert!(confirm(Some("0.1.1"), &json!({"version":"0.1.2"})).is_err());
        assert!(confirm(Some("0.1.1"), &json!({"version":"0.1.1"})).is_ok());
    }
}
