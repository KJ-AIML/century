// History of a shared Space file: the copies the relay kept each time somebody saved over them
// (relay/src/space-hub.ts, `detail.fileHistory`), each one compared with the file as it is now.
// Going back is an ordinary save of the old text, so what is there now is kept as well.
import { esc, icon } from "./visuals.js";
import { T } from "./chat-th.js";
import { diffCounts, diffTable, isRulesFile, lineDiff, splitRows, whenLabel } from "./space-work.js";
import { bytes } from "./file-preview.js";
import * as sk from "./skeleton.js";

export const canSeeHistory = (detail) => detail?.fileHistory === 1;
const fileOf = (detail, relPath) => (detail?.files || []).find((f) => f.relPath === relPath);

/** The page body: versions on the left, the comparison beside them. `head` is the page header, `tag` the rules mark. */
export function historyView(s, detail, head, { readOnly = false, tag = "" } = {}) {
  const h = s.fileHistory, now = fileOf(detail, h.relPath);
  const back = T("Back to the file", "กลับไปที่ไฟล์");
  const top = `<div class="sx-diff-top"><button type="button" class="sx-icon" data-act="fh-close" aria-label="${esc(back)}" title="${esc(back)}">${icon("arrow", 14)}</button>` +
    `<h2 class="mono">${esc(h.relPath)}</h2>${tag}<span class="sx-meta">${esc(T("Earlier versions", "เวอร์ชันก่อนหน้า"))}</span></div>`;
  const state = (text, more = "", error = false) => `<div class="sx-diff-state${error ? " is-error" : ""}" role="${error ? "alert" : "status"}">${icon(error ? "alert" : "clock", 15)}<span>${esc(text)}</span>${more}</div>`;
  const page = (body, foot = "") => `<div class="sx sx-resources sx-diffview">${head}<div class="sx-scroll" data-scroll="file-history" data-follow="off"><div class="sx-diff-body">${top}${body}</div></div>${foot}</div>`;
  const retry = `<button type="button" class="button" data-act="fh-open" data-id="${esc(h.relPath)}">${esc(T("Try again", "ลองอีกครั้ง"))}</button>`;
  if (h.error) return page(state(h.error, retry, true));
  const lines = sk.paragraph(["72%", "90%", "58%", "84%", "66%", "40%"]);
  if (!h.versions) return page(sk.region(T("Loading the history…", "กำลังโหลดประวัติ…"), `<div class="fh-list">${sk.repeat(4, () => sk.listRow({ title: "30%", sub: "60%", iconSize: 0, meta: 0, extra: "fh-sk" }))}</div><div class="fh-diff">${lines}</div>`, { extra: "fh-grid" }));
  if (!now) return page(state(T("This file is no longer in the Space.", "ไฟล์นี้ไม่อยู่ใน Space แล้ว")));
  if (!h.versions.length) return page(state(T("No earlier versions yet. Century keeps one each time somebody saves over this file.", "ยังไม่มีเวอร์ชันก่อนหน้า Century จะเก็บไว้ทุกครั้งที่มีคนบันทึกทับไฟล์นี้")));

  const chosen = h.versions.find((v) => v.version === h.sel) || h.versions[0];
  const saved = (v) => [v.updatedBy, whenLabel(v.updatedAt)].filter(Boolean).join(" · ");
  const list = h.versions.map((v) => `<button type="button" class="fh-row" data-act="fh-pick" data-id="${esc(v.version)}" aria-current="${v === chosen}">` +
    `<strong>v${esc(v.version)}</strong><span>${esc(saved(v))}</span><small>${esc(bytes(v.bytes))}${v.beforeShrink ? ` · ${esc(T("before a big cut", "ก่อนถูกตัดออกเยอะ"))}` : ""}</small></button>`).join("");
  const text = h.texts?.[chosen.version];
  let diff;
  if (h.textError) diff = state(h.textError, `<button type="button" class="button" data-act="fh-pick" data-id="${esc(chosen.version)}">${esc(T("Try again", "ลองอีกครั้ง"))}</button>`, true);
  else if (text === undefined) diff = sk.region(T("Loading this version…", "กำลังโหลดเวอร์ชันนี้…"), lines);
  else {
    const changes = lineDiff(text, now.content || ""), { mine, theirs } = diffCounts(changes);
    const headOf = (glyph, name, sub) => `<th colspan="3" scope="col">${icon(glyph, 13)}<strong>${esc(name)}</strong><span>${esc(sub)}</span></th>`;
    diff = `<p class="sx-legend"><span><b class="sx-mk" data-kind="del">−</b> ${esc(T(`${mine} ${mine === 1 ? "line" : "lines"} since taken out`, `ถูกเอาออกไป ${mine} บรรทัด`))}</span>` +
      `<span><b class="sx-mk" data-kind="add">+</b> ${esc(T(`${theirs} ${theirs === 1 ? "line" : "lines"} added since`, `เพิ่มเข้ามา ${theirs} บรรทัด`))}</span></p>` +
      (mine + theirs ? diffTable({ rows: splitRows(changes), aria: T(`${h.relPath}: v${chosen.version} and now, side by side`, `${h.relPath}: v${chosen.version} เทียบกับตอนนี้`),
        headL: headOf("clock", `v${chosen.version}`, saved(chosen)), headR: headOf("box", T(`Now · v${now.version || 1}`, `ตอนนี้ · v${now.version || 1}`), saved(now)),
        words: [T("taken out: ", "เอาออก: "), T("added: ", "เพิ่ม: ")] }) : state(T("The same as the file now.", "เหมือนกับไฟล์ตอนนี้")));
    if (!mine && !theirs) readOnly = true;
  }
  const foot = `<div class="sx-diff-foot"><p>${esc(T("The version there now is kept too.", "เวอร์ชันที่ใช้อยู่ตอนนี้จะถูกเก็บไว้ด้วย"))}</p><span class="sx-spacer"></span>` +
    `<button type="button" class="button primary" data-act="fh-restore" data-id="${esc(chosen.version)}"${readOnly || text === undefined ? " disabled" : ""}>${icon("clock", 14)}${esc(T(`Go back to v${chosen.version}`, `กลับไปใช้ v${chosen.version}`))}</button></div>`;
  return page(`<div class="fh-grid"><nav class="fh-list" aria-label="${esc(T("Versions", "เวอร์ชัน"))}" data-scroll="fh-list" data-follow="off">${list}</nav><div class="fh-diff">${diff}</div></div>`, foot);
}

