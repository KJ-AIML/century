#!/usr/bin/env node
// Batch 2 · P4 Review tab (ui/review-diff.js, ui/review-diff.css; backend review.summary /
// review.file in src-tauri/src/controller/review.rs, tested with temp repos by `cargo test --lib review`).
// Logic: rows validated per section, Split pairing, Unified/Split markup with old/new line numbers,
// binary / deleted / truncated marks, problems (frame 08c) with a reason and Retry, the base
// selector when local main is absent, hostile names and content escaped, the line-comment
// affordance disabled (P5), and the launcher's Review changes live while the other tools wait.
// Chrome (CHROME_PATH): the real app with the visual fixtures and a stubbed backend: Review
// changes opens the tab, the first file's patch loads, rows switch files, Unified/Split, the base
// selector re-asks with the chosen local branch, Pick a session → 08c → Review uncommitted
// changes, Retry, a "N files changed · Review" chip opens the tab, and nothing is ever posted,
// fetched, merged or switched. Screenshots: tests/visual/out/review-diff/ (compare with frames 04, 08c).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const memory = new Map();
globalThis.localStorage = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };

const RV = await import("../ui/review-diff.js");
const RP = await import("../ui/right-panel.js");
const { drawer } = await import("../ui/views.js");

const HEAD = "f00ba12" + "0".repeat(33), MAIN = "a1b2c3d" + "1".repeat(33), MB = "9e8d7c6" + "2".repeat(33);
const evil = '<img src=x onerror="alert(1)">';
function summary(extra = {}) {
  return {
    ok: true, scope: "branch", session: { id: "s1", name: "Claude-EH" }, branch: "claude-eh-worker/right-panel",
    head: { name: "claude-eh-worker/right-panel", ref: "refs/heads/claude-eh-worker/right-panel", oid: HEAD, short: "f00ba12" },
    base: { name: "main", ref: "refs/heads/main", oid: MAIN, short: "a1b2c3d", local: true },
    mergeBase: { oid: MB, short: "9e8d7c6" }, ambiguousBases: [], ahead: 3, behind: 2, bases: ["main", "release"],
    committed: { files: [
      { path: "ui/views.js", status: "M", added: 64, deleted: 12, binary: false },
      { path: "ui/work-panel.js", status: "A", added: 31, deleted: 0 },
      { path: "ui/old-inspector.css", status: "D", added: 0, deleted: 2, deletedFile: true },
    ], truncated: false },
    staged: { files: [{ path: "src-tauri/src/controller/preview.rs", status: "M", added: 2, deleted: 0 }], truncated: false },
    unstaged: { files: [{ path: "ui/conversation.css", status: "M", added: 41, deleted: 9 }, { path: "ui/task-terminal.js", status: "M", added: 4, deleted: 15 }], truncated: false },
    untracked: { files: [{ path: "notes/new file.md", status: "?" }], truncated: false },
    totals: { files: 7, committed: 3, uncommitted: 4, added: 142, deleted: 38 },
    ...extra,
  };
}
const PATCH = {
  ok: true, path: "ui/views.js", status: "M", section: "committed", binary: false, truncated: false,
  hunks: [{ header: "@@ -735,6 +735,11 @@ export function drawer(s, t) {", lines: [
    { t: " ", o: 735, n: 735, s: "  const channel = spaceChannelOf(s, t);" },
    { t: "-", o: 736, n: null, s: '  const tab=s.inspectorTab||"evidence", open=s.inspectorOpen!==false;' },
    { t: "-", o: 737, n: null, s: '  const tabs=[["evidence","Files"],["steps","Steps"],["people","People"]];' },
    { t: "+", o: null, n: 736, s: "  // Item 2.1: the inspector grows into the work panel." },
    { t: "+", o: null, n: 737, s: '  const tab=s.inspectorTab||"evidence", open=s.inspectorOpen!==false;' },
    { t: "+", o: null, n: 738, s: "  const tools = s.panelTabs?.[t.id] || [];" },
    { t: "+", o: null, n: 739, s: '  const tabs=[["details","Details"], ...tools.map(toolTab)];' },
    { t: " ", o: 738, n: 740, s: '  return tabs.map(([id,label]) => btn(L(label),"desk-tab",{id}));' },
    { t: " ", o: 739, n: 741, s: "}" },
  ] }],
};

