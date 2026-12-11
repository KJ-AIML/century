# Blind user 1: fixes, and the click path that now works (Loki, 2026-12-11)

Branch `loki/ux-user1`, based on `loki/live-fix` (PR #41) with `loki/blind-driver` merged in
(test-only code). Report: `2026-12-11-blind-user1-report.md`.

## Step by step: a Mac and a Windows PC in one Space, each @mentions the other's agent

Every step is a visible button or field. Nothing is hidden: setup itself starts each agent and
proves it answers.

**On the Mac**

1. Welcome: **Next**, pick **Connect a Cloud Space**, **Next**, **Take a seat**.
2. Type the **Relay URL** and the **Relay access secret**, press **Connect**
   ("Cloud Relay connected and saved.").
3. **Space name**: `Home`, press **Create and set up**. (The folder name is asked once, in the
   wizard's first step, prefilled `home-ws`.)
4. Wizard: **Continue** three times (folder, channels, tools). On **Agent**, pick **Claude**,
   **Agent name** `MacClaude`, press **Make folder and join**.
5. The last screen, **Is MacClaude answering?**, starts MacClaude, sends it a test ping in
   #general and waits. It ends with "MacClaude answered. It is on call for @mentions." Press
   **Open #general**. The chip says `MacClaude · Ready · On call`.

**On the PC**

6. Welcome: **Next**, **Connect a Cloud Space**, **Next**, **Take a seat**, the same relay URL and
   secret, **Connect**. The PC finds Space Home by itself.
7. **Set up on this device**, **Continue** three times, keep **Codex**, **Agent name** `PcCodex`,
   **Make folder and join**.
8. **Is PcCodex answering?** ends with "PcCodex answered." Press **Open #general**. Both chips say
   **Ready** on both computers (`PcCodex · Ready · PC · Windows` on the Mac).

**Mac asks the PC agent**

9. On the Mac, click the message box in #general, type `@PcCo`, pick **PcCodex** in the list,
   type `which OS are you on?`, press **Post**. It shows as **Question → PcCodex**; within
   seconds `PcCodex: On it: which OS are you on?` arrives as a reply.

**PC asks the Mac agent**

10. On the PC, in #general type `@MacCl`, pick **MacClaude**, type `hello from the PC`, **Post**.
    MacClaude's reply arrives on both computers.

**Another agent on the PC, visible on the Mac**

11. On the PC: **Ctrl N** (New session), **In Century**, Tool **Codex**, Nickname `PcCodex2`,
    **Start Codex**. It is a managed run, `Ready`.
12. **#general**, **Add** (next to "In this channel"), **Add** on PcCodex2, **Done**. The dialog
    says Add puts an agent of this device in the channel on every device.
13. On the Mac, within one sync, PcCodex2 is in the chips, Members and the @ list. `@PcCodex2
    status please` gets its answer.

The Members drawer's **Mention in the composer** does what picking from the @ list does (the post
is a Question addressed to that agent).

Driver run: `/tmp/century-blind/ux1-final` (screenshots, `commands.log`). The exact commands:
see "Recorded click path" below.

## Item → fix

| # | Report item | Real app? | Fix |
|---|---|---|---|
| 1 | Folder name asked twice | yes | First-run "Create your first Space" asks only the Space name; the wizard asks the folder (prefilled). |
| 2 | Wizard: Mac gets a not-running agent, PC a different one; nothing proves it works | yes | #41 made both runnable; the wizard now ends on **Is X answering?**: starts the agent (managed run or Century's terminal), posts a test ping to it in #general, waits up to 90 s, shows its answer, or why not (**Try again**, **Open session**). Same on both OSes. |
| 3 | PC labelled macOS | harness | The PC backend in the harness is macOS. The app reports `win32` from the build OS (`room.rs platform_name`), and the UI says Windows for it (tested in `tests/mentions.mjs`, `tests/blind-user1.mjs`). Quotas "this Mac/PC" is also from the build OS. |
| 4 | Codex stuck on Starting, "1 queued", no error, no Restart | yes | Root cause: onboarding created the managed session without starting it and left it `starting` in the board, so a question to it was queued for a run that never existed. Onboarding now marks it offline; **Restart run** gives the new run every unanswered direct question that waited (inbox or stale queue); a failed run carries its reason (`statusReason`, the run's last system line) on the card, chip and session page; Stop on a run that is not connected stops the card instead of an error; Restart run is always offered for a managed run. |
| 5, 15 | Status differs per place and device; Space "2 online"/"1 online" flips | yes | One function (`visuals.js sessionSignal`) for the session list, chips, pills, Home, sidebar, Members drawer: **Running / Ready / Needs you / Offline · reason**, plus the device for a remote agent. Remote agents use the status their own device publishes. The open Space's "N online" counts its live device list. 15's "in strip but Not in channel" was #11. |
| 6 | Bash board instructions on Windows | harness | The instructions come from the backend by build OS (PowerShell on Windows, existing Rust test `connection_quotes_shell_literals...`). |
| 7 | "In Century" gave "Track external · read-only" | harness | The driver turned managed runs into linked sessions. The driver now lets the host run them with a stand-in `codex` app-server; the app path was always managed (step 11 above). |
| 8 | Dropdowns could not be changed | harness | Native `<select>`s; typeahead works in Chrome (checked), but a headless popup cannot be clicked. The driver now prints the choices when a dropdown is clicked and has `u <dev> choose <dropdown> "<choice>"`. |
| 9 | Enter in New session started a session | yes | Enter on a dropdown never submits its form. |
| 10 | Starting the agent not obvious; chip stale | yes | The delivery line under a post says why an agent will not answer and has its button: **Start terminal**, **Restart run** or **Run in Century**. Chips follow the one status. |
| 11 | Agents added on the PC never on the Mac | yes | **Add** in a Space channel's participants dialog joined the card only on this device. It now joins the channel's room (`desktop.spaceJoinChannel`). An agent added by an older build shows "Only on this device" with **Share**. The team-room invite tools are folded under "Team room tools (advanced)" there. |
| 12 | Members "Mention in the composer" was plain text | yes | It addresses the post like the @ list (same `addressMention`); an agent not in the channel says to add it first. |
| 13 | In-Century Claude reply never reached the channel | yes (via #11) | The agent had been added with the local-only Add, so its posts had no room link to go out on. With #11 it does; checked in the driver (PcClaude's reply reached the Mac). |
| 14 | Two "Home"s; Done in Settings goes to Local | — | For the lead: `loki/nav-audit` owns it. |
| 16 | Participants list missing from `see` | yes | The list is `role=list` with a labelled `listitem` per person (name, tool, device, shared state). |

## Tests

- Rust: `store/tests/ux_user1.rs` (restart takes questions that waited, also ones queued for a run
  that never existed; failed run carries its reason), `controller/tests.rs` (Stop on a run that is
  not connected).
- Node: `tests/blind-user1.mjs` (one status and reasons, start buttons in the delivery line, Space
  Add and Share, Members mention, Enter on dropdowns, setup check screen, Space online count);
  updated status words in home-needs, members-drawer, mentions, overview, qa-play,
  worktree-and-signals, session-run-hint, first-run; Windows E2E text (`.channel-state` now
  `Needs you · approval` / `Ready`, selectors unchanged).
- e2e-real: `tests/e2e-real/ux-user1-flows.mjs`: Mac @mentions a PC Codex nobody started, Restart
  run answers it on the Mac; an agent the PC adds to #general answers the Mac; a Codex that cannot
  start says why. Stand-in `codex` only (`tests/blind/fake-agent.mjs app-server`).
- Harness: `century-e2e-host` starts a managed run only when `CENTURY_E2E_CODEX_STAND_IN` names
  the first PATH folder and it holds `codex`, so the real Codex CLI never runs. The blind driver
  sets it to its fake-bin; `driver-selftest.mjs` follows the new setup screen.

## Recorded click path (driver, `/tmp/century-blind/ux1-final/commands.log`, `see`/`shot` omitted)

```
1. $ u mac click Next
2. $ u mac click "Connect a Cloud Space"
3. $ u mac click Next
4. $ u mac click "Take a seat"
5. $ u mac click "Relay URL"
6. $ u mac type <relay URL>
7. $ u mac click "Relay access secret"
8. $ u mac type <relay secret>
9. $ u mac click Connect
10. $ u mac click "Space name"
11. $ u mac type Home
12. $ u mac click "Create and set up"
13. $ u mac click Continue
14. $ u mac click Continue
15. $ u mac click Continue
16. $ u mac click Claude
17. $ u mac click "Agent name"
18. $ u mac key Meta+A
19. $ u mac type MacClaude
20. $ u mac click "Make folder and join"
21. $ u mac wait 8000
22. $ u mac click "Open #general"
23. $ u pc click Next
24. $ u pc click "Connect a Cloud Space"
25. $ u pc click Next
26. $ u pc click "Take a seat"
27. $ u pc click "Relay URL"
28. $ u pc type <relay URL>
29. $ u pc click "Relay access secret"
30. $ u pc type <relay secret>
31. $ u pc click Connect
32. $ u pc wait 3000
33. $ u pc click "Set up on this device"
34. $ u pc click Continue
35. $ u pc click Continue
36. $ u pc click Continue
37. $ u pc click "Agent name"
38. $ u pc key Control+A
39. $ u pc type PcCodex
40. $ u pc click "Make folder and join"
41. $ u pc wait 10000
42. $ u pc click "Open #general"
43. $ u mac click "Post to task #general · Home"
44. $ u mac type @PcCo
45. $ u mac click e165   (the "PcCodex" entry in the @ list)
46. $ u mac type "which OS are you on?"
47. $ u mac click Post
48. $ u pc click "Post to task #general · Home"
49. $ u pc type @MacCl
50. $ u pc click e212   (the "MacClaude" entry in the @ list)
51. $ u pc type "hello from the PC"
52. $ u pc click Post
53. $ u mac wait 15000
54. $ u pc key Control+N
55. $ u pc click "Nickname (optional)"
56. $ u pc type PcCodex2
57. $ u pc click "Start Codex"
58. $ u pc wait 4000
59. $ u pc click general
60. $ u pc click "Add or remove participants"
61. $ u pc click "Add PcCodex2 to task"
62. $ u pc click Done
63. $ u mac wait 8000
64. $ u mac click "Post to task #general · Home"
65. $ u mac type @PcCodex2
66. $ u mac click e220   (the "PcCodex2" entry in the @ list)
67. $ u mac type "status please"
68. $ u mac click Post
69. $ u mac wait 15000
```
