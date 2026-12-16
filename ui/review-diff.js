// Batch 2 · P4 Review tab in the right work panel (designs/batch-2/right-panel frames 04 and 08c).
// One session's worktree branch against LOCAL main, read-only: the backend (review.summary,
// review.file in src-tauri/src/controller/review.rs) validates the card membership, the registered
// worktree and the branch tip, resolves both to object IDs and never fetches or switches branches.
// Committed changes (merge base..HEAD), staged, unstaged and untracked files are listed
// separately; selecting a row loads one bounded patch, shown Unified or Split.
// Line comments are P5: the Comment affordance here is disabled and nothing is ever posted.
// Every string from Git (names, paths, file content, reasons) is untrusted and goes through esc().
import { L } from "./chat-th.js";
import { esc, icon } from "./visuals.js";
import * as sk from "./skeleton.js";
import { openTool, savePanels } from "./right-panel.js";

export const REVIEW_MODE_STORE = "century-review-mode";
const SECTIONS = [
  ["committed", "Committed"],
  ["staged", "Staged"],
  ["unstaged", "Unstaged"],
  ["untracked", "Untracked"],
];
const STATUS = { M: "Modified", A: "Added", D: "Deleted", R: "Renamed", C: "Copied", T: "Type changed", U: "Unmerged", "?": "Untracked" };
const store = () => { try { return globalThis.localStorage || null; } catch { return null; } };
const ctxKey = (s) => (s.workspaceId || "") + "/" + (s.taskId || "");
const num = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.floor(Number(v))) : 0);
const statusOf = (v) => (Object.hasOwn(STATUS, String(v)) ? String(v) : "?");
let hooks = null;

// ---------------------------------------------------------------- state

const blank = () => ({ sessionId: "", base: "", scope: "branch", data: null, loading: false, key: "", sel: null, file: null, fileKey: "", picking: false, mode: "" });
/** Review state of the open workspace + task (read only while rendering). */
export function reviewOf(s) {
  return s.review?.[ctxKey(s)] || blank();
}
function ensure(s) {
  s.review ||= {};
  return (s.review[ctxKey(s)] ||= blank());
}
export const reviewMode = (s) => (reviewOf(s).mode || store()?.getItem(REVIEW_MODE_STORE) || "unified") === "split" ? "split" : "unified";
/** The session to review: the chosen one if still on the card, else the first with a worktree. */
export function reviewSession(s, members = []) {
  const st = reviewOf(s);
  if (st.sessionId && members.some((m) => m.id === st.sessionId)) return st.sessionId;
  return (members.find((m) => m.worktree) || members[0])?.id || "";
}
const requestKey = (st, sid) => [sid, st.base || "", st.scope || "branch"].join("\u0000");

/** Rows of a reply section, validated (a relay or old backend can't inject shapes). */
export function sectionRows(data, section) {
  const list = data?.[section]?.files;
  if (!Array.isArray(list)) return [];
  return list.filter((r) => r && typeof r.path === "string" && r.path).map((r) => ({
    path: r.path, oldPath: typeof r.oldPath === "string" ? r.oldPath : "",
    status: section === "untracked" ? "?" : statusOf(r.status),
    added: r.added == null ? null : num(r.added), deleted: r.deleted == null ? null : num(r.deleted),
    binary: r.binary === true, deletedFile: r.deletedFile === true || r.status === "D",
  }));
}
function firstRow(data) {
  for (const [section] of SECTIONS) {
    const row = sectionRows(data, section)[0];
    if (row) return { section, path: row.path };
  }
  return null;
}

/**
 * Pairs a hunk's lines for Split: context on both sides, a run of deletions beside the run of
 * additions that follows it. Each pair is [left|null, right|null].
 */
