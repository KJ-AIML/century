import { cardChips } from "./card-page.js";
import { allBoards, allCards, boardPlace, hasTaskboard, placeChips } from "./all-boards.js";
import { channelStrip } from "./agent-lists.js";
import { word, wordHint } from "./words.js";
import { agentPages } from "./local-pages.js";
import { activeRelay, relayBanner } from "./space-relay.js";
import { collaborationBoard } from "./board.js";
import { divider, modelLabel } from "./workbench.js";
import { rightPanel } from "./right-panel.js";
import { inlineMarkdown } from "./reader.js";
import { newDivider } from "./unread.js";
import { namedRow, namedHere } from "./named-marks.js";
import { channelThread, messageTools, pinnedLine, editedMark, tombstone, pinnedBar, headButton, linkifyMessageLinks } from "./channels.js";
import {
  icon,
  esc,
  approvalOrigin,
  projectStages,
  statuses,
  AGENT_STATES,
  kinds,
  modes,
  sessionMark,
  sessionSignal,
  statusWords,
  statusPill,
  roomDeviceLabel,
  stageName,
  ago,
  time,
  btn,
  noItems,
  stageTone,
  stageWord,
} from "./visuals.js";
import { L, LF, T, chatTh, channelTopic, personName } from "./chat-th.js";
import { backendText } from "./backend-th.js";
import * as sk from "./skeleton.js";
import { attachmentsHtml } from "./chat-images.js";
import { fullNotice } from "./channel-files.js";
import { pausedBar } from "./paused.js";
import { spaceBrief } from "./space-admin.js";
import { home } from "./home.js";
import { needsView } from "./needs.js";
import { foldedPost, stripMarker, requestCard, requestFromPost, threadOutcomes, waitingAgents, waitingLine } from "./requests.js";
import { checkpointCard, checkpointFromPost, stripCheckpoint } from "./checkpoints.js";
import { chipsFor, chipsHtml } from "./option-chips.js";
import { heldWrap, hopNotice, isTurnMarker, ownerLine, pickChip, routedTargets } from "./turns.js";
import { locatedFilesHtml } from "./located-files.js";
import { sideRow, sideLabel, sideIconButton, stageRing, presenceOf, withPresence } from "./sidebar.js";
import { terminalOverview } from "./task-terminal.js";
import { agentProfileCard, roleBadge, roleOf } from "./agent-profile.js";
import { saveTemplateButton } from "./agent-library.js";
import { contextCard, contextMeter } from "./context-care.js";
import { failureCard } from "./failures.js";
import { swapCard, swappable } from "./swap.js";
import { memoryFromPost, memoryTool, openNotes } from "./memory.js";
import { attentionItems, isGlobal, realProjects, sessionAttention } from "./portfolio.js";
import { agentFace, personMark } from "./faces.js";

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

const namedSession = (s, id) => s.data.sessions.find((x) => x.id === id);
/** Providers whose CLI takes a model and effort at launch (Codex only in a terminal). */
export const TUNABLE = ["Claude", "Grok", "Agy", "Codex"];
/** <option>s for a model or effort select: "Provider default" first, then the provider's list. */
export function tuningOptions(rows, selected) {
  return '<option value="">' + T("Provider default", "ค่าเริ่มต้นของผู้ให้บริการ") + '</option>' + (rows || []).map(row => {
    const id = typeof row === "string" ? row : row.id, label = typeof row === "string" ? row : row.label || row.id;
    return '<option value="' + esc(id) + '"' + (id === selected ? " selected" : "") + ">" + esc(label) + "</option>";
  }).join("");
}
function modelConfig(s, session, inApp, live) {
  if (!TUNABLE.includes(session.provider)) return "";
  const catalog = s.modelCatalog?.[session.provider];
  const runsHere = inApp || isNative(session);
  if (!runsHere) return "";
  // K-12: the Model and Effort labels stay; their selects are field-shaped blocks.
  if (!catalog) return sk.region(T("Loading " + session.provider + " models…", `กำลังโหลดโมเดลของ ${session.provider}…`),
    '<div class="model-config sk-model-config"><label><span>' + T("Model", "โมเดล") + '</span>' + sk.row("100%") + '</label><label><span>' + T("Effort", "ระดับการคิด") + '</span>' + sk.row("100%") + "</label></div>",
    { extra: "sk-model-region", tone: "surface" });
  if (catalog.error) return '<div class="model-config is-loading">' + icon("alert", 14) + "<span>" + esc(backendText(catalog.error)) + "</span>" +
    btn(T("Retry", "ลองอีกครั้ง"), "retry-models", {id: session.provider, cls: "text-button", glyph: "refresh"}) + "</div>";
  const restart = inApp && live;
  return '<form class="model-config" data-form="session-model" data-id="' + esc(session.id) + '" data-restart="' + restart + '">' +
    '<label><span>' + T("Model", "โมเดล") + '</span><select name="model">' + tuningOptions(catalog.models, session.model || "") + "</select></label>" +
    '<label><span>' + T("Effort", "ระดับการคิด") + '</span><select name="effort">' + tuningOptions(catalog.efforts, session.effort || "") + "</select></label>" +
    '<button class="button compact' + (restart ? " primary" : "") + '">' + (restart ? T("Apply &amp; restart", "ใช้และเริ่มใหม่") : T("Save for next start", "บันทึกไว้ใช้ครั้งหน้า")) + "</button>" +
    '<small>' + (restart
      ? T("Restarts this agent on the new model. Its card and board history stay; its own conversation starts fresh.", "เริ่มเอเจนต์ใหม่ด้วยโมเดลนี้ การ์ดและประวัติบนบอร์ดยังอยู่ แต่บทสนทนาของเอเจนต์จะเริ่มใหม่")
      : inApp ? T("Used the next time its terminal starts.", "จะใช้เมื่อเริ่มเทอร์มินัลครั้งหน้า") : T("Used the next time you reopen its terminal.", "จะใช้เมื่อคุณเปิดเทอร์มินัลอีกครั้ง")) + "</small></form>";
}

export function effectiveSessionSignal(session, item) {
  if (item) return sessionSignal(session, item);
  if (session.terminalAttention) {
    return { state: "needsYou", label: T("Terminal needs input", "เทอร์มินัลรอคุณตอบ") };
  }
  return sessionSignal(session, null);
}

