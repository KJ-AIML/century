#!/usr/bin/env node
// Live provider check (KJ, 2026-12-14): every provider CLI installed on this machine is seated
// in a Space by Century's own setup, runs in Century's terminal on call, and answers an
// @mention that another device posts in #general through the relay. This calls the real
// models with the owner's own CLI logins, so it is opt-in and never part of CI:
//
//   node tests/live-cli/run.mjs                    # build, then every installed provider
//   node tests/live-cli/run.mjs --no-build         # reuse $CARGO_TARGET_DIR/debug
//   node tests/live-cli/run.mjs --only Codex,Claude
//
// Isolation: both devices use temp databases and workspaces (CENTURY_DB under a temp dir) and a
// local relay. The "Mac" device keeps the real HOME so each CLI finds its own login; the owner's
// Century data is never opened. Nothing is typed into the terminals by this script: a first-run
// trust prompt is answered by clicking its Needs you card (prompt.answer), as the owner does.
// Env LIVE_ANSWER_MIN (default 6) bounds the wait for each answer.
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { repoRoot, startDevice, startRelay, targetDir, waitFor, workDir } from "../e2e-real/lib.mjs";

const args = process.argv.slice(2);
const only = args.includes("--only") ? args[args.indexOf("--only") + 1].split(",") : null;
const ALL = ["Claude", "Codex", "Grok", "Agy", "OpenCode", "Pi"];
const BIN = { Claude: "claude", Codex: "codex", Grok: "grok", Agy: "agy", OpenCode: "opencode", Pi: "pi" };
const ANSWER_MS = Number(process.env.LIVE_ANSWER_MIN || 6) * 60_000;

if (!args.includes("--no-build")) {
  execFileSync("cargo", ["build", "--locked", "--manifest-path", join(repoRoot, "src-tauri", "Cargo.toml"),
    "--bin", "century-e2e-host", "--bin", "century-board"], { stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: targetDir } });
}
if (!existsSync(join(repoRoot, "relay", "node_modules", ".bin", "wrangler"))) {
  execFileSync("npm", ["ci", "--no-audit", "--no-fund"], { cwd: join(repoRoot, "relay"), stdio: "inherit" });
}
const installed = (name) => { try { execFileSync(process.platform === "win32" ? "where" : "which", [name], { stdio: "ignore" }); return true; } catch { return false; } };
const providers = ALL.filter((p) => (!only || only.includes(p)) && installed(BIN[p]));
console.log(`Providers on this machine: ${providers.join(", ") || "none"}`);

