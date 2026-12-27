#!/usr/bin/env node
// Century at real scale: seeds a big Space and two big local projects, measures UI render times,
// JS heap and Rust op latency, prints a table and exits 1 when any measurement is over its threshold.
//
//   node tests/perf/bench.mjs                 # everything that can run here
//   node tests/perf/bench.mjs --json out.json # also write the numbers
//   node tests/perf/bench.mjs --no-check      # print only, never fail on thresholds
//   node tests/perf/bench.mjs --only ui --ui DIR   # UI only, served from another ui/ copy (before/after)
//
// UI: ui/ in headless Chrome with the visual harness's fake backend (tests/visual/fixtures.mjs),
// plus an in-page generator for 10k #general messages, 500 board cards, 300 issues, 200 resource
// files and two local projects with 5k messages each. Needs CHROME_PATH (SKIP otherwise).
// Rust: a throwaway century-e2e-host (its own temp CENTURY_DB, never the real board) seeded
// through /invoke. Needs the debug build (SKIP otherwise):
//   CARGO_TARGET_DIR=... cargo build --locked --manifest-path src-tauri/Cargo.toml --bin century-e2e-host
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const CHECK = !args.includes("--no-check");
const UI = resolve(opt("--ui") || join(ROOT, "ui"));

export const SCALE = { channelMessages: 10_000, boardCards: 500, issues: 300, files: 200, localProjects: 2, localMessages: 5_000, localTasks: 120 };

// Thresholds (ms / MB / nodes): about 2x the numbers measured after the W3 perf fixes (Apple M-series,
// headless Chrome, debug Rust build), and far below the numbers before them where something was
// fixed; "before" is noted per row. Rust rows time a debug build over loopback HTTP.
export const THRESHOLDS = {
  "ui.space.open": 250,         // before ~2100 (opening the Space repainted the 10k-post desk)
  "ui.chat.open": 150,          // before ~1850 (10k posts rendered)
  "ui.chat.scrollWork": 5,      // before ~1.3
  "ui.chat.newMessage": 250,    // before ~1400 (includes the 60 ms change debounce)
  "ui.chat.idleCpu10s": 300,    // before ~1300-1700 (whole thread fetched and rebuilt every 4.5 s)
  "ui.chat.loadEarlier": 200,
  "ui.chat.idleSnapshots": 7,   // before 12-14/min (every 4.5 s tick); gated by board.rev: 0-6 (minute tick)   // new: one more page of 200 posts
  "ui.board.open": 250,         // before ~110 (500 cards; not changed)
  "ui.issues.open": 150,
  "ui.resources.open": 120,
  "ui.palette.search": 250,     // includes the 70 ms debounce
  "ui.local.open": 120,
  "ui.local.threadOpen": 200,   // before ~960 (5k posts)
  "ui.local.board": 150,
  "ui.heap.mb": 22,             // before ~23.5 (includes the in-page fixture data, ~8 MB)
  "ui.dom.nodes": 20_000,       // before ~300k
  "rust.snapshot": 40,
  "rust.snapshot.board": 80,
  "rust.board.rev": 10,         // new (Slice B): the idle tick reads this instead of the snapshot
  "rust.thread.delta": 40,      // new (Slice B): the 200-post page computed in full, only changed rows sent
  "rust.thread.full": 800,      // the whole 10k thread; the UI no longer asks for it on refresh
  "rust.thread.page": 30,       // before: no paging, ~185 (the whole thread)
  "rust.context": 60,
  "rust.search.word": 150,
  "rust.search.phrase": 60,
  "rust.search.thai": 60,
  "rust.unread.counts": 50,
  "rust.message.post": 15,
};

