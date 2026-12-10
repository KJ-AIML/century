// W2 channel management on two real devices: what A changes, B sees (and the reverse).
// Uses the shared state of flows.mjs (`s`: spaceId, channels, gA / gB = #general cards).
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { targetDir, waitFor } from "./lib.mjs";

const boardBin = join(targetDir, "debug", process.platform === "win32" ? "century-board.exe" : "century-board");

export function channelFlows({ relay, A, B, s }) {
  // What an agent on a device reads through century-board (W3: with the edit / delete overlay).
  const cli = (device, args) => JSON.parse(execFileSync(boardBin, args, {
    env: { ...process.env, HOME: device.home, CENTURY_BOARD_DB: device.db, NODE_EXTRA_CA_CERTS: relay.certPath },
    encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"],
  }));
  const detail = (dev) => dev.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
  const byId = async (dev, id) => (await detail(dev)).channels.find((c) => c.id === id);
  const thread = (dev, taskId) => dev.invoke("task.thread", { taskId });
  const meta = (dev, channelId) => dev.invoke("desktop.spaceMessageMeta", { spaceId: s.spaceId, channelId });
  const dev = () => s.channels.find((c) => c.name === "dev");
  const general = () => s.channels.find((c) => c.name === "general");

  return [
    ["channel settings: A renames #dev and sets a topic; B sees it; twins and bad names are refused", async () => {
      const id = dev().id;
      const res = await A.invoke("desktop.spaceChannelUpdate", { spaceId: s.spaceId, channelId: id, name: "Dev Ops", topic: "Builds and releases" });
      assert.equal(res.channel.name, "dev-ops");
      const onB = await byId(B, id);
      assert.equal(onB.name, "dev-ops");
      assert.equal(onB.topic, "Builds and releases");
      await assert.rejects(B.invoke("desktop.spaceChannelUpdate", { spaceId: s.spaceId, channelId: id, name: "General" }), /already exists/);
      await assert.rejects(B.invoke("desktop.spaceChannelUpdate", { spaceId: s.spaceId, channelId: id, name: "!!!" }), /letters or digits/);
      // Thai names are allowed.
      assert.equal((await B.invoke("desktop.spaceChannelUpdate", { spaceId: s.spaceId, channelId: id, name: "ทีม dev" })).channel.name, "ทีม-dev");
      await B.invoke("desktop.spaceChannelUpdate", { spaceId: s.spaceId, channelId: id, name: "dev-ops" });
      // A's bound #dev card follows the rename on the next detail load.
      await detail(A);
      const card = (await A.invoke("snapshot")).tasks.find((t) => t.id === s.devA);
      assert.equal(card.title, "#dev-ops · Launch Crew");
    }],

    ["channel settings: A archives #dev-ops; B sees it archived; B unarchives; A sees that", async () => {
      const id = dev().id;
      await A.invoke("desktop.spaceChannelUpdate", { spaceId: s.spaceId, channelId: id, archived: true });
      assert.equal((await byId(B, id)).archived, true);
      assert.equal((await B.invoke("desktop.spaceList")).spaces[0].channelCount, 5, "archived channels leave the count");
      await B.invoke("desktop.spaceChannelUpdate", { spaceId: s.spaceId, channelId: id, archived: false });
      assert.equal((await byId(A, id)).archived, false);
    }],

    ["channel settings: A moves #dev-ops to the top; B sees the order", async () => {
      const id = dev().id;
      await A.invoke("desktop.spaceChannelOrder", { spaceId: s.spaceId, ids: [id] });
      assert.equal((await detail(B)).channels[0].id, id);
      await A.invoke("desktop.spaceChannelOrder", { spaceId: s.spaceId, ids: s.channels.map((c) => c.id) });
      assert.equal((await detail(B)).channels[0].id, general().id);
    }],

    ["messages: A edits its #general post; B sees the edit; B cannot edit A's post", async () => {
      const post = await A.invoke("message.post", { taskId: s.gA, body: "Release at 5pm.", kind: "note" });
      const id = post.id || post.message?.id;
      assert.ok(id, JSON.stringify(post));
      await waitFor("A's post on B", async () => (await thread(B, s.gB)).find((m) => m.id === id));
      s.editId = id;
      const res = await A.invoke("desktop.spaceMessageEdit", { spaceId: s.spaceId, channelId: general().id, messageId: id, body: "Release at 6pm." });
      assert.equal(res.meta.body, "Release at 6pm.");
      const seen = (await meta(B, general().id)).meta.find((m) => m.messageId === id);
      assert.equal(seen.body, "Release at 6pm.");
      assert.ok(seen.editedAt > 0);
      await assert.rejects(
        B.invoke("desktop.spaceMessageEdit", { spaceId: s.spaceId, channelId: general().id, messageId: id, body: "hijack" }),
        /posted from this device/,
      );
      // The room keeps the original, so B's mirrored thread never conflicts.
      assert.equal((await thread(B, s.gB)).find((m) => m.id === id).body, "Release at 5pm.");
    }],

    ["messages: agents on B read A's edit through century-board thread and context (W3)", async () => {
      const row = cli(B, ["thread", s.gB]).find((m) => m.id === s.editId);
      assert.equal(row.body, "Release at 6pm.");
      assert.equal(row.edited, true);
      const context = execFileSync(boardBin, ["context", s.gB], {
        env: { ...process.env, HOME: B.home, CENTURY_BOARD_DB: B.db, NODE_EXTRA_CA_CERTS: relay.certPath }, encoding: "utf8", timeout: 30_000,
      });
      assert.ok(!context.includes("Release at 5pm."), context);
    }],

    ["messages: B pins A's post, A sees the pin; A deletes it, B sees the tombstone", async () => {
      const id = s.editId;
      await B.invoke("desktop.spaceMessagePin", { spaceId: s.spaceId, channelId: general().id, messageId: id, pinned: true, by: "KJ" });
      const pinned = (await meta(A, general().id)).meta.find((m) => m.messageId === id);
      assert.ok(pinned.pinnedAt > 0);
      assert.equal(pinned.pinExcerpt, "Release at 6pm.");
      assert.equal(pinned.pinnedBy, "KJ");
      await A.invoke("desktop.spaceMessageDelete", { spaceId: s.spaceId, channelId: general().id, messageId: id });
      const gone = (await meta(B, general().id)).meta.find((m) => m.messageId === id);
      assert.ok(gone.deletedAt > 0);
      assert.equal(gone.body, null);
      assert.equal(gone.pinnedAt, null, "a deleted message is unpinned");
      assert.equal((await meta(B, general().id)).supported, true);
      // W3: B's agents read "[deleted]" instead of the original text.
      const row = cli(B, ["thread", s.gB]).find((m) => m.id === id);
      assert.equal(row.body, "[deleted]");
      assert.equal(row.deleted, true);
    }],

    ["channel settings: A deletes #scratch (typed confirm); the room closes and B's card is archived with its history (W3)", async () => {
      const created = await A.invoke("desktop.spaceCreateChannel", { spaceId: s.spaceId, name: "scratch", kind: "chat", topic: "" });
      const id = created.channel.id;
      // B's agent is in #scratch and syncing.
      const joined = await B.invoke("desktop.spaceJoinChannel", { spaceId: s.spaceId, channelId: id, sessionId: s.onB.sessionId });
      const post = await B.invoke("message.post", { taskId: joined.localTaskId, body: "scratch note", kind: "note" });
      await assert.rejects(A.invoke("desktop.spaceChannelDelete", { spaceId: s.spaceId, channelId: id, confirm: "scrat" }), /Type scratch/);
      const res = await A.invoke("desktop.spaceChannelDelete", { spaceId: s.spaceId, channelId: id, confirm: "scratch" });
      assert.equal(res.roomClosed, true);
      // B's background room sync gets "channel deleted" (410) and archives the card; B never
      // loads the Space detail before this, so the room is what tells it.
      await waitFor("B's #scratch card archived", async () =>
        (await B.invoke("snapshot")).archivedTasks?.some((t) => t.id === joined.localTaskId));
      const snap = await B.invoke("snapshot");
      assert.ok(!snap.tasks.some((t) => t.id === joined.localTaskId), "off the board");
      assert.ok((await thread(B, joined.localTaskId)).some((m) => m.id === (post.id || post.message?.id)), "history kept");
      assert.equal(await byId(B, id), undefined);
      // #general keeps syncing on B.
      await A.invoke("message.post", { taskId: s.gA, body: "after scratch", kind: "note" });
      await waitFor("#general still syncs on B", async () => (await thread(B, s.gB)).find((m) => m.body === "after scratch"));
    }],
  ].map(([name, run]) => ({ name, run }));
}
