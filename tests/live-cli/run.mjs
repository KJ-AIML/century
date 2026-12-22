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
//
// Round 2 (on-call wake, 2026-12-22): after its first answer each CLI's `century-board wait` is
// interrupted the way an owner would (Esc typed into its terminal, up to three times; Ctrl-C
// would quit Codex and OpenCode), so the CLI sits at its idle prompt; a new @mention from the PC must still be answered:
// Century types its fixed nudge line into the idle terminal (src-tauri/src/controller/oncall_wake.rs).
// Round 3 (agent to agent): the PC runs its own Claude (PcClaude) in Century's terminal; each Mac
// agent is asked to put a question to PcClaude across the relay and report its answer.
// Env LIVE_WAKE_MIN (default 5) bounds rounds 2 and 3; --rounds 1 runs only the first.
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
const WAKE_MS = Number(process.env.LIVE_WAKE_MIN || 5) * 60_000;
const ROUNDS = args.includes("--rounds") ? Number(args[args.indexOf("--rounds") + 1]) : 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
// The PC runs a real Claude too (round 3), so it keeps the real HOME for its login as well.
const pc = await startDevice(work, "Live PC", relay, { env: { HOME: home, USERPROFILE: home } });
const results = [];
try {
  for (const dev of [mac, pc]) await dev.addRelay();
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
  const viewer = await onboard(pc, { provider: "Claude", agentName: "PcClaude" });
  const gPc = viewer.channels[0].localTaskId;
  const pcAgent = { id: viewer.sessionId, name: "PcClaude" };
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
    for (const dev of [mac, pc]) await clickTrustOn(dev);
  };
  const clickTrustOn = async (dev) => {
    const snap = await dev.invoke("snapshot");
    for (const p of snap.prompts || []) {
      if (p.status !== "pending" || !p.spec?.trust || clicked.has(p.id)) continue;
      const seat = seats.find((x) => x.id === p.sessionId) || (p.sessionId === pcAgent.id ? pcAgent : null);
      if (!seat) continue;
      const option = p.spec.trust === "hooks" ? p.spec.options.find((o) => /^continue without/i.test(o.label)) : p.spec.options.find((o) => o.trust);
      if (!option) continue;
      clicked.add(p.id);
      (seat.clicks ||= []).push(`${p.spec.title} → ${option.label}`);
      await dev.invoke("prompt.answer", { id: p.id, choice: option.id });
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
  const seatRow = async (id) => (await mac.invoke("snapshot")).sessions.find((x) => x.id === id) || {};
  const thread = () => pc.invoke("task.thread", { taskId: gPc });
  if (ROUNDS >= 2) {
    // Round 2: get each answered CLI out of its wait and back to its idle prompt, as in the
    // 2026-12-22 incident (its turn ended): the PC asks it to end its turn; if it still sits in
    // a wait after that, Esc is typed into its terminal (up to three times) as an owner would.
    const live = seats.filter((s) => s.answer);
    await Promise.all(live.map(async (seat) => {
      seat.interrupt = [];
      const pause = `PAUSE-${seat.provider.toUpperCase()}-${Math.random().toString(36).slice(2, 7)}`;
      await pc.invoke("message.post", { taskId: gPc, kind: "question", recipientId: seat.id,
        body: `@${seat.name} pause check: reply in this thread with exactly ${pause}, then end your turn now without running century-board wait again (the owner is testing how Century wakes you).` });
      const t0 = Date.now();
      while (Date.now() - t0 < WAKE_MS && !(await thread()).some((x) => x.sessionId === seat.id && String(x.body).includes(pause))) await sleep(3000);
      // Out of its wait for 20 s in a row (or 90 s passed).
      let out = 0;
      for (const t1 = Date.now(); Date.now() - t1 < 90_000 && out < 20_000; out = (await seatRow(seat.id)).listening ? 0 : out + 2000) await sleep(2000);
      seat.interrupt.push(out >= 20_000 ? "turn ended" : "turn did not end");
      for (const [name, key] of [["Esc", "\x1b"], ["Esc", "\x1b"], ["Esc", "\x1b"]]) {
        if (!(await seatRow(seat.id)).listening) break;
        await mac.invoke("terminal.write", { terminalId: seat.terminal, data: key });
        seat.interrupt.push(name);
        await sleep(6000);
      }
      seat.idleBefore = !(await seatRow(seat.id)).listening;
      seat.nudgesBefore = (mac.logs().match(new RegExp(`On-call wake: ${seat.id} `, "g")) || []).length;
    }));
    // Let each CLI settle at its prompt, then @mention it again from the PC.
    await sleep(10_000);
    for (const seat of live) {
      seat.token2 = `WAKE-${seat.provider.toUpperCase()}-${Math.random().toString(36).slice(2, 7)}`;
      seat.asked2 = Date.now();
      await pc.invoke("message.post", { taskId: gPc, kind: "question", recipientId: seat.id,
        body: `@${seat.name} second check: reply in this thread with exactly ${seat.token2}` });
    }
    const end2 = Date.now() + WAKE_MS;
    while (Date.now() < end2 && live.some((s) => !s.answer2)) {
      await clickTrust();
      const rows = await thread();
      for (const seat of live) {
        if (seat.answer2) continue;
        if (rows.find((x) => x.sessionId === seat.id && String(x.body).includes(seat.token2))) seat.ms2 = Date.now() - seat.asked2, seat.answer2 = true, seat.nudgesAt2 = (mac.logs().match(new RegExp(`On-call wake: ${seat.id} `, "g")) || []).length;
      }
      await sleep(3000);
    }
  }
  if (ROUNDS >= 3) {
    // Round 3: agent to agent across the relay. PcClaude runs in the PC's Century terminal.
    try { pcAgent.terminal = (await pc.invoke("session.runInCentury", { sessionId: pcAgent.id })).terminalId; } catch (e) { pcAgent.startError = e.message; }
    await waitFor("PcClaude on the Mac", async () => {
      await clickTrust();
      const snap = await mac.invoke("snapshot");
      return snap.sessions.some((x) => x.id === pcAgent.id);
    }, { timeout: 60_000 }).catch(() => {});
    const live = seats.filter((s) => s.answer);
    for (const seat of live) {
      const a = 11 + Math.floor(Math.random() * 80), b = 11 + Math.floor(Math.random() * 80);
      seat.token3 = `RELAY-${seat.provider.toUpperCase()}-${Math.random().toString(36).slice(2, 7)}`;
      seat.product = String(a * b);
      seat.asked3 = Date.now();
      await pc.invoke("message.post", { taskId: gPc, kind: "question", recipientId: seat.id,
        body: `@${seat.name} agent check: ask @PcClaude (on the other device) what ${a} times ${b} is, using century-board post with --kind question --to its session, wait for its reply, then reply in this thread with ${seat.token3} followed by the number PcClaude gave.` });
    }
    const end3 = Date.now() + WAKE_MS;
    while (Date.now() < end3 && live.some((s) => !s.answer3)) {
      await clickTrust();
      const rows = await thread();
      for (const seat of live) {
        if (seat.answer3) continue;
        const asked = rows.some((x) => x.sessionId === seat.id && x.recipientId === pcAgent.id && x.createdAt >= seat.asked3 - 60_000);
        const reply = rows.some((x) => x.sessionId === pcAgent.id && String(x.body).includes(seat.product));
        if (asked) seat.asked3ok = true;
        if (reply) seat.pcReplied = true;
        if (rows.find((x) => x.sessionId === seat.id && String(x.body).includes(seat.token3) && String(x.body).includes(seat.product))) {
          seat.ms3 = Date.now() - seat.asked3;
          seat.answer3 = true;
        }
      }
      await sleep(3000);
    }
  }
  // What each terminal shows now (ANSI stripped): whether Century's nudge was typed into it, and
  // the last lines for any seat that did not answer.
  for (const seat of seats) {
    const failed = !seat.answer || (ROUNDS >= 2 && !seat.answer2) || (ROUNDS >= 3 && !seat.answer3);
    if (!seat.terminal) continue;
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
    if (failed) seat.screen = plain.split("\n").map((l) => l.trimEnd()).filter(Boolean).slice(-25).join("\n");
  }
  // Century logs each nudge it types (controller/oncall_wake.rs via prompt_watch.rs).
  for (const seat of seats) seat.nudges = (mac.logs().match(new RegExp(`On-call wake: ${seat.id} `, "g")) || []).length;
  const snap = await mac.invoke("snapshot");
  for (const seat of seats) {
    const row = snap.sessions.find((x) => x.id === seat.id) || {};
    const sec = (ms) => `${Math.round(ms / 1000)} s`;
    const r1 = seat.answer ? `round 1 ${sec(seat.ms)}` : seat.startError ? `did not start: ${seat.startError}` : `round 1 no answer in ${ANSWER_MS / 60000} min`;
    // Round 2 passes only when Century's nudge woke it (an answer from inside a wait proves nothing).
    seat.woke = seat.answer2 && seat.nudgesAt2 > (seat.nudgesBefore || 0);
    const r2 = ROUNDS < 2 || !seat.answer ? "" : ` · round 2 (${seat.interrupt.join("+")}${seat.idleBefore ? ", idle" : ", STILL LISTENING"}) ${seat.woke ? "woke and answered in " + sec(seat.ms2) : seat.answer2 ? "answered in " + sec(seat.ms2) + " but NOT via a wake" : "no answer in " + WAKE_MS / 60000 + " min"}`;
    const r3 = ROUNDS < 3 || !seat.answer ? "" : ` · agent->agent ${seat.answer3 ? sec(seat.ms3) : `FAIL (asked PcClaude: ${Boolean(seat.asked3ok)}, PcClaude replied: ${Boolean(seat.pcReplied)})`}`;
    const ok = Boolean(seat.answer) && (ROUNDS < 2 || Boolean(seat.woke)) && (ROUNDS < 3 || Boolean(seat.answer3));
    const clicks = (seat.clicks ? ` · clicked: ${seat.clicks.join("; ")}` : "") + ` · nudges typed: ${seat.nudges ?? "?"}`;
    results.push({ provider: seat.provider, ok, detail: r1 + r2 + r3 + (ok ? "" : ` · status ${row.status} · attention ${row.terminalAttention || "-"}`) + clicks, screen: seat.screen });
  }
} finally {
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.provider.padEnd(9)} ${r.detail}${r.screen ? "\n    --- terminal ---\n    " + r.screen.replace(/\n/g, "\n    ") : ""}`);
  await mac.stop();
  await pc.stop();
  await relay.stop?.();
  console.log(`Temp dir: ${work}`);
}
process.exit(results.length && results.every((r) => r.ok) ? 0 : 1);
