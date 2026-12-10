# PR: W2 notifications and unread state (`loki/w2-notify`)

So KJ notices when agents need him without watching the app. Base: `feat/spaces-channels` @ `f8372b2`. Before this PR Century had no OS notifications, no dock/taskbar badge and no unread state (only the title-bar Needs you chip and terminal output "unread" dots).

## What
### Native notifications (macOS + Windows)
- Tauri's official **`tauri-plugin-notification` 2.8.1**, pinned `~2.8.1` so it builds against the locked `tauri 2.12.7`. `Cargo.lock` only gains crates: the plugin, `notify-rust`, `mac-notification-sys`, `tauri-winrt-notification` and the Linux-only `zbus` tree. No existing crate changes version. **No new capability:** the UI never calls the plugin's JS commands. Everything goes through the existing `dispatch` command.
- New ops (handled in `src-tauri/src/lib.rs` → `src-tauri/src/notify.rs`):
  - `desktop.notify {kind,title,body,target?,sound?}`: `kind` is one of `needs|mention|assigned|conflict|turn|test`. The title is cleaned to one line (≤120 chars), the body to ≤400, and `target` is a ≤2 KB object. A last-line **rate limit** allows 8 per rolling minute. Sound on uses the system default sound; off sends a silent notification on both OSes.
  - `desktop.badge {count}`: the **macOS dock badge** (`set_badge_label`, "99+" past 99). On **Windows**, a coral dot **taskbar overlay** (`set_overlay_icon`), because unpackaged Win32 apps have no numeric badge API. 0 clears it.
  - A **click** on a notification (the plugin's `on_action` "tap", supported on macOS and Windows in 2.8.1) unminimises and focuses the main window. It then emits `century-notification-open` with the stored target, and the UI opens the item: the channel conversation scrolled to the post, the Needs you queue with the item selected, the Space board/issue/resources, or the session.
  - The headless E2E host records instead of showing: `desktop.notifyLog` returns the notes and the badge.
- What notifies (`ui/notify.js`; the first load is a baseline, so only changes after it notify):
  - a new **Needs you** item: an approval, a question to you, or a terminal waiting.
  - an **@mention of you** in any conversation: `@You` or your display name, outside code, case-sensitive like the thread highlight. It counts posts by agents and people on other devices, never your own posts.
  - a **card or issue assigned to you**: Space details are rechecked every 90 s, plus the open Space on every refresh.
  - a **sync that kept files** changed on this computer.
  - an **agent finishing a turn**: opt-in, off by default.
- **Suppression:** nothing is sent when the window is focused and the item is already on screen. Nothing is sent in quiet hours or for types that are turned off.
- **Coalescing:** events are held for 1.2 s after the latest one, at most 4 s after the first. One or two events go out one by one. A larger burst becomes one summary ("4 updates in Century", "1 need you · 2 mentions · 1 finished turn") that opens the most important item.
- The app pauses its refresh while hidden, so `notify.js` refreshes every 15 s while the window is hidden. Notifications still arrive when Century is minimised.

### Unread state (per device)
- New `store/read_marks.rs` and table `read_marks(task_id, seq, updated_at)` (`CREATE TABLE IF NOT EXISTS`, no schema version bump):
  - `unread.counts {names, taskIds?}` → `{tasks:{taskId:{unread,mentions,readSeq,lastSeq,firstUnreadSeq}}}`
  - `unread.mark {taskId, seq?}`
- The marks live in this device's board file only.
- A conversation seen for the first time starts read, so joining a channel does not show its whole history as unread.
- Marks only move forward. Your own posts (no session, author "You") and Century notes never count. Space relay posts from another device (author "You · <device>") do.
- **Space sidebar:** joined chat channels show bold + the unread count, or an accent **`@N`** badge for mentions (`.has-mention`). The tooltip adds "3 unread · 1 mention".
- **Server rail:** a dot on a Space pill with unread posts, and an accent number for mentions.
- **"New messages" divider** (accent hairline) before the first unread post by someone else. It stays put while you read. After you come back to the window it moves to the next unread run.
- **Channel mute** (w2-channels, PR #29): reads the same per-device key as `isChannelMuted()` (`century-muted-channels`). This works whether #29 merges first or second, and before #29 nothing is muted. A muted channel shows no unread highlight or count and does not count toward the rail dot. It sends no finished-turn notifications, but an **@mention of you still shows and notifies** (Slack-like).
- **Mark as read on view:** a conversation is marked read when it is open in a focused window.

### Settings › Notifications (R10 layout)
- New section between Appearance and Agents (bell icon, added to `visuals.js`).
- **Notify me about:**
  - one switch per type; **Agent finished a turn** is off by default.
- **Delivery:**
  - **Sound** switch.
  - **Dock badge** switch (on Windows: **Taskbar badge**).
  - **Quiet hours** with from/until time inputs and a switch. The window can wrap midnight, and the badge still updates during quiet hours.
- **Test notification** sends one notification now and reports "sent" or "too many this minute".
- All text has Thai.
- Prefs live in `localStorage` (`century-notify-v1`), per device.

## Files
- New: `src-tauri/src/notify.rs`, `src-tauri/src/store/read_marks.rs`, `src-tauri/src/store/tests/read_marks.rs`, `ui/notify.js`, `ui/notify-prefs.js` (prefs + panel, no app imports), `ui/unread.js` (pure helpers + mute check), `ui/notify.css`, `tests/notifications.mjs`.
- Small edits to shared files:
  - `lib.rs`: plugin, `outbox`, two ops, headless record, click listener.
  - `controller.rs` +3: two `unread.*` arms. They return early, so reads never wake the board worker.
  - `store.rs` +4.
  - `app.js` +7: install, plus `afterRefresh()` after each refresh.
  - `settings.js` +4.
  - `spaces.js` +9: row and rail marks.
  - `views.js` +4: the divider.
  - `index.html` +1, `visuals.js` +1: the bell icon.
  - `tests/insights-settings.mjs`: the page list now includes notifications.
  - `tests/e2e-real/ui.mjs`: new step.
  - `tests/visual/{fixtures,shoot}.mjs`: new scenes.
- Every `invoke` and Windows E2E selector is unchanged.

## Tests
- `cargo test --locked` (lib):
  - `notify` validation, cleaning, badge bounds and labels, the rate limit, the headless record and the overlay dot.
  - The read-marks mention regex (code, e-mail, case, special names).
  - Store unread/mark: first sight, own/system posts, relay posts from another device, monotonic marks, persistence after reopen, and errors.
  - The headless device records notifications.
- `node tests/notifications.mjs`:
  - prefs validation and quiet hours across midnight
  - mention rule, event detection for each type and the baseline
  - Thai strings
  - assignment/conflict events
  - coalescing, visibility
  - sidebar/rail marks, and the divider in `threadRows` (once, new group)
  - the Settings panel (en + th)
- All other `node tests/*.mjs` pass except `team-chat`; `ops-contract` passes with 86 UI ops.
- `node tests/e2e-real/run.mjs`: 38 passed. New step: device B posts `@You …` into #general while A's UI is on #task-board. Then:
  - A's #general row turns unread with an `@1` badge.
  - `desktop.notifyLog` on A has a `mention` note targeting A's #general.
  - Opening #general shows the "New messages" divider and marks it read.
- Visual: new scenes `notify-settings` (+ Thai and quiet-hours-on), `notify-unread-sidebar` and `notify-new-divider`, in Black, Graphite and Light, with 0 console errors.

## Needs a real-machine check
- **macOS:** the banner appears under the "Century" identity (a non-bundled dev binary may post as Terminal or not at all). The click focuses Century and opens the item. The dock badge shows the Needs you count.
- **Windows:** toasts from `target/release/Century.exe` show under the PowerShell app id, because the plugin sets `dev.century.desktop` only outside `target/`. From an installed copy, the AUMID must be registered (Start-menu shortcut) or toasts may not show. Also check click activation and the taskbar overlay dot.
- On macOS and Windows the plugin keeps one waiting thread per shown notification until it is clicked or dismissed. The 8-per-minute limit and coalescing bound this.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
