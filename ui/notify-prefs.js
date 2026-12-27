// W2 notification settings on this device (localStorage) and the Settings > Notifications
// panel. Kept free of app imports so ui/settings.js stays light; ui/notify.js re-exports these.
import { esc, icon } from "./visuals.js";
import { phoneGroup } from "./phone-notify.js";

export const NOTIFY_KEY = "century-notify-v1";
export const NOTIFY_TYPES = [
  { id: "needs", en: "Needs you", th: "รอคุณอยู่", subEn: "Approvals, questions for you and terminals waiting for input", subTh: "คำขออนุมัติ คำถามถึงคุณ และเทอร์มินัลที่รอคำตอบ", on: true },
  { id: "mention", en: "Mentions of you", th: "มีคนกล่าวถึงคุณ", subEn: "@You or your display name in any channel or task", subTh: "@You หรือชื่อของคุณ ในทุกห้องและทุกงาน", on: true },
  { id: "assigned", en: "Assigned to you", th: "งานที่มอบหมายให้คุณ", subEn: "A board card or an issue gets you as its assignee", subTh: "การ์ดบนบอร์ดหรือ issue ที่ระบุคุณเป็นผู้รับผิดชอบ", on: true },
  { id: "conflict", en: "Sync conflicts", th: "ไฟล์ซิงก์ขัดกัน", subEn: "A sync kept files changed on this computer", subTh: "การซิงก์เก็บไฟล์ที่แก้บนเครื่องนี้ไว้", on: true },
  { id: "turn", en: "Agent finished a turn", th: "เอเจนต์ทำงานรอบนี้เสร็จ", subEn: "Off by default: every finished turn on this computer", subTh: "ปิดไว้เป็นค่าเริ่มต้น: ทุกครั้งที่เอเจนต์บนเครื่องนี้ทำงานเสร็จหนึ่งรอบ", on: false },
];
export const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DEFAULTS = { types: Object.fromEntries(NOTIFY_TYPES.map((t) => [t.id, t.on])), sound: true, badge: true, quiet: { on: false, from: "22:00", to: "08:00" } };

// The browser's localStorage, or a plain one a Node test installed; never Node's experimental getter.
export function localStore() {
  try {
    const own = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
    if (own && "value" in own) return own.value;
    return typeof window !== "undefined" && window.localStorage ? window.localStorage : null;
  } catch { return null; }
}
const store = localStore;

/** Notification settings on this device (localStorage), every field validated. */
export function readNotifyPrefs(storage = store()) {
  let raw = {};
  try { raw = JSON.parse(storage?.getItem(NOTIFY_KEY) || "{}") || {}; } catch {}
  const types = {};
  for (const t of NOTIFY_TYPES) types[t.id] = typeof raw.types?.[t.id] === "boolean" ? raw.types[t.id] : t.on;
  const q = raw.quiet || {};
  return {
    types,
    sound: typeof raw.sound === "boolean" ? raw.sound : DEFAULTS.sound,
    badge: typeof raw.badge === "boolean" ? raw.badge : DEFAULTS.badge,
    quiet: { on: q.on === true, from: TIME.test(q.from) ? q.from : DEFAULTS.quiet.from, to: TIME.test(q.to) ? q.to : DEFAULTS.quiet.to },
  };
}

export function saveNotifyPrefs(patch = {}, storage = store()) {
  const cur = readNotifyPrefs(storage);
  const next = readNotifyPrefs({ getItem: () => JSON.stringify({ ...cur, ...patch, types: { ...cur.types, ...(patch.types || {}) }, quiet: { ...cur.quiet, ...(patch.quiet || {}) } }) });
  try { storage?.setItem(NOTIFY_KEY, JSON.stringify(next)); } catch {}
  return next;
}

