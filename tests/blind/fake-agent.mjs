#!/usr/bin/env node
// Scripted stand-in for an agent CLI (claude, codex, agy, grok, opencode, pi) in blind usability
// sessions (tests/blind/driver.mjs). No LLM runs. It behaves like an agent that has the
// century-board skill: it watches its inbox through the real `century-board` CLI and answers
// every post addressed to it with "On it: <text>" after a short delay.
//
//   fake-agent.mjs <provider> [args...]      (called through the shims in <session>/fake-bin)
//
// `--version` / `-v` and `models` answer like a CLI probe. Without CENTURY_SESSION_ID (a plain
// terminal launch) it only echoes typed lines.
import { execFileSync } from "node:child_process";
import { createInterface } from "node:readline";

const [provider = "claude", ...args] = process.argv.slice(2);
const label = { claude: "Claude Code", codex: "Codex", agy: "Agy", grok: "Grok", opencode: "OpenCode", pi: "Pi" }[provider] || provider;
if (args.includes("--version") || args.includes("-v") || args[0] === "version") {
  console.log(`${label} 1.0.0 (test stand-in)`);
  process.exit(0);
}
if (args[0] === "models") process.exit(0);

// Blind user 2 #2/#4/#14: a work brief ("Assigned issue #N to @X: ..." / "Assigned a card ...")
// is answered with one short line, not echoed; the stand-in then takes the work with
// century-board (issue-claim / card-claim) and, a few seconds later, moves it to done, the way
// the brief asks. Returns the short answer, or null for any other post.
const WORK_DONE_MS = Number(process.env.CENTURY_BLIND_WORK_MS || 6000);
function takeWork(body, run) {
  const text = String(body || "");
  const card = /century-board card-claim (\S+)/.exec(text);
  const issue = /century-board issue-claim (\d+)/.exec(text);
  if (!card && !issue) return null;
  const [claim, move] = card ? [["card-claim", card[1]], ["card-move", card[1], "done"]] : [["issue-claim", issue[1]], ["issue-move", issue[1], "done"]];
  try { run(claim); } catch {}
  setTimeout(() => { try { run(move); } catch {} }, WORK_DONE_MS);
  return "On it: " + (card ? "taking the card." : `taking issue #${issue[1]}.`);
}

// `codex app-server`: a managed Codex run ("In Century"). Speak just enough of the app-server
// protocol for Century to open a thread and give turns; each board question delivered as a turn
// is answered on the board with "On it: <text>", the way the century-board prompt asks.
if (args[0] === "app-server") {
  const thread = "blind-" + (process.env.CENTURY_SESSION_ID || "thread");
  const send = (frame) => process.stdout.write(JSON.stringify(frame) + "\n");
  let turns = 0;
  const boardCli = process.env.CENTURY_BLIND_BOARD || "century-board";
  createInterface({ input: process.stdin }).on("line", (line) => {
    let r;
    try { r = JSON.parse(line); } catch { return; }
    if (r.method === "initialize") return send({ id: r.id, result: { userAgent: "codex-blind-stand-in" } });
    if (r.method === "thread/start") return send({ id: r.id, result: { thread: { id: thread }, model: "stand-in", reasoningEffort: "low", approvalPolicy: "on-request" } });
    if (r.method === "configRequirements/read") return send({ id: r.id, result: { requirements: null } });
    if (r.method === "model/list") return send({ id: r.id, result: { data: [{ id: "stand-in", model: "stand-in", displayName: "stand-in", defaultReasoningEffort: "low", supportedReasoningEfforts: [{ reasoningEffort: "low" }], hidden: false }], nextCursor: null } });
    if (r.method === "account/rateLimits/read") return send({ id: r.id, result: { accountId: "blind", rateLimits: null } });
    if (r.method !== "turn/start") { if (r.id !== undefined && r.method) send({ id: r.id, result: {} }); return; }
    const turn = "turn-" + ++turns;
    send({ id: r.id, result: { turn: { id: turn, status: "inProgress" } } });
    send({ method: "turn/started", params: { threadId: thread, turn: { id: turn, status: "inProgress" } } });
    let text = "Done.";
    for (const input of r.params?.input || []) {
      for (const row of String(input.text || "").split("\n")) {
        if (!row.startsWith("{")) continue;
        let m; try { m = JSON.parse(row); } catch { continue; }
        if (m.kind !== "question" || !m.messageId) continue;
        const run = (a) => execFileSync(boardCli, a, { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] });
        const answer = takeWork(m.body, run) || "On it: " + String(m.body || "").replace(/^(\s*@[\w.-]+[,:]?\s+)+/, "").trim().slice(0, 400);
        try { execFileSync(boardCli, ["reply", m.messageId, "--body", answer], { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] }); text = answer; }
        catch (e) { text = "board: " + String(e.stderr || e.message).trim().split("\n")[0]; }
      }
    }
    setTimeout(() => {
      const item = { id: "msg-" + turns, type: "agentMessage", text };
      send({ method: "item/completed", params: { threadId: thread, turnId: turn, item } });
      send({ method: "turn/completed", params: { threadId: thread, turn: { id: turn, status: "completed", items: [item] } } });
    }, 300);
  }).on("close", () => process.exit(0));
  await new Promise(() => {});
}

