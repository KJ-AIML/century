// Chat attachments: images and files in the conversation composer and in message rows.
//
// Backend contract (loki/images-backend):
//   attachment.add    { taskId, path? | dataBase64?, name?, mime? } -> { id, kind: "image"|"file", name, mime, size, w?, h? }
//   attachment.get    { taskId, id }  -> { path, mime, w, h, dataUrl? }
//   attachment.open   { taskId, id }  opens the file with its default app
//   attachment.reveal { taskId, id }  shows it in Finder / Explorer
//   message.post      accepts attachments: [attachment objects]; thread rows may carry attachments: [...]
//
// The composer keeps pending files per conversation (task id) here, outside the painted markup:
// views.js renders an empty tray and plain image cells, and a MutationObserver fills them after
// every paint (thumbnails and loaded images are data URLs, too big to diff in the painted HTML).
// The pure helpers are exported for tests/chat-images.mjs.
import { mediaKind } from "./file-media.js";
import { esc, icon } from "./visuals.js";
import * as sk from "./skeleton.js";
import { chatTh, personName, L } from "./chat-th.js";
import { csvPreview, csvTable, separatorFor } from "./csv-preview.js";
import { safeMarkdown } from "./file-preview.js";

export const MAX_FILES = 8;
export const MAX_BYTES = 25 * 1024 * 1024;
export const PREVIEW_BYTES = 200 * 1024;
const T = (en, th) => (chatTh() ? th : en);

// ---------------------------------------------------------------- file kinds

const TYPES = [
  { type: "pdf", mime: /pdf$/i, ext: /^pdf$/i, en: "PDF document", th: "เอกสาร PDF" },
  { type: "sheet", mime: /spreadsheet|excel|csv|tab-separated/i, ext: /^(xlsx?|csv|tsv|numbers|ods)$/i, en: "Spreadsheet", th: "สเปรดชีต" },
  { type: "doc", mime: /word|opendocument\.text|rtf|presentation|powerpoint/i, ext: /^(docx?|pages|odt|rtf|pptx?|key)$/i, en: "Document", th: "เอกสาร" },
  { type: "zip", mime: /zip|x-tar|gzip|compressed|7z|rar/i, ext: /^(zip|tar|gz|tgz|7z|rar|bz2|xz)$/i, en: "Archive", th: "ไฟล์บีบอัด" },
  { type: "text", mime: /markdown/i, ext: /^(md|markdown)$/i, en: "Markdown", th: "Markdown" },
  { type: "text", mime: /^text\/|json|xml|markdown|yaml|toml|javascript/i, ext: /^(txt|md|markdown|json|log|ya?ml|toml|xml|js|mjs|ts|tsx|jsx|rs|py|go|html|css|sh)$/i, en: "Text", th: "ข้อความ" },
];
const extOf = (name) => { const m = /\.([a-z0-9]{1,8})$/i.exec(String(name || "")); return m ? m[1].toLowerCase() : ""; };
export const sourceFile = name => /^(mdx|htm|html|rs|js|mjs|cjs|ts|mts|cts|tsx|jsx|css|scss|less|vue|svelte|py|go|c|cc|cpp|h|hpp|cs|java|kt|swift|rb|php|sh|ps1|sql|jsonl|jsonc|yaml|yml|toml|xml|svg|ini|lock|diff|patch)$/i.test(extOf(name));
export const panelFile = name => Boolean(mediaKind(name)) || sourceFile(name) || /^(md|markdown|txt|csv|tsv|json|log|png|jpe?g|gif|webp)$/i.test(extOf(name));

/** .md / .markdown files open in Century's file tab and preview as rendered Markdown. */
export const isMarkdown = (name) => /^(md|markdown)$/.test(extOf(name));

export const isImage = (att) => Boolean(att) && (att.kind === "image" || (!att.kind && /^image\//i.test(att.mime || "")));

/** An image that still exists (one deleted to free space shows as a file card). */
const shownImage = (att) => isImage(att) && !att.deletedAt;

/** { type: pdf|sheet|doc|zip|text|file, badge: "PDF", label: "PDF document" } for a file name and mime type. */
export function fileType(name, mime = "") {
  const ext = extOf(name);
  const hit = TYPES.find((t) => (ext && t.ext.test(ext))) || TYPES.find((t) => mime && t.mime.test(mime));
  const badge = (ext || (hit ? hit.type : "file")).slice(0, 4).toUpperCase();
  return hit ? { type: hit.type, badge, label: T(hit.en, hit.th) } : { type: "file", badge, label: T("File", "ไฟล์") };
}

/** Text files small enough for a short inline preview. */
export function previewable(att) {
  if (!att || isImage(att) || !(Number(att.size) > 0) || Number(att.size) > PREVIEW_BYTES) return false;
  return /^(md|markdown|txt|json|csv|tsv|log)$/.test(extOf(att.name)) || /^text\/(plain|markdown|csv)$|json$/i.test(att.mime || "");
}

export function formatSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return "";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) { const k = n / 1024; return (k < 10 ? k.toFixed(1) : Math.round(k)) + " KB"; }
  const m = n / 1024 / 1024;
  return (m < 10 ? m.toFixed(1) : Math.round(m)) + " MB";
}

export function revealLabel(platform = globalThis.document?.documentElement?.dataset?.platform || "") {
  const win = platform === "windows" || /Win/i.test(globalThis.navigator?.platform || "");
  const mac = platform === "macos" || (!win && /Mac/i.test(globalThis.navigator?.platform || ""));
  return mac ? T("Show in Finder", "แสดงใน Finder") : win ? T("Show in Explorer", "แสดงใน Explorer") : T("Show in folder", "แสดงในโฟลเดอร์");
}

const errorText = (e) => String(e?.message || e || T("Something went wrong.", "เกิดข้อผิดพลาด")).replace(/^Error:\s*/, "");

