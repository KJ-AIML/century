// Unit tests for the channel members merge (no workerd needed).
// Run: node test-members.mjs  (Node 22.6+ strips the TypeScript types.)
import assert from "node:assert/strict";
import {
  buildChannelMembers, hubDeviceFromRow, normalizeStatus, removalVerdict, forgetHeartbeatAgent,
  MEMBER_LIVE_WINDOW_MS, spaceDescription, DEFAULT_SPACE_DESCRIPTION,
} from "./src/members.ts";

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

// Channel member removal (leave + forget a stale member): who may remove whom.
const member = (deviceId, ageMs, removed = false) => ({ deviceId, lastSeen: now - ageMs, removed });
assert.equal(MEMBER_LIVE_WINDOW_MS, 45_000, "same window as the room roster's online flag");
assert.equal(removalVerdict(null, "me", now), "absent");
assert.equal(removalVerdict(member("other", 10 * 60_000, true), "me", now), "absent", "already removed: idempotent");
assert.equal(removalVerdict(member("me", 1_000), "me", now), "remove", "a device may always take its own agent out (leave)");
assert.equal(removalVerdict(member("other", 1_000), "me", now), "live", "a live agent of another device is never removed");
assert.equal(removalVerdict(member("other", 44_000), "me", now), "live");
assert.equal(removalVerdict(member("other", 46_000), "me", now), "remove", "a stale member can be forgotten");
assert.equal(removalVerdict(member("other", 86_400_000), "", now), "remove");
assert.equal(removalVerdict(member("other", 1_000), "", now), "live", "no device id never counts as the owner");

// Forgetting a member also drops it from *offline* device heartbeats (a device sends a fresh
// list when it comes back), and an offline device left with no agents is forgotten.
assert.deepEqual(forgetHeartbeatAgent('[{"id":"a","name":"A"},{"id":"b","name":"B"}]', "a"), { agents: [{ id: "b", name: "B" }], changed: true });
assert.deepEqual(forgetHeartbeatAgent('[{"id":"a","name":"A"}]', "a"), { agents: [], changed: true });
assert.deepEqual(forgetHeartbeatAgent('[{"id":"b","name":"B"}]', "a"), { agents: [{ id: "b", name: "B" }], changed: false });
assert.deepEqual(forgetHeartbeatAgent("{bad", "a"), { agents: [], changed: false });
console.log("PASS relay member removal rules");

// Space description: an empty one gets the default (the UI form sends "").
assert.equal(spaceDescription(""), DEFAULT_SPACE_DESCRIPTION);
assert.equal(spaceDescription("   "), DEFAULT_SPACE_DESCRIPTION);
assert.equal(spaceDescription(undefined), DEFAULT_SPACE_DESCRIPTION);
assert.equal(spaceDescription(42), DEFAULT_SPACE_DESCRIPTION);
assert.equal(spaceDescription("  Cross-OS Space "), "Cross-OS Space");
assert.equal(spaceDescription("x".repeat(400)).length, 320);
console.log("PASS relay Space description default");

// Agent profiles (2026-12-11): a device shares role, a persona summary and instructions (unless
// private) in its heartbeat; the members route passes them through, clipped, and says so.
{
  const { agentProfile, clipHeartbeatAgents, PROFILE_LIMITS } = await import("./src/members.ts");
  const shared = buildChannelMembers(channel, [{
    deviceId: "mac", deviceName: "Mac", platform: "darwin", wsPath: "/ws", lastSeen: now,
    agents: [
      { id: "cal", name: "Cal", provider: "Claude", status: "ready", role: "  Dev review  ", persona: "Terse. ".repeat(60), instructions: "Check tests." },
      { id: "pia", name: "Pia", provider: "Pi", status: "ready", role: "", persona: 42 },
    ],
  }], [], now);
  assert.equal(shared.features.agentProfiles, 1, "feature flag for clients");
  const [cal, pia] = shared.devices[0].agents;
  assert.equal(cal.role, "Dev review");
  assert.equal(cal.persona.length, PROFILE_LIMITS.persona);
  assert.equal(cal.instructions, "Check tests.");
  assert.ok(!("role" in pia) && !("persona" in pia) && !("instructions" in pia), "no empty profile fields");
  assert.deepEqual(agentProfile({ role: "x".repeat(100) }), { role: "x".repeat(60) });
  const stored = clipHeartbeatAgents([{ id: "a", name: "A", extra: 1, instructions: "y".repeat(5000), role: 7 }, "junk"]);
  assert.equal(stored[0].instructions.length, PROFILE_LIMITS.instructions);
  assert.equal(stored[0].extra, 1, "other heartbeat fields are kept");
  assert.ok(!("role" in stored[0]), "a non-text role is dropped");
  assert.equal(stored[1], "junk");
  console.log("PASS relay agent profile sharing (role, persona, instructions, clipped)");
}
