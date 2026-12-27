import { failureOf } from "./failures.js";
import { L, T, chatTh, relativeTime } from "./chat-th.js";
import { backendText } from "./backend-th.js";
import { clockTime } from "./dates.js";
import { contextMeter } from "./context-care.js";
const paths = {
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  hash: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
  flag: '<path d="M4 22V4"/><path d="M4 4h12l-2 4 2 4H4"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8M10 12h4"/>',
  key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M17 6l3 3M14.5 8.5l2 2"/>',
  chart: '<path d="M3 3v18h18"/><path d="M8 17v-5M12 17V8M16 17v-8M20 17v-3"/>',
  people: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  mic:'<rect x="8.5" y="2.5" width="7" height="12" rx="3.5"/><path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v3m-4 0h8"/>',
  guide: '<path d="M3 5.5c3.3-1.3 6.1-.9 9 1 2.9-1.9 5.7-2.3 9-1v13c-3.3-1.3-6.1-.9-9 1-2.9-1.9-5.7-2.3-9-1zM12 6.5v13"/>',
  appearance: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor" stroke="none"/>',
  minimize: '<path d="M4 12h16"/>',
  maximize: '<rect x="4.5" y="4.5" width="15" height="15" rx="1"/>',
  restore: '<path d="M8 7V4h12v12h-3"/><rect x="4" y="8" width="12" height="12" rx="1"/>',
  waves: '<path d="M3 13h2m2-5v9m4-13v16m4-13v11m4-8v6m2-4h1"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01" stroke-width="2.8"/>',
  pause: '<path d="M8 5v14m8-14v14" stroke-width="3"/>',
  prompt: '<path d="m4 8 5 4-5 4m8 0h7"/>',
  cursor: '<path d="m3 6 7 6-7 6"/><path class="cursor-stroke" d="M13 18h8"/>',
  ask: '<path d="M8.5 8a3.5 3.5 0 0 1 7 .5c0 2.5-3.5 2.7-3.5 5"/><circle cx="12" cy="17" r=".7"/>',
  overview:
    '<rect x="3" y="3" width="7" height="7" rx="1.6"/><rect x="14" y="3" width="7" height="7" rx="1.6"/><rect x="3" y="14" width="7" height="7" rx="1.6"/><rect x="14" y="14" width="7" height="7" rx="1.6"/>',
  board:
    '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m6-16v16M5.6 8h.8m5.2 0h.8m5.2 0h.8"/>',
  terminal:
    '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="m6.5 9 3 3-3 3m5.5 0h4.5"/>',
  inbox:
    '<path d="M6.4 4h11.2L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z"/><path d="M3.5 13h5l1.5 3h4l1.5-3h5"/>',
  folder:
    '<path d="M3 7V5.5A1.5 1.5 0 0 1 4.5 4h4L11 7h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm0 2h18"/>',
  "folder-plus":
    '<path d="M3 7V5.5A1.5 1.5 0 0 1 4.5 4h4L11 7h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm7 6h6m-3-3v6"/>',
  chevrons: '<path d="m8 9 4-4 4 4m-8 6 4 4 4-4"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  right: '<path d="m9 6 6 6-6 6"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  plus: '<path d="M12 5v14m-7-7h14"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.8 4.8"/>',
  menu: '<path d="M3 5h18M3 12h18M3 19h18"/>',
  link: '<path d="m10 14 4-4m-2-3 2.5-2.5a4.2 4.2 0 0 1 6 6L18 13m-6 4-2.5 2.5a4.2 4.2 0 0 1-6-6L6 11"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7v5l3 2"/>',
  refresh: '<path d="M20 11a8 8 0 0 0-14.5-4.6L4 8m0-4v4h4M4 13a8 8 0 0 0 14.5 4.6L20 16m0 4v-4h-4"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1.5"/>',
  card: '<rect x="3" y="4.5" width="18" height="15" rx="2"/><path d="M7 9h10M7 14h6"/>',
  chat: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8m-8 3h5"/>',
  send: '<path d="m4 11 16-7-4 16-4.5-6zM11.5 14 20 4"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V3H3v13h5"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  alert: '<path d="M12 3 2.5 20h19z"/><path d="M12 9v5m0 3h.01"/>',
  branch:
    '<circle cx="7" cy="5" r="2"/><circle cx="7" cy="19" r="2"/><circle cx="17" cy="8" r="2"/><path d="M7 7v10m1-3c5 0 9-1 9-4"/>',
  stack: '<path d="m3 8 9-5 9 5-9 5zm0 4.5 9 5 9-5m-18 4.5 9 5 9-5"/>',
  activity: '<path d="M2 12h5l3-7 4 14 3-7h5"/>',
  corner: '<path d="M18 5v11H5m5-5-5 5 5 5"/>',
  play: '<path d="m7 4 13 8-13 8z"/>',
  cloud: '<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 9.6 4.5 4.5 0 0 0 7 18.5Z"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1.5"/><path d="M2 19h20"/>',
  monitor:
    '<rect x="2.5" y="4.5" width="19" height="13" rx="2"/><path d="M12 18v3m-4 0h8"/>',
  open: '<path d="M13 4h7v7m0-7L9 15M9 6H4v14h14v-5"/>',
  dots: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
  user: '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4m11.4-11.4 1.4-1.4"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5m0-8h.01"/>',
  shield: '<path d="M12 21.5s7.5-3.6 7.5-9.4V5.6L12 2.8 4.5 5.6v6.5c0 5.8 7.5 9.4 7.5 9.4z"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/>',
  clip: '<path d="m20 11.5-8.4 8.4a5 5 0 0 1-7.1-7.1l8.4-8.4a3.3 3.3 0 0 1 4.7 4.7l-8.4 8.4a1.7 1.7 0 0 1-2.4-2.4l7.7-7.7"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="m21 16-5-5-9 9"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  bookmark: '<path d="M6 3h12v18l-6-4.5L6 21z"/>',
  pin: '<path d="M9 4h6l-1 6 3 3v2H7v-2l3-3z"/><path d="M12 15v6"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  pencil: '<path d="M17 3a2.8 2.8 0 0 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/><path d="m15 5 4 4"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  "eye-off": '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  leave: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11"/>',
  palette: '<circle cx="13.5" cy="6.5" r=".8" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".8" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".8" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".8" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.9 0 1.6-.7 1.6-1.6 0-.4-.2-.8-.4-1.1-.3-.3-.4-.7-.4-1.1 0-.9.7-1.6 1.6-1.6H16c3.3 0 6-2.7 6-6 0-5-4.5-8.6-10-8.6z"/>',
};
export function icon(name, size = 16) {
  return (
    '<svg class="glyph" width="' +
    size +
    '" height="' +
    size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    (paths[name] || paths.card) +
    "</svg>"
  );
}
export function esc(value = "") {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        char
      ],
  );
}
/**
 * True when keydown `e` is the shortcut key `key` (a letter, or ","), on any keyboard layout.
 * With Ctrl or ⌘ held, a Thai (or Russian, Greek, ...) layout reports the layout's own
 * character in `e.key` ("า" for the K key on Kedmanee), so Ctrl K would never match. Then
 * the physical key (`e.code`) decides. A Latin `e.key` always wins, so Dvorak / AZERTY users
 * keep the letter printed on their key.
 */