const rows = [];
const record = (name, value, unit = "ms", note = "") => rows.push({ name, value, unit, note });
const skip = (area, why) => rows.push({ name: area, skip: why });
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------- Rust (century-e2e-host)
async function rustBench() {
  const target = process.env.CARGO_TARGET_DIR || join(ROOT, "src-tauri", "target");
  const exe = join(target, "debug", process.platform === "win32" ? "century-e2e-host.exe" : "century-e2e-host");
  if (!existsSync(exe)) return skip("rust", `no ${exe} (build century-e2e-host first)`);
  const root = mkdtempSync(join(tmpdir(), "century-perf-"));
  const db = join(root, "data", "century.sqlite3");
  const child = spawn(exe, [], {
    env: { ...process.env, HOME: join(root, "home"), USERPROFILE: join(root, "home"), CENTURY_DB: db, CENTURY_BOARD_DB: db },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stderr.on("data", (d) => (logs += d));
  const port = await new Promise((ok, fail) => {
    let out = "";
    child.stdout.on("data", (d) => { out += d; const m = /LISTENING (\d+)/.exec(out); if (m) ok(m[1]); });
    child.on("exit", (code) => fail(new Error(`century-e2e-host exited ${code}: ${logs}`)));
  });
  const invoke = async (op, payload = {}) => {
    const res = await fetch(`http://127.0.0.1:${port}/invoke`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, payload }) });
    const answer = await res.json();
    if (!answer.ok) throw new Error(`${op}: ${answer.error}`);
    return answer.value;
  };
  const time = async (name, op, payload, n = 7) => {
    const xs = [];
    let value;
    for (let i = 0; i < n; i++) { const t0 = performance.now(); value = await invoke(op, payload); xs.push(performance.now() - t0); }
    record(name, median(xs), "ms");
    return value;
  };
  try {
    const t0 = performance.now();
    const space = await invoke("project.create", { name: "Perf Space ws" });
    const general = await invoke("task.create", { workspaceId: space.id, title: "#general", goal: "Team coordination" });
    const locals = [];
    for (let p = 0; p < SCALE.localProjects; p++) {
      const project = await invoke("project.create", { name: `Perf local ${p + 1}` });
      const tasks = [];
      for (let i = 0; i < SCALE.localTasks; i++) tasks.push(await invoke("task.create", { workspaceId: project.id, title: `Local task ${p + 1}.${i}`, goal: i % 3 ? "" : "Keep the build green on both platforms" }));
      locals.push({ project, tasks });
    }
    // The desktop posts as "You" (controller.rs); authors do not change any measured op.
    const post = (taskId, i) => invoke("message.post", { taskId, kind: i % 17 === 0 ? "decision" : i % 11 === 0 ? "result" : "note",
      body: i % 23 === 0 ? `สรุปรอบที่ ${i}: ปุ่มย่อหน้าต่างทับช่องค้นหา แก้ใน ui/styles.css` : `Message ${i} about the caption buttons, ui/styles.css and the relay sync window.` });
    const batch = async (n, fn) => { for (let i = 0; i < n; i += 50) await Promise.all(Array.from({ length: Math.min(50, n - i) }, (_, k) => fn(i + k))); };
    // Posts in one task keep their order per batch; the bench does not depend on exact order.
    await batch(SCALE.channelMessages, (i) => post(general.id, i));
    for (const { tasks } of locals) await batch(SCALE.localMessages, (i) => post(tasks[0].id, i));
    console.log(`seeded the Rust board in ${((performance.now() - t0) / 1000).toFixed(1)} s (${root})`);
    await time("rust.snapshot", "snapshot", {});
    await time("rust.snapshot.board", "snapshot", { signalWorkspace: locals[0].project.id, boardWorkspace: locals[0].project.id });
    // The idle tick's change gate (Slice B): what a tick costs while nothing changed.
    await time("rust.board.rev", "board.rev", {});
    const full = await time("rust.thread.full", "task.thread", { taskId: general.id }, 5);
    if (full.length !== SCALE.channelMessages) throw new Error(`task.thread returned ${full.length} posts`);
    // Paged history (W3): the newest 200 posts. An older build ignores `limit` and returns all.
    const page = await time("rust.thread.page", "task.thread", { taskId: general.id, limit: 200 });
    if (page.length !== 200 && page.length !== SCALE.channelMessages) throw new Error(`paged task.thread returned ${page.length} posts`);
    if (page.length === SCALE.channelMessages) rows.at(-1).note = "no paging in this build";
    // Thread delta (Slice B): the same page with the window's hashes; nothing changed, no rows sent.
    const first = await invoke("task.thread", { taskId: general.id, limit: 200, known: {} });
    if (first?.hashes) {
      const delta = await time("rust.thread.delta", "task.thread", { taskId: general.id, limit: 200, known: first.hashes });
      rows.at(-1).note = `${delta.rows.length} rows sent of ${delta.ids.length}; full page ${JSON.stringify(page).length} B, delta ${JSON.stringify(delta).length} B`;
    }
    await time("rust.context", "task.context", { taskId: general.id });
    await time("rust.search.word", "search.query", { q: "caption", scope: "all", limit: 40 });
    await time("rust.search.phrase", "search.query", { q: "relay sync 4242", scope: "all", limit: 40 });
    await time("rust.search.thai", "search.query", { q: "ช่องค้นหา", scope: "messages", limit: 60 });
    await time("rust.unread.counts", "unread.counts", { names: ["You", "KJ"], taskIds: locals.flatMap((l) => l.tasks.map((t) => t.id)).slice(0, 200) });
    let i = SCALE.channelMessages;
    const xs = [];
    for (let k = 0; k < 9; k++) { const t1 = performance.now(); await post(general.id, i++); xs.push(performance.now() - t1); }
    record("rust.message.post", median(xs));
  } finally {
    await fetch(`http://127.0.0.1:${port}/shutdown`, { method: "POST" }).catch(() => {});
    await Promise.race([once(child, "exit"), sleep(5000)]);
    if (child.exitCode === null) child.kill();
  }
}

