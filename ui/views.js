import { collaborationBoard } from "./board.js";
import { divider, modelLabel } from "./workbench.js";
import { inlineMarkdown } from "./reader.js";
import {
  icon,
  esc,
  approvalOrigin,
  projectStages,
  statuses,
  kinds,
  modes,
  sessionMark,
  sessionSignal,
  statusPill,
  roomDeviceLabel,
  stageName,
  avatar,
  ago,
  time,
  btn,
  noItems,
  stageTone,
} from "./visuals.js";
import { signalHistory } from "./signals.js";
import { sideRow, sideLabel, sideIconButton, stageRing, presenceOf, withPresence } from "./sidebar.js";
import { terminalOverview } from "./task-terminal.js";
import { attentionItems, attentionRow, attentionView, isGlobal, realProjects, sessionAttention } from "./portfolio.js";

export const workspace = (s) =>
  s.data.workspaces.find((w) => w.id === s.workspaceId);
export const sessions = (s) =>
  s.data.sessions.filter((x) => x.workspaceId === s.workspaceId);
const sessionNameOrder = new Intl.Collator(undefined, {numeric:true, sensitivity:"base"});
export const alphabeticalSessions = (s) => sessions(s).sort((a, b) =>
  sessionNameOrder.compare(a.name, b.name) || a.id.localeCompare(b.id));
export const tasks = (s) =>
  s.data.tasks.filter((x) => x.workspaceId === s.workspaceId);

// Older snapshots only recorded a session's current focus. A v3 snapshot
// explicitly distinguishes that focus from the tasks a session participates in.
export function taskGroups(s) {
  const roster = alphabeticalSessions(s);
  const groups = new Map(tasks(s).map(task => [task.id, []]));
  const links = s.data.participants ?? roster.map(session => ({taskId: session.taskId, sessionId: session.id}));
  const joinedTasks = new Map();
  for (const {taskId, sessionId} of links) {
    if (!groups.has(taskId)) continue;
    if (!joinedTasks.has(sessionId)) joinedTasks.set(sessionId, new Set());
    joinedTasks.get(sessionId).add(taskId);
  }
  for (const session of roster) {
    for (const id of joinedTasks.get(session.id) || []) groups.get(id).push(session);
  }
  return groups;
}

function sharedTaskPanel(s, cards, roster, messages) {
  const workflow = projectStages(s.data,s.workspaceId);
  const finalStages = new Set(workflow.filter(row => row.done).map(row => row.stage));
  const groups = taskGroups(s);
  const ordered = sortNew(cards);
  const shared = ordered.filter(task => groups.get(task.id).length >= 2);
  const task = shared.find(task => !finalStages.has(task.stage)) || shared[0];
  if (!task) {
    const existing = ordered.find(card => !finalStages.has(card.stage));
    const needsSession = roster.length < 2;
    const title = needsSession
      ? (roster.length ? "Add a second session" : workspace(s)?.folderless ? "Link a session to this project" : "Start a session in this folder")
      : (existing ? "Bring your sessions onto a task" : "Give your sessions a shared task");
    const hint = needsSession
      ? (workspace(s)?.folderless ? "Link an existing terminal, or attach a folder to launch a coding tool." : "Launch a coding tool or link a terminal. Two sessions can use the same tool and checkout.")
      : "Choose the participants who should receive questions on this task.";
    const action = needsSession ? addSession() : existing
      ? btn("Choose participants", "task-people", {id: existing.id, cls: "button primary", glyph: "chat"})
      : btn("Create a task", "new-task", {cls: "button primary", glyph: "plus"});
    return `<section class="shared-work getting-started"><div class="shared-label">${icon("chat",16)} Shared work</div>
      <h2>${title}</h2><p>${esc(hint)}</p>${action}</section>`;
  }
  const members = groups.get(task.id);
  const names = members.slice(0, 3).map(person => person.name).join(", ");
  const memberNames = names + (members.length > 3 ? " +" + (members.length - 3) : "");
  const posts = messages.filter(message => message.taskId === task.id);
  const latest = posts.find(message => message.kind === "question" || message.kind === "reply") || posts[0];
  const parent = latest?.replyTo && posts.find(message => message.id === latest.replyTo && message.kind === "question");
  const exchange = parent ? [parent, latest] : latest ? [latest] : [];
  const label = parent ? "Latest exchange" : latest?.kind === "question" ? "Latest question"
    : latest?.kind === "reply" ? "Latest reply" : "Conversation";
  const preview = exchange.map(message => {
    const author = namedSession(s, message.sessionId)?.name || message.author;
    const to = namedSession(s, message.recipientId);
    const verb = message.kind === "question" ? "asked " + (to?.name || "the group")
      : message.kind === "reply" ? "replied" : "posted";
    return `<div class="exchange-turn"><span class="exchange-point" aria-hidden="true"></span>
      <div><span class="exchange-byline"><strong>${esc(author)}</strong> ${esc(verb)}</span>
      <p>${esc(message.body)}</p></div></div>`;
  }).join("");
  const target = exchange[0]?.id;
  const extra = shared.length - 1;
  return `<section class="shared-work" aria-labelledby="shared-title">
    <div class="shared-intro"><div class="shared-label">${icon("chat",16)} Shared task ${stageName(task.stage,workflow)}</div>
      <h2 id="shared-title">${esc(task.title)}</h2>${task.goal ? `<p class="shared-goal">${esc(task.goal)}</p>` : ""}
      <div class="shared-people" title="${esc(members.map(person => person.name).join(", "))}">
        <span class="shared-avatars">${members.slice(0,3).map(person => avatar(person.provider,"tiny")).join("")}</span>
        <span>${esc(memberNames)}</span></div>
      <div class="shared-actions">${btn("Open conversation","task",{id:task.id,cls:"button primary open-conversation",tail:"arrow",
        attrs:target ? 'data-at="'+esc(target)+'"' : ""})}
      ${btn("Copy agent brief","copy-task-brief",{id:task.id,cls:"button",glyph:"copy",title:"Copy ready-to-paste brief & board commands for any AI agent"})}
      ${extra ? actionLink("Open task board","nav","board") : ""}</div>
    </div>
    <div class="exchange-preview"><h3>${label}</h3>
      ${preview || '<p class="exchange-empty">Open the thread to ask a participant a question or share a file reference.</p>'}</div>
  </section>`;
}
const namedSession = (s, id) => s.data.sessions.find((x) => x.id === id);
/** Providers whose CLI takes a model and effort at launch. */
export const TUNABLE = ["Claude", "Grok", "Agy"];
/** <option>s for a model or effort select: "Provider default" first, then the provider's list. */
export function tuningOptions(rows, selected) {
  return '<option value="">Provider default</option>' + (rows || []).map(row => {
    const id = typeof row === "string" ? row : row.id, label = typeof row === "string" ? row : row.label || row.id;
    return '<option value="' + esc(id) + '"' + (id === selected ? " selected" : "") + ">" + esc(label) + "</option>";
  }).join("");
}
function modelConfig(s, session, inApp, live) {
  if (!TUNABLE.includes(session.provider)) return "";
  const catalog = s.modelCatalog?.[session.provider];
  const runsHere = inApp || isNative(session);
  if (!runsHere) return "";
  if (!catalog) return '<div class="model-config is-loading">' + icon("refresh", 14) + "<span>Loading " + esc(session.provider) + " models…</span></div>";
  if (catalog.error) return '<div class="model-config is-loading">' + icon("alert", 14) + "<span>" + esc(catalog.error) + "</span>" +
    btn("Retry", "retry-models", {id: session.provider, cls: "text-button", glyph: "refresh"}) + "</div>";
  const restart = inApp && live;
  return '<form class="model-config" data-form="session-model" data-id="' + esc(session.id) + '" data-restart="' + restart + '">' +
    '<label><span>Model</span><select name="model">' + tuningOptions(catalog.models, session.model || "") + "</select></label>" +
    '<label><span>Effort</span><select name="effort">' + tuningOptions(catalog.efforts, session.effort || "") + "</select></label>" +
    '<button class="button compact' + (restart ? " primary" : "") + '">' + (restart ? "Apply &amp; restart" : "Save for next start") + "</button>" +
    '<small>' + (restart
      ? "Restarts this agent on the new model. Its card and board history stay; its own conversation starts fresh."
      : inApp ? "Used the next time its terminal starts." : "Used the next time you reopen its terminal.") + "</small></form>";
}

function effectiveSessionSignal(session, item) {
  if (item) return sessionSignal(session, item);
  if (session.terminalAttention) {
    return { state: "needsYou", label: "Terminal needs input" };
  }
  return sessionSignal(session, null);
}

