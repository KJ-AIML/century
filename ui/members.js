import { L, LF, T as tr } from "./chat-th.js";
// R7 Members drawer: devices and agents of a Space #channel in the shell's right drawer slot
// (#drawer-slot, R1). Design: century-brand/app-redesign COMPONENTS.md "Right drawer",
// "Members drawer row", "Status"; IA.md §1-§4; renders space-chat-members-*.
// Data: invoke("desktop.spaceChannelMembers", { spaceId, channelId }) (Thor's members API,
// docs/team/2026-12-09-thor-members-api.md). Every value from the relay (device names, paths,
// agent names, providers) is remote input and goes through esc().
import { esc, icon, shortcutKey, sessionSignal, statusWords, withHeartbeat, ago } from "./visuals.js";
import { createGate, LOCAL_CHECK_MS, LEGACY_MEMBERS_MS } from "./sync-watch.js";
import { roleBadge } from "./agent-profile.js";
import { contextWords } from "./context-care.js";
import { clockTime } from "./dates.js";
import { agentFace } from "./faces.js";

export const POLL_MS = 30_000;
/** The relay keeps a channel member live this long after its last sync (relay members.ts). */
export const MEMBER_LIVE_MS = 45_000;
const TICK_MS = 10_000;
const OPEN_KEY = "century-members-open";

// ---------- pure helpers (tested in tests/members-drawer.mjs) ----------

const PLATFORMS = { darwin: "macOS", win32: "Windows", linux: "Linux" };
export const platformLabel = (p) => PLATFORMS[p] || tr("Unknown OS", "ไม่ทราบระบบปฏิบัติการ");
export const thisDeviceLabel = (p) => L(p === "darwin" ? "This Mac" : p === "win32" ? "This PC" : "This device");
const deviceGlyph = (p) => (p === "darwin" ? "laptop" : "monitor");

/**
 * The agent's status in the drawer: the same Running / Ready / Needs you / Offline (why) as every
 * other place (visuals.js sessionSignal) when this device knows the session; otherwise the relay's
 * running / idle / waiting / unknown (Thor's four) in the same words.
 */
const TONE_OF = { working: "working", starting: "working", ready: "idle", needsYou: "needs", offline: "offline" };
export function agentState(agent, deviceOnline, session = null) {
  if (!agent.inChannel) return { key: "out", label: L("Not in channel") };
  // Blind user 3 #4: another device's agent, with what its heartbeat says it does.
  if (deviceOnline && (agent.activity === "listening" || agent.activity === "replying")) session = withHeartbeat(session, agent);
  if (session) {
    if (session.roomPeer && !deviceOnline) return { key: "offline", label: L("Offline") + " · " + L("device offline") };
    const signal = sessionSignal(session, null);
    const ctx = contextWords(session);
    return { key: TONE_OF[signal.state] || "offline", label: statusWords(signal) + (ctx && session.context?.state !== "full" ? " · " + ctx : "") };
  }
  switch (agent.status) {
    case "running": return { key: "working", label: L("Running") };
    case "idle": return { key: "idle", label: L("Ready") };
    case "waiting": return { key: "needs", label: L("Needs you") };
    default: return { key: "offline", label: deviceOnline ? L("Offline") + " · " + L("not running") : L("Offline") + " · " + L("device offline") };
  }
}

/**
 * "Remove from channel" (follow-up 4): only an agent of another device that is in the
 * channel and has not synced within the relay's live window, e.g. this Mac's own session
 * from before a local reset. The relay enforces the same rule; an old relay (fallback list)
 * has no removal route, so the button is hidden there.
 */
export function canRemove(agent, device, now, source) {
  if (source === "fallback" || !agent?.inChannel || !agent.id || device?.isThisDevice) return false;
  // W3: an agent the online device still heartbeats is live however old this list is.
  if (device?.online && Number(agent.lastSeen) >= Number(device.lastSeen || Infinity)) return false;
  return now - (Number(agent.lastSeen) || 0) > MEMBER_LIVE_MS;
}

