import { esc } from "./visuals.js";
import { chatTh } from "./chat-th.js";
import { cardTick, cardsWords } from "./suggested-cards.js";

const T = (en, th) => chatTh() ? th : en;
const csvError = () => T("Use CSV with a title column and optional details. Check quotes and missing titles.", "ใช้ CSV ที่มีคอลัมน์ชื่อการ์ดและรายละเอียด (ถ้ามี) ตรวจเครื่องหมายคำพูดและชื่อที่ว่าง");
const limit = () => T("Use up to 500 cards, 240 characters per title and 8,192 per description.", "ใช้ได้สูงสุด 500 ใบ ชื่อไม่เกิน 240 ตัวอักษร รายละเอียดไม่เกิน 8,192 ตัวอักษร");
const fileError = () => T("Choose one UTF-8 text or CSV file up to 1 MB.", "เลือกไฟล์ข้อความหรือ CSV แบบ UTF-8 หนึ่งไฟล์ ขนาดไม่เกิน 1 MB");

// Quoted cells may contain commas, doubled quotes and newlines.
function csvRows(text, separator) {
  const rows = [];
  let row = [], cell = "", quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? "\n";
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === separator || c === "\n") {
      row.push(cell.trim());
      cell = ""; closed = false;
      if (c === "\n") {
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (rows.length > 501) throw Error(limit());
      }
    } else if (c === '"' && !cell && !closed) quoted = true;
    else if (c === '"' || (closed && c.trim())) throw Error(csvError());
    else cell += c;
  }
  if (quoted) throw Error(csvError());
  return rows;
}

export function parseCards(input, csv = false) {
  if (input.length > 1048576 || input.includes("\0")) throw Error(fileError());
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim();
  if (!text) return [];
  const first = text.split("\n", 1)[0];
  let rows;
  if (csv || (/[,\t]/.test(first) && /(?:^|[,\t])\s*"?(?:title|ชื่อ|ชื่อการ์ด)"?\s*(?:[,\t]|$)/i.test(first))) {
    const [head = [], ...data] = csvRows(text, first.includes("\t") ? "\t" : ",");
    const title = head.findIndex(s => /^(title|ชื่อ|ชื่อการ์ด)$/i.test(s));
    const details = head.findIndex(s => /^(details|รายละเอียด)$/i.test(s));
    if (title < 0 || data.some(row => !row[title] || row.length > head.length)) throw Error(csvError());
    rows = data.map(row => ({ title: row[title], goal: row[details] || "" }));
  } else {
    rows = text.split("\n").map(line => line.trim().replace(/^(?:(?:[-*+•–—]|\d+[.)]|\(\d+\))\s+)?(?:\[[ xX]\]\s+)?/, "").trim())
      .filter(Boolean).map(title => ({ title, goal: "" }));
  }
  if (rows.length > 500 || rows.some(r => [...r.title].length > 240 || [...r.goal].length > 8192)) throw Error(limit());
  return rows;
}

const importing = d => d.type === "bring-cards";
const selected = d => d.rows.filter(r => r.on);
const buttonText = (d, n) => importing(d) ? cardsWords.add(n) : T(n === 1 ? "Write 1 file" : `Write ${n} files`, `เขียน ${n} ไฟล์`);
const close = done => `<button type="button" class="button" data-act="close-modal">${done ? T("Close", "ปิด") : T("Cancel", "ยกเลิก")}</button>`;

