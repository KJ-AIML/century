// Project memory: short facts every agent on a project reads before it starts, kept in one file
// (rules/MEMORY.md, src-tauri/src/memory.rs). An agent suggests a fact on a card; nothing is saved
// until you press Remember, here or under its post. You can add one yourself, or from any post.
//
// Data: `snapshot.memory` (suggestions on this device, with what became of them) and the file, read by
// `desktop.memoryGet` when the page or a suggestion is on screen. Everything an agent wrote goes through esc().
import { btn, esc, icon } from "./visuals.js";
import { agentFace } from "./faces.js";
import { parseMarker, stripMarker } from "./requests.js";
import { T, chatTh } from "./chat-th.js";

const FACT_MAX = 300, FRESH = 30000;
const files = new Map(); // workspace id → {at, data, error, loading, sign}
let load = null;

const rowsOf = (data, workspaceId) => (data?.memory || []).filter((x) => x.workspaceId === workspaceId);
export const openNotes = (data, workspaceId) => rowsOf(data, workspaceId).filter((x) => x.state === "open");
const canKeep = (w) => Boolean(w && w.path && !w.sample && !w.folderless && !w.missing);

/** What the file says, or null while it is first read. It is read again when a suggestion changed or it is old. */
function fileOf(data, workspaceId) {
  const sign = rowsOf(data, workspaceId).map((x) => x.id + x.state).join();
  const row = files.get(workspaceId);
  if (load && !row?.loading && (!row || row.sign !== sign || Date.now() - row.at > FRESH)) load(workspaceId, sign);
  return files.get(workspaceId) || null;
}

const day = (at) => (at ? new Intl.DateTimeFormat(chatTh() ? "th" : "en", { day: "numeric", month: "short", ...(new Date(at).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) }).format(at) : "");
const when = (at) => (new Date(at).toDateString() === new Date().toDateString() ? T("today", "วันนี้") : day(at)) + " " + new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" }).format(at);
const who = (by) => (by === "You" ? T("You", "คุณ") : by) || T("Written by hand", "เขียนเองในไฟล์");
const about = (ref) => (ref ? T(`about ${ref}`, `อ้างอิง ${ref}`) : "");

// ------------------------------------------------------------------ the page

function suggestionRow(s, x) {
  const session = s.data.sessions.find((a) => a.id === x.sessionId), task = s.data.tasks.find((t) => t.id === x.taskId);
  const old = x.replaces && files.get(x.workspaceId)?.data?.notes.find((n) => n.id === x.replaces);
  const from = [x.agent, task ? T(`from ${task.title}`, `จาก ${task.title}`) : "", when(x.createdAt), about(x.ref)].filter(Boolean).join(" · ");
  return `<li class="mm-row" data-note="${esc(x.id)}">${session ? agentFace(session, "mm-face") : `<span class="mm-face">${icon("user", 18)}</span>`}` +
    `<div class="mm-say"><strong>${esc(x.fact)}</strong><small>${esc(from)}</small>${old ? `<small>${esc(T(`Replaces: ${old.text}`, `แทนข้อเดิม: ${old.text}`))}</small>` : ""}</div>` +
    `<div class="mm-acts">${task ? btn(T("Open the post", "เปิดโพสต์"), "task", { id: x.taskId, cls: "ny-ghost", attrs: `data-at="${esc(x.messageId)}"` }) : ""}${answers(x)}</div></li>`;
}
const answers = (x) => btn(T("No", "ไม่ต้อง"), "memory-no", { id: x.id, cls: "ny-btn", attrs: `data-workspace="${esc(x.workspaceId)}"` }) +
  btn(T("Remember", "จำไว้"), "memory-yes", { id: x.id, cls: "ny-btn is-primary is-approve", glyph: "check", attrs: `data-workspace="${esc(x.workspaceId)}"` });