export function splitPairs(lines = []) {
  const out = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    if (l.t === " ") { out.push([l, l]); i++; continue; }
    const del = [], add = [];
    while (i < lines.length && lines[i].t === "-") del.push(lines[i++]);
    while (i < lines.length && lines[i].t === "+") add.push(lines[i++]);
    for (let k = 0; k < Math.max(del.length, add.length); k++) out.push([del[k] || null, add[k] || null]);
  }
  return out;
}

// ---------------------------------------------------------------- render

const short = (v) => esc(String(v || "").replace(/[^0-9a-f]/gi, "").slice(0, 7));
const stat = (added, deleted) => '<span class="rv-stat"><span class="rv-add">+' + num(added) + '</span> <span class="rv-del">−' + num(deleted) + "</span></span>";
function button(act, label, { id = "", glyph = "", cls = "button compact", attrs = "" } = {}) {
  return '<button type="button" class="' + cls + '" data-act="' + act + '"' + (id ? ' data-id="' + esc(id) + '"' : "") + (attrs ? " " + attrs : "") + ">" + (glyph ? icon(glyph, 14) : "") + "<span>" + esc(label) + "</span></button>";
}
function baseSelect(data, current) {
  const bases = Array.isArray(data?.bases) ? data.bases.filter((b) => typeof b === "string" && b) : [];
  const names = [...new Set([current, ...bases].filter(Boolean))];
  return '<select class="rv-base" data-review-base aria-label="' + esc(L("Compare with local branch")) + '">' +
    (current ? "" : '<option value="" selected disabled>' + esc(L("Choose a local branch")) + "</option>") +
    names.map((b) => '<option value="' + esc(b) + '"' + (b === current ? " selected" : "") + ">" + esc(b) + "</option>").join("") + "</select>";
}

function picker(members, current) {
  if (!members.length) return '<div class="rv-empty"><p>' + esc(L("No agents on this card yet. Review compares an agent's worktree branch with main.")) + "</p></div>";
  return '<div class="rv-picker"><h3>' + esc(L("Pick a session to review")) + '</h3><div class="rv-pick-list">' +
    members.map((m) => '<button type="button" class="rv-pick" data-act="review-session" data-id="' + esc(m.id) + '" aria-pressed="' + (m.id === current) + '">' +
      icon("branch", 14) + '<span class="rv-pick-name">' + esc(m.name || L("Session")) + '</span><small>' + esc(m.branch || L("no worktree branch")) + "</small></button>").join("") +
    "</div></div>";
}

const PROBLEM_WORDS = {
  noWorktree: "no worktree branch", missingTree: "worktree missing", notRegistered: "not a registered worktree",
  detached: "detached HEAD", mismatched: "other branch checked out", missingBranch: "branch missing",
  noBase: "no local main", unrelated: "no shared history", notGit: "not a git repository", stale: "changed", failed: "could not read",
};
function problemView(data, who) {
  const kind = Object.hasOwn(PROBLEM_WORDS, data.problem) ? data.problem : "failed";
  const branch = typeof data.branch === "string" ? data.branch : "";
  const head = '<header class="rv-head">' + icon("branch", 15) + '<strong class="rv-branch">' + esc(who) + "</strong>" +
    (branch ? '<code class="rv-muted">' + esc(branch) + "</code>" : "") + '<span class="rv-muted">' + esc(L(PROBLEM_WORDS[kind])) + "</span></header>";
  let actions;
  if (kind === "noWorktree" || kind === "notGit") {
    actions = (kind === "noWorktree" ? button("review-uncommitted", L("Review uncommitted changes"), { glyph: "eye" }) : button("review-retry", L("Retry"), { glyph: "refresh" })) +
      button("review-pick", L("Pick a session"), { cls: "text-button" });
  } else if (kind === "noBase" || kind === "unrelated") {
    actions = '<label class="rv-compare">' + esc(L("Compare with")) + " " + baseSelect(data, kind === "unrelated" ? String(data.base?.name || "") : "") + "</label>" +
      button("review-retry", L("Retry"), { glyph: "refresh" }) + button("review-pick", L("Pick a session"), { cls: "text-button" });
  } else {
    actions = button("review-retry", L("Retry"), { glyph: "refresh" }) + button("review-pick", L("Pick a session"), { cls: "text-button" });
  }
  return head + '<div class="rv-problem" data-problem="' + esc(kind) + '" role="status"><span class="rv-problem-icon">' + icon("branch", 18) + "</span>" +
    "<h3>" + esc(data.title || L("Could not review these changes")) + "</h3><p>" + esc(data.reason || "") + '</p><div class="rv-actions">' + actions + "</div></div>";
}

