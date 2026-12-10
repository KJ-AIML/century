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

### Open (not fixed here)

| # | Sev | Finding | Notes |
|---|---|---|---|
| O1 | Med | **Space board cards cannot be opened, edited or deleted.** A click only focuses the card. Title, body and assignee are fixed after creation. | Feature work, so not in this PR |
| O2 | Med | **Presence depends on the open view.** The Space heartbeat is only sent while that Space is open in the UI. A device whose app is on Local, or a backend with no UI, shows Offline in the members drawer. The roster chip (room sync, `roomPeer.lastSeen`) says "Device online" at the same time. | Shot 059. Needs a backend heartbeat for onboarded Spaces |
| O3 | Low | Thai mode leaves the conversation view in English: composer placeholder, Note/Everyone/Session & model, In this channel, Space brief, Today, roster labels, "Sent as a question…", Usage details. The board stage select options are English too. | A large copy pass, better done with the Thai owner |
| O4 | Low | ⌘K search does not find Space files, channels or cards ("plan" → No matches). | Shot 061. w2-search's area |
| O5 | Low | Tab from a modal's last control goes to `<body>` before wrapping (native `<dialog>`). | |
| O6 | Low | After a conflict sync the open editor still shows the pre-sync draft and version until reselected. | Shot 058 |
| O7 | Low | The bottom-right toast sits over the composer's Post button at 840 px for its 3 s. | Shot 032 |
| O8 | Low | The local Agents table cuts "Status unavailable" with no ellipsis. Your own agent shows "Status unavailable / Unknown" for a linked session. | Shot 080 |
| O9 | Info | One unreproducible renderer hang during a long session (share-resources sync with the editor focused). A fresh session with the same steps did not hang. | The driver now fails a step after 20 s instead of waiting forever |
| O10 | Info | The terminal and PTY are not real in the harness. The host refuses `openTerminal` and managed runs, so the terminal view was not played. | `tests/terminal-view.mjs` and the visual matrix still cover the UI |

## Tests

- `tests/qa-play.mjs`:
  - F2–F6 and F9–F14 as unit and source checks: `uniqueAgentName`, chat initials, Change relay, no `xxx-ws` or emoji, the Thai spacing;
  - `syncSummary` folder names, `networkError`, the CSS rules, the `locked()` focus return and the Space poll guard.
- `tests/spaces-sync.mjs`: the notice now names the folder.
- `tests/e2e-real/flows.mjs`: Connect with a wrong secret is refused (F1).
- `tests/e2e-real/ui.mjs`: B's new card appears on A's open board with no click (F11).
