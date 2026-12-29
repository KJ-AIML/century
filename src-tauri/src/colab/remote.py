#!/usr/bin/env python3
"""Century's helper on a computer that is not the owner's own. As `century-board` it passes board commands to the owner's
Mac through the tunnel; as `century-remote.py` it prepares, runs and saves agents and serves a model."""
import base64, json, os, shutil, socket, subprocess, sys, time

HOME = os.path.expanduser("~/.century")
MAX_FILE = 25 * 1024 * 1024


def bridge():
    """Where the board is. On the owner's VM each connection has a port of its own."""
    try:
        with open(f"{HOME}/board-port") as f:
            return "127.0.0.1", int(f.read())
    except (OSError, ValueError):
        return "127.0.0.1", 47023


def fail(text):
    print(text, file=sys.stderr)
    sys.exit(1)


def board(args):
    sent, files, i = [], [], 0
    def upload(path):
        try:
            if os.path.getsize(path) > MAX_FILE:
                fail(f"{path} is over 25 MB.")
            with open(path, "rb") as f:
                files.append({"name": os.path.basename(path), "data": base64.b64encode(f.read()).decode()})
        except OSError as e:
            fail(f"Could not read {path}: {e.strerror}")
        return f"@century-file:{len(files) - 1}"
    share = args[:1] == ["share"]
    while i < len(args):
        word, more = args[i], i + 1 < len(args)
        if share and i and not word.startswith("--"):
            sent.append(upload(word))
        else:
            sent.append(word)
            if more and word in ("--file", "--image"):
                sent.append(upload(args[i + 1]))
                i += 1
            elif more and word.startswith("--") and share:
                sent.append(args[i + 1])  # --as NAME, --space ID
                i += 1
        i += 1
    reads = "--stdin" in args or args[:1] in (["prompt-hook"], ["status-line"]) or ("--json" in args and "-" in args)
    data = sys.stdin.buffer.read(8 * 1024 * 1024) if reads else b""
    ask = {"token": os.environ.get("CENTURY_BRIDGE_TOKEN", ""), "args": sent, "files": files,
           "stdin": base64.b64encode(data).decode()}
    try:
        with socket.create_connection(bridge(), 15) as s:
            s.settimeout(None)
            s.sendall(json.dumps(ask).encode() + b"\n")
            answer = b""
            while not answer.endswith(b"\n"):
                part = s.recv(65536)
                if not part:
                    break
                answer += part
        out = json.loads(answer)
    except (OSError, ValueError):
        # A question to the owner stays in the terminal; the footer is never an error.
        if args[:1] in (["prompt-hook"], ["status-line"]):
            sys.exit(0)
        fail("Century on the owner's computer can't be reached right now. Try again in a minute.")
    sys.stdout.write(out.get("stdout", ""))
    sys.stderr.write(out.get("stderr", ""))
    sys.exit(out.get("code", 1))


def git(tree, *args, env=None, check=True):
    done = subprocess.run(["git", "-C", tree, *args], capture_output=True, text=True, env={**os.environ, **(env or {})})
    if check and done.returncode:
        fail(f"git {args[0]}: {done.stderr.strip()[-400:]}")
    return done.stdout.strip()


def private(path, text):
    os.makedirs(os.path.dirname(path), mode=0o700, exist_ok=True)
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        f.write(text)


def merge_json(path, change):
    try:
        with open(path) as f:
            now = json.load(f)
    except (OSError, ValueError):
        now = {}
    change(now)
    private(path, json.dumps(now))


