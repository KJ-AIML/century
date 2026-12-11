// Space management: the Tools & secrets page (list, reveal with confirm, edit, delete, add),
// the Space settings page (name, icon, colour, description, members, channels, notifications,
// Leave Space, Delete Space), the agent profile dialog for "At the table", and their dialogs.
// Every relay or user value goes through esc(). Thai through T(en, th).
// Ops (src-tauri spaces.rs): desktop.spaceSecretList / Get / Set / Delete, desktop.spaceUpdate,
// desktop.spaceLeave, desktop.spaceDelete. The relay's detail feature flags `spaceEdit` and
// `spaceDelete` tell an old (not yet deployed) relay apart: the controls stay visible, disabled,
// with a note.
import { esc, icon, avatar, ago } from "./visuals.js";
import { readMuted, isChannelMuted, toggleMuted } from "./channels.js";
import { agentProfileFacts, agentProfileButton, roleBadge, roleOf } from "./agent-profile.js";

let TH = false;
const T = (en, th) => (TH ? th : en);
const setLang = (s) => { TH = s?.settings?.language === "th"; };

/** Space colours (relay `color`); each maps to a brand token in space-admin.css. */
export const SPACE_COLORS = [
  ["coral", "Coral", "ปะการัง"], ["saffron", "Saffron", "หญ้าฝรั่น"], ["jade", "Jade", "หยก"],
  ["sky", "Sky", "ฟ้า"], ["rose", "Rose", "กุหลาบ"], ["ink", "Ink", "หมึก"],
];
export const spaceColor = (c) => (SPACE_COLORS.some(([id]) => id === c) ? c : "");

/** Initials for a Space tile: up to 3 characters, upper case, never empty. */
export function spaceInitials(name, icon = "") {
  const own = String(icon || "").trim();
  if (own) return [...own].slice(0, 3).join("").toUpperCase();
  const words = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return [...(words[0] || "SP")].slice(0, 2).join("").toUpperCase();
}

/** The local session behind an "At the table" agent row, or null (remote, or not mirrored). */
export function localAgentSession(s, agent) {
  if (!agent?.id) return null;
  return (s.data?.sessions || []).find((x) => x.id === agent.id && !x.roomPeer && x.mode !== "sample") || null;
}

/** Same name, case-insensitive, trimmed: the typed confirmation for Delete Space. */
export const confirmMatches = (typed, name) => String(typed || "").trim() === String(name || "").trim() && String(name || "").trim() !== "";

const head = (glyph, title, topic, actions = "") =>
  `<header class="sx-head"><h1>${icon(glyph, 15)}<span>${esc(title)}</span></h1>` +
  `${topic ? `<span class="sx-topic">${esc(topic)}</span>` : ""}<div class="sx-acts">${actions}</div></header>`;
const iconBtn = (glyph, act, label, extra = "") =>
  `<button type="button" class="sx-icon" data-act="${act}" aria-label="${esc(label)}" title="${esc(label)}" ${extra}>${icon(glyph, 15)}</button>`;
const errorSlot = '<div id="modal-error" class="form-error" role="alert" hidden></div>';

// ---------------------------------------------------------------- Tools & secrets

/** The keys this device stores for a Space: the loaded list, or the detail's names until it loads. */
export function secretRows(s, detail) {
  const spaceId = detail?.space?.id;
  const loaded = s.secrets?.[spaceId];
  if (loaded?.keys) return loaded.keys;
  return (detail?.secretKeys || []).map((keyName) => ({ keyName: String(keyName), updatedAt: 0 }));
}