function worktreePanel(s, chosen) {
  if (!chosen.worktree) return "";
  const info = s.worktreeStatus?.[chosen.id];
  const branch = chosen.branch || "worktree";
  if (!info) {
    return `<section class="worktree-panel is-loading" aria-label="${T("Session git worktree", "git worktree ของเซสชัน")}">
      <div class="wt-head">${icon("branch", 15)}<strong>${esc(branch)}</strong><small>${T("Checking worktree status…", "กำลังตรวจสถานะ worktree…")}</small></div>
      <div class="wt-actions">${btn(T("View Diff", "ดู diff"), "worktree-diff", {id: chosen.id, cls: "button compact", glyph: "open"})}
      ${btn(T("Refresh", "รีเฟรช"), "worktree-refresh", {id: chosen.id, cls: "text-button", glyph: "refresh"})}</div></section>`;
  }
  if (info.error) {
    return `<section class="worktree-panel is-error" aria-label="${T("Session git worktree", "git worktree ของเซสชัน")}">
      <div class="wt-head">${icon("alert", 15)}<strong>${esc(branch)}</strong><small>${esc(backendText(info.error))}</small></div>
      <div class="wt-actions">${btn(T("Retry", "ลองอีกครั้ง"), "worktree-refresh", {id: chosen.id, cls: "button compact", glyph: "refresh"})}
      ${btn(T("Remove worktree", "นำ worktree ออก"), "worktree-remove-dialog", {id: chosen.id, cls: "text-button danger-text", glyph: "trash"})}</div></section>`;
  }
  const base = info.baseBranch || "main";
  const chips = [];
  if (!info.exists) {
    chips.push('<span class="wt-chip is-danger">' + T("Missing on disk", "ไม่พบบนดิสก์") + '</span>');
  } else {
    if (info.ahead > 0) chips.push(`<span class="wt-chip is-ok">+${info.ahead} ${info.ahead === 1 || chatTh() ? "commit" : "commits"}</span>`);
    if (info.behind > 0) chips.push(`<span class="wt-chip">${T(info.behind + " behind", "ตามหลัง " + info.behind)}</span>`);
    if (info.dirtyCount > 0) chips.push(`<span class="wt-chip is-warn">${T(info.dirtyCount + " uncommitted", "ยังไม่ commit " + info.dirtyCount)}</span>`);
    if (info.ahead === 0 && info.dirtyCount === 0) chips.push('<span class="wt-chip">' + T("Up to date", "เป็นปัจจุบันแล้ว") + '</span>');
  }
  const filesPreview = (info.changedFiles || []).slice(0, 5)
    .map(f => `<span class="wt-file" data-status="${esc(String(f.status || "").charAt(0).toUpperCase())}"><b>${esc(f.status)}</b><span>${esc(f.path)}</span></span>`).join("");
  const extraFiles = (info.changedFiles || []).length > 5
    ? `<span class="wt-file-more">${T(`+${info.changedFiles.length - 5} more`, `และอีก ${info.changedFiles.length - 5} ไฟล์`)}</span>` : "";
  const mergeTitle = info.canMerge ? T(`Merge ${branch} into ${base}`, `รวม ${branch} เข้า ${base}`) : (backendText(info.mergeBlocker) || T("Cannot merge right now", "ตอนนี้ยังรวมไม่ได้"));
  return `<section class="worktree-panel" aria-label="${T("Session git worktree", "git worktree ของเซสชัน")}" data-exists="${Boolean(info.exists)}">
    <div class="wt-top">
      <div class="wt-head">${icon("branch", 15)}<strong>${esc(branch)}</strong><span class="wt-arrow">${icon("arrow", 12)}${esc(base)}</span>
        <span class="wt-chips">${chips.join("")}</span></div>
      <div class="wt-actions">
        ${btn("", "worktree-refresh", {id: chosen.id, cls: "icon-button", glyph: "refresh", title: T("Refresh git status", "รีเฟรชสถานะ git"), attrs: `aria-label="${T("Refresh worktree status", "รีเฟรชสถานะ worktree")}"`})}
        ${info.exists ? btn(T("View Diff", "ดู diff"), "worktree-diff", {id: chosen.id, cls: "button compact", glyph: "open"}) : ""}
        ${info.exists && info.dirtyCount > 0 ? btn(T("Commit changes…", "commit การเปลี่ยนแปลง…"), "worktree-commit-dialog", {id: chosen.id, cls: "button wt-commit-btn compact", glyph: "check", title: T("Stage and commit uncommitted files on ", "เพิ่มและ commit ไฟล์ที่ยังไม่ commit บน ") + branch}) : ""}
        ${info.exists ? btn(T("Merge into ", "รวมเข้า ") + base, "worktree-merge-dialog", {
          id: chosen.id, cls: "button wt-merge-btn compact", glyph: "check", title: mergeTitle,
          attrs: info.canMerge ? "" : "disabled",
        }) : ""}
        ${btn(T("Remove", "นำออก"), "worktree-remove-dialog", {id: chosen.id, cls: "text-button danger-text", glyph: "trash", title: T("Remove this git worktree and branch", "นำ git worktree และ branch นี้ออก")})}
      </div>
    </div>
    ${info.stat || filesPreview ? `<div class="wt-files">${info.stat ? `<small class="wt-stat">${esc(info.stat)}</small>` : ""}${filesPreview}${extraFiles}</div>` : ""}
    ${!info.canMerge && info.mergeBlocker && info.exists && (info.ahead > 0 || info.dirtyCount > 0)
      ? `<p class="wt-note">${esc(backendText(info.mergeBlocker))}</p>` : ""}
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
export function sortNew(list) {
  return [...list].sort(
    (a, b) =>
      (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0) || (b.seq || 0) - (a.seq || 0),
  );
}

/**
 * TASKS in the sidebar: `shown` holds the cards that wait for the owner, are in progress or in
 * review, and the open card (even a finished one); `more` the other open cards ("Show N more").
 * Finished cards are on the Board only. Both keep the order of `cards`.
 */
export function sideTasks(cards, { toneOf, needs = () => false, current = "" }) {
  const shown = [], more = [];
  for (const card of cards) {
    const tone = toneOf(card);
    if (needs(card) || card.id === current || tone === "in_progress" || tone === "review") shown.push(card);
    else if (tone !== "done") more.push(card);
  }
  return { shown, more };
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
    sessions: [T("Sessions", "เซสชัน"), "people"],
    terminal: ["Terminal", "terminal"],
    settings: ["Settings", "settings"],
    examples: ["Examples", "guide"],
    memory: ["Project memory", "bookmark"],
    night: ["Night shift", "moon"],
    quotas: ["Quotas","clock"], costs: ["Costs","list"], tokens: ["Tokens","waves"], bycard: [T("By card","ต่อการ์ด"),"board"],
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
  }).join("") + (participants.length > 3 ? btn("+"+(participants.length-3),"desk-tab",{id:"people",cls:"presence-more",title:T("See all agents", "ดูเอเจนต์ทั้งหมด")}) : "");

  // Header: place name opens today's project menu (switch, New project, Open workspace); the
  // trailing buttons are All projects and New session (.rail-tools .rail-start, Ctrl N).
  const placeName = global ? T("All projects", "ทุกโปรเจกต์") : w?.name || T("No workspace open", "ยังไม่ได้เปิดโปรเจกต์");
  const placeSub = global ? T(real.length + (real.length === 1 ? " project" : " projects"), real.length + " โปรเจกต์") : !w ? T("Open or create a project", "เปิดหรือสร้างโปรเจกต์") : "";
  const header = '<div class="sb-head">' +
    '<button type="button" class="sb-place" data-act="workspace-menu" aria-label="' + T("Switch project", "สลับโปรเจกต์") + '" title="' + T("Switch project", "สลับโปรเจกต์") + '">' +
      '<span class="sb-place-name">' + esc(placeName) + '</span>' + icon("down", 13) + '</button>' +
    '<span class="rail-tools">' +
      '<button type="button" class="sb-icon-btn' + (s.view === "projects" ? " is-on" : "") + '" data-act="nav" data-view="projects" title="' + T("All projects", "ทุกโปรเจกต์") + '" aria-label="' + T("All projects", "ทุกโปรเจกต์") + '"' + (s.view === "projects" ? ' aria-current="page"' : "") + '>' + icon("stack", 15) + '</button>' +
      '<button type="button" class="sb-icon-btn rail-start" data-act="new-session" title="' + T("New session", "เซสชันใหม่") + ' · Ctrl N" aria-label="' + T("New session", "เซสชันใหม่") + '">' + icon("plus", 16) + '</button>' +
    '</span></div>';
  // Batch 1 S3: every project is listed under PROJECTS (#rail-projects, project-folders.js).
  const pathRow = global ? ""
    : !w ? '<div class="sb-path is-empty"><span>' + esc(placeSub) + '</span></div>'
    : w.sample ? '<div class="sb-path" title="' + T("Sample workspace", "โปรเจกต์ตัวอย่าง") + '">' + icon("folder", 14) + '<span>' + T("Sample workspace", "โปรเจกต์ตัวอย่าง") + '</span></div>'
    : w.folderless ? '<div class="sb-path">' + icon("folder", 14) + '<span>' + T("No folder attached", "ยังไม่ได้แนบโฟลเดอร์") + '</span>' +
        btn(T("Attach", "แนบ"), "attach-project", {id:w.id, cls:"sb-path-action", title:T("Attach a folder to this project", "แนบโฟลเดอร์กับโปรเจกต์นี้")}) + '</div>'
    : '<div class="sb-path" title="' + esc(w.path || w.name) + '">' + icon("folder", 14) + '<span class="mono">' + esc(w.path || T("Local workspace", "โปรเจกต์ในเครื่อง")) + '</span></div>';

  const term = terminalOverview();
  const termOk = Boolean(w?.path && !w.sample && !w.folderless);
  const termTip = term.count ? T(term.count === 1 ? "1 terminal open" : term.count + " terminals open", `เปิดเทอร์มินัลอยู่ ${term.count}`) + (term.signal === "attention" ? T(" · needs input", " · รอคุณตอบ") : term.signal === "unread" ? T(" · new output", " · มีข้อความใหม่") : term.signal === "working" ? T(" · working", " · กำลังทำงาน") : "")
    : termOk ? T("Open a terminal in this workspace", "เปิดเทอร์มินัลในโปรเจกต์นี้") : T("Attach a folder to open a terminal", "แนบโฟลเดอร์ก่อนเพื่อเปิดเทอร์มินัล");
  const homeOn = s.view === "overview" || (s.view === "desk" && !s.taskId);
  const insightsOn = ["quotas","costs","tokens","bycard"].includes(s.view);
  const navRows = [
    !global && {view:"overview", label:crumbWord("Home"), glyph:"home", current:homeOn},
    global && {view:"projects", label:crumbWord("Projects"), glyph:"stack", current:s.view === "projects"},
    {view:"inbox", label:crumbWord("Needs you"), glyph:"inbox", current:s.view === "inbox", badge:waiting || "", title:wordHint("needs")},
    boardPlace(s) !== "project" ? {view:"board", label:crumbWord("Board"), glyph:"board", current:s.view === "board", count:allCards(s).length || ""}
      : !global && {view:"board", label:crumbWord("Board"), glyph:"board", current:s.view === "board", count:tasks(s).length || ""},
    !global && {view:"sessions", label:crumbWord(T("Sessions", "เซสชัน")), glyph:"people", current:s.view === "sessions", count:roster.length || "", title:wordHint("session")},
    !global && {act:"sidebar-terminal", label:crumbWord("Terminal"), glyph:"terminal", current:s.view === "terminal", count:term.count || "", title:termTip,
      dot:term.signal === "attention" ? "warn" : term.signal === "unread" ? "info" : term.signal === "working" ? "work" : "",
      muted:!termOk && !term.count, attrs:(!termOk && !term.count) ? 'aria-disabled="true"' : ""},
    {view:"quotas", label:T("Insights", "ข้อมูลเชิงลึก"), glyph:"chart", current:insightsOn},
    !global && w && !w.sample && {view:"night", label:crumbWord("Night shift"), glyph:"moon", current:s.view === "night"},
    !global && w && !w.sample && {view:"memory", label:crumbWord("Project memory"), glyph:"bookmark", current:s.view === "memory", count:openNotes(s.data, w.id).length || ""},
  ].filter(Boolean).map(row => sideRow({act:row.act || "nav", view:row.view, cls:"nav-item", lead:icon(row.glyph, 16), label:row.label,
    current:row.current, badge:row.badge, count:row.count, dot:row.dot, muted:row.muted, title:row.title, attrs:row.attrs})).join("");

  // TASKS: the cards that matter now, newest first, stage ring + Needs you count; the rest folds.
  const taskNeeds = new Map();
  for (const item of owner) if (item.task && item.row.status !== "sending") taskNeeds.set(item.task.id, (taskNeeds.get(item.task.id) || 0) + 1);
  const workflow = w ? projectStages(s.data, w.id) : [];
  const stepOf = card => workflow.find(item => item.stage === card.stage);
  const openCard = s.view === "desk" ? s.taskId : "";
  const taskRow = card => sideRow({act:"task", id:card.id, cls:"nav-item rail-task", lead:stageRing(stageTone(stepOf(card), card.stage), stageWord(card.stage, stepOf(card)?.label)),
    label:card.title, title:card.title, current:openCard === card.id, badge:taskNeeds.get(card.id) || "", ...namedRow(s, card.id)});
  const allTasks = !global && w ? sortNew(tasks(s)) : [];
  const {shown, more} = sideTasks(allTasks, {toneOf:card => stageTone(stepOf(card), card.stage), needs:card => taskNeeds.has(card.id) || Boolean(namedHere(s, card.id)), current:openCard});
  const unfolded = Boolean(s.railTasksOpen?.[w?.id]);
  const foldRow = more.length ? sideRow({act:"rail-tasks-more", cls:"is-muted rail-tasks-more", lead:icon(unfolded ? "up" : "down", 13),
    label:unfolded ? (chatTh() ? "แสดงน้อยลง" : "Show less") : (chatTh() ? `แสดงอีก ${more.length} ใบ` : `Show ${more.length} more`), attrs:`aria-expanded="${unfolded}"`}) : "";
  const cards = !global && w
    ? sideLabel(T("Tasks", "งาน"), sideIconButton("plus", "new-task", T("New task", "งานใหม่"))) +
      (!allTasks.length ? sideRow({act:"new-task", cls:"is-muted", lead:icon("plus", 15), label:T("Create your first task", "สร้างงานแรกของคุณ")})
        : shown.map(taskRow).join("") + (unfolded ? more.map(taskRow).join("") : "") + foldRow ||
          '<span class="sb-note">' + (chatTh() ? "ไม่มีงานที่เปิดอยู่" : "No open tasks") + '</span>')
    : "";

  // AGENTS: one row per session with provider icon, presence dot, Needs you count or branch.
  const peers = roster.length
    ? roster.slice(0, 12).map(x => {
        const {state,label} = effectiveSessionSignal(x,attention.get(x.id));
        const unread = x.terminalUnread && !x.terminalAttention
          ? '<i class="rail-unread-dot" aria-label="' + T("New terminal output", "มีข้อความใหม่ในเทอร์มินัล") + '" title="' + T("New output in terminal", "มีข้อความใหม่ในเทอร์มินัล") + '"></i>' : "";
        const where = global ? projectMap.get(x.workspaceId) : "";
        const tip = (where ? where + " · " : "") + x.name + " · " + label + (x.terminalAttention ? " (" + x.terminalAttention + ")" : "");
        const needs = attention.get(x.id) ? 1 : 0;
        const meta = !needs && (where || x.branch) ? '<span class="sb-meta' + (where ? "" : " mono") + '">' + esc(where || x.branch) + '</span>' : "";
        const on = s.view === "sessions" && s.sessionId === x.id;
        return sideRow({act:"session", id:x.id, cls:"rail-peer" + (on ? " selected" : "") + (x.terminalAttention ? " has-attention" : ""),
          lead:withPresence(agentFace(x, "sb-provider"), presenceOf(state)), label:x.name,
          after:unread + contextMeter(x) + '<span class="sr-only"> · ' + esc(label) + '</span>', title:tip, current:on, badge:needs || "", meta});
      }).join("") + (roster.length > 12 ? sideRow({act:"choose-session", cls:"is-muted", lead:icon("dots", 15), label:T("All " + roster.length + " sessions", "ดูทั้งหมด " + roster.length + " เซสชัน")}) : "")
    : '<span class="sb-note">' + T("No sessions yet", "ยังไม่มีเซสชัน") + '</span>';

  return {
    presence,
    queue: "",
    ws: header,
    nav: header + pathRow + '<div class="sb-rows">' + navRows + '</div>',
    cards,
    peers,
    // Breadcrumb words follow the language (blind test 2 #15: "Settings" stayed English in Thai).
    crumbs:
      (s.view === "desk" ? icon("folder",15)+'<span>'+esc(w?.name || crumbWord("Workspace"))+'</span>'+icon("right",12)+'<strong>'+esc(s.data.tasks.find(task=>task.id===s.taskId)?.title || crumbWord("Home"))+'</strong>' :
       s.view === "board" && boardPlace(s) !== "project" ? icon("board",15) + "<strong>" + esc(crumbWord("Board")) + "</strong>" :
       s.view === "projects" ? icon("stack",16) + "<strong>" + esc(crumbWord("All projects")) + "</strong>" :
        btn(crumbWord("Projects"),"nav",{cls:"crumb-projects",glyph:"stack",attrs:'data-view="projects" title="'+esc(crumbWord("Projects"))+'"'}) + icon("right",12) +
        (global ? "" : "<span>" + esc(w?.name || crumbWord(["quotas","costs","tokens","bycard","settings"].includes(s.view) ? (typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "") ? "This Mac" : "This PC") : "Workspace")) + "</span>" + icon("right",12)) +
        "<strong>" + esc(crumbWord(names[s.view]?.[0] || "Home")) + "</strong>"),
  };
}
const CRUMBS_TH = {
  Home: "หน้าแรก", Projects: "โปรเจกต์", "All projects": "ทุกโปรเจกต์", "Needs you": "รอคุณอยู่", Board: "บอร์ด",
  Sessions: "เซสชัน", Terminal: "เทอร์มินัล", "Project memory": "ความจำของโปรเจกต์", "Night shift": "กะกลางคืน", Settings: "การตั้งค่า", Examples: "ตัวอย่าง", Quotas: "โควตา",
  Costs: "ค่าใช้จ่าย", Tokens: "โทเค็น", Workspace: "โปรเจกต์", "This Mac": "Mac เครื่องนี้", "This PC": "PC เครื่องนี้",
};
const crumbWord = (en) => (chatTh() && CRUMBS_TH[en]) || en;
const eventIcons = {question:"ask", reply:"corner", decision:"branch", result:"check", handoff:"corner", note:"chat", reference:"link"};
// R8: Home (ui/home.js) replaces the Overview and the Desk workspace hub; Needs you is ui/needs.js.
export function overview(s) {
  return home(s);
}
export function inbox(s) {
  return needsView(s);
}
export function board(s) {
  if (boardPlace(s) !== "project") return allBoards(s);
  return collaborationBoard(s, {
    project: workspace(s), cards: sortNew(tasks(s)),
    workflow: projectStages(s.data,s.workspaceId), groups: taskGroups(s), places: hasTaskboard(s) ? placeChips(s) : "",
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
      (!message.recipientId && joinedIds.has(message.taskId) && !message.quoteOf && !message.replyTo);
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
      ${icon("card", 14)}<strong>${esc(task.title)}</strong><small>${T(`${count} ${count === 1 ? "agent" : "agents"}`, `เอเจนต์ ${count}`)}</small></button>`;
  }).join("");
  const messages = sortNew([...rows.values()]).slice(0, 8).map(message => {
    const recipient = namedSession(s, message.recipientId);
    const audience = recipient?.name || (message.quoteOf || message.replyTo ? L("Task thread") : L("Everyone on task"));
    return `<button class="peer-post" data-act="task" data-id="${esc(message.taskId)}">
      <span class="peer-post-meta">${badge(message.kind)}<time>${esc(ago(message.createdAt))}</time></span>
      <strong>${esc(localTasks.get(message.taskId).title)}</strong><span class="peer-excerpt" translate="no">${esc(message.body)}</span>
      <small>${esc(personName(message.author))} ${icon("arrow",11)} ${esc(audience)}</small></button>`;
  }).join("");
  return (memberships ? `<div class="console-groups"><h2>${icon("board",16)}${T("Task conversations", "บทสนทนาของงาน")}</h2>${memberships}</div>` : "") +
    `<h2>${icon("chat",17)}${T("Board messages", "ข้อความบนบอร์ด")}</h2>${messages || '<p class="small-empty">' + T("No board messages for this session yet.", "เซสชันนี้ยังไม่มีข้อความบนบอร์ด") + '</p>'}`;
}

