#!/usr/bin/env node
// Batch 2 · P2 Terminal docked as a tab in the right work panel (ui/terminal-tab.js, task-terminal.js
// "right" placement, terminal-view.js terminalMode). Frame 05 of designs/batch-2/right-panel.
// Node: placement priority, the tab markup (chips, Start shell only for the card's shell, the
// unavailable state for a missing agent terminal, key row, escaping).
// Chrome (CHROME_PATH): the real app with a fake PTY that prints numbered lines without pause.
// Checks continuous numbered output with no duplicate or skipped reads, resize, tab switch and
// resume from the saved cursor, collapse during output, exit during collapse, repeated dock /
// undock (right tab, bottom panel, Terminal view) with one xterm and one PTY per key, attach to a
// running agent terminal without a second PTY, keys only ever to the tab's own terminal, one
// placement owning focus, and closing the tab or the panel never stopping the job.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
const { terminalMode } = await import("../ui/terminal-view.js");
const TT = await import("../ui/terminal-tab.js");
const RP = await import("../ui/right-panel.js");

// ---------- placement: one dialog, one place; the view, then the right tab, then the bottom ----------
assert.equal(terminalMode({ view: "desk", taskId: "t", panelOpen: false, count: 1, right: true }), "right");
assert.equal(terminalMode({ view: "desk", taskId: "t", panelOpen: true, count: 1, right: true }), "right", "the right tab wins over the bottom panel");
assert.equal(terminalMode({ view: "terminal", taskId: "", panelOpen: false, count: 1, right: true }), "view");
assert.equal(terminalMode({ view: "desk", taskId: "t", panelOpen: true, count: 1, right: false }), "panel");
assert.equal(terminalMode({ view: "desk", taskId: "t", panelOpen: false, count: 0, right: true }), "", "nothing without a terminal");
assert.equal(terminalMode({ view: "desk", taskId: "", panelOpen: false, count: 1, right: true }), "");