export function spaceTools(s, detail) {
  setLang(s);
  const sp = detail.space;
  const rows = secretRows(s, detail);
  const loaded = s.secrets?.[sp.id] || {};
  const editing = s.secretEdit?.spaceId === sp.id ? s.secretEdit.keyName : "";
  const relay = s.data?.teamRelay || {};
  const relayRow = `<li class="sa-key is-system">
      <span class="sa-key-main"><span class="mono sa-key-name">CENTURY_RELAY_SECRET</span>
      <small>${relay.hasSecret ? T("Cloud Relay secret · configured", "Secret ของ Cloud Relay · ตั้งค่าแล้ว") : T("Cloud Relay secret · not set", "Secret ของ Cloud Relay · ยังไม่ได้ตั้ง")}</small></span>
      <span class="sa-key-acts"><button type="button" class="button compact" data-act="settings-page" data-id="relay">${icon("settings", 13)}${T("Change in Settings", "เปลี่ยนใน Settings")}</button></span></li>`;
  const keyRow = (k) => {
    const name = String(k.keyName);
    const when = k.updatedAt ? T("Updated ", "อัปเดต ") + ago(k.updatedAt) : T("Saved on this device", "บันทึกในเครื่องนี้");
    if (editing === name) {
      return `<li class="sa-key is-editing" data-key="${esc(name)}">
        <form class="sa-key-edit" data-form="sa-secret-save" data-space="${esc(sp.id)}" data-key="${esc(name)}">
          <label class="sa-key-main"><span class="mono sa-key-name">${esc(name)}</span>
          <input name="value" type="password" required autocomplete="off" autofocus placeholder="${esc(T("New value", "ค่าใหม่"))}" aria-label="${esc(T(`New value for ${name}`, `ค่าใหม่ของ ${name}`))}" /></label>
          <span class="sa-key-acts"><button type="button" class="button compact" data-act="sa-secret-cancel">${T("Cancel", "ยกเลิก")}</button>
          <button type="submit" class="button compact primary">${T("Save", "บันทึก")}</button></span>
        </form></li>`;
    }
    return `<li class="sa-key" data-key="${esc(name)}">
      <span class="sa-key-main"><span class="mono sa-key-name">${esc(name)}</span><small>${esc(when)} · ${T("value hidden", "ซ่อนค่าไว้")}</small></span>
      <span class="sa-key-acts">
        <button type="button" class="button compact" data-act="sa-secret-reveal" data-id="${esc(name)}" aria-label="${esc(T(`Reveal ${name}`, `แสดง ${name}`))}">${icon("eye", 13)}${T("Reveal", "แสดง")}</button>
        <button type="button" class="button compact" data-act="sa-secret-edit" data-id="${esc(name)}" aria-label="${esc(T(`Edit ${name}`, `แก้ไข ${name}`))}">${icon("pencil", 13)}${T("Edit", "แก้ไข")}</button>
        <button type="button" class="button compact danger-text" data-act="sa-secret-delete" data-id="${esc(name)}" aria-label="${esc(T(`Delete ${name}`, `ลบ ${name}`))}">${icon("trash", 13)}${T("Delete", "ลบ")}</button>
      </span></li>`;
  };
  const list = rows.length ? rows.map(keyRow).join("") : `<li class="sa-key is-empty"><span>${T("No keys for this Space on this device yet. Add one below.", "ยังไม่มีคีย์ของ Space นี้ในเครื่องนี้ เพิ่มได้ด้านล่าง")}</span></li>`;
  return `<div class="sx sx-tools" data-section="tools">${head("key", T("Tools & secrets", "เครื่องมือและความลับ"), T("Stored on this device only · never synced", "เก็บเฉพาะในเครื่องนี้ · ไม่ซิงก์"), iconBtn("refresh", "sa-secrets-refresh", T("Refresh", "รีเฟรช")))}
    <div class="sx-scroll">
      <section class="space-panel sx-panel" aria-labelledby="sa-keys-title">
        <h2 id="sa-keys-title">${T("Keys on this device", "คีย์ในเครื่องนี้")} <span class="sa-count">${rows.length}</span></h2>
        <p class="sx-note">${T("Values never leave this device and never go to the Space or to Git. Reveal asks first.", "ค่าไม่ออกจากเครื่องนี้ ไม่ขึ้น Space และไม่ลง Git จะถามก่อนแสดงค่า")}</p>
        ${loaded.error ? `<p class="sx-error" role="alert">${icon("alert", 13)}<span>${esc(loaded.error)}</span></p>` : ""}
        <ul class="sa-keys" role="list">${relayRow}${list}</ul>
      </section>
      <section class="space-panel sx-panel" aria-labelledby="sa-add-title">
        <h2 id="sa-add-title">${T("Add a key", "เพิ่มคีย์")}</h2>
        <form class="space-inline-row sx-secret" data-form="space-secret-set" data-space="${esc(sp.id)}">
          <input name="keyName" required placeholder="SPACE_TOOL_KEY" autocomplete="off" class="mono" pattern="[A-Za-z_][A-Za-z0-9_.\\-]*" maxlength="120" aria-label="${T("Key name", "ชื่อคีย์")}" />
          <input name="value" type="password" required placeholder="${T("Secret value", "ค่า Secret")}" autocomplete="off" aria-label="${T("Secret value", "ค่า Secret")}" />
          <button type="submit" class="button">${T("Save local secret", "บันทึก Secret ในเครื่อง")}</button>
        </form>
      </section>
    </div></div>`;
}

// ---------------------------------------------------------------- Space settings