function fileRow(row, section, sel) {
  const on = sel && sel.section === section && sel.path === row.path;
  const tags = [row.binary ? L("binary") : "", row.deletedFile ? L("deleted") : ""].filter(Boolean);
  const counts = section === "untracked" ? '<span class="rv-stat rv-muted">' + esc(L("new")) + "</span>" : row.binary ? "" : stat(row.added, row.deleted);
  return '<button type="button" class="rv-row" data-act="review-file" data-section="' + section + '" data-path="' + esc(row.path) + '" aria-pressed="' + Boolean(on) + '" title="' + esc((row.oldPath ? row.oldPath + " → " : "") + row.path) + '">' +
    '<span class="rv-st" data-st="' + esc(row.status) + '" title="' + esc(L(STATUS[row.status])) + '">' + esc(row.status === "?" ? "U" : row.status) + "</span>" +
    '<span class="rv-path">' + (row.oldPath ? '<span class="rv-old">' + esc(row.oldPath) + " → </span>" : "") + esc(row.path) + "</span>" +
    tags.map((t) => '<small class="rv-tag">' + esc(t) + "</small>").join("") + counts + "</button>";
}

function lineCells(l, side) {
  if (!l) return '<span class="rv-no"></span><span class="rv-mark"></span><code class="rv-code rv-blank"></code>';
  const no = side === "old" ? l.o : side === "new" ? l.n : null;
  return '<span class="rv-no">' + (no == null ? "" : num(no)) + '</span><span class="rv-mark">' + (l.t === "+" ? "+" : l.t === "-" ? "−" : "") + '</span><code class="rv-code">' + esc(String(l.s ?? "")) + "</code>";
}
/** The diff body of one file: hunk headers and numbered lines, Unified or Split. */
export function diffBody(file, mode = "unified") {
  if (!file) return "";
  if (file.problem) return '<div class="rv-note" role="status">' + icon("alert", 14) + "<span>" + esc((file.title || "") + (file.reason ? ". " + file.reason : "")) + "</span>" + button("review-file-retry", L("Retry"), { glyph: "refresh", cls: "text-button" }) + "</div>";
  if (file.binary) return '<div class="rv-note">' + icon("file", 14) + "<span>" + esc(L("Binary file. Its contents are not shown.")) + "</span></div>";
  const hunks = Array.isArray(file.hunks) ? file.hunks : [];
  if (!hunks.length) return '<div class="rv-note"><span>' + esc(L(file.status === "?" ? "Empty file." : "No text changes (mode or rename only).")) + "</span></div>";
  const typeOf = (l) => (l?.t === "+" || l?.t === "-" ? l.t : " ");
  const body = hunks.map((h) => {
    const lines = (Array.isArray(h.lines) ? h.lines : []).map((l) => ({ ...l, t: typeOf(l) }));
    const head = '<div class="rv-hunk">' + esc(String(h.header || "")) + "</div>";
    if (mode === "split") {
      return head + splitPairs(lines).map(([a, b]) => '<div class="rv-line rv-split"><span class="rv-half" data-t="' + (a ? (a === b ? " " : a.t) : "") + '">' + lineCells(a, "old") + '</span><span class="rv-half" data-t="' + (b ? (a === b ? " " : b.t) : "") + '">' + lineCells(b, "new") + "</span></div>").join("");
    }
    return head + lines.map((l) => '<div class="rv-line" data-t="' + l.t + '"><span class="rv-no">' + (l.o == null ? "" : num(l.o)) + "</span>" + lineCells(l, "new") + "</div>").join("");
  }).join("");
  const cut = file.truncated ? '<div class="rv-note" role="status">' + icon("alert", 14) + "<span>" + esc(L("Truncated: this patch is too long to show in full.")) + "</span></div>" : "";
  return '<div class="rv-diff" data-mode="' + mode + '">' + body + "</div>" + cut;
}

