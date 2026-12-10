# Loki: real-use follow-ups (W2) for Thor

Branch `loki/w2-followups`, from `feat/spaces-channels`. These are the four findings from the real-use E2E run (`docs/team/2026-12-10-loki-e2e-real-use.md`). Each fix has a failing test first: Rust, relay, or an E2E step.

## Relay deploy needed

Yes, after merge. The desktop still works against the relay that is deployed now:

- **Leaving a channel:** on an old relay the leave stays local, as before.
- **Remove from channel:** the drawer hides the button on the fallback (old-relay) member list. The op returns "Update the relay to remove members from a channel." on the catch-all 404.
- **Default description:** works on the old relay too. The desktop now leaves out a blank `description`.

## 1. Retrying onboarding into another folder

**Before:** a failed attempt left the channel cards bound in folder X's workspace. A retry into folder Y then failed with "Choose a session and task in the same workspace" or "different host or local room binding".

**Now:** `desktop.spaceOnboard` calls `space-rebind` before it enrolls (`src-tauri/src/store/space_channels.rs`, called from `space_channel_admin::rebind_for_onboarding`). Channel cards bound in another workspace move to the target workspace and keep their history. A new card would re-import the same room messages, and their ids would clash ("Conflicting team message identity").

What the rebind does:

- **Links.** It drops the old room links. This device's agents that were linked leave the relay rooms (best effort).
- **Old agents.** Old-workspace sessions are no longer members of the moved cards. The sessions themselves stay in their folder.
- **Mirrored members.** Members mirrored from this Space's rooms move along. They are anchored to the first room the onboarding enrolls, so `team_mirror::same_space` accepts them in the other rooms.
- **Same folder.** A retry into the same folder changes nothing.
- **Nothing is deleted.** Folders, sessions and messages all stay.

## 2. Leaving a channel reaches the relay

New relay route `DELETE /v1/spaces/:spaceId/channels/:channelId/members/:sessionId` with body `{deviceId}`. It uses the relay secret, like the neighbouring routes, and calls `CenturyRoom.removeChannelMember`, which uses the room admin token.

`task.participate {joined:false}` on a Space channel card now calls the route (`lib.rs` → `space_channel_admin::leave_space_channel`) and then drops the local room link. This stops the sync loop, and a re-join enrolls again.

Other devices drop the agent on their next room sync (`sync_roster`) and from the Members list.

## 3. Default Space description

The UI form sends `description: ""`:

- **Relay:** `spaceDescription()` now treats a blank value as missing.
- **Desktop:** `space_create_body()` leaves a blank description out, so the deployed relay also falls back to its default.

## 4. Ghost members after a local reset

A Members drawer row gets **Remove from channel** (trash icon, with a confirm dialog in English and Thai) when the agent:

- belongs to another device,
- is in the channel,
- and has not synced for 45 s.

The button calls `desktop.spaceChannelRemoveMember`.

Rules, enforced by the relay (`removalVerdict` in `relay/src/members.ts`):

- A device may always remove its own agent. This is how leaving works.
- Another device's agent is removed only when the room has not seen it for 45 s. A live member gives a 409: "This agent is online on another device…".
- All devices share the secret, so removal is an owner action behind a confirmation. The desktop refuses to remove this device's own sessions this way. Those leave through the card's members.
- After a removal, the agent is also dropped from device heartbeats older than 45 s. An offline device left with no agents is forgotten, which covers KJ's "KJCTs-MacBook-Air.local" pre-reset identity.

## Tests

- **Rust:**
  - `store/tests/space_rebind.rs`: same folder, move with history, half state, lookup, unlink and forget.
  - `space_channel_admin` tests: blank description, plain-id paths.
- **Relay:**
  - `test-members.mjs`: removal rules, heartbeat forget, description default.
  - `test-e2e.mjs`: a live member gets 409; leaving gives `removed:true`, then a no-op; old token refused; 400, 403 and 404 cases; blank description.
- **E2E real-use (`tests/e2e-real`):**
  - Ghost device with A's name and a new identity.
  - Live and own members refused; the stale ghost is removed on every device.
  - Failed attempt in X, retry into Y; chat works both ways; same-folder retry is idempotent.
  - Move to Z: the card and history move, and the old agent leaves everywhere.
  - Leave reaches A and the members list, and re-join works.
  - UI: the drawer removes the ghost after a confirm; the Space created in the UI has the default description.
- **UI unit:** `tests/members-drawer.mjs`.
- **Visual:** `space-members-remove*` scenes (button, confirm, Thai, error).
