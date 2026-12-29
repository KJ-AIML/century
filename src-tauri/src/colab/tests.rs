use super::*;

fn words(s: &str) -> Vec<String> {
    s.split_whitespace().map(str::to_owned).collect()
}

#[test]
fn an_agent_on_colab_has_only_the_agents_commands() {
    for fine in ["", "inbox --after 3", "post T --body x", "share a.md", "status-line"] {
        assert_eq!(allowed(&words(fine), 8), Ok(()), "{fine}");
    }
    for bad in ["workspaces", "sessions", "tasks", "team-import", "team-config", "task-delete T"] {
        assert!(allowed(&words(bad), 0).is_err(), "{bad}");
    }
    assert!(allowed(&words("post T"), 9).is_err());
}

#[test]
fn the_colab_tools_words_are_read() {
    assert_eq!(balance("Current balance: 1,537.18 compute units\nUsage rate: 0.00/hr"), Some(1537.18));
    assert_eq!(balance("Please sign in"), None);
    assert!(lists("[colab] colab-agents (CPU) READY", "colab-agents"));
    assert!(!lists("[colab] colab-agents-2 (CPU) READY", "colab-agents"));
}

#[cfg(unix)]
#[test]
fn board_commands_come_back_through_the_helper_with_the_agents_own_name() {
    use std::os::unix::fs::PermissionsExt;
    let tmp = tempfile::tempdir().unwrap();
    // Stands in for century-board: says who asked and what the files hold.
    let board = tmp.path().join("century-board");
    std::fs::write(&board, "#!/bin/sh\necho \"$CENTURY_SESSION_ID $CENTURY_RUN_ID $1 $2\"\n[ \"$3\" = --file ] && cat \"$4\"\n[ \"$1\" = ask ] && cat\n[ \"$1\" = share ] && [ -d \"$CENTURY_BOARD_GUEST\" ] && echo \"$3 $(basename \"$4\") guest\"\n[ \"$1\" = read ] && { echo no >&2; exit 3; }\nexit 0\n").unwrap();
    std::fs::set_permissions(&board, std::fs::Permissions::from_mode(0o755)).unwrap();
    let bridge = Bridge::start(board, tmp.path().join("b.db"), tmp.path().join("in")).unwrap();
    let token = bridge.admit("me", "r1");
    let helper = tmp.path().join("bin").join("century-board");
    std::fs::create_dir_all(helper.parent().unwrap()).unwrap();
    std::fs::write(&helper, REMOTE.replace("47023", &bridge.port.to_string())).unwrap();
    std::fs::write(tmp.path().join("note.txt"), "from colab").unwrap();
    let call = |token: &str, args: &[&str], input: &[u8]| {
        let mut cmd = Command::new("python3");
        cmd.arg(&helper).args(args).env("CENTURY_BRIDGE_TOKEN", token).current_dir(tmp.path());
        let out = finish(cmd, Some(input), Duration::from_secs(20)).unwrap();
        (out.status.code().unwrap(), String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned())
    };
    assert_eq!(call(&token, &["post", "T", "--file", "note.txt"], b"").1, "me r1 post T\nfrom colab");
    assert_eq!(call(&token, &["ask", "--stdin"], b"typed").1, "me r1 ask --stdin\ntyped");
    assert_eq!(call(&token, &["share", "--as", "out.md", "note.txt"], b"").1, "me r1 share --as\nout.md note.txt guest\n");
    let (code, _, err) = call(&token, &["read", "x"], b"");
    assert_eq!((code, err.as_str()), (3, "no\n"));
    assert!(call(&token, &["sessions"], b"").2.contains("not available on a Colab computer"));
    assert!(call("wrong", &["inbox"], b"").2.contains("no longer connected"));
    assert_eq!(std::fs::read_dir(tmp.path().join("in")).unwrap().count(), 0, "sent files do not stay");
    assert_eq!(bridge.seen("me").map(|s| s.0), Some(false));
    // A new run: the old token is over.
    let next = bridge.admit("me", "r2");
    assert!(call(&token, &["inbox"], b"").2.contains("no longer connected"));
    // Moved away or stopped: so is the new one, and only that agent's.
    let other = bridge.admit("other", "r1");
    bridge.revoke("me");
    assert!(call(&next, &["inbox"], b"").2.contains("no longer connected"));
    assert!(call(&other, &["inbox"], b"").1.starts_with("other r1"));
}

