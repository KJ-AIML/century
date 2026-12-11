# Loki: real-use E2E harness (Spaces across two devices)

Branch `loki/e2e-real-use`. KJ's ask: Century has to work end to end on one Mac today, including the cross-device features. This harness runs the real backend for two devices against a local relay, then drives the real `ui/` against device A.

## Run it

```bash
# one command: builds century-e2e-host + century-board, installs relay deps if missing
CARGO_TARGET_DIR=/tmp/century-target-e2e node tests/e2e-real/run.mjs

# add the UI flows (headless Chrome, same binary as the visual matrix)
CHROME_PATH="/path/to/Google Chrome for Testing" CARGO_TARGET_DIR=/tmp/century-target-e2e node tests/e2e-real/run.mjs

# options: --no-build, --only <text> (setup steps always run), --keep (keep the temp dir)
```

Needs Node 22+, OpenSSL, Rust, and `relay/node_modules` (it runs `npm ci` in `relay/` when that is missing). One run takes about 2 minutes. Exit code 0 means every step passed or is a marked pending step. A pending step that passes prints `XPASS`, which means its marker can be removed.

## Isolation: nothing touches KJ's data

- **Relay.** `wrangler dev --local --local-protocol https` uses a throwaway self-signed cert, a random `RELAY_SECRET` and `--persist-to <tmp>`. Nothing is deployed. Room URLs are `https://` like on Cloudflare, so `team-bridge.cjs` works unchanged. The devices trust the cert via `NODE_EXTRA_CA_CERTS`.
- **Devices.** Each device is a `century-e2e-host` process (`src-tauri/src/bin/century-e2e-host.rs`). It is the real desktop backend: `lib.rs` `route()` is shared with the Tauri `dispatch` command, and `headless::Headless` takes the same board lock. Each device gets its own temp `HOME`, an absolute `CENTURY_DB` under the temp dir, and its own `HOSTNAME`, which becomes the device label.
  - The host refuses to start without an absolute `CENTURY_DB`, so it cannot fall back to `~/Library/Application Support/Century`.
  - The existing `CENTURY_DB` / `CENTURY_BOARD_DB` override was already enough, so no new data-dir variable was added.
- **No windows.** The host refuses ops that would open a dialog, Finder or a terminal window, or start a managed (Codex) run:
  - `workspace.pick`, `file.pick`, `file.reveal`, `quotas.pickDir`, `insights.import*`, `insights.exportFile` without a path, `desktop.teamInvite`, `desktop.teamJoin`, `desktop.voiceTyping`;
  - `session.create` / `session.reopen` with `openTerminal` or `mode: managed`.
  
  The UI shim answers the dialog ops itself. For example, `workspace.pick` returns a temp folder.

## What is real and what is mocked

| Part | Real or mocked |
|---|---|
| Relay (Workers + Durable Objects, SpaceHub + CenturyRoom) | Real, local `wrangler dev` |
| Device A backend | Real (`route()` → team / spaces / controller / store, team bridge, background room sync every 4 s) |
| Device B backend | **Also real**: a second full instance, not a scripted client |
| Device B platform | Same Mac, so `platform` is `darwin` on both. Windows parity is still covered by `tests/windows/*` and CI |
| Agents on each device | Scripted. Linked Claude sessions act through the real `century-board` CLI (`post`, `reply`, `joined`) with `CENTURY_SESSION_ID`, as the installed skill tells a real agent to. No LLM runs |
| UI | Real `ui/` in headless Chrome. `window.__TAURI__.core.invoke` goes to device A's host over a same-origin `/__invoke` shim. `century-changed` comes from polling the host's change counter |

## Flows covered

Backend (`tests/e2e-real/flows.mjs`), driven with the same ops and payloads the UI sends:

1. **Relay.** A wrong secret is refused, and a non-https URL is refused. With the right secret, both devices connect and see an empty Space list.
2. **Space.** A creates "Launch Crew" with the 5 default channels, and B lists it.
3. **Channels.** A adds `#dev` and B sees it. A second `#Dev` is refused (bug 2).
4. **Onboarding on A.**
   - `repos/ docs/ rules/ share-resources/` are created, plus starter docs and a local secret.
   - A clean linked agent `Claude-A` is created, all 3 chat channels are joined, and the pinned brief is posted.
   - `board.installSkill` writes `.claude/` and `.agents/skills/century-board/SKILL.md`.
   - A re-run with the existing session is idempotent: same workspace, same channel cards, the brief is not posted twice.
5. **Onboarding on B.** Custom base folder, own agent `Claude-B`, joins `#general`.
6. **Presence.** Both devices are online with their agents and workspace paths, and `onlineDevices` is 2.
7. **Chat.** A → B and B → A in `#general`, with the author shown as `You · <device>`.
8. **Members.** Each device mirrors the other's agent, keeping the remote session id and `roomPeer.device`.
9. **Mentions.**
   - `@Claude-B` from A lands in Claude-B's inbox on B.
   - B's agent posts a result, then asks Claude-A a direct question (`--to`). It lands in Claude-A's inbox with `recipientId`.
   - A's agent replies, and B sees the reply.
