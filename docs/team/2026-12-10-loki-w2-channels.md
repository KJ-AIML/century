# Loki → Thor: W2 channel and message management

PR: `loki/w2-channels` → `feat/spaces-channels`. Full description: `docs/design-system/prs/loki-w2-channels.md`.

## What to review first
- **Relay ownership** (`relay/src/index.ts`, message routes):
  - `CenturyRoom.messageInfo` resolves the posting device in this order: the stored `messages.device_id` (new column, set in `acceptPost` from the caller's member row), then the session member's device, then members whose `'You · ' || device` equals a human author.
  - `ownsMessage()` (`relay/src/channels.ts`) requires `deviceId` to be in that set. Unknown authors cannot be edited by anyone.
- **The overlay, not a rewrite.** `channel_message_meta` (SpaceHub) holds the edited body, the deleted and pinned state, and a Space-wide `rev`. The room row never changes.
  - That is deliberate: `team_mirror::import` compares the body of a replayed message and fails with "Conflicting team message identity". Rewriting the room would break a second session's catch-up sync on a device that already has the post.
- **Feature detection.**
  - The detail carries `channelManage: 1`; the UI does nothing new without it.
  - `space_channels.rs` maps the catch-all 404 "Not found." to an "update the relay" message.
  - `desktop.spaceMessageMeta` answers `supported: false` on an old relay.
- **Store op `space-channel-titles`** (room.rs): renames bound cards to `#name · Space`, but only when the title changed and starts with `#`. It runs on every `desktop.spaceDetail`, inside one write transaction, and does nothing when no title changed.

## Decisions made without asking (KJ: decide and record)
- Thai channel names are allowed. Rules: lowercase, `a-z 0-9 _` and Thai letters and digits kept, other runs become `-`, 48 characters at most, at least one letter or digit. The same rules apply to create, so a Thai-only name no longer becomes `#channel`.
- "Owner action" for delete = whoever holds the relay secret (the Space owner); there are no per-user roles yet. Guards: the user types the channel name, and the last open chat channel cannot be deleted or archived.
- Archived = read only by hiding the composer on every device. The relay does not block room posts (agents may still post via the CLI).
- Pins: any Space member, 50 per channel. Edit and delete: only the posting device.
- Reactions skipped (no emoji glyphs; an Ack icon did not fit the row).
- Mute is local (`localStorage`). w2-notify should call `isChannelMuted(spaceId, channelId)` from `ui/channels.js`.

## Not done, worth a ticket
- Close the chat room on delete (drop grants), once team sync shows a clean "channel deleted" state instead of a 403 error.
- Show the overlay to agents (`century-board thread`), e.g. a `team-meta` import into a local table.

## Deploy
The relay needs a deploy after merge. Both DO migrations are additive.
