import { avatar, esc, icon } from "./visuals.js";

export const SETTINGS_KEY = "century-settings-v1";
const APPEARANCE_KEY = "century-appearance-v2";

export const UI_TEMPLATES = [
  {
    id: "signal-paper",
    name: "Signal Paper",
    tag: "Research Ledger",
    summary: "Warm paper, one signal orange, braced mono labels, hairline rules and square corners.",
    summaryTh: "กระดาษโทนอุ่น สีส้มสัญญาณหนึ่งสี ป้ายกำกับ Mono ในวงเล็บปีกกา เส้นบางและมุมเหลี่ยม",
    previewKind: "signal",
  },
  {
    id: "solid-glass",
    name: "Solid Glass",
    tag: "DeepLethe Console",
    summary: "Neutral smoky glass panes with a crisp 1px top rim light and recessed active trays.",
    summaryTh: "กระจกทึบแสงโทน Neutral Smoky พร้อมเส้นแสงสะท้อนขอบบน 1px และถาดเซาะร่องลึก",
    previewKind: "glass",
  },
  {
    id: "split-technical",
    name: "Technical Blueprint",
    tag: "Architectural CAD Grid",
    summary: "55/45 engineering blueprint layout, sharp 2px corners, corner brackets, and monospace metrics.",
    summaryTh: "ตารางวิศวกรรมพิมพ์เขียว 55/45 ขอบเหลี่ยมคม 2px หมุดมุม L-Bracket และตัวเลข Monospace",
    previewKind: "technical",
  },
  {
    id: "warm-paper",
    name: "Warm Paper & Espresso",
    tag: "Editorial Ledger",
    summary: "Warm archival stone parchment with deep espresso ink for effortless all-day readability.",
    summaryTh: "โทนกระดาษปอนด์อบอุ่นและหมึกสีเข้มคมชัดระดับสิ่งพิมพ์ อ่านสบายตาตลอดวัน",
    previewKind: "paper",
  },
  {
    id: "molded-instrument",
    name: "Tactile Instrument",
    tag: "Hardware Console",
    summary: "Molded beveled hardware plates, recessed digital telemetry wells, and high-contrast LEDs.",
    summaryTh: "แผงควบคุมฮาร์ดแวร์มีมิติปุ่มกดจริง พร้อมหน้าจอแสดงผลเซาะร่องลึกและไฟสถานะ LED",
    previewKind: "instrument",
  },
  {
    id: "minimal-list",
    name: "Minimal Linear",
    tag: "Pure Directory",
    summary: "Zero-card flat typography with thin horizontal hairline dividers inspired by Linear and Zed.",
    summaryTh: "ตัดกรอบการ์ดทิ้งทั้งหมด เหลือเพียงเส้นคั่นแนวนอนบางเฉียบและ Typography สไตล์ Linear",
    previewKind: "minimal",
  },
  {
    id: "carbon-orange",
    name: "Carbon Studio",
    tag: "Classic Workbench",
    summary: "Century's classic high-contrast carbon slate with warm orange focal accents.",
    summaryTh: "โทนคาร์บอนมาตรฐานของ Century คมชัด สมดุล พร้อมไฮไลต์สีส้มอบอุ่น",
    previewKind: "carbon",
  },
];

export const ACCENT_COLORS = [
  { id: "orange", name: "Century Orange", hex: "#ff8c38", lightHex: "#d45d22" },
  { id: "emerald", name: "Signal Emerald", hex: "#10b981", lightHex: "#0f764a" },
  { id: "blue", name: "Royal Cobalt", hex: "#3b82f6", lightHex: "#1d4ed8" },
  { id: "amber", name: "Amber Gold", hex: "#f59e0b", lightHex: "#b45309" },
  { id: "rose", name: "Crimson Rose", hex: "#f43f5e", lightHex: "#be123c" },
  { id: "mono", name: "Monochrome Ink", hex: "#e2e8f0", lightHex: "#1e293b" },
];

