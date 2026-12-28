// Suggested cards: an agent proposes several cards (`century-board cards-propose`) and nothing
// reaches the board until you tick and confirm. The same list shows under the agent's post, in
// Needs you and above the columns of the board it belongs to; the ticks, titles and people you
// choose are one draft, so all three show the same.
//
// Data: a request (requests.js) whose spec carries `cards`; the thread's answer and outcome posts
// say which were added. Everything an agent wrote goes through esc(). Adding is a desktop
// operation (`desktop.cardsAdd`, src-tauri/src/card_proposals.rs); agents have no command for it.
import { esc, icon, time } from "./visuals.js";
import { agentFace } from "./faces.js";
import { chatTh } from "./chat-th.js";

const T = (en, th) => (chatTh() ? th : en);
const CARDS_MAX = 12, TITLE_MAX = 200;
const text = (v, n) => Array.from(String(v ?? "").slice(0, 2 * (n + 1))).slice(0, n).join("");
const cardsN = (n) => (n === 1 ? "1 card" : `${n} cards`);

export const cardsWords = {
  title: (agent, n) => T(`${agent} suggests ${cardsN(n)}`, `${agent} เสนอการ์ด ${n} ใบ`),
  heading: (n) => T(`Suggested: ${cardsN(n)}`, `เสนอการ์ด ${n} ใบ`),
  kind: () => T("Choose cards", "เลือกการ์ด"),
  waiting: () => T("Waiting for you", "รอคุณเลือก"),
  notYet: () => T("Not on the board until you choose", "ยังไม่ขึ้นบอร์ดจนกว่าคุณจะเลือก"),
  add: (n) => (n ? T(`Add ${cardsN(n)}`, `เพิ่ม ${n} ใบ`) : T("Add to board", "เพิ่มขึ้นบอร์ด")),
  adding: () => T("Adding…", "กำลังเพิ่ม…"),
  dismiss: () => T("Do not use", "ไม่ใช้"),
  similar: (title) => T(`Close to “${title}”, so it is not ticked`, `คล้ายการ์ด “${title}” ที่มีอยู่ เลยไม่ได้ติ๊กให้`),
  edit: (title) => T(`Edit the title: ${title}`, `แก้ชื่อการ์ด: ${title}`),
  titleField: () => T("Card title", "ชื่อการ์ด"),
  who: (title) => T(`Who does it: ${title}`, `ใครทำ: ${title}`),
  nobody: () => T("No one yet", "ยังไม่มีคนทำ"),
  include: (title) => T(`Add: ${title}`, `เพิ่ม: ${title}`),
  onBoard: () => T("On the board", "อยู่บนบอร์ดแล้ว"),
  left: () => T("Not added", "ยังไม่ได้เพิ่ม"),
  sending: () => T("Sent", "ส่งแล้ว"),
  outcome: (r, n, total) => {
    const what = n ? T(n === total ? `Added ${cardsN(n)}` : `Added ${n} of ${cardsN(total)}`, n === total ? `เพิ่มแล้ว ${n} ใบ` : `เพิ่มแล้ว ${n} จาก ${total} ใบ`) : T("Not used", "ไม่ใช้");
    const by = r.device ? T(` · by You on ${r.device}`, ` · โดยคุณบน ${r.device}`) : "";
    return what + by + (r.at ? " · " + time(r.at) : "");
  },
  sent: (agent) => T(`Sent · waiting for ${agent}'s device to add them`, `ส่งแล้ว · รออุปกรณ์ของ ${agent} เพิ่มให้`),
  more: (n) => T(`${n} more in Needs you`, `อีก ${n} รายการในรอคุณอยู่`),
};

/** The cards of a request spec from any device, bounded, or [] when it suggests none. */
export function cleanCards(raw) {
  const rows = Array.isArray(raw?.cards) ? raw.cards : [];
  if (raw?.kind !== "choice" || !rows.length || rows.length > CARDS_MAX) return [];
  const cards = rows.map((c) => ({
    title: text(c?.title, TITLE_MAX).trim(), goal: text(c?.goal, 1200), similar: text(c?.similar, TITLE_MAX),
    assignee: text(c?.assignee, 80), assigneeId: /^[A-Za-z0-9_-]{1,160}$/.test(String(c?.assigneeId || "")) ? String(c.assigneeId) : "",
  }));
  return cards.every((c) => c.title) ? cards : [];
}

/** Added cards from an answer or outcome, one per suggestion: [{i, id, title, assignee}]. */
export function mergeAdded(...lists) {
  const out = new Map();
  for (const list of lists) for (const a of Array.isArray(list) ? list.slice(0, CARDS_MAX) : []) {
    if (Number.isInteger(a?.i) && a.i >= 0 && a.i < CARDS_MAX && !out.has(a.i)) out.set(a.i, { i: a.i, id: text(a.id, 160), title: text(a.title, TITLE_MAX), assignee: text(a.assignee, 80) });
  }
  return [...out.values()].sort((a, b) => a.i - b.i);
}

