# PR: Rework R3, navigation (`loki/rework-r3-nav`)

Row R3 of `docs/design-system/02-rework-build-plan.md`. Design: `century-brand/app-redesign/` (IA.md section 1 and 3; COMPONENTS.md "Sidebar header", "Section label", "Row", "Profile dock"; renders `desk-*`, `needs-you-*`, `board-*`, `space-chat-*`). Base: `loki/rework-r1-shell` @ `b96a7b1` (stacked on R1).

## What
One row component for both sidebars, in a new `ui/sidebar.js` + `ui/sidebar.css` (loaded after `shell.css`, scoped to `#app-shell .rail`, existing tokens only, 0 hex).

- **Row** (`sideRow`): 28 px (tall 40), 16 px lead slot (icon, 12 px stage ring, or 16 px provider icon with a presence dot), label with ellipsis, trailing muted count / saffron Needs you badge / pill (`Join`) / signal dot / meta. States: hover, selected (`--bg-selected` + 1 px ring, `aria-current="page"`), unread, muted, static, focus (2 px canvas gap + 2 px ring). Section label 24 px, 11 px caps, `+` action on hover/focus.
- **Local sidebar:** header (project name ▾ = today's project menu; All projects; `+` New session), path row (or Sample / No folder attached + Attach), **Home** · **Needs you** (n) · **Board** (n) · **Sessions** (n) · **Terminal** (open terminals + signal dot) · **Insights**; **TASKS** (stage ring, Needs you count per card, `+` New task); **AGENTS** (provider icon, presence dot normalised to Working / Idle / Needs you / Offline / Starting / Failed, branch or project, Needs you count, unread dot); all-projects mode shows Projects, Needs you, Insights and four project shortcuts.
- **Space sidebar:** header (Space name ▾ menu: Add channel, Sync resources, Run setup again, Refresh, then Invite a device and Space settings… marked **Later**; `+` Add channel), path row or "Not set up on this device" + **Set up**; **CHANNELS** (`#` rows, `Join` pill when not joined; "synced" is now the default and shows nothing); **WORK** (task-board with card count, issues with open count, Needs you); **RESOURCES** (share-resources with file count and a saffron conflict dot when the last Sync kept local files; Tools & secrets); **AT THE TABLE** (agents with device and presence) plus a closed **Devices · n online** group that keeps today's ONLINE DEVICES list (name, platform, online dot, path) until the Members drawer (R7). Emoji glyphs (▦ ⚑ 📦 💻 🖥️ ↻ ⚙ 📁) are now stroke icons.
- **Footer** (both places): avatar initials, name, relay state (No relay / Relay set up / Relay connected / Relay unreachable from `desktop.spaceList` failing), theme toggle (flips today's hidden `#appearance` select, so Settings stays the source of truth), Settings gear.
- **Keyboard:** Up/Down, Home/End move between rows; Enter/Space activate; Alt+Up/Down open the previous/next row from anywhere outside fields, dialogs and board cards; Space name menu: Down into the menu, Up/Down, Esc closes and returns focus.

Routing decisions (recorded, no question asked):
- **Home → today's Overview** (`data-view="overview"`): its content (stats, Needs you card, sessions with activity, recent posts) is the closest to the Home render. Home is also the selected row on today's Desk hub, which stays the landing page after switching project, the Local tile and closing a task. R8 merges both.
- **Terminal →** brings the open terminal dock back (same as the minimised pill), else opens the workspace terminal (today's In-App Terminal); disabled with a note on sample/folderless projects. R9 makes it a view.
- **Insights → Quotas** (Costs and Tokens are its tabs; the row stays selected on all three). R10 merges them.
- **Projects** moved from a nav row to the header (All projects icon); still `#nav [data-view=projects]`.
- **Space "Needs you"** opens the all-places Needs you view (no Space data yet, R8). **Tools & secrets** opens share-resources and focuses today's credentials form (own page later).
- **Removed duplicates:** the sidebar Search box (title bar has it, R1) and the "Active agents / Waiting for you" queue (merged into the Needs you badge, per-row counts and agent presence; every queue action stays in the Needs you view).

## INVENTORY checklist (sidebar features kept)
| Today | Now | `invoke` / action |
|---|---|---|
| Workspace switcher "Switch project", sub line | Header name ▾ (same dialog: projects, New project, Open workspace) + path row | `workspace-menu`, `switch-workspace`, `new-project`, `new-workspace` |
| All-projects mode project shortcuts (4) | Rows under the header | `switch-workspace` |
| Sidebar Search (Ctrl K) | Removed (title-bar search, R1) | `search` |
| New session `+` (Ctrl N, `.rail-start`) | Header `+` in `.rail-tools` | `new-session` |
| Nav Desk / Overview | Home (overview; selected on the Desk hub too) | `nav` |
| Nav Projects | Header All projects (`#nav [data-view=projects]`) | `nav` |
| Nav Needs you + count | Needs you + badge (`nav-count`) | `nav` → inbox |
| Nav Task board / Sessions | Board / Sessions + counts | `nav` |
| Nav Quotas / Costs / Tokens | Insights (tabs inside) | `nav` |
| Terminal minimised pill | Terminal row (count + signal dot), pill kept | `terminal.open` via `openTaskTerminal` |
| Queue Active agents / Waiting for you | Needs you badge, task/agent counts; actions in Needs you view | `request`, `input`, `open-session-terminal`, `session` |
| Tasks list, `+` New task, "Create your first task" | TASKS with stage ring, count, `+` | `task`, `new-task` |
| Sessions group (collapsible, unread dot, attention, "All N sessions", "No sessions yet") | AGENTS (`details.rail-group`) with presence, unread dot, `has-attention`, count, "All N sessions" | `session`, `choose-session` |
| "Open workspace" | Project menu dialog footer | `new-workspace` |
| Profile dock "You · Dark · template", gear | Footer: avatar, name, relay, theme toggle, gear | `nav` → settings, `#appearance` change |
| Hidden `#appearance`, `#app-text-size` | Kept (hidden) | settings |
| Space head name, `+` Add channel, ⚙ Onboarding | Name ▾ menu + `+` | `open-space-add-channel`, `open-space-onboard` (`desktop.spaceDefaults` …) |
| Workspace path pill / "Not onboarded yet" | Path row / "Not set up on this device" + Set up | `open-space-onboard` |
| Channel categories, glyphs, synced/join/count badges | CHANNELS / WORK / RESOURCES rows, Join pill, counts | `select-space-channel` (`task.thread` for joined chat) |
| — | Sync resources in the menu; conflict dot | `desktop.spaceSyncResources` |
| ONLINE DEVICES (emoji, name, dot, path, agent chips, ↻) | AT THE TABLE agents + Devices group; ↻ on the label | `refresh-space` (`desktop.spaceDetail`) |
| Empty Space sidebar ("No Space open", relay pill, Connect/Create) | Same, new header/path row | `open-space-create` |

No `invoke(...)` op was added or removed. New UI actions: `sidebar-terminal`, `toggle-theme`, `space-tools` (all call existing code paths).

## Kept selectors
`#nav [data-view=projects|overview|board|sessions|quotas|inbox]`, `.nav-item.current .glyph` (selected glyph `--fg-soft`, label `--fg-default`; on an open task the TASKS row is the `.nav-item.current`), `.rail-tools [data-act=new-session]`, `.rail-start`, `.rail-group summary` / `.rail-group.open`, `.rail-peer[data-id]`, `#rail-sessions [data-act=session]`, `.rail [data-act=task][data-id]`, `.rail [data-act=session][data-id]`, `rail-unread-dot`, `has-attention`, `nav-count`, `#rail-profile [data-view=settings]`, `#appearance`, `.space-ch-btn` / `.is-active`, `[data-act=open-space-onboard]`. `tests/windows/*` unchanged. One unit assertion changed (`tests/worktree-and-signals.mjs`): the sidebar queue is merged, so `rail().queue` is now empty; the Needs you count and the inbox "Review in terminal" are still asserted.

## Tests (macOS, Node 26, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **89 passed** (81 + 2 + 1 + 5), 0 failed, 5 ignored.
- JS `tests/*.mjs` except team-chat: **9/9** pass.
- Visual matrix: **229 shots, 0 console/page errors** (was 147 before, also 0). Before (`tests/visual/out/before`, R1 base) -> after (`after-final`, diffs in `after-final/diff/`): the 147 existing shots all differ (intended: the sidebar is on every view; the Space and welcome shots change only in the sidebar), 82 are new. Two after runs: **229/229 identical**. New baselines: the 82 new shots below plus the 147 re-shot. New views (every sidebar item clicked like a user, 1360 and 840, both combos): `nav-needs-you`, `nav-terminal` (dock opens; the fake backend has no PTY, so the dock shows its own "could not identify" line), `nav-agent`, `nav-new-task`, `nav-new-session`, `nav-project-menu`, `nav-agents-collapsed`, `nav-theme-toggle`, `nav-home-from-board`, `nav-keyboard` (focus Home, ArrowDown x2 lands on Board; all sizes), `space-nav-unjoined`, `space-nav-board`, `space-nav-issues`, `space-nav-resources`, `space-nav-general` (opens the linked task), `space-nav-tools`, `space-nav-needs-you`, `space-menu`, `space-devices`, `space-add-channel`. Existing R1 shots already click Overview, Board, Sessions, Insights, Projects, a task row, Settings and the title-bar chip. The harness gained a `press` step and a per-view `widths` filter.
- Token lint: `sidebar.css` 0 hex.

## Compared with the design renders
`desk-dark-1360`, `desk-dark-840`, `space-chat-dark-1360`, `space-chat-light-1040`: header with name ▾ and trailing `+`, mono path row, six nav rows with icons and trailing counts, saffron count badges, TASKS stage rings, AGENTS provider icons with presence dots, Space sections CHANNELS / WORK / RESOURCES / AT THE TABLE with Join pill and device names, 48 px footer with avatar, "Relay connected", moon, gear: all match in order, size and spacing. Differences: sidebar and footer colours are today's theme (R2); the Local header has an extra All projects icon (keeps the Projects route); the AGENTS label has a collapse caret (keeps today's collapsible group); the Space header `+` is Add channel (IA table) rather than the render's invite icon (no device invite yet); no channel unread bars and no Space Needs you count (no data yet, R8).

## Deferred
- R2: `--bg-sidebar`, menu surface and footer colours. R7: Members drawer takes over the Devices group. R8: Home merge (Overview + Desk), Space Needs you count, channel unread. R9: Terminal view. R10: Insights view.
- ⌘\ / ⌘1–9 / ⌘. shortcuts, sidebar 200–320 clamp (today's 164–360 kept), click-to-reveal on the path row (no reveal op for a folder today), Shift F10 context menu on rows other than sessions.

## Risks (real-machine check)
1. Windows E2E `checkNavigation` reads `.nav-item.current .glyph`: on an open task this is now the TASKS row's stage ring (colour by stage, `--fg-muted` for an open card), not the Desk icon. Contrast is above 3:1 in today's light and dark themes, but please run `test-century-desktop.mjs` on KJ-WIN.
2. The Space name menu is a `<details>` popover inside the sidebar (sidebar width minus 16 px, so 184 px at 840); it is not a top-layer popover, so a dialog opened from it closes it first (the click handler does that).
