# Loki → Thor: W3 Windows pass over wave 2

Branch `loki/w3-windows`, from `feat/spaces-channels` @ `d3488ac`. I read every wave-2 change (#27 to #33, `git diff f8372b2..d3488ac`) for Windows risks, fixed what was real, and added a Windows E2E for the wave-2 features. CI on `windows-2022` is the real Windows check; the items at the end need KJ-WIN.

## Risks found and fixed
1. **Ctrl shortcuts on a Thai keyboard layout.** With Ctrl (or ⌘) held, WebView2 and Chrome report the layout's character in `e.key`. On Thai Kedmanee the K key gives `า`, so Ctrl K, Ctrl N, Ctrl , and Ctrl Shift M/A never fired while Thai was the active layout.
   - Fix: `shortcutKey(e, key)` in `ui/visuals.js`. A Latin `e.key` still decides, so Dvorak and AZERTY users keep the letter printed on the key. Any other character falls back to the physical key (`e.code`).
   - Used by: Ctrl K, Ctrl N, Ctrl , (app.js), Ctrl Shift M (members.js), Ctrl Shift A (needs.js), Ctrl Z and Ctrl Shift N (board.js), Ctrl S (space-work.js).
   - Tests: `tests/search-palette.mjs` covers the vectors (Thai, Russian, IME `Process`, Dvorak). The Windows E2E presses Ctrl + K with `key: "า"`; that step fails without the fix (checked locally).
2. **CRLF in synced Space files.** A file that differs from the Space only by line endings (git `autocrlf`, or a Windows editor) counted as a local edit. The sync kept it as a conflict, and the conflict diff showed every line as changed.
   - `spaces.rs` `sync_file`: the same text with other line endings is Unchanged, and the file as it is on disk counts as synced. "Unchanged since the last sync" now also accepts the recorded text saved as LF or as CRLF. A real edit saved with CRLF is still a conflict.
   - `ui/space-work.js` `lineDiff` splits on `\r?\n`.
   - Tests: `line_endings_alone_are_not_a_local_edit` (Rust, runs on every OS) and `tests/resources-conflicts.mjs`.
3. **Space file names Windows cannot hold.** A Space file such as `docs/what?.md`, `docs/con.md`, `docs/notes.` or `docs/COM1.log` made the write fail on Windows, and that error aborted the whole sync. Device names open the device, not a file.
   - On Windows these files are now skipped and listed in `report.skipped`. macOS behaviour is unchanged.
   - Tests: `windows_portable` is tested on every platform, together with the drive-letter, UNC, `\\?\` and ADS (`a.md:stream`) cases that `is_safe_rel_path` already refuses. The `#[cfg(windows)]` test `a_windows_sync_skips_names_windows_cannot_hold` runs in CI.
4. **Caption buttons under the expanded file preview.** `#artifact-reader` is a modal dialog. While it was open, the custom minimize / maximize / close buttons were inert, because only `#modal` was followed.
   - The caption now follows the reader too, the same way it follows `#modal`. Checked locally under a Win32 user agent: the caption moves into the reader as a popover and returns to the title bar when the reader closes.
   - All wave-2 dialogs (palette, channel settings, message edit, task delete, assign) use `#modal`, and the E2E asserts that the caption sits above the palette and above the task-delete dialog. The members drawer and the task menu are not modal.

## Checked, no change needed
- **Rebind and onboarding** compare workspace ids, not paths. `workspace.create` canonicalises the folder and strips `\\?\` (and `\\?\UNC\`), so an onboarding retry finds the same workspace.
  - Residual: the stored `localWsPath` keeps the typed form. A custom base typed as `C:/x` gives `C:/x\space-ws`. It works, but it shows mixed slashes in the pinned brief. I did not change it, because the e2e-real flows compare that string.
- **The UI folder label** splits on `[\\/]`. Search escapes `\` in `LIKE` and never builds FTS syntax from input.
- **Notifications:** plugin 2.8.1 sends toasts under the PowerShell AUMID when the exe is under `target\release`, and under `dev.century.desktop` otherwise. Sound `"Default"` maps to the WinRT default sound, and no sound means silent. `on_action` reports clicks on Windows.
- **Taskbar:** `set_overlay_icon` shows a coral dot, and 0 clears it.
- **Task delete** runs SQL in one transaction and touches no files or worktrees, so there is no Windows file-lock path. A deleted card's sessions and their worktrees stay.
- **WebView2:** `:popover-open` and `showPopover` are already used by the caption code; WebView2 is Chromium 114 or newer. The palette ignores Enter while `isComposing`.

## New Windows E2E (`windows-ui` job, one more step, about 40 s)
`tests/windows/test-century-wave2.mjs` launches the release `Century.exe`. It uses the same isolation as the smoke test (temp APPDATA, board DB and WebView2 profile) and no relay. The flows live in `tests/windows/wave2-flows.mjs`:
- The project path from a Windows temp folder is canonical: a drive letter, no `\\?\` prefix, no 8.3 short name.
- **Ctrl K palette:**
  - A real Ctrl+K key event opens it, with focus in the box. The caption buttons sit above it as a popover.
  - Commands show `Ctrl` keycaps.
  - Esc closes it.
  - The title-bar box opens it. An English query, then arrow keys and Enter, opens the card.
  - Ctrl K on the Thai layout (`key: "า"`) opens it, and a Thai word finds the Thai card with the match highlighted. Ctrl K toggles it closed.
- **Archive, restore, delete:**
  - Archive from the card's "…" menu: the Undo toast appears.
  - Restore from Board › Archived.
  - Delete from the right-click menu, through the confirm dialog (the caption stays above it). The card is gone from the snapshot and from `task.get`.
- **Unread and badge:**
  - An agent's `century-board post "@You …"` counts as 1 unread with 1 mention, and `unread.mark` clears it.
  - A `century-board ask --for you` (Thai body) shows 1 on the Needs you chip.
  - `desktop.badge` sets and clears the taskbar overlay on the real window.
- **Settings › Notifications:**
  - 5 type switches, with finished turns off by default.
  - "Taskbar badge" and "Windows notifications" labels.
  - Quiet-hour inputs.
  - A switch saves to `localStorage`.
  - **Send test** reaches the plugin and reports "Test notification sent."
- At the end, the caption close button is back in the title bar and closes the app with exit code 0.

**No Space relay on Windows CI.** `test-team-desktops.mjs` runs the TLS team gateway (`tools/century-team.mjs`), not the Space relay. Channel rename and message edit are covered by `tests/e2e-real` (macOS). Running `wrangler dev` on the Windows runner is possible but would add `npm ci`, about a minute.

**Run locally without Windows.** The same flows passed 9 runs in Chrome against `century-e2e-host`, with the e2e-real bridge, plus 2 runs under a Win32 user agent for the Windows-only assertions. The first version had a race: it opened a card created via `invoke` before the window had refreshed. The flows now wait for the sidebar rows.

## KJ-WIN real-machine checklist
1. **Toasts from `target\release\Century.exe`:**
   - Settings › Notifications › Send test shows a toast (attributed to Windows PowerShell).
   - Clicking the toast focuses Century and opens Needs you.
   - With Sound off, the toast is silent.
2. **Toasts from an installed copy (NSIS):**
   - Toasts show as Century (the Start-menu shortcut must carry the AUMID `dev.century.desktop`).
   - Focus Assist / Do not disturb holds them.
3. **Taskbar overlay:**
   - A question for you puts a coral dot on the taskbar button. Answering it clears the dot.
   - Turning off "Taskbar badge" clears it.
4. **Thai keyboard (Kedmanee) active:**
   - Ctrl K, Ctrl N, Ctrl , and Ctrl Shift M (in a Space channel) work.
   - Typing Thai in the palette finds Thai cards and messages.
   - With a Thai IME, if KJ uses one, Enter during composition does not open a row.
5. **Caption:**
   - With the palette, the channel settings dialog, and the expanded file preview open, minimize, maximize and close work.
   - Window drag still works from the title bar.
6. **ConPTY:** not changed in wave 2. A quick in-app terminal open, type and close is enough, because the notify refresh runs more often while hidden.
7. **CRLF:**
   - Edit a synced `docs/*.md` in Notepad (CRLF) without changing the text. Sync resources shows no conflict.
   - Change one line. The conflict diff shows only that line.

## Gate (macOS)
- `cargo test --locked`: all pass (lib 144 passed).
- `node tests/*.mjs` except team-chat: all pass.
- `node --check tests/windows/*.mjs`: clean.
- `node tests/e2e-real/run.mjs` with Chrome UI flows: 63 passed, 0 failed.
- Visual matrix: 1428 shots, 0 console or page errors.
