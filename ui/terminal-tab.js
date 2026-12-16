// Batch 2 · P2 Terminal docked as a tab in the right work panel (designs/batch-2/right-panel, frame 05).
// The tab body is session chips, an empty slot and a key row. task-terminal.js moves its one dialog
// over the slot, so the right tab, the bottom panel and the Terminal view share one xterm, input
// queue, read cursor and native PTY ID. Rules (notes/tech-right-panel.md "Terminal"):
// - the tab shows the card's task shell, or a session the user picked from the chips;
// - a key the backend lists as running is attached with reattachTaskTerminal({live: true}) (the
//   running PTY's ID, never a second PTY); openTaskTerminal only runs from "Start shell" / "New shell";
// - an agent terminal that is not running shows an unavailable state, and keys never go to another
//   session (the key row writes only to the tab's own docked terminal);
// - switching tabs, closing the tab or collapsing the panel hides the view; the job keeps running.
//   Ending it stays the explicit End / Stop actions elsewhere.
import { L } from "./chat-th.js";
import { esc, icon } from "./visuals.js";
import { isAgentTab, signalNote } from "./terminal-view.js";
import { terminalState, reattachTaskTerminal, openTaskTerminal, dockTerminal, sendTerminalKeys, expandTerminal } from "./task-terminal.js";

/** The keys under the screen (frame 05): label, bytes sent to the docked terminal. */
export const TERM_KEYS = [["Esc", "\u001b"], ["Ctrl C", "\u0003"], ["↑", "\u001b[A"], ["↓", "\u001b[B"], ["Enter", "\r"]];

/** The terminal key the tab shows: a session the user picked, else the card's task shell. */
export const termPick = (t, tab) => (tab?.pick && typeof tab.pick === "string" ? tab.pick : t.id);

/**
 * The chips: each agent on the card with a terminal (running in the backend or open here), the
 * card's shell when it is open, and the picked key even when it is gone (so its unavailable state
 * stays explained). `rows(key)` is task-terminal.js terminalState.
 */
export function terminalChoices(s, t, members = [], rows = terminalState) {
  const live = new Set(s.data?.terminalTasks || []);
  const has = (key) => live.has(key) || Boolean(rows(key));
  const out = [];
  for (const person of members) {
    const key = "session:" + person.id;
    if (has(key)) out.push({ key, name: person.name || "", agent: true });
  }
  if (has(t.id)) out.push({ key: t.id, name: L("Shell"), agent: false });
  return out;
}

const chip = (s, c, pick, rows) => {
  const sig = s.data?.terminalSignals?.[c.key];
  const note = rows(c.key) === "exited" ? L("exited") : signalNote(sig?.state === "attention" ? "attention" : sig?.unread ? "unread" : sig?.state === "working" ? "working" : "");
  return '<button type="button" class="term-chip" data-act="term-tab-pick" data-id="' + esc(c.key) + '" aria-pressed="' + (c.key === pick) + '"' + (note ? ' data-note="' + esc(note) + '"' : "") + ">" +
    (c.agent ? '<i class="term-chip-dot" aria-hidden="true"></i>' : "") + '<span class="term-chip-name">' + esc(c.name) + "</span>" +
    (note ? '<small class="term-chip-note">' + esc(L(note)) + "</small>" : "") + "</button>";
};

/** What the slot shows under the dock: why there is no terminal, or how to bring it back. */
function slotState(s, t, pick, members, rows, canShell) {
  const live = (s.data?.terminalTasks || []).includes(pick);
  if (rows(pick) || live) {
    return '<div class="term-tab-empty" role="status"><p>' + esc(L(rows(pick) ? "This terminal is open in another view." : "Connecting to the running terminal…")) + "</p>" +
      '<button type="button" class="button" data-act="term-tab-here" data-id="' + esc(pick) + '">' + icon("terminal", 14) + esc(L("Show here")) + "</button></div>";
  }
  if (isAgentTab(pick)) {
    const person = members.find((m) => "session:" + m.id === pick) || (s.data?.sessions || []).find((m) => "session:" + m.id === pick);
    const who = person?.name || L("This agent");
    return '<div class="term-tab-empty" role="status" data-state="unavailable">' + icon("alert", 18) +
      "<h3>" + esc(who) + esc(L("'s terminal is not running")) + "</h3><p>" +
      esc(L("Nothing here is sent to another session. Restart the agent from Sessions to open its terminal again.")) + "</p>" +
      (person ? '<button type="button" class="button" data-act="session" data-id="' + esc(person.id) + '">' + esc(L("Open session")) + "</button>" : "") + "</div>";
  }
  if (!canShell) {
    return '<div class="term-tab-empty" role="status" data-state="unavailable">' + icon("terminal", 18) + "<p>" +
      esc(L("This card's project has no folder, so it has no terminal.")) + "</p></div>";
  }
  return '<div class="term-tab-empty" role="status">' + icon("terminal", 18) + "<p>" + esc(L("No shell is open for this card.")) + "</p>" +
    '<button type="button" class="button primary" data-act="term-tab-new" data-id="' + esc(t.id) + '">' + icon("play", 13) + esc(L("Start shell")) + "</button></div>";
}

