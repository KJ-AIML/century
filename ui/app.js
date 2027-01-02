import { installLocalPages } from "./local-pages.js";
import { installPanelComments } from "./panel-comments.js";
import { icon, esc, avatar, approvalOrigin, projectStages, roomDeviceLabel, setDevicePresence, setAgentWork, shortcutKey, stageWord } from "./visuals.js";
import { renderOnboardingDesk } from "./onboard-variants.js";
import { appSizeOf, installAppSize } from "./app-size.js";
import { settingsPage, readSettings, saveSettings, resetSettings, applySettingsToDom, renderRailProfile, ACCENT_COLORS, THEME_MODES, SETTINGS_PAGES, SURFACES } from "./settings.js";
import { AGENT_PICTURES } from "./faces.js";
import { updateController, updateNotice } from "./updates.js";
import { messageSubmission, newProjectSubmission, newTaskSubmission } from "./forms.js";
import { projects, isGlobal, realProjects } from "./portfolio.js";
import { examples, exampleIds } from "./examples.js";
import { openTaskTerminal, typeInTerminal, reattachTaskTerminal, dropTerminal, terminalState, syncTerminalSignals, terminalOverview, showTerminalDock, configureTerminal, placeTerminal } from "./task-terminal.js";
import { terminalPage } from "./terminal-view.js";
import { sidebarFooter, connectSidebarKeys } from "./sidebar.js";
import { connectWorkbench } from "./workbench-actions.js";
import { connectComposerShortcuts } from "./composer-shortcuts.js";
import { insightsPage } from "./insights.js";
import { connectSessionMenu, closeSessionMenu } from "./session-menu.js";
import { startAsciiMotion } from "./ascii-field.js";
import {
  workspace,
  sessions,
  rail,
  overview,
  inbox,
  board,
  sessionsPage,
  sessionBoardRows,
  draftKey,
  drawer,
  taskEvidence,
  workflowOutline,
  threadChunks,
  logRows,
  startupError,
  TUNABLE,
  tuningOptions,
  mentionedSessions,
  mentionRoster,
  spaceChannelBinding,
} from "./views.js";
import { dialogContent, askDeviceNote } from "./dialogs.js";
import { fillOriginal, isReader, readingSize, readingSizeOptions } from "./reader.js";
import { needsChip, searchLabel, staticWords } from "./shell.js";
import { installBoard } from "./board.js";
import { installNeeds } from "./needs.js";
import { installMembers, insertMention } from "./members.js";
import { installSpaceAdmin, mergeSpaceSummary, isLeftHere, readLeft, markLeft } from "./space-admin.js";
import { installAgentProfile } from "./agent-profile.js";
import { installAgyAccounts } from "./agy-accounts.js";
import { installAgentLibrary } from "./agent-library.js";
import { installContextCare } from "./context-care.js";
import { installFailures } from "./failures.js";
import { installSwap } from "./swap.js";
import { installPaused } from "./paused.js";
import { installFileHistory } from "./file-history.js";
import { installMemory, memoryPage } from "./memory.js";
import { installNight, nightPage } from "./night.js";
import { installColab } from "./colab.js";
import { installComputerScreen } from "./computer-screen.js";
import { autostartNotice } from "./agent-autostart.js";
import { installProjectAdmin } from "./project-admin.js";
import { editActions, conversationMenus } from "./context-actions.js";
import { installPlaceMenu, closePlaceMenu, spaceMenuItems, projectMenuItems } from "./place-menu.js";
import { installChannels } from "./channels.js";
import { installChannelFiles } from "./channel-files.js";
import { renderServerRail, renderSpaceSidebar, renderSpaceStage, renderEmptySpaceSidebar, renderWelcomeEmptyPage, syncSummary, creatorAgents } from "./spaces.js";
import { introActive, introAction, introKey, uniqueAgentName, namesAfterToolPick, summaryAgentName, autoAgentBase } from "./first-run.js";
import { installSetupEdit, folderChoice, layoutOf, reposOf, scanBlocks, scanPlan, othersSetUp, templateChannels, templateDraft, reconcileTemplate } from "./setup-edit.js";
import { installSpaceWork, isRulesFile, syncState } from "./space-work.js";
import { installSpaceCards } from "./space-cards.js";
import { hasActivity, installCardPage } from "./card-page.js";
import { connectAgentLists } from "./agent-lists.js";
import { allCards, hasTaskboard, installAllBoards, stageFor } from "./all-boards.js";
import { personName, setChatLang } from "./chat-th.js";
import { backendText } from "./backend-th.js";
import { syncThaiWrap } from "./thai-wrap.js";
import { installNotify } from "./notify.js";
import { createSyncWatch, createGate, watchList, LOCAL_CHECK_MS, LEGACY_DETAIL_MS, LEGACY_SPACES_MS, SAFETY_MS } from "./sync-watch.js";
import { installAgentWork, readAssignee } from "./agent-work.js";
import { wordHint } from "./words.js";
import { installFirstDay } from "./first-day.js";
import { installTaskMenu } from "./task-menu.js";
import { paletteDialog, paletteItems, scopesHtml, resultsHtml, loadRecent, saveRecent, clearRecent, nextScope, includeSample } from "./search-palette.js";
import { THREAD_PAGE, threadPage, windowFor, mergeThread } from "./thread-window.js";
import { reconcileChunks } from "./thread-reconcile.js";
import { createRefreshGate, viewKey } from "./refresh-gate.js";
import { createChatFollow } from "./chat-follow.js";
import { profileAction } from "./relay-profiles.js";
import { confirmDialog } from "./confirm.js";
import { inviteDevice, joinDevice } from "./device-invite.js";
import { loadDevices } from "./device-access.js";
import { activeRelay, boundSpaces, discoverSpaces, selectedRelay, roomRelay, relayBanner } from "./space-relay.js";
import { heldSpace, localDetail, pendingSpaces, showMigration } from "./relay-migration.js";
import { installChatImages } from "./chat-images.js";
import { answeredHere, installRequests } from "./requests.js";
import { installRunRequests } from "./run-request.js";
import { installReadyCheck } from "./ready-check.js";
import { installAway } from "./away.js";
import { installPhone } from "./phone-notify.js";
import { installRemote } from "./remote-control.js";
import { installCardTransfer } from "./card-transfer.js";
import { installSuggestedCards } from "./suggested-cards.js";
import { agentCards, installTurns } from "./turns.js";
import { installOptionChips } from "./option-chips.js";
import { installLocatedFiles } from "./located-files.js";
import { installSelectMenu } from "./select-menu.js";
import { installProjectFolders, folderMenuResolvers } from "./project-folders.js";
import { installSpaceGroups } from "./space-groups.js";
import { installSwitcher } from "./project-switcher.js";
import { installRightPanel, panelOf, activeSurface } from "./right-panel.js";
import { installTerminalTab } from "./terminal-tab.js";
import { installReviewDiff, openReview } from "./review-diff.js";

const $ = (id) => document.getElementById(id);
// Batch 1 S3 (set up below, painted by paint()).
let folders = null, switcher = null;
// Batch 2 P2: the right panel's Terminal tab (set up below; paint() asks it which terminal to dock).
let terminalTab = null, runRequests = null;
const emptyData = {
  workspaces: [],
  sessions: [],
  tasks: [],
  messages: [],
  requests: [],
  projectStages: [], ideas: [], inputs: [],
};
let saved = {};
try {
  saved = JSON.parse(localStorage.getItem("century-desk-view") || "{}") || {};
} catch {}
const views = { projects, overview, inbox, board, sessions: sessionsPage, examples,
  quotas:insightsPage,costs:insightsPage,tokens:insightsPage,bycard:insightsPage,settings:settingsPage,
  memory: (s) => memoryPage(s),
  night: (s) => nightPage(s),
  space: renderSpaceStage,
  terminal: s => terminalPage(s, terminalOverview()),
  desk: s => {
    if (s.taskId) return "";
    if (s.isEmptyWelcome) return renderWelcomeEmptyPage(s);
    return renderOnboardingDesk(s);
  } };
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const narrowDesk = matchMedia("(max-width: 1050px)");
const compactRail = matchMedia("(min-width: 701px) and (max-width: 940px)");
const railByWidth = {
  wide: saved.railHidden === true,
  // R1 shell: the sidebar stays open at 701–940 px (IA.md: 200 px at 840) unless the user hid it.
  compact: saved.compactSidebarHidden === true,
};
const state = {
  data: emptyData,
  workspaceId: saved.workspaceId && saved.workspaceId !== "sample" ? saved.workspaceId : "",
  allowSample: false,
  view: "desk",
  deskTarget: saved.deskTarget || "",
  deskReturn: null,
  inspectorTab: "evidence",
  inspectorOpen: !narrowDesk.matches,
  evidenceId: "",
  deskFigure: "workflow",
  // The Workbench tab was removed; the Desk always shows the conversation.
  deskMode:"conversation",
  modelCatalog: {},
  worktreeStatus: {},
  chapter:["compose","steps","limits","layout","quotas","costs","tokens"].includes(saved.chapter)?saved.chapter:"compose",
  layoutPreset:saved.layoutPreset||"balanced", paneSizes:saved.paneSizes||{},
  fieldFocus:["soft","outline","hairline","blue"].includes(saved.fieldFocus)?saved.fieldFocus:"soft",
  deskAccent:["ember","blue","graphite"].includes(saved.deskAccent)?saved.deskAccent:"ember",
  readingWidth:Number.isFinite(saved.readingWidth)?Math.max(360,Math.min(960,saved.readingWidth)):780,
  railHidden: compactRail.matches ? railByWidth.compact : railByWidth.wide,
  lastArtifact:saved.lastArtifact||null,
  slowMotion:saved.slowMotion===true, soundCues:saved.soundCues===true, sliderStyle:saved.sliderStyle||"Orbit",
  toolsFor:"",cardTools:{steps:[],files:[]},insights:null,composeTargets:new Map(),quotaOpen:false,
  inboxGlobal: false,
  needsTab: "you",
  needsSel: "",
  checkBack: "",
  sessionTab: "overview",
  projectFilter: "all",
  boardFilter: "all",
  sessionId: saved.sessionId || "",
  taskId: "",
  dialog: null,
  logs: [],
  thread: [],
  inboxFor: "",
  inboxRows: [],
  replyTargets: new Map(),
  logFor: "",
  threadFor: "",
  loaded: false,
  feedFilter: "all",
  exampleId: exampleIds[0],
  exampleStep: 0,
  // The Taskboard (all-boards.js): where, whose cards, and the last details of the other Spaces.
  boardPlace: typeof saved.boardPlace === "string" ? saved.boardPlace : "project", boardPeople: "everyone", boardNew: null, boards: {},
  boardLayout: saved.boardLayout === "list" ? "list" : "board",
  motionOff: saved.motionOff === true,
  readerSize: readingSize(saved.readerSize),
  readerExpanded: saved.readerExpanded === true,
  systemReduced: reducedMotion.matches,
  showOnboarding: true,
  spacesList: [],
  spacesLoadedFor: "",
  activeSpaceId: saved.activeSpaceId || "",
  activeSpaceChannelId: saved.activeSpaceChannelId || "",
  // A Space page that is not a channel ("tools" = Tools & secrets, "settings" = Space settings),
  // and the Space a Needs you view is scoped to (opened from that Space's sidebar).
  spaceSection: saved.activeSpaceId && ["tools", "settings", "memory"].includes(saved.spaceSection) ? saved.spaceSection : "",
  needsSpace: saved.activeSpaceId && saved.needsSpace === saved.activeSpaceId ? saved.needsSpace : "",
  activeSpaceChannelKind: saved.activeSpaceChannelKind || "",
  spaceBoardFilter: "all",
  spaceBoardNew: null,
  spaceDetailError: "",
  spaceDetail: null,
  spaceSelectedFile: "",
  // R6 issues + resources (space-work.js)
  issueFilter: "active", issueSort: "priority", issueSel: "", issueOpen: false,
  spaceSync: {}, resView: "", resDiff: null, resConflicts: {}, resPreview: false, resPreviewText: null,
  resSaveError: "", resNewError: "", resNewFolder: "",
};
const contextByWidth = {wide:true,narrow:false};
compactRail.addEventListener("change", ({ matches }) => {
  railByWidth[matches ? "wide" : "compact"] = state.railHidden;
  state.railHidden = railByWidth[matches ? "compact" : "wide"];
  if (state.loaded) paint();
});
narrowDesk.addEventListener("change",({matches})=>{
  contextByWidth[matches?"wide":"narrow"] = state.inspectorOpen;
  state.inspectorOpen = contextByWidth[matches?"narrow":"wide"];
  if(state.loaded) paint();
});
function applyReadingSize(size) {
  state.readerSize = readingSize(size);
  document.documentElement.dataset.readingSize = String(state.readerSize);
  for(const control of document.querySelectorAll('select[data-change="reader-size"]')) {
    control.value = String(state.readerSize);
  }
}
$("app-text-size").innerHTML = readingSizeOptions(state.readerSize);
applyReadingSize(state.readerSize);
applySettingsToDom(state);
$("appearance")?.addEventListener("change", (e) => {
  const mode = e.target?.value;
  state.settings = ["dark", "light", "system"].includes(mode)
    ? saveSettings({ themeMode: mode })
    : readSettings();
  if (state.loaded) paint();
});
document.querySelector("details.rail-group")?.addEventListener("toggle", (e) => {
  if (e.isTrusted) e.currentTarget.dataset.userToggled = "1";
});
function setMotionPreference() {
  document.documentElement.dataset.motion = state.motionOff || state.systemReduced ? "off" : "on";
}
setMotionPreference();
reducedMotion.addEventListener("change", () => {
  state.systemReduced = reducedMotion.matches;
  setMotionPreference();
  paint();
});
const drafts = new Map(),
  locks = new Set(),
  expandedHandoffs = new Set();
let unlisten,
  activeRefresh,
  refreshAgain = false,
  refreshTimer,
  noticeTimer,
  detailGeneration = 0,
  lastSnapshot = "",
  dueMinute = -1;

/** Century starts only the agents of the project used last when it opens (store/paused.rs). */
let projectHere = "";
function noteProject() {
  const space = state.activeSpaceId && (state.data?.localSpaces?.spaces || []).find((x) => x.spaceId === state.activeSpaceId);
  const id = space?.workspaceId || state.workspaceId;
  if (!id || id === projectHere || !state.data?.workspaces?.some((w) => w.id === id && !w.sample)) return;
  projectHere = id;
  invoke("desktop.projectHere", { workspaceId: id }).catch(() => {});
}

function saveView() {
  noteProject();
  try {
    localStorage.setItem(
      "century-desk-view",
      JSON.stringify({
        workspaceId: state.workspaceId,
        activeSpaceId: state.activeSpaceId,
        activeSpaceChannelId: state.activeSpaceChannelId,
        activeSpaceChannelKind: state.activeSpaceChannelKind,
        spaceSection: state.spaceSection || "",
        needsSpace: state.needsSpace || "",
        view: state.view,
        deskTarget: state.deskTarget,
        deskMode: state.deskMode, chapter:state.chapter, layoutPreset:state.layoutPreset, paneSizes:state.paneSizes,
        railHidden: compactRail.matches ? railByWidth.wide : state.railHidden,
        compactSidebarHidden: compactRail.matches ? state.railHidden : railByWidth.compact,
        lastArtifact:state.lastArtifact,
        fieldFocus:state.fieldFocus,deskAccent:state.deskAccent,readingWidth:state.readingWidth,
        slowMotion:state.slowMotion, soundCues:state.soundCues, sliderStyle:state.sliderStyle,
        sessionId: state.sessionId,
        motionOff: state.motionOff,
        boardLayout: state.boardLayout,
        boardPlace: state.boardPlace,
        readerSize: state.readerSize,
        readerExpanded: state.readerExpanded,
      }),
    );
  } catch {}
}
function canInvoke() {
  return Boolean(window.__TAURI__?.core?.invoke);
}
const invoke = (op, payload = {}) =>
  window.__TAURI__.core.invoke("dispatch", { op, payload });
const rawError = (err) => (typeof err === "string" ? err : err?.message || "");
// A message from the backend is English: say the known ones in the app language.
// The page of a Space board card (card-page.js), set once the app is wired.
let cardPages = null, taskboard = null;
const detailError = (err) => backendText(rawError(err)) || tr("The operation could not be completed.", "ทำรายการนี้ไม่สำเร็จ");
// English / Thai copy for toasts, following Settings > Language.
const tr = (en, th) => (state.settings?.language === "th" ? th : en);
const updates = updateController({
  state, invoke,
  storage: { getItem: key => localStorage.getItem(key), setItem: (key, value) => localStorage.setItem(key, value) },
  repaint() {
    if (state.view === "settings" && state.settingsPage === "about") paint();
    else patch($("update-notice"), updateNotice(state.updates, tr));
  },
  showInstall() {
    if (state.view === "settings" && state.settingsPage === "about") return;
    state.settingsPage = "about";
    navigate("settings");
  },
});
function announce(message, error = false, holdMs, action) {
  const notice = $("notice");
  notice.textContent = message;
  // R6: an optional action (e.g. Review after a sync with conflicts), values set as text/attributes.
  if (action?.act) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "notice-act";
    b.dataset.act = action.act;
    if (action.id) b.dataset.id = action.id;
    b.textContent = action.label;
    notice.append(" ", b);
  }
  notice.classList.toggle("is-error", error);
  // QA play O7: never over the composer (its Post button sits bottom-right like the notice).
  const composer = [...document.querySelectorAll(".card-composer")].find((el) => el.getClientRects().length && !el.closest("[hidden]"));
  const top = composer?.getBoundingClientRect().top;
  if (top > 0 && top < innerHeight) notice.style.bottom = `${Math.round(innerHeight - top + 8)}px`;
  else notice.style.removeProperty("bottom");
  notice.hidden = false;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(
    () => {
      notice.hidden = true;
    },
    holdMs || (error ? 7100 : 3300),
  );
}
function showError(err) {
  const text = detailError(err),
    region = $("modal-error");
  if ($("modal").open && region) {
    region.textContent = text;
    region.hidden = false;
  } else announce(text, true);
}
function rememberFocus(el) {
  if (!el || el === document.body) return null;
  if (el.id) return "#" + CSS.escape(el.id);
  const parts = [
    "draft",
    "focus",
    "message",
    "act",
    "id",
    "view",
    "change",
    "task",
    "run",
    "allow",
    "mode",
    "stage",
    "filter",
    "format",
    "layout",
  ]
    .filter((k) => el.dataset?.[k] !== undefined)
    .map((k) => "[data-" + k + '="' + CSS.escape(el.dataset[k]) + '"]');
  if (parts.length) return el.tagName.toLowerCase() + parts.join("");
  if (el.name)
    return el.tagName.toLowerCase() + '[name="' + CSS.escape(el.name) + '"]';
  return null;
}
function patch(node, html, fill) {
  if (!node) return false;
  if (node._html === html) {
    fill?.(node);
    return false;
  }
  const active = node.contains(document.activeElement)
      ? document.activeElement
      : null,
    focus = rememberFocus(active);
  const selection =
    active && typeof active.selectionStart === "number"
      ? [active.selectionStart, active.selectionEnd]
      : null;
  const offsets = new Map(
    [...node.querySelectorAll("[data-scroll]")].map((el) => [
      el.dataset.scroll,
      [
        el.scrollTop,
        el.scrollHeight - el.clientHeight - el.scrollTop < 4,
        el.scrollLeft,
      ],
    ]),
  );
  for (const detail of node.querySelectorAll("details[data-expand]")) {
    if (detail.open) expandedHandoffs.add(detail.dataset.expand);
    else expandedHandoffs.delete(detail.dataset.expand);
  }
  node.innerHTML = html;
  node._html = html;
  fill?.(node);
  for (const detail of node.querySelectorAll("details[data-expand]"))
    detail.open = expandedHandoffs.has(detail.dataset.expand);
  for (const input of node.querySelectorAll("[data-draft]"))
    if (drafts.has(input.dataset.draft)) {
      const value = drafts.get(input.dataset.draft);
      if (
        input.tagName !== "SELECT" ||
        [...input.options].some((o) => o.value === value)
      )
        input.value = value;
    }
  for (const el of node.querySelectorAll("[data-scroll]")) {
    const record = offsets.get(el.dataset.scroll);
    if (record) {
      el.scrollTop = record[1] && el.dataset.follow !== "off" ? el.scrollHeight : record[0];
      el.scrollLeft = record[2];
    }
  }
  if (focus) {
    const restored = node.querySelector(focus);
    if (restored) {
      restored.focus({ preventScroll: true });
      if (selection && typeof restored.setSelectionRange === "function")
        restored.setSelectionRange(...selection);
    }
  }
  return true;
}
// The open conversation: only the posts whose HTML changed are rebuilt (thread-reconcile.js).
// What patch() keeps for a whole root (focus and caret, open handoff details, drafts, scroll
// offsets) is kept here for the posts that are replaced; untouched posts keep their nodes.
function elementsIn(nodes, selector) {
  const out = [];
  for (const n of nodes) {
    if (n.nodeType !== 1) continue;
    if (n.matches(selector)) out.push(n);
    out.push(...n.querySelectorAll(selector));
  }
  return out;
}
function patchThread(node, chunks) {
  let focus = null, selection = null, offsets = new Map();
  return reconcileChunks(node, chunks, {
    full: (el, html) => patch(el, html),
    before(nodes) {
      const active = document.activeElement;
      if (active && nodes.some((n) => n === active || n.contains?.(active))) {
        focus = rememberFocus(active);
        selection = typeof active.selectionStart === "number" ? [active.selectionStart, active.selectionEnd] : null;
      }
      for (const el of elementsIn(nodes, "[data-scroll]"))
        offsets.set(el.dataset.scroll, [el.scrollTop, el.scrollHeight - el.clientHeight - el.scrollTop < 4, el.scrollLeft]);
      for (const detail of elementsIn(nodes, "details[data-expand]")) {
        if (detail.open) expandedHandoffs.add(detail.dataset.expand);
        else expandedHandoffs.delete(detail.dataset.expand);
      }
    },
    after(nodes) {
      for (const detail of elementsIn(nodes, "details[data-expand]"))
        detail.open = expandedHandoffs.has(detail.dataset.expand);
      for (const input of elementsIn(nodes, "[data-draft]"))
        if (drafts.has(input.dataset.draft)) {
          const value = drafts.get(input.dataset.draft);
          if (input.tagName !== "SELECT" || [...input.options].some((o) => o.value === value)) input.value = value;
        }
      for (const el of elementsIn(nodes, "[data-scroll]")) {
        const record = offsets.get(el.dataset.scroll);
        if (record) {
          el.scrollTop = record[1] && el.dataset.follow !== "off" ? el.scrollHeight : record[0];
          el.scrollLeft = record[2];
        }
      }
      if (focus) {
        const restored = node.querySelector(focus);
        if (restored) {
          restored.focus({ preventScroll: true });
          if (selection && typeof restored.setSelectionRange === "function") restored.setSelectionRange(...selection);
        }
      }
    },
  });
}
// A repaint of the whole sheet (header, composer, typing line) writes an empty #thread: the
// conversation already on screen moves into it instead of being rebuilt from scratch.
function keepThread(sheet, thread) {
  const fresh = sheet.querySelector("#thread");
  if (!thread || !fresh || fresh === thread || fresh.firstChild || !thread._chunks) return;
  if (fresh.attributes.length !== thread.attributes.length ||
    [...fresh.attributes].some((a) => thread.getAttribute(a.name) !== a.value)) return;
  fresh.replaceWith(thread);
}
let refreshTimerGated = true;
function notifyChanged({ gated = false } = {}) {
  if (!gated) refreshTimerGated = false;
  if (refreshTimer || document.hidden) return;
  if (gated) refreshTimerGated = true;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    const quiet = refreshTimerGated;
    refreshTimerGated = true;
    refresh({ gated: quiet }).catch(showError);
  }, 60);
}
function ensureSelected() {
  const current = workspace(state);
  if (!current || (current.sample && !state.allowSample)) {
    state.workspaceId = realProjects(state.data)[0]?.id || "";
  }
  if (!sessions(state).some((x) => x.id === state.sessionId))
    state.sessionId = sessions(state)[0]?.id || "";
  if (state.taskId && !state.data.tasks.some((t) => t.id === state.taskId))
    closeSheet();
  if (state.view === "desk") {
    if (state.showOnboarding) {
      if (state.taskId) closeSheet();
      return;
    }
    const group = state.data.tasks.filter(t=>t.workspaceId===state.workspaceId);
    const choice = group.find(t=>t.id===state.deskTarget) ||
      group.sort((a,b)=>b.updatedAt-a.updatedAt)[0];
    if (state.taskId !== (choice?.id || "")) {
      state.taskId = choice?.id || "";
      state.deskTarget = state.taskId;
      state.threadFor = "";
      state.thread = [];
      state.inspectorTab = "evidence";
      state.evidenceId = "";
      state.deskFigure = "workflow";
    }
  }
}
let attentionId = "";
let attentionSince = 0;

