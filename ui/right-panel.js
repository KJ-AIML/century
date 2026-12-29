// Batch 2 · P1 right work panel shell (designs/batch-2/right-panel, frames 01, 02, 07a, 07b).
// The desk inspector grows into one panel with tabs: a pinned Details tab (today's Files, Steps,
// People and Card/Channel), tool tabs after it, a launcher (+) with Background tasks, an "N more"
// overflow menu and a 44 px strip when the panel is closed. Tabs are kept per workspace + task and
// keyed by tool + resource, so reopening a resource selects its tab. Layout never stops a job:
// closing a tab, collapsing the panel or resizing it only changes what is shown.
//
// Browser opens local pages externally after an explicit user action.
import { browserSurface, enterAddress } from "./local-pages.js";
// Side question reuses the existing Ask an agent flow (data-act="investigate").
import { L } from "./chat-th.js";
import { ago, esc, icon, sessionSignal, statusWords } from "./visuals.js";
import { cardTools, clampPane } from "./workbench.js";
import { terminalSurface } from "./terminal-tab.js";
import { reviewSurface } from "./review-diff.js";
import { closeFiles, fileView, browseFile, fileAlert, fileSurface, installFilePreview, reloadFile } from "./file-preview.js";
import { agentFace } from "./faces.js";
import { computerSurface, screenRows } from "./computer-screen.js";

export const PANEL_STORE = "century-right-panel-v1";
export const PANEL_FLAG = "century-flag-panel-tools";
/** Launcher tools in mockup order. Icons are visuals.js glyphs (no globe or review icon yet). */
export const PANEL_TOOLS = [
  { id: "review", glyph: "branch", label: "Review changes" },
  { id: "file", glyph: "file", label: "Open file" },
  { id: "terminal", glyph: "terminal", label: "Terminal" },
  { id: "browser", glyph: "monitor", label: "Browser" },
];
/** One tab per computer with a screen; the launcher lists those that are on by name. */
const COMPUTER = { id: "computer", glyph: "monitor", label: "Computer" };
const TOOL = Object.fromEntries([...PANEL_TOOLS, COMPUTER].map((t) => [t.id, t]));
/** Tools whose slice has shipped: enabled without the development flag. */
export const SHIPPED = new Set(["terminal", "review", "file", "browser", "computer"]);
export const toolReady = (s, tool) => toolsEnabled(s) || SHIPPED.has(tool);
const MAX_CTX = 40, MAX_TABS = 20;
/** Panel width at or under which every tab is an icon, launcher hints hide and Maximize goes (07a). */
export const NARROW_PANEL = 340;

const viewportWidth = () => (typeof innerWidth === "number" && innerWidth > 0 ? innerWidth : 1440);
const store = () => { try { return globalThis.localStorage || null; } catch { return null; } };

// ---------------------------------------------------------------- model

