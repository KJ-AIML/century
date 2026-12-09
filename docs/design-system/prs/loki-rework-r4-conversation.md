# PR: Rework R4, the conversation (`loki/rework-r4-conversation`)

Row R4 of `docs/design-system/02-rework-build-plan.md`. Design: `century-brand/app-redesign/` (IA.md "Task conversation"; COMPONENTS.md "View header", "Roster strip", "Pinned bar", "Message row", "Outcome badge", "Delivery line", "Mention chip", "Composer", "Composer menu", "Tabs", "Right drawer"; INVENTORY.md 2.6, 2.8 "Joined chat", 5; renders `task-*`, `space-chat-*`, `composer-*`). Base: `loki/rework-r3-nav` @ `80e938d` (stacked on R3).

## What
One conversation view (`drawer()` / `threadRows()` / `taskComposer()` in `ui/views.js`) for Local task cards and joined Space #channels. A joined chat channel is still a local task bound through `localSpaces.channels`, so both open through `openTask`; the view switches to its Space form when the task is bound (`data-place="space"`). New `ui/conversation.css` (loaded after `sidebar.css`, scoped to `#sheet .live-desk.conv`, `#thread`, `#compose-shortcuts`, existing tokens only, 0 hex). `chat-slack.css` keeps only its three non-conversation rules.

- **View header (44 px):** stage ring (Local) or `#` (Space), title (`#desk-title`, still focused on open), stage chip (Local), topic (Local: goal, else project name; Space: channel topic), actions: Terminal (when the project has a folder), Copy agent brief, Back / Task board (`close-sheet`), details panel toggle (`desk-inspector`, icon + `aria-expanded`), `…` (opens the Card tab).
- **Roster strip (36 px):** "On this card" / "In this channel", today's chips (provider icon, status, branch, unread dot, mode tag Auto / On call / In Century / Native / Tracked / Remote), `+ Add` (`manage-members`).
- **Pinned Space brief:** `spaceDetail.space.pinnedBrief` under the roster, pushes the thread down, `×` hides it, a pin button in the header brings it back (`conv-brief`, per card, in memory).
- **Message row:** avatar 32 (provider icon on a raised tile; you = accent initials from your profile name), name, role badge (provider), device (`roomPeer`), time, outcome badge with glyph (Question warn, Result ok, Decision info, Reference / Handoff neutral), `→ audience`, reply-to line above the name (jumps to the question), Markdown body (same sanitised `inlineMarkdown`), code blocks, mention chips, file chips for files named in results / decisions / references / handoffs (open the Files tab on that post), delivery line with tone dots, Reply + "Waiting on you · 5m ago" and the warn highlight when an input targets you and is unanswered, mention-of-you info highlight, continued rows with hover time, hover toolbar (Read message), day dividers.
- **Typing line:** "Molt is working…" for participants whose session status is `working` (no typing data exists, so this is honest about what it shows).
- **Composer:** liquid card, 40 px text + 32 px bar: attach, Note ▾ (kind), Everyone ▾ (recipient), session & model, mic, Board post / Agent turn when available, Post (`button.primary`, so Ctrl/⌘ Enter still submits). Reply bar on top; "Posting to" kept as `sr-only` (smoke test reads it), the placeholder names the card or channel. @ $ / menus restyled (340 w, 28 px rows, menu surface).
- **Footer:** steps capsule, "⌘↵ to post" (mac) / "Ctrl Enter to post" (Windows), context % / usage.
- **Right panel:** tabs Files / Steps / People / Card with the 2 px accent underline and a close `×`; 288 px (264 at ≤ 1150), overlay with shadow at ≤ 900. "Waiting on a response" moved into the Files tab (design). Task context (participants, goal, Workflow / Exchange, stage track, Questions / Decisions / Results outline) moved from the collapsible block above the thread to the Card tab.
- Icons added to `visuals.js`: `file`, `pin`, `panel`.

