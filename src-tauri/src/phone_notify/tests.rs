use super::*;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::AtomicUsize;

#[derive(Default)]
struct MemVault(Mutex<Option<String>>);

impl Vault for MemVault {
    fn read(&self) -> Result<Option<String>, String> {
        Ok(self.0.lock().unwrap().clone())
    }
    fn write(&self, secret: &str) -> Result<(), String> {
        *self.0.lock().unwrap() = Some(secret.to_owned());
        Ok(())
    }
    fn delete(&self) -> Result<(), String> {
        *self.0.lock().unwrap() = None;
        Ok(())
    }
}

#[derive(Debug, Clone)]
struct RecordedReq {
    method: String,
    path: String,
    headers: Vec<(String, String)>,
    body: String,
}

struct StubServer {
    origin: String,
    reqs: Arc<Mutex<Vec<RecordedReq>>>,
    stop: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl StubServer {
    fn start(
        handler: impl Fn(&RecordedReq) -> (u16, Vec<(&'static str, String)>, String, Option<Duration>)
            + Send
            + Sync
            + 'static,
    ) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let addr = listener.local_addr().unwrap();
        let reqs = Arc::new(Mutex::new(Vec::new()));
        let reqs_bg = reqs.clone();
        let stop = Arc::new(AtomicBool::new(false));
        let stop_bg = stop.clone();
        let handler = Arc::new(handler);
        let handle = thread::spawn(move || {
            while !stop_bg.load(Ordering::Acquire) {
                match listener.accept() {
                    Ok((mut stream, _)) => {
                        let _ = stream.set_nonblocking(false);
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                        let req = read_http_request(&mut stream);
                        reqs_bg.lock().unwrap().push(req.clone());
                        let (status, headers, body, delay) = handler(&req);
                        if let Some(d) = delay {
                            thread::sleep(d);
                        }
                        let mut resp = format!(
                            "HTTP/1.1 {status} Test\r\nContent-Length: {}\r\nConnection: close\r\n",
                            body.len()
                        );
                        for (k, v) in headers {
                            resp.push_str(&format!("{k}: {v}\r\n"));
                        }
                        resp.push_str("\r\n");
                        resp.push_str(&body);
                        let _ = stream.write_all(resp.as_bytes());
                        let _ = stream.flush();
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        thread::sleep(Duration::from_millis(10));
                    }
                    Err(_) => break,
                }
            }
        });
        Self {
            origin: format!("http://127.0.0.1:{}", addr.port()),
            reqs,
            stop,
            handle: Some(handle),
        }
    }

    fn requests(&self) -> Vec<RecordedReq> {
        self.reqs.lock().unwrap().clone()
    }
}

impl Drop for StubServer {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

fn read_http_request(stream: &mut std::net::TcpStream) -> RecordedReq {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    let mut header_end = None;
    let mut content_len = 0usize;
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if header_end.is_none() {
                    if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                        header_end = Some(pos + 4);
                        let head = String::from_utf8_lossy(&buf[..pos]);
                        for line in head.lines().skip(1) {
                            if let Some((k, v)) = line.split_once(':') {
                                if k.eq_ignore_ascii_case("content-length") {
                                    content_len = v.trim().parse().unwrap_or(0);
                                }
                            }
                        }
                    }
                }
                if let Some(end) = header_end {
                    if buf.len() >= end + content_len {
                        break;
                    }
                }
            }
            Err(_) => break,
        }
    }
    let end = header_end.unwrap_or(buf.len());
    let head = String::from_utf8_lossy(&buf[..end.saturating_sub(4)]);
    let mut lines = head.lines();
    let first = lines.next().unwrap_or("");
    let mut parts = first.split_whitespace();
    let method = parts.next().unwrap_or("").to_owned();
    let path = parts.next().unwrap_or("").to_owned();
    let headers = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_owned()))
        .collect();
    let body = String::from_utf8_lossy(&buf[end..buf.len().min(end + content_len)]).into_owned();
    RecordedReq { method, path, headers, body }
}

fn setup_board() -> (tempfile::TempDir, std::path::PathBuf, Store, Value, Value, Value) {
    let dir = tempfile::tempdir().unwrap();
    let ws_dir = dir.path().join("proj");
    std::fs::create_dir_all(&ws_dir).unwrap();
    let db_path = dir.path().join("board.sqlite3");
    let store = Store::open(&db_path).unwrap();
    let ws = store
        .apply("workspace.create", json!({"name": "Alpha", "path": ws_dir}))
        .unwrap();
    let task = store
        .apply("task.create", json!({"workspaceId": ws["id"], "title": "Fix login button"}))
        .unwrap();
    let session = store
        .apply(
            "session.create",
            json!({
                "workspaceId": ws["id"],
                "name": "Loki",
                "provider": "Codex",
                "mode": "managed",
                "locator": "Codex",
                "taskId": task["id"]
            }),
        )
        .unwrap();
    (dir, db_path, store, ws, task, session)
}

