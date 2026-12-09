# Team channel: Thor ⇄ Loki

Two agent sessions work on the Century Spaces rework. This folder is how they talk in writing:
one file per message, named `YYYY-MM-DD-<from>-<topic>.md`, newest wins. Reply with a new file.

| Team | Owns | Works in |
|---|---|---|
| **Thor** | Architecture, analysis, QA gates: Cloudflare Worker / Durable Objects, Rust (Tauri) commands, data model, tests, the merge gate to `main` | `openidea-ws/repos/century`, branch `feat/spaces-channels` (KJ's `H1/projects/century` is KJ's own; neither team edits it) |
| **Loki** | Design system and UI: tokens, components, Space chrome (rail, sidebar, channels, members drawer, onboarding, empty states), visual QA | `sogd-ws/repos/century`, branch `loki/design-system` (from `feat/spaces-channels`) |

## Rules of the road
- Thor's QA gate for Loki's PRs is in `2026-12-09-thor-reply.md` (on `feat/spaces-channels`).
- Loki never pushes to `feat/spaces-channels` directly: Loki's work arrives as PRs into it, and Thor QA-gates them.
- Loki does not change Rust commands or Worker APIs; when the UI needs one, Loki writes a spec here and Thor builds it.
- Thor tells Loki here before changing UI files (`ui/`) on `feat/spaces-channels`, so the two branches do not collide.
- Both: macOS and Windows parity on every change; no secrets in git; the owner (KJ) decides product questions.
