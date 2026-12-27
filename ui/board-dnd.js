// R5 board: pure state for moving cards (no DOM, no invoke). Unit tested in tests/board-dnd.mjs.
// The board controller in board.js drives it from pointer and keyboard input.
//
// Card order inside a column is stored by the backend as a `rank` (highest first; see
// src-tauri/src/store/board_order.rs and docs/team/2026-12-10-loki-board-order.md). A move carries
// `before`: absent = top of the new column (a stage change lands on top, as before), a card id =
// directly above that card, null = end of the column. Boards without ranks (a Space on an older
// relay) keep the old behaviour: newest first, moves between columns only.

import { T } from "./chat-th.js";

/** One label set for both boards. Local and Space both store open / in_progress / review / done
 *  (the prototype's "todo" is the same column as "open"); custom Local stages keep their label. */
export const STAGE_LABELS = { open: "Open", todo: "Open", in_progress: "In progress", review: "In review", done: "Done" };
const STAGE_LABELS_TH = { open: "รอทำ", todo: "รอทำ", in_progress: "กำลังทำ", review: "รอตรวจ", done: "เสร็จแล้ว" };

export function stageLabel(stage, fallback = "") {
  return Object.hasOwn(STAGE_LABELS, stage) ? T(STAGE_LABELS[stage], STAGE_LABELS_TH[stage]) : fallback || String(stage ?? "");
}

/** Pointer travel (px) before a press becomes a drag; below it the press stays a click. */
export const DRAG_THRESHOLD = 5;

export function passedThreshold(start, point, threshold = DRAG_THRESHOLD) {
  return Math.hypot(point.x - start.x, point.y - start.y) >= threshold;
}

/** The column a drop over `overStage` would move to, or "" when the drop does nothing (outside a
 *  column, or back on the card's own column when the board cannot store an in-column order). */
export function dropStage(fromStage, overStage, stages, reorder = false) {
  if (!overStage || (overStage === fromStage && !reorder)) return "";
  return stages.some((row) => row.stage === overStage) ? overStage : "";
}

/** True when every card carries a stored rank, so in-column order can be saved. */
export function hasOrder(cards) {
  return cards.length > 0 && cards.every((card) => typeof card.rank === "number" && Number.isFinite(card.rank));
}

/** Board order: highest rank first; cards without a rank fall back to newest first. Returns a new list. */
export function boardOrder(cards) {
  return [...cards].sort((a, b) => {
    const ra = typeof a.rank === "number" ? a.rank : null, rb = typeof b.rank === "number" ? b.rank : null;
    if (ra !== null && rb !== null && ra !== rb) return rb - ra;
    return (b.updatedAt || 0) - (a.updatedAt || 0);
  });
}

/** Drop index among `rest` (the target column's other cards, display order) for a pointer at `y`:
 *  before the first card whose middle is below the pointer. `mids` are those cards' vertical
 *  middles. Kept between the pinned cards (needs you) and the rest, like the board shows them. */
export function pointerIndex(rest, mids, y, card, pinned = () => false) {
  let index = mids.findIndex((mid) => y < mid);
  if (index < 0) index = rest.length;
  let pins = 0;
  while (pins < rest.length && pinned(rest[pins])) pins++;
  return pinned(card) ? Math.min(index, pins) : Math.max(index, pins);
}

/** The `before` value for landing at `index` among `rest`: that card's id, or null for the end. */
export function beforeAt(rest, index) {
  return rest[index]?.id ?? null;
}

/** Alt+Up / Alt+Down inside a column (`column` in display order, the card included). Returns
 *  { before } for the move, or null at the edge (or across the pinned needs-you group). */
export function reorderStep(column, id, direction, pinned = () => false) {
  const at = column.findIndex((card) => card.id === id);
  if (at < 0) return null;
  const target = at + direction;
  const neighbour = column[target];
  if (!neighbour || pinned(neighbour) !== pinned(column[at])) return null;
  return { before: direction < 0 ? neighbour.id : column[at + 2]?.id ?? null };
}

/** Where a card moved without `before` appears in the target column (index among that column's
 *  cards), so the drop line shows the real landing spot. `column` is the target column's cards in display order;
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
    /** Start a move. Returns the move, or null when busy, unknown, or nothing would change
     *  (same stage and no `before`). `restore` is the `before` that puts the card back for undo. */
    begin(move) {
      const { id, from, to } = move || {};
      if (m.pending || !id || !to || (from === to && move.before === undefined)) return null;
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
      const back = { kind: last.kind, id: last.id, from: last.to, to: last.from, scope: last.scope, title: last.title, undo: true };
      if (last.restore !== undefined) back.before = last.restore;
      return back;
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

/** Optimistic move with a stored order: stage plus a rank that sorts the card where the backend
 *  will put it (`before` as in task.move). Cards without ranks fall back to withStage. */
export function withPlacement(cards, id, stage, before, now = Date.now()) {
  const moving = cards.find((card) => card.id === id);
  if (!moving || !hasOrder(cards)) return withStage(cards, id, stage, now);
  const changed = moving.stage !== stage;
  const column = boardOrder(cards.filter((card) => card.stage === stage && card.id !== id));
  let rank;
  if (before === undefined) rank = changed ? (column[0]?.rank ?? 0) + 1 : moving.rank;
  else if (before === null) rank = (column.at(-1)?.rank ?? 2) - 1;
  else {
    const at = column.findIndex((card) => card.id === before);
    if (at < 0) return withStage(cards, id, stage, now);
    const above = column[at - 1]?.rank ?? column[at].rank + 2;
    rank = (above + column[at].rank) / 2;
  }
  return cards.map((card) => (card.id === id ? { ...card, stage, rank, ...(changed ? { updatedAt: now } : {}) } : card));
}

/** The `before` that would put `id` back where it is now (the card below it, or null at the end). */
export function restoreBefore(cards, id) {
  const card = cards.find((row) => row.id === id);
  if (!card) return null;
  const column = boardOrder(cards.filter((row) => row.stage === card.stage));
  return column[column.findIndex((row) => row.id === id) + 1]?.id ?? null;
}