const MIME_BY_EXT = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic", pdf: "application/pdf", zip: "application/zip", md: "text/markdown", txt: "text/plain", json: "application/json", csv: "text/csv" };
export const mimeFromName = (name) => MIME_BY_EXT[extOf(name)] || "";
const baseName = (path) => String(path || "").split(/[\\/]/).pop() || String(path || "");

// ---------------------------------------------------------------- pending files (composer)

const activeDraft = new Map();
const uploadKey = taskId => activeDraft.get(String(taskId)) || String(taskId);
const pending = new Map(); // composer draft key -> [{ lid, name, mime, size, status, error, att, thumb, path }]
let seq = 0;

export const pendingItems = (taskId) => pending.get(uploadKey(taskId)) || [];
export const readyAttachments = (taskId) => pendingItems(taskId).filter((i) => i.status === "ready" && i.att).map((i) => i.att);
export const isUploading = (taskId) => pendingItems(taskId).some((i) => i.status === "uploading");
export function clearPending(taskId) { pending.delete(uploadKey(taskId)); }
export function removePending(taskId, lid) {
  const list = pendingItems(taskId), at = list.findIndex((i) => i.lid === lid);
  if (at < 0) return null;
  const [gone] = list.splice(at, 1);
  if (!list.length) pending.delete(uploadKey(taskId));
  return gone;
}

/** Reads a File/Blob as a data: URL (base64). */
export function readDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ""));
    r.onerror = () => reject(r.error || new Error(T("Could not read this file.", "อ่านไฟล์นี้ไม่ได้")));
    r.readAsDataURL(file);
  });
}

/**
 * Adds files (File objects, or { path } from a native drop) to a conversation's pending list and
 * uploads each with attachment.add. Returns { added, skipped } (skipped: over the 8-file cap).
 * `onChange` runs after every state change so the tray repaints.
 */