// R8 Sessions: session list (300 px) + detail with tabs Overview · Transcript · Board · Worktree.
// Design: IA.md §2 "Sessions", COMPONENTS.md "View header", "Tabs", "Status", "Avatar", "Menu";
// renders sessions-*. Kept: .console-page, .console-identity, .console-heading h1, .console-byline
// (with the status), .hero-terminal, .console-task, .switch-session, .session-runtime-card,
// .linked-locator, .terminal-attention-note, .model-config, .worktree-panel, .session-request,
// .transcript #logs, form[data-form=prompt], .console-board #session-board-messages .peer-post.
/** Short list label for a session signal: Running, Ready, Needs you or Offline (AGENT_STATES). */
export const sessionShortState = (state) => L(AGENT_STATES[state] || "Ready");
function sessionListRow(s, x, on, attention) {
  const {state, label} = effectiveSessionSignal(x, attention.get(x.id));
  // The short state shows; a screen reader also hears the reason (and where), once.
  const short = sessionShortState(state), extra = label.startsWith(short) ? label.slice(short.length).replace(/^ · /, "") : label;
  const task = namedTask(s, x.taskId);
  const live = (s.data.terminalTasks || []).includes("session:" + x.id);
  const mode = x.roomPeer ? roomDeviceLabel(x.roomPeer) : isInApp(x) ? (live ? T("In Century · On call", "ใน Century · พร้อมรับงาน") : T("In Century", "ใน Century"))
    : isNative(x) ? T("Native terminal", "เทอร์มินัลของระบบ") : x.mode === "managed" ? T("In Century", "ใน Century") : x.mode === "linked" ? T("Track external", "ติดตามจากภายนอก") : modes[x.mode] || "";
  const sub = [mode, x.branch, task?.title].filter(Boolean).join(" · ");
  const unread = x.terminalUnread && !x.terminalAttention ? '<i class="rail-unread-dot" title="' + T("New output in terminal", "มีข้อความใหม่ในเทอร์มินัล") + '" aria-label="' + T("New terminal output", "มีข้อความใหม่ในเทอร์มินัล") + '"></i>' : "";
  return `<button type="button" class="ss-row${on ? " is-on" : ""}${x.terminalAttention ? " has-attention" : ""}" data-act="session" data-id="${esc(x.id)}"${on ? ' aria-current="true"' : ""} title="${esc(x.name + " · " + label)}">` +
    `<span class="ss-row-av">${withPresence(agentFace(x, "ss-provider"), presenceOf(state))}</span>` +
    `<span class="ss-row-main"><span class="ss-row-top"><strong>${esc(x.name)}</strong><span class="ss-row-prov">${esc(x.provider)}</span>${unread}` +
    `<span class="ss-state" data-presence="${presenceOf(state)}"><i aria-hidden="true"></i>${esc(short)}${extra ? `<span class="sr-only"> · ${esc(extra)}</span>` : ""}</span></span>` +
    `<span class="ss-row-sub">${contextMeter(x)}${esc(sub)}</span></span></button>`;
}
const TERMINAL_AGENTS = ["Claude", "Codex", "Grok", "Agy", "OpenCode", "Pi"];
/** A local terminal agent Century only records: nothing starts it, so nothing answers its @mentions. */
export const isTracked = (session) =>
  session?.mode === "linked" && !session.roomPeer && !isInApp(session) && !isNative(session);
