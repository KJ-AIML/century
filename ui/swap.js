// "Swap this agent": another agent goes on with an agent's open cards, and gives them back later
// (src-tauri/src/swap.rs). Offered where it hurts: the plan is used up or nearly so, the context is
// full, the agent failed. Needs you items: `swap` (stopping), `back` (the first one can work again) and
// `held` (past the owner's stop line, so Century did not wake or start it: src-tauri/src/store/stop_line.rs).
//
// Plan limits come from the quota reading the app already keeps (quotas.live): this computer's own
// account of each CLI. An agent with its own API key is billed elsewhere, so no limit is claimed for it.
import { groupLow, pausedCard, pausedOf } from "./paused.js";
import { ago, btn, esc, icon, projectStages, roomDeviceLabel, sessionSignal, workOf } from "./visuals.js";
import { agentFace } from "./faces.js";
import { T, chatTh } from "./chat-th.js";
import { backendText } from "./backend-th.js";

/** From here on an agent with open cards is "stopping soon". */
export const NEARLY_OUT = 10;
/** The first agent has enough again to be offered its work back. */
const ENOUGH = 30;

// ------------------------------------------------------------------ plan limits

let limits = new Map(); // provider → {left, resetAt}

/** The 5-hour and weekly windows of the account that `provider`'s own CLI uses on this computer. */
export function planRows(live, provider) {
  const acc = (live?.accounts || []).find((a) => a.id === "native:" + provider && a.status !== "error");
  return (acc?.groups || []).filter((g) => !/review/i.test(g.title || "")).flatMap((g) => g.rows || [])
    .filter((r) => /^(5-hour|Weekly) limit$/i.test(r.label || "") && Number.isFinite(r.remainingPercent));
}

/** Keeps the lowest 5-hour or weekly window of each CLI's own account. Returns whether it changed. */
export function noteQuotas(live) {
  const next = new Map();
  for (const acc of live?.accounts || []) {
    for (const row of planRows(live, acc.provider)) {
      const seen = next.get(acc.provider);
      if (!seen || row.remainingPercent < seen.left) next.set(acc.provider, { left: row.remainingPercent, resetAt: Number(row.resetAtMs) || 0 });
    }
  }
  const changed = JSON.stringify([...next]) !== JSON.stringify([...limits]);
  limits = next;
  return changed;
}

/** `{left, resetAt}` of the plan this agent uses on this computer, or null when that is not known. */
export function limitOf(session, now = Date.now()) {
  if (!session || session.roomPeer || session.authKey) return null;
  const row = limits.get(session.provider);
  return !row || (row.resetAt && row.resetAt <= now) ? null : row;
}

// ------------------------------------------------------------------ who and what

const DOWN = new Set(["offline", "stopped", "failed", "unknown"]);
const isDown = (session) => DOWN.has(session.status || "unknown") || Boolean(session.roomPeer && sessionSignal(session).state === "offline");

/** The open swap this agent gave its work away in, or null. */
export const swapOf = (data, id) => (data?.swaps || []).find((x) => x.fromId === id) || null;

/** What the stop line holds back for this agent: `{what: "wake" | "start", since, why}`, or null. */
export const heldOf = (data, id) => (data?.stopLine?.held || []).find((x) => x.sessionId === id) || null;

/** Project cards (not channels) this agent is on that are not finished. */
export function openCards(data, id) {
  const on = new Set((data.participants || []).filter((p) => p.sessionId === id).map((p) => p.taskId));
  const channels = new Set((data.localSpaces?.channels || []).map((c) => c.localTaskId));
  return (data.tasks || []).filter((t) => on.has(t.id) && !channels.has(t.id) && !String(t.title).startsWith("#") &&
    !projectStages(data, t.workspaceId).find((x) => x.stage === t.stage)?.done);
}

/** Can this agent be swapped at all? */
export const swappable = (data, session) => Boolean(session) && !session.roomPeer && session.mode !== "sample" && !swapOf(data, session.id);

