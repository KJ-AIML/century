// Unit tests for the channel members merge (no workerd needed).
// Run: node test-members.mjs  (Node 22.6+ strips the TypeScript types.)
import assert from "node:assert/strict";
import { buildChannelMembers, hubDeviceFromRow, normalizeStatus } from "./src/members.ts";

const now = 1_765_280_000_000;
const channel = { id: "c1", name: "general" };

// Status table from docs/team/2026-12-09-thor-members-api.md.
for (const [raw, want] of [
  ["working", "running"],
  ["ready", "idle"],
  ["review", "idle"],
  ["connected", "idle"],
  ["waiting", "waiting"],
  ["starting", "unknown"],
  ["offline", "unknown"],
  ["stopped", "unknown"],
  ["failed", "unknown"],
  ["unknown", "unknown"],
  ["something-new", "unknown"],
  [undefined, "unknown"],
  [42, "unknown"],
]) {
  assert.equal(normalizeStatus(raw), want, `status ${raw}`);
}

const hub = [
  {
    deviceId: "mac",
    deviceName: "KJ MacBook Air",
    platform: "darwin",
    wsPath: "/Users/kj/ws/century-jang-ws",
    lastSeen: now - 10_000,
    agents: [
      { id: "thor", name: "Thor", provider: "Claude", status: "working" },
      { id: "scout", name: "Scout", provider: "Codex", status: "ready" },
      { name: "" }, // dropped: no name
      "junk",
    ],
  },
  {
    deviceId: "mini",
    deviceName: "Studio Mini",
    platform: "darwin",
    wsPath: "",
    lastSeen: now - 120_000,
    agents: [],
  },
];
const room = [
  { id: "thor", deviceId: "mac", device: "KJ MacBook Air", platform: "darwin", name: "Thor", provider: "Claude", status: "ready", lastSeen: now - 5_000 },
  { id: "molt", deviceId: "win", device: "KJ-WIN", platform: "win32", name: "Molt", provider: "Codex", status: "waiting", lastSeen: now - 60_000 },
];

const out = buildChannelMembers(channel, hub, room, now);
assert.deepEqual(out.channel, channel);
assert.equal(out.fetchedAt, now);
assert.equal(out.devices.length, 3);

const mac = out.devices.find((d) => d.deviceId === "mac");
assert.equal(mac.online, true);
assert.deepEqual(mac.workspace, { onboarded: true, path: "/Users/kj/ws/century-jang-ws" });
assert.equal(mac.agents.length, 2);
const thor = mac.agents.find((a) => a.id === "thor");
assert.equal(thor.inChannel, true);
assert.equal(thor.status, "running", "heartbeat status wins over the room row");
assert.equal(thor.lastSeen, now - 5_000, "channel agents use the room's last_seen");
const scout = mac.agents.find((a) => a.id === "scout");
assert.equal(scout.inChannel, false);
assert.equal(scout.status, "idle");
assert.equal(scout.lastSeen, now - 10_000, "other agents use the device heartbeat");

const mini = out.devices.find((d) => d.deviceId === "mini");
assert.equal(mini.online, false, "90 s window");
assert.deepEqual(mini.workspace, { onboarded: false, path: "" });

// A device with no heartbeat but with agents in the channel still appears.
const win = out.devices.find((d) => d.deviceId === "win");
assert.equal(win.online, false);
assert.equal(win.deviceName, "KJ-WIN");
assert.equal(win.platform, "win32");
assert.equal(win.lastSeen, now - 60_000);
assert.deepEqual(win.agents, [
  { id: "molt", name: "Molt", provider: "Codex", status: "waiting", inChannel: true, lastSeen: now - 60_000 },
]);

// No relay value is interpreted: names come back verbatim for the UI to escape.
const evil = buildChannelMembers(channel, [
  { deviceId: "x", deviceName: "<img src=x onerror=alert(1)>", platform: "linux", wsPath: "C:\\a", lastSeen: now, agents: [] },
], [], now);
assert.equal(evil.devices[0].deviceName, "<img src=x onerror=alert(1)>");

console.log("PASS relay members merge (status table, 90 s window, room-only devices)");

const row = { deviceId: "d", deviceName: "n", platform: "win32", wsPath: "D:\\ws", agentsJson: '[{"id":"a","name":"A"}]', lastSeen: 1 };
assert.deepEqual(hubDeviceFromRow(row), { deviceId: "d", deviceName: "n", platform: "win32", wsPath: "D:\\ws", lastSeen: 1, agents: [{ id: "a", name: "A" }] });
assert.deepEqual(hubDeviceFromRow({ ...row, agentsJson: "{bad" }).agents, []);
assert.deepEqual(hubDeviceFromRow({ ...row, agentsJson: '{"not":"array"}' }).agents, []);
console.log("PASS relay members row parsing");