/** One plain sentence on the Runtime card: what this session does with @mentions, and what to press. */
export function runHint(session, live) {
  const status = session.status;
  if (session.roomPeer) return LF.runsOn(roomDeviceLabel(session.roomPeer));
  if (session.mode === "managed") {
    if (["ready", "review"].includes(status)) return L("Runs inside Century and answers @mentions and messages by itself. Ready means it is waiting for the next one.");
    if (status === "working") return L("Working on a turn. New @mentions wait until it finishes, then it answers them.");
    if (["stopped", "failed", "offline", "starting"].includes(status)) return L("Not running, so it cannot answer @mentions. Press Restart run to start it.");
    return L("Runs inside Century and answers @mentions and messages by itself.");
  }
  if (isInApp(session)) return live
    ? L("Running in Century's terminal and on call: it reads its inbox and answers @mentions.")
    : LF.startTerminal(session.provider);
  if (isTracked(session)) return TERMINAL_AGENTS.includes(session.provider)
    ? LF.runInCentury(session.provider)
    : L("Century only tracks this session: nothing answers its @mentions here. For a Codex agent that answers by itself, add a managed Codex session.");
  return "";
}
function sessionsHead(s, roster, attention) {
  const w = workspace(s);
  const working = roster.filter(x => effectiveSessionSignal(x, attention.get(x.id)).state === "working").length;
  const topic = T(roster.length + " in " + (w?.name || "this workspace") + " · " + working + " working", `${roster.length} เซสชันใน ${w?.name || "โปรเจกต์นี้"} · กำลังทำงาน ${working}`);
  const mac = /Mac/i.test(globalThis.navigator?.platform || "");
  return `<header class="ss-head"><h1>${icon("people", 15)}${word("session", T("Sessions", "เซสชัน"))}</h1><span class="ss-topic">${esc(topic)}</span>` +
    `<div class="ss-acts"><button type="button" class="ss-btn primary" data-act="new-session" title="${T("Add another AI session to this workspace", "เพิ่มเซสชัน AI ในโปรเจกต์นี้")}">${icon("plus", 14)}<span>${T("New session", "เซสชันใหม่")}</span><kbd>${mac ? "⌘N" : "Ctrl N"}</kbd></button></div></header>`;
}
export function sessionsPage(s) {
  const roster = alphabeticalSessions(s);
  const chosen = roster.find(session => session.id === s.sessionId);
  const w = workspace(s);
  const attention = sessionAttention(attentionItems(s.data,Boolean(w?.sample)).owner);
  const head = sessionsHead(s, roster, attention);
  if (!roster.length) {
    return `<div class="ss">${head}<div class="ss-body is-empty"><section class="console-empty ss-empty">` +
      `<span class="ss-glyphbox" aria-hidden="true">${icon("people", 20)}</span>` + noItems(T("No session selected", "ยังไม่ได้เลือกเซสชัน"), T("Start a session or link an existing terminal.", "เริ่มเซสชันใหม่หรือเชื่อมเทอร์มินัลที่มีอยู่")) +
      btn(T("New session", "เซสชันใหม่"), "new-session", {cls:"ss-btn primary", glyph:"plus"}) + '</section></div></div>';
  }
  const list = `<nav class="ss-list" aria-label="${T("Sessions in", "เซสชันใน")} ${esc(w?.name || T("this workspace", "โปรเจกต์นี้"))}" data-scroll="sessions-list">${roster.map(x => sessionListRow(s, x, x === chosen, attention)).join("")}</nav>`;
  if (!chosen) {
    return `<div class="ss">${head}<div class="ss-body">${list}<section class="console-empty ss-empty">` +
      noItems(T("No session selected", "ยังไม่ได้เลือกเซสชัน"), T("Choose a session in this workspace.", "เลือกเซสชันในโปรเจกต์นี้")) +
      (roster.length > 1 ? btn(T("Switch session", "สลับเซสชัน"), "choose-session", {cls:"ss-btn switch-session", tail:"chevrons"}) : "") + '</section></div></div>';
  }
  const task = namedTask(s, chosen.taskId);
  const pending = requests(s).filter(request => request.sessionId === chosen.id && request.runId === chosen.runId);
  const managed = chosen.mode === "managed";
  const canStop = managed && !["stopped", "failed", "offline"].includes(chosen.status);
  const canSend = managed && ["ready", "review"].includes(chosen.status);
  const canLaunchTerm = Boolean(w?.path && !w.sample && !w.folderless);
  const isStopped = ["stopped", "failed", "offline"].includes(chosen.status);
  // Blind test #4: a managed run stuck on Starting (or any live one) can always be restarted.
  const canReopen = !chosen.roomPeer && canLaunchTerm && (chosen.mode === "linked" || managed || isStopped);
  const stateName = effectiveSessionSignal(chosen, attention.get(chosen.id)).label;
  const inApp = isInApp(chosen);
  const live = inApp && (s.data.terminalTasks || []).includes("session:" + chosen.id);
  const canRunHere = canLaunchTerm && isTracked(chosen) && TERMINAL_AGENTS.includes(chosen.provider);
  const hint = runHint(chosen, live);
  const unreadTag = live && chosen.terminalUnread ? ' <span class="wt-chip is-accent">' + T("New output", "มีข้อความใหม่") + '</span>' : "";
  const attnCallout = live && chosen.terminalAttention
    ? `<div class="terminal-attention-note" role="status">${icon("alert", 14)}<span>${T("Terminal may be waiting for input:", "เทอร์มินัลอาจกำลังรอคำตอบ:")} <strong>${esc(chosen.terminalAttention)}</strong></span></div>`
    : "";
  const locator = inApp ? `<div class="linked-locator in-app-locator${chosen.terminalAttention ? " is-attention" : ""}">${icon("terminal")}
    <div><small>${live ? (chosen.status === "working" ? T("Running in Century's terminal · actively working", "รันในเทอร์มินัลของ Century · กำลังทำงาน") : chosen.terminalAttention ? T("Running in Century's terminal · waiting for input", "รันในเทอร์มินัลของ Century · รอคุณตอบ") : T("Running in Century's terminal · on call for the board", "รันในเทอร์มินัลของ Century · พร้อมรับงานจากบอร์ด")) : T("Runs in Century's terminal · not running now", "รันในเทอร์มินัลของ Century · ตอนนี้ยังไม่ได้รัน")}${unreadTag}</small><strong>${esc(chosen.provider)} · ${esc(chosen.worktree || w?.path || "")}</strong>${attnCallout}</div>
    ${!live && chosen.autostartReason ? btn(L("Run in Century"), "run-in-century", {cls:"button primary compact",id:chosen.id,glyph:"terminal",title:LF.runInCentury(chosen.provider)})
      : btn(live ? (chosen.terminalAttention ? T("Review in terminal", "ดูในเทอร์มินัล") : T("Open terminal", "เปิดเทอร์มินัล")) : T("Start terminal", "เริ่มเทอร์มินัล"), "open-session-terminal", {cls: chosen.terminalAttention ? "button primary compact" : "button compact", id:chosen.id, glyph:"terminal"})}</div>${modelConfig(s, chosen, true, live)}`
  : chosen.roomPeer ? `<div class="linked-locator">${icon("link")}<div><small>${T("Shared team session", "เซสชันของทีมจากเครื่องอื่น")}</small><strong>${esc(roomDeviceLabel(chosen.roomPeer))}</strong></div></div>`
  : chosen.mode === "linked" ? `<div class="linked-locator">${icon(isStopped ? "alert" : "link")}
    <div><small>${isStopped ? T("External terminal closed — click Reopen terminal or use In-App Terminal", "เทอร์มินัลนอก Century ปิดแล้ว กด เปิดเทอร์มินัลอีกครั้ง หรือใช้เทอร์มินัลใน Century") : T("Connected external terminal / IDE", "เชื่อมกับเทอร์มินัลหรือ IDE นอก Century")}</small><strong>${esc(chosen.locator || T("Location unavailable", "ไม่ทราบตำแหน่ง"))}</strong></div>
    ${canRunHere ? btn(L("Run in Century"), "run-in-century", {cls:"button primary compact",id:chosen.id,glyph:"terminal",title:LF.runInCentury(chosen.provider)}) : ""}
    ${canReopen ? btn(T("Reopen terminal", "เปิดเทอร์มินัลอีกครั้ง"), "reopen-session", {cls:"button compact",id:chosen.id,glyph:"refresh"}) : ""}
    ${canLaunchTerm ? btn(L("Folder shell"), "workspace-terminal", {cls:"button compact",id:w.id,glyph:"terminal",title:L("Opens a plain shell in this folder. It does not start the agent.")}) : ""}
    ${btn(T("Copy", "คัดลอก"), "copy-locator", {cls:"button compact",id:chosen.id,glyph:"copy"})}</div>${modelConfig(s, chosen, false, false)}`
  : managed ? `<div class="linked-locator">${icon("prompt")}<div><small>${T("Managed run in Century", "Century รันให้")} · ${esc(stateName.toLowerCase())}</small><strong>${esc(chosen.provider)} · ${esc(chosen.worktree || w?.path || "")}</strong></div></div>${modelConfig(s, chosen, false, false)}`
  : `<div class="linked-locator">${icon("guide")}<div><small>${T("Recorded sample session", "เซสชันตัวอย่างที่บันทึกไว้")}</small><strong>${esc(chosen.provider)}</strong></div></div>`;
  const runtime = `<section class="session-runtime-card ss-card${chosen.terminalAttention ? " is-attention" : ""}" aria-label="${inApp ? T("In-app terminal runtime", "การรันในเทอร์มินัลของ Century") : T("Runtime", "การรัน")}">` +
    `<header class="ss-card-h"><h2>${T("Runtime", "การรัน")}</h2><span class="ss-chip" data-presence="${presenceOf(effectiveSessionSignal(chosen, attention.get(chosen.id)).state)}">${esc(stateName)}</span></header>` +
    `<div class="ss-card-b">${hint ? `<p class="run-hint">${esc(hint)}</p>` : ""}${swapCard(s, chosen) || failureCard(chosen) || (chosen.statusReason ? `<p class="run-reason" role="status">${icon("alert", 13)}<span>${esc(backendText(chosen.statusReason))}</span></p>` : "")}${locator}${contextCard(chosen)}${canStop ? btn(T("Stop run", "หยุดรัน"), "stop-session", {id:chosen.id, cls:"ss-ghost danger-text", glyph:"stop"}) : ""}</div></section>`;
  const approvals = pending.map(r => `<div class="session-request">${icon("inbox",16)}
    <div><small>${r.status === "sending" ? T("Awaiting confirmation", "รอการยืนยัน") : T("Needs your review", "รอคุณดู")}</small>
    <strong>${esc(r.label)}</strong></div>${btn(r.status === "sending" ? T("View", "เปิดดู") : T("Review", "ดูคำขอ"), "request", {
      cls:"ss-btn review-button", id:r.id, tail:"right",
    })}</div>`).join("");
  const composer = managed && !isStopped ? `<form class="composer live-composer" data-form="prompt"
    data-session="${esc(chosen.id)}" data-run="${esc(chosen.runId)}">
    <label class="sr-only" for="prompt">${T("Message this run", "ข้อความถึงรันนี้")}</label>
    <textarea id="prompt" name="text" rows="1" required maxlength="16000" data-draft="prompt-${esc(chosen.runId)}"
      placeholder="${canSend ? T("Message this run…", "ข้อความถึงรันนี้…") : T("This run is " + esc(stateName.toLowerCase()) + ".", "สถานะของรันนี้: " + esc(stateName))}"></textarea>
    <div class="compose-foot"><small>${T("Ctrl + Enter to send", "กด Ctrl + Enter เพื่อส่ง")}</small>
    <button class="button primary compact" ${canSend ? "" : "disabled"}>${icon("send",14)}${T("Send", "ส่ง")}</button></div></form>`
    : managed && isStopped ? `<div class="stopped-composer-note"><span>${T("This managed run is stopped. Click <strong>Restart run</strong> above to resume.", "รันนี้หยุดแล้ว กด <strong>เริ่มรันใหม่</strong> ด้านบนเพื่อทำต่อ")}</span></div>` : "";
  const tab = ["transcript", "board", "worktree"].includes(s.sessionTab) && (s.sessionTab !== "worktree" || chosen.worktree) ? s.sessionTab : "overview";
  const transcript = `<section class="transcript ss-card ss-transcript" aria-label="${T("Session transcript", "บันทึกการทำงานของเซสชัน")}">
      <header class="transcript-cap ss-card-h"><h2>${T("Transcript", "บันทึกการทำงาน")}</h2>
        <small>${esc(chosen.status === "unknown" ? T("Activity unknown", "ไม่ทราบความเคลื่อนไหว") : ago(chosen.updatedAt))}</small>
        ${tab === "overview" ? `<button type="button" class="ss-link" data-act="session-tab" data-id="transcript">${T("Open transcript", "เปิดบันทึกการทำงาน")}</button>` : ""}</header>
      <div id="logs" class="log-list" data-scroll="log-${esc(chosen.id)}"></div>${composer}
    </section>`;
  const boardCard = `<section class="console-board ss-card" id="session-board-messages" aria-label="${T("Board messages for this session", "ข้อความบนบอร์ดของเซสชันนี้")}">${sessionBoardRows(s, chosen)}</section>`;
  const joined = [...taskGroups(s).values()].filter(list => list.some(m => m.id === chosen.id)).length;
  const tabs = [["overview",T("Overview", "ภาพรวม")],["transcript",T("Transcript", "บันทึกการทำงาน")],["board",crumbWord("Board"),joined],chosen.worktree && ["worktree","Worktree"]].filter(Boolean);
  const tabBar = `<div class="ss-tabs" role="tablist" aria-label="${esc(chosen.name)}">` + tabs.map(([id,label,n]) =>
    `<button type="button" role="tab" id="ss-tab-${id}" data-act="session-tab" data-id="${id}" aria-selected="${tab === id}" aria-controls="ss-panel" tabindex="${tab === id ? 0 : -1}">${esc(label)}${n ? `<span class="n">${n}</span>` : ""}</button>`).join("") + "</div>";
  const panel = tab === "transcript" ? transcript
    : tab === "board" ? boardCard
    : tab === "worktree" ? worktreePanel(s, chosen)
    : `<div class="ss-grid${chosen.worktree ? "" : " is-single"}">${runtime}${worktreePanel(s, chosen)}</div>${agentProfileCard(s, chosen)}${approvals}${transcript}${boardCard}`;
  const menu = [
    roster.length > 1 ? btn(T("Switch session…", "สลับเซสชัน…"), "choose-session", {cls:"ss-mi switch-session", glyph:"chevrons"}) : "",
    task ? btn(T("Copy agent brief", "คัดลอก brief ให้เอเจนต์"), "copy-task-brief", {id: task.id, cls: "ss-mi", glyph: "copy", title: T("Copy kickoff brief for ", "คัดลอก brief เริ่มงานให้ ") + chosen.name, attrs: 'data-session="'+esc(chosen.id)+'"'}) : "",
    canLaunchTerm ? btn(T("Install board skill", "ติดตั้ง skill ของบอร์ด"), "install-board-skill", {id: w.id, cls: "ss-mi", glyph: "guide", title: T("Install or update century-board SKILL.md in .agents/skills and .claude/skills", "ติดตั้งหรืออัปเดต SKILL.md ของ century-board ใน .agents/skills และ .claude/skills")}) : "",
    chosen.roomPeer ? "" : btn(T("Board connection", "การเชื่อมต่อบอร์ด"), "session-connection", {id: chosen.id, cls: "ss-mi", glyph: "link"}),
    chosen.roomPeer || chosen.mode === "sample" ? "" : btn(s.settings?.language === "th" ? "โปรไฟล์เอเจนต์…" : "Agent profile…", "ap-open", {id: chosen.id, cls: "ss-mi", glyph: "user"}),
    swappable(s.data, chosen) ? btn(T("Swap this agent…", "สลับเอเจนต์…"), "swap-open", {id: chosen.id, cls: "ss-mi", glyph: "arrow"}) : "",
    chosen.mode !== "sample" ? btn(T("Rename…", "เปลี่ยนชื่อ…"), "rename-session", {id: chosen.id, cls: "ss-mi", glyph: "pencil", title: T("Rename ", "เปลี่ยนชื่อ ") + chosen.name}) : "",
    chosen.mode !== "sample" ? '<hr>' + btn(T("Delete…", "ลบ…"), "delete-session", {id: chosen.id, cls: "ss-mi danger-text", glyph: "trash", title: T("Delete ", "ลบ ") + chosen.name}) : "",
  ].join("");
  const signal = effectiveSessionSignal(chosen, attention.get(chosen.id));
  const meta = [chosen.provider, inApp ? T("In Century", "ใน Century") : modes[chosen.mode] || T("Session", "เซสชัน"), chosen.model, chosen.effort].filter(Boolean).map(esc).join(" · ");
  const taskLine = task ? `<button type="button" class="console-task" data-act="task" data-id="${esc(task.id)}" title="${T("Current focus", "งานที่กำลังทำ")}">${T("focus:", "กำลังทำ:")} <span>${esc(task.title)}</span></button>` : "";
  const where = chosen.worktree
    ? `<span class="console-path console-branch" title="${esc(chosen.worktree)}">${icon("branch",12)}<span>${esc(chosen.branch)} · ${T("own worktree", "worktree ของตัวเอง")}</span></span>`
    : w?.path ? `<span class="console-path" title="${esc(w.path)}">${icon("folder",12)}<span>${esc(w.path)}</span></span>` : "";
  const detail = `<div class="console-page ss-detail">
    <header class="console-identity ss-id">
      <div class="console-portrait">${withPresence(agentFace(chosen, "hero-terminal"), presenceOf(signal.state))}</div>
      <div class="console-heading"><div class="console-byline ss-id-line"><h1>${esc(chosen.name)}</h1>${statusPill(chosen,attention.get(chosen.id))}</div>
        <div class="ss-meta">${meta}${taskLine ? '<i aria-hidden="true">·</i>' + taskLine : ""}${where ? '<i aria-hidden="true">·</i>' + where : ""}</div></div>
      <div class="console-actions">
        ${canLaunchTerm ? btn(T("Group chat", "ห้องแชทรวม"), "open-group-chat", {id: w.id, cls: "ss-btn", glyph: "chat", title: T("Open shared team chat with all sessions in this workspace", "เปิดห้องแชทรวมกับทุกเซสชันในโปรเจกต์นี้")}) : ""}
        ${canLaunchTerm && managed ? btn(L("Folder shell"), "workspace-terminal", {id: w.id, cls: "ss-btn", glyph: "terminal", title: L("Opens a plain shell in this folder. It does not start the agent.")}) : ""}
        ${saveTemplateButton(s, chosen)}
        ${canReopen && managed ? btn(L("Restart run"), "reopen-session", {id: chosen.id, cls: "ss-btn" + (["offline", "stopped", "failed"].includes(chosen.status) ? " primary" : ""), glyph: "refresh"}) : ""}
        ${menu ? `<details class="hm-menu ss-menu"><summary class="ss-icon" title="${T("More", "เพิ่มเติม")}" aria-label="${T("More actions for", "คำสั่งเพิ่มเติมของ")} ${esc(chosen.name)}">${icon("dots", 14)}</summary><div class="hm-menu-pop" role="menu">${menu}</div></details>` : ""}
      </div>
    </header>${tabBar}<div class="ss-panel" id="ss-panel" role="tabpanel" aria-labelledby="ss-tab-${tab}" data-tab="${tab}" data-scroll="session-${esc(chosen.id)}-${tab}">${panel}</div></div>`;
  return `<div class="ss">${head}<div class="ss-body">${list}${detail}</div></div>`;
}
function formatLogBody(role, body) {
  const text = String(body || "");
  // A delivered board message may lead with the owner's profile block (agent-profile.js).
  const owner = role === "user" && text.startsWith("Owner profile for this session.") ? text.indexOf("</century-owner-profile>\n\n") : -1;
  const delivered = owner >= 0 ? text.slice(owner + "</century-owner-profile>\n\n".length) : text;
  if (role === "user" && delivered.startsWith("Century task board delivered a")) {
    const match = delivered.match(/\{[^\n]*\}/);
    if (match) {
      try {
        const parsed = JSON.parse(match[0]);
        if (parsed && typeof parsed.body === "string") {
          const sender = parsed.author || T("Group Chat", "ห้องแชทรวม");
          const kind = kinds[parsed.kind] && chatTh() ? kinds[parsed.kind] : parsed.kind || T("message", "ข้อความ");
          return `<div class="log-board-delivery"><span class="log-delivery-tag">${T("Group Chat", "ห้องแชทรวม")} · ${esc(sender)} (${esc(kind)})</span>${inlineMarkdown(parsed.body)}</div>`;
        }
      } catch {}
    }
  }
  return role === "agent" || role === "user" ? inlineMarkdown(text) : "<pre>" + esc(text) + "</pre>";
}

const roleWord = (role) => T(role, { agent: "เอเจนต์", user: "คุณ", system: "ระบบ", tool: "เครื่องมือ", error: "ข้อผิดพลาด" }[role] || role);

export function logRows(s) {
  if (s.logFor !== s.sessionId)
    return sk.region(T("Loading session activity…", "กำลังโหลดความเคลื่อนไหวของเซสชัน…"), '<div class="sk-log">' + [[["68%", "48%"]], [["72%"]], [["86%", "68%", "28%"]], [["52%"]]].map(([body]) =>
      '<div class="sk-log-row" aria-hidden="true"><div class="sk-pair">' + sk.line(44) + sk.line(36) + "</div>" + body.map((w) => sk.line(w)).join("") + "</div>").join("") + "</div>");
  if (!s.logs.length)
    return '<div class="empty compact-empty">' + T("No activity recorded for this session.", "เซสชันนี้ยังไม่มีความเคลื่อนไหว") + '</div>';
  return s.logs.map(row => {
    const role = String(row.role || "system");
    const speaker = role === "agent" || role === "user";
    const read = row.seq != null ? btn(row.hasMore ? T("Read full message", "อ่านข้อความเต็ม") : T("Read message", "อ่านข้อความ"),"read-log",{
      cls:"text-button read-message", id:row.seq, glyph:"open",
    }) : "";
    return `<div class="log-row ${speaker ? "log-message" : "log-event"}">
      <span class="log-mark" aria-hidden="true">${icon(speaker ? (role === "user" ? "send" : "prompt") : "terminal", 14)}</span>
      <div class="log-entry"><div class="log-meta"><strong>${esc(roleWord(role))}</strong><time>${esc(time(row.createdAt))}</time>${read}</div>
      ${formatLogBody(role, row.body)}
      ${row.hasMore ? btn(T("Continue reading", "อ่านต่อ"),"read-log",{cls:"text-button reading-continuation",id:row.seq,tail:"right"}) : ""}</div></div>`;
  }).join("");
}
function excerpt(body) {
  const text = String(body || "").replace(/\s+/g, " ").trim();
  return text.length > 120 ? text.slice(0, 117) + "…" : text;
}

