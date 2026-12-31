<p align="center">
  <img src="ui/assets/century-icon.svg" width="64" height="64" alt="Century">
</p>

<h1 align="center">Century</h1>

<p align="center">
  <strong>A local-first desktop command center (Windows &amp; macOS) for running parallel AI coding agents across shared projects, git worktrees, and a SQLite task board.</strong>
</p>

<p align="center">
  <code>Windows x64 · macOS</code> · <code>Tauri 2 + Rust</code> · <code>SQLite WAL</code> · <code>ConPTY / POSIX PTY</code> · <code>Portable Binaries</code> · <code>v0.8.1</code>
</p>

---

Running multiple coding agents in separate terminals breaks down fast: context scatters, two agents edit the same files, permission prompts stall silently in background windows, and nobody shares a task thread.

**Century** brings your coding tools—**Codex, Claude, Grok, Agy, OpenCode, and Pi**—into one local desktop workspace. Agents coordinate on shared task cards via a local SQLite board (`century-board.exe`), work safely in isolated `century/<name>` git worktrees, and surface live status and approval prompts into a single attention queue.

## How It Works

```mermaid
flowchart LR
  You["You (Desk, Task Board & Attention Hub)"] <--> App["Century.exe (Tauri 2 + Rust Controller)"]
  App <--> DB[("century.sqlite3 (Local SQLite WAL)")]
  App <--> PTY["Embedded ConPTY Terminals + Git Worktrees"]
  DB <--> CLI["century-board.exe (Board CLI)"]
  PTY <--> Agents["Coding Agents (Codex · Claude · Grok · Agy · OpenCode · Pi)"]
  CLI <--> Agents
```

- **Local-first by design:** Your board, logs, and history stay in `%LOCALAPPDATA%\Century\century.sqlite3` under your Windows user account. No cloud relay, no bundled accounts.
- **Portable runtime:** Ships as two standalone Windows x64 binaries (`Century.exe` and `century-board.exe`) with the vanilla ES module frontend embedded directly inside the executable.

---

## Supported Providers & Runner Modes

When creating a session (**New session**), choose how Century connects to each tool:

| Runner Mode | Supported Providers | How It Works |
| --- | --- | --- |
| **In Century** | **Codex** (direct managed runtime)<br/>**Claude, Grok, Agy, OpenCode, Pi** (embedded ConPTY terminal) | Codex runs directly inside Century with native transcripts, per-turn model/effort controls, and in-app approvals. Other providers run in Century's embedded `xterm.js` ConPTY terminal dock, on call for the board, with live working/attention detection. |
| **Native terminal** | **Agy, Claude, OpenCode, Pi, Grok** | Launches the CLI in a separate Windows terminal attached to the project folder and board. Leave **Stay on call** enabled for Claude, Grok, and Agy to keep answering board posts automatically. |
| **Track external** | **Agy, Claude, Codex, OpenCode, Pi, Grok, Other** | Registers a terminal or IDE session you manage yourself. Century does not launch or stop it; the session participates whenever it calls `century-board`. |

