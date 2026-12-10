# PR: Rework R11, First run (`loki/r11-first-run`)

Row R11 of `docs/design-system/02-rework-build-plan.md`: empty state, Space onboarding (4 steps), Table onboarding screens. Design: `century-brand/app-redesign/` (IA.md §2 "Welcome (first run)" and "Space setup (onboarding)", §4 window sizes; INVENTORY.md §3 and §3.1; COMPONENTS.md "Button accent", "Empty state"; renders `empty-*`, `empty-relay-*`, `onboard-1…4-*`) and the approved Table brand (`docs/design/brand-table/onboarding.html`, `STYLE.md`, `DESIGN-NOTE.md`; renders `onb-1-still`, `onb-2-cloud`, `onb-3-still-light`). Base: `feat/spaces-channels` @ `fb32cdf`. No Rust changes.

## Why
KJ saw the real app: the Welcome still had the old look ("CENTURY · SPACES" kicker, "01 · CLOUD SPACE" / "02 · LOCAL WORKSPACE" cards) and the Space onboarding used emoji as icons (sparkles, link, rocket, check marks, folders, pin, lock, warning). Both now follow the approved design, and the three Table intro screens exist in the app.

## What
New files: `ui/first-run.js` (intro, Welcome, Space setup), `ui/first-run.css` (scoped to `#page .fr-*` and `#modal .sw`, tokens only, 0 hex), `tests/first-run.mjs`. Small edits elsewhere (below).

