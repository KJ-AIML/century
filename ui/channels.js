// W2 channel management for Space channels (relay + Rust: src-tauri/src/space_channels.rs).
//  - Channel settings: rename, topic, archive / unarchive, delete (typed confirm), order, mute
//    (mute is local to this device: localStorage, never sent to the relay).
//  - Messages: edit / delete your own post (tombstone), pin / unpin (pinned bar), copy a link
//    to a message, and jump to it (scroll + highlight), also across channels.
//  - Move to channel… (your own post): a linked copy of the thread in another chat channel.
// Every value from the relay (names, topics, pin excerpts, authors) goes through esc().
// A relay without these routes has no `channelManage` flag in the Space detail: every action
// here is then hidden, and the meta poll never starts.
import { esc, btn, icon } from "./visuals.js";
import { createGate, LOCAL_CHECK_MS, LEGACY_META_MS } from "./sync-watch.js";
import { filesDialog } from "./channel-files.js";
import { channelAgents, readTurns, turnsSection } from "./turns.js";

export const NAME_MAX = 48;
// W3 perf: the open channel's meta is read when the Space's meta revision moves (checked
// locally every 2.5 s, no relay request); a relay without the sync route every 30 s (was 12 s).
export const META_POLL_MS = LOCAL_CHECK_MS;
const MUTE_KEY = "century-muted-channels";
const JUMP_MS = 2400;

const th = (s) => s?.settings?.language === "th";
const T = (s, en, thai) => (th(s) ? thai : en);

// ---------- names (same rules as relay/src/channels.ts and space_channels.rs) ----------

const DROP_RE = /[^a-z0-9_ก-ฺเ-๎๐-๙]+/gu;
const WORD_RE = /[a-z0-9ก-ฮ๐-๙]/u;

/** "Backend API!" -> "backend-api", "ทีม ออกแบบ" -> "ทีม-ออกแบบ"; "" when nothing usable is left. */
export function channelSlug(raw) {
  const dashed = String(raw ?? "").normalize("NFC").toLowerCase().replace(DROP_RE, "-").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  const clipped = Array.from(dashed).slice(0, NAME_MAX).join("").replace(/-+$/g, "");
  return WORD_RE.test(clipped) ? clipped : "";
}

export function channelNameError(raw, thai = false) {
  const text = String(raw ?? "");
  if (!text.trim()) return thai ? "ใส่ชื่อห้อง" : "Channel name is required.";
  if (text.length > 80 || /[\u0000-\u001f\u007f]/.test(text)) return thai ? "ชื่อห้องต้องเป็นบรรทัดเดียว ไม่เกิน 48 ตัวอักษร" : "Channel names are one line of at most 48 characters.";
  if (!channelSlug(text)) return thai ? "ใช้ตัวอักษรหรือตัวเลขในชื่อห้อง (a-z, 0-9, ภาษาไทย, - และ _)" : "Use letters or digits in the channel name (a-z, 0-9, Thai, - and _).";
  return "";
}

// ---------- mute (this device only) ----------

export function readMuted(storage = globalThis.localStorage) {
  try { return JSON.parse(storage?.getItem(MUTE_KEY) || "{}") || {}; } catch { return {}; }
}
function writeMuted(map, storage = globalThis.localStorage) {
  try { storage?.setItem(MUTE_KEY, JSON.stringify(map)); } catch {}
}
/** For the sidebar and notifications (w2-notify): true when this device muted the channel. */
export function isChannelMuted(spaceId, channelId, map = readMuted()) {
  return Boolean(map[spaceId + ":" + channelId]);
}
export function toggleMuted(spaceId, channelId, storage = globalThis.localStorage) {
  const map = readMuted(storage);
  const key = spaceId + ":" + channelId;
  if (map[key]) delete map[key]; else map[key] = true;
  writeMuted(map, storage);
  return Boolean(map[key]);
}

// ---------- order ----------

const GROUP = { chat: "chat", board: "work", issues: "work", resources: "resources" };
const groupOf = (c) => GROUP[c.kind] || "chat";

/** Full id order after moving `id` one place up (-1) or down (+1) among the open channels of its sidebar group; null at the edge. */
export function moveChannel(channels, id, dir) {
  const list = (channels || []).map((c) => c.id);
  const me = (channels || []).find((c) => c.id === id);
  if (!me || me.archived) return null;
  const peers = channels.filter((c) => groupOf(c) === groupOf(me) && !c.archived);
  const at = peers.findIndex((c) => c.id === id);
  const other = peers[at + (dir < 0 ? -1 : 1)];
  if (!other) return null;
  const a = list.indexOf(id), b = list.indexOf(other.id);
  [list[a], list[b]] = [list[b], list[a]];
  return list;
}

/** Full id order with every sidebar group sorted A-Z (groups keep their slots). */
export function sortedChannelIds(channels) {
  const list = channels || [];
  const sorted = {};
  for (const c of list) (sorted[groupOf(c)] ||= []).push(c);
  for (const g of Object.keys(sorted)) sorted[g].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const next = {};
  return list.map((c) => { const g = groupOf(c); next[g] = (next[g] || 0) + 1; return sorted[g][next[g] - 1].id; });
}

// ---------- links ----------

const LINK_RE = /century:\/\/space\/([A-Za-z0-9-]{1,64})\/channel\/([A-Za-z0-9-]{1,64})\/message\/([A-Za-z0-9-]{1,64})/g;
export function messageLink(spaceId, channelId, messageId) {
  return `century://space/${spaceId}/channel/${channelId}/message/${messageId}`;
}
export function parseMessageLink(text) {
  LINK_RE.lastIndex = 0;
  const m = LINK_RE.exec(String(text ?? ""));
  return m ? { spaceId: m[1], channelId: m[2], messageId: m[3] } : null;
}
/** Message links in rendered post HTML become jump buttons (text outside tags and code only). */
export function linkifyMessageLinks(html) {
  if (!String(html).includes("century://")) return html;
  return String(html).split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>|<[^>]+>)/).map((part, i) => i % 2 ? part :
    part.replace(LINK_RE, (all, sp, ch, msg) => `<button type="button" class="chan-link" data-act="chan-jump" data-link="${esc(all)}" title="${esc(all)}">${icon("link", 12)}<span>message</span></button>`)).join("");
}

