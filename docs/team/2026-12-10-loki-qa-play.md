# Loki: QA play session (Century as a real user, two devices)

Branch `loki/w2-qa-play`, from `feat/spaces-channels` @ f8372b2. KJ's ask: "try it, play with it, test it".

## How

`tests/e2e-real/play.mjs` is a play driver on top of the real-use harness (`docs/team/2026-12-10-loki-e2e-real-use.md`). It starts:

- a local relay (`wrangler dev`, throwaway secret and cert);
- two real windowless backends (`century-e2e-host`, temp `HOME` and `CENTURY_DB`);
- the real `ui/` for device A (and B on demand) in headless Chrome for Testing.

It then listens on `127.0.0.1:47900`. Each `POST /run` body runs with helpers in scope: `click` (a real mouse click at the element centre, which reports when something covers it), `drag`, `key("Meta+K")`, `type`, `fill`, `shot`, `size`, `prefs` (theme, language, accent, density), `focused`, `overflow`, `relayStop` / `relayStart` (same port and secret), and `seed` (runs the backend flows). `--script file.mjs` runs a journey file and exits non-zero when a step throws or the console reports an error. A hung renderer fails the step after 20 s.

```bash
CHROME_PATH=... CARGO_TARGET_DIR=... node tests/e2e-real/play.mjs --no-build
curl -s localhost:47900/run --data-binary 'await click("[data-act=intro-next]"); return shot("intro-2")'
```

Screenshots are in `/tmp/w2-qa-play/NNN-<device>-<name>.png`. That folder is outside the repo; the paths below refer to it.

### Journeys played

- First run: intro 1–3 by mouse and Tab, then the Welcome.
- Connect: an empty submit, an `http://` URL, a wrong secret, then the right secret.
- Create a Space, then the 4-step setup wizard on A (English, Black, 1360). The same on B (Thai, Light, 840, custom folder).
- `#general` chat, including an `@mention` typed on B, picked from the popup and posted with ⌘↵. A receives it.
- Board:
  - B adds cards while A watches;
  - ⌘⇧N new card with a long title;
  - a real mouse drag to In progress;
  - Alt+→ and the `m` move menu with Esc.
- Issues: new issue modal (Tab, ⌘↵), then status Open → Investigating → Fixed, then filters.
- share-resources:
  - new file → edit → ⌘S;
  - a local edit plus a newer version from B gives a conflict;
  - the conflict diff.
- Members drawer (open, Esc), ⌘K search, Esc.
- Relay down mid-session: post, switch channel, refresh. Then relay back, and the queued post reaches B.
- Settings: Appearance, Graphite, Jade accent. The Local pill from Settings.
- Local Home, Insights, Needs you.
- Sweep: chat, board, issues and resources at Graphite 1040, Light 840 and Black 840 Thai.
- Tab order inside a modal.

## Findings

Severity: **High** = wrong or misleading behaviour, or data at risk. **Med** = a broken path or an obvious rough edge. **Low** = polish.

