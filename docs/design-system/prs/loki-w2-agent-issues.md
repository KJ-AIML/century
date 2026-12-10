# PR: Hand work to agents from issues and board cards (`loki/w2-agent-issues`)

Wave 2. This is the core loop of "a table where AI agents work together": an issue becomes work on the board, an agent on any device gets it as a brief, and the agent reports progress by moving the card. Base: `origin/feat/spaces-channels` @ `f8372b2`. Note for Thor: `docs/team/2026-12-10-loki-w2-agent-issues.md`.

**Relay: changed. `wrangler deploy` is needed to get the links (KJ).** The desktop detects the new relay and works against the relay deployed now (see "Older relay" below).

## What you can do now
- **Issue → Start work.** The issue detail has a **Work** section. **Start work** puts the issue on #task-board as a card in In progress. The card shows **From issue #N**, and the issue shows its card with stage and assignee (click to open the board). An issue keeps one card: a second Start work (from any device, or from an agent's claim) returns the same card.
- **Issue → Assign to agent.** The picker lists every agent in the Space with its provider icon and device. It uses the members API (`desktop.spaceChannelMembers`, with its old-relay fallback) plus this device's sessions. An agent is marked **Gets the brief** when it shares a joined chat channel with this device. Assign does three things:
  - it sets the assignee;
  - it moves the issue to in progress;
  - it optionally puts the issue on the board, and it sends the agent the issue as a **brief**.

  The brief is a question addressed to the agent in a shared channel (#general first). It uses the same mention/inbox delivery as before, so an agent on another device gets it through the relay room. People (device names) and Unassigned can be picked too, and then only the assignee text changes.
- **Card done → close the issue.** When the linked card reaches Done and the issue is still open, the issue shows "The card is done. Close this issue?" with **Close #N as fixed** and **Not yet**. The board card shows a **Close #N** chip.
- **Editable assignee** on issues (detail row) and Space cards (card footer). Both open the same picker, and the card picker sets `assignee` with the existing `desktop.spaceBoardUpdate`.
- **Mine filter.** **Mine** is a toggle on the issues toolbar and a filter on the Space board. It shows issues and cards assigned to this device or its agents.
- **Local board → Ask an agent** (person icon beside Copy brief on every card and list row):
  - **New session**: tool, name, Run (In Century / Native terminal / Track external), **Own git worktree** (on by default), and the brief. It sends the same `session.create` payload as the New session form, with the card as `taskId` and the brief as `firstMessage`.
  - **Existing session**: lists the sessions not on the card. It runs `task.participate`, then posts the brief as a question addressed to that session.
- **Agents on the board via `century-board`.** Four new commands, all documented in the installed skill (`board.installSkill`, section "Space Issues and the Shared Board"):
  - `issues [--all]`
  - `issue-claim N`: assigns the issue to the agent, moves it to in progress, and creates or moves the card;
  - `issue-move N open|in_progress|review|done`
  - `issue-close N [--status fixed|closed]`

  The agent acts as its own session (`CENTURY_SESSION_ID`). Its Space is the one its workspace is set up for, or `--space`. A done card leaves the issue for the owner to close.

## Backend
New `src-tauri/src/space_work.rs`, routed from `spaces.rs` `dispatch_space`:
```js
await invoke("desktop.spaceIssueStart",  { spaceId, issueId, assignee? });        // { issue, card, created }
await invoke("desktop.spaceIssueAssign", { spaceId, issueId, assignee, agentId?, card? }); // { issue, card, delivered: { taskId, channel, messageId } | null }
await invoke("desktop.spaceAgents",      { spaceId });                             // { thisDevice, agents: [{ id, name, provider, device, isThisDevice, reachable }], devices, source }
```
- Assigning to an agent that shares no channel with this device is refused before anything changes: "Claude-Dev is not in a channel this device has joined…".
- `century-board` calls the relay through a `Team::detached` (relay access, no background room sync), with the same bridge and secret as the desktop.
- Other small changes:
  - `store/room.rs`: new read op `space-local-list`;
  - `team.rs`: `Team::detached`;
  - `controller/board.rs`: the skill section;
  - `bin/century-board.rs`: the commands and help text.

## Relay (`relay/src/space-hub.ts`)
- Migration: `space_board_cards.issue_id` and `space_issues.card_id` (TEXT, default `""`, so existing rows stay unlinked).
- `POST /v1/spaces/:id/board` accepts `issueId`. An unknown issue is a 404, a non-string issueId is a 400, and an issue that already has a card returns that card with `existing: true`. Card and link are written in one transaction.
- `GET /v1/spaces/:id`: issues carry `cardId`, cards carry `issueId`, and the detail has the feature flag `issueWork: 1`.
- Issue status `in_progress` is accepted. The other values are unchanged.
- Auth is the same secret check as the neighbouring routes.

**Older relay (deployed today):** it ignores `issueId`, so the card body starts with the marker line `From issue #N`, which both the desktop and the UI use to find the link. On that relay the issue moves to `investigating` instead of `in_progress`, and the status select only offers In progress when the relay has `issueWork`.

## UI
New `ui/agent-work.js` + `ui/agent-work.css` (tokens only: 0 hex, 0 rgb, 0 `!important`). Small hooks in the existing files:
- `space-work.js`: Work section, assignee button, Mine toggle, `in_progress` status (half ring in the accent, "In progress" / "กำลังทำ", counted as active);
- `board.js`: From issue chips, card assignee button, Mine filter, the Ask button on Local cards;
- `dialogs.js`: `aw-*` dialogs;
- `app.js`: one `installAgentWork(...)` call;
- `index.html`: stylesheet.

Every relay value goes through `esc()`. Every new string has a Thai version (`T(en, th)`). Provider icons are kept in the pickers, the card footer and the issue detail. No emoji.

New UI actions: `aw-mine`, `aw-start`, `aw-assign`, `aw-close-issue`, `aw-dismiss-close`, `aw-open-card`, `aw-open-issue`, `aw-ask`, `aw-ask-tab`. New forms: `aw-assign`, `aw-ask`. New Space board filter: `mine`.

## Kept
- No `invoke(...)` was removed, and `ops-contract` passes with 3 new ops.
- Space card assignee keeps `.bd-assignee` (now a button). Issue detail keeps `select[data-change=space-issue-status|space-issue-priority]`. Local cards keep `.board-card-brief`.
- `tests/windows/*` reference none of the changed markup (grepped).

## Tests (macOS, Node 26, Chrome for Testing)
- `cargo test --locked`: all pass, including 7 new `space_work` tests and a skill assertion. The space_work tests cover links by relay and by marker, Start work on both relay versions, brief delivery to the agent inbox, refusal without a shared channel, the claim / move / close CLI and its errors, claim reusing a started card, and the picker merge.
- `node tests/*.mjs` except team-chat: all pass, including `ops-contract` and the new **`tests/agent-work.mjs`**. It covers links, the close offer, Mine, pickers, the Assign and Ask dialogs, `askPayload` matching the New session form, Thai strings, and escaping of a hostile `<img onerror>`.
- Relay: `npm run typecheck` clean. `node test-e2e.mjs` passes, with new link / existing / 404 / 400 / in_progress / wrong-secret checks. `node test-members.mjs` passes.
- **`node tests/e2e-real/run.mjs`: 44 passed, 0 failed** (new file `tests/e2e-real/agent-work-flows.mjs`):
  - A's picker lists Claude-B on B as reachable;
  - A assigns an issue to Claude-B, and the brief lands in Claude-B's inbox on B (read with `century-board inbox`);
  - B's agent runs `issues`, `issue-claim`, then `issue-move` to review and done, and replies to the brief; A sees the reply;
  - A sees the card done and the issue still open (closable);
  - Start work twice gives one card, and assigning to an agent in no shared channel is refused;
  - UI on A: the issue shows the close offer, Close reaches B as fixed;
  - UI on A: the Assign dialog sends B's agent the brief, and the board shows "From issue #N".
- Visual: `tests/visual/shoot.mjs` full matrix, 1221 shots, 0 console/page errors. New scenes (`workMode: "linked"`, fixtures mock `desktop.spaceAgents`, `desktop.spaceIssueStart`, `desktop.spaceIssueAssign`, and an assignee-only `desktop.spaceBoardUpdate`): `work-issue-done`, `work-issue-start`, `work-issue-started`, `work-issue-assign`, `work-issue-assign-picked`, `work-issue-mine`, `work-board-links`, `work-board-mine`, `work-card-assign`, `work-ask-new`, `work-ask-existing`, plus Thai `work-issue-done-th`, `work-issue-assign-th`, `work-board-links-th`, `work-ask-new-th`. Checked in Black, Graphite and Light. Existing Space board and issue shots change where the assignee is now a button and the issues toolbar has Mine; Local board shots gain the Ask icon.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
