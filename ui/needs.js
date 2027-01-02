// R8 Needs you: one queue for every place, grouped per place, as a list (360 px) plus a detail pane
// with the actions inline. Design: century-brand/app-redesign IA.md §1-§3 ("Needs you", A / D keys),
// COMPONENTS.md "Place group header" and "Inbox item"; renders needs-you-*, space-needs-*.
// The data is today's attentionItems() (approvals, questions for you, terminal prompts, and the
// "Waiting on others" questions); every action is the same data-act as before (request, input,
// open-session-terminal, session, task, answer, the input form). Spaces have no Needs you data yet,
// so only Local places (one group per project) are listed.
import { word } from "./words.js";
import { ago, btn, esc, icon, modes, roomDeviceLabel, shortcutKey } from "./visuals.js";
import { attentionItems, isGlobal } from "./portfolio.js";
import { TABLE_MARK } from "./spaces.js";
import { isInApp, isNative } from "./views.js";
import { requestCard, requestWords } from "./requests.js";
import { runDetail, runMeta, runState, runWords } from "./run-request.js";
import { contextDetail } from "./context-care.js";
import { failureDetail } from "./failures.js";
import { swapButton, swapDetail, swapMeta } from "./swap.js";
import { planDetail, planFace, planMeta, planOrigin } from "./paused.js";
import { T, chatTh } from "./chat-th.js";
import { phoneAlert } from "./phone-notify.js";
import { checkDetail, checkEmpty, checkItems, checkListItem } from "./ready-check.js";
import { agentFace } from "./faces.js";
import { approveClass } from "./approve-tone.js";

/** Kind label, verb, action and glyph for one queue item (same words as today's queue rows). */
export function needsMeta(item) {
  const { kind, row } = item;
  if (kind === "prompt") {
    const asking = requestWords.needs(item.session?.name || item.request?.agent || T("Agent", "เอเจนต์"));
    const setup = item.request?.spec?.kind === "setup";
    if (item.request?.spec?.kind === "cards") {
      const choose = requestWords.kind.cards();
      return { approval: false, terminal: false, external: false, sending: false, prompt: true, label: choose, verb: choose, short: choose, action: item.task ? "task" : "session", glyph: "board" };
    }
    if (item.request?.spec?.kind === "run") {
      const { label, tone } = runMeta(item.request), verb = runWords.review();
      return { approval: false, terminal: false, external: false, sending: false, prompt: true, run: true, tone, label, verb, short: verb, action: "run-open", glyph: "terminal" };
    }
    const review = T("Review", "ดูคำขอ"), answer = T("Answer", "ตอบ");
    return { approval: false, terminal: false, external: false, sending: false, prompt: true, label: asking,
      verb: setup ? review : answer, short: setup ? review : answer, action: item.task ? "task" : "session", glyph: "ask" };
  }
  if (kind === "context") {
    const th = chatTh();
    return { approval: false, terminal: false, external: false, sending: false, context: true,
      label: th ? "บริบทเต็ม" : "Context full", verb: th ? "เริ่มใหม่พร้อมสรุป" : "Restart with summary", short: th ? "เริ่มใหม่" : "Restart",
      action: "context-restart", glyph: "alert" };
  }
  if (kind === "failed" || kind === "swap" || kind === "held" || kind === "back") {
    const open = T("Open", "เปิดดู");
    return { approval: false, terminal: false, external: false, sending: false, care: true, label: T("Failed", "ล้มเหลว"), glyph: "alert",
      ...(kind === "failed" ? {} : swapMeta(item)), verb: open, short: open, action: "session" };
  }
  if (kind === "plan") {
    const open = T("Open", "เปิดดู");
    return { approval: false, terminal: false, external: false, sending: false, plan: true, ...planMeta(item), verb: open, short: open, action: "needs-you" };
  }
  const approval = kind === "approval", terminal = kind === "terminal";
  const external = !approval && !terminal && row.target !== "you", sending = row.status === "sending";
  return {
    approval, terminal, external, sending,
    label: approval ? (sending ? T("Awaiting confirmation", "รอการยืนยัน") : T("Approval requested", "ขออนุญาต")) : terminal ? T("Terminal needs input", "เทอร์มินัลรอคุณตอบ")
      : external ? T("Waiting on ", "รอ ") + (row.target || T("response", "คำตอบ")) : T("Question for you", "คำถามถึงคุณ"),
    verb: approval ? (sending ? T("View request", "เปิดดูคำขอ") : T("Review request", "ดูคำขอ")) : terminal ? T("Review in terminal", "ดูในเทอร์มินัล") : external ? T("Record response", "บันทึกคำตอบ") : T("Answer", "ตอบ"),
    short: approval ? (sending ? T("View", "เปิดดู") : T("Review", "ดูคำขอ")) : terminal ? T("Open terminal", "เปิดเทอร์มินัล") : external ? T("Record", "บันทึก") : T("Answer", "ตอบ"),
    action: approval ? "request" : terminal ? "open-session-terminal" : "input",
    glyph: approval ? "shield" : terminal ? "terminal" : external ? "clock" : "ask",
  };
}

