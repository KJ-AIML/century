// Batch 1 S3 · Ctrl+P project switcher (design: designs/batch-1/folders-switcher, frames 06-08).
// Ctrl+K stays the global search (search-palette.js); Ctrl+P only jumps between Local projects.
// Same chrome as the Ctrl+K palette: 600 px, 64 px from the top, a 44 px input row, scope-style
// filter chips, group headers, 32 px rows and a key footer.
//   - rows: recent first (the open project, then the ones opened on this device, then by activity),
//     each with its folder and live status (needs you / working / idle)
//   - filters: status chips and a Folder select (the shared Select from select-menu.js)
//   - search: name, folder and path; a project whose folder is gone shows Locate… instead of Open
//   - no match: what was searched, the filters, then New project "<text>"… (Enter) and Clear (Esc)
//   - keys: ↑/↓ move, Enter opens, Tab goes to the filters, Esc closes; focus returns to the opener
// Safety: every name, folder and path goes through esc() / highlight().
import { esc, icon } from "./visuals.js";
import { L } from "./chat-th.js";
import { realProjects } from "./portfolio.js";
import { fuzzy, highlight } from "./search-palette.js";
import { stamp } from "./dates.js";
import { folderOf, projectStatuses, readModel, statusWords } from "./project-folders.js";

const fill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ""));
export const STATUS = [["all", "All"], ["needs", "Needs you"], ["working", "Working"], ["idle", "Idle"]];

/** Fresh switcher state. */
export const switcherState = () => ({ q: "", status: "all", folder: "any", sel: 0 });

/**
 * Rows for the switcher: { project, status, folder, score, current }. Ordered: the open project,
 * the ones opened recently on this device, then by last activity, then by name; a query ranks by
 * match first. Returns { rows, total, counts } (counts per status over every project).
 */
export function switcherRows(s, model, d, statuses = projectStatuses(s.data)) {
  const projects = realProjects(s.data);
  const recent = new Map(model.recent.map((id, i) => [id, i]));
  const q = String(d.q || "").trim();
  const counts = { all: projects.length, needs: 0, working: 0, idle: 0 };
  const all = projects.map((p) => {
    const st = statuses.get(p.id);
    const kind = st.needs ? "needs" : st.working ? "working" : "idle";
    counts[kind]++;
    return { project: p, status: st, kind, folder: folderOf(model, p.id), current: s.workspaceId === p.id && s.view !== "projects" };
  });
  const rows = all.filter((r) => {
    if (d.status !== "all" && r.kind !== d.status) return false;
    if (d.folder === "none" && r.folder) return false;
    if (d.folder !== "any" && d.folder !== "none" && r.folder?.id !== d.folder) return false;
    if (!q) return true;
    const name = fuzzy(q, r.project.name);
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hay = [r.project.name, r.folder?.name || "", r.project.path || ""].join(" ").toLowerCase();
    r.score = name ?? (words.every((w) => hay.includes(w)) ? 0 : null);
    return r.score !== null;
  });
  const rank = (r) => (r.current ? -1 : recent.has(r.project.id) ? recent.get(r.project.id) : 1000);
  rows.sort((a, b) => (q ? (b.score || 0) - (a.score || 0) : 0) || rank(a) - rank(b) || (b.status.last - a.status.last) ||
    a.project.name.localeCompare(b.project.name));
  return { rows, total: projects.length, counts };
}

const dot = (tone) => `<i class="pf-dot" data-tone="${esc(tone)}" aria-hidden="true"></i>`;

function rowHtml(r, i, sel, q) {
  const st = r.status, missing = st.missing;
  const sub = [r.folder ? r.folder.name : L("No folder"), missing ? r.project.path : "", r.current ? L("current") : ""].filter(Boolean).join(" · ");
  const meta = missing ? `<span class="psw-meta is-error">${esc(L("Folder missing"))} · <u>${esc(L("Locate…"))}</u></span>`
    : `<span class="psw-meta">${esc(statusWords(st))}${st.needs || st.working || !st.last ? "" : " · " + esc(stamp(st.last))}</span>`;
  return `<button type="button" role="option" id="psw-opt-${i}" class="pal-row psw-row${i === sel ? " is-sel" : ""}${missing ? " is-missing" : ""}" aria-selected="${i === sel}"` +
    ` data-act="psw-go" data-idx="${i}" data-id="${esc(r.project.id)}" tabindex="-1">${dot(st.tone)}` +
    `<span class="psw-name">${highlight(r.project.name, q)}</span><span class="psw-sub">${esc(sub)}</span>${meta}</button>`;
}

