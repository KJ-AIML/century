use std::{thread, time::Duration};
use tauri::{
    webview::{NewWindowResponse, WebviewBuilder},
    window::WindowBuilder,
    LogicalPosition, LogicalSize, Url, Webview, WebviewUrl,
};
use uuid::Uuid;

// Inspect the original authority before Url normalizes numeric IP aliases.
fn pin(input: &str) -> Option<Url> {
    let raw = input.strip_prefix("http://")?;
    let authority = raw.split(['/', '?', '#']).next()?;
    let port = authority
        .strip_prefix("127.0.0.1:")
        .or_else(|| authority.strip_prefix("[::1]:"))?;
    if port.is_empty()
        || !port.bytes().all(|c| c.is_ascii_digit())
        || port.parse::<u16>().ok()? == 0
        || input.contains('\\')
        || input.chars().any(char::is_control)
    {
        return None;
    }
    Url::parse(input).ok()
}

#[tauri::command]
fn probe(webview: Webview) -> Result<(), String> {
    let url = webview.url().map_err(|e| e.to_string())?;
    if webview.label() != "main"
        || !matches!(
            url.origin().ascii_serialization().as_str(),
            "http://tauri.localhost" | "https://tauri.localhost"
        ) && !(url.scheme() == "tauri" && url.host_str() == Some("localhost"))
    {
        println!("B0 unexpected-dispatch");
        return Err("untrusted".into());
    }
    println!("B0 main-invoke");
    Ok(())
}

fn main() {
    let fixture = pin(&std::env::args().nth(1).expect("fixture URL")).expect("literal loopback");
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![probe])
        .setup(move |app| {
            let app = app.handle().clone();
            // add_child schedules work on the UI thread. Never wait there.
            thread::spawn(move || {
                let window = WindowBuilder::new(&app, "host")
                    .visible(false)
                    .focused(false)
                    .build()
                    .unwrap();
                let pos = LogicalPosition::new(0., 0.);
                let size = LogicalSize::new(640., 480.);
                let (tx, rx) = std::sync::mpsc::channel();
                let trusted = WebviewBuilder::new("main", WebviewUrl::App("index.html".into()))
                    .on_document_title_changed(move |_, title| {
                        let _ = tx.send(title);
                    });
                let main = window.add_child(trusted, pos, size).unwrap();
                let wait = |target: &str| {
                    while let Ok(title) = rx.recv_timeout(Duration::from_secs(8)) {
                        if title == target {
                            return true;
                        }
                    }
                    println!("B0 timeout {target}");
                    false
                };
                wait("trusted-ready");
                // Test-only: plant sentinels at the same origin using the main profile.
                main.navigate(fixture.join("seed").unwrap()).unwrap();
                wait("seeded");
                let origin = fixture.origin();
                let guest = WebviewBuilder::new(
                    format!("b0-{}", Uuid::new_v4()),
                    WebviewUrl::External(fixture.join("child").unwrap()),
                )
                .incognito(true)
                .on_navigation(move |url| {
                    let allow = url.origin() == origin
                        && url.username().is_empty()
                        && url.password().is_none();
                    if !allow {
                        println!("B0 nav-deny {}", url.path());
                    }
                    allow
                })
                .on_new_window(|url, _| {
                    println!("B0 popup-deny {}", url.path());
                    NewWindowResponse::Deny
                })
                .on_download(|_, _| false);
                let child = window.add_child(guest, pos, size).unwrap();
                thread::sleep(Duration::from_secs(9));
                for path in ["direct", "redirect", "meta", "location", "form", "port"] {
                    child.navigate(fixture.join(path).unwrap()).unwrap();
                    thread::sleep(Duration::from_millis(1200));
                }
                child.close().unwrap();
                main.navigate(fixture.join("verify").unwrap()).unwrap();
                wait("verified");
                println!("B0 finished");
                app.exit(0);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap();
}

#[test]
fn literal_http_only() {
    for s in ["127.0.0.1:1", "[::1]:65535", "127.0.0.1:80/path"] {
        assert!(pin(&format!("http://{s}")).is_some());
    }
    for s in [
        "127.0.0.1",
        "[::1]",
        "127.0.0.1:0",
        "127.0.0.1:65536",
        "127.0.0.1:+80",
        "localhost:99",
        "localhost.:99",
        "localhost.test:9",
        "rebind.invalid:9",
        "127.0.0.1.example:80",
        "u@127.0.0.1:99",
        "127.0.0.1:80@other",
        "127.1:99",
        "2130706433:99",
        "0x7f000001:99",
        "127.00.0.1:99",
        "[::ffff:127.0.0.1]:99",
        "tauri.localhost:9",
        "127.0.0.1:9\\x",
    ] {
        assert!(pin(&format!("http://{s}")).is_none(), "{s}");
    }
    for s in [
        "tauri://localhost",
        "file:///tmp",
        "https://127.0.0.1:9",
        "javascript:1",
    ] {
        assert!(pin(s).is_none());
    }
}
