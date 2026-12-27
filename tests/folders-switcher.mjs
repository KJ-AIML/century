#!/usr/bin/env node
// Batch 1 S3 · project folders (ui/project-folders.js) and the Ctrl+P switcher
// (ui/project-switcher.js). Pure checks always run: storage on this device, the folder rules
// (duplicate names, rename, delete, move), grouping, live status, switcher rows / filters / search /
// no-match, escaping and the wiring. With CHROME_PATH set, the real app (tests/visual fixtures)
// runs the flows with real keys and pointer: create, duplicate error, rename (F2), move by ⋯ and by
// drag, the failed-move toast, delete with confirm, the folders surviving a reload, and the
// switcher's keyboard path (Ctrl+P, ↑/↓, Enter, Tab to filters, Esc, focus back to the opener).
// SHOTS=dir also saves the frame 01 / 06 / 08 equivalents as PNGs.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  FOLDERS_KEY, emptyModel, readModel, writeModel, folderNameError, addFolder, renameFolder, deleteFolder, moveProject,
  groupProjects, folderOf, touchRecent, projectStatuses, statusWords, projectsSection, folderMenuResolvers, ui,
} from "../ui/project-folders.js";
import { switcherRows, resultsHtml, filtersHtml, switcherShell, switcherState } from "../ui/project-switcher.js";

const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../ui");
const read = (f) => readFileSync(join(UI, f), "utf8");
const memStore = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

// ---------- storage: this device only, every field checked ----------
{
  const store = memStore();
  assert.deepEqual(readModel(store), emptyModel());
  store.setItem(FOLDERS_KEY, "{not json");
  assert.deepEqual(readModel(store), emptyModel(), "broken JSON falls back to no folders");
  store.setItem(FOLDERS_KEY, JSON.stringify({
    folders: [{ id: "a", name: "  Client\nwork " }, { id: "a", name: "dup id" }, { id: "b", name: "client work" }, { id: "c", name: "" }, { id: 7, name: "x" }, { id: "d", name: "Research" }],
    assign: { p1: "a", p2: "zzz", p3: "d" }, collapsed: { a: true, gone: true, none: true, d: "yes" }, hint: false, recent: ["p1", 3, "p2"],
  }));
  const m = readModel(store);
  assert.deepEqual(m.folders, [{ id: "a", name: "Client work" }, { id: "d", name: "Research" }], "trimmed, one line, unique ids and names");
  assert.deepEqual(m.assign, { p1: "a", p3: "d" }, "assignments to unknown folders are dropped");
  assert.deepEqual(m.collapsed, { a: true, none: true });
  assert.equal(m.hint, false);
  assert.deepEqual(m.recent, ["p1", "p2"]);
  writeModel(m, store);
  assert.deepEqual(readModel(store), m, "round trip");
  assert.throws(() => writeModel(m, null), "no storage is an error the caller shows");
  const full = { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); } };
  assert.throws(() => writeModel(m, full));
}

// ---------- folder rules ----------
{
  let m = emptyModel();
  assert.equal(folderNameError(m, "   "), "Enter a folder name.");
  assert.equal(folderNameError(m, "x".repeat(61)), "Use at most 60 characters for a folder name.");
  let r = addFolder(m, " Client work ", "f1");
  assert.deepEqual(r.folder, { id: "f1", name: "Client work" });
  assert.equal(r.model.hint, false, "the first folder retires the hint");
  m = r.model;
  assert.equal(addFolder(m, "client WORK").error, "A folder named “client WORK” already exists.", "duplicate names are case-insensitive");
  assert.equal(addFolder(m, "No folder").error, "A folder named “No folder” already exists.", "No folder is taken");
  m = addFolder(m, "Research", "f2").model;
  assert.equal(renameFolder(m, "f2", "Client work").error, "A folder named “Client work” already exists.");
  assert.equal(renameFolder(m, "f2", "research").error, undefined, "renaming to its own name in another case is fine");
  m = renameFolder(m, "f2", "Research 2026").model;
  assert.equal(m.folders.find((f) => f.id === "f2").name, "Research 2026");
  assert.equal(renameFolder(m, "nope", "x").error, "This folder no longer exists.");
  m = moveProject(m, "p1", "f1").model;
  m = moveProject(m, "p2", "f2").model;
  m = moveProject(m, "p3", "f2").model;
  assert.equal(folderOf(m, "p1").name, "Client work");
  assert.equal(moveProject(m, "p1", "nope").error, "This folder no longer exists.");
  m = moveProject(m, "p3", "").model;
  assert.equal(folderOf(m, "p3"), null, "moved back to No folder");
  m.collapsed.f2 = true;
  const after = deleteFolder(m, "f2").model;
  assert.deepEqual(after.folders.map((f) => f.id), ["f1"]);
  assert.deepEqual(after.assign, { p1: "f1" }, "its projects go back to No folder");
  assert.equal(after.collapsed.f2, undefined);
  // One level: a folder holds projects only (no parent field is ever stored).
  assert.ok(after.folders.every((f) => Object.keys(f).sort().join() === "id,name"));
  const g = groupProjects(m, [{ id: "p1", name: "loom" }, { id: "p2", name: "memctrl" }, { id: "p3", name: "scratch" }]);
  assert.deepEqual(g.folders.map((x) => [x.folder.name, x.projects.map((p) => p.id)]), [["Client work", ["p1"]], ["Research 2026", ["p2"]]]);
  assert.deepEqual(g.none.map((p) => p.id), ["p3"]);
  assert.deepEqual(touchRecent({ ...m, recent: ["a", "b"] }, "b").recent, ["b", "a"]);
  assert.equal(touchRecent({ ...m, recent: ["b"] }, "b"), null, "no write when nothing changed");
}