function worktreePanel(s, chosen) {
  if (!chosen.worktree) return "";
  const info = s.worktreeStatus?.[chosen.id];
  const branch = chosen.branch || "worktree";
  if (!info) {
    return `<section class="worktree-panel is-loading" aria-label="Session git worktree">
      <div class="wt-head">${icon("branch", 15)}<strong>${esc(branch)}</strong><small>Checking worktree status…</small></div>
      <div class="wt-actions">${btn("View Diff", "worktree-diff", {id: chosen.id, cls: "button compact", glyph: "open"})}
      ${btn("Refresh", "worktree-refresh", {id: chosen.id, cls: "text-button", glyph: "refresh"})}</div></section>`;
  }
  if (info.error) {
    return `<section class="worktree-panel is-error" aria-label="Session git worktree">
      <div class="wt-head">${icon("alert", 15)}<strong>${esc(branch)}</strong><small>${esc(info.error)}</small></div>
      <div class="wt-actions">${btn("Retry", "worktree-refresh", {id: chosen.id, cls: "button compact", glyph: "refresh"})}
      ${btn("Remove worktree", "worktree-remove-dialog", {id: chosen.id, cls: "text-button danger-text", glyph: "trash"})}</div></section>`;
  }
  const base = info.baseBranch || "main";
  const chips = [];
  if (!info.exists) {
    chips.push('<span class="wt-chip is-danger">Missing on disk</span>');
  } else {
    if (info.ahead > 0) chips.push(`<span class="wt-chip is-ok">+${info.ahead} ${info.ahead === 1 ? "commit" : "commits"}</span>`);
    if (info.behind > 0) chips.push(`<span class="wt-chip">${info.behind} behind</span>`);
    if (info.dirtyCount > 0) chips.push(`<span class="wt-chip is-warn">${info.dirtyCount} uncommitted</span>`);
    if (info.ahead === 0 && info.dirtyCount === 0) chips.push('<span class="wt-chip">Up to date</span>');
  }
  const filesPreview = (info.changedFiles || []).slice(0, 5)
    .map(f => `<span class="wt-file" data-status="${esc(String(f.status || "").charAt(0).toUpperCase())}"><b>${esc(f.status)}</b><span>${esc(f.path)}</span></span>`).join("");
  const extraFiles = (info.changedFiles || []).length > 5
    ? `<span class="wt-file-more">+${info.changedFiles.length - 5} more</span>` : "";
  const mergeTitle = info.canMerge ? `Merge ${branch} into ${base}` : (info.mergeBlocker || "Cannot merge right now");
  return `<section class="worktree-panel" aria-label="Session git worktree" data-exists="${Boolean(info.exists)}">
    <div class="wt-top">
      <div class="wt-head">${icon("branch", 15)}<strong>${esc(branch)}</strong><span class="wt-arrow">${icon("arrow", 12)}${esc(base)}</span>
        <span class="wt-chips">${chips.join("")}</span></div>
      <div class="wt-actions">
        ${btn("", "worktree-refresh", {id: chosen.id, cls: "icon-button", glyph: "refresh", title: "Refresh git status", attrs: 'aria-label="Refresh worktree status"'})}
        ${info.exists ? btn("View Diff", "worktree-diff", {id: chosen.id, cls: "button compact", glyph: "open"}) : ""}
        ${info.exists && info.dirtyCount > 0 ? btn("Commit changes…", "worktree-commit-dialog", {id: chosen.id, cls: "button wt-commit-btn compact", glyph: "check", title: "Stage and commit uncommitted files on " + branch}) : ""}
        ${info.exists ? btn("Merge into " + base, "worktree-merge-dialog", {
          id: chosen.id, cls: "button wt-merge-btn compact", glyph: "check", title: mergeTitle,
          attrs: info.canMerge ? "" : "disabled",
        }) : ""}
        ${btn("Remove", "worktree-remove-dialog", {id: chosen.id, cls: "text-button danger-text", glyph: "trash", title: "Remove this git worktree and branch"})}
      </div>
    </div>
    ${info.stat || filesPreview ? `<div class="wt-files">${info.stat ? `<small class="wt-stat">${esc(info.stat)}</small>` : ""}${filesPreview}${extraFiles}</div>` : ""}
    ${!info.canMerge && info.mergeBlocker && info.exists && (info.ahead > 0 || info.dirtyCount > 0)
      ? `<p class="wt-note">${esc(info.mergeBlocker)}</p>` : ""}
  </section>`;
}

/** A session whose agent CLI runs in Century's own terminal (preferring explicit runner, with legacy locator fallback). */
export const isInApp = (session) =>
  session?.runner === "in_app" || (!session?.runner && String(session?.locator || "").includes(" · in Century · "));
/** A session launched by Century in its own separate native terminal window. */
export const isNative = (session) =>
  session?.runner === "native" || (!session?.runner && String(session?.locator || "").includes(" terminal · "));
const namedTask = (s, id) => s.data.tasks.find((x) => x.id === id);
export const requests = (s) => {
  const sample = !isGlobal(s) && Boolean(workspace(s)?.sample);
  const scope = new Set(
    s.data.workspaces
      .filter((w) => Boolean(w.sample) === sample)
      .map((w) => w.id),
  );
  const agents = new Set(
    s.data.sessions.filter((x) => scope.has(x.workspaceId)).map((x) => x.id),
  );
  return s.data.requests.filter(
    (x) => agents.has(x.sessionId) && ["pending", "sending"].includes(x.status),
  );
};
const currentRequests = (s) =>
  requests(s).filter(
    (r) => namedSession(s, r.sessionId)?.workspaceId === s.workspaceId,
  );
const actionLink = (label, action, view) =>
  btn(label, action, {
    cls: "text-button",
    tail: "right",
    attrs: view ? 'data-view="' + view + '"' : "",
  });
const safe = (value, map, fallback = "") =>
  Object.hasOwn(map, value) ? value : fallback;
function badge(kind) {
  return (
    '<span class="kind ' +
    safe(kind, kinds, "note") +
    '">' +
    esc(kinds[kind] || kind) +
    "</span>"
  );
}
function sortNew(list) {
  return [...list].sort(
    (a, b) =>
      (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0) || (b.seq || 0) - (a.seq || 0),
  );
}

// R3 Local sidebar (design: IA.md section 1, COMPONENTS.md "Row" / "Section label" / "Sidebar header").
// #nav holds the place header, the path row and the view rows; #rail-tasks the TASKS section;
// #rail-sessions (inside details.rail-group) the AGENTS section. Kept selectors: #nav [data-view=*],
// .nav-item.current .glyph, .rail-tools .rail-start, .rail-group summary, .rail-peer[data-id],
// .rail [data-act=task][data-id], rail-unread-dot, nav-count.
export function rail(s) {
  const w = workspace(s);
  const global = isGlobal(s), real = realProjects(s.data);
  const projectMap = new Map(real.map(project => [project.id,project.name]));
  const roster = global ? s.data.sessions.filter(peer => projectMap.has(peer.workspaceId)).sort((a,b) =>
    sessionNameOrder.compare(a.name,b.name) || sessionNameOrder.compare(projectMap.get(a.workspaceId),projectMap.get(b.workspaceId))) : alphabeticalSessions(s);
  // Crumb names for every view (the sidebar shows fewer rows: Overview is Home, Quotas/Costs/Tokens are Insights).
  const names = {
    desk: ["Home", "home"],
    projects: ["Projects", "stack"],
    overview: ["Home", "home"],
    inbox: ["Needs you", "inbox"],
    board: ["Board", "board"],
    sessions: ["Sessions", "people"],
    terminal: ["Terminal", "terminal"],
    settings: ["Settings", "settings"],
    examples: ["Examples", "guide"],
    quotas: ["Quotas","clock"], costs: ["Costs","list"], tokens: ["Tokens","waves"],
  };
  const {owner} = attentionItems(s.data,!global && Boolean(w?.sample));
  const attention = sessionAttention(owner);
  const waiting = owner.filter(item=>item.row.status !== "sending").length;
  const participants = s.view === "desk" && s.taskId ? taskGroups(s).get(s.taskId) || [] : [];
  const presence = participants.slice(0,3).map(person => {
    const signal = sessionSignal(person, attention.get(person.id));
    const label = person.name + " · " + signal.label;
    return '<button type="button" data-act="session" data-id="'+esc(person.id)+'" title="'+esc(label)+'" aria-label="'+esc(label)+'">'+
      sessionMark(signal.state)+'<span>'+esc(person.name)+'</span></button>';
  }).join("") + (participants.length > 3 ? btn("+"+(participants.length-3),"desk-tab",{id:"people",cls:"presence-more",title:"See all participants"}) : "");

  // Header: place name opens today's project menu (switch, New project, Open workspace); the
  // trailing buttons are All projects and New session (.rail-tools .rail-start, Ctrl N).
  const placeName = global ? "All projects" : w?.name || "No workspace open";
  const placeSub = global ? real.length + (real.length === 1 ? " project" : " projects") : !w ? "Open or create a project" : "";
  const header = '<div class="sb-head">' +
    '<button type="button" class="sb-place" data-act="workspace-menu" aria-label="Switch project" title="Switch project">' +
      '<span class="sb-place-name">' + esc(placeName) + '</span>' + icon("down", 13) + '</button>' +
    '<span class="rail-tools">' +
      '<button type="button" class="sb-icon-btn' + (s.view === "projects" ? " is-on" : "") + '" data-act="nav" data-view="projects" title="All projects" aria-label="All projects"' + (s.view === "projects" ? ' aria-current="page"' : "") + '>' + icon("stack", 15) + '</button>' +
      '<button type="button" class="sb-icon-btn rail-start" data-act="new-session" title="New session · Ctrl N" aria-label="New session">' + icon("plus", 16) + '</button>' +
    '</span></div>';
  const pathRow = global
    ? (real.length ? '<div class="sb-projects" aria-label="Project shortcuts">' + real.slice(0,4).map(project =>
        sideRow({act:"switch-workspace", id:project.id, cls:"rail-project", lead:icon(project.folderless ? "stack" : "folder", 15), label:project.name, title:project.name})).join("") + '</div>' : "")
    : !w ? '<div class="sb-path is-empty"><span>' + esc(placeSub) + '</span></div>'
    : w.sample ? '<div class="sb-path" title="Sample workspace">' + icon("folder", 14) + '<span>Sample workspace</span></div>'
    : w.folderless ? '<div class="sb-path">' + icon("folder", 14) + '<span>No folder attached</span>' +
        btn("Attach", "attach-project", {id:w.id, cls:"sb-path-action", title:"Attach a folder to this project"}) + '</div>'
    : '<div class="sb-path" title="' + esc(w.path || w.name) + '">' + icon("folder", 14) + '<span class="mono">' + esc(w.path || "Local workspace") + '</span></div>';

  const term = terminalOverview();
  const termOk = Boolean(w?.path && !w.sample && !w.folderless);
  const termTip = term.count ? (term.count === 1 ? "1 terminal open" : term.count + " terminals open") + (term.signal === "attention" ? " · needs input" : term.signal === "unread" ? " · new output" : term.signal === "working" ? " · working" : "")
    : termOk ? "Open a terminal in this workspace" : "Attach a folder to open a terminal";
  const homeOn = s.view === "overview" || (s.view === "desk" && !s.taskId);
  const insightsOn = ["quotas","costs","tokens"].includes(s.view);
  const navRows = [
    !global && {view:"overview", label:"Home", glyph:"home", current:homeOn},
    global && {view:"projects", label:"Projects", glyph:"stack", current:s.view === "projects"},
    {view:"inbox", label:"Needs you", glyph:"inbox", current:s.view === "inbox", badge:waiting || ""},
    !global && {view:"board", label:"Board", glyph:"board", current:s.view === "board", count:tasks(s).length || ""},
    !global && {view:"sessions", label:"Sessions", glyph:"people", current:s.view === "sessions", count:roster.length || ""},
    !global && {act:"sidebar-terminal", label:"Terminal", glyph:"terminal", current:s.view === "terminal", count:term.count || "", title:termTip,
      dot:term.signal === "attention" ? "warn" : term.signal === "unread" ? "info" : term.signal === "working" ? "ok" : "",
      muted:!termOk && !term.count, attrs:(!termOk && !term.count) ? 'aria-disabled="true"' : ""},
    {view:"quotas", label:"Insights", glyph:"chart", current:insightsOn},
  ].filter(Boolean).map(row => sideRow({act:row.act || "nav", view:row.view, cls:"nav-item", lead:icon(row.glyph, 16), label:row.label,
    current:row.current, badge:row.badge, count:row.count, dot:row.dot, muted:row.muted, title:row.title, attrs:row.attrs})).join("");

  // TASKS: one row per task card, newest first, stage ring + Needs you count.
  const taskNeeds = new Map();
  for (const item of owner) if (item.task && item.row.status !== "sending") taskNeeds.set(item.task.id, (taskNeeds.get(item.task.id) || 0) + 1);
  const workflow = w ? projectStages(s.data, w.id) : [];
  const cards = !global && w
    ? sideLabel("Tasks", sideIconButton("plus", "new-task", "New task")) +
      (sortNew(tasks(s)).map(card => {
        const step = workflow.find(item => item.stage === card.stage);
        return sideRow({act:"task", id:card.id, cls:"nav-item rail-task", lead:stageRing(stageTone(step, card.stage), step?.label || card.stage),
          label:card.title, title:card.title, current:s.view === "desk" && s.taskId === card.id, badge:taskNeeds.get(card.id) || ""});
      }).join("") || sideRow({act:"new-task", cls:"is-muted", lead:icon("plus", 15), label:"Create your first task"}))
    : "";

  // AGENTS: one row per session with provider icon, presence dot, Needs you count or branch.
  const peers = roster.length
    ? roster.slice(0, 12).map(x => {
        const {state,label} = effectiveSessionSignal(x,attention.get(x.id));
        const unread = x.terminalUnread && !x.terminalAttention
          ? '<i class="rail-unread-dot" aria-label="New terminal output" title="New output in terminal"></i>' : "";
        const where = global ? projectMap.get(x.workspaceId) : "";
        const tip = (where ? where + " · " : "") + x.name + " · " + label + (x.terminalAttention ? " (" + x.terminalAttention + ")" : "");
        const needs = attention.get(x.id) ? 1 : 0;
        const meta = !needs && (where || x.branch) ? '<span class="sb-meta' + (where ? "" : " mono") + '">' + esc(where || x.branch) + '</span>' : "";
        const on = s.view === "sessions" && s.sessionId === x.id;
        return sideRow({act:"session", id:x.id, cls:"rail-peer" + (on ? " selected" : "") + (x.terminalAttention ? " has-attention" : ""),
          lead:withPresence(avatar(x.provider, "sb-provider"), presenceOf(state)), label:x.name,
          after:unread + '<span class="sr-only"> · ' + esc(label) + '</span>', title:tip, current:on, badge:needs || "", meta});
      }).join("") + (roster.length > 12 ? sideRow({act:"choose-session", cls:"is-muted", lead:icon("dots", 15), label:"All " + roster.length + " sessions"}) : "")
    : '<span class="sb-note">No sessions yet</span>';

  return {
    presence,
    queue: "",
    ws: header,
    nav: header + pathRow + '<div class="sb-rows">' + navRows + '</div>',
    cards,
    peers,
    crumbs:
      (s.view === "desk" ? icon("folder",15)+'<span>'+esc(w?.name || "Workspace")+'</span>'+icon("right",12)+'<strong>'+esc(s.data.tasks.find(task=>task.id===s.taskId)?.title || "Home")+'</strong>' :
       s.view === "projects" ? icon("stack",16) + "<strong>All projects</strong>" :
        btn("Projects","nav",{cls:"crumb-projects",glyph:"stack",attrs:'data-view="projects"'}) + icon("right",12) +
        (global ? "" : "<span>" + esc(w?.name || (["quotas","costs","tokens","settings"].includes(s.view) ? (typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "") ? "This Mac" : "This PC") : "Workspace")) + "</span>" + icon("right",12)) +
        "<strong>" + esc(names[s.view]?.[0] || "Home") + "</strong>"),
  };
}
function head(title, detail, buttons = "") {
  return (
    '<div class="page-head"><div><h1>' +
    esc(title) +
    "</h1>" +
    (detail ? '<div class="page-detail">' + detail + "</div>" : "") +
    '</div><div class="actions">' +
    buttons +
    "</div></div>"
  );
}
function addSession() {
  return btn("New session", "new-session", {
    cls: "button primary",
    glyph: "plus",
  });
}
function signalPanel(s, roster, messages) {
  const sample = Boolean(workspace(s)?.sample);
  const attention = sessionAttention(attentionItems(s.data,sample).owner);
  const {history, start, end} = signalHistory(roster, messages, s.data.requests, sample, Date.now(), s.data.signalLogBins);
  const paused = s.motionOff || s.systemReduced;
  const motion = s.systemReduced ? "Reduced motion is enabled in system settings" : paused ? "Play motion" : "Pause motion";
  const controls = `<div class="monitor-controls"><details class="signal-help" data-expand="signal-hour">
    <summary class="monitor-range" title="How activity is counted">${icon("waves", 14)} ${sample ? "Recorded hour" : "Past hour"}</summary>
    <div><strong>${esc(time(start) + " – " + time(end))}</strong><p>Each column covers five minutes. A dot is a recorded transcript entry, message sent or received, request, or status update. Each column shows up to eight.</p></div></details>
    <button type="button" class="motion-switch" data-act="motion" aria-label="${motion}" title="${motion}" ${s.systemReduced ? "disabled" : ""}>
      ${icon(paused ? "play" : "pause", 13)}</button></div>`;
  const channels = roster.slice(0, 6).map(session => {
    const task = namedTask(s, session.taskId);
    const {state,label:stateLabel} = effectiveSessionSignal(session,attention.get(session.id));
    const bins = history.get(session.id);
    const count = bins.reduce((sum, n) => sum + n, 0);
    const hint = session.name + ". " + stateLabel + ". " + count + (count === 1 ? " event" : " events") + " in the displayed hour. Open session.";
    return `<button type="button" class="channel" data-act="session" data-id="${esc(session.id)}" data-state="${esc(session.status)}"
      title="${esc(hint)}" aria-label="${esc(hint)}">
      ${avatar(session.provider,"station-terminal")}
      <span class="channel-caption"><strong>${esc(session.name)}</strong><small>${esc(task?.title || modes[session.mode] || session.provider)}</small></span>
      <span class="channel-state">${sessionMark(state)}${esc(stateLabel)}</span>
      <span class="history-plot" aria-hidden="true">${bins.map(n => `<i data-level="${Math.min(8,n)}" style="--dots:${Math.min(8,n)}"></i>`).join("")}</span>
      <span class="channel-open" aria-hidden="true">${icon("right",14)}</span></button>`;
  }).join("");
  return `<section class="monitor" aria-label="Session activity"><header class="monitor-head">
      <h2>Sessions <span class="section-count">${roster.length}</span></h2>${roster.length ? controls : ""}</header>
    ${roster.length ? `<div class="channels">${channels}</div>`
      : '<p class="monitor-empty">Sessions you launch or link in this folder will appear here.</p>'}
    ${roster.length > 6 ? `<div class="monitor-more">${actionLink("View all " + roster.length + " sessions", "choose-session")}</div>` : ""}
  </section>`;
}

