// R6: issues grouping, resources tree, the sync conflict flow (line diff, split rows, list,
// diff view, confirm dialog) and escaping of relay values. Pure rendering, no backend.
import assert from "node:assert/strict";
import {
  lineDiff, splitRows, diffCounts, groupIssues, fileTree, syncState, isRulesFile,
  spaceIssues, spaceResources, resolveDialog, issueDialog, SYNC_FOLDERS,
} from "../ui/space-work.js";
import { syncSummary } from "../ui/spaces.js";

// ---- line diff ----
let d = lineDiff("a\nb\nc", "a\nb\nc");
assert.ok(d.every((l) => l.op === " "));
assert.deepEqual(diffCounts(d), { mine: 0, theirs: 0 });

d = lineDiff("a\nb\nc\nd", "a\nB\nc\nd\ne");
assert.deepEqual(d.map((l) => l.op + l.text), [" a", "-b", "+B", " c", " d", "+e"]);
assert.deepEqual(diffCounts(d), { mine: 1, theirs: 2 });
// Line numbers per side.
assert.deepEqual(d.find((l) => l.text === "B"), { op: "+", a: null, b: 2, text: "B" });
assert.deepEqual(d.find((l) => l.text === "b"), { op: "-", a: 2, b: null, text: "b" });
assert.deepEqual(d.at(-1), { op: "+", a: null, b: 5, text: "e" });

// One side empty, both empty.
assert.deepEqual(diffCounts(lineDiff("", "x\ny")), { mine: 1, theirs: 2 });
assert.deepEqual(lineDiff("", ""), [{ op: " ", a: 1, b: 1, text: "" }]);

// W3 Windows: a copy saved with CRLF line endings differs only where the text differs.
d = lineDiff("a\r\nb\r\nc\r\n", "a\nB\nc\n");
assert.deepEqual(d.map((l) => l.op + l.text), [" a", "-b", "+B", " c", " "]);
assert.deepEqual(diffCounts(lineDiff("x\r\ny", "x\ny")), { mine: 0, theirs: 0 });

// Huge middles fall back to remove-all / add-all instead of building a giant table.
const big = lineDiff("x\n" + "a\n".repeat(50), "x\n" + "b\n".repeat(50), 100);
assert.equal(big[0].op, " ");
assert.ok(big.filter((l) => l.op === "-").length >= 50 && big.filter((l) => l.op === "+").length >= 50);

// ---- split rows: hunks with 3 lines of context, deletes paired with adds ----
const A = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
const B = [...A];
B[9] = "changed 10";
B.splice(15, 0, "new after 15");
const rows = splitRows(lineDiff(A.join("\n"), B.join("\n")));
const hunks = rows.filter((r) => r.hunk);
assert.equal(hunks.length, 1, "changes 6 lines apart share one hunk");
assert.match(hunks[0].hunk, /^@@ -7,\d+ \+7,\d+ @@$/);
const pair = rows.find((r) => r.left?.text === "line 10");
assert.equal(pair.right.text, "changed 10");
const added = rows.find((r) => r.right?.text === "new after 15");
assert.equal(added.left, null);
assert.ok(!rows.some((r) => r.left?.text === "line 1"), "far context is folded");

// ---- issues ----
const issues = [
  { id: "a", number: 1, title: "low open", status: "open", priority: "low" },
  { id: "b", number: 2, title: "urgent open", status: "open", priority: "urgent" },
  { id: "c", number: 3, title: "investigating", status: "investigating", priority: "medium" },
  { id: "d", number: 4, title: "fixed", status: "fixed", priority: "high" },
  { id: "e", number: 5, title: "closed", status: "closed", priority: "high" },
];
// An empty filter takes the whole page: no detail of an issue chosen under another filter, and on a
// narrow window the list stays (data-open hides it).
{
  const detail = { space: { id: "sp" }, issues: [issues[3]], devices: [] }, ch = { id: "c", name: "issues" };
  const fixed = spaceIssues({ data: {}, issueFilter: "fixed", issueSel: "d", issueOpen: true }, detail, ch);
  assert.match(fixed, /data-open="true"[\s\S]*sx-idetail/);
  const active = spaceIssues({ data: {}, issueFilter: "active", issueSel: "d", issueOpen: true }, detail, ch);
  assert.match(active, /data-open="false"/);
  assert.doesNotMatch(active, /sx-idetail/);
}
let g = groupIssues(issues, "active");
assert.deepEqual(g.map((x) => x.status), ["open", "investigating"]);
assert.deepEqual(g[0].rows.map((r) => r.id), ["b", "a"], "priority sort: urgent first");
assert.deepEqual(groupIssues(issues, "active", "newest")[0].rows.map((r) => r.id), ["b", "a"]);
assert.deepEqual(groupIssues(issues, "fixed").map((x) => x.status), ["fixed"]);
assert.deepEqual(groupIssues(issues, "all").map((x) => x.status), ["open", "investigating", "fixed", "closed"]);

