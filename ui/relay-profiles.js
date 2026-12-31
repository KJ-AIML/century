import { esc, icon } from "./visuals.js";

const language = state => (en, th) => state.settings?.language === "th" ? th : en;
const button = (act, text, id = "", style = "") =>
  `<button type="button" class="set-btn ${style}" data-act="profile-${act}" data-id="${esc(id)}">${text}</button>`;

export function profilePanel(state) {
  const t = language(state);
  const rows = state.relayProfiles || [];
  const statuses = {
    connected: t("connected", "เชื่อมต่อแล้ว"), unreachable: t("unreachable", "ติดต่อไม่ได้"),
    locked: t("vault locked", "คลังข้อมูลถูกล็อก"), disconnected: t("disconnected", "ตัดการเชื่อมต่อแล้ว"),
  };
  const cards = rows.map(r => {
    const ok = r.state === "connected", spaces = r.spaces || [];
    const detail = [
      spaces.length ? t(spaces.length + (spaces.length === 1 ? " Space" : " Spaces") + (ok ? "" : " paused"), spaces.length + " Space" + (ok ? "" : " หยุดชั่วคราว")) : t("No Spaces yet","ยังไม่มี Space"),
      spaces.map(s => s.label).join(", "),
      r.lastSync && t("last sync ","ซิงก์ล่าสุด ") + new Date(r.lastSync).toLocaleTimeString([], {hour:"2-digit", minute:"2-digit", hour12:false}),
      r.waiting && t(r.waiting + " posts waiting", "รอส่ง " + r.waiting + " โพสต์"),
    ].filter(Boolean).join(" · ");
    return `<div class="rp-row ${ok ? "rp-ok" : "rp-off"}">
      <i></i><div class="rp-data"><div><b>${esc(r.label)}</b><span>${statuses[r.state] || statuses.disconnected}</span></div>
      <code>${esc(r.origin)}</code><small>${esc(detail)}</small></div>
      <div class="rp-actions">${ok ? button("phone",t("Add phone…","เพิ่มมือถือ…"),r.id) : button("retry",t("Retry","ลองอีกครั้ง"),r.id)}
      ${button("edit",t("Edit","แก้ไข"),r.id)}${button("remove",t("Remove","นำออก"),r.id,"is-danger")}</div></div>`;
  }).join("");
  return {
    lead:t("Your private relays on Cloudflare Workers. Each Space lives on exactly one relay, chosen when the Space is created.",
      "รีเลย์ส่วนตัวบน Cloudflare Workers แต่ละ Space ใช้รีเลย์เดียวที่เลือกตอนสร้าง"),
    body:`<div class="rp-head"><span>${t(rows.length + (rows.length === 1 ? " relay" : " relays") + " on this device", "รีเลย์บนอุปกรณ์นี้ " + rows.length + " รายการ")}</span>
      ${button("add",t("Add relay…","เพิ่มรีเลย์…"),"","is-primary")}</div>
      ${cards ? '<div class="rp-list">' + cards + '</div>' : ""}
      <div class="rp-info"><b>${t("Relays never share with each other","รีเลย์ไม่แชร์ข้อมูลระหว่างกัน")}</b>
      ${t("A Space is locked to the relay it was created on. Its channels, board, issues, shared files and secrets travel only through that relay. Century never copies, forwards or merges anything between relays, and a Space cannot be moved to another relay.",
      "แต่ละ Space ผูกกับรีเลย์ที่สร้างไว้ ห้อง บอร์ด Issue ไฟล์ที่แชร์ และข้อมูลลับจะส่งผ่านรีเลย์นั้นเท่านั้น Century ไม่คัดลอก ส่งต่อ หรือรวมข้อมูลระหว่างรีเลย์ และย้าย Space ข้ามรีเลย์ไม่ได้")}</div>
      <p class="rp-foot">${t("Relay secrets stay on this device. Removing a relay here does not delete its Worker or any data on it.",
      "เก็บรหัสลับไว้ในเครื่องนี้ การนำรีเลย์ออกไม่ลบ Worker หรือข้อมูลบนรีเลย์")}</p>`,
  };
}

function dependencyList(row, t) {
  return `<div class="rp-deps">${row.spaces.map(s => `<div><b>${esc(s.label)}</b>
    <small>${s.channels || 0} ${t(s.channels === 1 ? "channel" : "channels","ห้อง")} · ${s.agents || 0} ${t(s.agents === 1 ? "agent" : "agents","เอเจนต์")}</small></div>`).join("")}</div>`;
}

