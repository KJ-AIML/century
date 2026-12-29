// Batch 2 · P3 Files + preview in the right work panel (designs/batch-2/right-panel, frames 03a,
// 03c and 08a). A file tab shows one project file, read only:
//   - Markdown through reader.js (raw HTML off, links and images become inert text), checked
//     against a tag + attribute allowlist; anything else falls back to escaped text.
//   - Code and other text as escaped text with line numbers, up to 128 KiB (truncation shown).
//   - Images: PNG, JPEG, WebP and GIF only, up to 4 MiB and 24 megapixels, contain sizing.
//   - Media cards use scoped handles via file-media.js.
// Every read goes through `file.view` (src-tauri/src/store/card_tools.rs), which checks the path
// against the project root on the opened handle. Files linked on the card are read by path. Other
// project files come from the local picker (`file.browse`), which returns a short-lived selection
// ID bound to this card, the verified root, the relative path and the file's identity. Browsing
// never attaches, shares or posts anything. Selection and posting live in panel-comments.js.
import { csvPreview, csvTable, separatorFor } from "./csv-preview.js";
import { L, chatTh, personName } from "./chat-th.js";
import { editorTools, editorBody, editorFoot, installEditor } from "./file-editor.js";
import { installMedia, mediaKind } from "./file-media.js";
import { markdown } from "./reader.js";
import { esc, icon } from "./visuals.js";
import { confirmDialog } from "./confirm.js";
import * as sk from "./skeleton.js";
import { stamp } from "./dates.js";

export const CODE_CAP = 128 * 1024;
export const IMAGE_BYTES = 4 * 1024 * 1024;
export const IMAGE_PIXELS = 24_000_000;
const IMAGE_URL = /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*$/;
const MAX_CACHE = 24;
const ACTIVE_TAB = '#sheet .panel-bar [data-act="panel-tab"][aria-pressed="true"]';

// ---------------------------------------------------------------- safe rendering

const TAGS = new Set(["div", "p", "h1", "h2", "h3", "h4", "h5", "h6", "ul", "ol", "li", "blockquote", "pre", "code",
  "em", "strong", "s", "del", "hr", "br", "table", "thead", "tbody", "tr", "th", "td", "span"]);