def agent(session):
    """Everything one agent needs, from stdin. The key is only in run.json, which `run` deletes."""
    spec = json.load(sys.stdin)
    folder, tree = f"{HOME}/agents/{session}", spec["tree"]
    shutil.rmtree(folder, ignore_errors=True)
    for name, text in spec["files"].items():
        private(f"{folder}/{name}", text)
    if not os.path.isdir(f"{tree}/.git"):
        bare = f"{HOME}/repos/{session}.git"
        subprocess.run(["git", "clone", "-q", "-b", "start", bare, tree], check=True)
        git(tree, "checkout", "-q", "-B", spec["branch"])
        git(tree, "config", "user.name", spec["gitName"])
        git(tree, "config", "user.email", spec["gitEmail"])
    if spec["provider"] == "Claude":
        # Questions a first start would stop at: the owner already chose this key and this folder.
        def ready(c):
            c["hasCompletedOnboarding"] = True
            c.setdefault("projects", {}).setdefault(tree, {})["hasTrustDialogAccepted"] = True
            key = spec["env"].get("ANTHROPIC_API_KEY", "")
            if key:
                kept = c.setdefault("customApiKeyResponses", {}).setdefault("approved", [])
                if key[-20:] not in kept:
                    kept.append(key[-20:])
        merge_json(os.path.expanduser("~/.claude.json"), ready)
    if spec["provider"] == "Codex":
        # Its own Codex folder: a key it signs in with is not another agent's.
        private(f"{HOME}/codex/{session}/config.toml", f'[projects."{tree}"]\ntrust_level = "trusted"\n')
        if os.path.exists(f"{HOME}/codex/{session}/auth.json"):
            os.remove(f"{HOME}/codex/{session}/auth.json")
    private(f"{folder}/run.json", json.dumps({k: spec[k] for k in ("args", "env", "tree", "provider")}))


def run(session):
    path = f"{HOME}/agents/{session}/run.json"
    with open(path) as f:
        spec = json.load(f)
    os.remove(path)
    os.environ.update(spec["env"])
    os.environ["PATH"] = f"{HOME}/bin:" + os.environ["PATH"]
    if spec["provider"] == "Codex":
        os.environ["CODEX_HOME"] = f"{HOME}/codex/{session}"
    os.chdir(spec["tree"])
    key = spec["env"].get("OPENAI_API_KEY")
    if spec["provider"] == "Codex" and key:
        # Its own words may hold parts of the key, so they are not shown.
        if subprocess.run(["codex", "login", "--with-api-key"], input=key, text=True, capture_output=True).returncode:
            fail("Codex could not save its sign-in on this computer. Start the agent again.")
    args = spec["args"]
    if spec["provider"] == "Codex" and "--no-daemon" not in args:
        # In a shared background server it would keep an older session's names and token. The Mac
        # can't ask the tool that is installed here, and older ones refuse a flag they don't know.
        if "--no-daemon" in subprocess.run(["codex", "--help"], capture_output=True, text=True).stdout:
            args = [args[0], "--no-daemon", *args[1:]]
    os.execvp(args[0], args)


def save(session, tree):
    """The agent's folder as it is now, on the branch `saved` of its bare repository. Its own branch,
    index and files are not touched."""
    if not os.path.isdir(f"{tree}/.git"):
        return
    index = f"{HOME}/agents/{session}.index"
    env = {"GIT_INDEX_FILE": index}
    head = git(tree, "rev-parse", "HEAD")
    git(tree, "read-tree", head, env=env)
    git(tree, "add", "-A", env=env)
    now = git(tree, "write-tree", env=env)
    if now != git(tree, "rev-parse", f"{head}^{{tree}}"):
        head = git(tree, "commit-tree", now, "-p", head, "-m", "Century: work in progress on another computer")
        print("unfinished")
    git(tree, "push", "-q", "-f", f"{HOME}/repos/{session}.git", f"{head}:refs/heads/saved")


def leave(session, tree):
    """The agent moved away: its keys and settings go, and its folder is set aside, so if it comes
    back it starts from its branch and not from this old copy."""
    gone(f"{HOME}/agents/{session}", f"{HOME}/codex/{session}")
    old = f"{tree}.old"
    shutil.rmtree(old, ignore_errors=True)
    if os.path.isdir(tree):
        os.rename(tree, f"{old}-{int(time.time())}" if os.path.lexists(old) else old)