function restoreAttentionMotion() {
  const card = document.querySelector(".attention-card[data-active]");
  if (!card) return;
  const now = performance.now();
  if (attentionId !== card.dataset.requestId) {
    attentionId = card.dataset.requestId;
    attentionSince = now;
    return;
  }
  // New board posts can replace the overview while the same request is pending.
  // Continue its one pass from the original time on the new DOM element.
  for (const animation of card.querySelector("[data-beam]").getAnimations())
    animation.currentTime = now - attentionSince;
}
let membersUi = null;
let chatImages = null;
let notifier = null;
let channelsUi = null;
let channelFilesUi = null;
function paint() {
  if (!state.loaded) return;
  patch($("update-notice"), updateNotice(state.updates, tr));
  setDevicePresence(state.activeSpaceId ? state.spaceDetail?.devices : []);
  // The last Space read (ids are session ids, so Home's agents table can say what they work on).
  setAgentWork(state.spaceDetail);
  setChatLang(state);
  syncThaiWrap(state.settings);
  const hasRealProjects = (state.data.workspaces || []).some((w) => !w.sample);
  const emptyWelcome =
    !state.activeSpaceId &&
    !hasRealProjects &&
    state.view === "desk" &&
    !state.taskId &&
    !state.forceLocalStudio;
  state.isEmptyWelcome = emptyWelcome;
  document.body.classList.toggle("rail-hidden",state.railHidden);
  document.body.classList.toggle("in-space", Boolean(state.activeSpaceId));
  document.body.classList.toggle("empty-welcome", emptyWelcome);
  // R11: the three Table intro screens take the whole window under the title bar.
  document.body.classList.toggle("first-run-intro", state.view === "desk" && introActive(state));
  document.querySelector(".topbar .rail-toggle")?.setAttribute("aria-expanded",String(matchMedia("(min-width:701px)").matches ? !state.railHidden : document.body.classList.contains("rail-open")));
  $("app-version").textContent = state.data.appVersion || "";
  // The title-bar search button is static markup: follow the language (blind test 2 #15).
  const searchBtn = document.querySelector(".search-trigger");
  staticWords(state.settings?.language === "th");
  if (searchBtn) {
    const words = searchLabel(state);
    if (searchBtn.getAttribute("aria-label") !== words) {
      searchBtn.setAttribute("aria-label", words);
      searchBtn.title = state.settings?.language === "th" ? "หาโปรเจกต์ งาน เซสชัน หรือคำขอ" : "Find a project, task, session or request";
      const text = searchBtn.querySelector("span:not([data-icon])");
      if (text) text.textContent = words;
    }
  }
  if (!workspace(state) && !isGlobal(state) && !(state.view === "board" && hasTaskboard(state)) && !["desk","quotas","costs","tokens","bycard","settings","space"].includes(state.view)) state.view = "projects";
  if ($("server-rail")) patch($("server-rail"), renderServerRail(state));
  if ($("needs-chip")) patch($("needs-chip"), emptyWelcome ? "" : needsChip(state));
  if ($("space-rail")) {
    const showSpaceRail = Boolean(state.activeSpaceId) || emptyWelcome;
    $("space-rail").hidden = !showSpaceRail;
    if (state.activeSpaceId) patch($("space-rail"), renderSpaceSidebar(state));
    else if (emptyWelcome) patch($("space-rail"), renderEmptySpaceSidebar(state));
  }
  const nav = rail(state);
  patch($("nav"), nav.nav);
  patch($("rail-sessions"), nav.peers);
  const sessGroup = $("rail-sessions")?.closest("details.rail-group"), agentsWord = sessGroup?.querySelector("summary > span");
  if (agentsWord) agentsWord.title = wordHint("agent");
  if (sessGroup && sessions(state).length > 0 && !sessGroup.dataset.userToggled) {
    sessGroup.open = true;
  }
  patch($("rail-tasks"), nav.cards);
  // Batch 1 S3: PROJECTS with folders (this device only) and the Ctrl+P switcher.
  if (folders) { patch($("rail-projects"), folders.html(state)); switcher.refresh(); }
  const customCrumbs = state.activeSpaceId && state.spaceDetail?.space
    ? (() => {
        const sp = state.spaceDetail.space;
        const th = state.settings?.language === "th";
        // Pages that are not a channel say what they are (Tools & secrets used to read "share-resources").
        const page = state.view === "inbox" && state.needsSpace === sp.id ? [icon("inbox", 12), th ? "รอคุณอยู่" : "Needs you"]
          : state.view === "space" && state.spaceSection === "tools" ? [icon("key", 12), th ? "เครื่องมือและความลับ" : "Tools & secrets"]
          : state.view === "space" && state.spaceSection === "settings" ? [icon("settings", 12), th ? "ตั้งค่า Space" : "Space settings"]
          : state.view === "space" && state.spaceSection === "memory" ? [icon("bookmark", 12), th ? "ความจำของโปรเจกต์" : "Project memory"] : null;
        if (page) return `<span class="crumb-root">${esc(sp.name)}</span><span class="crumb-sep" aria-hidden="true">›</span><span class="crumb-cur">${page[0]} ${esc(page[1])}</span>`;
        const ch = (state.spaceDetail.channels || []).find((c) => c.id === state.activeSpaceChannelId);
        // R6: stroke icons instead of the emoji glyphs; chat channels keep "#".
        const glyph = ch ? (["board", "issues", "resources"].includes(ch.kind) ? icon(ch.kind === "board" ? "board" : ch.kind === "issues" ? "flag" : "box", 12) : "#") : "";
        return `<span class="crumb-root">${esc(sp.name)}</span>${ch ? `<span class="crumb-sep" aria-hidden="true">›</span><span class="crumb-cur mono">${glyph} ${esc(ch.name)}</span>` : ""}`;
      })()
    : emptyWelcome
      ? `<span class="crumb-root">Century</span><span class="crumb-sep" aria-hidden="true">›</span><span class="crumb-cur">${state.settings?.language === "th" ? "เริ่มต้น" : "Welcome"}</span>`
      : nav.crumbs;
  patch($("crumbs"), customCrumbs);
  patch($("desk-presence"), nav.presence);
  patch($("rail-profile"), sidebarFooter(state));
  patch($("space-relay-banner"), state.view === "space" ? relayBanner(state) : "");
  const viewChanged = document.body.dataset.screen !== state.view;
  document.body.dataset.screen = state.view;
  $("page").hidden = state.view === "desk" && Boolean(state.taskId);
  if (patch($("page"), views[state.view](state))) {
    if (viewChanged) {
      const pageEl = $("page");
      pageEl.dataset.viewEnter = "";
      clearTimeout(pageEl._viewEnterTimer);
      pageEl._viewEnterTimer = setTimeout(() => delete pageEl.dataset.viewEnter, 360);
    }
    if (state.view === "overview" || (state.view === "desk" && !state.taskId)) restoreAttentionMotion();
  }
  cardPages?.sync();
  taskboard?.sync();
  paintLogs();
  if (state.view === "sessions") {
    const chosen = state.data.sessions.find(x => x.id === state.sessionId);
    if (chosen && TUNABLE.includes(chosen.provider)) loadCatalog(chosen.provider);
    if (chosen && chosen.worktree) loadWorktreeStatus(chosen.id);
  }
  if (state.taskId) {
    const t = state.data.tasks.find((x) => x.id === state.taskId);
    if (t) {
      const shown = $("thread");
      patch($("sheet"), drawer(state, t), (sheet) => { keepThread(sheet, shown); paintThread(false); });
      if (!$("sheet").open && state.view==="desk") $("sheet").show();
      // After the sheet's own scroll restore, which would undo a follow made while it painted.
      chatFollow.after();
      focusThreadPost(t.id);
    }
  } else chatFollow.after();
  state.paintPanelComments?.();
  state.paintLocalPages?.();
  state.paintComputer?.();
  workbench.render();
  state.boardAfterPaint?.();
  placeTerminal({view:state.view, taskId:state.view === "desk" ? state.taskId : "", right:(state.view === "desk" ? terminalTab?.afterPaint() : state.view === "inbox" ? runRequests?.afterPaint() : "") || ""});
  membersUi?.sync();
  channelsUi?.sync();
  channelFilesUi?.sync();
  if (["approval", "input", "workspaces", "choose-session", "project-target", "members"].includes(state.dialog?.type))
    paintDialog();
}
function paintLogs() {
  const el = $("logs");
  if (!el) return;
  const atEnd = el.scrollHeight - el.clientHeight - el.scrollTop < 7;
  if (patch(el, logRows(state)) && atEnd) el.scrollTop = el.scrollHeight;
}
let pendingThreadPost = "";
// Blind user 2 #13: the conversation lands at its newest posts and follows new ones (chat-follow.js).
const chatFollow = createChatFollow({ state, pending: () => pendingThreadPost });
document.addEventListener("scroll", (e) => chatFollow.onScroll(e), true);
// W3 perf: a conversation shows its newest THREAD_PAGE posts; "Load earlier messages" adds a page.
// Long channels (10k posts) no longer fetch, build and diff the whole history on every refresh.
const threadWindow = {taskId: "", limit: THREAD_PAGE};
// The rows last read for the open conversation and their hashes: the next read sends the
// hashes (`known`) and gets back only new or changed rows (controller/board_rev.rs).
let threadCache = {taskId: "", rows: [], hashes: null}, threadTicket = 0;
async function readThread(id, limit) {
  const ticket = ++threadTicket;
  const cached = threadCache.taskId === id && threadCache.hashes ? threadCache : null;
  let merged = mergeThread(cached, await invoke("task.thread", {taskId: id, limit, known: cached?.hashes || {}}));
  // A reply naming a row this window does not hold (a read raced another): read it in full.
  if (!merged) merged = mergeThread(null, await invoke("task.thread", {taskId: id, limit, known: {}}));
  if (!merged) throw new Error(tr("The conversation could not be read.", "อ่านบทสนทนาไม่ได้"));
  // A later read already applied (or is on its way): this older answer must not overwrite it.
  if (ticket !== threadTicket) return null;
  threadCache = {taskId: id, rows: merged.rows, hashes: merged.hashes};
  return merged.rows;
}
async function loadThread(id) {
  if (threadWindow.taskId !== id) Object.assign(threadWindow, {taskId: id, limit: THREAD_PAGE});
  const rows = await readThread(id, threadWindow.limit + 1);
  if (!rows || threadWindow.taskId !== id) return null;
  const result = threadPage(rows, threadWindow.limit);
  // A jump (search, notification) to a post older than the window widens it to reach that post.
  const target = pendingThreadPost;
  if (target && result.more && !result.thread.some((m) => m.id === target)) {
    const all = await invoke("task.thread", {taskId: id});
    if (threadWindow.taskId !== id) return null;
    threadWindow.limit = windowFor(all, target, threadWindow.limit);
    return threadPage(all, threadWindow.limit);
  }
  return result;
}
async function loadEarlierThread() {
  const id = state.taskId;
  if (!id || state.threadFor !== id || !state.threadMore) return;
  // Keep the first visible post where it is while older posts are added above it.
  const scroller = $("thread")?.closest(".sheet-scroll");
  const top = scroller?.getBoundingClientRect().top ?? 0;
  const anchor = [...($("thread")?.querySelectorAll("[data-message]") || [])].find((el) => el.getBoundingClientRect().bottom > top);
  const offset = anchor ? anchor.getBoundingClientRect().top - top : 0;
  threadWindow.limit += THREAD_PAGE;
  const page = await loadThread(id);
  if (!page || state.taskId !== id) return;
  state.thread = page.thread;
  state.threadMore = page.more;
  paintThread(false);
  const again = anchor && $("thread")?.querySelector('[data-message="' + CSS.escape(anchor.dataset.message) + '"]');
  if (again && scroller) scroller.scrollTop += again.getBoundingClientRect().top - (scroller.getBoundingClientRect().top + offset);
  // The button keeps focus (patch restores it) until the whole history is shown; then the oldest post takes it.
  if (!page.more) $("thread")?.querySelector("[data-message]")?.focus({preventScroll: true});
}
function paintThread(focus = true) {
  const t = state.data.tasks.find((x) => x.id === state.taskId);
  if (!t) return;
  patchThread($("thread"), threadChunks(state, t));
  patch($("task-evidence"), taskEvidence(state, t));
  if ($("workflow-outline")) patch($("workflow-outline"), workflowOutline(state, t));
  chatFollow.after();
  if (focus) focusThreadPost(t.id);
  notifier?.sight?.();
}
function focusThreadPost(id) {
  if (!pendingThreadPost || state.threadFor !== id || !$("sheet").open) return;
  const post = $("thread")?.querySelector('[data-message="' + CSS.escape(pendingThreadPost) + '"]');
  pendingThreadPost = "";
  if (post) {
    post.closest("details:not([open])")?.setAttribute("open", "");
    post.scrollIntoView({block:"center"});
    post.focus({preventScroll:true});
  }
}
function paintDialog() {
  if (!state.dialog) return;
  const modal = $("modal");
  modal.classList.toggle("reader-modal", isReader(state.dialog));
  modal.classList.toggle("reader-expanded", isReader(state.dialog) && state.readerExpanded);
  modal.classList.toggle(
    "wide-modal",
    ["search", "context", "connection"].includes(state.dialog.type),
  );
  modal.classList.toggle("space-wizard-modal", state.dialog.type === "space-onboard");
  const content = dialogContent(state);
  if (patch(modal, content, isReader(state.dialog) ? node => fillOriginal(node,state.dialog.sourceText) : undefined) &&
    state.dialog.type === "new-session") fillSessionTuning();
  if (state.dialog.type === "search") paintPalette();
}
async function loadDetails() {
  const gen = ++detailGeneration;
  const id = state.taskId,
    sid = state.sessionId;
  const calls = [];
  calls.push(workbench.load(id,state.workspaceId,()=>gen===detailGeneration));
  if (id)
    calls.push(
      loadThread(id).then((page) => {
        if (page && gen === detailGeneration && state.taskId === id) {
          state.thread = page.thread;
          state.threadMore = page.more;
          state.threadFor = id;
          paintThread();
        }
      }),
    );
  if (state.view === "sessions" && sid)
    calls.push(
      invoke("session.logs", { sessionId: sid, preview: true }).then((logs) => {
        if (
          gen === detailGeneration &&
          state.view === "sessions" &&
          state.sessionId === sid
        ) {
          state.logs = logs;
          state.logFor = sid;
          paintLogs();
        }
      }),
    );
  if (state.view === "sessions" && sid && Array.isArray(state.data.participants)) {
    calls.push(invoke("session.inbox", {sessionId: sid}).then(rows => {
      if (gen !== detailGeneration || state.view !== "sessions" || state.sessionId !== sid) return;
      state.inboxRows = rows;
      state.inboxFor = sid;
      const session = sessions(state).find(person => person.id === sid);
      if (session) patch($("session-board-messages"), sessionBoardRows(state, session));
    }));
  }
  await Promise.all(calls);
}
let shownAutostart = "";
// Idle ticks are gated (refresh-gate.js): they refresh in full only when the board, the
// clock's minute or what the window shows moved. Every other refresh is full.
const refreshGate = createRefreshGate();
let refreshFull = false;
async function refresh({ gated = false } = {}) {
  if (!canInvoke()) return;
  if (activeRefresh) {
    refreshAgain = true;
    if (!gated) refreshFull = true;
    return activeRefresh;
  }
  refreshFull = !gated;
  activeRefresh = (async () => {
    do {
      refreshAgain = false;
      const full = refreshFull;
      refreshFull = false;
      const view = viewKey(state);
      if (!full && state.loaded) {
        const rev = await invoke("board.rev", {}).then((r) => r?.rev, () => "");
        if (!refreshGate.due({ rev, minute: Math.floor(Date.now() / 60000), view })) {
          await workbench.idle(state.taskId, state.workspaceId, () => true);
          continue;
        }
      }
      // R8: Home is the Overview and the Desk without an open task; both get the signal scope.
      const home = state.view === "overview" || (state.view === "desk" && !state.taskId);
      // Archived cards show only in the Board's Archived section, so other views skip them.
      const onBoard = ["board","desk"].includes(state.view);
      const scope = !state.workspaceId ? {archivedWorkspace: false} : {
        ...(home ? {signalWorkspace: state.workspaceId} : {}),
        ...(onBoard ? {boardWorkspace: state.workspaceId} : {}),
        archivedWorkspace: onBoard ? state.workspaceId : false,
      };
      const result = await invoke("snapshot", scope);
      // The rev was read before the data: kept out of the digest, which compares only the data.
      const rev = result?.boardRev || "";
      if (result) delete result.boardRev;
      const digest = JSON.stringify(result),
        minute = Math.floor(Date.now() / 60000);
      refreshGate.mark({ rev, minute, view });
      if (!state.loaded || digest !== lastSnapshot || dueMinute !== minute) {
        state.data = result;
        lastSnapshot = digest;
        dueMinute = minute;
        state.loaded = true;
        ensureSelected();
        paint();
      }
      syncTerminalSignals(state.data.terminalSignals || {});
      // Auto-resume on launch: one notice for the agents Century started again (or could not).
      noteProject();
      const resumed = autostartNotice(state.data.autostart, state.settings?.language === "th", shownAutostart);
      if (resumed) {
        shownAutostart = resumed.key;
        announce(resumed.text, resumed.error, resumed.error ? 12000 : 8000);
      }
      // The sidebar Terminal row shows the dock's signals, which only change after the sync above.
      if (state.loaded && !state.activeSpaceId) patch($("nav"), rail(state).nav);
      await loadDetails();
      loadSpacesList().catch(() => {});
      notifier?.afterRefresh().catch(() => {});
    } while (refreshAgain);
  })();
  try {
    await activeRefresh;
  } finally {
    activeRefresh = null;
  }
}
function closeRail() {
  document.body.classList.remove("rail-open");
  document.querySelector(".rail-shade").hidden = true;
}
function deskOrigin() {
  return {view:state.view, workspaceId:state.workspaceId, sessionId:state.sessionId, inboxGlobal:state.inboxGlobal};
}
function navigate(view, options = {}) {
  if (!Object.hasOwn(views, view)) return;
  workbench.dismiss();
  if (view === "desk" && state.view !== "desk") state.deskReturn = options.origin || deskOrigin();
  if (view === "settings" && state.view !== "settings") state.settingsReturn = state.view;
  closeModal();
  closeSheet();
  closeRail();
  const fromGlobal = isGlobal(state);
  state.view = view;
  state.inboxGlobal = view === "inbox" && (options.inboxGlobal ?? fromGlobal);
  ensureSelected();
  saveView();
  paint();
  $("page").scrollTop = 0;
  loadDetails().catch(showError);
  if (["overview","board","desk"].includes(view)) notifyChanged();
}
function switchWorkspace(id, view = "desk") {
  const target = state.data.workspaces.find((w) => w.id === id);
  if (!target) return;
  const origin = deskOrigin();
  if (state.workspaceId !== id) state.boardFilter = "all";
  // "Open this project's board" means that board, not the one of every Space.
  if (view === "board") state.boardPlace = "project";
  state.allowSample = Boolean(target.sample);
  state.showOnboarding = true;
  state.workspaceId = id;
  state.sessionId = "";
  state.logFor = "";
  state.logs = [];
  navigate(view, {origin});
}
/** Blind user 3 #2: the agent's dialog in the open Space, when the session is one of its agents. */
function openSpaceAgent(id) {
  if (state.view !== "space" && !(state.activeSpaceId && document.body.classList.contains("in-space"))) return false;
  const detail = state.spaceDetail;
  if (!state.activeSpaceId || detail?.space?.id !== state.activeSpaceId || !id) return false;
  const session = state.data.sessions.find((x) => x.id === id);
  const listed = (detail.devices || []).find((dev) => (dev.agents || []).some((a) => a.id === id));
  const mine = session && session.workspaceId === detail.local?.workspaceId;
  if (!listed && !mine && !session?.roomPeer) return false;
  closeRail();
  openDialog({ type: "space-admin-agent", spaceId: state.activeSpaceId, agentId: id, name: session?.name || "",
    device: listed?.deviceName || session?.roomPeer?.device || "" });
  return true;
}

function openSession(id) {
  const item = state.data.sessions.find((x) => x.id === id);
  if (!item) return;
  state.workspaceId = item.workspaceId;
  if (id !== state.sessionId) {
    state.logs = [];
    state.logFor = "";
    state.inboxFor = "";
    state.inboxRows = [];
  }
  state.sessionId = id;
  // Sessions is a Local page: leave the Space (its sidebar and crumbs said the Space while the
  // page showed Local Sessions).
  leaveSpaceContext();
  navigate("sessions");
}
function leaveSpaceContext() {
  state.activeSpaceId = "";
  state.activeSpaceChannelId = "";
  state.spaceSection = "";
  state.needsSpace = "";
}
function openTask(id, at = "") {
  const item = state.data.tasks.find((x) => x.id === id);
  if (!item) return;
  // A card opens in its own place: a Space #channel under its Space, a Local card under Local.
  const bound = (state.data.localSpaces?.channels || []).find((c) => c.localTaskId === id);
  // A Space this relay no longer lists (deleted elsewhere): its old channel cards open as Local cards.
  const bind = bound && (!state.spacesLoadedFor || (state.spacesList || []).some((sp) => sp.id === bound.spaceId)) ? bound : null;
  if (!bind && state.activeSpaceId) leaveSpaceContext();
  else if (bind && (state.activeSpaceId !== bind.spaceId || state.activeSpaceChannelId !== bind.channelId)) {
    const other = state.activeSpaceId !== bind.spaceId;
    state.activeSpaceId = bind.spaceId;
    state.activeSpaceChannelId = bind.channelId;
    state.activeSpaceChannelKind = "chat";
    state.spaceSection = "";
    state.needsSpace = "";
    if (other) { state.spaceDetail = null; state.spaceDetailError = ""; loadSpaceDetail(bind.spaceId, { keepChannel: true }).catch(() => {}); }
  } else if (bind) { state.spaceSection = ""; state.needsSpace = ""; }
  state.showOnboarding = false;
  workbench.dismiss();
  if(at)state.deskMode="conversation";
  pendingThreadPost = at;
  closeModal();
  closeRail();
  if (state.view !== "desk" || !state.taskId) state.deskReturn = deskOrigin();
  state.view = "desk";
  if (state.workspaceId !== item.workspaceId) {
    state.workspaceId = item.workspaceId;
    ensureSelected();
  }
  if (id !== state.taskId) {
    state.thread = [];
    state.threadFor = "";
    state.inspectorTab = "evidence";
    state.evidenceId = "";
    state.deskFigure = "workflow";
  }
  state.taskId = id;
  state.deskTarget = id;
  saveView();
  paint();
  if (!at) $("desk-title")?.focus({preventScroll:true});
  loadDetails().catch(showError);
  notifyChanged();
}
async function openTaskShell(id) {
  const task = state.data.tasks.find(t=>t.id===id);
  const project = state.data.workspaces.find(p=>p.id===task?.workspaceId);
  if ((id===state.taskId || state.data.terminalTasks?.includes(id)) && project?.path && !project.sample && !project.folderless)
    await openTaskTerminal({taskId:id,title:task.title,workspaceName:project.name,invoke,onError:showError});
}
// R9 Terminal view: remember where it was opened from, so Hide (Esc) goes back there.
function openTerminalView() {
  if (state.view === "terminal") return;
  state.terminalReturn = state.view === "desk" && state.taskId ? {taskId:state.taskId} : {view:state.view};
  navigate("terminal");
}
function leaveTerminalView() {
  const back = state.terminalReturn || {};
  state.terminalReturn = null;
  if (back.taskId && state.data.tasks.some(t=>t.id===back.taskId)) openTask(back.taskId);
  else navigate(back.view && back.view !== "terminal" ? back.view : "desk");
}
configureTerminal({
  inTask: () => state.view === "desk" && Boolean(state.taskId) && $("sheet").open,
  openView: openTerminalView,
  leaveView: leaveTerminalView,
  openForTask: () => openTaskShell(state.taskId).catch(showError),
  changed: () => paint(),
});
function closeSheet() {
  pendingThreadPost = "";
  if ($("sheet").open) $("sheet").close();
  state.taskId = "";
  state.threadFor = "";
}
function updateProfileSpaces(legacy = state.spacesList.filter(sp => !sp.relayId && !sp.held)) {
  const bound = boundSpaces([...(state.relayProfiles || []), ...(state.removedRelays || [])], state.spacesList);
  for (const row of state.relayMigration?.spaces || []) {
    bound.push({ id: row.spaceId, name: row.name, channelCount: row.channels, held: true });
  }
  const ids = new Set(bound.map(sp => sp.id));
  state.spacesList = [...legacy.filter(sp => !ids.has(sp.id)), ...bound];
}

async function refreshProfiles() {
  const before = state.relayProfiles;
  const rows = await invoke("relay.list", { includeRemovedSpaces: true });
  if (before === state.relayProfiles && Array.isArray(rows)) {
    state.removedRelays = rows.filter(r => r.state === "removed");
    state.relayProfiles = rows.filter(r => r.state !== "removed");
  }
}

