import { avatar, esc, icon } from "./visuals.js";
import { personName } from "./chat-th.js";
import { APP_SIZES, appSizeLimited, appSizeOf, setAppSize } from "./app-size.js";
import { readingSize, readingSizeOptions } from "./reader.js";
import { notificationsPanel } from "./notify-prefs.js";
import { libraryPanel } from "./agent-library.js";
import { profilePanel } from "./relay-profiles.js";
import { remoteGroup } from "./remote-control.js";
import { updatesGroup } from "./updates.js";
import { AGENT_PICTURES, setAgentPicture } from "./faces.js";

export const SETTINGS_KEY = "century-settings-v1";
const APPEARANCE_KEY = "century-appearance-v2";

// Theme choices. "dark" is Black, the default; "system" follows the OS (dark -> Black).
// The seven app templates were retired in rework R2 (ui/appearance.js migrates a saved one).
export const THEME_MODES = ["dark", "graphite", "light", "system"];
// Card surface (Settings > Appearance > Surface): "flat" (default) or "liquid" (depth and gloss).
export const SURFACES = ["liquid", "flat"];
export const THEMES = [
  { id: "dark", name: "Black" },
  { id: "graphite", name: "Graphite" },
  { id: "light", name: "Light" },
];

// Ids are the saved values from before R2; names and swatches follow the Table palette.
export const ACCENT_COLORS = [
  { id: "orange", name: "Coral", hex: "#f86a4b", lightHex: "#f86a4b" },
  { id: "emerald", name: "Jade", hex: "#22b48d", lightHex: "#22b48d" },
  { id: "blue", name: "Sky", hex: "#3e8ef0", lightHex: "#3e8ef0" },
  { id: "amber", name: "Saffron", hex: "#f7b52c", lightHex: "#f7b52c" },
  { id: "rose", name: "Rose", hex: "#e5484d", lightHex: "#e5484d" },
  { id: "mono", name: "Ink", hex: "#b2b0aa", lightHex: "#1d2026" },
];

const DEFAULTS = {
  userName: "You",
  userRole: typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "") ? "Local Studio · This Mac" : "Local Studio · This PC",
  language: "en",
  thaiWrap: true,
  themeMode: "dark",
  accentColor: "orange",
  contrastMode: "high",
  uiDensity: "compact",
  uiSurface: "flat",
  agentPicture: "face",
  appSize: 100,
  appearanceVersion: 3,
  autoInstallSkill: true,
  quotaAlertThreshold: 20,
  defaultProvider: "Codex",
};

export function readSettings() {
  let parsed = {};
  try {
    parsed = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {};
  } catch {}
  let appearance = parsed.themeMode;
  try {
    const savedApp = localStorage.getItem(APPEARANCE_KEY);
    if (THEME_MODES.includes(savedApp)) appearance = savedApp;
  } catch {}
  return {
    userName: typeof parsed.userName === "string" && parsed.userName.trim() ? parsed.userName.trim().slice(0, 40) : DEFAULTS.userName,
    userRole: typeof parsed.userRole === "string" && parsed.userRole.trim() ? parsed.userRole.trim().slice(0, 50) : DEFAULTS.userRole,
    language: ["en", "th"].includes(parsed.language) ? parsed.language : DEFAULTS.language,
    thaiWrap: typeof parsed.thaiWrap === "boolean" ? parsed.thaiWrap : DEFAULTS.thaiWrap,
    themeMode: THEME_MODES.includes(appearance) ? appearance : DEFAULTS.themeMode,
    accentColor: ACCENT_COLORS.some((c) => c.id === parsed.accentColor) ? parsed.accentColor : DEFAULTS.accentColor,
    contrastMode: ["high", "standard"].includes(parsed.contrastMode) ? parsed.contrastMode : DEFAULTS.contrastMode,
    uiDensity: ["compact", "default", "comfortable"].includes(parsed.uiDensity) ? parsed.uiDensity : DEFAULTS.uiDensity,
    uiSurface: SURFACES.includes(parsed.uiSurface) ? parsed.uiSurface : DEFAULTS.uiSurface,
    agentPicture: AGENT_PICTURES.includes(parsed.agentPicture) ? parsed.agentPicture : DEFAULTS.agentPicture,
    appSize: appSizeOf(parsed.appSize),
    appearanceVersion: DEFAULTS.appearanceVersion,
    autoInstallSkill: typeof parsed.autoInstallSkill === "boolean" ? parsed.autoInstallSkill : DEFAULTS.autoInstallSkill,
    quotaAlertThreshold: [10, 15, 20, 25, 30].includes(Number(parsed.quotaAlertThreshold))
      ? Number(parsed.quotaAlertThreshold)
      : DEFAULTS.quotaAlertThreshold,
    defaultProvider: ["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok"].includes(parsed.defaultProvider)
      ? parsed.defaultProvider
      : DEFAULTS.defaultProvider,
  };
}

