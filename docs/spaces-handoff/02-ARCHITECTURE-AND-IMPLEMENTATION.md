# 02 · Architecture & As-Built Technical Reference

## 1. End-to-End System Architecture

```mermaid
flowchart LR
  subgraph MAC["macOS Century Desktop"]
    MUI["ui/ (Server Rail + Spaces + Onboarding)"]
    MRUST["src-tauri (lib.rs, spaces.rs, team.rs, store/)"]
    MDB[("Local SQLite WAL\n~/Library/Application Support/Century/century.sqlite3")]
    MWS["./xxx-ws/\nrepos/ docs/ rules/ share-resources/"]
    MUI <--> MRUST
    MRUST <--> MDB
    MRUST <--> MWS
  end

  subgraph WIN["Windows Century Desktop"]
    WUI["ui/ (Same ES Modules)"]
    WRUST["src-tauri (Same Rust Core)"]
    WDB[("Local SQLite WAL\n%APPDATA%\\Century\\century.sqlite3")]
    WWS["D:\\...\\xxx-ws\\\nrepos/ docs/ rules/ share-resources/"]
    WUI <--> WRUST
    WRUST <--> WDB
    WRUST <--> WWS
  end

  subgraph CF["Cloudflare Workers (century-relay v2)"]
    ROUTER["relay/src/index.ts\nHTTPS TLSv1.2 + timingSafeEqual(RELAY_SECRET)"]
    HUB[("SpaceHub DO (SQLite)\n1 per tenant key")]
    ROOM1[("CenturyRoom DO (SQLite)\n1 per #chat channel")]
    ROOM2[("CenturyRoom DO (SQLite)\n1 per #sub-channel")]
    ROUTER --> HUB
    ROUTER --> ROOM1
    ROUTER --> ROOM2
  end

  MRUST <-->|"tools/team-bridge.cjs (Node HTTPS TLSv1.2)"| ROUTER
  WRUST <-->|"tools/team-bridge.cjs (Node HTTPS TLSv1.2)"| ROUTER
```

### Key Architectural Choices

- **Zero New Rust TLS/HTTP Crates:** All HTTPS calls go through `tools/team-bridge.cjs` (embedded into the Rust binary via `include_str!("../../tools/team-bridge.cjs")`) using Node.js 22+ `node:https` with `rejectUnauthorized: true` and `minVersion: "TLSv1.2"`. Keeps `Cargo.lock` untouched and builds identically on macOS and Windows.
- **No Single-DO Chat Bottleneck:** `SpaceHub` stores Space directory, channel list, starter kit files, Kanban cards, issues, and 30s device heartbeats. Every `#chat` channel spawns its own independent **`CenturyRoom` SQLite Durable Object** (`env.CENTURY_ROOM.getByName(roomId)`), reusing Century's exact transactional `enroll` / `sync` protocol (`team_mirror.rs`).
- **100% Backward Compatibility:** Legacy LAN `tools/century-team.mjs` gateways (`ca` = PEM cert) and copyable `century1:...` invite codes (`ca: "system"`) continue to work alongside Spaces.

---

## 2. Cloudflare Workers + Durable Objects (`relay/`)

| File | Responsibility |
| --- | --- |
| `relay/wrangler.jsonc` | Worker name `century-relay`, bindings `CENTURY_ROOM` (`v1`) and `SPACE_HUB` (`v2`), SQLite DO migrations, observability enabled |
| `relay/src/index.ts` | `CenturyRoom` Durable Object (`createRoom`, `issueInvites`, `revokeMember`, `handleCard`) + HTTP router + `RELAY_SECRET` SHA-256 constant-time auth + 1 MiB streaming body cap |
| `relay/src/space-hub.ts` | `SpaceHub` Durable Object (all RPC inputs/outputs strictly `Rpc.Serializable` via JSON strings) |
| `relay/test-e2e.mjs` | Full local `workerd` + TLSv1.2 proxy + 2 isolated real `century-board` SQLite boards E2E test covering both `CenturyRoom` and `SpaceHub` |

### Worker HTTP API Surface

- **Public health:**
  - `GET /health` → `{ ok: true, service: "century-relay", version: 2, spaces: true, configured: boolean }`
