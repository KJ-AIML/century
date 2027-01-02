// A used-up plan is one notice, and its return is no rush (src-tauri/src/store/paused.rs).
//
// "Plan Mac" runs two stand-in `claude`s (never a real provider CLI) in two projects:
// - Ada's turn meets the weekly limit and shows Claude Code's own question about it. Century answers
//   "Stop and wait" for it and pauses Ben too, with one notice and no question for the owner.
// - While paused, another agent's post does not end Ben's `century-board wait`.
// - Their statusLine says a new week began: a second notice, and still nobody starts.
// - The owner starts Ben's project: Ben gets his post, Ada stays. A message to Ada starts Ada, who is
//   told to go on.
// - Century opens again: only the agents of the project used last start.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sleep, targetDir, waitFor } from "./lib.mjs";

const CLAUDE = `#!/usr/bin/env node
const { execFileSync, execFile } = require("node:child_process");
const fs = require("node:fs");
const me = process.env.CENTURY_SESSION_ID || "";
const log = (line) => fs.appendFileSync(process.env.CENTURY_E2E_FIXTURE_LOG, me + " " + line + "\\n");
const board = (a, input) => execFileSync("century-board", a, { encoding: "utf8", input });
const json = (text) => { try { return JSON.parse(text); } catch { return []; } };
const LIMIT = "  \\u23bf  You've hit your weekly limit \\u00b7 resets " + process.env.PLAN_RESETS + "\\r\\n";
let after = 0, menu = false, line = "";
const prompt = () => process.stdout.write("\\r\\n> ");
const handle = (rows) => {
  for (const m of rows) {
    after = Math.max(after, Number(m.seq) || 0);
    if (m.recipientId !== me || m.handled) continue;
    if (String(m.body).includes("(limit)") && !fs.existsSync(process.env.PLAN_BACK)) {
      process.stdout.write("\\x1b[2J\\x1b[H" + LIMIT + "     /usage-credits to request more usage from your admin.\\r\\n\\r\\n  What do you want to do?\\r\\n\\r\\n" +
        "  \\u276f 1. Stop and wait for limit to reset\\r\\n    2. Wait here, then continue automatically\\r\\n    3. Ask your admin for more usage\\r\\n\\r\\n  Enter to confirm \\u00b7 Esc to cancel\\r\\n");
      menu = true;
      log("menu");
      return false;
    }
    board(["reply", m.id, "--body", "Done: " + String(m.body).slice(0, 60)]);
    log("replied " + m.body);
  }
  return true;
};
const wait = () => execFile("century-board", ["wait", "--after", String(after), "--timeout", "5"], { encoding: "utf8" }, (_, out) => { if (handle(json(out || "[]"))) setTimeout(wait, 50); });
log("start");
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on("data", (chunk) => {
  if (menu) {
    log("picked " + JSON.stringify(String(chunk)));
    menu = false;
    process.stdout.write("\\x1b[2J\\x1b[H" + LIMIT);
    return prompt();
  }
  for (const ch of String(chunk)) {
    if (ch !== "\\r" && ch !== "\\n") { line += ch; process.stdout.write(ch); continue; }
    log("typed " + line);
    line = "";
    prompt();
    if (handle(json(board(["inbox"])))) wait();
  }
});
prompt();
if (handle(json(board(["inbox"])))) wait();
`;