/** Why the agent is stopping: "limit" (it said so), "low" (nearly), "full" or "". */
export function swapReason(data, session, now = Date.now()) {
  const state = session.context?.state;
  if (state === "limit" || state === "full") return state;
  const limit = limitOf(session, now);
  if (limit && limit.left <= NEARLY_OUT && !isDown(session) && (openCards(data, session.id).length || workOf(session))) return "low";
  return "";
}

/** Agents that can take over, the best first: running, free, on another plan, with the most left. */
export function candidates(data, session, plan = null, now = Date.now()) {
  const reason = swapReason(data, session, now);
  const local = plan ? plan.cards.length > 0 : openCards(data, session.id).length > 0;
  const rows = [];
  for (const x of data.sessions || []) {
    if (x.id === session.id || x.workspaceId !== session.workspaceId || x.mode === "sample" || swapOf(data, x.id)) continue;
    // Another device cannot open this project's cards, only the Space's.
    if (x.roomPeer && local) continue;
    const limit = limitOf(x, now), down = isDown(x);
    const spent = ["full", "limit"].includes(x.context?.state) || (limit && limit.left <= NEARLY_OUT);
    const samePlan = ["limit", "low"].includes(reason) && x.provider === session.provider && !x.roomPeer && !x.authKey && !session.authKey;
    const busy = x.status === "working" || Boolean(workOf(x));
    rows.push({ session: x, limit, down, busy, spent: Boolean(spent || samePlan) });
  }
  const score = (r) => (r.spent ? 8 : 0) + (r.down ? 4 : 0) + (r.busy ? 2 : 0) + (r.session.roomPeer ? 1 : 0);
  return rows.sort((a, b) => score(a) - score(b) || (b.limit?.left ?? 50) - (a.limit?.left ?? 50) || a.session.name.localeCompare(b.session.name));
}

const clock = (at) => new Intl.DateTimeFormat(chatTh() ? "th" : "en", { hour: "2-digit", minute: "2-digit", hour12: false, ...(at - Date.now() > 20 * 3600000 ? { weekday: "short" } : {}) }).format(at);
const percent = (n) => (n < 1 && n > 0 ? "<1" : Math.round(n)) + "%";

/** "Codex on Windows has 71% left and is free". */
function candidateWords(r) {
  const x = r.session;
  const where = x.roomPeer ? T(` on ${roomDeviceLabel(x.roomPeer)}`, ` บน ${roomDeviceLabel(x.roomPeer)}`) : "";
  const left = r.limit ? T(`has ${percent(r.limit.left)} left`, `ยังเหลือ ${percent(r.limit.left)}`) : "";
  const state = r.down ? T("is not running", "ยังไม่ได้เปิด") : r.busy ? T("is busy with other work", "ทำงานอื่นอยู่") : T("is free", "ว่างอยู่");
  return `${x.provider}${where} ${[left, state].filter(Boolean).join(T(" and ", " และ"))}`;
}

// ------------------------------------------------------------------ Needs you

const WAIT = "century-swap-wait";
let waits = null;
const readWaits = () => { try { return JSON.parse(localStorage.getItem(WAIT) || "{}"); } catch { return {}; } };
const waiting = (id, now) => (waits ??= readWaits())[id] > now;

