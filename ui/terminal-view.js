// Rework R9, the Terminal: pure helpers shared by the Terminal view and the in-task panel
// (ui/task-terminal.js owns the DOM, xterm and every terminal.* call). No DOM access here,
// so tests/terminal-view.mjs can run them in Node.
import { esc, icon } from "./visuals.js";

export const QUICK_LAUNCHERS = [
  { id: "agy", label: "Agy", cmd: "agy", logo: "assets/providers/agy.svg", title: "Launch Antigravity CLI (agy) in this task terminal" },
  { id: "claude", label: "Claude", cmd: "claude", logo: "assets/providers/claude.svg", title: "Launch Claude Code (claude) in this task terminal" },
  { id: "codex", label: "Codex", cmd: "codex", logo: "assets/providers/codex.svg", title: "Launch OpenAI Codex CLI (codex) in this task terminal" },
  { id: "opencode", label: "OpenCode", cmd: "opencode", logo: "assets/providers/opencode.svg", title: "Launch OpenCode (opencode) in this task terminal" },
  { id: "pi", label: "Pi", cmd: "pi", logo: "assets/providers/pi.svg", title: "Launch Pi Coding Agent (pi) in this task terminal" },
  { id: "grok", label: "Grok", cmd: "grok", logo: "assets/providers/grok.svg", title: "Launch xAI Grok CLI (grok) in this task terminal" },
];

/** Century board commands for the quick bar; PowerShell reads the task id from $env. */
export function boardCommands(isWin) {
  const taskVar = isWin ? "$env:CENTURY_TASK_ID" : '"$CENTURY_TASK_ID"';
  return [
    { id: "board-thread", label: "Thread", cmd: `century-board thread ${taskVar}`, title: "Read this task's Century board thread" },
    { id: "board-members", label: "Members", cmd: `century-board members ${taskVar}`, title: "List AI sessions participating on this task" },
    { id: "board-steps", label: "Steps", cmd: `century-board steps ${taskVar}`, title: "List checklist steps on this task" },
    { id: "board-inbox", label: "Inbox", cmd: "century-board inbox", title: "Check Century board inbox" },
  ];
}

/** A tab for a session runs that session's agent; card and project tabs run the local shell. */
export const isAgentTab = (taskId) => String(taskId).startsWith("session:");

/**
 * Where the terminal shows: the Terminal view fills the main column, the panel sits under a task
 * conversation (IA.md §2), "right" docks it in the right work panel's Terminal tab (Batch 2 P2),
 * "" hides it. Nothing shows without an open terminal (the view then renders its empty state in
 * #page). One dialog, so one placement at a time: the view, then the right tab, then the bottom.
 */
export function terminalMode({ view, taskId, panelOpen, count, right = false }) {
  if (!count) return "";
  if (view === "terminal") return "view";
  if (view === "desk" && taskId && right) return "right";
  if (view === "desk" && taskId && panelOpen) return "panel";
  return "";
}

/** Panel height for a main column of `frameHeight` px: 42 %, at least 160, at most 420, and
 *  never more than the column minus 200 px for the conversation head, thread and composer. */
export function panelHeight(frameHeight) {
  const h = Math.round(Number(frameHeight) * 0.42) || 0;
  return Math.max(160, Math.min(420, h, Math.round(Number(frameHeight) - 200) || 160));
}

/** The status line for the selected tab: text plus a tone for its dot. */
export function terminalStatus(row, signal = "") {
  if (!row) return { text: "", tone: "" };
  // The full error is in the banner under the screen (exitNote); the status line stays short.
  if (row.error) return { text: row.failed ? "Could not start" : "Connection problem", tone: "danger" };
  if (row.closing) return { text: "Closing…", tone: "muted" };
  if (row.exited) return { text: isAgentTab(row.options?.taskId) ? "Agent exited" : "Shell exited", tone: "muted" };
  if (!row.id) return { text: "Starting…", tone: "muted" };
  if (signal === "attention") return { text: "Needs input", tone: "warn" };
  if (signal === "working") return { text: "Working", tone: "work" };
  if (signal === "unread") return { text: "New output", tone: "info" };
  return { text: "Connected", tone: "ok" };
}

/** Phase for #terminal-dock[data-terminal-state] (Windows E2E waits for "running"). */
export function terminalPhase(row) {
  return row.failed ? "failed" : row.exited ? "exited" : row.id ? "running" : "starting";
}

/** End button label: one click ends the shell or agent (no confirm since the P0/P1 blind test). */
export function endLabel(row, confirming = false) {
  const agent = isAgentTab(row.options?.taskId);
  if (confirming) return agent ? "End this agent" : "End this shell";
  if (row.exited || row.failed) return "Close tab";
  return agent ? "End agent" : "End shell";
}

/** Banner under an exited or failed terminal (with Start new shell) or one with a read/write
 *  error (the message only), "" while it runs. */
export function exitNote(row) {
  if (!row) return "";
  if (row.failed) return row.error || "The terminal could not start.";
  if (row.error) return row.error;
  if (row.exited) return isAgentTab(row.options?.taskId) ? "The agent exited. Its transcript stays on the session." : "The shell exited.";
  return "";
}

/** Tab signal → short note shown after the tab name in the panel ("Jackal · needs input"). */
export function signalNote(signal) {
  return signal === "attention" ? "needs input" : signal === "working" ? "working" : signal === "unread" ? "new output" : "";
}

/**
 * #page markup for the Terminal view. With open terminals the dock covers #page, so only the
 * empty state has content: one line + Open terminal (or Attach folder) + Sessions.
 */
export function terminalPage(s, overview = { count: 0 }) {
  if (overview.count) return '<section class="tv-page" aria-hidden="true"></section>';
  const w = (s.data?.workspaces || []).find((x) => x.id === s.workspaceId);
  const ok = Boolean(w?.path && !w.sample && !w.folderless);
  const line = ok
    ? "Open a shell in " + esc(w.name) + ", or start an agent from Sessions."
    : w?.folderless
      ? "Attach a folder to this project to open a terminal."
      : w?.sample
        ? "The sample workspace has no folder, so it has no terminal."
        : "Open a project with a folder to use its terminal.";
  const primary = ok
    ? '<button type="button" class="button primary" data-act="workspace-terminal" data-id="' + esc(w.id) + '">' + icon("terminal", 14) + "Open terminal</button>"
    : w?.folderless
      ? '<button type="button" class="button primary" data-act="attach-project" data-id="' + esc(w.id) + '">' + icon("folder", 14) + "Attach folder</button>"
      : "";
  return (
    '<section class="tv-page"><div class="tv-empty" role="status">' +
    '<span class="tv-glyphbox" aria-hidden="true">' + icon("terminal", 20) + "</span>" +
    "<h2>No terminal open</h2><p>" + line + "</p>" +
    '<div class="tv-empty-acts">' + primary +
    '<button type="button" class="button" data-act="nav" data-view="sessions">' + icon("people", 14) + "Sessions</button>" +
    "</div></div></section>"
  );
}