// ---------- tab markup ----------
{
  const evil = '<img src=x onerror="alert(1)">';
  const t = { id: "t2", workspaceId: "w", title: "Card" };
  const s = (o = {}) => ({ workspaceId: "w", taskId: "t2", data: { workspaces: [{ id: "w", name: "ws", path: "/x" }], sessions: [{ id: "a", name: evil, workspaceId: "w" }, { id: "b", name: "Kite", workspaceId: "w" }], terminalTasks: [], terminalSignals: {}, ...o } });
  const members = [{ id: "a", name: evil }, { id: "b", name: "Kite" }];
  const none = () => "";
  // No shell yet: Start shell is the deliberate new-shell action; no chips; keys and Open in Terminal off.
  let html = TT.terminalSurface(s(), t, { key: "terminal:" }, { members, rows: none });
  assert.match(html, /data-term-slot="t2"/, "the card's task shell by default");
  assert.match(html, /No shell is open for this card[\s\S]*data-act="term-tab-new" data-id="t2"[^>]*>[\s\S]*Start shell/);
  assert.doesNotMatch(html, /data-act="term-tab-pick"/);
  assert.match(html, /data-act="term-tab-full" data-id="t2" disabled/);
  assert.equal((html.match(/class="term-key"[^>]* disabled>/g) || []).length, 5, "keys are off without a running terminal");
  // A running agent on the card and its live shell: chips with signals; Show here under the dock.
  html = TT.terminalSurface(s({ terminalTasks: ["session:a", "t2"], terminalSignals: { "session:a": { state: "working" } } }), t, { key: "terminal:" }, { members, rows: none });
  assert.match(html, /data-act="term-tab-pick" data-id="session:a" aria-pressed="false" data-note="working">[\s\S]*?&lt;img[\s\S]*?working</);
  assert.match(html, /data-act="term-tab-pick" data-id="t2" aria-pressed="true">[\s\S]*?Shell</);
  assert.doesNotMatch(html, /data-act="term-tab-pick" data-id="session:b"/, "an agent without a terminal has no chip");
  assert.doesNotMatch(html, /term-new/, "no New shell while the card's shell runs");
  assert.match(html, /Connecting to the running terminal[\s\S]*data-act="term-tab-here" data-id="t2"/);
  assert.ok(!html.includes(evil), "names are escaped");
  // Docked and running: keys and Open in Terminal on.
  html = TT.terminalSurface(s({ terminalTasks: ["t2"] }), t, { key: "terminal:" }, { members, rows: (k) => (k === "t2" ? "running" : "") });
  assert.doesNotMatch(html, /class="term-key"[^>]* disabled/);
  assert.match(html, /data-act="term-tab-full" data-id="t2">/);
  // A picked agent whose terminal is gone: unavailable, never a new shell or another session.
  html = TT.terminalSurface(s(), t, { key: "terminal:", pick: "session:b" }, { members, rows: none });
  assert.match(html, /data-term-slot="session:b"[\s\S]*data-state="unavailable"[\s\S]*Kite&#39;s terminal is not running[\s\S]*data-act="session" data-id="b"/);
  assert.doesNotMatch(html, /data-act="term-tab-new" data-id="session:b"|data-act="term-tab-here"/);
  assert.match(html, /data-act="term-tab-new" data-id="t2"[^>]*>[\s\S]*?New shell/, "New shell (the card's) stays a separate, explicit action");
  // A project without a folder has no terminal.
  html = TT.terminalSurface(s({ workspaces: [{ id: "w", name: "ws", path: "", folderless: 1 }] }), t, { key: "terminal:" }, { members, rows: none });
  assert.match(html, /has no folder, so it has no terminal/);
  assert.doesNotMatch(html, /term-tab-new/);
  // The panel renders the Terminal tab body for a terminal tab.
  const ps = { ...s(), inspectorOpen: true };
  RP.openTool(ps, "terminal");
  assert.match(RP.rightPanel(ps, t, { members }), /class="panel-tool term-tab" data-tool="terminal"/);
  assert.ok(RP.SHIPPED.has("terminal"));
  assert.deepEqual(TT.TERM_KEYS.map((k) => k[1]), ["\u001b", "\u0003", "\u001b[A", "\u001b[B", "\r"]);
}
console.log("PASS terminal tab model: right placement priority, chips, Start shell only for the card's shell, unavailable agent terminal, keys, escaping.");

// ---------------------------------------------------------------- Chrome
if (!process.env.CHROME_PATH) {
  console.log("SKIP terminal tab in Chrome (set CHROME_PATH to run it).");
  process.exit(0);
}
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const HERE = dirname(fileURLToPath(import.meta.url));
const UI = resolve(HERE, "../ui");
const OUT = join(HERE, "visual/out/terminal-tab");
mkdirSync(OUT, { recursive: true });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".png": "image/png" };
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

