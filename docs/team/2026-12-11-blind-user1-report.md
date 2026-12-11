# Century: blind first-time-user test, user 1

Session: /tmp/century-blind/session-2026-12-11T03-09-40 (screenshots in shots/, shown below as NNNN)
Actions: about 250 driver commands, about 20 minutes of app time.

## Did I reach the goal?

PARTLY.

- Install and connect both computers to one relay: YES. Easy, about 3 minutes.
- @mention the PC agent from the Mac and get an answer: NO. BLOCKED. The PC agent from setup (PcCodex, Codex "In Century") stayed on "Starting" for more than 18 minutes and never answered. Three more PC agents I made were never visible from the Mac, so I could not @mention them.
- @mention the Mac agent from the PC and get an answer: YES, but only after I found a workaround. The Mac agent from setup (MacClaude) was "Tracked · not run by Century" and stayed silent. It answered only after I clicked "Reopen terminal" on its session page.
- See who is online: YES. The Members panel (people icon in the channel header) shows "Online · 2 devices", but it labels the Windows PC as "macOS".
- Find the PC agent's session: YES. Click the agent chip, or Sessions. It shows the "Starting" state, but no reason or error.
- Make the Mac's own agent answer: YES, after a second "Reopen terminal". A new "In Century" Claude session (MacClaude2) got the message and printed "On it" in its terminal, but its reply never showed up in the channel.

I got stuck on step "Mac -> PC agent". I tried 6 ways around it: wait, Stop run, New session (Codex), New session (Claude), adding the agent to the channel on the PC, and the Members "Mention in the composer" button. None worked.

## Friction log, in order

1. MINOR: the workspace folder name is asked twice. "Create your first Space" asks for it, then the "Set up Home on this Mac" wizard asks again (prefilled). 0014
2. MAJOR: the setup wizard on the Mac made a "Tracked / not run by Century" agent, not a running one. In step 4 I picked Fresh session + Claude (named MacClaude) and clicked "Make folder and join". The header then said "MacClaude · Status unavailable · Tracked", posts said "tracked · not run by Century", and the tooltip said "External terminal — sync via century-board". Nothing told me what to do next, or that no agent was running. On the PC, the same wizard with Codex made an "Auto / In Century" agent. Same wizard, two different results, no explanation. 0025, 0048. I expected the agent to be running and on call, or the wizard to tell me what to run.
3. MAJOR: the Windows PC is labelled "macOS" everywhere on the Mac side: "PcCodex · PC · macOS · Device online", "shared with PC · macOS", autocomplete "Codex · PC · macOS", Members "PC macOS Online". The PC's own Quotas tooltip says "Agy · this Mac · …". This made me doubt the whole cross-OS setup. 0048, 0051, 0124, hover at 0036
4. BLOCKER: the PC agent from setup stays on "Starting" forever, with no feedback. The Mac's post "@PcCodex hi…" became Question -> PcCodex. On the PC: "PcCodex gets a turn · Provider turns · 1 queued". The session page said "Managed run in Century · starting", the Transcript said "No activity recorded", and the message box said "This run is starting." This lasted more than 18 minutes, with no timeout, error or log. 0058, 0061, 0064, 0071. The only hint was a red line inside the "Stop run" confirm dialog: "This Codex run is no longer connected." (0091). The status still said "Starting" afterwards, and there was no Restart button (0094).
5. MAJOR: the agent's status differs depending on where you look. PcCodex is "Starting" on the PC but "Idle" and "Device online" on the Mac (0124). MacClaude shows "Idle", "Offline", or "Device online" on different PC screens (0087 vs 0058). The Space tooltip flips between "2 online" and "1 online".
6. MINOR: "Board connection" on the Windows PC shows bash `export ...` / `"$CENTURY_BOARD" inbox` instructions. 0068
7. MAJOR: a session started with "In Century" came out as "Track external · Linked · read-only · Status unavailable" with "A Codex terminal window opened". It happened twice (Codex 1 by accident, then PcCodex2 on purpose). 0100, 0111
8. MAJOR: I couldn't change dropdowns, including Tool, Task, "Join with session on this device" and "Addressed session". Clicking an option, typing, and arrow keys all did nothing. Workaround for the tool: Settings -> Agents and quotas -> Default tool = Claude. I never managed to pick a Task or "Join with session". (Possibly partly the harness.) 0103, 0106, 0212
9. MINOR: Enter in the New session dialog started an unwanted session (Codex 1), which then clutters every list. 0099
10. MAJOR: the Mac agent answers only after "Reopen terminal", and it is a hidden one-shot. The first click made MacClaude answer the PC. Later, the Mac's own @MacClaude got no answer until a second click. The chip kept saying "Status unavailable · Tracked · not run by Century" even while it was answering. 0127, 0130, 0225
11. BLOCKER: agents added on the PC never show up on the Mac. On the PC I added PcCodex2 and PcClaude to #general via Task participants -> Add. The PC header shows them (PcClaude "Terminal open · On call"). On the Mac, Members still said "Not in channel" after 30-second refreshes, manual Refresh and switching places. The Mac autocomplete said `No matches for "PcCl"`, and the Mac's Add dialog lists only MacClaude and PcCodex. 0142, 0145, 0149, 0183, 0204
12. MAJOR: Members "Mention in the composer" inserts a mention that doesn't count. "@PcClaude" was posted as plain text: not highlighted, typed as "Note" not "Question", and not addressed. PcClaude was "on call" but never replied. 0194, 0197, 0202
13. MAJOR: an "In Century" Claude agent replies only inside its own terminal. MacClaude2 was on call in #general, and its terminal printed "< You: @MacClaude2 hello…" and "> On it: …", but nothing showed up in the channel. 0251, 0256
14. MINOR: two different things are both called "Home": my Space, and the Local place's "Home" dashboard with "#general · Home" tasks. Clicking "Done" in Settings sent me to the Local place. I lost my place several times and once added an agent from the wrong #general. 0084
15. MINOR: the Members panel contradicts the channel header. MacClaude2 is in the "In this channel" strip, but Members lists it as "Not in channel". 0251
16. MINOR: the people list in the Task participants dialog is missing from `see`, so I had to click by coordinates. 0132