export function pausedFlows({ work, startExtra }) {
  const s = {};
  const bin = join(work, "paused-bin"), fixtureLog = join(work, "paused-fixture.log"), planBack = join(work, "plan-is-back");
  const lines = (id) => (existsSync(fixtureLog) ? readFileSync(fixtureLog, "utf8").split("\n") : []).filter((l) => l.startsWith(id + " ")).map((l) => l.slice(id.length + 1));
  const has = (id, text) => lines(id).some((l) => l.includes(text));
  const tomorrow = new Date(Date.now() + 26 * 3600000);
  const resets = `${tomorrow.toLocaleString("en-US", { month: "short" })} ${tomorrow.getDate()} at 9pm`;
  const env = { PATH: bin + ":" + process.env.PATH, CENTURY_E2E_FIXTURE_LOG: fixtureLog, CENTURY_E2E_AUTOSTART_BIN: bin, PLAN_RESETS: resets, PLAN_BACK: planBack };
  const startMac = () => startExtra("Plan Mac", { dir: "paused-mac", env });
  const snap = () => s.mac.invoke("snapshot");
  const names = async () => { const d = await snap(); return d.paused.agents.map((a) => d.sessions.find((x) => x.id === a.sessionId).name).sort(); };
  const ask = (task, id, body) => s.mac.invoke("message.post", { taskId: task, kind: "question", recipientId: id, body });
  const board = (id, args, input) => execFileSync(join(targetDir, "debug", "century-board"), args, { input, encoding: "utf8",
    env: { ...process.env, CENTURY_DB: s.mac.db, CENTURY_BOARD_DB: s.mac.db, CENTURY_SESSION_ID: id } });
  // What Claude Code tells its statusLine command.
  const usage = (id, used, resetsAt) => board(id, ["status-line"], JSON.stringify({ rate_limits: { seven_day: { used_percentage: used, resets_at: resetsAt } } }));
  return [
    ["used-up plan (setup): two Claude stand-ins on call in two projects", async () => {
      // The stand-in is a Node script with a shebang; Windows looks for .exe / .cmd.
      if (process.platform === "win32") { s.skip = true; return; }
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, "claude"), CLAUDE);
      chmodSync(join(bin, "claude"), 0o755);
      s.mac = await startMac();
      for (const [key, name] of [["ada", "Ada"], ["ben", "Ben"]]) {
        const path = join(s.mac.root, key);
        mkdirSync(path, { recursive: true });
        const ws = (await s.mac.invoke("workspace.create", { name: name + "'s", path })).id;
        const task = (await s.mac.invoke("task.create", { workspaceId: ws, title: name + "'s card" })).id;
        const id = (await s.mac.invoke("session.create", { workspaceId: ws, provider: "Claude", mode: "linked", name, inApp: true })).id;
        await s.mac.invoke("task.participate", { taskId: task, sessionId: id, joined: true });
        s[key] = { ws, task, id };
      }
      await waitFor("both on call", async () => has(s.ada.id, "start") && has(s.ben.id, "start"), { timeout: 30_000 });
    }],
    ["used-up plan: one agent at its limit pauses both, with one notice and no question", async () => {
      if (s.skip) return;
      await ask(s.ada.task, s.ada.id, "Ship it (limit)");
      await waitFor("Century's answer to the limit question", async () => has(s.ada.id, "picked"), { timeout: 30_000 });
      const d = await snap();
      assert.deepEqual([d.paused.plans.length, d.paused.plans[0].provider, await names()], [1, "Claude", ["Ada", "Ben"]]);
      assert.equal(new Date(d.paused.plans[0].resetAt).getHours(), 21, "when it resets is read from the line");
      assert.deepEqual(d.prompts.filter((p) => p.status === "pending"), [], "nothing asked");
      await sleep(4_000);
      assert.equal(lines(s.ada.id).filter((l) => l.startsWith("picked")).length, 1, "answered once");
    }],
    ["used-up plan: another agent's post waits; a new week is a second notice and starts nobody", async () => {
      if (s.skip) return;
      const cleo = (await s.mac.invoke("session.create", { workspaceId: s.ben.ws, provider: "Codex", mode: "linked", name: "Cleo", locator: "Terminal" })).id;
      await s.mac.invoke("task.participate", { taskId: s.ben.task, sessionId: cleo, joined: true });
      board(cleo, ["post", s.ben.task, "--kind", "question", "--to", s.ben.id, "--body", "From another agent"]);
      const week = Math.floor(Date.now() / 1000) + 7 * 86400;
      usage(s.ben.id, 100, week - 5 * 86400);
      await sleep(33_000); // Century looks at the plan every half minute.
      usage(s.ben.id, 1, week);
      await waitFor("the plan is back", async () => (await snap()).paused.plans[0]?.backAt > 0, { timeout: 45_000 });
      assert.deepEqual(await names(), ["Ada", "Ben"]);
      assert.ok(!has(s.ben.id, "replied"), "Ben's wait went on past its own time");
      writeFileSync(planBack, "");
    }],
    ["used-up plan: the owner starts one project; a message starts one agent, which goes on", async () => {
      if (s.skip) return;
      await s.mac.invoke("desktop.pausedStart", { account: "Claude", workspaceId: s.ben.ws });
      await waitFor("Ben's answer", async () => has(s.ben.id, "replied From another agent"), { timeout: 40_000 });
      assert.deepEqual(await names(), ["Ada"]);
      assert.ok(!has(s.ada.id, "typed"), "Ada still waits");
      await ask(s.ada.task, s.ada.id, "Go ahead, Ada");
      await waitFor("Ada's answer", async () => has(s.ada.id, "replied Go ahead, Ada"), { timeout: 40_000 });
      assert.ok(has(s.ada.id, "typed Century: your plan has quota again"), lines(s.ada.id).join("\n"));
      await waitFor("the notice is gone", async () => { const { plans, agents } = (await snap()).paused; return !plans.length && !agents.length; });
    }],
    ["used-up plan: opening Century starts the project used last, and the other agent on a message", async () => {
      if (s.skip) return;
      await s.mac.invoke("desktop.projectHere", { workspaceId: s.ben.ws });
      await s.mac.stop();
      s.mac = await startMac();
      const report = await waitFor("the resume report", async () => { const { autostart } = await snap(); return autostart?.state === "done" && autostart; }, { timeout: 60_000 });
      assert.deepEqual([report.restarted.map((x) => x.name), report.waiting], [["Ben"], 1]);
      assert.deepEqual([await names(), (await snap()).paused.plans], [["Ada"], []]);
      await ask(s.ada.task, s.ada.id, "Morning, Ada");
      await waitFor("Ada's start and answer", async () => lines(s.ada.id).filter((l) => l === "start").length === 2 && has(s.ada.id, "replied Morning, Ada"), { timeout: 40_000 });
    }],
  ].map(([name, run]) => ({ name, run }));
}
