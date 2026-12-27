// Agent library (Batch 1 S4, designs/batch-1/agent-library): Settings › Agent library (your
// templates and the built-in ones), Save as template… from a session, Apply to a running
// session (a before → after diff, Add to mine or Replace, next turn or Save and restart), New
// session › Start from, and the drift notice when a session's template changed after it took it.
// Templates hold the full setup (role, persona, instructions, provider, model, effort, MCP
// servers and tool rules by name) and are saved on this device only. Secrets and sign-in never
// go in a template. Ops: agent.templates.list / save / delete / apply / keep, agent.profile.get.
// The pure parts take no DOM so tests/agent-library.mjs runs them in Node. Every value goes
// through esc(); labels through L() (Thai below, missing keys stay English).
import { esc, icon } from "./visuals.js";
import { stamp } from "./dates.js";
import * as sk from "./skeleton.js";

let TH = false;
const setLang = (s) => { TH = s?.settings?.language === "th"; };
const DICT = {
  "Agent library": "คลังเอเจนต์", "New template": "เทมเพลตใหม่", "Your templates": "เทมเพลตของคุณ", "Built in": "มีให้ในตัว",
  "Yours": "ของคุณ", "New session": "เซสชันใหม่", "Apply to…": "ใช้กับ…", "Duplicate": "ทำสำเนา", "Edit": "แก้ไข", "Delete": "ลบ",
  "not used": "ยังไม่มีใครใช้", "Any provider": "ทุกผู้ให้บริการ", "model: session default": "โมเดล: ตามเซสชัน", "no MCP": "ไม่มี MCP",
  "No templates of your own yet": "ยังไม่มีเทมเพลตของคุณ", "Loading the library…": "กำลังโหลดคลัง…", "Cancel": "ยกเลิก",
  "Name the template (up to 60 characters).": "ตั้งชื่อเทมเพลต (ไม่เกิน 60 ตัวอักษร)", "Template name": "ชื่อเทมเพลต", "Include": "รวม", "Role and persona": "บทบาทและบุคลิก", "Custom instructions": "คำสั่งเฉพาะ",
  "Provider, model and effort": "ผู้ให้บริการ โมเดล และระดับการคิด", "MCP servers and tool rules": "MCP server และกฎเครื่องมือ",
  "Secrets and sign-in": "ความลับและการล็อกอิน", "never saved in a template": "ไม่บันทึกในเทมเพลตเลย", "Save template": "บันทึกเทมเพลต",
  "To session": "กับเซสชัน", "What changes": "สิ่งที่เปลี่ยน", "Role": "บทบาท", "Persona": "บุคลิก", "Instructions": "คำสั่ง",
  "Model · effort": "โมเดล · ระดับการคิด", "MCP servers": "MCP server", "none": "ไม่มี", "unchanged": "ไม่เปลี่ยน", "Add to mine": "เพิ่มต่อของเดิม",
  "Replace": "แทนที่", "When": "เมื่อไร", "Apply from next turn": "ใช้ตั้งแต่รอบถัดไป", "Save and restart": "บันทึกและเริ่มใหม่",
  "Start from": "เริ่มจาก", "Blank — set everything yourself": "ว่าง — ตั้งเองทั้งหมด", "from template": "จากเทมเพลต",
  "Keep mine": "ใช้ของฉันต่อ", "Review and apply update": "ดูและใช้ฉบับใหม่", "Save as template…": "บันทึกเป็นเทมเพลต…",
  "session default": "ตามเซสชัน", "Provider": "ผู้ให้บริการ", "Model": "โมเดล", "Effort": "ระดับการคิด", "Name": "ชื่อ",
  "Loading the session's profile…": "กำลังโหลดโปรไฟล์ของเซสชัน…", "No session to apply it to.": "ยังไม่มีเซสชันให้ใช้",
  "Built-in templates stay as they are.": "เทมเพลตในตัวแก้ไม่ได้", "Delete template": "ลบเทมเพลต", "Edit template": "แก้เทมเพลต",
};
const L = (en) => (TH && DICT[en]) || en;
const T = (en, th) => (TH ? th : en);

export const PROVIDERS = ["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok"];
const NAME_LIMIT = 60;

// ---------------------------------------------------------------- pure helpers

/** A template's words in the UI language (built-ins carry Thai). */
export function words(t, th = TH) {
  const src = th && t?.th ? t.th : t || {};
  return { name: src.name || t?.name || "", role: src.role || "", persona: src.persona || "", instructions: src.instructions || "" };
}

/** "RR" for Rust reviewer, "PM" for PM. */
export function initials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length > 1) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || "?").slice(0, 2).toUpperCase();
}

