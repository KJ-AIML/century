// KJ's live session, 2026-12-11 (Mac "KJCTs-MacBook-Air.local" + Windows PC "SAM", Spaces MIB
// and CE). Two fresh devices of their own (Mac and PC) in a Space "Century", on the shared
// local relay, so nothing here depends on the main flows' state.
//
// - bug 1: the PC joins later and @mentions the Mac's managed Codex; posts cross both ways. A
//   PC whose agent was deleted kept its posts on the PC without a word, and re-joining failed
//   every sync because the room still listed the deleted agent.
// - bug 2: the Mac hid the PC's agent (Agy-MI) although #general still listed it.
// - bug 3: a pre-fix half onboarding of #dev-macos-win blocked every later join with "This
//   group already has a different host or local room binding."
// - bug 5: a Claude agent from a Space onboarding was "Tracked" and never answered @mentions;
//   Run in Century starts its CLI (a fixture here, never a real one) on call for the board.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { waitFor } from "./lib.mjs";

/** A stand-in `claude`: on call through century-board, it answers every question in its inbox. */
const FIXTURE = `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const { appendFileSync } = require("node:fs");
const me = process.env.CENTURY_SESSION_ID || "";
const log = (line) => appendFileSync(process.env.CENTURY_E2E_FIXTURE_LOG, line + "\\n");
log("start " + me + " kickoff=" + process.argv.slice(2).some((a) => a.includes("on call for your task board")));
const answered = new Set();
const tick = () => {
  try {
    const rows = JSON.parse(execFileSync("century-board", ["inbox"], { encoding: "utf8" }));
    for (const m of rows) {
      if (m.kind !== "question" || m.sessionId === me || answered.has(m.id)) continue;
      answered.add(m.id);
      execFileSync("century-board", ["reply", m.id, "--body", "Cal on call: " + m.body.slice(0, 60)]);
      log("replied " + m.id);
    }
  } catch (error) { log("error " + error.message); }
};
setInterval(tick, 600);
tick();
`;