// ---------- context and overlay ----------

/** The joined Space #channel open in the conversation view, or null. */
export function channelContext(s) {
  if (s.view !== "desk" || !s.taskId) return null;
  const bound = (s.data?.localSpaces?.channels || []).find((row) => row.localTaskId === s.taskId && row.kind === "chat");
  if (!bound) return null;
  const detail = s.spaceDetail?.space?.id === bound.spaceId ? s.spaceDetail : null;
  const channel = (detail?.channels || []).find((c) => c.id === bound.channelId) || null;
  return {
    spaceId: bound.spaceId, channelId: bound.channelId, channel,
    archived: Boolean(channel?.archived),
    supported: Boolean(detail?.channelManage),
    key: bound.spaceId + ":" + bound.channelId,
  };
}

export function metaRows(s, key) {
  return s.chan?.meta?.[key]?.rows || new Map();
}

/** Thread rows with the relay overlay applied: edited text, tombstones, pins. */
export function overlay(thread, rows) {
  if (!rows || !rows.size) return thread;
  return thread.map((m) => {
    const meta = rows.get(m.id);
    if (!meta) return m;
    const next = { ...m, pinned: Boolean(meta.pinnedAt), pinnedBy: meta.pinnedBy || "" };
    if (meta.deletedAt) return { ...next, deleted: true, body: "", pinned: false };
    if (meta.editedAt && typeof meta.body === "string") return { ...next, body: meta.body, edited: true, editedAt: meta.editedAt };
    return next;
  });
}

export function channelThread(s, t) {
  const ctx = channelContext(s);
  if (!ctx?.supported || s.taskId !== t.id) return s.thread;
  return overlay(s.thread, metaRows(s, ctx.key));
}

/** A post this device's owner wrote (not an agent, not a mirrored post from another device). */
export function isOwnPost(m) {
  return Boolean(m && m.id && !m.sessionId && !m.inputTarget && !String(m.author || "").includes(" · "));
}

/** Hover toolbar buttons for one message (after the existing Read button). */
export function messageTools(s, m) {
  const ctx = channelContext(s);
  if (!ctx?.supported || !m?.id || m.deleted) return "";
  const ib = (label, act, glyph, extra = "") => btn("", act, { id: m.id, cls: "icon-button chan-tool", glyph, title: label, attrs: `aria-label="${esc(label)}" ${extra}` });
  return ib(T(s, "Copy link to message", "คัดลอกลิงก์ข้อความ"), "chan-msg-link", "link") +
    (ctx.archived ? "" : ib(m.pinned ? T(s, "Unpin from channel", "เลิกปักหมุด") : T(s, "Pin to channel", "ปักหมุดในห้อง"), "chan-msg-pin", "pin", `data-pinned="${m.pinned ? "true" : "false"}" aria-pressed="${m.pinned ? "true" : "false"}"`)) +
    (isOwnPost(m) && !ctx.archived && moveTargets(s, ctx.spaceId, ctx.channelId).length ? ib(T(s, "Move to channel…", "ย้ายไปห้องอื่น…"), "chan-msg-move", "arrow") : "") +
    (isOwnPost(m) && !ctx.archived ? ib(T(s, "Edit message", "แก้ไขข้อความ"), "chan-msg-edit", "pencil") + ib(T(s, "Delete message", "ลบข้อความ"), "chan-msg-delete", "trash") : "");
}

// ---------- move to channel (blind user 2) ----------
// A copy, not a true move: each channel is its own relay room and every device holds its own
// copy of each message. The backend (desktop.spaceMessageMove, src-tauri/src/store/space_move.rs)
// posts the thread into the target channel as one note, "Moved from #general: <link>", and a
// "Moved to #releases: <link>" note here. Both sync like any post; the originals stay.

/** Other chat channels of the Space as move targets; not joined here or archived = disabled with why. */
export function moveTargets(s, spaceId, fromChannelId) {
  const detail = s.spaceDetail?.space?.id === spaceId ? s.spaceDetail : null;
  const bound = [...(detail?.localChannels || []), ...(s.data?.localSpaces?.channels || [])];
  const joined = (id) => bound.some((row) => row.spaceId === spaceId && row.channelId === id && (row.kind || "chat") === "chat" && row.localTaskId);
  return (detail?.channels || []).filter((c) => (c.kind || "chat") === "chat" && c.id !== fromChannelId).map((c) => {
    const why = c.archived ? T(s, "Archived, read only", "เก็บถาวรแล้ว อ่านได้อย่างเดียว")
      : !joined(c.id) ? T(s, `Join #${c.name} on this device first`, `เข้าร่วม #${c.name} บนเครื่องนี้ก่อน`) : "";
    return { id: c.id, name: c.name, disabled: Boolean(why), why };
  });
}

/** The replies under a post as people see them (deleted ones left out), as the backend copies them. */
export function threadReplies(s, messageId) {
  return (channelThread(s, { id: s.taskId }) || []).filter((m) => m.replyTo === messageId && !m.deleted);
}