/** Queue items: agents that are stopping, held at the stop line, or can have their work back. */
export function swapItems(data, projectMap, taskMap, now = Date.now()) {
  const out = [];
  const push = (kind, session, label, createdAt, low = false) => {
    const project = projectMap.get(session.workspaceId);
    if (!project || project.sample) return;
    const task = session.taskId ? taskMap.get(session.taskId) : null;
    out.push({ kind, row: { id: session.id, label, createdAt, status: "pending", target: "you" }, project, session, task: task?.workspaceId === project.id ? task : null, low });
  };
  const byId = new Map((data.sessions || []).map((x) => [x.id, x]));
  for (const session of data.sessions || []) {
    if (!swappable(data, session) || waiting(session.id, now)) continue;
    if (pausedOf(data, session.id)?.account) continue; // One notice for its plan (paused.js).
    const reason = swapReason(data, session, now);
    const held = heldOf(data, session.id);
    if (held && reason !== "limit") {
      const [en, th] = held.why.night ? ["what its night shift may use", "ที่กะกลางคืนให้ใช้ได้แล้ว"] : ["your stop line", "เส้นหยุดที่ตั้งไว้"];
      push("held", session, held.what === "start" ? T(`${session.name} was not started: it is at ${en}`, `ยังไม่เปิด ${session.name} เพราะถึง${th}`)
        : T(`${session.name} was not woken: it is at ${en}`, `ยังไม่ปลุก ${session.name} เพราะถึง${th}`), held.since, !held.why.night && held.why.usd === undefined);
      continue;
    }
    // A full context keeps its own item (Restart with summary), which offers the swap too.
    if (reason === "limit") push("swap", session, T(`${session.name} used up its limit`, `${session.name} ใช้โควตาหมดแล้ว`), Number(session.context.stateAt) || now);
    if (reason === "low") push("swap", session, T(`${session.name} is almost out of quota, work not finished`, `${session.name} ใกล้หมดโควตา งานยังไม่เสร็จ`), lowSince(session.id, now), true);
  }
  for (const swap of data.swaps || []) {
    const from = byId.get(swap.fromId), to = byId.get(swap.toId);
    if (from && !to && swap.toGone) { push("back", from, T(`${swap.toName} was deleted. ${from.name}'s work is still with it`, `${swap.toName} ถูกลบไปแล้ว งานของ ${from.name} ยังค้างอยู่กับมัน`), swap.createdAt); continue; }
    const limit = from && limitOf(from, now);
    if (!from || !to || !limit || limit.left < ENOUGH || now - swap.createdAt < 10 * 60000 || waiting(from.id, now)) continue;
    push("back", from, T(`${from.name} can work again`, `${from.name} กลับมาทำงานได้แล้ว`), swap.createdAt);
  }
  return groupLow(out, (session) => heldOf(data, session.id)?.why || limitOf(session, now));
}
const stuck = new Set(); // swaps where a Space card could not move back
const firstLow = new Map();
const lowSince = (id, now) => { if (!firstLow.has(id)) firstLow.set(id, now); return firstLow.get(id); };

export const swapMeta = (item) => {
  if (item.kind === "held") return { label: T("Stop line", "ถึงเส้นหยุด"), glyph: "clock" };
  const soon = item.kind === "swap" && item.session.context?.state !== "limit";
  const label = item.kind === "back" ? T("Ready again", "พร้อมแล้ว") : soon ? T("Stopping soon", "ใกล้หยุด") : T("Stopped", "หยุดแล้ว");
  return { label, glyph: item.kind === "back" ? "check" : "alert" };
};

// ------------------------------------------------------------------ the plan (what would move)

const plans = new Map(); // session id → {at, data} | {at, error} | {at, loading}
let load = null;

/** What would move, or null while it is being read. Reading starts by itself and repaints. */
function planFor(id) {
  const row = plans.get(id);
  if (load && (!row || (!row.loading && Date.now() - row.at > 30000))) load(id);
  return row?.data || null;
}

function workWordsOf(session, plan) {
  if (!plan) return T("Reading its open work…", "กำลังดูงานที่ค้างอยู่…");
  const cards = [...plan.cards, ...plan.spaceCards];
  const steps = plan.cards.reduce((n, c) => n + c.steps, 0), done = plan.cards.reduce((n, c) => n + c.stepsDone, 0);
  const parts = [
    cards.length === 1 ? cards[0].title : cards.length ? T(`${cards.length} open cards`, `การ์ดค้าง ${cards.length} ใบ`) : "",
    steps ? T(`${done} of ${steps} steps done`, `ทำไป ${done} จาก ${steps} ขั้น`) : "",
    plan.waiting ? T(`${plan.waiting} messages waiting`, `ข้อความรอตอบ ${plan.waiting} ข้อความ`) : "",
  ].filter(Boolean);
  return parts.join(" · ") || T("No open work to hand over", "ไม่มีงานค้างให้ส่งต่อ");
}
const savedWords = (plan) => plan?.branch ? T("Its work is saved to git first.", "งานจะบันทึกลง git ก่อนส่งต่อ") : T("Its files are in the project folder.", "ไฟล์งานอยู่ในโฟลเดอร์โปรเจกต์");
const hasWork = (plan) => Boolean(plan && (plan.cards.length || plan.spaceCards.length || plan.waiting));

