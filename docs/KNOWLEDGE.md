# Century — Project Knowledge Base & Engineering Invariants

> Durable architectural reference for humans and AI coding agents (Claude, Codex, Agy, OpenCode, Pi, Grok) working on **Century** across machines. Read this before making major UI, Rust backend, or workflow changes.

---

## 1. Architecture Overview

Century is a local-first Windows desktop command center for coordinating parallel AI coding sessions on shared local workspaces.

- **Desktop shell & backend (`src-tauri/`)**: Tauri 2 + Rust (`src-tauri/src/`) + SQLite WAL (`%LOCALAPPDATA%\Century\century.sqlite3` by default; override with `CENTURY_BOARD_DB` for isolated testing).
  - `src-tauri/src/store.rs` — Transactional SQLite state, schema migrations, workspace/session/task/message/step/approval storage, and `session.restart` (generates a fresh `runId` cleanly).
  - `src-tauri/src/controller.rs` — Public IPC `dispatch(op, payload)` router, managed Codex runtime lifecycle, `session.reopen`, `workspace-terminal` (in-app PowerShell PTY for any real workspace), board skill auto-installation, and delivery queue.
  - `src-tauri/src/runtime.rs` — Managed Codex `app-server` stdio connection (one process per run, bounded stdout/stderr, scoped approvals).
  - `src-tauri/src/store/live_quotas.rs` — Local-only live quota lookup & 30-day CLI usage scanner across installed native tools (`Agy`, `Claude`, `Codex`, `OpenCode`, `Pi`, `Grok`, `Kimi`).
  - `src-tauri/src/bin/century-board.rs` — Standalone `century-board.exe` CLI used by native/external agents to read/post/reply/wait on the shared SQLite board.
- **Frontend (`ui/`)**: Static vanilla ES modules bundled directly into `Century.exe` (no bundler required).
  - `ui/app.js` — Main state loop, Tauri IPC bridge (`window.__TAURI__.core.invoke("dispatch", { op, payload })`), event handling, navigation, and modal/drawer orchestration.
  - `ui/settings.js` + `ui/appearance.js` + `ui/architectural.css` + `ui/palette.css` — Full **Settings & Appearance Studio** (Dark/Light/System mode, 6 UI Templates, 6 Accent Colors, High/Standard Contrast, Density, Text Size, EN/TH language toggle, AI preferences).
  - `ui/onboard-variants.js` — Active Workspace `Desk` Hub (1-click `Open Group Chat`, `Quick Post` to existing Team Group Chat, `In-App Terminal`, active session roster) and cold-start `Desk` onboarding.
  - `ui/views.js` — Sidebar rail (`Quotas`, `Costs`, `Tokens` promoted to top-level nav; auto-expanded `Sessions`), Sessions console, `formatLogBody` (renders board deliveries as clean `Group Chat` pills without raw JSON/CLI wrapper noise), live per-agent status chips in Group Chat drawer.
  - `ui/task-terminal.js` — In-app `xterm.js` PowerShell dock with Quick Launch bar (`Agy`, `Claude`, `Codex`, `OpenCode`, `Pi`, `Grok`) and single-click `End shell`.
  - `ui/insights.js` — `Quotas`, `Costs`, and `Tokens` views + low-quota alert banner + CSV/Markdown 30d usage export.

---

## 2. Build & Verification Commands (Windows)

```powershell
# Rust unit tests (75 tests)
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib

# Release build -> outputs src-tauri/target/release/Century.exe and century-board.exe
cargo build --locked --release --manifest-path src-tauri/Cargo.toml

# Frontend JS unit tests (Node 22+)
node tests/composer-shortcuts.mjs
node tests/insights.mjs
node tests/overview.mjs
node tests/projects.mjs
node tests/mentions.mjs
node tests/delivery.mjs
node tests/worktree-and-signals.mjs

# End-to-end smoke test against the built window (10 checks, isolated board, offline Codex fixture)
node tests/windows/test-century-smoke.mjs [path\to\Century.exe]
```

### Safe Isolated Desktop Testing (Never Touch User's Real DB)

Always isolate `CENTURY_BOARD_DB` and `WEBVIEW2_USER_DATA_FOLDER` when automating or QA-testing `Century.exe`:

```powershell
$env:CENTURY_BOARD_DB = "$env:TEMP\century-test.sqlite3"
$env:WEBVIEW2_USER_DATA_FOLDER = "$env:TEMP\century-wv2"
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS = "--remote-debugging-address=127.0.0.1 --remote-debugging-port=9222"
Start-Process .\src-tauri\target\release\Century.exe
```

---

## 3. Hard-Won Design & Engineering Invariants (Do NOT Regress)

