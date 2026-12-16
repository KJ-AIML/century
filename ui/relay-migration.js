import { esc, icon } from "./visuals.js";

const language = s => (en, th) => s.settings?.language === "th" ? th : en;

export function heldSpace(s, id = s.activeSpaceId) {
  return s.relayMigration?.spaces?.find(row => row.spaceId === id);
}

export function localDetail(s, held) {
  const local = s.data.localSpaces || {};
  const localChannels = (local.channels || []).filter(ch => ch.spaceId === held.spaceId);
  const channels = localChannels.map(ch => {
    const task = s.data.tasks?.find(t => t.id === ch.localTaskId);
    const name = task?.title?.split(" · ")[0].replace(/^#/, "") || ch.channelId;
    return { id: ch.channelId, name, kind: ch.kind || "chat" };
  });
  return { space:{id:held.spaceId, name:held.name}, channels, localChannels,
    local: local.spaces?.find(sp => sp.spaceId === held.spaceId), devices:[], offline:true };
}

export function pendingSpaces(s) {
  return (s.relayMigration?.spaces || []).filter(row => row.state === "needs_confirm");
}

export function migrationForm(s, rows = pendingSpaces(s)) {
  const t = language(s), n = rows.length;
  return `<form><header><h2 id="rp-title">${t("Confirm where these Spaces live","ยืนยันรีเลย์ของแต่ละ Space")}</h2>
    <button type="button" data-later aria-label="${t("Close","ปิด")}">${icon("x",14)}</button></header>
    <p>${t("Century now keeps each Space on one named relay. We couldn’t confirm the relay for "+
      (n === 1 ? "this Space. It stays" : "these "+n+" Spaces. They stay")+" offline until you choose. Nothing is sent to any relay until you confirm.",
      `ตอนนี้แต่ละ Space จะผูกกับรีเลย์เดียว เรายังยืนยันรีเลย์ของ ${n} Space นี้ไม่ได้ จึงให้ออฟไลน์ไว้ก่อน จะไม่ส่งข้อมูลไปยังรีเลย์ใดจนกว่าคุณจะยืนยัน`)}</p>
    <div class="rm-rows">${rows.map((row,i) => {
      const c = row.channels || 0, a = row.agents || 0;
      const options = (s.relayProfiles || []).filter(r => row.candidateRelayIds?.includes(r.id));
      return `<label><span><strong>${esc(row.name)}</strong>
        <small>${c} ${t(c === 1 ? "channel" : "channels","ห้อง")} · ${a} ${t(a === 1 ? "agent" : "agents","เอเจนต์")} · ${t("offline","ออฟไลน์")}</small></span>
        <span class="ap-select-wrap"><select class="ap-select" name="space-${i}"><option value="">${t("Keep offline for now","ออฟไลน์ไว้ก่อน")}</option>
        ${options.map(r => `<option value="${esc(r.id)}" title="${esc(r.origin)}">${esc(r.label)} · ${esc(r.origin.replace(/^https?:\/\//,""))}</option>`).join("")}</select>${icon("down",12)}</span></label>`;
    }).join("")}</div>
    <p>${t("Pick the relay each Space was created on. If you’re unsure, keep it offline. Local work stays on this device.",
      "เลือกรีเลย์ที่ใช้สร้างแต่ละ Space หากไม่แน่ใจให้ออฟไลน์ไว้ก่อน งานในเครื่องจะยังอยู่บนอุปกรณ์นี้")}</p>
    <div class="rp-info"><b>${t(n === 2 ? "Why these two?" : "Why do I need to choose?", "ทำไมต้องเลือกรีเลย์")}</b>
      ${t("Century couldn’t match these Spaces to a saved relay. The relay’s web address may have changed since they were created, so Century won’t try any address on its own.",
      "Century จับคู่ Space กับรีเลย์ที่บันทึกไว้ไม่ได้ ที่อยู่ของรีเลย์อาจเปลี่ยนไปหลังจากสร้าง Space จึงไม่ลองเชื่อมต่อกับที่อยู่ใดเอง")}</div>
    <div role="alert"></div><footer><button type="button" data-later>${t("Later","ไว้ทีหลัง")}</button>
      <button type="submit" class="rp-save" disabled>${t("Confirm relays","ยืนยันรีเลย์")}</button></footer>
    <small>${t("Later keeps these Spaces offline. Century asks again the next time it starts.",
      "หากเลือกไว้ทีหลัง Space จะยังออฟไลน์ และ Century จะถามอีกครั้งเมื่อเปิดแอปครั้งถัดไป")}</small></form>`;
}

export function showMigration(s, invoke, refresh) {
  const rows = pendingSpaces(s);
  if (!rows.length || document.querySelector(".rm-dialog")) return;
  const dialog = document.createElement("dialog");
  dialog.className = "rp-dialog rm-dialog";
  dialog.setAttribute("aria-labelledby","rp-title");
  dialog.innerHTML = migrationForm(s,rows);
  document.body.append(dialog);
  const form = dialog.querySelector("form"), submit = form.querySelector(".rp-save");
  const choices = () => rows.map((row,i) => ({spaceId:row.spaceId,relayId:form.elements["space-"+i].value}))
    .filter(item => item.relayId);
  form.onchange = () => { submit.disabled = !choices().length; };
  form.onclick = e => { if (e.target.closest("[data-later]")) dialog.close(); };
  dialog.oncancel = e => { if (form.inert) e.preventDefault(); };
  dialog.onclose = () => dialog.remove();
  form.onsubmit = async e => {
    e.preventDefault();
    e.stopPropagation();
    if (form.inert || submit.disabled) return;
    form.inert = true;
    try {
      for (const item of choices()) {
        if (!heldSpace(s,item.spaceId)) continue;
        s.relayMigration = await invoke("relay.confirmSpace",item);
      }
      await refresh();
      dialog.close();
    } catch (err) {
      form.querySelector("[role=alert]").textContent = String(err?.message || err);
      rows.forEach((row,i) => { if (!heldSpace(s,row.spaceId)) form.elements["space-"+i].disabled = true; });
    } finally { form.inert = false; }
  };
  dialog.showModal();
}

export function attentionBanner(s, row) {
  const t = language(s);
  const btn = (act, text) => `<button type="button" class="button compact" data-act="${act}" data-id="relay">${text}</button>`;
  const settings = btn("settings-page",t("Open relay settings","เปิดการตั้งค่ารีเลย์"));
  const [why,action] = row.state === "needs_confirm" ?
    [t("Confirm the relay this Space was created on.","ยืนยันรีเลย์ที่ใช้สร้าง Space นี้"), btn("migration-choose",t("Confirm relays","ยืนยันรีเลย์"))] :
    row.reason === "locked_vault" ?
    [t("The relay saved for this Space can’t be unlocked because the system keychain is locked.","เปิดใช้รีเลย์ที่บันทึกไว้ไม่ได้เพราะพวงกุญแจของระบบถูกล็อก"),
      btn("migration-unlock",t("Unlock keychain","ปลดล็อกพวงกุญแจ"))+settings] :
    row.reason === "missing_config" ?
    [t("The relay settings for this Space are missing.","ไม่พบการตั้งค่ารีเลย์ของ Space นี้"),btn("profile-add",t("Add relay","เพิ่มรีเลย์"))] :
    [t("Invitations for this Space point to different relays.","คำเชิญของ Space นี้ชี้ไปยังรีเลย์ต่างกัน"),settings];
  return `<div class="sr-banner" role="status"><i></i><div>
    <strong>${t("This Space is offline. Its relay needs attention","Space นี้ออฟไลน์ โปรดตรวจสอบรีเลย์")}</strong>
    ${why} ${t("Unsent posts wait on this device. Nothing is sent anywhere else.","โพสต์ที่ยังไม่ได้ส่งจะรออยู่ในเครื่องนี้ ไม่มีการส่งไปที่อื่น")}</div>${action}</div>`;
}
