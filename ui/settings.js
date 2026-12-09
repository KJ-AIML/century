import { avatar, esc, icon } from "./visuals.js";
import { readingSize, readingSizeOptions } from "./reader.js";

export const SETTINGS_KEY = "century-settings-v1";
const APPEARANCE_KEY = "century-appearance-v2";

// Theme choices. "dark" is Black, the default; "system" follows the OS (dark -> Black).
// The seven app templates were retired in rework R2 (ui/appearance.js migrates a saved one).
export const THEME_MODES = ["dark", "graphite", "light", "system"];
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
  themeMode: "dark",
  accentColor: "orange",
  contrastMode: "high",
  uiDensity: "compact",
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
    themeMode: THEME_MODES.includes(appearance) ? appearance : DEFAULTS.themeMode,
    accentColor: ACCENT_COLORS.some((c) => c.id === parsed.accentColor) ? parsed.accentColor : DEFAULTS.accentColor,
    contrastMode: ["high", "standard"].includes(parsed.contrastMode) ? parsed.contrastMode : DEFAULTS.contrastMode,
    uiDensity: ["compact", "default", "comfortable"].includes(parsed.uiDensity) ? parsed.uiDensity : DEFAULTS.uiDensity,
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
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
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
  const modeText = themeLabel(cfg.themeMode);
  const initials = userInitials(cfg.userName);

  return `<button type="button" class="rail-profile-btn ${isCurrent ? "current" : ""}" data-act="nav" data-view="settings" ${isCurrent ? 'aria-current="page"' : ""} title="Settings &amp; Appearance (${esc(cfg.userName)})">
    <span class="rail-profile-avatar" aria-hidden="true">
      <b>${esc(initials)}</b>
      <i class="rail-profile-dot"></i>
    </span>
    <span class="rail-profile-copy">
      <strong>${esc(cfg.userName)}</strong>
      <small>${esc(modeText)}</small>
    </span>
    <span class="rail-profile-gear" aria-hidden="true">${icon("settings", 16)}</span>
  </button>`;
}