function rowsHtml(d) {
  return d.rows.map((r, i) => {
    const key = "transfer-" + i, title = r.title || r.name;
    const status = r.status === "same" ? T("Already saved", "บันทึกแล้ว") :
      r.status === "different" ? T("Different file · skipped", "เนื้อหาต่างกัน ข้ามไฟล์นี้") :
      r.status ? T("New", "ไฟล์ใหม่") : "";
    const note = r.secret ? T("May hold a secret", "อาจมีข้อมูลลับ") : "";
    const preview = r.body ? `<details class="transfer-preview"><summary>${T("Preview Markdown", "ดูเนื้อหาไฟล์ Markdown")}</summary><pre translate="no">${esc(r.body)}</pre></details>` : "";
    return `<li class="sc-row">${cardTick(key, title, r.on, r.locked || d.busy)}<div class="sc-main"><label class="sc-title" for="${key}" translate="no">${esc(title)}</label>${r.goal ? `<small class="sc-goal" translate="no" title="${esc(r.goal)}">${esc(r.goal)}</small>` : ""}${note ? `<small class="sc-note">${note}</small>` : ""}</div><small class="sc-sub">${status}</small>${preview}</li>`;
  }).join("");
}

export function transferDialog(d) {
  const off = d.busy ? " disabled" : "";
  if (d.result) {
    const undo = d.batch ? `<p class="form-hint">${T("Cards somebody already worked on stay.", "การ์ดที่มีคนทำต่อแล้วจะยังอยู่")}</p>` : "";
    return `<p role="status">${esc(d.result)}</p>${undo}<div class="modal-foot">${d.batch ? `<button class="button" data-act="transfer-undo"${off}>${T("Take them back", "เอาออกทั้งชุด")}</button>` : ""}${close(true)}</div>`;
  }
  const hint = T("Paste a list or drop a text or CSV file. Review the ticks before adding.", "วางรายการหรือลากไฟล์ข้อความหรือ CSV มาวาง ตรวจรายการที่ติ๊กก่อนเพิ่ม");
  const intro = importing(d) ? `<label class="field"><span>${hint}</span><textarea rows="4" id="transfer-text" autofocus spellcheck="false"${off}>${esc(d.text)}</textarea></label>` :
    `<p class="form-hint"><code>docs/decisions/</code> · ${T("Goal, decisions, results and commits. Review before writing. Century does not commit.", "เป้าหมาย ข้อตัดสินใจ ผลลัพธ์ และ commit ตรวจรายการก่อนเขียนไฟล์ Century จะไม่ commit ให้")}</p>`;
  const n = selected(d).length;
  return intro + `<p class="form-hint" id="transfer-note" role="status">${esc(d.note || "")}</p><ul class="sc-list transfer-list">${rowsHtml(d)}</ul>
    <div class="modal-foot">${close(false)}<button type="button" class="button primary" data-act="transfer-apply"${!n || d.busy ? " disabled" : ""}>${buttonText(d, n)}</button></div>`;
}

