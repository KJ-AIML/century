// Build century-e2e-host + century-board first, then run node --test on this file.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { startDevice, startRelay, waitFor, workDir } from "./lib.mjs";

test("desktop previews, revokes and joins a single Space without the relay secret", async t => {
  const dir = workDir(), devices = [];
  const relay = await startRelay(dir);
  t.after(async () => {
    await Promise.all(devices.map(dev => dev.stop()));
    await relay.stop();
    await rm(dir, { recursive: true, maxRetries: 8, retryDelay: 200 });
  });
  const open = async (name, env = {}) => {
    const device = await startDevice(dir, name, relay, { env });
    devices.push(device);
    return device;
  };
  const a = await open("Laptop"), b = await open("Guest");
  const locked = await open("Locked", { CENTURY_E2E_LOCKED_VAULT:"1" });
  await a.addRelay();
  const made = await a.invoke("desktop.spaceCreate", { name: "Studio" });
  const privateSpace = await a.invoke("desktop.spaceCreate", { name: "Private" });
  const spaceId = made.space.id;
  const setup = { spaceId, channelIds: [made.channels[0].id], pathMode:"default", credMode:"local",
    agentMode:"clean", provider:"Claude", autoBrief:false };
  const owner = await a.invoke("desktop.spaceOnboard", { ...setup, agentName:"Owner" });
  const mint = () => a.invoke("desktop.spaceInviteDevice", { spaceId:owner.spaceId });
  const preview = code => b.invoke("desktop.spacePreviewDeviceInvite", { code });
  const revoke = id => a.invoke("desktop.spaceRevokeDeviceInvite", { spaceId:owner.spaceId, id });
  await assert.rejects(preview("not a code"), /Invalid device invite code/);
  await assert.rejects(a.invoke("desktop.spaceInviteDevice", {spaceId:owner.spaceId,relayId:"wrong"}));
  const retired = await mint();
  assert.ok((await revoke(retired.id)).revoked);
  await assert.rejects(preview(retired.code), /revoked/);
  const { code } = await mint();
  assert.match(code, /^century1:/);
  const envelope = JSON.parse(Buffer.from(code.slice("century1:".length),"base64url"));
  assert.deepEqual(Object.keys(envelope).sort(), ["kind","origin","spaceId","token"]);
  assert.ok(!JSON.stringify(envelope).includes(relay.secret));
  assert.equal(envelope.spaceId, spaceId);
  assert.equal(envelope.origin, relay.url);
  const check = await preview(code);
  assert.equal(check.name, "Studio");
  assert.equal(check.inviter, "Laptop");
  assert.equal(check.inviterVerified, false);
  assert.ok(check.members.includes("Laptop"));
  assert.ok(check.agentCount >= 1);
  assert.ok(check.channels.includes("general"));
  assert.ok(check.chatChannels.includes("general"));
  assert.ok(check.channels.includes("issues"));
  assert.ok(!check.chatChannels.includes("issues"));
  assert.deepEqual(await b.invoke("relay.list"), []);
  const join = { code, origin:check.origin, spaceId:check.spaceId };
  await assert.rejects(b.invoke("desktop.spaceRedeemDeviceInvite", {...join,origin:"https://wrong.invalid"}));
  await assert.rejects(locked.invoke("desktop.spaceRedeemDeviceInvite", join), /vault/);
  assert.deepEqual(await locked.invoke("relay.list"), []);
  const route = await b.invoke("desktop.spaceRedeemDeviceInvite", join);
  await assert.rejects(preview(code), /already used/);
  assert.deepEqual(Object.keys(route).sort(), ["relayId","spaceId"]);
  const listed = await b.invoke("desktop.spaceList", {relayId:route.relayId});
  assert.deepEqual(listed.spaces.map(s => s.name), ["Studio"]);
  await assert.rejects(b.invoke("desktop.spaceDetail", {relayId:route.relayId,spaceId:privateSpace.space.id}));
  const guest = await b.invoke("desktop.spaceOnboard", { ...setup,...route, agentName:"Guest" });
  assert.equal(guest.relayId, route.relayId);
  assert.notEqual(guest.spaceId, owner.spaceId);
  await a.invoke("message.post", { taskId:owner.channels[0].localTaskId, body:"Hello guest", kind:"note" });
  await waitFor("guest sync", async () =>
    (await b.invoke("task.thread",{taskId:guest.channels[0].localTaskId})).some(m => m.body === "Hello guest"),
    { timeout: 45_000 });
  const delegated = await b.invoke("desktop.spaceInviteDevice", {spaceId:guest.spaceId});
  assert.equal((await preview(delegated.code)).spaceId, spaceId);
  const db = new DatabaseSync(b.db,{readOnly:true});
  try {
    const stored = db.prepare("SELECT * FROM relay_profiles").all();
    assert.equal(stored.length, 1);
    assert.equal(stored[0].canonical_origin, relay.url);
    const visible = JSON.stringify([stored, await b.invoke("snapshot"),await b.invoke("relay.list")]);
    for (const value of ["cd1_",envelope.token,relay.secret]) assert.ok(!visible.includes(value));
  } finally { db.close(); }
  const registry = await a.invoke("relay.devices", {spaceId:owner.spaceId});
  assert.equal(registry.canManage, true);
  assert.equal(registry.devices.length, 1);
  const [joined] = registry.devices;
  assert.equal(joined.label, "Guest");
  const mine = await b.invoke("relay.devices", {spaceId:guest.spaceId});
  assert.equal(mine.deviceId, joined.id);
  assert.equal(mine.thisDeviceId, joined.id);
  assert.notEqual(registry.thisDeviceId, joined.id);
  assert.equal(mine.canManage, false);
  assert.equal((await b.invoke("relay.list"))[0].canManage, false);
  assert.ok((await a.invoke("relay.removeDevice", {spaceId:owner.spaceId,deviceId:joined.id})).removed);
  assert.deepEqual((await a.invoke("relay.devices", {spaceId:owner.spaceId})).devices, []);
  await assert.rejects(b.invoke("desktop.spaceList", {relayId:route.relayId}), /Device access revoked/);
  await waitFor("removed guest offline", async () => {
    const state = (await b.invoke("desktop.spaceSyncState")).relays[route.relayId];
    return state?.revoked && state.unreachable && state.reason === "Device access revoked.";
  }, { timeout: 45_000 });
});
