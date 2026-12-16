//! External local pages only. Validation has no network or launch side effects.
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::time::Duration;
use tauri::{Url, Webview};

pub(crate) mod discovery;

const INVALID: &str = "not-local";
const DENIED: &str = "user-action-required";
const STOPPED: &str = "server-stopped";
const OPEN_FAILED: &str = "browser-open-failed";

#[derive(Debug)]
struct LocalPage {
    href: String,
    address: SocketAddr,
}

impl LocalPage {
    fn parse(raw: &str) -> Result<Self, &'static str> {
        // Validate the original spelling before the WHATWG parser can turn
        // abbreviated, octal or decimal hosts into a literal loopback IP.
        if raw.len() > 8192
            || raw.contains(['#', '\\', '"'])
            || raw.chars().any(|c| c.is_control() || c.is_whitespace())
        {
            return Err(INVALID);
        }
        // Exact localhost is a display alias only. Never send a hostname to
        // the socket API or OS opener, even when typed manually.
        let normalized;
        let raw = if let Some(tail) = raw.strip_prefix("http://localhost:") {
            normalized = format!("http://127.0.0.1:{tail}");
            normalized.as_str()
        } else {
            raw
        };
        let rest = raw.strip_prefix("http://").ok_or(INVALID)?;
        let authority = rest.split(['/', '?']).next().ok_or(INVALID)?;
        let (ip, port) = if let Some(port) = authority.strip_prefix("127.0.0.1:") {
            (IpAddr::V4(Ipv4Addr::LOCALHOST), port)
        } else if let Some(port) = authority.strip_prefix("[::1]:") {
            (IpAddr::V6(Ipv6Addr::LOCALHOST), port)
        } else {
            return Err(INVALID);
        };
        if port.is_empty() || port.len() > 5 || !port.bytes().all(|c| c.is_ascii_digit()) {
            return Err(INVALID);
        }
        let port = port
            .parse::<u16>()
            .ok()
            .filter(|p| *p != 0)
            .ok_or(INVALID)?;
        let address = SocketAddr::new(ip, port);
        let parsed = Url::parse(raw).map_err(|_| INVALID)?;
        if parsed.scheme() != "http"
            || !parsed.username().is_empty()
            || parsed.password().is_some()
            || parsed.fragment().is_some()
            || parsed.port_or_known_default() != Some(port)
            || parsed.host_str() != Some(if ip.is_ipv4() { "127.0.0.1" } else { "[::1]" })
        {
            return Err(INVALID);
        }
        // Preserve an explicit :80 and pass only the reconstructed address to the OS.
        let mut href = format!("http://{address}{}", parsed.path());
        if let Some(query) = parsed.query() {
            href.push('?');
            href.push_str(query);
        }
        Ok(Self { href, address })
    }

    fn from_payload(p: &Value) -> Result<Self, String> {
        Self::parse(p["url"].as_str().unwrap_or("")).map_err(str::to_owned)
    }

    fn launch(self, active: bool, opener: impl FnOnce(&str) -> bool) -> Result<Value, String> {
        if !active {
            return Err(DENIED.into());
        }
        // A single TCP connect to the selected endpoint, no HTTP side effects,
        // DNS lookup, redirects, port enumeration or server startup.
        drop(
            TcpStream::connect_timeout(&self.address, Duration::from_millis(750))
                .map_err(|_| STOPPED.to_owned())?,
        );
        if !opener(&self.href) {
            return Err(OPEN_FAILED.into());
        }
        Ok(json!({"opened":true,"url":self.href}))
    }
}

pub(crate) fn validate(p: &Value) -> Result<Value, String> {
    let page = LocalPage::from_payload(p)?;
    Ok(json!({"url":page.href,"port":page.address.port()}))
}

fn trusted(label: &str, url: &Url) -> bool {
    label == "main"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && matches!(
            (url.scheme(), url.host_str()),
            ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
        )
}

// Only the native command reaches this path. Do not register it on the headless
// router or accept a caller-supplied "user clicked" flag.
pub(crate) fn open(view: Webview, p: &Value) -> Result<Value, String> {
    let page = LocalPage::from_payload(p)?;
    if !trusted(view.label(), &view.url().map_err(|_| DENIED)?) {
        return Err(DENIED.into());
    }
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    view.eval_with_callback(
        "document.hasFocus() && navigator.userActivation?.isActive === true",
        move |answer| {
            let _ = tx.try_send(answer == "true");
        },
    )
    .map_err(|_| DENIED)?;
    let active = rx.recv_timeout(Duration::from_secs(1)).unwrap_or(false);
    page.launch(active, system_open)
}

