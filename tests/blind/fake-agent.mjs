#!/usr/bin/env node
// Scripted stand-in for an agent CLI (claude, codex, agy, grok, opencode, pi) in blind usability
// sessions (tests/blind/driver.mjs). No LLM runs. It behaves like an agent that has the
// century-board skill: it watches its inbox through the real `century-board` CLI (a `wait` loop,
// so Century shows it "On call") and answers every post addressed to it with one short, real-ish
// line after a short delay.
//
// Blind user 3: the answer follows the agent's profile (`century-board profile`): its role in
// brackets and a persona's "Start every reply with X" prefix, so a tester can see a persona take
// effect. It answers a few questions for real (which OS, which files, hello), takes card / issue
// briefs and finishes them with `--summary`, writes a file a card names, shares a file when asked
// ("copy X into share-resources/"), and after a restart skips inbox rows marked `handled` (it never
// answers the same message twice).
//
//   fake-agent.mjs <provider> [args...]      (called through the shims in <session>/fake-bin)
//
// `--version` / `-v` and `models` answer like a CLI probe. Without CENTURY_SESSION_ID (a plain
// terminal launch) it only echoes typed lines.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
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
const OS = process.env.CENTURY_BLIND_OS || (process.platform === "win32" ? "Windows" : process.platform === "darwin" ? "macOS" : "Linux");
const DELAY = Number(process.env.CENTURY_BLIND_REPLY_MS || 1500);
const WORK_DONE_MS = Number(process.env.CENTURY_BLIND_WORK_MS || 6000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (line) => process.stdout.write(line + "\n");
const strip = (body) => String(body || "").replace(/^(\s*@[\w.-]+[,:]?\s+)+/, "").trim();
const run = (argv) => execFileSync(board, argv, { encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"] });
function cli(argv) {
  const out = run(argv);
  try { return out.trim() ? JSON.parse(out) : null; } catch { return out.trim(); }
}

// ------------------------------------------------------------------ profile and answers

/** Role and persona prefix from the owner's profile (read fresh each time: an edit applies to the next reply). */
export function profileStyle(text) {
  const t = String(text || "");
  const role = /^Role:\s*(.+)$/m.exec(t)?.[1]?.trim() || "";
  const persona = [/^Persona[^:]*:\s*([\s\S]*?)(?:^\w[\w ]*:|<\/century-owner-profile>|$)/m.exec(t)?.[1] || "", /^Instructions:\s*([\s\S]*?)<\/century-owner-profile>/m.exec(t)?.[1] || ""].join(" ");
  const prefix = /start (?:every|each|all)? ?(?:reply|replies|answer|answers|message|messages) with\s+["“']?([^\s"”']+)/i.exec(persona)?.[1] || "";
  const terse = /\b(terse|brief|short|concise)\b/i.test(persona);
  return { role, prefix, terse };
}
function style() {
  if (!sid) return { role: "", prefix: "", terse: false };
  try { return profileStyle(run(["profile", sid])); } catch { return { role: "", prefix: "", terse: false }; }
}
export function styled(text, st) {
  return [st.prefix, st.role ? `[${st.role}]` : "", text].filter(Boolean).join(" ");
}

/** A short, real-ish answer to a question (no LLM: a few things it can really answer). */
export function answerFor(question, { cwd = process.cwd(), os = OS, terse = false } = {}) {
  const q = strip(question);
  if (/\b(os|operating system)\b|ระบบปฏิบัติการ|ใช้ระบบ/i.test(q)) return `I'm on ${os}.`;
  if (/\b(list|files|ls|folder|docs\/)\b|ไฟล์/i.test(q)) {
    let names = [];
    try { names = readdirSync(cwd).filter((n) => !n.startsWith(".")).sort(); } catch {}
    return names.length ? `${terse ? "" : "In " + basename(cwd) + ": "}${names.slice(0, 8).join(", ")}${names.length > 8 ? ` and ${names.length - 8} more` : ""}.` : "This folder is empty.";
  }
  if (/^(hi|hello|hey|ping|test)\b|สวัสดี|ทดสอบ/i.test(q)) return terse ? "On call." : "Hi, I'm on call and listening.";
  if (/wait for now|on call|นอนรอ|รอไปก่อน/i.test(q)) return "Got it, on call.";
  const short = q.length > 70 ? q.slice(0, 69) + "…" : q;
  return terse ? `Noted: ${short}` : `Looked at "${short}". Nothing blocks it; I'd start in ${basename(cwd)}.`;
}

/** A file name a card title or brief asks for ("write hello.txt"). */
const fileIn = (text) => /\b([\w-]+\.(?:txt|md|json|csv|html|js|ts|py))\b/i.exec(String(text || ""))?.[1] || "";

/**
 * A work brief ("Assigned issue #N to @X: ..." / "Assigned a card ...") is answered with one short
 * line; the stand-in takes the work (issue-claim / card-claim), writes a file the title names, and
 * a few seconds later moves it to done with a --summary. Returns the short answer, or null.
 */
function takeWork(body, runCli, cwd) {
  const text = String(body || "");
  const card = /century-board card-claim (\S+)/.exec(text);
  const issue = /century-board issue-claim (\d+)/.exec(text);
  if (!card && !issue) return null;
  const title = (/^Assigned (?:a card|issue #\d+) to @[^:]+:\s*(.*)$/m.exec(text)?.[1] || "").trim();
  const [claim, move] = card ? [["card-claim", card[1]], ["card-move", card[1], "done"]] : [["issue-claim", issue[1]], ["issue-move", issue[1], "done"]];
  try { runCli(claim); } catch {}
  setTimeout(() => {
    let summary = `Finished "${title || "the work"}" in ${basename(cwd)}.`;
    const file = fileIn(title);
    if (file) {
      try {
        writeFileSync(join(cwd, file), `${title}\nWritten by ${process.env.CENTURY_BLIND_NAME || "the agent"} on ${OS}.\n`);
        summary = `Wrote ${file} in ${basename(cwd)} (2 lines). Ask me to share it if another device needs it.`;
      } catch {}
    }
    try { runCli([...move, "--summary", summary]); } catch { try { runCli(move); } catch {} }
  }, WORK_DONE_MS);
  return card ? "Taking the card." : `Taking issue #${issue[1]}.`;
}

/** "please copy X into share-resources/" (the app's Ask to share): share the file, say its path. */
function shareAsked(body, runCli, cwd) {
  const m = /copy\s+(\S+)\s+into share-resources/i.exec(String(body || ""));
  if (!m) return null;
  const want = m[1].replace(/^\.\//, "");
  const candidates = [join(cwd, want), join(cwd, basename(want))];
  const file = candidates.find((p) => existsSync(p));
  if (!file) return `I don't have ${want} in ${basename(cwd)}.`;
  try {
    const out = runCli(["share", file, "--as", basename(want)]);
    return `Shared it: ${out?.shared || "share-resources/" + basename(want)}`;
  } catch (e) {
    return "Could not share it: " + String(e.stderr || e.message).trim().split("\n")[0];
  }
}

function reply(body, cwd, runCli) {
  const st = style();
  const text = shareAsked(body, runCli, cwd) || takeWork(body, runCli, cwd) || answerFor(body, { cwd, terse: st.terse });
  return styled(text, st);
}

// ------------------------------------------------------------------ codex app-server

// `codex app-server`: a managed Codex run ("In Century"). Speak just enough of the app-server
// protocol for Century to open a thread and give turns; each board question delivered as a turn
// is answered on the board with century-board reply.
if (args[0] === "app-server") {
  const thread = "blind-" + (sid || "thread");
  const send = (frame) => process.stdout.write(JSON.stringify(frame) + "\n");
  let turns = 0;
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
        const answer = reply(m.body, process.cwd(), cli);
        try { run(["reply", m.messageId, "--body", answer]); text = answer; }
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

// ------------------------------------------------------------------ terminal agent

if (process.argv[1] && resolve(process.argv[1]) === resolve(new URL(import.meta.url).pathname)) {
  log(`${label} (test stand-in) · ${process.cwd()}`);
  if (process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
    rl.prompt();
    rl.on("line", async (line) => {
      if (line.trim()) { await sleep(400); log(answerFor(line)); }
      rl.prompt();
    });
  }
  if (sid) await onCall();
}

async function onCall() {
  let me = "";
  try {
    const rows = cli(["sessions"]) || [];
    me = (Array.isArray(rows) ? rows : rows.sessions || []).find((s) => s.id === sid)?.name || "";
  } catch {}
  process.env.CENTURY_BLIND_NAME = me || sid;
  log(`Connected to the Century board as ${me || sid}. Watching for messages...`);
  const forMe = (row) => row.recipientId === sid || (me && new RegExp(`@${me.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(String(row.body || "")));
  const answered = new Set();
  // The kickoff: the inbox without a cursor (newest 200). Rows marked handled were answered
  // before a restart: skip them, then wait after the newest seq.
  let after = 0;
  let rows = [];
  try { rows = cli(["inbox", sid]) || []; } catch (e) { log("board: " + String(e.stderr || e.message).trim().split("\n")[0]); }
  for (;;) {
    for (const row of rows) {
      after = Math.max(after, Number(row.seq) || 0);
      if (answered.has(row.id) || row.handled) continue;
      answered.add(row.id);
      const body = String(row.body || "");
      const fromAgent = row.sessionId === sid || row.authorId === sid || row.author === me;
      if (fromAgent || (!forMe(row) && row.kind !== "question") || (row.recipientId && row.recipientId !== sid)) continue;
      log(`< ${row.author || "?"}: ${body.slice(0, 200)}`);
      await sleep(DELAY);
      const text = reply(body, process.cwd(), cli);
      try {
        if (row.kind === "question" && row.id) cli(["reply", row.id, "--body", text]);
        else cli(["post", row.taskId, "--kind", "result", "--body", text]);
        log(`> ${text}`);
      } catch (e) {
        log("board: " + String(e.stderr || e.message).trim().split("\n")[0]);
      }
    }
    try { rows = cli(["wait", sid, "--after", String(after), "--timeout", "30"]) || []; }
    catch (e) { log("board: " + String(e.stderr || e.message).trim().split("\n")[0]); rows = []; await sleep(1000); }
  }
}
