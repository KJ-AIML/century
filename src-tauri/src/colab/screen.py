#!/usr/bin/env python3
"""What an agent on the owner's own computer does on this one: look at the screen, use the mouse and
keyboard, run commands. One JSON request on stdin, one JSON answer. Century puts it here (computer.rs)."""
import base64, json, os, pwd, re, signal, subprocess, sys, threading, time

JOBS = "/root/.century/jobs"
MAX_OUTPUT = 12000
MAX_FILE = 25 * 1024 * 1024
WIDE, HIGH = 1280, 800
RUNNER = r'''
import json, os, subprocess, sys
os.umask(0o022)
folder = sys.argv[1]
job = json.load(open(folder + "/job.json"))
def keep(name, text):
    with open(folder + "/" + name + ".new", "w") as f:
        f.write(str(text))
    os.replace(folder + "/" + name + ".new", folder + "/" + name)
with open(folder + "/output", "ab", 0) as out:
    try:
        p = subprocess.Popen(["bash", "-lc", job["command"]], cwd=job["cwd"], env=job["env"], stdin=subprocess.DEVNULL,
                             stdout=out, stderr=subprocess.STDOUT, start_new_session=True, **job["as"])
        keep("group", p.pid)
        code = p.wait()
    except Exception as e:
        out.write(("could not start: %s\n" % e).encode())
        code = 127
keep("code", 128 - code if code < 0 else code)
'''


class Problem(Exception):
    pass


def person():
    """The desktop's user. It can become root, so no agent runs here and no key is ever put here."""
    try:
        user = pwd.getpwnam("desk")
    except KeyError:
        raise Problem("This computer has no screen. Ask the owner to start one with a screen.")
    env = {k: os.environ[k] for k in ("PATH", "LD_LIBRARY_PATH") if k in os.environ}
    env.update(HOME=user.pw_dir, USER="desk", LOGNAME="desk", DISPLAY=":1", LANG="C.UTF-8", SHELL="/bin/bash", TERM="dumb")
    return {"user": user.pw_uid, "group": user.pw_gid, "extra_groups": os.getgrouplist("desk", user.pw_gid)}, user.pw_dir, env


def x(*args, text=None):
    who, home, env = person()
    done = subprocess.run(args, env=env, cwd=home, capture_output=True, timeout=60, input=text, **who)
    if done.returncode:
        raise Problem(f"{args[0]}: {done.stderr.decode(errors='replace').strip()[-300:] or 'failed'}")
    return done.stdout


def picture(kind="png"):
    return x("import", "-silent", "-window", "root", *(["-quality", "70"] if kind == "jpg" else []), f"{kind}:-")


def settled():
    """The screen once it stands still, or after 2.5 seconds when something on it keeps moving."""
    time.sleep(0.3)
    last, until = picture(), time.time() + 2.5
    while time.time() < until:
        time.sleep(0.3)
        now = picture()
        if now == last:
            break
        last = now
    return last


def point(a, px="x", py="y"):
    if not (0 <= a[px] < WIDE and 0 <= a[py] < HIGH):
        raise Problem(f"The screen is {WIDE} by {HIGH} pixels.")
    return str(a[px]), str(a[py])


KEYS = {"enter": "Return", "return": "Return", "esc": "Escape", "escape": "Escape", "tab": "Tab", "space": "space", "backspace": "BackSpace",
        "delete": "Delete", "up": "Up", "down": "Down", "left": "Left", "right": "Right", "home": "Home", "end": "End", "pageup": "Prior",
        "pagedown": "Next", "insert": "Insert", "ctrl": "ctrl", "control": "ctrl", "alt": "alt", "shift": "shift", "cmd": "super", "super": "super"}


def act(a):
    do = a["do"]
    if do == "click":
        x("xdotool", "mousemove", *point(a), "click", "--repeat", str(a.get("count", 1)), "--delay", "80", {"left": "1", "middle": "2", "right": "3"}[a.get("button", "left")])
    elif do == "move":
        x("xdotool", "mousemove", *point(a))
    elif do == "drag":
        x("xdotool", "mousemove", *point(a), "mousedown", "1", "sleep", "0.1", "mousemove", *point(a, "toX", "toY"), "sleep", "0.1", "mouseup", "1")
    elif do == "scroll":
        x("xdotool", "mousemove", *point(a), "click", "--repeat", str(a.get("steps", 5)), "--delay", "20", {"up": "4", "down": "5", "left": "6", "right": "7"}[a["direction"]])
    elif do == "type":
        x("xdotool", "type", "--clearmodifiers", "--delay", "12", "--file", "-", text=a["text"].encode())
    elif do == "key":
        parts = [KEYS.get(p.lower(), p) for p in a["keys"].split("+")]
        if not all(re.fullmatch(r"[A-Za-z0-9_]{1,20}", p) for p in parts):
            raise Problem("Name one key or a combination, such as enter, f5 or ctrl+l.")
        x("xdotool", "key", "--clearmodifiers", "+".join(parts))
    elif do != "look":
        raise Problem("Unknown action.")


def live():
    """The owner watches: a picture line each time the screen changed. Their mouse and keyboard come
    in as lines, and are done at once, whatever the picture is doing."""
    fast, moved, one = threading.Event(), threading.Event(), threading.Lock()

    def say(what):
        with one:
            print(json.dumps(what), flush=True)

    def hands():
        for line in sys.stdin:
            try:
                a = json.loads(line)
                if "fast" in a:
                    (fast.set if a["fast"] else fast.clear)()
                    continue
                act(a)
            except Exception as e:
                say({"problem": str(e) or "That did not work."})
            moved.set()
        os._exit(0)

    threading.Thread(target=hands, daemon=True).start()
    last = None
    while True:
        moved.clear()
        began = time.time()
        try:
            now = picture("jpg")
            if now != last:
                last = now
                say({"jpg": base64.b64encode(now).decode()})
        except (Problem, subprocess.TimeoutExpired) as e:
            say({"problem": str(e)})
        # Most of the computer's time stays with what runs on it.
        moved.wait(max(0.15 if fast.is_set() else 1.0, 2 * (time.time() - began)))


