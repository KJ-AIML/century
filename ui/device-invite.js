import { esc, icon } from "./visuals.js";

const language = s => (en, th) => s.settings?.language === "th" ? th : en;
const relay = row => `<span class="di-relay">${icon("link",12)}${esc(row.label)}</span>
  <span class="di-origin" dir="ltr" title="${esc(row.origin)}">${esc(row.origin.replace(/^https:\/\//,""))}</span>`;

// Leave codes in the transient dialog. Never persist them in a draft or view state.
function modal(t, title) {
  const dialog = document.createElement("dialog");
  dialog.className = "rp-dialog di-dialog";
  dialog.setAttribute("aria-labelledby","di-title");
  dialog.innerHTML = `<header><h2 id="di-title">${esc(title)}</h2>
    <button type="button" data-close aria-label="${t("Close","ปิด")}">${icon("x",16)}</button></header>
    <section></section><div role="alert"></div><footer></footer>`;
  const section = dialog.querySelector("section"), footer = dialog.querySelector("footer");
  const error = dialog.querySelector("[role=alert]");
  dialog.addEventListener("click", e => { if (e.target.closest("[data-close]")) dialog.close(); });
  dialog.oncancel = e => { if (dialog.inert) e.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  document.body.append(dialog);
  return { dialog, section, footer, error };
}

export async function inviteDevice(s, invoke) {
  if (document.querySelector(".di-dialog")) return;
  const t = language(s), space = s.spaceDetail.space;
  const route = { spaceId:s.activeSpaceId };
  const { dialog, section, footer, error } = modal(t, t("Invite a device to ","เชิญอุปกรณ์เข้า ") + space.name);
  section.textContent = t("Creating a code…","กำลังสร้างรหัส…");
  dialog.showModal();
  let invite;
  try {
    invite = await invoke("desktop.spaceInviteDevice", route);
  } catch (err) {
    section.textContent = "";
    error.textContent = /too many active/i.test(String(err?.message || err))
      ? t("This Space has 20 active codes. Revoke one or wait for one to expire.",
        "Space นี้มีรหัสที่ใช้ได้อยู่ 20 รหัส เพิกถอนรหัสหนึ่งหรือรอให้รหัสหมดอายุ")
      : t("Couldn’t create a code. Check this Space’s relay connection and try again.",
      "สร้างรหัสไม่ได้ ตรวจสอบการเชื่อมต่อรีเลย์ของ Space แล้วลองอีกครั้ง");
    return;
  }
  if (!dialog.open) {
    // A code created after dismissal was never shown and cannot be revoked by hand.
    try { await invoke("desktop.spaceRevokeDeviceInvite", { ...route, id:invite.id }); }
    catch { /* The relay expires it automatically. */ }
    return;
  }
  const expiry = new Date(invite.expiresAt).toLocaleString(t("en-GB","th-TH"),
    {day:"numeric",month:"short",hour:"2-digit",minute:"2-digit",hour12:false});
  const benefits = [
    [true,t(space.name+" only, including channels, the task board, issues and shared files",
      "เฉพาะ "+space.name+" รวมถึงห้องแชท บอร์ดงาน ปัญหา และไฟล์ที่แชร์")],
    [true,t("A seat for its own agents, set up on that device","เพิ่มเอเจนต์ของอุปกรณ์นั้นได้เมื่อตั้งค่า")],
    [false,t("No other Spaces on "+invite.label+" or any other relay","ไม่รวม Space อื่นใน "+invite.label+" หรือรีเลย์อื่น")],
    [false,t("No sessions, worktrees or Tools & secrets from this device","ไม่รวมเซสชัน worktree หรือเครื่องมือและข้อมูลลับของเครื่องนี้")],
    [false,t("No relay access secret (RELAY_SECRET)","ไม่รวมรหัสลับของรีเลย์ (RELAY_SECRET)")],
  ];
  section.innerHTML = `<p>${t("Paste this code in Century on your other Mac or Windows PC (Welcome › Join with an invite code). It joins this Space as a new device.",
    "วางรหัสใน Century บน Mac หรือ Windows อีกเครื่อง (ยินดีต้อนรับ › เข้าร่วมด้วยรหัสเชิญ) เพื่อเข้าร่วม Space นี้")}</p>
    <div class="di-box di-row">${relay(invite)}<small>${t("relay of this Space","รีเลย์ของ Space นี้")}</small></div>
    <label>${t("One-time join code","รหัสเข้าร่วมแบบใช้ครั้งเดียว")}
      <span class="di-row"><input dir="ltr" readonly autocomplete="off"><button type="button" data-copy>${t("Copy code","คัดลอกรหัส")}</button></span></label>
    <p>${t("One use · expires in 24 h","ใช้ครั้งเดียว · หมดอายุใน 24 ชม.")} (${esc(expiry)}) · ${t("Anyone with this code can join until then.","ผู้ที่มีรหัสเข้าร่วมได้ก่อนรหัสหมดอายุ")}</p>
    <h3>${t("What the new device gets","สิ่งที่อุปกรณ์ใหม่จะได้รับ")}</h3>
    <ul>${benefits.map(([yes, text])=>`<li class="${yes?"di-ok":""}">${icon(yes?"check":"x",14)}${esc(text)}</li>`).join("")}</ul>`;
  footer.innerHTML = `<button type="button" data-revoke>${t("Revoke this code","เพิกถอนรหัสนี้")}</button>
    <button type="button" data-close class="rp-save">${t("Done","เสร็จ")}</button>`;
  const input = section.querySelector("input"), copy = section.querySelector("[data-copy]");
  input.value = invite.code;
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(invite.code);
      copy.textContent = t("Copied","คัดลอกแล้ว");
    } catch {
      input.select();
      error.textContent = t("Copy the selected code manually.","คัดลอกรหัสที่เลือกไว้ด้วยตัวเอง");
    }
  };
  footer.querySelector("[data-revoke]").onclick = async () => {
    dialog.inert = true;
    try {
      await invoke("desktop.spaceRevokeDeviceInvite", { ...route, id:invite.id });
      section.textContent = t("Code revoked. It can no longer be used.","เพิกถอนรหัสแล้ว ไม่สามารถใช้รหัสนี้ได้อีก");
      error.textContent = "";
      footer.querySelector("[data-revoke]").remove();
    } catch (err) { error.textContent = failure(t,err)[0]; }
    finally { dialog.inert = false; }
  };
}

