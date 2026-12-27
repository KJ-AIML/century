// Where you were named on a Local card and have not seen it: "@1" on the card on the board, on its
// sidebar row and on its project. Space channels have their own counts (unread.js).
//
// `s.named` is the answer of `unread.named` (src-tauri/src/store/named_posts.rs):
// {taskId: {workspaceId, mentions, ids}}, oldest post first. A mark clears only when the naming
// post itself was on screen, in a focused window; opening the card at its newest posts is not
// enough. The marks open the card at the oldest of those posts.
import { esc } from "./visuals.js";
import { chatTh } from "./chat-th.js";

/** Posts reported in one `unread.namedSeen` (the store's limit). */
const SEEN_MAX = 50;

export const namedLabel = (n) => (chatTh() ? `กล่าวถึงคุณ ${n}` : `${n} ${n === 1 ? "mention" : "mentions"}`);
const sign = (n) => "@" + (n > 99 ? "99+" : n);

/** `{workspaceId, mentions, ids}` of a card, or null. */
export function namedHere(s, taskId) {
  const row = taskId ? s?.named?.[taskId] : null;
  return row && Number(row.mentions) > 0 ? row : null;
}

const badge = (n) => ({
  meta: n ? `<span class="sb-badge nav-count is-named" title="${esc(namedLabel(n))}" aria-hidden="true">${sign(n)}</span>` : "",
  after: n ? `<span class="sr-only"> · ${esc(namedLabel(n))}</span>` : "",
});
/** Options for a card's sidebar row (sideRow): the mark, its words, and the post to open at. */
export function namedRow(s, taskId) {
  const row = namedHere(s, taskId);
  return row ? { ...badge(Number(row.mentions)), attrs: row.ids?.[0] ? `data-at="${esc(row.ids[0])}"` : "" } : {};
}
/** `{meta, after}` for one or several projects. */
export function namedProject(s, projectIds) {
  const rows = Object.values(s?.named || {}).filter((row) => projectIds.includes(row?.workspaceId));
  return badge(rows.reduce((n, row) => n + (Number(row.mentions) || 0), 0));
}
/** The mark on a board card: a button that opens the card at the post. */
export function namedChip(s, taskId) {
  const row = namedHere(s, taskId);
  if (!row) return "";
  const n = Number(row.mentions), words = esc(namedLabel(n));
  return `<button type="button" class="named-chip" data-act="task" data-id="${esc(taskId)}" data-at="${esc(row.ids?.[0] || "")}" title="${words}" aria-label="${words}">${sign(n)}</button>`;
}

/** Whether a post was really on screen: at least half of it, or half the view when it is taller. */
export function postInView(post, view) {
  const height = post.bottom - post.top, room = view.bottom - view.top;
  if (!(height > 0) || !(room > 0)) return false;
  return Math.min(post.bottom, view.bottom) - Math.max(post.top, view.top) >= Math.min(height, room) / 2;
}

/** The naming posts of the open card that are on screen right now. */
function onScreen(ids, doc) {
  const thread = doc.getElementById("thread"), view = thread?.closest(".sheet-scroll");
  // Another dialog over the conversation (a file, the search, an image) hides it.
  if (!view || thread.closest("[hidden]") || [...doc.querySelectorAll("dialog[open]")].some((d) => d.id !== "sheet")) return [];
  const frame = view.getBoundingClientRect();
  const window_ = { top: Math.max(frame.top, 0), bottom: Math.min(frame.bottom, doc.documentElement.clientHeight) };
  return ids.filter((id) => {
    const post = thread.querySelector(`[data-message="${CSS.escape(id)}"]`);
    return post && !post.closest("details:not([open])") && postInView(post.getBoundingClientRect(), window_);
  });
}

/** Loads the marks after every refresh and clears those whose post you see. */
export function createNamedMarks({ state, invoke, names, focused, sheetOpen, paint, doc = globalThis.document, look = onScreen }) {
  state.named = state.named || {};
  /** Posts reported as seen: an answer that was already on its way must not bring them back. */
  const done = new Set();
  let timer = null;

  function without(tasks) {
    const out = {};
    for (const [taskId, row] of Object.entries(tasks)) {
      const ids = (Array.isArray(row?.ids) ? row.ids : []).filter((id) => !done.has(id));
      const mentions = (Number(row?.mentions) || 0) - ((row?.ids?.length || 0) - ids.length);
      if (mentions > 0) out[taskId] = { ...row, ids, mentions };
    }
    return out;
  }

  /** True when a mark changed. */
  async function load() {
    let res;
    try { res = await invoke("unread.named", { names: names() }); } catch { return false; }
    const tasks = res && typeof res.tasks === "object" && !Array.isArray(res.tasks) ? res.tasks || {} : {};
    const next = without(tasks);
    const changed = JSON.stringify(next) !== JSON.stringify(state.named);
    state.named = next;
    return see() || changed;
  }

  function see() {
    const taskId = state.view === "desk" && state.threadFor === state.taskId && sheetOpen() ? state.taskId : "";
    const row = namedHere(state, taskId);
    if (!row || !focused()) return false;
    const ids = look(row.ids || [], doc).slice(0, SEEN_MAX);
    if (!ids.length) return false;
    ids.forEach((id) => done.add(id));
    state.named = without(state.named);
    invoke("unread.namedSeen", { taskId, messageIds: ids }).catch(() => ids.forEach((id) => done.delete(id)));
    return true;
  }

  /** After a paint or a scroll: look once the conversation has settled. */
  function sight() {
    clearTimeout(timer);
    timer = setTimeout(() => { if (see()) paint(); }, 250);
  }
  doc?.addEventListener?.("scroll", (e) => { if (e.target?.classList?.contains("sheet-scroll")) sight(); }, true);
  doc?.addEventListener?.("toggle", (e) => { if (e.target?.closest?.("#thread")) sight(); }, true);
  doc?.addEventListener?.("close", sight, true);
  return { load, see, sight };
}