const quoteSegments = new Intl.Segmenter(undefined, {granularity:"grapheme"});
function quoteText(post) {
  const body = String(post.body || "").split(/(?:^|\n)century-[\w-]+:/)[0].trim();
  const text = body || L("Attachment");
  const parts = [];
  for (const part of quoteSegments.segment(text.replace(/\s+/g," "))) {
    parts.push(part.segment);
    if (parts.length > 120) break;
  }
  return parts.length > 120 ? parts.slice(0, 117).join("") + "…" : parts.join("");
}

export function draftKey(taskId, questionId, quote = false) {
  if (quote) return "quote-" + JSON.stringify([taskId, questionId]);
  return questionId ? "reply-" + JSON.stringify([taskId, questionId]) : "message-" + taskId;
}

function taskComposer(s, task, roster) {
  const selected = s.replyTargets?.get(task.id);
  const quoting = selected?.quoting;
  const question = selected && (channelThread(s, task)?.find(m => m.id === selected.id) || {id:selected.id, deleted:true});
  const chosen=s.composeTargets?.get(task.id);
  const direct=chosen&&roster.find(person=>person.id===chosen.id&&person.mode==="managed"&&person.runId&&
    !["offline","failed","stopped"].includes(person.status))&&
    (s.data.participants||[]).some(link=>link.taskId===task.id&&link.sessionId===chosen.id);
  const key = draftKey(task.id, question?.id, quoting);
  const replyBar = question ? `<div class="reply-target">${icon("corner", 14)}
    <div><strong>${esc(question.deleted ? L("Message unavailable") : LF.replyingTo(question.author))}</strong><p translate="no">${question.deleted ? "" : esc(quoteText(question))}</p>
      <small>${quoting && selected.request ? L("Comment only. This does not approve or deny.") : L("Esc cancels the reply and keeps your draft")}</small></div>
    ${btn("", "cancel-reply", {id:task.id,cls:"icon-button",glyph:"x",title:L("Cancel reply")})}</div>` : "";
  const chevron = '<span class="conv-chev" aria-hidden="true">'+icon("down",10)+'</span>';
  const address = question ? "" : `<label class="conv-select" title="${L("Message kind")}">${icon("chat",14)}<span class="sr-only">${L("Message kind")}</span>
    <select name="kind" data-draft="kind-${esc(task.id)}">
    ${Object.entries(kinds).filter(([kind]) => !["handoff","reply"].includes(kind))
      .map(([kind,label])=>`<option value="${kind}">${L(label)}</option>`).join("")}</select>${chevron}</label>
    <label class="recipient conv-select" title="${L("Addressed to")}">${icon("people",14)}<span class="sr-only">${T("Addressed session", "เซสชันที่ส่งถึง")}</span>
    <select name="recipientId" data-draft="to-${esc(task.id)}"><option value="">${L("Everyone")}</option>
    ${roster.map(person=>`<option value="${esc(person.id)}">${esc(person.name + (person.roomPeer ? " · "+roomDeviceLabel(person.roomPeer) : ""))}</option>`).join("")}</select>${chevron}</label>`;
  // Re-run finding (#9): the local card title keeps the Space name it had when the channel was
  // joined ("#releases · Siam Dev"); a Space channel says its live name instead.
  const live = spaceChannelOf(s, task);
  const place = live?.space ? "#" + live.name + " · " + live.space : String(task.title || "");
  const relay = live && activeRelay(s);
  if (relay?.revoked) {
    const th = s.settings?.language === "th";
    return `<div class="da-readonly"><p>${th?"อ่านอย่างเดียว เครื่องนี้หยุดรับและส่งข้อมูลของ Space นี้แล้ว":"Read only. Nothing new comes in or goes out for this Space on this device."}</p>
      <textarea disabled rows="2" aria-label="${th?"อ่านอย่างเดียว":"Read only"}" placeholder="${th?"ไม่สามารถโพสต์ในห้องนี้ได้แล้ว":"You can’t post here anymore"}"></textarea></div>`;
  }
  const hint = relay?.held ? (s.settings?.language === "th" ? `ข้อความถึง #${live.name} · ส่งเมื่อ Space กลับมาออนไลน์` : `Message #${live.name} · sends once this Space is back online`) : relay?.offline ? (s.settings?.language === "th"
    ? `ข้อความถึง #${live.name} · ส่งเมื่อ ${relay.label} กลับมาออนไลน์`
    : `Message #${live.name} · sends when ${relay.label} is reachable again`) : LF.messageTo(place);
  return `<form class="composer card-composer" data-form="message" data-task="${esc(task.id)}" data-reply="${esc(question?.id)}" data-quote="${quoting ? "yes" : ""}">
    ${replyBar}<div class="ci-tray" data-ci-tray="${esc(task.id)}" hidden></div>${question ? "" : `<div class="composer-target sr-only" aria-hidden="true"><span>${T("Posting to", "โพสต์ถึง")}</span><strong>${esc(task.title)}</strong></div>`}<label class="sr-only" for="message">${question ? L("Reply") : esc(LF.postTo(place, Boolean(live)))}</label>
    <textarea id="message" name="body" rows="2" required maxlength="12000" data-draft="${esc(key)}"
      placeholder="${question ? L("Write a reply…") : esc(hint)}"></textarea>
    <div class="compose-foot"><button type="button" class="compose-attach" data-act="ci-attach" data-task="${esc(task.id)}" title="${esc(L("Attach images or files"))}" aria-label="${esc(L("Attach images or files"))}">${icon("clip")}</button>${btn("","desk-files",{cls:"compose-attach",glyph:"link",title:L("Attach a file or insert a reference")})}<span class="conv-vr" aria-hidden="true"></span>${address}
      ${btn(modelLabel(s,task.id),"model-picker",{cls:"compose-model",glyph:"terminal",title:T("Choose a session, model and reasoning effort", "เลือกเซสชัน โมเดล และระดับการคิด"),tail:"down"})}
      ${btn("","composer-voice",{cls:"compose-attach",glyph:"mic",title:T("Start voice dictation (Win+H on Windows, Fn×2 on macOS)", "พิมพ์ด้วยเสียง (Win+H บน Windows, Fn×2 บน macOS)")})}
      ${direct&&!question?'<label class="composer-delivery conv-select"><span class="sr-only">' + T("Delivery", "วิธีส่ง") + '</span><select name="delivery" data-draft="delivery-'+esc(task.id)+'"><option value="board">'+L("Board post")+'</option><option value="direct">'+L("Agent turn")+'</option></select>'+chevron+'</label>':""}
      <button class="button primary compact" ${question?.deleted ? "disabled" : ""}>${icon("send",13)}${question ? L("Post reply") : L("Post")}</button></div></form>`;
}

// Card tab: goal, workflow track (or the latest exchange) and the Questions / Decisions / Results outline.
// A Space #channel has no stage: it shows who is in it, its topic and the Questions / Decisions /
// Results outline, without the Open → Done track (blind test 2 #11).
function cardContext(s, t, members, workflow, channel) {
  const exchange = s.data.boardWorkspace===t.workspaceId && s.data.boardExchanges?.find(row=>row.taskId===t.id);
  const showingExchange = Boolean(exchange && s.deskFigure==="exchange");
  const controls = '<div class="figure-options">'+btn(L("Workflow"),"desk-figure",{id:"workflow",cls:"figure-option",attrs:'aria-pressed="'+!showingExchange+'"'})+
    (exchange ? btn(L("Exchange"),"desk-figure",{id:"exchange",cls:"figure-option",attrs:'aria-pressed="'+showingExchange+'"'}) : "")+'</div>';
  const track = channel ? "" : '<ol class="desk-workflow">'+workflow.map(step=>'<li data-current="'+(step.stage===t.stage)+'"><i aria-hidden="true"></i><span>'+esc(stageWord(step.stage, step.label))+'</span></li>').join("")+'</ol>';
  const author = id=>namedSession(s,id)?.name;
  const body = showingExchange ? '<div class="figure-exchange"><small>'+esc(author(exchange.sessionId)||personName(exchange.author))+' → '+esc(author(exchange.recipientId)||(channel ? L("Everyone in this channel") : T("Task group", "กลุ่มของงาน")))+
    '</small><button type="button" translate="no" data-act="jump-question" data-id="'+esc(exchange.questionId)+'">'+esc(exchange.question)+icon("right",13)+'</button></div>' :
    track+'<div id="workflow-outline" class="workflow-outline"></div>';
  const people = members.map(person=>person.name).join(" · ");
  const heading = channel ? L("About this channel") : L("Task context");
  const goal = channel ? channelTopic(channel.topic || t.goal) : t.goal;
  return '<section class="desk-figure conv-card-context" aria-label="'+esc(heading)+'"><h3>'+esc(heading)+'</h3>'+
    '<p class="conv-card-people">'+esc(people||L("No agents yet"))+'</p>'+
    (goal ? '<p class="task-goal">'+esc(goal)+'</p>' : '')+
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
      '<button type="button" data-act="jump-question" data-id="'+esc(post.id)+'"><span>'+esc(personName(post.author))+'</span><strong translate="no">'+
      esc(excerpt(post.body))+'</strong>'+icon("arrow",13)+'</button>').join("");
    return '<details data-expand="workflow-'+key+'"><summary data-focus="workflow-'+key+'">'+icon(eventIcons[kind],14)+
      '<strong>'+L(group.label)+'</strong><span class="outline-excerpt" translate="no">'+esc(excerpt(newest.body))+'</span><small>'+group.posts.length+'</small>'+
      icon("right",12)+'</summary><div class="outline-posts">'+list+'</div></details>';
  }).join("");
}

// R4 conversation (design: COMPONENTS.md "View header", "Roster strip", "Pinned bar", "Message row",
// "Composer"; IA.md "Task conversation"). One view for Local task cards and joined Space #channels:
// a Space chat channel is bound to a local task (localSpaces.channels), so both open through openTask.
/** The Space chat channel a local card is bound to ({spaceId, channelId, …}), or null. */
export const spaceChannelBinding = (data, taskId) =>
  (data?.localSpaces?.channels || []).find(row => row.localTaskId === taskId && row.kind === "chat") || null;
