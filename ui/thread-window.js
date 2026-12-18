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

/**
 * Applies a `task.thread` reply to the rows already loaded. With `known` (post id -> hash from
 * the last reply) the backend sends {ids, rows, hashes}: the whole window's ids in order and
 * only the rows that are new or changed (an edit, a delete, a delivery count, a turn chip).
 * Unchanged rows keep their objects. A plain array (a backend without deltas) replaces all.
 * Returns {rows, hashes}, or null when the reply names a row this window does not have (the
 * caller then reads the thread in full).
 */
export function mergeThread(previous, reply) {
  if (Array.isArray(reply)) return { rows: reply, hashes: null };
  if (!reply || !Array.isArray(reply.ids) || !Array.isArray(reply.rows)) return null;
  const fresh = new Map(reply.rows.map((m) => [m.id, m]));
  const old = new Map((previous?.rows || []).map((m) => [m.id, m]));
  const oldHashes = previous?.hashes || {};
  const rows = [], hashes = {};
  for (const id of reply.ids) {
    const row = fresh.get(id) || old.get(id);
    const hash = reply.hashes?.[id] ?? oldHashes[id];
    if (!row || hash === undefined) return null;
    rows.push(row);
    hashes[id] = hash;
  }
  return { rows, hashes };
}
