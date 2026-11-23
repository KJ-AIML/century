import { avatar, esc, icon } from "./visuals.js";

export const SETTINGS_KEY = "century-settings-v1";
const APPEARANCE_KEY = "century-appearance-v2";

export const UI_TEMPLATES = [
  {
    id: "solid-glass",
    name: "Solid Glass",
    tag: "DeepLethe Console",
    summary: "กระจกทึบแสงโทน Neutral Smoky พร้อมเส้นแสงสะท้อนขอบบน 1px (Top Rim Light) และถาดเซาะร่องลึก",
    previewKind: "glass",
  },
  {
    id: "split-technical",
    name: "Technical Blueprint",
    tag: "Architectural CAD Grid",
    summary: "ตารางวิศวกรรมพิมพ์เขียว 55/45 ขอบเหลี่ยมคม 2px หมุดมุม L-Bracket และตารางข้อมูล Monospace",
    previewKind: "technical",
  },
  {
    id: "warm-paper",
    name: "Warm Paper & Espresso",
    tag: "Editorial Ledger",
    summary: "โทนกระดาษปอนด์อบอุ่นและหมึกสีเข้มคมชัดระดับสิ่งพิมพ์ อ่านสบายตาที่สุดทั้งโหมดสว่างและโหมดมืด",
    previewKind: "paper",
  },
  {
    id: "molded-instrument",
    name: "Tactile Instrument",
    tag: "Hardware Console",
    summary: "แผงควบคุมฮาร์ดแวร์มีมิติปุ่มกดจริง พร้อมหน้าจอแสดงผลเซาะร่องลึกและไฟสถานะดิจิทัลคมชัด",
    previewKind: "instrument",
  },
  {
    id: "minimal-list",
    name: "Minimal Linear",
    tag: "Pure Directory",
    summary: "ตัดกรอบการ์ดและกล่องรกตาทิ้งทั้งหมด เหลือเพียงเส้นคั่นแนวนอนบางเฉียบและ Typography สไตล์ Linear",
    previewKind: "minimal",
  },
  {
    id: "carbon-orange",
    name: "Carbon Studio",
    tag: "Classic Workbench",
    summary: "โทนคาร์บอนมาตรฐานของ Century คมชัด สมดุล กรอบการ์ดโค้ง 10px พร้อมแถบไฮไลต์งานหลัก",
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
  themeMode: "dark",
  uiTemplate: "solid-glass",
  accentColor: "orange",
  contrastMode: "high",
  uiDensity: "default",
  autoInstallSkill: true,
  quotaAlertThreshold: 20,
  defaultProvider: "Claude",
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

  // 1. Sync Dark / Light / System color mode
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

  // 2. Sync App-Wide UI Template, Accent Color, Contrast Mode & UI Density
  root.dataset.uiTemplate = cfg.uiTemplate;
  root.dataset.accentColor = cfg.accentColor;
  root.dataset.contrastMode = cfg.contrastMode;
  root.dataset.uiDensity = cfg.uiDensity;

  // 3. Keep state synchronized so Desk, Quotas & New Project forms use active settings
  if (state) {
    state.settings = cfg;
    state.onboardVariant = cfg.uiTemplate;
    state.quotaAlertThreshold = cfg.quotaAlertThreshold;
    state.autoInstallSkill = cfg.autoInstallSkill;
    state.defaultProvider = cfg.defaultProvider;
  }
  return cfg;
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
  const activeTheme = document.documentElement.dataset.theme || "dark";
  const currentTemplate = UI_TEMPLATES.find((t) => t.id === cfg.uiTemplate) || UI_TEMPLATES[0];

  const modeCards = [
    {
      id: "dark",
      title: "Dark Mode · ธีมมืด",
      desc: "พื้นหลังเข้มความเปรียบต่างสูง ลดแสงสะท้อนเวลาเขียนโค้ดและคุมทีม AI ยาวๆ",
      iconName: "moon",
      previewCls: "mode-prev-dark",
    },
    {
      id: "light",
      title: "Light Mode · ธีมสว่าง",
      desc: "พื้นหลังสว่างโทนกระดาษ/สตูดิโอ ตัวอักษรสีหมึกเข้มคมชัด อ่านง่ายในห้องสว่าง",
      iconName: "sun",
      previewCls: "mode-prev-light",
    },
    {
      id: "system",
      title: "System · ตามระบบ Windows",
      desc: "สลับธีมมืดและธีมสว่างอัตโนมัติตามการตั้งค่าของระบบปฏิบัติการ",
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
        ${active ? `<span class="st-tpl-badge">${icon("check", 12)}ใช้งานอยู่</span>` : ""}
      </div>
      <div class="st-tpl-body">
        <div class="st-tpl-head">
          <strong>${esc(tpl.name)}</strong>
          <small>${esc(tpl.tag)}</small>
        </div>
        <p>${esc(tpl.summary)}</p>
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
      label: "High Contrast · คมชัดพิเศษ (แนะนำ)",
      sub: "เร่งความชัดของตัวอักษรรอง เส้นขอบ และป้ายสถานะ ไม่ให้สีดูจืดจาง",
    },
    {
      id: "standard",
      label: "Standard · มาตรฐาน",
      sub: "ความเปรียบต่างระดับปกติสำหรับหน้าจอทั่วไป",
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
    { id: "compact", label: "Compact · กะทัดรัด", size: 15 },
    { id: "default", label: "Default · มาตรฐาน", size: 16 },
    { id: "comfortable", label: "Comfortable · อ่านสบาย", size: 18 },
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
        <div class="st-eyebrow">${icon("settings", 13)}<span>SETTINGS &amp; APPEARANCE STUDIO</span></div>
        <h1>Appearance, Templates &amp; Workspace Preferences</h1>
        <p>ปรับแต่งธีมมืด/ธีมสว่าง เลือกเทมเพลตดีไซน์ของทั้งแอป ปรับระดับความคมชัดไม่ให้สีจืดจาง และตั้งค่าระบบทีม AI</p>
      </div>
      <div class="st-hero-actions">
        <button type="button" class="button primary" data-act="preview-template-desk">${icon("chat", 15)}<span>ดูหน้า Desk (${esc(currentTemplate.name)})</span></button>
        <button type="button" class="button" data-act="reset-all-settings">${icon("refresh", 14)}<span>คืนค่าเริ่มต้น</span></button>
      </div>
    </header>

    <div class="st-status-banner">
      <div class="st-status-item">
        <small>ACTIVE COLOR MODE</small>
        <strong>${cfg.themeMode === "light" ? "Light Mode (ธีมสว่าง)" : cfg.themeMode === "system" ? `System (${activeTheme === "light" ? "Light" : "Dark"})` : "Dark Mode (ธีมมืด)"}</strong>
      </div>
      <div class="st-status-item">
        <small>ACTIVE UI TEMPLATE</small>
        <strong>${esc(currentTemplate.name)} · ${esc(currentTemplate.tag)}</strong>
      </div>
      <div class="st-status-item">
        <small>READABILITY &amp; CONTRAST</small>
        <strong>${cfg.contrastMode === "high" ? "High Contrast (คมชัดพิเศษ)" : "Standard"}</strong>
      </div>
      <div class="st-status-item">
        <small>QUOTA GUARD ALERT</small>
        <strong>Warn at &le; ${cfg.quotaAlertThreshold}% remaining</strong>
      </div>
    </div>

    <section class="st-section" aria-labelledby="st-sec-mode">
      <div class="st-sec-head">
        <div>
          <span class="st-sec-num">01 / COLOR MODE</span>
          <h2 id="st-sec-mode">Theme Mode · ธีมมืด / ธีมสว่าง / ตามระบบ</h2>
          <p>เลือกโหมดสีหลักของแอปพลิเคชัน เปลี่ยนทั้ง Sidebar, Topbar, หน้า Desk, Task Board และหน้า Quotas ทันที</p>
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
          <h2 id="st-sec-tpl">Choose App Template · เลือกสไตล์และเทมเพลตดีไซน์ (6 แบบ)</h2>
          <p>คลิกเลือกสไตล์ที่คุณชอบ — ระบบจะเปลี่ยนวัสดุพื้นผิว กรอบการ์ด มุมโค้ง และโครงสร้างหน้า Desk ของแอปทั้งหมดทันที (ใช้คู่กับธีมมืดหรือธีมสว่างก็ได้)</p>
        </div>
      </div>
      <div class="st-tpl-grid">
        ${templateCards}
      </div>
    </section>

    <section class="st-section" aria-labelledby="st-sec-visual">
      <div class="st-sec-head">
        <div>
          <span class="st-sec-num">03 / ACCENT, CONTRAST &amp; READABILITY</span>
          <h2 id="st-sec-visual">Accent Color, Text Contrast &amp; Font Scale · สีหลักและความคมชัด</h2>
          <p>ปรับสีเน้นของปุ่มและกราฟ เร่งความคมชัดของตัวอักษรเพื่อแก้ปัญหาสีจืดจาง และปรับขนาดตัวอักษร</p>
        </div>
      </div>

      <div class="st-subgrid">
        <div class="st-box">
          <div class="st-box-head">
            <strong>Accent Color · สีเน้นของแอป</strong>
            <small>เปลี่ยนสีไฮไลต์หลัก ปุ่มสถานะ และกราฟ Token ทั้งแอป</small>
          </div>
          <div class="st-accent-list">
            ${accentSwatches}
          </div>
        </div>

        <div class="st-box">
          <div class="st-box-head">
            <strong>Text Contrast &amp; Legibility · ความคมชัดตัวอักษร</strong>
            <small>โหมด High Contrast ช่วยให้ข้อความรองและตารางคมชัดอ่านง่ายขึ้น</small>
          </div>
          <div class="st-choice-stack">
            ${contrastButtons}
          </div>
        </div>

        <div class="st-box">
          <div class="st-box-head">
            <strong>Typography &amp; UI Scale · ขนาดตัวอักษร</strong>
            <small>ปรับขนาดฟอนต์และระยะห่างของข้อมูลในทุกหน้า</small>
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
          <h2 id="st-sec-ai">Collaboration, Board Skill &amp; Quota Alerts · ตั้งค่าระบบทีม AI</h2>
          <p>กำหนดค่าเริ่มต้นสำหรับการทำงานร่วมกันของ AI 6 ค่าย และการแจ้งเตือนโควต้าบัญชี OAuth</p>
        </div>
      </div>

      <div class="st-subgrid">
        <div class="st-box">
          <div class="st-box-head">
            <strong>Auto-Install Century Board Skill · ติดตั้ง Skill อัตโนมัติ</strong>
            <small>สร้างไฟล์ .agents/skills/century-board/SKILL.md และ .claude/skills อัตโนมัติเมื่อเปิดโปรเจกต์</small>
          </div>
          <div class="st-seg-row">
            <button type="button" class="st-seg-btn ${cfg.autoInstallSkill ? "is-active" : ""}" data-act="set-auto-skill" data-id="true" aria-pressed="${cfg.autoInstallSkill}">
              ${icon("check", 13)} Enabled · ติดตั้งอัตโนมัติ
            </button>
            <button type="button" class="st-seg-btn ${!cfg.autoInstallSkill ? "is-active" : ""}" data-act="set-auto-skill" data-id="false" aria-pressed="${!cfg.autoInstallSkill}">
              Manual · ติดตั้งเองเมื่อต้องการ
            </button>
          </div>
        </div>

        <div class="st-box">
          <div class="st-box-head">
            <strong>Low-Quota Warning Threshold · เกณฑ์เตือนโควต้าใกล้หมด</strong>
            <small>แจ้งเตือนบนแถบด้านบนและหน้า Quotas เมื่อโควต้า 5-hour เหลือต่ำกว่าเกณฑ์ที่ตั้งไว้</small>
          </div>
          <div class="st-seg-row">
            ${thresholdButtons}
          </div>
        </div>

        <div class="st-box">
          <div class="st-box-head">
            <strong>Default AI Engine · ค่าย AI เริ่มต้น</strong>
            <small>ค่าย AI ที่ถูกเลือกไว้เป็นค่าเริ่มต้นเมื่อกดสร้าง Session ใหม่</small>
          </div>
          <div class="st-prov-list">
            ${providerButtons}
          </div>
        </div>
      </div>
    </section>
  </section>`;
}
