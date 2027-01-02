mod agent_env;
mod agent_launch;
mod agy_accounts;
mod custom_api;
#[cfg_attr(windows, allow(dead_code))]
mod colab;
pub mod attachments;
pub mod checkpoint;
pub mod context_care;
mod controller;
pub use colab::computer::agent_command as computer_command;
mod local_page;
mod media;
mod native_console;
mod notify;
pub(crate) mod phone_notify;
mod relay_route;
mod remote;
pub mod space_channels;
mod space_admin;
mod space_channel_admin;
mod space_members;
pub mod card_proposals;
pub mod memory;
pub mod setup_propose;
mod space_repos;
mod space_scan;
mod space_setup;
mod spaces;
mod space_sync;
pub mod card_notes;
mod card_pictures;
pub mod space_work;
mod swap;
mod team;
pub mod paths;
pub mod prompts;
pub mod run_request;
pub mod runtime;
pub mod store;
mod terminal;
mod turn_router;
mod updates;
mod voice;

use controller::Controller;
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::sync::Arc;
use tauri::{Emitter, Manager};

struct Desktop {
    team: Arc<team::Team>,
    core: Arc<Controller>,
    outbox: notify::Outbox,
    _owner_lock: File,
}

#[tauri::command]
async fn dispatch(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    state: tauri::State<'_, Desktop>,
    op: String,
    payload: Value,
) -> Result<Value, String> {
    if op.starts_with("desktop.cardTransfer.") {
        let url = webview.url().map_err(|_| "Untrusted window.")?;
        if !local_page::trusted(webview.label(), &url) {
            return Err("Only the main window can transfer cards.".into());
        }
        let team = state.team.clone();
        let core = state.core.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            let result = store::card_transfer::command(team.store(), &op, &payload)
                .map_err(|err| err.to_string())?;
            if result.get("removed").is_some() || result.get("batch").is_some() {
                core.board_changed();
            }
            Ok(result)
        }).await.map_err(|e| e.to_string())?;
    }
    // Native desktop only: neither the relay nor the headless host can write panel files.
    if op == "file.save" || op == "file.saveCopy" {
        let url = webview.url().map_err(|_| "Untrusted editor window.")?;
        if !local_page::trusted(webview.label(), &url) {
            return Err("Only the main Century window can save project files.".into());
        }
        let team = state.team.clone();
        return tauri::async_runtime::spawn_blocking(move || {
            store::card_tools::edit::command(&team, &op, &payload).map_err(|e| e.to_string())
        }).await.map_err(|e| e.to_string())?;
    }
    if op == "file.mediaUrl" || op == "file.releaseMedia" {
        let team = state.team.clone();
        let label = webview.label().to_owned();
        return tauri::async_runtime::spawn_blocking(move || media::command(&team, &label, &op, &payload))
            .await.map_err(|e| e.to_string())?;
    }
    if matches!(op.as_str(), "desktop.checkForUpdate" | "desktop.updateStatus" | "desktop.installUpdate") {
        let url = webview.url().map_err(|_| "Untrusted updater window.")?;
        if !local_page::trusted(webview.label(), &url) {
            return Err("Only the main Century window can manage updates.".into());
        }
        return match op.as_str() {
            "desktop.checkForUpdate" => updates::check(&app).await,
            "desktop.installUpdate" => updates::install(&app, &payload).await,
            _ => updates::cached(&app).await,
        };
    }
    if op == "desktop.openLocalPage" {
        return tauri::async_runtime::spawn_blocking(move || local_page::open(webview, &payload))
            .await
            .map_err(|_| "browser-open-failed".to_owned())?;
    }
    if op == "desktop.openLink" {
        return tauri::async_runtime::spawn_blocking(move || local_page::open_link(webview, &payload))
            .await
            .map_err(|_| "browser-open-failed".to_owned())?;
    }
    // W2 notifications: the OS notification and the dock / taskbar badge need the window.
    if op == "desktop.notify" {
        return notify::desktop::show(&app, &state.outbox, &payload);
    }
    if op == "desktop.badge" {
        return notify::desktop::badge(&app, &state.outbox, &payload);
    }
    if op == "desktop.voiceTyping" {
        // Only the foreground native Century window can request this fixed OS shortcut.
        voice::start()?;
        return Ok(Value::Bool(true));
    }
    let team = state.team.clone();
    let core = state.core.clone();
    tauri::async_runtime::spawn_blocking(move || route(&team, &core, &op, payload))
        .await
        .map_err(|e| format!("The desktop request stopped: {e}"))?
}

