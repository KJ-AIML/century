// Unit tests for the W2 channel rules (no workerd needed).
// Run: node test-channels.mjs  (Node 22.6+ strips the TypeScript types.)
// The same name vectors run in src-tauri/src/space_channels.rs and tests/channel-manage.mjs.
import assert from "node:assert/strict";
import {
  channelSlug, channelNameError, channelTopic, orderedIds, ownsMessage, editedBody, excerptOf, CHANNEL_NAME_MAX,
  channelTurns, storedTurns,
} from "./src/channels.ts";

// ---------- names: lowercase, dashes, length; Thai allowed ----------
for (const [raw, want] of [
  ["dev", "dev"],
  ["Backend API", "backend-api"],
  ["  Release / QA!! ", "release-qa"],
  ["design_qa", "design_qa"],
  ["--x--", "x"],
  ["ทีม ออกแบบ", "ทีม-ออกแบบ"],
  ["ทดสอบ-Windows", "ทดสอบ-windows"],
  ["แจ้งเตือน ๒๕๖๙", "แจ้งเตือน-๒๕๖๙"],
  ["build ✅ status", "build-status"],
  ["฿ price", "price"],
  ["!!!", ""],
  ["---", ""],
  ["", ""],
]) assert.equal(channelSlug(raw), want, `channelSlug(${JSON.stringify(raw)})`);
assert.equal(channelSlug("a".repeat(60)), "a".repeat(CHANNEL_NAME_MAX), "48 characters at most");
assert.equal(channelSlug("ก".repeat(60)).length, CHANNEL_NAME_MAX, "48 Thai characters (code points) at most");
assert.equal(channelSlug("a".repeat(47) + " b"), "a".repeat(47), "no trailing dash after the cut");

assert.equal(channelNameError("dev"), null);
assert.equal(channelNameError("ทีม"), null);
assert.match(channelNameError(""), /required/);
assert.match(channelNameError(42), /required/);
assert.match(channelNameError("!!!"), /letters or digits/);
assert.match(channelNameError("a\nb"), /one line/);
assert.match(channelNameError("x".repeat(81)), /one line/);

// ---------- topics ----------
assert.equal(channelTopic("  Ship it  "), "Ship it");
assert.equal(channelTopic("two\nlines"), "two lines");
assert.equal(channelTopic(""), "");
assert.equal(channelTopic("x".repeat(241)), null);
assert.equal(channelTopic("bell\u0007"), null);
assert.equal(channelTopic(7), null);

// ---------- order ----------
assert.deepEqual(orderedIds(["a", "b", "c", "d"], ["c", "a"]), ["c", "a", "b", "d"]);
assert.deepEqual(orderedIds(["a", "b"], ["b", "a"]), ["b", "a"]);
assert.equal(orderedIds(["a", "b"], ["a", "a"]), null, "repeated id");
assert.equal(orderedIds(["a", "b"], ["z"]), null, "unknown id");
assert.equal(orderedIds(["a", "b"], []), null);
assert.equal(orderedIds(["a", "b"], "a"), null);

// ---------- ownership ----------
const info = { found: true, deviceIds: ["dev-a"], author: "You · Mac A", excerpt: "hi", createdAt: 1 };
assert.equal(ownsMessage(info, "dev-a"), true);
assert.equal(ownsMessage(info, "dev-b"), false);
assert.equal(ownsMessage(info, ""), false);
assert.equal(ownsMessage(info, undefined), false);
assert.equal(ownsMessage({ ...info, found: false }, "dev-a"), false);
assert.equal(ownsMessage({ ...info, deviceIds: [] }, "dev-a"), false, "unknown author: nobody may edit");

// ---------- edits and excerpts ----------
assert.equal(editedBody("fixed typo"), "fixed typo");
assert.equal(editedBody("   "), null);
assert.equal(editedBody("x".repeat(40_001)), null);
assert.equal(editedBody(null), null);
assert.equal(excerptOf("  a\n\nb  "), "a b");
assert.equal(excerptOf("x".repeat(300)).length, 200);
assert.ok(excerptOf("x".repeat(300)).endsWith("…"));

console.log("PASS channel rules: names (Thai allowed), topics, order, ownership, edits");

// ---------- turn-taking: who answers an unaddressed post (src-tauri/src/store/turns.rs checked) ----------
assert.deepEqual(channelTurns({ mode: "routed" }), { mode: "routed", pipeline: [], hops: 6 });
assert.deepEqual(channelTurns({ mode: "pipeline", pipeline: ["a", "b", "a"], hops: 3 }), { mode: "pipeline", pipeline: ["a", "b"], hops: 3 });
for (const bad of [null, [], "routed", { mode: "chaos" }, { mode: "pipeline" }, { mode: "open", hops: 0 }, { mode: "open", hops: 21 },
  { mode: "open", hops: 2.5 }, { mode: "routed", pipeline: ["a/b"] }, { mode: "routed", pipeline: Array.from({ length: 9 }, (_, i) => "a" + i) }]) {
  assert.equal(channelTurns(bad), null, JSON.stringify(bad));
}
assert.deepEqual(storedTurns('{"mode":"mentions","pipeline":[],"hops":6}'), { mode: "mentions", pipeline: [], hops: 6 });
assert.equal(storedTurns(null), null);
assert.equal(storedTurns("{nope"), null);
console.log("channel turns ok");
