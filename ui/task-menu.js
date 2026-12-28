// Move, Send back, Archive and Delete for local tasks (cards). Opens from a card's "…" button, a right-click
// (or Shift+F10 / the Menu key) on a Local board card, list row or sidebar TASKS row, and the
// Board's Archived section (Restore / Delete…). Archive is undoable from the toast; Delete asks
// first (dialog type "task-delete", rendered by taskDeleteDialog) and the backend refuses it
// while an agent runs, an approval is open or the card is linked to a Space channel.
// Uses its own data-task-* attributes, so app.js's [data-act] handler never sees these buttons.
import { esc, icon, projectStages, stageTone, stageWord } from "./visuals.js";
import { stageRing } from "./sidebar.js";
import { agentFace } from "./faces.js";
import { sendBackTo } from "./ready-check.js";

const th = (s) => s?.settings?.language === "th";
const T = (s, en, thai) => (th(s) ? thai : en);

const CARD = '#page .bd[data-kind="local"] .bd-card[data-id], #page .bd[data-kind="local"] .bd-lrow[data-id]';
const RAIL = '.rail-task[data-act="task"][data-id]';

/** The Delete… confirmation (dialogs.js delegates `task-delete` here). */
export function taskDeleteDialog(s) {
  const d = s.dialog;
  return `<div class="modal-inner" data-dialog="task-delete"><div class="modal-head"><h2 id="modal-title">${esc(T(s, `Delete “${d.title}”?`, `ลบ “${d.title}” ไหม`))}</h2>` +
    `<button type="button" class="icon-button" data-act="close-modal" title="${esc(T(s, "Close dialog", "ปิด"))}" aria-label="${esc(T(s, "Close dialog", "ปิด"))}">${icon("x", 16)}</button></div>` +
    `<p class="form-hint">${esc(T(s,
      "The task, its conversation, steps, attached files list and approvals are removed for good. Sessions that worked on it stay. You cannot undo this; Archive hides the task and keeps everything instead.",
      "งาน บทสนทนา ขั้นตอน รายการไฟล์ และคำขออนุญาตของงานนี้จะถูกลบถาวร เซสชันที่ทำงานนี้ยังอยู่ ย้อนกลับไม่ได้ ถ้าต้องการเก็บทุกอย่างไว้ให้ใช้ เก็บถาวร แทน"))}</p>` +
    `<div class="modal-foot"><button type="button" class="button" data-act="close-modal">${esc(T(s, "Cancel", "ยกเลิก"))}</button>` +
    (d.archived ? "" : `<button type="button" class="button" data-task-archive data-id="${esc(d.id)}">${icon("archive", 15)}${esc(T(s, "Archive instead", "เก็บถาวรแทน"))}</button>`) +
    `<button type="button" class="button danger" data-task-confirm-delete data-id="${esc(d.id)}">${icon("trash", 15)}${esc(T(s, "Delete task", "ลบงาน"))}</button></div>` +
    `<div id="modal-error" class="form-error" role="alert" hidden></div></div>`;
}

/**
 * @param {{ state: any, invoke: (op: string, p?: any) => Promise<any>, refresh: () => Promise<any>,
 *   openDialog: (d: any) => void, closeModal: () => void, announce: (t: string, err?: boolean) => void,
 *   move: (id: string, stage: string) => Promise<any>, detailError: (e: any) => string }} app
 */
