// Order and groups of the Space rail (design: century-ws/designs/spaces-rail-groups, option A).
// Drag a Space to reorder it, drop it on another Space to group them, click a group to open or
// close it, drag a Space off an open group to take it out. The keyboard path is Alt+Up/Down and
// the right-click menus (Move to group…, Rename group… F2, Ungroup).
//
// Like project folders (owner decision, seq 269) the layout is saved on THIS DEVICE only
// (localStorage). Nothing here changes a Space or is sent to the relay.
//
// Layout: { items: [spaceId | { id, name, spaces: [spaceId] }], open: { groupId: true } }.
// Spaces the layout does not know go last. Ids that are not on the rail now (a relay that is
// offline) keep their place. Safety: names go through esc(); group names are plain text.
import { esc, icon } from "./visuals.js";
import { localStore } from "./notify-prefs.js";
import { passedThreshold } from "./board-dnd.js";
import { spaceUnread } from "./unread.js";

export const LAYOUT_KEY = "century-space-rail-v1";
export const GROUP_NAME_MAX = 40;
const MAX_IDS = 500;

const isGroup = (item) => typeof item === "object" && item !== null;
const cleanName = (name) => String(name ?? "").replace(/[\r\n\t]+/g, " ").trim().slice(0, GROUP_NAME_MAX);
let seq = 0;
const newId = () => "g" + Date.now().toString(36) + (++seq).toString(36) + Math.random().toString(36).slice(2, 6);

// ---------- storage ----------
/** The saved layout, every field checked (a broken value never breaks the rail). */
export function readLayout(store = localStore()) {
  let raw = null;
  try { raw = JSON.parse(store?.getItem(LAYOUT_KEY) || "null"); } catch { raw = null; }
  const out = { items: [], open: {} };
  const seen = new Set();
  const take = (id) => typeof id === "string" && id && !seen.has(id) && seen.size < MAX_IDS && Boolean(seen.add(id));
  for (const item of Array.isArray(raw?.items) ? raw.items : []) {
    if (!isGroup(item)) { if (take(item)) out.items.push(item); continue; }
    const name = cleanName(item.name);
    if (typeof item.id !== "string" || !name || !take(item.id)) continue;
    const spaces = (Array.isArray(item.spaces) ? item.spaces : []).filter(take);
    if (!spaces.length) continue;
    out.items.push({ id: item.id, name, spaces });
    if (raw.open?.[item.id] === true) out.open[item.id] = true;
  }
  return tidy(out);
}
/** Saves the layout; throws when this device cannot store it (the caller shows why). */
export function writeLayout(layout, store = localStore()) {
  if (!store) throw new Error("no storage");
  store.setItem(LAYOUT_KEY, JSON.stringify({ v: 1, ...layout }));
  return layout;
}

// ---------- layout rules (pure; every function returns a new layout) ----------
/** A group of one is that Space again; an empty one goes. */
function tidy({ items, open }) {
  const next = items.flatMap((x) => (!isGroup(x) || x.spaces.length > 1 ? [x] : x.spaces));
  return { items: next, open: Object.fromEntries(next.filter((x) => isGroup(x) && open[x.id]).map((x) => [x.id, true])) };
}
/** The layout with every Space of the rail in it, so a move has a place to land next to. */
export function withSpaces(layout, spaceIds) {
  const known = new Set(layout.items.flatMap((x) => (isGroup(x) ? x.spaces : [x])));
  return { ...layout, items: [...layout.items, ...spaceIds.filter((id) => !known.has(id))] };
}
export const groupOf = (layout, spaceId) => layout.items.find((x) => isGroup(x) && x.spaces.includes(spaceId)) || null;
const keyOf = (item) => (isGroup(item) ? item.id : item);

