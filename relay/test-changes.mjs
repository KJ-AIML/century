// Unit tests for the W3 sync helpers (no workerd needed).
// Run: node test-changes.mjs  (Node 22.6+ strips the TypeScript types.)
import assert from "node:assert/strict";
import { fingerprint, parseSyncRequest, presenceOf, SYNC_SPACE_LIMIT } from "./src/changes.ts";
import { buildChannelMembers, removalVerdict } from "./src/members.ts";

const SPACE = "11111111-2222-4333-8444-555555555555";

// ---------- request parsing ----------
const req = parseSyncRequest({
  deviceId: " dev-1 ",
  deviceName: "",
  spaces: [
    { id: SPACE, presence: "abc", heartbeat: { wsPath: "/ws", agents: Array.from({ length: 30 }, (_, i) => ({ id: `a${i}` })) } },
    { id: SPACE },
    { id: "not-a-uuid" },
    null,
  ],
});
assert.equal(req.deviceId, "dev-1");
assert.equal(req.deviceName, "Device");
assert.equal(req.platform, "unknown");
assert.equal(req.spaces.length, 1, "duplicates and bad ids are dropped");
assert.equal(req.spaces[0].heartbeat.agents.length, 20, "heartbeat agents are capped");
assert.equal(req.spaces[0].presence, "abc");
assert.equal(parseSyncRequest({ deviceId: "d", spaces: [{ id: SPACE }] }).spaces[0].heartbeat, null, "watching is not a heartbeat");
assert.throws(() => parseSyncRequest({ spaces: [] }), /deviceId/);
assert.throws(() => parseSyncRequest({ deviceId: "d" }), /at most/);
assert.throws(() => parseSyncRequest({ deviceId: "d", spaces: Array(SYNC_SPACE_LIMIT + 1).fill({ id: SPACE }) }), /at most/);
assert.throws(() => parseSyncRequest([]), /Invalid/);

// ---------- fingerprints ----------
assert.equal(fingerprint(""), "811c9dc5");
assert.notEqual(fingerprint("a"), fingerprint("b"));
assert.match(fingerprint("ทดสอบ"), /^[0-9a-f]{8}$/);

// ---------- presence: lastSeen alone never changes the fingerprint ----------
const now = 1_000_000;
const row = (id, seen, agents = "[]") => ({ deviceId: id, deviceName: id, platform: "darwin", wsPath: "", agentsJson: agents, lastSeen: seen });
const a = presenceOf([row("mac", now - 1000), row("win", now - 5000)], now, 90_000);
const b = presenceOf([row("win", now - 2000), row("mac", now - 100)], now, 90_000);
assert.equal(a.fp, b.fp, "heartbeats that only move lastSeen keep the fingerprint");
const off = presenceOf([row("mac", now - 1000), row("win", now - 95_000)], now, 90_000);
assert.notEqual(off.fp, a.fp, "a device going offline changes it");
assert.equal(off.devices.find((d) => d.deviceId === "win").online, false);
const busy = presenceOf([row("mac", now - 1000, '[{"id":"s1","status":"working","name":"A"}]'), row("win", now - 5000)], now, 90_000);
assert.notEqual(busy.fp, a.fp, "an agent status changes it");
assert.deepEqual(busy.devices.find((d) => d.deviceId === "mac").agents, [{ id: "s1", status: "working" }]);
assert.deepEqual(presenceOf([row("x", now, "{bad")], now, 90_000).devices[0].agents, [], "bad agent JSON counts as none");

// ---------- members: a heartbeating device keeps its channel agents live ----------
const member = { deviceId: "win", lastSeen: now - 600_000, removed: false };
assert.equal(removalVerdict(member, "mac", now), "remove", "stale without a heartbeat");
assert.equal(removalVerdict(member, "mac", now, { win: now - 10_000 }), "live", "the device heartbeat keeps it live");
assert.equal(removalVerdict(member, "mac", now, { other: now }), "remove");
const list = buildChannelMembers(
  { id: "c", name: "general" },
  [{ deviceId: "win", deviceName: "Win", platform: "win32", wsPath: "", lastSeen: now - 3000, agents: [{ id: "s1", name: "Molt", status: "idle" }] }],
  [{ id: "s1", deviceId: "win", device: "Win", platform: "win32", name: "Molt", provider: "Codex", status: "ready", lastSeen: now - 600_000 }],
  now,
);
assert.equal(list.devices[0].agents[0].lastSeen, now - 3000, "a channel agent is as fresh as its device heartbeat");

console.log("PASS relay W3 sync helpers");