/// The real thing, on the owner's Colab account: `cargo test -- --ignored live_colab`. Uses a CPU
/// machine for a few minutes (about 0.08 compute units an hour) and always stops it.
#[cfg(unix)]
#[test]
#[ignore = "starts a real Colab machine on the signed-in account"]
fn live_colab_connects_reaches_the_board_and_serves_a_model() {
    let cli = Cli::find().unwrap();
    println!("units {:?}", cli.units());
    let name = "century-test";
    cli.start(name, "cpu").unwrap();
    struct Stop(Cli);
    impl Drop for Stop {
        fn drop(&mut self) {
            println!("stop {:?} still running {:?}", self.0.stop("century-test"), self.0.is_running("century-test"));
        }
    }
    let cli = Stop(cli);
    let tmp = tempfile::tempdir().unwrap();
    // The folder has a space in it, like the app's own.
    let dir = tmp.path().join("app data");
    let board = tmp.path().join("century-board");
    std::fs::write(&board, "#!/bin/sh\necho \"$CENTURY_SESSION_ID asked $1\"\n").unwrap();
    std::fs::set_permissions(&board, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let bridge = Bridge::start(board, tmp.path().join("b.db"), tmp.path().join("in")).unwrap();
    let token = bridge.admit("me", "r");
    let port = free_port().unwrap();
    for round in 0..2 {
        let t = Instant::now();
        let mut link = Link::open(&cli.0, &dir, name, bridge.port, port).unwrap();
        println!("round {round} connected in {:?}", t.elapsed());
        assert!(link.is_up());
        let shell = link.shell();
        assert_eq!(shell.run(&format!("CENTURY_BRIDGE_TOKEN={token} {HOME}/bin/century-board inbox"), None, 30).unwrap(), "me asked inbox");
        assert!(shell.run("command -v npm python3 git", None, 20).unwrap().contains("npm"));
        let many: Vec<_> = (0..4).map(|i| { let s = shell.clone(); std::thread::spawn(move || s.run(&format!("sleep 2; echo {i}"), None, 30)) }).collect();
        assert!(many.into_iter().all(|t| t.join().unwrap().is_ok()));
        if round == 1 {
            let t = Instant::now();
            shell.helper("model qwen3:0.6b", None, 600).unwrap();
            println!("model ready in {:?}", t.elapsed());
            let before = shell.helper("busy", None, 20).unwrap();
            let mut cmd = Command::new("curl");
            cmd.args(["-s", "-m", "90", "-H", "content-type: application/json", "-d", r#"{"model":"qwen3:0.6b","max_tokens":20,"messages":[{"role":"user","content":"hi"}]}"#, &format!("http://localhost:{port}/v1/messages")]);
            let out = String::from_utf8(finish(cmd, None, Duration::from_secs(100)).unwrap().stdout).unwrap();
            assert!(out.contains("\"type\":\"message\""), "{out}");
            assert_ne!(shell.helper("busy", None, 20).unwrap(), before);
        }
    }
}

/// A machine gives itself back when its time is up and nobody is connected: `cargo test -- --ignored live_colab_ends`.
#[cfg(unix)]
#[test]
#[ignore = "starts a real Colab machine on the signed-in account"]
fn live_colab_ends_itself_after_its_time() {
    const NAME: &str = "century-test-ends";
    struct Stop(Cli);
    impl Drop for Stop {
        fn drop(&mut self) {
            println!("stop {:?} still running {:?}", self.0.stop(NAME), self.0.is_running(NAME));
        }
    }
    let cli = Stop(Cli::find().unwrap());
    cli.0.start(NAME, "cpu").unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let link = Link::open(&cli.0, tmp.path(), NAME, free_port().unwrap(), 0).unwrap();
    let shell = link.shell();
    let watchers = "pgrep -fc 'century/ends-a[t]' || true";
    shell.helper("ends 3600", None, 60).unwrap();
    assert_eq!(shell.run(watchers, None, 30).unwrap(), "1");
    // Connected again: the same watcher, a new time.
    shell.helper("ends 60", None, 60).unwrap();
    assert_eq!(shell.run(watchers, None, 30).unwrap(), "1");
    drop(link);
    let t = Instant::now();
    std::thread::sleep(Duration::from_secs(20));
    assert!(cli.0.is_running(NAME).unwrap(), "not before its time");
    while cli.0.is_running(NAME).unwrap() {
        assert!(t.elapsed() < Duration::from_secs(300), "it is still on");
        std::thread::sleep(Duration::from_secs(5));
    }
    println!("gone after {:?}", t.elapsed());
}

/// The whole trip of an agent's work on a real machine, with a throwaway repository and a script in
/// place of the agent, so no key goes there: `cargo test -- --ignored live_colab_carries`.
#[cfg(unix)]
#[test]
#[ignore = "starts a real Colab machine on the signed-in account"]
fn live_colab_carries_code_there_and_work_back() {
    const NAME: &str = "century-test-git";
    struct Stop(Cli);
    impl Drop for Stop {
        fn drop(&mut self) {
            println!("stop {:?} still running {:?}", self.0.stop(NAME), self.0.is_running(NAME));
        }
    }
    let cli = Stop(Cli::find().unwrap());
    cli.0.start(NAME, "cpu").unwrap();
    let tmp = tempfile::tempdir().unwrap();
    let board = tmp.path().join("century-board");
    std::fs::write(&board, "#!/bin/sh\necho \"$CENTURY_SESSION_ID asked $1\"\n").unwrap();
    std::fs::set_permissions(&board, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let bridge = Bridge::start(board, tmp.path().join("b.db"), tmp.path().join("in")).unwrap();
    let link = Link::open(&cli.0, &tmp.path().join("app data"), NAME, bridge.port, free_port().unwrap()).unwrap();
    let shell = link.shell();

    let repo = tmp.path().join("my project");
    std::fs::create_dir(&repo).unwrap();
    let here = |args: &[&str]| {
        let mut cmd = Command::new("git");
        cmd.arg("-C").arg(&repo).args(["-c", "user.name=t", "-c", "user.email=t@t"]).args(args);
        let out = finish(cmd, None, Duration::from_secs(30)).unwrap();
        assert!(out.status.success(), "{args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    };
    here(&["init", "-q", "-b", "main"]);
    std::fs::write(repo.join("a"), "one\n").unwrap();
    here(&["add", "."]);
    here(&["commit", "-qm", "one"]);
    let start = here(&["rev-parse", "HEAD"]);

    // As `colab_code`, `start_on_colab` and `colab_save` do it.
    let url = repo_url("s1");
    shell.run(&format!("git init -q --bare {HOME}/repos/s1.git"), None, 30).unwrap();
    shell.git(&repo, &["push", "-q", "--no-verify", "-f", &url, &format!("{start}:refs/heads/start")], 300).unwrap();
    let work = "cat a; echo two > b; git add b; git commit -qm two; echo three > c; century-board inbox";
    let spec = json!({"provider": "Claude", "tree": "/content/s1", "branch": "colab/rex", "gitName": "Rex", "gitEmail": "r@x",
        "files": {}, "args": ["sh", "-ec", work], "env": {"CENTURY_BRIDGE_TOKEN": bridge.admit("s1", "r")}}).to_string();
    shell.helper("agent s1", Some(spec.as_bytes()), 300).unwrap();
    assert_eq!(shell.helper("run s1", None, 60).unwrap(), "one\ns1 asked inbox");
    assert_eq!(shell.helper("save s1 /content/s1", None, 180).unwrap(), "unfinished");
    shell.git(&repo, &["fetch", "-q", "--no-tags", "--no-write-fetch-head", &url, "+refs/heads/saved:refs/century/colab/s1"], 300).unwrap();
    assert_eq!(here(&["log", "--reverse", "--format=%an %s", "refs/century/colab/s1"]), "t one\nRex two\nRex Century: work in progress on the Colab computer");
    assert_eq!(here(&["show", "refs/century/colab/s1:c"]), "three");
    // Nothing the owner has open here moved.
    assert_eq!((here(&["rev-parse", "HEAD"]), here(&["status", "--porcelain"])), (start, String::new()));

    // The agents' tools install and start there.
    let t = Instant::now();
    shell.run("npm i -g --silent @anthropic-ai/claude-code @openai/codex opencode-ai", None, 600).unwrap();
    println!("tools in {:?}: {}", t.elapsed(), shell.run("claude --version; codex --version; opencode --version", None, 60).unwrap());
}

#[cfg(unix)]
#[test]
fn an_agents_folder_is_prepared_once_and_saved_without_touching_its_own_work() {
    let tmp = tempfile::tempdir().unwrap();
    let root = tmp.path().canonicalize().unwrap();
    let home = root.join("home");
    let helper = root.join("century-remote.py");
    std::fs::write(&helper, REMOTE.replace("/root/.century", home.to_str().unwrap()).replace("/root/", &format!("{}/", root.display())).replace("/content", root.to_str().unwrap())).unwrap();
    let sh = |script: &str, input: &str| {
        let mut cmd = Command::new("sh");
        cmd.args(["-ec", script]).current_dir(&root).env("GIT_CONFIG_GLOBAL", "/dev/null").env("H", &helper);
        let out = finish(cmd, Some(input.as_bytes()), Duration::from_secs(30)).unwrap();
        assert!(out.status.success(), "{script}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    };
    sh("git init -q -b start p; cd p; git config user.name t; git config user.email t@t; echo one > a; echo skip > .gitignore; git add .; git commit -qm one; mkdir -p ../home/repos; git clone -q --bare . ../home/repos/s1.git", "");
    let tree = root.join("rex");
    let spec = json!({"provider": "Claude", "tree": tree, "branch": "colab/rex", "gitName": "KJ", "gitEmail": "k@x", "args": ["true"],
        "files": {"system-prompt.md": "hello"}, "env": {"ANTHROPIC_API_KEY": "made-up-key-0123456789abcdef"}}).to_string();
    sh("python3 $H agent s1", &spec);
    assert_eq!(sh("cat home/agents/s1/system-prompt.md; git -C rex branch --show-current", ""), "hellocolab/rex");
    assert!(sh("cat .claude.json", "").contains("56789abcdef"));
    assert!(!sh("cat .claude.json; cat home/agents/s1/system-prompt.md", "").contains("made-up-key"), "only its end is kept");
    // Work it has not committed, a file git ignores, and something half staged.
    sh("cd rex; echo two > b; echo x > skip; echo three > a; git add a; echo four > a", "");
    let before = sh("git -C rex status --porcelain; git -C rex rev-parse HEAD", "");
    assert_eq!(sh("python3 $H save s1 $PWD/rex", ""), "unfinished");
    assert_eq!(sh("git -C rex status --porcelain; git -C rex rev-parse HEAD", ""), before);
    assert_eq!(sh("cd home/repos/s1.git; git show saved:a; git show saved:b; git ls-tree --name-only saved | tr '\\n' ' '", ""), "four\ntwo\n.gitignore a b");
    // Started again: its folder is as it left it.
    sh("python3 $H agent s1", &spec);
    assert_eq!(sh("cat rex/a", ""), "four");
    // The key is gone from the disk the moment the agent runs.
    sh("python3 $H run s1; [ ! -e home/agents/s1/run.json ]", "");
    // Codex signs in first, and stays out of a shared background server when it can.
    sh("mkdir -p home/bin; printf '#!/bin/sh\\ncase \"$1\" in login) cat >/dev/null; exit ${LOGIN:-0};; --help) echo \"$FLAG\";; *) echo \"ran $*\";; esac\\n' > home/bin/codex; chmod +x home/bin/codex", "");
    let codex = json!({"provider": "Codex", "tree": tree, "branch": "colab/rex", "gitName": "KJ", "gitEmail": "k@x", "args": ["codex", "go"],
        "files": {}, "env": {"OPENAI_API_KEY": "made-up"}}).to_string();
    let start = |env: &str| sh(&format!("python3 $H agent s1; {env} python3 $H run s1 2>&1 || true"), &codex);
    assert_eq!(start("FLAG=--no-daemon"), "ran --no-daemon go");
    assert_eq!(start("FLAG="), "ran go");
    assert!(start("LOGIN=1").starts_with("Codex could not save its sign-in"));
    // Moved away: no key or setting stays, and coming back starts from its branch again.
    sh("python3 $H leave s1 $PWD/rex; [ ! -e home/agents/s1 ]; [ ! -e rex ]; [ -d rex.old ]; python3 $H leave s1 $PWD/rex", "");
    sh("python3 $H agent s1", &spec);
    assert_eq!(sh("cat rex/a", ""), "one");
}

/// An agent on this device uses the real thing through `century-board computer`, with a board of its
/// own: `cargo build --bin century-board && SHOTS=folder cargo test -- --ignored live_colab_screen --nocapture`.
#[cfg(unix)]
#[test]
#[ignore = "starts a real Colab machine on the signed-in account"]
fn live_colab_screen_is_used_by_an_agent_here() {
    const NAME: &str = "century-test-screen";
    struct Stop(Cli);
    impl Drop for Stop {
        fn drop(&mut self) {
            println!("stop {:?} still running {:?}", self.0.stop(NAME), self.0.is_running(NAME));
        }
    }
    let tmp = tempfile::tempdir().unwrap();
    let db = tmp.path().join("t.db");
    let store = crate::store::Store::open(&db).unwrap();
    let ws = store.apply("workspace.create", json!({"name": "W", "path": tmp.path()})).unwrap()["id"].clone();
    let agent = |name: &str| store.apply("session.create", json!({"workspaceId": ws, "name": name, "provider": "Claude", "mode": "linked", "locator": name})).unwrap()["id"].as_str().unwrap().to_owned();
    let (rex, max) = (agent("Rex"), agent("Max"));
    store.apply("colab.add", json!({"name": NAME, "use": "desk", "machine": "cpu", "limitMinutes": 60})).unwrap();
    let exe = Path::new(env!("CARGO_MANIFEST_DIR")).join("target/debug/century-board");
    let shots = std::env::var_os("SHOTS").map(PathBuf::from);
    let call = |who: &str, args: &[&str]| -> Result<String, String> {
        let t = Instant::now();
        let mut cmd = Command::new(&exe);
        crate::agent_env::clean(&mut cmd).arg("computer").args(args).current_dir(tmp.path()).env("CENTURY_BOARD_DB", &db).env("CENTURY_DB", &db).env("CENTURY_SESSION_ID", who);
        let out = finish(cmd, None, Duration::from_secs(200)).unwrap();
        let text = String::from_utf8_lossy(if out.status.success() { &out.stdout } else { &out.stderr }).trim().to_owned();
        println!("--- {args:?} {:?}\n{text}", t.elapsed());
        if out.status.success() { Ok(text) } else { Err(text) }
    };
    let see = |name: &str, args: &[&str]| {
        let text = call(&rex, args).unwrap();
        let path = text.split("Open this picture: ").nth(1).unwrap();
        assert!(std::fs::read(path).unwrap().starts_with(b"\x89PNG"));
        if let Some(to) = &shots {
            std::fs::copy(path, to.join(format!("{name}.png"))).unwrap();
        }
    };
    assert!(call(&rex, &["screenshot"]).unwrap_err().contains("not connected"));

    let cli = Stop(Cli::find().unwrap());
    cli.0.start(NAME, "cpu").unwrap();
    let link = Link::open(&cli.0, &tmp.path().join("colab"), NAME, free_port().unwrap(), 0).unwrap();
    link.shell().helper("ends 3600", None, 60).unwrap();
    let t = Instant::now();
    computer::prepare(&link.shell()).unwrap();
    println!("desktop ready in {:?}", t.elapsed());
    let t = Instant::now();
    computer::prepare(&link.shell()).unwrap();
    println!("again in {:?}", t.elapsed());

    assert!(call(&rex, &["list"]).unwrap().contains("\"ready\": true"));
    let ran = call(&rex, &["run", "whoami; pwd; ls /root 2>&1; sudo id -u; exit 3"]).unwrap();
    assert!(ran.starts_with("desk\n/home/desk\nls: cannot open") && ran.contains("\n0\n") && ran.ends_with("exit code 3]"), "{ran}");
    let long = call(&rex, &["run", "--wait", "1", "echo start; sleep 300"]).unwrap();
    assert!(long.starts_with("start\n") && long.contains("still running"));
    assert!(computer::busy(&link.shell()));
    let id = &long[long.find("j-").unwrap()..][..10];
    assert!(call(&rex, &["stop-job", id]).unwrap().contains("was stopped"));
    assert!(!computer::busy(&link.shell()));

    // A page that says what really arrived in it.
    std::fs::write(tmp.path().join("page.py"), r#"
import http.server, urllib.parse
class H(http.server.BaseHTTPRequestHandler):
    def do_GET(s):
        for q in urllib.parse.parse_qs(urllib.parse.urlparse(s.path).query).get("q", []):
            print("GOT", q, flush=True)
        s.send_response(200); s.send_header("Content-Type", "text/html; charset=utf-8"); s.end_headers()
        s.wfile.write(b"<title>Century test</title><form><input name=q autofocus style='font:24px sans-serif;width:900px'></form><div style='height:3000px;background:linear-gradient(red,blue)'></div>")
    def log_message(s, *a): pass
http.server.HTTPServer(("127.0.0.1", 8123), H).serve_forever()
"#).unwrap();
    call(&rex, &["send", "page.py", "--to", "web/"]).unwrap();
    let page = call(&rex, &["run", "--wait", "1", "--in", "web", "python3 page.py"]).unwrap();
    let page = &page[page.find("j-").unwrap()..][..10];
    see("1-desktop", &["screenshot"]);
    see("2-address", &["key", "ctrl+l"]);
    see("3-typed", &["type", "http://127.0.0.1:8123/"]);
    see("4-page", &["key", "enter"]);
    let text = "สวัสดีครับ กี่น้ำ สสสส ษส ภาษาไทย ๑๒ ฿ -- \"quoted\" bB";
    for n in 5..8 {
        see(&format!("{n}-text"), &["type", text]);
        see(&format!("{n}-sent"), &["key", "enter"]);
    }
    assert_eq!(call(&rex, &["job", page]).unwrap().matches(&format!("GOT {text}\n")).count(), 3);
    see("8-scrolled", &["scroll", "640", "500", "down"]);
    see("9-menu", &["click", "640", "500", "--button", "right"]);
    see("9-terminal", &["click", "95", "780"]);
    assert!(call(&max, &["click", "1", "1"]).unwrap_err().starts_with("Rex is using the screen"));
    call(&max, &["run", "echo fine"]).unwrap();
    // The owner watches the same screen, takes it, types there and gives it back.
    let t = Instant::now();
    let live = live::Live::open(&link.shell()).unwrap();
    let keep_jpg = |name: &str, seen: &Value| {
        let jpg = STANDARD.decode(seen["jpg"].as_str().unwrap()).unwrap();
        assert!(jpg.starts_with(b"\xff\xd8"));
        println!("{name}: {} KB", jpg.len() / 1024);
        if let Some(to) = &shots {
            std::fs::write(to.join(format!("{name}.jpg")), jpg).unwrap();
        }
    };
    let first = live.look(0, Duration::from_secs(20));
    keep_jpg("live-1", &first);
    println!("first picture after {:?}", t.elapsed());
    let owner = |what: &str| store.apply("colab.screen-owner", json!({"name": NAME, "do": what})).unwrap();
    assert_eq!(owner("take"), true);
    assert!(call(&rex, &["click", "1", "1"]).unwrap_err().starts_with("The owner is using the screen"));
    let mut n = first["n"].as_u64().unwrap();
    live.tell(&[json!({"fast": true}), json!({"do": "key", "keys": "esc"}), json!({"do": "click", "x": 1100, "y": 300})]).unwrap();
    std::thread::sleep(Duration::from_secs(2));
    n = live.look(0, Duration::from_secs(1))["n"].as_u64().unwrap().max(n);
    // A page only the owner opens: from the first key to the picture that shows it.
    for (step, acts) in [("live-2-address", json!([{"do": "key", "keys": "ctrl+l"}])), ("live-3-typed", json!([{"do": "type", "text": "http://127.0.0.1:8123/?q=owner"}, {"do": "key", "keys": "enter"}]))] {
        let t = Instant::now();
        live.tell(live::allowed(&acts).unwrap()).unwrap();
        let seen = live.look(n, Duration::from_secs(10));
        println!("{step}: a new picture after {:?}", t.elapsed());
        assert!(seen["n"].as_u64().unwrap() > n, "{step}");
        std::thread::sleep(Duration::from_secs(2));
        let seen = live.look(0, Duration::from_secs(1));
        n = seen["n"].as_u64().unwrap();
        keep_jpg(step, &seen);
    }
    assert!(call(&rex, &["job", page]).unwrap().contains("GOT owner\n"));
    live.tell(&[json!({"do": "click", "x": 5000, "y": 1})]).unwrap();
    let mut said = live.look(u64::MAX, Duration::from_secs(5));
    for _ in 0..5 {
        if said["problem"] != "" { break }
        said = live.look(u64::MAX, Duration::from_secs(5));
    }
    assert!(said["problem"].as_str().unwrap().contains("1280 by 800"), "{}", said["problem"]);
    assert_eq!(owner("give"), true);
    call(&rex, &["move", "10", "10"]).unwrap();
    // Its files, as the owner's window lists, brings and carries them.
    let listed = computer::ask(&link.shell(), &json!({"do": "names", "path": "~"}), 40).unwrap();
    println!("{listed}");
    assert!(listed["files"].as_array().unwrap().iter().any(|f| f["name"] == "web" && f["folder"] == true));
    std::fs::write(tmp.path().join("ไฟล์ 1.txt"), "hello").unwrap();
    computer::carry(&link.shell(), &tmp.path().join("ไฟล์ 1.txt"), "/home/desk/web/ไฟล์ 1.txt").unwrap();
    computer::bring(&link.shell(), "/home/desk/web/ไฟล์ 1.txt", &tmp.path().join("again.txt")).unwrap();
    assert_eq!(std::fs::read(tmp.path().join("again.txt")).unwrap(), b"hello");
    assert!(computer::ask(&link.shell(), &json!({"do": "names", "path": "/root"}), 40).is_err());
    drop(live);
    std::thread::sleep(Duration::from_secs(3));
    assert_eq!(link.shell().run("pgrep -fc 'screen.py [l]ive' || true", None, 30).unwrap(), "0", "nothing keeps running for a window that is gone");
    call(&rex, &["fetch", "web/page.py", "--out", "back.py"]).unwrap();
    assert_eq!(std::fs::read(tmp.path().join("back.py")).unwrap(), std::fs::read(tmp.path().join("page.py")).unwrap());
    assert!(call(&rex, &["fetch", "web/page.py", "--out", "back.py"]).is_err(), "a file that is there stays");
    assert!(call(&rex, &["fetch", "/root/.century/ssh/host"]).is_err());
    println!("{}", link.shell().run(&format!("tail -5 /opt/century-desktop/desktop.log; free -m | head -2; ls -la {HOME}"), None, 30).unwrap());
    drop(link);
    assert!(call(&rex, &["run", "true"]).unwrap_err().contains("not connected"));
}