export function liveFixFlows({ relay, work, startExtra }) {
  const s = {};
  const bin = join(work, "fixture-bin");
  const fixtureLog = join(work, "fixture-claude.log");
  const macEnv = { PATH: bin + (process.platform === "win32" ? ";" : ":") + process.env.PATH, CENTURY_E2E_FIXTURE_LOG: fixtureLog };
  const startMac = () => startExtra("KJ Mac", { dir: "live-kj-mac", env: macEnv });
  const startPc = () => startExtra("SAM", { dir: "live-sam" });
  const thread = (dev, taskId) => dev.invoke("task.thread", { taskId });
  const members = async (dev, taskId) => (await dev.invoke("task.members", { taskId })).map((m) => m.id);
  const session = async (dev, id) => (await dev.invoke("snapshot")).sessions.find((x) => x.id === id);
  const onboard = (dev, extra) => dev.invoke("desktop.spaceOnboard", {
    spaceId: s.spaceId, pathMode: "default", wsFolderName: "century-ws", channelIds: [s.general.id],
    credMode: "local", agentMode: "clean", autoBrief: true, ...extra,
  });
  const restart = async (key, start, edit) => {
    const relayId = s[key].relayId;
    await s[key].stop();
    if (edit) {
      const db = new DatabaseSync(s[key].db);
      try { edit(db); } finally { db.close(); }
    }
    s[key] = await start();
    await s[key].restoreRelay(relayId);
  };
  const restartMac = (edit) => restart("mac", startMac, edit);
  const restartPc = (edit) => restart("pc", startPc, edit);

  return [
    ["live (setup): KJ's Mac sets up Space Century with Cal (Claude) and Codex-MI; the PC joins later", async () => {
      mkdirSync(bin, { recursive: true });
      const fixture = join(bin, "claude");
      writeFileSync(fixture, FIXTURE);
      chmodSync(fixture, 0o755);
      s.mac = await startMac();
      s.pc = await startPc();
      for (const dev of [s.mac, s.pc]) await dev.addRelay();
      const made = await s.mac.invoke("desktop.spaceCreate", { name: "Century", wsFolderName: "", description: "" });
      s.spaceId = made.space.id;
      s.general = made.channels.find((c) => c.name === "general");
      s.dev = made.channels.find((c) => c.name === "dev-macos-win");
      const cal = await onboard(s.mac, { provider: "Claude", agentName: "Cal" });
      s.cal = cal.sessionId;
      s.gMac = cal.channels[0].localTaskId;
      // Bug 5: the clean Claude agent runs in Century's terminal, not "Tracked".
      const row = await session(s.mac, s.cal);
      assert.equal(row.runner, "in_app", JSON.stringify(row));
      const codex = await onboard(s.mac, { provider: "Codex", agentName: "Codex-MI", autoBrief: false, codexRun: "cards" });
      s.codex = codex.sessionId;
      assert.equal(codex.channels[0].localTaskId, s.gMac, "one #general card on the Mac");
      // A managed run nobody started yet says so (offline, Restart run), not "Starting".
      assert.equal((await session(s.mac, s.codex)).status, "offline");
      await s.mac.invoke("message.post", { taskId: s.gMac, body: "Mac is set up.", kind: "note" });
      const mave = await onboard(s.pc, { provider: "Claude", agentName: "Mave", pathMode: "custom", customBase: join(work, "sam-d-drive") });
      s.mave = mave.sessionId;
      s.gPc = mave.channels[0].localTaskId;
      await waitFor("Codex-MI and Cal on the PC", async () => {
        const ids = await members(s.pc, s.gPc);
        return ids.includes(s.codex) && ids.includes(s.cal);
      }, { timeout: 40_000 });
    }],

    ["live (bug 1): the PC @mentions the Mac's managed Codex-MI; it lands in its queue; Mac to PC works too", async () => {
      await s.pc.invoke("message.post", { taskId: s.gPc, kind: "question", recipientId: s.codex, body: "@Codex-MI hello from SAM" });
      const got = await waitFor("the PC's @mention on the Mac", async () =>
        (await thread(s.mac, s.gMac)).find((m) => m.body === "@Codex-MI hello from SAM"), { timeout: 40_000 });
      assert.equal(got.recipientId, s.codex);
      assert.equal(got.author, "You · SAM");
      // The Mac reads the room once per local agent link, in parallel: Cal's link can show the
      // post on the card a moment before Codex-MI's link delivers it to Codex-MI.
      await waitFor("delivered to Codex-MI on the Mac", async () =>
        (await s.mac.invoke("session.inbox", { sessionId: s.codex })).some((m) => m.id === got.id), { timeout: 15_000 });
      await s.mac.invoke("message.post", { taskId: s.gMac, kind: "question", recipientId: s.mave, body: "@Mave hello from the Mac" });
      await waitFor("the Mac's @mention in Mave's inbox on the PC", async () =>
        (await s.pc.invoke("session.inbox", { sessionId: s.mave })).find((m) => m.body === "@Mave hello from the Mac"), { timeout: 40_000 });
    }],

    ["live (bug 5): Run in Century starts Cal's CLI on call; @Cal from the PC gets an answer", async () => {
      const tracked = await s.mac.invoke("session.create", {
        workspaceId: (await session(s.mac, s.cal)).workspaceId, provider: "Claude", mode: "linked", name: "Tracked", locator: "iTerm",
      });
      assert.equal(tracked.runner, "external");
      await assert.rejects(s.mac.invoke("session.runInCentury", { sessionId: s.codex }), /Restart run/);
      // The fixture CLI is a Node script with a shebang; Windows looks for claude.exe / .cmd.
      if (process.platform === "win32") return;
      const run = await s.mac.invoke("session.runInCentury", { sessionId: s.cal });
      assert.equal(run.taskId, "session:" + s.cal);
      await waitFor("the fixture CLI to start on call", async () =>
        existsSync(fixtureLog) && readFileSync(fixtureLog, "utf8").includes(`start ${s.cal} kickoff=true`), { timeout: 20_000 });
      await s.pc.invoke("message.post", { taskId: s.gPc, kind: "question", recipientId: s.cal, body: "@Cal are you there?" });
      await waitFor("Cal's answer on the PC", async () =>
        (await thread(s.pc, s.gPc)).find((m) => m.body === "Cal on call: @Cal are you there?" && m.sessionId === s.cal), { timeout: 60_000 });
      await s.mac.invoke("session.runInCentury", { sessionId: tracked.id }).catch(() => {});
      assert.equal((await session(s.mac, tracked.id)).runner, "in_app", "a tracked Claude runs in Century from now on");
    }],

    ["live (bug 2): the Mac cannot hide the PC's live agent; one hidden by an earlier build comes back at start", async () => {
      await waitFor("Mave on the Mac", async () => (await members(s.mac, s.gMac)).includes(s.mave), { timeout: 40_000 });
      await assert.rejects(s.mac.invoke("session.delete", { sessionId: s.mave }), /runs on SAM/);
      assert.ok((await members(s.mac, s.gMac)).includes(s.mave));
      await restartMac((db) => {
        // KJ's board: Agy-MI hidden (deleted_sessions) and off its card although #general lists it.
        db.prepare("DELETE FROM task_participants WHERE session_id=?").run(s.mave);
        db.prepare("INSERT OR IGNORE INTO deleted_sessions(session_id, deleted_at) VALUES(?, 1)").run(s.mave);
        db.prepare("UPDATE sessions SET status='stopped' WHERE id=?").run(s.mave);
      });
      assert.ok((await members(s.mac, s.gMac)).includes(s.mave), "back on #general as soon as the Mac starts");
      assert.ok(await session(s.mac, s.mave), "back in the agent lists");
    }],

    ["live (bug 1): a PC whose agent left #general refuses a post instead of keeping it silently", async () => {
      // What an earlier build did on SAM: the agent deleted on the PC only; #general on the
      // relay still lists it.
      await restartPc((db) => {
        db.prepare("DELETE FROM task_participants WHERE session_id=?").run(s.mave);
        db.prepare("INSERT OR IGNORE INTO deleted_sessions(session_id, deleted_at) VALUES(?, 1)").run(s.mave);
        db.prepare("UPDATE sessions SET status='stopped' WHERE id=?").run(s.mave);
      });
      await assert.rejects(
        s.pc.invoke("message.post", { taskId: s.gPc, kind: "question", recipientId: s.codex, body: "@Codex-MI lost?" }),
        /No agent on this device is in #general[\s\S]*Join #general/,
      );
      assert.ok(!(await thread(s.pc, s.gPc)).some((m) => m.body === "@Codex-MI lost?"));
      const ws = (await s.pc.invoke("snapshot")).workspaces.find((w) => w.name === "Century");
      const again = await s.pc.invoke("session.create", { workspaceId: ws.id, provider: "Claude", mode: "linked", name: "Mave-2", locator: "SAM terminal" });
      s.mave2 = again.id;
      // The room still lists the deleted Mave: that used to fail every sync of the new link
      // ("Remote ID conflicts with a local session").
      await s.pc.invoke("desktop.spaceJoinChannel", { spaceId: s.spaceId, channelId: s.general.id, sessionId: s.mave2 });
      await s.pc.invoke("message.post", { taskId: s.gPc, kind: "question", recipientId: s.codex, body: "@Codex-MI after rejoining" });
      await waitFor("the post on the Mac", async () =>
        (await thread(s.mac, s.gMac)).find((m) => m.body === "@Codex-MI after rejoining"), { timeout: 40_000 });
      // Deleting an agent in the app now also takes it out of its channels on the relay.
      const gone = await s.pc.invoke("session.create", { workspaceId: ws.id, provider: "Claude", mode: "linked", name: "Short-lived", locator: "SAM terminal" });
      await s.pc.invoke("desktop.spaceJoinChannel", { spaceId: s.spaceId, channelId: s.general.id, sessionId: gone.id });
      await waitFor("Short-lived on the Mac", async () => (await members(s.mac, s.gMac)).includes(gone.id), { timeout: 40_000 });
      await s.pc.invoke("session.delete", { sessionId: gone.id });
      const listed = await relay.api("GET", `/v1/spaces/${s.spaceId}/channels/${s.general.id}/members`);
      const pcAgents = listed.devices.find((d) => d.deviceName === "SAM")?.agents || [];
      assert.ok(!pcAgents.some((a) => a.id === gone.id && a.inChannel), JSON.stringify(pcAgents));
    }],

    ["live (bug 3): a half-onboarded #dev-macos-win on the Mac is repaired at start and the join works", async () => {
      const gone = join(s.mac.root, "data", "team-invites", "gone.json");
      await restartMac((db) => {
        const ws = db.prepare("SELECT workspace_id AS id FROM tasks WHERE id=?").get(s.gMac).id;
        db.prepare("INSERT INTO tasks(id, workspace_id, title, goal, stage, updated_at) VALUES('a698fd51-stale', ?, '#dev-macos-win · Century', '', 'open', 1)").run(ws);
        db.prepare("INSERT INTO task_participants(task_id, session_id) VALUES('a698fd51-stale', ?)").run(s.codex);
        db.prepare(`INSERT INTO team_links(task_id, session_id, host_task, invite_path, start_seq, live_after, last_error)
          VALUES('a698fd51-stale', ?, ?, ?, 0, 0, 'Could not read the selected invitation: No such file or directory (os error 2)')`)
          .run(s.codex, s.dev.roomId, gone);
        db.exec("PRAGMA foreign_keys=OFF");
        db.prepare("INSERT INTO local_space_channels(space_id, channel_id, local_task_id, room_id, kind) VALUES(?, ?, 'adef0c95-gone', ?, 'chat')")
          .run(s.mac.localSpaceId(s.spaceId), s.dev.id, s.dev.roomId);
      });
      const joined = await s.mac.invoke("desktop.spaceJoinChannel", { spaceId: s.spaceId, channelId: s.dev.id, sessionId: s.codex });
      assert.equal(joined.localTaskId, "a698fd51-stale", "the card that held the room keeps the channel");
      const onPc = await s.pc.invoke("desktop.spaceJoinChannel", { spaceId: s.spaceId, channelId: s.dev.id, sessionId: s.mave2 });
      await s.pc.invoke("message.post", { taskId: onPc.localTaskId, body: "parity build is green", kind: "note" });
      await waitFor("#dev-macos-win post on the Mac", async () =>
        (await thread(s.mac, joined.localTaskId)).find((m) => m.body === "parity build is green"), { timeout: 40_000 });
    }],
  ].map(([name, run]) => ({ name, run }));
}