/** "just now", "12 s ago", "12 min ago", "3 h ago", "Yesterday", "4 days ago". */
export function seenAgo(at, now = Date.now(), { seconds = false } = {}) {
  const t = Number(at);
  if (!Number.isFinite(t) || t <= 0) return "";
  const ms = Math.max(0, now - t);
  if (ms < 60_000) return seconds && ms >= 5_000 ? tr(Math.floor(ms / 1000) + " s ago", Math.floor(ms / 1000) + " วินาทีที่แล้ว") : tr("just now", "เมื่อสักครู่");
  if (ms < 3_600_000) return tr(Math.floor(ms / 60_000) + " min ago", Math.floor(ms / 60_000) + " นาทีที่แล้ว");
  if (ms < 86_400_000) return tr(Math.floor(ms / 3_600_000) + " h ago", Math.floor(ms / 3_600_000) + " ชม. ที่แล้ว");
  if (ms < 2 * 86_400_000) return tr("Yesterday", "เมื่อวาน");
  return tr(Math.floor(ms / 86_400_000) + " days ago", Math.floor(ms / 86_400_000) + " วันที่แล้ว");
}

/** Clock time of the last good list ("14:02", or "2:02 PM" where the OS uses 12-hour), for the error line. */
const clock = (at) => clockTime(at);

/**
 * Shortens a workspace path from the start, for macOS, Linux and Windows forms:
 * /Users/kj/x -> ~/x, /home/kj/x -> ~/x, C:\Users\kj\x -> ~\x; then, past `max` characters,
 * keeps the tail after the first separator that fits ("…/workspaces/century-jang-ws").
 */
export function shortPath(path, max = 34) {
  let p = String(path || "").trim();
  if (!p) return "";
  const win = /^[A-Za-z]:[\\/]/.test(p) || (p.includes("\\") && !p.includes("/"));
  const sep = win ? "\\" : "/";
  p = p.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~").replace(/^[A-Za-z]:\\Users\\[^\\]+(?=\\|$)/i, "~");
  if (p.length <= max) return p;
  const parts = p.split(sep);
  let tail = parts.pop() || "";
  while (parts.length && (parts.at(-1) + sep + tail).length + 2 <= max) tail = parts.pop() + sep + tail;
  return "…" + sep + tail;
}

/** Sorts and groups the API answer: Online (this device first, then by name) and Offline (newest first). */
export function membersModel(res) {
  const devices = (Array.isArray(res?.devices) ? res.devices : []).map((d) => ({
    ...d,
    agents: (Array.isArray(d.agents) ? d.agents : []).slice().sort((a, b) =>
      Number(Boolean(b.inChannel)) - Number(Boolean(a.inChannel)) || String(a.name).localeCompare(String(b.name))),
  }));
  const byName = (a, b) => String(a.deviceName).localeCompare(String(b.deviceName));
  const online = devices.filter((d) => d.online || d.isThisDevice)
    .sort((a, b) => Number(Boolean(b.isThisDevice)) - Number(Boolean(a.isThisDevice)) || byName(a, b));
  const offline = devices.filter((d) => !d.online && !d.isThisDevice)
    .sort((a, b) => (Number(b.lastSeen) || 0) - (Number(a.lastSeen) || 0) || byName(a, b));
  const inChannel = devices.reduce((n, d) => n + d.agents.filter((a) => a.inChannel).length, 0);
  const alone = devices.length > 0 && devices.every((d) => d.isThisDevice);
  return { online, offline, inChannel, alone, total: devices.length };
}

