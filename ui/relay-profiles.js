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
      <div class="rp-actions">${ok ? "" : button("retry",t("Retry","ลองอีกครั้ง"),r.id)}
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
      "แต่ละ Space ผูกกับรีเลย์ที่สร้างไว้ ช่อง บอร์ด ปัญหา ไฟล์ที่แชร์ และข้อมูลลับจะส่งผ่านรีเลย์นั้นเท่านั้น Century ไม่คัดลอก ส่งต่อ หรือรวมข้อมูลระหว่างรีเลย์ และย้าย Space ข้ามรีเลย์ไม่ได้")}</div>
      <p class="rp-foot">${t("Relay secrets stay on this device. Removing a relay here does not delete its Worker or any data on it.",
      "เก็บรหัสลับไว้ในเครื่องนี้ การนำรีเลย์ออกไม่ลบ Worker หรือข้อมูลบนรีเลย์")}</p>`,
  };
}

export function profileDialog(state, mode, row) {
  const t = language(state), removing = mode === "remove", blocked = removing && row.blocked;
  const title = removing ? (blocked ? t("“"+row.label+"” can’t be removed yet","ยังนำ “"+row.label+"” ออกไม่ได้") : t("Remove relay?","นำรีเลย์ออกหรือไม่")) :
    row ? t("Edit relay","แก้ไขรีเลย์") : t("Add relay","เพิ่มรีเลย์");
  const count = row?.spaces?.length || 0;
  const disconnect = `<button type="button" data-rp="disconnect">${t("Disconnect relay","ตัดการเชื่อมต่อ")}</button>`;
  const warning = blocked ? `<p>${t(count+" Spaces on this device live on this relay. A Space can’t move to another relay, so the relay stays until these Spaces are left on this device.",
    "มี "+count+" Space ใช้รีเลย์นี้อยู่ โปรดออกจาก Space เหล่านี้ก่อน เนื่องจากย้ายข้ามรีเลย์ไม่ได้")}</p>
    ${count ? '<div class="rp-deps">'+row.spaces.map(s=>`<div><b>${esc(s.label)}</b><small>${s.channels} ${t(s.channels===1?"channel":"channels","ช่อง")} · ${s.agents} ${t(s.agents===1?"agent":"agents","เอเจนต์")}</small></div>`).join("")+'</div>' : ""}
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
      ${blocked ? "<small>"+t("Remove unlocks when no Space, room, invite or unsent post depends on this relay.","นำออกได้เมื่อไม่มี Space ห้อง คำเชิญ หรือโพสต์ค้างส่งใช้รีเลย์นี้")+"</small>" : ""}</form>`;
}

// Keep credentials in the transient native dialog. Never put them in drafts, settings or a snapshot.
export async function profileAction(state, button, invoke, paint) {
  const mode = button.dataset.act.slice(8), t = language(state);
  const row = state.relayProfiles?.find(r => r.id === button.dataset.id);
  if (mode !== "add" && !row) return;
  const ref = row ? {id:row.id, generation:row.generation} : {};
  const update = rows => { state.relayProfiles = rows; paint(); };
  if (mode === "retry") return update(await invoke("relay.retry", ref));
  const dialog = document.createElement("dialog");
  dialog.className = "rp-dialog";
  dialog.setAttribute("aria-labelledby", "rp-title");
  dialog.innerHTML = profileDialog(state,mode,row);
  document.body.append(dialog);
  const form = dialog.querySelector("form"), alert = form.querySelector("[role=alert]");
  const output = form.querySelector("output"), found = form.querySelector(".rp-found");
  dialog.onclose = () => { form.reset(); dialog.remove(); button.focus(); };
  dialog.oncancel = e => { if (form.inert) e.preventDefault(); };
  form.oninput = () => { alert.textContent = ""; output.textContent = ""; found.hidden = true; };
  async function run(action) {
    if (form.inert) return;
    const fields = new FormData(form);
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
      else if (mode === "remove") rows = await invoke("relay.remove",ref);
      else if (!row) rows = await invoke("relay.add",{origin,label,secret});
      else if (secret) rows = await invoke("relay.rotate",{...ref,label,secret});
      else rows = await invoke("relay.rename",{...ref,label});
      dialog.close();
      update(rows);
    } catch (err) {
      if (output) output.textContent = "";
      alert.textContent = String(err?.message || err);
    } finally { form.inert = false; }
  }
  form.onsubmit = e => { e.preventDefault(); e.stopPropagation(); void run("save"); };
  form.onclick = e => {
    const action = e.target.closest("[data-rp]")?.dataset.rp;
    if (!action) return;
    e.stopPropagation();
    if (action === "close") dialog.close();
    else void run(action);
  };
  dialog.showModal();
}
