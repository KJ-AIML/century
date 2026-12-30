// Editable Space setup (docs/team/2026-12-11-loki-editable-setup.md). Everything in "Set up
// <Space> on this Mac" can be added, edited and deleted, and every section says where it applies:
//
//   Applies to everyone in the Space (saved to the relay right away, every device sees it):
//     starter folders, starter files, chat channels (add, rename, topic, delete, order),
//     the pinned brief, the required keys (names and descriptions, never values).
//   Only this Mac / PC (applied by "Make folder and join", or kept in this device's store):
//     where the folder lives, which channels this device's agent joins, the key values,
//     the agent (tool, name, role and persona).
//
// On a device joining a Space another device already uses, each Space-wide change first asks
// "This changes it for everyone" (d.confirm). Deleting a channel or a file, and removing a synced
// folder, always ask. A relay without these routes (no `setupEdit` / `channelManage` in the Space
// detail) keeps the old behaviour: the layout applies to this device only, and the brief and keys
// are read-only, with a note to update the relay.
// Ops: desktop.spaceUpdate {folders | requiredKeys | pinnedBrief}, desktop.spaceFileSave,
// desktop.spaceFileDelete, desktop.spaceCreateChannel, desktop.spaceChannelUpdate / Delete / Order,
// desktop.spaceSecretSet / Delete / List, agent.templates.list (and agent.profile.set in app.js).
// Every user or relay value goes through esc(). No emoji.
import { esc, icon } from "./visuals.js";
import { channelTopic } from "./chat-th.js";
import { channelNameError, channelSlug, moveChannel } from "./channels.js";
import { markdown } from "./reader.js";
import { lineDiff } from "./space-work.js";
import * as sk from "./skeleton.js";

export const RELAY_KEY = "CENTURY_RELAY_SECRET";
/** The folders a Space syncs files into; every device matches these names, so they can't be renamed. */
export const SYNCED = ["docs", "rules", "share-resources"];
export const DEFAULT_LAYOUT = ["repos", "docs", "rules", "share-resources"];
/** Same caps as the relay (relay/src/space-hub.ts, #36): 512 KiB a file. */
export const FILE_MAX = 512 * 1024;
const FOLDER_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/;
const REPO_NAME_RE = /^[a-z0-9._-]{1,64}$/;
const HOST_RE = /^[A-Za-z0-9.-]+$/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const SEGMENT_RE = /^[A-Za-z0-9_][A-Za-z0-9 ._-]{0,79}$/;
const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");

const tt = (th, en, thai) => (th ? thai : en);
const deviceWord = (th) => (IS_MAC ? tt(th, "this Mac", "Mac เครื่องนี้") : tt(th, "this PC", "PC เครื่องนี้"));

// ------------------------------------------------------------------ what the Space has

export function canEditSetup(detail) { return Number(detail?.setupEdit) === 1; }
export function canEditRepos(detail) { return Number(detail?.setupRepos) === 1; }
export function canManageChannels(detail) { return Number(detail?.channelManage) === 1; }

/** The Space's repositories (blueprint.repos). */
export function reposOf(detail) {
  const rows = detail?.space?.blueprint?.repos;
  return (Array.isArray(rows) ? rows : [])
    .filter((r) => r && typeof r.name === "string" && typeof r.url === "string")
    .map((r) => ({ name: r.name, url: r.url, branch: String(r.branch || "") }));
}

/** Whether auto checkpoint on turn end is enabled for this Space (default on). */
export function autoCheckpointOf(detail) {
  return detail?.space?.blueprint?.autoCheckpoint !== false;
}

/** The Space's starter folders (its blueprint), else the four defaults. */
export function layoutOf(detail) {
  const f = detail?.space?.blueprint?.folders;
  return Array.isArray(f) && f.every((x) => typeof x === "string") ? [...f] : [...DEFAULT_LAYOUT];
}

/** The keys every device of the Space needs (names and descriptions; the relay key is separate). */
export function requiredKeysOf(detail) {
  const rows = detail?.space?.blueprint?.credentials;
  return (Array.isArray(rows) ? rows : [])
    .filter((k) => k && typeof k.key === "string" && k.key !== RELAY_KEY)
    .map((k) => ({ key: k.key, description: String(k.scope ?? k.description ?? ""), required: k.required !== false }));
}

/** Required keys without a value on this device. */
export function missingKeys(keys, localKeys) {
  const have = new Set(localKeys || []);
  return (keys || []).filter((k) => k.required && !have.has(k.key));
}

/** Open chat channels in Space order. */
export function chatChannels(detail) {
  return (detail?.channels || []).filter((c) => c.kind === "chat" && !c.archived);
}

/** True when another device already set this Space up: Space-wide edits then ask first. */
export function othersSetUp(detail, deviceName) {
  return (detail?.devices || []).some((x) => x && x.deviceName && x.deviceName !== deviceName);
}

// ------------------------------------------------------------------ checks (same rules as the relay)

export function folderError(name, list, th = false, except = "") {
  const n = String(name ?? "").trim();
  if (!FOLDER_RE.test(n) || RESERVED.test(n)) return tt(th, "Folder names use lowercase letters, digits, - and _ (up to 40), like design or repos.", "ชื่อโฟลเดอร์ใช้ตัวพิมพ์เล็ก ตัวเลข - และ _ ได้ไม่เกิน 40 ตัว เช่น design หรือ repos");
  if (n !== except && (list || []).includes(n)) return tt(th, `${n}/ is already in the layout.`, `มี ${n}/ อยู่แล้ว`);
  return "";
}

export function keyError(key, list, th = false, except = "") {
  const k = String(key ?? "").trim();
  if (k === RELAY_KEY) return tt(th, `${RELAY_KEY} comes from the relay connection.`, `${RELAY_KEY} มาจากการเชื่อมต่อ Relay อยู่แล้ว`);
  if (!KEY_RE.test(k)) return tt(th, "Key names use capital letters, digits and _ and start with a letter, like OPENAI_API_KEY.", "ชื่อคีย์ใช้ตัวพิมพ์ใหญ่ ตัวเลข และ _ ขึ้นต้นด้วยตัวอักษร เช่น OPENAI_API_KEY");
  if (k !== except && (list || []).some((x) => x.key === k)) return tt(th, `${k} is already in the list.`, `มี ${k} อยู่แล้ว`);
  return "";
}

export function repoNameError(name, list, th = false, except = "") {
  const n = String(name ?? "").trim();
  const stem = n.split(".")[0];
  if (!REPO_NAME_RE.test(n) || n === "." || n === ".." || n.endsWith(".") || RESERVED.test(stem)) {
    return tt(th, "Repo names use lowercase letters, digits, -, _ and . (1–64 chars).", "ชื่อ repo ใช้ตัวพิมพ์เล็ก ตัวเลข - _ และ . ได้ 1–64 ตัว");
  }
  if (n !== except && (list || []).some((r) => r.name === n)) {
    return tt(th, `${n} is already in the repo list.`, `มี ${n} อยู่ในรายการแล้ว`);
  }
  return "";
}

export function repoUrlError(url, th = false) {
  const u = String(url ?? "").trim();
  if (!u || u.length > 500 || /[\u0000-\u001f\u007f\s]/.test(u)) {
    return tt(th, "Repo URL must be https://, git@host:path, or ssh:// with no spaces.", "URL ของ repo ต้องขึ้นต้นด้วย https://, git@ หรือ ssh:// และไม่มีช่องว่าง");
  }
  if (u.startsWith("https://")) {
    const rest = u.slice(8), slash = rest.indexOf("/");
    if (slash <= 0 || slash === rest.length - 1) return tt(th, "Repo URL needs a host and path.", "URL ของ repo ต้องมี host และ path");
    const auth = rest.slice(0, slash);
    if (auth.includes("@")) return tt(th, "Repo URL must not contain a username or password.", "ห้ามใส่ชื่อผู้ใช้หรือรหัสผ่านใน URL ของ repo");
    const host = auth.split(":")[0];
    return host && HOST_RE.test(host) ? "" : tt(th, "Repo URL has an invalid host.", "ชื่อ host ใน URL ไม่ถูกต้อง");
  }
  if (u.startsWith("ssh://")) {
    const rest = u.slice(6), slash = rest.indexOf("/");
    if (slash <= 0 || slash === rest.length - 1) return tt(th, "Repo URL needs a host and path.", "URL ของ repo ต้องมี host และ path");
    let auth = rest.slice(0, slash);
    const at = auth.indexOf("@");
    if (at >= 0) {
      if (auth.slice(0, at) !== "git") return tt(th, "Repo URL must not contain a username or password.", "ห้ามใส่ชื่อผู้ใช้หรือรหัสผ่านใน URL ของ repo");
      auth = auth.slice(at + 1);
    }
    const host = auth.split(":")[0];
    return host && HOST_RE.test(host) ? "" : tt(th, "Repo URL has an invalid host.", "ชื่อ host ใน URL ไม่ถูกต้อง");
  }
  if (u.startsWith("git@")) {
    const rest = u.slice(4), colon = rest.indexOf(":");
    if (colon <= 0 || colon === rest.length - 1) return tt(th, "SSH repo URL looks like git@github.com:org/repo.git.", "URL แบบ SSH เช่น git@github.com:org/repo.git");
    const host = rest.slice(0, colon), path = rest.slice(colon + 1);
    return HOST_RE.test(host) && !host.includes("/") && !host.includes("@") && path && !path.startsWith("/") ? "" : tt(th, "SSH repo URL looks like git@github.com:org/repo.git.", "URL แบบ SSH เช่น git@github.com:org/repo.git");
  }
  return tt(th, "Repo URL must start with https://, git@, or ssh://.", "URL ของ repo ต้องขึ้นต้นด้วย https://, git@ หรือ ssh://");
}