const ATTR_OK = { class: /^[\w .+#-]*$/, title: /^[^<>]*$/, start: /^\d{1,9}$/, style: /^text-align:(left|right|center)$/ };
/** True when every tag and attribute in `html` is on the allowlist (reader.js output only). */
export function allowedMarkup(html) {
  const tags = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g;
  let m;
  while ((m = tags.exec(html))) {
    if (!TAGS.has(m[2].toLowerCase())) return false;
    let attrs = m[3];
    if (m[1] && attrs.trim()) return false;
    attrs = attrs.replace(/\s([a-z]+)="([^"]*)"/g, (all, name, value) => (ATTR_OK[name]?.test(value) ? "" : "\u0000"));
    if (!/^\s*\/?$/.test(attrs)) return false;
  }
  // No stray markup left once the tags are taken out (escaped text only).
  return !/[<>]/.test(html.replace(tags, ""));
}
/** Markdown with raw HTML, remote embeds and navigation off; escaped text if anything slips. */
export function safeMarkdown(text) {
  const src = String(text ?? "");
  let html = "";
  try { html = markdown(src); } catch { html = ""; }
  if (html && allowedMarkup(html)) return html;
  return '<pre class="fp-plain">' + esc(src) + "</pre>";
}
/** Code and other text: escaped lines with line numbers (numbers are CSS, never copied). */
export function codeLines(text) {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n");
  if (lines.length > 1 && lines.at(-1) === "") lines.pop();
  const width = String(lines.length).length;
  return '<pre class="fp-code" style="--fp-gutter:' + (width + 2) + 'ch">' +
    lines.map((line, i) => '<span class="fp-line" data-n="' + (i + 1) + '">' + esc(line) + "</span>").join("") + "</pre>";
}
/** An image preview only when its type, encoded size and pixel count are within the caps. */
export function imageCheck(d) {
  const url = typeof d?.dataUrl === "string" ? d.dataUrl : "";
  if (!IMAGE_URL.test(url)) return L("Only PNG, JPEG, WebP and GIF images can be previewed.");
  const b64 = url.length - url.indexOf(",") - 1;
  if (Math.floor(b64 * 3 / 4) > IMAGE_BYTES) return L("Image previews support files up to 4 MiB.");
  const w = Number(d.width) || 0, h = Number(d.height) || 0;
  if (w <= 0 || h <= 0 || w * h > IMAGE_PIXELS) return L("Image previews support up to 24 megapixels.");
  return "";
}
export const bytes = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MiB" : n >= 1024 ? Math.round(n / 1024) + " KiB" : (n || 0) + " B");
const baseName = (path) => String(path || "").split("/").pop() || String(path || "");

// ---------------------------------------------------------------- state

let api = { invoke: null, paint: () => {}, state: null };
const views = new Map();   // taskId + "\n" + path -> { status, data, format }
const picks = new Map();   // taskId + "\n" + path -> selection ID from the picker
const key = (taskId, path) => (taskId || "") + "\n" + path;
const remember = (map, k, v) => { map.delete(k); map.set(k, v); while (map.size > MAX_CACHE) {
  const oldest = [...map.keys()].find(id => id !== k && !views.get(id)?.dirty && !views.get(id)?.saving && !views.get(id)?.editing);
  if (!oldest) break;
  map.delete(oldest);
} };

/** What the panel shows for a file tab (also used for the tab's warning glyph, frame 08a). */
export function fileView(s, tab) { return views.get(key(s.taskId, tab.resource)) || null; }
export function fileAlert(s, tab) { const v = fileView(s, tab); return v?.data?.state === "unavailable"; }

function normalize(data) {
  if (!data || typeof data !== "object" || Array.isArray(data) || typeof data.state !== "string") {
    return { state: "error", reason: L("Preview unavailable for this file.") };
  }
  return data;
}
async function load(taskId, path) {
  const k = key(taskId, path), v = views.get(k);
  if (!api.invoke || !v) return;
  const selectionId = picks.get(k);
  let data;
  try {
    if (path.startsWith("located:")) {
      const split = path.indexOf(":", 8);
      if (split <= 8) throw Error(L("Message unavailable"));
      const messageId = path.slice(8, split), file = path.slice(split + 1);
      const kind = mediaKind(file);
      data = kind ? { state: "ok", kind, path: file } : normalize(await api.invoke("file.viewLocated", { taskId, messageId, path: file }));
    } else if (path.startsWith("attachment:")) {
      const [, messageId, id] = path.split(":");
      const thread = api.state.threadFor === taskId ? api.state.thread : [];
      const post = thread.find(m => m.id === messageId && !m.deleted) ||
        thread.find(m => !m.deleted && m.quotePreview?.taskId === taskId && m.quotePreview.id === messageId && !m.quotePreview.deleted)?.quotePreview;
      const att = post?.attachments?.find(f => f.id === id);
      if (!att) throw Error(L("Message unavailable"));
      const media = mediaKind(att.name);
      const r = media ? {} : await api.invoke("attachment.get", { taskId, id, dataUrl: true, sourceText: true });
      data = { state: "ok", kind: media || (att.kind === "image" ? "image" : /\.(md|mdx|markdown)$/i.test(String(att.name || "")) ? "markdown" : "text"), dataUrl: r.dataUrl,
        text: r.text, contentHash:r.contentHash, size: att.size, width: r.w || att.w, height: r.h || att.h, path: att.name, messageId, attachmentId: id,
        from: [personName(post.author), stamp(post.createdAt)].filter(Boolean).join(" · ") };
    } else data = normalize(await api.invoke("file.view", selectionId ? { taskId, selectionId } : { taskId, path }));
  }
  catch (err) {
    const reason = String(err?.message || err || "");
    // Not linked on this card, and no picker selection for it (e.g. after a restart).
    data = /Attach this file or reference it/.test(reason) ? { state: "expired", reason: L("Open this file again to keep reading.") } : { state: "error", reason };
  }
  if (views.get(k) !== v) return;
  v.status = "done"; v.data = data;
  api.paint();
}
function ensure(s, tab) {
  const k = key(s.taskId, tab.resource);
  if (views.has(k)) return views.get(k);
  const v = { status: "loading", data: null, format: "preview" };
  remember(views, k, v);
  const taskId = s.taskId;
  queueMicrotask(() => load(taskId, tab.resource));
  return v;
}
/** Forget a file's preview so the next paint reads it again. */
export function reloadFile(s, path) {
  const k = key(s.taskId, path), v = views.get(k);
  if (!v?.dirty && !v?.saving) views.delete(k);
}
/**
 * Drop the previews of tabs that are about to close; false when they must stay. With unsaved
 * edits it asks first and stays; the edits go, and `retry` closes the tabs, only after a yes.
 */
export function closeFiles(s, tabs, retry = null) {
  const ids = tabs.filter(tab => tab.tool === "file").map(tab => key(s.taskId, tab.resource));
  if (ids.some(id => views.get(id)?.saving)) return false;
  if (ids.some(id => views.get(id)?.dirty)) {
    confirmDialog({
      title: chatTh() ? "ละทิ้งการแก้ไขที่ยังไม่ได้บันทึกหรือไม่" : "Discard unsaved changes and close?",
      yes: chatTh() ? "ละทิ้ง" : "Discard", danger: true,
      from: document.querySelector(ACTIVE_TAB),
    }).then(ok => {
      if (!ok) return;
      for (const id of ids) views.delete(id);
      retry?.();
      api.paint();
      document.querySelector(ACTIVE_TAB)?.focus({ preventScroll: true });
    });
    return false;
  }
  for (const id of ids) { views.delete(id); picks.delete(id); }
  return true;
}

/**
 * Open file: the local picker. Returns `{ path, title }` for the tab, or null when cancelled.
 * The selection ID stays in memory only; a restart asks for the file again.
 */
export async function browseFile(s) {
  const taskId = s.taskId;
  if (!api.invoke || !taskId) return null;
  const picked = await api.invoke("file.browse", { taskId });
  if (!picked || typeof picked.path !== "string" || typeof picked.selectionId !== "string") return null;
  const existing = views.get(key(taskId, picked.path));
  if (existing?.dirty || existing?.saving) return { path: picked.path, title: baseName(picked.path) };
  remember(picks, key(taskId, picked.path), picked.selectionId);
  views.delete(key(taskId, picked.path));
  return { path: picked.path, title: baseName(picked.path) };
}

// ---------------------------------------------------------------- render

function crumbs(path, lead = "") {
  // An attachment's bar starts with who posted it and when (11b: "Codex-EH · 00:40 > notes.md").
  const parts = (lead ? [lead] : []).concat(String(path).split("/"));
  return '<nav class="fp-crumbs" aria-label="' + esc(L("File path")) + '" title="' + esc(path) + '">' +
    parts.map((p, i) => (i ? icon("right", 11) : "") + '<span' + (i === parts.length - 1 ? ' class="fp-crumb-last"' : "") + ">" + esc(p) + "</span>").join("") + "</nav>";
}
const tool = (act, glyph, label, extra = "") =>
  '<button type="button" class="icon-button panel-icon fp-tool" data-act="' + act + '" title="' + esc(label) + '" aria-label="' + esc(label) + '"' + extra + ">" + icon(glyph, 14) + "</button>";

function stateCard(glyph, title, text, buttons) {
  return '<div class="fp-state" role="status"><span class="fp-state-mark">' + icon(glyph, 18) + "</span><h3>" + esc(title) + "</h3>" +
    (text ? "<p>" + esc(text) + "</p>" : "") + '<div class="fp-state-acts">' + buttons + "</div></div>";
}

/** The body of a file tab: path bar with tools, then the preview or its state (03a, 03c, 08a). */
export function fileSurface(s, tab, { linked = false } = {}) {
  const v = ensure(s, tab), d = v.data, path = /^(attachment|located):/.test(tab.resource) ? d?.path || tab.title : tab.resource;
  const close = '<button type="button" class="text-button fp-close" data-act="panel-close" data-id="' + esc(tab.key) + '">' + esc(L("Close tab")) + "</button>";
  const search = '<button type="button" class="button compact fp-search" data-act="panel-open" data-id="file">' + icon("search", 14) + esc(L("Search files")) + "</button>";
  let meta = "", formats = "", body, foot = "";
  // K-11: the path bar stays real; the document is a title, paragraphs and list rows.
  if (v.status === "loading") body = sk.region(L("Loading preview…"), '<div class="sk-doc fp-skeleton">' + sk.title(220) +
    sk.paragraph(3) + sk.line(110) + sk.paragraph(3) + sk.listRow({ lead: sk.avatar(8), title: 280, sub: "", meta: 0 }) +
    sk.listRow({ lead: sk.avatar(8), title: 240, sub: "", meta: 0 }) + "</div>");
  else if (d.state === "unavailable") {
    body = stateCard("alert", L("This file isn't in the worktree any more"), path + " " + L("was moved or deleted.") + (d.reason && !/no longer available/.test(d.reason) ? " " + L(d.reason) : ""), search + close);
  } else if (d.state === "expired") {
    body = stateCard("file", L("Open this file again"), d.reason || L("Open this file again to keep reading."), search + close);
  } else if (d.state !== "ok") {
    body = stateCard("alert", L("Can't preview this file"), d.reason || L("Preview unavailable for this file."),
      '<button type="button" class="button compact" data-act="fp-retry" data-id="' + esc(tab.resource) + '">' + icon("refresh", 14) + esc(L("Try again")) + "</button>" + close);
  } else if (d.kind === "pdf" || d.kind === "video") {
    body = '<century-media data-task="' + esc(s.taskId) + '" data-resource="' + esc(tab.resource) + '"></century-media>';
  } else if (d.kind === "image") {
    const problem = imageCheck(d);
    meta = problem ? "" : '<span class="fp-meta">' + esc(d.width + " × " + d.height) + "</span>";
    body = problem ? stateCard("image", L("Can't preview this image"), problem, close)
      : '<p class="pc-guide">' + (chatTh() ? 'ลากเลือกบริเวณที่ต้องการแสดงความคิดเห็น' : 'Drag to select a region to comment') + '</p><div class="fp-image"><img tabindex="0" src="' + esc(d.dataUrl) + '" alt="' + esc(baseName(path)) + '" width="' + Number(d.width) + '" height="' + Number(d.height) + '" draggable="false" decoding="async"></div>';
  } else if (typeof d.text === "string") {
    const display = v.dirty && (!d.private || d.revealed) ? v.draft : d.text;
    const md = d.kind === "markdown";
    const csv = !md && !v.editing && separatorFor(path);
    const table = csv && v.format !== "source" ? csvPreview(display, csv, d.truncated) : null;
    const source = v.format === "source" || (!md && !table?.rows?.length);
    if (md || csv) formats = '<div class="fp-formats" role="group" aria-label="' + esc(L("Reading format")) + '">' +
      ["preview", "source"].map((f) => '<button type="button" class="fp-format" data-act="fp-format" data-id="' + f + '" aria-pressed="' + ((f === "source") === (v.format === "source")) + '">' + esc(L(f === "source" ? "Source" : csv ? "Table" : "Preview")) + "</button>").join("") + "</div>";
    const lines = display ? display.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").length : 0;
    if (source) meta = '<span class="fp-meta">' + esc(lines + " " + L(lines === 1 ? "line" : "lines")) + "</span>";
    if (table) {
      const count = (table.rows?.length || 1) - 1, cols = table.width;
      if (!source) meta = '<span class="fp-meta">' + (chatTh() ? count + " แถว · " + cols + " คอลัมน์" :
        count + (count === 1 ? " row" : " rows") + " · " + cols + (cols === 1 ? " column" : " columns")) + "</span>";
      const notice = table.invalid ? L("Invalid CSV quotes. Showing source.") :
        table.limited ? L("Table preview limited. Switch to Source for the text.") :
        source ? L("No complete CSV rows. Showing source.") : "";
      if (notice) foot = '<p class="fp-truncated" role="note">' + esc(notice) + "</p>";
    }
    body = source ? codeLines(display) : table ? csvTable(table.rows, table.width, baseName(path)) : '<div class="fp-markdown">' + safeMarkdown(display) + "</div>";
    if (d.truncated) foot += '<p class="fp-truncated" role="note">' + icon("alert", 13) + esc(L("Showing the first 128 KiB of") + " " + bytes(Number(d.size))) + "</p>";
  } else {
    body = stateCard("file", L("Preview isn't supported for this file type yet"), baseName(path) + (d.size ? " · " + bytes(Number(d.size)) : ""), close);
  }
  if (v.editing) { body = editorBody(v); formats = ""; meta = ""; }
  formats += editorTools(v);
  foot += editorFoot(v);
  const tools =
    tool("fp-copy", "copy", L("Copy path"), ' data-id="' + esc(path) + '"') +
    (linked && d?.state === "ok" ? tool("fp-reveal", "open", L("Show in folder"), ' data-id="' + esc(path) + '"') : "") +
    (d?.state === "ok" && d.attachmentId ? tool("fp-open-default", "open", L("Open in default app"), ' data-id="' + esc(d.attachmentId) + '"') : "");
  return '<div class="file-view" data-kind="' + esc(d?.state === "ok" ? d.kind : d?.state || "loading") + '">' +
    '<div class="fp-bar">' + crumbs(path, d?.attachmentId ? d.from : "") + (d?.state === "ok" && !d.attachmentId && d.kind === "image" ? '<span class="pc-private">' + (chatTh() ? "เฉพาะอุปกรณ์นี้" : "Only on this device") + '</span>' : "") + meta + formats + '<span class="fp-tools">' + tools + "</span></div>" +
    '<div class="fp-body" tabindex="0" role="region" aria-label="' + esc(L("File content")) + '">' + body + "</div>" + foot + "</div>";
}

// ---------------------------------------------------------------- behaviour

/** Format toggle, copy path, show in folder and retry. Opening and closing tabs is right-panel.js. */
export function installFilePreview({ state, invoke, paint }) {
  api = { state, invoke, paint };
  installMedia(invoke);
  document.addEventListener("click", (e) => {
    const el = e.target.closest?.("#sheet .work-panel [data-act^='fp-']");
    if (!el || el.disabled || /^fp-(edit|view|discard|save|save-copy|values)$/.test(el.dataset.act)) return;
    e.preventDefault(); e.stopPropagation();
    const act = el.dataset.act, id = el.dataset.id || "";
    const p = state.rightPanel?.byCtx?.[(state.workspaceId || "") + "/" + (state.taskId || "")];
    const tab = p?.tabs.find((t) => t.key === p.active);
    if (act === "fp-format" && tab) { const v = views.get(key(state.taskId, tab.resource)); if (v) v.format = id === "source" ? "source" : "preview"; paint(); }
    else if (act === "fp-copy") { navigator.clipboard?.writeText(id).catch(() => {}); el.setAttribute("data-copied", "true"); setTimeout(() => el.removeAttribute("data-copied"), 1200); }
    else if (act === "fp-reveal") { invoke("file.reveal", { taskId: state.taskId, path: id }).catch(() => {}); }
    else if (act === "fp-open-default") { Promise.resolve(invoke("attachment.open", { taskId: state.taskId, id })).catch(() => {}); }
    else if (act === "fp-retry") { reloadFile(state, id); paint(); }
  }, true); // capture: app.js may repaint (and detach the button) in the bubbling phase
  installEditor({ invoke, paint, current() {
    const p = state.rightPanel?.byCtx?.[(state.workspaceId || "") + "/" + (state.taskId || "")];
    const tab = p?.tabs.find(t => t.key === p.active);
    if (tab?.tool !== "file") return;
    const taskId = state.taskId, resource = tab.resource, k = key(taskId, resource);
    const v = views.get(k);
    if (v) return { taskId, resource, selectionId: picks.get(k), v };
  }});
  const current = globalThis.window?.__TAURI__?.window?.getCurrentWindow?.();
  if (current?.label === "main" && current.onCloseRequested) {
    // Tauri waits for this handler before it closes the window.
    current.onCloseRequested(async event => {
      const open = [...views.values()];
      if (open.some(v => v.saving)) {
        event.preventDefault();
        window.alert(chatTh() ? "กำลังบันทึก…" : "Saving…");
      } else if (open.some(v => v.dirty) &&
          !await confirmDialog({
            title: chatTh() ? "ละทิ้งการแก้ไขที่ยังไม่ได้บันทึกและออกจาก Century หรือไม่" : "Discard unsaved changes and quit Century?",
            yes: chatTh() ? "ละทิ้งและออก" : "Discard and quit", danger: true,
          })) {
        event.preventDefault();
      }
    }).catch(() => window.alert(chatTh() ? "ไม่สามารถตรวจสอบการปิดหน้าต่างได้" : "Could not enable the unsaved changes prompt."));
  }
  globalThis.window?.addEventListener?.("beforeunload", e => {
    if ([...views.values()].some(v => v.dirty || v.saving)) { e.preventDefault(); e.returnValue = true; }
  });
}
