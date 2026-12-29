// Taskboard: the cards of every Space on this computer and of its own projects on one board
// (design: designs/one-taskboard/all-boards-dark.png). A mirror, never a copy: each card stays on
// its Space's #task-board (or its project's board), and a move here is a move there.
//
// `state.boards` holds the last Space details read here ({ [spaceId]: { detail, error } }).
// `state.boardPlace` is "all", a Space ID, "mac" (cards that are only on this computer) or
// "project" (the full board of the open project, as before).
//
// Every relay or user value goes through esc().
import { esc, icon, projectStages, stageTone } from "./visuals.js";
import { agentFace } from "./faces.js";
import { boardStages, boardView, cardAttrs, emptyState, stageMeter, taskCards } from "./board.js";
import { boardOrder } from "./board-dnd.js";
import { cardNotes, cardProgressLine, mineCards } from "./agent-work.js";
import { noteCount } from "./card-page.js";
import { attentionItems } from "./portfolio.js";
import { heldSpace } from "./relay-migration.js";
import { isLeftHere, spaceColor } from "./space-admin.js";
import { T, personName, setChatLang } from "./chat-th.js";
import { nightSpaces } from "./night.js";
import * as sk from "./skeleton.js";
import { LEGACY_DETAIL_MS, LOCAL_CHECK_MS, createGate } from "./sync-watch.js";

const PEOPLE = ["everyone", "check", "needs", "mine"];
const macName = () => (/Mac/i.test(globalThis.navigator?.platform || "") ? T("This Mac", "Mac เครื่องนี้") : T("This PC", "PC เครื่องนี้"));

/** The Spaces the board shows: the ones on the rail that this computer can read. */
export const boardSpaces = (s) => (s.spacesList || []).filter((sp) => !heldSpace(s, sp.id) && !isLeftHere(s, sp.id) && !(s.removedRelays || []).some((r) => r.id === sp.relayId));
const openProject = (s) => (s.data?.workspaces || []).find((w) => w.id === s.workspaceId);
/** Without a Space there is one board: the project's own, as it was. */
export const hasTaskboard = (s) => boardSpaces(s).length > 0;
export function boardPlace(s) {
  if (!hasTaskboard(s)) return "project";
  const at = s.boardPlace || "project";
  if (at === "project" && !openProject(s)) return "all";
  return ["all", "mac", "project"].includes(at) || boardSpaces(s).some((sp) => sp.id === at) ? at : "all";
}
export const detailOf = (s, spaceId) => (s.spaceDetail?.space?.id === spaceId ? s.spaceDetail : s.boards?.[spaceId]?.detail) || null;

/** The column of a card of a project that may have its own stages. */
const columnOf = (s, task) => stageTone(projectStages(s.data, task.workspaceId).find((x) => x.stage === task.stage), task.stage);
/** The project's own stage for a column, or "" when it has none. */
export function stageFor(s, workspaceId, column) {
  const steps = projectStages(s.data, workspaceId);
  return (steps.find((x) => x.stage === column) || steps.find((x) => stageTone(x) === column))?.stage || "";
}

/** Every card, as one list. `stage` is the column; `home` the place it lives in. */
export function allCards(s) {
  const spaces = boardSpaces(s).flatMap((sp) => {
    const detail = detailOf(s, sp.id);
    return (detail?.boardCards || []).map((c) => ({ ...c, home: sp.id, kind: "space", place: sp.name }));
  });
  // A channel's conversation is a task here too, but it is not work on a board.
  const rooms = new Set([...(s.data?.localSpaces?.channels || []).map((c) => c.localTaskId), ...(s.data?.teamRelayRooms || []).map((r) => r.taskId)]);
  const projects = new Map((s.data?.workspaces || []).filter((w) => !w.sample).map((w) => [w.id, w.name]));
  const local = (s.data?.tasks || []).filter((t) => projects.has(t.workspaceId) && !rooms.has(t.id) && !t.archivedAt)
    .map((t) => ({ ...t, stage: columnOf(s, t), home: "mac", kind: "local", place: projects.get(t.workspaceId) }));
  return boardOrder([...spaces, ...local].map(({ rank, ...c }) => c));
}

/** What waits for the owner, by card: requests on it, or of the agent working on it. */
function needsOf(s, cards) {
  const byTask = new Map(), bySession = new Map();
  for (const item of attentionItems(s.data).owner) {
    if (item.row.status === "sending") continue;
    const words = item.row.label || T("answer a question", "ตอบคำถาม");
    if (item.task && !byTask.has(item.task.id)) byTask.set(item.task.id, words);
    if (item.session && !bySession.has(item.session.id)) bySession.set(item.session.id, words);
  }
  const out = new Map();
  for (const c of cards) {
    const words = c.kind === "local" ? byTask.get(c.id) : c.stage === "in_progress" || c.stage === "review" ? bySession.get(c.assigneeId) : "";
    if (words) out.set(c.id, words);
  }
  return out;
}

