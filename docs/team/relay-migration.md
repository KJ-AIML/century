# Upgrading a single-relay board

Century upgrades a local database when it first opens a board written by schema versions 1–4. Close other copies of Century and detached clients first. If SQLite cannot get exclusive access, close the other clients and reopen the board. The upgrade does not contact a relay.

## What the upgrade keeps

The database directory gets a private, verified snapshot named `century-before-relays-<uuid>.sqlite`. It contains the old credentials. Keep it in the private application data directory. Never attach it to a support ticket. Workspace files and invite files stay in place.

Version 5 blocks older clients. The upgrade records a stable profile ID and puts legacy bindings on hold in the same transaction. It then stores the singleton credential under that ID in the OS vault and reads it back before clearing the old row. A crash before the second commit leaves the same ID available for retry. A locked vault keeps the original credential offline. Retrying reuses the staged ID.

A Space keeps its local ID. The importer checks the enrolled authority, local invitation, room and saved relay origin. LAN links with their own pinned certificate stay separate. A mismatched or missing invite leaves the binding offline. Century never tries another server to find a match.

## Desktop operations

- `relay.migrationStatus` returns the migration state and held Spaces. Each row includes the local ID, name, channel and agent counts, and either `needs_confirm` with `candidateRelayIds` or `attention` with `locked_vault`, `missing_config` or `conflicting_invite`.
- `relay.confirmSpace` takes `spaceId` and `relayId` after an explicit selection. It checks the local evidence again and refuses conflicting or already bound Spaces. Leave unconfirmed Spaces offline by omitting them.
- `relay.migrationRetry` retries the vault and local evidence checks. Unlock the OS vault or restore the original invitation first. Add a missing relay in Settings, then confirm a matching candidate. Neither retry nor confirmation probes an origin.

## Recovery

If verification fails, stop all writers and keep the current database, WAL, shared-memory file, workspace directories and vault entries together. Resolve the error and retry with an updated client. Restore a verified pre-upgrade snapshot offline only if no new work has been written. Preserve the upgraded database separately. Never combine profiles into a singleton or lower the schema version to bypass the client check.

## Test the upgrade locally

From the repository root with Node 22.13 or newer, rebuild the test host before running the fixtures.

```sh
cargo build --locked --manifest-path src-tauri/Cargo.toml --bin century-e2e-host
node --test tests/e2e-real/relay-migration.test.mjs
```

The suite constructs disposable boards with v4 relay tables and checks the backup, matching room, missing configuration, changed origin and locked-vault recovery through desktop operations. The headless E2E host keeps credentials in memory for its process lifetime. Restarting it clears those credentials. Native keyring persistence needs a separate platform check.
