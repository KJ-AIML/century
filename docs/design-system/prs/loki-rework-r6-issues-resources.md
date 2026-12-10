# PR: Rework R6, issues, resources and sync conflicts (`loki/r6-issues-resources`)

Row R6 of `docs/design-system/02-rework-build-plan.md`. Design: `century-brand/app-redesign/` (COMPONENTS.md "Issue row", "File row", "Conflict card", "Conflict diff", "Banner", "Segmented", "Empty state"; IA.md §2 Issues / Resources; INVENTORY.md rows for issues, shared resources and sync conflicts; renders `issues-*`, `issue-new-*`, `resources-*`, `resources-conflict-*`, `resources-diff-*`). Base: `origin/feat/spaces-channels` @ `fb32cdf`.

Thor is off, so this PR also builds the two backend calls he specced in `docs/team/2026-12-09-thor-h1-sync-conflicts.md`. Notes for him: `docs/team/2026-12-10-loki-r6-backend.md`.

**Relay: no change, no deploy needed.** The new calls use the existing `GET /v1/spaces/{id}` and `PUT /v1/spaces/{id}/files`.

## Backend (`src-tauri/src/spaces.rs`)
```js
const { relPath, local, remote } = await invoke("desktop.spaceSyncConflict", { spaceId, relPath });
// local: { content, updatedAt } | null; remote: { content, version, updatedBy, updatedAt } | null
await invoke("desktop.spaceSyncResolve", { spaceId, relPath, keep: "mine" | "theirs" });
```
- **mine** goes through the editor's Save path (`save_space_file`: relay PUT, new version, then `write_saved_file` records it as synced). **theirs** writes the Space's content with `write_saved_file` (recorded as synced).
- Same guards as H1: only `docs/`, `rules/`, `share-resources/`, no dot-segments, no `..`, `\`, `:`; no read or write through a symlink; local files over 512 KiB or not UTF-8 are refused before upload.
- 6 new Rust tests (both versions, missing sides, hostile paths / size / binary, theirs marks synced, mine marks synced, symlink read).

## UI
New `ui/space-work.js` + `ui/space-work.css` (scoped `#page .sx`, tokens only: 0 hex, 0 rgb, 0 `!important`). `ui/spaces.js` only delegates to it (kept small for the parallel R7 branch).

### Issues (#issues channel)
- 44 px header (flag icon, name, topic, Refresh, primary **New issue**), toolbar with **Active / Fixed / All** counts and a Priority / Newest sort.
- List grouped by status (sticky 32 px group rows with the status ring and count), 40 px rows: priority bars (urgent = warning triangle), `#n` mono, status ring (empty / half / filled / muted: shape differs, label in text), title, device, assignee (provider icon for a known agent, else initials), time. Selected row: 2 px accent edge. ↑ / ↓ move between rows.
- Detail panel (340 px): `#n`, title, **Status** select (same `select[data-change=space-issue-status]`), **Priority** select (new, same `desktop.spaceIssueUpdate` with `priority`, which the relay already accepts), assignee, reported (device · time), Repro, Activity. Under 760 px the list and detail swap with a Back button.
- **New issue** dialog (same `form[data-form=space-issue-create]`, same fields: title, priority, assignee with agent suggestions, repro).
- Empty states: no issues (New issue) and filtered-empty (Show all).

### Resources (#share-resources)
- Header with Refresh and **Sync to this Mac / PC** (same `space-sync-resources`).
- File tree grouped by `docs/`, `rules/`, `share-resources/` (26 px mono rows, version tag, warn dot on unresolved conflicts).
- **New file offers only the three folders** (folder select + name); the hint "Files must be inside docs/, rules/ or share-resources/." stays visible, and a `desktop.spaceFileSave` error shows under the form as well as in the toast.
- Editor: path, version · updated by · time, Rules file tag, "Changed on both sides · View diff" when the file is in conflict, **Edit / Preview** (Markdown via the reader renderer), **Save and sync ⌘S / Ctrl S**. A save error shows in the editor (`role=alert`) and the toast. Unsaved text is a draft that survives repaints.
- **Tools & secrets** is now its own page (same `form[data-form=space-secret-set]`, same `space-tools` action, focus lands on the form as before).

