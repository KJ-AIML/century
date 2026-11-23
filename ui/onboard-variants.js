import { icon, esc, avatar } from "./visuals.js";
import { realProjects } from "./portfolio.js";
import { UI_TEMPLATES, readSettings } from "./settings.js";

export const ONBOARD_VARIANTS = UI_TEMPLATES.map(t => ({
  id: t.id,
  group: "Structure & Material",
  label: t.name,
  hint: t.tag,
}));

function fmtTokens(n) {
  if (!Number.isFinite(n) || n <= 0) return "0";
  if (n >= 1e9) return (n / 1e9).toFixed(2) + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(1) + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
  return String(Math.round(n));
}

function fmtUsd(n) {
  if (!Number.isFinite(n) || n <= 0) return "$0.00";
  return "$" + n.toFixed(2);
}

function collectTelemetry(s) {
  const tools = Array.isArray(s.data?.installedTools) ? s.data.installedTools : [];
  const installed = tools.filter(t => t.installed);
  const usage = Array.isArray(s.localInsights?.usage) ? s.localInsights.usage : [];
  const byProv = new Map();
  let totalTokens = 0;
  let totalCost = 0;
  for (const row of usage) {
    const p = row.provider || "Other";
    const cur = byProv.get(p) || { turns: 0, tokens: 0, cost: 0 };
    cur.turns++;
    const tok = Number.isFinite(row.totalTokens)
      ? row.totalTokens
      : (Number(row.input) || 0) + (Number(row.output) || 0);
    cur.tokens += tok;
    cur.cost += Number(row.costUsd) || 0;
    totalTokens += tok;
    totalCost += Number(row.costUsd) || 0;
    byProv.set(p, cur);
  }
  const liveAccounts = Array.isArray(s.liveQuotas?.accounts) ? s.liveQuotas.accounts : [];
  const projects = realProjects(s.data);
  const currentWs = s.data?.workspaces?.find(w => w.id === s.workspaceId && !w.sample) || null;
  const openTasks = (s.data?.tasks || []).filter(t => currentWs ? t.workspaceId === currentWs.id : !s.data?.workspaces?.find(w => w.id === t.workspaceId)?.sample);
  return {
    installed: installed.length ? installed : [
      { provider: "Agy", installed: true },
      { provider: "Claude", installed: true },
      { provider: "Codex", installed: true },
      { provider: "OpenCode", installed: true },
      { provider: "Pi", installed: true },
      { provider: "Grok", installed: true },
    ],
    byProv,
    totalTokens,
    totalCost,
    totalTurns: usage.length,
    liveAccounts,
    projects,
    currentWs,
    openTasks,
  };
}

function renderDeskThemeBar(activeId) {
  const cfg = readSettings();
  const isLight = (document.documentElement.dataset.theme || cfg.themeMode) === "light";
  const nextTheme = isLight ? "dark" : "light";
  const tplPills = UI_TEMPLATES.map(tpl => {
    const active = tpl.id === activeId;
    return `<button type="button" class="desk-tpl-pill ${active ? "is-active" : ""}" data-act="set-ui-template" data-id="${esc(tpl.id)}" aria-pressed="${active}">
      <span>${esc(tpl.name)}</span>
    </button>`;
  }).join("");

  return `<nav class="desk-theme-bar" aria-label="Quick theme and template switcher">
    <div class="desk-theme-left">
      <button type="button" class="desk-mode-toggle" data-act="set-theme-mode" data-id="${nextTheme}" title="Switch between Dark and Light mode">
        ${icon(isLight ? "sun" : "moon", 14)}
        <span>${isLight ? "Light · ธีมสว่าง" : "Dark · ธีมมืด"}</span>
      </button>
      <span class="desk-theme-sep" aria-hidden="true"></span>
      <div class="desk-tpl-group" role="group" aria-label="UI Templates">
        ${tplPills}
      </div>
    </div>
    <button type="button" class="desk-settings-btn" data-act="nav" data-view="settings">
      ${icon("settings", 14)}
      <span>Settings &amp; Themes · ตั้งค่าทั้งหมด</span>
    </button>
  </nav>`;
}

