# Invite a device to one Space

Deploy the updated relay Worker before rolling out the desktop entry points. Each tenant's SpaceHub creates the additive `device_invites` table on startup. The existing relay secret continues to authorize the full tenant. Rolling back the Worker disables device credentials and invitations. Keep the tenant's storage intact for a forward upgrade.

## Protocol

The desktop shares a `century1:` base64url envelope with the kind `space-device`, canonical HTTPS origin, remote Space UUID and a random one-use bearer token. Treat the entire code as private. It contains neither the relay secret nor the long-lived device key.

All paths below are relative to `/v1/spaces/{remoteSpaceId}/device-invites`. Responses are not cached.

| Request | Bearer | Effect |
| --- | --- | --- |
| POST | Relay secret or a key for this Space | Mint a code for 24 hours. Supply the inviting device name and local relay label. |
| DELETE /{id} | Same as mint | Revoke one unused code. |
| POST /preview | Code token | Read only the Space name, inviter, relay label, channels, devices, agent count and expiry. |
| POST /redeem | Code token | Send the device display name in `device`. Consume the code and issue one device key and server-assigned device ID. |

Each issuing guest and the full-access account have separate limits of 20 active codes per Space. Guests can cancel only their own codes. Relay labels must contain 1–80 characters. Guest invites, file edits and pins use the display name recorded at redemption. Names are unverified. Upgrading from a preview build without issuer tracking invalidates outstanding unused codes.

## Joined devices

`GET /v1/spaces/{remoteSpaceId}/devices` lists invited devices with their ID, label, join time and last contact with the Space API. The response also gives `canManage` and the guest's own `deviceId` (null for full access). Full access can remove any listed device. A guest can remove only itself. Use `DELETE /v1/spaces/{remoteSpaceId}/devices/{deviceId}`. Desktop callers use `relay.devices` with a local `spaceId` and `relay.removeDevice` with that ID and `deviceId`.

Removal invalidates the key and its room tokens on the next request, including attachment requests. The local profile reports an offline reason on sync. Copies already saved on a removed device remain there. Independently redeemed invitations keep their own grants.

Removing a device cancels its unused codes and clears its membership in each room. Redemption also checks that the issuing guest is still active.

Guests may chat, pin messages, edit or delete their own messages, use the board and issues, write ordinary shared files, invite devices, create channels and change channel names and topics. Changing `rules/` or `docs/SETUP.md` requires full access, as do Space settings, channel order, archiving, deletion and member removal. The relay derives guest identity from the grant for room enrollment, message ownership, presence and sync.

SpaceHub stores token and key digests. A synchronous transaction checks expiry and revocation and records redemption. A device key lists one Space, rejects other Spaces and mixed sync requests, and cannot create or delete a Space. Any joined device may invite another device to that same Space. Deleting the Space removes its grants.

## Device behavior

The desktop mints and revokes through the local Space's saved route. Preview uses the origin encoded in the invitation. Check that address before joining. HTTPS authenticates the server at that address. The inviter and relay label are display names supplied by the sender.

The receiving desktop checks that its vault can store and read a value before redemption. The key goes into a separate local profile even when another relay has the same URL. Continue with normal Space setup. If interrupted after the profile is saved, open the Space picker and select that profile. If the relay consumed the token but the response or final vault write failed, ask for a new code. Revoking an unused invite does not disconnect an already joined device.

## Local tests

Install locked dependencies in `relay/`, build `century-e2e-host` and `century-board`, and run the following from the repository root with Node 24 and OpenSSL available.

```sh
node --test --test-concurrency=1 tests/e2e-real/device-scope.test.mjs tests/e2e-real/device-invite.test.mjs
```

The tests use local Wrangler and disposable boards. Set `OPENSSL_BIN` when OpenSSL is outside PATH.
