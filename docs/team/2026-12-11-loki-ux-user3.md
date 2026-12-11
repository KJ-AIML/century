# Blind user 3: fixes (Loki, 2026-12-11)

Branch `loki/ux-user3` from `origin/main` (0dbb9a0). Report: `2026-12-11-blind-user3-report.md`.

## Item -> fix

| # | Item | Fix |
|---|---|---|
| 1 | A device that left still showed Online / "2 online" | Leave sends its last presence with `left: true`. The relay (new) drops that device's row, so the device list, the members route and the Space list count `onlineDevices` lose it at once. An older relay keeps the empty heartbeat, which has no folder and no agents. The desktop reads "online, no folder, no agents" as left (`space_members::departed`) and drops it from the Space detail, the members answer and the fallback. Before forgetting the Space, the leaving device posts the note "PC left the Space." in its #general and sends it straight away (notes wake no agent). Quitting Century sends `offline: true` presence for every Space, with a 3 s cap. A new relay marks the device offline at once and keeps its agents listed. An older relay counts it as a heartbeat, and the device goes offline after the 90 s window as before. |
| 2 | Clicking an agent in a channel jumped to Local | Inside a Space, `data-act="session"` (roster chips, @mentions, message authors, At the table rows) opens the agent's profile dialog in the Space (`openSpaceAgent`). The dialog also works for an agent that is not in a heartbeat yet: this device's new agent, or a mirrored agent from the room. Only **Open session** (`data-leave="1"`, in the dialog and in the right-click menu) goes to Local Sessions. The Space sidebar counts are already Space-only. The Local "Board 2" only showed up because of the jump. |
| 3 | Done cards had no outcome; "Attach its checkout" | `century-board card-move CARD done --summary TEXT` (also `issue-move` and `issue-close`) writes the summary to the card. A new relay stores it in `result` (`boardResult: 1`). An older relay gets it under the notes as "Result: …". The summary also goes under the "Done: …" line in the thread. Cards show a two-line **Result** on the board and a Result box in the card dialog, with paths and links marked. New `century-board share FILE [--as NAME]` puts a text file (512 KiB at most) into share-resources/. Clicking a file the Space does not have here gives one of two messages. If an agent on another device wrote the post or was asked in it: "This file is on PC. Ask WinCodex (PC) to share it to share-resources/ …" with **Ask WinCodex to share it**, which posts the request to that agent. If the file is already shared: "Open it in #share-resources", with a button. Local cards keep their old wording. Briefs and the skill tell agents to use `--summary` and `share`. |
| 4 | What each agent is doing, at a glance | Each heartbeat agent row now carries `activity` ("listening" in `century-board wait`, or "replying" to an unanswered question) and `lastActiveAt` (its newest post). Both change only when the agent acts, so an idle Space keeps the same fingerprint. Before this change, another device's "On call" never showed here, because `listening` was only known on the agent's own device. Now `withHeartbeat` applies it to mirrored agents. At the table rows show a second line, e.g. "On call · waiting for messages · active 2m ago" (it wraps instead of being cut off). The tooltip includes "(online)" / "(offline)". The Members drawer shows the same line under each name. The agent dialog adds "Last active". |
| 5 | Restart re-answered old messages | App: `century-board wait --after N` stores the agent's read cursor (`session_read_cursor`, which never moves back). Inbox rows now carry `handled: true` when the agent replied to them or its cursor went past them. The kickoff, the CLI help and the skill say to skip rows marked handled. The blind stand-in now ignores handled rows and waits with `wait`. In e2e-real autostart, the Claude stand-in no longer keeps its own answered list. It answers message N, restarts, and does not answer N again (checked). |
| 6 | Polish | The "Question" badge only shows when a post asks something ("?" or a Thai question word) or when Question was picked without an @mention. Briefs and plain @mentions get no badge. The delivery line reads the same on both devices: "Sent to WinCodex · <its status>" (it was "shared with PC · macOS" on one device and "gets a turn" on the other). The Space sidebar says "Not set up here" (it was cut off). **Setup wizard: not changed.** It is owned by `loki/editable-setup` (see below). |

Test harness only (no app change): the blind stand-in (`tests/blind/fake-agent.mjs`) reads `century-board profile` for each reply. It prefixes `[Role]` and the persona's "Start every reply with X". It gives short real answers ("I'm on Windows.", lists the folder, "Hi, I'm on call…"), not "On it: <echo>". It writes a file named on its card, finishes with `--summary` and shares files when asked. The driver sets `CENTURY_BLIND_OS`. The "PC · macOS" / "this Mac" text on the PC comes from the harness, which runs a macOS backend for the PC. A real Windows build labels it from `platform_name()` (covered by earlier tests).

## For the setup wizard owner (not changed here, per lead)

The tester's wizard notes:
- The file tabs row cuts off "share-resources/space-manifest.json". `.sw-tabs` scrolls sideways; it could wrap instead.
- Jargon with no hint: "worktree", "SPACE_TOOL_KEY", "Pinned Space brief", and "cargo not found" next to "4 of 5 ready". The tester could not tell whether any of these matter.
- The page title stays "Connect your Cloud Space" after the relay connects.
- The default agent name is "Codex-TL".

## Blind journeys

Not re-run (lead: KJ will test by hand to save usage). Click paths to try:
- Goal 2: `#general` → click the `WinCodex` chip (or `@WinCodex`) → profile dialog, still in the Space → **Agent profile** → set the persona "Start every reply with REVIEW:" → **Save and restart** → ask "@WinCodex what OS are you on?" → reply "REVIEW: [Code reviewer] I'm on Windows." → no repeat answers to older messages.
- Goal 3: task-board → **New card** "write hello.txt", Assignee "WinCodex · PC" → Done card with **Result** "Wrote hello.txt …" → #general Files → `hello.txt` → "This file is on PC…" → **Ask WinCodex to share it** → reply "Shared it: share-resources/hello.txt" → click it → **Open in #share-resources**.
- Goal 5: At the table shows "On call · waiting for messages · active …" for both devices' agents.
- Goal 6: PC: Space settings → Leave Space. Mac: PC gone from At the table / Members, rail "1 online", "PC left the Space." in #general.

## Tests

- Rust: `space_members` (departed), `space_admin` (left note sent before the bindings go, `left: true`), `space_work` (summary on a current and an older relay, share), `store/agent_activity` (handled after a reply or a cursor; heartbeat activity), kickoff and skill text.
- Node: new `tests/ux-user3.mjs`; updated delivery, blind-user1, members-drawer, space-admin, ux-user2-work. nav-map: new start `space-agent-dialog`, plus a rule that a session click inside a Space opens the agent dialog in the Space.
- e2e-real: Leave drops B from A's devices and online count; autostart answers N exactly once across a restart; the agent row opens its profile, then Open session.
- Relay: `test-e2e.mjs` (offline / left presence, card `result`).

## Relay

`relay/src/space-hub.ts`: presence `left` / `offline`, board card `result` column, `boardResult: 1`. All feature-detected or harmless on the deployed relay. **Deploy needed** for instant leave/quit presence and the `result` field (an older relay falls back to the notes).
