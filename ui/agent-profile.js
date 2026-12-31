// Agent profiles (docs/team/2026-12-11-loki-agent-profiles.md): the role badge next to an
// agent's name (chips, @mentions, Members, At the table), the Agent profile card on the session
// page, and the Agent profile dialog: Role, Persona (with templates), Custom instructions, and
// Tools & MCP (servers with env values picked from this device's secrets, Check, tool rules).
// Ops: agent.profile.get / set, agent.templates.list / save / delete, agent.mcp.check.
// Every value goes through esc(); Thai through T(en, th). Secret values never reach this file:
// the profile names the secrets, Rust resolves them at launch.
import { esc, icon } from "./visuals.js";
import { askTemplateDelete, driftNotice } from "./agent-library.js";
import { accountField } from "./agy-accounts.js";
import * as sk from "./skeleton.js";
import { agentFace } from "./faces.js";
import { colabLogin, colabModels, worksOnSection } from "./colab.js";

let TH = false;
const T = (en, th) => (TH ? th : en);
const setLang = (s) => { TH = s?.settings?.language === "th"; };

const isInApp = (x) => x?.runner === "in_app" || (!x?.runner && String(x?.locator || "").includes(" · in Century · "));

/** A small role badge (empty when the agent has no role). */
export function roleBadge(role) {
  const r = String(role || "").trim();
  return r ? `<span class="ap-role" title="${esc(r)}">${esc(r)}</span>` : "";
}

/** What another device shares about an agent (role, persona, instructions) in the Space detail. */
export function sharedAgent(s, id) {
  if (!id) return null;
  for (const d of s?.spaceDetail?.devices || []) {
    const a = (d.agents || []).find((x) => x && x.id === id);
    if (a) return { ...a, deviceName: d.deviceName };
  }
  return null;
}

/** The role shown for a session or member: its own (this device), else what its device shares. */
export function roleOf(s, person) {
  if (!person) return "";
  return String(person.role || sharedAgent(s, person.id)?.role || "");
}

const SUPPORT_WORDS = {
  systemPrompt: ["added to its system prompt", "ใส่ใน system prompt ของมัน"],
  configFile: ["given through its session config file", "ส่งผ่านไฟล์ตั้งค่าของเซสชัน"],
  prompt: ["put before every message Century sends it", "ใส่ไว้หน้าทุกข้อความที่ Century ส่งให้"],
  pointer: ["read with century-board profile when it starts on call", "อ่านด้วย century-board profile ตอนเริ่มรอรับงาน"],
  none: ["shared only; Century does not start this tool", "แชร์อย่างเดียว Century ไม่ได้เปิดเครื่องมือนี้"],
};

/** The Agent profile card on the session page (overview). */
export function agentProfileCard(s, session) {
  setLang(s);
  if (!session || session.mode === "sample") return "";
  const head = (chip) => `<header class="ss-card-h"><h2>${T("Agent profile", "โปรไฟล์เอเจนต์")}</h2>${chip}</header>`;
  if (session.roomPeer) {
    const shared = sharedAgent(s, session.id);
    if (!shared?.role && !shared?.persona) return "";
    return `<section class="ss-card ap-card" aria-label="${esc(T("Agent profile", "โปรไฟล์เอเจนต์"))}">${head(roleBadge(shared.role))}
      <div class="ss-card-b">${shared.persona ? `<p class="ap-card-persona">${esc(shared.persona)}</p>` : ""}
      <p class="ap-card-note">${esc(T(`Set on ${shared.deviceName || "its device"}.`, `ตั้งไว้บน ${shared.deviceName || "เครื่องของมัน"}`))}</p></div></section>`;
  }
  const set = Boolean(session.hasProfile || session.role);
  const billing = `<p class="ap-card-note ap-billing">${icon("key", 12)}${esc(session.customApi ? T("Billing: Custom API","การคิดเงิน: Custom API") : billingWords(session.authKey))}</p>`;
  return `<section class="ss-card ap-card" aria-label="${esc(T("Agent profile", "โปรไฟล์เอเจนต์"))}">${head(roleBadge(session.role))}
    <div class="ss-card-b"><p class="ap-card-note">${esc(set
      ? T("Its role, persona and instructions lead every turn Century gives it.", "บทบาท บุคลิก และคำสั่งของมันจะนำหน้าทุกรอบที่ Century ส่งงานให้")
      : T("Give this agent a role, a persona, its own instructions and MCP servers.", "กำหนดบทบาท บุคลิก คำสั่งเฉพาะ และ MCP server ให้เอเจนต์นี้"))}</p>${billing}
    ${driftNotice(s, session)}<button type="button" class="button compact" data-act="ap-open" data-id="${esc(session.id)}">${icon("pencil", 13)}${esc(set ? T("Edit profile", "แก้โปรไฟล์") : T("Set up profile", "ตั้งโปรไฟล์"))}</button></div></section>`;
}

/** Which billing an agent uses: its CLI's own login, or an API key (named, never shown). */
export function billingWords(authKey) {
  return authKey ? T(`Billing: API key · ${authKey}`, `การคิดเงิน: API key · ${authKey}`) : T("Billing: subscription (the CLI's own login)", "การคิดเงิน: แพ็กเกจที่สมัครไว้ (ล็อกอินของ CLI เอง)");
}

