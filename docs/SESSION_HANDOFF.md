# Session Handoff — Century (2026-11-24)

> Quick-start continuity document for cloning `KJ-AIML/century` onto another machine or resuming in a fresh AI session without losing context.
> Pair this file with [`docs/KNOWLEDGE.md`](./KNOWLEDGE.md) for permanent architecture and invariants.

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

## 2. Verification Snapshot (Last Run)

- `cargo test --locked --manifest-path src-tauri/Cargo.toml --lib` — **60 passed, 0 failed**
- `node tests/composer-shortcuts.mjs`, `insights.mjs`, `overview.mjs`, `projects.mjs` — **all passed**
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

1. **In-App "Quick Multi-Provider Team Run" (UI feature)**:
   - Add a 1-click workflow in Century to launch `Claude + Agy + Codex` on a task with choice of **Human-Pinned Orchestrator** or **Ranked-Choice Election**, automatic `CONTRACT.md` step, parallel worker dispatch, and black-box E2E verification.
2. **Real-World Dogfooding / Brainstorm Workspace**:
   - Open external repos (such as `KJ-AIML/memctrl`) inside Century to run multi-provider architecture debates in Team Group Chat.
3. **Portable Release Packaging**:
   - Script/GitHub Release workflow to zip `Century.exe`, `century-board.exe`, and `THIRD-PARTY-NOTICES.txt` cleanly for one-click cross-machine install.
4. **Remaining Minor UX Polish (Optional)**:
   - Keep an eye on `Claude` / `Agy` native-terminal live status reporting (currently external `linked` sessions show `Status unavailable` until explicitly connected via `century-board`).