export function saveSettings(patch = {}) {
  const current = readSettings();
  const next = { ...current, ...patch };
  let stored = {};
  try { stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}") || {}; } catch {}
  // Keep the surface out of the file until it is chosen, so a default never looks like a choice.
  const chosen = "uiSurface" in patch || SURFACES.includes(stored.uiSurface);
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(chosen ? next : { ...next, uiSurface: undefined }));
    if (patch.themeMode && THEME_MODES.includes(patch.themeMode)) {
      localStorage.setItem(APPEARANCE_KEY, patch.themeMode);
    }
  } catch {}
  return next;
}

export function resetSettings() {
  try {
    localStorage.removeItem(SETTINGS_KEY);
    localStorage.setItem(APPEARANCE_KEY, DEFAULTS.themeMode);
  } catch {}
  return { ...DEFAULTS };
}

export function resolvedThemeOf(mode, systemDark = true) {
  return mode === "system" ? (systemDark ? "dark" : "light") : mode;
}

function themeLabel(mode) {
  return mode === "system" ? "System" : (THEMES.find((t) => t.id === mode) || THEMES[0]).name;
}

export function applySettingsToDom(state, customSettings = null) {
  const cfg = customSettings || readSettings();
  const root = document.documentElement;

  const picker = document.getElementById("appearance");
  if (picker && picker.value !== cfg.themeMode) {
    picker.value = cfg.themeMode;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ?? true;
    const resolvedTheme = resolvedThemeOf(cfg.themeMode, systemDark);
    if (root.dataset.theme !== resolvedTheme) {
      root.dataset.theme = resolvedTheme;
    }
  }

  root.dataset.accentColor = cfg.accentColor;
  root.dataset.contrastMode = cfg.contrastMode;
  root.dataset.uiDensity = cfg.uiDensity;
  root.dataset.surface = cfg.uiSurface;
  setAgentPicture(cfg.agentPicture);
  setAppSize(cfg.appSize);
  root.lang = cfg.language === "th" ? "th" : "en";

  if (state) {
    state.settings = cfg;
    state.quotaAlertThreshold = cfg.quotaAlertThreshold;
    state.autoInstallSkill = cfg.autoInstallSkill;
    state.defaultProvider = cfg.defaultProvider;
  }
  return cfg;
}

function userInitials(name = "") {
  const clean = String(name || "Y").trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase() || "YO";
}

export function renderRailProfile(state) {
  const cfg = state?.settings || readSettings();
  const isCurrent = state?.view === "settings";
  const modeText = cfg.language === "th" && cfg.themeMode === "system" ? "ตามระบบ" : themeLabel(cfg.themeMode);
  const initials = userInitials(personName(cfg.userName));

  return `<button type="button" class="rail-profile-btn ${isCurrent ? "current" : ""}" data-act="nav" data-view="settings" ${isCurrent ? 'aria-current="page"' : ""} title="${cfg.language === "th" ? "การตั้งค่าและหน้าตา" : "Settings &amp; Appearance"} (${esc(personName(cfg.userName))})">
    <span class="rail-profile-avatar" aria-hidden="true">
      <b>${esc(initials)}</b>
      <i class="rail-profile-dot"></i>
    </span>
    <span class="rail-profile-copy">
      <strong>${esc(personName(cfg.userName))}</strong>
      <small>${esc(modeText)}</small>
    </span>
    <span class="rail-profile-gear" aria-hidden="true">${icon("settings", 16)}</span>
  </button>`;
}