function attention(s, needs) {
  if (!needs.length) {
    const elsewhere = attentionItems(s.data,Boolean(workspace(s)?.sample)).owner.filter(item=>item.project.id!==s.workspaceId).length;
    const status = elsewhere
      ? "<strong>This workspace is clear.</strong> " +
        (elsewhere === 1 ? "One request is waiting in another workspace." : elsewhere + " requests are waiting in other workspaces.")
      : "<strong>All caught up.</strong> No requests need your response in this workspace.";
    return `<section class="queue-clear" aria-label="Request status">${icon(elsewhere ? "inbox" : "check", 17)}
      <span>${status}</span>${actionLink("Open inbox", "nav", "inbox")}</section>`;
  }
  const ordered = [...needs].sort((a, b) =>
    Number(a.status === "sending") - Number(b.status === "sending") || a.createdAt - b.createdAt);
  const r = ordered[0], {session:agent,task} = approvalOrigin(s.data,r);
  const sending = r.status === "sending";
  const excerpt = String(r.detail || "").trim().split(/\r?\n/, 1)[0];
  const title = sending ? "Awaiting confirmation" : "Needs your review";
  return `<section class="attention-card" data-request-id="${esc(r.id)}" ${sending ? "" : "data-active"} aria-labelledby="attention-title">
    <div class="request-emblem" aria-hidden="true">${icon(sending ? "clock" : "prompt", 20)}</div>
    <div class="request-copy"><div class="request-state-line"><strong>${title}</strong><span class="state-space"></span>
      <time>${esc(ago(r.createdAt))}</time>${needs.length > 1 ? actionLink("All " + needs.length + " requests", "nav", "inbox") : ""}</div>
      <h2 id="attention-title">${esc(r.label)}</h2>
      <div class="request-origin">${btn(agent?.name || "Session", "session", {id: r.sessionId, cls: "origin-link"})}
        ${task ? '<span aria-hidden="true">/</span>' + btn(task.title, "task", {id: task.id, cls: "origin-link"}) : ""}</div>
      ${excerpt ? `<div class="request-excerpt">${icon("terminal", 13)}<code>${esc(excerpt)}</code></div>` : ""}
    </div>
    <button type="button" class="button attention-button" data-act="request" data-id="${esc(r.id)}" ${sending ? "" : 'data-beam="attention" data-active'}>
      <span>${sending ? "View request" : "Review request"}</span>${icon("arrow", 15)}${sending ? "" : '<i data-beam-bloom aria-hidden="true"></i>'}</button>
  </section>`;
}
const eventIcons = {question:"ask", reply:"corner", decision:"branch", result:"check", handoff:"corner", note:"chat", reference:"link"};
function activityRow(s, m) {
  const task = namedTask(s, m.taskId), recipient = namedSession(s, m.recipientId);
  const author = namedSession(s, m.sessionId)?.name || m.author;
  const kind = safe(m.kind, kinds, "note");
  return `<button class="activity-row" data-act="task" data-id="${esc(m.taskId)}" data-at="${esc(m.id)}">
    <span class="event-icon ${kind}" aria-hidden="true">${icon(eventIcons[kind], 17)}</span>
    <span class="activity-text"><span class="activity-title">${esc(task?.title)}</span>
      <span class="activity-summary">${esc(m.body)}</span></span>
    <span class="activity-route"><span class="sr-only">${esc(kinds[kind])} from </span>${esc(author)}${recipient
      ? ' <span class="address-arrow" aria-label="to">→</span> ' + esc(recipient.name) : ""}</span>
    <time>${esc(ago(m.createdAt))}</time>${icon("right", 12)}
  </button>`;
}

