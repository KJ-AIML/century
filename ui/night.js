// The night shift and routines (src-tauri/src/store/night.rs): tick the cards that may be worked on
// while you are away, who does each and when to stop; in the morning the same page says what came of it.
// Everything runs on this computer, so only agents Century runs here can be chosen.
//
// A Space whose folder is this project adds the cards of its #task-board; they are read by all-boards.js.
//
// Data: `snapshot.night` = {shifts, cards, routines}. What agents and cards say goes through esc().
import { goesOn } from "./requests.js";
import { btn, esc, icon, projectStages } from "./visuals.js";
import { agentFace } from "./faces.js";
import { attentionItems } from "./portfolio.js";
import { boardSpaces, detailOf } from "./all-boards.js";
import { T, chatTh } from "./chat-th.js";

const RULES = { keep: 30, usd: 3, startMin: 1380, endMin: 420, nightly: 0, state: "off", startsAt: 0, endsAt: 0, lastFrom: 0, lastUntil: 0, note: "" };
const DAYS = [["Mon", "จ."], ["Tue", "อ."], ["Wed", "พ."], ["Thu", "พฤ."], ["Fri", "ศ."], ["Sat", "ส."], ["Sun", "อา."]];
const bit = (i) => 1 << ((i + 1) % 7); // Sunday is bit 0, as SQLite counts

const isInApp = (x) => x?.runner === "in_app" || (!x?.runner && String(x?.locator || "").includes(" · in Century · "));
/** Agents Century can start by itself on this computer. */
export const nightAgents = (data, ws) => (data?.sessions || []).filter((x) => x.workspaceId === ws && !x.roomPeer && x.mode !== "sample" && (x.mode === "managed" || isInApp(x)));
export const shiftOf = (data, ws) => ({ ...RULES, ...((data?.night?.shifts || []).find((x) => x.workspaceId === ws) || {}) });
const cardsOf = (data, ws) => (data?.night?.cards || []).filter((x) => x.workspaceId === ws);
const routinesOf = (data, ws) => (data?.night?.routines || []).filter((x) => x.workspaceId === ws);

/** Agents at work in a shift: their questions wait for its end without a notice. */
export const quietAgents = (data) => {
  const on = new Set((data?.night?.shifts || []).filter((x) => x.state === "running").map((x) => x.workspaceId));
  return new Set((data?.night?.cards || []).filter((c) => on.has(c.workspaceId) && c.picked).map((c) => c.sessionId));
};

/** Cards a shift can take: open ones of the project, without channels, routines and what waits for a check. */
export function shiftCards(data, ws) {
  const channels = new Set((data.localSpaces?.channels || []).map((c) => c.localTaskId)), own = new Set(routinesOf(data, ws).map((r) => r.taskId));
  const review = new Set((data.review || []).map((r) => r.taskId)), stages = projectStages(data, ws);
  return (data.tasks || []).filter((t) => t.workspaceId === ws && !String(t.title).startsWith("#") && !channels.has(t.id) && !own.has(t.id) && !review.has(t.id) && !stages.find((x) => x.stage === t.stage)?.done);
}

/** The Spaces whose folder is this project. */
export const nightSpaces = (s, ws) => {
  const here = new Set((s.data?.localSpaces?.spaces || []).filter((x) => x.workspaceId === ws).map((x) => x.spaceId));
  return boardSpaces(s).filter((sp) => here.has(sp.id));
};
/** The Space cards a shift can take: what nobody else works on. A card in the shift stays listed when its board can't be read. */
export function spaceCards(s, ws) {
  const agents = new Set(nightAgents(s.data, ws).map((x) => x.id)), rows = cardsOf(s.data, ws).filter((c) => c.spaceId && c.picked);
  const running = shiftOf(s.data, ws).state === "running", seen = new Set();
  const free = (c) => c.stage === "open" || c.stage === "in_progress" && (!c.assigneeId || agents.has(c.assigneeId));
  const read = nightSpaces(s, ws).flatMap((sp) => {
    const cards = detailOf(s, sp.id)?.boardCards;
    if (cards) seen.add(sp.id);
    return (cards || []).filter((c) => free(c) || running && rows.some((r) => r.taskId === c.id)).map((c) => ({ id: c.id, title: c.title, spaceId: sp.id, rank: c.rank || 0, assignee: c.assignee || "", assigneeId: c.assigneeId || "" }));
  });
  const kept = rows.filter((r) => (running || !seen.has(r.spaceId)) && !read.some((c) => c.id === r.taskId));
  return [...read, ...kept.map((r) => ({ id: r.taskId, title: r.title, spaceId: r.spaceId, rank: 0, assignee: "", assigneeId: "" }))];
}

