#!/usr/bin/env node
// Perf Slice B: the idle refresh's change gate (ui/refresh-gate.js, controller/board_rev.rs),
// thread deltas (`task.thread` with `known`, ui/thread-window.js mergeThread) and the keyed
// repaint of the conversation (ui/thread-reconcile.js, views.js threadChunks).
// Node: the pure helpers. Chrome (CHROME_PATH): the real app on the visual fixtures, with a
// fake backend that answers board.rev and thread deltas: idle ticks read no snapshot while
// the rev holds, a new / edited / deleted post repaints only its own article (the other
// articles keep their nodes and focus), and the thread's DOM equals a full innerHTML write.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, extname, sep, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mergeThread } from "../ui/thread-window.js";
import { planChunks, keyedChunks } from "../ui/thread-reconcile.js";
import { createRefreshGate } from "../ui/refresh-gate.js";
import { threadRows, threadChunks } from "../ui/views.js";

// ---------- mergeThread: deltas from `task.thread` with `known` ----------
{
  const a = { id: "a", body: "one" }, b = { id: "b", body: "two" }, c = { id: "c", body: "three" };
  assert.deepEqual(mergeThread(null, [a, b]), { rows: [a, b], hashes: null }, "a plain array replaces everything");
  const first = mergeThread(null, { ids: ["a", "b"], rows: [a, b], hashes: { a: "1", b: "2" } });
  assert.deepEqual(first, { rows: [a, b], hashes: { a: "1", b: "2" } });
  // Nothing changed: no rows, same objects.
  const same = mergeThread(first, { ids: ["a", "b"], rows: [], hashes: {} });
  assert.equal(same.rows[0], a, "unchanged rows keep their objects");
  assert.equal(same.rows[1], b);
  // Appended.
  const more = mergeThread(first, { ids: ["a", "b", "c"], rows: [c], hashes: { c: "3" } });
  assert.deepEqual(more.rows.map((m) => m.id), ["a", "b", "c"]);
  assert.equal(more.rows[0], a);
  assert.equal(more.hashes.c, "3");
  // Edited (or a delivery count, a turn chip): the new row replaces the old one.
  const b2 = { id: "b", body: "two, edited" };
  const edited = mergeThread(more, { ids: ["a", "b", "c"], rows: [b2], hashes: { b: "2e" } });
  assert.equal(edited.rows[1], b2);
  assert.equal(edited.hashes.b, "2e");
  assert.equal(edited.rows[2], c);
  // Deleted, and moved (a handoff re-sequences its post).
  const moved = mergeThread(edited, { ids: ["c", "a"], rows: [], hashes: {} });
  assert.deepEqual(moved.rows.map((m) => m.id), ["c", "a"]);
  assert.deepEqual(Object.keys(moved.hashes).sort(), ["a", "c"], "a deleted row's hash is dropped");
  // A reply naming a row this window never had: the caller reads the thread in full.
  assert.equal(mergeThread(first, { ids: ["a", "z"], rows: [], hashes: {} }), null);
  assert.equal(mergeThread(first, { nope: true }), null);
}

// ---------- planChunks / keyedChunks ----------
{
  const prev = [{ key: "earlier", html: "<div>e</div>" }, { key: "m:a", html: "<article>a</article>" }, { key: "m:b", html: "<article>b</article>" }];
  const next = [{ key: "m:a", html: "<article>a</article>" }, { key: "m:b", html: "<article>b2</article>" }, { key: "m:c", html: "<article>c</article>" }];
  const plan = planChunks(prev, next);
  assert.deepEqual([...plan.reuse], ["m:a"]);
  assert.deepEqual(plan.build, ["m:b", "m:c"]);
  assert.deepEqual(plan.drop, ["earlier", "m:b"]);
  assert.equal(keyedChunks(next), true);
  assert.equal(keyedChunks([{ key: "", html: "x" }]), false, "the skeleton / empty state is not keyed");
  assert.equal(keyedChunks([{ key: "m:", html: "x" }, { key: "m:", html: "y" }]), false, "duplicate keys fall back to a full write");
}

// ---------- the gate ----------
{
  const gate = createRefreshGate();
  const r = { rev: "r1", minute: 5, view: "v" };
  assert.equal(gate.due(r), true, "nothing recorded yet");
  gate.mark(r);
  assert.equal(gate.due({ ...r }), false, "same rev, minute and view: skip");
  assert.equal(gate.due({ ...r, rev: "r2" }), true, "the board moved");
  assert.equal(gate.due({ ...r, minute: 6 }), true, "a new minute (relative times)");
  assert.equal(gate.due({ ...r, view: "w" }), true, "the window shows something else");
  assert.equal(gate.due({ ...r, rev: "" }), true, "no rev (older backend, error): full refresh");
  gate.mark({ rev: "", minute: 5, view: "v" });
  assert.equal(gate.due(r), true, "a snapshot without a rev never arms the gate");
}