/** One button for the item panes of a full or failed agent. */
export const swapButton = (data, session, cls = "ny-btn") => swappable(data, session)
  ? btn(T("Swap this agent", "สลับเอเจนต์"), "swap-open", { id: session.id, cls, glyph: "arrow" }) : "";

/** The Needs you detail for `swap`, `held` and `back`. */
export function swapDetail(s, item) {
  const { session, kind } = item, now = Date.now();
  const foot = `<div class="ny-acts"><span class="ny-spacer"></span>${btn(T("Open session", "เปิดเซสชัน"), "session", { id: session.id, cls: "ny-ghost" })}</div>`;
  const head = (title, sub) => `<header>${agentFace(session, "cr-face")}<div><h2 id="ny-title">${esc(title)}</h2><p>${esc(sub)}</p></div></header>`;
  if (kind === "back") {
    const swap = swapOf(s.data, session.id), to = s.data.sessions.find((x) => x.id === swap?.toId), limit = limitOf(session, now);
    return `<section class="cr">${head(item.row.label, limit ? T(`${session.provider} has ${percent(limit.left)} left`, `${session.provider} เหลือ ${percent(limit.left)}`) : session.provider)}` +
      `<div class="cr-row"><div class="cr-say"><strong>${esc(T(`${to?.name || swap?.toName || "Another agent"} has had its work since ${ago(swap?.createdAt)}`, `${to?.name || swap?.toName || "เอเจนต์อื่น"} รับงานไปทำตั้งแต่ ${ago(swap?.createdAt)}`))}</strong>` +
      `<span>${esc(T("Give it back, or let the other agent finish.", "จะคืนงานให้ หรือให้ตัวที่ทำอยู่ทำต่อจนเสร็จก็ได้"))}</span></div>` +
      `<div class="cr-acts">${btn(T("Not now", "ไว้ก่อน"), "swap-wait", { id: session.id, cls: "ny-btn" })}${btn(T(`Give it back to ${session.name}`, `คืนงานให้ ${session.name}`), "swap-back", { id: swap?.id || "", cls: "ny-btn is-primary" })}</div></div></section>${foot}`;
  }
  const held = kind === "held" ? heldOf(s.data, session.id) : null, usd = held?.why.usd;
  const month = new Date(now);
  const limit = held?.why.night ? { resetAt: held.why.resetAt || 0 } : usd !== undefined ? { resetAt: new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime() } : held ? held.why : limitOf(session, now);
  const plan = planFor(session.id);
  const best = candidates(s.data, session, plan, now).find((r) => !r.spent);
  const sub = held?.why.night && usd === undefined ? T(`${session.provider} has ${percent(held.why.left)} left. This shift keeps ${percent(held.why.line)}`, `${session.provider} เหลือ ${percent(held.why.left)} กะนี้กันไว้ ${percent(held.why.line)}`)
    : held?.why.night ? T(`Its API key has used $${usd.toFixed(2)} in this shift. Your limit is $${held.why.line}`, `API key ใช้ไป $${usd.toFixed(2)} ในกะนี้ ตั้งไว้ไม่เกิน $${held.why.line}`)
    : usd !== undefined ? T(`Its API key has used $${usd.toFixed(2)} this month. Your line is $${held.why.line}`, `API key ใช้ไป $${usd.toFixed(2)} ในเดือนนี้ เส้นที่ตั้งไว้คือ $${held.why.line}`)
    : session.context?.state === "limit" ? session.context.reason
    : limit ? T(`${session.provider} has ${percent(limit.left)} left${limit.resetAt ? " and resets at " + clock(limit.resetAt) : ""}`, `${session.provider} เหลือ ${percent(limit.left)}${limit.resetAt ? " และรีเซ็ตเวลา " + clock(limit.resetAt) : ""}`) : session.provider;
  const title = held || session.context?.state === "limit" ? item.row.label : T(`${session.name} is almost out of quota`, `${session.name} ใกล้หมดโควตา`);
  const go = held ? btn(held.what === "start" ? T("Start it anyway", "เปิดเลย") : T("Continue anyway", "ให้ทำต่อเลย"), "swap-on", { id: session.id, cls: "ny-btn" }) : "";
  const wait = btn(usd !== undefined && !held.why.night ? T("Wait until next month", "รอเดือนหน้า") : limit?.resetAt ? T(`Wait until ${clock(limit.resetAt)}`, `รอถึง ${clock(limit.resetAt)}`) : T("Wait", "รอก่อน"), "swap-wait", { id: session.id, cls: "ny-btn", attrs: `data-until="${limit?.resetAt || 0}"` });
  const give = best && hasWork(plan)
    ? btn(T(`Hand over to ${best.session.name}`, `ส่งต่อให้ ${best.session.name}`), "swap-go", { id: session.id, cls: "ny-btn is-primary", attrs: `data-to="${esc(best.session.id)}"` }) : "";
  const cards = plan ? [...plan.cards, ...plan.spaceCards] : [];
  const list = cards.length > 1 ? `<ul class="cr-list">${cards.slice(0, 6).map((c) => `<li>${icon("card", 13)}<span>${esc(c.title)}</span>${c.steps ? `<small>${c.stepsDone}/${c.steps}</small>` : ""}</li>`).join("")}${cards.length > 6 ? `<li><span>${esc(T(`and ${cards.length - 6} more`, `และอีก ${cards.length - 6} ใบ`))}</span></li>` : ""}</ul>` : "";
  return `<section class="cr">${head(title, sub)}<div class="cr-row"><div class="cr-say"><strong>${esc(workWordsOf(session, plan))}</strong>` +
    `<span>${esc(best ? candidateWords(best) : T("No other agent in this project can take over now.", "ยังไม่มีเอเจนต์อื่นในโปรเจกต์นี้ที่รับงานต่อได้"))}</span></div>` +
    `<div class="cr-acts">${go}${wait}${give}</div></div>${list}</section>` +
    (held ? `<p class="ny-note">${icon("info", 14)}<span>${esc(T("Century holds only new work it would start by itself. What you write to it always gets through.", "Century พักเฉพาะงานใหม่ที่มันจะเริ่มให้เอง ข้อความที่คุณพิมพ์หาเอเจนต์ยังไปถึงเสมอ"))}</span></p>` : "") +
    (give ? `<p class="ny-note">${icon("info", 14)}<span>${esc(savedWords(plan))} ${esc(T(`${session.name} is put on hold and you can give the work back later.`, `${session.name} จะพักไว้ และคืนงานให้ทีหลังได้`))}</span></p>` : "") +
    foot.replace("<span class=\"ny-spacer\"></span>", `<span class="ny-spacer"></span>${btn(T("Choose another agent", "เลือกเอเจนต์อื่น"), "swap-open", { id: session.id, cls: "ny-ghost" })}`);
}

