// A phone gives orders to a computer (src-tauri/src/remote.rs, relay/src/link.ts). The phone is a bare
// WebSocket with the relay password: what the Android app does, without the app.
//
// "Remote Mac" runs a stand-in `claude` in Century's terminal (never a real provider CLI).
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { repoRoot, sleep, waitFor } from "./lib.mjs";

const CLAUDE = `#!/usr/bin/env node
process.stdout.write("\\r\\nstand-in ready\\r\\n> ");
if (process.stdin.isTTY) process.stdin.setRawMode(true);
let line = "";
process.stdin.on("data", (chunk) => {
  for (const ch of String(chunk)) {
    if (ch === "\\r") { process.stdout.write("\\r\\nheard: " + line + "\\r\\n> "); line = ""; } else { line += ch; process.stdout.write(ch); }
  }
});
`;

/** Miniflare brings `ws`; Node's own WebSocket cannot be given the test relay's certificate. */
function phone(relay, secret = relay.secret) {
  const WebSocket = createRequire(join(repoRoot, "relay", "package.json"))("ws");
  return new Promise((done, fail) => {
    const ws = new WebSocket(`${relay.url.replace("https", "wss")}/v1/link?device=phone-1&name=Pixel&platform=android&watch=1`,
      { headers: { authorization: `Bearer ${secret}` }, ca: readFileSync(relay.certPath) });
    const waiting = new Map();
    const p = { devices: [], changed: 0, close: () => ws.close() };
    let n = 0;
    p.call = (to, op, params = {}) => new Promise((ok, no) => {
      const id = `c${++n}`;
      waiting.set(id, { ok, no });
      ws.send(JSON.stringify({ t: "call", id, to, op, params }));
      setTimeout(() => waiting.delete(id) && no(new Error(`${op}: no answer`)), 30_000);
    });
    ws.on("message", (raw) => {
      const f = JSON.parse(String(raw));
      if (f.t === "devices") p.devices = f.devices;
      if (f.t === "changed") p.changed++;
      const w = waiting.get(f.id);
      if (!w || !waiting.delete(f.id)) return;
      if (f.t === "gone") w.no(new Error("That computer is not connected."));
      else if (f.ok) w.ok(f.result);
      else w.no(new Error(f.error));
    });
    ws.on("open", () => done(p));
    ws.on("error", fail);
  });
}

export function remoteFlows({ relay, work, startExtra }) {
  const s = {};
  const sep = process.platform === "win32" ? ";" : ":";
  const bin = join(work, "remote-bin");
  const steps = [
    ["remote control (setup): a Mac with an agent in a Space, and a phone with the relay password", async () => {
      // The stand-in is a Node script with a shebang; Windows looks for .exe / .cmd.
      if (process.platform === "win32") { s.skip = true; return; }
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, "claude"), CLAUDE);
      chmodSync(join(bin, "claude"), 0o755);
      s.mac = await startExtra("Remote Mac", { dir: "remote-mac", env: { PATH: bin + sep + process.env.PATH } });
      await s.mac.addRelay();
      const made = await s.mac.invoke("desktop.spaceCreate", { name: "Remote", wsFolderName: "", description: "" });
      s.space = made.space.id;
      const general = made.channels.find((c) => c.name === "general");
      const on = await s.mac.invoke("desktop.spaceOnboard", { spaceId: s.space, pathMode: "default", wsFolderName: "remote-ws", channelIds: [general.id],
        credMode: "local", agentMode: "clean", autoBrief: true, provider: "Claude", agentName: "Remy" });
      s.general = on.channels[0].localTaskId;
      s.phone = await phone(relay);
      await assert.rejects(phone(relay, "not-the-password"), /403/);
    }],
    ["remote control: a computer is not on the link until its owner turns it on there", async () => {
      if (s.skip) return;
      await sleep(5000);
      assert.deepEqual(s.phone.devices.filter((d) => d.serves), []);
      const now = await s.mac.invoke("desktop.remoteSet", { on: true });
      assert.equal(now.on, true);
      const mac = await waitFor("the Mac on the link", async () => s.phone.devices.find((d) => d.serves));
      s.id = mac.deviceId;
      assert.equal(mac.name, "Remote Mac");
      await waitFor("the state in Settings", async () => (await s.mac.invoke("desktop.remoteGet")).relays[0]?.state === "on");
    }],
    ["remote control: the phone sees the agents of the Space, starts one, watches its screen, types and stops it", async () => {
      if (s.skip) return;
      const board = await s.phone.call(s.id, "board");
      assert.equal(board.spaces[0].spaceId, s.space);
      assert.deepEqual(board.agents.map((a) => a.name), ["Remy"]);
      assert.ok(!JSON.stringify(board).includes(s.mac.root), "no folder of the computer leaves it");
      const made = await s.phone.call(s.id, "agent.create", { workspaceId: board.spaces[0].workspaceId, name: "Phoebe", provider: "Claude" });
      let seen = await waitFor("its screen", async () => { const v = await s.phone.call(s.id, "agent.look", { sessionId: made.id }); return v.lines.join("\n").includes("stand-in ready") && v; });
      await s.phone.call(s.id, "agent.type", { sessionId: made.id, data: "สวัสดี\r" });
      await waitFor("what was typed", async () => { const v = await s.phone.call(s.id, "agent.look", { sessionId: made.id, at: seen.at }); if (!v.same) seen = v; return seen.lines.join("\n").includes("heard: สวัสดี"); });
      await s.phone.call(s.id, "agent.stop", { sessionId: made.id });
      await assert.rejects(s.phone.call(s.id, "agent.look", { sessionId: made.id }), /closed/);
      const orders = (await s.mac.invoke("desktop.remoteGet")).orders;
      assert.deepEqual(orders.map((o) => o.op), ["agent.stop", "agent.type", "agent.create"]);
      assert.equal(orders[0].device, "Pixel");
    }],
    ["remote control: another project, another action and this switch stay out of reach", async () => {
      if (s.skip) return;
      const other = await s.mac.invoke("project.create", { name: "Only on the Mac" });
      await assert.rejects(s.phone.call(s.id, "night.go", { workspaceId: other.id, action: "start" }), /not in a Space/);
      await assert.rejects(s.phone.call(s.id, "desktop.remoteSet", { on: true }), /does not do that/);
      await assert.rejects(s.phone.call(s.id, "relay.list", {}), /does not do that/);
    }],
    ["remote control: a post reaches the phone at once, and turning it off ends the link", async () => {
      if (s.skip) return;
      const before = s.phone.changed;
      await s.mac.invoke("message.post", { taskId: s.general, kind: "note", body: "hello phone" });
      await waitFor("the change", async () => s.phone.changed > before);
      await s.mac.invoke("desktop.remoteSet", { on: false });
      await waitFor("the Mac off the link", async () => !s.phone.devices.some((d) => d.serves));
      await assert.rejects(s.phone.call(s.id, "board"), /not connected/);
      s.phone.close();
    }],
  ];
  return steps.map(([name, run]) => ({ name, run }));
}