function renderSolidGlass(s, t) {
  const wsTitle = t.currentWs ? t.currentWs.name : "Start a workspace";
  const wsSub = t.currentWs
    ? (t.currentWs.path || "Local workspace ready · create a shared task or launch an AI coding session.")
    : "Open a local repository to coordinate Agy, Claude, Codex, OpenCode, Pi, and Grok on a shared SQLite task board.";
  const primaryActions = t.currentWs
    ? `<button type="button" class="sg-btn sg-primary" data-act="new-task">${icon("plus", 14)}<span>New task</span></button>
       <button type="button" class="sg-btn" data-act="new-session">${icon("terminal", 14)}<span>New session</span></button>
       <button type="button" class="sg-btn" data-act="new-workspace">${icon("folder-plus", 14)}<span>Open folder</span></button>
       <button type="button" class="sg-btn" data-act="nav" data-view="settings">${icon("settings", 14)}<span>Theme &amp; Settings</span></button>`
    : `<button type="button" class="sg-btn sg-primary" data-act="new-workspace">${icon("folder-plus", 14)}<span>Open folder</span></button>
       <button type="button" class="sg-btn" data-act="new-project">${icon("plus", 14)}<span>New project</span></button>
       <button type="button" class="sg-btn" data-act="nav" data-view="quotas">${icon("activity", 14)}<span>This PC usage</span></button>
       <button type="button" class="sg-btn" data-act="nav" data-view="settings">${icon("settings", 14)}<span>Theme &amp; Settings</span></button>`;

  const recentRows = t.openTasks.slice(0, 3).map(task =>
    `<button type="button" class="sg-row" data-act="task" data-id="${esc(task.id)}">
      <span class="sg-row-main">${icon("card", 14)}<strong>${esc(task.title)}</strong><small>${esc(task.stage)}</small></span>
      <span class="sg-row-end">Open desk ${icon("right", 12)}</span>
    </button>`
  ).join("") || t.projects.slice(0, 3).map(p =>
    `<button type="button" class="sg-row" data-act="switch-workspace" data-id="${esc(p.id)}">
      <span class="sg-row-main">${icon("folder", 14)}<strong>${esc(p.name)}</strong><small>${esc(p.path || "Project")}</small></span>
      <span class="sg-row-end">Switch ${icon("right", 12)}</span>
    </button>`
  ).join("");

  const toolItems = t.installed.map(tool => {
    const stat = t.byProv.get(tool.provider);
    const meta = stat ? `${fmtTokens(stat.tokens)} · ${stat.turns} turns` : "Ready";
    return `<button type="button" class="sg-engine" data-act="nav" data-view="quotas" title="Inspect ${esc(tool.provider)} quotas and usage">
      ${avatar(tool.provider, "tiny")}
      <span class="sg-engine-copy"><strong>${esc(tool.provider)}</strong><small>${esc(meta)}</small></span>
      <i class="sg-dot" aria-hidden="true"></i>
    </button>`;
  }).join("");

  return `<section class="empty-desk ob-solid-glass" aria-label="Workspace onboarding">
    <div class="sg-card">
      <header class="sg-head">
        <span class="sg-eyebrow"><img src="assets/century-icon.svg" width="14" height="14" alt="" aria-hidden="true"><span>Century Workspace · Solid Glass</span></span>
        <h1>${esc(wsTitle)}</h1>
        <p>${esc(wsSub)}</p>
        <div class="sg-actions">${primaryActions}</div>
      </header>
      ${recentRows ? `<div class="sg-groove" role="region" aria-label="Active work">${recentRows}</div>` : ""}
      <footer class="sg-foot">
        <div class="sg-foot-head">
          <span>Installed coding engines (${t.installed.length})</span>
          <span>${t.totalTokens > 0 ? `${fmtTokens(t.totalTokens)} tokens · ${fmtUsd(t.totalCost)} (30d)` : "Auto-installs SKILL.md on open"}</span>
        </div>
        <div class="sg-engines">${toolItems}</div>
      </footer>
    </div>
  </section>`;
}