/** K-11: one file's patch while it loads: a hunk line, then numbered code lines. The head stays real. */
function patchSkeleton() {
  return sk.region(L("Loading the patch…"), '<div class="sk-patch">' + sk.line(260) +
    ["50%", "60%", "36%", "56%", "44%", "52%", "28%", "60%", "40%"].map((w) => '<div class="sk-code">' + sk.line(22) + sk.line(22) + sk.line(w) + "</div>").join("") + "</div>");
}

function filePane(st, data, mode) {
  const sel = st.sel;
  if (!sel) return "";
  const row = sectionRows(data, sel.section).find((r) => r.path === sel.path);
  if (!row) return "";
  const seg = (id, label) => '<button type="button" class="rv-seg" data-act="review-mode" data-id="' + id + '" aria-pressed="' + (mode === id) + '">' + esc(L(label)) + "</button>";
  const file = st.file && st.fileKey === sel.section + "\u0000" + sel.path ? st.file : null;
  return '<section class="rv-file" aria-label="' + esc(L("Changes in") + " " + row.path) + '"><header class="rv-file-head">' + icon("file", 14) +
    '<strong class="rv-file-name">' + esc(row.path) + "</strong>" + '<small class="rv-muted">' + esc(L(SECTIONS.find((x) => x[0] === sel.section)?.[1] || "")) + "</small>" +
    '<span class="rv-segs" role="group" aria-label="' + esc(L("Diff layout")) + '">' + seg("unified", "Unified") + seg("split", "Split") + "</span>" +
    // P5 adds line comments; until then the affordance is visibly off and posts nothing.
    '<button type="button" class="icon-button panel-icon rv-comment" disabled aria-disabled="true" title="' + esc(L("Line comments are coming in a later update")) + '" aria-label="' + esc(L("Comment on a line (coming soon)")) + '">' + icon("chat", 14) + "</button>" +
    "</header>" + (file ? diffBody(file, mode) : patchSkeleton()) + "</section>";
}

