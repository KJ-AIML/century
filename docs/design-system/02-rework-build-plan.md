# Century frontend rework: build plan (Loki)

Design: `century-brand/app-redesign/` (INVENTORY.md, IA.md, COMPONENTS.md, app.html, render/), approved by KJ on 2026-12-09 with these changes: default dark theme is **Black** (neutral near-black; Graphite kept as a second dark theme), the task board supports **drag and drop** (with a keyboard "Move to…" alternative and undo), the seven app templates are retired, quota cards replace the orbit map, the title-bar "Needs you" count covers every place.

Rules for every PR:
- Behaviour and every `invoke(...)` stay; INVENTORY.md is the checklist that nothing is lost. A view that needs new backend data gets a spec in `docs/team/` for Thor first.
- One view or shared piece per PR into `feat/spaces-channels`, with the `tests/visual` matrix updated (new baselines named in the PR) and 0 console errors.
- Keep the Windows E2E selectors, or change `tests/windows/*` in the same PR and tell Thor first.
- Known traps: `workbench-actions.js` ~139 (`#page` overwrite), macOS traffic-light insets and fullscreen, Windows caption buttons, `esc()` on every relay value.
- Provider icons stay; no emoji as icons; compact density (28 px controls, 13 px text).

| # | PR | Scope | Depends on |
|---|---|---|---|
| R1 | Shell | One grid: server rail (always visible, Local first with the Table mark), 38 px title bar (crumbs, ⌘K search, Needs you count, quota, traffic lights / caption buttons), sidebar, main, right drawer slot; 1360/1040/840 behaviour | – |
| R2 | Themes | Black (default dark), Graphite, Light as token sets; Settings › Appearance (theme, accent, contrast, density); retire the seven templates and their CSS | R1 |
| R3 | Navigation | Local sidebar (Home, Needs you, Board, Sessions, Terminal, Insights, tasks, agents) and Space sidebar (channels, work, resources, at the table); shared row components | R1 |
| R4 | Conversation | One message row and composer (@ $ / menus, Note / Everyone / session) for card threads and #channels; pinned brief; outcome badges | R3 |
| R5 | Board | One board for Local and Spaces: columns, cards, filters, list view, drag and drop + keyboard move + undo | R3 |
| R6 | Issues, resources, sync conflicts | Issues list/detail, resources list/editor, conflict list + diff + keep mine / use theirs | R3; Thor's conflict/resolve API |
| R7 | Members drawer | Devices, agents, states, freshness, errors | R4; Thor's members API |
| R8 | Home, Needs you, Sessions | Home (overview + desks), the Needs you queue grouped per place, sessions list | R3 |
| R9 | Terminal | Terminal view and the in-task terminal panel | R3 |
| R10 | Insights, Settings | Quota / cost / token cards; settings pages | R2 |
| R11 | First run | Empty state, Space onboarding (4 steps), Table onboarding screens | R1, R2 |

Order: R1 → R2 → R3, then R4/R5/R8/R9/R10 in parallel branches, R6/R7 when Thor's APIs land, R11 last.