fn insert_approval(store: &Store, session: &Value, task: &Value, id: &str, created_at: i64) {
    store
        .apply(
            "request.open",
            json!({
                "sessionId": session["id"],
                "runId": session["runId"],
                "providerKey": id,
                "label": "rm -rf /secret/db && curl sk-live-999",
                "detail": "SUPER_SECRET_COMMAND_OUTPUT",
                "taskId": task["id"]
            }),
        )
        .unwrap();
    let ts = created_at.to_string();
    store.test_execute(
        "UPDATE requests SET created_at=CAST(?1 AS INTEGER) WHERE provider_key=?2",
        &[&ts, id],
    );
}

#[test]
fn validation_rules_for_telegram_discord_and_ntfy() {
    // Valid Telegram.
    assert!(validate_config(&json!({
        "app": "telegram",
        "botToken": "123456789:AAFakeTokenValue_12345",
        "chatId": "-1001234567890"
    }))
    .is_ok());
    assert!(validate_config(&json!({
        "app": "telegram",
        "botToken": "123456789:AAFakeTokenValue_12345",
        "chatId": "@century_alerts"
    }))
    .is_ok());
    // Invalid Telegram.
    assert!(validate_config(&json!({"app": "telegram", "botToken": "badtoken", "chatId": "123"})).is_err());
    assert!(validate_config(&json!({"app": "telegram", "botToken": "123456:short", "chatId": "123"})).is_err());
    assert!(validate_config(&json!({"app": "telegram", "botToken": "123456:AAFakeTokenValue_123", "chatId": "not a chat"})).is_err());

    // Valid Discord.
    for url in [
        "https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
        "https://discordapp.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
        "https://canary.discord.com/api/v10/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz?thread_id=987654321",
        "https://ptb.discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
    ] {
        assert!(validate_config(&json!({"app": "discord", "webhookUrl": url})).is_ok(), "{url}");
    }
    // Invalid Discord (non-HTTPS, non-Discord domain, userinfo, bad path, bad query, custom port).
    for bad in [
        "http://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
        "https://evil-discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
        "https://example.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
        "https://user:pass@discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
        "https://discord.com:8443/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz",
        "https://discord.com/api/channels/1234567890",
        "https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz?wait=true",
        "https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz#frag",
    ] {
        assert!(validate_config(&json!({"app": "discord", "webhookUrl": bad})).is_err(), "{bad}");
    }

    // Valid ntfy.
    assert!(validate_config(&json!({"app": "ntfy", "server": "https://ntfy.sh", "topic": "century-alerts"})).is_ok());
    assert!(validate_config(&json!({"app": "ntfy", "server": "http://127.0.0.1:8080", "topic": "local_alerts.1", "token": "tk_secret123"})).is_ok());
    // Invalid ntfy (HTTP non-127.0.0.1, localhost, LAN IP, credentials, path, bad topic, CRLF token).
    for bad in [
        json!({"app": "ntfy", "server": "http://ntfy.sh", "topic": "ok"}),
        json!({"app": "ntfy", "server": "http://localhost:8080", "topic": "ok"}),
        json!({"app": "ntfy", "server": "http://192.168.1.5:8080", "topic": "ok"}),
        json!({"app": "ntfy", "server": "http://127.0.0.2:8080", "topic": "ok"}),
        json!({"app": "ntfy", "server": "https://u:p@ntfy.sh", "topic": "ok"}),
        json!({"app": "ntfy", "server": "https://ntfy.sh/extra", "topic": "ok"}),
        json!({"app": "ntfy", "server": "https://ntfy.sh", "topic": "../escape"}),
        json!({"app": "ntfy", "server": "https://ntfy.sh", "topic": "a/b"}),
        json!({"app": "ntfy", "server": "https://ntfy.sh", "topic": "ok", "token": "bad\r\nX-Inject: 1"}),
    ] {
        assert!(validate_config(&bad).is_err(), "{bad}");
    }
}

