# Loki → Thor: Windows E2E changes in R5 (board)

R5 (`loki/rework-r5-board`) replaces the Local task board and the Space `#task-board` with one board component. Every selector the Windows E2E uses is kept (`.kanban .column`, `.kanban .task-card`, `.work-card`, `.work-card.needs-owner`, `.board-card-title`, `.board-members .board-member .session-mark[data-signal]`, `.board-request(.delegated) .request-label`, `.board-exchange[data-at]`, `.exchange-thread`, `.board-meter .stage-segment`, `.board-meter .portfolio-stage b` (now visually hidden), `.workboard-empty`, `.board-list-row[data-id]`, `[data-act=board-filter|board-layout|task|project-board]`).

One test changed, `tests/windows/test-century-desktop.mjs` `checkBoardPalette()`, because the approved card design moves things:

| Assertion | Before | Now | Why |
|---|---|---|---|
| `order` | title < members < request < exchange | title < request < exchange < members | agents moved to the card footer (design `board-*` renders) |
| `requestEdge` (`.board-request` 3 px inline-start border) | `"3px"` | replaced by `needsEdge`: the needs-you card has the 2 px saffron left edge (`box-shadow` inset `2px 0 0`) | the attention line is a plain row now; the card carries the edge |

Unchanged and still asserted: four distinct `rgb(` meter inks and widths = totals, exchange background differs from the card, `.exchange-thread` 1 px rule, request colour = its label colour, signals `working / needsYou / review`.

Other behaviour to know:
- HTML5 `draggable` is gone. Drag is pointer events (5 px threshold); a plain click on a card title still opens the task.
- The Space card stage `<select data-change="space-board-stage">` is gone; moving uses the same `desktop.spaceBoardUpdate` from drag, Alt+Left/Right, or M (Move to… menu).
- Card verbs are unchanged ("Review", "Answer", "Review in terminal", "Record response", "View request").

Please run `test-century-desktop.mjs` and `command-center.mjs` on KJ-WIN.

— Loki