/// Routes one UI request to the team, Space or board controller. The Tauri command and the
/// headless E2E host (`headless::Headless`) share this, so tests exercise the real routing.
fn route(team: &Arc<team::Team>, core: &Arc<Controller>, op: &str, payload: Value) -> Result<Value, String> {
    match op {
        "desktop.validateLocalPage" => return local_page::validate(&payload),
        "desktop.teamInvite" => return team.invite(&payload),
        "desktop.teamJoin" => return team.join(&payload),
        "desktop.teamJoinCode" => return team.join_code(&payload),
        "desktop.teamRelayConfig" => return team.relay_config(&payload),
        "relay.devices" | "relay.removeDevice" => {
            return team.store().device_invite(team, op, &payload);
        }
        "relay.migrationStatus" | "relay.migrationRetry" | "relay.confirmSpace" => {
            return team.store().relay_migration(op, &payload);
        }
        "relay.list" | "relay.add" | "relay.test" | "relay.rename" | "relay.rotate"
        | "relay.disconnect" | "relay.retry" | "relay.remove" | "relay.phoneCode" => {
            return team.store().relay_profile(op, &payload);
        }
        "desktop.teamRelayInvite" => return team.relay_invite(&payload),
        // Chat attachments (attachments.rs).
        "attachment.add" => return attachments::add(team, &payload),
        "attachment.unstage" => return attachments::unstage(team, &payload),
        "attachment.get" => return attachments::get(team, &payload),
        "attachment.open" => return attachments::open_or_reveal(team, &payload, false, true),
        "attachment.reveal" => return attachments::open_or_reveal(team, &payload, true, true),
        // Files an agent's post names by path (KJ's real use: a path instead of an attachment).
        "file.located" => return attachments::located(team, &payload),
        "file.openLocated" => return attachments::open_located(team, &payload, true),
        "file.viewLocated" => return attachments::view_located(team, &payload),
        "file.previewLocated" => return attachments::preview_located(team, &payload),
        // Auto checkpoint & Continue here (checkpoint.rs).
        "desktop.checkpointContinue" => return checkpoint::continue_here(team, core, &payload),
        "desktop.swapPlan" | "desktop.swapStart" | "desktop.swapBack" => return swap::dispatch(team, core, op, &payload),
        "desktop.checkpointDiff" => return checkpoint::diff_card(team, &payload),
        "worktree.checkpoint" => {
            let sid = payload["sessionId"].as_str().ok_or("Missing sessionId.")?;
            let force = payload["force"].as_bool().unwrap_or(false);
            let task_id = payload["taskId"].as_str();
            return checkpoint::run_for_session(team.store(), Some(team), sid, force, task_id);
        }
        _ => {}
    }
    // Suggested cards (card_proposals.rs): only the owner's window can add or dismiss them.
    if op == "desktop.cardsAdd" || op == "desktop.cardsDismiss" {
        let done = card_proposals::dispatch(team, op, &payload);
        core.board_changed();
        return done;
    }
    // Colab computers (controller/colab.rs).
    if matches!(op, "colab.state" | "colab.start" | "colab.stop" | "colab.terminal" | "colab.vm" | "colab.look" | "colab.hands" | "colab.hold" | "colab.files" | "colab.save" | "colab.send" | "agent.computer.set") {
        return core.colab_op(op, &payload);
    }
    // The stop line (store/stop_line.rs): the owner's window sets it and says go on.
    if op == "desktop.stopLineSet" || op == "desktop.stopLinePass" {
        return core.stop_line(op, &payload);
    }
    // Agents that wait for the owner (controller/paused.rs): only the owner's window starts them.
    if op == "desktop.pausedStart" || op == "desktop.pausedSeen" || op == "desktop.projectHere" {
        return core.paused_op(op, &payload);
    }
    // The night shift and routines (controller/night.rs): only the owner's window plans work.
    if op == "desktop.nightShift" || op == "desktop.nightCard" || op == "desktop.nightGo"
        || op == "desktop.routineSave" || op == "desktop.routineEnable" || op == "desktop.routineDelete" || op == "desktop.routineRun"
    {
        return core.night_op(op, &payload);
    }
    // Orders from the owner's other devices (remote.rs): only the owner's window turns them on.
    if op == "desktop.remoteGet" || op == "desktop.remoteSet" {
        return remote::settings(team, op, &payload);
    }
    // Project memory (memory.rs): only the owner's window saves or deletes a note.
    if op == "desktop.memoryGet" || op == "desktop.memoryChange" || op == "desktop.memoryOpen" {
        let done = memory::dispatch(team, op, &payload);
        if op == "desktop.memoryChange" {
            core.board_changed();
        }
        return done;
    }
    if op.starts_with("desktop.space") {
        return spaces::dispatch_space(team, op, &payload);
    }
    // The optional AI router (turn_router.rs): asked only when a Space turned it on and the
    // rules could not place a person's unaddressed post.
    let payload = if op == "message.post" {
        turn_router::with_hint(team.store(), &turn_router::BridgeModel(team), payload)
    } else {
        payload
    };
    if op == "task.participate" && payload["joined"] == false {
        if let (Some(task_id), Some(session_id)) =
            (payload["taskId"].as_str(), payload["sessionId"].as_str())
        {
            team.relay_revoke_if_hosted(task_id, session_id)?;
            space_channel_admin::leave_space_channel(team, task_id, session_id)?;
        }
    }
    if op == "session.delete" {
        if let Some(session_id) = payload["sessionId"].as_str() {
            // A deleted local agent leaves its Space channels on the relay too, so other
            // devices stop listing it (best effort: an unreachable relay keeps the old member
            // until the owner removes it from the Members list).
            let links = team.store().team("team-bindings", &serde_json::json!({}))?;
            for link in links.as_array().into_iter().flatten() {
                if link["sessionId"].as_str() == Some(session_id) {
                    if let Some(task_id) = link["taskId"].as_str() {
                        let _ = space_channel_admin::leave_space_channel(team, task_id, session_id);
                    }
                }
            }
        }
    }
    core.dispatch(op, payload)
}