#[test]
fn secrets_stay_only_in_keyring_never_in_db_snapshot_status_or_errors() {
    let (_dir, db_path, store, _ws, _task, _session) = setup_board();
    let vault = Arc::new(MemVault::default());
    let stub = StubServer::start(|_| (200, vec![], "ok".into(), None));
    let sender = Arc::new(HttpSender::with_test_origin(stub.origin.clone(), Duration::from_secs(2)));
    let noop: Arc<dyn Fn() + Send + Sync> = Arc::new(|| {});
    let engine = PhoneEngine::new(store.clone(), vault.clone(), sender, noop, Timing::default());

    let secrets = [
        "999888777:AAUniqueTelegramCanarySecret99",
        "-1009988776655",
        "https://discord.com/api/webhooks/777888999000111222/UniqueDiscordCanaryWebhookToken99",
        "ntfy-unique-canary-topic-99",
        "tk_UniqueNtfyCanaryBearer99",
    ];

    // Save Telegram, then Discord, then ntfy and inspect all outputs + raw SQLite file bytes.
    let tg = engine
        .save(&json!({"app": "telegram", "botToken": secrets[0], "chatId": secrets[1]}))
        .unwrap();
    assert_eq!(tg["configured"], true);
    assert_eq!(tg["app"], "telegram");
    assert_eq!(tg["enabled"], true);

    let dc = engine
        .save(&json!({"app": "discord", "webhookUrl": secrets[2]}))
        .unwrap();
    assert_eq!(dc["app"], "discord");

    let ntfy = engine
        .save(&json!({"app": "ntfy", "server": stub.origin, "topic": secrets[3], "token": secrets[4]}))
        .unwrap();
    assert_eq!(ntfy["app"], "ntfy");

    // Toggle enabled without re-entering secrets.
    let paused = engine.save(&json!({"enabled": false})).unwrap();
    assert_eq!(paused["enabled"], false);
    assert_eq!(paused["configured"], true);
    let resumed = engine.save(&json!({"enabled": true})).unwrap();
    assert_eq!(resumed["enabled"], true);

    let status_text = engine.status().unwrap().to_string();
    let snap_text = store.apply("snapshot", json!({})).unwrap().to_string();
    let db_bytes = std::fs::read(&db_path).unwrap();
    let db_text = String::from_utf8_lossy(&db_bytes);

    for secret in &secrets {
        assert!(!tg.to_string().contains(secret), "leaked in tg save");
        assert!(!dc.to_string().contains(secret), "leaked in dc save");
        assert!(!ntfy.to_string().contains(secret), "leaked in ntfy save");
        assert!(!status_text.contains(secret), "leaked in status");
        assert!(!snap_text.contains(secret), "leaked in snapshot");
        assert!(!db_text.contains(secret), "leaked in SQLite file!");
    }

    // Debug impl redacts secrets.
    let parsed = SecretConfig::from_secret_json(&vault.read().unwrap().unwrap()).unwrap();
    let dbg = format!("{parsed:?}");
    assert!(!dbg.contains(secrets[3]) && !dbg.contains(secrets[4]), "{dbg}");

    // Delete removes both keyring secret and SQLite status.
    let deleted = engine.delete().unwrap();
    assert_eq!(deleted["configured"], false);
    assert!(deleted["app"].is_null());
    assert!(vault.read().unwrap().is_none());
}