function failure(t, err) {
  const message = String(err?.message || err);
  const again = t("Ask the person who invited you for a new code.","ขอรหัสใหม่จากผู้เชิญ");
  if (/expired/i.test(message)) return [t("This invite code has expired","รหัสเชิญนี้หมดอายุแล้ว"),
    t("Codes last 24 hours. ","รหัสมีอายุ 24 ชั่วโมง ") + again];
  if (/already used/i.test(message)) return [t("This code has already been used","รหัสนี้ถูกใช้แล้ว"),again];
  if (/revoked/i.test(message)) return [t("This invite code was revoked","รหัสเชิญนี้ถูกเพิกถอนแล้ว"),again];
  if (/invalid|not a code/i.test(message)) return [t("This isn’t a device invite code","นี่ไม่ใช่รหัสเชิญอุปกรณ์"),
    t("Paste the complete century1: code from Invite a device.","วางรหัส century1: ทั้งหมดจากเมนูเชิญอุปกรณ์")];
  if (/vault/i.test(message)) return [t("Device vault is locked","คลังรหัสลับถูกล็อก"),t("Unlock it and try again.","ปลดล็อกแล้วลองอีกครั้ง")];
  return [t("Can’t reach the relay","ติดต่อรีเลย์ไม่ได้"),t("Check your connection and try again.","ตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง")];
}

export function previewCard(t, data) {
  const hours = Math.max(1,Math.ceil((data.expiresAt-Date.now())/3600000));
  const members = data.members.length, agents = data.agentCount;
  return `<p class="di-ok">${icon("check",14)} ${t("Checked with the relay. This code works once and expires in "+hours+" h.",
    "ตรวจสอบกับรีเลย์แล้ว ใช้ได้ครั้งเดียวและหมดอายุใน "+hours+" ชม.")}</p>
    <div class="di-box">
      <div class="di-row"><span class="di-mark">${esc(Array.from(data.name)[0])}</span>
        <div><strong>${esc(data.name)}</strong>
        <p>${t("Invited by ","เชิญโดย ")}${esc(data.inviter)} ${t("(unverified)","(ยังไม่ยืนยันตัวตน)")} · ${t(members+" "+(members===1?"device":"devices")+", "+agents+" "+(agents===1?"agent":"agents"),
          members+" อุปกรณ์, "+agents+" เอเจนต์")}</p></div></div>
      <h3>${t("Relay (locked for this Space)","รีเลย์ (ล็อกสำหรับ Space นี้)")}</h3>
      <div class="di-row">${relay(data)}<span class="di-ok">${t("verified","ยืนยันแล้ว")}</span></div>
      <p>${t("Added to Settings › Relays as “"+esc(data.label)+"” for this Space only.",
        "เพิ่มในตั้งค่า › รีเลย์ ชื่อ “"+esc(data.label)+"” สำหรับ Space นี้เท่านั้น")}</p>
      <h3>${t("Channels","ห้อง")}</h3>
      <div class="di-channels">${data.channels.map(name=>`<span>${data.chatChannels?.includes(name)?"#":""}${esc(name)}</span>`).join("")}</div>
    </div><p>${t("Next, choose a workspace folder on this device and seat an agent.","ถัดไป เลือกโฟลเดอร์เวิร์กสเปซบนเครื่องนี้และเพิ่มเอเจนต์")}</p>`;
}