function spaceChannelOf(s, t) {
  const bound = spaceChannelBinding(s.data, t.id);
  if (!bound) return null;
  const detail = s.spaceDetail?.space?.id === bound.spaceId ? s.spaceDetail : null;
  const channel = (detail?.channels || []).find(row => row.id === bound.channelId);
  return {
    name: channel?.name || String(t.title || "").replace(/^#/, ""),
    topic: channel?.topic || "",
    // Blind user 2 (#9): a default brief written for the old name reads with the current one.
    brief: spaceBrief(detail?.space) || "",
    space: detail?.space?.name || "",
    spaceId: bound.spaceId,
    archived: Boolean(channel?.archived),
  };
}
// How an agent runs, in plain words instead of Remote / Auto / On call (blind test 2 #17).
function modeWord(person, liveTerminals) {
  const live = liveTerminals.has("session:" + person.id);
  return L(person.roomPeer ? "Other device" : person.mode === "managed" ? "Answers @mentions" : isInApp(person) ? (live ? "Answers @mentions" : T("In Century", "ใน Century")) : isNative(person) ? "Native" : "Tracked");
}
function rosterChip(s, person, active, liveTerminals) {
  const inApp = isInApp(person), native = isNative(person);
  const live = liveTerminals.has("session:" + person.id);
  const modeTag = modeWord(person, liveTerminals);
  const modeHint = person.roomPeer ? LF.sessionOn(roomDeviceLabel(person.roomPeer)) : person.mode === "managed"
    ? T("Runs in Century and answers @mentions by itself", "รันใน Century และตอบ @mention เอง")
    : inApp
      ? (live ? T("Running in Century's terminal and answers @mentions here", "รันในเทอร์มินัลของ Century และตอบ @mention ที่นี่") : T("Runs in Century's terminal — start it from the session page", "รันในเทอร์มินัลของ Century เริ่มได้จากหน้าเซสชัน"))
      : native
        ? T("Native terminal connected to the board", "เทอร์มินัลของระบบที่เชื่อมกับบอร์ด")
        : L("Tracked: not run by Century. Open the session and press Run in Century so it answers.");
  const branchPill = person.branch ? '<span class="desk-roster-branch" title="'+T("Git worktree: ", "git worktree: ")+esc(person.branch)+'">'+icon("branch",11)+esc(person.branch)+'</span>' : "";
  const unreadDot = person.terminalUnread && !person.terminalAttention ? '<span class="rail-unread-dot" title="' + T("Unread terminal output", "มีข้อความใหม่ในเทอร์มินัล") + '"></span>' : "";
  const tip = person.name + " · " + modeHint + (person.branch ? " · " + person.branch : "") + (person.terminalAttention ? " · " + person.terminalAttention : "");
  return '<button type="button" class="desk-roster-chip'+(person.terminalAttention ? ' has-attention' : '')+'" data-act="session" data-id="'+esc(person.id)+'" title="'+esc(tip)+'">'+
    agentFace(person, "tiny")+'<strong>'+esc(person.name)+unreadDot+'</strong>'+roleBadge(roleOf(s, person))+statusPill(person,active.get(person.id))+
    branchPill+'<small>'+esc(modeTag)+'</small></button>';
}
// Item 14: only an agent replying to a question or running a turn is "working…" under the posts.
// One sitting in `century-board wait` (on call) or only owning a card is not.
export function typingLine(members, waiting = new Map()) {
  // An agent waiting on your answer says so instead of "thinking" (requests.js).
  const asking = waitingLine(members, waiting);
  if (asking) return asking;
  const busy = members.map(person => [person, sessionSignal(person, null)]).filter(([, sig]) => sig.activity === "replying" || sig.activity === "turn");
  if (!busy.length) return "";
  const names = busy.slice(0, 2).map(([person]) => person.name).join(" and ") + (busy.length > 2 ? " and " + (busy.length - 2) + " more" : "");
  const text = busy.every(([, sig]) => sig.activity === "replying") ? LF.replying(names, busy.length > 1) : LF.working(names, busy.length > 1);
  return '<div class="conv-typing" role="status">'+agentFace(busy[0][0], "tiny")+'<span>'+esc(text)+'</span></div>';
}
// R7: Members drawer toggle (Space #channels). The drawer itself lives in #drawer-slot (members.js).
function membersToggle(on) {
  return btn("","members-toggle",{cls:"icon-button conv-icon members-toggle"+(on?" is-on":""),glyph:"people",title:on?L("Hide members"):L("Members"),
    attrs:'aria-expanded="'+on+'" aria-controls="drawer-slot" aria-label="'+L("Members")+'" aria-keyshortcuts="Meta+Shift+M Control+Shift+M"'});
}
export function drawer(s, t) {
  const roster = alphabeticalSessions(s), members = taskGroups(s).get(t.id) || [];
  const project = workspace(s), workflow = projectStages(s.data,t.workspaceId);
  const stageOptions = workflow.map(({stage,label}) => '<option value="'+esc(stage)+'" '+(stage===t.stage?"selected":"")+'>'+esc(stageWord(stage, label))+'</option>').join("");
  const {owner,external} = attentionItems(s.data,Boolean(project?.sample));
  const local = [...owner,...external].filter(item=>item.project.id===t.workspaceId && item.task?.id===t.id);
  const active = sessionAttention(owner);
  const canInstallSkill = Boolean(project?.path && !project.sample && !project.folderless);
  const canTerminal = Boolean(project?.path && !project.sample);
  const liveTerminals = new Set(s.data.terminalTasks || []);
  const channel = spaceChannelOf(s, t);
  const names = members.map(person => '<div class="person-row"><button class="person" data-act="session" data-id="'+esc(person.id)+'" title="'+T("Open ", "เปิด ")+esc(person.name)+'">'+
    agentFace(person, "tiny")+'<span><strong>'+esc(person.name)+'</strong>'+statusPill(person,active.get(person.id))+'</span></button>'+
    btn(T("Brief", "คัดลอก brief"),"copy-task-brief",{id:t.id,cls:"button compact person-brief",glyph:"copy",title:T("Copy kickoff brief for ", "คัดลอก brief เริ่มงานให้ ")+person.name,attrs:'data-session="'+esc(person.id)+'"'})+'</div>').join("");
  const memberActions = '<div class="member-collab-actions">'+
    btn(L("Copy agent brief"),"copy-task-brief",{id:t.id,cls:"button compact",glyph:"copy",title:T("Copy ready-to-paste brief & board commands for any AI agent", "คัดลอก brief และคำสั่งบอร์ดไปวางให้เอเจนต์ตัวไหนก็ได้")})+
    (canInstallSkill ? btn(L("Install board skill"),"install-board-skill",{id:project.id,cls:"button compact",glyph:"terminal",title:T("Install century-board SKILL.md into .agents/skills and .claude/skills", "ติดตั้ง SKILL.md ของ century-board ลงใน .agents/skills และ .claude/skills")}) : "")+
    '</div>';
  const tab=s.inspectorTab||"evidence", open=s.inspectorOpen!==false;
  // Blind test 2 #11: on a Space #channel the fourth tab and its words say "channel", not "card" / "task".
  const tabs=[["evidence","Files"],["steps","Steps"],["people","People"],["details",channel ? "Channel" : "Card"]].map(([id,label])=>btn(L(label),"desk-tab",{id,cls:"desk-tab",attrs:'aria-pressed="'+(tab===id)+'"'})).join("");
  const tools = (project?.folderless && !project.sample ? btn(L("Attach folder"),"attach-project",{id:project.id,glyph:"folder"}) :
    canTerminal ? btn(L("Open terminal"),"task-terminal",{cls:"button primary",id:t.id,glyph:"terminal"}) : "")+
    btn(L("Copy agent brief"),"copy-task-brief",{id:t.id,glyph:"copy"})+
    (canInstallSkill ? btn(L("Install board skill"),"install-board-skill",{id:project.id,glyph:"guide"}) : "")+
    (members.length ? btn(L("Ask an agent"),"investigate",{id:t.id,glyph:"ask"}) : "")+
    btn(L("Continue with…"),"handoff",{id:t.id,glyph:"arrow"})+btn(L("Copy context"),"copy-context",{id:t.id,glyph:"copy"})+btn(L(channel ? "Copy channel ID" : "Copy task ID"),"copy-task-id",{cls:"text-button",id:t.id});
  // View header: title, stage, topic, actions.
  const stageRow = workflow.find(row => row.stage === t.stage);
  const stageLabel = stageWord(t.stage, stageRow?.label) || t.stage || "";
  const lead = channel ? icon("hash",16) : stageRing(stageTone(stageRow, t.stage), stageLabel);
  const topic = channel ? channelTopic(channel.topic || t.goal || "") : (t.goal || (project?.sample ? T("Sample workspace", "โปรเจกต์ตัวอย่าง") : project?.name || ""));
  const briefHidden = s.briefHidden?.has?.(t.id);
  const brief = channel?.brief && !briefHidden ? '<div class="conv-brief" role="note">'+icon("pin",14)+'<p><strong>'+L("Space brief")+'</strong> · '+esc(channel.brief)+'</p>'+
    btn("","conv-brief",{id:t.id,cls:"icon-button",glyph:"x",title:L("Hide the pinned brief"),attrs:'aria-label="'+L("Hide the pinned brief")+'"'})+'</div>' : "";
  const header = '<header class="live-toolbar conv-head">'+
    '<h2 id="desk-title" tabindex="-1" class="conv-title">'+lead+'<span>'+esc(channel ? channel.name : t.title)+'</span></h2>'+
    (channel ? "" : '<span class="conv-stage" data-tone="'+esc(stageTone(stageRow, t.stage))+'">'+esc(stageLabel)+'</span>')+
    (topic ? '<span class="conv-topic" title="'+esc(topic)+'">'+esc(topic)+'</span>' : '<span class="conv-topic"></span>')+
    '<div class="conv-acts">'+
    (channel?.brief && briefHidden ? btn("","conv-brief",{id:t.id,cls:"icon-button conv-icon",glyph:"pin",title:L("Show the pinned brief"),attrs:'aria-label="'+L("Show the pinned brief")+'"'}) : "")+
    (canTerminal && !project.folderless ? btn(L("Terminal"),"task-terminal",{id:t.id,cls:"desk-back",glyph:"terminal",title:L(channel ? "Open this channel's terminal" : "Open this card's terminal")}) : "")+
    btn(L("Copy agent brief"),"copy-task-brief",{id:t.id,cls:"desk-back",glyph:"copy",title:T("Copy ready-to-paste brief & board commands for any AI agent", "คัดลอก brief และคำสั่งบอร์ดไปวางให้เอเจนต์ตัวไหนก็ได้")})+
    btn(s.deskReturn?L("Back"):L("Task board"),"close-sheet",{cls:"desk-back",glyph:"corner",title:s.deskReturn?T("Return to the previous view", "กลับไปหน้าก่อน"):T("Open this project's task board", "เปิดบอร์ดงานของโปรเจกต์นี้")})+
    (channel ? headButton(s, t)+membersToggle(Boolean(s.members?.open?.[channel.spaceId])) : "")+
    btn("","desk-inspector",{cls:"icon-button conv-icon desk-context-toggle"+(open?" is-on":""),glyph:"panel",title:open?L("Hide details"):L("Show details"),attrs:'aria-expanded="'+open+'" aria-label="'+(open?L("Hide details"):L("Show details"))+'"'})+
    btn("","desk-tab",{id:"details",cls:"icon-button conv-icon",glyph:"dots",title:L(channel ? "Channel tools" : "Card tools"),attrs:'aria-label="'+L(channel ? "Channel tools" : "Card tools")+'"'})+
    '</div></header>';
  const rosterBar = channel ? channelStrip({ taskId: t.id, members, attention: active, devices: s.spaceDetail?.space?.id === channel.spaceId ? s.spaceDetail.devices : [], role: (p) => roleOf(s, p), mode: (p) => modeWord(p, liveTerminals) }) :
    '<div class="desk-roster-bar conv-roster" aria-label="' + T("Session delivery status", "สถานะการส่งถึงเซสชัน") + '"><span class="conv-roster-label">'+L("On this card")+'</span>'+
    members.map(person => rosterChip(s, person, active, liveTerminals)).join("")+
    btn(L("Add"),"manage-members",{id:t.id,cls:"conv-roster-add",glyph:"plus",title:L("Add or remove agents")})+'</div>';
  const requests = local.length ? '<section class="desk-requests"><h3>'+L("Waiting on a response")+' <span class="count">'+local.length+'</span></h3>'+local.map(item=>item.kind==="prompt"?btn(item.row.label,"jump-question",{id:item.row.questionId||"",cls:"desk-request",glyph:"ask",tail:"right"}):btn(item.row.label,item.kind==="approval"?"request":item.kind==="terminal"?"open-session-terminal":item.kind==="input"?"input":"session",{id:item.row.id,cls:"desk-request",glyph:item.kind==="approval"?"prompt":item.kind==="terminal"?"terminal":"ask",tail:"right"})).join("")+'</section>' : "";
  // Batch 2 P1: the strip stays while closed, except when the Members drawer has the right side.
  const strip = !open && !(channel && s.members?.open?.[channel.spaceId]);
  return '<div class="live-desk conv'+(open?'':' inspector-folded')+(strip?' has-panel-strip':'')+'" data-place="'+(channel?"space":"local")+'"'+(channel?.archived?' data-archived="true"':'')+'><section class="desk-reading" aria-label="'+L(channel ? "Channel conversation" : "Task conversation")+'">'+
    header+(channel ? relayBanner(s) : "")+rosterBar+brief+(channel ? pinnedBar(s, t) : "")+
    '<div class="sheet-scroll" data-scroll="task-'+esc(t.id)+'" data-follow="off" tabindex="-1" aria-label="'+L(channel ? "Read channel messages" : "Read task messages")+'">'+
    '<div id="wb-current"'+(s.deskMode==="workbench"?'':' hidden')+'></div><div class="desk-document"'+(s.deskMode==="workbench"?' hidden':'')+'>'+
    '<h3 class="sr-only">' + T("Messages", "ข้อความ") + '</h3><div id="thread"></div>'+typingLine(members, waitingAgents(s.data))+'</div>'+
    // Blind user 2 #13: shown by chat-follow.js when a post arrives while you read further up.
    '<div class="chat-jump-dock"><button type="button" class="chat-jump" data-act="chat-jump" hidden aria-label="'+L("Jump to the newest messages")+'" title="'+L("Jump to the newest messages")+'">'+icon("down",14)+'<span>'+L("New messages")+'</span></button></div></div>'+
    pausedBar(s.data, t.workspaceId)+fullNotice(s)+taskComposer(s,t,roster)+
    '<div class="conv-foot"><div id="steps-capsule"></div><span class="conv-kbd"><kbd class="k-mac">↵</kbd><kbd class="k-win">Enter</kbd> '+L("to post")+' · <kbd class="k-mac">⇧↵</kbd><kbd class="k-win">Shift Enter</kbd> '+L("new line")+'</span><div id="composer-meter"></div></div></section>'+
    (open?divider("context"):"")+rightPanel(s, t, {open, strip, channel, members, local, active, label: L(channel ? "About this channel" : "Task context"),
      details: '<nav class="desk-tabs" aria-label="'+L("Details sections")+'">'+tabs+'</nav>'+
    '<div class="inspector-scroll" data-scroll="desk-context-'+esc(t.id)+'-'+tab+'" data-follow="off">'+
    '<section class="desk-evidence"'+(tab==="evidence"?'':' hidden')+'><div id="artifact-files"></div><div id="task-evidence"></div>'+requests+'</section>'+
    '<section class="task-steps"'+(tab==="steps"?'':' hidden')+'><h3>'+L(channel ? "Steps" : "Task steps")+'</h3><div id="task-steps"></div></section>'+
    '<section class="task-members" aria-label="'+L(channel ? "Agents in this channel" : "Agents on this task")+'"'+(tab==="people"?'':' hidden')+'><div class="members-heading"><h3>'+L(channel ? "Agents in this channel" : "Agents")+'</h3><span class="count">'+members.length+'</span>'+
    btn(L("Manage"),"manage-members",{id:t.id,cls:"text-button"})+'</div><div class="participants">'+(names||'<p class="muted">'+L(channel ? "No agents have joined this channel." : "No sessions have joined this task.")+'</p>')+'</div>'+memberActions+'</section>'+
    '<section class="desk-details"'+(tab==="details"?'':' hidden')+'>'+(channel ? "" : '<label class="stage-control"><span>'+L("Task stage")+'</span><select data-change="move" data-task="'+esc(t.id)+'">'+stageOptions+'</select></label>')+
    cardContext(s,t,members,workflow,channel)+
    '<div class="drawer-actions">'+tools+'</div></section></div>'})+'</div>';
}

/** K-2: the Files tab while the conversation loads: evidence card, mentioned files, decisions. */
function evidenceSkeleton() {
  const card = sk.box('<div class="sk-list-row">' + sk.icon(14) + sk.line(56) + "</div>" + sk.line("100%") + sk.line("100%") + sk.line("46%") +
    '<div class="sk-split">' + sk.row(96) + sk.row(72) + '</div><div class="sk-foot">' + sk.line(70) + sk.line(84) + "</div>");
  const file = (w) => sk.listRow({ lead: sk.row(30, "sk-file-chip"), title: w, sub: "", meta: 0, trail: sk.icon(12) });
  const decision = (t, sub) => sk.listRow({ iconSize: 12, title: t, sub });
  return sk.region(L("Loading evidence…"), '<div class="sk-evidence">' + card + sk.line(110) + file(170) + file(130) + file(180) +
    sk.line(130) + decision(90, 220) + decision(90, 180) + decision(90, 240) + "</div>", { tone: "surface" });
}

export function taskEvidence(s, task) {
  if (s.threadFor !== task.id) return evidenceSkeleton();
  const visible = s.thread.filter(post => !foldedPost(post) && !isTurnMarker(post));
  const rows = visible.filter(post=>["reference","result","decision","handoff"].includes(post.kind)).slice().reverse();
  const mentioned=new Map();
  const filePattern=/[\w./-]+\.(?:html|css|json|md|rs|js|ts|py|tsx|jsx|png|webp|jpe?g|svg)\b/gi;
  for (const post of visible.slice().reverse()) {
    for (const file of String(post.body||"").match(filePattern)||[]) if (!mentioned.has(file)) mentioned.set(file,post);
  }
  const active=visible.find(post=>post.id===s.evidenceId)||rows[0]||mentioned.values().next().value;
  if (!active) return '<h3>'+L("Evidence")+'</h3><p>'+L("File mentions, references and results from this conversation appear here.")+'</p>';
  // Machine lines (request and checkpoint markers) stay out of the preview (KJ, 2026-12-14).
  const shown=stripCheckpoint(stripMarker(active.body));
  const files=[...new Set(shown.match(filePattern)||[])].slice(0,4);
  const mentions = mentioned.size ? '<h3 class="evidence-list-title">'+L("Mentioned files")+' <span>'+mentioned.size+'</span></h3>'+
    [...mentioned].map(([file,post])=>'<button class="mentioned-file" data-act="inspect-post" data-id="'+esc(post.id)+'" title="'+T("Preview the post mentioning ", "ดูโพสต์ที่พูดถึง ")+esc(file)+'">'+
    '<small>'+esc(file.split(".").at(-1).toUpperCase())+'</small><span>'+esc(file)+'</span>'+icon("right",12)+'</button>').join("") : "";
  return '<div class="evidence-object"><small>'+icon(eventIcons[active.kind],15)+esc(L(kinds[active.kind]||"Post"))+'</small><blockquote>'+esc(shown.slice(0,320))+'</blockquote>'+
    (files.length?'<div class="evidence-files">'+files.map(name=>'<code>'+esc(name)+'</code>').join("")+'</div>':"")+
    '<footer>'+esc(personName(active.author))+'</footer>'+btn(L("Go to message"),"jump-question",{id:active.id,cls:"text-button",tail:"arrow"})+'</div>'+
    mentions+(rows.length ? '<h3 class="evidence-list-title">'+esc(L("Decisions & results"))+' <span>'+rows.length+'</span></h3>' : '')+
    rows.map(post=>'<button type="button" class="evidence-entry" data-act="inspect-post" data-id="'+esc(post.id)+'" aria-pressed="'+(post.id===active.id)+'">'+
      icon(eventIcons[post.kind],15)+'<span><small>'+esc(L(kinds[post.kind]))+' · '+esc(personName(post.author))+'</small><strong translate="no">'+esc(excerpt(post.body)||L(kinds[post.kind]))+'</strong></span></button>').join("");
}

function handoffRecord(message) {
  const context = typeof message.handoffContext === "string" ? message.handoffContext : "";
  if (!context) return "";
  const delivery = {pending:T("Pending delivery","รอส่ง"),sent:T("Sent to session","ส่งถึงเซสชันแล้ว"),copied:T("Prepared to copy","พร้อมให้คัดลอก"),sample:T("Sample handoff","ตัวอย่างการส่งต่องาน"),failed:T("Delivery failed","ส่งไม่สำเร็จ")};
  const outcome = Object.hasOwn(delivery, message.handoffDelivery) ? delivery[message.handoffDelivery] : T("Delivery unknown", "ไม่ทราบผลการส่ง");
  return `<details class="handoff-record" data-expand="${esc(message.id)}"><summary data-focus="handoff-${esc(message.id)}">
    ${icon("right",13)}<strong>${T("Handoff context", "บริบทที่ส่งต่อ")}</strong><span>${outcome}</span></summary><pre>${esc(context)}</pre></details>`;
}

function providerSubmission(message) {
  const values = [
    [message.queuedCount, "queued"],
    [message.deliveredCount, "submitted"],
    [message.uncertainCount, "unconfirmed"],
  ].filter(([count]) => Number.isInteger(count) && count > 0);
  return values.length ? `<small class="delivery-summary">${esc(LF.delivered(values))}</small>` : "";
}

// Slack-style grouping: a post continues the previous one when the same author
// writes again within five minutes, without a reply quote or a new kind badge.
const GROUP_MS = 5 * 60 * 1000;
function dayLabel(ts) {
  const d = new Date(Number(ts)), today = new Date();
  const start = x => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(today) - start(d)) / 86400000);
  if (days === 0) return L("Today");
  if (days === 1) return L("Yesterday");
  return d.toLocaleDateString(chatTh() ? "th-TH" : undefined, { weekday: "long", month: "long", day: "numeric",
    ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) });
}
const dayKey = ts => new Date(Number(ts)).toDateString();
const authorKey = m => m.sessionId || "human:" + (m.author || "");
export function chatAvatar(from, message, me = "") {
  if (from) return '<span class="chat-avatar is-provider" aria-hidden="true">' + agentFace(from, "chat-logo") + "</span>";
  const name = String(personName(message.author) || "?");
  // A post with a session that no longer exists came from a deleted session.
  const gone = message.sessionId ? " is-deleted" : "";
  // A post relayed from another device reads "You · Play Mac B": the initials come from the person,
  // not from the "·" separator or the device name.
  const person = name.split(" · ")[0];
  const mark = personMark(!message.sessionId && message.author === "You" && me ? personName(me) : person);
  return '<span class="human-initial chat-avatar' + gone + '" aria-hidden="true">' + esc(mark) + "</span>";
}
// Blind user 3 #6: an @mention goes out as a question (so the agent gets a turn), but only a
// post that asks something wears the Question badge: a "?" (or a Thai question word), or a
// question picked without any @mention. "Assigned a card to @X" and "@X please review" do not.
const ASKS = /[?？]|(?:ไหม|มั้ย|หรือเปล่า|รึเปล่า|อะไร|ยังไง|อย่างไร|ทำไม|เมื่อไร|เมื่อไหร่|ที่ไหน|ใคร|กี่)/;
export function asksQuestion(message) {
  if (message?.kind !== "question") return false;
  const body = String(message.body || "");
  const first = body.split("\n")[0];
  if (/^Assigned (?:a card|issue #\d+) to @/.test(first)) return false;
  return ASKS.test(body) || !/(^|\s)@[\p{L}\p{N}_.-]+/u.test(body);
}
// Outcome badge (Result / Question / Decision / Reference / Handoff) with its glyph.
function outcomeBadge(kind) {
  const known = safe(kind, kinds, "note");
  return '<span class="outcome" data-outcome="' + known + '">' + icon(eventIcons[known] || "chat", 12) + esc(L(kinds[kind] || kind)) + "</span>";
}
// Files named in a result, decision, reference or handoff become chips that open the Files tab on that post.
const FILE_PATTERN = /[\w./-]+\.(?:html|css|json|md|rs|js|ts|py|tsx|jsx|png|webp|jpe?g|svg|toml|yml|yaml)\b/gi;
function fileChips(message, body) {
  if (!["result","decision","reference","handoff"].includes(message.kind) || !message.id) return "";
  const files = [...new Set(String(body || "").match(FILE_PATTERN) || [])].slice(0, 3);
  return files.length ? '<div class="conv-files">' + files.map(name => '<button type="button" class="conv-file" data-act="open-post-files" data-id="' + esc(message.id) +
    '" title="' + T(`Show ${esc(name)} in Files`, `ดู ${esc(name)} ในไฟล์`) + '">' + icon("file", 14) + '<span>' + esc(name) + '</span></button>').join("") + '</div>' : "";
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
      return lead + '<button type="button" class="mention" data-act="session" data-id="' + esc(who.id) + '" title="' + T("Open ", "เปิด ") + name + '">@' + name + "</button>";
    });
  }).join("");
  return {html: out, me};
}
// Who will actually receive an owner's post, from each recipient's kind of session.
export function deliveryTargets(s, t, message) {
  if (message.recipientId) return [namedSession(s, message.recipientId)].filter(Boolean);
  // Turn-taking: the posting device decided who this is a turn for (ui/turns.js).
  const routed = routedTargets(s, message);
  if (routed) return routed;
  if (message.quoteOf || message.kind === "reply") return [];
  // Same rule as the board (store/collaboration.rs audience): @mentions address only those agents.
  const roster = s.data.sessions.filter(x => x.workspaceId === t.workspaceId && x.name);
  const named = mentionedSessions(message.body, roster);
  const everyone = /(^|[^\w@])@[Ee]veryone(?![\w])/.test(String(message.body || "").replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " "));
  if (named.length && !everyone) return named.map(person => namedSession(s, person.id)).filter(Boolean);
  if (message.sessionId) return [];
  return (s.data.participants || []).filter(p => p.taskId === t.id).map(p => namedSession(s, p.sessionId)).filter(Boolean);
}
function deliveryLine(s, t, message) {
  const targets = deliveryTargets(s, t, message);
  if (!targets.length) return "";
  const live = new Set(s.data.terminalTasks || []);
  const wakes = ["question", "reply"].includes(message.kind) || Boolean(message.recipientId && message.kind !== "note");
  // Blind test #10: when the agent is not running, say so and offer the one button that starts it.
  const start = (person, label, act) => btn(L(label), act, {id: person.id, cls: "text-button delivery-start", glyph: "play", title: L(label) + " · " + person.name});
  // Blind user 3 #6: an agent that gets the post reads the same on every device, "Sent to X ·
  // <its status>" (the one status words both devices share), not "shared with PC" here and
  // "gets a turn" there. Only the warnings (not running, note only) differ by how it runs.
  const sent = person => [statusWords(sessionSignal(person, null)), "ok", "", true];
  // What became of the post: a reply to it, or a later post here that answers nobody else; else
  // seen, when the agent's `century-board wait` went past it (readSeq, this computer's agents only).
  const at = s.thread.indexOf(message);
  const answered = person => s.thread.some((m, i) => i > at && m.sessionId === person.id && !m.deleted && !foldedPost(m) && !isTurnMarker(m) &&
    [m.replyTo, m.quoteOf].every(id => !id || id === message.id));
  const state = person => {
    if (answered(person)) return [T("answered", "ตอบแล้ว"), "ok"];
    const now = running(person);
    // An agent that saw it and then stopped keeps its warning and the button that starts it.
    return !person.roomPeer && message.seq && person.readSeq >= message.seq && !now[2] && sessionSignal(person, null).state !== "offline"
      ? [T("saw it", "เห็นแล้ว") + " · " + statusWords(sessionSignal(person, null)), "maybe"] : now;
  };
  const running = person => {
    const down = sessionSignal(person, null).state === "offline";
    if (person.roomPeer) return down ? [L("Offline") + " · " + roomDeviceLabel(person.roomPeer) + " · " + L("answers when it runs again"), "warn"]
      : sent(person);
    if (person.mode === "managed") return down ? [L("run not started"), "warn", start(person, "Restart run", "reopen-session")]
      : wakes ? sent(person) : [L("inbox only (note)"), "warn"];
    if (isInApp(person)) return live.has("session:" + person.id) ? sent(person) : [L("terminal not running"), "warn", start(person, T("Start terminal", "เริ่มเทอร์มินัล"), "open-session-terminal")];
    if (isNative(person)) return [L("own terminal · answers if on call"), "maybe"];
    return [L("tracked · not run by Century"), "warn", TERMINAL_AGENTS.includes(person.provider) ? start(person, "Run in Century", "run-in-century") : ""];
  };
  return '<div class="delivery-line" aria-label="' + T("Delivery", "วิธีส่ง") + '">' + targets.map(person => {
    const [label, tone, action = "", delivered = false] = state(person);
    if (delivered) return '<span data-tone="' + tone + '">' + esc(LF.sentTo()) + ' <strong>' + esc(person.name) + "</strong> · " + esc(label) + "</span>";
    return '<span data-tone="' + tone + '"><strong>' + esc(person.name) + "</strong> " + esc(label) + action + "</span>";
  }).join("") + "</div>";
}
/**
 * Blind user 2 #14: an issue or card handed to an agent is a brief addressed to it ("Assigned
 * issue #3 to @X: title", then the details and century-board lines). People see the first line;
 * the rest folds under "Brief for X". The agent's inbox still gets the whole message (the
 * channel is how it reaches an agent on another device). Older briefs ("@X Issue #3 is yours:")
 * fold the same way. Returns null for any other post.
 */