// ---------- pure helpers ----------
{
  const rows = RV.sectionRows({ committed: { files: [{ path: "a", status: "M", added: "3", deleted: -1 }, { path: "", status: "M" }, null, { path: "b", status: "<x>", added: null, deleted: null, binary: true }] } }, "committed");
  assert.deepEqual(rows.map((r) => [r.path, r.status, r.added, r.deleted, r.binary]), [["a", "M", 3, 0, false], ["b", "?", null, null, true]], "rows are validated");
  assert.deepEqual(RV.sectionRows({ untracked: { files: [{ path: "x", status: "M" }] } }, "untracked")[0].status, "?");
  assert.deepEqual(RV.sectionRows({}, "staged"), []);
  const pairs = RV.splitPairs(PATCH.hunks[0].lines);
  assert.equal(pairs.length, 7, "context, 4 change pairs (2 deletions beside 4 additions), context");
  assert.deepEqual(pairs[1].map((x) => x?.t), ["-", "+"]);
  assert.deepEqual(pairs[3].map((x) => x?.t), [undefined, "+"], "extra additions have an empty left side");
  assert.equal(pairs[0][0], pairs[0][1], "context on both sides");
}

// ---------- markup ----------
const members = [{ id: "s1", name: "Claude-EH", worktree: "/x/shop.century-worktrees/a", branch: "claude-eh-worker/right-panel" }, { id: "s2", name: "Codex-EH" }];
function surface(st, extra = {}) {
  const s = { workspaceId: "w", taskId: "t", review: { "w/t": { sessionId: "", base: "", scope: "branch", data: null, loading: false, key: "", sel: null, file: null, fileKey: "", picking: false, mode: "", ...st } }, ...extra };
  return RV.reviewSurface(s, { key: "review:", tool: "review" }, { members });
}
const key = (sid, base = "", scope = "branch") => [sid, base, scope].join("\u0000");
{
  assert.equal(RV.reviewSession({ workspaceId: "w", taskId: "t" }, members), "s1", "default: the first session with a worktree");
  assert.equal(RV.reviewSession({ workspaceId: "w", taskId: "t", review: { "w/t": { sessionId: "s2" } } }, members), "s2");
  assert.equal(RV.reviewSession({ workspaceId: "w", taskId: "t", review: { "w/t": { sessionId: "gone" } } }, members), "s1", "a session that left the card is not reviewed");
  // Loading: no backend here, so rendering has no side effects.
  assert.match(surface({}), /Reading the changes…/);
  // Frame 04.
  let html = surface({ sessionId: "s1", key: key("s1"), data: summary(), sel: { section: "committed", path: "ui/views.js" }, file: PATCH, fileKey: "committed\u0000ui/views.js" });
  assert.match(html, /class="rv-branch">claude-eh-worker\/right-panel<\/strong><span class="rv-vs">vs<\/span><select class="rv-base" data-review-base[^>]*><option value="main" selected>main<\/option><option value="release">release<\/option><\/select>/, "branch vs a local-branch selector");
  assert.match(html, /<span class="rv-add">\+142<\/span> <span class="rv-del">−38<\/span>/);
  assert.match(html, /claude-eh-worker\/right-panel <code>f00ba12<\/code><\/span> · <span>local main <code>a1b2c3d<\/code><\/span> · <span>merge base <code>9e8d7c6<\/code><\/span> · <span>main is 2 commits ahead/, "both names, short IDs, main is local");
  assert.match(html, /7 files changed<small class="rv-muted">Committed 3 · Uncommitted 4<\/small>/);
  const order = ["committed", "staged", "unstaged", "untracked"].map((x) => html.indexOf('class="rv-group" data-section="' + x + '"'));
  assert.ok(order.every((i, n) => i > 0 && (n === 0 || i > order[n - 1])), "Committed, Staged, Unstaged and Untracked listed separately in that order");
  assert.match(html, /data-section="committed" data-path="ui\/views.js" aria-pressed="true"/);
  assert.match(html, /data-st="D"[^>]*>D<\/span><span class="rv-path">ui\/old-inspector.css<\/span><small class="rv-tag">deleted<\/small>/);
  assert.match(html, /data-section="untracked" data-path="notes\/new file.md"[\s\S]*?>new</);
  assert.match(html, /9e8d7c6\.\.HEAD/);
  assert.match(html, /<strong class="rv-file-name">ui\/views.js<\/strong>/);
  assert.match(html, /data-act="review-mode" data-id="unified" aria-pressed="true">Unified<\/button><button[^>]*data-id="split" aria-pressed="false">Split/);
  assert.match(html, /class="rv-no"/, "diff exposes line selectors");
  assert.doesNotMatch(html, /data-act="(message-post|post|send)/, "nothing posts");
  assert.match(html, /<div class="rv-hunk">@@ -735,6 \+735,11 @@ export function drawer\(s, t\) \{<\/div>/);
  assert.match(html, /<div class="rv-line" data-t="-"><span class="rv-no">736<\/span><span class="rv-no"><\/span><span class="rv-mark">−<\/span>/, "deletions keep the old line number");
  assert.match(html, /<div class="rv-line" data-t="\+"><span class="rv-no"><\/span><span class="rv-no">738<\/span><span class="rv-mark">\+<\/span><code class="rv-code">  const tools = s.panelTabs\?.\[t.id\] \|\| \[\];<\/code>/);
  assert.match(html, /tabs=\[\[&quot;details&quot;,&quot;Details&quot;\]/, "content is escaped");
  // Split.
  html = surface({ sessionId: "s1", key: key("s1"), data: summary(), sel: { section: "committed", path: "ui/views.js" }, file: PATCH, fileKey: "committed\u0000ui/views.js", mode: "split" });
  assert.match(html, /class="rv-diff" data-mode="split"/);
  assert.match(html, /<div class="rv-line rv-split"><span class="rv-half" data-t="-"><span class="rv-no">736<\/span>[\s\S]*?<span class="rv-half" data-t="\+"><span class="rv-no">736<\/span>/);
  // Binary, truncated, problems in a file.
  assert.match(RV.diffBody({ binary: true }), /Binary file\. Its contents are not shown\./);
  assert.match(RV.diffBody({ ...PATCH, truncated: true }), /Truncated: this patch is too long/);
  assert.match(RV.diffBody({ problem: "stale", title: "Branch x moved", reason: "Retry." }), /Branch x moved\. Retry\.[\s\S]*data-act="review-file-retry"/);
  // Uncommitted scope (08c → Review uncommitted changes).
  html = surface({ sessionId: "s2", scope: "uncommitted", key: key("s2", "", "uncommitted"), data: summary({ scope: "uncommitted", committed: null, base: undefined, branch: "main", totals: { files: 4, committed: 0, uncommitted: 4, added: 47, deleted: 24 } }) });
  assert.match(html, /<strong class="rv-branch">Uncommitted changes<\/strong><span class="rv-muted">Codex-EH · main<\/span>/);
  assert.doesNotMatch(html, /data-section="committed"/);
  assert.doesNotMatch(html, /Committed 0/);
}

// ---------- problems (frame 08c): a reason and a way forward each ----------
{
  const p = (problem, extra = {}) => surface({ sessionId: "s1", key: key("s1"), data: { ok: false, problem, title: "T-" + problem, reason: "R-" + problem, session: { id: "s1", name: "Claude-EH" }, branch: "century/a", ...extra } });
  let html = p("noWorktree", { branch: "" });
  assert.match(html, /<strong class="rv-branch">Claude-EH<\/strong><span class="rv-muted">no worktree branch<\/span>/);
  assert.match(html, /<h3>T-noWorktree<\/h3><p>R-noWorktree<\/p>[\s\S]*data-act="review-uncommitted"[\s\S]*Review uncommitted changes[\s\S]*data-act="review-pick"[\s\S]*Pick a session/);
  for (const kind of ["missingTree", "notRegistered", "detached", "mismatched", "missingBranch", "unrelated", "failed", "nonsense"]) {
    html = p(kind);
    assert.match(html, /data-act="review-retry"[\s\S]*Retry/, kind + " has Retry");
    assert.match(html, /<h3>T-/, kind + " has a title");
    assert.match(html, /<p>R-/, kind + " has a reason");
  }
  html = p("noBase", { bases: ["trunk", "dev"] });
  assert.match(html, /Compare with <select class="rv-base" data-review-base[^>]*><option value="" selected disabled>Choose a local branch<\/option><option value="trunk">trunk<\/option><option value="dev">dev<\/option>/, "no local main: an explicit local base selector");
  // Picker.
  html = surface({ sessionId: "s1", picking: true });
  assert.match(html, /Pick a session to review[\s\S]*data-act="review-session" data-id="s1" aria-pressed="true"[\s\S]*claude-eh-worker\/right-panel[\s\S]*data-id="s2"[\s\S]*no worktree branch/);
  assert.match(RV.reviewSurface({ workspaceId: "w", taskId: "t" }, { tool: "review" }, { members: [] }), /No agents on this card yet/);
}

// ---------- hostile strings from Git, an agent or a relay are escaped ----------
{
  const bad = (v) => evil + v + '" data-pwn="1';
  const data = summary({
    branch: bad("b"), head: { name: bad("h"), oid: bad("o") }, base: { name: bad("m"), oid: bad("x"), local: true }, mergeBase: { oid: bad("y"), short: bad("z") },
    ambiguousBases: [bad("a")], bases: [bad("c")], behind: bad("n"),
    committed: { files: [{ path: bad("p"), oldPath: bad("q"), status: bad("s"), added: bad("1"), deleted: bad("2") }] },
    untracked: { files: [{ path: bad("u") }] }, totals: { files: bad("t"), added: bad("a"), deleted: bad("d") },
  });
  const file = { ok: true, status: bad("s"), hunks: [{ header: bad("h"), lines: [{ t: bad("t"), o: bad("o"), n: 1, s: bad("s") }, { t: "+", o: null, n: bad("n"), s: "</code><script>alert(1)</script>" }] }] };
  const pages = [
    surface({ sessionId: "s1", key: key("s1"), data, sel: { section: "committed", path: bad("p") }, file, fileKey: "committed\u0000" + bad("p") }),
    surface({ sessionId: "s1", key: key("s1"), data, sel: { section: "committed", path: bad("p") }, file, fileKey: "committed\u0000" + bad("p"), mode: "split" }),
    surface({ sessionId: "s1", key: key("s1"), data: { ok: false, problem: bad("k"), title: bad("t"), reason: bad("r"), branch: bad("b"), bases: [bad("c")], session: { name: bad("n") } } }),
    RV.reviewSurface({ workspaceId: "w", taskId: "t", review: { "w/t": { picking: true } } }, { tool: "review" }, { members: [{ id: bad("i"), name: bad("n"), branch: bad("b") }] }),
  ];
  for (const html of pages) {
    assert.ok(!/<img|<script|<svg[^>]*onload/i.test(html.replace(/<svg class="glyph"[^>]*>/g, "")), "no injected elements");
    assert.ok(!/\sdata-pwn="/.test(html), "no attribute breakout");
    assert.ok(!/\son\w+="/.test(html), "no event handlers");
    assert.ok(!html.includes("${"), "no template leftovers");
  }
}

// ---------- launcher: Review changes is live, the other tools still wait ----------
{
  const s = { workspaceId: "w", taskId: "t", threadFor: "t", thread: [], settings: {}, inspectorOpen: true,
    data: { workspaces: [{ id: "w", name: "ws", path: "/tmp/ws" }], sessions: members.map((m) => ({ ...m, workspaceId: "w", provider: "Claude", status: "idle", mode: "managed" })),
      tasks: [{ id: "t", workspaceId: "w", title: "Card", goal: "", stage: "open" }], inputs: [], messages: [], requests: [],
      projectStages: [{ workspaceId: "w", stage: "open", label: "open", position: 0 }], participants: [{ taskId: "t", sessionId: "s1" }, { taskId: "t", sessionId: "s2" }] } };
  RP.selectSurface(s, "launcher");
  let html = drawer(s, s.data.tasks[0]);
  assert.match(html, /data-act="panel-open" data-id="review"><svg/, "Review changes is enabled without the dev flag");
  assert.match(html, /data-act="panel-open" data-id="browser" disabled/, "Browser still waits for P6");
  RV.openReview(s, "s2");
  assert.equal(RP.activeSurface(s), "review:");
  assert.equal(RV.reviewOf(s).sessionId, "s2");
  html = drawer(s, s.data.tasks[0]);
  assert.match(html, /class="panel-tool review-tool" data-tool="review"[\s\S]*Codex-EH/, "the Review tab renders in the panel");
}
console.log("PASS review diff model: validated rows, sections in order, Unified/Split with old/new numbers, binary/deleted/truncated, 08c problems with reason + Retry, local base selector, escaping, line selectors, launcher entry.");

// ---------------------------------------------------------------- Chrome
if (!process.env.CHROME_PATH) {
  console.log("SKIP review diff in Chrome (set CHROME_PATH to run it).");
  process.exit(0);
}
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const HERE = dirname(fileURLToPath(import.meta.url));
const UI = resolve(HERE, "../ui");
const OUT = join(HERE, "visual/out/review-diff");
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
// A stub backend for review.* (the real one is covered by cargo test): s1 has a worktree branch,
// s2 works in the project folder (08c) until "Review uncommitted changes" asks for that scope.
const STUB = `(() => {
  const SUMMARY = ${JSON.stringify(summary({ session: { id: "s1", name: "Jackal" } }))};
  const PATCH = ${JSON.stringify(PATCH)};
  window.__reviewCalls = [];
  queueMicrotask(() => {
    const core = window.__TAURI__.core, real = core.invoke;
    window.__ops = [];
    core.invoke = (cmd, args) => {
      const op = String(args?.op || cmd), p = args?.payload || {};
      window.__ops.push(op);
      if (op === "review.summary") {
        window.__reviewCalls.push({ op, ...p });
        if (p.sessionId === "s2" && p.scope !== "uncommitted") return Promise.resolve({ ok: false, problem: "noWorktree", title: "Molt has no worktree branch to review", reason: "Review compares a session's worktree branch with main. Molt works directly in the project folder.", session: { id: "s2", name: "Molt" }, branch: "" });
        if (p.sessionId === "s2") return Promise.resolve({ ...SUMMARY, scope: "uncommitted", committed: null, base: null, branch: "main", session: { id: "s2", name: "Molt" }, totals: { files: 4, committed: 0, uncommitted: 4, added: 47, deleted: 24 } });
        if (p.base === "release") return Promise.resolve({ ...SUMMARY, base: { ...SUMMARY.base, name: "release", ref: "refs/heads/release" } });
        return Promise.resolve(SUMMARY);
      }
      if (op === "review.file") {
        window.__reviewCalls.push({ op, ...p });
        if (p.path === "ui/views.js") return Promise.resolve(PATCH);
        return Promise.resolve({ ok: true, path: p.path, status: "M", section: p.section, binary: false, truncated: false, hunks: [{ header: "@@ -1,2 +1,2 @@", lines: [{ t: "-", o: 1, n: null, s: "old " + p.path }, { t: "+", o: null, n: 1, s: "new " + p.path }, { t: " ", o: 2, n: 2, s: "same" }] }] });
      }
      return real(cmd, args);
    };
  });
})();`;

async function app({ size = { width: 1440, height: 900 } } = {}) {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "space", rich: true, chanMode: "on", theme: "dark", platform: "windows", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" } }) });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: STUB });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  await sleep(900);
  const ev = (fn) => page.evaluate(`(${fn})()`);
  const until = async (fn, what, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (await ev(fn)) return; await sleep(50); } throw Error("Timed out: " + what); };
  const click = async (sel) => { await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw Error("no " + ${JSON.stringify(sel)}); el.click(); return true; })()`); await sleep(150); };
  const shot = async (name) => {
    await page.evaluate(`document.documentElement.style.caretColor = "transparent"`);
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(OUT, name), Buffer.from(data, "base64"));
  };
  return { page, ev, until, click, shot, errors };
}

try {
  const a = await app();
  await a.until(() => document.querySelector("#sheet[open] .work-panel"), "work panel in #general");
  await a.click("#sheet .panel-add");
  const row = await a.ev(() => { const b = document.querySelector('#sheet .launch-row[data-id="review"]'); return [b.disabled, b.querySelector(".launch-hint").textContent]; });
  assert.deepEqual(row, [false, "This channel's branch vs main"], "Review changes is live in the launcher");
  await a.click('#sheet .launch-row[data-id="review"]');
  await a.until(() => document.querySelector("#sheet .review-tool .rv-diff"), "summary and first patch load");
  assert.equal(await a.ev(() => document.querySelector('#sheet .panel-bar [aria-pressed="true"][data-act="panel-tab"]').dataset.id), "review:");
  const first = await a.ev(() => window.__reviewCalls.slice(0, 2));
  assert.deepEqual([first[0].op, first[0].taskId, first[0].sessionId, first[0].base], ["review.summary", "t1", "s1", undefined], "asks for the card's worktree session vs default main");
  assert.deepEqual([first[1].op, first[1].section, first[1].path, first[1].head], ["review.file", "committed", "ui/views.js", HEAD], "the first file's bounded patch, pinned to the tip");
  const groups = await a.ev(() => [...document.querySelectorAll("#sheet .rv-group h4")].map((h) => h.firstChild.textContent.trim()));
  assert.deepEqual(groups, ["Committed", "Staged", "Unstaged", "Untracked"]);
  assert.equal(await a.ev(() => document.querySelector("#sheet .rv-refs").textContent.replace(/\s+/g, " ").trim()), "claude-eh-worker/right-panel f00ba12 · local main a1b2c3d · merge base 9e8d7c6 · main is 2 commits aheadOther session");
  assert.equal(await a.ev(() => [...document.querySelectorAll("#sheet .rv-no")].some(el => el.tabIndex === 0)), true);
  // Frame 04 at 680 px.
  await a.page.evaluate(`(() => { const d = document.querySelector('#sheet .divider-context'); d.focus(); return true; })()`);
  for (let i = 0; i < 10; i++) { for (const type of ["rawKeyDown", "keyUp"]) await a.page.send("Input.dispatchKeyEvent", { type, key: "ArrowLeft", code: "ArrowLeft", windowsVirtualKeyCode: 37 }); await sleep(40); }
  const w = await a.ev(() => Math.round(document.querySelector("#sheet .work-panel").getBoundingClientRect().width));
  assert.ok(w >= 660 && w <= 700, "panel widened to about 680 px: " + w);
  await a.until(() => document.querySelector("#sheet .review-tool .rv-diff"), "diff after resize");
  const overflow = await a.ev(() => { const t = document.querySelector("#sheet .review-tool"); return t.scrollWidth - t.clientWidth; });
  assert.ok(overflow <= 1, "the review fits the panel width");
  assert.equal(await a.ev(() => getComputedStyle(document.querySelector("#sheet .rv-diff .rv-code")).borderTopWidth), "0px", "diff lines are plain text, not code chips");
  await a.ev(() => [...document.querySelectorAll(".rv-no")].find(el => el.textContent === "738" && el.previousElementSibling)?.click());
  await a.until(() => document.querySelector(".pc-diff textarea"),"line comment");
  await a.page.send("Input.insertText",{text:"Keep Details pinned first, even when 6 tools are open."});
  await a.shot("04-comment.png");
  await a.click(".pc-send");
  await a.until(() => document.querySelector(".pc-preview pre"),"diff consent");
  assert.match(await a.ev(() => document.querySelector(".pc-preview pre").textContent),/738 .*const tools/);
  await a.click(".pc-cancel");
  await a.click(".pc-cancel");
  await a.ev(() => { document.activeElement?.blur(); return true; });
  await a.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  await a.shot("04-review-diff.png");
  // Rows switch files; Split pairs lines.
  await a.click('#sheet .rv-row[data-path="ui/conversation.css"]');
  await a.until(() => document.querySelector("#sheet .rv-file-name")?.textContent === "ui/conversation.css" && document.querySelector("#sheet .rv-diff"), "unstaged file patch");
  assert.equal(await a.ev(() => window.__reviewCalls.at(-1).section), "unstaged");
  await a.click('#sheet .rv-seg[data-id="split"]');
  assert.equal(await a.ev(() => document.querySelector("#sheet .rv-diff").dataset.mode), "split");
  assert.equal(await a.ev(() => document.querySelectorAll("#sheet .rv-split").length), 2, "one deletion beside one addition, then context");
  assert.equal(await a.ev(() => localStorage.getItem("century-review-mode")), "split", "the layout choice is remembered");
  await a.shot("04b-review-split.png");
  await a.click('#sheet .rv-seg[data-id="unified"]');
  // The base selector asks again with an explicit local branch.
  await a.ev(() => { const s = document.querySelector("#sheet .rv-base"); s.value = "release"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; });
  await a.until(() => window.__reviewCalls.some((c) => c.op === "review.summary" && c.base === "release"), "summary with base=release");
  await a.until(() => document.querySelector("#sheet .rv-base")?.value === "release", "release selected");
  // Retry re-reads.
  const before = await a.ev(() => window.__reviewCalls.filter((c) => c.op === "review.summary").length);
  await a.click("#sheet .rv-refresh");
  await a.until(() => document.querySelector("#sheet .rv-diff"), "reloaded");
  assert.equal(await a.ev(() => window.__reviewCalls.filter((c) => c.op === "review.summary").length), before + 1);
  // Pick a session without a worktree: frame 08c, then Review uncommitted changes.
  await a.click('#sheet .rv-refs [data-act="review-pick"]');
  await a.until(() => document.querySelector("#sheet .rv-picker"), "session picker");
  await a.click('#sheet .rv-pick[data-id="s2"]');
  await a.until(() => document.querySelector("#sheet .rv-problem"), "08c problem");
  const problem = await a.ev(() => ({ title: document.querySelector("#sheet .rv-problem h3").textContent, acts: [...document.querySelectorAll("#sheet .rv-problem .rv-actions [data-act]")].map((b) => b.textContent.trim()) }));
  assert.deepEqual(problem, { title: "Molt has no worktree branch to review", acts: ["Review uncommitted changes", "Pick a session"] });
  await a.shot("08c-no-worktree.png");
  await a.click('#sheet [data-act="review-uncommitted"]');
  await a.until(() => document.querySelector("#sheet .rv-branch")?.textContent === "Uncommitted changes", "uncommitted scope");
  assert.equal(await a.ev(() => window.__reviewCalls.filter((c) => c.op === "review.summary").at(-1).scope), "uncommitted");
  assert.equal(await a.ev(() => document.querySelectorAll('#sheet .rv-group[data-section="committed"]').length), 0);
  // A "N files changed · Review" chip in a post opens the Review tab for its session.
  await a.click('#sheet .panel-bar [data-act="panel-tab"][data-id="details"]');
  await a.ev(() => { const b = document.createElement("button"); b.type = "button"; b.dataset.act = "review-open"; b.dataset.id = "s1"; b.textContent = "6 files changed · Review"; document.querySelector("#sheet #thread").append(b); return true; });
  await a.click('#sheet #thread [data-act="review-open"]');
  await a.until(() => document.querySelector("#sheet .work-panel")?.dataset.surface === "tool" && document.querySelector("#sheet .review-tool .rv-diff"), "chip opens the Review tab");
  assert.equal(await a.ev(() => window.__reviewCalls.filter((c) => c.op === "review.summary").at(-1).sessionId), "s1");
  // Read-only: nothing posted, fetched, committed, merged or removed while reviewing.
  const ops = await a.ev(() => window.__ops);
  assert.deepEqual(ops.filter((op) => /message\.post|worktree\.(commit|merge|remove|checkpoint)|fetch|checkout|desktop\.checkpoint/.test(op)), [], "review never writes");
  assert.deepEqual(a.errors, []);
  await a.page.close();
  console.log("PASS review diff in Chrome: launcher entry, summary + first patch pinned to the tip, sections, refs line, 680 px fit, row switch, Unified/Split remembered, base selector, Retry, Pick a session → 08c → Review uncommitted changes, chip opens the tab, read-only. Screenshots: tests/visual/out/review-diff/");
} finally {
  await browser.close();
  server.close();
}
