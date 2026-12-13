// Context care (KJ's real use, 2026-12-13; src-tauri/src/controller/context_care.rs). Agents stay
// On call for hours and every `century-board wait` return adds context; when Claude's context
// filled up it stopped answering.
//
// Claude Code and Codex compact their own context: Century only shows a read-only meter and is the
// safety net when a CLI stops because its context is full.
//
// "Ctx Mac" runs two stand-in CLIs in Century's terminal (never a real provider CLI):
// - `claude` reads the per-session `--settings` file Century passes and calls its statusLine
//   command (`century-board status-line`) with Claude Code's JSON, its context rising 10% per
//   answer. The meter follows it to 90%, and Century never types into the agent.
// - `grok` dies with "context limit" on its first question. Century shows it "Stopped · context
//   full"; Restart with summary starts it fresh with the same session: it reads its handoff,
//   answers the question that killed it (the cursor kept it unhandled) and the next @mention.
// Also: `century-board wait` shortens a long body and `century-board read ID` gives it in full.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { targetDir, waitFor } from "./lib.mjs";

/** Shared by both stand-ins: the board through century-board, a log line per event. */
const COMMON = `
const { execFileSync, spawn } = require("node:child_process");
const fs = require("node:fs");
const me = process.env.CENTURY_SESSION_ID || "";
const log = (line) => fs.appendFileSync(process.env.CENTURY_E2E_FIXTURE_LOG, line + "\\n");
const args = process.argv.slice(2);
const kickoff = args[args.length - 1] || "";
const board = (a, input) => execFileSync("century-board", a, { encoding: "utf8", input });
const json = (text) => { try { return JSON.parse(text); } catch { return []; } };
let after = 0;
const answered = new Set();
`;

const CLAUDE = `#!/usr/bin/env node
${COMMON}
const settingsArg = args.find((a) => a.startsWith("--settings="));
const settings = settingsArg ? JSON.parse(fs.readFileSync(settingsArg.slice("--settings=".length), "utf8")) : {};
const statusLine = settings.statusLine && settings.statusLine.command;
let pct = 40;
const report = () => {
  if (!statusLine) return log("no statusLine");
  const payload = { session_id: "stand-in", model: { id: "stand-in" }, context_window: { context_window_size: 200000,
    total_input_tokens: pct * 2000, current_usage: { input_tokens: 1000, output_tokens: 10, cache_creation_input_tokens: 0, cache_read_input_tokens: pct * 2000 - 1000 },
    used_percentage: pct, remaining_percentage: 100 - pct } };
  try { const out = execFileSync("/bin/sh", ["-c", statusLine], { input: JSON.stringify(payload), encoding: "utf8" }); process.stdout.write(out.trim() + "\\r\\n"); }
  catch (e) { log("statusLine failed " + e.message); }
};
log("start claude " + me);
let waiter = null, paused = false;
const handle = (rows) => {
  for (const m of rows) {
    after = Math.max(after, Number(m.seq) || 0);
    if (m.kind !== "question" || m.recipientId !== me || answered.has(m.id) || m.handled) continue;
    answered.add(m.id);
    pct = Math.min(99, pct + 10);
    board(["reply", m.id, "--body", "Answered at context " + pct + "%"]);
    log("replied " + m.id + " at " + pct);
    report();
  }
};
const loop = () => {
  if (paused) return;
  waiter = spawn("century-board", ["wait", "--after", String(after), "--timeout", "2"], { stdio: ["ignore", "pipe", "ignore"] });
  let out = "";
  waiter.stdout.on("data", (d) => (out += d));
  waiter.on("close", () => { waiter = null; if (paused) return; handle(json(out)); setTimeout(loop, 50); });
};
// Anything Century types into the agent is logged (it should type nothing).
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.on("data", (chunk) => log("typed " + JSON.stringify(String(chunk)).slice(0, 80)));
report();
handle(json(board(["inbox"])));
loop();
`;

const GROK = `#!/usr/bin/env node
${COMMON}
const fresh = kickoff.includes("century-board handoff");
log("start grok " + me + (fresh ? " fresh" : ""));
if (fresh) log("handoff " + board(["handoff"]).replace(/\\s+/g, " ").slice(0, 3000));
const handle = (rows) => {
  for (const m of rows) {
    if (m.kind !== "question" || m.recipientId !== me || answered.has(m.id) || m.handled) { after = Math.max(after, Number(m.seq) || 0); continue; }
    if (!fresh) {
      // Its context is full: the question kills it (it never read past it).
      process.stdout.write("Error: context limit reached. Start a new session.\\r\\n");
      log("died on " + m.id);
      setTimeout(() => process.exit(1), 200);
      return false;
    }
    after = Math.max(after, Number(m.seq) || 0);
    answered.add(m.id);
    board(["reply", m.id, "--body", "Fresh session answering: " + m.body.slice(0, 40)]);
    log("replied " + m.id);
  }
  return true;
};
if (handle(json(board(["inbox"])))) {
  const loop = () => { if (handle(json(board(["wait", "--after", String(after), "--timeout", "2"])))) setTimeout(loop, 50); };
  loop();
}
`;