/** Stable key for a queue item (two kinds can share an id). */
export const needsKey = (item) => item.kind + ":" + item.row.id;

/** "In Century", "In Century · On call", "Native terminal", … for a session (today's Desk hub labels). */
export function sessionMode(session, live = false) {
  if (!session) return "";
  if (session.roomPeer) return roomDeviceLabel(session.roomPeer);
  if (session.mode === "managed") return T("In Century", "ใน Century");
  if (isInApp(session)) return live ? T("In Century · On call", "ใน Century · พร้อมรับงาน") : T("In Century", "ใน Century");
  if (isNative(session)) return T("Native terminal", "เทอร์มินัลของระบบ");
  return session.mode === "sample" ? modes.sample : T("External terminal", "เทอร์มินัลนอก Century");
}

/**
 * Group queue items per place. Today every place is a Local project (the current one first, then by
 * name); Spaces join when the relay reports their Needs you items.
 */
export function needsGroups(items, currentId = "") {
  const groups = new Map();
  for (const item of items) {
    const id = item.project.id;
    if (!groups.has(id)) groups.set(id, { id, name: item.project.name, sample: Boolean(item.project.sample), every: Boolean(item.project.every), items: [] });
    groups.get(id).items.push(item);
  }
  const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  return [...groups.values()].sort((a, b) => Number(b.every) - Number(a.every) || Number(b.id === currentId) - Number(a.id === currentId) || names.compare(a.name, b.name));
}

/**
 * The Space a Needs you view is scoped to (opened from that Space's sidebar), or null for every place.
 * Its items are the ones in the Space's folder on this device and on its channel cards.
 */
export function needsScope(s) {
  const id = s.needsSpace;
  if (!id || s.activeSpaceId !== id) return null;
  const bound = (s.data?.localSpaces?.spaces || []).find((sp) => sp.spaceId === id);
  const tasks = new Set((s.data?.localSpaces?.channels || []).filter((c) => c.spaceId === id).map((c) => c.localTaskId));
  const name = s.spaceDetail?.space?.id === id ? s.spaceDetail.space.name : bound?.name || "";
  return { id, name, workspaceId: bound?.workspaceId || "", tasks };
}
export const inScope = (scope, item) => !scope || (scope.workspaceId && item.project?.id === scope.workspaceId) || (item.task && scope.tasks.has(item.task.id))
  || Boolean(item.groups?.some((g) => g.project.id === scope.workspaceId));

const TABS = ["you", "check", "others"];
const tabOf = (id) => (TABS.includes(id) ? id : "you");

/** The queue for the Needs you view: tab "you" (your queue), "check" (ready to check) or "others" (waiting on others). */
export function needsModel(s) {
  const sample = !isGlobal(s) && Boolean(s.data.workspaces.find((p) => p.id === s.workspaceId)?.sample);
  const scope = needsScope(s);
  const all = attentionItems(s.data, sample);
  const owner = all.owner.filter((item) => inScope(scope, item)), external = all.external.filter((item) => inScope(scope, item));
  const check = checkItems(s.data, sample).filter((item) => inScope(scope, item));
  const tab = tabOf(s.needsTab);
  const items = tab === "others" ? external : tab === "check" ? check : owner;
  const groups = needsGroups(items, s.workspaceId);
  // Cards to check are one list, oldest first, whatever their project.
  const ordered = tab === "check" ? check : groups.flatMap((g) => g.items);
  const selected = ordered.find((item) => needsKey(item) === s.needsSel) || ordered[0] || null;
  return { sample, scope, tab, owner, external, check, groups, ordered, selected };
}