export function overview(s) {
  const w = workspace(s), cards = tasks(s), needs = currentRequests(s);
  const roster = alphabeticalSessions(s);
  const pending = attentionItems(s.data,Boolean(w?.sample));
  const questionsForPeople = [...pending.owner.filter(item=>item.kind==="input" || item.kind==="terminal"),...pending.external].filter(item=>item.project.id===s.workspaceId);
  const localQuestions = questionsForPeople.length ? '<div class="workspace-questions">'+questionsForPeople.map(attentionRow).join("")+'</div>' : "";
  const finalStages = new Set(projectStages(s.data,s.workspaceId).filter(row=>row.done).map(row=>row.stage));
  const open = cards.filter(task => !finalStages.has(task.stage)).length;
  const taskIds = new Set(cards.map(task => task.id));
  const recent = s.data.overviewWorkspace === s.workspaceId ? s.data.overviewMessages : s.data.messages;
  const allMessages = sortNew(recent.filter(m => taskIds.has(m.taskId)));
  const questions = s.feedFilter === "questions";
  const messages = (questions ? allMessages.filter(m => m.kind === "question") : allMessages).slice(0, 5);
  const counts = `<span class="overview-summary">${w?.sample ? 'Sample workspace<i></i>' : ''}${roster.length} ${w?.sample ? "recorded " : ""}${roster.length === 1 ? "session" : "sessions"}<i></i>${open} open ${open === 1 ? "task" : "tasks"}</span>`;
  const checkout = w?.sample ? "" : (w?.path || "");
  const guide = btn("Quick start","quick-start",{cls:"text-button guide-link",glyph:"guide"});
  const mainAction = w?.sample ? btn("Open your folder","new-workspace",{cls:"button top-new",glyph:"folder-plus"})
    : btn("New task","new-task",{cls:"button top-new",glyph:"plus"});
  const liveCount = roster.filter(p => ["working","ready","connected"].includes(p.status)).length;
  const doneCount = Math.max(0, cards.length - open);
  const waitCount = needs.length + questionsForPeople.length;
  const stageRows = projectStages(s.data, s.workspaceId);
  const stageCounts = stageRows.slice(0, 4).map(st => cards.filter(c => c.stage === st.stage).length);
  const maxStage = Math.max(1, ...stageCounts);
  const kpiBars = (stageCounts.length ? stageCounts : [0, 0, 0, 0]).map(n => `<i style="height:${Math.max(20, Math.round((n / maxStage) * 100))}%"></i>`).join("");
  const doneDots = cards.length ? Math.round((doneCount / cards.length) * 5) : 0;
  const kpiDots = Array.from({length: 5}, (_, i) => `<i${i < doneDots ? ' class="on"' : ""}></i>`).join("");
  const livePct = roster.length ? Math.round((liveCount / roster.length) * 100) : 0;
  const kpiStrip = `<section class="fernhill-strip" aria-label="Workspace metrics">
    <div class="fernhill-kpi"><span class="kpi-label">Open tasks</span><div class="kpi-row"><div class="kpi-val"><strong>${open}</strong><span class="kpi-pill neutral">${cards.length} total</span></div><span class="kpi-bars" aria-hidden="true">${kpiBars}</span></div></div>
    <div class="fernhill-kpi"><span class="kpi-label">Active sessions</span><div class="kpi-row"><div class="kpi-val"><strong>${roster.length}</strong><span class="kpi-pill mint">${liveCount} live</span></div><span class="kpi-ratio" aria-hidden="true"><i style="width:${livePct}%"></i></span></div></div>
    <div class="fernhill-kpi"><span class="kpi-label">Completed</span><div class="kpi-row"><div class="kpi-val"><strong>${doneCount}</strong><small class="kpi-sub">${cards.length ? Math.round((doneCount / cards.length) * 100) + "%" : "0%"}</small></div><span class="kpi-dots" aria-hidden="true">${kpiDots}</span></div></div>
    <div class="fernhill-kpi"><span class="kpi-label">Requests waiting</span><div class="kpi-row"><div class="kpi-val"><strong>${waitCount}</strong><small class="kpi-sub">${waitCount === 1 ? "1 item" : waitCount + " items"}</small></div><span class="kpi-chips" aria-hidden="true">${roster.slice(0,3).map((p,i)=>`<b data-chip="${i}">${esc((p.name||p.provider||"?").charAt(0).toUpperCase())}</b>`).join("")}</span></div></div>
  </section>`;
  const canInstallSkill = Boolean(w?.path && !w.sample && !w.folderless);
  return `<div class="overview">
    ${head(w?.name || "Workspace", counts + (checkout ? `<span class="checkout-path" title="${esc(checkout)}">${icon("folder", 13)} ${esc(checkout)}</span>` : ""),
      guide + (canInstallSkill ? btn("Install board skill","install-board-skill",{id:w.id,cls:"button",glyph:"terminal",title:"Install century-board SKILL.md into .agents/skills and .claude/skills"}) : "") + (w?.folderless ? btn("Attach folder","attach-project",{id:w.id,cls:"button",glyph:"folder"}) : "") + mainAction)}
    ${kpiStrip}
    <div class="workspace-activity">${needs.length ? attention(s, needs) : ""}${localQuestions}
      ${sharedTaskPanel(s, cards, roster, allMessages)}
      ${!needs.length && !questionsForPeople.some(item=>item.kind==="terminal" || item.row.target==="you") ? attention(s, needs) : ""}
      ${signalPanel(s, roster, allMessages)}</div>
    <section class="board-feed" aria-labelledby="feed-title">
      <header class="feed-head"><h2 id="feed-title">Recent posts</h2>
        <div class="feed-filters" role="group" aria-label="Filter board conversations">
          <button data-act="feed-filter" data-filter="all" aria-pressed="${!questions}">Latest</button>
          <button data-act="feed-filter" data-filter="questions" aria-pressed="${questions}">Questions</button>
        </div>${actionLink("Open board", "nav", "board")}</header>
      <div class="updates-list">${messages.length ? messages.map(m => activityRow(s, m)).join("")
        : noItems(questions ? "No questions yet" : "No conversations yet", "Open a task to post a question or a file reference.")}</div>
    </section></div>`;
}
export function inbox(s) {
  return attentionView(s);
}
export function board(s) {
  return collaborationBoard(s, {
    project: workspace(s), cards: sortNew(tasks(s)),
    workflow: projectStages(s.data,s.workspaceId), groups: taskGroups(s),
  });
}
export function sessionBoardRows(s, chosen) {
  const localTasks = new Map(tasks(s).map(task => [task.id, task]));
  const groups = taskGroups(s);
  const joined = [...localTasks.values()].filter(task =>
    groups.get(task.id).some(member => member.id === chosen.id));
  const joinedIds = new Set(joined.map(task => task.id));
  const hasInbox = s.inboxFor === chosen.id;
  const matches = s.data.messages.filter(message => {
    if (!localTasks.has(message.taskId)) return false;
    if (message.sessionId === chosen.id) return Boolean(message.recipientId);
    if (hasInbox) return false;
    return message.recipientId === chosen.id ||
      (!message.recipientId && joinedIds.has(message.taskId) && !message.replyTo);
  });
  const rows = new Map();
  for (const message of [...matches, ...(hasInbox ? s.inboxRows : [])]) {
    if (!localTasks.has(message.taskId)) continue;
    const key = message.id ?? JSON.stringify([message.taskId, message.createdAt, message.author, message.body]);
    rows.set(key, message);
  }
  const memberships = joined.map(task => {
    const count = groups.get(task.id).length;
    return `<button type="button" class="session-team-task" data-act="task" data-id="${esc(task.id)}">
      ${icon("card", 14)}<strong>${esc(task.title)}</strong><small>${count} ${count === 1 ? "participant" : "participants"}</small></button>`;
  }).join("");
  const messages = sortNew([...rows.values()]).slice(0, 8).map(message => {
    const recipient = namedSession(s, message.recipientId);
    const audience = recipient?.name || (message.replyTo ? "Task thread" : "Everyone on task");
    return `<button class="peer-post" data-act="task" data-id="${esc(message.taskId)}">
      <span class="peer-post-meta">${badge(message.kind)}<time>${esc(ago(message.createdAt))}</time></span>
      <strong>${esc(localTasks.get(message.taskId).title)}</strong><span class="peer-excerpt">${esc(message.body)}</span>
      <small>${esc(message.author)} ${icon("arrow",11)} ${esc(audience)}</small></button>`;
  }).join("");
  return (memberships ? `<div class="console-groups"><h2>${icon("board",16)}Task conversations</h2>${memberships}</div>` : "") +
    `<h2>${icon("chat",17)}Board messages</h2>${messages || '<p class="small-empty">No board messages for this session yet.</p>'}`;
}