// ---------- threadChunks joined is threadRows ----------
{
  const now = Date.now();
  const sessions = [{ id: "c", workspaceId: "w", provider: "Codex", name: "Jackal", status: "idle", mode: "managed", runId: "r1" }];
  const card = { id: "t", workspaceId: "w", title: "Card", goal: "", stage: "open" };
  const thread = Array.from({ length: 30 }, (_, i) => ({ id: "p" + i, seq: i + 1, taskId: "t", author: i % 3 ? "Jackal" : "You", sessionId: i % 3 ? "c" : null,
    kind: i % 7 === 0 ? "question" : "note", body: "Post " + i + (i % 5 === 0 ? " see ui/app.js" : ""), createdAt: now - (30 - i) * 400000, quoteOf: i === 9 ? "p4" : null }));
  const s = { workspaceId: "w", taskId: "t", threadFor: "t", thread, threadMore: true, settings: { userName: "KJ" },
    data: { workspaces: [{ id: "w", name: "ws", path: "/tmp/ws" }], sessions, tasks: [card], requests: [], inputs: [], projectStages: [],
      participants: [{ taskId: "t", sessionId: "c" }], localSpaces: { channels: [] }, messages: [] } };
  const chunks = threadChunks(s, card);
  assert.equal(chunks.map((c) => c.html).join(""), threadRows(s, card));
  assert.equal(chunks[0].key, "earlier");
  assert.equal(chunks.length, 31);
  assert.equal(keyedChunks(chunks), true);
  assert.equal(keyedChunks(threadChunks({ ...s, threadFor: "" }, card)), false, "loading skeleton");
  assert.equal(keyedChunks(threadChunks({ ...s, thread: [] }, card)), false, "empty state");
}
console.log("PASS thread refresh helpers: deltas merge (append, edit, delete, move, unknown row), chunk plan, gate, chunks = threadRows.");

// ---------------------------------------------------------------- Chrome
if (!process.env.CHROME_PATH) {
  console.log("SKIP thread refresh in Chrome (set CHROME_PATH to run it).");
  process.exit(0);
}
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const HERE = dirname(fileURLToPath(import.meta.url));
const UI = resolve(process.env.THREAD_REFRESH_UI || resolve(HERE, "../ui"));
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

// A backend that knows board.rev and thread deltas, over the fixture's own answers.
const FAKE = `(() => {
  const base = window.__TAURI__.core.invoke;
  const threads = {};
  window.__rev = 1; window.__ops = {};
  const hash = (row) => JSON.stringify(row);
  window.__thread = (id) => threads[id];
  window.__bump = () => { window.__rev++; };
  window.__TAURI__.core.invoke = async (cmd, a) => {
    const op = a?.op, p = a?.payload || {};
    window.__ops[op] = (window.__ops[op] || 0) + 1;
    if (op === 'board.rev') return { rev: 'r' + window.__rev };
    if (op === 'snapshot') { const s = await base(cmd, a); return { ...s, boardRev: 'r' + window.__rev }; }
    if (op === 'task.thread') {
      if (!threads[p.taskId]) threads[p.taskId] = (await base(cmd, a)).map((m, i) => ({ seq: i + 1, ...m }));
      let rows = threads[p.taskId];
      if (p.limit) rows = rows.slice(-p.limit);
      // Copies, as over IPC: the window never shares objects with this fake board.
      if (!p.known) return JSON.parse(JSON.stringify(rows));
      const out = rows.filter((m) => p.known[m.id] !== hash(m));
      return JSON.parse(JSON.stringify({ ids: rows.map((m) => m.id), rows: out, hashes: Object.fromEntries(out.map((m) => [m.id, hash(m)])) }));
    }
    return base(cmd, a);
  };
})();`;

