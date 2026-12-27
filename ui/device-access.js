import { esc, icon } from "./visuals.js";
import { layoutOf, reposOf, requiredKeysOf } from "./setup-edit.js";

// Presence expires independently of access. Only an explicit grant can offer Remove.
export async function loadDevices(s, spaceId, invoke, paint) {
  const request = s.deviceAccess = {spaceId};
  try {
    const data = await invoke("relay.devices", {spaceId});
    if (!Array.isArray(data?.devices)) throw Error("Unavailable");
    request.list = data;
  } catch { request.failed = true; }
  if (s.deviceAccess === request && s.activeSpaceId === spaceId && s.spaceSection === "settings") paint();
}

function when(time, t) {
  const minutes = Math.max(0, Math.floor((Date.now()-time)/60000));
  if (!minutes) return t("just now","เมื่อสักครู่");
  if (minutes < 60) return t(minutes+" min ago",minutes+" นาทีที่แล้ว");
  if (minutes < 1440) return t(Math.floor(minutes/60)+" h ago",Math.floor(minutes/60)+" ชม. ที่แล้ว");
  return t(Math.floor(minutes/1440)+" d ago",Math.floor(minutes/1440)+" วันที่แล้ว");
}

export function deviceRows(access, presence, t) {
  const guests = new Map(access.devices.map(g => [g.id,g]));
  const active = new Map(presence.map(d => [d.deviceId,d]));
  const full = presence.filter(d => !guests.has(d.deviceId));
  function row(device, grant) {
    const self = !!grant && grant.id === access.deviceId;
    const mine = self || (access.thisDeviceId && device?.deviceId === access.thisDeviceId);
    const online = device?.online || (grant && Date.now()-grant.lastSeen<90000);
    const names = (device?.agents || []).map(a=>a.name).join(", ");
    const note = grant ? t("Joined by code","เข้าร่วมด้วยรหัส")+" · "+when(grant.joinedAt,t) : t("Full access","สิทธิ์เต็ม");
    const status = online ? t("Online now","ออนไลน์") : grant ? t("Last seen ","ใช้งานล่าสุด ")+when(grant.lastSeen,t) : t("Offline","ออฟไลน์");
    return `<li>${icon(device?.platform==="win32"?"monitor":"laptop",16)}
      <div><strong>${esc(grant?.label || device?.deviceName || "—")}</strong> ${mine?t("this device","เครื่องนี้"):""}
        <small>${note} · ${esc(names || t("No agents","ไม่มีเอเจนต์"))}</small></div>
      <span class="da-status${online?" online":""}">${status}</span>
      ${grant && (self || access.canManage) ? `<button type="button" class="button compact danger-text" data-act="sa-device-remove" data-id="${esc(grant.id)}">${self?t("Leave…","ออก…"):t("Remove","นำออก")}</button>`:""}
    </li>`;
  }
  const list = html => html ? `<ul class="da-rows">${html}</ul>` : "";
  const hosts = full.map(d=>row(d)).join("");
  const invited = access.devices.map(g=>row(active.get(g.id),g)).join("");
  if (!access.canManage) return list(hosts+invited);
  return (hosts ? `<h3>${t("Full access","สิทธิ์เต็ม")}</h3><p>${t("Set up with the relay secret. They can change everything in this Space.","ตั้งค่าด้วยรหัสลับของรีเลย์ เปลี่ยนแปลงทุกอย่างใน Space นี้ได้")}</p>${list(hosts)}`:"") +
    `<h3>${t("Joined by code","เข้าร่วมด้วยรหัส")}</h3>
    <p>${t("Can post, run agents, use the board and issues, share files and invite. Can’t change the Space setup or remove other devices.",
      "โพสต์ ใช้เอเจนต์ บอร์ดและ Issue แชร์ไฟล์ และเชิญได้ แต่เปลี่ยนการตั้งค่า Space หรือนำอุปกรณ์อื่นออกไม่ได้")}</p>
    ${list(invited) || `<p>${t("No devices joined by code yet.","ยังไม่มีอุปกรณ์เข้าร่วมด้วยรหัส")}</p>`}`;
}

export function confirmation(d, head, cancel, t) {
  const title = d.self ? t("Leave this Space?","ออกจาก Space นี้หรือไม่?")
    : t("Remove “"+d.label+"” from this Space?","นำ “"+d.label+"” ออกจาก Space นี้หรือไม่?");
  return `<div class="modal-inner da-confirm" data-dialog="space-admin-device">${head(title)}
    <p>${t("Access ends right away. The local copy stays on that device but stops syncing.","สิทธิ์สิ้นสุดทันที ข้อมูลในเครื่องนั้นจะยังอยู่แต่หยุดซิงก์")}</p>
    <ul class="da-rows"><li>${icon("laptop",16)}<div><strong>${esc(d.label)}</strong>
    <small>${t("Joined by code","เข้าร่วมด้วยรหัส")} · ${when(d.joinedAt,t)} · ${Date.now()-d.lastSeen<90000?t("Online now","ออนไลน์"):t("Last seen ","ใช้งานล่าสุด ")+when(d.lastSeen,t)}${d.agents ? " · "+esc(d.agents) : ""}</small></div></li></ul>
    <p>${t("Its agents leave the channels. A new invite code lets it join again.","เอเจนต์จะออกจากห้อง ใช้รหัสเชิญใหม่เพื่อเข้าร่วมอีกครั้งได้")}</p>
    <div class="modal-foot">${cancel}<button type="button" class="button danger" data-act="sa-device-confirm">${d.self?t("Leave Space","ออกจาก Space"):t("Remove device","นำอุปกรณ์ออก")}</button></div>
    <p id="modal-error" class="form-error" role="alert" hidden></p></div>`;
}

export function setupSummary(detail, brief, t) {
  const rows = [[t("Pinned brief","สรุปที่ปักหมุด"),brief],
    [t("Repos","รีโป"),reposOf(detail).map(r=>r.name).join(", ")],
    [t("Folders","โฟลเดอร์"),layoutOf(detail).join(", ")],
    [t("Key names","ชื่อคีย์"),requiredKeysOf(detail).map(k=>k.key).join(", ")]];
  return `<ul class="da-rows">${rows.map(([label,value])=>`<li><strong>${label}</strong>
    <span>${esc(value || "—")}</span><button type="button" class="button compact" disabled>${t("Edit…","แก้ไข…")}</button></li>`).join("")}</ul>`;
}
