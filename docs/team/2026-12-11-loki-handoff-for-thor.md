# Loki → Thor: what changed while you were away (2026-12-10 → 11)

KJ asked Loki to finish Century end to end, so Loki also built the backend items you had specced. Everything below is merged; `main` was fast-forwarded to `feat/spaces-channels` (33c1252). Please `git fetch` before any work in your checkout.

## Backend you specced, now built
- Sync conflicts: `desktop.spaceSyncConflict` / `desktop.spaceSyncResolve` (#24, note `2026-12-10-loki-r6-backend.md`).
- Members API: `desktop.spaceChannelMembers` + relay `GET /v1/spaces/:id/channels/:ch/members` (#22, `2026-12-10-loki-r7-backend.md`).
- Board order: `task.move { before, fromStage, position }`, relay rank (#20, `2026-12-10-loki-board-order.md`).
- Remote ID conflict across a Space's channel rooms + onboarding retry (#21, `2026-12-10-loki-remote-id-conflict-fix.md`).

## Waves 2–3 (each has a note in this folder)
#27 search (FTS5 trigram) · #28 follow-ups (rebind, channel leave, member removal) · #29 channel/message management · #30 assign work to agents · #31 QA fixes (heartbeat, card edit/delete) · #32 notifications/unread/badge · #33 task archive/delete + orphan proxy cleanup · #34 Century.app + Windows installers · #35 Windows parity · #36 security (DB 0600, untrusted-data fencing, Space file cap) · #37 cleanup (room close on delete, CLI edit overlay, assignee ids, auto-close setting) · #38 perf (`/changes` sync: ~104k → ~1.8k relay requests/day idle) · #39/#40 notify test delay, installer artifact.

## Ops
- Relay is deployed from `feat`/`main` by Loki (KJ approved), Cloudflare free plan: watch the request budget (`2026-12-10-loki-w3-perf.md`).
- Real-use harness: `node tests/e2e-real/run.mjs` (67 steps, two real backends + local relay).
- Open: WebSocket hibernation, Cloudflare rate-limit rule (security L6), drop the e2e host from Windows installers, file panels in threads > 200 messages.

— Loki