/** The sessions of every task here, by name. */
function sessionsByTask(s) {
  const people = new Map((s.data?.sessions || []).filter((x) => !x.roomPeer).map((x) => [x.id, x])), out = new Map();
  const links = s.data?.participants ?? [...people.values()].map((x) => ({ taskId: x.taskId, sessionId: x.id }));
  for (const { taskId, sessionId } of links) if (taskId && people.has(sessionId)) out.set(taskId, (out.get(taskId) || new Set()).add(people.get(sessionId)));
  return new Map([...out].map(([id, list]) => [id, [...list].sort((a, b) => a.name.localeCompare(b.name))]));
}

const chip = (act, id, label, n, on, lead = "") =>
  `<button type="button" data-act="${act}" data-id="${esc(id)}" aria-pressed="${on}">${lead}${esc(label)} <span class="n">${n}</span></button>`;
const dot = (color) => `<i class="ab-dot"${spaceColor(color) ? ` data-color="${spaceColor(color)}"` : ""} aria-hidden="true"></i>`;

/** Where: the open project's own board, everywhere, one Space, or only this computer. In the header of each. */
export function placeChips(s, cards = allCards(s)) {
  const project = openProject(s), at = boardPlace(s), n = (id) => cards.filter((c) => c.home === id).length;
  return `<div class="workboard-filters bd-seg ab-places" role="group" aria-label="${T("Where", "ที่ไหน")}">${project ? chip("ab-place", "project", project.name, (s.data.tasks || []).filter((t) => t.workspaceId === project.id && !t.archivedAt).length, at === "project") : ""}${chip("ab-place", "all", T("All", "ทั้งหมด"), cards.length, at === "all")}` +
    boardSpaces(s).map((sp) => chip("ab-place", sp.id, sp.name, detailOf(s, sp.id) ? n(sp.id) : "…", at === sp.id, dot(sp.color))).join("") +
    chip("ab-place", "mac", macName(), n("mac"), at === "mac", icon("monitor", 12)) + `</div>`;
}

