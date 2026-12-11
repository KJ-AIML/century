// Blind user 2 #13: the open conversation follows new posts like a chat app.
//
// - Opening a conversation (a Space #channel or a local card) lands at its newest posts, or at
//   the "New messages" divider when it has one, never at the top of its history. A jump to one
//   post (search, a notification, Go to message) keeps its own target.
// - A new post while you read at (or near) the bottom scrolls into view.
// - A new post while you read further up keeps your place and shows the "New messages" button
//   (data-act="chat-jump" in views.js); it scrolls to the newest post and hides. Scrolling down
//   to the bottom yourself hides it too.
//
// The scroller is the conversation's `.sheet-scroll`; app.js calls `after()` once the thread is
// painted (also after the whole sheet is repainted, whose scroll restore would undo a follow).

/** Distance from the bottom (px) that still counts as reading the newest posts. */
export const NEAR_PX = 96;

export function nearBottom(el, slack = NEAR_PX) {
  return el.scrollHeight - el.clientHeight - el.scrollTop <= slack;
}

/**
 * What to do after a paint. `memory` is this window's follow state for the conversation on
 * screen ({taskId, lastId, near, pinned, unseen}; near = within NEAR_PX of the bottom, pinned =
 * at the very bottom); `now` describes the paint ({taskId, lastId, loaded,
 * jumping}). Returns {action, memory}: action is "none" | "land" | "bottom" | "show" | "keep".
 */
export function followDecision(memory, now) {
  const m = { taskId: "", lastId: "", near: true, pinned: true, unseen: false, ...memory };
  if (!now.taskId) return { action: "none", memory: { taskId: "", lastId: "", near: true, pinned: true, unseen: false } };
  if (!now.loaded) return { action: "none", memory: m };
  if (m.taskId !== now.taskId) {
    // A jump to one post owns the scroll; the scroll it makes tells us where it left you.
    const at = !now.jumping;
    const next = { taskId: now.taskId, lastId: now.lastId, near: at, pinned: at, unseen: false };
    return { action: at ? "land" : "none", memory: next };
  }
  if (now.lastId && now.lastId !== m.lastId) {
    const next = { ...m, lastId: now.lastId };
    if (m.near) return { action: "bottom", memory: { ...next, pinned: true, unseen: false } };
    return { action: "show", memory: { ...next, unseen: true } };
  }
  // Nothing new: stay at the very bottom when you were there (a repaint of the whole sheet
  // restores the old offset, and a delivery line or typing line can grow the end), else keep.
  return { action: m.pinned ? "bottom" : "keep", memory: m };
}

/** The follow controller for the app window. */
export function createChatFollow({ state, doc = document, pending = () => "" }) {
  let memory = { taskId: "", lastId: "", near: true, pinned: true, unseen: false };
  const scroller = () => doc.getElementById("thread")?.closest(".sheet-scroll") || null;
  const button = () => doc.querySelector("#sheet .chat-jump");
  const toBottom = (el) => { el.scrollTop = el.scrollHeight; };
  function showButton() {
    const b = button();
    if (b) b.hidden = !(memory.unseen && memory.taskId === state.taskId);
  }
  function after() {
    const el = scroller();
    const thread = doc.getElementById("thread");
    const shown = Boolean(el && thread && !thread.closest("[hidden]"));
    const posts = thread ? thread.querySelectorAll("[data-message]") : [];
    const lastId = posts.length ? posts[posts.length - 1].dataset.message || "" : "";
    const { action, memory: next } = followDecision(memory, {
      taskId: shown ? state.taskId || "" : "",
      lastId,
      loaded: shown && state.threadFor === state.taskId,
      jumping: Boolean(pending()),
    });
    memory = next;
    if (action === "land") {
      const divider = thread.querySelector(".chat-new");
      if (divider) {
        el.scrollTop += divider.getBoundingClientRect().top - el.getBoundingClientRect().top - 8;
        memory.near = nearBottom(el);
        memory.pinned = nearBottom(el, 4);
      } else toBottom(el);
    } else if (action === "bottom") toBottom(el);
    showButton();
    return action;
  }
  /** Scroll events (captured on the document): track whether you read at the bottom. */
  function onScroll(e) {
    const el = e.target;
    if (!el?.classList?.contains("sheet-scroll") || el !== scroller()) return;
    memory.near = nearBottom(el);
    memory.pinned = nearBottom(el, 4);
    if (memory.near && memory.unseen) { memory.unseen = false; showButton(); }
  }
  /** The "New messages" button: to the newest post, then hide. */
  function jump() {
    const el = scroller();
    if (el) toBottom(el);
    memory.near = memory.pinned = true;
    memory.unseen = false;
    showButton();
    const posts = doc.querySelectorAll("#thread [data-message]");
    posts[posts.length - 1]?.focus({ preventScroll: true });
  }
  return { after, onScroll, jump, get memory() { return { ...memory }; } };
}