const hostile = '<img src=x onerror=alert(1)>';
const detail = {
  space: { id: "sp1", name: "Century Jang" },
  issues: [{ id: "i1", number: 12, title: hostile, body: hostile, status: "open", priority: "high", assignee: hostile, device: hostile, author: hostile, createdAt: 1, updatedAt: 1 }],
  devices: [{ deviceName: "KJ-WIN", agents: [{ name: "Molt", provider: "Claude" }] }],
  files: [
    { relPath: "rules/AGENTS.md", content: hostile, version: 6, updatedBy: hostile },
    { relPath: "docs/SETUP.md", content: "# Setup", version: 3 },
    { relPath: "share-resources/x.json", content: "{}", version: 1 },
  ],
};
const ch = { id: "c-issues", name: "issues", kind: "issues", topic: hostile };
let html = spaceIssues({ issueFilter: "active" }, detail, ch);
assert.ok(!html.includes("<img"), "issue values are escaped");
assert.ok(html.includes('data-change="space-issue-status" data-space="sp1" data-issue="i1"'), "status select kept");
assert.ok(html.includes('data-change="space-issue-priority"'));
assert.ok(html.includes('class="space-issue-row sx-irow is-selected"'), "first row selected by default");
assert.ok(html.includes('data-act="space-issue-new"'));
// Empty Space: an empty state with New issue.
html = spaceIssues({}, { ...detail, issues: [] }, ch);
assert.ok(html.includes("No issues reported yet"));

const dlg = issueDialog({ dialog: { type: "space-issue-new", channelId: "c-issues" }, spaceDetail: detail }, (t) => `<h2>${t}</h2>`);
for (const name of ["title", "priority", "assignee", "body"]) assert.ok(dlg.includes(`name="${name}"`), `issue form keeps ${name}`);
assert.ok(dlg.includes('data-form="space-issue-create" data-space="sp1" data-channel="c-issues"'));

// ---- resources ----
assert.deepEqual(SYNC_FOLDERS, ["docs", "rules", "share-resources"]);
assert.deepEqual(fileTree(detail.files).map((x) => [x.folder, x.files.length]), [["docs", 1], ["rules", 1], ["share-resources", 1]]);
assert.ok(isRulesFile("rules/AGENTS.md") && !isRulesFile("docs/rules/x.md"));

