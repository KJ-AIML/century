#!/usr/bin/env node
// Batch 2 · P1 right work panel shell (ui/right-panel.js, views.js drawer, workbench.js clampPane).
// Logic: tabs per workspace + task keyed by tool + resource (reopen selects), close / close others /
// close all (Details stays), overflow layout, persistence validation, width clamp to 60%.
// Markup: pinned Details tab holding Files / Steps / People / Card, launcher (5 tools, Background
// tasks with live status, Side question = Ask a participant), 44 px strip when closed, escaping.
// Chrome (CHROME_PATH): the same in the real app with the visual fixtures, open / reselect / close
// tabs, "N more" menu, collapse to the strip and reopen, drag/keyboard width up to 60%, Esc returns
// focus to the opener, and no job is stopped by any of it. Screenshots go to
// tests/visual/out/right-panel/ (git-ignored) for comparison with designs/batch-2 frames.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const memory = new Map();
globalThis.localStorage = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };

const RP = await import("../ui/right-panel.js");
const { clampPane } = await import("../ui/workbench.js");
const { drawer } = await import("../ui/views.js");
const { setChatLang } = await import("../ui/chat-th.js");

// ---------- model: tabs per workspace + task, keyed by tool + resource ----------
{
  const s = { workspaceId: "w", taskId: "a" };
  assert.equal(RP.activeSurface(s), "details", "Details is the default surface");
  assert.equal(RP.openTool(s, "review"), "review:");
  assert.equal(RP.openTool(s, "file", "docs/a.md", "a.md"), "file:docs/a.md");
  assert.equal(RP.openTool(s, "review"), "review:", "reopening a tool selects its tab");
  assert.equal(RP.panelOf(s).tabs.length, 2, "no duplicate tab");
  assert.equal(RP.activeSurface(s), "review:");
  assert.equal(RP.openTool(s, "nope"), "", "unknown tools are refused");
  RP.openTool(s, "file", "docs/b.md", "b.md");
  assert.equal(RP.panelOf(s).tabs.length, 3, "a different resource is a different tab");
  // Another task keeps its own tabs.
  const other = { ...s, taskId: "b", rightPanel: s.rightPanel };
  assert.equal(RP.panelOf(other).tabs.length, 0);
  RP.openTool(other, "terminal");
  assert.equal(RP.panelOf(s).tabs.length, 3);
  // Close: the tab before it becomes active; closing an inactive tab keeps the selection.
  assert.equal(RP.closeTab(s, "file:docs/b.md"), "file:docs/a.md");
  RP.selectSurface(s, "review:");
  assert.equal(RP.closeTab(s, "file:docs/a.md"), "review:");
  assert.equal(RP.closeTab(s, "review:"), "details", "last tab closed: Details");
  RP.openTool(s, "review"); RP.openTool(s, "browser"); RP.openTool(s, "terminal");
  RP.closeOtherTabs(s, "browser:");
  assert.deepEqual(RP.panelOf(s).tabs.map((t) => t.key), ["browser:"]);
  RP.closeAllTabs(s);
  assert.deepEqual([RP.panelOf(s).tabs.length, RP.activeSurface(s)], [0, "details"], "Close all tabs: Details stays");
  assert.equal(RP.selectSurface(s, "launcher"), "launcher");
  assert.equal(RP.selectSurface(s, "gone:"), "details", "unknown surfaces fall back to Details");
}

// ---------- overflow layout (frame 02) ----------
{
  const tabs = ["review", "file", "terminal", "browser", "file", "file"].map((tool, i) => ({ key: tool + ":" + i, tool, resource: String(i), title: tool }));
  let l = RP.tabLayout(tabs, tabs[3].key, 520);
  assert.ok(l.shown.some((t) => t.key === tabs[3].key), "the active tab is always shown");
  assert.ok(l.more.length >= 1 && l.more.length < tabs.length, "some tabs go to N more at 520 px");
  assert.equal(l.shown.length + l.more.length, tabs.length);
  l = RP.tabLayout(tabs, "details", 864);
  assert.equal(l.more.length, 0, "everything fits at 864 px");
  assert.equal(RP.tabLayout(tabs.slice(0, 4), tabs[3].key, 520).more.length, 0, "4 tabs fit at 520 px");
  l = RP.tabLayout(tabs, tabs[0].key, 300);
  assert.equal(l.narrow, true, "300 px is narrow (frame 07a)");
  assert.ok(l.shown.some((t) => t.key === tabs[0].key));
}

