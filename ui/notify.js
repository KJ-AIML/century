// W2 notifications: native OS notifications, the dock / taskbar badge, per-channel unread state
// and Settings > Notifications. KJ should notice when agents need him without watching the app.
//
// - Events come from the data the app already loads: the snapshot (Needs you items, @mentions of
//   you in any conversation, finished agent turns), the Space details (cards and issues assigned
//   to you) and sync results (files kept on this computer). The first load is a baseline: only
//   what changes afterwards notifies.
// - A notification is skipped when the window is focused and the item is already on screen, in
//   quiet hours, or when its type is off. Bursts are coalesced into one summary; the Rust side
//   (src-tauri/src/notify.rs) also caps the rate per minute.
// - Clicking a notification focuses the window (Rust) and emits `century-notification-open`;
//   openTarget() here opens the item.
// - Unread: `unread.counts` / `unread.mark` (per-device read marks in the board database). A
//   conversation is marked read when it is on screen in a focused window; the "New messages"
//   divider stays where the unread posts started until you leave the conversation.
import { NOTIFY_TYPES, TIME, readNotifyPrefs, saveNotifyPrefs, inQuietHours } from "./notify-prefs.js";
import { attentionItems } from "./portfolio.js";
import { quietAgents } from "./night.js";
import { needsCount } from "./shell.js";
import { taskMuted, mutedMap } from "./unread.js";
import { createNamedMarks } from "./named-marks.js";
import { createGate, LEGACY_SPACES_MS, WATCH_LIMIT } from "./sync-watch.js";
import { mergeSpaceSummary } from "./space-admin.js";

export { NOTIFY_KEY, NOTIFY_TYPES, readNotifyPrefs, saveNotifyPrefs, inQuietHours, notificationsPanel } from "./notify-prefs.js";

/** The names that mean you in a post: "You" and your display name (same as the thread highlight). */
export function myNames(settings) {
  return [...new Set(["You", String(settings?.userName || "").trim()].filter(Boolean))];
}