export function sessionsPage(s) {
  const roster = sessions(s);
  const chosen = roster.find(session => session.id === s.sessionId);
  const w = workspace(s);
  if (!chosen) {
    return head("Sessions", esc(w?.name), addSession()) +
      '<section class="console-empty">' + noItems("No session selected",
        roster.length ? "Choose a session in this workspace." : "Start a session or link an existing terminal.") +
      (roster.length ? btn("Switch session", "choose-session", {cls:"button"}) : "") + '</section>';
  }
  const task = namedTask(s, chosen.taskId);
  const pending = requests(s).filter(request => request.sessionId === chosen.id && request.runId === chosen.runId);
  const attention = sessionAttention(attentionItems(s.data,Boolean(w?.sample)).owner);
  const managed = chosen.mode === "managed";
  const canStop = managed && !["stopped", "failed", "offline"].includes(chosen.status);
  const canSend = managed && ["ready", "review"].includes(chosen.status);
  const canLaunchTerm = Boolean(w?.path && !w.sample && !w.folderless);
  const isStopped = ["stopped", "failed", "offline"].includes(chosen.status);
  const canReopen = !chosen.roomPeer && canLaunchTerm && (chosen.mode === "linked" || isStopped);
  const stateName = statuses[chosen.status] || chosen.status;
  const switcher = roster.length > 1
    ? btn("Switch session", "choose-session", {cls:"button switch-session",tail:"chevrons"})
    : "";
  const taskLine = task ? `<button class="console-task" data-act="task" data-id="${esc(task.id)}" title="Current focus">
    ${icon("card",15)}<span>${esc(task.title)}</span>${icon("right",12)}</button>` : "";
  const inApp = isInApp(chosen);
  const live = inApp && (s.data.terminalTasks || []).includes("session:" + chosen.id);
  const unreadTag = live && chosen.terminalUnread ? ' <span class="wt-chip is-accent">New output</span>' : "";
  const attnCallout = live && chosen.terminalAttention
    ? `<div class="terminal-attention-note" role="status">${icon("alert", 14)}<span>Terminal may be waiting for input: <strong>${esc(chosen.terminalAttention)}</strong></span></div>`
    : "";
  const locator = inApp ? `<section class="session-runtime-card${chosen.terminalAttention ? " is-attention" : ""}" aria-label="In-app terminal runtime"><div class="linked-locator in-app-locator${chosen.terminalAttention ? " is-attention" : ""}">${icon("terminal")}
    <div><small>${live ? (chosen.status === "working" ? "Running in Century's terminal · actively working" : chosen.terminalAttention ? "Running in Century's terminal · waiting for input" : "Running in Century's terminal · on call for the board") : "Runs in Century's terminal · not running now"}${unreadTag}</small><strong>${esc(chosen.provider)} · ${esc(chosen.worktree || w?.path || "")}</strong>${attnCallout}</div>
    ${btn(live ? (chosen.terminalAttention ? "Review in terminal" : "Open terminal") : "Start terminal", "open-session-terminal", {cls: chosen.terminalAttention ? "button primary compact" : "button compact", id:chosen.id, glyph:"terminal"})}</div>${modelConfig(s, chosen, true, live)}</section>`
  : chosen.roomPeer ? `<section class="session-runtime-card"><div class="linked-locator">${icon("link")}<div><small>Shared team session</small><strong>${esc(roomDeviceLabel(chosen.roomPeer))}</strong></div></div></section>`
  : chosen.mode === "linked" ? `<section class="session-runtime-card" aria-label="Connected terminal"><div class="linked-locator">${icon(isStopped ? "alert" : "link")}
    <div><small>${isStopped ? "External terminal closed — click Reopen terminal or use In-App Terminal" : "Connected external terminal / IDE"}</small><strong>${esc(chosen.locator || "Location unavailable")}</strong></div>
    ${canReopen ? btn("Reopen terminal", "reopen-session", {cls:"button compact",id:chosen.id,glyph:"refresh"}) : ""}
    ${canLaunchTerm ? btn("In-App Terminal", "workspace-terminal", {cls:"button compact",id:w.id,glyph:"terminal"}) : ""}
    ${btn("Copy", "copy-locator", {cls:"button compact",id:chosen.id,glyph:"copy"})}</div>${modelConfig(s, chosen, false, false)}</section>` : "";
  const approvals = pending.map(r => `<div class="session-request">${icon("inbox",17)}
    <div><small>${r.status === "sending" ? "Awaiting confirmation" : "Needs your review"}</small>
    <strong>${esc(r.label)}</strong></div>${btn(r.status === "sending" ? "View" : "Review", "request", {
      cls:"button review-button", id:r.id, tail:"right",
    })}</div>`).join("");
  const boardMessages = `<aside class="console-board" id="session-board-messages" aria-label="Board messages for this session">${sessionBoardRows(s, chosen)}</aside>`;
  const composer = managed && !isStopped ? `<form class="composer live-composer" data-form="prompt"
    data-session="${esc(chosen.id)}" data-run="${esc(chosen.runId)}">
    <label class="sr-only" for="prompt">Message this run</label>
    <textarea id="prompt" name="text" rows="2" required maxlength="16000" data-draft="prompt-${esc(chosen.runId)}"
      placeholder="${canSend ? "Message this run…" : "This run is " + esc(stateName.toLowerCase()) + "."}"></textarea>
    <div class="compose-foot"><small>Ctrl + Enter to send</small>
    <button class="button primary compact" ${canSend ? "" : "disabled"}>${icon("send",14)}Send</button></div></form>`
    : managed && isStopped ? `<div class="stopped-composer-note"><span>This managed run is stopped. Click <strong>Restart run</strong> above to resume.</span></div>` : "";
  const utilButtons = [
    task ? btn("Copy agent brief", "copy-task-brief", {id: task.id, cls: "text-button console-util-btn", glyph: "copy", title: "Copy kickoff brief for " + chosen.name, attrs: 'data-session="'+esc(chosen.id)+'"'}) : "",
    canLaunchTerm ? btn("Install board skill", "install-board-skill", {id: w.id, cls: "text-button console-util-btn", glyph: "guide", title: "Install or update century-board SKILL.md in .agents/skills and .claude/skills"}) : "",
    chosen.roomPeer ? "" : btn("Board connection", "session-connection", {id: chosen.id, cls: "text-button console-util-btn", glyph: "link"}),
    chosen.mode !== "sample" ? btn("Rename", "rename-session", {id: chosen.id, cls: "text-button console-util-btn", glyph: "pencil", title: "Rename " + chosen.name}) : "",
  ].filter(Boolean).join("");
  const dangerButtons = [
    canStop ? btn("Stop run", "stop-session", {id:chosen.id,cls:"text-button console-util-btn",glyph:"stop"}) : "",
    chosen.mode !== "sample" ? btn("Delete", "delete-session", {id: chosen.id, cls: "text-button console-util-btn danger-text", glyph: "trash", title: "Delete " + chosen.name}) : "",
  ].filter(Boolean).join("");
  return `<div class="console-page">
    <header class="console-identity">
      <div class="console-id-top">
        <div class="console-portrait">${avatar(chosen.provider, "hero-terminal")}</div>
        <div class="console-heading"><div class="console-byline"><span>${esc(chosen.provider)} · ${esc(inApp ? "In Century" : modes[chosen.mode] || "Session")}${chosen.model ? " · " + esc(chosen.model) : ""}${chosen.effort ? " · " + esc(chosen.effort) : ""}</span>
          <i aria-hidden="true"></i>${statusPill(chosen.status,attention.get(chosen.id))}</div>
          <h1>${esc(chosen.name)}</h1>
          <div class="console-context">${taskLine}
            ${chosen.worktree
              ? `<span class="console-path console-branch" title="${esc(chosen.worktree)}">${icon("branch",14)}<span>${esc(chosen.branch)} · own worktree</span></span>`
              : `<span class="console-path" title="${esc(w?.path)}">${icon("folder",14)}<span>${esc(w?.path)}</span></span>`}</div>
        </div>
        <div class="console-actions">${switcher}
          ${canLaunchTerm ? btn("Group chat", "open-group-chat", {id: w.id, cls: "button compact", glyph: "chat", title: "Open shared team chat with all sessions in this workspace"}) : ""}
          ${canLaunchTerm && managed ? btn("In-App Terminal", "workspace-terminal", {id: w.id, cls: "button compact", glyph: "terminal"}) : ""}
          ${canReopen && managed ? btn("Restart run", "reopen-session", {id: chosen.id, cls: "button compact", glyph: "refresh"}) : ""}
          ${btn("New session", "new-session", {cls: "button compact", glyph: "plus", title: "Add another AI session to this workspace"})}
        </div>
      </div>
      ${utilButtons || dangerButtons ? `<div class="console-id-tools"><div class="console-util-group">${utilButtons}</div><div class="console-danger-group">${dangerButtons}</div></div>` : ""}
    </header>
    ${locator}${worktreePanel(s, chosen)}${approvals}
    <div class="console-work with-posts"><section class="transcript" aria-label="Session transcript">
      <header class="transcript-cap"><span>${icon("terminal",17)}Transcript</span>
        <small>${esc(chosen.status === "unknown" ? "Activity unknown" : ago(chosen.updatedAt))}</small></header>
      <div id="logs" class="log-list" data-scroll="log-${esc(chosen.id)}"></div>${composer}
    </section>${boardMessages}</div></div>`;
}
function formatLogBody(role, body) {
  const text = String(body || "");
  if (role === "user" && text.startsWith("Century task board delivered a")) {
    const match = text.match(/\{[^\n]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        if (parsed && typeof parsed.body === "string") {
          const sender = parsed.author || "Group Chat";
          const kind = parsed.kind || "message";
          return `<div class="log-board-delivery"><span class="log-delivery-tag">Group Chat · ${esc(sender)} (${esc(kind)})</span>${inlineMarkdown(parsed.body)}</div>`;
        }
      } catch {}
    }
  }
  return role === "agent" || role === "user" ? inlineMarkdown(text) : "<pre>" + esc(text) + "</pre>";
}

export function logRows(s) {
  if (s.logFor !== s.sessionId)
    return '<div class="empty compact-empty">Loading session activity…</div>';
  if (!s.logs.length)
    return '<div class="empty compact-empty">No activity recorded for this session.</div>';
  return s.logs.map(row => {
    const role = String(row.role || "system");
    const speaker = role === "agent" || role === "user";
    const read = row.seq != null ? btn(row.hasMore ? "Read full message" : "Read message","read-log",{
      cls:"text-button read-message", id:row.seq, glyph:"open",
    }) : "";
    return `<div class="log-row ${speaker ? "log-message" : "log-event"}">
      <span class="log-mark" aria-hidden="true">${icon(speaker ? (role === "user" ? "send" : "prompt") : "terminal", 14)}</span>
      <div class="log-entry"><div class="log-meta"><strong>${esc(role)}</strong><time>${esc(time(row.createdAt))}</time>${read}</div>
      ${formatLogBody(role, row.body)}
      ${row.hasMore ? btn("Continue reading","read-log",{cls:"text-button reading-continuation",id:row.seq,tail:"right"}) : ""}</div></div>`;
  }).join("");
}
function excerpt(body) {
  const text = String(body || "").replace(/\s+/g, " ").trim();
  return text.length > 120 ? text.slice(0, 117) + "…" : text;
}

export function draftKey(taskId, questionId) {
  return questionId ? "reply-" + JSON.stringify([taskId, questionId]) : "message-" + taskId;
}

function taskComposer(s, task, roster) {
  const question = s.replyTargets?.get(task.id);
  const chosen=s.composeTargets?.get(task.id);
  const direct=chosen&&roster.find(person=>person.id===chosen.id&&person.mode==="managed"&&person.runId&&
    !["offline","failed","stopped"].includes(person.status))&&
    (s.data.participants||[]).some(link=>link.taskId===task.id&&link.sessionId===chosen.id);
  const key = draftKey(task.id, question?.id);
  const replyBar = question ? `<div class="reply-target">${icon("corner", 14)}
    <div><strong>Replying to ${esc(question.author)}</strong><p>${esc(excerpt(question.body))}</p></div>
    ${btn("", "cancel-reply", {id:task.id,cls:"icon-button",glyph:"x",title:"Cancel reply"})}</div>` : "";
  const chevron = '<span class="conv-chev" aria-hidden="true">'+icon("down",10)+'</span>';
  const address = question ? "" : `<label class="conv-select" title="Message kind">${icon("chat",14)}<span class="sr-only">Message kind</span>
    <select name="kind" data-draft="kind-${esc(task.id)}">
    ${Object.entries(kinds).filter(([kind]) => !["handoff","reply"].includes(kind))
      .map(([kind,label])=>`<option value="${kind}">${label}</option>`).join("")}</select>${chevron}</label>
    <label class="recipient conv-select" title="Addressed to">${icon("people",14)}<span class="sr-only">Addressed session</span>
    <select name="recipientId" data-draft="to-${esc(task.id)}"><option value="">Everyone</option>
    ${roster.map(person=>`<option value="${esc(person.id)}">${esc(person.name + (person.roomPeer ? " · "+roomDeviceLabel(person.roomPeer) : ""))}</option>`).join("")}</select>${chevron}</label>`;
  const place = String(task.title || "");
  return `<form class="composer card-composer" data-form="message" data-task="${esc(task.id)}" data-reply="${esc(question?.id)}">
    ${replyBar}${question ? "" : `<div class="composer-target sr-only" aria-hidden="true"><span>Posting to</span><strong>${esc(task.title)}</strong></div>`}<label class="sr-only" for="message">${question ? "Reply to question" : "Post to task " + esc(task.title)}</label>
    <textarea id="message" name="body" rows="2" required maxlength="12000" data-draft="${esc(key)}"
      placeholder="${question ? "Write a reply…" : "Message " + esc(place) + " · @ people or files, $ skills, / commands"}"></textarea>
    <div class="compose-foot">${btn("","desk-files",{cls:"compose-attach",glyph:"link",title:"Attach a file or insert a reference"})}<span class="conv-vr" aria-hidden="true"></span>${address}
      ${btn(modelLabel(s,task.id),"model-picker",{cls:"compose-model",glyph:"terminal",title:"Choose a session, model and reasoning effort",tail:"down"})}
      ${btn("","composer-voice",{cls:"compose-attach",glyph:"mic",title:"Start voice dictation (Win+H on Windows, Fn×2 on macOS)"})}
      ${direct&&!question?'<label class="composer-delivery conv-select"><span class="sr-only">Delivery</span><select name="delivery" data-draft="delivery-'+esc(task.id)+'"><option value="board">Board post</option><option value="direct">Agent turn</option></select>'+chevron+'</label>':""}
      <button class="button primary compact">${icon("send",13)}${question ? "Post reply" : "Post"}</button></div></form>`;
}