function removeConfirmation(row, t) {
  const n = row.spaces.length, name = esc(row.label);
  return `<header><h2 id="rp-title">${t(`Remove “${name}” and take its Spaces offline?`, `นำ “${name}” ออกและให้ Space ออฟไลน์หรือไม่`)}</h2>
    <button type="button" data-rp="close" aria-label="${t("Close","ปิด")}">${icon("x",14)}</button></header>
    <p>${t((n === 1 ? "This Space lives" : "These "+n+" Spaces live")+" only on this relay. Removing it takes "+(n === 1 ? "it" : "them")+" offline on this device. Spaces can’t move to another relay.",
      `ทั้ง ${n} Space อยู่บนรีเลย์นี้เท่านั้น เมื่อนำรีเลย์ออก Space เหล่านี้จะออฟไลน์บนอุปกรณ์นี้และย้ายไปรีเลย์อื่นไม่ได้`)}</p>
    ${dependencyList(row,t)}
    <p>${t("Channels, cards, files and unsent posts stay on this device.", "ห้อง การ์ด ไฟล์ และโพสต์ที่ยังไม่ได้ส่งยังอยู่ในเครื่องนี้")}</p>
    <div class="rp-info rp-danger"><b>${t("These Spaces will stay offline", "Space เหล่านี้จะยังออฟไลน์อยู่")}</b>
    ${t("Nothing is copied or moved to your other relays. The Worker and its data are not deleted.",
      "ไม่มีการคัดลอกหรือย้ายข้อมูลไปรีเลย์อื่น และไม่มีการลบ Worker หรือข้อมูลบน Worker")}</div>
    <label>${t(`Type ${name} to confirm`, `พิมพ์ ${name} เพื่อยืนยัน`)}
      <input name="confirmRelay" required autocomplete="off" autocapitalize="off" spellcheck="false" /></label>
    <div role="alert"></div>
    <footer><button type="button" data-rp="close">${t("Cancel","ยกเลิก")}</button>
      <button type="submit" class="rp-confirm" disabled>${t("Remove relay and take "+n+(n===1?" Space":" Spaces")+" offline", `นำรีเลย์ออกและให้ ${n} Space ออฟไลน์`)}</button></footer>
    <small>${t("Remove turns on once the relay’s name is typed.","ปุ่มนำออกจะใช้งานได้เมื่อพิมพ์ชื่อรีเลย์ตรงกัน")}</small>`;
}

