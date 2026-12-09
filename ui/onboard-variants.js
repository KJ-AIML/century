import { icon, esc, avatar, statusPill, roomDeviceLabel } from "./visuals.js";
import { attentionItems, realProjects, sessionAttention } from "./portfolio.js";
import { readSettings } from "./settings.js";
import { asciiField } from "./ascii-field.js";
import { isInApp, isNative } from "./views.js";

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

/**
 * When a real project IS open (e.g. Xmas with marco & Agy 1), the Desk is NOT an
 * "Open folder / New project" onboarding screen — it is the live Workspace Hub &
 * instant Multi-Agent Group Chat launcher!
 */
function renderActiveWorkspaceHub(s, t) {
  const cfg = s.settings || readSettings();
  const th = cfg.language === "th";
  const ws = t.currentWs;
  const canTerm = Boolean(ws.path && !ws.sample && !ws.folderless);
  const liveTerminals = new Set(s.data?.terminalTasks || []);
  const attention = sessionAttention(attentionItems(s.data, false).owner);
  const sessionsHtml = t.wsSessions.length
    ? t.wsSessions.map(sess => {
        const inApp = isInApp(sess);
        const native = isNative(sess);
        const live = liveTerminals.has("session:" + sess.id);
        const isStopped = ["stopped", "failed", "offline"].includes(sess.status);
        const modeLabel = sess.roomPeer ? roomDeviceLabel(sess.roomPeer) : sess.mode === "managed"
          ? "In Century"
          : inApp
            ? (live ? "In Century · On call" : "In Century")
            : native
              ? "Native terminal"
              : "External terminal";
        const metaLine = [sess.provider, sess.model || "", modeLabel].filter(Boolean).join(" · ");
        const branchBadge = sess.branch
          ? `<span class="ws-hub-branch" title="Git worktree branch">${icon("branch", 11)}<span>${esc(sess.branch)}</span></span>`
          : "";
        const unreadDot = sess.terminalUnread && !sess.terminalAttention
          ? '<span class="rail-unread-dot" title="Unread terminal output"></span>'
          : "";
        let primaryAction = "";
        if (canTerm && inApp) {
          const label = live ? (sess.terminalAttention ? "Review in terminal" : "Open terminal") : "Start terminal";
          const cls = sess.terminalAttention ? "button compact ws-hub-attn-btn" : "button compact";
          primaryAction = `<button type="button" class="${cls}" data-act="open-session-terminal" data-id="${esc(sess.id)}" title="${esc(label)} for ${esc(sess.name)}">${icon("terminal", 12)}<span>${esc(label)}</span></button>`;
        } else if (canTerm && sess.mode === "managed" && isStopped) {
          primaryAction = `<button type="button" class="button compact" data-act="reopen-session" data-id="${esc(sess.id)}" title="Restart run for ${esc(sess.name)}">${icon("refresh", 12)}<span>Restart run</span></button>`;
        } else if (canTerm && !sess.roomPeer && (native || sess.mode === "linked")) {
          primaryAction = `<button type="button" class="button compact" data-act="reopen-session" data-id="${esc(sess.id)}" title="Reopen terminal for ${esc(sess.name)}">${icon("refresh", 12)}<span>Reopen terminal</span></button>`;
        }
        return `<div class="ws-hub-session${sess.terminalAttention ? " has-attention" : ""}">
          <button type="button" class="ws-hub-session-main" data-act="session" data-id="${esc(sess.id)}"${sess.terminalAttention ? ` title="${esc(sess.terminalAttention)}"` : ""}>
            ${avatar(sess.provider, "small")}
            <span class="ws-hub-session-copy">
              <strong>${esc(sess.name)}${unreadDot}</strong>
              <span class="ws-hub-session-meta"><small>${esc(metaLine)}</small>${branchBadge}</span>
            </span>
            ${statusPill(sess, attention.get(sess.id))}
          </button>
          <div class="ws-hub-session-actions">
            ${primaryAction}
            <button type="button" class="button compact" data-act="session" data-id="${esc(sess.id)}">Open ${icon("right", 12)}</button>
          </div>
        </div>`;
      }).join("")
    : `<div class="ws-hub-empty">
        <p>${th
          ? `ยังไม่มี Session ในโปรเจกต์ <strong>${esc(ws.name)}</strong> — กด <strong>New session</strong> เพื่อเปิดตัว AI เช่น Agy, Claude, Codex, OpenCode, Pi หรือ Grok`
          : `No AI sessions in <strong>${esc(ws.name)}</strong> yet — click <strong>New session</strong> to launch Codex in Century or connect Agy, Claude, OpenCode, Pi, and Grok.`}</p>
      </div>`;

  const tasksHtml = t.openTasks.length
    ? `<div class="ws-hub-block">
        <div class="ws-hub-block-head">
          <span>${th ? `ห้องแชทรวมและงาน (${t.openTasks.length})` : `Shared Rooms & Tasks (${t.openTasks.length})`}</span>
          <button type="button" class="text-button" data-act="new-task">${icon("plus", 13)}New task</button>
        </div>
        <div class="ws-hub-task-list">
          ${t.openTasks.slice(0, 6).map(task =>
            `<button type="button" class="ws-hub-task-row" data-act="task" data-id="${esc(task.id)}">
              <span class="ws-hub-task-left">${icon("chat", 14)}<strong>${esc(task.title)}</strong><small>${esc(task.stage)}</small></span>
              <span class="ws-hub-task-right">Open group chat ${icon("right", 12)}</span>
            </button>`
          ).join("")}
        </div>
      </div>`
    : "";

  const existingRoom = t.openTasks.find(x => /group chat|team chat/i.test(x.title)) || null;
  const memberNames = t.wsSessions.map(x => x.name).join(", ");
  const chatHint = existingRoom
    ? (th
        ? `พิมพ์ข้อความส่งเข้าห้องแชทรวม "${existingRoom.title}" ได้ทันที…`
        : `Post directly into "${existingRoom.title}"…`)
    : t.wsSessions.length
      ? (th
          ? `พิมพ์สั่งงานด้านล่างเพื่อเปิดห้องแชทรวมทันที (ระบบจะดึง ${memberNames} เข้าห้องแชทรวมให้อัตโนมัติ)`
          : `Write a message to start a shared group chat with ${memberNames} automatically joined…`)
      : (th
          ? "พิมพ์ข้อความเพื่อเริ่มห้องแชทรวมของโปรเจกต์นี้ (เพิ่ม AI Session ทีหลังได้ตลอด)"
          : "Write a message to start this project's shared group chat (you can add AI sessions anytime)…");

  return `<section class="ws-hub" aria-label="${esc(ws.name)} workspace desk">
    <header class="ws-hub-head">
      <div class="ws-hub-title">
        <span class="ws-hub-eyebrow">${icon("folder", 13)}<span>ACTIVE WORKSPACE</span></span>
        <h1>${esc(ws.name)}</h1>
        <p class="ws-hub-path">${esc(ws.path || "No local folder attached")}</p>
      </div>
      <pre class="ws-hub-field" aria-hidden="true" data-ascii="ring" data-cols="34" data-rows="12">${esc(asciiField(34, 12))}</pre>
      <div class="ws-hub-actions">
        <button type="button" class="button" data-act="open-group-chat" data-id="${esc(ws.id)}">${icon("chat", 15)}<span>${th ? "Open Group Chat · ห้องแชทรวม" : "Open Group Chat"}</span></button>
        <button type="button" class="button" data-act="new-session">${icon("plus", 14)}<span>New session</span></button>
        ${canTerm ? `<button type="button" class="button" data-act="workspace-terminal" data-id="${esc(ws.id)}">${icon("terminal", 14)}<span>In-App Terminal</span></button>` : ""}
        <button type="button" class="button" data-act="new-task">${icon("card", 14)}<span>New task</span></button>
      </div>
    </header>

    <form class="ws-hub-composer" data-form="group-chat" data-project="${esc(ws.id)}"${existingRoom ? ` data-room="${esc(existingRoom.id)}"` : ""}>
      <div class="ws-hub-composer-head">
        <strong>${icon("chat", 15)}<span>${existingRoom
          ? (th ? `ส่งข้อความเข้าห้องแชทรวม · ${esc(existingRoom.title)}` : `Quick Post to ${esc(existingRoom.title)}`)
          : (th ? `Team Group Chat · ห้องแชทรวมทุก Session ใน ${esc(ws.name)}` : `Team Group Chat · ${esc(ws.name)}`)}</span></strong>
        <small>${existingRoom
          ? `${t.wsSessions.length} ${t.wsSessions.length === 1 ? "session" : "sessions"} in workspace`
          : `${t.wsSessions.length} ${t.wsSessions.length === 1 ? "session" : "sessions"} ready to join`}</small>
      </div>
      <textarea name="body" rows="2" required maxlength="12000" placeholder="${esc(chatHint)}"></textarea>
      <div class="ws-hub-composer-foot">
        <span class="ws-hub-composer-tip">${existingRoom
          ? (th ? "ข้อความจะถูกส่งเข้าห้องแชทรวมเดิมและเปิดห้องแชทให้ทันที" : "Sends directly to your existing team group chat and opens the conversation.")
          : (th ? "ข้อความแรกจะสร้างห้องแชทรวมและเชื่อมทุก Session ในโปรเจกต์นี้เข้าด้วยกันอัตโนมัติ" : "Your first post creates a shared group chat and joins all sessions in this workspace automatically.")}</span>
        <button type="submit" class="button primary compact">${icon("send", 13)}<span>${existingRoom ? "Send to Group Chat" : "Start Group Chat"}</span></button>
      </div>
    </form>

    <div class="ws-hub-block">
      <div class="ws-hub-block-head">
        <span>Active Sessions in ${esc(ws.name)} (${t.wsSessions.length})</span>
        <button type="button" class="text-button" data-act="new-session">${icon("plus", 13)}Add session</button>
      </div>
      <div class="ws-hub-sessions">${sessionsHtml}</div>
    </div>

    ${tasksHtml}
  </section>`;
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

// The seven app templates are retired (rework R2). The Local desk keeps one layout until
// R8 turns it into Home: the workspace hub with a project open, otherwise the start card.
export function renderOnboardingDesk(s) {
  const t = collectTelemetry(s);
  const stageHtml = t.currentWs ? renderActiveWorkspaceHub(s, t) : renderSolidGlass(s, t);
  return `<div class="variant-page">
    <div class="variant-layout">
      <div class="variant-stage">${stageHtml}</div>
    </div>
  </div>`;
}