const spaceOf = (data, taskId) => (data?.localSpaces?.channels || []).find((c) => c.localTaskId === taskId)?.spaceId || "";

/** Agents who can get a card: the project's on a local board, the conversation's elsewhere. */
export function cardPeople(data, r) {
  const here = r.taskId && (r.remote || spaceOf(data, r.taskId));
  const inTask = new Set((data?.participants || []).filter((p) => p.taskId === r.taskId).map((p) => p.sessionId));
  const task = (data?.tasks || []).find((t) => t.id === r.taskId);
  const project = r.workspaceId || task?.workspaceId;
  return (data?.sessions || []).filter((x) => (here ? inTask.has(x.id) : x.workspaceId === project && !x.roomPeer))
    .map((x) => ({ id: x.id, name: x.name })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, 40);
}

// ------------------------------------------------------------------ your choice so far

/** What you ticked, renamed and assigned: proposal id → {on: {i: bool}, title: {i}, who: {i}, editing}. */
export const cardDrafts = new Map();
const busy = new Set();
const draftOf = (id) => cardDrafts.get(id) || { on: {}, title: {}, who: {}, editing: null };
function change(id, edit) {
  const d = structuredClone(draftOf(id));
  edit(d);
  cardDrafts.set(id, d);
}

/** One row per suggestion with your draft applied. A leftover of an answered list starts unticked. */
export function cardRows(r) {
  const d = draftOf(r.id), open = r.status === "pending";
  return r.spec.cards.map((card, i) => {
    const done = (r.added || []).find((a) => a.i === i);
    const who = d.who[i] ?? { id: card.assigneeId, name: card.assignee };
    return { i, card, done, sent: !done && Boolean(r.picked?.includes(i)), title: done?.title || d.title[i] || card.title,
      on: !done && (d.on[i] ?? (open && !card.similar)), who, editing: d.editing === i };
  });
}

/** The payload for the ticked cards. */
export const cardPicks = (r) => cardRows(r).filter((x) => x.on && !x.sent)
  .map((x) => ({ i: x.i, title: x.title, assignee: x.who?.name || "", assigneeId: x.who?.name ? x.who.id || "" : "" }));

export function cardTick(key, label, on, disabled = false) {
  return `<span class="sc-tick"><input type="checkbox" id="${esc(key)}" data-cards-tick aria-label="${esc(label)}"${on ? " checked" : ""}${disabled ? " disabled" : ""}><span class="sc-mark" aria-hidden="true">${icon("check", 12)}</span></span>`;
}

function rowHtml(r, x, place) {
  const { card, i, title } = x, key = `sc-${place}-${r.id}-${i}`;
  if (x.done || x.sent) {
    const local = x.done && r.boardTasks?.has(x.done.id);
    const name = local ? `<button type="button" class="sc-title is-link" data-act="task" data-id="${esc(x.done.id)}" translate="no">${esc(title)}</button>` : `<span class="sc-title" translate="no">${esc(title)}</span>`;
    const note = [x.done ? cardsWords.onBoard() : cardsWords.sending(), x.done?.assignee].filter(Boolean).join(" · ");
    return `<li class="sc-row is-done"><span class="sc-done">${icon(x.done ? "check" : "clock", 14)}</span><div class="sc-main">${name}<small>${esc(note)}</small></div></li>`;
  }
  const off = busy.has(r.id) ? " disabled" : "";
  const heading = x.editing
    ? `<input class="sc-input" id="${esc(key)}-title" data-cards-title maxlength="${TITLE_MAX}" value="${esc(title)}" aria-label="${esc(cardsWords.titleField())}" autocomplete="off"${off}>`
    : `<span class="sc-head"><label class="sc-title" for="${esc(key)}" translate="no">${esc(title)}</label>` +
      `<button type="button" class="sc-edit" id="${esc(key)}-edit" data-act="cards-edit" title="${esc(cardsWords.edit(title))}" aria-label="${esc(cardsWords.edit(title))}"${off}>${icon("pencil", 13)}</button></span>`;
  const people = r.people || [], who = x.who?.name ? x.who : null;
  const known = who && people.some((p) => p.id === who.id);
  const select = people.length || who ? `<select class="sc-who" id="${esc(key)}-who" data-cards-who aria-label="${esc(cardsWords.who(title))}"${off}>` +
    `<option value="">${esc(cardsWords.nobody())}</option>` + (who && !known ? `<option value="${esc(who.id || "")}" data-name="${esc(who.name)}" selected>${esc(who.name)}</option>` : "") +
    people.map((p) => `<option value="${esc(p.id)}"${who && p.id === who.id ? " selected" : ""}>${esc(p.name)}</option>`).join("") + "</select>" : "";
  const goal = card.goal ? `<small class="sc-goal" title="${esc(card.goal)}" translate="no">${esc(card.goal)}</small>` : "";
  const note = card.similar ? `<small class="sc-note">${esc(cardsWords.similar(card.similar))}</small>` : "";
  return `<li class="sc-row${x.on ? " is-on" : ""}" data-i="${i}">${cardTick(key, cardsWords.include(title), x.on, Boolean(off))}` +
    `<div class="sc-main">${heading}${goal}${note}</div>${select}</li>`;
}