function signInSection(ap, provider, models = "", account = "") {
  const d = ap.draft, vars = ap.data?.support?.apiKey || [];
  if (!vars.length && !["Pi","OpenCode"].includes(provider)) {
    return `<p class="field-note ap-unsupported">${icon("info", 13)}<span>${esc(T(`API key sign-in: not supported by ${provider}. It uses its own login.`, `ล็อกอินด้วย API key: ${provider} ไม่รองรับ ใช้ล็อกอินของมันเอง`))}</span></p>`;
  }
  const keys = ap.data?.secretKeys || [];
  const api = d.authMode === "apiKey", custom = d.authMode === "custom";
  return `<div class="ap-auth" role="radiogroup" aria-label="${esc(T("Sign-in", "การล็อกอิน"))}">
      <label class="ap-check-row"><input type="radio" name="authMode" value="subscription"${api || custom ? "" : " checked"} /><span>${T("Subscription: the CLI's own login", "แพ็กเกจที่สมัครไว้: ล็อกอินของ CLI เอง")}</span></label>
      ${vars.length ? `<label class="ap-check-row"><input type="radio" name="authMode" value="apiKey"${api ? " checked" : ""} /><span>${T("API key from this device's secrets", "API key จากความลับในเครื่องนี้")}</span></label>` : ""}
      <label class="ap-check-row"><input type="radio" name="authMode" value="custom"${custom ? " checked" : ""} /><span>${T("Custom API","Custom API")}</span></label>
    </div>
    ${api || custom ? "" : account}
    ${custom ? models + customApiFields(ap, provider) : ""}
    ${api ? `<label class="field"><span>${T("API key", "API key")}</span><select name="authSecret"><option value="">${T("Choose a secret…", "เลือกความลับ…")}</option>${keys.map((k) => `<option value="${esc(k)}"${d.authSecret === k ? " selected" : ""}>${esc(k)}</option>`).join("")}</select></label>
      ${keys.length ? "" : `<p class="field-note">${T("No secrets on this device for this Space yet. Add the key in Tools & secrets.", "ยังไม่มีความลับของ Space นี้ในเครื่อง เพิ่ม key ได้ที่ เครื่องมือและความลับ")}</p>`}
      <p class="field-note">${esc(T(`Century sets ${vars.join(" and ")} for this agent only, in Century's terminal or its managed run. The key stays on this device.`, `Century ตั้ง ${vars.join(" และ ")} ให้เอเจนต์นี้เท่านั้น ในเทอร์มินัลของ Century หรือ managed run ค่า key อยู่แค่ในเครื่องนี้`))}</p>
      ${provider === "Claude" ? `<p class="field-note ap-warn-note">${icon("alert", 13)}<span>${T("An API key overrides the Claude subscription: this agent's usage is billed to the API account.", "API key จะใช้แทน Claude subscription: การใช้งานของเอเจนต์นี้คิดเงินกับบัญชี API")}</span></p>` : ""}` : ""}
    ${custom ? "" : `<p class="field-note ap-billing">${icon("key", 12)}${esc(billingWords(api ? d.authSecret : ""))}</p>`}`;
}

/** Facts for the At the table agent dialog: role, persona and shared instructions. */
export function agentProfileFacts(s, agent, local) {
  setLang(s);
  const role = roleOf(s, local || agent);
  const shared = sharedAgent(s, agent?.id) || agent || {};
  return (role ? `<dt>${T("Role", "บทบาท")}</dt><dd>${roleBadge(role)}</dd>` : "") +
    (shared.persona ? `<dt>${T("Persona", "บุคลิก")}</dt><dd>${esc(shared.persona)}</dd>` : "") +
    (shared.instructions ? `<dt>${T("Instructions", "คำสั่ง")}</dt><dd class="ap-fact-pre">${esc(shared.instructions)}</dd>` : "");
}

/** The "Agent profile" button for the At the table dialog (this device's agents only). */
export function agentProfileButton(s, local) {
  setLang(s);
  return local ? `<button type="button" class="button" data-act="ap-open" data-id="${esc(local.id)}">${icon("user", 14)}${T("Agent profile", "โปรไฟล์เอเจนต์")}</button>` : "";
}

// ---------------------------------------------------------------- dialog

const splitList = (text) => String(text || "").split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
const lines = (text) => String(text || "").split("\n").map((x) => x.trim()).filter(Boolean);

function templateOptions(ap) {
  const list = ap.templates || [];
  const label = (t) => (TH && t.th ? t.th.name : t.name);
  const built = list.filter((t) => t.builtin), mine = list.filter((t) => !t.builtin);
  const opt = (t) => `<option value="${esc(t.id)}"${ap.draft.template === t.id ? " selected" : ""}>${esc(label(t))}</option>`;
  return `<option value="">${T("Choose a template…", "เลือกเทมเพลต…")}</option>` +
    (built.length ? `<optgroup label="${esc(T("Built in", "มีให้ในตัว"))}">${built.map(opt).join("")}</optgroup>` : "") +
    (mine.length ? `<optgroup label="${esc(T("Saved on this device", "บันทึกในเครื่องนี้"))}">${mine.map(opt).join("")}</optgroup>` : "");
}

function serverRow(ap, sv) {
  const check = ap.checks?.[sv.name] || {};
  const what = sv.transport === "http" ? sv.url : [sv.command, ...(sv.args || [])].join(" ");
  const keys = [...(sv.env || []).map((e) => (e.var && e.var !== e.secret ? `${e.var} ← ${e.secret}` : e.secret)), sv.bearerSecret ? `Bearer ← ${sv.bearerSecret}` : ""].filter(Boolean);
  const missing = keys.length && (ap.data?.missingSecrets || []).some((k) => (sv.env || []).some((e) => e.secret === k) || sv.bearerSecret === k);
  return `<li class="ap-server" data-name="${esc(sv.name)}">
    <span class="ap-server-main"><strong class="mono">${esc(sv.name)}</strong><small class="mono">${esc(what)}</small>
      ${keys.length ? `<small>${icon("key", 11)}${esc(keys.join(", "))}${missing ? ` · <span class="ap-warn">${esc(T("secret missing on this device", "ไม่มีความลับนี้ในเครื่อง"))}</span>` : ""}</small>` : ""}
      ${check.message ? `<small class="ap-check" data-ok="${check.ok ? "true" : "false"}" role="status">${icon(check.ok ? "check" : "alert", 11)}${esc(check.message)}</small>` : ""}</span>
    <span class="ap-server-acts">
      <button type="button" class="button compact" data-act="ap-mcp-check" data-id="${esc(sv.name)}"${check.busy ? " disabled" : ""} title="${esc(T("Saves the profile, then starts the server once to test it", "บันทึกโปรไฟล์ แล้วลองเปิด server หนึ่งครั้ง"))}">${icon("activity", 13)}${check.busy ? T("Checking…", "กำลังตรวจ…") : T("Check", "ตรวจ")}</button>
      <button type="button" class="button compact danger-text" data-act="ap-mcp-remove" data-id="${esc(sv.name)}" aria-label="${esc(T(`Remove ${sv.name}`, `เอา ${sv.name} ออก`))}">${icon("trash", 13)}${T("Remove", "เอาออก")}</button>
    </span></li>`;
}