// Settings (rework R10): a full view with a left section nav (IA.md "Settings", renders settings-*).
// Every control keeps today's data-act / data-change / data-form, so app.js saves exactly as before.
export const SETTINGS_PAGES = [
  { id: "general", name: "General", th: "ทั่วไป", glyph: "settings" },
  { id: "appearance", name: "Appearance", th: "รูปลักษณ์", glyph: "moon" },
  { id: "notifications", name: "Notifications", th: "การแจ้งเตือน", glyph: "bell" },
  { id: "agents", name: "Agents and quotas", th: "เอเจนต์และโควตา", glyph: "people" },
  { id: "library", name: "Agent library", th: "คลังเอเจนต์", glyph: "user" },
  { id: "relay", name: "Relays", th: "รีเลย์", glyph: "link" },
  { id: "keyboard", name: "Keyboard", th: "แป้นพิมพ์", glyph: "prompt" },
  { id: "advanced", name: "Advanced", th: "ขั้นสูง", glyph: "stack" },
  { id: "about", name: "About", th: "เกี่ยวกับ", glyph: "guide" },
];
const PROVIDERS = ["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok"];
const CRED_DIR_KEY = "century-quota-cred-dirs-v1";
function credentialDirs() {
  try {
    const dirs = JSON.parse(localStorage.getItem(CRED_DIR_KEY) || "[]");
    return Array.isArray(dirs) ? dirs.filter((d) => typeof d === "string" && d.trim()) : [];
  } catch { return []; }
}
const isMac = () => typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");
export function settingsPage(state) {
  const cfg = state.settings || readSettings();
  const th = cfg.language === "th";
  const t = (en, thai) => (th ? thai : en);
  const page = SETTINGS_PAGES.some((p) => p.id === state.settingsPage) ? state.settingsPage : "general";
  const meta = SETTINGS_PAGES.find((p) => p.id === page);
  const activeTheme = document.documentElement.dataset.theme || "dark";

  const row = (title, sub, control, cls = "") => `<div class="ap-row${cls ? " " + cls : ""}"><div class="ap-row-text"><b>${title}</b>${sub ? `<small>${sub}</small>` : ""}</div>${control}</div>`;
  const group = (title, rows) => `${title ? `<h3 class="set-group-title">${title}</h3>` : ""}<div class="ap-card">${rows}</div>`;
  const seg = (act, current, items, label) => `<span class="ap-seg" role="group" aria-label="${esc(label)}">${items.map(([id, text]) =>
    `<button type="button" class="${String(current) === String(id) ? "is-on" : ""}" data-act="${act}" data-id="${esc(id)}" aria-pressed="${String(current) === String(id)}">${esc(text)}</button>`).join("")}</span>`;
  const sw = (on, label, act, id, extra = "") => `<button type="button" class="ap-switch ${on ? "is-on" : ""}" role="switch" aria-checked="${on}" aria-label="${esc(label)}" data-act="${act}"${id !== null ? ` data-id="${esc(id)}"` : ""}${extra}></button>`;

  let body = "";
  let lead = "";
  if (page === "general") {
    lead = t("How Century names you and which language it speaks.", "ชื่อที่ Century ใช้เรียกคุณ และภาษาที่ใช้แสดงผล");
    const presets = ["You", "Operator", "Lead", "Dev"].map((preset) => {
      const on = cfg.userName.toLowerCase() === preset.toLowerCase();
      return `<button type="button" class="${on ? "is-on" : ""}" data-act="set-user-name-preset" data-id="${esc(preset)}" aria-pressed="${on}">${esc(personName(preset))}</button>`;
    }).join("");
    body = group(t("Profile", "โปรไฟล์"),
      row(t("Display name", "ชื่อที่แสดง"), t("Shown on your posts in every place", "แสดงบนข้อความของคุณในทุกที่"),
        `<input class="ap-input" type="text" value="${esc(cfg.userName)}" maxlength="36" data-change="set-user-name" placeholder="${t("Enter your name", "ใส่ชื่อของคุณ")}" aria-label="${t("Display name", "ชื่อที่แสดง")}">`) +
      row(t("Quick names", "ชื่อสำเร็จรูป"), t("One click to use a common name", "คลิกเดียวเพื่อใช้ชื่อที่ใช้บ่อย"), `<span class="ap-seg" role="group" aria-label="${t("Quick names", "ชื่อสำเร็จรูป")}">${presets}</span>`) +
      row("Language · ภาษา", t("Interface language · changes at once, no restart", "ภาษาของหน้าจอ · เปลี่ยนทันที ไม่ต้องรีสตาร์ต"), `<span class="set-lang">${seg("set-language", cfg.language, [["en", "English"], ["th", "ไทย"]], "Language · ภาษา")}</span>`) +
      row(t("Keep Thai loanwords whole", "ไม่ตัดคำทับศัพท์กลางคำ"), t("Lines never break inside โปรเจกต์, เอเจนต์, เทอร์มินัล … (11 words)", "ไม่ขึ้นบรรทัดใหม่กลางคำ โปรเจกต์ เอเจนต์ เทอร์มินัล … (11 คำ)"),
        sw(cfg.thaiWrap, t("Keep Thai loanwords whole", "ไม่ตัดคำทับศัพท์กลางคำ"), "set-thai-wrap", cfg.thaiWrap ? "false" : "true"))) +
      // Hovering English or ไทย lights up its preview card (settings.css, :has); a click applies at once.
      `<h3 class="set-group-title">${t("Preview", "ตัวอย่าง")}</h3><div class="set-lang-preview">` +
      [["en", "English", "Needs you · 3", "Codex asks to run cargo test in the project terminal."], ["th", "ไทย", "รอคุณอยู่ · 3", "Codex ขอรัน cargo test ในเทอร์มินัลของโปรเจกต์"]].map(([id, name, head, line]) =>
        `<div class="set-lang-card${cfg.language === id ? " is-on" : ""}" data-lang="${id}" lang="${id}"><small>${name}</small><b>${head}</b><p>${line}</p></div>`).join("") + "</div>";
  } else if (page === "appearance") {
    lead = t("Black is the default. Graphite is a softer dark; Light keeps warm paper.", "Black เป็นค่าเริ่มต้น Graphite เป็นธีมมืดที่นุ่มกว่า ส่วน Light ใช้โทนกระดาษอุ่น");
    const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ?? true;
    const following = cfg.themeMode === "system";
    const shownTheme = resolvedThemeOf(cfg.themeMode, systemDark);
    const themeCards = THEMES.map((th0) => {
      const on = shownTheme === th0.id;
      return `<button type="button" class="ap-theme ${on ? "is-on" : ""}" data-act="set-theme-mode" data-id="${esc(th0.id)}" aria-pressed="${on}">
        <span class="ap-theme-preview" data-preview="${esc(th0.id)}" aria-hidden="true"><i></i><i></i><i></i></span>
        <span class="ap-theme-label"><span class="ap-radio" aria-hidden="true"></span><b>${esc(th0.name)}</b>${th0.id === "dark" ? `<small>${t("Default", "ค่าเริ่มต้น")}</small>` : ""}</span>
      </button>`;
    }).join("");
    const swatches = ACCENT_COLORS.map((acc) => {
      const on = cfg.accentColor === acc.id;
      const color = activeTheme === "light" ? acc.lightHex : acc.hex;
      const label = acc.id === "orange" ? `${acc.name} (${t("default", "ค่าเริ่มต้น")})` : acc.name;
      return `<button type="button" class="ap-swatch ${on ? "is-on" : ""}" data-act="set-accent-color" data-id="${esc(acc.id)}" aria-pressed="${on}" aria-label="${esc(label)}" title="${esc(label)}" style="--swatch:${esc(color)}"></button>`;
    }).join("");
    const motionOff = Boolean(state.motionOff || state.systemReduced);
    body = `<h3 class="set-group-title">${t("Theme", "ธีม")}</h3><div class="ap-themes" role="group" aria-label="${t("Theme", "ธีม")}">${themeCards}</div>` +
      `<div class="ap-card set-follow">${row(t("Follow system appearance", "ตามรูปลักษณ์ของระบบ"), t("Uses Light when your system is light and Black when it is dark", "ใช้ Light ตอนระบบสว่าง และ Black ตอนระบบมืด"),
        sw(following, t("Follow system appearance", "ตามรูปลักษณ์ของระบบ"), "set-theme-mode", following ? shownTheme : "system"))}</div>` +
      group(t("Accent", "สีเน้นและการแสดงผล"),
        row(t("Accent color", "สีเน้น"), t("Selection, focus and the current place", "การเลือก โฟกัส และตำแหน่งปัจจุบัน"), `<span class="ap-swatches" role="group" aria-label="${t("Accent color", "สีเน้น")}">${swatches}</span>`) +
        row(t("Contrast", "ความคมชัด"), t("High raises text and line contrast", "สูง เพิ่มความคมชัดของข้อความและเส้น"), seg("set-contrast-mode", cfg.contrastMode, [["high", t("High", "สูง")], ["standard", t("Standard", "มาตรฐาน")]], t("Contrast", "ความคมชัด"))) +
        row(t("Surface", "พื้นผิว"), t("Liquid adds depth and gloss; Flat uses solid fills and hairlines", "ลิควิด มีมิติและความเงา ส่วน เรียบ ใช้สีทึบและเส้นขอบบาง"), seg("set-ui-surface", cfg.uiSurface, [["liquid", t("Liquid", "ลิควิด")], ["flat", t("Flat", "เรียบ")]], t("Surface", "พื้นผิว"))) +
        row(t("Agent picture", "รูปของเอเจนต์"), t("Changes everywhere at once, on this computer only", "เปลี่ยนพร้อมกันทุกหน้า เฉพาะเครื่องนี้"), seg("set-agent-picture", cfg.agentPicture, [["face", t("Agent face", "หน้าเอเจนต์")], ["logo", t("Provider logo", "โลโก้ผู้ให้บริการ")]], t("Agent picture", "รูปของเอเจนต์"))) +
        row(t("Density", "ความหนาแน่น"), t("Row and control height", "ความสูงของแถวและปุ่ม"), seg("set-ui-density", cfg.uiDensity, [["compact", t("Compact", "กะทัดรัด")], ["default", t("Default", "ปกติ")], ["comfortable", t("Comfortable", "โปร่ง")]], t("Density", "ความหนาแน่น"))) +
        row(t("App size", "ขนาดทั้งแอป"), appSizeLimited()
          ? t(`This window is too narrow for ${cfg.appSize}%. Make it wider to see the full size`, `หน้าต่างแคบเกินไปสำหรับ ${cfg.appSize}% ขยายหน้าต่างเพื่อให้ได้ขนาดเต็ม`)
          : t("Text, buttons and spacing. Terminal text keeps its own size", "ตัวอักษร ปุ่ม และระยะห่าง ตัวอักษรในเทอร์มินัลใช้ขนาดของตัวเอง"),
        seg("set-app-size", cfg.appSize, APP_SIZES.map((n) => [n, n + "%"]), t("App size", "ขนาดทั้งแอป"))) +
        row(t("Message text size", "ขนาดตัวอักษรข้อความ"), t("Conversations and the reader", "บทสนทนาและหน้าอ่าน"),
          `<span class="ap-select-wrap"><select class="ap-select" data-change="reader-size" aria-label="${t("Message text size", "ขนาดตัวอักษรข้อความ")}">${readingSizeOptions(readingSize(state.readerSize))}</select>${icon("down", 12)}</span>`) +
        row(t("Reduce motion", "ลดการเคลื่อนไหว"), state.systemReduced ? t("On because your system asks for reduced motion", "เปิดอยู่เพราะระบบขอให้ลดการเคลื่อนไหว") : t("Stops moving backgrounds and slow transitions", "หยุดพื้นหลังที่เคลื่อนไหวและการเปลี่ยนภาพช้า ๆ"),
          sw(motionOff, t("Reduce motion", "ลดการเคลื่อนไหว"), "motion", null, state.systemReduced ? " disabled" : "")));
  } else if (page === "notifications") {
    ({ lead, body } = notificationsPanel(state, { row, group, sw, t }));
  } else if (page === "agents") {
    lead = t("Defaults for new sessions and when to warn about limits.", "ค่าเริ่มต้นของเซสชันใหม่ และเวลาที่จะเตือนเรื่องโควตา");
    const providers = PROVIDERS.map((prov) => {
      const on = cfg.defaultProvider === prov;
      return `<button type="button" class="${on ? "is-on" : ""}" data-act="set-default-provider" data-id="${esc(prov)}" aria-pressed="${on}">${avatar(prov, "tiny")}<span>${esc(prov)}</span></button>`;
    }).join("");
    const dirs = credentialDirs();
    body = group("",
      row(t("Default tool", "เครื่องมือเริ่มต้น"), t("Preselected in New session", "เลือกไว้ล่วงหน้าตอนสร้างเซสชันใหม่"), `<span class="ap-seg set-providers" role="group" aria-label="${t("Default tool", "เครื่องมือเริ่มต้น")}">${providers}</span>`, "set-row-wrap") +
      row(t("Install the century-board skill automatically", "ติดตั้ง century-board skill อัตโนมัติ"), t("Writes .agents/skills and .claude/skills when you open a folder", "เขียน .agents/skills และ .claude/skills เมื่อเปิดโฟลเดอร์"),
        sw(cfg.autoInstallSkill, t("Install the century-board skill automatically", "ติดตั้ง century-board skill อัตโนมัติ"), "set-auto-skill", cfg.autoInstallSkill ? "false" : "true")) +
      row(t("Low-quota warning", "เตือนเมื่อโควตาใกล้หมด"), t("Warn when any window has this much left or less", "เตือนเมื่อหน้าต่างใดเหลือเท่านี้หรือน้อยกว่า"),
        seg("set-quota-threshold", cfg.quotaAlertThreshold, [10, 15, 20, 25, 30].map((n) => [n, n + "%"]), t("Low-quota warning", "เตือนเมื่อโควตาใกล้หมด"))) +
      row(t("Stop line", "เส้นหยุด"), t("At this much left, Century stops waking and starting agents by itself and asks you. Work already running goes on, and what you write always gets through.", "เหลือเท่านี้เมื่อไร Century จะหยุดปลุกและเปิดเอเจนต์เอง แล้วถามคุณก่อน งานที่ทำอยู่ยังทำต่อ และข้อความที่คุณพิมพ์ไปถึงเสมอ"),
        seg("set-stop-percent", state.data?.stopLine?.percent ?? 5, [[0, t("Off", "ปิด")], [5, "5%"], [10, "10%"], [20, "20%"]], t("Stop line", "เส้นหยุด"))) +
      row(t("Stop line for API keys", "เส้นหยุดของ API key"), t("For each agent on an API key, per month. Counted from the CLI's own records on this computer, so your provider's bill can differ.", "คิดต่อเอเจนต์ที่ใช้ API key ต่อเดือน นับจากบันทึกของ CLI ในเครื่องนี้ ยอดจริงของผู้ให้บริการอาจต่างไป"),
        seg("set-stop-usd", state.data?.stopLine?.usd ?? 0, [[0, t("Off", "ปิด")], ...[10, 20, 50, 100].map((n) => [n, "$" + n])], t("Stop line for API keys", "เส้นหยุดของ API key"))) +
      row(t("Credential folders", "โฟลเดอร์ล็อกอินของ CLI"), dirs.length
        ? `${t("Extra OAuth folders read for live quotas", "โฟลเดอร์ OAuth เพิ่มเติมที่ใช้อ่านโควตา")}<span class="set-dirs">${dirs.map((d) => `<code>${esc(d)}</code>`).join("")}</span>`
        : t("Extra OAuth folders read for live quotas", "โฟลเดอร์ OAuth เพิ่มเติมที่ใช้อ่านโควตา"),
        `<button type="button" class="set-btn" data-act="insight-pick-cred-dir">${t("Add folder…", "เพิ่มโฟลเดอร์…")}</button>`));
  } else if (page === "library") {
    ({ lead, body } = libraryPanel(state));
  } else if (page === "relay") {
    ({ lead, body } = profilePanel(state));
    body += remoteGroup(state, { row, group, sw });
  } else if (page === "keyboard") {
    lead = t("Shortcuts work in every place.", "ปุ่มลัดใช้ได้ในทุกที่");
    const mac = isMac();
    const mod = mac ? "⌘" : "Ctrl", alt = mac ? "⌥" : "Alt", shift = mac ? "⇧" : "Shift";
    const keys = (...k) => `<span class="set-keys">${k.map((x) => `<kbd>${esc(x)}</kbd>`).join("")}</span>`;
    const list = [
      [t("Search and commands", "ค้นหาและคำสั่ง"), keys(mod, "K")],
      [t("New session", "เซสชันใหม่"), keys(mod, "N")],
      [t("New task or card (on the board)", "งานหรือการ์ดใหม่ (บนบอร์ด)"), keys(mod, shift, "N")],
      [t("Settings", "การตั้งค่า"), keys(mod, ",")],
      [t("Send a message", "ส่งข้อความ"), keys("↵")],
      [t("New line in a message", "ขึ้นบรรทัดใหม่ในข้อความ"), keys(shift, "↵")],
      [t("Next or previous sidebar row", "แถวถัดไปหรือก่อนหน้าในแถบข้าง"), keys(alt, "↓") + keys(alt, "↑")],
      [t("Move a focused board card", "ย้ายการ์ดที่โฟกัสบนบอร์ด"), keys("M") + keys(alt, "←") + keys(alt, "→")],
      [t("Undo the last board move", "เลิกทำการย้ายการ์ดล่าสุด"), keys(mod, "Z")],
    ];
    body = group("", list.map(([label, k]) => row(label, "", k, "set-key-row")).join(""));
  } else if (page === "advanced") {
    lead = t("Reset parts of Century on this device. Your git checkouts are never touched.", "รีเซ็ตบางส่วนของ Century บนเครื่องนี้ โดยไม่แตะโค้ดใน git ของคุณ");
    body = group("", row(t("Restore default settings", "คืนค่าเริ่มต้น"), t("Theme, accent, contrast, agent picture, density, text size and agent defaults", "ธีม สีเน้น ความคมชัด รูปของเอเจนต์ ความหนาแน่น ขนาดตัวอักษร และค่าเริ่มต้นของเอเจนต์"),
      `<button type="button" class="set-btn" data-act="reset-all-settings">${t("Reset defaults", "คืนค่าเริ่มต้น")}</button>`));
  } else {
    const version = state.data?.appVersion || "";
    body = `<div class="ap-card set-about">
      <span class="set-about-mark" aria-hidden="true"><svg width="32" height="18" viewBox="0 0 16 9" shape-rendering="crispEdges"><path class="mk-coral" d="M1 2h4v4h-4z"/><path class="mk-saffron" d="M6 1h4v5h-4z"/><path class="mk-jade" d="M11 2h4v4h-4z"/><path class="mk-table" d="M0 6h16v2h-16z"/></svg></span>
      <span class="set-about-text"><b>Century</b><code>${esc(version ? t("Version ", "เวอร์ชัน ") + version : t("Version unavailable", "ไม่ทราบเวอร์ชัน"))}</code></span>
    </div>` + updatesGroup(state, t, group, row);
  }

  const navItems = SETTINGS_PAGES.map((p) => {
    const on = p.id === page;
    return `<button type="button" class="set-nav-item${on ? " is-on" : ""}" data-act="settings-page" data-id="${p.id}"${on ? ' aria-current="page"' : ""}>${icon(p.glyph, 15)}<span>${esc(th ? p.th : p.name)}</span></button>`;
  }).join("");
  return `<section class="set settings-studio" aria-label="${t("Settings", "การตั้งค่า")}">
    <header class="set-head"><h1>${icon("settings", 16)}<span>${t("Settings", "การตั้งค่า")}</span></h1>
      <button type="button" class="set-btn set-done" data-act="settings-done">${t("Done", "เสร็จ")}</button></header>
    <div class="set-body">
      <nav class="set-nav" aria-label="${t("Settings sections", "หมวดการตั้งค่า")}">${navItems}</nav>
      <div class="set-panel" id="settings-${page}" data-settings-page="${page}">
        <h2 tabindex="-1">${esc(th ? meta.th : meta.name)}</h2>${lead ? `<p class="set-lead">${lead}</p>` : ""}
        ${body}
      </div>
    </div>
  </section>`;
}