export function installCardTransfer({ state, invoke, refresh, openDialog, paintDialog }) {
  const call = (d, op, payload = {}) => invoke("desktop.cardTransfer." + op, { workspaceId: d.workspaceId, ...payload });
  const current = () => state.dialog;
  const modal = document.getElementById("modal");
  function sync(d) {
    const button = modal.querySelector('[data-act="transfer-apply"]'), n = selected(d).length;
    button.disabled = !n || d.busy;
    button.textContent = buttonText(d, n);
  }
  function preview(d, text, csv, error = "") {
    const skipped = new Set(d.rows.filter(r => !r.on).map(r => r.title));
    d.text = text;
    d.note = error;
    d.rows = [];
    try { d.rows = parseCards(text, csv).map(r => ({ ...r, on: !skipped.has(r.title) })); }
    catch (e) { d.note = e.message; }
    modal.querySelector("#transfer-note").textContent = d.note;
    modal.querySelector(".transfer-list").innerHTML = rowsHtml(d);
    sync(d);
  }
  modal.addEventListener("input", e => {
    if (e.target.id === "transfer-text") {
      const d = current();
      d.revision++;
      if (!e.target.value) d.csv = false;
      preview(d, e.target.value, d.csv);
    }
  });
  modal.addEventListener("change", e => {
    if (!e.target.matches(".transfer-list input")) return;
    const d = current();
    d.rows[Number(e.target.id.slice("transfer-".length))].on = e.target.checked;
    sync(d);
  });
  const canDrop = () => current()?.type === "bring-cards" && !current().busy && !current().result;
  async function drop(load) {
    if (!canDrop()) return;
    const d = current(), rev = ++d.revision;
    let text = "", csv = false, error = "";
    try { ({ text, csv } = await load(d)); } catch { error = fileError(); }
    if (current() !== d || rev !== d.revision || !canDrop()) return;
    d.csv = csv;
    d.rows = [];
    modal.querySelector("#transfer-text").value = text;
    preview(d, text, csv, error);
  }
  modal.addEventListener("dragover", e => { if (canDrop()) e.preventDefault(); });
  modal.addEventListener("drop", e => {
    if (!canDrop()) return;
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    drop(async () => {
      const [file] = files;
      if (files.length !== 1 || file.size > 1048576 || !/\.(txt|md|csv)$/i.test(file.name)) throw Error();
      return { text: new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()), csv: /\.csv$/i.test(file.name) };
    });
  });
  window.__TAURI__?.event?.listen?.("tauri://drag-drop", () => drop(d => call(d, "drop")));

  return async (action, id) => {
    if (action === "bring-cards" || action === "save-cards") {
      const bring = action === "bring-cards";
      const heading = bring ? T("Bring in cards", "นำการ์ดเข้า") : T("Save finished cards to the repo", "บันทึกการ์ดที่เสร็จแล้วลง repo");
      const d = { type: action, workspaceId: id, heading, rows: [], text: "", revision: 0, note: bring ? "" : T("Checking files…", "กำลังตรวจไฟล์…") };
      openDialog(d);
      if (bring) return;
      try {
        const files = await call(d, "preview");
        d.rows = files.map(r => ({ ...r, on: !r.secret && r.status === "new", locked: r.status !== "new" }));
        d.note = files.length ? "" : T("No finished cards yet.", "ยังไม่มีการ์ดที่เสร็จแล้ว");
      } catch { d.note = T("Check the project folder and remove links from the destination path.", "ตรวจโฟลเดอร์โปรเจกต์และนำลิงก์ออกจากเส้นทางปลายทาง"); }
      if (current() === d) paintDialog();
      return;
    }
    const d = current();
    if (!d || d.busy || (!d.batch && !selected(d).length)) return;
    d.busy = true;
    paintDialog();
    try {
      if (action === "transfer-undo") {
        const { removed } = await call(d, "undo", { batch: d.batch });
        d.batch = null;
        d.result = T(`Removed ${removed}. Kept ${d.added - removed}.`, `เอาออก ${removed} ใบ เก็บไว้ ${d.added - removed} ใบ`);
      } else if (importing(d)) {
        const cards = selected(d).map(({ title, goal }) => ({ title, goal }));
        const { added, batch } = await call(d, "add", { cards });
        Object.assign(d, { added, batch, result: T(added === 1 ? "1 card added" : `${added} cards added`, `เพิ่มแล้ว ${added} ใบ`) });
      } else {
        const { written } = await call(d, "write", { tokens: selected(d).map(r => r.token) });
        d.result = T(`Wrote ${written} to docs/decisions/.`, `เขียน ${written} ไฟล์ใน docs/decisions/ แล้ว`);
      }
      if (importing(d)) await refresh().catch(() => {});
    } catch {
      if (d.batch) d.result = T("Couldn’t undo. Try again.", "เอาออกไม่ได้ ลองอีกครั้ง");
      else d.note = importing(d) ? T("No cards added. Check the list and try again.", "ยังไม่ได้เพิ่มการ์ด ตรวจรายการแล้วลองอีกครั้ง") :
        T("Couldn’t write every file. Reopen to check changes. Existing files were left alone.", "เขียนไฟล์ไม่ครบ เปิดใหม่เพื่อตรวจรายการ ไฟล์เดิมยังอยู่ครบ");
    } finally {
      d.busy = false;
      if (current() === d) paintDialog();
    }
  };
}
