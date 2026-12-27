// R9 Terminal: pure placement / status helpers (ui/terminal-view.js), the view's empty state, and,
// when CHROME_PATH is set, the real dock in the real app with a fake PTY (tests/visual/fixtures.mjs):
// Terminal view vs task panel, every terminal.* call, input, quick launch, tabs, Esc, Ctrl+`, End,
// Start new shell, and the Windows caption buttons staying in the title bar.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, extname, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  QUICK_LAUNCHERS, boardCommands, isAgentTab, terminalMode, panelHeight, terminalStatus,
  terminalPhase, endLabel, exitNote, signalNote, terminalPage,
} from "../ui/terminal-view.js";

// Quick launch keeps the six tools and the four board commands; PowerShell reads $env.
assert.deepEqual(QUICK_LAUNCHERS.map((x) => x.cmd), ["agy", "claude", "codex", "opencode", "pi", "grok"]);
assert.ok(QUICK_LAUNCHERS.every((x) => x.logo.startsWith("assets/providers/")));
assert.deepEqual(boardCommands(false).map((x) => x.cmd), ['century-board thread "$CENTURY_TASK_ID"', 'century-board members "$CENTURY_TASK_ID"', 'century-board steps "$CENTURY_TASK_ID"', "century-board inbox"]);
assert.equal(boardCommands(true)[0].cmd, "century-board thread $env:CENTURY_TASK_ID");
assert.equal(isAgentTab("session:s1"), true);
assert.equal(isAgentTab("ws:w"), false);

// Placement: the view anywhere it is asked for; the panel only in a task and only when opened; nothing without a terminal.
assert.equal(terminalMode({ view: "terminal", taskId: "", panelOpen: false, count: 1 }), "view");
assert.equal(terminalMode({ view: "terminal", taskId: "", panelOpen: false, count: 0 }), "");
assert.equal(terminalMode({ view: "desk", taskId: "t", panelOpen: true, count: 2 }), "panel");
assert.equal(terminalMode({ view: "desk", taskId: "t", panelOpen: false, count: 2 }), "");
assert.equal(terminalMode({ view: "desk", taskId: "", panelOpen: true, count: 2 }), "");
assert.equal(terminalMode({ view: "board", taskId: "t", panelOpen: true, count: 2 }), "");

// Panel height: 42 % of the main column, 160 to 420 px, leaving 200 px for the conversation.
assert.equal(panelHeight(842), 354);
assert.equal(panelHeight(532), 223);
assert.equal(panelHeight(2000), 420);
assert.equal(panelHeight(300), 160);

// Status line and phases (the Windows E2E waits for data-terminal-state="running").
const row = (o = {}) => ({ options: { taskId: "t1" }, id: "x", ...o });
assert.deepEqual(terminalStatus(row({ id: null })), { text: "Starting…", tone: "muted" });
assert.deepEqual(terminalStatus(row()), { text: "Connected", tone: "ok" });
assert.deepEqual(terminalStatus(row(), "attention"), { text: "Needs input", tone: "warn" });
assert.deepEqual(terminalStatus(row(), "working"), { text: "Working", tone: "work" });
assert.deepEqual(terminalStatus(row(), "unread"), { text: "New output", tone: "info" });
assert.deepEqual(terminalStatus(row({ exited: true })), { text: "Shell exited", tone: "muted" });
assert.deepEqual(terminalStatus(row({ exited: true, options: { taskId: "session:s" } })), { text: "Agent exited", tone: "muted" });
assert.deepEqual(terminalStatus(row({ closing: true })), { text: "Closing…", tone: "muted" });
assert.deepEqual(terminalStatus(row({ failed: true, id: null, error: "no shell" })), { text: "Could not start", tone: "danger" });
assert.deepEqual(terminalStatus(row({ error: "The terminal connection was interrupted." })), { text: "Connection problem", tone: "danger" });
assert.equal(terminalPhase(row({ id: null })), "starting");
assert.equal(terminalPhase(row()), "running");
assert.equal(terminalPhase(row({ exited: true })), "exited");
assert.equal(terminalPhase(row({ failed: true })), "failed");

// End: one click (no confirm), Close tab once it ended; agent tabs say agent.
assert.equal(endLabel(row()), "End shell");
assert.equal(endLabel(row({ options: { taskId: "session:s" } })), "End agent");
assert.equal(endLabel(row({ exited: true })), "Close tab");
assert.equal(endLabel(row({ failed: true })), "Close tab");
assert.equal(endLabel(row(), true), "End this shell");

