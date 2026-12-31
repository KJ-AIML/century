// R5: one board for Local (Board view) and Spaces (#task-board channel).
// Design: century-brand/app-redesign COMPONENTS.md "Board column", "Board card", "Board drag",
// "Move to… menu", "Stage ring", "Segmented", "Toast", "Empty state"; renders board-* and space-board-*.
//
// Rendering is a pure function of the app state (boardView); the controller at the bottom handles
// pointer drag, the keyboard (M / Shift F10 menu, Alt+Arrows, Cmd/Ctrl Z) and the move lifecycle
// (board-dnd.js). Moves use task.move (Local) and desktop.spaceBoardUpdate (Space) with `before` for
// the position inside a column. In-column reordering is on when the board stores an order: Local
// cards carry `rank`; a Space needs a relay that answers `boardOrder` (older relays: columns only).
// Every relay or user value goes through esc().
import { attentionItems, sessionAttention } from "./portfolio.js";
import { ago, esc, icon, sessionMark, sessionSignal, stageDistribution, stageLegend, stageTone, shortcutKey } from "./visuals.js";
import { stageRing } from "./sidebar.js";
import { backendText } from "./backend-th.js";
import * as sk from "./skeleton.js";
import { T, channelTopic, personName } from "./chat-th.js";
import { cardsStrip, cardsWords } from "./suggested-cards.js";
import { openRequests } from "./requests.js";
import { runWords } from "./run-request.js";
import { namedChip } from "./named-marks.js";
import { askButton, cardAssignee, cardIssueChips, cardNotes, mineCards, cardProgressLine, cardResultLine, assigneeSelect } from "./agent-work.js";
import { noteCount } from "./card-page.js";
import { STAGE_LABELS, adjacentStage, beforeAt, boardOrder, createMoves, dropStage, hasOrder, landingIndex, passedThreshold, pointerIndex, reorderStep, restoreBefore, stageForKey, stageLabel, withPlacement } from "./board-dnd.js";
import { agentFace, personMark } from "./faces.js";
import { cardSpend } from "./insights.js";

const SPACE_STAGES = ["open", "in_progress", "review", "done"];
const isMac = () => /Mac/i.test(globalThis.navigator?.platform || "");
const modKey = () => (isMac() ? "⌘" : "Ctrl ");
const iconButton = (glyph, act, label, extra = "") =>
  `<button type="button" class="bd-icon" data-act="${act}" title="${esc(label)}" aria-label="${esc(label)}"${extra ? " " + extra : ""}>${icon(glyph, 14)}</button>`;

/** The board's columns, with the shared label set (Local custom stages keep their own label). */
// Thai mode on the Space board (R6 restores what R5 dropped): the pre-R5 stage labels and copy.
const isThai = (s) => s?.settings?.language === "th";
// One language per column label (blind test 2 #15: "Open · รอทำ" doubled both).
const SPACE_STAGES_TH = { open: "รอทำ", in_progress: "กำลังทำ", review: "รอตรวจ", done: "เสร็จแล้ว" };

export function boardStages(s, kind = "local") {
  if (kind === "space") return SPACE_STAGES.map((stage, position) => ({ stage, label: isThai(s) ? SPACE_STAGES_TH[stage] : STAGE_LABELS[stage], position, done: stage === "done" }));
  return (s.workflow || []).map((step) => ({ ...step, label: stageLabel(step.stage, step.label) }));
}

// ---------- shared pieces ----------

function filters(model) {
  return `<div class="workboard-filters bd-seg" role="group" aria-label="${model.kind === "space" ? T("Filter cards", "กรองการ์ด") : T("Filter tasks", "กรองงาน")}">${model.filters.map(([id, label, n]) =>
    `<button type="button" data-act="board-filter" data-filter="${id}"${model.kind === "space" ? ' data-scope="space"' : ""} aria-pressed="${model.filter === id}">${esc(label)} <span class="n"${id !== "all" && n > 0 ? " data-nonzero" : ""}>${n == null ? sk.line(14, "sk-count") : n}</span></button>`).join("")}</div>`;
}

function layoutSwitch(model) {
  return `<div class="layout-switch bd-seg" role="group" aria-label="${T("Layout", "รูปแบบการแสดง")}">${["board", "list"].map((layout) =>
    `<button type="button" data-act="board-layout" data-layout="${layout}" aria-pressed="${(layout === "list") === model.list}">${icon(layout === "list" ? "list" : "board", 13)}${layout === "list" ? T("List", "รายการ") : T("Board", "บอร์ด")}</button>`).join("")}</div>`;
}

export function emptyState(title, line, actions = "") {
  return `<div class="workboard-empty bd-empty"><span class="bd-glyphbox" aria-hidden="true">${icon("board", 20)}</span><h2>${esc(title)}</h2>${line ? `<p>${esc(line)}</p>` : ""}${actions ? `<div class="bd-empty-acts">${actions}</div>` : ""}</div>`;
}

export const cardAttrs = (model, card, label) =>
  `data-id="${esc(card.id)}" data-stage="${esc(card.stage)}" tabindex="0" aria-roledescription="${model.list ? T("task row", "แถวงาน") : T("draggable card", "การ์ดที่ลากได้")}" aria-label="${esc(label)}" aria-keyshortcuts="M Shift+F10 Alt+ArrowLeft Alt+ArrowRight${model.reorder ? " Alt+ArrowUp Alt+ArrowDown" : ""}"`;

function columnView(model, step, cards) {
  const drag = model.drag;
  const over = Boolean(drag?.id) && drag.over === step.stage;
  const parts = cards.map((card) => model.card(card));
  if (over) {
    // Show where the card will land: the pointer's spot when the order is stored, else the top.
    const source = model.cards.find((card) => card.id === drag.id);
    const rest = cards.filter((card) => card.id !== drag.id);
    const index = Number.isInteger(drag.index) ? drag.index : source ? landingIndex(rest, source, model.pinned) : 0;
    const anchor = rest[index];
    parts.splice(anchor ? cards.indexOf(anchor) : cards.length, 0, '<div class="bd-drop-line" aria-hidden="true"></div>');
  }
  const html = parts.join("");
  const add = model.newAct
    ? `<button type="button" class="lane-add bd-ghost-add" data-act="${model.newAct}" data-stage="${esc(step.stage)}">${icon("plus", 12)}${T("Add card", "เพิ่มการ์ด")}</button>`
    : model.kind === "space"
    ? `<button type="button" class="lane-add bd-ghost-add" data-act="space-board-new" data-stage="${esc(step.stage)}">${icon("plus", 12)}${model.th ? "เพิ่มการ์ด" : "Add card"}</button>`
    : `<button type="button" class="lane-add bd-ghost-add" data-act="new-task" data-stage="${esc(step.stage)}">${icon("plus", 12)}${T("Add task", "เพิ่มงาน")}</button>`;
  const newAct = model.newAct || (model.kind === "space" ? "space-board-new" : "new-task");
  return `<section class="column bd-col${over ? " drop-target" : ""}" data-stage="${esc(step.stage)}" data-tone="${stageTone(step)}" aria-label="${esc(step.label)}">` +
    `<div class="column-head bd-col-h">${stageRing(stageTone(step))}<span class="bd-col-name">${esc(step.label)}</span><span class="count">${cards.length}</span>` +
    `${iconButton("plus", newAct, model.th ? `เพิ่มการ์ดใน ${step.label}` : model.kind !== "local" ? "New card in " + step.label : T("New task in " + step.label, "เพิ่มงานใน " + step.label), `data-stage="${esc(step.stage)}"`)}</div>` +
    `<div class="column-cards bd-cards">${html}${cards.length ? "" : add}</div></section>`;
}