function noteRow(s, workspaceId, n) {
  const attrs = `data-workspace="${esc(workspaceId)}"`;
  const task = n.taskId && n.messageId && s.data.tasks.find((t) => t.id === n.taskId);
  const item = (label, act, glyph, extra = "", cls = "ss-mi", id = n.id) => btn(label, act, { id, cls, glyph, attrs: `role="menuitem" ${attrs} ${extra}` });
  const menu = item(T("Edit", "แก้ไข"), "memory-edit", "pencil") +
    (task ? item(T("Open the post it came from", "เปิดโพสต์ต้นทาง"), "task", "chat", `data-at="${esc(n.messageId)}"`, "ss-mi", n.taskId) : "") +
    "<hr>" + item(T("Delete", "ลบ"), "memory-remove", "trash", "", "ss-mi danger-text");
  const right = n.changed
    ? `<span class="mm-flag">${esc(T("That file changed. Still true?", "ไฟล์เปลี่ยนแล้ว ยังจริงไหม"))}</span>` +
      btn(T("Delete", "ลบ"), "memory-remove", { id: n.id, cls: "ny-btn", attrs }) + btn(T("Still true", "ยังจริง"), "memory-keep", { id: n.id, cls: "ny-btn", attrs })
    : "";
  const more = `<details class="hm-menu mm-menu"><summary class="hm-icon" title="${esc(T("More", "เพิ่มเติม"))}" aria-label="${esc(T("More actions", "คำสั่งเพิ่มเติม"))}: ${esc(n.text)}">${icon("dots", 14)}</summary><div class="hm-menu-pop" role="menu">${menu}</div></details>`;
  const small = [who(n.by), day(n.at), about(n.ref)].filter(Boolean).join(" · ");
  return `<li class="mm-row${n.changed ? " is-changed" : ""}" data-note="${esc(n.id)}"><div class="mm-say"><strong>${esc(n.text)}</strong><small>${esc(small)}</small>` +
    (n.fits ? "" : `<small class="mm-far">${esc(T("Agents are not given this one at the start: newer notes fill the space.", "ข้อนี้ไม่ได้ส่งให้เอเจนต์ตอนเริ่มงาน เพราะข้อที่ใหม่กว่าเต็มพื้นที่แล้ว"))}</small>`) +
    `</div><div class="mm-acts">${right}${more}</div></li>`;
}

/** The page of one project. Also a page inside its Space (spaces.js). */
export function memoryPage(s, workspaceId = s.workspaceId) {
  const w = s.data.workspaces.find((x) => x.id === workspaceId);
  const frame = (body, tools = "") => `<section class="ny mm" aria-labelledby="mm-h"><header class="ny-head"><h1 id="mm-h">${esc(T("Project memory", "ความจำของโปรเจกต์"))}</h1>` +
    `<span class="ny-topic">${esc(T("Every agent reads this before it starts", "เอเจนต์ทุกตัวอ่านก่อนเริ่มงาน"))}</span><div class="ny-acts-h">${tools}</div></header><div class="mm-body">${body}</div></section>`;
  const empty = (title, text, more = "") => `<div class="ny-empty"><span class="ny-glyphbox" aria-hidden="true">${icon("bookmark", 20)}</span><h2>${esc(title)}</h2><p>${esc(text)}</p>${more}</div>`;
  if (!canKeep(w)) {
    return frame(empty(T("This project has no folder", "โปรเจกต์นี้ยังไม่มีโฟลเดอร์"), T("The notes are a file in the project folder. Attach one first.", "ความจำเป็นไฟล์ในโฟลเดอร์งาน แนบโฟลเดอร์ก่อน"),
      w && !w.sample ? btn(T("Attach folder", "แนบโฟลเดอร์"), "attach-project", { id: w.id, cls: "ny-btn is-primary" }) : ""));
  }
  const row = fileOf(s.data, w.id), data = row?.data, waiting = openNotes(s.data, w.id);
  const attrs = `data-workspace="${esc(w.id)}"`;
  const add = btn(T("Add a note", "เพิ่มเรื่องที่ต้องจำ"), "memory-add", { cls: "ny-btn is-primary", glyph: "plus", attrs });
  const tools = (data?.exists ? btn(T("Show MEMORY.md", "ดูไฟล์ MEMORY.md"), "memory-open", { cls: "ny-btn", title: T("Show the file in its folder", "แสดงไฟล์ในโฟลเดอร์"), attrs }) : "") + add;
  const strip = (text, more = "") => `<p class="mm-strip" role="status">${icon("info", 14)}<span>${esc(text)}</span>${more}</p>`;
  const notes = data?.notes || [];
  const list = (id, title, rows) => `<section aria-labelledby="${id}"><h2 id="${id}">${esc(title)}</h2><ul class="mm-list">${rows.join("")}</ul></section>`;
  const body = [
    row?.error ? strip(row.error, btn(T("Try again", "ลองอีกครั้ง"), "memory-reload", { cls: "ny-ghost", attrs })) : "",
    data?.offline ? strip(T("The Space can't be reached. These are the notes on this device; changes need a connection.", "ต่อ Space ไม่ได้ตอนนี้ นี่คือความจำในเครื่องนี้ ต้องต่อเน็ตก่อนจึงแก้ได้")) : "",
    data?.differs ? strip(T("The file on this device was edited by hand. Your next change here shares those lines with everyone.", "ไฟล์ในเครื่องนี้ถูกแก้ด้วยมือ ถ้าแก้อะไรที่นี่อีกครั้ง บรรทัดเหล่านั้นจะแชร์ให้ทุกคนด้วย")) : "",
    waiting.length ? list("mm-ask", T("Suggested by agents", "เอเจนต์เสนอให้จำ"), waiting.map((x) => suggestionRow(s, x))) : "",
    notes.length ? list("mm-has", T("Remembered", "ที่จำไว้แล้ว"), notes.map((n) => noteRow(s, w.id, n)))
      : data ? (waiting.length ? "" : empty(T("Nothing remembered yet", "ยังไม่มีเรื่องที่จำไว้"), T("Add a rule you keep repeating, or wait for an agent to suggest one.", "เพิ่มกฎที่คุณต้องบอกซ้ำบ่อย ๆ หรือรอให้เอเจนต์เสนอ"))) : row?.error ? "" : `<p class="mm-sub" role="status">${esc(T("Reading the notes…", "กำลังอ่าน…"))}</p>`,
    notes.length >= (data?.max || 60) - 5 && notes.length ? `<p class="mm-sub">${esc(T(`${notes.length} of ${data.max} notes used`, `ใช้ไป ${notes.length} จาก ${data.max} ข้อ`))}</p>` : "",
  ].join("");
  return frame(body, tools);
}

