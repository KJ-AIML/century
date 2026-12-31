// Each card owns a resident screen. Only the visible screen reads from its PTY.
//
// Rework R9: the dock is no longer a modal window. The same #terminal-dock <dialog> (opened with
// show(), so it never makes the app inert) lives in the main column (.frame, outside #page so a
// repaint never touches it) and is placed by the app after every paint:
//   view  : the Terminal view, filling the main column (sidebar row "Terminal");
//   panel : the bottom panel under a task conversation (⌃` / Ctrl `), the composer stays above it;
//   right : Batch 2 P2, docked over the Terminal tab's slot in the right work panel.
// Every terminal.* call, the read loop, input, resize and fit are unchanged: moving between places
// moves this one dialog, so a terminal keeps its xterm, input queue, read cursor and native ID.
import { appZoom } from "./app-size.js";
import { icon } from "./visuals.js";
import { T, chatTh } from "./chat-th.js";
import {
  QUICK_LAUNCHERS, boardCommands, isAgentTab, isRunTab, terminalMode, panelHeight, terminalStatus,
  terminalPhase, endLabel, exitNote, signalNote,
} from "./terminal-view.js";

const terminals = new Map();
let selected, dock, quickBar, tabStrip, screens, caption, status, end, cancelEnd, restart, expand, hide, exitBar, exitText;
let confirming = false;
let latestSignals = {};
let panelOpen = false;
let place$ = { view: "", taskId: "" };
let readingObserved = null, readingObserver = null;
// Batch 2 P2: the terminal key the right panel's Terminal tab asks for ("" when that tab is not
// showing), the key that gave the dock to another terminal until the tab asks again, and the slot.
let rightKey = "", yielded = "";
let slotObserved = null, slotObserver = null, frameTick = 0;
const SLOT = "#sheet[open] .work-panel:not([hidden]) [data-term-slot]", NEEDS_SLOT = "#page .ny-pane [data-term-slot]";

const IS_WIN = typeof navigator !== "undefined" && /Win/i.test(navigator.platform || navigator.userAgent || "");
const QUICK_BOARD_CMDS = boardCommands(IS_WIN);

// The app tells the terminal where it is and how to move (app.js configureTerminal). Without an
// app (a bare page), the dock shows as the view and Minimize hides it.
let host = {
  inTask: () => false,
  openView: () => { place$ = { ...place$, view: "terminal" }; place(); },
  leaveView: () => { place$ = { ...place$, view: "" }; place(); },
  openForTask: () => {},
  changed: () => {},
};

const EXPAND = '<svg class="glyph" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const INFO = '<svg class="glyph terminal-exit-info" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></svg>';
const PANEL = '<svg class="glyph" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 14h18"/></svg>';

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(label, action) {
  const node = element("button", "terminal-control", label);
  node.type = "button";
  node.dataset.terminalAction = action;
  return node;
}

function iconButton(action, svg, label) {
  const node = button("", action);
  node.classList.add("terminal-icon");
  node.innerHTML = svg;
  node.title = label;
  node.setAttribute("aria-label", label);
  return node;
}

function quickPill(item, logo) {
  const pill = element("button", "terminal-quick-pill" + (logo ? "" : " board-cmd"));
  pill.type = "button";
  pill.dataset.quickLaunch = item.id;
  pill.dataset.quickCmd = item.cmd;
  say(() => { pill.title = item.title; });
  if (logo) {
    const img = element("img", "terminal-quick-logo");
    img.src = item.logo;
    img.alt = "";
    img.width = 14;
    img.height = 14;
    // The command is what runs, so the pill shows it (agy, claude, …); the name stays for screen readers.
    pill.setAttribute("aria-label", item.label + " (" + item.cmd + ")");
    pill.append(img, element("span", "", item.cmd));
  } else say(() => { pill.textContent = item.label; });
  pill.addEventListener("click", () => {
    if (!selected || !selected.id || selected.exited || selected.closing) return;
    sendKeys(selected, item.cmd + "\r");
    selected.xterm.focus();
  });
  return pill;
}

