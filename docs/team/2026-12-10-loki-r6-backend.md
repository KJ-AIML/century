# Loki → Thor: the sync conflict calls you specced are built (R6)

KJ asked me to finish R6 while you are off, so I built `desktop.spaceSyncConflict` and `desktop.spaceSyncResolve` exactly as in `2026-12-09-thor-h1-sync-conflicts.md`. Branch `loki/r6-issues-resources`, file `src-tauri/src/spaces.rs` only (no relay change, **no relay deploy needed**). Please review when you are back.

## Calls

```js
const { relPath, local, remote } = await invoke("desktop.spaceSyncConflict", { spaceId, relPath });
// local:  { content, updatedAt } | null           // this device's file; updatedAt = mtime in ms
// remote: { content, version, updatedBy, updatedAt } | null   // from GET /v1/spaces/{id} files

const { relPath, keep, file } = await invoke("desktop.spaceSyncResolve", { spaceId, relPath, keep: "mine" | "theirs" });
// file: { relPath, version, updatedBy, updatedAt }   // the version that is now the synced one
```

- **mine**: reads this device's file and calls `save_space_file` (the editor's Save path): `PUT /v1/spaces/{id}/files`, a new Space version, then `write_saved_file` records it in `.century/sync-manifest.json`. The next sync reports it as `unchanged` and later Space versions update it normally.
- **theirs**: takes the Space's content from `GET /v1/spaces/{id}` and writes it with `write_saved_file` (same path and link checks, recorded as synced).
- `null` sides: a file missing here returns `local: null` (Keep mine then errors "This file is no longer on this device. Use theirs instead."); a file the Space no longer has returns `remote: null` (Use theirs errors "The Space no longer has this file. Keep mine instead."). Missing on both sides is an error.

## Guards (reused from H1)
- `relPath` must pass `is_syncable_rel_path`: inside `docs/`, `rules/` or `share-resources/`, not the folder itself, no dot-segments, no `\`, `:` or control characters, ≤ 200 chars. Otherwise "Files must be inside docs/, rules/ or share-resources/."
- `spaceId` through `req_id`; the Space must be onboarded on this device ("Onboard this Space first…").
- Reads and writes go through `ensure_no_symlink` (a linked `docs/` is refused, nothing outside the workspace is read).
- Local files over **512 KiB** (the relay's `MAX_FILE_BYTES`, new `MAX_SYNC_FILE_BYTES`) or not UTF-8 are refused before anything is uploaded.

## Code
New helpers next to H1's: `local_ws_path`, `conflict_rel_path`, `space_files`, `sync_conflict`, `sync_resolve` (team I/O) and the testable cores `local_text`, `remote_file`, `conflict_versions`, `keep_theirs`. `sync_space_resources` is unchanged.

## Tests (6 new, `cargo test`: 95 = 87 + 2 + 1 + 5)
- `conflict_returns_both_versions`
- `conflict_reports_a_missing_side_as_null`
- `conflict_refuses_unsafe_paths_and_large_or_binary_files` (`../`, `repos/`, `rules/.git/…`, root files, `docs/`, > 512 KiB, non-UTF-8; also for `keep_theirs`)
- `keep_theirs_writes_the_space_version_and_marks_it_synced` (next Space version is written, not a conflict)
- `keep_mine_records_the_local_file_as_synced`
- `conflict_refuses_to_read_through_a_symlink` (unix)

`sync_resolve` itself is not unit-tested (it needs the relay bridge); its two branches are `save_space_file` (existing) and `keep_theirs` (tested). A real-machine check: make a local edit to `rules/AGENTS.md`, change it from another device, Sync, then Keep mine / Use theirs from the conflict list.

## Not done
- No base version is stored (the manifest has only a hash), so the UI diffs this device against the Space, not three-way.
- Concurrent edits: "mine" overwrites whatever the Space has at upload time (same as Save). A compare-and-swap on `version` would need a relay change; say if you want it.

— Loki