// Card tab: goal, workflow track (or the latest exchange) and the Questions / Decisions / Results outline.
function cardContext(s, t, members, workflow) {
  const exchange = s.data.boardWorkspace===t.workspaceId && s.data.boardExchanges?.find(row=>row.taskId===t.id);
  const showingExchange = Boolean(exchange && s.deskFigure==="exchange");
  const controls = '<div class="figure-options">'+btn("Workflow","desk-figure",{id:"workflow",cls:"figure-option",attrs:'aria-pressed="'+!showingExchange+'"'})+
    (exchange ? btn("Exchange","desk-figure",{id:"exchange",cls:"figure-option",attrs:'aria-pressed="'+showingExchange+'"'}) : "")+'</div>';
  const track = '<ol class="desk-workflow">'+workflow.map(step=>'<li data-current="'+(step.stage===t.stage)+'"><i aria-hidden="true"></i><span>'+esc(step.label)+'</span></li>').join("")+'</ol>';
  const author = id=>namedSession(s,id)?.name;
  const body = showingExchange ? '<div class="figure-exchange"><small>'+esc(author(exchange.sessionId)||exchange.author)+' → '+esc(author(exchange.recipientId)||"Task group")+
    '</small><button type="button" data-act="jump-question" data-id="'+esc(exchange.questionId)+'">'+esc(exchange.question)+icon("right",13)+'</button></div>' :
    track+'<div id="workflow-outline" class="workflow-outline"></div>';
  const people = members.map(person=>person.name).join(" · ");
  return '<section class="desk-figure conv-card-context" aria-label="Task context"><h3>Task context</h3>'+
    '<p class="conv-card-people">'+esc(people||"No participants yet")+'</p>'+
    (t.goal ? '<p class="task-goal">'+esc(t.goal)+'</p>' : '')+
    '<div class="figure-paper">'+controls+body+'</div></section>';
}

export function workflowOutline(s,t) {
  if (s.threadFor !== t.id) return "";
  const groups = new Map([
    ["question", {label:"Questions", posts:[]}],
    ["decision", {label:"Decisions", posts:[]}],
    ["result", {label:"Results", posts:[]}]
  ]);
  for (const post of s.thread) groups.get(post.kind)?.posts.push(post);
  return [...groups].filter(([,group])=>group.posts.length).map(([kind,group])=>{
    const newest = group.posts.at(-1);
    const key = esc(t.id+"-"+kind);
    const list = group.posts.slice().reverse().map(post=>
      '<button type="button" data-act="jump-question" data-id="'+esc(post.id)+'"><span>'+esc(post.author)+'</span><strong>'+
      esc(excerpt(post.body))+'</strong>'+icon("arrow",13)+'</button>').join("");
    return '<details data-expand="workflow-'+key+'"><summary data-focus="workflow-'+key+'">'+icon(eventIcons[kind],14)+
      '<strong>'+group.label+'</strong><span class="outline-excerpt">'+esc(excerpt(newest.body))+'</span><small>'+group.posts.length+'</small>'+
      icon("right",12)+'</summary><div class="outline-posts">'+list+'</div></details>';
  }).join("");
}