function frameEl() {
  return document.querySelector("#app-shell > .frame") || document.querySelector(".frame");
}

// The dock is built once, so its words are kept as setters and written again when the language changes.
const dockWords = [];
let dockThai = null;
const say = (write) => { dockWords.push(write); write(); };
const sayLabel = (node, words) => say(() => { node.title = words(); node.setAttribute("aria-label", words()); });
function refreshWords() {
  if (dockThai === chatTh()) return;
  dockThai = chatTh();
  for (const write of dockWords) write();
  controls();
}

function createDock() {
  if (dock) return;
  dockThai = chatTh();
  dock = element("dialog", "terminal-dock");
  dock.id = "terminal-dock";
  dock.setAttribute("aria-labelledby", "terminal-heading");
  const header = element("header", "terminal-header");
  const name = element("strong", "sr-only");
  say(() => { name.textContent = T("Terminal", "เทอร์มินัล"); });
  name.id = "terminal-heading";
  caption = element("span", "terminal-context sr-only");
  tabStrip = element("div", "terminal-tabs");
  tabStrip.setAttribute("role", "tablist");
  say(() => tabStrip.setAttribute("aria-label", T("Task terminals", "เทอร์มินัลของงาน")));
  // New shell in the current project: the app's own workspace-terminal action (document click delegation).
  const add = element("button", "terminal-icon terminal-new");
  add.type = "button";
  add.dataset.act = "workspace-terminal";
  sayLabel(add, () => T("New shell in this project", "เปิดเชลล์ใหม่ในโปรเจกต์นี้"));
  add.innerHTML = icon("plus", 15);
  const actions = element("div", "terminal-actions");
  status = element("span", "terminal-status");
  status.setAttribute("role", "status");
  cancelEnd = button("", "cancel-end");
  say(() => { cancelEnd.textContent = T("Cancel", "ยกเลิก"); });
  end = button(T("End shell", "จบเชลล์"), "end");
  end.classList.add("terminal-end");
  expand = iconButton("expand", EXPAND, "");
  sayLabel(expand, () => T("Open in the Terminal view", "เปิดในหน้าเทอร์มินัล"));
  hide = iconButton("minimize", PANEL, "");
  sayLabel(hide, hideWords);
  actions.append(status, cancelEnd, end, expand, hide);
  header.append(name, caption, tabStrip, add, actions);
  quickBar = element("div", "terminal-quick-bar");
  quickBar.setAttribute("role", "toolbar");
  say(() => quickBar.setAttribute("aria-label", T("Quick launch AI tools and Century board commands", "เปิดเครื่องมือ AI และคำสั่งบอร์ดของ Century")));
  const quickLabel = (words) => {
    const node = element("span", "terminal-quick-label");
    say(() => { node.textContent = words(); });
    return node;
  };
  quickBar.append(quickLabel(() => T("Quick launch", "เปิดเร็ว")));
  for (const item of QUICK_LAUNCHERS) quickBar.append(quickPill(item, true));
  const sep = element("span", "terminal-quick-sep");
  sep.setAttribute("aria-hidden", "true");
  quickBar.append(sep, quickLabel(() => T("Board", "บอร์ด")));
  for (const item of QUICK_BOARD_CMDS) quickBar.append(quickPill(item, false));
  screens = element("div", "terminal-screens");
  exitBar = element("div", "terminal-exit");
  exitBar.hidden = true;
  exitText = element("span", "terminal-exit-text");
  restart = button("", "restart");
  restart.classList.add("terminal-restart");
  say(() => { restart.innerHTML = icon("play", 13) + "<span>" + T("Start new shell", "เริ่มเชลล์ใหม่") + "</span>"; });
  exitBar.insertAdjacentHTML("afterbegin", INFO + icon("alert", 14));
  exitBar.append(exitText, restart);
  dock.append(header, quickBar, screens, exitBar);
  (frameEl() || document.body).append(dock);
  hide.addEventListener("click", minimize);
  expand.addEventListener("click", () => host.openView());
  cancelEnd.addEventListener("click", () => { confirming = false; controls(); });
  end.addEventListener("click", () => {
    if (!selected || selected.closing) return;
    void closeTab(selected);
  });
  restart.addEventListener("click", async () => {
    const old = selected;
    if (old && await closeTab(old)) void openTaskTerminal(old.options);
  });
  dock.addEventListener("keydown", event => {
    // Esc outside the terminal text hides it, as the dock's Esc did; inside xterm it reaches the shell.
    if (event.key === "Escape" && !event.target.closest?.(".xterm")) { event.preventDefault(); minimize(); }
    event.stopPropagation();
  });
  dock.addEventListener("close", () => {
    if (dock.open) return;
    confirming = false;
    clearTimeout(selected?.timer);
    controls();
  });
  new ResizeObserver(() => fitScreen(selected)).observe(screens);
  const frame = frameEl();
  if (frame) new ResizeObserver(() => measure()).observe(frame);
  readingObserver = new ResizeObserver(() => measure());
  slotObserver = new ResizeObserver(() => tick());
  new MutationObserver(() => {
    for (const row of terminals.values()) row.xterm.options.theme = colors();
  }).observe(document.documentElement, {attributes:true, attributeFilter:["data-theme", "data-accent-color", "data-contrast-mode"]});
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && dock.open && selected) scheduleRead(selected, 0);
  });
}