/** The session page: on hold with Give it back, or the limit it hit. */
export function swapCard(s, session) {
  const paused = !session.roomPeer && pausedCard(s.data, session);
  if (paused) return paused;
  const swap = swapOf(s.data, session.id);
  if (swap) {
    const to = s.data.sessions.find((x) => x.id === swap.toId);
    return `<div class="fx is-hold" role="status"><div class="fx-main">${icon("clock", 15)}<div><strong>${esc(T("On hold", "พักไว้"))}</strong>` +
      `<p>${esc(T(`${to?.name || swap?.toName || "Another agent"} has its work since ${ago(swap.createdAt)}.`, `${to?.name || swap?.toName || "เอเจนต์อื่น"} รับงานไปทำตั้งแต่ ${ago(swap.createdAt)}`))}</p></div>` +
      `${btn(T("Give it back", "คืนงานให้"), "swap-back", { id: swap.id, cls: "ss-btn primary" })}</div></div>`;
  }
  if (session.context?.state !== "limit" || session.roomPeer) return "";
  return `<div class="fx" role="status"><div class="fx-main">${icon("alert", 15)}<div><strong>${esc(T("Its plan limit is used up", "โควตาหมดแล้ว"))}</strong><p>${esc(session.context.reason || "")}</p></div>${swapButton(s.data, session, "ss-btn primary")}</div></div>`;
}

