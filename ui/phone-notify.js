// "Also tell my phone": Settings > Notifications, and the note in Needs you when it switched itself off.
// Rust sends the notices (phone_notify.rs) and keeps the token, address and topic in the system's
// keychain. They pass through this file once, on Send test or Save, and are never read back.
import { esc, icon } from "./visuals.js";
import { chatTh } from "./chat-th.js";

const L = (en, th) => (chatTh() ? th : en);

export const PHONE_APPS = [
  { id: "telegram", name: "Telegram",
    steps: () => [L("Message @BotFather in Telegram, send /newbot and copy the token it gives you.", "ทักหา @BotFather ใน Telegram ส่ง /newbot แล้วคัดลอก token ที่ได้"),
      L("Send your new bot any message, then get your chat ID from @userinfobot.", "ส่งข้อความอะไรก็ได้ให้บอตที่เพิ่งสร้าง แล้วขอ chat ID ของคุณจาก @userinfobot")],
    fields: () => [{ name: "botToken", label: L("Bot token", "Token ของบอต"), secret: true, hint: "123456789:AA…" }, { name: "chatId", label: L("Chat ID", "เลขแชต (chat ID)"), secret: false, hint: "123456789" }] },
  { id: "discord", name: "Discord",
    steps: () => [L("In your own server: Channel settings > Integrations > Webhooks > New webhook.", "ในเซิร์ฟเวอร์ของคุณ เปิด Channel settings > Integrations > Webhooks > New webhook"),
      L("Copy the webhook URL and paste it here. Everyone in that channel sees the notices.", "คัดลอก webhook URL มาวางที่นี่ ทุกคนในห้องนั้นจะเห็นการแจ้งเตือน")],
    fields: () => [{ name: "webhookUrl", label: "Webhook URL", secret: true, hint: "https://discord.com/api/webhooks/…" }] },
  { id: "ntfy", name: "ntfy",
    steps: () => [L("Install the ntfy app and subscribe to a topic with a long name nobody can guess.", "ติดตั้งแอป ntfy แล้วติดตาม topic ที่ตั้งชื่อยาว ๆ ให้คนอื่นเดาไม่ได้"),
      L("On ntfy.sh, anyone who knows the topic name can read it.", "บน ntfy.sh ใครที่รู้ชื่อ topic ก็อ่านได้")],
    fields: () => [{ name: "server", label: L("Server", "เซิร์ฟเวอร์"), secret: false, value: "https://ntfy.sh" }, { name: "topic", label: "Topic", secret: true, hint: "" },
      { name: "token", label: L("Access token (optional)", "Access token (ไม่ใส่ก็ได้)"), secret: true, optional: true, hint: "" }] },
];
const appOf = (id) => PHONE_APPS.find((x) => x.id === id) || PHONE_APPS[0];

// Rust answers in plain English sentences; the ones a person meets here, in Thai.
const REASONS = [
  [/rejected the credentials/i, "แอปปลายทางไม่รับรหัสนี้ ตรวจว่าคัดลอกมาครบ"],
  [/was not found/i, "ไม่พบปลายทางนี้ ตรวจที่อยู่หรือสร้างใหม่"],
  [/rate-limited/i, "แอปปลายทางขอให้ส่งช้าลง ลองใหม่อีกสักครู่"],
  [/timed out|could not connect|TLS error|request failed/i, "ติดต่อแอปปลายทางไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองใหม่"],
  [/HTTP 5\d\d/i, "แอปปลายทางขัดข้องอยู่ ลองใหม่ภายหลัง"],
  [/rejected the request/i, "แอปปลายทางไม่รับข้อความนี้ ตรวจ chat ID และส่งข้อความหาบอตก่อนหนึ่งครั้ง"],
  [/bot token/i, "Token ของบอตไม่ถูกต้อง"], [/chat ID/i, "Chat ID ไม่ถูกต้อง"], [/webhook/i, "Webhook URL ของ Discord ไม่ถูกต้อง"],
  [/ntfy topic/i, "ชื่อ topic ใช้ได้เฉพาะ a-z 0-9 . _ -"], [/ntfy token/i, "Access token ไม่ถูกต้อง"], [/HTTPS is required/i, "ที่อยู่ต้องขึ้นต้นด้วย https://"], [/ntfy server/i, "ที่อยู่เซิร์ฟเวอร์ ntfy ไม่ถูกต้อง"],
  [/vault is locked/i, "เปิดที่เก็บรหัสของเครื่องไม่ได้ ปลดล็อกเครื่องแล้วลองใหม่"],
  [/credentials are missing|corrupted/i, "ไม่พบรหัสที่บันทึกไว้ กรอกใหม่อีกครั้ง"],
];
export const phoneReason = (text) => {
  const raw = String(text || "");
  return chatTh() ? REASONS.find(([re]) => re.test(raw))?.[1] || "ส่งไม่สำเร็จ: " + raw : raw;
};

