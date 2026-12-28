// R6: Space #issues, #share-resources (file tree + editor), Tools & secrets, and the sync
// conflict flow (list, per-file diff, Keep mine / Use theirs).
// Design: century-brand/app-redesign COMPONENTS.md "Issue row", "File row", "Conflict card",
// "Conflict diff", "Banner", "Segmented"; IA.md §2 Issues / Resources; INVENTORY.md rows for
// issues, shared resources and sync conflicts; renders issues-*, issue-new-*, resources-*.
// Every relay or user value goes through esc(). Pure helpers (lineDiff, splitRows, issue
// grouping) are exported for tests/resources-conflicts.mjs.
import { canSeeHistory, historyView } from "./file-history.js";
import { esc, icon, ago, time, shortcutKey } from "./visuals.js";
import { markdown } from "./reader.js";
import { channelTopic, personName } from "./chat-th.js";
import { issueMineToggle, mineIssues, issueAssignee, issueWork } from "./agent-work.js";
import { spaceTools as spaceToolsPage } from "./space-admin.js";
import * as sk from "./skeleton.js";
import { agentFace, personMark } from "./faces.js";

const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");

// Thai mode (Settings > Language): every render entry point sets TH from s.settings first.
// Rendering is synchronous, so one module flag is enough. Technical words (Space, sync,
// rules/, docs/, version numbers) stay as they are, as in the rest of the app.
let TH = false;
const T = (en, th) => (TH ? th : en);
const setLang = (s) => { TH = s?.settings?.language === "th"; };
const device = () => T(IS_MAC ? "This Mac" : "This PC", IS_MAC ? "Mac เครื่องนี้" : "PC เครื่องนี้");
const deviceLower = () => T(IS_MAC ? "this Mac" : "this PC", IS_MAC ? "Mac เครื่องนี้" : "PC เครื่องนี้");
export const THIS_DEVICE = IS_MAC ? "This Mac" : "This PC";

/** The only folders a Space syncs (H1, `SYNCED_ROOTS` in src-tauri/src/spaces.rs). */
export const SYNC_FOLDERS = ["docs", "rules", "share-resources"];
export const isRulesFile = (relPath) => String(relPath || "").startsWith("rules/");
const rulesTag = () => `<span class="sx-tag" data-tone="warn">${icon("shield", 12)}${T("Rules file", "ไฟล์ rules")}</span>`;

const plural = (n, word, th = "") => (TH ? `${n} ${th || word}` : `${n} ${word}${n === 1 ? "" : "s"}`);
const iconBtn = (glyph, act, label, extra = "") =>
  `<button type="button" class="sx-icon" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${icon(glyph, 15)}</button>`;

function head(glyph, title, topic, actions) {
  return `<header class="sx-head"><h1>${icon(glyph, 15)}<span>${esc(title)}</span></h1>` +
    `${topic ? `<span class="sx-topic">${esc(topic)}</span>` : ""}<div class="sx-acts">${actions}</div></header>`;
}

export function whenLabel(ts) {
  if (!ts) return "";
  const d = new Date(Number(ts)), now = new Date();
  if (d.toDateString() === now.toDateString()) return time(ts);
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return T("Yesterday", "เมื่อวาน");
  return ago(ts, TH);
}

// ---------------------------------------------------------------- Issues

export const ISSUE_STATUSES = [
  ["open", "Open"], ["investigating", "Investigating"], ["in_progress", "In progress"], ["fixed", "Fixed"], ["closed", "Closed"],
];
export const ISSUE_PRIORITIES = [["urgent", "Urgent"], ["high", "High"], ["medium", "Medium"], ["low", "Low"]];
const TH_LABELS = {
  open: "เปิดอยู่", investigating: "กำลังตรวจสอบ", in_progress: "กำลังทำ", fixed: "แก้แล้ว", closed: "ปิดแล้ว",
  urgent: "ด่วนมาก", high: "สูง", medium: "ปานกลาง", low: "ต่ำ",
};
const label = (id, en) => (TH && TH_LABELS[id] ? TH_LABELS[id] : en);
const statusOptions = () => ISSUE_STATUSES.map(([id, en]) => [id, label(id, en)]);
const priorityOptions = () => ISSUE_PRIORITIES.map(([id, en]) => [id, label(id, en)]);
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3 };
const statusLabel = (st) => { const row = ISSUE_STATUSES.find(([id]) => id === st); return row ? label(row[0], row[1]) : st; };
const priorityLabel = (p) => { const row = ISSUE_PRIORITIES.find(([id]) => id === p) || ["medium", "Medium"]; return label(row[0], row[1]); };

/** Status ring: open (empty), investigating (half), fixed (filled, ok), closed (filled, muted). */
export function statusRing(status, size = 14) {
  const st = ISSUE_STATUSES.some(([id]) => id === status) ? status : "open";
  return `<svg class="sx-ring" data-status="${st}" width="${size}" height="${size}" viewBox="0 0 14 14" aria-hidden="true">` +
    `<circle cx="7" cy="7" r="5.75" fill="none" stroke="currentColor" stroke-width="1.5"/>` +
    (st === "investigating" || st === "in_progress" ? '<path d="M7 1.25a5.75 5.75 0 0 1 0 11.5z" fill="currentColor"/>' : "") +
    (st === "fixed" || st === "closed" ? '<circle cx="7" cy="7" r="5.75" fill="currentColor"/>' : "") + "</svg>";
}

/** Priority bars (1–3 filled) or a warning triangle for urgent; the label is always in text nearby. */
export function priorityMark(priority) {
  if (priority === "urgent") return `<span class="sx-prio" data-priority="urgent" aria-hidden="true">${icon("alert", 13)}</span>`;
  const n = priority === "high" ? 3 : priority === "low" ? 1 : 2;
  const bar = (i, h) => `<rect x="${1 + i * 4.5}" y="${12 - h}" width="3" height="${h}" rx=".6" ${i < n ? 'class="on"' : ""}/>`;
  return `<svg class="sx-prio" data-priority="${esc(priority || "medium")}" width="14" height="13" viewBox="0 0 14 13" aria-hidden="true">${bar(0, 5)}${bar(1, 8)}${bar(2, 11)}</svg>`;
}

export const ISSUE_FILTERS = { active: ["open", "investigating", "in_progress"], fixed: ["fixed"], all: ["open", "investigating", "in_progress", "fixed", "closed"] };

/** Issues grouped by status (in status order), filtered and sorted. */
export function groupIssues(issues, filter = "active", sort = "priority") {
  const keep = ISSUE_FILTERS[filter] || ISSUE_FILTERS.active;
  const byNewest = (a, b) => (Number(b.number) || 0) - (Number(a.number) || 0);
  const cmp = sort === "newest" ? byNewest
    : (a, b) => (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2) || byNewest(a, b);
  return ISSUE_STATUSES.filter(([id]) => keep.includes(id))
    .map(([id, en]) => ({ status: id, label: label(id, en), rows: issues.filter((i) => (i.status || "open") === id).sort(cmp) }))
    .filter((g) => g.rows.length);
}

