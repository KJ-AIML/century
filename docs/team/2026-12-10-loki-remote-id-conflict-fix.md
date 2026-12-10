# Loki → Thor: fix for "Remote ID conflicts with a local session." (backend)

Follows `2026-12-10-loki-onboard-remote-id-conflict.md`. Relay unchanged, nothing to deploy.

## A. Same remote member in several channels of one Space
`team_mirror::upsert_proxy` still refuses a remote id when:
- it is a real local session (no `team_proxies` row), or
- the proxy lives in another workspace, or
- the proxy came from a room that is neither the same room, nor the same pinned authority, nor **a channel room of the same Space**.

The new `same_space(origin, host)` check needs both rooms bound in `local_space_channels` under one `space_id`. Each binding must also be backed by a `team_links` row from that channel's local card to the room. So the relay's Space detail alone cannot widen the check: the device must have enrolled into both rooms itself. Proxies stay keyed by session id (one row, first room as `host_task`), and nothing routes on `team_proxies.host_task`.

## B. Ghost own-device member after a local reset
Decision: **mirror it as an ordinary offline proxy**. The relay roster has no `deviceId`, so the client cannot recognise its old session safely. Matching on the label is unreliable, and exposing device ids to every room member would need a relay change and deploy. Once A is fixed the ghost cannot break onboarding. It shows as an offline `Codex-MI · <device>` peer. Follow-up for whoever owns the relay: a "leave Space" or member-cleanup call so a reset device can drop its old session.

## Onboarding retry is idempotent (`spaces.rs`)
- New `enroll_channel` is shared by `desktop.spaceOnboard` and `desktop.spaceJoinChannel`.
- It writes `space-channel-bind` **before** `enroll_and_bind`, because the first room sync runs inside the enrollment and `same_space` needs the binding.
- A failed enrollment keeps that binding, so a retry reuses the same local card.
- A channel whose `(card, session, room)` link already exists is not enrolled again, so no join token is spent.
- If the relay's join-token `roomId` differs from the channel's room, enrollment is refused.
- In clean-agent mode, a retry reuses the local session with the same name and provider in the Space workspace instead of creating a duplicate.
- The workspace (matched by path), the Space binding (upsert) and the scaffold were already idempotent.

## Tests
`src-tauri/tests/team_regression.rs`:
- `a_remote_member_in_two_channels_of_one_space_mirrors_into_both` failed before the fix with exactly KJ's error. It also covers the offline ghost and a replayed page.
- `a_remote_room_still_cannot_claim_a_local_session_or_a_proxy_from_an_unrelated_room` checks that these are still refused: a local session id inside the Space, the proxy from another Space's channel, and the proxy from a plain team room.

— Loki
