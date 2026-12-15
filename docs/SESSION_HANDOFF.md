# Session Handoff — Century (2026-11-24)

> Quick-start continuity document for cloning `KJ-AIML/century` onto another machine or resuming in a fresh AI session without losing context.
> Pair this file with [`docs/KNOWLEDGE.md`](./KNOWLEDGE.md) for permanent architecture and invariants.

---

## 0. Progress — 2026-11-24 / 2026-11-25 (sessions 2 & 3)

Eight commits on `main` after `873d7e3`, all verified with Rust + JS + E2E smoke tests:

| Commit | What changed |
|---|---|
| `8c5d656` | **Sessions: right-click Rename / Delete** (soft delete in `deleted_sessions`; history, logs and usage kept; sample sessions protected). **Slack-style card conversation**: avatar gutter, one-line header, grouped posts, day dividers, hover toolbar. |
| `64c6212` | **@mentions** (people first in the `@` picker, addressed posts, clickable chips, "mentions you" highlight). New **Signal Paper** app template (paper/carbon, signal orange, braced mono labels). Fixed: switching Dark/Light reverted the template/accent until restart. |
| `b5cf360` | Readable chat (follows **Text size** again — the restyle had fixed it at 15px), **Workbench tab removed**, 3D ASCII Century "C" on the Desk. |
| `9e6f106` | **First message** on New session (posted as a direct question). Fixed **on-call kickoff** for native Claude/Grok/Agy (fixed text only). **Own git worktree** per session (`century/<name>` branch beside the repo). Composer shows **Posting to <card>**. |
| `d4748f3` | New end-to-end **smoke test** `tests/windows/test-century-smoke.mjs` (9 checks, isolated board, offline Codex fixture). |
| `2d35643` | **Claude, Grok, Agy, OpenCode, Pi "In Century"** — run in Century's own ConPTY terminal tab (`session:<id>`) with their board identity, on call. **An @mention asks** (note → question). **Delivery line** under your latest post (gets a turn / inbox only / on call / own terminal / tracked). |
| `570c2cf` | **Model & effort** for Claude, Grok, Agy on New session and the session page (from `grok models`, `agy models`, Claude aliases; validated twice). **Apply & restart** reattaches the terminal tab. |
| `a7c61de` | **Hardening pass**: explicit `runner` column in `session_settings` + live `snapshot` status derivation from `terminalTasks` for in-app sessions; non-zero exit/stderr checking + no empty-cache poisoning in `models.rs` + UI Retry button; longest-first boundary `mentionedSessions()` fixing `@Claude` vs `@Claude 2` prefix collisions; automatic git worktree & branch rollback on failed `session.create`; dynamic `"Start <Provider>"` submit label in `New session`. |
| `5e288ac` | **ConPTY Live Activity & Attention + Full Git Worktree Lifecycle**: ANSI-stripped live `working` / `attention` (interactive approval prompt hint) / `unread` signals from ConPTY terminals surfaced in sidebar, Overview, Sessions callout, and minimized dock pill; full `worktree.status`, `worktree.diff` (Reader modal), conflict-safe `worktree.merge` (`git merge-tree --write-tree` dry-run + optional post-merge cleanup), and guarded `worktree.remove` (closes live handles first on Windows). |
| `cd05c67` | **Sessions/Worktree/Modal Design System Polish**: unified `16px` flex-column section rhythm on `.console-page`, refactored `.console-identity` from a tall 9-button stack into a compact 2-row header, fixed `.check-row` checkbox stretching, harmonized card tokens/radius (`14px`)/padding (`16px 20px`) across all templates (`Dark Solid Glass`, `Light Warm Paper`, `Signal Paper`), semantic git status colors (`A`/`M`/`D`/`R`), emerald `Merge into main`, and neutral modal branch code pills. |
| `898ae16` | **Real-App Dogfooding & UX/ConPTY Fixes**: fixed `New session` modal bottom clipping on 768p–900p viewports with a sticky action footer + cleaner `.session-tuning-note` spacing; unified ConPTY `Terminal needs input` surfacing inside `sessionSignal`/`statusPill` across all views; upgraded `Desk` Hub and Card Roster chips for `in_app` (`On call` / `In Century`), worktree branch badges, model labels, and single primary CTA; shortened Kanban card `Brief` button so narrow card titles stay readable; improved ConPTY `strip_ansi` CSI cursor-motion line splitting + idle shell-prompt false-positive guard (`PS ...>` / `C:\...>`); added bounded untracked text-file previews (`<= 8 KiB`) to `worktree.diff`. |
| `9571ea4` | **Unified ConPTY Attention Hub + In-App Worktree Commit (`worktree.commit`) + Theme/Projects Fixes**: integrated live ConPTY `terminalAttention` (`kind: "terminal"`) into `attentionItems()` so blocked Claude/Grok/Agy/OpenCode/Pi terminals surface in `Needs you`, Sidebar badge & queue, `Overview`, `Task board`, `Projects`, Card inspector, and `Ctrl+K` Search with 1-click `Review in terminal`; added `worktree.commit` Rust backend + `Commit changes…` button & modal (`ui/dialogs.js`, `ui/views.js`, `ui/app.js`) completing the full in-app `View Diff -> Commit -> Merge -> Clean Remove` loop (covered end-to-end in `test-century-smoke.mjs`); fixed `#appearance` vs `Settings -> Theme Mode` listener-order desync and `Projects` KPI/open-terminals parity. |
| `audit-polish` | **Full 20-View Layout/Collision Audit & Construction Project E2E Simulation**: simulated building a real construction company landing page (`SiamStruct Engineering`) end-to-end through Century (skill install, steps, `@mentions`, `century-board.exe`, worktree diff/commit/merge) and audited every view across Dark Solid Glass and Light Signal Paper (1440×900 & 1280×768). Fixed 6 visual defects: opaque elevated bottom-right `.notice` toast (no text bleed-through), soft scroll fade above sticky `.rail-bottom`, uniform bordered `.portfolio-request` inner cards in `Overview`/`Needs you`, proper 43px hollow `.ix-ring.ix-ring-large.quiet` gauge on empty `Quotas` cards, refined `.ix-total > strong.is-empty` dash in `Costs`, and full-width `.workboard-list .list-card:not(:has(.board-exchange))` layout. |

