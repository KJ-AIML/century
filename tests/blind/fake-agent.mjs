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
      const text = strip(body).slice(0, 400);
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