const DEFAULTS = {
  userName: "You",
  userRole: typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "") ? "Local Studio · This Mac" : "Local Studio · This PC",
  language: "en",
  themeMode: "dark",
  uiTemplate: "solid-glass",
  accentColor: "orange",
  contrastMode: "high",
  uiDensity: "default",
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
    if (["dark", "light", "system"].includes(savedApp)) appearance = savedApp;
  } catch {}
  return {
    userName: typeof parsed.userName === "string" && parsed.userName.trim() ? parsed.userName.trim().slice(0, 40) : DEFAULTS.userName,
    userRole: typeof parsed.userRole === "string" && parsed.userRole.trim() ? parsed.userRole.trim().slice(0, 50) : DEFAULTS.userRole,
    language: ["en", "th"].includes(parsed.language) ? parsed.language : DEFAULTS.language,
    themeMode: ["dark", "light", "system"].includes(appearance) ? appearance : DEFAULTS.themeMode,
    uiTemplate: UI_TEMPLATES.some((t) => t.id === parsed.uiTemplate) ? parsed.uiTemplate : DEFAULTS.uiTemplate,
    accentColor: ACCENT_COLORS.some((c) => c.id === parsed.accentColor) ? parsed.accentColor : DEFAULTS.accentColor,
    contrastMode: ["high", "standard"].includes(parsed.contrastMode) ? parsed.contrastMode : DEFAULTS.contrastMode,
    uiDensity: ["compact", "default", "comfortable"].includes(parsed.uiDensity) ? parsed.uiDensity : DEFAULTS.uiDensity,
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
    if (patch.themeMode && ["dark", "light", "system"].includes(patch.themeMode)) {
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

export function applySettingsToDom(state, customSettings = null) {
  const cfg = customSettings || readSettings();
  const root = document.documentElement;

  const picker = document.getElementById("appearance");
  if (picker && picker.value !== cfg.themeMode) {
    picker.value = cfg.themeMode;
    picker.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    const systemDark = window.matchMedia?.("(prefers-color-scheme: dark)")?.matches ?? true;
    const resolvedTheme = cfg.themeMode === "system" ? (systemDark ? "dark" : "light") : cfg.themeMode;
    if (root.dataset.theme !== resolvedTheme) {
      root.dataset.theme = resolvedTheme;
    }
  }

  root.dataset.uiTemplate = cfg.uiTemplate;
  root.dataset.accentColor = cfg.accentColor;
  root.dataset.contrastMode = cfg.contrastMode;
  root.dataset.uiDensity = cfg.uiDensity;

  if (state) {
    state.settings = cfg;
    state.onboardVariant = cfg.uiTemplate;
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
  const tpl = UI_TEMPLATES.find((t) => t.id === cfg.uiTemplate) || UI_TEMPLATES[0];
  const modeText = cfg.themeMode === "light" ? "Light" : cfg.themeMode === "system" ? "Auto" : "Dark";
  const initials = userInitials(cfg.userName);

  return `<button type="button" class="rail-profile-btn ${isCurrent ? "current" : ""}" data-act="nav" data-view="settings" ${isCurrent ? 'aria-current="page"' : ""} title="Settings &amp; Appearance (${esc(cfg.userName)})">
    <span class="rail-profile-avatar" aria-hidden="true">
      <b>${esc(initials)}</b>
      <i class="rail-profile-dot"></i>
    </span>
    <span class="rail-profile-copy">
      <strong>${esc(cfg.userName)}</strong>
      <small>${esc(modeText)} · ${esc(tpl.name)}</small>
    </span>
    <span class="rail-profile-gear" aria-hidden="true">${icon("settings", 16)}</span>
  </button>`;
}

function renderTemplateMiniPreview(kind) {
  if (kind === "glass") {
    return `<div class="tp-mini tp-mini-glass" aria-hidden="true">
      <div class="tp-mini-rail"><i></i><i></i><i></i></div>
      <div class="tp-mini-main">
        <div class="tp-mini-rim-card"><span class="tp-dot"></span><div class="tp-lines"><b></b><s></s></div><span class="tp-cta-white"></span></div>
        <div class="tp-mini-grid"><div></div><div></div><div></div></div>
      </div>
    </div>`;
  }
  if (kind === "technical") {
    return `<div class="tp-mini tp-mini-technical" aria-hidden="true">
      <div class="tp-mini-rail"><i></i><i></i><i></i></div>
      <div class="tp-mini-main">
        <div class="tp-mini-blueprint">
          <div class="tp-bp-left"><b>01</b><s></s><s></s></div>
          <div class="tp-bp-right"><b>942M</b><s></s><s></s></div>
        </div>
      </div>
    </div>`;
  }
  if (kind === "paper") {
    return `<div class="tp-mini tp-mini-paper" aria-hidden="true">
      <div class="tp-mini-rail"><i></i><i></i><i></i></div>
      <div class="tp-mini-main">
        <div class="tp-paper-sheet">
          <div class="tp-paper-copy"><b></b><s></s><span class="tp-cta-terra"></span></div>
          <div class="tp-paper-card"><i></i><i></i><i></i></div>
        </div>
      </div>
    </div>`;
  }
  if (kind === "signal") {
    return `<div class="tp-mini tp-mini-signal" aria-hidden="true">
      <div class="tp-mini-rail"><i></i><i></i><i></i></div>
      <div class="tp-mini-main">
        <div class="tp-signal-copy"><em>{ }</em><b></b><b></b><s></s><span></span></div>
        <pre class="tp-signal-field">.:=+*#%@
:=+*#%@@
=+*#%@%#
+*#  .:=
*#%  :=+
=+*#%@%#
.:=+*#%@</pre>
      </div>
    </div>`;
  }
  if (kind === "instrument") {
    return `<div class="tp-mini tp-mini-instrument" aria-hidden="true">
      <div class="tp-mini-rail"><i></i><i></i><i></i></div>
      <div class="tp-mini-main">
        <div class="tp-inst-plate">
          <div class="tp-inst-well"><b>942.6M</b><b>$178</b></div>
          <div class="tp-inst-bays"><i></i><i></i><i></i></div>
        </div>
      </div>
    </div>`;
  }
  if (kind === "minimal") {
    return `<div class="tp-mini tp-mini-minimal" aria-hidden="true">
      <div class="tp-mini-rail"><i></i><i></i><i></i></div>
      <div class="tp-mini-main">
        <div class="tp-min-rows">
          <div><b></b><span></span></div>
          <div><b></b><span></span></div>
          <div><b></b><span></span></div>
        </div>
      </div>
    </div>`;
  }
  return `<div class="tp-mini tp-mini-carbon" aria-hidden="true">
    <div class="tp-mini-rail"><i></i><i></i><i></i></div>
    <div class="tp-mini-main">
      <div class="tp-carbon-hero"><b></b><s></s></div>
      <div class="tp-mini-grid"><div></div><div></div><div></div></div>
    </div>
  </div>`;
}

export function settingsPage(state) {
  const cfg = state.settings || readSettings();
  const th = cfg.language === "th";
  const activeTheme = document.documentElement.dataset.theme || "dark";
  const currentTemplate = UI_TEMPLATES.find((t) => t.id === cfg.uiTemplate) || UI_TEMPLATES[0];
  const initials = userInitials(cfg.userName);

  const namePresets = ["You", "Operator", "Lead", "Dev"].map((preset) => {
    const active = cfg.userName.toLowerCase() === preset.toLowerCase();
    return `<button type="button" class="st-name-chip ${active ? "is-active" : ""}" data-act="set-user-name-preset" data-id="${esc(preset)}">${esc(preset)}</button>`;
  }).join("");

  const modeCards = [
    {
      id: "dark",
      title: th ? "Dark Mode · ธีมมืด" : "Dark Mode",
      desc: th ? "พื้นหลังเข้มความเปรียบต่างสูง ลดแสงสะท้อนเวลาทำงานยาวๆ" : "High-contrast dark surfaces engineered for long multi-agent coding sessions.",
      iconName: "moon",
      previewCls: "mode-prev-dark",
    },
    {
      id: "light",
      title: th ? "Light Mode · ธีมสว่าง" : "Light Mode",
      desc: th ? "พื้นหลังสว่างโทนกระดาษ ตัวอักษรหมึกเข้มคมชัด อ่านง่ายในห้องสว่าง" : "Crisp daylight studio surfaces with deep ink contrast for bright rooms.",
      iconName: "sun",
      previewCls: "mode-prev-light",
    },
    {
      id: "system",
      title: th ? "System · ตามระบบปฏิบัติการ" : "System",
      desc: th ? "สลับธีมมืดและธีมสว่างอัตโนมัติตามระบบปฏิบัติการ" : "Automatically follows your system dark and light appearance setting.",
      iconName: "monitor",
      previewCls: "mode-prev-system",
    },
  ]
    .map((m) => {
      const active = cfg.themeMode === m.id;
      return `<button type="button" class="st-mode-card ${active ? "is-active" : ""}" data-act="set-theme-mode" data-id="${esc(m.id)}" aria-pressed="${active}">
        <div class="st-mode-preview ${m.previewCls}" aria-hidden="true">
          <div class="st-mp-window">
            <div class="st-mp-rail"><i></i><i></i></div>
            <div class="st-mp-body"><b></b><s></s><i></i></div>
          </div>
        </div>
        <div class="st-mode-info">
          <div class="st-mode-title-row">
            <span class="st-mode-title">${icon(m.iconName, 15)}<strong>${esc(m.title)}</strong></span>
            ${active ? `<span class="st-active-pill">${icon("check", 12)}Active</span>` : `<span class="st-select-hint">Select</span>`}
          </div>
          <p>${esc(m.desc)}</p>
        </div>
      </button>`;
    })
    .join("");

  const templateCards = UI_TEMPLATES.map((tpl, idx) => {
    const active = cfg.uiTemplate === tpl.id;
    return `<button type="button" class="st-tpl-card ${active ? "is-active" : ""}" data-act="set-ui-template" data-id="${esc(tpl.id)}" aria-pressed="${active}">
      <div class="st-tpl-preview-wrap">
        ${renderTemplateMiniPreview(tpl.previewKind)}
        <span class="st-tpl-index">0${idx + 1}</span>
        ${active ? `<span class="st-tpl-badge">${icon("check", 12)}${th ? "ใช้งานอยู่" : "Active"}</span>` : ""}
      </div>
      <div class="st-tpl-body">
        <div class="st-tpl-head">
          <strong>${esc(tpl.name)}</strong>
          <small>${esc(tpl.tag)}</small>
        </div>
        <p>${esc(th ? tpl.summaryTh : tpl.summary)}</p>
      </div>
    </button>`;
  }).join("");

  const accentSwatches = ACCENT_COLORS.map((acc) => {
    const active = cfg.accentColor === acc.id;
    const color = activeTheme === "light" ? acc.lightHex : acc.hex;
    return `<button type="button" class="st-accent-pill ${active ? "is-active" : ""}" data-act="set-accent-color" data-id="${esc(acc.id)}" aria-pressed="${active}">
      <span class="st-accent-dot" style="background:${esc(color)}"></span>
      <span>${esc(acc.name)}</span>
      ${active ? icon("check", 13) : ""}
    </button>`;
  }).join("");

  const contrastButtons = [
    {
      id: "high",
      label: th ? "High Contrast · คมชัดพิเศษ" : "High Contrast (Recommended)",
      sub: th ? "เร่งความชัดของตัวอักษรรอง เส้นขอบ และป้ายสถานะ ไม่ให้สีจืดจาง" : "Boosts secondary text, dividers, and badges for razor-sharp readability.",
    },
    {
      id: "standard",
      label: th ? "Standard · มาตรฐาน" : "Standard",
      sub: th ? "ความเปรียบต่างระดับปกติสำหรับหน้าจอทั่วไป" : "Balanced everyday contrast across panels and text.",
    },
  ]
    .map((c) => {
      const active = cfg.contrastMode === c.id;
      return `<button type="button" class="st-choice-card ${active ? "is-active" : ""}" data-act="set-contrast-mode" data-id="${esc(c.id)}" aria-pressed="${active}">
        <div class="st-choice-head">
          <strong>${esc(c.label)}</strong>
          ${active ? `<span class="st-active-pill">${icon("check", 12)}Active</span>` : ""}
        </div>
        <small>${esc(c.sub)}</small>
      </button>`;
    })
    .join("");

  const densityButtons = [
    { id: "compact", label: "Compact (15px)", size: 15 },
    { id: "default", label: "Default (16px)", size: 16 },
    { id: "comfortable", label: "Comfortable (18px)", size: 18 },
  ]
    .map((d) => {
      const active = cfg.uiDensity === d.id;
      return `<button type="button" class="st-seg-btn ${active ? "is-active" : ""}" data-act="set-ui-density" data-id="${esc(d.id)}" data-size="${d.size}" aria-pressed="${active}">
        ${esc(d.label)}
      </button>`;
    })
    .join("");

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
        <h1>${th ? "โปรไฟล์ ธีมมืด/สว่าง และเทมเพลตของแอป" : "Profile, Theme Mode &amp; App Templates"}</h1>
        <p>${th ? "ตั้งค่าชื่อโปรไฟล์มุมซ้ายล่าง สลับธีมมืด/ธีมสว่าง เลือกสไตล์เทมเพลตของทั้งแอป ปรับขนาดฟอนต์ และตั้งค่าระบบทีม AI" : "Customize your local profile, switch Dark or Light mode, choose a whole-app design template, and configure AI workspace preferences."}</p>
      </div>
      <div class="st-hero-actions">
        <button type="button" class="button primary" data-act="preview-template-desk">${icon("chat", 15)}<span>${th ? `กลับไปหน้า Desk (${esc(currentTemplate.name)})` : `Back to Desk (${esc(currentTemplate.name)})`}</span></button>
        <button type="button" class="button" data-act="reset-all-settings">${icon("refresh", 14)}<span>${th ? "คืนค่าเริ่มต้น" : "Reset defaults"}</span></button>
      </div>
    </header>

    <section class="st-profile-card" aria-label="Local user profile">
      <div class="st-profile-left">
        <div class="st-profile-avatar"><b>${esc(initials)}</b></div>
        <div class="st-profile-meta">
          <span class="st-sec-num">${th ? "LOCAL OPERATOR PROFILE · โปรไฟล์มุมซ้ายล่าง" : "LOCAL OPERATOR PROFILE"}</span>
          <strong>${esc(cfg.userName)}</strong>
          <small>${esc(cfg.userRole)} · ${cfg.themeMode === "light" ? "Light Mode" : cfg.themeMode === "system" ? "System Mode" : "Dark Mode"} · ${esc(currentTemplate.name)}</small>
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

    <section class="st-section" aria-labelledby="st-sec-mode">
      <div class="st-sec-head">
        <div>
          <span class="st-sec-num">01 / COLOR MODE</span>
          <h2 id="st-sec-mode">${th ? "Theme Mode · ธีมมืด / ธีมสว่าง / ตามระบบ" : "Theme Mode"}</h2>
          <p>${th ? "เปลี่ยนโหมดสีหลักทั้งแอปพลิเคชัน ตั้งแต่ Sidebar, Topbar, Desk, Task Board และ Quotas ทันที" : "Applies across the entire application — sidebar, topbar, Desk, Task Board, Sessions, and Quotas."}</p>
        </div>
      </div>
      <div class="st-mode-grid">
        ${modeCards}
      </div>
    </section>

    <section class="st-section" aria-labelledby="st-sec-tpl">
      <div class="st-sec-head">
        <div>
          <span class="st-sec-num">02 / UI TEMPLATE &amp; STYLE PRESET</span>
          <h2 id="st-sec-tpl">${th ? `Choose App Template · เลือกเทมเพลตดีไซน์ (${UI_TEMPLATES.length} แบบ)` : `Choose App Template (${UI_TEMPLATES.length} Styles)`}</h2>
          <p>${th ? "คลิกเลือกสไตล์ที่ชอบเพื่อเปลี่ยนพื้นผิว กรอบการ์ด มุมโค้ง และเลย์เอาต์หน้า Desk ทันที (รองรับทั้งธีมมืดและธีมสว่าง)" : "Transforms surface materiality, borders, corner radius, and Desk layout across both Dark and Light modes."}</p>
        </div>
      </div>
      <div class="st-tpl-grid">
        ${templateCards}
      </div>
    </section>

    <section class="st-section" aria-labelledby="st-sec-visual">
      <div class="st-sec-head">
        <div>
          <span class="st-sec-num">03 / ACCENT, CONTRAST &amp; FONT SIZE</span>
          <h2 id="st-sec-visual">${th ? "สีหลัก ความคมชัด และขนาดตัวอักษร" : "Accent Color, Contrast &amp; Font Size"}</h2>
          <p>${th ? "ปรับสีไฮไลต์ ความคมชัดของตัวอักษร และขนาดฟอนต์ของทุกหน้าไว้ในที่เดียว" : "Fine-tune highlight color, text contrast boost, and global typography scale."}</p>
        </div>
      </div>

      <div class="st-subgrid">
        <div class="st-box">
          <div class="st-box-head">
            <strong>${th ? "Accent Color · สีเน้นของแอป" : "Accent Color"}</strong>
            <small>${th ? "เปลี่ยนสีไฮไลต์หลัก ปุ่มสถานะ และกราฟทั้งแอป" : "Updates primary highlights, active borders, and usage charts."}</small>
          </div>
          <div class="st-accent-list">
            ${accentSwatches}
          </div>
        </div>

        <div class="st-box">
          <div class="st-box-head">
            <strong>${th ? "Text Contrast · ความคมชัดตัวอักษร" : "Text Contrast &amp; Legibility"}</strong>
            <small>${th ? "โหมด High Contrast ช่วยให้ข้อความรองและเส้นตารางอ่านชัดขึ้น" : "High Contrast prevents faded secondary text and faint borders."}</small>
          </div>
          <div class="st-choice-stack">
            ${contrastButtons}
          </div>
        </div>

        <div class="st-box">
          <div class="st-box-head">
            <strong>${th ? "Font Size · ขนาดตัวอักษร" : "Font Size &amp; UI Scale"}</strong>
            <small>${th ? "ปรับขนาดฟอนต์หลักที่ใช้ทั่วทั้งแอป" : "Adjust base reading and interface text size across all screens."}</small>
          </div>
          <div class="st-seg-row">
            ${densityButtons}
          </div>
        </div>
      </div>
    </section>

    <section class="st-section" aria-labelledby="st-sec-ai">
      <div class="st-sec-head">
        <div>
          <span class="st-sec-num">04 / AI TEAM &amp; QUOTA GUARD</span>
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
          <span class="st-sec-num">05 / CLOUD RELAY · CROSS-DEVICE TEAM</span>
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