export function allBoards(s) {
  setChatLang(s);
  const th = s.settings?.language === "th";
  const spaces = boardSpaces(s), at = boardPlace(s), cards = allCards(s);
  const here = at === "all" ? cards : cards.filter((c) => c.home === at);
  const needs = needsOf(s, here);
  const mine = new Set(spaces.flatMap((sp) => { const d = detailOf(s, sp.id); return d ? mineCards(s, d, d.boardCards || []).map((c) => c.id) : []; }));
  // A card that is only on this computer is this person's.
  const groups = { everyone: here, mine: here.filter((c) => c.kind === "local" || mine.has(c.id)), needs: here.filter((c) => needs.has(c.id)), check: here.filter((c) => c.stage === "review") };
  const who = PEOPLE.includes(s.boardPeople) ? s.boardPeople : "everyone";
  const list = s.boardLayout === "list", moves = s.boardMoves, stages = boardStages(s, "space");
  const names = { everyone: T("All", "ทั้งหมด"), mine: T("Mine", "ของฉัน"), needs: T("Needs you", "รอคุณอยู่"), check: T("To check", "รอตรวจ") };
  const colors = new Map(spaces.map((sp) => [sp.id, sp.color]));
  const agents = new Map();
  for (const sp of spaces) for (const d of detailOf(s, sp.id)?.devices || []) for (const a of d.agents || []) if (a?.name) agents.set(sp.id + ":" + a.name, { provider: a.provider, device: d.deviceName });
  const model = () => board;
  const label = (stage) => stages.find((x) => x.stage === stage)?.label || stage;
  const said = (c) => `${c.title}, ${c.place}, ${label(c.stage)}`;
  const tag = (c) => `<span class="ab-place" title="${esc(c.place)}">${c.kind === "space" ? dot(colors.get(c.home)) : icon("monitor", 12)}<span>${esc(c.place)}</span></span>`;
  // A card of this computer is the very card its project's board shows; a Space's card has the same parts.
  const local = taskCards(s, { groups: sessionsByTask(s), label, model, everywhere: true, cls: " ab-card", tag, said });
  function holder(c) {
    if (!c.assignee) return `<span>${T("Nobody yet", "ยังไม่มีใคร")}</span>`;
    const agent = agents.get(c.home + ":" + c.assignee);
    return `<span class="ab-who"${agent?.device ? ` title="${esc(T(`on ${agent.device}`, `บน ${agent.device}`))}"` : ""}>${agent ? agentFace({ name: c.assignee, provider: agent.provider }, "tiny") : ""}<strong>${esc(personName(c.assignee))}</strong></span>`;
  }
  const more = (c) => { const tip = esc(T("Move " + c.title, "ย้าย " + c.title)); return `<button type="button" class="board-card-more bd-icon" data-act="ab-more" data-id="${esc(c.id)}" aria-haspopup="menu" title="${tip}" aria-label="${tip}">${icon("dots", 13)}</button>`; };
  const open = (c, cls, inside) => `<button type="button" class="${cls}" data-act="ab-open" data-place="${esc(c.home)}" data-id="${esc(c.id)}">${inside}</button>`;
  const marks = (c) => { const m = moves?.mark(c.id) || ""; return (needs.has(c.id) ? " needs-owner" : "") + (m ? " " + m : "") + (s.boardDrag?.id === c.id ? " placeholder" : ""); };
  const needLine = (c) => (needs.has(c.id) ? `<p class="ab-need">${T("Needs you", "รอคุณอยู่")}: ${esc(needs.get(c.id))}</p>` : "");
  const card = (c) => (c.kind === "local" ? local.card(c) : `<article class="work-card bd-card ab-card${marks(c)}" ${cardAttrs(board, c, said(c))}>` +
    `<div class="board-card-core"><div class="board-card-head">${open(c, "board-card-title", esc(c.title))}${more(c)}</div>${cardNotes(c) ? `<p class="board-goal">${esc(cardNotes(c))}</p>` : ""}${needLine(c) || cardProgressLine(s, c)}</div>` +
    `<div class="bd-foot">${holder(c)}<span class="bd-foot-r">${tag(c)}${noteCount(c)}</span></div></article>`);
  const row = (c) => (c.kind === "local" ? local.row(c) : `<article class="work-card list-card bd-lrow ab-card${marks(c)}" ${cardAttrs(board, c, said(c))}>${open(c, "board-list-row", `<span class="bd-lglyph">${icon("board", 14)}</span><span class="bd-lt">${esc(c.title)}</span>${cardNotes(c) ? `<span class="bd-lm">${esc(cardNotes(c))}</span>` : ""}`)}` +
    `${tag(c)}${holder(c)}<span class="bd-tag">${esc(label(c.stage))}</span>${more(c)}</article>`);

  // A Space that is still loading or did not answer is said, never shown as an empty board.
  const shown = at === "all" ? spaces : spaces.filter((sp) => sp.id === at);
  const failed = shown.filter((sp) => s.boards?.[sp.id]?.error);
  const loading = shown.filter((sp) => !detailOf(s, sp.id) && !s.boards?.[sp.id]?.error);
  const notice = failed.length ? `<div class="ab-notice" role="status">${icon("alert", 14)}<span>${T(`Could not read ${esc(failed.map((x) => x.name).join(", "))}. ${failed.some((x) => detailOf(s, x.id)) ? "Its cards may be old." : ""}`, `อ่าน ${esc(failed.map((x) => x.name).join(", "))} ไม่ได้ ${failed.some((x) => detailOf(s, x.id)) ? "การ์ดอาจไม่ล่าสุด" : ""}`)}</span><button type="button" class="button" data-act="ab-retry">${T("Try again", "ลองอีกครั้ง")}</button></div>`
    : loading.length ? sk.region(T(`Loading ${loading.map((x) => x.name).join(", ")}…`, `กำลังโหลด ${loading.map((x) => x.name).join(", ")}…`), sk.line("180px"), { extra: "ab-notice" }) : "";
  const project = (s.data?.workspaces || []).find((w) => w.id === s.workspaceId && !w.sample);
  const newPlace = at === "all" ? s.boardNewPlace || spaces[0]?.id : at;
  const compose = s.boardNew === undefined || s.boardNew === null ? "" : `<form class="space-inline-form bd-composer" data-form="ab-new" aria-label="${T("New card", "การ์ดใหม่")}">` +
    `<input name="title" required maxlength="200" placeholder="${T("Card title", "ชื่อการ์ด")}" autocomplete="off" aria-label="${T("Card title", "ชื่อการ์ด")}" data-draft="ab-title" />` +
    `<input name="body" maxlength="4000" placeholder="${T("Notes (optional)", "รายละเอียด (ไม่บังคับ)")}" autocomplete="off" aria-label="${T("Notes", "รายละเอียด")}" data-draft="ab-body" />` +
    `<select name="place" aria-label="${T("Where the card goes", "ใส่การ์ดที่ไหน")}">${spaces.map((sp) => `<option value="${esc(sp.id)}"${newPlace === sp.id ? " selected" : ""}>${esc(sp.name)}</option>`).join("")}${project ? `<option value="mac"${newPlace === "mac" ? " selected" : ""}>${esc(`${macName()} · ${project.name}`)}</option>` : ""}</select>` +
    `<select name="stage" aria-label="${T("Stage", "สถานะ")}">${stages.map((x) => `<option value="${x.stage}"${(s.boardNew || "open") === x.stage ? " selected" : ""}>${esc(x.label)}</option>`).join("")}</select>` +
    `<button type="submit" class="button primary">${T("Add card", "เพิ่มการ์ด")}</button><button type="button" class="button bd-ghost" data-act="ab-new-cancel">${T("Cancel", "ยกเลิก")}</button></form>`;
  const all = `<button type="button" class="button" data-act="ab-who" data-id="everyone">${T("Show all cards", "แสดงการ์ดทั้งหมด")}</button>`;
  const board = {
    kind: "all", scope: "all", th, list, filter: who === "everyone" ? "all" : who, stages, cards: here, visible: groups[who].sort((a, b) => Number(needs.has(b.id)) - Number(needs.has(a.id))),
    pinned: (c) => needs.has(c.id), drag: s.boardDrag, reorder: false, busy: Boolean(moves?.busy), newAct: "ab-new",
    title: T("Board", "บอร์ด"),
    topic: at === "mac" ? T("Cards that are only on this computer.", "การ์ดที่อยู่ในเครื่องนี้เท่านั้น") : T("Every Space on this computer, live. Move a card here and it moves in its Space.", "การ์ดจากทุก Space ในเครื่องนี้ ย้ายที่นี่แล้วจะย้ายใน Space ด้วย"),
    actions: `<button type="button" class="button primary bd-new" data-act="ab-new" data-bd-new>${icon("plus", 14)}${T("New card", "การ์ดใหม่")}</button>`,
    places: placeChips(s, cards), meter: stageMeter(stages, here),
    toolbar: `<div class="workboard-filters bd-seg" role="group" aria-label="${T("Whose cards", "การ์ดของใคร")}">${PEOPLE.map((id) => chip("ab-who", id, names[id], groups[id].length, who === id)).join("")}</div>`,
    card, row, suggested: notice, composer: compose,
    filteredEmpty: emptyState(who === "needs" ? T("No cards need you", "ไม่มีการ์ดที่รอคุณ") : who === "check" ? T("Nothing to check", "ไม่มีงานรอตรวจ") : T("Nothing assigned to you or your agents", "ยังไม่มีงานที่มอบให้คุณหรือเอเจนต์ของคุณ"), "", all),
    noCards: emptyState(T("No cards yet", "ยังไม่มีการ์ด"), T("Cards you add to a Space show up on every computer in it.", "การ์ดที่เพิ่มใน Space จะเห็นได้จากทุกเครื่อง"), `<button type="button" class="button" data-act="ab-new">${icon("plus", 14)}${T("New card", "การ์ดใหม่")}</button>`),
  };
  return boardView(board);
}