/** The Space channel a task is bound to (joined #chat), or null. */
export function membersContext(s) {
  if (s.view !== "desk" || !s.taskId) return null;
  const bound = (s.data?.localSpaces?.channels || []).find((row) => row.localTaskId === s.taskId && row.kind === "chat");
  if (!bound) return null;
  const detail = s.spaceDetail?.space?.id === bound.spaceId ? s.spaceDetail : null;
  const ch = (detail?.channels || []).find((c) => c.id === bound.channelId);
  return { spaceId: bound.spaceId, channelId: bound.channelId, channelName: ch?.name || String(s.data.tasks?.find((t) => t.id === s.taskId)?.title || "").replace(/^#/, "") };
}

// ---------- markup ----------

const STATE_TONE = { working: "working", idle: "idle", needs: "needs", unknown: "unknown", offline: "offline", out: "out" };

function agentRow(a, device, ctx, now, source, T, sessions) {
  // Blind user 3 #4: the Space detail's heartbeat row has what the agent does and its last post.
  const hb = sessions?.heartbeats?.get(a.id);
  if (hb) a = { ...a, activity: hb.activity, lastActiveAt: hb.lastActiveAt };
  const st0 = agentState(a, device.online || device.isThisDevice, sessions?.get(a.id) || null);
  const when = st0.key !== "out" && Number(a.lastActiveAt) ? ago(Number(a.lastActiveAt), T("en", "th") === "th") : "";
  const st = when ? { ...st0, label: st0.label + " · " + T("active " + when, "ล่าสุด " + when) } : st0;
  const label = a.name + " · " + (a.provider || "CLI") + " · " + st.label;
  const role = a.role || sessions?.get(a.id)?.role || "";
  const row = mentionRow({ ...a, role }, st, role ? label.replace(" · ", " · " + role + " · ") : label);
  if (ctx.canManage === false || !canRemove(a, device, now, source)) return row;
  const remove = T(`Remove ${a.name} from #${ctx.channelName}`, `นำ ${a.name} ออกจาก #${ctx.channelName}`);
  return `<div class="mb-agent-row">${row}<button type="button" class="mb-remove" data-act="member-remove" data-id="${esc(a.id)}" data-name="${esc(a.name)}" data-device="${esc(device.deviceName)}" data-seen="${esc(String(Number(a.lastSeen) || 0))}" title="${esc(remove)}" aria-label="${esc(remove)}">${icon("trash", 14)}</button></div>`;
}

function mentionRow(a, st, label) {
  return `<button type="button" class="mb-agent${a.inChannel ? "" : " is-out"}" data-act="members-mention" data-name="${esc(a.name)}" data-id="${esc(a.id || "")}" data-in="${a.inChannel ? "true" : "false"}" title="${esc(tr("Mention @" + a.name + " in the composer", "กล่าวถึง @" + a.name + " ในช่องข้อความ"))}" aria-label="${esc(label + tr(". Mention in the composer", " กล่าวถึงในช่องข้อความ"))}">` +
    `<span class="mb-av">${agentFace(a, "mb-provider")}<i class="mb-dot" data-tone="${STATE_TONE[st.key]}" aria-hidden="true"></i></span>` +
    `<span class="mb-col"><span class="mb-name">${esc(a.name)}${roleBadge(a.role)}<small>${esc(a.provider || "CLI")}</small></span>` +
    `<span class="mb-state" data-tone="${STATE_TONE[st.key]}">${st.key === "out" ? "" : '<i aria-hidden="true"></i>'}${esc(st.label)}</span></span></button>`;
}

function deviceBlock(d, now, ctx, source, T, sessions) {
  const ws = d.workspace || {};
  const seen = d.online ? L("Online") : ws.onboarded === false && !d.lastSeen ? L("Not seen yet") : seenAgo(d.lastSeen, now) || L("Offline");
  const full = String(ws.path || "");
  const pathLine = ws.onboarded && full
    ? `<span class="mb-path mono" title="${esc(full)}">${esc(shortPath(full))}</span>`
    : `<span class="mb-path is-unset">${esc(L(d.isThisDevice ? "Not set up on this device" : "Not set up"))}</span>`;
  const setup = d.isThisDevice && !ws.onboarded
    ? `<button type="button" class="mb-setup" data-act="open-space-onboard" data-id="${esc(ctx.spaceId)}">${icon("folder", 13)}${esc(L("Set up workspace"))}</button>` : "";
  const agents = d.agents.length ? d.agents.map((a) => agentRow(a, d, ctx, now, source, T, sessions)).join("") : `<p class="mb-none">${esc(L("No agents"))}</p>`;
  return `<section class="mb-device${d.isThisDevice ? " is-me" : ""}" aria-label="${esc(d.deviceName + (d.isThisDevice ? " (" + thisDeviceLabel(d.platform) + ")" : "") + ", " + platformLabel(d.platform) + ", " + seen)}">
    <div class="mb-dev-head">${icon(deviceGlyph(d.platform), 14)}<b class="mb-dev-name" title="${esc(d.deviceName)}">${esc(d.deviceName)}</b>${d.isThisDevice ? `<span class="mb-tag">${esc(thisDeviceLabel(d.platform))}</span>` : `<span class="mb-os">${esc(platformLabel(d.platform))}</span>`}
      <span class="mb-seen" data-tone="${d.online ? "ok" : "off"}"><i aria-hidden="true"></i>${esc(seen)}</span></div>
    <div class="mb-dev-meta">${pathLine}</div>
    ${setup}<div class="mb-agents">${agents}</div>
  </section>`;
}

function skeleton() {
  return `<div class="mb-skeleton" aria-hidden="true">${[0, 1, 2].map(() => '<div class="mb-sk-row"><i></i><span></span><em></em></div>').join("")}</div>`;
}

/** The drawer body for one state (s.members = { data, error, loading, okAt, open }). */
export function membersDrawer(m, ctx, now = Date.now(), { th = false, sessions = [], devices = [] } = {}) {
  const data = m.data;
  const known = new Map((sessions || []).map((x) => [x.id, x]));
  known.heartbeats = new Map((devices || []).flatMap((d) => (d.agents || []).filter((a) => a?.id).map((a) => [a.id, a])));
  const T = (en, thai) => (th ? thai : en);
  const head = `<header class="mb-head"><h2 id="members-title" tabindex="-1">${esc(L("Members"))}<span class="mb-ch">#${esc(ctx.channelName)}</span></h2>
    <button type="button" class="mb-icon" data-act="members-refresh" title="${esc(L("Refresh"))}" aria-label="${esc(L("Refresh members"))}"${m.loading ? " disabled" : ""}>${icon("refresh", 15)}</button>
    <button type="button" class="mb-icon" data-act="members-close" title="${esc(L("Close (Esc)"))}" aria-label="${esc(L("Close members"))}" aria-keyshortcuts="Escape">${icon("x", 15)}</button></header>`;
  let banner = "";
  if (m.error && data) {
    banner = `<div class="mb-banner" data-tone="danger" role="alert">${icon("alert", 14)}<p>${LF.cantReach(esc(clock(m.okAt)))}</p><button type="button" class="mb-retry" data-act="members-refresh">${esc(L("Retry"))}</button></div>`;
  } else if (data?.source === "fallback") {
    banner = `<div class="mb-banner" data-tone="info" role="note">${icon("info", 14)}<p>${esc(L("Update the relay to see members from every device. Showing what this device knows."))}</p></div>`;
  }
  let body;
  if (!data && m.error) {
    body = `<div class="mb-empty" role="alert">${icon("alert", 16)}<p><strong>${tr("Can't reach the relay.", "ติดต่อรีเลย์ไม่ได้")}</strong> ${esc(m.error)}</p><button type="button" class="mb-retry" data-act="members-refresh">${esc(L("Retry"))}</button></div>`;
  } else if (!data) {
    body = skeleton();
  } else {
    const model = membersModel(data);
    const group = (title, list) => list.length
      ? `<h3 class="mb-sec">${esc(LF.devices(title, list.length))}</h3>${list.map((d) => deviceBlock(d, now, ctx, data.source, T, known)).join("")}` : "";
    body = group("Online", model.online) + group("Offline", model.offline) +
      (model.alone || !model.total ? `<p class="mb-alone">${esc(L("Only you are here. Devices appear when they open this Space."))}</p>` : "");
  }
  const fetched = data?.fetchedAt || m.okAt;
  const foot = data
    ? `<footer class="mb-foot">${icon("clock", 12)}<span>${esc(LF.updated(seenAgo(fetched, now, { seconds: true })))}</span></footer>` : "";
  return `<div class="mb" data-state="${m.error ? (data ? "stale" : "error") : data ? "ready" : "loading"}" aria-busy="${m.loading ? "true" : "false"}">${head}${banner}<div class="mb-body${m.error && data ? " is-stale" : ""}" data-scroll="members" data-follow="off">${body}</div>${foot}</div>`;
}

// ---------- confirm dialog: Remove from channel ----------

/** Rendered by spaces.js renderSpaceDialog for `{ type: "space-member-remove" }`. */
export function memberRemoveDialog(s, head, now = Date.now()) {
  const d = s.dialog;
  const th = s.settings?.language === "th";
  const T = (en, thai) => (th ? thai : en);
  const seen = seenAgo(d.lastSeen, now);
  const title = T(`Remove ${d.name} from #${d.channelName}?`, `นำ ${d.name} ออกจาก #${d.channelName}?`);
  const line = T(
    `<strong>${esc(d.name)}</strong> on ${esc(d.device || "another device")} last synced ${seen ? esc(seen.toLowerCase()) : "a while ago"}. It leaves #${esc(d.channelName)} on every device.`,
    `<strong>${esc(d.name)}</strong> บน ${esc(d.device || "อีกเครื่อง")} ซิงก์ครั้งล่าสุด${seen ? " " + esc(seen) : "นานแล้ว"} จะถูกนำออกจาก #${esc(d.channelName)} บนทุกเครื่อง`);
  const note = T(
    "The agent, its folder and its messages stay on its device. If it comes back, it can join the channel again.",
    "เอเจนต์ โฟลเดอร์ และข้อความยังอยู่บนเครื่องนั้น ถ้ากลับมาออนไลน์ก็เข้าร่วมห้องได้อีกครั้ง");
  return `<div class="modal-inner mb-remove-dialog" data-dialog="space-member-remove">${head(title)}
    <p class="form-hint">${line}</p><p class="form-hint">${esc(note)}</p>
    <div class="modal-foot"><button type="button" class="button" data-act="close-modal">${esc(T("Cancel", "ยกเลิก"))}</button>
    <button type="button" class="button danger" data-act="confirm-member-remove" data-id="${esc(d.sessionId)}">${icon("trash", 14)}${esc(T("Remove from channel", "นำออกจากห้อง"))}</button></div>
    <div id="modal-error" class="form-error" role="alert" hidden></div></div>`;
}

// ---------- poller (only runs while the drawer is visible) ----------

export function createPoller({ run, every = POLL_MS, tick = TICK_MS, onTick = () => {}, now = () => Date.now(), timers = globalThis }) {
  let handle = null;
  let last = 0;
  const step = () => {
    if (now() - last >= every) { last = now(); run(); }
    else onTick();
  };
  return {
    start({ immediate = true } = {}) {
      if (handle) return;
      if (immediate) { last = now(); run(); }
      handle = timers.setInterval(step, tick);
    },
    stop() { if (handle) timers.clearInterval(handle); handle = null; },
    get running() { return handle !== null; },
  };
}

// ---------- wiring ----------

function readOpen() {
  try { return JSON.parse(localStorage.getItem(OPEN_KEY) || "{}") || {}; } catch { return {}; }
}
function writeOpen(map) {
  try { localStorage.setItem(OPEN_KEY, JSON.stringify(map)); } catch {}
}

/**
 * Where "@Name " goes in the composer text (same text the @ menu inserts). An @word being typed
 * at the caret ("@Ca", "@Cal") is replaced instead of appended to, and a name already mentioned
 * right before the caret is not added a second time (KJ: "@Cal @Cal").
 */
export function mentionEdit(value, start, end, name) {
  const text = String(value ?? "");
  const tag = "@" + name;
  const from = Number.isInteger(start) ? start : text.length;
  const to = Number.isInteger(end) ? end : from;
  const before = text.slice(0, from);
  const typing = from === to ? /(^|\s)@([^\s@]*)$/u.exec(before) : null;
  if (typing) {
    const at = from - typing[2].length - 1;
    if (text.slice(at).startsWith(tag) && /^(\s|$)/u.test(text.slice(at + tag.length))) {
      const end2 = at + tag.length;
      const pad = text[end2] === " " ? "" : " ";
      return { value: text.slice(0, end2) + pad + text.slice(end2), caret: end2 + 1 };
    }
    const tail = text.slice(to);
    const rest = /^[^\s]*/u.exec(tail)[0];
    const after = tail.slice(rest.length);
    const glue = after.startsWith(" ") ? "" : " ";
    const next = text.slice(0, at) + tag + glue + after;
    return { value: next, caret: at + tag.length + 1 };
  }
  if (from === to && new RegExp("(^|\\s)" + tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*$", "u").test(before)) {
    const pad = /\s$/.test(before) ? "" : " ";
    return { value: before + pad + text.slice(to), caret: from + pad.length };
  }
  const insert = (before && !/\s$/.test(before) ? " " : "") + tag + " ";
  return { value: before + insert + text.slice(to), caret: from + insert.length };
}

/** Puts "@Name " into a composer at its caret (members drawer, agent profile). */
export function insertMention(el, name) {
  if (!el || el.readOnly || el.disabled || !name) return false;
  el.focus();
  const { value, caret } = mentionEdit(el.value, el.selectionStart, el.selectionEnd, name);
  if (value === el.value) { el.setSelectionRange(caret, caret); return true; }
  if (el.maxLength >= 0 && value.length > el.maxLength) return false;
  el.value = value;
  el.setSelectionRange(caret, caret);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
}

/**
 * "Mention in the composer": inserts "@Name " and addresses the post the way picking the name
 * in the @ menu does (blind test #12: it used to stay plain text, a Note to nobody).
 */
function mention(name, id, onMention) {
  const el = document.getElementById("message");
  if (insertMention(el, name) && id) onMention?.(id, el);
}

export function installMembers({ state, paint, invoke, patch, openDialog = () => {}, closeModal = () => {}, announce = () => {}, syncWatch = null, onMention = null }) {
  const slot = document.getElementById("drawer-slot");
  const m = (state.members = { open: readOpen(), data: null, error: "", loading: false, okAt: 0, key: "", cache: new Map() });
  let visible = false;
  const T2 = (en, th) => (state.settings?.language === "th" ? th : en);

  const ctxNow = () => membersContext(state);
  const isOpen = (ctx) => Boolean(ctx && m.open[ctx.spaceId]);

  async function refresh() {
    const ctx = ctxNow();
    if (!ctx || !isOpen(ctx)) return;
    const key = ctx.spaceId + ":" + ctx.channelId;
    // W3: one request per channel at a time; a slow relay must not stack polls.
    if (m.inflight === key) return;
    m.inflight = key;
    m.loading = true;
    render();
    try {
      const res = await invoke("desktop.spaceChannelMembers", { spaceId: ctx.spaceId, channelId: ctx.channelId });
      if (m.key !== key) return;
      m.data = res && typeof res === "object" ? res : { devices: [] };
      m.error = "";
      m.okAt = Number(m.data.fetchedAt) || Date.now();
      m.cache.set(key, { data: m.data, okAt: m.okAt });
    } catch (err) {
      if (m.key !== key) return;
      m.error = String(err?.message || err || tr("The relay did not answer.", "รีเลย์ไม่ตอบ"));
    } finally {
      if (m.inflight === key) m.inflight = "";
      if (m.key === key) { m.loading = false; render(); }
    }
  }
  // Between polls only the freshness line changes, so the tick rewrites that text alone.
  const tickFooter = () => {
    const span = slot?.querySelector(".mb-foot > span");
    const at = m.data?.fetchedAt || m.okAt;
    if (span && at) span.textContent = LF.updated(seenAgo(at, Date.now(), { seconds: true }));
  };
  // W3 perf: with the sync engine the drawer reads the relay only when the Space's presence or
  // a room's member list moved (checked locally every 5 s); an old relay every 60 s (was 30 s).
  const membersGate = createGate({ pick: (s) => `${s.presence}:${s.roomRev}`, legacyMs: LEGACY_MEMBERS_MS });
  async function gatedRun() {
    const ctx = ctxNow();
    if (!ctx || !isOpen(ctx)) return;
    const key = ctx.spaceId + ":" + ctx.channelId;
    const sync = await syncWatch.current();
    if (!membersGate.due(sync, key, ctx.spaceId)) {
      // Checked just now and nothing moved: the list on screen is current.
      if (sync?.mode === "changes" && !sync.unreachable && m.data && m.key === key) m.data.fetchedAt = m.okAt = Date.now();
      tickFooter();
      return;
    }
    membersGate.mark(sync, key, ctx.spaceId);
    await refresh();
  }
  const poller = syncWatch
    ? createPoller({ run: gatedRun, every: LOCAL_CHECK_MS * 2, tick: LOCAL_CHECK_MS * 2 })
    : createPoller({ run: refresh, onTick: tickFooter });

  async function removeConfirmed(button) {
    const d = state.dialog;
    if (d?.type !== "space-member-remove" || d.sessionId !== button.dataset.id) return;
    const th = state.settings?.language === "th";
    button.disabled = true;
    try {
      await invoke("desktop.spaceChannelRemoveMember", { spaceId: d.spaceId, channelId: d.channelId, sessionId: d.sessionId });
    } catch (err) {
      const box = document.getElementById("modal-error");
      if (box) { box.textContent = String(err?.message || err || ""); box.hidden = false; }
      if (button.isConnected) button.disabled = false;
      return;
    }
    closeModal();
    announce(th ? `นำ ${d.name} ออกจาก #${d.channelName} แล้ว` : `Removed ${d.name} from #${d.channelName}.`);
    await refresh();
  }

  function render() {
    const ctx = ctxNow();
    if (!slot || !ctx || !visible) return;
    patch(slot, membersDrawer(m, { ...ctx, canManage:state.spaceDetail?.canManage }, Date.now(), { th: state.settings?.language === "th", sessions: state.data?.sessions || [], devices: state.spaceDetail?.space?.id === ctx.spaceId ? state.spaceDetail.devices : [] }));
  }

  /** Called at the end of every app paint: shows or hides the slot and starts or stops polling. */
  function sync() {
    const ctx = ctxNow();
    const show = isOpen(ctx);
    if (!slot) return;
    if (show) {
      const key = ctx.spaceId + ":" + ctx.channelId;
      if (m.key !== key) {
        m.key = key;
        const cached = m.cache.get(key);
        m.data = cached?.data || null;
        m.okAt = cached?.okAt || 0;
        m.error = "";
        m.loading = false;
        poller.stop();
      }
      if (!visible) {
        visible = true;
        slot.hidden = false;
        slot.setAttribute("aria-labelledby", "members-title");
      }
      render();
      if (!poller.running) poller.start({ immediate: !m.data || Date.now() - m.okAt >= POLL_MS });
    } else if (visible) {
      visible = false;
      poller.stop();
      slot.hidden = true;
      slot.removeAttribute("aria-labelledby");
      patch(slot, "");
    }
  }

  function setOpen(open, { focus = true } = {}) {
    const ctx = ctxNow();
    if (!ctx) return;
    if (open) m.open[ctx.spaceId] = true;
    else delete m.open[ctx.spaceId];
    writeOpen(m.open);
    // One right-hand panel at a time: the conversation's details panel closes while Members is open.
    if (open) state.inspectorOpen = false;
    paint();
    if (focus) {
      if (open) document.getElementById("members-title")?.focus({ preventScroll: true });
      else document.querySelector('#sheet [data-act="members-toggle"]')?.focus({ preventScroll: true });
    }
  }

  document.addEventListener("click", (e) => {
    const t = e.target.closest?.("[data-act]");
    if (!t) return;
    const act = t.dataset.act;
    if (act === "members-toggle") { e.stopPropagation(); setOpen(!isOpen(ctxNow())); }
    else if (act === "members-close") { e.stopPropagation(); setOpen(false); }
    else if (act === "members-refresh") { e.stopPropagation(); refresh(); }
    else if (act === "members-mention") {
      e.stopPropagation();
      if (t.dataset.in === "false") {
        announce(T2(`${t.dataset.name} is not in this channel. Add it with Add next to In this channel first.`,
          `${t.dataset.name} ยังไม่ได้อยู่ในห้องนี้ กด เพิ่ม ข้าง ในห้องนี้ ก่อน`));
        return;
      }
      mention(t.dataset.name || "", t.dataset.id || "", onMention);
    }
    else if (act === "member-remove") {
      e.stopPropagation();
      const ctx = ctxNow();
      if (!ctx) return;
      openDialog({ type: "space-member-remove", spaceId: ctx.spaceId, channelId: ctx.channelId, channelName: ctx.channelName,
        sessionId: t.dataset.id || "", name: t.dataset.name || "", device: t.dataset.device || "", lastSeen: Number(t.dataset.seen) || 0 });
    }
    else if (act === "confirm-member-remove") {
      e.stopPropagation();
      removeConfirmed(t);
    }
    else if (act === "open-members") {
      // Sidebar "At the table": open Members on the current #channel, or on the first joined one
      // (its channel row opens the conversation the usual way; sync() then shows the drawer).
      e.stopPropagation();
      const ctx = ctxNow();
      if (ctx) { if (!isOpen(ctx)) setOpen(true); else document.getElementById("members-title")?.focus(); return; }
      const spaceId = state.activeSpaceId;
      if (!spaceId) return;
      m.open[spaceId] = true;
      writeOpen(m.open);
      state.inspectorOpen = false;
      document.querySelector(`#space-rail .space-ch-btn[data-id="${CSS.escape(t.dataset.id || "")}"]`)?.click();
    }
    else if ((act === "desk-inspector" || act === "desk-tab") && isOpen(ctxNow())) {
      // Opening the details panel closes Members (the app then opens the panel).
      const ctx = ctxNow();
      delete m.open[ctx.spaceId];
      writeOpen(m.open);
    }
  }, true);

  document.addEventListener("keydown", (e) => {
    // ⌘⇧M / Ctrl Shift M: toggle Members in a Space #channel.
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && shortcutKey(e, "m") && !e.repeat) {
      if (!ctxNow() || document.querySelector("#modal[open]")) return;
      e.preventDefault();
      setOpen(!isOpen(ctxNow()));
      return;
    }
    // Esc inside the drawer closes it and returns focus to the header button.
    if (e.key === "Escape" && slot && !slot.hidden && slot.contains(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  });

  return { sync, refresh, isOpen: () => isOpen(ctxNow()), close: () => { if (isOpen(ctxNow())) setOpen(false, { focus: false }); }, get polling() { return poller.running; } };
}
