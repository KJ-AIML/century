# Century blind usability test: user 3 (team lead, impatient, EN/TH)

Session: /tmp/century-blind/session-2026-12-11T13-48-29 (Century 0.8.1, about 100 driver actions)

## Results by goal

| # | Goal | Result | Where I got stuck |
|---|------|--------|-------------------|
| 1 | Both computers in one Space, @mention across in both directions | **Partly** | Setup and delivery worked. Both agents did reply across devices, but every reply was just "On it: <my question repeated>". Neither agent ever answered a question, for example "what OS are you on?" or "list docs/". |
| 2 | Give an agent a role or persona and see it behave differently | **Partly** | I found the profile (Session > ⋯ > Agent profile…), saved "Code reviewer" with a terse persona, and the badge showed up everywhere. The behaviour did not change: it still said "On it: …" and never used the "REVIEW:" prefix I asked for. |
| 3 | Hand work to the other computer's agent; it finishes and reports | **Yes** (thin result) | The card went to WinCodex on the PC, moved to In progress and then Done, and "Done: card …" was posted in #general. The card has no result or summary, and I couldn't open the file it mentioned. |
| 4 | Close and reopen the app, agents come back | **Skipped** | The driver has no restart. Clicking the PC's window close button did nothing I could see: no quit and no "keep running in background?" message. |
| 5 | See who is online and what each agent is doing | **Partly** | "At the table" (green dot + Mac/PC) and the rail tooltip ("2 online") are good. Which devices are online only appears in Space settings > Members. I found no "doing X right now" line. Status only says Ready/Running. |
| 6 | Delete a channel, then leave the Space on one computer | **Yes** | Delete worked on both machines, Thai names included. Leave was clear and confirmed. After the PC left, the Mac still listed "PC Online" with "2 online". |

## Friction list (most severe first)

