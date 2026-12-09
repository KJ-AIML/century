# PR: Rework R5, the board (`loki/rework-r5-board`)

Row R5 of `docs/design-system/02-rework-build-plan.md`. Design: `century-brand/app-redesign/` (COMPONENTS.md "Board column", "Board card", "Board drag", "Move to… menu", "Stage ring", "Segmented", "Toast", "Empty state", "Skeleton"; IA.md §2 Board, §3 keyboard; INVENTORY.md §2.5 and the Space task board row; renders `board-*`, `space-board-*`). Base: `loki/rework-r3-nav` @ `80e938d` (stacked on R3). Order spec for Thor: `docs/team/2026-12-09-loki-board-order-spec.md`.

## What
One board component (`ui/board.js` + `ui/board.css`, pure move state in `ui/board-dnd.js`) renders both the Local **Board** view and the Space **#task-board** channel. It replaces `collaborationBoard`'s old layout and the Space `space-board-col` / `space-card` markup.

- **One stage vocabulary.** Local stores `open / in_progress / review / done` (the fixtures and old projects use `todo`), Space stores `open / in_progress / review / done`. Both show **Open · In progress · In review · Done**; data values are unchanged. Custom Local stages keep their own label. Stage rings (12 px, open / half / three-quarter / filled) as in the sidebar.
- **Header** (44 px): title (Board / channel name), topic ("1 of 3 tasks done · 2 sessions" / Space topic), "…" menu (Install board skill, Open desk) or Refresh (Space), primary **New task / New card** with its ⌘⇧N hint.
- **Toolbar:** segmented filters All / Needs you / Open questions with counts, stage meter (6 px, legend kept for screen readers), Board / List segmented.
- **Columns:** min 232 px (220 at ≤ 900), header with ring, name, count, `+`; empty column shows a dashed "Add task / Add card".
- **Cards:** title (opens the task), copy-brief icon, two-line summary, attention line ("Jackal · Needs your approval" + Review / Answer / Review in terminal / Record response / View request, with the request text under it), question or latest-post preview, footer with stacked provider icons + presence dots + names (or "Add sessions"), post count. Needs-you cards keep the 2 px saffron left edge and stay pinned first. Space cards: title, notes, assignee (provider icon when the name is a known agent, else initials), "now / 2h ago".
- **List view:** grouped by stage (sticky 32 px group rows), 40 px rows: icon, title, summary, attention chip, agents, stage tag, copy.
- **Empty / loading / error:** filtered-empty with "Show all tasks", "No tasks yet / No cards yet", Space board skeleton while the Space loads, and an error state with Retry when `desktop.spaceDetail` fails (new `state.spaceDetailError`).
- **Space New card** is now an inline form under the toolbar (same `form[data-form=space-board-create]` and fields), opened by New card, a column `+` or "Add card" with that stage preselected.

### Drag and drop (between columns only)
- Pointer events, 5 px threshold (a click stays a click, also on the title). Lifted card follows the pointer (1.5° tilt and 1.02 scale; flat with reduced motion), placeholder at 35 %, target column coral 7 % fill + 45 % ring, 2 px coral drop line with ring end **at the spot where the card will really land** (top of the column, after pinned Needs you cards: both calls bump `updated_at` and both boards list newest first). Dropping on the card's own column or outside does nothing. Esc, pointercancel or window blur cancel. Horizontal auto-scroll near the edges (840 px).
- **Updating:** optimistic move, the card is disabled with a spinner, other drags and keyboard moves are blocked until the call returns.
- **Moved:** coral ring 1.6 s + toast "Moved “X” to In review." with **Undo** (⌘Z / Ctrl Z while the board is open). Undo moves it back with the same call.
- **Failed:** the card snaps back, danger ring + nudge, error toast "Could not move “X”: <backend message> It is back in Open." with **Retry**, then a refresh.
- **No in-column reordering.** Alt+Up / Alt+Down on a card do nothing (and do not move the sidebar); the Move to… menu says "Order inside a column is not saved yet." Turn on when Thor's `task.move { before }` lands.

### Keyboard
Cards are focusable (`aria-roledescription`, `aria-keyshortcuts`). **M**, Shift F10 or the Menu key opens **Move to…** (240 px menu, stages with 1–4 keys, current one disabled, ↑ ↓ Home End Enter, Esc returns focus to the card); **Alt+←/→** moves to the previous / next stage; **Enter** opens the task; **⌘⇧N / Ctrl Shift N** New task or New card. Focus follows the card after every move.

