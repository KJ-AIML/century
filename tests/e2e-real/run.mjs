#!/usr/bin/env node
// Century real-use E2E: local relay + two isolated devices + (optionally) the real UI in
// headless Chrome driving device A. See docs/team/2026-12-10-loki-e2e-real-use.md.
//
//   node tests/e2e-real/run.mjs              # build, backend flows, UI flows if CHROME_PATH is set
//   node tests/e2e-real/run.mjs --no-build   # reuse the binaries in $CARGO_TARGET_DIR/debug
//   node tests/e2e-real/run.mjs --only chat  # steps whose name contains "chat" (setup steps always run)
//                                            # "a|b" runs the steps that contain a or b
//   node tests/e2e-real/run.mjs --keep       # keep the temp dir (printed) for inspection
//
// Exit 0 when every step passes or is a marked pending step that fails; 1 otherwise.
// A pending step that passes is reported as XPASS so its marker can be removed.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { flows } from "./flows.mjs";
import { agentWorkFlows } from "./agent-work-flows.mjs";
import { liveFixFlows } from "./live-fix-flows.mjs";
import { uxUser1Flows } from "./ux-user1-flows.mjs";
import { uxUser2Flows } from "./ux-user2-flows.mjs";
import { repoRoot, startDevice, startRelay, targetDir, workDir } from "./lib.mjs";
import { uiFlows } from "./ui.mjs";
import { spaceAdminFlows } from "./space-admin-flows.mjs";
import { agentProfileFlows } from "./agent-profile-flows.mjs";
import { autostartFlows } from "./autostart-flows.mjs";
import { editableSetupFlows } from "./editable-setup-flows.mjs";
import { promptFlows } from "./prompt-flows.mjs";
import { turnFlows } from "./turn-flows.mjs";
import { envScrubFlows } from "./env-scrub-flows.mjs";
import { contextFlows } from "./context-flows.mjs";
import { wakeFlows } from "./wake-flows.mjs";
import { pausedFlows } from "./paused-flows.mjs";
import { setupProposalFlows } from "./setup-proposal-flows.mjs";
import { reposCheckpointFlows } from "./repos-checkpoint-flows.mjs";
import { remoteFlows } from "./remote-flows.mjs";

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1] : "";
const keep = args.includes("--keep");

if (!args.includes("--no-build")) {
  console.log(`Building century-e2e-host and century-board into ${targetDir} ...`);
  execFileSync("cargo", ["build", "--locked", "--manifest-path", join(repoRoot, "src-tauri", "Cargo.toml"),
    "--bin", "century-e2e-host", "--bin", "century-board"], { stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: targetDir } });
}
if (!existsSync(join(repoRoot, "relay", "node_modules", ".bin", "wrangler"))) {
  console.log("Installing relay dependencies (npm ci in relay/) ...");
  execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: join(repoRoot, "relay"), stdio: "inherit" });
}

const work = workDir();
console.log(`Temp dir: ${work}`);
const relay = await startRelay(work);
const A = await startDevice(work, "E2E Mac A", relay);
const B = await startDevice(work, "E2E Mac B", relay);
console.log(`Relay ${relay.url} · device A ${A.base} · device B ${B.base}\n`);

const extra = [];
const startExtra = async (name, opts) => {
  const dev = await startDevice(work, name, relay, opts);
  extra.push(dev);
  return dev;
};
const results = [];
let setupFailed = false;
async function runSteps(steps) {
  for (const step of steps) {
    const isSetup = /^(relay|space|channels|onboarding)/.test(step.name);
    if (only && !only.split("|").some((part) => step.name.includes(part)) && !isSetup) continue;
    const started = Date.now();
    let status, detail = "";
    try {
      if (setupFailed) throw new Error("skipped: an earlier setup step failed");
      await step.run();
      status = step.pending ? "XPASS" : "PASS";
      if (step.pending) detail = `passes now; remove the pending marker (${step.pending})`;
    } catch (error) {
      status = step.pending ? "PENDING" : "FAIL";
      detail = (error.op ? `[${error.op}] ` : "") + (error.message || String(error)).split("\n").slice(0, 6).join("\n    ");
      if (step.pending) detail = `until ${step.pending}: ${detail}`;
      if (status === "FAIL" && isSetup) setupFailed = true;
    }
    results.push({ name: step.name, status, detail, ms: Date.now() - started });
    console.log(`${status.padEnd(7)} ${step.name} (${Date.now() - started} ms)${detail ? "\n    " + detail : ""}`);
  }
}

try {
  const backend = flows({ relay, A, B, startExtra });
  await runSteps(backend.filter((step) => !step.last));
  await runSteps(agentWorkFlows({ relay, A, B }));
  await runSteps(uxUser2Flows({ relay, A, B }));
  await runSteps(liveFixFlows({ relay, work, startExtra }));
  await runSteps(uxUser1Flows({ relay, work, startExtra }));
  await runSteps(spaceAdminFlows({ relay, A, B }));
  await runSteps(editableSetupFlows({ relay, A, B }));
  await runSteps(setupProposalFlows({ A, B, relay }));
  await runSteps(reposCheckpointFlows({ relay, work, startExtra }));
  await runSteps(agentProfileFlows({ relay, work, startExtra }));
  await runSteps(autostartFlows({ relay, work, startExtra }));
  await runSteps(promptFlows({ relay, work, startExtra }));
  await runSteps(turnFlows({ relay, startExtra }));
  await runSteps(envScrubFlows({ work, startExtra }));
  await runSteps(contextFlows({ work, startExtra }));
  await runSteps(wakeFlows({ work, startExtra }));
  await runSteps(pausedFlows({ work, startExtra }));
  await runSteps(remoteFlows({ relay, work, startExtra }));
  if (process.env.CHROME_PATH) await runSteps(await uiFlows({ relay, A, B, work }));
  else console.log("SKIP    UI flows (set CHROME_PATH to drive ui/ in headless Chrome)");
  await runSteps(backend.filter((step) => step.last));
} finally {
  await Promise.allSettled([A, B, ...extra].map((d) => d.stop()));
  await relay.stop();
  const failed = results.some((r) => r.status === "FAIL");
  if (failed) {
    for (const [name, dev] of [["A", A], ["B", B]]) {
      const logs = dev.logs().trim();
      if (logs) console.log(`\n--- device ${name} stderr ---\n${logs.slice(-2000)}`);
    }
  }
  if (!keep && !failed) await rm(work, { recursive: true, maxRetries: 8, retryDelay: 200 });
  else console.log(`\nKept ${work}`);
}

const count = (s) => results.filter((r) => r.status === s).length;
console.log(`\n${count("PASS")} passed, ${count("PENDING")} pending, ${count("XPASS")} xpass, ${count("FAIL")} failed`);
process.exit(count("FAIL") ? 1 : 0);