export function contextFlows({ work, startExtra }) {
  const s = {};
  const sep = process.platform === "win32" ? ";" : ":";
  const bin = join(work, "context-bin");
  const fixtureLog = join(work, "context-fixture.log");
  const lines = () => (existsSync(fixtureLog) ? readFileSync(fixtureLog, "utf8").split("\n") : []);
  const has = (re) => lines().some((l) => re.test(l));
  const session = async (id) => (await s.mac.invoke("snapshot")).sessions.find((x) => x.id === id);
  const ask = (taskId, id, body) => s.mac.invoke("message.post", { taskId, kind: "question", recipientId: id, body });
  const replied = (taskId, q) => waitFor(`a reply to ${q.body}`, async () =>
    (await s.mac.invoke("task.thread", { taskId })).find((m) => m.replyTo === q.id), { timeout: 30_000 });
  const steps = [
    ["context care (setup): a Claude and a Grok stand-in on call in Century's terminal", async () => {
      // The stand-ins are Node scripts with a shebang; Windows looks for .exe / .cmd.
      if (process.platform === "win32") { s.skip = true; return; }
      mkdirSync(bin, { recursive: true });
      const put = (name, body) => { writeFileSync(join(bin, name), body); chmodSync(join(bin, name), 0o755); };
      put("claude", CLAUDE);
      put("grok", GROK);
      s.mac = await startExtra("Ctx Mac", { dir: "context-mac", env: { PATH: bin + sep + process.env.PATH, CENTURY_E2E_FIXTURE_LOG: fixtureLog } });
      const ws = await s.mac.invoke("workspace.create", { name: "Ctx", path: s.mac.root });
      s.task = (await s.mac.invoke("task.create", { workspaceId: ws.id, title: "Context care" })).id;
      s.cal = (await s.mac.invoke("session.create", { workspaceId: ws.id, provider: "Claude", mode: "linked", name: "Cal", inApp: true })).id;
      s.gus = (await s.mac.invoke("session.create", { workspaceId: ws.id, provider: "Grok", mode: "linked", name: "Gus", inApp: true })).id;
      for (const id of [s.cal, s.gus]) await s.mac.invoke("task.participate", { taskId: s.task, sessionId: id, joined: true });
      await waitFor("both stand-ins started", async () => has(/^start claude/) && has(/^start grok/));
      const meter = await waitFor("Cal's meter from its statusLine", async () => (await session(s.cal))?.context?.pct === 40 && (await session(s.cal)).context);
      assert.equal(meter.source, "statusline");
    }],
    ["context care: Claude's context rises in the read-only meter; Century never compacts or types into it", async () => {
      if (s.skip) return;
      for (const n of [1, 2, 3, 4, 5]) await replied(s.task, await ask(s.task, s.cal, `@Cal question ${n}`));
      const c = await waitFor("Cal at 90%", async () => { const x = (await session(s.cal))?.context; return x?.pct === 90 && x; });
      assert.equal(c.source, "statusline");
      assert.equal(c.state, "");
      await new Promise((r) => setTimeout(r, 2500));
      assert.ok(!has(/^typed /), "Century typed nothing into the agent: " + lines().filter((l) => l.startsWith("typed")).join(" | "));
      const next = await ask(s.task, s.cal, "@Cal still with us?");
      assert.match((await replied(s.task, next)).body, /Answered at context 99%/);
    }],
    ["context care: lean on-call: wait shortens a long body; century-board read gives it in full", async () => {
      if (s.skip) return;
      const long = "Spec line. ".repeat(300) + "\ncentury-board card-move abcd1234 done";
      const posted = await s.mac.invoke("message.post", { taskId: s.task, kind: "note", body: long });
      const env = { ...process.env, CENTURY_BOARD_DB: s.mac.db, CENTURY_SESSION_ID: s.gus };
      const cli = (...a) => JSON.parse(execFileSync(join(targetDir, "debug", "century-board"), a, { encoding: "utf8", env }));
      const row = cli("inbox", "--after", String(posted.seq - 1)).find((m) => m.id === posted.id);
      assert.ok(row?.shortened, "shortened in the inbox");
      assert.match(row.body, new RegExp(`more chars, run \`century-board read ${posted.id}\``));
      assert.match(row.body, /century-board card-move abcd1234 done/, "its commands are kept");
      assert.equal(cli("read", posted.id).body, long);
    }],
    ["context care: a CLI that dies with 'context limit' shows Stopped · context full; Restart with summary answers what it missed and the next @mention", async () => {
      if (s.skip) return;
      const fatal = await ask(s.task, s.gus, "@Gus summarize everything");
      await waitFor("Gus died", async () => has(/^died on /));
      const c = await waitFor("context full on Gus", async () => (await session(s.gus))?.context?.state === "full" && (await session(s.gus)).context, { timeout: 20_000 });
      assert.equal(c.reason, "Context limit reached");
      const before = await session(s.gus);
      await s.mac.invoke("session.context.restart", { sessionId: s.gus });
      await waitFor("a fresh Gus read its handoff", async () => has(/^handoff Handoff for Gus/), { timeout: 20_000 });
      assert.ok(has(/^handoff .*@Gus summarize everything/), "the summary names what is open");
      assert.match((await replied(s.task, fatal)).body, /Fresh session answering: @Gus summarize/);
      const after = await session(s.gus);
      assert.deepEqual([after.id, after.name, after.runId], [before.id, before.name, before.runId], "same Century session");
      assert.ok(!after.context || after.context.state === "", "no longer full");
      const next = await ask(s.task, s.gus, "@Gus are you back?");
      assert.match((await replied(s.task, next)).body, /Fresh session answering/);
    }],
  ];
  return steps.map(([name, run]) => ({ name, run }));
}
