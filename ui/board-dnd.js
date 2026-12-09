// R5 board: pure state for moving cards between columns (no DOM, no invoke). Unit tested in
// tests/board-dnd.mjs. The board controller in board.js drives it from pointer and keyboard input.
//
// In-column order is not stored by the backend yet (docs/team/2026-12-09-loki-board-order-spec.md),
// so a move only changes the stage. Both task.move (Local) and desktop.spaceBoardUpdate (Space) bump
// updated_at, and both boards list newest first, so a moved card lands at the top of its new column
// (on Local, after the cards that need you, which stay pinned first).

/** One label set for both boards. Local and Space both store open / in_progress / review / done
 *  (the prototype's "todo" is the same column as "open"); custom Local stages keep their label. */
export const STAGE_LABELS = { open: "Open", todo: "Open", in_progress: "In progress", review: "In review", done: "Done" };

export function stageLabel(stage, fallback = "") {
  return Object.hasOwn(STAGE_LABELS, stage) ? STAGE_LABELS[stage] : fallback || String(stage ?? "");
}

/** Pointer travel (px) before a press becomes a drag; below it the press stays a click. */
export const DRAG_THRESHOLD = 5;

export function passedThreshold(start, point, threshold = DRAG_THRESHOLD) {
  return Math.hypot(point.x - start.x, point.y - start.y) >= threshold;
}

/** The column a drop over `overStage` would move to, or "" when the drop does nothing
 *  (outside a column, or back on the card's own column: no in-column reordering). */
export function dropStage(fromStage, overStage, stages) {
  if (!overStage || overStage === fromStage) return "";
  return stages.some((row) => row.stage === overStage) ? overStage : "";
}

/** Where the moved card will appear in the target column (index among that column's cards), so
 *  the drop line shows the real landing spot. `column` is the target column's cards in display order;
 *  `pinned(card)` marks cards kept at the top (Local: needs you). */
export function landingIndex(column, card, pinned = () => false) {
  if (pinned(card)) return 0;
  let index = 0;
  while (index < column.length && pinned(column[index])) index++;
  return index;
}

/** Previous (-1) or next (+1) stage for Alt+Left / Alt+Right; "" at either end. */
export function adjacentStage(stages, stage, direction) {
  const at = stages.findIndex((row) => row.stage === stage);
  if (at < 0) return "";
  return stages[at + direction]?.stage || "";
}

/** Stage picked with a digit key in the Move to… menu (1 = first column); "" if out of range. */
export function stageForKey(stages, key) {
  if (!/^[1-9]$/.test(String(key))) return "";
  return stages[Number(key) - 1]?.stage || "";
}

/**
 * Move lifecycle shared by drag, keyboard and the menu:
 *   idle -> updating (one move at a time; other drags are blocked) -> moved (undo available) | failed (snap back).
 * `marks` says how each card is drawn: "updating", "just-moved" or "move-failed".
 */
export function createMoves() {
  const m = { pending: null, last: null, marks: new Map() };
  return {
    get busy() { return Boolean(m.pending); },
    get pending() { return m.pending; },
    get last() { return m.last; },
    mark(id) { return m.marks.get(id) || ""; },
    /** Start a move. Returns the move, or null when busy, unknown, or the stage would not change. */
    begin(move) {
      const { id, from, to } = move || {};
      if (m.pending || !id || !to || from === to) return null;
      m.pending = { scope: "", title: "", undo: false, ...move };
      m.marks.set(id, "updating");
      return m.pending;
    },
    /** The backend accepted the move. Keeps it for undo (an undo itself is not undoable). */
    succeed() {
      const done = m.pending;
      if (!done) return null;
      m.pending = null;
      m.marks.set(done.id, "just-moved");
      m.last = done.undo ? null : done;
      return done;
    },
    /** The backend refused or did not answer: the card goes back where it was. */
    fail() {
      const failed = m.pending;
      if (!failed) return null;
      m.pending = null;
      m.marks.set(failed.id, "move-failed");
      return failed;
    },
    /** The move to undo (the reverse of the last successful one), consumed once. */
    takeUndo() {
      const last = m.last;
      if (!last || m.pending) return null;
      m.last = null;
      return { kind: last.kind, id: last.id, from: last.to, to: last.from, scope: last.scope, title: last.title, undo: true };
    },
    clearMark(id, only = "") {
      if (!only || m.marks.get(id) === only) m.marks.delete(id);
    },
    /** Forget the undo when the board it belongs to is gone (other project or Space). */
    forget(scope) {
      if (m.last && m.last.scope !== scope) m.last = null;
    },
  };
}

/** Apply an optimistic stage change to a card list (returns a new list; the card gets a fresh
 *  updatedAt so it sorts first, as it will after the backend bumps updated_at). */
export function withStage(cards, id, stage, now = Date.now()) {
  return cards.map((card) => (card.id === id ? { ...card, stage, updatedAt: now } : card));
}