Decisions (recorded, no question asked): roster strip kept for Space channels too (it holds the session actions; the design's avatar stack would duplicate it); outcome badge uses `.outcome[data-outcome]` because the old `.kind.*` colours are `!important` in `architectural.css`; composer `@` menu max width 410 -> 340 (`composer-shortcuts.js`).

## INVENTORY checklist (2.6 Task conversation, 2.8 Joined chat, 5 Composer)
| Today | Now | `invoke` / action |
|---|---|---|
| Toolbar: Conversation, Copy agent brief, Back / Task board, Hide/Show context | View header actions + panel toggle | `copy-task-brief` (`board.taskBrief`), `close-sheet`, `desk-inspector` |
| Kicker (project / stage), title | Header: ring, title, stage chip, topic; project in the title-bar crumbs | – |
| Roster chips (avatar, status, branch, mode tag) | Roster strip, same chips + Add | `session`, `manage-members` |
| Task context details (participants, goal, Workflow / Exchange, stage track, jump) | Card tab | `desk-figure`, `jump-question` |
| Workflow outline | Card tab (`#workflow-outline`) | `jump-question` |
| Thread: day separators, grouping, provider avatar, Deleted tag, kind badge, → audience, reply quote, mentions, handoff record, delivery line, Reply, provider turns, Read message | Message row (all kept) + device, file chips, waiting-on-you | `task.thread`, `message.post`, `reply-question`, `read-post`, `session`, `open-post-files` (new UI action) |
| Steps capsule | Footer | `open-steps` (`task.steps`) |
| Composer meter (Context N%, Usage details) | Footer | `nav` → tokens |
| Inspector tabs Artifacts / Steps / People / Card, "Waiting on a response" | Files / Steps / People / Card; waiting list in Files | `task.files`, `task.steps`, `step.add`, `step.toggle`, `file.pick`, `file.preview`, `file.reveal`, `request`, `input`, `open-session-terminal` |
| Card tab tools (stage, Attach folder, Open terminal, Copy agent brief, Install board skill, Ask a participant, Continue with…, Copy context, Copy task ID) | Card tab (unchanged) + header Terminal / `…` | `task.move`, `task.context`, `task.handoff`, `message.post` |
| Evidence (Mentioned files, Decisions & results, Go to message) | Files tab (unchanged content) | `inspect-post`, `jump-question` |
| Composer: reply bar, Posting to, placeholder, 12 000 chars, attach, kind, recipient, model picker, mic, delivery, Post / Post reply, Ctrl+Enter, drafts | All kept (Posting to is `sr-only`; "Everyone on task" option reads "Everyone") | `desk-files`, `model-picker` (`model.options`, `model.configure`), `composer-voice` (`desktop.voiceTyping`), `cancel-reply` |
| @ $ / menus, ↑↓ Enter Esc Tab, cap, hints | Restyled | `composer-shortcuts.js` |
| Joined chat opens the linked task | Same view, Space header + pinned brief | `task.thread`, `message.post` |

No `invoke(...)` op added or removed. New UI actions: `open-post-files`, `conv-brief`.

## Kept selectors
`#sheet[open] .live-desk`, `#thread .message`, `#thread [data-act=jump-question]`, `#thread [data-act=reply-question]`, `#thread .mention`, `#thread .message .reader-markdown p`, `#sheet [data-act=read-post]`, `#sheet [data-act=desk-tab][data-id=people]`, `.task-members`, `[data-form=message]` (+ `dataset.reply`, `requestSubmit`), `#message`, `[name=recipientId]`, `.composer-target strong`, `#sheet [data-act=close-sheet]` (top 46 px ≥ 45), `#sheet .sheet-scroll`, `#desk-title`, `#steps-capsule`, `#composer-meter`, `#task-evidence`, `#artifact-files`, `#task-steps`, `#workflow-outline`, `desk-roster-chip has-attention`, `desk-roster-branch`. `tests/windows/*` unchanged. `esc()` on every new value (title, topic, brief, device, file names, waiting age; asserted in `tests/conversation.mjs`).

## Tests (macOS, Node 26, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **89 passed** (81 + 2 + 1 + 5), 0 failed, 5 ignored.
- JS `tests/*.mjs` except team-chat: **10/10** pass (`mentions`, `delivery`, `composer-shortcuts` unchanged; new `tests/conversation.mjs`).
- Visual matrix: **307 shots, 0 console/page errors** (was 229). Two after runs: **307/307 identical**. Before (`tests/visual/out/before`, R3 head) -> after (`after-r4`, diffs in `after-r4/diff/`): 173 identical, 56 changed, 78 new.
  - Changed (intended): `local-task`, `space-chat`, `space-nav-general` (the view), `onboarding-1…4` (the dialog sits over #general), `local-board`, `local-overview`, `nav-home-from-board` (richer fixture thread: board card previews and recent posts).
  - New baselines (all sizes, both combos unless noted): `conv-card`, `conv-empty`, `conv-reply`, `conv-composer-at`, `conv-composer-slash`, `conv-composer-skill`, `conv-composer-focus`, `conv-tab-steps`, `conv-tab-people`, `conv-tab-card`, `conv-file-chip`, `conv-channel-brief-hidden`, `conv-panel-hidden` (1360), `conv-panel-open` (1040, 840: overlay).
  - Harness: a `type` step (`Input.insertText`), per-task fake `task.thread` (t1 #general: 7 posts incl. yesterday, code block, decision, waiting question; t2: question/reply/reference; t3: empty).
- Token lint: `conversation.css` 0 hex.

## Compared with the design renders
`task-dark-1360`, `space-chat-dark-1360`, `composer-at-dark-1360`, `answer-*`: header order and sizes, roster chips, pinned brief bar, day dividers, row geometry (32 avatar, name, role badge, time, outcome badge, → You), reply-to line, file chip, delivery dots, waiting highlight with Reply + "Waiting on you", code block, composer bar order (attach | Note | Everyone | session · model | mic … Post), footer (steps, ⌘↵, context, usage), tabs with underline and ×: match. Differences: colours and the light-theme badge tints are today's tokens (R2); the Files tab content (files list, evidence card) keeps today's components; Space header shows the roster strip instead of an avatar stack; no header search / pin-list buttons (no data); `@` menu rows use initials, not provider icons; the approval card inline in the thread (`approval-*`) stays in the Needs you view and Files tab.

## Deferred
- R2: token values (light `--warn-bg` badge tint, `--bg-sidebar` for the panel). R7: Members tab for Spaces. R8: approval actions inline in the thread. R9: in-task terminal panel (⌃`).
- Relay-offline composer state ("Messages will send when the relay is back"), ↑ to edit last post, hover toolbar Copy / More, the Evidence/Files tab redesign, `⌘.` drawer shortcut.

## Risks (real-machine check)
1. Windows E2E `test-century-desktop.mjs` 427 checks `close-sheet` top ≥ 45: it is 46 px (38 title bar + 8). Please run on KJ-WIN.
2. Selects in the composer use `appearance: none` with a drawn chevron; WebView2 native popups still follow `color-scheme`.
3. Fixture change touches `tests/visual/fixtures.mjs`, which R5 (`loki/rework-r5-board`) may also edit: expect a small merge.
4. Pre-existing (R1, not changed here): win-light 1040 title-bar crumbs collapse to "‹ › ⁝".