1. **MAJOR: the agents never answer the actual question** (goals 1 and 2). Every @mention reply was "On it: <my text echoed>". I waited 40 s and nothing more came. As a team lead I can't tell whether the agent did anything. I expected an answer, or at least a "working…" line followed by a result. Shots: /tmp/century-blind/session-2026-12-11T13-48-29/shots/0064-mac-shot.png, /tmp/century-blind/session-2026-12-11T13-48-29/shots/0072-pc-shot.png, /tmp/century-blind/session-2026-12-11T13-48-29/shots/0099-mac-shot.png.
2. **MAJOR: the persona has no visible effect** (goal 2). After "Save and restart" with "Terse. Start every reply with REVIEW:", Claude-TL still answered "On it: …". The role badge is the only sign anything changed. I expected the next reply to follow the persona. Shot: /tmp/century-blind/session-2026-12-11T13-48-29/shots/0099-mac-shot.png.
3. **MAJOR: a restart re-answers old messages** (goal 2). After the profile restart, Claude-TL posted fresh "On it:" replies to the setup ping and to the earlier "list the files" question. Channel noise; it looked like a duplicate bug. Shot: /tmp/century-blind/session-2026-12-11T13-48-29/shots/0099-mac-shot.png.
4. **MAJOR: the PC is labelled "macOS" on the Mac.** The chip says "WinCodex · Ready · PC · macOS", along with "shared with PC · macOS" and the tooltip "Session on PC · macOS". On the PC, the Quotas tooltip says "Claude · this Mac" for every tool. With a Mac/Windows team this makes me doubt which machine is which. Shots: /tmp/century-blind/session-2026-12-11T13-48-29/shots/0056-mac-shot.png, /tmp/century-blind/session-2026-12-11T13-48-29/shots/0043-pc-hover.png.
5. **MAJOR: a device that left still shows "Online"** (goals 5 and 6). After the PC left the Space, the Mac's Members list still said "PC Online · No agents" and the rail said "2 online". There was no notice on the Mac that the PC left. Shot: /tmp/century-blind/session-2026-12-11T13-48-29/shots/0168-mac-shot.png.
6. **MAJOR: clicking an agent chip in a channel threw me out of the Space** (goal 2). The view jumped to the Local place (the rail highlight moved from TL to the Century logo) under Sessions, with a different sidebar (Home/Board/Sessions/Insights). I had to find my way back through the rail. The Local "Board" said 2 while the Space task-board showed 0, which confused me. Shot: /tmp/century-blind/session-2026-12-11T13-48-29/shots/0075-mac-shot.png.
7. **MINOR to MAJOR: a done card has no result** (goal 3). The card dialog only says "Done by WinCodex", with no summary, output or link to the report message. Clicking "hello.txt" in Files said: "This file is a reference in the conversation. Attach its checkout to read it." I don't know what "attach its checkout" means, and the file name came from my own card title anyway. Shots: /tmp/century-blind/session-2026-12-11T13-48-29/shots/0115-mac-shot.png, /tmp/century-blind/session-2026-12-11T13-48-29/shots/0121-mac-shot.png.
8. **MINOR: no "currently doing" view** (goal 5). Status words are only Ready/Running/"on call", plus "0 working" in Sessions. Members with Online state sit inside Space settings. I expected one glance (top bar or sidebar) to show "WinCodex (PC): working on card X". Shot: /tmp/century-blind/session-2026-12-11T13-48-29/shots/0123-mac-shot.png.
9. **MINOR: setting the role is buried.** The path is agent chip > (Local) Session > ⋯ > "Agent profile…". An "Agent profile" section on the Overview page is collapsed or empty and gives no hint. I expected right-click or a click on the agent in "At the table" to offer "Edit role". Shots: /tmp/century-blind/session-2026-12-11T13-48-29/shots/0077-mac-shot.png, /tmp/century-blind/session-2026-12-11T13-48-29/shots/0078-mac-click-e296.png.
10. **MINOR: an assigned card is tagged "Question".** "Assigned a card to @WinCodex" carries a yellow "Question" pill, and so does every @mention. It's not a question.
11. **MINOR: different wording on each device for the same thing.** The Mac shows "WinCodex shared with PC · macOS" under my message; the PC shows "WinCodex gets a turn". Neither phrase tells me plainly that it was delivered. "Sent to agent · 1 delivered", shown on the other device, is the clear one.
12. **MINOR: the header still says "Connect your Cloud Space" after connecting.** The page title stays the same after the relay connects and the card turns into "Create your first Space". Shot: /tmp/century-blind/session-2026-12-11T13-48-29/shots/0015-mac-shot.png.
13. **MINOR: cramped text.** The channel topic in the header is cut off ("…announcements & c"), and the starter-layout tab "share-resources/space-manifest.json" is cut off in the setup dialog. Shot: /tmp/century-blind/session-2026-12-11T13-48-29/shots/0020-mac-shot.png.
14. **MINOR: the setup wizard is heavy for a team lead.** The words "worktree", "SPACE_TOOL_KEY", "Pinned Space brief" and "cargo not found" (4 of 5 tools ready) come with no hint of whether they matter. I clicked Continue on everything without reading.
15. **MINOR: the window close button gave no feedback** (goal 4). Clicking ✕ on the PC did nothing: the app didn't close and no message appeared.
16. **MINOR: the default agent name is "Codex-TL"/"Claude-TL"**, built from the Space initials, which reads like jargon. When I switched the tool, the name field was re-created, and my renaming attempt went nowhere (my own slip, but the field resets silently).
17. **MINOR: the Windows leave dialog shows a /tmp/… path.** The path is Unix-style on a "Windows PC". This may be the test rig.

## Top 5 improvements

1. Make agent replies real answers, or show progress clearly: "working…" and then the actual result. An echoed "On it: <question>" looks broken.
2. Make the persona and role visibly change behaviour on the next reply, and don't re-answer old messages after a restart.
3. Get device identity right everywhere. Don't call a PC "macOS", don't say "this Mac" on Windows, and mark a device offline or gone as soon as it leaves the Space.
4. Give one glance answer to "who is online and what each agent is doing": device presence plus the current card or task next to each agent in "At the table".
5. Keep me inside the Space when I click an agent. Open its profile and role editor in place instead of jumping to the Local Sessions place. Show the outcome on done cards, and let me open files they mention.

## What worked well

- Onboarding is short and friendly. Pasting the relay URL and secret gave "Relay connected" right away.
- The second computer joined the existing Space automatically after Connect, with no invite code. Setup ends with a live test ping that proves the agent is on call. Very reassuring.
- @mention autocomplete is fast, shows tool, device and OS, and Enter accepts it. Cmd/Ctrl+Enter posts. "Sent to agent · 1 delivered" is great feedback.
- Handing off with a card is simple: title, assignee "WinCodex · PC", Add. The card moved itself to In progress and then Done, and the agent posted in #general.
- Role badge "Code reviewer" appears in the sidebar, the channel chip and the session view.
- Thai works end to end: a Thai channel name ("Thai is fine" hint), Thai messages, and typing the Thai name to confirm deletion.
- Right-click on a channel opens clear settings: Mute, Move, Archive, then Delete with name confirmation. Deleting synced to the other device at once.
- The Leave dialog explains clearly what happens to files and other devices. The result screen offers "Rejoin".