export function repoBranchError(branch, th = false) {
  const b = String(branch ?? "").trim();
  if (!b) return "";
  if (b.length > 128 || /[\u0000-\u001f\u007f\s~^:?*[\\]/.test(b) || /^[/.-]|[/ .]$|\.\.|@\{|\/\/|\.lock$/.test(b) || b.split("/").some((p) => !p || p.startsWith(".") || p.endsWith(".lock"))) {
    return tt(th, `Invalid git branch name: ${b}.`, `ชื่อ branch ไม่ถูกต้อง: ${b}`);
  }
  return "";
}

/** A new file's path from a synced folder and a name ("notes/plan.md" is fine), or an error. */
export function newFilePath(folder, name, files, th = false) {
  const n = String(name ?? "").trim().replace(/^\/+/, "");
  if (!SYNCED.includes(folder)) return { error: tt(th, "New files go into docs/, rules/ or share-resources/.", "ไฟล์ใหม่ต้องอยู่ใน docs/, rules/ หรือ share-resources/") };
  const parts = n.split("/");
  if (!n || parts.some((p) => !SEGMENT_RE.test(p) || /[. ]$/.test(p) || RESERVED.test(p.split(".")[0]))) {
    return { error: tt(th, "Name the file with letters, digits, - _ and a dot, like NOTES.md.", "ตั้งชื่อไฟล์ด้วยตัวอักษร ตัวเลข - _ และจุด เช่น NOTES.md") };
  }
  const relPath = `${folder}/${n}`;
  if (relPath.length > 200) return { error: tt(th, "The path is too long.", "ชื่อไฟล์ยาวเกินไป") };
  if ((files || []).some((f) => f.relPath === relPath)) return { error: tt(th, `${relPath} is already in the Space.`, `มี ${relPath} ใน Space แล้ว`) };
  return { relPath };
}

/** "" when the text can be saved as `relPath`; else why not (size cap, broken JSON). */
export function fileError(relPath, text, th = false) {
  const bytes = new TextEncoder().encode(String(text ?? "")).byteLength;
  if (bytes > FILE_MAX) return tt(th, "A Space file is at most 512 KiB.", "ไฟล์ใน Space ต้องไม่เกิน 512 KiB");
  if (/\.json$/i.test(relPath)) {
    try { JSON.parse(String(text ?? "")); } catch (err) {
      return tt(th, `Not valid JSON: ${err.message}`, `JSON ไม่ถูกต้อง: ${err.message}`);
    }
  }
  return "";
}

// ------------------------------------------------------------------ plain words (UX user 3)

const TOOL_HELP = {
  git: ["keeps the code's history", "เก็บประวัติของโค้ด"],
  node: ["runs JavaScript tools", "รันเครื่องมือ JavaScript"],
  cargo: ["builds Rust code", "build โค้ด Rust"],
  wrangler: ["deploys to Cloudflare", "deploy ขึ้น Cloudflare"],
  gh: ["GitHub from the command line", "ใช้ GitHub จาก command line"],
};
/** What a command-line tool is for, in a few words ("" for a tool we don't know). */
export function toolHelp(name, th = false) {
  const h = TOOL_HELP[String(name || "").toLowerCase()];
  return h ? (th ? h[1] : h[0]) : "";
}
const OLD_TOOL_KEY = /^Optional channel query\/storage tool token/;
/** A key's description in plain words; SPACE_TOOL_KEY gets one when the Space has the old default. */
export function keyHelp(key, description, th = false) {
  const desc = String(description || "");
  if (key === "SPACE_TOOL_KEY" && (!desc || OLD_TOOL_KEY.test(desc))) {
    return tt(th, "Optional: a token for an add-on channel tool (search or storage). Leave it empty if you don't use one.",
      "ไม่บังคับ: token ของเครื่องมือเสริมในห้อง (เช่น ค้นหาหรือเก็บไฟล์) ถ้าไม่ได้ใช้ก็เว้นว่างได้");
  }
  return desc;
}

// ------------------------------------------------------------------ new Space templates

export const TEMPLATES = [
  { id: "dev", en: "Dev team", th: "ทีมพัฒนา", channels: [
    { name: "general", topic: "Main team conversation, announcements & coordination" },
    { name: "dev", topic: "Code, builds and handoffs" },
    { name: "reviews", topic: "Pull requests and code review" },
  ] },
  { id: "product", en: "Product", th: "ทีมโปรดักต์", channels: [
    { name: "general", topic: "Main team conversation, announcements & coordination" },
    { name: "roadmap", topic: "What we build next" },
    { name: "feedback", topic: "What users tell us" },
  ] },
  { id: "blank", en: "Blank", th: "เริ่มจากว่าง", channels: [{ name: "", topic: "" }] },
];

export function templateDraft(id = "dev") {
  const t = TEMPLATES.find((x) => x.id === id) || TEMPLATES[0];
  return { id: t.id, channels: t.channels.map((c) => ({ ...c })) };
}

/** The `channels` a template sends to desktop.spaceCreate, or an error (1 to 10, no twins). */
export function templateChannels(draft, th = false) {
  const rows = (draft?.channels || []).filter((c) => String(c.name || "").trim());
  if (!rows.length) return { error: tt(th, "Name at least one chat channel.", "ตั้งชื่ออย่างน้อยหนึ่งห้องแชท") };
  if (rows.length > 10) return { error: tt(th, "A new Space starts with up to 10 chat channels.", "Space ใหม่มีห้องแชทได้ไม่เกิน 10 ห้อง") };
  const seen = new Set();
  for (const c of rows) {
    const err = channelNameError(c.name, th);
    if (err) return { error: err };
    const slug = channelSlug(c.name);
    if (["task-board", "issues", "share-resources"].includes(slug)) return { error: tt(th, `#${slug} is a work room. Pick another name.`, `#${slug} เป็นชื่อห้องงาน เลือกชื่ออื่น`) };
    if (seen.has(slug)) return { error: tt(th, `#${slug} is in the list twice.`, `#${slug} ซ้ำกัน`) };
    seen.add(slug);
  }
  return { channels: rows.map((c) => ({ name: c.name.trim(), topic: String(c.topic || "") })) };
}

/**
 * A relay without template channels (no `templateChannels` in its answer) made #general and
 * #dev-macos-win: add the template's channels, then delete the defaults it did not ask for.
 */
export async function reconcileTemplate(invoke, res, channels) {
  if (!res?.space?.id || Number(res.templateChannels) === 1) return { added: [], removed: [] };
  const spaceId = res.space.id;
  const want = channels.map((c) => channelSlug(c.name));
  const have = (res.channels || []).filter((c) => c.kind === "chat");
  const added = [], removed = [];
  for (const c of channels) {
    if (have.some((h) => h.name === channelSlug(c.name))) continue;
    await invoke("desktop.spaceCreateChannel", { spaceId, name: c.name, kind: "chat", topic: c.topic || "" });
    added.push(channelSlug(c.name));
  }
  for (const h of have) {
    if (want.includes(h.name)) continue;
    try {
      await invoke("desktop.spaceChannelDelete", { spaceId, channelId: h.id, confirm: h.name });
      removed.push(h.name);
    } catch { /* a relay without channel delete keeps it */ }
  }
  return { added, removed };
}

/** The template picker of the create forms (Welcome card and the Create a Space dialog). */
export function templatePicker(s) {
  const th = s?.settings?.language === "th";
  const draft = s.spaceTemplate || templateDraft("dev");
  const pick = TEMPLATES.map((t) => `<button type="button" class="se-tpl" role="radio" aria-checked="${draft.id === t.id}" data-act="se-tpl-pick" data-id="${t.id}">
      <b>${esc(th ? t.th : t.en)}</b><small>${esc(t.id === "blank" ? tt(th, "One channel you name", "ห้องเดียว ตั้งชื่อเอง") : t.channels.map((c) => "#" + c.name).join(" "))}</small></button>`).join("");
  const rows = draft.channels.map((c, i) => `<li class="se-tpl-row">${icon("hash", 13)}
      <input data-tpl-ch="${i}" value="${esc(c.name)}" ${i === 0 ? "required" : ""} maxlength="48" autocomplete="off" spellcheck="false" placeholder="${esc(tt(th, "channel-name", "ชื่อห้อง"))}" aria-label="${esc(tt(th, `Channel ${i + 1} name`, `ชื่อห้องที่ ${i + 1}`))}" />
      ${c.topic ? `<small>${esc(th ? channelTopic(c.topic) : c.topic)}</small>` : ""}
      ${draft.channels.length > 1 ? `<button type="button" class="se-icon-btn" data-act="se-tpl-remove" data-id="${i}" title="${esc(tt(th, "Remove", "เอาออก"))}" aria-label="${esc(tt(th, `Remove channel ${i + 1}`, `เอาห้องที่ ${i + 1} ออก`))}">${icon("x", 13)}</button>` : ""}</li>`).join("");
  return `<fieldset class="se-tplbox">
      <legend>${esc(tt(th, "Start from", "เริ่มจาก"))}</legend>
      <div class="se-tpls" role="radiogroup" aria-label="${esc(tt(th, "Space template", "แม่แบบ Space"))}">${pick}</div>
      <p class="se-tpl-label">${esc(tt(th, "Chat channels (you can change them later in setup)", "ห้องแชท (แก้ทีหลังในขั้นตั้งค่าได้)"))}</p>
      <ul class="se-tpl-list" role="list">${rows}</ul>
      ${draft.channels.length < 10 ? `<button type="button" class="fr-text-btn se-tpl-add" data-act="se-tpl-add">${icon("plus", 13)}${esc(tt(th, "Add a channel", "เพิ่มห้อง"))}</button>` : ""}
      <p class="se-tpl-note">${esc(tt(th, "Every Space also gets #task-board, #issues and #share-resources.", "ทุก Space มี #task-board, #issues และ #share-resources ให้ด้วย"))}</p>
    </fieldset>`;
}

// ------------------------------------------------------------------ wizard pieces

/** Where a section applies: everyone in the Space, or only this device. */
export function scope(kind, th) {
  return kind === "space"
    ? `<span class="se-scope is-space">${icon("people", 12)}${esc(tt(th, "Applies to everyone in the Space", "มีผลกับทุกคนใน Space"))}</span>`
    : `<span class="se-scope is-device">${icon("laptop", 12)}${esc(IS_MAC ? tt(th, "Only this Mac", "เฉพาะ Mac เครื่องนี้") : tt(th, "Only this PC", "เฉพาะ PC เครื่องนี้"))}</span>`;
}

export function section(id, title, kind, th, body, extra = "") {
  return `<section class="se-sec" data-scope="${kind}" aria-labelledby="se-h-${id}">
      <header class="se-sec-head"><h4 id="se-h-${id}">${esc(title)}</h4>${scope(kind, th)}${extra}</header>
      ${body}
    </section>`;
}

const iconBtn = (act, id, glyph, label, extra = "") =>
  `<button type="button" class="se-icon-btn" data-act="${act}" data-id="${esc(id)}" title="${esc(label)}" aria-label="${esc(label)}"${extra}>${icon(glyph, 13)}</button>`;
const oldRelay = (th, text) => `<p class="se-old">${icon("info", 13)}<span>${esc(text || tt(th, "This Cloud Relay can't share this with the Space yet. Update the relay to change it for everyone.", "Cloud Relay นี้ยังแชร์ส่วนนี้กับ Space ไม่ได้ อัปเดตรีเลย์เพื่อแก้ให้ทุกคน"))}</span></p>`;

/** "This changes it for everyone" (or a delete) waiting for a yes. */
export function confirmBar(d, th, near = false) {
  if (!d.confirm || Boolean(d.confirm.near) !== near) return "";
  return `<div class="se-confirm" role="alertdialog" aria-labelledby="se-confirm-text" aria-modal="false">
      ${icon("alert", 14)}<p id="se-confirm-text">${esc(d.confirm.text)}</p>
      <span class="se-confirm-acts"><button type="button" class="fr-text-btn" data-act="se-confirm-no">${esc(tt(th, "Cancel", "ยกเลิก"))}</button>
      <button type="button" class="fr-btn primary" data-act="se-confirm-yes" data-se-yes>${esc(d.confirm.yes || tt(th, "Change for everyone", "เปลี่ยนให้ทุกคน"))}</button></span>
    </div>`;
}

/** Step 1, Space-wide: the starter folders under the workspace folder. */
export function layoutSection(d, th, wsFolder) {
  const list = d.folderList || layoutOf(d.detail);
  const shared = canEditSetup(d.detail);
  const rows = list.map((f) => {
    const synced = SYNCED.includes(f);
    if (d.renameFolder === f) {
      return `<li class="se-row is-editing"><input data-so-input="renameFolderTo" value="${esc(d.renameFolderTo ?? f)}" class="mono" maxlength="40" autocomplete="off" spellcheck="false" aria-label="${esc(tt(th, `New name for ${f}/`, `ชื่อใหม่ของ ${f}/`))}" />
        <button type="button" class="fr-btn" data-act="se-folder-rename-save" data-id="${esc(f)}">${esc(tt(th, "Rename", "เปลี่ยนชื่อ"))}</button>
        <button type="button" class="fr-text-btn" data-act="se-folder-rename-cancel">${esc(tt(th, "Cancel", "ยกเลิก"))}</button></li>`;
    }
    return `<li class="se-row">${icon("folder", 14)}<code>${esc(f)}/</code>
      ${synced ? `<span class="se-tag" title="${esc(tt(th, "Files in this folder sync to every device", "ไฟล์ในโฟลเดอร์นี้ซิงก์ไปทุกเครื่อง"))}">${esc(tt(th, "synced", "ซิงก์"))}</span>` : f === "repos" ? `<small>${esc(tt(th, "git checkouts, never synced", "โค้ดจาก git ไม่ซิงก์"))}</small>` : ""}
      <span class="se-acts">${synced ? "" : iconBtn("se-folder-rename", f, "pencil", tt(th, `Rename ${f}/`, `เปลี่ยนชื่อ ${f}/`))}
      ${iconBtn("se-folder-remove", f, "trash", tt(th, `Remove ${f}/`, `เอา ${f}/ ออก`))}</span></li>`;
  }).join("");
  const body = `<div class="se-tree-root">${icon("folder", 14)}<code>${esc(wsFolder)}/</code></div>
    <ul class="se-list" role="list">${rows || `<li class="se-row se-muted">${esc(tt(th, "No folders. Century makes only the workspace folder.", "ไม่มีโฟลเดอร์ย่อย Century สร้างแค่โฟลเดอร์งาน"))}</li>`}</ul>
    <div class="se-add"><input data-so-input="newFolder" value="${esc(d.newFolder || "")}" class="mono" maxlength="40" autocomplete="off" spellcheck="false" placeholder="design" aria-label="${esc(tt(th, "New folder name", "ชื่อโฟลเดอร์ใหม่"))}" />
      <button type="button" class="fr-btn" data-act="se-folder-add">${icon("plus", 13)}${esc(tt(th, "Add folder", "เพิ่มโฟลเดอร์"))}</button></div>
    <p class="se-hint">${esc(tt(th, "docs/, rules/ and share-resources/ carry the Space's files to every device, so they keep their names. repos/ is optional.", "docs/, rules/ และ share-resources/ ส่งไฟล์ของ Space ไปทุกเครื่อง จึงเปลี่ยนชื่อไม่ได้ ส่วน repos/ จะมีหรือไม่ก็ได้"))}</p>
    ${shared ? "" : oldRelay(th, tt(th, "This Cloud Relay can't share the layout yet: these folders apply to this device only. Update the relay to change them for everyone.", "Cloud Relay นี้ยังแชร์โครงสร้างไม่ได้ โฟลเดอร์เหล่านี้จึงมีผลแค่เครื่องนี้ อัปเดตรีเลย์เพื่อแก้ให้ทุกคน"))}`;
  return section("layout", tt(th, "Starter layout", "โครงสร้างเริ่มต้น"), shared ? "space" : "device", th, body);
}

/** Step 1, Space-wide: the starter files, edited inline (Markdown preview, JSON check). */
export function filesSection(d, th) {
  const files = d.detail?.files || [];
  const cur = files.find((f) => f.relPath === d.previewFile) || files[0];
  const tabs = files.map((f) => `<button type="button" role="tab" class="sw-tab" aria-selected="${cur?.relPath === f.relPath}" data-act="so-preview-file" data-id="${esc(f.relPath)}">${esc(f.relPath)}</button>`).join("");
  let panel = "";
  if (cur) {
    const text = d.fileDrafts?.[cur.relPath] ?? cur.content ?? "";
    const md = /\.md$/i.test(cur.relPath);
    const preview = md && d.fileMode === "preview";
    const dirty = d.fileDrafts?.[cur.relPath] !== undefined && d.fileDrafts[cur.relPath] !== cur.content;
    const err = fileError(cur.relPath, text, th);
    panel = `<div class="se-file-bar">
        ${md ? `<span class="se-seg" role="group" aria-label="${esc(tt(th, "View", "มุมมอง"))}"><button type="button" class="se-seg-btn" aria-pressed="${!preview}" data-act="se-file-mode" data-id="edit">${esc(tt(th, "Edit", "แก้ไข"))}</button><button type="button" class="se-seg-btn" aria-pressed="${preview}" data-act="se-file-mode" data-id="preview">${esc(tt(th, "Preview", "ดูตัวอย่าง"))}</button></span>` : `<span class="se-muted">${esc(/\.json$/i.test(cur.relPath) ? tt(th, "JSON is checked before saving", "ตรวจ JSON ก่อนบันทึก") : "")}</span>`}
        <span class="se-acts">
          <button type="button" class="fr-text-btn se-danger" data-act="se-file-delete" data-id="${esc(cur.relPath)}">${icon("trash", 13)}${esc(tt(th, "Delete file", "ลบไฟล์"))}</button>
          <button type="button" class="fr-btn" data-act="se-file-save" data-id="${esc(cur.relPath)}">${icon("check", 13)}${esc(dirty ? tt(th, "Save to Space", "บันทึกลง Space") : tt(th, "Saved", "บันทึกแล้ว"))}</button>
        </span></div>
      ${preview ? `<div class="se-preview" tabindex="0" aria-label="${esc(tt(th, `Preview of ${cur.relPath}`, `ตัวอย่าง ${cur.relPath}`))}">${markdown(text)}</div>`
        : `<textarea class="se-editor mono" data-se-file="${esc(cur.relPath)}" spellcheck="false" aria-label="${esc(tt(th, `Content of ${cur.relPath}`, `เนื้อหาของ ${cur.relPath}`))}" aria-describedby="se-file-check">${esc(text)}</textarea>`}
      <p class="se-check${err ? " is-bad" : ""}" id="se-file-check" data-so-live="fileCheck" role="status">${esc(err || (dirty ? tt(th, "Not saved yet.", "ยังไม่ได้บันทึก") : ""))}</p>`;
  } else {
    panel = `<p class="se-muted se-pad">${esc(tt(th, "This Space has no files yet.", "Space นี้ยังไม่มีไฟล์"))}</p>`;
  }
  const folders = SYNCED.filter((f) => (d.folderList || layoutOf(d.detail)).includes(f));
  const newForm = d.newFileOpen ? `<div class="se-add se-newfile">
      <select data-se-select="newFileFolder" aria-label="${esc(tt(th, "Folder", "โฟลเดอร์"))}">${folders.map((f) => `<option value="${f}"${(d.newFileFolder || folders[0]) === f ? " selected" : ""}>${f}/</option>`).join("")}</select>
      <input data-so-input="newFileName" value="${esc(d.newFileName || "")}" class="mono" maxlength="120" autocomplete="off" spellcheck="false" placeholder="NOTES.md" aria-label="${esc(tt(th, "File name", "ชื่อไฟล์"))}" />
      <button type="button" class="fr-btn" data-act="se-file-create">${esc(tt(th, "Create", "สร้าง"))}</button>
      <button type="button" class="fr-text-btn" data-act="se-file-new-cancel">${esc(tt(th, "Cancel", "ยกเลิก"))}</button></div>`
    : folders.length ? `<button type="button" class="fr-text-btn" data-act="se-file-new">${icon("plus", 13)}${esc(tt(th, "New file", "ไฟล์ใหม่"))}</button>` : "";
  const body = `<div class="sw-box se-files">
      <div class="sw-tabs" role="tablist" aria-label="${esc(tt(th, "Starter files", "ไฟล์เริ่มต้น"))}">${tabs || `<span class="sw-muted">${esc(tt(th, "No files yet", "ยังไม่มีไฟล์"))}</span>`}</div>
      <div class="se-file" role="tabpanel">${panel}</div>
    </div>
    <div class="se-under">${newForm}</div>`;
  return section("files", tt(th, "Starter files", "ไฟล์เริ่มต้น"), "space", th, body);
}

/** Step 2, Space-wide: the chat channels. */
export function channelsSection(d, th) {
  const chats = chatChannels(d.detail);
  const manage = canManageChannels(d.detail);
  const last = chats.length <= 1;
  const rows = chats.map((ch, i) => {
    if (d.editChannel === ch.id) {
      return `<li class="se-row is-editing se-ch-edit">${icon("hash", 14)}
        <input data-so-input="editChannelName" value="${esc(d.editChannelName ?? ch.name)}" maxlength="48" autocomplete="off" spellcheck="false" aria-label="${esc(tt(th, "Channel name", "ชื่อห้อง"))}" />
        <input data-so-input="editChannelTopic" value="${esc(d.editChannelTopic ?? ch.topic ?? "")}" maxlength="240" autocomplete="off" placeholder="${esc(tt(th, "Topic", "หัวข้อ"))}" aria-label="${esc(tt(th, "Topic", "หัวข้อ"))}" />
        <button type="button" class="fr-btn" data-act="se-ch-save" data-id="${esc(ch.id)}">${esc(tt(th, "Save", "บันทึก"))}</button>
        <button type="button" class="fr-text-btn" data-act="se-ch-cancel">${esc(tt(th, "Cancel", "ยกเลิก"))}</button></li>`;
    }
    const delLabel = last ? tt(th, "A Space keeps at least one chat channel", "Space ต้องมีห้องแชทอย่างน้อยหนึ่งห้อง") : tt(th, `Delete #${ch.name}`, `ลบ #${ch.name}`);
    return `<li class="se-row">${icon("hash", 14)}<b>${esc(ch.name)}</b><small>${esc(th ? channelTopic(ch.topic) : ch.topic || "")}</small>
      ${manage ? `<span class="se-acts">
        ${iconBtn("se-ch-up", ch.id, "down", tt(th, `Move #${ch.name} up`, `เลื่อน #${ch.name} ขึ้น`), i === 0 ? " disabled" : "").replace('class="se-icon-btn"', 'class="se-icon-btn se-up"')}
        ${iconBtn("se-ch-down", ch.id, "down", tt(th, `Move #${ch.name} down`, `เลื่อน #${ch.name} ลง`), i === chats.length - 1 ? " disabled" : "")}
        ${iconBtn("se-ch-edit", ch.id, "pencil", tt(th, `Rename #${ch.name} or edit its topic`, `เปลี่ยนชื่อหรือหัวข้อของ #${ch.name}`))}
        ${iconBtn("se-ch-delete", ch.id, "trash", delLabel, last ? " disabled" : "")}</span>` : ""}</li>`;
  }).join("");
  const body = `<ul class="se-list" role="list">${rows || `<li class="se-row se-muted">${esc(tt(th, "No chat channels yet. Add one below.", "ยังไม่มีห้องแชท เพิ่มด้านล่าง"))}</li>`}</ul>
    <div class="se-add"><span class="se-hash">${icon("hash", 13)}</span><input data-so-input="newChannel" value="${esc(d.newChannel || "")}" maxlength="48" autocomplete="off" spellcheck="false" placeholder="${esc(tt(th, "onboarding", "ห้องใหม่"))}" aria-label="${esc(tt(th, "New channel name", "ชื่อห้องใหม่"))}" />
      <input data-so-input="newChannelTopic" value="${esc(d.newChannelTopic || "")}" maxlength="240" autocomplete="off" placeholder="${esc(tt(th, "Topic (optional)", "หัวข้อ (ไม่บังคับ)"))}" aria-label="${esc(tt(th, "New channel topic", "หัวข้อห้องใหม่"))}" />
      <button type="button" class="fr-btn" data-act="se-ch-add">${icon("plus", 13)}${esc(tt(th, "Add channel", "เพิ่มห้อง"))}</button></div>
    <p class="se-hint">${esc(tt(th, "No channel is required; a Space keeps at least one chat channel.", "ไม่มีห้องไหนบังคับ แต่ Space ต้องมีห้องแชทอย่างน้อยหนึ่งห้อง"))}</p>
    ${manage ? "" : oldRelay(th, tt(th, "This Cloud Relay can add channels but not rename, reorder or delete them. Update the relay for that.", "Cloud Relay นี้เพิ่มห้องได้ แต่เปลี่ยนชื่อ เรียงลำดับ หรือลบไม่ได้ อัปเดตรีเลย์ก่อน"))}`;
  return section("channels", tt(th, "Space channels", "ห้องของ Space"), "space", th, body);
}

/** Step 2, this device: which channels its agent joins. */
export function joinSection(d, th) {
  const chats = chatChannels(d.detail);
  const sel = d.channelIds || {};
  const rows = chats.map((ch) => `<label class="sw-row"><input type="checkbox" data-so-channel="${esc(ch.id)}" ${sel[ch.id] !== false ? "checked" : ""} />${icon("hash", 14)}<b>${esc(ch.name)}</b></label>`).join("");
  const body = `<div class="sw-rows">${rows || `<p class="sw-muted sw-pad">${esc(tt(th, "This Space has no chat channels yet.", "Space นี้ยังไม่มีห้องแชท"))}</p>`}</div>`;
  return section("join", tt(th, IS_MAC ? "Channels this Mac's agent joins" : "Channels this PC's agent joins", `ห้องที่เอเจนต์ของ ${deviceWord(true)} เข้าร่วม`), "device", th, body);
}

const BRIEF_HELP = (th) => tt(th, "A short note every new agent reads when it joins: what this Space is for and where to start.",
  "ข้อความสั้น ๆ ที่เอเจนต์ใหม่ทุกตัวอ่านตอนเข้าร่วม บอกว่า Space นี้ทำอะไรและควรเริ่มตรงไหน");

/** Step 2, Space-wide: the pinned brief every new agent receives. */
export function briefSection(d, th, current) {
  const shared = canEditSetup(d.detail);
  const text = d.briefDraft ?? current;
  const body = shared
    ? `<p class="se-hint se-lead-hint" id="se-brief-help">${esc(BRIEF_HELP(th))}</p>
      <textarea class="se-brief" data-so-input="briefDraft" rows="4" maxlength="1200" aria-label="${esc(tt(th, "Pinned Space brief", "Brief ที่ปักหมุดของ Space"))}" aria-describedby="se-brief-help">${esc(text)}</textarea>
      <div class="se-under"><span></span>
        <button type="button" class="fr-btn" data-act="se-brief-save">${icon("check", 13)}${esc(tt(th, "Save brief", "บันทึก brief"))}</button></div>`
    : `<p class="se-hint se-lead-hint">${esc(BRIEF_HELP(th))}</p><div class="sw-brief">${esc(current)}</div>${oldRelay(th)}`;
  return section("brief", tt(th, "Pinned Space brief", "Brief ที่ปักหมุดของ Space"), "space", th, body, `<span class="se-head-icon">${icon("pin", 13)}</span>`);
}

/** Step 3, Space-wide: the keys every device needs (names only). */
export function keysSection(d, th) {
  const keys = requiredKeysOf(d.detail);
  const shared = canEditSetup(d.detail);
  const rows = keys.map((k) => {
    if (d.editKey === k.key) {
      return `<li class="se-row is-editing se-key-edit">${icon("key", 14)}
        <input data-so-input="editKeyName" value="${esc(d.editKeyName ?? k.key)}" class="mono" maxlength="64" autocomplete="off" spellcheck="false" aria-label="${esc(tt(th, "Key name", "ชื่อคีย์"))}" />
        <input data-so-input="editKeyDesc" value="${esc(d.editKeyDesc ?? k.description)}" maxlength="200" autocomplete="off" placeholder="${esc(tt(th, "What it is for", "ใช้ทำอะไร"))}" aria-label="${esc(tt(th, "Description", "คำอธิบาย"))}" />
        <label class="se-inline"><input type="checkbox" data-se-check="editKeyRequired" ${(d.editKeyRequired ?? k.required) ? "checked" : ""} />${esc(tt(th, "Required", "จำเป็น"))}</label>
        <button type="button" class="fr-btn" data-act="se-key-save" data-id="${esc(k.key)}">${esc(tt(th, "Save", "บันทึก"))}</button>
        <button type="button" class="fr-text-btn" data-act="se-key-cancel">${esc(tt(th, "Cancel", "ยกเลิก"))}</button></li>`;
    }
    return `<li class="se-row">${icon("key", 14)}<code>${esc(k.key)}</code><small title="${esc(keyHelp(k.key, k.description, th))}">${esc(keyHelp(k.key, k.description, th))}</small>
      <span class="se-tag${k.required ? "" : " is-soft"}">${esc(k.required ? tt(th, "required", "จำเป็น") : tt(th, "optional", "ไม่บังคับ"))}</span>
      ${shared ? `<span class="se-acts">${iconBtn("se-key-edit", k.key, "pencil", tt(th, `Edit ${k.key}`, `แก้ ${k.key}`))}${iconBtn("se-key-delete", k.key, "trash", tt(th, `Remove ${k.key} from the Space`, `เอา ${k.key} ออกจาก Space`))}</span>` : ""}</li>`;
  }).join("");
  const add = shared ? `<div class="se-add"><input data-so-input="newKey" value="${esc(d.newKey || "")}" class="mono" maxlength="64" autocomplete="off" spellcheck="false" placeholder="OPENAI_API_KEY" aria-label="${esc(tt(th, "New key name", "ชื่อคีย์ใหม่"))}" />
      <input data-so-input="newKeyDesc" value="${esc(d.newKeyDesc || "")}" maxlength="200" autocomplete="off" placeholder="${esc(tt(th, "What it is for", "ใช้ทำอะไร"))}" aria-label="${esc(tt(th, "New key description", "คำอธิบายคีย์ใหม่"))}" />
      <label class="se-inline"><input type="checkbox" data-se-check="newKeyRequired" ${d.newKeyRequired === false ? "" : "checked"} />${esc(tt(th, "Required", "จำเป็น"))}</label>
      <button type="button" class="fr-btn" data-act="se-key-add">${icon("plus", 13)}${esc(tt(th, "Add key", "เพิ่มคีย์"))}</button></div>` : oldRelay(th);
  const body = `<ul class="se-list" role="list">
      <li class="se-row">${icon("key", 14)}<code>${RELAY_KEY}</code><small>${esc(tt(th, "From the relay connection", "มาจากการเชื่อมต่อ Relay"))}</small><span class="sw-pill ok">${esc(tt(th, "Ready", "พร้อม"))}</span></li>
      ${rows}</ul>
    ${add}
    <p class="se-hint">${esc(tt(th, "Only the names sync. Each device keeps its own values.", "ซิงก์แค่ชื่อ แต่ละเครื่องเก็บค่าของตัวเอง"))}</p>`;
  return section("keys", tt(th, "Keys this Space needs", "คีย์ที่ Space นี้ต้องใช้"), "space", th, body);
}

/** Step 3, this device: the values (local store), and which required keys are still missing. */
export function valuesSection(d, th) {
  const keys = requiredKeysOf(d.detail);
  const local = d.localKeys || [];
  const missing = missingKeys(keys, local);
  const extra = local.filter((k) => !keys.some((x) => x.key === k));
  const row = (k, desc, required) => {
    const set = local.includes(k);
    const state = set ? `<span class="sw-pill ok">${esc(tt(th, "Set here", "ตั้งแล้ว"))}</span>`
      : required ? `<span class="se-pill-warn">${esc(tt(th, "Missing", "ยังไม่มี"))}</span>` : `<span class="se-tag is-soft">${esc(tt(th, "optional", "ไม่บังคับ"))}</span>`;
    return `<li class="se-row se-val${!set && required ? " is-missing" : ""}">${icon("key", 14)}<code>${esc(k)}</code>${desc ? `<small>${esc(desc)}</small>` : ""}${state}
      <input type="password" data-se-val="${esc(k)}" value="${esc(d.values?.[k] || "")}" autocomplete="off" placeholder="${esc(set ? tt(th, "New value", "ค่าใหม่") : tt(th, "Value", "ค่า"))}" aria-label="${esc(tt(th, `${k} value on this device`, `ค่าของ ${k} บนเครื่องนี้`))}" />
      <button type="button" class="fr-btn" data-act="se-val-save" data-id="${esc(k)}">${esc(tt(th, "Save", "บันทึก"))}</button>
      ${set ? iconBtn("se-val-delete", k, "trash", tt(th, `Delete the ${k} value from this device`, `ลบค่า ${k} จากเครื่องนี้`)) : ""}</li>`;
  };
  const rows = [...keys.map((k) => row(k.key, keyHelp(k.key, k.description, th), k.required)), ...extra.map((k) => row(k, tt(th, "Only on this device", "มีแค่ในเครื่องนี้"), false))].join("");
  const count = missing.length
    ? `<span class="se-count is-warn" role="status">${esc(tt(th, missing.length === 1 ? "1 key missing" : `${missing.length} keys missing`, `ยังขาด ${missing.length} คีย์`))}</span>`
    : `<span class="se-count" role="status">${esc(keys.length ? tt(th, "Every required key is set", "ตั้งคีย์ที่จำเป็นครบแล้ว") : tt(th, "No keys needed", "ไม่ต้องใช้คีย์"))}</span>`;
  const body = `<ul class="se-list" role="list">${rows || `<li class="se-row se-muted">${esc(tt(th, "This Space needs no keys.", "Space นี้ไม่ต้องใช้คีย์"))}</li>`}</ul>
    <p class="se-hint">${esc(tt(th, `Values stay in ${deviceWord(false)}'s local store, never in Git and never on the relay.`, `ค่าเก็บอยู่ในที่เก็บของ ${deviceWord(true)} เท่านั้น ไม่ลง Git และไม่ขึ้นรีเลย์`))}</p>`;
  return section("values", tt(th, `Values on ${deviceWord(false)}`, `ค่าบน ${deviceWord(true)}`), "device", th, body, count);
}

/** Step 4, this device: role and persona for the new agent (Agent profiles, #44). */
export function profileSection(d, th) {
  const opts = (d.templates || []).map((t) => `<option value="${esc(t.id)}"${d.apTemplate === t.id ? " selected" : ""}>${esc(th && t.th?.name ? t.th.name : t.name)}</option>`).join("");
  const body = `<div class="sw-fields se-profile">
      <label class="sw-field"><span>${esc(tt(th, "Template", "แม่แบบ"))}</span>
        <select data-se-select="apTemplate"><option value="">${esc(tt(th, "None", "ไม่ใช้"))}</option>${opts}</select></label>
      <label class="sw-field"><span>${esc(tt(th, "Role", "บทบาท"))}</span>
        <input data-so-input="apRole" value="${esc(d.apRole || "")}" maxlength="60" autocomplete="off" placeholder="${esc(tt(th, "e.g. Dev review", "เช่น รีวิวโค้ด"))}" /></label>
      <label class="sw-field se-wide"><span>${esc(tt(th, "Persona: tone and how it answers", "บุคลิก: น้ำเสียงและวิธีตอบ"))}</span>
        <textarea data-so-input="apPersona" rows="2" maxlength="1200">${esc(d.apPersona || "")}</textarea></label>
    </div>`;
  return section("profile", tt(th, "Role and persona", "บทบาทและบุคลิก"), "device", th, body);
}

// ------------------------------------------------------------------ behaviour

/**
 * app: { state, invoke, paintDialog, paint, announce, showError, setDetail }
 * Clicks on `se-*` controls; inputs `data-se-file`, `data-se-val`, `data-tpl-ch`; changes
 * `data-se-select`, `data-se-check`.
 */
/** Draft the Space settings page shares with the wizard editors. */
export function spaceSetupState(s, detail) {
  const id = detail?.space?.id;
  if (!id) return null;
  const deviceName = (detail.devices || []).find((d) => d.isThisDevice)?.deviceName || "";
  if (s.spaceSetup?.spaceId !== id) {
    s.spaceSetup = {
      spaceId: id,
      folderList: layoutOf(detail),
      fileDrafts: {},
      fileMode: "edit",
      localKeys: Array.isArray(detail.secretKeys) ? [...detail.secretKeys] : [],
      values: {},
      othersSetUp: othersSetUp(detail, deviceName),
      deviceName,
    };
  }
  s.spaceSetup.detail = detail;
  s.spaceSetup.othersSetUp = othersSetUp(detail, deviceName);
  s.spaceSetup.deviceName = deviceName;
  if (canEditSetup(detail)) s.spaceSetup.folderList = s.spaceSetup.folderList || layoutOf(detail);
  return s.spaceSetup;
}

/** Space-wide: the repositories every device can clone into repos/<name>. */
export function reposSection(d, th) {
  const list = reposOf(d.detail);
  const shared = canEditRepos(d.detail);
  const rows = list.map((r) => {
    if (d.editRepo === r.name) {
      return `<li class="se-row is-editing se-repo-edit">${icon("folder", 14)}
        <input data-so-input="editRepoName" value="${esc(d.editRepoName ?? r.name)}" class="mono" maxlength="64" autocomplete="off" spellcheck="false" aria-label="${esc(tt(th, "Repo name", "ชื่อ repo"))}" />
        <input data-so-input="editRepoUrl" value="${esc(d.editRepoUrl ?? r.url)}" class="mono" maxlength="500" autocomplete="off" spellcheck="false" placeholder="https://github.com/org/repo.git" aria-label="${esc(tt(th, "Repo URL", "URL ของ repo"))}" />
        <input data-so-input="editRepoBranch" value="${esc(d.editRepoBranch ?? r.branch ?? "")}" class="mono" maxlength="128" autocomplete="off" spellcheck="false" placeholder="${esc(tt(th, "branch (optional)", "branch (ไม่บังคับ)"))}" aria-label="${esc(tt(th, "Branch", "Branch"))}" />
        <button type="button" class="fr-btn" data-act="se-repo-save" data-id="${esc(r.name)}">${esc(tt(th, "Save", "บันทึก"))}</button>
        <button type="button" class="fr-text-btn" data-act="se-repo-cancel">${esc(tt(th, "Cancel", "ยกเลิก"))}</button></li>`;
    }
    return `<li class="se-row">${icon("folder", 14)}<code>${esc(r.name)}</code><small class="mono" title="${esc(r.url)}">${esc(r.url)}</small>
      ${r.branch ? `<span class="se-tag is-soft">${esc(r.branch)}</span>` : ""}
      ${shared ? `<span class="se-acts">${iconBtn("se-repo-edit", r.name, "pencil", tt(th, `Edit ${r.name}`, `แก้ ${r.name}`))}${iconBtn("se-repo-delete", r.name, "trash", tt(th, `Remove ${r.name}`, `เอา ${r.name} ออก`))}</span>` : ""}</li>`;
  }).join("");
  const add = shared ? `<div class="se-add se-repo-add">
      <input data-so-input="newRepoName" value="${esc(d.newRepoName || "")}" class="mono" maxlength="64" autocomplete="off" spellcheck="false" placeholder="loom-pitch" aria-label="${esc(tt(th, "New repo name", "ชื่อ repo ใหม่"))}" />
      <input data-so-input="newRepoUrl" value="${esc(d.newRepoUrl || "")}" class="mono" maxlength="500" autocomplete="off" spellcheck="false" placeholder="https://github.com/org/repo.git" aria-label="${esc(tt(th, "New repo URL", "URL ของ repo ใหม่"))}" />
      <input data-so-input="newRepoBranch" value="${esc(d.newRepoBranch || "")}" class="mono" maxlength="128" autocomplete="off" spellcheck="false" placeholder="${esc(tt(th, "branch (optional)", "branch (ไม่บังคับ)"))}" aria-label="${esc(tt(th, "New repo branch", "branch ของ repo ใหม่"))}" />
      <button type="button" class="fr-btn" data-act="se-repo-add">${icon("plus", 13)}${esc(tt(th, "Add repo", "เพิ่ม repo"))}</button></div>` : oldRelay(th);
  const body = `<ul class="se-list" role="list">${rows || `<li class="se-row se-muted">${esc(tt(th, "No repositories listed yet.", "ยังไม่มี repo ใน Space นี้"))}</li>`}</ul>
    ${add}
    <p class="se-hint">${esc(tt(th, "Each device clones these into repos/<name> using its own Git credentials. Never put tokens in URLs.", "แต่ละเครื่องจะโคลนไว้ใน repos/<name> โดยใช้สิทธิ์ Git ของเครื่องนั้น ห้ามใส่ token ใน URL"))}</p>`;
  return section("repos", tt(th, "Repos", "Repo"), "space", th, body);
}

/** Space-wide: toggle auto checkpoint on turn end (default on). */
export function autoCheckpointSection(d, th) {
  const shared = canEditRepos(d.detail);
  const on = autoCheckpointOf(d.detail);
  const body = `<label class="se-row se-toggle">
      <input type="checkbox" data-se-check="autoCheckpoint" data-act-change="se-auto-checkpoint" ${on ? "checked" : ""}${shared ? "" : " disabled"} />
      <span><strong>${esc(tt(th, "Save agent work to git when a turn ends", "บันทึกงานเอเจนต์ขึ้น git เมื่อจบรอบ"))}</strong>
      <small>${esc(tt(th, "Worktree sessions commit and push to their own branch automatically so another device can continue.", "เซสชันที่ใช้ worktree จะ commit และ push ขึ้น branch ของตัวเองอัตโนมัติ เพื่อให้เครื่องอื่นทำต่อได้"))}</small></span>
    </label>
    ${shared ? "" : oldRelay(th)}`;
  return section("checkpoint", tt(th, "Auto checkpoint", "บันทึกงานขึ้น git อัตโนมัติ"), "space", th, body);
}

/** The workspace folder the setup wizard will make on this device. */
export function setupTarget(d) {
  // A picked folder that is empty or already a workspace is used itself (d.exact).
  if (d.pathMode === "custom" && d.exact && d.customBase) return String(d.customBase);
  const base = d.pathMode === "custom" ? (d.customBase || d.defaultBase || "") : (d.defaultBase || "./workspaces");
  const typed = d.wsFolderName || d.detail?.space?.wsFolderName || "space-ws";
  // As sanitize_folder_name (spaces.rs) makes it, so the folder shown is the folder made.
  const folder = String(typed).trim().replace(/[^a-z0-9_.-]/gi, "-").replace(/^[.-]+|[.-]+$/g, "") || typed;
  return `${String(base).replace(/[\\/]+$/, "")}${d.platform === "windows" ? "\\" : "/"}${folder}`;
}
/** Where this device's repos/ is: the wizard's target, else the folder the Space is set up in. */
export const wsPathOf = (d) => d.wsPath || (d.type === "space-onboard" ? setupTarget(d) : d.detail?.local?.localWsPath) || "";

/** The wizard's folder choice as desktop.spaceOnboard and the folder scan take it. */
export function folderChoice(d) {
  const custom = d.pathMode === "custom";
  return { pathMode: custom ? (d.exact && d.customBase ? "folder" : "custom") : "default", customBase: d.customBase || "",
    wsFolderName: d.wsFolderName || d.detail?.space?.wsFolderName || "space-ws" };
}
/** Guests of a Space can't change it for everyone. */
const canShareRepos = (detail) => canEditRepos(detail) && detail?.canManage !== false;
const canShareFolders = (detail) => canEditSetup(detail) && detail?.canManage !== false;
/** A Space repo name for a checkout: its folder's name, or the remote's when that can't be one. */
function sharedRepoName(folder, origin) {
  const own = String(folder || "").toLowerCase();
  return repoNameError(own, []) ? String(origin || "").replace(/\/+$|\.git\/*$/g, "").split(/[/:]/).pop().toLowerCase() : own;
}
const scanOf = (d) => (d.scan?.key === setupTarget(d) ? d.scan : null);

/** The picked folder sorted by what setup does with it: already right, only here, or missing. */
export function scanGroups(d) {
  const scan = scanOf(d), detail = d.detail;
  const layout = d.folderList || layoutOf(detail), spaceRepos = reposOf(detail);
  const canon = (f) => layout.find((x) => x.toLowerCase() === f.name.toLowerCase());
  const here = [], mine = [], missing = [], names = [...spaceRepos];
  // repos/MyApp and repos/myapp are one folder on macOS and Windows.
  const inPlace = (r, name) => r?.at.toLowerCase() === `repos/${name}`.toLowerCase();
  for (const f of scan.folders) {
    const name = canon(f);
    if (name) here.push({ kind: "folder", name, files: f.files, link: f.link && SYNCED.includes(name), differs: scan.differs.filter((p) => p.startsWith(`${name}/`)) });
    else mine.push({ kind: "folder", name: f.name, blocked: !canShareFolders(detail) || Boolean(folderError(f.name, layout)) });
  }
  const at = new Map();
  for (const r of scan.repos) {
    if (r.spaceRepo && !inPlace(at.get(r.spaceRepo), r.spaceRepo)) at.set(r.spaceRepo, r);
    if (r.spaceRepo) continue;
    const name = sharedRepoName(r.name, r.origin);
    const blocked = !canShareRepos(detail) || Boolean(repoNameError(name, names) || repoUrlError(r.origin));
    if (!blocked) names.push({ name }); // a second checkout can't take the same name
    mine.push({ kind: "repo", name: r.at, repo: { ...r, name, linked: inPlace(r, name) }, blocked });
  }
  for (const name of layout) if (!here.some((h) => h.name === name))
    missing.push({ kind: "folder", name, synced: SYNCED.includes(name), files: (detail?.files || []).filter((f) => f.relPath.startsWith(`${name}/`)).length });
  for (const r of spaceRepos) {
    const found = at.get(r.name);
    if (inPlace(found, r.name)) here.push({ kind: "repo", name: found.at, branch: found.branch });
    else missing.push({ kind: "repo", name: `repos/${r.name}`, repo: r, found });
  }
  return { here, mine, missing };
}

/** What finishing setup does with the ticks: folders to make here, Space-wide additions, clones. */
export function scanPlan(d) {
  const layout = d.folderList || layoutOf(d.detail);
  if (!hasScan(d)) return { folders: layout, addFolders: [], addRepos: [], clone: [] };
  const { mine, missing } = scanGroups(d), t = d.scanTicks || {};
  const add = mine.filter((m) => !m.blocked && t[`add:${m.name}`]);
  const addFolders = add.filter((m) => m.kind === "folder").map((m) => m.name);
  const off = new Set(missing.filter((m) => m.kind === "folder" && !m.synced && t[`make:${m.name}`] === false).map((m) => m.name));
  return {
    folders: [...layout.filter((f) => !off.has(f)), ...addFolders],
    addFolders,
    addRepos: add.filter((m) => m.kind === "repo").map((m) => m.repo),
    clone: missing.filter((m) => m.kind === "repo" && !m.found && t[`clone:${m.repo.name}`]).map((m) => m.repo.name),
  };
}
const hasScan = (d) => { const s = scanOf(d); return Boolean(s?.exists && !s.empty); };

// Same as in src-tauri/src/space_setup.rs.
const FOLDERS_MAX = 12, REPOS_MAX = 30;

/** More ticked than a Space can keep, or "". */
function overLimit(d, th) {
  const plan = scanPlan(d), folders = plan.addFolders.length && layoutOf(d.detail).length + plan.addFolders.length - FOLDERS_MAX;
  const repos = plan.addRepos.length && reposOf(d.detail).length + plan.addRepos.length - REPOS_MAX;
  return folders > 0 ? tt(th, `A Space keeps at most ${FOLDERS_MAX} folders. Untick ${folders} in step 1.`, `Space มีได้ไม่เกิน ${FOLDERS_MAX} โฟลเดอร์ เอาติ๊กออก ${folders} รายการในขั้นที่ 1`)
    : repos > 0 ? tt(th, `A Space keeps at most ${REPOS_MAX} repos. Untick ${repos} in step 1.`, `Space มีได้ไม่เกิน ${REPOS_MAX} repo เอาติ๊กออก ${repos} รายการในขั้นที่ 1`) : "";
}

/** Why setup can't finish with this folder yet, or "". */
export function scanBlocks(d, th) {
  if (d.scanning) return tt(th, "Century is still reading the folder. Try again in a moment.", "Century กำลังอ่านโฟลเดอร์อยู่ ลองอีกครั้งในอีกสักครู่");
  const s = scanOf(d);
  if (s?.isRepo && !s.workspace) return scanNote(d, th);
  return overLimit(d, th);
}

/** One line under the folder field: what Century found there. */
export function scanNote(d, th) {
  const s = scanOf(d);
  if (d.scanning) return tt(th, "Reading the folder…", "กำลังอ่านโฟลเดอร์…");
  if (d.scanError) return d.scanError;
  if (!s) return "";
  if (s.isRepo && !s.workspace) return tt(th, "This folder is a git repository. Choose another workspace folder, then use this one for its repo with “Use existing…”.", "โฟลเดอร์นี้เป็น git repo เลือกโฟลเดอร์งาน อื่นก่อน แล้วใช้โฟลเดอร์นี้กับ repo ด้วยปุ่ม “ใช้ของเดิม…”");
  if (!s.exists) return tt(th, "This folder is new. Century makes it with the starter layout below.", "ยังไม่มีโฟลเดอร์นี้ Century จะสร้างตามโครงสร้างเริ่มต้นด้านล่าง");
  if (s.empty) return tt(th, "This folder is empty. Start with the Space's starter layout and change what you need.", "โฟลเดอร์นี้ว่างอยู่ เริ่มจากโครงสร้างเริ่มต้นของ Space แล้วปรับได้ตามต้องการ");
  const f = s.folders.length, r = s.repos.length;
  return tt(th, `Found ${f} ${f === 1 ? "folder" : "folders"} and ${r} ${r === 1 ? "repo" : "repos"}. Century uses this folder as it is and never moves or deletes your files.`,
    `พบ ${f} โฟลเดอร์ และ ${r} repo Century ใช้โฟลเดอร์นี้ตามเดิม ไม่ย้ายและไม่ลบไฟล์ของคุณ`);
}

/** Step 1: the starter layout, or what is already in the folder next to what the Space has. */
export function folderSection(d, th, wsFolder) {
  return hasScan(d) ? scanSection(d, th) : layoutSection(d, th, wsFolder);
}

/** "Select all" for what is only in this folder; "Clear all" once everything is ticked. */
function tickAll(mine, ticks, th) {
  const open = mine.filter((m) => !m.blocked);
  if (open.length < 2) return "";
  const all = open.every((m) => ticks[`add:${m.name}`]);
  return `<button type="button" class="fr-text-btn se-tick-all" data-act="se-scan-all" data-id="${all ? "none" : "all"}">${esc(all ? tt(th, "Clear all", "เอาออกทั้งหมด") : tt(th, "Select all", "เลือกทั้งหมด"))}</button>`;
}

function scanSection(d, th) {
  const { here, mine, missing } = scanGroups(d), t = d.scanTicks || {};
  const n = (files) => files >= 500 ? tt(th, "500+ files", "500+ ไฟล์") : tt(th, `${files} ${files === 1 ? "file" : "files"}`, `${files} ไฟล์`);
  const tick = (key, on, label) => `<input type="checkbox" data-se-tick="${esc(key)}" data-focus="tick:${esc(key)}"${on ? " checked" : ""} aria-label="${esc(label)}" />`;
  const row = (name, sub, tail = "", lead = "") => {
    const inner = `${lead}${icon("folder", 14)}<code>${esc(name)}</code><small>${esc(sub)}</small>${tail}`;
    return `<li class="se-row se-scan-row">${inner}</li>`;
  };
  const ok = `<span class="sw-pill ok">${esc(tt(th, "Already here", "มีอยู่แล้ว"))}</span>`;
  const warn = (text) => `<span class="se-pill-warn">${esc(text)}</span>`;
  const btn = (act, id, text, label) => `<button type="button" class="fr-btn" data-act="${act}" data-id="${esc(id)}" aria-label="${esc(label)}">${esc(text)}</button>`;
  const group = (id, title, sub, kind, rows, extra = "", problem = "") => rows ? section(id, title, kind, th, `<p class="se-hint se-scan-sub">${esc(sub)}</p>${problem ? `<p class="se-check is-bad" role="alert">${esc(problem)}</p>` : ""}<ul class="se-list" role="list">${rows}</ul>`, extra) : "";

  const hereRows = here.map((h) => {
    if (h.kind === "repo") return row(h.name, h.branch ? `branch ${h.branch}` : "", ok);
    if (h.link) return row(`${h.name}/`, tt(th, "This is a link to another folder, so the Space can't sync into it", "เป็นลิงก์ไปโฟลเดอร์อื่น Space จึงซิงก์เข้าไม่ได้"), warn(tt(th, "Can't sync", "ซิงก์ไม่ได้")));
    const k = h.differs.length;
    if (!k) return row(`${h.name}/`, h.name === "repos" ? tt(th, "git checkouts, never synced", "โค้ดจาก git ไม่ซิงก์") : n(h.files || 0), ok);
    const files = h.differs.map((rel) => `<li class="se-row se-scan-file">${icon("file", 14)}<code>${esc(rel)}</code>${btn("se-scan-compare", rel,
      d.scanCompare?.relPath === rel ? tt(th, "Hide", "ซ่อน") : tt(th, "Compare", "เทียบ"), tt(th, `Compare ${rel}`, `เทียบ ${rel}`))}</li>${d.scanCompare?.relPath === rel ? comparePanel(d.scanCompare, th) : ""}`).join("");
    return row(`${h.name}/`, tt(th, `${n(h.files || 0)}, ${k} ${k === 1 ? "differs" : "differ"} from the Space`, `${n(h.files || 0)} มี ${k} ไฟล์ไม่ตรงกับ Space`), warn(tt(th, `${k} to review`, `ต้องดู ${k}`))) + files;
  }).join("");
  const mineRows = mine.map((m) => {
    const key = `add:${m.name}`, name = m.kind === "folder" ? `${m.name}/` : m.name, on = !m.blocked && Boolean(t[key]);
    const sub = !on ? tt(th, IS_MAC ? "Stays on this Mac only" : "Stays on this PC only", IS_MAC ? "อยู่แค่บน Mac เครื่องนี้" : "อยู่แค่บน PC เครื่องนี้")
      : m.kind === "folder" ? tt(th, "Adds the folder name, not its files", "เพิ่มแค่ชื่อโฟลเดอร์ ไม่ส่งไฟล์ข้างใน") : tt(th, `Adds ${m.repo.origin}`, `เพิ่ม ${m.repo.origin}`);
    return row(name, sub, "", m.blocked ? "" : tick(key, on, tt(th, `Add ${name} for everyone in the Space`, `เพิ่ม ${name} ให้ทุกคนใน Space`)));
  }).join("");
  const missingRows = missing.map((m) => {
    if (m.kind === "folder") {
      const key = `make:${m.name}`;
      const sub = m.synced ? tt(th, `Will be created with ${n(m.files)} from the Space`, `จะถูกสร้างพร้อม ${n(m.files)}จาก Space`) : tt(th, "Will be created", "จะถูกสร้าง");
      return row(`${m.name}/`, !m.synced && t[key] === false ? tt(th, "Won't be created on this device", "จะไม่สร้างบนเครื่องนี้") : sub, "", m.synced ? "" : tick(key, t[key] !== false, tt(th, `Create ${m.name}/`, `สร้าง ${m.name}/`)));
    }
    const name = m.repo.name, key = `clone:${name}`;
    if (d.repoPick?.name === name) return row(m.name, m.repo.url) + pickedFolder(d, m.repo, th);
    if (m.found) return row(m.name, tt(th, `Found at ${m.found.at}/`, `พบที่ ${m.found.at}/`), btn("se-scan-use", name, tt(th, "Use this folder", "ใช้โฟลเดอร์นี้"), tt(th, `Use ${m.found.at}/ for ${name}`, `ใช้ ${m.found.at}/ สำหรับ ${name}`)));
    if (d.repoStatus?.gitAvailable === false) return row(m.name, tt(th, "Needs Git to clone", "ต้องมี Git ถึงจะโคลนได้"));
    return row(m.name, t[key] ? tt(th, "Cloned when you finish setup", "จะโคลนเมื่อตั้งค่าเสร็จ") : tt(th, "Tick to clone", "ติ๊กเพื่อโคลน"),
      btn("se-repo-pick", name, tt(th, "Use existing…", "ใช้ของเดิม…"), tt(th, `Use an existing folder for ${name}`, `ใช้โฟลเดอร์เดิมสำหรับ ${name}`)), tick(key, Boolean(t[key]), tt(th, `Clone ${name}`, `โคลน ${name}`)));
  }).join("");
  return group("scan-here", tt(th, "Matches the Space", "ตรงกับ Space"), tt(th, "Used as is. A file that differs keeps your version; you can settle it in Share resources after setup.", "ใช้ของเดิม ไฟล์ที่ไม่ตรงกันจะเก็บของคุณไว้ เลือกเวอร์ชันได้ใน Share resources หลังตั้งค่าเสร็จ"), "device", hereRows)
    + group("scan-mine", tt(th, "Only in your folder", "มีเฉพาะในโฟลเดอร์คุณ"), tt(th, "Tick what everyone in the Space should get too. It is added when you finish setup.", "ติ๊กสิ่งที่อยากให้ทุกคนใน Space มีด้วย จะเพิ่มเมื่อตั้งค่าเสร็จ"), "space", mineRows, tickAll(mine, t, th), overLimit(d, th))
    + group("scan-missing", tt(th, "Missing from your folder", "ยังไม่มีในโฟลเดอร์คุณ"), tt(th, "Ticked items are made when you finish setup.", "รายการที่ติ๊กจะถูกสร้างเมื่อตั้งค่าเสร็จ"), "device", missingRows);
}

/** Your file next to the Space's, changed lines only. */
function comparePanel(c, th) {
  const lines = c.both ? lineDiff(c.both.local?.content ?? "", c.both.remote?.content ?? "").filter((l) => l.op !== " ") : [];
  const shown = lines.slice(0, 200);
  const body = c.error ? `<p class="se-check is-bad" role="alert">${esc(c.error)}</p>`
    : !c.both ? sk.region(tt(th, "Loading both versions…", "กำลังโหลดทั้งสองเวอร์ชัน…"), sk.paragraph(["70%", "86%", "54%"]), { tone: "surface" })
      : `<div class="se-compare" tabindex="0" role="region" aria-label="${esc(tt(th, `Differences in ${c.relPath}`, `ส่วนที่ต่างใน ${c.relPath}`))}">${shown.map((l) => `<div data-op="${l.op === "-" ? "mine" : "space"}"><b>${esc(l.op === "-" ? tt(th, "Yours", "ของคุณ") : "Space")}</b><span>${esc(l.text) || " "}</span></div>`).join("")}</div>
        ${lines.length > shown.length ? `<p class="se-muted">${esc(tt(th, `${lines.length - shown.length} more changed lines`, `ยังมีอีก ${lines.length - shown.length} บรรทัด`))}</p>` : ""}`;
  return `<li class="se-row se-picked">${body}</li>`;
}

/** The folder picked with "Use existing…" for one repo, before anything is linked. */
function pickedFolder(d, r, th) {
  const p = d.repoPick;
  const same = p.state === "match";
  const label = { match: tt(th, "Same repository", "Repo เดียวกัน"), different: tt(th, "Different repository", "คนละ repo"),
    "no-remote": tt(th, "No remote", "ไม่มี remote") }[p.state] || tt(th, "Not a git repository", "ไม่ใช่ git repo");
  const n = p.changed;
  const where = p.branch ? tt(th, `On branch ${p.branch}`, `อยู่บน branch ${p.branch}`) : tt(th, "Not on a branch", "ไม่ได้อยู่บน branch");
  const facts = same
    ? `<p>${esc(n ? tt(th, `${where}, with ${n} uncommitted ${n === 1 ? "file" : "files"}.`, `${where} มี ${n} ไฟล์ที่ยังไม่ commit`) : tt(th, `${where}.`, where))}</p>
       <p class="se-muted">${esc(tt(th, "Century uses this folder where it is. Nothing is moved, copied or deleted.", "Century จะใช้โฟลเดอร์นี้ตรงที่อยู่เดิม ไม่ย้าย ไม่คัดลอก ไม่ลบ"))}</p>`
    : `<dl><dt>${esc(tt(th, "This Space needs", "Space นี้ต้องการ"))}</dt><dd class="mono">${esc(r.url)}</dd>
       ${p.origin ? `<dt>${esc(tt(th, "This folder has", "โฟลเดอร์นี้คือ"))}</dt><dd class="mono">${esc(p.origin)}</dd>` : ""}</dl>`;
  const btn = (act, text, cls = "fr-text-btn") => `<button type="button" class="${cls}" data-act="${act}" data-id="${esc(r.name)}">${esc(text)}</button>`;
  return `<li class="se-row se-picked" role="group" aria-label="${esc(tt(th, `Folder for ${r.name}`, `โฟลเดอร์สำหรับ ${r.name}`))}">
      <div class="se-picked-head">${icon("folder", 14)}<code title="${esc(p.path)}">${esc(p.display)}</code>${same ? `<span class="sw-pill ok">${esc(label)}</span>` : `<span class="se-pill-warn">${esc(label)}</span>`}</div>
      ${facts}
      <div class="se-picked-acts">${same ? btn("se-repo-link", tt(th, "Use this folder", "ใช้โฟลเดอร์นี้"), "fr-btn primary") : ""}
        ${btn("se-repo-pick", tt(th, "Choose another", "เลือกโฟลเดอร์อื่น"), same ? "fr-text-btn" : "fr-btn")}
        ${p.state === "different" && canShareRepos(d.detail) ? btn("se-repo-pick-add", tt(th, "Add as a new repo for everyone…", "เพิ่มเป็น repo ใหม่ให้ทุกคน…")) : ""}
        ${btn("se-repo-pick-cancel", tt(th, "Cancel", "ยกเลิก"))}</div>${confirmBar(d, th, true)}</li>`;
}

/** Per-device: each Space repo's state on this device, "Clone missing", and using a checkout
    that is already here ("Use existing…" links repos/<name> to it). */
export function deviceReposSection(d, th) {
  const list = reposOf(d.detail);
  if (!list.length) return "";
  const statusMap = new Map((d.repoStatus?.repos || []).map((r) => [r.name, r]));
  const gitMissing = d.repoStatus?.gitAvailable === false;
  const cloning = d.repoCloning || "";
  const errs = d.repoErrors || {};
  let missingCount = 0, linkedCount = 0;
  const canLink = !gitMissing && !cloning && /^([\\/]|~[\\/]|[a-z]:[\\/])/i.test(wsPathOf(d));
  const small = (act, name, text, label, cls) => `<button type="button" class="${cls}" data-act="${act}" data-id="${esc(name)}" aria-label="${esc(label)}">${esc(text)}</button>`;
  const rows = list.map((r) => {
    const row = statusMap.get(r.name);
    const st = row?.state || "missing";
    const linked = row?.linkedTo || "";
    const picking = d.repoPick?.name === r.name && st === "missing" && canLink;
    if (st === "missing") missingCount++;
    if (linked) linkedCount++;
    const act = linked && !cloning
      ? small("se-repo-unlink", r.name, tt(th, "Unlink", "เลิกเชื่อม"), tt(th, `Unlink ${r.name}`, `เลิกเชื่อม ${r.name}`), "fr-text-btn")
      : st === "missing" && canLink && !picking
        ? small("se-repo-pick", r.name, tt(th, "Use existing…", "ใช้ของเดิม…"), tt(th, `Use an existing folder for ${r.name}`, `ใช้โฟลเดอร์เดิมสำหรับ ${r.name}`), "fr-btn")
        : "";
    const busy = cloning === r.name;
    const pill = busy
      ? `<span class="se-tag">${esc(tt(th, "Cloning…", "กำลังโคลน…"))}</span>`
      : st === "cloned"
        ? `<span class="sw-pill ok">${esc(linked ? tt(th, "Using your folder", "ใช้โฟลเดอร์เดิม") : tt(th, "Cloned", "โคลนแล้ว"))}</span>`
        : st === "broken"
          ? `<span class="se-pill-warn">${esc(tt(th, "Folder not found", "ไม่พบโฟลเดอร์"))}</span>`
        : st === "conflict"
          ? `<span class="se-pill-warn">${esc(tt(th, "Folder exists but different remote", "มีโฟลเดอร์อยู่แล้วแต่ remote ต่างกัน"))}</span>`
          : `<span class="se-pill-warn">${esc(tt(th, "Missing", "ยังไม่ได้โคลน"))}</span>`;
    const errMsg = errs[r.name] ? `<p class="se-check is-bad" role="alert">${esc(errs[r.name])}</p>` : "";
    return `<li class="se-row se-dev-repo" data-repo="${esc(r.name)}" data-state="${esc(st)}">${icon("folder", 14)}<code>${esc(r.name)}</code><small class="mono" title="${esc(linked || r.url)}">${esc(linked || r.url)}</small>${act}${pill}${errMsg}</li>${picking ? pickedFolder(d, r, th) : ""}`;
  }).join("");
  const gitNote = gitMissing
    ? `<p class="se-check is-bad" role="alert">${icon("alert", 13)} ${esc(tt(th, "Git is not installed on this device.", "เครื่องนี้ยังไม่ได้ติดตั้ง Git"))} <button type="button" class="fr-text-btn" data-act="so-recheck-tools">${esc(tt(th, "Check tools", "ตรวจเครื่องมือ"))}</button></p>`
    : "";
  const acts = `<div class="se-under">
      ${missingCount > 0 && !gitMissing ? `<button type="button" class="fr-btn primary" data-act="se-repos-clone"${cloning ? " disabled" : ""}>${icon("branch", 13)}${esc(cloning ? tt(th, `Cloning ${cloning}…`, `กำลังโคลน ${cloning}…`) : tt(th, "Clone missing", "โคลนที่ยังไม่มี"))}</button>` : "<span></span>"}
      <button type="button" class="fr-text-btn" data-act="se-repos-refresh"${cloning ? " disabled" : ""}>${icon("refresh", 13)}${esc(tt(th, "Check status", "ตรวจสถานะ"))}</button>
    </div>`;
  const body = `${gitNote}<ul class="se-list" role="list">${rows}</ul>${acts}${linkedCount ? `<p class="se-hint">${esc(tt(th, "Unlink only disconnects the folder from Century. Your files stay where they are.", "เลิกเชื่อมแค่ตัดโฟลเดอร์ออกจาก Century ไฟล์ของคุณยังอยู่ที่เดิม"))}</p>` : ""}`;
  return section("dev-repos", tt(th, `Repos on ${deviceWord(false)}`, `Repos บน ${deviceWord(true)}`), "device", th, body);
}

/** Space-wide editors used on Space settings (not the per-device wizard steps). */
export function spaceSetupSections(d, th, wsFolder, brief) {
  return `${confirmBar(d, th)}${reposSection(d, th)}${autoCheckpointSection(d, th)}${filesSection(d, th)}${channelsSection(d, th)}${briefSection(d, th, brief)}${keysSection(d, th)}${layoutSection(d, th, wsFolder)}`;
}

export function installSetupEdit(app) {
  const { state } = app;
  const host = () => {
    if (state.dialog?.type === "space-onboard") return { d: state.dialog, kind: "dialog", root: "#modal" };
    if (state.spaceSection === "settings" && state.spaceSetup?.spaceId) return { d: state.spaceSetup, kind: "page", root: "#page .sa-setup" };
    return null;
  };
  const th = () => state.settings?.language === "th";
  const T = (en, thai) => (th() ? thai : en);
  const err = (text) => { throw new Error(text); };
  const paint = () => {
    const h = host();
    if (h?.kind === "dialog" || state.dialog?.type === "space-create") app.paintDialog();
    else app.paint();
  };
  const repaint = () => paint();
  const tpl = () => (state.spaceTemplate ||= templateDraft("dev"));

  async function reload(d) {
    const next = await app.invoke("desktop.spaceDetail", { spaceId: d.spaceId });
    if (state.dialog?.type === "space-onboard" && state.dialog !== d) return;
    d.detail = next;
    d.localKeys = Array.isArray(next?.secretKeys) ? next.secretKeys : d.localKeys;
    if (canEditSetup(next)) d.folderList = layoutOf(next);
    for (const ch of chatChannels(next)) if (d.channelIds && !(ch.id in d.channelIds)) d.channelIds[ch.id] = true;
    app.setDetail?.(next);
  }

  /** Runs `fn` now, or after "This changes it for everyone" on a Space other devices use. */
  function ask(d, { text, yes, always = false, near = false }, fn) {
    if (!always && !d.othersSetUp) return fn();
    const who = d.othersSetUp ? T(" This changes it for everyone in the Space.", " การเปลี่ยนนี้มีผลกับทุกคนใน Space") : "";
    d.confirm = { text: (text || T("Change this for everyone?", "เปลี่ยนให้ทุกคนไหม?")) + who, yes: yes || (d.othersSetUp ? "" : T("Yes", "ตกลง")), run: fn, near };
    paint();
    requestAnimationFrame(() => {
      const h = host();
      if (near) document.querySelector(".se-picked [data-se-yes]")?.focus();
      else document.querySelector(`${h?.root || "#modal"} [data-se-yes]`)?.focus({ preventScroll: true });
    });
    return null;
  }

  async function saveFolders(d, next, said) {
    if (canEditSetup(d.detail)) {
      await app.invoke("desktop.spaceUpdate", { spaceId: d.spaceId, folders: next });
      d.folderList = next;
      await reload(d);
    } else {
      d.folderList = next;
    }
    paint();
    app.announce(said);
  }
  async function saveKeys(d, next, said) {
    await app.invoke("desktop.spaceUpdate", { spaceId: d.spaceId, requiredKeys: next.map((k) => ({ key: k.key, description: k.description, required: k.required })) });
    await reload(d);
    paint();
    app.announce(said);
  }
  async function saveRepos(d, next, said) {
    await app.invoke("desktop.spaceUpdate", {
      spaceId: d.spaceId,
      repos: next.map((r) => (r.branch ? { name: r.name, url: r.url, branch: r.branch } : { name: r.name, url: r.url })),
    });
    d.repoPick = null; // it was compared with the list as it was
    await reload(d);
    await refreshRepoStatus(d);
    paint();
    app.announce(said);
  }
  /** Reads the wizard's folder (step 1). A stale answer, for a folder no longer chosen, is dropped. */
  async function scanFolder(d) {
    const key = setupTarget(d);
    if (d.scan?.key !== key) { d.scanTicks = {}; d.scanCompare = null; d.repoPick = null; }
    d.scanning = key;
    d.scanError = "";
    paint();
    let scan = null, failed = "";
    try { scan = await app.invoke("desktop.spaceFolderScan", { spaceId: d.spaceId, ...folderChoice(d) }); }
    catch (e) { failed = app.detailError ? app.detailError(e) : String(e?.message || e); }
    if (state.dialog !== d || d.scanning !== key || setupTarget(d) !== key) return;
    d.scanning = "";
    d.scan = scan ? { ...scan, key } : null;
    d.scanError = failed;
    paint();
  }
  /** A folder was picked or typed: use it itself when it is empty or already a workspace, else
      make the workspace folder inside it. */
  async function chooseFolder(d, path) {
    Object.assign(d, { pathMode: "custom", customBase: path, exact: true });
    await scanFolder(d);
    if (state.dialog !== d || d.pathMode !== "custom" || d.customBase !== path) return;
    // A drive root (D:\\) can't be the workspace itself, but one can be made in it.
    const root = /^([a-z]:)?[\\/]*$/i.test(path);
    if (!root && (d.scan?.key !== path || d.scan.isRepo || d.scan.workspace || (d.scan.exists && d.scan.empty))) return;
    d.exact = false;
    await scanFolder(d);
  }
  async function linkRepo(d, name, path) {
    await app.invoke("desktop.spaceRepoLink", { spaceId: d.spaceId, name, path, wsPath: wsPathOf(d) });
    d.repoPick = null;
    await refreshRepoStatus(d);
    if (d.type === "space-onboard") await scanFolder(d);
    paint();
  }
  async function refreshRepoStatus(d) {
    if (!d?.spaceId) return;
    try {
      const wsPath = wsPathOf(d);
      d.repoStatus = await app.invoke("desktop.spaceReposStatus", { spaceId: d.spaceId, ...(wsPath ? { wsPath } : {}) });
    } catch { /* ignore if not supported or offline */ }
  }

  const actions = {
    // ---- folders
    "se-folder-add": (d) => {
      const list = d.folderList || layoutOf(d.detail);
      const name = String(d.newFolder || "").trim();
      const bad = folderError(name, list, th());
      if (bad) err(bad);
      return ask(d, { text: T(`Add ${name}/ to the starter layout?`, `เพิ่ม ${name}/ ในโครงสร้างเริ่มต้นไหม?`) }, async () => {
        await saveFolders(d, [...list, name], T(`Added ${name}/.`, `เพิ่ม ${name}/ แล้ว`));
        d.newFolder = "";
        paint();
      });
    },
    "se-folder-rename": (d, id) => { d.renameFolder = id; d.renameFolderTo = id; paint(); },
    "se-folder-rename-cancel": (d) => { d.renameFolder = ""; paint(); },
    "se-folder-rename-save": (d, id) => {
      const list = d.folderList || layoutOf(d.detail);
      if (SYNCED.includes(id)) err(T("Synced folders keep their names.", "โฟลเดอร์ที่ซิงก์เปลี่ยนชื่อไม่ได้"));
      const name = String(d.renameFolderTo || "").trim();
      if (name === id) { d.renameFolder = ""; paint(); return null; }
      const bad = folderError(name, list, th(), id);
      if (bad) err(bad);
      return ask(d, { text: T(`Rename ${id}/ to ${name}/?`, `เปลี่ยน ${id}/ เป็น ${name}/ ไหม?`) }, async () => {
        await saveFolders(d, list.map((f) => (f === id ? name : f)), T(`Renamed ${id}/ to ${name}/.`, `เปลี่ยน ${id}/ เป็น ${name}/ แล้ว`));
        d.renameFolder = "";
        paint();
      });
    },
    "se-folder-remove": (d, id) => {
      const list = d.folderList || layoutOf(d.detail);
      const synced = SYNCED.includes(id);
      const text = synced
        ? T(`Remove ${id}/? Sync relies on it: devices set up from now on skip the Space's ${id}/ files (they stay in the Space). You can add it back.`,
          `เอา ${id}/ ออกไหม? การซิงก์ใช้โฟลเดอร์นี้ เครื่องที่ตั้งค่าหลังจากนี้จะไม่ได้ไฟล์ใน ${id}/ ของ Space (ไฟล์ยังอยู่ใน Space) เพิ่มกลับได้ทีหลัง`)
        : T(`Remove ${id}/ from the starter layout? Folders already made on a device stay.`, `เอา ${id}/ ออกจากโครงสร้างเริ่มต้นไหม? โฟลเดอร์ที่สร้างไว้แล้วในเครื่องยังอยู่`);
      return ask(d, { text, always: synced, yes: T(`Remove ${id}/`, `เอา ${id}/ ออก`) }, () =>
        saveFolders(d, list.filter((f) => f !== id), T(`Removed ${id}/ from the layout.`, `เอา ${id}/ ออกจากโครงสร้างแล้ว`)));
    },
    // ---- files
    "se-file-mode": (d, id) => { d.fileMode = id === "preview" ? "preview" : "edit"; paint(); },
    "se-file-new": (d) => { d.newFileOpen = true; paint(); requestAnimationFrame(() => document.querySelector(`${host()?.root || "#modal"} [data-so-input="newFileName"]`)?.focus()); },
    "se-file-new-cancel": (d) => { d.newFileOpen = false; paint(); },
    "se-file-save": (d, id) => {
      const cur = (d.detail?.files || []).find((f) => f.relPath === id);
      const text = d.fileDrafts?.[id] ?? cur?.content ?? "";
      const bad = fileError(id, text, th());
      if (bad) err(bad);
      if (cur && text === cur.content) { app.announce(T(`${id} has no changes.`, `${id} ไม่มีอะไรเปลี่ยน`)); return null; }
      // Saved by someone else since this text was started: replacing that is a choice, never a side effect.
      const base = d.fileBase?.[id], moved = cur && base && base !== (Number(cur.version) || 1);
      const words = moved ? T(`${id} was changed${cur.updatedBy ? " by " + cur.updatedBy : ""} while you were editing (now v${cur.version}). Replace it with your text?`, `${id} ถูกแก้${cur.updatedBy ? "โดย " + cur.updatedBy : ""} ระหว่างที่คุณแก้อยู่ (ตอนนี้ v${cur.version}) ใช้ข้อความของคุณแทนไหม?`) : T(`Save ${id} for everyone?`, `บันทึก ${id} ให้ทุกคนไหม?`);
      return ask(d, { text: words, always: Boolean(moved) }, async () => {
        await app.invoke("desktop.spaceFileSave", { spaceId: d.spaceId, relPath: id, content: text, updatedBy: state.settings?.userName || "You", ...(cur ? { baseVersion: Number(cur.version) || 1 } : {}) })
          .catch(async (e) => { await reload(d).catch(() => {}); throw e; });
        if (d.fileDrafts) delete d.fileDrafts[id];
        if (d.fileBase) delete d.fileBase[id];
        await reload(d);
        paint();
        app.announce(T(`Saved ${id} to the Space.`, `บันทึก ${id} ลง Space แล้ว`));
      });
    },
    "se-file-create": (d) => {
      const folders = SYNCED.filter((f) => (d.folderList || layoutOf(d.detail)).includes(f));
      const res = newFilePath(d.newFileFolder || folders[0], d.newFileName, d.detail?.files, th());
      if (res.error) err(res.error);
      const content = /\.json$/i.test(res.relPath) ? "{}\n" : /\.md$/i.test(res.relPath) ? `# ${res.relPath.split("/").pop().replace(/\.md$/i, "")}\n\n` : "";
      return ask(d, { text: T(`Add ${res.relPath} to the Space?`, `เพิ่ม ${res.relPath} ใน Space ไหม?`) }, async () => {
        await app.invoke("desktop.spaceFileSave", { spaceId: d.spaceId, relPath: res.relPath, content, updatedBy: state.settings?.userName || "You", baseVersion: 0 })
          .catch(async (e) => { await reload(d).catch(() => {}); throw e; });
        d.newFileOpen = false;
        d.newFileName = "";
        d.previewFile = res.relPath;
        d.fileMode = "edit";
        await reload(d);
        paint();
        app.announce(T(`Created ${res.relPath}.`, `สร้าง ${res.relPath} แล้ว`));
      });
    },
    "se-file-delete": (d, id) => ask(d, {
      always: true, yes: T("Delete file", "ลบไฟล์"),
      text: T(`Delete ${id} from the Space? Devices set up later won't get it; its earlier versions are deleted too, and copies already on a device stay.`, `ลบ ${id} กับเวอร์ชันก่อนหน้าทั้งหมดจาก Space ไหม? เครื่องที่ตั้งค่าทีหลังจะไม่ได้ไฟล์นี้ ส่วนสำเนาที่อยู่ในเครื่องแล้วยังอยู่`),
    }, async () => {
      if (!canEditSetup(d.detail)) err(T("This Cloud Relay can't delete Space files yet. Update the relay, then try again.", "Cloud Relay นี้ยังลบไฟล์ใน Space ไม่ได้ อัปเดตรีเลย์แล้วลองอีกครั้ง"));
      await app.invoke("desktop.spaceFileDelete", { spaceId: d.spaceId, relPath: id });
      if (d.fileDrafts) delete d.fileDrafts[id];
      if (d.fileBase) delete d.fileBase[id];
      d.previewFile = "";
      await reload(d);
      paint();
      app.announce(T(`Deleted ${id} from the Space.`, `ลบ ${id} จาก Space แล้ว`));
    }),
    // ---- channels
    "se-ch-add": (d) => {
      const name = String(d.newChannel || "").trim();
      const bad = channelNameError(name, th());
      if (bad) err(bad);
      const slug = channelSlug(name);
      if ((d.detail?.channels || []).some((c) => c.name === slug)) err(T(`#${slug} is already in this Space.`, `มี #${slug} ใน Space แล้ว`));
      return ask(d, { text: T(`Add #${slug} for everyone?`, `เพิ่ม #${slug} ให้ทุกคนไหม?`) }, async () => {
        const res = await app.invoke("desktop.spaceCreateChannel", { spaceId: d.spaceId, name, kind: "chat", topic: String(d.newChannelTopic || "").trim() });
        if (res?.channel?.id) d.channelIds = { ...(d.channelIds || {}), [res.channel.id]: true };
        d.newChannel = "";
        d.newChannelTopic = "";
        await reload(d);
        paint();
        app.announce(T(`Added #${slug}.`, `เพิ่ม #${slug} แล้ว`));
      });
    },
    "se-ch-edit": (d, id) => {
      const ch = chatChannels(d.detail).find((c) => c.id === id);
      Object.assign(d, { editChannel: id, editChannelName: ch?.name || "", editChannelTopic: ch?.topic || "" });
      paint();
    },
    "se-ch-cancel": (d) => { d.editChannel = ""; paint(); },
    "se-ch-save": (d, id) => {
      const ch = chatChannels(d.detail).find((c) => c.id === id);
      if (!ch) return null;
      const name = String(d.editChannelName ?? ch.name).trim(), topic = String(d.editChannelTopic ?? ch.topic ?? "").trim();
      const patch = {};
      if (name !== ch.name) {
        const bad = channelNameError(name, th());
        if (bad) err(bad);
        patch.name = name;
      }
      if (topic !== String(ch.topic || "")) patch.topic = topic;
      if (!Object.keys(patch).length) { d.editChannel = ""; paint(); return null; }
      return ask(d, { text: T(`Change #${ch.name} for everyone?`, `เปลี่ยน #${ch.name} ให้ทุกคนไหม?`) }, async () => {
        await app.invoke("desktop.spaceChannelUpdate", { spaceId: d.spaceId, channelId: id, ...patch });
        d.editChannel = "";
        await reload(d);
        paint();
        app.announce(T(`Saved #${channelSlug(name) || ch.name}.`, `บันทึก #${channelSlug(name) || ch.name} แล้ว`));
      });
    },
    "se-ch-delete": (d, id) => {
      const chats = chatChannels(d.detail);
      const ch = chats.find((c) => c.id === id);
      if (!ch) return null;
      if (chats.length <= 1) err(T("A Space keeps at least one chat channel.", "Space ต้องมีห้องแชทอย่างน้อยหนึ่งห้อง"));
      return ask(d, {
        always: true, yes: T(`Delete #${ch.name}`, `ลบ #${ch.name}`),
        text: T(`Delete #${ch.name}? Its messages go with it on every device.`, `ลบ #${ch.name} ไหม? ข้อความในห้องจะหายไปจากทุกเครื่อง`),
      }, async () => {
        await app.invoke("desktop.spaceChannelDelete", { spaceId: d.spaceId, channelId: id, confirm: ch.name });
        if (d.channelIds) delete d.channelIds[id];
        await reload(d);
        paint();
        app.announce(T(`Deleted #${ch.name}.`, `ลบ #${ch.name} แล้ว`));
      });
    },
    "se-ch-up": (d, id) => order(d, id, -1),
    "se-ch-down": (d, id) => order(d, id, 1),
    // ---- brief
    "se-brief-save": (d) => {
      const text = String(d.briefDraft ?? d.detail?.space?.pinnedBrief ?? "").trim();
      if (text.length > 1200) err(T("The Space brief is up to 1200 characters.", "Brief ของ Space ยาวได้ไม่เกิน 1200 ตัวอักษร"));
      return ask(d, { text: T("Save the pinned brief for everyone?", "บันทึก brief ที่ปักหมุดให้ทุกคนไหม?") }, async () => {
        await app.invoke("desktop.spaceUpdate", { spaceId: d.spaceId, pinnedBrief: text });
        d.briefDraft = undefined;
        await reload(d);
        paint();
        app.announce(T("Saved the pinned brief.", "บันทึก brief แล้ว"));
      });
    },
    // ---- required keys
    "se-key-add": (d) => {
      const keys = requiredKeysOf(d.detail);
      const key = String(d.newKey || "").trim();
      const bad = keyError(key, keys, th());
      if (bad) err(bad);
      const row = { key, description: String(d.newKeyDesc || "").trim(), required: d.newKeyRequired !== false };
      return ask(d, { text: T(`Add ${key} to the keys every device needs?`, `เพิ่ม ${key} ในคีย์ที่ทุกเครื่องต้องมีไหม?`) }, async () => {
        await saveKeys(d, [...keys, row], T(`Added ${key}.`, `เพิ่ม ${key} แล้ว`));
        Object.assign(d, { newKey: "", newKeyDesc: "", newKeyRequired: true });
        paint();
      });
    },
    "se-key-edit": (d, id) => {
      const k = requiredKeysOf(d.detail).find((x) => x.key === id);
      Object.assign(d, { editKey: id, editKeyName: k?.key || id, editKeyDesc: k?.description || "", editKeyRequired: k?.required !== false });
      paint();
    },
    "se-key-cancel": (d) => { d.editKey = ""; paint(); },
    "se-key-save": (d, id) => {
      const keys = requiredKeysOf(d.detail);
      const key = String(d.editKeyName ?? id).trim();
      const bad = keyError(key, keys, th(), id);
      if (bad) err(bad);
      const next = keys.map((k) => (k.key === id ? { key, description: String(d.editKeyDesc ?? k.description).trim(), required: d.editKeyRequired !== false } : k));
      return ask(d, { text: T(`Change ${id} for everyone?`, `เปลี่ยน ${id} ให้ทุกคนไหม?`) }, async () => {
        await saveKeys(d, next, T(`Saved ${key}.`, `บันทึก ${key} แล้ว`));
        d.editKey = "";
        paint();
      });
    },
    "se-key-delete": (d, id) => ask(d, { text: T(`Remove ${id} from the keys this Space needs? Values saved on devices stay there.`, `เอา ${id} ออกจากคีย์ที่ Space ต้องใช้ไหม? ค่าที่บันทึกไว้ในแต่ละเครื่องยังอยู่`) }, () =>
      saveKeys(d, requiredKeysOf(d.detail).filter((k) => k.key !== id), T(`Removed ${id}.`, `เอา ${id} ออกแล้ว`))),
    // ---- repos
    "se-repo-add": (d) => {
      const list = reposOf(d.detail);
      const name = String(d.newRepoName || "").trim();
      const url = String(d.newRepoUrl || "").trim();
      const branch = String(d.newRepoBranch || "").trim();
      const bad = repoNameError(name, list, th()) || repoUrlError(url, th()) || repoBranchError(branch, th());
      if (bad) err(bad);
      const row = branch ? { name, url, branch } : { name, url };
      return ask(d, { text: T(`Add repo ${name} to this Space?`, `เพิ่ม repo ${name} ใน Space นี้ไหม?`) }, async () => {
        await saveRepos(d, [...list, row], T(`Added ${name}.`, `เพิ่ม ${name} แล้ว`));
        Object.assign(d, { newRepoName: "", newRepoUrl: "", newRepoBranch: "" });
        paint();
      });
    },
    "se-repo-edit": (d, id) => {
      const r = reposOf(d.detail).find((x) => x.name === id);
      Object.assign(d, { editRepo: id, editRepoName: r?.name || id, editRepoUrl: r?.url || "", editRepoBranch: r?.branch || "" });
      paint();
    },
    "se-repo-cancel": (d) => { d.editRepo = ""; paint(); },
    "se-repo-save": (d, id) => {
      const list = reposOf(d.detail);
      const name = String(d.editRepoName ?? id).trim();
      const url = String(d.editRepoUrl ?? "").trim();
      const branch = String(d.editRepoBranch ?? "").trim();
      const bad = repoNameError(name, list, th(), id) || repoUrlError(url, th()) || repoBranchError(branch, th());
      if (bad) err(bad);
      const next = list.map((r) => (r.name === id ? (branch ? { name, url, branch } : { name, url }) : r));
      return ask(d, { text: T(`Update repo ${id} for everyone?`, `อัปเดต repo ${id} ให้ทุกคนไหม?`) }, async () => {
        await saveRepos(d, next, T(`Saved ${name}.`, `บันทึก ${name} แล้ว`));
        d.editRepo = "";
        paint();
      });
    },
    "se-repo-delete": (d, id) => ask(d, {
      always: true,
      yes: T(`Remove ${id}`, `เอา ${id} ออก`),
      text: T(`Remove ${id} from this Space? Cloned folders on each device stay untouched.`, `เอา ${id} ออกจาก Space นี้ไหม? โฟลเดอร์ที่โคลนไว้แล้วบนแต่ละเครื่องจะไม่ถูกลบ`),
    }, () => saveRepos(d, reposOf(d.detail).filter((r) => r.name !== id), T(`Removed ${id}.`, `เอา ${id} ออกแล้ว`))),
    // ---- a checkout this device already has
    "se-repo-pick": async (d, id) => {
      if (d.picking) return; // one folder picker at a time
      d.picking = true;
      let path;
      try { path = await app.invoke("workspace.pick"); } finally { d.picking = false; }
      if (!path) return;
      const info = await app.invoke("desktop.spaceRepoInspect", { spaceId: d.spaceId, name: id, path });
      d.repoErrors = {};
      d.confirm = null;
      d.repoPick = { ...info, name: id };
      paint();
    },
    "se-repo-pick-cancel": (d) => { d.repoPick = null; if (d.confirm?.near) d.confirm = null; paint(); },
    "se-repo-link": async (d, id) => {
      if (d.repoPick?.name !== id || d.repoPick.state !== "match") return;
      await linkRepo(d, id, d.repoPick.path);
      app.announce(T(`${id} uses your folder.`, `${id} ใช้โฟลเดอร์เดิมแล้ว`));
    },
    "se-scan-all": async (d, id) => {
      const ticks = scanGroups(d).mine.filter((m) => !m.blocked).map((m) => [`add:${m.name}`, id === "all"]);
      d.scanTicks = { ...(d.scanTicks || {}), ...Object.fromEntries(ticks) };
      paint();
    },
    "se-scan-use": async (d, id) => {
      const found = hasScan(d) && scanGroups(d).missing.find((m) => m.repo?.name === id)?.found;
      if (!found) return;
      await linkRepo(d, id, found.path);
      app.announce(T(`${id} uses your folder.`, `${id} ใช้โฟลเดอร์เดิมแล้ว`));
    },
    "se-scan-compare": async (d, id) => {
      if (d.scanCompare?.relPath === id) { d.scanCompare = null; paint(); return; }
      const c = d.scanCompare = { relPath: id };
      paint();
      try { c.both = await app.invoke("desktop.spaceFolderCompare", { spaceId: d.spaceId, relPath: id, ...folderChoice(d) }); }
      catch (e) { c.error = app.detailError ? app.detailError(e) : String(e?.message || e); }
      if (d.scanCompare === c) paint();
    },
    "se-repo-unlink": async (d, id) => {
      await app.invoke("desktop.spaceRepoUnlink", { spaceId: d.spaceId, name: id, wsPath: wsPathOf(d) });
      await refreshRepoStatus(d);
      paint();
      app.announce(T(`Unlinked ${id}. Your folder was not changed.`, `เลิกเชื่อม ${id} แล้ว โฟลเดอร์ของคุณไม่ถูกแก้`));
    },
    "se-repo-pick-add": (d) => {
      if (!d.repoPick) return null;
      const { path, origin, folder } = d.repoPick;
      const name = sharedRepoName(folder, origin);
      const bad = repoNameError(name, reposOf(d.detail), th()) || repoUrlError(origin, th());
      if (bad) err(bad);
      return ask(d, { always: true, near: true, text: T(`Add repo ${name} to this Space?`, `เพิ่ม repo ${name} ใน Space นี้ไหม?`) }, async () => {
        await saveRepos(d, [...reposOf(d.detail), { name, url: origin }], T(`Added ${name}.`, `เพิ่ม ${name} แล้ว`));
        await linkRepo(d, name, path);
      });
    },
    "se-repos-refresh": async (d) => {
      d.repoPick = null;
      await refreshRepoStatus(d);
      paint();
    },
    "se-repos-clone": async (d) => {
      const list = reposOf(d.detail);
      const statusMap = new Map((d.repoStatus?.repos || []).map((r) => [r.name, r]));
      const missing = list.filter((r) => (statusMap.get(r.name)?.state || "missing") === "missing");
      if (!missing.length) return;
      d.repoPick = null;
      d.repoErrors = {};
      const wsPath = wsPathOf(d);
      let cloned = 0;
      for (const r of missing) {
        d.repoCloning = r.name;
        paint();
        try {
          const res = await app.invoke("desktop.spaceRepoClone", { spaceId: d.spaceId, name: r.name, ...(wsPath ? { wsPath } : {}) });
          if (res?.gitMissing) {
            d.repoStatus = { ...(d.repoStatus || {}), gitAvailable: false };
            d.repoErrors[r.name] = res.error || T("Git is not installed.", "ยังไม่ได้ติดตั้ง Git");
            break;
          }
          const item = (res?.results || [])[0];
          if (item?.ok) cloned++;
          else if (item?.error) d.repoErrors[r.name] = item.error;
        } catch (e) {
          d.repoErrors[r.name] = String(e?.message || e);
        }
        await refreshRepoStatus(d);
        paint();
      }
      d.repoCloning = "";
      paint();
      if (cloned > 0) app.announce(T(`Cloned ${cloned} repo(s).`, `โคลนแล้ว ${cloned} repo`));
    },
    // ---- this device's values
    "se-val-save": async (d, id) => {
      const value = String(d.values?.[id] || "").trim();
      if (!value) err(T(`Type a value for ${id} first.`, `ใส่ค่าของ ${id} ก่อน`));
      await app.invoke("desktop.spaceSecretSet", { spaceId: d.spaceId, keyName: id, value });
      if (d.values) delete d.values[id];
      await localKeys(d);
      paint();
      app.announce(T(`Saved ${id} on this device.`, `บันทึก ${id} ในเครื่องนี้แล้ว`));
    },
    "se-val-delete": async (d, id) => {
      await app.invoke("desktop.spaceSecretDelete", { spaceId: d.spaceId, keyName: id });
      await localKeys(d);
      paint();
      app.announce(T(`Deleted the ${id} value from this device.`, `ลบค่า ${id} จากเครื่องนี้แล้ว`));
    },
    // ---- confirm
    "se-confirm-no": (d) => { d.confirm = null; paint(); },
    "se-confirm-yes": async (d) => {
      const c = d.confirm;
      d.confirm = null;
      paint();
      if (c?.run) await c.run();
    },
  };

  async function order(d, id, dir) {
    if (!canManageChannels(d.detail)) err(T("This Cloud Relay can't reorder channels yet. Update the relay first.", "Cloud Relay นี้ยังเรียงห้องไม่ได้ อัปเดตรีเลย์ก่อน"));
    const ids = moveChannel(d.detail?.channels || [], id, dir);
    if (!ids) return null;
    return ask(d, { text: T("Change the channel order for everyone?", "เปลี่ยนลำดับห้องให้ทุกคนไหม?") }, async () => {
      await app.invoke("desktop.spaceChannelOrder", { spaceId: d.spaceId, ids });
      await reload(d);
      paint();
    });
  }
  async function localKeys(d) {
    const res = await app.invoke("desktop.spaceSecretList", { spaceId: d.spaceId });
    d.localKeys = (res?.keys || []).map((k) => k.keyName);
  }

  const showError = (e) => {
    const region = document.getElementById("modal-error");
    const text = app.detailError ? app.detailError(e) : String(e?.message || e);
    if (region && document.getElementById("modal")?.open) { region.textContent = text; region.hidden = false; }
    else app.announce(text, true);
  };
  const clearError = () => { const r = document.getElementById("modal-error"); if (r) { r.hidden = true; r.textContent = ""; } };

  // Capture phase: these controls are handled here only (app.js's generic click handler would
  // lock the button while it looks for an action it does not have).
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-act]");
    const act = b?.dataset.act || "";
    if (!act.startsWith("se-")) return;
    e.preventDefault();
    e.stopPropagation();
    if (b.disabled || b.getAttribute("aria-busy") === "true") return;
    const id = b.dataset.id || "";
    // Template picker on the create forms (Welcome card or the dialog).
    if (act.startsWith("se-tpl-")) {
      const draft = tpl();
      if (act === "se-tpl-pick") state.spaceTemplate = templateDraft(id);
      else if (act === "se-tpl-add" && draft.channels.length < 10) draft.channels.push({ name: "", topic: "" });
      else if (act === "se-tpl-remove" && draft.channels.length > 1) draft.channels.splice(Number(id), 1);
      repaint();
      if (act === "se-tpl-add") requestAnimationFrame(() => [...document.querySelectorAll("[data-tpl-ch]")].pop()?.focus());
      return;
    }
    const d = host()?.d;
    const fn = actions[act];
    if (!d || !fn) return;
    clearError();
    b.setAttribute("aria-busy", "true");
    try { await fn(d, id); } catch (err2) { showError(err2); } finally { if (b.isConnected) b.removeAttribute("aria-busy"); }
  }, true);

  document.addEventListener("input", (e) => {
    const el = e.target;
    if (el.dataset?.tplCh !== undefined) {
      const draft = tpl();
      const row = draft.channels[Number(el.dataset.tplCh)];
      if (row) row.name = el.value;
      return;
    }
    const h = host();
    const d = h?.d;
    if (!d) return;
    if (el.dataset?.soInput) d[el.dataset.soInput] = el.value;
    if (el.dataset?.seFile) {
      const rel = el.dataset.seFile;
      d.fileDrafts = { ...(d.fileDrafts || {}), [rel]: el.value };
      if (!d.fileBase?.[rel]) d.fileBase = { ...(d.fileBase || {}), [rel]: Number((d.detail?.files || []).find((f) => f.relPath === rel)?.version) || 1 };
      const live = document.querySelector(`${h.root} [data-so-live="fileCheck"]`);
      const bad = fileError(rel, el.value, th());
      if (live) { live.textContent = bad || T("Not saved yet.", "ยังไม่ได้บันทึก"); live.classList.toggle("is-bad", Boolean(bad)); }
      const save = document.querySelector(`${h.root} [data-act="se-file-save"]`);
      if (save && !bad) save.lastChild.textContent = T("Save to Space", "บันทึกลง Space");
    } else if (el.dataset?.seVal) {
      d.values = { ...(d.values || {}), [el.dataset.seVal]: el.value };
    }
  });

  document.addEventListener("change", (e) => {
    const el = e.target;
    const d = host()?.d;
    if (!d) return;
    if (el.dataset?.seTick) {
      d.scanTicks = { ...(d.scanTicks || {}), [el.dataset.seTick]: el.checked };
      paint();
    } else if (d.type === "space-onboard" && el.dataset?.soInput === "customBase") {
      void chooseFolder(d, el.value.trim());
    } else if (d.type === "space-onboard" && el.dataset?.soInput === "wsFolderName") {
      void scanFolder(d);
    } else if (el.dataset?.seSelect) {
      d[el.dataset.seSelect] = el.value;
      if (el.dataset.seSelect === "apTemplate") {
        const t = (d.templates || []).find((x) => x.id === el.value);
        const src = t ? (th() && t.th ? t.th : t) : null;
        if (src) Object.assign(d, { apRole: src.role || "", apPersona: src.persona || "", apInstructions: src.instructions || "" });
        paint();
      }
    } else if (el.dataset?.seCheck) {
      d[el.dataset.seCheck] = el.checked;
      if (el.dataset.actChange === "se-auto-checkpoint") {
        const nextVal = el.checked;
        ask(d, { text: nextVal ? T("Turn on auto checkpoint for everyone?", "เปิดบันทึกงานขึ้น git อัตโนมัติให้ทุกคนไหม?") : T("Turn off auto checkpoint for everyone?", "ปิดบันทึกงานขึ้น git อัตโนมัติให้ทุกคนไหม?") }, async () => {
          try {
            await app.invoke("desktop.spaceUpdate", { spaceId: d.spaceId, autoCheckpoint: nextVal });
            await reload(d);
            paint();
            app.announce(nextVal ? T("Auto checkpoint turned on.", "เปิดบันทึกงานขึ้น git อัตโนมัติแล้ว") : T("Auto checkpoint turned off.", "ปิดบันทึกงานขึ้น git อัตโนมัติแล้ว"));
          } catch (e) {
            showError(e);
            paint();
          }
        });
      }
    }
  });

  return { reconcile: reconcileTemplate, scanFolder, chooseFolder };
}
