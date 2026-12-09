// Each card owns a resident screen. Only the visible screen reads from its PTY.
const terminals = new Map();
let selected, dock, restore, quickBar, tabStrip, screens, caption, status, end, cancelEnd, restart;
let confirming = false;
let latestSignals = {};

const QUICK_LAUNCHERS = [
  { id: "agy", label: "Agy", cmd: "agy", logo: "assets/providers/agy.svg", title: "Launch Antigravity CLI (agy) in this task terminal" },
  { id: "claude", label: "Claude", cmd: "claude", logo: "assets/providers/claude.svg", title: "Launch Claude Code (claude) in this task terminal" },
  { id: "codex", label: "Codex", cmd: "codex", logo: "assets/providers/codex.svg", title: "Launch OpenAI Codex CLI (codex) in this task terminal" },
  { id: "opencode", label: "OpenCode", cmd: "opencode", logo: "assets/providers/opencode.svg", title: "Launch OpenCode (opencode) in this task terminal" },
  { id: "pi", label: "Pi", cmd: "pi", logo: "assets/providers/pi.svg", title: "Launch Pi Coding Agent (pi) in this task terminal" },
  { id: "grok", label: "Grok", cmd: "grok", logo: "assets/providers/grok.svg", title: "Launch xAI Grok CLI (grok) in this task terminal" },
];

const IS_WIN = typeof navigator !== "undefined" && /Win/i.test(navigator.platform || navigator.userAgent || "");
const TASK_ID_VAR = IS_WIN ? "$env:CENTURY_TASK_ID" : '"$CENTURY_TASK_ID"';

const QUICK_BOARD_CMDS = [
  { id: "board-thread", label: "Thread", cmd: `century-board thread ${TASK_ID_VAR}`, title: "Read this task's Century board thread" },
  { id: "board-members", label: "Members", cmd: `century-board members ${TASK_ID_VAR}`, title: "List AI sessions participating on this task" },
  { id: "board-steps", label: "Steps", cmd: `century-board steps ${TASK_ID_VAR}`, title: "List checklist steps on this task" },
  { id: "board-inbox", label: "Inbox", cmd: "century-board inbox", title: "Check Century board inbox" },
];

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