const rch = { id: "c-res", name: "share-resources", kind: "resources" };
const guestRules = spaceResources({ spaceSelectedFile: "rules/AGENTS.md" }, {...detail,canManage:false}, rch);
assert.match(guestRules, /<textarea readonly name="content"/);
assert.doesNotMatch(guestRules, /<option value="rules"/);
assert.match(guestRules, /type="submit" disabled class="button primary sx-primary"/);
const guestSetup = spaceResources({ spaceSelectedFile: "docs/SETUP.md" }, {...detail,canManage:false}, rch);
assert.match(guestSetup, /<textarea readonly name="content"/);
assert.match(guestSetup, /type="submit" disabled class="button primary sx-primary"/);
const guestDocs = spaceResources({ spaceSelectedFile: "docs/notes.md" }, {
  ...detail,canManage:false,files:[{relPath:"docs/notes.md",content:"Notes",version:1}]
}, rch);
assert.doesNotMatch(guestDocs, /<textarea readonly/);
html = spaceResources({ spaceSelectedFile: "rules/AGENTS.md" }, detail, rch);
assert.ok(!html.includes("<img"), "file content and updatedBy are escaped");
assert.ok(html.includes('data-form="space-file-save" data-space="sp1"'));
assert.ok(html.includes('data-form="space-file-new" data-space="sp1"'));
const options = [...html.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]);
assert.deepEqual(options, ["docs", "rules", "share-resources"], "New file offers only the three folders");
assert.ok(html.includes("Rules file"));
assert.ok(!html.includes("sx-banner"), "no banner before a sync");
// A save error shows in the editor.
html = spaceResources({ spaceSelectedFile: "docs/SETUP.md", resSaveError: "Files must be inside docs/, rules/ or share-resources/." }, detail, rch);
assert.ok(html.includes('class="sx-error sx-editor-error" role="alert"'));
// Tools & secrets keeps the credentials form.
html = spaceResources({ spaceSection: "tools" }, { ...detail, secretKeys: [hostile] }, rch);
assert.ok(html.includes('data-form="space-secret-set" data-space="sp1"') && !html.includes("<img"));

// ---- sync state, banner, conflict list ----
const s = { spaceSync: { sp1: { syncedCount: 14, unchanged: ["a", "b"], conflicts: ["docs/SETUP.md", "rules/AGENTS.md"], skipped: [], resolved: [] } } };
assert.deepEqual(syncState(s, "sp1").open, ["rules/AGENTS.md", "docs/SETUP.md"], "rules/ first");
html = spaceResources(s, detail, rch);
assert.match(html, /Last sync: 2 files were kept/);
assert.ok(html.includes('data-act="space-conflicts" data-id="sp1"'));
assert.ok(html.includes("sx-cdot"), "conflict dot on the file row");

const local = { content: "a\nmine", updatedAt: 1 };
const remote = { content: "a\ntheirs\nmore", version: 6, updatedBy: hostile, updatedAt: 2 };
html = spaceResources({ ...s, resView: "conflicts", resConflicts: { "rules/AGENTS.md": { local, remote } } }, detail, rch);
assert.match(html, /2 files changed on both sides/);
assert.ok(html.indexOf("rules/AGENTS.md") < html.indexOf("docs/SETUP.md"));
assert.ok(html.includes('class="sx-ccard is-rules"'));
assert.ok(html.includes("Space v6 by &lt;img"), "updatedBy escaped");
assert.match(html, /1 line only here · Space: 2 lines only there/);
assert.match(html, /14 synced.*2 unchanged.*2 kept here.*0 skipped/s);

// All resolved: an empty state.
html = spaceResources({ spaceSync: { sp1: { ...s.spaceSync.sp1, resolved: ["rules/AGENTS.md", "docs/SETUP.md"] } }, resView: "conflicts" }, detail, rch);
assert.ok(html.includes("No conflicts left"));

// ---- diff view ----
html = spaceResources({ ...s, resView: "diff", resDiff: { relPath: "rules/AGENTS.md", local, remote } }, detail, rch);
assert.ok(html.includes('<table class="sx-diff"'));
assert.ok(html.includes("Every agent in this workspace follows this file."), "rules warning");
assert.ok(html.includes("only in the Space: </span>theirs"), "added lines carry text, not only colour");
assert.ok(html.includes(">−</td>") && html.includes(">+</td>"), "−/+ markers");
assert.ok(html.includes("Keep mine · upload as v7"));
assert.match(html, /1 of 2/);
html = spaceResources({ ...s, resView: "diff", resDiff: { relPath: "docs/SETUP.md", error: hostile } }, detail, rch);
assert.ok(html.includes("is-error") && !html.includes("<img"));
assert.ok(/data-keep="mine" disabled/.test(html), "no resolve while the diff failed");