// ⌃` / Ctrl ` toggles the panel in a task (IA.md §3). Capture phase, so it works with focus in xterm.
if (typeof window !== "undefined") window.addEventListener("keydown", event => {
  if (!event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || (event.code !== "Backquote" && event.key !== "`")) return;
  const inPanel = dock?.open && dock.dataset.mode === "panel";
  if (!inPanel && !host.inTask()) return;
  event.preventDefault();
  event.stopPropagation();
  toggleTerminalPanel();
}, true);

/** ⌃`: hide the panel, show it again, or open this task's terminal when none is open. */
export function toggleTerminalPanel() {
  if (dock?.open && dock.dataset.mode === "panel") { minimize(); return; }
  if (!host.inTask()) return;
  const own = terminals.get(place$.taskId);
  const row = own || selected || terminals.values().next().value;
  if (row) show(row);
  else host.openForTask();
}

function minimize() {
  if (!dock) return;
  // Docked in the right panel: Esc leaves the terminal for the panel's tab bar; nothing closes.
  if (dock.dataset.mode === "right") { focusAway(); return; }
  if (dock.dataset.mode === "panel") {
    panelOpen = false;
    place();
    (document.getElementById("message") || document.getElementById("desk-title"))?.focus({preventScroll:true});
  } else host.leaveView();
}

function colors() {
  const style = getComputedStyle(document.documentElement);
  const color = name => style.getPropertyValue("--" + name).trim();
  const theme = {background:color("term-bg"), foreground:color("term-fg"), cursor:color("term-cursor"),
    cursorAccent:color("term-bg"), selectionBackground:color("term-selection")};
  for (const name of ["black", "red", "green", "yellow", "blue", "white", "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightWhite"]) {
    const value = color("term-" + name.replace(/[A-Z]/, c => "-" + c.toLowerCase()));
    if (value) theme[name] = value;
  }
  return theme;
}

function tabSignal(taskId) {
  const sig = latestSignals?.[taskId];
  if (!sig) return "";
  if (sig.state === "attention") return "attention";
  if (sig.unread) return "unread";
  if (sig.state === "working") return "working";
  return "";
}

/** What the sidebar Terminal row shows: open terminals and the strongest signal among them. */
export function terminalOverview() {
  let signal = "";
  for (const item of terminals.values()) {
    const sig = tabSignal(item.options.taskId);
    if (sig === "attention") { signal = "attention"; break; }
    if (sig === "unread" && signal !== "unread") signal = "unread";
    else if (sig === "working" && !signal) signal = "working";
  }
  return { count: terminals.size, signal, open: Boolean(dock?.open), mode: dock?.open ? dock.dataset.mode || "" : "" };
}