function addServerForm(ap) {
  const a = ap.add || {};
  const keys = ap.data?.secretKeys || [];
  const http = a.transport === "http";
  const envRows = keys.length
    ? keys.map((k) => {
        const on = (a.env || []).some((e) => e.secret === k);
        const varName = (a.env || []).find((e) => e.secret === k)?.var || "";
        return `<li class="ap-env"><label><input type="checkbox" name="addEnv" value="${esc(k)}"${on ? " checked" : ""} /><span class="mono">${esc(k)}</span></label>
          <input name="addVar:${esc(k)}" class="mono" autocomplete="off" placeholder="${esc(k)}" value="${esc(varName)}" aria-label="${esc(T(`Variable name for ${k}`, `ชื่อตัวแปรของ ${k}`))}" /></li>`;
      }).join("")
    : "";
  const noSecrets = ap.data?.spaceId
    ? T("No secrets on this device for this Space yet. Add them in Tools & secrets.", "ยังไม่มีความลับของ Space นี้ในเครื่อง เพิ่มได้ที่ เครื่องมือและความลับ")
    : T("This project is not in a Space, so there are no device secrets to pick. Servers that need none still work.", "โปรเจกต์นี้ไม่ได้อยู่ใน Space จึงไม่มีความลับให้เลือก server ที่ไม่ต้องใช้ความลับยังใช้ได้");
  return `<fieldset class="ap-add" aria-label="${esc(T("Add an MCP server", "เพิ่ม MCP server"))}">
    <legend>${T("Add an MCP server", "เพิ่ม MCP server")}</legend>
    <div class="ap-add-row">
      <label class="field"><span>${T("Name", "ชื่อ")}</span><input name="addName" class="mono" autocomplete="off" maxlength="40" pattern="[A-Za-z0-9_\\-]+" placeholder="github" value="${esc(a.name || "")}" /></label>
      <label class="field"><span>${T("Runs as", "รันแบบ")}</span><select name="addTransport">
        <option value="stdio"${http ? "" : " selected"}>${T("Command on this device", "คำสั่งบนเครื่องนี้")}</option>
        <option value="http"${http ? " selected" : ""}>${T("Remote URL", "URL ระยะไกล")}</option></select></label>
    </div>
    ${http
      ? `<label class="field"><span>URL</span><input name="addUrl" class="mono" autocomplete="off" placeholder="https://example.com/mcp" value="${esc(a.url || "")}" /></label>
         <label class="field"><span>${T("Bearer token from", "Bearer token จาก")}</span><select name="addBearer"><option value="">${T("None", "ไม่มี")}</option>${keys.map((k) => `<option value="${esc(k)}"${a.bearerSecret === k ? " selected" : ""}>${esc(k)}</option>`).join("")}</select></label>`
      : `<label class="field"><span>${T("Command", "คำสั่ง")}</span><input name="addCommand" class="mono" autocomplete="off" placeholder="npx" value="${esc(a.command || "")}" /></label>
         <label class="field"><span>${T("Arguments, one per line", "อาร์กิวเมนต์ บรรทัดละหนึ่ง")}</span><textarea name="addArgs" class="mono" rows="2" placeholder="-y&#10;@modelcontextprotocol/server-github">${esc((a.args || []).join("\n"))}</textarea></label>
         <div class="field"><span>${T("Environment from this device's secrets", "ตัวแปรจากความลับในเครื่องนี้")}</span>
           ${envRows ? `<ul class="ap-envs" role="list">${envRows}</ul><p class="field-note">${T("Tick a secret to pass it. Rename the variable if the server expects another name.", "ติ๊กความลับที่จะส่ง เปลี่ยนชื่อตัวแปรได้ถ้า server ต้องการชื่ออื่น")}</p>` : `<p class="field-note">${esc(noSecrets)}</p>`}</div>`}
    <div class="ap-add-foot"><button type="button" class="button compact" data-act="ap-mcp-add-cancel">${T("Cancel", "ยกเลิก")}</button>
      <button type="button" class="button compact primary" data-act="ap-mcp-add-confirm">${icon("plus", 13)}${T("Add server", "เพิ่ม server")}</button></div>
  </fieldset>`;
}

function toolsHint(provider) {
  return {
    Claude: "Read, Edit, Bash(git *)",
    Grok: "Bash(git *), Edit",
    Pi: "read, bash, edit",
  }[provider] || "";
}

/** K-7: the profile while it loads. Section labels are blocks too: which sections show depends on the provider. */
function profileSkeleton(label) {
  const hr = '<div class="sk-hr" aria-hidden="true"></div>';
  const mcpRow = (w) => sk.listRow({ title: w, sub: "", meta: 0, trail: sk.row(64) });
  return sk.region(label, `<div class="sk-profile">` +
    sk.listRow({ lead: sk.avatar(32), title: 110, sub: 220, meta: 0 }) + hr +
    sk.line(130) + sk.line(70) + `<div class="sk-pair">${sk.row("100%")}${sk.row(100)}</div>` +
    sk.line(50) + sk.card(34) + sk.line(60) + sk.card(34) + hr +
    sk.line(150) + sk.card(96) + hr + sk.line(100) + mcpRow(160) + mcpRow(120) + hr +
    `<div class="sk-foot">${sk.row(70)}${sk.row(110)}</div></div>`, { tone: "surface" });
}

