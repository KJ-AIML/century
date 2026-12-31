// Rework R9, the Terminal: pure helpers shared by the Terminal view and the in-task panel
// (ui/task-terminal.js owns the DOM, xterm and every terminal.* call). No DOM access here,
// so tests/terminal-view.mjs can run them in Node.
import { esc, icon } from "./visuals.js";
import { T } from "./chat-th.js";
import { backendText } from "./backend-th.js";

export const QUICK_LAUNCHERS = [
  { id: "agy", label: "Agy", cmd: "agy", logo: "assets/providers/agy.svg", get title() { return T("Launch Antigravity CLI (agy) in this task terminal", "เปิด Antigravity CLI (agy) ในเทอร์มินัลนี้"); } },
  { id: "claude", label: "Claude", cmd: "claude", logo: "assets/providers/claude.svg", get title() { return T("Launch Claude Code (claude) in this task terminal", "เปิด Claude Code (claude) ในเทอร์มินัลนี้"); } },
  { id: "codex", label: "Codex", cmd: "codex", logo: "assets/providers/codex.svg", get title() { return T("Launch OpenAI Codex CLI (codex) in this task terminal", "เปิด OpenAI Codex CLI (codex) ในเทอร์มินัลนี้"); } },
  { id: "opencode", label: "OpenCode", cmd: "opencode", logo: "assets/providers/opencode.svg", get title() { return T("Launch OpenCode (opencode) in this task terminal", "เปิด OpenCode (opencode) ในเทอร์มินัลนี้"); } },
  { id: "pi", label: "Pi", cmd: "pi", logo: "assets/providers/pi.svg", get title() { return T("Launch Pi Coding Agent (pi) in this task terminal", "เปิด Pi Coding Agent (pi) ในเทอร์มินัลนี้"); } },
  { id: "grok", label: "Grok", cmd: "grok", logo: "assets/providers/grok.svg", get title() { return T("Launch xAI Grok CLI (grok) in this task terminal", "เปิด xAI Grok CLI (grok) ในเทอร์มินัลนี้"); } },
];

/** Century board commands for the quick bar; PowerShell reads the task id from $env. */
export function boardCommands(isWin) {
  const taskVar = isWin ? "$env:CENTURY_TASK_ID" : '"$CENTURY_TASK_ID"';
  return [
    { id: "board-thread", get label() { return T("Thread", "บทสนทนา"); }, cmd: `century-board thread ${taskVar}`, get title() { return T("Read this task's Century board thread", "อ่านบทสนทนาของงานนี้บนบอร์ด"); } },
    { id: "board-members", get label() { return T("Members", "สมาชิก"); }, cmd: `century-board members ${taskVar}`, get title() { return T("List AI sessions participating on this task", "ดูเซสชัน AI ที่ร่วมงานนี้"); } },
    { id: "board-steps", get label() { return T("Steps", "ขั้นตอน"); }, cmd: `century-board steps ${taskVar}`, get title() { return T("List checklist steps on this task", "ดูขั้นตอนของงานนี้"); } },
    { id: "board-inbox", get label() { return T("Inbox", "กล่องข้อความ"); }, cmd: "century-board inbox", get title() { return T("Check Century board inbox", "ดูกล่องข้อความบนบอร์ดของ Century"); } },
  ];
}

/** A tab for a session runs that session's agent; card and project tabs run the local shell. */
export const isAgentTab = (taskId) => String(taskId).startsWith("session:");
/** A command an agent asked you to run (run-request.js): it ends by itself and is no shell. */
export const isRunTab = (taskId) => String(taskId).startsWith("run:");

/**
 * Where the terminal shows: the Terminal view fills the main column, the panel sits under a task
 * conversation (IA.md §2), "right" docks it in the right work panel's Terminal tab (Batch 2 P2)
 * or in the Needs you pane (a command an agent asked you to run),
 * "" hides it. Nothing shows without an open terminal (the view then renders its empty state in
 * #page). One dialog, so one placement at a time: the view, then the right tab, then the bottom.
 */
