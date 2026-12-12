// Turn-taking in group channels (docs/team/2026-12-12-loki-turn-taking.md) on two devices of
// their own: "Turns Mac" runs Loki, "Turns PC" runs Wings, both in #general of Space Turns on
// the shared local relay. No provider runs: each agent's inbox (what would wake it) is read
// through the board, and the agents' own posts are the real century-board CLI.
// Checks KJ's real-use problem: an unaddressed post with two agents never wakes both (it goes
// to the one that fits, or wakes nobody and asks who); a thread's follow-up goes to its owner on
// the other device; a second agent's question joins the open card; the channel mode syncs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { targetDir, waitFor } from "./lib.mjs";

const boardBin = join(targetDir, "debug", process.platform === "win32" ? "century-board.exe" : "century-board");

export function turnFlows({ relay, startExtra }) {
  const s = {};
  const onboard = (dev, agentName) => dev.invoke("desktop.spaceOnboard", {
    spaceId: s.spaceId, pathMode: "custom", customBase: join(dev.root, "spaces"), wsFolderName: "turns-ws", channelIds: [s.general.id],
    credMode: "local", agentMode: "clean", provider: "Claude", agentName, autoBrief: false,
  });
  const inbox = async (dev, agent) => (await dev.invoke("session.inbox", { sessionId: agent })).map((m) => m.id);
  const thread = (dev, task) => dev.invoke("task.thread", { taskId: task });
  const on = (dev, task, id) => waitFor(`post ${id} on ${dev.name}`, async () => (await thread(dev, task)).find((m) => m.id === id), { timeout: 60_000 });
  const board = (dev, agent, args) => JSON.parse(execFileSync(boardBin, args, {
    env: { ...process.env, CENTURY_BOARD_DB: dev.db, CENTURY_SESSION_ID: agent, CENTURY_RUN_ID: "" }, encoding: "utf8" }));
  const steps = [
    ["turns (setup): Loki on a Mac and Wings on a PC in #general of Space Turns", async () => {
      s.mac = await startExtra("Turns Mac", { dir: "turns-mac" });
      s.pc = await startExtra("Turns PC", { dir: "turns-pc" });
      for (const dev of [s.mac, s.pc]) await dev.invoke("desktop.teamRelayConfig", { url: relay.url, secret: relay.secret, verify: true });
      const made = await s.mac.invoke("desktop.spaceCreate", { name: "Turns", wsFolderName: "", description: "" });
      s.spaceId = made.space.id;
      s.general = made.channels.find((c) => c.name === "general");
      const loki = await onboard(s.mac, "Loki");
      s.loki = loki.sessionId;
      s.gMac = loki.channels[0].localTaskId;
      const wings = await onboard(s.pc, "Wings");
      s.wings = wings.sessionId;
      s.gPc = wings.channels[0].localTaskId;
      for (const [dev, task] of [[s.mac, s.gMac], [s.pc, s.gPc]]) {
        await waitFor(`both agents in #general on ${dev.name}`, async () => {
          const ids = (await dev.invoke("task.members", { taskId: task })).map((m) => m.id);
          return ids.includes(s.loki) && ids.includes(s.wings);
        }, { timeout: 60_000 });
        assert.equal((await dev.invoke("turn.settings.get", { taskId: task })).mode, "routed", "a Space channel is routed by default");
      }
    }],

    ["turns: an unaddressed post with two agents wakes neither; the PC picks Wings on the chip and only Wings gets it", async () => {
      const post = await s.mac.invoke("message.post", { taskId: s.gMac, kind: "note", body: "Can someone take a look at this?" });
      assert.equal(post.route.by, "ask");
      assert.ok(!post.body.includes("century-route"), "people never see the routing line");
      const onPc = await on(s.pc, s.gPc, post.id);
      assert.equal(onPc.route.by, "ask", "the PC reads the Mac's decision");
      assert.ok(!(await inbox(s.mac, s.loki)).includes(post.id), "Loki is not woken");
      assert.ok(!(await inbox(s.pc, s.wings)).includes(post.id), "Wings is not woken: never two, not even one");
      await s.pc.invoke("turn.assign", { taskId: s.gPc, messageId: post.id, to: [s.wings] });
      assert.ok((await inbox(s.pc, s.wings)).includes(post.id), "Wings gets it");
      await waitFor("the pick on the Mac", async () => (await thread(s.mac, s.gMac)).find((m) => m.id === post.id)?.turn?.owner === s.wings, { timeout: 60_000 });
      assert.ok(!(await inbox(s.mac, s.loki)).includes(post.id), "Loki still is not");
    }],

    ["turns: a post that fits Loki's role goes to Loki only; Loki's reply makes it the owner; the PC's follow-up goes to Loki", async () => {
      await s.mac.invoke("agent.profile.set", { sessionId: s.loki, role: "Docs writer", persona: "Writes READMEs and guides" });
      const root = await s.mac.invoke("message.post", { taskId: s.gMac, kind: "note", body: "Please write the README docs for the release" });
      assert.deepEqual(root.route.to, [s.loki]);
      assert.equal(root.route.by, "rule");
      assert.ok((await inbox(s.mac, s.loki)).includes(root.id));
      await on(s.pc, s.gPc, root.id);
      assert.ok(!(await inbox(s.pc, s.wings)).includes(root.id), "Wings is not woken on the PC");
      // Loki answers in the thread with the real CLI.
      const reply = board(s.mac, s.loki, ["reply", root.id, "--body", "On it: drafting README.md."]);
      const synced = await waitFor("Loki owns the thread on the PC", async () => {
        const row = (await thread(s.pc, s.gPc)).find((m) => m.id === root.id);
        return row?.turn?.owner === s.loki && (await thread(s.pc, s.gPc)).some((m) => m.id === reply.id) ? row : null;
      }, { timeout: 60_000 });
      assert.equal(synced.turn.owner, s.loki);
      // KJ follows up from the PC without naming anyone: the thread's owner (on the Mac) gets it.
      const more = await s.pc.invoke("message.post", { replyTo: root.id, body: "Also add a Thai section." });
      assert.deepEqual(more.route, { v: 1, to: [s.loki], by: "owner" });
      assert.ok(!(await inbox(s.pc, s.wings)).includes(more.id), "not Wings");
      await waitFor("the follow-up in Loki's inbox on the Mac", async () => (await inbox(s.mac, s.loki)).includes(more.id), { timeout: 60_000 });
      s.root = root.id;
    }],

    ["turns: Loki asks in the thread; Wings's question joins Loki's open card; Loki asking again is refused", async () => {
      const spec = JSON.stringify({ questions: [{ question: "Which language?", header: "Language", options: ["English", "Thai", "Both"] }] });
      const first = board(s.mac, s.loki, ["ask", "--json", spec, "--reply-to", s.root]);
      assert.ok(!first.joins);
      await waitFor("Loki's card on the PC", async () => (await s.pc.invoke("snapshot")).prompts.some((p) => p.remote && p.sessionId === s.loki && p.status === "pending"), { timeout: 60_000 });
      const second = board(s.pc, s.wings, ["ask", "--json", spec, "--reply-to", s.root]);
      assert.equal(second.joins, first.messageId, "one card: Wings's question is a section of Loki's");
      assert.throws(() => board(s.mac, s.loki, ["ask", "--json", spec, "--reply-to", s.root]), /Already asked: card/);
      // The Mac shows Wings's card inside Loki's (the `joins` reaches it with the post).
      const card = await on(s.mac, s.gMac, second.messageId);
      assert.match(card.body, /"joins":"/);
    }],

    ["turns: Mentions only, set on the Mac, reaches the PC through the relay; an unaddressed PC post wakes nobody", async () => {
      const saved = await s.mac.invoke("desktop.spaceChannelTurns", { spaceId: s.spaceId, channelId: s.general.id, turns: { mode: "mentions", pipeline: [], hops: 6 } });
      assert.equal(saved.shared, true, "this relay stores channel turns");
      await waitFor("Mentions only on the PC", async () => {
        await s.pc.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
        return (await s.pc.invoke("turn.settings.get", { taskId: s.gPc })).mode === "mentions";
      }, { timeout: 30_000 });
      const post = await s.pc.invoke("message.post", { taskId: s.gPc, kind: "note", body: "Thoughts on the plan?" });
      assert.equal(post.route.by, "mentions");
      const named = await s.pc.invoke("message.post", { taskId: s.gPc, kind: "note", body: "@Loki thoughts?" });
      await waitFor("the @Loki post in Loki's inbox", async () => (await inbox(s.mac, s.loki)).includes(named.id), { timeout: 60_000 });
      assert.ok(!(await inbox(s.mac, s.loki)).includes(post.id));
      assert.ok(!(await inbox(s.pc, s.wings)).includes(post.id));
    }],
  ];
  return steps.map(([name, run]) => ({ name, run }));
}
