// Agent requests (docs/team/2026-12-11-loki-terminal-prompts.md) on two devices of their own
// ("Prompt Mac" runs the agents, "Prompt PC" answers) on the shared local relay. Provider CLIs
// are stand-ins on the Mac's PATH, never a real CLI:
// - `claude` reads the `--settings` file Century gave it and runs its PermissionRequest hook
//   (`century-board prompt-hook`) with a Bash permission request, then logs the decision;
// - `pi` shows a numbered menu in Century's terminal and logs the line it reads.
// Checks: both requests appear as cards in #general on both devices, the PC answers them, the
// answers reach the agents (hook decision / keystrokes) and both devices show the outcome.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { waitFor } from "./lib.mjs";

const CLAUDE = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require("node:fs");
const { spawn } = require("node:child_process");
const log = (row) => appendFileSync(process.env.CENTURY_E2E_PROMPT_LOG, JSON.stringify(row) + "\\n");
const file = (process.argv.slice(2).find((a) => a.startsWith("--settings=")) || "").slice("--settings=".length);
let command = "";
try { command = JSON.parse(readFileSync(file, "utf8")).hooks.PermissionRequest[0].hooks[0].command; } catch {}
log({ who: "claude", settings: file, command });
process.stdout.write("Bash command\\n  git push origin main\\nDo you want to proceed?\\n> 1. Yes\\n  2. No\\n");
if (command) {
  const hook = spawn(command, { shell: true, stdio: ["pipe", "pipe", "inherit"] });
  let out = "";
  hook.stdout.on("data", (d) => (out += d));
  hook.on("exit", (code) => { log({ who: "claude", code, decision: out.trim() ? JSON.parse(out) : null }); process.stdout.write("\\x1b[2J\\x1b[HDone.\\n"); });
  hook.stdin.end(JSON.stringify({ session_id: "fake", hook_event_name: "PermissionRequest", tool_name: "Bash",
    tool_input: { command: "git push origin main", description: "Push the release" },
    permission_suggestions: [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "git push:*" }], behavior: "allow", destination: "localSettings" }] }));
}
setInterval(() => {}, 1000);
`;

const PI = `#!/usr/bin/env node
const { appendFileSync } = require("node:fs");
const log = (row) => appendFileSync(process.env.CENTURY_E2E_PROMPT_LOG, JSON.stringify(row) + "\\n");
process.stdout.write("Where should this build go?\\r\\n1) staging\\r\\n2) production\\r\\n3) cancel\\r\\n#? ");
let line = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  line += d;
  if (!/[\\r\\n]/.test(line)) return;
  const picked = line.trim();
  log({ who: "pi", picked });
  process.stdout.write("\\r\\npicked " + picked + "\\r\\n");
  line = "";
});
setInterval(() => {}, 1000);
`;

export function promptFlows({ relay, work, startExtra }) {
  const s = {};
  const sep = process.platform === "win32" ? ";" : ":";
  const bin = join(work, "prompt-bin");
  const logFile = join(work, "prompt-agents.log");
  const rows = () => (existsSync(logFile) ? readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const onboard = (dev, extra) => dev.invoke("desktop.spaceOnboard", {
    spaceId: s.spaceId, pathMode: "custom", customBase: join(dev.root, "spaces"), wsFolderName: "prompts-ws", channelIds: [s.general.id],
    credMode: "local", agentMode: "clean", autoBrief: false, ...extra,
  });
  const remoteOpen = async (agent) => (await s.pc.invoke("snapshot")).prompts.find((p) => p.remote && p.sessionId === agent && p.status === "pending");
  const thread = (dev, task) => dev.invoke("task.thread", { taskId: task });
  const steps = [
    ["prompts (setup): a Mac with Rex (Claude) and Pia (Pi) in Century's terminal, and a PC in Space Prompts", async () => {
      if (process.platform === "win32") { s.skip = true; return; }
      mkdirSync(bin, { recursive: true });
      for (const [name, body] of [["claude", CLAUDE], ["pi", PI]]) {
        writeFileSync(join(bin, name), body);
        chmodSync(join(bin, name), 0o755);
      }
      s.mac = await startExtra("Prompt Mac", { dir: "prompt-mac", env: { PATH: bin + sep + process.env.PATH, CENTURY_E2E_PROMPT_LOG: logFile } });
      s.pc = await startExtra("Prompt PC", { dir: "prompt-pc" });
      for (const dev of [s.mac, s.pc]) await dev.invoke("desktop.teamRelayConfig", { url: relay.url, secret: relay.secret, verify: true });
      const made = await s.mac.invoke("desktop.spaceCreate", { name: "Prompts", wsFolderName: "", description: "" });
      s.spaceId = made.space.id;
      s.general = made.channels.find((c) => c.name === "general");
      const rex = await onboard(s.mac, { provider: "Claude", agentName: "Rex" });
      s.rex = rex.sessionId;
      s.gMac = rex.channels[0].localTaskId;
      s.pia = (await onboard(s.mac, { provider: "Pi", agentName: "Pia" })).sessionId;
      const pc = await onboard(s.pc, { provider: "Claude", agentName: "Kim" });
      s.gPc = pc.channels[0].localTaskId;
      await waitFor("Rex and Pia on the PC", async () => {
        const members = await s.pc.invoke("task.members", { taskId: s.gPc });
        return members.some((m) => m.id === s.rex) && members.some((m) => m.id === s.pia);
      }, { timeout: 60_000 });
    }],

    ["prompts: Rex's (fake Claude) permission prompt arrives on the PC through its hook; the PC denies it with a reason", async () => {
      if (s.skip) return;
      await s.mac.invoke("session.runInCentury", { sessionId: s.rex });
      const started = await waitFor("Rex started with the hook", async () => rows().find((r) => r.who === "claude" && r.command), { timeout: 20_000 });
      assert.match(started.command, /century-board" prompt-hook$/);
      assert.equal(statSync(started.settings).mode & 0o777, 0o600, "the settings file is private");
      assert.ok(!started.settings.startsWith(join(s.mac.root, "spaces")), "the settings file lives in app data, not in the project");
      const local = await waitFor("the request on the Mac", async () => (await s.mac.invoke("snapshot")).prompts.find((p) => p.sessionId === s.rex && p.status === "pending"), { timeout: 20_000 });
      assert.equal(local.source, "claude");
      assert.equal(local.taskId, s.gMac, "the card goes to #general, where Rex works");
      assert.equal(local.spec.options[1].scope, "Bash(git push:*)");
      const remote = await waitFor("the request on the PC", async () => remoteOpen(s.rex), { timeout: 60_000 });
      assert.equal(remote.spec.title, "Allow Bash command?");
      assert.equal(remote.taskId, s.gPc);
      // The status line on the PC and the Mac: an open request for Rex.
      const sent = await s.pc.invoke("prompt.relay", { taskId: s.gPc, messageId: remote.messageId, choice: "deny", text: "not on main" });
      assert.equal(sent.status, "sent");
      const done = await waitFor("Rex's hook gets the answer", async () => rows().find((r) => r.who === "claude" && "decision" in r), { timeout: 60_000 });
      assert.equal(done.decision.hookSpecificOutput.decision.behavior, "deny");
      assert.match(done.decision.hookSpecificOutput.decision.message, /not on main$/);
      const row = (await s.mac.invoke("snapshot")).prompts.find((p) => p.id === local.id);
      assert.equal(row.status, "answered");
      assert.equal(row.answeredDevice, "Prompt PC");
      await waitFor("the outcome on the PC", async () => (await thread(s.pc, s.gPc)).some((m) => m.sessionId === s.rex && m.body.startsWith("Answered: Deny: not on main · by You on Prompt PC")), { timeout: 60_000 });
      assert.equal(await remoteOpen(s.rex), undefined, "no longer open on the PC");
      // A second answer from the Mac is refused: the first one won.
      await assert.rejects(s.mac.invoke("prompt.answer", { id: local.id, choice: "allow" }), /Already answered/);
      // Request posts never wake an agent: Kim's inbox has none of them.
      const inbox = await s.pc.invoke("session.inbox", { sessionId: (await s.pc.invoke("task.members", { taskId: s.gPc })).find((m) => m.name.startsWith("Kim")).id });
      assert.ok(!JSON.stringify(inbox).includes("century-request"), "no request post in an agent inbox");
    }],

    ["prompts: Pia's (fake Pi) numbered menu is read off its terminal; the PC picks production and Pia continues", async () => {
      if (s.skip) return;
      await s.mac.invoke("session.runInCentury", { sessionId: s.pia });
      const local = await waitFor("the menu request on the Mac", async () => (await s.mac.invoke("snapshot")).prompts.find((p) => p.sessionId === s.pia && p.status === "pending"), { timeout: 30_000 });
      assert.equal(local.source, "pty");
      assert.equal(local.spec.title, "Where should this build go?");
      assert.deepEqual(local.spec.options.map((o) => o.label), ["staging", "production", "cancel"]);
      const remote = await waitFor("the menu on the PC", async () => remoteOpen(s.pia), { timeout: 60_000 });
      await s.pc.invoke("prompt.relay", { taskId: s.gPc, messageId: remote.messageId, choice: "1" });
      const picked = await waitFor("Pia reads the keystrokes", async () => rows().find((r) => r.who === "pi"), { timeout: 60_000 });
      assert.equal(picked.picked, "2");
      await waitFor("the outcome on the PC", async () => (await thread(s.pc, s.gPc)).some((m) => m.sessionId === s.pia && m.body.startsWith("Answered: production · by You on Prompt PC")), { timeout: 60_000 });
      // The menu left the screen: no new request for it.
      await new Promise((r) => setTimeout(r, 2500));
      assert.equal((await s.mac.invoke("snapshot")).prompts.filter((p) => p.sessionId === s.pia && p.status === "pending").length, 0);
    }],
  ];
  return steps.map(([name, run]) => ({ name, run }));
}