let spacesListInFlight = null, migrationShown = false;
const reviewMigration = () => showMigration(state, invoke, async () => {
  await refreshProfiles();
  updateProfileSpaces();
  paint();
  if (state.spaceDetail?.offline && !heldSpace(state) && state.activeSpaceId)
    await loadSpaceDetail(state.activeSpaceId, { keepChannel: true });
});
async function refreshMigration(retry = false) {
  state.relayMigration = retry ? await invoke("relay.migrationRetry") : await invoke("relay.migrationStatus");
  await refreshProfiles();
  updateProfileSpaces();
  paint();
  if (pendingSpaces(state).length) reviewMigration();
  else if (state.activeSpaceId && !heldSpace(state)) await loadSpaceDetail(state.activeSpaceId, { keepChannel: true });
  else if (retry && heldSpace(state)?.reason === "locked_vault")
    announce(tr("Unlock the system keychain, then try again.", "ปลดล็อกพวงกุญแจของระบบแล้วลองอีกครั้ง"), true);
}
async function loadSpacesList({ force = false } = {}) {
  const relay = state.data?.teamRelay || {};
  const legacy = relay.url && relay.hasSecret;
  const key = legacy ? relay.url : "profiles";
  if (!force && state.spacesLoadedFor === key) return;
  if (spacesListInFlight) return spacesListInFlight;
  spacesListInFlight = Promise.all([refreshProfiles(), invoke("relay.migrationStatus").then(status => { state.relayMigration = status; })])
    .then(() => {
      updateProfileSpaces();
      paint();
      return legacy ? invoke("desktop.spaceList") : { spaces: [] };
    })
    .then((res) => {
      updateProfileSpaces(Array.isArray(res?.spaces) ? res.spaces : []);
      state.spacesLoadedFor = key;
      state.relayUnreachable = false;
      const savedStillValid =
        state.activeSpaceId && state.spacesList.some((sp) => sp.id === state.activeSpaceId);
      if (savedStillValid && !state.spaceDetail) {
        loadSpaceDetail(state.activeSpaceId, { keepChannel: true }).catch(() => {});
      } else if (
        !state.activeSpaceId &&
        state.spacesList.length > 0 &&
        !state.workspaceId &&
        state.view === "desk" &&
        !state.taskId
      ) {
        openSpace(state.spacesList[0].id).catch(() => {});
        return;
      } else if (state.activeSpaceId && !savedStillValid) {
        state.activeSpaceId = "";
        state.activeSpaceChannelId = "";
        saveView();
      }
      paint();
    })
    .catch((error) => {
      // Footer relay status (R3) shows "Relay unreachable"; the error still reaches the caller.
      state.relayUnreachable = true;
      paint();
      throw error;
    })
    .finally(() => {
      spacesListInFlight = null;
      if (!migrationShown && pendingSpaces(state).length) {
        migrationShown = true;
        reviewMigration();
      }
    });
  return spacesListInFlight;
}
// Blind user 2 (#5, #9): the Space list (rail tile letters and colour, its tooltip "name · N
// channels", the rail menu title) was read once per relay and never again, so a rename, a new
// colour or a deleted channel never reached it. Every Space detail read (which the /changes sync
// already triggers when the Space's revision moves: a Space edit, a channel added or deleted)
// now updates its list entry, with no extra relay request. Returns whether the list changed.
function applySpaceSummary(detail) {
  const next = mergeSpaceSummary(state.spacesList || [], detail);
  if (next === state.spacesList) return false;
  state.spacesList = next;
  return true;
}
// The list itself (a Space deleted from another device, Spaces past the watched ones) is read
// again only when the sync engine says a listed Space is gone, or as a safety net: every 10 min
// with the /changes sync, every 5 min on a relay without it. No navigation side effects here.
let spacesListCheckedAt = Date.now(), spacesListTickBusy = false;
setInterval(async () => {
  if (spacesListTickBusy || document.hidden || !canInvoke() || !state.spacesLoadedFor) return;
  const sync = syncWatch.cached;
  const listed = new Set((state.spacesList || []).map((sp) => sp.id));
  const changes = sync?.mode === "changes";
  const gone = changes && Object.entries(sync.spaces || {}).some(([id, e]) => e?.missing && listed.has(id));
  if (!gone && Date.now() - spacesListCheckedAt < (changes ? SAFETY_MS : LEGACY_SPACES_MS)) return;
  spacesListTickBusy = true;
  spacesListCheckedAt = Date.now();
  try {
    await refreshProfiles();
    const res = state.spacesLoadedFor === "profiles" ? { spaces: [] } : await invoke("desktop.spaceList");
    if (!Array.isArray(res?.spaces)) return;
    updateProfileSpaces(res.spaces);
    if (state.spaceDetail?.space) applySpaceSummary(state.spaceDetail);
    paint();
  } catch { /* the footer already says when the relay is unreachable */ } finally {
    spacesListTickBusy = false;
  }
}, LOCAL_CHECK_MS * 2);
async function openSpace(spaceId) {
  if (!spaceId) return;
  closeModal();
  state.activeSpaceId = spaceId;
  state.spaceDetail = null;
  state.spaceDetailError = "";
  state.spaceSection = "";
  state.needsSpace = "";
  state.resView = "";
  state.view = "space";
  saveView();
  closeSheet();
  paint();
  await loadSpaceDetail(spaceId);
}
// A Space deleted on the relay keeps its entry on this device (the rail lists local bindings), and
// its settings page, where Leave and Delete live, needs the relay's answer. So opening it offers
// to remove it from this device instead. Returns whether the Space opened.
const spaceGone = (err) => rawError(err).trim() === "Space not found.";
async function openSpaceOrRemove(spaceId) {
  try {
    await openSpace(spaceId);
    return true;
  } catch (err) {
    if (!spaceGone(err) || state.activeSpaceId !== spaceId) throw err;
    openDialog({ type: "space-admin-gone", spaceId, spaceName: state.spacesList?.find((sp) => sp.id === spaceId)?.name || "Space" });
    return false;
  }
}
async function loadSpaceDetail(spaceId, { selectChannel = "", keepChannel = false } = {}) {
  // Removed profiles have no credential. Show the retained local summary without
  // contacting a relay or offering a retry against a different profile.
  if (spaceId === state.activeSpaceId && activeRelay(state)?.state === "removed") return;
  let detail;
  const held = heldSpace(state,spaceId);
  try {
    const relay = activeRelay(state);
    if (relay?.revoked && state.activeSpaceId === spaceId) {
      const name = state.spacesList.find(sp=>sp.id===spaceId)?.name || relay.label;
      detail = {...localDetail(state,{spaceId,name}),relayId:relay.id,canManage:false};
    } else detail = held ? localDetail(state,held) : await invoke("desktop.spaceDetail", { spaceId });
  } catch (err) {
    // R5: the board channel shows this with Retry while the Space has no detail yet.
    if (state.activeSpaceId === spaceId && !state.spaceDetail) {
      state.spaceDetailError = detailError(err);
      paint();
    }
    throw err;
  }
  applySpaceSummary(detail);
  if (detail && !held) taskboard?.put(spaceId, detail);
  // Set up here again (Rejoin): the "left on this device" mark goes.
  if (detail?.local && readLeft().includes(spaceId)) { markLeft(spaceId, false); state.spacesLeft = readLeft(); }
  if (state.activeSpaceId !== spaceId) return detail;
  state.spaceDetailError = "";
  state.spaceDetail = detail;
  if (!held && !detail?.offline && detail?.local?.spaceId) {
    invoke("desktop.spaceHeartbeat", { spaceId }).catch(() => {});
  }
  const channels = detail?.channels || [];
  let targetCh = selectChannel || (keepChannel ? state.activeSpaceChannelId : "");
  if (!targetCh || !channels.some((c) => c.id === targetCh)) {
    targetCh = (channels.find((c) => !c.archived) || channels[0])?.id || "";
  }
  // A refresh while a Space page that is not a channel is open (Tools & secrets, Space settings,
  // this Space's Needs you) keeps that page instead of jumping back into the channel.
  const stay = keepChannel && targetCh === state.activeSpaceChannelId && (state.spaceSection || (state.view === "inbox" && state.needsSpace === spaceId));
  if (targetCh && !stay) selectSpaceChannel(targetCh);
  else paint();
  return detail;
}
function selectSpaceChannel(channelId) {
  const detail = state.spaceDetail;
  const ch = (detail?.channels || []).find((c) => c.id === channelId);
  if (!ch) return;
  // Opening a channel leaves Tools & secrets / Space settings (the section stayed on and showed
  // Tools on share-resources, KJ) and this Space's Needs you.
  state.spaceSection = "";
  state.needsSpace = "";
  if (state.activeSpaceChannelId !== ch.id) state.resView = "";
  state.activeSpaceChannelId = ch.id;
  if (state.activeSpaceChannelKind !== ch.kind || ch.kind !== "board") state.spaceBoardNew = null;
  state.activeSpaceChannelKind = ch.kind;
  saveView();
  if (ch.kind === "chat") {
    const localBinding = (detail.localChannels || []).find((row) => row.channelId === ch.id);
    if (localBinding?.localTaskId && (state.data.tasks || []).some((t) => t.id === localBinding.localTaskId)) {
      openTask(localBinding.localTaskId);
      return;
    }
  }
  closeSheet();
  state.view = "space";
  paint();
}
// Blind test #2: the last setup screen starts the new agent (its managed run or Century's own
// terminal), posts a test ping addressed to it in #general and waits for its answer, so setup
// ends with an agent that answered on both a Mac and a PC, or with what to do next.
async function runSetupCheck(d) {
  const c = d.check;
  const show = () => { if (state.dialog === d) paintDialog(); };
  Object.assign(c, { phase: "start", error: "", answer: "", failedAt: 0 });
  show();
  const agent = state.data.sessions.find((x) => x.id === c.sessionId);
  const inApp = agent?.runner === "in_app" || String(agent?.locator || "").includes(" · in Century · ");
  if (!agent || !(agent.mode === "managed" || inApp)) { c.phase = "manual"; show(); return; }
  try {
    const live = (state.data.terminalTasks || []).includes("session:" + agent.id);
    if (!live && !(agent.mode === "managed" && ["ready", "review", "working", "starting"].includes(agent.status))) {
      await invoke("session.reopen", { sessionId: agent.id });
    }
  } catch (err) {
    Object.assign(c, { phase: "failed", failedAt: 0, error: detailError(err) });
    show();
    return;
  }
  await refresh().catch(() => {});
  c.phase = "ping";
  show();
  let ping;
  try {
    ping = await invoke("message.post", { taskId: c.taskId, recipientId: agent.id, kind: "question",
      body: tr(`@${agent.name} test ping from setup: reply with one short line so this device knows you are on call.`,
        `@${agent.name} test ping จากการตั้งค่า: ตอบสั้น ๆ หนึ่งบรรทัด ให้เครื่องนี้รู้ว่าคุณพร้อมรับงาน`) });
  } catch (err) {
    Object.assign(c, { phase: "failed", failedAt: 1, error: detailError(err) });
    show();
    return;
  }
  c.phase = "wait";
  show();
  const until = Date.now() + 90_000;
  while (Date.now() < until && state.dialog === d && d.check === c) {
    await new Promise((r) => setTimeout(r, 1500));
    const thread = await invoke("task.thread", { taskId: c.taskId }).catch(() => []);
    const answer = (thread || []).find((m) => m.sessionId === agent.id && (m.replyTo === ping?.id || Number(m.seq) > Number(ping?.seq || 0)));
    if (answer) {
      Object.assign(c, { phase: "answered", answer: answer.body });
      show();
      refresh().catch(() => {});
      return;
    }
    // A run that ends while we wait says so at once, with its reason.
    await refresh().catch(() => {});
    const now = state.data.sessions.find((x) => x.id === agent.id);
    if (now && ["failed", "stopped"].includes(now.status)) {
      Object.assign(c, { phase: "failed", failedAt: 0, error: now.statusReason || "" });
      show();
      return;
    }
  }
  if (state.dialog === d && d.check === c) { c.phase = "silent"; show(); }
}
async function openSpaceOnboardDialog(spaceId, relayId = state.spacesList.find(sp => sp.id === spaceId)?.relayId) {
  if (!spaceId) return;
  const route = { spaceId, ...(relayId ? { relayId } : {}) };
  const [detail, defaults, toolsRes, templates, repoStatus] = await Promise.all([
    invoke("desktop.spaceDetail", route),
    invoke("desktop.spaceDefaults"),
    invoke("desktop.spaceCheckTools"),
    // Editable setup step 4: role and persona templates (Agent profiles).
    invoke("agent.templates.list", {}).catch(() => []),
    invoke("desktop.spaceReposStatus", route).catch(() => null),
  ]);
  const sp = detail?.space || {};
  const chatChannels = (detail?.channels || []).filter((c) => c.kind === "chat");
  const locals = (state.data.sessions || []).filter((x) => x.mode !== "sample" && !x.roomPeer);
  // UX user 3: the default name says the tool and the device ("Codex-Mac"), not the Space icon.
  const autoName = uniqueAgentName(autoAgentBase(state.settings?.defaultProvider || "Codex"), detail, state.data?.sessions);
  openDialog({
    type: "space-onboard",
    ...route,
    step: 1,
    detail,
    repoStatus,
    platform: defaults?.platform || "macos",
    defaultBase: defaults?.defaultBase || "./workspaces",
    pathMode: "default",
    customBase: "",
    wsFolderName: sp.wsFolderName || "space-ws",
    folders: { repos: true, docs: true, rules: true, "share-resources": true },
    channelIds: Object.fromEntries(chatChannels.map((c) => [c.id, true])),
    previewFile: detail?.files?.[0]?.relPath || "",
    tools: toolsRes?.tools || [],
    agentMode: "clean",
    provider: state.settings?.defaultProvider || "Codex",
    agentName: autoName,
    agentNameAuto: autoName,
    existingSessionId: locals[0]?.id || "",
    secretToolKey: "",
    autoBrief: true,
    busy: false,
    // Editable setup (setup-edit.js): the Space's layout, this device's keys and drafts.
    deviceName: defaults?.deviceName || "",
    othersSetUp: othersSetUp(detail, defaults?.deviceName || ""),
    folderList: layoutOf(detail),
    localKeys: Array.isArray(detail?.secretKeys) ? detail.secretKeys : [],
    values: {},
    fileDrafts: {},
    fileMode: "edit",
    templates: Array.isArray(templates) ? templates : [],
    apTemplate: "", apRole: "", apPersona: "",
  });
  void setupEdit.scanFolder(state.dialog);
}
// W3 perf: presence is the Rust sync engine's job (space_sync.rs heartbeats every set-up Space
// in its one "what changed" call), so the window no longer posts its own heartbeat every 30 s;
// loadSpaceDetail still sends one when a Space opens. The window reports how it is used (active,
// visible, hidden) and which Spaces it shows, which sets the engine's cadence (sync-watch.js).
const syncWatch = createSyncWatch({ invoke, canInvoke, watch: () => {
  const d = state.dialog;
  const discovered = d?.relayId && d.type === "space-create" ? d.spaces :
    d?.relayId && d.type === "space-onboard" && !d.detail?.local ? [{ id: d.spaceId }] : [];
  return watchList(heldSpace(state) ? "" : state.activeSpaceId, state.spacesList.filter(sp => !sp.held),
    (discovered || []).filter(sp => !sp.localSpaceId).map(sp => ({ id: sp.id, relayId: d.relayId, discovered: true })));
} });
syncWatch.install();

