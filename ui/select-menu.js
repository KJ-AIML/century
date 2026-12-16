// One Select for the whole app (Batch 1 · controls, frames 01-03). Every native <select> keeps its
// look as the closed field and stays the source of truth (forms, `.value`, `required`, change and
// input handlers keep working), but its OS list never opens: a click or key opens Century's own menu.
//   - search box and "N of M" count only above SEARCH_AT options (or where the caller takes free text)
//   - <optgroup> labels become group headers; the current value has a check; option data-hint shows right
//   - keys: ↑/↓, Home/End, Enter, Esc, Tab; type to filter (search) or jump (type-ahead, short lists)
//   - ARIA: the <select> is the combobox (aria-expanded / aria-controls / aria-activedescendant), the
//     menu a listbox of options; focus goes back to the <select> when the menu closes
//   - caller states on the <select>: data-menu-state="loading|error" with data-menu-loading,
//     data-menu-error-title, data-menu-error and data-menu-retry/-retry-id (a [data-act] button);
//     data-free-text="model id" offers 'Use "<text>" as a model id' when nothing matches
// Opt out with data-native-select (also skipped: multiple / size > 1).
// The pure parts (rows, filter, keys, HTML) take no DOM so tests/controls.mjs runs them in Node.
import { esc, icon } from "./visuals.js";
import * as sk from "./skeleton.js";
import { chatTh } from "./chat-th.js";

export const SEARCH_AT = 10;
const T = (en, th) => (chatTh() ? th : en);

/** Search (and its count) only for lists longer than SEARCH_AT, or where free text is allowed. */
export const showsSearch = (total, freeText = "") => total > SEARCH_AT || !!freeText;

/** A <select> (or anything with .options) as plain rows: {value, label, hint, group, disabled}. */
export function readOptions(select) {
  return [...(select?.options || [])].map((o) => ({
    value: o.value,
    label: o.label || o.textContent || o.value,
    hint: o.dataset?.hint || "",
    group: o.parentElement?.tagName === "OPTGROUP" ? o.parentElement.label || "" : "",
    disabled: !!(o.disabled || o.parentElement?.disabled),
  }));
}