/** Same rule as the Rust read marks and the thread highlight: `@Name`, outside code, case-sensitive. */
export function mentionsMe(body, names) {
  const list = (names || []).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!list.length) return false;
  const text = String(body || "").replace(/```[\s\S]*?```/g, " ").replace(/`[^`\n]*`/g, " ");
  const quote = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(^|[^\\w@])@(" + list.map(quote).join("|") + ")(?![\\w])").test(text);
}

const isMine = (name, names) => {
  const n = String(name || "").trim().replace(/^@/, "").toLowerCase();
  return Boolean(n) && names.some((x) => x.toLowerCase() === n);
};
/** A post by someone else: an agent, a proxy session, or a Space relay post from another device. */
export const byOther = (m) => Boolean(m?.sessionId) || !["You", "Century"].includes(m?.author);
const clip = (text, n = 140) => { const t = String(text || "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

/** Needs you items (approvals, questions to you, terminals waiting) keyed for de-duplication. */
export function needsEvents(data, th = false) {
  const T = (en, thai) => (th ? thai : en);
  const out = new Map();
  const quiet = quietAgents(data); // A night shift keeps its questions for the end.
  for (const item of attentionItems(data, false).owner) {
    if (quiet.has(item.session?.id)) continue;
    if (item.row.status === "sending") continue;
    const who = item.session?.name || item.project?.name || "Century";
    if (item.kind === "prompt") {
      // A request card: the notification opens it in its conversation (or Needs you).
      out.set(`needs:prompt:${item.row.id}`, {
        type: "needs", key: `needs:prompt:${item.row.id}`,
        ...(item.request?.spec.kind === "cards"
          ? { title: item.row.label, body: clip(item.request.spec.cards.map((c) => c.title).join(" · "), 160) }
          : item.request?.spec.kind === "run" ? { title: T(`${who} asks you to run a command`, `${who} ขอให้คุณรันคำสั่ง`), body: clip(item.row.label || "", 160) }
          : { title: T(`${who} needs your answer`, `${who} รอคำตอบจากคุณ`), body: clip(item.row.label || "", 160) }),
        target: item.task && item.request?.spec.kind !== "run" ? { type: "task", taskId: item.task.id, messageId: item.row.questionId || "" } : { type: "needs", kind: "prompt", id: item.row.id },
      });
      continue;
    }
    const title = item.kind === "approval" ? T("Approval requested", "มีคำขออนุญาต")
      : item.kind === "terminal" ? T("Terminal needs input", "เทอร์มินัลรอคำตอบ")
      : item.kind === "failed" || item.kind === "context" ? T("An agent stopped", "เอเจนต์หยุดทำงาน")
      : item.kind === "plan" ? (item.stage === "back" ? T("Quota is back", "โควตากลับมาแล้ว") : item.stage === "low" ? T("Quota is running out", "โควตาใกล้หมด") : T("Out of quota", "โควตาหมดแล้ว"))
      : item.kind === "swap" ? T("An agent is running out", "เอเจนต์ใกล้หมดโควตา") : item.kind === "held" ? T("An agent is at your stop line", "เอเจนต์ถึงเส้นหยุดที่ตั้งไว้") : item.kind === "back" ? T("An agent can work again", "เอเจนต์กลับมาทำงานได้แล้ว") : T("Question for you", "มีคำถามถึงคุณ");
    out.set(`needs:${item.kind}:${item.row.id}`, {
      type: "needs", key: `needs:${item.kind}:${item.row.id}`, title,
      body: item.kind === "plan" ? clip(item.row.label, 160) : `${who} · ${clip(item.row.label || "", 160)}`,
      target: { type: "needs", kind: item.kind, id: item.row.id },
    });
  }
  return out;
}

/**
 * Events between two snapshots (null `prev` = the first load, a baseline only): new Needs you
 * items, new posts by others that mention you, and (opt-in type) local agents leaving "working".
 */
export function detectEvents(prev, next, { names = ["You"], th = false, muted = {} } = {}) {
  if (!prev || !next) return [];
  const T = (en, thai) => (th ? thai : en);
  const events = [];
  const before = needsEvents(prev, th);
  for (const [key, ev] of needsEvents(next, th)) if (!before.has(key)) events.push(ev);
  const lastSeq = Math.max(0, ...(prev.messages || []).map((m) => Number(m.seq) || 0));
  const tasks = new Map((next.tasks || []).map((t) => [t.id, t]));
  const byId = new Map((next.messages || []).map((m) => [m.id, m]));
  const quiet = quietAgents(next); // At work in a night shift: nothing rings until it ends.
  for (const m of next.messages || []) {
    if (!(Number(m.seq) > lastSeq) || !byOther(m) || quiet.has(m.sessionId)) continue;
    // Blind user 2 #4: an answer to something you asked (an agent's "Done: ..." under the brief
    // you sent it) tells you, like a mention does.
    const parent = m.replyTo ? byId.get(m.replyTo) : null;
    if (parent && !parent.sessionId && isMine(parent.author, names) && !mentionsMe(m.body, names)) {
      events.push({
        type: "mention", key: "reply:" + m.id,
        title: T(`${m.author || "Someone"} replied to you`, `${m.author || "มีคน"} ตอบคุณ`),
        body: `${tasks.get(m.taskId)?.title || T("a conversation", "บทสนทนา")}: ${clip(m.body)}`,
        target: { type: "task", taskId: m.taskId, messageId: m.id },
      });
      continue;
    }
    if (!mentionsMe(m.body, names)) continue;
    const where = tasks.get(m.taskId)?.title || T("a conversation", "บทสนทนา");
    events.push({
      type: "mention", key: "mention:" + m.id,
      title: T(`${m.author || "Someone"} mentioned you`, `${m.author || "มีคน"} กล่าวถึงคุณ`),
      body: `${where}: ${clip(m.body)}`,
      target: { type: "task", taskId: m.taskId, messageId: m.id },
    });
  }
  const was = new Map((prev.sessions || []).map((x) => [x.id, x.status]));
  for (const x of next.sessions || []) {
    if (x.roomPeer || x.mode === "sample" || quiet.has(x.id) || was.get(x.id) !== "working") continue;
    if (x.taskId && taskMuted({ data: next }, x.taskId, muted)) continue; // muted channel
    if (!["ready", "review", "connected", "idle"].includes(x.status)) continue;
    events.push({
      type: "turn", key: `turn:${x.id}:${x.updatedAt || ""}`,
      title: T(`${x.name} finished a turn`, `${x.name} ทำงานรอบนี้เสร็จแล้ว`),
      body: tasks.get(x.taskId)?.title || x.provider || "",
      target: x.taskId && tasks.has(x.taskId) ? { type: "task", taskId: x.taskId } : { type: "session", id: x.id },
    });
  }
  return events;
}

/** Cards and issues newly assigned to you in one Space detail (null `prev` = baseline). */
export function assignedEvents(prev, next, { names = ["You"], th = false } = {}) {
  if (!prev || !next?.space) return [];
  const T = (en, thai) => (th ? thai : en);
  const space = next.space.name || "Space";
  const channel = (kind) => (next.channels || []).find((c) => c.kind === kind)?.id || "";
  const events = [];
  const scan = (rows, oldRows, kind) => {
    const old = new Map((oldRows || []).map((r) => [r.id, r.assignee]));
    for (const r of rows || []) {
      if (!isMine(r.assignee, names) || (old.has(r.id) && isMine(old.get(r.id), names))) continue;
      const issue = kind === "issues";
      events.push({
        type: "assigned", key: `assigned:${next.space.id}:${r.id}:${r.assignee}`,
        title: issue ? T("Issue assigned to you", "มี Issue มอบหมายให้คุณ") : T("Card assigned to you", "มีการ์ดมอบหมายให้คุณ"),
        body: `${space} · ${issue && r.number ? "#" + r.number + " " : ""}${clip(r.title, 120)}`,
        target: { type: "space", spaceId: next.space.id, channelId: channel(issue ? "issues" : "board"), ...(issue ? { issueId: r.id } : {}) },
      });
    }
  };
  scan(next.boardCards, prev.boardCards, "board");
  scan(next.issues, prev.issues, "issues");
  return events;
}

/** A sync that kept more files on this computer than before, per Space. */
export function conflictEvents(prev, next, { th = false, spaces = [] } = {}) {
  const T = (en, thai) => (th ? thai : en);
  const events = [];
  for (const [spaceId, n] of Object.entries(next || {})) {
    const count = Number(n) || 0;
    if (count <= (Number(prev?.[spaceId]) || 0)) continue;
    const name = spaces.find((s) => s.id === spaceId)?.name || "Space";
    events.push({
      type: "conflict", key: `conflict:${spaceId}:${count}:${Date.now()}`,
      title: T("Sync kept files changed here", "ซิงก์เก็บไฟล์ที่แก้บนเครื่องนี้ไว้"),
      body: T(`${count} ${count === 1 ? "file" : "files"} in ${name} need a look`, `${count} ไฟล์ใน ${name} ต้องตรวจสอบ`),
      target: { type: "space", spaceId, channelId: "", resources: true },
    });
  }
  return events;
}

/** Up to two events go out one by one; a larger burst becomes one summary that opens the first. */
export function coalesce(events, th = false) {
  if (events.length <= 2) return events.map((e) => ({ kind: e.type, title: e.title, body: e.body, target: e.target }));
  const T = (en, thai) => (th ? thai : en);
  const order = ["needs", "mention", "assigned", "conflict", "turn"];
  const sorted = [...events].sort((a, b) => order.indexOf(a.type) - order.indexOf(b.type));
  const count = (type) => events.filter((e) => e.type === type).length;
  const words = {
    needs: (n) => T(`${n} need you`, `รอคุณอยู่ ${n}`), mention: (n) => T(`${n} ${n === 1 ? "mention" : "mentions"}`, `กล่าวถึงคุณ ${n}`),
    assigned: (n) => T(`${n} assigned`, `มอบหมาย ${n}`), conflict: (n) => T(`${n} sync ${n === 1 ? "conflict" : "conflicts"}`, `ซิงก์ขัดกัน ${n}`),
    turn: (n) => T(`${n} finished ${n === 1 ? "turn" : "turns"}`, `ทำงานเสร็จ ${n} รอบ`),
  };
  const lead = sorted[0];
  return [{
    kind: lead.type,
    title: T(`${events.length} updates in Century`, `${events.length} รายการใหม่ใน Century`),
    body: order.filter((t) => count(t)).map((t) => words[t](count(t))).join(" · "),
    target: lead.type === "needs" ? { type: "needs" } : lead.target,
  }];
}

/** Whether `target` is what the window shows right now (then a focused window needs no notification). */
export function targetVisible(s, target, sheetOpen = true) {
  if (!target) return false;
  if (target.type === "task") return s.view === "desk" && s.taskId === target.taskId && sheetOpen;
  if (target.type === "needs") return s.view === "inbox";
  if (target.type === "session") return s.view === "sessions" && s.sessionId === target.id;
  if (target.type === "space") return s.view === "space" && s.activeSpaceId === target.spaceId &&
    (target.resources ? s.activeSpaceChannelKind === "resources" : s.activeSpaceChannelId === target.channelId);
  return false;
}

/**
 * Wires notifications into the app. `app` gives: state, invoke, paint, paintThread, announce,
 * refresh, openTask, openSession, navigate, openSpace, loadSpaceDetail, saveView.
 */
export function installNotify(app) {
  const { state } = app;
  const th = () => state.settings?.language === "th";
  const T = (en, thai) => (th() ? thai : en);
  const focused = () => typeof document !== "undefined" && document.hasFocus() && !document.hidden;
  const sheetOpen = () => Boolean(document.getElementById("sheet")?.open);
  let prev = null, prevConflicts = null, badgeSent = -1, busy = null, again = false, away = false, lastTask = "";
  const spaceSeen = new Map();
  const seen = new Set();
  let queue = [], flushTimer = null, firstQueued = 0;
  const named = createNamedMarks({ state, invoke: app.invoke, names: () => myNames(state.settings), focused, sheetOpen, paint: () => app.paint() });
  state.unread = state.unread || {};

  async function flush() {
    flushTimer = null;
    const batch = queue;
    queue = [];
    const prefs = readNotifyPrefs();
    if (!batch.length || inQuietHours(prefs)) return;
    for (const note of coalesce(batch, th())) {
      try { await app.invoke("desktop.notify", { ...note, sound: prefs.sound }); } catch {}
    }
  }

  function push(events) {
    const prefs = readNotifyPrefs();
    for (const ev of events) {
      if (seen.has(ev.key)) continue;
      seen.add(ev.key);
      if (seen.size > 600) seen.delete(seen.values().next().value);
      if (!prefs.types[ev.type]) continue;
      if (focused() && targetVisible(state, ev.target, sheetOpen())) continue;
      queue.push(ev);
    }
    if (!queue.length) return;
    // Coalesce a burst: wait 1.2 s after the latest event, at most 4 s after the first.
    const now = Date.now();
    if (!flushTimer) firstQueued = now;
    clearTimeout(flushTimer);
    flushTimer = setTimeout(flush, Math.max(0, Math.min(1200, firstQueued + 4000 - now)));
  }

  function syncBadge() {
    const n = readNotifyPrefs().badge ? needsCount(state) : 0;
    if (n === badgeSent) return;
    badgeSent = n;
    app.invoke("desktop.badge", { count: n }).catch(() => {});
  }

  function channelTasks() {
    const tasks = new Set((state.data.tasks || []).map((t) => t.id));
    return [...new Set((state.data.localSpaces?.channels || []).map((c) => c.localTaskId).filter((id) => id && tasks.has(id)))];
  }

  async function loadUnread() {
    const taskIds = channelTasks();
    let next = {};
    if (taskIds.length) {
      const res = await app.invoke("unread.counts", { names: myNames(state.settings), taskIds });
      next = res && typeof res.tasks === "object" && !Array.isArray(res.tasks) ? res.tasks : {};
    }
    const changed = JSON.stringify(next) !== JSON.stringify(state.unread);
    state.unread = next;
    return changed;
  }

  /** Marks the conversation on screen read, placing the divider where its unread posts start. */
  async function markVisible() {
    const taskId = state.view === "desk" && sheetOpen() ? state.taskId : "";
    if (taskId !== lastTask) { lastTask = taskId; if (state.unreadDivider?.taskId !== taskId) state.unreadDivider = null; }
    const row = state.unread[taskId];
    if (!taskId || !row || !(Number(row.unread) > 0) || !focused()) return false;
    if (!state.unreadDivider || state.unreadDivider.taskId !== taskId || away) state.unreadDivider = { taskId, afterSeq: row.readSeq };
    away = false;
    state.unread = { ...state.unread, [taskId]: { ...row, unread: 0, mentions: 0, readSeq: row.lastSeq, firstUnreadSeq: null } };
    app.invoke("unread.mark", { taskId, seq: row.lastSeq }).catch(() => {});
    return true;
  }

  async function run() {
    if (!state.loaded) return;
    const data = state.data;
    const ctx = { names: myNames(state.settings), th: th(), muted: mutedMap() };
    push(detectEvents(prev, data, ctx));
    prev = data;
    if (prevConflicts) push(conflictEvents(prevConflicts, state.spaceConflicts || {}, { ...ctx, spaces: state.spacesList || [] }));
    prevConflicts = { ...(state.spaceConflicts || {}) };
    if (state.spaceDetail?.space) checkSpace(state.spaceDetail);
    syncBadge();
    let repaint = false;
    try { repaint = await loadUnread(); } catch {}
    if (await markVisible()) repaint = true;
    if (await named.load()) repaint = true;
    if (repaint) { app.paint(); app.paintThread?.(); }
  }

  function checkSpace(detail) {
    const id = detail.space.id;
    const snap = { space: detail.space, channels: detail.channels, boardCards: detail.boardCards || [], issues: detail.issues || [] };
    push(assignedEvents(spaceSeen.get(id) || null, snap, { names: myNames(state.settings), th: th() }));
    spaceSeen.set(id, snap);
  }

  /** After every snapshot refresh (app.js refresh()). Serialised; a call while busy runs once more. */
  function afterRefresh() {
    if (busy) { again = true; return busy; }
    busy = (async () => {
      do { again = false; await run(); } while (again);
    })().finally(() => { busy = null; });
    return busy;
  }

  // W3 perf: a sidebar Space is read only when its revision moved in the sync engine (local
  // check, no relay request); with a relay without the sync route, every 5 minutes (was 90 s).
  // The open Space is read by the app's own Space poll while the window shows it.
  const spacesGate = createGate({ pick: (s) => s.rev, legacyMs: LEGACY_SPACES_MS });
  // One sweep at a time (W3 cleanup): reads up to the bridge timeout must not pile up.
  let pollSpacesBusy = false;
  async function pollSpaces() {
    if (pollSpacesBusy || !state.loaded || typeof app.invoke !== "function") return;
    pollSpacesBusy = true;
    try {
      const sync = app.syncWatch ? await app.syncWatch.current() : undefined;
      for (const sp of (state.spacesList || []).slice(0, WATCH_LIMIT)) {
        if (sp.id === state.activeSpaceId && !document.hidden && state.spaceDetail) continue;
        if (app.syncWatch && !spacesGate.due(sync, sp.id, sp.id)) continue;
        try {
          const detail = await app.invoke("desktop.spaceDetail", { spaceId: sp.id });
          spacesGate.mark(sync, sp.id, sp.id);
          if (detail?.space) checkSpace(detail);
          // Blind user 2 (#9): a sidebar Space's rail tile follows the same read (no extra request).
          const merged = mergeSpaceSummary(state.spacesList || [], detail);
          if (merged !== state.spacesList) { state.spacesList = merged; app.paint?.(); }
        } catch { spacesGate.fail(sp.id); }
      }
    } finally {
      pollSpacesBusy = false;
    }
  }

  async function openTarget(target = {}) {
    try {
      // A notification always lands on its own place: no Space page (Tools & secrets, Space
      // settings, a Space's Needs you) stays on from before.
      state.spaceSection = "";
      state.needsSpace = "";
      if (target.type === "task" && target.taskId) {
        const bind = (state.data.localSpaces?.channels || []).find((c) => c.localTaskId === target.taskId);
        // A Local card opens in Local, not under the Space that happened to be open.
        if (!bind && state.activeSpaceId) { state.activeSpaceId = ""; state.activeSpaceChannelId = ""; app.saveView?.(); }
        if (bind && state.activeSpaceId !== bind.spaceId) {
          state.activeSpaceId = bind.spaceId;
          state.spaceDetail = null;
          app.saveView?.();
          await app.loadSpaceDetail(bind.spaceId, { selectChannel: bind.channelId }).catch(() => {});
        } else if (bind) state.activeSpaceChannelId = bind.channelId;
        app.openTask(target.taskId, target.messageId || "");
      } else if (target.type === "needs") {
        state.activeSpaceId = "";
        state.activeSpaceChannelId = "";
        state.needsTab = "you";
        if (target.id) state.needsSel = target.kind + ":" + target.id;
        app.navigate("inbox", { inboxGlobal: true });
      } else if (target.type === "session" && target.id) {
        state.activeSpaceId = "";
        state.activeSpaceChannelId = "";
        app.openSession(target.id);
      } else if (target.type === "space" && target.spaceId) {
        if (target.issueId) { state.issueSel = target.issueId; state.issueOpen = true; }
        if (state.activeSpaceId !== target.spaceId) await app.openSpace(target.spaceId);
        const channels = state.spaceDetail?.channels || [];
        const ch = target.resources ? channels.find((c) => c.kind === "resources")?.id : target.channelId;
        if (ch) await app.loadSpaceDetail(target.spaceId, { selectChannel: ch }).catch(() => {});
      }
    } catch (error) {
      app.announce?.(String(error?.message || error), true);
    }
  }

  // Settings > Notifications controls (capture: app.js only sees its own actions).
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.("[data-act]");
    const act = b?.dataset.act;
    if (!act || !act.startsWith("notify-")) return;
    e.stopPropagation();
    const p = readNotifyPrefs();
    if (act === "notify-type" && NOTIFY_TYPES.some((x) => x.id === b.dataset.id)) {
      saveNotifyPrefs({ types: { [b.dataset.id]: !p.types[b.dataset.id] } });
    } else if (act === "notify-sound") saveNotifyPrefs({ sound: !p.sound });
    else if (act === "notify-badge") { saveNotifyPrefs({ badge: !p.badge }); syncBadge(); }
    else if (act === "notify-quiet") saveNotifyPrefs({ quiet: { on: !p.quiet.on } });
    else if (act === "notify-test") {
      // macOS shows no banner for the app in front, so give the user time to switch away.
      app.announce(T("Sending a test notification in 5 seconds…", "จะส่งการแจ้งเตือนทดสอบในอีก 5 วินาที…"));
      await new Promise((resolve) => setTimeout(resolve, 5000));
      try {
        const res = await app.invoke("desktop.notify", {
          kind: "test", title: T("Notifications are on", "การแจ้งเตือนเปิดอยู่"),
          body: T("This is how Century tells you when agents need you.", "Century จะแจ้งแบบนี้เมื่อเอเจนต์รอให้คุณตอบหรืออนุญาต"),
          sound: p.sound, target: { type: "needs" },
        });
        app.announce(res?.limited ? T("Too many notifications this minute. Try again shortly.", "แจ้งเตือนบ่อยเกินไปในนาทีนี้ ลองใหม่อีกครั้ง")
          : T("Test notification sent.", "ส่งการแจ้งเตือนทดสอบแล้ว"));
      } catch (error) {
        app.announce(String(error?.message || error), true);
      }
      return;
    } else return;
    app.paint();
    document.querySelector(`#page [data-act="${CSS.escape(act)}"]${b.dataset.id ? `[data-id="${CSS.escape(b.dataset.id)}"]` : ""}`)?.focus();
  }, true);
  document.addEventListener("change", (e) => {
    const key = e.target.dataset?.change;
    if (key !== "notify-quiet-from" && key !== "notify-quiet-to") return;
    e.stopPropagation();
    if (TIME.test(e.target.value)) saveNotifyPrefs({ quiet: { [key === "notify-quiet-from" ? "from" : "to"]: e.target.value } });
  }, true);

  // Away: the next unread posts get a fresh divider. Back: mark what is on screen read.
  addEventListener("blur", () => { away = true; });
  addEventListener("focus", () => { afterRefresh(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden) away = true; });
  // The app pauses its refresh while hidden; keep checking so notifications still arrive.
  setInterval(() => { if (document.hidden && state.loaded) app.refresh().catch(() => {}); }, 15_000);
  setInterval(() => { pollSpaces(); }, app.syncWatch ? 15_000 : 90_000);
  window.__TAURI__?.event?.listen?.("century-notification-open", (e) => openTarget(e?.payload || {}))?.catch?.(() => {});

  return { afterRefresh, openTarget, syncBadge, sight: named.sight };
}
