import { esc, icon } from "./visuals.js";
import { attentionBanner, heldSpace } from "./relay-migration.js";

// Existing rooms route by their stored binding. Never infer a profile from a URL.
export function roomRelay(s, taskId) {
  const rows = s.relayProfiles || [];
  const hosted = s.data.teamRelayRooms?.some(room => room.taskId === taskId);
  const channel = s.data.localSpaces?.channels?.find(c => c.localTaskId === taskId);
  const space = channel && s.spacesList?.find(sp => sp.id === channel.spaceId);
  const choose = !hosted && !channel && rows.length > 1;
  const id = channel ? space?.relayId : choose ? s.dialog?.roomRelayId : rows[0]?.id;
  const profile = !hosted && id && selectedRelay(s, id);
  const held = s.relayMigration?.rooms?.some(room => room.taskId === taskId) || space?.held;
  return { hosted, choose, profile, ready: !held && rows.length > 0 && Boolean(hosted || profile) };
}

const language = s => (en, th) => s.settings?.language === "th" ? th : en;
const offline = (s, r) => r.state !== "connected" || s.relaySync?.[r.id]?.unreachable || s.relaySync?.[r.id]?.paused;

export function selectedRelay(s, id = s.dialog?.relayId) {
  return s.relayProfiles?.find(r => r.id === id && !offline(s, r));
}

export async function discoverSpaces(s, id, invoke, paint) {
  const d = s.dialog;
  if (d?.type !== "space-create" || !selectedRelay(s, id)) return;
  const request = {};
  Object.assign(d, { relayId: id, spaces: [], loading: request });
  paint();
  const current = () => s.dialog === d && d.loading === request;
  try {
    const res = await invoke("desktop.spaceList", { relayId: id });
    if (current()) d.spaces = res.spaces || [];
  } catch (err) {
    if (!current()) return;
    d.relayId = "";
    throw err;
  } finally {
    if (current()) { d.loading = null; paint(); }
  }
}

// Only locally bound Spaces belong on the rail. Discovery IDs are scoped to the
// chosen profile until onboarding returns this device's permanent Space ID.
export function boundSpaces(profiles, previous = []) {
  const known = new Map(previous.filter(sp => sp.relayId).map(sp => [sp.id, sp]));
  return profiles.flatMap(r => (r.spaces || []).filter(sp => sp.localSpaceId).map(sp => ({
    name: sp.label, channelCount: sp.channels, ...known.get(sp.localSpaceId),
    id: sp.localSpaceId, relayId: r.id,
    ...(r.state === "removed" ? { onlineDevices: 0 } : {}),
  })));
}

export function activeRelay(s) {
  if (!s.activeSpaceId) return;
  const held = heldSpace(s);
  if (held) return { label: held.relayLabel || language(s)("Relay", "รีเลย์"), offline:true, held };
  const id = s.spacesList?.find(sp => sp.id === s.activeSpaceId)?.relayId ||
    (s.spaceDetail?.space?.id === s.activeSpaceId && s.spaceDetail.relayId);
  const r = s.relayProfiles?.find(row => row.id === id) || s.removedRelays?.find(row => row.id === id);
  if (r) return { ...r, offline: !!offline(s, r), ...(s.relaySync?.[id]?.revoked ? {revoked:true} : {}) };
}