export function agentProfileDialog(s) {
  setLang(s);
  const ap = s.ap || {};
  const session = (s.data?.sessions || []).find((x) => x.id === ap.sessionId);
  const head = `<div class="modal-head"><h2 id="modal-title">${esc(T("Agent profile", "โปรไฟล์เอเจนต์"))}${session ? " · " + esc(session.name) : ""}</h2>` +
    `<button type="button" class="icon-button" data-act="close-modal" title="${esc(T("Close dialog", "ปิด"))}" aria-label="${esc(T("Close dialog", "ปิด"))}">${icon("x", 16)}</button></div>`;
  const shell = (body) => `<div class="modal-inner ap-dialog" data-dialog="ap-profile">${head}${body}<div id="modal-error" class="form-error" role="alert" hidden></div></div>`;
  if (!session) return shell(`<p class="form-hint">${T("This session is no longer here.", "เซสชันนี้ไม่อยู่แล้ว")}</p>`);
  if (ap.error && !ap.data) return shell(`<p class="sx-error" role="alert">${icon("alert", 13)}<span>${esc(ap.error)}</span></p>`);
  if (!ap.data || !ap.draft) return shell(profileSkeleton(T("Loading the profile…", "กำลังโหลดโปรไฟล์…")));
  const d = ap.draft, data = ap.data, sup = data.support || {};
  const words = SUPPORT_WORDS[sup.instructions] || SUPPORT_WORDS.none;
  const provider = session.provider || "CLI";
  // Agents on a Colab computer sign in there.
  const account = provider === "Agy" && d.agyAccount !== undefined && !(d.computer ?? session.computer)
    ? accountField(ap.accounts, d.agyAccount, { th: TH, saved: data.agyAccount || "", changedFrom: data.agyAccount || "", act: "ap-agy-sign-in" }) : "";
  const live = isInApp(session) && (s.data?.terminalTasks || []).includes("session:" + session.id);
  const relayOld = data.spaceId && s.spaceDetail?.space?.id === data.spaceId && !Number(s.spaceDetail.agentProfiles);
  const chosen = (ap.templates || []).find((t) => t.id === d.template);
  const servers = d.servers || [];
  const mcp = sup.mcp
    ? `<ul class="ap-servers" role="list">${servers.length ? servers.map((sv) => serverRow(ap, sv)).join("") : `<li class="ap-server is-empty">${T("No MCP servers for this agent yet.", "เอเจนต์นี้ยังไม่มี MCP server")}</li>`}</ul>
       ${ap.adding ? addServerForm(ap) : `<button type="button" class="button compact" data-act="ap-mcp-add">${icon("plus", 13)}${T("Add server", "เพิ่ม server")}</button>`}
       ${provider === "Claude" ? `<label class="ap-check-row"><input type="checkbox" name="mcpExclusive"${d.mcpExclusive ? " checked" : ""} /><span>${T("Use only these servers (ignore Claude's other MCP config)", "ใช้เฉพาะ server เหล่านี้ (ไม่ใช้ MCP อื่นของ Claude)")}</span></label>` : ""}
       <p class="field-note">${T("Only this agent gets these servers. Secret values stay on this device: Century writes them to a private file or the agent's environment when it starts.", "เฉพาะเอเจนต์นี้ที่ได้ server เหล่านี้ ค่าความลับอยู่แค่ในเครื่องนี้ Century ใส่ลงไฟล์ส่วนตัวหรือตัวแปรของเอเจนต์ตอนเริ่ม")}</p>`
    : `<p class="field-note ap-unsupported">${icon("info", 13)}<span>${esc(T(`MCP servers: not supported by ${provider}.`, `MCP server: ${provider} ไม่รองรับ`))} ${esc(sup.note || "")}</span></p>`;
  const tools = sup.tools
    ? `<div class="ap-tools">
        <label class="field"><span>${T("Allowed tools", "เครื่องมือที่อนุญาต")}</span><input name="allow" class="mono" autocomplete="off" placeholder="${esc(toolsHint(provider))}" value="${esc((d.allow || []).join(", "))}" /></label>
        <label class="field"><span>${T("Blocked tools", "เครื่องมือที่ห้าม")}</span><input name="deny" class="mono" autocomplete="off" placeholder="WebFetch" value="${esc((d.deny || []).join(", "))}" /></label>
        <p class="field-note">${esc(T(`Comma separated, in ${provider}'s own tool names. Leave empty to keep its usual permissions.`, `คั่นด้วยจุลภาค ใช้ชื่อเครื่องมือของ ${provider} เว้นว่างเพื่อใช้สิทธิ์ตามปกติ`))}</p></div>`
    : "";
  const body = `<form class="form-grid ap-form" data-form="ap-save" data-id="${esc(session.id)}">
    <div class="ap-who">${agentFace(session, "ap-av")}<span><strong>${esc(session.name)}</strong><small>${esc(provider)} · ${esc(T("instructions are " + words[0], "คำสั่งจะ" + words[1]))}</small></span></div>
    ${data.editable === false ? `<p class="sa-block">${icon("info", 13)}<span>${T("This agent's profile is set on its own device.", "โปรไฟล์ของเอเจนต์นี้ตั้งบนเครื่องของมันเอง")}</span></p>` : ""}
    <section class="ap-sec" aria-labelledby="ap-sec-who"><h3 id="ap-sec-who">${T("Role and persona", "บทบาทและบุคลิก")}</h3>
      <div class="ap-template"><label class="field"><span>${T("Template", "เทมเพลต")}</span><select name="template">${templateOptions(ap)}</select></label>
        <button type="button" class="button compact" data-act="ap-template-apply">${T("Use template", "ใช้เทมเพลต")}</button>
        ${chosen && !chosen.builtin ? `<button type="button" class="button compact danger-text" data-act="ap-template-delete" data-id="${esc(chosen.id)}">${icon("trash", 13)}${T("Delete template", "ลบเทมเพลต")}</button>` : ""}</div>
      <label class="field"><span>${T("Role", "บทบาท")}</span><input name="role" maxlength="60" autocomplete="off" placeholder="${esc(T("e.g. Dev review, Sales", "เช่น รีวิวโค้ด, ฝ่ายขาย"))}" value="${esc(d.role || "")}" /></label>
      <label class="field"><span>${T("Persona: tone and how it answers", "บุคลิก: น้ำเสียงและวิธีตอบ")}</span><textarea name="persona" rows="3" maxlength="1200">${esc(d.persona || "")}</textarea></label>
    </section>
    <section class="ap-sec" aria-labelledby="ap-sec-ins"><h3 id="ap-sec-ins">${T("Custom instructions", "คำสั่งเฉพาะ")}</h3>
      <label class="field"><span class="sr-only">${T("Custom instructions", "คำสั่งเฉพาะ")}</span><textarea name="instructions" rows="6" maxlength="8000" placeholder="${esc(T("What this agent should always do, and never do.", "สิ่งที่เอเจนต์นี้ต้องทำเสมอ และห้ามทำ"))}">${esc(d.instructions || "")}</textarea></label>
      <label class="ap-check-row"><input type="checkbox" name="instructionsPrivate"${d.instructionsPrivate ? " checked" : ""} /><span>${T("Keep instructions on this device. Other devices see the role and persona only.", "เก็บคำสั่งไว้ในเครื่องนี้ เครื่องอื่นเห็นแค่บทบาทและบุคลิก")}</span></label>
    </section>
    <section class="ap-sec" aria-labelledby="ap-sec-auth"><h3 id="ap-sec-auth">${T("Sign-in", "การล็อกอิน")}</h3>${signInSection(ap, provider, d.authMode === "custom" ? colabModels(s, session, d.computer) : "", account)}</section>
    <section class="ap-sec" aria-labelledby="ap-sec-mcp"><h3 id="ap-sec-mcp">${T("Tools & MCP", "เครื่องมือและ MCP")}</h3>${mcp}${tools}</section>
    ${worksOnSection(s, session, d.computer)}
    ${autostartSection(data, d, session)}
    <div class="ap-save-template"><label class="field"><span>${T("Save role, persona and instructions as a template", "บันทึกบทบาท บุคลิก และคำสั่งเป็นเทมเพลต")}</span>
      <span class="input-with-button"><input name="templateName" maxlength="60" autocomplete="off" placeholder="${esc(T("Template name", "ชื่อเทมเพลต"))}" value="${esc(d.templateName || "")}" />
      <button type="button" class="button compact" data-act="ap-template-save">${T("Save template", "บันทึกเทมเพลต")}</button></span></label></div>
    <p class="field-note ap-apply">${icon("info", 13)}<span>${account
      ? T("Changes apply from the agent's next turn. The agy CLI account applies when it restarts.", "การเปลี่ยนแปลงมีผลตั้งแต่รอบถัดไปของเอเจนต์ ส่วนบัญชี agy CLI มีผลเมื่อเริ่มใหม่")
      : T("Changes apply from the agent's next turn. MCP servers and tool rules apply when it restarts.", "การเปลี่ยนแปลงมีผลตั้งแต่รอบถัดไปของเอเจนต์ ส่วน MCP server และกฎเครื่องมือมีผลเมื่อเริ่มใหม่")}</span></p>
    ${relayOld ? `<p class="field-note sa-old">${icon("info", 13)}<span>${T("This Cloud Relay does not share roles yet. Other devices see the role after the relay is updated.", "Cloud Relay นี้ยังไม่แชร์บทบาท เครื่องอื่นจะเห็นหลังอัปเดตรีเลย์")}</span></p>` : ""}
    <div class="modal-foot"><button type="button" class="button" data-act="close-modal">${T("Cancel", "ยกเลิก")}</button>
      ${live ? `<button type="button" class="button" data-act="ap-save-restart">${icon("refresh", 14)}${T("Save and restart", "บันทึกและเริ่มใหม่")}</button>` : ""}
      <button type="submit" class="button primary"${data.editable === false ? " disabled" : ""}>${T("Save profile", "บันทึกโปรไฟล์")}</button></div>
  </form>`;
  return shell(body);
}

