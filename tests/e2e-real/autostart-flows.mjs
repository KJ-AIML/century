// Auto-resume on launch (KJ's real use, 2026-12-11; src-tauri/src/controller/autostart.rs).
// After Century.app quit for an update, the agents that were on call came back "Offline ·
// stopped" and @mentions went unanswered until KJ pressed Run in Century again.
//
// A Mac of its own ("Auto Mac") and a PC ("Auto PC") in a Space "Restart" on the shared local
// relay. Every provider CLI is a stand-in in one fixture folder first on the Mac's PATH, and the
// E2E host resumes agents only from that folder (CENTURY_E2E_AUTOSTART_BIN): never a real CLI.
//
// - Cal (Claude, Century's terminal, on call) and Codex-MI (managed Codex) run; Idle (Claude)
//   is ended with End agent; Flaky (Grok) runs but its CLI will exit at once after the restart
//   (not signed in); Pip (Pi) runs but its CLI is uninstalled before the restart.
// - The Mac quits. While it is down the PC asks @Cal. The Mac starts again: Cal and Codex-MI
//   come back by themselves and the window gets one notice; Idle stays stopped; Flaky is tried
//   three times then left Offline with the reason; Pip stops at once (CLI missing).
// - Cal answers the question that came while it was down, and a new @Cal from the PC; Codex-MI
//   answers the PC. A second restart does not try Flaky again.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot, waitFor } from "./lib.mjs";

/**
 * `claude`: on call through century-board, the way the kickoff asks: read the inbox (no cursor),
 * skip rows marked handled (blind user 3 #5: answered or read before a restart), answer each
 * question addressed to it, then wait after the last seq. It remembers nothing across restarts:
 * the board does.
 */
const CLAUDE = `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const { appendFileSync, existsSync } = require("node:fs");
const { join, dirname } = require("node:path");
const me = process.env.CENTURY_SESSION_ID || "";
const log = (line) => appendFileSync(process.env.CENTURY_E2E_FIXTURE_LOG, line + "\\n");
log("start claude " + me);
// Its own conversation: --resume continues it (or exits, when it is gone); its statusLine names it.
const args = process.argv.slice(2);
const resumed = args.includes("--resume") ? args[args.indexOf("--resume") + 1] : "";
log("conversation " + me + " " + JSON.stringify({ resumed, asks: !process.env.CLAUDE_CODE_RESUME_TOKEN_THRESHOLD, said: args.at(-1).slice(0, 130) }));
if (resumed && existsSync(join(dirname(__filename), "claude-forgot"))) {
  console.log("No conversation found with session ID: " + resumed);
  process.exit(1);
}
const conversation = resumed || require("node:crypto").randomUUID();
execFileSync("century-board", ["status-line"], { input: JSON.stringify({ session_id: conversation }) });
log("in " + me + " " + conversation);
if (args.at(-1).includes("century-board handoff")) log("handoff " + me + " " + JSON.stringify(execFileSync("century-board", ["handoff"], { encoding: "utf8" })));
const answered = new Set();
let after = 0;
const handle = (rows) => {
  for (const m of rows) {
    after = Math.max(after, Number(m.seq) || 0);
    if (m.kind !== "question" || m.recipientId !== me || answered.has(m.id) || m.handled) continue;
    answered.add(m.id);
    execFileSync("century-board", ["reply", m.id, "--body", "Back on call: " + m.body.slice(0, 60)]);
    log("replied " + me + " " + m.id);
  }
};
const read = (args) => { try { return JSON.parse(execFileSync("century-board", args, { encoding: "utf8" })); } catch (error) { log("error " + error.message); return []; } };
handle(read(["inbox"]));
const loop = () => { handle(read(["wait", "--after", String(after), "--timeout", "2"])); setTimeout(loop, 50); };
loop();
`;

/** `grok` / `pi`: stay up, or exit at once when the "not signed in" flag file exists. */
const IDLE_CLI = (name) => `#!/usr/bin/env node
const { appendFileSync, existsSync } = require("node:fs");
const { join, dirname } = require("node:path");
appendFileSync(process.env.CENTURY_E2E_FIXTURE_LOG, "start ${name} " + (process.env.CENTURY_SESSION_ID || "") + "\\n");
if (existsSync(join(dirname(__filename), "${name}-signed-out"))) {
  console.log("${name}: not signed in. Run ${name} login.");
  process.exit(1);
}
setInterval(() => {}, 1000);
`;