/** Show the selected terminal (Terminal view, or the panel in a task). False when none is open. */
export function showTerminalDock() {
  const row = selected || terminals.values().next().value;
  if (!row) return false;
  show(row);
  return true;
}

/** The app hooks: inTask(), openView(), leaveView(), openForTask(), changed() (repaint after the last tab closes). */
export function configureTerminal(hooks) {
  host = {...host, ...hooks};
}

/**
 * Called by the app after every paint with the current view and task, and `right`: the terminal key
 * of the right panel's Terminal tab when that tab is showing (its [data-term-slot]), else "".
 */
export function placeTerminal(next) {
  place$ = {view: next?.view || "", taskId: next?.taskId || ""};
  const key = next?.right || "";
  if (key !== rightKey) { rightKey = key; yielded = ""; }
  place();
}

const hideWords = () => (dock?.dataset.mode === "panel" ? T("Close panel (Esc)", "ปิดแผง (Esc)") : T("Hide terminal (Esc)", "ซ่อนเทอร์มินัล (Esc)"));
function place() {
  if (!dock) return;
  refreshWords();
  const docked = rightKey && rightKey !== yielded ? terminals.get(rightKey) : null;
  const mode = terminalMode({...place$, panelOpen, count: terminals.size, right: Boolean(docked)});
  const frame = dock.parentElement;
  if (frame?.classList.contains("frame")) {
    if (mode) frame.dataset.term = mode;
    else delete frame.dataset.term;
  }
  if (!mode) {
    hideDock();
    return;
  }
  // Docking in the right tab takes the terminal out of the bottom panel (one placement at a time).
  let switched = false;
  if (mode === "right") {
    panelOpen = false;
    if (selected !== docked) { select(docked); switched = true; }
  }
  if (dock.dataset.mode !== mode) {
    // Moving the dialog never keeps keyboard focus in a placement the user did not pick.
    if (dock.open && dock.contains(document.activeElement)) focusAway();
    dock.dataset.mode = mode;
    hide.innerHTML = mode === "panel" ? icon("x", 15) : PANEL;
    hide.title = hideWords();
    hide.setAttribute("aria-label", hideWords());
  }
  measure();
  const opening = !dock.open;
  if (opening) {
    // show() focuses the dialog's first control; a repaint that docks the terminal keeps focus where it was.
    const before = document.activeElement;
    dock.show();
    if (mode === "right" && before && before !== document.body && !dock.contains(before) && before.isConnected) before.focus({preventScroll:true});
  }
  const row = selected;
  if (!row) return;
  if (!row.xterm.element) row.xterm.open(row.host);
  fitScreen(row);
  if (opening || switched) { controls(); scheduleRead(row, 0); }
}

// Hide the dialog (the job keeps running; reading stops until it shows again, from the saved cursor).
function hideDock() {
  const had = dock.open && dock.contains(document.activeElement);
  if (dock.open) dock.close();
  if (had) focusAway();
}

// Focus leaves the terminal: the right panel's active tab, else the composer, else the task title.
function focusAway() {
  const to = document.querySelector('#sheet[open] .work-panel:not([hidden]) .panel-bar [data-act="panel-tab"][aria-pressed="true"]') ||
    (place$.view === "inbox" ? document.querySelector("#page .ny-acts .is-primary") : null) ||
    document.getElementById("message") || document.getElementById("desk-title");
  to?.focus({preventScroll:true});
}

