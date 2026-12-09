import { icon, esc, avatar, statusPill, roomDeviceLabel } from "./visuals.js";
import { attentionItems, realProjects, sessionAttention } from "./portfolio.js";
import { UI_TEMPLATES, readSettings } from "./settings.js";
import { asciiField } from "./ascii-field.js";
import { isInApp, isNative } from "./views.js";

const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");
const THIS_MACHINE = IS_MAC ? "This Mac" : "This PC";
const THIS_MACHINE_LOWER = IS_MAC ? "this Mac" : "this PC";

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

function renderSplitTechnical(s, t) {
  const engineRows = t.installed.map((tool, idx) => {
    const stat = t.byProv.get(tool.provider);
    const accCount = t.liveAccounts.filter(a => a.provider === tool.provider).length;
    return `<button type="button" class="st-spec-row" data-act="nav" data-view="quotas">
      <span class="st-idx">0${idx + 1}</span>
      <span class="st-brand">${avatar(tool.provider, "tiny")}<strong>${esc(tool.provider)}</strong></span>
      <span class="st-val">${stat ? esc(fmtTokens(stat.tokens)) : "0"}</span>
      <span class="st-meta">${accCount ? `${accCount} local acct` : stat ? `${stat.turns} turns` : "CLI ready"}</span>
    </button>`;
  }).join("");

  return `<section class="empty-desk ob-split-technical" aria-label="Workspace onboarding">
    <div class="st-frame">
      <i class="st-corner tl" aria-hidden="true"></i><i class="st-corner tr" aria-hidden="true"></i>
      <i class="st-corner bl" aria-hidden="true"></i><i class="st-corner br" aria-hidden="true"></i>
      <div class="st-left">
        <div class="st-rail-meta"><span>01 / WORKSPACE INITIALIZATION</span><span>${IS_MAC ? "PTY" : "CONPTY"} · SQLITE WAL</span></div>
        <h1>Start a workspace</h1>
        <p class="st-lead">Attach a local repository to synchronize Agy, Claude Code, Codex, OpenCode, Pi, and Grok around shared group chats, task cards, and your local plan quotas.</p>
        <ol class="st-steps">
          <li><b>01</b><div><strong>Attach repository checkout</strong><small>Auto-writes <code>.agents/skills/century-board/SKILL.md</code> and <code>.claude/skills</code></small></div></li>
          <li><b>02</b><div><strong>Launch your AI squad</strong><small>Run Codex In-Century or open native / In-App terminals for Agy, Claude, OpenCode, Pi, Grok</small></div></li>
          <li><b>03</b><div><strong>Chat together in one room</strong><small>Open Group Chat to message all sessions in the project simultaneously</small></div></li>
        </ol>
        <div class="st-actions">
          <button type="button" class="st-btn st-primary" data-act="open-space-create">${icon("plus", 14)}<span>Cloud Spaces</span></button>
          <button type="button" class="st-btn" data-act="new-workspace">${icon("folder-plus", 14)}<span>Open folder</span></button>
          <button type="button" class="st-btn" data-act="new-project">${icon("plus", 14)}<span>New project</span></button>
        </div>
      </div>
      <div class="st-right">
        <div class="st-rail-meta"><span>02 / LOCAL TELEMETRY MATRIX</span><span>30-DAY WINDOW</span></div>
        <div class="st-kpi-bar">
          <div><small>TOKENS (30D)</small><strong>${esc(fmtTokens(t.totalTokens))}</strong></div>
          <div><small>API-EQUIV</small><strong>${esc(fmtUsd(t.totalCost))}</strong></div>
          <div><small>LOCAL LOGINS</small><strong>${t.liveAccounts.length} accts</strong></div>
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
  const quotaPreview = t.liveAccounts.length
    ? t.liveAccounts.slice(0, 4).map(acc => {
        const firstRow = acc.groups?.[0]?.rows?.find(r => Number.isFinite(r.remainingPercent));
        const pct = Number.isFinite(firstRow?.remainingPercent) ? firstRow.remainingPercent : null;
        return `<div class="wp-quota-row">
          <div class="wp-quota-meta">${avatar(acc.provider, "tiny")}<strong>${esc(acc.label)}</strong><small>${esc(acc.plan || acc.status || "Local")}</small><span>${pct !== null ? pct.toFixed(0) + "%" : "—"}</span></div>
          <div class="wp-quota-track"><i style="width:${pct !== null ? Math.max(2, Math.min(100, pct)) : 0}%"></i></div>
        </div>`;
      }).join("")
    : `<p class="muted" style="margin:4px 0;font-size:12.5px">No local CLI logins queried yet. Open Quotas to inspect your logged-in Claude / Codex / Gemini / Pi accounts.</p>`;

  return `<section class="empty-desk ob-warm-paper" aria-label="Workspace onboarding">
    <div class="wp-shell">
      <header class="wp-top">
        <span class="wp-tag"><i aria-hidden="true"></i>Century Editorial Ledger · v0.8.1</span>
        <span>${t.installed.length} local coding tools ready</span>
      </header>
      <div class="wp-body">
        <div class="wp-main">
          <h1>Start a workspace</h1>
          <p>A calm, high-contrast editorial workspace for running parallel AI coding sessions. Open any local repository to auto-install the <code>century-board</code> skill and coordinate tasks in one place.</p>
          <div class="wp-actions">
            <button type="button" class="wp-btn wp-primary" data-act="open-space-create">${icon("plus", 14)}<span>Cloud Spaces</span></button>
            <button type="button" class="wp-btn" data-act="new-workspace">${icon("folder-plus", 14)}<span>Open folder</span></button>
            <button type="button" class="wp-btn" data-act="new-project">${icon("plus", 14)}<span>New project</span></button>
            <button type="button" class="wp-btn" data-act="nav" data-view="quotas">${icon("activity", 14)}<span>${THIS_MACHINE} usage</span></button>
          </div>
          <div class="wp-tools">
            ${t.installed.map(tool => `<button type="button" class="wp-tool-chip" data-act="nav" data-view="quotas">${avatar(tool.provider, "tiny")}<span>${esc(tool.provider)}</span></button>`).join("")}
          </div>
        </div>
        <aside class="wp-sheet" aria-label="Live account readiness">
          <div class="wp-sheet-head"><strong>Your Local Accounts</strong><button type="button" class="wp-link" data-act="nav" data-view="quotas">Inspect all ${icon("right", 11)}</button></div>
          <div class="wp-quota-list">${quotaPreview}</div>
          <div class="wp-sheet-foot">
            <span>30-day volume: <strong>${esc(fmtTokens(t.totalTokens))} tokens</strong></span>
            <span>Est. value: <strong>${esc(fmtUsd(t.totalCost))}</strong></span>
          </div>
        </aside>
      </div>
    </div>
  </section>`;
}

// Signal Paper: the page as a research sheet. Left, what Century is and the two
// ways to begin; right, the Century "C" as an ASCII field over vertical rules.
function renderSignalPaper(s, t) {
  const th = (s.settings || readSettings()).language === "th";
  const projects = realProjects(s.data).slice(0, 4);
  const tools = t.installed.length
    ? t.installed.map(tool => `<li><button type="button" data-act="nav" data-view="quotas">${avatar(tool.provider, "tiny")}<span>${esc(tool.provider)}</span><small>${tool.supportsManaged ? (th ? "ติดตั้งแล้ว · ทำงานใน Century" : "Installed · runs in Century") : (th ? "ติดตั้งแล้ว · เทอร์มินัล" : "Installed · terminal")}</small></button></li>`).join("")
    : `<li class="sp-none">${th ? "ยังไม่พบเครื่องมือเขียนโค้ดในเครื่องนี้" : `No coding tools found on ${THIS_MACHINE_LOWER} yet.`}</li>`;
  const recent = projects.length
    ? `<div class="sp-block"><span class="sp-label">{${th ? "โปรเจกต์ล่าสุด" : "RECENT PROJECTS"}}</span><ul class="sp-list">${projects.map(p =>
        `<li><button type="button" data-act="switch-workspace" data-id="${esc(p.id)}"><strong>${esc(p.name)}</strong><small>${esc(p.path || (th ? "ไม่มีโฟลเดอร์" : "No folder"))}</small>${icon("right", 12)}</button></li>`).join("")}</ul></div>`
    : "";
  return `<section class="empty-desk ob-signal-paper" aria-label="Workspace onboarding">
    <div class="sp-sheet">
      <div class="sp-copy">
        <span class="sp-mark" aria-hidden="true">${icon("terminal", 16)}</span>
        <span class="sp-label">{${th ? "ศูนย์สั่งงานในเครื่อง" : "LOCAL COMMAND CENTER"}}</span>
        <h1>${th ? "ทุกเอเจนต์เขียนโค้ด บนโต๊ะเดียว" : "Every coding agent, one desk."}</h1>
        <p>${th
          ? "เปิดโฟลเดอร์โปรเจกต์ เริ่ม Session ของ Codex, Claude หรือ Grok แล้วให้พวกเขาคุยกันในห้องแชทของงานเดียวกัน"
          : "Open a project folder, start Codex, Claude or Grok sessions, and let them work the same task in one shared chat."}</p>
        <div class="sp-actions">
          <button type="button" class="sp-btn sp-primary" data-act="open-space-create">${th ? "เชื่อมต่อ Cloud Spaces" : "Cloud Spaces"}</button>
          <button type="button" class="sp-btn" data-act="new-workspace">${th ? "เปิดโฟลเดอร์" : "Open folder"}</button>
          <button type="button" class="sp-btn" data-act="new-project">${th ? "โปรเจกต์ใหม่" : "New project"}</button>
        </div>
        ${recent}
        <div class="sp-block"><span class="sp-label">{${th ? "เครื่องมือในเครื่องนี้" : `ON ${THIS_MACHINE.toUpperCase()}`} · ${t.installed.length}}</span><ul class="sp-list sp-tools">${tools}</ul></div>
      </div>
      <figure class="sp-field" aria-hidden="true"><pre data-ascii="ring" data-cols="34" data-rows="20">${esc(asciiField(34, 20))}</pre></figure>
    </div>
  </section>`;
}

function renderMoldedInstrument(s, t) {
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
          <h1>Start a workspace</h1>
          <p>High-contrast tactile surfaces with recessed telemetry wells. Open a local folder to initialize the SQLite task board and launch integrated terminals.</p>
          <div class="mi-controls">
            <button type="button" class="mi-btn mi-primary" data-act="open-space-create">${icon("plus", 14)}<span>Cloud Spaces</span></button>
            <button type="button" class="mi-btn" data-act="new-workspace">${icon("folder-plus", 14)}<span>Open folder</span></button>
            <button type="button" class="mi-btn" data-act="new-project">${icon("plus", 14)}<span>New project</span></button>
            <button type="button" class="mi-btn" data-act="nav" data-view="quotas">${icon("activity", 14)}<span>${THIS_MACHINE} usage</span></button>
          </div>
        </div>
        <div class="mi-well">
          <div class="mi-gauge"><small>30D TOKENS</small><strong>${esc(fmtTokens(t.totalTokens))}</strong></div>
          <div class="mi-gauge"><small>API-EQUIV</small><strong>${esc(fmtUsd(t.totalCost))}</strong></div>
          <div class="mi-gauge"><small>LOCAL LOGINS</small><strong>${t.liveAccounts.length} LIVE</strong></div>
        </div>
      </div>
      <div class="mi-bays-head"><span>INSTALLED AI ENGINES</span><span>CLICK TO INSPECT TELEMETRY</span></div>
      <div class="mi-bays">${bays}</div>
    </div>
  </section>`;
}