function createDock() {
  if (dock) return;
  dock = element("dialog", "terminal-dock");
  dock.id = "terminal-dock";
  dock.setAttribute("aria-labelledby", "terminal-heading");
  const header = element("header", "terminal-header");
  const identity = element("div", "terminal-identity");
  const name = element("strong", "", "Terminal");
  name.id = "terminal-heading";
  caption = element("span", "terminal-context");
  identity.append(name, caption);
  const actions = element("div", "terminal-actions");
  status = element("span", "terminal-status");
  status.setAttribute("role", "status");
  restart = button("Start new shell", "restart");
  cancelEnd = button("Cancel", "cancel-end");
  end = button("End shell", "end");
  const hide = button("Minimize", "minimize");
  actions.append(status, restart, cancelEnd, end, hide);
  header.append(identity, actions);
  quickBar = element("div", "terminal-quick-bar");
  quickBar.setAttribute("role", "toolbar");
  quickBar.setAttribute("aria-label", "Quick launch AI tools and Century board commands");
  const quickLabel = element("span", "terminal-quick-label", "Quick launch");
  quickBar.append(quickLabel);
  for (const item of QUICK_LAUNCHERS) {
    const pill = element("button", "terminal-quick-pill");
    pill.type = "button";
    pill.dataset.quickLaunch = item.id;
    pill.dataset.quickCmd = item.cmd;
    pill.title = item.title;
    const img = element("img", "terminal-quick-logo");
    img.src = item.logo;
    img.alt = "";
    img.width = 13;
    img.height = 13;
    pill.append(img, element("span", "", item.label));
    pill.addEventListener("click", () => {
      if (!selected || !selected.id || selected.exited || selected.closing) return;
      sendKeys(selected, item.cmd + "\r");
      selected.xterm.focus();
    });
    quickBar.append(pill);
  }
  const sep = element("span", "terminal-quick-sep");
  sep.setAttribute("aria-hidden", "true");
  quickBar.append(sep);
  const boardLabel = element("span", "terminal-quick-label", "Board");
  quickBar.append(boardLabel);
  for (const item of QUICK_BOARD_CMDS) {
    const pill = element("button", "terminal-quick-pill board-cmd");
    pill.type = "button";
    pill.dataset.quickLaunch = item.id;
    pill.dataset.quickCmd = item.cmd;
    pill.title = item.title;
    pill.textContent = item.label;
    pill.addEventListener("click", () => {
      if (!selected || !selected.id || selected.exited || selected.closing) return;
      sendKeys(selected, item.cmd + "\r");
      selected.xterm.focus();
    });
    quickBar.append(pill);
  }
  tabStrip = element("div", "terminal-tabs");
  tabStrip.setAttribute("role", "tablist");
  tabStrip.setAttribute("aria-label", "Task terminals");
  screens = element("div", "terminal-screens");
  dock.append(header, quickBar, tabStrip, screens);
  restore = button("Terminals", "restore");
  restore.className = "terminal-restore";
  restore.hidden = true;
  document.body.append(dock, restore);
  restore.addEventListener("click", () => selected && show(selected));
  hide.addEventListener("click", () => dock.close());
  cancelEnd.addEventListener("click", () => { confirming = false; controls(); });
  end.addEventListener("click", () => {
    if (!selected || selected.closing) return;
    void closeTab(selected);
  });
  restart.addEventListener("click", async () => {
    const old = selected;
    if (old && await closeTab(old)) void openTaskTerminal(old.options);
  });
  dock.addEventListener("cancel", event => {
    event.preventDefault();
    if (!event.target.closest?.(".xterm") && !screens.contains(document.activeElement)) dock.close();
  });
  dock.addEventListener("keydown", event => event.stopPropagation());
  dock.addEventListener("click", event => {
    if (event.target !== dock) return;
    const rect = dock.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dock.close();
  });
  dock.addEventListener("close", () => {
    if (dock.open) return;
    confirming = false;
    clearTimeout(selected?.timer);
    controls();
  });
  new ResizeObserver(() => fitScreen(selected)).observe(screens);
  new MutationObserver(() => {
    for (const row of terminals.values()) row.xterm.options.theme = colors();
  }).observe(document.documentElement, {attributes:true, attributeFilter:["data-theme"]});
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && dock.open && selected) scheduleRead(selected, 0);
  });
}

function colors() {
  const style = getComputedStyle(document.documentElement);
  const color = name => style.getPropertyValue("--" + name).trim();
  return {background:color("inset"), foreground:color("text"), cursor:color("accent"),
    cursorAccent:color("bg"), selectionBackground:color("selected")};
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
  return { count: terminals.size, signal, open: Boolean(dock?.open) };
}

/** Bring the terminal dock back (same as the minimised restore pill). False when no terminal is open. */
export function showTerminalDock() {
  const row = selected || terminals.values().next().value;
  if (!row) return false;
  show(row);
  return true;
}

/** Update live ConPTY activity/attention/unread indicators on tabs and the minimized dock pill. */
export function syncTerminalSignals(signals = {}) {
  latestSignals = signals || {};
  if (!dock) return;
  if (tabStrip) {
    for (const tab of tabStrip.querySelectorAll("button[data-terminal-task]")) {
      const sig = tabSignal(tab.dataset.terminalTask);
      if (sig) tab.dataset.signal = sig;
      else delete tab.dataset.signal;
    }
  }
  controls();
}

