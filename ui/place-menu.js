// Right-click menus for places and people: Space tiles on the server rail, the Local tile, the
// Space name in the sidebar, "At the table" agent rows, Local projects (cards, the Projects
// dialog, sidebar shortcuts, the project name in the sidebar) and messages in a conversation.
// Same look and keys as session-menu.js / task-menu.js (.ctx-menu). Menu items are ordinary
// [data-act] buttons, so the app's delegated click handlers run them; a message menu mirrors the
// message's own buttons (Read, Reply, Copy link, Pin, Move to channel…, Edit, Delete) and clicks them.
import { esc, icon } from "./visuals.js";

let menu = null;
let returnFocus = null;
let proxies = [];

export function closePlaceMenu({ restore = false } = {}) {
  if (!menu) return;
  menu.remove();
  menu = null;
  proxies = [];
  if (restore && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  returnFocus = null;
}

const attr = (name, value) => (value === undefined || value === null || value === "" ? "" : ` ${name}="${esc(value)}"`);
function item(it, i) {
  if (it === "sep") return '<div class="ctx-sep" role="separator"></div>';
  const data = Object.entries(it.data || {}).map(([k, v]) => attr("data-" + k, v)).join("");
  return `<button type="button" role="menuitem" class="ctx-item${it.danger ? " danger" : ""}"` +
    (it.proxy || it.run ? ` data-place-proxy="${i}"` : `${attr("data-act", it.act)}${attr("data-id", it.id)}${data}`) +
    `${it.disabled ? ` disabled${attr("title", it.why)}` : ""}>${it.glyph === false ? "" : icon(it.glyph || "right", 15)}<span>${esc(it.label)}</span>` +
    (it.hint ? `<kbd>${esc(it.hint)}</kbd>` : "") + "</button>";
}

function place(x, y) {
  const pad = 8, box = menu.getBoundingClientRect();
  menu.style.left = Math.min(Math.max(pad, x), innerWidth - box.width - pad) + "px";
  menu.style.top = (y + box.height + pad > innerHeight ? Math.max(pad, y - box.height) : y) + "px";
}

/**
 * resolvers: [{ match: CSS selector, build(el, event) -> { head, sub, items } | null }], first match wins.
 * Items use delegated actions, a proxy element or a run callback. "sep" divides groups.
 */
export function installPlaceMenu(resolvers, { exclude = "", editMenu } = {}) {
  const open = (target, built, x, y) => {
    closePlaceMenu();
    returnFocus = target;
    proxies = built.items;
    menu = document.createElement("div");
    menu.className = "ctx-menu place-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", built.label || (built.head || "") + " actions");
    menu.tabIndex = -1;
    menu.innerHTML = (built.head ? `<div class="ctx-head"><strong>${esc(built.head)}</strong>${built.sub ? `<small>${esc(built.sub)}</small>` : ""}</div>` : "") +
      built.items.map((it, i) => it ? item(it, i) : "").join("");
    (target.closest("dialog[open], [popover]:popover-open") || document.body).append(menu);
    place(x, y);
    (menu.querySelector(".ctx-item:not([disabled])") || menu).focus({ preventScroll: true });
  };

  // Suppress WebView defaults even on surfaces that stop propagation or have no actions.
  document.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const field = e.target.closest?.("input, textarea, [contenteditable]");
    if (!field) return;
    e.stopPropagation();
    closePlaceMenu();
    const built = editMenu?.(field);
    if (!built) return;
    const rect = field.getBoundingClientRect();
    const keyboard = !e.clientX && !e.clientY;
    open(field, built, keyboard ? rect.left + 12 : e.clientX, keyboard ? rect.bottom : e.clientY);
  }, true);
  document.addEventListener("contextmenu", (e) => {
    // Rows with their own menus (sessions, task cards, channels) keep them.
    if (exclude && e.target.closest?.(exclude)) { closePlaceMenu(); return; }
    for (const r of resolvers) {
      const el = e.target.closest?.(r.match);
      if (!el) continue;
      const built = r.build(el, e);
      if (!built || !built.items?.length) continue;
      e.preventDefault();
      const keyboard = e.clientX === 0 && e.clientY === 0, rect = el.getBoundingClientRect();
      open(el, built, keyboard ? rect.left + 12 : e.clientX, keyboard ? rect.bottom : e.clientY);
      return;
    }
    closePlaceMenu();
  });
  document.addEventListener("pointerdown", (e) => { if (menu && !menu.contains(e.target)) closePlaceMenu(); }, true);
  document.addEventListener("click", (e) => {
    if (!menu?.contains(e.target)) return;
    const b = e.target.closest(".ctx-item");
    if (!b) return;
    if (b.dataset.placeProxy !== undefined) {
      e.preventDefault(); e.stopPropagation();
      const action = proxies[Number(b.dataset.placeProxy)];
      closePlaceMenu({ restore: true });
      if (action.run) action.run();
      else if (action.proxy?.isConnected) action.proxy.click();
      return;
    }
    // Let the delegated [data-act] handlers run first, then dismiss.
    setTimeout(closePlaceMenu, 0);
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
      e.preventDefault();
      e.stopPropagation();
      if (!menu) e.target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      return;
    }
    if (!menu) return;
    const items = [...menu.querySelectorAll(".ctx-item:not([disabled])")];
    const at = items.indexOf(document.activeElement);
    if (!e.altKey && e.key.length === 1) {
      const hint = (e.metaKey ? "⌘ " : e.ctrlKey ? "Ctrl " : "") + (e.shiftKey ? "Shift " : "") + e.key.toUpperCase();
      const shortcut = [...menu.querySelectorAll(".ctx-item")].find(b => b.querySelector("kbd")?.textContent === hint);
      if (shortcut) {
        e.preventDefault();
        e.stopPropagation();
        shortcut.click();
        return;
      }
    }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePlaceMenu({ restore: true }); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); e.stopPropagation(); items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus(); }
    else if (e.key === "Home" || e.key === "End") { e.preventDefault(); (e.key === "Home" ? items[0] : items.at(-1))?.focus(); }
    else if (e.key === "Tab") closePlaceMenu();
    else if (e.key === "Enter" || e.key === " ") e.stopPropagation();
  }, true);
  for (const type of ["resize", "blur"]) addEventListener(type, () => closePlaceMenu());
  document.addEventListener("scroll", (e) => { if (!menu?.contains(e.target)) closePlaceMenu(); }, true);
}