const page = await browser.newPage();
const errors = [];
page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
try {
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 880, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "space", theme: "dark", platform: "windows", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" } }) });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: FAKE });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  const ev = (src) => page.evaluate(src);
  const until = async (src, what, ms = 8000) => { for (let t = 0; t < ms; t += 50) { if (await ev(src)) return; await sleep(50); } throw Error("Timed out: " + what); };
  await until("document.querySelectorAll('#thread [data-message]').length > 2", "the #general thread");
  const taskId = await ev("document.querySelector('#thread [data-message]') && Object.keys(window.__ops).length && (() => { for (const id of ['t1','t2']) if (window.__thread(id)) return id; })()");
  assert.ok(taskId, "the thread came from the fake backend");
  // Tag every article: a kept node keeps its tag.
  const tag = `(() => { let i = 0; for (const el of document.querySelectorAll('#thread [data-message]')) el.__tag = ++i; return i; })()`;
  const tagged = await ev(tag);
  const sameMarkup = `(() => { const t = document.getElementById('thread'); const d = document.createElement('div'); d.innerHTML = t._html; return d.innerHTML === t.innerHTML; })()`;
  assert.equal(await ev(sameMarkup), true, "the first paint equals a full innerHTML write");

  // Idle: the rev holds, so ticks read board.rev and no snapshot or thread.
  await sleep(1500);
  const before = await ev("({...window.__ops})");
  const t0 = Date.now();
  await sleep(10_000);
  const after = await ev("({...window.__ops})");
  const n = (op) => (after[op] || 0) - (before[op] || 0);
  const crossedMinute = Math.floor(t0 / 60000) !== Math.floor(Date.now() / 60000);
  console.log(`idle 10 s: board.rev ${n("board.rev")}, snapshot ${n("snapshot")}, task.thread ${n("task.thread")}${crossedMinute ? " (a minute boundary passed)" : ""}`);
  assert.ok(n("board.rev") >= 2, "idle ticks ask for the rev");
  assert.ok(n("snapshot") <= (crossedMinute ? 1 : 0), "no snapshot while the rev holds");
  assert.ok(n("task.thread") <= (crossedMinute ? 1 : 0), "no thread read while the rev holds");

  // Focus a post that will not change; it keeps focus through the repaints.
  await ev("document.querySelector('#thread [data-message]').focus(), true");
  const focusedId = await ev("document.activeElement.dataset.message");

  // A new post (rev moves, no event): only its article is new.
  await ev(`(() => { const t = window.__thread('${taskId}'); const last = t.at(-1); t.push({ ...last, id: 'perf-new', seq: last.seq + 1, body: 'A new post for the gate', createdAt: last.createdAt + 1000, sessionId: last.sessionId, author: last.author }); window.__bump(); return true; })()`);
  await until("Boolean(document.querySelector('#thread [data-message=\"perf-new\"]'))", "the new post after a tick", 7000);
  const kept = await ev("[...document.querySelectorAll('#thread [data-message]')].filter(el => el.__tag).length");
  assert.ok(kept >= tagged - 1, `untouched posts keep their nodes (${kept} of ${tagged})`);
  assert.equal(await ev("document.activeElement.dataset.message"), focusedId, "focus stays on its post");
  assert.equal(await ev(sameMarkup), true, "after a new post the DOM equals a full innerHTML write");

  // An edit in the middle: only that article is rebuilt.
  await ev(tag);
  const mid = await ev(`(() => { const t = window.__thread('${taskId}'); const m = t[Math.floor(t.length / 2)]; m.body = m.body + ' (edited)'; window.__bump(); return m.id; })()`);
  await until(`document.querySelector('#thread [data-message="${mid}"]')?.textContent.includes('(edited)')`, "the edited post", 7000);
  const untouched = await ev(`[...document.querySelectorAll('#thread [data-message]')].filter(el => el.dataset.message !== ${JSON.stringify(mid)} && !el.__tag).map(el => el.dataset.message)`);
  assert.deepEqual(untouched, [], "an edit rebuilds only its own post");
  assert.equal(await ev(sameMarkup), true, "after an edit the DOM equals a full innerHTML write");

  // A delete: the article leaves, the rest stay.
  await ev(tag);
  await ev(`(() => { const t = window.__thread('${taskId}'); t.splice(t.findIndex(m => m.id === ${JSON.stringify(mid)}), 1); window.__bump(); return true; })()`);
  await until(`!document.querySelector('#thread [data-message="${mid}"]')`, "the deleted post", 7000);
  const fresh = await ev("[...document.querySelectorAll('#thread [data-message]')].filter(el => !el.__tag).length");
  assert.ok(fresh <= 1, "a delete rebuilds at most the post after it (its grouping can change)");
  assert.equal(await ev(sameMarkup), true, "after a delete the DOM equals a full innerHTML write");

  // One new post on a 200-post thread, timed: event to painted.
  const ms = await ev(`(async () => { const t = window.__thread('${taskId}'); const last = t.at(-1);
    t.push({ ...last, id: 'perf-timed', seq: last.seq + 1, body: 'Timed post', createdAt: last.createdAt + 2000 }); window.__bump();
    const t0 = performance.now(); window.__listeners['century-changed']?.({ payload: null });
    while (!document.querySelector('#thread [data-message="perf-timed"]')) await new Promise(r => setTimeout(r, 0));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); return performance.now() - t0; })()`);
  console.log(`new post painted ${ms.toFixed(1)} ms after century-changed (includes the 60 ms debounce)`);
  assert.deepEqual(errors, [], "no page errors");
  console.log("PASS thread refresh in Chrome: idle ticks skip the snapshot and thread, new / edited / deleted posts repaint only their own article, focus kept, DOM equals a full write.");
} finally {
  await page.close().catch(() => {});
  await browser.close();
  server.close();
}