export const lineCount = (text) => String(text || "").split("\n").filter((x) => x.trim()).length;
const clip = (text, n) => { const t = String(text || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };
const firstSentence = (text) => clip(String(text || "").split(/(?<=[.!?。])\s/)[0], 90);

/** Sessions that use a template (the snapshot carries each session's template id). */
export const usageCount = (sessions, id) => (sessions || []).filter((x) => x.template === id && !x.roomPeer).length;

/** "Codex · gpt-6.3-astra · effort high · MCP: github" or "Any provider · model: session default · no MCP". */
export function setupLine(t) {
  const mcp = (t.mcpServers || []).map((x) => x.name);
  return [t.provider || L("Any provider"), t.model || L("model: session default"), t.effort ? T("effort " + t.effort, "ระดับการคิด " + t.effort) : "",
    mcp.length ? "MCP: " + mcp.join(", ") : L("no MCP")].filter(Boolean).join(" · ");
}

/** The New session name from a template: "Rust-reviewer", then "Rust-reviewer-2", … */
export function uniqueName(base, sessions = []) {
  const stem = String(base || "Agent").trim().replace(/\s+/g, "-").replace(/[^\p{L}\p{N}_.-]/gu, "").slice(0, 80) || "Agent";
  const taken = new Set((sessions || []).map((x) => String(x.name || "").toLowerCase()));
  if (!taken.has(stem.toLowerCase())) return stem;
  for (let n = 2; ; n++) if (!taken.has((stem + "-" + n).toLowerCase())) return stem + "-" + n;
}

/** Name checks before Save (the backend's words, agent_profiles.rs). */
export function nameCheck(name, templates = []) {
  const n = String(name || "").trim();
  if (!n || n.length > NAME_LIMIT) return { error: L("Name the template (up to 60 characters).") };
  const lower = n.toLowerCase();
  const built = templates.find((t) => t.builtin && [t.name, t.th?.name].some((x) => String(x || "").toLowerCase() === lower));
  if (built) return { error: T(`"${n}" is built in. Built-in templates stay as they are. Save it under a new name.`, `"${n}" เป็นเทมเพลตในตัว แก้ไม่ได้ บันทึกเป็นชื่อใหม่แทน`), builtin: true };
  const mine = templates.find((t) => !t.builtin && String(t.name).toLowerCase() === lower);
  return mine ? { replaces: mine } : {};
}

/** What "Save as template" puts in, from a session's profile and the parts ticked. */
export function templateFromProfile(profile, session, include, name) {
  const p = profile || {}, on = include || {};
  return {
    name: String(name || "").trim(), source: session?.name || "",
    role: on.who ? p.role || "" : "", persona: on.who ? p.persona || "" : "", instructions: on.instructions ? p.instructions || "" : "",
    ...(on.model ? { provider: session?.provider || "", model: session?.model || "", effort: session?.effort || "" } : {}),
    ...(on.mcp ? { mcpServers: p.mcpServers || [], tools: p.tools || { allow: [], deny: [] } } : {}),
  };
}

/** Save is possible when a role, a persona or instructions go in (agent_profiles.rs). */
export const hasContent = (payload) => Boolean(String(payload.role || "").trim() || String(payload.persona || "").trim() || String(payload.instructions || "").trim());

/** The instructions after Apply: the same rule as agent_profiles.rs merged_instructions. */
export function mergedInstructions(own, template, how) {
  const o = String(own || "").trim(), t = String(template || "").trim();
  if (how === "replace") return t;
  if (!t || o.includes(t)) return o;
  return o ? o + "\n\n" + t : t;
}

/**
 * Before → after for each part when a template is applied to a session.
 * rows: [{key, label, before, after, changed}]; restart: true when model or MCP change.
 */
export function applyDiff(profile, session, t, how = "add", th = TH) {
  const p = profile || {}, w = words(t, th), none = L("none");
  const rows = [];
  const part = (key, label, before, next) => {
    const changed = Boolean(next) && next !== before;
    rows.push({ key, label, before: before || none, after: changed ? "→ " + next : L("unchanged"), changed });
  };
  part("role", L("Role"), p.role || "", w.role);
  part("persona", L("Persona"), clip(p.persona, 40), w.persona ? clip(w.persona, 40) : "");
  const own = lineCount(p.instructions), add = lineCount(w.instructions);
  const merged = mergedInstructions(p.instructions, w.instructions, how);
  const insChanged = merged.trim() !== String(p.instructions || "").trim();
  rows.push({
    key: "instructions", label: L("Instructions"), changed: insChanged,
    before: own ? T(`${own} line${own === 1 ? "" : "s"} of its own`, `ของมันเอง ${own} บรรทัด`) : none,
    after: !insChanged ? L("unchanged") : how === "replace" ? T(`→ ${add} line${add === 1 ? "" : "s"} (replaces its own)`, `→ ${add} บรรทัด (แทนของเดิม)`) : T(`→ + ${add} line${add === 1 ? "" : "s"}`, `→ + ${add} บรรทัด`),
  });
  const fits = !t.provider || t.provider === session?.provider;
  const nowTune = [session?.model, session?.effort].filter(Boolean).join(" · ") || L("session default");
  const nextModel = t.model || session?.model || "", nextEffort = t.effort || session?.effort || "";
  const tuneChanged = fits && Boolean(t.model || t.effort) && (nextModel !== (session?.model || "") || nextEffort !== (session?.effort || ""));
  rows.push({
    key: "model", label: L("Model · effort"), before: nowTune, changed: tuneChanged,
    after: tuneChanged ? "→ " + [nextModel, nextEffort].filter(Boolean).join(" · ")
      : !fits ? T(`unchanged (the template is for ${t.provider})`, `ไม่เปลี่ยน (เทมเพลตนี้สำหรับ ${t.provider})`)
      : T("unchanged (template uses the session's)", "ไม่เปลี่ยน (เทมเพลตใช้ของเซสชัน)"),
  });
  const have = (p.mcpServers || []).map((x) => x.name);
  const added = (t.mcpServers || []).map((x) => x.name).filter((n) => !have.includes(n));
  const rules = ["allow", "deny"].some((k) => (t.tools?.[k] || []).some((x) => !(p.tools?.[k] || []).includes(x)));
  rows.push({
    key: "mcp", label: L("MCP servers"), before: have.join(", ") || none, changed: added.length > 0 || rules,
    after: added.length ? "→ + " + added.join(", ") : rules ? T("→ + tool rules", "→ + กฎเครื่องมือ") : L("unchanged"),
  });
  const restart = rows.some((r) => (r.key === "model" || r.key === "mcp") && r.changed);
  return { rows, restart, changed: rows.some((r) => r.changed) };
}

// ---------------------------------------------------------------- Settings › Agent library

let loader = null;

function row(s, t) {
  const w = words(t), used = usageCount(s.data?.sessions, t.id);
  const badge = t.builtin ? L("Built in") : L("Yours") + (t.source ? " · " + T("from " + t.source, "จาก " + t.source) : "");
  const desc = [w.role, firstSentence(w.instructions || w.persona)].filter(Boolean).join(" · ");
  const meta = setupLine(t) + (t.updatedAt ? " · " + T("updated ", "อัปเดต ") + stamp(t.updatedAt, { th: TH }) : "");
  const menu = [
    `<button type="button" class="hm-mi" role="menuitem" data-act="al-duplicate" data-id="${esc(t.id)}">${icon("copy", 14)}${L("Duplicate")}</button>`,
    t.builtin ? `<p class="al-mi-note">${L("Built-in templates stay as they are.")}</p>`
      : `<button type="button" class="hm-mi" role="menuitem" data-act="al-edit" data-id="${esc(t.id)}">${icon("pencil", 14)}${L("Edit")}</button><hr>` +
        `<button type="button" class="hm-mi danger-text" role="menuitem" data-act="al-delete" data-id="${esc(t.id)}">${icon("trash", 14)}${L("Delete")}</button>`,
  ].join("");
  return `<li class="al-row" data-id="${esc(t.id)}">
    <span class="al-mark" aria-hidden="true">${esc(initials(w.name))}</span>
    <span class="al-text"><span class="al-name"><b>${esc(w.name)}</b><span class="al-badge${t.builtin ? "" : " is-mine"}">${esc(badge)}</span></span>
      ${desc ? `<span class="al-desc">${esc(desc)}</span>` : ""}<span class="al-meta">${esc(meta)}</span></span>
    <span class="al-used">${esc(used ? T(`used by ${used}`, `ใช้อยู่ ${used}`) : L("not used"))}</span>
    <span class="al-acts"><button type="button" class="set-btn al-new" data-act="al-new-session" data-id="${esc(t.id)}">${L("New session")}</button>
      <button type="button" class="set-btn" data-act="al-apply" data-id="${esc(t.id)}">${L("Apply to…")}</button>
      <details class="hm-menu al-menu"><summary class="set-btn al-dots" title="${esc(T("More for " + w.name, "เพิ่มเติมสำหรับ " + w.name))}" aria-label="${esc(T("More for " + w.name, "เพิ่มเติมสำหรับ " + w.name))}">${icon("dots", 14)}</summary>
        <div class="hm-menu-pop" role="menu">${menu}</div></details></span></li>`;
}

/** K-9: the template lists while the library loads (group title, then rows with an action block). */
function librarySkeleton() {
  const list = (rows) => `<div class="sk-lib-list">${rows.map(([t, sub]) => sk.listRow({ lead: sk.card(28, 28), title: t, sub, meta: 64 })).join("")}</div>`;
  return sk.region(L("Loading the library…"), `<div class="sk-lib">${sk.line(130)}${list([[140, 240], [110, 200], [160, 220]])}${sk.line(90)}${list([[120, 260], [150, 210]])}</div>`);
}

/** K-9: the Save template form (name, Include list) and the Apply changes while the profile loads. */
const saveSkeleton = () => sk.region(L("Loading the session's profile…"), `<div class="sk-form">${sk.line(64)}${sk.card(32)}${sk.line(60)}` +
  [130, 150, 170, 160, 120].map((w) => sk.listRow({ iconSize: 14, title: w, sub: "", meta: 70 })).join("") + "</div>", { tone: "surface" });
const applySkeleton = () => sk.region(L("Loading the session's profile…"), `<div class="sk-pairs">` +
  [[80, 110], [100, 90], [70, 130]].map(([a, b]) => `<div>${sk.line(a)}${sk.line(b)}</div>`).join("") + "</div>", { tone: "surface" });

/** The Settings page body: {lead, body}. Loads the list the first time it is shown. */
export function libraryPanel(s) {
  setLang(s);
  const lib = s.library || {};
  if (!lib.loaded && !lib.loading && !lib.error && loader) queueMicrotask(loader);
  const lead = esc(T("Reusable agent setups: role, persona, instructions, model and effort, MCP servers. Start a session from one, or apply one to a running session. Saved on this device only.",
    "ชุดตั้งค่าเอเจนต์ที่ใช้ซ้ำได้: บทบาท บุคลิก คำสั่ง โมเดล ระดับการคิด และ MCP server เริ่มเซสชันจากชุดนี้ หรือใช้กับเซสชันที่รันอยู่ บันทึกในเครื่องนี้เท่านั้น"));
  const top = `<button type="button" class="set-btn al-top" data-act="al-new-template">${icon("plus", 13)}${L("New template")}</button>`;
  if (lib.error && !lib.loaded) return { lead, body: top + `<p class="sx-error" role="alert">${icon("alert", 13)}<span>${esc(lib.error)}</span></p>` };
  if (!lib.loaded) return { lead, body: top + librarySkeleton() };
  const list = lib.templates || [];
  const mine = list.filter((t) => !t.builtin), built = list.filter((t) => t.builtin);
  const empty = `<div class="al-empty"><b>${L("No templates of your own yet")}</b>
    <p>${esc(T("Open any session's Agent profile and choose “Save as template…”, or start from a built-in one below.", "เปิดโปรไฟล์เอเจนต์ของเซสชันใดก็ได้แล้วเลือก “บันทึกเป็นเทมเพลต…” หรือเริ่มจากเทมเพลตในตัวด้านล่าง"))}</p>
    <button type="button" class="set-btn" data-act="al-new-template">${icon("plus", 13)}${L("New template")}</button></div>`;
  const body = top +
    `<h3 class="set-group-title al-group">${L("Your templates")} · ${mine.length}</h3>` +
    (mine.length ? `<ul class="ap-card al-list" role="list">${mine.map((t) => row(s, t)).join("")}</ul>` : empty) +
    `<h3 class="set-group-title al-group">${L("Built in")} · ${built.length}</h3>` +
    `<ul class="ap-card al-list" role="list">${built.map((t) => row(s, t)).join("")}</ul>`;
  return { lead, body };
}

// ---------------------------------------------------------------- dialogs

const head = (text) => `<div class="modal-head"><h2 id="modal-title">${esc(text)}</h2><button type="button" class="icon-button" data-act="close-modal" title="${esc(T("Close dialog", "ปิด"))}" aria-label="${esc(T("Close dialog", "ปิด"))}">${icon("x", 16)}</button></div>`;
const shell = (type, body) => `<div class="modal-inner al-dialog" data-dialog="${esc(type)}">${body}<div id="modal-error" class="form-error" role="alert" hidden></div></div>`;
const foot = (label, { disabled = false, extra = "" } = {}) => `<div class="modal-foot"><button type="button" class="button" data-act="close-modal">${L("Cancel")}</button>${extra}<button type="submit" class="button primary"${disabled ? " disabled" : ""}>${esc(label)}</button></div>`;
const sessionOf = (s, id) => (s.data?.sessions || []).find((x) => x.id === id);
/** Sessions a template can be applied to: this device's, not samples. */
export const localSessions = (s) => (s.data?.sessions || []).filter((x) => !x.roomPeer && x.mode !== "sample");
const isWorking = (x) => x?.status === "working";
const isInApp = (x) => x?.runner === "in_app" || (!x?.runner && String(x?.locator || "").includes(" · in Century · "));

/** Frame 02 + 06: Save a session's profile as a template. */
function saveDialog(s, d) {
  const session = sessionOf(s, d.sessionId);
  if (!session) return shell(d.type, head(L("Save template")) + `<p class="form-hint">${T("This session is no longer here.", "เซสชันนี้ไม่อยู่แล้ว")}</p>`);
  const title = head(T(`Save ${session.name} as a template`, `บันทึก ${session.name} เป็นเทมเพลต`));
  if (d.error && !d.profile) return shell(d.type, title + `<p class="sx-error" role="alert">${icon("alert", 13)}<span>${esc(d.error)}</span></p>`);
  if (!d.profile) return shell(d.type, title + saveSkeleton() + `<div class="modal-foot"><button type="button" class="button" data-act="close-modal">${L("Cancel")}</button><button type="button" class="button primary" disabled>${L("Save template")}</button></div>`);
  const p = d.profile, inc = d.include, payload = templateFromProfile(p, session, inc, d.name);
  const check = nameCheck(d.name, s.library?.templates || []);
  const nameError = d.touched || check.builtin ? check.error : "";
  const empty = !hasContent(payload);
  const servers = (p.mcpServers || []).map((x) => x.name);
  const blocked = (p.tools?.deny || []).length;
  const tick = (key, label, value, extra = "") => `<label class="al-inc${extra}"><input type="checkbox" name="inc-${key}"${inc[key] ? " checked" : ""} /><span>${esc(label)}</span><small>${esc(value)}</small></label>`;
  const who = [p.role, clip(p.persona, 30)].filter(Boolean).join(" · ") || L("none");
  const tune = [session.provider, session.model, session.effort].filter(Boolean).join(" · ");
  const mcp = [servers.join(", "), blocked ? T(`${blocked} blocked tool${blocked === 1 ? "" : "s"}`, `ห้าม ${blocked} เครื่องมือ`) : ""].filter(Boolean).join(" · ") || L("none");
  const n = lineCount(p.instructions);
  const body = `<form class="form-grid al-form" data-form="al-save" data-id="${esc(session.id)}">
    <label class="field${nameError ? " is-invalid" : ""}"><span>${L("Template name")}</span><input name="name" maxlength="80" autocomplete="off" value="${esc(d.name)}" aria-invalid="${nameError ? "true" : "false"}"${nameError ? ' aria-describedby="al-name-error"' : ""} autofocus /></label>
    ${nameError ? `<p class="al-field-error" id="al-name-error" role="alert">${esc(nameError)}</p>` : check.replaces ? `<p class="field-note">${esc(T(`Replaces your “${check.replaces.name}” template.`, `จะแทนที่เทมเพลต “${check.replaces.name}” ของคุณ`))}</p>` : ""}
    <div class="field"><span>${L("Include")}</span><div class="al-incs">
      ${tick("who", L("Role and persona"), who)}
      ${tick("instructions", L("Custom instructions"), n ? T(`${n} line${n === 1 ? "" : "s"}`, `${n} บรรทัด`) : L("none"))}
      ${tick("model", L("Provider, model and effort"), tune)}
      ${tick("mcp", L("MCP servers and tool rules"), mcp)}
      <label class="al-inc is-never"><input type="checkbox" disabled /><span>${L("Secrets and sign-in")}</span><small>${L("never saved in a template")}</small></label></div></div>
    ${inc.mcp && servers.length ? `<p class="al-info">${esc(T(`The ${servers.join(", ")} server${servers.length === 1 ? " is" : "s are"} kept by name. Each session picks its own token from “Saved on this device” when it starts.`,
      `เก็บ ${servers.join(", ")} ไว้แค่ชื่อ แต่ละเซสชันเลือก token ของตัวเองจาก “บันทึกในเครื่องนี้” ตอนเริ่ม`))}</p>` : ""}
    ${empty ? `<p class="al-alert" role="alert">${esc(T("Nothing to save. A template needs a role, a persona or instructions — tick at least one of the first two.", "ไม่มีอะไรให้บันทึก เทมเพลตต้องมีบทบาท บุคลิก หรือคำสั่ง ติ๊กอย่างน้อยหนึ่งในสองข้อแรก"))}</p>` : ""}
    ${foot(L("Save template"), { disabled: empty || Boolean(check.builtin) })}</form>`;
  return shell(d.type, title + body);
}

/** Frame 03: Apply a template to a running session. */
function applyDialog(s, d) {
  const t = (s.library?.templates || []).find((x) => x.id === d.templateId);
  const name = t ? words(t).name : "";
  const title = head(T(`Apply “${name}”`, `ใช้ “${name}”`));
  if (!t) return shell(d.type, title + `<p class="form-hint">${T("That template is no longer in the library.", "เทมเพลตนี้ไม่อยู่ในคลังแล้ว")}</p>`);
  const list = localSessions(s);
  if (!list.length) return shell(d.type, title + `<p class="form-hint">${L("No session to apply it to.")}</p>`);
  const session = sessionOf(s, d.sessionId) || list[0];
  const taskOf = (x) => (s.data?.tasks || []).find((k) => k.id === x.taskId)?.title || "";
  const label = (x) => x.name + (isWorking(x) ? (taskOf(x) ? T(` · working on “${taskOf(x)}”`, ` · กำลังทำ “${taskOf(x)}”`) : T(" · working", " · กำลังทำงาน")) : "");
  const pick = `<label class="field"><span>${L("To session")}</span><select name="sessionId">${list.map((x) =>
    `<option value="${esc(x.id)}" data-hint="${esc(x.provider || "")}"${x.id === session.id ? " selected" : ""}>${esc(label(x))}</option>`).join("")}</select></label>`;
  let changes;
  if (d.error && d.profileFor !== session.id) changes = `<p class="sx-error" role="alert">${icon("alert", 13)}<span>${esc(d.error)}</span></p>`;
  else if (!d.profile || d.profileFor !== session.id) changes = applySkeleton();
  const diff = !changes ? applyDiff(d.profile, session, t, d.how) : null;
  if (diff) {
    const seg = `<span class="al-seg" role="group" aria-label="${esc(L("Instructions"))}">${[["add", L("Add to mine")], ["replace", L("Replace")]].map(([id, text]) =>
      `<button type="button" class="${d.how === id ? "is-on" : ""}" data-act="al-how" data-id="${id}" aria-pressed="${d.how === id}">${esc(text)}</button>`).join("")}</span>`;
    changes = `<div class="al-diff" role="table" aria-label="${esc(L("What changes"))}">${diff.rows.map((r) =>
      `<div class="al-diff-row${r.changed ? " is-changed" : ""}" role="row" data-part="${r.key}"><span role="rowheader">${esc(r.label)}</span><span role="cell">${esc(r.before)}</span>` +
      `<span role="cell" class="al-after">${esc(r.after)}</span>${r.key === "instructions" ? seg : ""}</div>`).join("")}</div>`;
  }
  const live = isInApp(session) && (s.data?.terminalTasks || []).includes("session:" + session.id);
  const when = d.when === "restart" && live ? "restart" : "next";
  const radio = (id, text, note, off = false) => `<label class="al-when${off ? " is-off" : ""}"><input type="radio" name="when" value="${id}"${when === id ? " checked" : ""}${off ? " disabled" : ""} /><span>${esc(text)}</span>${note ? `<small>${esc(note)}</small>` : ""}</label>`;
  const body = `<form class="form-grid al-form" data-form="al-apply" data-id="${esc(t.id)}">${pick}
    <div class="field"><span>${L("What changes")}</span>${changes}</div>
    <div class="field" role="radiogroup" aria-label="${esc(L("When"))}"><span>${L("When")}</span>
      ${radio("next", T("From its next turn — no restart, the conversation stays", "ตั้งแต่รอบถัดไป — ไม่ต้องเริ่มใหม่ บทสนทนายังอยู่"))}
      ${radio("restart", T("Save and restart now — needed only when model or MCP change", "บันทึกและเริ่มใหม่ตอนนี้ — ต้องใช้เฉพาะเมื่อโมเดลหรือ MCP เปลี่ยน"),
        live ? "" : T("Only for an agent running in Century's terminal. It takes the change when it next starts.", "ใช้ได้เฉพาะเอเจนต์ที่รันในเทอร์มินัลของ Century จะได้ค่าใหม่ตอนเริ่มครั้งถัดไป"), !live)}</div>
    ${diff?.restart && when === "next" ? `<p class="field-note">${icon("info", 13)}<span>${esc(T("Model and MCP changes apply when the agent restarts.", "โมเดลและ MCP จะมีผลเมื่อเอเจนต์เริ่มใหม่"))}</span></p>` : ""}
    ${isWorking(session) ? `<p class="al-warn" role="status">${esc(T(`${session.name} is working. Its current turn finishes with the old profile.`, `${session.name} กำลังทำงาน รอบนี้จะจบด้วยโปรไฟล์เดิม`))}</p>` : ""}
    ${foot(when === "restart" ? L("Save and restart") : L("Apply from next turn"), { disabled: !diff })}</form>`;
  return shell(d.type, title + body);
}

/** New template / Edit template (Settings › Agent library). */
function editDialog(s, d) {
  const t = d.template || {};
  const prov = `<select name="provider"><option value="">${L("session default")}</option>${PROVIDERS.map((p) => `<option value="${p}"${t.provider === p ? " selected" : ""}>${p}</option>`).join("")}</select>`;
  const body = `<form class="form-grid al-form" data-form="al-edit"${t.id ? ` data-id="${esc(t.id)}"` : ""}>
    <label class="field"><span>${L("Name")}</span><input name="name" maxlength="80" autocomplete="off" value="${esc(t.name || "")}" required autofocus /></label>
    <label class="field"><span>${L("Role")}</span><input name="role" maxlength="60" autocomplete="off" value="${esc(t.role || "")}" placeholder="${esc(T("e.g. Dev review, Sales", "เช่น รีวิวโค้ด, ฝ่ายขาย"))}" /></label>
    <label class="field"><span>${L("Persona")}</span><textarea name="persona" rows="2" maxlength="1200">${esc(t.persona || "")}</textarea></label>
    <label class="field"><span>${L("Custom instructions")}</span><textarea name="instructions" rows="5" maxlength="8000">${esc(t.instructions || "")}</textarea></label>
    <div class="al-tune"><label class="field"><span>${L("Provider")}</span>${prov}</label>
      <label class="field"><span>${L("Model")}</span><input name="model" class="mono" maxlength="80" autocomplete="off" value="${esc(t.model || "")}" placeholder="${esc(L("session default"))}" /></label>
      <label class="field"><span>${L("Effort")}</span><input name="effort" class="mono" maxlength="80" autocomplete="off" value="${esc(t.effort || "")}" placeholder="${esc(L("session default"))}" /></label></div>
    <p class="field-note">${esc(T("Saved on this device only. Secrets and sign-in never go in a template.", "บันทึกในเครื่องนี้เท่านั้น ความลับและการล็อกอินไม่อยู่ในเทมเพลต"))}</p>
    ${foot(L("Save template"))}</form>`;
  return shell(d.type, head(t.id ? L("Edit template") : L("New template")) + body);
}

function deleteDialog(s, d) {
  const t = (s.library?.templates || []).find((x) => x.id === d.templateId);
  const used = t ? usageCount(s.data?.sessions, t.id) : 0;
  return shell(d.type, head(L("Delete template")) + `<form class="form-grid al-form" data-form="al-delete" data-id="${esc(d.templateId)}">
    <p class="form-hint">${esc(T(`Delete “${t?.name || ""}” from this device?`, `ลบ “${t?.name || ""}” ออกจากเครื่องนี้?`))} ${used ? esc(T(`The ${used} session${used === 1 ? "" : "s"} made from it keep their own copy.`, `${used} เซสชันที่สร้างจากเทมเพลตนี้ยังเก็บสำเนาของตัวเองไว้`)) : ""}</p>
    <div class="modal-foot"><button type="button" class="button" data-act="close-modal">${L("Cancel")}</button><button type="submit" class="button danger">${L("Delete")}</button></div></form>`);
}

/** dialogs.js routes every "al-*" dialog here. */
export function agentLibraryDialog(s) {
  setLang(s);
  const d = s.dialog || {};
  if (d.type === "al-save") return saveDialog(s, d);
  if (d.type === "al-apply") return applyDialog(s, d);
  if (d.type === "al-delete") return deleteDialog(s, d);
  return editDialog(s, d);
}

// ---------------------------------------------------------------- New session › Start from

/** The template New session starts from (dialog state, or one picked from the library row). */
export function startTemplate(s, d) {
  const id = d?.template || "";
  return id ? (s.library?.templates || []).find((t) => t.id === id) || null : null;
}

/** Frame 04: the "Start from" select at the top of New session (the shared Select draws it). */
export function startFromField(s, d) {
  setLang(s);
  if (!s.library?.loaded && !s.library?.loading && !s.library?.error && loader) queueMicrotask(loader);
  const list = s.library?.templates || [];
  const chosen = d?.template || "";
  const mine = list.filter((t) => !t.builtin), built = list.filter((t) => t.builtin);
  const hint = (t) => t.builtin && !t.provider ? T("any provider", "ทุกผู้ให้บริการ") : [t.provider, t.effort || t.model].filter(Boolean).join(" · ");
  const opt = (t) => `<option value="${esc(t.id)}" data-hint="${esc(hint(t))}"${t.id === chosen ? " selected" : ""}>${esc(words(t).name)}</option>`;
  return `<label class="field al-start"><span>${L("Start from")}</span><select name="startFrom">` +
    `<option value="">${L("Blank — set everything yourself")}</option>` +
    (mine.length ? `<optgroup label="${esc(L("Your templates"))}">${mine.map(opt).join("")}</optgroup>` : "") +
    (built.length ? `<optgroup label="${esc(L("Built in"))}">${built.map(opt).join("")}</optgroup>` : "") +
    `</select></label>` +
    (startTemplate(s, d) ? `<p class="field-note al-start-note">${esc(T("Filled from the template for this session only. Its role, persona and instructions are set when it starts; change any field here.", "ค่าจากเทมเพลตใช้กับเซสชันนี้เท่านั้น บทบาท บุคลิก และคำสั่งจะตั้งให้ตอนเริ่ม แก้ช่องใดก็ได้ที่นี่"))}</p>` : "");
}

/** The "from template" tag for a New session field the template filled. */
export const fromTemplateTag = () => `<span class="al-tag">${L("from template")}</span>`;

// ---------------------------------------------------------------- drift notice (profile card)

/** Frame 06: the session's template changed after it took it. Never updates on its own. */
export function driftNotice(s, session) {
  setLang(s);
  if (!session?.templateDrift || session.roomPeer) return "";
  if (!s.library?.loaded && !s.library?.loading && !s.library?.error && loader) queueMicrotask(loader);
  const t = (s.library?.templates || []).find((x) => x.id === session.template);
  const name = t ? words(t).name : T("its template", "เทมเพลตของมัน");
  const when = t?.updatedAt ? " — " + T("updated ", "อัปเดต ") + stamp(t.updatedAt, { th: TH }) : "";
  return `<div class="al-drift" role="status"><b>${esc(T(`From “${name}”`, `จาก “${name}”`) + when)}</b>
    <p>${esc(T("Its template was updated. This session still uses its own copy.", "เทมเพลตของมันมีฉบับใหม่ เซสชันนี้ยังใช้สำเนาของตัวเอง"))}</p>
    <span class="al-drift-acts"><button type="button" class="button compact primary" data-act="al-review" data-id="${esc(session.id)}">${L("Review and apply update")}</button>
      <button type="button" class="button compact" data-act="al-keep" data-id="${esc(session.id)}">${L("Keep mine")}</button></span></div>`;
}

/** "Save as template…" for the session header and the profile card. */
export function saveTemplateButton(s, session, cls = "ss-btn") {
  setLang(s);
  if (!session || session.roomPeer || session.mode === "sample") return "";
  return `<button type="button" class="${esc(cls)}" data-act="al-save-open" data-id="${esc(session.id)}">${icon("copy", 14)}<span>${L("Save as template…")}</span></button>`;
}

// ---------------------------------------------------------------- actions

/** app: { state, invoke, openDialog, closeModal, repaintDialog, paint, announce, refresh, detailError, newSession } */
export function installAgentLibrary(app) {
  const { state } = app;
  const t = (en, th) => (state.settings?.language === "th" ? th : en);
  const lang = () => (state.settings?.language === "th" ? "th" : "en");
  const lib = () => (state.library ||= { templates: [], loaded: false });
  const repaint = () => { if (String(state.dialog?.type || "").startsWith("al-") || state.dialog?.type === "new-session") app.repaintDialog(); };
  const showError = (err) => {
    const region = document.getElementById("modal-error"), text = app.detailError(err);
    if (region && document.getElementById("modal")?.open) { region.textContent = text; region.hidden = false; } else app.announce(text, true);
  };

  async function load() {
    const l = lib();
    if (l.loading) return;
    l.loading = true;
    try { l.templates = await app.invoke("agent.templates.list", {}); l.loaded = true; l.error = ""; }
    catch (err) { l.error = app.detailError(err); }
    finally { l.loading = false; }
    if (state.view === "settings") app.paint();
    repaint();
  }
  loader = load;
  const ensure = () => (lib().loaded ? Promise.resolve() : load());

  async function loadProfile(d, sessionId) {
    try {
      const p = await app.invoke("agent.profile.get", { sessionId });
      if (state.dialog !== d) return;
      d.profile = p; d.profileFor = sessionId; d.error = "";
    } catch (err) { if (state.dialog === d) { d.error = app.detailError(err); d.profileFor = ""; } }
    repaint();
  }

  async function openSave(sessionId) {
    const session = (state.data?.sessions || []).find((x) => x.id === sessionId);
    const d = { type: "al-save", sessionId, profile: null, name: session?.role || session?.name || "", include: { who: true, instructions: true, model: true, mcp: true } };
    app.openDialog(d);
    await ensure();
    await loadProfile(d, sessionId);
  }

  async function openApply(templateId, sessionId = "") {
    await ensure();
    const list = localSessions(state);
    const chosen = sessionId || (list.find((x) => x.id === state.sessionId) || list[0])?.id || "";
    const d = { type: "al-apply", templateId, sessionId: chosen, how: "add", when: "next", profile: null };
    app.openDialog(d);
    if (chosen) await loadProfile(d, chosen);
  }

  async function newSessionFrom(templateId) {
    await ensure();
    lib().pending = templateId;
    app.newSession();
    if (state.dialog?.type === "new-session") pickStart(templateId);
  }

  /** New session › Start from: fill provider and name; model and effort follow (app.js tuning). */
  function pickStart(templateId) {
    const d = state.dialog;
    if (d?.type !== "new-session") return;
    d.template = templateId;
    lib().pending = "";
    app.repaintDialog();
    const form = document.querySelector('#modal form[data-form="session"]');
    const tpl = startTemplate(state, d);
    if (!form || !tpl) return;
    const name = form.elements.name;
    if (name) { name.value = uniqueName(words(tpl, lang() === "th").name, state.data?.sessions); name.dispatchEvent(new Event("input", { bubbles: true })); }
    const prov = form.elements.provider;
    if (prov && tpl.provider && [...prov.options].some((o) => o.value === tpl.provider) && prov.value !== tpl.provider) {
      prov.value = tpl.provider;
      prov.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }

  async function run(control, fn) {
    if (control?.disabled) return;
    if (control) control.disabled = true;
    const r = document.getElementById("modal-error");
    if (r) { r.hidden = true; r.textContent = ""; }
    try { await fn(); } catch (err) { showError(err); } finally { if (control?.isConnected) control.disabled = false; }
  }
  const closeMenus = () => document.querySelectorAll("details.al-menu[open]").forEach((x) => x.removeAttribute("open"));

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-act]");
    if (!b || !b.dataset.act.startsWith("al-")) return;
    e.preventDefault();
    e.stopPropagation();
    const act = b.dataset.act, id = b.dataset.id || "";
    const tpl = (lib().templates || []).find((x) => x.id === id);
    closeMenus();
    switch (act) {
      case "al-new-template": app.openDialog({ type: "al-edit", template: null }); return;
      case "al-edit": if (tpl && !tpl.builtin) app.openDialog({ type: "al-edit", template: { ...tpl } }); return;
      case "al-delete": if (tpl && !tpl.builtin) app.openDialog({ type: "al-delete", templateId: id }); return;
      case "al-duplicate": run(b, async () => {
        const w = words(tpl, lang() === "th");
        const taken = (lib().templates || []).map((x) => ({ name: words(x, lang() === "th").name })).concat((lib().templates || []).map((x) => ({ name: x.name })));
        let name = t(`${w.name} copy`, `${w.name} สำเนา`);
        for (let n = 2; taken.some((x) => x.name.toLowerCase() === name.toLowerCase()); n++) name = t(`${w.name} copy ${n}`, `${w.name} สำเนา ${n}`);
        await app.invoke("agent.templates.save", { name, role: w.role, persona: w.persona, instructions: w.instructions, provider: tpl.provider || "",
          model: tpl.model || "", effort: tpl.effort || "", mcpServers: tpl.mcpServers || [], tools: tpl.tools || { allow: [], deny: [] } });
        await load();
        app.announce(t(`Saved ${name} on this device.`, `บันทึก ${name} ในเครื่องนี้แล้ว`));
      }); return;
      case "al-new-session": newSessionFrom(id); return;
      case "al-apply": openApply(id); return;
      case "al-save-open": openSave(id); return;
      case "al-review": {
        const session = (state.data?.sessions || []).find((x) => x.id === id);
        if (session?.template) openApply(session.template, id).then(() => { if (state.dialog?.type === "al-apply") { state.dialog.how = "replace"; repaint(); } });
        return;
      }
      case "al-keep": run(b, async () => {
        await app.invoke("agent.templates.keep", { sessionId: id });
        await app.refresh();
        app.announce(t("Kept this session's own copy.", "ใช้สำเนาของเซสชันนี้ต่อ"));
      }); return;
      case "al-how": if (state.dialog?.type === "al-apply") { state.dialog.how = id === "replace" ? "replace" : "add"; repaint(); } return;
    }
  }, true);

  document.addEventListener("change", (e) => {
    const el = e.target;
    const d = state.dialog;
    // New session › Start from sits above the form (frame 04).
    if (el.name === "startFrom" && d?.type === "new-session") { pickStart(el.value); return; }
    const form = el.closest?.("#modal form");
    if (!form) return;
    if (form.dataset.form === "al-save" && el.name?.startsWith("inc-") && d?.type === "al-save") {
      d.include = { ...d.include, [el.name.slice(4)]: el.checked };
      d.name = form.elements.name?.value ?? d.name;
      repaint();
    } else if (form.dataset.form === "al-apply" && d?.type === "al-apply") {
      if (el.name === "sessionId") { d.sessionId = el.value; d.profile = null; repaint(); loadProfile(d, el.value); }
      if (el.name === "when") { d.when = el.value; repaint(); }
    }
  });

  // The name field: the built-in clash shows as you type (frame 06); Save follows it.
  document.addEventListener("input", (e) => {
    const el = e.target;
    if (el.name !== "name" || el.form?.dataset.form !== "al-save" || state.dialog?.type !== "al-save") return;
    const d = state.dialog, before = nameCheck(d.name, lib().templates);
    d.name = el.value;
    const after = nameCheck(d.name, lib().templates);
    if (Boolean(before.builtin) !== Boolean(after.builtin) || Boolean(before.replaces) !== Boolean(after.replaces)) repaint();
  });

  document.addEventListener("submit", (e) => {
    const f = e.target, kind = f.dataset?.form;
    if (!["al-save", "al-apply", "al-edit", "al-delete"].includes(kind)) return;
    e.preventDefault();
    e.stopPropagation();
    const d = state.dialog;
    run(f.querySelector("button[type=submit]"), async () => {
      if (kind === "al-save") {
        d.name = f.elements.name.value;
        d.touched = true;
        const check = nameCheck(d.name, lib().templates);
        const session = (state.data?.sessions || []).find((x) => x.id === d.sessionId);
        const payload = templateFromProfile(d.profile, session, d.include, d.name);
        if (check.error || !hasContent(payload)) { repaint(); return; }
        const saved = await app.invoke("agent.templates.save", payload);
        await load();
        app.closeModal();
        app.announce(t(`Saved the template ${saved?.name || payload.name} on this device.`, `บันทึกเทมเพลต ${saved?.name || payload.name} ในเครื่องนี้แล้ว`));
      } else if (kind === "al-apply") {
        const session = (state.data?.sessions || []).find((x) => x.id === d.sessionId);
        const restart = f.elements.when?.value === "restart" || f.querySelector('input[name="when"]:checked')?.value === "restart";
        const out = await app.invoke("agent.templates.apply", { sessionId: d.sessionId, templateId: d.templateId, instructions: d.how, lang: lang(), restart });
        await app.refresh();
        app.closeModal();
        if (out?.tuneError) app.announce(out.tuneError, true);
        else app.announce(restart ? t(`Applied to ${session?.name || "the session"} and restarted it.`, `ใช้กับ ${session?.name || "session"} และเริ่มใหม่แล้ว`)
          : t(`Applied to ${session?.name || "the session"}. It takes effect from its next turn.`, `ใช้กับ ${session?.name || "session"} แล้ว มีผลตั้งแต่รอบถัดไป`));
      } else if (kind === "al-edit") {
        const v = (n) => f.elements[n]?.value ?? "";
        const name = v("name").trim();
        const check = nameCheck(name, lib().templates.filter((x) => x.id !== f.dataset.id));
        if (check.error) throw new Error(check.error);
        const old = d.template || {};
        await app.invoke("agent.templates.save", { ...(f.dataset.id ? { id: f.dataset.id } : {}), name, role: v("role"), persona: v("persona"), instructions: v("instructions"),
          provider: v("provider"), model: v("model").trim(), effort: v("effort").trim(), mcpServers: old.mcpServers || [], tools: old.tools || { allow: [], deny: [] } });
        await load();
        app.closeModal();
        app.announce(t(`Saved ${name} on this device.`, `บันทึก ${name} ในเครื่องนี้แล้ว`));
      } else {
        await app.invoke("agent.templates.delete", { id: f.dataset.id });
        await load();
        app.closeModal();
        app.announce(t("Deleted the template. Sessions made from it keep their own copy.", "ลบเทมเพลตแล้ว เซสชันที่สร้างจากมันยังเก็บสำเนาไว้"));
      }
    });
  }, true);

  return { load, openSave, openApply, newSessionFrom };
}