// R4 conversation (design: COMPONENTS.md "View header", "Roster strip", "Pinned bar", "Message row",
// "Composer"; IA.md "Task conversation"). One view for Local task cards and joined Space #channels:
// a Space chat channel is bound to a local task (localSpaces.channels), so both open through openTask.
function spaceChannelOf(s, t) {
  const bound = (s.data.localSpaces?.channels || []).find(row => row.localTaskId === t.id && row.kind === "chat");
  if (!bound) return null;
  const detail = s.spaceDetail?.space?.id === bound.spaceId ? s.spaceDetail : null;
  const channel = (detail?.channels || []).find(row => row.id === bound.channelId);
  return {
    name: channel?.name || String(t.title || "").replace(/^#/, ""),
    topic: channel?.topic || "",
    brief: detail?.space?.pinnedBrief || "",
    space: detail?.space?.name || "",
  };
}
function rosterChip(s, person, active, liveTerminals) {
  const inApp = isInApp(person), native = isNative(person);
  const live = liveTerminals.has("session:" + person.id);
  const modeTag = person.roomPeer ? "Remote" : person.mode === "managed" ? "Auto" : inApp ? (live ? "On call" : "In Century") : native ? "Native" : "Tracked";
  const modeHint = person.roomPeer ? "Session on " + roomDeviceLabel(person.roomPeer) : person.mode === "managed"
    ? "Auto-delivered in Century"
    : inApp
      ? (live ? "Running in Century's terminal, on call for this card" : "Runs in Century's terminal — start it from the session page")
      : native
        ? "Native terminal connected to the board"
        : "External terminal — sync via century-board";
  const branchPill = person.branch ? '<span class="desk-roster-branch" title="Git worktree: '+esc(person.branch)+'">'+icon("branch",11)+esc(person.branch)+'</span>' : "";
  const unreadDot = person.terminalUnread && !person.terminalAttention ? '<span class="rail-unread-dot" title="Unread terminal output"></span>' : "";
  const tip = person.name + " · " + modeHint + (person.branch ? " · " + person.branch : "") + (person.terminalAttention ? " · " + person.terminalAttention : "");
  return '<button type="button" class="desk-roster-chip'+(person.terminalAttention ? ' has-attention' : '')+'" data-act="session" data-id="'+esc(person.id)+'" title="'+esc(tip)+'">'+
    avatar(person.provider,"tiny")+'<strong>'+esc(person.name)+unreadDot+'</strong>'+statusPill(person,active.get(person.id))+
    branchPill+'<small>'+esc(modeTag)+'</small></button>';
}
function typingLine(members) {
  const busy = members.filter(person => person.status === "working");
  if (!busy.length) return "";
  const names = busy.slice(0, 2).map(person => person.name).join(" and ") + (busy.length > 2 ? " and " + (busy.length - 2) + " more" : "");
  return '<div class="conv-typing" role="status">'+avatar(busy[0].provider,"tiny")+'<span>'+esc(names)+(busy.length > 1 ? " are" : " is")+' working…</span></div>';
}
export function drawer(s, t) {
  const roster = alphabeticalSessions(s), members = taskGroups(s).get(t.id) || [];
  const project = workspace(s), workflow = projectStages(s.data,t.workspaceId);
  const stageOptions = workflow.map(({stage,label}) => '<option value="'+esc(stage)+'" '+(stage===t.stage?"selected":"")+'>'+esc(label)+'</option>').join("");
  const {owner,external} = attentionItems(s.data,Boolean(project?.sample));
  const local = [...owner,...external].filter(item=>item.project.id===t.workspaceId && item.task?.id===t.id);
  const active = sessionAttention(owner);
  const canInstallSkill = Boolean(project?.path && !project.sample && !project.folderless);
  const canTerminal = Boolean(project?.path && !project.sample);
  const liveTerminals = new Set(s.data.terminalTasks || []);
  const channel = spaceChannelOf(s, t);
  const names = members.map(person => '<div class="person-row"><button class="person" data-act="session" data-id="'+esc(person.id)+'" title="Open '+esc(person.name)+'">'+
    avatar(person.provider,"tiny")+'<span><strong>'+esc(person.name)+'</strong>'+statusPill(person,active.get(person.id))+'</span></button>'+
    btn("Brief","copy-task-brief",{id:t.id,cls:"button compact person-brief",glyph:"copy",title:"Copy kickoff brief for "+person.name,attrs:'data-session="'+esc(person.id)+'"'})+'</div>').join("");
  const memberActions = '<div class="member-collab-actions">'+
    btn("Copy agent brief","copy-task-brief",{id:t.id,cls:"button compact",glyph:"copy",title:"Copy ready-to-paste brief & board commands for any AI agent"})+
    (canInstallSkill ? btn("Install board skill","install-board-skill",{id:project.id,cls:"button compact",glyph:"terminal",title:"Install century-board SKILL.md into .agents/skills and .claude/skills"}) : "")+
    '</div>';
  const tab=s.inspectorTab||"evidence", open=s.inspectorOpen!==false;
  const tabs=[["evidence","Files"],["steps","Steps"],["people","People"],["details","Card"]].map(([id,label])=>btn(label,"desk-tab",{id,cls:"desk-tab",attrs:'aria-pressed="'+(tab===id)+'"'})).join("");
  const tools = (project?.folderless && !project.sample ? btn("Attach folder","attach-project",{id:project.id,glyph:"folder"}) :
    canTerminal ? btn("Open terminal","task-terminal",{cls:"button primary",id:t.id,glyph:"terminal"}) : "")+
    btn("Copy agent brief","copy-task-brief",{id:t.id,glyph:"copy"})+
    (canInstallSkill ? btn("Install board skill","install-board-skill",{id:project.id,glyph:"guide"}) : "")+
    (members.length ? btn("Ask a participant","investigate",{id:t.id,glyph:"ask"}) : "")+
    btn("Continue with…","handoff",{id:t.id,glyph:"arrow"})+btn("Copy context","copy-context",{id:t.id,glyph:"copy"})+btn("Copy task ID","copy-task-id",{cls:"text-button",id:t.id});
  // View header: title, stage, topic, actions.
  const stageRow = workflow.find(row => row.stage === t.stage);
  const stageLabel = stageRow?.label || t.stage || "";
  const lead = channel ? icon("hash",16) : stageRing(stageTone(stageRow, t.stage), stageLabel);
  const topic = channel ? (channel.topic || t.goal || "") : (t.goal || (project?.sample ? "Sample workspace" : project?.name || ""));
  const briefHidden = s.briefHidden?.has?.(t.id);
  const brief = channel?.brief && !briefHidden ? '<div class="conv-brief" role="note">'+icon("pin",14)+'<p><strong>Space brief</strong> · '+esc(channel.brief)+'</p>'+
    btn("","conv-brief",{id:t.id,cls:"icon-button",glyph:"x",title:"Hide the pinned brief",attrs:'aria-label="Hide the pinned brief"'})+'</div>' : "";
  const header = '<header class="live-toolbar conv-head">'+
    '<h2 id="desk-title" tabindex="-1" class="conv-title">'+lead+'<span>'+esc(channel ? channel.name : t.title)+'</span></h2>'+
    (channel ? "" : '<span class="conv-stage" data-tone="'+esc(stageTone(stageRow, t.stage))+'">'+esc(stageLabel)+'</span>')+
    (topic ? '<span class="conv-topic" title="'+esc(topic)+'">'+esc(topic)+'</span>' : '<span class="conv-topic"></span>')+
    '<div class="conv-acts">'+
    (channel?.brief && briefHidden ? btn("","conv-brief",{id:t.id,cls:"icon-button conv-icon",glyph:"pin",title:"Show the pinned brief",attrs:'aria-label="Show the pinned brief"'}) : "")+
    (canTerminal && !project.folderless ? btn("Terminal","task-terminal",{id:t.id,cls:"desk-back",glyph:"terminal",title:"Open this card's terminal"}) : "")+
    btn("Copy agent brief","copy-task-brief",{id:t.id,cls:"desk-back",glyph:"copy",title:"Copy ready-to-paste brief & board commands for any AI agent"})+
    btn(s.deskReturn?"Back":"Task board","close-sheet",{cls:"desk-back",glyph:"corner",title:s.deskReturn?"Return to the previous view":"Open this project's task board"})+
    btn("","desk-inspector",{cls:"icon-button conv-icon desk-context-toggle"+(open?" is-on":""),glyph:"panel",title:open?"Hide details":"Show details",attrs:'aria-expanded="'+open+'" aria-label="'+(open?"Hide details":"Show details")+'"'})+
    btn("","desk-tab",{id:"details",cls:"icon-button conv-icon",glyph:"dots",title:"Card tools",attrs:'aria-label="Card tools"'})+
    '</div></header>';
  const rosterBar = '<div class="desk-roster-bar conv-roster" aria-label="Session delivery status"><span class="conv-roster-label">'+(channel ? "In this channel" : "On this card")+'</span>'+
    members.map(person => rosterChip(s, person, active, liveTerminals)).join("")+
    btn("Add","manage-members",{id:t.id,cls:"conv-roster-add",glyph:"plus",title:"Add or remove participants"})+'</div>';
  const requests = local.length ? '<section class="desk-requests"><h3>Waiting on a response <span class="count">'+local.length+'</span></h3>'+local.map(item=>btn(item.row.label,item.kind==="approval"?"request":item.kind==="terminal"?"open-session-terminal":"input",{id:item.row.id,cls:"desk-request",glyph:item.kind==="approval"?"prompt":item.kind==="terminal"?"terminal":"ask",tail:"right"})).join("")+'</section>' : "";
  return '<div class="live-desk conv'+(open?'':' inspector-folded')+'" data-place="'+(channel?"space":"local")+'"><section class="desk-reading" aria-label="Task conversation">'+
    header+rosterBar+brief+
    '<div class="sheet-scroll" data-scroll="task-'+esc(t.id)+'" data-follow="off" tabindex="-1" aria-label="Read task messages">'+
    '<div id="wb-current"'+(s.deskMode==="workbench"?'':' hidden')+'></div><div class="desk-document"'+(s.deskMode==="workbench"?' hidden':'')+'>'+
    '<h3 class="sr-only">Messages</h3><div id="thread"></div>'+typingLine(members)+'</div></div>'+
    taskComposer(s,t,roster)+
    '<div class="conv-foot"><div id="steps-capsule"></div><span class="conv-kbd"><kbd class="k-mac">⌘↵</kbd><kbd class="k-win">Ctrl Enter</kbd> to post</span><div id="composer-meter"></div></div></section>'+
    (open?divider("context"):"")+'<aside class="desk-inspector" aria-label="Task context"'+(open?'':' hidden')+'><nav class="desk-tabs" aria-label="Context panel">'+tabs+
    btn("","desk-inspector",{cls:"icon-button conv-close",glyph:"x",title:"Close details",attrs:'aria-label="Close details"'})+'</nav>'+
    '<div class="inspector-scroll" data-scroll="desk-context-'+esc(t.id)+'-'+tab+'" data-follow="off">'+
    '<section class="desk-evidence"'+(tab==="evidence"?'':' hidden')+'><div id="artifact-files"></div><div id="task-evidence"></div>'+requests+'</section>'+
    '<section class="task-steps"'+(tab==="steps"?'':' hidden')+'><h3>Task steps</h3><div id="task-steps"></div></section>'+
    '<section class="task-members" aria-label="Task participants"'+(tab==="people"?'':' hidden')+'><div class="members-heading"><h3>Participants</h3><span class="count">'+members.length+'</span>'+
    btn("Manage","manage-members",{id:t.id,cls:"text-button"})+'</div><div class="participants">'+(names||'<p class="muted">No sessions have joined this task.</p>')+'</div>'+memberActions+'</section>'+
    '<section class="desk-details"'+(tab==="details"?'':' hidden')+'><label class="stage-control"><span>Task stage</span><select data-change="move" data-task="'+esc(t.id)+'">'+stageOptions+'</select></label>'+
    cardContext(s,t,members,workflow)+
    '<div class="drawer-actions">'+tools+'</div></section></div></aside></div>';
}

export function taskEvidence(s, task) {
  if (s.threadFor !== task.id) return '<p>Loading evidence…</p>';
  const rows = s.thread.filter(post=>["reference","result","decision","handoff"].includes(post.kind)).slice().reverse();
  const mentioned=new Map();
  const filePattern=/[\w./-]+\.(?:html|css|json|md|rs|js|ts|py|tsx|jsx|png|webp|jpe?g|svg)\b/gi;
  for (const post of s.thread.slice().reverse()) {
    for (const file of String(post.body||"").match(filePattern)||[]) if (!mentioned.has(file)) mentioned.set(file,post);
  }
  const active=s.thread.find(post=>post.id===s.evidenceId)||rows[0]||mentioned.values().next().value;
  if (!active) return '<h3>Evidence</h3><p>File mentions, references and results from this task appear here.</p>';
  const files=[...new Set(String(active.body||"").match(filePattern)||[])].slice(0,4);
  const mentions = mentioned.size ? '<h3 class="evidence-list-title">Mentioned files <span>'+mentioned.size+'</span></h3>'+
    [...mentioned].map(([file,post])=>'<button class="mentioned-file" data-act="inspect-post" data-id="'+esc(post.id)+'" title="Preview the post mentioning '+esc(file)+'">'+
    '<small>'+esc(file.split(".").at(-1).toUpperCase())+'</small><span>'+esc(file)+'</span>'+icon("right",12)+'</button>').join("") : "";
  return '<div class="evidence-object"><small>'+icon(eventIcons[active.kind],15)+esc(kinds[active.kind]||"Post")+'</small><blockquote>'+esc(String(active.body||"").slice(0,320))+'</blockquote>'+
    (files.length?'<div class="evidence-files">'+files.map(name=>'<code>'+esc(name)+'</code>').join("")+'</div>':"")+
    '<footer>'+esc(active.author)+'</footer>'+btn("Go to message","jump-question",{id:active.id,cls:"text-button",tail:"arrow"})+'</div>'+
    mentions+(rows.length ? '<h3 class="evidence-list-title">Decisions &amp; results <span>'+rows.length+'</span></h3>' : '')+
    rows.map(post=>'<button type="button" class="evidence-entry" data-act="inspect-post" data-id="'+esc(post.id)+'" aria-pressed="'+(post.id===active.id)+'">'+
      icon(eventIcons[post.kind],15)+'<span><small>'+esc(kinds[post.kind])+' · '+esc(post.author)+'</small><strong>'+esc(excerpt(post.body)||kinds[post.kind])+'</strong></span></button>').join("");
}

function handoffRecord(message) {
  const context = typeof message.handoffContext === "string" ? message.handoffContext : "";
  if (!context) return "";
  const delivery = {pending:"Pending delivery",sent:"Sent to session",copied:"Prepared to copy",sample:"Sample handoff",failed:"Delivery failed"};
  const outcome = Object.hasOwn(delivery, message.handoffDelivery) ? delivery[message.handoffDelivery] : "Delivery unknown";
  return `<details class="handoff-record" data-expand="${esc(message.id)}"><summary data-focus="handoff-${esc(message.id)}">
    ${icon("right",13)}<strong>Handoff context</strong><span>${outcome}</span></summary><pre>${esc(context)}</pre></details>`;
}

function providerSubmission(message) {
  const values = [
    [message.queuedCount, "queued"],
    [message.deliveredCount, "submitted"],
    [message.uncertainCount, "unconfirmed"],
  ].filter(([count]) => Number.isInteger(count) && count > 0);
  return values.length ? `<small class="delivery-summary">Provider turns · ${values.map(([n,label])=>n+" "+label).join(" · ")}</small>` : "";
}

// Slack-style grouping: a post continues the previous one when the same author
// writes again within five minutes, without a reply quote or a new kind badge.
const GROUP_MS = 5 * 60 * 1000;
function dayLabel(ts) {
  const d = new Date(Number(ts)), today = new Date();
  const start = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(today) - start(d)) / 86400000);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric",
    ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}