// ---------- live status + switcher rows ----------
const NOW = Date.now();
const data = {
  workspaces: [
    { id: "w1", name: "century-ws", path: "D:\\KJ\\century-ws", sample: false },
    { id: "w2", name: "loom", path: "D:\\KJ\\loom", sample: false },
    { id: "w3", name: "product-launch-film", path: "D:\\KJ\\plf", sample: false },
    { id: "w4", name: "memctrl", path: "D:\\KJ\\memctrl", sample: false },
    { id: "w5", name: "film-archive", path: "D:\\old\\film-archive", sample: false, missing: true },
    { id: "w6", name: "<img src=x onerror=alert(1)>", path: "D:\\x", sample: false },
    { id: "sample", name: "Sample", path: "", sample: true },
  ],
  sessions: [
    { id: "s1", workspaceId: "w2", name: "Codex", provider: "Codex", status: "working", runId: "r1", updatedAt: NOW - 60_000 },
    { id: "s2", workspaceId: "w3", name: "Claude", provider: "Claude", status: "ready", runId: "r2", updatedAt: NOW - 120_000 },
    { id: "s3", workspaceId: "w4", name: "Grok", provider: "Grok", status: "stopped", runId: "r3", updatedAt: NOW - 2 * 86_400_000 },
  ],
  tasks: [{ id: "t1", workspaceId: "w1", title: "Relay", stage: "open", updatedAt: NOW - 1000 }],
  requests: [{ id: "q1", workspaceId: "w3", sessionId: "s2", runId: "r2", label: "Run tests", status: "pending", createdAt: NOW - 1000 }],
  inputs: [],
};
const st = projectStatuses(data);
assert.deepEqual([...st.keys()].sort(), ["w1", "w2", "w3", "w4", "w5", "w6"], "real projects only");
assert.equal(st.get("w2").tone, "working");
assert.equal(st.get("w3").tone, "needs");
assert.equal(st.get("w3").needs, 1);
assert.equal(st.get("w4").tone, "idle");
assert.equal(st.get("w5").tone, "missing");
assert.equal(statusWords(st.get("w2")), "Codex working");
assert.equal(statusWords(st.get("w3")), "1 needs you");
assert.equal(statusWords({ needs: 3, working: 2 }), "3 need you · 2 working");
assert.equal(statusWords(st.get("w4")), "idle");

