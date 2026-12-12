# Terminal prompts in chat (Loki, 2026-12-11)

KJ runs Claude Code (and other CLIs) in Century's terminal. When an agent stops on a prompt (permission "Allow command?", Claude's AskUserQuestion, trust folder, a numbered menu, y/n) he had to go to the terminal. Now the question and its options appear as a **request card** in the conversation where he talked to the agent, in Needs you and as a notification, answerable from any of his devices. The terminal prompt stays answerable too: the first answer wins. Branch `loki/terminal-prompts`.

## Mechanism per provider

| Provider | How Century sees the prompt | How the answer goes back |
| --- | --- | --- |
| Claude Code (2.1.322) | **Native**: a `PermissionRequest` hook in a per-session settings file (`--settings=FILE`, `<app data>/agent-profiles/<session>/claude-settings.json`, folder 0700, file 0600). The hook command is `"<century-board>" prompt-hook`. Covers tool permissions (Allow once / Always allow with the suggested rule as scope / Deny with reason) and AskUserQuestion (questions, options, multi-select, free text). | The hook prints Claude's decision: `allow`, `allow` + `updatedPermissions` (the suggestion Claude offered), `deny` + message, or `allow` + `updatedInput.answers` for questions. |
| Agy, Grok, OpenCode, Pi, Codex CLI in a terminal, shells | **PTY parse**: a VT screen model (`terminal/screen.rs`) fed every output byte, and a conservative menu reader (`terminal/menu.rs`) run when output has been still for 1.5 s: numbered (with or without a `❯ › > ● ▶` marker), lettered, `[y/N]` / `(yes/no)`, marked unnumbered lists, and a button row (`Allow once   Allow always   Reject`). | Keystrokes into the PTY, computed from the screen at answer time: arrows + Enter from the marker, the number + Enter, the letter + Enter, `y`/`n` + Enter, left-to-start + right + Enter. |
| Unreadable prompt | The old attention check (`detect_attention`) still fires and its line is on screen: a "terminal is waiting" request with the last 12 screen lines and a text box. | The text + Enter. |
| Managed Codex | Its existing approval (`requests`, `approval.answer`) also gets a request card in its conversation (Approve / Decline). | `approval.answer` (unchanged); Needs you keeps its approval item. |

Claude Code runs the hook *while* its dialog is on screen (checked in the 2.1.322 binary: `runHooks` races the dialog). An answer in the terminal stops the hook; Century sees the hook stop polling (6 s) and the card reads "Answered in the terminal". No answer in 15 minutes (`CENTURY_PROMPT_TIMEOUT_SECS`): the hook exits without a decision, the dialog stays, the card reads "No answer in time: answer it in the agent's terminal". `--permission-prompt-tool` only works with `--print`, so it was not used. The owner's own settings and hooks still apply (`--settings` adds). If hooks are disabled, the PTY reader picks the Claude dialog up instead.

## Data and ops

`agent_prompts` (one row per request, the agent's device owns it): source (`claude` / `pty` / `codex`), spec (kind, title, detail, options, questions, text), status (`pending`, `answered`, `terminal`, `timeout`, `changed`, `expired`), answer, answered by / device / at, delivered, ref (screen fingerprint or Codex request id).

| op | who | notes |
| --- | --- | --- |
| `prompt.answer {id, choice?, text?, answers?}` | UI | this device's agent; first answer wins ("Already answered: … by You on SAM") |
| `prompt.relay {taskId, messageId, choice?, text?, answers?}` | UI | another device's agent: posts an answer post in the channel |
| `prompt.open / poll / close / stale / deliveries / delivered / undelivered / pending / recent` | hook, watcher | store-internal |

`snapshot.prompts`: this device's open and recent requests, plus other devices' open requests read from the channel (`remote: true`). Snapshot previews strip the tagged lines. Thread rendering folds answer and outcome posts into the card.

A watcher thread in the controller (`controller/prompt_watch.rs`, 0.7 s) opens / closes screen requests, types answers, sends Codex answers, closes stale hook requests and tells the window when requests change.

## Cross-device

No relay change: requests travel as ordinary channel posts with a tagged last line (`century-request:` / `century-answer:` / `century-request-status:` + JSON). The agent's device posts the card (as the agent), any device posts an answer (people only: a post with a session never answers), the agent's device applies the first answer and posts the outcome ("Answered: Allow once · by You on SAM"). These posts create no board delivery, so no agent is woken by them. Bodies are untrusted: checked and bounded in Rust (`prompts.rs`) and in the UI (`cleanSpec`), escaped with `esc()`.

## UI

`ui/requests.js` + `requests.css` (tokens only): the card (question, detail, options as buttons with scope, Deny reason, AskUserQuestion buttons / radios / checkboxes + other answer, text box for unreadable screens, outcome line, "Sent · waiting for X's device"), the status line "Loki needs your answer" (with Show) instead of "thinking", Needs you items with the same card, Home rows, notifications that open the card in its conversation. English and Thai. nav-map start state `request-card`; visual scenes `request-*` (EN / TH).

## Tests

Rust: `prompts::tests` (hook mapping, decisions, markers, redaction), `terminal::screen::tests`, `terminal::menu::tests` (fixtures in `terminal/fixtures/` for Claude permission / edit / trust / AskUserQuestion, Codex CLI, Agy, Grok, OpenCode, Pi, shell `select`, lettered, and negatives), `store::agent_prompts::tests` (lifecycle, first answer, stale hook, remote answer, remote listing, Codex), `controller::tests::prompts` (real PTY: menu → request → typed answer; answered in the terminal), `tests/prompt_hook.rs` (the real `century-board prompt-hook`). Node: `tests/terminal-prompts.mjs`. Real use: `tests/e2e-real/prompt-flows.mjs` (fake Claude calls the hook, fake Pi shows a menu; the other device answers both).

## Limits

- Notifications are click-to-open (the Tauri desktop notification plugin has no action buttons on macOS / Windows); the click opens the card.
- Screen menus are read only when they are the last thing on screen and output is still; a menu drawn only with colour (no marker) in a vertical list is not read (the text box fallback covers it when the attention check fires).
- OpenCode's horizontal row is answered by moving left past the first button then right; a CLI that wraps around would still land correctly only if it does not wrap.
- Claude's native Terminal.app window (not Century's terminal) also gets the hook; a PTY fallback exists only for Century's terminal.
- Answers from another device need both devices online on the relay; the agent's device applies them on its next sync tick (5-15 s).
- No relay deploy needed.