const dayKey = ts => new Date(Number(ts)).toDateString();
const authorKey = m => m.sessionId || "human:" + (m.author || "");
function chatAvatar(from, message, me = "") {
  if (from) return '<span class="chat-avatar is-provider" aria-hidden="true">' + avatar(from.provider, "chat-logo") + "</span>";
  const name = String(message.author || "?");
  // A post with a session that no longer exists came from a deleted session.
  const gone = message.sessionId ? " is-deleted" : "";
  const parts = (!message.sessionId && name === "You" && me ? me : name).trim().split(/\s+/).filter(Boolean);
  const mark = parts.length > 1 ? parts[0].charAt(0) + parts[1].charAt(0) : (parts[0] || "?").charAt(0);
  return '<span class="human-initial chat-avatar' + gone + '" aria-hidden="true">' + esc(mark.toUpperCase()) + "</span>";
}
// Outcome badge (Result / Question / Decision / Reference / Handoff) with its glyph.
function outcomeBadge(kind) {
  const known = safe(kind, kinds, "note");
  return '<span class="outcome" data-outcome="' + known + '">' + icon(eventIcons[known] || "chat", 12) + esc(kinds[kind] || kind) + "</span>";
}
// Files named in a result, decision, reference or handoff become chips that open the Files tab on that post.
const FILE_PATTERN = /[\w./-]+\.(?:html|css|json|md|rs|js|ts|py|tsx|jsx|png|webp|jpe?g|svg|toml|yml|yaml)\b/gi;
function fileChips(message, body) {
  if (!["result","decision","reference","handoff"].includes(message.kind) || !message.id) return "";
  const files = [...new Set(String(body || "").match(FILE_PATTERN) || [])].slice(0, 3);
  return files.length ? '<div class="conv-files">' + files.map(name => '<button type="button" class="conv-file" data-act="open-post-files" data-id="' + esc(message.id) +
    '" title="Show ' + esc(name) + ' in Files">' + icon("file", 14) + '<span>' + esc(name) + '</span></button>').join("") + '</div>' : "";
}
// Extract @mentioned sessions from plain post text using longest-first word-boundary matching,
// ignoring e-mail addresses and code spans so "@Claude 2" never falsely matches "@Claude".
// Two computers may each have a session named Codex. Keep their textual
// mentions distinct so a saved draft resolves to the same participant.
export function mentionRoster(roster) {
  return roster.map(person => {
    if (!person.roomPeer || !roster.some(p=>p.id!==person.id && p.name===person.name)) return person;
    const alias = person.name + " · " + person.roomPeer.device;
    const sameAlias = roster.some(p => p.id !== person.id &&
      (p.name === alias || (p.name === person.name && p.roomPeer?.device === person.roomPeer.device)));
    return {...person, name:sameAlias ? alias+" · "+person.id : alias};
  });
}

export function mentionedSessions(body, list = []) {
  const text = String(body || "");
  const people = mentionRoster((list || []).filter(x => x && x.name)).sort((a, b) => b.name.length - a.name.length);
  if (!text || !people.length) return [];
  const stripped = text.replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");
  const quote = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const byName = new Map(people.map(p => [p.name, p]));
  const re = new RegExp("(^|[^\\w@])@(" + people.map(p => quote(p.name)).join("|") + ")(?![\\w])", "g");
  const seen = new Set(), found = [];
  let match;
  while ((match = re.exec(stripped))) {
    const person = byName.get(match[2]);
    if (person && !seen.has(person.id)) {
      seen.add(person.id);
      found.push(person);
    }
  }
  return found;
}
// Turn @Name in rendered post HTML into mention chips. Only text outside tags,
// code and pre blocks changes. Session chips open the session (and its menu).
function mentionPattern(s, t) {
  const people = mentionRoster(s.data.sessions.filter(x => x.workspaceId === t.workspaceId && x.name))
    .map(x => ({name: x.name, id: x.id}));
  const me = [...new Set(["You", s.settings?.userName].filter(Boolean))].map(name => ({name, me: true}));
  const all = [...people, ...me].sort((a, b) => b.name.length - a.name.length);
  if (!all.length) return null;
  const quote = text => esc(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const byName = new Map(all.map(p => [esc(p.name), p]));
  return {re: new RegExp("(^|[^\\w@])@(" + all.map(p => quote(p.name)).join("|") + ")(?![\\w])", "g"), byName};
}
function mentionize(html, pattern) {
  if (!pattern) return {html, me: false};
  let me = false;
  const out = html.split(/(<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>|<[^>]+>)/).map((part, i) => {
    if (i % 2) return part;
    return part.replace(pattern.re, (all, lead, name) => {
      const who = pattern.byName.get(name);
      if (!who) return all;
      if (who.me) { me = true; return lead + '<span class="mention is-me">@' + name + "</span>"; }
      return lead + '<button type="button" class="mention" data-act="session" data-id="' + esc(who.id) + '" title="Open ' + name + '">@' + name + "</button>";
    });
  }).join("");
  return {html: out, me};
}
// Who will actually receive an owner's post, from each recipient's kind of session.
function deliveryLine(s, t, message) {
  const targets = message.recipientId
    ? [namedSession(s, message.recipientId)].filter(Boolean)
    : (s.data.participants || []).filter(p => p.taskId === t.id).map(p => namedSession(s, p.sessionId)).filter(Boolean);
  if (!targets.length) return "";
  const live = new Set(s.data.terminalTasks || []);
  const wakes = ["question", "reply"].includes(message.kind) || Boolean(message.recipientId && message.kind !== "note");
  const state = person => {
    if (person.roomPeer) return ["shared with " + roomDeviceLabel(person.roomPeer), "maybe"];
    if (person.mode === "managed") return wakes ? ["gets a turn", "ok"] : ["inbox only (note)", "warn"];
    if (isInApp(person)) return live.has("session:" + person.id) ? ["on call", "ok"] : ["terminal not running", "warn"];
    if (isNative(person)) return ["own terminal · answers if on call", "maybe"];
    return ["tracked · not run by Century", "warn"];
  };
  return '<div class="delivery-line" aria-label="Delivery">' + targets.map(person => {
    const [label, tone] = state(person);
    return '<span data-tone="' + tone + '"><strong>' + esc(person.name) + "</strong> " + esc(label) + "</span>";
  }).join("") + "</div>";
}
export function threadRows(s, t) {
  if (s.threadFor !== t.id) return '<div class="empty compact-empty">Loading conversation…</div>';
  if (!s.thread.length) return noItems("Start the conversation", "Ask a question or share a file with the participants.");
  const questions = new Map(s.thread.filter(m => m.kind === "question").map(m => [m.id,m]));
  const mentions = mentionPattern(s, t);
  const lastOwnerPost = [...s.thread].reverse().find(m => !m.sessionId && !m.inputTarget)?.id;
  let previous = null;
  return s.thread.map(message => {
    const from = namedSession(s, message.sessionId), to = namedSession(s, message.recipientId);
    const parent = questions.get(message.replyTo);
    const audience = message.inputTarget ? (message.inputTarget === "you" ? "You" : message.inputTarget) :
      to?.name || (message.replyTo ? parent?.author || "Task thread" : "Everyone on task");
    const quote = parent ? `<button class="reply-quote" data-act="jump-question" data-id="${esc(parent.id)}" title="${esc(excerpt(parent.body))}">
      ${icon("corner",12)}<span><strong>Reply to ${esc(parent.author)}</strong><small>${esc(excerpt(parent.body))}</small></span></button>`
      : message.replyTo ? '<small class="reply-origin">'+icon("corner",12)+'Reply to an earlier question</small>' : "";
    const raw = String(message.body || ""), duplicate = String(message.handoffContext || "").trimEnd();
    const body = duplicate && raw.trimEnd().endsWith(duplicate) ? raw.trimEnd().slice(0,-duplicate.length).trimEnd() : raw;
    const waiting = message.inputTarget === "you" && Boolean(message.inputId) && !message.inputAnswerId;
    const reply = message.inputAnswerId ? '<span class="to-name">Response recorded</span>' : message.kind === "question" && message.id ? btn("Reply", "reply-question", {
      id:message.id, cls:"text-button", glyph:"corner", title:"Reply to "+String(message.author || "the question"),
      attrs:'aria-label="Reply to '+esc(message.author)+' about '+esc(excerpt(message.body))+'"',
    }) + (waiting ? '<span class="conv-waiting">Waiting on you' + (ago(message.createdAt) ? " · " + esc(ago(message.createdAt)) : "") + '</span>' : "") : "";
    const newDay = !previous || dayKey(previous.createdAt) !== dayKey(message.createdAt);
    const plain = message.kind === "note" || message.kind === "reply";
    const continued = !newDay && previous && authorKey(previous) === authorKey(message) &&
      Number(message.createdAt) - Number(previous.createdAt) < GROUP_MS && !message.replyTo && plain &&
      (previous.recipientId || "") === (message.recipientId || "");
    previous = message;
    const directed = audience !== "Everyone on task";
    const stamp = new Date(Number(message.createdAt)).toLocaleString();
    const actions = reply + providerSubmission(message);
    const rendered = body ? mentionize(inlineMarkdown(body), mentions) : {html: "", me: false};
    const divider = newDay ? `<div class="chat-day" role="separator" aria-label="${esc(dayLabel(message.createdAt))}"><span>${esc(dayLabel(message.createdAt))}</span></div>` : "";
    return divider + `<article class="message chat-message${continued ? " is-continued" : ""}${from || message.sessionId ? "" : " is-human"}" data-kind="${esc(message.kind)}"${rendered.me && from ? ' data-mentions-me="true"' : ""}${waiting ? ' data-waiting="true"' : ""} data-message="${esc(message.id)}" tabindex="-1">
      <div class="chat-gutter">${continued ? `<time class="chat-hover-time" title="${esc(stamp)}">${esc(time(message.createdAt))}</time>` : chatAvatar(from, message, s.settings?.userName)}</div>
      <div class="chat-main">
        ${quote}<div class="message-meta chat-head"${continued ? " hidden" : ""}><strong>${esc(message.author)}</strong>${from ? `<span class="chat-app">${esc(from.provider)}</span>` : message.sessionId ? '<span class="chat-app is-deleted" title="This session was deleted">Deleted</span>' : ""}${from?.roomPeer ? `<span class="chat-device" title="${esc(roomDeviceLabel(from.roomPeer))}">${esc(from.roomPeer.device)}</span>` : ""}
          <time title="${esc(stamp)}">${esc(time(message.createdAt))}</time>${plain ? "" : outcomeBadge(message.kind)}${directed ? `<span class="to-name">${icon("arrow",12)}${esc(audience)}</span>` : ""}</div>
        ${rendered.html}${fileChips(message, body)}${handoffRecord(message)}${message.id === lastOwnerPost ? deliveryLine(s, t, message) : ""}
        ${actions ? `<div class="thread-actions">${actions}</div>` : ""}
      </div>
      <div class="chat-tools" role="toolbar" aria-label="Message actions">${body ? btn("", "read-post", {id:message.id, cls:"icon-button read-message", glyph:"open", title:"Read message", attrs:'aria-label="Read message"'}) : ""}</div></article>`;
  }).join("");
}
export function startupError(error) {
  return (
    '<div class="start-error">' +
    icon("terminal", 27) +
    "<h1>Century desktop</h1><p>" +
    esc(error) +
    "</p>" +
    btn("Try again", "retry", { cls: "button" }) +
    "</div>"
  );
}
