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

static FORMAT: std::sync::LazyLock<regex::Regex> =
    std::sync::LazyLock::new(|| regex::Regex::new(r"\p{Cf}").unwrap());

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
            || FORMAT.is_match(raw)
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
        if port.is_empty()
            || port.starts_with('0')
            || port.len() > 5
            || !port.bytes().all(|c| c.is_ascii_digit())
        {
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

/// Local presentation metadata only. A remote agent's loopback is another
/// machine. Never turn its message into an action on this one.
pub(crate) fn annotate_thread(rows: &mut Value, local: impl Fn(&str) -> bool) {
    let mut devices = std::collections::HashMap::new();
    for row in rows.as_array_mut().into_iter().flatten() {
        let (Some(id), Some(body)) = (row["sessionId"].as_str(), row["body"].as_str()) else {
            continue;
        };
        if !body.contains("http://")
            || row["deleted"] == true
            || !*devices.entry(id.to_owned()).or_insert_with(|| local(id))
        {
            continue;
        }
        let chips: Vec<_> = body
            .split_whitespace()
            .filter_map(|token| {
                if !token.starts_with("http://") || token.len() > 8192 || FORMAT.is_match(token) {
                    return None;
                }
                let source = token
                    .trim_end_matches(['.', ','])
                    .split(['?', '#'])
                    .next()?;
                let page = LocalPage::parse(source).ok()?;
                Some(json!({"source":source,"url":page.href}))
            })
            .take(8)
            .collect();
        if !chips.is_empty() {
            row["localPages"] = Value::Array(chips);
        }
    }
}

pub(crate) fn validate(p: &Value) -> Result<Value, String> {
    let page = LocalPage::from_payload(p)?;
    Ok(json!({"url":page.href,"port":page.address.port()}))
}

pub(crate) fn trusted(label: &str, url: &Url) -> bool {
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
    let active = clicked(&view)?;
    page.launch(active, system_open)
}

/// The main Century window asked, and a person has just clicked in it.
fn clicked(view: &Webview) -> Result<bool, String> {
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
    Ok(rx.recv_timeout(Duration::from_secs(1)).unwrap_or(false))
}

/// A web address someone put on a card, opened in the browser. The reader sees the whole address
/// first; only http(s), no user:password, and nothing that hides or reorders text.
fn web_address(raw: &str) -> Result<String, &'static str> {
    if raw.len() > 2000 || raw.contains(['\\', '"']) || FORMAT.is_match(raw)
        || raw.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return Err("bad-link");
    }
    let url = Url::parse(raw).map_err(|_| "bad-link")?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none_or(str::is_empty)
        || !url.username().is_empty() || url.password().is_some()
    {
        return Err("bad-link");
    }
    Ok(url.into())
}

/// `desktop.openLink`: like `open`, only from the main window and only on a real click.
pub(crate) fn open_link(view: Webview, p: &Value) -> Result<Value, String> {
    let href = web_address(p["url"].as_str().unwrap_or(""))?;
    if !clicked(&view)? {
        return Err(DENIED.into());
    }
    if system_open(&href) { Ok(json!({"opened": true, "url": href})) } else { Err(OPEN_FAILED.into()) }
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
    fn chips_use_only_local_authors_and_normalized_paths() {
        let body = "Try http://localhost:8888/a/../api/page?id=1#section http://[::1]:80/page#view http://localhost:080/ http://localhost:80/\u{200b}";
        let mut rows = json!([{"sessionId":"local","body":body},{"sessionId":"remote","body":body},{"body":body}]);
        annotate_thread(&mut rows, |id| id == "local");
        assert_eq!(
            rows[0]["localPages"],
            json!([
                {"source":"http://localhost:8888/a/../api/page","url":"http://127.0.0.1:8888/api/page"},
                {"source":"http://[::1]:80/page","url":"http://[::1]:80/page"}
            ])
        );
        assert!(rows[1].get("localPages").is_none());
        assert!(rows[2].get("localPages").is_none());
    }

    #[test]
    fn rejects_aliases_and_ambiguous_authorities_before_normalization() {
        for authority in [
            "127.0.0.1:0080",
            "[::1]:0123",
            "localhost:80/\u{202e}path",
            "localhost:80/?x=\u{200b}",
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
    fn a_web_link_is_plain_http_without_a_hidden_user() {
        assert_eq!(web_address("https://github.com/a/b/pull/1#x").unwrap(), "https://github.com/a/b/pull/1#x");
        for raw in ["", "javascript:alert(1)", "file:///etc/passwd", "https://user@evil.test/", "https://a:b@evil.test/",
            "https://", "ms-settings:x", "https://a.test/ b", "https://a.test/\u{202e}gpj", "https:\\\\a.test", "-a"] {
            assert!(web_address(raw).is_err(), "{raw}");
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
        // Port 1 is reserved and needs root. A port this test closed itself can still answer: another
        // test may have been given it, or started a process that inherited the listener.
        let stopped = LocalPage::parse("http://127.0.0.1:1/").unwrap();
        assert_eq!(stopped.launch(true, |_| panic!()).unwrap_err(), STOPPED);
    }
}