/** What the rail shows: `{ space }` and `{ group, spaces }` rows, in order. */
export function railRows(layout, spaces) {
  const byId = new Map(spaces.map((sp) => [sp.id, sp]));
  return withSpaces(layout, spaces.map((sp) => sp.id)).items.flatMap((item) => {
    if (!isGroup(item)) return byId.has(item) ? [{ space: byId.get(item) }] : [];
    const own = item.spaces.map((id) => byId.get(id)).filter(Boolean);
    if (own.length < 2) return own.map((space) => ({ space }));
    return [{ group: item, spaces: own, open: Boolean(layout.open[item.id]) }];
  });
}

/**
 * Moves a Space or a whole group next to `ref` (`after` = below it), or to the end without one.
 * `into` is the group a Space lands in ("" = the rail itself). Groups never nest.
 */
export function moveItem(layout, key, { ref = "", after = false, into = "" } = {}) {
  if (key === ref) return layout;
  const group = layout.items.find((x) => isGroup(x) && x.id === key);
  const moving = group || key;
  const items = layout.items.filter((x) => x !== group && x !== key)
    .map((x) => (isGroup(x) ? { ...x, spaces: x.spaces.filter((id) => id !== key) } : x));
  const put = (list, value) => {
    const at = list.findIndex((x) => keyOf(x) === ref);
    list.splice(at < 0 ? list.length : at + (after ? 1 : 0), 0, value);
  };
  const target = !group && into && items.find((x) => isGroup(x) && x.id === into);
  if (target) put(target.spaces, key);
  else put(items, moving);
  return tidy({ ...layout, items });
}
/** Drops one Space on another: they become a new group at the target's place. */
export function combine(layout, spaceId, ontoId, name, id = newId()) {
  if (spaceId === ontoId) return layout;
  const at = groupOf(layout, ontoId);
  if (at) return moveItem(layout, spaceId, { into: at.id });
  const items = layout.items.filter((x) => x !== spaceId)
    .map((x) => (isGroup(x) ? { ...x, spaces: x.spaces.filter((s) => s !== spaceId) } : x))
    .map((x) => (x === ontoId ? { id, name: cleanName(name), spaces: [ontoId, spaceId] } : x));
  return tidy({ ...layout, items });
}
export function ungroup(layout, id) {
  return tidy({ ...layout, items: layout.items.flatMap((x) => (isGroup(x) && x.id === id ? x.spaces : [x])) });
}
export function renameGroup(layout, id, name) {
  return { ...layout, items: layout.items.map((x) => (isGroup(x) && x.id === id ? { ...x, name: cleanName(name) || x.name } : x)) };
}
export function toggleGroup(layout, id) {
  return { ...layout, open: { ...layout.open, [id]: !layout.open[id] } };
}
/** One step up (-1) or down (1) among what is on the rail. Null when it is already at the edge.
 *  Inside a group a Space moves within it, then past its edge onto the rail. */
export function step(layout, spaces, key, dir) {
  const rows = railRows(layout, spaces);
  const full = withSpaces(layout, spaces.map((sp) => sp.id));
  const row = rows.find((r) => r.group && r.spaces.some((sp) => sp.id === key));
  if (row) {
    const next = row.spaces[row.spaces.findIndex((sp) => sp.id === key) + dir];
    return next ? moveItem(full, key, { ref: next.id, after: dir > 0, into: row.group.id })
      : moveItem(full, key, { ref: row.group.id, after: dir > 0 });
  }
  const keys = rows.map((r) => (r.group || r.space).id);
  const next = keys.includes(key) && keys[keys.indexOf(key) + dir];
  // A lone visible member of a group stands for its whole group.
  return next ? moveItem(full, key, { ref: groupOf(full, next)?.id || next, after: dir > 0 }) : null;
}
/** "Group 1", "Group 2", … : the first name not in use. */
export function freeName(layout, word) {
  const used = new Set(layout.items.filter(isGroup).map((x) => x.name));
  for (let n = 1; ; n++) if (!used.has(`${word} ${n}`)) return `${word} ${n}`;
}