/** Dialog "Swap this agent": choose who goes on. */
export function swapDialog(s) {
  const session = s.data.sessions.find((x) => x.id === s.dialog.id);
  if (!session) return "";
  const plan = planFor(session.id), rows = candidates(s.data, session, plan);
  const error = plans.get(session.id)?.error;
  const pick = rows.some((r) => r.session.id === s.dialog.to) ? s.dialog.to : (rows.find((r) => !r.spent) || rows[0])?.session.id;
  const list = rows.map((r) => `<label class="sp-row"><input type="radio" name="to" value="${esc(r.session.id)}"${r.session.id === pick ? " checked" : ""}>${agentFace(r.session, "sp-face")}` +
    `<span class="row-text"><strong>${esc(r.session.name)}</strong><small>${esc(candidateWords(r))}</small></span></label>`).join("");
  const notes = [savedWords(plan), T(`${session.name} is put on hold until you give the work back.`, `${session.name} จะพักไว้จนกว่าจะคืนงานให้`),
    plan?.spaceUnread ? T("The Space board could not be read, so only project cards move.", "อ่านบอร์ดของ Space ไม่ได้ตอนนี้ จึงย้ายได้เฉพาะการ์ดในโปรเจกต์") : ""].filter(Boolean).join(" ");
  return `<div class="modal-inner swap-pick" data-dialog="swap"><div class="modal-head"><h2 id="modal-title">${esc(T(`Swap ${session.name}`, `สลับ ${session.name}`))}</h2>` +
    `<button type="button" class="icon-button" data-act="close-modal" title="${esc(T("Close", "ปิด"))}" aria-label="${esc(T("Close", "ปิด"))}">${icon("x")}</button></div>` +
    `<p class="sp-work">${esc(error || workWordsOf(session, plan))}</p>` +
    (rows.length ? `<form class="form-grid" data-form="swap" data-id="${esc(session.id)}"><fieldset class="sp-list"><legend>${esc(T("Who goes on?", "ให้ใครทำต่อ"))}</legend>${list}</fieldset>` +
      `<p class="form-hint">${esc(notes)}</p><div id="modal-error" class="form-error" role="alert" hidden></div>` +
      `<div class="modal-foot"><button type="button" class="button" data-act="close-modal">${esc(T("Cancel", "ยกเลิก"))}</button><button type="submit" class="button primary"${hasWork(plan) ? "" : " disabled"}>${esc(T("Hand over", "ส่งต่องาน"))}</button></div></form>`
      : `<p class="form-hint">${esc(T("There is no other agent in this project. Add one first.", "โปรเจกต์นี้ยังไม่มีเอเจนต์อื่น เพิ่มก่อนแล้วค่อยสลับ"))}</p><div class="modal-foot">${btn(T("New session", "เซสชันใหม่"), "new-session", { cls: "button primary" })}</div>`) + "</div>";
}

// ------------------------------------------------------------------ wiring