// Right tab geometry: the dialog covers the tab's empty content slot (tab bar, splitter and the
// tab's own chips and keys stay exposed). The slot is observed; work is coalesced per frame.
function measureRight() {
  const frame = dock?.parentElement;
  const slot = document.querySelector(place$.view === "inbox" ? NEEDS_SLOT : SLOT);
  if (slot !== slotObserved) {
    if (slotObserved) slotObserver.unobserve(slotObserved);
    if (slot) slotObserver.observe(slot);
    slotObserved = slot;
  }
  if (!slot || !frame) return false;
  const f = frame.getBoundingClientRect(), r = slot.getBoundingClientRect();
  const set = (name, value) => { const v = Math.round(value) + "px"; if (frame.style.getPropertyValue(name) !== v) frame.style.setProperty(name, v); };
  set("--term-x", r.left - f.left - frame.clientLeft);
  set("--term-y", r.top - f.top - frame.clientTop);
  set("--term-w", r.width);
  set("--term-h", r.height);
  return r.width > 0 && r.height > 0;
}

function tick() {
  if (frameTick || typeof requestAnimationFrame !== "function") return;
  frameTick = requestAnimationFrame(() => {
    frameTick = 0;
    if (!dock?.open || dock.dataset.mode !== "right") return;
    if (measureRight()) fitScreen(selected);
  });
}

// Panel geometry: as wide as the conversation column (the right drawer keeps its full height) and
// 42 % of the main column; the column pads its bottom by the same height so the composer stays visible.
function measure() {
  if (dock?.dataset.mode === "right") { tick(); measureRight(); return; }
  const frame = dock?.parentElement;
  if (!frame?.classList.contains("frame") || dock.dataset.mode !== "panel" || !dock.open && frame.dataset.term !== "panel") return;
  const box = frame.getBoundingClientRect();
  const reading = document.querySelector("#sheet[open] .desk-reading");
  if (reading !== readingObserved) {
    if (readingObserved) readingObserver.unobserve(readingObserved);
    if (reading) readingObserver.observe(reading);
    readingObserved = reading;
  }
  const right = reading ? Math.max(0, Math.round(box.right - reading.getBoundingClientRect().right)) : 0;
  const height = panelHeight(box.height) + "px";
  if (frame.style.getPropertyValue("--term-right") !== right + "px") frame.style.setProperty("--term-right", right + "px");
  if (frame.style.getPropertyValue("--term-panel-h") !== height) frame.style.setProperty("--term-panel-h", height);
}

/** Update live ConPTY activity/attention/unread indicators on tabs and the sidebar Terminal row. */
export function syncTerminalSignals(signals = {}) {
  latestSignals = signals || {};
  if (!dock) return;
  if (tabStrip) {
    for (const tab of tabStrip.querySelectorAll("button[data-terminal-task]")) {
      const sig = tabSignal(tab.dataset.terminalTask);
      if (sig) tab.dataset.signal = sig;
      else delete tab.dataset.signal;
      const note = tab.querySelector(".terminal-tab-note");
      if (note) note.textContent = signalNote(sig);
    }
  }
  controls();
}

function controls() {
  if (!dock) return;
  const row = selected;
  if (!row) return;
  const {text, tone} = terminalStatus(row, tabSignal(row.options.taskId));
  status.textContent = text;
  status.title = text;
  status.dataset.tone = tone;
  dock.dataset.terminalState = terminalPhase(row);
  if (row.error) dock.dataset.terminalError = ""; else delete dock.dataset.terminalError;
  end.textContent = endLabel(row, confirming);
  end.disabled = row.closing || (!row.id && !row.failed);
  cancelEnd.hidden = !confirming;
  const note = exitNote(row);
  exitBar.hidden = !note || confirming;
  exitText.textContent = note;
  restart.hidden = !(row.exited || row.failed) || confirming || isRunTab(row.options.taskId);
  restart.disabled = row.closing;
  const disableQuick = !row.id || row.exited || row.closing || row.failed;
  for (const btn of quickBar.querySelectorAll(".terminal-quick-pill")) btn.disabled = disableQuick;
  for (const tab of tabStrip.querySelectorAll("button[data-terminal-task]")) {
    const item = terminals.get(tab.dataset.terminalTask);
    if (item?.exited || item?.failed) tab.dataset.state = "ended";
    else delete tab.dataset.state;
  }
}

