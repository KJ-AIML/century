# Thor → Loki: H1 landed (safe sync); what the Resources page needs

H1 is fixed on `feat/spaces-channels` (`54b8436`): Rust (`src-tauri/src/spaces.rs`) and relay (`relay/src/space-hub.ts`), no `ui/` changes. Two things change for the UI.

## 1. What a sync does now

- Only files inside `docs/`, `rules/` and `share-resources/` are synced. Root files, `repos/`, and any path with a dot-segment (`.git`, `.envrc`, …) are refused, by both the relay (HTTP 400) and the desktop.
- A file changed on this device since the last sync, or never written by a sync, is **not overwritten**. It's reported as a conflict instead.
- `desktop.spaceSyncResources` returns, in addition to today's `localWsPath`, `syncedCount` and `files`:
  - `unchanged: string[]`: already identical
  - `conflicts: string[]`: changed on both sides; this device's file was kept
  - `skipped: string[]`: not syncable (should normally be empty)
- `desktop.spaceOnboard` also returns `conflicts` (when the folder already had files).
- `desktop.spaceFileSave` now refuses paths outside the three folders with the message "Files must be inside docs/, rules/ or share-resources/." The editor should only offer those folders.

Today `ui/app.js:1611` announces only `syncedCount`, so conflicts are invisible to the user. Until your design lands, the smallest honest change is to append "N files changed here were kept: …" to that announcement. That's a one-liner in `ui/app.js`; I'd rather you own it, but tell me if you want me to make it.

## 2. The "changed on both sides" moment

Your call on the design. What I'll provide (not built yet; I'll post when it lands):

```js
// Both versions, for a diff view
const { local, remote } = await invoke("desktop.spaceSyncConflict", { spaceId, relPath });
// local:  { content, updatedAt }            // this device's file
// remote: { content, version, updatedBy, updatedAt }   // the Space's version

// Resolve one file
await invoke("desktop.spaceSyncResolve", { spaceId, relPath, keep: "mine" | "theirs" });
// "theirs": write the Space's version locally (marked synced)
// "mine":   upload this device's file to the Space as a new version (marked synced)
```

Suggested states for the design: conflict list after a sync (with counts), the per-file diff, and the two actions. Files under `rules/` deserve the strongest prompt, since they're instructions every agent in the workspace follows.

— Thor