function agentMap(detail) {
  const agents = new Map();
  for (const device of detail.devices || []) for (const a of device.agents || []) if (a?.name) agents.set(String(a.name).toLowerCase(), a.provider);
  return agents;
}

function whoMark(name, agents) {
  const provider = agents.get(String(name || "").toLowerCase());
  if (provider) return agentFace({ name, provider }, "tiny");
  const initials = name ? personMark(String(name).replace(/[_-]+/g, " ")) : "";
  return initials ? `<span class="sx-initials" aria-hidden="true">${esc(initials)}</span>` : `<span class="sx-initials is-empty" aria-hidden="true"></span>`;
}

const deviceGlyph = () => icon("monitor", 13);

export function spaceIssues(s, detail, ch) {
  setLang(s);
  const sp = detail.space;
  // "Mine" (agent-work.js): issues assigned to this device or its agents.
  const issues = mineIssues(s, detail, detail.issues || []);
  const mineCount = mineIssues({ ...s, awMine: true }, detail, detail.issues || []).length;
  const filter = ISSUE_FILTERS[s.issueFilter] ? s.issueFilter : "active";
  const sort = s.issueSort === "newest" ? "newest" : "priority";
  const groups = groupIssues(issues, filter, sort);
  const agents = agentMap(detail);
  const count = (f) => issues.filter((i) => ISSUE_FILTERS[f].includes(i.status || "open")).length;
  const visible = groups.flatMap((g) => g.rows);
  // An empty list has no detail beside it: an issue chosen under another filter does not stay.
  const selected = visible.length ? issues.find((i) => i.id === s.issueSel) || visible[0] : null;

  const actions = iconBtn("refresh", "refresh-space", T("Refresh", "รีเฟรช")) +
    `<button type="button" class="button primary sx-primary" data-act="space-issue-new" data-id="${esc(ch.id)}">${icon("plus", 14)}${T("New issue", "แจ้ง Issue ใหม่")}</button>`;
  const seg = `<div class="sx-seg" role="group" aria-label="${T("Show issues", "แสดง Issue")}">${[["active", T("Active", "ยังไม่ปิด")], ["fixed", T("Fixed", "แก้แล้ว")], ["all", T("All", "ทั้งหมด")]].map(([id, label]) =>
    `<button type="button" data-act="space-issue-filter" data-id="${id}" aria-pressed="${filter === id}">${label} <span class="n">${count(id)}</span></button>`).join("")}</div>`;
  const sortBtn = `<button type="button" class="sx-ghost" data-act="space-issue-sort" data-id="${sort === "priority" ? "newest" : "priority"}" title="${sort === "priority" ? T("Sort by newest", "เรียงจากใหม่สุด") : T("Sort by priority", "เรียงตามความสำคัญ")}">${icon("chevrons", 13)}<span>${sort === "priority" ? T("Priority", "ความสำคัญ") : T("Newest", "ใหม่สุด")}</span></button>`;

  const row = (iss) => {
    const sel = selected?.id === iss.id;
    const label = `#${iss.number} ${iss.title}, ${statusLabel(iss.status)}, ${T(`${priorityLabel(iss.priority)} priority`, `ความสำคัญ${priorityLabel(iss.priority)}`)}`;
    return `<button type="button" class="space-issue-row sx-irow${sel ? " is-selected" : ""}" data-act="space-issue-select" data-id="${esc(iss.id)}" aria-current="${sel}" aria-label="${esc(label)}">` +
      `<span class="sx-icell sx-icell-prio" title="${esc(T(`${priorityLabel(iss.priority)} priority`, `ความสำคัญ${priorityLabel(iss.priority)}`))}">${priorityMark(iss.priority)}</span>` +
      `<span class="sx-inum mono">#${esc(iss.number)}</span>${statusRing(iss.status)}` +
      `<span class="sx-ititle space-issue-title">${esc(iss.title)}</span>` +
      `${iss.device ? `<span class="sx-idev">${deviceGlyph(iss.device)}<span>${esc(iss.device)}</span></span>` : '<span class="sx-idev"></span>'}` +
      `<span class="sx-iwho" title="${esc(iss.assignee || T("Unassigned", "ยังไม่มีผู้รับผิดชอบ"))}">${whoMark(iss.assignee, agents)}</span>` +
      `<span class="sx-iwhen">${esc(whenLabel(iss.updatedAt || iss.createdAt))}</span></button>`;
  };
  const list = groups.length
    ? groups.map((g) => `<div class="sx-igroup" role="presentation">${statusRing(g.status)}<span>${esc(g.label)}</span><span class="n">${g.rows.length}</span></div>` + g.rows.map(row).join("")).join("")
    : emptyState("flag", issues.length ? (filter === "fixed" ? T("No fixed issues", "ยังไม่มี Issue ที่แก้แล้ว") : T("No active issues", "ไม่มี Issue ค้างอยู่")) : T("No issues reported yet", "ยังไม่มี Issue ใน Space นี้"),
      issues.length ? T("Everything here is settled. Show all to see the rest.", "ตรงนี้เคลียร์หมดแล้ว กดแสดงทั้งหมดเพื่อดูที่เหลือ") : T("Report a bug here and every device in the Space can track it.", "แจ้งบั๊กไว้ที่นี่ ทุกเครื่องใน Space จะติดตามได้"),
      issues.length ? `<button type="button" class="button" data-act="space-issue-filter" data-id="all">${T("Show all", "แสดงทั้งหมด")}</button>`
        : `<button type="button" class="button" data-act="space-issue-new" data-id="${esc(ch.id)}">${icon("plus", 14)}${T("New issue", "แจ้ง Issue ใหม่")}</button>`);

  return `<div class="sx sx-issues" data-open="${s.issueOpen && selected ? "true" : "false"}">` +
    head("flag", ch.name || "issues", channelTopic(ch.topic) || T("Report bugs and track cross-device fixes", "รายงานบั๊กและติดตามการแก้ข้าม Mac ↔ Windows"), actions) +
    `<div class="sx-split"><section class="sx-ilist" aria-label="${T("Issues", "รายการ Issue")}"><div class="sx-toolbar">${seg}${issueMineToggle(s, mineCount)}<span class="sx-spacer"></span>${sortBtn}</div>` +
    `<div class="sx-scroll space-issue-list" data-scroll="space-issues">${list}</div></section>` +
    (selected ? issueDetail(sp, selected, agents, s, detail) : "") + `</div></div>`;
}