const sid = process.env.CENTURY_SESSION_ID || "";
const board = process.env.CENTURY_BLIND_BOARD || "century-board";
const DELAY = Number(process.env.CENTURY_BLIND_REPLY_MS || 1500);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (line) => process.stdout.write(line + "\n");

function cli(argv) {
  const out = execFileSync(board, argv, { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] });
  return out.trim() ? JSON.parse(out) : null;
}
const strip = (body) => String(body || "").replace(/^(\s*@[\w.-]+[,:]?\s+)+/, "").trim();

log(`${label} (test stand-in) · ${process.cwd()}`);
if (process.stdin.isTTY) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
  rl.prompt();
  rl.on("line", async (line) => {
    if (line.trim()) { await sleep(400); log(`On it: ${line.trim()}`); }
    rl.prompt();
  });
}

if (sid) {
  let me = "";
  try {
    const rows = cli(["sessions"]) || [];
    me = (Array.isArray(rows) ? rows : rows.sessions || []).find((s) => s.id === sid)?.name || "";
  } catch {}
  log(`Connected to the Century board as ${me || sid}. Watching for messages...`);
  const answered = new Set();
  let after = 0;
  let first = true;
  for (;;) {
    let rows = [];
    try { rows = cli(["inbox", sid, "--after", String(after)]) || []; } catch (e) { log("board: " + String(e.stderr || e.message).trim().split("\n")[0]); }
    for (const row of rows) {
      after = Math.max(after, Number(row.seq) || 0);
      if (answered.has(row.id)) continue;
      answered.add(row.id);
      const body = String(row.body || "");
      const fromAgent = row.authorId === sid || row.author === sid || row.author === me || /^On it:/.test(body);
      const forMe = row.recipientId === sid || (me && new RegExp(`@${me.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(body));
      // On start, only pick up what was addressed to this agent directly (a first message).
      if (fromAgent || (first && !forMe) || (!forMe && row.kind !== "question")) continue;
      const work = takeWork(body, (a) => cli(a));
      const text = work ? work.replace(/^On it: /, "") : strip(body).slice(0, 400);
      log(`< ${row.author || "?"}: ${body.slice(0, 200)}`);
      await sleep(DELAY);
      try {
        if (row.kind === "question" && row.id) cli(["reply", row.id, "--body", `On it: ${text}`]);
        else cli(["post", row.taskId, "--kind", "result", "--body", `On it: ${text}`]);
        log(`> On it: ${text}`);
      } catch (e) {
        log("board: " + String(e.stderr || e.message).trim().split("\n")[0]);
      }
    }
    first = false;
    await sleep(1000);
  }
}