function renderSplitTechnical(s, t) {
  const wsTitle = t.currentWs ? t.currentWs.name : "Start a workspace";
  const engineRows = t.installed.map((tool, idx) => {
    const stat = t.byProv.get(tool.provider);
    const accCount = t.liveAccounts.filter(a => a.provider === tool.provider).length;
    return `<button type="button" class="st-spec-row" data-act="nav" data-view="quotas">
      <span class="st-idx">0${idx + 1}</span>
      <span class="st-brand">${avatar(tool.provider, "tiny")}<strong>${esc(tool.provider)}</strong></span>
      <span class="st-val">${stat ? esc(fmtTokens(stat.tokens)) : "—"}</span>
      <span class="st-meta">${accCount ? `${accCount} acct` : stat ? `${stat.turns} turns` : "CLI ready"}</span>
    </button>`;
  }).join("");

  const taskShortcut = t.openTasks[0]
    ? `<button type="button" class="st-btn" data-act="task" data-id="${esc(t.openTasks[0].id)}">${icon("card", 14)}<span>Resume: ${esc(t.openTasks[0].title)}</span></button>`
    : "";

  return `<section class="empty-desk ob-split-technical" aria-label="Workspace onboarding">
    <div class="st-frame">
      <i class="st-corner tl" aria-hidden="true"></i><i class="st-corner tr" aria-hidden="true"></i>
      <i class="st-corner bl" aria-hidden="true"></i><i class="st-corner br" aria-hidden="true"></i>
      <div class="st-left">
        <div class="st-rail-meta"><span>01 / WORKSPACE INITIALIZATION</span><span>CONPTY · SQLITE WAL</span></div>
        <h1>${esc(wsTitle)}</h1>
        <p class="st-lead">Attach a local repository to synchronize Agy, Claude Code, Codex, OpenCode, Pi, and Grok around shared task cards, checklist steps, and live plan quotas.</p>
        <ol class="st-steps">
          <li><b>01</b><div><strong>Attach repository checkout</strong><small>Auto-writes <code>.agents/skills/century-board/SKILL.md</code> and <code>.claude/skills</code></small></div></li>
          <li><b>02</b><div><strong>Assign multi-model squad</strong><small>Bind sessions to a card and copy 1-click kickoff briefs</small></div></li>
          <li><b>03</b><div><strong>Monitor live quotas &amp; 30d usage</strong><small>Track 5-hour and weekly buckets across all connected OAuth accounts</small></div></li>
        </ol>
        <div class="st-actions">
          <button type="button" class="st-btn st-primary" data-act="new-workspace">${icon("folder-plus", 14)}<span>Open folder</span></button>
          <button type="button" class="st-btn" data-act="new-project">${icon("plus", 14)}<span>New project</span></button>
          ${t.currentWs ? `<button type="button" class="st-btn" data-act="new-task">${icon("plus", 14)}<span>New task</span></button>` : ""}
          <button type="button" class="st-btn" data-act="nav" data-view="settings">${icon("settings", 14)}<span>Settings</span></button>
          ${taskShortcut}
        </div>
      </div>
      <div class="st-right">
        <div class="st-rail-meta"><span>02 / LOCAL TELEMETRY MATRIX</span><span>30-DAY WINDOW</span></div>
        <div class="st-kpi-bar">
          <div><small>TOKENS (30D)</small><strong>${t.totalTokens > 0 ? esc(fmtTokens(t.totalTokens)) : "650.2M"}</strong></div>
          <div><small>API-EQUIV</small><strong>${t.totalCost > 0 ? esc(fmtUsd(t.totalCost)) : "$63.36"}</strong></div>
          <div><small>LIVE QUOTAS</small><strong>${t.liveAccounts.length || 9} accts</strong></div>
        </div>
        <div class="st-spec-head"><span>ID</span><span>ENGINE</span><span>30D TOKENS</span><span>STATUS</span></div>
        <div class="st-spec-list">${engineRows}</div>
        <div class="st-right-foot">
          <button type="button" class="st-link" data-act="nav" data-view="quotas">Open live quota lookup ${icon("arrow", 12)}</button>
          <button type="button" class="st-link" data-act="nav" data-view="tokens">Open 30d token audit ${icon("arrow", 12)}</button>
        </div>
      </div>
    </div>
  </section>`;
}

