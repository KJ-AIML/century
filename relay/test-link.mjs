// The live link between devices: frame checks, then real sockets against a local relay.
// Run: node test-link.mjs  (--unit skips the relay)
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { LINK_FRAME_MAX, forwarded, linkList, parseLinkDevice, parseLinkFrame } from "./src/link.ts";

const q = (s) => new URLSearchParams(s);
const phone = parseLinkDevice(q("device=ph1&name=%20My%0Aphone&platform=android&watch=1"), 5);
assert.deepEqual(phone, { deviceId: "ph1", name: "My phone", platform: "android", serves: false, watch: true, since: 5 });
assert.throws(() => parseLinkDevice(q("device=a%20b"), 0), /device ID/);
assert.throws(() => parseLinkDevice(q(""), 0), /device ID/);
const call = parseLinkFrame(JSON.stringify({ t: "call", id: "c1", to: "mac", op: "agent.stop", params: { a: 1 }, from: "somebody", fromName: "x" }));
assert.deepEqual(JSON.parse(forwarded(call, phone)), { t: "call", id: "c1", op: "agent.stop", params: { a: 1 }, from: "ph1", fromName: "My phone" }, "the sender is the hub's, not the frame's");
for (const [bad, why] of [["{", /JSON/], ["[]", /Invalid frame/], ["null", /Invalid frame/], [{ t: "call", id: "c", to: "m", op: "Rm -rf" }, /action/], [{ t: "call", id: "", to: "m", op: "x" }, /call ID/],
  [{ t: "call", id: "c", to: "m", op: "x", params: [] }, /parameters/], [{ t: "nope", id: "c", to: "m" }, /Unknown/], [new ArrayBuffer(2), /text/]]) {
  assert.throws(() => parseLinkFrame(typeof bad === "object" && !(bad instanceof ArrayBuffer) ? JSON.stringify(bad) : bad), why);
}
assert.throws(() => parseLinkFrame(JSON.stringify({ t: "result", id: "c", to: "m", ok: true, result: "ก".repeat(LINK_FRAME_MAX / 3) })), /too large/, "counted in bytes");
assert.equal(parseLinkFrame(JSON.stringify({ t: "result", id: "c", to: "m", error: 5 })).error, "It did not work.");
assert.equal(linkList([phone]).includes("since"), false);
console.log("link: frame checks passed");
if (process.argv.includes("--unit")) process.exit(0);

