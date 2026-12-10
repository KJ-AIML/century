// W3 perf: the UI reads the relay only when the sync engine's local numbers moved.
//   node tests/sync-watch.mjs
import assert from "node:assert/strict";
import {
  readDue, createGate, signature, activityOf, watchList, createSyncWatch,
  LEGACY_DETAIL_MS, LEGACY_META_MS, LEGACY_MEMBERS_MS, LEGACY_SPACES_MS, SAFETY_MS, LOCAL_CHECK_MS, WATCH_LIMIT,
} from "../ui/sync-watch.js";
import { META_POLL_MS } from "../ui/channels.js";
import { canRemove } from "../ui/members.js";

const S = "space-1";
const changes = (entry) => ({ mode: "changes", spaces: { [S]: { rev: 1, metaRev: 0, presence: "aa", roomRev: 0, version: 1, ...entry } } });

// ---- the old rates were 10 s / 12 s / 30 s / 90 s; a legacy relay is read more gently ----
assert.ok(LEGACY_DETAIL_MS >= 20_000 && LEGACY_META_MS >= 30_000 && LEGACY_MEMBERS_MS >= 60_000 && LEGACY_SPACES_MS >= 300_000);
assert.equal(META_POLL_MS, LOCAL_CHECK_MS, "the channel only checks locally at this period");

// ---- signature: only in changes mode, only for a Space the engine knows ----
assert.equal(signature(changes(), S), "1");
assert.equal(signature(changes(), "other"), undefined);
assert.equal(signature({ mode: "legacy", spaces: {} }, S), undefined);
assert.equal(signature(null, S), undefined);
assert.equal(signature(changes({ rev: 4 }), S, (s) => `${s.rev}:${s.presence}`), "4:aa");

// ---- readDue ----
const now = 1_000_000;
assert.equal(readDue({ sync: changes(), spaceId: S, seen: undefined, now, legacyMs: 20_000 }), true, "never read");
assert.equal(readDue({ sync: changes(), spaceId: S, seen: "1", lastAt: now - 1000, now, legacyMs: 20_000 }), false, "nothing moved");
assert.equal(readDue({ sync: changes({ version: 2 }), spaceId: S, seen: "1", lastAt: now - 1000, now, legacyMs: 20_000 }), true, "moved");
assert.equal(readDue({ sync: changes(), spaceId: S, seen: "1", lastAt: now - SAFETY_MS, now, legacyMs: 20_000 }), true, "safety net");
assert.equal(readDue({ sync: { mode: "legacy" }, spaceId: S, lastAt: now - 19_000, now, legacyMs: 20_000 }), false);
assert.equal(readDue({ sync: { mode: "legacy" }, spaceId: S, lastAt: now - 20_000, now, legacyMs: 20_000 }), true);
assert.equal(readDue({ sync: null, spaceId: S, lastAt: 0, now, legacyMs: 20_000 }), true, "no engine answer: legacy timing");

// ---- a gate per reader; failures wait instead of retrying every check ----
{
  const gate = createGate({ pick: (s) => s.metaRev, legacyMs: 30_000 });
  let sync = changes();
  assert.equal(gate.due(sync, "k", S, now), true);
  gate.mark(sync, "k", S, now);
  assert.equal(gate.due(sync, "k", S, now + 1000), false);
  sync = changes({ version: 5 });
  assert.equal(gate.due(sync, "k", S, now + 2000), false, "this reader ignores a version change that is not meta");
  sync = changes({ metaRev: 3 });
  assert.equal(gate.due(sync, "k", S, now + 3000), true);
  gate.fail("k", now + 3000);
  assert.equal(gate.due(sync, "k", S, now + 4000), false, "a failed read is not retried at once");
  assert.equal(gate.due(sync, "k", S, now + 33_001), true);
  assert.equal(gate.due(sync, "other-key", S, now), true, "keys are separate (channel switch reads at once)");
}

// ---- activity and the watch list ----
assert.equal(activityOf({ hidden: true, focused: true, lastInputAt: now, now }), "hidden");
assert.equal(activityOf({ hidden: false, focused: true, lastInputAt: now - 5000, now }), "active");
assert.equal(activityOf({ hidden: false, focused: true, lastInputAt: now - 120_000, now }), "visible");
assert.equal(activityOf({ hidden: false, focused: false, lastInputAt: now, now }), "visible");
const list = Array.from({ length: 10 }, (_, i) => ({ id: "s" + i }));
assert.deepEqual(watchList("s3", list).slice(0, 2), ["s3", "s0"]);
assert.equal(watchList("s3", list).length, WATCH_LIMIT, "the open Space is already in the list");
assert.equal(watchList("x", list).length, WATCH_LIMIT + 1);
assert.deepEqual(watchList("", []), []);

// ---- createSyncWatch: shares one IPC call, reports only changes ----
{
  const calls = [];
  const listeners = {};
  const doc = { hidden: false, hasFocus: () => true, addEventListener: (t, f) => { listeners[t] = f; } };
  const win = { addEventListener: (t, f) => { listeners["w:" + t] = f; } };
  const invoke = async (op, p) => { calls.push([op, p]); return op === "desktop.spaceSyncState" ? { mode: "changes", spaces: {} } : {}; };
  const w = createSyncWatch({ invoke, watch: () => ["a"], doc, win });
  w.install();
  assert.deepEqual(calls[0], ["desktop.spaceActivity", { state: "visible", watch: ["a"] }]);
  listeners.keydown();
  assert.deepEqual(calls[1], ["desktop.spaceActivity", { state: "active", watch: ["a"] }]);
  listeners.pointerdown();
  assert.equal(calls.length, 2, "the same state is not re-sent");
  doc.hidden = true;
  listeners.visibilitychange();
  assert.equal(calls[2][1].state, "hidden");
  const [a, b] = await Promise.all([w.current(), w.current()]);
  assert.equal(a, b);
  assert.equal(calls.filter(([op]) => op === "desktop.spaceSyncState").length, 1, "readers share one local call");
  const off = createSyncWatch({ invoke, canInvoke: () => false, doc, win });
  assert.equal(await off.current(), null);
}

// ---- members: an agent the online device still heartbeats is never offered for removal ----
{
  const t = 5_000_000;
  const device = { online: true, isThisDevice: false, lastSeen: t - 200_000 };
  assert.equal(canRemove({ id: "a", inChannel: true, lastSeen: t - 200_000 }, device, t, "relay"), false, "heartbeat agent, old list");
  assert.equal(canRemove({ id: "b", inChannel: true, lastSeen: t - 300_000 }, device, t, "relay"), true, "room-only stale agent");
}

console.log("PASS sync-watch (W3 perf: relay reads gated by local sync state)");