export const ctxKey = (s) => (s.workspaceId || "") + "/" + (s.taskId || "");
export const tabKey = (tool, resource = "") => tool + ":" + resource;
const blank = () => ({ tabs: [], active: "details" });
/** The panel of the open workspace + task (read only: never creates state while rendering). */
export function panelOf(s) {
  const p = s.rightPanel?.byCtx?.[ctxKey(s)];
  return p && Array.isArray(p.tabs) ? p : blank();
}
function ensure(s) {
  s.rightPanel ||= { byCtx: {}, flag: false };
  s.rightPanel.byCtx ||= {};
  const key = ctxKey(s);
  const p = s.rightPanel.byCtx[key];
  if (p && Array.isArray(p.tabs)) return p;
  return (s.rightPanel.byCtx[key] = blank());
}
export const toolsEnabled = (s) => s.rightPanel?.flag === true;
/** "details", "launcher" or the key of an open tool tab. */
export function activeSurface(s) {
  const p = panelOf(s);
  if (p.active === "launcher" || p.active === "details") return p.active;
  return p.tabs.some((t) => t.key === p.active) ? p.active : "details";
}
/** Select Details, the launcher or an open tab. Unknown keys fall back to Details. */
export function selectSurface(s, key) {
  const p = ensure(s);
  p.active = key === "launcher" || p.tabs.some((t) => t.key === key) ? key : "details";
  p.menu = false;
  return p.active;
}
/** Open a tool tab, or select it if this tool + resource is already open. Returns its key. */
export function openTool(s, tool, resource = "", title = "") {
  if (!TOOL[tool]) return "";
  const p = ensure(s), key = tabKey(tool, String(resource || ""));
  if (!p.tabs.some((t) => t.key === key)) {
    if (p.tabs.length >= MAX_TABS && !closeFiles(s, [p.tabs[0]], () => { openTool(s, tool, resource, title); savePanels(s); })) return p.active;
    p.tabs.push({ key, tool, resource: String(resource || ""), title: String(title || "") });
    if (p.tabs.length > MAX_TABS) p.tabs.splice(0, p.tabs.length - MAX_TABS);
  }
  p.active = key;
  p.menu = false;
  return key;
}
/** Close one tab; the one before it (or Details) becomes active if it was. */
export function closeTab(s, key) {
  const p = ensure(s), i = p.tabs.findIndex((t) => t.key === key);
  if (i < 0 || !closeFiles(s, [p.tabs[i]], () => { closeTab(s, key); savePanels(s); })) return p.active;
  p.tabs.splice(i, 1);
  if (p.active === key) p.active = p.tabs[i - 1]?.key || p.tabs[i]?.key || "details";
  p.menu = false;
  return p.active;
}
export function closeOtherTabs(s, key) {
  const p = ensure(s);
  if (!closeFiles(s, p.tabs.filter(t => t.key !== key), () => { closeOtherTabs(s, key); savePanels(s); })) return;
  p.tabs = p.tabs.filter((t) => t.key === key);
  p.active = p.tabs.length ? key : "details";
  p.menu = false;
}
/** Close every tool tab. Details stays. */
export function closeAllTabs(s) {
  const p = ensure(s);
  if (!closeFiles(s, p.tabs, () => { closeAllTabs(s); savePanels(s); })) return;
  p.tabs = [];
  p.active = "details";
  p.menu = false;
}
export const tabTitle = (tab) => tab.title || L(TOOL[tab.tool]?.label || "Tool");
let glyphCtx = null;
// A file tab whose file is gone shows a warning glyph (frame 08a).
export const tabGlyph = (tab) => (tab.tool === "file" && glyphCtx && fileAlert(glyphCtx, tab) ? "alert" : TOOL[tab.tool]?.glyph || "file");

/** Panel width the bar is laid out for: the user's width, else the CSS default (288 px). */
export function panelWidth(s, viewport = viewportWidth()) {
  const w = Number(s.paneSizes?.context);
  if (Number.isFinite(w) && w > 0) return clampPane("context", w, viewport);
  // No width of your own yet: 288 px for Details, 520 px for the launcher or a tool (conversation.css).
  return activeSurface(s) === "details" ? 288 : clampPane("context", 520, viewport);
}
/**
 * Which tabs fit in the bar (frame 02). The active tab shows its name (an icon when the panel is
 * narrow), the others are 32 px icons; the rest go to "N more". The active tab is always shown.
 */
export function tabLayout(tabs, active, width) {
  const narrow = width <= NARROW_PANEL;
  const named = tabs.some((t) => t.key === active) && !narrow;
  // padding 16 + Details 32 (named 84) + "+" 32 + "N more" 76 + Maximize/Close 64 (Close only when narrow).
  const fixed = 16 + (named || narrow ? 32 : 84) + 32 + 76 + (narrow ? 32 : 64);
  const room = Math.max(0, width - fixed - (named ? 176 : 0));
  let slots = Math.max(named ? 0 : 1, Math.floor(room / 34));
  const shown = [], more = [];
  for (const t of tabs) {
    if (t.key === active) shown.push(t);
    else if (slots > 0) { shown.push(t); slots--; }
    else more.push(t);
  }
  // Keep the bar in tab order; when everything fits there is no menu.
  return { shown, more, narrow };
}

// ---------------------------------------------------------------- persistence