/** "Start automatically when Century opens": agents Century runs itself (its terminal, managed Codex). */
function autostartSection(data, d, session) {
  if (!data.autostart?.eligible) return "";
  const button = session.mode === "managed" ? T("Restart run", "เริ่มรันใหม่") : T("Run in Century", "รันใน Century");
  const reason = String(data.autostart.reason || "");
  return `<section class="ap-sec" aria-labelledby="ap-sec-start"><h3 id="ap-sec-start">${T("Start", "การเริ่ม")}</h3>
      <label class="ap-check-row"><input type="checkbox" name="autostart"${d.autostart === false ? "" : " checked"} /><span>${T("Start automatically when Century opens", "เริ่มอัตโนมัติเมื่อเปิด Century")}</span></label>
      <p class="field-note">${esc(T(`If it was running when Century quit, Century starts it again the same way once the window is up. Ending it with End agent or Stop run keeps it stopped.`, `ถ้ามันรันอยู่ตอนปิด Century จะเริ่มมันใหม่แบบเดิมเมื่อหน้าต่างเปิดขึ้น ถ้าหยุดด้วย จบเอเจนต์ หรือ หยุดรัน มันจะหยุดอยู่อย่างนั้น`))}</p>
      ${reason ? `<p class="field-note ap-warn-note" role="status">${icon("alert", 13)}<span>${esc(reason)}</span></p>` : ""}
      ${reason ? `<p class="field-note">${esc(T(`Press ${button} on its session to start it now.`, `กด ${button} ที่หน้าเซสชันเพื่อเริ่มตอนนี้`))}</p>` : ""}
    </section>`;
}

/** The draft from a loaded profile. */
export function draftFrom(data) {
  return {
    role: data.role || "", persona: data.persona || "", instructions: data.instructions || "",
    instructionsPrivate: Boolean(data.instructionsPrivate), template: data.template || "",
    allow: [...(data.tools?.allow || [])], deny: [...(data.tools?.deny || [])],
    servers: (data.mcpServers || []).map((x) => ({ ...x })), mcpExclusive: Boolean(data.mcpExclusive), templateName: "",
    authMode: data.auth?.mode || "subscription", authSecret: data.auth?.mode==="apiKey" ? data.auth.secret : "",
    baseUrl: data.auth?.baseUrl || "", customModel: data.auth?.model || "", apiFormat: data.auth?.format || "openai-completions",
    customSecret: data.auth?.mode==="custom" ? data.auth.secret : "",
    ...(data.provider === "Agy" && typeof data.agyAccount === "string" ? { agyAccount: data.agyAccount } : {}),
    ...(data.autostart?.eligible ? { autostart: data.autostart.enabled !== false } : {}),
  };
}

/** Reads the dialog form into the draft (so a repaint keeps what was typed). */
export function readDraft(form, draft) {
  if (!form) return draft;
  const val = (n) => form.elements[n]?.value ?? undefined;
  const out = { ...draft };
  for (const k of ["role", "persona", "instructions", "template", "templateName", "baseUrl", "customModel", "customSecret", "apiFormat", "computer", "agyAccount"]) if (val(k) !== undefined) out[k] = val(k);
  for (const k of ["instructionsPrivate", "mcpExclusive", "autostart"]) if (form.elements[k]) out[k] = form.elements[k].checked;
  const mode = form.querySelector('input[name="authMode"]:checked');
  if (mode) out.authMode = mode.value;
  if (form.elements.authSecret) out.authSecret = form.elements.authSecret.value;
  if (form.elements.allow) out.allow = splitList(val("allow"));
  if (form.elements.deny) out.deny = splitList(val("deny"));
  return out;
}

/** The Add server fields, read from the form. */
export function readAdd(form, add = {}) {
  if (!form?.elements.addName) return add;
  const transport = form.elements.addTransport?.value || "stdio";
  const out = { ...add, name: form.elements.addName.value.trim(), transport };
  if (transport === "http") {
    out.url = (form.elements.addUrl?.value ?? out.url ?? "").trim();
    out.bearerSecret = form.elements.addBearer?.value ?? out.bearerSecret ?? "";
  } else {
    out.command = (form.elements.addCommand?.value ?? out.command ?? "").trim();
    out.args = form.elements.addArgs ? lines(form.elements.addArgs.value) : out.args || [];
    out.env = [...form.querySelectorAll('input[name="addEnv"]:checked')].map((c) => {
      const v = form.elements["addVar:" + c.value]?.value.trim();
      return { var: v || c.value, secret: c.value };
    });
  }
  return out;
}