export function settingsPage(state) {
  const cfg = state.settings || readSettings();
  const th = cfg.language === "th";
  const activeTheme = document.documentElement.dataset.theme || "dark";
  const initials = userInitials(cfg.userName);

  const namePresets = ["You", "Operator", "Lead", "Dev"].map((preset) => {
    const active = cfg.userName.toLowerCase() === preset.toLowerCase();
    return `<button type="button" class="st-name-chip ${active ? "is-active" : ""}" data-act="set-user-name-preset" data-id="${esc(preset)}">${esc(preset)}</button>`;
  }).join("");

  const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ?? true;
  const following = cfg.themeMode === "system";
  const shownTheme = resolvedThemeOf(cfg.themeMode, systemDark);
  const themeCards = THEMES.map((t) => {
    const on = shownTheme === t.id;
    return `<button type="button" class="ap-theme ${on ? "is-on" : ""}" data-act="set-theme-mode" data-id="${esc(t.id)}" aria-pressed="${on}">
      <span class="ap-theme-preview" data-preview="${esc(t.id)}" aria-hidden="true"><i></i><i></i><i></i></span>
      <span class="ap-theme-label"><span class="ap-radio" aria-hidden="true"></span><b>${esc(t.name)}</b>${t.id === "dark" ? `<small>${th ? "ค่าเริ่มต้น" : "Default"}</small>` : ""}</span>
    </button>`;
  }).join("");

  const accentSwatches = ACCENT_COLORS.map((acc) => {
    const on = cfg.accentColor === acc.id;
    const color = activeTheme === "light" ? acc.lightHex : acc.hex;
    const label = acc.id === "orange" ? `${acc.name} (${th ? "ค่าเริ่มต้น" : "default"})` : acc.name;
    return `<button type="button" class="ap-swatch ${on ? "is-on" : ""}" data-act="set-accent-color" data-id="${esc(acc.id)}" aria-pressed="${on}" aria-label="${esc(label)}" title="${esc(label)}" style="--swatch:${esc(color)}"></button>`;
  }).join("");

  const seg = (act, current, items) => `<span class="ap-seg" role="group">${items.map(([id, label]) =>
    `<button type="button" class="${current === id ? "is-on" : ""}" data-act="${act}" data-id="${esc(id)}" aria-pressed="${current === id}">${esc(label)}</button>`).join("")}</span>`;
  const contrastSeg = seg("set-contrast-mode", cfg.contrastMode, [["high", th ? "สูง" : "High"], ["standard", th ? "มาตรฐาน" : "Standard"]]);
  const densitySeg = seg("set-ui-density", cfg.uiDensity, [["compact", th ? "กะทัดรัด" : "Compact"], ["default", th ? "ปกติ" : "Default"], ["comfortable", th ? "โปร่ง" : "Comfortable"]]);
  const textSize = `<select class="ap-select" data-change="reader-size" aria-label="${th ? "ขนาดตัวอักษรข้อความ" : "Message text size"}">${readingSizeOptions(readingSize(state.readerSize))}</select>`;
  const row = (title, sub, control) => `<div class="ap-row"><div class="ap-row-text"><b>${title}</b><small>${sub}</small></div>${control}</div>`;

  const thresholdButtons = [10, 15, 20, 25, 30]
    .map((pct) => {
      const active = Number(cfg.quotaAlertThreshold) === pct;
      return `<button type="button" class="st-seg-btn ${active ? "is-active" : ""}" data-act="set-quota-threshold" data-id="${pct}" aria-pressed="${active}">
        &le; ${pct}%
      </button>`;
    })
    .join("");

  const providerButtons = ["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok"]
    .map((prov) => {
      const active = cfg.defaultProvider === prov;
      return `<button type="button" class="st-prov-pill ${active ? "is-active" : ""}" data-act="set-default-provider" data-id="${esc(prov)}" aria-pressed="${active}">
        ${avatar(prov, "tiny")}
        <span>${esc(prov)}</span>
        ${active ? icon("check", 12) : ""}
      </button>`;
    })
    .join("");

  return `<section class="settings-studio" aria-label="Settings and appearance">
    <header class="st-hero">
      <div class="st-hero-copy">
        <div class="st-eyebrow">${icon("settings", 13)}<span>SETTINGS &amp; APPEARANCE</span></div>
        <h1>${th ? "โปรไฟล์ ธีม และการตั้งค่า" : "Profile, Appearance &amp; Preferences"}</h1>
        <p>${th ? "ตั้งค่าชื่อโปรไฟล์ เลือกธีม Black, Graphite หรือ Light สีเน้น ความคมชัด ความหนาแน่น และตั้งค่าระบบทีม AI" : "Your local profile, theme (Black, Graphite or Light), accent, contrast and density, and AI workspace preferences."}</p>
      </div>
      <div class="st-hero-actions">
        <button type="button" class="button primary" data-act="preview-template-desk">${icon("chat", 15)}<span>${th ? "กลับไปหน้า Desk" : "Back to Desk"}</span></button>
        <button type="button" class="button" data-act="reset-all-settings">${icon("refresh", 14)}<span>${th ? "คืนค่าเริ่มต้น" : "Reset defaults"}</span></button>
      </div>
    </header>

    <section class="st-profile-card" aria-label="Local user profile">
      <div class="st-profile-left">
        <div class="st-profile-avatar"><b>${esc(initials)}</b></div>
        <div class="st-profile-meta">
          <span class="st-sec-num">${th ? "LOCAL OPERATOR PROFILE · โปรไฟล์มุมซ้ายล่าง" : "LOCAL OPERATOR PROFILE"}</span>
          <strong>${esc(cfg.userName)}</strong>
          <small>${esc(cfg.userRole)} · ${esc(themeLabel(cfg.themeMode))}</small>
        </div>
      </div>
      <div class="st-profile-controls">
        <label class="st-profile-field">
          <span>${th ? "Display Name · ชื่อผู้ใช้เครื่องนี้" : "Display Name"}</span>
          <input type="text" value="${esc(cfg.userName)}" maxlength="36" data-change="set-user-name" placeholder="Enter your name">
        </label>
        <div class="st-name-chips" aria-label="Quick name presets">
          ${namePresets}
        </div>
        <div class="st-profile-field">
          <span>${th ? "Language · ภาษา" : "Language"}</span>
          <div class="st-seg-row">
            <button type="button" class="st-seg-btn ${cfg.language === "en" ? "is-active" : ""}" data-act="set-language" data-id="en" aria-pressed="${cfg.language === "en"}">English</button>
            <button type="button" class="st-seg-btn ${cfg.language === "th" ? "is-active" : ""}" data-act="set-language" data-id="th" aria-pressed="${cfg.language === "th"}">ไทย</button>
          </div>
        </div>
      </div>
    </section>

    <section class="st-section ap-section" aria-labelledby="st-sec-appearance">
      <div class="st-sec-head">
        <div>
          <h2 id="st-sec-appearance">${th ? "รูปลักษณ์" : "Appearance"}</h2>
          <p>${th ? "Black เป็นค่าเริ่มต้น Graphite เป็นธีมมืดที่นุ่มกว่า ส่วน Light ใช้โทนกระดาษอุ่น" : "Black is the default. Graphite is a softer dark; Light keeps warm paper."}</p>
        </div>
      </div>
      <div class="ap-group">
        <h3 class="ap-group-title">${th ? "ธีม" : "Theme"}</h3>
        <div class="ap-themes">${themeCards}</div>
        <div class="ap-card">
          ${row(th ? "ตามรูปลักษณ์ของระบบ" : "Follow system appearance", th ? "ใช้ Light ตอนระบบสว่าง และ Black ตอนระบบมืด" : "Uses Light when your system is light and Black when it is dark",
            `<button type="button" class="ap-switch ${following ? "is-on" : ""}" role="switch" aria-checked="${following}" aria-label="${th ? "ตามรูปลักษณ์ของระบบ" : "Follow system appearance"}" data-act="set-theme-mode" data-id="${following ? esc(shownTheme) : "system"}"></button>`)}
        </div>
      </div>
      <div class="ap-group">
        <h3 class="ap-group-title">${th ? "สีเน้นและการแสดงผล" : "Accent"}</h3>
        <div class="ap-card">
          ${row(th ? "สีเน้น" : "Accent colour", th ? "การเลือก โฟกัส และตำแหน่งปัจจุบัน" : "Selection, focus and the current place", `<span class="ap-swatches" role="group" aria-label="${th ? "สีเน้น" : "Accent colour"}">${accentSwatches}</span>`)}
          ${row(th ? "ความคมชัด" : "Contrast", th ? "สูง เพิ่มความคมชัดของข้อความและเส้น" : "High raises text and line contrast", contrastSeg)}
          ${row(th ? "ความหนาแน่น" : "Density", th ? "ความสูงของแถวและปุ่ม" : "Row and control height", densitySeg)}
          ${row(th ? "ขนาดตัวอักษรข้อความ" : "Message text size", th ? "บทสนทนาและหน้าอ่าน" : "Conversations and the reader", textSize)}
        </div>
      </div>
    </section>

    <section class="st-section" aria-labelledby="st-sec-ai">
      <div class="st-sec-head">
        <div>
          <span class="st-sec-num">AI TEAM &amp; QUOTA GUARD</span>
          <h2 id="st-sec-ai">${th ? "ระบบทีม AI และการแจ้งเตือนโควต้า" : "Collaboration, Board Skill &amp; Quota Alerts"}</h2>
          <p>${th ? "กำหนดค่าเริ่มต้นสำหรับการทำงานร่วมกันของ AI 6 ค่าย และเกณฑ์แจ้งเตือนโควต้า" : "Configure multi-agent skill installation, low-quota alerts, and default coding engine."}</p>
        </div>
      </div>

      <div class="st-subgrid">
        <div class="st-box">
          <div class="st-box-head">
            <strong>${th ? "ติดตั้ง Board Skill อัตโนมัติ" : "Auto-Install Century Board Skill"}</strong>
            <small>${th ? "เขียนไฟล์ .agents/skills และ .claude/skills อัตโนมัติเมื่อเปิดโปรเจกต์" : "Automatically writes .agents/skills and .claude/skills when adding a project."}</small>
          </div>
          <div class="st-seg-row">
            <button type="button" class="st-seg-btn ${cfg.autoInstallSkill ? "is-active" : ""}" data-act="set-auto-skill" data-id="true" aria-pressed="${cfg.autoInstallSkill}">
              ${icon("check", 13)} ${th ? "เปิดอัตโนมัติ" : "Enabled"}
            </button>
            <button type="button" class="st-seg-btn ${!cfg.autoInstallSkill ? "is-active" : ""}" data-act="set-auto-skill" data-id="false" aria-pressed="${!cfg.autoInstallSkill}">
              ${th ? "ติดตั้งเอง" : "Manual"}
            </button>
          </div>
        </div>

        <div class="st-box">
          <div class="st-box-head">
            <strong>${th ? "เกณฑ์เตือนโควต้าใกล้หมด" : "Low-Quota Warning Threshold"}</strong>
            <small>${th ? "แจ้งเตือนเมื่อโควต้า 5-hour เหลือต่ำกว่าเกณฑ์ที่ตั้งไว้" : "Shows topbar and Quotas alert banner when 5-hour remaining quota drops below threshold."}</small>
          </div>
          <div class="st-seg-row">
            ${thresholdButtons}
          </div>
        </div>

        <div class="st-box">
          <div class="st-box-head">
            <strong>${th ? "ค่าย AI เริ่มต้น" : "Default AI Engine"}</strong>
            <small>${th ? "ค่าย AI ที่เลือกไว้ล่วงหน้าเมื่อกดสร้าง Session ใหม่" : "Pre-selected AI tool when opening the New Session dialog."}</small>
          </div>
          <div class="st-prov-list">
            ${providerButtons}
          </div>
        </div>
      </div>
    </section>

    <section class="st-section" aria-labelledby="st-sec-relay">
      <div class="st-sec-head">
        <div>
          <span class="st-sec-num">CLOUD RELAY · CROSS-DEVICE TEAM</span>
          <h2 id="st-sec-relay">${th ? "เซิร์ฟเวอร์กลางส่วนตัว (Cloudflare Workers)" : "Private Cloud Relay (Cloudflare Workers)"}</h2>
          <p>${th ? "เชื่อมต่อ Mac และ Windows PC ข้ามอินเทอร์เน็ตโดยไม่ต้องตั้งค่า openssl หรือรันสคริปต์ LAN ในเครื่อง" : "Sync Mac and Windows agent sessions across the internet without openssl certificates or local LAN gateways."}</p>
        </div>
      </div>

      <div class="st-box st-relay-box">
        <div class="st-box-head">
          <strong>${th ? "เชื่อมต่อ Cloudflare Relay ของคุณ" : "Connect Your Private Relay"}</strong>
          <small>${state.data?.teamRelay?.url
            ? esc((th ? "เชื่อมต่ออยู่กับ " : "Configured: ") + state.data.teamRelay.url)
            : esc(th ? "Deploy โฟลเดอร์ relay/ ขึ้น Cloudflare Workers แล้วนำ URL + RELAY_SECRET มาใส่ที่นี่" : "Deploy the relay/ folder to Cloudflare Workers, then enter your Worker URL and RELAY_SECRET below.")}</small>
        </div>
        <form class="form-grid st-relay-form" data-form="team-relay-config">
          <label class="field">
            <span>${th ? "Cloud Relay URL" : "Cloud Relay URL"}</span>
            <input name="url" type="url" required autocomplete="off" placeholder="https://century-relay.your-name.workers.dev" value="${esc(state.data?.teamRelay?.url || "")}">
          </label>
          <label class="field">
            <span>${th ? "Relay Access Secret (RELAY_SECRET)" : "Relay Access Secret (RELAY_SECRET)"}</span>
            <input name="secret" type="password" autocomplete="off" placeholder="${esc(state.data?.teamRelay?.hasSecret ? (th ? "บันทึกไว้แล้ว (เว้นว่างเพื่อใช้ค่าเดิม)" : "Saved (leave blank to keep current)") : "Enter your RELAY_SECRET")}">
          </label>
          <div class="st-relay-actions">
            ${state.data?.teamRelay?.url ? `<button type="button" class="button" data-act="clear-relay-config">${th ? "ล้างการตั้งค่า" : "Clear relay"}</button>` : ""}
            <button type="submit" class="button primary">${th ? "บันทึกและทดสอบการเชื่อมต่อ" : "Save & test connection"}</button>
          </div>
        </form>
      </div>
    </section>
  </section>`;
}