const clean = (v, max = 400) => (typeof v === "string" ? v.slice(0, max) : "");
/** Tabs per workspace + task from localStorage, validated (a bad entry is dropped). */
export function loadPanels(raw) {
  let data;
  try { data = JSON.parse(raw || "{}"); } catch { return {}; }
  const out = {};
  if (!data || typeof data !== "object" || Array.isArray(data)) return out;
  for (const [key, p] of Object.entries(data).slice(-MAX_CTX)) {
    if (!p || typeof p !== "object" || !Array.isArray(p.tabs)) continue;
    const tabs = p.tabs.filter((t) => t && TOOL[t.tool]).slice(-MAX_TABS).map((t) => {
      const resource = clean(t.resource);
      return { key: tabKey(t.tool, resource), tool: t.tool, resource, title: clean(t.title, 200) };
    });
    const active = typeof p.active === "string" && (p.active === "launcher" || tabs.some((t) => t.key === p.active)) ? p.active : "details";
    out[clean(key)] = { tabs, active };
  }
  return out;
}
function persistedTabs(p) {
  const tabs = p.tabs.filter(t => t.tool !== "file" || !/(^|[\\/])\.env(?:\.|$)/i.test(t.resource));
  return { tabs, active: p.active === "launcher" || tabs.some(t => t.key === p.active) ? p.active : "details" };
}
export function savePanels(s) {
  const byCtx = s.rightPanel?.byCtx || {};
  const keep = Object.entries(byCtx).filter(([, p]) => p.tabs.length || p.active !== "details").slice(-MAX_CTX);
  try { store()?.setItem(PANEL_STORE, JSON.stringify(Object.fromEntries(keep.map(([k, p]) => [k, persistedTabs(p)])))); } catch {}
}

// ---------------------------------------------------------------- render

const tipAttr = (text) => ' title="' + esc(text) + '" aria-label="' + esc(text) + '"';
function iconButton(act, id, glyph, label, extra = "", cls = "icon-button panel-icon") {
  return '<button type="button" class="' + cls + '" data-act="' + act + '"' + (id ? ' data-id="' + esc(id) + '"' : "") + tipAttr(label) + " " + extra + ">" + icon(glyph, 15) + "</button>";
}

/** The tab bar: pinned Details, tool tabs, "N more", "+", then Maximize and Close (frames 01, 02). */
export function panelBar(s) {
  const p = panelOf(s), active = activeSurface(s), width = panelWidth(s);
  const { shown, more, narrow } = tabLayout(p.tabs, active, width);
  const toolOn = active !== "details" && active !== "launcher";
  // Details keeps its name while it is shown; it is an icon beside a tool tab or the narrow launcher (07a).
  const details = '<button type="button" class="panel-tab is-pinned' + (toolOn || (narrow && active !== "details") ? " is-icon" : "") + '" data-act="panel-tab" data-id="details" aria-pressed="' + (active === "details") + '" title="' + esc(L("Details")) + '">' +
    icon("panel", 15) + '<span class="panel-tab-name">' + esc(L("Details")) + "</span></button>";
  const tabs = shown.map((t) => {
    const on = t.key === active, title = tabTitle(t);
    return '<span class="panel-tab-wrap' + (on ? " is-active" : "") + '"><button type="button" class="panel-tab' + (t.tool === "file" && fileView(s, t)?.dirty ? " fp-dirty" : "") + (on && !narrow ? "" : " is-icon") + '" data-act="panel-tab" data-id="' + esc(t.key) + '" aria-pressed="' + on + '" title="' + esc(title) + '">' +
      icon(tabGlyph(t), 15) + '<span class="panel-tab-name">' + esc(title) + "</span></button>" +
      (on ? iconButton("panel-close", t.key, "x", L("Close") + " " + title, "", "icon-button panel-tab-close") : "") + "</span>";
  }).join("");
  const menu = more.length ? '<span class="panel-more-wrap"><button type="button" class="panel-more" data-act="panel-more" aria-haspopup="menu" aria-expanded="' + Boolean(p.menu) + '">' +
    esc(more.length + " " + L("more")) + icon("down", 13) + "</button>" +
    (p.menu ? '<div class="panel-menu" role="menu" aria-label="' + esc(L("More tabs")) + '">' +
      more.map((t) => '<button type="button" role="menuitem" class="sm-item panel-menu-item" data-act="panel-tab" data-id="' + esc(t.key) + '">' + icon(tabGlyph(t), 14) + '<span class="sm-label">' + esc(tabTitle(t)) + "</span></button>").join("") +
      '<div class="panel-menu-sep" role="separator"></div>' +
      (toolOn ? '<button type="button" role="menuitem" class="sm-item panel-menu-item" data-act="panel-close-others" data-id="' + esc(active) + '"><span class="sm-label">' + esc(L("Close other tabs")) + "</span></button>" : "") +
      '<button type="button" role="menuitem" class="sm-item panel-menu-item" data-act="panel-close-all"><span class="sm-label">' + esc(L("Close all tabs")) + "</span><small>" + esc(L("Details stays")) + "</small></button>" +
      "</div>" : "") + "</span>" : "";
  const add = '<button type="button" class="icon-button panel-icon panel-add" data-act="panel-tab" data-id="launcher" aria-pressed="' + (active === "launcher") + '"' + tipAttr(L("Open a tool")) + ">" + icon("plus", 15) + "</button>";
  const maxed = width >= clampPane("context", 1e6, viewportWidth()) - 1;
  const end = '<span class="panel-bar-end">' + (narrow ? "" : iconButton("panel-max", "", maxed ? "restore" : "maximize", maxed ? L("Restore panel width") : L("Maximize panel"), 'aria-pressed="' + maxed + '"', "icon-button panel-icon panel-max")) +
    iconButton("desk-inspector", "", "x", L("Hide details"), 'aria-expanded="true"', "icon-button panel-icon conv-close") + "</span>";
  return '<nav class="panel-bar" aria-label="' + esc(L("Work panel tabs")) + '">' + details + tabs + menu + add + end + "</nav>";
}

