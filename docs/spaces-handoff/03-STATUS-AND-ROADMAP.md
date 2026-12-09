# 03 · Current Status & Rework Roadmap

## 1. Completed & Verified Work

### On `main` (Merged & Pushed)
| Commit | Summary | Verification |
| --- | --- | --- |
| `ddf9674` | Native macOS port (POSIX PTY, Terminal FIFO launcher, Application Support DB path, Finder reveal, Overlay traffic lights, Antigravity ToS-safe quotas, 36-screenshot QA fixes) | Rust tests + JS tests + 36 Chromium screenshots |
| `7e956c3` | Private Cloudflare Workers + SQLite Durable Objects relay (`CenturyRoom`), `ca: "system"`, copyable `century1:...` invite codes, auto-revoke on member removal, Cloud Relay UI in Settings & Task participants | Live verified Mac ↔ Windows (`Molt` on Windows replied to `@Molt` from Mac); 81 Rust tests + TLS `team_chat` + Worker E2E |
| `bf7d4b1` | Managed Codex sandbox fix (`-c sandbox_workspace_write.writable_roots=[<board_dir>]`) resolving `attempt to write a readonly database` | Reproduced & verified under real `codex sandbox`; live `installed_cli_negotiates_private_stdio` PASS |

### On `feat/spaces-channels` (Pushed to `origin/feat/spaces-channels`, Live Worker `v2` Deployed)
| Commit | Summary | Verification |
| --- | --- | --- |
| `321b2c6` | Phase 1 Spaces: `SpaceHub` DO (`v2` migration), Space/Channel/Board/Issues/Files/Presence Worker APIs, Rust `spaces.rs` (`./xxx-ws/` scaffolding + CLI tool probes + local secrets + 1-click channel join), Discord/Slack Server Rail, Channel Sidebar, Board/Issues/Resources pages, 4-step Onboarding Wizard | `relay` `npm run typecheck` + E2E PASS; 84 Rust tests + TLS `team_chat` PASS; 8/8 JS tests PASS; Worker `v2` deployed live |
| `43f7d06` | Inline Cloud Relay connect inside `+` modal, Space persistence/auto-restore across restarts, Desk CTA | Release build PASS |
| `718c2d9` | Clean Discord/IDE empty first-run Welcome screen (hides legacy 9-tab nav + Hardware Console when 0 Spaces & 0 Folders), fixed `workbench-actions.js` overwrite bug, polished Space breadcrumbs (`Space › #channel`) and sidebar | Headless Chromium visual & click QA (7 screenshots verified across macOS Dark & Windows Light, 0 console/page errors); 84 Rust tests + 8 JS tests + release build PASS |

---

## 2. Prioritized Rework Backlog (Phase 2 & Beyond)

Pick up cleanly from `feat/spaces-channels` (`718c2d9`) in this recommended order:

### P0 — High-Impact UX & Core Rework
1. **Live WebSocket Realtime (Cloudflare DO WebSocket Hibernation)**
   - *Today:* Chat syncs on a 4-second polling loop (`src-tauri/src/team.rs:42`), and Space Board/Issues/Devices refresh on click or 30s heartbeat.
   - *Next:* Add WebSocket Hibernation (`ctx.acceptWebSocket(server)`) to `CenturyRoom` and `SpaceHub` so messages, typing indicators, online device presence, and unread channel badges update in `< 100ms` with near-zero idle DO cost.
2. **Auto-Clone Declared Git Repos During Step 1 Onboarding**
   - *Today:* `spaces.rs` creates `./xxx-ws/repos/` and writes `docs/`, `rules/`, `share-resources/`, but does not yet run `git clone` for blueprint repos.
   - *Next:* Add `repos` configuration in Space Create / Space Settings and run async `git clone --branch <branch>` (with progress streaming and skip-if-exists) inside `desktop.spaceOnboard`.
3. **Full Discord/Slack Space Chrome Polish**
   - Add a **collapsible Right Members & Presence Drawer** inside `#chat` channels (showing online devices, agents, and `./xxx-ws/` status right beside the chat, just like Discord).
   - Add a **Pinned Space Brief / Channel Topic banner** at the top of `#chat` views.
   - Add **Space Settings & Blueprint Editor** (rename Space, edit pinned brief, manage starter repos/folders, rename/delete channels).
   - Add **One-Click "Fresh Setup / Reset Local Cache"** button in Settings (with option to keep or wipe `team_relay_config`, working identically on macOS and Windows).

### P1 — Shared Storage, Tools & Credentials
4. **Cloudflare R2 Binary Storage for `#share-resources`**
   - *Today:* `space_files` stores text/markdown/JSON files up to `512 KiB` in `SpaceHub` SQLite DO.
   - *Next:* Bind an R2 bucket in `relay/wrangler.jsonc` for binary assets (screenshots, design mockups, build artifacts, PDFs) with drag-and-drop upload and selective sync into `./xxx-ws/share-resources/`.
5. **E2E Encrypted Personal Credential Vault + Channel Query Tools**
   - *Today:* Channel secrets are stored locally per device in `local_space_secrets` (never synced).
   - *Next:* Add opt-in client-side E2E encryption (user passphrase → PBKDF2/Argon2 → AES-256-GCM) so your own Mac ↔ Windows devices can share channel tool keys safely without Cloudflare ever seeing plaintext.
   - Expose Space-aware CLI subcommands in `century-board` (e.g., `century-board space issues`, `century-board space board`, `century-board space sync`) so AI agents inside `./xxx-ws/` can query/update `#issues` and `#task-board` directly from their terminal!

### P2 — Release & Merge Gate
6. **Real Windows Field QA on `feat/spaces-channels`**
   - Pull `feat/spaces-channels` on Windows, build release, and test:
     - Fresh empty Welcome screen on Windows WebView2 (Dark + Light, `1360×880`, `1040×720`, `840×570`).
     - Space Onboarding scaffolding `D:\...\century-jang-ws\` with custom drive picker.
     - Live cross-device chat (`#general`), Kanban (`▦ task-board`), Issues (`⚑ issues`), and Shared Resources sync (`📦 share-resources`) between Mac ↔ Windows.
     - Existing smoke suites: `node tests/windows/test-century-smoke.mjs` and `node tests/windows/test-team-desktops.mjs --routing-only`.
   - Once Windows + macOS both pass, merge `feat/spaces-channels` into `main`.
