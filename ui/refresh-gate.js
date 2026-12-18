// The idle refresh's change gate. The window used to read the whole snapshot every 4.5 s (2 s
// with a terminal open), stringify it to compare, and read the open thread again. Now a tick
// first asks `board.rev` (controller/board_rev.rs: board writes from any connection, this
// connection's own writes, rows that expire with the clock, missing folders, terminals and
// their signals, managed runs, the auto-resume report, installed CLIs) and does the full
// refresh only when one of these moved:
//
// - the rev (or it is unknown: an older backend, an error);
// - the minute (relative times like "2m ago", presence ages, anything else read against the
//   clock: the same once-a-minute repaint the window always had);
// - what the window shows (view, project, task, session, Space, sheet open, focus), so a
//   refresh that depends on where you are (mark read, the open session's logs) still runs.
//
// Explicit refreshes (an action, the "century-changed" event, navigation) are never gated.

export function createRefreshGate() {
  let last = null;
  return {
    /** Whether a tick with this reading must do the full refresh. */
    due(reading) {
      return !reading?.rev || !last || reading.rev !== last.rev || reading.minute !== last.minute || reading.view !== last.view;
    },
    /** Records the reading a full refresh was made with (read before its snapshot). */
    mark(reading) {
      last = reading?.rev ? { ...reading } : null;
    },
    reset() {
      last = null;
    },
  };
}

/** What the window shows, for the gate: a change in any of these refreshes in full. */
export function viewKey(state, doc = globalThis.document) {
  return JSON.stringify([
    state.view, state.workspaceId, state.taskId, state.sessionId, state.activeSpaceId, state.activeSpaceChannelId,
    state.inboxGlobal, Boolean(doc?.getElementById?.("sheet")?.open), typeof doc?.hasFocus === "function" ? doc.hasFocus() : true,
  ]);
}
