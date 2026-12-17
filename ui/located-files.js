// Files an agent's post names by path (KJ's real use: Loki finished and posted only
// "Files in emblem-ws/share-resources/tennis-brothers/: …pdf, …md, …png. Full path: …").
// Agents should attach deliverables (`century-board post --file PATH`); as a fallback, the
// files such a post names that exist on this device inside the card's project folder show as
// file cards with Open and Show in Finder, like attachments.
//
// Backend: `file.located {taskId, messageId}` → [{path, name, size}] (checked there: agents'
// posts only, inside the project, document / image / media types only) and
// `file.openLocated {taskId, messageId, path, reveal?}`; small text files have a Preview
// (`file.previewLocated`, chat-images.js). Results are cached per post; the
// thread repaints when they arrive. Everything is escaped.
import { esc, icon } from "./visuals.js";
import { chatTh } from "./chat-th.js";
import { panelFile, sourceFile, fileType, formatSize, previewable, previewHtml, revealLabel } from "./chat-images.js";

const T = (en, th) => (chatTh() ? th : en);
const FILE_HINT = /[\w-]\.(?:mdx|htm|html|rs|js|mjs|cjs|ts|mts|cts|tsx|jsx|css|scss|less|vue|svelte|py|go|c|cc|cpp|h|hpp|cs|java|kt|swift|rb|php|sh|ps1|sql|jsonl|jsonc|yaml|yml|toml|xml|svg|ini|lock|diff|patch|pdf|md|markdown|txt|csv|tsv|json|log|rtf|png|jpe?g|gif|webp|heic|bmp|tiff?|docx?|xlsx?|pptx?|od[tsp]|pages|numbers|key|epub|mp3|wav|m4a|mp4|mov|webm|zip)\b/i;

/** Rows per message id: undefined = not asked yet, null = asking, [] = none. */
export const located = new Map();
let ask = null;

/** Whether an agent's post may name files worth looking up. */
export const namesFiles = (m) => Boolean(m?.sessionId && !m.deleted && FILE_HINT.test(String(m.body || "")));

/** The file cards under an agent's post (empty until the lookup answered, or when none exist). */
export function locatedFilesHtml(message, taskId = message?.taskId) {
  if (!namesFiles(message)) return "";
  const rows = located.get(message.id);
  if (rows === undefined) { ask?.(message, taskId); return ""; }
  const attached = new Set((message.attachments || []).map((a) => a?.name));
  const list = (rows || []).filter((r) => !attached.has(r.name));
  if (!list.length) return "";
  const reveal = revealLabel();
  const cards = list.map((r) => {
    const kind = fileType(r.name), name = String(r.name || "");
    const data = `data-task="${esc(taskId)}" data-message="${esc(message.id)}" data-path="${esc(r.path)}"`;
    const external = T("Open in default app", "เปิดด้วยแอปเริ่มต้น");
    const panel = panelFile(name);
    const open = panel ? `<button type="button" class="ci-file-btn" data-act="panel-located" data-task="${esc(taskId)}" data-id="${esc(message.id)}" data-file="${esc(r.path)}" data-name="${esc(name)}" aria-label="${esc(T(`Open ${name} in Century`, `เปิด ${name} ใน Century`))}">${icon("panel", 13)}<span>${esc(T("Open", "เปิด"))}</span></button>` +
      (sourceFile(name) ? "" : `<button type="button" class="ci-file-btn is-icon" data-act="lf-open" ${data} title="${esc(external)}" aria-label="${esc(external + ": " + name)}">${icon("open", 12)}</button>`)
      : `<button type="button" class="ci-file-btn" data-act="lf-open" ${data} aria-label="${esc(T(`Open ${name}`, `เปิด ${name}`))}">${icon("open", 12)}<span>${esc(T("Open", "เปิด"))}</span></button>`;
    return `<div class="ci-file lf-file" data-type="${kind.type}"><span class="ci-badge" data-type="${kind.type}" aria-hidden="true">${icon("file", 18)}<b>${esc(kind.badge)}</b></span>` +
      `<span class="ci-file-text"><strong title="${esc(r.path)}">${esc(name)}</strong><small>${esc([kind.label, formatSize(r.size)].filter(Boolean).join(" · "))}</small></span>` +
      `<span class="ci-file-acts">${open}` +
      `<button type="button" class="ci-file-btn is-icon" data-act="lf-reveal" ${data} title="${esc(reveal)}" aria-label="${esc(reveal + ": " + name)}">${icon("folder", 13)}</button></span>` +
      (previewable({name, size: r.size}) ? previewHtml(name, `data-ci-preview="" data-lf-path="${esc(r.path)}" data-task="${esc(taskId)}" data-message="${esc(message.id)}"`) : "") + `</div>`;
  }).join("");
  return `<div class="ci-atts lf" role="group" aria-label="${esc(T("Files this post names, on this device", "ไฟล์ที่โพสต์นี้พูดถึง บนเครื่องนี้"))}"><small class="lf-label">${esc(T("On this device", "บนเครื่องนี้"))}</small>${cards}</div>`;
}

export function installLocatedFiles({ invoke, repaint, announce }) {
  ask = (message, taskId) => {
    located.set(message.id, null);
    invoke("file.located", { taskId, messageId: message.id })
      .then((rows) => { located.set(message.id, Array.isArray(rows) ? rows : []); if (Array.isArray(rows) && rows.length) repaint(); })
      .catch(() => located.set(message.id, []));
  };
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.('[data-act="lf-open"], [data-act="lf-reveal"]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      await invoke("file.openLocated", { taskId: b.dataset.task, messageId: b.dataset.message, path: b.dataset.path, reveal: b.dataset.act === "lf-reveal" });
    } catch (err) {
      announce(String(err?.message || err), true);
    }
  }, true);
}