export function profileDialog(state, mode, row) {
  const t = language(state), removing = mode === "remove", blocked = removing && row.blocked;
  const title = removing ? (blocked ? t("“"+row.label+"” can’t be removed yet","ยังนำ “"+row.label+"” ออกไม่ได้") : t("Remove relay?","นำรีเลย์ออกหรือไม่")) :
    row ? t("Edit relay","แก้ไขรีเลย์") : t("Add relay","เพิ่มรีเลย์");
  const count = row?.spaces?.length || 0;
  const disconnect = `<button type="button" data-rp="disconnect">${t("Disconnect relay","ตัดการเชื่อมต่อ")}</button>`;
  const warning = blocked ? `<p>${t(count+" Spaces on this device live on this relay. A Space can’t move to another relay, so the relay stays until these Spaces are left on this device.",
    "มี "+count+" Space ใช้รีเลย์นี้อยู่ โปรดออกจาก Space เหล่านี้ก่อน เนื่องจากย้ายข้ามรีเลย์ไม่ได้")}</p>
    ${count ? dependencyList(row,t) : ""}
    <p>${t("To leave one, open the Space › Space settings › Leave or delete.","ออกจาก Space ได้ที่ Space › การตั้งค่า Space › ออกหรือลบ")}</p>
    <div class="rp-info"><b>${t("Need it gone for now? Disconnect instead","ต้องการหยุดชั่วคราวใช่ไหม ลองตัดการเชื่อมต่อ")}</b>
    ${t("Disconnect pauses this relay only. Its "+count+(count===1 ? " Space shows as offline and its" : " Spaces show as offline and their")+" unsent posts wait on this device. Your other relays keep working, and nothing is moved or copied to them.",
    "หยุดเฉพาะรีเลย์นี้ "+count+" Space จะแสดงว่าออฟไลน์และโพสต์จะรอในเครื่อง รีเลย์อื่นยังทำงานต่อโดยไม่ย้ายหรือคัดลอกข้อมูลไปที่อื่น")}</div>` : "";
  return `<form><header><h2 id="rp-title">${esc(title)}</h2><button type="button" data-rp="close" aria-label="${t("Close","ปิด")}">${icon("x",14)}</button></header>
    ${removing ? warning || `<p>${esc(row.label)} · ${esc(row.origin)}</p><p>${t("Only the local profile and saved secret will be removed.","นำออกเฉพาะโปรไฟล์และรหัสลับในเครื่อง")}</p>` :
    `<p>${row ? t("The relay URL is fixed. Leave the secret blank to keep it.","เปลี่ยน URL ไม่ได้ เว้นรหัสลับว่างเพื่อใช้ค่าเดิม") :
      t("Deploy the relay/ folder to Cloudflare Workers, then paste its Worker URL and RELAY_SECRET.","นำโฟลเดอร์ relay/ ไปติดตั้งบน Cloudflare Workers แล้ววาง URL และ RELAY_SECRET")}</p>
    <label>${t("Name","ชื่อ")}<input name="label" required maxlength="80" autocomplete="off" value="${esc(row?.label || "")}"></label>
    <small>${t("Shown on each Space’s relay badge. Only on this device.","แสดงในป้ายรีเลย์ของแต่ละ Space เฉพาะอุปกรณ์นี้")}</small>
    <label>${t("Relay URL","URL รีเลย์")}<input type="url" name="origin" required spellcheck="false" autocomplete="off" ${row ? "readonly" : ""} value="${esc(row?.origin || "")}"></label>
    <label>${t("Relay access secret","รหัสลับสำหรับเข้าถึงรีเลย์")}<input type="password" name="secret" maxlength="1200" autocomplete="new-password" ${row ? "" : "required"}></label>
    <div class="rp-check"><button type="button" data-rp="test">${t("Test","ทดสอบ")}</button><output></output></div>
    <div class="rp-found" hidden></div>
    <p class="rp-lock">${icon("link",13)} ${t("Spaces on this relay never share anything with your other relays.","Space ในรีเลย์นี้ไม่แชร์ข้อมูลกับรีเลย์อื่น")}</p>`}
    <div role="alert"></div><footer><button type="button" data-rp="close">${blocked ? t("Close","ปิด") : t("Cancel","ยกเลิก")}</button>
      ${blocked || (!removing && row && row.state !== "disconnected") ? disconnect : ""}
      <button class="rp-save" ${blocked ? "disabled" : ""}>${removing ? t("Remove relay","นำรีเลย์ออก") : row ? t("Save","บันทึก") : t("Add relay","เพิ่มรีเลย์")}</button></footer>
      ${blocked ? "<small>"+t("Remove unlocks when no Space, room, invite or unsent post depends on this relay.","นำออกได้เมื่อไม่มี Space ห้อง คำเชิญ หรือโพสต์ค้างส่งใช้รีเลย์นี้")+"</small>" : ""}
      ${blocked && count ? `<button type="button" class="rp-remove-link" data-rp="review-removal">${t("Remove and take these Spaces offline…","นำรีเลย์ออกและให้ Space เหล่านี้ออฟไลน์…")}</button>` : ""}</form>`;
}

const CODE_SECONDS = 60;

/** Signs a phone in: a warning, then the QR code for a minute. The code is the relay's secret, so it
 *  lives in this dialog only and goes when the time is up, the dialog closes or the window is hidden. */