// A fake PTY per key: line N appears every 15 ms ("line 00001\r\n" ...), the read cursor counts
// lines, terminal.open reuses a running key's PTY like terminal.rs launch(). Jackal (session:s1, on
// card t2) is already running when the app starts. Every call is recorded.
const FAKE = `(() => {
  const P = window.__pty = { made: 0, ids: {}, start: {}, end: {}, reads: [], writes: [], resizes: [], opens: [], closes: [], text: {}, xterms: 0 };
  const line = (n) => "line " + String(n).padStart(5, "0") + "\\r\\n";
  const made = (id) => Math.min(20000, Math.floor((performance.now() - P.start[id]) / 15));
  const spawn = (key) => { const id = "pty-" + key + "-" + (++P.made); P.ids[key] = id; P.start[id] = performance.now(); return id; };
  P.exit = (key) => { const id = P.ids[key]; P.end[id] = made(id); return P.end[id]; };
  P.live = () => Object.entries(P.ids).filter(([, id]) => P.end[id] === undefined).map(([k]) => k);
  spawn("session:s1"); P.made = 0;
  const b64 = (str) => btoa(str);
  queueMicrotask(() => {
    const core = window.__TAURI__.core, real = core.invoke;
    core.invoke = async (cmd, args) => {
      const op = String(args?.op || ""), p = args?.payload || {};
      if (op === "snapshot") { const r = await real(cmd, args); return { ...r, terminalTasks: [...new Set([...(r.terminalTasks || []), ...P.live()])] }; }
      if (op === "terminal.open") {
        P.opens.push(p.taskId);
        const id = P.ids[p.taskId] && P.end[P.ids[p.taskId]] === undefined ? P.ids[p.taskId] : spawn(p.taskId);
        return { taskId: p.taskId, terminalId: id };
      }
      if (op === "terminal.read") {
        const id = p.terminalId, ended = P.end[id] !== undefined, top = ended ? P.end[id] : made(id);
        let data = ""; for (let n = p.after + 1; n <= top; n++) data += line(n);
        P.reads.push([id, p.after, top]);
        return { data: data ? b64(data) : "", next: top, exited: ended, truncated: false };
      }
      if (op === "terminal.write") { P.writes.push([p.terminalId, p.data]); return { ok: true }; }
      if (op === "terminal.resize") { P.resizes.push([p.terminalId, p.cols, p.rows]); return { ok: true }; }
      if (op === "terminal.close") { P.closes.push(p.terminalId); return { ok: true }; }
      if (/(^|\\.)(stop|kill|cancel)|Stop|Kill|Cancel/.test(op)) P.closes.push(op);
      return real(cmd, args);
    };
  });
  // Count xterms and keep what each one was given, to prove one screen per key and no repeats.
  addEventListener("load", () => {
    const T = window.Terminal, w = T.prototype.write, dec = new TextDecoder();
    const Ctor = function (...a) { const x = new T(...a); x.__n = ++P.xterms; P.text[x.__n] = ""; return x; };
    Ctor.prototype = T.prototype;
    window.Terminal = Ctor;
    T.prototype.write = function (d, cb) { if (this.__n) P.text[this.__n] += typeof d === "string" ? d : dec.decode(d); return w.call(this, d, cb); };
  });
})();`;