function renderTabs() {
  const buttons = [];
  for (const row of terminals.values()) {
    const tab = button("", "select");
    tab.classList.add("terminal-tab");
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(row === selected));
    tab.setAttribute("aria-controls", row.host.id);
    tab.title = row.options.workspaceName + " / " + row.options.title;
    tab.tabIndex = row === selected ? 0 : -1;
    tab.dataset.terminalTask = row.options.taskId;
    const sig = tabSignal(row.options.taskId);
    if (sig) tab.dataset.signal = sig;
    if (row.exited || row.failed) tab.dataset.state = "ended";
    const dot = element("i", "terminal-tab-dot");
    dot.setAttribute("aria-hidden", "true");
    tab.append(dot, element("span", "terminal-tab-name", row.options.title), element("span", "terminal-tab-note", signalNote(sig)));
    tab.addEventListener("click", () => show(row));
    tab.addEventListener("keydown", event => {
      const tabs = [...terminals.values()];
      const offset = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (!offset) return;
      event.preventDefault();
      show(tabs[(tabs.indexOf(row) + offset + tabs.length) % tabs.length], false);
      tabStrip.querySelector('[aria-selected="true"]')?.focus();
    });
    buttons.push(tab);
  }
  tabStrip.replaceChildren(...buttons);
}

// Make `row` the one screen that shows and reads (the others keep their cursors).
function select(row) {
  clearTimeout(selected?.timer);
  selected = row;
  confirming = false;
  for (const item of terminals.values()) item.host.hidden = item !== row;
  dock.dataset.terminalTask = row.options.taskId;
  caption.textContent = row.options.workspaceName + " / " + row.options.title;
  renderTabs();
}

function show(row, focus = true) {
  const key = row.options.taskId;
  // Another terminal shown on purpose (header, Sessions, Ctrl+`) takes the bottom panel; the right
  // tab keeps its own session and shows "Show here" until it is picked again. Never a redirect.
  const right = Boolean(rightKey) && key === rightKey;
  if (rightKey) yielded = right ? "" : rightKey;
  const wasRight = dock.open && dock.dataset.mode === "right";
  select(row);
  if (!right && (!dock.open || wasRight)) {
    // In a task the terminal opens as its bottom panel; anywhere else it opens the Terminal view.
    // place() again in case the app was already on the Terminal view (no navigation, no paint).
    if (host.inTask()) panelOpen = true;
    else host.openView();
  }
  place();
  if (!dock.open) return;
  if (!row.xterm.element) row.xterm.open(row.host);
  fitScreen(row);
  controls();
  if (focus) row.xterm.focus();
  scheduleRead(row, 0);
}

// 13 px on screen at every app size (app-size.js): the page zoom is taken out of the font.
const textSize = () => Math.round((13 / appZoom()) * 100) / 100;
if (typeof window !== "undefined") window.addEventListener?.("century-app-size", () => {
  for (const row of terminals.values()) row.xterm.options.fontSize = textSize();
  requestAnimationFrame(() => { if (selected) fitScreen(selected); });
});

function fitScreen(row) {
  if (!row || !dock?.open || !row.xterm.element || !row.host.clientWidth || !row.host.clientHeight || row.host.hidden) return;
  const size = row.fit.proposeDimensions();
  if (!size || !Number.isFinite(size.cols) || !Number.isFinite(size.rows)) return;
  const cols = Math.max(20, Math.min(300, size.cols));
  const rows = Math.max(5, Math.min(150, size.rows));
  if (cols !== row.xterm.cols || rows !== row.xterm.rows) row.xterm.resize(cols, rows);
  if (row.id && !row.exited && !row.closing) void resizeNative(row);
}

async function resizeNative(row) {
  if (row.resizing) return;
  row.resizing = true;
  try {
    while (row.id && !row.closing && !row.exited) {
      const {cols, rows} = row.xterm;
      if (row.lastCols === cols && row.lastRows === rows) break;
      await row.options.invoke("terminal.resize", {terminalId:row.id, cols, rows});
      row.lastCols = cols;
      row.lastRows = rows;
    }
  } catch (err) {
    if (!row.closing && !row.exited) updateError(row, err);
  } finally { row.resizing = false; }
}