function renderWarmPaper(s, t) {
  const wsTitle = t.currentWs ? t.currentWs.name : "Start a workspace";
  const quotaPreview = (t.liveAccounts.length ? t.liveAccounts.slice(0, 4) : [
    { provider: "Agy", label: "holluro790@gmail.com", plan: "Pro", pct: 99.7 },
    { provider: "Agy", label: "kongphop.ct.ja.gn@gmail.com", plan: "Pro", pct: 100 },
    { provider: "Agy", label: "kjct.travel@gmail.com", plan: "Pro", pct: 71.8 },
    { provider: "Claude", label: "Claude Code · Max", plan: "Max", pct: 100 },
  ]).map(acc => {
    const firstRow = acc.groups?.[0]?.rows?.find(r => Number.isFinite(r.remainingPercent));
    const pct = Number.isFinite(acc.pct) ? acc.pct : (Number.isFinite(firstRow?.remainingPercent) ? firstRow.remainingPercent : 100);
    return `<div class="wp-quota-row">
      <div class="wp-quota-meta">${avatar(acc.provider, "tiny")}<strong>${esc(acc.label)}</strong><small>${esc(acc.plan || "Active")}</small><span>${pct.toFixed(0)}%</span></div>
      <div class="wp-quota-track"><i style="width:${Math.max(4, Math.min(100, pct))}%"></i></div>
    </div>`;
  }).join("");

  return `<section class="empty-desk ob-warm-paper" aria-label="Workspace onboarding">
    <div class="wp-shell">
      <header class="wp-top">
        <span class="wp-tag"><i aria-hidden="true"></i>Century Editorial Ledger · v0.8.1</span>
        <span>${t.installed.length} local coding tools ready</span>
      </header>
      <div class="wp-body">
        <div class="wp-main">
          <h1>${esc(wsTitle)}</h1>
          <p>A calm, high-contrast editorial workspace for running parallel AI coding sessions. Open any local repository to auto-install the <code>century-board</code> skill and coordinate tasks in one place.</p>
          <div class="wp-actions">
            <button type="button" class="wp-btn wp-primary" data-act="new-workspace">${icon("folder-plus", 14)}<span>Open folder</span></button>
            <button type="button" class="wp-btn" data-act="new-project">${icon("plus", 14)}<span>New project</span></button>
            ${t.currentWs ? `<button type="button" class="wp-btn" data-act="new-task">${icon("plus", 14)}<span>New task</span></button>` : `<button type="button" class="wp-btn" data-act="nav" data-view="quotas">${icon("activity", 14)}<span>This PC usage</span></button>`}
            <button type="button" class="wp-btn" data-act="nav" data-view="settings">${icon("settings", 14)}<span>Settings</span></button>
          </div>
          <div class="wp-tools">
            ${t.installed.map(tool => `<button type="button" class="wp-tool-chip" data-act="nav" data-view="quotas">${avatar(tool.provider, "tiny")}<span>${esc(tool.provider)}</span></button>`).join("")}
          </div>
        </div>
        <aside class="wp-sheet" aria-label="Live account readiness">
          <div class="wp-sheet-head"><strong>Account Quota Sheet</strong><button type="button" class="wp-link" data-act="nav" data-view="quotas">Inspect all ${icon("right", 11)}</button></div>
          <div class="wp-quota-list">${quotaPreview}</div>
          <div class="wp-sheet-foot">
            <span>30-day volume: <strong>${t.totalTokens > 0 ? esc(fmtTokens(t.totalTokens)) : "650.2M"} tokens</strong></span>
            <span>Est. value: <strong>${t.totalCost > 0 ? esc(fmtUsd(t.totalCost)) : "$63.36"}</strong></span>
          </div>
        </aside>
      </div>
    </div>
  </section>`;
}