export async function addFiles(taskId, files, { invoke, read = readDataUrl, load = null, onChange = () => {} } = {}) {
  const key = uploadKey(taskId);
  const list = pending.get(key) || [];
  pending.set(key, list);
  const room = Math.max(0, MAX_FILES - list.filter((i) => i.status !== "error").length);
  const all = [...(files || [])].filter(Boolean);
  const take = all.slice(0, room);
  const items = take.map((f) => {
    const name = f.path ? baseName(f.path) : f.name || T("Pasted image", "รูปที่วาง");
    const item = { lid: "p" + ++seq, name, mime: f.type || mimeFromName(name), size: Number(f.size) || 0, status: "uploading", error: "", att: null, thumb: "", path: f.path || "" };
    list.push(item);
    return item;
  });
  if (!list.length) pending.delete(key);
  onChange();
  await Promise.all(items.map(async (item, n) => {
    const file = take[n];
    try {
      if (item.size > MAX_BYTES) throw new Error(T("Larger than 25 MB. Share a link instead.", "ใหญ่เกิน 25 MB แชร์เป็นลิงก์แทน"));
      let payload;
      if (item.path) payload = { taskId: String(taskId), path: item.path, name: item.name, ...(item.mime ? { mime: item.mime } : {}) };
      else {
        const url = await read(file);
        if (/^image\//i.test(item.mime)) item.thumb = url;
        payload = { taskId: String(taskId), dataBase64: url.slice(url.indexOf(",") + 1), name: item.name, ...(item.mime ? { mime: item.mime } : {}) };
      }
      const att = await invoke("attachment.add", payload);
      if (!att || !att.id) throw new Error(T("The file was not saved. Try again.", "ยังไม่ได้บันทึกไฟล์ ลองอีกครั้ง"));
      Object.assign(item, { att, status: "ready", name: att.name || item.name, mime: att.mime || item.mime, size: Number(att.size) || item.size });
      if (isImage(att) && !item.thumb && load) item.thumb = await load(String(taskId), att.id).catch(() => "");
    } catch (e) {
      item.status = "error";
      item.error = errorText(e);
    }
    onChange();
  }));
  return { added: items.length, skipped: all.length - take.length };
}

function pendingHtml(i) {
  const name = esc(i.name);
  const image = /^image\//i.test(i.mime) || isImage(i.att);
  const chip = !image || i.status === "error" || !i.thumb;
  const kind = fileType(i.name, i.mime);
  const media = image && i.thumb ? `<img class="ci-pend-thumb" src="${esc(i.thumb)}" alt="${name}">`
    : image ? `<span class="ci-badge" data-type="image" aria-hidden="true">${icon("image", 16)}</span>`
      : `<span class="ci-badge" data-type="${kind.type}" aria-hidden="true">${icon("file", 16)}<b>${esc(kind.badge)}</b></span>`;
  const meta = i.status === "error" ? `<small class="ci-pend-error" role="alert">${icon("alert", 12)}<span>${esc(i.error)}</span></small>`
    : i.status === "uploading" ? `<small>${T("Uploading…", "กำลังอัปโหลด…")}</small>` : `<small>${esc([image ? T("Image", "รูปภาพ") : kind.label, formatSize(i.size)].filter(Boolean).join(" · "))}</small>`;
  return `<li class="ci-pend ${chip ? "is-chip" : "is-thumb"}" data-state="${esc(i.status)}" data-lid="${esc(i.lid)}" title="${name}">
    ${media}${chip ? `<span class="ci-pend-text"><strong>${name}</strong>${meta}</span>` : ""}
    ${i.status === "uploading" ? `<span class="ci-spin" role="status" aria-label="${esc(T("Uploading", "กำลังอัปโหลด") + " " + i.name)}"></span>` : ""}
    <button type="button" class="ci-pend-x" data-act="ci-remove" data-id="${esc(i.lid)}" aria-label="${esc(T("Remove", "นำออก") + " " + i.name)}" title="${esc(T("Remove", "นำออก"))}">${icon("x", 12)}</button></li>`;
}

/** The pending tray above the composer text ("" when nothing is attached). */
export function trayHtml(items) {
  if (!items?.length) return "";
  const busy = items.some((i) => i.status === "uploading");
  const count = items.filter((i) => i.status !== "error").length;
  return `<ul class="ci-tray-list" aria-label="${esc(T(`Attached files (${count} of ${MAX_FILES})`, `ไฟล์ที่แนบ (${count} จาก ${MAX_FILES})`))}"${busy ? ' aria-busy="true"' : ""}>${items.map(pendingHtml).join("")}</ul>`;
}

// ---------------------------------------------------------------- message rows

const loaded = new Map(); // attachment id -> image URL (data: or asset)
const failed = new Map(); // attachment id -> error text
const inflight = new Map();

function cellHtml(taskId, messageId, att, index, total, more) {
  const name = String(att.name || T("Image", "รูปภาพ"));
  // One image shows large (up to 360 px wide or tall) at its own aspect; a grid crops to its cells.
  const w = Number(att.w), h = Number(att.h);
  const ratio = total !== 1 ? "" : w > 0 && h > 0
    ? ` style="aspect-ratio:${w} / ${h};width:${Math.max(48, Math.round(Math.min(360, w, (360 * w) / h)))}px"` : ' style="aspect-ratio:4 / 3;width:240px"';
  const label = total > 1 ? T(`Open image ${name} (${index + 1} of ${total})`, `เปิดรูป ${name} (${index + 1} จาก ${total})`) : T(`Open image ${name}`, `เปิดรูป ${name}`);
  if (failed.has(att.id)) return `<div class="ci-cell is-broken" data-ci-cell="${esc(att.id)}">${brokenHtml(taskId, att)}</div>`;
  return `<div class="ci-cell" data-ci-cell="${esc(att.id)}"${ratio}><button type="button" class="ci-thumb" data-act="ci-view" data-task="${esc(taskId)}" data-message="${esc(messageId)}" data-index="${index}" data-id="${esc(att.id)}" aria-label="${esc(label + (more ? T(`, ${more} more`, ` และอีก ${more} รูป`) : ""))}">
    <img data-ci-img="${esc(att.id)}" data-task="${esc(taskId)}" alt="${esc(name)}"${Number(att.w) > 0 ? ` width="${Number(att.w)}" height="${Number(att.h)}"` : ""} decoding="async">${more ? `<span class="ci-more" aria-hidden="true">+${more}</span>` : ""}</button>
    <button type="button" class="ci-file-btn is-icon ci-image-panel" data-act="panel-attachment" data-task="${esc(taskId)}" data-id="${esc(messageId)}" data-file="${esc(att.id)}" aria-label="${esc(T(`Open ${name} in Century`, `เปิด ${name} ใน Century`))}">${icon("panel", 14)}</button></div>`;
}

export function brokenHtml(taskId, att) {
  return `<div class="ci-broken" role="group" aria-label="${esc(T(`Image ${att.name} did not load`, `โหลดรูป ${att.name} ไม่ได้`))}">${icon("image", 18)}
    <span class="ci-broken-text"><strong>${esc(att.name || T("Image", "รูปภาพ"))}</strong><small>${esc(T("Couldn't load this image.", "โหลดรูปนี้ไม่ได้"))}</small></span>
    <button type="button" class="ci-file-btn" data-act="ci-retry" data-task="${esc(taskId)}" data-id="${esc(att.id)}" aria-label="${esc(T(`Retry loading ${att.name}`, `ลองโหลด ${att.name} อีกครั้ง`))}">${icon("refresh", 12)}<span>${esc(T("Retry", "ลองอีกครั้ง"))}</span></button>
    <button type="button" class="ci-file-btn is-icon" data-act="ci-file-open" data-task="${esc(taskId)}" data-id="${esc(att.id)}" title="${esc(T("Open", "เปิด"))}" aria-label="${esc(T(`Open ${att.name}`, `เปิด ${att.name}`))}">${icon("open", 12)}</button></div>`;
}

/** A file deleted from the channel to free space: its name, who did it and when, no actions. */
function goneCardHtml(att) {
  const name = String(att.name || T("File", "ไฟล์")), by = String(att.deletedBy || "").trim(), d = new Date(Number(att.deletedAt));
  const day = d.toLocaleDateString(chatTh() ? "th-TH" : "en-US", { month: "short", day: "numeric", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
  const text = by ? T(`Deleted by ${by} to free space`, `${by} ลบเพื่อเพิ่มพื้นที่`) : T("Deleted to free space", "ลบเพื่อเพิ่มพื้นที่");
  return `<div class="ci-file is-gone">${icon("trash", 18)}<span class="ci-file-text"><strong title="${esc(name)}">${esc(name)}</strong><small>${esc(text + " · " + day)}</small></span></div>`;
}

function fileCardHtml(taskId, att, messageId = "") {
  if (att.deletedAt) return goneCardHtml(att);
  const kind = fileType(att.name, att.mime), name = String(att.name || T("File", "ไฟล์"));
  const reveal = revealLabel(), inApp = Boolean(messageId) && panelFile(name);
  const external = T("Open in default app", "เปิดด้วยแอปเริ่มต้น");
  // Supported files open in the work panel's file tab; the icon button keeps the default app one click away.
  const openBtn = inApp
    ? `<button type="button" class="ci-file-btn" data-act="panel-attachment" data-task="${esc(taskId)}" data-id="${esc(messageId)}" data-file="${esc(att.id)}" aria-label="${esc(T(`Open ${name} in Century`, `เปิด ${name} ใน Century`))}">${icon("panel", 13)}<span>${esc(T("Open", "เปิด"))}</span></button>
      <button type="button" class="ci-file-btn is-icon" data-act="ci-file-open" data-task="${esc(taskId)}" data-id="${esc(att.id)}" title="${esc(external)}" aria-label="${esc(external + ": " + name)}">${icon("open", 12)}</button>`
    : `<button type="button" class="ci-file-btn" data-act="ci-file-open" data-task="${esc(taskId)}" data-id="${esc(att.id)}" aria-label="${esc(T(`Open ${name}`, `เปิด ${name}`))}">${icon("open", 12)}<span>${esc(T("Open", "เปิด"))}</span></button>`;
  return `<div class="ci-file" data-type="${kind.type}" data-ci-file="${esc(att.id)}">
    <span class="ci-badge" data-type="${kind.type}" aria-hidden="true">${icon("file", 18)}<b>${esc(kind.badge)}</b></span>
    <span class="ci-file-text"><strong title="${esc(name)}">${esc(name)}</strong><small>${esc([kind.label, formatSize(att.size)].filter(Boolean).join(" · "))}</small></span>
    <span class="ci-file-acts">
      ${openBtn}
      <button type="button" class="ci-file-btn is-icon" data-act="ci-file-reveal" data-task="${esc(taskId)}" data-id="${esc(att.id)}" title="${esc(reveal)}" aria-label="${esc(reveal + ": " + name)}">${icon("folder", 13)}</button>
    </span>
    ${previewable(att) ? previewHtml(name, `data-ci-preview="${esc(att.id)}" data-task="${esc(taskId)}"`) : ""}
  </div>`;
}

/** The folded text Preview under a file card (an attachment, or a file a post names).
 *  Markdown and delimited tables get a block, other text a <pre>. */
export function previewHtml(name, data) {
  const md = isMarkdown(name), csv = separatorFor(name), tag = md || csv ? "div" : "pre";
  if (csv) data += ' data-sheet="' + (csv === "," ? "csv" : "tsv") + '"';
  return `<details class="ci-preview"${md ? ' data-md="1"' : ""} ${data}><summary>${icon("right", 11)}<span>${esc(T("Preview", "ดูตัวอย่าง"))}</span></summary><${tag} class="ci-preview-body${md ? " is-md" : ""}" tabindex="0" aria-label="${esc(T(`Preview of ${name}`, `ตัวอย่างของ ${name}`))}" aria-busy="true">${sk.status(T("Loading…", "กำลังโหลด…"))}${sk.paragraph(["62%", "82%", "50%", "74%", "38%"], "100%", "ci-preview-skeleton")}</${tag}></details>`;
}

/** Attachments under a message's text: the image grid first, then file cards. */
export function attachmentsHtml(message, taskId = message?.taskId) {
  const list = Array.isArray(message?.attachments) ? message.attachments.filter((a) => a && a.id) : [];
  if (!list.length || message.deleted) return "";
  const images = list.filter(shownImage), files = list.filter((a) => !shownImage(a));
  let grid = "";
  if (images.length) {
    const shown = images.slice(0, 4), more = images.length - shown.length;
    const layout = ["", "one", "two", "three", "four"][shown.length];
    grid = `<div class="ci-grid" data-layout="${layout}" data-count="${images.length}" role="group" aria-label="${esc(images.length === 1 ? T("1 image", "รูป 1 รูป") : T(`${images.length} images`, `รูป ${images.length} รูป`))}">` +
      shown.map((att, i) => cellHtml(taskId, message.id, att, i, images.length, i === shown.length - 1 ? more : 0)).join("") + "</div>";
  }
  return `<div class="ci-atts">${grid}${files.length ? `<div class="ci-files">${files.map((f) => fileCardHtml(taskId, f, message.id)).join("")}</div>` : ""}</div>`;
}

// ---------------------------------------------------------------- Files panel

/** Every attachment posted in a conversation, newest first: [{ att, message }]. */
export function threadAttachments(thread) {
  const out = [];
  for (const m of Array.isArray(thread) ? thread : []) {
    if (m?.deleted) continue;
    for (const att of Array.isArray(m?.attachments) ? m.attachments : []) if (att?.id && !att.deletedAt) out.push({ att, message: m });
  }
  return out.sort((a, b) => (Number(b.message.createdAt) || 0) - (Number(a.message.createdAt) || 0));
}

const shortTime = (ts) => {
  const d = new Date(Number(ts));
  if (!Number.isFinite(d.getTime())) return "";
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString(chatTh() ? "th-TH" : undefined, today ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" });
};

/** Rows for the Files panel: badge, name, size · author · time, Open and Show in Finder; the row jumps to its post. */
export function attachmentRowsHtml(items, taskId, panel = false) {
  const reveal = revealLabel();
  return items.map(({ att, message }) => {
    const image = isImage(att), kind = image ? { type: "image", badge: (extOf(att.name) || "img").slice(0, 4).toUpperCase(), label: T("Image", "รูปภาพ") } : fileType(att.name, att.mime);
    const name = String(att.name || kind.label);
    const meta = [formatSize(att.size), personName(message.author), shortTime(message.createdAt)].filter(Boolean).join(" · ");
    return `<div class="ci-side-row" data-ci-side="${esc(att.id)}">
      <button type="button" class="ci-side-main" data-act="${panel && (image || panelFile(name) || previewable(att)) ? "panel-attachment" : "jump-question"}" data-id="${esc(message.id)}" data-file="${esc(att.id)}" title="${esc(panel && (image || panelFile(name) || previewable(att)) ? name : T(`Go to the message with ${name}`, `ไปที่ข้อความที่มี ${name}`))}">
        <span class="ci-badge" data-type="${kind.type}" aria-hidden="true">${icon(image ? "image" : "file", 15)}<b>${esc(kind.badge)}</b></span>
        <span class="ci-side-text"><strong>${esc(name)}</strong><small>${esc(meta)}</small></span></button>
      <button type="button" class="ci-file-btn is-icon" data-act="ci-file-open" data-task="${esc(taskId)}" data-id="${esc(att.id)}" title="${esc(T("Open", "เปิด"))}" aria-label="${esc(T(`Open ${name}`, `เปิด ${name}`))}">${icon("open", 12)}</button>
      <button type="button" class="ci-file-btn is-icon" data-act="ci-file-reveal" data-task="${esc(taskId)}" data-id="${esc(att.id)}" title="${esc(reveal)}" aria-label="${esc(reveal + ": " + name)}">${icon("folder", 12)}</button>
    </div>`;
  }).join("");
}

// ---------------------------------------------------------------- lightbox

/** Lightbox markup for { items, index } (images of one message). */
export function lightboxHtml(lb) {
  const n = lb.items.length, att = lb.items[lb.index] || {};
  const nav = (dir) => `<button type="button" class="ci-lb-nav is-${dir}" data-act="ci-lb-${dir}" aria-label="${esc(dir === "prev" ? T("Previous image", "รูปก่อนหน้า") : T("Next image", "รูปถัดไป"))}">${icon(dir === "prev" ? "left" : "right", 20)}</button>`;
  // A card's picture comes with its own data (`url`); a chat file is read, opened and shown by its ID.
  const files = att.url ? "" : `<button type="button" class="ci-lb-btn" data-act="ci-lb-open">${icon("open", 13)}<span>${esc(T("Open", "เปิด"))}</span></button>
        <button type="button" class="ci-lb-btn" data-act="ci-lb-reveal">${icon("folder", 13)}<span>${esc(revealLabel())}</span></button>`;
  return `<div class="ci-lb-bar">
      <span class="ci-lb-title"><strong id="ci-lb-title">${esc(att.name || T("Image", "รูปภาพ"))}</strong>${n > 1 ? `<small>${esc(T(`${lb.index + 1} of ${n}`, `${lb.index + 1} จาก ${n}`))}</small>` : ""}</span>
      <span class="ci-lb-acts">
        ${files}
        <button type="button" class="ci-lb-btn is-icon" data-act="ci-lb-close" aria-label="${esc(T("Close (Esc)", "ปิด (Esc)"))}" title="${esc(T("Close (Esc)", "ปิด (Esc)"))}">${icon("x", 15)}</button>
      </span></div>
    <div class="ci-lb-stage">${n > 1 ? nav("prev") : ""}
      <img class="ci-lb-img" ${att.url ? `src="${esc(att.url)}"` : `data-ci-img="${esc(att.id)}" data-task="${esc(lb.taskId)}"`} alt="${esc(att.name || "")}">
      ${n > 1 ? nav("next") : ""}</div>`;
}

/** Key handling: "close", a new index (wraps), or null for keys the lightbox ignores. */
export function lightboxKey(lb, key) {
  const n = lb?.items?.length || 0;
  if (key === "Escape") return "close";
  if (n < 2) return null;
  if (key === "ArrowRight") return (lb.index + 1) % n;
  if (key === "ArrowLeft") return (lb.index - 1 + n) % n;
  if (key === "Home") return 0;
  if (key === "End") return n - 1;
  return null;
}

// ---------------------------------------------------------------- clipboard and drop

/** Files from a paste event's clipboardData (images from screenshots, copied files). */
export function clipboardFiles(data) {
  const files = [...(data?.files || [])];
  if (files.length) return files;
  return [...(data?.items || [])].filter((it) => it.kind === "file").map((it) => it.getAsFile()).filter(Boolean);
}
export const dragHasFiles = (dt) => Boolean(dt) && [...(dt.types || [])].includes("Files");

// ---------------------------------------------------------------- the DOM side

/**
 * Wires the composer (attach button, paste, drag & drop, tray), lazy image loading, broken-image
 * fallback, file Open / Show in Finder and the lightbox. Returns the helpers app.js's message
 * submit needs.
 */
export function installChatImages({ state, invoke, announce = () => {}, showError = () => {}, doc = document, win = window }) {
  const convert = (path) => win.__TAURI__?.core?.convertFileSrc?.(path) || "";
  const formFor = (taskId) => doc.querySelector(`form[data-form="message"][data-task="${CSS.escape(String(taskId))}"]`);
  const activeForm = () => doc.querySelector('#sheet[open] form[data-form="message"]') || doc.querySelector('form[data-form="message"]');

  function load(taskId, id) {
    if (loaded.has(id)) return Promise.resolve(loaded.get(id));
    if (!inflight.has(id)) {
      inflight.set(id, Promise.resolve(invoke("attachment.get", { taskId, id, dataUrl: true })).then((r) => {
        const url = r?.dataUrl || (r?.path ? convert(r.path) : "");
        if (!url) throw new Error(T("This image is not on this device yet.", "รูปนี้ยังไม่อยู่ในเครื่องนี้"));
        if (loaded.size > 300) loaded.delete(loaded.keys().next().value);
        loaded.set(id, url);
        failed.delete(id);
        return url;
      }).finally(() => inflight.delete(id)));
    }
    return inflight.get(id);
  }

  function markBroken(id, error) {
    failed.set(id, errorText(error));
    for (const cell of doc.querySelectorAll(`[data-ci-cell="${CSS.escape(id)}"]:not(.is-broken)`)) {
      const att = attachmentById(id) || { id, name: cell.querySelector("img")?.alt || "" };
      cell.classList.add("is-broken");
      cell.removeAttribute("style");
      cell.innerHTML = brokenHtml(cell.querySelector("img")?.dataset.task || "", att);
    }
    const lbImg = lightbox?.querySelector(`.ci-lb-img[data-ci-img="${CSS.escape(id)}"]`);
    if (lbImg) lbImg.replaceWith(Object.assign(doc.createElement("div"), { className: "ci-lb-broken", innerHTML: brokenHtml(lbImg.dataset.task, attachmentById(id) || { id, name: lbImg.alt }) }));
  }

  function attachmentById(id) {
    for (const m of state.thread || []) for (const a of m.attachments || []) if (a?.id === id) return a;
    return null;
  }

  function show(img) {
    const id = img.dataset.ciImg, url = loaded.get(id);
    if (url) { if (img.getAttribute("src") !== url) img.src = url; return; }
    if (failed.has(id)) { markBroken(id, failed.get(id)); return; }
    img.dataset.loading = "true";
    load(img.dataset.task, id).then((u) => { for (const el of doc.querySelectorAll(`img[data-ci-img="${CSS.escape(id)}"]`)) { el.src = u; delete el.dataset.loading; } })
      .catch((e) => markBroken(id, e));
  }

  // Lazy: an image starts loading when it nears the viewport.
  const io = typeof win.IntersectionObserver === "function"
    ? new win.IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); show(e.target); } }, { rootMargin: "400px 0px" })
    : null;

  function hydrate() {
    for (const img of doc.querySelectorAll("img[data-ci-img]:not([src]):not([data-watch])")) {
      if (loaded.has(img.dataset.ciImg) || failed.has(img.dataset.ciImg) || !io || img.classList.contains("ci-lb-img")) show(img);
      else { img.dataset.watch = "1"; io.observe(img); }
    }
    for (const tray of doc.querySelectorAll("[data-ci-tray]")) paintTray(tray);
  }

  function paintTray(tray) {
    const taskId = tray.dataset.ciTray, items = pendingItems(taskId);
    const html = trayHtml(items);
    if (tray._ci !== html) { tray.innerHTML = html; tray._ci = html; }
    tray.hidden = !items.length;
    const form = tray.closest("form");
    const text = form?.querySelector("textarea[name=body]");
    // A post may be files only: the text is optional while a file is ready to send.
    if (text) text.required = !readyAttachments(taskId).length;
  }
  const repaintTrays = () => { for (const tray of doc.querySelectorAll("[data-ci-tray]")) paintTray(tray); };

  new win.MutationObserver(hydrate).observe(doc.body, { childList: true, subtree: true });

  async function attach(taskId, files) {
    const before = pendingItems(taskId).filter((i) => i.status !== "error").length;
    if (before >= MAX_FILES) { announce(T(`Up to ${MAX_FILES} files per message.`, `แนบได้สูงสุด ${MAX_FILES} ไฟล์ต่อข้อความ`)); return; }
    const res = await addFiles(taskId, files, { invoke, load, onChange: repaintTrays });
    if (res.skipped) announce(T(`Up to ${MAX_FILES} files per message. ${res.skipped} not added.`, `แนบได้สูงสุด ${MAX_FILES} ไฟล์ต่อข้อความ ไม่ได้เพิ่ม ${res.skipped} ไฟล์`));
    const items = pendingItems(taskId), ok = items.filter((i) => i.status === "ready").length, bad = items.filter((i) => i.status === "error").length;
    announce(bad ? T(`${ok} ready, ${bad} could not be attached.`, `พร้อมส่ง ${ok} ไฟล์ แนบไม่ได้ ${bad} ไฟล์`) : T(`${ok} ready to send.`, `พร้อมส่ง ${ok} ไฟล์`));
  }

  // Attach button: the system file dialog through a hidden <input type=file>.
  const picker = Object.assign(doc.createElement("input"), { type: "file", multiple: true, hidden: true, id: "ci-picker", tabIndex: -1 });
  picker.setAttribute("aria-hidden", "true");
  doc.body.append(picker);
  picker.addEventListener("change", () => {
    const files = [...picker.files], taskId = picker.dataset.task;
    picker.value = "";
    if (files.length && taskId) attach(taskId, files).catch(showError);
    formFor(taskId)?.querySelector("textarea")?.focus();
  });

  // Paste: ⌘V / Ctrl V of a screenshot or copied file in the composer.
  doc.addEventListener("paste", (e) => {
    const form = e.target?.closest?.('form[data-form="message"]');
    if (!form) return;
    const files = clipboardFiles(e.clipboardData);
    if (!files.length) return;
    e.preventDefault();
    attach(form.dataset.task, files).catch(showError);
  });

  // Drag & drop onto the open conversation (browser drag events).
  const zone = (t) => t?.closest?.("#sheet .live-desk.conv");
  let dropZone = null;
  const setDrop = (el) => {
    if (dropZone === el) return;
    dropZone?.classList.remove("ci-dropping");
    dropZone = el;
    if (el) { el.classList.add("ci-dropping"); el.dataset.ciDrop = T("Drop files to attach", "วางไฟล์เพื่อแนบ"); }
  };
  doc.addEventListener("dragover", (e) => {
    const z = zone(e.target);
    if (!z || !dragHasFiles(e.dataTransfer) || !z.querySelector('form[data-form="message"]')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    setDrop(z);
  });
  doc.addEventListener("dragleave", (e) => { if (dropZone && !dropZone.contains(e.relatedTarget)) setDrop(null); });
  doc.addEventListener("drop", (e) => {
    const z = zone(e.target), form = z?.querySelector('form[data-form="message"]');
    setDrop(null);
    if (!form || !dragHasFiles(e.dataTransfer)) return;
    e.preventDefault();
    attach(form.dataset.task, [...e.dataTransfer.files]).catch(showError);
  });
  // In the app, Tauri takes OS file drops (dragDropEnabled) and reports paths instead.
  const listen = win.__TAURI__?.event?.listen;
  if (listen) {
    const conv = () => doc.querySelector("#sheet[open] .live-desk.conv");
    Promise.resolve(listen("tauri://drag-enter", () => { const z = conv(); if (z?.querySelector('form[data-form="message"]')) setDrop(z); })).catch(() => {});
    Promise.resolve(listen("tauri://drag-leave", () => setDrop(null))).catch(() => {});
    Promise.resolve(listen("tauri://drag-drop", (ev) => {
      setDrop(null);
      const form = conv()?.querySelector('form[data-form="message"]'), paths = ev?.payload?.paths || [];
      if (form && paths.length) attach(form.dataset.task, paths.map((path) => ({ path }))).catch(showError);
    })).catch(() => {});
  }

  // Broken image files (e.g. an asset URL that fails) show the fallback card.
  doc.addEventListener("error", (e) => {
    const img = e.target;
    if (img?.tagName === "IMG" && img.dataset?.ciImg && img.getAttribute("src")) { loaded.delete(img.dataset.ciImg); markBroken(img.dataset.ciImg, T("Couldn't load this image.", "โหลดรูปนี้ไม่ได้")); }
  }, true);

  // Text file previews load when opened.
  doc.addEventListener("toggle", async (e) => {
    const d = e.target;
    if (!d?.matches?.("details.ci-preview") || !d.open || d.dataset.ready) return;
    const body = d.querySelector(".ci-preview-body");
    d.dataset.ready = "1";
    try {
      // Item 4 (KJ's real use): attachment.get returns a text file's content as `text` (it
      // never sends a dataUrl for text), so small Markdown, CSV and JSON files preview here.
      const r = d.dataset.lfPath
        ? await invoke("file.previewLocated", { taskId: d.dataset.task, messageId: d.dataset.message, path: d.dataset.lfPath })
        : await invoke("attachment.get", { taskId: d.dataset.task, id: d.dataset.ciPreview, dataUrl: true, ...(d.dataset.sheet ? { sourceText: true } : {}) });
      const text = typeof r?.text === "string" ? r.text : decodeDataUrl(r?.dataUrl);
      body.removeAttribute?.("aria-busy");
      if (text == null) body.textContent = T("No preview on this device. Open the file to read it.", "ดูตัวอย่างในเครื่องนี้ไม่ได้ เปิดไฟล์เพื่ออ่าน");
      else if (d.dataset.sheet) showSheet(body, d.dataset.sheet, text, r.truncated);
      // Markdown renders through file-preview's allowlist check (escaped text if anything slips).
      else if (d.dataset.md === "1") {
        const shown = clip(text), cut = shown !== String(text).replace(/\r\n/g, "\n");
        body.innerHTML = safeMarkdown(shown) + (cut ? `<p class="ci-preview-more">${esc(T("Showing the start. Open to read all of it.", "แสดงเฉพาะช่วงต้น เปิดไฟล์เพื่ออ่านทั้งหมด"))}</p>` : "");
      }
      else body.textContent = clip(text);
    } catch (err) {
      delete d.dataset.ready;
      body.removeAttribute?.("aria-busy");
      body.textContent = errorText(err);
    }
  }, true);

  // ---- lightbox
  let lightbox = null, lb = null, returnTo = null;
  function ensureLightbox() {
    if (lightbox) return lightbox;
    lightbox = doc.createElement("dialog");
    lightbox.id = "ci-lightbox";
    lightbox.className = "ci-lightbox";
    lightbox.setAttribute("aria-labelledby", "ci-lb-title");
    lightbox.addEventListener("cancel", (e) => { e.preventDefault(); closeLightbox(); });
    lightbox.addEventListener("keydown", (e) => {
      const next = lightboxKey(lb, e.key);
      if (next === null || (e.key !== "Escape" && e.target.closest?.("button") && ["Home", "End"].includes(e.key))) return;
      e.preventDefault();
      e.stopPropagation();
      if (next === "close") closeLightbox();
      else go(next);
    });
    lightbox.addEventListener("click", (e) => { if (e.target === lightbox || e.target.classList?.contains("ci-lb-stage")) closeLightbox(); });
    doc.body.append(lightbox);
    return lightbox;
  }
  function paintLightbox(focusSel) {
    lightbox.innerHTML = lightboxHtml(lb);
    hydrate();
    lightbox.querySelector(focusSel || '[data-act="ci-lb-close"]')?.focus();
  }
  function openLightbox(button) {
    const message = (state.thread || []).find((m) => m.id === button.dataset.message);
    const items = (message?.attachments || []).filter(shownImage);
    if (!items.length) return;
    returnTo = { message: button.dataset.message, id: button.dataset.id };
    lb = { taskId: button.dataset.task, items, index: Math.min(Number(button.dataset.index) || 0, items.length - 1) };
    ensureLightbox();
    if (!lightbox.open) lightbox.showModal();
    paintLightbox();
  }
  /** Pictures that are already here: `[{id, name, url}]`. `back` gets the focus afterwards. */
  function showPictures(items, index, back) {
    returnTo = { back };
    lb = { taskId: "", items, index };
    ensureLightbox();
    if (!lightbox.open) lightbox.showModal();
    paintLightbox();
  }
  function go(index) {
    lb.index = index;
    const on = doc.activeElement?.dataset?.act;
    paintLightbox(on && on.startsWith("ci-lb-") ? `[data-act="${on}"]` : null);
  }
  function closeLightbox() {
    if (lightbox?.open) lightbox.close();
    lb = null;
    if (returnTo?.back) doc.querySelector(returnTo.back)?.focus({ preventScroll: true });
    else if (returnTo) doc.querySelector(`[data-act="ci-view"][data-message="${CSS.escape(returnTo.message)}"][data-id="${CSS.escape(returnTo.id)}"]`)?.focus({ preventScroll: true });
    returnTo = null;
  }

  async function fileAction(op, taskId, id) {
    try { await (op === "attachment.reveal" ? invoke("attachment.reveal", { taskId, id }) : invoke("attachment.open", { taskId, id })); }
    catch (e) { showError(e); }
  }

  doc.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-act]");
    const act = b?.dataset.act;
    if (!act || !act.startsWith("ci-")) return;
    e.preventDefault();
    if (act === "ci-attach") {
      picker.dataset.task = b.dataset.task || b.closest("form")?.dataset.task || "";
      if (pendingItems(picker.dataset.task).filter((i) => i.status !== "error").length >= MAX_FILES) { announce(T(`Up to ${MAX_FILES} files per message.`, `แนบได้สูงสุด ${MAX_FILES} ไฟล์ต่อข้อความ`)); return; }
      picker.click();
    } else if (act === "ci-remove") {
      const form = b.closest('form[data-form="message"]');
      const gone = form && removePending(form.dataset.task, b.dataset.id);
      repaintTrays();
      if (gone) announce(T(`Removed ${gone.name}.`, `นำ ${gone.name} ออกแล้ว`));
      (form?.querySelector(".ci-pend-x") || form?.querySelector("textarea"))?.focus();
    } else if (act === "ci-retry") {
      failed.delete(b.dataset.id);
      loaded.delete(b.dataset.id);
      const att = attachmentById(b.dataset.id);
      for (const cell of doc.querySelectorAll(`[data-ci-cell="${CSS.escape(b.dataset.id)}"]`)) {
        cell.classList.remove("is-broken");
        const grid = cell.closest(".ci-grid"), message = cell.closest("[data-message]")?.dataset.message || "";
        const cells = grid ? [...grid.querySelectorAll("[data-ci-cell]")] : [cell];
        const i = cells.indexOf(cell), total = Number(grid?.dataset.count) || 1;
        const tmp = doc.createElement("div");
        tmp.innerHTML = cellHtml(b.dataset.task, message, att || { id: b.dataset.id, name: "" }, i, total, i === cells.length - 1 ? total - cells.length : 0);
        cell.replaceWith(tmp.firstElementChild);
      }
      if (lb && lightbox?.open) paintLightbox();
      hydrate();
      doc.querySelector(`[data-act="ci-view"][data-id="${CSS.escape(b.dataset.id)}"]`)?.focus({ preventScroll: true });
    } else if (act === "ci-view") openLightbox(b);
    else if (act === "ci-lb-close") closeLightbox();
    else if (act === "ci-lb-prev" && lb) go(lightboxKey(lb, "ArrowLeft"));
    else if (act === "ci-lb-next" && lb) go(lightboxKey(lb, "ArrowRight"));
    else if (act === "ci-lb-open" && lb) fileAction("attachment.open", lb.taskId, lb.items[lb.index].id);
    else if (act === "ci-lb-reveal" && lb) fileAction("attachment.reveal", lb.taskId, lb.items[lb.index].id);
    else if (act === "ci-file-open") fileAction("attachment.open", b.dataset.task, b.dataset.id);
    else if (act === "ci-file-reveal") fileAction("attachment.reveal", b.dataset.task, b.dataset.id);
  });

  hydrate();
  return {
    /** Attachments to send with a post; throws while files are still uploading. */
    forPost(taskId) {
      if (isUploading(taskId)) throw new Error(T("Wait for the files to finish uploading.", "รอให้อัปโหลดไฟล์เสร็จก่อน"));
      return readyAttachments(taskId);
    },
    selectDraft(taskId, key) {
      if (key) activeDraft.set(String(taskId), key);
      else activeDraft.delete(String(taskId));
      repaintTrays();
    },
    posted(taskId, key = uploadKey(taskId)) { pending.delete(key); repaintTrays(); },
    attach,
    showPictures,
  };
}

