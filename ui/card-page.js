// A Space board card as a page (design: designs/one-taskboard/card-page): what it is about, who has
// it, and one timeline of comments, sources, evidence, reviews and moves, with a box to add to it.
// The relay keeps the timeline (`cardActivity` in the Space detail); an older relay keeps the dialog
// of space-cards.js. Editing the title and notes, and deleting, stay in that dialog.
//
// Rendering is a pure function of the state; installCardPage at the bottom reads and writes.
// Every relay or user value goes through esc() or the reader's Markdown (no HTML, no live links).
import { ago, esc, icon } from "./visuals.js";
import { agentFace } from "./faces.js";
import { inlineMarkdown } from "./reader.js";
import { stageRing } from "./sidebar.js";
import { T, personName } from "./chat-th.js";
import { clipboardFiles, formatSize, readDataUrl } from "./chat-images.js";
import * as sk from "./skeleton.js";
import { cardIssueChips, cardNotes, cardResult, resultHtml } from "./agent-work.js";

export const hasActivity = (detail) => Number(detail?.cardActivity) >= 1;
const STAGES = { open: ["Open", "รอทำ"], in_progress: ["In progress", "กำลังทำ"], review: ["In review", "รอตรวจ"], done: ["Done", "เสร็จแล้ว"] };
const stageName = (stage) => (Object.hasOwn(STAGES, stage) ? T(...STAGES[stage]) : stage);
/** Pictures as evidence (a relay with `cardPictures`): what one note takes, and what a picture may be. */
const PICTURES = 4, PICTURE_BYTES = 10 * 1024 * 1024, PICTURE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif"];
const KINDS = ["comment", "source", "evidence", "review"];
const GLYPH = { comment: "chat", source: "branch", evidence: "check", review: "shield" };
const kindName = (kind) => ({ comment: T("Comment", "ความเห็น"), source: T("Source", "ที่มา"), evidence: T("Evidence", "หลักฐาน"), review: T("Review", "รีวิว") })[kind];

/** The card the page shows, or null: the board shows then. */
export function openCard(s, detail) {
  const at = s.cardPage;
  if (!at || at.spaceId !== s.activeSpaceId || !hasActivity(detail)) return null;
  return (detail.boardCards || []).find((c) => c.id === at.cardId) || null;
}

function face(name, detail) {
  for (const d of detail.devices || []) for (const a of d.agents || []) if (a?.name === name) return agentFace(a, "tiny");
  return `<span class="cp-face" aria-hidden="true">${esc((personName(name) || "?").trim().slice(0, 2).toUpperCase())}</span>`;
}

/** On a board card: how many notes it has, and the last review. */
export function noteCount(card) {
  const n = Number(card.notes) || 0;
  if (!n) return "";
  const review = ["approved", "changes"].includes(card.review) ? card.review : "";
  const words = T(`${n} notes`, `${n} ข้อความ`) + (review ? ", " + (review === "approved" ? T("approved", "ให้ผ่านแล้ว") : T("changes asked for", "ขอให้แก้")) : "");
  return `<span class="cp-count" title="${words}" aria-label="${words}"${review ? ` data-review="${review}"` : ""}>${icon(review === "approved" ? "check" : "chat", 12)}${n}</span>`;
}

/** Under a chat post that names cards of this Space (a brief, a note, "claimed …"): a way to each. */
export function cardChips(s, body) {
  if (!s.activeSpaceId || s.spaceDetail?.space?.id !== s.activeSpaceId || !hasActivity(s.spaceDetail)) return "";
  const text = String(body || "");
  // Short IDs would match ordinary words; the relay's and the agents' are long.
  return (s.spaceDetail.boardCards || []).filter((c) => c.id.length >= 12 && text.includes(c.id)).slice(0, 4)
    .map((c) => `<button type="button" class="cp-chip" data-act="cp-open" data-id="${esc(c.id)}" title="${T("Open the card", "เปิดการ์ด")}">${stageRing(c.stage)}<span>${esc(c.title)}</span></button>`).join("");
}

const clock = (at) => {
  const d = new Date(at);
  return Number.isFinite(d.getTime()) ? `<time datetime="${d.toISOString()}" title="${esc(d.toLocaleString())}">${esc(ago(at, T("", "th") === "th"))}</time>` : "";
};