const ORDER = { working: 0, needsYou: 1, done: 2, ready: 3, offline: 4 };
const PILL = { working: "Working", needsYou: "Needs you", done: "Done", ready: "Ready", offline: "Offline" };
/**
 * Background tasks (frame 01): what every agent on this card or channel is doing, from the live
 * session status and the requests waiting on you. Rows open the request or the session.
 */
export function backgroundTasks(members = [], local = [], active = new Map()) {
  const rows = [];
  const listed = new Set();
  for (const item of local) {
    const who = item.session;
    if (who) listed.add(who.id);
    const kind = item.kind;
    const act = kind === "prompt" ? "jump-question" : kind === "approval" ? "request" : kind === "terminal" ? "open-session-terminal" : "input";
    rows.push({ state: "needsYou", title: item.row?.label || L("Needs you"), who: who?.name || "", provider: who?.provider || "",
      sub: [who?.name, item.row?.createdAt ? L("waiting") + " " + ago(item.row.createdAt) : ""].filter(Boolean).join(" · "),
      act, id: kind === "prompt" ? item.row?.questionId || "" : item.row?.id || "" });
  }
  for (const person of members) {
    if (listed.has(person.id)) continue;
    const sig = sessionSignal(person, active.get(person.id));
    let state = sig.state === "starting" ? "working" : sig.state;
    if (state === "ready" && person.status === "review") state = "done";
    rows.push({ state, title: statusWords(sig), who: person.name, provider: person.provider,
      sub: [person.name, person.updatedAt ? ago(person.updatedAt) : ""].filter(Boolean).join(" · "), act: "session", id: person.id });
  }
  return rows.sort((a, b) => (ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9));
}