10. **Agent session.** A new linked session on A joins `#dev` via `desktop.spaceJoinChannel`, reuses the `#dev` card, and is listed by `century-board joined`.
11. **Task board.** A creates a card, B moves it to `in_progress`, and A sees the move.
12. **Issues.** B files an issue (the device is recorded). A sets it to `fixed`, and B sees it. An unknown status is refused (bug 3).
13. **Resources.**
    - A doc saved on A syncs to B, and a file saved on B syncs to A. A second sync writes nothing.
    - `repos/` and `..` paths are refused.
    - A local edit on B survives a remote update and is reported in `conflicts`.
14. **Leaving.** B's agent leaves `#general` locally. This runs last.

Live fix (`tests/e2e-real/live-fix-flows.mjs`, KJ's Mac + PC session of 2026-12-11), on two more devices of their own ("KJ Mac", "SAM") in a Space "Century":

- Setup: the Mac onboards Cal (Claude, now runs in Century's terminal, not "Tracked") and Codex-MI (managed, shown offline until started); the PC joins later with Mave.
- Bug 1: the PC @mentions Codex-MI and it lands in its queue on the Mac; Mac to PC too. A PC whose agent was deleted by an earlier build refuses a post (it used to stay on the PC silently), and re-joining #general syncs although the room still lists the deleted agent. Deleting an agent in the app takes it out of its channels on the relay.
- Bug 5: `session.runInCentury` starts Cal's CLI (a Node fixture named `claude` on the device's PATH, never a real CLI) on call; an @Cal from the PC gets its answer.
- Bug 2: the Mac cannot delete the PC's live agent; one hidden by an earlier build is back on #general as soon as the Mac starts.
- Bug 3: a pre-fix half onboarding of #dev-macos-win (a card with a link whose invitation file is gone, the channel bound to a card that no longer exists) is repaired at start, and the join works.

UI (`tests/e2e-real/ui.mjs`), on device A against the state above:

- Loads with no console errors and opens the Space with every channel.
- The `#general` members drawer (R7, #22) lists both devices and their agents. The backend `desktop.spaceChannelMembers` step checks `isThisDevice`, `inChannel`, the session ids and the workspace paths.
- `#general` shows B's message, and a composer post reaches B.
- Board: a card created in the UI reaches B. Alt+↑ on a card reorders its column, and B reads the new order from the relay.
- Issues: an issue reported in the UI, and a status change from its select, reach B.
- Resources: new file → edit → "Save & sync" lands on A's disk, the Sync button works, and B syncs the file.
- Resources conflict (R6, #24): a local edit on A plus a newer version from B gives a conflict dot. The diff shows both sides, and Use theirs → confirm replaces A's file. A second sync is clean. The backend resolves one conflict with `keep: "theirs"` and another with `keep: "mine"`, and the second one reaches A.
- The Add channel dialog creates `#qa`, and a duplicate shows the relay error.
- The `#qa` join form joins with a local agent.
- The onboarding dialog renders steps 1–4, and Browse… (`workspace.pick`) fills the custom base.
- **Create a Space and onboard it entirely from the UI**, with a Claude agent. This checks the folders, starter docs and the board skill in `.claude` and `.agents`.
- Every op the UI sent exists in the backend: no `Unknown desktop action` / `Unknown space operation`.

Static: `tests/ops-contract.mjs` checks that every `invoke("op")` in `ui/*.js` is routed by `lib.rs` / `controller.rs` / `spaces.rs`. It is in the CI node step.

## Bugs found and fixed

1. **Onboarding never installed the board skill.** `ui/app.js` called `project.installSkill`, which the backend does not handle, and swallowed the error. It now calls `board.installSkill`. Caught by `ops-contract.mjs` and by the UI onboarding flow. PR #19.
2. **Relay: duplicate channel names created twin rooms.** `POST /channels` with an existing slug now returns 409 "A channel named #dev already exists in this Space." Branch `loki/relay-validation`. **Needs `wrangler deploy` by KJ.**
3. **Relay: unknown issue status/priority was a silent 200 no-op.** It now returns 400 with the allowed values. Same branch. Board stages are validated by `loki/board-order`.

## Pending on other PRs

None. #21 (Remote ID), #20 (board order, including the `task.move` pick fix), #24 (R6), #22 (R7) and #25 (relay validation) are merged. Their steps are now ordinary tests:
- B's agent joins `#dev`; device C onboards with every chat channel;
- an unknown board stage is refused; local `task.move {before}`; Alt+↑ reorder on the Space board in the UI;
- conflict resolve, backend and UI;
- the members API and drawer.

The runner still supports `{ pending: "<PR>" }` on a step for future work. A pending step that passes prints XPASS so the marker gets removed.

## Findings not fixed (need a decision)

All three below, plus ghost members after a local reset, are fixed in `loki/w2-followups`. See `2026-12-10-loki-w2-followups.md`.

- **Retrying onboarding into a different folder fails.**
  - After a failed onboarding (for example the Remote ID conflict), the `#general` card stays bound to the first workspace.
  - A retry with another folder then fails with "Choose a session and task in the same workspace." If the card is reset, it fails with "This group already has a different host or local room binding."
  - `loki/backend-fixes` makes a retry into the **same** folder idempotent, which is the default path in the dialog.
  - A different folder needs a decision: refuse with "already set up at <path>", or move the binding.
- **Leaving a channel only works locally.** When a session leaves a Space channel (`task.participate joined:false`), the relay is not told. The other device keeps listing that agent, which shows as offline later. The members drawer in `loki/r7-members` may want a leave call.
- **Created Spaces never get the default description.** The UI's create form sends `description: ""`, so the relay's default description is never used for Spaces created in the UI.