function renderMinimalList(s, t) {
  const workspaceRows = t.projects.map(p =>
    `<button type="button" class="ml-row" data-act="switch-workspace" data-id="${esc(p.id)}">
      <span class="ml-row-left">${icon("folder", 14)}<strong>${esc(p.name)}</strong><small>${esc(p.path || "Local project")}</small></span>
      <span class="ml-row-right">Open ${icon("right", 12)}</span>
    </button>`
  ).join("");

  const toolRows = t.installed.map(tool => {
    const stat = t.byProv.get(tool.provider);
    return `<button type="button" class="ml-row" data-act="nav" data-view="quotas">
      <span class="ml-row-left">${avatar(tool.provider, "tiny")}<strong>${esc(tool.provider)}</strong><small>${stat ? `${stat.turns} turns recorded` : `Installed on ${THIS_MACHINE_LOWER}`}</small></span>
      <span class="ml-row-right"><code>${stat ? esc(fmtTokens(stat.tokens)) : "Ready"}</code>${icon("right", 12)}</span>
    </button>`;
  }).join("");

  return `<section class="empty-desk ob-minimal-list" aria-label="Workspace onboarding">
    <div class="ml-wrap">
      <header class="ml-head">
        <div class="ml-title-row">
          <img src="assets/century-icon.svg" width="18" height="18" alt="" aria-hidden="true">
          <h1>Start a workspace</h1>
        </div>
        <p>Open a folder to run Agy, Claude, Codex, OpenCode, Pi, or Grok in a shared group chat.</p>
        <div class="ml-actions">
          <button type="button" class="button primary" data-act="open-space-create">${icon("plus", 14)}Cloud Spaces</button>
          <button type="button" class="button" data-act="new-workspace">${icon("folder-plus", 14)}Open folder</button>
          <button type="button" class="button" data-act="new-project">${icon("plus", 14)}New project</button>
          <button type="button" class="button" data-act="nav" data-view="quotas">${icon("activity", 14)}${THIS_MACHINE} usage</button>
        </div>
      </header>
      ${workspaceRows ? `<div class="ml-section"><div class="ml-sec-head"><span>Your Projects</span></div><div class="ml-list">${workspaceRows}</div></div>` : ""}
      <div class="ml-section">
        <div class="ml-sec-head">
          <span>Local AI Engines (${t.installed.length})</span>
          <span>${esc(fmtTokens(t.totalTokens))} · ${esc(fmtUsd(t.totalCost))} (30d)</span>
        </div>
        <div class="ml-list">${toolRows}</div>
      </div>
    </div>
  </section>`;
}

