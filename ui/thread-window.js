// W3 perf: a conversation loads its newest page of posts; older pages load on request.
// Pure helpers for app.js loadThread (tested in tests/conversation.mjs).
export const THREAD_PAGE = 200;

/** The newest `limit` rows of a thread (oldest first) and whether older rows exist. */
export function threadPage(rows, limit) {
  const list = Array.isArray(rows) ? rows : [];
  const more = Number.isFinite(limit) && list.length > limit;
  return { thread: more ? list.slice(-limit) : list, more };
}

/** A window size (whole pages) that reaches post `id` in the full thread `rows`, never smaller than `limit`. */
export function windowFor(rows, id, limit, page = THREAD_PAGE) {
  const at = rows.findIndex((m) => m.id === id);
  if (at < 0) return limit;
  return Math.max(limit, Math.ceil((rows.length - at + 20) / page) * page);
}