// ---------------------------------------------------------------- UI (headless Chrome)
// Runs in the page after the visual fixture: grows its data in place and serves the big ops.
function bigData(scale) {
  return `(() => {
  const S = ${JSON.stringify(scale)};
  const base = window.__TAURI__.core.invoke;
  const NOW = Date.now();
  let rnd = 7; const r = (n) => ((rnd = (rnd * 1103515245 + 12345) % 2147483648) % n);
  const authors = [['Molt', 's2'], ['Jackal', 's1'], ['You', null], ['Loki', null]];
  const words = 'caption relay board sync window agent build review issue resource token theme sidebar drawer palette'.split(' ');
  const sentence = (i) => { const n = 6 + r(28); const out = []; for (let k = 0; k < n; k++) out.push(words[r(words.length)]); if (i % 9 === 0) out.push('see ui/styles.css'); if (i % 31 === 0) out.push('\\n\\n\`\`\`\\ncargo test --locked\\n\`\`\`'); return 'Message ' + i + ': ' + out.join(' ') + '.'; };
  const thread = (taskId, prefix, n) => Array.from({ length: n }, (_, i) => { const [author, sessionId] = authors[i % 7 === 0 ? 2 : r(authors.length)];
    return { id: prefix + i, seq: i + 1, taskId, author, sessionId, recipientId: null, replyTo: null, kind: i % 17 === 0 ? 'decision' : i % 13 === 0 ? 'result' : 'note', body: sentence(i), createdAt: NOW - (n - i) * 45000 }; });
  const THREADS = { t1: thread('t1', 'g-', S.channelMessages) };
  const extraWs = [], extraTasks = [];
  for (let p = 0; p < S.localProjects; p++) {
    const id = 'lp' + p; extraWs.push({ id, name: 'perf-local-' + (p + 1), path: '/Users/kj/perf/local-' + (p + 1), sample: 0, folderless: 0 });
    for (let i = 0; i < S.localTasks; i++) extraTasks.push({ id: id + '-t' + i, workspaceId: id, title: 'Local task ' + (p + 1) + '.' + i + ' ' + words[i % words.length], goal: i % 3 ? '' : 'Keep the build green', stage: ['open', 'in_progress', 'review', 'done'][i % 4], updatedAt: NOW - i * 60000, rank: NOW - i * 60000 });
    THREADS[id + '-t0'] = thread(id + '-t0', id + '-m', S.localMessages);
  }
  // ws1 itself also gets the local tasks of the first big project's size, so its sidebar is long.
  for (let i = 0; i < S.localTasks; i++) extraTasks.push({ id: 'w1-t' + i, workspaceId: 'ws1', title: 'Studio task ' + i + ' ' + words[i % words.length], goal: '', stage: ['todo', 'in_progress', 'review', 'done'][i % 4], updatedAt: NOW - 3600000 - i * 60000, rank: NOW - 3600000 - i * 60000 });
  let grown = false, snap = null, detail = null;
  const listeners = [];
  window.__perfEmit = () => listeners.forEach((fn) => fn({ payload: null }));
  // board.rev (the idle refresh's change gate) moves with every post; ops are counted.
  let rev = 1;
  window.__perfOps = {};
  window.__perfPost = (body) => { rev++; const t = THREADS.t1, n = t.length; t.push({ id: 'g-' + n, seq: n + 1, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note', body, createdAt: Date.now() }); return 'g-' + n; };
  window.__perfLast = (taskId) => THREADS[taskId].at(-1).id;
  window.__perfFirst = (taskId) => THREADS[taskId][0].id;
  const pageOf = (rows, p) => {
    const limit = Number(p?.limit) || 0;
    let list = rows;
    if (p && p.beforeSeq != null) list = list.filter((m) => m.seq < Number(p.beforeSeq));
    if (p && p.sinceId) { const at = rows.findIndex((m) => m.id === p.sinceId); if (at >= 0) return rows.slice(Math.max(0, Math.min(at, rows.length - limit))); }
    return limit > 0 ? list.slice(-limit) : list;
  };
  const grow = async () => {
    if (grown) return; grown = true;
    snap = await base('invoke', { op: 'snapshot', payload: {} });
    snap.workspaces.push(...extraWs); snap.tasks.push(...extraTasks);
    for (const w of extraWs) for (const [stage, position] of [['open', 0], ['in_progress', 1], ['review', 2], ['done', 3]]) snap.projectStages.push({ workspaceId: w.id, stage, label: stage, position });
    snap.messages = Object.values(THREADS).flatMap((t) => t.slice(-40)).slice(-100);
    detail = await base('invoke', { op: 'desktop.spaceDetail', payload: { spaceId: 'sp1' } });
    detail.boardCards.length = 0; detail.issues.length = 0; detail.files.length = 0;
    const stages = ['open', 'in_progress', 'review', 'done'], st = ['open', 'investigating', 'fixed', 'closed'], pr = ['low', 'medium', 'high', 'urgent'];
    for (let i = 0; i < S.boardCards; i++) detail.boardCards.push({ id: 'sb' + i, title: 'Card ' + i + ': ' + sentence(i).slice(0, 60), body: i % 2 ? 'Acceptance: ' + sentence(i + 1).slice(0, 80) : '', stage: stages[i % 4], assignee: ['Molt', 'Jackal', '', 'KJ'][i % 4], updatedAt: NOW - i * 300000 });
    for (let i = 0; i < S.issues; i++) detail.issues.push({ id: 'si' + i, number: S.issues - i, title: 'Issue ' + i + ': ' + sentence(i).slice(0, 60), body: sentence(i + 7), status: st[i % 4], priority: pr[i % 4], assignee: i % 3 ? 'Molt' : '', device: i % 2 ? 'KJ-WIN' : 'KJ-MBP', author: 'Jackal', createdAt: NOW - i * 3600000, updatedAt: NOW - i * 1800000 });
    const folders = ['docs', 'rules', 'share-resources'];
    for (let i = 0; i < S.files; i++) detail.files.push({ relPath: folders[i % 3] + '/area-' + (i % 9) + '/file-' + i + '.md', content: '# File ' + i + '\\n\\n' + sentence(i), version: 1 + (i % 5), updatedBy: 'KJ-MBP', updatedAt: NOW - i * 600000 });
  };
  const search = (p) => {
    const words = String(p?.q || '').toLowerCase().split(/\\s+/).filter(Boolean), out = [];
    const hit = (t) => words.length && words.every((w) => t.toLowerCase().includes(w));
    const task = Object.fromEntries(snap.tasks.map((t) => [t.id, t]));
    for (const [tid, rows] of Object.entries(THREADS)) { for (let i = rows.length - 1; i >= 0 && out.length < 40; i--) { const m = rows[i]; if (hit(m.body)) out.push({ kind: 'message', id: m.id, taskId: tid, title: task[tid]?.title || tid, author: m.author, projectName: 'perf', createdAt: m.createdAt, snippet: m.body.slice(0, 140) }); } }
    for (const i of detail.issues) if (out.length < 60 && hit(i.title + ' ' + i.body)) out.push({ kind: 'issue', id: i.id, title: i.title, spaceId: 'sp1', spaceName: 'Century Jang', channelId: 'c-issues', channelName: 'issues', meta: { number: i.number, status: i.status }, snippet: i.body.slice(0, 140) });
    return { q: p?.q || '', scope: p?.scope || 'all', results: out.slice(0, Number(p?.limit) || 40) };
  };
  window.__TAURI__.core.invoke = async (cmd, a) => {
    await grow();
    const op = a?.op, p = a?.payload;
    window.__perfOps[op] = (window.__perfOps[op] || 0) + 1;
    if (op === 'board.rev') return { rev: 'r' + rev };
    if (op === 'task.thread' && THREADS[p?.taskId]) {
      const rows = pageOf(THREADS[p.taskId], p);
      if (!p.known) return rows;
      // A delta like controller/board_rev.rs: the window's ids, only rows it does not hold.
      const out = rows.filter((m) => p.known[m.id] !== 'h' + m.seq);
      return { ids: rows.map((m) => m.id), rows: out, hashes: Object.fromEntries(out.map((m) => [m.id, 'h' + m.seq])) };
    }
    if (op === 'task.thread' && p?.taskId && p.taskId.includes('-t')) return [];
    if (op === 'search.query') return search(p);
    if (op === 'snapshot') { const s = await base(cmd, a); return { ...s, boardRev: 'r' + rev }; }
    if (op === 'unread.counts') return { tasks: {} };
    return base(cmd, a);
  };
  // Only the board's change event: other listeners (updates.js) expect their own payloads.
  window.__TAURI__.event.listen = async (name, fn) => { if (name === 'century-changed') listeners.push(fn); return () => {}; };
  // In-page timing: run an action, wait for a selector, then two frames (style, layout, paint).
  window.__perfTime = async (action, selector, timeout = 60000) => {
    const t0 = performance.now();
    await action();
    while (!document.querySelector(selector)) { if (performance.now() - t0 > timeout) throw new Error('timed out waiting for ' + selector); await new Promise((r) => setTimeout(r, 0)); }
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    return performance.now() - t0;
  };
})();`;
}