// The engine reports each profile independently, including when there is no
// Space detail yet (for instance after relaunching while offline).
setInterval(async () => {
  if (document.hidden || !state.relayProfiles?.length) return;
  syncWatch.report();
  const sync = await syncWatch.current();
  if (!sync?.relays || JSON.stringify(sync.relays) === JSON.stringify(state.relaySync)) return;
  state.relaySync = sync.relays;
  await refreshProfiles().catch(() => {});
  updateProfileSpaces();
  paint();
  if (state.dialog?.type === "space-create") paintDialog();
  if ((activeRelay(state)?.revoked || activeRelay(state)?.offline === false) && !state.spaceDetail)
    loadSpaceDetail(state.activeSpaceId).catch(() => {});
}, LOCAL_CHECK_MS);
// Other devices change the Space too (cards, issues, channels, who is at the table). Every
// 2.5 s the window compares the engine's local numbers for the open Space (no relay request)
// and reads the detail only when they moved; a relay without the sync route is read every 20 s
// (was 10 s). Repaints only when something changed. Skipped while a dialog is open or a field in
// the page has focus, so nothing being typed is repainted.
let spacePollBusy = false;
// Blind user 2 re-run: a dropdown left focused after a pick (the issue Status) held every Space
// update back until the user clicked elsewhere (a new channel, an assignment from the other
// device never showed). Only a field being typed in holds the poll; dropdowns, checkboxes and
// radios keep their focus through the repaint (paint restores it).
const TEXT_INPUTS = new Set(["", "text", "search", "email", "url", "tel", "password", "number"]);
function typingField(el) {
  if (!el) return false;
  if (el.isContentEditable || el.tagName === "TEXTAREA") return true;
  return el.tagName === "INPUT" && TEXT_INPUTS.has(String(el.getAttribute("type") || "").toLowerCase());
}
const spaceGate = createGate({ pick: (s) => `${s.rev}:${s.presence}:${s.missing}`, legacyMs: LEGACY_DETAIL_MS });
const spaceSignature = (d) => JSON.stringify({ ...d, devices: (d?.devices || []).map(({ lastSeen, ...x }) => x) });
setInterval(async () => {
  const spaceId = state.activeSpaceId;
  if (!spaceId || !state.spaceDetail || heldSpace(state) || spacePollBusy || document.hidden || !canInvoke() || activeRelay(state)?.state === "removed") return;
  if ($("modal")?.open || state.dialog) return;
  const el = document.activeElement;
  if (typingField(el) && el.closest("#page, #drawer-slot")) return;
  spacePollBusy = true;
  try {
    const sync = await syncWatch.current();
    if (!activeRelay(state) && sync?.mode === "changes" && Boolean(sync.unreachable) !== Boolean(state.relayUnreachable)) {
      state.relayUnreachable = Boolean(sync.unreachable);
      paint();
    }
    if (!spaceGate.due(sync, spaceId, spaceId)) return;
    const next = await invoke("desktop.spaceDetail", { spaceId });
    spaceGate.mark(sync, spaceId, spaceId);
    if (!activeRelay(state) && state.relayUnreachable) { state.relayUnreachable = false; paint(); }
    // Blind user 2 (#9): the rail tile, its tooltip and menu follow this read on the same tick.
    const listMoved = applySpaceSummary(next);
    if (state.activeSpaceId !== spaceId || !state.spaceDetail) { if (listMoved) paint(); return; }
    if (spaceSignature(next) === spaceSignature(state.spaceDetail)) { if (listMoved) paint(); return; }
    state.spaceDetail = next;
    state.spaceDetailError = "";
    paint();
  } catch (err) {
    // No toast from a background poll; the sidebar footer says "Relay unreachable" instead of
    // "Relay connected" until the relay answers again.
    spaceGate.fail(spaceId);
    if (!activeRelay(state) && /Can't reach the Cloud Relay/.test(rawError(err)) && !state.relayUnreachable) {
      state.relayUnreachable = true;
      paint();
    }
  } finally {
    spacePollBusy = false;
  }
}, LOCAL_CHECK_MS);
// Models and efforts each provider offers, fetched once from its CLI (retryable on error).
const catalogLoads = new Map();
function loadCatalog(provider, { retry = false } = {}) {
  if (catalogLoads.has(provider)) return catalogLoads.get(provider);
  if (state.modelCatalog[provider] && !(retry && state.modelCatalog[provider].error)) return;
  if (retry) delete state.modelCatalog[provider];
  const load = invoke("session.models", {provider})
    .then(result => { state.modelCatalog[provider] = result; })
    .catch(err => { state.modelCatalog[provider] = {error: tr("Could not list " + provider + " models: " + detailError(err), "โหลดรายการโมเดลของ " + provider + " ไม่ได้: " + detailError(err))}; })
    .finally(() => { catalogLoads.delete(provider); paint(); fillSessionTuning(); });
  catalogLoads.set(provider, load);
  return load;
}
// Live git worktree status for a session, refreshed on view entry or explicit refresh.
const worktreeLoads = new Map();
function loadWorktreeStatus(sessionId, { force = false } = {}) {
  if (!sessionId) return;
  if (worktreeLoads.has(sessionId)) return worktreeLoads.get(sessionId);
  const cached = state.worktreeStatus[sessionId];
  if (cached && !force) return Promise.resolve(cached);
  if (force) delete state.worktreeStatus[sessionId];
  const load = invoke("worktree.status", { sessionId })
    .then(result => { state.worktreeStatus[sessionId] = result; return result; })
    .catch(err => {
      const failed = { error: detailError(err) };
      state.worktreeStatus[sessionId] = failed;
      return failed;
    })
    .finally(() => { worktreeLoads.delete(sessionId); paint(); });
  worktreeLoads.set(sessionId, load);
  return load;
}
// New session: show Model and Effort for Claude, Grok, Agy and terminal Codex, filled from their own lists,
// and keep the "In Century" submit label aligned with the selected provider.
function fillSessionTuning({ retryError = false } = {}) {
  const form = document.querySelector('#modal form[data-form="session"]');
  if (!form) return;
  const provider = form.elements.provider?.value || "";
  agyAccounts.fill();
  if (form.dataset.mode === "managed") {
    const submit = form.querySelector('.modal-foot button[type="submit"], button.primary[type="submit"]');
    if (submit && provider) submit.textContent = tr("Start " + provider, "เริ่ม " + provider);
    // Codex picks its runner here: Century's terminal (default) or no terminal with approval cards.
    const codexRun = form.querySelector(".codex-run");
    if (codexRun) codexRun.hidden = provider !== "Codex";
  }
  const row = form.querySelector(".session-tuning");
  if (!row) return;
  // Codex without a terminal picks its model per message in the composer instead.
  const codexCards = provider === "Codex" && form.dataset.mode === "managed" && form.elements.codexRun?.value === "cards";
  const show = TUNABLE.includes(provider) && form.dataset.mode !== "linked" && !codexCards;
  row.hidden = !show;
  if (!show) return;
  const errBox = row.querySelector(".session-tuning-error");
  const catalog = state.modelCatalog[provider];
  // The Select menus show the same state: asking the CLI, its error with Retry, or the list.
  // Codex takes a model id its list hides, so its Model menu offers what you typed.
  const menus = (st, error = "") => {
    for (const name of ["model", "effort"]) {
      const d = form.elements[name].dataset;
      Object.assign(d, { menuState: st, menuError: error, menuLoading: tr("Asking " + provider + " for its " + (name === "model" ? "models" : "effort levels") + "…", "กำลังถาม " + provider + (name === "model" ? " ว่ามีโมเดลอะไรบ้าง…" : " ว่ามีระดับการคิดอะไรบ้าง…")),
        menuRetry: "retry-models", menuRetryId: provider });
      if (name === "model" && provider === "Codex") d.freeText = tr("model id", "รหัสโมเดล");
      else delete d.freeText;
    }
  };
  if (!catalog || (retryError && catalog.error)) {
    row.dataset.state = "loading";
    menus("loading");
    if (errBox) { errBox.hidden = true; errBox.innerHTML = ""; }
    loadCatalog(provider, { retry: retryError });
    return;
  }
  row.dataset.state = catalog.error ? "error" : "ready";
  menus(catalog.error ? "error" : "", catalog.error || "");
  if (errBox) {
    errBox.hidden = !catalog.error;
    errBox.innerHTML = catalog.error
      ? `<span>${esc(catalog.error)}</span> <button type="button" class="text-button" data-act="retry-models" data-id="${esc(provider)}">${tr("Retry", "ลองอีกครั้ง")}</button>`
      : "";
  }
  const keep = (name) => form.elements[name].dataset.provider === provider ? form.elements[name].value : "";
  for (const [name, rows] of [["model", catalog.models], ["effort", catalog.efforts]]) {
    const select = form.elements[name], value = keep(name);
    select.innerHTML = tuningOptions(rows, value);
    // A model id typed into the menu (Codex) is not in the list: keep it chosen.
    if (value && select.value !== value && select.dataset.freeText) select.append(new Option(value, value, true, true));
    select.dataset.provider = provider;
  }
}
document.addEventListener("change", (e) => {
  if (e.target.matches?.('#modal form[data-form="session"] select[name="provider"]')) fillSessionTuning({ retryError: true });
  if (e.target.matches?.('#modal form[data-form="session"] input[name="codexRun"]')) fillSessionTuning();
});
function openDialog(d) {
  closeSessionMenu();
  closePlaceMenu();
  workbench.dismiss();
  state.dialog = d;
  const modal = $("modal");
  // Where focus goes back to when this dialog closes and nothing else took it (a card opened
  // from ⌘K had the palette as its opener, which is gone by then).
  modal.dataset.returnTo = d.type === "space-card" ? `#page [data-id="${CSS.escape(d.cardId || "")}"]` : "";
  modal.style.removeProperty("width");
  modal.style.removeProperty("height");
  modal._html = null;
  paintDialog();
  if (!modal.open) modal.showModal();
  const err = $("modal-error");
  if (err) {
    err.hidden = true;
    err.textContent = "";
  }
  if (d.type === "new-session") fillSessionTuning();
  if (isReader(d)) modal.querySelector(".reader-body")?.focus({preventScroll:true});
  else if (d.type === "search") $("search-box")?.focus();
  else {
    const first = modal.querySelector("[autofocus],input:not([type=hidden]),.form-grid select");
    first?.focus();
    if (d.type === "rename-session") first?.select?.();
  }
}
function closeModal() {
  if ($("modal").open) $("modal").close();
  state.dialog = null;
}
async function loadFullText(d) {
  if (state.dialog !== d || d.loading) return;
  d.loading = true;
  d.readError = "";
  paintDialog();
  try {
    if (d.type === "approval") {
      const row = await invoke("request.get", {id:d.id});
      if (row.id !== d.id || row.runId !== d.runId) throw new Error(tr("This request belongs to another run.", "คำขอนี้เป็นของรันอื่น"));
      d.fullBody = row.detail;
    } else {
      const row = await invoke("session.log", {sessionId:d.sessionId, seq:d.seq});
      if (row.seq !== d.seq) throw new Error(tr("This message is no longer in the transcript.", "ข้อความนี้ไม่อยู่ในบันทึกแล้ว"));
      d.fullBody = row.body;
    }
  } catch (error) {
    d.readError = detailError(error);
  } finally {
    d.loading = false;
    if (state.dialog === d) paintDialog();
  }
}
function startSession(projectId) {
  const project = state.data.workspaces.find(p=>p.id===projectId);
  if (!project) { openDialog({type:"project-target"}); return; }
  if (isGlobal(state) || state.workspaceId !== project.id) switchWorkspace(project.id);
  clearDrafts("new-session-task","new-session-name","new-session-locator");
  const defaultMode = project.folderless ? "linked" : "managed";
  openDialog({type:"new-session",mode:defaultMode});
}
function showRequestProject(projectId) {
  if (projectId && !isGlobal(state) && state.workspaceId !== projectId) switchWorkspace(projectId);
}
function clearDrafts(...keys) {
  for (const k of keys) drafts.delete(k);
}
function clearSubmitted(key, text) {
  if (drafts.get(key) !== text) return;
  drafts.delete(key);
  const el = document.querySelector('[data-draft="' + CSS.escape(key) + '"]');
  if (el?.value === text) el.value = "";
}
async function locked(key, control, fn) {
  if (locks.has(key)) return;
  locks.add(key);
  const wasDisabled = Boolean(control?.disabled);
  // Disabling a focused control drops focus to <body>; put it back afterwards (on the control or
  // on its repainted twin) so keyboard users keep their place.
  const hadFocus = Boolean(control) && document.activeElement === control;
  const focusKey = hadFocus ? rememberFocus(control) : null;
  if (control) control.disabled = true;
  try {
    await fn();
  } catch (err) {
    showError(err);
  } finally {
    locks.delete(key);
    if (control?.isConnected) control.disabled = wasDisabled;
    if (hadFocus && (!document.activeElement || document.activeElement === document.body)) {
      const back = control.isConnected ? control : focusKey && document.querySelector(focusKey);
      back?.focus?.({ preventScroll: true });
    }
  }
}
async function copy(text) {
  if (!text) return false;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {}
  const dest = $("modal").open
    ? $("modal")
    : $("sheet").open
      ? $("sheet")
      : document.body;
  const field = document.createElement("textarea");
  field.value = text;
  field.setAttribute("aria-label", tr("Copy text", "คัดลอกข้อความ"));
  field.className = "clipboard-fallback";
  dest.append(field);
  const prior = document.activeElement;
  field.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {}
  field.remove();
  prior?.focus({ preventScroll: true });
  return ok;
}
async function copiedContext(taskId) {
  const context = await invoke("task.context", { taskId });
  if (await copy(context)) announce(tr("Task context copied.", "คัดลอกบริบทของงานแล้ว"));
  else
    openDialog({
      type: "context",
      context,
      hint: tr("Select and copy the task context below.", "เลือกและคัดลอกบริบทของงานด้านล่าง"),
    });
}
// ---------- R6: issues, resources, sync conflicts (render in space-work.js) ----------
function markResolved(spaceId, relPath) {
  const last = state.spaceSync?.[spaceId];
  if (!last || !last.conflicts.includes(relPath)) return;
  if (!last.resolved.includes(relPath)) last.resolved = [...last.resolved, relPath];
  state.spaceConflicts = { ...(state.spaceConflicts || {}), [spaceId]: syncState(state, spaceId).open.length };
}
async function loadConflict(spaceId, relPath) {
  const both = await invoke("desktop.spaceSyncConflict", { spaceId, relPath });
  return { local: both?.local || null, remote: both?.remote || null };
}
async function loadConflictList(spaceId) {
  const open = syncState(state, spaceId)?.open || [];
  await Promise.all(open.slice(0, 20).filter((p) => !state.resConflicts[p]).map(async (relPath) => {
    try { state.resConflicts[relPath] = await loadConflict(spaceId, relPath); }
    catch (err) { state.resConflicts[relPath] = { error: detailError(err) }; }
  }));
  if (state.activeSpaceId === spaceId && state.resView === "conflicts") paint();
}
async function openConflictDiff(spaceId, relPath) {
  state.resView = "diff";
  state.resDiff = { relPath, loading: true };
  // The held sync notice (with Review) sat over the Use theirs / Keep mine bar: the diff replaces it.
  $("notice").hidden = true;
  paint();
  try {
    const both = await loadConflict(spaceId, relPath);
    state.resConflicts[relPath] = both;
    if (state.resDiff?.relPath === relPath) state.resDiff = { relPath, ...both };
  } catch (err) {
    if (state.resDiff?.relPath === relPath) state.resDiff = { relPath, error: detailError(err) };
  }
  paint();
  // Keyboard users land in the diff (its Back button), not on <body>.
  const active = document.activeElement;
  if (!active || active === document.body) document.querySelector('#page [data-act="space-conflicts-back"]')?.focus({ preventScroll: true });
}
function openResources() {
  const res = (state.spaceDetail?.channels || []).find((c) => c.kind === "resources");
  if (res && state.activeSpaceChannelId !== res.id) selectSpaceChannel(res.id);
  state.spaceSection = "";
  if (state.view !== "space") { state.view = "space"; closeSheet(); saveView(); }
}
async function spaceWorkAction(action, id, button) {
  const spaceId = state.activeSpaceId;
  switch (action) {
    case "space-issue-new":
      openDialog({ type: "space-issue-new", spaceId, channelId: id || state.activeSpaceChannelId });
      return true;
    case "space-issue-filter": state.issueFilter = id; state.issueSel = ""; paint(); return true;
    case "space-issue-sort": state.issueSort = id; paint(); return true;
    case "space-issue-select":
      state.issueSel = id; state.issueOpen = true; paint();
      requestAnimationFrame(() => document.querySelector(`#page .sx-irow[data-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true }));
      return true;
    case "space-issue-close": state.issueOpen = false; paint(); return true;
    case "space-file-mode": {
      const draft = document.querySelector('#page form.sx-editor textarea[name="content"]');
      state.resPreview = id === "preview";
      state.resPreviewText = state.resPreview && draft ? draft.value : null;
      paint();
      return true;
    }
    case "space-conflicts": {
      const target = id || spaceId;
      if (target !== state.activeSpaceId) await openSpace(target);
      openResources();
      state.resView = "conflicts";
      state.resDiff = null;
      $("notice").hidden = true;
      paint();
      await loadConflictList(target);
      return true;
    }
    case "space-file-discard": {
      drafts.delete(`space-file:${spaceId}:${id}`);
      if (state.resStale) delete state.resStale[`${spaceId}:${id}`];
      if (state.resBase) delete state.resBase[`space-file:${spaceId}:${id}`];
      state.resPreviewText = null;
      const area = document.querySelector('#page form.sx-editor textarea[name="content"]');
      if (area) area.value = (state.spaceDetail?.files || []).find((f) => f.relPath === id)?.content || "";
      paint();
      document.querySelector('#page form.sx-editor textarea[name="content"]')?.focus({ preventScroll: true });
      return true;
    }
    case "space-conflicts-back": state.resView = ""; state.resDiff = null; paint(); return true;
    case "space-conflict-diff": openResources(); await openConflictDiff(spaceId, id); return true;
    case "space-resolve": {
      const keep = button.dataset.keep === "theirs" ? "theirs" : "mine";
      const c = state.resConflicts[id] || {};
      openDialog({ type: "space-resolve", spaceId, relPath: id, keep, ack: false,
        baseVersion: state.resConflicts[id] && !c.error ? Number(c.remote?.version) || 0 : undefined,
        version: c.remote?.version, updatedBy: c.remote?.updatedBy,
        nextVersion: c.remote ? (Number(c.remote.version) || 0) + 1 : 0 });
      return true;
    }
    case "confirm-space-resolve": {
      const d = state.dialog;
      if (d?.type !== "space-resolve" || d.relPath !== id) return true;
      const th = state.settings?.language === "th";
      if (isRulesFile(id) && !d.ack) throw new Error(th ? "ยืนยันก่อนว่าคุณดู diff แล้ว" : "Confirm that you checked the diff first.");
      const keep = d.keep;
      button.disabled = true;
      try {
        await invoke("desktop.spaceSyncResolve", { spaceId: d.spaceId, relPath: id, keep, baseVersion: d.baseVersion });
      } catch (err) {
        // The Space's copy changed after the diff was shown: load it again before choosing.
        if (rawError(err).includes("changed in the Space since you opened it")) { closeModal(); await openConflictDiff(d.spaceId, id); }
        throw err;
      } finally {
        if (button.isConnected) button.disabled = false;
      }
      closeModal();
      markResolved(d.spaceId, id);
      delete state.resConflicts[id];
      const left = syncState(state, d.spaceId)?.open || [];
      if (state.resView === "diff") {
        if (left.length) await openConflictDiff(d.spaceId, left[0]);
        else { state.resView = "conflicts"; state.resDiff = null; }
      }
      announce(keep === "mine"
        ? (th ? `อัปโหลด ${id} ขึ้น Space แล้ว` : `Uploaded ${id} to the Space.`)
        : (th ? `แทนที่ ${id} ด้วยเวอร์ชันใน Space แล้ว` : `Replaced ${id} with the Space's version.`));
      await loadSpaceDetail(d.spaceId, { keepChannel: true }).catch(() => {});
      paint();
      return true;
    }
    default: return false;
  }
}

async function welcomeRelay(form, test) {
  if (form.inert || !form.reportValidity()) return;
  const output = form.querySelector("output");
  const { label, origin, secret } = Object.fromEntries(new FormData(form));
  form.inert = true;
  output.dataset.result = "";
  output.textContent = test ? tr("Testing…", "กำลังทดสอบ…") : tr("Adding…", "กำลังเพิ่ม…");
  try {
    if (test) {
      await invoke("relay.test", { origin, secret });
      output.dataset.result = "ok";
      output.textContent = tr("● Connected · secret accepted", "● เชื่อมต่อแล้ว · รหัสถูกต้อง");
      return;
    }
    const rows = await invoke("relay.add", { label, origin, secret });
    form.reset();
    state.relayProfiles = rows;
    updateProfileSpaces();
    const current = form.isConnected;
    paint();
    if (current && !state.dialog && rows.length === 1) {
      openDialog({ type: "space-create" });
      await discoverSpaces(state, rows[0].id, invoke, () => { paintDialog(); syncWatch.report(); });
    }
  } catch (err) {
    if (!form.isConnected) return showError(err);
    output.dataset.result = "error";
    output.textContent = String(err?.message || err);
  } finally { form.inert = false; }
}

async function act(button) {
  const { act: action, id, view } = button.dataset;
  if (action.startsWith("update-")) return updates.action(action);
  if (action === "migration-choose") return reviewMigration();
  if (action === "migration-unlock") return locked(action, button, () => refreshMigration(true));
  if (action === "welcome-test") return welcomeRelay(button.form, true);
  if (action === "invite-device") {
    button.closest("details")?.removeAttribute("open");
    if (!activeRelay(state)?.id || activeRelay(state).offline) return;
    return inviteDevice(state, invoke);
  }
  if (action === "join-device") {
    return joinDevice(state, invoke, async ({spaceId,relayId}) => {
      await refreshProfiles();
      updateProfileSpaces();
      paint();
      await openSpaceOnboardDialog(spaceId, relayId);
    }, showError, button.hasAttribute("data-rejoin"));
  }
  if (action?.startsWith("profile-") && button.closest("#settings-relay, .sr-picker, .sr-banner, .team-relay-card")) {
    if (state.dialog?.type === "members") state.dialog.advanced = true;
    else button.closest("details")?.removeAttribute("open");
    return profileAction(state, button, invoke, () => {
      if (action === "profile-add" && state.relayMigration?.spaces?.length)
        return refreshMigration().catch(showError);
      updateProfileSpaces();
      paint();
      if (["space-create", "members"].includes(state.dialog?.type)) paintDialog();
      const current = activeRelay(state);
      if (id && current?.id === id && current.state !== "removed")
        loadSpaceDetail(state.activeSpaceId, { keepChannel: true }).catch(() => {});
    });
  }
  if(workbench.handles(action) && await workbench.action(button))return;
  if (action === "show-intro") { closeSheet(); state.view = "desk"; state.showOnboarding = true; }
  if (introAction(state, action, id, paint)) return;
  if (action === "set-language" && ["en", "th"].includes(id)) {
    const next = saveSettings({ language: id });
    applySettingsToDom(state, next);
    paint();
    phone.language();
    announce(id === "th" ? "เปลี่ยนภาษาเป็น ภาษาไทย แล้ว" : "Language switched to English.");
    return;
  }
  if (action === "set-user-name-preset" && id) {
    const next = saveSettings({ userName: id });
    applySettingsToDom(state, next);
    paint();
    announce(tr(`Profile name updated to ${id}.`, `เปลี่ยนชื่อเป็น ${personName(id)} แล้ว`));
    return;
  }
  if (action === "set-theme-mode" && THEME_MODES.includes(id)) {
    const next = saveSettings({ themeMode: id });
    applySettingsToDom(state, next);
    saveView();
    paint();
    const th = next.language === "th";
    const name = { dark: "Black", graphite: "Graphite", light: "Light" }[id];
    announce(name
      ? (th ? `เปลี่ยนเป็นธีม ${name} แล้ว` : `Theme set to ${name}.`)
      : (th ? "ธีมตามรูปลักษณ์ของระบบแล้ว" : "Theme follows the system appearance."));
    return;
  }
  if (action === "set-accent-color" && ACCENT_COLORS.some(c => c.id === id)) {
    const next = saveSettings({ accentColor: id });
    applySettingsToDom(state, next);
    paint();
    const acc = ACCENT_COLORS.find(c => c.id === id);
    if (acc) announce(tr(`Accent color changed to ${acc.name}.`, `เปลี่ยนสีเน้นเป็น ${acc.name} แล้ว`));
    return;
  }
  if (action === "set-contrast-mode" && ["high", "standard"].includes(id)) {
    const next = saveSettings({ contrastMode: id });
    applySettingsToDom(state, next);
    paint();
    announce(id === "high" ? tr("High Contrast mode enabled.", "เปิดโหมดความคมชัดสูงแล้ว") : tr("Standard contrast enabled.", "ใช้ความคมชัดปกติแล้ว"));
    return;
  }
  if (action === "set-ui-surface" && SURFACES.includes(id)) {
    const next = saveSettings({ uiSurface: id });
    applySettingsToDom(state, next);
    paint();
    const th = next.language === "th";
    announce(id === "flat" ? (th ? "ใช้พื้นผิวเรียบแล้ว" : "Flat surface on.") : (th ? "ใช้พื้นผิวลิควิดแล้ว" : "Liquid surface on."));
    return;
  }
  if (action === "set-agent-picture" && AGENT_PICTURES.includes(id)) {
    const next = saveSettings({ agentPicture: id });
    applySettingsToDom(state, next);
    paint();
    announce(id === "logo" ? tr("Agents show their provider logo.", "เอเจนต์ใช้โลโก้ผู้ให้บริการแล้ว") : tr("Agents show their own face.", "เอเจนต์ใช้หน้าของตัวเองแล้ว"));
    return;
  }
  if (action === "set-app-size") {
    changeAppSize(Number(id));
    return;
  }
  if (action === "set-ui-density" && ["compact", "default", "comfortable"].includes(id)) {
    const next = saveSettings({ uiDensity: id });
    applySettingsToDom(state, next);
    paint();
    announce(tr(`Density set to ${id}.`, `ปรับความหนาแน่นเป็นแบบ${{ compact: "กะทัดรัด", default: "ปกติ", comfortable: "โปร่ง" }[id]}แล้ว`));
    return;
  }
  if (action === "set-thai-wrap" && ["true", "false"].includes(id)) {
    const next = saveSettings({ thaiWrap: id === "true" });
    applySettingsToDom(state, next);
    paint();
    announce(tr(id === "true" ? "Thai loanwords are kept whole." : "Thai loanwords may break across lines.", id === "true" ? "ไม่ตัดคำทับศัพท์กลางคำแล้ว" : "คำทับศัพท์อาจขึ้นบรรทัดใหม่กลางคำ"));
    return;
  }
  if (action === "set-auto-skill" && ["true", "false"].includes(id)) {
    const enabled = id === "true";
    const next = saveSettings({ autoInstallSkill: enabled });
    applySettingsToDom(state, next);
    paint();
    announce(enabled ? tr("Auto-install century-board skill enabled.", "เปิดติดตั้ง skill century-board อัตโนมัติแล้ว") : tr("Auto-install century-board skill set to manual.", "เปลี่ยนเป็นติดตั้ง skill century-board เองแล้ว"));
    return;
  }
  if (action === "set-stop-percent" || action === "set-stop-usd") {
    const value = Number(id), plan = action === "set-stop-percent";
    await invoke("desktop.stopLineSet", plan ? { percent: value } : { usd: value });
    await refresh();
    announce(!value ? tr("Stop line turned off.", "ปิดเส้นหยุดแล้ว") : plan ? tr(`Century asks you first at ${value}% left.`, `เหลือ ${value}% เมื่อไร Century จะถามคุณก่อน`)
      : tr(`Century asks you first at $${value} a month.`, `ใช้ถึง $${value} ต่อเดือนเมื่อไร Century จะถามคุณก่อน`));
    return;
  }
  if (action === "set-quota-threshold" && [10, 15, 20, 25, 30].includes(Number(id))) {
    const pct = Number(id);
    const next = saveSettings({ quotaAlertThreshold: pct });
    applySettingsToDom(state, next);
    paint();
    announce(tr(`Low-quota warning threshold set to ≤ ${pct}%.`, `จะเตือนเมื่อโควตาเหลือไม่เกิน ${pct}%`));
    return;
  }
  if (action === "set-default-provider" && ["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok"].includes(id)) {
    const next = saveSettings({ defaultProvider: id });
    applySettingsToDom(state, next);
    paint();
    announce(tr(`Default AI engine set to ${id}.`, `ตั้ง ${id} เป็นตัวเริ่มต้นแล้ว`));
    return;
  }
  // R10 Settings: section nav, and Done returns to the view Settings was opened from.
  if (action === "settings-page" && SETTINGS_PAGES.some((p) => p.id === id)) {
    state.settingsPage = id;
    if (id === "relay") [state.relayProfiles] = await Promise.all([invoke("relay.list"), remote.load()]);
    if (state.view !== "settings") { state.activeSpaceId = ""; state.activeSpaceChannelId = ""; navigate("settings"); }
    else paint();
    $("page").querySelector(".set-panel h2")?.focus({ preventScroll: true });
    return;
  }
  if (action === "settings-done") {
    const back = state.settingsReturn && !["settings", "space"].includes(state.settingsReturn) && Object.hasOwn(views, state.settingsReturn) ? state.settingsReturn : "desk";
    if (back === "desk") state.showOnboarding = true;
    navigate(back);
    return;
  }
  if (action === "preview-template-desk") {
    state.showOnboarding = true;
    navigate("desk");
    return;
  }
  if (action === "reset-all-settings") {
    const def = resetSettings();
    applyReadingSize(16);
    applySettingsToDom(state, def);
    saveView();
    paint();
    announce(tr("Restored the default theme and workspace settings.", "คืนค่าเริ่มต้นของธีมและการตั้งค่าแล้ว"));
    return;
  }
  if (action === "desk-figure" && ["workflow","exchange"].includes(id)) {
    state.deskFigure = id;
    paint();
    return;
  }
  if (action === "inspect-post" && state.threadFor===state.taskId && state.thread.some(post=>post.id===id)) {
    state.evidenceId = id;
    paintThread();
    return;
  }
  if (action === "open-post-files" && state.threadFor===state.taskId && state.thread.some(post=>post.id===id)) {
    state.evidenceId = id;
    state.inspectorTab = "evidence";
    state.inspectorOpen = true;
    paint();
    return;
  }
  if (action === "conv-brief" && id) {
    state.briefHidden ||= new Set();
    if (state.briefHidden.has(id)) state.briefHidden.delete(id);
    else state.briefHidden.add(id);
    paint();
    return;
  }
  if (action === "desk-inspector") {
    state.inspectorOpen = !state.inspectorOpen;
    // One right-hand panel at a time (QA play): the details panel replaces Members, as Members
    // replaces it (members.js); both open left the conversation ~470 px wide at 1360.
    if (state.inspectorOpen) membersUi?.close?.();
    paint();
    return;
  }
  if (action === "desk-tab" && ["evidence","steps","people","details"].includes(id)) {
    state.inspectorOpen = true;
    state.inspectorTab = id;
    paint();
    return;
  }
  if (action === "example" && exampleIds.includes(id)) {
    state.exampleId = id;
    state.exampleStep = 0;
    if (state.view === "examples") paint();
    else navigate("examples");
    return;
  }
  if (action === "example-step" && state.view === "examples") {
    state.exampleStep = Math.max(0, Math.min(2, Number(id) || 0));
    paint();
    return;
  }
  if (action === "reader-format" || action === "reader-expand" || action === "retry-reader") {
    const d = state.dialog;
    if (!isReader(d)) return;
    if (action === "retry-reader") { await loadFullText(d); return; }
    if (action === "reader-format") d.format = button.dataset.format === "source" ? "source" : "markdown";
    else { state.readerExpanded = !state.readerExpanded; saveView(); }
    paintDialog();
    return;
  }
  if (action === "read-log") {
    const row = state.logFor === state.sessionId && state.logs.find(log => String(log.seq) === id);
    const session = state.data.sessions.find(person => person.id === state.sessionId);
    if (!row || !session) return;
    const d = {type:"read-message", id:"log-" + row.seq, seq:row.seq, sessionId:session.id,
      kind:tr("Session transcript", "บันทึกของเซสชัน"), title: row.role === "agent" ? tr("Agent response", "คำตอบของเอเจนต์") : row.role === "user" ? tr("Your message", "ข้อความของคุณ") : tr("Session event", "เหตุการณ์ในเซสชัน"),
      person:session, context:[workspace(state)?.name], createdAt:row.createdAt,
      format:["agent","user"].includes(row.role) ? "markdown" : "source",
      fullBody:row.hasMore ? null : row.body};
    openDialog(d);
    if (row.hasMore) await loadFullText(d);
    return;
  }
  if (action === "read-post") {
    const post = state.threadFor === state.taskId && state.thread.find(row => row.id === id);
    const task = state.data.tasks.find(row => row.id === state.taskId);
    if (!post || !task) return;
    const person = state.data.sessions.find(row => row.id === post.sessionId);
    openDialog({type:"read-message",id:"post-" + id,kind:tr("Task conversation", "บทสนทนาของงาน"),title:task.title,person,
      context:[person ? "" : personName(post.author), workspace(state)?.name],createdAt:post.createdAt,fullBody:post.body});
    return;
  }
  if (action === "board-filter") {
    if (button.dataset.scope === "space") state.spaceBoardFilter = button.dataset.filter;
    else state.boardFilter = button.dataset.filter;
    paint();
    return;
  }
  if (action === "project-filter") {
    state.projectFilter = button.dataset.filter;
    paint();
    return;
  }
  if (action === "board-layout") {
    state.boardLayout = button.dataset.layout === "list" ? "list" : "board";
    saveView();
    paint();
    return;
  }
  if (action === "motion" && !state.systemReduced) {
    state.motionOff = !state.motionOff;
    setMotionPreference();
    saveView();
    paint();
    return;
  }
  if (action === "feed-filter") {
    state.feedFilter = button.dataset.filter === "questions" ? "questions" : "all";
    paint();
    return;
  }
  if (action === "nav") {
    state.activeSpaceId = "";
    state.activeSpaceChannelId = "";
    state.spaceSection = "";
    state.needsSpace = "";
    if (view === "desk") {
      state.showOnboarding = true;
      closeSheet();
    }
    navigate(view);
    return;
  }
  if (action === "session" || action === "search-session") {
    // Blind user 3 #2: inside a Space, an agent (chip, @mention, author, At the table) opens its
    // profile in the Space; only "Open session" (data-leave) goes to the Local Sessions page.
    if (action === "session" && !button.dataset.leave && openSpaceAgent(id)) return;
    openSession(id);
    return;
  }
  if (action === "rail-tasks-more") {
    // Per project, for this run of the app only.
    const on = !state.railTasksOpen?.[state.workspaceId];
    state.railTasksOpen = { ...state.railTasksOpen, [state.workspaceId]: on };
    paint();
    return;
  }
  if (action === "choose-session") {
    closeRail();
    openDialog({type: "choose-session"});
    return;
  }
  if (action === "task" || action === "search-task") {
    openTask(id, button.dataset.at);
    return;
  }
  if (action === "task-people") {
    openTask(id);
    if (state.taskId === id) openDialog({type:"members",id});
    return;
  }
  if (action === "quick-start") {
    openDialog({type:"quick-start"});
    return;
  }
  if (action === "close-modal") {
    closeModal();
    return;
  }
  if (action === "close-sheet") {
    const origin = state.deskReturn;
    if (origin && state.data.workspaces.some(project => project.id === origin.workspaceId)) {
      state.workspaceId = origin.workspaceId;
      state.sessionId = origin.sessionId;
    }
    const dest = origin?.view && origin.view !== "projects" ? origin.view : "desk";
    if (dest === "desk") state.showOnboarding = true;
    navigate(dest, {inboxGlobal:origin?.inboxGlobal});
    return;
  }
  if (action === "needs-you") {
    state.activeSpaceId = "";
    state.activeSpaceChannelId = "";
    state.spaceSection = "";
    state.needsSpace = "";
    navigate("inbox", {inboxGlobal:true});
    return;
  }
  if (action === "space-needs") {
    // Needs you, scoped to this Space (its folder and channel cards); "Show every place" is the
    // global view (needs-you). The Space sidebar stays.
    const spaceId = id || state.activeSpaceId;
    if (!spaceId) return;
    if (state.activeSpaceId !== spaceId && !(await openSpaceOrRemove(spaceId))) return;
    state.spaceSection = "";
    state.needsSpace = spaceId;
    state.needsSel = "";
    navigate("inbox", {inboxGlobal:true});
    return;
  }
  if (action === "space-settings" || action === "space-tools" || action === "space-memory") {
    const spaceId = id || state.activeSpaceId;
    if (!spaceId) return;
    if ((state.activeSpaceId !== spaceId || !state.spaceDetail) && !(await openSpaceOrRemove(spaceId))) return;
    if (state.activeSpaceId !== spaceId) return;
    workbench.dismiss();
    closeModal();
    closeSheet();
    state.needsSpace = "";
    state.resView = "";
    state.spaceSection = action.slice(6);
    state.view = "space";
    saveView();
    paint();
    $("page").scrollTop = 0;
    // Settings lists the saved keys too (the routing assistant picks one).
    spaceAdmin.loadSecrets(spaceId);
    if (state.spaceSection === "settings") {
      void colabUi.load();
      if (activeRelay(state)?.id && !activeRelay(state).offline) loadDevices(state,spaceId,invoke,paint);
      invoke("desktop.spaceReposStatus", { spaceId }).then((res) => {
        if (state.spaceSetup?.spaceId === spaceId) {
          state.spaceSetup.repoStatus = res;
          paint();
        }
      }).catch(() => {});
    }
    const then = button.dataset.then;
    if (then === "leave" || then === "delete") {
      document.querySelector(`#page [data-act="sa-${then}"]:not([disabled])`)?.click();
      return;
    }
    requestAnimationFrame(() => document.querySelector("#page .sx-head h1, #mm-h")?.focus?.({ preventScroll: true }));
    return;
  }
  if (action === "toggle-rail") {
    if(matchMedia("(min-width:701px)").matches){
      state.railHidden=!state.railHidden;saveView();paint();return;
    }
    const open = document.body.classList.toggle("rail-open");
    document.querySelector(".rail-shade").hidden = !open;
    document.querySelector(".topbar .rail-toggle")?.setAttribute("aria-expanded",String(open));
    return;
  }
  if (action === "workspace-menu") {
    closeRail();
    openDialog({ type: "workspaces" });
    return;
  }
  if (action === "switch-workspace") {
    switchWorkspace(id);
    return;
  }
  if (action === "project-board" || action === "project-sessions") {
    switchWorkspace(id,action === "project-board" ? "board" : "sessions");
    return;
  }
  if (action === "new-project" || action === "capture-idea" || action === "assign-idea" || action === "attach-project") {
    closeRail();
    openDialog({type:action === "new-project" ? "project" : action,id});
    return;
  }
  if (action === "new-workspace") {
    closeRail();
    clearDrafts("workspace-name", "workspace-path");
    openDialog({ type: "workspace" });
    return;
  }
  if (action === "space-board-new") {
    agentWork.loadAgents(state.activeSpaceId);
    state.spaceBoardNew = button.dataset.stage || "open";
    if (state.spaceBoardFilter !== "all") state.spaceBoardFilter = "all";
    paint();
    document.querySelector('#page form[data-form="space-board-create"] input[name="title"]')?.focus();
    return;
  }
  if (action === "space-card-delete" || action === "space-card-delete-cancel") {
    if (state.dialog?.type !== "space-card") return;
    state.dialog.confirmDelete = action === "space-card-delete";
    paintDialog();
    $("modal").querySelector(action === "space-card-delete" ? '[data-act="space-card-delete-confirm"]' : 'input[name="title"]')?.focus();
    return;
  }
  if (action === "space-card-delete-confirm") {
    const d = state.dialog;
    if (d?.type !== "space-card" || d.cardId !== id) return;
    button.disabled = true;
    let res;
    try {
      res = await invoke("desktop.spaceBoardDelete", { spaceId: d.spaceId, cardId: id });
    } finally {
      if (button.isConnected) button.disabled = false;
    }
    closeModal();
    await loadSpaceDetail(d.spaceId, { keepChannel: true });
    const freed = (res?.unlinkedIssues || []).map((i) => "#" + i.number).join(", ");
    announce(freed ? tr(`Card deleted. Issue ${freed} is not started anymore.`, `ลบการ์ดแล้ว Issue ${freed} กลับไปเป็นยังไม่เริ่ม`) : tr("Card deleted.", "ลบการ์ดแล้ว"));
    document.querySelector("#page .bd-card, #page .bd-lrow, #page [data-bd-new]")?.focus({ preventScroll: true });
    return;
  }
  if (action === "space-board-new-cancel") {
    state.spaceBoardNew = null;
    paint();
    document.querySelector('#page .bd [data-bd-new]')?.focus();
    return;
  }
  if (action === "new-task") {
    clearDrafts("new-task-title", "new-task-goal");
    openDialog({ type: "new-task", stage: button.dataset.stage });
    return;
  }
  if (action === "new-session") {
    closeRail();
    const real = realProjects(state.data);
    if (isGlobal(state) && real.length !== 1) openDialog({type:"project-target"});
    else startSession(isGlobal(state) ? real[0].id : state.workspaceId);
    return;
  }
  if (action === "start-project-session") {
    startSession(id);
    return;
  }
  if (action === "set-mode") {
    if (state.dialog?.type === "new-session") {
      state.dialog.mode = button.dataset.mode;
      paintDialog();
    }
    return;
  }
  if (action === "search") {
    openPalette();
    return;
  }
  if (action === "palette-go") {
    await runPaletteRow(Number(button.dataset.idx));
    return;
  }
  if (action === "palette-scope" && state.dialog?.type === "search") {
    setPaletteScope(id);
    $("search-box")?.focus();
    return;
  }
  if (action === "palette-recent" && state.dialog?.type === "search") {
    const box = $("search-box");
    if (box) { box.value = button.dataset.q || ""; box.focus(); paletteQuery(box.value); }
    return;
  }
  if (action === "palette-clear-recent" && state.dialog?.type === "search") {
    clearRecent();
    paintPalette();
    $("search-box")?.focus();
    return;
  }
  if (action === "handoff") {
    openDialog({ type: "handoff", id });
    return;
  }
  if (action === "manage-members") {
    if (state.taskId === id) openDialog({type:"members", id});
    return;
  }
  if (action === "investigate") {
    if (id === state.taskId) openDialog({type:"investigate",id});
    return;
  }
  if (action === "task-terminal") {
    await openTaskShell(id);
    return;
  }
  if (action === "sidebar-terminal") {
    // Sidebar Terminal row: the Terminal view (R9) with the open terminals, else a new shell for
    // this workspace (today's In-App Terminal), else the view's empty state.
    openTerminalView();
    if (showTerminalDock()) return;
    const project = state.data.workspaces.find(p=>p.id===state.workspaceId);
    if (project?.path && !project.sample && !project.folderless)
      { await openTaskTerminal({taskId:"ws:"+project.id,title:project.name+" · Terminal",workspaceName:project.name,invoke,onError:showError}); paint(); }
    else announce(tr("Attach a folder to this project to open a terminal.", "แนบโฟลเดอร์กับโปรเจกต์นี้ก่อนจึงจะเปิดเทอร์มินัลได้"));
    return;
  }
  if (action === "toggle-theme") {
    // Footer theme toggle: flips the hidden #appearance select, so the saved setting and the
    // Settings page stay the single source of truth.
    const picker = $("appearance");
    if (!picker) return;
    picker.value = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    picker.dispatchEvent(new Event("change", {bubbles:true}));
    return;
  }
  if (action === "workspace-terminal") {
    const wsId = id || state.workspaceId;
    const project = state.data.workspaces.find(p=>p.id===wsId);
    if (project?.path && !project.sample && !project.folderless)
      await openTaskTerminal({taskId:"ws:"+project.id,title:project.name+" · Terminal",workspaceName:project.name,invoke,onError:showError});
    return;
  }
  if (action === "reply-question" || action === "quote-message") {
    const parent = state.threadFor === state.taskId &&
      state.thread.find(message => message.id === id && !message.deleted && (action === "quote-message" || message.kind === "question"));
    if (parent) {
      const quoting = action === "quote-message";
      state.replyTargets.set(state.taskId, {id, quoting, request: button.dataset.request === "yes"});
      chatImages.selectDraft(state.taskId, draftKey(state.taskId, id, quoting));
      paint();
      $("message")?.focus();
    }
    return;
  }
  if (action === "cancel-reply") {
    state.replyTargets.delete(id);
    chatImages.selectDraft(id);
    paint();
    $("message")?.focus();
    return;
  }
  if (action === "chat-jump") {
    chatFollow.jump();
    return;
  }
  if (action === "thread-earlier") {
    await loadEarlierThread();
    return;
  }
  if (action === "jump-question") {
    if(state.deskMode==="workbench"){state.deskMode="conversation";saveView();paint();}
    if (!state.thread.some(m => m.id === id)) {
      pendingThreadPost = id;
      await loadDetails();
      if (pendingThreadPost === id) pendingThreadPost = "";
    }
    const message = $("thread")?.querySelector('[data-message="'+CSS.escape(id)+'"]');
    if (!message) return announce(tr("Message unavailable", "ไม่พบข้อความ"));
    message.classList.add("is-jump-target");
    setTimeout(() => message.classList.remove("is-jump-target"), 2400);
    message?.scrollIntoView({block:"center"});
    message?.focus({preventScroll:true});
    return;
  }
  if (action === "request") {
    const r = state.data.requests.find((q) => q.id === id);
    if (r) {
      showRequestProject(approvalOrigin(state.data,r).project?.id);
      const d = { type: "approval", id, runId: r.runId };
      openDialog(d);
      if (r.detailTruncated) await loadFullText(d);
    }
    return;
  }
  if (action === "input") {
    const row = state.data.inputs?.find(item=>item.id===id);
    if (row) {
      showRequestProject(row.workspaceId);
      openDialog({type:"input",id,questionId:row.questionId});
    }
    return;
  }
  if (action === "retry-models") {
    if (id) {
      loadCatalog(id, { retry: true });
      paint();
      fillSessionTuning();
    }
    return;
  }
  if (action === "worktree-refresh") {
    if (id) {
      loadWorktreeStatus(id, { force: true });
      paint();
    }
    return;
  }
  if (action === "toggle-session-checkpoint") {
    const x = state.data.sessions.find((y) => y.id === id);
    if (!x) return;
    const next = x.autoCheckpoint === false;
    await invoke("session.checkpoint.set", { sessionId: id, enabled: next });
    await refresh();
    const th = state.settings?.language === "th";
    announce(next ? (th ? "เปิดบันทึกขึ้น git อัตโนมัติแล้ว" : "Auto checkpoint turned on for this session.") : (th ? "ปิดบันทึกขึ้น git อัตโนมัติแล้ว" : "Auto checkpoint turned off for this session."));
    return;
  }
  if (action === "checkpoint-continue") {
    const th = state.settings?.language === "th";
    let card;
    try { card = JSON.parse(button.dataset.card || "{}"); } catch { return; }
    const taskId = button.dataset.task || state.taskId;
    const spaceId = state.activeSpaceId;
    if (!spaceId || !taskId) return;
    let res = await invoke("desktop.checkpointContinue", { spaceId, taskId, card });
    if (res?.needsClone) {
      const repoLabel = res.repo || card.repo || "repo";
      const ok = await confirmDialog({
        title: th
          ? `ยังไม่ได้โคลน ${repoLabel} บนเครื่องนี้ โคลนตอนนี้เลยไหม?`
          : `${repoLabel} is not cloned on this device yet. Clone it now?`,
        yes: th ? "โคลน" : "Clone", from: button,
      });
      if (!ok) return;
      const cloned = await invoke("desktop.spaceRepoClone", { spaceId, name: repoLabel });
      if (!cloned?.ok) {
        const msg = cloned?.error || cloned?.results?.[0]?.error || (th ? "โคลนไม่สำเร็จ" : "Clone failed.");
        announce(msg, true);
        return;
      }
      res = await invoke("desktop.checkpointContinue", { spaceId, taskId, card });
    }
    if (res?.ok) {
      await refresh();
      await loadThread(taskId);
      paint();
      announce(th
        ? `เริ่มทำต่อบน branch ${res.branch || ""}`
        : `Continuing on new branch ${res.branch || ""}`);
    }
    return;
  }
  if (action === "checkpoint-diff") {
    let card;
    try { card = JSON.parse(button.dataset.card || "{}"); } catch { return; }
    const d = {
      type: "read-message",
      id: "cp-diff-" + (card.commit || card.branch || Date.now()),
      format: "source",
      kind: tr("Checkpoint diff", "diff ของ checkpoint"),
      title: `Diff · ${card.branch || card.commit || ""}`,
      context: [card.repo, card.device],
      createdAt: Date.now(),
      fullBody: null,
    };
    openDialog(d);
    try {
      const res = await invoke("desktop.checkpointDiff", {
        spaceId: state.activeSpaceId,
        repo: card.repo,
        remote: card.remote,
        branch: card.branch,
        commit: card.commit,
      });
      if (state.dialog === d) {
        d.title = res?.title || d.title;
        d.fullBody = res?.body || tr("No diff output.", "ไม่มีความต่าง");
        paintDialog();
      }
    } catch (err) {
      if (state.dialog === d) {
        d.fullBody = tr("Could not load diff: " + String(err?.message || err), "โหลด diff ไม่ได้: " + detailError(err));
        paintDialog();
      }
    }
    return;
  }
  if (action === "worktree-diff") {
    const x = state.data.sessions.find((y) => y.id === id);
    if (!x) return;
    const d = {
      type: "read-message",
      id: "wt-diff-" + x.id,
      format: "source",
      kind: tr("Worktree diff", "diff ของ worktree"),
      title: "Diff · " + (x.branch || x.name),
      person: x,
      context: [workspace(state)?.name, x.worktree],
      createdAt: Date.now(),
      fullBody: null,
    };
    openDialog(d);
    try {
      const diff = await invoke("worktree.diff", { sessionId: x.id });
      if (state.dialog === d) {
        d.title = diff.title || d.title;
        d.fullBody = diff.body || "";
        paintDialog();
      }
    } catch (err) {
      if (state.dialog === d) {
        d.readError = detailError(err);
        paintDialog();
      }
    }
    return;
  }
  if (action === "worktree-commit-dialog") {
    const x = state.data.sessions.find((y) => y.id === id);
    if (!x) return;
    const info = await loadWorktreeStatus(x.id, { force: true });
    if (!info || info.error) { showError(backendText(info?.error) || tr("Could not read worktree status.", "อ่านสถานะ worktree ไม่ได้")); return; }
    if (!info.dirtyCount) { announce(tr("Worktree has no uncommitted changes.", "worktree นี้ไม่มีส่วนที่ยังไม่ commit")); return; }
    openDialog({
      type: "worktree-commit",
      id: x.id,
      name: x.name,
      branch: info.branch || x.branch || "worktree",
      dirtyCount: info.dirtyCount || 0,
      dirtyFiles: info.dirtyFiles || [],
    });
    return;
  }
  if (action === "worktree-merge-dialog") {
    const x = state.data.sessions.find((y) => y.id === id);
    if (!x) return;
    const info = await loadWorktreeStatus(x.id, { force: true });
    if (!info || info.error) { showError(backendText(info?.error) || tr("Could not read worktree status.", "อ่านสถานะ worktree ไม่ได้")); return; }
    if (!info.canMerge) { showError(backendText(info.mergeBlocker) || tr("This worktree cannot be merged right now.", "ตอนนี้ยัง merge worktree นี้ไม่ได้")); return; }
    openDialog({
      type: "worktree-merge",
      id: x.id,
      name: x.name,
      branch: info.branch || x.branch,
      baseBranch: info.baseBranch || "main",
      ahead: info.ahead || 0,
      stat: info.stat || "",
      changedFiles: info.changedFiles || [],
    });
    return;
  }
  if (action === "worktree-remove-dialog") {
    const x = state.data.sessions.find((y) => y.id === id);
    if (!x) return;
    const info = await loadWorktreeStatus(x.id, { force: true });
    openDialog({
      type: "worktree-remove",
      id: x.id,
      name: x.name,
      branch: info?.branch || x.branch || "worktree",
      baseBranch: info?.baseBranch || "main",
      ahead: info?.ahead || 0,
      dirtyCount: info?.dirtyCount || 0,
    });
    return;
  }
  if (action === "open-session-terminal") {
    const x = state.data.sessions.find((y) => y.id === id);
    if (state.dialog) closeModal();
    if (x) await openTaskTerminal({taskId:"session:"+x.id,title:x.name,workspaceName:state.data.workspaces.find(w=>w.id===x.workspaceId)?.name,invoke,onError:showError});
    await refresh();
    return;
  }
  if (action === "run-in-century") {
    // A tracked Claude / Agy / Grok / OpenCode / Pi session starts in Century's terminal,
    // bound to its session and on call for the board, so it answers @mentions.
    const x = state.data.sessions.find((y) => y.id === id);
    if (!x) return;
    await invoke("session.runInCentury", { sessionId: id });
    await openTaskTerminal({taskId:"session:"+x.id,title:x.name,workspaceName:state.data.workspaces.find(w=>w.id===x.workspaceId)?.name,invoke,onError:showError});
    await refresh();
    announce(tr(x.name + " is running in Century's terminal and answers @mentions.", x.name + " รันในเทอร์มินัลของ Century แล้ว และจะตอบ @mention"));
    return;
  }
  if (action === "rename-session" || action === "delete-session") {
    const x = state.data.sessions.find((y) => y.id === id);
    if (x) openDialog({ type: action, id, name: x.name, provider: x.provider, mode: x.mode, status: x.status, branch: x.branch });
    return;
  }
  if (action === "copy-session-id") {
    if (await copy(id)) announce(tr("Session ID copied.", "คัดลอกรหัสเซสชันแล้ว"));
    else openDialog({ type: "context", context: id, hint: tr("Select and copy this session ID.", "เลือกและคัดลอกรหัสเซสชันนี้") });
    return;
  }
  if (action === "stop-session") {
    const x = state.data.sessions.find((y) => y.id === id);
    if (x) openDialog({ type: "stop", id, runId: x.runId, name: x.name });
    return;
  }
  if (action === "retry") {
    await setup();
    return;
  }
  await locked([action,button.dataset.task || "",button.dataset.session || "",id || ""].join(":"), button, async () => {
    if (action === "reopen-session") {
      const targetSess = state.data.sessions.find(x => x.id === id);
      await invoke("session.reopen", { sessionId: id });
      await refresh();
      announce(targetSess?.mode === "managed" ? tr("Managed run restarted.", "เริ่มรันใหม่แล้ว") : tr("Terminal reopened and connected to Century board.", "เปิดเทอร์มินัลอีกครั้งและเชื่อมกับบอร์ดแล้ว"));
      return;
    }
    if (action === "open-group-chat") {
      const wsId = id || state.workspaceId;
      const ws = state.data.workspaces.find(w => w.id === wsId);
      if (!ws || ws.sample) throw new Error(tr("Open a project first to start a group chat.", "เปิดโปรเจกต์ก่อนจึงจะเริ่มห้องแชทรวมได้"));
      const wsSessions = state.data.sessions.filter(x => x.workspaceId === wsId && !x.roomPeer);
      const wsTasks = state.data.tasks
        .filter(t => t.workspaceId === wsId)
        .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
      let room = wsTasks.find(t => /group chat|team chat/i.test(t.title));
      if (!room) {
        const firstStage = projectStages(state.data, wsId)[0]?.stage || "open";
        room = await invoke("task.create", {
          workspaceId: wsId,
          title: `Team Group Chat · ${ws.name}`,
          goal: "Shared multi-agent group chat for all AI sessions in this workspace.",
          stage: firstStage,
          participantIds: wsSessions.map(x => x.id),
        });
      } else {
        const existingMembers = new Set(
          (state.data.participants || []).filter(p => p.taskId === room.id).map(p => p.sessionId),
        );
        for (const sess of wsSessions) {
          if (!existingMembers.has(sess.id)) {
            await invoke("task.participate", { taskId: room.id, sessionId: sess.id, joined: true });
          }
        }
      }
      await refresh();
      openTask(room.id);
      announce(tr("Opened " + room.title + ".", "เปิด " + room.title + " แล้ว"));
      return;
    }
    if (action === "copy-task-brief") {
      const sessionId = button.dataset.session || "";
      const res = await invoke("board.taskBrief", { taskId: id, sessionId });
      const brief = res?.brief || "";
      if (await copy(brief)) announce(tr("Agent brief copied to clipboard.", "คัดลอก brief ให้เอเจนต์แล้ว"));
      else
        openDialog({
          type: "context",
          context: brief,
          hint: tr("Select and copy the agent brief below.", "เลือกและคัดลอก brief ให้เอเจนต์ด้านล่าง"),
        });
      return;
    }
    if (["bring-cards", "save-cards", "transfer-apply", "transfer-undo"].includes(action)) {
      button.closest(".bd-menu")?.removeAttribute("open");
      return await cardTransfer(action, id);
    }
    if (action === "install-board-skill") {
      await invoke("board.installSkill", { workspaceId: id });
      if (state.taskId) await workbench.updateCard(state.taskId);
      announce(tr("Installed century-board skill in .agents/skills and .claude/skills.", "ติดตั้ง skill century-board ใน .agents/skills และ .claude/skills แล้ว"));
      return;
    }
    if (action === "participate") {
      const taskId = button.dataset.task, joined = button.dataset.joined === "true";
      // Blind test #11: Add on a Space #channel joins the agent to the channel's room, so every
      // device lists it (members, chips, @mentions). task.participate alone kept it on this one.
      const bound = spaceChannelBinding(state.data, taskId);
      const person = state.data.sessions.find(x => x.id === id);
      if (joined && bound && person && !person.roomPeer && person.mode !== "sample") {
        await invoke("desktop.spaceJoinChannel", {spaceId:bound.spaceId, channelId:bound.channelId, sessionId:id});
        await refresh();
        announce(tr(person.name + " joined #" + String(state.data.tasks.find(t => t.id === taskId)?.title || "").replace(/^#/, "").split(" · ")[0] + " on every device.",
          person.name + " เข้าร่วมห้องแล้ว ทุกเครื่องเห็น"));
        if (state.dialog?.type === "members") paintDialog();
        return;
      }
      await invoke("task.participate", {taskId, sessionId:id, joined});
      await refresh();
      return;
    }
    if (action === "ask-device-add") {
      // Blind user 2 #10: an agent of another device is added there; this posts the request in
      // the channel (a plain note, every device reads it) and marks the row "Asked".
      const taskId = button.dataset.task, device = button.dataset.device || "";
      const bound = spaceChannelBinding(state.data, taskId);
      if (!bound || !id || !device) return;
      const channel = (state.spaceDetail?.channels || []).find(c => c.id === bound.channelId)?.name
        || String(state.data.tasks.find(t => t.id === taskId)?.title || "").replace(/^#/, "").split(" · ")[0];
      await invoke("message.post", {taskId, kind:"note", body:askDeviceNote(state.settings?.language === "th", {agent:id, device, channel})});
      if (state.dialog?.type === "members") {
        state.dialog.asked = {...(state.dialog.asked || {}), [id]: true};
        paintDialog();
      }
      await refresh();
      announce(tr(`Asked ${device} to add ${id} in #${channel}.`, `ส่งคำขอให้ ${device} เพิ่ม ${id} ใน #${channel} แล้ว`));
      return;
    }
    if (action === "team-invite") {
      if (state.dialog?.type !== "members" || state.dialog.id !== id) return;
      if (await invoke("desktop.teamInvite", {taskId:id})) {
        announce(tr("Invitation saved. Share it privately with the member on the other device.", "บันทึกคำเชิญแล้ว ส่งให้คนบนอีกเครื่องแบบส่วนตัว"));
      }
      return;
    }
    if (action === "team-relay-invite") {
      const d = state.dialog;
      if (d?.type !== "members" || d.id !== id) return;
      const { ready, profile } = roomRelay(state, id);
      if (!ready) return;
      const res = await invoke("desktop.teamRelayInvite", { taskId:id, ...(profile ? { relayId:profile.id } : {}) });
      if (state.dialog !== d) return;
      if (res?.code) {
        state.dialog.relayCode = res.code;
        d.advanced = true;
        try { await navigator.clipboard?.writeText(res.code); } catch {}
        await refresh();
        if (state.dialog?.type === "members" && state.dialog.id === id) paintDialog();
        announce(tr("Cloud invite code copied. Paste it on your other device to join.", "คัดลอกโค้ดเชิญแล้ว วางบนอีกเครื่องเพื่อเข้าร่วม"));
      }
      return;
    }
    if (action === "copy-relay-code") {
      const code = state.dialog?.relayCode;
      if (!code) return;
      await navigator.clipboard.writeText(code);
      announce(tr("Invite code copied to clipboard.", "คัดลอกโค้ดเชิญแล้ว"));
      return;
    }
    if (action === "select-local-studio") {
      state.activeSpaceId = "";
      state.activeSpaceChannelId = "";
      state.spaceSection = "";
      state.needsSpace = "";
      state.forceLocalStudio = true;
      // A Space #channel conversation belongs to the Space: Local opens on its own home.
      if (state.taskId && (state.data.localSpaces?.channels || []).some((c) => c.localTaskId === state.taskId)) { closeSheet(); state.view = "overview"; }
      // Settings is global: from there the Local pill goes to Local's home like from a Space.
      if (state.view === "space" || state.view === "settings") state.view = "desk";
      saveView();
      paint();
      return;
    }
    if (action === "select-space") {
      await openSpaceOrRemove(id);
      return;
    }
    if (action === "select-space-channel") {
      state.spaceSection = "";
      state.resView = "";
      selectSpaceChannel(id);
      return;
    }
    if (action === "refresh-space") {
      if (state.activeSpaceId) {
        await loadSpaceDetail(state.activeSpaceId, { keepChannel: true });
        announce(tr("Space refreshed.", "รีเฟรช Space แล้ว"));
      }
      return;
    }
    if (action === "open-space-create") {
      await refreshProfiles();
      updateProfileSpaces();
      state.relaySync = (await syncWatch.current())?.relays || {};
      openDialog({ type: "space-create" });
      return;
    }
    if (action === "choose-relay") {
      await discoverSpaces(state, id, invoke, () => { paintDialog(); syncWatch.report(); });
      return;
    }
    if (action === "open-relay-space") {
      const relay = selectedRelay(state);
      const sp = state.dialog?.spaces?.find(row => row.id === id);
      if (!relay || !sp) return;
      if (sp.localSpaceId) await openSpace(sp.localSpaceId);
      else await openSpaceOnboardDialog(id, relay.id);
      return;
    }
    if (action === "open-space-add-channel") {
      if (!state.activeSpaceId) return;
      openDialog({ type: "space-add-channel", spaceId: state.activeSpaceId });
      return;
    }
    if (action === "open-space-onboard") {
      await openSpaceOnboardDialog(id || state.activeSpaceId);
      return;
    }
    // Blind user 3 #3: a file named in a channel that the Space shares opens in #share-resources.
    if (action === "open-shared-file") {
      openResources();
      state.spaceSelectedFile = id;
      state.resView = "";
      state.resPreview = false;
      paint();
      return;
    }
    if (action === "select-space-file") {
      state.spaceSelectedFile = id;
      state.resView = "";
      state.resPreview = false;
      state.resSaveError = "";
      paint();
      return;
    }
    if (await spaceWorkAction(action, id, button)) return;
    if (action === "space-sync-resources") {
      const res = await invoke("desktop.spaceSyncResources", { spaceId: id });
      // Remember what the last sync kept locally, for the conflict dot on share-resources.
      state.spaceConflicts = { ...(state.spaceConflicts || {}), [id]: Array.isArray(res?.conflicts) ? res.conflicts.length : 0 };
      // R6: keep the whole result for the resources banner and the conflict list.
      state.spaceSync = { ...state.spaceSync, [id]: {
        syncedCount: Number(res?.syncedCount) || 0,
        unchanged: Array.isArray(res?.unchanged) ? res.unchanged : [],
        conflicts: Array.isArray(res?.conflicts) ? res.conflicts.filter((p) => typeof p === "string") : [],
        skipped: Array.isArray(res?.skipped) ? res.skipped : [],
        resolved: [], at: Date.now(),
      } };
      state.resConflicts = {};
      // The open editor shows the Space's copy: reload it, and drop the draft of every file this
      // sync wrote (a stale draft kept showing the old text after a sync, QA play O6). A file kept
      // as a conflict keeps its draft and shows "Changed on both sides".
      // An unsaved edit is never thrown away: the file is marked "changed in the Space" with
      // Discard instead (state.resStale), and Save replaces the new version on purpose.
      const before = new Map((state.spaceDetail?.space?.id === id ? state.spaceDetail.files || [] : []).map((f) => [f.relPath, f.content || ""]));
      for (const rel of Array.isArray(res?.files) ? res.files : []) {
        const key = `space-file:${id}:${rel}`;
        if (drafts.has(key) && drafts.get(key) !== before.get(rel)) state.resStale = { ...state.resStale, [`${id}:${rel}`]: true };
        else { drafts.delete(key); if (state.resBase) delete state.resBase[key]; }
      }
      if (state.activeSpaceId === id) await loadSpaceDetail(id, { keepChannel: true }).catch(() => {});
      const summary = syncSummary(res);
      announce(summary.text, false, summary.hold ? 12000 : undefined,
        summary.review ? { act: "space-conflicts", id, label: state.settings?.language === "th" ? `ตรวจ ${summary.review} ไฟล์` : `Review ${summary.review === 1 ? "1 file" : summary.review + " files"}` } : undefined);
      if (state.activeSpaceId === id) paint();
      return;
    }
    if (action === "so-step") {
      if (state.dialog?.type !== "space-onboard") return;
      state.dialog.step = Math.max(1, Math.min(4, Number(id) || 1));
      paintDialog();
      $("modal").querySelector("#sw-q")?.focus({ preventScroll: true });
      return;
    }
    if (action === "so-path-mode") {
      if (state.dialog?.type !== "space-onboard") return;
      state.dialog.pathMode = id === "custom" ? "custom" : "default";
      paintDialog();
      void setupEdit.scanFolder(state.dialog);
      return;
    }
    if (action === "so-pick-base") {
      if (state.dialog?.type !== "space-onboard") return;
      const picked = await invoke("workspace.pick");
      if (picked) {
        await setupEdit.chooseFolder(state.dialog, picked);
      }
      return;
    }
    if (action === "so-preview-file") {
      if (state.dialog?.type !== "space-onboard") return;
      state.dialog.previewFile = id;
      paintDialog();
      return;
    }
    if (action === "so-recheck-tools") {
      if (state.dialog?.type !== "space-onboard") return;
      const res = await invoke("desktop.spaceCheckTools");
      state.dialog.tools = res.tools || [];
      paintDialog();
      return;
    }
    if (action === "so-agent-mode") {
      if (state.dialog?.type !== "space-onboard") return;
      state.dialog.agentMode = id === "existing" ? "existing" : "clean";
      paintDialog();
      return;
    }
    if (action === "so-provider") {
      if (state.dialog?.type !== "space-onboard") return;
      state.dialog.provider = id;
      // Blind user 2 #12: a name you typed stays; only the automatic name follows the tool.
      Object.assign(state.dialog, namesAfterToolPick(state.dialog, id, state.data?.sessions));
      paintDialog();
      return;
    }
    if (action === "so-submit") {
      if (state.dialog?.type !== "space-onboard") return;
      const d = state.dialog;
      const blocked = scanBlocks(d, state.settings?.language === "th");
      if (blocked) throw new Error(blocked);
      d.busy = true;
      paintDialog();
      try {
        // Editable setup: the Space's starter layout (or this device's, on an older relay).
        const plan = scanPlan(d);
        const folders = plan.folders;
        const chatChannels = (d.detail?.channels || []).filter((c) => c.kind === "chat");
        const channelIds = chatChannels
          .filter((c) => (d.channelIds ? d.channelIds[c.id] !== false : true))
          .map((c) => c.id);
        const secrets = {};
        if ((d.secretToolKey || "").trim()) secrets.SPACE_TOOL_KEY = d.secretToolKey.trim();
        // Key values typed in step 3 and not saved yet stay on this device, saved with the join.
        for (const [k, v] of Object.entries(d.values || {})) if (String(v || "").trim()) secrets[k] = String(v).trim();
        // Ticked under "Only in your folder": the Space gets them first, so a refusal stops here.
        if (plan.addFolders.length || plan.addRepos.length) {
          const route = { spaceId: d.spaceId, ...(d.relayId ? { relayId: d.relayId } : {}) };
          // The lists are replaced as a whole: start from what the Space has now.
          const now = await invoke("desktop.spaceDetail", route);
          const addFolders = plan.addFolders.filter((f) => !layoutOf(now).includes(f));
          const addRepos = plan.addRepos.filter((r) => !reposOf(now).some((x) => x.name === r.name));
          // Kept on the dialog: a retry still links them after a later step failed.
          d.linkLater = [...(d.linkLater || []), ...addRepos.filter((r) => !r.linked)];
          if (addFolders.length || addRepos.length) await invoke("desktop.spaceUpdate", {
            ...route,
            ...(addFolders.length ? { folders: [...layoutOf(now), ...addFolders] } : {}),
            ...(addRepos.length ? { repos: [...reposOf(now), ...addRepos.map((r) => ({ name: r.name, url: r.origin }))]
              .map((r) => (r.branch ? { name: r.name, url: r.url, branch: r.branch } : { name: r.name, url: r.url })) } : {}),
          });
          d.detail = await invoke("desktop.spaceDetail", route);
          d.folderList = layoutOf(d.detail);
          await setupEdit.scanFolder(d);
        }
        const res = await invoke("desktop.spaceOnboard", {
          spaceId: d.spaceId,
          ...(d.relayId ? { relayId: d.relayId } : {}),
          ...folderChoice(d),
          folders,
          channelIds,
          credMode: "local",
          secrets,
          agentMode: d.agentMode || "clean",
          provider: d.provider || "Codex",
          agentName: (d.agentName || "").trim() || autoAgentBase(d.provider || "Codex"),
          existingSessionId: d.existingSessionId || "",
          autoBrief: d.autoBrief !== false,
        });
        if (res?.workspaceId) {
          await invoke("board.installSkill", { workspaceId: res.workspaceId }).catch(() => {});
        }
        // Repos ticked in step 1. The Space is joined by now: a repo that fails is said, and its
        // row in This device › Repos can try again.
        d.problems = [];
        const repoCall = async (op, name, extra) => {
          try {
            const out = await invoke(op, { spaceId: res.spaceId || d.spaceId, name, wsPath: res.localWsPath, ...extra });
            const bad = out?.gitMissing ? out.error : (out?.results || []).find((r) => !r.ok)?.error;
            if (bad) throw new Error(`${name}: ${bad}`);
          } catch (err) { d.problems.push(detailError(err)); }
        };
        for (const r of d.linkLater || []) await repoCall("desktop.spaceRepoLink", r.name, { path: r.path });
        for (const name of plan.clone) await repoCall("desktop.spaceRepoClone", name, {});
        // Step 4 role and persona (Agent profiles): saved on the new agent; a failure never
        // undoes the join, it is shown and the profile can be set from the session page.
        const role = String(d.apRole || "").trim(), persona = String(d.apPersona || "").trim();
        if (res?.sessionId && (d.agentMode || "clean") !== "existing" && (role || persona || d.apTemplate)) {
          await invoke("agent.profile.set", { sessionId: res.sessionId, role, persona, template: d.apTemplate || "",
            ...(d.apInstructions ? { instructions: d.apInstructions } : {}) }).catch((err) => d.problems.push(detailError(err)));
        }
        d.linkLater = [];
        d.spaceId = res.spaceId || d.spaceId;
        state.activeSpaceId = d.spaceId;
        state.spaceDetail = null;
        await refresh();
        await loadSpacesList({ force: true }).catch(() => {});
        await loadSpaceDetail(d.spaceId, { selectChannel: res?.channels?.[0]?.channelId || "" });
        announce(tr(`Workspace created at ${res.localWsPath} and joined Space.`, `สร้าง Workspace ที่ ${res.localWsPath} และเข้าร่วม Space แล้ว`));
        // Blind test #2: setup ends with the agent started and a test ping it answered.
        const first = (res?.channels || []).find((c) => c.name === "general") || res?.channels?.[0];
        const agent = state.data.sessions.find((x) => x.id === res?.sessionId);
        // Opening the Space shows #general behind; the wizard comes back on its last screen.
        if (agent && first?.localTaskId) {
          d.check = { phase: "start", sessionId: agent.id, name: agent.name, taskId: first.localTaskId, channelId: first.channelId, channel: first.name || "general" };
          d.busy = false;
          if (state.dialog !== d) openDialog(d);
          else paintDialog();
          runSetupCheck(d).catch(showError);
          return;
        }
        if (state.dialog === d) closeModal();
        if (d.problems.length) announce(d.problems.join(" "), true);
      } finally {
        if (state.dialog === d) {
          d.busy = false;
          paintDialog();
        }
      }
      return;
    }
    if (action === "so-check-again") {
      if (state.dialog?.type === "space-onboard" && state.dialog.check) runSetupCheck(state.dialog).catch(showError);
      return;
    }
    if (action === "so-check-done") {
      const d = state.dialog;
      if (d?.type !== "space-onboard") return;
      const c = d.check;
      closeModal();
      if (c?.taskId && state.data.tasks.some((t) => t.id === c.taskId)) openTask(c.taskId);
      return;
    }
    if (action === "session-connection") {
      const person = sessions(state).find(session => session.id === id);
      if (!person) return;
      const context = await invoke("session.connection", {sessionId:id});
      if (state.view === "sessions" && state.sessionId === id && !state.taskId && !state.dialog) openDialog({
        type:"connection", context,
        hint:tr("Use these shell instructions in the terminal for "+person.name+".", "ใช้คำสั่งเหล่านี้ในเทอร์มินัลของ "+person.name),
      });
      return;
    }
    if (action === "pick-folder") {
      const source = state.dialog;
      if (!["workspace","project","attach-project"].includes(source?.type)) return;
      const selected = await invoke("workspace.pick");
      if (!selected || state.dialog !== source) return;
      const newName = selected.split(/[\\/]/).filter(Boolean).pop() || selected;
      const path = $("modal").querySelector('input[name="path"]'),
        name = $("modal").querySelector('input[name="name"]');
      path.value = selected;
      if (path.dataset.draft) drafts.set(path.dataset.draft, selected);
      if (name && !name.value.trim()) {
        name.value = newName;
        if (name.dataset.draft) drafts.set(name.dataset.draft, newName);
      }
      (name || path).focus();
      return;
    }
    if (action === "copy-context") {
      await copiedContext(id);
      return;
    }
    if (action === "copy-prepared") {
      const connection = state.dialog?.type === "connection";
      if (await copy(state.dialog?.context)) announce(connection ? tr("Connection instructions copied.", "คัดลอกวิธีเชื่อมต่อแล้ว") : tr("Task context copied.", "คัดลอกบริบทของงานแล้ว"));
      else showError(tr("Select the text and copy it.", "เลือกข้อความแล้วคัดลอก"));
      return;
    }
    if (action === "copy-task-id" || action === "copy-locator") {
      const value =
        action === "copy-task-id"
          ? id
          : state.data.sessions.find((x) => x.id === id)?.locator;
      if (await copy(value))
        announce(
          action === "copy-task-id"
            ? tr("Task ID copied.", "คัดลอกรหัสงานแล้ว")
            : tr("Session location copied.", "คัดลอกตำแหน่งของเซสชันแล้ว"),
        );
      else
        openDialog({
          type: "context",
          context: value || "",
          hint: tr("Select and copy this text.", "เลือกและคัดลอกข้อความนี้"),
        });
      return;
    }
    if (action === "answer") {
      const runId = button.dataset.run,
        allow = button.dataset.allow === "yes";
      const key = "approval-answer-" + runId + "-" + id;
      if (locks.has(key)) return;
      locks.add(key);
      try {
        const r = state.data.requests.find(
          (x) => x.id === id && x.runId === runId,
        );
        if (r?.status !== "pending")
          throw new Error(tr("This request is no longer pending.", "คำขอนี้ไม่ได้รออยู่แล้ว"));
        if (allow && r.detailTruncated && !(state.dialog?.type === "approval" && state.dialog.id === id &&
            state.dialog.runId === runId && typeof state.dialog.fullBody === "string"))
          throw new Error(tr("Open the full request details before approving.", "เปิดดูรายละเอียดคำขอให้ครบก่อนอนุญาต"));
        await invoke("approval.answer", { id, runId, allow });
        if (state.dialog?.type==="approval" && state.dialog.id===id && state.dialog.runId===runId) closeModal();
        announce(
          allow ? tr("Approval sent to this run.", "ส่งคำอนุญาตให้รันนี้แล้ว") : tr("Decline sent to this run.", "แจ้งไม่อนุญาตให้รันนี้แล้ว"),
        );
        await refresh();
      } finally {
        locks.delete(key);
      }
      return;
    }
    if (action === "confirm-delete-session") {
      const gone = state.data.sessions.find((x) => x.id === id);
      await invoke("session.delete", { sessionId: id });
      closeModal();
      if (state.sessionId === id) state.sessionId = "";
      await refresh();
      announce(tr((gone?.name || "Session") + " deleted. Its messages stay on their cards.", "ลบ " + (gone?.name || "เซสชัน") + " แล้ว ข้อความยังอยู่บนการ์ด"));
      return;
    }
    if (action === "confirm-stop") {
      await invoke("session.stop", {
        sessionId: id,
        runId: button.dataset.run,
      });
      closeModal();
      announce(tr("Run stopped.", "หยุดรันแล้ว"));
      await refresh();
    }
  });
}
document.addEventListener("click", (e) => {
  if (e.target === $("modal") || e.target === $("sheet")) {
    const rect = e.target.getBoundingClientRect();
    if (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    ) {
      if (e.target === $("modal")) closeModal();
      else closeSheet();
    }
    return;
  }
  const b = e.target.closest("[data-act]");
  if (!b) return;
  e.preventDefault();
  act(b).catch(showError);
});
for (const [id, close] of [
  ["modal", closeModal],
  ["sheet", closeSheet],
])
  $(id).addEventListener("cancel", (e) => {
    e.preventDefault();
    close();
  });
document.addEventListener("input", (e) => {
  const el = e.target;
  if (el.form?.dataset.form === "welcome-relay") el.form.querySelector("output").textContent = "";
  if(workbench.onInput(el))return;
  if (el.dataset.soInput && state.dialog?.type === "space-onboard") {
    state.dialog[el.dataset.soInput] = el.value;
    // Blind user 2 #12: the Summary shows the name as you type it.
    if (el.dataset.soInput === "agentName") {
      const d = state.dialog;
      const name = summaryAgentName(d, d.provider || "Codex", d.detail?.space);
      for (const live of $("modal").querySelectorAll('[data-so-live="agentName"]')) live.textContent = name;
    }
    return;
  }
  if (el.dataset.draft) drafts.set(el.dataset.draft, el.value);
  // The version this unsaved text started from (space-work.js warns when the Space moves past it).
  if (el.name === "content" && el.form?.dataset.form === "space-file-save" && !state.resBase?.[el.dataset.draft]) {
    state.resBase = { ...state.resBase, [el.dataset.draft]: Number(el.form.elements.baseVersion?.value) || 1 };
  }
  if (state.dialog?.type === "space-create" && el.form?.dataset.form === "space-create" && ["name", "wsFolderName", "description"].includes(el.name))
    state.dialog[el.name] = el.value;
  // The folder field shows the name the relay will derive from the Space name (same slug rule).
  if (el.name === "name" && el.form?.dataset.form === "space-create" && el.form.elements.wsFolderName) {
    const slug = el.value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "space";
    el.form.elements.wsFolderName.placeholder = `${slug}-ws`;
  }
  if (el.id === "search-box") paletteQuery(el.value);
});
async function moveTask(taskId, stage) {
  const task = state.data.tasks.find(t=>t.id===taskId);
  const step = task && projectStages(state.data,task.workspaceId).find(row=>row.stage===stage);
  if (!step) return;
  await invoke("task.move", { taskId, stage });
  await refresh();
  announce(tr("Moved to " + step.label + ".", "ย้ายไป " + stageWord(step.stage, step.label) + " แล้ว"));
}
document.addEventListener("change", (e) => {
  const el = e.target;
  if (el.dataset.change === "room-relay" && state.dialog?.type === "members") {
    state.dialog.roomRelayId = el.value;
    state.dialog.advanced = true;
    paintDialog();
    $("modal").querySelector('[data-change="room-relay"]')?.focus();
    return;
  }
  if(workbench.onChange(el))return;
  if (el.dataset.change === "set-user-name") {
    const val = (el.value || "").trim() || "Sam";
    const next = saveSettings({ userName: val });
    applySettingsToDom(state, next);
    paint();
    announce(tr(`Profile name updated to ${val}.`, `เปลี่ยนชื่อเป็น ${personName(val)} แล้ว`));
    return;
  }
  if (el.dataset.change === "reader-size") {
    applyReadingSize(el.value);
    saveView();
    return;
  }
  if (el.dataset.draft) drafts.set(el.dataset.draft, el.value);
  if (e.isTrusted && el.name === "recipientId") state.mentionAddressed?.delete(el.form?.dataset.task);
  if (el.dataset.soFolder && state.dialog?.type === "space-onboard") {
    state.dialog.folders = { repos: true, docs: true, rules: true, "share-resources": true, ...(state.dialog.folders || {}) };
    state.dialog.folders[el.dataset.soFolder] = el.checked;
    paintDialog();
    return;
  }
  if (el.dataset.soChannel && state.dialog?.type === "space-onboard") {
    state.dialog.channelIds = { ...(state.dialog.channelIds || {}) };
    state.dialog.channelIds[el.dataset.soChannel] = el.checked;
    paintDialog();
    return;
  }
  if (el.dataset.soSelect && state.dialog?.type === "space-onboard") {
    state.dialog[el.dataset.soSelect] = el.value;
    paintDialog();
    return;
  }
  if ("soAutobrief" in el.dataset && state.dialog?.type === "space-onboard") {
    state.dialog.autoBrief = el.checked;
    return;
  }
  if (el.dataset.change === "space-issue-priority") {
    locked("space-issue-" + el.dataset.issue, el, async () => {
      await invoke("desktop.spaceIssueUpdate", { spaceId: el.dataset.space, issueId: el.dataset.issue, priority: el.value });
      await loadSpaceDetail(el.dataset.space, { keepChannel: true });
      announce(state.settings?.language === "th" ? "อัปเดตความสำคัญของ Issue แล้ว" : "Issue priority updated.");
    });
    return;
  }
  if (el.dataset.change === "space-resolve-ack" && state.dialog?.type === "space-resolve") {
    state.dialog.ack = el.checked;
    paintDialog();
    return;
  }
  if (el.dataset.change === "space-issue-status") {
    locked("space-issue-" + el.dataset.issue, el, async () => {
      await invoke("desktop.spaceIssueUpdate", { spaceId: el.dataset.space, issueId: el.dataset.issue, status: el.value });
      await loadSpaceDetail(el.dataset.space, { keepChannel: true });
      announce(tr("Issue status updated.", "อัปเดตสถานะ Issue แล้ว"));
    });
    return;
  }
  if (el.dataset.change === "move")
    locked("move-" + el.dataset.task, el, async () => {
      await moveTask(el.dataset.task, el.value);
    }).finally(() => {
      const row = state.data.tasks.find((x) => x.id === el.dataset.task);
      if (row && el.isConnected) el.value = row.stage;
    });
});
document.addEventListener("submit", (e) => {
  const form = e.target;
  if (!form.dataset.form) return;
  e.preventDefault();
  const mode = form.dataset.form,
    sourceDialog = state.dialog,
    fields = new FormData(form),
    data = Object.fromEntries(fields);
  for (const [key, val] of Object.entries(data))
    if (typeof val === "string" && key !== "body" && key !== "text") data[key] = val.trim();
  const submit = form.querySelector(
    "button[type=submit],.compose-foot .primary,.modal-foot .primary",
  );
  // A reply and the main composer can both be submitted while the thread is refreshing.
  const submissionKey = mode === "message"
    ? draftKey(form.dataset.task, form.dataset.reply, form.dataset.quote === "yes")
    : mode + "-" + (form.dataset.id || form.dataset.task || form.dataset.run || "");
  locked(
    submissionKey,
    submit,
    async () => {
      if(mode==="step"){
        const taskId=form.dataset.task,parentId=form.dataset.parent||null;
        if(taskId!==state.taskId)throw new Error(tr("Open the card before adding a step.", "เปิดการ์ดก่อนเพิ่มขั้นตอน"));
        await invoke("step.add",{taskId,title:data.title,parentId});
        clearSubmitted(form.elements.title.dataset.draft,fields.get("title"));
        form.reset();await workbench.updateCard(taskId);return;
      }
      if (mode === "welcome-relay") return welcomeRelay(form, false);
      if (mode === "space-create") {
        if (sourceDialog !== state.dialog || sourceDialog?.type !== "space-create") return;
        const relayId = selectedRelay(state)?.id;
        if (!relayId) throw new Error(tr("Choose a relay first.", "เลือกรีเลย์ก่อน"));
        const route = { relayId };
        // Editable setup: the template's chat channels (Dev team, Product, Blank), as edited.
        const picked = templateChannels(state.spaceTemplate || templateDraft("dev"), state.settings?.language === "th");
        if (picked.error) throw new Error(picked.error);
        const res = await invoke("desktop.spaceCreate", {
          ...route,
          name: data.name,
          wsFolderName: data.wsFolderName || "",
          // An empty description is left out so the relay's default Space description is used.
          ...(String(data.description || "").trim() ? { description: data.description } : {}),
          ...(picked.channels ? { channels: picked.channels } : {}),
        });
        // A relay from before templates made its default channels: bring them to the template.
        if (picked.channels) await reconcileTemplate((op, p) => invoke(op, { ...p, ...route }), res, picked.channels).catch((err) => showError(err));
        state.spaceTemplate = null;
        closeModal();
        if (res?.space?.id) {
          await openSpaceOnboardDialog(res.space.id, relayId);
          announce(tr("Space created. Finish setup to make its folder.", "สร้าง Space แล้ว ตั้งค่าให้เสร็จเพื่อสร้างโฟลเดอร์"));
        }
        return;
      }
      if (mode === "space-add-channel") {
        const spaceId = form.dataset.space;
        const res = await invoke("desktop.spaceCreateChannel", {
          spaceId,
          name: data.name,
          kind: data.kind || "chat",
          topic: data.topic || "",
        });
        closeModal();
        // Blind user 2 #10: the device that creates a chat channel joins it with its own agents
        // (creatorAgents in spaces.js) and lands in the conversation, not on a Join page.
        const ch = res?.channel;
        const name = ch?.name || data.name;
        const detailNow = state.spaceDetail?.space?.id === spaceId ? state.spaceDetail : null;
        const agents = ch?.id && (ch.kind || data.kind || "chat") === "chat" ? creatorAgents(state, detailNow) : [];
        const joined = [];
        let joinError = null;
        for (const sessionId of agents) {
          try {
            await invoke("desktop.spaceJoinChannel", { spaceId, channelId: ch.id, sessionId });
            joined.push(state.data.sessions.find((x) => x.id === sessionId)?.name || sessionId);
          } catch (err) {
            joinError = err;
          }
        }
        if (joined.length) await refresh();
        await loadSpaceDetail(spaceId, { selectChannel: ch?.id || "" });
        announce(joined.length
          ? tr(`Created #${name}. ${joined.join(", ")} joined it on this device.`, `สร้าง #${name} แล้ว ${joined.join(", ")} เข้าห้องบนเครื่องนี้แล้ว`)
          : tr(`Created #${name}.`, `สร้าง #${name} แล้ว`));
        if (joinError) showError(tr(`#${name} was created, but joining it on this device failed: ${detailError(joinError)} Use Join #${name} to try again.`,
          `สร้าง #${name} แล้ว แต่เข้าห้องบนเครื่องนี้ไม่สำเร็จ: ${detailError(joinError)} กด เข้าร่วม #${name} เพื่อลองอีกครั้ง`));
        return;
      }
      if (mode === "space-join-channel") {
        const spaceId = form.dataset.space;
        const channelId = form.dataset.channel;
        await invoke("desktop.spaceJoinChannel", {
          spaceId,
          channelId,
          sessionId: data.sessionId,
        });
        await refresh();
        await loadSpaceDetail(spaceId, { selectChannel: channelId });
        announce(tr("Joined channel on this device.", "เข้าร่วมห้องบนเครื่องนี้แล้ว"));
        return;
      }
      if (mode === "space-board-create") {
        const spaceId = form.dataset.space;
        // Blind user 2 #2: the assignee is a picker; an agent picked gets the card in its inbox.
        const who = readAssignee(state, state.spaceDetail, data.assignee);
        const author = state.settings?.userName || "You";
        const made = await invoke("desktop.spaceBoardCreate", {
          spaceId,
          channelId: form.dataset.channel,
          title: data.title,
          body: data.body || "",
          stage: data.stage || "open",
          assignee: who.name,
          assigneeId: who.assigneeId,
          author,
        });
        form.reset();
        state.spaceBoardNew = null;
        drafts.delete("space-board-title");
        const sent = await sendCard(spaceId, (made?.card || made)?.id, who, author);
        await loadSpaceDetail(spaceId, { keepChannel: true });
        announce(sent || tr("Task card added.", "เพิ่มการ์ดงานแล้ว"));
        return;
      }
      if (mode === "space-card-edit") {
        const spaceId = form.dataset.space, cardId = form.dataset.id;
        const card = (state.spaceDetail?.boardCards || []).find((c) => c.id === cardId);
        const who = readAssignee(state, state.spaceDetail, data.assignee);
        const changed = !card || String(card.assignee || "") !== who.name || (who.assigneeId && card.assigneeId !== who.assigneeId);
        await invoke("desktop.spaceBoardUpdate", {
          spaceId,
          cardId,
          title: data.title,
          body: String(fields.get("body") || ""),
          ...(changed && !who.agentId ? { assignee: who.name, assigneeId: who.assigneeId } : {}),
        });
        const sent = changed ? await sendCard(spaceId, cardId, who, state.settings?.userName || "You") : "";
        closeModal();
        await loadSpaceDetail(spaceId, { keepChannel: true });
        announce(sent || tr("Card saved.", "บันทึกการ์ดแล้ว"));
        document.querySelector(`#page [data-id="${CSS.escape(cardId)}"]`)?.focus({ preventScroll: true });
        return;
      }
      if (mode === "space-issue-create") {
        const spaceId = form.dataset.space;
        await invoke("desktop.spaceIssueCreate", {
          spaceId,
          channelId: form.dataset.channel,
          title: data.title,
          body: data.body || "",
          priority: data.priority || "medium",
          assignee: data.assignee || "",
          author: state.settings?.userName || "You",
        });
        form.reset();
        drafts.delete("space-issue-title");
        drafts.delete("space-issue-body");
        if (sourceDialog?.type === "space-issue-new") closeModal();
        await loadSpaceDetail(spaceId, { keepChannel: true });
        announce(tr("Issue reported.", "แจ้ง Issue แล้ว"));
        return;
      }
      if (mode === "space-file-new") {
        const spaceId = form.dataset.space;
        // R6: the form offers only docs/, rules/ and share-resources/ plus a name.
        const name = String(data.name || "").replace(/^\/+/, "");
        const relPath = data.relPath || (data.folder && name ? `${data.folder}/${name}` : "");
        state.resNewFolder = data.folder || "";
        state.resNewError = "";
        try {
          await invoke("desktop.spaceFileSave", {
            spaceId,
            relPath,
            content: `# ${relPath}\n\n`,
            updatedBy: state.settings?.userName || "You",
            baseVersion: 0, // only when there is no such file
          });
        } catch (err) {
          const taken = rawError(err).includes("changed in the Space since you opened it");
          if (taken) await loadSpaceDetail(spaceId, { keepChannel: true }).catch(() => {});
          state.resNewError = taken ? tr(`${relPath} already exists.`, `มี ${relPath} อยู่แล้ว`) : detailError(err);
          paint();
          throw err;
        }
        drafts.delete("space-file-new-name");
        form.reset();
        state.spaceSelectedFile = relPath;
        await loadSpaceDetail(spaceId, { keepChannel: true });
        announce(tr(`Created ${relPath}.`, `สร้าง ${relPath} แล้ว`));
        return;
      }
      if (mode === "space-file-save") {
        const spaceId = form.dataset.space;
        state.resSaveError = "";
        try {
          await invoke("desktop.spaceFileSave", {
            spaceId,
            relPath: data.relPath,
            content: fields.get("content") || "",
            updatedBy: state.settings?.userName || "You",
            baseVersion: Number(data.baseVersion) || 1,
          });
        } catch (err) {
          if (rawError(err).includes("changed in the Space since you opened it")) {
            // Somebody saved first: show their version number and let the owner choose.
            state.resStale = { ...state.resStale, [`${spaceId}:${data.relPath}`]: true };
            await loadSpaceDetail(spaceId, { keepChannel: true }).catch(() => {});
          } else state.resSaveError = detailError(err);
          paint();
          throw err;
        }
        drafts.delete(`space-file:${spaceId}:${data.relPath}`);
        if (state.resStale) delete state.resStale[`${spaceId}:${data.relPath}`];
        if (state.resBase) delete state.resBase[`space-file:${spaceId}:${data.relPath}`];
        state.resPreviewText = null;
        // Saving from this device marks the file as synced (H1), so it is no longer a conflict.
        markResolved(spaceId, data.relPath);
        await loadSpaceDetail(spaceId, { keepChannel: true });
        announce(tr(`Saved & synced ${data.relPath}.`, `บันทึกและซิงก์ ${data.relPath} แล้ว`));
        return;
      }
      if (mode === "space-secret-set") {
        const spaceId = form.dataset.space;
        const res = await invoke("desktop.spaceSecretSet", {
          spaceId,
          keyName: data.keyName,
          value: data.value || "",
        });
        form.reset();
        await loadSpaceDetail(spaceId, { keepChannel: true });
        await spaceAdmin.loadSecrets(spaceId);
        announce(res.configured ? tr(`Saved local secret ${res.keyName}.`, `บันทึกความลับในเครื่อง ${res.keyName} แล้ว`) : tr(`Cleared local secret ${res.keyName}.`, `ล้างความลับในเครื่อง ${res.keyName} แล้ว`));
        return;
      }
      if (mode === "team-join") {
        const taskId = form.dataset.task;
        if (state.dialog?.type !== "members" || state.dialog.id !== taskId) return;
        const session = state.data.sessions.find(person => person.id === data.sessionId);
        const task = state.data.tasks.find(item => item.id === taskId);
        if (!task || !session || session.workspaceId !== task.workspaceId || session.mode === "sample" || session.roomPeer)
          throw new Error(tr("Choose a local session from this project.", "เลือกเซสชันในเครื่องจากโปรเจกต์นี้"));
        const code = String(data.code || "").trim();
        const joined = code
          ? await invoke("desktop.teamJoinCode", {taskId, sessionId:session.id, code})
          : await invoke("desktop.teamJoin", {taskId, sessionId:session.id});
        if (joined) {
          await refresh();
          if (state.dialog === sourceDialog) closeModal();
          announce(tr(session.name + " joined the shared conversation.", session.name + " เข้าร่วมบทสนทนาแล้ว"));
        }
        return;
      }
      if (mode === "project") {
        const record = await invoke("project.create",{...newProjectSubmission(fields),installSkill:state.autoInstallSkill!==false});
        await refresh();
        if (state.dialog === sourceDialog) switchWorkspace(record.id);
        announce(record.skillInstalled ? tr("Project created and century-board skill installed.", "สร้างโปรเจกต์และติดตั้ง skill century-board แล้ว") : tr("Project created.", "สร้างโปรเจกต์แล้ว"));
        return;
      }
      if (mode === "attach-project") {
        const id = form.dataset.id;
        const record = await invoke("project.attach",{workspaceId:id,path:data.path,installSkill:state.autoInstallSkill!==false});
        if (state.dialog === sourceDialog) closeModal();
        await refresh();
        announce(record?.skillInstalled ? tr("Project folder attached and century-board skill installed.", "แนบโฟลเดอร์และติดตั้ง skill century-board แล้ว") : tr("Project folder attached.", "แนบโฟลเดอร์แล้ว"));
        return;
      }
      if (mode === "idea") {
        if (!data.title) throw new Error(tr("Write an idea before saving it.", "เขียนไอเดียก่อนบันทึก"));
        await invoke("idea.capture",{title:data.title});
        if (state.dialog === sourceDialog) closeModal();
        await refresh();
        announce(tr("Idea saved.", "บันทึกไอเดียแล้ว"));
        return;
      }
      if (mode === "assign-idea") {
        const row = await invoke("idea.assign",{id:form.dataset.id,workspaceId:data.workspaceId});
        await refresh();
        if (state.dialog === sourceDialog) {
          switchWorkspace(row.workspaceId,"board");
          openTask(row.id);
        }
        return;
      }
      if (mode === "session-model") {
        const id = form.dataset.id, restart = form.dataset.restart === "true";
        const row = await invoke("session.configure", {sessionId: id, model: data.model, effort: data.effort, restart});
        await refresh();
        if (restart) await reattachTaskTerminal({taskId:"session:"+row.id,title:row.name,
          workspaceName:state.data.workspaces.find(w=>w.id===row.workspaceId)?.name,invoke,onError:showError});
        const what = [row.model || tr("default model", "โมเดลเริ่มต้น"), row.effort ? tr(row.effort + " effort", "ระดับการคิด " + row.effort) : ""].filter(Boolean).join(", ");
        announce(restart ? tr(row.name + " restarted on " + what + ".", "เริ่ม " + row.name + " ใหม่ด้วย " + what + " แล้ว") : tr(row.name + " will start on " + what + ".", row.name + " จะเริ่มด้วย " + what));
        return;
      }
      if (mode === "worktree-commit") {
        const id = form.dataset.id;
        const message = String(data.message || "").trim();
        if (!message) throw new Error(tr("Enter a commit message before committing.", "ใส่ข้อความ commit ก่อน"));
        const res = await invoke("worktree.commit", { sessionId: id, message });
        delete state.worktreeStatus[id];
        if (state.dialog === sourceDialog) closeModal();
        await refresh();
        loadWorktreeStatus(id, { force: true });
        announce(
          tr("Committed " + (res.fileCount || 0) + (res.fileCount === 1 ? " file" : " files") +
          " on " + (res.branch || "worktree") + (res.commit ? " (" + res.commit + ")" : "") + ".",
          "commit " + (res.fileCount || 0) + " ไฟล์บน " + (res.branch || "worktree") + (res.commit ? " (" + res.commit + ")" : "") + " แล้ว"),
        );
        return;
      }
      if (mode === "worktree-merge") {
        const id = form.dataset.id;
        const removeAfter = Boolean(fields.get("removeAfter"));
        const res = await invoke("worktree.merge", { sessionId: id, removeAfter });
        delete state.worktreeStatus[id];
        if (state.dialog === sourceDialog) closeModal();
        await refresh();
        if (!res.removed) loadWorktreeStatus(id, { force: true });
        announce(
          tr("Merged " + res.branch + " into " + res.baseBranch +
          (res.commit ? " (" + res.commit + ")" : "") +
          (res.removed ? " and removed worktree." : "."),
          "merge " + res.branch + " เข้า " + res.baseBranch + (res.commit ? " (" + res.commit + ")" : "") + (res.removed ? " และลบ worktree แล้ว" : " แล้ว")),
        );
        return;
      }
      if (mode === "worktree-remove") {
        const id = form.dataset.id;
        const force = Boolean(fields.get("force"));
        const res = await invoke("worktree.remove", { sessionId: id, force });
        delete state.worktreeStatus[id];
        if (state.dialog === sourceDialog) closeModal();
        await refresh();
        announce(tr("Removed worktree " + (res.branch || "") + ".", "ลบ worktree " + (res.branch || "") + " แล้ว"));
        return;
      }
      if (mode === "rename-session") {
        const id = form.dataset.id;
        if (!data.name) throw new Error(tr("Enter a name for this session.", "ใส่ชื่อเซสชัน"));
        const row = await invoke("session.rename", { sessionId: id, name: data.name });
        if (state.dialog === sourceDialog) closeModal();
        await refresh();
        announce(tr("Renamed to " + row.name + ".", "เปลี่ยนชื่อเป็น " + row.name + " แล้ว"));
        return;
      }
      if (mode === "input") {
        const id = form.dataset.id, questionId = form.dataset.question;
        if (!data.body?.trim()) throw new Error(tr("Write a response before posting.", "พิมพ์คำตอบก่อนส่ง"));
        if (!state.data.inputs?.some(row=>row.id===id && row.questionId===questionId)) throw new Error(tr("This question has already been answered.", "คำถามนี้มีคนตอบแล้ว"));
        await invoke("input.answer",{id,body:data.body});
        clearSubmitted("input-"+id,data.body);
        if (state.dialog === sourceDialog) closeModal();
        await refresh();
        announce(tr("Response posted to the original task.", "โพสต์คำตอบในงานเดิมแล้ว"));
        return;
      }
      if (mode === "investigate") {
        const taskId = form.dataset.task;
        if (!data.body?.trim()) throw new Error(tr("Write your question before posting.", "พิมพ์คำถามก่อนส่ง"));
        await invoke("message.post",{taskId,recipientId:data.recipientId,kind:"question",body:data.body});
        clearSubmitted("investigate-"+taskId,data.body);
        if (state.dialog === sourceDialog) closeModal();
        await refresh();
        announce(tr("Question posted to the task.", "โพสต์คำถามในงานแล้ว"));
        return;
      }
      if (mode === "workspace") {
        const row = await invoke("workspace.create", {
          name: data.name,
          path: data.path,
          installSkill: state.autoInstallSkill !== false,
        });
        clearDrafts("workspace-name", "workspace-path");
        await refresh();
        switchWorkspace(row.id);
        if (row.skillInstalled) announce(tr("Workspace opened and century-board skill installed.", "เปิดโปรเจกต์และติดตั้ง skill century-board แล้ว"));
        return;
      }
      if (mode === "group-chat") {
        const projectId = form.dataset.project || state.workspaceId;
        const existingRoomId = form.dataset.room || "";
        const body = (data.body || "").trim();
        if (!body) throw new Error(tr("Write a message to send to the group chat.", "พิมพ์ข้อความที่จะส่งในห้องแชทรวม"));
        const ws = state.data.workspaces.find(w => w.id === projectId);
        if (!ws || ws.sample) throw new Error(tr("Open a project first.", "เปิดโปรเจกต์ก่อน"));
        const wsSessions = state.data.sessions.filter(x => x.workspaceId === projectId && !x.roomPeer);
        let room = existingRoomId ? state.data.tasks.find(t => t.id === existingRoomId) : null;
        if (!room) {
          const firstStage = projectStages(state.data, projectId)[0]?.stage || "open";
          room = await invoke("task.create", {
            workspaceId: projectId,
            title: `Team Group Chat · ${ws.name}`,
            goal: "Shared multi-agent group chat for all AI sessions in this workspace.",
            stage: firstStage,
            participantIds: wsSessions.map(x => x.id),
          });
        } else {
          const existingMembers = new Set(
            (state.data.participants || []).filter(p => p.taskId === room.id).map(p => p.sessionId),
          );
          for (const sess of wsSessions) {
            if (!existingMembers.has(sess.id)) {
              await invoke("task.participate", { taskId: room.id, sessionId: sess.id, joined: true });
            }
          }
        }
        await invoke("message.post", {
          taskId: room.id,
          kind: "question",
          body,
        });
        form.reset();
        await refresh();
        openTask(room.id);
        announce(existingRoomId ? tr("Posted to Team Group Chat.", "โพสต์ในห้องแชทรวมแล้ว") : tr(`Started Team Group Chat with ${wsSessions.length} session${wsSessions.length === 1 ? "" : "s"}.`, `เริ่มห้องแชทรวมกับ ${wsSessions.length} เซสชันแล้ว`));
        return;
      }
      if (mode === "task") {
        const projectId = form.dataset.project;
        const row = await invoke("task.create", newTaskSubmission(fields, projectId,projectStages(state.data,projectId)[0].stage));
        clearDrafts("new-task-title", "new-task-goal");
        await refresh();
        switchWorkspace(projectId,"board");
        openTask(row.id);
        return;
      }
      if (mode === "session") {
        const type = form.dataset.mode;
        // "In Century" runs every CLI in Century's own terminal; Codex can instead run
        // without a terminal (managed app-server, approvals as cards).
        const inApp = type === "managed" && !(data.provider === "Codex" && data.codexRun === "cards");
        const p = {
          workspaceId: form.dataset.project,
          name: data.name,
          provider: data.provider,
          mode: type === "native" || inApp ? "linked" : type,
        };
        if (inApp) p.inApp = true;
        if (type === "native" && fields.get("onCall")) p.onCall = true;
        if (TUNABLE.includes(data.provider) && (type === "native" || inApp)) {
          if (data.model) p.model = data.model;
          if (data.effort) p.effort = data.effort;
        }
        if (data.provider === "Agy" && data.agyAccount) p.agyAccount = data.agyAccount;
        if (data.taskId) p.taskId = data.taskId;
        if (fields.get("firstMessage")?.trim()) p.firstMessage = String(fields.get("firstMessage"));
        if (fields.get("worktree")) p.worktree = true;
        if (type === "linked") {
          const ws = state.data.workspaces.find(w => w.id === form.dataset.project);
          p.locator = data.locator || `${data.provider} · ${ws?.path || ws?.name || tr("External terminal", "เทอร์มินัลนอก Century")}`;
        }
        if (type === "native") p.openTerminal = true;
        const row = await invoke("session.create", p);
        // Agent library: the template's role, persona, instructions and MCP servers for this session.
        const startFrom = state.dialog?.type === "new-session" ? state.dialog.template : "";
        if (startFrom) await invoke("agent.templates.apply", {sessionId:row.id, templateId:startFrom, instructions:"replace", lang:state.settings?.language === "th" ? "th" : "en"}).catch(e => announce(detailError(e), true));
        clearDrafts(
          "new-session-name",
          "new-session-task",
          "new-session-locator",
          "new-session-first",
        );
        await refresh();
        openSession(row.id);
        if (inApp) await openTaskTerminal({taskId:"session:"+row.id,title:row.name,workspaceName:state.data.workspaces.find(w=>w.id===row.workspaceId)?.name,invoke,onError:showError});
        return;
      }
      if (mode === "message") {
        const taskId = form.dataset.task, replyTo = form.dataset.reply;
        const files = chatImages.forPost(taskId);
        const quoting = form.dataset.quote === "yes";
        const p = messageSubmission(fields, taskId, quoting ? "" : replyTo, files, quoting ? replyTo : "");
        if(!replyTo && data.delivery==="direct"){
          if(files.length)throw new Error(tr("Files go out as a board post. Set Delivery to Board post.", "ไฟล์ส่งเป็นโพสต์บนบอร์ด เปลี่ยนการส่งเป็น โพสต์บนบอร์ด"));
          const chosen=state.composeTargets.get(taskId),person=state.data.sessions.find(v=>v.id===chosen?.id);
          if(!person||person.id!==data.recipientId||person.mode!=="managed")throw new Error(tr("Select the managed recipient for this turn.", "เลือกเซสชันที่จะรับข้อความนี้"));
          await invoke("session.send",{sessionId:person.id,runId:person.runId,taskId,text:p.body});
          clearSubmitted(draftKey(taskId),p.body);await refresh();announce(tr("Sent to "+person.name+". Follow the response in Sessions.", "ส่งถึง "+person.name+" แล้ว ดูคำตอบได้ที่หน้าเซสชัน"));return;
        }
        // An @mention asks: a note that mentions a session goes out as a question,
        // so mentioned agents get a turn instead of only an inbox entry.
        const workspaceId = state.data.tasks.find(t => t.id === taskId)?.workspaceId;
        const wsSessions = state.data.sessions.filter(x => x.workspaceId === workspaceId && x.name);
        const mentioned = !replyTo && p.kind === "note" && mentionedSessions(p.body, wsSessions).length > 0;
        if (mentioned) p.kind = "question";
        // Turn-taking: other devices' agent cards (role, persona) for the router on this device.
        if (!replyTo && !p.recipientId && spaceChannelBinding(state.data, taskId)) {
          const cards = agentCards(state);
          if (cards.length) p.agentCards = cards;
        }
        await invoke("message.post", p);
        if (files.length) chatImages.posted(taskId, replyTo ? submissionKey : taskId);
        const key = submissionKey;
        clearSubmitted(key, p.body);
        if (!replyTo && state.mentionAddressed?.delete(taskId)) {
          drafts.delete("to-" + taskId);
          if (form.elements.recipientId) form.elements.recipientId.value = "";
        }
        if (replyTo && !drafts.has(key) && state.replyTargets.get(taskId)?.id === replyTo && !!state.replyTargets.get(taskId)?.quoting === quoting) {
          chatImages.selectDraft(taskId);
          state.replyTargets.delete(taskId);
          paint();
        }
        await refresh();
        const scroll = state.taskId === taskId && $("sheet").querySelector(".sheet-scroll");
        if (scroll) scroll.scrollTop = scroll.scrollHeight;
        announce(replyTo ? tr("Reply posted.", "โพสต์คำตอบแล้ว") : mentioned ? tr("Sent as a question so the people you mentioned answer.", "ส่งเป็นคำถามเพื่อให้คนที่ถูกพูดถึงตอบ") : tr("Message posted.", "โพสต์ข้อความแล้ว"));
        return;
      }
      if (mode === "prompt") {
        if (!data.text?.trim()) throw new Error(tr("Write a message before sending.", "พิมพ์ข้อความก่อนส่ง"));
        await invoke("session.send", {
          sessionId: form.dataset.session,
          runId: form.dataset.run,
          text: data.text,
        });
        clearSubmitted("prompt-" + form.dataset.run, data.text);
        await refresh();
        return;
      }
      if (mode === "handoff") {
        const result = await invoke("task.handoff", {
          taskId: form.dataset.task,
          sessionId: data.sessionId,
        });
        if (result.delivery === "copied") {
          const didCopy = await copy(result.context);
          openDialog({
            type: "context",
            context: result.context,
            hint: didCopy
              ? tr("Copied. Paste this into the linked session.", "คัดลอกแล้ว นำไปวางในเซสชันที่เชื่อมไว้")
              : tr("Select and copy this context into the linked session.", "เลือกและคัดลอกบริบทนี้ไปวางในเซสชันที่เชื่อมไว้"),
          });
        } else {
          closeModal();
          announce(
            result.delivery === "sample"
              ? tr("Sample handoff saved.", "บันทึกการส่งต่อตัวอย่างแล้ว")
              : tr("Task context sent to the selected run.", "ส่งบริบทของงานให้รันที่เลือกแล้ว"),
          );
        }
        await refresh();
      }
    },
  );
});
// R8: Needs you selection / tabs, A / D keys, session tabs and the Home / Sessions "…" menus.
installNeeds({ state, paint: () => paint() });
// Agent requests: answer buttons on request cards (thread and Needs you).
installReadyCheck({ state, invoke, refresh: () => refresh(), paint: () => paint(), announce,
  openCard: (id) => openTask(id), closeModal: () => closeModal(), openChanges: (sessionId) => { openReview(state, sessionId); paint(); } });
const remote = installRemote({ state, invoke, paint: () => paint() });
const phone = installPhone({ state, invoke, refresh: () => refresh(), paint: () => paint(), confirm: confirmDialog,
  openSettings: () => { state.settingsPage = "notifications"; state.activeSpaceId = ""; state.activeSpaceChannelId = ""; navigate("settings"); } });
installFirstDay({ paint: () => paint(), announce: (text) => announce(text) });
installAway({ state, invoke, refresh: () => refresh(), paint: () => paint() });
installRequests({ state, invoke, refresh: () => refresh(), announce, paint: () => paint() });
runRequests = installRunRequests({ state, invoke, refresh: () => refresh(), announce, paint: () => paint(), copy, clearDrafts: (...keys) => clearDrafts(...keys), answered: answeredHere, onError: showError,
  terminals: { terminalState, reattachTaskTerminal, dropTerminal }, openNeeds: (id) => {
    state.needsTab = "you";
    state.needsSel = "prompt:" + id;
    if (state.view === "inbox") return paint();
    Object.assign(state, { activeSpaceId: "", activeSpaceChannelId: "", spaceSection: "", needsSpace: "" });
    navigate("inbox", { inboxGlobal: true });
  } });
const cardTransfer = installCardTransfer({ state, invoke, refresh: () => refresh(), openDialog, paintDialog });
installSuggestedCards({ state, invoke, refresh: () => refresh(), announce, reloadSpace: async (id) => { if (state.activeSpaceId === id) await loadSpaceDetail(id, { keepChannel: true }); } });
installTurns({ state, invoke, refresh: () => refresh(), announce });
installOptionChips({ state, invoke, refresh: () => refresh(), announce });
installLocatedFiles({ invoke, announce, repaint: () => { if (state.taskId && $("thread")) paintThread(false); } });
installSelectMenu();
// Batch 1 S3: project folders in the sidebar and the Ctrl+P project switcher (project-folders.js,
// project-switcher.js). Folders are saved on this device only; nothing is sent to the relay.
const runAct = (data) => {
  const b = document.createElement("button");
  for (const [k, v] of Object.entries(data)) if (v != null && v !== "") b.dataset[k] = v;
  return act(b).catch(showError);
};
switcher = installSwitcher({ state, run: runAct });
folders = installProjectFolders({ state, paint: () => paint(), run: runAct, announce: (text, error, ms, action) => announce(text, error, ms, action),
  openSwitcher: (from) => { if (state.loaded) switcher.open(from); } });
// R7: Members drawer in the shell's right slot for joined Space #channels.
chatImages = installChatImages({ state, invoke, announce, showError });
membersUi = installMembers({ state, paint: () => paint(), invoke, patch, openDialog, closeModal, announce, syncWatch, onMention: addressMention });
// Batch 2 P1: the right work panel (tabs, launcher, 44 px strip, Esc back to the opener).
installRightPanel({ state, paint: () => paint(), saveView, invoke, closeMembers: () => membersUi?.close?.() });
terminalTab = installTerminalTab({ state, invoke, onError: showError, paint: () => paint(),
  panelTab: () => { const key = activeSurface(state); return panelOf(state).tabs.find((x) => x.key === key && x.tool === "terminal") || null; } });
// Batch 2 P4: the Review tab (read-only diff of a session branch vs local main).
installReviewDiff({ state, paint: () => paint(), invoke });
state.paintPanelComments = installPanelComments({ state, invoke, paint, refresh });
state.paintLocalPages = installLocalPages({ state, invoke, paint, onError: showError });
// W2: channel settings, message edit / delete / pin, links and jumps (channels.js).
channelsUi = installChannels({
  state, invoke, copy, announce, syncWatch,
  paint: () => paint(),
  paintThread: () => paintThread(false),
  openDialog, closeModal,
  repaintDialog: () => paintDialog(),
  loadSpace: (spaceId) => loadSpaceDetail(spaceId, { keepChannel: true }),
  openSpace: (spaceId) => openSpace(spaceId),
  selectChannel: (channelId) => selectSpaceChannel(channelId),
  refresh: () => refresh(),
});
channelFilesUi = installChannelFiles({
  state, invoke, announce, detailError, openDialog, closeModal,
  paint: () => paint(),
  repaintDialog: () => paintDialog(),
  refresh: () => refresh(),
});
// Members reopens from the last session: keep one right-hand panel then too.
if (Object.keys(state.members?.open || {}).length) state.inspectorOpen = false;
// R5: board drag and drop (pointer events), keyboard move, Move to… menu and undo live in board.js.
installSpaceWork();
// Editable Space setup (setup-edit.js): add / edit / delete in the setup wizard and the
// template picker of the create forms.
const setupEdit = installSetupEdit({
  state, detailError, announce,
  invoke(op, params) {
    const d = state.dialog;
    return invoke(op, d?.type === "space-onboard" && d.relayId && params?.spaceId === d.spaceId
      ? { ...params, relayId: d.relayId } : params);
  },
  paint: () => paint(),
  paintDialog: () => paintDialog(),
  setDetail: (next) => { if (state.spaceDetail?.space?.id && state.spaceDetail.space.id === next?.space?.id) state.spaceDetail = next; },
});
const agyAccounts = installAgyAccounts({ state, invoke, detailError, announce: (text, error) => announce(text, error), closeModal: () => closeModal(), openShell: typeInProject });
// Agent profiles (agent-profile.js): role, persona, instructions, Tools & MCP per session.
installAgentProfile({
  state, invoke, detailError, colab: () => colabUi.load(), agyAccounts: () => agyAccounts.load(), signInAgy: (workspaceId, id) => agyAccounts.signIn(workspaceId, id),
  openDialog: (d) => openDialog(d),
  closeModal: () => closeModal(),
  repaintDialog: () => paintDialog(),
  announce: (text, error) => announce(text, error),
  refresh: () => refresh(),
  confirm: confirmDialog,
});
// Agent library (agent-library.js): Settings › Agent library, Save as template, Apply, Start from.
installAgentLibrary({
  state, invoke, detailError,
  openDialog: (d) => openDialog(d),
  closeModal: () => closeModal(),
  repaintDialog: () => paintDialog(),
  paint: () => paint(),
  announce: (text, error) => announce(text, error),
  refresh: () => refresh(),
  newSession: () => { const real = realProjects(state.data); if (isGlobal(state) && real.length !== 1) openDialog({type:"project-target"}); else startSession(isGlobal(state) ? real[0].id : state.workspaceId); },
});
// Context care (context-care.js): Restart with summary, Compact, the Settings default.
installFailures({ state, paint: () => paint(), announce, openShell: (session, command) => typeInProject(session.workspaceId, command) });
/** The project's terminal with a command typed in; the owner presses Enter. */
async function typeInProject(workspaceId, command) {
  const project = state.data.workspaces.find((p) => p.id === workspaceId);
  if (!project?.path) throw new Error(tr("Attach a folder to this project first.", "เลือกโฟลเดอร์ให้โปรเจกต์นี้ก่อน"));
  const taskId = "ws:" + project.id;
  await openTaskTerminal({ taskId, title: project.name + " · Terminal", workspaceName: project.name, invoke, onError: showError });
  typeInTerminal(taskId, command);
}
const swapApp = { state, invoke, detailError, announce: (text, error) => announce(text, error), refresh: () => refresh(), paint: () => paint(), paintDialog: () => paintDialog(), openDialog: (d) => openDialog(d), closeModal: () => closeModal() };
installSwap(swapApp);
installPaused(swapApp);
installFileHistory({ state, invoke, detailError, announce: (text, error) => announce(text, error), paint: () => paint(), confirm: confirmDialog, reload: (id) => loadSpaceDetail(id, { keepChannel: true }) });
installMemory({ state, invoke, detailError, announce: (text, error) => announce(text, error), refresh: () => refresh(), paint: () => paint(), confirm: confirmDialog, app: { openDialog: (d) => openDialog(d), closeModal: () => closeModal() },
  thread: () => state.thread, openPage: (id) => {
    if (state.activeSpaceId && state.spaceDetail?.local?.workspaceId === id) document.querySelector('[data-act="space-memory"]')?.click();
    else { leaveSpaceContext(); switchWorkspace(id, "memory"); }
  } });
installNight({ state, invoke, detailError, announce: (text, error) => announce(text, error), refresh: () => refresh(), confirm: confirmDialog, app: { openDialog: (d) => openDialog(d), closeModal: () => closeModal(), clearDrafts: (...keys) => clearDrafts(...keys) } });
const colabUi = installColab({ state, invoke, detailError, paint: () => paint(), openDialog: (d) => openDialog(d), closeModal: () => closeModal(), repaintDialog: () => paintDialog(),
  announce: (text, error) => announce(text, error), confirm: confirmDialog, openTerminal: (task) => openTaskTerminal({ ...task, workspaceName: "Colab", invoke, onError: showError }) });
state.paintComputer = installComputerScreen({ state, invoke, detailError, paint: () => paint(), openDialog: (d) => openDialog(d), repaintDialog: () => paintDialog(), load: () => colabUi.load(),
  announce: (text, error) => announce(text, error),
  // The Space's first chat channel that is open on this device: its panel shows the screen.
  openChannel: () => {
    const chat = (state.spaceDetail?.localChannels || []).find((c) => c.kind === "chat" && state.data.tasks.some((t) => t.id === c.localTaskId));
    if (chat) openTask(chat.localTaskId);
    return Boolean(chat);
  } }).afterPaint;
installContextCare({ state, invoke, detailError, announce: (text, error) => announce(text, error), refresh: () => refresh() });
// Space management (space-admin.js): Tools & secrets, Space settings, Leave / Delete, agent profiles.
const spaceAdmin = installSpaceAdmin({
  state, invoke, copy, detailError,
  paint: () => paint(),
  openDialog: (d) => openDialog(d),
  closeModal: () => closeModal(),
  repaintDialog: () => paintDialog(),
  announce: (text, error) => announce(text, error),
  refresh: () => refresh(),
  loadSpace: (spaceId) => loadSpaceDetail(spaceId, { keepChannel: true }),
  reloadSpaces: () => loadSpacesList({ force: true }).catch(() => {}),
  applySpaceSummary: (detail) => { if (applySpaceSummary(detail)) paint(); },
  // A deleted Space: forget it here and go to Local.
  leaveToLocal: async (spaceId) => {
    state.spacesList = (state.spacesList || []).filter((sp) => sp.id !== spaceId);
    if (state.activeSpaceId === spaceId) {
      state.activeSpaceId = "";
      state.activeSpaceChannelId = "";
      state.spaceDetail = null;
      state.spaceSection = "";
      state.needsSpace = "";
      closeSheet();
      state.view = "desk";
      state.forceLocalStudio = true;
      saveView();
    }
    await refresh();
    await loadSpacesList({ force: true }).catch(() => {});
    paint();
  },
  // "Mention in #channel" from an agent profile: open the channel, then put @Name in its composer.
  mentionIn: async (channelId, name) => {
    selectSpaceChannel(channelId);
    for (let i = 0; i < 20 && !document.getElementById("message"); i++) await new Promise((r) => setTimeout(r, 50));
    const el = document.getElementById("message");
    // Addressed like a pick from the @ list (blind test #12), when the agent is on this card.
    const joined = new Set((state.data.participants || []).filter((p) => p.taskId === state.taskId).map((p) => p.sessionId));
    const who = state.data.sessions.find((x) => x.name === name && joined.has(x.id));
    if (insertMention(el, name) && who) addressMention(who.id, el);
  },
});
// Local projects (project-admin.js): Rename, Reveal in Finder / Show in Explorer, Remove from Century.
installProjectAdmin({
  state, invoke, detailError,
  paint: () => paint(),
  openDialog: (d) => openDialog(d),
  closeModal: () => closeModal(),
  repaintDialog: () => paintDialog(),
  announce: (text, error) => announce(text, error),
  refresh: () => refresh(),
  afterRemove: () => { if (!state.workspaceId) { state.view = "projects"; state.inboxGlobal = false; saveView(); paint(); } },
});
// Right-click menus for places, agents, projects and messages (place-menu.js). Session rows,
// task cards and channel rows keep their own menus (session-menu.js, task-menu.js, channels.js).
{
  const th = () => state.settings?.language === "th";
  const T = (en, t) => (th() ? t : en);
  const mac = /Mac/i.test(navigator.platform || "");
  const project = (id) => (state.data.workspaces || []).find((w) => w.id === id);
  // Order and groups of the Space rail, saved on this device (space-groups.js).
  const spaceGroups = installSpaceGroups({ state, invoke, paint: () => paint(), openDialog: (d) => openDialog(d), closeModal: () => closeModal(), announce: (text, error) => announce(text, error) });
  const projectMenu = (p) => p && !p.sample ? { head: p.name, sub: p.path || T("No folder attached", "ยังไม่ได้แนบโฟลเดอร์"), items: projectMenuItems(p, { th: th(), mac }) } : null;
  // The rail's own moves go right after Open.
  const withMoves = (items, moves) => {
    const at = items[0]?.act === "select-space" ? 1 : 0;
    return moves.length ? [...items.slice(0, at), ...moves, "sep", ...items.slice(at)] : items;
  };
  installPlaceMenu([
    ...folderMenuResolvers(state, { mac }),
    { match: '#server-rail .server-pill[data-act="select-space"][data-id]', build: (el) => {
      const sp = (state.spacesList || []).find((x) => x.id === el.dataset.id);
      // Blind user 2 (#6, #9): the list entry follows every detail read; a Space left here says so.
      const left = isLeftHere(state, sp?.id);
      const n = Number(sp?.channelCount) || 0;
      const picker = sp && spaceGroups.picker(sp);
      if (picker) return picker;
      return sp ? { head: sp.name, sub: left ? T("Left on this device", "ออกจากเครื่องนี้แล้ว") : `${n} ${T(n === 1 ? "channel" : "channels", "ห้อง")}`, items: withMoves(spaceMenuItems(sp, { th: th(), active: state.activeSpaceId === sp.id, left }), spaceGroups.items(sp)) } : null;
    } },
    spaceGroups.resolver,
    { match: "#server-rail .server-pill-local", build: () => ({ head: T("Local", "Local"), sub: T("This computer", "เครื่องนี้"), items: [
      { label: T("Open Local", "เปิด Local"), act: "select-local-studio", glyph: "home" },
      { label: T("All projects", "โปรเจกต์ทั้งหมด"), act: "nav", data: { view: "projects" }, glyph: "stack" },
      { label: T("Needs you, every place", "รอคุณอยู่ ทุกที่"), act: "needs-you", glyph: "inbox" },
      "sep",
      { label: T("New project…", "โปรเจกต์ใหม่…"), act: "new-project", glyph: "plus" },
    ] }) },
    { match: "#space-rail .sb-menu > summary.sb-place", build: () => {
      const sp = state.spaceDetail?.space;
      return sp ? { head: sp.name, items: spaceMenuItems(sp, { th: th(), active: true, left: isLeftHere(state, sp.id) }) } : null;
    } },
    { match: "#space-rail .sb-agent-row", build: (el) => {
      const name = el.querySelector(".sb-lbl")?.textContent || el.dataset.name || "";
      const chat = (state.spaceDetail?.localChannels || []).find((c) => c.kind === "chat" && (state.spaceDetail?.channels || []).some((ch) => ch.id === c.channelId));
      const local = el.dataset.act === "session";
      return { head: name, sub: local ? T("On this device", "บนเครื่องนี้") : el.dataset.device || "", items: [
        local ? { label: T("Open session", "เปิดเซสชัน"), act: "session", id: el.dataset.id, data: { leave: "1" }, glyph: "terminal" }
          : { label: T("View profile", "ดูโปรไฟล์"), act: "space-agent", data: { agent: el.dataset.agent, name: el.dataset.name, device: el.dataset.device }, glyph: "user" },
        chat && { label: T("Mention in a channel", "กล่าวถึงในห้อง"), act: "sa-agent-mention", id: chat.channelId, data: { name }, glyph: "chat" },
        chat && { label: T("Members", "สมาชิก"), act: "open-members", id: chat.channelId, glyph: "people" },
      ].filter(Boolean) };
    } },
    { match: '[data-act="switch-workspace"][data-id]', build: (el) => projectMenu(project(el.dataset.id)) },
    { match: ".portfolio-project[data-project]", build: (el) => projectMenu(project(el.dataset.project)) },
    { match: '#nav .sb-place[data-act="workspace-menu"], #rail-tasks ~ .sb-head, .rail .sb-head .sb-place[data-act="workspace-menu"]', build: () => projectMenu(project(state.workspaceId)) },
    ...conversationMenus(state, { T, mac, copy, announce }),
  ], { editMenu: field => editActions(field, { T, mac, announce }), exclude: '[data-act="session"][data-id], .rail-task[data-act="task"], #page .bd-card, #page .bd-lrow, #space-rail .space-ch-btn' });
  // The "…" button on a project card opens the same menu as a right-click.
  document.addEventListener("click", (e) => {
    const more = e.target.closest?.('[data-act="project-menu"]');
    if (!more) return;
    e.preventDefault(); e.stopPropagation();
    const card = more.closest(".portfolio-project[data-project]");
    const r = more.getBoundingClientRect();
    card?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left, clientY: r.bottom + 4 }));
  }, true);
}
/**
 * Blind user 2 #2: hand a card to the agent picked for it (desktop.spaceCardAssign delivers it
 * to the agent's inbox through a shared channel). Returns the notice, or "" when no agent was
 * picked. An agent with no shared channel is assigned by name and the notice says why it was
 * not told.
 */