const work = workDir();
const relay = await startRelay(work);
const home = homedir();
const mac = await startDevice(work, "Live Mac", relay, { env: { HOME: home, USERPROFILE: home } });
const pc = await startDevice(work, "Live PC", relay);
const results = [];
try {
  for (const dev of [mac, pc]) await dev.invoke("desktop.teamRelayConfig", { url: relay.url, secret: relay.secret, verify: true });
  const made = await mac.invoke("desktop.spaceCreate", { name: "Live", wsFolderName: "", description: "" });
  const spaceId = made.space.id;
  const general = made.channels.find((c) => c.name === "general");
  const onboard = (dev, extra) => dev.invoke("desktop.spaceOnboard", {
    spaceId, pathMode: "default", wsFolderName: "live-ws", channelIds: [general.id], credMode: "local", agentMode: "clean", autoBrief: true, ...extra,
  });
  const seats = [];
  for (const provider of providers) {
    const res = await onboard(mac, { provider, agentName: `Live${provider}` });
    seats.push({ provider, id: res.sessionId, name: `Live${provider}` });
  }
  const viewer = await onboard(pc, { provider: "Claude", agentName: "PcViewer" });
  const gPc = viewer.channels[0].localTaskId;
  // Every seat starts in Century's terminal on call (what the setup's last screen does).
  for (const seat of seats) {
    try { seat.terminal = (await mac.invoke("session.runInCentury", { sessionId: seat.id })).terminalId; } catch (e) { seat.startError = e.message; }
  }
  // First-run trust prompts: Century shows "<CLI> asks to trust this folder" in Needs you and
  // never answers it by itself; this clicks the card's button through the op the window uses
  // (prompt.answer), as the owner does. Codex's hooks card is answered "Continue without
  // trusting" so the run does not change the owner's own Codex hook trust (~/.codex).
  const clicked = new Set();
  const clickTrust = async () => {
    const snap = await mac.invoke("snapshot");
    for (const p of snap.prompts || []) {
      if (p.status !== "pending" || !p.spec?.trust || clicked.has(p.id)) continue;
      const seat = seats.find((x) => x.id === p.sessionId);
      if (!seat) continue;
      const option = p.spec.trust === "hooks" ? p.spec.options.find((o) => /^continue without/i.test(o.label)) : p.spec.options.find((o) => o.trust);
      if (!option) continue;
      clicked.add(p.id);
      (seat.clicks ||= []).push(`${p.spec.title} → ${option.label}`);
      await mac.invoke("prompt.answer", { id: p.id, choice: option.id });
    }
  };
  await waitFor("every seat on the PC", async () => {
    await clickTrust();
    const ids = (await pc.invoke("task.members", { taskId: gPc })).map((m) => m.id);
    return seats.every((s) => ids.includes(s.id));
  }, { timeout: 60_000 });
  // One question per provider from the PC, all at once; each must answer on the PC.
  for (const seat of seats) {
    if (seat.startError) continue;
    seat.token = `PONG-${seat.provider.toUpperCase()}-${Math.random().toString(36).slice(2, 7)}`;
    seat.asked = Date.now();
    await pc.invoke("message.post", { taskId: gPc, kind: "question", recipientId: seat.id,
      body: `@${seat.name} live check: reply in this thread with exactly ${seat.token}` });
  }
  const deadline = Date.now() + ANSWER_MS;
  while (Date.now() < deadline && seats.some((s) => s.token && !s.answer)) {
    await clickTrust();
    const thread = await pc.invoke("task.thread", { taskId: gPc });
    for (const seat of seats) {
      if (!seat.token || seat.answer) continue;
      const m = thread.find((x) => x.sessionId === seat.id && String(x.body).includes(seat.token));
      if (m) { seat.answer = m.body; seat.ms = Date.now() - seat.asked; }
    }
    await new Promise((r) => setTimeout(r, 3000));
  }
  // What each terminal shows now (ANSI stripped), for any seat that did not answer.
  for (const seat of seats) {
    if (seat.answer || !seat.terminal) continue;
    let after = 0, text = "";
    const raw = [];
    for (let i = 0; i < 200; i++) {
      const r = await mac.invoke("terminal.read", { terminalId: seat.terminal, after }).catch(() => null);
      if (!r) break;
      raw.push(Buffer.from(r.data, "base64"));
      text += Buffer.from(r.data, "base64").toString("utf8");
      if (r.next === after) break;
      after = r.next;
    }
    writeFileSync(join(work, `raw-${seat.provider}.bin`), Buffer.concat(raw));
    const plain = text.replace(/\x1b\[[0-9;?<>=]*[ -\/]*[@-~]|\x1b\][^\x07\x1b]*(\x07|\x1b\\)|\x1b[()=>][0-9A-B]?/g, "").replace(/\r/g, "\n");
    seat.screen = plain.split("\n").map((l) => l.trimEnd()).filter(Boolean).slice(-25).join("\n");
  }
  const snap = await mac.invoke("snapshot");
  for (const seat of seats) {
    const row = snap.sessions.find((x) => x.id === seat.id) || {};
    const ok = Boolean(seat.answer);
    const clicks = seat.clicks ? ` · clicked: ${seat.clicks.join("; ")}` : "";
    results.push({ provider: seat.provider, ok, detail: (ok ? `answered in ${Math.round(seat.ms / 1000)} s` :
      seat.startError ? `did not start: ${seat.startError}` : `no answer in ${ANSWER_MS / 60000} min · status ${row.status} · attention ${row.terminalAttention || "-"}`) + clicks, screen: seat.screen });
  }
} finally {
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.provider.padEnd(9)} ${r.detail}${r.screen ? "\n    --- terminal ---\n    " + r.screen.replace(/\n/g, "\n    ") : ""}`);
  await mac.stop();
  await pc.stop();
  await relay.stop?.();
  console.log(`Temp dir: ${work}`);
}
process.exit(results.length && results.every((r) => r.ok) ? 0 : 1);
