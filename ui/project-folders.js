// Batch 1 S3 · project folders in the Local sidebar (design: designs/batch-1/folders-switcher,
// frames 01-05). A PROJECTS section groups projects into folders: add inline, rename inline (F2),
// a folder menu, delete with a confirm, a duplicate-name error, move a project by dragging it or by
// ⋯ › Move to (the keyboard path), a "No folder" group and a first-run hint.
//
// Owner decision (seq 269): folders are saved on THIS DEVICE only (localStorage, like muted
// channels and notification settings), one level deep, and hold projects only. Nothing here is
// sent to the backend or the relay.
//
// Safety: every name and path goes through esc(); folder names are plain text.
import { esc, icon } from "./visuals.js";
import { L } from "./chat-th.js";
import { attentionItems, realProjects, sessionAttention } from "./portfolio.js";
import { effectiveSessionSignal } from "./views.js";
import { passedThreshold } from "./board-dnd.js";
import { namedProject } from "./named-marks.js";
import { projectMenuItems } from "./place-menu.js";

export const FOLDERS_KEY = "century-project-folders-v1";
export const NAME_MAX = 60;
const RECENT_MAX = 20;
const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ""));

// ---------- storage (this device only) ----------
// The browser's localStorage, or a plain one a Node test passes in; never Node's experimental getter.
export function localStore() {
  try {
    const own = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    if (own && "value" in own) return own.value;
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch { return null; }
}

export const emptyModel = () => ({ v: 1, folders: [], assign: {}, collapsed: {}, hint: true, recent: [] });

/** The saved folders, every field checked (a broken or hand-edited value never breaks the sidebar). */
export function readModel(store = localStore()) {
  let raw = null;
  try { raw = JSON.parse(store?.getItem(FOLDERS_KEY) || "null"); } catch { raw = null; }
  const m = emptyModel();
  if (!raw || typeof raw !== "object") return m;
  const seen = new Set();
  for (const f of Array.isArray(raw.folders) ? raw.folders : []) {
    const id = typeof f?.id === "string" ? f.id.slice(0, 40) : "";
    const name = typeof f?.name === "string" ? f.name.replace(/[\r\n\t]+/g, " ").trim().slice(0, NAME_MAX) : "";
    if (!id || !name || seen.has(id) || m.folders.some((x) => x.name.toLowerCase() === name.toLowerCase())) continue;
    seen.add(id);
    m.folders.push({ id, name });
  }
  for (const [pid, fid] of Object.entries(raw.assign && typeof raw.assign === "object" ? raw.assign : {}))
    if (typeof fid === "string" && seen.has(fid)) m.assign[pid] = fid;
  for (const [key, on] of Object.entries(raw.collapsed && typeof raw.collapsed === "object" ? raw.collapsed : {}))
    if (on === true && (key === "none" || seen.has(key))) m.collapsed[key] = true;
  m.hint = raw.hint !== false;
  m.recent = (Array.isArray(raw.recent) ? raw.recent : []).filter((x) => typeof x === "string").slice(0, RECENT_MAX);
  return m;
}

/** Saves the folders; throws when this device cannot store them (the caller shows why). */
export function writeModel(model, store = localStore()) {
  if (!store) throw new Error("no storage");
  store.setItem(FOLDERS_KEY, JSON.stringify(model));
  return model;
}

// ---------- folder rules ----------
/** Why `name` cannot be used for a folder (or "" when it can). `exceptId` is the folder being renamed. */
export function folderNameError(model, name, exceptId = "") {
  const text = String(name ?? "").replace(/[\r\n\t]+/g, " ").trim();
  if (!text) return L("Enter a folder name.");
  if (text.length > NAME_MAX) return fill(L("Use at most {n} characters for a folder name."), { n: NAME_MAX });
  const lower = text.toLowerCase();
  if (lower === L("No folder").toLowerCase() || lower === "no folder" ||
      model.folders.some((f) => f.id !== exceptId && f.name.toLowerCase() === lower))
    return fill(L("A folder named “{name}” already exists."), { name: text });
  return "";
}

let seq = 0;
const newId = () => "f" + Date.now().toString(36) + (++seq).toString(36) + Math.random().toString(36).slice(2, 6);

export function addFolder(model, name, id = newId()) {
  const error = folderNameError(model, name);
  if (error) return { error };
  const folder = { id, name: String(name).replace(/[\r\n\t]+/g, " ").trim() };
  return { model: { ...model, folders: [...model.folders, folder], hint: false }, folder };
}

export function renameFolder(model, id, name) {
  if (!model.folders.some((f) => f.id === id)) return { error: L("This folder no longer exists.") };
  const error = folderNameError(model, name, id);
  if (error) return { error };
  const text = String(name).replace(/[\r\n\t]+/g, " ").trim();
  return { model: { ...model, folders: model.folders.map((f) => (f.id === id ? { ...f, name: text } : f)) } };
}

/** Deletes a folder; its projects go back to No folder. Nothing on disk changes. */
export function deleteFolder(model, id) {
  const assign = Object.fromEntries(Object.entries(model.assign).filter(([, fid]) => fid !== id));
  const collapsed = { ...model.collapsed };
  delete collapsed[id];
  return { model: { ...model, folders: model.folders.filter((f) => f.id !== id), assign, collapsed } };
}

/** Moves a project into a folder ("" = No folder). */
export function moveProject(model, projectId, folderId = "") {
  if (folderId && !model.folders.some((f) => f.id === folderId)) return { error: L("This folder no longer exists.") };
  const assign = { ...model.assign };
  if (folderId) assign[projectId] = folderId;
  else delete assign[projectId];
  return { model: { ...model, assign } };
}

export const folderOf = (model, projectId) => model.folders.find((f) => f.id === model.assign[projectId]) || null;

/** Folders (by name) with their projects, then the projects in no folder. */
export function groupProjects(model, projects) {
  const folders = [...model.folders].sort((a, b) => order.compare(a.name, b.name) || a.id.localeCompare(b.id))
    .map((folder) => ({ folder, projects: projects.filter((p) => model.assign[p.id] === folder.id) }));
  const placed = new Set(folders.flatMap((g) => g.projects.map((p) => p.id)));
  return { folders, none: projects.filter((p) => !placed.has(p.id)) };
}

/** Remembers an opened project for the switcher's Recent order. */
export function touchRecent(model, projectId) {
  if (!projectId || model.recent[0] === projectId) return null;
  return { ...model, recent: [projectId, ...model.recent.filter((x) => x !== projectId)].slice(0, RECENT_MAX) };
}

// ---------- live status (the sources Home and the sidebar already use) ----------
/**
 * Per project: needs (open requests and questions for you), working (sessions whose signal is
 * working), the name of the one working session, last activity and a tone:
 * missing (folder gone from disk) > needs > working > idle.
 */
export function projectStatuses(data) {
  const { owner } = attentionItems(data);
  const attention = sessionAttention(owner);
  const out = new Map();
  for (const p of realProjects(data)) out.set(p.id, { needs: 0, working: 0, workingName: "", last: 0, missing: Boolean(p.missing), tone: "idle" });
  for (const item of owner) {
    if (item.row.status === "sending") continue;
    const row = out.get(item.project.id);
    if (row) row.needs++;
  }
  for (const x of data.sessions || []) {
    const row = out.get(x.workspaceId);
    if (!row) continue;
    row.last = Math.max(row.last, Number(x.updatedAt) || 0);
    if (effectiveSessionSignal(x, attention.get(x.id)).state === "working") { row.working++; row.workingName = row.working === 1 ? x.name : ""; }
  }
  for (const t of data.tasks || []) {
    const row = out.get(t.workspaceId);
    if (row) row.last = Math.max(row.last, Number(t.updatedAt) || Number(t.createdAt) || 0);
  }
  for (const row of out.values()) row.tone = row.missing ? "missing" : row.needs ? "needs" : row.working ? "working" : "idle";
  return out;
}

/** The status words for a project ("3 need you · 2 working", "Codex working", "idle"). */
export function statusWords(st) {
  if (!st) return "";
  const needs = st.needs ? fill(L(st.needs === 1 ? "{n} needs you" : "{n} need you"), { n: st.needs }) : "";
  const working = st.working ? (st.working === 1 && st.workingName ? fill(L("{name} working"), { name: st.workingName }) : fill(L("{n} working"), { n: st.working })) : "";
  return [needs, working].filter(Boolean).join(" · ") || L("idle");
}

// ---------- sidebar (frames 01-05) ----------
/** UI state that is not saved: the inline editors, the open confirm and a drag in progress. */
export const ui = { creating: false, renaming: "", draft: "", error: "", confirm: "", drag: null };

const dot = (tone) => `<i class="pf-dot" data-tone="${esc(tone)}" aria-hidden="true"></i>`;

function editor(kind, id) {
  const err = ui.error;
  return `<div class="pf-edit${err ? " is-error" : ""}${kind === "rename" ? "" : " is-new"}" data-edit="${esc(kind)}"${id ? ` data-id="${esc(id)}"` : ""}>` +
    `<span class="pf-caret" aria-hidden="true">${icon("right", 12)}</span><span class="sb-lead">${icon("folder", 16)}</span>` +
    `<input class="pf-input" data-focus="pf-name" type="text" maxlength="${NAME_MAX + 20}" autocomplete="off" spellcheck="false" value="${esc(ui.draft)}"` +
    ` aria-label="${esc(L(kind === "rename" ? "Folder name" : "New folder name"))}"${err ? ' aria-invalid="true" aria-describedby="pf-err"' : ""}>` +
    `<kbd>${esc(kind === "rename" ? "Esc" : "Enter")}</kbd></div>` +
    (err ? `<p class="pf-error" id="pf-err" role="alert">${esc(err)}</p>` : "");
}

function projectRow(s, p, st, inFolder) {
  const words = st.missing ? L("Folder missing") : statusWords(st);
  const mark = namedProject(s, [p.id]);
  const current = s.workspaceId === p.id && s.view !== "projects";
  const dragging = ui.drag?.id === p.id && ui.drag.active;
  return `<div class="pf-item${inFolder ? " pf-in" : ""}">` +
    `<button type="button" class="sb-row pf-project${current ? " current" : ""}${dragging ? " is-dragging" : ""}${st.missing ? " is-missing" : ""}" data-act="switch-workspace" data-id="${esc(p.id)}" data-project="${esc(p.id)}"` +
    ` title="${esc(p.name + " · " + words)}"${current ? ' aria-current="page"' : ""}>` +
    `<span class="sb-lead">${dot(st.tone)}</span><span class="sb-lbl">${esc(p.name)}<span class="sr-only"> · ${esc(words)}</span>${mark.after}</span>` +
    (st.needs || mark.meta ? `<span class="sb-trail">${st.needs ? `<span class="sb-count">${st.needs}</span>` : ""}${mark.meta}</span>` : "") + `</button>` +
    `<button type="button" class="sb-icon-btn pf-more" data-act="pf-project-menu" data-id="${esc(p.id)}" aria-haspopup="menu"` +
    ` title="${esc(L("More"))}" aria-label="${esc(fill(L("Actions for {name}"), { name: p.name }))}">${icon("dots", 15)}</button></div>`;
}

function folderRow(s, key, name, list, statuses, real) {
  const open = !s.__pfModel.collapsed[key];
  const drop = ui.drag?.active && ui.drag.over === key;
  // A closed folder answers for the projects it hides.
  const mark = namedProject(s, open ? [] : list.map((p) => p.id));
  const head = ui.renaming === key ? editor("rename", key) :
    `<div class="pf-item">` +
    `<button type="button" class="sb-row pf-folder${drop ? " is-drop" : ""}" data-act="pf-toggle" data-id="${esc(key)}" data-folder="${esc(key)}" aria-expanded="${open}"` +
    ` title="${esc(name)}"><span class="pf-caret" aria-hidden="true">${icon(open ? "down" : "right", 12)}</span><span class="sb-lead">${icon("folder", 16)}</span>` +
    `<span class="sb-lbl">${esc(name)}${mark.after}</span><span class="sb-trail"><span class="sb-count">${list.length || ""}</span>${mark.meta}</span></button>` +
    (real ? `<button type="button" class="sb-icon-btn pf-more" data-act="pf-folder-menu" data-id="${esc(key)}" aria-haspopup="menu" title="${esc(L("More"))}"` +
      ` aria-label="${esc(fill(L("Actions for folder {name}"), { name }))}">${icon("dots", 15)}</button>` : "") + `</div>`;
  const tip = drop ? `<div class="pf-drop-tip" role="status">${esc(fill(L(key === "none" ? "Move to No folder" : "Move to {name}"), { name }))}</div>` : "";
  return `<div class="pf-group${drop ? " is-drop" : ""}" data-group="${esc(key)}">${head}${tip}` +
    (open ? list.map((p) => projectRow(s, p, statuses.get(p.id), true)).join("") : "") + `</div>`;
}

/**
 * The PROJECTS section (#rail-projects). `model` comes from readModel(); the caller paints it on
 * every app paint. Empty when there is no real project.
 */
export function projectsSection(s, model = readModel()) {
  const projects = realProjects(s.data || { workspaces: [] });
  if (!projects.length) return "";
  const statuses = projectStatuses(s.data);
  const view = { ...s, __pfModel: model };
  const head = `<div class="sb-label pf-label"><span>${esc(L("Projects"))}</span>` +
    `<button type="button" class="sb-icon-btn" data-act="pf-new-folder" title="${esc(L("New folder"))}" aria-label="${esc(L("New folder"))}">${icon("folder-plus", 15)}</button>` +
    `<button type="button" class="sb-icon-btn" data-act="pf-switcher" title="${esc(L("Switch project") + " · Ctrl P")}" aria-label="${esc(L("Switch project"))}" aria-keyshortcuts="Control+P">${icon("search", 15)}</button></div>`;
  const create = ui.creating ? editor("new") : "";
  if (!model.folders.length) {
    const hint = model.hint && !ui.creating
      ? `<div class="pf-hint"><button type="button" class="sb-icon-btn pf-hint-x" data-act="pf-hint-dismiss" title="${esc(L("Dismiss"))}" aria-label="${esc(L("Dismiss"))}">${icon("x", 13)}</button>` +
        `<strong>${esc(L("Group projects into folders"))}</strong><p>${esc(L("Make a folder, then drag projects in. Folders are only on this device."))}</p>` +
        `<button type="button" class="pf-hint-btn" data-act="pf-new-folder">${icon("folder-plus", 14)}<span>${esc(L("New folder"))}</span></button></div>` : "";
    return head + create + hint + projects.map((p) => projectRow(s, p, statuses.get(p.id), false)).join("");
  }
  const { folders, none } = groupProjects(model, projects);
  return head + create + folders.map(({ folder, projects: list }) => folderRow(view, folder.id, folder.name, list, statuses, true)).join("") +
    folderRow(view, "none", L("No folder"), none, statuses, false);
}

// ---------- menus (place-menu.js resolvers; items are [data-act] buttons) ----------
/** Right-click / ⋯ menus for folder and project rows in the PROJECTS section. */
export function folderMenuResolvers(state, { mac = false } = {}) {
  const th = () => state.settings?.language === "th";
  return [
    { match: "#rail-projects .pf-folder[data-folder]", build: (el) => {
      const model = readModel(), id = el.dataset.folder;
      const folder = model.folders.find((f) => f.id === id);
      const all = Object.keys(model.collapsed).length >= model.folders.length + 1;
      if (!folder) return { head: L("No folder"), items: [
        { label: L(all ? "Expand all folders" : "Collapse all folders"), act: "pf-collapse-all", glyph: "stack" },
        { label: L("New folder"), act: "pf-new-folder", glyph: "folder-plus" },
      ] };
      const n = Object.values(model.assign).filter((x) => x === id).length;
      return { head: folder.name, sub: fill(L(n === 1 ? "{n} project · on this device" : "{n} projects · on this device"), { n }), items: [
        { label: L("Rename folder") + "  (F2)", act: "pf-rename", id, glyph: "pencil" },
        { label: L("New folder"), act: "pf-new-folder", glyph: "folder-plus" },
        { label: L(all ? "Expand all folders" : "Collapse all folders"), act: "pf-collapse-all", glyph: "stack" },
        "sep",
        { label: L("Delete folder…"), act: "pf-delete", id, glyph: "trash", danger: true },
      ] };
    } },
    { match: "#rail-projects .pf-project[data-project]", build: (el) => {
      const p = (state.data?.workspaces || []).find((w) => w.id === el.dataset.project);
      if (!p) return null;
      const model = readModel(), at = folderOf(model, p.id);
      const base = projectMenuItems(p, { th: th(), mac });
      const moves = [...model.folders].sort((a, b) => order.compare(a.name, b.name)).filter((f) => f.id !== at?.id)
        .map((f) => ({ label: fill(L("Move to {name}"), { name: f.name }), act: "pf-move", id: p.id, data: { folder: f.id }, glyph: "folder" }));
      if (at) moves.push({ label: L("Move to No folder"), act: "pf-move", id: p.id, data: { folder: "" }, glyph: "corner" });
      if (!model.folders.length) moves.push({ label: L("New folder…"), act: "pf-new-folder", glyph: "folder-plus" });
      return { head: p.name, sub: at ? at.name : L("No folder"), items: [base[0], base[1], "sep", ...moves, "sep", ...base.slice(3)] };
    } },
  ];
}

// ---------- behaviour ----------
/**
 * Wires the section: actions, inline editors, F2, the delete confirm and pointer drag.
 * ctx: { state, paint(), run({act,id,...}), announce(text, error, ms, action), openSwitcher(opener) }
 */
export function installProjectFolders(ctx) {
  const root = () => document.getElementById("rail-projects");
  const save = (model) => { writeModel(model); ctx.paint(); return true; };
  const focusSoon = (sel) => setTimeout(() => {
    const el = root()?.querySelector(sel);
    if (!el) return;
    el.focus({ preventScroll: true });
    if (el.matches("input")) el.select();
  }, 0);
  const projectName = (id) => (ctx.state.data?.workspaces || []).find((w) => w.id === id)?.name || "";

  function startCreate() {
    Object.assign(ui, { creating: true, renaming: "", draft: "", error: "" });
    ctx.paint();
    focusSoon(".pf-edit.is-new .pf-input");
  }
  function startRename(id) {
    const f = readModel().folders.find((x) => x.id === id);
    if (!f) return;
    Object.assign(ui, { creating: false, renaming: id, draft: f.name, error: "" });
    ctx.paint();
    focusSoon(".pf-edit .pf-input");
  }
  function endEdit(focusKey) {
    Object.assign(ui, { creating: false, renaming: "", draft: "", error: "" });
    ctx.paint();
    if (focusKey) focusSoon(`.pf-folder[data-folder="${CSS.escape(focusKey)}"]`);
  }
  function commitEdit() {
    const model = readModel();
    const res = ui.renaming ? renameFolder(model, ui.renaming, ui.draft) : addFolder(model, ui.draft);
    if (res.error) { ui.error = res.error; ctx.paint(); focusSoon(".pf-edit .pf-input"); return; }
    const key = ui.renaming || res.folder.id;
    try { writeModel(res.model); } catch { ui.error = L("Folders could not be saved on this device."); ctx.paint(); return; }
    ctx.announce(ui.renaming ? L("Folder renamed.") : fill(L("Folder “{name}” added."), { name: res.folder.name }));
    endEdit(key);
  }
  function move(projectId, folderId, focus = true) {
    const name = projectName(projectId);
    const p = (ctx.state.data?.workspaces || []).find((w) => w.id === projectId);
    // Frame 05: a project whose folder is gone from disk is fixed first (Locate…), then sorted.
    if (p?.missing) {
      ctx.announce(fill(L("Couldn't move {name}: its folder is missing on disk."), { name }), true, 9000, { act: "pf-locate", id: projectId, label: L("Locate…") });
      return false;
    }
    const res = moveProject(readModel(), projectId, folderId);
    if (res.error) { ctx.announce(fill(L("Couldn't move {name}:"), { name }) + " " + res.error, true); return false; }
    try { writeModel(res.model); } catch {
      ctx.announce(fill(L("Couldn't move {name}:"), { name }) + " " + L("folders could not be saved on this device."), true);
      return false;
    }
    const to = folderOf(res.model, projectId);
    ctx.announce(fill(L("Moved {name} to {folder}."), { name, folder: to ? to.name : L("No folder") }));
    ctx.paint();
    if (focus) focusSoon(`.pf-project[data-project="${CSS.escape(projectId)}"]`);
    return true;
  }

  // ----- delete confirm (frame 05): a small popover anchored to the folder -----
  let pop = null;
  function closeConfirm(restore = true) {
    if (!pop) return;
    const id = ui.confirm;
    pop.remove();
    pop = null;
    ui.confirm = "";
    if (restore) focusSoon(`.pf-folder[data-folder="${CSS.escape(id)}"]`);
  }
  function confirmDelete(id) {
    closeConfirm(false);
    const model = readModel(), folder = model.folders.find((f) => f.id === id);
    const row = root()?.querySelector(`.pf-folder[data-folder="${CSS.escape(id)}"]`);
    if (!folder || !row) return;
    ui.confirm = id;
    const n = Object.values(model.assign).filter((x) => x === id).length;
    pop = document.createElement("div");
    pop.className = "pf-pop";
    pop.setAttribute("role", "alertdialog");
    pop.setAttribute("aria-modal", "false");
    pop.setAttribute("aria-labelledby", "pf-pop-title");
    pop.setAttribute("aria-describedby", "pf-pop-body");
    pop.innerHTML = `<h3 id="pf-pop-title">${esc(fill(L("Delete folder “{name}”?"), { name: folder.name }))}</h3>` +
      `<p id="pf-pop-body">${esc(n ? fill(L(n === 1 ? "Its project goes back to No folder. Nothing on disk is deleted." : "Its {n} projects go back to No folder. Nothing on disk is deleted."), { n })
        : L("It is empty. Nothing on disk is deleted."))}</p>` +
      `<div class="pf-pop-foot"><button type="button" class="button compact" data-act="pf-delete-cancel">${esc(L("Cancel"))}</button>` +
      `<button type="button" class="button compact danger" data-act="pf-delete-yes" data-id="${esc(id)}">${esc(L("Delete folder"))}</button></div>`;
    document.body.append(pop);
    const r = row.getBoundingClientRect(), box = pop.getBoundingClientRect();
    pop.style.left = Math.min(r.right + 8, innerWidth - box.width - 8) + "px";
    pop.style.top = Math.max(8, Math.min(r.top, innerHeight - box.height - 8)) + "px";
    pop.querySelector('[data-act="pf-delete-cancel"]').focus({ preventScroll: true });
  }
  document.addEventListener("pointerdown", (e) => { if (pop && !pop.contains(e.target)) closeConfirm(false); }, true);
  document.addEventListener("keydown", (e) => {
    if (!pop) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeConfirm(); }
    else if (e.key === "Tab") {
      const items = [...pop.querySelectorAll("button")];
      const at = items.indexOf(document.activeElement);
      e.preventDefault();
      items[(at + (e.shiftKey ? items.length - 1 : 1)) % items.length].focus();
    }
  }, true);

  // ----- actions (capture: handled here, never by the app's act()) -----
  const openMenu = (row, button) => {
    const r = button.getBoundingClientRect();
    row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom + 4 }));
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act^="pf-"]');
    if (!b) return;
    const act = b.dataset.act, id = b.dataset.id || "";
    e.preventDefault();
    e.stopPropagation();
    if (act === "pf-new-folder") startCreate();
    else if (act === "pf-switcher") ctx.openSwitcher(b);
    else if (act === "pf-hint-dismiss") { const m = readModel(); m.hint = false; try { save(m); } catch {} focusSoon('[data-act="pf-new-folder"]'); }
    else if (act === "pf-toggle") {
      const m = readModel();
      if (m.collapsed[id]) delete m.collapsed[id]; else m.collapsed[id] = true;
      try { save(m); } catch {}
    } else if (act === "pf-collapse-all") {
      const m = readModel();
      const all = Object.keys(m.collapsed).length >= m.folders.length + 1;
      m.collapsed = all ? {} : Object.fromEntries([...m.folders.map((f) => f.id), "none"].map((k) => [k, true]));
      try { save(m); } catch {}
    } else if (act === "pf-rename") startRename(id);
    else if (act === "pf-delete") setTimeout(() => confirmDelete(id), 0);
    else if (act === "pf-delete-cancel") closeConfirm();
    else if (act === "pf-delete-yes") {
      const m = readModel(), name = m.folders.find((f) => f.id === id)?.name || "";
      closeConfirm(false);
      try { save(deleteFolder(m, id).model); ctx.announce(fill(L("Folder “{name}” deleted. Its projects are in No folder."), { name })); }
      catch { ctx.announce(L("Folders could not be saved on this device."), true); }
      focusSoon(".pf-label [data-act=\"pf-new-folder\"]");
    } else if (act === "pf-move") move(id, b.dataset.folder || "");
    else if (act === "pf-locate") ctx.run({ act: "attach-project", id });
    else if (act === "pf-folder-menu") openMenu(root()?.querySelector(`.pf-folder[data-folder="${CSS.escape(id)}"]`), b);
    else if (act === "pf-project-menu") openMenu(root()?.querySelector(`.pf-project[data-project="${CSS.escape(id)}"]`), b);
  }, true);

  // ----- inline editor keys and typing -----
  document.addEventListener("input", (e) => {
    if (!e.target.matches?.("#rail-projects .pf-input")) return;
    ui.draft = e.target.value;
    if (ui.error) {
      // The reason stays until the name is fixed; it goes as soon as the name is usable.
      const model = readModel();
      // The repaint keeps focus and the caret (the field is restored by its data-focus key).
      if (!folderNameError(model, ui.draft, ui.renaming)) { ui.error = ""; ctx.paint(); }
    }
  });
  document.addEventListener("keydown", (e) => {
    const t = e.target;
    if (t.matches?.("#rail-projects .pf-input")) {
      if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); commitEdit(); }
      else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endEdit(ui.renaming); }
      return;
    }
    const folder = t.closest?.("#rail-projects .pf-folder[data-folder]");
    if (folder && folder.dataset.folder !== "none" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      if (e.key === "F2") { e.preventDefault(); startRename(folder.dataset.folder); }
      else if (e.key === "Delete") { e.preventDefault(); confirmDelete(folder.dataset.folder); }
    }
    if (ui.drag?.active && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); endDrag(false); }
  }, true);
  document.addEventListener("focusout", (e) => {
    if (!e.target.matches?.("#rail-projects .pf-input")) return;
    // Leaving an untouched or empty field cancels; a name with an error waits to be fixed.
    setTimeout(() => {
      if (root()?.contains(document.activeElement) && document.activeElement.matches(".pf-input")) return;
      if (!ui.creating && !ui.renaming) return;
      const before = ui.renaming ? readModel().folders.find((f) => f.id === ui.renaming)?.name : "";
      if (!ui.draft.trim() || ui.draft === before) endEdit("");
      else if (!folderNameError(readModel(), ui.draft, ui.renaming)) commitEdit();
    }, 120);
  });

  // ----- pointer drag (frame 03): the target folder gets the coral ring and a tip -----
  let ghost = null, swallowClick = false;
  function groupAt(x, y) {
    const el = document.elementFromPoint(x, y)?.closest?.("#rail-projects .pf-group[data-group]");
    return el ? el.dataset.group : "";
  }
  function endDrag(drop) {
    const d = ui.drag;
    ui.drag = null;
    ghost?.remove();
    ghost = null;
    document.body.classList.remove("pf-dragging");
    if (!d?.active) return;
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 0);
    if (drop && d.over) {
      const model = readModel();
      const target = d.over === "none" ? "" : d.over;
      if ((model.assign[d.id] || "") !== target) { move(d.id, target, false); return; }
    }
    ctx.paint();
  }
  document.addEventListener("pointerdown", (e) => {
    const row = e.button === 0 && e.target.closest?.("#rail-projects .pf-project[data-project]");
    if (!row || ui.renaming || ui.creating) return;
    ui.drag = { id: row.dataset.project, start: { x: e.clientX, y: e.clientY }, active: false, over: "" };
  });
  document.addEventListener("pointermove", (e) => {
    const d = ui.drag;
    if (!d) return;
    if (!d.active) {
      if (!passedThreshold(d.start, { x: e.clientX, y: e.clientY })) return;
      d.active = true;
      ghost = document.createElement("div");
      ghost.className = "pf-ghost";
      ghost.setAttribute("aria-hidden", "true");
      ghost.innerHTML = dot("idle") + `<span>${esc(projectName(d.id))}</span>`;
      document.body.append(ghost);
      document.body.classList.add("pf-dragging");
    }
    ghost.style.left = e.clientX + 10 + "px";
    ghost.style.top = e.clientY - 12 + "px";
    const over = groupAt(e.clientX, e.clientY);
    if (over !== d.over || !root()?.querySelector(".pf-project.is-dragging")) { d.over = over; ctx.paint(); }
  });
  document.addEventListener("pointerup", (e) => { if (ui.drag) endDrag(e.type === "pointerup"); });
  document.addEventListener("pointercancel", () => { if (ui.drag) endDrag(false); });
  document.addEventListener("click", (e) => {
    if (swallowClick && e.target.closest?.("#rail-projects")) { e.preventDefault(); e.stopPropagation(); swallowClick = false; }
  }, true);

  return {
    /** Paints the section; also remembers the open project for the switcher's Recent order. */
    html(state) {
      let model = readModel();
      const w = state.workspaceId && (state.data?.workspaces || []).find((x) => x.id === state.workspaceId && !x.sample);
      const next = w && state.view !== "projects" ? touchRecent(model, w.id) : null;
      if (next) { try { writeModel(next); model = next; } catch {} }
      return projectsSection(state, model);
    },
    move,
  };
}