const KEY_CODES = { ",": "Comma" };
export function shortcutKey(e, key) {
  const typed = String(e?.key || "");
  if (typed.toLowerCase() === key) return true;
  if (/^[\x20-\x7e]$/.test(typed)) return false;
  const code = KEY_CODES[key] || "Key" + key.toUpperCase();
  return e?.code === code;
}
export const stages = {
  open: "Open",
  in_progress: "In progress",
  review: "In review",
  done: "Done",
};
const STAGES_TH = { open: "รอทำ", todo: "รอทำ", in_progress: "กำลังทำ", review: "รอตรวจ", done: "เสร็จแล้ว" };
/** A stage's name on screen: Century's own stages are translated, a stage someone named keeps its name. */
export function stageWord(stage, label = "") {
  const own = !label || label === stage || label === stages[stage === "todo" ? "open" : stage];
  return chatTh() && own && Object.hasOwn(STAGES_TH, stage) ? STAGES_TH[stage] : label || stage;
}
const defaultStages = Object.entries(stages).map(([stage, label], position) => ({
  stage, label, position, done: stage === "done",
}));
const workflowIndex = new WeakMap();
export function projectStages(data, workspaceId) {
  const rows = data.projectStages;
  if (!rows?.length) return defaultStages;
  let projects = workflowIndex.get(rows);
  if (!projects) {
    projects = new Map();
    for (const step of rows) {
      if (!projects.has(step.workspaceId)) projects.set(step.workspaceId,[]);
      projects.get(step.workspaceId).push(step);
    }
    for (const workflow of projects.values()) workflow.sort((a,b)=>a.position-b.position);
    workflowIndex.set(rows,projects);
  }
  return projects.get(workspaceId) || defaultStages;
}
export function approvalOrigin(data, request) {
  const session = data.sessions.find(row => row.id === request.sessionId);
  const projectId = request.workspaceId ?? session?.workspaceId;
  const project = data.workspaces.find(row => row.id === projectId);
  const taskId = Object.hasOwn(request, "taskId") ? request.taskId : session?.taskId;
  const task = data.tasks.find(row => row.id === taskId && row.workspaceId === projectId);
  return {project, task, session: session?.workspaceId === projectId ? session : null};
}
/** Words in the app language, read at render time: { key: [English, Thai] }. */
export const inLang = (rows) => Object.defineProperties({}, Object.fromEntries(Object.entries(rows).map(([key, [en, th]]) =>
  [key, { enumerable: true, get: () => T(en, th) }])));
