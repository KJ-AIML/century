// Real Worker + Durable Objects on loopback. No Century credentials or hosted relay.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { request } from "node:https";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { deviceSchema, deviceInvite } from "../../relay/src/device-invites.ts";
import { startRelay, workDir } from "./lib.mjs";

test("an unused code expires at exactly 24 h, with no credential written", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(deviceSchema + "CREATE TABLE spaces(id TEXT,name TEXT); INSERT INTO spaces VALUES('s','Studio')");
    const sql = { exec: (query, ...args) => {
      const rows = db.prepare(query).all(...args);
      return { toArray: () => rows };
    } };
    const issue = hash => deviceInvite(sql, "s", { op:"mint", hash, inviter:"Laptop", label:"Home" }, 100);
    const expires = 100 + 86_400_000;
    issue("one");
    issue("two");
    assert.equal(deviceInvite(sql, "s", { op:"redeem", hash:"one", deviceHash:"first", device:"Guest" }, expires - 1).status, 200);
    for (const op of ["preview", "redeem"]) {
      const res = deviceInvite(sql, "s", { op, hash:"two", deviceHash:"second", device:"Guest" }, expires);
      assert.equal(res.status, 410);
      assert.match(res.bodyJson, /expired/);
    }
    assert.equal(db.prepare("SELECT count(device_hash) AS n FROM device_invites").get().n, 1);
    for (let i = 0; i < 19; ++i) assert.equal(issue(String(i)).status, 200);
    assert.equal(issue("overflow").status, 429);
    db.prepare("UPDATE device_invites SET label=? WHERE token_hash='two'").run("a".repeat(81));
    assert.notEqual(deviceInvite(sql, "s", { op:"redeem", hash:"two", deviceHash:"invalid", device:"Guest" }, 101).status, 200);
    assert.equal(db.prepare("SELECT count(device_hash) AS n FROM device_invites").get().n, 1);
  } finally { db.close(); }
});