These rules come directly from user feedback and two rounds of blind first-time user usability testing:

1. **Settings belongs in the bottom-left Profile & Gear dock (`#rail-profile`) — NEVER on `Desk`**:
   - Do not put theme pickers, template strips, or raw `<select>` appearance/font dropdowns on `Desk` or in the sidebar footer. All appearance, language (`English / ไทย`), and AI preferences live in the dedicated `Settings & Appearance Studio` view (`data-view="settings"`).
2. **Local-Only Quotas (`src-tauri/src/store/live_quotas.rs`)**:
   - NEVER silently scan `Downloads/`, `Desktop/`, or `Documents/` for third-party proxy folders (`EasyCLIProxyAPI` etc.). Only read native local CLI credentials (`~/.gemini`, `~/.claude`, `~/.codex`, `~/.pi`) or explicit user-imported folders.
   - NEVER display hardcoded fake numbers, fake accounts, or mock fallback figures in live views.
3. **Active Workspace `Desk` Hub (Zero Navigation Traps)**:
   - When a real workspace is active, `Desk` (`data-view="desk"`) must show the **Active Workspace Hub** (1-click `Open Group Chat`, `Quick Post`, `In-App Terminal`, `New session`, session roster) — not a cold-start `Open folder` prompt.
   - Clicking `Desk` in the sidebar must always return to the Workspace Hub (`state.taskId = null`), and clicking `Back` from a task opened via `Desk` must return to `Desk`.
   - `Quick Post` on `Desk` must post into the workspace's existing `Team Group Chat` room (if one exists) rather than creating duplicate rooms.
4. **Clean Terminal & Session Lifecycle**:
   - `End shell` in `ui/task-terminal.js` must close cleanly on a single click and remove any floating terminal pill/dock.
   - `Restart run` (`session.reopen` / `session.restart`) on a stopped Managed Codex session must allocate a fresh `runId`, start a new runtime, and transition back to `Ready for input`; hide the transcript composer while a managed session is `Stopped`.
   - `Track external` (`linked` mode) must keep `Terminal or IDE location` optional (defaulting cleanly when left blank).
5. **Clean Transcripts & Default Language**:
   - `formatLogBody` in `ui/views.js` must strip internal `century-board.exe` / JSON wrapper framing into a readable `Group Chat · Author (kind)` pill.
   - Default UI language is English (`en`), with an explicit `English / ไทย` toggle in Settings. Default local profile name is neutral (`You`), never hardcoded personal names.
