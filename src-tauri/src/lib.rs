mod controller;
mod native_console;
mod space_members;
mod spaces;
mod team;
pub mod paths;
pub mod runtime;
pub mod store;
mod terminal;
mod voice;

use controller::Controller;
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::sync::Arc;
use tauri::{Emitter, Manager};

struct Desktop {
    team: Arc<team::Team>,
    core: Arc<Controller>,
    _owner_lock: File,
}

#[tauri::command]
async fn dispatch(
    state: tauri::State<'_, Desktop>,
    op: String,
    payload: Value,
) -> Result<Value, String> {
    if matches!(
        op.as_str(),
        "desktop.teamInvite"
            | "desktop.teamJoin"
            | "desktop.teamJoinCode"
            | "desktop.teamRelayConfig"
            | "desktop.teamRelayInvite"
    ) {
        let team = state.team.clone();
        return tauri::async_runtime::spawn_blocking(move || match op.as_str() {
            "desktop.teamInvite" => team.invite(&payload),
            "desktop.teamJoin" => team.join(&payload),
            "desktop.teamJoinCode" => team.join_code(&payload),
            "desktop.teamRelayConfig" => team.relay_config(&payload),
            "desktop.teamRelayInvite" => team.relay_invite(&payload),
            _ => unreachable!(),
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    if op.starts_with("desktop.space") {
        let team = state.team.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            spaces::dispatch_space(&team, &op, &payload)
        })
        .await
        .map_err(|e| e.to_string())?;
    }
    if op == "task.participate" && payload["joined"] == false {
        if let (Some(task_id), Some(session_id)) = (
            payload["taskId"].as_str().map(str::to_owned),
            payload["sessionId"].as_str().map(str::to_owned),
        ) {
            let team = state.team.clone();
            tauri::async_runtime::spawn_blocking(move || {
                team.relay_revoke_if_hosted(&task_id, &session_id)
            })
            .await
            .map_err(|e| e.to_string())??;
        }
    }
    if op == "desktop.voiceTyping" {
        // Only the foreground native Century window can request this fixed OS shortcut.
        voice::start()?;
        return Ok(Value::Bool(true));
    }
    let core = state.core.clone();
    tauri::async_runtime::spawn_blocking(move || core.dispatch(&op, payload))
        .await
        .map_err(|e| format!("The desktop request stopped: {e}"))?
}

pub fn run() {
    let app = tauri::Builder::default()
        .setup(|app| {
            let db = paths::database_path().map_err(std::io::Error::other)?;
            let dir = db
                .parent()
                .ok_or_else(|| std::io::Error::other("Invalid board database path."))?;
            fs::create_dir_all(dir)?;
            let lock = OpenOptions::new()
                .create(true)
                .truncate(false)
                .read(true)
                .write(true)
                .open(db.with_extension("desktop.lock"))?;
            lock.try_lock().map_err(|_| {
                std::io::Error::other("A Century window already has this board open.")
            })?;
            let store = store::Store::open(&db).map_err(std::io::Error::other)?;
            store
                .apply("startup.reconcile", serde_json::json!({}))
                .map_err(std::io::Error::other)?;
            let handle = app.handle().clone();
            let changed = Arc::new(move || {
                let _ = handle.emit("century-changed", ());
            });
            app.manage(Desktop {
                team: team::Team::start(store.clone(), db.clone()),
                core: Arc::new(Controller::new(store, db, changed).map_err(std::io::Error::other)?),
                _owner_lock: lock,
            });
            let win_cfg = app
                .config()
                .app
                .windows
                .first()
                .cloned()
                .ok_or_else(|| std::io::Error::other("Missing main window configuration."))?;
            let builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &win_cfg)?;
            #[cfg(target_os = "macos")]
            let builder = builder
                .decorations(true)
                .title_bar_style(tauri::TitleBarStyle::Overlay)
                .hidden_title(true)
                // R1 shell: centre the 12 px lights in the 38 px title bar (circle at x 13, y 13).
                // tao keeps the button's 16 px frame, so the circle centre is y + 2 = 19.
                .traffic_light_position(tauri::LogicalPosition::new(12.0, 17.0));
            let _ = builder.build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![dispatch])
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(desktop) = handle.try_state::<Desktop>() {
                    desktop.team.stop();
                    desktop.core.shutdown();
                }
            }
        }),
        Err(error) => {
            eprintln!("Century startup failed: {error}");
            let _ = rfd::MessageDialog::new()
                .set_title("Century")
                .set_description(error.to_string())
                .show();
        }
    }
}
