// ⌘K search and command palette (ui/search-palette.js): safe highlight, fuzzy names, commands,
// scopes, grouping of `search.query` rows, recent searches, Thai strings, and the app wiring.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SCOPES, backendRow, commandList, fuzzy, highlight, loadRecent, nextScope, paletteDialog,
  paletteItems, paletteShell, resultsHtml, saveRecent, clearRecent, scopesHtml,
} from "../ui/search-palette.js";
import { shortcutKey } from "../ui/visuals.js";

// ---- highlight never injects HTML from data ----
assert.equal(highlight("Fix caption overlap", "caption"), "Fix <mark>caption</mark> overlap");
assert.equal(highlight("CAPTION and caption", "caption"), "<mark>CAPTION</mark> and <mark>caption</mark>");
const hostile = highlight('<img src=x onerror="alert(1)"> caption <mark>x</mark>', "caption");
assert.doesNotMatch(hostile, /<img|<mark>x<\/mark>/);
assert.match(hostile, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt; <mark>caption<\/mark> &lt;mark&gt;x&lt;\/mark&gt;/);
// A query that looks like markup is matched as text and escaped too.
assert.equal(highlight("a <b> c", "<b>"), "a <mark>&lt;b&gt;</mark> c");
// Overlapping terms merge into one mark; Thai substrings highlight inside a run without spaces.
assert.equal(highlight("relay reconnect", "rel relay"), "<mark>relay</mark> reconnect");
assert.equal(highlight("ประชุมทีมพรุ่งนี้เวลาสิบโมง", "พรุ่งนี้"), "ประชุมทีม<mark>พรุ่งนี้</mark>เวลาสิบโมง");
assert.equal(highlight("no match", ""), "no match");

// ---- fuzzy names ----
assert.ok(fuzzy("cntry", "Century") > 0);
assert.ok(fuzzy("nt", "New task") !== null);
assert.equal(fuzzy("zz", "Century"), null);
assert.ok(fuzzy("century", "Century") > fuzzy("cent", "Century"), "exact beats prefix");
assert.ok(fuzzy("cent", "Century") > fuzzy("tury", "Century"), "prefix beats a later substring");
assert.ok(fuzzy("theme", "Switch to light theme") > fuzzy("thm", "Switch to light theme"), "substring beats scattered");
assert.ok(fuzzy("ธีม", "เปลี่ยนเป็นธีมสว่าง") > 0, "Thai command names match");

// ---- state fixtures ----
const ws = { id: "w", name: "Northwind <Launch>", path: "/tmp/nw", sample: false };
const data = { workspaces: [ws], tasks: [{ id: "t", workspaceId: "w", title: "Fix caption", stage: "open" }],
  sessions: [{ id: "s", workspaceId: "w", name: "Jackal", provider: "Codex", runId: "r" }],
  requests: [{ id: "req", workspaceId: "w", sessionId: "s", runId: "r", taskId: "t", label: "Run the caption test", status: "pending", createdAt: 1 }], inputs: [] };
const base = { data, view: "desk", workspaceId: "w", settings: {}, spacesList: [{ id: "sp1", name: "Launch Crew" }] };
const none = () => false;

// ---- commands ----
let cmds = commandList(base, none).map((c) => c.id);
for (const id of ["new-task", "new-session", "switch-theme", "open-terminal", "needs-you", "settings"]) assert.ok(cmds.includes(id), id);
assert.ok(!cmds.includes("sync-resources") && !cmds.includes("toggle-members"), "Space-only commands hide outside a Space");
const inSpace = { ...base, view: "space", activeSpaceId: "sp1", spaceDetail: { local: { spaceId: "sp1" }, channels: [] } };
cmds = commandList(inSpace, (sel) => sel.includes("members-toggle"));
assert.deepEqual(cmds.find((c) => c.id === "sync-resources").data, { act: "space-sync-resources", id: "sp1" });
assert.equal(cmds.find((c) => c.id === "toggle-members").click, '#sheet [data-act="members-toggle"]');
assert.ok(!commandList({ ...inSpace, spaceDetail: { channels: [] } }, none).some((c) => c.id === "sync-resources"), "sync needs an onboarded Space");

// ---- scopes and items ----
assert.deepEqual(SCOPES.map(([id]) => id), ["all", "messages", "tasks", "files", "commands"]);
assert.equal(nextScope("all"), "messages");
assert.equal(nextScope("commands"), "all");
assert.equal(nextScope("all", true), "commands");
const d = paletteDialog();
assert.deepEqual([d.type, d.scope, d.q, d.sel], ["search", "all", "", 0]);
assert.equal(paletteDialog("nope").scope, "all");