### Sync conflicts
- After a sync the result is kept per Space: the resources page shows a warn **banner** ("Last sync: 2 files were kept as they are on this Mac because they changed here and in the Space. 14 synced, 9 unchanged.") with **Review 2 files**.
- The sync **notice** (`syncSummary`, wording unchanged) now carries a **Review** button that opens the conflict list from anywhere (`announce()` gained an optional action; the text stays plain).
- **Conflict list:** counts (synced / unchanged / kept here / skipped), one card per file, `rules/` first with a warn ring and "Rules file" tag, Space version · by · time, "N lines only here · M lines only there", **View diff / Keep mine / Use theirs**. All resolved: empty state.
- **Diff:** side by side, This Mac vs the Space, line diff (LCS, common prefix/suffix trimmed, huge files fall back to whole-block), 3 lines of context, hunk headers, line numbers. Not colour-only: `−` / `+` markers, a legend with counts ("2 lines only on this Mac · 3 lines only in the Space") and screen-reader text per changed line. Previous / next file, "1 of 2". Sticky footer: **Use theirs** and **Keep mine · upload as v7**. Error state with Retry.
- **Confirm before resolving.** Every resolve opens a dialog that says what happens ("Your changes here are lost." for Use theirs). **`rules/` files get the strongest confirm:** a warn banner ("Every agent in this workspace follows it from its next turn") and a checkbox that must be ticked before the button enables (the action also re-checks it).
- Saving a conflicting file from the editor also clears it (H1 marks a saved file as synced).

### Thai mode
- Every string on Issues, New issue, Resources, Tools & secrets, the conflict list, the diff, the confirm dialogs and the new toasts has a Thai version (Settings > Language > ไทย); technical words (Space, sync, diff, rules/, docs/, versions) stay as they are. Option values sent to the backend are unchanged.
- **R5 dropped Thai on the Space #task-board; this PR restores it** (`ui/board.js` `spaceBoard` only): the pre-R5 stage labels (`Open · รอทำ`, `In Progress · กำลังทำ`, `Review · รอตรวจ`, `Done · เสร็จแล้ว`), topic, New card form placeholders and button (`+ เพิ่มการ์ด`), Refresh, filters, Board / List, empty states. The Local board had no Thai before and is unchanged.

### Other
- Top-bar crumb: the `⚑` / `📦` / `▦` emoji become stroke icons (chat keeps `#`). This changes the crumb in Space board / issues / resources shots.

## INVENTORY checklist
| Today | Now | `invoke` / action |
|---|---|---|
| Issue create form (title, assignee, priority, repro) | New issue dialog, same form and fields | `desktop.spaceIssueCreate` (`space-issue-create`) |
| Issue cards with status `<select>` | Grouped list + detail; same status select | `desktop.spaceIssueUpdate` (`space-issue-status`) |
| – | Priority select in detail | `desktop.spaceIssueUpdate` `{ priority }` (new UI, existing op) |
| Refresh | Header icon | `refresh-space` |
| File list v{n} | Tree by folder with version tag + conflict dot | `select-space-file` |
| New shared file (free path) | Folder select (3 folders) + name; error shown | `desktop.spaceFileSave` (`space-file-new`) |
| Editor + Save & sync | Editor, Edit / Preview, Save and sync ⌘S, error shown | `desktop.spaceFileSave` (`space-file-save`) |
| Sync to local | Sync to this Mac / PC | `desktop.spaceSyncResources` (`space-sync-resources`) |
| Local credentials panel | Tools & secrets page | `desktop.spaceSecretSet` (`space-secret-set`, `space-tools`) |
| Sync notice text | Same text + Review button | `space-conflicts` |
| – | Conflict list, diff, Keep mine / Use theirs | `desktop.spaceSyncConflict`, `desktop.spaceSyncResolve` (new) |

No existing `invoke(...)` was removed. New UI actions: `space-issue-new`, `space-issue-filter`, `space-issue-sort`, `space-issue-select`, `space-issue-close`, `space-file-mode`, `space-conflicts`, `space-conflicts-back`, `space-conflict-diff`, `space-resolve`, `confirm-space-resolve`; changes: `space-issue-priority`, `space-resolve-ack`.

## Kept selectors
`.space-ch-btn`, `form[data-form=space-issue-create|space-file-new|space-file-save|space-secret-set]` with `data-space` / `data-channel`, `select[data-change=space-issue-status][data-space][data-issue]`, `.space-issue-row`, `.space-issue-title`, `.space-issue-list`, `.space-file-item[data-act=select-space-file][data-id]`, `.space-editor-area`, `[data-act=space-sync-resources][data-id]`, `#notice` (text first, then the button). `tests/windows/*` reference none of the changed markup (grepped).

