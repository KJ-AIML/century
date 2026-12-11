#!/usr/bin/env node
// Self-test for the blind-user driver: starts a session, then drives it only through the
// tester commands (tests/blind/u) the way a tester would: connect the relay on the Mac from the
// visible UI, check the PC renders as Windows, create a Space, start its agent's terminal, get
// an @mention answered by the scripted agent, answer a folder picker, and check the errors.
//
//   CARGO_TARGET_DIR=/tmp/century-target-e2e node tests/blind/driver-selftest.mjs
//
// Exit 0 when every step passed. The session folder is kept and printed.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const driver = join(HERE, "driver.mjs");
const session = mkdtempSync(join(tmpdir(), "century-blind-selftest-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One tester command: `u <args...>`; returns { ok, out }. */
function u(...args) {
  const r = spawnSync(process.execPath, [driver, ...args], { encoding: "utf8", timeout: 200_000 });
  return { ok: r.status === 0, out: (r.stdout || "") + (r.stderr || "") };
}
function must(...args) {
  const r = u(...args);
  if (!r.ok) throw new Error(`u ${args.join(" ")} failed:\n${r.out}`);
  return r.out;
}
async function until(label, fn, ms = 30_000) {
  const end = Date.now() + ms;
  let last = "";
  while (Date.now() < end) {
    last = fn();
    if (last) return last;
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

const results = [];
async function step(name, run) {
  const t = Date.now();
  try { await run(); results.push(["PASS", name]); console.log(`PASS ${name} (${Date.now() - t} ms)`); }
  catch (e) { results.push(["FAIL", name]); console.log(`FAIL ${name}\n    ${String(e.message).split("\n").slice(0, 12).join("\n    ")}`); throw e; }
}

let relayUrl, secret, agent;
try {
  await step("start: relay + Mac + PC on a fresh first run", async () => {
    const out = execFileSync(process.execPath, [driver, "start", "--dir", session], { encoding: "utf8", timeout: 240_000 });
    relayUrl = /Relay URL:\s+(\S+)/.exec(out)?.[1];
    secret = /Relay secret:\s+(\S+)/.exec(out)?.[1];
    assert.ok(relayUrl && secret, out);
    assert.match(out, /Screenshots and the command log/);
  });

  await step("see: lists visible controls with short ids and no selectors", async () => {
    const out = must("mac", "see");
    assert.match(out, /\[e\d+\] button "Skip"/);
    assert.doesNotMatch(out, /data-act|class=|#[a-z-]+\b.*\{/);
  });

  await step("shot: writes a PNG of the window", async () => {
    const out = must("mac", "shot", "first-run");
    const path = /screenshot: (\S+\.png)/.exec(out)[1];
    assert.equal(readFileSync(path).subarray(1, 4).toString(), "PNG");
  });

  await step("errors: clicking something that is not there says so", async () => {
    const r = u("mac", "click", "A button that does not exist");
    assert.equal(r.ok, false);
    assert.match(r.out, /Nothing labelled "A button that does not exist" is visible/);
    assert.match(u("tablet", "see").out, /Unknown device "tablet"/);
    assert.match(u("mac", "filepick", "/tmp").out, /No file or folder picker is open/);
  });

  await step("Mac: connect the relay from the visible first-run screen", async () => {
    must("mac", "click", "Skip");
    must("mac", "click", "Relay URL");
    must("mac", "type", relayUrl);
    must("mac", "click", "Relay access secret");
    must("mac", "type", secret);
    const out = must("mac", "click", "Connect");
    assert.match(out, /Clicked button "Connect"/);
    await until("the relay to show as connected", () => /Relay connected/i.test(must("mac", "see")));
  });

  await step("PC: renders as Windows (window caption buttons, Ctrl shortcuts)", async () => {
    const out = must("pc", "see");
    assert.match(out, /button "Minimize"/);
    assert.match(out, /button "Close window"/);
    assert.doesNotMatch(must("mac", "see"), /button "Minimize"/);
  });

  await step("Mac: create a Space with a Claude agent from the visible UI", async () => {
    must("mac", "click", "Space name");
    must("mac", "type", "Self Test");
    must("mac", "click", "Create and set up");
    for (let i = 0; i < 3; i++) must("mac", "click", "Continue");
    must("mac", "click", "Claude");
    const out = must("mac", "click", "Make folder and join");
    // Setup's last screen starts the agent and sends it a test ping (blind test #2).
    agent = /Is (Claude-[A-Z]+) answering\?/.exec(out + must("mac", "see"))?.[1];
    assert.ok(agent, "the setup check names the agent");
    await until("the agent's answer to the setup ping", () => /answered\. It is on call for @mentions/.test(must("mac", "see")), 60_000);
    must("mac", "click", "Open #general");
  });

  await step("agent: the agent setup started (Century's terminal, scripted agent) answers an @mention", async () => {
    must("mac", "click", "Post to task #general");
    must("mac", "type", `@${agent} please check the build`);
    must("mac", "click", "Post");
    await until("the agent's answer in #general", () => /On it: please check the build/.test(must("mac", "see")), 40_000);
  });

  await step("PC: a folder picker waits for filepick and fills the field", async () => {
    must("pc", "click", "Skip");
    must("pc", "click", "Open folder…");
    const out = must("pc", "click", "Browse…");
    assert.match(out, /folder picker opened/);
    assert.match(u("pc", "filepick", "/etc").out, /only pick inside PC's home folder/);
    assert.match(must("pc", "filepick", "~/projects/demo"), /Picked .*\/pc\/home\/projects\/demo/);
    assert.match(must("pc", "see"), /text field "Workspace name" \(contains "demo"/);
    assert.match(must("pc", "key", "Escape"), /Pressed Escape/);
  });

  await step("hover, scroll, wait, size and back answer", async () => {
    assert.match(must("mac", "hover", "Settings"), /Pointer is over/);
    assert.match(must("mac", "scroll", "down"), /Scrolled down/);
    assert.match(must("mac", "wait", "200"), /Waited 200 ms/);
    assert.match(must("mac", "size", "1040", "720"), /Window is now 1040×720/);
    assert.match(must("mac", "see"), /^Window 1040×720/);
    assert.match(must("mac", "back"), /back/i);
  });
} catch {
  // reported above
} finally {
  console.log(u("stop").out.trim());
}
const failed = results.filter(([s]) => s === "FAIL").length;
console.log(`\n${results.length - failed} passed, ${failed} failed · session kept at ${session}`);
process.exit(failed ? 1 : 0);