export function installFileHistory({ state, invoke, paint, announce, detailError, confirm, reload }) {
  const mine = (h) => state.fileHistory === h;
  async function pick(h, version) {
    h.sel = version;
    h.textError = "";
    paint();
    if (h.texts[version] !== undefined) return;
    try { h.texts[version] = String((await invoke("desktop.spaceFileHistory", { spaceId: h.spaceId, relPath: h.relPath, version })).content ?? ""); }
    catch (err) { if (mine(h) && h.sel === version) h.textError = detailError(err); }
    if (mine(h)) paint();
  }
  async function open(relPath) {
    const h = state.fileHistory = { spaceId: state.activeSpaceId, relPath, versions: null, sel: 0, texts: {}, error: "" };
    state.resView = "history";
    paint();
    try { h.versions = (await invoke("desktop.spaceFileHistory", { spaceId: h.spaceId, relPath })).versions || []; }
    catch (err) { h.error = detailError(err); }
    if (!mine(h)) return;
    paint();
    document.querySelector('#page [data-act="fh-close"]')?.focus({ preventScroll: true });
    if (h.versions?.length) await pick(h, h.versions[0].version);
  }
  async function restore(h, version, from) {
    const now = fileOf(state.spaceDetail, h.relPath), content = h.texts[version];
    if (!now || content === undefined) return;
    const yes = await confirm({ title: T(`Go back to v${version}?`, `กลับไปใช้ v${version} ไหม`), yes: T("Go back", "กลับไปใช้"), from,
      body: T(`Everyone gets this text of ${h.relPath} at their next sync.`, `ทุกคนจะได้ข้อความนี้ของ ${h.relPath} เมื่อซิงก์ครั้งถัดไป`) + (isRulesFile(h.relPath) ? T(" Every agent here follows this file.", " เอเจนต์ทุกตัวที่นี่ทำตามไฟล์นี้") : "") });
    if (!yes) return;
    try {
      await invoke("desktop.spaceFileSave", { spaceId: h.spaceId, relPath: h.relPath, content, baseVersion: Number(now.version) || 1, updatedBy: state.settings?.userName || "You" });
    } finally {
      await reload(h.spaceId);
    }
    announce(T(`${h.relPath} is back to v${version}.`, `${h.relPath} กลับไปเป็น v${version} แล้ว`));
    if (mine(h)) { state.resView = ""; state.fileHistory = null; }
    paint();
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act^="fh-"]');
    if (!b || b.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    const h = state.fileHistory, id = b.dataset.id || "";
    const work = { "fh-open": () => open(id), "fh-close": () => { state.resView = ""; state.fileHistory = null; paint(); }, "fh-pick": () => pick(h, Number(id)), "fh-restore": () => restore(h, Number(id), b) }[b.dataset.act];
    Promise.resolve(work?.()).catch((err) => announce(detailError(err), true));
  }, true);
}