6. **Agent launch safety (`native_console.rs`, `controller/models.rs`)**:
   - Command lines for native and in-app agents contain only fixed text. The owner's words travel on the board (first message = a board question), never on the command line.
   - Model and effort come from the provider's own list (`session.models`), are checked in the controller and again as safe tokens in the launcher. Failed or empty CLI model lookups must NOT be cached permanently (`models.rs` verifies exit status + stderr; UI offers one-click Retry).
   - An Agy agent can run on an account of AGY Swap (`agy_accounts.rs`, `agent_profiles.agy_account`; empty = this computer's own). Its environment (`HOME` and friends) is asked from `agswitch` at every start; a missing account stops the start instead of using another one. It is the agy CLI's sign-in, not the Antigravity app's. Conversations are kept per account (`store/conversations.rs`).
   - Never inject keystrokes into an agent terminal to "wake" it: an Enter could approve a pending permission prompt. Agents stay on call by waiting on the board instead.
   - Explicit `runner` (`in_app | native | external`) is persisted in `session_settings` (with legacy ` · in Century · ` fallback) so external locator text can never misclassify a session as in-app, and `snapshot` derives live `"connected"` / `"stopped"` status for `in_app` sessions from `terminalTasks`.
   - Creating a git worktree rolls back (`worktree::remove`) automatically if `session.create` / setup fails, leaving zero orphan branches or folders.
   - Worktree lifecycle ops (`worktree.status`, `worktree.diff`, `worktree.commit`, `worktree.merge`, `worktree.remove`) run all read-only git calls with `--no-optional-locks`, include bounded previews (`<= 8 KiB`, up to 6 text files) of untracked `??` files in `worktree.diff`, allow staging & committing dirty worktree changes in-app via `worktree.commit` (validated message, never spoofing git author identity), run a `git merge-tree --write-tree` conflict dry-run before touching the main repo, refuse dirty/unmerged removals unless `force: true`, and close any live runtime/terminal holding directory handles on Windows before removing the worktree.
   - ConPTY activity & attention tracking (`terminal.rs` `Output::signal` + `strip_ansi` + `detect_attention`) splits repainted CSI cursor-motion sequences (`H`/`f`/`E`/`F`/`A`/`B`) into newlines, suppresses false positives when the last non-empty line is an idle shell prompt (`PS ...>` / `C:\...>`), and exposes `terminalSignals` in `snapshot` (`working`, `attention` with prompt hint, `connected`, `unread`) WITHOUT firing `century-changed` (preserving `terminal/tests.rs` isolation contract). UI views unify `terminalAttention` rendering via `sessionSignal()` / `statusPill()` (`ui/visuals.js`) and `attentionItems()` (`ui/portfolio.js`, `kind: "terminal"`) across `Needs you`, Sidebar `nav-count` & queue, `Overview`, `Task board`, `Projects`, Card inspector, and `Ctrl+K` Search.
   - Tall form dialogs (`.modal:not(.reader-modal)`) keep their `.form-grid .modal-foot` sticky at the bottom of the scroll container so submit buttons (`Cancel` / `Start <Provider>`) never clip off-screen on 768p–900p viewports.
   - `@mention` addressing and `note -> question` conversion use `mentionedSessions()` (longest-first word-boundary matching, skipping code spans and e-mails) so prefix names like `@Claude` vs `@Claude 2` never collide.
7. **Sessions are soft-deleted** (`deleted_sessions`): they leave every roster and lookup but keep posts, logs, approvals and usage. A deleted session's posts render with a "Deleted" tag. Worktrees stay on disk.
8. **Chat text follows the Text size setting** (`--reader-size` / `--type-reading`); never hard-code a body font size in the thread.
9. **PowerShell 5.1 Compatibility**:
   - Windows PowerShell 5.1 is common on user machines; avoid `&&` in copied PowerShell commands (use `;` or separate lines).
10. **A used-up plan is one notice, and only the owner starts its agents again** (`store/paused.rs`, `controller/paused.rs`, `ui/paused.js`):
   - When one agent meets its plan's limit, every running agent on the same plan is paused (`paused_agents`). API-key agents, other Agy accounts and limits of a single model are not.
   - The plan's return is a second notice and starts nobody. The owner starts a project, all of them, or one agent; the owner's own message to an agent starts that agent only. Posts from other agents wait.
   - A paused agent's `century-board wait` goes on waiting, so it uses no quota. Claude Code's own limit question is answered "Stop and wait" (`controller/prompt_watch.rs`), matched by its exact options.
   - Opening Century starts only the agents of the project used last; the others wait the same way.
11. **Claude's plan figures come from the agents' statusLine** (`store/claude_usage.rs`): on macOS the CLI's sign-in is in the Keychain, which Century never reads. The figures are as old as the last answer of a Claude agent in Century.
12. **Enter sends, Shift+Enter starts a new line** in the message boxes; never while an input method is composing (Thai, Japanese).

---

## 4. Multi-Provider Collaboration Findings (Claude + Agy + Codex)

Validated live on `examples/anon-draw-board/` (zero-dependency Node.js online anonymous chat & live HTML5 Canvas drawing board):

- **Contract-First is mandatory**: Having the Orchestrator publish `CONTRACT.md` (exact HTTP routes, JSON payload schemas, SSE event names) *before* spawning parallel workers eliminated integration drift — Codex's `server.js` + Agy's `public/*` passed Claude's independent 18-check black-box `verify.mjs` on the **first run** (`18/18`).
- **Orchestrator selection**:
  - For daily speed & token economy: **Human-Pinned Orchestrator** is fastest.
  - For democratic selection: Always use **Ranked-Choice Voting (1st + 2nd choice)** or forbid self-voting — plain 1-vote elections deadlock `1-1-1` because every provider volunteers for itself.
- **Self-spawned sub-processes & sub-agents**:
  - Agents can cleanly spawn child processes (e.g., `verify.mjs` spawning `node server.js` on a random port and killing it in `finally`) or child CLI runs with `CENTURY_BOARD_DB`.
  - Guardrails required for recursive spawning: `MAX_SPAWN_DEPTH <= 2`, generous per-worker timeout (300s for full file builds), explicit `stdio: ["ignore", "pipe", "pipe"]` (to avoid `codex exec` blocking on stdin), and `taskkill /T /F` tree cleanup on Windows.
- **When to use Single Agent vs. Sub-Agent vs. Multi-Provider**:
  - Small/coupled edits (1–5 files): stay in **Main Session** (leverages 95–98% prompt cache, zero cold-start).
  - Noisy exploration / huge logs / cold unbiased review: spawn a **Sub-Agent** (quarantines noise so Main stays sharp).
  - Cleanly separable subsystems (Backend + Frontend + Black-Box QA) or quota spreading: **Multi-Provider Team** on Century Board.
