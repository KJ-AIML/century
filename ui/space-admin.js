// Space management: the Tools & secrets page (list, reveal with confirm, edit, delete, add),
// the Space settings page (name, icon, colour, description, members, channels, notifications,
// Leave Space, Delete Space), the agent profile dialog for "At the table", and their dialogs.
// Every relay or user value goes through esc(). Thai through T(en, th).
// Ops (src-tauri spaces.rs): desktop.spaceSecretList / Get / Set / Delete, desktop.spaceUpdate,
// desktop.spaceLeave, desktop.spaceDelete. The relay's detail feature flags `spaceEdit` and
// `spaceDelete` tell an old (not yet deployed) relay apart: the controls stay visible, disabled,
// with a note.
import { esc, icon, ago, sessionSignal, statusWords, withHeartbeat } from "./visuals.js";
import { readMuted, isChannelMuted, toggleMuted } from "./channels.js";
import { routerSection } from "./turns.js";
import { agentProfileFacts, agentProfileButton, roleBadge, roleOf } from "./agent-profile.js";
import { spaceSetupState, spaceSetupSections, deviceReposSection } from "./setup-edit.js";
import { loadDevices, deviceRows, setupSummary, confirmation } from "./device-access.js";
import { agentFace, thaiPlaceMark } from "./faces.js";
import { colabSection } from "./colab.js";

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

/**
 * The letters on a Space's tile. The relay makes the automatic ones from the first characters, which in Thai can be
 * a lone vowel sign ("ที่บ้าน" gave ที), so an automatic icon of a Thai name shows its consonants. Nothing is stored.
 */
export const spaceTileMark = (sp) => (iconIsAuto(sp) && thaiPlaceMark(sp?.name)) || spaceInitials(sp?.name, sp?.icon);

/**
 * Whether a Space's stored icon is the automatic one. The relay stores the initials of the name
 * when no icon was typed, so it cannot tell "SD" typed from "SD" made for "Siam Dev": an icon
 * equal to the initials of the current name counts as automatic (blind user 2, #9), shows as an
 * empty Icon field, and follows a rename.
 */
export const iconIsAuto = (sp) => !String(sp?.icon || "").trim() || String(sp.icon).trim().toUpperCase() === spaceInitials(sp?.name || "");

/**
 * The icon to send with a save, or undefined to leave it. Empty field = automatic: sent as ""
 * (the relay makes the initials of the new name) when the name changes or a typed icon is
 * cleared, so every device shows the new letters (old relays included).
 */
export function iconChange(sp, typed, newName) {
  const text = String(typed || "").trim().toUpperCase();
  const stored = String(sp?.icon || "").trim().toUpperCase();
  const auto = iconIsAuto(sp);
  const renamed = newName !== sp?.name;
  // Typed the letters it already has: nothing to send, unless they must now stay put over a rename.
  if (text) return text !== stored || (auto && renamed) ? text : undefined;
  if (!auto) return "";
  return renamed && spaceInitials(newName) !== stored ? "" : undefined;
}

/**
 * The Space brief as shown: a default brief written for an older name (`Space "Siam Dev" · …`,
 * relay before blind user 2) reads with the current name.
 */
export function spaceBrief(sp) {
  const brief = String(sp?.pinnedBrief || "");
  return sp?.name ? brief.replace(/^Space "[^"\n]*" · /, `Space "${sp.name}" · `) : brief;
}

/**
 * The rail / menu / tooltip summary of a Space taken from its detail, so the Space list follows
 * every detail read (the /changes tick) without its own relay request (blind user 2, #9).
 */
export function spaceSummary(detail) {
  const sp = detail?.space;
  if (!sp?.id) return null;
  const out = { id: sp.id, name: sp.name, icon: sp.icon, color: sp.color, description: sp.description };
  if (Array.isArray(detail.channels)) out.channelCount = detail.channels.filter((c) => !c.archived).length;
  return out;
}

/** The Space list with one entry updated from a detail; the same array when nothing changed. */
export function mergeSpaceSummary(list, detail) {
  const sum = spaceSummary(detail);
  if (!sum || !Array.isArray(list)) return list;
  const i = list.findIndex((x) => x.id === sum.id);
  if (i < 0) return list;
  const cur = list[i];
  const changed = Object.keys(sum).some((k) => sum[k] !== undefined && cur[k] !== sum[k]);
  if (!changed) return list;
  const next = list.slice();
  next[i] = { ...cur, ...Object.fromEntries(Object.entries(sum).filter(([, v]) => v !== undefined)) };
  return next;
}