function moveDialog(s, head, d) {
  const targets = moveTargets(s, d.spaceId, d.channelId);
  const first = targets.find((x) => !x.disabled);
  const from = (s.spaceDetail?.channels || []).find((c) => c.id === d.channelId)?.name || "";
  const n = Number(d.replies) || 0;
  const more = n ? T(s, n === 1 ? "and 1 reply" : `and ${n} replies`, `และคำตอบ ${n} ข้อความ`) : "";
  const row = (x) => `<label class="chan-move-row${x.disabled ? " is-disabled" : ""}"><input type="radio" name="toChannelId" value="${esc(x.id)}"${x === first ? " checked" : ""}${x.disabled ? " disabled" : ""} />` +
    `${icon("hash", 14)}<span class="mono">${esc(x.name)}</span>${x.why ? `<small>${esc(x.why)}</small>` : ""}</label>`;
  return `<div class="modal-inner chan-dialog" data-dialog="space-msg-move">${head(T(s, "Move thread to another channel", "ย้ายเธรดไปห้องอื่น"))}
    <form class="form-grid" data-form="space-msg-move">
      <blockquote class="chan-quote" translate="no">${esc(d.excerpt || "")}</blockquote>${more ? `<p class="chan-move-more">${esc(more)}</p>` : ""}
      <fieldset class="chan-move-list"><legend>${esc(T(s, "Move to", "ย้ายไปที่"))}</legend>${targets.map(row).join("")}</fieldset>
      ${first ? "" : `<p class="form-hint">${esc(T(s, "Join another channel on this device first (Space sidebar, the channel, Join).", "เข้าร่วมห้องอื่นบนเครื่องนี้ก่อน (แถบข้าง Space เลือกห้อง แล้วกดเข้าร่วม)"))}</p>`}
      <p class="form-hint">${esc(T(s, `Every device gets a copy in the channel you pick, marked “Moved from #${from}” with a link back. The original stays here with a “Moved to” note. Agents are not asked again.`,
        `ทุกเครื่องจะได้สำเนาในห้องที่เลือก พร้อมป้าย “ย้ายมาจาก #${from}” และลิงก์กลับ ข้อความเดิมยังอยู่ที่นี่พร้อมโน้ต “ย้ายไปที่” เอเจนต์จะไม่ถูกถามซ้ำ`))}</p>
      <div class="modal-foot">${btn(T(s, "Cancel", "ยกเลิก"), "close-modal", { cls: "button" })}<button type="submit" class="button primary"${first ? "" : " disabled"}>${esc(T(s, "Move thread", "ย้ายเธรด"))}</button></div>
    </form>${errorBox}</div>`;
}

/** Small lines inside a message: "Pinned by …" above, "edited" after the text. */
export function pinnedLine(s, m) {
  if (!m?.pinned) return "";
  return `<div class="chan-pinned-line">${icon("pin", 12)}<span>${esc(m.pinnedBy ? T(s, "Pinned by " + m.pinnedBy, "ปักหมุดโดย " + m.pinnedBy) : T(s, "Pinned", "ปักหมุดแล้ว"))}</span></div>`;
}
export function editedMark(s, m) {
  if (!m?.edited) return "";
  const at = m.editedAt ? new Date(Number(m.editedAt)).toLocaleString(T(s, undefined, "th-TH")) : "";
  return `<small class="chan-edited" title="${esc(at)}">${esc(T(s, "edited", "แก้ไขแล้ว"))}</small>`;
}
export function tombstone(s) {
  return `<p class="chan-tombstone">${icon("trash", 13)}<span>${esc(T(s, "This message was deleted.", "ข้อความนี้ถูกลบแล้ว"))}</span></p>`;
}

/** The pinned bar under the Space brief: latest pin, and every pin in a list. */
export function pinnedBar(s, t) {
  const ctx = channelContext(s);
  if (!ctx?.supported || s.taskId !== t.id) return "";
  const pins = [...metaRows(s, ctx.key).values()].filter((m) => m.pinnedAt && !m.deletedAt)
    .sort((a, b) => Number(b.pinnedAt) - Number(a.pinnedAt));
  const archived = ctx.archived
    ? `<div class="chan-archived-bar" role="note">${icon("box", 14)}<p><strong>${esc(T(s, "Archived", "เก็บถาวรแล้ว"))}</strong> · ${esc(T(s, "read only on every device. Unarchive to post again.", "อ่านได้อย่างเดียวทุกเครื่อง เลิกเก็บถาวรเพื่อโพสต์อีกครั้ง"))}</p>` +
      btn(T(s, "Unarchive", "เลิกเก็บถาวร"), "chan-archive", { id: ctx.channelId, cls: "button compact", attrs: 'data-archived="false"' }) + "</div>"
    : "";
  if (!pins.length) return archived;
  const latest = pins[0];
  const item = (p) => `<button type="button" class="chan-pin-item" data-act="chan-jump-msg" data-id="${esc(p.messageId)}">` +
    `<span class="chan-pin-author">${esc(p.pinAuthor || "")}</span><span class="chan-pin-text">${esc(p.pinExcerpt || "")}</span></button>`;
  return archived + `<details class="chan-pins" data-expand="pins-${esc(ctx.key)}"><summary>${icon("pin", 14)}<span class="chan-pins-count">${esc(
    T(s, pins.length === 1 ? "1 pinned" : pins.length + " pinned", "ปักหมุด " + pins.length))}</span><span class="chan-pins-latest">${esc(latest.pinExcerpt || "")}</span>${icon("down", 13)}</summary>` +
    `<div class="chan-pins-list">${pins.map(item).join("")}</div></details>`;
}

/** Header button (conversation view): channel settings. */
export function headButton(s, t) {
  const ctx = channelContext(s);
  if (!ctx?.supported || !ctx.channel || s.taskId !== t.id) return "";
  const label = T(s, "Channel settings", "ตั้งค่าห้อง");
  return btn("", "chan-settings", { id: ctx.channelId, cls: "icon-button conv-icon chan-settings-btn", glyph: "settings", title: label, attrs: `aria-label="${esc(label)}"` });
}

// ---------- sidebar ----------

/** Archived channels under a collapsed "Archived" group (rows built by the sidebar's channelRow). */
export function archivedSection(s, archived, channelRow) {
  if (!archived.length) return "";
  return `<details class="sb-section sb-archived" data-expand="sb-archived"><summary class="sb-label"><span>${esc(T(s, "Archived", "เก็บถาวร"))}</span><span class="sb-count">${archived.length}</span></summary>${archived.map(channelRow).join("")}</details>`;
}
export function muteMark(s, spaceId, channelId, map) {
  return isChannelMuted(spaceId, channelId, map) ? `<span class="sb-meta chan-muted-mark" title="${esc(T(s, "Muted on this device", "ปิดเสียงบนเครื่องนี้"))}">${icon("moon", 12)}</span>` : "";
}

// ---------- dialogs ----------

const kindLabel = (s, kind) => ({
  chat: T(s, "Chat", "แชท"), board: T(s, "Task board", "บอร์ดงาน"), issues: T(s, "Issues", "Issue"), resources: T(s, "Resources", "ทรัพยากร"),
}[kind] || T(s, "Chat", "แชท"));
const glyphOf = (kind) => ({ board: "board", issues: "flag", resources: "box" }[kind] || "hash");
const errorBox = '<div id="modal-error" class="form-error" role="alert" hidden></div>';

export function channelDialog(s, head) {
  const d = s.dialog;
  const detail = s.spaceDetail?.space?.id === d.spaceId ? s.spaceDetail : null;
  const channels = detail?.channels || [];
  const ch = channels.find((c) => c.id === d.channelId);
  if (d.type === "space-ch-files") return filesDialog(s, head, d);
  if (d.type === "space-ch-manage") return manageDialog(s, head, d, channels);
  if (d.type === "space-msg-move") return moveDialog(s, head, d);
  if (d.type === "space-msg-edit") {
    return `<div class="modal-inner chan-dialog" data-dialog="space-msg-edit">${head(T(s, "Edit message", "แก้ไขข้อความ"))}
      <form class="form-grid" data-form="space-msg-edit">
        <label class="field"><span>${esc(T(s, "Message", "ข้อความ"))}</span>
          <textarea name="body" rows="5" required autofocus maxlength="40000">${esc(d.body || "")}</textarea></label>
        <p class="form-hint">${esc(T(s, "Every device in the Space sees the new text, marked edited.", "ทุกเครื่องใน Space จะเห็นข้อความใหม่ พร้อมป้ายแก้ไขแล้ว"))}</p>
        <div class="modal-foot">${btn(T(s, "Cancel", "ยกเลิก"), "close-modal", { cls: "button" })}<button type="submit" class="button primary">${esc(T(s, "Save", "บันทึก"))}</button></div>
      </form>${errorBox}</div>`;
  }
  if (d.type === "space-msg-delete") {
    return `<div class="modal-inner chan-dialog" data-dialog="space-msg-delete">${head(T(s, "Delete message?", "ลบข้อความ?"))}
      <form class="form-grid" data-form="space-msg-delete">
        <blockquote class="chan-quote" translate="no">${esc(d.excerpt || "")}</blockquote>
        <p class="form-hint">${esc(T(s, "Every device shows “This message was deleted.” instead. You cannot undo this.", "ทุกเครื่องจะแสดง “ข้อความนี้ถูกลบแล้ว” แทน ย้อนกลับไม่ได้"))}</p>
        <div class="modal-foot">${btn(T(s, "Cancel", "ยกเลิก"), "close-modal", { cls: "button" })}<button type="submit" class="button danger">${esc(T(s, "Delete message", "ลบข้อความ"))}</button></div>
      </form>${errorBox}</div>`;
  }
  if (!ch) {
    return `<div class="modal-inner chan-dialog">${head(T(s, "Channel settings", "ตั้งค่าห้อง"))}<p class="form-hint">${esc(T(s, "This channel is no longer in the Space.", "ห้องนี้ไม่อยู่ใน Space แล้ว"))}</p></div>`;
  }
  if (d.type === "space-ch-delete") {
    return `<div class="modal-inner chan-dialog" data-dialog="space-ch-delete">${head(T(s, "Delete #" + ch.name + "?", "ลบห้อง #" + ch.name + "?"))}
      <form class="form-grid" data-form="space-ch-delete">
        <p class="form-hint">${esc(T(s, "The channel leaves the sidebar on every device, with its pins and edits. Messages already on a device stay on that device. You cannot undo this; archive keeps everything instead.",
          "ห้องนี้จะหายจากแถบข้างของทุกเครื่อง รวมถึงข้อความที่ปักหมุดและประวัติการแก้ไข ส่วนข้อความที่โหลดลงเครื่องไหนไปแล้ว จะยังอยู่ในเครื่องนั้น ลบแล้วกู้คืนไม่ได้ ถ้าอยากเก็บไว้ ให้เลือกเก็บถาวรแทน"))}</p>
        <label class="field"><span>${esc(T(s, "Type " + ch.name + " to confirm", "พิมพ์ " + ch.name + " เพื่อยืนยัน"))}</span>
          <input name="confirm" required autofocus autocomplete="off" spellcheck="false" data-expect="${esc(ch.name)}" /></label>
        <div class="modal-foot">${btn(T(s, "Cancel", "ยกเลิก"), "chan-settings", { id: ch.id, cls: "button" })}<button type="submit" class="button danger" disabled>${esc(T(s, "Delete channel", "ลบห้อง"))}</button></div>
      </form>${errorBox}</div>`;
  }
  // space-ch-settings
  const muted = isChannelMuted(d.spaceId, ch.id, s.chan?.muted || readMuted());
  const up = moveChannel(channels, ch.id, -1), down = moveChannel(channels, ch.id, 1);
  return `<div class="modal-inner chan-dialog" data-dialog="space-ch-settings">${head(T(s, "Channel settings", "ตั้งค่าห้อง"))}
    <p class="chan-dialog-sub">${icon(glyphOf(ch.kind), 14)}<span class="mono">${esc(ch.name)}</span><small>${esc(kindLabel(s, ch.kind))}${ch.archived ? " · " + esc(T(s, "Archived", "เก็บถาวร")) : ""}</small></p>
    <form class="form-grid" data-form="space-ch-settings">
      <label class="field"><span>${esc(T(s, "Name", "ชื่อห้อง"))}</span>
        <input name="name" required autocomplete="off" spellcheck="false" maxlength="80" value="${esc(ch.name)}" aria-describedby="chan-name-hint" /></label>
      <p id="chan-name-hint" class="form-hint chan-name-hint" aria-live="polite">${esc(T(s, "Lowercase, dashes, up to 48 characters. Thai is fine.", "ตัวพิมพ์เล็ก ใช้ขีดแทนช่องว่าง ไม่เกิน 48 ตัวอักษร ใช้ภาษาไทยได้"))}</p>
      <label class="field"><span>${esc(T(s, "Topic", "หัวข้อ"))}</span>
        <input name="topic" autocomplete="off" maxlength="240" value="${esc(ch.topic || "")}" placeholder="${esc(T(s, "What this channel is for", "ห้องนี้ใช้ทำอะไร"))}" /></label>
      <div class="modal-foot"><button type="submit" class="button primary">${esc(T(s, "Save", "บันทึก"))}</button></div>
    </form>
    ${detail?.canManage !== false && (ch.kind || "chat") === "chat" ? turnsPart(s, d, detail, ch) : ""}
    <div class="chan-rows">
      <div class="chan-row"><span><strong>${esc(T(s, "Mute on this device", "ปิดเสียงบนเครื่องนี้"))}</strong><small>${esc(T(s, "Only this computer. Other devices keep their own setting.", "เฉพาะเครื่องนี้ เครื่องอื่นตั้งค่าของตัวเอง"))}</small></span>
        ${btn(muted ? T(s, "Unmute", "เปิดเสียง") : T(s, "Mute", "ปิดเสียง"), "chan-mute", { id: ch.id, cls: "button compact", glyph: "moon", attrs: `aria-pressed="${muted}"` })}</div>