/** The shared board: header, toolbar, then columns or list, or an empty state. */
export function boardView(model) {
  const head = `<header class="workboard-head bd-head"><h1>${icon("board", 15)}<span>${esc(model.title)}</span></h1>` +
    `${model.topic ? `<span class="bd-topic">${esc(model.topic)}</span>` : ""}${model.places || ""}<div class="bd-acts">${model.actions}</div></header>`;
  const toolbar = `<div class="workboard-controls bd-toolbar">${model.toolbar || filters(model)}<span class="bd-spacer"></span>${model.meter || ""}${layoutSwitch(model)}</div>`;
  const byStage = new Map(model.stages.map((step) => [step.stage, []]));
  for (const card of model.visible) byStage.get(card.stage)?.push(card);
  let body;
  if (!model.visible.length && model.filter !== "all") body = model.filteredEmpty;
  else if (model.list) {
    body = model.visible.length
      ? '<div class="workboard-list bd-list">' + model.stages.map((step) => {
        const rows = byStage.get(step.stage);
        if (!rows.length) return "";
        return `<div class="bd-lgroup">${stageRing(stageTone(step))}<span>${esc(step.label)}</span><span class="n">${rows.length}</span></div>` + rows.map((card) => model.row(card)).join("");
      }).join("") + "</div>"
      : model.noCards;
  } else {
    body = `<div class="kanban workflow-board bd-board" data-kind="${model.kind}">` + model.stages.map((step) => columnView(model, step, byStage.get(step.stage))).join("") + "</div>";
  }
  return `<div class="bd" data-kind="${model.kind}" data-scope="${esc(model.scope)}" data-layout="${model.list ? "list" : "board"}"${model.reorder ? ' data-order="1"' : ""}${model.busy ? ' aria-busy="true"' : ""}>` +
    head + toolbar + (model.suggested || "") + (model.composer || "") + `<div class="bd-body" data-scroll="board-${model.kind}">${body}</div></div>`;
}

/** The thin bar in the toolbar: how the cards are spread over the stages. */
export function stageMeter(stages, cards) {
  const totals = new Map();
  for (const c of cards) totals.set(c.stage, (totals.get(c.stage) || 0) + 1);
  const bar = cards.length ? stageDistribution(stages, totals) : "";
  return bar ? `<figure class="board-meter" title="${T("Cards by stage", "การ์ดตามสถานะ")}"><figcaption class="sr-only">${T("Cards by stage", "การ์ดตามสถานะ")}</figcaption>${bar}<div class="portfolio-stages sr-only">${stageLegend(stages, totals)}</div></figure>` : "";
}

/** K-5 loading skeleton for a board whose data is not here yet: the title and the column names
 *  stay real; the topic, the action, the counts and the cards are blocks. */
export function boardSkeleton(title, th = false) {
  const cardBlock = `<div class="bd-card bd-skel-card" aria-hidden="true">${sk.line("100%")}${sk.line("60%")}<div class="bd-skel-foot">${sk.avatar(14)}${sk.line(48)}</div></div>`;
  const col = (stage, n) => `<section class="bd-col is-skeleton" data-stage="${stage}" data-tone="${stageTone({ stage, done: stage === "done" })}">` +
    `<div class="bd-col-h">${stageRing(stageTone({ stage, done: stage === "done" }))}<span class="bd-col-name">${esc((th && SPACE_STAGES_TH[stage]) || STAGE_LABELS[stage])}</span>${sk.line(14, "sk-count")}</div>` +
    `<div class="bd-cards">${sk.repeat(n, () => cardBlock)}</div></section>`;
  return sk.region(T("Loading the board…", "กำลังโหลดบอร์ด…"), `<header class="bd-head"><h1>${icon("board", 15)}<span>${esc(title)}</span></h1><span class="bd-topic">${sk.line(170)}</span><div class="bd-acts">${sk.row(92)}</div></header>` +
    `<div class="bd-body"><div class="bd-board">${col("open", 2)}${col("in_progress", 1)}${col("review", 1)}${col("done", 2)}</div></div>`,
    { extra: "bd", attrs: 'data-kind="space"' });
}

/** Board error (the Space could not be read): message and Retry. */
export function boardError(title, message) {
  return `<div class="bd" data-kind="space"><header class="bd-head"><h1>${icon("board", 15)}<span>${esc(title)}</span></h1><div class="bd-acts"></div></header>` +
    `<div class="bd-body">${emptyState(T("Could not load the board", "โหลดบอร์ดไม่ได้"), message || T("The relay did not answer.", "รีเลย์ไม่ตอบ"), `<button type="button" class="button" data-act="refresh-space">${icon("refresh", 14)}${T("Retry", "ลองอีกครั้ง")}</button>`)
      .replace('class="workboard-empty bd-empty"', 'class="workboard-empty bd-empty is-error" role="alert"')}</div></div>`;
}

// ---------- Local ----------

function memberStrip(members, taskId, attention) {
  if (!members.length) return `<button type="button" class="board-add-members bd-add-members" data-act="task-people" data-id="${esc(taskId)}" title="${T("Add agents to this task", "เพิ่มเอเจนต์ในงานนี้")}">${icon("plus", 12)}${T("Add sessions", "เพิ่มเซสชัน")}</button>`;
  const avatars = members.map((peer) => {
    const { state, label } = sessionSignal(peer, attention.get(peer.id));
    let status = label;
    if (state === "working" && peer.taskId !== taskId) status = peer.taskId ? T("Working on another task", "กำลังทำงานอื่นอยู่") : T("Working in workspace", "กำลังทำงานในโปรเจกต์");
    return `<button type="button" data-act="session" data-id="${esc(peer.id)}" class="board-member" title="${esc(peer.name + " · " + status)}" aria-label="${esc(peer.name + ", " + status)}">${agentFace(peer, "tiny")}${sessionMark(state)}</button>`;
  }).join("");
  return `<div class="board-members" aria-label="${T("Participating sessions", "เซสชันที่ร่วมงาน")}"><span class="bd-avs">${avatars}</span><span class="bd-names">${members.map((peer) => `<strong>${esc(peer.name)}</strong>`).join(", ")}</span></div>`;
}

function exchangePreview(exchange, names) {
  if (!exchange) return "";
  const sender = names.get(exchange.sessionId) || personName(exchange.author);
  const target = exchange.recipientId ? names.get(exchange.recipientId) || T("Session", "เซสชัน") : T("Everyone on task", "ทุกคนในงาน");
  const label = exchange.unanswered ? T(exchange.unanswered + (exchange.unanswered === 1 ? " open question" : " open questions"), `คำถามค้าง ${exchange.unanswered} ข้อ`) : T("Latest exchange", "คำถามและคำตอบล่าสุด");
  return `<button type="button" class="board-exchange" data-act="task" data-id="${esc(exchange.taskId)}" data-at="${esc(exchange.questionId)}">` +
    `<span class="exchange-label">${icon("chat", 12)}${label}<span class="exchange-route"><b>${esc(sender)}</b> <span aria-label="${T("asked", "ถาม")}">→</span> ${esc(target)}</span></span>` +
    `<span class="exchange-thread"><span class="exchange-body" translate="no">${esc(exchange.question)}</span>` +
    `${exchange.replyId ? `<span class="board-answer">${icon("corner", 12)}<span><b>${esc(names.get(exchange.replySessionId) || exchange.replyAuthor)}</b> · ${esc(exchange.reply)}</span></span>` : ""}</span></button>`;
}