export function phoneDialog(state, row, code, note = "") {
  const t = language(state);
  const head = `<header><h2 id="rp-title">${t("Add a phone to ","เพิ่มมือถือเข้า ")}${esc(row.label)}</h2><button type="button" data-rp="close" aria-label="${t("Close","ปิด")}">${icon("x",14)}</button></header>`;
  if (!code) return `<form>${head}<p>${note || t("Scan a QR code in the Century phone app instead of typing the URL and secret.","สแกน QR จากแอป Century บนมือถือ ไม่ต้องพิมพ์ URL และรหัสลับเอง")}</p>
    <div class="rp-info rp-warn"><b>${t("This QR code holds the relay’s secret","QR นี้มีรหัสลับของรีเลย์อยู่")}</b>
    ${t("Anyone who scans or photographs it can open every Space on this relay, and control computers that accept orders. Show it when nobody else can see your screen and you are not sharing it.",
      "ใครสแกนหรือถ่ายรูปไว้จะเข้าได้ทุก Space ในรีเลย์นี้ และสั่งเครื่องที่เปิดรับคำสั่งได้ เปิดเมื่อไม่มีคนอื่นเห็นจอ และไม่ได้แชร์หน้าจออยู่")}</div>
    <div role="alert"></div><footer><button type="button" data-rp="close">${t("Cancel","ยกเลิก")}</button>
      <button class="rp-save">${t("Show QR code","แสดง QR")}</button></footer></form>`;
  const n = Number(code.size) + 8, steps = [t("Open Century on your phone","เปิด Century บนมือถือ"), t("Tap “Scan QR from computer”","แตะ “สแกน QR จากคอม”"), t("Point it at this screen","ส่องมาที่จอนี้")];
  return `<form>${head}<div class="rp-code">
    <svg viewBox="-4 -4 ${n} ${n}" role="img" aria-label="${t("QR code","QR code")}" shape-rendering="crispEdges"><path d="${esc(code.path)}"/></svg>
    <div><ol>${steps.map(s => `<li>${s}</li>`).join("")}</ol><p data-rp-left>${codeLeft(t,CODE_SECONDS)}</p></div></div>
    <p>${t("To control agents from the phone too, turn on “Let my phone and other computers control this one” on this page.",
      "อยากสั่งเอเจนต์จากมือถือด้วย ให้เปิด “ให้มือถือและเครื่องอื่นของฉันสั่งเครื่องนี้” ในหน้านี้")}</p>
    <footer><button type="button" class="rp-save" data-rp="close">${t("Done","เสร็จแล้ว")}</button></footer></form>`;
}
const codeLeft = (t, n) => t(`Hides in ${n} ${n === 1 ? "second" : "seconds"}`, `ซ่อนเองใน ${n} วินาที`);

function addPhone(state, button, row, invoke) {
  const t = language(state), dialog = document.createElement("dialog");
  dialog.className = "rp-dialog";
  dialog.setAttribute("aria-labelledby", "rp-title");
  let timer = 0;
  const hide = () => { clearInterval(timer); timer = 0; };
  const start = note => { hide(); dialog.innerHTML = phoneDialog(state,row,null,note); dialog.querySelector(".rp-save").focus(); };
  const away = () => { if (document.hidden && timer) start(t("The QR code is hidden. Show it again when you are ready.","ซ่อน QR แล้ว แสดงใหม่ได้เมื่อพร้อม")); };
  document.addEventListener("visibilitychange", away);
  dialog.onclose = () => { hide(); document.removeEventListener("visibilitychange", away); dialog.remove(); button.focus(); };
  dialog.onclick = e => { if (e.target.closest("[data-rp=close]")) { e.stopPropagation(); dialog.close(); } };
  dialog.onsubmit = async e => {
    e.preventDefault(); e.stopPropagation();
    const form = dialog.querySelector("form");
    if (form.inert || timer) return;
    form.inert = true;
    try {
      const code = await invoke("relay.phoneCode",{id:row.id,generation:row.generation});
      if (!dialog.open) return;
      if (document.hidden) return start();
      dialog.innerHTML = phoneDialog(state,row,code);
      dialog.querySelector(".rp-save").focus();
      const until = Date.now() + CODE_SECONDS * 1000;
      timer = setInterval(() => {
        const left = Math.ceil((until - Date.now()) / 1000);
        if (left > 0) dialog.querySelector("[data-rp-left]").textContent = codeLeft(t,left);
        else start(t("The QR code is hidden. Show it again when you are ready.","ซ่อน QR แล้ว แสดงใหม่ได้เมื่อพร้อม"));
      }, 1000);
    } catch (err) {
      form.inert = false;
      form.querySelector("[role=alert]").textContent = String(err?.message || err);
    }
  };
  document.body.append(dialog);
  start();
  dialog.showModal();
}

