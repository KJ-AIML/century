# Century Spaces — Architecture & QA Review

Reviewer role: Senior Architect / Analyst + QA. Scope: `feat/spaces-channels` @ `0af1455`, Phase 1 Spaces (relay Worker + Durable Objects, Rust `spaces.rs`, `ui/spaces.js`), against the handoff docs in `docs/spaces-handoff/`. Date: 2026-12-09.

## 1. QA baseline: handoff claims reproduced

Run on macOS (Apple silicon), rustc 1.99.0, Node 26.12.1, OpenSSL 4.0.3, fresh clone:

| Check | Handoff says | Result here |
|---|---|---|
| `cargo test --locked --manifest-path src-tauri/Cargo.toml` | 84 tests | **84 passed**, 5 ignored (TLS team_chat, live codex) |
| JS `tests/*.mjs` (excluding `team-chat.mjs`) | 8/8 | **8/8 passed** |
| `relay` `npm run typecheck` | pass | **pass** |
| `relay` `npm test` (workerd E2E: CenturyRoom + SpaceHub) | pass | **pass** |

Not run yet: ignored TLS `team_chat` test, live codex handshake, Windows smoke suites, headless Chromium visual QA, live relay checks.

## 2. What's solid

- Relay auth: both sides SHA-256-hashed before `crypto.subtle.timingSafeEqual` (equal lengths, constant time); room tokens are 64-hex and stored only as hashes; 1 MiB streaming body cap; UUID validation on every id; errors don't leak internals.
- DO design: one `CenturyRoom` per chat channel avoids a single hot DO; `SpaceHub` RPC uses JSON strings (no `Rpc.Serializable` traps).
- UI escaping is consistent: every relay-sourced value in `ui/spaces.js` (space and channel names, device names, agent chips, issue/card titles, paths, modal titles) goes through `esc()`, which covers all five characters. No XSS found in the Spaces UI.
- Bridge TLS: `rejectUnauthorized: true`, `minVersion: "TLSv1.2"`; no Rust TLS crates.
- Local files: invite folder `0o700`, files `0o600`; folder names sanitised; lexical traversal guard with tests.
- Real-infrastructure E2E (`workerd` + two real `century-board` databases) is a strong safety net.

## 3. Findings (most severe first)

