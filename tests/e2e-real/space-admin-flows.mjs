// Space and project management across two devices (backend ops the UI sends): rename a Space and
// see it on the other device, this device's secrets (list / get / edit / delete), Leave Space on
// one device (files stay, the other keeps the Space), Delete Space with the typed name (gone on
// both), and Local project rename / remove (files stay). Uses its own Space ("Temp Crew") so the
// shared "Launch Crew" stays for the steps that run after it.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { waitFor } from "./lib.mjs";

export function spaceAdminFlows({ A, B }) {
  const s = {};
  const listed = async (dev, id) => (await dev.invoke("desktop.spaceList")).spaces.find((x) => x.id === id);
  return [
    ["manage: A creates Temp Crew and B sets it up in its own folder", async () => {
      const res = await A.invoke("desktop.spaceCreate", { name: "Temp Crew", wsFolderName: "", description: "" });
      s.spaceId = res.space.id;
      const general = res.channels.find((c) => c.name === "general");
      s.onB = await B.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "custom", customBase: join(B.root, "temp-base"), wsFolderName: "temp-crew-ws",
        channelIds: [general.id], credMode: "local", agentMode: "clean", provider: "Claude", agentName: "Claude-T", autoBrief: false,
      });
      assert.ok(existsSync(join(s.onB.localWsPath, "docs/SETUP.md")));
      // Only a device that set the Space up can manage it.
      await assert.rejects(A.invoke("desktop.spaceUpdate", { spaceId: s.spaceId, name: "No" }), /Choose the relay/);
      await A.invoke("desktop.spaceOnboard", { spaceId: s.spaceId, pathMode: "default", wsFolderName: "", channelIds: [general.id],
        credMode: "local", agentMode: "clean", provider: "Claude", agentName: "Claude-TA", autoBrief: false });
      const detail = await B.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
      assert.equal(detail.spaceEdit, 1, "the relay says it can edit Spaces");
      assert.equal(detail.spaceDelete, 1, "the relay says it can delete Spaces");
    }],
    ["manage: A renames the Space (name, icon, colour, description); B sees it", async () => {
      await A.invoke("desktop.spaceUpdate", { spaceId: s.spaceId, name: "Temp Crew Two", icon: "TC", color: "jade", description: "Renamed in e2e" });
      await waitFor("the new name on B", async () => (await listed(B, s.spaceId))?.name === "Temp Crew Two");
      const d = await B.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
      assert.equal(d.space.icon, "TC");
      assert.equal(d.space.color, "jade");
      assert.equal(d.space.description, "Renamed in e2e");
      assert.equal(d.space.wsFolderName, "temp-crew-ws", "the folder name never changes");
      await assert.rejects(A.invoke("desktop.spaceUpdate", { spaceId: s.spaceId, color: "#ff0000" }), /color/i);
      await assert.rejects(A.invoke("desktop.spaceUpdate", { spaceId: s.spaceId, name: "" }), /name/i);
    }],
    ["manage: this device's secrets: add, list, edit, reveal, delete (never on the other device)", async () => {
      await B.invoke("desktop.spaceSecretSet", { spaceId: s.spaceId, keyName: "E2E_TOKEN", value: "one" });
      let keys = (await B.invoke("desktop.spaceSecretList", { spaceId: s.spaceId })).keys;
      assert.deepEqual(keys.map((k) => k.keyName), ["E2E_TOKEN"]);
      assert.ok(!JSON.stringify(keys).includes("one"), "the list never carries values");
      await B.invoke("desktop.spaceSecretSet", { spaceId: s.spaceId, keyName: "E2E_TOKEN", value: "two" });
      assert.equal((await B.invoke("desktop.spaceSecretGet", { spaceId: s.spaceId, keyName: "E2E_TOKEN" })).value, "two");
      assert.deepEqual((await A.invoke("desktop.spaceSecretList", { spaceId: s.spaceId })).keys, [], "secrets stay on their device");
      assert.equal((await B.invoke("desktop.spaceSecretDelete", { spaceId: s.spaceId, keyName: "E2E_TOKEN" })).deleted, true);
      keys = (await B.invoke("desktop.spaceSecretList", { spaceId: s.spaceId })).keys;
      assert.deepEqual(keys, []);
      await assert.rejects(B.invoke("desktop.spaceSecretGet", { spaceId: s.spaceId, keyName: "E2E_TOKEN" }), /No secret/);
    }],
    ["manage: B leaves Temp Crew: its folder and Local project stay, A keeps the Space", async () => {
      const before = await A.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
      const bDevice = before.devices.find((d) => d.wsPath === s.onB.localWsPath);
      assert.ok(bDevice?.online, "B is online in the Space before it leaves");
      const res = await B.invoke("desktop.spaceLeave", { spaceId: s.spaceId });
      assert.equal(res.left, true);
      // Blind user 3 #1: A stops listing B (and counting it online) at once.
      const after = await A.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
      assert.ok(!after.devices.some((d) => d.deviceId === bDevice.deviceId), "B is gone from A's device list");
      assert.ok(!((await listed(A, s.spaceId)).onlineDevices > before.devices.filter((d) => d.online).length - 1), "A's online count drops");
      assert.equal(res.workspaceId, s.onB.workspaceId);
      const d = await B.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
      assert.ok(!d.local, "B is no longer set up");
      assert.deepEqual(d.localChannels || [], []);
      assert.ok(existsSync(join(s.onB.localWsPath, "docs/SETUP.md")), "files stay");
      assert.ok((await B.invoke("snapshot")).workspaces.some((w) => w.id === s.onB.workspaceId), "the Local project stays");
      assert.ok(await listed(A, s.spaceId), "A still has the Space");
      // Idempotent.
      assert.equal((await B.invoke("desktop.spaceLeave", { spaceId: s.spaceId })).left, true);
    }],
    ["manage: Local project: rename it and remove it from Century; the files stay", async () => {
      const renamed = await B.invoke("project.rename", { workspaceId: s.onB.workspaceId, name: "Temp folder" });
      assert.equal(renamed.name, "Temp folder");
      await assert.rejects(B.invoke("project.rename", { workspaceId: s.onB.workspaceId, name: "  " }), /name/i);
      const removed = await B.invoke("project.remove", { workspaceId: s.onB.workspaceId });
      assert.equal(removed.removed, true);
      const snap = await B.invoke("snapshot");
      assert.ok(!snap.workspaces.some((w) => w.id === s.onB.workspaceId));
      assert.ok(!snap.sessions.some((x) => x.workspaceId === s.onB.workspaceId));
      assert.ok(existsSync(join(s.onB.localWsPath, "docs/SETUP.md")), "files stay on disk");
      // A project that is still a Space's folder is refused (Launch Crew on A).
      const launch = (await A.invoke("snapshot")).localSpaces.spaces.find((x) => x.name === "Launch Crew");
      await assert.rejects(A.invoke("project.remove", { workspaceId: launch.workspaceId }), /Leave the Space first/);
    }],
    ["manage: Delete Space needs the exact name; then it is gone on both devices", async () => {
      await assert.rejects(A.invoke("desktop.spaceDelete", { spaceId: s.spaceId, confirm: "temp crew two" }), /Type the Space name/);
      assert.ok(await listed(B, s.spaceId), "a refused delete keeps the Space");
      const res = await A.invoke("desktop.spaceDelete", { spaceId: s.spaceId, confirm: "Temp Crew Two" });
      assert.equal(res.deleted, true);
      assert.ok(!(await listed(A, s.spaceId)));
      await waitFor("the Space gone on B", async () => !(await listed(B, s.spaceId)));
      await assert.rejects(B.invoke("desktop.spaceDetail", { spaceId: s.spaceId }), /not found/i);
      assert.ok((await listed(A, (await A.invoke("desktop.spaceList")).spaces.find((x) => x.name === "Launch Crew").id)), "other Spaces stay");
    }],
  ].map(([name, run]) => ({ name, run }));
}