// ---- confirm dialog: rules need an acknowledgement ----
const head = (t) => `<h2>${t}</h2>`;
let conf = resolveDialog({ dialog: { type: "space-resolve", relPath: "rules/AGENTS.md", keep: "theirs", ack: false } }, head);
assert.ok(conf.includes('data-change="space-resolve-ack"'));
assert.match(conf, /data-act="confirm-space-resolve"[^>]*disabled/);
conf = resolveDialog({ dialog: { type: "space-resolve", relPath: "rules/AGENTS.md", keep: "theirs", ack: true } }, head);
assert.doesNotMatch(conf, /data-act="confirm-space-resolve"[^>]*disabled/);
conf = resolveDialog({ dialog: { type: "space-resolve", relPath: "docs/SETUP.md", keep: "theirs" } }, head);
assert.ok(!conf.includes("space-resolve-ack") && conf.includes("Your changes here are lost."));
conf = resolveDialog({ dialog: { type: "space-resolve", relPath: hostile, keep: "mine", nextVersion: 7 } }, head);
assert.ok(!conf.includes("<img") && conf.includes("as v7"));

// ---- the sync notice gets a Review action when files were kept ----
assert.equal(syncSummary({ syncedCount: 1, conflicts: ["rules/AGENTS.md", "docs/a.md"] }).review, 2);
assert.equal(syncSummary({ syncedCount: 1, conflicts: [] }).review, 0);

console.log("resources + conflicts ok");

// ---- Thai mode renders Thai on every R6 page and dialog (and the Space board, restored) ----
{
  const th = { settings: { language: "th" } };
  const thai = /[฀-๿]/;
  const issuesTh = spaceIssues({ ...th }, detail, ch);
  assert.match(issuesTh, /แจ้ง Issue ใหม่/);
  assert.match(issuesTh, /สถานะ/);
  assert.match(issuesTh, />เปิดอยู่</, "status options in Thai");
  assert.ok(issuesTh.includes('<option value="open" selected>เปิดอยู่</option>'), "option values unchanged");
  assert.match(issueDialog({ ...th, dialog: { type: "space-issue-new" }, spaceDetail: detail }, (t) => t), /ขั้นตอนทำซ้ำ/);
  const resTh = spaceResources({ ...th, ...s }, detail, rch);
  assert.match(resTh, /บันทึกและซิงก์/);
  assert.match(resTh, /ซิงก์ล่าสุด: เก็บ 2 ไฟล์/);
  assert.match(resTh, /ไฟล์ต้องอยู่ใน docs\/, rules\/ หรือ share-resources\//);
  assert.match(spaceResources({ ...th, spaceSection: "tools" }, detail, rch), /บันทึก Secret ในเครื่อง/);
  const listTh = spaceResources({ ...th, ...s, resView: "conflicts", resConflicts: { "rules/AGENTS.md": { local, remote } } }, detail, rch);
  assert.match(listTh, /2 ไฟล์ถูกแก้ทั้งสองฝั่ง/);
  assert.match(listTh, /ใช้ของฉัน/);
  assert.match(listTh, /ไฟล์ rules/);
  const diffTh = spaceResources({ ...th, ...s, resView: "diff", resDiff: { relPath: "rules/AGENTS.md", local, remote } }, detail, rch);
  assert.match(diffTh, /เอเจนต์ทุกตัวในโปรเจกต์นี้ทำตามไฟล์นี้/);
  assert.match(diffTh, /อัปโหลดเป็น v7/);
  const confTh = resolveDialog({ ...th, dialog: { type: "space-resolve", relPath: "rules/AGENTS.md", keep: "theirs" } }, (t) => t);
  assert.match(confTh, /ฉันดู diff แล้ว/);
  // English stays English, and the flag does not leak between renders.
  const en = spaceIssues({}, detail, ch);
  assert.ok(!thai.test(en.replace(/<img[^>]*>/g, "")), "English mode has no Thai");
  const { spaceBoard } = await import("../ui/board.js");
  const boardTh = spaceBoard({ ...th, boardLayout: "board" }, { space: { id: "sp1", name: "CJ" }, boardCards: [], devices: [] }, { id: "c-board", name: "task-board" });
  assert.match(boardTh, />รอทำ</);
  assert.doesNotMatch(boardTh, /Open · รอทำ/, "one language per column label");
  assert.match(boardTh, /ยังไม่มีการ์ด|เพิ่มการ์ด/);
  console.log("thai mode ok");
}