let model = addFolder(emptyModel(), "Client work", "fc").model;
model = addFolder(model, "Research", "fr").model;
model = moveProject(moveProject(moveProject(model, "w1", "fc").model, "w2", "fc").model, "w3", "fr").model;
model = moveProject(model, "w5", "fr").model;
model.recent = ["w3", "w4"];
const s = { data, workspaceId: "w1", view: "overview", settings: {} };
let d = switcherState();
let list = switcherRows(s, model, d);
assert.equal(list.total, 6);
assert.deepEqual(list.counts, { all: 6, needs: 1, working: 1, idle: 4 });
assert.deepEqual(list.rows.map((r) => r.project.id).slice(0, 3), ["w1", "w3", "w4"], "current, then recent on this device");
assert.ok(list.rows[0].current);
list = switcherRows(s, model, { ...d, status: "working" });
assert.deepEqual(list.rows.map((r) => r.project.id), ["w2"]);
list = switcherRows(s, model, { ...d, folder: "fr" });
assert.deepEqual(list.rows.map((r) => r.project.id).sort(), ["w3", "w5"]);
list = switcherRows(s, model, { ...d, folder: "none" });
assert.deepEqual(list.rows.map((r) => r.project.id).sort(), ["w4", "w6"]);
list = switcherRows(s, model, { ...d, q: "film" });
assert.deepEqual(list.rows.map((r) => r.project.id).sort(), ["w3", "w5"], "name matches");
list = switcherRows(s, model, { ...d, q: "research" });
assert.deepEqual(list.rows.map((r) => r.project.id).sort(), ["w3", "w5"], "folder matches");
list = switcherRows(s, model, { ...d, q: "old" });
assert.deepEqual(list.rows.map((r) => r.project.id), ["w5"], "path matches");
let html = resultsHtml(s, model, { ...d, q: "film" }, switcherRows(s, model, { ...d, q: "film" }));
assert.match(html, /<h3>Matches<\/h3>/);
assert.match(html, /is-missing[^>]*data-id="w5"/);
assert.match(html, /Research · D:\\old\\film-archive/);
assert.match(html, /Folder missing · <u>Locate…<\/u>/);
assert.match(html, /<mark>film<\/mark>/);
html = resultsHtml(s, model, d, switcherRows(s, model, d));
assert.match(html, /<h3>Recent<\/h3>/);
assert.match(html, /Client work · current/);
assert.doesNotMatch(html, /<img/, "names are escaped");
assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
// No match: what was searched, the filters, then Create (Enter) and Clear (Esc).
const none = { ...d, q: "invoice <b>tool</b>" };
html = resultsHtml(s, model, none, switcherRows(s, model, none));
assert.match(html, /No projects match “invoice &lt;b&gt;tool&lt;\/b&gt;”/);
assert.match(html, /Filters: All · Folder: any\. Try fewer letters or clear the filters\./);
assert.match(html, /data-act="psw-create"[^]*New project “invoice &lt;b&gt;tool&lt;\/b&gt;”…[^]*<kbd>Enter<\/kbd>/);
assert.match(html, /data-act="psw-clear"[^]*Clear search and filters[^]*<kbd>Esc<\/kbd>/);
html = resultsHtml(s, model, { ...d, status: "working", folder: "fr" }, switcherRows(s, model, { ...d, status: "working", folder: "fr" }));
assert.match(html, /Filters: Working · Folder: Research\./);
assert.doesNotMatch(html, /psw-create/, "nothing to create without a query");
const f = filtersHtml(model, d, switcherRows(s, model, d).counts);
assert.match(f, /aria-checked="true" data-act="psw-status" data-id="all"/);
assert.match(f, /Needs you · 1/);
assert.match(f, /<select class="psw-folder"[^>]*><option value="any" selected>Folder: any<\/option><option value="fc">Folder: Client work<\/option>/);
const shell = switcherShell();
for (const part of ['id="psw-box"', 'role="combobox"', 'aria-controls="psw-results"', 'role="listbox"', "<kbd>Tab</kbd> filters", "<kbd>Esc</kbd> close"])
  assert.ok(shell.includes(part), part);