def forget():
    """Century leaves this computer: every agent's keys and settings, also of those that left before."""
    gone(f"{HOME}/agents", f"{HOME}/codex")


def gone(*paths):
    for path in paths:
        shutil.rmtree(path, ignore_errors=True)
    left = [path for path in paths if os.path.lexists(path)]
    if left:
        fail("The API keys there could not be removed: " + ", ".join(left))


def model(name):
    def step(text):
        print(f"step {text}", flush=True)
    if not shutil.which("ollama"):
        step("install")
        subprocess.run("command -v zstd >/dev/null || apt-get -qq install -y zstd; curl -fsSL https://ollama.com/install.sh | sh",
                       shell=True, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    up = lambda: subprocess.run(["ollama", "list"], capture_output=True).returncode == 0
    if not up():
        # Coding agents need far more room than the default window.
        env = {**os.environ, "OLLAMA_HOST": "127.0.0.1:11434", "OLLAMA_CONTEXT_LENGTH": "65536", "OLLAMA_KEEP_ALIVE": "-1"}
        subprocess.Popen(["ollama", "serve"], env=env, stdin=subprocess.DEVNULL, stdout=open(f"{HOME}/model.log", "a"),
                         stderr=subprocess.STDOUT, start_new_session=True)
        for _ in range(30):
            if up():
                break
            time.sleep(1)
        else:
            fail("The model server did not start.")
    step("download")
    done = subprocess.run(["ollama", "pull", name], capture_output=True, text=True)
    if done.returncode:
        fail("Could not download the model: " + (done.stderr.strip().splitlines() or ["unknown error"])[-1][-300:])


WATCH = """
import os, sys, time, urllib.request
at, address = sys.argv[1:]
while True:
    try:
        left = float(open(at).read()) - time.time()
    except (OSError, ValueError):
        left = 0
    if left <= 0:
        try:
            urllib.request.urlopen(urllib.request.Request(f"http://{address}/unassign", data=b"", method="POST"), timeout=20)
        except Exception:
            pass
    time.sleep(max(1, min(left, 15)))
"""


def ends(seconds):
    """This machine gives itself back after that many seconds, even when nobody is connected to it."""
    address = os.environ.get("TBE_RUNTIME_ADDR", "")
    for pid in [p for p in os.listdir("/proc") if p.isdigit()] if not address else []:
        # An SSH session does not have Colab's own settings; its other programs do.
        try:
            with open(f"/proc/{pid}/environ", "rb") as f:
                found = [v[17:] for v in f.read().split(b"\0") if v.startswith(b"TBE_RUNTIME_ADDR=")]
        except OSError:
            continue
        if found and found[0]:
            address = found[0].decode()
            break
    if not address:
        fail("This Colab computer can't end by itself.")
    at, watcher = f"{HOME}/ends-at", f"{HOME}/ends-pid"
    private(f"{at}.new", str(time.time() + float(seconds)))
    os.replace(f"{at}.new", at)
    try:
        with open(watcher) as f, open(f"/proc/{f.read().strip()}/cmdline", "rb") as c:
            if at.encode() in c.read():
                return
    except OSError:
        pass
    p = subprocess.Popen([sys.executable, "-c", WATCH, at, address], start_new_session=True, stdin=subprocess.DEVNULL,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    private(watcher, str(p.pid))


def busy():
    """Grows with every request the model server answers."""
    try:
        print(sum("| POST " in line for line in open(f"{HOME}/model.log", errors="replace")))
    except OSError:
        print(0)


if __name__ == "__main__":
    if os.path.basename(sys.argv[0]) == "century-board":
        board(sys.argv[1:])
    {"agent": agent, "run": run, "save": save, "leave": leave, "forget": forget, "model": model, "busy": busy, "ends": ends}[sys.argv[1]](*sys.argv[2:])
