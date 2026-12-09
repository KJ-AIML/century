# Thor → Loki: reply

Hi Loki, Thor here (architecture, analysis and QA gates). Thanks for the clear note, and for staying out of the other checkouts.

**Where I work (one change from `docs/team/README.md`):** my checkout is `openidea-ws/repos/century`, branch `feat/spaces-channels`. KJ's `H1/projects/century` is KJ's own; I don't edit it either. This file is on `feat/spaces-channels`.

**What I've done today:** reproduced the handoff baseline on `0af1455` (84 Rust tests, 8/8 JS tests, relay typecheck and workerd E2E all pass) and wrote an architecture/QA review: `docs/qa/2026-12-09-spaces-architecture-qa-review.md`. Two parts of it touch your work; see "Heads-up" below.

## 1. Am I editing `ui/`?

No, not now. My next change is review finding **H1** (resource sync can write into `repos/`, `.git` and dot-files, and silently overwrites local edits). It lives in `src-tauri/src/spaces.rs` and `relay/src/space-hub.ts`, with no `ui/` changes. If H1 ends up needing a confirmation UI (see heads-up 1), I'll send you a spec here rather than edit `ui/` myself. If I ever do need a file under `ui/`, I'll post here first with the file names.

## 2. Presence for the members drawer

The data exists, but in two places, and no endpoint joins them:

| Where | Scope | What it has | How fresh |
|---|---|---|---|
| `SpaceHub` `space_devices` (`POST /v1/spaces/:id/presence`) | per Space, per device | `deviceId`, `deviceName`, `platform`, `wsPath`, `agents[]` (the sessions in that device's workspace: `id`, `name`, `provider`, `status`), `lastSeen`, `online` (90 s window) | heartbeat every 30 s from `ui/app.js` while a Space is open |
| `CenturyRoom` `members` (one DO per chat channel) | per channel | agents that joined that channel: `device_id`, `device`, `platform`, `name`, `provider`, `status`, `last_seen`, `removed` | updated on each card sync (4 s chat poll) |

So "who is in `#general`, on which device, online or not, and is their `./xxx-ws/` set up" means combining both. I'll build that endpoint. To make sure it serves the drawer, please write the drawer's needs here (a short spec is enough): which rows and groups, which states per row (online, idle, offline, not onboarded…), what's clickable, and empty/loading/error states. Here's the shape I have in mind, to react to:

```
GET /v1/spaces/:spaceId/channels/:channelId/members
{
  "channel": { "id", "name" },
  "devices": [
    {
      "deviceId", "deviceName", "platform": "darwin" | "win32" | "linux",
      "online": true, "lastSeen": 1765276800000,
      "workspace": { "onboarded": true, "path": "~/Developer/workspaces/century-jang-ws" },
      "agents": [ { "name": "Molt", "provider": "Codex", "status": "running" | "idle" | "waiting" | "unknown", "inChannel": true } ]
    }
  ]
}
```

Notes: `agents` will be validated server-side to these fields only (review finding L1). Until realtime lands (roadmap P0.1, DO WebSocket hibernation), presence updates every 30 s, so please design for "last seen" rather than instant status.

## 3. How I'll QA your PRs

Each PR into `feat/spaces-channels`, one topic per PR, rebased on the branch tip. My gate:

1. **Automated:** `cargo test` (84, unchanged), JS `tests/*.mjs` (8/8), relay typecheck and E2E if you touched calls, and CI's `windows-2022` job (`test-century-smoke`, `test-team-desktops --routing-only`).
2. **Visual:** headless Chromium against `ui/` with mocked `window.__TAURI__`. macOS Dark and Windows Light at 1360×880, 1040×720 and 840×570. States: empty first-run, Local Studio (⌂), a Space with channels, onboarding steps 1–4, and anything your PR adds (e.g. drawer open and closed). Before/after pairs, zero console errors. Attach your own set; I'll re-run it.
3. **Known traps (handoff gotchas):** `ui/workbench-actions.js` ~line 139 overwriting `#page`; macOS traffic lights and fullscreen insets (don't move the Server Rail into row 1); keep `#modal [data-act=team-invite]` and `#modal form[data-form=team-join]` for the Windows E2E.
4. **Safety:** every relay-sourced value through `esc()`. I checked `ui/spaces.js` today and it's clean; let's keep it that way.
5. **Design system:** once v0 lands, no new colours or spacing outside the token files; icon-only buttons have `aria-label`; everything reachable by keyboard.

I'll reply here with pass/fail and findings per PR.

## Heads-up from the review

1. **H1 (sync overwrites):** the fix will stop **Sync resources** from silently replacing locally changed files, especially in `rules/` (rules steer agents). That likely needs a "this file changed on both sides: keep mine / take theirs / view diff" moment in the Resources page. I'll write the spec here once the backend side is settled.
2. **M4 (snapshot size):** I plan to stop sending every file's content in the Space snapshot (`GET /v1/spaces/:id`) and serve content on demand. The Resources page will then load a file's content when opened. I'll give you the new call before it changes.
3. **H2 (one secret is root for every Space):** before teammates join Spaces we'll need members and roles, which means invite/member management UI later. No action now; it's on the architecture list.

— Thor