export function spaceSettingsPage(s, detail) {
  setLang(s);
  const sp = detail.space;
  const local = detail.local;
  const editable = Number(detail.spaceEdit) >= 1;
  const deletable = Number(detail.spaceDelete) >= 1;
  const color = spaceColor(sp.color);
  const off = editable ? "" : " disabled";
  const oldRelay = (what) => `<p class="field-note sa-old">${icon("info", 13)}<span>${T(`This Cloud Relay can't ${what} yet. Update the relay, then try again.`, `Cloud Relay นี้ยัง${what === "edit Spaces" ? "แก้ไข Space" : "ลบ Space"}ไม่ได้ อัปเดต relay ก่อนแล้วลองใหม่`)}</span></p>`;
  const swatches = SPACE_COLORS.map(([id, en, th]) =>
    `<label class="sa-swatch" data-color="${id}" title="${esc(T(en, th))}"><input type="radio" name="color" value="${id}"${color === id ? " checked" : ""}${off} /><span aria-hidden="true"></span><span class="sr-only">${esc(T(en, th))}</span></label>`).join("") +
    `<label class="sa-swatch is-none" title="${esc(T("No colour", "ไม่มีสี"))}"><input type="radio" name="color" value=""${color ? "" : " checked"}${off} /><span aria-hidden="true">${icon("x", 11)}</span><span class="sr-only">${T("No colour", "ไม่มีสี")}</span></label>`;
  const overview = `<section class="space-panel sx-panel sa-section" id="sa-overview" aria-labelledby="sa-overview-h">
      <h2 id="sa-overview-h">${T("Overview", "ภาพรวม")}</h2>
      <form class="form-grid sa-form" data-form="sa-space-save" data-space="${esc(sp.id)}">
        <div class="sa-identity">
          <span class="sa-tile" data-color="${esc(color)}" aria-hidden="true">${esc(spaceInitials(sp.name, sp.icon))}</span>
          <label class="field"><span>${T("Space name", "ชื่อ Space")}</span><input name="name" required maxlength="80" autocomplete="off" value="${esc(sp.name)}"${off} /></label>
          <label class="field sa-initials"><span>${T("Icon", "ไอคอน")}</span><input name="icon" maxlength="3" autocomplete="off" value="${esc(sp.icon || "")}" placeholder="${esc(spaceInitials(sp.name))}" aria-describedby="sa-icon-hint"${off} /></label>
        </div>
        <p class="field-note" id="sa-icon-hint">${T("Up to 3 letters on the rail tile. Leave empty to use the name's initials.", "ตัวอักษรไม่เกิน 3 ตัวบนไอคอนแถบซ้าย เว้นว่างเพื่อใช้อักษรย่อของชื่อ")}</p>
        <fieldset class="sa-colors"><legend>${T("Colour", "สี")}</legend><div class="sa-swatches">${swatches}</div></fieldset>
        <label class="field"><span>${T("Description", "คำอธิบาย")}</span><textarea name="description" rows="2" maxlength="500"${off}>${esc(sp.description || "")}</textarea></label>
        <p class="field-note">${T("The workspace folder stays", "โฟลเดอร์ workspace ยังเป็น")} <span class="mono">${esc(sp.wsFolderName || "")}/</span>${T(" on every device.", " บนทุกเครื่อง")}</p>
        ${editable ? "" : oldRelay("edit Spaces")}
        <div class="sa-foot"><button type="submit" class="button primary"${off}>${T("Save changes", "บันทึกการเปลี่ยนแปลง")}</button></div>
      </form>
    </section>`;

  const devices = (detail.devices || []).slice().sort((a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online)));
  const agentsN = devices.reduce((n, d) => n + (d.agents || []).length, 0);
  const membersChannel = (detail.localChannels || []).find((c) => c.kind === "chat" && (detail.channels || []).some((ch) => ch.id === c.channelId));
  const members = `<section class="space-panel sx-panel sa-section" id="sa-members" aria-labelledby="sa-members-h">
      <h2 id="sa-members-h">${T("Members", "สมาชิก")} <span class="sa-count">${devices.length} ${T(devices.length === 1 ? "device" : "devices", "เครื่อง")} · ${agentsN} ${T(agentsN === 1 ? "agent" : "agents", "เอเจนต์")}</span></h2>
      <ul class="sa-devices" role="list">${devices.length ? devices.map((d) => `<li class="sa-device${d.online ? "" : " is-off"}">
          ${icon(d.platform === "win32" ? "monitor" : "laptop", 15)}<span class="sa-device-name">${esc(d.deviceName || T("Unknown device", "ไม่ทราบชื่อเครื่อง"))}</span>
          <small>${d.online ? T("Online", "ออนไลน์") : T("Offline", "ออฟไลน์")}</small>
          <span class="sa-device-agents">${(d.agents || []).map((a) => `<span class="sa-chip">${avatar(a.provider, "tiny")}${esc(a.name)}</span>`).join("") || `<small>${T("No agents", "ไม่มีเอเจนต์")}</small>`}</span></li>`).join("")
        : `<li class="sa-device is-empty">${T("No device has checked in yet.", "ยังไม่มีเครื่องไหนเชื่อมต่อ")}</li>`}</ul>
      <div class="sa-foot">${membersChannel ? `<button type="button" class="button" data-act="open-members" data-id="${esc(membersChannel.channelId)}">${icon("people", 14)}${T("Open members", "เปิดรายชื่อสมาชิก")}</button>` : `<span class="field-note">${T("Join a channel on this device to see the live member list.", "เข้าร่วมห้องบนเครื่องนี้เพื่อดูรายชื่อสมาชิกแบบสด")}</span>`}</div>
    </section>`;

  const glyph = { board: "board", issues: "flag", resources: "box" };
  const chans = (detail.channels || []);
  const channels = `<section class="space-panel sx-panel sa-section" id="sa-channels" aria-labelledby="sa-channels-h">
      <h2 id="sa-channels-h">${T("Channels", "ห้อง")} <span class="sa-count">${chans.length}</span></h2>
      <ul class="sa-channels" role="list">${chans.map((c) => `<li><button type="button" class="sa-ch" data-act="select-space-channel" data-id="${esc(c.id)}">${icon(glyph[c.kind] || "hash", 14)}<span>${esc(c.name)}</span>${c.archived ? `<small>${T("Archived", "เก็บถาวร")}</small>` : ""}</button></li>`).join("")}</ul>
      <div class="sa-foot"><button type="button" class="button" data-act="open-space-add-channel">${icon("plus", 14)}${T("Add channel", "เพิ่มห้อง")}</button>
        ${detail.channelManage ? `<button type="button" class="button" data-act="chan-manage">${icon("list", 14)}${T("Manage channels…", "จัดการห้อง…")}</button>` : ""}</div>
    </section>`;

  const muted = s.chan?.muted || readMuted();
  const chatIds = chans.filter((c) => c.kind === "chat").map((c) => c.id);
  const mutedN = chatIds.filter((id) => isChannelMuted(sp.id, id, muted)).length;
  const notifications = `<section class="space-panel sx-panel sa-section" id="sa-notify" aria-labelledby="sa-notify-h">
      <h2 id="sa-notify-h">${T("Notifications on this device", "การแจ้งเตือนบนเครื่องนี้")}</h2>
      <p class="sx-note">${mutedN ? T(`${mutedN} of ${chatIds.length} channels muted here.`, `ปิดเสียงไว้ ${mutedN} จาก ${chatIds.length} ห้องบนเครื่องนี้`) : T("Every channel can notify you here.", "ทุกห้องแจ้งเตือนบนเครื่องนี้ได้")}</p>
      <div class="sa-foot">
        ${mutedN < chatIds.length ? `<button type="button" class="button" data-act="sa-mute-all" data-id="${esc(sp.id)}">${icon("bell", 14)}${T("Mute every channel", "ปิดเสียงทุกห้อง")}</button>` : ""}
        ${mutedN ? `<button type="button" class="button" data-act="sa-unmute-all" data-id="${esc(sp.id)}">${icon("bell", 14)}${T("Unmute every channel", "เปิดเสียงทุกห้อง")}</button>` : ""}
        <button type="button" class="button" data-act="settings-page" data-id="notifications">${icon("settings", 14)}${T("Notification settings", "ตั้งค่าการแจ้งเตือน")}</button>
      </div>
    </section>`;

  const done = sp.settings?.doneIssue === "close";
  const work = `<section class="space-panel sx-panel sa-section" id="sa-work" aria-labelledby="sa-work-h">
      <h2 id="sa-work-h">${T("Issues and the board", "Issue และบอร์ด")}</h2>
      <p class="sx-note">${done ? T("A linked card reaching Done closes its issue automatically.", "การ์ดที่ลิงก์ไปถึงเสร็จแล้วจะปิด Issue อัตโนมัติ") : T("A linked card reaching Done asks the owner to close its issue.", "การ์ดที่ลิงก์ไปถึงเสร็จแล้วจะให้เจ้าของเป็นคนปิด Issue")}</p>
      <div class="sa-foot"><button type="button" class="button" data-act="aw-space-settings" data-id="${esc(sp.id)}">${icon("flag", 14)}${T("When an issue is done…", "เมื่อ Issue เสร็จ…")}</button></div>
    </section>`;

  const device = `<section class="space-panel sx-panel sa-section" id="sa-device" aria-labelledby="sa-device-h">
      <h2 id="sa-device-h">${T("This device", "เครื่องนี้")}</h2>
      ${local?.localWsPath ? `<p class="sa-path">${icon("folder", 14)}<span class="mono" title="${esc(local.localWsPath)}">${esc(local.localWsPath)}</span></p>` : `<p class="sx-note">${T("Not set up on this device.", "ยังไม่ได้ตั้งค่าบนเครื่องนี้")}</p>`}
      <div class="sa-foot">
        <button type="button" class="button" data-act="open-space-onboard" data-id="${esc(sp.id)}">${icon("settings", 14)}${local ? T("Run setup again", "ตั้งค่าอีกครั้ง") : T("Set up on this device", "ตั้งค่าบนเครื่องนี้")}</button>
        ${local?.workspaceId ? `<button type="button" class="button" data-act="project-reveal" data-id="${esc(local.workspaceId)}">${icon("open", 14)}${T("Show folder", "เปิดโฟลเดอร์")}</button>` : ""}
      </div>
    </section>`;

  const danger = `<section class="space-panel sx-panel sa-section sa-danger" id="sa-danger" aria-labelledby="sa-danger-h">
      <h2 id="sa-danger-h">${T("Leave or delete", "ออกหรือลบ")}</h2>
      <div class="sa-danger-row">
        <div><strong>${T("Leave Space on this device", "ออกจาก Space บนเครื่องนี้")}</strong>
        <p class="sx-note">${T("Unlinks the local folder and takes this device's agents out of the channels. Files stay on disk; other devices keep the Space.", "ยกเลิกการเชื่อมโฟลเดอร์ในเครื่องและพาเอเจนต์ของเครื่องนี้ออกจากห้อง ไฟล์ยังอยู่ในเครื่อง เครื่องอื่นยังใช้ Space ได้")}</p></div>
        <button type="button" class="button danger-text" data-act="sa-leave" data-id="${esc(sp.id)}"${local ? "" : ` disabled title="${esc(T("Not set up on this device", "ยังไม่ได้ตั้งค่าบนเครื่องนี้"))}"`}>${icon("leave", 14)}${T("Leave Space…", "ออกจาก Space…")}</button>
      </div>
      <div class="sa-danger-row">
        <div><strong>${T("Delete Space for everyone", "ลบ Space สำหรับทุกคน")}</strong>
        <p class="sx-note">${T("Removes every channel, message room, card, issue and shared file from the relay. Files already on each device stay.", "ลบทุกห้อง ห้องข้อความ การ์ด Issue และไฟล์ที่แชร์บน relay ไฟล์ที่อยู่ในแต่ละเครื่องแล้วยังอยู่")}</p>
        ${deletable ? "" : oldRelay("delete Spaces")}</div>
        <button type="button" class="button danger" data-act="sa-delete" data-id="${esc(sp.id)}"${deletable ? "" : " disabled"}>${icon("trash", 14)}${T("Delete Space…", "ลบ Space…")}</button>
      </div>
    </section>`;

  const nav = [["sa-overview", T("Overview", "ภาพรวม")], ["sa-members", T("Members", "สมาชิก")], ["sa-channels", T("Channels", "ห้อง")],
    ["sa-notify", T("Notifications", "การแจ้งเตือน")], ["sa-work", T("Issues", "Issue")], ["sa-device", T("This device", "เครื่องนี้")], ["sa-danger", T("Leave or delete", "ออกหรือลบ")]]
    .map(([id, label]) => `<a class="sa-nav-item" href="#${id}" data-act="sa-jump" data-id="${id}">${esc(label)}</a>`).join("");
  return `<div class="sx sx-settings" data-section="settings">${head("settings", T("Space settings", "ตั้งค่า Space"), sp.name)}
    <div class="sx-scroll sa-layout"><nav class="sa-nav" aria-label="${esc(T("Space settings sections", "หมวดการตั้งค่า Space"))}">${nav}</nav>
      <div class="sa-sections">${overview}${members}${channels}${notifications}${work}${device}${danger}</div></div></div>`;
}

