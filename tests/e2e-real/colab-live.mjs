// One real agent on a real Colab computer, through the app's own backend with a throwaway board and
// repository. By hand only: it uses the signed-in Colab account and, with a key, a little API credit.
//
//   CENTURY_LIVE_KEY=... node tests/e2e-real/colab-live.mjs [Claude|Codex]
//
// With CENTURY_LIVE_BASE and CENTURY_LIVE_MODEL the agent gets that address as its Custom API.
// Without CENTURY_LIVE_KEY a made-up key is used: the agent must start there and be refused.
// The Colab computer is always stopped at the end. The key is never printed.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { sleep, startDevice, waitFor } from "./lib.mjs";

const provider = process.argv[2] === "Codex" ? "Codex" : "Claude";
const real = process.env.CENTURY_LIVE_KEY || "";
const key = real || "sk-ant-api03-made-up-key-for-a-test-0123456789";
delete process.env.CENTURY_LIVE_KEY;
const { CENTURY_LIVE_BASE: baseUrl, CENTURY_LIVE_MODEL: model } = process.env;
const keyName = baseUrl ? "Gateway-Key.1" : provider === "Codex" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY";
const t0 = Date.now();
const say = (text) => console.log(`[${Math.round((Date.now() - t0) / 1000)}s] ${String(text).replaceAll(key, "[key]")}`);

const work = mkdtempSync(join(tmpdir(), "century-colab-live-"));
const repo = join(work, "project");
const git = (...args) => execFileSync("git", ["-C", repo, "-c", "user.name=T", "-c", "user.email=t@t", ...args], { encoding: "utf8" }).trim();
mkdirSync(repo);
git("init", "-q", "-b", "main");
writeFileSync(join(repo, "README.md"), "# Throwaway\n");
git("add", ".");
git("commit", "-qm", "start");
const head = git("rev-parse", "HEAD");

// The device has its own HOME; only the colab tool sees the owner's, where it is signed in.
const bin = join(work, "bin");
mkdirSync(bin);
writeFileSync(join(bin, "colab"), `#!/bin/sh\nHOME='${homedir()}' exec '${homedir()}/.local/bin/colab' "$@"\n`);
chmodSync(join(bin, "colab"), 0o755);

const mac = await startDevice(work, "Mac", {}, { env: { PATH: `${bin}:${process.env.PATH}` } });
let computer = "";
const limit = setTimeout(() => { say("over 6 minutes: stopping"); mac.invoke("colab.stop", { name: computer, force: true }).finally(() => { mac.child.kill(); process.exit(1); }); }, 360_000);
let failed = null;
try {
  const ws = await mac.invoke("workspace.create", { name: "Live", path: repo });
  // A Space without a relay: just the row its keys hang on.
  execFileSync("sqlite3", [mac.db, `INSERT INTO local_spaces(space_id,slug,name,workspace_id,local_ws_path,onboarded_at) VALUES('live','live','Live','${ws.id}','${repo}',1)`]);
  const saved = await mac.invoke("desktop.spaceSecretSet", { spaceId: "live", keyName, value: key });
  say(`key saved: ${JSON.stringify(saved)}`);
  const task = (await mac.invoke("task.create", { workspaceId: ws.id, title: "Colab" })).id;
  const rex = (await mac.invoke("session.create", { workspaceId: ws.id, provider, mode: "linked", name: "Rex", inApp: true })).id;
  await mac.invoke("task.participate", { taskId: task, sessionId: rex, joined: true });
  if (baseUrl) {
    const auth = { mode: "custom", baseUrl, model, secret: keyName };
    const { outcome } = await mac.invoke("agent.api.test", { sessionId: rex, auth });
    say(`Custom API test: ${outcome}`);
    if (real) assert.equal(outcome, "ok");
    await mac.invoke("agent.profile.set", { sessionId: rex, auth });
  }

  computer = (await mac.invoke("colab.start", { use: "agents", machine: "cpu", idleMinutes: 15, spaceId: "live", keyName })).name;
  let last = "";
  await waitFor("the computer", async () => {
    const row = (await mac.invoke("colab.state")).computers.find((c) => c.name === computer);
    const now = `${row.state} ${row.step} ${row.error}`;
    if (now !== last) say((last = now));
    if (row.state === "failed") throw Object.assign(new Error(row.error), { fatal: true });
    return row.state === "online";
  }, { timeout: 240_000, every: 1000 });

  await mac.invoke("agent.computer.set", { sessionId: rex, computer });
  const { terminalId } = await mac.invoke("session.runInCentury", { sessionId: rex });
  let after = 0, text = "", fresh = "";
  const read = async () => {
    const r = await mac.invoke("terminal.read", { taskId: `session:${rex}`, terminalId, after });
    after = r.next;
    const plain = Buffer.from(r.data, "base64").toString("utf8")
      .replace(/\x1b\[\d*C/g, " ").replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "").replace(/\x1b\[[0-9;?<>=]*[A-Za-z]/g, "").replace(/[\x00-\x09\x0b-\x1f]/g, "");
    text += plain; fresh += plain;
    return r.exited;
  };
  const type = async (data) => { fresh = ""; await mac.invoke("terminal.write", { taskId: `session:${rex}`, terminalId, data }); };
  if (!real) {
    await waitFor("the refusal", async () => { await read(); return /invalid.*key|authentication|401|log ?in/i.test(text); }, { timeout: 60_000, every: 1000 });
    say("the made-up key was refused there, as it should be");
  } else {
    // As a person asks: a post to the agent. Its screen is never still while it is on call.
    const ask = await mac.invoke("message.post", { taskId: task, kind: "question", recipientId: rex,
      body: "Create hello.txt with the word hi in it, commit it with the message 'hello from colab', then reply to this question with: colab-says-hi" });
    say("asked it on the board");
    await waitFor("its reply on the board", async () => {
      await read();
      if (/Do you want|Would you like to run|Allow command/i.test(fresh)) { say("it asked for permission: yes"); await type("\r"); }
      return (await mac.invoke("task.thread", { taskId: task })).some((m) => m.replyTo === ask.id && m.body.includes("colab-says-hi"));
    }, { timeout: 120_000, every: 1000 }).catch((e) => { say(text.slice(-1500)); throw e; });
    say("its reply reached the board here");
  }

  // Moved back: its work is on a branch here, and what is open here did not change.
  // Closed first, or moving it back would start it on this Mac.
  await mac.invoke("terminal.close", { taskId: `session:${rex}`, terminalId });
  await sleep(1500);
  await mac.invoke("agent.computer.set", { sessionId: rex, computer: "" });
  const branches = git("for-each-ref", "--format=%(refname:short) %(subject)", "refs/heads/colab/");
  say(`branches after moving back: ${branches || "none"}`);
  assert.ok(branches.startsWith("colab/rex-"), "its branch is here");
  if (real) assert.equal(git("show", `${branches.split(" ")[0]}:hello.txt`), "hi");
  assert.equal(git("rev-parse", "HEAD"), head);
  assert.equal(git("status", "--porcelain"), "");
  say("PASS");
} catch (error) {
  failed = error;
  say(`FAIL ${error.op ?? ""} ${error.message}`);
} finally {
  // Saved first; without a save only when that fails.
  const stop = (force) => mac.invoke("colab.stop", { name: computer, force });
  if (computer) await stop(false).catch((e) => { say(`not saved: ${e.message}`); return stop(true); }).then(() => say("computer stopped"), (e) => say(`stop: ${e.message}`));
  clearTimeout(limit);
  await mac.stop();
  say(execFileSync("colab", ["sessions"], { encoding: "utf8" }).trim());
  rmSync(work, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