// ---------- rail markup ----------
/** Unread for a group: a number for mentions, else a dot (the marks a Space tile uses). */
function groupMark(s, spaces) {
  let mentions = 0, unread = 0;
  for (const sp of spaces) {
    const row = spaceUnread(s, sp.id);
    mentions += row.mentions;
    if (row.unread) unread++;
  }
  if (mentions) return { html: `<span class="server-mention" aria-hidden="true">${mentions > 9 ? "9+" : mentions}</span>`, mentions, unread };
  return { html: unread ? '<span class="server-unread" aria-hidden="true"></span>' : "", mentions, unread };
}
/** The Space tiles in their saved order, with groups. `tile(space)` and `letters(space)` come from the rail. */
export function railItems(s, { tile, letters, th = false, layout = readLayout() }) {
  return railRows(layout, s.spacesList || []).map((row) => {
    if (row.space) return tile(row.space);
    const { group, spaces, open } = row;
    const mark = groupMark(s, spaces);
    const active = !open && spaces.some((sp) => sp.id === s.activeSpaceId);
    const words = [group.name, `${spaces.length} Spaces`,
      mark.mentions ? (th ? `กล่าวถึงคุณ ${mark.mentions}` : `${mark.mentions} ${mark.mentions === 1 ? "mention" : "mentions"}`)
        : mark.unread ? (th ? `ยังไม่ได้อ่าน ${mark.unread}` : `${mark.unread} unread`) : ""].filter(Boolean).join(" · ");
    const face = open ? icon("folder", 18)
      : `<span class="sg-minis" data-n="${Math.min(spaces.length, 4)}" aria-hidden="true">${spaces.slice(0, 4).map((sp) => `<i>${esc([...letters(sp)][0] || "")}</i>`).join("")}</span>`;
    const button = `<button type="button" class="server-pill sg-tile${open ? " is-open" : ""}${active ? " has-active" : ""}" data-act="sg-toggle" data-id="${esc(group.id)}" title="${esc(words)}" aria-label="${esc(words)}" aria-expanded="${open}">${face}${open ? "" : mark.html}</button>`;
    return open ? `<div class="sg-group" role="group" data-group="${esc(group.id)}" aria-label="${esc(group.name)}">${button}${spaces.map(tile).join("")}</div>` : button;
  }).join("");
}

// ---------- rename dialog ----------
export function groupDialog(s) {
  const th = s.settings?.language === "th", d = s.dialog;
  const T = (en, t) => (th ? t : en);
  const close = T("Close", "ปิด");
  return `<div class="modal-inner" data-dialog="sg-rename"><div class="modal-head"><h2 id="modal-title">${T("Rename group", "เปลี่ยนชื่อกลุ่ม")}</h2><button type="button" class="icon-button" data-act="close-modal" title="${close}" aria-label="${close}">${icon("x")}</button></div>
    <form class="form-grid" data-form="sg-rename" data-id="${esc(d.id)}">
      <label class="field"><span>${T("Group name", "ชื่อกลุ่ม")}</span><input name="name" required maxlength="${GROUP_NAME_MAX}" autocomplete="off" autofocus value="${esc(d.name)}" /></label>
      <p class="field-note">${T("Groups are only on this device.", "กลุ่มอยู่บนเครื่องนี้เท่านั้น")}</p>
      <div class="modal-foot"><button type="button" class="button" data-act="close-modal">${T("Cancel", "ยกเลิก")}</button><button type="submit" class="button primary">${T("Rename", "เปลี่ยนชื่อ")}</button></div>
    </form></div>`;
}

// ---------- behaviour ----------
const RAIL = "#server-rail";
const SPACE = `${RAIL} .server-pill[data-act="select-space"][data-id]`;
const GROUP = `${RAIL} .sg-tile[data-id]`;
const pillSel = (id) => `${RAIL} .server-pill[data-id="${CSS.escape(id)}"]`;