/** The result list (rows, or the no-match block with Create and Clear). */
export function resultsHtml(s, model, d, list) {
  const q = String(d.q || "").trim();
  if (!list.rows.length) {
    const folder = d.folder === "any" ? L("any") : d.folder === "none" ? L("No folder") : model.folders.find((f) => f.id === d.folder)?.name || L("any");
    const status = L(STATUS.find(([id]) => id === d.status)?.[1] || "All");
    const actions = [
      q ? { act: "psw-create", glyph: "plus", label: fill(L("New project “{name}”…"), { name: q }), key: "Enter" } : null,
      { act: "psw-clear", glyph: "x", label: L("Clear search and filters"), key: "Esc" },
    ].filter(Boolean);
    return `<div class="psw-empty">${icon("search", 15)}<p><strong>${esc(q ? fill(L("No projects match “{q}”"), { q }) : L("No projects match these filters"))}</strong>` +
      `${esc(fill(L("Filters: {status} · Folder: {folder}. Try fewer letters or clear the filters."), { status, folder }))}</p></div>` +
      actions.map((a, i) => `<button type="button" role="option" id="psw-opt-${i}" class="pal-row psw-action${i === d.sel ? " is-sel" : ""}" aria-selected="${i === d.sel}" data-act="${a.act}" data-idx="${i}" tabindex="-1">` +
        `<span class="pal-lead" aria-hidden="true">${icon(a.glyph, 14)}</span><span class="psw-name">${esc(a.label)}</span><kbd>${esc(a.key)}</kbd></button>`).join("");
  }
  return `<div class="pal-group" role="presentation"><h3>${esc(L(q ? "Matches" : "Recent"))}</h3></div>` +
    list.rows.map((r, i) => rowHtml(r, i, d.sel, q)).join("");
}

/** Status chips and the Folder select. */
export function filtersHtml(model, d, counts) {
  const tone = { needs: "needs", working: "working", idle: "idle" };
  return STATUS.map(([id, label]) => `<button type="button" class="pal-scope psw-chip${d.status === id ? " is-on" : ""}" role="radio" aria-checked="${d.status === id}" data-act="psw-status" data-id="${id}">` +
      (tone[id] ? dot(tone[id]) : "") + `<span>${esc(L(label))}${id === "all" ? "" : " · " + counts[id]}</span></button>`).join("") +
    `<select class="psw-folder" aria-label="${esc(L("Folder"))}" data-act="psw-folder">` +
    `<option value="any"${d.folder === "any" ? " selected" : ""}>${esc(L("Folder: any"))}</option>` +
    model.folders.map((f) => `<option value="${esc(f.id)}"${d.folder === f.id ? " selected" : ""}>${esc(L("Folder") + ": " + f.name)}</option>`).join("") +
    `<option value="none"${d.folder === "none" ? " selected" : ""}>${esc(L("Folder") + ": " + L("No folder"))}</option></select>`;
}

/** Static shell: typing never rebuilds the input. */
export function switcherShell() {
  return `<div class="pal psw" data-dialog="switcher"><h2 id="psw-title" class="sr-only">${esc(L("Switch project"))}</h2>` +
    `<div class="pal-input psw-input">${icon("search")}<input id="psw-box" role="combobox" aria-expanded="true" aria-controls="psw-results" aria-autocomplete="list"` +
    ` aria-label="${esc(L("Switch project"))}" placeholder="${esc(L("Switch project…"))}" autocomplete="off" spellcheck="false">` +
    `<span id="psw-count" class="psw-count" aria-live="polite"></span><kbd class="pal-esc">Esc</kbd></div>` +
    `<div id="psw-filters" class="pal-scopes psw-filters" role="radiogroup" aria-label="${esc(L("Filter projects"))}"></div>` +
    `<div id="psw-results" class="pal-results" role="listbox" aria-label="${esc(L("Projects"))}"></div>` +
    `<div class="pal-foot" aria-hidden="true"><span><kbd>↑</kbd><kbd>↓</kbd> ${esc(L("select"))}</span><span><kbd>Enter</kbd> ${esc(L("open"))}</span>` +
    `<span><kbd>Tab</kbd> ${esc(L("filters"))}</span><span><kbd>Esc</kbd> ${esc(L("close"))}</span><span id="psw-of" class="psw-of"></span></div></div>`;
}

/**
 * Installs the dialog. ctx: { state, run({act,id}), announce(text) }. Returns { open(opener), close(),
 * refresh(), isOpen() }.
 */
