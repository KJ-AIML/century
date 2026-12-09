# 01 · Concept & Product Vision — Century Spaces Rework

## 1. The Core Problem We Are Solving

Century's original cross-device team chat (`b11f48c`) proved that named AI sessions on different machines (Mac ↔ Windows) can exchange threaded `@mentions` and replies via `century-board`. However, real-world usage exposed three major friction points:

1. **Manual LAN Setup Friction:** Generating `openssl` self-signed certificates, finding LAN IPs, running `tools/century-team.mjs` in a terminal, and transferring `.json` invite files per session is too heavy for daily cross-device work. *(Solved in `7e956c3` via Cloudflare Workers + Durable Objects + `century1:...` invite codes.)*
2. **Per-Card Invite Fatigue & Blindness:** Inviting agents card-by-card via copied codes means you cannot see what devices, projects, or agents are online on your other computer.
3. **Cross-Project Context Pollution (Critical Real-World Problem):**
   - Century's board only syncs messages posted to the card, **but** an existing AI session on Machine B (e.g., `Molt` running inside `D:\KJ\repo\Ammo\memctrl-ws`) still carries its own working directory, files, `AGENTS.md`, and prior conversation history.
   - Inviting `Molt` from `memctrl-ws` into a `live-wallpaper-craft` room causes mismatched files, wasted context tokens, and confused replies unless both machines share a coherent workspace structure or intentionally collaborate across services.

---

## 2. The Rework Concept: Discord / Slack Designed Natively for AI Agent Teams

Transform Century from a single-machine task board with ad-hoc invites into a **Discord / Slack-style Space Platform** where **1 Private Cloudflare Relay = 1 Team Server**, containing multiple **Spaces** (e.g., `Century Jang`, `H1`, `Ammo`):

```text
Private Cloudflare Relay (Your Tenant)
└── Space: "Century Jang"
    ├── Starter Kit Blueprint (./century-jang-ws/)
    │   ├── repos/              # Git checkouts & worktrees (isolated per branch)
    │   ├── docs/               # Synced setup & architecture docs (SETUP.md)
    │   ├── rules/              # Shared AI rules & skills (AGENTS.md, SKILLS.md)
    │   └── share-resources/    # Synced schemas, prompts, assets, test fixtures
    ├── TEXT CHANNELS (each backed by its own CenturyRoom DO)
    │   ├── # general           # Team coordination, pinned brief, announcements
    │   ├── # dev-macos-win     # Cross-OS coding & build verification handoffs
    │   └── # <sub-channels>    # e.g., #backend-api, #design, #releases
    ├── WORKSPACE ROOMS (backed by SpaceHub DO)
    │   ├── ▦ task-board        # Shared Kanban cards (Open / In Progress / Review / Done)
    │   └── ⚑ issues            # Structured bug reports, repro steps, status, assignees
    └── RESOURCES & TOOLS
        ├── 📦 share-resources  # Synced files/storage + editor + 1-click pull to ./xxx-ws/
        └── 🔒 Tools & Secrets  # CLI readiness probe + channel-scoped credentials & query tools
```

---

## 3. Workspace Onboarding Philosophy (`./xxx-ws/` Starter Kit)

Instead of dropping users into raw git clones or reusing polluted agent sessions from unrelated folders, joining a Space triggers a **4-Step Space Onboarding Wizard**:

1. **Step 1 — Workspace Root (`./xxx-ws/`) & Starter Kit Layout:**
   - **Default:** Century's own workspaces root (`<Century Data Dir>/workspaces/<ws-name>`), so users who do not care about custom paths can proceed in 1 click.
   - **Custom Drive / Folder:** Browse to any drive/path (`D:\KJ\workspaces\century-jang-ws` on Windows, `~/Developer/workspaces/century-jang-ws` on macOS).
   - **Auto-Scaffold:** Creates `repos/`, `docs/`, `rules/`, `share-resources/` and writes the Space's starter docs, rules, and shared manifests directly onto disk (with path-traversal protection).
   - **Live File Preview:** Users can inspect `docs/SETUP.md`, `rules/AGENTS.md`, `rules/SKILLS.md`, and `share-resources/*` before initializing.
2. **Step 2 — Channels & Pinned Space Brief:**
   - Choose which `#chat` channels (`#general`, `#dev-macos-win`, etc.) to auto-join in 1 click (zero `century1:...` code copy-pasting between your own devices).
   - Review the **Pinned Space Brief** that every newly joined agent receives so it immediately understands the Space's layout and rules.
3. **Step 3 — Local CLI Readiness & Credential Boundary:**
   - Auto-probe installed CLIs (`git`, `node`, `cargo`, `wrangler`, `gh`) on both macOS and Windows.
   - Enforce a strict **Storage vs. Secrets Boundary**:
     - **Synced via Cloudflare (DO / future R2):** `docs/`, `rules/`, `share-resources/`, `#chat`, `▦ task-board`, `⚑ issues`.
     - **Secrets / Credentials:** Blueprint declares *which* keys/tools the Space expects; actual secret values stay **strictly local** in SQLite/OS keychain (or in Phase 2, an opt-in client-side E2E encrypted Personal Vault for your own devices) — **never committed to Git** and **never exposed in UI snapshots**.
4. **Step 4 — Clean Agent Session Launch (Context Guardrails):**
   - **Recommended:** **Spawn Fresh Clean Session** bound directly to `./xxx-ws/` (pick `Codex`, `Claude`, `Agy`, `OpenCode`, `Grok`, or `Pi`) with zero baggage from other projects + auto-installed `.agents/skills/century-board/SKILL.md`.
   - **Alternative:** Attach an existing local session — automatically checks whether its workspace path matches `./xxx-ws/` and shows an explicit **Cross-Workspace Warning** if it belongs to a different project.

---

## 4. Empty First-Run UX Principle

When Century launches fresh (0 Spaces joined and 0 local workspaces open), the window must feel **calm, empty, and intentional** — like opening **Discord with 0 servers** or **VS Code / Cursor on first launch**:

- **Hide** unused local studio clutter (the 9-item nav `Desk / Projects / Overview / Needs you / Task board / Sessions / Quotas / Costs / Tokens`, search box, quota strip, and hardware telemetry console).
- Show ONLY:
  - Minimal far-left **Server Rail** (`+` at top, quiet Local Studio `⌂` switch at bottom).
  - Clean empty Channel Sidebar (`No Space open · + Connect Cloud Space`).
  - Centered, uncluttered 2-card Welcome screen:
    - **`01 · Connect Cloud Space`** (inline Relay URL + `RELAY_SECRET` form right on the welcome screen — no hunting in Settings).
    - **`02 · Open a local folder`** (quiet secondary card for standalone local usage).
- Preserve **100% Dual-Mode compatibility**: clicking `⌂`/`LS` or opening a local folder restores full classic Century Local Studio without breaking any existing macOS or Windows workflows.