export function terminalMode({ view, taskId, panelOpen, count, right = false }) {
  if (!count) return "";
  if (view === "terminal") return "view";
  if (right && (view === "inbox" || view === "desk" && taskId)) return "right";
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
  if (row.error) return { text: row.failed ? T("Could not start", "เริ่มไม่สำเร็จ") : T("Connection problem", "การเชื่อมต่อมีปัญหา"), tone: "danger" };
  if (row.closing) return { text: T("Closing…", "กำลังปิด…"), tone: "muted" };
  if (row.exited && isRunTab(row.options?.taskId)) return { text: T("Command ended", "คำสั่งจบแล้ว"), tone: "muted" };
  if (row.exited) return { text: isAgentTab(row.options?.taskId) ? T("Agent exited", "เอเจนต์จบแล้ว") : T("Shell exited", "เชลล์จบแล้ว"), tone: "muted" };
  if (!row.id) return { text: T("Starting…", "กำลังเริ่ม…"), tone: "muted" };
  if (signal === "attention") return { text: T("Needs input", "รอคุณตอบ"), tone: "warn" };
  if (signal === "working") return { text: T("Working", "กำลังทำงาน"), tone: "work" };
  if (signal === "unread") return { text: T("New output", "มีข้อความใหม่"), tone: "info" };
  return { text: T("Connected", "เชื่อมต่อแล้ว"), tone: "ok" };
}

/** Phase for #terminal-dock[data-terminal-state] (Windows E2E waits for "running"). */
export function terminalPhase(row) {
  return row.failed ? "failed" : row.exited ? "exited" : row.id ? "running" : "starting";
}

/** End button label: one click ends the shell or agent (no confirm since the P0/P1 blind test). */
export function endLabel(row, confirming = false) {
  const agent = isAgentTab(row.options?.taskId);
  if (confirming) return agent ? T("End this agent", "จบเอเจนต์นี้") : T("End this shell", "จบเชลล์นี้");
  if (row.exited || row.failed) return T("Close tab", "ปิดแท็บ");
  if (isRunTab(row.options?.taskId)) return T("Stop command", "หยุดคำสั่ง");
  return agent ? T("End agent", "จบเอเจนต์") : T("End shell", "จบเชลล์");
}

/** Banner under an exited or failed terminal (with Start new shell) or one with a read/write
 *  error (the message only), "" while it runs. */
export function exitNote(row) {
  if (!row) return "";
  if (row.failed) return backendText(row.error) || T("The terminal could not start.", "เริ่มเทอร์มินัลไม่สำเร็จ");
  if (row.error) return backendText(row.error);
  if (row.exited && isRunTab(row.options?.taskId)) return "";
  if (row.exited) return isAgentTab(row.options?.taskId) ? T("The agent exited. Its transcript stays on the session.", "เอเจนต์จบแล้ว บันทึกการทำงานยังอยู่ที่เซสชัน") : T("The shell exited.", "เชลล์จบแล้ว");
  return "";
}

/** Tab signal → short note shown after the tab name in the panel ("Jackal · needs input"). */
export function signalNote(signal) {
  return signal === "attention" ? T("needs input", "รอคุณตอบ") : signal === "working" ? T("working", "กำลังทำงาน") : signal === "unread" ? T("new output", "มีข้อความใหม่") : "";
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
    ? T("Open a shell in " + esc(w.name) + ", or start an agent from Sessions.", "เปิดเชลล์ใน " + esc(w.name) + " หรือเริ่มเอเจนต์จากหน้าเซสชัน")
    : w?.folderless
      ? T("Attach a folder to this project to open a terminal.", "แนบโฟลเดอร์กับโปรเจกต์นี้ก่อนเพื่อเปิดเทอร์มินัล")
      : w?.sample
        ? T("The sample workspace has no folder, so it has no terminal.", "โปรเจกต์ตัวอย่างไม่มีโฟลเดอร์ จึงไม่มีเทอร์มินัล")
        : T("Open a project with a folder to use its terminal.", "เปิดโปรเจกต์ที่มีโฟลเดอร์เพื่อใช้เทอร์มินัล");
  const primary = ok
    ? '<button type="button" class="button primary" data-act="workspace-terminal" data-id="' + esc(w.id) + '">' + icon("terminal", 14) + T("Open terminal", "เปิดเทอร์มินัล") + "</button>"
    : w?.folderless
      ? '<button type="button" class="button primary" data-act="attach-project" data-id="' + esc(w.id) + '">' + icon("folder", 14) + T("Attach folder", "แนบโฟลเดอร์") + "</button>"
      : "";
  return (
    '<section class="tv-page"><div class="tv-empty" role="status">' +
    '<span class="tv-glyphbox" aria-hidden="true">' + icon("terminal", 20) + "</span>" +
    "<h2>" + T("No terminal open", "ยังไม่ได้เปิดเทอร์มินัล") + "</h2><p>" + line + "</p>" +
    '<div class="tv-empty-acts">' + primary +
    '<button type="button" class="button" data-act="nav" data-view="sessions">' + icon("people", 14) + T("Sessions", "เซสชัน") + "</button>" +
    "</div></div></section>"
  );
}