/** The group in Settings > Notifications. `ui` passes settingsPage's row / group / switch helpers. */
export function phoneGroup(state, { row, group, sw }) {
  const st = state.data?.phoneNotify;
  if (!st) return "";
  const view = state.phone || {};
  const title = L("Also tell my phone", "แจ้งเข้ามือถือด้วย");
  const note = view.note ? `<p class="ph-note" role="status" data-tone="${view.error ? "error" : "ok"}">${icon(view.error ? "alert" : "check", 14)}<span>${esc(view.note)}</span></p>` : "";
  const busy = view.busy ? " disabled" : "";
  if (st.configured && !view.editing) {
    const app = appOf(st.app);
    const off = st.disabledReason ? `<p class="ph-note" data-tone="error">${icon("alert", 14)}<span>${esc(L("Switched itself off after 5 failed notices: ", "ปิดตัวเองหลังส่งไม่สำเร็จ 5 ครั้งติดกัน: ") + phoneReason(st.disabledReason))}</span></p>` : "";
    return group(title,
      row(esc(app.name), esc(L("After 2 minutes with nobody at this computer. Only the agent, the card and what it waits for are sent.", "ส่งเมื่อไม่มีใครอยู่ที่เครื่องนี้ครบ 2 นาที โดยบอกแค่ชื่อเอเจนต์ ชื่อการ์ด และเรื่องที่รอ")),
        sw(st.enabled, title, "phone-toggle", null, busy)) +
      `<div class="ph-foot">${off}${note}<span class="ph-acts"><button type="button" class="set-btn" data-act="phone-test"${busy}>${esc(L("Send test", "ส่งทดสอบ"))}</button>` +
      `<button type="button" class="set-btn" data-act="phone-edit"${busy}>${esc(L("Change", "เปลี่ยน"))}</button><button type="button" class="set-btn is-danger" data-act="phone-remove"${busy}>${esc(L("Remove", "เอาออก"))}</button></span></div>`);
  }
  const app = appOf(view.app || st.app);
  const picker = `<span class="ap-seg" role="group" aria-label="${esc(L("App", "แอป"))}">${PHONE_APPS.map((x) =>
    `<button type="button" class="${x.id === app.id ? "is-on" : ""}" data-act="phone-app" data-id="${x.id}" aria-pressed="${x.id === app.id}"${busy}>${x.name}</button>`).join("")}</span>`;
  return group(title,
    row(esc(L("Send to", "ส่งไปที่")), esc(L("When something waits for you and nobody is at this computer. Commands and questions are never sent.", "เมื่อมีเรื่องรอคุณและไม่มีใครอยู่ที่เครื่องนี้ จะไม่ส่งคำสั่งหรือคำถามออกไป")), picker) +
    `<form class="ph-form" data-form="phone" data-app="${app.id}" autocomplete="off"><ol>${app.steps().map((x) => `<li>${esc(x)}</li>`).join("")}</ol>` +
    app.fields().map((f) => `<label><span>${esc(f.label)}</span><input class="ap-input" name="${f.name}" type="${f.secret ? "password" : "text"}"${f.optional ? "" : " required"} maxlength="512" autocomplete="off" spellcheck="false" placeholder="${esc(f.hint || "")}"${f.value ? ` value="${esc(f.value)}"` : ""}></label>`).join("") +
    `<small>${esc(L("Kept in this computer's keychain, never in the project or the relay.", "เก็บในที่เก็บรหัสของเครื่องนี้ ไม่ลงโปรเจกต์และไม่ผ่าน relay"))}</small>${note}` +
    `<span class="ph-acts"><button type="button" class="set-btn" data-act="phone-test"${busy}>${esc(L("Send test", "ส่งทดสอบ"))}</button><button type="submit" class="set-btn is-primary"${busy}>${esc(L("Save and turn on", "บันทึกและเปิดใช้"))}</button>` +
    (st.configured ? `<button type="button" class="set-btn" data-act="phone-cancel"${busy}>${esc(L("Cancel", "ยกเลิก"))}</button>` : "") + "</span></form>");
}