function listItem(item, on) {
  if (item.kind === "check") return checkListItem(item, on);
  const m = needsMeta(item), { row, project, session, task } = item;
  const origin = m.plan ? [planOrigin(item)] : [task?.title || T("No recorded task", "ไม่ได้ผูกกับงาน"), project.name].filter(Boolean);
  return `<button type="button" class="ny-item${on ? " is-on" : ""}" data-act="needs-select" data-id="${esc(row.id)}" data-kind="${esc(item.kind)}"` +
    ` data-request-kind="${esc(item.kind)}" aria-current="${on ? "true" : "false"}">` +
    `<span class="ny-item-av" aria-hidden="true">${m.plan ? planFace(item, "ny-provider") : session ? agentFace(session, "ny-provider") : icon(m.glyph, 15)}</span>` +
    `<span class="ny-item-main"><span class="ny-item-top"><span class="ny-kind${m.sending ? "" : " is-" + item.kind}${m.tone ? " is-tone-" + m.tone : ""}">${esc(m.label)}</span><time>${esc(ago(row.createdAt))}</time></span>` +
    `<span class="ny-item-title">${esc(row.label)}</span>` +
    `<span class="ny-item-origin">${origin.map(esc).join(" · ")}</span></span></button>`;
}

function groupHead(group) {
  return `<div class="ny-group" role="presentation">${group.every ? "" : `<span class="ny-group-mark" aria-hidden="true">${TABLE_MARK}</span>`}` +
    `<span class="ny-group-name">${group.every ? "" : "Local · "}${esc(group.name)}</span><span class="ny-group-n">${group.items.length}</span></div>`;
}