## Agents ask (Loki, 2026-12-12, branch `loki/agent-ask`)

KJ asked Loki (on call) for options before it replied; Loki listed them as plain text ("A. Language: (1) English (2) Thai (3) both … reply with A3 B3 C1"). Now agents ask with a card.

- **`century-board ask`** (without `--for`; the older `ask TASK --for you|PARTY --body` is unchanged): 1–4 questions, each a header (≤ 30 chars), 2–6 options (label + optional description), `multiSelect`, an optional `recommended` option (label or number) and free-text Other (on unless `"other": false`). Input: `--json '{"questions": [...]}'`, `--json -` / `--stdin`, or `--header --question --option LABEL[::DESC] … [--multi] [--recommended X] [--no-other]` for one question. Checked strictly (`prompts::ask_spec`) before anything is posted. The card goes to `TASK_ID`, else where the owner last talked to the agent, and quotes the owner's message that asked (`re` in the tagged line, `--reply-to` overrides).
- **Answer**: `--wait [--timeout S]` (110 s default, inside Claude Code's 2-minute Bash limit) prints `{"status": "answered", "answers": [{header, question, answer, selected, other}], by, device}`. Without `--wait`, or after a wait timed out (`prompt.unwait`) or died (no poll for 6 s), the answer arrives in the agent's inbox as a note addressed to it, ending with the same JSON in a ```century-answers block (folded into the card in the UI).
- **Same pipeline as requests**: source `ask` in `agent_prompts`, tagged channel posts, owner-only answers from any device (`prompt.relay`), first answer wins, outcome "Answered: Language: Thai · Content: … · by You on Mac". Answers carry `selected` / `other` per question besides the `answers` strings older devices read.
- **Answered by writing**: a person's post addressed to the agent (or replying to its post) after the card, or the agent posting again after a person did, closes the card as "Answered in the conversation" (`replied`). The same rule settles an `ask --for you` question (`project_inputs.answer_id`), so its chip, Needs you, status line and counts stop saying "Needs you · answer".
- **Card UI** (`requests.js`): one row per option (radio / checkbox), Recommended tag, Other with a text field, Use recommended (when every question has one), Submit (disabled until every question is answered); arrows / Space / Enter; picks survive repaints (`askDrafts`). Claude's own AskUserQuestion keeps its one-click buttons.
- **Fallback chips** (`option-chips.js`): an agent post with lettered groups (`A. … (1) … (2) …`, options inline or on lines) or one numbered list, numbered from 1 with no gaps, *and* an explicit "pick / choose / reply with / เลือก" gets quick-reply chips (with its "my picks are …" as Suggested); Send posts the code ("A3 B3 C1") to that agent. Shown until a person posts after it.
- **Files named by path** (`located-files.js`, `file.located` / `file.openLocated`): files an agent's post names that exist inside the card's project folder (share-resources/ included), of document / image / media types only, show as file cards with Open and Show in Finder. Agents are told to attach deliverables with `--file` and also mention the path.
- **Guidance**: board skill ("Ask the Owner to Choose", On Call), the on-call kickoff and Claude's board guide: "When you need the owner to choose between options, use `century-board ask` (never a plain-text list). Keep it to 4 questions at most."
- Tests: `prompts::tests` (ask spec / answers), `store::agent_prompts::tests` (lifecycle, wait / unwait / inbox, remote answer, settled by writing), `century-board` tests (flags / JSON / stdin, wait, timeout), `attachments::tests` (paths), `tests/agent-ask.mjs`, e2e `prompt-flows.mjs` (Mac `ask --wait`, PC answers), nav-map `ask-card` / `ask-chips` / `located-files`, visual `ask-*`.