/** Menu items for a Space (rail tile, sidebar name). */
export function spaceMenuItems(sp, { th = false, active = false, left = false } = {}) {
  const T = (en, t) => (th ? t : en);
  // Blind user 2 (#6): a Space this device left offers Rejoin, never "Leave Space…" again.
  if (left) {
    return [
      !active && { label: T("Open", "เปิด"), act: "select-space", id: sp.id, glyph: "right" },
      { label: T("Rejoin on this device…", "เข้าร่วมอีกครั้งบนเครื่องนี้…"), act: "open-space-onboard", id: sp.id, glyph: "folder" },
      { label: T("Space settings…", "ตั้งค่า Space…"), act: "space-settings", id: sp.id, glyph: "settings" },
      "sep",
      { label: T("Delete Space…", "ลบ Space…"), act: "space-settings", id: sp.id, data: { then: "delete" }, glyph: "trash", danger: true },
    ].filter(Boolean);
  }
  return [
    !active && { label: T("Open", "เปิด"), act: "select-space", id: sp.id, glyph: "right" },
    { label: T("Space settings…", "ตั้งค่า Space…"), act: "space-settings", id: sp.id, glyph: "settings" },
    { label: T("Tools & secrets", "เครื่องมือและความลับ"), act: "space-tools", id: sp.id, glyph: "key" },
    { label: T("Needs you in this Space", "รอคุณอยู่ใน Space นี้"), act: "space-needs", id: sp.id, glyph: "inbox" },
    { label: T("Run setup again", "ตั้งค่าอีกครั้ง"), act: "open-space-onboard", id: sp.id, glyph: "folder" },
    "sep",
    { label: T("Leave Space…", "ออกจาก Space…"), act: "space-settings", id: sp.id, data: { then: "leave" }, glyph: "leave", danger: true },
    { label: T("Delete Space…", "ลบ Space…"), act: "space-settings", id: sp.id, data: { then: "delete" }, glyph: "trash", danger: true },
  ].filter(Boolean);
}

/** Menu items for a Local project. */
export function projectMenuItems(project, { th = false, mac = true } = {}) {
  const T = (en, t) => (th ? t : en);
  const sample = Boolean(project.sample);
  const noFolder = !project.path || project.folderless;
  return [
    { label: T("Open", "เปิด"), act: "switch-workspace", id: project.id, glyph: "right" },
    { label: T("Task board", "บอร์ดงาน"), act: "project-board", id: project.id, glyph: "board" },
    "sep",
    { label: T("Rename…", "เปลี่ยนชื่อ…"), act: "project-rename", id: project.id, glyph: "pencil", disabled: sample, why: T("The sample project keeps its name", "โปรเจกต์ตัวอย่างเปลี่ยนชื่อไม่ได้") },
    { label: mac ? T("Reveal in Finder", "เปิดใน Finder") : T("Show in Explorer", "เปิดใน Explorer"), act: "project-reveal", id: project.id, glyph: "open", disabled: sample || noFolder, why: T("No folder attached", "ยังไม่ได้แนบโฟลเดอร์") },
    "sep",
    { label: T("Remove from Century…", "นำออกจาก Century…"), act: "project-remove", id: project.id, glyph: "trash", danger: true, disabled: sample, why: T("The sample project can't be removed", "นำโปรเจกต์ตัวอย่างออกไม่ได้") },
  ];
}
