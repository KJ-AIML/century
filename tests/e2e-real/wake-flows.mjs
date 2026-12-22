// On-call wake (KJ's real use, 2026-12-22; src-tauri/src/controller/oncall_wake.rs). Claude-Mac
// ran `century-board wait` for 30 minutes, then its Claude turn ended and it sat at its prompt;
// Claude-EH's question #1584 imported fine but nobody woke it, and the window said "Thinking /
// replying…" the whole time.
//
// "Wake Mac" runs a stand-in `claude` in Century's terminal (never a real provider CLI) that
// answers its inbox, runs one short wait, then returns to an idle prompt for good (stops calling
// wait), like a CLI whose turn ended. "Wake PC" @mentions it in #general through the relay:
// - while it sits idle the window does not say it is replying;
// - Century types its one fixed nudge line (no message text) and Enter; the stand-in runs
//   century-board inbox and the PC gets the answer;
// - at most one nudge per 2 minutes (and per newest post: the unit tests cover that).
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sleep, waitFor } from "./lib.mjs";

const NUDGE = "Century: new board messages for you. Run century-board inbox, handle the rows not marked handled, then go back on call with century-board wait --after SEQ --timeout 600 and keep waiting.";

const CLAUDE = `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const me = process.env.CENTURY_SESSION_ID || "";
const log = (line) => fs.appendFileSync(process.env.CENTURY_E2E_FIXTURE_LOG, line + "\\n");
const board = (a) => execFileSync("century-board", a, { encoding: "utf8" });
const json = (text) => { try { return JSON.parse(text); } catch { return []; } };
let after = 0;
const handle = (rows) => {
  for (const m of rows) {
    after = Math.max(after, Number(m.seq) || 0);
    if (m.recipientId !== me || m.handled || String(m.body).includes("(no answer)")) continue;
    board(["reply", m.id, "--body", "Stand-in answer to: " + String(m.body).slice(0, 60)]);
    log("replied " + m.id);
  }
};
const prompt = () => process.stdout.write("\\r\\n> ");
log("start " + me);
handle(json(board(["inbox"])));
handle(json(board(["wait", "--after", String(after), "--timeout", "3"])));
log("idle");
prompt();
// Its turn is over: it waits at its prompt for typed input, like a CLI.
if (process.stdin.isTTY) process.stdin.setRawMode(true);
let line = "";
process.stdin.on("data", (chunk) => {
  for (const ch of String(chunk)) {
    if (ch === "\\r" || ch === "\\n") {
      log("typed " + line);
      if (line.includes("century-board inbox")) handle(json(board(["inbox"])));
      line = "";
      prompt();
    } else {
      line += ch;
      process.stdout.write(ch);
    }
  }
});
`;

export function wakeFlows({ work, startExtra }) {
  const s = {};
  const sep = process.platform === "win32" ? ";" : ":";
  const bin = join(work, "wake-bin");
  const fixtureLog = join(work, "wake-fixture.log");
  const lines = () => (existsSync(fixtureLog) ? readFileSync(fixtureLog, "utf8").split("\n") : []);
  const typed = () => lines().filter((l) => l.startsWith("typed "));
  const ask = (body) => s.pc.invoke("message.post", { taskId: s.gPc, kind: "question", recipientId: s.cal, body });
  const answer = (q, timeout) => waitFor(`the answer to ${q.body}`, async () =>
    (await s.pc.invoke("task.thread", { taskId: s.gPc })).find((m) => m.sessionId === s.cal && m.body.includes(q.body.slice(0, 30))), { timeout });
  const mine = async () => (await s.mac.invoke("snapshot")).sessions.find((x) => x.id === s.cal);
  const steps = [
    ["on-call wake (setup): a stand-in Claude on call in Century's terminal on the Mac, a PC in the same Space", async () => {
      // The stand-in is a Node script with a shebang; Windows looks for .exe / .cmd.
      if (process.platform === "win32") { s.skip = true; return; }
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, "claude"), CLAUDE);
      chmodSync(join(bin, "claude"), 0o755);
      s.mac = await startExtra("Wake Mac", { dir: "wake-mac", env: { PATH: bin + sep + process.env.PATH, CENTURY_E2E_FIXTURE_LOG: fixtureLog } });
      s.pc = await startExtra("Wake PC", { dir: "wake-pc" });
      for (const dev of [s.mac, s.pc]) await dev.addRelay();
      const made = await s.mac.invoke("desktop.spaceCreate", { name: "Wake", wsFolderName: "", description: "" });
      const general = made.channels.find((c) => c.name === "general");
      const onboard = (dev, extra) => dev.invoke("desktop.spaceOnboard", {
        spaceId: made.space.id, pathMode: "default", wsFolderName: "wake-ws", channelIds: [general.id], credMode: "local", agentMode: "clean", autoBrief: true, ...extra,
      });
      s.cal = (await onboard(s.mac, { provider: "Claude", agentName: "WakeCal" })).sessionId;
      s.gPc = (await onboard(s.pc, { provider: "Claude", agentName: "PcView" })).channels[0].localTaskId;
      await s.mac.invoke("session.runInCentury", { sessionId: s.cal });
      await waitFor("WakeCal on the PC", async () => (await s.pc.invoke("task.members", { taskId: s.gPc })).some((m) => m.id === s.cal), { timeout: 60_000 });
      await waitFor("the stand-in went idle", async () => lines().includes("idle"), { timeout: 30_000 });
    }],
    ["on-call wake: an idle terminal agent is not 'replying'; Century types one fixed line and the PC's @mention gets answered", async () => {
      if (s.skip) return;
      // Its turn ended a while ago: the terminal has been quiet for longer than Century's 8 s.
      await sleep(10_000);
      const q = await ask("@WakeCal are you still there? (asked after its turn ended)");
      // Imported on the Mac; while it sits idle (quiet terminal, no wait) it is not "Thinking / replying…".
      const row = await waitFor("the question on the Mac, its terminal quiet", async () => { const x = await mine(); return x?.pendingInbox && x; }, { timeout: 30_000 });
      assert.equal(row.listening, false);
      assert.equal(row.awaitingReply, undefined, "a quiet terminal outside a wait is idle, not thinking");
      assert.equal(row.status, "connected");
      assert.deepEqual(typed(), [], "no nudge before the post is 15 s old");
      const got = await answer(q, 60_000);
      assert.match(got.body, /^Stand-in answer to: @WakeCal are you still there/);
      assert.deepEqual(typed(), ["typed " + NUDGE], "one fixed line, no message text");
      await waitFor("the wake row cleared", async () => !(await mine()).pendingInbox, { timeout: 10_000 });
    }],
    ["on-call wake: rate limited: a post it reads but leaves unanswered is not nudged again within 2 minutes", async () => {
      if (s.skip) return;
      const q = await ask("@WakeCal FYI only (no answer)");
      await waitFor("the post on the Mac, unhandled", async () => (await mine())?.pendingInbox, { timeout: 30_000 });
      await sleep(25_000);
      assert.equal(typed().length, 1, "one nudge so far: " + typed().join(" | "));
      assert.ok(!(await s.pc.invoke("task.thread", { taskId: s.gPc })).some((m) => m.replyTo === q.id));
    }],
  ];
  return steps.map(([name, run]) => ({ name, run }));
}