/** A server row for the profile from the Add fields, or an error message. */
export function serverFromAdd(add, existing = []) {
  const name = String(add.name || "").trim();
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) return { error: T("Name the server with letters, digits, - or _.", "ตั้งชื่อ server ด้วยตัวอักษร ตัวเลข - หรือ _") };
  if (existing.some((x) => x.name === name)) return { error: T(`There is already a server named ${name}.`, `มี server ชื่อ ${name} แล้ว`) };
  if (add.transport === "http") {
    if (!/^https?:\/\/\S+$/.test(String(add.url || ""))) return { error: T("Give the server an http:// or https:// address.", "ใส่ที่อยู่ http:// หรือ https:// ของ server") };
    return { server: { name, transport: "http", url: add.url, bearerSecret: add.bearerSecret || null } };
  }
  if (!String(add.command || "").trim()) return { error: T("Give the command that starts the server, for example npx.", "ใส่คำสั่งที่เปิด server เช่น npx") };
  return { server: { name, transport: "stdio", command: add.command, args: add.args || [], env: add.env || [] } };
}

/** The payload agent.profile.set takes, from the draft. */
export function profilePayload(sessionId, d) {
  return {
    sessionId, role: d.role.trim(), persona: d.persona.trim(), instructions: d.instructions.trim(),
    instructionsPrivate: Boolean(d.instructionsPrivate), template: d.template || "",
    tools: { allow: d.allow || [], deny: d.deny || [] },
    mcpServers: (d.servers || []).map((x) => x.transport === "http"
      ? { name: x.name, transport: "http", url: x.url, bearerSecret: x.bearerSecret || null }
      : { name: x.name, transport: "stdio", command: x.command, args: x.args || [], env: (x.env || []).map((e) => ({ var: e.var, secret: e.secret })) }),
    mcpExclusive: Boolean(d.mcpExclusive),
    auth: d.authMode === "custom" ? { mode:"custom", baseUrl:d.baseUrl, model:d.customModel, secret:d.customSecret || "", format:d.apiFormat } :
      d.authMode === "apiKey" ? { mode: "apiKey", secret: d.authSecret || "" } : { mode: "subscription" },
    ...(typeof d.agyAccount === "string" ? { agyAccount: d.agyAccount } : {}),
    ...(typeof d.autostart === "boolean" ? { autostart: d.autostart } : {}),
  };
}

/** A template's role, persona and instructions in the UI language. */
export function templateText(t, th = TH) {
  const src = th && t.th ? t.th : t;
  return { role: src.role || "", persona: src.persona || "", instructions: src.instructions || "" };
}

// ---------------------------------------------------------------- actions

