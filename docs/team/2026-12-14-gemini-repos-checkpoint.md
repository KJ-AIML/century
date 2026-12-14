# Round 2 — Space repos, auto checkpoint to git, "Continue here" (Gemini, 2026-12-14)

Round 2 of the Loki handoff (`~/Desktop/century-round2-handoff.md`). Base `origin/main` `4f9d3e4` (after PR #59).

## What changed

### A. Space repos list + clone on join
- **Space-wide `repos` list** (`[{ name, url, branch? }]`, max 30) in `blueprint.repos`, validated identically in Rust (`src-tauri/src/space_setup.rs`), Relay (`relay/src/setup.ts`), and UI (`ui/setup-edit.js`):
  - `name`: lowercase ASCII `[a-z0-9._-]`, 1–64 chars, not `.`/`..`, no trailing `.`, no Windows reserved names (`con`, `prn`, `aux`, `nul`, `com1..9`, `lpt1..9`), unique.
  - `url`: `https://`, `git@host:path`, or `ssh://`. Rejects credentials (`https://user:token@...`, `https://user@...`, `ssh://user:pass@...`, non-`git` SSH userinfo).
  - `branch`: optional valid git ref name.
- **Relay feature flag `setupRepos: 1`** in `GET /v1/spaces/:id`. Older relays without `setupRepos` keep the Repos block and Auto checkpoint toggle read-only with the existing "Update the relay" note.
- **`docs/SETUP.md` generated block**: when `desktop.spaceUpdate` updates `repos`, it updates only the block between `<!-- century:repos -->` and `<!-- /century:repos -->` in `docs/SETUP.md` (leaving the rest of the file untouched).
- **`century-board setup show|propose`**: `show` includes `repos` and `autoCheckpoint`; `propose` accepts `repos` as `{ add, remove }` or a full list, plus `autoCheckpoint`, rendered in the diff card (`ui/requests.js`).
- **UI & clone on join**:
  - **Repos** editor + **Auto checkpoint** toggle in Space settings › Space setup (`ui/setup-edit.js`, reusing `spaceSetupSections` and confirm-for-everyone rules).
  - Per-device repo status (**Cloned** / **Missing** / **Folder exists but different remote**) and **Clone missing** button in Space settings › This device (`ui/space-admin.js`) and the join wizard (`ui/first-run.js`). Clones one repo at a time, reports progress and per-repo errors, never overwrites existing folders, and surfaces missing `git` with the tools check.

### B. Starter rule: work inside `repos/`
- Updated starter `rules/AGENTS.md` in `relay/src/space-hub.ts` (`defaultStarterFiles`, new Spaces only) and agent instructions in `src-tauri/src/controller/board.rs` and `src-tauri/src/native_console.rs`:
  - Work only inside `./<space>-ws/repos/<name>` (or your session worktree); never create project files outside the Space workspace.
  - New project? Ask the owner via `century-board setup propose` to add a repo, or ask for a git remote.
  - Keep large build output and dependencies (`node_modules`, `dist`, `target`, renders) in `.gitignore`.
  - Century saves your worktree branch to git when your turn ends; say in chat what you changed and on which branch.

### C. Auto checkpoint + "Continue here"
- **Auto checkpoint** (`src-tauri/src/controller/worktree.rs`, `src-tauri/src/checkpoint.rs`, `src-tauri/src/store/checkpoints.rs`):
  - Runs only on sessions with their own git worktree (`century/<label>`). Sessions directly on the base/default branch are **never** auto-committed and receive a one-time hint: `"Turn on Own git worktree so Century can save this work to git."`.
  - Triggers when a managed turn ends (`RunEvent::Status` `running`/`working` → `ready`/`review`), when a terminal agent returns to waiting (`century-board wait` / `session.listen`), and always on `handoff.finish`. Debounced to at most once per 2 minutes per session (always on handoff).
  - Skips if `git status --porcelain` is empty. Runs `git add -A`, unstages any single file > 20 MB (listed as `not saved (too large)`), commits `Checkpoint: <agent> on <device>` + changed file list, and pushes `git push -u origin <branch>` with `GIT_TERMINAL_PROMPT=0` (never `--force`, never to `main`/`master`/base branch). Keeps the local commit and shows the git error if push fails.
  - Posts a `century-checkpoint:` card in the session's thread (syncs via relay so it stays visible when the source device is off): **Saved to git** · repo, branch, short commit, N files, time, device · **Continue here** (other devices only) and **View diff** (`ui/checkpoints.js`, `ui/views.js`).
  - Settings: Space-wide toggle "Save agent work to git when a turn ends" (default on) in Space settings › Space setup; per-session off switch in the session context menu (`ui/session-menu.js`, `session.checkpoint.set`).
- **"Continue here"** (`desktop.checkpointContinue`):
  - Matches `<ws>/repos/` by normalized `origin` URL (`https`/`ssh`/trailing `.git`). If missing, returns `needsClone: true` so the UI offers **Clone** first.
  - Runs `git fetch origin <branch>`, creates a **new** worktree from `origin/<branch>` on a new branch `century/<label>` (`worktree::create_from`), starts a session with the same agent profile and a handoff-style first message, and posts `<agent> continues on <this device> from <branch>`.

## New fields, ops, and files

| Surface | Addition |
|---|---|
| Relay `PATCH /v1/spaces/:id` | `repos: [{name, url, branch?}]`, `autoCheckpoint: boolean` (stored in `blueprint_json`) |
| Relay `GET /v1/spaces/:id` | Feature flag `setupRepos: 1` |
| Desktop ops | `desktop.spaceReposStatus`, `desktop.spaceRepoClone`, `desktop.checkpointContinue`, `desktop.checkpointDiff`, `worktree.checkpoint`, `session.checkpoint.set` |
| Store ops | `session.checkpoint.get`, `session.checkpoint.set`, `session.checkpoint.mark`, `session.checkpoint.hint` |
| Thread card tag | `century-checkpoint: {"v":1,...}` |

## Relay change for Loki to deploy after merge
Deploy `relay/` (`relay/src/setup.ts` + `relay/src/space-hub.ts`) after this PR merges:
- `PATCH /v1/spaces/:id` accepts `repos` and `autoCheckpoint` in `blueprint_json` (no DB migration required; stored in existing `spaces.blueprint_json` column).
- `GET /v1/spaces/:id` returns `setupRepos: 1`.
- `defaultStarterFiles` updates starter `rules/AGENTS.md` for new Spaces only.

## Decisions recorded
- **Repos & `autoCheckpoint` live in `blueprint_json`**: reuses the existing `spaces.blueprint_json` column (no SQLite migration on the Durable Object), matching `folders` and `credentials`.
- **Single git runner**: extended `controller/worktree.rs` (`git_command` with `CREATE_NO_WINDOW` and `GIT_TERMINAL_PROMPT=0`) for clone, fetch, push, and checkpoint rather than adding a second runner.
- **Cross-process debounce**: stored `last_checkpoint_at` and `enabled`/`hint_shown` in SQLite (`session_checkpoints`) so both the desktop controller and `century-board wait` share debounce and toggle state.
- **No-network E2E git**: E2E tests use `GIT_CONFIG_COUNT`/`url.<bare>.insteadOf` in the test device environment to map `https://example.test/org/loom-pitch.git` to a local bare repo with zero network access and zero global git config edits.

## Test gate results
- `cd src-tauri && CARGO_TARGET_DIR=/tmp/century-r2-target cargo test --locked`: **343 passed, 0 failed** (325 lib + 4 `century-board` + 1 `century-e2e-host` + 2 `card_cli` + 4 `prompt_hook` + 7 `team_regression`)
- `tests/*.mjs` (excluding `*team-chat*`): **48/48 passed** (47 Node UI/unit suites incl. `tests/space-repos.mjs`, plus `tests/nav-map.mjs`: 687 clickables, 540 checks, 0 mismatches, 0 console errors)
- `cd relay && npm run typecheck && npm test`: **PASS** (typecheck + 7 unit suites incl. `test-setup.mjs` repos/autoCheckpoint + Workers Durable Objects E2E)
- `node tests/e2e-real/run.mjs --no-build`: **102 passed, 0 failed** (incl. Space repos list -> Missing -> Clone missing -> Cloned, and worktree edit -> checkpoint push -> Saved to git card on B -> Continue here on a new branch)
- `node tests/visual/shoot.mjs --only space-repos` & `--only checkpoint-card`: **15 + 15 screenshots (Liquid & Flat, EN & TH), 0 console/page errors**
