// "Orders from my other devices": Settings > Relays. The switch (off until the owner turns it on), how
// each relay's link is doing, and the last orders with the device each one came from.
// src-tauri/src/remote.rs takes the orders; what a device calls itself is its own word, so it is escaped.
import { esc, icon } from "./visuals.js";
import { chatTh } from "./chat-th.js";

const L = (en, th) => (chatTh() ? th : en);
const SHOWN = 8;
const EVERY = 5000;

const LINK = {
  on: () => L("Ready for orders while Century is open", "พร้อมรับคำสั่ง ตราบที่ Century เปิดอยู่"),
  connecting: () => L("Connecting…", "กำลังเชื่อมต่อ…"),
  old: () => L("This relay is an older version. Update it to use this.", "รีเลย์นี้เป็นรุ่นเก่า อัปเดตรีเลย์ก่อนจึงใช้ได้"),
  refused: () => L("The relay does not accept this computer’s password", "รีเลย์ไม่รับรหัสของเครื่องนี้"),
};

/** What an order did, in words. `name` is the agent, request or routine it was about ("" when it is gone). */
export function orderText({ op, name = "", times = 1 }) {
  const a = name || L("an agent", "เอเจนต์"), r = name ? `“${name}”` : L("a request", "คำขอ"), p = name || L("a project", "โปรเจกต์");
  const text = {
    "agent.create": () => L(`Added an agent to ${p}`, `เพิ่มเอเจนต์ใน ${p}`),
    "agent.join": () => L(`Added ${a} to a channel`, `เพิ่ม ${a} เข้าห้อง`),
    "agent.start": () => L(`Started ${a}`, `เริ่ม ${a}`),
    "agent.stop": () => L(`Ended ${a}`, `จบ ${a}`),
    "agent.model": () => L(`Changed the model of ${a}`, `เปลี่ยนโมเดลของ ${a}`),
    "agent.type": () => L(`Typed to ${a}`, `พิมพ์ถึง ${a}`),
    "run.start": () => L(`Ran ${r}`, `รันคำสั่ง ${r}`),
    "run.stop": () => L(`Stopped ${r}`, `หยุดคำสั่ง ${r}`),
    "prompt.answer": () => L(`Answered ${r}`, `ตอบ ${r}`),
    "work.commit": () => L(`Committed the work of ${a}`, `commit งานของ ${a}`),
    "work.merge": () => L(`Merged the work of ${a}`, `merge งานของ ${a}`),
    "night.shift": () => L(`Changed the night shift of ${p}`, `ปรับกะกลางคืนของ ${p}`),
    "night.card": () => L("Changed a card of the night shift", "ปรับการ์ดในกะกลางคืน"),
    "night.go": () => L(`Started or stopped the night shift of ${p}`, `เริ่มหรือหยุดกะกลางคืนของ ${p}`),
    "routine.save": () => L("Saved a routine", "บันทึกงานประจำ"),
    "routine.enable": () => L("Turned a routine on or off", "เปิดหรือปิดงานประจำ"),
    "routine.delete": () => L("Deleted a routine", "ลบงานประจำ"),
    "routine.run": () => L("Ran a routine now", "สั่งงานประจำให้ทำทันที"),
    "memory.change": () => L(`Changed the notes of ${p}`, `แก้บันทึกของ ${p}`),
  }[op]?.() || op;
  return text + (times > 1 ? L(` · ${times} times`, ` · ${times} ครั้ง`) : "");
}

const when = (at) => {
  const d = new Date(at), time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
  return d.toDateString() === new Date().toDateString() ? time : d.toLocaleDateString(chatTh() ? "th-TH" : "en-GB", { day: "numeric", month: "short" }) + " " + time;
};

/** The group under the relays. `ui` passes settingsPage's row / group / switch helpers. */
export function remoteGroup(state, { row, group, sw }) {
  const st = state.remote;
  if (!st) return "";
  const title = L("Orders from my other devices", "สั่งจากอุปกรณ์อื่นของฉัน");
  const name = L("Let my phone and other computers control this one", "ให้มือถือและเครื่องอื่นของฉันสั่งเครื่องนี้");
  const sub = L("Start, stop and type to agents, run commands they ask for, and look at their work. For every device with the relay’s password, and only for projects in a Space.",
    "เริ่ม หยุด และพิมพ์ถึงเอเจนต์ รันคำสั่งที่เอเจนต์ขอ และดูงาน ใช้ได้กับทุกเครื่องที่มีรหัสของรีเลย์ และเฉพาะโปรเจกต์ใน Space");
  const relays = st.on ? st.relays || [] : [];
  const links = relays.map((r) => row(esc(r.label || L("Relay", "รีเลย์")), esc((LINK[r.state] || LINK.connecting)()), "")).join("") +
    (st.on && !relays.length ? row(esc(L("No Space on a relay yet", "ยังไม่มี Space บนรีเลย์")), esc(L("Other devices reach this computer through a Space’s relay.", "อุปกรณ์อื่นติดต่อเครื่องนี้ผ่านรีเลย์ของ Space")), "") : "");
  const error = state.remoteError ? `<div class="ph-foot"><p class="ph-note" role="alert" data-tone="error">${icon("alert", 14)}<span>${esc(state.remoteError)}</span></p></div>` : "";
  const orders = (st.orders || []).slice(0, SHOWN).map((o) => row(esc(orderText(o)), esc(o.device || L("Unknown device", "ไม่ทราบอุปกรณ์")), `<time class="rc-at">${esc(when(o.at))}</time>`)).join("");
  return `<div class="rc-group">${group(title, row(esc(name), esc(sub), sw(st.on, name, "remote-toggle", null, state.remoteBusy ? " disabled" : "")) + links + error)}` +
    `${orders ? group(L("Latest orders", "คำสั่งล่าสุด"), orders) : ""}</div>`;
}

/** Reads the state while Settings > Relays is open, and turns the switch. */
export function installRemote({ state, invoke, paint, every = EVERY }) {
  const here = () => state.view === "settings" && state.settingsPage === "relay" && !document.hidden;
  const take = (next) => {
    if (JSON.stringify(next) === JSON.stringify(state.remote)) return;
    state.remote = next;
    if (here()) paint();
  };
  const load = async () => {
    if (state.remoteBusy) return;
    const next = await invoke("desktop.remoteGet", {}).catch(() => null);
    // An answer from before a click on the switch would turn it back for a moment.
    if (next && !state.remoteBusy) take(next);
  };
  setInterval(() => { if (here()) void load(); }, every);
  document.addEventListener("click", async (e) => {
    if (!e.target.closest?.('[data-act="remote-toggle"]') || state.remoteBusy) return;
    e.preventDefault();
    e.stopPropagation();
    state.remoteBusy = true;
    state.remoteError = "";
    paint();
    try { state.remote = await invoke("desktop.remoteSet", { on: !state.remote?.on }); }
    catch (err) { state.remoteError = L("That did not work: ", "ทำไม่สำเร็จ: ") + String(err?.message || err); }
    state.remoteBusy = false;
    paint();
    document.querySelector('[data-act="remote-toggle"]')?.focus({ preventScroll: true });
  }, true);
  return { load };
}