// Keep credentials in the transient native dialog. Never put them in drafts, settings or a snapshot.
export async function profileAction(state, button, invoke, paint) {
  const mode = button.dataset.act.slice(8), t = language(state);
  const row = state.relayProfiles?.find(r => r.id === button.dataset.id);
  if (mode !== "add" && !row) return;
  const ref = row ? {id:row.id, generation:row.generation} : {};
  const update = rows => { state.relayProfiles = rows; paint(); };
  if (mode === "retry") return update(await invoke("relay.retry", ref));
  if (mode === "phone") return addPhone(state, button, row, invoke);
  const dialog = document.createElement("dialog");
  dialog.className = "rp-dialog";
  dialog.setAttribute("aria-labelledby", "rp-title");
  dialog.innerHTML = profileDialog(state,mode,row);
  document.body.append(dialog);
  const form = dialog.querySelector("form");
  let alert = form.querySelector("[role=alert]"), confirming = false;
  const output = form.querySelector("output"), found = form.querySelector(".rp-found");
  dialog.onclose = () => { form.reset(); dialog.remove(); button.focus(); };
  dialog.oncancel = e => { if (form.inert) e.preventDefault(); };
  form.oninput = () => {
    alert.textContent = "";
    if (confirming) form.querySelector(".rp-confirm").disabled = form.elements.confirmRelay.value !== row.label;
    else if (output) { output.textContent = ""; found.hidden = true; }
  };
  async function run(action) {
    if (form.inert) return;
    const fields = new FormData(form);
    if (mode === "remove" && row.blocked && action === "save" &&
        (!confirming || fields.get("confirmRelay") !== row.label)) return;
    const secret = fields.get("secret"), label = fields.get("label"), origin = fields.get("origin");
    alert.textContent = "";
    form.inert = true;
    try {
      if (action === "test") {
        output.textContent = t("Testing…","กำลังทดสอบ…");
        found.hidden = true;
        if (!secret && row) {
          const rows = await invoke("relay.retry",ref);
          update(rows);
          dialog.close();
          return;
        }
        const res = await invoke("relay.test",{origin,secret});
        output.textContent = t("Connected · secret accepted · "+res.count+(res.count===1?" Space":" Spaces")+" on this relay","เชื่อมต่อแล้ว · รหัสถูกต้อง · "+res.count+" Space");
        found.textContent = t("Found on this relay: ","พบบนรีเลย์นี้: ")+res.names.join(", ");
        const hint = document.createElement("div");
        hint.textContent = t((res.count===1 ? "It appears" : "They appear")+" in the Space list after you add the relay. Wrong secret shows: “Relay refused the secret (401).”",
          "หลังเพิ่มรีเลย์แล้วจะแสดงในรายการ Space หากรหัสไม่ถูกต้องจะแสดงข้อความปฏิเสธ (401)");
        found.append(hint);
        found.hidden = !res.names.length;
        return;
      }
      let rows;
      if (action === "disconnect") rows = await invoke("relay.disconnect",ref);
      else if (mode === "remove") rows = await invoke("relay.remove", confirming ? { ...ref, force: true } : ref);
      else if (!row) rows = await invoke("relay.add",{origin,label,secret});
      else if (secret) rows = await invoke("relay.rotate",{...ref,label,secret});
      else rows = await invoke("relay.rename",{...ref,label});
      if (confirming) state.removedRelays = [...(state.removedRelays || []), { ...row, state: "removed" }];
      dialog.close();
      update(rows);
    } catch (err) {
      if (output) output.textContent = "";
      const message = String(err?.message || err);
      alert.textContent = message;
      // A refused vault keeps the old key and raises the generation by two (pause, resume). Save
      // must work again after unlocking. Any other step is a change made elsewhere and stops here.
      if (row && /vault/i.test(message)) {
        const rows = await invoke("relay.list",{}).catch(() => null);
        const now = rows?.find(r => r.id === row.id);
        if (now?.generation === ref.generation + 2) { state.relayProfiles = rows; ref.generation = now.generation; }
      }
    } finally { form.inert = false; }
  }
  form.onsubmit = e => { e.preventDefault(); e.stopPropagation(); void run("save"); };
  form.onclick = e => {
    const action = e.target.closest("[data-rp]")?.dataset.rp;
    if (!action) return;
    e.stopPropagation();
    if (action === "close") dialog.close();
    else if (action === "review-removal" && mode === "remove" && row.blocked && row.spaces?.length) {
      confirming = true;
      form.innerHTML = removeConfirmation(row, t);
      alert = form.querySelector("[role=alert]");
      form.elements.confirmRelay.focus();
    }
    else void run(action);
  };
  dialog.showModal();
}