/** app: { state, invoke, openDialog, closeModal, repaintDialog, announce, refresh, detailError } */
export function installAgentProfile(app) {
  const { state } = app;
  const t = (en, th) => (state.settings?.language === "th" ? th : en);
  const form = () => document.querySelector('#modal form[data-form="ap-save"]');
  const capture = () => {
    const ap = state.ap;
    if (!ap?.draft) return ap;
    ap.draft = readDraft(form(), ap.draft);
    if (ap.adding) ap.add = readAdd(form(), ap.add);
    return ap;
  };
  const repaint = () => { if (state.dialog?.type === "ap-profile") app.repaintDialog(); };
  const showError = (err) => {
    const region = document.getElementById("modal-error");
    const text = app.detailError(err);
    if (region && document.getElementById("modal")?.open) { region.textContent = text; region.hidden = false; }
    else app.announce(text, true);
  };
  const clearError = () => { const r = document.getElementById("modal-error"); if (r) { r.hidden = true; r.textContent = ""; } };

  async function open(sessionId) {
    state.ap = { sessionId, data: null, draft: null, templates: [], checks: {}, adding: false, add: {} };
    app.openDialog({ type: "ap-profile", sessionId });
    try {
      const [data, templates] = await Promise.all([
        app.invoke("agent.profile.get", { sessionId }),
        app.invoke("agent.templates.list", {}).catch(() => []),
        app.colab(),
        (state.data?.sessions || []).find((x) => x.id === sessionId)?.provider === "Agy" ? app.agyAccounts?.() : null,
      ]);
      if (state.ap?.sessionId !== sessionId) return;
      state.ap.data = data;
      state.ap.accounts = state.agyAccounts;
      state.ap.draft = draftFrom(data);
      state.ap.templates = Array.isArray(templates) ? templates : [];
    } catch (err) {
      if (state.ap?.sessionId === sessionId) state.ap.error = app.detailError(err);
    }
    repaint();
  }

  async function save({ restart = false, quiet = false } = {}) {
    const ap = capture();
    if (!ap?.draft) return null;
    const session = (state.data?.sessions || []).find((x) => x.id === ap.sessionId);
    const { computer, templateName } = ap.draft, moves = computer !== undefined && computer !== (session?.computer || "");
    let saved;
    try {
      // A move restarts a running agent itself: once, in the new place, with the new profile.
      saved = await app.invoke("agent.profile.set", { ...profilePayload(ap.sessionId, ap.draft), restart: restart && !moves });
      if (moves && !(await move(ap.sessionId, session.computer, computer))) return null;
    } finally {
      // Shown as it is now, also when only the first half worked.
      if (saved) {
        ap.data = saved;
        ap.draft = { ...draftFrom(saved), templateName, ...(computer === undefined ? {} : { computer }) };
        await app.refresh();
      }
    }
    if (!quiet) app.announce(t(`Saved ${session?.name || "the agent"}'s profile. It applies from the next turn.`, `บันทึกโปรไฟล์ของ ${session?.name || "เอเจนต์"} แล้ว มีผลตั้งแต่รอบถัดไป`));
    return saved;
  }

  /** False when the owner kept it where it is. */
  async function move(sessionId, from, computer) {
    try { await app.invoke("agent.computer.set", { sessionId, computer }); return true; }
    catch (err) {
      const text = app.detailError(err);
      if (!from || !String(err?.message || err).startsWith("Its work on ")) throw err;
      const yes = await app.confirm({ title: t("Move it anyway?", "ย้ายเลยไหม"), body: `${text} ${t("If you move it now, work that is not saved is lost.", "ถ้าย้ายตอนนี้ งานที่ยังไม่เซฟจะหาย")}`, yes: t("Move anyway", "ย้ายเลย"), danger: true });
      if (yes) await app.invoke("agent.computer.set", { sessionId, computer, force: true });
      return yes;
    }
  }

  async function run(control, fn) {
    if (control?.disabled) return;
    if (control) control.disabled = true;
    clearError();
    try { await fn(); } catch (err) { showError(err); } finally { if (control?.isConnected) control.disabled = false; }
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-act]");
    if (!b || !b.dataset.act.startsWith("ap-")) return;
    e.preventDefault();
    e.stopPropagation();
    const act = b.dataset.act, id = b.dataset.id || "";
    const ap = state.ap;
    switch (act) {
      case "ap-open": open(id); return;
      case "ap-api-test": run(b, async () => {
        capture();
        if (!form()?.reportValidity()) return;
        const auth = profilePayload(ap.sessionId, ap.draft).auth;
        b.textContent = t("Testing…","กำลังทดสอบ…");
        try {
          const result = await app.invoke("agent.api.test",{sessionId:ap.sessionId,auth});
          if (state.ap !== ap) return;
          capture();
          ap.apiTest = { login: JSON.stringify(auth), outcome:result.outcome };
          ap.openCodeId = state.data.sessions.find(x=>x.workspaceId===ap.data.workspaceId && x.provider==="OpenCode" && !x.roomPeer && x.mode!=="sample")?.id;
          repaint();
          document.querySelector(".ap-test")?.scrollIntoView({block:"nearest"});
        } finally { b.textContent = t("Test connection","ทดสอบการเชื่อมต่อ"); }
      }); return;
      // The choice is saved first: signing in happens in the terminal, behind this dialog.
      case "ap-agy-sign-in": run(b, async () => {
        const project = (state.data?.sessions || []).find((x) => x.id === ap.sessionId)?.workspaceId;
        if (await save({ quiet: true })) await app.signInAgy(project, id);
      }); return;
      case "ap-use-colab": {
        const login = colabLogin(state, id, state.data.sessions.find((x) => x.id === ap.sessionId)?.provider);
        capture();
        if (login) { Object.assign(ap.draft, login); ap.apiTest = null; repaint(); }
        return;
      }
      case "ap-use-opencode": run(b, async () => {
        if (!ap?.openCodeId) return;
        const {baseUrl,customModel,customSecret} = capture().draft;
        await open(ap.openCodeId);
        if (state.ap?.sessionId!==ap.openCodeId || !state.ap.draft) return;
        Object.assign(state.ap.draft,{authMode:"custom",baseUrl,customModel,customSecret});
        repaint();
        document.querySelector(".ap-custom")?.scrollIntoView({block:"center"});
      }); return;
      case "ap-template-apply": {
        capture();
        const tpl = (ap?.templates || []).find((x) => x.id === ap.draft.template);
        if (!tpl) { showError(t("Choose a template first.", "เลือกเทมเพลตก่อน")); return; }
        Object.assign(ap.draft, templateText(tpl, state.settings?.language === "th"));
        repaint();
        app.announce(t(`Filled in from ${tpl.name}. Save to keep it.`, `ใส่ค่าจาก ${tpl.th?.name || tpl.name} แล้ว กดบันทึกเพื่อเก็บ`));
        return;
      }
      case "ap-template-save": run(b, async () => {
        capture();
        const name = String(ap.draft.templateName || "").trim();
        if (!name) throw new Error(t("Name the template first.", "ตั้งชื่อเทมเพลตก่อน"));
        const saved = await app.invoke("agent.templates.save", { name, role: ap.draft.role, persona: ap.draft.persona, instructions: ap.draft.instructions });
        ap.templates = await app.invoke("agent.templates.list", {});
        ap.draft.template = saved.id;
        ap.draft.templateName = "";
        repaint();
        app.announce(t(`Saved the template ${name} on this device.`, `บันทึกเทมเพลต ${name} ในเครื่องนี้แล้ว`));
      }); return;
      case "ap-template-delete": askTemplateDelete((ap?.templates || []).find((x) => x.id === id), state.data?.sessions, t, b).then((ok) => ok && state.ap === ap && run(b, async () => {
        capture();
        await app.invoke("agent.templates.delete", { id });
        ap.templates = await app.invoke("agent.templates.list", {});
        if (ap.draft.template === id) ap.draft.template = "";
        repaint();
        // The Delete button is gone; stay in the form.
        form()?.elements.template?.focus();
        app.announce(t("Deleted the template.", "ลบเทมเพลตแล้ว"));
      })); return;
      case "ap-mcp-add": capture(); ap.adding = true; ap.add = { transport: "stdio" }; repaint();
        requestAnimationFrame(() => form()?.elements.addName?.focus());
        return;
      case "ap-mcp-add-cancel": capture(); ap.adding = false; ap.add = {}; repaint(); return;
      case "ap-mcp-add-confirm": {
        capture();
        const made = serverFromAdd(ap.add, ap.draft.servers);
        if (made.error) { showError(made.error); return; }
        ap.draft.servers = [...ap.draft.servers, made.server];
        ap.adding = false;
        ap.add = {};
        repaint();
        app.announce(t(`Added ${made.server.name}. Save the profile to keep it.`, `เพิ่ม ${made.server.name} แล้ว กดบันทึกโปรไฟล์เพื่อเก็บ`));
        return;
      }
      case "ap-mcp-remove": capture(); ap.draft.servers = ap.draft.servers.filter((x) => x.name !== id); delete ap.checks[id]; repaint(); return;
      case "ap-mcp-check": run(b, async () => {
        capture();
        ap.checks[id] = { busy: true };
        repaint();
        try {
          await save({ quiet: true });
          const res = await app.invoke("agent.mcp.check", { sessionId: ap.sessionId, name: id });
          ap.checks[id] = { ok: Boolean(res?.ok), message: String(res?.message || "") };
        } catch (err) {
          ap.checks[id] = { ok: false, message: app.detailError(err) };
        }
        repaint();
      }); return;
      case "ap-save-restart": run(b, async () => {
        if (await save({ restart: true })) app.closeModal();
      }); return;
    }
  }, true);

  document.addEventListener("input", e => {
    if (!e.target.closest?.(".ap-custom")) return;
    if (state.ap) state.ap.apiTest=null;
    // A saved selection must never silently follow a changed endpoint.
    if (e.target.name==="baseUrl" && form()?.elements.customSecret) form().elements.customSecret.value="";
    for (const node of document.querySelectorAll(".ap-custom .ap-check,.ap-custom [data-act=ap-use-opencode]")) node.remove();
  });
  document.addEventListener("change", (e) => {
    // Switching Command / URL redraws the Add fields; keep what was typed.
    if (e.target.matches?.('#modal form[data-form="ap-save"] select[name="addTransport"], #modal form[data-form="ap-save"] input[name="authMode"], #modal form[data-form="ap-save"] select[name="authSecret"], #modal form[data-form="ap-save"] select[name="computer"], #modal form[data-form="ap-save"] select[name="agyAccount"]')) { capture(); repaint(); }
  });

  document.addEventListener("submit", (e) => {
    const f = e.target;
    if (f.dataset?.form !== "ap-save") return;
    e.preventDefault();
    e.stopPropagation();
    run(f.querySelector("button[type=submit]"), async () => {
      if (state.ap?.adding) {
        const made = serverFromAdd(readAdd(f, state.ap.add), state.ap.draft.servers);
        if (!made.error) { state.ap.draft = readDraft(f, state.ap.draft); state.ap.draft.servers.push(made.server); state.ap.adding = false; }
      }
      if (await save()) app.closeModal();
    });
  }, true);

  return { open };
}

