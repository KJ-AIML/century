# PR: Rework R1, the app shell (`loki/rework-r1-shell`)

Row R1 of `docs/design-system/02-rework-build-plan.md`. Design: `century-brand/app-redesign/` (IA.md §1, §4, §5; COMPONENTS.md "Title bar", "Search box", "Title chip", "Rail tile"). Base: `feat/spaces-channels` @ `2f04274`.

## What
One grid for every view, owned by a new `ui/shell.css` (loaded last, scoped to `#app-shell` so it outranks the older `.shell` rules without `!important`):

```
title bar 38 px (36 at <= 900), spans the window
server rail 56 | sidebar 240 / 220 / 200 (resizable, hideable) | main | right drawer slot 288 / 264 (empty, hidden)
```

- **Title bar** (`header.topbar`): lead area over the rail + sidebar (macOS: 80 px traffic-light inset, 12 px in fullscreen; Windows: Table mark + "Century"), sidebar toggle at the sidebar's edge, crumbs aligned with the main column, search field (280 px centred; 220 px in line at <= 1150; icon at <= 900) opening today's search palette, **Needs you** chip (new, count across all projects, opens today's Needs you view scoped to all places), today's quota strip, Windows caption buttons 46 x 38 at the far right.
- **Server rail**: Local first (Table mark on a graphite tile, accent ring when selected), hairline, Space tiles, `+`, then Help (opens Examples) at the bottom. Visible at every size, including 840 (today it disappears below 701 and the sidebar is hidden at 701–940).
- **Sidebar**: today's contents unchanged (Local nav / Space channel tree / first-run card). At 701–940 px it now starts open (IA: 200 px at 840). The saved preference moved to a new key, `compactSidebarHidden`, so the old default (hidden) does not stick.
- **Right drawer slot**: `<aside id="drawer-slot" hidden>`, docked at >= 900, overlay below. Empty in R1; R7 (Members) and R4 fill it.
- **Platform chrome**: `platform` detection, `#caption-slot`, the caption popover above modals/terminal dock and `isFullscreen` tracking are kept. macOS no longer moves the brand between the title bar and the sidebar (`setupMacBrandLayout` -> `trackMacFullscreen`, which only sets `data-fullscreen`). `src-tauri/src/lib.rs`: `traffic_light_position(16, 22)` -> `(12, 17)` so the lights centre in 38 px (circle at x 13, y 13). **This is a window-builder setting, not a command; Thor please confirm.**
- The version moved out of the chrome (kept as an sr-only `#app-version` and in the Local tile tooltip; Settings › About in R10, per INVENTORY).
- Windows caption close hover colour is a token: `--c-caption-close` in `tokens/primitives.css`.

Kept: `workbench-actions.js` ~139 guard (untouched), `#modal [data-act=team-invite]`, `#modal form[data-form=team-join]`, `.topbar .rail-toggle[aria-expanded]`, `#caption-slot #window-actions`, `#modal #window-actions:popover-open`, `[data-window=*]`, `.rail [data-act=session]`, `#nav [data-view=*]`, `#page`, `#sheet`. No `invoke(...)` changed; no `esc()` gaps (new relay values in the rail go through `esc()`).

## Before / after
Screenshots: `tests/visual/out/before/` (base UI, new matrix) and `tests/visual/out/after-final/`, diff images in `after-final/diff/`. Matrix: mac-dark and win-light at 1360 x 880, 1040 x 720, 840 x 570.

| | Before | After |
|---|---|---|
| Title bar | two rows (brand bar 48 + top bar 48 px); search hidden by `workspace.css` | one 38 px bar: crumbs, search, Needs you, quota, lights / captions |
| Server rail at 840 | gone | visible |
| Sidebar at 840 | hidden (toggle) | open, 200 px |
| Local tile | last, "LS" / "⌂" | first, Table mark |
| Examples | no sidebar entry (links inside Examples and Insights) | Help tile at the bottom of the rail |
| Needs you count | sidebar nav only | title-bar chip, all places |

Compared with `render/desk-dark-1360.png`, `render/board-dark-win-1360.png`, `render/*-840.png`: geometry matches (bar height, rail width and tile sizes, crumbs at the main column, centred search, chips at the right, captions at the far right, sidebar's rounded corner). Sidebar and view contents still look like today (R3+), and colours are today's theme (R2).

## Tests (macOS, Node 26, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **89 passed** (81 + 2 + 1 + 5), 0 failed, 5 ignored.
- JS `tests/*.mjs` except team-chat: **9/9** pass.
- Visual matrix: **147 shots, 0 console/page errors** (was 68). New views, each reached by clicking like a user: `space-resources`, `local-task` (task conversation), `local-overview`, `local-board`, `local-sessions`, `local-insights`, `projects`, `needs-you-all` (title chip), `examples` (Help tile), `settings` (profile gear), `search` (title-bar search, Windows caption popover above the dialog), `sidebar-hidden`, `mac-fullscreen` (mac only). The focus shots now include 840 (rails visible there). Onboarding 1–4 (Space dialog) still pass.
- Before run with the same matrix on the base: 18 shots fail their steps (no Needs you chip, no Help tile, no rails at 840). That is expected and shows what R1 fixes.
- Before -> after: 147/147 differ (intended: every view sits in the new shell). Two after runs: **147/147 identical**.
- Fixtures: one pending approval added so Needs you has content. Harness nit from Thor's QA fixed (`startsWith(UI + sep)`).
- Token lint: `shell.css` has 0 hex after the caption token; it uses existing tokens only.

## Deferred
- **R2:** title bar, rail and Local tile colours (Black / Graphite / Light), retiring the templates (template `.topbar` backgrounds are overridden by the shell now).
- **R3:** sidebar redesign (place header, sections, footer), removing the duplicate sidebar Search / New buttons, ⌘\ / ⌘1–9 / ⌘. shortcuts, sidebar 200–320 clamp (today's 164–360 kept).
- **R7 / R4:** content for the drawer slot. **R8:** Spaces in the Needs you count (no data yet). **R10:** version in Settings › About.
- Help as a menu or dialog (INVENTORY: Examples as a dialog); today it opens the Examples view.

## Risks (need a real-machine check, KJ-MBP and KJ-WIN)
1. **macOS traffic lights:** the y offset (17) comes from how tao sizes the title-bar container (circle centre = y + 2). Check the lights are centred in the 38 px bar, windowed and after entering/leaving fullscreen, and that the crumbs/toggle do not sit under them. The harness cannot draw native lights.
2. **Windows caption buttons:** now 46 px wide at every size (they shrank to 35/32 px before). Check snap layouts on maximise hover, the red close hover, and the caption popover above the session switcher / terminal dock (E2E `test-century-desktop.mjs` 426/430 covers the DOM part).
3. At 840 x 570 the main column is 584 px (was 840): the task conversation and Space board are tighter (still usable; R4/R5 redesign them).
4. Users who hid the sidebar at 701–940 px will see it open once (new storage key).
