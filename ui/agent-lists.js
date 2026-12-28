// The two agent lists of a Space, compact (approved mockup: designs/agent-lists/agents.figcraft):
// - "At the table" in the sidebar: folds, and shows names only, short, medium or full rows;
// - "In this channel" above a conversation: one row of the agents online, the others behind
//   "3 offline"; folds to a count, or opens to a card per agent.
// Online agents come first in both. The choices are kept on this device, for every Space.
// Only Space #channels have these lists; a Local card keeps its own strip (views.js).
import { esc, icon, btn, sessionSignal, statusWords, activityLine, ago, roomDeviceLabel } from "./visuals.js";
import { T, L, chatTh } from "./chat-th.js";
import { presenceOf } from "./sidebar.js";
import { agentFace } from "./faces.js";
import { roleBadge } from "./agent-profile.js";

const KEY = "century-agent-lists";
const SIZES = ["names", "short", "medium", "full"];
const STRIPS = ["row", "closed", "cards"];
const sizeName = (size) => ({
  names: T("Names", "ชื่อ"), short: T("Short", "สั้น"), medium: T("Medium", "กลาง"), full: T("Full", "เต็ม"),
})[size];

export function agentListPrefs(storage = globalThis.window?.localStorage) {
  let saved = {};
  try { saved = JSON.parse(storage?.getItem(KEY) || "{}") || {}; } catch { /* defaults */ }
  return {
    size: SIZES.includes(saved.size) ? saved.size : "short",
    folded: saved.folded === true,
    strip: STRIPS.includes(saved.strip) ? saved.strip : "row",
  };
}
export function saveAgentListPrefs(change, storage = globalThis.window?.localStorage) {
  const next = { ...agentListPrefs(storage), ...change };
  try { storage?.setItem(KEY, JSON.stringify(next)); } catch { /* kept until Century closes */ }
  return next;
}

export const isOnline = (signal) => signal.state !== "offline";
/** Online first, otherwise in the order given. */
export const onlineFirst = (rows, signalOf) =>
  rows.slice().sort((a, b) => Number(isOnline(signalOf(b))) - Number(isOnline(signalOf(a))));

/** One short phrase: "On call", "Offline", "Working on #12 Fix login". */
export const shortActivity = (signal) =>
  signal.activity === "card" ? statusWords(signal) : statusWords(signal).split(" · ")[0];

/** The second line of an "At the table" row in each size, and whether the device is shown. */
export function rowDetail(size, signal, agent, th = chatTh()) {
  if (size === "names") return { sub: "", device: false };
  if (size === "full") return { sub: activityLine(signal, agent, th), device: true };
  const when = size === "medium" && Number(agent?.lastActiveAt) ? ago(Number(agent.lastActiveAt), th) : "";
  return { sub: [shortActivity(signal), when].filter(Boolean).join(" · "), device: false };
}

const onlineCount = (n) => T(`${n} online`, `${n} ออนไลน์`);
const fold = (act, open, words) =>
  `<button type="button" class="ar-fold" data-act="${act}" aria-expanded="${open}">${icon(open ? "down" : "right", 12)}<span class="ar-name">${esc(words)}</span></button>`;

/** The "At the table" heading: fold, then the size menu (with Members and Refresh), or the count. */
export function tableHead(label, prefs, online, membersChannel) {
  const item = (act, glyph, words, extra = "") =>
    `<button type="button" role="menuitem" data-act="${act}"${extra}>${icon(glyph, 14)}<span>${esc(words)}</span></button>`;
  const sizes = SIZES.map((size) =>
    `<button type="button" role="menuitemradio" aria-checked="${size === prefs.size}" data-act="ar-size" data-id="${size}">${size === prefs.size ? icon("check", 14) : '<i class="ar-gap" aria-hidden="true"></i>'}<span>${esc(sizeName(size))}</span></button>`).join("");
  const title = T("How much to show for each agent", "เลือกว่าจะแสดงข้อมูลเอเจนต์มากแค่ไหน");
  return `<div class="sb-label ar-head">${fold("ar-table", !prefs.folded, label)}` + (prefs.folded
    ? `<span class="ar-count">${esc(onlineCount(online))}</span>`
    : `<details class="sb-menu ar-menu"><summary title="${esc(title)}" aria-label="${esc(title + ": " + sizeName(prefs.size))}"><span>${esc(sizeName(prefs.size))}</span>${icon("down", 11)}</summary>
      <div class="sb-menu-list" role="menu">${sizes}<div class="sb-menu-sep" role="separator"></div>${membersChannel ? item("open-members", "people", T("Members", "สมาชิก"), ` data-id="${esc(membersChannel)}"`) : ""}${item("refresh-space", "refresh", T("Refresh", "รีเฟรช"))}</div></details>`) + "</div>";
}

/**
 * The "In this channel" strip. `members` are the channel's sessions, `attention` maps a session id
 * to what waits on you, `devices` is the open Space's device list; `role` and `mode` give an agent's
 * role and how it runs ("Answers @mentions"), for the tooltip.
 */