function requestPreview({ kind, row, session, request, task }) {
  if (request?.spec.kind === "cards") return `<button type="button" class="board-request" data-act="task" data-id="${esc(task.id)}" data-at="${esc(row.questionId || "")}">` +
    `<span class="request-label">${icon("board", 12)}<span>${esc(row.label)}</span></span><b class="request-verb">${esc(cardsWords.kind())}</b></button>`;
  if (request?.spec.kind === "run") return `<button type="button" class="board-request" data-act="run-open" data-id="${esc(row.id)}" title="${esc(row.label)}">` +
    `<span class="request-label">${icon("terminal", 12)}<span>${esc(runWords.asks(session.name))}</span></span><span class="request-detail">${esc(row.label)}</span><b class="request-verb">${esc(runWords.review())}</b></button>`;
  const approval = kind === "approval", terminal = kind === "terminal", sending = row.status === "sending", external = !approval && !terminal && row.target !== "you";
  const label = sending ? T("Awaiting confirmation", "รอการยืนยัน") : terminal ? T("Terminal needs input", "เทอร์มินัลรอคุณตอบ") : external ? T("Waiting on ", "รอ ") + (row.target || T("response", "คำตอบ")) : approval ? T("Needs your approval", "รอคุณอนุญาต") : T("Needs your answer", "รอคุณตอบ");
  const verb = sending ? T("View request", "เปิดดูคำขอ") : terminal ? T("Review in terminal", "ดูในเทอร์มินัล") : approval ? T("Review", "ดูคำขอ") : external ? T("Record response", "บันทึกคำตอบ") : T("Answer", "ตอบ");
  const act = approval ? "request" : terminal ? "open-session-terminal" : "input";
  const glyph = approval ? "shield" : terminal ? "terminal" : "inbox";
  const detail = row.label && row.label !== label ? row.label : "";
  return `<button type="button" class="board-request${external || sending ? " delegated" : ""}" data-act="${act}" data-id="${esc(row.id)}"${detail ? ` title="${esc(detail)}"` : ""}>` +
    `<span class="request-label">${icon(glyph, 12)}<span>${esc(session.name)} · ${esc(label)}</span></span>` +
    `${detail ? `<span class="request-detail">${esc(detail)}</span>` : ""}<b class="request-verb">${esc(verb)}</b></button>`;
}

/**
 * The card and the list row of a task on this computer. The project's own board and the board of
 * every Space (all-boards.js, `everywhere`) draw the same card. `model()` is the board it is on;
 * `tag(card)` says where the card lives; `groups` holds each task's sessions.
 */
export function taskCards(s, { groups, label, model, everywhere = false, sample = false, cls = "", tag = () => "", said = (c) => c.title + ", " + label(c.stage) }) {
  const exchangesRead = s.data.boardWorkspace === s.workspaceId;
  const moves = s.boardMoves;
  const exchanges = new Map((exchangesRead ? s.data.boardExchanges || [] : []).map((row) => [row.taskId, row]));
  const lastPost = new Map(), posts = new Map();
  for (const post of s.data.messages || []) {
    posts.set(post.taskId, (posts.get(post.taskId) || 0) + 1);
    const previous = lastPost.get(post.taskId);
    if (!previous || (post.seq ?? post.createdAt) >= (previous.seq ?? previous.createdAt)) lastPost.set(post.taskId, post);
  }
  const names = new Map((s.data.sessions || []).filter((row) => everywhere || row.workspaceId === s.workspaceId).map((row) => [row.id, row.name]));
  const { owner, external } = attentionItems(s.data, sample);
  const requests = new Map(), needsOwner = new Set();
  for (const item of [...owner, ...external]) {
    if (!item.task || (!everywhere && item.project.id !== s.workspaceId)) continue;
    if (!requests.has(item.task.id)) requests.set(item.task.id, []);
    requests.get(item.task.id).push(item);
    if (item.row.status !== "sending" && (item.kind === "approval" || item.kind === "terminal" || item.row.target === "you")) needsOwner.add(item.task.id);
  }
  const spend = cardSpend(s);
  const costChip = (id) => {
    const cost = spend.get(id);
    return cost ? `<span class="bd-cost" title="${esc(T("Estimated this month, at API rates", "ประมาณการเดือนนี้ ตามราคา API") + (cost.partial ? T(" · some usage has no price", " · บางส่วนไม่มีราคา") : ""))}">${esc(cost.text)}${cost.partial ? "+" : ""}</span>` : "";
  };

  function attentionOf(card) {
    const ask = requests.get(card.id) || [];
    return { ask, attention: sessionAttention(ask.filter((item) => item.kind === "approval" || item.kind === "terminal" || item.row.target === "you")) };
  }
  function card(c) {
    const members = groups.get(c.id) || [];
    const { ask, attention } = attentionOf(c);
    const post = lastPost.get(c.id);
    const update = post && post.kind !== "question" && post.kind !== "reply"
      ? `<button type="button" class="board-exchange board-update" data-act="task" data-id="${esc(c.id)}" data-at="${esc(post.id)}"><span class="exchange-label">${icon("chat", 12)}${T("Latest post", "โพสต์ล่าสุด")}<span class="exchange-route">${esc(names.get(post.sessionId) || post.author)}</span></span><span class="exchange-body" translate="no">${esc(post.body)}</span></button>` : "";
    const mark = moves?.mark(c.id) || "";
    const placeholder = s.boardDrag?.id === c.id ? " placeholder" : "";
    const count = posts.get(c.id) || 0;
    return `<article class="work-card task-card bd-card${cls}${needsOwner.has(c.id) ? " needs-owner" : ""}${mark ? " " + mark : ""}${placeholder}" ${cardAttrs(model(), c, said(c))}${mark === "updating" ? ' aria-busy="true"' : ""}>` +
      `<div class="board-card-core"><div class="board-card-head"><button type="button" class="board-card-title" data-act="task" data-id="${esc(c.id)}">${esc(c.title)}</button>` +
      `${askButton(c.id)}<button type="button" class="board-card-brief bd-icon" data-act="copy-task-brief" data-id="${esc(c.id)}" title="${esc(T("Copy agent brief & board commands for ", "คัดลอก brief และคำสั่งบอร์ดของ ") + c.title)}" aria-label="${T("Copy brief", "คัดลอก brief")}">${icon("copy", 13)}</button>${moreButton(c)}</div>` +
      `${c.goal ? `<p class="board-goal">${esc(c.goal)}</p>` : ""}` +
      `${ask.length ? '<div class="board-requests">' + ask.map(requestPreview).join("") + "</div>" : ""}` +
      `${exchangePreview(exchanges.get(c.id), names) || update}</div>` +
      `<div class="bd-foot">${memberStrip(members, c.id, attention)}<span class="bd-foot-r">${tag(c)}${namedChip(s, c.id)}${costChip(c.id)}${count ? `<span class="bd-count" title="${T(`${count} post${count === 1 ? "" : "s"}`, `${count} โพสต์`)}">${icon("chat", 12)}${count}</span>` : ""}</span></div></article>`;
  }
  function row(c) {
    const members = groups.get(c.id) || [];
    const { ask, attention } = attentionOf(c);
    const needs = needsOwner.has(c.id);
    const first = ask[0];
    const mark = moves?.mark(c.id) || "";
    return `<article class="work-card list-card bd-lrow${cls}${needs ? " needs-owner" : ""}${mark ? " " + mark : ""}" ${cardAttrs(model(), c, said(c))}>` +
      `<button type="button" class="board-list-row" data-act="task" data-id="${esc(c.id)}"><span class="bd-lglyph${needs ? " is-needs" : ""}">${icon(needs ? "shield" : "chat", 14)}</span><span class="bd-lt">${esc(c.title)}</span>${c.goal ? `<span class="bd-lm">${esc(c.goal)}</span>` : ""}</button>` +
      `${first ? `<button type="button" class="bd-lneeds${needs ? "" : " delegated"}" data-act="${first.request?.spec.kind === "cards" ? `task" data-at="${esc(first.row.questionId || "")}` : first.request?.spec.kind === "run" ? "run-open" : first.kind === "approval" ? "request" : first.kind === "terminal" ? "open-session-terminal" : "input"}" data-id="${esc(first.request?.spec.kind === "cards" ? first.task.id : first.row.id)}">${esc(requestLabel(first))}</button>` : ""}` +
      `${tag(c)}${namedChip(s, c.id)}${costChip(c.id)}${members.length ? memberStrip(members, c.id, attention) : ""}<span class="bd-tag">${esc(label(c.stage))}</span>` +
      `${askButton(c.id)}<button type="button" class="board-card-brief bd-icon" data-act="copy-task-brief" data-id="${esc(c.id)}" title="${esc(T("Copy agent brief & board commands for ", "คัดลอก brief และคำสั่งบอร์ดของ ") + c.title)}" aria-label="${T("Copy brief", "คัดลอก brief")}">${icon("copy", 13)}</button>${moreButton(c)}</article>`;
  }
  function moreButton(c) {
    const tip = T("More actions for " + c.title, "การทำงานเพิ่มเติมของ " + c.title);
    return `<button type="button" class="board-card-more bd-icon" data-task-more data-id="${esc(c.id)}" aria-haspopup="menu" title="${esc(tip)}" aria-label="${esc(tip)}">${icon("dots", 13)}</button>`;
  }
  return { card, row, needsOwner, exchanges };
}

