# Loki: W3 cleanup (loose ends of wave 2)

Branch `loki/w3-cleanup`, from `feat/spaces-channels` @ d3488ac. Each item has a failing test first.

## Relay deploy needed

Yes, after merge. The Durable Object migrations only add columns (`room_meta.closed_at`,
`space_issues.assignee_id`, `space_board_cards.assignee_id`, `spaces.done_issue`). The desktop
still works against the relay deployed now. The detail carries three new feature flags:
`channelClose`, `assigneeIds` and `spaceSettings`.

## 1. A deleted channel closes its room

- **Relay.** `DELETE .../channels/:id` now also calls `CenturyRoom.closeRoom`. The room sets
  `closed_at`, drops every grant, and answers any later sync with
  **410 "This channel was deleted. Its room is closed."**. Join tokens for it are refused too.
  The delete answer carries `roomClosed: true`. Stored messages stay in the room.
- **Desktop.** The new store op `space-channel-closed` drops the card's room links and its
  channel binding, then archives the card through `task.archive`. History stays.
  - A sync that gets the 410 runs it (the bridge exits with code 4, `team.rs`).
  - The deleting device runs it right after the delete.
  - Every `desktop.spaceDetail` runs it for bound channels the Space no longer lists. This covers
    another device's delete, even on the deployed relay, which keeps the room open. An empty
    channel list closes nothing.

## 2. Agents see edits and deletes

- The new local table `local_message_meta` holds the relay overlay for each message.
- The desktop stores every overlay row it sees: the 12 s meta poll, and its own edit, delete and
  pin answers.
- `century-board thread` and `context` first fetch the rows after the local cursor for a Space
  channel card. This is best effort through `Team::detached`; a non-Space card makes no network
  call.
- `thread`, `inbox` and `wait` pass their rows through `space-message-overlay`; `task.context`
  applies the overlay itself. Agents get the edited text (`edited: true`) or `[deleted]`
  (`deleted: true`). The UI path is unchanged.

## 3. "Mine" by id

- Issues and cards carry `assigneeId`: an agent's session id, or a person's device id.
- Relay rule (`relay/src/work.ts`, `nextAssigneeId`):
  - an explicit id wins;
  - a new name without an id clears the old id;
  - otherwise the id stays.
- The desktop sends the id when it assigns (agent picker, or this device's person), starts work
  or claims (the CLI's session id).
- The CLI's `yours` and the UI's Mine filters (`isMineRow`) match by id. Rows without an id fall
  back to the name, so old data still works. A same-named agent on another device no longer
  counts as mine.
- The notification "assigned to you" (`notify.js`) still matches names. It is left for w2-notify
  owners.

## 4. Done card and the issue (Thor's open question)

- **Space setting** `settings.doneIssue`: `ask` (the default, today's behaviour) or `close`.
  - Set with `PATCH /v1/spaces/:id {settings:{doneIssue}}` through `desktop.spaceSettingsUpdate`.
  - Shown under **Space menu > Space settings…** (`aw-space-settings` dialog, English and Thai).
  - On a relay without `spaceSettings` the dialog is read only and says to update the relay.
- **With `close`:**
  - an agent's `century-board issue-move N done` closes the open issue as fixed
    (`closedAutomatically: true`);
  - a card moved to done in the app does the same (`desktop.spaceBoardUpdate` answers with
    `closedIssue`);
  - the brief tells the agent what happens at done.

## 5. Renderer hang (QA O9)

- **What I looked for.** I read every timer and async loop in `ui/`. Tauri commands already run in
  `spawn_blocking`, so a slow relay never blocks the main thread. Two polls had no in-flight
  guard:
  - **the notification sweep (`notify.js`, 90 s).** It reads up to six Spaces one after another,
    and each read can take up to the bridge's 20 s timeout. With a slow relay, one sweep outlasts
    the interval and sweeps pile up;
  - **the members drawer poll (`members.js`, 30 s).** It made one request per tick even while the
    previous one was still running.
- **Fix.** Both now run one request at a time. Source checks are in `tests/qa-play.mjs`. The
  10 s Space poll and the 12 s meta poll already had guards. I did not consolidate any polling:
  that is w3-perf's job.
- **Reproduction.** I ran a 7-minute `play.mjs` session: channel switching, the members drawer
  open, and the relay stopped mid-session then started again. I counted in-flight invokes for
  each op, long tasks and heap. Results:
  - 43 rounds over every channel, about 1,600 invokes;
  - no long tasks, and the heap stayed at 7.3 MB;
  - the slowest channel click was 256 ms;
  - at most 2 `desktop.spaceDetail` calls were in flight at once: the 10 s poll plus a channel
    load, which is expected and is not a stacked loop;
  - at most 2 `desktop.spaceHeartbeat` calls were in flight at once. That poll is unguarded, but
    it calls a fast endpoint; I left it for w3-perf;
  - every other op had at most 1 in flight.
- **Not reproduced.** The hang never appeared. The two guards close the only stacking path I
  found.

## Tests

- **Rust:**
  - `store/tests/space_channels.rs`: close by 410, by detail and by own delete; overlay import,
    cursor, thread and context;
  - `space_work/tests.rs`: assignee ids, the done setting in the CLI and the app, the settings op;
  - `space_channels.rs`: live channel ids.
- **Relay:**
  - `test-work.mjs` (new, added to `npm test`);
  - `test-e2e.mjs`: room closed after delete, assignee ids, Space settings.
- **UI unit:** `tests/agent-work.mjs` (Mine by id, settings dialog EN/TH and escaping) and
  `tests/qa-play.mjs` (poll guards).
- **Real-use E2E:**
  - B's agent reads A's edit and the `[deleted]` tombstone through `century-board`;
  - deleting `#scratch` closes the room, and B's card is archived with its history while
    `#general` keeps syncing;
  - with the Space set to close, B's agent moving the card to done closes the issue;
  - the Space settings dialog works in the UI;
  - `assigneeId` is checked on the assign path.