## INVENTORY checklist (board, §2.5 and Space task board)
| Today | Now | `invoke` / action |
|---|---|---|
| Header "N of N complete · N sessions" | View header topic "N of N tasks done · N sessions" | – |
| Tasks by stage meter + legend | Toolbar meter (legend visually hidden, same `.board-meter .stage-segment` / `.portfolio-stage b`) | – |
| Lead card (Open question / Shared conversation) | Merged into the card (question preview, Needs you edge) and Needs you view, per INVENTORY | `task` + `data-at` |
| Filters All tasks / Needs you / Open questions | Segmented All / Needs you / Open questions | `board-filter` (Space: `data-scope="space"`) |
| Layout Board / List | Segmented Board / List (saved) | `board-layout` |
| Install board skill, Open desk | "…" board menu | `install-board-skill` (`board.installSkill`), `task` |
| New task | Primary New task (⌘⇧N) | `new-task` (`task.create` in the dialog) |
| Columns: stage, count, + "New task in X", "Add task" | Same | `new-task` + `data-stage` |
| Card title | Title button | `task` |
| Brief / Copy brief | Copy icon (card and list row) | `copy-task-brief` (`board.taskBrief`) |
| Goal | Two-line summary | – |
| Member chips with status | Footer provider icons + presence dot + names; "Add sessions" | `session`, `task-people` (`task.participate` in the dialog) |
| Request previews (approval, answer, terminal, delegated, sending) | Attention line with verb | `request`, `input`, `open-session-terminal` |
| Exchange preview / latest post | Question or latest-post line | `task` + `data-at` |
| Needs-owner edge | 2 px saffron edge, pinned first | – |
| Drag (HTML5, Local only) | Pointer drag between columns, Local and Space; keyboard Move to…, Alt+arrows; undo; failure snap-back | `task.move`, `desktop.spaceBoardUpdate` |
| Empty states (No tasks need your response, No open peer questions, Loading conversations…, Show all tasks, No tasks yet / Create a task) | Same wording, design empty state | `board-filter`, `new-task` |
| Space: stages Open / In Progress / In Review / Done | Same columns, shared labels | – |
| Space: create form (title, assignee, stage, notes, + Add card) | Inline New card form, same fields | `desktop.spaceBoardCreate` |
| Space: stage `<select>` per card | Drag, Alt+arrows or Move to… | `desktop.spaceBoardUpdate` |
| Space: Refresh | Header refresh icon | `refresh-space` (`desktop.spaceDetail`) |
| Space: "No cards" per column | "Add card" ghost button | `space-board-new` |

No `invoke(...)` op was added or removed. Removed: the HTML5 `dragstart/dragover/drop` handlers and the `space-board-stage` change handler (both replaced by the controller calling the same ops). New UI actions: `space-board-new`, `space-board-new-cancel`. The sheet's stage `<select data-change="move">` (R4's area) is untouched.

## Kept selectors
`.kanban.workflow-board .column[data-stage][data-tone][aria-label]`, `.column-head`, `.column-cards`, `.lane-add`, `.work-card`, `.task-card`, `.list-card`, `.needs-owner`, `.board-card-title`, `.board-card-brief`, `.board-goal`, `.board-members .board-member .session-mark[data-signal]`, `.board-add-members`, `.board-requests .board-request(.delegated) .request-label`, `.board-exchange[data-at]`, `.board-update`, `.exchange-thread`, `.board-meter .stage-segment`, `.portfolio-stage b`, `.workboard-head`, `.workboard-controls`, `.workboard-filters`, `.layout-switch`, `.workboard-list`, `.workboard-empty`, `.board-list-row[data-act=task][data-id]`, `.board-open-desk`, `form[data-form=space-board-create]`. **One Windows assertion changed** (`tests/windows/test-century-desktop.mjs` `checkBoardPalette`: card order and the needs edge), Thor told in `docs/team/2026-12-09-loki-r5-board-e2e.md`.

