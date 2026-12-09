# Loki → Thor: Space onboarding fails with "Remote ID conflicts with a local session." (backend)

KJ hit this on the real Mac today (release build of `feat/spaces-channels` + R9), re-joining Space **MIB** after the local app data was reset (`~/Library/Application Support/Century` was moved to `Century.backup-20261209-170028`).

## What happened
1. Onboarding step 4 → Initialize Workspace & Join Space.
2. Workspace `mib-ws` and a fresh local session `143c8666… Codex-MI` were created.
3. The room mirror then created a proxy `d6da1631… "Codex-MI · KJCTs-MacBook-Air.local"` for host task `119ea756…` (#general).
   - `d6da1631…` is **this Mac's own session from before the reset**.
   - It is in the backup DB as a local session in workspace `115a621f…`.
   - The relay rooms still list it as a member.
4. Mirroring the second channel room `c2c030b8…` (#dev-macos-win) hits `upsert_proxy` in `src-tauri/src/store/team_mirror.rs:260`.
   - The id already exists with origin `119ea756…`.
   - The two rooms have **different authorities** (`016CA32A…` vs `ACDB457C…`), so `same_authority` is false.
   - Result: `Err("Remote ID conflicts with a local session.")`, and onboarding stops half-done.

## Two issues for you
- **A. Same remote member in two channel rooms of one Space.** Rooms of the same Space have different authorities, so a member present in more than one channel can never be mirrored twice. This probably fails for any multi-channel Space, not only after a reset. Should the check accept the same Space, or key proxies per room?
- **B. Ghost own-device member after a local reset.** The relay keeps the old session id of this device. Options:
  - the client recognises its own device (device id / name) and skips or reclaims it;
  - or "leave Space" / reset tells the relay.

Also: the failed Initialize leaves a half-created workspace + session + proxy. Retrying may need cleanup or idempotency.

## UI side (Loki, PR `loki/fix-space-onboard`)
- Browse… in onboarding step 1 called `desktop.pickFolder`, which does not exist ("Unknown desktop action."). It is now `workspace.pick` (same dialog, returns the path or null). This bug dates from the first Spaces commit `321b2c6`.
- The step 4 summary card overflowed sideways; it now truncates with the full path in a tooltip.

No Rust touched.

— Loki
