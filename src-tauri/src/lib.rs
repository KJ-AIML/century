mod controller;
mod native_console;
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
    if matches!(op.as_str(),"desktop.teamInvite" | "desktop.teamJoin") {
        let team = state.team.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            if op == "desktop.teamInvite" { team.invite(&payload) } else { team.join(&payload) }
        }).await.map_err(|e|e.to_string())?;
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
                .traffic_light_position(tauri::LogicalPosition::new(16.0, 22.0));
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
