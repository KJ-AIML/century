#!/usr/bin/env node
// Live check: after Century was closed and opened again, does each real CLI continue its own
// conversation (src-tauri/src/controller/conversations.rs)? Calls the real models with the owner's
// logins (two short answers each), so it is opt-in and never part of CI:
//
//   node tests/live-cli/restart.mjs [--only Codex,Claude]     # needs the debug binaries
//
// Isolation as in run.mjs: a temp board and a temp project folder. OpenCode is expected to start a
// new conversation with the summary.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sleep, startDevice, startRelay, targetDir, waitFor, workDir } from "../e2e-real/lib.mjs";

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const BIN = { Claude: "claude", Codex: "codex", Grok: "grok", Agy: "agy", OpenCode: "opencode", Pi: "pi" };
const FLAG = { Claude: "--resume", Codex: "resume", Grok: "--resume", Agy: "--conversation" };
const which = (name) => { try { return execFileSync("/usr/bin/which", [name], { encoding: "utf8" }).trim(); } catch { return ""; } };
const work = workDir();
const bin = join(work, "bin"), project = join(work, "project");
mkdirSync(bin); mkdirSync(project);
const providers = Object.keys(BIN).filter((p) => (!only || only.includes(p)) && which(BIN[p]));
for (const p of providers) symlinkSync(realpathSync(which(BIN[p])), join(bin, BIN[p]));
// Agy's shell passes over the build folder and would run the installed Century's century-board.
copyFileSync(join(targetDir, "debug", "century-board"), join(bin, "century-board"));
const relay = await startRelay(work);
const home = homedir();
const start = () => startDevice(work, "Restart Mac", relay, { dir: "restart-mac", env: { HOME: home, USERPROFILE: home, PATH: `${bin}:${process.env.PATH}`, CENTURY_E2E_AUTOSTART_BIN: bin } });
let mac = await start();
const clicked = new Set();
const trust = async () => {
  for (const p of (await mac.invoke("snapshot")).prompts || []) {
    if (p.status !== "pending" || !p.spec?.trust || clicked.has(p.id)) continue;
    const option = p.spec.trust === "hooks" ? p.spec.options.find((o) => /^continue without/i.test(o.label)) : p.spec.options.find((o) => o.trust);
    if (option) { clicked.add(p.id); await mac.invoke("prompt.answer", { id: p.id, choice: option.id }); }
  }
};
const seats = [];
const answers = async (key, minutes) => {
  const end = Date.now() + minutes * 60_000;
  while (Date.now() < end && seats.some((s) => !s[key])) {
    await trust();
    for (const s of seats) {
      if ((await mac.invoke("task.thread", { taskId: s.task })).some((m) => m.sessionId === s.id && m.body.includes(s[key + "Token"]))) s[key] = true;
    }
    await sleep(1500);
  }
};
const ask = async (s, key, text) => {
  s[key + "Token"] = `${key.toUpperCase()}-${Math.random().toString(36).slice(2, 8)}`;
  await mac.invoke("message.post", { taskId: s.task, author: "You", kind: "question", recipientId: s.id, body: `@${s.name} ${text} ${s[key + "Token"]}` });
};
const conversation = (s) => {
  const db = new DatabaseSync(mac.db, { readOnly: true });
  try { return db.prepare("SELECT conversation_id AS id FROM agent_conversations WHERE session_id=?").get(s.id)?.id || ""; } finally { db.close(); }
};
let bad = 0;
try {
  const ws = await mac.invoke("workspace.create", { name: "Restart", path: project });
  for (const provider of providers) {
    const session = await mac.invoke("session.create", { workspaceId: ws.id, provider, mode: "linked", name: `Live${provider}`, inApp: true });
    const task = await mac.invoke("task.create", { workspaceId: ws.id, title: `Check ${provider}`, goal: "" });
    await mac.invoke("task.participate", { taskId: task.id, sessionId: session.id, joined: true });
    seats.push({ provider, id: session.id, name: `Live${provider}`, task: task.id });
  }
  for (const s of seats) await ask(s, "before", "live check: reply in this thread with exactly");
  await answers("before", 4);
  for (const s of seats) s.was = conversation(s);
  await mac.stop();
  mac = await start();
  await waitFor("the restart report", async () => (await mac.invoke("snapshot")).autostart?.state === "done", { timeout: 120_000 });
  const ps = execFileSync("/bin/ps", ["axww", "-o", "command="], { encoding: "utf8", maxBuffer: 1 << 26 });
  // Pi replaces its command line with a title; its ID below is the one Century chose.
  for (const s of seats) s.argv = s.provider === "Pi" || !!s.was && ps.split("\n").some((l) => l.includes(`${FLAG[s.provider]} `) && l.includes(s.was));
  for (const s of seats) await ask(s, "after", "second live check: reply in this thread with exactly");
  await answers("after", 4);
  for (const s of seats) {
    const now = conversation(s);
    const same = !!s.was && now === s.was && s.argv;
    const ok = s.before && s.after && (s.provider === "OpenCode" || same);
    if (!ok) bad++;
    console.log(`${ok ? "PASS" : "FAIL"} ${s.provider}: answered before ${!!s.before}, conversation known ${!!s.was}, continued ${same}, answered after ${!!s.after}`);
    if (!ok) {
      const { terminalId } = await mac.invoke("terminal.open", { taskId: `session:${s.id}`, cols: 120, rows: 32 }).catch(() => ({}));
      console.log(`  terminal ${terminalId || "none"}; reason: ${(await mac.invoke("snapshot")).sessions.find((x) => x.id === s.id)?.statusReason || ""}`);
    }
  }
} finally {
  await mac.stop().catch(() => {});
  await relay.stop?.();
}
process.exit(bad ? 1 : 0);
