# PR: Rework R9, the Terminal (`loki/rework-r9-terminal`)

Row R9 of `docs/design-system/02-rework-build-plan.md`. Design: `century-brand/app-redesign/` (COMPONENTS.md "Terminal", "Tabs", "Empty state", "View header"; IA.md §2 Terminal, §3 ⌃` and ← →, §5 platform chrome; INVENTORY.md §2.8; renders `terminal-*`, `terminal-exited-*`, `task-term-*`). Base: `feat/spaces-channels` @ `349b524` (R1–R5 merged).

## What
The modal terminal dock becomes the **Terminal view** and the **in-task terminal panel**. It is still one `#terminal-dock` `<dialog>` with the same resident xterm screens, now opened with `show()` (non-modal, so the app stays usable and the Windows caption buttons stay in the title bar) and placed in the main column (`#app-shell > .frame`, outside `#page`, so no repaint or the `workbench-actions.js` `#page` overwrite can touch it). `task-terminal.js` keeps every `terminal.*` call, the read loop, chunked input, resize and fit unchanged; the new pure helpers are in `ui/terminal-view.js`.

- **Where it shows.** The app calls `placeTerminal({view, taskId})` after every paint. `view === "terminal"` → the dock fills the main column (`.frame[data-term=view]`, `#page` hidden). In a task with the panel open → the dock sits under the conversation column only (the right drawer keeps its full height), 42 % of the column (160–420 px); the reading column pads its bottom by the same height so the composer stays above it. Anything else → the dock closes (the screens and their PTYs stay).
- **Opening.** From a task (header Terminal, Card tab Open terminal, `/terminal`, ⌃`) the terminal opens as that task's **panel**. From anywhere else (sidebar Terminal row, Home / Projects "Open terminal", Sessions "Open / Start / Review in terminal", Needs you, In-App Terminal, a new In Century session) it opens the **Terminal view**. Expand (panel) → Terminal view; Hide / Esc (view) → back to where the view was opened from (the task, with its panel, or the previous view).
- **Terminal view** (new app view `terminal`, crumb "Terminal", sidebar row current): 44 px tab row (signal dot + name; selected tab ringed; `+` new shell in this project), status ("● Needs input / Working / New output / Connected / Starting… / Shell exited / Closing… / Could not start"), **End shell / End agent** (danger text, one click as today), Hide. 36 px quick bar: "Quick launch" + provider icon and the command (`agy claude codex opencode pi grok`), "Board" + Thread / Members / Steps / Inbox. Screen on `--bg-term` (graphite in every theme). Exited / failed: a bottom banner ("The shell exited." / "The agent exited. Its transcript stays on the session." / the backend's error) with the primary **Start new shell**; End becomes **Close tab**.
- **Empty state** (Terminal view with no terminal, e.g. after ending the last shell): "No terminal open", one line, **Open terminal** (or **Attach folder** for a folderless project) and **Sessions**.
- **Panel** (36 px header): tabs (the selected one reads "● Fix WebView2… · needs input"), status, End, Expand, Close; no quick bar (Expand for it).
- **Minimised restore pill** removed, as INVENTORY says: the sidebar **Terminal** row carries the count and the signal dot (R3), and is now `aria-current` on the view.
- **Terminal colours** are tokens in `task-terminal.css` (`--term-bg/fg/muted/cursor/selection` and the ANSI black, red, green, yellow, blue, white + bright from palette primitives; magenta and cyan stay xterm's). Fixed a black band under the last row (`xterm.css` paints `.xterm-viewport` `#000`).

### Keyboard
- **⌃` / Ctrl `** in a task toggles the panel (works with focus in xterm, captured before the shell sees it; never typed into the shell); with no terminal yet it opens the task's shell. Hiding returns focus to the composer.
- **Esc** unchanged: inside the terminal text it goes to the shell; on the terminal chrome it hides (view → back, panel → closed).
- **← →** on the tabs (roving tabindex, as today). The terminal keeps keyboard capture (`keydown` stops at the dock, as before).
- Cursor blink off with reduced motion (as before); no new motion.

## INVENTORY checklist (§2.8 Terminal)
| Today | Now | `invoke` / action |
|---|---|---|
| Modal dock dialog over the app | Terminal view (main column) + task bottom panel, same `#terminal-dock`, non-modal | – |
| Header "Terminal · ws / title" | Crumbs "ws › Terminal"; the caption stays as the dialog's screen-reader label | – |
| Status Starting… / Connected / Shell exited / Closing… / error | Status with dot (+ Needs input / Working / New output from the live signals); full error text in the banner | `terminal.read` |
| Tabs with signals (attention / unread / working), ← → | Same, dot before the name; ended tabs grey | – |
| Quick launch pills (agy, claude, codex, opencode, pi, grok) | Same commands, provider icon + command | `terminal.write` |
| Board pills (Thread, Members, Steps, Inbox) | Same | `terminal.write` |
| End shell / End agent | Same (one click, as since the P0/P1 blind-test fix; "Close tab" once ended) | `terminal.close` |
| Start new shell | Banner primary button | `terminal.close` + `terminal.open` |
| Close tab | End button when exited / failed | `terminal.close` |
| Minimize | Hide (view, Esc) / Close panel (panel, Esc, ⌃`) | – |
| Minimised restore pill ("Needs input · title", "Terminals · N working") | Sidebar Terminal row count + signal dot (merged, R3) | `sidebar-terminal` |
| Error copy (renderer, shell, interrupted, scrolled-out) | Same strings (banner / toast / in-terminal line) | – |
| Typing, paste, resize, fit, read loop, visibility pause | Unchanged | `terminal.write`, `terminal.resize`, `terminal.read` |
| Open from card / session / workspace / new session / model restart | Same entry points; task → panel, elsewhere → view | `terminal.open`, `reattachTaskTerminal` |
| – | Terminal view empty state | `workspace-terminal`, `attach-project`, `nav` |
| – | `+` new shell in the tab row | `workspace-terminal` |
| – | ⌃` toggles the panel | `task-terminal` |

No `invoke(...)` op was added or removed; no Rust change. The open call is still sent after the screen is fitted (measured: `cols`/`rows` from the view, not 80×24).

## Kept selectors
`#terminal-dock` (a `<dialog>`, `.open` true while shown), `[data-terminal-state]` (`starting / running / exited / failed`), `[data-terminal-task]`, `[data-terminal-action=minimize|end|restart|cancel-end|select]`, `.terminal-tabs [role=tab][data-terminal-task][data-signal]`, `.terminal-screen[role=tabpanel]:not([hidden]) .xterm-helper-textarea`, `.terminal-screen` text content, `.terminal-quick-bar .terminal-quick-pill[data-quick-launch][data-quick-cmd]`, `.terminal-status[role=status]`, `.terminal-control`. **No Windows test changed.** `tests/windows/command-center.mjs` (open from the card's Card tab → panel; Minimize; open from Home → view; tab click; End ×4; `!open` at the end) was replayed against the fake PTY in `tests/terminal-view.mjs`. New: `.terminal-tab`, `.terminal-new`, `.terminal-exit`, `[data-terminal-action=expand]`, `#terminal-dock[data-mode=view|panel]`, `.frame[data-term]`, `#page .tv-empty`. Removed: `.terminal-restore` (no test used it).

## Shared files (kept small)
- `ui/app.js`: `views.terminal`, `placeTerminal()` after paint, `openTerminalView` / `leaveTerminalView` / `configureTerminal`, `task-terminal` body moved into `openTaskShell()` (same check), `sidebar-terminal` opens the view, and the Windows caption `followDialog` no longer moves the caption buttons into the terminal (it is not modal).
- `ui/views.js`: crumb name `terminal` and `current` on the sidebar Terminal row (2 lines).
- `ui/architectural.css`: the old `.terminal-quick-*` block moved to `task-terminal.css`.

## Tests (macOS, Node 26, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **89 passed** (81 + 2 + 1 + 5), 0 failed, 5 ignored. No Rust change.
- JS `tests/*.mjs` except team-chat: **12/12** pass, including the new `tests/terminal-view.mjs`: placement, panel height, status / phase / End / banner copy, quick-launch commands (PowerShell `$env`), empty state with `esc()`; with `CHROME_PATH` set it also drives the real app with a recording fake PTY: sidebar → view (non-modal, in `.frame`, crumb, `aria-current`), monospace 13 px cells, fitted `terminal.open`, `terminal.read`, `terminal.resize` on a window resize, typed keys → `terminal.write`, quick launch / board command writes, Esc inside xterm stays in the shell, Esc on chrome goes back, sidebar brings it back without a new `terminal.open`, task → panel as wide as the conversation column under the composer, ← →, Ctrl+` hides (not typed into the shell, focus to the composer) and shows, Expand → view → Hide → task with panel, End ×2 → `terminal.close` for both and the dock closes, empty state; Windows: caption buttons stay in `#caption-slot`, dock below the title bar; 0 console errors.
- Visual matrix: **636 shots, 0 console/page errors** (base 576, also 0). Before (`349b524`) → after: 570 identical, 6 changed, 60 new. Changed = `nav-terminal` only (all six: the sidebar Terminal row now opens the Terminal view instead of the modal dock; the base shot showed the dock with "could not identify this task's shell" because the old fake backend had no `terminal.open`). No other view moved. A second run of the 66 terminal shots: **66/66 identical**.
- New baselines (60, in mac-dark, mac-graphite and win-light; `terminal`, `terminal-tabs`, `task-term` at all three sizes, the keyboard / reopen / back shots at 1360, the rest at 1360 and 840): `terminal` (sidebar → view, project shell), `terminal-tabs` (task terminal needing input + project shell), `terminal-exited` (banner + Start new shell), `terminal-failed` (backend refuses: status + banner), `terminal-empty` (last shell ended), `terminal-keyboard` (tab focus ring), `task-term` (panel), `task-term-hidden` (Ctrl+`), `task-term-reopen` (Ctrl+` from the composer), `task-term-back` (Expand, then Hide back to the task). The fake backend now answers `terminal.open/read/write/resize/close` (`fixtures.mjs` `TERM_OUT`, modes `attention` / `exited` / `fail`); the harness `press` step knows the backquote.
- Token lint: `task-terminal.css` 0 hex, 0 rgb, 0 `!important`.

### After merging R8 (#14) and R10 (#15)
`feat/spaces-channels` merged in. `fixtures.mjs` `initScript` keeps `rich`, `insights` and `termMode` (the terminal signals sit on top of the rich snapshot); `shoot.mjs` keeps `homeViews()`, `insightsSettingsViews()` and `terminalViews()`. R8's Home Agents row terminal buttons, the Home "Terminal" button and Needs you "Review in terminal" use the same `open-session-terminal` / `workspace-terminal` actions, so they open the Terminal view; two new shots cover them: `terminal-from-home` (1360, 840) and `terminal-from-needs` (1360). Gate after the merge: JS **14/14** (team-chat excluded; `terminal-view.mjs` with its Chrome part), visual **876 shots, 0 console/page errors**; no Rust change, so cargo was not rerun (89 before).

## Compared with the design renders
`terminal-dark-1360`, `terminal-light-1360`, `terminal-exited-light-1360`, `task-term-dark-1360`: tab row with dots, selected ring and `+`; End agent in danger text and the panel icon at the right; quick bar with provider icons and commands, Board commands; graphite screen in Light too; exited banner with info icon and the primary Start new shell; panel under the conversation only, with the drawer full height, "● name · needs input", Expand and Close. Match in order and size. Differences:
- The status sits in the tab row (right, before End) rather than at the end of the quick bar, so the panel (no quick bar) has it too.
- Tabs have no per-tab ×: End / Close tab does that (avoids ending an agent with a stray click).
- Tab names are today's titles (task title, session name, "project · Terminal"); the render's "Jackal · caption overlap" / "Shell · ws" naming needs a session-to-task label the dock is not given.
- Terminal text is 13 px with xterm's line height 1.0, not 12.5 / 1.55: TUIs (Claude, Codex) draw boxes that break with extra line height, and 13 px keeps today's cell metrics.
- The saffron "Allow command?" box in the render is the agent's own TUI output, not Century UI.
- Crumbs are R3's generic "Projects › ws › Terminal".

## Deferred
- Panel height drag (a divider like the inspector's); the height is 42 % for now.
- A Terminal view inside a Space (terminals are Local).

## Risks (real-machine check)
1. **Windows (WebView2 + ConPTY):** run `tests/windows/command-center.mjs` on KJ-WIN: the card shell now opens as a panel and the Home "Open terminal" as the view; selectors are unchanged. Check the caption buttons stay clickable with a terminal open (they no longer move into the dock), and that Ctrl+` (some keyboard layouts send another key for `) toggles the panel and is not typed into PowerShell.
2. **WKWebView:** typing, IME and paste into xterm in the non-modal dock; Esc in vim / Claude still reaches the shell; ⌃` on a JIS / non-US layout.
3. **Resize:** dragging the window and the inspector divider with the panel open should refit (ResizeObserver on the screens and the reading column) and send `terminal.resize` once per change.