### H1 — Resource sync can write anywhere in the workspace, including `repos/`, `.git` and dot-files
- Where: `src-tauri/src/spaces.rs` `sync_space_resources` → `scaffold_workspace(…, ["repos","docs","rules","share-resources"], files)`; `is_safe_rel_path` (Rust) and `isSafeRelPath` (relay) only reject empty, `.`, `..`, absolute paths, `\`, `:` and control characters.
- What can happen: anyone holding the relay secret (any of your devices, a teammate, or anyone who obtains it) can `PUT /v1/spaces/:id/files` with `relPath` such as `repos/app/.git/hooks/post-checkout`, `.envrc`, `.vscode/tasks.json`, or a root `AGENTS.md`/`CLAUDE.md`. The next **Sync resources** on every device writes it into `./xxx-ws/`. A git hook runs code on the next git command; a root rules file steers every agent spawned in that workspace (Step 4 spawns agents there). Sync also **silently overwrites local edits** in `docs/` and `rules/`, with no version check or diff.
- Also: the check is lexical only, so a symlinked folder inside the workspace (e.g. `share-resources` → elsewhere, or a cloned repo once auto-clone lands) makes the write land outside the workspace.
- Fix:
  1. Sync only `docs/`, `rules/` and `share-resources/`, never `repos/` (the docs already describe `repos/` as git checkouts, not synced content).
  2. Reject dot segments (`.git`, `.envrc`, …), in both relay and Rust.
  3. Before writing, resolve the parent with `canonicalize` and require it to stay under the canonical root; refuse symlinked components (`symlink_metadata`).
  4. Track the synced version or hash per file, and ask before overwriting a locally changed file. For `rules/`, show a diff and require confirmation, because rules are instructions to agents.

### H2 — Trust model: one shared `RELAY_SECRET` is root for the whole tenant
- Where: `relay/src/index.ts` `/v1/spaces*`, where every operation (list, create, read every Space and all files, mint channel join tokens, edit rules) needs only the secret.
- What it means: fine for "my own Mac and Windows". But the product vision is team Spaces, and sharing a Space with someone means giving them every Space, every file, and (via H1) control over agents on every device. Rotation also orphans the tenant (the tenant key is derived from the secret, as the runbook notes).
- Fix (architecture, before inviting other people): per-device or per-member credentials issued by an admin device, scoped to Spaces and revocable (reuse the room-token pattern: random 64-hex, hash-at-rest); admin vs member roles; tenant id from a stable `TENANT_ID` var, decoupled from the secret.

### M1 — No rate limiting on secret checks
- `/v1/spaces*` and `/v1/rooms` answer every wrong-secret attempt with 403, with no throttle. The secret's strength is whatever the user typed into `wrangler secret put`.
- Fix: a Cloudflare rate-limiting rule (or a DO-backed counter per IP), and a minimum length or entropy check when Century sets up a relay.

### M2 — Space and channel creation aren't atomic across DOs
- `POST /v1/spaces`: `SpaceHub` commits the space and channels first, then the router creates each chat room one by one. If one `createRoom` fails, channels point at rooms that don't exist, with no retry or repair.
- Fix: make `createRoom` idempotent and create it on demand on first join or mint if missing (or record a `room_ready` flag and repair on read).

### M3 — Last write wins on files, issues and board cards
- `saveFile` bumps `version` but never checks the caller's version; two devices editing the same doc lose one edit silently. Same for issue and card updates.
- Fix: accept `baseVersion` (If-Match) and return 409 with the current version.

### M4 — Unbounded snapshot and storage growth
- `getSpace` returns every file **with full content** (up to 512 KiB each, no count cap) on every Space refresh (click and the 30 s presence loop path). There's no `DELETE` anywhere in `space-hub.ts`: files, devices, channels and spaces can never be removed.
- Fix: list file metadata only and fetch content on demand; cap file count and total bytes per Space; add delete for files, channels and stale devices (e.g. not seen for 30 days).

### L1 — Heartbeat `agents` stored unvalidated
- `heartbeatDevice` keeps up to 20 entries of arbitrary JSON (only the count is capped); it's escaped in the UI, but one device can store about 1 MiB per heartbeat.
- Fix: keep only `{ name, provider }` strings, clipped.

### L2 — Secrets in plaintext SQLite
- `team_relay_config.secret` and `local_space_secrets` are plaintext in `century.sqlite3` (protected only by home-directory permissions). The concept doc's OS-keychain plan is the right next step: macOS Keychain and Windows Credential Manager.

### L3 — Polling (known)
- 4 s chat poll and 30 s presence (already roadmap P0.1). When moving to WebSocket Hibernation, keep the HTTP path as a fallback; the E2E harness can cover both.

## 4. Recommended order (relative to the roadmap)

1. **Before any teammate joins a Space:** H1 (sync allowlist, dot-segments, symlinks, overwrite protection) and H2 (scoped credentials). H1 is small and could ship on `feat/spaces-channels` now.
2. Then the roadmap's P0 (WebSocket realtime, auto-clone). Auto-clone makes H1's `repos/` exposure worse, so do H1 first.
3. M1–M4 alongside P0/P1. M4 matters before R2/binary storage.
4. P2 Windows field QA as the merge gate, plus the QA items in section 5.

## 5. QA plan for the next round

- Regression tests for H1: relay rejects `repos/…`, `.git/…`, dot-files; Rust refuses symlinked parents and asks before overwriting changed files.
- Relay E2E additions: wrong-secret throttling (after M1), partial room-creation repair (M2), version conflict (M3), snapshot without content (M4).
- Visual QA (gotcha 6): headless Chromium against `ui/` with mocked `window.__TAURI__`, macOS Dark and Windows Light at 1360×880, 1040×720, 840×570, including the empty first-run, the onboarding wizard and a Space with 0 and 50 files.
- Run the ignored `team_chat` TLS test locally (OpenSSL 4 is installed).
- Windows: CI `windows-2022` job plus your Windows machine for the P2 field checklist.