/**
 * The list. `place` is "chat", "needs" or "board"; `lead` puts the agent in the heading (the board
 * strip, where no post names it).
 */
export function suggestedCards(r, { place = "chat", provider = "" } = {}) {
  shown.set(r.id, { r, provider });
  const rows = cardRows(r), open = r.status === "pending", total = rows.length;
  const n = rows.filter((x) => x.on && !x.sent).length, added = rows.filter((x) => x.done).length, left = rows.some((x) => !x.done && !x.sent);
  const working = busy.has(r.id);
  const lead = place === "board";
  const state = open ? (lead ? `<span class="sc-sub">${esc(cardsWords.notYet())}</span>` : `<span class="sc-pill">${esc(cardsWords.waiting())}</span>`) : "";
  const dismiss = open ? `<button type="button" class="rq-send" data-act="cards-dismiss"${working ? " disabled" : ""}>${esc(cardsWords.dismiss())}</button>` : "";
  const add = open || left ? `<button type="button" class="rq-send${open || n ? " is-primary" : ""}" data-act="cards-add"${!n || working ? " disabled" : ""}>${esc(working ? cardsWords.adding() : cardsWords.add(n))}</button>` : "";
  const heading = lead ? cardsWords.title(r.agent, total) : cardsWords.heading(total);
  const outcome = open ? "" : `<p class="rq-outcome" data-outcome="${added || r.status === "sent" ? esc(r.status) : "dismissed"}">${icon(r.status === "sent" && !added ? "clock" : added ? "check" : "x", 13)}<span>${esc(r.status === "sent" && !added ? cardsWords.sent(r.agent) : cardsWords.outcome(r, added, total))}</span></p>`;
  return `<section class="sc" data-cards="${esc(r.id)}" data-place="${esc(place)}" data-state="${esc(r.status)}" aria-label="${esc(cardsWords.title(r.agent, total))}"${working ? ' aria-busy="true"' : ""}>` +
    `<header class="sc-top">${lead && provider ? agentFace({ name: r.agent, provider }, "tiny") : ""}<strong translate="no">${esc(heading)}</strong>${state}${outcome}<span class="sc-acts">${dismiss}${add}</span></header>` +
    `<ul class="sc-list">${rows.map((x) => rowHtml(r, x, place)).join("")}</ul></section>`;
}
const shown = new Map();

/** The strip above a board's columns: what still waits for you there. `space` is "" for a project. */
export function cardsStrip(requests, data, { space = "", project = "" } = {}) {
  const mine = requests.filter((r) => r.spec.kind === "cards" && r.taskId && spaceOf(data, r.taskId) === space && (space || r.workspaceId === project));
  if (!mine.length) return "";
  const provider = (r) => (data.sessions || []).find((x) => x.id === r.sessionId)?.provider || "";
  const rest = mine.length - 2;
  return `<div class="sc-strip" data-scroll="sc-strip">${mine.slice(0, 2).map((r) => suggestedCards(r, { place: "board", provider: provider(r) })).join("")}` +
    (rest > 0 ? `<button type="button" class="text-button" data-act="needs-you">${esc(cardsWords.more(rest))}</button>` : "") + "</div>";
}

