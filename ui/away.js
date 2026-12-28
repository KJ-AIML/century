// While you were away: one card on Home and Projects when the owner comes back after half an hour or
// more, until they press Got it. One line per agent, the ones that stopped first. Every line is counted
// from the snapshot (`away`, store/away.rs) and the Needs you queue; nothing is written by an AI.
import { esc, icon, time } from "./visuals.js";
import { agentFace } from "./faces.js";
import { chatTh } from "./chat-th.js";

const L = (en, th) => (chatTh() ? th : en);
const ORDER = ["stopped", "waiting", "review", "done", "working"];
/** "A, B and 2 more": two titles say what it was about, the count says how much. */
const names = (cards) => cards.slice(0, 2).map((c) => c.title).join(L(", ", " และ ")) + (cards.length > 2 ? L(` and ${cards.length - 2} more`, ` กับอีก ${cards.length - 2} ใบ`) : "");

/**
 * One row per agent: `{ session, project, state, chip, text, at }`, or [] when there is no news.
 * `owner` is the Needs you queue (portfolio.js attentionItems().owner).
 */
export function awayRows(data, owner = []) {
  const away = data.away;
  if (!away) return [];
  const projects = new Map(data.workspaces.filter((p) => !p.sample).map((p) => [p.id, p]));
  const sessions = new Map(data.sessions.map((x) => [x.id, x]));
  const agents = new Map();
  const of = (id) => {
    const session = sessions.get(id);
    if (!session || !projects.has(session.workspaceId)) return null;
    if (!agents.has(id)) agents.set(id, { session, project: projects.get(session.workspaceId), review: [], done: [], waits: [], stopped: 0, saved: 0 });
    return agents.get(id);
  };
  const nobody = { session: null, project: null, review: [], done: [], waits: [], stopped: 0, saved: 0 };
  for (const card of away.cards || []) {
    if (!projects.has(card.workspaceId)) continue;
    const row = of(card.sessionId) || nobody;
    (card.done ? row.done : row.review).push(card);
  }
  for (const x of away.stopped || []) { const row = of(x.sessionId); if (row) row.stopped = x.at; }
  for (const x of away.saved || []) { const row = of(x.sessionId); if (row) row.saved = x.at; }
  for (const item of owner) {
    if (item.row.createdAt < away.from) continue;
    const row = of(item.session?.id);
    if (!row) continue;
    // A full context is why the agent stopped, not a question.
    const care = ["context", "failed", "swap", "held", "back"].includes(item.kind);
    if (!care) row.waits.push(item);
    else if (item.kind === "context" || item.session.context?.state === "limit") {
      row.stopped = item.row.createdAt;
      row.full = item.kind === "context";
      row.limit = !row.full;
    }
  }
  // Still at it: only worth a line for an agent that already has news, or saved work meanwhile.
  const rows = [...agents.values(), ...(nobody.review.length || nobody.done.length ? [nobody] : [])].map((a) => {
    const who = a.session ? a.session.name + ": " : "";
    const checks = a.review.length ? L(`${names(a.review)} ready for you to check`, `${names(a.review)} พร้อมให้คุณตรวจ`) : "";
    const done = a.done.length ? L(`finished ${names(a.done)}`, `ทำ ${names(a.done)} เสร็จ`) : "";
    const saved = a.saved ? L("saved its work to git", "บันทึกงานลง git แล้ว") : "";
    const say = (...parts) => (who + parts.filter(Boolean).join(L(", ", " · "))).trim();
    if (a.stopped) return { ...a, state: "stopped", chip: L("Stopped", "หยุดไป"), at: a.stopped,
      text: say(a.full ? L("stopped because its context was full", "หยุดเพราะบริบทเต็ม") : a.limit ? L("used up its plan limit", "ใช้โควตาหมด") : L("stopped working", "หยุดทำงาน"), checks, done, saved) };
    if (a.waits.length) return { ...a, state: "waiting", chip: L("Waits for you", "รอคุณตอบ"), at: a.waits[0].row.createdAt,
      text: say(L("asks: ", "ถามว่า ") + a.waits[0].row.label + (a.waits.length > 1 ? L(` and ${a.waits.length - 1} more`, ` กับอีก ${a.waits.length - 1} เรื่อง`) : ""), checks, done) };
    if (a.review.length) return { ...a, state: "review", chip: L("To check " + a.review.length, `รอตรวจ ${a.review.length} ใบ`), at: a.review[0].at, text: say(checks, done) };
    if (a.done.length) return { ...a, state: "done", chip: L("Done " + a.done.length, `เสร็จ ${a.done.length} ใบ`), at: a.done[0].at, text: say(done, saved) };
    return { ...a, state: "working", chip: a.session.status === "working" ? L("Working", "กำลังทำ") : L("Saved", "บันทึกแล้ว"), at: a.saved, text: say(saved) };
  });
  return rows.sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state) || b.at - a.at);
}