try {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "local", rich: true, theme: "dark", platform: "windows", view: { view: "desk", workspaceId: "ws1" } }) });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: FAKE });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  await sleep(900);
  const ev = (fn) => page.evaluate(`(${fn})()`);
  const until = async (fn, what, ms = 5000) => { for (let t = 0; t < ms; t += 50) { if (await ev(fn)) return; await sleep(50); } throw Error("Timed out: " + what); };
  const click = async (sel) => { await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw Error("no " + ${JSON.stringify(sel)}); el.click(); return true; })()`); await sleep(120); };
  const key = async (k, code, vk, modifiers = 0, text) => { for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type: type === "keyDown" && !text ? "rawKeyDown" : type, key: k, code, modifiers, windowsVirtualKeyCode: vk, ...(type === "keyDown" && text ? { text } : {}) }); await sleep(80); };
  const P = () => ev(() => window.__pty);
  const dock = () => ev(() => { const d = document.querySelector("#terminal-dock"); return d ? { open: d.open, mode: d.dataset.mode, task: d.dataset.terminalTask, state: d.dataset.terminalState } : null; });
  const geo = () => ev(() => { const d = document.querySelector("#terminal-dock").getBoundingClientRect(), s = document.querySelector("#sheet .work-panel [data-term-slot]")?.getBoundingClientRect(); return s && { d: [d.left, d.top, d.width, d.height].map(Math.round), s: [s.left, s.top, s.width, s.height].map(Math.round) }; });
  const readsOf = async (id) => (await P()).reads.filter((r) => r[0] === id);

  // ---- Open the card, then Terminal from the launcher: nothing starts by itself ----
  await click('.rail [data-act="task"][data-id="t2"]');
  await until(() => document.querySelector("#sheet[open] .work-panel"), "card t2 with its panel");
  await click("#sheet .panel-add");
  const row = await ev(() => { const b = document.querySelector('#sheet .launch-row[data-id="terminal"]'); return [b.disabled, b.querySelector(".launch-hint").textContent]; });
  assert.deepEqual(row, [false, "This card's folder"], "the launcher's Terminal entry is live");
  await click('#sheet .launch-row[data-id="terminal"]');
  await until(() => document.querySelector('#sheet .work-panel[data-surface="tool"] [data-term-slot="t2"]'), "Terminal tab for the card's shell");
  assert.equal((await P()).opens.length, 0, "opening the tab never starts a shell");
  assert.equal((await dock())?.open || false, false);
  assert.match(await ev(() => document.querySelector("#sheet [data-term-slot]").textContent), /No shell is open for this card/);
  assert.equal(await ev(() => document.querySelector('#sheet .term-chip[data-id="session:s1"]')?.textContent || ""), "Jackal", "Jackal's running terminal is a chip");

  // ---- Start shell (the deliberate action): docked over the slot, output flows ----
  await click('#sheet [data-act="term-tab-new"][data-id="t2"]');
  await until(() => { const d = document.querySelector("#terminal-dock"); return d?.open && d.dataset.mode === "right" && d.dataset.terminalState === "running" && d.dataset.terminalTask === "t2"; }, "card shell docked in the right tab");
  const shell = (await P()).ids.t2;
  assert.equal((await P()).made, 1);
  let g = await geo();
  assert.ok(g.d.every((v, i) => Math.abs(v - g.s[i]) <= 1), "the dock covers exactly the slot " + JSON.stringify(g));
  assert.equal(await ev(() => document.querySelector("#app-shell > .frame").contains(document.querySelector("#terminal-dock"))), true, "the dialog stays in its stable parent");
  assert.equal(await ev(() => { const r = document.querySelector("#sheet .term-tab-head").getBoundingClientRect(), k = document.querySelector("#sheet .term-tab-keys").getBoundingClientRect(), d = document.querySelector("#terminal-dock").getBoundingClientRect(); return r.bottom <= d.top + 1 && k.top >= d.bottom - 1; }), true, "chips and keys stay exposed");
  await until(() => document.querySelector("#terminal-dock .terminal-screen:not([hidden])")?.textContent.includes("line 0"), "numbered output on screen");
  await sleep(500);

  // ---- Resize: the slot is observed, the PTY follows ----
  const before = (await P()).resizes.filter((r) => r[0] === shell).at(-1) || [shell, 0, 0];
  await page.evaluate(`document.querySelector('#sheet .divider-context').focus()`);
  for (let i = 0; i < 6; i++) await key("ArrowLeft", "ArrowLeft", 37);
  await until(() => { const r = window.__pty.resizes.filter((x) => x[0] === window.__pty.ids.t2).at(-1); return r && r[1] > 0; }, "terminal.resize after the panel widens");
  const after = (await P()).resizes.filter((r) => r[0] === shell).at(-1);
  assert.ok(after[1] > before[1], "more columns when the panel is wider " + JSON.stringify([before, after]));
  await sleep(100);
  g = await geo();
  assert.ok(g.d.every((v, i) => Math.abs(v - g.s[i]) <= 1), "the dock follows the slot " + JSON.stringify(g));
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 1, mobile: false });
  await sleep(300);
  g = await geo();
  assert.ok(g.d.every((v, i) => Math.abs(v - g.s[i]) <= 1), "and the window " + JSON.stringify(g));
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(200);

  // ---- Typing and the key row go to this shell only ----
  await ev(() => { document.querySelector("#terminal-dock .terminal-screen:not([hidden]) .xterm-helper-textarea").focus(); return true; });
  await key("l", "KeyL", 76, 0, "l");
  await click('#sheet [data-act="term-tab-key"][data-key="1"]');
  await until(() => window.__pty.writes.some((w) => w[1] === "\u0003"), "Ctrl C from the key row");
  assert.deepEqual([...new Set((await P()).writes.map((w) => w[0]))], [shell], "keys only to the docked shell");

  // ---- Tab switch hides (no reads), coming back resumes from the saved cursor ----
  await click('#sheet .panel-bar [data-act="panel-tab"][data-id="details"]');
  await until(() => !document.querySelector("#terminal-dock").open, "Details hides the terminal");
  assert.equal(await ev(() => document.querySelector("#terminal-dock").contains(document.activeElement)), false, "focus left the hidden terminal");
  await sleep(150);
  let n = (await readsOf(shell)).length;
  await sleep(500);
  assert.equal((await readsOf(shell)).length, n, "no reads while the tab is hidden");
  await click('#sheet .panel-bar [data-act="panel-tab"][data-id="terminal:"]');
  await until(() => { const d = document.querySelector("#terminal-dock"); return d.open && d.dataset.mode === "right"; }, "back on the Terminal tab");
  await sleep(300);
  assert.ok((await readsOf(shell)).length > n, "reading resumed");

  // ---- Repeated dock / undock: right tab, bottom panel (Ctrl+`), Terminal view, right again ----
  for (let i = 0; i < 3; i++) {
    await click('#sheet .panel-bar [data-act="panel-tab"][data-id="details"]');
    await until(() => !document.querySelector("#terminal-dock").open, "undocked " + i);
    await ev(() => { document.getElementById("message")?.focus(); return true; });
    await key("`", "Backquote", 192, 2);
    await until(() => { const d = document.querySelector("#terminal-dock"); return d.open && d.dataset.mode === "panel" && d.dataset.terminalTask === "t2"; }, "bottom panel " + i);
    await click('#sheet .panel-bar [data-act="panel-tab"][data-id="terminal:"]');
    await until(() => { const d = document.querySelector("#terminal-dock"); return d.open && d.dataset.mode === "right"; }, "right again " + i);
    assert.equal(await ev(() => document.querySelector("#app-shell > .frame").dataset.term), "right", "one placement at a time");
    await click('#sheet [data-act="term-tab-full"][data-id="t2"]');
    await until(() => document.querySelector("#terminal-dock").dataset.mode === "view" && document.body.dataset.screen === "terminal", "Terminal view " + i);
    await click('#terminal-dock [data-terminal-action="minimize"]');
    await until(() => { const d = document.querySelector("#terminal-dock"); return document.querySelector("#sheet").open && d.open && d.dataset.mode === "right"; }, "back in the right tab " + i);
  }
  let p = await P();
  assert.deepEqual(p.opens, ["t2"], "one terminal.open in all of that");
  assert.equal(p.made, 1, "no duplicate PTY");
  assert.equal(p.xterms, 1, "one xterm");

  // ---- Attach a running agent terminal (Jackal): same PTY, no new one; keys stay per terminal ----
  await click('#sheet [data-act="term-tab-pick"][data-id="session:s1"]');
  await until(() => { const d = document.querySelector("#terminal-dock"); return d.open && d.dataset.mode === "right" && d.dataset.terminalTask === "session:s1" && d.dataset.terminalState === "running"; }, "Jackal docked");
  p = await P();
  assert.deepEqual(p.opens, ["t2", "session:s1"]);
  assert.equal(p.made, 1, "attaching reused Jackal's running PTY");
  assert.equal(await ev(() => document.querySelector('#sheet .term-chip[aria-pressed="true"]').dataset.id), "session:s1");
  await until(() => document.activeElement?.closest?.("#terminal-dock"), "picking a chip focuses that terminal");
  await click('#sheet [data-act="term-tab-key"][data-key="4"]');
  await until(() => window.__pty.writes.some((w) => w[0] === window.__pty.ids["session:s1"] && w[1] === "\r"), "Enter to Jackal");
  assert.equal((await P()).writes.filter((w) => w[1] === "\r" && w[0] === shell).length, 0, "never to the other session");
  await sleep(300);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  await page.evaluate(`document.documentElement.style.caretColor = "transparent"`);
  writeFileSync(join(OUT, "05-terminal-tab.png"), Buffer.from((await page.send("Page.captureScreenshot", { format: "png" })).data, "base64"));
  await click('#sheet [data-act="term-tab-pick"][data-id="t2"]');
  await until(() => document.querySelector("#terminal-dock").dataset.terminalTask === "t2", "back to the shell");

  // ---- Collapse during output, then close the tab: the job keeps running ----
  await click('#sheet .panel-bar [data-act="desk-inspector"]');
  await until(() => !document.querySelector("#terminal-dock").open && document.querySelector("#sheet .panel-strip"), "collapsed to the strip");
  await sleep(150);
  n = (await readsOf(shell)).length;
  await sleep(400);
  assert.equal((await readsOf(shell)).length, n, "no reads while collapsed");
  await click("#sheet .panel-strip .strip-toggle");
  await until(() => document.querySelector("#terminal-dock").open && document.querySelector("#terminal-dock").dataset.mode === "right", "reopened");
  await click('#sheet .panel-bar [data-act="panel-close"][data-id="terminal:"]');
  await until(() => !document.querySelector("#terminal-dock").open, "tab closed");
  await sleep(300);
  await click("#sheet .panel-add");
  await click('#sheet .launch-row[data-id="terminal"]');
  await until(() => document.querySelector("#terminal-dock").open && document.querySelector("#terminal-dock").dataset.terminalTask === "t2", "the same shell is back in a new tab");
  assert.deepEqual((await P()).opens, ["t2", "session:s1"], "no new terminal.open");

  // ---- Exit during collapse ----
  await click('#sheet .panel-bar [data-act="desk-inspector"]');
  await until(() => !document.querySelector("#terminal-dock").open, "collapsed again");
  await sleep(200);
  const last = await ev(() => window.__pty.exit("t2"));
  await sleep(300);
  await click("#sheet .panel-strip .strip-toggle");
  await until(() => document.querySelector("#terminal-dock").dataset.terminalState === "exited", "the exit shows on return");
  assert.equal(await ev(() => { const x = document.querySelector("#terminal-dock .terminal-exit"); return !x.hidden && x.textContent.includes("The shell exited."); }), true);
  await sleep(300);

  // ---- Continuous numbered output: no duplicate, skipped or overlapping reads ----
  p = await P();
  for (const id of [shell, p.ids["session:s1"]]) {
    const reads = p.reads.filter((r) => r[0] === id);
    for (let i = 1; i < reads.length; i++) assert.equal(reads[i][1], reads[i - 1][2], id + ": each read starts at the last cursor (read " + i + ")");
  }
  const text = p.text[1];
  const nums = [...text.matchAll(/line (\d{5})/g)].map((m) => Number(m[1]));
  assert.equal(nums.length, last, "every line once, up to the exit");
  assert.ok(nums.every((v, i) => v === i + 1), "lines 1.." + last + " in order");
  assert.ok(last > 100, "output kept flowing: " + last + " lines");
  assert.equal(p.xterms, 2, "one xterm per terminal (shell, Jackal)");
  assert.deepEqual(p.closes, [], "no terminal.close or stop: views never end a job");
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`PASS terminal tab in Chrome: Terminal from the launcher, Start shell, dock over the slot, ${last} numbered lines with no duplicate reads, resize (panel and window), tab switch and resume, 3x dock / undock (right, bottom, view) with 1 PTY and 1 xterm, attach to Jackal's running PTY, keys only to their own terminal, collapse and close during output, exit during collapse, no stop. Screenshot: tests/visual/out/terminal-tab/05-terminal-tab.png`);
} finally {
  await browser.close();
  server.close();
}
