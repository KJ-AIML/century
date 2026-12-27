// Local project management: Rename, Reveal in Finder / Show in Explorer, Remove from Century
// (keeps the files; refused while sessions run, with Stop runs offered). Opened from the project
// right-click menu (place-menu.js), the project card "…" button and the Projects dialog.
// Ops (src-tauri): project.rename, project.reveal, project.remove; session.stop for managed runs.
import { esc, icon } from "./visuals.js";

let TH = false;
const T = (en, th) => (TH ? th : en);

/** Sessions of a project that count as running (same rule as project.remove / task.delete in the backend). */
export const RUNNING = ["starting", "working", "waiting"];
export function runningSessions(data, workspaceId) {
  return (data?.sessions || []).filter((x) => x.workspaceId === workspaceId && !x.roomPeer && x.mode !== "sample" && RUNNING.includes(x.status));
}

/** The Space this device set up in this project's folder, if any (Leave it first). */
export function projectSpace(data, workspaceId) {
  return (data?.localSpaces?.spaces || []).find((sp) => sp.workspaceId === workspaceId) || null;
}

const errorSlot = '<div id="modal-error" class="form-error" role="alert" hidden></div>';
const head = (text) => `<div class="modal-head"><h2 id="modal-title">${esc(text)}</h2><button type="button" class="icon-button" data-act="close-modal" title="${T("Close", "ปิด")}" aria-label="${T("Close", "ปิด")}">${icon("x")}</button></div>`;

export function projectAdminDialog(s) {
  TH = s.settings?.language === "th";
  const d = s.dialog;
  const project = (s.data?.workspaces || []).find((w) => w.id === d.id);
  const cancel = `<button type="button" class="button" data-act="close-modal">${T("Cancel", "ยกเลิก")}</button>`;
  if (!project) return `<div class="modal-inner" data-dialog="${esc(d.type)}">${head(T("Project", "โปรเจกต์"))}<p class="form-hint">${T("This project is no longer in Century.", "โปรเจกต์นี้ไม่อยู่ใน Century แล้ว")}</p></div>`;
  if (d.type === "pa-rename") {
    return `<div class="modal-inner" data-dialog="pa-rename">${head(T("Rename project", "เปลี่ยนชื่อโปรเจกต์"))}
      <form class="form-grid" data-form="pa-rename" data-id="${esc(project.id)}">
        <label class="field"><span>${T("Project name", "ชื่อโปรเจกต์")}</span><input name="name" required maxlength="120" autocomplete="off" autofocus value="${esc(project.name)}" /></label>
        ${project.path ? `<p class="field-note">${T("The folder keeps its name:", "โฟลเดอร์ยังใช้ชื่อเดิม:")} <span class="mono">${esc(project.path)}</span></p>` : ""}
        <div class="modal-foot">${cancel}<button type="submit" class="button primary">${T("Rename", "เปลี่ยนชื่อ")}</button></div>
      </form>${errorSlot}</div>`;
  }
  if (d.type === "pa-remove") {
    const running = runningSessions(s.data, project.id);
    const space = projectSpace(s.data, project.id);
    const stoppable = running.filter((x) => x.runId && x.mode === "managed");
    const blocked = running.length > 0 || Boolean(space);
    const why = space
      ? `<p class="sa-block" role="note">${icon("alert", 14)}<span>${T(`This folder belongs to the Space “${esc(space.name)}” on this device. Leave the Space first (Space settings › Leave Space).`, `โฟลเดอร์นี้เป็นของ Space “${esc(space.name)}” บนเครื่องนี้ ออกจาก Space ก่อน (ตั้งค่า Space › ออกจาก Space)`)}</span></p>`
      : running.length
        ? `<div class="sa-block" role="note">${icon("alert", 14)}<div><p>${T("Stop the running sessions first:", "หยุดเซสชันที่กำลังทำงานก่อน:")}</p><ul class="sa-list">${running.map((x) => `<li>${esc(x.name)} · ${esc(x.provider)}${x.runId && x.mode === "managed" ? "" : T(" · stop it in its terminal", " · หยุดในเทอร์มินัลของมัน")}</li>`).join("")}</ul></div></div>`
        : "";
    return `<div class="modal-inner" data-dialog="pa-remove">${head(T(`Remove ${project.name} from Century?`, `นำ ${project.name} ออกจาก Century?`))}
      <p class="form-hint">${T("Century forgets this project with its cards, sessions and messages. The folder and every file in it stay on disk; you can open it again later.", "Century จะลืมโปรเจกต์นี้พร้อมการ์ด เซสชัน และข้อความ โฟลเดอร์และไฟล์ทั้งหมดยังอยู่ในเครื่อง เปิดใหม่ภายหลังได้")}</p>
      ${project.path ? `<p class="field-note">${icon("folder", 13)} <span class="mono">${esc(project.path)}</span></p>` : ""}
      ${why}
      <div class="modal-foot">${cancel}
        ${!space && stoppable.length ? `<button type="button" class="button" data-act="pa-stop-runs" data-id="${esc(project.id)}">${icon("stop", 14)}${T(stoppable.length === 1 ? "Stop 1 run" : `Stop ${stoppable.length} runs`, `หยุด ${stoppable.length} งานที่รัน`)}</button>` : ""}
        <button type="button" class="button danger" data-act="pa-remove-confirm" data-id="${esc(project.id)}"${blocked ? " disabled" : ""}>${icon("trash", 14)}${T("Remove from Century", "นำออกจาก Century")}</button>
      </div>${errorSlot}</div>`;
  }
  return "";
}