| # | Sev | Finding | Steps | Shot | Fixed? |
|---|---|---|---|---|---|
| F1 | High | **A wrong relay secret is accepted.** Connect said "Cloud Relay connected and saved" and showed "Relay connected", then every Space call failed with "Invalid relay access secret." and the Welcome had no way back. | Welcome → relay URL + wrong secret → Connect | 009, 010 | Yes. `relay-check` also does an authenticated `GET /v1/spaces` with the secret (the typed one, or the saved one when the field is empty), so Connect fails with "Invalid relay access secret.". `tests/e2e-real/flows.mjs` relay step |
| F2 | Med | **The Welcome after Connect was a dead end.** With a bad or old relay there was no way to change it without finding Settings. It also said "Relay connected" twice. | after F1 | 010, 012 | Yes. "Change relay" on both relay-ready states, and the duplicated sentence is gone. `tests/qa-play.mjs` |
| F3 | Low | The Workspace folder placeholder said `century-jang-ws` whatever the Space was called. An empty description was sent as `""`, so the relay default never applied (already noted in the e2e doc). | Welcome → type "Launch Crew" | 012 | Yes. The placeholder follows the name, using the relay's slug rule (`launch-crew-ws`). An empty description is omitted |
| F4 | Low | The avatar for a post relayed from another device read **"Y·"** (initials of "You · Play Mac B"). | B posts → A's `#general` | 033 | Yes. The initials come from the person part only. `tests/qa-play.mjs` |
| F5 | Med | **Duplicate agent names across devices.** Setup on B proposed `Claude-LC`, the same as A's agent, so `@Claude-LC` was ambiguous. | B: Set up → step 4 → Claude | 029 | Yes. The default name skips names already at the table or local (`Claude-LC-2`). `uniqueAgentName`, tests |
| F6 | Med | **Placeholder copy and emoji on the Space page.** "Open Onboarding Wizard (./xxx-ws/)" appeared next to "Start Onboarding" (two buttons for the same thing). The agent picker had "(Same Workspace ✅)" / "(Other project ⚠️)". "./xxx-ws/" also appeared in the Create Space dialog. | open a Space not set up here | 014 | Yes. "Set up on this device" (one button). "Run setup again" (secondary) once set up. Text tags instead of emoji. Thai kept and updated |
| F7 | High | **The conversation header broke at 1360 with the drawer open.** `.live-toolbar` (`flex-wrap: wrap`) wrapped the 44 px header: the title was pushed to the top edge, the actions spilled over the roster, and then the title ellipsized to "gene…" while the topic kept its width. | onboard → `#general` | 019, 020 | Yes. One row (`nowrap`), and the topic yields first (`flex: 1 1 0`) |
| F8 | Med | Breadcrumbs ran into the search field ("share-resources" touching "Search Century"). Local views cut to "Projects › Launch… › Qu…". | `#share-resources`; Insights | 050, 082 | Yes. 16 px clear of the search. Parents shrink before the current place. The Projects crumb is its icon (name kept as label and title) |
| F9 | Med | **Toasts covered controls.** The sync notice held the full temp path and its Review button over the Use theirs / Keep mine bar of the diff. Long toasts had no max width. | sync with a conflict → open diff | 057 | Yes. The notice names the folder (`launch-crew-ws/`), has a max width of 480 px, is hidden when a diff opens, and focus moves into the diff. `tests/spaces-sync.mjs` |
| F10 | Med | **Relay down showed raw Node errors** ("connect ECONNREFUSED 127.0.0.1:20904"), and the footer kept saying "Relay connected". | stop relay → refresh a channel | 064 | Yes. The bridge maps socket errors and timeouts to "Can't reach the Cloud Relay at host (CODE). Check your connection or the relay URL. Work on this computer is kept." The Space poll turns the footer to "Relay unreachable" and back |
| F11 | High | **Other devices' changes never appeared.** Cards, issues, channels and "At the table" were only reloaded on your own actions, so B's card stayed invisible on A until a manual refresh. | A on task-board, B adds a card, wait 12 s | 036 | Yes. While a Space is open the UI polls `desktop.spaceDetail` every 10 s. It repaints only on a change, and never while a dialog is open or a page field has focus. E2E UI step "a card B adds shows up on A without a refresh" |
| F12 | Med | **Keyboard focus dropped to `<body>` after any locked action**, for example the issue Status select (`locked()` disables the control). | issue → Status → Investigating | 048 | Yes. Focus goes back to the control or its repainted twin |
| F13 | Low | Toasts in Thai mode were English (relay connect, Space created, channel, card, issue, sync, secrets). | B in Thai | 024 | Yes for the Space/relay toasts (`tr()` helper). The rest is listed below |
| F14 | Low | Thai: "บนMac เครื่องนี้" had no space before Mac/PC (wizard title, tools row, step texts). | B wizard | 026 | Yes |
| F15 | Low | Settings said "Accent colour"; the toast said "Accent color". | Settings → Appearance | 078 | Yes ("Accent color") |
| F16 | Med | The Local pill did nothing from Settings: it stayed on Settings. | Settings → Local pill | 079 | Yes. It goes to Local's home |
| F17 | Low | The play driver itself left device C running after `seed()`. | | | Yes (driver) |

### Phase 2: the open items, closed