/** The Terminal tab body (frame 05). Pure: `rows` lets tests stand in for the open terminals. */
export function terminalSurface(s, t, tab, { members = [], rows = terminalState } = {}) {
  const pick = termPick(t, tab);
  const project = (s.data?.workspaces || []).find((w) => w.id === t.workspaceId);
  const canShell = Boolean(project?.path && !project.sample && !project.folderless);
  const choices = terminalChoices(s, t, members, rows);
  const chips = choices.map((c) => chip(s, c, pick, rows)).join("");
  const shellOpen = choices.some((c) => c.key === t.id);
  const add = canShell && !shellOpen && pick !== t.id ? '<button type="button" class="term-chip term-new" data-act="term-tab-new" data-id="' + esc(t.id) + '">' + icon("plus", 13) + "<span>" + esc(L("New shell")) + "</span></button>" : "";
  const docked = Boolean(rows(pick));
  const full = '<button type="button" class="term-chip term-full" data-act="term-tab-full" data-id="' + esc(pick) + '"' + (docked ? "" : " disabled") + ">" + icon("open", 13) + "<span>" + esc(L("Open in Terminal")) + "</span></button>";
  const running = docked && rows(pick) === "running";
  const keys = TERM_KEYS.map(([label], i) => '<button type="button" class="term-key" data-act="term-tab-key" data-id="' + esc(pick) + '" data-key="' + i + '"' + (running ? "" : " disabled") + ">" + esc(label) + "</button>").join("");
  return '<div class="panel-tool term-tab" data-tool="terminal" data-term="' + esc(pick) + '">' +
    '<div class="term-tab-head" role="toolbar" aria-label="' + esc(L("Terminal sessions")) + '">' + chips + add + '<span class="term-tab-end">' + full + "</span></div>" +
    '<div class="term-tab-slot" data-term-slot="' + esc(pick) + '">' + slotState(s, t, pick, members, rows, canShell) + "</div>" +
    '<div class="term-tab-keys" role="toolbar" aria-label="' + esc(L("Keys")) + '">' + keys + "</div></div>";
}

// ---------------------------------------------------------------- behaviour (app.js)

/** Options for task-terminal.js for a key: the title and project it shows in the Terminal view. */
function termOptions(state, key, invoke, onError) {
  const t = state.data.tasks.find((x) => x.id === state.taskId);
  const ws = (id) => state.data.workspaces.find((w) => w.id === id);
  if (isAgentTab(key)) {
    const x = state.data.sessions.find((y) => "session:" + y.id === key);
    return x ? { taskId: key, title: x.name, workspaceName: ws(x.workspaceId)?.name, invoke, onError } : null;
  }
  return t && key === t.id ? { taskId: key, title: t.title, workspaceName: ws(t.workspaceId)?.name, invoke, onError } : null;
}

/**
 * Clicks on the chips, Show here, Start / New shell, the key row and Open in Terminal; and
 * afterPaint(): the key to dock (app.js passes it to placeTerminal), attaching a running terminal
 * once when there is no view of it yet.
 */
export function installTerminalTab({ state, paint, invoke, onError = () => {}, panelTab }) {
  const attaching = new Set();
  const slotKey = () => document.querySelector("#sheet[open] .work-panel:not([hidden]) [data-term-slot]")?.dataset.termSlot || "";
  document.addEventListener("click", (e) => {
    const el = e.target.closest?.('[data-act^="term-tab-"]');
    if (!el) return;
    e.preventDefault(); e.stopPropagation();
    const act = el.dataset.act, key = el.dataset.id || "";
    if (act === "term-tab-pick") {
      const tab = panelTab();
      if (tab) tab.pick = key;
      paint();
      if (!dockTerminal(key, { focus: true })) afterPaint();
    } else if (act === "term-tab-here") {
      if (!dockTerminal(key, { focus: true })) afterPaint();
    } else if (act === "term-tab-new") {
      // The one deliberate new-shell action: the card's own shell, never an agent.
      const opts = termOptions(state, key, invoke, onError);
      if (!opts || isAgentTab(key)) return;
      const tab = panelTab();
      if (tab) tab.pick = key;
      paint();
      void openTaskTerminal(opts).then(() => paint());
    } else if (act === "term-tab-key") {
      const k = TERM_KEYS[Number(el.dataset.key)];
      if (k) sendTerminalKeys(key, k[1]);
    } else if (act === "term-tab-full") {
      expandTerminal(key);
    }
  }, true);
  function afterPaint() {
    const key = slotKey();
    if (!key || terminalState(key) || attaching.has(key)) return key;
    if (!(state.data.terminalTasks || []).includes(key)) return key;
    const opts = termOptions(state, key, invoke, onError);
    if (!opts) return key;
    attaching.add(key);
    void reattachTaskTerminal(opts, { live: true }).finally(() => { attaching.delete(key); paint(); });
    return key;
  }
  return { afterPaint };
}