export const statuses = inLang({
  starting: ["Starting", "กำลังเริ่ม"],
  connected: ["Terminal open", "เปิดเทอร์มินัลอยู่"],
  ready: ["Ready for input", "พร้อมรับคำสั่ง"],
  working: ["Working", "กำลังทำงาน"],
  waiting: ["Waiting for input", "รอคำสั่ง"],
  review: ["Turn finished", "จบรอบแล้ว"],
  offline: ["Offline", "ออฟไลน์"],
  unknown: ["Status unavailable", "ไม่ทราบสถานะ"],
  stopped: ["Stopped", "หยุดแล้ว"],
  failed: ["Failed", "ล้มเหลว"],
});
export const kinds = inLang({
  reply: ["Reply", "ตอบ"],
  note: ["Note", "โน้ต"],
  question: ["Question", "คำถาม"],
  reference: ["Reference", "อ้างอิง"],
  decision: ["Decision", "การตัดสินใจ"],
  result: ["Result", "ผลลัพธ์"],
  handoff: ["Handoff", "ส่งต่องาน"],
});
export const modes = inLang({
  managed: ["Managed", "Century ดูแลให้"],
  linked: ["Linked", "เชื่อมไว้"],
  sample: ["Sample", "ตัวอย่าง"],
});
const signalIcons = {
  working: "cursor", starting: "clock", connected: "terminal", ready: "terminal",
  waiting: "pause", needsYou: "ask", confirming: "clock", review: "check",
  failed: "alert", offline: "stop", stopped: "stop", unknown: "dots",
};
export function sessionMark(state) {
  const known = Object.hasOwn(signalIcons,state) ? state : "unknown";
  return `<span class="session-mark" data-signal="${known}" aria-hidden="true">${icon(signalIcons[known],13)}</span>`;
}
export function roomDeviceLabel(peer) {
  const os = {win32:"Windows", darwin:"macOS", linux:"Linux"}[peer.platform];
  return os ? peer.device + " · " + os : peer.device;
}

// One source of truth for "online" (QA play O2): when the open Space lists the peer's device,
// its Space presence (the members drawer's Online/Offline) decides; the room's own lastSeen is
// the fallback for a room outside any open Space. app.js sets this on every paint.
let devicePresence = new Map();
export function setDevicePresence(devices) {
  devicePresence = new Map((devices || []).filter((d) => d?.deviceName).map((d) => [String(d.deviceName), Boolean(d.online || d.isThisDevice)]));
}
export function peerOnline(peer) {
  if (!peer) return false;
  if (devicePresence.has(String(peer.device))) return devicePresence.get(String(peer.device));
  return Number(peer.lastSeen) > Date.now() - 45000;
}

