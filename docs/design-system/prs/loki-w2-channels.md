# PR: W2 channels: full channel and message management in Spaces (`loki/w2-channels`)

KJ asked for Slack/Discord-level basics in Space channels ("add channel this and that, really usable"). Base: `feat/spaces-channels` @ `f8372b2`. Notes for Thor: `docs/team/2026-12-10-loki-w2-channels.md`.

## What existed before
Create channel (409 on a twin name) and join a chat channel. **Missing:** rename, topic edit, archive, delete, order, mute, message edit / delete, pins (the R4 pinned bar only showed the Space brief), message links and jumps. Replies exist for questions only. File attach in a channel is out of scope here.

## What this PR adds (relay + Rust + UI, synced across devices)

### Channel settings
- **Rename**: same name rules on relay, Rust and UI. A twin name is a 409, as on create.
- **Topic**: one line, 240 characters at most.
- **Archive / unarchive**: an archived channel leaves the active sidebar for a collapsed **Archived** group. Its conversation shows a note with **Unarchive**, and the composer is hidden (read only on every device). The last open chat channel cannot be archived or deleted.
- **Delete**: asks you to type the name. Pins and edits go with the channel. The room stays behind and can no longer be reached by joining (see the follow-ups).
- **Order**: Move up / Move down (within the sidebar group, archived channels skipped) and **Sort A–Z**. The order is the same for every device.
- **Mute**: this device only (`localStorage century-muted-channels`), shown with a moon mark in the sidebar. `isChannelMuted()` is exported for w2-notify.
- **Entry points**: a gear in the #channel header, right-click (or the context-menu key) on a sidebar channel row, and Space menu → **Manage channels…** (the list with up / down / settings for each channel).

### Messages
- **Edit your own post**: a dialog (⌘↵ saves). Every device shows the new text marked **edited** (tooltip shows the time).
- **Delete your own post**: a confirm dialog. Every device shows the tombstone "This message was deleted." with no tools.
- **Ownership**: the relay checks it. CenturyRoom now stores the posting `device_id`. For older rows it falls back to the session's device, or to a human "You · <device>" author.
- **Pin / unpin** (anyone in the Space): the pinned bar under the Space brief shows "N pinned" and the latest excerpt. It opens into the list of pins; click a pin to jump to the message. Each pinned message also shows "Pinned by …". A channel holds at most 50 pins.
- **Copy link** (`century://space/…/channel/…/message/…`). A link pasted in a post renders as a **message** chip that jumps to the message: it scrolls to it and highlights it. This also works across channels and Spaces.
- **Reactions: skipped.** Emoji glyphs are out, and an icon-only "Ack" did not fit the message row without adding noise next to the outcome badges. This is recorded as a decision.

### How the sync works
- The room keeps the original post. Edits, deletes and pins are an overlay in the SpaceHub (`channel_message_meta`, with a `rev` cursor).
- Every device fetches the overlay while a channel is open (`GET …/messages?after=rev`, every 12 s) and draws it over the mirrored thread.
- Room sync identity never changes, so old clients and replayed pages never hit "Conflicting team message identity".
- Channel changes reach other devices through the Space detail they already reload.
- Bound channel cards follow a rename (`#name · Space`) through a new store op, `space-channel-titles`.

### Name rules (decided and tested in all three layers)
- Names are lowercase. `a-z 0-9 _` and **Thai** letters and digits are kept.
- Any other run of characters becomes one `-`. Leading and trailing dashes are removed.
- At most 48 characters. A name needs at least one letter or digit.
- **Thai is allowed** (`ทีม ออกแบบ` → `ทีม-ออกแบบ`).
- Create follows the same rules, so a Thai-only name no longer turns into `#channel`.

### Old relay (the one deployed today)
- The detail has no `channelManage` flag. Every new action, the pinned bar, the overlay poll and Manage channels are **hidden**, and threads show the room text as before.
- If an op still reaches the old relay, Rust turns its catch-all 404 "Not found." into "This Cloud Relay does not support channel settings yet. Update the relay, then try again.", and `spaceMessageMeta` answers `supported: false`.

## Relay routes (same `RELAY_SECRET` auth as the other `/v1/spaces` routes, UUID checks)
| Route | Body | Notes |
|---|---|---|
| `PATCH /v1/spaces/:s/channels/:c` | `{ name?, topic?, archived? }` | 400 rules, 404, 409 twin / last chat; renames the room title |
| `DELETE /v1/spaces/:s/channels/:c` | `{ confirm }` | typed name; 409 last chat |
| `POST /v1/spaces/:s/channels/order` | `{ ids }` | those first, then the rest; 409 stale list |
| `GET /v1/spaces/:s/channels/:c/messages?after=N` | — | overlay rows after the cursor |
| `PATCH /v1/spaces/:s/channels/:c/messages/:m` | `{ deviceId, body }` | 403 not your device, 404 not in room, 409 deleted |
| `DELETE /v1/spaces/:s/channels/:c/messages/:m` | `{ deviceId }` | tombstone, unpins |
| `POST /v1/spaces/:s/channels/:c/messages/:m/pin` | `{ pinned, by }` | anyone; 50 per channel |