/** Questions of the agents at work, by session: `{words, stopped}`. A permission or a menu stops an agent; a question it left does not. */
export function nightAsks(data, ws) {
  const out = new Map(), sent = new Set(cardsOf(data, ws).filter((c) => c.picked && c.state === "sent").map((c) => c.sessionId));
  for (const { kind, row, request, session } of attentionItems(data).owner) {
    if (!sent.has(session?.id) || row.status === "sending" || !["approval", "terminal", "prompt", "input"].includes(kind)) continue;
    const left = kind === "input" || kind === "prompt" && (request.source === "ask" || request.spec.ask || goesOn(request));
    out.set(session.id, [...(out.get(session.id) || []), { words: row.label || "", stopped: !left }]);
  }
  for (const list of out.values()) list.sort((a, b) => Number(b.stopped) - Number(a.stopped));
  return out;
}

const hm = (min) => String(Math.floor(min / 60)).padStart(2, "0") + ":" + String(min % 60).padStart(2, "0");
const minutes = (text) => { const m = /^(\d{1,2}):(\d{2})/.exec(text || ""); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const clock = (at) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(at);
const when = (at) => (new Date(at).toDateString() === new Date().toDateString() ? "" : new Intl.DateTimeFormat(chatTh() ? "th" : "en", { weekday: "short" }).format(at) + " ") + clock(at);

/** "every day", "weekdays" or "Mon, Fri". */
export function dayWords(days) {
  if (days === 127) return T("Every day", "ทุกวัน");
  if (days === 62) return T("Weekdays", "จันทร์ถึงศุกร์");
  return DAYS.filter((_, i) => days & bit(i)).map(([en, th]) => T(en, th)).join(T(", ", " "));
}

const WHY = {
  line: () => T("Waiting: its plan is at the part you keep", "รอก่อน โควตาเหลือเท่าที่กันไว้แล้ว"),
  hold: () => T("Waiting: this agent is on hold", "รอก่อน เอเจนต์ตัวนี้พักอยู่"),
  offline: () => T("Waiting: the Space can't be read now", "รอก่อน ตอนนี้อ่านบอร์ดของ Space ไม่ได้"),
  taken: () => T("Somebody else is on it", "มีคนอื่นทำอยู่แล้ว"),
  finished: () => T("Finished on the board already", "บนบอร์ดทำเสร็จแล้ว"),
  gone: () => T("No longer on the board", "ไม่อยู่บนบอร์ดแล้ว"),
  channel: () => T("Its agent is in no channel of the Space", "เอเจนต์ไม่ได้อยู่ในแชนเนลของ Space"),
  start: () => T("Couldn't start its agent. Tick again to retry", "เปิดเอเจนต์ไม่ได้ เอาติ๊กออกแล้วติ๊กใหม่เพื่อลองอีกครั้ง"),
};
const DOWN = new Set(["offline", "stopped", "failed"]);

/** What became of one card: `{words, tone}`. */
export function cardState(card, session, running, asks = []) {
  if (card.state === "done") return { words: T(`Answered ${clock(card.doneAt)}`, `ตอบแล้ว ${clock(card.doneAt)}`), tone: "ok" };
  if (card.state === "held") return { words: (WHY[card.note] || WHY.line)(), tone: "warn" };
  if (card.state !== "sent") return { words: running ? T("Next in line", "รอคิว") : T("Not started", "ยังไม่ได้เริ่ม"), tone: "" };
  if (session && DOWN.has(session.status)) return { words: T("Stopped before it answered", "หยุดไปก่อนตอบ"), tone: "warn" };
  if (running && asks[0]?.stopped) return { words: T("Stopped until you answer", "หยุดรอคุณตอบ"), tone: "warn" };
  if (running && asks.length) return { words: T(`Working, ${asks.length} question${asks.length === 1 ? "" : "s"}`, `ทำต่ออยู่ มี ${asks.length} คำถาม`), tone: "" };
  return running ? { words: T(`Working since ${clock(card.sentAt)}`, `ทำอยู่ตั้งแต่ ${clock(card.sentAt)}`), tone: "work" } : { words: T("No answer by the end", "หมดกะแล้วยังไม่ตอบ"), tone: "warn" };
}

const flag = ({ words, tone }) => `<span class="nt-flag" data-tone="${tone}">${esc(words)}</span>`;
const place = (x) => x.worktree ? T("its own workspace", "พื้นที่แยกของตัวเอง") : T("the project folder", "โฟลเดอร์โปรเจกต์");
const options = (agents, chosen) => agents.map((x) => `<option value="${esc(x.id)}"${x.id === chosen ? " selected" : ""}>${esc(x.name)}</option>`).join("");

/** Opens a card where it lives: here, or on its Space's board. */
const openCard = (id, spaceId, answerId = "") => btn(T("Open card", "เปิดการ์ด"), spaceId ? "ab-open" : "task", { id, cls: "ny-ghost", attrs: spaceId ? `data-place="${esc(spaceId)}"` : answerId ? `data-at="${esc(answerId)}"` : "" });

function cardRow(s, ws, task, agents, shift, { places, asks }) {
  const running = shift.state === "running", row = cardsOf(s.data, ws).find((x) => x.taskId === task.id);
  const on = Boolean(row?.picked && (running || row.state !== "done")), fixed = running && row && ["sent", "done"].includes(row.state);
  const member = !row && task.spaceId ? agents.find((x) => x.id === task.assigneeId)?.id : !row && (s.data.participants || []).find((p) => p.taskId === task.id && agents.some((x) => x.id === p.sessionId))?.sessionId;
  const session = agents.find((x) => x.id === (row?.sessionId || member));
  const has = session ? `${session.name} · ${place(session)}` : task.assignee ? T(`Assigned to ${task.assignee}`, `มอบให้ ${task.assignee}`) : T("Nobody has it yet", "ยังไม่มีคนทำ");
  const small = places ? `${task.spaceId ? T("Space board", "บอร์ดของ Space") : T("This computer", "เครื่องนี้")} · ${has}` : has;
  const open = fixed && row.state === "sent" && !DOWN.has(session?.status) ? asks.get(row.sessionId) || [] : [];
  const space = task.spaceId ? ` data-space="${esc(task.spaceId)}"` : "";
  const label = T(`Work on ${task.title} tonight`, `ทำ ${task.title} คืนนี้`);
  return `<li class="mm-row nt-row" data-card="${esc(task.id)}"><input type="checkbox" data-night="pick" data-id="${esc(task.id)}" data-session="${esc(session?.id || "")}"${space} aria-label="${esc(label)}"${on ? " checked" : ""}${!session || fixed ? " disabled" : ""}>` +
    `${session ? agentFace(session, "mm-face") : '<span class="mm-face"></span>'}<div class="mm-say"><strong>${esc(task.title)}</strong><small>${esc(small)}</small>${open[0]?.words ? `<small class="nt-ask">${esc(T("Asks: ", "ถามว่า "))}${esc(open[0].words)}</small>` : ""}</div>` +
    `<div class="mm-acts">${running && on ? flag(cardState(row, session, true, open)) : ""}` +
    (fixed ? (open.length ? btn(T("Answer", "ไปตอบ"), "needs-you", { cls: "ny-ghost" }) : "") + openCard(task.id, task.spaceId)
      : `<select class="nt-pick" data-night="agent" data-id="${esc(task.id)}"${space} aria-label="${esc(T(`Who does ${task.title}`, `ให้ใครทำ ${task.title}`))}"><option value="" disabled${session ? "" : " selected"}>${esc(T("Choose an agent", "เลือกเอเจนต์"))}</option>${options(agents, session?.id)}</select>`) + "</div></li>";
}

function rules(shift) {
  const pick = (key, list, label) => `<select id="nt-${key}" data-night="${key}" aria-label="${esc(label)}">${[...new Set([...list, shift[key]])].sort((a, b) => a - b).map((n) => `<option value="${n}"${n === shift[key] ? " selected" : ""}>${esc(key === "usd" ? (n ? "$" + n : T("No limit", "ไม่จำกัด")) : n + "%")}</option>`).join("")}</select>`;
  const time = (key, label) => `<input type="time" id="nt-${key}" data-night="${key}" data-draft="night-${key}" value="${hm(shift[key])}" aria-label="${esc(label)}" required>`;
  const row = (label, right, title = "") => `<div class="nt-rule"${title ? ` title="${esc(title)}"` : ""}><dt>${esc(label)}</dt><dd>${right}</dd></div>`;
  const l = { keep: T("Stop when the plan is down to", "หยุดเมื่อโควตาเหลือ"), usd: T("Most to spend per API key agent", "ค่า API สูงสุดต่อเอเจนต์"), start: T("Starts", "เริ่มกะ"), end: T("Ends", "เลิกกะ") };
  return `<dl class="nt-rules">${row(l.keep, pick("keep", [10, 20, 30, 40, 50], l.keep))}${row(l.usd, pick("usd", [0, 1, 3, 5, 10, 20], l.usd), T("Counted every 15 minutes from the CLI's own records.", "นับทุก 15 นาทีจากบันทึกของ CLI"))}` +
    row(T("Questions", "คำถาม"), `<strong>${esc(T("Kept for the end", "เก็บไว้ถามตอนเช้า"))}</strong>`, T("They wait in Needs you. No notice until the shift ends.", "รออยู่ในหน้า รอคุณอยู่ และไม่แจ้งเตือนจนกว่าจะเลิกกะ")) +
    row(T("Merging into main", "รวมเข้า main"), `<strong>${esc(T("Told not to", "สั่งไว้ว่าห้ามทำ"))}</strong>`, T("Every agent is told so with its card. Century can't stop a command it runs itself.", "Century บอกเอเจนต์ทุกตัวพร้อมการ์ด แต่ห้ามคำสั่งที่มันรันเองไม่ได้")) +
    `${row(l.start, time("startMin", l.start))}${row(l.end, time("endMin", l.end))}</dl>`;
}

function lastNight(s, ws, shift) {
  if (shift.state === "running" || !shift.lastUntil) return "";
  const cards = cardsOf(s.data, ws).filter((c) => c.sentAt >= shift.lastFrom || c.state === "held");
  if (!cards.length) return "";
  const asked = attentionItems(s.data).owner.filter((x) => cards.some((c) => c.sessionId === x.session?.id)).length;
  const rows = cards.map((c) => {
    const session = s.data.sessions.find((x) => x.id === c.sessionId);
    return `<li class="mm-row" data-result="${esc(c.taskId)}">${session ? agentFace(session, "mm-face") : ""}<div class="mm-say"><strong>${esc(c.title)}</strong>${c.answer ? `<small class="nt-said">${esc(c.answer)}</small>` : ""}</div>` +
      `<div class="mm-acts">${flag(cardState(c, session, false))}${openCard(c.taskId, c.spaceId, c.answerId)}</div></li>`;
  });
  return `<section aria-labelledby="nt-last"><h2 id="nt-last">${esc(T(`Last shift, ${when(shift.lastFrom)} to ${clock(shift.lastUntil)}`, `กะที่แล้ว ${when(shift.lastFrom)} ถึง ${clock(shift.lastUntil)}`))}</h2>` +
    (asked ? `<p class="mm-strip nt-asked">${icon("ask", 14)}<span>${esc(T(asked === 1 ? "1 thing waits for your answer" : `${asked} things wait for your answer`, `มี ${asked} เรื่องรอคุณตอบ`))}</span>${btn(T("Answer", "ไปตอบ"), "needs-you", { cls: "ny-ghost" })}</p>` : "") +
    `<ul class="mm-list">${rows.join("")}</ul></section>`;
}

const RUN = {
  sent: (r) => T(`working since ${when(r.at)}`, `ทำอยู่ตั้งแต่ ${when(r.at)}`),
  done: (r) => T(`last done ${when(r.at)}`, `ทำล่าสุด ${when(r.at)}`),
  failed: (r) => T(`no answer ${when(r.at)}`, `ไม่ตอบ ${when(r.at)}`),
  missed: (r) => T(`missed ${when(r.at)}: Century was closed or the computer slept`, `พลาดรอบ ${when(r.at)} เพราะ Century ปิดอยู่หรือเครื่องหลับ`),
  held: (r) => T(`held ${when(r.at)}: ${r.note === "hold" ? "the agent is on hold" : "at your stop line"}`, `พักรอบ ${when(r.at)} เพราะ${r.note === "hold" ? "เอเจนต์พักอยู่" : "ถึงเส้นหยุด"}`),
  skipped: (r) => r.note === "busy" ? T(`skipped ${when(r.at)}: still on the run before`, `ข้ามรอบ ${when(r.at)} เพราะยังทำรอบก่อนไม่เสร็จ`) : T(`skipped ${when(r.at)}: nothing new`, `ข้ามรอบ ${when(r.at)} เพราะไม่มีอะไรใหม่`),
};

function routineRow(s, r) {
  const session = s.data.sessions.find((x) => x.id === r.sessionId), last = r.runs?.[0], on = Boolean(r.enabled);
  const item = (label, act, glyph, cls = "ss-mi", id = r.id, extra = "") => btn(label, act, { id, cls, glyph, attrs: `role="menuitem" ${extra}` });
  const menu = item(T("Run now", "ทำเลยตอนนี้"), "night-run", "play") + item(T("Edit", "แก้ไข"), "night-edit", "pencil") +
    (r.taskId && s.data.tasks.some((t) => t.id === r.taskId) ? item(T("Open its card", "เปิดการ์ด"), "task", "card", "ss-mi", r.taskId, last?.answerId ? `data-at="${esc(last.answerId)}"` : "") : "") +
    "<hr>" + item(T("Delete", "ลบ"), "night-remove", "trash", "ss-mi danger-text");
  const small = [session?.name, `${dayWords(r.days)} ${hm(r.atMin)}`, r.onlyNew ? T("skipped when nothing is new", "ข้ามเมื่อไม่มีอะไรใหม่") : "", last ? RUN[last.state]?.(last) : ""].filter(Boolean).join(" · ");
  const off = r.offReason === "fails" ? `<small class="nt-off">${esc(T("Turned itself off after 3 runs without an answer", "ปิดตัวเองเพราะไม่ตอบ 3 รอบติดกัน"))}</small>` : "";
  return `<li class="mm-row" data-routine="${esc(r.id)}">${session ? agentFace(session, "mm-face") : ""}<div class="mm-say"><strong>${esc(r.title)}</strong><small>${esc(small)}</small>${off}</div><div class="mm-acts">` +
    `<button type="button" class="ap-switch${on ? " is-on" : ""}" role="switch" aria-checked="${on}" aria-label="${esc(r.title)}" data-act="night-enable" data-id="${esc(r.id)}"></button>` +
    `<details class="hm-menu mm-menu" data-expand="routine-menu-${esc(r.id)}"><summary class="hm-icon" title="${esc(T("More", "เพิ่มเติม"))}" aria-label="${esc(T("More actions", "คำสั่งเพิ่มเติม"))}: ${esc(r.title)}">${icon("dots", 14)}</summary><div class="hm-menu-pop" role="menu">${menu}</div></details></div></li>`;
}

export function nightPage(s, ws = s.workspaceId) {
  const w = s.data.workspaces.find((x) => x.id === ws);
  const frame = (body, tools = "") => `<section class="ny mm nt" aria-labelledby="nt-h"><header class="ny-head"><h1 id="nt-h">${esc(T("Night shift", "กะกลางคืน"))}</h1>` +
    `<span class="ny-topic">${esc(T("Leave work with them, check it in the morning", "ฝากงานไว้ แล้วกลับมาตรวจตอนเช้า"))}</span><div class="ny-acts-h">${tools}</div></header><div class="mm-body">${body}</div></section>`;
  if (!w || w.sample || w.folderless) return frame(`<div class="ny-empty"><span class="ny-glyphbox" aria-hidden="true">${icon("moon", 20)}</span><h2>${esc(T("This project has no folder", "โปรเจกต์นี้ยังไม่มีโฟลเดอร์"))}</h2><p>${esc(T("Agents need a project folder to work in.", "เอเจนต์ต้องมีโฟลเดอร์งานก่อนจึงเริ่มได้"))}</p></div>`);
  const shift = shiftOf(s.data, ws), agents = nightAgents(s.data, ws), tasks = shiftCards(s.data, ws), cards = cardsOf(s.data, ws);
  const running = shift.state === "running", planned = shift.state === "planned";
  // A card that is in the shift stays in its list, also when it moved to review meanwhile.
  const listed = running ? [...tasks, ...s.data.tasks.filter((t) => !tasks.includes(t) && cards.some((c) => c.taskId === t.id && c.picked))] : tasks;
  const spaces = nightSpaces(s, ws), shared = spaceCards(s, ws), all = [...shared, ...listed], more = { places: spaces.length > 0 || shared.length > 0, asks: running ? nightAsks(s.data, ws) : new Map() };
  const go = (label, action, cls = "ny-btn", more = {}) => btn(label, "night-go", { id: action, cls, ...more });
  const nightly = btn(T("Every night", "ทำทุกคืน"), "night-nightly", { cls: "ny-btn" + (shift.nightly ? " is-on" : ""), glyph: shift.nightly ? "check" : "", attrs: `aria-pressed="${Boolean(shift.nightly)}"` });
  const tools = nightly + (running ? go(T("End the shift", "เลิกกะเลย"), "stop") : planned ? go(T("Cancel", "ยกเลิก"), "stop") : go(T(`Start at ${hm(shift.startMin)}`, `เริ่มกะ ${hm(shift.startMin)}`), "plan", "ny-btn is-primary"));
  const strip = (text, more = "") => `<p class="mm-strip" role="status">${icon("info", 14)}<span>${esc(text)}</span>${more}</p>`;
  const now = go(T("Start now", "เริ่มเลย"), "now", "ny-ghost");
  const picked = cards.filter((c) => c.picked), done = picked.filter((c) => c.state === "done").length;
  const status = running ? strip(T(`On shift until ${when(shift.endsAt)}. ${done} of ${picked.length} answered. The computer stays awake; keep the lid open and the power in.`, `กำลังทำงานถึง ${when(shift.endsAt)} ตอบแล้ว ${done} จาก ${picked.length} ใบ เครื่องจะไม่หลับเอง แต่ต้องเปิดฝาเครื่องและเสียบปลั๊กทิ้งไว้`))
    : (shift.note === "missed" ? strip(T("The last shift did not start: Century was closed or the computer slept at that time.", "กะที่แล้วไม่ได้เริ่ม เพราะ Century ปิดอยู่หรือเครื่องหลับตอนนั้น"), now)
      : shift.note === "empty" ? strip(T("The last shift did not start: no card was ticked.", "กะที่แล้วไม่ได้เริ่ม เพราะไม่ได้ติ๊กการ์ดไว้")) : "") +
      (planned ? strip(T(`Starts ${when(shift.startsAt)}. Leave Century open and the computer on.`, `เริ่ม ${when(shift.startsAt)} เปิด Century และเครื่องทิ้งไว้`), now) : "");
  const stopped = [...more.asks.values()].filter((x) => x[0].stopped).length, later = [...more.asks.values()].flat().filter((x) => !x.stopped).length;
  const asked = stopped || later ? `<p class="mm-strip nt-asked" role="status">${icon("ask", 14)}<span>${esc([
    stopped ? T(stopped === 1 ? "1 agent is stopped until you answer." : `${stopped} agents are stopped until you answer.`, `เอเจนต์ ${stopped} ตัวหยุดรอคุณตอบ`) : "",
    later ? T(`${later}${stopped ? " more" : ""} question${later === 1 ? "" : "s"} can wait until morning.`, `${stopped ? "อีก " : ""}${later} คำถามรอถึงเช้าได้`) : ""].filter(Boolean).join(" "))}</span>${btn(T("Answer", "ไปตอบ"), "needs-you", { cls: "ny-ghost" })}</p>` : "";
  const unread = spaces.filter((sp) => !detailOf(s, sp.id)), failed = unread.filter((sp) => s.boards?.[sp.id]?.error);
  const names = (list) => list.map((sp) => sp.name).join(", ");
  const boards = unread.length ? `<p class="mm-sub" role="status">${esc(failed.length ? T(`Could not read the board of ${names(failed)}.`, `อ่านบอร์ดของ ${names(failed)} ไม่ได้`) : T(`Reading the board of ${names(unread)}…`, `กำลังอ่านบอร์ดของ ${names(unread)}…`))}</p>` : "";
  const list = all.length ? `<ul class="mm-list">${all.map((t) => cardRow(s, ws, t, agents, shift, more)).join("")}</ul>` +
      (!agents.length ? `<p class="mm-sub">${esc(T("No agent runs in Century on this computer yet. Add one to hand out work.", "ยังไม่มีเอเจนต์ที่ Century รันบนเครื่องนี้ เพิ่มก่อนแล้วค่อยแจกงาน"))}</p>` : "")
    : `<p class="mm-sub">${esc(T("No open cards in this project.", "โปรเจกต์นี้ไม่มีการ์ดที่ค้างอยู่"))}</p>`;
  const routines = routinesOf(s.data, ws);
  const add = btn(T("Add a routine", "เพิ่มงานประจำ"), "night-add", { cls: "ny-btn", glyph: "plus", attrs: agents.length ? "" : "disabled" });
  return frame(status + asked + lastNight(s, ws, shift) +
    `<div class="nt-top"><section aria-labelledby="nt-cards"><h2 id="nt-cards">${esc(running ? T("Tonight", "คืนนี้") : T("Work for tonight", "งานที่ทำได้คืนนี้"))}</h2>${list}${boards}</section>` +
    `<section aria-labelledby="nt-rules"><h2 id="nt-rules">${esc(T("Rules of the shift", "กฎของกะ"))}</h2>${rules(shift)}</section></div>` +
    `<section aria-labelledby="nt-routines"><div class="nt-h2"><h2 id="nt-routines">${esc(T("Routines", "งานประจำ"))}</h2>${add}</div>` +
    (routines.length ? `<ul class="mm-list">${routines.map((r) => routineRow(s, r)).join("")}</ul>` : `<p class="mm-sub">${esc(T("An agent can do the same job at set times: a morning summary, a dependency check.", "ให้เอเจนต์ทำงานเดิมตามเวลาได้ เช่น สรุปงานตอนเช้า หรือเช็ก dependency"))}</p>`) + "</section>", tools);
}

export function routineDialog(s) {
  const d = s.dialog, agents = nightAgents(s.data, d.workspaceId), days = d.days ?? 62;
  const field = (label, body) => `<label><span>${esc(label)}</span>${body}</label>`;
  return `<div class="modal-inner nt-dialog" data-dialog="routine"><div class="modal-head"><h2 id="modal-title">${esc(d.id ? T("Edit routine", "แก้งานประจำ") : T("Add a routine", "เพิ่มงานประจำ"))}</h2>` +
    `<button type="button" class="icon-button" data-act="close-modal" title="${esc(T("Close", "ปิด"))}" aria-label="${esc(T("Close", "ปิด"))}">${icon("x")}</button></div><form class="form-grid" data-form="routine">` +
    field(T("Name", "ชื่อ"), `<input name="title" required maxlength="120" autocomplete="off" autofocus placeholder="${esc(T("Morning summary", "สรุปงานเช้า"))}" value="${esc(d.title || "")}">`) +
    field(T("What to do", "ให้ทำอะไร"), `<textarea name="body" rows="4" required maxlength="4000" placeholder="${esc(T("Read last night's commits and tell me what changed, in five lines.", "อ่าน commit เมื่อคืนแล้วสรุปว่ามีอะไรเปลี่ยน ไม่เกินห้าบรรทัด"))}">${esc(d.body || "")}</textarea>`) +
    `<div class="nt-pair">${field(T("Agent", "เอเจนต์"), `<select name="sessionId" required>${options(agents, d.sessionId)}</select>`)}${field(T("Time", "เวลา"), `<input type="time" name="at" required value="${hm(d.atMin ?? 510)}">`)}</div>` +
    `<fieldset class="nt-days"><legend>${esc(T("Days", "วัน"))}</legend>${DAYS.map(([en, th], i) => `<label><input type="checkbox" name="day" value="${bit(i)}"${days & bit(i) ? " checked" : ""}><span>${esc(T(en, th))}</span></label>`).join("")}</fieldset>` +
    `<label class="nt-new"><input type="checkbox" name="onlyNew"${d.onlyNew ?? 1 ? " checked" : ""}><span>${esc(T("Skip it when there is no new commit or post since last time", "ข้ามเมื่อไม่มี commit หรือโพสต์ใหม่ตั้งแต่ครั้งก่อน"))}</span></label>` +
    `<p class="form-hint">${esc(T("Runs on this computer while Century is open. A time that was missed is not made up for. Answers go on the routine's own card.", "ทำบนเครื่องนี้ตอนที่เปิด Century อยู่ รอบที่พลาดจะไม่ทำย้อนหลัง คำตอบอยู่ในการ์ดของงานนั้น"))}</p>` +
    `<div id="modal-error" class="form-error" role="alert" hidden></div><div class="modal-foot"><button type="button" class="button" data-act="close-modal">${esc(T("Cancel", "ยกเลิก"))}</button><button type="submit" class="button primary">${esc(T("Save", "บันทึก"))}</button></div></form></div>`;
}

function routineFields(form) {
  const f = new FormData(form), at = minutes(String(f.get("at")));
  return { sessionId: String(f.get("sessionId") || ""), title: String(f.get("title")), body: String(f.get("body")), days: f.getAll("day").reduce((sum, x) => sum + Number(x), 0),
    ...(at === null ? {} : { atMin: at }), onlyNew: f.has("onlyNew") };
}

export function installNight({ state, invoke, refresh, announce, detailError, confirm, app }) {
  const ws = () => state.workspaceId;
  const run = (op, payload, said) => invoke(op, payload).then(async () => { await refresh(); if (said) announce(said); });
  const routine = (id) => (state.data.night?.routines || []).find((r) => r.id === id);
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act^="night-"]');
    if (!b || b.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    b.closest("details.hm-menu")?.removeAttribute("open");
    const id = b.dataset.id || "", r = routine(id), shift = shiftOf(state.data, ws());
    const work = {
      "night-go": () => run("desktop.nightGo", { workspaceId: ws(), action: id }, id === "now" ? T("The shift has started.", "เริ่มกะแล้ว")
        : id === "plan" ? T(`The shift starts at ${hm(shift.startMin)}.`, `จะเริ่มกะตอน ${hm(shift.startMin)}`) : shift.state === "running" ? T("The shift has ended. Agents finish what they have in hand.", "เลิกกะแล้ว เอเจนต์จะทำใบที่ถืออยู่ให้จบ") : T("The shift is cancelled.", "ยกเลิกกะแล้ว")),
      "night-nightly": () => run("desktop.nightShift", { workspaceId: ws(), nightly: !shift.nightly }, shift.nightly ? T("No longer every night.", "ไม่ทำทุกคืนแล้ว") : T(`Every night at ${hm(shift.startMin)}, with the cards you ticked.`, `ทุกคืนเวลา ${hm(shift.startMin)} ตามการ์ดที่ติ๊กไว้`)),
      "night-add": () => app.openDialog({ type: "routine", workspaceId: ws() }),
      "night-edit": () => r && app.openDialog({ type: "routine", ...r }),
      "night-enable": () => run("desktop.routineEnable", { id, enabled: !r?.enabled }),
      "night-run": () => run("desktop.routineRun", { id }, T(`${r?.title}: started.`, `เริ่ม ${r?.title} แล้ว`)),
      "night-remove": async () => {
        if (await confirm({ title: T("Delete this routine?", "ลบงานประจำนี้ไหม"), body: T(`${r?.title}. Its card and answers stay.`, `${r?.title} การ์ดและคำตอบเดิมยังอยู่`), yes: T("Delete", "ลบ"), danger: true, from: b })) await run("desktop.routineDelete", { id });
      },
    }[b.dataset.act];
    if (!work) return;
    b.disabled = true;
    Promise.resolve(work()).catch((err) => announce(detailError(err), true)).finally(() => { if (b.isConnected) b.disabled = false; });
  }, true);
  document.addEventListener("change", (e) => {
    const c = e.target.closest?.("[data-night]");
    if (!c) return;
    const key = c.dataset.night, workspaceId = ws();
    let work;
    // A Space card is not on this computer's board: its name and place on the list go along.
    const spaceId = c.dataset.space || "", shared = spaceId && spaceCards(state, workspaceId).find((x) => x.id === c.dataset.id);
    const where = spaceId ? { spaceId, title: shared?.title || c.dataset.id, rank: shared?.rank || 0 } : {};
    if (key === "pick") work = run("desktop.nightCard", { workspaceId, taskId: c.dataset.id, sessionId: c.dataset.session, picked: c.checked, ...where });
    else if (key === "agent") work = run("desktop.nightCard", { workspaceId, taskId: c.dataset.id, sessionId: c.value, picked: true, ...where });
    else {
      const value = c.type === "time" ? minutes(c.value) : Number(c.value);
      if (value === null) return;
      const typed = c.value;
      work = invoke("desktop.nightShift", { workspaceId, [key]: value }).then(() => {
        if (document.getElementById(c.id)?.value === typed) app.clearDrafts("night-" + key);
        return refresh();
      });
    }
    // What was typed stays through a repaint until it is saved.
    work.catch((err) => { announce(detailError(err), true); app.clearDrafts("night-" + key); refresh(); });
  }, true);
  // The dialog can be painted again (another language, an agent that went away): it keeps what was typed.
  const keep = (e) => {
    const form = e.target.closest?.('form[data-form="routine"]');
    if (form && state.dialog?.type === "routine") Object.assign(state.dialog, routineFields(form));
  };
  document.addEventListener("focusout", (e) => {
    const c = e.target.closest?.('input[type="time"][data-night]');
    if (!c || c.value) return;
    app.clearDrafts("night-" + c.dataset.night); // Left half typed: the time that is set stays.
    c.value = c.defaultValue;
  }, true);
  document.addEventListener("input", keep, true);
  document.addEventListener("change", keep, true);
  document.addEventListener("submit", (e) => {
    const form = e.target.closest?.('form[data-form="routine"]');
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    const d = state.dialog, submit = form.querySelector("button[type=submit]"),
      sent = { ...routineFields(form), atMin: minutes(form.elements.at.value) };
    if (!d || submit.disabled) return;
    submit.disabled = true;
    invoke("desktop.routineSave", { id: d.id || null, workspaceId: d.workspaceId, ...sent })
      .then(async () => { app.closeModal(); await refresh(); announce(T("Routine saved.", "บันทึกงานประจำแล้ว")); })
      .catch((err) => { const slot = document.querySelector("#modal-error"); if (slot) { slot.textContent = detailError(err); slot.hidden = false; } })
      .finally(() => { if (submit.isConnected) submit.disabled = false; });
  }, true);
}