/** The Review tab body (frame 04), its problems (08c) and the session picker. */
export function reviewSurface(s, tab, { members = [] } = {}) {
  const st = reviewOf(s);
  const sid = reviewSession(s, members);
  const who = members.find((m) => m.id === sid)?.name || L("This session");
  if (!sid || st.picking) return '<div class="panel-tool review-tool" data-tool="review">' + picker(members, sid) + "</div>";
  const key = requestKey(st, sid);
  const data = st.key === key ? st.data : null;
  if (!data && !st.loading) schedule(s, sid);
  if (!data) return '<div class="panel-tool review-tool" data-tool="review"><header class="rv-head">' + icon("branch", 15) + '<strong class="rv-branch">' + esc(who) + '</strong></header><p class="rv-loading" role="status">' + esc(L("Reading the changes…")) + "</p></div>";
  if (data.ok !== true) return '<div class="panel-tool review-tool is-problem" data-tool="review">' + problemView(data, String(data.session?.name || who)) + "</div>";
  const mode = reviewMode(s);
  const uncommittedScope = data.scope === "uncommitted";
  const totals = data.totals || {};
  const head = data.head || {}, base = data.base || {}, mb = data.mergeBase || {};
  const top = '<header class="rv-head">' + icon("branch", 15) +
    (uncommittedScope
      ? '<strong class="rv-branch">' + esc(L("Uncommitted changes")) + '</strong><span class="rv-muted">' + esc(who + (data.branch ? " · " + data.branch : "")) + "</span>"
      : '<strong class="rv-branch">' + esc(String(data.branch || head.name || "")) + '</strong><span class="rv-vs">' + esc(L("vs")) + "</span>" + baseSelect(data, String(base.name || ""))) +
    stat(totals.added, totals.deleted) +
    '<button type="button" class="icon-button panel-icon rv-refresh" data-act="review-retry" title="' + esc(L("Reload")) + '" aria-label="' + esc(L("Reload")) + '">' + icon("refresh", 14) + "</button></header>";
  const refs = uncommittedScope
    ? '<p class="rv-refs">' + esc(L("Against HEAD")) + ' <code>' + short(head.oid) + "</code> · " + esc(L("project folder")) + " · " + button("review-pick", L("Pick a session"), { cls: "text-button" }) + "</p>"
    : '<p class="rv-refs"><span>' + esc(String(head.name || "")) + " <code>" + short(head.oid) + "</code></span> · <span>" + esc(L("local")) + " " + esc(String(base.name || "")) + " <code>" + short(base.oid) + "</code></span> · <span>" + esc(L("merge base")) + " <code>" + short(mb.oid) + "</code></span>" +
      (num(data.behind) ? " · <span>" + esc(base.name + " " + L("is") + " " + num(data.behind) + " " + L(num(data.behind) === 1 ? "commit ahead" : "commits ahead")) + "</span>" : "") +
      (members.length > 1 ? button("review-pick", L("Other session"), { cls: "text-button rv-other" }) : "") + "</p>";
  const ambiguous = Array.isArray(data.ambiguousBases) && data.ambiguousBases.length
    ? '<p class="rv-warn" role="status">' + icon("alert", 13) + "<span>" + esc(L("More than one merge base; comparing from") + " " + String(mb.short || "") + ". " + L("Others") + ": " + data.ambiguousBases.map((x) => String(x).slice(0, 12)).join(", ")) + "</span></p>" : "";
  const groups = SECTIONS.map(([section, label]) => {
    const rows = sectionRows(data, section);
    if (!rows.length) return "";
    const more = data[section]?.truncated ? '<p class="rv-more">' + esc(L("More files not shown (list truncated).")) + "</p>" : "";
    return '<div class="rv-group" data-section="' + section + '"><h4>' + esc(L(label)) + ' <span class="count">' + rows.length + "</span>" +
      (section === "committed" ? '<small class="rv-muted">' + short(mb.oid) + "..HEAD" + "</small>" : "") + "</h4>" +
      rows.map((r) => fileRow(r, section, st.sel)).join("") + more + "</div>";
  }).join("");
  const count = num(totals.files);
  const list = '<section class="rv-files" aria-label="' + esc(L("Changed files")) + '"><h3>' + esc(count === 1 ? L("1 file changed") : count + " " + L("files changed")) +
    '<small class="rv-muted">' + (uncommittedScope ? "" : esc(L("Committed") + " " + num(totals.committed) + " · ")) + esc(L("Uncommitted") + " " + num(totals.uncommitted)) + "</small></h3>" +
    (groups || '<p class="rv-empty">' + esc(L(uncommittedScope ? "No uncommitted changes." : "No changes between this branch and its merge base, and no local edits.")) + "</p>") + "</section>";
  return '<div class="panel-tool review-tool" data-tool="review">' + top + refs + ambiguous + list + filePane(st, data, mode) + "</div>";
}

// ---------------------------------------------------------------- loading (app only)

function schedule(s, sid) {
  if (!hooks) return;
  const st = ensure(s);
  st.loading = true;
  queueMicrotask(() => load(s, sid));
}
const failed = (reason) => ({ ok: false, problem: "failed", title: L("Could not read the changes"), reason: String(reason || L("Unexpected reply. Retry.")).slice(0, 500) });