/** Launcher (+): search, the five tools, Background tasks (frames 01 and 07a). */
export function launcher(s, t, { channel = null, members = [], local = [], active = new Map() } = {}) {
  const q = String(s.rightPanel?.query || "").trim().toLowerCase();
  const place = channel ? "# " + (channel.name || "") : L("this card");
  const hints = {
    review: L(channel ? "This channel's branch vs main" : "This card's branch vs main"),
    file: L("Files in this folder"),
    terminal: L(channel ? "This channel's folder" : "This card's folder"),
    browser: L("Opens in your browser"),
  };
  const match = (label) => !q || label.toLowerCase().includes(q);
  const rows = PANEL_TOOLS.filter((tool) => match(L(tool.label)) || (tool.id === "browser" && /^https?:\/\//.test(q))).map((tool) =>
    '<button type="button" class="launch-row" data-act="panel-open" data-id="' + tool.id + '"' + (toolReady(s, tool.id) ? "" : ' disabled aria-disabled="true"') + ">" +
    icon(tool.glyph, 15) + '<span class="launch-label">' + esc(L(tool.label)) + '</span><small class="launch-hint">' + esc(toolReady(s, tool.id) ? hints[tool.id] : L("Coming soon")) + "</small></button>").join("");
  const machines = screenRows(s).filter((c) => match(c.name)).map((c) => '<button type="button" class="launch-row" data-act="panel-open" data-id="computer" data-name="' + esc(c.name) + '">' +
    icon(COMPUTER.glyph, 15) + '<span class="launch-label">' + esc(c.name) + '</span><small class="launch-hint">' + esc(c.hint) + "</small></button>").join("");
  const askLabel = L("Side question");
  const side = match(askLabel) ? '<button type="button" class="launch-row" data-act="investigate" data-id="' + esc(t.id) + '"' + (members.length ? "" : ' disabled aria-disabled="true"') + ' title="' + esc(L("Ask an agent")) + '">' +
    icon("ask", 15) + '<span class="launch-label">' + esc(askLabel) + '</span><small class="launch-hint">' +
    esc(members.length ? L("Not posted to") + " " + place : L("Add an agent first")) + "</small></button>" : "";
  const tasks = backgroundTasks(members, local, active).filter((row) => !q || (row.title + " " + row.sub).toLowerCase().includes(q));
  const list = tasks.map((row) => '<button type="button" class="bg-task" data-act="' + row.act + '"' + (row.id ? ' data-id="' + esc(row.id) + '"' : "") + ' data-state="' + row.state + '">' +
    agentFace({ name: row.who, provider: row.provider }, "tiny") + '<span class="bg-task-text"><strong>' + esc(row.title) + "</strong><small>" + esc(row.sub) + "</small></span>" +
    '<span class="bg-pill" data-state="' + row.state + '">' + esc(L(PILL[row.state] || "Offline")) + "</span></button>").join("");
  return '<div class="panel-launcher">' +
    '<label class="panel-search">' + icon("search", 14) + '<input type="search" data-panel-search autocomplete="off" spellcheck="false" maxlength="300" value="' + esc(s.rightPanel?.query || "") + '" placeholder="' + esc(L("Search files or enter a local URL")) + '" aria-label="' + esc(L("Search tools and background tasks")) + '"></label>' +
    '<div class="launch-list">' + rows + machines + side + (rows || machines || side ? "" : '<p class="wb-empty">' + esc(L("No matching tools.")) + "</p>") + "</div>" +
    '<section class="bg-tasks" aria-label="' + esc(L("Background tasks")) + '"><h3><span class="bg-title">' + esc(L("Background tasks")) + '</span> <span class="count">' + tasks.length + "</span>" +
    '<small class="bg-scope">' + esc(L("All agents on") + " " + place) + "</small></h3>" +
    (list || '<p class="wb-empty">' + esc(L(members.length ? "Nothing running." : "No agents yet.")) + "</p>") +
    '<button type="button" class="text-button bg-all" data-act="nav" data-view="sessions">' + esc(L("See all in Sessions")) + icon("right", 12) + "</button></section></div>";
}

/** A P1 tool tab: a placeholder until its slice ships (only reachable with the dev flag). */
export function toolSurface(tab) {
  const title = tabTitle(tab);
  return '<div class="panel-tool" data-tool="' + esc(tab.tool) + '"><div class="panel-soon">' + icon(tabGlyph(tab), 22) +
    "<h3>" + esc(title) + "</h3><p>" + esc(L("Coming soon. Closing this tab or the panel never stops a job.")) + "</p></div></div>";
}

/** A tab's body: each shipped tool renders from its own module, the rest are placeholders. */
function toolBody(s, t, tab, { members = [] } = {}) {
  if (tab.tool === "browser") return browserSurface(s);
  if (tab.tool === "computer") return computerSurface(s, tab);
  if (tab.tool === "terminal") return terminalSurface(s, t, tab, { members });
  if (tab.tool === "review") return reviewSurface(s, tab, { members });
  if (tab.tool === "file") return fileSurface(s, tab, { linked: cardTools(s).files.some((f) => f.path === tab.resource && f.exists) });
  return toolSurface(tab);
}

/**
 * The whole panel. `details` is the Details tab body (views.js: Files, Steps, People, Card).
 * Closed: a hidden panel (so Details stays in the DOM) plus the 44 px strip (frame 07b).
 */
export function rightPanel(s, t, { open = true, strip = true, label = "", details = "", channel = null, members = [], local = [], active = new Map() } = {}) {
  const p = panelOf(s), surface = activeSurface(s);
  const tab = p.tabs.find((x) => x.key === surface);
  glyphCtx = s;
  const kind = surface === "details" || surface === "launcher" ? surface : "tool";
  const panel = '<aside class="desk-inspector work-panel" data-surface="' + kind + '" aria-label="' + esc(label) + '"' + (open ? "" : " hidden") + ">" +
    panelBar(s) +
    '<div class="panel-details"' + (kind === "details" ? "" : " hidden") + ">" + details + "</div>" +
    (open && kind === "launcher" ? launcher(s, t, { channel, members, local, active }) : "") +
    (open && tab ? toolBody(s, t, tab, { members }) : "") + "</aside>";
  if (open || !strip) return panel;
  const icons = p.tabs.map((x) => iconButton("panel-tab", x.key, tabGlyph(x), tabTitle(x), "", "icon-button panel-icon strip-tab")).join("");
  return panel + '<aside class="panel-strip" aria-label="' + esc(L("Work panel, closed")) + '">' +
    iconButton("desk-inspector", "", "panel", L("Show details"), 'aria-expanded="false"', "icon-button panel-icon strip-toggle") + icons +
    iconButton("panel-tab", "launcher", "plus", L("Open a tool"), "", "icon-button panel-icon strip-add") + "</aside>";
}

// ---------------------------------------------------------------- behaviour (app.js)

/** Panel clicks, the overflow menu, launcher search, Maximize and Esc-to-opener. */
export function installRightPanel({ state, paint, saveView = () => {}, closeMembers = () => {}, invoke = null }) {
  state.rightPanel = { byCtx: loadPanels(store()?.getItem(PANEL_STORE)), flag: store()?.getItem(PANEL_FLAG) === "on", query: "" };
  installFilePreview({ state, invoke, paint });
  let opener = "", lastCtx = "";
  const inPanel = (el) => Boolean(el?.closest?.("#sheet .work-panel"));
  const selectorFor = (el) => {
    if (!el || inPanel(el)) return "";
    if (el.id) return "#" + CSS.escape(el.id);
    const act = el.dataset.act;
    if (!act) return "";
    const scope = el.closest(".conv-head") ? "#sheet .conv-head " : el.closest(".panel-strip") ? "#sheet .panel-strip " : el.closest("#sheet") ? "#sheet " : "";
    return scope + '[data-act="' + CSS.escape(act) + '"]' + (el.dataset.id ? '[data-id="' + CSS.escape(el.dataset.id) + '"]' : "") +
      (el.dataset.file ? '[data-file="' + CSS.escape(el.dataset.file) + '"]' : "");
  };
  const focusIn = (sel) => requestAnimationFrame(() => document.querySelector("#sheet .work-panel " + sel)?.focus({ preventScroll: true }));
  const commit = (focusSel = "") => { savePanels(state); paint(); if (focusSel) focusIn(focusSel); };
  const activeTabSel = () => '.panel-bar [data-act="panel-tab"][aria-pressed="true"]';
  const open = (from) => {
    if (!state.inspectorOpen) { opener = selectorFor(from) || opener; state.inspectorOpen = true; closeMembers(); }
  };

  document.addEventListener("click", (e) => {
    const el = e.target.closest?.("[data-act]");
    const p = state.rightPanel.byCtx[ctxKey(state)];
    // A click anywhere outside the open "N more" menu closes it.
    if (p?.menu && !e.target.closest?.(".panel-more-wrap")) { p.menu = false; if (!el) paint(); }
    if (!el) return;
    const act = el.dataset.act, id = el.dataset.id || "";
    if (lastCtx !== ctxKey(state)) { lastCtx = ctxKey(state); opener = ""; }
    // Existing ways into Details (Files, Steps, Card tools, a post's files) show the Details tab.
    if (["desk-tab", "open-steps", "desk-files", "open-post-files"].includes(act)) {
      if (!inPanel(el)) opener = selectorFor(el) || opener;
      selectSurface(state, "details"); savePanels(state);
      return;
    }
    if (act === "desk-inspector") { if (!state.inspectorOpen) opener = selectorFor(el) || opener; return; }
    if (act === "panel-attachment" || act === "panel-located") {
      const post = state.threadFor === state.taskId && state.thread.find(m => !m.deleted && m.id === id);
      const located = act === "panel-located";
      const att = located ? null : post?.attachments?.find(f => f.id === el.dataset.file);
      if (located && (el.dataset.task !== state.taskId || !el.dataset.file)) return;
      if (located && !post) {
        if (!inPanel(el) && invoke) {
          e.preventDefault(); e.stopPropagation();
          Promise.resolve(invoke("file.openLocated", { taskId: el.dataset.task, messageId: id, path: el.dataset.file })).catch(() => {});
        }
        return;
      }
      if (!located && !att) {
        // A card from a thread that is no longer loaded: fall back to the default app.
        if (!inPanel(el) && invoke && el.dataset.task && el.dataset.file) {
          e.preventDefault(); e.stopPropagation();
          Promise.resolve(invoke("attachment.open", { taskId: el.dataset.task, id: el.dataset.file })).catch(() => {});
        }
        return;
      }
      e.preventDefault(); e.stopPropagation();
      if (!inPanel(el)) {
        opener = selectorFor(el) || opener;
        if (!state.inspectorOpen) { state.inspectorOpen = true; closeMembers(); }
      }
      const resource = (located ? "located:" : "attachment:") + id + ":" + el.dataset.file;
      reloadFile(state, resource);
      openTool(state, "file", resource, located ? el.dataset.name : att.name);
      commit(activeTabSel());
      return;
    }
    // P3: a file in the Details tab's Files list opens as a file tab (references keep their notes).
    if (act === "preview-file" && inPanel(el) && cardTools(state).files.some((f) => f.path === id && f.exists)) {
      e.preventDefault(); e.stopPropagation();
      reloadFile(state, id); openTool(state, "file", id, id.split("/").pop()); commit(activeTabSel());
      return;
    }
    if (!act.startsWith("panel-")) return;
    e.preventDefault(); e.stopPropagation();
    if (act === "panel-tab") {
      open(el); selectSurface(state, id);
      commit(id === "launcher" ? "[data-panel-search]" : activeTabSel());
    } else if (act === "panel-open" && id === "file") {
      // Open file: the local picker. Browsing never attaches or shares the file.
      open(el); state.rightPanel.query = "";
      browseFile(state).then((f) => { if (f) { openTool(state, "file", f.path, f.title); commit(activeTabSel()); } else paint(); })
        .catch(() => paint());
    } else if (act === "panel-open") {
      if (!id || !toolReady(state, id)) return;
      if (id === "browser" && /^https?:\/\//i.test(state.rightPanel.query.trim())) enterAddress(state,state.rightPanel.query.trim());
      open(el); openTool(state, id, el.dataset.name, el.dataset.name); state.rightPanel.query = "";
      commit(activeTabSel());
    } else if (act === "panel-close") {
      closeTab(state, id); commit(activeTabSel());
    } else if (act === "panel-close-others") {
      closeOtherTabs(state, id); commit(activeTabSel());
    } else if (act === "panel-close-all") {
      closeAllTabs(state); commit(activeTabSel());
    } else if (act === "panel-more") {
      const pp = ensure(state); pp.menu = !pp.menu; paint();
      if (pp.menu) focusIn(".panel-menu [role=menuitem]");
    } else if (act === "panel-max") {
      const max = clampPane("context", 1e6), now = panelWidth(state);
      const pp = ensure(state);
      let next;
      if (now >= max - 1) next = clampPane("context", state.rightPanel.restore || 288);
      else { state.rightPanel.restore = now; next = max; }
      state.paneSizes ||= {};
      state.paneSizes.context = next;
      state.layoutPreset = "custom";
      document.documentElement.style.setProperty("--user-context", next + "px");
      saveView(); pp.menu = false; paint(); focusIn(".panel-max");
    }
  }, true);

  document.addEventListener("input", (e) => {
    if (!e.target.matches?.("[data-panel-search]")) return;
    state.rightPanel.query = e.target.value;
    paint();
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.matches?.("[data-panel-search]") && e.key === "Enter") {
      const rows = [...document.querySelectorAll("#sheet .panel-launcher .launch-row:not([disabled])")];
      if (rows.length === 1) { e.preventDefault(); rows[0].click(); }
      return;
    }
    if (e.key !== "Escape" || e.defaultPrevented || !inPanel(e.target) || document.querySelector("#modal[open]")) return;
    e.preventDefault(); e.stopPropagation();
    const p = state.rightPanel.byCtx[ctxKey(state)];
    if (p?.menu) { p.menu = false; paint(); focusIn(".panel-more"); return; }
    // Narrow windows overlay the thread with the panel: Esc folds it to the strip as well.
    if (matchMedia("(max-width: 900px)").matches) { state.inspectorOpen = false; paint(); }
    const back = (opener && document.querySelector(opener)) || document.querySelector("#sheet .desk-context-toggle");
    (back && back.offsetParent !== null ? back : document.querySelector("#sheet .desk-context-toggle"))?.focus({ preventScroll: true });
  }, true);
  return { get opener() { return opener; } };
}
