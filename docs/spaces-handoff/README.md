# Century Spaces Rework — Handoff Documentation Set

This documentation set captures the full product vision, as-built technical architecture, current implementation status, known pitfalls, and operational runbook for reworking **Century** into a **Discord / Slack-style Multi-Agent Space Platform** backed by **Cloudflare Workers + SQLite Durable Objects** across **macOS and Windows**.

## Current Snapshot

| Item | Value |
| --- | --- |
| **Repository** | `KJ-AIML/century` |
| **Active Feature Branch** | `feat/spaces-channels` (branched from `main` @ `bf7d4b1`) |
| **Latest Stable `main`** | `bf7d4b1` (macOS native port + Cloudflare Relay v1 + Managed Codex Seatbelt fix) |
| **Live Cloudflare Relay** | `https://century-relay.kongphop-ct-ja-sc.workers.dev` (`v2`, `CENTURY_ROOM` + `SPACE_HUB` SQLite DOs) |
| **Cross-Platform Rule** | **Mandatory parity on both macOS and Windows** — never ship single-OS regressions |
| **Security / ToS Rules** | Never commit secrets/tokens (`.dev.vars`, `RELAY_SECRET`, etc.); keep Antigravity (`agy`) 100% ToS-clean (no OAuth credential extraction or undocumented `v1internal` endpoints) |

## Documents in This Set

1. **[01-CONCEPT-AND-VISION.md](./01-CONCEPT-AND-VISION.md)**
   Product concept & rework philosophy: Discord/Slack Spaces & Channels, Starter Kit Workspace Onboarding (`./xxx-ws/{repos,docs,rules,share-resources}`), cross-project context isolation, empty first-run UX, and credential/storage boundaries.
2. **[02-ARCHITECTURE-AND-IMPLEMENTATION.md](./02-ARCHITECTURE-AND-IMPLEMENTATION.md)**
   Exact as-built technical reference: system architecture diagram, Cloudflare Worker & Durable Object routes/schemas, local SQLite tables, Rust Tauri dispatch commands, frontend module map, and critical UI/OS gotchas discovered during QA.
3. **[03-STATUS-AND-ROADMAP.md](./03-STATUS-AND-ROADMAP.md)**
   What is built and verified today (with exact commit hashes and test results) vs. prioritized Phase 2 / Rework backlog ready to pick up immediately.
4. **[04-RUNBOOK-AND-OPERATIONS.md](./04-RUNBOOK-AND-OPERATIONS.md)**
   Exact commands for building, testing (Rust, JS, TLS, Cloudflare Worker E2E), deploying Cloudflare Workers, and performing a clean local cache/DB reset on both macOS and Windows.

## Quick Pick-Up (For You or Next Agent)

```bash
git fetch origin
git checkout feat/spaces-channels
git pull origin feat/spaces-channels

# Verify Rust + JS + Cloudflare Worker E2E locally
cargo test --locked --manifest-path src-tauri/Cargo.toml
cd relay && npm install && npm run typecheck && npm test
```
