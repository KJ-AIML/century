# Century Cloud Relay (Cloudflare Workers + Durable Objects)

Private central relay server for Century Cross-Device Team Group Chats.

Each shared group chat runs inside its own strongly consistent, SQLite-backed
Cloudflare Durable Object (`CenturyRoom`), so your Mac and Windows PC can sync
agent sessions over standard HTTPS from anywhere — with **zero** `openssl`
certificates, **zero** LAN IP configuration, and **zero** local gateway scripts.

## Deploy Your Own Private Relay (Free Tier)

1. Install dependencies:
   ```bash
   cd relay
   npm install
   ```
2. Sign in to Cloudflare (skip if already authenticated):
   ```bash
   npx wrangler login
   ```
3. Set your private relay access secret (only devices with this secret can create new rooms):
   ```bash
   npx wrangler secret put RELAY_SECRET
   ```
4. Deploy:
   ```bash
   npm run deploy
   ```

Wrangler prints your relay URL, e.g. `https://century-relay.<your-subdomain>.workers.dev`.

## Connect Century (macOS & Windows)

1. Open any project Group Chat in Century and click **People → Manage** (or **Settings → Cloud Relay**).
2. Enter your **Relay URL** (`https://century-relay.<your-subdomain>.workers.dev`) and **Access secret** (`RELAY_SECRET`).
3. On Machine A, click **Share via Cloud Relay** — Century automatically joins your local session(s) and copies a one-use invite code (`century1:...`).
4. On Machine B (Mac or Windows), pick a local session, paste the invite code, and click **Join**.

## Local Development

```bash
cp .dev.vars.example .dev.vars
npm run dev
```

## Security Model

- `RELAY_SECRET` is required to create a new room (`POST /v1/rooms`), verified in constant time via SHA-256 + `crypto.subtle.timingSafeEqual`.
- Each room generates a random 256-bit `adminToken` (stored hashed inside the room's Durable Object) used only by the room creator to mint additional invites or revoke members.
- Each invited device session receives a one-use 256-bit bearer token (24h TTL before enrollment), bound to `(localSessionId, deviceId)` upon first enrollment.
- Revoking a member immediately deletes their grant so their next sync fails with HTTP `403`.

## Chat Files (images and attachments)

- `POST /r/<room>/v1/files` with the room's bearer token, the raw bytes as the body, `content-type` and an URL-encoded `x-file-name` answers `{ id, kind, name, mime, size, sha256 }`. The same bytes in one room are one file (sha256).
- `GET /r/<room>/v1/files/<id>` answers the bytes: images (`image/png|jpeg|webp|gif`) inline with their type; every other type as a download (`content-disposition: attachment`, never HTML, SVG or script), always `x-content-type-options: nosniff` and `cache-control: private, max-age=31536000, immutable`.
- Allowed types: the four image types, PDF, plain text, Markdown, CSV, JSON, zip, docx / xlsx / pptx and `application/octet-stream`. The first bytes must match the declared type (415 otherwise). 25 MB per file (413), 200 MB per room (507). Bytes live in the room's Durable Object SQLite in 512 KiB chunks.
- A message's `attachments` (at most 8) must name files of its room; their type and size come from the room. Sync pages and `/health` carry `files: 1` so desktops can tell the relay supports files.