/** Detail pane for one item, with the same actions as today's queue row and dialogs. */
export function needsDetail(s, item) {
  if (item.kind === "check") return checkDetail(s, item);
  const m = needsMeta(item), { row, project, session, task } = item;
  if (m.care) {
    return `<article class="ny-detail" aria-labelledby="ny-title" data-request-kind="${esc(item.kind)}" data-id="${esc(row.id)}">` +
      (item.kind === "failed" ? failureDetail(session, swapButton(s.data, session)) : swapDetail(s, item)) + "</article>";
  }
  if (m.plan) return `<article class="ny-detail" aria-labelledby="ny-title" data-request-kind="plan" data-id="${esc(row.id)}">${planDetail(item)}</article>`;
  const path = session?.worktree || project.path || "";
  const meta = [m.label, ago(row.createdAt), row.runId ? T("Run ", "รัน ") + String(row.runId).slice(-8) : ""].filter(Boolean);
  const origin = [m.run ? session?.name : "", session ? session.provider : "", sessionMode(session), task?.title || "", session?.branch || project.name].filter(Boolean);
  const openCard = task ? btn(T("Open card", "เปิดการ์ด"), "task", { id: task.id, cls: "ny-ghost", attrs: row.questionId ? 'data-at="' + esc(row.questionId) + '"' : "" }) : "";
  const openSession = session ? btn(T("Open session", "เปิดเซสชัน"), "session", { id: session.id, cls: "ny-ghost" }) : "";
  let body = "", acts = "";
  if (m.context) {
    ({ body, acts } = contextDetail(session));
    acts += swapButton(s.data, session);
  } else if (m.run) {
    ({ body, acts } = runDetail(item.request));
  } else if (m.prompt) {
    // The same request card as in the conversation, answered here.
    body = requestCard(item.request, { compact: true, provider: session?.provider || "" });
  } else if (m.approval) {
    const request = (s.data.requests || []).find((r) => r.id === row.id) || row;
    const detail = String(request.detail || "").trim();
    body = (detail
      ? `<section class="ny-box" aria-label="${T("Request", "คำขอ")}"><header>${T("Request", "คำขอ")}</header><pre class="ny-code">${esc(detail)}</pre>` +
        (request.detailTruncated ? `<footer>${icon("alert", 13)}<span>${T("Shortened here. Read the full request before approving.", "แสดงเพียงบางส่วน อ่านคำขอฉบับเต็มก่อนอนุญาต")}</span></footer>` : "") + "</section>"
      : "") +
      `<p class="ny-note">${icon("info", 14)}<span>${T(`${path ? 'Runs in <code>' + esc(path) + '</code>. ' : ""}Approve once answers this request only.`, `${path ? 'รันใน <code>' + esc(path) + '</code> เท่านั้น ' : ""}การอนุญาตนี้ใช้กับคำขอนี้ครั้งเดียว`)}</span></p>`;
    if (m.sending) {
      acts = `<span class="ny-wait">${icon("clock", 14)}${T("Awaiting confirmation from the run.", "รอให้รันยืนยัน")}</span>` + btn(T("View request", "เปิดดูคำขอ"), "request", { id: row.id, cls: "ny-btn" });
    } else {
      const run = 'data-run="' + esc(request.runId) + '"';
      acts = (request.detailTruncated
        ? btn(T("Read full request", "อ่านคำขอฉบับเต็ม"), "request", { id: row.id, cls: "ny-btn is-primary", glyph: "open" })
        : `<button type="button" class="ny-btn is-primary${approveClass(request)}" data-act="answer" data-id="${esc(row.id)}" data-allow="yes" ${run} data-key="a" aria-keyshortcuts="A">${icon("check", 14)}${T("Approve once", "อนุญาตครั้งนี้")}</button><kbd aria-hidden="true">A</kbd>`) +
        `<button type="button" class="ny-btn" data-act="answer" data-id="${esc(row.id)}" data-allow="no" ${run} data-key="d" aria-keyshortcuts="D">${T("Decline", "ไม่อนุญาต")}</button><kbd aria-hidden="true">D</kbd>` +
        (request.detailTruncated ? "" : btn(T("Review request", "ดูคำขอ"), "request", { id: row.id, cls: "ny-ghost" }));
    }
  } else if (m.terminal) {
    body = `<p class="ny-note is-warn">${icon("alert", 14)}<span>${T("Terminal may be waiting for input: ", "เทอร์มินัลอาจกำลังรอคำตอบ: ")}<strong>${esc(row.label)}</strong></span></p>`;
    acts = btn(m.verb, m.action, { id: row.id, cls: "ny-btn is-primary", glyph: "terminal" });
  } else {
    const field = m.external ? T("Response from ", "คำตอบจาก ") + row.target : T("Your answer", "คำตอบของคุณ");
    body = `<form class="ny-answer" data-form="input" data-id="${esc(row.id)}" data-question="${esc(row.questionId)}">` +
      `<label for="ny-answer-${esc(row.id)}">${esc(field)}</label>` +
      `<textarea id="ny-answer-${esc(row.id)}" name="body" required rows="3" maxlength="12000" data-draft="input-${esc(row.id)}" placeholder="${m.external ? T("Paste or summarise their response…", "วางหรือสรุปคำตอบของเขา…") : T("Write your answer…", "เขียนคำตอบ…")}"></textarea>` +
      `<div class="ny-answer-foot"><small>${T(`Posted as a reply to this question on the original card${session ? ", addressed to " + esc(session.name) : ""}.`, `คำตอบจะโพสต์ใต้คำถามนี้บนการ์ดเดิม${session ? " ส่งถึง " + esc(session.name) : ""}`)}</small>` +
      `<button type="submit" class="ny-btn is-primary">${icon("send", 13)}${m.external ? T("Record response", "บันทึกคำตอบ") : T("Post answer", "ส่งคำตอบ")}</button></div></form>`;
    acts = btn(T(m.verb + " in a dialog", m.verb + "ในหน้าต่างใหม่"), m.action, { id: row.id, cls: "ny-ghost" });
  }
  return `<article class="ny-detail" aria-labelledby="ny-title" data-request-kind="${esc(item.kind)}" data-id="${esc(row.id)}">` +
    `<div class="ny-meta">${icon(m.glyph, 14)}<span>${meta.map(esc).join(" · ")}</span></div>` +
    `<h2 id="ny-title">${esc(row.label)}</h2>` +
    `<div class="ny-origin">${origin.map(esc).join(" · ")}</div>` + body +
    `<div class="ny-acts">${acts}<span class="ny-spacer"></span>${openCard}${openSession}</div></article>`;
}

/** The selected request's command has a terminal in the pane. */
const terminalShows = (item) => item?.kind === "prompt" && item.request?.spec?.kind === "run" && runState(item.request) !== "ask";