// What each agent is doing (blind user 2 #7): its card on the open Space's #task-board, by the
// card's assigneeId (the agent's session id) or, for rows without an id, its name. In progress
// beats review beats open (assigned, not started). app.js sets this on every paint, like presence.
const WORK_RANK = {in_progress: 3, review: 2, open: 1};
let agentWork = {ids: new Map(), names: new Map()};
export function setAgentWork(detail) {
  const ids = new Map(), names = new Map();
  const issues = detail?.issues || [];
  for (const card of detail?.boardCards || []) {
    const rank = WORK_RANK[card?.stage];
    if (!rank || !card.assignee) continue;
    const issue = issues.find((i) => (card.issueId && i.id === card.issueId) || (i.cardId && i.cardId === card.id));
    const row = {stage: card.stage, title: String(card.title || ""), number: issue?.number ?? null, cardId: card.id, rank};
    const put = (map, key) => { if (key && (!map.has(key) || map.get(key).rank < rank)) map.set(key, row); };
    if (card.assigneeId) put(ids, String(card.assigneeId));
    else put(names, String(card.assignee).toLowerCase());
  }
  agentWork = {ids, names};
}
/** The card an agent works on in the open Space, or null. */
export function workOf(session) {
  if (!session) return null;
  return agentWork.ids.get(String(session.id || "")) || agentWork.names.get(String(session.name || "").toLowerCase()) || null;
}
/** "working on #3 Fix login" / "#3 in review" / "assigned #3 Fix login" (Thai when the UI is Thai). */
export function workWords(work) {
  if (!work) return "";
  const what = work.number != null ? "#" + work.number + " " + work.title : "\u201c" + work.title + "\u201d";
  const th = chatTh();
  if (work.stage === "in_progress") return (th ? "กำลังทำ " : "working on ") + what;
  if (work.stage === "review") return what + (th ? " รอตรวจ" : " in review");
  return (th ? "ได้รับมอบ " : "assigned ") + what;
}

// One agent status everywhere (blind test #5/#15): the session list, the channel chips, the
// members drawer, Home and both devices say the same Running, Ready, Needs you or Offline, with
// the reason after it. It reads only what both devices know: the session's own status (a
// mirrored agent carries its device's status), the device's presence and what waits on you.
export const AGENT_STATES = {working: "Running", starting: "Running", ready: "Ready", needsYou: "Needs you", offline: "Offline"};
const STATE_OF = {working: "working", starting: "starting", connected: "ready", ready: "ready", review: "ready", waiting: "needsYou",
  offline: "offline", stopped: "offline", failed: "offline", unknown: "offline"};
/** Short reason for an Offline (or starting) agent, from its status and how it runs. */
function statusReason(session) {
  const status = session?.status;
  if (status === "starting") return "starting";
  if (status === "failed") {
    const plain = failureOf(session);
    if (plain && plain.id !== "other") return plain.words;
    const why = backendText(String(session.statusReason || "").replace(/\s+/g, " ").trim());
    return why ? T("failed: ", "ล้มเหลว: ") + (why.length > 90 ? why.slice(0, 89) + "…" : why) : "failed to start";
  }
  // Auto-resume on launch could not start it again (the session says why).
  if (status === "stopped") return session.autostartReason ? "not restarted" : "stopped";
  if (status === "offline") return session.mode === "managed" ? "not started" : "not running";
  if (status === "unknown" || !status) {
    const tracked = session?.mode === "linked" && session?.runner !== "in_app" && session?.runner !== "native" &&
      !String(session?.locator || "").includes(" · in Century · ");
    return tracked ? "not run by Century" : "not running";
  }
  return "";
}
/** "Ready", "Offline · not started": a signal's words without where it runs. */
/** "Ready", "Offline · not started", "On call · waiting for messages": a signal's words without where it runs. */
export const statusWords = (signal) => signal.words || [L(AGENT_STATES[signal.state] || "Offline"), signal.reason && L(signal.reason)].filter(Boolean).join(" · ");
/**
 * Item 14 (KJ's real use) and blind user 2 #7: between turns an agent is one of
 * - "Thinking / replying…" (`activity: "replying"`): a question addressed to it was delivered and
 *   it has not answered yet (`awaitingReply`, from the board);
 * - "Working on #3 Fix login" (`activity: "card"`): it owns an In progress card;
 * - "On call · waiting for messages" (`activity: "listening"`): it sits in `century-board wait`
 *   (its terminal spinner is not work);
 * - Ready, Running (a turn is running), Needs you, Offline (why) as before.
 * Only "replying" and a running turn count as busy for the "is working…" line under posts.
 */