// ------------------------------------------------------------------ under a post

/** The suggestion a post carries: `{ text, html }`, or null. `text` is the post without its data. */
export function memoryFromPost(s, message) {
  const mark = message?.sessionId && !message.deleted ? parseMarker(message.body) : null;
  if (mark?.tag !== "memory") return null;
  const text = stripMarker(message.body);
  const x = (s.data.memory || []).find((row) => row.id === mark.value.id && row.messageId === message.id);
  if (!x) return { text, html: "" };
  if (x.state === "open") fileOf(s.data, x.workspaceId); // it may have been answered on another device
  const say = x.state === "open" ? T("Remember this for every agent on the project?", "ให้เอเจนต์ทุกตัวในโปรเจกต์จำเรื่องนี้ไหม")
    : x.state === "saved" ? T("In the project memory", "อยู่ในความจำของโปรเจกต์แล้ว") : T("Not remembered", "ไม่ได้จำไว้");
  const acts = x.state === "open" ? answers(x) : x.state === "saved" ? btn(T("Open", "เปิดดู"), "memory-page", { cls: "ny-ghost", attrs: `data-workspace="${esc(x.workspaceId)}"` }) : "";
  return { text, html: `<div class="mm-line" data-state="${esc(x.state)}">${icon(x.state === "saved" ? "check" : "bookmark", 14)}<span>${esc(say)}</span>${acts}</div>` };
}

/** "Remember this" on any other post with words in it. */
export function memoryTool(s, message, task) {
  const w = s.data.workspaces.find((x) => x.id === task?.workspaceId);
  if (!canKeep(w) || !message?.id || message.deleted || parseMarker(message.body) || !String(message.body || "").trim()) return "";
  const label = T("Remember for every agent", "ให้เอเจนต์ทุกตัวจำ");
  return btn("", "memory-post", { id: message.id, cls: "icon-button chan-tool", glyph: "bookmark", title: label, attrs: `aria-label="${esc(label)}" data-workspace="${esc(w.id)}"` });
}

// ------------------------------------------------------------------ add or edit