**Real multi-agent runs inside Century** (recorded, all on an isolated demo board):
- *KLYVRA style lab* — Claude (lead), Codex (prototype), Grok (concept images) agreed `STYLE.md` "Keystroke"; Codex caught a contrast bug in the spec.
- *KLYVRA website clone* — Claude + Codex built the page from one screenshot, Grok generated 5 product photos. **Agy** reviewed it: **71/100**; after a fix round started purely with first messages (no typing into terminals) and agents coordinating among themselves: **76/100**.

Lessons that shaped the features: native agents went idle after one turn (→ on call), Agy stalled silently on a permission prompt in its own window (→ in-app terminals), a note with @mentions woke nobody (→ mentions ask, delivery line), posts could land on the wrong card (→ "Posting to").

---

## 1. Current State on `main`

- **App version**: Century `0.8.1` (Windows Tauri 2 + Rust + SQLite + vanilla ES module UI).
- **Latest engineering work (all verified & committed on `main`)**:
  1. `d11db14` — Built 5 craft-grade onboarding UI templates directly into Century.
  2. `28e28bb` — Built **Settings & Appearance Studio** (`ui/settings.js`, `ui/appearance.js`, `ui/architectural.css`, `ui/palette.css`): app-wide Dark/Light/System modes, 6 UI Templates (`Solid Glass`, `Technical Blueprint`, `Warm Paper & Espresso`, `Tactile Instrument`, `Minimal Linear`, `Carbon Studio`), 6 Accent Colors, High-Contrast mode, Typography scale, and AI workspace defaults.
  3. `ce08911` — Removed theme controls from `Desk` and raw sidebar `<select>` dropdowns; moved Settings into the bottom-left **User Profile + Gear (`⚙`) dock** (`#rail-profile`).
  4. `f227f14` — Real-world workflow fixes:
     - Stopped scanning `Downloads/Desktop/Documents` for foreign `EasyCLIProxyAPI` files in `live_quotas.rs` (now reads ONLY local native CLI logins).
     - Added `session.reopen` + `workspace-terminal` (`In-App Terminal` for any active workspace/session).
     - Upgraded `Desk` to an **Active Workspace Hub + 1-Click Team Group Chat**; removed hardcoded mock fallbacks.
  5. `1658366` & `97d0438` — Completed **2 rounds of Blind First-Time User Usability Testing** (subagent had zero source code access), improving UX score from **5.5/10 (4 P0 bugs)** to **8.0+/10 (0 P0 bugs)**:
     - Fixed 1-click `End shell` clean close (zero orphan floating pill).
     - Fixed `Restart run` on stopped Managed Codex sessions (fresh `runId` -> `Ready for input`; composer hidden while `Stopped`).
     - Fixed `Desk` navigation trap, `Back` button Desk origin, top-level `Quotas/Costs/Tokens` nav, auto-expanded `Sessions`, and `+ New session` button on Sessions page.
     - Cleaned board delivery transcripts into `Group Chat · Author (kind)` pills and added live per-agent status chips in Group Chat.
     - Unified default language to English (`en`) + explicit `English / ไทย` toggle in Settings + neutral default user name `You`.
     - Made `Terminal or IDE location` optional on `Track external`, and fixed `Desk` Quick Post to reuse existing `Team Group Chat` room without creating duplicates.