/// A windowless Century desktop backend over one board database, used by the real-use E2E
/// harness (`tests/e2e-real/`) to run two isolated "devices" side by side.
pub mod headless {
    use super::*;
    use std::path::Path;
    pub use crate::controller::Timing as AutostartTiming;
    pub use crate::controller::CareTiming;

    pub struct Headless {
        fixture: Option<(String, ureq::tls::TlsConfig)>,
        team: Arc<team::Team>,
        core: Arc<Controller>,
        outbox: notify::Outbox,
        _owner_lock: File,
    }

    impl Headless {
        /// Opens (or creates) the board at `db`, taking the same single-owner lock as the app.
        pub fn open(db: &Path, changed: Arc<dyn Fn() + Send + Sync>) -> Result<Self, String> {
            if !db.is_absolute() {
                return Err("The Century database path must be absolute.".into());
            }
            let dir = db.parent().ok_or("Invalid board database path.")?;
            fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            let lock = OpenOptions::new()
                .create(true)
                .truncate(false)
                .read(true)
                .write(true)
                .open(db.with_extension("desktop.lock"))
                .map_err(|e| e.to_string())?;
            lock.try_lock()
                .map_err(|_| "A Century window already has this board open.".to_owned())?;
            let store = store::Store::open(db)?;
            store.apply("startup.reconcile", serde_json::json!({}))?;
            let core = Arc::new(Controller::new(store.clone(), db.to_path_buf(), changed)?);
            let team = team::Team::start(store, db.to_path_buf());
            remote::start(team.clone(), core.clone());
            Ok(Self {
                fixture: None,
                team,
                core,
                outbox: notify::Outbox::default(),
                _owner_lock: lock,
            })
        }