${detail?.canManage === false ? `<div class="da-info">${icon("info",14)}${T(s,"This device joined with a code. Ask someone with full access to reorder, archive or delete channels.","เครื่องนี้เข้าร่วมด้วยรหัส ขอให้ผู้มีสิทธิ์เต็มช่วยจัดลำดับ เก็บถาวร หรือลบห้อง")}</div>` : `      <div class="chan-row"><span><strong>${esc(T(s, "Position in the sidebar", "ตำแหน่งในแถบข้าง"))}</strong><small>${esc(T(s, "For every device in the Space.", "สำหรับทุกเครื่องใน Space"))}</small></span>
        <span class="chan-row-acts">${btn(T(s, "Move up", "เลื่อนขึ้น"), "chan-move", { id: ch.id, cls: "button compact", attrs: `data-dir="-1"${up ? "" : " disabled"}` })}${btn(T(s, "Move down", "เลื่อนลง"), "chan-move", { id: ch.id, cls: "button compact", attrs: `data-dir="1"${down ? "" : " disabled"}` })}</span></div>
      <div class="chan-row"><span><strong>${esc(ch.archived ? T(s, "Unarchive", "เลิกเก็บถาวร") : T(s, "Archive", "เก็บถาวร"))}</strong><small>${esc(ch.archived ? T(s, "Back in the sidebar, open for posts.", "กลับมาอยู่ในแถบข้าง โพสต์ได้อีกครั้ง") : T(s, "Hidden under Archived, read only. Nothing is lost.", "ซ่อนไว้ใต้ เก็บถาวร อ่านได้อย่างเดียว ไม่มีอะไรหาย"))}</small></span>
        ${btn(ch.archived ? T(s, "Unarchive", "เลิกเก็บถาวร") : T(s, "Archive", "เก็บถาวร"), "chan-archive", { id: ch.id, cls: "button compact", glyph: "box", attrs: `data-archived="${!ch.archived}"` })}</div>
      <div class="chan-row is-danger"><span><strong>${esc(T(s, "Delete channel", "ลบห้อง"))}</strong><small>${esc(T(s, "Removes it for every device. Asks you to type the name.", "ลบออกจากทุกเครื่อง ต้องพิมพ์ชื่อห้องเพื่อยืนยัน"))}</small></span>
        ${btn(T(s, "Delete…", "ลบ…"), "chan-delete", { id: ch.id, cls: "button compact danger", glyph: "trash" })}</div>`}
    </div>${errorBox}</div>`;
}

/** This device's card for a Space channel (null when it has not joined it). */
export function localTaskOf(s, spaceId, channelId) {
  const detail = s.spaceDetail?.space?.id === spaceId ? s.spaceDetail : null;
  const rows = [...(detail?.localChannels || []), ...(s.data?.localSpaces?.channels || [])];
  return rows.find((row) => row.spaceId === spaceId && row.channelId === channelId && row.localTaskId)?.localTaskId || null;
}

/** Turn-taking: the channel's "Who answers" setting (relay copy, else this device's). */
export function channelTurnsOf(s, detail, ch) {
  if (detail?.channelTurns === 1 && ch.turns) return ch.turns;
  return s.chanTurns?.[ch.id] || ch.turns || { mode: "routed", pipeline: [], hops: 6 };
}

function turnsPart(s, d, detail, ch) {
  const task = localTaskOf(s, d.spaceId, ch.id);
  const agents = task ? channelAgents(s, task) : [];
  return `<section class="chan-turns" aria-label="${esc(T(s, "Who answers", "ใครตอบ"))}"><h3>${esc(T(s, "Who answers", "ใครตอบ"))}</h3>` +
    turnsSection(s, ch, channelTurnsOf(s, detail, ch), agents, { shared: detail?.channelTurns === 1 }) + "</section>";
}

function manageDialog(s, head, d, channels) {
  const muted = s.chan?.muted || readMuted();
  const row = (c) => {
    const up = s.spaceDetail?.canManage !== false && moveChannel(channels, c.id, -1), down = s.spaceDetail?.canManage !== false && moveChannel(channels, c.id, 1);
    const tags = [c.archived ? T(s, "Archived", "เก็บถาวร") : "", isChannelMuted(d.spaceId, c.id, muted) ? T(s, "Muted", "ปิดเสียง") : ""].filter(Boolean);
    return `<li class="chan-manage-row${c.archived ? " is-archived" : ""}">${icon(glyphOf(c.kind), 14)}<span class="mono">${esc(c.name)}</span>` +
      `${tags.map((x) => `<small class="chan-tag">${esc(x)}</small>`).join("")}<span class="chan-row-acts">` +
      btn("", "chan-move", { id: c.id, cls: "icon-button chan-up", glyph: "down", title: T(s, "Move up", "เลื่อนขึ้น"), attrs: `data-dir="-1" aria-label="${esc(T(s, "Move " + c.name + " up", "เลื่อน " + c.name + " ขึ้น"))}"${up ? "" : " disabled"}` }) +
      btn("", "chan-move", { id: c.id, cls: "icon-button chan-down", glyph: "down", title: T(s, "Move down", "เลื่อนลง"), attrs: `data-dir="1" aria-label="${esc(T(s, "Move " + c.name + " down", "เลื่อน " + c.name + " ลง"))}"${down ? "" : " disabled"}` }) +
      btn("", "chan-settings", { id: c.id, cls: "icon-button", glyph: "settings", title: T(s, "Settings", "ตั้งค่า"), attrs: `aria-label="${esc(T(s, "Settings for " + c.name, "ตั้งค่า " + c.name))}"` }) +
      `</span></li>`;
  };
  return `<div class="modal-inner chan-dialog" data-dialog="space-ch-manage">${head(T(s, "Manage channels", "จัดการห้อง"))}
    <p class="form-hint">${esc(T(s, "Order, names and archive apply to every device in the Space. Mute is only this computer.", "ลำดับ ชื่อ และการเก็บถาวร มีผลกับทุกเครื่องใน Space ส่วนปิดเสียงมีผลเฉพาะเครื่องนี้"))}</p>
    <ul class="chan-manage">${channels.map(row).join("")}</ul>
    <div class="modal-foot">${btn(T(s, "Sort A–Z", "เรียง A–Z"), "chan-sort", { cls: "button" })}${btn(T(s, "Done", "เสร็จ"), "close-modal", { cls: "button primary" })}</div>
    ${errorBox}</div>`;
}

// ---------- behaviour ----------

/**
 * Wires the actions, dialogs and the meta poll. `app` gives the app's own functions:
 * { state, paint, paintThread, invoke, openDialog, closeModal, announce, loadSpace, copy, openSpace, selectChannel, refresh }.
 */
export function installChannels(app) {
  const { state } = app;
  const c = (state.chan = { meta: {}, muted: readMuted() });
  let timer = 0, polling = "", inflight = "";

  const showError = (err) => {
    const box = document.getElementById("modal-error");
    const text = String(err?.message || err || "");
    if (box && document.getElementById("modal")?.open) { box.textContent = text; box.hidden = false; }
    else app.announce(text, true);
  };
  const ctxNow = () => channelContext(state);
  const detailNow = () => state.spaceDetail;
  const channelById = (id) => (detailNow()?.channels || []).find((x) => x.id === id);

  function remember(key, res) {
    const entry = (c.meta[key] ||= { rows: new Map(), rev: 0, supported: true });
    if (res && res.supported === false) entry.supported = false;
    let changed = false;
    for (const row of Array.isArray(res?.meta) ? res.meta : []) {
      if (!row || typeof row.messageId !== "string") continue;
      entry.rows.set(row.messageId, row);
      changed = true;
    }
    if (Number.isFinite(Number(res?.rev))) entry.rev = Math.max(entry.rev, Number(res.rev));
    return changed;
  }

  const metaGate = createGate({ pick: (s) => s.metaRev, legacyMs: LEGACY_META_MS });

  async function loadMeta(ctx, { force = false, gated = false } = {}) {
    if (!ctx?.supported || (inflight === ctx.key && !force)) return;
    let seenSync = null;
    if (gated) {
      // Edits and pins only matter on screen; a hidden window checks again when shown.
      if (typeof document !== "undefined" && document.hidden) return;
      seenSync = await app.syncWatch?.current?.();
      if (app.syncWatch && !metaGate.due(seenSync, ctx.key, ctx.spaceId)) return;
    }
    inflight = ctx.key;
    try {
      const entry = c.meta[ctx.key];
      const res = await app.invoke("desktop.spaceMessageMeta", { spaceId: ctx.spaceId, channelId: ctx.channelId, after: entry?.rev || 0 });
      metaGate.mark(seenSync ?? app.syncWatch?.cached, ctx.key, ctx.spaceId);
      if (remember(ctx.key, res) && ctxNow()?.key === ctx.key) { app.paint(); app.paintThread(); }
    } catch { metaGate.fail(ctx.key); /* the poll tries again; the thread still shows the room's text */ }
    finally { if (inflight === ctx.key) inflight = ""; }
  }

  /** Called after every app paint: start or stop the meta poll for the open channel. */
  function sync() {
    const ctx = ctxNow();
    const key = ctx?.supported && c.meta[ctx.key]?.supported !== false ? ctx.key : "";
    if (key === polling) return;
    clearInterval(timer);
    polling = key;
    if (!key) return;
    loadMeta(ctx);
    timer = setInterval(() => loadMeta(ctxNow(), { gated: true }), META_POLL_MS);
  }

  function updateMeta(ctx, res) {
    if (res?.meta) remember(ctx.key, { meta: [res.meta] });
    app.paint();
    app.paintThread();
  }

  function highlight(messageId) {
    const el = document.getElementById("thread")?.querySelector(`[data-message="${CSS.escape(messageId)}"]`);
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
    el.classList.add("is-jump-target");
    setTimeout(() => el.classList.remove("is-jump-target"), JUMP_MS);
    return true;
  }
  async function jump(link) {
    if (!link) return;
    const here = ctxNow();
    if (here && here.spaceId === link.spaceId && here.channelId === link.channelId) {
      if (!highlight(link.messageId)) app.announce(T(state, "That message is not in this channel on this device yet.", "ยังไม่มีข้อความนั้นในห้องนี้บนเครื่องนี้"), true);
      return;
    }
    if (state.activeSpaceId !== link.spaceId) await app.openSpace(link.spaceId);
    if (!(detailNow()?.channels || []).some((x) => x.id === link.channelId)) {
      app.announce(T(state, "That channel is no longer in the Space.", "ห้องนั้นไม่อยู่ใน Space แล้ว"), true);
      return;
    }
    app.selectChannel(link.channelId);
    // The thread loads after the channel opens; look for the message for a few seconds.
    const until = Date.now() + 4000;
    const tick = () => { if (!highlight(link.messageId) && Date.now() < until) setTimeout(tick, 150); };
    setTimeout(tick, 60);
  }

  async function changeChannel(channelId, change, done) {
    const spaceId = state.activeSpaceId;
    const res = await app.invoke("desktop.spaceChannelUpdate", { spaceId, channelId, ...change });
    await app.loadSpace(spaceId);
    if (state.dialog?.type?.startsWith("space-ch-")) app.repaintDialog();
    app.announce(done(res?.channel || channelById(channelId) || {}));
  }

  async function reorder(ids) {
    const spaceId = state.activeSpaceId;
    await app.invoke("desktop.spaceChannelOrder", { spaceId, ids });
    await app.loadSpace(spaceId);
    if (state.dialog?.type?.startsWith("space-ch-")) app.repaintDialog();
  }

  async function run(fn, control) {
    if (control?.disabled) return;
    if (control) control.disabled = true;
    try { await fn(); } catch (err) { showError(err); }
    finally { if (control?.isConnected) control.disabled = false; }
  }

  document.addEventListener("click", (e) => {
    const t = e.target.closest?.("[data-act]");
    if (!t) return;
    const act = t.dataset.act, id = t.dataset.id || "";
    if (!act.startsWith("chan-")) return;
    e.stopPropagation();
    e.preventDefault();
    const ctx = ctxNow();
    const msg = () => (channelThread(state, { id: state.taskId }) || []).find((m) => m.id === id);
    switch (act) {
      case "chan-msg-link": {
        if (!ctx) return;
        app.copy(messageLink(ctx.spaceId, ctx.channelId, id)).then?.(() => app.announce(T(state, "Link to the message copied.", "คัดลอกลิงก์ข้อความแล้ว")));
        return;
      }
      case "chan-msg-pin": {
        if (!ctx) return;
        const pinned = t.dataset.pinned !== "true";
        run(async () => {
          const res = await app.invoke("desktop.spaceMessagePin", { spaceId: ctx.spaceId, channelId: ctx.channelId, messageId: id, pinned, by: state.settings?.userName || "" });
          updateMeta(ctx, res);
          app.announce(pinned ? T(state, "Pinned to the channel.", "ปักหมุดในห้องแล้ว") : T(state, "Unpinned.", "เลิกปักหมุดแล้ว"));
        }, t);
        return;
      }
      case "chan-msg-edit": {
        const m = msg();
        if (ctx && m) app.openDialog({ type: "space-msg-edit", spaceId: ctx.spaceId, channelId: ctx.channelId, messageId: id, body: m.body });
        return;
      }
      case "chan-msg-delete": {
        const m = msg();
        if (ctx && m) app.openDialog({ type: "space-msg-delete", spaceId: ctx.spaceId, channelId: ctx.channelId, messageId: id, excerpt: String(m.body || "").slice(0, 280) });
        return;
      }
      case "chan-msg-move": {
        const m = msg();
        if (ctx && m) app.openDialog({ type: "space-msg-move", spaceId: ctx.spaceId, channelId: ctx.channelId, messageId: id, excerpt: String(m.body || "").slice(0, 280), replies: threadReplies(state, id).length });
        return;
      }
      case "chan-jump": jump(parseMessageLink(t.dataset.link)); return;
      case "chan-jump-msg": {
        t.closest("details")?.removeAttribute("open");
        if (!highlight(id)) app.announce(T(state, "That message is not on this device yet.", "ยังไม่มีข้อความนั้นบนเครื่องนี้"), true);
        return;
      }
      case "chan-settings": {
        app.openDialog({ type: "space-ch-settings", spaceId: state.activeSpaceId, channelId: id });
        // This device's "Who answers" setting (an older relay does not store it).
        const task = localTaskOf(state, state.activeSpaceId, id);
        if (task) app.invoke("turn.settings.get", { taskId: task }).then((turns) => {
          state.chanTurns = { ...(state.chanTurns || {}), [id]: turns };
          if (state.dialog?.type === "space-ch-settings" && state.dialog.channelId === id) app.repaintDialog();
        }).catch(() => {});
        return;
      }
      case "chan-manage": app.openDialog({ type: "space-ch-manage", spaceId: state.activeSpaceId }); return;
      case "chan-delete": app.openDialog({ type: "space-ch-delete", spaceId: state.activeSpaceId, channelId: id }); return;
      case "chan-mute": {
        const on = toggleMuted(state.activeSpaceId, id);
        c.muted = readMuted();
        app.paint();
        if (state.dialog) app.repaintDialog();
        const ch = channelById(id);
        app.announce(on ? T(state, `Muted #${ch?.name || ""} on this device.`, `ปิดเสียง #${ch?.name || ""} บนเครื่องนี้แล้ว`) : T(state, `Unmuted #${ch?.name || ""}.`, `เปิดเสียง #${ch?.name || ""} แล้ว`));
        return;
      }
      case "chan-archive": {
        const archived = t.dataset.archived === "true";
        run(() => changeChannel(id, { archived }, (ch) => archived
          ? T(state, `Archived #${ch.name}.`, `เก็บถาวร #${ch.name} แล้ว`)
          : T(state, `#${ch.name} is back in the sidebar.`, `#${ch.name} กลับมาในแถบข้างแล้ว`)), t);
        return;
      }
      case "chan-move": {
        const ids = moveChannel(detailNow()?.channels || [], id, Number(t.dataset.dir));
        if (ids) run(() => reorder(ids), t);
        return;
      }
      case "chan-sort": run(() => reorder(sortedChannelIds(detailNow()?.channels || [])), t); return;
    }
  }, true);

  // Right-click (or the context-menu key) on a sidebar channel row opens its settings.
  document.addEventListener("contextmenu", (e) => {
    const row = e.target.closest?.("#space-rail .space-ch-btn[data-id]");
    if (!row || !detailNow()?.channelManage) return;
    e.preventDefault();
    app.openDialog({ type: "space-ch-settings", spaceId: state.activeSpaceId, channelId: row.dataset.id });
  });

  // Live name preview and the typed delete confirmation.
  document.addEventListener("input", (e) => {
    const input = e.target;
    if (input.matches?.('#modal form[data-form="space-ch-settings"] input[name="name"]')) {
      const hint = document.getElementById("chan-name-hint");
      if (!hint) return;
      const err = channelNameError(input.value, th(state));
      hint.textContent = err || T(state, "Saved as #" + channelSlug(input.value), "บันทึกเป็น #" + channelSlug(input.value));
      hint.classList.toggle("is-error", Boolean(err));
    } else if (input.matches?.('#modal form[data-form="space-ch-delete"] input[name="confirm"]')) {
      const submit = input.form.querySelector("button[type=submit]");
      if (submit) submit.disabled = input.value.trim() !== input.dataset.expect;
    }
  });

  document.addEventListener("submit", (e) => {
    const form = e.target;
    const mode = form.dataset?.form || "";
    if (!mode.startsWith("space-ch-") && !mode.startsWith("space-msg-")) return;
    e.preventDefault();
    e.stopPropagation();
    const d = state.dialog;
    if (!d) return;
    const data = Object.fromEntries(new FormData(form));
    const submit = form.querySelector("button[type=submit]");
    run(async () => {
      if (mode === "space-ch-settings") {
        const ch = channelById(d.channelId);
        const err = channelNameError(data.name, th(state));
        if (err) throw new Error(err);
        const change = {};
        if (channelSlug(data.name) !== ch?.name) change.name = String(data.name).trim();
        if (String(data.topic ?? "").trim() !== String(ch?.topic || "")) change.topic = String(data.topic ?? "").trim();
        if (!Object.keys(change).length) { app.closeModal(); return; }
        await changeChannel(d.channelId, change, (next) => T(state, `Saved #${next.name}.`, `บันทึก #${next.name} แล้ว`));
        app.closeModal();
      } else if (mode === "space-ch-turns") {
        const turns = readTurns(state, data);
        const shared = detailNow()?.channelTurns === 1;
        const res = await app.invoke("desktop.spaceChannelTurns", { spaceId: d.spaceId, channelId: d.channelId, turns, shared });
        state.chanTurns = { ...(state.chanTurns || {}), [d.channelId]: res?.turns || turns };
        await app.loadSpace(d.spaceId);
        if (state.dialog?.type === "space-ch-settings") app.repaintDialog();
        app.announce(res?.shared ? T(state, "Saved for every device.", "บันทึกแล้วสำหรับทุกเครื่อง") : T(state, "Saved on this device.", "บันทึกแล้วบนเครื่องนี้"));
      } else if (mode === "space-ch-delete") {
        const ch = channelById(d.channelId);
        await app.invoke("desktop.spaceChannelDelete", { spaceId: d.spaceId, channelId: d.channelId, confirm: String(data.confirm || "").trim() });
        app.closeModal();
        await app.loadSpace(d.spaceId);
        app.announce(T(state, `Deleted #${ch?.name || ""}.`, `ลบ #${ch?.name || ""} แล้ว`));
      } else if (mode === "space-msg-edit") {
        const res = await app.invoke("desktop.spaceMessageEdit", { spaceId: d.spaceId, channelId: d.channelId, messageId: d.messageId, body: String(data.body ?? "") });
        app.closeModal();
        updateMeta({ key: d.spaceId + ":" + d.channelId }, res);
        app.announce(T(state, "Message edited on every device.", "แก้ไขข้อความแล้วทุกเครื่อง"));
      } else if (mode === "space-msg-delete") {
        const res = await app.invoke("desktop.spaceMessageDelete", { spaceId: d.spaceId, channelId: d.channelId, messageId: d.messageId });
        app.closeModal();
        updateMeta({ key: d.spaceId + ":" + d.channelId }, res);
        app.announce(T(state, "Message deleted.", "ลบข้อความแล้ว"));
      } else if (mode === "space-msg-move") {
        const to = String(data.toChannelId || "");
        if (!to) throw new Error(T(state, "Pick a channel to move the thread to.", "เลือกห้องที่จะย้ายเธรดไป"));
        await app.invoke("desktop.spaceMessageMove", { spaceId: d.spaceId, messageId: d.messageId, toChannelId: to });
        app.closeModal();
        await app.refresh?.();
        const name = channelById(to)?.name || "";
        app.announce(T(state, `Moved to #${name}. Every device gets the copy; the original stays here with a link.`, `ย้ายไปที่ #${name} แล้ว ทุกเครื่องจะได้สำเนา ข้อความเดิมยังอยู่ที่นี่พร้อมลิงก์`));
      }
    }, submit);
  }, true);

  // ⌘↵ / Ctrl Enter saves the edit dialog.
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && e.target.matches?.('#modal form[data-form="space-msg-edit"] textarea')) {
      e.preventDefault();
      e.target.form.requestSubmit();
    }
  });

  return { sync, refresh: () => loadMeta(ctxNow(), { force: true }) };
}