function emptyQueue(tab, scope = null, th = false) {
  if (tab === "check") return checkEmpty();
  if (scope && tab !== "others") {
    return `<div class="ny-empty"><span class="ny-glyphbox" aria-hidden="true">${icon("check", 20)}</span>` +
      `<h2>${esc(th ? `ไม่มีอะไรรอคุณใน ${scope.name}` : `Nothing in ${scope.name} needs you.`)}</h2>` +
      `<p>${esc(th ? "คำขออนุญาต คำถาม และเทอร์มินัลที่รอจากห้องและโฟลเดอร์ของ Space นี้จะแสดงที่นี่" : "Approvals, questions and terminal prompts from this Space's channels and folder appear here.")}</p></div>`;
  }
  return `<div class="ny-empty"><span class="ny-glyphbox" aria-hidden="true">${icon(tab === "others" ? "clock" : "check", 20)}</span>` +
    `<h2>${tab === "others" ? T("No outstanding external requests.", "ไม่มีคำถามที่รอคนอื่นตอบ") : T("No approvals or questions need your response.", "ไม่มีคำขอหรือคำถามที่รอคุณ")}</h2>` +
    `<p>${tab === "others" ? T("Questions you route to someone outside Century appear here until you record their answer.", "คำถามที่คุณส่งต่อให้คนนอก Century จะอยู่ที่นี่จนกว่าคุณจะบันทึกคำตอบของเขา") : T("Approvals, questions for you and terminal prompts from every project appear here.", "คำขออนุญาต คำถามถึงคุณ และเทอร์มินัลที่รอคำตอบจากทุกโปรเจกต์จะแสดงที่นี่")}</p></div>`;
}

/** The Needs you view. */
export function needsView(s) {
  const model = needsModel(s);
  const places = model.groups.filter((g) => !g.every).length;
  const th = s.settings?.language === "th";
  const scope = model.scope;
  const topic = model.sample ? T("Sample project", "โปรเจกต์ตัวอย่าง")
    : model.tab === "check" ? (th ? "ทุกโปรเจกต์ · รอนานสุดขึ้นก่อน" : "Every project · longest wait first")
    : scope ? (th ? `Space ${scope.name} · รอ ${model.owner.length} รายการ` : `${scope.name} · this Space only · ${model.owner.length} waiting`)
    : T("Every place, grouped · " + (places === 1 ? "1 project" : places + " projects") + " waiting", `ทุกที่รวมกัน · รอ ${places} โปรเจกต์`);
  const allBtn = scope ? `<button type="button" class="ny-all" data-act="needs-you" title="${esc(th ? "ดูทุกที่" : "Needs you, every place")}">${icon("stack", 13)}<span>${esc(th ? "ดูทุกที่" : "Show every place")}</span></button>` : "";
  const seg = `<div class="ny-seg" role="tablist" aria-label="${T("Queue", "คิว")}">` +
    [["you", T("Your queue", "คิวของคุณ"), model.owner.length], ["check", T("Ready to check", "รอตรวจ"), model.check.length], ["others", T("Waiting on others", "รอคนอื่น"), model.external.length]].map(([id, label, n]) =>
      `<button type="button" role="tab" data-act="needs-tab" data-id="${id}" aria-selected="${model.tab === id}" tabindex="${model.tab === id ? 0 : -1}">${esc(label)} <span class="n">${n}</span></button>`).join("") + "</div>";
  const head = `<header class="ny-head"><h1>${icon("inbox", 15)}${word("needs", th ? "รอคุณอยู่" : "Needs you")}</h1><span class="ny-topic">${esc(topic)}</span><div class="ny-acts-h">${allBtn}${seg}</div></header>` + phoneAlert(s);
  const scopeAttr = scope ? ` data-space="${esc(scope.id)}"` : "";
  if (!model.ordered.length) return `<div class="ny" data-tab="${model.tab}"${scopeAttr}>${head}<div class="ny-body is-empty">${emptyQueue(model.tab, scope, th)}</div></div>`;
  const key = model.selected ? needsKey(model.selected) : "";
  const list = model.tab === "check" ? model.ordered.map((item) => listItem(item, needsKey(item) === key)).join("") : model.groups.map((g) => groupHead(g) + g.items.map((item) => listItem(item, needsKey(item) === key)).join("")).join("");
  return `<div class="ny" data-tab="${model.tab}"${scopeAttr}>${head}<div class="ny-body">` +
    `<nav class="ny-list" aria-label="${model.tab === "others" ? T("Waiting on others", "รอคนอื่น") : model.tab === "check" ? T("Ready to check", "รอตรวจ") : T("Your queue", "คิวของคุณ")}" data-scroll="needs-list">${list}</nav>` +
    `<div class="ny-pane${terminalShows(model.selected) ? " is-running" : ""}" data-scroll="needs-detail">${model.selected ? needsDetail(s, model.selected) : ""}</div></div></div>`;
}