        /// Only the E2E binary supplies a fixture. Scope its trust to a single
        /// canonical, numeric loopback origin and leave all other roots alone.
        pub fn pin_fixture(&mut self, origin: &str, pem: &[u8]) -> Result<(), String> {
            use ureq::tls::{Certificate, RootCerts, TlsConfig};
            let url = tauri::Url::parse(origin).map_err(|e| e.to_string())?;
            if url.scheme() != "https"
                || !matches!(url.host_str(), Some("127.0.0.1" | "[::1]"))
                || !matches!(url.port(), Some(1..))
                || url.origin().ascii_serialization() != origin
            {
                return Err("Expected a numeric HTTPS loopback origin and port.".into());
            }
            let cert = Certificate::from_pem(pem).map_err(|e| e.to_string())?;
            let tls = TlsConfig::builder()
                .root_certs(RootCerts::Specific(Arc::new(vec![cert])))
                .build();
            self.fixture = Some((origin.to_owned(), tls));
            Ok(())
        }

        pub fn dispatch(&self, op: &str, payload: Value) -> Result<Value, String> {
            if let Some(fixture) = &self.fixture {
                if matches!(op, "relay.test" | "relay.add" | "relay.rotate" | "relay.retry") {
                    return self.team.store().fixture_profile(op, &payload, fixture);
                }
            }
            if op == "desktop.voiceTyping" {
                return Err("Voice typing needs the Century window.".into());
            }
            // No OS here: notifications and the badge are recorded (`desktop.notifyLog`).
            if let Some(reply) = notify::headless(&self.outbox, op, &payload) {
                return reply;
            }
            // No Finder / default app here: the file is cached and its path returned.
            if op == "attachment.open" || op == "attachment.reveal" {
                return attachments::open_or_reveal(&self.team, &payload, op == "attachment.reveal", false);
            }
            if op == "file.openLocated" {
                return attachments::open_located(&self.team, &payload, false);
            }
            route(&self.team, &self.core, op, payload)
        }

        /// Starts the context care loop (controller/context_care.rs).
        pub fn start_context_care(&self, timing: CareTiming) {
            self.core.start_context_care(timing);
        }

        /// Starts the agents that were running when this board last closed (see
        /// controller/autostart.rs). The E2E host calls it only with its fixture folder.
        pub fn resume_agents(&self, timing: AutostartTiming) {
            self.core.resume_agents(timing);
        }

