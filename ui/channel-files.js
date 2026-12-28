// File space of a Space channel: how full it is, and deleting old files by hand.
//  - Files tab: "196.4 of 200 MB used" with a bar and Manage…
//  - Above the composer: a notice when the channel is almost full.
//  - "Files in #general": find, sort, pick files, see what deleting them frees, delete.
// Relay + Rust: GET / DELETE /v1/spaces/:s/channels/:c/files (src-tauri/src/space_channels.rs).
// Nothing is ever deleted without the owner picking it here. A relay without these routes has no
// `channelFiles` flag in the Space detail: nothing in this file then shows and nothing is asked.
// Only a device with full access to the Space may delete (`canManage`); the relay checks it too.
import { esc, btn, icon } from "./visuals.js";
import { personName } from "./chat-th.js";
import { channelContext } from "./channels.js";
import { formatSize } from "./chat-images.js";
import * as sk from "./skeleton.js";

const MB = 1024 * 1024;
const DAY = 86_400_000;
/** From this share on, the channel counts as almost full. */
export const ALMOST_FULL = 0.9;
export const OLD_DAYS = 30;
const RETRY_MS = 60_000;
const FRESH_MS = 5 * 60_000;

const th = (s) => s?.settings?.language === "th";
const T = (s, en, thai) => (th(s) ? thai : en);

// ---------- numbers ----------

/** Megabytes with one decimal, as a number: every total on screen is made from these. */
export const mb = (bytes) => Math.round((Number(bytes) || 0) / MB * 10) / 10;
const one = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
/** "24.6 MB"; under 1 MB as KB. */
export const sizeText = (bytes) => (Number(bytes) >= MB ? mb(bytes).toFixed(1) + " MB" : formatSize(bytes));

export const isAlmostFull = (u) => Boolean(u?.cap) && u.used / u.cap >= ALMOST_FULL;
/** What is left, from the same rounded numbers people see ("196.4 of 200" leaves 3.6). */
export const leftMb = (u) => Math.max(0, Math.round((mb(u.cap) - mb(u.used)) * 10) / 10);

const usedText = (s, u) => T(s, `${one(mb(u.used))} of ${one(mb(u.cap))} MB used`, `ใช้ไป ${one(mb(u.used))} จาก ${one(mb(u.cap))} MB`);

// ---------- who may do what ----------

/** The open channel with its file space, or null (not a channel, an older relay, not read yet). */
export function channelSpace(s) {
  const ctx = channelContext(s);
  if (!ctx || s.spaceDetail?.space?.id !== ctx.spaceId || s.spaceDetail.channelFiles !== 1) return null;
  const usage = s.chanFiles?.usage?.[ctx.key];
  return usage ? { ...ctx, usage, manage: s.spaceDetail.canManage !== false } : null;
}

// ---------- Files tab and the notice above the composer ----------

function bar(s, u, free = 0) {
  const share = (n) => Math.max(0, Math.min(100, (n / u.cap) * 100)).toFixed(2);
  const cut = Math.min(free, u.used);
  return `<div class="cf-bar${isAlmostFull(u) ? " is-full" : ""}" role="img" aria-label="${esc(usedText(s, u))}"><i style="width:${share(u.used - cut)}%"></i>${cut ? `<i class="is-cut" style="width:${share(cut)}%"></i>` : ""}</div>`;
}

const manageBtn = (label, cls) => btn(label, "cf-open", { cls });

export function filesUsage(s) {
  const c = channelSpace(s);
  if (!c) return "";
  return `<div class="cf-usage"><p><span>${esc(usedText(s, c.usage))}</span>${c.manage ? manageBtn(T(s, "Manage…", "จัดการ…"), "text-button") : ""}</p>${bar(s, c.usage)}${
    isAlmostFull(c.usage) ? `<small class="cf-warn">${esc(leftMb(c.usage) ? T(s, "Almost full. New files may not send.", "ใกล้เต็มแล้ว ไฟล์ใหม่อาจส่งไม่ได้") : T(s, "Full. New files cannot be sent.", "เต็มแล้ว ส่งไฟล์ใหม่ไม่ได้"))}</small>` : ""}</div>`;
}