// Empty query: commands to start from; other scopes wait for typing.
let items = paletteItems(base, d, none);
assert.ok(items.length > 0 && items.every((r) => r.group === "commands"));
assert.deepEqual(paletteItems(base, { ...d, scope: "messages" }, none), []);
// Commands scope: settings pages too, ranked by the query, in Thai when the UI is Thai.
items = paletteItems(base, { ...d, scope: "commands", q: "theme" }, none);
assert.equal(items[0].id, "switch-theme");
const thai = { ...base, settings: { language: "th" } };
items = paletteItems(thai, { ...d, scope: "commands", q: "ตั้งค่า" }, none);
assert.ok(items.some((r) => r.key === "cmd:settings-appearance" && r.title === "ตั้งค่า: รูปลักษณ์"), JSON.stringify(items.map((r) => r.title)));

// Backend rows map to existing app actions; groups follow a fixed order with commands first
// only when one matches strongly.
const rows = [
  { kind: "message", id: "m1", taskId: "t", title: "Fix caption", author: "Molt", projectName: "Northwind", snippet: "…caption buttons sit 4px lower…", createdAt: 0 },
  { kind: "task", id: "t", title: "Fix caption", projectName: "Northwind", snippet: "" },
  { kind: "issue", id: "i1", title: "Caption overlaps search", spaceId: "sp1", spaceName: "Launch Crew", channelId: "c-iss", channelName: "issues", meta: { number: 12, status: "open" } },
  { kind: "file", id: "share-resources/qa/win11.md", title: "share-resources/qa/win11.md", spaceId: "sp1", spaceName: "Launch Crew", channelId: "", snippet: "caption" },
  { kind: "message", id: "m2", taskId: "g", title: "#general · Launch Crew", channelName: "general", spaceName: "Launch Crew", author: "You · B", snippet: "caption from B" },
];
const withResults = { ...d, q: "caption", resultsFor: "caption\u0000all", results: rows };
items = paletteItems(base, withResults, none);
assert.deepEqual([...new Set(items.map((r) => r.group))], ["task", "issue", "file", "message", "request"]);
assert.deepEqual(items.find((r) => r.key === "message:m1").data, { act: "search-task", id: "t", at: "m1" });
assert.deepEqual(items.find((r) => r.group === "issue").space, { spaceId: "sp1", channelId: "c-iss", kind: "issue", issueId: "i1" });
assert.deepEqual(items.find((r) => r.group === "file").space, { spaceId: "sp1", channelId: "", kind: "file", file: "share-resources/qa/win11.md" });
assert.equal(items.find((r) => r.key === "message:m2").title, "#general");
assert.deepEqual(items.find((r) => r.group === "request").data, { act: "request", id: "req" });
// Stale results for another query are not shown once loading finishes.
assert.ok(!paletteItems(base, { ...withResults, q: "other" }, none).some((r) => r.group === "task"));
// ...but they stay on screen while the new query is loading.
assert.ok(paletteItems(base, { ...withResults, q: "capt", loading: true }, none).some((r) => r.group === "task"));
items = paletteItems(base, { ...d, q: "new task", resultsFor: "new task\u0000all", results: [] }, none);
assert.equal(items[0].id, "new-task", "a strong command match leads");
items = paletteItems(base, { ...d, q: "launch", resultsFor: "launch\u0000all", results: [] }, none);
assert.deepEqual(items.find((r) => r.group === "space").data, { act: "select-space", id: "sp1" });
assert.equal(backendRow(base, { kind: "nope" }), null);
assert.deepEqual(backendRow(base, { kind: "project", id: "w", title: "N" }).data, { act: "switch-workspace", id: "w" });
assert.deepEqual(backendRow(base, { kind: "session", id: "s", title: "Jackal", provider: "Codex" }).data, { act: "search-session", id: "s" });