export function relayPicker(s) {
  const t = language(s), picked = selectedRelay(s);
  const rows = [...(s.relayProfiles || [])].sort((a,b) => Number(!!offline(s,a)) - Number(!!offline(s,b)));
  return `<div class="sr-picker">
    <p>${t("Pick the relay first. A new Space is created on that relay and stays on it.", "เลือกรีเลย์ก่อน Space ใหม่จะสร้างและอยู่บนรีเลย์นั้นเสมอ")}</p>
    <p class="sr-rule">${icon("link",14)}${t("The relay is locked after creation. Spaces on different relays share nothing.", "เมื่อสร้างแล้วจะเปลี่ยนรีเลย์ไม่ได้ Space ต่างรีเลย์จะไม่แชร์ข้อมูลกัน")}</p>
    <div id="sr-label">${t("Relay", "รีเลย์")} <small>${t("required", "จำเป็น")}</small></div>
    <details><summary aria-labelledby="sr-label sr-choice"><span id="sr-choice">${picked ? esc(picked.label) : t("Choose a relay…", "เลือกรีเลย์…")}</span>${icon("down",14)}</summary>
      <div class="sr-options">${rows.map(r => {
        const n = r.spaces?.length || 0;
        const status = offline(s,r) ? t("unreachable · can’t create now","ติดต่อไม่ได้ · ยังสร้างไม่ได้") :
          t("connected · " + (n ? n + (n === 1 ? " Space" : " Spaces") : "no Spaces"), "เชื่อมต่อแล้ว · " + n + " Space");
        return `<button type="button" data-act="choose-relay" data-id="${esc(r.id)}" ${offline(s,r) ? "disabled" : ""}>
          <i></i><span>${esc(r.label)}<code>${esc(r.origin.replace(/^https?:\/\//,""))}</code></span><small>${status}</small></button>`;
      }).join("")}
      <button type="button" data-act="profile-add">${icon("plus",14)}${t("Add relay…","เพิ่มรีเลย์…")}</button></div>
    </details>
  </div>`;
}

export function relayBadge(s) {
  const r = activeRelay(s), t = language(s);
  if (!r) return "";
  if (r.held) return `<div class="sr-badge is-offline"><button type="button" title="${esc(r.held.origin || r.label)}" data-act="${r.held.state === "needs_confirm" ? "migration-choose" : "settings-page"}" data-id="relay"><i></i>${icon("link",12)}<span>${esc(r.label)} · ${t("offline","ออฟไลน์")}</span></button></div>`;
  const status = r.offline ? t("offline","ออฟไลน์") : t("connected","เชื่อมต่อแล้ว");
  return `<div class="sr-badge${r.offline ? " is-offline" : ""}">
    <button type="button" aria-describedby="sr-tip"><i></i>${icon("link",12)}<span>${esc(r.label)}${r.offline ? " · " + status : ""}</span></button>
    <div id="sr-tip"><strong>${t("Relay","รีเลย์")} · ${esc(r.label)} · ${status}</strong><code>${esc(r.origin)}</code>
      ${t("Locked. This Space can’t move to another relay. Nothing in it is shared with your other relays.", "ล็อกแล้ว ย้าย Space นี้ไปรีเลย์อื่นไม่ได้ และไม่มีการแชร์ข้อมูลกับรีเลย์อื่น")}
      <button type="button" data-act="settings-page" data-id="relay">${t("Manage relays in Settings › Relays", "จัดการรีเลย์ในการตั้งค่า › รีเลย์")}</button>
    </div></div>`;
}

export function relayBanner(s) {
  const r = activeRelay(s), t = language(s);
  if (!r?.offline) return "";
  if (r.revoked) return `<div class="sr-banner da-revoked" role="status"><i></i><div>
    <strong>${t("You no longer have access to this Space","คุณไม่มีสิทธิ์เข้าถึง Space นี้แล้ว")}</strong>
    ${t("This device was removed. Local messages and files stay here.","อุปกรณ์นี้ถูกนำออกแล้ว ข้อความและไฟล์ในเครื่องยังอยู่ที่นี่")}</div>
    <button class="button compact" data-act="join-device" data-rejoin>${t("Ask for a new invite","ขอรหัสเชิญใหม่")}</button>
    <button class="button compact" data-act="sa-leave" data-id="${esc(s.activeSpaceId)}">${t("Remove from this device","นำออกจากเครื่องนี้")}</button></div>`;
  if (r.held) return attentionBanner(s, r.held);
  if (r.state === "removed") return `<div class="sr-banner" role="status"><i></i><div>
    <strong>${t("This Space is offline. Relay removed", "Space นี้ออฟไลน์ นำรีเลย์ออกแล้ว")} · ${esc(r.label)}</strong>
    ${t("Channels, cards, files and unsent posts stay on this device.", "ห้อง การ์ด ไฟล์ และโพสต์ที่ยังไม่ได้ส่งยังอยู่ในเครื่องนี้")}
    </div></div>`;
  const last = r.lastSync ? new Date(r.lastSync).toLocaleTimeString([], { hour:"2-digit", minute:"2-digit", hour12:false }) : t("never","ยังไม่เคยซิงก์");
  const n = r.waiting || 0;
  return `<div class="sr-banner" role="status"><i></i><div>
    <strong>${t("This Space is offline. Can’t reach relay ", "Space นี้ออฟไลน์ ติดต่อรีเลย์ไม่ได้ ")}${esc(r.label)}</strong>
    ${t("Last sync ","ซิงก์ล่าสุด ")}${esc(last)} · ${t(n + (n === 1 ? " post waiting" : " posts waiting") + " on this device. Posts wait for this relay. Your other relays keep working.", "มี " + n + " โพสต์รอส่งจากเครื่องนี้เมื่อรีเลย์กลับมาออนไลน์ รีเลย์อื่นยังทำงานได้ตามปกติ")}
    </div><button class="button compact" data-act="profile-retry" data-id="${esc(r.id)}">${t("Retry now","ลองอีกครั้ง")}</button>
    <button class="button compact" data-act="profile-edit" data-id="${esc(r.id)}">${t("Edit relay","แก้ไขรีเลย์")}</button></div>`;
}