export function installSwap(app) {
  const { state, invoke, refresh, paint, paintDialog, announce, detailError } = app;
  const nameOf = (id) => state.data.sessions.find((x) => x.id === id)?.name || T("the agent", "เอเจนต์");
  const repaint = () => { paint(); if (state.dialog?.type === "swap") paintDialog(); };
  let busy = false;
  load = (id) => {
    plans.set(id, { ...plans.get(id), at: Date.now(), loading: true });
    invoke("desktop.swapPlan", { sessionId: id })
      .then((data) => plans.set(id, { at: Date.now(), data }), (err) => plans.set(id, { at: Date.now(), error: detailError(err) }))
      .then(repaint);
  };
  document.addEventListener("century-quotas", (e) => { if (noteQuotas(e.detail)) repaint(); });
  const setWait = app.setWait = (id, until) => {
    waits = Object.fromEntries(Object.entries({ ...(waits || readWaits()), [id]: until }).filter(([, at]) => at > Date.now()));
    try { localStorage.setItem(WAIT, JSON.stringify(waits)); } catch { /* until Century closes */ }
  };
  // What did not go as planned, in one sentence after the result.
  const extra = (out) => [
    out.held === false ? T("It runs outside Century, so stop it there.", "มันรันอยู่นอก Century ต้องไปหยุดเอง") : "",
    out.saveError ? T("Its work could not be saved to git: ", "บันทึกงานลง git ไม่ได้: ") + out.saveError : "",
    out.notMoved ? T(`${out.notMoved} messages stay, because the other agent is not in that channel.`, `ข้อความ ${out.notMoved} ข้อความยังอยู่ที่เดิม เพราะเอเจนต์ใหม่ไม่ได้อยู่ในห้องนั้น`) : "",
    out.failed?.length ? T("Not moved: ", "ย้ายไม่ได้: ") + out.failed.join("; ") : "",
    out.startError ? T("It could not be started: ", "เปิดเอเจนต์ไม่ได้: ") + out.startError : "",
  ].filter(Boolean).join(" ");
  async function run(work) {
    if (busy) return;
    busy = true;
    try { await work(); } finally { busy = false; }
  }
  const go = (id, to) => run(async () => {
    const from = nameOf(id), name = nameOf(to);
    const out = await invoke("desktop.swapStart", { sessionId: id, toId: to });
    plans.delete(id);
    if (state.dialog?.type === "swap") app.closeModal();
    await refresh();
    const more = extra(out);
    announce(T(`${name} goes on with ${from}'s work. `, `${name} รับงานของ ${from} ไปทำต่อแล้ว `) + more, Boolean(more));
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act^="swap-"]');
    if (!b || b.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const id = b.dataset.id || "", act = b.dataset.act;
    if (act === "swap-open") { plans.delete(id); app.openDialog({ type: "swap", id }); return; }
    if (act === "swap-wait") { setWait(id, Number(b.dataset.until) || Date.now() + 3600000); paint(); return; }
    b.disabled = true;
    if (act === "swap-on") {
      const held = heldOf(state.data, id), name = nameOf(id);
      invoke("desktop.stopLinePass", { sessionId: id }).then(refresh).then(() => announce(held?.what === "start" ? T(`Starting ${name}.`, `กำลังเปิด ${name}`) : T(`${name} goes on.`, `ให้ ${name} ทำต่อแล้ว`)))
        .catch((err) => announce(detailError(err), true)).finally(() => { if (b.isConnected) b.disabled = false; });
      return;
    }
    const work = act === "swap-go" ? go(id, b.dataset.to) : run(async () => {
      const swap = (state.data.swaps || []).find((x) => x.id === id);
      const out = await invoke("desktop.swapBack", { id, anyway: stuck.has(id) });
      if (out.open) {
        // Pressed again, it goes back without the cards that can't move.
        stuck.add(id);
        await refresh();
        announce(T("Not given back yet. ", "ยังคืนงานไม่ได้ ") + out.failed.map((x) => backendText(x) || x).join("; ") + T(" Try again, or press the button again to leave those cards where they are.", " ลองอีกครั้ง ถ้ายังไม่ได้ กดซ้ำเพื่อคืนงานโดยปล่อยการ์ดเหล่านั้นไว้ที่เดิม"), true);
        return;
      }
      stuck.delete(id);
      await refresh();
      const more = extra({ ...out, held: undefined });
      announce(T(`${nameOf(swap?.fromId)} has its work back. `, `คืนงานให้ ${nameOf(swap?.fromId)} แล้ว `) + more, Boolean(more));
    });
    work.catch((err) => announce(detailError(err), true)).finally(() => { if (b.isConnected) b.disabled = false; });
  }, true);
  document.addEventListener("change", (e) => {
    if (state.dialog?.type === "swap" && e.target.name === "to") state.dialog.to = e.target.value;
  }, true);
  document.addEventListener("submit", (e) => {
    const form = e.target.closest?.('form[data-form="swap"]');
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    const submit = form.querySelector("button[type=submit]"), to = new FormData(form).get("to");
    if (!to || submit.disabled) return;
    submit.disabled = true;
    go(form.dataset.id, String(to)).catch((err) => {
      const slot = document.querySelector("#modal-error");
      if (slot) { slot.textContent = detailError(err); slot.hidden = false; } else announce(detailError(err), true);
    }).finally(() => { if (submit.isConnected) submit.disabled = false; });
  }, true);
}