/** app: { state, invoke, paint, openDialog, closeModal, announce } */
export function installSpaceGroups(app) {
  const { state } = app;
  const th = () => state.settings?.language === "th";
  const T = (en, t) => (th() ? t : en);
  const spaces = () => state.spacesList || [];
  const nameOf = (id) => spaces().find((sp) => sp.id === id)?.name || "";
  const current = () => withSpaces(readLayout(), spaces().map((sp) => sp.id));
  let picking = "";

  function save(layout, focus = "") {
    if (!layout) return false;
    try { writeLayout(layout); }
    catch { app.announce(T("The order could not be saved on this device.", "บันทึกลำดับบนเครื่องนี้ไม่ได้"), true); return false; }
    app.paint();
    const el = focus && document.querySelector(pillSel(focus));
    if (el) { el.focus({ preventScroll: true }); el.scrollIntoView({ block: "nearest" }); }
    return true;
  }
  function group(spaceId, ontoId, focus = "") {
    const name = freeName(current(), T("Group", "กลุ่ม"));
    if (save(combine(current(), spaceId, ontoId, name), focus))
      app.announce(T(`${name} added. Right-click it to rename.`, `สร้าง${name}แล้ว คลิกขวาเพื่อเปลี่ยนชื่อ`));
  }
  function rename(id) {
    const g = current().items.find((x) => isGroup(x) && x.id === id);
    if (g) app.openDialog({ type: "sg-rename", id, name: g.name });
  }
  function markRead(id) {
    const g = current().items.find((x) => isGroup(x) && x.id === id);
    const next = { ...state.unread };
    for (const c of state.data?.localSpaces?.channels || []) {
      const row = g?.spaces.includes(c.spaceId) && next[c.localTaskId];
      if (!row || !(Number(row.unread) > 0)) continue;
      next[c.localTaskId] = { ...row, unread: 0, mentions: 0, readSeq: row.lastSeq, firstUnreadSeq: null };
      app.invoke("unread.mark", { taskId: c.localTaskId, seq: row.lastSeq }).catch(() => {});
    }
    state.unread = next;
    app.paint();
  }
  const openMenu = (id) => setTimeout(() => document.querySelector(pillSel(id))?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })), 0);

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act="sg-toggle"]');
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    save(toggleGroup(current(), b.dataset.id), b.dataset.id);
  }, true);
  document.addEventListener("submit", (e) => {
    if (e.target.dataset?.form !== "sg-rename") return;
    e.preventDefault(); e.stopPropagation();
    const id = e.target.dataset.id, name = new FormData(e.target).get("name");
    if (!cleanName(name)) return;
    app.closeModal();
    save(renameGroup(current(), id, name), id);
  }, true);
  document.addEventListener("keydown", (e) => {
    if (drag?.active && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endDrag(false); return; }
    const pill = e.target.closest?.(`${SPACE}, ${GROUP}`);
    if (!pill || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault(); e.stopPropagation();
      save(step(readLayout(), spaces(), pill.dataset.id, e.key === "ArrowUp" ? -1 : 1), pill.dataset.id);
    } else if (e.key === "F2" && !e.altKey && pill.matches(GROUP)) { e.preventDefault(); rename(pill.dataset.id); }
  }, true);

  // ----- pointer drag: a line shows where it lands, a ring means "group with this" -----
  let drag = null, ghost = null, line = null, swallow = false;
  const div = (cls) => { const el = document.createElement("div"); el.className = cls; el.setAttribute("aria-hidden", "true"); document.body.append(el); return el; };

  /** Where a drop at (x, y) goes: `{ el, onto | ref, after, into, y }`, or null. */
  function dropAt(x, y) {
    const rail = document.querySelector(RAIL), box = rail.getBoundingClientRect();
    if (x < box.left - 40 || x > box.right + 120 || y < box.top || y > box.bottom) return null;
    const isGroupDrag = drag.group;
    const root = [...rail.children].filter((el) => el.matches(".sg-group, .sg-tile, [data-act=\"select-space\"]"));
    if (!root.length) return null;
    const rect = (el) => el.getBoundingClientRect();
    const beside = (el, after, into = "") => {
      const r = rect(el), id = el.dataset.group || el.dataset.id;
      return id === drag.id ? null : { ref: id, after, into, y: after ? r.bottom + 4 : r.top - 4 };
    };
    // The nearest root row: gaps belong to the row above them.
    const el = root.find((item) => y < rect(item).bottom + 4) || root.at(-1);
    const r = rect(el), at = (y - r.top) / r.height;
    if (isGroupDrag) return beside(el, at >= 0.5);
    if (el.matches(".sg-group")) {
      if (y < r.top + 8) return beside(el, false);
      if (y > r.bottom) return beside(el, true);
      const own = [...el.querySelectorAll('[data-act="select-space"]')];
      const over = own.find((item) => y < rect(item).bottom + 4) || own.at(-1);
      const o = rect(over);
      return beside(over, y >= o.top + o.height / 2, el.dataset.group);
    }
    if (at < 0.25) return beside(el, false);
    if (at > 0.75) return beside(el, true);
    return el.dataset.id === drag.id ? null : { el, onto: el.dataset.id, closed: el.matches(".sg-tile") };
  }
  function show(drop) {
    for (const el of document.querySelectorAll(`${RAIL} .is-drop`)) if (el !== drop?.el) el.classList.remove("is-drop");
    drop?.el?.classList.add("is-drop");
    // A repaint while dragging replaces the tiles, so the dimmed one is looked up every time.
    document.querySelector(pillSel(drag.id))?.classList.add("is-dragging");
    line.hidden = !drop || Boolean(drop.el);
    if (line.hidden) return;
    const box = document.querySelector(RAIL).getBoundingClientRect();
    line.style.left = box.left + 8 + "px";
    line.style.top = drop.y - 1.5 + "px";
  }
  function endDrag(commit) {
    const d = drag;
    drag = null;
    if (!d?.active) return;
    ghost.remove(); line.remove(); ghost = line = null;
    document.body.classList.remove("sg-dragging");
    for (const el of document.querySelectorAll(`${RAIL} .is-drop, ${RAIL} .is-dragging`)) el.classList.remove("is-drop", "is-dragging");
    // The click that follows the release must not open the Space.
    swallow = true;
    setTimeout(() => { swallow = false; }, 0);
    const to = commit && d.drop;
    if (!to) return;
    if (to.closed) save(moveItem(current(), d.id, { into: to.onto }));
    else if (to.onto) group(d.id, to.onto);
    else save(moveItem(current(), d.id, to.into ? to : { ...to, ref: groupOf(current(), to.ref)?.id || to.ref }));
  }
  document.addEventListener("pointerdown", (e) => {
    const pill = e.button === 0 && e.target.closest?.(`${SPACE}, ${GROUP}`);
    drag = pill ? { id: pill.dataset.id, group: pill.matches(GROUP), start: { x: e.clientX, y: e.clientY }, active: false, drop: null } : null;
  });
  document.addEventListener("pointermove", (e) => {
    if (!drag) return;
    if (!drag.active) {
      if (!passedThreshold(drag.start, { x: e.clientX, y: e.clientY })) return;
      const pill = document.querySelector(pillSel(drag.id));
      if (!pill) { drag = null; return; }
      drag.active = true;
      ghost = div("sg-ghost");
      ghost.innerHTML = pill.querySelector(".sg-minis, .glyph, svg")?.outerHTML || `<span>${esc(pill.querySelector("span")?.textContent || "")}</span>`;
      line = div("sg-line");
      document.body.classList.add("sg-dragging");
    }
    const rail = document.querySelector(RAIL), box = rail.getBoundingClientRect();
    if (e.clientY < box.top + 24) rail.scrollTop -= 8;
    else if (e.clientY > box.bottom - 24) rail.scrollTop += 8;
    ghost.style.left = e.clientX + 6 + "px";
    ghost.style.top = e.clientY + 6 + "px";
    drag.drop = dropAt(e.clientX, e.clientY);
    show(drag.drop);
  });
  document.addEventListener("pointerup", () => endDrag(true));
  document.addEventListener("pointercancel", () => endDrag(false));
  addEventListener("blur", () => endDrag(false));
  document.addEventListener("click", (e) => {
    if (swallow) { swallow = false; e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);

  // ----- right-click menus (place-menu.js) -----
  return {
    /** "Move to group…" opens this list in place of the Space's menu. */
    picker(sp) {
      if (picking !== sp.id) return null;
      picking = "";
      const layout = current(), at = groupOf(layout, sp.id);
      const rows = railRows(layout, spaces());
      const into = rows.filter((r) => r.group && r.group.id !== at?.id)
        .map((r) => ({ label: r.group.name, glyph: "folder", run: () => save(moveItem(current(), sp.id, { into: r.group.id }), sp.id) }));
      const fresh = rows.filter((r) => r.space && r.space.id !== sp.id && !groupOf(layout, r.space.id))
        .map((r) => ({ label: T(`New group with ${r.space.name}`, `กลุ่มใหม่กับ ${r.space.name}`), glyph: "folder-plus", run: () => group(sp.id, r.space.id, sp.id) }));
      return { head: T("Move to group", "ย้ายเข้ากลุ่ม"), sub: sp.name, items: [...into, into.length && fresh.length ? "sep" : null, ...fresh].filter(Boolean) };
    },
    /** Items for a Space tile's own menu: Move up / down, Move to group…, Remove from group. */
    items(sp) {
      const layout = readLayout(), at = railRows(layout, spaces()).find((r) => r.group && r.spaces.some((x) => x.id === sp.id));
      const up = step(layout, spaces(), sp.id, -1), down = step(layout, spaces(), sp.id, 1);
      const others = railRows(layout, spaces()).some((r) => (r.group ? r.group.id !== at?.group.id : r.space.id !== sp.id));
      return [
        up && { label: T("Move up", "เลื่อนขึ้น"), glyph: "up", hint: "Alt + ↑", run: () => save(step(readLayout(), spaces(), sp.id, -1), sp.id) },
        down && { label: T("Move down", "เลื่อนลง"), glyph: "down", hint: "Alt + ↓", run: () => save(step(readLayout(), spaces(), sp.id, 1), sp.id) },
        others && { label: T("Move to group…", "ย้ายเข้ากลุ่ม…"), glyph: "folder", run: () => { picking = sp.id; openMenu(sp.id); } },
        at && { label: T("Remove from group", "นำออกจากกลุ่ม"), glyph: "corner", run: () => save(moveItem(current(), sp.id, { ref: at.group.id, after: true }), sp.id) },
      ].filter(Boolean);
    },
    resolver: { match: GROUP, build: (el) => {
      const layout = readLayout();
      const row = railRows(layout, spaces()).find((r) => r.group?.id === el.dataset.id);
      if (!row) return null;
      const id = row.group.id;
      return { head: row.group.name, sub: `${row.spaces.length} Spaces · ${T("this device", "เครื่องนี้")}`, items: [
        { label: T("Rename group…", "เปลี่ยนชื่อกลุ่ม…"), glyph: "pencil", hint: "F2", run: () => rename(id) },
        { label: T("Mark all as read", "ทำเครื่องหมายว่าอ่านแล้วทั้งหมด"), glyph: "check", run: () => markRead(id), disabled: !groupMark(state, row.spaces).html },
        { label: row.open ? T("Close group", "พับกลุ่ม") : T("Open group", "เปิดกลุ่ม"), glyph: row.open ? "up" : "down", run: () => save(toggleGroup(current(), id), id) },
        "sep",
        { label: T("Ungroup", "แยกกลุ่ม"), glyph: "stack", run: () => save(ungroup(current(), id), row.spaces[0].id) },
      ] };
    } },
  };
}