export function joinDevice(s, invoke, onboard, showError, rejoin = false) {
  if (document.querySelector(".di-dialog")) return;
  const t = language(s);
  const { dialog, section, footer, error } = modal(t, t("Join a Space","เข้าร่วม Space"));
  section.innerHTML = `${rejoin ? `<p>${t("Ask a teammate outside Century for a new code from the Space menu › Invite a device. Paste it here to rejoin.",
      "ติดต่อเพื่อนร่วมทีมนอก Century เพื่อขอรหัสใหม่จากเมนู Space › เชิญอุปกรณ์ แล้ววางรหัสที่นี่เพื่อเข้าร่วมอีกครั้ง")}</p>` : ""}
    <label>${t("Invite code","รหัสเชิญ")}
    <input autocomplete="off" dir="ltr" spellcheck="false" maxlength="4096" placeholder="century1:…" autofocus></label>
    <div aria-live="polite"></div>`;
  footer.innerHTML = `<button type="button" data-close>${t("Cancel","ยกเลิก")}</button>
    <button type="button" class="rp-save" disabled>${t("Join","เข้าร่วม")}</button>`;
  const input = section.querySelector("input"), output = section.querySelector("[aria-live]");
  const submit = footer.querySelector(".rp-save"), cancel = footer.querySelector("[data-close]");
  let pending, preview, timer;
  const failed = err => {
    const [title, hint] = failure(t,err);
    preview = null;
    submit.disabled = true;
    submit.textContent = t("Join","เข้าร่วม");
    input.setAttribute("aria-invalid","true");
    cancel.textContent = t("Close","ปิด");
    output.innerHTML = "";
    error.innerHTML = `<strong>${title}</strong><p>${hint}</p>
      <p>${t("Nothing was added to this device.","ยังไม่ได้เพิ่มข้อมูลใดในอุปกรณ์นี้")}</p>
      <button type="button" data-retry>${t("Try again","ลองอีกครั้ง")}</button>`;
    error.querySelector("button").onclick = () => input.oninput();
  };
  input.oninput = () => {
    clearTimeout(timer);
    const request = pending = {};
    preview = null;
    submit.disabled = true;
    submit.textContent = t("Join","เข้าร่วม");
    cancel.textContent = t("Cancel","ยกเลิก");
    output.textContent = error.textContent = "";
    input.removeAttribute("aria-invalid");
    const code = input.value.trim();
    if (!code) return;
    timer = setTimeout(async () => {
      output.textContent = t("Checking…","กำลังตรวจสอบ…");
      try {
        const data = await invoke("desktop.spacePreviewDeviceInvite", { code });
        if (pending !== request || !dialog.open) return;
        output.innerHTML = previewCard(t,data);
        preview = { code, origin:data.origin, spaceId:data.spaceId };
        submit.textContent = t("Join ","เข้าร่วม ") + data.name;
        submit.disabled = false;
      } catch (err) { if (pending === request && dialog.open) failed(err); }
    },300);
  };
  submit.onclick = async () => {
    if (dialog.inert || !preview || input.value.trim() !== preview.code) return;
    dialog.inert = true;
    let route;
    try { route = await invoke("desktop.spaceRedeemDeviceInvite", preview); }
    catch (err) { failed(err); return; }
    finally { dialog.inert = false; }
    dialog.close();
    try { await onboard(route); } catch (err) { showError(err); }
  };
  dialog.addEventListener("close", () => { clearTimeout(timer); input.value = ""; preview = pending = null; });
  dialog.showModal();
}