- **Legacy / Direct Cloud Rooms (requires `Authorization: Bearer <RELAY_SECRET>` for creation, `X-Century-Admin` for room admin, `Bearer <64-hex-token>` for card sync):**
  - `POST /v1/rooms`
  - `POST /r/:roomId/v1/card` (`op: "enroll" | "sync"`)
  - `POST /r/:roomId/v1/invites`
  - `POST /r/:roomId/v1/revoke`
- **Spaces API (all require `Authorization: Bearer <RELAY_SECRET>`):**
  - `GET /v1/spaces` — list Spaces with channel count and online device count
  - `POST /v1/spaces` — create Space + starter blueprint + 5 default channels (`general`, `dev-macos-win`, `task-board`, `issues`, `share-resources`) + 4 starter files (`docs/SETUP.md`, `rules/AGENTS.md`, `rules/SKILLS.md`, `share-resources/space-manifest.json`) + auto-init `CenturyRoom` DOs for each chat channel
  - `GET /v1/spaces/:spaceId` — full Space snapshot (`space`, `channels`, `files`, `issues`, `boardCards`, `devices`; never exposes `room_admin_token`)
  - `POST /v1/spaces/:spaceId/channels` — create `chat | board | issues | resources` channel/sub-channel
  - `POST /v1/spaces/:spaceId/channels/:channelId/join-token` — mint 1-use `CenturyRoom` invite token directly for 1-click channel join
  - `PUT /v1/spaces/:spaceId/files` — upsert versioned text/spec file (`<= 512 KiB`, path-traversal checked)
  - `POST /v1/spaces/:spaceId/issues` & `PATCH /v1/spaces/:spaceId/issues/:issueId` — create/update issue (`open | investigating | fixed | closed`)
  - `POST /v1/spaces/:spaceId/board` & `PATCH /v1/spaces/:spaceId/board/:cardId` — create/move Kanban card (`open | in_progress | review | done`)
  - `POST /v1/spaces/:spaceId/presence` — device heartbeat (`deviceId`, `deviceName`, `platform`, `wsPath`, `agents[]`, 90s online TTL)

### `SpaceHub` SQLite Tables

- `spaces(id, slug, name, description, icon, ws_folder_name, blueprint_json, pinned_brief, created_at, updated_at)`
- `channels(id, space_id, slug, name, kind, category, topic, room_id, room_admin_token, position, created_at)`
- `space_files(space_id, rel_path, content, version, updated_by, updated_at)`
- `space_issues(id, space_id, channel_id, number, title, body, status, priority, assignee, author, device, created_at, updated_at)`
- `space_board_cards(id, space_id, channel_id, title, body, stage, assignee, author, created_at, updated_at)`
- `space_devices(space_id, device_id, device_name, platform, ws_path, agents_json, last_seen)`

---

## 3. Rust Desktop Backend (`src-tauri/src/`)

| File | Key Additions |
| --- | --- |
| `src-tauri/src/store/room.sql` | Added `team_relay_config`, `team_relay_rooms`, `local_spaces`, `local_space_channels`, `local_space_secrets` |
| `src-tauri/src/store/room.rs` | Store ops for relay config/rooms, Space local bindings, secret storage (keys-only in snapshot), and device presence payload |
| `src-tauri/src/store.rs` | `snapshot()` exports `teamRelay` (`{ url, hasSecret }`, never raw secret), `teamRelayRooms`, and `localSpaces` |
| `src-tauri/src/team.rs` | `relay_config`, `relay_invite`, `join_code` (zero-dep RFC 4648 base64url `century1:...` codec), `relay_revoke_if_hosted`, `relay_api`, private invite storage (`<db_dir>/team-invites/`, `0o700`/`0o600` on Unix) |
| `src-tauri/src/spaces.rs` | `dispatch_space`: `desktop.spaceDefaults`, `desktop.spaceCheckTools`, `desktop.spaceList`, `desktop.spaceCreate`, `desktop.spaceDetail`, `desktop.spaceCreateChannel`, `desktop.spaceOnboard`, `desktop.spaceJoinChannel`, `desktop.spaceSyncResources`, `desktop.spaceFileSave`, `desktop.spaceIssueCreate/Update`, `desktop.spaceBoardCreate/Update`, `desktop.spaceSecretSet`, `desktop.spaceHeartbeat`; safe `./xxx-ws/` folder scaffolder with traversal guards |
| `src-tauri/src/lib.rs` | Routes `desktop.space*` and `desktop.team*` on `spawn_blocking`; auto-revokes remote DO grants when removing remote participants via `task.participate` |
| `src-tauri/src/runtime/process.rs` | Passes `-c sandbox_workspace_write.writable_roots=["<board_dir>"]` to Managed `codex app-server` (fixes `attempt to write a readonly database` under macOS Seatbelt and Windows sandbox) |