function updateError(row, err) {
  row.error = typeof err === "string" ? err : err?.message || T("The terminal connection was interrupted.", "การเชื่อมต่อเทอร์มินัลขาดไป");
  if (row === selected) controls();
}

function scheduleRead(row, delay) {
  clearTimeout(row.timer);
  if (!row.id || row.exited || row.closing || !dock.open || row !== selected || document.hidden) return;
  row.timer = setTimeout(() => void readScreen(row), delay);
}

async function readScreen(row) {
  if (row.reading || row.closing || row !== selected || !dock.open || document.hidden) return;
  row.reading = true;
  let delay = 140;
  try {
    const result = await row.options.invoke("terminal.read", {terminalId:row.id, after:row.cursor});
    if (row.closing || terminals.get(row.options.taskId) !== row) return;
    if (result.truncated) {
      row.xterm.reset();
      row.xterm.writeln("[Older terminal output has scrolled out of the buffer.]");
    }
    if (result.data) {
      const data = Uint8Array.from(atob(result.data), c => c.charCodeAt(0));
      await new Promise(done => row.xterm.write(data, done));
      delay = 12;
    }
    row.cursor = result.next;
    row.exited = result.exited;
    row.error = "";
    if (row.exited) row.xterm.options.disableStdin = true;
    if (row === selected) controls();
  } catch (err) {
    if (!row.closing) updateError(row, err);
    delay = 1000;
  } finally {
    row.reading = false;
    scheduleRead(row, delay);
  }
}

function sendKeys(row, data) {
  if (!row.id || row.exited || row.closing) return;
  row.input = row.input.then(async () => {
    for (let start = 0; start < data.length;) {
      if (row.closing || row.exited) return;
      let end = Math.min(start + 4096, data.length);
      if (end < data.length && /[\uD800-\uDBFF]/.test(data[end - 1])) end--;
      await row.options.invoke("terminal.write", {terminalId:row.id, data:data.slice(start, end)});
      start = end;
    }
    scheduleRead(row, 0);
  }).catch(err => { if (!row.closing) updateError(row, err); });
}

// Drop a tab whose backend terminal is already gone (restarted or exited), without closing it again.
function discard(row) {
  row.closing = true;
  clearTimeout(row.timer);
  terminals.delete(row.options.taskId);
  row.xterm.dispose();
  row.host.remove();
  if (selected === row) selected = [...terminals.values()].at(-1);
}

/**
 * Reattach an open tab to a terminal the backend just restarted (for example a new model).
 * With `{live: true}` (Batch 2 P2, the right panel's Terminal tab) the backend lists this key as
 * running: a tab that already shows it is kept as is (same xterm, input queue and native ID), and
 * a missing one attaches to it. terminal.open returns the running PTY's ID; it never starts a
 * second one for a live key.
 */
export async function reattachTaskTerminal(options, { live = false } = {}) {
  const existing = terminals.get(options.taskId);
  if (live) {
    if (!existing) await openTaskTerminal(options);
    return;
  }
  if (!existing) return;
  discard(existing);
  await openTaskTerminal(options);
}

/** Drop the view of a terminal the backend closed (a command you told the agent about). */
export function dropTerminal(key) {
  const row = terminals.get(key);
  if (!row) return;
  const shown = row === selected;
  discard(row);
  if (shown && selected) select(selected);
  else renderTabs();
  place();
}

async function closeTab(row) {
  if (row.closing) return false;
  row.closing = true;
  controls();
  clearTimeout(row.timer);
  try {
    if (row.id) await row.options.invoke("terminal.close", {terminalId:row.id});
  } catch (err) {
    row.closing = false;
    updateError(row, err);
    scheduleRead(row, 0);
    return false;
  }
  terminals.delete(row.options.taskId);
  row.xterm.dispose();
  row.host.remove();
  if (selected === row) selected = [...terminals.values()].at(-1);
  // Ended from the right tab: the tab shows its own empty state; no other terminal pops up.
  if (selected && row.options.taskId === rightKey) { select(selected); place(); host.changed(); }
  else if (selected) show(selected);
  else { renderTabs(); place(); host.changed(); }
  return true;
}