#[cfg(windows)]
fn system_open(href: &str) -> bool {
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED},
        UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };
    let url: Vec<u16> = href.encode_utf16().chain([0]).collect();
    // The system URL association receives one NUL-terminated URI, never a command line.
    unsafe {
        let hr = CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32);
        if hr < 0 {
            return false;
        }
        let result = ShellExecuteW(
            null_mut(),
            windows_sys::w!("open"),
            url.as_ptr(),
            null(),
            null(),
            SW_SHOWNORMAL,
        );
        CoUninitialize();
        (result as isize) > 32
    }
}

#[cfg(not(windows))]
fn system_open(href: &str) -> bool {
    #[cfg(target_os = "macos")]
    let opener = "/usr/bin/open";
    #[cfg(not(target_os = "macos"))]
    let opener = "xdg-open";
    std::process::Command::new(opener)
        .arg(href)
        .status()
        .is_ok_and(|status| status.success())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn validates_literal_urls_without_losing_the_numeric_port() {
        for (input, expected) in [
            ("http://127.0.0.1:80", "http://127.0.0.1:80/"),
            ("http://[::1]:65535?x=1&y=2", "http://[::1]:65535/?x=1&y=2"),
            (
                "http://127.0.0.1:1/a%20b?q=%23",
                "http://127.0.0.1:1/a%20b?q=%23",
            ),
        ] {
            assert_eq!(validate(&json!({"url":input})).unwrap()["url"], expected);
        }
    }

    #[test]
    fn rejects_aliases_and_ambiguous_authorities_before_normalization() {
        for authority in [
            "127.0.0.1",
            "localhost.evil:80",
            "localhost:80@other",
            "localhost.:80",
            "rebind.invalid:80",
            "127.0.0.1:",
            "127.0.0.1:0",
            "127.0.0.1:65536",
            "127.0.0.1:+80",
            "127.0.0.1:8 0",
            "127.0.0.2:9",
            "127.1:99",
            "2130706433:99",
            "0x7f000001:99",
            "127.00.0.1:99",
            "127.0.0.1.test:9",
            "%31%32%37.0.0.1:80",
            "[::1]",
            "[::ffff:127.0.0.1]:9",
            "[::1%25en0]:80",
            "127.0.0.1:80@other",
            "a:b@127.0.0.1:80",
            "@127.0.0.1:80",
            "127.0.0.1:80#@other",
            "127.0.0.1:80\\@other",
            "127.0.0.1:80/\r\nx",
            "127.0.0.1:80/a#fragment",
            "127.0.0.1:80/\0",
        ] {
            assert!(
                LocalPage::parse(&format!("http://{authority}")).is_err(),
                "{authority:?}"
            );
        }
        for url in [
            "https://127.0.0.1:443",
            "javascript:1",
            "file:///tmp",
            "tauri://localhost",
            "//127.0.0.1:80",
        ] {
            assert!(LocalPage::parse(url).is_err());
        }
    }

    #[test]
    fn only_trusted_main_is_eligible() {
        let app = Url::parse("tauri://localhost/").unwrap();
        assert!(trusted("main", &app));
        assert!(trusted(
            "main",
            &Url::parse("http://tauri.localhost/").unwrap()
        ));
        assert!(!trusted("child", &app));
        assert!(!trusted(
            "main",
            &Url::parse("http://127.0.0.1:9000").unwrap()
        ));
    }

    #[test]
    fn launch_requires_activation_and_a_listening_server() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let href = format!("http://{}/?x=1&y=2", listener.local_addr().unwrap());
        let page = || LocalPage::parse(&href).unwrap();
        assert_eq!(page().launch(false, |_| panic!()).unwrap_err(), DENIED);
        assert_eq!(
            page().launch(true, |url| url == href).unwrap()["opened"],
            true
        );
        assert_eq!(page().launch(true, |_| false).unwrap_err(), OPEN_FAILED);
        drop(listener);
        assert_eq!(page().launch(true, |_| panic!()).unwrap_err(), STOPPED);
    }
}
