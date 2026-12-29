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

#[test]
fn a_vms_address_and_host_key_are_checked() {
    assert_eq!(address("agent@vm.example.com").unwrap(), ("agent", "vm.example.com"));
    assert!(address("deploy-1@10.0.0.4").is_ok());
    for bad in ["", "vm", "@vm", "a@", "-oProxyCommand=x@vm", "a@-oProxyCommand=x", "a b@vm", "a@vm;id", "a@vm\nProxyCommand x", "a@b@c", "a@$(id)", "a@vm:22"] {
        assert!(address(bad).is_err(), "{bad:?}");
    }
    let print = |line: &str| Ok(if line.contains("AAAAed") { "SHA256:abc".to_owned() } else { "SHA256:other".into() });
    let shown = "# vm:22 SSH-2.0\nvm ssh-rsa AAAArsa\nvm ssh-ed25519 AAAAed\n";
    assert_eq!(judged(shown, "", print).unwrap(), Known::New("ssh-ed25519 AAAAed".into(), "SHA256:abc".into()));
    // Any key this device knows for that address will do, hashed or not.
    assert_eq!(judged(shown, "# Host vm found: line 3\n|1|x=|y= ssh-rsa AAAArsa\n", print).unwrap(), Known::Yes("ssh-rsa AAAArsa".into()));
    assert!(judged(shown, "vm ssh-ed25519 AAAAold\n", print).unwrap_err().contains("different key"));
    assert!(judged("", "", print).unwrap_err().contains("Nothing answers"));
    // A revoked key is refused, also beside a line that trusts it; another one's says nothing here.
    assert!(judged(shown, "vm ssh-ed25519 AAAAed\n@revoked * ssh-ed25519 AAAAed\n", print).unwrap_err().contains("revoked"));
    assert!(matches!(judged(shown, "@revoked * ssh-ed25519 AAAAold\n", print).unwrap(), Known::New(..)));
    // An authority's key is not the computer's own, even when the computer shows the same one.
    assert!(judged(shown, "@cert-authority *.vm ssh-ed25519 AAAAed\n", print).unwrap_err().contains("certificate authority"));
    assert!(matches!(judged(shown, "@cert-authority *.vm ssh-ed25519 AAAAca\nvm ssh-rsa AAAArsa\n", print).unwrap(), Known::Yes(_)));
    assert!(judged(shown, "", |_| Ok(String::new())).is_err());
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
    std::fs::write(&helper, REMOTE).unwrap();
    std::fs::create_dir_all(tmp.path().join(".century")).unwrap();
    std::fs::write(tmp.path().join(".century/board-port"), bridge.port.to_string()).unwrap();
    std::fs::write(tmp.path().join("note.txt"), "from colab").unwrap();
    let call = |token: &str, args: &[&str], input: &[u8]| {
        let mut cmd = Command::new("python3");
        cmd.arg(&helper).args(args).env("CENTURY_BRIDGE_TOKEN", token).env("HOME", tmp.path()).current_dir(tmp.path());
        let out = finish(cmd, Some(input), Duration::from_secs(20)).unwrap();
        (out.status.code().unwrap(), String::from_utf8_lossy(&out.stdout).into_owned(), String::from_utf8_lossy(&out.stderr).into_owned())
    };
    assert_eq!(call(&token, &["post", "T", "--file", "note.txt"], b"").1, "me r1 post T\nfrom colab");
    assert_eq!(call(&token, &["ask", "--stdin"], b"typed").1, "me r1 ask --stdin\ntyped");
    assert_eq!(call(&token, &["share", "--as", "out.md", "note.txt"], b"").1, "me r1 share --as\nout.md note.txt guest\n");
    let (code, _, err) = call(&token, &["read", "x"], b"");
    assert_eq!((code, err.as_str()), (3, "no\n"));
    assert!(call(&token, &["sessions"], b"").2.contains("not available on another computer"));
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
    let _cli = Stop(cli);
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
        let mut link = Link::open(&Via::Colab(Cli::find().unwrap()), &dir, name, bridge.port, port).unwrap();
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
    let link = Link::open(&Via::Colab(Cli::find().unwrap()), tmp.path(), NAME, free_port().unwrap(), 0).unwrap();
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
    let link = Link::open(&Via::Colab(Cli::find().unwrap()), &tmp.path().join("app data"), NAME, bridge.port, free_port().unwrap()).unwrap();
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
    let helper = root.join("century-remote.py");
    std::fs::write(&helper, REMOTE).unwrap();
    let sh = |script: &str, input: &str| {
        let mut cmd = Command::new("sh");
        cmd.args(["-ec", script]).current_dir(&root).env("GIT_CONFIG_GLOBAL", "/dev/null").env("H", &helper).env("HOME", &root); // Never the real home folder.
        let out = finish(cmd, Some(input.as_bytes()), Duration::from_secs(30)).unwrap();
        assert!(out.status.success(), "{script}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    };
    sh("git init -q -b start p; cd p; git config user.name t; git config user.email t@t; echo one > a; echo skip > .gitignore; git add .; git commit -qm one; mkdir -p ../.century/repos; git clone -q --bare . ../.century/repos/s1.git", "");
    let tree = root.join("rex");
    let spec = json!({"provider": "Claude", "tree": tree, "branch": "colab/rex", "gitName": "KJ", "gitEmail": "k@x", "args": ["true"],
        "files": {"system-prompt.md": "hello"}, "env": {"ANTHROPIC_API_KEY": "made-up-key-0123456789abcdef"}}).to_string();
    sh("python3 $H agent s1", &spec);
    assert_eq!(sh("cat .century/agents/s1/system-prompt.md; git -C rex branch --show-current", ""), "hellocolab/rex");
    assert!(sh("cat .claude.json", "").contains("56789abcdef"));
    assert!(!sh("cat .claude.json; cat .century/agents/s1/system-prompt.md", "").contains("made-up-key"), "only its end is kept");
    // Work it has not committed, a file git ignores, and something half staged.
    sh("cd rex; echo two > b; echo x > skip; echo three > a; git add a; echo four > a", "");
    let before = sh("git -C rex status --porcelain; git -C rex rev-parse HEAD", "");
    assert_eq!(sh("python3 $H save s1 $PWD/rex", ""), "unfinished");
    assert_eq!(sh("git -C rex status --porcelain; git -C rex rev-parse HEAD", ""), before);
    assert_eq!(sh("cd .century/repos/s1.git; git show saved:a; git show saved:b; git ls-tree --name-only saved | tr '\\n' ' '", ""), "four\ntwo\n.gitignore a b");
    // Started again: its folder is as it left it.
    sh("python3 $H agent s1", &spec);
    assert_eq!(sh("cat rex/a", ""), "four");
    // The key is gone from the disk the moment the agent runs.
    sh("python3 $H run s1; [ ! -e .century/agents/s1/run.json ]", "");
    // Codex signs in first, and stays out of a shared background server when it can.
    sh("mkdir -p .century/bin; printf '#!/bin/sh\\ncase \"$1\" in login) cat >/dev/null; exit ${LOGIN:-0};; --help) echo \"$FLAG\";; *) echo \"ran $*\";; esac\\n' > .century/bin/codex; chmod +x .century/bin/codex", "");
    let codex = json!({"provider": "Codex", "tree": tree, "branch": "colab/rex", "gitName": "KJ", "gitEmail": "k@x", "args": ["codex", "go"],
        "files": {}, "env": {"OPENAI_API_KEY": "made-up"}}).to_string();
    let start = |env: &str| sh(&format!("python3 $H agent s1; {env} python3 $H run s1 2>&1 || true"), &codex);
    assert_eq!(start("FLAG=--no-daemon"), "ran --no-daemon go");
    assert_eq!(start("FLAG="), "ran go");
    assert!(start("LOGIN=1").starts_with("Codex could not save its sign-in"));
    // Moved away: no key or setting stays, and coming back starts from its branch again.
    sh("python3 $H leave s1 $PWD/rex; [ ! -e .century/agents/s1 ]; [ ! -e rex ]; [ -d rex.old ]; python3 $H leave s1 $PWD/rex", "");
    // The whole computer is left: also what an agent that moved away earlier had there. A key that
    // can't be removed is said, never passed over.
    sh("mkdir -p .century/codex/s9 .century/agents/s9 .century/repos; echo key > .century/codex/s9/auth.json; python3 $H forget; [ ! -e .century/codex ]; [ ! -e .century/agents ]; [ -d .century/repos ]; python3 $H forget", "");
    sh("mkdir -p .century/codex/s9; echo key > .century/codex/s9/auth.json; chmod 500 .century/codex/s9; if python3 $H forget 2>why; then exit 1; fi; grep -q 'could not be removed' why; chmod 700 .century/codex/s9; python3 $H forget", "");
    sh("python3 $H agent s1", &spec);
    assert_eq!(sh("cat rex/a", ""), "one");
}

/// The owner's own VM, played by a Colab machine: an ordinary account on a plain Ubuntu, reached over
/// its own SSH server. With `SHOTS`, pictures go there.
#[cfg(unix)]
#[test]
#[ignore = "starts a real Colab machine on the signed-in account"]
fn live_colab_plays_the_owners_vm() {
    const NAME: &str = "century-test-vm";
    struct Stop(Cli);
    impl Drop for Stop {
        fn drop(&mut self) {
            println!("stop {:?} still running {:?}", self.0.stop(NAME), self.0.is_running(NAME));
        }
    }
    let tmp = tempfile::tempdir().unwrap();
    let dir = tmp.path().join("c");
    let cli = Stop(Cli::find().unwrap());
    cli.0.start(NAME, "cpu").unwrap();
    let outer = Link::open(&Via::Colab(Cli::find().unwrap()), &dir, NAME, free_port().unwrap(), 0).unwrap();
    outer.shell().helper("ends 2400", None, 60).unwrap();
    let key = tmp.path().join("id");
    assert!(Command::new("ssh-keygen").args(["-q", "-t", "ed25519", "-N", "", "-f"]).arg(&key).status().unwrap().success());
    let public = std::fs::read_to_string(tmp.path().join("id.pub")).unwrap();
    outer.shell().run(&format!("useradd -m -s /bin/bash desk && usermod -p '*' desk && echo 'desk ALL=(ALL) NOPASSWD: /usr/bin/apt-get' > /etc/sudoers.d/vm && install -d -m 700 -o desk /home/desk/.ssh \
        && echo '{}' > /home/desk/.ssh/authorized_keys && chown desk /home/desk/.ssh/authorized_keys && which sudo git python3 >&2; mkdir -p /run/sshd; ssh-keygen -A >/dev/null; /usr/sbin/sshd -f /dev/null -o ListenAddress=127.0.0.1 -o Port=2222 -o PasswordAuthentication=no", public.trim()), None, 200).unwrap();
    let port = free_port().unwrap();
    let mut forward = Command::new("ssh").arg("-F").arg(dir.join(format!("{NAME}.conf"))).args(["-N", "-L", &format!("127.0.0.1:{port}:127.0.0.1:2222"), HOST]).spawn().unwrap();
    std::thread::sleep(Duration::from_secs(5));

    // Never seen before: its fingerprint first.
    let Known::New(host_key, print) = host_key("127.0.0.1", port).unwrap() else { panic!("known already") };
    println!("{print}");
    let via = |key: &Path| Via::Vm { address: "desk@127.0.0.1".into(), port, key: key.to_string_lossy().into_owned() };
    trust(&dir, "vm", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA").unwrap();
    println!("another machine: {}", Link::open(&via(&key), &dir, "vm", 1, 0).err().expect("it is not the one that was agreed to"));
    trust(&dir, "vm", &host_key).unwrap();
    println!("another key: {}", Link::open(&via(&dir.join("key")), &dir, "vm", 1, 0).err().expect("a key it does not know"));

    // The board answers there, over a port of this connection.
    let board = tmp.path().join("century-board");
    std::fs::write(&board, "#!/bin/sh\necho \"$CENTURY_SESSION_ID asked $1\"\n").unwrap();
    std::fs::set_permissions(&board, std::os::unix::fs::PermissionsExt::from_mode(0o755)).unwrap();
    let bridge = Bridge::start(board, tmp.path().join("b.db"), tmp.path().join("in")).unwrap();
    let token = bridge.admit("me", "r1");
    let t = Instant::now();
    let link = Link::open(&via(&key), &dir, "vm", bridge.port, 0).unwrap();
    let shell = link.shell();
    println!("connected in {:?}: {} {}", t.elapsed(), link.about, shell.home);
    assert_eq!(shell.home, "/home/desk/.century");
    let t = Instant::now();
    assert_eq!(shell.run("whoami", None, 30).unwrap(), "desk");
    println!("a command takes {:?}", t.elapsed());
    assert_eq!(shell.run(&format!("CENTURY_BRIDGE_TOKEN={token} {HOME}/bin/century-board inbox"), None, 30).unwrap(), "me asked inbox");

    // An agent's work goes there and comes back, in the account's own folder.
    let repo = tmp.path().join("p");
    std::fs::create_dir(&repo).unwrap();
    let git = |args: &[&str]| assert!(Command::new("git").arg("-C").arg(&repo).args(args).status().unwrap().success());
    git(&["init", "-q", "-b", "main"]);
    std::fs::write(repo.join("a"), "one").unwrap();
    git(&["add", "."]);
    git(&["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "one"]);
    let tree = format!("{}/agent-1", shell.trees);
    shell.run(&format!("git init -q --bare {HOME}/repos/s1.git"), None, 30).unwrap();
    shell.git(&repo, &["push", "-q", &repo_url("s1"), "HEAD:refs/heads/start"], 120).unwrap();
    let spec = json!({"provider": "Claude", "tree": tree, "branch": "colab/rex", "gitName": "Rex", "gitEmail": "r@x", "args": ["true"], "files": {}, "env": {}});
    shell.helper("agent s1", Some(spec.to_string().as_bytes()), 60).unwrap();
    shell.run(&format!("echo two > {tree}/b"), None, 30).unwrap();
    assert_eq!(shell.helper(&format!("save s1 {tree}"), None, 60).unwrap(), "unfinished");
    shell.git(&repo, &["fetch", "-q", &repo_url("s1"), "+refs/heads/saved:refs/heads/back"], 120).unwrap();
    git(&["cat-file", "-e", "back:b"]);

    // The tools, without any of the machine's own Node.js in the way: closed to
    // that account alone, as Colab's own services may live there.
    let t = Instant::now();
    outer.shell().run("chgrp desk /tools/node/bin /opt/bin; chmod 705 /tools/node/bin /opt/bin; true", None, 30).unwrap();
    install_tools(&link, true, "opencode-ai @openai/codex @anthropic-ai/claude-code").unwrap();
    println!("tools in {:?}: {}", t.elapsed(), shell.run("command -v node npm claude codex opencode; claude --version; codex --version", None, 60).unwrap());

    // The screen, as that account and with none of its own settings touched.
    let t = Instant::now();
    // In this container Chrome has no sandbox: it is said, and Chrome is not opened without one.
    let refused = computer::prepare(&shell).unwrap_err();
    println!("{refused}");
    assert!(refused.contains("sandbox does not work"));
    assert_eq!(shell.run("pgrep -u desk -c 'chrome|fluxbox' || true", None, 30).unwrap(), "0");
    assert!(outer.shell().run("bash /home/desk/.century/bin/desktop.sh vm", None, 60).unwrap_err().contains("does not run as root"));
    // The rest of the test stands in for a full VM, with a Chrome that starts here.
    outer.shell().run("printf '#!/bin/sh\\nexec /usr/bin/google-chrome --no-sandbox --test-type \"$@\"\\n' > /usr/local/bin/google-chrome && chmod 755 /usr/local/bin/google-chrome", None, 30).unwrap();
    computer::prepare(&shell).unwrap();
    println!("desktop in {:?}", t.elapsed());
    std::thread::sleep(Duration::from_secs(8));
    let live = live::Live::open(&shell).unwrap();
    let seen = live.look(0, Duration::from_secs(20));
    println!("{}", seen["problem"]);
    if let Some(to) = std::env::var_os("SHOTS") {
        std::fs::write(Path::new(&to).join("vm-desktop.jpg"), STANDARD.decode(seen["jpg"].as_str().unwrap()).unwrap()).unwrap();
    }
    // Changing hands. An agent's long text stops in the middle when the owner takes the screen…
    let words = |n: usize| "abcdefghi ".repeat(n);
    computer::ask(&shell, &json!({"do": "key", "keys": "ctrl+l"}), 60).unwrap();
    let (other, text) = (shell.clone(), words(100));
    let agent = std::thread::spawn(move || computer::ask(&other, &json!({"do": "type", "text": text}), 120));
    std::thread::sleep(Duration::from_secs(3));
    let t = Instant::now();
    assert!(live.hold(true, Duration::from_secs(15)));
    println!("the owner has it after {:?}", t.elapsed());
    assert!(agent.join().unwrap().unwrap_err().starts_with("The owner took the screen"));
    assert!(computer::ask(&shell, &json!({"do": "click", "x": 1, "y": 1}), 60).is_err(), "also one that passed the first check");
    // …and the owner's stops when they give it back.
    live.tell(&[json!({"do": "key", "keys": "ctrl+a"}), json!({"do": "type", "text": (0..900).map(|n| format!("{n} ")).collect::<String>()}), json!({"do": "type", "text": "END"})]).unwrap();
    std::thread::sleep(Duration::from_secs(3));
    let t = Instant::now();
    assert!(live.hold(false, Duration::from_secs(15)));
    println!("given back after {:?}", t.elapsed());
    // Only the text cursor still blinks: two pictures at most, where typing would give one each time.
    let seen: std::collections::HashSet<String> = (0..6).map(|_| {
        std::thread::sleep(Duration::from_millis(700));
        computer::ask(&shell, &json!({"do": "look"}), 60).unwrap()["png"].to_string()
    }).collect();
    assert!(seen.len() <= 2, "it is still typing: {} pictures", seen.len());
    computer::ask(&shell, &json!({"do": "move", "x": 5, "y": 5}), 60).unwrap();
    // A file that is there stays.
    std::fs::write(tmp.path().join("n.txt"), "1").unwrap();
    for name in ["n.txt", "n (2).txt"] {
        assert_eq!(computer::carry(&shell, &tmp.path().join("n.txt"), "/home/desk/n.txt").unwrap()["path"], format!("/home/desk/{name}"));
    }
    // Sent at the same moment under one name: both arrive, each whole.
    let both: Vec<_> = ["first", "second"].map(|text| {
        let (shell, file) = (shell.clone(), tmp.path().join(text));
        std::fs::write(&file, text).unwrap();
        std::thread::spawn(move || computer::carry(&shell, &file, "/home/desk/same.txt").unwrap()["path"].as_str().unwrap().to_owned())
    }).into_iter().map(|t| t.join().unwrap()).collect();
    assert_ne!(both[0], both[1]);
    assert_eq!(shell.run(&format!("cat '{}' '{}'", both[0], both[1]), None, 30).unwrap(), "firstsecond");
    let ran = computer::ask(&shell, &json!({"do": "run", "id": "j-00000001", "command": "id -un; pwd", "wait": 10}), 60).unwrap();
    assert_eq!(ran["output"], "desk\n/home/desk\n");
    println!("{}", shell.run(&format!("ls -A ~; ls -A {HOME}; cat {HOME}/desktop/chrome.log | tail -3; ls /usr/local/bin/desk-* /etc/sudoers.d/desk 2>&1; true"), None, 30).unwrap());
    assert!(shell.run("ls -d ~/.fluxbox 2>&1; true", None, 30).unwrap().contains("No such"), "Century's settings are in its own folder");
    if let (Some(to), png) = (std::env::var_os("SHOTS"), computer::ask(&shell, &json!({"do": "look"}), 60).unwrap()) {
        std::fs::write(Path::new(&to).join("vm-after.png"), STANDARD.decode(png["png"].as_str().unwrap()).unwrap()).unwrap();
    }
    drop(live);
    computer::close(&shell);
    std::thread::sleep(Duration::from_secs(2));
    assert_eq!(shell.run("pgrep -u desk -c 'Xvfb|chrome|fluxbox|tint2' || true", None, 30).unwrap(), "0", "nothing of the desktop is left");
    // Disconnected: no key of any agent is left there.
    shell.run(&format!("mkdir -p {HOME}/codex/s9 && echo key > {HOME}/codex/s9/auth.json"), None, 30).unwrap();
    shell.helper("forget", None, 60).unwrap();
    assert_eq!(shell.run(&format!("ls -d {HOME}/agents {HOME}/codex 2>/dev/null; true"), None, 30).unwrap(), "");
    drop(link);
    let _ = forward.kill();
    let _ = forward.wait();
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
    let link = Link::open(&Via::Colab(Cli::find().unwrap()), &tmp.path().join("colab"), NAME, free_port().unwrap(), 0).unwrap();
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
    assert!(live.hold(true, Duration::from_secs(15)));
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
    assert!(live.hold(false, Duration::from_secs(15)));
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
