// W3 perf: relay reads gated by the local sync state.
//
// The Rust sync engine (src-tauri/src/space_sync.rs) makes the only periodic relay call: one
// "what changed" call per tick for every Space. `desktop.spaceSyncState` answers locally (no
// network) with a version per Space, so the UI reads a Space detail, its message meta or its
// members only when that Space moved. With a relay deployed before W3 (mode "legacy") the UI
// falls back to the old reads, at gentler rates.
//
// The window also tells the engine how fast to tick (`desktop.spaceActivity`): active while
// the user types or clicks, visible, or hidden.

/** How often the UI compares the local numbers (IPC only, no relay request). */
export const LOCAL_CHECK_MS = 2_500;
/** Legacy relay: Space detail of the open Space (was 10 s). */
export const LEGACY_DETAIL_MS = 20_000;
/** Legacy relay: message meta of the open channel (was 12 s). */
export const LEGACY_META_MS = 30_000;
/** Legacy relay: members drawer (was 30 s). */
export const LEGACY_MEMBERS_MS = 60_000;
/** Legacy relay: notification check of the sidebar Spaces (was 90 s). */
export const LEGACY_SPACES_MS = 300_000;
/** Even when nothing moved, read again this often (a missed change heals). */
export const SAFETY_MS = 10 * 60_000;
/** Re-send "active" at most this often while the user keeps working. */
export const ACTIVE_REPORT_MS = 30_000;
/** Sidebar Spaces the engine watches besides the open one (notifications). */
export const WATCH_LIMIT = 6;

/** The value a reader compares for one Space (`pick` chooses which numbers matter). */
export function signature(sync, spaceId, pick = (s) => s.version) {
  if (!sync || sync.mode !== "changes") return undefined;
  const entry = sync.spaces?.[spaceId];
  return entry ? String(pick(entry)) : undefined;
}

/**
 * Whether a relay read is due. `seen` is the signature at the last read, `lastAt` its time.
 * Changes mode: when the signature moved, or after SAFETY_MS. Otherwise: every `legacyMs`.
 */
export function readDue({ sync, spaceId, pick, seen, lastAt = 0, now = Date.now(), legacyMs, safetyMs = SAFETY_MS }) {
  const sig = signature(sync, spaceId, pick);
  if (sig === undefined) return now - lastAt >= legacyMs;
  if (seen === undefined || sig !== seen) return true;
  return now - lastAt >= safetyMs;
}

/** One gate per reader: `due(key, spaceId)` then `mark(key, spaceId)` after a good read. */
export function createGate({ pick, legacyMs, safetyMs = SAFETY_MS }) {
  const seen = new Map();
  return {
    due(sync, key, spaceId, now = Date.now()) {
      const last = seen.get(key);
      if (last?.blockedUntil > now) return false;
      return readDue({ sync, spaceId, pick, seen: last?.sig, lastAt: last?.at || 0, now, legacyMs, safetyMs });
    },
    mark(sync, key, spaceId, now = Date.now()) {
      seen.set(key, { sig: signature(sync, spaceId, pick), at: now, blockedUntil: 0 });
    },
    /** A failed read waits `legacyMs` before the next try (never a retry storm). */
    fail(key, now = Date.now()) {
      const last = seen.get(key) || { sig: undefined, at: 0 };
      seen.set(key, { ...last, blockedUntil: now + legacyMs });
    },
    forget(key) { seen.delete(key); },
  };
}

/** Which window state to report. */
export function activityOf({ hidden, focused, lastInputAt, now = Date.now() }) {
  if (hidden) return "hidden";
  return focused && now - lastInputAt < 90_000 ? "active" : "visible";
}

/** Open Space first, then the sidebar list, at most 1 + WATCH_LIMIT ids. */
export function watchList(activeSpaceId, spaces = [], discovered = []) {
  const ids = [];
  const add = sp => ids.push(sp.relayId ? { spaceId: sp.id, relayId: sp.relayId } : sp.id);
  if (activeSpaceId) add(spaces.find(sp => sp.id === activeSpaceId) || { id: activeSpaceId });
  for (const sp of [...discovered, ...spaces].slice(0, WATCH_LIMIT)) {
    if (sp?.id && (sp.id !== activeSpaceId || sp.discovered)) add(sp);
  }
  return ids;
}

/**
 * Wires the window to the engine. `current()` gives the latest local sync state (cached for
 * half a check period, so several readers share one IPC call).
 */
export function createSyncWatch({ invoke, canInvoke = () => true, watch = () => [], doc = globalThis.document, win = globalThis }) {
  let cached = null, cachedAt = 0, inflight = null;
  let lastInputAt = 0, lastReport = "", lastReportAt = 0, lastWatch = "";

  async function current(now = Date.now()) {
    if (!canInvoke()) return null;
    if (cached && now - cachedAt < LOCAL_CHECK_MS / 2) return cached;
    if (inflight) return inflight;
    inflight = invoke("desktop.spaceSyncState")
      .then((res) => { cached = res && typeof res === "object" ? res : null; cachedAt = Date.now(); return cached; })
      .catch(() => cached)
      .finally(() => { inflight = null; });
    return inflight;
  }

  function report(force = false) {
    if (!canInvoke() || !doc) return;
    const now = Date.now();
    const state = activityOf({ hidden: doc.hidden, focused: doc.hasFocus?.() ?? true, lastInputAt, now });
    const ids = watch();
    const key = JSON.stringify(ids);
    const stale = state === "active" && now - lastReportAt >= ACTIVE_REPORT_MS;
    if (!force && state === lastReport && key === lastWatch && !stale) return;
    lastReport = state;
    lastWatch = key;
    lastReportAt = now;
    invoke("desktop.spaceActivity", { state, watch: ids }).catch(() => {});
  }

  function install() {
    if (!doc || !win?.addEventListener) return;
    const touched = () => { lastInputAt = Date.now(); report(); };
    doc.addEventListener("visibilitychange", () => report());
    win.addEventListener("focus", () => report());
    win.addEventListener("blur", () => report());
    doc.addEventListener("pointerdown", touched, true);
    doc.addEventListener("keydown", touched, true);
    doc.addEventListener("wheel", touched, { capture: true, passive: true });
    report(true);
  }

  return { current, report, install, get cached() { return cached; } };
}