// Banner: full error text (renderer / shell / interrupted copy is the backend's or today's).
assert.equal(exitNote(row()), "");
assert.equal(exitNote(row({ exited: true })), "The shell exited.");
assert.equal(exitNote(row({ exited: true, options: { taskId: "session:s" } })), "The agent exited. Its transcript stays on the session.");
assert.equal(exitNote(row({ failed: true, error: "Century could not identify this task’s shell." })), "Century could not identify this task’s shell.");
assert.equal(exitNote(row({ error: "The terminal connection was interrupted." })), "The terminal connection was interrupted.");
assert.equal(signalNote("attention"), "needs input");
assert.equal(signalNote(""), "");

// Empty state: escaped project name, Open terminal for a real folder, Attach folder for a folderless one.
const ws = (o) => ({ data: { workspaces: [{ id: "w1", name: "<ws> & co", path: "/x", sample: 0, folderless: 0, ...o }] }, workspaceId: "w1" });
const open = terminalPage(ws({}));
assert.match(open, /No terminal open/);
assert.match(open, /&lt;ws&gt; &amp; co/);
assert.doesNotMatch(open, /<ws>/);
assert.match(open, /data-act="workspace-terminal" data-id="w1"/);
assert.match(open, /data-act="nav" data-view="sessions"/);
assert.match(terminalPage(ws({ folderless: 1, path: "" })), /Attach a folder to this project[\s\S]*data-act="attach-project" data-id="w1"/);
assert.doesNotMatch(terminalPage(ws({ sample: 1 })), /workspace-terminal|attach-project/);
assert.equal(terminalPage(ws({}), { count: 2 }), '<section class="tv-page" aria-hidden="true"></section>');
console.log("PASS terminal placement, panel height, status, end and banner copy, quick launch commands, empty state.");

if (!process.env.CHROME_PATH) {
  console.log("SKIP terminal DOM check (set CHROME_PATH to run it in Chrome).");
  process.exit(0);
}

const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../ui");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
  if (!(file === UI || file.startsWith(UI + sep)) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await launch();

async function app(platform, size = { width: 1360, height: 880 }) {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "local", theme: "dark", platform, view: { view: "desk", workspaceId: "ws1" }, termMode: "attention" }) });
  // Record every terminal.* payload the UI sends.
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__term = []; queueMicrotask(() => { const core = window.__TAURI__.core, real = core.invoke; core.invoke = (cmd, args) => { if (String(args?.op).startsWith("terminal.")) window.__term.push([args.op, args.payload]); return real(cmd, args); }; });` });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  await sleep(1000);
  const ev = (fn) => page.evaluate(`(${fn})()`);
  const until = async (fn, what, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (await ev(fn)) return; await sleep(50); } throw Error("Timed out: " + what); };
  const click = (sel) => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw Error("no " + ${JSON.stringify(sel)}); el.click(); return true; })()`);
  const key = async (key, code, modifiers = 0, vk = 0, text) => {
    for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type: type === "keyDown" && text ? "keyDown" : type, key, code, modifiers, windowsVirtualKeyCode: vk, ...(type === "keyDown" && text ? { text } : {}) });
  };
  const calls = () => ev(() => window.__term.map(([op, p]) => op + (p.terminalId ? ":" + p.terminalId : p.taskId ? ":" + p.taskId : "")));
  return { page, ev, until, click, key, calls, errors };
}