// ---------------------------------------------------------------- dialogs

function findAgent(detail, d) {
  for (const dev of detail?.devices || []) {
    if (d.device && dev.deviceName !== d.device) continue;
    const a = (dev.agents || []).find((x) => (d.agentId && x.id === d.agentId) || (!d.agentId && x.name === d.name));
    if (a) return { agent: a, device: dev };
  }
  return null;
}

export function spaceAdminDialog(s, head) {
  setLang(s);
  const d = s.dialog;
  const detail = s.spaceDetail?.space?.id === d.spaceId ? s.spaceDetail : null;
  const sp = detail?.space || { id: d.spaceId, name: d.spaceName || "" };
  const cancel = `<button type="button" class="button" data-act="close-modal">${T("Cancel", "ยกเลิก")}</button>`;
  if (d.type === "space-admin-reveal") {
    const shown = typeof d.value === "string";
    return `<div class="modal-inner" data-dialog="space-admin-reveal">${head(T(`Reveal ${d.keyName}?`, `แสดง ${d.keyName}?`))}
      ${shown
        ? `<label class="field"><span class="mono">${esc(d.keyName)}</span><input class="mono" readonly value="${esc(d.value)}" aria-label="${esc(d.keyName)}" id="sa-secret-value" /></label>
           <p class="field-note">${T("Close this dialog to hide it again.", "ปิดหน้าต่างนี้เพื่อซ่อนอีกครั้ง")}</p>
           <div class="modal-foot"><button type="button" class="button" data-act="sa-secret-copy">${icon("copy", 14)}${T("Copy", "คัดลอก")}</button><button type="button" class="button primary" data-act="close-modal">${T("Hide", "ซ่อน")}</button></div>`
        : `<p class="form-hint">${T("The value shows on screen in plain text. Anyone who can see your screen can read it.", "ค่าจะแสดงบนจอแบบอ่านได้ ใครที่เห็นจอของคุณก็อ่านได้")}</p>
           <div class="modal-foot">${cancel}<button type="button" class="button primary" data-act="sa-secret-reveal-confirm" data-id="${esc(d.keyName)}">${icon("eye", 14)}${T("Show value", "แสดงค่า")}</button></div>`}
      ${errorSlot}</div>`;
  }
  if (d.type === "space-admin-secret-delete") {
    return `<div class="modal-inner" data-dialog="space-admin-secret-delete">${head(T(`Delete ${d.keyName}?`, `ลบ ${d.keyName}?`))}
      <p class="form-hint">${T(`Century removes ${esc(d.keyName)} from this device for ${esc(sp.name)}. Agents here can't read it any more. Other devices keep their own copy.`, `Century จะลบ ${esc(d.keyName)} ของ ${esc(sp.name)} ออกจากเครื่องนี้ เอเจนต์ในเครื่องนี้จะอ่านไม่ได้อีก เครื่องอื่นยังมีของตัวเอง`)}</p>
      <div class="modal-foot">${cancel}<button type="button" class="button danger" data-act="sa-secret-delete-confirm" data-id="${esc(d.keyName)}">${icon("trash", 14)}${T("Delete key", "ลบคีย์")}</button></div>${errorSlot}</div>`;
  }
  if (d.type === "space-admin-leave") {
    const path = detail?.local?.localWsPath || "";
    return `<div class="modal-inner" data-dialog="space-admin-leave">${head(T(`Leave ${sp.name} on this device?`, `ออกจาก ${sp.name} บนเครื่องนี้?`))}
      <ul class="sa-list">
        <li>${T("Channels stop syncing to this device, and its agents leave them.", "ห้องจะหยุดซิงก์มาที่เครื่องนี้ และเอเจนต์ของเครื่องนี้จะออกจากห้อง")}</li>
        <li>${T("Your files stay in", "ไฟล์ของคุณยังอยู่ใน")} ${path ? `<span class="mono">${esc(path)}</span>` : T("the folder", "โฟลเดอร์เดิม")}${T(", and the Local project stays.", " และโปรเจกต์ Local ยังอยู่")}</li>
        <li>${T("Other devices keep the Space. You can set it up here again later.", "เครื่องอื่นยังใช้ Space ได้ และตั้งค่าที่เครื่องนี้ใหม่ได้ภายหลัง")}</li>
      </ul>
      <div class="modal-foot">${cancel}<button type="button" class="button danger" data-act="sa-leave-confirm" data-id="${esc(sp.id)}">${icon("leave", 14)}${T("Leave Space", "ออกจาก Space")}</button></div>${errorSlot}</div>`;
  }
  if (d.type === "space-admin-delete") {
    return `<div class="modal-inner" data-dialog="space-admin-delete">${head(T(`Delete ${sp.name}?`, `ลบ ${sp.name}?`))}
      <p class="form-hint">${T("This deletes the Space for every device on this relay: its channels and message rooms, the task board, issues and shared files. It can't be undone. Files already on each device stay on disk.", "การลบนี้ลบ Space สำหรับทุกเครื่องบน relay นี้ ทั้งห้องและห้องข้อความ บอร์ดงาน Issue และไฟล์ที่แชร์ ย้อนกลับไม่ได้ ไฟล์ที่อยู่ในแต่ละเครื่องแล้วยังอยู่")}</p>
      <form class="form-grid" data-form="sa-delete" data-space="${esc(sp.id)}">
        <label class="field"><span>${T("Type the Space name to confirm", "พิมพ์ชื่อ Space เพื่อยืนยัน")}: <strong>${esc(sp.name)}</strong></span>
          <input name="confirm" required autocomplete="off" autofocus data-expect="${esc(sp.name)}" /></label>
        <div class="modal-foot">${cancel}<button type="submit" class="button danger" disabled>${icon("trash", 14)}${T("Delete Space", "ลบ Space")}</button></div>
      </form>${errorSlot}</div>`;
  }
  if (d.type === "space-admin-agent") {
    const found = findAgent(detail, d);
    if (!found) return `<div class="modal-inner" data-dialog="space-admin-agent">${head(d.name || T("Agent", "เอเจนต์"))}<p class="form-hint">${T("This agent is no longer at the table.", "เอเจนต์นี้ไม่อยู่ที่โต๊ะแล้ว")}</p><div class="modal-foot"><button type="button" class="button" data-act="close-modal">${T("Close", "ปิด")}</button></div></div>`;
    const { agent: a, device: dev } = found;
    const local = localAgentSession(s, a);
    const status = !dev.online ? T("Offline", "ออฟไลน์") : a.status === "working" || a.status === "running" ? T("Working", "กำลังทำงาน") : a.status === "waiting" ? T("Needs you", "ต้องการคุณ") : T("Idle", "ว่าง");
    const chat = (detail.localChannels || []).find((c) => c.kind === "chat" && (detail.channels || []).some((ch) => ch.id === c.channelId));
    const chatName = chat ? (detail.channels || []).find((ch) => ch.id === chat.channelId)?.name : "";
    return `<div class="modal-inner sa-agent" data-dialog="space-admin-agent">${head(a.name)}
      <div class="sa-agent-card">${avatar(a.provider, "sa-agent-av")}<div><strong>${esc(a.name)}${roleBadge(roleOf(s, local || a))}</strong><small>${esc(a.provider || "CLI")} · ${esc(status)}</small></div></div>
      <dl class="sa-facts">
        <dt>${T("Device", "เครื่อง")}</dt><dd>${esc(dev.deviceName || "")}${local ? ` · ${T("this device", "เครื่องนี้")}` : ""}</dd>
        <dt>${T("Status", "สถานะ")}</dt><dd>${esc(status)}${!dev.online && dev.lastSeen ? ` · ${T("last seen", "เห็นล่าสุด")} ${esc(ago(dev.lastSeen))}` : ""}</dd>
        ${dev.wsPath ? `<dt>${T("Workspace", "Workspace")}</dt><dd class="mono">${esc(dev.wsPath)}</dd>` : ""}
        ${agentProfileFacts(s, a, local)}
      </dl>
      <div class="modal-foot">
        ${chat ? `<button type="button" class="button" data-act="sa-agent-mention" data-id="${esc(chat.channelId)}" data-name="${esc(a.name)}">${icon("chat", 14)}${T(`Mention in #${chatName}`, `กล่าวถึงใน #${chatName}`)}</button>` : ""}
        ${chat ? `<button type="button" class="button" data-act="open-members" data-id="${esc(chat.channelId)}">${icon("people", 14)}${T("Members", "สมาชิก")}</button>` : ""}
        ${agentProfileButton(s, local)}
        ${local ? `<button type="button" class="button primary" data-act="session" data-id="${esc(local.id)}">${icon("terminal", 14)}${T("Open session", "เปิดเซสชัน")}</button>` : `<button type="button" class="button primary" data-act="close-modal">${T("Done", "เสร็จ")}</button>`}
      </div></div>`;
  }
  return "";
}

// ---------------------------------------------------------------- actions

/**
 * app: { state, invoke, paint, openDialog, closeModal, repaintDialog, announce, refresh, loadSpace(spaceId),
 *        reloadSpaces(), leaveToLocal(), copy(text), detailError(err), selectChannel(channelId), openSpaceSection(section) }
 */
export function installSpaceAdmin(app) {
  const { state } = app;
  const th = () => state.settings?.language === "th";
  const t = (en, thai) => (th() ? thai : en);
  const spaceNow = () => state.spaceDetail?.space || null;

  async function loadSecrets(spaceId = state.activeSpaceId) {
    if (!spaceId) return;
    state.secrets = { ...(state.secrets || {}) };
    try {
      const res = await app.invoke("desktop.spaceSecretList", { spaceId });
      const keys = (Array.isArray(res?.keys) ? res.keys : []).map((k) => ({ keyName: String(k.keyName || ""), updatedAt: Number(k.updatedAt) || 0 })).filter((k) => k.keyName);
      state.secrets[spaceId] = { keys };
    } catch (err) {
      state.secrets[spaceId] = { error: app.detailError(err) };
    }
    if (state.activeSpaceId === spaceId) app.paint();
  }

  function showError(err) {
    const region = document.getElementById("modal-error");
    const text = app.detailError(err);
    if (region && document.getElementById("modal")?.open) { region.textContent = text; region.hidden = false; }
    else app.announce(text, true);
  }
  async function run(control, fn) {
    if (control?.disabled) return;
    if (control) control.disabled = true;
    try { await fn(); } catch (err) { showError(err); }
    finally { if (control?.isConnected) control.disabled = false; }
  }
  const muteAll = (spaceId, on) => {
    const chats = (state.spaceDetail?.channels || []).filter((c) => c.kind === "chat");
    for (const c of chats) if (isChannelMuted(spaceId, c.id, readMuted()) !== on) toggleMuted(spaceId, c.id);
    if (state.chan) state.chan.muted = readMuted();
    app.paint();
    app.announce(on ? t("Muted every channel of this Space on this device.", "ปิดเสียงทุกห้องของ Space นี้บนเครื่องนี้แล้ว") : t("Unmuted every channel of this Space.", "เปิดเสียงทุกห้องของ Space นี้แล้ว"));
  };

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-act]");
    if (!b) return;
    const act = b.dataset.act, id = b.dataset.id || "";
    if (!act.startsWith("sa-") && act !== "space-agent") return;
    e.preventDefault();
    e.stopPropagation();
    const sp = spaceNow();
    switch (act) {
      case "space-agent":
        app.openDialog({ type: "space-admin-agent", spaceId: state.activeSpaceId, agentId: b.dataset.agent || "", name: b.dataset.name || "", device: b.dataset.device || "" });
        return;
      case "sa-agent-mention": {
        const name = b.dataset.name || "";
        app.closeModal();
        app.mentionIn(id, name);
        return;
      }
      case "sa-jump": {
        document.getElementById(id)?.scrollIntoView({ block: "start" });
        document.getElementById(id)?.querySelector("h2")?.focus?.({ preventScroll: true });
        return;
      }
      case "sa-secrets-refresh": run(b, () => loadSecrets()); return;
      case "sa-secret-edit": state.secretEdit = { spaceId: state.activeSpaceId, keyName: id }; app.paint();
        requestAnimationFrame(() => document.querySelector('#page form[data-form="sa-secret-save"] input[name="value"]')?.focus());
        return;
      case "sa-secret-cancel": state.secretEdit = null; app.paint(); return;
      case "sa-secret-reveal": app.openDialog({ type: "space-admin-reveal", spaceId: state.activeSpaceId, keyName: id, value: null }); return;
      case "sa-secret-reveal-confirm": run(b, async () => {
        const d = state.dialog;
        if (d?.type !== "space-admin-reveal") return;
        const res = await app.invoke("desktop.spaceSecretGet", { spaceId: d.spaceId, keyName: d.keyName });
        if (state.dialog !== d) return;
        d.value = String(res?.value ?? "");
        app.repaintDialog();
        document.getElementById("sa-secret-value")?.select?.();
      }); return;
      case "sa-secret-copy": {
        const d = state.dialog;
        if (d?.type === "space-admin-reveal" && typeof d.value === "string") Promise.resolve(app.copy(d.value)).then((ok) => app.announce(ok ? t("Copied.", "คัดลอกแล้ว") : t("Select the value and copy it.", "เลือกค่าแล้วคัดลอกเอง")));
        return;
      }
      case "sa-secret-delete": app.openDialog({ type: "space-admin-secret-delete", spaceId: state.activeSpaceId, keyName: id }); return;
      case "sa-secret-delete-confirm": run(b, async () => {
        const d = state.dialog;
        if (d?.type !== "space-admin-secret-delete") return;
        await app.invoke("desktop.spaceSecretDelete", { spaceId: d.spaceId, keyName: d.keyName });
        app.closeModal();
        await loadSecrets(d.spaceId);
        app.loadSpace(d.spaceId)?.catch?.(() => {});
        app.announce(t(`Deleted ${d.keyName} from this device.`, `ลบ ${d.keyName} ออกจากเครื่องนี้แล้ว`));
      }); return;
      case "sa-mute-all": muteAll(id, true); return;
      case "sa-unmute-all": muteAll(id, false); return;
      case "sa-leave": if (sp) app.openDialog({ type: "space-admin-leave", spaceId: id || sp.id }); return;
      case "sa-delete": if (sp) app.openDialog({ type: "space-admin-delete", spaceId: id || sp.id, spaceName: sp.name }); return;
      case "sa-leave-confirm": run(b, async () => {
        const d = state.dialog;
        if (d?.type !== "space-admin-leave") return;
        const name = state.spaceDetail?.space?.id === d.spaceId ? state.spaceDetail.space.name : "";
        await app.invoke("desktop.spaceLeave", { spaceId: d.spaceId });
        app.closeModal();
        await app.refresh();
        await app.loadSpace(d.spaceId).catch(() => {});
        app.announce(t(`Left ${name || "the Space"} on this device. Your files are still on disk.`, `ออกจาก ${name || "Space"} บนเครื่องนี้แล้ว ไฟล์ยังอยู่ในเครื่อง`));
      }); return;
    }
  }, true);

  document.addEventListener("input", (e) => {
    const input = e.target;
    if (!input.matches?.('#modal form[data-form="sa-delete"] input[name="confirm"]')) return;
    const submit = input.form.querySelector("button[type=submit]");
    if (submit) submit.disabled = !confirmMatches(input.value, input.dataset.expect);
  });

  document.addEventListener("submit", (e) => {
    const form = e.target;
    const mode = form.dataset?.form || "";
    if (!mode.startsWith("sa-")) return;
    e.preventDefault();
    e.stopPropagation();
    const data = Object.fromEntries(new FormData(form));
    const submit = form.querySelector("button[type=submit]");
    run(submit, async () => {
      if (mode === "sa-secret-save") {
        const spaceId = form.dataset.space, keyName = form.dataset.key;
        if (!String(data.value || "")) throw new Error(t("Type the new value, or Delete the key.", "พิมพ์ค่าใหม่ หรือกดลบคีย์"));
        await app.invoke("desktop.spaceSecretSet", { spaceId, keyName, value: String(data.value) });
        state.secretEdit = null;
        await loadSecrets(spaceId);
        app.announce(t(`Saved ${keyName} on this device.`, `บันทึก ${keyName} ในเครื่องนี้แล้ว`));
      } else if (mode === "sa-space-save") {
        const spaceId = form.dataset.space;
        const sp = spaceNow();
        const change = {};
        const name = String(data.name || "").trim();
        if (!name) throw new Error(t("Give the Space a name.", "ตั้งชื่อ Space"));
        if (name !== sp?.name) change.name = name;
        const iconText = String(data.icon || "").trim();
        if (iconText !== String(sp?.icon || "")) change.icon = iconText;
        const color = spaceColor(data.color);
        if (color !== spaceColor(sp?.color)) change.color = color;
        const description = String(data.description || "").trim();
        if (description !== String(sp?.description || "")) change.description = description;
        if (!Object.keys(change).length) { app.announce(t("Nothing to save.", "ไม่มีอะไรเปลี่ยน")); return; }
        await app.invoke("desktop.spaceUpdate", { spaceId, ...change });
        await app.loadSpace(spaceId).catch(() => {});
        await app.reloadSpaces();
        app.announce(t("Saved the Space for every device.", "บันทึก Space สำหรับทุกเครื่องแล้ว"));
      } else if (mode === "sa-delete") {
        const d = state.dialog;
        if (d?.type !== "space-admin-delete") return;
        const name = d.spaceName || spaceNow()?.name || "";
        if (!confirmMatches(data.confirm, name)) throw new Error(t("Type the Space name exactly to confirm.", "พิมพ์ชื่อ Space ให้ตรงเพื่อยืนยัน"));
        await app.invoke("desktop.spaceDelete", { spaceId: d.spaceId, confirm: String(data.confirm).trim() });
        app.closeModal();
        await app.leaveToLocal(d.spaceId);
        app.announce(t(`Deleted ${name}.`, `ลบ ${name} แล้ว`));
      }
    });
  }, true);

  return { loadSecrets };
}