// ---------- sidebar section ----------
ui.creating = false;
let side = projectsSection(s, emptyModel());
assert.match(side, /Group projects into folders/, "frame 04 hint before the first folder");
assert.match(side, /Folders are only on this device\./);
assert.match(side, /data-act="pf-new-folder"/);
assert.match(side, /aria-keyshortcuts="Control\+P"/);
assert.doesNotMatch(side, /<img/);
side = projectsSection(s, model);
assert.doesNotMatch(side, /Group projects into folders/);
assert.match(side, /data-act="pf-toggle" data-id="fc" data-folder="fc" aria-expanded="true"/);
assert.match(side, /data-group="none"/);
assert.match(side, /class="sb-row pf-project current"[^>]*data-id="w1"/);
assert.match(side, /pf-dot" data-tone="missing"/);
side = projectsSection(s, { ...model, collapsed: { fc: true } });
assert.doesNotMatch(side, /data-project="w1"/, "a collapsed folder hides its projects");
ui.creating = true; ui.draft = "client work"; ui.error = folderNameError(model, ui.draft);
side = projectsSection(s, model);
assert.match(side, /class="pf-edit is-error is-new"/);
assert.match(side, /aria-invalid="true" aria-describedby="pf-err"/);
assert.match(side, /id="pf-err" role="alert">A folder named “client work” already exists\.</);
Object.assign(ui, { creating: false, draft: "", error: "" });
assert.equal(projectsSection({ ...s, data: { ...data, workspaces: [data.workspaces[6]] } }, model), "", "no section without real projects");
// The menus offer Move to each other folder and back to No folder (the keyboard path for drag).
globalThis.window = { localStorage: memStore() };
writeModel(model, globalThis.window.localStorage);
const resolvers = folderMenuResolvers({ data, settings: {} });
const projectMenu = resolvers[1].build({ dataset: { project: "w3" } });
assert.equal(projectMenu.sub, "Research");
assert.deepEqual(projectMenu.items.filter((it) => it.act === "pf-move").map((it) => [it.label, it.data.folder]), [["Move to Client work", "fc"], ["Move to No folder", ""]]);
const folderMenu = resolvers[0].build({ dataset: { folder: "fr" } });
assert.deepEqual(folderMenu.items.filter((it) => it !== "sep").map((it) => it.act), ["pf-rename", "pf-new-folder", "pf-collapse-all", "pf-delete"]);
assert.equal(folderMenu.items.at(-1).danger, true);
delete globalThis.window;
console.log("PASS folders + switcher logic: device-only storage, rules, grouping, status, rows, filters, search, no match, escaping, menus.");

// ---------- wiring (source checks) ----------
const app = read("app.js"), index = read("index.html"), css = read("project-folders.css");
assert.match(app, /shortcutKey\(e, "p"\)/, "Ctrl+P opens the switcher");
assert.match(app, /shortcutKey\(e, "k"\)[\s\S]*openPalette\(\)/, "Ctrl+K stays the global search");
assert.match(app, /\.\.\.folderMenuResolvers\(state, \{ mac \}\)/);
assert.match(index, /<nav id="rail-projects" class="sb-section sb-folders" aria-label="Projects" data-th="[^"]+"><\/nav>/);
assert.match(index, /href="project-folders.css"/);
assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b|rgba?\(/i, "tokens only, no hard-coded colours");
for (const file of ["project-folders.js", "project-switcher.js"]) {
  const src = read(file);
  assert.doesNotMatch(src, /\binvoke\(|fetch\(|new WebSocket|"desktop\.|"team\./, file + ": nothing is sent to the backend or the relay");
}
console.log("PASS wiring: Ctrl+P / Ctrl+K, menus, sidebar slot, stylesheet, no network.");

if (!process.env.CHROME_PATH) {
  console.log("SKIP folders + switcher in Chrome (set CHROME_PATH to run it).");
  process.exit(0);
}

// ---------- Chrome ----------
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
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
const shots = process.env.SHOTS ? resolve(process.env.SHOTS) : "";
if (shots) mkdirSync(shots, { recursive: true });
// The fixture clears localStorage on every load; keep the folders across a reload like a restart would.
const KEEP = `window.__pfKeep = localStorage.getItem(${JSON.stringify(FOLDERS_KEY)});`;
const RESTORE = `if (window.__pfKeep) localStorage.setItem(${JSON.stringify(FOLDERS_KEY)}, window.__pfKeep);`;
// More projects with live status: loom working, product-launch-film needs you, film-archive missing.
const EXTRA = `(() => {
  const real = window.__TAURI__.core.invoke;
  const now = Date.now();
  window.__TAURI__.core.invoke = async (cmd, args) => {
    const out = await real(cmd, args);
    if (args?.op === "snapshot" && out && !out.workspaces.some((w) => w.id === "w-loom")) {
      out.workspaces.push(
        { id: "w-loom", name: "loom", path: "D:\\\\KJ\\\\loom", sample: false, folderless: false },
        { id: "w-plf", name: "product-launch-film", path: "D:\\\\KJ\\\\product-launch-film", sample: false, folderless: false },
        { id: "w-mem", name: "memctrl", path: "D:\\\\KJ\\\\memctrl", sample: false, folderless: false },
        { id: "w-dot", name: "dotfiles", path: "D:\\\\KJ\\\\dotfiles", sample: false, folderless: false },
        { id: "w-scr", name: "scratch", path: "D:\\\\KJ\\\\scratch", sample: false, folderless: false },
        { id: "w-film", name: "film-archive", path: "D:\\\\old\\\\film-archive", sample: false, folderless: false, missing: true });
      out.sessions.push(
        { id: "x-loom", workspaceId: "w-loom", name: "Codex", provider: "Codex", mode: "managed", status: "working", runId: "xl", updatedAt: now - 60000 },
        { id: "x-plf", workspaceId: "w-plf", name: "Claude-PL", provider: "Claude", mode: "managed", status: "ready", runId: "xp", updatedAt: now - 90000 },
        { id: "x-mem", workspaceId: "w-mem", name: "Grok-M", provider: "Grok", mode: "managed", status: "stopped", runId: "xm", updatedAt: now - 2 * 86400000 });
      out.requests.push({ id: "xq", workspaceId: "w-plf", sessionId: "x-plf", runId: "xp", label: "Render the teaser", status: "pending", createdAt: now - 30000 });
    }
    return out;
  };
})();`;
const browser = await launch();
const CODES = { ArrowDown: 40, ArrowUp: 38, Enter: 13, Escape: 27, Tab: 9, F2: 113, Delete: 46 };
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const source of [KEEP, initScript({ kind: "local", theme: "dark", platform: "windows", view: { view: "overview", workspaceId: "ws1" } }), RESTORE, EXTRA])
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
  const url = `http://127.0.0.1:${server.address().port}/index.html`;
  const load = async () => { const loaded = page.once("Page.loadEventFired"); await page.send("Page.navigate", { url }); await loaded; await sleep(900); };
  await load();
  const ev = (fn) => page.evaluate(`(${fn})()`);
  const until = async (fn, what, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (await ev(fn)) return; await sleep(50); } throw Error("Timed out: " + what + (errors.length ? "\n" + errors.join("\n") : "")); };
  const key = async (k, modifiers = 0) => {
    const code = CODES[k] ?? k.toUpperCase().charCodeAt(0);
    const c = CODES[k] ? k : "Key" + k.toUpperCase();
    // Enter carries its text so a focused button is activated, as with a real key.
    await page.send("Input.dispatchKeyEvent", { type: k === "Enter" ? "keyDown" : "rawKeyDown", key: k, code: c, windowsVirtualKeyCode: code, modifiers, ...(k === "Enter" ? { text: "\r" } : {}) });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: c, windowsVirtualKeyCode: code, modifiers });
    await sleep(40);
  };
  const type = async (text) => { for (const ch of text) { await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch, unmodifiedText: ch }); await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch }); } await sleep(60); };
  const shot = async (name) => {
    if (!shots) return;
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(shots, name), Buffer.from(data, "base64"));
  };
  const focus = (sel) => page.evaluate(`document.querySelector(${JSON.stringify(sel)}).focus()`);
  const groups = () => ev(() => Object.fromEntries([...document.querySelectorAll("#rail-projects .pf-group")].map((g) => [g.dataset.group === "none" ? "No folder" : g.querySelector(".pf-folder .sb-lbl")?.textContent,
    [...g.querySelectorAll(".pf-project .sb-lbl")].map((x) => x.firstChild.textContent)])));

  // Frame 04: no folders yet; the list stays flat with one hint.
  await until(() => document.querySelector("#rail-projects .pf-hint"), "empty-state hint");
  let s = await ev(() => ({ rows: [...document.querySelectorAll("#rail-projects .pf-project")].length, folders: document.querySelectorAll("#rail-projects .pf-folder").length,
    tones: [...document.querySelectorAll("#rail-projects .pf-project")].map((r) => r.querySelector(".sb-lbl").firstChild.textContent + ":" + r.querySelector(".pf-dot").dataset.tone) }));
  assert.equal(s.rows, 7);
  assert.equal(s.folders, 0);
  await shot("04-folders-empty.png");
  for (const t of ["loom:working", "product-launch-film:needs", "memctrl:idle", "film-archive:missing"]) assert.ok(s.tones.includes(t), t + " in " + s.tones);

  // Create from the hint: inline field, Enter saves.
  await ev(() => { document.querySelector("#rail-projects .pf-hint-btn").click(); return true; });
  await until(() => document.activeElement?.matches?.("#rail-projects .pf-input"), "create field focused");
  await type("Client work");
  await key("Enter");
  await until(() => document.querySelector('#rail-projects .pf-folder .sb-lbl')?.textContent === "Client work", "folder created");
  assert.equal(await ev(() => !!document.querySelector("#rail-projects .pf-hint")), false, "the hint goes once a folder exists");
  // Duplicate name: red field, the reason under it, nothing saved until fixed.
  await ev(() => { document.querySelector('#rail-projects .pf-label [data-act="pf-new-folder"]').click(); return true; });
  await until(() => document.activeElement?.matches?.("#rail-projects .pf-input"), "second create field");
  await type("client work");
  await key("Enter");
  await until(() => document.querySelector("#rail-projects .pf-error"), "duplicate error");
  s = await ev(() => ({ err: document.querySelector("#rail-projects .pf-error").textContent, invalid: document.querySelector("#rail-projects .pf-input").getAttribute("aria-invalid"),
    focus: document.activeElement?.matches(".pf-input"), saved: JSON.parse(localStorage.getItem("century-project-folders-v1")).folders.length }));
  assert.deepEqual(s, { err: "A folder named “client work” already exists.", invalid: "true", focus: true, saved: 1 });
  await shot("05-folders-duplicate.png");
  await page.evaluate(`document.querySelector("#rail-projects .pf-input").select()`);
  await type("Research");
  await until(() => !document.querySelector("#rail-projects .pf-error"), "error clears once the name is usable");
  await key("Enter");
  await until(() => document.querySelectorAll("#rail-projects .pf-folder").length === 3, "Research added (plus No folder)");
  // Personal, to rename with F2.
  await ev(() => { document.querySelector('#rail-projects .pf-label [data-act="pf-new-folder"]').click(); return true; });
  await until(() => document.activeElement?.matches?.("#rail-projects .pf-input"), "third create field");
  await type("Persnal");
  await key("Enter");
  await until(() => [...document.querySelectorAll("#rail-projects .pf-folder .sb-lbl")].some((x) => x.textContent === "Persnal"), "Persnal added");
  const personalId = await ev(() => [...document.querySelectorAll("#rail-projects .pf-folder")].find((x) => x.textContent.includes("Persnal")).dataset.folder);
  await focus(`#rail-projects .pf-folder[data-folder="${personalId}"]`);
  await key("F2");
  await until(() => document.activeElement?.matches?.("#rail-projects .pf-edit .pf-input") && document.activeElement.value === "Persnal", "F2 opens rename with the name");
  assert.equal(await ev(() => document.activeElement.selectionEnd - document.activeElement.selectionStart), 7, "the name is pre-selected");
  await type("Personal");
  await key("Enter");
  await until(() => [...document.querySelectorAll("#rail-projects .pf-folder .sb-lbl")].some((x) => x.textContent === "Personal"), "renamed");
  assert.equal(await ev(() => document.activeElement?.closest(".pf-folder")?.textContent.includes("Personal")), true, "focus back on the folder");

  // Move with the keyboard: ⋯ › Move to Client work.
  await focus('#rail-projects .pf-more[data-id="w-loom"]');
  await key("Enter");
  await until(() => document.querySelector(".place-menu .ctx-item"), "project menu");
  s = await ev(() => [...document.querySelectorAll(".place-menu .ctx-item")].map((b) => b.textContent));
  assert.ok(s.includes("Move to Client work") && s.includes("Move to Research") && s.includes("Move to Personal"), s.join(" | "));
  for (let i = 0; i < 8 && (await ev(() => document.activeElement?.textContent)) !== "Move to Client work"; i++) await key("ArrowDown");
  await key("Enter");
  await until(async () => true, "");
  await sleep(150);
  let g = await groups();
  assert.deepEqual(g["Client work"], ["loom"], JSON.stringify(g));
  // Move century-jang-ws too (frame 01 has the current project in a folder).
  await ev(() => { document.querySelector('#rail-projects .pf-more[data-id="ws1"]').click(); return true; });
  await until(() => document.querySelector(".place-menu .ctx-item"), "menu 2");
  await ev(() => { [...document.querySelectorAll(".place-menu .ctx-item")].find((b) => b.textContent === "Move to Client work").click(); return true; });
  await sleep(150);

  // Move by dragging memctrl onto Research (pointer, as on the board).
  const center = (sel) => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const researchId = await ev(() => [...document.querySelectorAll("#rail-projects .pf-folder")].find((x) => x.textContent.includes("Research")).dataset.folder);
  const drag = async (fromSel, toSel, peek) => {
    const a = await center(fromSel), b = await center(toSel);
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: a.x, y: a.y, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 6; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: a.x + ((b.x - a.x) * i) / 6, y: a.y + ((b.y - a.y) * i) / 6, button: "left", buttons: 1 });
    await sleep(80);
    if (peek) await peek();
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: b.x, y: b.y, button: "left", buttons: 0, clickCount: 1 });
    await sleep(150);
  };
  await drag('#rail-projects .pf-project[data-project="w-mem"]', `#rail-projects .pf-folder[data-folder="${researchId}"]`, async () => {
    s = await ev(() => ({ drop: document.querySelector("#rail-projects .pf-group.is-drop")?.dataset.group, tip: document.querySelector("#rail-projects .pf-drop-tip")?.textContent,
      dim: !!document.querySelector('#rail-projects .pf-project.is-dragging[data-project="w-mem"]'), ghost: !!document.querySelector(".pf-ghost") }));
    assert.deepEqual(s, { drop: researchId, tip: "Move to Research", dim: true, ghost: true }, "frame 03 while dragging");
  });
  g = await groups();
  assert.deepEqual(g.Research, ["memctrl"], JSON.stringify(g));
  assert.equal(await ev(() => document.querySelector(".pf-ghost")), null);
  await drag('#rail-projects .pf-project[data-project="w-plf"]', `#rail-projects .pf-folder[data-folder="${researchId}"]`);
  await drag('#rail-projects .pf-project[data-project="w-dot"]', `#rail-projects .pf-folder[data-folder="${personalId}"]`);
  // A project whose folder is gone on disk: the move fails with a red toast and Locate….
  await drag('#rail-projects .pf-project[data-project="w-film"]', `#rail-projects .pf-folder[data-folder="${personalId}"]`);
  s = await ev(() => ({ text: document.getElementById("notice").textContent, error: document.getElementById("notice").classList.contains("is-error"),
    act: document.querySelector('#notice [data-act="pf-locate"]')?.dataset.id }));
  assert.deepEqual(s, { text: "Couldn't move film-archive: its folder is missing on disk. Locate…", error: true, act: "w-film" }, "frame 05 toast");
  g = await groups();
  assert.ok(g["No folder"].includes("film-archive"), "the failed move left it where it was");
  await ev(() => { document.querySelector('#notice [data-act="pf-locate"]').click(); return true; });
  await until(() => document.querySelector('#modal[open] form[data-form="attach-project"][data-id="w-film"]'), "Locate opens the folder picker");
  assert.match(await ev(() => document.querySelector("#modal").textContent), /Locate the folder[\s\S]*Was at D:\\old\\film-archive/);
  await key("Escape");
  await until(() => !document.querySelector("#modal[open]"), "picker closed");

  // Delete with a confirm anchored to the folder; its projects go back to No folder.
  await ev(() => { document.querySelector('#rail-projects .pf-label [data-act="pf-new-folder"]').click(); return true; });
  await until(() => document.activeElement?.matches?.("#rail-projects .pf-input"), "create field for Old stuff");
  await type("Old stuff");
  await key("Enter");
  await until(() => [...document.querySelectorAll("#rail-projects .pf-folder .sb-lbl")].some((x) => x.textContent === "Old stuff"), "Old stuff added");
  const oldId = await ev(() => [...document.querySelectorAll("#rail-projects .pf-folder")].find((x) => x.textContent.includes("Old stuff")).dataset.folder);
  await drag('#rail-projects .pf-project[data-project="w-scr"]', `#rail-projects .pf-folder[data-folder="${oldId}"]`);
  await focus(`#rail-projects .pf-more[data-id="${oldId}"]`);
  await key("Enter");
  await until(() => document.querySelector(".place-menu .ctx-item.danger"), "folder menu");
  await ev(() => { document.querySelector(".place-menu .ctx-item.danger").focus(); return true; });
  await key("Enter");
  await until(() => document.querySelector(".pf-pop"), "delete confirm");
  s = await ev(() => ({ title: document.querySelector(".pf-pop h3").textContent, body: document.querySelector(".pf-pop p").textContent, focus: document.activeElement?.dataset.act }));
  assert.deepEqual(s, { title: "Delete folder “Old stuff”?", body: "Its project goes back to No folder. Nothing on disk is deleted.", focus: "pf-delete-cancel" });
  await key("Escape");
  await until(() => !document.querySelector(".pf-pop"), "Esc cancels");
  assert.ok((await groups())["Old stuff"], "still there after Cancel");
  await focus(`#rail-projects .pf-folder[data-folder="${oldId}"]`);
  await key("Delete");
  await until(() => document.querySelector(".pf-pop"), "Delete key asks too");
  await ev(() => { document.querySelector('.pf-pop [data-act="pf-delete-yes"]').click(); return true; });
  await until(() => !document.querySelector(".pf-pop"), "deleted");
  g = await groups();
  assert.equal(g["Old stuff"], undefined);
  assert.ok(g["No folder"].includes("scratch"));

  // Folders survive a reload (localStorage on this device; nothing was sent to the backend).
  const before = await groups();
  await load();
  await until(() => document.querySelectorAll("#rail-projects .pf-folder").length === 4, "folders after reload");
  assert.deepEqual(await groups(), before, "same folders and projects after a restart");
  await shot("01-folders-filled.png");

  // ---- Ctrl+P switcher ----
  await focus('#nav [data-view="board"]');
  await key("p", 2);
  await until(() => document.querySelector("#switcher[open]") && document.activeElement?.id === "psw-box", "Ctrl+P opens with the search box focused");
  s = await ev(() => ({ rows: [...document.querySelectorAll("#switcher .psw-row .psw-name")].map((x) => x.textContent), sel: document.querySelector("#switcher .psw-row.is-sel .psw-name").textContent,
    group: document.querySelector("#switcher .pal-group h3").textContent, count: document.getElementById("psw-count").textContent, of: document.getElementById("psw-of").textContent,
    chips: [...document.querySelectorAll("#switcher .psw-chip")].map((x) => x.textContent), first: document.querySelector("#switcher .psw-row .psw-sub").textContent,
    ad: document.getElementById("psw-box").getAttribute("aria-activedescendant") }));
  assert.equal(s.rows[0], "century-jang-ws");
  assert.equal(s.first, "Client work · current");
  assert.equal(s.group, "Recent");
  assert.equal(s.count, "7 projects");
  assert.equal(s.of, "7 of 7");
  assert.deepEqual(s.chips, ["All", "Needs you · 2", "Working · 1", "Idle · 4"]);
  assert.equal(s.ad, "psw-opt-0");
  await shot("06-switcher-open.png");
  await key("ArrowDown");
  assert.equal(await ev(() => document.getElementById("psw-box").getAttribute("aria-activedescendant")), "psw-opt-1");
  await key("ArrowUp");
  await key("ArrowUp");
  assert.equal(await ev(() => document.getElementById("psw-box").getAttribute("aria-activedescendant")), "psw-opt-6", "↑ wraps to the last row");
  // Tab goes to the filters; Enter on a chip filters; Tab cycles back to the search box.
  await key("Tab");
  assert.equal(await ev(() => document.activeElement?.dataset.id), "all");
  await key("Tab");
  assert.equal(await ev(() => document.activeElement?.dataset.id), "needs");
  await key("Enter");
  s = await ev(() => ({ rows: [...document.querySelectorAll("#switcher .psw-row .psw-name")].map((x) => x.textContent), focus: document.activeElement?.dataset.id, on: document.querySelector("#switcher .psw-chip.is-on").dataset.id }));
  assert.deepEqual(s, { rows: ["century-jang-ws", "product-launch-film"], focus: "needs", on: "needs" });
  for (let i = 0; i < 4; i++) await key("Tab");
  assert.equal(await ev(() => document.activeElement?.id), "psw-box", "focus stays inside the switcher");
  // Search by name; Enter opens the highlighted project.
  await ev(() => { document.querySelector('#switcher .psw-chip[data-id="all"]').click(); document.getElementById("psw-box").focus(); return true; });
  await type("loom");
  assert.deepEqual(await ev(() => [...document.querySelectorAll("#switcher .psw-row .psw-name")].map((x) => x.textContent)), ["loom"]);
  assert.equal(await ev(() => document.getElementById("psw-count").textContent), "1 match");
  await key("Enter");
  await until(() => !document.querySelector("#switcher[open]") && document.querySelector('#rail-projects .pf-project.current[data-project="w-loom"]'), "Enter opened loom");
  // The missing project: a red row with Locate… (frame 07).
  await key("p", 2);
  await until(() => document.querySelector("#switcher[open]"), "reopen");
  await type("film");
  s = await ev(() => [...document.querySelectorAll("#switcher .psw-row")].map((r) => [r.querySelector(".psw-name").textContent, r.classList.contains("is-missing"), r.querySelector(".psw-meta").textContent]));
  assert.deepEqual(s.find((r) => r[0] === "film-archive"), ["film-archive", true, "Folder missing · Locate…"]);
  // No match (frame 08): Create and Clear; Esc clears first, then closes; focus returns to the opener.
  await page.evaluate(`document.getElementById("psw-box").select()`);
  await type("invoice tool");
  s = await ev(() => ({ empty: document.querySelector("#switcher .psw-empty strong")?.textContent, actions: [...document.querySelectorAll("#switcher .psw-action .psw-name")].map((x) => x.textContent),
    count: document.getElementById("psw-count").textContent }));
  assert.deepEqual(s, { empty: "No projects match “invoice tool”", actions: ["New project “invoice tool”…", "Clear search and filters"], count: "0 matches" });
  await shot("08-switcher-no-matches.png");
  await key("Escape");
  s = await ev(() => ({ open: !!document.querySelector("#switcher[open]"), q: document.getElementById("psw-box").value, rows: document.querySelectorAll("#switcher .psw-row").length }));
  assert.deepEqual(s, { open: true, q: "", rows: 7 }, "Esc in the no-match state clears");
  await key("Escape");
  await until(() => !document.querySelector("#switcher[open]"), "Esc closes");
  await focus('#nav [data-view="board"]');
  await key("p", 2);
  await until(() => document.querySelector("#switcher[open]"), "open from Board");
  await key("Escape");
  await until(() => document.activeElement?.matches?.('#nav [data-view="board"]'), "focus returns to the opener");
  // The PROJECTS search button opens it too and gets focus back.
  await ev(() => { const b = document.querySelector('#rail-projects [data-act="pf-switcher"]'); b.focus(); b.click(); return true; });
  await until(() => document.querySelector("#switcher[open]"), "search button opens it");
  await type("invoice tool");
  await key("Enter");
  await until(() => document.querySelector('#modal[open] form[data-form="project"]'), "Create opens New project");
  assert.equal(await ev(() => document.querySelector('#modal form[data-form="project"] input[name="name"]').value), "invoice tool", "with the name typed");
  await key("Escape");
  await until(() => !document.querySelector("#modal[open]"), "New project closed");
  // Ctrl+K stays the global search.
  await page.evaluate(`document.body.focus()`);
  await key("k", 2);
  await until(() => document.querySelector("#modal[open] .pal") && !document.querySelector("#switcher[open]"), "Ctrl+K opens the global search");
  await key("Escape");
  assert.deepEqual(errors, [], "no console errors");
  console.log("PASS folders + switcher in Chrome: create, duplicate error, F2 rename, ⋯ › Move, drag, failed-move toast + Locate, delete confirm, reload, Ctrl+P keys, no match, Ctrl+K.");
} finally {
  await browser.close();
  server.close();
}
