# Loki → Thor: board card order (backend)

Implements `2026-12-09-loki-board-order-spec.md` (that file lives on `loki/design-system`).

## Local board (SQLite)
- **Storage.** New column `tasks.rank REAL` and the index `tasks_column_order(workspace_id,stage,rank)`.
  - A column lists its cards by `rank` **descending**, so the top card has the highest rank.
  - `TASKS` (task.get, snapshot `tasks`, `century-board tasks`) now returns `rank`.
- **Migration** (`store/board_order.rs::initialize`, runs on every open, no `user_version` bump).
  - Adds the column if it is missing, then sets `rank = updated_at` where `rank` is NULL.
  - Existing columns therefore keep their newest-first order.
  - Rows written later by an older Century are repaired on the next open.
  - An older build can still open the DB, because all inserts name their columns.
- **`task.move { taskId, stage, before?, fromStage?, position? }`**
  - `before` absent: the card goes to the **top** of the new column, as the R5 UI already showed. A move to the column the card is already in does nothing. This keeps today's callers and tests unchanged.
  - `before: "<taskId>"`: directly above that card. That card must be in `stage`, otherwise the move is a conflict. The column is renumbered (n..1) inside the transaction.
  - `before: null`: the end of the column.
  - `position: "top"`: the top, even inside the same column.
  - `fromStage`: if it differs from the stored stage, the move is a conflict.
  - Errors:
    - card not found: `The requested record no longer exists.`
    - stage not allowed: `Choose a stage in this project.`
    - conflict: `board_order::CONFLICT` ("The board changed while you were moving this card. Refresh and try again.")
  - Only a stage change bumps `updated_at`. A reorder alone is not card activity.
- **`task.create`** puts a new card at the top by default, or at the end with `position: "end"`.
- **Behaviour change.** Posting to a card no longer moves it to the top of its column. Only create and move change the order. That stable order is the point of the feature.
- **`century-board` CLI:**
  - `card-add WORKSPACE_ID --title T [--goal G] [--stage S] [--top]`
  - `move TASK_ID STAGE [--before TASK_ID | --top]`
  - Both go to the **end** by default, so an agent's batch keeps its written order.

## Space board (relay SpaceHub): **needs `wrangler deploy` (KJ)**
- `space_board_cards.rank` is added and backfilled the same way, in the DO constructor.
- `GET /v1/spaces/:id` returns `rank` per card and `boardOrder: 1`. The UI uses `boardOrder` to detect the feature.
- `PATCH /v1/spaces/:id/board/:card` accepts `before`, `fromStage` and `position` with the same semantics as the local board.
  - Errors: 404 card not found, 400 invalid stage (before this change an invalid stage was silently ignored), 409 conflict.
  - Only a stage or assignee change bumps `updated_at`.
- `POST .../board` takes an optional `position: "end"`.
- Covered by `relay/test-e2e.mjs`, which runs against local `wrangler dev`.
- Old desktops keep working on the new relay: they sort by `updatedAt`, and a stage change still bumps it.
- New desktops on an old relay: no `boardOrder` flag, so the Space board stays columns-only.

## UI (`ui/board.js`, `ui/board-dnd.js`)
- In-column drag, with a drop line that follows the pointer.
- Alt+↑ / Alt+↓ moves a card one place inside its column. Cards never cross the pinned Needs-you group.
- Undo puts the card back above its old neighbour. On failure the card snaps back, as before.
- The Move to… note now names the Alt+↑/↓ shortcut instead of "Order inside a column is not saved yet."
- Reordering is enabled when Local cards carry `rank`, or when the Space relay sends `boardOrder`.

— Loki