Detail: `channels[].archived`, `archivedAt`; `channelManage: 1`. List: `channelCount` counts open channels only.

## Desktop ops (new, all in `spaces.rs` dispatch → `src-tauri/src/space_channels.rs`)
`desktop.spaceChannelUpdate`, `desktop.spaceChannelDelete`, `desktop.spaceChannelOrder`, `desktop.spaceMessageMeta`, `desktop.spaceMessageEdit`, `desktop.spaceMessageDelete`, `desktop.spaceMessagePin`. No existing `invoke` or behaviour changed.

## Files
- **New:** `relay/src/channels.ts` (pure rules), `relay/test-channels.mjs`, `src-tauri/src/space_channels.rs`, `src-tauri/src/store/tests/space_channels.rs`, `ui/channels.js`, `ui/channels.css`, `tests/channel-manage.mjs`, `tests/e2e-real/channel-flows.mjs`.
- **Small hooks in shared files:**
  - `views.js`: thread overlay, message tools, pinned bar, header gear, `data-archived`.
  - `spaces.js`: Archived group, mute mark, Manage channels item, dialog routing.
  - `app.js`: install, sync after paint, first open channel on Space load.
  - `room.rs`: one store op.
  - `index.html`: stylesheet.
- **Kept:**
  - Selectors used by `tests/windows/*`: `.space-ch-btn`, `data-act=select-space-channel`, and every existing `data-act`.
  - Provider icons.
  - Tokens only (0 hex or rgb in `channels.css`), no emoji icons.
  - `esc()` on every relay value: names, topics, authors, excerpts, link attributes.
- **Thai:** every new string uses the `T(en, th)` pattern.

## Tests (macOS, Node 26, Chrome for Testing)
- `cargo test --locked`: **118 passed**, 0 failed. New tests cover:
  - name vectors, including Thai;
  - PATCH body checks;
  - device id on edit and delete, the pin route;
  - plain ids;
  - the old-relay message;
  - expected titles;
  - the store retitle op.
- Relay:
  - `npm run typecheck` is clean.
  - `node test-channels.mjs` passes (unit: rules, order, ownership).
  - `node test-e2e.mjs` **passes**, with a new section: rename (including Thai), twin 409, bad name 400, 404, 403 secret, room retitle, archive / count / unarchive, order and stale 409. A Mac post is edited by Mac and refused for Windows (403). Pin follows the edit. Delete leaves a tombstone, unpins and makes a later edit a 409. A later room sync still returns the original text. Delete needs the typed confirm, and the last open chat channel is kept.
- JS `tests/*.mjs` except team-chat: **19/19** pass. New: `tests/channel-manage.mjs`, which covers the vectors, mute, order, links, overlay, rendered conversation (own vs other device, tombstone, Thai), archived, old relay (nothing new shows), sidebar, dialogs and escaping. `ops-contract`: 89 UI ops, all handled.
- `node tests/e2e-real/run.mjs`: **43 passed**, 0 failed. New steps:
  - A renames #dev and sets the topic; B sees it. Twin and bad names are refused, a Thai rename works, and A's card title follows.
  - A archives; B sees it archived; B unarchives; A sees that.
  - A reorders; B sees the order.
  - A edits its #general post; B sees the edit; B is refused editing A's post; B's mirrored thread keeps the room text.
  - B pins; A sees the pin. A deletes; B sees the tombstone, unpinned.
  - A deletes #scratch with a typed confirm; B no longer sees it.
- Visual matrix: **1245 shots, 0 console/page errors.** New scenes, each in Black, Graphite and Light:
  - `chan-conv`, `chan-conv-th`
  - `chan-pins-open`, `chan-jump`
  - `chan-msg-tools`, `chan-msg-edit`, `chan-msg-edited`, `chan-msg-delete`
  - `chan-settings` (1360 / 1040 / 840), `chan-settings-th`, `chan-settings-name-preview`
  - `chan-delete-channel`, `chan-manage`
  - `chan-sidebar-archived`, `chan-archived-conv`

  Existing scenes are unchanged: the fixture only turns channel management on for the `chan-*` scenes.

## Deploy
**The relay needs a deploy** (lead, after merge) for the new routes. Until then the desktop hides every new action. Both DO migrations are additive (`ALTER TABLE … ADD COLUMN`, `CREATE TABLE IF NOT EXISTS`).

## Follow-ups (not in this PR)
- Delete leaves the chat room alive for devices already in it: their agents keep syncing to a channel nobody sees. A room `close` (drop grants) needs a clear "channel deleted" state in the team sync error path first.
- Edits and deletes are display overlays. The original text stays in the room and in each device's SQLite, so the `century-board` CLI still reads the original. Surfacing the overlay to agents is a separate change.
- Channel leave and stale member removal belong to w2-followups. Notifications should read `isChannelMuted()` (w2-notify).

🤖 Generated with [Claude Code](https://claude.com/claude-code)