export function collaborationBoard(s, { project, cards, workflow, groups, places = "" }) {
  const list = s.boardLayout === "list", filter = s.boardFilter || "all";
  const th = isThai(s), T = (en, thai) => (th ? thai : en);
  const stages = boardStages({ workflow }, "local");
  const archived = (s.data.archivedTasks || []).filter((row) => row.workspaceId === s.workspaceId);
  const scoped = s.data.boardWorkspace === s.workspaceId;
  const collaborators = new Set();
  for (const members of groups.values()) for (const peer of members) collaborators.add(peer.id);
  const totals = new Map();
  for (const card of cards) totals.set(card.stage, (totals.get(card.stage) || 0) + 1);
  const completed = stages.reduce((n, step) => n + (step.done ? totals.get(step.stage) || 0 : 0), 0);
  const distribution = stageDistribution(stages, totals);
  const moves = s.boardMoves;
  const label = (stage) => stages.find((step) => step.stage === stage)?.label || stage;
  const { card, row, needsOwner, exchanges } = taskCards(s, { groups, label, model: () => model, sample: Boolean(project?.sample) });
  const pinned = (card) => needsOwner.has(card.id);
  // The same cards as Needs you > Ready to check, and what each card cost this month (Insights > By card).
  const review = new Set((s.data.review || []).map((row) => row.taskId));
  const toCheck = cards.filter((card) => review.has(card.id)).length;
  const ordered = boardOrder(cards);
  const visible = filter === "archived" ? [] : ordered.filter((card) => (filter === "needs" ? needsOwner.has(card.id) : filter === "check" ? review.has(card.id) : filter === "questions" ? exchanges.get(card.id)?.unanswered > 0 : true))
    .sort((a, b) => Number(pinned(b)) - Number(pinned(a)));
  const questionCards = [...exchanges.values()].filter((item) => item.unanswered > 0).length;
  const canInstallSkill = Boolean(project?.path && !project.sample && !project.folderless);

  function archivedView() {
    if (!archived.length) return emptyState(T("No archived tasks", "ไม่มีงานที่เก็บถาวร"),
      T("Archive a task from its … menu or by right-clicking it. It leaves the board and keeps its history.", "เก็บงานถาวรได้จากเมนู … หรือคลิกขวาที่การ์ด งานจะออกจากบอร์ดแต่ประวัติยังอยู่ครบ"),
      `<button type="button" class="button" data-act="board-filter" data-filter="all">${esc(T("Show all tasks", "แสดงงานทั้งหมด"))}</button>`);
    return `<section class="bd-archived" aria-label="${esc(T("Archived tasks", "งานที่เก็บถาวร"))}">` +
      `<p class="bd-archived-note">${esc(T("Hidden from the board, sidebar, Home and search. Conversation, steps and files are kept.", "ซ่อนจากบอร์ด แถบข้าง หน้าแรก และการค้นหา บทสนทนา ขั้นตอน และไฟล์ยังเก็บไว้ครบ"))}</p>` +
      `<ul class="bd-archived-list">` + archived.map((c) =>
        `<li class="bd-arow" data-archived-id="${esc(c.id)}"><span class="bd-lglyph">${icon("archive", 14)}</span><span class="bd-lt">${esc(c.title)}</span>` +
        `<span class="bd-lm">${esc(label(c.stage))} · ${esc(T("Archived", "เก็บถาวร"))} ${esc(ago(c.archivedAt, isThai(s)))}</span>` +
        `<button type="button" class="button bd-arow-btn" data-task-restore data-id="${esc(c.id)}" aria-label="${esc(T("Restore " + c.title, "กู้คืน " + c.title))}">${icon("refresh", 13)}${esc(T("Restore", "กู้คืน"))}</button>` +
        `<button type="button" class="button bd-arow-btn is-danger" data-task-delete data-id="${esc(c.id)}" aria-label="${esc(T("Delete " + c.title, "ลบ " + c.title))}">${icon("trash", 13)}${esc(T("Delete…", "ลบ…"))}</button></li>`).join("") +
      `</ul></section>`;
  }
  const local = project && !project.sample;
  const transfer = (action, glyph, label) => `<button type="button" role="menuitem" data-act="${action}" data-id="${esc(project.id)}">${icon(glyph, 14)}<span>${esc(label)}</span></button>`;
  const menuItems = [
    local ? transfer("bring-cards", "plus", T("Bring in cards", "นำการ์ดเข้า")) : "",
    local && canInstallSkill ? transfer("save-cards", "folder", T("Save finished cards to the repo", "บันทึกการ์ดที่เสร็จแล้วลง repo")) : "",
    canInstallSkill ? `<button type="button" role="menuitem" data-act="install-board-skill" data-id="${esc(project.id)}" title="${T("Install century-board SKILL.md into .agents/skills and .claude/skills", "ติดตั้ง SKILL.md ของ century-board ลงใน .agents/skills และ .claude/skills")}">${icon("terminal", 14)}<span>${T("Install board skill", "ติดตั้ง skill ของบอร์ด")}</span></button>` : "",
    visible.length ? `<button type="button" role="menuitem" class="board-open-desk" data-act="task" data-id="${esc(visible[0].id)}" title="${T("Read a card beside its agents and evidence", "อ่านการ์ดพร้อมเอเจนต์และหลักฐาน")}">${icon("open", 14)}<span>${T("Open desk", "เปิดบทสนทนา")}</span></button>` : "",
  ].filter(Boolean).join("");
  const actions = (menuItems ? `<details class="bd-menu"><summary class="bd-icon" title="${T("Board menu", "เมนูบอร์ด")}" aria-label="${T("Board menu", "เมนูบอร์ด")}">${icon("dots", 14)}</summary><div class="bd-menu-pop" role="menu">${menuItems}</div></details>` : "") +
    `<button type="button" class="button primary bd-new" data-act="new-task" data-bd-new>${icon("plus", 14)}${T("New task", "งานใหม่")}<kbd>${modKey()}⇧N</kbd></button>`;
  const model = {
    kind: "local", scope: s.workspaceId || "", list, filter, stages, cards, visible, pinned, drag: s.boardDrag, reorder: hasOrder(cards),
    busy: Boolean(moves?.busy),
    title: T("Board", "บอร์ด"), places,
    topic: T(`${completed} of ${cards.length} task${cards.length === 1 ? "" : "s"} done · ${collaborators.size} session${collaborators.size === 1 ? "" : "s"}`, `เสร็จแล้ว ${completed} จาก ${cards.length} งาน · ${collaborators.size} เซสชัน`),
    actions,
    filters: [["all", T("All", "ทั้งหมด"), cards.length], ["check", T("To check", "รอตรวจ"), toCheck], ["needs", T("Needs you", "รอคุณอยู่"), needsOwner.size], ["questions", T("Open questions", "คำถามค้าง"), scoped ? questionCards : null], ["archived", T("Archived", "เก็บถาวร"), archived.length]],
    meter: distribution ? `<figure class="board-meter" title="${T("Tasks by stage", "งานตามสถานะ")}"><figcaption class="sr-only">${T("Tasks by stage", "งานตามสถานะ")}</figcaption>${distribution}<div class="portfolio-stages sr-only">${stageLegend(stages, totals)}</div></figure>` : "",
    card, row, suggested: project?.sample ? "" : cardsStrip(openRequests(s.data), s.data, { project: s.workspaceId }),
    // K-6: until the conversations are read, Open questions shows four question rows.
    filteredEmpty: filter === "archived" ? archivedView() : filter === "questions" && !scoped ? questionsSkeleton() : emptyState(
      filter === "check" ? T("Nothing to check", "ไม่มีงานรอตรวจ") : filter === "needs" ? T("No tasks need your response", "ไม่มีงานที่รอคุณ") : T("No open peer questions", "ไม่มีคำถามค้างระหว่างเซสชัน"),
      filter === "check" ? T("Cards in a review column show up here.", "การ์ดในคอลัมน์รอตรวจจะแสดงที่นี่") : filter === "needs" ? T("Cards that wait on an approval or an answer show up here.", "การ์ดที่รอการอนุญาตหรือคำตอบจะแสดงที่นี่") : scoped ? T("Questions between sessions show up here until someone answers.", "คำถามระหว่างเซสชันจะอยู่ที่นี่จนกว่าจะมีคนตอบ") : "",
      `<button type="button" class="button" data-act="board-filter" data-filter="all">${T("Show all tasks", "แสดงงานทั้งหมด")}</button>`),
    noCards: emptyState(T("No tasks yet", "ยังไม่มีงาน"), T("A task is a shared card that people and sessions work on together.", "งานคือการ์ดที่คนและเซสชันทำร่วมกัน"), `<button type="button" class="button" data-act="new-task">${icon("plus", 14)}${T("Create a task", "สร้างงาน")}</button>`),
  };
  return boardView(model);
}