export function sessionSignal(session, item) {
  const where = session?.roomPeer ? roomDeviceLabel(session.roomPeer) : "";
  const work = workOf(session);
  const say = (state, reason = "", activity = "", words = "") => {
    words = words || [L(AGENT_STATES[state]), reason && L(reason), work && state !== "offline" ? workWords(work) : ""].filter(Boolean).join(" · ");
    return { state, reason, work, activity, words, label: [words, where].filter(Boolean).join(" · ") };
  };
  if (item) {
    if (item.row.status === "sending") return say("needsYou", "awaiting confirmation");
    if (item.kind === "terminal") return say("needsYou", "terminal input");
    return say("needsYou", item.kind === "approval" ? "approval" : "answer");
  }
  // Context care: stopped because its context is full (Needs you), or restarting with a summary.
  const care = !session?.roomPeer && session?.context?.state;
  if (care === "full") return say("needsYou", "context full", "context", L("Stopped") + " · " + L("context full"));
  if (care === "limit") return say("offline", "limit used up");
  if (session?.terminalAttention) return say("needsYou", "terminal input");
  if (session?.roomPeer && !peerOnline(session.roomPeer)) return say("offline", "device offline");
  const state = STATE_OF[session?.status] || "offline";
  if (state === "offline" || state === "starting") return say(state, statusReason(session));
  if (care === "restarting") return say("working", "", "care", activityWords(care));
  // On-call wake (2026-12-22): Century types a nudge into its own terminal; a native or external
  // terminal it cannot type into shows Needs you once posts sit unread for 2 minutes outside a wait.
  if (missedInbox(session)) return say("needsYou", "unread messages");
  if (session?.awaitingReply) return say("working", "", "replying", activityWords("replying"));
  if (work?.stage === "in_progress" && state !== "needsYou") return say("working", "", "card", activityWords("card", work));
  if (state === "working") return say("working", "", "turn");
  if (session?.listening && state === "ready") return say("ready", "", "listening", activityWords("listening") + (work ? " · " + workWords(work) : ""));
  return say(state);
}
/** A native/external terminal agent, not in a wait, with inbox posts unread for 2 minutes. */
export function missedInbox(session, now = Date.now()) {
  const p = session?.pendingInbox;
  if (!p || session.roomPeer || session.listening || session.mode !== "linked") return false;
  const inApp = session.runner === "in_app" || (!session.runner && String(session.locator || "").includes(" · in Century · "));
  return !inApp && now - Number(p.since || now) >= 120_000;
}
/**
 * Blind user 3 #4: another device's agent, as its own device sees it. Only that device knows its
 * agent sits in `century-board wait`, so its heartbeat row says `activity` ("listening" /
 * "replying"); a mirrored session (or none yet) takes it. This device's agents keep their own
 * live state.
 */