## Tests (macOS, Node 26, Chrome for Testing)
- `cargo test --locked`: **95 passed** (87 + 2 + 1 + 5; was 89), 0 failed, 5 ignored.
- JS `tests/*.mjs` except team-chat: **15/15** pass, including the new `tests/resources-conflicts.mjs` (line diff, split rows / hunks, issue grouping and sort, tree, sync state and banner, conflict list order and counts, diff markers and sr text, rules confirm gate, Keep mine / Use theirs disabled on errors, escaping of every relay value with a hostile `<img onerror>`), and `tests/spaces-sync.mjs` (unchanged text, plus the Review count).
- Relay: not touched.
- Visual matrix: **972 shots, 0 console/page errors** (was 876, also 0). Pixel diff against the base (`fb32cdf`, same Chrome): 749 identical, 96 new, 127 changed. Changed = `space-issues` / `space-resources` (redesigned, all sizes), the Space shots whose top-bar crumb lost its emoji (`space-board*`, `space-nav-*`, `space-menu`, `space-devices`, `space-add-channel`, `focus-channel`, `focus-server-pill`, all on board / issues), `focus-input` (now focuses the New file name field: on #issues at 840 px the only field is in the hidden detail panel), and one `task-term-hidden` graphite 840 shot (249 px, the terminal pip, timing, not touched here). No Local view moved.
- New scenes (fixtures mock `desktop.spaceSyncResources`, `desktop.spaceSyncConflict`, `desktop.spaceSyncResolve`, `desktop.spaceFileSave`, `desktop.spaceIssueCreate`, `desktop.spaceIssueUpdate`, with refuse modes): `space-issues-all`, `space-issues-select` (840: detail with Back), `space-issues-fixed`, `space-issue-new`, `space-res-editor`, `space-res-preview`, `space-res-synced` (banner), `space-res-sync-notice` (Review in the toast), `space-res-conflicts`, `space-res-diff` (rules), `space-res-diff-plain`, `space-res-resolve-rules` (checkbox gate), `space-res-resolve-rules-ack`, `space-res-resolve-theirs`, `space-res-resolved`, `space-res-resolve-error`, `space-res-diff-error`, `space-res-save-error`, `space-res-new-error`.
- Thai: `tests/resources-conflicts.mjs` asserts Thai text on every R6 page and dialog and the restored Space board, that option values stay English, and that English mode has no Thai. Visual Thai scenes (`lang: "th"` in the fixtures): `space-issues-th` (1360, 840), `space-res-th`, `space-res-conflicts-th`, `space-res-resolve-rules-th`, `space-board-th`, all three themes; the 252 Space shots rerun with 0 console errors and the English Space board shots are pixel-identical to the first run.
- Token lint: `space-work.css` 0 hex, 0 rgb, 0 `!important`.

## Compared with the design renders
Read in Black, Graphite and Light at 1360 / 1040 / 840 against `issues-*`, `issue-new-*`, `resources-*`, `resources-conflict-*`, `resources-diff-*`: header, segmented Active / Fixed / All with counts, sticky status groups with rings, 40 px rows with priority bars, `#n`, device, assignee icon and time, selected accent edge, 340 px detail with Status / Priority / Assignee / Reported / Repro / Activity; New issue dialog (Title, Priority, Assignee optional, Repro, footer note, Cancel / Report issue); resources tree by folder with version tags and warn dots, New file with the folder rule, editor head with Edit / Preview and Save and sync ⌘S; the warn banner with Review N files; conflict cards with the rules ring and tag, counts and the three actions; diff with rules warning, two columns, hunk headers, −/+ rows, 1 of 2 navigation and the sticky footer (Use theirs · Keep mine · upload as v7). All match in order and spacing. Differences: no three-way base (see below); the diff legend line is added (not colour-only); the editor has no line-number gutter; the issue detail has no copy / "…" buttons; at 1040 the editor's Save button wraps under the path; the confirm dialog is new (the render resolves directly).

## Deferred / differences
- No three-way diff: the desktop stores only a hash of the last synced version, so the diff is This Mac vs the Space (the render shows each side against a base). Counts read "lines only here / only there" rather than `+4 −1`.
- Issue detail has no copy-link or "…" menu, no "Linked from #general" activity (no data), assignee is shown, not editable (the relay accepts it; next row).
- The editor has no line-number gutter (plain textarea, mono 13/1.7).
- "mine" overwrites whatever version the Space has at upload time (as Save does); a version check would need a relay change.

## Risks (real-machine check)
1. Sync with a real conflict on macOS and Windows: edit `rules/AGENTS.md` locally, change it from the other device, Sync, Review, Keep mine / Use theirs; then Sync again: the file must be `unchanged`.
2. WebView2: native `<select>` popups in the issue detail and the New file folder picker in dark themes.
3. ⌘S / Ctrl S saves the open file only while the resources editor is on screen.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