test("a device invite admits one device to just its Space", async t => {
  const dir = workDir();
  const relay = await startRelay(dir);
  t.after(async () => {
    await relay.stop();
    await rm(dir, { recursive: true, maxRetries: 8, retryDelay: 200 });
  });
  const ca = readFileSync(relay.certPath);
  function call(key, path, method = "GET", body) {
    return new Promise((resolve, reject) => {
      const req = request(relay.url + (path.startsWith("/r/") ? "" : "/v1/spaces") + path, {
        method, ca, agent: false, headers: { authorization: "Bearer " + key, "content-type": "application/json" },
      }, res => {
        let data = "";
        res.on("data", c => data += c);
        res.on("end", () => {
          try { resolve({ status: res.statusCode, body: JSON.parse(data) }); }
          catch (err) { reject(err); }
        });
      });
      req.on("error", e => reject(new Error(method + " " + path + ": " + e.message)));
      req.end(body && JSON.stringify(body));
    });
  }
  const create = name => relay.api("POST", "/v1/spaces", { name });
  const a = await create("Studio"), b = await create("Private");
  const here = "/" + a.space.id, other = "/" + b.space.id;
  const invites = here + "/device-invites";
  const mint = async key => {
    const res = await call(key, invites, "POST", { inviter: "Mac", label: "Home" });
    assert.equal(res.status, 200);
    assert.ok(Math.abs(res.body.expiresAt - Date.now() - 86_400_000) < 30_000);
    return res.body;
  };
  const invite = await mint(relay.secret);
  assert.ok(!JSON.stringify(invite).includes(relay.secret));
  const preview = token => call(token, invites + "/preview", "POST");
  const redeem = token => call(token, invites + "/redeem", "POST", {device:"Guest"});
  assert.equal((await call(relay.secret, invites, "POST", {inviter:"Mac",label:"A".repeat(81)})).status, 400);
  const view = await preview(invite.token);
  assert.equal(view.body.name, "Studio");
  assert.equal(view.body.inviter, "Mac");
  assert.equal(view.body.inviterVerified, false);
  assert.ok(view.body.channels.length);
  assert.ok(!("files" in view.body || "key" in view.body || "roomId" in view.body.channels[0]));
  assert.equal((await call(invite.token, here)).status, 403);
  assert.equal((await call(invite.token, other + "/device-invites/redeem", "POST",{device:"Guest"})).status, 404);
  const race = await Promise.all([redeem(invite.token), redeem(invite.token)]);
  assert.deepEqual(race.map(r => r.status).sort(), [200, 409]);
  const { key } = race.find(r => r.status === 200).body;
  assert.match((await preview(invite.token)).body.error, /used/);
  assert.deepEqual((await call(key, "")).body.spaces.map(s => s.id), [a.space.id]);
  assert.equal((await call(key, here)).status, 200);
  assert.equal((await call(key, "", "POST", { name: "New" })).status, 403);
  assert.equal((await call(key, here, "DELETE", { confirm: "Studio" })).status, 403);
  for (const method of ["GET", "PATCH", "DELETE"]) {
    assert.equal((await call(key, other, method)).status, 403);
  }
  assert.equal((await call(key, other + "/device-invites", "POST")).status, 403);
  const room = space => "/" + space.space.id + "/channels/" + space.channels[0].id + "/join-token";
  const issued = await call(key, room(a), "POST", { count: 1 });
  assert.equal(issued.status, 200);
  assert.equal((await call(key, room(b), "POST", { count: 1 })).status, 403);
  const sync = (...ids) => call(key, "/sync", "POST", { deviceId: "fixture", spaces: ids.map(id => ({ id })) });
  assert.equal((await sync(a.space.id)).status, 200);
  assert.equal((await sync(a.space.id, b.space.id)).status, 403);
  const next = await mint(key);
  assert.equal((await call(key, invites + "/" + next.id, "DELETE")).status, 200);
  assert.match((await redeem(next.token)).body.error, /revoked/);
  assert.equal((await preview("not-a-code")).status, 400);
  assert.equal((await call(relay.secret, "")).body.spaces.length, 2);
  const second = (await redeem((await mint(key)).token)).body;
  const devices = here + "/devices";
  const list = (await call(key, devices)).body;
  assert.equal(list.canManage, false);
  assert.equal(list.devices.length, 2);
  assert.deepEqual(Object.keys(list.devices[0]).sort(), ["id","joinedAt","label","lastSeen"]);
  assert.equal((await call(key, here)).body.canManage, false);
  assert.equal((await call(relay.secret, here)).body.canManage, true);
  const channel = here + "/channels/" + a.channels[0].id;
  for (const [path,method] of [[here,"PATCH"],[channel,"PATCH"],[channel,"DELETE"],
    [channel + "/members/" + crypto.randomUUID(),"DELETE"],[devices + "/" + second.deviceId,"DELETE"]]) {
    assert.equal((await call(key,path,method,{deviceId:second.deviceId,name:"Changed",archived:true})).status,403);
  }
  const token = issued.body.tokens[0], base = "/r/" + issued.body.roomId + "/v1/";
  const member = {deviceId:second.deviceId,localSessionId:crypto.randomUUID(),device:"Guest",name:"Guest",platform:"win32",provider:"Claude"};
  const card = body => call(token,base+"card","POST",{...member,...body});
  const enrolled = await card({op:"enroll"});
  assert.equal(enrolled.status,200,JSON.stringify(enrolled.body));
  const id = crypto.randomUUID();
  const posted = await card({op:"sync",after:0,posts:[{id,kind:"note",body:"hello"}]});
  assert.equal(posted.status,200,JSON.stringify(posted.body));
  const message = channel + "/messages/" + id;
  for (const method of ["PATCH","DELETE"]) {
    assert.equal((await call(second.key,message,method,{deviceId:list.deviceId,body:"spoof"})).status,403);
  }
  assert.equal((await call(key,message,"PATCH",{deviceId:second.deviceId,body:"edited"})).status,200);
  assert.equal((await call(second.key,devices+"/"+second.deviceId,"DELETE")).status,200);
  assert.equal((await call(second.key,here)).status,403);
  assert.equal((await call(relay.secret,devices+"/"+list.deviceId,"DELETE")).status,200);
  assert.equal((await call(key,here)).status,403);
  assert.match((await card({op:"sync",after:0,posts:[]})).body.error,/revoked/);
  assert.match((await call(token,base+"files/"+crypto.randomUUID())).body.error,/revoked/);
  assert.deepEqual((await call(relay.secret,devices)).body.devices,[]);
});