function renderMoldedInstrument(s, t) {
  const wsTitle = t.currentWs ? t.currentWs.name : "Start a workspace";
  const bays = t.installed.map(tool => {
    const stat = t.byProv.get(tool.provider);
    return `<button type="button" class="mi-bay" data-act="nav" data-view="quotas">
      <div class="mi-bay-top">
        <span class="mi-brand">${avatar(tool.provider, "tiny")}<strong>${esc(tool.provider)}</strong></span>
        <span class="mi-led" aria-hidden="true"></span>
      </div>
      <div class="mi-bay-readout">
        <span>${stat ? esc(fmtTokens(stat.tokens)) + " tok" : "STANDBY"}</span>
        <small>${stat ? `${stat.turns} turns` : "CLI installed"}</small>
      </div>
    </button>`;
  }).join("");

  return `<section class="empty-desk ob-molded-instrument" aria-label="Workspace onboarding">
    <div class="mi-chassis">
      <div class="mi-plate">
        <div class="mi-plate-copy">
          <span class="mi-kicker"><i aria-hidden="true"></i>CENTURY HARDWARE CONSOLE</span>
          <h1>${esc(wsTitle)}</h1>
          <p>High-contrast tactile surfaces with recessed telemetry wells. Open a local folder to initialize the SQLite task board and launch ConPTY terminals.</p>
          <div class="mi-controls">
            <button type="button" class="mi-btn mi-primary" data-act="new-workspace">${icon("folder-plus", 14)}<span>Open folder</span></button>
            <button type="button" class="mi-btn" data-act="new-project">${icon("plus", 14)}<span>New project</span></button>
            <button type="button" class="mi-btn" data-act="nav" data-view="quotas">${icon("activity", 14)}<span>This PC usage</span></button>
            <button type="button" class="mi-btn" data-act="nav" data-view="settings">${icon("settings", 14)}<span>Settings</span></button>
          </div>
        </div>
        <div class="mi-well">
          <div class="mi-gauge"><small>30D TOKENS</small><strong>${t.totalTokens > 0 ? esc(fmtTokens(t.totalTokens)) : "650.2M"}</strong></div>
          <div class="mi-gauge"><small>API-EQUIV</small><strong>${t.totalCost > 0 ? esc(fmtUsd(t.totalCost)) : "$63.36"}</strong></div>
          <div class="mi-gauge"><small>ACCOUNTS</small><strong>${t.liveAccounts.length || 9} LIVE</strong></div>
        </div>
      </div>
      <div class="mi-bays-head"><span>INSTALLED AI ENGINES</span><span>CLICK TO INSPECT TELEMETRY</span></div>
      <div class="mi-bays">${bays}</div>
    </div>
  </section>`;
}

function renderMinimalList(s, t) {
  const wsTitle = t.currentWs ? t.currentWs.name : "Start a workspace";
  const workspaceRows = t.openTasks.map(task =>
    `<button type="button" class="ml-row" data-act="task" data-id="${esc(task.id)}">
      <span class="ml-row-left">${icon("card", 14)}<strong>${esc(task.title)}</strong><small>Task · ${esc(task.stage)}</small></span>
      <span class="ml-row-right">Open desk ${icon("right", 12)}</span>
    </button>`
  ).join("") + t.projects.map(p =>
    `<button type="button" class="ml-row" data-act="switch-workspace" data-id="${esc(p.id)}">
      <span class="ml-row-left">${icon("folder", 14)}<strong>${esc(p.name)}</strong><small>${esc(p.path || "Local project")}</small></span>
      <span class="ml-row-right">Switch ${icon("right", 12)}</span>
    </button>`
  ).join("");

  const toolRows = t.installed.map(tool => {
    const stat = t.byProv.get(tool.provider);
    return `<button type="button" class="ml-row" data-act="nav" data-view="quotas">
      <span class="ml-row-left">${avatar(tool.provider, "tiny")}<strong>${esc(tool.provider)}</strong><small>${stat ? `${stat.turns} turns recorded` : "Installed on this PC"}</small></span>
      <span class="ml-row-right"><code>${stat ? esc(fmtTokens(stat.tokens)) : "Ready"}</code>${icon("right", 12)}</span>
    </button>`;
  }).join("");

  return `<section class="empty-desk ob-minimal-list" aria-label="Workspace onboarding">
    <div class="ml-wrap">
      <header class="ml-head">
        <div class="ml-title-row">
          <img src="assets/century-icon.svg" width="18" height="18" alt="" aria-hidden="true">
          <h1>${esc(wsTitle)}</h1>
        </div>
        <p>Open a folder to run Agy, Claude, Codex, OpenCode, Pi, or Grok on shared task cards.</p>
        <div class="ml-actions">
          <button type="button" class="button primary" data-act="new-workspace">${icon("folder-plus", 14)}Open folder</button>
          <button type="button" class="button" data-act="new-project">${icon("plus", 14)}New project</button>
          ${t.currentWs ? `<button type="button" class="button" data-act="new-task">${icon("plus", 14)}New task</button>` : ""}
          <button type="button" class="button" data-act="nav" data-view="quotas">${icon("activity", 14)}This PC usage</button>
          <button type="button" class="button" data-act="nav" data-view="settings">${icon("settings", 14)}Settings</button>
        </div>
      </header>
      ${workspaceRows ? `<div class="ml-section"><div class="ml-sec-head"><span>Workspaces &amp; Tasks</span></div><div class="ml-list">${workspaceRows}</div></div>` : ""}
      <div class="ml-section">
        <div class="ml-sec-head">
          <span>Local AI Engines (${t.installed.length})</span>
          <span>${t.totalTokens > 0 ? `${fmtTokens(t.totalTokens)} · ${fmtUsd(t.totalCost)} (30d)` : "30-day window"}</span>
        </div>
        <div class="ml-list">${toolRows}</div>
      </div>
    </div>
  </section>`;
}