const MIME = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".json": "application/json", ".ico": "image/x-icon" };
function serve() {
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
    if (!(file === UI || file.startsWith(UI + sep)) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(readFileSync(file));
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

async function uiBench() {
  if (!process.env.CHROME_PATH) return skip("ui", "CHROME_PATH is not set");
  const { launch } = await import("../visual/cdp.mjs");
  const { initScript } = await import("../visual/fixtures.mjs");
  const server = await serve();
  const browser = await launch();
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
  try {
    await page.send("Page.enable"); await page.send("Runtime.enable"); await page.send("Performance.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 880, deviceScaleFactor: 2, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }, { name: "prefers-reduced-motion", value: "reduce" }] });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "space", theme: "dark", platform: "macos", view: { view: "desk", workspaceId: "ws1" } }) });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: bigData(SCALE) });
    const loaded = page.once("Page.loadEventFired");
    await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
    await loaded;
    await page.evaluate("document.fonts.ready.then(() => true)");
    await sleep(1500);
    const click = (sel) => `() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('nothing matches ${sel.replace(/'/g, "")}'); el.click(); }`;
    const measure = async (name, action, wait, note = "") => {
      const ms = await page.evaluate(`window.__perfTime(${action}, ${JSON.stringify(wait)})`);
      record(name, ms, "ms", note);
      await sleep(400);
      return ms;
    };
    const cpu = async () => Object.fromEntries((await page.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));

    await measure("ui.space.open", click('.server-pill[data-id="sp1"]'), "body.in-space .space-ch-btn");
    const lastG = await page.evaluate("window.__perfLast('t1')");
    await measure("ui.chat.open", click('.space-ch-btn[data-id="c-general"]'), `#thread [data-message="${lastG}"]`);
    await sleep(800);
    const posts = await page.evaluate("document.querySelectorAll('#thread [data-message]').length");
    rows.at(-1).note = `${posts} posts in the DOM`;
    // Scroll the conversation from the newest post to the top in 30 steps, one frame each, and
    // count the main-thread work per step (frame time itself is locked to the display rate).
    const s0 = await cpu();
    await page.evaluate(`(async () => {
      const el = document.querySelector('#sheet .sheet-scroll'); const steps = 30, from = el.scrollTop;
      for (let i = 1; i <= steps; i++) { el.scrollTop = from - (from * i) / steps; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); }
      el.scrollTop = el.scrollHeight; return true;
    })()`);
    const s1 = await cpu();
    record("ui.chat.scrollWork", ((s1.TaskDuration - s0.TaskDuration) * 1000) / 30, "ms", "main-thread work per scroll step (30 steps)");
    await sleep(300);
    // A new post arrives: the backend says "century-changed", the app refreshes and paints it.
    await measure("ui.chat.newMessage", `() => { window.__perfNew = window.__perfPost('A new post while 10k are loaded'); window.__perfEmit(); }`, "#thread [data-message=\"g-" + 10000 + "\"]");
    // Main-thread work while the conversation sits open (refresh every 4.5 s, polls).
    const ops0 = await page.evaluate("({...window.__perfOps})");
    const a = await cpu(); await sleep(10_000); const b = await cpu();
    const ops1 = await page.evaluate("({...window.__perfOps})");
    const calls = (op) => (ops1[op] || 0) - (ops0[op] || 0);
    record("ui.chat.idleCpu10s", (b.TaskDuration - a.TaskDuration) * 1000, "ms", "main-thread task time over 10 s");
    record("ui.chat.idleSnapshots", calls("snapshot") * 6, "calls/min", `snapshot ${calls("snapshot")}, task.thread ${calls("task.thread")}, board.rev ${calls("board.rev")} in 10 s`);
    const hasEarlier = await page.evaluate("Boolean(document.querySelector('#thread [data-act=\"thread-earlier\"]'))");
    if (hasEarlier) {
      const before = await page.evaluate("document.querySelectorAll('#thread [data-message]').length");
      await measure("ui.chat.loadEarlier", click('#thread [data-act="thread-earlier"]'), `#thread [data-message]:nth-of-type(${before + 1})`);
      const after = await page.evaluate("document.querySelectorAll('#thread [data-message]').length");
      rows.at(-1).note = `${before} -> ${after} posts`;
    } else record("ui.chat.loadEarlier", 0, "ms", "n/a: whole history rendered");
    await measure("ui.board.open", click('.space-ch-btn[data-id="c-board"]'), '#page .bd-card[data-id]');
    rows.at(-1).note = `${await page.evaluate("document.querySelectorAll('#page .bd-card').length")} cards in the DOM`;
    await measure("ui.issues.open", click('.space-ch-btn[data-id="c-issues"]'), "#page .sx-irow");
    await measure("ui.resources.open", click('.space-ch-btn[data-id="c-res"]'), "#page .sx-file");
    await page.evaluate(`(${click(".topbar .search-trigger")})()`);
    await sleep(500);
    await measure("ui.palette.search", `() => { const box = document.getElementById('search-box'); box.value = 'caption relay'; box.dispatchEvent(new Event('input', { bubbles: true })); }`, '#results .pal-row[data-kind="message"]', "includes the palette's 70 ms debounce");
    await page.evaluate(`(() => { document.getElementById('search-box').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); })()`);
    await sleep(400);
    await page.evaluate("document.getElementById('modal')?.open && document.getElementById('modal').close()");
    await measure("ui.local.open", click(".server-pill-local"), '#rail-tasks [data-act="task"]');
    // Switch to the first big local project (5k posts on its first task) the way a user does.
    await page.evaluate(`(${click('#nav [data-act="workspace-menu"]')})()`);
    await sleep(400);
    await page.evaluate(`window.__perfTime(${click('#modal [data-act="switch-workspace"][data-id="lp0"]')}, '#rail-tasks [data-act="rail-tasks-more"]')`);
    await sleep(600);
    // Its first task is still open, so the sidebar keeps it behind "Show N more".
    await page.evaluate(`(${click('#rail-tasks [data-act="rail-tasks-more"]')})()`);
    await sleep(300);
    const lastL = await page.evaluate("window.__perfLast('lp0-t0')");
    await measure("ui.local.threadOpen", click('#rail-tasks [data-act="task"][data-id="lp0-t0"]'), `#thread [data-message="${lastL}"]`);
    await measure("ui.local.board", click('#nav [data-view="board"]'), 'body[data-screen="board"] #page .bd-card');
    // Heap after the big views, after a GC.
    await page.send("HeapProfiler.enable").catch(() => {});
    await page.send("HeapProfiler.collectGarbage").catch(() => {});
    await page.evaluate(`window.__perfTime(${click('.server-pill[data-id="sp1"]')}, 'body.in-space')`);
    await page.evaluate(`window.__perfTime(${click('.space-ch-btn[data-id="c-general"]')}, '#thread [data-message]')`);
    await sleep(1500);
    await page.send("HeapProfiler.collectGarbage").catch(() => {});
    const m = await cpu();
    record("ui.heap.mb", m.JSHeapUsedSize / 1048576, "MB", "JS heap with #general open, after GC");
    record("ui.dom.nodes", m.Nodes, "nodes", "live DOM nodes");
    if (errors.length) record("ui.page.errors", errors.length, "errors", errors.slice(0, 2).join(" | ").slice(0, 160));
  } finally {
    await page.close().catch(() => {});
    await browser.close();
    server.close();
  }
}

async function main() {
  const only = opt("--only");
  if (!only || only === "rust") await rustBench().catch((e) => { record("rust.error", 1, "error", e.message.slice(0, 200)); });
  if (!only || only === "ui") await uiBench().catch((e) => { record("ui.error", 1, "error", e.message.slice(0, 200)); });
  let failed = 0;
  const pad = (s, n) => String(s).padEnd(n);
  console.log("\n" + pad("measurement", 24) + pad("value", 12) + pad("threshold", 12) + "result  note");
  for (const row of rows) {
    if (row.skip) { console.log(pad(row.name, 24) + "SKIP        " + row.skip); continue; }
    const limit = THRESHOLDS[row.name];
    const shown = row.unit === "ms" || row.unit === "MB" ? row.value.toFixed(1) + " " + row.unit : row.value + " " + row.unit;
    const over = row.unit === "error" || row.unit === "errors" || (limit !== undefined && row.value > limit);
    if (over) failed++;
    console.log(pad(row.name, 24) + pad(shown, 12) + pad(limit ?? "-", 12) + pad(over ? "FAIL" : "ok", 8) + (row.note || ""));
  }
  if (opt("--json")) writeFileSync(opt("--json"), JSON.stringify(rows, null, 2));
  if (failed && CHECK) { console.log(`\n${failed} measurement(s) over threshold.`); process.exit(1); }
  console.log(failed ? `\n${failed} over threshold (--no-check).` : "\nAll measurements within thresholds.");
}

main().catch((e) => { console.error(e); process.exit(1); });