export function withHeartbeat(session, hb) {
  if (!hb) return session;
  const base = session || { id: hb.id, name: hb.name, provider: hb.provider, status: hb.status === "running" ? "working" : hb.status };
  if (session && !session.roomPeer) return session;
  const out = { ...base };
  if (hb.activity === "listening") out.listening = true;
  if (hb.activity === "replying" && !out.awaitingReply) out.awaitingReply = { since: Number(hb.lastActiveAt) || 0 };
  return out;
}
/** "On call · waiting for messages · 2 min ago": what it does and when it last posted. */
export function activityLine(signal, hb, th = chatTh()) {
  const when = Number(hb?.lastActiveAt) ? ago(Number(hb.lastActiveAt), th) : "";
  return [statusWords(signal), when && (th ? "ล่าสุด " + when : "active " + when)].filter(Boolean).join(" · ");
}
/** The words of an activity, English or Thai. */
export function activityWords(activity, work) {
  const th = chatTh();
  if (activity === "replying") return th ? "กำลังคิด / ตอบ…" : "Thinking / replying…";
  if (activity === "listening") return th ? "รอสายอยู่ · รอข้อความ" : "On call · waiting for messages";
  if (activity === "restarting") return th ? "กำลังเริ่มใหม่พร้อมสรุป…" : "Restarting with a summary…";
  if (activity === "card" && work) {
    const what = work.number != null ? "#" + work.number + " " + work.title : "\u201c" + work.title + "\u201d";
    return (th ? "กำลังทำ " : "Working on ") + what;
  }
  return "";
}
export function statusPill(status, item) {
  const {state,label} = sessionSignal(typeof status === "object" && status ? status : {status},item);
  // Context care: "context 78%" next to the status (amber from 80%).
  const meter = typeof status === "object" && status ? contextMeter(status) : "";
  return '<span class="status">'+sessionMark(state)+esc(label)+'</span>'+meter;
}
export function stageTone(row, stage = row?.stage) {
  return row?.done ? "done" : Object.hasOwn(stages, stage) ? stage :
    row?.position > 0 ? "in_progress" : "open";
}
export function stageDistribution(workflow, totals) {
  const populated = workflow.filter(step => totals.get(step.stage) > 0);
  if (!populated.length) return "";
  const segments = populated.map(step => {
    const count = totals.get(step.stage);
    return `<span class="stage-segment" data-tone="${stageTone(step)}" style="flex-grow:${count}" title="${esc(stageWord(step.stage, step.label))} · ${count}"></span>`;
  }).join("");
  return '<div class="stage-distribution" aria-hidden="true">' + segments + '</div>';
}
export function stageLegend(workflow, totals) {
  return workflow.map(step => `<span class="portfolio-stage" data-tone="${stageTone(step)}"><i aria-hidden="true"></i>${esc(stageWord(step.stage, step.label))}<b>${totals.get(step.stage) || 0}</b></span>`).join("");
}
export function stageName(stage, workflow = defaultStages) {
  const row = workflow.find(item => item.stage === stage);
  return (
    '<span class="stage-name"><i class="stage-mark ' +
    stageTone(row, stage) +
    '"></i>' +
    esc(stageWord(stage, row?.label)) +
    "</span>"
  );
}
export function avatar(provider, size = "") {
  const map = {
    Agy: "agy",
    Claude: "claude",
    Codex: "codex",
    OpenCode: "opencode",
    Pi: "pi",
    Grok: "grok",
    Kimi: "kimi",
  };
  const file = Object.hasOwn(map, provider) ? map[provider] : "other";
  return '<img class="avatar provider-logo ' + size + '" data-device="' + file + '" src="assets/providers/' + file +
    '.svg" width="40" height="40" alt="' + esc(provider || "CLI") + '" draggable="false">';
}
/** Relative time in the app language (blind test 2 #15); pass `th` when the caller knows it. */
export function ago(ts, th = chatTh()) {
  const ms = Date.now() - Number(ts);
  if (!Number.isFinite(ms) || !ts) return "";
  const near = relativeTime(ms, th);
  if (near) return near;
  return new Date(ts).toLocaleDateString(th ? "th-TH" : undefined, {
    month: "short",
    day: "numeric",
  });
}
/** Clock time in the OS format (dates.js). */
export const time = (ts) => clockTime(ts);
export function btn(label, action, options = {}) {
  const {
    id = "",
    cls = "button",
    glyph = "",
    tail = "",
    attrs = "",
    title = "",
  } = options;
  return (
    '<button type="button" class="' +
    cls +
    '" data-act="' +
    action +
    '"' +
    (id ? ' data-id="' + esc(id) + '"' : "") +
    (title ? ' title="' + esc(title) + '"' : "") +
    " " +
    attrs +
    ">" +
    (glyph ? icon(glyph) : "") +
    esc(label) +
    (tail ? icon(tail) : "") +
    "</button>"
  );
}
export function noItems(title, hint = "") {
  return (
    '<div class="empty"><strong>' +
    esc(title) +
    "</strong>" +
    (hint ? "<p>" + esc(hint) + "</p>" : "") +
    "</div>"
  );
}