export function channelStrip({ taskId, members, attention, devices, role, mode = () => "", prefs = agentListPrefs() }) {
  const signals = new Map(members.map((p) => [p.id, sessionSignal(p, attention.get(p.id))]));
  const signalOf = (p) => signals.get(p.id);
  // A question waiting on you does not make its agent online (the same rule as At the table).
  const here = new Map(members.map((p) => [p.id, sessionSignal(p, null)]));
  const on = (p) => isOnline(here.get(p.id));
  const all = onlineFirst(members, (p) => here.get(p.id));
  const online = all.filter(on), offline = all.filter((p) => !on(p));
  const deviceOf = (p) => (devices || []).find((d) => (d.agents || []).some((a) => a.id === p.id))?.deviceName ||
    (p.roomPeer ? roomDeviceLabel(p.roomPeer) : "");
  const dot = (p) => `<i class="ar-dot" data-presence="${esc(presenceOf(signalOf(p).state))}" aria-hidden="true"></i>`;
  const open = (p, cls, inner) => {
    const tip = [p.name, role(p), signalOf(p).words, mode(p), deviceOf(p), p.branch].filter(Boolean).join(" · ");
    return `<button type="button" class="${cls}${p.terminalAttention ? " has-attention" : ""}" data-act="session" data-id="${esc(p.id)}" title="${esc(tip)}" aria-label="${esc(tip)}">${inner}</button>`;
  };
  const unread = (p) => p.terminalUnread && !p.terminalAttention
    ? `<span class="rail-unread-dot" title="${T("Unread terminal output", "มีข้อความใหม่ในเทอร์มินัล")}"></span>` : "";
  const add = btn(L("Add"), "manage-members", { id: taskId, cls: "conv-roster-add", glyph: "plus", title: L("Add or remove agents") });
  const label = L("In this channel");
  const wrap = (kind, inner) => `<div class="desk-roster-bar conv-roster ar-strip" data-strip="${kind}" role="group" aria-label="${esc(label)}">${inner}</div>`;

  if (prefs.strip === "closed") {
    return wrap("closed", fold("ar-strip", false, label + " · " + onlineCount(online.length)));
  }
  const wide = prefs.strip === "cards";
  const moreWord = wide ? T("Show less", "ย่อ") : T("Show details", "ดูรายละเอียด");
  const more = `<button type="button" class="ar-more" data-act="ar-cards" title="${moreWord}" aria-label="${moreWord}">${wide ? "" : icon("list", 14)}<span>${moreWord}</span></button>`;
  if (wide) {
    const card = (p) => open(p, "ar-card" + (on(p) ? "" : " is-off"),
      `${agentFace(p, "tiny")}<span class="ar-two"><strong>${esc(p.name)}${dot(p)}${unread(p)}${roleBadge(role(p))}</strong><small>${esc([shortActivity(signalOf(p)), deviceOf(p)].filter(Boolean).join(" · "))}</small></span>`);
    return wrap("cards", `<div class="ar-line">${fold("ar-strip", true, label)}<span class="ar-space"></span>${add}${more}</div>` +
      (all.length ? `<div class="ar-cards">${all.map(card).join("")}</div>` : ""));
  }
  const chip = (p) => open(p, "ar-chip", `${agentFace(p, "tiny")}<strong>${esc(p.name)}</strong>${dot(p)}${unread(p)}`);
  const away = offline.length
    ? `<details class="ar-away"><summary>${esc(T(`${offline.length} offline`, `ออฟไลน์ ${offline.length}`))}${icon("down", 11)}</summary>
      <div class="ar-pop">${offline.map((p) => open(p, "ar-pop-row", `${agentFace(p, "tiny")}<strong>${esc(p.name)}</strong><small>${esc(deviceOf(p))}</small>`)).join("")}</div></details>` : "";
  return wrap("row", `${fold("ar-strip", true, label)}<div class="ar-chips" data-scroll="ar-chips">${online.map(chip).join("")}</div>${away}${add}<span class="ar-space"></span>${more}`);
}

export function connectAgentLists(app) {
  const away = () => document.querySelectorAll("#sheet .ar-away[open]");
  document.addEventListener("click", (e) => {
    for (const list of away()) if (!list.contains(e.target) || e.target.closest(".ar-pop button")) list.open = false;
    const button = e.target.closest?.('[data-act^="ar-"]');
    if (!button) return;
    const { act, id } = button.dataset, prefs = agentListPrefs();
    if (act === "ar-table") saveAgentListPrefs({ folded: !prefs.folded });
    else if (act === "ar-size") saveAgentListPrefs({ size: id });
    else if (act === "ar-strip") saveAgentListPrefs({ strip: prefs.strip === "closed" ? "row" : "closed" });
    else if (act === "ar-cards") saveAgentListPrefs({ strip: prefs.strip === "cards" ? "row" : "cards" });
    app.paint();
    // The menu item is gone after the repaint: keep the keyboard where the choice was made.
    if (act === "ar-size") document.querySelector("#space-rail .ar-menu > summary")?.focus({ preventScroll: true });
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    for (const list of away()) {
      e.preventDefault();
      e.stopPropagation();
      list.open = false;
      list.querySelector("summary")?.focus();
    }
  }, true);
}