export function installTaskMenu(app) {
  const { state } = app;
  let menu = null, returnFocus = null;
  const t = (en, thai) => T(state, en, thai);
  const find = (id) => (state.data?.tasks || []).find((row) => row.id === id) || (state.data?.archivedTasks || []).find((row) => row.id === id);

  function close({ restore = false } = {}) {
    if (!menu) return;
    menu.remove();
    menu = null;
    if (restore && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
    returnFocus = null;
  }

  function open(task, anchor, x, y) {
    close();
    returnFocus = anchor;
    const sample = state.data?.workspaces?.find((w) => w.id === task.workspaceId)?.sample;
    menu = document.createElement("div");
    menu.className = "ctx-menu task-menu";
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", t(task.title + " actions", "การทำงานของ " + task.title));
    const item = (attr, glyph, label, extra = "") =>
      `<button type="button" role="menuitem" class="ctx-item${extra.includes("danger") ? " danger" : ""}" ${attr} data-id="${esc(task.id)}"${extra.includes("disabled") ? ' disabled title="' + esc(t("Sample tasks belong to the recorded example", "งานตัวอย่างเป็นส่วนหนึ่งของตัวอย่างที่บันทึกไว้")) + '"' : ""}>${icon(glyph, 15)}<span>${esc(label)}</span></button>`;
    const stages = projectStages(state.data, task.workspaceId);
    const moveItems = stages.map((step) => {
      const on = step.stage === task.stage;
      return `<button type="button" role="menuitemradio" aria-checked="${on}" class="ctx-item" data-task-move="${esc(step.stage)}" data-id="${esc(task.id)}">${stageRing(stageTone(step))}<span>${esc(stageWord(step.stage, step.label))}</span>${on ? icon("check", 14) : ""}</button>`;
    }).join("");
    const to = sendBackTo(state.data, task.id);
    const back = to ? '<div class="ctx-sep" role="separator"></div>' +
      `<button type="button" role="menuitem" class="ctx-item" data-task-back data-id="${esc(task.id)}">${to.agent ? agentFace(to.agent, "ctx-face") : icon("corner", 15)}<span>${esc(to.agent ? t(`Send back to ${to.agent.name}…`, `ส่งกลับให้ ${to.agent.name}…`) : t("Send back…", "ส่งกลับ…"))}</span><small>${esc(t("with a note", "เขียนสิ่งที่ต้องแก้"))}</small></button>` : "";
    menu.innerHTML =
      `<div class="ctx-head"><strong>${esc(task.title)}</strong><small>${esc(t("Task", "งาน"))}</small></div>` +
      item("data-task-open", "open", t("Open task", "เปิดงาน")) +
      `<div class="ctx-sep" role="separator"></div><div role="group" aria-label="${esc(t("Move to", "ย้ายไป"))}"><div class="ctx-label" aria-hidden="true">${esc(t("Move to", "ย้ายไป"))}</div>${moveItems}</div>` + back +
      '<div class="ctx-sep" role="separator"></div>' +
      item("data-task-archive", "archive", t("Archive", "เก็บถาวร")) +
      '<div class="ctx-sep" role="separator"></div>' +
      item("data-task-delete", "trash", t("Delete…", "ลบ…"), "danger" + (sample ? " disabled" : ""));
    document.body.append(menu);
    const pad = 8, box = menu.getBoundingClientRect();
    menu.style.left = Math.min(Math.max(pad, x), innerWidth - box.width - pad) + "px";
    // Below the pointer, else above it, else as low as the window allows (long project workflows).
    menu.style.top = (y + box.height + pad <= innerHeight ? y : y - box.height >= pad ? y - box.height : Math.max(pad, innerHeight - box.height - pad)) + "px";
    menu.querySelector(".ctx-item:not([disabled])")?.focus({ preventScroll: true });
  }

  // ----- toast with Undo (same look as the board's move toast) -----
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
    box._timer = setTimeout(() => el.remove(), globalThis.__taskToastMs ?? ms);
    return el;
  }

  async function archive(id, archived) {
    const task = find(id);
    if (!task) return;
    try {
      await app.invoke("task.archive", { taskId: id, archived });
      if (state.dialog?.type === "task-delete") app.closeModal();
      await app.refresh();
      if (archived) {
        const el = toast(`${icon("archive", 14)}<span>${esc(t(`Archived “${task.title}”.`, `เก็บ “${task.title}” ถาวรแล้ว`))}</span>` +
          `<button type="button" class="button bd-toast-btn" data-task-undo data-id="${esc(id)}">${esc(t("Undo", "เลิกทำ"))}</button>`, "ok", 8000);
        el.querySelector("[data-task-undo]")?.focus({ preventScroll: true });
      } else {
        toast(`${icon("check", 14)}<span>${esc(t(`Restored “${task.title}”.`, `กู้คืน “${task.title}” แล้ว`))}</span>`, "ok", 3300);
      }
    } catch (err) {
      toast(`${icon("alert", 14)}<span>${esc(app.detailError(err))}</span>`, "err", 7100);
    }
  }

  async function remove(id, button) {
    const region = document.getElementById("modal-error");
    if (button) button.disabled = true;
    try {
      const task = find(id);
      await app.invoke("task.delete", { taskId: id });
      app.closeModal();
      if (state.taskId === id) state.taskId = "";
      await app.refresh();
      app.announce(t(`Deleted “${task?.title || "task"}”.`, `ลบ “${task?.title || "งาน"}” แล้ว`));
    } catch (err) {
      if (region) { region.textContent = app.detailError(err); region.hidden = false; }
      else app.announce(app.detailError(err), true);
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  }

  function askDelete(id) {
    const task = find(id);
    if (!task) return;
    app.openDialog({ type: "task-delete", id, title: task.title, archived: Boolean(task.archivedAt) });
  }

  document.addEventListener("contextmenu", (e) => {
    if (e.target.closest?.('[data-act="session"][data-id]')) { close(); return; } // session-menu.js
    const row = e.target.closest?.(`${CARD}, ${RAIL}`);
    if (!row) { close(); return; }
    const task = find(row.dataset.id);
    if (!task) return;
    e.preventDefault();
    // A keyboard-invoked menu reports 0,0: anchor it to the row instead.
    const keyboard = e.clientX === 0 && e.clientY === 0, r = row.getBoundingClientRect();
    open(task, row, keyboard ? r.left + 12 : e.clientX, keyboard ? r.bottom : e.clientY);
  });

  document.addEventListener("click", (e) => {
    const more = e.target.closest?.("[data-task-more]");
    if (more) {
      e.preventDefault(); e.stopPropagation();
      if (menu && returnFocus === more) { close({ restore: true }); return; }
      const task = find(more.dataset.id);
      const r = more.getBoundingClientRect();
      if (task) open(task, more, r.left, r.bottom + 4);
      return;
    }
    const target = e.target.closest?.("[data-task-open], [data-task-move], [data-task-back], [data-task-archive], [data-task-delete], [data-task-restore], [data-task-undo], [data-task-confirm-delete]");
    if (!target) {
      if (menu && !menu.contains(e.target)) close();
      return;
    }
    e.preventDefault(); e.stopPropagation();
    if (target.disabled) return;
    const id = target.dataset.id;
    close();
    if (target.hasAttribute("data-task-open")) document.querySelector(`[data-act="task"][data-id="${CSS.escape(id)}"]`)?.click();
    else if (target.hasAttribute("data-task-move")) { if (find(id)?.stage !== target.dataset.taskMove) app.move(id, target.dataset.taskMove); }
    else if (target.hasAttribute("data-task-back")) app.openDialog({ type: "task-back", id, title: find(id)?.title || "" });
    else if (target.hasAttribute("data-task-archive")) archive(id, true);
    else if (target.hasAttribute("data-task-restore")) archive(id, false);
    else if (target.hasAttribute("data-task-undo")) { target.closest(".bd-toast")?.remove(); archive(id, false); }
    else if (target.hasAttribute("data-task-delete")) askDelete(id);
    else remove(id, target);
  }, true);

  document.addEventListener("pointerdown", (e) => {
    if (menu && !menu.contains(e.target) && !e.target.closest?.("[data-task-more]")) close();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (!menu) {
      // Shift+F10 / the Menu key on a sidebar task row (board cards use M for Move and Tab to "…").
      const row = e.target.closest?.(RAIL);
      if (row && e.target === row && ((e.shiftKey && e.key === "F10") || e.key === "ContextMenu")) {
        const task = find(row.dataset.id), r = row.getBoundingClientRect();
        if (task) { e.preventDefault(); e.stopPropagation(); open(task, row, r.left + 12, r.bottom); }
      }
      return;
    }
    const items = [...menu.querySelectorAll(".ctx-item:not([disabled])")];
    const at = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close({ restore: true }); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault(); e.stopPropagation();
      items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") { e.preventDefault(); e.stopPropagation(); (e.key === "Home" ? items[0] : items.at(-1))?.focus(); }
    else if (e.key === "Tab") close();
    else if (e.key === "Enter" || e.key === " ") {
      // Board and sidebar key handlers must not see the key that activates a menu item.
      e.stopPropagation();
    }
  }, true);
  for (const type of ["resize", "blur"]) addEventListener(type, () => close());
  document.addEventListener("scroll", () => close(), true);

  return { archive, remove, close };
}