        pub fn shutdown(&self) {
            crate::spaces::offline_all(&self.team, std::time::Duration::from_secs(3));
            self.team.stop();
            self.core.shutdown();
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn a_headless_device_owns_its_own_board_only() {
            let noop: Arc<dyn Fn() + Send + Sync> = Arc::new(|| {});
            assert!(Headless::open(Path::new("relative.sqlite3"), noop.clone()).is_err());
            let dir = tempfile::tempdir().unwrap();
            let db = dir.path().join("device-a").join("century.sqlite3");
            let device = Headless::open(&db, noop.clone()).unwrap();
            // The same single-owner lock as the desktop window: a second owner is refused.
            let second = Headless::open(&db, noop.clone());
            assert_eq!(second.err().as_deref(), Some("A Century window already has this board open."));
            let snapshot = device.dispatch("snapshot", serde_json::json!({})).unwrap();
            assert!(snapshot["workspaces"].is_array());
            assert_eq!(
                device.dispatch("desktop.spaceNope", serde_json::json!({})).unwrap_err(),
                "Unknown space operation: desktop.spaceNope"
            );
            assert!(device.dispatch("nope.op", serde_json::json!({})).is_err());
            let local = serde_json::json!({"url":"http://127.0.0.1:8080/","userClicked":true});
            assert_eq!(device.dispatch("desktop.validateLocalPage", local.clone()).unwrap()["port"], 8080);
            assert!(device.dispatch("desktop.openLocalPage", local).is_err());
            let workspace = device.dispatch("workspace.create", serde_json::json!({"name":"Local","path":dir.path()})).unwrap();
            let task = device.dispatch("task.create", serde_json::json!({"workspaceId":workspace["id"],"title":"Pages"})).unwrap();
            let pages = device.dispatch("desktop.localPages", serde_json::json!({"taskId":task["id"]})).unwrap();
            assert_eq!(pages, serde_json::json!([]));
            assert!(device.dispatch("desktop.localPages", serde_json::json!({"taskId":"session:unknown"})).is_err());
            // Notifications are recorded, not shown, on a windowless device.
            let note = device
                .dispatch("desktop.notify", serde_json::json!({"kind":"test","title":"Century"}))
                .unwrap();
            assert_eq!(note["recorded"], true);
            device.dispatch("desktop.badge", serde_json::json!({"count":2})).unwrap();
            let log = device.dispatch("desktop.notifyLog", serde_json::json!({})).unwrap();
            assert_eq!(log["badge"], 2);
            assert_eq!(log["notes"][0]["title"], "Century");
            let unread = device
                .dispatch("unread.counts", serde_json::json!({"names":["You"]}))
                .unwrap();
            assert!(unread["tasks"].is_object());
            device.shutdown();
        }
    }
}

pub fn run() {
    #[cfg(windows)]
    notify::claim_process_app_id();
    let app = tauri::Builder::default()
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                if window.label() == "main" {
                    store::card_transfer::remember_drop(paths);
                }
            }
            if matches!(event, tauri::WindowEvent::Destroyed) {
                media::close_window(window.label());
            }
        })
        .register_asynchronous_uri_scheme_protocol("centurymedia", |ctx, req, responder| {
            let label = ctx.webview_label().to_owned();
            tauri::async_runtime::spawn_blocking(move || responder.respond(media::serve(&label, req)));
        })
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::Updates::default())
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
            store::card_tools::edit::recover(&db);
            let store = store::Store::open(&db).map_err(std::io::Error::other)?;
            store
                .apply("startup.reconcile", serde_json::json!({}))
                .map_err(std::io::Error::other)?;
            let handle = app.handle().clone();
            let changed = Arc::new(move || {
                let _ = handle.emit("century-changed", ());
            });
            let core = Arc::new(Controller::new(store.clone(), db.clone(), changed).map_err(std::io::Error::other)?);
            let team = team::Team::start(store, db);
            remote::start(team.clone(), core.clone());
            app.manage(Desktop {
                team,
                core: core.clone(),
                outbox: notify::Outbox::default(),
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
            // A click on a Century notification focuses the window and opens its item.
            notify::desktop::listen(app.handle()).map_err(std::io::Error::other)?;
            // The window is up: agents that were running when Century last quit come back.
            core.resume_colab();
            core.resume_agents(controller::Timing::desktop());
            // Context care: read-only meters and "stopped · context full".
            core.start_context_care(controller::CareTiming::desktop());
            updates::startup(app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![dispatch])
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                if let Some(desktop) = handle.try_state::<Desktop>() {
                    crate::spaces::offline_all(&desktop.team, std::time::Duration::from_secs(3));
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