/** "last night 23:10", "today 09:12", "Mon 14:00". */
export function sinceWords(from, now = Date.now()) {
  const day = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const days = Math.round((day(now) - day(from)) / 86_400_000), late = new Date(from).getHours() >= 18;
  const when = days === 0 ? L("today", "วันนี้") : days === 1 ? (late ? L("last night", "เมื่อคืน") : L("yesterday", "เมื่อวาน"))
    : new Date(from).toLocaleDateString(chatTh() ? "th-TH" : undefined, { weekday: "short", day: "numeric", month: "short" });
  return L(`since ${when} ${time(from)}`, `ตั้งแต่${when} ${time(from)}`);
}

export function awayCard(s, owner) {
  const rows = awayRows(s.data, owner);
  if (!rows.length) return "";
  const target = (r) => r.state === "stopped" ? `data-act="session" data-id="${esc(r.session.id)}"`
    : r.state === "waiting" ? `data-act="nav" data-view="inbox" data-needs-tab="you"`
    : r.state === "review" ? `data-act="nav" data-view="inbox" data-needs-tab="check"`
    : r.state === "done" ? `data-act="task" data-id="${esc(r.done[0].taskId)}"` : `data-act="session" data-id="${esc(r.session.id)}"`;
  const faces = rows.filter((r) => r.session).slice(0, 8);
  return `<section class="aw" aria-labelledby="aw-h"><header><h2 id="aw-h">${esc(L("While you were away", "ระหว่างที่คุณไม่อยู่"))}</h2><span>${esc(sinceWords(s.data.away.from))}</span>` +
    `<button type="button" class="hm-btn button" data-act="away-seen">${icon("check", 14)}<span>${esc(L("Got it", "รับทราบ"))}</span></button></header>` +
    (faces.length ? `<div class="aw-table" aria-hidden="true">${faces.map((r) => `<span class="aw-seat"><span class="aw-chip" data-state="${r.state}">${esc(r.chip)}</span>${agentFace(r.session, "aw-face")}</span>`).join("")}</div>` : "") +
    `<ul>${rows.slice(0, 8).map((r) => `<li><button type="button" ${target(r)}><span class="aw-chip" data-state="${r.state}">${esc(r.chip)}</span>` +
      `<span class="aw-text">${esc(r.text)}</span>${r.project && r.project.id !== s.workspaceId ? `<span class="aw-place">${esc(r.project.name)}</span>` : ""}<time>${esc(time(r.at))}</time></button></li>`).join("")}</ul>` +
    (rows.length > 8 ? `<p class="aw-more">${esc(L(`and ${rows.length - 8} more agents`, `กับอีก ${rows.length - 8} เอเจนต์`))}</p>` : "") + "</section>";
}

const TOUCH_EVERY = 60_000;

/** Tell the board when the owner really uses this computer (at most once a minute), and Got it. */
export function installAway({ state, invoke, refresh, paint }) {
  let last = 0;
  const touch = (e) => {
    // Browsers also send a move when the page moves under a still pointer.
    if (!e.isTrusted || (e.type === "pointermove" && !e.movementX && !e.movementY) || Date.now() - last < TOUCH_EVERY) return;
    last = Date.now();
    invoke("presence.touch", {}).then((res) => (res?.back ? refresh() : null)).catch(() => {});
  };
  document.addEventListener("pointerdown", touch, true);
  document.addEventListener("keydown", touch, true);
  document.addEventListener("pointermove", touch, { capture: true, passive: true });
  document.addEventListener("click", (e) => {
    if (!e.target.closest?.('[data-act="away-seen"]')) return;
    e.preventDefault();
    e.stopPropagation();
    if (state.data) state.data.away = null;
    paint();
    invoke("away.seen", {}).catch(() => {}).then(() => refresh());
  }, true);
}
