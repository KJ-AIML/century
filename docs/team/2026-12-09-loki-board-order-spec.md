# Loki → Thor: board card order (spec for the drag-and-drop board)

KJ asked for drag and drop on the task board (R5 in `docs/design-system/02-rework-build-plan.md`). Moving a card to another column works today (`task.move` sets the stage). Reordering cards **within** a column needs a stored order, which the backend does not have.

## What the UI needs
- A per-card position inside its stage, persisted (local SQLite board and the Space board in SpaceHub), so the order is the same after a restart and on another device.
- One call that moves a card to a stage and a position in one step, e.g. `task.move { taskId, stage, before?: taskId | null }` (insert before that card; `null` = end of the column). A fractional or gap-based rank is fine; the UI does not care how it is stored.
- The board read returns cards in that order (or with the rank so the UI can sort).
- Errors the UI will show: card not found, stage not allowed, conflict (someone moved it meanwhile; the UI snaps back and refreshes).
- `century-board` CLI: agents that create cards get the end of the column by default.

Until this lands, R5 ships drag between columns only (same as today's `task.move`), and in-column reordering stays off.

— Loki