const firstWords = (body) => {
  const words = stripMarker(body).replace(/```[\s\S]*?```/g, " ").replace(/[*_`#>]+/g, "").replace(/\s+/g, " ").trim();
  const all = Array.from(words);
  return all.length > FACT_MAX ? all.slice(0, FACT_MAX - 1).join("").replace(/\s+\S*$/, "") : words;
};

export function memoryDialog(s) {
  const d = s.dialog;
  const title = d.replaces ? T("Edit the note", "แก้ข้อความ") : T("Remember for every agent", "ให้เอเจนต์ทุกตัวจำ");
  return `<div class="modal-inner mm-dialog" data-dialog="memory"><div class="modal-head"><h2 id="modal-title">${esc(title)}</h2>` +
    `<button type="button" class="icon-button" data-act="close-modal" title="${esc(T("Close", "ปิด"))}" aria-label="${esc(T("Close", "ปิด"))}">${icon("x")}</button></div>` +
    `<form class="form-grid" data-form="memory"><label><span>${esc(T("One fact, in one sentence", "เรื่องเดียว ในประโยคเดียว"))}</span>` +
    `<textarea name="text" rows="3" required maxlength="${FACT_MAX}" autofocus placeholder="${esc(T("Never push to main. Always open a PR.", "ห้าม push เข้า main ต้องเปิด PR เสมอ"))}">${esc(d.text || "")}</textarea></label>` +
    `<label><span>${esc(T("File or folder it is about (optional)", "ไฟล์หรือโฟลเดอร์ที่เกี่ยวข้อง (ไม่บังคับ)"))}</span><input name="ref" maxlength="300" autocomplete="off" spellcheck="false" placeholder="src/auth.rs" value="${esc(d.ref || "")}"></label>` +
    `<p class="form-hint">${esc(T("When that file changes, Century asks if the note is still true. Everyone on the project can read notes, so leave passwords and keys out.", "ถ้าไฟล์นั้นเปลี่ยน Century จะถามว่าข้อนี้ยังจริงไหม ทุกคนในโปรเจกต์อ่านได้ อย่าใส่รหัสผ่านหรือคีย์"))}</p>` +
    `<div id="modal-error" class="form-error" role="alert" hidden></div><div class="modal-foot"><button type="button" class="button" data-act="close-modal">${esc(T("Cancel", "ยกเลิก"))}</button>` +
    `<button type="submit" class="button primary">${esc(d.replaces ? T("Save", "บันทึก") : T("Remember", "จำไว้"))}</button></div></form></div>`;
}

export function installMemory({ state, invoke, refresh, paint, announce, detailError, confirm, app, thread, openPage }) {
  load = (id, sign) => {
    const had = files.get(id);
    files.set(id, { ...had, at: Date.now(), sign, loading: true });
    invoke("desktop.memoryGet", { workspaceId: id })
      .then((data) => files.set(id, { at: Date.now(), sign, data }), (err) => files.set(id, { at: Date.now(), sign, data: had?.data, error: detailError(err) }))
      .then(() => refresh());
  };
  const signOf = (id) => rowsOf(state.data, id).map((x) => x.id + x.state).join();
  async function change(workspaceId, payload) {
    const data = await invoke("desktop.memoryChange", { workspaceId, ...payload });
    await refresh();
    files.set(workspaceId, { at: Date.now(), sign: signOf(workspaceId), data });
    paint();
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act^="memory-"]');
    if (!b || b.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    b.closest("details.hm-menu")?.removeAttribute("open");
    const act = b.dataset.act, id = b.dataset.id || "", ws = b.dataset.workspace || state.workspaceId;
    const note = files.get(ws)?.data?.notes.find((n) => n.id === id);
    const dialog = (more) => app.openDialog({ type: "memory", workspaceId: ws, ...more });
    if (act === "memory-add") return dialog({});
    if (act === "memory-edit") return note && dialog({ replaces: id, text: note.text, ref: note.ref, taskId: note.taskId, messageId: note.messageId });
    if (act === "memory-post") {
      const m = thread().find((x) => x.id === id);
      return m && dialog({ text: firstWords(m.body), taskId: state.taskId, messageId: id });
    }
    if (act === "memory-page") return openPage(ws);
    if (act === "memory-reload") { files.delete(ws); paint(); return; }
    const work = {
      "memory-yes": async () => { await change(ws, { action: "accept", id }); announce(T("Remembered. Every agent reads it from now on.", "จำแล้ว เอเจนต์ทุกตัวจะอ่านตั้งแต่นี้ไป")); },
      "memory-no": () => change(ws, { action: "dismiss", id }),
      "memory-keep": () => change(ws, { action: "keep", id }),
      "memory-open": () => invoke("desktop.memoryOpen", { workspaceId: ws }),
      "memory-remove": async () => {
        const yes = await confirm({ title: T("Delete this note?", "ลบข้อนี้ไหม"), body: note?.text || "", yes: T("Delete", "ลบ"), danger: true, from: b });
        if (yes) await change(ws, { action: "remove", id });
      },
    }[act];
    if (!work) return;
    b.disabled = true;
    Promise.resolve(work()).catch((err) => announce(detailError(err), true)).finally(() => { if (b.isConnected) b.disabled = false; });
  }, true);
  document.addEventListener("submit", (e) => {
    const form = e.target.closest?.('form[data-form="memory"]');
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    const d = state.dialog, submit = form.querySelector("button[type=submit]"), data = new FormData(form);
    if (!d || submit.disabled) return;
    submit.disabled = true;
    change(d.workspaceId, { action: "add", text: String(data.get("text")), ref: String(data.get("ref")), replaces: d.replaces || "", taskId: d.taskId || "", messageId: d.messageId || "" })
      .then(() => { app.closeModal(); announce(d.replaces ? T("Saved.", "บันทึกแล้ว") : T("Remembered. Every agent reads it from now on.", "จำแล้ว เอเจนต์ทุกตัวจะอ่านตั้งแต่นี้ไป")); })
      .catch((err) => {
        const slot = document.querySelector("#modal-error");
        if (slot) { slot.textContent = detailError(err); slot.hidden = false; } else announce(detailError(err), true);
      }).finally(() => { if (submit.isConnected) submit.disabled = false; });
  }, true);
}