/** In Needs you: the phone notices switched themselves off. */
export function phoneAlert(s) {
  const st = s.data?.phoneNotify;
  if (!st?.disabledReason || st.enabled) return "";
  return `<div class="ph-alert" role="status">${icon("alert", 15)}<span><strong>${esc(L("Phone notices are off", "การแจ้งเข้ามือถือปิดอยู่"))}</strong> ${esc(L("5 in a row could not be sent. ", "ส่งไม่สำเร็จ 5 ครั้งติดกัน ") + phoneReason(st.disabledReason))}</span>` +
    `<button type="button" class="ny-btn" data-act="phone-fix">${esc(L("Fix", "แก้ไข"))}</button></div>`;
}

export function installPhone({ state, invoke, refresh, paint, openSettings, confirm }) {
  // A repaint rebuilds the form; what was typed is put back from the old fields and kept nowhere else.
  const set = (patch) => {
    const old = document.querySelector('form[data-form="phone"]');
    const typed = old ? [old.dataset.app, new FormData(old)] : null;
    state.phone = { ...state.phone, ...patch };
    paint();
    const form = document.querySelector('form[data-form="phone"]');
    if (typed && form && form.dataset.app === typed[0]) for (const [name, value] of typed[1]) if (form.elements[name]) form.elements[name].value = value;
  };
  const lang = () => (chatTh() ? "th" : "en");
  const read = (form) => ({ app: form.dataset.app, lang: lang(), ...Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v).trim()])) });
  const run = async (work) => {
    if (state.phone?.busy) return;
    set({ busy: true, note: "", error: false });
    try { const done = await work(); await refresh(); set({ busy: false, ...done }); }
    catch (err) { set({ busy: false, error: true, note: phoneReason(err?.message || err) }); }
  };
  const sent = () => ({ note: L("Sent. Look at your phone.", "ส่งแล้ว ดูที่มือถือได้เลย"), error: false });
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.('[data-act^="phone-"]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const act = b.dataset.act;
    if (act === "phone-fix") openSettings();
    else if (act === "phone-app") set({ app: b.dataset.id, note: "" });
    else if (act === "phone-edit") set({ editing: true, app: state.data.phoneNotify?.app, note: "" });
    else if (act === "phone-cancel") set({ editing: false, app: "", note: "" });
    else if (act === "phone-toggle") run(() => invoke("phone.notify.save", { enabled: !state.data.phoneNotify?.enabled, lang: lang() }).then(() => ({})));
    else if (act === "phone-test") {
      const form = b.closest("form");
      if (form && !form.reportValidity()) return;
      const payload = form ? read(form) : {};
      run(() => invoke("phone.notify.test", payload).then(sent));
    } else if (act === "phone-remove") {
      const yes = await confirm({ title: L("Stop telling your phone?", "เลิกแจ้งเข้ามือถือ?"), body: L("The saved token or address is deleted from this computer.", "รหัสหรือที่อยู่ที่บันทึกไว้จะถูกลบออกจากเครื่องนี้"), yes: L("Remove", "เอาออก"), danger: true, from: b });
      if (yes) run(() => invoke("phone.notify.delete", {}).then(() => ({ editing: false, app: "" })));
    }
  }, true);
  document.addEventListener("submit", (e) => {
    const form = e.target.closest?.('form[data-form="phone"]');
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    const payload = { ...read(form), enabled: true };
    run(() => invoke("phone.notify.save", payload).then(() => ({ editing: false, app: "", note: L("Saved. Send a test to be sure.", "บันทึกแล้ว ลองส่งทดสอบดู") })));
  }, true);
  // Notices follow the language of the window.
  return { language: () => { const st = state.data?.phoneNotify; if (st?.configured && st.lang && st.lang !== lang()) invoke("phone.notify.save", { lang: lang() }).catch(() => {}); } };
}