const here = dirname(fileURLToPath(import.meta.url)), work = mkdtempSync(join(tmpdir(), "century-link-")), SECRET = "link-test-secret";
const port = await new Promise((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => done(p)); }); });
writeFileSync(join(work, "vars"), `RELAY_SECRET=${SECRET}\n`);
const dev = spawn(process.execPath, [join(here, "node_modules/wrangler/bin/wrangler.js"), "dev", "--port", String(port), "--ip", "127.0.0.1", "--persist-to", join(work, "state"), "--env-file", join(work, "vars"), "--show-interactive-dev-session=false"],
  { cwd: here, env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"], detached: process.platform !== "win32" });
let log = ""; for (const s of [dev.stdout, dev.stderr]) s.on("data", (d) => (log += d));
const stop = () => { try { process.platform === "win32" ? dev.kill() : process.kill(-dev.pid); } catch {} rmSync(work, { recursive: true, force: true, maxRetries: 5 }); };
/** Node's WebSocket takes headers as an option. */
const link = (query, secret = SECRET) => new Promise((done, fail) => {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/v1/link?${query}`, { headers: { authorization: `Bearer ${secret}` } }), seen = [];
  ws.onmessage = (e) => seen.push(e.data === "pong" ? "pong" : JSON.parse(e.data));
  ws.onclose = (e) => { ws.code = e.code; };
  ws.onopen = () => done({ ws, seen, send: (f) => ws.send(typeof f === "string" ? f : JSON.stringify(f)),
    async next(want) { for (let n = 0; n < 100; n++) { const i = seen.findIndex(want); if (i >= 0) return seen.splice(i, 1)[0]; await new Promise((r) => setTimeout(r, 30)); } throw new Error("Nothing came. Seen: " + JSON.stringify(seen)); } });
  ws.onerror = () => fail(new Error("refused"));
});
const status = (headers) => new Promise((done, fail) => { const r = http.get({ host: "127.0.0.1", port, path: "/v1/link?device=x", headers }, (res) => { res.resume(); done(res.statusCode); }); r.on("error", fail); r.on("upgrade", (res) => done(res.statusCode)); });
const up = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" };
try {
  for (let n = 0; ; n++) { try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break; } catch {} if (n > 240) throw new Error("wrangler did not start:\n" + log.slice(-1500)); await new Promise((r) => setTimeout(r, 250)); }
  assert.equal((await (await fetch(`http://127.0.0.1:${port}/health`)).json()).link, 1);
  assert.equal(await status(up), 403, "no secret");
  assert.equal(await status({ ...up, authorization: "Bearer wrong" }), 403, "a wrong secret");
  assert.equal(await status({ ...up, authorization: "Bearer cd1_" + "a".repeat(64) }), 403, "a guest's device key never links");
  assert.equal(await status({ authorization: `Bearer ${SECRET}` }), 426, "not a WebSocket");
  const mac = await link("device=mac&name=Mac&platform=macos&serves=1"), ph = await link("device=ph&name=Phone&platform=android");
  const list = await ph.next((f) => f.t === "devices" && f.devices.length === 2);
  assert.deepEqual(list.devices.map((d) => [d.deviceId, d.serves]), [["mac", true], ["ph", false]]);
  ph.send({ t: "call", id: "c1", to: "mac", op: "agent.list", from: "mac", params: { x: "ก" } });
  assert.deepEqual(await mac.next((f) => f.t === "call"), { t: "call", id: "c1", op: "agent.list", params: { x: "ก" }, from: "ph", fromName: "Phone" });
  mac.send({ t: "result", id: "c1", to: "ph", ok: true, result: [1] });
  assert.deepEqual((await ph.next((f) => f.t === "result")).result, [1]);
  ph.send({ t: "call", id: "c2", to: "win", op: "agent.list" });
  assert.equal((await ph.next((f) => f.t === "gone")).id, "c2", "a computer that is off says so at once");
  mac.send({ t: "call", id: "c3", to: "ph", op: "agent.list" });
  assert.equal((await mac.next((f) => f.t === "gone")).id, "c3", "a phone is never given orders");
  ph.send("{"); assert.match((await ph.next((f) => f.t === "bad")).error, /JSON/);
  ph.send("ping"); await ph.next((f) => f === "pong");
  const again = await link("device=mac&name=Mac&platform=macos&serves=1");
  for (let n = 0; !mac.ws.code && n < 60; n++) await new Promise((r) => setTimeout(r, 30));
  assert.equal(mac.ws.code, 4001, "a reconnect replaces the old link");
  ph.send({ t: "call", id: "c4", to: "mac", op: "agent.list" });
  assert.equal((await again.next((f) => f.t === "call")).id, "c4", "calls go to the new one");
  again.ws.close(); await ph.next((f) => f.t === "devices" && f.devices.length === 1);
  ph.ws.close();
  // A person's phone in a channel: it runs no agent, so it reads and writes as the person.
  const api = async (method, path, body, headers = {}) => {
    const raw = body instanceof Uint8Array;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { authorization: `Bearer ${SECRET}`, ...(raw ? {} : { "content-type": "application/json" }), ...headers }, body: raw ? body : body && JSON.stringify(body) });
    const type = res.headers.get("content-type") || "";
    return { status: res.status, body: type.includes("json") ? await res.json() : new Uint8Array(await res.arrayBuffer()) };
  };
  const made = (await api("POST", "/v1/spaces", { name: "Phone", createdBy: "Mac" })).body;
  const chat = made.channels.find((c) => c.kind === "chat"), at = `/v1/spaces/${made.space.id}/channels/${chat.id}`;
  const deviceId = crypto.randomUUID(), say = (body, more = {}) => ({ id: crypto.randomUUID(), kind: "note", body, deviceId, device: "Pixel", ...more });
  const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), (c) => c.charCodeAt(0));
  const file = await api("POST", `${at}/files`, png, { "content-type": "image/png", "x-file-name": "shot.png" });
  assert.equal(file.status, 200, JSON.stringify(file.body));
  const { sha256: _, ...picture } = file.body;
  const first = say("สวัสดีจากมือถือ", { attachments: [picture] });
  const sent = await api("POST", `${at}/posts`, first);
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual([sent.body.message.author, sent.body.message.sessionId, sent.body.message.seq], ["You · Pixel", null, 1]);
  assert.equal((await api("POST", `${at}/posts`, first)).body.message.seq, 1, "sent twice is one post");
  assert.equal((await api("POST", `${at}/posts`, { ...first, body: "other" })).status, 400);
  assert.deepEqual((await api("GET", `${at}/files/${picture.id}`)).body, png);
  for (let i = 2; i <= 7; i++) await api("POST", `${at}/posts`, say(`post ${i}`));
  const seqs = async (q) => { const r = (await api("GET", `${at}/posts${q}`)).body; return [r.messages.map((m) => m.seq), r.more, r.seq]; };
  assert.deepEqual(await seqs("?limit=3"), [[5, 6, 7], true, 7], "the newest first page, oldest first");
  assert.deepEqual(await seqs("?before=5&limit=3"), [[2, 3, 4], true, 7]);
  assert.deepEqual(await seqs("?before=2"), [[1], false, 7]);
  assert.deepEqual(await seqs("?after=4&limit=2"), [[5, 6], true, 7]);
  assert.deepEqual(await seqs("?after=7"), [[], false, 7]);
  assert.equal((await api("GET", `${at}/posts?after=x`)).status, 400);
  for (const [bad, code] of [[{ sessionId: crypto.randomUUID() }, 400], [{ device: "a\nb" }, 400], [{ deviceId: "x" }, 400], [{ body: " " }, 400], [{ kind: "loud" }, 400], [{ recipientId: crypto.randomUUID() }, 409]]) {
    assert.equal((await api("POST", `${at}/posts`, say("x", bad))).status, code, JSON.stringify(bad));
  }
  assert.equal((await api("GET", `${at}/posts`, undefined, { authorization: "Bearer cd1_" + "a".repeat(64) })).status, 403);
  // Its own post can be changed from the same device only.
  assert.equal((await api("PATCH", `${at}/messages/${first.id}`, { body: "แก้แล้ว", deviceId })).status, 200);
  assert.equal((await api("PATCH", `${at}/messages/${first.id}`, { body: "no", deviceId: crypto.randomUUID() })).status, 403);
  await api("DELETE", at, { confirm: chat.name });
  assert.notEqual((await api("GET", `${at}/posts`)).status, 200, "a deleted channel is closed");
  console.log("link: live relay checks passed");
} finally { stop(); }
process.exit(0);
