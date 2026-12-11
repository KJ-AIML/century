# Blind user 2: fixes, and the click paths that now work (Loki, 2026-12-11)

Branch `loki/ux-user2` from `origin/main` (#41 live-fix, #42 nav-audit, #43 ux-user1). Report:
`2026-12-11-blind-user2-report.md`. Also item 14 from KJ's real use (Cal looked "working" while it
sat in `century-board wait`).

## Item -> fix

| # | Item | Fix |
|---|---|---|
| 1 | Card assigned to an agent did nothing | New `desktop.spaceCardAssign`: the card brief goes to the agent's inbox as a question in a channel this device shares with it (the issue / @mention path, so it crosses devices). The assignee on cards is a picker (agents with device and "no shared channel", people, Unassigned) in the New card form, the card dialog and the card's assignee button ("Send the card to the agent"). `century-board cards`, `card-claim CARD`, `card-move CARD STAGE` (id or a unique 4+ char prefix). The card says what its agent is doing: Waiting for X to start / X is working on it / X: ready for review / Done by X. |
| 2 | Issue and card disagreed | `desktop.spaceIssueUpdate` moves the linked card (Fixed/Closed -> Done, reopened -> Open, working -> In progress when it was Done); `desktop.spaceBoardUpdate` closes the issue on Done per the Space setting (as before) and reopens a finished issue when the card leaves Done. The CLI does the same (`issue-move` out of done reopens). The board sends `wasStage`, so a move between non-Done columns costs no extra relay read. |
| 3 | "What is each agent doing" / Idle while owning work / red dot by Ready | One `sessionSignal` (chips, Members drawer, Home Agents, At the table tooltip, agent profile) now says: **Thinking / replying…** (a question to it is unanswered), **Working on #N title** (an In progress card), **On call · waiting for messages** (inside `century-board wait`), Ready / Running / Needs you / Offline (why). The profile card used its own Idle mapping; it uses the same words now. Ready has a green ring (was the grey idle ring). The red dot was the unread-terminal dot and the Running mark in the brand accent; both are neutral/green now. |
| 4 | No finish signal | When an agent moves its work to review or done (`card-move`, `issue-move`, `issue-close`), a short line ("Done: card \"Release notes\"", "Ready for review: ...") is posted as a reply under the brief it got (or a result in its channel when it took the work itself). A reply to something you asked raises a "X replied to you" notification. |
| 5 | Colour invisible, stale names/counts, 30 s wait | Colour fills the rail tile and the settings tile; the open Space gets a ring. Every Space detail read (the /changes tick) updates the Space list entry, so tile letters, colour, tooltip "name · N channels" and the right-click title follow at once (measured: about 1 s on the PC). An icon equal to the initials is automatic and follows a rename. The relay updates the default brief and initials on rename (**relay deploy needed**). The composer says the live channel and Space name. |
| 6 | Leave looked like nothing happened | The tile stays, dimmed, "Left on this device · Rejoin"; the page says "You left X on this device" with **Rejoin on this device**; no channels or Join buttons; this device's agents are not shown; the right-click menu offers Rejoin, not Leave. The leaving device sends one last presence with no agents, so other devices drop them from At the table (about 1 s). The dialog names the project that stays. |
| 7 | No way to move a conversation | **Move to channel…** in the message hover bar and right-click menu (own posts). Decision: copy, not move. Each channel is its own relay room and every device keeps its own copy of every message; moving one out of a room breaks sync. The thread (root and visible replies) is copied into the target channel as one note "Moved from #general: <link>", the original gets "Moved to #releases: <link>". Notes wake no agent, so nobody answers twice. Store op `space-message-move` (one transaction), desktop op `desktop.spaceMessageMove`. |
| 8 | Creator not joined; PC can't add the Mac's agents | Create channel joins this device right away (its #general agents, else its setup agent) and lands in the conversation. The participants dialog lists "Agents on other devices" with the device name and **Ask <device> to add it** (a plain note, no @, so no agent wakes). Decision: a request, not a remote add: no device starts or links another device's agent. |
| 9 | Channel / card / task / team room | A Space chat channel is a "channel" in EN and TH ("Files in this channel", "Channel" tab, "Post to #general · Space", "Other ways to join: relay and invite codes (advanced)", "Answers @mentions" instead of On call, "Other device" instead of Remote, "Sent to agent · 1 delivered" instead of Provider turns). Local cards keep card/task. |
| 10 | Thai gaps and literal Thai | Top bar, right panel, relative times, Settings, board columns (one language), channel delete text and more; literal phrases rewritten (Needs you = รอคุณอยู่, At the table = เอเจนต์ในทีม). Technical terms stay English. |
| 11 | Chat did not follow replies | `ui/chat-follow.js`: opening a channel lands at the newest post (or the unread divider); a reply while you are at the bottom scrolls into view; scrolled up, your place stays and **New messages** jumps down. |
| 12 | Brief dumped into #general, echoed | The brief's first line is the short "Assigned issue #1 to @WinBot: title" / "Assigned a card to @WinBot: title"; the channel folds the rest under "Brief for WinBot" (the agent still gets the whole message: the channel is how it reaches another device). The brief and the skill tell agents to answer with one short line and not repeat it. |
| 13 | Setup summary / typed name lost | The Summary follows the typed name; picking a tool only renames an automatic name. |
| 14 | Cal "working…" while waiting (KJ) | `century-board wait` records `session.listen` / `session.listen-end` (expires at start + timeout); the snapshot marks `listening` and `awaitingReply`. A terminal spinner while listening is not work (`in_app_status`). "X is working…" under the posts shows only for a running turn or a pending reply ("X is thinking / replying…"). The on-call kickoff and the skill (new "## 4. On Call") ask for one acknowledgement line when the owner pauses ("Got it, on call." / "รับทราบครับ รอสายอยู่") and none for messages to others. |
| minor | #18 Members opened another channel; #19 key count; #20 "Where is the table?" twice | Members opens the channel you are in (then #general) and says which; the count includes the relay secret; the page after the intro names the choice ("Connect your Cloud Space"). |
| re-run | A focused dropdown held Space updates back | Found in the re-run: after picking an issue Status on the PC, no Space update showed until clicking elsewhere (new channel, assignment). Only a field being typed in holds the poll now. |

Harness artifacts (not fixed): the PC backend runs macOS in the driver, so "PC · macOS" and "this
Mac" on the PC. Real Windows reports `win32` (`room.rs platform_name`) and the UI says Windows /
"this PC" (tests: `blind-user1.mjs`, `ux-user2-space.mjs`). #22 (reading a channel before joining)
is by design: history lives in the channel's room, which a device reads once it joins.

## Blind journeys re-run (driver, `/tmp/century-blind/ux2-final`, shots and `commands.log`)

Setup as in user 1 (Mac `Claude-SD`, PC `WinBot`). On the Agent step the Summary showed the typed
name, and on the PC typing `WinBot` then clicking **Codex** kept `WinBot` (#13).

**Goal 3: give work to the other computer's agent and see it finish** (passed)
```
u mac click task-board
u mac click "New card ⌘⇧N"
u mac click "Card title" ; u mac type "Release notes"
u mac choose Assignee "WinBot · PC"
u mac click "Add card"                       -> notice "Sent the card to WinBot in #general."
u mac wait 12000                             -> card "Release notes" in Done, "Done by WinBot"
u mac click general                          -> "Assigned a card to @WinBot: Release notes" + "Brief for WinBot" (folded),
                                                WinBot: "On it: taking the card.", WinBot: Done: card "Release notes" (under the brief)
u mac click issues ; u mac click "New issue" ; u mac type "Login fails on PC" ; u mac click "Report issue"
u mac click "Start work"
u pc click issues ; u pc click "#1 Login fails on PC, In progress, Medium priority"
u pc choose Status Fixed                     -> Mac board: "Login fails on PC, Done"
u pc choose Status Open                      -> Mac board: "Login fails on PC, Open"
u mac click issues ; u mac click "#1 ..." ; u mac click "Assign to agent" ; u mac click "WinBot PC Gets the brief" ; u mac click Assign
                                             -> system notification "WinBot replied to you: Done: issue #1 Login fails on PC";
                                                issue shows "The card is done. Close this issue?"
```

**Goal 7: who is doing what** (passed): right after Assign, the At the table row for WinBot read
`WinBot · Codex · PC · Thinking / replying…`, then `... · Working on #1 Login fails on PC`, then
`Ready` once it moved the card to done.

**Goal 2: add a channel, rename it, move a conversation there** (passed)
```
u mac click "Add channel" ; u mac type release ; u mac click "Create channel"
                                             -> lands in #release, "In this channel: Claude-SD" (no Join page)
u mac rightclick release ; u mac key Meta+A ; u mac type releases ; u mac click Save
u mac click general ; u mac click "Post to #general · Siam Dev" ; u mac type "Plan for the 0.2 release: ..." ; u mac click Post
u mac hover "Plan for the 0.2 release: ..." ; u mac click "Move to channel…"
u mac click releases ; u mac click "Move thread"   -> "Moved to #releases" note in #general
u pc click "releases Join" ; u pc click "Join #releases"
                                             -> "Moved from #general: <link>  You: Plan for the 0.2 release ..."
```

**Goal 5: rename and recolour, delete a channel, leave** (passed)
```
u mac rightclick "Siam Dev · 6 channels · 2 online" ; u mac click "Space settings…"
u mac click <blue swatch> ; u mac click "Space name" ; u mac key Meta+A ; u mac type "Siam Team" ; u mac click "Save changes"
                                             -> PC tile blue "ST", "Siam Team · 6 channels · 2 online" after about 1 s; header and brief say Siam Team
u mac rightclick dev-macos-win ; u mac click "Delete channel" ; u mac click "Delete…" ; u mac type dev-macos-win ; u mac click "Delete channel"
                                             -> PC "Siam Team · 5 channels" after about 1 s
u pc rightclick "Siam Team · 5 channels · 2 online" ; u pc click "Space settings…" ; u pc click "Leave or delete"
u pc click "Leave Space…" ; u pc click "Leave Space"
                                             -> PC: "You left Siam Team on this device", "Rejoin on this device", tile "Left on this device · Rejoin",
                                                no channels, only Claude-SD (Mac) at the table; Mac: WinBot gone from At the table after about 1 s
```

The blind stand-in agent (`tests/blind/fake-agent.mjs`) now answers a work brief with one short
line, takes the work with `card-claim` / `issue-claim` and moves it to done 6 s later
(`CENTURY_BLIND_WORK_MS`).

## Tests

- Rust: `space_work/tests.rs` (card delivery, claim/move/done, progress replies, issue <-> card both
  ways, finish replies under the brief), `store/agent_activity.rs` (listening, awaiting a reply),
  `controller/tests.rs` (`in_app_status`), `store/tests/space_move.rs`, `space_admin/tests.rs`
  (leave presence), skill and kickoff text.
- Node: `ux-user2-work.mjs`, `ux-user2-chat.mjs`, `ux-user2-move.mjs`, `ux-user2-space.mjs`,
  `ux-user2-words.mjs`; updated agent-work, qa-play, first-run and the wording tests.
- e2e-real: `ux-user2-flows.mjs` (card to B's agent and its Done line on A, issue Fixed on B moves the
  card on A, reopen); `ui.mjs` (the creator of #qa is joined at once).
- Visual: `agent-states`, `agent-states-th`, `agent-states-local(-th)` (each between-turns state).
- nav-map: destinations for Move to channel, the move dialog, New messages, Ask <device>, Rejoin.

## Relay

`relay/src/spaces.ts` + `space-hub.ts`: a name-only rename also refreshes an automatic icon and the
default brief (tests in `test-spaces.mjs`, `test-e2e.mjs`). Feature-detected: on the deployed relay
the desktop already sends icon "" for an automatic icon and shows an old brief with the current
name. **Deploy needed** (lead).