/** Ticks, titles, people and the two buttons, wherever the list is shown. */
export function installSuggestedCards({ state, invoke, refresh, announce, reloadSpace = async () => {} }) {
  const sectionOf = (el) => el?.closest?.("section[data-cards]");
  const at = (el) => Number(el.closest("[data-i]")?.dataset.i);
  /** Redraws every copy of a list on screen, keeping the focus. */
  function redraw(id, focus = "") {
    const known = shown.get(id);
    if (!known) return;
    const held = focus || (sectionOf(document.activeElement)?.dataset.cards === id ? document.activeElement.id : "");
    document.querySelectorAll(`section[data-cards="${CSS.escape(id)}"]`).forEach((el) => {
      const box = document.createElement("template");
      box.innerHTML = suggestedCards(known.r, { place: el.dataset.place, provider: known.provider });
      el.replaceWith(box.content);
    });
    if (held) document.getElementById(held)?.focus({ preventScroll: true });
  }
  async function decide(section, add) {
    const id = section.dataset.cards, r = shown.get(id)?.r;
    if (!r || busy.has(id)) return;
    const picks = add ? cardPicks(r) : [];
    if (add && !picks.length) return;
    const target = { taskId: r.taskId, messageId: r.messageId };
    const space = spaceOf(state.data, r.taskId);
    busy.add(id);
    redraw(id);
    try {
      if (!add) {
        await invoke("desktop.cardsDismiss", target);
        announce(T("The suggested cards were not used.", "ไม่ใช้การ์ดที่เสนอแล้ว"));
      } else {
        const res = await invoke("desktop.cardsAdd", { ...target, picks, author: state.settings?.userName || "You" });
        const failed = res?.failed, away = (res?.unreached || []).join(", ");
        if (failed) announce(T(`Some cards were added. “${failed.title}” was not: ${failed.error}`, `เพิ่มการ์ดได้บางใบ “${failed.title}” ยังไม่ได้เพิ่ม: ${failed.error}`), true);
        else if (away) announce(T(`Cards added. ${away} could not be told: not in a channel with this computer.`, `เพิ่มการ์ดแล้ว แต่แจ้ง ${away} ไม่ได้ เพราะไม่ได้อยู่ห้องเดียวกับเครื่องนี้`), true);
        else announce(res?.status === "sent" && !space ? cardsWords.sent(r.agent) : T(`Added ${cardsN(picks.length)} to the board.`, `เพิ่มการ์ดขึ้นบอร์ดแล้ว ${picks.length} ใบ`));
        if (!failed) cardDrafts.delete(id);
        if (space) await reloadSpace(space).catch(() => {});
      }
    } catch (error) {
      announce(String(error?.message || error), true);
    } finally {
      busy.delete(id);
      await refresh().catch(() => {});
      redraw(id);
    }
  }
  function endEdit(input, keep) {
    const section = sectionOf(input);
    if (!section) return;
    const id = section.dataset.cards, i = at(input);
    if (draftOf(id).editing !== i) return;
    const value = input.value.replace(/\s+/g, " ").trim();
    change(id, (d) => { d.editing = null; if (keep && value) d.title[i] = value; });
    return `${input.id.replace(/-title$/, "")}-edit`;
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act="cards-add"], [data-act="cards-dismiss"], [data-act="cards-edit"]');
    const section = sectionOf(b);
    if (!section) return;
    e.preventDefault();
    e.stopPropagation();
    if (b.dataset.act !== "cards-edit") { decide(section, b.dataset.act === "cards-add"); return; }
    change(section.dataset.cards, (d) => { d.editing = at(b); });
    const field = b.id.replace(/-edit$/, "-title");
    redraw(section.dataset.cards, field);
    document.getElementById(field)?.select?.();
  }, true);
  document.addEventListener("change", (e) => {
    const section = sectionOf(e.target);
    if (!section) return;
    const id = section.dataset.cards, i = at(e.target);
    if (e.target.matches("[data-cards-tick]")) change(id, (d) => { d.on[i] = e.target.checked; });
    else if (e.target.matches("[data-cards-who]")) {
      const option = e.target.selectedOptions[0];
      change(id, (d) => { d.who[i] = e.target.value || option?.dataset.name ? { id: e.target.value, name: option.textContent } : { id: "", name: "" }; });
    } else return;
    e.stopPropagation();
    redraw(id, e.target.id);
  }, true);
  document.addEventListener("input", (e) => {
    // What you typed so far survives a repaint; an empty field falls back to the old title.
    if (!e.target.matches?.("[data-cards-title]")) return;
    const id = sectionOf(e.target).dataset.cards, i = at(e.target);
    change(id, (d) => { d.title[i] = e.target.value.replace(/\s+/g, " ").trim() || undefined; });
  }, true);
  document.addEventListener("keydown", (e) => {
    if (!e.target.matches?.("[data-cards-title]") || e.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
    e.preventDefault();
    e.stopPropagation();
    const id = sectionOf(e.target).dataset.cards, i = at(e.target);
    const back = endEdit(e.target, e.key === "Enter");
    if (e.key === "Escape") change(id, (d) => { delete d.title[i]; });
    redraw(id, back);
  }, true);
  document.addEventListener("focusout", (e) => {
    if (!e.target.matches?.("[data-cards-title]") || !e.target.isConnected) return;
    const id = sectionOf(e.target).dataset.cards, input = e.target;
    // After the click that took the focus: the row under the pointer must not move away first.
    setTimeout(() => { if (document.activeElement?.id !== input.id && endEdit(input, true)) redraw(id); }, 150);
  }, true);
}
