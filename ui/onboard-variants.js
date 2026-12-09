import { icon, esc, avatar } from "./visuals.js";
import { realProjects } from "./portfolio.js";
import { home } from "./home.js";

const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");
const THIS_MACHINE = IS_MAC ? "This Mac" : "This PC";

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
  const wsSessions = currentWs
    ? (s.data?.sessions || []).filter(x => x.workspaceId === currentWs.id)
    : [];
  const openTasks = (s.data?.tasks || []).filter(t =>
    currentWs
      ? t.workspaceId === currentWs.id
      : !s.data?.workspaces?.find(w => w.id === t.workspaceId)?.sample
  );
  return {
    installed,
    byProv,
    totalTokens,
    totalCost,
    totalTurns: usage.length,
    liveAccounts,
    projects,
    currentWs,
    wsSessions,
    openTasks,
  };
}

function renderSolidGlass(s, t) {
  const recentRows = t.projects.slice(0, 4).map(p =>
    `<button type="button" class="sg-row" data-act="switch-workspace" data-id="${esc(p.id)}">
      <span class="sg-row-main">${icon("folder", 14)}<strong>${esc(p.name)}</strong><small>${esc(p.path || "Project")}</small></span>
      <span class="sg-row-end">Open project ${icon("right", 12)}</span>
    </button>`
  ).join("");

  const toolItems = t.installed.map(tool => {
    const stat = t.byProv.get(tool.provider);
    const meta = stat ? `${fmtTokens(stat.tokens)} · ${stat.turns} turns` : "CLI installed";
    return `<button type="button" class="sg-engine" data-act="nav" data-view="quotas" title="Inspect ${esc(tool.provider)} quotas and usage">
      ${avatar(tool.provider, "tiny")}
      <span class="sg-engine-copy"><strong>${esc(tool.provider)}</strong><small>${esc(meta)}</small></span>
      <i class="sg-dot" aria-hidden="true"></i>
    </button>`;
  }).join("");

  return `<section class="empty-desk ob-solid-glass" aria-label="Workspace onboarding">
    <div class="sg-card">
      <header class="sg-head">
        <span class="sg-eyebrow"><img src="assets/century-icon.svg" width="14" height="14" alt="" aria-hidden="true"><span>Century Workspace</span></span>
        <h1>Start a workspace</h1>
        <p>Open a local repository to coordinate Agy, Claude, Codex, OpenCode, Pi, and Grok in one shared group chat and SQLite task board.</p>
        <div class="sg-actions">
          <button type="button" class="sg-btn sg-primary" data-act="open-space-create">${icon("plus", 14)}<span>Cloud Spaces</span></button>
          <button type="button" class="sg-btn" data-act="new-workspace">${icon("folder-plus", 14)}<span>Open folder</span></button>
          <button type="button" class="sg-btn" data-act="new-project">${icon("plus", 14)}<span>New project</span></button>
          <button type="button" class="sg-btn" data-act="nav" data-view="quotas">${icon("activity", 14)}<span>${THIS_MACHINE} usage</span></button>
        </div>
      </header>
      ${recentRows ? `<div class="sg-groove" role="region" aria-label="Your projects">${recentRows}</div>` : ""}
      <footer class="sg-foot">
        <div class="sg-foot-head">
          <span>Installed coding engines (${t.installed.length})</span>
          <span>${fmtTokens(t.totalTokens)} tokens · ${fmtUsd(t.totalCost)} (30d)</span>
        </div>
        <div class="sg-engines">${toolItems || '<p class="muted">No local CLI tools detected yet.</p>'}</div>
      </footer>
    </div>
  </section>`;
}

// The seven app templates are retired (rework R2). R8: with a project open the Desk is Home (the
// Overview and the old workspace hub merged, ui/home.js); without one it is the start card (R11).
export function renderOnboardingDesk(s) {
  const t = collectTelemetry(s);
  if (t.currentWs) return home(s);
  const stageHtml = renderSolidGlass(s, t);
  return `<div class="variant-page">
    <div class="variant-layout">
      <div class="variant-stage">${stageHtml}</div>
    </div>
  </div>`;
}