// ---- HTML ----
const html = resultsHtml(base, { ...withResults, sel: 1 }, paletteItems(base, withResults, none));
assert.match(html, /role="option" id="pal-opt-0" class="pal-row" aria-selected="false" data-act="palette-go" data-idx="0"/);
assert.match(html, /id="pal-opt-1" class="pal-row is-sel" aria-selected="true"/);
assert.match(html, /<span class="pal-snippet">…<mark>caption<\/mark> buttons sit 4px lower…<\/span>/);
assert.match(html, /<h3>Issues<\/h3>/);
const evil = resultsHtml(base, { ...d, q: '<script>alert(1)</script>' }, []);
assert.doesNotMatch(evil, /<script>/);
assert.match(evil, /No matches for “&lt;script&gt;alert\(1\)&lt;\/script&gt;”/);
assert.match(resultsHtml(thai, { ...d, q: "ไม่มี" }, []), /ไม่พบผลลัพธ์สำหรับ “ไม่มี”/);
assert.match(resultsHtml(base, { ...d, q: "x", error: "<b>boom</b>" }, []), /role="alert".*&lt;b&gt;boom/);
assert.match(resultsHtml(base, { ...d, q: "slow", loading: true }, []), /Searching…/);
assert.match(scopesHtml(thai, d), /data-act="palette-scope" data-id="messages" tabindex="-1">ข้อความ</);
const recentHtml = resultsHtml(base, d, [], ['caption <x>']);
assert.match(recentHtml, /Recent searches/);
assert.match(recentHtml, /data-act="palette-recent" data-q="caption &lt;x&gt;"/);
const shell = paletteShell(base);
for (const part of ['id="search-box"', 'role="combobox"', 'aria-controls="results"', 'id="results"', 'id="palette-scopes"', 'id="modal-title"', 'id="modal-error"', 'data-dialog="search"'])
  assert.ok(shell.includes(part), part);
assert.match(paletteShell(thai), /placeholder="ค้นหาหรือพิมพ์คำสั่ง…"/);

// ---- recent searches ----
const mem = new Map();
const store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
for (const q of ["one", "two", "One", "three", "four", "five", "six", "seven"]) saveRecent(q, store);
assert.deepEqual(loadRecent(store), ["seven", "six", "five", "four", "three", "One"]);
saveRecent("   ", store);
assert.equal(loadRecent(store).length, 6);
mem.set("century-search-recent-v1", "{not json");
assert.deepEqual(loadRecent(store), []);
clearRecent(store);
assert.deepEqual(loadRecent(store), []);

// ---- app wiring (source checks; the real flow runs in tests/e2e-real and tests/visual) ----
const app = readFileSync(new URL("../ui/app.js", import.meta.url), "utf8");
assert.match(app, /invoke\("search\.query", \{ q, scope, limit/);
assert.match(app, /shortcutKey\(e, "k"\)/);
// W3 Windows: Ctrl K / Ctrl N / Ctrl , and the other Ctrl or ⌘ letters work on a Thai (or any
// non-Latin) keyboard layout, where e.key is the layout's character; Latin layouts keep e.key.
const key = (k, code) => ({ key: k, code });
assert.ok(shortcutKey(key("k", "KeyK"), "k"));
assert.ok(shortcutKey(key("K", "KeyK"), "k"), "Shift or Caps Lock");
assert.ok(shortcutKey(key("า", "KeyK"), "k"), "Thai Kedmanee K key");
assert.ok(shortcutKey(key("л", "KeyK"), "k"), "Russian layout");
assert.ok(shortcutKey(key("ม", "Comma"), ","), "Thai comma key");
assert.ok(shortcutKey(key("Process", "KeyK"), "k"), "IME on");
assert.ok(!shortcutKey(key("t", "KeyK"), "k"), "Dvorak: the printed letter wins");
assert.ok(shortcutKey(key("k", "KeyV"), "k"), "Dvorak K");
assert.ok(!shortcutKey(key("า", "KeyL"), "k"));
assert.ok(!shortcutKey({}, "k"));
for (const [file, letter] of [["app.js", "n"], ["app.js", ","], ["members.js", "m"], ["needs.js", "a"], ["board.js", "z"], ["space-work.js", "s"]])
  assert.match(readFileSync(new URL("../ui/" + file, import.meta.url), "utf8"), new RegExp('shortcutKey\\(e, "' + letter + '"\\)'), file + " " + letter);
assert.match(app, /e\.key === "Tab"[\s\S]*setPaletteScope\(nextScope\(d\.scope, e\.shiftKey\)\)/);
assert.match(app, /e\.key === "Enter" && !e\.isComposing/);
const index = readFileSync(new URL("../ui/index.html", import.meta.url), "utf8");
assert.match(index, /class="search-trigger" data-act="search"/);
assert.match(index, /href="search-palette.css"/);
const css = readFileSync(new URL("../ui/search-palette.css", import.meta.url), "utf8");
assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, "tokens only, no hex colours");

console.log("PASS search palette: safe highlight, fuzzy names, commands, scopes, grouping, recent searches, Thai, wiring.");