function issueDetail(sp, iss, agents, s, detail) {
  const select = (change, options, value, label) =>
    `<select data-change="${change}" data-space="${esc(sp.id)}" data-issue="${esc(iss.id)}" aria-label="${esc(label)}">` +
    options.map(([id, text]) => `<option value="${id}"${value === id ? " selected" : ""}>${text}</option>`).join("") + "</select>";
  const reported = [iss.device, iss.createdAt ? `${whenLabel(iss.createdAt)}` : ""].filter(Boolean).join(" · ");
  const activity = [
    `<li>${icon("flag", 13)}<span>${T("Reported", "แจ้งไว้")}${iss.author ? ` ${T("by", "โดย")} ${esc(personName(iss.author))}` : ""}${iss.createdAt ? ` · ${esc(whenLabel(iss.createdAt))}` : ""}</span></li>`,
    iss.updatedAt && iss.createdAt && iss.updatedAt > iss.createdAt ? `<li>${icon("clock", 13)}<span>${T("Updated", "อัปเดต")} · ${esc(whenLabel(iss.updatedAt))}</span></li>` : "",
  ].join("");
  return `<aside class="sx-idetail" aria-label="Issue #${esc(iss.number)}">` +
    `<div class="sx-idetail-top"><button type="button" class="sx-ghost sx-back" data-act="space-issue-close">${icon("arrow", 13)}<span>${T("Issues", "รายการ Issue")}</span></button><span class="mono sx-inum">#${esc(iss.number)}</span></div>` +
    `<h2>${esc(iss.title)}</h2>` +
    `<dl class="sx-props">` +
    `<dt>${T("Status", "สถานะ")}</dt><dd class="sx-status-pick">${statusRing(iss.status)}${select("space-issue-status", statusOptions().filter(([id]) => id !== "in_progress" || detail?.issueWork || iss.status === id), iss.status, T("Status", "สถานะ"))}</dd>` +
    `<dt>${T("Priority", "ความสำคัญ")}</dt><dd class="sx-status-pick">${priorityMark(iss.priority)}${select("space-issue-priority", priorityOptions(), iss.priority || "medium", T("Priority", "ความสำคัญ"))}</dd>` +
    `<dt>${T("Assignee", "ผู้รับผิดชอบ")}</dt><dd>${issueAssignee(s, detail, iss)}</dd>` +
    `<dt>${T("Reported", "แจ้งจาก")}</dt><dd>${reported ? esc(reported) : `<span class="muted">${T("Unknown", "ไม่ทราบ")}</span>`}</dd></dl>` +
    issueWork(s, detail, iss) +
    `<h3>${T("Repro", "ขั้นตอนทำซ้ำ")}</h3>${iss.body ? `<div class="sx-repro space-card-body" translate="no">${esc(iss.body)}</div>` : `<p class="sx-note">${T("No repro steps yet.", "ยังไม่มีขั้นตอนทำซ้ำ")}</p>`}` +
    `<h3>${T("Activity", "ความเคลื่อนไหว")}</h3><ul class="sx-activity">${activity}</ul></aside>`;
}