function controls() {
  if (!dock) return;
  const row = selected;
  restore.hidden = dock.open || terminals.size === 0;
  let attnRow = null, unreadCount = 0, workingCount = 0;
  for (const item of terminals.values()) {
    const sig = tabSignal(item.options.taskId);
    if (sig === "attention" && !attnRow) attnRow = item;
    else if (sig === "unread") unreadCount++;
    else if (sig === "working") workingCount++;
  }
  if (attnRow) {
    restore.dataset.signal = "attention";
    restore.textContent = "Needs input · " + attnRow.options.title;
  } else if (unreadCount > 0) {
    restore.dataset.signal = "unread";
    restore.textContent = terminals.size === 1 ? "New output · " + (row?.options.title || "Task") : "Terminals · " + terminals.size + " (" + unreadCount + " new)";
  } else if (workingCount > 0) {
    restore.dataset.signal = "working";
    restore.textContent = terminals.size === 1 ? "Working · " + (row?.options.title || "Task") : "Terminals · " + terminals.size + " working";
  } else {
    delete restore.dataset.signal;
    restore.textContent = terminals.size === 1 ? "Terminal · " + (row?.options.title || "Task") : "Terminals · " + terminals.size;
  }
  if (!row) return;
  const label = row.error || (row.closing ? "Closing…" : row.exited ? "Shell exited" : row.id ? "Connected" : "Starting…");
  status.textContent = label;
  status.title = label;
  dock.dataset.terminalState = row.failed ? "failed" : row.exited ? "exited" : row.id ? "running" : "starting";
  const agent = String(row.options.taskId).startsWith("session:");
  end.textContent = confirming ? (agent ? "End this agent" : "End this shell") : row.exited || row.failed ? "Close tab" : agent ? "End agent" : "End shell";
  end.disabled = row.closing || (!row.id && !row.failed);
  cancelEnd.hidden = !confirming;
  restart.hidden = !(row.exited || row.failed) || confirming;
  restart.disabled = row.closing;
  const disableQuick = !row.id || row.exited || row.closing || row.failed;
  if (quickBar) {
    for (const btn of quickBar.querySelectorAll(".terminal-quick-pill")) {
      btn.disabled = disableQuick;
    }
  }
}

function renderTabs() {
  const buttons = [];
  for (const row of terminals.values()) {
    const tab = button(row.options.title, "select");
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", String(row === selected));
    tab.setAttribute("aria-controls", row.host.id);
    tab.title = row.options.workspaceName + " / " + row.options.title;
    tab.tabIndex = row === selected ? 0 : -1;
    tab.dataset.terminalTask = row.options.taskId;
    const sig = tabSignal(row.options.taskId);
    if (sig) tab.dataset.signal = sig;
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

function show(row, focus = true) {
  clearTimeout(selected?.timer);
  selected = row;
  confirming = false;
  for (const item of terminals.values()) item.host.hidden = item !== row;
  dock.dataset.terminalTask = row.options.taskId;
  caption.textContent = row.options.workspaceName + " / " + row.options.title;
  renderTabs();
  if (!dock.open) dock.showModal();
  if (!row.xterm.element) row.xterm.open(row.host);
  fitScreen(row);
  controls();
  if (focus) row.xterm.focus();
  scheduleRead(row, 0);
}

function fitScreen(row) {
  if (!row || !dock?.open || !row.xterm.element || !row.host.clientWidth || row.host.hidden) return;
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
  row.error = typeof err === "string" ? err : err?.message || "The terminal connection was interrupted.";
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

/** Reattach an open tab to a terminal the backend just restarted (for example a new model). */
export async function reattachTaskTerminal(options) {
  const existing = terminals.get(options.taskId);
  if (!existing) return;
  discard(existing);
  await openTaskTerminal(options);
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
  if (selected) show(selected);
  else { dock.close(); controls(); }
  return true;
}

export async function openTaskTerminal(options) {
  const {taskId, title, invoke, onError} = options;
  createDock();
  const existing = terminals.get(taskId);
  if (existing && !(existing.exited || existing.failed || existing.error)) { show(existing); return; }
  if (existing) discard(existing);
  if (!window.Terminal || !window.FitAddon?.FitAddon) {
    onError?.("The bundled terminal renderer could not be loaded.");
    return;
  }
  const host = element("div", "terminal-screen");
  host.id = "terminal-screen-" + taskId;
  host.setAttribute("role", "tabpanel");
  // A session tab runs that session's agent; card and project tabs run the local shell.
  host.setAttribute("aria-label", title + (String(taskId).startsWith("session:") ? " agent terminal" : IS_WIN ? " PowerShell" : " shell"));
  screens.append(host);
  const xterm = new window.Terminal({cols:80, rows:24, cursorBlink:!matchMedia("(prefers-reduced-motion: reduce)").matches,
    fontFamily:'"Century Mono", Consolas, monospace', fontSize:13, scrollback:2000, theme:colors(),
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
    if (run.taskId !== taskId || !run.terminalId) throw Error("Century could not identify this task’s shell.");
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
