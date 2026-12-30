import { esc, icon } from "./visuals.js";
import { clockTime, stamp } from "./dates.js";

const seenKey = "century-update-notice-v1";
const ready = (v, t) => t(`Century ${esc(v)} is ready`, `Century ${esc(v)} พร้อมติดตั้งแล้ว`);
const install = t => t("Install and restart", "ติดตั้งและรีสตาร์ต");

export function updatesGroup(state, t, group, row) {
  const u = state.updates || { phase: "checking" };
  const th = state.settings?.language === "th";
  const button = (action, label, attrs = "") =>
    `<button type="button" class="set-btn${action === "install" ? " is-primary" : ""}" data-act="update-${action}" ${attrs}>${label}</button>`;
  const at = u.checkedAt;
  const today = at && new Date(at).toDateString() === new Date().toDateString();
  const when = today ? t("today at ", "วันนี้เวลา ") + clockTime(at, th) : stamp(at, { th });
  let html;
  switch (u.phase) {
    case "off":
      html = row(t("Updates are off in this build", "รุ่นนี้ปิดการอัปเดตไว้"),
        t("This copy can't update itself. Get new versions from GitHub Releases.", "รุ่นนี้อัปเดตตัวเองไม่ได้ ดาวน์โหลดรุ่นใหม่ได้ที่ GitHub Releases"), "");
      break;
    case "available": {
      const current = esc(u.currentVersion || state.data?.appVersion || "");
      const checked = at && Date.now() - at >= 60000 ? t("Checked ", "ตรวจสอบ") + when : t("Checked just now", "ตรวจสอบเมื่อสักครู่");
      html = row(ready(u.version, t), t("You have ", "ตอนนี้ใช้ ") + current + " · " + checked, button("install", install(t)));
      if (u.notes) html += `<div class="update-notes"><b>${t("What's new", "มีอะไรใหม่")}</b><div>${esc(u.notes)}</div></div>`;
      break;
    }
    case "installing": {
      const mb = n => Math.round(n / 1048576);
      const amount = u.total ? t(`${mb(u.downloaded)} of ${mb(u.total)} MB`, `${mb(u.downloaded)} จาก ${mb(u.total)} MB`) : `${mb(u.downloaded || 0)} MB`;
      html = row(t(`Installing Century ${esc(u.version)}…`, `กำลังติดตั้ง Century ${esc(u.version)}…`),
        t("Century restarts by itself when this is done.", "Century จะรีสตาร์ตเองเมื่อติดตั้งเสร็จ"), "");
      html += `<label class="update-progress"><progress ${u.total ? `value="${Number(u.downloaded)}" max="${Number(u.total)}"` : ""}></progress>${t("Downloading", "กำลังดาวน์โหลด")} · ${amount}</label>`;
      break;
    }
    case "error":
      html = row(u.installFailed ? t("Couldn't install the update", "ติดตั้งอัปเดตไม่ได้") : t("Couldn't check for updates", "ตรวจสอบอัปเดตไม่ได้"),
        u.offline ? t("No internet connection. Your version still works.", "ไม่มีการเชื่อมต่ออินเทอร์เน็ต ยังใช้เวอร์ชันนี้ได้ตามปกติ") :
        t("Your version still works. Try again later.", "ยังใช้เวอร์ชันนี้ได้ตามปกติ ลองอีกครั้งภายหลัง"), button("check", t("Retry", "ลองอีกครั้ง")), "update-error");
      break;
    case "current":
      html = row(t("Century is up to date", "Century เป็นเวอร์ชันล่าสุดแล้ว"),
        at ? t("Last checked ", "ตรวจสอบล่าสุด") + when : "", button("check", t("Check for updates", "ตรวจสอบอัปเดต")));
      break;
    default:
      html = row(t("Checking for updates…", "กำลังตรวจสอบอัปเดต…"), "", button("check", t("Checking…", "กำลังตรวจสอบ…"), "disabled"));
  }
  return `<div class="updates-group" aria-live="polite">${group(t("Updates", "อัปเดต"), html)}</div>`;
}

export function updateNotice(u, t) {
  if (!u?.notice || u.phase !== "available") return "";
  return `<div class="update-head">
    <span class="update-mark" aria-hidden="true"><i class="mk-coral"></i><i class="mk-saffron"></i><i class="mk-jade"></i></span>
    <div><b>${ready(u.version,t)}</b><small>${t("Install now, or later from Settings › About.", "ติดตั้งตอนนี้หรือภายหลังที่การตั้งค่า › เกี่ยวกับ")}</small></div>
    <button type="button" class="update-close" data-act="update-later" aria-label="${t("Close","ปิด")}">${icon("x", 14)}</button></div>
    <div class="update-actions"><button type="button" data-act="update-later">${t("Later", "ภายหลัง")}</button>
    <button type="button" class="is-primary" data-act="update-install">${install(t)}</button></div>`;
}

// The startup event may precede the webview. Subscribe first, then reconcile cached status.
export function updateController({ state, invoke, repaint, storage, showInstall }) {
  let listening = false;
  let generation = 0;
  let busy = false;
  let missed = null;
  const set = value => { state.updates = value; repaint(); };
  function apply(info, startup) {
    const phase = info.enabled === false ? "off" : info.failed ? "error" :
      info.version ? "available" : info.checkedAt ? "current" : "checking";
    let notice = false;
    if (startup && phase === "available") {
      if (state.updates?.version === info.version) notice = state.updates.notice;
      else {
        try {
          const key = seenKey + ":" + info.version;
          notice = !storage.getItem(key);
          if (notice) storage.setItem(key, "1");
        } catch { notice = true; }
      }
    }
    set({ ...info, phase, notice });
  }
  async function start(listen) {
    if (listening) return;
    listening = true;
    if (listen) {
      await Promise.allSettled([
        listen("century-update-available", ({ payload }) => {
          // Century looks every few hours. Never over a check or an installation you started.
          if (busy) missed = payload;
          else apply(payload, true);
        }),
        listen("century-update-progress", ({ payload }) => {
          if (state.updates?.phase === "installing") set({ ...state.updates, downloaded: payload.downloaded, total: payload.total });
        }),
      ]);
    }
    try {
      const info = await invoke("desktop.updateStatus");
      if (!generation && info) apply(info, true);
    } catch { if (!generation) set({ phase: "error" }); }
  }
  async function action(name) {
    const u = state.updates;
    if (!u || u.phase === "installing" || u.phase === "checking") return;
    if (name === "update-later") { set({ ...u, notice: false }); return; }
    const installing = name === "update-install";
    if (installing && (u.phase !== "available" || !u.version)) return;
    if (!installing && name !== "update-check") return;
    generation++;
    busy = true;
    set({ ...u, phase: installing ? "installing" : "checking", notice: false, downloaded: 0, total: null });
    try {
      if (installing) {
        showInstall();
        await invoke("desktop.installUpdate", { version: u.version });
      } else apply(await invoke("desktop.checkForUpdate"), false);
    } catch (error) {
      set({ phase: "error", installFailed: installing, offline: globalThis.navigator?.onLine === false || /offline|dns|connect/i.test(String(error)) });
    } finally {
      busy = false;
      // Century announces a version once: do not lose it when your own check found no answer.
      const found = missed;
      missed = null;
      if (found && !installing && state.updates.phase === "error") apply(found, true);
    }
  }
  return { start, action };
}
