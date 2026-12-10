// W2 unread state: per-channel unread and @mention counts (from the Rust read marks,
// `unread.counts`), the "New messages" divider in a conversation, and the Space rail mark.
// Pure helpers over the app state; ui/notify.js loads the counts and marks conversations read.
import { esc } from "./visuals.js";
import { localStore } from "./notify-prefs.js";

// Channel mute (w2-channels, ui/channels.js isChannelMuted): read from the same per-device key
// so this works whether or not that module is present. A muted channel shows no unread
// highlight or count and sends no notifications, but an @mention of you still does (Slack-like).
export const MUTE_KEY = "century-muted-channels";
export function mutedMap(storage) {
  try { const map = JSON.parse((storage || localStore())?.getItem(MUTE_KEY) || "{}"); return map && typeof map === "object" ? map : {}; } catch { return {}; }
}
/** True when this device muted the Space channel bound to local task `taskId`. */
export function taskMuted(s, taskId, map = mutedMap()) {
  const c = (s.data?.localSpaces?.channels || []).find((x) => x.localTaskId === taskId);
  return Boolean(c && map[c.spaceId + ":" + c.channelId]);
}

/** Unread entry for a local task: `{unread, mentions, readSeq, lastSeq, firstUnreadSeq}` or null. */
export function taskUnread(s, taskId) {
  const row = taskId ? s.unread?.[taskId] : null;
  return row && Number(row.unread) > 0 ? row : null;
}

/** Unread for one Space channel (through this device's local binding), or null. */
export function channelUnread(s, detail, channelId) {
  const binding = (detail?.localChannels || []).find((c) => c.channelId === channelId);
  return binding ? taskUnread(s, binding.localTaskId) : null;
}

/** Totals for one Space, from the snapshot's local channel bindings (every Space, not just the open one). */
export function spaceUnread(s, spaceId) {
  let unread = 0, mentions = 0;
  const muted = mutedMap();
  for (const c of s.data?.localSpaces?.channels || []) {
    if (c.spaceId !== spaceId) continue;
    const row = taskUnread(s, c.localTaskId);
    if (!row) continue;
    if (!muted[c.spaceId + ":" + c.channelId]) unread += Number(row.unread) || 0;
    mentions += Number(row.mentions) || 0;
  }
  return { unread, mentions };
}

/** Sidebar row options for a joined chat channel with unread posts (merged into sideRow's options). */
export function unreadRow(s, row, th, muted = false) {
  if (!row) return {};
  const n = Number(row.unread) || 0, m = Number(row.mentions) || 0;
  if (muted) {
    if (!m) return {};
    return { badge: "@" + (m > 99 ? "99+" : m), unreadLabel: th ? `กล่าวถึงคุณ ${m}` : `${m} ${m === 1 ? "mention" : "mentions"}` };
  }
  const label = th
    ? `ยังไม่ได้อ่าน ${n} ข้อความ${m ? ` · กล่าวถึงคุณ ${m}` : ""}`
    : `${n} unread${m ? ` · ${m} ${m === 1 ? "mention" : "mentions"}` : ""}`;
  return { unread: true, ...(m ? { badge: "@" + (m > 99 ? "99+" : m) } : { count: n > 99 ? "99+" : n }), unreadLabel: label };
}

/** The Space rail mark: a number for mentions, a dot for other unread posts. */
export function railMark(s, spaceId, th) {
  const { unread, mentions } = spaceUnread(s, spaceId);
  if (mentions) {
    const label = th ? `กล่าวถึงคุณ ${mentions}` : `${mentions} ${mentions === 1 ? "mention" : "mentions"}`;
    return { html: `<span class="server-mention" aria-hidden="true">${esc(mentions > 9 ? "9+" : mentions)}</span>`, label };
  }
  if (unread) return { html: '<span class="server-unread" aria-hidden="true"></span>', label: th ? "มีข้อความใหม่" : "New messages" };
  return { html: "", label: "" };
}

/**
 * The "New messages" divider for a conversation: returns a function that, called for each
 * message in order, gives the divider before the first post (by someone else) after the read
 * mark captured when the conversation was opened (`s.unreadDivider`), and "" otherwise.
 */
export function newDivider(s, t) {
  const mark = s.unreadDivider;
  if (!mark || mark.taskId !== t.id) return () => "";
  let placed = false;
  const th = s.settings?.language === "th";
  const text = th ? "ข้อความใหม่" : "New messages";
  return (message) => {
    const other = Boolean(message.sessionId) || !["You", "Century"].includes(message.author);
    if (placed || !other || !(Number(message.seq) > Number(mark.afterSeq))) return "";
    placed = true;
    return `<div class="chat-new" role="separator" aria-label="${esc(text)}"><span>${esc(text)}</span></div>`;
  };
}