- **Table intro, 3 screens** (true first run only):
  1. **"Pull up a chair."** Hero tile with the Table mark: the table slides in, the agents rise one by one and blink once (CSS, finite). "Works with" chips use the app's provider icons. Next carries the crew-colour table-edge stripe (the one brand button).
  2. **"Where is the table?"** Radio group **Connect a Cloud Space** / **Open a local folder**; a mock Century window reacts (Cloud: rail with the mark, Studio sidebar, #general with an @mention and a Needs you badge; Local: Board with a Needs you column). Next waits for a pick ("Pick one to go on.").
  3. **"Everyone has a seat. You run the table."** Three liquid cards (Local first, One Needs you queue, Its own worktree), each with an agent peeking over its edge; **Take a seat**.
  - Skip (top right), Back, dots + "Screen n of 3" for screen readers. Keys: ← → between screens, ↑ ↓ (or ← →) pick on screen 2, Esc skips, Enter on the focused button. Focus moves to Next (screen 2: the picked option) after each step.
  - Shown when: no real project, no Space, no relay configured, and not dismissed on this device (`localStorage["century-first-run-intro"] = "done"`, set by Skip and Take a seat). It takes the window under the title bar (rail and sidebar hidden via `body.first-run-intro`); traffic lights and the Windows caption buttons stay.
  - Reopen: **Show the intro again** on the Welcome and on the Help (Examples) page (`data-act="show-intro"`).
  - Take a seat lands on the Welcome with the choice highlighted and focused (Cloud: the Relay URL field; Local: Open folder…).
- **Welcome** ("Where is the table?", render `empty-*` / `empty-relay-*`): mark tile, lead, two liquid cards, "On this Mac/PC" tool row (installed / not found), Show the intro again. No sidebar on the Welcome (rail + main, as in the render); the + tile is no longer drawn as current.
  - Cloud card: relay form (Relay URL, Relay access secret, **Connect** = the accent button, "Stored on this device only."); with a relay and Spaces: Your Spaces · Relay connected, rows (initials, name, "n channels · n online / nobody online") + Create a Space; with a relay and no Space: the first-Space form.
  - Local card: description, recent projects (when the Desk has none open), Open folder…, New project.
  - The same Welcome replaces the old "Start a workspace" start card on the Local Desk without a project (`renderOnboardingDesk`).
- **Space setup wizard** (the `space-onboard` dialog, render `onboard-1…4`): fills the main column under the title bar, sidebar stays visible. Header "Set up {Space} on this Mac/PC · Run once per device" + close; left step list (number / check, title, sub-line; current step coral); questions "Where should the workspace folder live?", "Which channels should this Mac join?", "What does this Mac need?", "Who takes a seat at this table?"; footer Cancel/Back + Continue / **Make folder and join**. At ≤ 900 px the list collapses to "Step n of 4 · title". Focus moves to the step's question on every step change.

## INVENTORY §3.1 checklist (every onboarding input kept)
| Field | Now | Hook / `invoke` |
|---|---|---|
| Path mode Century default / Custom | radio cards | `so-path-mode` |
| Folder name | field (mono) | `data-so-input=wsFolderName` |
| Base folder + Browse… | read-only default path or editable custom path; Browse always available (picking switches to Custom, as before) | `data-so-input=customBase`, `so-pick-base` → `workspace.pick` |
| Target path | "Target:" line, wraps long paths | – |
| Folders repos/docs/rules/share-resources | Starter layout checkboxes | `data-so-folder` |
| Starter file preview | tabs (full rel path) + preview | `so-preview-file` |
| Chat channels to auto-join | checkbox rows with topic | `data-so-channel` |
| Pinned Space brief | "Pinned Space brief · every new agent receives this" | – |
| CLI readiness + Re-check | Tools "n of m ready", check / warning icon rows | `so-recheck-tools` → `desktop.spaceCheckTools` |
| Storage vs secrets boundary | note (Synced / Never synced) | – |
| CENTURY_RELAY_SECRET ready, SPACE_TOOL_KEY | secret rows, password field | `data-so-input=secretToolKey` |
| Fresh / Attach existing | radio cards | `so-agent-mode` |
| Provider × 6, display name | provider tiles with the app's icons, Agent name | `so-provider`, `data-so-input=agentName` |
| Existing session + cross-workspace warning | select + warning / ready callout | `data-so-select=existingSessionId` |
| Post pinned brief toggle | checkbox | `data-so-autobrief` |
| Summary | Space, Folder, Folders, Channels "n of m · #…", Agent | – |
| Initialize & join (busy) | Make folder and join (busy "Making the folder and joining…") | `so-submit` → `desktop.spaceOnboard`, `project.installSkill` |

Welcome: `form[data-form=team-relay-config]` (`desktop.teamRelayConfig`), `form[data-form=space-create]` (`desktop.spaceCreate`), `select-space`, `open-space-create`, `new-workspace`, `new-project`, `switch-workspace`: unchanged. Toast "Space "x" created. Complete onboarding to scaffold ./xxx-ws/." becomes "Space created. Finish setup to make its folder." (INVENTORY §7). Thai: every new string has a Thai version (`settings.language === "th"`).

## Shared-file edits (minimal)
- `ui/app.js`: import; `body.first-run-intro` toggle in `paint()`; `show-intro` + intro actions routed to `introAction()`; `introKey()` first in the keydown handler; focus `#sw-q` after `so-step`; the Space-created toast.
- `ui/spaces.js`: `renderWelcomeEmptyPage` and the wizard delegate to `first-run.js` (old markup removed); + tile not "current" on the Welcome.
- `ui/onboard-variants.js`: the retired start card (Solid Glass) removed; no project → Welcome, reopened intro → intro.
- `ui/examples.js`: "Show the intro again" in the Help page header.
- `ui/spaces.css`: dead `.welcome-*` and wizard-only `.so-*` rules removed (`.so-card` / `.so-tool-row` stay for the Create Space dialog).
- `ui/index.html`: `first-run.css` after `home.css`.
- `tests/home-needs.mjs`: the no-project Desk now asserts the Welcome.
- `tests/visual/*`: scenes + fixtures (below).

## Traps checked
- `workbench-actions.js` ~139 overwrites `#page` with `renderOnboardingDesk(s)` on the Desk without a task: that function now returns the intro while it is open, so both paths agree.
- macOS traffic lights / Windows caption buttons: the intro and the wizard start under the 38 px title bar; the title lead keeps `--traffic-inset`; the rail toggle is hidden where there is no sidebar.
- `esc()` on every user and relay value (Space names, ids, relay URL, paths, topics, brief, file contents, session names); `tests/first-run.mjs` checks with `<…>` values.
- Windows E2E: the intro is page content (no overlay, no focus trap). The tests' first steps (`act("new-project")`, `#modal form[data-form=project]`, `.hm-head .home-place`) work through it, and it disappears as soon as a project exists; `test-century-desktop.mjs` starts with a seeded board (no intro). No test changes needed; all selectors the tests use are unchanged (`#modal [data-act=team-invite]`, `#modal form[data-form=team-join]`, …).

## Gate
1. `CARGO_TARGET_DIR=/tmp/century-target cargo test --locked --manifest-path src-tauri/Cargo.toml`: 104 passed (94 + 2 + 1 + 7), 0 failed, 5 ignored (after merging R6, R7, #19, #21 from `feat/spaces-channels`).
2. `node tests/*.mjs` except team-chat: 18/18 ok (incl. `ops-contract`, `members-drawer`, `resources-conflicts`), including the new `tests/first-run.mjs` (intro conditions + dismissal + reopen, the three screens, Welcome states, every wizard input, escaping, Thai, no emoji).
3. Visual: new scenes `first-run-intro-1`, `-2`, `-2-cloud`, `-2-local`, `-3`, `first-run-seated` (Take a seat → Welcome with Cloud picked, focus on Relay URL), `first-run-skip-key` (Esc), `setup-long-1…4` (long Space name, long folder name, long macOS / Windows base paths); fixtures add the installed-tools row and step-3 tool results (gh missing); other shots keep the intro dismissed. Full matrix after the merge: 1140 screenshots, 0 console/page errors. Read in Black, Graphite and Light at 1360, 1040 and 840 against the renders.

## Open
- The Welcome hides the search trigger and Needs you chip as before (R1 rule for the empty state); the render shows the search field.
- The relay form on the Welcome still opens the first Space after Connect (behaviour unchanged).