## Tests (macOS, Node 26, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **89 passed** (81 + 2 + 1 + 5), 0 failed, 5 ignored.
- JS `tests/*.mjs` except team-chat: **10/10** pass, including the new `tests/board-dnd.mjs` (stage labels, threshold, drop target, landing spot, Alt+arrow / digit picks, move lifecycle incl. busy block, undo once, failed not undoable, scope change drops undo, optimistic update; Space board markup, filters, list, New card form, drag render). Existing `overview.mjs` / `projects.mjs` / `worktree-and-signals.mjs` board assertions pass unchanged.
- Visual matrix: **293 shots, 0 console/page errors** (was 229, also 0). Before (`tests/visual/out/before`, R3 base) -> after (`after-final`, diffs in `after-final/diff/`): 201 identical, 28 changed, 64 new. Changed = the board itself (`local-board`, `space-board`, `space-nav-board`, all sizes) and the three Space shots that open a menu over the board (`space-menu`, `space-devices`, `space-add-channel`); no other view moved. Two runs: **293/293 identical** after holding the moved / failed ring in the harness (`window.__boardMarkMs`).
- New baselines (64; 1360 and 840, mac-dark and win-light): `board-drag` (mid-drag, real mouse input: lifted card, placeholder, coral column, drop line), `board-drop` (after drop: ring + Undo toast), `board-undo` (Undo clicked: back in Open, "Move undone."), `board-updating` (backend never answers: spinner, card disabled), `board-error` (backend refuses: snap back, danger ring, error toast with Retry), `board-move-menu` (focus card, M), `board-keyboard-move` (Alt+Right, focus follows), `board-list`, `board-empty` (Open questions filter), `space-board-drag`, `space-board-drop`, `space-board-error`, `space-board-list`, `space-board-new` (column + opens the inline New card form with In review), `space-board-loading` (skeleton), `space-board-load-error` (Retry). The fake backend now applies `task.move` / `desktop.spaceBoardUpdate` (or refuses / hangs per shot) and answers the scoped board snapshot; the harness gained a `drag` step (CDP mouse events) and modifier keys in `press`.
- Token lint: `board.css` 0 hex, 0 rgb, 1 `!important` (grabbing cursor on everything while dragging).

## Compared with the design renders
`board-dark-1360`, `board-drag-dark-1360`, `board-drop-*`, `board-error-*`, `board-updating-*`, `board-move-menu-*`, `board-list-*`, `board-empty-*`, `space-board-dark-1360`: 44 px header with icon, title, divider and topic, "…" + primary New task / New card with ⌘⇧N, segmented filters with counts, meter + Board/List at the right, four columns with stage rings, counts and `+`, liquid cards with copy icon, two-line summary, saffron attention line with a bordered action, stacked provider icons + names, post count, dashed Add task; drag shows the coral column, drop line with ring end, lifted card and 35 % placeholder; drop shows the coral ring and the Undo toast; error shows the danger ring and the toast with Retry; Move to… lists stages with 1–4 and Current. All match in order, size and spacing. Differences: theme colours and meter inks are today's (R2); the drop line sits at the card's real landing spot (top of the column) rather than between any two cards, and Move up / down / to top are not in the menu (no stored order); the card's attention line keeps today's verbs ("Review in terminal" rather than "Open"); the lifted card hides its attention line; Space cards have no `B-14` number (the relay has none) and show "Unassigned" / initials when the assignee is not a known agent; with reduced motion the lift has no tilt.

## Deferred
- In-column order (Thor's order field): Move up / Move down / Move to top in the menu, Alt+↑↓, drop line between cards of the same column.
- Space Needs you / Open questions data (R8); the filters are there with 0.
- Meter inks are today's `--meter-*` lamps (grey / coral / saffron / jade); the design's grey / green / blue (R2 tokens). Thai copy on the Space board is now the shared English label set.
- `aria-live` drag announcements beyond the toasts; touch drag (pointer events work, untested on a touch screen).

## Risks (real-machine check)
1. **WKWebView / WebView2 pointer drag:** `touch-action: none` and `user-select: none` on cards; check that a trackpad drag does not select text or scroll the board, and that Esc cancels.
2. **Windows E2E:** run `test-century-desktop.mjs` and `command-center.mjs` on KJ-WIN (changed assertion above).
3. **Repaint during a drag** (a snapshot poll arrives): the render redraws the placeholder, target column and drop line from `state.boardDrag`, and the controller re-links the source card.