// ---------------------------------------------------------------- Left on this device
//
// Blind user 2 (#6). Decision: a Space left on this device KEEPS its rail tile, dimmed and marked
// "Left · Rejoin", instead of disappearing. Leave is per device: the Space still lives on the
// relay for the others, and the relay's Space list (which this device reads to find Spaces by
// itself) would bring a removed tile back. So the tile stays, its page says "You left" with one
// Rejoin button (the setup wizard), the channel list and this device's agents are hidden, and
// the rail menu offers Rejoin instead of "Leave Space…". The mark is kept on this device only
// (localStorage) and clears itself once the Space is set up here again.
const LEFT_KEY = "century.spacesLeft";
// Through `window` so plain Node (the tests) never touches its experimental localStorage.
const store = () => { try { return globalThis.window?.localStorage || null; } catch { return null; } };
export function readLeft() {
  try { const v = JSON.parse(store()?.getItem(LEFT_KEY) || "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
}
export function markLeft(spaceId, on = true) {
  if (!spaceId) return;
  const set = new Set(readLeft());
  if (on) set.add(spaceId); else set.delete(spaceId);
  try { store()?.setItem(LEFT_KEY, JSON.stringify([...set])); } catch { /* private mode: state only */ }
}
/** Whether this device left the Space (and has not set it up again). */
export function isLeftHere(s, spaceId) {
  if (!spaceId) return false;
  const left = Array.isArray(s?.spacesLeft) ? s.spacesLeft : readLeft();
  if (!left.includes(spaceId)) return false;
  if (s?.spaceDetail?.space?.id === spaceId && s.spaceDetail.local) return false;
  return !(s?.data?.localSpaces?.spaces || []).some((x) => x.spaceId === spaceId);
}

/** The page of a Space this device left: what happened, and Rejoin. */
export function spaceLeftPage(s, detail) {
  setLang(s);
  const sp = detail.space;
  return `<div class="space-stage sa-left-page" data-section="left">
    <section class="space-panel sa-left" role="status" aria-labelledby="sa-left-h">
      <h1 id="sa-left-h">${icon("leave", 16)}<span>${esc(T(`You left ${sp.name} on this device`, `คุณออกจาก ${sp.name} บนเครื่องนี้แล้ว`))}</span></h1>
      <p class="sx-note">${T("Its channels no longer sync here and this device's agents are out of them. Your files and the Local project stay. Other devices keep the Space.", "ห้องของ Space นี้ไม่ซิงก์มาที่เครื่องนี้แล้ว และเอเจนต์ของเครื่องนี้ออกจากห้องแล้ว ไฟล์และโปรเจกต์ Local ยังอยู่ เครื่องอื่นยังใช้ Space ได้")}</p>
      <div class="sa-foot"><button type="button" class="button primary" data-act="open-space-onboard" data-id="${esc(sp.id)}">${icon("folder", 14)}${T("Rejoin on this device", "เข้าร่วมอีกครั้งบนเครื่องนี้")}</button></div>
    </section>
  </div>`;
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

function keyStatus(check) {
  const { outcome, at, agents, router, provider } = check;
  const reason = {
    custom: T("Test this key with its server in the agent profile.","ทดสอบคีย์กับเซิร์ฟเวอร์ในโปรไฟล์เอเจนต์"),
    ok: T("The provider accepted this key.", "ผู้ให้บริการยอมรับคีย์นี้"),
    refused: T("The provider refused this key.", "ผู้ให้บริการปฏิเสธคีย์นี้"),
    offline: T("Couldn’t reach the provider. Try again.", "ติดต่อผู้ให้บริการไม่ได้ ลองอีกครั้ง"),
    limited: T("Too many requests. Try again later.", "คำขอมากเกินไป ลองอีกครั้งภายหลัง"),
    redirect: T("The provider redirected the check. Century stopped there.", "ผู้ให้บริการส่งต่อคำขอ Century จึงหยุดตรวจ"),
    format: T("Check the key for spaces or invalid characters.", "ตรวจว่าคีย์มีช่องว่างหรืออักขระที่ใช้ไม่ได้หรือไม่"),
    conflict: T("Different providers use this name. Give each a separate key.", "หลายผู้ให้บริการใช้ชื่อนี้ โปรดแยกคีย์ให้แต่ละราย"),
    unavailable: T("The provider couldn’t verify this key. Try again later.", "ผู้ให้บริการตรวจคีย์ไม่ได้ ลองอีกครั้งภายหลัง"),
  }[outcome];
  const failed = outcome === "refused" || outcome === "format";
  const status = outcome === "custom" ? T("Custom API","Custom API") : outcome === "ok" ? T("Works","ใช้ได้") : failed ? T("Doesn’t work","ใช้ไม่ได้")
    : at ? T("Check inconclusive","ยังยืนยันไม่ได้") : T("Not checked yet","ยังไม่ได้ตรวจ");
  const when = at ? new Date(at).toLocaleString(TH ? "th-TH" : undefined, {dateStyle:"medium", timeStyle:"short"}) : "";
  const users = [...(agents || []), ...(router ? [T("Message router","ตัวช่วยเลือกเอเจนต์")] : [])];
  const who = users.length ? T("Used by ","ใช้โดย ")+users.join(", ") : T("No agents assigned","ยังไม่มีเอเจนต์ใช้");
  const note = provider === "Agy" ? T("Agy also requires Gemini mode.","Agy ต้องใช้โหมด Gemini ด้วย") : "";
  return `<small class="sa-key-status" role="status"><strong class="${outcome === "ok" ? "ok" : failed ? "failed" : ""}">${status}</strong>${when ? " · "+esc(when) : ""}</small>
    ${reason ? `<small>${esc(reason)}</small>` : ""}
    <small>${esc(who)}${note ? " · "+note : ""}</small>`;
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
      <span class="sa-key-acts"><button type="button" class="button compact" data-act="settings-page" data-id="relay">${icon("settings", 13)}${T("Change in Settings", "เปลี่ยนในการตั้งค่า")}</button></span></li>`;
  const keyRow = (k) => {
    const name = String(k.keyName);
    const when = k.updatedAt ? T("Updated " + ago(k.updatedAt, false), "อัปเดต" + (Date.now() - k.updatedAt < 60000 ? "" : " ") + ago(k.updatedAt, true)) : T("Saved on this device", "บันทึกในเครื่องนี้");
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
      <span class="sa-key-main"><span class="mono sa-key-name">${esc(name)}</span>${k.check ? keyStatus(k.check) : `<small>${esc(when)} · ${T("value hidden", "ซ่อนค่าไว้")}</small>`}</span>
      <span class="sa-key-acts">
        ${k.check?.outcome === "custom" ? "" : k.check ? `<button type="button" class="button compact" data-act="sa-secret-check" data-id="${esc(name)}" aria-label="${esc(T("Check now","ตรวจตอนนี้")+" · "+name)}"${k.check.outcome === "conflict" ? " disabled" : ""}>${icon("refresh",13)}${T("Check now","ตรวจตอนนี้")}</button>` : loaded.keys ? `<button type="button" class="button compact" data-act="sa-secret-reveal" data-id="${esc(name)}" aria-label="${esc(T(`Reveal ${name}`, `แสดง ${name}`))}">${icon("eye", 13)}${T("Reveal", "แสดง")}</button>` : ""}
        <button type="button" class="button compact" data-act="sa-secret-edit" data-id="${esc(name)}" aria-label="${esc(T(`Edit ${name}`, `แก้ไข ${name}`))}">${icon("pencil", 13)}${T("Edit", "แก้ไข")}</button>
        <button type="button" class="button compact danger-text" data-act="sa-secret-delete" data-id="${esc(name)}" aria-label="${esc(T(`Delete ${name}`, `ลบ ${name}`))}">${icon("trash", 13)}${T("Delete", "ลบ")}</button>
      </span></li>`;
  };
  const list = rows.length ? rows.map(keyRow).join("") : `<li class="sa-key is-empty"><span>${T("No keys for this Space on this device yet. Add one below.", "ยังไม่มีคีย์ของ Space นี้ในเครื่องนี้ เพิ่มได้ด้านล่าง")}</span></li>`;
  return `<div class="sx sx-tools" data-section="tools">${head("key", T("Tools & secrets", "เครื่องมือและความลับ"), T("Stored on this device only · never synced", "เก็บเฉพาะในเครื่องนี้ · ไม่ซิงก์"), iconBtn("refresh", "sa-secrets-refresh", T("Refresh", "รีเฟรช")))}
    <div class="sx-scroll">
      <section class="space-panel sx-panel" aria-labelledby="sa-keys-title">
        <h2 id="sa-keys-title">${T("Keys on this device", "คีย์ในเครื่องนี้")} <span class="sa-count" title="${esc(T("Your keys, plus the relay secret", "คีย์ของคุณ รวม Secret ของรีเลย์"))}">${rows.length + (relay.hasSecret ? 1 : 0)}</span></h2>
        <p class="sx-note">${T("Provider keys stay hidden. Century checks standard keys with their provider when saved and before an agent starts. Keys never sync to the Space or Git.", "Century ซ่อนคีย์ API และตรวจคีย์มาตรฐานกับผู้ให้บริการเมื่อบันทึกและก่อนเปิดเอเจนต์ ไม่ซิงก์คีย์ไปยัง Space หรือ Git")}</p>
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
  const access = s.deviceAccess?.spaceId === sp.id ? s.deviceAccess.list : null;
  const guest = detail.canManage === false || access?.canManage === false;
  const local = detail.local;
  const editable = !guest && Number(detail.spaceEdit) >= 1;
  const deletable = !guest && Number(detail.spaceDelete) >= 1;
  const color = spaceColor(sp.color);
  const off = editable ? "" : " disabled";
  const oldRelay = (what) => `<p class="field-note sa-old">${icon("info", 13)}<span>${T(`This Cloud Relay can't ${what} yet. Update the relay, then try again.`, `Cloud Relay นี้ยัง${what === "edit Spaces" ? "แก้ไข Space" : "ลบ Space"}ไม่ได้ อัปเดตรีเลย์ก่อนแล้วลองใหม่`)}</span></p>`;
  const swatches = SPACE_COLORS.map(([id, en, th]) =>
    `<label class="sa-swatch" data-color="${id}" title="${esc(T(en, th))}"><input type="radio" name="color" value="${id}"${color === id ? " checked" : ""}${off} /><span aria-hidden="true"></span><span class="sr-only">${esc(T(en, th))}</span></label>`).join("") +
    `<label class="sa-swatch is-none" title="${esc(T("No colour", "ไม่มีสี"))}"><input type="radio" name="color" value=""${color ? "" : " checked"}${off} /><span aria-hidden="true">${icon("x", 11)}</span><span class="sr-only">${T("No colour", "ไม่มีสี")}</span></label>`;
  const overview = `<section class="space-panel sx-panel sa-section" id="sa-overview" aria-labelledby="sa-overview-h">
      <h2 id="sa-overview-h">${T("Overview", "ภาพรวม")}</h2>
      <form class="form-grid sa-form" data-form="sa-space-save" data-space="${esc(sp.id)}">
        <div class="sa-identity">
          <span class="sa-tile" data-color="${esc(color)}" aria-hidden="true">${esc(spaceTileMark(sp))}</span>
          <label class="field"><span>${T("Space name", "ชื่อ Space")}</span><input name="name" required maxlength="80" autocomplete="off" value="${esc(sp.name)}"${off} /></label>
          <label class="field sa-initials"><span>${T("Icon", "ไอคอน")}</span><input name="icon" maxlength="3" autocomplete="off" value="${esc(iconIsAuto(sp) ? "" : sp.icon || "")}" placeholder="${esc(spaceInitials(sp.name))}" ${guest ? "" : 'aria-describedby="sa-icon-hint"'}${off} /></label>
        </div>
        ${guest ? (sp.description ? `<p class="sx-note">${esc(sp.description)}</p>` : "") : `<p class="field-note" id="sa-icon-hint">${T("Up to 3 letters on the rail tile. Leave empty to use the name's initials.", "ตัวอักษรไม่เกิน 3 ตัวบนไอคอนแถบซ้าย เว้นว่างเพื่อใช้อักษรย่อของชื่อ")}</p>
        <fieldset class="sa-colors"><legend>${T("Colour", "สี")}</legend><div class="sa-swatches">${swatches}</div></fieldset>
        <label class="field"><span>${T("Description", "คำอธิบาย")}</span><textarea name="description" rows="2" maxlength="500"${off}>${esc(sp.description || "")}</textarea></label>
        <p class="field-note">${T("The workspace folder stays", "โฟลเดอร์งาน ยังเป็น")} <span class="mono">${esc(sp.wsFolderName || "")}/</span>${T(" on every device.", " บนทุกเครื่อง")}</p>`}
        ${editable || guest ? "" : oldRelay("edit Spaces")}
        <div class="sa-foot"><button type="submit" class="button primary"${off}>${T("Save changes", "บันทึกการเปลี่ยนแปลง")}</button></div>
      </form>
    </section>`;

  const devices = (detail.devices || []).slice().sort((a, b) => Number(Boolean(b.online)) - Number(Boolean(a.online)));
  const count = devices.length + (access?.devices || []).filter(g=>!devices.some(d=>d.deviceId===g.id)).length;
  const agentsN = devices.reduce((n, d) => n + (d.agents || []).length, 0);
  const membersChannel = (detail.localChannels || []).find((c) => c.kind === "chat" && (detail.channels || []).some((ch) => ch.id === c.channelId));
  const members = `<section class="space-panel sx-panel sa-section" id="sa-members" aria-labelledby="sa-members-h">
      <h2 id="sa-members-h">${T("Members", "สมาชิก")} <span class="sa-count">${count} ${T(count === 1 ? "device" : "devices", "เครื่อง")} · ${agentsN} ${T(agentsN === 1 ? "agent" : "agents", "เอเจนต์")}</span></h2>
      ${access ? deviceRows(access,devices,T) : `<ul class="sa-devices" role="list">${devices.length ? devices.map((d) => `<li class="sa-device${d.online ? "" : " is-off"}">
          ${icon(d.platform === "win32" ? "monitor" : "laptop", 15)}<span class="sa-device-name">${esc(d.deviceName || T("Unknown device", "ไม่ทราบชื่อเครื่อง"))}</span>
          <small>${d.online ? T("Online", "ออนไลน์") : T("Offline", "ออฟไลน์")}</small>
          <span class="sa-device-agents">${(d.agents || []).map((a) => `<span class="sa-chip">${agentFace(a, "tiny")}${esc(a.name)}</span>`).join("") || `<small>${T("No agents", "ไม่มีเอเจนต์")}</small>`}</span></li>`).join("")
        : `<li class="sa-device is-empty">${T("No device has checked in yet.", "ยังไม่มีเครื่องไหนเชื่อมต่อ")}</li>`}</ul>`}
      ${colabSection(s)}
      <div class="sa-foot">${access ? `<button type="button" class="button" data-act="invite-device">${T("Invite a device…","เชิญอุปกรณ์…")}</button>` : ""}${membersChannel ? `<button type="button" class="button" data-act="open-members" data-id="${esc(membersChannel.channelId)}">${icon("people", 14)}${T("Open members", "เปิดรายชื่อสมาชิก")}</button>` : `<span class="field-note">${T("Join a channel on this device to see the live member list.", "เข้าร่วมห้องบนเครื่องนี้เพื่อดูรายชื่อสมาชิกแบบสด")}</span>`}${access ? `<small class="da-hint">${guest ? T("Only full-access devices can remove others.","เฉพาะเครื่องที่มีสิทธิ์เต็มนำเครื่องอื่นออกได้") : T("Removal ends access immediately.","เมื่อนำออก สิทธิ์จะสิ้นสุดทันที")}</small>` : ""}</div>
    </section>`;

  const glyph = { board: "board", issues: "flag", resources: "box" };
  const chans = (detail.channels || []);
  const channels = `<section class="space-panel sx-panel sa-section" id="sa-channels" aria-labelledby="sa-channels-h">
      <h2 id="sa-channels-h">${T("Channels", "ห้อง")} <span class="sa-count">${chans.length}</span></h2>
      <ul class="sa-channels" role="list">${chans.map((c) => `<li><button type="button" class="sa-ch" data-act="select-space-channel" data-id="${esc(c.id)}">${icon(glyph[c.kind] || "hash", 14)}<span>${esc(c.name)}</span>${c.archived ? `<small>${T("Archived", "เก็บถาวร")}</small>` : ""}</button></li>`).join("")}</ul>
      <div class="sa-foot"><button type="button" class="button" data-act="open-space-add-channel">${icon("plus", 14)}${T("Add channel", "เพิ่มห้อง")}</button>
        ${detail.channelManage && !guest ? `<button type="button" class="button" data-act="chan-manage">${icon("list", 14)}${T("Manage channels…", "จัดการห้อง…")}</button>` : ""}</div>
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
      <div class="sa-foot"><button type="button"${guest ? " disabled" : ""} class="button" data-act="aw-space-settings" data-id="${esc(sp.id)}">${icon("flag", 14)}${T("When an issue is done…", "เมื่อ Issue เสร็จ…")}</button></div>
    </section>`;

  // Turn-taking: the optional AI routing assistant (ui/turns.js, src-tauri/src/turn_router.rs).
  const routing = `<section class="space-panel sx-panel sa-section" id="sa-routing" aria-labelledby="sa-routing-h">
      <h2 id="sa-routing-h">${T("Who answers in channels", "ใครตอบในห้อง")}</h2>
      <p class="sx-note">${T("Each chat channel picks who answers a post that names no one (Channel settings, Who answers). Routed channels use the agents' roles; this optional assistant helps when the roles do not decide.", "แต่ละห้องแชทเลือกได้ว่าใครตอบโพสต์ที่ไม่ได้ระบุชื่อ (ตั้งค่าห้อง ใครตอบ) ห้องแบบส่งให้คนที่เหมาะใช้บทบาทของเอเจนต์ ผู้ช่วยนี้ช่วยเมื่อบทบาทตัดสินไม่ได้")}</p>
      ${routerSection(s, s.turnRouter?.[sp.id], secretRows(s, detail).map((k) => k.keyName))}
    </section>`;
  const draft = spaceSetupState(s, detail);
  const setup = `<section class="space-panel sx-panel sa-section sa-setup" id="sa-setup" aria-labelledby="sa-setup-h">
      <h2 id="sa-setup-h">${T("Space setup", "การตั้งค่า Space")}</h2>
      ${guest ? setupSummary(detail,spaceBrief(sp),T) : `<p class="sx-note">${T("Edit the files, channels, brief, keys and folders for everyone. Folder location, tools, key values and the agent stay under This device.", "แก้ไฟล์ ห้อง brief คีย์ และโฟลเดอร์ให้ทุกคน ที่อยู่โฟลเดอร์ เครื่องมือ ค่าคีย์ และเอเจนต์อยู่ใน เครื่องนี้")}</p>
      ${draft ? spaceSetupSections(draft, TH, sp.wsFolderName || "space-ws", spaceBrief(sp)) : ""}`}
    </section>`;
  const device = `<section class="space-panel sx-panel sa-section" id="sa-device" aria-labelledby="sa-device-h">
      <h2 id="sa-device-h">${T("This device", "เครื่องนี้")}</h2>
      ${local?.localWsPath ? `<p class="sa-path">${icon("folder", 14)}<span class="mono" title="${esc(local.localWsPath)}">${esc(local.localWsPath)}</span></p>` : `<p class="sx-note">${T("Not set up on this device.", "ยังไม่ได้ตั้งค่าบนเครื่องนี้")}</p>`}
      ${draft ? deviceReposSection(draft, TH) : ""}
      <div class="sa-foot">
        <button type="button" class="button" data-act="open-space-onboard" data-id="${esc(sp.id)}">${icon("settings", 14)}${local ? T("Run setup again", "ตั้งค่าอีกครั้ง") : T("Set up on this device", "ตั้งค่าบนเครื่องนี้")}</button>
        ${local?.workspaceId ? `<button type="button" class="button" data-act="project-reveal" data-id="${esc(local.workspaceId)}">${icon("open", 14)}${T("Show folder", "เปิดโฟลเดอร์")}</button>` : ""}
      </div>
    </section>`;

  const danger = `<section class="space-panel sx-panel sa-section sa-danger" id="sa-danger" aria-labelledby="sa-danger-h">
      <h2 id="sa-danger-h">${guest ? T("Leave Space","ออกจาก Space") : T("Leave or delete", "ออกหรือลบ")}</h2>
      <div class="sa-danger-row">
        <div><strong>${T("Leave Space on this device", "ออกจาก Space บนเครื่องนี้")}</strong>
        <p class="sx-note">${T("Unlinks the local folder and takes this device's agents out of the channels. Files stay on disk; other devices keep the Space.", "ยกเลิกการเชื่อมโฟลเดอร์ในเครื่องและพาเอเจนต์ของเครื่องนี้ออกจากห้อง ไฟล์ยังอยู่ในเครื่อง เครื่องอื่นยังใช้ Space ได้")}</p></div>
        <button type="button" class="button danger-text" data-act="sa-leave" data-id="${esc(sp.id)}"${local ? "" : ` disabled title="${esc(T("Not set up on this device", "ยังไม่ได้ตั้งค่าบนเครื่องนี้"))}"`}>${icon("leave", 14)}${T("Leave Space…", "ออกจาก Space…")}</button>
      </div>
      ${guest ? "" : `<div class="sa-danger-row">
        <div><strong>${T("Delete Space for everyone", "ลบ Space สำหรับทุกคน")}</strong>
        <p class="sx-note">${T("Removes every channel, message room, card, issue and shared file from the relay. Files already on each device stay.", "ลบทุกห้อง ห้องข้อความ การ์ด Issue และไฟล์ที่แชร์บนรีเลย์ ไฟล์ที่อยู่ในแต่ละเครื่องแล้วยังอยู่")}</p>
        ${deletable ? "" : oldRelay("delete Spaces")}</div>
        <button type="button" class="button danger" data-act="sa-delete" data-id="${esc(sp.id)}"${deletable ? "" : " disabled"}>${icon("trash", 14)}${T("Delete Space…", "ลบ Space…")}</button>
      </div>`}
    </section>`;

  const nav = [["sa-overview", T("Overview", "ภาพรวม")], ["sa-members", T("Members", "สมาชิก")], ["sa-channels", T("Channels", "ห้อง")],
    ["sa-notify", T("Notifications", "การแจ้งเตือน")], ["sa-work", T("Issues", "Issue")], ["sa-routing", T("Who answers", "ใครตอบ")], ["sa-setup", T("Space setup", "การตั้งค่า Space")], ["sa-device", T("This device", "เครื่องนี้")], ["sa-danger", guest ? T("Leave Space","ออกจาก Space") : T("Leave or delete", "ออกหรือลบ")]]
    .map(([id, label]) => `<a class="sa-nav-item" href="#${id}" data-act="sa-jump" data-id="${id}">${esc(label)}</a>`).join("");
  return `<div class="sx sx-settings" data-section="settings">${head("settings", T("Space settings", "ตั้งค่า Space"), sp.name)}
    <div class="sx-scroll sa-layout"><nav class="sa-nav" aria-label="${esc(T("Space settings sections", "หมวดการตั้งค่า Space"))}">${nav}</nav>
      <div class="sa-sections">${guest ? `<div class="da-info">${icon("info",15)}${T("Only devices with full access can change the Space setup. Ask someone with full access, or post in a channel.","เฉพาะเครื่องที่มีสิทธิ์เต็มเปลี่ยนการตั้งค่า Space ได้ สอบถามผู้มีสิทธิ์เต็มหรือโพสต์ในห้องแชท")}</div>` : ""}${overview}${members}${guest ? setup : ""}${channels}${notifications}${work}${routing}${guest ? "" : setup}${device}${danger}</div></div></div>`;
}

// ---------------------------------------------------------------- dialogs

/** The Local project a Space is set up in on this device (by name), or its folder's name. */
export function leaveProjectName(s, detail) {
  const local = detail?.local;
  if (!local) return "";
  const ws = (s?.data?.workspaces || []).find((w) => w.id === local.workspaceId);
  if (ws?.name) return String(ws.name);
  return String(local.localWsPath || "").replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "";
}

function findAgent(detail, d, s) {
  for (const dev of detail?.devices || []) {
    if (d.device && dev.deviceName !== d.device) continue;
    const a = (dev.agents || []).find((x) => (d.agentId && x.id === d.agentId) || (!d.agentId && x.name === d.name));
    if (a) return { agent: a, device: dev };
  }
  // Blind user 3 #2: an agent clicked in a channel before its device's heartbeat lists it (this
  // device's new agent, or another device's agent known from the channel room).
  const session = d.agentId && (s?.data?.sessions || []).find((x) => x.id === d.agentId);
  if (!session) return null;
  const agent = { id: session.id, name: session.name, provider: session.provider, status: session.status, role: session.role };
  if (session.roomPeer) {
    const dev = (detail?.devices || []).find((x) => x.deviceName === session.roomPeer.device);
    return { agent, device: dev || { deviceName: session.roomPeer.device, platform: session.roomPeer.platform, online: false } };
  }
  if (session.workspaceId !== detail?.local?.workspaceId) return null;
  const me = (detail?.devices || []).find((x) => x.isThisDevice) || { deviceName: T("This device", "เครื่องนี้"), online: true, isThisDevice: true };
  return { agent, device: { ...me, online: true } };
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
  if (d.type === "space-admin-device") return confirmation(d,head,cancel,T);
  if (d.type === "space-admin-leave") {
    const path = detail?.local?.localWsPath || "";
    // Blind user 2 (#21): say WHICH project stays (its name in Local), not "the Local project".
    const project = leaveProjectName(s, detail);
    const stays = project
      ? `${T(", and the project", " และโปรเจกต์")} <strong>${esc(project)}</strong> ${T("stays in Local on this computer.", "ยังอยู่ใน Local บนเครื่องนี้")}`
      : T(", and its project stays in Local on this computer.", " และโปรเจกต์ของโฟลเดอร์นี้ยังอยู่ใน Local บนเครื่องนี้");
    return `<div class="modal-inner" data-dialog="space-admin-leave">${head(T(`Leave ${sp.name} on this device?`, `ออกจาก ${sp.name} บนเครื่องนี้?`))}
      <ul class="sa-list">
        <li>${T("Channels stop syncing to this device, and its agents leave them.", "ห้องจะหยุดซิงก์มาที่เครื่องนี้ และเอเจนต์ของเครื่องนี้จะออกจากห้อง")}</li>
        <li>${T("Your files stay in", "ไฟล์ของคุณยังอยู่ใน")} ${path ? `<span class="mono">${esc(path)}</span>` : T("the folder", "โฟลเดอร์เดิม")}${stays}</li>
        <li>${T("Other devices keep the Space. You can set it up here again later.", "เครื่องอื่นยังใช้ Space ได้ และตั้งค่าที่เครื่องนี้ใหม่ได้ภายหลัง")}</li>
      </ul>
      <div class="modal-foot">${cancel}<button type="button" class="button danger" data-act="sa-leave-confirm" data-id="${esc(sp.id)}">${icon("leave", 14)}${T("Leave Space", "ออกจาก Space")}</button></div>${errorSlot}</div>`;
  }
  if (d.type === "space-admin-gone") {
    return `<div class="modal-inner" data-dialog="space-admin-gone">${head(T(`Remove ${sp.name} from this device?`, `นำ ${sp.name} ออกจากเครื่องนี้?`))}
      <p class="form-hint">${T("This Space was deleted from the relay. Removing it clears its entry and its saved keys on this device and archives its channel cards. Your files and the Local project stay.", "Space นี้ถูกลบจากรีเลย์แล้ว การนำออกจะล้างรายการและคีย์ที่บันทึกไว้ในเครื่องนี้ และเก็บการ์ดของห้องเข้าคลัง ไฟล์และโปรเจกต์ Local ยังอยู่")}</p>
      <div class="modal-foot">${cancel}<button type="button" class="button danger" data-act="sa-gone-confirm" data-id="${esc(sp.id)}">${icon("trash", 14)}${T("Remove from this device", "นำออกจากเครื่องนี้")}</button></div>${errorSlot}</div>`;
  }
  if (d.type === "space-admin-delete") {
    return `<div class="modal-inner" data-dialog="space-admin-delete">${head(T(`Delete ${sp.name}?`, `ลบ ${sp.name}?`))}
      <p class="form-hint">${T("This deletes the Space for every device on this relay: its channels and message rooms, the task board, issues and shared files. It can't be undone. Files already on each device stay on disk.", "การลบนี้ลบ Space สำหรับทุกเครื่องบนรีเลย์นี้ ทั้งห้องและห้องข้อความ บอร์ดงาน Issue และไฟล์ที่แชร์ ย้อนกลับไม่ได้ ไฟล์ที่อยู่ในแต่ละเครื่องแล้วยังอยู่")}</p>
      <form class="form-grid" data-form="sa-delete" data-space="${esc(sp.id)}">
        <label class="field"><span>${T("Type the Space name to confirm", "พิมพ์ชื่อ Space เพื่อยืนยัน")}: <strong>${esc(sp.name)}</strong></span>
          <input name="confirm" required autocomplete="off" autofocus data-expect="${esc(sp.name)}" /></label>
        <div class="modal-foot">${cancel}<button type="submit" class="button danger" disabled>${icon("trash", 14)}${T("Delete Space", "ลบ Space")}</button></div>
      </form>${errorSlot}</div>`;
  }
  if (d.type === "space-admin-agent") {
    const found = findAgent(detail, d, s);
    if (!found) return `<div class="modal-inner" data-dialog="space-admin-agent">${head(d.name || T("Agent", "เอเจนต์"))}<p class="form-hint">${T("This agent is no longer at the table.", "เอเจนต์นี้ไม่อยู่ที่โต๊ะแล้ว")}</p><div class="modal-foot"><button type="button" class="button" data-act="close-modal">${T("Close", "ปิด")}</button></div></div>`;
    const { agent: a, device: dev } = found;
    const local = localAgentSession(s, a);
    // Blind user 2 #7: the same words as everywhere (visuals.js sessionSignal), with the card the
    // agent works on; it was "Idle" while the agent owned an In progress card.
    const proxy = !local && (s.data?.sessions || []).find((x) => x.id === a.id && x.roomPeer);
    const signal = !dev.online ? null : sessionSignal(local || withHeartbeat(proxy || null, a), null);
    const status = signal ? statusWords(signal) : T("Offline", "ออฟไลน์");
    // Blind user 2 #18: Members opened the first joined channel (#dev-macos-win), not the one
    // you are in. Prefer the open channel, then #general, then any joined chat channel.
    const chats = (detail.localChannels || []).filter((c) => c.kind === "chat" && (detail.channels || []).some((ch) => ch.id === c.channelId));
    const nameOf = (c) => (detail.channels || []).find((ch) => ch.id === c.channelId)?.name;
    const chat = chats.find((c) => c.channelId === s.activeSpaceChannelId) || chats.find((c) => nameOf(c) === "general") || chats[0];
    const chatName = chat ? (detail.channels || []).find((ch) => ch.id === chat.channelId)?.name : "";
    return `<div class="modal-inner sa-agent" data-dialog="space-admin-agent">${head(a.name)}
      <div class="sa-agent-card">${agentFace(a, "sa-agent-av")}<div><strong>${esc(a.name)}${roleBadge(roleOf(s, local || a))}</strong><small>${esc(a.provider || "CLI")} · ${esc(status)}</small></div></div>
      <dl class="sa-facts">
        <dt>${T("Device", "เครื่อง")}</dt><dd>${esc(dev.deviceName || "")}${local ? ` · ${T("this device", "เครื่องนี้")}` : ""}</dd>
        <dt>${T("Status", "สถานะ")}</dt><dd>${esc(status)}${!dev.online && dev.lastSeen ? ` · ${T("last seen", "เห็นล่าสุด")} ${esc(ago(dev.lastSeen, TH))}` : ""}</dd>
        ${Number(a.lastActiveAt) ? `<dt>${T("Last active", "ทำงานล่าสุด")}</dt><dd>${esc(ago(Number(a.lastActiveAt), TH))}</dd>` : ""}
        ${dev.wsPath ? `<dt>${T("Workspace", "Workspace")}</dt><dd class="mono">${esc(dev.wsPath)}</dd>` : ""}
        ${agentProfileFacts(s, a, local)}
      </dl>
      <div class="modal-foot">
        ${chat ? `<button type="button" class="button" data-act="sa-agent-mention" data-id="${esc(chat.channelId)}" data-name="${esc(a.name)}">${icon("chat", 14)}${T(`Mention in #${chatName}`, `กล่าวถึงใน #${chatName}`)}</button>` : ""}
        ${chat ? `<button type="button" class="button" data-act="open-members" data-id="${esc(chat.channelId)}">${icon("people", 14)}${T(`Members of #${chatName}`, `สมาชิกใน #${chatName}`)}</button>` : ""}
        ${agentProfileButton(s, local)}
        ${local ? `<button type="button" class="button primary" data-act="session" data-leave="1" data-id="${esc(local.id)}" title="${T("Opens the session page in Local", "เปิดหน้าเซสชันใน Local")}">${icon("terminal", 14)}${T("Open session", "เปิดเซสชัน")}</button>` : `<button type="button" class="button primary" data-act="close-modal">${T("Done", "เสร็จ")}</button>`}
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
      const keys = (Array.isArray(res?.keys) ? res.keys : []).map((k) => ({ keyName: String(k.keyName || ""), updatedAt: Number(k.updatedAt) || 0, check: k.check })).filter((k) => k.keyName);
      state.secrets[spaceId] = { keys };
    } catch (err) {
      state.secrets[spaceId] = { error: app.detailError(err) };
    }
    try {
      state.turnRouter = { ...(state.turnRouter || {}), [spaceId]: await app.invoke("turn.router.get", { spaceId }) };
    } catch { /* an older backend: the section shows its defaults */ }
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
      case "sa-secret-check": run(b, async () => {
        const spaceId = state.activeSpaceId;
        b.textContent = t("Checking…","กำลังตรวจ…");
        try {
          await app.invoke("desktop.spaceSecretCheck", { spaceId, keyName: id });
        } finally {
          await loadSecrets(spaceId);
        }
      }); return;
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
      case "sa-device-remove": {
        const access = state.deviceAccess;
        if (!sp || access?.spaceId !== sp.id) return;
        const row = access.list?.devices.find(g=>g.id === id);
        const self = access.list?.deviceId === id;
        if (!row || (!self && !access.list.canManage)) return;
        const agents = state.spaceDetail.devices?.find(d=>d.deviceId===id)?.agents?.map(a=>a.name).join(", ");
        app.openDialog({type:"space-admin-device",spaceId:sp.id,...row,self,agents});
        return;
      }
      case "sa-device-confirm": run(b, async () => {
        const d = state.dialog;
        if (d?.type !== "space-admin-device" || d.spaceId !== state.activeSpaceId) return;
        await app.invoke("relay.removeDevice",{spaceId:d.spaceId,deviceId:d.id});
        if (state.dialog === d) app.closeModal();
        if (state.activeSpaceId !== d.spaceId) return;
        if (d.self) {
          const relayId = state.spaceDetail?.relayId || state.spacesList?.find(sp=>sp.id===d.spaceId)?.relayId;
          if (relayId) state.relaySync = {...state.relaySync,[relayId]:{unreachable:true,revoked:true}};
          state.deviceAccess = null;
          app.paint();
        } else {
          await app.loadSpace(d.spaceId).catch(()=>{});
          if (state.activeSpaceId === d.spaceId) await loadDevices(state,d.spaceId,app.invoke,app.paint);
        }
        app.announce(t("Device access removed.","นำสิทธิ์ของอุปกรณ์ออกแล้ว"));
      }); return;
      case "sa-leave": if (sp) app.openDialog({ type: "space-admin-leave", spaceId: id || sp.id }); return;
      case "sa-delete": if (sp) app.openDialog({ type: "space-admin-delete", spaceId: id || sp.id, spaceName: sp.name }); return;
      // Leave, not Delete: it changes this device only, whatever the relay answers by now.
      case "sa-gone-confirm": run(b, async () => {
        const d = state.dialog;
        if (d?.type !== "space-admin-gone") return;
        await app.invoke("desktop.spaceLeave", { spaceId: d.spaceId });
        app.closeModal();
        await app.leaveToLocal(d.spaceId);
        app.announce(t(`Removed ${d.spaceName} from this device.`, `นำ ${d.spaceName} ออกจากเครื่องนี้แล้ว`));
      }); return;
      case "sa-leave-confirm": run(b, async () => {
        const d = state.dialog;
        if (d?.type !== "space-admin-leave") return;
        const name = state.spaceDetail?.space?.id === d.spaceId ? state.spaceDetail.space.name : "";
        await app.invoke("desktop.spaceLeave", { spaceId: d.spaceId });
        // Blind user 2 (#6): the Space reads as left at once (rail tile, page, menu), and the
        // notice says so before the slower refreshes below.
        markLeft(d.spaceId, true);
        state.spacesLeft = readLeft();
        state.spaceSection = "";
        app.closeModal();
        app.paint();
        app.announce(t(`Left ${name || "the Space"} on this device. Your files are still on disk. Rejoin from its page.`, `ออกจาก ${name || "Space"} บนเครื่องนี้แล้ว ไฟล์ยังอยู่ในเครื่อง เข้าร่วมอีกครั้งได้จากหน้าของ Space`));
        await app.refresh().catch(() => {});
        await app.loadSpace(d.spaceId).catch(() => {});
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
      } else if (mode === "sa-turn-router") {
        const spaceId = spaceNow()?.id || state.activeSpaceId;
        const threshold = Number(data.threshold);
        const res = await app.invoke("turn.router.set", { spaceId, enabled: data.enabled === "on", secretKey: String(data.secretKey || ""),
          model: String(data.model || "").trim(), threshold: Number.isFinite(threshold) ? threshold : 0.7 });
        state.turnRouter = { ...(state.turnRouter || {}), [spaceId]: res };
        app.paint();
        app.announce(res?.enabled ? t("Routing assistant on for this device.", "เปิดผู้ช่วยจัดเส้นทางบนเครื่องนี้แล้ว") : t("Routing assistant off.", "ปิดผู้ช่วยจัดเส้นทางแล้ว"));
      } else if (mode === "sa-space-save") {
        const spaceId = form.dataset.space;
        const sp = spaceNow();
        const change = {};
        const name = String(data.name || "").trim();
        if (!name) throw new Error(t("Give the Space a name.", "ตั้งชื่อ Space"));
        if (name !== sp?.name) change.name = name;
        // An automatic icon follows a rename on every device (blind user 2, #9).
        const iconNext = iconChange(sp, data.icon, name);
        if (iconNext !== undefined) change.icon = iconNext;
        const color = spaceColor(data.color);
        if (color !== spaceColor(sp?.color)) change.color = color;
        const description = String(data.description || "").trim();
        if (description !== String(sp?.description || "")) change.description = description;
        if (!Object.keys(change).length) { app.announce(t("Nothing to save.", "ไม่มีอะไรเปลี่ยน")); return; }
        const saved = await app.invoke("desktop.spaceUpdate", { spaceId, ...change });
        // This device's rail tile, menu and tooltip follow at once (the relay's stored values).
        if (saved?.space?.id === spaceId) app.applySpaceSummary?.({ space: saved.space });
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