- **Multi-Provider Live Demo (`examples/anon-draw-board/`)**:
  - Co-built live by **3 real AI providers** coordinating via `century-board.exe`:
    - **Claude** (elected Orchestrator via Ranked-Choice Vote: `4.25` vs Codex `3.25` vs Agy `2.25`): authored `CONTRACT.md` + 18-check self-spawned E2E `verify.mjs`.
    - **Codex** (Backend): authored zero-dependency Node.js SSE `server.js`.
    - **Agy** (Frontend): authored responsive HTML5 Canvas drawing board + live anonymous chat UI (`public/index.html`, `public/styles.css`, `public/app.js`).
  - Verified live: `node examples/anon-draw-board/verify.mjs` -> **18/18 checks passed (`ALL_E2E_CHECKS_PASSED`)**.

---

## 2. Verification Snapshot (Last Run — 2026-11-25)

- `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` — **75 passed, 0 failed** (5 ignored)
- `node tests/composer-shortcuts.mjs`, `delivery.mjs`, `insights.mjs`, `mentions.mjs`, `overview.mjs`, `projects.mjs`, `worktree-and-signals.mjs` — **7/7 passed**
- `node tests/windows/test-century-smoke.mjs` — **10/10 passed** against the release build (including live Worktree Diff -> Reader -> Merge -> Clean Remove)
- `tests/windows/test-century-desktop.mjs` (0.8.1 suite) — **stale**: fails at its first startup check on the current Desk; needs a rewrite
- `cargo build --locked --release --manifest-path src-tauri/Cargo.toml` — **clean build**
- `node examples/anon-draw-board/verify.mjs` — **18/18 passed**
- Live Thai narrated screen-review walkthrough recorded & verified end-to-end across all 8 core flows.

---

## 3. Resume Checklist on a New Machine

```powershell
# 1. Clone and enter repo
git clone https://github.com/KJ-AIML/century.git
cd century

# 2. Verify tests & build portable release binaries (Century.exe + century-board.exe)
cargo test --locked --manifest-path src-tauri/Cargo.toml --lib
cargo build --locked --release --manifest-path src-tauri/Cargo.toml

# 3. Launch Century (uses %LOCALAPPDATA%\Century\century.sqlite3)
Start-Process .\src-tauri\target\release\Century.exe

# 4. (Optional) Try the 3-provider co-built AnonDraw web app (zero npm install)
node .\examples\anon-draw-board\server.js
# Open http://127.0.0.1:3456 in two browser tabs
```

**Tip for fresh AI sessions**: Ask your agent to read `docs/KNOWLEDGE.md` and `docs/SESSION_HANDOFF.md` first — it will immediately inherit all architectural decisions, invariants, and build/test commands in ~2K tokens.

---

## 4. Suggested Next Backlog (Pick Up Anytime)

From session 2 (newest first):

1. **Provider approvals in Century** — Claude/Grok/Agy permission prompts still appear inside their terminal tab; a managed adapter per provider (Claude stream-json / Agent SDK, Agy `acp`) would put them in Review requests like Codex.
2. **Rewrite `test-century-desktop.mjs`** for the current Desk and palette (keep the smoke test as the fast gate).
3. ~~**Status for in-app sessions after a restart of Century**~~ — **Done** (derived live in `snapshot` from `terminalTasks` using explicit `runner`).
4. ~~**OpenCode / Pi on call**~~ — **Done** (OpenCode `--prompt`, Pi's first message argument; 2026-12-15).
5. **KLYVRA clone** (`century-ws/tmp/klyvra-clone`, outside the repo): Collections still use CSS keyboards; needs product photos (Grok quota) to pass ~80/100.

Earlier backlog:

1. **In-App "Quick Multi-Provider Team Run" (UI feature)**:
   - Add a 1-click workflow in Century to launch `Claude + Agy + Codex` on a task with choice of **Human-Pinned Orchestrator** or **Ranked-Choice Election**, automatic `CONTRACT.md` step, parallel worker dispatch, and black-box E2E verification.
2. **Real-World Dogfooding / Brainstorm Workspace**:
   - Open external repos (such as `KJ-AIML/memctrl`) inside Century to run multi-provider architecture debates in Team Group Chat.
3. **Portable Release Packaging**:
   - Script/GitHub Release workflow to zip `Century.exe`, `century-board.exe`, and `THIRD-PARTY-NOTICES.txt` cleanly for one-click cross-machine install.
4. **Remaining Minor UX Polish (Optional)**:
   - Keep an eye on `Claude` / `Agy` native-terminal live status reporting (currently external `linked` sessions show `Status unavailable` until explicitly connected via `century-board`).
