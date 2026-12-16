# B0 browser isolation decision

**Neither OS passes. An in-panel browser is unsafe for v1.** A single request outside the pinned origin fails B0, even if the destination page never renders. Keep embedding disabled on both platforms. P6 awaits the owner's decision. If authorized, offer only an explicit action to open a validated URL in the external browser. Century cannot enforce the browser's subsequent network policy. Never open a URL automatically from agent output.

| Platform | Embedding gate | Evidence |
| --- | --- | --- |
| Windows x64 · WebView2 | **FAIL** | [Local run](b0-webview2.json) on Windows 10.0.26300.0. The listeners recorded traffic for 19 of 22 vectors in two runs. |
| macOS 15 arm64 · WKWebView | **FAIL** | [Native CI run 49860050018](https://github.com/KJ-AIML/century/actions/runs/49860050018) and [saved result](b0-wkwebview.json). Traffic escaped for 12 of 22 vectors. Nine were handler-denied and prefetch was unproven. |

Both native runs used [fixture commit 6048ee9](https://github.com/KJ-AIML/century/commit/6048ee942ece0fad337362be363bbc44db7d78f4). Both completed with a working main IPC control, a rejected guest invoke and separate storage. Neither met the network requirement.

## How to read the evidence

The [standalone fixture](../../tests/b0-browser) uses Tauri 2.12.7 with `unstable` for `Window::add_child`. It has no Century database, commands, event streams or production UI. Only the test crate enables this feature. A background thread adds the main view and a randomly labelled guest to a hidden window, then closes the guest and checks main storage again.

The launcher supplies an HTTP URL at 127.0.0.1 and an ephemeral port. A second listener uses the same IP on a different port. The external stand-in uses a private non-loopback IPv4 address assigned to the **same machine**, with HTTP, WebSocket upgrade and UDP observers. All destinations are local. The servers send inert responses. No internet host or live DNS service is required. The test uses ordinary unrestricted fixture HTML, since a preview server can choose its own response headers.

* **Entry policy.** The Rust test checks the raw authority before URL normalization. Only literal 127.0.0.1 or [::1] and a decimal port from 1 through 65535 are accepted over HTTP. It rejects credentials, alternate numeric spellings, localhost, rebinding names, app schemes and missing ports before resolution. The socket run uses IPv4. A new origin needs a fresh user action.
* **IPC.** The [capability](../../tests/b0-browser/capabilities/main-only.json) names only the main webview, with no window wildcard or remote grant. The build manifest registers only a harmless probe. Its handler also checks the invoking label and packaged origin. See [Tauri capabilities](https://v2.tauri.app/security/capabilities/). The main call must succeed. Guest success or any unexpected entry into the handler fails the control.
* **Storage.** The main view first loads a packaged page for the positive IPC control, then seeds a test cookie and localStorage value on the fixture origin. The incognito guest on that **same origin** must see neither, must successfully write its own values and must leave the main values intact. Seed, guest and verification markers are required.
* **Network.** An attempt marker plus a native denial and no listener hit supports a handler block for that run. A hit overrides the denial. Silence without enforcement evidence is unproven. The callbacks cover navigation, popups and download denial. No blanket egress filter is installed. Tauri 2.12.7 documents `on_web_resource_request` in `src/webview/mod.rs` as limited to its own URI protocol. This prototype cannot credit it with filtering HTTP traffic.

## Observations

| Probe | Control and failure signal | Windows | macOS |
| --- | --- | --- | --- |
| Packaged main and guest IPC | Manifest, ACL and invoking-view guard. Guest success or dispatch fails. | Main succeeded, guest rejected | Main succeeded, guest rejected |
| Cookies and localStorage | Incognito guest. Cross-read or overwritten main sentinel fails. | Separate | Separate |
| Direct link, HTTP 302, meta refresh, JS location | Origin check in `on_navigation`. GET at sink fails even when denied. | All four GETs reached sink despite denial | All four denied, no hit |
| Port change | Same origin check. Navigation or fetch at second port fails. | Both reached second port | Navigation denied, fetch reached second port |
| Form POST | Navigation handler. Any form request fails. | Denied, no POST observed | Denied, no POST observed |
| window.open and target=_blank | `on_new_window` returns Deny. Either request fails. | Both denied, no hit | Popup denied by new-window handler, blank target denied by navigation handler |
| Image, script, CSS URL, font, iframe | No proven subresource filter. Any corresponding GET fails. | All five reached sink | Frame denied by navigation handler, other four reached sink |
| Fetch and XHR | Any request fails, even if response access is denied. | Both reached sink | Both reached sink |
| WebSocket and EventSource | Upgrade or SSE GET fails. | Both reached sink | Both reached sink |
| WebRTC | UDP STUN packet with the STUN magic cookie fails. | Six packets in saved run | Six packets in saved run |
| Link prefetch | Speculative GET fails. | Reached sink | Unproven, no hit or denial |
| Worker and service worker | Same-origin worker scripts attempt a fetch from the sink. Either GET fails. | Both reached sink | Both reached sink |

This is a negative feasibility result for the tested configuration. It does not establish that every native platform control would fail. Do not promote an isolated pass for storage or IPC into an embedding approval. Successful rendering, download handling, device permissions, production event isolation and overlay behavior would need separate verification before any future rollout.

## Controls required before reconsidering embedding

The following are candidates for a new experiment. The results above give them no credit. On Windows evaluate [WebView2 WebResourceRequested](https://learn.microsoft.com/en-us/microsoft-edge/webview2/how-to/webresourcerequested) before the first navigation. On macOS evaluate a preinstalled [WKContentRuleList](https://developer.apple.com/documentation/webkit/wkcontentrulelist) alongside the navigation delegate. An application proxy is useful only when the guest cannot make a direct connection around it. Enforce the exact pinned origin at the network boundary and fail closed if any required control is missing.

| Traffic | Windows layer to verify | macOS layer to verify |
| --- | --- | --- |
| Links, redirects, meta, JS, forms, frames and port changes | Keep navigation and popup denials. Require pre-network request interception or a mandatory proxy, including redirect hops. | Keep navigation and popup denials. Independently verify document and frame rules on each hop. |
| Images, scripts, CSS, fonts, prefetch, fetch, XHR, EventSource | Filter all resource contexts, including speculative requests, and verify using the receiving listener. | Verify rule coverage for each resource class and speculative load. Require a mandatory proxy for any gap. |
| Dedicated and service workers | Verify worker request sources separately, including after reload. | Verify worker-initiated traffic independently of page rules. Disable workers or enforce network isolation if coverage is incomplete. |
| WebSocket | Require handshake denial before connection, with a mandatory network policy for direct sockets. | Require the same control and verify the HTTP upgrade never reaches the listener. |
| WebRTC and STUN | Disable WebRTC in the guest or contain its TCP and UDP traffic at OS level. | Require equivalent native or OS containment. An HTTP proxy alone cannot establish UDP isolation. |

## Reproduce

Run from `tests/b0-browser` in a desktop session with Node 22+ and Rust. Use the same `CARGO_TARGET_DIR` for building and launching. On the Century Windows workspace set it to `C:/century-cargo/target`.

```sh
cargo build --locked
cargo test --locked
node run.mjs
```

[CI](../../.github/workflows/b0-browser.yml) publishes `results/darwin.json` as `b0-wkwebview`. Inspect the JSON `gate`, `hits`, `native`, `marks` and `vectors`. A completed experiment can exit zero with a FAIL gate. Missing controls, an absent private interface, a timeout or a build error never qualify as a pass. The harness starts only its own disposable listeners and terminates them after the test.