function renderCarbonStudio(s, t) {
  const toolPills = t.installed.map(tool => {
    const stat = t.byProv.get(tool.provider);
    return `<button type="button" class="empty-tool-pill" data-act="nav" data-view="quotas" title="Inspect ${esc(tool.provider)} usage">
      ${avatar(tool.provider, "tiny")}
      <span>${esc(tool.provider)}</span>
      ${stat ? `<small class="cs-tok-badge">${esc(fmtTokens(stat.tokens))}</small>` : ""}
      <i class="live-dot" aria-hidden="true"></i>
    </button>`;
  }).join("");

  const projectRows = t.projects.slice(0, 4).map(p =>
    `<button type="button" class="sg-row" data-act="switch-workspace" data-id="${esc(p.id)}">
      <span class="sg-row-main">${icon("folder", 14)}<strong>${esc(p.name)}</strong><small>${esc(p.path || "Project")}</small></span>
      <span class="sg-row-end">Open project ${icon("right", 12)}</span>
    </button>`
  ).join("");

  return `<section class="empty-desk ob-carbon-studio" aria-label="Workspace onboarding">
    <div class="empty-desk-eyebrow">
      <img src="assets/century-icon.svg" width="14" height="14" alt="" aria-hidden="true">
      <span>Century Carbon Studio · ${esc(fmtTokens(t.totalTokens))} tokens (${esc(fmtUsd(t.totalCost))})</span>
    </div>
    <h1>Start a workspace</h1>
    <p>Open a local folder to coordinate Agy, Claude, Codex, OpenCode, Pi, and Grok around shared group chats, task cards, and your local plan quotas.</p>
    <div class="empty-desk-actions">
      <button type="button" class="button primary" data-act="open-space-create">${icon("plus", 15)}Cloud Spaces</button>
      <button type="button" class="button" data-act="new-workspace">${icon("folder-plus", 15)}Open folder</button>
      <button type="button" class="button" data-act="new-project">${icon("plus", 15)}New project</button>
      <button type="button" class="button" data-act="nav" data-view="quotas">${icon("activity", 15)}${THIS_MACHINE} usage</button>
    </div>
    ${projectRows ? `<div class="sg-groove cs-groove" role="region" aria-label="Your projects">${projectRows}</div>` : ""}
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
  if (t.currentWs) {
    stageHtml = renderActiveWorkspaceHub(s, t);
  } else {
    switch (active) {
      case "split-technical": stageHtml = renderSplitTechnical(s, t); break;
      case "warm-paper": stageHtml = renderWarmPaper(s, t); break;
      case "signal-paper": stageHtml = renderSignalPaper(s, t); break;
      case "molded-instrument": stageHtml = renderMoldedInstrument(s, t); break;
      case "minimal-list": stageHtml = renderMinimalList(s, t); break;
      case "carbon-orange": stageHtml = renderCarbonStudio(s, t); break;
      default: stageHtml = renderSolidGlass(s, t); break;
    }
  }
  return `<div class="variant-page">
    <div class="variant-layout">
      <div class="variant-stage">${stageHtml}</div>
    </div>
  </div>`;
}