/**
 * Reads the Spaces while the board is open, and its buttons. `app`: state, paint(), invoke(),
 * canInvoke(), sync() (the engine's local numbers), save(), goToCard(spaceId, cardId), moveMenu(cardId),
 * refresh(), clearDrafts(keys), announce(text, error), errorText(err).
 */
export function installAllBoards(app) {
  const { state } = app;
  state.boards ||= {};
  const gate = createGate({ pick: (x) => `${x.rev}:${x.presence}:${x.missing}`, legacyMs: LEGACY_DETAIL_MS });
  // The night shift lists the cards of the Spaces that use its project.
  const wanted = () => !state.loaded ? [] : state.view === "night" ? nightSpaces(state, state.workspaceId) : state.view === "board" && boardPlace(state) !== "project" ? boardSpaces(state) : [];
  const onScreen = () => wanted().length > 0;
  // The parts the board shows: a heartbeat time alone never repaints it.
  const signature = (d) => JSON.stringify([d?.boardCards, d?.space?.name, d?.cardActivity, (d?.devices || []).map((x) => [x.deviceName, (x.agents || []).map((a) => [a.id, a.name, a.provider])])]);
  /** A detail read anywhere in the app is the newest one here too. Returns whether the board changed. */
  function put(spaceId, detail) {
    const old = state.boards[spaceId];
    const changed = Boolean(old?.error) || signature(old?.detail) !== signature(detail);
    state.boards = { ...state.boards, [spaceId]: { detail, error: "" } };
    return changed;
  }
  let busy = false;
  async function poll(force = false) {
    if (busy || !onScreen() || document.hidden || !app.canInvoke()) return;
    busy = true;
    try {
      const sync = await app.sync();
      const due = wanted().filter((sp) => force || gate.due(sync, sp.id, sp.id));
      const read = async (sp) => {
        let changed;
        try {
          changed = put(sp.id, await app.invoke("desktop.spaceDetail", { spaceId: sp.id }));
          gate.mark(sync, sp.id, sp.id);
        } catch (err) {
          gate.fail(sp.id);
          const error = app.errorText(err);
          changed = state.boards[sp.id]?.error !== error;
          state.boards = { ...state.boards, [sp.id]: { ...state.boards[sp.id], error } };
        }
        if (changed && onScreen()) app.paint();
      };
      // Three at a time: a slow relay never holds the others back for long.
      const queue = [...due];
      await Promise.all(Array.from({ length: 3 }, async () => { while (queue.length) await read(queue.shift()); }));
    } catch { /* read again on the next tick */ } finally {
      busy = false;
    }
  }
  setInterval(() => void poll(), LOCAL_CHECK_MS);
  /** Called after every paint: the first look does not wait for the next tick. */
  let shown = "";
  const sync = () => {
    const now = wanted().map((sp) => sp.id).join();
    if (now && now !== shown) void poll();
    shown = now;
  };
  async function add(form) {
    const data = Object.fromEntries(new FormData(form)), button = form.querySelector("button[type=submit]");
    const title = String(data.title || "").trim(), body = String(data.body || "").trim();
    if (!title || button.disabled) return;
    button.disabled = true;
    try {
      if (data.place === "mac") {
        await app.invoke("task.create", { workspaceId: state.workspaceId, title, goal: body, stage: stageFor(state, state.workspaceId, data.stage) || "open" });
        await app.refresh();
      } else {
        const detail = detailOf(state, data.place) || await app.invoke("desktop.spaceDetail", { spaceId: data.place });
        const board = (detail.channels || []).find((c) => c.kind === "board");
        if (!board) throw new Error(T("This Space has no board.", "Space นี้ไม่มีบอร์ด"));
        await app.invoke("desktop.spaceBoardCreate", { spaceId: data.place, channelId: board.id, title, body, stage: data.stage || "open", assignee: "", assigneeId: "", author: state.settings?.userName || "You" });
        put(data.place, await app.invoke("desktop.spaceDetail", { spaceId: data.place }));
      }
      state.boardNewPlace = data.place;
      state.boardNew = null;
      app.clearDrafts(["ab-title", "ab-body"]);
      app.announce(T("Card added.", "เพิ่มการ์ดแล้ว"));
    } catch (err) {
      app.announce(app.errorText(err), true);
    }
    app.paint();
    const again = document.querySelector('#page form[data-form="ab-new"] button[type=submit]');
    if (again) again.disabled = false;
  }
  document.addEventListener("submit", (e) => {
    if (!e.target.matches?.('#page form[data-form="ab-new"]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    void add(e.target);
  }, true);
  document.addEventListener("change", (e) => {
    // Kept through a repaint while the card is being written.
    if (!e.target.matches?.('#page form[data-form="ab-new"] select')) return;
    if (e.target.name === "place") state.boardNewPlace = e.target.value; else state.boardNew = e.target.value;
  });
  document.addEventListener("click", (e) => {
    const button = e.target.closest?.('#page [data-act^="ab-"]');
    if (!button) {
      // Anywhere on a card opens it, like the Space's own board.
      const card = e.target.closest?.("#page .ab-card");
      if (card && !e.defaultPrevented && !e.target.closest("button, a, input, select")) card.querySelector("[data-act='ab-open'], [data-act='task']")?.click();
      return;
    }
    const { act, id } = button.dataset;
    if (act === "ab-open") { app.goToCard(button.dataset.place, id, state.view); return; }
    if (act === "ab-more") { app.moveMenu(id); return; }
    if (act === "ab-retry") { void poll(true); return; }
    if (act === "ab-place") { state.boardPlace = id; app.save(); }
    if (act === "ab-who") state.boardPeople = id;
    if (act === "ab-new") { state.boardNew = button.dataset.stage || "open"; state.boardPeople = "everyone"; }
    if (act === "ab-new-cancel") { state.boardNew = null; app.clearDrafts(["ab-title", "ab-body"]); }
    app.paint();
    if (act === "ab-new") document.querySelector('#page form[data-form="ab-new"] input[name="title"]')?.focus();
  });
  return { put, sync, poll };
}