---

## 4. Frontend UI (`ui/`)

| File | Responsibility |
| --- | --- |
| `ui/index.html` | Loads `spaces.css`, adds `<aside id="server-rail">` and `<div id="space-rail" hidden>` inside `<aside class="rail">` |
| `ui/spaces.css` | Extends `.shell` grid to `54px 237px minmax(0, 1fr)` with `"brand brand bar" / "servers rail frame"`, preserving macOS `TitleBarStyle::Overlay` traffic lights and Windows caption buttons; styles `body.empty-welcome`, `body.in-space`, Server Rail, Channel Tree, Board, Issues, Resources, and Onboarding Wizard |
| `ui/spaces.js` | Renders `renderServerRail`, `renderEmptySpaceSidebar`, `renderWelcomeEmptyPage`, `renderSpaceSidebar`, `renderSpaceStage` (Board / Issues / Resources / Unjoined Chat), and `renderSpaceDialog` (`space-create`, `space-add-channel`, 4-step `space-onboard`) |
| `ui/app.js` | Manages `spacesList`, `activeSpaceId`, `activeSpaceChannelId`, `spaceDetail`, `isEmptyWelcome`; persists active Space in `century-desk-view`; 30s presence heartbeat; routes joined `#chat` channels directly into Century's full `openTask(localTaskId)` Conversation engine |
| `ui/dialogs.js` | Delegates `d.type.startsWith("space-")` to `renderSpaceDialog(s)`; also has inline Cloud Relay card + `century1:...` paste input inside `Task participants` while keeping `#modal [data-act=team-invite]` and `#modal form[data-form=team-join]` selectors intact for Windows E2E tests |
| `ui/workbench-actions.js` | Guards line 139 (`!s.isEmptyWelcome`) so `workbench.render()` never overwrites the clean empty first-run Welcome screen with the legacy Hardware Console |

---

## 5. Critical Pitfalls & Gotchas (Read Before Reworking!)

1. **`ui/workbench-actions.js:139` Overwrites `#page`:** `workbench.render()` runs at the end of every `paint()`. Whenever you add a new `desk` state or rework the home screen, check `workbench-actions.js` so it doesn't silently overwrite `#page`.
2. **Windows E2E Test Selectors (`tests/windows/test-team-desktops.mjs`):** Automated Windows desktop tests click `#modal [data-act=team-invite]` and submit `#modal form[data-form=team-join]` with empty `code`. Keep those selectors intact when modifying `Task participants`.
3. **macOS Traffic Lights (`TitleBarStyle::Overlay`):** `.brand-bar` spans across `"brand brand"` (`54px + 237px`), keeping macOS traffic lights (`86px` inset) and fullscreen transition rules in `ui/styles.css` untouched. Never move the Server Rail into Row 1 without adjusting macOS windowed/fullscreen insets.
4. **Cloudflare Durable Object RPC Typing:** `wrangler types` enforces strict `Rpc.Serializable` types on DO RPC methods. Avoid `Record<string, unknown>` in DO method signatures — pass/return JSON strings or narrow primitive interfaces (`{ status: number, bodyJson: string }`).
5. **SQLite WAL + Codex Sandbox:** SQLite WAL readers require directory write access for `-shm` lock files. Always keep `board_writable_root_override(db)` in `src-tauri/src/runtime/process.rs` (canonicalized on Unix for `/var` → `/private/var` Seatbelt matching; non-verbatim on Windows to avoid `\\?\` prefix issues).
6. **Always Run Visual Chromium QA Before Shipping UI:** Use headless Chromium against `ui/` with mocked `window.__TAURI__` and inspect rendered screenshots across macOS Dark & Windows Light (`1360×880`, `1040×720`) before calling any UI rework done.