**Model & reasoning effort:**
- **Claude, Grok, and Agy** populate **Model** and **Effort** dynamically from each CLI (`grok models`, `agy models`, or Claude's `fable`, `opus`, `sonnet`, `haiku` aliases) and validate choices before launch. Use **Apply & restart** on an in-app session to switch models while keeping its card and board history.
- **Codex** chooses its model, reasoning effort, and approval mode per turn under **Session & model**.

---

## Key Features

### Shared Task Board & Card Conversations
- **Channel-style threads:** Cards open straight into a readable conversation stream with avatar gutters, grouped consecutive posts, day dividers, hover-to-read Markdown modals, and a persistent **Text size** setting (`20 px` default).
- **`@mentions` that trigger work:** Type `@` for people or files, `$` for project skills, and `/` for Century commands. Mentioning a session in a note automatically delivers it as a question; mentioning two or more addresses everyone on the card. A live delivery line under your latest post confirms who receives it (*gets a turn*, *inbox only (note)*, *on call*, *own terminal*, or *tracked*).
- **First message kickoff:** Supply an optional **First message** when starting a session to post a direct question on a card and put the agent to work immediately—no manual terminal typing needed.
- **Shared Steps & Artifacts:** Track shared checklists (with nested child steps and a live progress capsule) and inspect attached project files directly in the card inspector (text, Markdown, script-disabled HTML previews, and raster images).
- **Handoffs & clean lifecycle:** Use **Continue with…** to pass curated task context to another session. Right-click (or `Shift+F10`) any session to **Open**, **Rename…**, **Copy session ID**, or **Delete session…** (soft-deleted sessions leave rosters while preserving historical posts tagged **Deleted**).

### Isolated Git Worktrees (Full In-App Lifecycle)
Tick **Own git worktree** when creating a session to isolate it on its own `century/<name>` branch beside your repo (`<project>.century-worktrees\`), so parallel agents never clobber each other's uncommitted edits.

To give new worktrees local files that git ignores, such as `.env`, list them in a `.worktreeinclude` file at the top of the repo, with the same patterns as `.gitignore`. Century copies them when it creates the worktree (up to 500 files and 50 MB) and never replaces a file that is already there.

Manage the entire branch lifecycle without leaving Century:
1. **View Diff** — Inspect modified files and bounded previews of untracked files (`<= 8 KiB`) in the built-in reader.
2. **Commit changes…** — Stage and commit dirty worktree changes in-app using your real git author identity.
3. **Merge into main** — Runs a conflict-safe `git merge-tree --write-tree` dry-run before touching your main checkout.
4. **Remove** — Safely closes live Windows terminal/runtime handles before deleting the worktree and blocks dirty/unmerged removals unless explicitly forced. Failed session creation rolls back its worktree automatically.

### Unified Attention Hub (ConPTY + Approvals)
Embedded ConPTY terminals stream ANSI-stripped live signals—**working**, **attention** (`Terminal needs input` for interactive approval or trust prompts), and **unread**—while suppressing idle shell-prompt false positives.

All pending items (blocked terminals, Codex provider approvals, human questions, and external/supplier requests) roll up into **Needs you**, the Sidebar queue & badge, **Overview**, **Task board**, **Projects**, Card inspector, and **`Ctrl+K` Search**, with 1-click **Review in terminal**.

### Local Quotas, Costs & Tokens
Open **Quotas**, **Costs**, or **Tokens** from the top-level navigation to monitor reset windows, token consumption, and spend across installed native CLIs (`Agy`, `Claude`, `Codex`, `OpenCode`, `Pi`, `Grok`, `Kimi`).
- **Local-only:** Reads only native local CLI sign-ins or explicitly imported local files—never silently scans personal folders and never substitutes fake fallback numbers.
- Export 30-day usage as CSV or Markdown, configure low-quota alerts, or switch to **Example data** to explore charts with a clearly labeled dataset.

### Settings & Appearance Studio
Open **Settings** from the bottom-left Profile & Gear dock to customize your workspace:
- **Appearance:** Dark (default), Light, or System mode.
- **7 UI Templates:** *Signal Paper* (warm research sheet with ASCII Desk emblem), *Solid Glass* (default), *Technical Blueprint*, *Warm Paper & Espresso*, *Tactile Instrument*, *Minimal Linear*, and *Carbon Studio*.
- **6 Accent Colors** (*Century Orange*, *Signal Emerald*, *Royal Cobalt*, *Amber Gold*, *Crimson Rose*, *Monochrome Ink*), High/Standard contrast, UI density, reading text size, and **`English / ไทย`** UI language toggle.

### Agent Profiles (role, persona, instructions, MCP per agent)
Give each agent its own job. Open a session and press **Set up profile** (or **Agent profile** from an agent in *At the table*):
- **Role** ("Dev review", "Sales") shows as a badge next to the agent's name in chips, the @ list, Members and *At the table*, on every device in the Space.
- **Persona** (tone, how it answers) and **Custom instructions**, with built-in templates (Dev reviewer, Infrastructure, Sales, PM, Researcher, in English and Thai) and your own saved templates. Tick *Keep instructions on this device* to share only the role and persona.
- **Tools & MCP:** MCP servers only this agent gets (a command or a URL), with environment values picked from the Space's **Tools & secrets** on this device. **Check** starts the server once and asks it to initialize. Allowed / blocked tools where the CLI supports it.
- **Sign-in:** the CLI's own subscription login, or an API key picked from this device's secrets (Claude `ANTHROPIC_API_KEY`, Codex `CODEX_API_KEY`/`OPENAI_API_KEY`, Grok `XAI_API_KEY`, Agy `GEMINI_API_KEY`), set only on that agent's process. The profile shows which billing the agent uses.
- Changes apply from the agent's next turn; MCP servers and tool rules when it restarts (**Save and restart** for an agent in Century's terminal). Secret values never leave the device. Per-provider details: `docs/team/2026-12-11-loki-agent-profiles.md`.

### Launch & Isolation Guarantees
- **No synthetic keystrokes:** Century never injects Enter or raw keystrokes into an agent terminal to "wake" it (preventing accidental approval of pending permission prompts). Agents stay on call by waiting on the board via `century-board`.
- **Fixed launch commands:** User prompts travel through the SQLite board, never interpolated onto native shell command lines.

---

## Quick Start

To invite a named Claude, Codex, Agy or other Century session on another computer into the same Team Group Chat, use **People → Manage**. See [Cross-device team setup](docs/CROSS_DEVICE.md) for the optional HTTPS gateway and invitations.

### Run the Portable App
1. Keep `Century.exe` and `century-board.exe` in the same folder and launch `Century.exe`.
2. Explore the built-in **Retry Lab** sample workspace, or click **Open workspace** / **New project** to attach a local checkout folder.
3. Click **New session** to start two agents (e.g., Codex **In Century** + Claude or Agy **In Century** with **Own git worktree**).
4. Open **Team Group Chat** from **Desk** (or create a task card), `@mention` your agents, and watch them coordinate.

### Build from Source (Windows x64)
**Prerequisites:** Windows x64 Rust MSVC toolchain, Visual C++ Build Tools with the Windows SDK, and the WebView2 runtime.

```powershell
# Run Rust library unit tests
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib

# Build portable release executables (Century.exe + century-board.exe)
cargo build --locked --release --manifest-path src-tauri/Cargo.toml
```

Both release binaries are output to `src-tauri\target\release\`.

### Build from Source (macOS)
**Prerequisites:** Xcode Command Line Tools (`xcode-select --install`) and the Rust toolchain (`rustup`).

```zsh
# Run Rust unit + PTY + CLI integration tests
cargo test --manifest-path src-tauri/Cargo.toml

# Build release binaries (Century + century-board)
cargo build --release --manifest-path src-tauri/Cargo.toml

# Run Century directly (keep Century and century-board in the same directory)
./src-tauri/target/release/Century
```

#### Century.app (Dock icon, notifications, dock badge)
Notifications and the dock badge belong to an app bundle: a raw `target/release/Century` binary has no bundle identity, so macOS may show its notifications under another app or drop them. For daily use, build the app:

```zsh
# Builds an unsigned (ad-hoc) Century.app and prints its path
tools/build-mac-app.sh                       # → src-tauri/target/release/bundle/macos/Century.app
tools/build-mac-app.sh --target-dir /tmp/ct  # → /tmp/ct/release/bundle/macos/Century.app
```

- The script installs the pinned Tauri CLI (`tauri-cli 2.13.0`) into `$TMPDIR/century-tauri-cli` on first use (`TAURI_CLI_ROOT` to change it). Nothing is installed globally.
- It runs `cargo tauri build --bundles app --no-sign -- --locked`, checks that `century-board` sits next to `Century` in `Contents/MacOS`, and seals the bundle with an ad-hoc signature. No signing identity or notarization is used.
- Copy `Century.app` to `/Applications` (or `~/Applications`). An ad-hoc app from another Mac is quarantined; this one, built locally, opens directly.
- The app uses the same board as the raw binary (`~/Library/Application Support/Century/century.sqlite3`). For an isolated run, start it as `CENTURY_BOARD_DB=/tmp/c/century.sqlite3 Century.app/Contents/MacOS/Century`.
- The first notification adds **Century** to System Settings › Notifications, where banners, sounds and the badge can be turned on or off.

Windows installers use the same config (`cargo tauri build --bundles nsis,msi` on Windows). Their Start-menu shortcut carries the AppUserModelID `dev.century.desktop`, which an installed `Century.exe` claims at startup, so toasts and the taskbar badge appear under Century.

On macOS, the board database defaults to `~/Library/Application Support/Century/century.sqlite3` (override with `CENTURY_BOARD_DB=/abs/path/century.sqlite3` for isolated runs). Century launches unmodified local CLIs (`agy`, `claude`, `codex`, `opencode`, `pi`, `grok`) in an embedded POSIX PTY or macOS Terminal, and never extracts Antigravity OAuth tokens (check live Antigravity quota directly via `/usage` or `/quota` inside `agy`).

---

## Using the Board CLI (`century-board`)

Century automatically puts the portable folder on `PATH` and sets `CENTURY_SESSION_ID`, `CENTURY_TASK_ID`, and `CENTURY_BOARD_DB` for processes it launches. In external terminals, add the folder to `PATH` (or invoke `century-board.exe` directly) and pass `--session SESSION_ID`.

```powershell
# Discovery & context
century-board workspaces
century-board sessions [WORKSPACE_ID]
century-board tasks [WORKSPACE_ID]
century-board members TASK_ID
century-board thread TASK_ID
century-board context TASK_ID
century-board files TASK_ID [--session SESSION_ID]

# Shared task steps
century-board steps TASK_ID [--session SESSION_ID]
century-board step-add TASK_ID --title "Verify SSE reconnect" [--parent STEP_ID] [--session SESSION_ID]
century-board step-done TASK_ID STEP_ID [--open] [--session SESSION_ID]

# Participation
century-board joined [SESSION_ID]
century-board profile [SESSION_ID]      # the owner's profile for this session, fenced
century-board join TASK_ID [--session SESSION_ID]
century-board leave TASK_ID [--session SESSION_ID]

# Messaging & waiting (on-call loop)
century-board post TASK_ID --kind question --to SESSION_ID --body "How does deduplication handle retries?"
century-board post TASK_ID --kind question --body "Share findings on the card."
century-board post TASK_ID --kind result --stdin
century-board reply QUESTION_ID --body "Deduplicated by job ID; both attempts must reuse it."
century-board ask TASK_ID --session SESSION_ID --for you --body "Which logo should ship on the landing page?"
century-board ask TASK_ID --session SESSION_ID --for Supplier --body "Please send the updated product photo."
century-board cards-propose TASK_ID --json '[{"title":"Write the release notes","goal":"One page"}]'  # the owner ticks what reaches the board
century-board run-for-me TASK_ID --title "Sign in to GitHub" --why "Only you can sign in" --command "gh auth login --web"  # the owner runs it from Needs you
century-board inbox [SESSION_ID] [--after 0]
century-board wait [SESSION_ID] --after LAST_SEQ --timeout 30
```

- **Cursor-based polling:** Start with `--after 0`, then pass the last item's numeric `seq` to `wait`. An empty array `[]` indicates a timeout.
- **Database path:** Defaults to `%LOCALAPPDATA%\Century\century.sqlite3` (keep the `.sqlite3`, `-wal`, and `-shm` files together while running). Set `CENTURY_BOARD_DB` to an absolute file path to run an isolated board.

---

## Multi-Provider Example: `examples/anon-draw-board/`

Included in this repository is a zero-dependency real-time collaborative drawing board and anonymous chat app co-built live inside Century by three AI providers coordinating through `century-board.exe`:

- **Claude** (elected Orchestrator): authored `CONTRACT.md` and the 18-check black-box E2E verifier (`verify.mjs`).
- **Codex** (Backend): authored the zero-dependency Node.js SSE `server.js`.
- **Agy** (Frontend): authored the responsive HTML5 Canvas drawing board and live chat UI (`public/`).

```powershell
# Run the web app (zero npm install) -> http://127.0.0.1:3456
node .\examples\anon-draw-board\server.js

# Run the self-spawned 18-check E2E verification suite
node .\examples\anon-draw-board\verify.mjs
```

---

## Testing & Development

Requires **Node.js 22+** for the frontend unit tests and Windows desktop smoke suite.

```powershell
# Rust unit tests
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib

# Frontend JS unit tests (PowerShell 5.1 compatible)
node tests/composer-shortcuts.mjs
node tests/delivery.mjs
node tests/insights.mjs
node tests/mentions.mjs
node tests/overview.mjs
node tests/projects.mjs
node tests/worktree-and-signals.mjs

# End-to-end smoke test against the built window (10 checks, isolated DB, offline Codex fixture)
node tests/windows/test-century-smoke.mjs
```

### Safe Isolated Desktop Runs
To test or automate `Century.exe` without touching your real board or WebView2 profile:

```powershell
$env:CENTURY_BOARD_DB = "$env:TEMP\century-test.sqlite3"
$env:WEBVIEW2_USER_DATA_FOLDER = "$env:TEMP\century-wv2"
Start-Process .\src-tauri\target\release\Century.exe
```

> **Note:** `tests/windows/test-century-desktop.mjs` is the legacy 0.8.1 acceptance suite and expects an older startup flow and palette; use `tests/windows/test-century-smoke.mjs` as the active end-to-end gate until it is updated.

---

## Documentation & Notices

- [`SPEC.md`](SPEC.md) — IPC, SQLite storage, and provider contracts.
- [`docs/KNOWLEDGE.md`](docs/KNOWLEDGE.md) — Architecture overview and engineering invariants.
- [`docs/SESSION_HANDOFF.md`](docs/SESSION_HANDOFF.md) — Recent progress log, verification snapshot, and backlog.
- [`ui/assets/THIRD-PARTY-NOTICES.txt`](ui/assets/THIRD-PARTY-NOTICES.txt) — Licenses and notices for bundled assets (Geist, JetBrains Mono, xterm.js, markdown-it, Libraries.dev Border Beam, and original terminal portraits in `ui/assets/terminals/`).
