// Right-click menu for sessions. Every session row in Century renders as
// [data-act="session"][data-id]; this module adds Open / Rename / Copy ID /
// Delete on top of those rows. Menu items are ordinary [data-act] buttons, so
// the app's delegated click handler performs the actions.
import { icon, esc, modes } from "./visuals.js";

let menu = null;
let returnFocus = null;

function item(label, action, id, glyph, extra = "") {
  return `<button type="button" role="menuitem" class="ctx-item${extra.includes("danger") ? " danger" : ""}"
    data-act="${action}" data-id="${esc(id)}" ${extra.replace("danger", "")}>${icon(glyph, 15)}<span>${esc(label)}</span></button>`;
}

export function closeSessionMenu({ restore = false } = {}) {
  if (!menu) return;
  menu.remove();
  menu = null;
  if (restore && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  returnFocus = null;
}

function place(x, y) {
  const pad = 8, box = menu.getBoundingClientRect();
  const left = Math.min(Math.max(pad, x), innerWidth - box.width - pad);
  const top = y + box.height + pad > innerHeight ? Math.max(pad, y - box.height) : y;
  menu.style.left = left + "px";
  menu.style.top = top + "px";
}

function move(step) {
  const items = [...menu.querySelectorAll(".ctx-item:not([disabled])")];
  if (!items.length) return;
  const at = items.indexOf(document.activeElement);
  items[(at + step + items.length) % items.length].focus();
}

/** @param {{ session: (id: string) => any }} options */
export function connectSessionMenu({ session }) {
  document.addEventListener("contextmenu", (e) => {
    const row = e.target.closest?.('[data-act="session"][data-id]');
    if (!row) {
      closeSessionMenu();
      return;
    }
    const person = session(row.dataset.id);
    if (!person) return;
    e.preventDefault();
    closeSessionMenu();
    returnFocus = row;
    const sample = person.mode === "sample";
    const peer = Boolean(person.roomPeer);
    const th = typeof document !== "undefined" && document.documentElement.lang === "th";
    const cpOn = person.autoCheckpoint !== false;
    menu = document.createElement("div");
    menu.className = "ctx-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", th ? "การทำงานกับ " + person.name : person.name + " actions");
    menu.innerHTML =
      `<div class="ctx-head"><strong>${esc(person.name)}</strong><small>${esc(person.provider)} · ${esc(th ? modes[person.mode] || person.mode : person.mode)}</small></div>` +
      item(th ? "เปิดเซสชัน" : "Open session", "session", person.id, "terminal") +
      item(th ? "เปลี่ยนชื่อ…" : "Rename…", "rename-session", person.id, "pencil", sample ? `disabled title="${th ? "เซสชันตัวอย่างเปลี่ยนชื่อไม่ได้" : "Recorded example sessions keep their names"}"` : "") +
      (!sample && !peer ? item(cpOn ? (th ? "ปิดบันทึกขึ้น git อัตโนมัติ" : "Turn off auto checkpoint") : (th ? "เปิดบันทึกขึ้น git อัตโนมัติ" : "Turn on auto checkpoint"), "toggle-session-checkpoint", person.id, "branch") : "") +
      (!sample && !peer ? item(th ? "สลับเอเจนต์…" : "Swap this agent…", "swap-open", person.id, "arrow") : "") +
      item(th ? "คัดลอกรหัสเซสชัน" : "Copy session ID", "copy-session-id", person.id, "copy") +
      '<div class="ctx-sep" role="separator"></div>' +
      item(th ? "ลบเซสชัน…" : "Delete session…", "delete-session", person.id, "trash",
        "danger" + (sample ? ` disabled title="${th ? "เซสชันตัวอย่างลบไม่ได้" : "Recorded example sessions cannot be deleted"}"` : ""));
    document.body.append(menu);
    // A keyboard-invoked menu (Shift+F10 / Menu key) reports 0,0: anchor it to the row instead.
    const keyboard = e.clientX === 0 && e.clientY === 0;
    const rect = row.getBoundingClientRect();
    place(keyboard ? rect.left + 12 : e.clientX, keyboard ? rect.bottom : e.clientY);
    menu.querySelector(".ctx-item:not([disabled])")?.focus({ preventScroll: true });
  });

  document.addEventListener("pointerdown", (e) => {
    if (menu && !menu.contains(e.target)) closeSessionMenu();
  }, true);
  // Let the delegated [data-act] handler run first, then dismiss.
  document.addEventListener("click", (e) => {
    if (menu?.contains(e.target) && e.target.closest(".ctx-item")) setTimeout(closeSessionMenu, 0);
  }, true);
  document.addEventListener("keydown", (e) => {
    if (!menu) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSessionMenu({ restore: true }); }
    else if (e.key === "ArrowDown") { e.preventDefault(); move(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); move(-1); }
    else if (e.key === "Home") { e.preventDefault(); menu.querySelector(".ctx-item:not([disabled])")?.focus(); }
    else if (e.key === "End") { e.preventDefault(); [...menu.querySelectorAll(".ctx-item:not([disabled])")].pop()?.focus(); }
    else if (e.key === "Tab") closeSessionMenu();
  }, true);
  for (const type of ["resize", "blur"]) addEventListener(type, () => closeSessionMenu());
  document.addEventListener("scroll", () => closeSessionMenu(), true);
}