export async function openTaskTerminal(options) {
  const {taskId, title, invoke, onError} = options;
  createDock();
  const existing = terminals.get(taskId);
  if (existing && !(existing.exited || existing.failed || existing.error)) { show(existing); return; }
  if (existing) discard(existing);
  if (!window.Terminal || !window.FitAddon?.FitAddon) {
    onError?.(T("The bundled terminal renderer could not be loaded.", "โหลดส่วนแสดงเทอร์มินัลไม่ได้"));
    return;
  }
  const host = element("div", "terminal-screen");
  host.id = "terminal-screen-" + taskId;
  host.setAttribute("role", "tabpanel");
  host.setAttribute("aria-label", title + (isAgentTab(taskId) ? T(" agent terminal", " เทอร์มินัลของเอเจนต์") : IS_WIN ? " PowerShell" : T(" shell", " เชลล์")));
  screens.append(host);
  const xterm = new window.Terminal({cols:80, rows:24, cursorBlink:!matchMedia("(prefers-reduced-motion: reduce)").matches,
    fontFamily:'"Century Mono", Consolas, monospace', fontSize:textSize(), scrollback:2000, theme:colors(),
    screenReaderMode:true, disableStdin:true, allowProposedApi:false});
  const fit = new window.FitAddon.FitAddon();
  xterm.loadAddon(fit);
  const row = {options, xterm, fit, host, cursor:0, input:Promise.resolve(), id:null, error:""};
  terminals.set(taskId, row);
  xterm.onData(data => sendKeys(row, data));
  show(row);
  try {
    const {cols, rows} = xterm;
    const run = await invoke("terminal.open", {taskId, cols, rows});
    if (run.taskId !== taskId || !run.terminalId) throw Error(T("Century could not identify this task’s shell.", "Century หาเชลล์ของงานนี้ไม่พบ"));
    row.id = run.terminalId;
    row.lastCols = cols;
    row.lastRows = rows;
    xterm.options.disableStdin = false;
    if (row === selected && dock.open) { fitScreen(row); xterm.focus(); }
    scheduleRead(row, 0);
  } catch (err) {
    row.failed = true;
    updateError(row, err);
  }
  if (row === selected) controls();
}

/** Put text at an open terminal's prompt without running it: the person presses Enter. */
export function typeInTerminal(taskId, text) {
  const row = terminals.get(taskId);
  if (row && text && !/[\r\n]/.test(text)) sendKeys(row, text);
}

// ---------------------------------------------------------------- Batch 2 P2: the right tab

/** "" (no tab here), "starting", "running", "exited" or "failed" for a terminal key. */
export function terminalState(key) {
  const row = terminals.get(key);
  return row ? (row.closing ? "exited" : terminalPhase(row)) : "";
}

/** The right tab asks for its terminal again ("Show here", a chip): dock it, optionally focus it. */
export function dockTerminal(key, { focus = false } = {}) {
  if (!dock || !key || key !== rightKey) return false;
  yielded = "";
  place();
  const row = terminals.get(key);
  if (!row || !dock.open || dock.dataset.mode !== "right" || selected !== row) return false;
  if (focus) row.xterm.focus();
  return true;
}

/** The tab's key row (Esc, Ctrl C, ↑, ↓, Enter): only ever to this key's own docked terminal. */
export function sendTerminalKeys(key, data) {
  const row = terminals.get(key);
  if (!row || row !== selected || !dock?.open || dock.dataset.mode !== "right") return false;
  sendKeys(row, data);
  row.xterm.focus();
  return true;
}

/** Open in Terminal: the same terminal in the full-page Terminal view. */
export function expandTerminal(key) {
  const row = terminals.get(key);
  if (!row) return false;
  select(row);
  host.openView();
  place();
  return true;
}