async function sendCard(spaceId, cardId, who, author) {
  if (!cardId || !who?.agent) return "";
  if (!who.agentId) {
    return tr(`Assigned to ${who.name}. It shares no channel with this device, so it was not sent the card. Add ${who.name} to #general, then assign again.`,
      `มอบให้ ${who.name} แล้ว แต่ยังส่งการ์ดไม่ถึงเพราะไม่มีห้องร่วมกับเครื่องนี้ เพิ่ม ${who.name} ใน #general แล้วมอบหมายอีกครั้ง`);
  }
  const res = await invoke("desktop.spaceCardAssign", { spaceId, cardId, assignee: who.name, assigneeId: who.assigneeId, agentId: who.agentId, author });
  return tr(`Sent the card to ${who.name} in #${res?.delivered?.channel || "general"}.`, `ส่งการ์ดให้ ${who.name} ใน #${res?.delivered?.channel || "general"} แล้ว`);
}
// Issue -> work: Start work, Assign to agent, editable assignees, Mine, Ask an agent (agent-work.js).
const agentWork = installAgentWork({
  state,
  paint: () => paint(),
  paintDialog: () => paintDialog(),
  invoke: (op, payload) => invoke(op, payload),
  refresh: () => refresh(),
  loadSpace: (spaceId) => loadSpaceDetail(spaceId, { keepChannel: true }),
  openDialog: (d) => openDialog(d),
  closeModal: () => closeModal(),
  announce: (text, error) => announce(text, error),
  detailError,
  selectChannel: (channelId) => document.querySelector(`.space-ch-btn[data-id="${CSS.escape(channelId)}"]`)?.click(),
  openTerminal: (row) => openTaskTerminal({ taskId: "session:" + row.id, title: row.name, workspaceName: state.data.workspaces.find((w) => w.id === row.workspaceId)?.name, invoke, onError: showError }),
});
const boardMove = installBoard({
  state,
  paint: () => paint(),
  invoke: (op, payload) => invoke(op, payload),
  refresh: () => refresh(),
  loadSpace: (spaceId) => loadSpaceDetail(spaceId, { keepChannel: true }),
  workflow: (workspaceId = state.workspaceId) => projectStages(state.data, workspaceId),
  allCards: () => allCards(state), stageFor: (workspaceId, column) => stageFor(state, workspaceId, column),
  detailError,
});
function changeAppSize(size) {
  const next = saveSettings({ appSize: appSizeOf(size) });
  applySettingsToDom(state, next);
  paint();
  announce(tr(`App size ${next.appSize}%.`, `ขนาดทั้งแอป ${next.appSize}%`));
}
installAppSize({ size: () => readSettings().appSize, change: changeAppSize });
window.addEventListener("century-app-size", () => { if (state.view === "settings") paint(); });
// QA play O5: Tab and Shift+Tab wrap inside an open modal dialog instead of leaving it for
// <body> (the palette handles its own Tab first and marks the event handled).
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
document.addEventListener("keydown", (e) => {
  if (e.key !== "Tab" || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const dlg = [$("modal"), $("artifact-reader")].find((d) => d?.open);
  if (!dlg) return;
  const items = [...dlg.querySelectorAll(FOCUSABLE)].filter((el) => el.getClientRects().length && !el.closest("[hidden], [inert]"));
  if (!items.length) return;
  const first = items[0], last = items.at(-1), at = document.activeElement;
  if (!dlg.contains(at)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
  if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
  else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
});
$("modal").addEventListener("close", () => {
  const target = $("modal").dataset.returnTo;
  if (!target) return;
  setTimeout(() => {
    if (!document.activeElement || document.activeElement === document.body) document.querySelector(target)?.focus({ preventScroll: true });
  }, 0);
});
// QA play O1: a Space board card opens its detail (edit title, notes, assignee; delete).
const leaveSpace = () => { state.activeSpaceId = ""; state.activeSpaceChannelId = ""; state.spaceSection = ""; state.needsSpace = ""; state.forceLocalStudio = true; };
taskboard = installAllBoards({
  state, invoke: (op, payload) => invoke(op, payload), paint: () => paint(), canInvoke, sync: () => syncWatch.current(), save: () => saveView(), refresh: () => refresh(),
  goToCard: (spaceId, cardId, from) => openSpaceTarget({ spaceId, kind: "card", cardId, from }).catch(showError), moveMenu: (id) => boardMove.openMenu(id),
  clearDrafts: (keys) => clearDrafts(...keys), announce: (text, error) => announce(text, error), errorText: detailError,
});
const editSpaceCard = (cardId) => { agentWork.loadAgents(state.activeSpaceId); openDialog({ type: "space-card", spaceId: state.activeSpaceId, cardId, confirmDelete: false }); };
cardPages = installCardPage({
  state, invoke: (op, payload) => invoke(op, payload), paint: () => paint(), errorText: detailError, editCard: editSpaceCard,
  loadSpace: (spaceId) => loadSpaceDetail(spaceId, { keepChannel: true }),
  goToCard: (spaceId, cardId) => openSpaceTarget({ spaceId, kind: "card", cardId }).catch(showError),
  showPictures: (...at) => chatImages.showPictures(...at),
  goBack: (view) => { leaveSpace(); navigate(view); },
  openFile: (file) => openSpaceTarget({ spaceId: state.activeSpaceId, kind: "file", file }).catch(showError),
  clearDrafts: (keys) => clearDrafts(...keys), announce: (text, error) => announce(text, error),
});
// A relay that keeps a card's activity shows the card as a page; an older one only has the dialog.
installSpaceCards({ state, open: (cardId) => (hasActivity(state.spaceDetail) ? cardPages.open(cardId) : editSpaceCard(cardId)) });
document.addEventListener("keydown", (e) => {
  if (state.loaded && introKey(state, e, paint)) return;
  if(e.target.matches?.(".reader-body,.artifact-body") && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key==="Home"||e.key==="End")) {
    e.preventDefault();
    e.target.scrollTo({top:e.key==="End"?e.target.scrollHeight:0,behavior:"instant"});
    return;
  }
  const focusedDialog = e.target.closest?.("dialog");
  if (focusedDialog && !["sheet","modal"].includes(focusedDialog.id)) return;
  if ((e.ctrlKey || e.metaKey) && shortcutKey(e, "n") && !e.shiftKey && !e.altKey &&
      state.loaded && !state.dialog && (!state.taskId || state.view==="desk") && !e.repeat) {
    e.preventDefault();
    document.querySelector(".rail-start").click();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && shortcutKey(e, ",")) {
    e.preventDefault();
    if (state.loaded) navigate("settings");
    return;
  }
  // Batch 1 S3: Ctrl+P switches projects (Ctrl+K stays the global search).
  if ((e.ctrlKey || e.metaKey) && shortcutKey(e, "p") && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    if (state.loaded && !state.activeSpaceId && (!state.dialog || state.dialog.type === "search")) { if (state.dialog) closeModal(); switcher.open(document.activeElement); }
    return;
  }
  if ((e.ctrlKey || e.metaKey) && shortcutKey(e, "k") && !e.shiftKey && !e.altKey) {
    e.preventDefault();
    // ⌘K toggles the palette.
    if (state.dialog?.type === "search") closeModal();
    else if (state.loaded) openPalette();
    return;
  }
  if (state.dialog?.type === "search" && e.target === $("search-box") && paletteKey(e)) return;
  // Blind test #9: Enter on a dropdown (to confirm a choice) submitted its form, e.g. New session
  // started a session nobody asked for. Enter on a <select> never submits.
  if (e.key === "Enter" && e.target.tagName === "SELECT" && e.target.form) {
    e.preventDefault();
    return;
  }
  // Enter sends from a message box and Shift+Enter starts a new line; other text boxes need ⌘/Ctrl.
  // An Enter that confirms a word being composed (an IME) is not a send.
  if (
    e.key === "Enter" &&
    e.target.tagName === "TEXTAREA" &&
    (e.ctrlKey || e.metaKey || (e.target.matches("#message, .hm-compose textarea") && !e.shiftKey && !e.altKey && !e.isComposing && e.keyCode !== 229)) &&
    !e.target.readOnly
  ) {
    const f = e.target.form,
      b = f?.querySelector("button.primary");
    if (f && b && !b.disabled) {
      e.preventDefault();
      f.requestSubmit(b);
    }
    return;
  }
  if (e.key === "Escape" && e.target?.id === "message" && state.replyTargets.has(state.taskId) && !e.defaultPrevented) {
    e.preventDefault();
    e.target.form?.querySelector('[data-act="cancel-reply"]')?.click();
    return;
  }
  if (e.key === "Escape") closeRail();
});
// ---- ⌘K search and command palette (ui/search-palette.js, backend op search.query) ----
let paletteRowsNow = [];
let paletteTimer = 0;
function openPalette(scope = "all") {
  if (state.dialog?.type === "search") { $("search-box")?.focus(); return; }
  openDialog(paletteDialog(scope));
}
function paintPalette() {
  const d = state.dialog;
  if (d?.type !== "search") return;
  paletteRowsNow = paletteItems(state, d, (selector) => Boolean(document.querySelector(selector)));
  d.sel = Math.max(0, Math.min(d.sel, paletteRowsNow.length - 1));
  patch($("palette-scopes"), scopesHtml(state, d));
  patch($("results"), resultsHtml(state, d, paletteRowsNow, loadRecent()));
  const box = $("search-box");
  if (!box) return;
  if (paletteRowsNow.length) box.setAttribute("aria-activedescendant", "pal-opt-" + d.sel);
  else box.removeAttribute("aria-activedescendant");
}
function paletteQuery(value) {
  const d = state.dialog;
  if (d?.type !== "search") return;
  let text = String(value || "");
  // ">" switches to commands, as in editors.
  if (text.startsWith(">")) {
    text = text.slice(1).trimStart();
    if (d.scope !== "commands") { d.scope = "commands"; d.results = []; d.resultsFor = ""; }
    const box = $("search-box");
    if (box && box.value !== text) box.value = text;
  }
  d.q = text;
  d.sel = 0;
  d.error = "";
  clearTimeout(paletteTimer);
  const q = text.trim(), scope = d.scope, gen = ++d.gen;
  if (!q || scope === "commands") { d.loading = false; paintPalette(); return; }
  d.loading = true;
  paintPalette();
  paletteTimer = setTimeout(async () => {
    try {
      const res = await invoke("search.query", { q, scope, limit: scope === "all" ? 40 : 60, includeSample: includeSample(state) });
      if (state.dialog !== d || d.gen !== gen) return;
      d.results = Array.isArray(res?.results) ? res.results : [];
      d.resultsFor = q + "\u0000" + scope;
    } catch (err) {
      if (state.dialog !== d || d.gen !== gen) return;
      d.results = [];
      d.resultsFor = "";
      d.error = String(err?.message || err);
    }
    d.loading = false;
    paintPalette();
  }, 70);
}
function setPaletteScope(scope) {
  const d = state.dialog;
  if (d?.type !== "search" || !scope || scope === d.scope) return;
  d.scope = scope;
  d.results = [];
  d.resultsFor = "";
  paletteQuery($("search-box")?.value ?? d.q);
}
function paletteKey(e) {
  const d = state.dialog, n = paletteRowsNow.length;
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey) {
    e.preventDefault();
    if (n) {
      d.sel = (d.sel + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
      paintPalette();
      $("pal-opt-" + d.sel)?.scrollIntoView({ block: "nearest" });
    }
    return true;
  }
  if (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    setPaletteScope(nextScope(d.scope, e.shiftKey));
    return true;
  }
  if (e.key === "Enter" && !e.isComposing) {
    e.preventDefault();
    runPaletteRow(d.sel).catch(showError);
    return true;
  }
  if (e.key === "Backspace" && !e.target.value && d.scope !== "all") {
    e.preventDefault();
    setPaletteScope("all");
    return true;
  }
  return false;
}
async function runPaletteRow(index) {
  const d = state.dialog, row = paletteRowsNow[index];
  if (d?.type !== "search" || !row) return;
  if (d.q.trim() && d.scope !== "commands" && row.group !== "commands") saveRecent(d.q);
  closeModal();
  if (row.click) { document.querySelector(row.click)?.click(); return; }
  if (row.space) { await openSpaceTarget(row.space); return; }
  const target = document.createElement("button");
  for (const [key, value] of Object.entries(row.data || {})) if (value != null && value !== "") target.dataset[key] = value;
  await act(target);
}
// A Space channel, issue, board card or shared file found by search.
async function openSpaceTarget({ spaceId, channelId = "", kind = "", file = "", cardId = "", issueId = "", from = "" }) {
  if (!spaceId) return;
  state.spaceSection = "";
  state.resView = "";
  if (state.activeSpaceId !== spaceId || !state.spaceDetail) {
    state.activeSpaceId = spaceId;
    state.spaceDetail = null;
    state.spaceDetailError = "";
    state.view = "space";
    saveView();
    closeSheet();
    paint();
    await loadSpaceDetail(spaceId, { selectChannel: channelId });
  } else if (channelId) selectSpaceChannel(channelId);
  const want = kind === "file" ? "resources" : kind === "card" && !channelId ? "board" : kind === "issue" && !channelId ? "issues" : "";
  const ch = want && (state.spaceDetail?.channels || []).find((c) => c.kind === want);
  if (ch && state.activeSpaceChannelId !== ch.id) selectSpaceChannel(ch.id);
  if (!channelId && !ch && state.view !== "space") { state.view = "space"; closeSheet(); paint(); }
  if (file) {
    state.spaceSelectedFile = file;
    state.resPreview = false;
    state.resSaveError = "";
    paint();
  }
  // QA play: a card or issue picked in ⌘K opens it, not just its channel.
  if (cardId && (state.spaceDetail?.boardCards || []).some((c) => c.id === cardId)) {
    if (hasActivity(state.spaceDetail)) cardPages.open(cardId, from);
    else openDialog({ type: "space-card", spaceId, cardId, confirmDelete: false });
  } else if (issueId && (state.spaceDetail?.issues || []).some((i) => i.id === issueId)) {
    state.issueSel = issueId;
    state.issueOpen = true;
    state.issueFilter = "all";
    paint();
    requestAnimationFrame(() => document.querySelector(`#page .sx-irow[data-id="${CSS.escape(issueId)}"]`)?.focus({ preventScroll: true }));
  } else if (!file) {
    requestAnimationFrame(() => { if (document.activeElement === document.body) document.querySelector("#page h1, #page h2, #page [tabindex]")?.focus({ preventScroll: true }); });
  }
}
async function setup() {
  setChatLang(state);
  if (!canInvoke()) {
    patch($("page"), startupError(tr("Open Century to use this workspace.", "เปิดแอป Century เพื่อใช้งานโปรเจกต์นี้")));
    return;
  }
  try {
    if (!unlisten && window.__TAURI__.event?.listen) {
      try {
        unlisten = await window.__TAURI__.event.listen(
          "century-changed",
          notifyChanged,
        );
      } catch {
        announce(
          tr("Live updates are unavailable. Checking for changes every few seconds.", "รับข้อมูลสดไม่ได้ จะตรวจการเปลี่ยนแปลงทุกไม่กี่วินาทีแทน"),
        );
      }
    }
    await refresh();
  } catch (err) {
    if (!state.loaded) patch($("page"), startupError(detailError(err)));
    else showError(err);
  }
}
for (const el of document.querySelectorAll("[data-icon]"))
  el.innerHTML = icon(el.dataset.icon);

const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");
if (IS_MAC) {
  document.documentElement.dataset.platform = "macos";
  for (const kbd of document.querySelectorAll("kbd")) {
    if (kbd.textContent.trim() === "Ctrl K") kbd.textContent = "⌘ K";
  }
  const newBtn = document.querySelector(".rail-start");
  if (newBtn) newBtn.title = tr("New session", "เซสชันใหม่") + " · ⌘ N";
}

// macOS: the traffic lights sit in the 38 px title bar (TitleBarStyle::Overlay). Track
// fullscreen so shell.css can collapse the 80 px light inset to 12 px.
function trackMacFullscreen(current) {
  function apply(fullscreen) {
    if (fullscreen) document.documentElement.dataset.fullscreen = "true";
    else delete document.documentElement.dataset.fullscreen;
  }
  apply(false);
  const checkFullscreen = () => {
    if (typeof current?.isFullscreen !== "function") return;
    current.isFullscreen().then(fs => apply(Boolean(fs))).catch(() => {});
  };
  checkFullscreen();
  let fsTimers = [];
  const scheduleCheck = () => {
    for (const id of fsTimers) clearTimeout(id);
    fsTimers = [0, 180, 450].map(ms => setTimeout(checkFullscreen, ms));
  };
  window.addEventListener("resize", scheduleCheck);
  current?.onResized?.(scheduleCheck).catch?.(() => {});
}

function connectTitlebar() {
  const current = window.__TAURI__?.window?.getCurrentWindow?.();
  if (IS_MAC) {
    // macOS uses native traffic-light window controls via TitleBarStyle::Overlay.
    const controls = $("window-actions");
    if (controls) controls.hidden = true;
    trackMacFullscreen(current);
    return;
  }
  if (!current) return;
  const controls = $("window-actions");
  const slot = $("caption-slot");
  slot.dataset.native = "";
  const toggle = controls.querySelector('[data-window="maximize"]');
  let resizeTimer;
  async function reflectSize() {
    const maximized = await current.isMaximized();
    toggle.dataset.en = maximized ? "Restore down" : "Maximize";
    toggle.dataset.th = maximized ? "ย่อกลับ" : "ขยายหน้าต่าง";
    const label = tr(toggle.dataset.en, toggle.dataset.th);
    toggle.title = label;
    toggle.setAttribute("aria-label", label);
    toggle.innerHTML = icon(maximized ? "restore" : "maximize", 14);
  }
  controls.hidden = false;
  // Modal dialogs make their siblings inert. Keep this one native caption
  // operable above the top dialog, including when a live update repaints it.
  if (typeof controls.showPopover === "function") {
    // The terminal (R9) is no longer modal, so the caption buttons stay in the title bar for it.
    // The expanded file preview is a modal dialog too (W3: it left the caption inert on Windows).
    const followDialog = () => {
      const host = $("artifact-reader")?.open ? $("artifact-reader") : $("modal").open ? $("modal") : slot;
      if (controls.parentElement !== host) {
        if (controls.matches(":popover-open")) controls.hidePopover();
        if (host === slot) controls.removeAttribute("popover");
        else controls.setAttribute("popover", "manual");
        host.append(controls);
      }
      if (host !== slot && !controls.matches(":popover-open")) controls.showPopover();
    };
    const changes = new MutationObserver(followDialog);
    changes.observe(document.body,{childList:true});
    for (const dialog of [$("modal"), $("sheet"), $("artifact-reader")].filter(Boolean))
      changes.observe(dialog, {attributes:true, attributeFilter:["open"], childList:true});
    followDialog();
  }
  reflectSize().catch(showError);
  window.addEventListener("resize", () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => reflectSize().catch(showError), 90);
  });
  controls.addEventListener("click", async event => {
    const action = event.target.closest("button")?.dataset.window;
    try {
      if (action === "minimize") await current.minimize();
      if (action === "close") await current.close();
      if (action === "maximize") {
        await current.toggleMaximize();
        await reflectSize();
      }
    } catch (error) { showError(error); }
  });
}
connectTitlebar();
// The @ menu and the Members drawer's "Mention in the composer" address a post the same way.
function addressMention(pickedId,el){
    const select=el.form?.elements.recipientId;
    if(!select)return;
    const ids=new Set([...select.options].map(o=>o.value).filter(Boolean));
    const projectId=state.data.tasks.find(t=>t.id===el.form.dataset.task)?.workspaceId;
    const eligible=mentionRoster(state.data.sessions.filter(x=>x.workspaceId===projectId)).filter(x=>ids.has(x.id));
    const named=mentionedSessions(el.value,eligible);
    const picked=eligible.find(person=>person.id===pickedId);
    const next=named.length===1 && picked ? picked.id : "";
    if(select.value!==next){select.value=next;select.dispatchEvent(new Event("change",{bubbles:true}));}
    // Remember that a mention chose the recipient, so the next post starts from everyone again.
    (state.mentionAddressed ||= new Set()).add(el.form.dataset.task);
    announce(next?tr("Addressed to "+picked.name+".", "ส่งถึง "+picked.name):tr("Addressed to everyone on the card.", "ส่งถึงทุกคนบนการ์ด"));
}
const shortcuts=connectComposerShortcuts({
  getTaskId:()=>state.view==="desk"?state.taskId:"",
  getFiles:id=>state.toolsFor===id?state.cardTools.files:[],
  getSkills:id=>state.toolsFor===id?state.cardTools.skills:[],
  getPeople:id=>{
    const joined=new Set((state.data.participants||[]).filter(p=>p.taskId===id).map(p=>p.sessionId));
    const projectId=state.data.tasks.find(t=>t.id===id)?.workspaceId;
    return mentionRoster(state.data.sessions.filter(x=>x.workspaceId===projectId)).filter(x=>joined.has(x.id)).sort((a,b)=>a.name.localeCompare(b.name))
      .map(person => person.roomPeer ? {...person, deviceLabel:roomDeviceLabel(person.roomPeer)} : person);
  },
  // Address the post from its @mentions: one person gets it directly, several go to everyone on the card.
  onMention:addressMention,
  isAvailable:action=>{
    const project=workspace(state);
    return action!=="task-terminal" || Boolean(project?.path && !project.sample && !project.folderless);
  },
  runAction:dataset=>{
    const trigger=dataset.act==="model-picker" && document.querySelector(".compose-model");
    const button=trigger || document.createElement("button");
    if(!trigger)Object.assign(button.dataset,dataset);
    act(button).catch(showError);
  }
});
connectSessionMenu({ session: (id) => state.data.sessions.find((x) => x.id === id) });
// Archive / Delete for local tasks: card "…", right-click, sidebar rows, Board > Archived (task-menu.js).
installTaskMenu({
  state,
  invoke: (op, payload) => invoke(op, payload),
  refresh: () => refresh(),
  openDialog: (d) => openDialog(d),
  closeModal: () => closeModal(),
  announce: (text, error) => announce(text, error),
  move: (id, stage) => boardMove.move(id, stage),
  detailError,
});
staticWords(state.settings?.language === "th");
connectSidebarKeys(document.querySelector("#app-shell > .rail"));
connectAgentLists({ paint });
startAsciiMotion();
// W2 notifications: OS notifications, dock / taskbar badge, unread state (ui/notify.js).
notifier = installNotify({ state, invoke, paint, paintThread: () => paintThread(false), announce, refresh, openTask, openSession, navigate, openSpace, loadSpaceDetail, saveView, syncWatch });
const workbench=connectWorkbench(state,{invoke,patch,paint,refresh,navigate,openTask,openSession,saveView,announce,locked,showError,refreshShortcuts:shortcuts.refresh});
document.addEventListener("visibilitychange", () => {
  document.documentElement.toggleAttribute("data-sleep", document.hidden);
  if (!document.hidden) {
    notifyChanged();
    const chosen = state.view === "sessions" && state.data.sessions.find(x => x.id === state.sessionId);
    if (chosen?.worktree) loadWorktreeStatus(chosen.id, { force: true });
  }
});
addEventListener("focus", () => {
  const chosen = state.view === "sessions" && state.data.sessions.find(x => x.id === state.sessionId);
  if (chosen?.worktree) loadWorktreeStatus(chosen.id, { force: true });
});
setInterval(() => {
  if (!document.hidden && state.loaded) notifyChanged({ gated: true });
}, 4500);
// Faster cadence while any in-app ConPTY terminal is open so working/attention/unread badges stay snappy.
setInterval(() => {
  if (!document.hidden && state.loaded && (state.data.terminalTasks || []).length > 0 && !activeRefresh) {
    refresh({ gated: true }).catch(() => {});
  }
}, 2000);
setup().then(() => {
  if (canInvoke()) void updates.start(window.__TAURI__.event?.listen);
});