const typing = (el) => el?.closest?.("input, textarea, select, [contenteditable=true], dialog[open]#modal");

/**
 * Keyboard and selection for the Needs you view and the R8 header menus. Clicks on needs-select /
 * needs-tab / session-tab are handled here (capture) so app.js only routes data; A / D click the
 * detail's Approve once / Decline (the app's own "answer" action), ↑ ↓ move through the queue.
 */
export function installNeeds({ state, paint }) {
  const focusItem = (id, kind) => document.querySelector(`#page .ny-item[data-id="${CSS.escape(id)}"][data-kind="${CSS.escape(kind)}"]`)?.focus({ preventScroll: false });
  document.addEventListener("click", (e) => {
    const t = e.target.closest?.("[data-act]");
    if (!e.target.closest?.(".hm-menu")) document.querySelectorAll("#page .hm-menu[open]").forEach((d) => { d.open = false; });
    else if (t && t.closest(".hm-menu-pop")) t.closest(".hm-menu").open = false;
    if (!t) return;
    const act = t.dataset.act;
    // Home's "Waiting on others" subrow: open the Needs you view on that tab (the app navigates).
    if (act === "nav" && t.dataset.needsTab) { state.needsTab = tabOf(t.dataset.needsTab); state.needsSel = ""; state.checkBack = ""; }
    if (act === "needs-select") {
      e.stopPropagation();
      state.needsSel = t.dataset.kind + ":" + t.dataset.id;
      state.checkBack = "";
      paint();
      focusItem(t.dataset.id, t.dataset.kind);
    } else if (act === "needs-tab") {
      e.stopPropagation();
      state.needsTab = tabOf(t.dataset.id);
      state.checkBack = "";
      state.needsSel = "";
      paint();
      document.querySelector(`#page .ny-seg [data-id="${state.needsTab}"]`)?.focus();
    } else if (act === "session-tab") {
      e.stopPropagation();
      state.sessionTab = t.dataset.id;
      paint();
      document.querySelector(`#page .ss-tabs [data-id="${CSS.escape(t.dataset.id)}"]`)?.focus();
    }
  }, true);
  document.addEventListener("keydown", (e) => {
    // ⌘⇧A / Ctrl Shift A: Needs you, all places (IA.md §3) — same as the title-bar chip.
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && shortcutKey(e, "a") && !state.dialog) {
      const chip = document.querySelector('#needs-chip [data-act="needs-you"]');
      if (chip) { e.preventDefault(); chip.click(); }
      return;
    }
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape") {
      const open = document.querySelector("#page .hm-menu[open]");
      if (open) { e.preventDefault(); open.open = false; open.querySelector("summary")?.focus(); return; }
    }
    if (state.dialog || typing(e.target)) return;
    const screen = document.body.dataset.screen;
    // Tabs (Needs you queue, session detail): ← → move between them.
    const tablist = e.target.closest?.('[role="tablist"]');
    if (tablist && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      const tabs = [...tablist.querySelectorAll('[role="tab"]')];
      const at = tabs.indexOf(e.target.closest('[role="tab"]'));
      if (at < 0) return;
      e.preventDefault();
      tabs[(at + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length].click();
      return;
    }
    if (screen !== "inbox") return;
    const key = e.key.toLowerCase();
    if ((key === "a" || key === "d") && !e.shiftKey) {
      const b = document.querySelector(`#page .ny-detail [data-key="${key}"]:not([disabled])`);
      if (b) { e.preventDefault(); b.click(); }
      return;
    }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.target.closest?.(".ny-list")) {
      const items = [...document.querySelectorAll("#page .ny-item")];
      const at = items.indexOf(e.target.closest(".ny-item"));
      const next = items[at + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) { e.preventDefault(); next.click(); }
    }
  });
}