## Top 5 things that would have made it obvious

1. One clear "agent is live" state, the same on both computers: Running / Waiting / Dead (why) + Restart. Today I saw a mix of Starting, Idle, Offline, Status unavailable, Tracked, On call, Auto and Remote that contradict each other.
2. Setup should end with a working agent and prove it with a test ping ("MacClaude answered ✓", or "not running yet: click Start").
3. Errors where they happen: "This Codex run is no longer connected" should be on the session card and the channel chip, not hidden inside the Stop confirmation.
4. Agents added on one computer should be visible and @-mentionable from the other. If that needs a "share with team" step, say so next to Add. "Add" vs "Join with session on this device" vs "Shared with team" was never explained.
5. Correct device labels and syntax. A Windows PC should never say "macOS" or "this Mac", or show bash `export` instructions.

## What worked well

- The onboarding is short and friendly. Pasting the relay URL and secret gave a clear "Cloud Relay connected and saved." (0009)
- The PC found and joined the existing Space by itself as soon as it connected to the same relay. No invite code was needed. (0035)
- The setup wizard is clear: its steps (folder, channels, tools and secrets, agent) show what will be created and preview the starter docs. (0014-0017)
- Messages sync both ways quickly. Each post is labelled with where it came from ("You · Mac", "You · PC"), and delivery lines like "gets a turn" or "inbox only (note)" are a good idea.
- @ autocomplete for known members turns a post into a targeted Question.
- The Members panel (Online · 2 devices, grouped by device, with workspace paths) is the right answer to "who is online". It is just mislabelled and stale.
- Once the Mac agent ran, its cross-device answer came back within seconds as a threaded "Reply to You · PC".