export function fullNotice(s) {
  const c = channelSpace(s);
  if (!c || c.archived || !isAlmostFull(c.usage)) return "";
  const left = one(leftMb(c.usage));
  const state = leftMb(c.usage) ? T(s, `This channel has ${left} MB left for files.`, `ห้องนี้เหลือที่เก็บไฟล์ ${left} MB`)
    : T(s, "This channel has no space left for files.", "ห้องนี้ไม่เหลือที่เก็บไฟล์แล้ว");
  const next = c.manage ? T(s, "Delete old files to attach new ones.", "ลบไฟล์เก่าเพื่อแนบไฟล์ใหม่")
    : T(s, "A device with full access can delete old ones.", "เครื่องที่มีสิทธิ์เต็มลบไฟล์เก่าได้");
  return `<div class="cf-notice" role="status">${icon("alert", 16)}<span>${esc(state)} ${esc(next)}</span>${c.manage ? manageBtn(T(s, "Manage files…", "จัดการไฟล์…"), "button compact") : ""}</div>`;
}

// ---------- the dialog ----------

const SORTS = {
  size: (a, b) => b.size - a.size,
  old: (a, b) => a.createdAt - b.createdAt,
  new: (a, b) => b.createdAt - a.createdAt,
  name: (a, b) => a.name.localeCompare(b.name),
};