After merging `feat/spaces-channels` (#27 ⌘K search, #28 follow-ups), every open item below was built or fixed and then played again with `play.mjs`. Shots 087–104.

| # | Sev | Was | Now |
|---|---|---|---|
| O1 | Med | Space board cards could not be opened, edited or deleted. | A click or Enter on a card opens a **card dialog** (`ui/space-cards.js`): title, notes, assignee (with the Space's agents suggested), and **Delete** behind a confirm step. Saving goes through `PATCH board/:id` (title and body are new) and deleting through the new `DELETE board/:id` plus `desktop.spaceBoardDelete`. Both are feature-detected with `boardEdit: 1` in the Space detail; an older relay gets a read-only dialog that says why. Relay tests in `relay/test-e2e.mjs`, an E2E backend step, and an E2E UI step (click → edit → B sees it). Shots 087–090. Built next to #30's inline assignee picker without duplicating it; see the coordination note below |
| O2 | Med | Presence depended on the open view, and the drawer and chips disagreed. | **The backend heartbeats every Space it is set up in, every 28 s** (`spaces::heartbeat_all` on its own thread, `space-local-ids` store op with a Rust test), whatever the window shows. Chat chips now read the Space presence (`setDevicePresence` / `peerOnline` in `visuals.js`), so the members drawer and the chips show the same online state. The room `lastSeen` is only the fallback outside a Space. E2E step: B's `lastSeen` moves with no UI open. Shot 092 |
| O3 | Low | Thai mode left the conversation in English. | `ui/chat-th.js` (`L` / `LF`, set on every paint) covers the header actions, roster chips, brief, day dividers, kinds and badges, statuses, delivery lines, composer (placeholder, kind, Everyone, Session & model, Post), footer, inspector tabs, members drawer and chat toasts. Shots 091–093 |
| O4 | Low | ⌘K did not find Space items. | After #27 it finds files, cards and channels (shots 094–097). Gap fixed: picking a **card opens its dialog** and picking an issue selects it. Before, both only switched channel and left focus on `<body>` (shot 098) |
| O5 | Low | Tab from a modal's last control went to `<body>`. | Tab and Shift+Tab wrap inside an open `#modal` or reader. A card dialog opened from ⌘K returns focus to its card when it closes |
| O6 | Low | The editor kept a stale draft after a conflict sync. | A sync reloads the Space detail. A draft of a file the sync rewrote is dropped when it matches the old text. When it holds unsaved edits it is **kept**, under a banner: "Changed in the Space while you were editing (now v3 by B)… Save to replace, or Discard to load it." Shot 102 |
| O7 | Low | The toast covered Post at 840 px. | The notice sits 8 px above any visible composer at every width (measured at 840: notice bottom 446, Post top 498) |
| O8 | Low | "Status unavailable" was cut off in the Home agents table. | The label is its own flex item with an ellipsis and a title. Shot 104 |
| P1 | Med | (found while replaying) With both the members drawer and the details panel restored open, the 1360 conversation was ~470 px wide ("ge…", "Session & moc"). | One right-hand panel at a time in both directions, and at boot (shot 101 → fixed) |
| P2 | Low | (found while replaying) The Local pill from a Space `#channel` stayed in that conversation. | It goes to Local's Home (shot 104) |

Coordination with #30 (`loki/w2-agent-issues`, not merged when this was built):

- The card dialog does not touch `board.js` card markup. It listens for clicks and Enter on `.bd-card` / `.bd-lrow` and ignores clicks on controls inside the card, so #30's inline assignee picker keeps working.
- The relay changes are in `updateBoardCard` (title/body), a new `deleteBoardCard`, and one `boardEdit: 1` line next to #30's `issueWork: 1`. Merging #30 may need that one-line conflict resolved by keeping both flags.
- Deleting a card that an issue points to leaves the issue's `cardId` dangling. #30's `issueCard()` then finds no card and the issue reads as not started. If #30 wants that link cleared on delete, `deleteBoardCard` is the place.

### Phase 3: after #29, #30 and #32

I merged `feat/spaces-channels`, which now has #29 (channels), #30 (assign work) and #32 (notifications). All the relay flags are kept (`issueWork`, `channelManage`, `boardEdit`), along with both sides of every import and dialog.

**Fixed: deleting an issue's card left a dangling link.**

- **Relay.** `deleteBoardCard` clears `card_id` on the issues linked to the card, in either direction. An issue that was `in_progress` goes back to `open`. The answer lists `unlinkedIssues`.
- **Desktop.** `desktop.spaceBoardDelete` reports those issues. On a relay that does not list them, it uses the ones this device saw linked before the delete (`space_work::issues_on_card`, which covers all three link forms and has a Rust test).
- **UI.** The delete confirm names the issue, and the toast says "Card deleted. Issue #N is not started anymore."
- **Tests.**
  - `relay/test-e2e.mjs`: delete, then the issue has no card and is `open`, and Start work makes a new card.
  - Real-use E2E: "deleting an issue's card puts the issue back to not started on both devices".

**Replayed** with `play.mjs` (shots 105–111):

- Settings > Notifications.
- An unread badge on `#general` from B's post while A is on `#issues`.
- The Assign dialog. Tab wraps inside it, and Esc returns focus to "Assignee: Unassigned. Change".
- Deleting a linked card: the confirm names issue #2, then the issue panel reads "Not on the board yet. Start work…".

No new problems.

### Still open

| # | Sev | Finding | Notes |
|---|---|---|---|
| O9 | Info | One unreproducible renderer hang in a long session. | Not seen again in phase 2. The driver fails a step after 20 s |
| O10 | Info | The PTY is not real in the harness, so the terminal view was not played. | `tests/terminal-view.mjs` covers it |

## Tests

Phase 2 adds `tests/qa-play.mjs` phase-2 checks (card dialog, presence source, Thai dictionary, ⌘K targets, Tab wrap, stale draft, notice position, ellipsis). It also adds the Rust test `space_local_ids_lists_every_set_up_space`, relay `test-e2e.mjs` card edit/delete, E2E backend steps for card edit/delete and the background heartbeat, and the E2E UI card dialog step. `tests/search-palette.mjs` expects `issueId` on issue rows.

Phase 1:

- `tests/qa-play.mjs`:
  - F2–F6 and F9–F14 as unit and source checks: `uniqueAgentName`, chat initials, Change relay, no `xxx-ws` or emoji, the Thai spacing;
  - `syncSummary` folder names, `networkError`, the CSS rules, the `locked()` focus return and the Space poll guard.
- `tests/spaces-sync.mjs`: the notice now names the folder.
- `tests/e2e-real/flows.mjs`: Connect with a wrong secret is refused (F1).
- `tests/e2e-real/ui.mjs`: B's new card appears on A's open board with no click (F11).