/** K-6: the Open questions list while the conversations load. */
function questionsSkeleton() {
  const widths = [[300, 180], [240, 210], [320, 150], [260, 190]];
  return sk.region(T("Loading conversations…", "กำลังโหลดบทสนทนา…"), `<div class="sk-qlist">${widths.map(([t, sub]) =>
    sk.listRow({ title: t, sub, trail: sk.avatar(20) + sk.line(56) })).join("")}</div>`, { extra: "bd-sk-questions" });
}

function requestLabel({ kind, row, session, request }) {
  if (request?.spec.kind === "cards") return row.label;
  if (request?.spec.kind === "run") return runWords.asks(session.name);
  const sending = row.status === "sending", external = kind !== "approval" && kind !== "terminal" && row.target !== "you";
  return session.name + " · " + (sending ? T("Awaiting confirmation", "รอการยืนยัน") : kind === "terminal" ? T("Terminal needs input", "เทอร์มินัลรอคุณตอบ") : external ? T("Waiting on ", "รอ ") + (row.target || T("response", "คำตอบ")) : kind === "approval" ? T("Needs your approval", "รอคุณอนุญาต") : T("Needs your answer", "รอคุณตอบ"));
}

// ---------- Space ----------

function assigneeMark(name, agents) {
  const provider = agents.get(String(name || "").toLowerCase());
  if (provider) return agentFace({ name, provider }, "tiny");
  const initials = personMark(String(name || "").replace(/[_-]+/g, " "));
  return `<span class="bd-initials" aria-hidden="true">${esc(initials)}</span>`;
}

/** Space #task-board channel on the shared board (stages Open / In progress / In review / Done). */
export function spaceBoard(s, detail, ch) {
  const sp = detail.space;
  // Relays with `boardOrder` return a rank per card; older ones list newest first.
  const cards = boardOrder(detail.boardCards || []);
  const stages = boardStages(s, "space");
  const list = s.boardLayout === "list", filter = s.spaceBoardFilter || "all";
  const agents = new Map();
  for (const device of detail.devices || []) for (const agent of device.agents || []) if (agent?.name) agents.set(String(agent.name).toLowerCase(), agent.provider);
  // The Space board has no Needs you or question data yet (R8); those filters stay empty.
  // "Mine" (agent-work.js): cards assigned to this device or its agents.
  const mine = mineCards(s, detail, cards);
  const toCheck = cards.filter((c) => c.stage === "review");
  const visible = filter === "all" ? cards : filter === "mine" ? mine : filter === "check" ? toCheck : [];
  const moves = s.boardMoves;
  const th = isThai(s);
  const T = (en, thai) => (th ? thai : en);
  const label = (stage) => (th && SPACE_STAGES_TH[stage]) || stageLabel(stage);
  function card(c) {
    const mark = moves?.mark(c.id) || "";
    const placeholder = s.boardDrag?.id === c.id ? " placeholder" : "";
    const who = c.assignee || "";
    const when = c.updatedAt ? ago(c.updatedAt, th) : "";
    return `<article class="work-card space-card bd-card${mark ? " " + mark : ""}${placeholder}" ${cardAttrs(model, c, c.title + ", " + label(c.stage))}${mark === "updating" ? ' aria-busy="true"' : ""}>` +
      `<div class="board-card-core"><div class="board-card-head"><span class="board-card-title">${esc(c.title)}</span></div>` +
      `${cardIssueChips(s, detail, c)}${cardNotes(c) ? `<p class="board-goal">${esc(cardNotes(c))}</p>` : ""}${cardProgressLine(s, c)}${cardResultLine(s, c)}</div>` +
      `<div class="bd-foot">${cardAssignee(s, detail, c, who ? assigneeMark(who, agents) : "")}` +
      `<span class="bd-foot-r">${noteCount(c)}${when ? `<span>${esc(when)}</span>` : ""}</span></div></article>`;
  }
  function row(c) {
    const mark = moves?.mark(c.id) || "";
    return `<article class="work-card list-card bd-lrow${mark ? " " + mark : ""}" ${cardAttrs(model, c, c.title + ", " + label(c.stage))}>` +
      `<span class="board-list-row"><span class="bd-lglyph">${icon("board", 14)}</span><span class="bd-lt">${esc(c.title)}</span>${cardNotes(c) ? `<span class="bd-lm">${esc(cardNotes(c))}</span>` : ""}</span>` +
      `${cardIssueChips(s, detail, c)}${cardAssignee(s, detail, c, c.assignee ? assigneeMark(c.assignee, agents) : "")}<span class="bd-tag">${esc(label(c.stage))}</span></article>`;
  }
  const composing = typeof s.spaceBoardNew === "string";
  const composer = composing ? `<form class="space-inline-form bd-composer" data-form="space-board-create" data-space="${esc(sp.id)}" data-channel="${esc(ch.id)}" aria-label="${T("New card", "การ์ดใหม่")}">
      <input name="title" required placeholder="${T("Card title", "ชื่อการ์ด")}" autocomplete="off" aria-label="${T("Card title", "หัวข้อการ์ด")}" data-draft="space-board-title" />
      <input name="body" placeholder="${T("Notes or acceptance criteria (optional)", "รายละเอียดสั้นๆ หรือเกณฑ์ผ่าน (ไม่บังคับ)")}" autocomplete="off" aria-label="${T("Notes", "รายละเอียด")}" />
      ${assigneeSelect(s, detail, null, ` aria-label="${T("Assignee", "ผู้รับผิดชอบ")}"`)}
      <select name="stage" aria-label="${T("Stage", "สถานะ")}">${stages.map((step) => `<option value="${step.stage}"${(s.spaceBoardNew || "open") === step.stage ? " selected" : ""}>${esc(step.label)}</option>`).join("")}</select>
      <button type="submit" class="button primary">${T("Add card", "+ เพิ่มการ์ด")}</button><button type="button" class="button bd-ghost" data-act="space-board-new-cancel">${T("Cancel", "ยกเลิก")}</button>
    </form>` : "";
  const model = {
    kind: "space", th, scope: sp.id, list, filter, stages, cards, visible, pinned: () => false, drag: s.boardDrag, reorder: Boolean(detail.boardOrder),
    busy: Boolean(moves?.busy),
    title: ch.name || "task-board",
    topic: channelTopic(ch.topic) || T(`Shared board for ${sp.name} · synced across devices`, `บอร์ดงานกลางของ ${sp.name} · ซิงก์ทุกเครื่อง`),
    actions: iconButton("refresh", "refresh-space", T("Refresh", "รีเฟรช")) +
      `<button type="button" class="button primary bd-new" data-act="space-board-new" data-bd-new>${icon("plus", 14)}${T("New card", "การ์ดใหม่")}<kbd>${modKey()}⇧N</kbd></button>`,
    filters: [["all", T("All", "ทั้งหมด"), cards.length], ["mine", T("Mine", "ของฉัน"), mine.length], ["check", T("To check", "รอตรวจ"), toCheck.length], ["needs", T("Needs you", "รอคุณอยู่"), 0], ["questions", T("Open questions", "คำถามค้าง"), 0]],
    meter: stageMeter(stages, cards),
    card, row, composer, suggested: cardsStrip(openRequests(s.data), s.data, { space: sp.id }),
    filteredEmpty: emptyState(filter === "mine" ? T("Nothing assigned to you or your agents", "ยังไม่มีงานที่มอบให้คุณหรือเอเจนต์ของคุณ") : filter === "check" ? T("Nothing to check", "ไม่มีงานรอตรวจ") : filter === "needs" ? T("No cards need your response", "ไม่มีการ์ดที่รอคุณ") : T("No open questions", "ไม่มีคำถามค้าง"),
      filter === "mine" ? T("Assign a card or an issue to see it here.", "มอบหมายการ์ดหรือ Issue แล้วจะเห็นที่นี่") : filter === "check" ? T("Cards in Review show up here.", "การ์ดในคอลัมน์รอตรวจจะแสดงที่นี่") : T("This Space board does not track approvals or questions yet.", "บอร์ดของ Space นี้ยังไม่ติดตามคำขออนุญาตหรือคำถาม"),
      `<button type="button" class="button" data-act="board-filter" data-scope="space" data-filter="all">${T("Show all cards", "แสดงการ์ดทั้งหมด")}</button>`),
    noCards: emptyState(T("No cards yet", "ยังไม่มีการ์ด"), T("Cards on this board sync to every device in the Space.", "การ์ดบนบอร์ดนี้ซิงก์ไปทุกเครื่องใน Space"), `<button type="button" class="button" data-act="space-board-new">${icon("plus", 14)}${T("New card", "การ์ดใหม่")}</button>`),
  };
  return boardView(model);
}

