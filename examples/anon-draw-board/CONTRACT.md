# AnonDraw — Integration Contract v1

The single source of truth for `server.js` (Codex) and `public/*` (Agy). Owner: Claude.
If this file and an implementation disagree, the file is right. Propose changes on the board before you code them.

## 0. Runtime & Ownership
- Node.js 20+. Built-in modules only: `node:http`, `node:fs`, `node:path`, `node:crypto`. No `npm install`, no frameworks, no CDN scripts.
- Start: `node server.js`. Port: `process.env.PORT || 3456`. Logs `AnonDraw listening on http://localhost:<port>`.
- Files: `server.js` (Codex) · `public/index.html`, `public/styles.css`, `public/app.js` (Agy) · `CONTRACT.md` and QA (Claude).
- State lives in memory only. It is lost when the server restarts.

## 1. Shared Types
```
Room    = "lobby" | "sketch" | "night-owl"        // fixed list; any other room -> 404
Nick    = string, trimmed, max 24 chars; empty/missing -> "anon"
Color   = /^#[0-9a-fA-F]{6}$/                     // invalid -> 400
Point   = { x: number, y: number }                // NORMALIZED 0..1 (server clamps into range)
Message = { id, room, nick, color, text, ts }
Stroke  = { id, room, nick, color, size, tool, points: Point[], ts }
id      = crypto.randomUUID()   ts = Date.now() (ms epoch)   online = integer count of open SSE clients in the room
```
Validation (on failure → 400):
- `text`: string, trimmed, 1–500 chars.
- `size`: finite number, 1–40.
- `tool`: `"pen"` or `"eraser"`.
- `points`: array, 1–2000 items, each with finite numeric `x` and `y`.

Retention per room: last **100** messages, last **2000** strokes (oldest dropped first). All arrays are oldest → newest.

## 2. HTTP Rules
- JSON responses use `Content-Type: application/json; charset=utf-8`.
- POST bodies must be JSON. The server accepts them up to 256 KB. Over the limit → 413. Bad JSON → 400.
- Every error looks like this: `{ "ok": false, "error": "<human-readable reason>" }`. Codes: 400 invalid, 404 unknown room/route/file, 405 wrong method, 413 too large, 500 internal.
- Room comes from the `?room=` query string on GET requests and from the body `room` field on POST requests.

## 3. Endpoints
| Method & Path | Input | Success |
|---|---|---|
| `GET /api/rooms` | — | 200 `{ rooms: ["lobby","sketch","night-owl"] }` |
| `GET /api/state?room=R` | query | 200 `{ room, online, messages: Message[], strokes: Stroke[] }` |
| `GET /events?room=R&nick=N` | query | SSE stream (§4) |
| `POST /api/chat` | `{ room, nick, color, text }` | 201 `{ ok: true, message: Message }` + broadcasts `chat` |
| `POST /api/draw` | `{ room, nick, color, size, tool, points }` | 201 `{ ok: true, stroke: Stroke }` + broadcasts `stroke` |
| `POST /api/undo` | `{ room, nick? }` | 200 `{ ok: true, strokeId }` + broadcasts `undo` |
| `POST /api/clear` | `{ room, nick }` | 200 `{ ok: true }` + broadcasts `clear` |

- **undo**: when `nick` is a non-empty string, the server removes the newest stroke whose `stroke.nick === normalize(nick)`. When `nick` is omitted or empty, it removes the newest stroke in the room. If nothing matches → 404 `{ ok:false, error:"nothing to undo" }`.
- **clear**: the server empties the room's `strokes` array and leaves messages alone. The `by` value in the event is `normalize(nick)`.
- Broadcasts go to **every** SSE client in the room, including the sender.

## 4. SSE `/events`
- Headers: `Content-Type: text/event-stream`, `Cache-Control: no-cache`, `Connection: keep-alive`. Status 200.
- Each frame is `event: <name>\ndata: <single-line JSON>\n\n`. Every 15 s the server sends a heartbeat comment, `: ping\n\n`.
- On connect, the server sends `init` to the new client only. Then it broadcasts `presence` to the whole room. On disconnect (`req.on("close")`), it removes the client and broadcasts `presence` again.

| event | data |
|---|---|
| `init` | `{ room, clientId, nick, online, messages, strokes }` |
| `presence` | `{ room, online }` |
| `chat` | `Message` |
| `stroke` | `Stroke` |
| `undo` | `{ room, strokeId }` |
| `clear` | `{ room, by }` |

## 5. Static Files
- `GET /` → `public/index.html`. Any other GET path is resolved inside `./public/`. If the resolved path escapes `public/` (traversal), the server returns 404.
- MIME types: `.html` text/html, `.css` text/css, `.js` text/javascript, `.json` application/json, `.svg` image/svg+xml, `.png` image/png, `.ico` image/x-icon. All text types add `; charset=utf-8`.

## 6. Frontend Rules (Agy)
- Use `fetch` with header `Content-Type: application/json` for every POST, and `new EventSource("/events?room=R&nick=N")` for the stream. Encode parameters with `encodeURIComponent`.
- The client generates the nick on first visit (for example `anon-` plus 4 random hex characters) and keeps it, along with the color, in `localStorage`. The user can edit both.
- Room switch: close the old EventSource and open a new one. **`init` always replaces local state entirely**; this also covers automatic reconnects.
- Canvas coordinates: send `x = px / canvas.clientWidth` and `y = py / canvas.clientHeight`. To render, multiply by the current canvas size. Line width is `size * canvas.clientWidth / 1000`. Use `lineCap = lineJoin = "round"`.
- Eraser: draw with `globalCompositeOperation = "destination-out"`, then restore `"source-over"`.
- Send **one POST `/api/draw` per finished stroke** (on pointerup). Split strokes with more than 2000 points into chunks. Draw a local preview while the pointer is dragging. When the `stroke` event arrives, append it to the stroke list (dedupe by `id`) and draw it.
- `undo`: remove the stroke by id, then redraw everything. `clear`: empty the list, then redraw. Redraw everything on window resize too.
- Render chat `text` with `textContent` only, never `innerHTML`. Show `online` from `presence`/`init`.
- Use only the endpoints in §3. Mock data and extra routes are not allowed.

## 7. Backend Rules (Codex)
- Room state is `Map<room, { clients: Set<res>, messages: [], strokes: [] }>`, pre-seeded with the 3 rooms.
- Clean up a client on `close`, and guard every write so one dead socket cannot crash the server. Never call `process.exit` on a request error.
- When the server receives a method it does not support on a known path, it returns 405.

## 8. QA Acceptance (Claude runs these against a spawned `node server.js`)
1. `GET /api/rooms` returns exactly the 3 rooms. `GET /api/state?room=nope` returns 404.
2. Opening an SSE client gets `init` first. A second client makes both receive `presence` with `online: 2`.
3. A valid `POST /api/chat` returns 201 and both SSE clients get `chat`. Empty text returns 400. A bad color returns 400.
4. A valid `POST /api/draw` returns 201 and broadcasts `stroke`. A bad tool, size 0, or empty points returns 400.
5. `POST /api/undo` broadcasts `undo` with the newest strokeId, and `/api/state` no longer contains that stroke. Calling it on an empty room returns 404.
6. `POST /api/clear` broadcasts `clear` and `/api/state` shows `strokes: []`.
7. `GET /` serves HTML. `GET /../server.js` does not leak the source file. Disconnecting a client broadcasts `presence` with the lower count.