// ---------- width: 182 px up to 60% of the window ----------
assert.equal(clampPane("context", 5000, 1440), 864, "max is 60% of the window");
assert.equal(clampPane("context", 700, 1440), 700, "680-700 px diffs fit (frame 04)");
assert.equal(clampPane("context", 10, 1440), 182, "min stays 182 px");
assert.equal(clampPane("context", 5000, 1000), 600);
assert.equal(clampPane("rail", 5000, 1440), 360, "the sidebar keeps its own limit");

// ---------- persistence is validated ----------
{
  const evil = '<img src=x onerror=alert(1)>';
  const loaded = RP.loadPanels(JSON.stringify({ "w/a": { tabs: [{ tool: "review", resource: "", title: evil }, { tool: "rm -rf", resource: "x" }, null], active: "review:" }, "w/b": { tabs: "x" }, "w/c": { tabs: [], active: "<b>" } }));
  assert.deepEqual(Object.keys(loaded), ["w/a", "w/c"]);
  assert.deepEqual(loaded["w/a"].tabs.map((t) => t.key), ["review:"], "unknown tools are dropped");
  assert.equal(loaded["w/c"].active, "details");
  assert.deepEqual(RP.loadPanels("not json"), {});
  const s = { workspaceId: "w", taskId: "a", rightPanel: { byCtx: loaded } };
  RP.savePanels(s);
  assert.deepEqual(JSON.parse(memory.get(RP.PANEL_STORE))["w/a"].tabs[0].tool, "review");
  const bar = RP.panelBar(s);
  assert.ok(!bar.includes("<img"), "tab titles are escaped");
}

