// First-day list on Home: "Fill the table". Four steps that tick themselves from what the project
// already has. It shows in a new project (few cards and agents), goes away once the three required steps are done,
// and Hide puts it away for good. What a project finished or hid is kept on this computer.
import { btn, esc, icon } from "./visuals.js";
import { T } from "./chat-th.js";
import { mentionedSessions } from "./views.js";

const KEY = "century-first-day";
const NEW_CARDS = 10, NEW_AGENTS = 3;

function read() {
  try {
    const saved = JSON.parse(globalThis.window?.localStorage?.getItem(KEY) || "{}");
    return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
  } catch { return {}; }
}
/** "" while the list still counts, else "done" or "hidden". */
export const firstDayMark = (id) => (["done", "hidden"].includes(read()[id]) ? read()[id] : "");
export function markFirstDay(id, mark) {
  try { globalThis.window?.localStorage?.setItem(KEY, JSON.stringify({ ...read(), [id]: mark })); } catch {}
}

/** One agent wrote to another: addressed to it, tagged with @, or an answer to what it said. */
export function agentsTalked(messages, agents) {
  const ids = new Set(agents.map((x) => x.id)), author = new Map(messages.map((m) => [m.id, m.sessionId]));
  return messages.some((m) => ids.has(m.sessionId) &&
    [m.recipientId, author.get(m.replyTo), author.get(m.quoteOf), ...mentionedSessions(m.body, agents).map((x) => x.id)]
      .some((other) => ids.has(other) && other !== m.sessionId));
}

/** The four steps, or null when the list has no place here. */
export function firstDaySteps(s, w, agents, cards, messages) {
  const local = agents.filter((x) => !x.roomPeer);
  if (!w || w.sample || firstDayMark(w.id)) return null;
  const all = cards.length + (s.data?.archivedTasks || []).filter((c) => c.workspaceId === w.id).length;
  if (all > NEW_CARDS || agents.length > NEW_AGENTS) { markFirstDay(w.id, "done"); return null; } // past its first day, for good
  return {
    first: local[0] || null,
    second: local[1] || null,
    talked: local.length > 1 && agentsTalked(messages, local),
    computer: agents.some((x) => x.roomPeer) || Boolean(s.spacesList?.length),
  };
}

export function firstDayCard(s, w, agents, cards, messages) {
  const steps = firstDaySteps(s, w, agents, cards, messages);
  if (!steps) return "";
  if (steps.first && steps.second && steps.talked) { markFirstDay(w.id, "done"); return ""; }
  const who = (x) => [x.name, x.provider].filter(Boolean).join(" · ");
  const general = cards.find((c) => /^#general\b/i.test(c.title));
  const a = steps.first?.name || "Crab", b = steps.second?.name || "Hussle";
  const start = (label) => btn(label, "new-session", { cls: "hm-btn primary" });
  const room = general ? btn(T("Open #general", "เปิด #general"), "task", { id: general.id, cls: "hm-btn primary" })
    : btn(T("Open group chat", "เปิดห้องแชทรวม"), "open-group-chat", { id: w.id, cls: "hm-btn primary" });
  const rows = [
    [steps.first, T("Start your first agent", "เริ่มเอเจนต์ตัวแรก"), steps.first ? who(steps.first) : T("Claude, Codex or another tool you use", "Claude, Codex หรือเครื่องมืออื่นที่คุณใช้"), start(T("New session", "เซสชันใหม่"))],
    [steps.second, T("Start a second one", "เริ่มตัวที่สอง"), steps.second ? who(steps.second) : T("Another provider gives you a second opinion", "ใช้คนละผู้ให้บริการจะได้อีกมุมมอง"), start(T("New session", "เซสชันใหม่"))],
    [steps.talked, T("Let one ask the other", "ให้ตัวหนึ่งถามอีกตัว"),
      general ? T(`Post in #general: “@${a} ask @${b} to check this”`, `โพสต์ใน #general: “@${a} ให้ @${b} ช่วยตรวจ”`) : T(`Post in the group chat: “@${a} ask @${b} to check this”`, `โพสต์ในห้องแชทรวม: “@${a} ให้ @${b} ช่วยตรวจ”`), room],
  ];
  const next = rows.findIndex(([done]) => !done);
  rows.push([steps.computer, T("Add your other computer", "เพิ่มเครื่องอื่นของคุณ"), steps.computer ? T("Connected through a Space", "เชื่อมผ่าน Space แล้ว") : T("Optional", "ไม่บังคับ"),
    btn(T("Set up", "ตั้งค่า"), "settings-page", { id: "relay", cls: "hm-ghost" })]);
  const done = rows.filter(([on]) => on).length;
  return `<section class="fd" aria-labelledby="fd-h"><header><h2 id="fd-h">${esc(T("Fill the table", "ชวนเอเจนต์มานั่งให้ครบโต๊ะ"))}</h2>` +
    `<span class="fd-n" aria-label="${esc(T(`${done} of 4 done`, `เสร็จแล้ว ${done} จาก 4`))}">${done} / 4</span>` +
    `<button type="button" class="hm-ghost" data-first-day-hide="${esc(w.id)}">${esc(T("Hide", "ซ่อน"))}</button></header><ol>` +
    rows.map(([on, title, sub, action], i) => `<li${on ? ' class="is-done"' : ""}><span class="fd-tick" aria-hidden="true">${on ? icon("check", 12) : ""}</span>` +
      `<span class="fd-text"><b>${esc(title)}${on ? `<span class="sr-only"> ${esc(T("done", "เสร็จแล้ว"))}</span>` : ""}</b><small>${esc(sub)}</small></span>${!on && (i === next || i === 3) ? action : ""}</li>`).join("") +
    "</ol></section>";
}

export function installFirstDay({ paint, announce }) {
  document.addEventListener("click", (e) => {
    const hide = e.target.closest?.("[data-first-day-hide]");
    if (!hide) return;
    e.preventDefault();
    e.stopPropagation();
    markFirstDay(hide.dataset.firstDayHide, "hidden");
    paint();
    announce(T("List hidden.", "ซ่อนรายการแล้ว"));
  }, true);
}