function customApiFields(ap, provider) {
  const d = ap.draft, keys = ap.data.secretKeys || [];
  const format = {Claude:"Anthropic Messages",Codex:"OpenAI Responses",OpenCode:"OpenAI Chat",Grok:"OpenAI Chat",Agy:"Gemini REST"}[provider];
  const pi = {"openai-completions":"OpenAI Chat","openai-responses":"OpenAI Responses","anthropic-messages":"Anthropic Messages","google-generative-ai":"Gemini REST"};
  const hint = provider === "Pi" ? T("Choose the format your server supports.","เลือกรูปแบบที่เซิร์ฟเวอร์รองรับ") :
    T(provider+" needs a server that supports "+format+".",provider+" ต้องใช้เซิร์ฟเวอร์ที่รองรับ "+format);
  const outcome = ap.apiTest?.login === JSON.stringify(profilePayload(ap.sessionId,d).auth) ? ap.apiTest.outcome : "";
  const responses = {
    ok: T("Connected. The model answered.","เชื่อมต่อได้ โมเดลตอบแล้ว"),
    chat: T("This server returned OpenAI Chat. Codex requires OpenAI Responses. Use OpenCode for Chat.","เซิร์ฟเวอร์ตอบแบบ OpenAI Chat แต่ Codex ต้องใช้ OpenAI Responses ใช้ OpenCode สำหรับ Chat ได้"),
    route: T("Check the address, API format and model. The server could not find that endpoint or model.","ตรวจที่อยู่ รูปแบบ API และชื่อโมเดล เซิร์ฟเวอร์ไม่พบปลายทางหรือโมเดลที่เลือก"),
    format: T("The reply did not match the expected API format. Check the server and model.","คำตอบไม่ตรงรูปแบบ API ที่ต้องใช้ ตรวจเซิร์ฟเวอร์และโมเดล"),
    offline: T("Couldn’t reach the server. Check the address and connection.","ติดต่อเซิร์ฟเวอร์ไม่ได้ ตรวจที่อยู่และการเชื่อมต่อ"),
    refused: T("The server refused access. Check the selected key.","เซิร์ฟเวอร์ปฏิเสธการเข้าถึง ตรวจคีย์ที่เลือก"),
    redirect: T("The server redirected the request. Enter the final address directly.","เซิร์ฟเวอร์ส่งต่อคำขอ ใส่ที่อยู่ปลายทางโดยตรง"),
    limited: T("Too many requests. Try again later.","คำขอมากเกินไป ลองอีกครั้งภายหลัง"),
    unavailable: T("No model answer. Check the server and model name.","โมเดลไม่ตอบ ตรวจเซิร์ฟเวอร์และชื่อโมเดล"),
  };
  return `<div class="ap-custom">
    <label class="field"><span>${T("Server address","ที่อยู่เซิร์ฟเวอร์")}</span><input name="baseUrl" type="url" required maxlength="1024" spellcheck="false" autocomplete="off" placeholder="https://gateway.example.com${["Agy","Claude"].includes(provider) ? "" : "/v1"}" value="${esc(d.baseUrl || "")}" /></label>
    <p class="field-note">${esc(hint)} ${provider==="Agy" ? T("Use a model ID from Agy’s catalog.","ใช้ชื่อโมเดลจากรายการของ Agy") : ""}</p>
    ${provider === "Pi" ? `<label class="field"><span>${T("API format","รูปแบบ API")}</span><select name="apiFormat">${Object.entries(pi).map(([id,label])=>`<option value="${id}"${d.apiFormat===id?" selected":""}>${esc(label)}</option>`).join("")}</select></label>` : ""}
    <div class="ap-tools"><label class="field"><span>${T("Key","คีย์")}</span><select name="customSecret">
      <option value="">${T("No key","ไม่ใช้คีย์")}</option>${keys.map(k=>`<option value="${esc(k)}"${d.customSecret===k?" selected":""}>${esc(k)}</option>`).join("")}
      ${d.customSecret && !keys.includes(d.customSecret) ? `<option selected value="${esc(d.customSecret)}">${T("Key missing","ไม่พบคีย์")}</option>` : ""}</select></label>
      <label class="field"><span>${T("Model","โมเดล")}</span><input name="customModel" required maxlength="160" spellcheck="false" autocomplete="off" value="${esc(d.customModel || "")}" /></label></div>
    <p class="field-note">${T("Use a dedicated key such as GATEWAY_KEY from Tools & secrets. Testing sends the selected key and a short prompt to this server. It may charge for the request.","เลือกคีย์เฉพาะ เช่น GATEWAY_KEY จากเครื่องมือและความลับ การทดสอบส่งคีย์ที่เลือกและข้อความสั้นไปยังเซิร์ฟเวอร์นี้ อาจมีค่าใช้จ่าย")}</p>
    <div class="ap-test"><button type="button" class="button compact" data-act="ap-api-test">${T("Test connection","ทดสอบการเชื่อมต่อ")}</button>
    ${outcome ? `<span class="ap-check" role="status" data-ok="${outcome==="ok"}">${icon(outcome==="ok"?"check":"alert",13)} ${esc(responses[outcome] || responses.unavailable)}</span>` : ""}</div>
    ${provider==="Codex" && (outcome==="chat" || outcome==="route") && ap.openCodeId ? `<p class="field-note">${T("Copy the connection into an OpenCode profile to review it before saving.","คัดลอกการเชื่อมต่อไปตรวจในโปรไฟล์ OpenCode ก่อนบันทึก")}</p><button type="button" class="button compact" data-act="ap-use-opencode">${T("Use with an OpenCode agent","ใช้กับเอเจนต์ OpenCode")}</button>` : ""}
    ${provider==="Grok" ? `<p class="field-note">${T("Grok uses a separate local configuration and history for this agent.","Grok ใช้การตั้งค่าและประวัติแยกสำหรับเอเจนต์นี้")}</p>` : ""}
    <p class="field-note">${T("Applies at the next start in Century. Usage is billed by this server.","มีผลเมื่อเปิดเอเจนต์ครั้งถัดไปใน Century ค่าใช้งานคิดโดยเซิร์ฟเวอร์นี้")}</p>
  </div>`;
}
