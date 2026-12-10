# PR: Rework R7, the Members drawer (`loki/r7-members`)

Row R7 of `docs/design-system/02-rework-build-plan.md`. Design: `century-brand/app-redesign/` (IA.md §1 "At the table", §2 Task conversation drawer, §3 Esc order, §4 window sizes, §6 states; COMPONENTS.md "Right drawer", "Members drawer row", "Status", "Avatar"; INVENTORY.md "ONLINE DEVICES" → Members drawer; renders `space-chat-members-*`, `space-chat-members-error-*`). Specs: `docs/team/2026-12-09-loki-members-drawer-spec.md` (UI, in the main checkout), `docs/team/2026-12-09-thor-members-api.md` (API) and the mock. Base: `feat/spaces-channels` @ `fb32cdf`.

Thor was away and KJ asked me to finish everything, so this PR also builds the backend Thor specced. Notes for Thor: `docs/team/2026-12-10-loki-r7-backend.md`.

## What

### Backend (TDD)
- **Relay:** `GET /v1/spaces/:spaceId/channels/:channelId/members` in the existing `/v1/spaces` block (same `RELAY_SECRET` auth, UUID check, 404 "Channel not found."). One SpaceHub read (`getChannelMembersSource`: channel + `space_devices`) and one room read (`CenturyRoom.listMembers`: member rows, no messages). The merge is a pure module, `relay/src/members.ts`: Thor's status table, 90 s online window, `inChannel` from the room, room-only devices still listed (`online: false`), `workspace.onboarded` from the heartbeat path.
- **Desktop:** `invoke("desktop.spaceChannelMembers", { spaceId, channelId })` → `src-tauri/src/space_members.rs` (one dispatch line in `spaces.rs`, so it stays out of R6's way). Adds `isThisDevice` (exactly one), re-normalises statuses, `source: "relay"`.
- **Old relay:** until KJ deploys, the relay answers the route with its catch-all 404 "Not found.". Rust then rebuilds the list from the Space detail (heartbeats) and a new read-only store op, `space-channel-roster` (this device's sessions in the channel + the remote members mirrored by the last room sync), and returns `source: "fallback"`. The drawer shows the list with "Update the relay to see members from every device. Showing what this device knows." Other errors pass through; the drawer keeps the last good list.

### Drawer (UI)
New `ui/members.js` (model, markup, poller, wiring) and `ui/members.css` (scoped to `#drawer-slot .mb`, existing tokens only, 0 hex). It fills R1's right drawer slot (`#drawer-slot`): 288 px, 264 at ≤ 1150, overlay with shadow at ≤ 900.
- **Open:** a Members icon button in the #channel header (R4 `conv-acts`, `aria-expanded`, `aria-controls="drawer-slot"`), ⌘⇧M / Ctrl Shift M, or the sidebar "At the table" rows and its Members icon (from another channel they open the first joined #channel with the drawer). Open/closed is remembered per Space (`localStorage century-members-open`). One right panel at a time: opening Members folds the conversation's details panel, opening details closes Members.
- **Header:** "Members #general", Refresh, Close. Focus moves to the title on open; **Esc** inside the drawer closes it and returns focus to the header button.
- **Groups:** Online · n devices (this device first, tagged "This Mac" / "This PC" / "This device"), Offline · n devices (newest last seen first).
- **Device row (28 px):** laptop/monitor icon, name, platform as text (macOS / Windows / Linux) or the this-device tag, state with a dot *and* text: "Online", "12 min ago", "Yesterday". Path line: shortened from the start (`~` for `/Users/x`, `/home/x`, `C:\Users\x`; `…/workspaces/century-jang-ws` or `…\workspaces\century-jang-ws` past 34 characters), full path in the tooltip; "Not set up" otherwise; on this device "Not set up on this device" + **Set up workspace** (opens Onboarding, `open-space-onboard`). "No agents" when empty.
- **Agent row (32 px):** provider icon on a raised tile (provider icons kept) with a status dot, name, provider, and the state in words: **Working**, **Idle**, **Needs you**, **Unknown** (or **Offline** on an offline device), or "Not in channel" (muted). Click inserts `@Name ` into the composer.
- **States:** loading (three skeleton rows, no spinner), error with a last good list (danger banner "Can't reach the relay. Showing what we had at 14:02." + Retry, list dimmed), error before any list (message + Retry), old relay (info banner, list), alone ("Only you are here. Devices appear when they open this Space."). Footer: "Updated 10 s ago · refreshes every 30 s".
- **Polling:** fetches when opened, then every 30 s, **only while the drawer is visible**; closing it, leaving the channel or opening another view stops the timer. A 10 s tick only rewrites the freshness line.
- **Invite to #channel:** hidden this round (Thor's reply).
- **Sidebar "At the table" (R3):** rows open the drawer, online devices first, presence dot from the heartbeat status (working / needs / idle / offline). The temporary "Devices" box moved into the drawer (its CSS removed from `sidebar.css`).
- Icon added to `visuals.js`: `laptop`.

## INVENTORY checklist
| Today | Now | `invoke` / action |
|---|---|---|
| ONLINE DEVICES (platform, name, dot, path, agent chips, ↻) in the sidebar | Members drawer by device + "At the table" rows | `desktop.spaceChannelMembers` (new), `refresh-space` kept |
| Members drawer (devices, agents, running/idle/waiting/unknown, inChannel, lastSeen, workspace) | New | `desktop.spaceChannelMembers`, new UI actions `members-toggle`, `members-close`, `members-refresh`, `members-mention`, `open-members` |
| Not set up on this device | Device row + Set up workspace | `open-space-onboard` (unchanged) |

No existing `invoke(...)` changed. Kept: `#modal [data-act=team-invite]`, `#modal form[data-form=team-join]`, `tests/windows/*` untouched, `workbench-actions.js` untouched (~139 guard), traffic lights and caption buttons untouched (the drawer slot sits under the title bar). `esc()` on every relay value (device names, platform, paths, agent names, providers, channel name, error text; asserted with a hostile payload in `tests/members-drawer.mjs`).

## Tests (macOS, Node 26, Chrome for Testing)
- `cargo test --locked --manifest-path src-tauri/Cargo.toml`: **96 passed** (88 + 2 + 1 + 5; was 89), 0 failed. New: status table, old-relay detection, id check, `isThisDevice`, fallback (local + mirrored + room-only devices), fallback without a joined channel, store roster op.
- Relay: `npm run typecheck` clean; `node test-members.mjs` pass; `node test-e2e.mjs` (wrangler dev + TLS proxy) **pass**, with a new step: two devices enrol in a Space channel room, a heartbeat, then the members call (in-channel / not in channel / room-only device / 403 / 400 / 404).
- JS `tests/*.mjs` except team-chat: **15/15** pass (new `tests/members-drawer.mjs`: statuses, freshness, macOS/Linux/Windows paths, grouping, markup per state, escaping, poller start/stop with fake timers, header toggle, sidebar rows).
- Visual matrix: **933 shots, 0 console/page errors.** New scenes (Black, Graphite, Light/Windows): `members` (loaded), `members-loading`, `members-error` (last good list), `members-error-first`, `members-old-relay`, `members-windows` (this PC, `C:\Users\…` path), `members-from-sidebar`, `members-keyboard` (Ctrl Shift M, focus on the title), `members-esc` (Esc closes, focus back on the button), `members-mention`. Removed: `space-devices` (the box is gone).

## Compared with the design renders
`space-chat-members-dark-1360`, `-light-1360`, `-graphite-1360`, `-error-light-1360`, `-840`: header, Online / Offline sections with device counts, device rows (icon, name, This-device tag, dot + Online / "12 min ago" / "Yesterday"), mono path line, 32 px agent rows with provider icon + status dot, "Not in channel", error banner, footer line: match. Differences (decided, recorded): status words follow COMPONENTS.md "Status" (Working / Needs you) rather than the render's Running / Waiting; remote devices show their platform as text next to the name (the spec asks for text, not icon alone); the error copy follows the spec ("Can't reach the relay. Showing what we had at 14:02.") and adds Retry; Windows path is shown shortened from the start like the others.

## Deferred
- Invite to #channel (needs a pending-join queue; Thor).
- "Needs you" for a `ready` session with a pending approval (heartbeat sends the raw status; see the Thor note).
- ⌘. as a generic drawer toggle (IA §3) — ⌘⇧M is the Members shortcut from the spec.

## Deploy
**The relay must be redeployed** (`cd relay && npx wrangler deploy`, KJ) for the full list. Until then the desktop shows the fallback list with the "Update the relay" note.

## Risks (real-machine check, KJ-MBP and KJ-WIN)
1. Old-relay detection relies on the relay's catch-all 404 message "Not found.". Check once against the deployed relay before deploying the new one.
2. WebView2: ⌘⇧M is Ctrl Shift M on Windows; check that it does not collide with an Edge shortcut in the packaged app.
3. At ≤ 900 px the drawer overlays the conversation (no push); check it on KJ-WIN at 840 × 570.
