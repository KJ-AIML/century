#!/usr/bin/env node
// Century "blind user" driver: two freshly installed Century devices (Mac and PC) against a
// local relay, each rendered by the real ui/ in headless Chrome, driven one shell command at a
// time by a tester who only sees what a person would see. See tests/blind/README.md (for
// testers) and docs/team/2026-12-10-loki-e2e-real-use.md (how the parts are isolated).
//
//   node tests/blind/driver.mjs start [--build] [--dir <session dir>]
//   tests/blind/u <mac|pc> shot|see|click|rightclick|hover|type|key|scroll|wait|back|size|filepick ...
//   tests/blind/u stop
//
// The session server keeps running in the background; state lives in /tmp/century-blind.
// Nothing touches the owner's app data: each device has its own temp HOME and CENTURY_DB, the
// relay is a local `wrangler dev` with a throwaway secret, and the ops that would open native
// windows are answered here (file pickers wait for `filepick`, terminals run a scripted agent).
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { appendFileSync, chmodSync, openSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "../visual/cdp.mjs";
import { repoRoot, sleep, startDevice, startRelay, targetDir, waitFor } from "../e2e-real/lib.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const STATE_DIR = "/tmp/century-blind";
const CURRENT = join(STATE_DIR, "current.json");
const DEFAULT_CHROME = "/Users/kjct0s_/emblem-bench-compare/dl/cft/app/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";
const exe = (name) => join(targetDir, "debug", process.platform === "win32" ? name + ".exe" : name);
const DEVICES = {
  mac: { name: "Mac", ua: null },
  pc: {
    name: "PC",
    ua: {
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
      platform: "Win32",
      userAgentMetadata: { platform: "Windows", platformVersion: "15.0.0", architecture: "x86", model: "", mobile: false,
        brands: [{ brand: "Microsoft Edge", version: "131" }, { brand: "Chromium", version: "131" }] },
    },
  },
};


// ---------------------------------------------------------------------------------- client --

function current() {
  if (!existsSync(CURRENT)) return null;
  try { return JSON.parse(readFileSync(CURRENT, "utf8")); } catch { return null; }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function client(argv) {
  if (!argv[0] || ["help", "-h", "--help"].includes(argv[0])) {
    console.log(readFileSync(join(HERE, "README.md"), "utf8"));
    return;
  }
  const cur = current();
  if (!cur || !alive(cur.pid)) {
    console.error("No test session is running. Start one with: node tests/blind/driver.mjs start");
    process.exit(2);
  }
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${cur.port}/cmd`, { method: "POST", body: JSON.stringify({ argv }), signal: AbortSignal.timeout(180_000) });
  } catch (e) {
    console.error("The test session did not answer: " + e.message);
    process.exit(2);
  }
  const answer = await res.json();
  (answer.ok ? console.log : console.error)(answer.text);
  process.exit(answer.ok ? 0 : 1);
}

async function start(args) {
  const cur = current();
  if (cur && alive(cur.pid)) {
    console.error(`A test session is already running (${cur.session}). Stop it first: tests/blind/u stop`);
    process.exit(1);
  }
  process.env.CHROME_PATH ||= DEFAULT_CHROME;
  if (!existsSync(process.env.CHROME_PATH)) throw new Error("Chrome not found; set CHROME_PATH. Tried " + process.env.CHROME_PATH);
  if (args.includes("--build") || !existsSync(exe("century-e2e-host")) || !existsSync(exe("century-board"))) {
    console.log(`Building century-e2e-host and century-board into ${targetDir} ...`);
    execFileSync("cargo", ["build", "--locked", "--manifest-path", join(repoRoot, "src-tauri", "Cargo.toml"),
      "--bin", "century-e2e-host", "--bin", "century-board"], { stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: targetDir } });
  }
  if (!existsSync(join(repoRoot, "relay", "node_modules", ".bin", "wrangler"))) {
    console.log("Installing relay dependencies (npm ci in relay/) ...");
    execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: join(repoRoot, "relay"), stdio: "inherit" });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const session = resolve(args.includes("--dir") ? args[args.indexOf("--dir") + 1] : join(STATE_DIR, "session-" + stamp));
  if (existsSync(join(session, "ready.json"))) throw new Error(`${session} already holds a session; pick another --dir`);
  mkdirSync(session, { recursive: true });
  const logFd = openSync(join(session, "server.log"), "a");
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "serve", session], {
    detached: true, stdio: ["ignore", logFd, logFd], env: { ...process.env },
  });
  child.unref();
  console.log("Starting the relay and both devices (about 20 s) ...");
  const info = await waitFor("the test session", async () => {
    if (existsSync(join(session, "failed.txt"))) throw Object.assign(new Error(readFileSync(join(session, "failed.txt"), "utf8")), { fatal: true });
    return existsSync(join(session, "ready.json")) && JSON.parse(readFileSync(join(session, "ready.json"), "utf8"));
  }, { timeout: 180_000, every: 500 }).catch((e) => {
    console.error("The session failed to start:\n" + e.message + `\nSee ${join(session, "server.log")}`);
    process.exit(1);
  });
  console.log(info.banner);
}

// ---------------------------------------------------------------------------------- server --

async function serve(session) {
  const work = join(session, "work");
  const shots = join(session, "shots");
  mkdirSync(work, { recursive: true });
  mkdirSync(shots, { recursive: true });
  const logLine = (line) => appendFileSync(join(session, "commands.log"), line + "\n");
  const devLog = (line) => appendFileSync(join(session, "driver-debug.log"), new Date().toISOString() + " " + line + "\n");
  let relay, browser;
  const devices = {};
  const agents = [];
  async function shutdown(code) {
    for (const a of agents) { try { a.proc.kill(); } catch {} }
    await Promise.race([browser?.close().catch(() => {}), sleep(5000)]);
    await Promise.allSettled(Object.values(devices).map((d) => d.dev.stop()));
    await relay?.stop().catch(() => {});
    try { if (current()?.pid === process.pid) writeFileSync(CURRENT, JSON.stringify({ stopped: true, session })); } catch {}
    process.exit(code);
  }
  process.on("SIGTERM", () => shutdown(0));

  // -------------------------------------------------------------- per-device page + bridge --
  async function openPage(d) {
    const server = createServer((req, res) => handle(d, req, res).catch((e) => {
      devLog(`[${d.name}] ${req.url} ${e?.stack || e}`);
      res.writeHead(500); res.end(JSON.stringify({ ok: false, error: String(e?.message || e) }));
    }));
    server.requestTimeout = 0;
    server.timeout = 0;
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    d.url = `http://127.0.0.1:${server.address().port}/index.html`;
    const page = await browser.newPage();
    d.page = page;
    d.errors = [];
    await page.send("Runtime.enable");
    await page.send("Log.enable");
    await page.send("Page.enable");
    page.on("Runtime.consoleAPICalled", (e) => { if (["error", "warning"].includes(e.type)) devLog(`[${d.name}] console.${e.type}: ` + e.args.map((a) => a.value ?? a.description).join(" ")); });
    page.on("Runtime.exceptionThrown", (e) => devLog(`[${d.name}] exception: ` + (e.exceptionDetails.exception?.description || e.exceptionDetails.text)));
    page.on("Page.javascriptDialogOpening", (e) => { d.jsDialog = e; });
    if (d.ua) await page.send("Emulation.setUserAgentOverride", d.ua);
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: bridge() });
    await resize(d, 1360, 880);
    await page.send("Page.navigate", { url: d.url });
    await waitFor("app boot", () => page.evaluate(`!!document.body && document.readyState === "complete"`), { timeout: 30_000 });
    await sleep(1500);
  }

  const UI = join(repoRoot, "ui");
  const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
    ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon" };
  const body = async (req) => { let b = ""; for await (const c of req) b += c; return b; };
  const json = (res, value) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(value)); };

  async function handle(d, req, res) {
    const url = new URL(req.url, "http://x");
    if (req.method === "POST" && url.pathname === "/__invoke") {
      const raw = await body(req);
      const { op, payload } = JSON.parse(raw);
      return json(res, await invokeOp(d, op, payload || {}));
    }
    if (url.pathname === "/__changes") {
      const up = await fetch(d.dev.base + "/changes");
      return json(res, await up.json());
    }
    const path = resolve(UI, "." + decodeURIComponent(url.pathname.replace(/\/$/, "/index.html")));
    if (!path.startsWith(UI + sep) || !existsSync(path)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" });
    res.end(readFileSync(path));
  }

  const host = async (d, op, payload) => {
    const r = await fetch(d.dev.base + "/invoke", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, payload }) });
    return r.json();
  };
  const hostValue = async (d, op, payload = {}) => {
    const a = await host(d, op, payload);
    if (!a.ok) throw new Error(a.error);
    return a.value;
  };

  /** A native picker: the UI's call waits until the tester answers with `filepick`. */
  function picker(d, kind) {
    return new Promise((resolvePick) => d.picks.push({ kind, resolve: resolvePick, at: Date.now() }));
  }

  async function invokeOp(d, op, payload) {
    try {
      switch (op) {
        case "workspace.pick": {
          const p = await picker(d, "folder");
          return { ok: true, value: p };
        }
        case "quotas.pickDir": return { ok: true, value: { path: await picker(d, "folder") } };
        case "file.pick": {
          const p = await picker(d, "file");
          if (!p) return { ok: true, value: null };
          const snap = await hostValue(d, "snapshot");
          const task = snap.tasks.find((t) => t.id === payload.taskId);
          const ws = snap.workspaces.find((w) => w.id === task?.workspaceId);
          const root = ws?.path && realpathSync(ws.path);
          const rel = root ? relative(root, realpathSync(p)) : "";
          if (!root || !rel || rel.startsWith("..") || isAbsolute(rel)) return { ok: false, error: "Choose a file inside this project's folder." };
          return host(d, "file.attach", { taskId: payload.taskId, path: rel.split(sep).join("/") });
        }
        case "insights.exportFile": {
          const p = await picker(d, "save");
          if (!p) return { ok: true, value: { cancelled: true } };
          writeFileSync(p, String(payload.content || ""));
          return { ok: true, value: { saved: true, path: p } };
        }
        case "insights.importUsage": case "insights.importClaude":
          return { ok: false, error: "(test session) Importing usage files is not available in this test." };
        case "file.reveal":
          d.notes.push(`The system file browser opened, showing ${payload.path || "a file"}.`);
          return { ok: true, value: null };
        case "desktop.voiceTyping": return { ok: true, value: true };
        case "desktop.teamInvite": case "desktop.teamJoin": return { ok: true, value: false };
        case "desktop.notify":
          d.notes.push(`System notification: ${[payload.title, payload.body].filter(Boolean).join(" — ")}`);
          return host(d, op, payload);
        case "session.create": return await sessionCreate(d, payload);
        case "session.reopen": return await sessionReopen(d, payload);
        case "insights.local": case "quotas.live":
          // These read the real machine's provider usage files; a fresh install has none.
          return host(d, op, payload);
        default: return host(d, op, payload);
      }
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
  }

  // Separate terminal windows can't open here; a scripted agent process stands in for them,
  // with the same environment the real launch gives the agent. A managed Codex run ("In
  // Century") runs in the host itself: `codex` on its PATH is the scripted app-server.
  async function sessionCreate(d, p) {
    const terminal = p.openTerminal === true;
    if (!terminal) return host(d, "session.create", p);
    const ws = (await hostValue(d, "snapshot")).workspaces.find((w) => w.id === p.workspaceId);
    const fwd = { ...p };
    delete fwd.openTerminal;
    fwd.locator = `${p.provider} terminal · ${ws?.path || ""}`;
    const a = await host(d, "session.create", fwd);
    if (a.ok) launchAgent(d, a.value, ws?.path);
    return a;
  }
  // Fail closed: only an in-app (pseudo-terminal inside the host), managed (the scripted Codex
  // app-server) or sample session reaches the host's session.reopen; everything else would open
  // a real Terminal window.
  async function sessionReopen(d, p) {
    const snap = await hostValue(d, "snapshot");
    const s = snap.sessions.find((x) => x.id === p.sessionId);
    if (!s) return { ok: false, error: "This session no longer exists." };
    const inApp = s.runner === "in_app" || (!["native", "external"].includes(s.runner || "") && String(s.locator || "").includes(" · in Century · "));
    if (inApp || s.mode === "sample" || s.mode === "managed") return host(d, "session.reopen", p);
    const ws = snap.workspaces.find((w) => w.id === s.workspaceId);
    if (!ws?.path || ws.folderless) return { ok: false, error: "Attach a folder to this project before reopening its terminal." };
    launchAgent(d, s, s.worktree || ws.path);
    return { ok: true, value: s };
  }
  function launchAgent(d, s, cwd) {
    const running = agents.find((a) => a.id === s.id && a.proc.exitCode === null);
    if (running) return;
    const provider = String(s.provider || "Claude").toLowerCase();
    const log = join(session, "agents", `${d.key}-${(s.name || s.id).replace(/\W+/g, "-")}.log`);
    mkdirSync(dirname(log), { recursive: true });
    const out = openSync(log, "a");
    const proc = spawn(join(session, "fake-bin", ["claude", "codex", "agy", "grok", "opencode", "pi"].includes(provider) ? provider : "claude"), [], {
      cwd: cwd && existsSync(cwd) ? cwd : d.dev.home,
      env: { ...process.env, PATH: [join(session, "fake-bin"), dirname(process.execPath), process.env.PATH].join(":"), HOME: d.dev.home,
        CENTURY_BOARD_DB: d.dev.db, CENTURY_DB: d.dev.db, CENTURY_SESSION_ID: s.id, CENTURY_RUN_ID: s.runId || "",
        CENTURY_BLIND_BOARD: exe("century-board"), CENTURY_BLIND_OS: d.name === "PC" ? "Windows" : "macOS", NODE_EXTRA_CA_CERTS: relay.certPath },
      stdio: ["ignore", out, out],
    });
    agents.push({ id: s.id, proc });
    d.notes.push(`A ${s.provider || "agent"} terminal window opened for ${s.name || "the session"}.`);
    devLog(`[${d.name}] scripted agent for ${s.name} (${s.id}) pid ${proc.pid}, log ${log}`);
  }

  function bridge() {
    return `(() => {
  let inflight = 0;
  window.__blindInflight = () => inflight;
  async function invoke(cmd, args) {
    if (cmd !== "dispatch") throw "Unknown Tauri command " + cmd;
    const { op, payload } = args || {};
    const waits = op === "workspace.pick" || op === "file.pick" || op === "quotas.pickDir" || op === "insights.exportFile";
    if (!waits) inflight++;
    try {
      const res = await fetch("/__invoke", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, payload: payload ?? {} }) });
      const answer = await res.json();
      if (!answer.ok) throw answer.error;
      return answer.value;
    } finally { if (!waits) inflight--; }
  }
  const listeners = [];
  let seen = -1;
  setInterval(async () => {
    try {
      const { changes } = await (await fetch("/__changes")).json();
      if (seen >= 0 && changes !== seen) listeners.forEach((cb) => cb({ payload: null }));
      seen = changes;
    } catch {}
  }, 400);
  const win = { setTheme: async () => {}, isFullscreen: async () => false, isMaximized: async () => false,
    onResized: async () => () => {}, minimize: async () => {}, close: async () => {}, toggleMaximize: async () => {},
    startDragging: async () => {}, setFocus: async () => {}, show: async () => {}, unminimize: async () => {} };
  window.__TAURI__ = {
    core: { invoke },
    event: { listen: async (name, cb) => { if (name === "century-changed") listeners.push(cb); return () => {}; } },
    window: { getCurrentWindow: () => win },
  };
})();`;
  }

  // ------------------------------------------------------------------------- actions --
  const scanSrc = () => readFileSync(join(HERE, "scan.js"), "utf8");
  const ev = async (d, expr) => Promise.race([d.page.evaluate(expr),
    sleep(20_000).then(() => { throw new Error(`${d.name} did not respond within 20 s (the app may be frozen)`); })]);

  async function resize(d, w, h) {
    d.size = { w, h };
    await d.page.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  }
  async function settle(d) {
    const until = Date.now() + 6000;
    await sleep(250);
    while (Date.now() < until) {
      const busy = await ev(d, "window.__blindInflight ? window.__blindInflight() : 0").catch(() => 0);
      if (!busy) break;
      await sleep(150);
    }
    await sleep(250);
  }
  async function shot(d, label) {
    const { data } = await d.page.send("Page.captureScreenshot", { format: "png" });
    const file = join(shots, `${String(++shotCount).padStart(4, "0")}-${d.key}-${label.replace(/[^\w-]+/g, "-").slice(0, 40)}.png`);
    writeFileSync(file, Buffer.from(data, "base64"));
    return file;
  }
  let shotCount = 0;

  async function find(d, target) {
    const t = String(target || "").trim();
    if (!t) throw new Error("Say what to act on: an id from `see` (like e12) or the visible text in quotes.");
    if (/^e\d+$/.test(t)) {
      const ok = await ev(d, `(() => { const r = window.__blindRefs?.els.get(${JSON.stringify(t)})?.deref(); if (!r || !r.isConnected) return "gone";
        const b = r.getBoundingClientRect(); if (!b.width || !b.height) return "hidden";
        return "ok:" + (r.getAttribute("aria-label") || r.innerText || r.value || r.getAttribute("title") || r.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim().slice(0, 60); })()`);
      if (!ok.startsWith("ok")) throw new Error(`${t} is no longer on the screen. Run \`see\` again to get fresh ids.`);
      return { expr: `window.__blindRefs.els.get(${JSON.stringify(t)}).deref()`, desc: `${t} "${ok.slice(3)}"` };
    }
    const controls = await ev(d, `(${scanSrc()})({ controlsOnly: true })`);
    const norm = (s) => String(s).toLowerCase().replace(/\s+/g, " ").trim();
    const want = norm(t);
    const names = (c) => [c.label, c.tip].filter(Boolean).map(norm);
    let hits = controls.filter((c) => names(c).some((n) => n === want));
    if (!hits.length) hits = controls.filter((c) => names(c).some((n) => n.includes(want)));
    if (hits.length > 1) {
      throw new Error(`Several things on screen match "${t}":\n` + hits.slice(0, 12).map((c) => `  [${c.id}] ${c.role} "${c.label}" @${c.box.x},${c.box.y}`).join("\n") + "\nUse the id instead, e.g. click " + hits[0].id);
    }
    if (hits.length === 1) return { expr: `window.__blindRefs.els.get(${JSON.stringify(hits[0].id)}).deref()`, desc: `${hits[0].role} "${hits[0].label}"` };
    // Plain visible text (a card, a row, a name): people click those too.
    const found = await ev(d, `(() => {
      const want = ${JSON.stringify(want)}; const W = innerWidth, H = innerHeight; const out = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const s = n.textContent.toLowerCase().replace(/\\s+/g, " ").trim(); if (!s || !s.includes(want)) continue;
        const range = document.createRange(); range.selectNodeContents(n); const r = range.getBoundingClientRect();
        if (r.width < 1 || r.height < 1 || r.bottom <= 0 || r.top >= H || r.right <= 0 || r.left >= W) continue;
        const x = Math.min(W - 1, Math.max(0, r.left + r.width / 2)), y = Math.min(H - 1, Math.max(0, r.top + r.height / 2));
        const hit = document.elementFromPoint(x, y); if (!hit || !(hit === n.parentElement || hit.contains(n.parentElement) || n.parentElement.contains(hit))) continue;
        out.push({ exact: s === want, el: n.parentElement, text: n.textContent.trim().slice(0, 60), x: Math.round(r.left), y: Math.round(r.top) });
      }
      const exact = out.filter((o) => o.exact); const pick = exact.length ? exact : out;
      window.__blindText = pick.map((o) => o.el);
      return pick.map(({ el, ...o }) => o);
    })()`);
    if (found.length === 1) return { expr: `window.__blindText[0]`, desc: `the text "${found[0].text}"` };
    if (found.length > 1) throw new Error(`"${t}" appears ${found.length} times on screen:\n` + found.slice(0, 10).map((f) => `  "${f.text}" @${f.x},${f.y}`).join("\n") + "\nRun `see` and use an id, or `click X,Y` (coordinates).");
    throw new Error(`Nothing labelled "${t}" is visible. Run \`see\` to list what is on screen (it may be scrolled out of view or behind a dialog).`);
  }

  async function point(d, target) {
    const m = /^(\d+)\s*,\s*(\d+)$/.exec(String(target).trim());
    if (m) return { x: Number(m[1]), y: Number(m[2]), desc: `the point ${m[1]},${m[2]}` };
    const f = await find(d, target);
    const p = await ev(d, `(() => { const el = ${f.expr}; el.scrollIntoView({ block: "nearest", inline: "nearest" });
      const r = el.getBoundingClientRect(); const W = innerWidth, H = innerHeight;
      const x = Math.min(W - 2, Math.max(1, r.left + Math.min(r.width / 2, 60))), y = Math.min(H - 2, Math.max(1, r.top + r.height / 2));
      const hit = document.elementFromPoint(x, y);
      const covered = hit && !(hit === el || el.contains(hit) || hit.contains(el)) ? (hit.getAttribute("aria-label") || hit.innerText || hit.tagName).trim().slice(0, 40) : "";
      return { x, y, covered, tip: el.getAttribute("title") || "" }; })()`);
    return { ...p, desc: f.desc };
  }
  const mouse = (d, type, p, extra = {}) => d.page.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, ...extra });

  const VK = { ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Enter: 13, Home: 36, End: 35, Escape: 27, Tab: 9, Backspace: 8,
    Delete: 46, Space: 32, " ": 32, PageDown: 34, PageUp: 33, F1: 112, F2: 113, F5: 116 };
  const ALIAS = { esc: "Escape", return: "Enter", enter: "Enter", tab: "Tab", space: " ", backspace: "Backspace", delete: "Delete", del: "Delete",
    up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft",
    arrowright: "ArrowRight", home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown", escape: "Escape" };
  async function key(d, combo) {
    const parts = combo.split("+").map((s) => s.trim());
    let k = parts.pop();
    if (k === "" && combo.endsWith("+")) k = "+";
    k = ALIAS[k.toLowerCase()] || (k.length === 1 ? k : k[0].toUpperCase() + k.slice(1));
    const has = (...n) => parts.some((p) => n.includes(p.toLowerCase()));
    const unknown = parts.filter((p) => !["alt", "option", "ctrl", "control", "meta", "cmd", "command", "shift"].includes(p.toLowerCase()));
    if (unknown.length) throw new Error(`Unknown modifier ${unknown.join(", ")}. Use Meta (Cmd), Control, Alt (Option) or Shift.`);
    const mods = (has("alt", "option") ? 1 : 0) | (has("ctrl", "control") ? 2 : 0) | (has("meta", "cmd", "command") ? 4 : 0) | (has("shift") ? 8 : 0);
    const code = k === " " ? "Space" : k.length === 1 ? (/\d/.test(k) ? "Digit" + k : /[a-z]/i.test(k) ? "Key" + k.toUpperCase() : "") : k;
    const vk = VK[k] || (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
    if (k.length > 1 && !VK[k] && !/^F\d+$/.test(k)) throw new Error(`Unknown key "${k}". Examples: Enter, Escape, Tab, ArrowDown, Backspace, Meta+K, Control+K, Shift+Tab.`);
    const text = k.length === 1 && !(mods & 7) ? (mods & 8 ? k.toUpperCase() : k) : k === "Enter" && !(mods & 7) ? "\r" : undefined;
    // Editing shortcuts need an explicit command in headless Chrome.
    const cmdKey = d.key === "mac" ? 4 : 2;
    const commands = mods === cmdKey && k.length === 1 ? { a: ["selectAll"], c: ["copy"], v: ["paste"], x: ["cut"], z: ["undo"] }[k.toLowerCase()] : undefined;
    await d.page.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key: mods & 8 && k.length === 1 ? k.toUpperCase() : k, code, modifiers: mods,
      windowsVirtualKeyCode: vk, ...(text ? { text, unmodifiedText: text } : {}), ...(commands ? { commands } : {}) });
    await d.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, modifiers: mods, windowsVirtualKeyCode: vk });
  }

  async function afterAction(d, label, say) {
    await settle(d);
    const out = [say];
    const picks = d.picks.filter((p) => !p.shown);
    for (const p of picks) {
      p.shown = true;
      out.push(`A system ${p.kind === "folder" ? "folder" : p.kind === "save" ? "save" : "file"} picker opened. Answer it with: u ${d.key} filepick <path>   (or: u ${d.key} filepick cancel)`);
    }
    if (d.jsDialog) { out.push(`A system alert is showing: "${d.jsDialog.message}". It was answered with OK.`); await d.page.send("Page.handleJavaScriptDialog", { accept: true }).catch(() => {}); d.jsDialog = null; }
    for (const n of d.notes.splice(0)) out.push(n);
    out.push(`screenshot: ${await shot(d, label)}`);
    return out.join("\n");
  }

  const allowedRoots = () => [session, ...Object.values(devices).map((x) => x.dev.home)].map((p) => realpathSync(p));
  function pickPath(d, raw) {
    let p = String(raw || "").trim();
    if (p.startsWith("~")) p = join(d.dev.home, p.slice(1));
    if (!isAbsolute(p)) p = join(d.dev.home, p);
    p = resolve(p);
    let base = p, tail = "";
    while (!existsSync(base)) { tail = join(base.split(sep).pop(), tail); base = dirname(base); }
    const near = join(realpathSync(base), tail);
    if (!allowedRoots().some((r) => near === r || near.startsWith(r + sep))) {
      throw new Error(`On this test computer you can only pick inside ${d.name}'s home folder (${d.dev.home}) or the session folder (${session}).`);
    }
    return p;
  }

  async function run(argv) {
    const [first, verb, ...args] = argv;
    if (first === "stop") { setTimeout(() => shutdown(0), 100); return "Stopped. Session log and screenshots: " + session; }
    if (first === "status" || first === "info") return readFileSync(join(session, "ready.json"), "utf8") && JSON.parse(readFileSync(join(session, "ready.json"), "utf8")).banner;
    const d = devices[String(first || "").toLowerCase()];
    if (!d) throw new Error(`Unknown device "${first}". The devices are: mac, pc. Example: u mac see`);
    const arg = args.join(" ");
    switch ((verb || "").toLowerCase()) {
      case "shot": case "screenshot": await settle(d); return `screenshot: ${await shot(d, args[0] || "shot")}`;
      case "see": case "look": {
        await settle(d);
        const text = await ev(d, `(${scanSrc()})({})`);
        const pending = d.picks.filter((p) => p.resolve).length ? `\n\nA system ${d.picks[0].kind} picker is open, waiting for: u ${d.key} filepick <path>` : "";
        const notes = d.notes.splice(0);
        return text + pending + (notes.length ? "\n\n" + notes.join("\n") : "");
      }
      case "click": case "rightclick": case "doubleclick": {
        if (!arg) throw new Error(`Usage: u ${d.key} ${verb} <id | "visible text" | x,y>`);
        const p = await point(d, arg);
        const button = verb === "rightclick" ? "right" : "left";
        await mouse(d, "mouseMoved", p, { button: "none" });
        const clicks = verb === "doubleclick" ? 2 : 1;
        for (let i = 1; i <= clicks; i++) {
          await mouse(d, "mousePressed", p, { button, buttons: button === "right" ? 2 : 1, clickCount: i });
          await mouse(d, "mouseReleased", p, { button, buttons: 0, clickCount: i });
        }
        // A native dropdown opens the system's option list, which a screenshot can't show.
        const list = verb === "click" ? await ev(d, `(() => { const el = document.activeElement; if (!el || el.tagName !== "SELECT" || el.disabled) return null;
          return [...el.options].filter((o) => !o.disabled).map((o) => o.textContent.replace(/\\s+/g, " ").trim()); })()`).catch(() => null) : null;
        const opened = list ? `\nA list of choices opened: ${list.map((o) => `"${o}"`).join(", ")}. Pick one with: u ${d.key} choose ${/^e\d+$/.test(arg) ? arg : JSON.stringify(arg)} "<choice>"` : "";
        return afterAction(d, verb + "-" + arg, `${verb === "rightclick" ? "Right-clicked" : verb === "doubleclick" ? "Double-clicked" : "Clicked"} ${p.desc}` + (p.covered ? ` (something else was on top there: "${p.covered}")` : "") + "." + opened);
      }
      case "choose": case "select": {
        // Picking from a dropdown's list of choices, the way a person clicks an entry in the open list.
        if (args.length < 2) throw new Error(`Usage: u ${d.key} choose <dropdown id | "label"> "<choice>"`);
        const want = args.slice(1).join(" ");
        const f = await find(d, args[0]);
        const res = await ev(d, `(() => { const el = ${f.expr}; if (!el || el.tagName !== "SELECT") return { error: "That is not a dropdown." };
          if (el.disabled) return { error: "That dropdown is disabled." };
          const norm = (t) => t.toLowerCase().replace(/\\s+/g, " ").trim(); const want = norm(${JSON.stringify(want)});
          const opts = [...el.options].filter((o) => !o.disabled);
          const hit = opts.find((o) => norm(o.textContent) === want) || opts.filter((o) => norm(o.textContent).includes(want))[0];
          if (!hit) return { error: "No choice like that. The choices are: " + opts.map((o) => '"' + o.textContent.replace(/\\s+/g, " ").trim() + '"').join(", ") };
          el.focus(); el.value = hit.value;
          el.dispatchEvent(new Event("input", { bubbles: true })); el.dispatchEvent(new Event("change", { bubbles: true }));
          return { picked: hit.textContent.replace(/\\s+/g, " ").trim() }; })()`);
        if (res.error) throw new Error(res.error);
        return afterAction(d, "choose", `Chose "${res.picked}" in ${f.desc}.`);
      }
      case "hover": {
        if (!arg) throw new Error(`Usage: u ${d.key} hover <id | "visible text" | x,y>`);
        const p = await point(d, arg);
        await mouse(d, "mouseMoved", { x: p.x - 3, y: p.y - 3 }, { button: "none" });
        await mouse(d, "mouseMoved", p, { button: "none" });
        await sleep(900);
        return afterAction(d, "hover", `Pointer is over ${p.desc}.` + (p.tip ? ` Tooltip: "${p.tip}"` : ""));
      }
      case "type": {
        if (!args.length) throw new Error(`Usage: u ${d.key} type "text"`);
        const focus = await ev(d, `(() => { const a = document.activeElement; return !!a && a !== document.body && (a.isContentEditable || ["INPUT","TEXTAREA","SELECT"].includes(a.tagName) || a.closest(".xterm") ? "field" : "other"); })()`);
        if (!focus) throw new Error("Nothing has keyboard focus, so the text went nowhere. Click a text field first.");
        await d.page.send("Input.insertText", { text: arg });
        return afterAction(d, "type", `Typed "${arg}"` + (focus === "other" ? " (note: the focused thing is not a text field)" : "") + ".");
      }
      case "key": case "press": {
        if (!arg) throw new Error(`Usage: u ${d.key} key Enter | Escape | Tab | Meta+K | Control+K ...`);
        for (const combo of args) await key(d, combo);
        return afterAction(d, "key-" + arg, `Pressed ${args.join(", ")}.`);
      }
      case "scroll": {
        const dir = (args[0] || "down").toLowerCase();
        if (!["down", "up", "left", "right"].includes(dir)) throw new Error(`Usage: u ${d.key} scroll down|up|left|right [over <id | "text">]`);
        const over = args.slice(args[1] === "over" ? 2 : 1).join(" ");
        const p = over ? await point(d, over) : { x: d.size.w / 2, y: d.size.h / 2, desc: "the middle of the window" };
        const amount = 400;
        await mouse(d, "mouseWheel", p, { deltaX: dir === "right" ? amount : dir === "left" ? -amount : 0, deltaY: dir === "down" ? amount : dir === "up" ? -amount : 0 });
        await sleep(300);
        return afterAction(d, "scroll-" + dir, `Scrolled ${dir} over ${p.desc}.`);
      }
      case "wait": {
        const ms = Math.min(Math.max(Number(args[0]) || 1000, 0), 60_000);
        await sleep(ms);
        return afterAction(d, "wait", `Waited ${ms} ms.`);
      }
      case "back": {
        const h = await d.page.send("Page.getNavigationHistory");
        const prev = h.entries[h.currentIndex - 1];
        if (prev && prev.url.startsWith(d.url.replace(/index\.html$/, ""))) {
          await d.page.send("Page.navigateToHistoryEntry", { entryId: prev.id });
          return afterAction(d, "back", "Went back.");
        }
        const p = { x: d.size.w / 2, y: d.size.h / 2 };
        await mouse(d, "mousePressed", p, { button: "back", buttons: 8, clickCount: 1 });
        await mouse(d, "mouseReleased", p, { button: "back", buttons: 0, clickCount: 1 });
        return afterAction(d, "back", "Pressed the mouse Back button (this app window has no browser-style back history).");
      }
      case "size": case "resize": {
        const w = Number(args[0]), h = Number(args[1]);
        if (!(w >= 320 && w <= 3840 && h >= 240 && h <= 2400)) throw new Error(`Usage: u ${d.key} size <width 320-3840> <height 240-2400>`);
        await resize(d, w, h);
        await sleep(300);
        return afterAction(d, "size", `Window is now ${w}×${h}.`);
      }
      case "filepick": case "pick": {
        const open = d.picks.find((p) => p.resolve);
        if (!open) throw new Error("No file or folder picker is open on " + d.name + ".");
        let answer = null;
        if ((args[0] || "").toLowerCase() !== "cancel") {
          if (!arg) throw new Error(`Usage: u ${d.key} filepick <path>  or  u ${d.key} filepick cancel`);
          const p = pickPath(d, arg);
          if (open.kind === "folder") {
            if (existsSync(p) && !statSync(p).isDirectory()) throw new Error(`${p} is a file; this picker wants a folder.`);
            mkdirSync(p, { recursive: true });
          } else if (open.kind === "file") {
            if (!existsSync(p) || !statSync(p).isFile()) throw new Error(`There is no file at ${p}.`);
          } else mkdirSync(dirname(p), { recursive: true });
          answer = p;
        }
        d.picks.splice(d.picks.indexOf(open), 1);
        open.resolve(answer);
        return afterAction(d, "filepick", answer ? `Picked ${answer}.` : "Cancelled the picker.");
      }
      default:
        throw new Error(`Unknown command "${verb || ""}". Commands: shot, see, click, choose, rightclick, doubleclick, hover, type, key, scroll, wait, back, size, filepick. Or: u stop`);
    }
  }

  try {
    // Fake agent CLIs on PATH, so any launch of claude/codex/agy/... runs the scripted agent.
    const fakeBin = join(session, "fake-bin");
    mkdirSync(fakeBin, { recursive: true });
    const agentJs = join(HERE, "fake-agent.mjs");
    for (const p of ["claude", "codex", "agy", "grok", "opencode", "pi"]) {
      writeFileSync(join(fakeBin, p), `#!/bin/sh\nexec "${process.execPath}" "${agentJs}" ${p} "$@"\n`);
      chmodSync(join(fakeBin, p), 0o755);
    }
    writeFileSync(join(fakeBin, "century-board"), `#!/bin/sh\nexec "${exe("century-board")}" "$@"\n`);
    chmodSync(join(fakeBin, "century-board"), 0o755);
    const PATH = [fakeBin, dirname(process.execPath), process.env.PATH].join(":");

    relay = await startRelay(work);
    for (const [key, d] of Object.entries(DEVICES)) {
      // CENTURY_E2E_CODEX_STAND_IN: the host may start managed Codex runs, since `codex` first on PATH is the stand-in.
      const dev = await startDevice(work, d.name, relay, { env: { PATH, CENTURY_BLIND_BOARD: exe("century-board"), CENTURY_BLIND_OS: d.name === "PC" ? "Windows" : "macOS", CENTURY_E2E_CODEX_STAND_IN: fakeBin } });
      devices[key] = { key, ...d, dev, picks: [], notes: [], shotNo: 0 };
    }
    browser = await launch();
    for (const d of Object.values(devices)) await openPage(d);
  } catch (e) {
    writeFileSync(join(session, "failed.txt"), String(e?.stack || e));
    await shutdown(1);
  }

  // ------------------------------------------------------------------- control server --
  let queue = Promise.resolve();
  const ctl = createServer(async (req, res) => {
    const { argv } = JSON.parse((await body(req)) || "{}");
    queue = queue.then(async () => {
      const started = Date.now();
      let answer;
      try {
        answer = { ok: true, text: await Promise.race([run(argv || []), sleep(120_000).then(() => { throw new Error("The command took over 2 minutes and was abandoned."); })]) };
      } catch (e) {
        answer = { ok: false, text: "Error: " + String(e?.message || e) };
      }
      logLine(`\n[${new Date().toISOString()}] $ u ${(argv || []).map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}  (${Date.now() - started} ms)\n` + answer.text.split("\n").map((l) => "  " + l).join("\n"));
      json(res, answer);
    });
  });
  await new Promise((r) => ctl.listen(0, "127.0.0.1", r));
  const port = ctl.address().port;
  const banner = [
    "Century test session is ready.",
    "",
    "Two computers have just installed Century and opened it for the first time:",
    "  mac  a Mac       (commands: u mac ...)",
    "  pc   a Windows PC (commands: u pc ...)",
    "",
    "You were given a relay to connect them:",
    `  Relay URL:    ${relay.url}`,
    `  Relay secret: ${relay.secret}`,
    "",
    "Home folders (for file and folder pickers):",
    `  mac: ${devices.mac.dev.home}`,
    `  pc:  ${devices.pc.dev.home}`,
    "",
    `Screenshots and the command log: ${session}`,
    "Start with: tests/blind/u mac shot   or   tests/blind/u mac see",
  ].join("\n");
  writeFileSync(join(session, "ready.json"), JSON.stringify({ port, pid: process.pid, relay: { url: relay.url, secret: relay.secret }, banner }, null, 2));
  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(CURRENT, JSON.stringify({ port, pid: process.pid, session }, null, 2));
  logLine(`[${new Date().toISOString()}] session started\n` + banner.split("\n").map((l) => "  " + l).join("\n"));
}

const [cmd, ...rest] = process.argv.slice(2);
if (cmd === "start") await start(rest);
else if (cmd === "serve") await serve(rest[0]);
else await client([cmd, ...rest]);