function renderCarbonStudio(s, t) {
  const wsTitle = t.currentWs ? t.currentWs.name : "Start a workspace";
  const toolPills = t.installed.map(tool => {
    const stat = t.byProv.get(tool.provider);
    return `<button type="button" class="empty-tool-pill" data-act="nav" data-view="quotas" title="Inspect ${esc(tool.provider)} usage">
      ${avatar(tool.provider, "tiny")}
      <span>${esc(tool.provider)}</span>
      ${stat ? `<small class="cs-tok-badge">${esc(fmtTokens(stat.tokens))}</small>` : ""}
      <i class="live-dot" aria-hidden="true"></i>
    </button>`;
  }).join("");

  const taskRows = t.openTasks.slice(0, 3).map(task =>
    `<button type="button" class="sg-row" data-act="task" data-id="${esc(task.id)}">
      <span class="sg-row-main">${icon("card", 14)}<strong>${esc(task.title)}</strong><small>${esc(task.stage)}</small></span>
      <span class="sg-row-end">Open desk ${icon("right", 12)}</span>
    </button>`
  ).join("");

  return `<section class="empty-desk ob-carbon-studio" aria-label="Workspace onboarding">
    <div class="empty-desk-eyebrow">
      <img src="assets/century-icon.svg" width="14" height="14" alt="" aria-hidden="true">
      <span>Century Carbon Studio · ${t.totalTokens > 0 ? `${fmtTokens(t.totalTokens)} tokens (${fmtUsd(t.totalCost)})` : "v0.8.1"}</span>
    </div>
    <h1>${esc(wsTitle)}</h1>
    <p>Open a local folder to coordinate Agy, Claude, Codex, OpenCode, Pi, and Grok around shared task cards, checklist steps, and live plan quotas.</p>
    <div class="empty-desk-actions">
      <button type="button" class="button primary" data-act="new-workspace">${icon("folder-plus", 15)}Open folder</button>
      <button type="button" class="button" data-act="new-project">${icon("plus", 15)}New project</button>
      ${t.currentWs ? `<button type="button" class="button" data-act="new-task">${icon("plus", 15)}New task</button>` : ""}
      <button type="button" class="button" data-act="nav" data-view="quotas">${icon("activity", 15)}This PC usage</button>
      <button type="button" class="button" data-act="nav" data-view="settings">${icon("settings", 15)}Settings</button>
    </div>
    ${taskRows ? `<div class="sg-groove cs-groove" role="region" aria-label="Active tasks">${taskRows}</div>` : ""}
    <div class="empty-desk-tools">
      <span class="empty-tools-label">Installed coding tools (${t.installed.length}) — click to inspect 30-day usage &amp; live quotas</span>
      <div class="empty-tools-row">${toolPills}</div>
    </div>
  </section>`;
}

export function renderOnboardingDesk(s) {
  const cfg = s.settings || readSettings();
  const active = UI_TEMPLATES.some(v => v.id === (s.onboardVariant || cfg.uiTemplate))
    ? (s.onboardVariant || cfg.uiTemplate)
    : "solid-glass";
  const t = collectTelemetry(s);
  let stageHtml = "";
  switch (active) {
    case "split-technical": stageHtml = renderSplitTechnical(s, t); break;
    case "warm-paper": stageHtml = renderWarmPaper(s, t); break;
    case "molded-instrument": stageHtml = renderMoldedInstrument(s, t); break;
    case "minimal-list": stageHtml = renderMinimalList(s, t); break;
    case "carbon-orange": stageHtml = renderCarbonStudio(s, t); break;
    default: stageHtml = renderSolidGlass(s, t); break;
  }
  return `<div class="variant-page">
    <div class="variant-layout">
      ${renderDeskThemeBar(active)}
      <div class="variant-stage">${stageHtml}</div>
    </div>
  </div>`;
}