function linkRow(link) {
  const web = /^https?:\/\//i.test(link.url || "");
  const where = web ? link.url.replace(/^https?:\/\//i, "") : link.path || "";
  if (!where) return "";
  const pr = web && /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(pull|issues|commit)\/([0-9a-f]+)/i.exec(link.url);
  const name = link.label || (pr ? `${pr[1]} ${pr[2] === "commit" ? pr[3].slice(0, 7) : "#" + pr[3]}` : where);
  const inside = `${icon(web ? "branch" : "file", 15)}<strong>${esc(name)}</strong><span class="cp-where mono">${esc(name === where ? "" : where)}</span>`;
  // Only a file every computer has can be opened here; another path is text.
  const file = !web && /^(?:docs|rules|share-resources)\//.test(where);
  if (!web && !file) return `<div class="cp-link">${inside}</div>`;
  return `<button type="button" class="cp-link" data-act="${web ? "cp-open-link" : "cp-open-file"}" data-id="${esc(web ? link.url : where)}" title="${esc(web ? link.url : where)}">${inside}${icon("open", 13)}</button>`;
}

/** `shots`: what was read so far, `{ [id]: { url } | { error } }`. */
function pictureHtml(p, shots) {
  const shot = shots?.[p.id], name = esc(p.name);
  const inside = shot?.url ? `<button type="button" class="cp-shot-b" data-act="cp-picture" data-id="${esc(p.id)}" aria-label="${T("Look at", "ดู")} ${name}"><img src="${esc(shot.url)}" alt="${name}" /></button>`
    : shot?.error ? `<p class="sx-error" role="alert">${esc(shot.error)} <button type="button" class="sx-ghost" data-act="cp-picture-retry" data-id="${esc(p.id)}">${T("Try again", "ลองอีกครั้ง")}</button></p>`
      : `<div class="cp-shot-w">${sk.region(T("Loading the picture…", "กำลังโหลดรูป…"), sk.line("40%"))}</div>`;
  return `<figure class="cp-shot">${inside}<figcaption translate="no">${name}, ${formatSize(p.size)}</figcaption></figure>`;
}

function event(x, detail, mine, shots) {
  const who = `<strong>${esc(personName(x.author) || T("Someone", "ใครบางคน"))}</strong>`;
  const line = (pic, words, more = "", cls = "") => `<li class="cp-ev${cls}"><span class="cp-pic">${pic}</span><div class="cp-ev-h">${who}<span>${words}</span>${more}${clock(x.createdAt)}</div>`;
  if (x.kind === "move") return line(stageRing(x.to), T(`moved it from ${esc(stageName(x.from))} to <b>${esc(stageName(x.to))}</b>`, `ย้ายจาก ${esc(stageName(x.from))} ไป <b>${esc(stageName(x.to))}</b>`), "", " is-small") + "</li>";
  if (x.kind === "assign") return line(icon("people", 14), x.to ? T(`gave it to <b>${esc(x.to)}</b>`, `มอบให้ <b>${esc(x.to)}</b>`) : T("took everyone off it", "เอาผู้รับผิดชอบออก"), "", " is-small") + "</li>";
  const words = x.kind === "review"
    ? (x.verdict === "approved" ? `<b class="cp-ok">${icon("check", 13)}${T("approved", "ให้ผ่าน")}</b>` : `<b class="cp-warn">${T("asks for changes", "ขอให้แก้")}</b>`)
    : { source: T("linked a source", "เพิ่มที่มา"), evidence: T("added evidence", "เพิ่มหลักฐาน") }[x.kind] || T("commented", "แสดงความเห็น");
  const remove = mine ? `<button type="button" class="cp-x" data-act="cp-remove" data-id="${esc(x.id)}" aria-label="${T("Remove this note", "ลบข้อความนี้")}" title="${T("Remove this note", "ลบข้อความนี้")}">${icon("trash", 13)}</button>` : "";
  return line(face(x.author, detail), words, remove) +
    (x.body ? `<div class="cp-body" translate="no">${inlineMarkdown(x.body)}</div>` : "") +
    (x.pictures || []).map((p) => pictureHtml(p, shots)).join("") + (x.links || []).map(linkRow).join("") + "</li>";
}

function writeBox(s, at, detail) {
  const kind = KINDS.includes(at.kind) ? at.kind : "comment";
  const hint = { comment: T("Write a comment", "เขียนความเห็น"), source: T("What is this source? (optional)", "ที่มานี้คืออะไร (ไม่บังคับ)"),
    evidence: T("What does it show? Test results, numbers…", "แสดงอะไร เช่น ผลเทสต์ ตัวเลข…"), review: T("What did you check, or what should change?", "ตรวจอะไรแล้ว หรืออยากให้แก้อะไร") }[kind];
  const tabs = KINDS.map((id) => `<button type="button" data-act="cp-kind" data-id="${id}" aria-pressed="${id === kind}">${icon(GLYPH[id], 13)}${kindName(id)}</button>`).join("");
  const link = kind === "source" || kind === "evidence"
    ? `<input name="link" maxlength="2000" autocomplete="off" spellcheck="false" data-draft="cp-link:${esc(at.cardId)}" aria-label="${T("Address or file", "ลิงก์หรือไฟล์")}" placeholder="${T("https://… or a file such as share-resources/report.md", "https://… หรือไฟล์ เช่น share-resources/report.md")}"${kind === "source" ? " required" : ""} />` : "";
  const busy = at.sending ? " disabled" : "", takes = kind === "evidence" && Number(detail.cardPictures) >= 1, picked = takes ? at.pictures || [] : [];
  const add = takes ? `<button type="button" class="button" data-act="cp-add-picture"${busy || picked.length >= PICTURES ? " disabled" : ""}>${icon("image", 14)}${T("Add a picture", "เพิ่มรูป")}</button>` : "";
  const list = picked.length ? `<ul class="cp-picked">${picked.map((p) => `<li><img src="${esc(p.url)}" alt="" /><span><strong>${esc(p.name)}</strong><small>${formatSize(p.size)}</small></span><button type="button" class="sx-ghost" data-act="cp-drop-picture" data-id="${esc(p.key)}" aria-label="${T("Remove", "เอาออก")} ${esc(p.name)}"${busy}>${T("Remove", "เอาออก")}</button></li>`).join("")}</ul>` : "";
  const send = kind === "review"
    ? `<button type="submit" class="button" name="verdict" value="changes"${busy}>${T("Ask for changes", "ขอให้แก้")}</button><button type="submit" class="button primary" name="verdict" value="approved"${busy}>${icon("check", 14)}${T("Approve", "ให้ผ่าน")}</button>`
    : `<button type="submit" class="button primary"${busy}>${at.sending ? T("Sending…", "กำลังส่ง…") : { comment: T("Comment", "ส่งความเห็น"), source: T("Add source", "เพิ่มที่มา"), evidence: T("Add evidence", "เพิ่มหลักฐาน") }[kind]}</button>`;
  return `<form class="cp-write" data-form="card-note" data-kind="${kind}"><div class="sx-seg" role="group" aria-label="${T("What to add", "จะเพิ่มอะไร")}">${tabs}</div>` +
    `<textarea name="body" rows="2" maxlength="8000" data-draft="cp-body:${esc(at.cardId)}" aria-label="${esc(hint)}" placeholder="${esc(hint)}"></textarea>${add ? `<div class="cp-attach">${link}${add}</div>${list}` : link}` +
    `<div class="cp-write-f">${at.error ? `<p class="sx-error" role="alert">${esc(at.error)}</p>` : `<span class="cp-tip">${T("Everyone in the Space sees this on every computer.", "ทุกคนใน Space เห็นได้จากทุกเครื่อง")}</span>`}${send}</div></form>`;
}

export function cardPage(s, detail, card) {
  const at = s.cardPage, data = at.data;
  const rows = data?.activity || [];
  const wanted = KINDS.includes(at.show) ? at.show : "all";
  const shown = wanted === "all" ? rows : rows.filter((x) => x.kind === wanted);
  const me = s.settings?.userName || "You";
  const canManage = detail.canManage !== false;
  const count = (kind) => rows.filter((x) => x.kind === kind).length;
  const filter = `<select class="cp-show" data-cp-show aria-label="${T("Show", "แสดง")}"><option value="all">${T("All activity", "ทั้งหมด")}</option>${KINDS.map((k) => `<option value="${k}"${wanted === k ? " selected" : ""}>${kindName(k)} (${count(k)})</option>`).join("")}</select>`;
  const created = card.createdAt ? `<li class="cp-ev is-small"><span class="cp-pic">${icon("plus", 14)}</span><div class="cp-ev-h"><strong>${esc(personName(card.author) || T("Someone", "ใครบางคน"))}</strong><span>${T("added this card", "เพิ่มการ์ดนี้")}</span>${clock(card.createdAt)}</div></li>` : "";
  const list = data
    ? (data.more ? `<p class="cp-tip">${T("Only the newest 500 are shown.", "แสดงเฉพาะ 500 รายการล่าสุด")}</p>` : "") +
      `<ol class="cp-events">${wanted === "all" && !data.more ? created : ""}${shown.map((x) => event(x, detail, canManage && !x.authorId && x.author === me && !["move", "assign"].includes(x.kind), at.shots)).join("")}</ol>` +
      (!shown.length && wanted !== "all" ? `<p class="cp-tip">${T("Nothing of this kind yet.", "ยังไม่มีรายการแบบนี้")}</p>` : "")
    : at.loadError ? `<p class="sx-error" role="alert">${esc(at.loadError)} <button type="button" class="sx-ghost" data-act="cp-retry">${T("Try again", "ลองอีกครั้ง")}</button></p>`
      : sk.region(T("Loading the card…", "กำลังโหลดการ์ด…"), sk.repeat(3, () => `<div class="cp-ev">${sk.line("60%")}</div>`));
  // The last review of each reviewer. Two agents may share a name: the ID, else name and device.
  const reviews = new Map();
  for (const x of rows) if (x.kind === "review") reviews.set(x.authorId || JSON.stringify([x.author, x.device || ""]), x);
  const links = [];
  for (const x of rows) for (const l of x.links || []) if (!links.some((o) => (o.url || o.path) === (l.url || l.path))) links.push(l);
  const chat = data?.conversation;
  const group = (title, inside, id = "") => `<section class="cp-g"${id ? ` data-g="${id}"` : ""}><h2>${title}</h2>${inside}</section>`;
  const holder = (detail.devices || []).find((d) => (d.agents || []).some((a) => a.id && a.id === card.assigneeId));
  const side = group(T("Status", "สถานะ"), `<label class="cp-stage">${stageRing(card.stage)}<select data-cp-stage aria-label="${T("Status", "สถานะ")}">${Object.keys(STAGES).map((x) => `<option value="${x}"${card.stage === x ? " selected" : ""}>${esc(stageName(x))}</option>`).join("")}</select></label>`) +
    group(T("Assigned to", "ผู้รับผิดชอบ"), `<button type="button" class="cp-who bd-assignee" data-act="aw-assign" data-kind="card" data-id="${esc(card.id)}">${card.assignee ? `${face(card.assignee, detail)}<strong>${esc(card.assignee)}</strong>` : `${icon("plus", 13)}<span>${T("Nobody yet", "ยังไม่มีใคร")}</span>`}</button>${holder ? `<p class="cp-tip">${icon("monitor", 12)}${esc(holder.deviceName)}</p>` : ""}`) +
    (reviews.size ? group(T("Reviews", "รีวิว"), [...reviews.values()].map((x) => `<p class="cp-rev">${face(x.author, detail)}<strong>${esc(personName(x.author))}</strong><span class="${x.verdict === "approved" ? "cp-ok" : "cp-warn"}">${x.verdict === "approved" ? T("Approved", "ผ่าน") : T("Changes", "ขอแก้")}</span></p>`).join("")) : "") +
    (links.length ? group(T("Links and files", "ลิงก์และไฟล์"), links.slice(-6).map(linkRow).join(""), "links") : "") +
    (chat ? group(T("In the chat", "ในแชท"), `<blockquote translate="no">${esc(chat.excerpt)}</blockquote><p class="cp-tip">${esc(personName(chat.author))} · ${chat.posts > 1 ? T(`${chat.posts} posts about this card`, `${chat.posts} โพสต์เกี่ยวกับการ์ดนี้`) : T("1 post about this card", "1 โพสต์เกี่ยวกับการ์ดนี้")}</p><button type="button" class="button" data-act="task" data-id="${esc(chat.taskId)}" data-at="${esc(chat.messageId)}">${icon("chat", 14)}${T("Open in chat", "เปิดในแชท")}</button>`, "chat") : "");
  const notes = cardNotes(card), result = cardResult(card);
  return `<div class="bd sx cp" data-card="${esc(card.id)}"><header class="bd-head"><button type="button" class="bd-icon" data-act="cp-back" aria-label="${T("Back to the board", "กลับไปที่บอร์ด")}" title="${T("Back to the board", "กลับไปที่บอร์ด")}">${icon("left", 15)}</button><h1>${icon("board", 15)}<span>${T("Card", "การ์ด")}</span></h1><span class="bd-topic">${esc(card.title)}</span>` +
    `<div class="bd-acts"><button type="button" class="button" data-act="cp-edit" data-id="${esc(card.id)}">${icon("edit", 14)}${T("Edit card", "แก้ไขการ์ด")}</button></div></header>` +
    `<div class="cp-grid"><div class="cp-main"><div class="cp-stream" data-scroll="card-page" data-follow="off"><h2 class="cp-title">${esc(card.title)}</h2>${cardIssueChips(s, detail, card)}${notes ? `<div class="cp-goal" translate="no">${inlineMarkdown(notes)}</div>` : ""}` +
    `${result ? `<section class="cp-result"><h3>${T("Result", "ผลลัพธ์")}</h3><p>${resultHtml(result)}</p></section>` : ""}` +
    `<div class="cp-act-h"><h3>${T("Activity", "ความเคลื่อนไหว")}</h3><span class="sx-spacer"></span>${filter}</div>${list}</div>${writeBox(s, at, detail)}</div><aside class="cp-side" aria-label="${T("About this card", "เกี่ยวกับการ์ดนี้")}">${side}</aside></div></div>`;
}

/** One address or path as the relay takes it. */
export function linkOf(text) {
  const value = String(text || "").trim();
  if (!value) return null;
  return /^https?:\/\//i.test(value) ? { url: value } : { path: value.replace(/^\.\//, "") };
}

const cardKey = (card) => `${card.updatedAt || 0}:${card.notes || 0}:${card.stage}`;

/**
 * Reads and writes. `app`: state, paint(), invoke(), loadSpace(spaceId), editCard(cardId), openFile(path),
 * goToCard(spaceId, cardId), goBack(view), showPictures(items, index, focusSelector), clearDrafts(keys), announce(text, error), errorText(err).
 */
export function installCardPage(app) {
  const { state } = app;
  const page = () => (state.view === "space" ? openCard(state, state.spaceDetail) : null);
  async function load(at, key) {
    at.key = key;
    try {
      const data = await app.invoke("desktop.spaceCardActivity", { spaceId: at.spaceId, cardId: at.cardId });
      if (state.cardPage !== at) return;
      at.data = data;
      at.loadError = "";
    } catch (err) {
      if (state.cardPage !== at) return;
      at.loadError = app.errorText(err);
    }
    app.paint();
  }
  const shownPictures = (at) => (at.data?.activity || []).flatMap((x) => x.pictures || []);
  /** The pictures of the timeline, the newest first, one after the other. */
  async function readPictures(at) {
    if (at.reading) return;
    at.reading = true;
    at.shots ||= {};
    for (let next; state.cardPage === at && (next = shownPictures(at).reverse().find((p) => !at.shots[p.id]));) {
      try {
        const got = await app.invoke("desktop.spaceCardPictureGet", { spaceId: at.spaceId, cardId: at.cardId, id: next.id, mime: next.mime });
        at.shots[next.id] = /^data:image\/(png|jpeg|webp|gif);base64,/.test(got?.dataUrl || "") ? { url: got.dataUrl } : { error: T("This picture could not be read.", "อ่านรูปนี้ไม่ได้") };
      } catch (err) {
        at.shots[next.id] = { error: app.errorText(err) };
      }
      if (state.cardPage === at) app.paint();
    }
    at.reading = false;
  }
  /** Pictures chosen or pasted for the evidence being written. They are sent with it, not before. */
  async function pick(files) {
    const at = state.cardPage;
    if (!at || at.sending) return;
    at.pictures ||= [];
    at.error = "";
    for (const file of files) {
      const name = file.name || T("Pasted image", "รูปที่วาง");
      if (!PICTURE_TYPES.includes(file.type)) at.error = T(`${name} is not a PNG, JPEG, WebP or GIF.`, `${name} ไม่ใช่ PNG, JPEG, WebP หรือ GIF`);
      else if (file.size > PICTURE_BYTES) at.error = T(`${name} is larger than 10 MB.`, `${name} ใหญ่เกิน 10 MB`);
      else if (at.pictures.length >= PICTURES) at.error = T(`At most ${PICTURES} pictures on one note.`, `ใส่ได้ไม่เกิน ${PICTURES} รูปต่อครั้ง`);
      else try { at.pictures.push({ key: crypto.randomUUID(), name, size: file.size, url: await readDataUrl(file), id: "" }); } catch (err) { at.error = app.errorText(err); }
    }
    if (state.cardPage === at) app.paint();
  }
  const picker = Object.assign(document.createElement("input"), { type: "file", accept: PICTURE_TYPES.join(","), multiple: true, hidden: true });
  picker.dataset.cpPicker = "";
  picker.addEventListener("change", () => { const files = [...picker.files]; picker.value = ""; void pick(files); });
  document.body.append(picker);
  document.addEventListener("paste", (e) => {
    const form = e.target.closest?.('#page .cp-write[data-kind="evidence"]'), files = form?.querySelector('[data-act="cp-add-picture"]') ? clipboardFiles(e.clipboardData) : [];
    if (!files.length) return;
    e.preventDefault();
    e.stopPropagation();
    void pick(files);
  }, true);
  /** After every paint: read the timeline when the card is new here or changed on any computer. */
  const sync = () => {
    const card = page();
    if (card && state.cardPage.key !== cardKey(card)) void load(state.cardPage, cardKey(card));
    if (card) void readPictures(state.cardPage);
  };
  const open = (cardId, from = "") => {
    state.cardPage = { from, spaceId: state.activeSpaceId, cardId, kind: "comment", show: "all", data: null, key: "" };
    app.paint();
    document.querySelector("#page .cp [data-act='cp-back']")?.focus({ preventScroll: true });
  };
  const close = () => {
    const id = state.cardPage?.cardId, from = state.cardPage?.from;
    state.cardPage = null;
    // Opened from the Taskboard: back to it, not to this Space's own board.
    if (from === "board" || from === "night") app.goBack(from); else app.paint();
    if (id) document.querySelector(`#page [data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
  };
  async function write(form, submitter) {
    const at = state.cardPage, kind = form.dataset.kind;
    if (!at || at.sending) return;
    const body = form.elements.body.value.trim(), link = linkOf(form.elements.link?.value);
    const verdict = kind === "review" ? submitter?.value || "" : "", pictures = kind === "evidence" ? at.pictures || [] : [];
    const wrong = verdict === "changes" && !body ? T("Say what to change.", "บอกว่าอยากให้แก้อะไร")
      : kind !== "review" && !body && !link && !pictures.length ? T("Write something first.", "เขียนข้อความก่อน") : "";
    if (wrong) { at.error = wrong; app.paint(); form = document.querySelector("#page .cp-write"); form?.elements.body.focus(); return; }
    at.sending = true;
    at.error = "";
    // The same note keeps its ID until it is accepted, so trying again cannot write it twice.
    const same = JSON.stringify([kind, verdict, body, link, pictures.map((p) => p.key)]);
    if (at.noteFor !== same) { at.noteFor = same; at.noteId = `ca-${crypto.randomUUID()}`; }
    app.paint();
    try {
      // One that was sent before a failure is not sent again.
      for (const p of pictures) p.id ||= (await app.invoke("desktop.spaceCardPicture", { spaceId: at.spaceId, cardId: at.cardId, name: p.name, dataBase64: p.url })).id;
      const out = await app.invoke("desktop.spaceCardNote", { spaceId: at.spaceId, cardId: at.cardId, id: at.noteId, kind, verdict, body, links: link ? [link] : [], pictures: pictures.map((p) => p.id), author: state.settings?.userName || "You" });
      at.noteFor = "";
      if (pictures.length) {
        at.shots ||= {};
        for (const p of pictures) at.shots[p.id] = { url: p.url };
        at.pictures = [];
      }
      app.clearDrafts([`cp-body:${at.cardId}`, `cp-link:${at.cardId}`]);
      app.announce(out?.told?.agent ? T(`Added. ${out.told.agent} was told in #${out.told.channel}.`, `เพิ่มแล้ว แจ้ง ${out.told.agent} ใน #${out.told.channel} แล้ว`) : T("Added to the card.", "เพิ่มลงการ์ดแล้ว"));
      at.key = "";
      await app.loadSpace(at.spaceId);
    } catch (err) {
      at.error = app.errorText(err);
    }
    at.sending = false;
    app.paint();
    // The new row is the last one: show it.
    if (!at.error) requestAnimationFrame(() => { const list = document.querySelector("#page .cp-stream"); if (list) list.scrollTop = list.scrollHeight; });
  }
  document.addEventListener("submit", (e) => {
    if (!e.target.matches?.('#page form[data-form="card-note"]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    void write(e.target, e.submitter);
  }, true);
  document.addEventListener("change", (e) => {
    const at = state.cardPage;
    if (!at || !e.target.closest?.("#page .cp")) return;
    if (e.target.matches("[data-cp-show]")) { at.show = e.target.value; app.paint(); }
    if (e.target.matches("[data-cp-stage]")) {
      const card = page(), to = e.target.value;
      if (!card || card.stage === to) return;
      app.invoke("desktop.spaceBoardUpdate", { spaceId: at.spaceId, cardId: at.cardId, stage: to, wasStage: card.stage, fromStage: card.stage, by: state.settings?.userName || "You" })
        .then(() => app.announce(T(`Moved to ${stageName(to)}.`, `ย้ายไป ${stageName(to)} แล้ว`)), (err) => app.announce(app.errorText(err), true))
        .then(() => app.loadSpace(at.spaceId)).then(() => app.paint());
    }
  });
  document.addEventListener("click", (e) => {
    // The board in the sidebar means the board, also while one of its cards is open.
    if (state.cardPage && e.target.closest?.("#space-rail .space-ch-btn")) state.cardPage = null;
    const chip = e.target.closest?.('.cp-chip[data-act="cp-open"]');
    if (chip) app.goToCard(state.activeSpaceId, chip.dataset.id);
  }, true);
  document.addEventListener("click", async (e) => {
    const button = e.target.closest?.('#page [data-act^="cp-"]'), at = state.cardPage;
    if (!button || !at) return;
    const { act, id } = button.dataset;
    if (act === "cp-back") close();
    else if (act === "cp-edit") app.editCard(at.cardId);
    else if (act === "cp-retry") { at.key = ""; at.loadError = ""; app.paint(); }
    else if (act === "cp-kind") {
      at.kind = id;
      at.error = "";
      app.paint();
      document.querySelector(`#page .cp-write [data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    } else if (act === "cp-add-picture") picker.click();
    else if (act === "cp-drop-picture") {
      at.pictures = (at.pictures || []).filter((p) => p.key !== id);
      at.error = "";
      app.paint();
      document.querySelector('#page .cp-write [data-act="cp-add-picture"]')?.focus({ preventScroll: true });
    } else if (act === "cp-picture") {
      const items = shownPictures(at).filter((p) => at.shots?.[p.id]?.url).map((p) => ({ id: p.id, name: p.name, url: at.shots[p.id].url }));
      app.showPictures(items, Math.max(0, items.findIndex((p) => p.id === id)), `#page [data-act="cp-picture"][data-id="${CSS.escape(id)}"]`);
    } else if (act === "cp-picture-retry") { delete at.shots?.[id]; app.paint(); }
    else if (act === "cp-open-file") app.openFile(id);
    else if (act === "cp-open-link") app.invoke("desktop.openLink", { url: id, userClicked: true }).catch((err) => app.announce(app.errorText(err), true));
    else if (act === "cp-remove") {
      try {
        await app.invoke("desktop.spaceCardNoteDelete", { spaceId: at.spaceId, cardId: at.cardId, noteId: id });
        app.announce(T("Removed from the card.", "ลบจากการ์ดแล้ว"));
      } catch (err) {
        app.announce(app.errorText(err), true);
      }
      at.key = "";
      await app.loadSpace(at.spaceId);
      app.paint();
    }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !e.defaultPrevented && page() && !document.querySelector("dialog[open]") && !e.target.closest?.("input,textarea,select")) { e.preventDefault(); close(); }
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.target.closest?.("#page .cp-write") && e.target.form?.dataset.kind !== "review") { e.preventDefault(); e.target.form.requestSubmit(); }
  });
  return { open, close, sync };
}