/** app: { state, invoke, paint, openDialog, closeModal, repaintDialog, announce, refresh, detailError } */
export function installProjectAdmin(app) {
  const { state } = app;
  const t = (en, th) => (state.settings?.language === "th" ? th : en);
  const project = (id) => (state.data?.workspaces || []).find((w) => w.id === id);
  async function run(control, fn) {
    if (control?.disabled) return;
    if (control) control.disabled = true;
    try { await fn(); }
    catch (err) {
      const region = document.getElementById("modal-error");
      if (region && document.getElementById("modal")?.open) { region.textContent = app.detailError(err); region.hidden = false; }
      else app.announce(app.detailError(err), true);
    } finally { if (control?.isConnected) control.disabled = false; }
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-act]");
    if (!b) return;
    const act = b.dataset.act, id = b.dataset.id || "";
    if (!["project-rename", "project-reveal", "project-remove", "pa-stop-runs", "pa-remove-confirm"].includes(act)) return;
    e.preventDefault();
    e.stopPropagation();
    if (act === "project-rename") { if (project(id)) app.openDialog({ type: "pa-rename", id }); return; }
    if (act === "project-remove") { if (project(id)) app.openDialog({ type: "pa-remove", id }); return; }
    if (act === "project-reveal") {
      run(b, async () => { await app.invoke("project.reveal", { workspaceId: id }); });
      return;
    }
    if (act === "pa-stop-runs") {
      run(b, async () => {
        for (const x of runningSessions(state.data, id).filter((x) => x.runId && x.mode === "managed")) await app.invoke("session.stop", { sessionId: x.id, runId: x.runId });
        await app.refresh();
        app.repaintDialog();
        app.announce(t("Runs stopped.", "หยุดงานที่รันแล้ว"));
      });
      return;
    }
    if (act === "pa-remove-confirm") {
      run(b, async () => {
        const p = project(id);
        await app.invoke("project.remove", { workspaceId: id });
        app.closeModal();
        if (state.workspaceId === id) { state.workspaceId = ""; state.sessionId = ""; state.taskId = ""; }
        await app.refresh();
        app.afterRemove(id);
        app.announce(t(`Removed ${p?.name || "the project"} from Century. The files are still in its folder.`, `นำ ${p?.name || "โปรเจกต์"} ออกจาก Century แล้ว ไฟล์ยังอยู่ในโฟลเดอร์`));
      });
    }
  }, true);
  document.addEventListener("submit", (e) => {
    const form = e.target;
    if (form.dataset?.form !== "pa-rename") return;
    e.preventDefault();
    e.stopPropagation();
    const name = String(new FormData(form).get("name") || "").trim();
    run(form.querySelector("button[type=submit]"), async () => {
      if (!name) throw new Error(t("Give the project a name.", "ตั้งชื่อโปรเจกต์"));
      await app.invoke("project.rename", { workspaceId: form.dataset.id, name });
      app.closeModal();
      await app.refresh();
      app.announce(t(`Renamed to ${name}.`, `เปลี่ยนชื่อเป็น ${name} แล้ว`));
    });
  }, true);
}