export function autostartFlows({ relay, work, startExtra }) {
  const s = {};
  const sep = process.platform === "win32" ? ";" : ":";
  const bin = join(work, "autostart-bin");
  const fixtureLog = join(work, "autostart-fixture.log");
  const env = { PATH: bin + sep + process.env.PATH, CENTURY_E2E_FIXTURE_LOG: fixtureLog, CENTURY_E2E_AUTOSTART_BIN: bin, CENTURY_E2E_CODEX_STAND_IN: bin };
  const startMac = () => startExtra("Auto Mac", { dir: "autostart-mac", env });
  const thread = (dev, taskId) => dev.invoke("task.thread", { taskId });
  const members = async (dev, taskId) => (await dev.invoke("task.members", { taskId })).map((m) => m.id);
  const snapshot = (dev) => dev.invoke("snapshot");
  const session = async (dev, id) => (await snapshot(dev)).sessions.find((x) => x.id === id);
  const starts = (what) => (existsSync(fixtureLog) ? readFileSync(fixtureLog, "utf8").split("\n").filter((l) => l === what).length : 0);
  const logged = (prefix) => readFileSync(fixtureLog, "utf8").split("\n").filter((l) => l.startsWith(prefix)).map((l) => l.slice(prefix.length));
  const onboard = (dev, extra) => dev.invoke("desktop.spaceOnboard", {
    spaceId: s.spaceId, pathMode: "default", wsFolderName: "restart-ws", channelIds: [s.general.id],
    credMode: "local", agentMode: "clean", autoBrief: false, ...extra,
  });
  const restartMac = async (between) => {
    const relayId = s.mac.relayId;
    await s.mac.stop();
    if (between) await between();
    s.mac = await startMac();
    await s.mac.restoreRelay(relayId);
    return waitFor("the resume report", async () => {
      const snap = await snapshot(s.mac);
      return snap.autostart?.state === "done" && snap;
    }, { timeout: 60_000 });
  };
  const steps = [
    ["autostart (setup): Cal, Codex-MI, Idle, Flaky and Pip run on the Mac; the PC is in #general", async () => {
      // The stand-ins are Node scripts with a shebang; Windows looks for .exe / .cmd.
      if (process.platform === "win32") { s.skip = true; return; }
      mkdirSync(bin, { recursive: true });
      const put = (name, body) => { writeFileSync(join(bin, name), body); chmodSync(join(bin, name), 0o755); };
      put("claude", CLAUDE);
      put("grok", IDLE_CLI("grok"));
      put("pi", IDLE_CLI("pi"));
      put("codex", `#!/bin/sh\nexec "${process.execPath}" "${join(repoRoot, "tests", "blind", "fake-agent.mjs")}" codex "$@"\n`);
      s.mac = await startMac();
      s.pc = await startExtra("Auto PC", { dir: "autostart-pc" });
      for (const dev of [s.mac, s.pc]) await dev.addRelay();
      const made = await s.mac.invoke("desktop.spaceCreate", { name: "Restart", wsFolderName: "", description: "" });
      s.spaceId = made.space.id;
      s.general = made.channels.find((c) => c.name === "general");
      const cal = await onboard(s.mac, { provider: "Claude", agentName: "Cal" });
      s.cal = cal.sessionId;
      s.gMac = cal.channels[0].localTaskId;
      s.codex = (await onboard(s.mac, { provider: "Codex", agentName: "Codex-MI", codexRun: "cards" })).sessionId;
      const mave = await onboard(s.pc, { provider: "Claude", agentName: "Mave" });
      s.gPc = mave.channels[0].localTaskId;
      const ws = (await session(s.mac, s.cal)).workspaceId;
      // Run in Century, Restart run, and three more agents in Century's terminal.
      await s.mac.invoke("session.runInCentury", { sessionId: s.cal });
      await s.mac.invoke("session.reopen", { sessionId: s.codex });
      const add = async (provider, name) => (await s.mac.invoke("session.create", { workspaceId: ws, provider, mode: "linked", name, inApp: true })).id;
      s.idle = await add("Claude", "Idle");
      s.flaky = await add("Grok", "Flaky");
      s.pip = await add("Pi", "Pip");
      await waitFor("every agent up", async () => {
        const snap = await snapshot(s.mac);
        const live = snap.terminalTasks || [];
        const codex = snap.sessions.find((x) => x.id === s.codex);
        return [s.cal, s.idle, s.flaky, s.pip].every((id) => live.includes("session:" + id)) && ["ready", "review"].includes(codex?.status);
      }, { timeout: 30_000 });
      // A loaded machine starts Node slowly: wait until every stand-in has logged its start.
      await waitFor("the stand-ins started", async () =>
        starts("start claude " + s.cal) === 1 && starts("start claude " + s.idle) === 1
        && starts("start grok " + s.flaky) === 1 && starts("start pi " + s.pip) === 1, { timeout: 30_000 });
      // End agent on Idle: the owner stopped it.
      const { terminalId } = await s.mac.invoke("terminal.open", { taskId: "session:" + s.idle, cols: 120, rows: 32 });
      await s.mac.invoke("terminal.close", { terminalId });
      const profile = await s.mac.invoke("agent.profile.get", { sessionId: s.cal });
      assert.deepEqual([profile.autostart.enabled, profile.autostart.eligible, profile.autostart.running], [true, true, true]);
      assert.equal((await s.mac.invoke("agent.profile.get", { sessionId: s.idle })).autostart.running, false, "End agent is remembered");
      await waitFor("Cal on the PC", async () => (await members(s.pc, s.gPc)).includes(s.cal), { timeout: 40_000 });
      // Blind user 3 #5: Cal answers message N before the quit (its wait goes past it).
      s.before = await s.pc.invoke("message.post", { taskId: s.gPc, kind: "question", recipientId: s.cal, body: "@Cal before the update?" });
      await waitFor("Cal's answer before the quit", async () =>
        (await thread(s.pc, s.gPc)).some((m) => m.replyTo === s.before.id && m.sessionId === s.cal), { timeout: 60_000 });
    }],

    ["autostart: the Mac quits and opens again; Cal and Codex-MI come back on call with one notice; Idle stays stopped", async () => {
      if (s.skip) return;
      assert.equal(starts("start claude " + s.cal), 1);
      const snap = await restartMac(async () => {
        // While the Mac is down: a question for Cal, Flaky's CLI signed out, Pip's CLI uninstalled.
        s.away = await s.pc.invoke("message.post", { taskId: s.gPc, kind: "question", recipientId: s.cal, body: "@Cal did you miss this one?" });
        writeFileSync(join(bin, "grok-signed-out"), "");
        rmSync(join(bin, "pi"));
      });
      const report = snap.autostart;
      assert.deepEqual(report.restarted.map((x) => x.name).sort(), ["Cal", "Codex-MI"], JSON.stringify(report));
      assert.deepEqual(report.failed.map((x) => x.name).sort(), ["Flaky", "Pip"], JSON.stringify(report));
      assert.ok(!JSON.stringify(report).includes("Idle"), "End agent keeps it stopped");
      assert.ok((snap.terminalTasks || []).includes("session:" + s.cal), "Cal runs in Century's terminal again");
      assert.ok(!(snap.terminalTasks || []).includes("session:" + s.idle));
      await waitFor("Cal's stand-in started again", async () => starts("start claude " + s.cal) === 2, { timeout: 20_000 });
      assert.equal(starts("start claude " + s.idle), 1);
      await waitFor("Codex-MI ready", async () => ["ready", "review"].includes((await session(s.mac, s.codex))?.status), { timeout: 30_000 });
      // It continues the conversation it was in, and is told so; Claude asks no question first.
      const [first, second] = logged(`conversation ${s.cal} `).map((l) => JSON.parse(l));
      const [was] = logged(`in ${s.cal} `);
      assert.equal(first.resumed, "", "the owner's start is a new conversation");
      assert.equal(second.resumed, was);
      assert.equal(second.asks, false);
      assert.match(second.said, /^Century was closed and opened again, and this is your own earlier conversation, continued\./);
      // Same profile and session: the run still knows the agent and its card.
      assert.equal((await session(s.mac, s.cal)).runner, "in_app");
    }],

    ["autostart: a CLI that exits at once is tried three times, then Offline with why; a missing CLI stops at once", async () => {
      if (s.skip) return;
      await waitFor("three tries of Flaky", async () => starts("start grok " + s.flaky) === 4, { timeout: 10_000 }).catch(() => {});
      assert.equal(starts("start grok " + s.flaky), 4, "one start before the quit, three tries after");
      assert.equal(starts("start pi " + s.pip), 1, "no try without the CLI");
      const snap = await snapshot(s.mac);
      const flaky = snap.sessions.find((x) => x.id === s.flaky);
      assert.equal(flaky.status, "stopped");
      assert.match(flaky.statusReason, /Grok closed right after it started\. Last output: .*not signed in.*Gave up after 3 tries\..*Run in Century/s);
      const pip = snap.sessions.find((x) => x.id === s.pip);
      assert.match(pip.statusReason, /Pi was not found on this device/);
      assert.ok(!pip.statusReason.includes("Gave up"), pip.statusReason);
      assert.match((await s.mac.invoke("agent.profile.get", { sessionId: s.flaky })).autostart.reason, /Gave up after 3 tries/);
    }],

    ["autostart: Cal answers the question that came while the Mac was down, then a new @Cal; Codex-MI answers the PC", async () => {
      if (s.skip) return;
      const answer = await waitFor("Cal's answer to the question from while it was down", async () =>
        (await thread(s.pc, s.gPc)).find((m) => m.replyTo === s.away.id && m.sessionId === s.cal), { timeout: 60_000 });
      assert.equal(answer.body, "Back on call: @Cal did you miss this one?");
      const asked = await s.pc.invoke("message.post", { taskId: s.gPc, kind: "question", recipientId: s.cal, body: "@Cal still there after the update?" });
      await waitFor("Cal's answer on the PC", async () =>
        (await thread(s.pc, s.gPc)).find((m) => m.replyTo === asked.id && m.sessionId === s.cal), { timeout: 60_000 });
      const toCodex = await s.pc.invoke("message.post", { taskId: s.gPc, kind: "question", recipientId: s.codex, body: "@Codex-MI back too?" });
      const reply = await waitFor("Codex-MI's answer on the PC", async () =>
        (await thread(s.pc, s.gPc)).find((m) => m.replyTo === toCodex.id && m.sessionId === s.codex), { timeout: 60_000 });
      assert.match(reply.body, /back too\?/);
      assert.doesNotMatch(reply.body, /^On it:/, "a short answer, not an echo");
      // Blind user 3 #5: after the restart nobody answered message N again (the board marks it
      // handled; the stand-ins remember nothing).
      const before = (await thread(s.mac, s.gMac)).filter((m) => m.replyTo === s.before.id);
      assert.equal(before.length, 1, JSON.stringify(before.map((m) => m.body)));
      assert.equal(readFileSync(fixtureLog, "utf8").split("\n").filter((l) => l === "replied " + s.cal + " " + s.before.id).length, 1);
    }],

    ["autostart: a conversation that is gone is not tried twice; Cal starts a new one with a summary, and the next restart continues that one", async () => {
      if (s.skip) return;
      writeFileSync(join(bin, "claude-forgot"), "");
      let snap = await restartMac();
      assert.ok(snap.autostart.restarted.some((x) => x.name === "Cal"), JSON.stringify(snap.autostart));
      const [gone, fresh] = logged(`conversation ${s.cal} `).slice(2).map((l) => JSON.parse(l));
      assert.equal(gone.resumed, logged(`in ${s.cal} `)[0]);
      assert.equal(fresh.resumed, "");
      assert.match(fresh.said, /^Century was closed and opened again, and your earlier conversation could not be continued/);
      const summary = await waitFor("Cal reads the summary", async () => logged(`handoff ${s.cal} `)[0], { timeout: 20_000 });
      assert.match(summary, /still there after the update/, "what was said on its card before");
      rmSync(join(bin, "claude-forgot"));
      const now = logged(`in ${s.cal} `).at(-1);
      snap = await restartMac();
      assert.equal(JSON.parse(logged(`conversation ${s.cal} `).at(-1)).resumed, now);
      s.calStarts = starts("start claude " + s.cal);
    }],

    ["autostart: the next launch does not try the agent it gave up on; turning the setting off keeps Cal stopped", async () => {
      if (s.skip) return;
      await s.mac.invoke("agent.profile.set", { sessionId: s.cal, autostart: false });
      const snap = await restartMac();
      assert.deepEqual(snap.autostart.restarted.map((x) => x.name), ["Codex-MI"], JSON.stringify(snap.autostart));
      assert.deepEqual(snap.autostart.failed, []);
      assert.equal(starts("start grok " + s.flaky), 4, "no new tries");
      assert.equal(starts("start claude " + s.cal), s.calStarts, "the setting is off");
      // Cal ran when the Mac quit, so opening it by hand continues its conversation too.
      const was = logged(`in ${s.cal} `).at(-1);
      await s.mac.invoke("session.runInCentury", { sessionId: s.cal });
      await waitFor("Cal continued by hand", async () => starts("start claude " + s.cal) === s.calStarts + 1
        && JSON.parse(logged(`conversation ${s.cal} `).at(-1)).resumed === was, { timeout: 20_000 });
      // Run in Century by hand starts it again and clears the reason.
      rmSync(join(bin, "grok-signed-out"));
      await s.mac.invoke("session.runInCentury", { sessionId: s.flaky });
      await waitFor("Flaky running", async () => ((await snapshot(s.mac)).terminalTasks || []).includes("session:" + s.flaky), { timeout: 20_000 });
      assert.equal((await session(s.mac, s.flaky)).statusReason ?? null, null);
    }],
  ];
  return steps.map(([name, run]) => ({ name, run }));
}