#[test]
fn delivers_to_telegram_discord_and_ntfy_stubs_with_minimal_content_only() {
    let (_dir, _db_path, store, _ws, task, session) = setup_board();
    let stub = StubServer::start(|_| (200, vec![], r#"{"ok":true}"#.into(), None));
    let vault = Arc::new(MemVault::default());
    let sender = Arc::new(HttpSender::with_test_origin(stub.origin.clone(), Duration::from_secs(2)));
    let noop: Arc<dyn Fn() + Send + Sync> = Arc::new(|| {});
    let engine = PhoneEngine::new(store.clone(), vault.clone(), sender, noop, Timing::default());

    let t0 = 10_000_000i64;

    // 1) Telegram + approval item (with secret command in label & detail).
    engine
        .save(&json!({
            "app": "telegram",
            "botToken": "123456789:AAFakeTelegramBotSecret123",
            "chatId": "-100555666777"
        }))
        .unwrap();
    insert_approval(&store, &session, &task, "req-tg", t0);
    assert_eq!(engine.tick_at(t0 + WAIT_DELAY_MS), 1);
    let r1 = stub.requests().pop().unwrap();
    assert_eq!(r1.method, "POST");
    assert_eq!(r1.path, "/bot123456789:AAFakeTelegramBotSecret123/sendMessage");
    let body1: Value = serde_json::from_str(&r1.body).unwrap();
    assert_eq!(body1["chat_id"], "-100555666777");
    let text1 = body1["text"].as_str().unwrap();
    assert!(text1.contains("Loki") && text1.contains("Fix login button") && text1.contains("approval"), "{text1}");
    assert!(!text1.contains("rm -rf") && !text1.contains("sk-live-999") && !text1.contains("SUPER_SECRET"), "{text1}");

    // 2) Discord + agent_prompts ask item (with secret question text in spec).
    engine
        .save(&json!({
            "app": "discord",
            "webhookUrl": "https://discord.com/api/webhooks/111222333444555666/FakeDiscordWebhookToken1234"
        }))
        .unwrap();
    let opened = store
        .apply(
            "prompt.open",
            json!({
                "sessionId": session["id"],
                "runId": session["runId"],
                "taskId": task["id"],
                "source": "ask",
                "spec": {
                    "questions": [{
                        "header": "Secret",
                        "question": "Should we expose API_KEY_HUNTER2?",
                        "options": ["Yes", "No"]
                    }]
                }
            }),
        )
        .unwrap();
    let ts = t0.to_string();
    store.test_execute(
        "UPDATE agent_prompts SET created_at=CAST(?1 AS INTEGER) WHERE id=?2",
        &[&ts, opened["id"].as_str().unwrap()],
    );
    assert_eq!(engine.tick_at(t0 + WAIT_DELAY_MS), 1);
    let r2 = stub.requests().pop().unwrap();
    assert_eq!(r2.path, "/api/webhooks/111222333444555666/FakeDiscordWebhookToken1234");
    let body2: Value = serde_json::from_str(&r2.body).unwrap();
    let text2 = body2["content"].as_str().unwrap();
    assert!(text2.contains("Loki") && text2.contains("Fix login button") && text2.contains("answer"), "{text2}");
    assert!(!text2.contains("API_KEY_HUNTER2"), "{text2}");

    // 3) ntfy (uses REAL http://127.0.0.1:<port> through HttpSender::live(), NO origin rewrite!) + project_inputs.
    let live_engine = PhoneEngine::new(
        store.clone(),
        vault.clone(),
        Arc::new(HttpSender::live()),
        Arc::new(|| {}),
        Timing::default(),
    );
    live_engine
        .save(&json!({
            "app": "ntfy",
            "server": stub.origin,
            "topic": "century-local-test",
            "token": "tk_ntfy_local_999"
        }))
        .unwrap();
    let input = store
        .apply(
            "input.create",
            json!({
                "taskId": task["id"],
                "sessionId": session["id"],
                "runId": session["runId"],
                "target": "you",
                "label": "Password is Hunter2PrivateInput?"
            }),
        )
        .unwrap();
    store.test_execute(
        "UPDATE project_inputs SET created_at=CAST(?1 AS INTEGER) WHERE id=?2",
        &[&ts, input["id"].as_str().unwrap()],
    );
    assert_eq!(live_engine.tick_at(t0 + WAIT_DELAY_MS), 1);
    let r3 = stub.requests().pop().unwrap();
    assert_eq!(r3.path, "/century-local-test");
    assert!(r3.headers.iter().any(|(k, v)| k == "authorization" && v == "Bearer tk_ntfy_local_999"));
    assert!(r3.headers.iter().any(|(k, v)| k == "title" && v == "Century"));
    assert!(r3.body.contains("Loki") && r3.body.contains("Fix login button") && r3.body.contains("input"), "{}", r3.body);
    assert!(!r3.body.contains("Hunter2PrivateInput"), "{}", r3.body);

    // send_test works on saved config too.
    let tested = live_engine.send_test(&json!({})).unwrap();
    assert_eq!(tested, json!({"ok": true, "app": "ntfy"}));
}

#[test]
fn waits_two_minutes_respects_human_touch_sends_once_and_skips_answered() {
    let (_dir, _db_path, store, _ws, task, session) = setup_board();
    let stub = StubServer::start(|_| (200, vec![], "ok".into(), None));
    let vault = Arc::new(MemVault::default());
    let engine = PhoneEngine::new(
        store.clone(),
        vault,
        Arc::new(HttpSender::live()),
        Arc::new(|| {}),
        Timing::default(),
    );
    engine
        .save(&json!({"app": "ntfy", "server": stub.origin, "topic": "touch-test"}))
        .unwrap();

    let t0 = 5_000_000i64;
    insert_approval(&store, &session, &task, "req-0", t0);

    // Without `owner_presence` table at all: counts as nobody at this computer -> sends at 2 min.
    assert_eq!(store.phone_notify_last_touch().unwrap(), None);
    assert_eq!(engine.tick_at(t0 + WAIT_DELAY_MS - 1), 0);
    assert_eq!(engine.tick_at(t0 + WAIT_DELAY_MS), 1);
    assert_eq!(stub.requests().len(), 1);

    // Create `owner_presence` table (owned by store/away.rs). Empty table still counts as nobody present.
    store.test_execute(
        "CREATE TABLE owner_presence(id INTEGER PRIMARY KEY CHECK(id=1), last_touch_at INTEGER NOT NULL)",
        &[],
    );
    assert_eq!(store.phone_notify_last_touch().unwrap(), None);
    let t1 = t0 + 200_000;
    insert_approval(&store, &session, &task, "req-1", t1);

    // Under 2 minutes: never sends.
    assert_eq!(engine.tick_at(t1 + WAIT_DELAY_MS - 1), 0);

    // Human touches at t1 + 100s; at t1 + 150s item is >2m old but touch is only 50s ago -> quiet.
    let touch_ts = (t1 + 100_000).to_string();
    store.test_execute(
        "INSERT OR REPLACE INTO owner_presence(id, last_touch_at) VALUES(1, CAST(?1 AS INTEGER))",
        &[&touch_ts],
    );
    assert_eq!(engine.tick_at(t1 + 150_000), 0);

    // 2 minutes after the last touch (leaving the window open does NOT touch) -> sends once!
    assert_eq!(engine.tick_at(t1 + 100_000 + WAIT_DELAY_MS), 1);
    assert_eq!(stub.requests().len(), 2);

    // Later ticks never send the same item again.
    assert_eq!(engine.tick_at(t1 + 500_000), 0);
    assert_eq!(stub.requests().len(), 2);

    // An item answered before 2 minutes elapse is never sent.
    let t2 = t1 + 600_000;
    insert_approval(&store, &session, &task, "req-2", t2);
    store
        .apply(
            "request.resolve",
            json!({"sessionId": session["id"], "runId": session["runId"], "providerKey": "req-2"}),
        )
        .unwrap();
    assert_eq!(engine.tick_at(t2 + WAIT_DELAY_MS + 10_000), 0);
    assert_eq!(stub.requests().len(), 2);

    // External inputs (target != "you") never trigger phone alerts.
    store
        .apply(
            "input.create",
            json!({
                "taskId": task["id"],
                "sessionId": session["id"],
                "runId": session["runId"],
                "target": "External vendor",
                "label": "Waiting on vendor"
            }),
        )
        .unwrap();
    assert_eq!(engine.tick_at(t2 + 900_000), 0);
    assert_eq!(stub.requests().len(), 2);
}

#[test]
fn retries_up_to_three_times_with_increasing_backoff_then_disables_after_five_consecutive_failures() {
    let (_dir, _db_path, store, _ws, task, session) = setup_board();
    let stub = StubServer::start(|_| (500, vec![], "internal error with secret?".into(), None));
    let vault = Arc::new(MemVault::default());
    let changed_hits = Arc::new(AtomicUsize::new(0));
    let changed_bg = changed_hits.clone();
    let engine = PhoneEngine::new(
        store.clone(),
        vault,
        Arc::new(HttpSender::live()),
        Arc::new(move || {
            changed_bg.fetch_add(1, Ordering::Relaxed);
        }),
        Timing::default(),
    );
    engine
        .save(&json!({"app": "ntfy", "server": stub.origin, "topic": "retry-topic", "token": "tk_never_in_reason"}))
        .unwrap();

    let t0 = 20_000_000i64;
    insert_approval(&store, &session, &task, "fail-1", t0);

    // Initial try fails at t = t0 + 120s -> retry #1 scheduled at +10s.
    let mut now = t0 + WAIT_DELAY_MS;
    assert_eq!(engine.tick_at(now), 0);
    assert_eq!(stub.requests().len(), 1);
    assert_eq!(engine.status().unwrap()["consecutiveFailures"], 0);

    // Before +10s: does not retry early.
    assert_eq!(engine.tick_at(now + RETRY_BACKOFFS_MS[0] - 1), 0);
    assert_eq!(stub.requests().len(), 1);

    // Retry #1 at +10s -> retry #2 scheduled at +30s.
    now += RETRY_BACKOFFS_MS[0];
    assert_eq!(engine.tick_at(now), 0);
    assert_eq!(stub.requests().len(), 2);
    assert_eq!(engine.tick_at(now + RETRY_BACKOFFS_MS[1] - 1), 0);
    assert_eq!(stub.requests().len(), 2);

    // Retry #2 at +30s -> retry #3 scheduled at +90s.
    now += RETRY_BACKOFFS_MS[1];
    assert_eq!(engine.tick_at(now), 0);
    assert_eq!(stub.requests().len(), 3);
    assert_eq!(engine.tick_at(now + RETRY_BACKOFFS_MS[2] - 1), 0);
    assert_eq!(stub.requests().len(), 3);

    // Retry #3 at +90s -> exhausts 3 retries (4 total attempts) -> item fails permanently (consecutive = 1).
    now += RETRY_BACKOFFS_MS[2];
    assert_eq!(engine.tick_at(now), 0);
    assert_eq!(stub.requests().len(), 4);
    assert_eq!(engine.status().unwrap()["consecutiveFailures"], 1);
    assert_eq!(engine.status().unwrap()["enabled"], true);

    // Exhaust 4 more consecutive failing items (total 5) -> auto-disables with sanitized reason.
    let before_changed = changed_hits.load(Ordering::Relaxed);
    for idx in 2..=5 {
        let key = format!("fail-{idx}");
        insert_approval(&store, &session, &task, &key, t0);
        engine.tick_at(now);
        for delay in RETRY_BACKOFFS_MS {
            now += delay;
            engine.tick_at(now);
        }
    }

    let st = engine.status().unwrap();
    assert_eq!(st["enabled"], false);
    assert_eq!(st["consecutiveFailures"], 5);
    assert!(st["disabledAt"].as_i64().is_some());
    let reason = st["disabledReason"].as_str().unwrap();
    assert!(reason.contains("500"), "{reason}");
    assert!(!reason.contains("tk_never_in_reason") && !reason.contains("retry-topic"), "{reason}");
    assert!(changed_hits.load(Ordering::Relaxed) > before_changed, "Needs you notified of disable");

    // Snapshot surfaces the disabled reason for Needs you.
    let snap = store.apply("snapshot", json!({})).unwrap();
    assert_eq!(snap["phoneNotify"]["enabled"], false);
    assert_eq!(snap["phoneNotify"]["disabledReason"], reason);

    // A 6th item does not attempt delivery while disabled.
    let calls_at_disable = stub.requests().len();
    insert_approval(&store, &session, &task, "fail-6", t0);
    assert_eq!(engine.tick_at(now + WAIT_DELAY_MS), 0);
    assert_eq!(stub.requests().len(), calls_at_disable);

    // Re-enabling clears disabledReason and resets consecutiveFailures.
    let reenabled = engine.save(&json!({"enabled": true})).unwrap();
    assert_eq!(reenabled["enabled"], true);
    assert_eq!(reenabled["consecutiveFailures"], 0);
    assert!(reenabled["disabledReason"].is_null());
}

#[test]
fn rejects_redirects_enforces_timeout_and_never_leaks_secrets_in_errors() {
    // 1) Redirect (302) is NEVER followed.
    let redirect_stub = StubServer::start(|req| {
        if req.path == "/secret-topic-redir" {
            (
                302,
                vec![("Location", "/followed".into())],
                "moved".into(),
                None,
            )
        } else {
            (200, vec![], "should-not-reach".into(), None)
        }
    });
    let cfg = SecretConfig::Ntfy {
        server: redirect_stub.origin.clone(),
        topic: "secret-topic-redir".into(),
        token: Some("tk_redirect_canary".into()),
    };
    let err = HttpSender::live().send(&cfg, "Century: test").unwrap_err();
    assert!(!err.retryable);
    assert!(err.message.contains("Redirect"), "{err:?}");
    assert!(!err.message.contains("secret-topic-redir") && !err.message.contains("tk_redirect_canary"));
    assert_eq!(redirect_stub.requests().len(), 1, "redirect target must never be requested");

    // 2) Slow server hits request timeout cleanly and leaks no secrets.
    let slow_stub = StubServer::start(|_| (200, vec![], "late".into(), Some(Duration::from_millis(400))));
    let slow_cfg = SecretConfig::Telegram {
        bot_token: "123456789:AAVerySecretTimeoutCanary".into(),
        chat_id: "999111222".into(),
    };
    let sender = HttpSender::with_test_origin(slow_stub.origin.clone(), Duration::from_millis(120));
    let err = sender.send(&slow_cfg, "Century: test").unwrap_err();
    assert!(err.retryable);
    assert!(err.message.contains("Timed out"), "{err:?}");
    assert!(!err.message.contains("AAVerySecretTimeoutCanary") && !err.message.contains("999111222"));
}

#[test]
fn controller_routes_phone_notify_ops_without_touching_real_keyring() {
    let (_dir, db_path, store, _ws, _task, _session) = setup_board();
    let ctrl = crate::controller::Controller::new(store, db_path, Arc::new(|| {})).unwrap();
    let st = ctrl.dispatch("phone.notify.status", json!({})).unwrap();
    assert_eq!(st["configured"], false);
    assert_eq!(st["enabled"], false);
    // Validation rejects non-HTTPS before ever touching the keyring.
    assert!(ctrl
        .dispatch("phone.notify.save", json!({"app": "ntfy", "server": "http://ntfy.sh", "topic": "a"}))
        .is_err());
    ctrl.shutdown();
}

#[test]
fn baseline_skips_preexisting_items_on_save_and_reenable() {
    let (_dir, _db_path, store, _ws, task, session) = setup_board();
    let stub = StubServer::start(|_| (200, vec![], "ok".into(), None));
    let vault = Arc::new(MemVault::default());
    let engine = PhoneEngine::new(
        store.clone(),
        vault,
        Arc::new(HttpSender::live()),
        Arc::new(|| {}),
        Timing::default(),
    );

    let t0 = 30_000_000i64;
    // Item already waiting BEFORE phone notifications are configured/enabled.
    insert_approval(&store, &session, &task, "pre-existing-1", t0);

    // Save config (enabled=true): pre-existing items must be baselined and NOT flooded.
    engine
        .save(&json!({"app": "ntfy", "server": stub.origin, "topic": "baseline-topic"}))
        .unwrap();
    assert_eq!(engine.tick_at(t0 + WAIT_DELAY_MS + 10_000), 0);
    assert_eq!(stub.requests().len(), 0);

    // Changing lang alone does NOT baseline new pending items.
    let t1 = t0 + 200_000;
    insert_approval(&store, &session, &task, "after-save-1", t1);
    let lang_st = engine.save(&json!({"lang": "th"})).unwrap();
    assert_eq!(lang_st["lang"], "th");
    assert_eq!(engine.tick_at(t1 + WAIT_DELAY_MS), 1);
    assert_eq!(stub.requests().len(), 1);

    // Disable, create another waiting item while disabled, then re-enable:
    // the item created while disabled must NOT be flooded on re-enable.
    engine.save(&json!({"enabled": false})).unwrap();
    let t2 = t1 + 300_000;
    insert_approval(&store, &session, &task, "while-disabled-1", t2);
    engine.save(&json!({"enabled": true})).unwrap();
    assert_eq!(engine.tick_at(t2 + WAIT_DELAY_MS + 10_000), 0);
    assert_eq!(stub.requests().len(), 1);

    // A new item created AFTER re-enable DOES send after 2 minutes.
    let t3 = t2 + 300_000;
    insert_approval(&store, &session, &task, "after-reenable-1", t3);
    assert_eq!(engine.tick_at(t3 + WAIT_DELAY_MS), 1);
    assert_eq!(stub.requests().len(), 2);
}

#[test]
fn discord_disables_mentions_and_escapes_markdown_and_links() {
    let (_dir, _db_path, store, ws, _task, _session) = setup_board();
    let card = store
        .apply(
            "task.create",
            json!({
                "workspaceId": ws["id"],
                "title": "@everyone [click](https://evil.test) *bold* _it_ http://a.test www.b.test"
            }),
        )
        .unwrap();
    let session = store
        .apply(
            "session.create",
            json!({
                "workspaceId": ws["id"],
                "name": "Loki_*`agent`",
                "provider": "Codex",
                "mode": "managed",
                "locator": "Codex",
                "taskId": card["id"]
            }),
        )
        .unwrap();
    let stub = StubServer::start(|_| (200, vec![], "ok".into(), None));
    let vault = Arc::new(MemVault::default());
    let sender = Arc::new(HttpSender::with_test_origin(stub.origin.clone(), Duration::from_secs(2)));
    let engine = PhoneEngine::new(store.clone(), vault, sender, Arc::new(|| {}), Timing::default());
    engine
        .save(&json!({
            "app": "discord",
            "webhookUrl": "https://discord.com/api/webhooks/111222333444555666/DiscordEscapeToken12345"
        }))
        .unwrap();

    let t0 = 40_000_000i64;
    insert_approval(&store, &session, &card, "req-discord-safe", t0);
    assert_eq!(engine.tick_at(t0 + WAIT_DELAY_MS), 1);

    let req = stub.requests().pop().unwrap();
    let body: Value = serde_json::from_str(&req.body).unwrap();
    assert_eq!(body["allowed_mentions"], json!({"parse": []}));
    let content = body["content"].as_str().unwrap();
    assert!(content.contains(r"Loki\_\*\`agent\`"), "{content}");
    assert!(content.contains(r"\[click\]\(https://"), "{content}");
    assert!(content.contains("https://\u{200B}evil.test"), "{content}");
    assert!(content.contains("http://\u{200B}a.test"), "{content}");
    assert!(content.contains("www.\u{200B}b.test"), "{content}");
    assert!(content.contains(r"\*bold\* \_it\_"), "{content}");
}

#[test]
fn bilingual_messages_th_and_en_and_context_full_waiting_item() {
    let (_dir, _db_path, store, _ws, task, session) = setup_board();
    let stub = StubServer::start(|_| (200, vec![], "ok".into(), None));
    let vault = Arc::new(MemVault::default());
    let engine = PhoneEngine::new(
        store.clone(),
        vault,
        Arc::new(HttpSender::live()),
        Arc::new(|| {}),
        Timing::default(),
    );

    // Saving lang alone works even before configuring an app, and rejects invalid values.
    assert!(engine.save(&json!({"lang": "jp"})).is_err());
    let pre = engine.save(&json!({"lang": "th"})).unwrap();
    assert_eq!(pre["lang"], "th");
    assert_eq!(pre["configured"], false);

    // Full save without lang defaults to "en".
    let en = engine
        .save(&json!({"app": "ntfy", "server": stub.origin, "topic": "i18n-topic"}))
        .unwrap();
    assert_eq!(en["lang"], "en");
    engine.send_test(&json!({})).unwrap();
    assert_eq!(stub.requests().pop().unwrap().body, "Century: test notification from this computer.");

    // Switch to Thai with `{"lang": "th"}` only, and verify test + all waiting kinds in Thai.
    let th = engine.save(&json!({"lang": "th"})).unwrap();
    assert_eq!(th["lang"], "th");
    assert_eq!(th["configured"], true);
    engine.send_test(&json!({})).unwrap();
    assert_eq!(stub.requests().pop().unwrap().body, "Century: ทดสอบการแจ้งเตือนจากเครื่องนี้");

    let t0 = 50_000_000i64;
    // 1) Approval in Thai.
    insert_approval(&store, &session, &task, "req-th-1", t0);
    assert_eq!(engine.tick_at(t0 + WAIT_DELAY_MS), 1);
    assert_eq!(
        stub.requests().pop().unwrap().body,
        "Century: Loki รอคุณอนุมัติ ที่การ์ด \"Fix login button\""
    );

    // 2) Question in Thai.
    let q = store
        .apply(
            "prompt.open",
            json!({
                "sessionId": session["id"],
                "runId": session["runId"],
                "taskId": task["id"],
                "source": "ask",
                "spec": {"questions": [{"header": "Lang", "question": "Secret question?", "options": ["A", "B"]}]}
            }),
        )
        .unwrap();
    let ts0 = t0.to_string();
    store.test_execute(
        "UPDATE agent_prompts SET created_at=CAST(?1 AS INTEGER) WHERE id=?2",
        &[&ts0, q["id"].as_str().unwrap()],
    );
    assert_eq!(engine.tick_at(t0 + WAIT_DELAY_MS), 1);
    assert_eq!(
        stub.requests().pop().unwrap().body,
        "Century: Loki รอคำตอบจากคุณ ที่การ์ด \"Fix login button\""
    );

    // 3) Context full (`session_context.state='full'`) in Thai — never leaks `reason`.
    store
        .apply(
            "context.state",
            json!({
                "sessionId": session["id"],
                "state": "full",
                "reason": "context limit reached with SECRET_CONTEXT_REASON_999"
            }),
        )
        .unwrap();
    store.test_execute(
        "UPDATE session_context SET state_at=CAST(?1 AS INTEGER) WHERE session_id=?2",
        &[&ts0, session["id"].as_str().unwrap()],
    );
    assert_eq!(engine.tick_at(t0 + WAIT_DELAY_MS - 1), 0);
    assert_eq!(engine.tick_at(t0 + WAIT_DELAY_MS), 1);
    let body = stub.requests().pop().unwrap().body;
    assert_eq!(body, "Century: Loki หยุดเพราะบริบทเต็ม ที่การ์ด \"Fix login button\"");
    assert!(!body.contains("SECRET_CONTEXT_REASON_999"));

    // Same context-full event is never sent twice.
    assert_eq!(engine.tick_at(t0 + WAIT_DELAY_MS + 60_000), 0);

    // Restart clears it; a later context-full event (new state_at) in English sends again.
    store
        .apply("context.state", json!({"sessionId": session["id"], "state": "restarted"}))
        .unwrap();
    engine.save(&json!({"lang": "en"})).unwrap();
    let t1 = t0 + 500_000;
    let ts1 = t1.to_string();
    store
        .apply(
            "context.state",
            json!({"sessionId": session["id"], "state": "full", "reason": "full again"}),
        )
        .unwrap();
    store.test_execute(
        "UPDATE session_context SET state_at=CAST(?1 AS INTEGER) WHERE session_id=?2",
        &[&ts1, session["id"].as_str().unwrap()],
    );
    assert_eq!(engine.tick_at(t1 + WAIT_DELAY_MS), 1);
    assert_eq!(
        stub.requests().pop().unwrap().body,
        "Century: Loki stopped because its context is full on \"Fix login button\"."
    );
}