function decodeDataUrl(url) {
  const m = /^data:[^,]*?(;base64)?,(.*)$/s.exec(String(url || ""));
  if (!m) return null;
  try {
    if (!m[1]) return decodeURIComponent(m[2]);
    const bin = atob(m[2]);
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch { return null; }
}
function showSheet(body, format, text, truncated) {
  const raw = String(text).replace(/\r\n?/g, "\n");
  const shown = raw.split("\n", 40).join("\n").slice(0, 4000);
  const cut = shown.length < raw.length;
  // Parse complete rows only, including a record ending exactly at the line limit.
  const part = cut && raw[shown.length] === "\n" ? shown + "\n" : shown;
  const table = csvPreview(part, separatorFor("." + format), cut || truncated);
  const more = cut || truncated || table.limited;
  const source = '<pre class="ci-csv-source">' + esc(shown) + '</pre>';
  const note = more ? '<p class="ci-preview-more">' + esc(T("Showing the start. Open to read all of it.", "แสดงเฉพาะช่วงต้น เปิดไฟล์เพื่ออ่านทั้งหมด")) + '</p>' : "";
  if (!table.rows?.length) {
    body.innerHTML = (table.invalid ? '<p>' + esc(L("Invalid CSV quotes. Showing source.")) + '</p>' : "") + source + note;
  } else {
    const button = (label, on) => '<button type="button" class="fp-format" aria-pressed="' + on + '">' + esc(L(label)) + '</button>';
    body.innerHTML = '<div class="fp-formats" role="group" aria-label="' + esc(L("Reading format")) + '">' +
      button("Table", true) + button("Source", false) + '</div><div class="ci-csv-grid" tabindex="0">' +
      csvTable(table.rows, table.width, format.toUpperCase()) + '</div><div hidden>' + source + '</div>' + note;
    const [bar, grid, original] = body.children;
    const hint = body.ownerDocument?.createElement("span");
    if (hint) {
      hint.className = "ci-csv-grid-hint";
      hint.textContent = T("Scroll for more columns →", "เลื่อนดูคอลัมน์เพิ่มเติม →");
      bar.after(hint);
      const updateHint = () => { hint.hidden = grid.hidden || grid.scrollWidth <= grid.clientWidth + grid.scrollLeft + 1; };
      grid.addEventListener("scroll", updateHint, { passive: true });
      new ResizeObserver(updateHint).observe(grid);
    }
    bar.addEventListener("click", (event) => {
      const b = event.target.closest("button");
      if (!b) return;
      grid.hidden = b === bar.lastElementChild;
      original.hidden = !grid.hidden;
      for (const item of bar.children) item.setAttribute("aria-pressed", String(item === b));
    });
  }
}

const clip = (text) => {
  const lines = String(text).split(/\r?\n/).slice(0, 40).join("\n");
  return lines.length > 4000 ? lines.slice(0, 4000) + "…" : lines;
};
export { decodeDataUrl };