try {
  // ---- Terminal view from the sidebar, macOS ----
  const a = await app("macos");
  await a.click('#nav [data-act="sidebar-terminal"]');
  await a.until(() => document.querySelector("#terminal-dock")?.dataset.terminalState === "running", "shell running");
  assert.equal(await a.ev(() => document.body.dataset.screen), "terminal");
  assert.equal(await a.ev(() => document.querySelector("#terminal-dock").parentElement.matches("#app-shell > .frame")), true, "dock lives in the main column, not #page");
  assert.equal(await a.ev(() => document.querySelector("#terminal-dock").open && !document.querySelector("#terminal-dock").matches(":modal")), true, "non-modal");
  assert.equal(await a.ev(() => document.querySelector("#terminal-dock").dataset.mode), "view");
  assert.equal(await a.ev(() => document.querySelector("#nav [data-act=sidebar-terminal]").getAttribute("aria-current")), "page");
  assert.match(await a.ev(() => document.querySelector("#crumbs").textContent), /Terminal/);
  await a.until(() => document.querySelector(".terminal-screen:not([hidden])")?.textContent.includes("git status --short"), "output rendered");
  // Monospace screen with real cell metrics.
  const font = await a.ev(() => { const r = document.querySelector(".terminal-screen:not([hidden]) .xterm-rows"); const cs = getComputedStyle(r); return { family: cs.fontFamily, size: cs.fontSize }; });
  assert.match(font.family, /Century Mono/);
  assert.equal(font.size, "13px");
  let c = await a.calls();
  assert.equal(c[0], "terminal.open:ws:ws1");
  assert.ok(c.includes("terminal.read:term-ws:ws1"));
  // The opened size was fitted to the view, and a later resize follows the window.
  const opened = await a.ev(() => window.__term.find(([op]) => op === "terminal.open")[1]);
  assert.ok(opened.cols > 80 && opened.rows > 24, "fitted before terminal.open: " + JSON.stringify(opened));
  await a.page.send("Emulation.setDeviceMetricsOverride", { width: 1040, height: 720, deviceScaleFactor: 1, mobile: false });
  await a.until(() => window.__term.some(([op]) => op === "terminal.resize"), "terminal.resize after the window shrinks");
  // Typing goes to terminal.write; quick launch writes the command + Enter.
  await a.ev(() => { document.querySelector(".terminal-screen:not([hidden]) .xterm-helper-textarea").focus(); return true; });
  await a.key("l", "KeyL", 0, 76, "l");
  await a.key("s", "KeyS", 0, 83, "s");
  await a.until(() => window.__term.filter(([op]) => op === "terminal.write").map(([, p]) => p.data).join("") === "ls", "keys reach terminal.write");
  await a.click('#terminal-dock [data-quick-launch="claude"]');
  await a.until(() => window.__term.some(([op, p]) => op === "terminal.write" && p.data === "claude\r"), "quick launch writes claude");
  await a.click('#terminal-dock [data-quick-launch="board-inbox"]');
  await a.until(() => window.__term.some(([op, p]) => op === "terminal.write" && p.data === "century-board inbox\r"), "board command");
  // Esc inside xterm stays with the shell.
  await a.ev(() => { document.querySelector(".terminal-screen:not([hidden]) .xterm-helper-textarea").focus(); return true; });
  await a.key("Escape", "Escape", 0, 27);
  await sleep(150);
  assert.equal(await a.ev(() => document.querySelector("#terminal-dock").open), true, "Esc in the shell does not hide it");
  // A second tab (+), ← → between tabs.
  await a.click("#terminal-dock .terminal-new");
  await a.until(() => document.querySelectorAll("#terminal-dock [role=tab]").length === 1, "same project shell is reused");
  // Esc on the chrome hides the view and goes back (Home).
  await a.ev(() => { document.querySelector("#terminal-dock [role=tab]").focus(); return true; });
  await a.key("Escape", "Escape", 0, 27);
  await a.until(() => !document.querySelector("#terminal-dock").open && document.body.dataset.screen === "desk", "Esc hides the view and returns");
  assert.equal(await a.ev(() => document.querySelector("#app-shell > .frame").dataset.term), undefined);
  // The sidebar row brings it back without a new shell.
  await a.click('#nav [data-act="sidebar-terminal"]');
  await a.until(() => document.querySelector("#terminal-dock").open, "sidebar brings it back");
  assert.equal((await a.calls()).filter((x) => x.startsWith("terminal.open")).length, 1);

  // ---- Task panel ----
  await a.click('.rail [data-act="task"][data-id="t2"]');
  await a.until(() => document.querySelector("#sheet[open] .conv-acts [data-act=task-terminal]"), "task open");
  assert.equal(await a.ev(() => document.querySelector("#terminal-dock").open), false, "the view's terminal does not follow into a task");
  await a.click('#sheet .conv-acts [data-act="task-terminal"][data-id="t2"]');
  await a.until(() => document.querySelector("#terminal-dock").dataset.terminalState === "running" && document.querySelector("#terminal-dock").dataset.terminalTask === "t2", "task shell running");
  assert.equal(await a.ev(() => document.querySelector("#terminal-dock").dataset.mode), "panel");
  assert.equal(await a.ev(() => document.querySelector("#sheet").open), true, "the conversation stays");
  assert.equal(await a.ev(() => document.querySelectorAll("#terminal-dock [role=tab]").length), 2);
  // Panel geometry: as wide as the conversation column, composer above it.
  const geo = await a.ev(() => { const d = document.querySelector("#terminal-dock").getBoundingClientRect(), r = document.querySelector("#sheet .desk-reading").getBoundingClientRect(), m = document.querySelector("#sheet form[data-form=message]")?.getBoundingClientRect(); return { dl: d.left, dr: d.right, rl: r.left, rr: r.right, top: d.top, composer: m?.bottom }; });
  assert.ok(Math.abs(geo.dl - geo.rl) < 2 && Math.abs(geo.dr - geo.rr) < 2, "panel width = reading column " + JSON.stringify(geo));
  assert.ok(geo.composer <= geo.top, "composer above the panel " + JSON.stringify(geo));
  // ← → on the tabs.
  await a.ev(() => { document.querySelector('#terminal-dock [role=tab][aria-selected="true"]').focus(); return true; });
  await a.key("ArrowLeft", "ArrowLeft", 0, 37);
  await a.until(() => document.querySelector('#terminal-dock [role=tab][aria-selected="true"]')?.dataset.terminalTask === "ws:ws1" && document.activeElement?.dataset.terminalTask === "ws:ws1", "← selects the other tab");
  await a.key("ArrowRight", "ArrowRight", 0, 39);
  await a.until(() => document.querySelector("#terminal-dock").dataset.terminalTask === "t2", "→ back");
  // Ctrl+` hides the panel (focus in xterm) and brings it back (focus in the composer).
  await a.ev(() => { document.querySelector(".terminal-screen:not([hidden]) .xterm-helper-textarea").focus(); return true; });
  const writes = (await a.calls()).filter((x) => x.startsWith("terminal.write")).length;
  await a.key("`", "Backquote", 2, 192);
  await a.until(() => !document.querySelector("#terminal-dock").open, "Ctrl+` hides the panel");
  assert.equal((await a.calls()).filter((x) => x.startsWith("terminal.write")).length, writes, "Ctrl+` is not typed into the shell");
  assert.equal(await a.ev(() => document.activeElement?.id), "message");
  await a.key("`", "Backquote", 2, 192);
  await a.until(() => document.querySelector("#terminal-dock").open && document.querySelector("#terminal-dock").dataset.mode === "panel", "Ctrl+` shows it again");
  // Expand → Terminal view; Hide → back to the task with the panel.
  await a.click('#terminal-dock [data-terminal-action="expand"]');
  await a.until(() => document.querySelector("#terminal-dock").dataset.mode === "view" && document.body.dataset.screen === "terminal", "expand");
  await a.click('#terminal-dock [data-terminal-action="minimize"]');
  await a.until(() => document.querySelector("#sheet").open && document.querySelector("#terminal-dock").dataset.mode === "panel" && document.querySelector("#terminal-dock").open, "back to the task");
  // End (one click each), as the Windows E2E does; the last close hides the dock.
  await a.click('#terminal-dock [data-terminal-action="end"]');
  await a.until(() => document.querySelectorAll("#terminal-dock [role=tab]").length === 1, "end one tab");
  assert.ok((await a.calls()).includes("terminal.close:term-t2"));
  await a.click('#terminal-dock [data-terminal-action="end"]');
  await a.until(() => !document.querySelector("#terminal-dock").open, "last tab closes the dock");
  assert.ok((await a.calls()).includes("terminal.close:term-ws:ws1"));
  // The Terminal view with nothing open shows its empty state.
  await a.click('#nav [data-act="sidebar-terminal"]');
  await a.until(() => document.querySelector("#terminal-dock").open, "sidebar opens a new shell");
  await a.click('#terminal-dock [data-terminal-action="end"]');
  await a.until(() => document.querySelector("#page .tv-empty"), "empty state after the last shell ends");
  assert.match(await a.ev(() => document.querySelector("#nav [data-act=sidebar-terminal]").textContent), /Terminal/);
  assert.deepEqual(a.errors, []);
  await a.page.close();

  // ---- Windows: caption buttons stay in the title bar while a terminal is open ----
  const w = await app("windows");
  await w.click('#nav [data-act="sidebar-terminal"]');
  await w.until(() => document.querySelector("#terminal-dock")?.dataset.terminalState === "running", "shell running (win)");
  await sleep(200);
  assert.equal(await w.ev(() => document.querySelector("#window-actions")?.parentElement?.id), "caption-slot");
  assert.equal(await w.ev(() => { const r = document.querySelector("#terminal-dock").getBoundingClientRect(); return r.top >= document.querySelector(".topbar").getBoundingClientRect().bottom - 1; }), true, "dock below the title bar");
  assert.deepEqual(w.errors, []);
  await w.page.close();
  console.log("PASS terminal view and task panel in Chrome: terminal.open/read/write/resize/close, quick launch, tabs ← →, Esc, Ctrl+`, expand/back, End, empty state, Windows caption buttons.");
} finally {
  await browser.close();
  server.close();
}