// ---------- markup in the conversation (views.js drawer) ----------
const now = Date.now();
const evil = '<img src=x onerror="alert(1)">';
const sessions = [
  { id: "c", workspaceId: "w", provider: "Codex", name: "Codex-EH", status: "working", mode: "managed", runId: "r1", updatedAt: now - 120000 },
  { id: "m", workspaceId: "w", provider: "Claude", name: "Claude-EH", status: "review", mode: "managed", runId: "r2", updatedAt: now - 840000 },
  { id: "x", workspaceId: "w", provider: "Grok", name: evil, status: "idle", mode: "managed", runId: "r3" },
];
const card = { id: "t", workspaceId: "w", title: "Right panel", goal: "", stage: "open" };
const chat = { id: "g", workspaceId: "w", title: "#chat", goal: "", stage: "in_progress" };
const base = (extra = {}) => ({
  workspaceId: "w", taskId: "t", threadFor: "t", thread: [], settings: {}, inspectorOpen: true, inspectorTab: "evidence",
  data: {
    workspaces: [{ id: "w", name: "ws", path: "/tmp/ws" }], sessions, tasks: [card, chat], inputs: [], messages: [],
    requests: [{ id: "q1", workspaceId: "w", taskId: "t", sessionId: "m", runId: "r2", label: "Approve: git push origin s1-controls", status: "pending", createdAt: now - 180000 }],
    projectStages: ["open", "in_progress", "done"].map((stage, position) => ({ workspaceId: "w", stage, label: stage, position })),
    participants: [{ taskId: "t", sessionId: "c" }, { taskId: "t", sessionId: "m" }, { taskId: "t", sessionId: "x" }, { taskId: "g", sessionId: "c" }],
    localSpaces: { channels: [{ spaceId: "sp", channelId: "ch", localTaskId: "g", kind: "chat" }] },
  },
  ...extra,
});
{
  let s = base();
  let html = drawer(s, card);
  assert.match(html, /class="desk-inspector work-panel" data-surface="details"/, "one panel: the desk inspector");
  assert.match(html, /data-act="panel-tab" data-id="details" aria-pressed="true"[^>]*>[\s\S]*?Details</, "pinned Details tab, selected");
  for (const [id, label] of [["evidence", "Files"], ["steps", "Steps"], ["people", "People"], ["details", "Card"]])
    assert.match(html, new RegExp('<div class="panel-details">[\\s\\S]*data-act="desk-tab" data-id="' + id + '"[^>]*>' + label + "<"), "Details holds " + label);
  assert.match(html, /<div id="artifact-files"><\/div>/);
  assert.match(html, /<div id="task-steps"><\/div>/);
  assert.match(html, /data-act="panel-tab" data-id="launcher"/, "+ opens the launcher");
  assert.match(html, /data-act="desk-inspector"[^>]*aria-label="Hide details"/);
  assert.doesNotMatch(html, /panel-strip/);
  // Only one sidebar: no second aside besides the panel.
  assert.equal((html.match(/<aside /g) || []).length, 1);

  // Launcher: all five tools are live,
  // Side question = Ask a participant.
  RP.selectSurface(s, "launcher");
  html = drawer(s, card);
  assert.match(html, /data-surface="launcher"/);
  assert.match(html, /<div class="panel-details" hidden>/, "Details stays in the DOM, hidden");
  assert.match(html, /placeholder="Search files or enter a local URL"/);
  assert.match(html, /data-id="browser">[\s\S]*?Opens in your browser/);
  // P2 shipped Terminal: enabled without the flag (tests/terminal-tab.mjs covers the tab).
  assert.match(html, /data-act="panel-open" data-id="terminal"><svg[\s\S]*?Terminal<\/span><small class="launch-hint">This card&#39;s folder</, "Terminal is live (P2)");
  assert.match(html, /data-act="panel-open" data-id="review"><svg[\s\S]*?Review changes<\/span><small class="launch-hint">This card&#39;s branch vs main</, "Review changes ships in P4");
  assert.match(html, /data-act="panel-open" data-id="file"><svg[\s\S]*?Open file<\/span><small class="launch-hint">Files in this folder</, "Open file shipped in P3");
  assert.match(html, /data-act="investigate" data-id="t" title="Ask a participant">[\s\S]*?Side question<\/span><small class="launch-hint">Not posted to this card</);
  // Background tasks: every agent on the card with live status; Needs you from the pending request.
  assert.match(html, /Background tasks<\/span> <span class="count">3<\/span><small class="bg-scope">All agents on this card</);
  assert.match(html, /data-act="request" data-id="q1" data-state="needsYou">[\s\S]*?Approve: git push origin s1-controls[\s\S]*?Claude-EH · waiting[\s\S]*?>Needs you</);
  assert.match(html, /data-act="session" data-id="c" data-state="working">[\s\S]*?Codex-EH · [\s\S]*?>Working</);
  assert.ok(html.indexOf('data-state="working"') < html.indexOf('data-state="needsYou"'), "Working first, then Needs you");
  assert.ok(!html.includes(evil) && html.includes("&lt;img src=x"), "agent names are escaped");
  assert.match(html, /data-act="nav" data-view="sessions">See all in Sessions/);
  // Search filters the launcher.
  s.rightPanel.query = "brow";
  html = drawer(s, card);
  assert.match(html, /data-id="browser"/);
  assert.doesNotMatch(html, /data-act="panel-open" data-id="review"/);
  s.rightPanel.query = "";
  // Dev flag on: tools are enabled and open placeholder tabs.
  s.rightPanel.flag = true;
  html = drawer(s, card);
  assert.match(html, /data-act="panel-open" data-id="review">[\s\S]*?This card&#39;s branch vs main/);
  RP.openTool(s, "review");
  html = drawer(s, card);
  assert.match(html, /data-surface="tool"/);
  assert.match(html, /class="panel-tool review-tool" data-tool="review"/, "the Review tab renders the review (P4)");
  assert.match(html, /data-act="panel-close" data-id="review:"/, "the active tab has a close button");
  assert.match(html, /class="panel-tab is-pinned is-icon"/, "Details shows only its icon while a tool is active (frame 02)");
  // Overflow menu with Close other / Close all.
  for (const tool of ["file", "terminal", "browser"]) RP.openTool(s, tool);
  RP.openTool(s, "file", "docs/a.md", "a.md"); RP.openTool(s, "file", "ui/views.js", "views.js"); RP.selectSurface(s, "browser:");
  s.paneSizes = { context: 300 };
  RP.panelOf(s).menu = true;
  html = drawer(s, card);
  assert.match(html, /class="panel-more" data-act="panel-more" aria-haspopup="menu" aria-expanded="true">\d more/);
  assert.match(html, /role="menu"[\s\S]*data-act="panel-close-others" data-id="browser:"[\s\S]*data-act="panel-close-all"[\s\S]*Details stays/);

  // Closed: hidden panel (Details still in the DOM) + the 44 px strip with one icon per tab.
  s = { ...s, inspectorOpen: false };
  RP.panelOf(s).menu = false;
  html = drawer(s, card);
  assert.match(html, /class="live-desk conv inspector-folded has-panel-strip"/);
  assert.match(html, /<aside class="desk-inspector work-panel"[^>]* hidden>/);
  assert.match(html, /<aside class="panel-strip"[^>]*>[\s\S]*data-act="desk-inspector"[^>]*aria-expanded="false"/);
  assert.equal((html.match(/strip-tab/g) || []).length, 6, "one strip icon per open tab");
  assert.doesNotMatch(html, /divider-context/, "no resize handle while closed");
  // Members drawer open on a channel: it has the right side, so no strip.
  const chs = base({ taskId: "g", inspectorOpen: false, members: { open: { sp: true } } });
  html = drawer(chs, chat);
  assert.doesNotMatch(html, /panel-strip/);
  html = drawer(base({ taskId: "g", inspectorOpen: false }), chat);
  assert.match(html, /panel-strip/);
  // Channel words in the launcher.
  const chOpen = base({ taskId: "g" });
  RP.selectSurface(chOpen, "launcher");
  html = drawer(chOpen, chat);
  assert.match(html, /All agents on # [^<]+</);
  assert.match(html, /This channel&#39;s folder|Coming soon/);
  // Thai labels.
  setChatLang({ settings: { language: "th" } });
  html = drawer(chOpen, chat);
  assert.match(html, /งานเบื้องหลัง/);
  setChatLang({ settings: {} });
}
// ---------- a Markdown card in the conversation opens its attachment as a file tab ----------
{
  const listeners = [];
  const prevDoc = globalThis.document, prevCSS = globalThis.CSS, prevRaf = globalThis.requestAnimationFrame;
  globalThis.document = { addEventListener: (type, fn, capture) => listeners.push([type, fn, capture]), querySelector: () => null };
  globalThis.CSS = { escape: (v) => String(v).replace(/["\\]/g, "\\$&") };
  globalThis.requestAnimationFrame = () => 0;
  const ops = [];
  const state = { workspaceId: "w", taskId: "t", threadFor: "t", inspectorOpen: false,
    thread: [{ id: "m1", attachments: [{ id: "a1", name: "notes.md", kind: "file" }] }, { id: "gone", deleted: true, attachments: [{ id: "a2", name: "x.md" }] }] };
  let paints = 0, closed = 0;
  const ui = RP.installRightPanel({ state, paint: () => paints++, closeMembers: () => closed++, invoke: async (op, p) => { ops.push([op, p]); } });
  const clicks = listeners.filter(([t]) => t === "click").map(([, f]) => f);
  const button = (data, panel = false) => {
    const el = { id: "", dataset: { act: "panel-attachment", ...data }, closest: (sel) => (sel === "#sheet .work-panel" ? (panel ? {} : null) : sel === "#sheet" ? {} : null) };
    return el;
  };
  const fire = (el) => {
    const e = { target: { closest: (sel) => (sel === "[data-act]" ? el : null) }, prevented: false, stopped: false, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; } };
    for (const f of clicks) { f(e); if (e.stopped) break; }
    return e;
  };
  const e1 = fire(button({ task: "t", id: "m1", file: "a1" }));
  assert.ok(e1.prevented && e1.stopped, "the conversation click is handled by the panel");
  assert.equal(state.inspectorOpen, true, "a closed panel opens");
  assert.equal(closed, 1, "the members drawer closes when the panel opens");
  assert.equal(RP.activeSurface(state), "file:attachment:m1:a1", "the attachment opens as a file tab");
  assert.equal(RP.panelOf(state).tabs.find((t) => t.key === "file:attachment:m1:a1").title, "notes.md");
  assert.equal(ui.opener, '#sheet [data-act="panel-attachment"][data-id="m1"][data-file="a1"]', "Esc returns focus to the card's Open button");
  assert.ok(paints > 0);
  assert.deepEqual(ops, [], "no default-app fallback when the attachment is in the thread");
  // From inside the panel (Files list) it still works and keeps the conversation opener.
  RP.selectSurface(state, "details");
  assert.ok(fire(button({ id: "m1", file: "a1" }, true)).prevented);
  assert.equal(RP.activeSurface(state), "file:attachment:m1:a1");
  assert.equal(ui.opener, '#sheet [data-act="panel-attachment"][data-id="m1"][data-file="a1"]');
  const local = { act: "panel-located", task: "t", id: "m1", file: "D:/repo/doc.md", name: "doc.md" };
  assert.ok(fire(button(local)).prevented);
  assert.equal(RP.activeSurface(state), "file:located:m1:D:/repo/doc.md");
  assert.equal(fire(button({ ...local, task: "other" })).prevented, false);
  assert.deepEqual(ops, []);
  assert.ok(fire(button({ ...local, id: "unloaded" })).prevented);
  assert.deepEqual(ops.pop(), ["file.openLocated", { taskId:"t", messageId:"unloaded", path:local.file }]);
  // A deleted post or another thread: no tab; a conversation card falls back to the default app.
  const before = RP.panelOf(state).tabs.length;
  assert.ok(fire(button({ task: "t", id: "gone", file: "a2" })).prevented);
  state.threadFor = "other";
  fire(button({ task: "t", id: "m1", file: "a1" }));
  assert.equal(RP.panelOf(state).tabs.length, before, "no tab for an attachment outside the loaded thread");
  assert.deepEqual(ops, [["attachment.open", { taskId: "t", id: "a2" }], ["attachment.open", { taskId: "t", id: "a1" }]]);
  assert.equal(fire(button({ id: "m1", file: "a1" }, true)).prevented, false, "inside the panel there is no fallback");
  globalThis.document = prevDoc; globalThis.CSS = prevCSS; globalThis.requestAnimationFrame = prevRaf;
}
console.log("PASS right panel model: tabs per task keyed by tool + resource, reselect, close / others / all, overflow, 60% clamp, persistence, markup, launcher, strip, escaping.");

// ---------------------------------------------------------------- Chrome
if (!process.env.CHROME_PATH) {
  console.log("SKIP right panel in Chrome (set CHROME_PATH to run it).");
  process.exit(0);
}
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const HERE = dirname(fileURLToPath(import.meta.url));
const UI = resolve(HERE, "../ui");
const OUT = join(HERE, "visual/out/right-panel");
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

async function app({ flag = false, size = { width: 1440, height: 900 }, keep = null } = {}) {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "space", rich: true, chanMode: "on", theme: "dark", platform: "windows", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" } }) });
  // Flag and carried-over storage (a "restart" keeps the panel tabs and width).
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => { try {
    ${flag ? `localStorage.setItem(${JSON.stringify(RP.PANEL_FLAG)}, "on");` : ""}
    ${keep ? Object.entries(keep).map(([k, v]) => `localStorage.setItem(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("") : ""}
  } catch {} })();` });
  // Every backend op the UI sends, to prove layout never stops a job.
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.__ops = []; queueMicrotask(() => { const core = window.__TAURI__.core, real = core.invoke; core.invoke = (cmd, args) => { window.__ops.push(String(args?.op || cmd)); return real(cmd, args); }; });` });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  await sleep(900);
  const ev = (fn) => page.evaluate(`(${fn})()`);
  const until = async (fn, what, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (await ev(fn)) return; await sleep(50); } throw Error("Timed out: " + what); };
  const click = async (sel) => { await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw Error("no " + ${JSON.stringify(sel)}); el.click(); return true; })()`); await sleep(120); };
  const key = async (key, code, vk) => { for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk }); await sleep(120); };
  const shot = async (name) => {
    await page.evaluate(`document.documentElement.style.caretColor = "transparent"`);
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(OUT, name), Buffer.from(data, "base64"));
  };
  const storage = () => ev(() => ({ panels: localStorage.getItem("century-right-panel-v1"), view: localStorage.getItem("century-desk-view") }));
  return { page, ev, until, click, key, shot, storage, errors };
}
const STOPS = /stop|kill|close|end|cancel/i;

try {
  // ---- Details tab, launcher and Side question with the flag off ----
  const a = await app();
  await a.until(() => document.querySelector("#sheet[open] .work-panel"), "work panel in #general");
  assert.equal(await a.ev(() => document.querySelector('#sheet .panel-bar [data-id="details"]').getAttribute("aria-pressed")), "true");
  assert.equal(await a.ev(() => document.querySelectorAll("#sheet .work-panel .desk-tabs .desk-tab").length), 4, "Files / Steps / People / Channel in Details");
  assert.equal(await a.ev(() => Boolean(document.querySelector("#sheet .work-panel #artifact-files"))), true);
  await a.shot("00-details.png");
  await a.click('#sheet .work-panel .desk-tabs [data-id="steps"]');
  assert.equal(await a.ev(() => document.querySelector("#sheet .task-steps").hidden), false, "Steps still works");
  // Header "Channel tools" (dots) and the steps capsule land on Details from the launcher.
  await a.click("#sheet .panel-add");
  assert.equal(await a.ev(() => document.querySelector("#sheet .work-panel").dataset.surface), "launcher");
  await a.click('#sheet .conv-head [data-act="desk-tab"][data-id="details"]');
  assert.equal(await a.ev(() => document.querySelector("#sheet .work-panel").dataset.surface), "details", "Channel tools selects Details");
  assert.equal(await a.ev(() => document.querySelector("#sheet .desk-details").hidden), false);
  await a.click("#sheet .panel-add");
  await a.until(() => document.querySelector("#sheet .panel-launcher"), "launcher");
  await a.until(() => document.activeElement?.matches("[data-panel-search]"), "+ focuses the launcher search");
  const launch = await a.ev(() => [...document.querySelectorAll("#sheet .launch-row")].map((b) => [b.querySelector(".launch-label").textContent, b.disabled, b.querySelector(".launch-hint").textContent]));
  assert.deepEqual(launch.map((r) => r[0]), ["Review changes", "Open file", "Terminal", "Browser", "Side question"]);
  assert.deepEqual(launch.slice(0, 4).map((r) => [r[1], r[2]]), [[false, "This channel's branch vs main"], [false, "Files in this folder"], [false, "This channel's folder"], [false, "Opens in your browser"]]);
  assert.equal(launch[4][1], false);
  assert.equal(await a.ev(() => Math.round(document.querySelector("#sheet .work-panel").getBoundingClientRect().width)), 520, "the launcher opens at 520 px (frame 01)");
  assert.equal(await a.ev(() => getComputedStyle(document.querySelector("#sheet .launch-row .launch-hint")).display !== "none"), true, "launcher hints are visible");
  const tasks = await a.ev(() => [...document.querySelectorAll("#sheet .bg-task")].map((b) => b.querySelector(".bg-pill").textContent));
  assert.ok(tasks.length >= 1, "Background tasks lists the agents on #general");
  await a.shot("01-launcher.png");
  await a.click('#sheet .launch-row[data-act="investigate"]');
  await a.until(() => document.querySelector("#modal[open]")?.textContent.includes("Ask a participant"), "Side question opens Ask a participant");
  await a.ev(() => { document.querySelector("#modal").close(); return true; });
  assert.deepEqual(a.errors, []);
  await a.page.close();

  // ---- Tabs (flag on): open, reselect, overflow menu, close; strip; width; Esc; persistence ----
  // Saved tabs from an earlier run (file tabs come with P3); Browser is opened from the launcher.
  const seeded = JSON.stringify({ "ws1/t1": { active: "details", tabs: [
    { tool: "file", resource: "designs/batch-2/notes/tech-right-panel.md", title: "tech-right-panel.md" },
    { tool: "review", resource: "", title: "" }, { tool: "terminal", resource: "", title: "" },
    { tool: "file", resource: "ui/views.js", title: "views.js" }, { tool: "file", resource: "R-a-settings-relays.png", title: "R-a-settings-relays.png" }] } });
  const b = await app({ flag: true, keep: { [RP.PANEL_STORE]: seeded } });
  await b.until(() => document.querySelector("#sheet[open] .work-panel"), "work panel");
  const opsBefore = await b.ev(() => window.__ops.length);
  // Open tabs: the ones in the bar plus the ones in "N more" (the saved list says both).
  const tabCount = () => b.ev(() => JSON.parse(localStorage.getItem("century-right-panel-v1") || "{}")["ws1/t1"]?.tabs.length || 0);
  const surface = () => b.ev(() => document.querySelector("#sheet .work-panel").dataset.surface);
  const activeTab = () => b.ev(() => document.querySelector('#sheet .panel-bar [data-act="panel-tab"][aria-pressed="true"]')?.dataset.id);
  assert.equal(await tabCount(), 5, "saved tabs restored");
  await b.click("#sheet .panel-add");
  await b.click('#sheet .launch-row[data-id="browser"]');
  assert.deepEqual([await surface(), await activeTab(), await tabCount()], ["tool", "browser:", 6]);
  assert.equal(await b.ev(() => document.activeElement?.dataset.id), "browser:", "focus moves to the new tab");
  await b.click("#sheet .panel-add");
  await b.click('#sheet .launch-row[data-id="review"]');
  assert.deepEqual([await tabCount(), await activeTab()], [6, "review:"], "reopening Review selects the existing tab");
  await b.click('#sheet .panel-bar [data-act="panel-tab"][data-id="file:designs/batch-2/notes/tech-right-panel.md"]');
  // With a tool open and no width of your own the panel is 520 px; 5 tabs there overflow (frame 02).
  const w520 = await b.ev(() => Math.round(document.querySelector("#sheet .work-panel").getBoundingClientRect().width));
  assert.ok(Math.abs(w520 - 520) <= 1, "default width with a tool open is 520 px: " + w520);
  assert.match(await b.ev(() => document.querySelector("#sheet .panel-more")?.textContent || ""), /^2 more/, "two tabs in N more");
  await b.click("#sheet .panel-more");
  assert.equal(await b.ev(() => document.querySelector("#sheet .panel-more").getAttribute("aria-expanded")), "true");
  await b.until(() => document.activeElement?.matches(".panel-menu [role=menuitem]"), "focus in the menu");
  await b.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  await b.shot("02-tabs-overflow.png");
  await b.key("Escape", "Escape", 27);
  assert.equal(await b.ev(() => Boolean(document.querySelector("#sheet .panel-menu"))), false, "Esc closes the menu");
  assert.equal(await b.ev(() => document.activeElement?.classList.contains("panel-more")), true, "focus back on N more");
  await b.click("#sheet .panel-more");
  const picked = await b.ev(() => document.querySelector('#sheet .panel-menu [data-act="panel-tab"]').dataset.id);
  await b.click('#sheet .panel-menu [data-act="panel-tab"]');
  assert.equal(await b.ev(() => Boolean(document.querySelector("#sheet .panel-menu"))), false, "picking a tab closes the menu");
  assert.equal(await activeTab(), picked, "and selects it");
  // Close the active tab with its x; Close other tabs from the menu.
  await b.click("#sheet .panel-tab-close");
  assert.equal(await tabCount(), 5);
  await b.click("#sheet .panel-more");
  await b.click('#sheet .panel-menu [data-act="panel-close-others"]');
  assert.equal(await tabCount(), 1, "Close other tabs");
  for (const id of ["review", "terminal"]) { await b.click("#sheet .panel-add"); await b.click(`#sheet .launch-row[data-id="${id}"]`); }
  // Keyboard resize on the splitter.
  await b.page.evaluate(`document.querySelector('#sheet .divider-context').focus()`);
  await b.key("ArrowLeft", "ArrowLeft", 37);
  const w1 = await b.ev(() => Math.round(document.querySelector("#sheet .work-panel").getBoundingClientRect().width));
  assert.ok(Math.abs(w1 - 536) <= 1, "keyboard resize works: " + w1);

  // Collapse to the 44 px strip, then reopen from it.
  await b.click('#sheet .panel-bar [data-act="desk-inspector"]');
  const strip = await b.ev(() => { const el = document.querySelector("#sheet .panel-strip"); const r = el?.getBoundingClientRect(); return el && { w: Math.round(r.width), tabs: el.querySelectorAll(".strip-tab").length, hidden: document.querySelector("#sheet .work-panel").hidden }; });
  assert.deepEqual(strip, { w: 44, tabs: await b.ev(() => JSON.parse(localStorage.getItem("century-right-panel-v1"))["ws1/t1"].tabs.length), hidden: true });
  assert.equal(await b.ev(() => document.querySelector('#sheet .conv-head .desk-context-toggle').getAttribute("aria-expanded")), "false", "header toggle off");
  await b.shot("07b-collapsed.png");
  await b.click("#sheet .panel-strip .strip-tab");
  assert.equal(await b.ev(() => document.querySelector("#sheet .work-panel").hidden), false, "a strip icon reopens the panel");
  assert.equal(await b.ev(() => document.querySelector("#sheet .work-panel").dataset.surface), "tool", "on that tab");
  await b.click('#sheet .panel-bar [data-act="desk-inspector"]');
  await b.click("#sheet .panel-strip .strip-toggle");
  assert.equal(await b.ev(() => document.querySelector("#sheet .work-panel").hidden), false, "the strip toggle reopens it");

  // Width: End = 60% of the window (864 at 1440), Home = 182; persisted.
  await b.page.evaluate(`document.querySelector('#sheet .divider-context').focus()`);
  await b.key("End", "End", 35);
  const wMax = await b.ev(() => Math.round(document.querySelector("#sheet .work-panel").getBoundingClientRect().width));
  assert.ok(Math.abs(wMax - 864) <= 1, "max width is 60% of 1440: " + wMax);
  assert.equal(JSON.parse((await b.storage()).view).paneSizes.context, 864, "width persisted");
  await b.key("Home", "Home", 36);
  assert.equal(await b.ev(() => Math.round(document.querySelector("#sheet .work-panel").getBoundingClientRect().width)), 182);
  // Maximize button toggles to 60% and back.
  await b.page.evaluate(`document.querySelector('#sheet .divider-context').focus()`);
  for (let i = 0; i < 14; i++) await b.key("ArrowLeft", "ArrowLeft", 37);
  const wRestore = await b.ev(() => Math.round(document.querySelector("#sheet .work-panel").getBoundingClientRect().width));
  await b.click("#sheet .panel-max");
  assert.ok(Math.abs(await b.ev(() => Math.round(document.querySelector("#sheet .work-panel").getBoundingClientRect().width)) - 864) <= 1, "Maximize = 60%");
  await b.click("#sheet .panel-max");
  assert.ok(Math.abs(await b.ev(() => Math.round(document.querySelector("#sheet .work-panel").getBoundingClientRect().width)) - wRestore) <= 1, "Restore");

  // Narrow panel (frame 07a): icons only, launcher hints hidden, no Maximize.
  await b.page.evaluate(`document.querySelector('#sheet .divider-context').focus()`);
  await b.key("Home", "Home", 36);
  for (let i = 0; i < 7; i++) await b.key("ArrowLeft", "ArrowLeft", 37);
  await b.click("#sheet .panel-add");
  const narrow = await b.ev(() => ({ w: Math.round(document.querySelector("#sheet .work-panel").getBoundingClientRect().width),
    hint: getComputedStyle(document.querySelector("#sheet .launch-hint")).display, max: Boolean(document.querySelector("#sheet .panel-max")) && getComputedStyle(document.querySelector("#sheet .panel-max")).display !== "none" }));
  assert.ok(narrow.w <= 340, "narrow: " + narrow.w);
  assert.deepEqual([narrow.hint, narrow.max], ["none", false], "hints and Maximize hidden when narrow");
  await b.shot("07a-narrow.png");

  // Esc from the panel returns focus to the opener (header Channel tools), the panel stays.
  await b.click('#sheet .conv-head .desk-context-toggle');
  assert.equal(await b.ev(() => document.querySelector("#sheet .work-panel").hidden), true);
  await b.page.evaluate(`document.querySelector('#sheet .conv-head [data-act="desk-tab"][data-id="details"]').click()`);
  await sleep(150);
  await b.page.evaluate(`document.querySelector('#sheet .work-panel .desk-tabs [data-id="evidence"]').focus()`);
  await b.key("Escape", "Escape", 27);
  assert.equal(await b.ev(() => document.activeElement?.matches('#sheet .conv-head [data-act="desk-tab"][data-id="details"]')), true, "Esc returns focus to the opener");
  assert.equal(await b.ev(() => document.querySelector("#sheet .work-panel").hidden), false, "wide window: Esc does not close the panel");
  // Opened from the header panel toggle: Esc goes back to it.
  await b.click('#sheet .conv-head .desk-context-toggle');
  await b.page.evaluate(`document.querySelector('#sheet .conv-head .desk-context-toggle').click()`);
  await sleep(150);
  await b.page.evaluate(`document.querySelector('#sheet .panel-add').focus()`);
  await b.key("Escape", "Escape", 27);
  assert.equal(await b.ev(() => document.activeElement?.matches("#sheet .conv-head .desk-context-toggle")), true, "Esc returns to the panel toggle");
  assert.equal(await b.ev(() => document.querySelector("#sheet").open), true, "Esc never closes the conversation");

  // Nothing above stopped or closed a job.
  const ops = await b.ev(() => window.__ops);
  const stopped = ops.slice(opsBefore).filter((op) => STOPS.test(op));
  assert.deepEqual(stopped, [], "layout never stops a job");

  // Restart: the tabs of this channel come back, and the width.
  const keep = await b.storage();
  assert.deepEqual(b.errors, []);
  await b.page.close();
  const c = await app({ flag: true, keep: { "century-right-panel-v1": keep.panels } });
  await c.until(() => document.querySelector("#sheet[open] .work-panel"), "work panel after restart");
  assert.ok(await c.ev(() => JSON.parse(localStorage.getItem("century-right-panel-v1"))["ws1/t1"].tabs.length) >= 1, "tabs kept per workspace + task");
  assert.deepEqual(c.errors, []);
  await c.page.close();

  // ---- Narrow window (<= 900 px): the panel overlays; Esc folds it to the strip ----
  const d = await app({ size: { width: 860, height: 640 } });
  await d.until(() => document.querySelector("#sheet[open] .conv-head"), "conversation");
  if (await d.ev(() => document.querySelector("#sheet .work-panel").hidden)) await d.click("#sheet .conv-head .desk-context-toggle");
  await d.page.evaluate(`document.querySelector('#sheet .panel-add').focus()`);
  await d.key("Escape", "Escape", 27);
  assert.equal(await d.ev(() => document.querySelector("#sheet .work-panel").hidden), true, "overlay closes on Esc");
  assert.equal(await d.ev(() => Math.round(document.querySelector("#sheet .panel-strip").getBoundingClientRect().width)), 44);
  assert.equal(await d.ev(() => document.activeElement?.matches("#sheet .conv-head .desk-context-toggle")), true);
  assert.deepEqual(d.errors, []);
  await d.page.close();

  console.log("PASS right panel in Chrome: Details tab content, launcher (Browser enabled, Side question = Ask a participant, Background tasks), open / reselect / close tabs, N more menu, 44 px strip and reopen, width 182 px to 60%, Maximize, narrow panel, Esc to opener, tabs and width persist, no job stopped. Screenshots: tests/visual/out/right-panel/");
} finally {
  await browser.close();
  server.close();
}