async function load(s, sid) {
  const st = ensure(s);
  st.sessionId = sid;
  const key = requestKey(st, sid);
  st.key = key; st.data = null; st.loading = true; st.file = null; st.fileKey = "";
  let data;
  try {
    const r = await hooks.invoke("review.summary", { taskId: s.taskId, sessionId: sid, base: st.base || undefined, scope: st.scope === "uncommitted" ? "uncommitted" : undefined });
    data = r && typeof r === "object" && !Array.isArray(r) ? r : failed();
  } catch (e) { data = failed(e?.message || e); }
  if (st.key !== key) return;
  st.data = data; st.loading = false;
  if (data.ok === true) {
    const keep = st.sel && sectionRows(data, st.sel.section).some((r) => r.path === st.sel.path);
    st.sel = keep ? st.sel : firstRow(data);
    if (st.sel) loadFile(s);
  } else st.sel = null;
  hooks.paint();
}

async function loadFile(s) {
  const st = ensure(s), sel = st.sel, data = st.data;
  if (!sel || !data) return;
  const fileKey = sel.section + "\u0000" + sel.path;
  st.fileKey = fileKey; st.file = null;
  let file;
  try {
    const r = await hooks.invoke("review.file", { taskId: s.taskId, sessionId: st.sessionId, base: st.base || undefined, scope: st.scope === "uncommitted" ? "uncommitted" : undefined,
      section: sel.section, path: sel.path, head: data.scope === "uncommitted" ? undefined : data.head?.oid });
    file = r && typeof r === "object" && !Array.isArray(r) ? r : failed();
  } catch (e) { file = failed(e?.message || e); }
  if (st.fileKey !== fileKey || st.data !== data) return;
  st.file = file;
  hooks.paint();
}

/** Opens the Review tab for a session (the launcher entry and any "N files changed · Review" chip). */
export function openReview(state, sessionId = "") {
  const st = ensure(state);
  if (sessionId && sessionId !== st.sessionId) Object.assign(st, blank(), { sessionId, mode: st.mode });
  st.picking = false;
  state.inspectorOpen = true;
  openTool(state, "review");
  savePanels(state);
}

/** Review clicks (rows, Unified/Split, Retry, base, sessions) and chips that open the tab. */
export function installReviewDiff({ state, paint, invoke }) {
  hooks = { paint, invoke };
  const reload = () => { const st = ensure(state); st.key = ""; st.data = null; st.loading = false; paint(); };
  document.addEventListener("click", (e) => {
    const el = e.target.closest?.("[data-act]");
    const act = el?.dataset.act || "";
    if (!act.startsWith("review-")) return;
    e.preventDefault(); e.stopPropagation();
    const st = ensure(state), id = el.dataset.id || "";
    if (act === "review-open") { openReview(state, id); paint(); return; }
    if (act === "review-file") {
      st.sel = { section: el.dataset.section || "", path: el.dataset.path || "" };
      paint(); loadFile(state);
    } else if (act === "review-file-retry") { loadFile(state); paint(); }
    else if (act === "review-mode") {
      st.mode = id === "split" ? "split" : "unified";
      try { store()?.setItem(REVIEW_MODE_STORE, st.mode); } catch {}
      paint();
    } else if (act === "review-retry") reload();
    else if (act === "review-pick") { st.picking = true; paint(); }
    else if (act === "review-session") { Object.assign(st, blank(), { sessionId: id, mode: st.mode }); paint(); }
    else if (act === "review-uncommitted") { st.scope = "uncommitted"; reload(); }
  }, true);
  document.addEventListener("change", (e) => {
    if (!e.target.matches?.("[data-review-base]")) return;
    const st = ensure(state);
    st.base = String(e.target.value || "").slice(0, 200);
    st.sel = null;
    reload();
  });
}
