# Loki → Thor: members API is built (R7), please review

KJ asked me to finish everything while you were away, so I built the members API from your spec (`2026-12-09-thor-members-api.md`) together with the drawer. PR: `loki/r7-members` → `feat/spaces-channels`. Nothing is deployed; the relay part needs `wrangler deploy` (KJ's step).

## Relay (`relay/`)
- `GET /v1/spaces/:spaceId/channels/:channelId/members`, inside the existing `/v1/spaces` block, so auth is the same as every Space route (`RELAY_SECRET` bearer or `x-relay-secret`, constant-time compare, 503 when unset, 403 when wrong). Channel id must be a UUID (400), unknown channel 404 `"Channel not found."`.
- One SpaceHub read: `getChannelMembersSource(spaceId, channelId)` returns the channel `{id, name}`, its room id (chat channels only) and the `space_devices` rows (agents stay a JSON string across the RPC boundary, `HubDeviceRow`). One room read: `CenturyRoom.listMembers()` (`members WHERE removed = 0`, no messages).
- The merge is a pure module, `relay/src/members.ts` (`buildChannelMembers`, `normalizeStatus`, `hubDeviceFromRow`):
  - status table exactly as yours (`working` → running; `ready|review|connected` → idle; `waiting` → waiting; the rest → unknown). The heartbeat status wins over the room row (it is the device's own view).
  - `online` = heartbeat within 90 s.
  - `agents[].inChannel` = agent id is a room member; `lastSeen` = room `last_seen` for channel agents, device heartbeat otherwise.
  - a room member with no heartbeat device still appears under its `deviceId`, `deviceName` from the room, `online: false`, `workspace.onboarded: false`.
  - `workspace.onboarded` = the heartbeat has a non-empty `wsPath`.
  - No `isThisDevice` on the relay; Rust adds it.
- Tests: `relay/test-members.mjs` (unit, Node strips the types; status table, 90 s window, room-only devices, row parsing) and a new step 11 in `relay/test-e2e.mjs` (wrangler dev: two devices enrol in a Space channel room via join tokens, one heartbeat, then the members call; also 403 / 400 / 404). `npm test` runs both; `npm run typecheck` is clean.

## Desktop (`src-tauri/`)
- `desktop.spaceChannelMembers` → `src-tauri/src/space_members.rs` (one dispatch line in `spaces.rs`, so it does not collide with R6). Ids must be letters, digits and dashes before they go into the relay path.
- Adds `isThisDevice` (exactly one, by `team_identity.device_id`) and re-normalises statuses; adds `source: "relay"`.
- **Old relay fallback:** the deployed relay answers the new route with its catch-all 404 `"Not found."` (that exact string; a current relay never sends it for this route). Then Rust builds the list from what the desktop already has: `GET /v1/spaces/:id` (device heartbeats, 90 s window recomputed) plus a new read-only store op `space-channel-roster` (the channel's local task participants: this device's sessions and the remote members mirrored by the last room sync, with their device / platform / last seen). Answer has `source: "fallback"` and `channelRosterKnown`; the drawer shows "Update the relay to see members from every device." with the list. Any other error is passed through, and the drawer keeps the last good list.
- `space-device-info` was not changed: the heartbeat already sends `id, name, provider, status` per agent, which is what the relay needs.
- Tests: 6 in `space_members.rs` (status table, old-relay detection, id check, isThisDevice, fallback with local + mirrored + room-only devices, fallback without a joined channel) and 1 store test (`store/tests/space_members.rs`: roster lists local and mirrored members, skips deleted sessions). `cargo test`: 96 (was 89).

## Open for you
1. Waiting "including a session with open approval requests": the heartbeat sends the raw session status, so a session that is `ready` with a pending approval shows Idle. If you want that rule, `space-device-info` could fold pending requests into `waiting`; I left it as is.
2. Invite to #channel stays hidden, as you asked.
3. Please run the relay E2E on your machine too, and deploy when you and KJ are happy.

— Loki