/** Rows whose label or value contains every word of the query (case-insensitive). */
export function filterRows(rows, query = "") {
  const words = String(query).toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!words.length) return rows;
  return rows.filter((r) => {
    const hay = (r.label + " " + r.value + " " + r.hint).toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

const enabled = (rows) => rows.map((r, i) => (r.disabled ? -1 : i)).filter((i) => i >= 0);

/** The row a menu highlights first: the current value if visible, else the first enabled row. */
export function startIndex(rows, value) {
  const at = rows.findIndex((r) => r.value === value && !r.disabled);
  return at >= 0 ? at : enabled(rows)[0] ?? -1;
}

/** First enabled row whose label starts with `text` (type-ahead), searching after `from` and wrapping. */
export function typeahead(rows, text, from = -1) {
  const t = String(text).toLowerCase();
  if (!t) return -1;
  const order = rows.map((_, i) => (from + 1 + i) % rows.length);
  return order.find((i) => !rows[i].disabled && rows[i].label.toLowerCase().startsWith(t)) ?? -1;
}

/**
 * One key in an open menu. m = {rows (visible), active, query, freeText}.
 * Returns {active, action}: "move" | "choose" (rows[active]) | "use" (free text) | "close" | "tab" | null.
 */
export function menuKey(m, key) {
  const on = enabled(m.rows), pos = on.indexOf(m.active);
  const useRow = !m.rows.length && !!m.freeText && !!String(m.query || "").trim();
  switch (key) {
    case "ArrowDown": return { active: on.length ? on[pos < 0 ? 0 : Math.min(pos + 1, on.length - 1)] : -1, action: "move" };
    case "ArrowUp": return { active: on.length ? on[pos < 0 ? on.length - 1 : Math.max(pos - 1, 0)] : -1, action: "move" };
    case "Home": return { active: on[0] ?? -1, action: "move" };
    case "End": return { active: on.at(-1) ?? -1, action: "move" };
    case "PageDown": return { active: on.length ? on[Math.min(Math.max(pos, 0) + 8, on.length - 1)] : -1, action: "move" };
    case "PageUp": return { active: on.length ? on[Math.max(pos - 8, 0)] : -1, action: "move" };
    case "Enter":
      if (useRow) return { active: m.active, action: "use" };
      return { active: m.active, action: on.includes(m.active) ? "choose" : null };
    case "Escape": return { active: m.active, action: "close" };
    case "Tab": return { active: m.active, action: "tab" };
    default: return { active: m.active, action: null };
  }
}

/**
 * The menu's inner HTML. m = {id, label, rows (visible), total, value, active, query, search,
 * state, loading, errorTitle, error, retry, retryId, freeText, placeholder}.
 */
export function menuHtml(m) {
  const id = m.id, oid = (i) => id + "-o" + i;
  const q = String(m.query || "").trim();
  const search = m.search
    ? `<div class="sm-search">${icon("search", 13)}<input type="text" class="sm-q" role="combobox" aria-expanded="true" ` +
      `aria-autocomplete="list" aria-controls="${id}-list" aria-label="${esc(m.placeholder || T("Search", "ค้นหา"))}" ` +
      `placeholder="${esc(m.placeholder || T("Search", "ค้นหา"))}" value="${esc(m.query || "")}" autocomplete="off" spellcheck="false"` +
      `${m.active >= 0 && m.rows.length ? ` aria-activedescendant="${oid(m.active)}"` : !m.rows.length && m.freeText && q ? ` aria-activedescendant="${id}-use"` : ""}>` +
      (m.state === "loading" ? `<span class="sm-count">${sk.line(34)}</span></div>` : `<span class="sm-count" aria-live="polite">${m.rows.length} ${T("of", "จาก")} ${m.total}</span></div>`)
    : "";
  let state = "";
  if (m.state === "loading") {
    // K-12: four option rows; "Asking Codex for its models…" moves into the screen-reader status.
    state = sk.region(m.loading || T("Loading…", "กำลังโหลด…"), [120, 150, 110, 130].map((w) => sk.listRow({ title: w, sub: "", meta: 30 })).join(""),
      { extra: "sm-state", tone: "surface" });
  } else if (m.state === "error") {
    state = `<div class="sm-state is-error" role="alert"><strong>${esc(m.errorTitle || T("Couldn't load this list", "โหลดรายการไม่ได้"))}</strong>` +
      (m.error ? `<span>${esc(m.error)}</span>` : "") +
      (m.retry ? `<span class="sm-actions"><button type="button" class="sm-retry" data-act="${esc(m.retry)}" data-id="${esc(m.retryId || "")}">${T("Retry", "ลองอีกครั้ง")}</button>` +
        (m.freeText && m.search ? ` · <span>${esc(T("Type a " + m.freeText, "พิมพ์ " + m.freeText))}</span>` : "") + "</span>" : "") +
      "</div>";
  }
  let body = "", group = null, open = false;
  m.rows.forEach((r, i) => {
    if (r.group !== group) {
      if (open) body += "</div>";
      open = !!r.group;
      if (open) body += `<div role="group" aria-labelledby="${id}-g${i}"><div class="sm-group" id="${id}-g${i}" role="presentation">${esc(r.group)}</div>`;
      group = r.group;
    }
    const current = r.value === m.value;
    body += `<div class="sm-item${i === m.active ? " is-active" : ""}${current ? " is-current" : ""}" role="option" id="${oid(i)}" data-i="${i}" ` +
      `aria-selected="${current}"${r.disabled ? ' aria-disabled="true"' : ""}>${icon("check", 13)}<span class="sm-label">${esc(r.label)}</span>` +
      (r.hint ? `<small>${esc(r.hint)}</small>` : "") + "</div>";
  });
  if (open) body += "</div>";
  if (!m.rows.length && q) {
    body = `<div class="sm-empty"><strong>${esc(T(`No matches for “${q}”`, `ไม่พบ “${q}”`))}</strong></div>` +
      (m.freeText ? `<div class="sm-item sm-use is-active" role="option" id="${id}-use" aria-selected="false" data-use="1">` +
        `<span class="sm-label">${esc(T(`Use “${q}” as a ${m.freeText}`, `ใช้ “${q}” เป็น ${m.freeText}`))}</span><kbd>Enter</kbd></div>` : "");
  }
  return search + state + `<div class="sm-list" role="listbox" id="${id}-list" aria-label="${esc(m.label || "")}">${body}</div>`;
}

// ---------------------------------------------------------------- DOM
const skip = (el) => !el || el.tagName !== "SELECT" || el.multiple || el.size > 1 || el.hasAttribute("data-native-select") || el.disabled;
let seq = 0;
let open = null; // {select, menu, rows, query, active, observer, typed, typedAt}

function nameOf(select) {
  const own = select.getAttribute("aria-label");
  if (own) return own;
  const label = select.closest("label") || (select.id && document.querySelector(`label[for="${CSS.escape(select.id)}"]`));
  return (label?.querySelector("span")?.textContent || label?.textContent || select.name || "").trim();
}

function model() {
  const { select } = open, all = readOptions(select), d = select.dataset;
  const freeText = d.freeText || "";
  const search = showsSearch(all.length, freeText);
  const rows = search ? filterRows(all, open.query) : all;
  return {
    id: open.id, label: nameOf(select), rows, total: all.length, value: select.value, active: open.active,
    query: open.query, search, state: d.menuState || "", loading: d.menuLoading, errorTitle: d.menuErrorTitle,
    error: d.menuError, retry: d.menuRetry, retryId: d.menuRetryId, freeText, placeholder: d.menuSearch,
  };
}

function render({ keepInput = false } = {}) {
  if (!open) return;
  const m = model();
  if (m.active >= m.rows.length || (m.active >= 0 && m.rows[m.active]?.disabled)) m.active = open.active = startIndex(m.rows, m.value);
  const input = open.menu.querySelector(".sm-q");
  if (keepInput && input && m.search) {
    // Typing: keep the search box (caret, IME) and swap the rest of the menu around it.
    const tmp = document.createElement("div");
    tmp.innerHTML = menuHtml(m);
    for (const el of [...open.menu.children]) if (!el.classList.contains("sm-search")) el.remove();
    open.menu.append(...[...tmp.children].filter((el) => !el.classList.contains("sm-search")));
    open.menu.querySelector(".sm-count").textContent = tmp.querySelector(".sm-count").textContent;
    const ad = tmp.querySelector(".sm-q").getAttribute("aria-activedescendant");
    ad ? input.setAttribute("aria-activedescendant", ad) : input.removeAttribute("aria-activedescendant");
  } else {
    open.menu.innerHTML = menuHtml(m);
  }
  const active = open.menu.querySelector(".sm-item.is-active");
  const ad = active?.id || "";
  if (!m.search) ad ? open.select.setAttribute("aria-activedescendant", ad) : open.select.removeAttribute("aria-activedescendant");
  active?.scrollIntoView?.({ block: "nearest" });
}

function place() {
  if (!open) return;
  const { select, menu } = open, r = select.getBoundingClientRect(), pad = 8;
  menu.style.minWidth = Math.max(r.width, 180) + "px";
  const h = menu.offsetHeight, below = innerHeight - r.bottom - pad, above = r.top - pad;
  const up = h > below && above > below;
  menu.style.maxHeight = Math.max(120, Math.min(360, up ? above - 4 : below - 4)) + "px";
  menu.style.left = Math.max(pad, Math.min(r.left, innerWidth - menu.offsetWidth - pad)) + "px";
  menu.style.top = (up ? Math.max(pad, r.top - 4 - menu.offsetHeight) : r.bottom + 4) + "px";
}

export function closeSelectMenu({ restore = true } = {}) {
  if (!open) return;
  const { select, menu, observer } = open;
  observer.disconnect();
  if (menu.matches?.(":popover-open")) menu.hidePopover();
  menu.remove();
  open = null;
  select.setAttribute("aria-expanded", "false");
  select.removeAttribute("aria-activedescendant");
  select.removeAttribute("aria-controls");
  if (restore && select.isConnected) select.focus({ preventScroll: true });
}

function commit(value, label) {
  const select = open.select;
  if (label !== undefined && ![...select.options].some((o) => o.value === value)) select.append(new Option(label, value));
  const changed = select.value !== value;
  closeSelectMenu();
  if (!changed) return;
  select.value = value;
  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function choose(i) {
  const row = model().rows[i];
  if (row && !row.disabled) commit(row.value);
}

function useText() {
  const text = String(open.query || "").trim().slice(0, 120);
  if (text) commit(text, text);
}

export function openSelectMenu(select, { query = "" } = {}) {
  if (skip(select)) return;
  closeSelectMenu({ restore: false });
  const id = select.dataset.menuId || (select.dataset.menuId = "sm-" + ++seq);
  const menu = document.createElement("div");
  menu.className = "sm-menu";
  menu.id = id;
  if ("popover" in menu) menu.popover = "manual";
  // Inside a modal <dialog> the rest of the page is inert, so the menu lives in the same dialog.
  (select.closest("dialog") || document.body).append(menu);
  open = { select, menu, id, query: "", active: -1, typed: "", typedAt: 0 };
  open.active = startIndex(readOptions(select), select.value);
  select.setAttribute("aria-haspopup", "listbox");
  select.setAttribute("aria-expanded", "true");
  select.setAttribute("aria-controls", id + "-list");
  // Shown first: in the top layer, the current item's scrollIntoView cannot scroll the dialog.
  if (menu.showPopover) menu.showPopover();
  render();
  place();
  // The caller may refill the list or change its state while it is open (models arriving).
  open.observer = new MutationObserver(() => { if (open?.select === select) { render({ keepInput: true }); place(); } });
  open.observer.observe(select, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-menu-state", "data-menu-error", "disabled"] });
  const input = menu.querySelector(".sm-q");
  if (input) {
    input.focus({ preventScroll: true });
    if (query) { input.value = query; filter(query); }
  } else if (query) jump(query);
}

function filter(q) {
  open.query = q;
  open.active = 0;
  const m = model();
  open.active = startIndex(m.rows, q.trim() ? undefined : m.value);
  render({ keepInput: true });
  place();
}

function jump(ch) {
  const now = Date.now();
  open.typed = now - open.typedAt < 700 ? open.typed + ch : ch;
  open.typedAt = now;
  const rows = model().rows;
  let i = typeahead(rows, open.typed, open.typed.length > 1 ? open.active - 1 : open.active);
  if (i < 0 && open.typed.length > 1) i = typeahead(rows, ch, open.active);
  if (i >= 0) { open.active = i; render(); }
}

function onMenuKey(e) {
  const m = model();
  const { active, action } = menuKey(m, e.key);
  if (!action) {
    // No search box: letters jump to the next matching option.
    if (!m.search && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); e.stopPropagation(); jump(e.key); }
    return;
  }
  if (action === "tab") { closeSelectMenu(); return; }
  e.preventDefault();
  e.stopPropagation();
  if (action === "close") closeSelectMenu();
  else if (action === "choose") choose(active);
  else if (action === "use") useText();
  else { open.active = active; render({ keepInput: true }); }
}

const OPEN_KEYS = new Set(["ArrowDown", "ArrowUp", "Enter", " ", "F4", "Home", "End"]);

export function installSelectMenu() {
  document.addEventListener("mousedown", (e) => {
    if (open && open.menu.contains(e.target)) {
      // Picking keeps focus where it is (the search box or the <select>).
      if (!e.target.closest(".sm-q")) e.preventDefault();
      return;
    }
    if (open && e.target !== open.select) closeSelectMenu({ restore: false });
    const select = e.target.closest?.("select");
    if (e.button !== 0 || skip(select)) return;
    e.preventDefault(); // no OS list
    const again = open?.select === select;
    select.focus({ preventScroll: true });
    if (again) closeSelectMenu();
    else openSelectMenu(select);
  }, true);
  document.addEventListener("keydown", (e) => {
    if (open) {
      if (!open.select.isConnected) { closeSelectMenu({ restore: false }); return; }
      if (e.target === open.select || open.menu.contains(e.target)) onMenuKey(e);
      return;
    }
    const select = e.target;
    if (skip(select) || e.ctrlKey || e.metaKey) return;
    const letter = e.key.length === 1 && e.key !== " " && !e.altKey;
    if (!OPEN_KEYS.has(e.key) && !letter) return;
    if (e.altKey && !["ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    openSelectMenu(select, { query: letter ? e.key : "" });
    if (open && !letter && (e.key === "End" || e.key === "Home")) onMenuKey(e);
  }, true);
  document.addEventListener("input", (e) => {
    if (open && e.target.classList?.contains("sm-q") && open.menu.contains(e.target)) { e.stopPropagation(); filter(e.target.value); }
  }, true);
  document.addEventListener("mousemove", (e) => {
    const item = open && e.target.closest?.(".sm-item[data-i]");
    if (!item || !open.menu.contains(item) || Number(item.dataset.i) === open.active) return;
    open.active = Number(item.dataset.i);
    for (const el of open.menu.querySelectorAll(".sm-item")) el.classList.toggle("is-active", el === item);
    const input = open.menu.querySelector(".sm-q");
    (input || open.select).setAttribute("aria-activedescendant", item.id);
  });
  document.addEventListener("click", (e) => {
    if (!open || !open.menu.contains(e.target)) return;
    if (e.target.closest(".sm-retry")) { setTimeout(() => open && render(), 0); return; } // the app's [data-act] handler retries
    const item = e.target.closest(".sm-item");
    if (!item) return;
    e.preventDefault();
    if (item.dataset.use) useText();
    else choose(Number(item.dataset.i));
  });
  document.addEventListener("focusout", (e) => {
    if (!open) return;
    const next = e.relatedTarget;
    if (next && (next === open.select || open.menu.contains(next))) return;
    // Focus left for good (Tab, a click elsewhere, the window): close without pulling it back.
    setTimeout(() => {
      if (open && !open.menu.contains(document.activeElement) && document.activeElement !== open.select) closeSelectMenu({ restore: false });
    }, 0);
  });
  addEventListener("resize", () => closeSelectMenu({ restore: false }));
  document.addEventListener("scroll", (e) => { if (open && !open.menu.contains(e.target)) place(); }, true);
}