/** True inside quiet hours (local time). A window may wrap midnight; from == to means never. */
export function inQuietHours(prefs, date = new Date()) {
  if (!prefs?.quiet?.on) return false;
  const min = (hhmm) => { const m = TIME.exec(hhmm); return m ? Number(m[1]) * 60 + Number(m[2]) : -1; };
  const from = min(prefs.quiet.from), to = min(prefs.quiet.to), now = date.getHours() * 60 + date.getMinutes();
  if (from < 0 || to < 0 || from === to) return false;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

/**
 * Settings > Notifications panel (R10 layout). `ui` passes settingsPage's own row / group /
 * switch helpers so the page matches the other sections.
 */
export function notificationsPanel(state, { row, group, sw, t }) {
  const p = readNotifyPrefs();
  const th = state.settings?.language === "th";
  const mac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");
  const lead = t(
    "Century tells you when agents need you, even when its window is in the background. Nothing is sent while the window is focused and the item is already on screen.",
    "Century จะแจ้งเตือนเมื่อเอเจนต์รอให้คุณตอบหรืออนุมัติ แม้หน้าต่างจะอยู่เบื้องหลัง และจะไม่แจ้งถ้าหน้าต่างเปิดอยู่และกำลังแสดงรายการนั้น");
  const types = NOTIFY_TYPES.map((x) => row(esc(th ? x.th : x.en), esc(th ? x.subTh : x.subEn),
    sw(p.types[x.id], th ? x.th : x.en, "notify-type", x.id))).join("");
  const time = (key, value, label) => `<input class="ap-input set-time" type="time" value="${esc(value)}" data-change="notify-quiet-${key}" aria-label="${esc(label)}"${p.quiet.on ? "" : " disabled"}>`;
  const quietRange = `<span class="set-quiet">${time("from", p.quiet.from, t("Quiet from", "เริ่มเงียบ"))}<span aria-hidden="true">–</span>${time("to", p.quiet.to, t("Quiet until", "สิ้นสุดเงียบ"))}</span>`;
  const where = mac ? t("macOS Notification Center", "ศูนย์การแจ้งเตือนของ macOS") : t("Windows notifications", "การแจ้งเตือนของ Windows");
  const body =
    group(t("Notify me about", "แจ้งเตือนเมื่อ"), types) +
    group(t("Delivery", "การส่ง"),
      row(t("Sound", "เสียง"), t("Play the system sound with each notification", "เล่นเสียงของระบบพร้อมการแจ้งเตือน"), sw(p.sound, t("Sound", "เสียง"), "notify-sound", null)) +
      row(mac ? t("Dock badge", "ป้ายบน Dock") : t("Taskbar badge", "ป้ายบนแถบงาน"),
        mac ? t("Shows the Needs you count on the Century icon", "แสดงจำนวนรายการที่รอคุณอยู่บนไอคอน Century") : t("Shows a dot on the Century taskbar button while something needs you", "แสดงจุดบนปุ่ม Century ในแถบงานเมื่อมีรายการที่รอคุณอยู่"),
        sw(p.badge, mac ? t("Dock badge", "ป้ายบน Dock") : t("Taskbar badge", "ป้ายบนแถบงาน"), "notify-badge", null)) +
      row(t("Quiet hours", "ช่วงเวลาเงียบ"), t("No notifications in this window of local time; the badge still updates", "ไม่แจ้งเตือนในช่วงเวลานี้ (เวลาท้องถิ่น) แต่ป้ายยังอัปเดต"),
        `<span class="set-quiet-wrap">${quietRange}${sw(p.quiet.on, t("Quiet hours", "ช่วงเวลาเงียบ"), "notify-quiet", null)}</span>`, "set-row-wrap")) +
    phoneGroup(state, { row, group, sw }) +
    group("", row(t("Test notification", "ทดสอบการแจ้งเตือน"), (mac ? t(`Sends one to ${where} in 5 seconds. Switch to another app: macOS shows no banner while Century is in front.`, `ส่งหนึ่งรายการไปที่${where} ในอีก 5 วินาที สลับไปแอปอื่นก่อน เพราะ macOS ไม่แสดงแบนเนอร์ขณะที่ Century อยู่หน้าสุด`) : t(`Sends one to ${where} in 5 seconds`, `ส่งหนึ่งรายการไปที่${where} ในอีก 5 วินาที`)),
      `<button type="button" class="set-btn" data-act="notify-test">${icon("bell", 14)}<span>${t("Send test", "ส่งทดสอบ")}</span></button>`));
  return { lead, body };
}