/** New issue dialog (same form and fields as before: title, priority, assignee, body). */
export function issueDialog(s, head) {
  setLang(s);
  const d = s.dialog;
  const detail = s.spaceDetail || {};
  const sp = detail.space || {};
  const names = [...new Set((detail.devices || []).flatMap((dv) => (dv.agents || []).map((a) => a.name)).filter(Boolean))];
  return `<div class="modal-inner sx-dialog" data-dialog="space-issue-new">${head(T("New issue", "แจ้ง Issue ใหม่"))}
    <form class="form-grid space-inline-form sx-form" data-form="space-issue-create" data-space="${esc(sp.id || d.spaceId || "")}" data-channel="${esc(d.channelId || "")}">
      <label class="field"><span>${T("Title", "หัวข้อ")}</span><input name="title" required maxlength="200" autofocus autocomplete="off" placeholder="${T("What went wrong?", "เจอปัญหาอะไร")}" data-draft="space-issue-title" /></label>
      <div class="sx-field-row">
        <label class="field"><span>${T("Priority", "ความสำคัญ")}</span><select name="priority">${priorityOptions().reverse().map(([id, label]) => `<option value="${id}"${id === "medium" ? " selected" : ""}>${label}</option>`).join("")}</select></label>
        <label class="field"><span>${T("Assignee", "ผู้รับผิดชอบ")} <em>${T("optional", "ไม่บังคับ")}</em></span><input name="assignee" list="sx-agents" maxlength="80" autocomplete="off" placeholder="${T("Unassigned", "ยังไม่มีผู้รับผิดชอบ")}" /></label>
      </div>
      <datalist id="sx-agents">${names.map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>
      <label class="field"><span>${T("Repro", "ขั้นตอนทำซ้ำ")}</span><textarea name="body" rows="4" placeholder="${T("Steps, OS, window size, logs…", "ขั้นตอน, OS, ขนาดหน้าต่าง, log…")}" data-draft="space-issue-body"></textarea></label>
      <p class="form-hint">${T(`Reported from ${esc(deviceLower())}. Every device in the Space sees it in #issues.`, `แจ้งจาก ${esc(deviceLower())} ทุกเครื่องใน Space จะเห็นใน #issues`)}</p>
      <div class="modal-foot"><button type="button" class="button" data-act="close-modal">${T("Cancel", "ยกเลิก")}</button><button type="submit" class="button primary">${T("Report issue", "แจ้ง Issue")}</button></div>
    </form><div id="modal-error" class="form-error" role="alert" hidden></div></div>`;
}

function emptyState(glyph, title, line, actions = "") {
  return `<div class="sx-empty"><span class="sx-glyphbox" aria-hidden="true">${icon(glyph, 20)}</span><h2>${esc(title)}</h2>${line ? `<p>${esc(line)}</p>` : ""}${actions ? `<div class="sx-empty-acts">${actions}</div>` : ""}</div>`;
}

// ---------------------------------------------------------------- Line diff

/**
 * Line diff of `a` (this device) against `b` (the Space): [{ op: " " | "-" | "+", a, b, text }]
 * where `a` / `b` are 1-based line numbers (null on the side that lacks the line). Common
 * prefix and suffix are trimmed first; a middle larger than `limit` cells falls back to
 * "all removed, all added" so a huge file never freezes the window.
 */
export function lineDiff(a, b, limit = 4_000_000) {
  // CRLF and LF are the same line: a file saved on Windows must not read as all-changed.
  const A = String(a ?? "").split(/\r?\n/), B = String(b ?? "").split(/\r?\n/);
  let pre = 0;
  while (pre < A.length && pre < B.length && A[pre] === B[pre]) pre++;
  let suf = 0;
  while (suf < A.length - pre && suf < B.length - pre && A[A.length - 1 - suf] === B[B.length - 1 - suf]) suf++;
  const out = [];
  for (let i = 0; i < pre; i++) out.push({ op: " ", a: i + 1, b: i + 1, text: A[i] });
  const am = A.slice(pre, A.length - suf), bm = B.slice(pre, B.length - suf);
  const n = am.length, m = bm.length;
  if (n * m > limit) {
    am.forEach((text, i) => out.push({ op: "-", a: pre + i + 1, b: null, text }));
    bm.forEach((text, j) => out.push({ op: "+", a: null, b: pre + j + 1, text }));
  } else {
    // LCS table, bottom-up, then walk it.
    const w = m + 1, L = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--)
      L[i * w + j] = am[i] === bm[j] ? L[(i + 1) * w + j + 1] + 1 : Math.max(L[(i + 1) * w + j], L[i * w + j + 1]);
    let i = 0, j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && am[i] === bm[j]) { out.push({ op: " ", a: pre + i + 1, b: pre + j + 1, text: am[i] }); i++; j++; }
      else if (j < m && (i >= n || L[(i + 1) * w + j] < L[i * w + j + 1])) { out.push({ op: "+", a: null, b: pre + j + 1, text: bm[j] }); j++; }
      else { out.push({ op: "-", a: pre + i + 1, b: null, text: am[i] }); i++; }
    }
  }
  for (let k = 0; k < suf; k++) out.push({ op: " ", a: A.length - suf + k + 1, b: B.length - suf + k + 1, text: A[A.length - suf + k] });
  return out;
}

export function diffCounts(lines) {
  let mine = 0, theirs = 0;
  for (const l of lines) { if (l.op === "-") mine++; else if (l.op === "+") theirs++; }
  return { mine, theirs };
}

/**
 * Side-by-side rows with `context` unchanged lines around each change and a hunk header per
 * block: [{ hunk: "@@ -a,n +b,m @@" } | { left: line|null, right: line|null }].
 */
export function splitRows(lines, context = 3) {
  const changed = lines.map((l) => l.op !== " ");
  const keep = lines.map((_, i) => {
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++) if (changed[k]) return true;
    return false;
  });
  const rows = [];
  let i = 0;
  while (i < lines.length) {
    if (!keep[i]) { i++; continue; }
    let end = i;
    while (end < lines.length && keep[end]) end++;
    const block = lines.slice(i, end);
    const aLines = block.filter((l) => l.a), bLines = block.filter((l) => l.b);
    const aStart = aLines[0]?.a ?? (lines.slice(0, i).filter((l) => l.a).pop()?.a || 0);
    const bStart = bLines[0]?.b ?? (lines.slice(0, i).filter((l) => l.b).pop()?.b || 0);
    rows.push({ hunk: `@@ -${aStart},${aLines.length} +${bStart},${bLines.length} @@` });
    let k = 0;
    while (k < block.length) {
      if (block[k].op === " ") { rows.push({ left: block[k], right: block[k] }); k++; continue; }
      const dels = [], adds = [];
      while (k < block.length && block[k].op !== " ") { (block[k].op === "-" ? dels : adds).push(block[k]); k++; }
      for (let r = 0; r < Math.max(dels.length, adds.length); r++) rows.push({ left: dels[r] || null, right: adds[r] || null });
    }
    i = end;
  }
  return rows;
}

// ---------------------------------------------------------------- Resources

/** Files grouped by synced folder, in folder order (anything else under "Other", should be empty). */
export function fileTree(files) {
  const groups = SYNC_FOLDERS.map((folder) => ({ folder, files: [] }));
  const other = { folder: "", files: [] };
  for (const f of files) {
    const top = String(f.relPath || "").split("/")[0];
    (groups.find((g) => g.folder === top) || other).files.push(f);
  }
  for (const g of groups) g.files.sort((x, y) => String(x.relPath).localeCompare(String(y.relPath)));
  return [...groups, ...(other.files.length ? [other] : [])];
}

/** Last sync result for a Space with what is still unresolved. */
export function syncState(s, spaceId) {
  const last = s.spaceSync?.[spaceId];
  if (!last) return null;
  const resolved = new Set(last.resolved || []);
  const open = (last.conflicts || []).filter((p) => !resolved.has(p));
  const ordered = [...open.filter(isRulesFile), ...open.filter((p) => !isRulesFile(p))];
  return { ...last, open: ordered };
}

function syncButton(sp) {
  return `<button type="button" class="button sx-secondary" data-act="space-sync-resources" data-id="${esc(sp.id)}">${icon("refresh", 14)}${T(`Sync to ${esc(deviceLower())}`, `ซิงก์ลง ${esc(deviceLower())}`)}</button>`;
}

function resourcesHead(sp, ch, extra = "") {
  return head("box", ch.name || "share-resources", channelTopic(ch.topic) || T("Starter docs, rules and shared files · synced through the relay", "เอกสารเริ่มต้น rules และไฟล์ที่แชร์ · ซิงก์ผ่าน Relay"),
    iconBtn("refresh", "refresh-space", T("Refresh", "รีเฟรช")) + extra + syncButton(sp));
}

export function spaceResources(s, detail, ch) {
  setLang(s);
  const sp = detail.space;
  if (s.spaceSection === "tools") return spaceToolsPage(s, detail);
  const sync = syncState(s, sp.id);
  if (s.resView === "diff" && s.resDiff) return conflictDiff(s, detail, ch, sync);
  if (s.resView === "conflicts") return conflictList(s, detail, ch, sync);
  const locked = (relPath) => detail.canManage === false && (isRulesFile(relPath) || String(relPath).toLowerCase() === "docs/setup.md");
  if (s.resView === "history" && s.fileHistory?.spaceId === sp.id) {
    return historyView(s, detail, resourcesHead(sp, ch), { readOnly: locked(s.fileHistory.relPath), tag: isRulesFile(s.fileHistory.relPath) ? rulesTag() : "" });
  }

  const files = detail.files || [];
  const conflictSet = new Set(sync?.open || []);
  const selectedPath = s.spaceSelectedFile || files[0]?.relPath || "";
  const active = files.find((f) => f.relPath === selectedPath) || files[0];

  const nOpen = sync?.open.length || 0;
  const banner = nOpen
    ? `<div class="sx-banner" data-tone="warn" role="status">${icon("alert", 15)}<p>${T(
      `<strong>Last sync: ${plural(nOpen, "file")} ${nOpen === 1 ? "was" : "were"} kept as ${nOpen === 1 ? "it is" : "they are"} on ${esc(deviceLower())}</strong> because ${nOpen === 1 ? "it" : "they"} changed here and in the Space. ${Number(sync.syncedCount) || 0} synced, ${(sync.unchanged || []).length} unchanged.`,
      `<strong>ซิงก์ล่าสุด: เก็บ ${nOpen} ไฟล์ไว้ตามที่อยู่บน ${esc(deviceLower())}</strong> เพราะถูกแก้ทั้งที่นี่และใน Space ซิงก์แล้ว ${Number(sync.syncedCount) || 0} ไฟล์ ไม่เปลี่ยน ${(sync.unchanged || []).length} ไฟล์`)}</p>` +
      `<button type="button" class="button" data-act="space-conflicts" data-id="${esc(sp.id)}">${T(`Review ${plural(nOpen, "file")}`, `ตรวจ ${nOpen} ไฟล์`)}</button></div>`
    : "";

  const tree = fileTree(files).map((g) => `<div class="sx-folder" role="group" aria-label="${esc(g.folder ? g.folder + "/" : T("Other", "อื่นๆ"))}">` +
    `<div class="sx-folder-h">${icon("down", 12)}${icon("folder", 14)}<span>${esc(g.folder ? g.folder + "/" : T("Other", "อื่นๆ"))}</span></div>` +
    (g.files.length ? g.files.map((f) => {
      const name = g.folder ? String(f.relPath).slice(g.folder.length + 1) : f.relPath;
      const on = active?.relPath === f.relPath, conflict = conflictSet.has(f.relPath);
      return `<button type="button" class="space-file-item sx-file${on ? " is-active" : ""}" data-act="select-space-file" data-id="${esc(f.relPath)}" aria-current="${on}" title="${esc(f.relPath)}${conflict ? T(" · changed here and in the Space", " · ถูกแก้ทั้งที่นี่และใน Space") : ""}">` +
        `${icon("file", 14)}<span class="ellip">${esc(name)}</span>${conflict ? `<i class="sx-cdot" aria-hidden="true"></i><span class="sr-only">${T(", conflict", ", ขัดกัน")}</span>` : ""}<span class="sx-ver">v${esc(f.version || 1)}</span></button>`;
    }).join("") : `<p class="sx-tree-empty">${T("No files yet", "ยังไม่มีไฟล์")}</p>`) + "</div>").join("");

  const guest = detail.canManage === false;
  const readOnly = Boolean(active) && locked(active.relPath);
  const newForm = `<form class="sx-newfile" data-form="space-file-new" data-space="${esc(sp.id)}" aria-label="${T("New shared file", "ไฟล์แชร์ใหม่")}">
      <div class="sx-newfile-row"><select name="folder" aria-label="${T("Folder", "โฟลเดอร์")}">${SYNC_FOLDERS.filter(f=>!guest || f!=="rules").map((f) => `<option value="${f}"${f === (s.resNewFolder || "share-resources") ? " selected" : ""}>${f}/</option>`).join("")}</select>
      <input name="name" required maxlength="160" autocomplete="off" placeholder="notes.md" aria-label="${T("File name", "ชื่อไฟล์")}" pattern="[^.\\\\:][^\\\\:]*" data-draft="space-file-new-name" />
      <button type="submit" class="sx-icon sx-icon-boxed" aria-label="${T("Create file", "สร้างไฟล์")}" title="${T("Create file", "สร้างไฟล์")}">${icon("plus", 14)}</button></div>
      <p class="sx-hint">${guest ? T("Create files in docs/ or share-resources/. Rules and docs/SETUP.md are read only.", "สร้างไฟล์ใน docs/ หรือ share-resources/ ส่วน rules/ และ docs/SETUP.md อ่านได้อย่างเดียว") : T("Files must be inside docs/, rules/ or share-resources/.", "ไฟล์ต้องอยู่ใน docs/, rules/ หรือ share-resources/ เท่านั้น")}</p>
      ${s.resNewError ? `<p class="sx-error" role="alert">${esc(s.resNewError)}</p>` : ""}
    </form>`;

  const draftKey = active ? `space-file:${sp.id}:${active.relPath}` : "";
  const preview = Boolean(s.resPreview && active);
  // Your unsaved text was written on an older version: say so before Save replaces the new one.
  const based = active && s.resBase?.[draftKey];
  const stale = Boolean(active && (s.resStale?.[`${sp.id}:${active.relPath}`] || (based && based !== Number(active.version || 1))));
  const editor = active ? `<form class="sx-editor" data-form="space-file-save" data-space="${esc(sp.id)}">
      <div class="sx-editor-head"><span class="mono sx-path">${esc(active.relPath)}</span><span class="sx-meta">v${esc(active.version || 1)}${active.updatedBy ? ` · ${esc(active.updatedBy)}` : ""}${active.updatedAt ? ` · ${esc(whenLabel(active.updatedAt))}` : ""}</span>
        ${isRulesFile(active.relPath) ? rulesTag() : ""}
        ${conflictSet.has(active.relPath) ? `<button type="button" class="sx-tag sx-tag-btn" data-tone="warn" data-act="space-conflict-diff" data-id="${esc(active.relPath)}">${icon("alert", 12)}${T("Changed on both sides · View diff", "ถูกแก้ทั้งสองฝั่ง · ดู diff")}</button>` : ""}
        <span class="sx-spacer"></span>
        ${canSeeHistory(detail) ? `<button type="button" class="sx-ghost" data-act="fh-open" data-id="${esc(active.relPath)}">${icon("clock", 14)}<span>${T("History", "ประวัติ")}</span></button>` : ""}
        <div class="sx-seg" role="group" aria-label="${T("Editor mode", "โหมดแก้ไข")}"><button type="button" data-act="space-file-mode" data-id="edit" aria-pressed="${!preview}">${T("Edit", "แก้ไข")}</button><button type="button" data-act="space-file-mode" data-id="preview" aria-pressed="${preview}">${T("Preview", "ดูตัวอย่าง")}</button></div>
        <button type="submit"${readOnly ? " disabled" : ""} class="button primary sx-primary" aria-keyshortcuts="Meta+S Control+S">${readOnly ? T("Read only","อ่านอย่างเดียว") : T("Save and sync", "บันทึกและซิงก์")}<kbd>${IS_MAC ? "⌘" : "Ctrl "}S</kbd></button></div>
      ${stale ? `<div class="sx-stale" role="alert">${icon("alert", 13)}<p>${T(`Changed in the Space while you were editing (now v${esc(active.version || 1)}${active.updatedBy ? " by " + esc(active.updatedBy) : ""}). Your unsaved text is kept: Save to replace the new version, or Discard to load it.`, `ไฟล์ถูกแก้ใน Space ระหว่างที่คุณแก้ (ตอนนี้ v${esc(active.version || 1)}${active.updatedBy ? " โดย " + esc(active.updatedBy) : ""}) ข้อความที่ยังไม่บันทึกยังอยู่: กดบันทึกเพื่อแทนที่ หรือทิ้งเพื่อโหลดเวอร์ชันใหม่`)}</p><button type="button" class="button" data-act="space-file-discard" data-id="${esc(active.relPath)}">${T("Discard my edit", "ทิ้งที่แก้ไว้")}</button></div>` : ""}
      <input type="hidden" name="relPath" value="${esc(active.relPath)}" /><input type="hidden" name="baseVersion" value="${esc(active.version || 1)}" />
      ${s.resSaveError ? `<p class="sx-error sx-editor-error" role="alert">${icon("alert", 13)}<span>${esc(s.resSaveError)}</span></p>` : ""}
      ${preview ? `<div class="sx-preview" data-scroll="space-file-preview">${markdown(s.resPreviewText ?? active.content ?? "")}</div><textarea name="content" hidden data-draft="${esc(draftKey)}">${esc(active.content || "")}</textarea>`
        : `<textarea${readOnly ? " readonly" : ""} name="content" class="space-editor-area sx-code" spellcheck="false" aria-label="${esc(active.relPath)}" data-draft="${esc(draftKey)}" data-scroll="space-file-editor">${esc(active.content || "")}</textarea>`}
    </form>`
    : emptyState("file", T("No shared files yet", "ยังไม่มีไฟล์ที่แชร์"), T("Create one in docs/, rules/ or share-resources/; it syncs to every device in the Space.", "สร้างไฟล์ใน docs/, rules/ หรือ share-resources/ แล้วจะซิงก์ไปทุกเครื่องใน Space"));

  return `<div class="sx sx-resources">${resourcesHead(sp, ch)}${banner}` +
    `<div class="sx-res-grid"><nav class="sx-tree" aria-label="${T("Shared files", "ไฟล์ที่แชร์")}" data-scroll="space-files">${tree}${newForm}</nav>${editor}</div></div>`;
}

/** Tools & secrets lives in space-admin.js (list, reveal, edit, delete); kept for callers. */
export function spaceTools(s, detail) { return spaceToolsPage(s, detail); }
// ---------------------------------------------------------------- Conflicts

function conflictMeta(c) {
  if (!c) return "";
  if (c.error) return `<span class="sx-error-inline">${esc(c.error)}</span>`;
  if (!c.remote) return T("The Space no longer has this file", "ใน Space ไม่มีไฟล์นี้แล้ว");
  const r = c.remote;
  return `Space v${esc(r.version || 1)}${r.updatedBy ? ` ${T("by", "โดย")} ${esc(r.updatedBy)}` : ""}${r.updatedAt ? ` · ${esc(whenLabel(r.updatedAt))}` : ""}`;
}

function conflictCounts(c) {
  if (!c || c.error) return "";
  if (!c.local) return `<span class="${TH ? "sx-counts" : "mono"}">${T(`Missing on ${esc(deviceLower())}`, `ไม่มีบน ${esc(deviceLower())}`)}</span>`;
  if (!c.remote) return `<span class="${TH ? "sx-counts" : "mono"}">${T(`Only on ${esc(deviceLower())}`, `มีเฉพาะบน ${esc(deviceLower())}`)}</span>`;
  const { mine, theirs } = diffCounts(lineDiff(c.local.content, c.remote.content));
  return `<span class="${TH ? "sx-counts" : "mono"}">${T(`${esc(device())}: ${plural(mine, "line")} only here · Space: ${plural(theirs, "line")} only there`, `${esc(device())}: มีเฉพาะที่นี่ ${mine} บรรทัด · Space: มีเฉพาะที่นั่น ${theirs} บรรทัด`)}</span>`;
}

function resolveButtons(relPath, c) {
  const busy = c?.busy ? " disabled" : "";
  return `<button type="button" class="button" data-act="space-conflict-diff" data-id="${esc(relPath)}">${icon("panel", 14)}${T("View diff", "ดู diff")}</button>` +
    `<button type="button" class="button" data-act="space-resolve" data-id="${esc(relPath)}" data-keep="mine"${busy}${c && !c.local ? " disabled" : ""}>${T("Keep mine", "ใช้ของฉัน")}</button>` +
    `<button type="button" class="button" data-act="space-resolve" data-id="${esc(relPath)}" data-keep="theirs"${busy}${c && !c.remote ? " disabled" : ""}>${T("Use theirs", "ใช้ของ Space")}</button>`;
}

function conflictList(s, detail, ch, sync) {
  const sp = detail.space;
  const open = sync?.open || [];
  const cache = s.resConflicts || {};
  const chip = (tone, text) => `<span class="sx-chip" data-tone="${tone}">${tone === "ok" ? icon("check", 12) : ""}${esc(text)}</span>`;
  const chips = sync ? `<div class="sx-chips">${chip("ok", T(`${Number(sync.syncedCount) || 0} synced`, `ซิงก์แล้ว ${Number(sync.syncedCount) || 0}`))}${chip("", T(`${(sync.unchanged || []).length} unchanged`, `ไม่เปลี่ยน ${(sync.unchanged || []).length}`))}${chip(open.length ? "warn" : "", T(`${open.length} kept here`, `เก็บไว้ที่นี่ ${open.length}`))}${chip("", T(`${(sync.skipped || []).length} skipped`, `ข้าม ${(sync.skipped || []).length}`))}</div>` : "";
  const cards = open.map((relPath) => {
    const rules = isRulesFile(relPath), c = cache[relPath];
    return `<article class="sx-ccard${rules ? " is-rules" : ""}" aria-label="${esc(relPath)}${rules ? T(", rules file", ", ไฟล์ rules") : ""}">
      <div class="sx-ccard-h">${icon("file", 14)}<span class="mono sx-path">${esc(relPath)}</span>${rules ? rulesTag() : ""}<span class="sx-spacer"></span>${c ? `<span class="sx-meta">${conflictMeta(c)}</span>` : `<span class="sx-meta" aria-busy="true">${sk.line(120)}${sk.status(T("Loading…", "กำลังโหลด…"))}</span>`}</div>
      <div class="sx-ccard-b"><div class="sx-ccard-text"><p>${rules ? T("Every agent in this workspace follows this file. Check the diff before you choose.", "เอเจนต์ทุกตัวในโปรเจกต์นี้ทำตามไฟล์นี้ ดู diff ก่อนเลือก") : T(`Changed on ${esc(deviceLower())} and in the Space since the last sync. ${esc(device())}'s copy was kept.`, `ถูกแก้ทั้งบน ${esc(deviceLower())} และใน Space ตั้งแต่ซิงก์ครั้งก่อน จึงเก็บสำเนาบน ${esc(deviceLower())}ไว้`)}</p>${conflictCounts(c)}</div>
      <div class="sx-ccard-acts">${resolveButtons(relPath, c)}</div></div></article>`;
  }).join("");
  const body = open.length
    ? `<h2 class="sx-title">${T(`${plural(open.length, "file")} changed on both sides`, `${open.length} ไฟล์ถูกแก้ทั้งสองฝั่ง`)}</h2>
       <p class="sx-lede">${T(`Sync never overwrites a file you changed here. Pick a version for each file. <strong>Keep mine</strong> uploads ${esc(deviceLower())}'s copy as a new version; <strong>Use theirs</strong> replaces it with the Space's.`,
         `การซิงก์ไม่เขียนทับไฟล์ที่คุณแก้ไว้ที่นี่ เลือกเวอร์ชันให้แต่ละไฟล์ <strong>ใช้ของฉัน</strong> อัปโหลดสำเนาบน ${esc(deviceLower())}เป็นเวอร์ชันใหม่ <strong>ใช้ของ Space</strong> แทนที่ด้วยเวอร์ชันใน Space`)}</p>${chips}<div class="sx-ccards">${cards}</div>`
    : `${chips}${emptyState("check", sync ? T("No conflicts left", "ไม่มีไฟล์ขัดกันแล้ว") : T("No sync yet", "ยังไม่ได้ซิงก์"), sync ? T("Every file is synced. The next sync reports anything that changed on both sides.", "ทุกไฟล์ซิงก์แล้ว ครั้งหน้าถ้ามีไฟล์ถูกแก้ทั้งสองฝั่งจะแจ้งที่นี่") : T(`Sync to ${deviceLower()} to pull the Space's files.`, `ซิงก์ลง ${deviceLower()}เพื่อดึงไฟล์จาก Space`),
      `<button type="button" class="button" data-act="space-conflicts-back">${T("Back to files", "กลับไปที่ไฟล์")}</button>`)}`;
  return `<div class="sx sx-resources sx-conflicts">${resourcesHead(sp, ch)}<div class="sx-scroll" data-scroll="space-conflicts"><div class="sx-narrow">
    <button type="button" class="sx-ghost sx-back-row" data-act="space-conflicts-back">${icon("arrow", 13)}<span>${T("Back to files", "กลับไปที่ไฟล์")}</span></button>${body}</div></div></div>`;
}

function diffSide(line, side, words) {
  if (!line) return `<td class="sx-ln"></td><td class="sx-mk"></td><td class="sx-tx is-empty"></td>`;
  const changed = line.op !== " ";
  const mark = changed ? (side === "a" ? "−" : "+") : "";
  const kind = changed ? (side === "a" ? "del" : "add") : "ctx";
  const sr = changed ? `<span class="sr-only">${esc(words[side === "a" ? 0 : 1])}</span>` : "";
  return `<td class="sx-ln">${line[side] ?? ""}</td><td class="sx-mk" data-kind="${kind}" aria-hidden="true">${mark}</td><td class="sx-tx" data-kind="${kind}">${sr}${esc(line.text) || " "}</td>`;
}

/** The side-by-side table. `words`: what a screen reader says before a line only on the left / right. */
export function diffTable({ rows, headL, headR, aria, words }) {
  const tr = rows.map((r) => r.hunk
    ? `<tr class="sx-hunk"><td colspan="3"><span class="mono">${esc(r.hunk)}</span></td><td colspan="3"><span class="mono">${esc(r.hunk)}</span></td></tr>`
    : `<tr>${diffSide(r.left, "a", words)}${diffSide(r.right, "b", words)}</tr>`).join("");
  return `<div class="sx-diff-wrap" data-scroll="space-diff"><table class="sx-diff" aria-label="${esc(aria)}"><colgroup>${'<col class="c-ln"><col class="c-mk"><col class="c-tx">'.repeat(2)}</colgroup><thead><tr>${headL}${headR}</tr></thead><tbody>${tr}</tbody></table></div>`;
}

/** K-10: both columns of the side-by-side diff while the two versions load; the top bar stays real. */
function diffSkeleton(label) {
  const widths = [["74%", "78%"], ["54%", "58%"], ["84%", "86%"], ["30%", "60%"], ["64%", "70%"], ["78%", "74%"], ["48%", "50%"], ["70%", "64%"], ["58%", "62%"], ["80%", "84%"], ["40%", "52%"], ["68%", "66%"]];
  const col = (side) => `<div class="sk-diff-col" aria-hidden="true"><div class="sk-code sk-diff-head">${sk.icon(14)}${sk.line(70)}${sk.line(120)}</div>` +
    widths.map((pair) => `<div class="sk-code">${sk.line(14)}${sk.line(pair[side])}</div>`).join("") + "</div>";
  return sk.region(label, `<div class="sk-diff"><div class="sk-diff-top" aria-hidden="true">${sk.line(160)}${sk.line(150)}</div>${col(0)}${col(1)}</div>`, { extra: "sx-diff-skeleton", tone: "surface" });
}

function conflictDiff(s, detail, ch, sync) {
  const sp = detail.space;
  const d = s.resDiff;
  const relPath = d.relPath, rules = isRulesFile(relPath);
  const open = sync?.open || [];
  const idx = open.indexOf(relPath);
  const nav = open.length > 1 && idx >= 0
    ? `<span class="sx-meta">${T(`${idx + 1} of ${open.length}`, `${idx + 1} จาก ${open.length}`)}</span>` +
      `<button type="button" class="sx-icon" data-act="space-conflict-diff" data-id="${esc(open[(idx - 1 + open.length) % open.length])}" aria-label="${T("Previous file", "ไฟล์ก่อนหน้า")}" title="${T("Previous file", "ไฟล์ก่อนหน้า")}">${icon("right", 14).replace("<svg", '<svg style="transform:scaleX(-1)"')}</button>` +
      `<button type="button" class="sx-icon" data-act="space-conflict-diff" data-id="${esc(open[(idx + 1) % open.length])}" aria-label="${T("Next file", "ไฟล์ถัดไป")}" title="${T("Next file", "ไฟล์ถัดไป")}">${icon("right", 14)}</button>`
    : "";
  const top = `<div class="sx-diff-top"><button type="button" class="sx-icon" data-act="space-conflicts" data-id="${esc(sp.id)}" aria-label="${T("Back to the conflict list", "กลับไปที่รายการไฟล์ขัดกัน")}" title="${T("Back to the conflict list", "กลับไปที่รายการไฟล์ขัดกัน")}">${icon("arrow", 14).replace("<svg", '<svg style="transform:scaleX(-1)"')}</button>` +
    `<h2 class="mono">${esc(relPath)}</h2>${rules ? rulesTag() : ""}<span class="sx-spacer"></span>${nav}</div>`;
  const agents = [...new Set((detail.devices || []).flatMap((dv) => (dv.agents || []).map((a) => a.name)).filter(Boolean))];
  const who = agents.length ? agents.slice(0, 3).join(", ").replace(/, ([^,]*)$/, T(" and $1", " และ $1")) : T("every agent", "เอเจนต์ทุกตัว");
  const warn = rules ? `<div class="sx-banner" data-tone="warn" role="note">${icon("alert", 15)}<p>${T(
    `<strong>Every agent in this workspace follows this file.</strong> Whichever version you keep is what ${esc(who)} read${agents.length === 1 ? "s" : ""} on ${agents.length === 1 ? "its" : "their"} next turn.`,
    `<strong>เอเจนต์ทุกตัวในโปรเจกต์นี้ทำตามไฟล์นี้</strong> เวอร์ชันที่คุณเลือกคือสิ่งที่ ${esc(who)} จะอ่านในเทิร์นถัดไป`)}</p></div>` : "";

  let body;
  if (d.loading) body = diffSkeleton(T("Loading both versions…", "กำลังโหลดทั้งสองเวอร์ชัน…"));
  else if (d.error) body = `<div class="sx-diff-state is-error" role="alert">${icon("alert", 15)}<span>${esc(d.error)}</span><button type="button" class="button" data-act="space-conflict-diff" data-id="${esc(relPath)}">${T("Retry", "ลองอีกครั้ง")}</button></div>`;
  else {
    const local = d.local, remote = d.remote;
    const lines = lineDiff(local?.content ?? "", remote?.content ?? "");
    const rows = splitRows(lines);
    const { mine, theirs } = diffCounts(lines);
    const headL = `<th colspan="3" scope="col">${icon("monitor", 13)}<strong>${esc(device())}</strong><span>${local ? T(`kept · changed ${esc(whenLabel(local.updatedAt))}`, `เก็บไว้ · แก้เมื่อ ${esc(whenLabel(local.updatedAt))}`) : T("missing here", "ไม่มีที่นี่")}</span></th>`;
    const headR = `<th colspan="3" scope="col">${icon("box", 13)}<strong>${remote ? `Space v${esc(remote.version || 1)}` : "Space"}</strong><span>${remote ? `${remote.updatedBy ? `${T("by", "โดย")} ${esc(remote.updatedBy)}` : ""}${remote.updatedAt ? ` · ${esc(whenLabel(remote.updatedAt))}` : ""}` : T("no longer in the Space", "ไม่มีใน Space แล้ว")}</span></th>`;
    const legend = `<p class="sx-legend"><span><b class="sx-mk" data-kind="del">−</b> ${T(`${plural(mine, "line")} only on ${esc(deviceLower())}`, `${mine} บรรทัดมีเฉพาะบน ${esc(deviceLower())}`)}</span><span><b class="sx-mk" data-kind="add">+</b> ${T(`${plural(theirs, "line")} only in the Space`, `${theirs} บรรทัดมีเฉพาะใน Space`)}</span></p>`;
    body = rows.length
      ? `${legend}${diffTable({ rows, headL, headR, aria: `${relPath}: ${T(`${device()} and the Space side by side`, `${device()} และ Space เทียบกัน`)}`,
        words: [T(`only on ${deviceLower()}: `, `มีเฉพาะบน ${deviceLower()}: `), T("only in the Space: ", "มีเฉพาะใน Space: ")] })}`
      : `<div class="sx-diff-state" role="status">${icon("check", 15)}<span>${T("Both versions are now the same. Either choice marks it as synced.", "ตอนนี้ทั้งสองเวอร์ชันเหมือนกันแล้ว เลือกแบบไหนก็นับว่าซิงก์แล้ว")}</span></div>`;
  }
  const c = d;
  const foot = `<div class="sx-diff-foot"><p>${T("Both choices mark the file as synced.", "เลือกแบบไหนก็นับว่าไฟล์ซิงก์แล้ว")}</p><span class="sx-spacer"></span>` +
    `<button type="button" class="button" data-act="space-resolve" data-id="${esc(relPath)}" data-keep="theirs"${d.loading || d.error || !c.remote ? " disabled" : ""}>${icon("down", 14)}${T("Use theirs", "ใช้ของ Space")}</button>` +
    `<button type="button" class="button primary" data-act="space-resolve" data-id="${esc(relPath)}" data-keep="mine"${d.loading || d.error || !c.local ? " disabled" : ""}>${icon("send", 14)}${T("Keep mine", "ใช้ของฉัน")}${c.remote ? T(` · upload as v${esc((Number(c.remote.version) || 0) + 1)}`, ` · อัปโหลดเป็น v${esc((Number(c.remote.version) || 0) + 1)}`) : ""}</button></div>`;
  return `<div class="sx sx-resources sx-diffview">${resourcesHead(sp, ch)}<div class="sx-scroll" data-scroll="space-diffview"><div class="sx-diff-body">${top}${warn}${body}</div></div>${foot}</div>`;
}

/** Confirm dialog for Keep mine / Use theirs. rules/ files need an explicit acknowledgement. */
export function resolveDialog(s, head) {
  setLang(s);
  const d = s.dialog;
  const rules = isRulesFile(d.relPath);
  const mine = d.keep === "mine";
  const title = mine ? T(`Upload ${deviceLower()}'s copy?`, `อัปโหลดสำเนาบน ${deviceLower()}?`) : T(`Replace ${deviceLower()}'s copy?`, `แทนที่สำเนาบน ${deviceLower()}?`);
  const nextV = d.nextVersion ? `v${esc(d.nextVersion)}` : "";
  const line = mine
    ? T(`${esc(d.relPath)} goes to the Space as ${nextV || "a new version"}. The Space's current version${d.updatedBy ? ` by ${esc(d.updatedBy)}` : ""} is replaced on every device at their next sync.`,
      `${esc(d.relPath)} จะขึ้นไปที่ Space เป็น${nextV ? ` ${nextV}` : "เวอร์ชันใหม่"} เวอร์ชันปัจจุบันใน Space${d.updatedBy ? ` ของ ${esc(d.updatedBy)}` : ""} จะถูกแทนที่บนทุกเครื่องเมื่อซิงก์ครั้งถัดไป`)
    : T(`${esc(d.relPath)} on ${esc(deviceLower())} is replaced with the Space's version${d.version ? ` v${esc(d.version)}` : ""}. Your changes here are lost.`,
      `${esc(d.relPath)} บน ${esc(deviceLower())}จะถูกแทนที่ด้วยเวอร์ชันใน Space${d.version ? ` v${esc(d.version)}` : ""} สิ่งที่คุณแก้ไว้ที่นี่จะหายไป`);
  const gate = rules
    ? `<div class="sx-banner" data-tone="warn" role="note">${icon("shield", 15)}<p>${T("<strong>This is a rules file.</strong> Every agent in this workspace follows it from its next turn.", "<strong>นี่คือไฟล์ rules</strong> เอเจนต์ทุกตัวในโปรเจกต์นี้จะทำตามตั้งแต่เทิร์นถัดไป")}</p></div>
       <label class="sx-ack"><input type="checkbox" data-change="space-resolve-ack"${d.ack ? " checked" : ""} /><span>${mine
         ? T(`I checked the diff and want every agent to follow ${esc(deviceLower())}'s version.`, `ฉันดู diff แล้ว และต้องการให้เอเจนต์ทุกตัวทำตามเวอร์ชันบน ${esc(deviceLower())}`)
         : T("I checked the diff and want every agent to follow the Space's version.", "ฉันดู diff แล้ว และต้องการให้เอเจนต์ทุกตัวทำตามเวอร์ชันใน Space")}</span></label>`
    : "";
  return `<div class="modal-inner sx-dialog" data-dialog="space-resolve">${head(title)}<p class="form-hint">${line}</p>${gate}
    <div class="modal-foot"><button type="button" class="button" data-act="close-modal">${T("Cancel", "ยกเลิก")}</button>
    <button type="button" class="button ${mine ? "primary" : "danger"}" data-act="confirm-space-resolve" data-id="${esc(d.relPath)}" data-keep="${mine ? "mine" : "theirs"}"${rules && !d.ack ? " disabled" : ""}>${mine ? T("Keep mine", "ใช้ของฉัน") : T("Use theirs", "ใช้ของ Space")}</button></div><div id="modal-error" class="form-error" role="alert" hidden></div></div>`;
}

// ---------------------------------------------------------------- keyboard

/** Arrow keys move between issue rows; Cmd/Ctrl+S saves the open shared file. */
export function installSpaceWork() {
  document.addEventListener("keydown", (e) => {
    const row = e.target?.closest?.(".sx-irow");
    if (row && (e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey && !e.metaKey && !e.ctrlKey) {
      const rows = [...document.querySelectorAll("#page .sx-irow")];
      const next = rows[rows.indexOf(row) + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) { e.preventDefault(); next.focus(); }
      return;
    }
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && shortcutKey(e, "s")) {
      const form = document.querySelector('#page form.sx-editor[data-form="space-file-save"]');
      if (form) {
        e.preventDefault();
        if (!form.querySelector('button[type="submit"]:disabled')) form.requestSubmit();
      }
    }
  });
}