export function installSwitcher(ctx) {
  let dlg = null, d = null, opener = null, list = { rows: [], total: 0, counts: {} };
  const $ = (id) => dlg?.querySelector("#" + id);
  const empty = () => !list.rows.length;

  function paint({ filters = true } = {}) {
    if (!dlg?.open) return;
    const model = readModel();
    list = switcherRows(ctx.state, model, d);
    const n = empty() ? (d.q.trim() ? 2 : 1) : list.rows.length;
    d.sel = Math.max(0, Math.min(d.sel, n - 1));
    if (filters) {
      const box = $("psw-filters"), had = box.contains(document.activeElement) ? document.activeElement : null;
      const key = had && (had.dataset.id || (had.matches("select") ? "select" : ""));
      box.innerHTML = filtersHtml(model, d, list.counts);
      if (key) (key === "select" ? box.querySelector("select") : box.querySelector(`[data-id="${CSS.escape(key)}"]`))?.focus({ preventScroll: true });
    }
    $("psw-results").innerHTML = resultsHtml(ctx.state, model, d, list);
    const q = d.q.trim(), m = list.rows.length;
    $("psw-count").textContent = q ? fill(L(m === 1 ? "{n} match" : "{n} matches"), { n: m }) : fill(L(list.total === 1 ? "{n} project" : "{n} projects"), { n: list.total });
    $("psw-of").textContent = fill(L("{n} of {total}"), { n: m, total: list.total });
    const input = $("psw-box");
    const opt = $("psw-opt-" + d.sel);
    if (opt) { input.setAttribute("aria-activedescendant", opt.id); opt.scrollIntoView({ block: "nearest" }); }
    else input.removeAttribute("aria-activedescendant");
  }

  function build() {
    dlg = document.createElement("dialog");
    dlg.id = "switcher";
    dlg.className = "psw-dialog";
    dlg.setAttribute("aria-labelledby", "psw-title");
    dlg.innerHTML = switcherShell();
    document.body.append(dlg);
    dlg.addEventListener("cancel", (e) => { e.preventDefault(); escape(); });
    dlg.addEventListener("close", () => {
      const back = opener;
      opener = null;
      setTimeout(() => {
        const target = back?.isConnected ? back : document.querySelector('#rail-projects [data-act="pf-switcher"]');
        if (!document.activeElement || document.activeElement === document.body) target?.focus({ preventScroll: true });
      }, 0);
    });
    dlg.addEventListener("click", (e) => {
      if (e.target === dlg) { close(); return; }
      const b = e.target.closest("[data-act]");
      if (!b || !dlg.contains(b)) return;
      e.preventDefault();
      e.stopPropagation();
      const act = b.dataset.act;
      if (act === "psw-go") choose(Number(b.dataset.idx));
      else if (act === "psw-status") { d.status = b.dataset.id; d.sel = 0; paint(); }
      else if (act === "psw-create") create();
      else if (act === "psw-clear") clear();
    });
    dlg.addEventListener("change", (e) => {
      if (!e.target.matches("select.psw-folder")) return;
      d.folder = e.target.value;
      d.sel = 0;
      paint();
    });
    dlg.addEventListener("input", (e) => {
      if (e.target.id !== "psw-box") return;
      d.q = e.target.value;
      d.sel = 0;
      paint({ filters: false });
    });
    dlg.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key.toLowerCase() === "p" || e.code === "KeyP")) { e.preventDefault(); e.stopPropagation(); close(); return; }
      const inInput = e.target.id === "psw-box";
      const n = empty() ? dlg.querySelectorAll(".psw-action").length : list.rows.length;
      if (inInput && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        if (n) { d.sel = (d.sel + (e.key === "ArrowDown" ? 1 : n - 1)) % n; paint({ filters: false }); }
        return;
      }
      if (inInput && e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        if (empty()) { const a = dlg.querySelectorAll(".psw-action")[d.sel]; if (a?.dataset.act === "psw-create") create(); else if (a) clear(); }
        else choose(d.sel);
        return;
      }
      if (e.key === "Tab" && !e.ctrlKey && !e.altKey && !e.metaKey) {
        // Tab goes to the filters and back to the search box; focus never leaves the switcher.
        const stops = [$("psw-box"), ...dlg.querySelectorAll(".psw-chip, select.psw-folder")];
        const at = stops.indexOf(e.target);
        e.preventDefault();
        stops[(at + (e.shiftKey ? stops.length - 1 : 1) + stops.length) % stops.length]?.focus();
      }
    });
  }

  function open(from) {
    if (!dlg) build();
    if (dlg.open) { $("psw-box").focus(); return; }
    opener = from && from !== document.body ? from : document.activeElement;
    d = switcherState();
    $("psw-box").value = "";
    dlg.showModal();
    paint();
    $("psw-box").focus();
  }
  function close() { if (dlg?.open) dlg.close(); }
  function clear() {
    Object.assign(d, switcherState());
    $("psw-box").value = "";
    paint();
    $("psw-box").focus();
  }
  // Esc: in the no-match state it clears (frame 08); otherwise it closes.
  function escape() {
    if (empty() && (d.q.trim() || d.status !== "all" || d.folder !== "any")) clear();
    else close();
  }
  function choose(i) {
    const r = list.rows[i];
    if (!r) return;
    opener = null;
    close();
    if (r.status.missing) ctx.run({ act: "attach-project", id: r.project.id });
    else ctx.run({ act: "switch-workspace", id: r.project.id });
  }
  function create() {
    const name = d.q.trim();
    opener = null;
    close();
    ctx.run({ act: "new-project" }).then?.(() => {
      const input = document.querySelector('#modal form[data-form="project"] input[name="name"]');
      if (input && name) { input.value = name; input.select(); }
    });
  }
  // A live refresh keeps an open Folder menu (its <select> is not rebuilt).
  return { open, close, refresh: () => paint({ filters: !dlg?.querySelector(".sm-menu") }), isOpen: () => Boolean(dlg?.open) };
}