// ---------- controller: drag, keyboard, move menu, undo ----------

/**
 * Wire the board once. `app` gives the controller what it needs from app.js:
 *   state, paint(), invoke(op, payload), refresh() (Local), loadSpace(spaceId) (Space), detailError(err)
 */
export function installBoard(app) {
  const { state } = app;
  const moves = createMoves();
  state.boardMoves = moves;
  let press = null, drag = null, swallow = false, menu = null;

  const root = () => document.querySelector("#page .bd");
  const kindOf = (el) => el?.closest(".bd")?.dataset.kind || "local";
  // In-column order is stored for this board (Local, or a Space whose relay supports it).
  const orderable = () => root()?.dataset.order === "1";
  const scopeOf = (el) => el?.closest(".bd")?.dataset.scope || "";
  const cardEl = (id) => document.querySelector(`#page .bd-card[data-id="${CSS.escape(id)}"], #page .bd-lrow[data-id="${CSS.escape(id)}"]`);
  const stagesFor = (kind) => (kind !== "local" ? boardStages(state, "space") : boardStages({ workflow: app.workflow() }, "local"));
  // "all" is the Taskboard (all-boards.js): it only finds a card; a move happens at the card's home.
  // A Space's cards are held twice while it is open and on the Taskboard: both are kept the same.
  const cardsFor = (kind, scope = "") => (kind === "all" ? app.allCards?.() || []
    : kind === "space" ? (!scope || state.spaceDetail?.space?.id === scope ? state.spaceDetail : state.boards?.[scope]?.detail)?.boardCards || []
    : state.data?.tasks || []);
  const setCards = (kind, next, scope = "") => {
    if (kind !== "space") { state.data = { ...state.data, tasks: next }; return; }
    if (state.spaceDetail && (!scope || state.spaceDetail.space?.id === scope)) state.spaceDetail = { ...state.spaceDetail, boardCards: next };
    const held = scope && state.boards?.[scope];
    if (held?.detail) state.boards = { ...state.boards, [scope]: { ...held, detail: { ...held.detail, boardCards: next } } };
  };
  // How long the moved / failed ring stays (the visual harness holds it so its shots are stable).
  const markMs = (ms) => globalThis.__boardMarkMs ?? ms;
  const focusCard = (id) => requestAnimationFrame(() => cardEl(id)?.focus({ preventScroll: false }));

  // ----- toasts (bottom right; Undo / Retry) -----
  function toast(html, kind, ms) {
    let box = document.getElementById("board-toasts");
    if (!box) {
      box = document.createElement("div");
      box.id = "board-toasts";
      box.className = "bd-toasts";
      document.body.append(box);
    }
    const el = document.createElement("div");
    el.className = "bd-toast " + kind;
    el.setAttribute("role", kind === "err" ? "alert" : "status");
    el.innerHTML = html;
    box.replaceChildren(el);
    clearTimeout(box._timer);
    box._timer = setTimeout(() => el.remove(), ms);
  }
  const closeToasts = () => document.getElementById("board-toasts")?.replaceChildren();

  // ----- the move itself -----
  async function run(request) {
    if (request.kind === "all") {
      const found = cardsFor("all").find((row) => row.id === request.id);
      if (!found) return;
      const to = found.kind === "local" ? app.stageFor(found.workspaceId, request.to) : request.to;
      if (!to) {
        toast(`${icon("alert", 14)}<span>${T(`${esc(found.place)} has no such stage. Open its project board to move this card.`, `${esc(found.place)} ไม่มีสถานะนี้ เปิดบอร์ดของโปรเจกต์เพื่อย้ายการ์ด`)}</span>`, "err", 7100);
        return;
      }
      request = { ...request, kind: found.kind, scope: found.kind === "space" ? found.home : found.workspaceId, to };
    }
    const kind = request.kind, home = kind === "space" ? request.scope : "";
    const card = cardsFor(kind, home).find((row) => row.id === request.id);
    if (!card) return;
    const stages = kind === "local" ? boardStages({ workflow: app.workflow(card.workspaceId) }, "local") : stagesFor(kind);
    const name = (stage) => stages.find((step) => step.stage === stage)?.label || stageLabel(stage);
    // A card moved from the sidebar has no board on screen; Local cards always keep their order.
    const ordered = root() ? orderable() : kind === "local" && hasOrder(cardsFor(kind, home));
    if (!ordered) delete request.before;
    if (request.before !== undefined && request.to === card.stage && request.before === restoreBefore(cardsFor(kind, home), card.id)) return; // dropped where it was
    const move = moves.begin({
      ...request, from: card.stage, title: card.title,
      prior: { stage: card.stage, updatedAt: card.updatedAt, rank: card.rank },
      ...(ordered ? { restore: restoreBefore(cardsFor(kind, home), card.id) } : {}),
    });
    if (!move) return;
    closeToasts();
    setCards(kind, withPlacement(cardsFor(kind, home), card.id, move.to, move.before), home);
    app.paint();
    focusCard(card.id);
    try {
      const place = move.before !== undefined ? { before: move.before, fromStage: move.from } : {};
      if (kind === "space") {
        // `wasStage`: the backend only looks for a linked issue to follow when Done is involved.
        await app.invoke("desktop.spaceBoardUpdate", { spaceId: move.scope, cardId: card.id, stage: move.to, wasStage: move.from, ...place });
        await app.loadSpace(move.scope);
      } else {
        await app.invoke("task.move", { taskId: card.id, stage: move.to, ...place });
        await app.refresh();
      }
      moves.succeed();
      app.paint();
      focusCard(card.id);
      const where = move.from === move.to ? "within " : "to ", to = esc(name(move.to));
      toast(move.undo
        ? `${icon("check", 14)}<span>${T(`Move undone. “${esc(card.title)}” is back ${move.from === move.to ? "in its place in" : "in"} ${to}.`, `เลิกย้ายแล้ว “${esc(card.title)}” กลับไปที่${move.from === move.to ? "เดิมใน" : ""} ${to}`)}</span>`
        : `${icon("check", 14)}<span>${T(`Moved “${esc(card.title)}” ${where}${to}.`, `ย้าย “${esc(card.title)}” ${move.from === move.to ? "ภายใน" : "ไปที่"} ${to} แล้ว`)}</span><button type="button" class="button bd-toast-btn" data-bd-undo>${T("Undo", "เลิกทำ")} <kbd>${modKey()}Z</kbd></button>`,
      "ok", move.undo ? 3300 : 6000);
      setTimeout(() => { moves.clearMark(card.id, "just-moved"); app.paint(); }, markMs(1600));
    } catch (err) {
      moves.fail();
      setCards(kind, cardsFor(kind, home).map((row) => (row.id === card.id ? { ...row, ...move.prior } : row)), home);
      app.paint();
      focusCard(card.id);
      toast(`${icon("alert", 14)}<span>${T(`Could not move “${esc(card.title)}”: ${esc(app.detailError(err))} It is back in ${esc(name(move.from))}.`, `ย้าย “${esc(card.title)}” ไม่ได้: ${esc(backendText(app.detailError(err)))} การ์ดกลับไปที่ ${esc(name(move.from))} แล้ว`)}</span>` +
        `<button type="button" class="button bd-toast-btn" data-bd-retry="${esc(JSON.stringify({ kind, id: card.id, to: move.to, scope: move.scope, ...(move.before !== undefined ? { before: move.before } : {}) }))}">${T("Retry", "ลองอีกครั้ง")}</button>`, "err", 7100);
      setTimeout(() => { moves.clearMark(card.id, "move-failed"); app.paint(); }, markMs(2400));
      (kind === "space" ? app.loadSpace(move.scope) : app.refresh())?.catch?.(() => {});
    }
  }
  const moveTo = (el, to) => run({ kind: kindOf(el), id: el.dataset.id, to, scope: scopeOf(el) });
  function undo() {
    const back = moves.takeUndo();
    if (back) run(back);
  }

  // ----- pointer drag (between columns, and inside one when the order is stored) -----
  function columnAt(x, y) {
    const col = document.elementFromPoint(x, y)?.closest?.("#page .bd-board .bd-col");
    return col || null;
  }
  function showTarget(stage, y) {
    if (!drag) return;
    const col = stage ? document.querySelector(`#page .bd-col[data-stage="${CSS.escape(stage)}"]`) : null;
    const list = col?.querySelector(".bd-cards");
    const rest = list ? [...list.querySelectorAll(".bd-card")].filter((el) => el.dataset.id !== drag.id) : [];
    const pinned = (el) => el.classList.contains("needs-owner");
    const at = !list ? -1 : drag.ordered
      ? pointerIndex(rest, rest.map((el) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; }), y, drag.source, pinned)
      : landingIndex(rest, drag.source, pinned);
    if (drag.over === stage && drag.index === at) return;
    drag.over = stage;
    drag.index = at;
    drag.before = at < 0 ? undefined : beforeAt(rest.map((el) => ({ id: el.dataset.id })), at);
    state.boardDrag = { id: drag.id, over: stage, ...(drag.ordered && at >= 0 ? { index: at } : {}) };
    document.querySelectorAll("#page .bd-col.drop-target").forEach((el) => el.classList.remove("drop-target"));
    document.querySelectorAll("#page .bd-drop-line").forEach((line) => line.remove());
    if (!list) return;
    col.classList.add("drop-target");
    const line = document.createElement("div");
    line.className = "bd-drop-line";
    line.setAttribute("aria-hidden", "true");
    list.insertBefore(line, rest[at] || list.querySelector(".bd-ghost-add") || null);
  }
  function endDrag(commit) {
    const was = drag;
    press = null;
    drag = null;
    state.boardDrag = null;
    if (!was) return;
    swallow = true;
    setTimeout(() => { swallow = false; }, 0);
    was.ghost.remove();
    document.body.classList.remove("bd-dragging");
    document.querySelectorAll("#page .bd-card.placeholder").forEach((el) => el.classList.remove("placeholder"));
    document.querySelectorAll("#page .bd-col.drop-target").forEach((col) => col.classList.remove("drop-target"));
    document.querySelectorAll("#page .bd-drop-line").forEach((line) => line.remove());
    if (commit && was.over) run({ kind: was.kind, id: was.id, to: was.over, scope: was.scope, ...(was.ordered ? { before: was.before } : {}) });
  }
  document.addEventListener("pointerdown", (e) => {
    const card = e.target.closest?.("#page .bd-board .bd-card");
    if (!card || e.button !== 0 || !e.isPrimary || card.classList.contains("updating")) return;
    if (e.target.closest("button:not(.board-card-title), a, input, select, textarea, summary")) return;
    if (moves.busy) return; // one move at a time
    press = { card, x: e.clientX, y: e.clientY };
  });
  document.addEventListener("pointermove", (e) => {
    if (!press) return;
    if (!drag) {
      if (!passedThreshold(press, { x: e.clientX, y: e.clientY })) return;
      const card = press.card;
      if (!card.isConnected) { press = null; return; }
      const rect = card.getBoundingClientRect();
      const ghost = card.cloneNode(true);
      ghost.classList.add("lifted");
      ghost.classList.remove("placeholder", "just-moved", "move-failed");
      ghost.removeAttribute("tabindex");
      ghost.setAttribute("aria-hidden", "true");
      ghost.style.width = rect.width + "px";
      document.body.append(ghost);
      drag = { id: card.dataset.id, kind: kindOf(card), scope: scopeOf(card), from: card.dataset.stage, source: card, ghost, dx: press.x - rect.left, dy: press.y - rect.top, over: "", index: -1, ordered: orderable() };
      state.boardDrag = { id: drag.id, over: "" };
      card.classList.add("placeholder");
      document.body.classList.add("bd-dragging");
      getSelection?.()?.removeAllRanges?.();
    }
    e.preventDefault();
    drag.ghost.style.left = e.clientX - drag.dx + "px";
    drag.ghost.style.top = e.clientY - drag.dy + "px";
    const body = document.querySelector("#page .bd-body");
    if (body) {
      const r = body.getBoundingClientRect();
      if (e.clientX < r.left + 40) body.scrollLeft -= 14;
      else if (e.clientX > r.right - 40) body.scrollLeft += 14;
    }
    const col = columnAt(e.clientX, e.clientY);
    showTarget(dropStage(drag.from, col?.dataset.stage, stagesFor(drag.kind), drag.ordered), e.clientY);
  });
  document.addEventListener("pointerup", () => { if (drag) endDrag(true); else press = null; });
  document.addEventListener("pointercancel", () => endDrag(false));
  window.addEventListener("blur", () => endDrag(false));
  document.addEventListener("click", (e) => {
    if (swallow) { e.preventDefault(); e.stopPropagation(); return; }
    const undoBtn = e.target.closest?.("[data-bd-undo]");
    if (undoBtn) { e.stopPropagation(); undoBtn.closest(".bd-toast")?.remove(); undo(); return; }
    const retry = e.target.closest?.("[data-bd-retry]");
    if (retry) {
      e.stopPropagation();
      retry.closest(".bd-toast")?.remove();
      try { run(JSON.parse(retry.dataset.bdRetry)); } catch {}
      return;
    }
    const item = e.target.closest?.(".bd-move-menu [data-move-to]");
    if (item) {
      e.stopPropagation();
      if (item.getAttribute("aria-disabled") === "true") return;
      const card = menu?.card;
      closeMenu(false);
      if (card?.isConnected) moveTo(card, item.dataset.moveTo);
      return;
    }
    if (menu && !e.target.closest?.(".bd-move-menu")) closeMenu(false);
    if (!e.target.closest?.(".bd-menu")) document.querySelectorAll("#page .bd-menu[open]").forEach((d) => { d.open = false; });
  }, true);

  // ----- Move to… menu -----
  function openMenu(card) {
    closeMenu(false);
    const kind = kindOf(card), stages = stagesFor(kind);
    const current = card.dataset.stage;
    const title = cardsFor(kind).find((row) => row.id === card.dataset.id)?.title || T("card", "การ์ด");
    const el = document.createElement("div");
    el.className = "bd-move-menu";
    el.setAttribute("role", "menu");
    el.setAttribute("aria-label", T("Move " + title + " to", "ย้าย " + title + " ไปที่"));
    el.innerHTML = `<div class="bd-mh">${T(`Move “${esc(title)}” to…`, `ย้าย “${esc(title)}” ไปที่…`)}</div>` + stages.map((step, i) => {
      const on = step.stage === current;
      return `<button type="button" role="menuitem" data-move-to="${esc(step.stage)}"${on ? ' aria-disabled="true"' : ""} tabindex="-1">${stageRing(stageTone(step))}<span>${esc(step.label)}</span>${on ? '<span class="bd-k">' + T("Current", "อยู่ที่นี่") + '</span>' : i < 9 ? `<kbd>${i + 1}</kbd>` : ""}</button>`;
    }).join("") + `<div class="bd-mnote">${kind === "all" ? T("The card moves on its own board too.", "การ์ดจะย้ายบนบอร์ดของตัวเองด้วย") : orderable() ? T("Alt+↑ / Alt+↓ reorders a card inside its column.", "กด Alt+↑ / Alt+↓ เพื่อเลื่อนการ์ดในคอลัมน์") : T("This Space’s relay does not save the order inside a column yet.", "รีเลย์ของ Space นี้ยังไม่บันทึกลำดับในคอลัมน์")}</div>`;
    document.body.append(el);
    const r = card.getBoundingClientRect();
    const w = el.offsetWidth, h = el.offsetHeight;
    el.style.left = Math.max(8, Math.min(r.left + 12, innerWidth - w - 8)) + "px";
    el.style.top = Math.max(8, r.top + 28 + h > innerHeight - 8 ? r.top - h - 4 : r.top + 28) + "px";
    menu = { el, card, id: card.dataset.id };
    el.querySelector('[data-move-to]:not([aria-disabled="true"])')?.focus();
  }
  function closeMenu(refocus = true) {
    if (!menu) return;
    const { el, id } = menu;
    menu = null;
    el.remove();
    if (refocus) cardEl(id)?.focus();
  }
  // Re-attach the menu's card after a repaint replaced the DOM.
  state.boardAfterPaint = () => {
    const board = root();
    const last = moves.last;
    // A move made on the Taskboard belongs to the card's Space; it can be undone while that board shows.
    if (board?.dataset.kind !== "all") moves.forget(board ? board.dataset.scope : state.activeSpaceId || state.workspaceId || "");
    if (last && !moves.last) document.querySelector("#board-toasts [data-bd-undo]")?.closest(".bd-toast")?.remove();
    if (!board) { closeMenu(false); endDrag(false); return; }
    if (menu && !menu.card.isConnected) menu.card = cardEl(menu.id) || menu.card;
    if (drag && !drag.source.isConnected) {
      // A repaint replaced the board mid-drag: the render kept the placeholder and target; re-link them.
      drag.source = cardEl(drag.id) || drag.source;
    }
  };

  document.addEventListener("keydown", (e) => {
    if (drag && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endDrag(false); return; }
    if (menu) {
      const items = [...menu.el.querySelectorAll("[data-move-to]")];
      const enabled = items.filter((b) => b.getAttribute("aria-disabled") !== "true");
      const at = enabled.indexOf(document.activeElement);
      if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); closeMenu(true); return; }
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault(); e.stopPropagation();
        enabled[(at + (e.key === "ArrowDown" ? 1 : -1) + enabled.length) % enabled.length]?.focus();
        return;
      }
      if (e.key === "Home" || e.key === "End") { e.preventDefault(); e.stopPropagation(); (e.key === "Home" ? enabled[0] : enabled.at(-1))?.focus(); return; }
      const stage = stageForKey(stagesFor(kindOf(menu.card)), e.key);
      if (stage) {
        e.preventDefault(); e.stopPropagation();
        const card = menu.card;
        if (stage !== card.dataset.stage) { closeMenu(false); if (card.isConnected) moveTo(card, stage); }
        return;
      }
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault(); e.stopPropagation();
        document.activeElement?.closest?.(".bd-move-menu") && document.activeElement.click();
      }
      return;
    }
    const field = e.target.closest?.("input, textarea, select, [contenteditable=''], [contenteditable='true']");
    if (field || document.querySelector("dialog[open]#modal")) return;
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && shortcutKey(e, "z") && !e.shiftKey && moves.last && (root() || document.querySelector("#board-toasts [data-bd-undo]"))) {
      e.preventDefault(); e.stopPropagation(); undo(); return;
    }
    if (mod && e.shiftKey && !e.altKey && shortcutKey(e, "n") && root()) {
      const add = document.querySelector("#page .bd [data-bd-new]");
      if (add) { e.preventDefault(); e.stopPropagation(); add.click(); }
      return;
    }
    const card = e.target.closest?.("#page .bd-card, #page .bd-lrow");
    if (!card || e.target !== card) return;
    if (moves.busy && (e.key.toLowerCase() === "m" || e.altKey)) { e.preventDefault(); return; }
    if ((e.key.toLowerCase() === "m" && !mod && !e.altKey) || (e.shiftKey && e.key === "F10") || e.key === "ContextMenu") {
      e.preventDefault(); e.stopPropagation(); openMenu(card); return;
    }
    if (e.altKey && !mod && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
      e.preventDefault(); e.stopPropagation();
      const to = adjacentStage(stagesFor(kindOf(card)), card.dataset.stage, e.key === "ArrowRight" ? 1 : -1);
      if (to) moveTo(card, to);
      return;
    }
    if (e.altKey && !mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault(); e.stopPropagation();
      if (!orderable()) return; // a Space on an older relay: in-column order is not stored
      const stage = card.dataset.stage;
      const column = [...document.querySelectorAll("#page .bd-card, #page .bd-lrow")]
        .filter((el) => el.dataset.stage === stage && el.closest(".bd") === card.closest(".bd"))
        .map((el) => ({ id: el.dataset.id, pin: el.classList.contains("needs-owner") }));
      const step = reorderStep(column, card.dataset.id, e.key === "ArrowUp" ? -1 : 1, (row) => row.pin);
      if (step) run({ kind: kindOf(card), id: card.dataset.id, to: stage, scope: scopeOf(card), before: step.before });
      return;
    }
    if (e.key === "Enter" && !mod && !e.altKey) {
      const open = card.querySelector(".board-card-title[data-act], .board-list-row[data-act]");
      if (open) { e.preventDefault(); open.click(); }
    }
  }, true);

  // A local card moved from its menu: the board may not be the page on screen.
  const move = (id, to) => run({ kind: "local", id, to, scope: state.workspaceId || "" });
  return { moves, undo, move, openMenu: (id) => { const el = cardEl(id); if (el) openMenu(el); }, forget: (scope) => moves.forget(scope) };
}