# ------------------------------------------------------------------ files

def where(home, path):
    """A path as the agent wrote it, from the desktop user's home folder."""
    return os.path.join(home, "" if path == "~" else path.removeprefix("~/"))


def put(a):
    path = where(person()[1], a["to"])
    x("mkdir", "-p", os.path.dirname(path))
    x("tee", path, text=base64.b64decode(a["data"]))
    return {"path": path}


def names(a):
    """What is in a folder, without hidden files: folders first."""
    home = person()[1]
    path = os.path.normpath(where(home, a.get("path") or "~"))
    found = x("find", "-L", path, "-mindepth", "1", "-maxdepth", "1", "-not", "-name", ".*", "-printf", "%y\t%s\t%f\\0").decode(errors="replace")
    rows = [line.split("\t", 2) for line in found.split("\0") if line]
    files = sorted(({"name": n, "folder": kind == "d", "size": int(size)} for kind, size, n in rows if kind in "df"), key=lambda f: (not f["folder"], f["name"].lower()))
    return {"path": path, "home": home, "files": files[:500], "more": len(files) > 500}


def get(a):
    path = where(person()[1], a["path"])
    # Read no further than that: a device or a growing file has no true size.
    data = x("head", "-c", str(MAX_FILE + 1), "--", path)
    if len(data) > MAX_FILE:
        raise Problem(f"{path} is over 25 MB.")
    return {"name": os.path.basename(path), "data": base64.b64encode(data).decode()}


# ------------------------------------------------------------------ commands, as jobs

def read(folder, name):
    try:
        with open(f"{folder}/{name}") as f:
            return f.read()
    except FileNotFoundError:
        return None


def begin(folder, a):
    who, home, env = person()
    cwd = where(home, a.get("folder", ""))
    if not os.path.isdir(cwd):
        raise Problem(f"There is no folder {cwd}.")
    os.makedirs(folder)
    os.chmod(JOBS, 0o700)
    with open(f"{folder}/job.json", "w") as f:
        json.dump({"command": a["command"], "cwd": cwd, "env": env, "as": who}, f)
    open(f"{folder}/output", "ab").close()
    subprocess.Popen([sys.executable, "-c", RUNNER, folder], start_new_session=True, stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def end(folder):
    group = read(folder, "group")
    if read(folder, "code") is not None or not group:
        return
    open(f"{folder}/stopped", "w").close()
    for sig, seconds in ((signal.SIGTERM, 5), (signal.SIGKILL, 3)):
        try:
            os.killpg(int(group), sig)
        except ProcessLookupError:
            pass
        until = time.time() + seconds
        while read(folder, "code") is None and time.time() < until:
            time.sleep(0.1)


def printed(folder, start):
    path = f"{folder}/output"
    size = os.path.getsize(path)
    start = min(start, size)
    skipped = max(0, size - start - MAX_OUTPUT)
    with open(path, "rb") as f:
        f.seek(start + skipped)
        raw = f.read(size - start - skipped)
    if read(folder, "code") is None:
        # Half a line that is still being written waits for the next look.
        whole = raw.rfind(b"\n") + 1
        raw = raw[:whole] if whole else raw if len(raw) >= MAX_OUTPUT else b""
    text = re.sub(r"\x1b(\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(\x07|\x1b\\)|[@-Z\\-_])", "", raw.decode("utf-8", "replace").replace("\r\n", "\n"))
    # Of a progress bar only the last state counts.
    text = "\n".join(line.rstrip("\r").rsplit("\r", 1)[-1] for line in text.split("\n"))
    return {"output": text, "skipped": skipped, "next": start + skipped + len(raw)}


def busy():
    """How many commands still run, so a long one is not taken for an idle computer."""
    count = 0
    for name in os.listdir(JOBS) if os.path.isdir(JOBS) else []:
        group = read(f"{JOBS}/{name}", "group")
        count += bool(group) and read(f"{JOBS}/{name}", "code") is None and os.path.exists(f"/proc/{group}")
    return {"busy": count}


def job(a):
    folder = f"{JOBS}/{a['id']}"
    if a["do"] == "run":
        begin(folder, a)
    elif not os.path.isdir(folder):
        raise Problem(f"There is no job {a['id']} on this computer.")
    elif a["do"] == "stop-job":
        end(folder)
    until = time.time() + a.get("wait", 0)
    while read(folder, "code") is None and time.time() < until:
        time.sleep(0.1)
    code = read(folder, "code")
    return {"job": a["id"], "running": code is None, "exit": None if code is None else int(code),
            "stopped": os.path.exists(f"{folder}/stopped"), **printed(folder, a.get("from", 0))}


if __name__ == "__main__":
    os.umask(0o022)
    if sys.argv[1:] == ["live"]:
        live()
    ask = json.load(sys.stdin)
    try:
        if ask["do"] in ("run", "job", "stop-job"):
            answer = job(ask)
        elif ask["do"] in ("put", "get", "names", "busy"):
            answer = {"put": put, "get": get, "names": names, "busy": lambda a: busy()}[ask["do"]](ask)
        else:
            act(ask)
            answer = {"png": base64.b64encode(settled()).decode()}
    except (Problem, subprocess.TimeoutExpired) as e:
        answer = {"problem": str(e)}
    print(json.dumps(answer))