export function briefFold(message, body = message?.body) {
  if (message?.kind !== "question") return null;
  const text = String(body || "");
  const nl = text.indexOf("\n");
  const first = nl < 0 ? text : text.slice(0, nl);
  const m = /^Assigned (?:issue #\d+|a card) to @([^:\s]+):/.exec(first) || /^@([^\s:]+) Issue #\d+ is yours:/.exec(first);
  if (!m || nl < 0) return null;
  const rest = text.slice(nl + 1).trim();
  if (!rest) return null;
  return {
    first, agent: m[1], rest,
    render(fmt) {
      const head = fmt(first), more = fmt(rest);
      return {me: head.me || more.me, html: head.html + `<details class="brief-fold"><summary>${esc(LF.briefFor(m[1]))}</summary><div class="brief-fold-body">${more.html}</div></details>`};
    },
  };
}
export function threadRows(s, t) {
  return threadChunks(s, t).map((c) => c.html).join("");
}
/**
 * The conversation as keyed pieces: one per post (its day divider, "New messages" line and
 * article; key = post id) plus "earlier" for the Load earlier button. Joined they are exactly
 * threadRows; app.js patches only the pieces whose HTML changed (thread-reconcile.js). The
 * loading skeleton and the empty state are one unkeyed piece.
 */
export function threadChunks(s, t) {
  const revoked = activeRelay(s)?.revoked && spaceChannelOf(s,t);
  if (s.threadFor !== t.id) return [{key: "", html: sk.region(L("Loading conversation…"), '<div class="sk-thread">' + sk.line(40, "sk-day") +
    sk.MESSAGE_ROWS.map(([n, body]) => sk.messageRow(n, body)).join("") + "</div>")}];
  if (!s.thread.length) return [{key: "", html: noItems(L("Start the conversation"), L("Ask a question or share a file with the agents."))}];
  // Agent requests: answer and outcome posts fold into their request card (requests.js).
  const outcomes = threadOutcomes(s.thread);
  const rows = channelThread(s, t).filter(m => !foldedPost(m) && !isTurnMarker(m));
  // One open question per thread: a second agent's ask card shows inside the open one.
  const joined = new Map(), merged = new Set();
  for (const m of rows) {
    const r = !m.deleted && requestFromPost(s, m, outcomes);
    const host = r?.status === "pending" && r.spec.joins && rows.find(x => x.id === r.spec.joins);
    const hostReq = host && requestFromPost(s, host, outcomes);
    if (hostReq?.status === "pending") {
      joined.set(host.id, [...(joined.get(host.id) || []), {r, provider: namedSession(s, m.sessionId)?.provider}]);
      merged.add(m.id);
    }
  }
  const originals = new Map(rows.filter(m => m.taskId === t.id).map(m => [m.id,m]));
  const mentions = mentionPattern(s, t);
  const lastOwnerPost = [...s.thread].reverse().find(m => !m.sessionId && !m.inputTarget && !foldedPost(m) && !isTurnMarker(m))?.id;
  const unreadMark = newDivider(s, t);
  const inChannel = Boolean(spaceChannelBinding(s.data, t.id));
  const everyone = L(inChannel ? "Everyone in this channel" : "Everyone on task");
  let previous = null;
  // W3 perf: only the newest page of a long conversation is loaded (app.js loadThread).
  const earlier = s.threadMore ? '<div class="thread-earlier">'+btn(L("Load earlier messages"),"thread-earlier",{cls:"button compact",glyph:"clock"})+'</div>' : "";
  const pieces = earlier ? [{key: "earlier", html: earlier}] : [];
  return pieces.concat(rows.filter(m => !merged.has(m.id)).map(message => {
    const from = namedSession(s, message.sessionId), to = namedSession(s, message.recipientId);
    const request = !message.deleted && requestFromPost(s, message, outcomes);
    const checkpoint = !message.deleted && !request && checkpointFromPost(s, message);
    const memory = memoryFromPost(s, message);
    // An agent's ask card quotes the owner's message that asked for it (`re` in its tagged line).
    const parentId = message.quoteOf || message.replyTo || request?.spec?.re;
    const original = originals.get(parentId) || (message.quotePreview?.id === parentId && message.quotePreview?.taskId === t.id ? message.quotePreview : null);
    const parent = !original?.deleted && !message.deleted ? original : null;
    const audience = message.inputTarget ? (message.inputTarget === "you" ? T("You", "คุณ") : message.inputTarget) :
      to?.name || (message.quoteOf || message.replyTo ? personName(parent?.author) || L(inChannel ? "Thread" : "Task thread") : everyone);
    // A reply to a work brief quotes its short first line, not the agent's part (#14).
    const parentText = parent ? quoteText({body:briefFold(parent)?.first || parent.body}) : "";
    const anchor = message.anchor;
    const th = s.settings?.language === "th";
    const where = anchor?.startLine ? " · " + (th ? "บรรทัด " : anchor.endLine === anchor.startLine ? "line " : "lines ") +
      anchor.startLine + (anchor.endLine === anchor.startLine ? "" : "–" + anchor.endLine) : "";
    const quotedLabel = anchor ? (th ? "ความคิดเห็นเกี่ยวกับ " : "Comment on ") + anchor.path.split("/").pop() + where : "";
    const quote = parent ? `<button class="reply-quote" data-act="${anchor ? "jump-anchor" : "jump-question"}" data-id="${esc(anchor ? message.id : parent.id)}" title="${esc(quotedLabel || parentText)}">
      ${icon("corner",12)}<span><strong>${esc(quotedLabel || LF.replyTo(parent.author))}</strong><small>${esc(anchor && !parent.body ? "" : parentText)}</small></span></button>`
      : !message.deleted && (message.quoteOf || message.replyTo) ? `<small class="reply-origin">${icon("corner",12)}<span>${L("Message unavailable")}</span>${original ? "" : `<span aria-hidden="true">·</span>${btn(L("Try again"),"jump-question",{id:parentId,cls:"reply-retry",title:L("Couldn't load the original from the relay. Try again fetches it.")})}`}</small>` : "";
    const raw = memory?.text ?? String(message.body || ""), duplicate = String(message.handoffContext || "").trimEnd();
    const body = duplicate && raw.trimEnd().endsWith(duplicate) ? raw.trimEnd().slice(0,-duplicate.length).trimEnd() : raw;
    const waiting = message.inputTarget === "you" && Boolean(message.inputId) && !message.inputAnswerId;
    const reply = message.inputAnswerId ? '<span class="to-name">'+L("Response recorded")+'</span>' : !revoked && message.kind === "question" && message.id ? btn(L("Reply"), "reply-question", {
      id:message.id, cls:"text-button", glyph:"corner", title:T("Reply to ", "ตอบ ")+String(personName(message.author) || T("the question", "คำถาม")),
      attrs:'aria-label="'+T("Reply to ", "ตอบ ")+esc(personName(message.author))+T(" about ", " เรื่อง ")+esc(excerpt(message.body))+'"',
    }) + (waiting ? '<span class="conv-waiting">' + L("Waiting on you") + (ago(message.createdAt) ? " · " + esc(ago(message.createdAt)) : "") + '</span>' : "") : "";
    const newDay = !previous || dayKey(previous.createdAt) !== dayKey(message.createdAt);
    const plain = message.kind === "note" || message.kind === "reply";
    const fresh = unreadMark(message);
    const continued = !fresh && !newDay && previous && authorKey(previous) === authorKey(message) &&
      Number(message.createdAt) - Number(previous.createdAt) < GROUP_MS && !message.replyTo && !message.quoteOf && plain &&
      (previous.recipientId || "") === (message.recipientId || "");
    previous = message;
    const directed = audience !== everyone;
    const stamp = new Date(Number(message.createdAt)).toLocaleString(chatTh() ? "th-TH" : undefined);
    const actions = reply + providerSubmission(message);
    const fold = !message.deleted && briefFold(message, body);
    // A plain-text option list ("A. … (1) … (2) …, reply with A3 B3"): quick-reply chips.
    const chips = !request && !fold && from ? chipsFor(s.thread, message) : null;
    const extra = (joined.get(message.id) || []).map(({r, provider}) => '<div class="rq-merged">'+requestCard(r, {provider})+'</div>').join("");
    const pages = from && !from.roomPeer && !message.deleted && !request && !checkpoint && !fold
      ? agentPages(body || "",message.localPages) : {text:body,html:""};
    const rendered = message.deleted ? {html: tombstone(s), me: false}
      : request ? {html: requestCard(request, {provider: from?.provider, extra}), me: false}
      : checkpoint ? {html: checkpointCard(s, checkpoint), me: false}
      : fold ? fold.render((text) => mentionize(linkifyMessageLinks(inlineMarkdown(text)), mentions))
      : pages.text ? mentionize(linkifyMessageLinks(inlineMarkdown(pages.text)), mentions) : {html: "", me: false};
    const divider = newDay ? `<div class="chat-day" role="separator" aria-label="${esc(dayLabel(message.createdAt))}"><span>${esc(dayLabel(message.createdAt))}</span></div>` : "";
    const turnHtml = pickChip(s, t, message) + ownerLine(s, t, message) + hopNotice(message);
    const html = divider + fresh + heldWrap(`<article class="message chat-message${continued ? " is-continued" : ""}${from || message.sessionId ? "" : " is-human"}" data-kind="${esc(message.kind)}"${rendered.me && from ? ' data-mentions-me="true"' : ""}${waiting ? ' data-waiting="true"' : ""} data-message="${esc(message.id)}" tabindex="-1">
      <div class="chat-gutter">${continued ? `<time class="chat-hover-time" title="${esc(stamp)}">${esc(time(message.createdAt))}</time>` : chatAvatar(from, message, s.settings?.userName)}</div>
      <div class="chat-main">
        ${quote}<div class="message-meta chat-head"${continued ? " hidden" : ""}><strong>${esc(personName(message.author))}</strong>${from ? `<span class="chat-app">${esc(from.provider)}</span>` : message.sessionId ? '<span class="chat-app is-deleted" title="' + T("This session was deleted", "เซสชันนี้ถูกลบแล้ว") + '">' + esc(L("Deleted")) + '</span>' : ""}${from?.roomPeer ? `<span class="chat-device" title="${esc(roomDeviceLabel(from.roomPeer))}">${esc(from.roomPeer.device)}</span>` : ""}
          <time title="${esc(stamp)}">${esc(time(message.createdAt))}</time>${plain || (message.kind === "question" && !asksQuestion(message)) ? "" : outcomeBadge(message.kind)}${directed ? `<span class="to-name">${icon("arrow",12)}${esc(audience)}</span>` : ""}</div>
        ${pinnedLine(s, message)}${rendered.html}${pages.html}${memory?.html || ""}${chips ? chipsHtml(message, chips, from?.name || message.author) : ""}${attachmentsHtml(message, t.id)}${request ? "" : locatedFilesHtml(message, t.id)}${editedMark(s, message)}${message.deleted || request ? "" : cardChips(s, body) + fileChips(message, body)}${handoffRecord(message)}${message.id === lastOwnerPost ? deliveryLine(s, t, message) : ""}${turnHtml}
        ${actions ? `<div class="thread-actions">${actions}</div>` : ""}
      </div>
      <div class="chat-tools" role="toolbar" aria-label="${T("Message actions", "การทำงานกับข้อความ")}">${!revoked && message.id && !message.deleted ? btn("", "quote-message", {
        id:message.id, cls:"icon-button chan-tool", glyph:"corner", title:LF.replyTo(message.author),
        attrs:'aria-label="'+esc(LF.replyTo(message.author))+'" data-request="'+(request || message.inputId ? "yes" : "")+'"',
      }) : ""}${body && !message.deleted ? btn("", "read-post", {id:message.id, cls:"icon-button read-message", glyph:"open", title:L("Read message"), attrs:'aria-label="'+L("Read message")+'"'}) : ""}${revoked ? "" : memoryTool(s, message, t) + messageTools(s, message)}</div></article>`, request ? {...message, held: false} : message, from?.name || message.author);
    return {key: "m:" + String(message.id ?? ""), html};
  }));
}
export function startupError(error) {
  return (
    '<div class="start-error">' +
    icon("terminal", 27) +
    "<h1>" + T("Century desktop", "Century บนเดสก์ท็อป") + "</h1><p>" +
    esc(error) +
    "</p>" +
    btn(T("Try again", "ลองอีกครั้ง"), "retry", { cls: "button" }) +
    "</div>"
  );
}