/** The files shown for a search text and order. */
export function shownFiles(files, query = "", sort = "size") {
  const words = String(query).trim().toLowerCase().split(/\s+/).filter(Boolean);
  return (files || []).filter((f) => { const text = `${f.name} ${f.author}`.toLowerCase(); return words.every((w) => text.includes(w)); })
    .sort((a, b) => (SORTS[sort] || SORTS.size)(a, b) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}
export const oldFiles = (files, now = Date.now()) => (files || []).filter((f) => f.createdAt < now - OLD_DAYS * DAY);

/** The picked files that still exist and what deleting them frees. */
export function picked(d) {
  const files = (d.files || []).filter((f) => d.picked?.has(f.id));
  return { files, bytes: files.reduce((sum, f) => sum + f.size, 0) };
}

const badge = (name) => (/\.([a-z0-9]{1,8})$/i.exec(String(name || ""))?.[1] || "file").slice(0, 4).toUpperCase();
export function dayText(s, ts, now = Date.now()) {
  const d = new Date(Number(ts));
  if (!Number.isFinite(d.getTime())) return "";
  const year = d.getFullYear() === new Date(now).getFullYear() ? {} : { year: "numeric" };
  return d.toLocaleDateString(th(s) ? "th-TH" : "en-US", { month: "short", day: "numeric", ...year });
}
const filesWord = (s, n) => T(s, `${n} ${n === 1 ? "file" : "files"}`, `${n} ไฟล์`);

function rowHtml(s, d, f) {
  const on = d.picked.has(f.id);
  const meta = [personName(f.author), dayText(s, f.createdAt), f.messageId ? "" : T(s, "not in a post", "ยังไม่อยู่ในโพสต์")].filter(Boolean).join(" · ");
  return `<li><label class="cf-row${on ? " is-on" : ""}"><input type="checkbox" id="cf-${esc(f.id)}" data-cf-pick="${esc(f.id)}"${on ? " checked" : ""}>` +
    `<span class="cf-type" aria-hidden="true">${esc(badge(f.name))}</span><span class="cf-name"><strong title="${esc(f.name)}" translate="no">${esc(f.name)}</strong><small>${esc(meta)}</small></span>` +
    `<span class="cf-size">${esc(sizeText(f.size))}</span></label></li>`;
}

const errorBox = (d) => `<div id="modal-error" class="form-error" role="alert"${d.error ? "" : " hidden"}>${esc(d.error || "")}</div>`;

export function filesDialog(s, head, d) {
  const name = (s.spaceDetail?.channels || []).find((c) => c.id === d.channelId)?.name || "";
  const u = d.usage, sel = picked(d), n = sel.files.length;
  if (d.confirm) {
    return `<div class="modal-inner chan-dialog cf-confirm" data-dialog="space-ch-files">${head(T(s, `Delete ${filesWord(s, n)} from #${name}?`, `ลบ ${n} ไฟล์ออกจาก #${name}?`))}
      <p>${esc(T(s, `They are removed for everyone in this Space. This can't be undone. The posts stay and show that the file was deleted. A device that already downloaded a file keeps its copy.`,
        `ไฟล์จะหายไปสำหรับทุกคนใน Space นี้ และกู้คืนไม่ได้ โพสต์ยังอยู่และแสดงว่าไฟล์ถูกลบแล้ว เครื่องที่ดาวน์โหลดไฟล์ไปแล้วยังมีสำเนาของตัวเอง`))}</p>${errorBox(d)}
      <div class="modal-foot">${btn(T(s, "Cancel", "ยกเลิก"), "cf-back", { cls: "button", attrs: d.busy ? "disabled" : "autofocus" })}${
        btn(d.busy ? T(s, "Deleting…", "กำลังลบ…") : T(s, "Delete files", "ลบไฟล์"), "cf-delete", { cls: "button danger", attrs: d.busy ? "disabled" : "" })}</div></div>`;
  }
  const title = head(T(s, `Files in #${name}`, `ไฟล์ใน #${name}`));
  if (!d.files) {
    return `<div class="modal-inner chan-dialog cf-dialog" data-dialog="space-ch-files">${title}${d.error ? "" : sk.region(T(s, "Loading files…", "กำลังโหลดรายการไฟล์…"), sk.repeat(4, (i) => sk.listRow({ title: ["52%", "38%", "60%", "44%"][i], sub: "30%", iconSize: 34, extra: "cf-sk" })), { tone: "surface" })}${errorBox(d)}
      <div class="modal-foot">${d.error ? btn(T(s, "Try again", "ลองอีกครั้ง"), "cf-reload", { cls: "button" }) : ""}${btn(T(s, "Close", "ปิด"), "close-modal", { cls: "button" })}</div></div>`;
  }
  const rows = shownFiles(d.files, d.query, d.sort);
  const old = oldFiles(rows).length;
  const option = (v, label) => `<option value="${v}"${d.sort === v ? " selected" : ""}>${esc(label)}</option>`;
  // The two rounded numbers people see are the ones subtracted.
  const leaves = one(Math.max(0, Math.round((mb(u.used) - mb(sel.bytes)) * 10) / 10));
  const list = rows.length ? `<ul class="cf-list" data-scroll="cf-list" data-follow="off">${rows.map((f) => rowHtml(s, d, f)).join("")}</ul>`
    : `<p class="cf-empty">${esc(d.files.length ? T(s, "No file matches this search.", "ไม่พบไฟล์ที่ตรงกับคำค้น") : T(s, "No files in this channel.", "ห้องนี้ยังไม่มีไฟล์"))}</p>`;
  return `<div class="modal-inner chan-dialog cf-dialog" data-dialog="space-ch-files">${title}
    <p class="cf-total"><strong>${esc(usedText(s, u))}</strong><span>${esc(filesWord(s, u.count))}</span></p>${bar(s, u, sel.bytes)}
    <p class="cf-after">${esc(n ? T(s, `Deleting the selected files leaves ${leaves} MB used.`, `ลบไฟล์ที่เลือกแล้วจะเหลือใช้ ${leaves} MB`) : T(s, "Pick the files to delete.", "เลือกไฟล์ที่จะลบ"))}</p>
    <div class="cf-tools"><label class="cf-find">${icon("search", 14)}<span class="sr-only">${esc(T(s, "Find a file", "ค้นหาไฟล์"))}</span><input type="search" id="cf-query" value="${esc(d.query)}" placeholder="${esc(T(s, "Find a file", "ค้นหาไฟล์"))}" autocomplete="off" spellcheck="false"></label>
      <label class="cf-sort"><span class="sr-only">${esc(T(s, "Order", "เรียงตาม"))}</span><select id="cf-sort">${option("size", T(s, "Largest first", "ใหญ่สุดก่อน"))}${option("old", T(s, "Oldest first", "เก่าสุดก่อน"))}${option("new", T(s, "Newest first", "ใหม่สุดก่อน"))}${option("name", T(s, "Name A–Z", "ชื่อ A–Z"))}</select>${icon("down", 13)}</label>
      ${btn(T(s, `Select ${OLD_DAYS}+ days`, `เลือกที่เกิน ${OLD_DAYS} วัน`), "cf-old", { cls: "button", title: T(s, `Select files older than ${OLD_DAYS} days`, `เลือกไฟล์ที่เก่ากว่า ${OLD_DAYS} วัน`), attrs: old ? "" : "disabled" })}</div>
    ${list}${errorBox(d)}
    <div class="modal-foot cf-foot"><span role="status">${esc(n ? T(s, `${n} selected · frees ${sizeText(sel.bytes)}`, `เลือก ${n} ไฟล์ · ได้พื้นที่คืน ${sizeText(sel.bytes)}`) : T(s, "Nothing selected", "ยังไม่ได้เลือกไฟล์"))}</span>${
      btn(T(s, "Close", "ปิด"), "close-modal", { cls: "button" })}${btn(n ? T(s, `Delete ${filesWord(s, n)}…`, `ลบ ${n} ไฟล์…`) : T(s, "Delete…", "ลบ…"), "cf-ask", { cls: "button danger", attrs: n ? "" : "disabled" })}</div></div>`;
}

// ---------- behaviour ----------

/**
 * `app`: { state, paint, invoke, openDialog, closeModal, repaintDialog, announce, refresh, detailError }.
 */
export function installChannelFiles(app) {
  const { state } = app;
  const c = (state.chanFiles = { usage: {} });
  const asked = new Map(); // key -> { mark, at, failed }
  let inflight = "";

  // A new attachment or a deletion in the open conversation moves this.
  const markOf = () => (state.threadFor === state.taskId ? state.thread || [] : [])
    .reduce((n, m) => n + (m.attachments || []).reduce((k, a) => k + (a.deletedAt ? 1000 : 1), 0), 0);

  function keep(key, res) {
    if (!res?.cap) return;
    const { used, count, cap } = res;
    c.usage[key] = { used, count, cap };
  }

  /** After every paint: read the open channel's file space when it is new, changed or old. */
  async function sync() {
    const ctx = channelContext(state);
    if (!ctx || state.spaceDetail?.space?.id !== ctx.spaceId || state.spaceDetail.channelFiles !== 1 || inflight) return;
    const seen = asked.get(ctx.key), mark = markOf(), now = Date.now();
    if (seen && (seen.failed ? now - seen.at < RETRY_MS : seen.mark === mark && now - seen.at < FRESH_MS)) return;
    inflight = ctx.key;
    asked.set(ctx.key, { mark, at: now, failed: false });
    try {
      const before = JSON.stringify(c.usage[ctx.key]);
      keep(ctx.key, await app.invoke("desktop.spaceChannelFiles", { spaceId: ctx.spaceId, channelId: ctx.channelId, summary: true }));
      if (JSON.stringify(c.usage[ctx.key]) !== before) app.paint();
    } catch { asked.set(ctx.key, { mark, at: now, failed: true }); } // offline: the last numbers stay
    finally { inflight = ""; }
  }

  async function load(d) {
    d.error = "";
    app.repaintDialog();
    try {
      const res = await app.invoke("desktop.spaceChannelFiles", { spaceId: d.spaceId, channelId: d.channelId });
      if (res?.supported === false) throw new Error(T(state, "This Cloud Relay cannot list files yet. Update the relay, then try again.", "Cloud Relay นี้ยังแสดงรายการไฟล์ไม่ได้ อัปเดตรีเลย์แล้วลองอีกครั้ง"));
      d.files = (Array.isArray(res?.files) ? res.files : []).map((f) => ({ ...f, name: String(f.name || ""), author: String(f.author || ""), size: Number(f.size) || 0, createdAt: Number(f.createdAt) || 0 }));
      d.usage = { used: res.used, count: res.count, cap: res.cap };
      keep(d.spaceId + ":" + d.channelId, res);
      const live = new Set(d.files.map((f) => f.id));
      for (const id of d.picked) if (!live.has(id)) d.picked.delete(id);
    } catch (err) { d.error = app.detailError(err); }
    if (state.dialog === d) app.repaintDialog();
    app.paint();
  }

  async function remove(d) {
    const sel = picked(d);
    if (!sel.files.length || d.busy) return;
    d.busy = true;
    d.error = "";
    app.repaintDialog();
    try {
      const res = await app.invoke("desktop.spaceChannelFilesDelete", { spaceId: d.spaceId, channelId: d.channelId, ids: sel.files.map((f) => f.id), by: state.settings?.userName || "" });
      keep(d.spaceId + ":" + d.channelId, res);
      app.announce(T(state, `Deleted ${filesWord(state, res.removed)}. ${sizeText(res.freed)} is free again.`, `ลบ ${res.removed} ไฟล์แล้ว ได้พื้นที่คืน ${sizeText(res.freed)}`));
      d.picked.clear();
      d.confirm = false;
      d.busy = false;
      await load(d);
      await app.refresh();
    } catch (err) {
      // Some files may be gone already (a long list goes in several calls): read the list again.
      d.busy = false;
      d.confirm = false;
      await load(d);
      d.error = app.detailError(err);
      if (state.dialog === d) app.repaintDialog();
    }
  }

  const current = () => (state.dialog?.type === "space-ch-files" ? state.dialog : null);

  document.addEventListener("click", (e) => {
    const act = e.target.closest?.('[data-act^="cf-"]')?.dataset.act;
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    if (act === "cf-open") {
      const ctx = channelSpace(state);
      if (!ctx?.manage) return;
      const d = { type: "space-ch-files", spaceId: ctx.spaceId, channelId: ctx.channelId, files: null, usage: null, picked: new Set(), query: "", sort: "size", confirm: false, busy: false, error: "" };
      app.openDialog(d);
      load(d);
      return;
    }
    const d = current();
    if (!d) return;
    if (act === "cf-reload") load(d);
    else if (act === "cf-delete") remove(d);
    else {
      if (act === "cf-old") for (const f of oldFiles(shownFiles(d.files, d.query, d.sort))) d.picked.add(f.id);
      else if (act === "cf-ask") d.confirm = picked(d).files.length > 0;
      else if (act === "cf-back") d.confirm = false;
      d.error = "";
      app.repaintDialog();
      // The safe button first; coming back, the button that asked.
      if (act === "cf-ask") document.querySelector('#modal [data-act="cf-back"]')?.focus();
      if (act === "cf-back") document.querySelector('#modal [data-act="cf-ask"]')?.focus();
    }
  }, true);

  document.addEventListener("input", (e) => {
    const d = current();
    if (!d || e.target.id !== "cf-query" || e.isComposing) return;
    d.query = e.target.value;
    app.repaintDialog();
  });
  document.addEventListener("change", (e) => {
    const d = current();
    if (!d) return;
    if (e.target.id === "cf-sort") d.sort = e.target.value;
    else if (e.target.dataset?.cfPick) d.picked[e.target.checked ? "add" : "delete"](e.target.dataset.cfPick);
    else return;
    app.repaintDialog();
  });

  return { sync };
}
