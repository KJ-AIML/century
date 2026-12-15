// Agent profiles (docs/team/2026-12-11-loki-agent-profiles.md) on two devices of their own
// ("Profile Mac", "Profile PC") on the shared local relay. Provider CLIs are stand-ins on the
// Mac's PATH, never a real CLI:
// - `codex` speaks just enough app-server protocol, logs every turn's input and the MCP
//   overrides it was started with, and answers board questions;
// - `claude` logs its arguments and the system prompt / MCP config files they name.
// Checks: the persona and instructions reach the agent's prompt (fenced as owner instructions,
// before the board message), the MCP server's secret reaches only the 0600 file or the process
// environment, and the role is visible on the other device.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { waitFor } from "./lib.mjs";

const SECRET = "ghp_e2e_profile_secret_42";
const API_KEY = "sk-e2e-api-key-never-logged-7";

const CODEX = `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const { appendFileSync } = require("node:fs");
const log = (row) => appendFileSync(process.env.CENTURY_E2E_PROFILE_LOG, JSON.stringify(row) + "\\n");
const args = process.argv.slice(2);
if (args[0] !== "app-server") process.exit(0);
log({ who: "codex", args, token: process.env.GITHUB_TOKEN || "", apiKey: Boolean(process.env.CODEX_API_KEY) && Boolean(process.env.OPENAI_API_KEY) });
const thread = "profile-" + (process.env.CENTURY_SESSION_ID || "t");
const send = (f) => process.stdout.write(JSON.stringify(f) + "\\n");
let turns = 0;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  let r; try { r = JSON.parse(line); } catch { return; }
  if (r.method === "initialize") return send({ id: r.id, result: { userAgent: "codex-profile-stand-in" } });
  if (r.method === "thread/start") return send({ id: r.id, result: { thread: { id: thread }, model: "stand-in", reasoningEffort: "low", approvalPolicy: "on-request" } });
  if (r.method !== "turn/start") { if (r.id !== undefined && r.method) send({ id: r.id, result: {} }); return; }
  const turn = "turn-" + ++turns;
  const text = (r.params.input || []).map((i) => String(i.text || "")).join("\\n---\\n");
  log({ who: "codex", turn: text });
  send({ id: r.id, result: { turn: { id: turn, status: "inProgress" } } });
  send({ method: "turn/started", params: { threadId: thread, turn: { id: turn } } });
  for (const row of text.split("\\n")) {
    if (!row.startsWith("{")) continue;
    let m; try { m = JSON.parse(row); } catch { continue; }
    if (m.kind === "question" && m.messageId) {
      try { execFileSync("century-board", ["reply", m.messageId, "--body", "Reviewed as Dev review."], { stdio: "ignore" }); } catch {}
    }
  }
  setTimeout(() => send({ method: "turn/completed", params: { threadId: thread, turn: { id: turn, status: "completed", items: [] } } }), 200);
}).on("close", () => process.exit(0));
`;

const CLAUDE = `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const after = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : ""; };
const mcp = (args.find((a) => a.startsWith("--mcp-config=")) || "").slice("--mcp-config=".length);
const read = (p) => { try { return readFileSync(p, "utf8"); } catch { return ""; } };
appendFileSync(process.env.CENTURY_E2E_PROFILE_LOG, JSON.stringify({ who: "claude", args, apiKey: Boolean(process.env.ANTHROPIC_API_KEY), system: read(after("--append-system-prompt-file")), mcp: mcp && read(mcp), mcpPath: mcp }) + "\\n");
setInterval(() => {}, 1000);
`;

export function agentProfileFlows({ relay, work, startExtra }) {
  const s = {};
  const sep = process.platform === "win32" ? ";" : ":";
  const bin = join(work, "profile-bin");
  const logFile = join(work, "profile-agents.log");
  const rows = () => (existsSync(logFile) ? readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const session = async (dev, id) => (await dev.invoke("snapshot")).sessions.find((x) => x.id === id);
  const onboard = (dev, extra) => dev.invoke("desktop.spaceOnboard", {
    spaceId: s.spaceId, pathMode: "custom", customBase: join(dev.root, "spaces"), wsFolderName: "profiles-ws", channelIds: [s.general.id],
    credMode: "local", agentMode: "clean", autoBrief: false, ...extra,
  });
  const steps = [
    ["profiles (setup): a Mac with Cal (managed Codex) and Rex (Claude), and a PC in Space Profiles", async () => {
      // The stand-ins are Node scripts with a shebang; Windows looks for .exe / .cmd.
      if (process.platform === "win32") { s.skip = true; return; }
      mkdirSync(bin, { recursive: true });
      for (const [name, body] of [["codex", CODEX], ["claude", CLAUDE]]) {
        writeFileSync(join(bin, name), body);
        chmodSync(join(bin, name), 0o755);
      }
      s.mac = await startExtra("Profile Mac", { dir: "profile-mac", env: { PATH: bin + sep + process.env.PATH, CENTURY_E2E_CODEX_STAND_IN: bin, CENTURY_E2E_PROFILE_LOG: logFile } });
      s.pc = await startExtra("Profile PC", { dir: "profile-pc" });
      for (const dev of [s.mac, s.pc]) await dev.invoke("desktop.teamRelayConfig", { url: relay.url, secret: relay.secret, verify: true });
      const made = await s.mac.invoke("desktop.spaceCreate", { name: "Profiles", wsFolderName: "", description: "" });
      s.spaceId = made.space.id;
      s.general = made.channels.find((c) => c.name === "general");
      const cal = await onboard(s.mac, { provider: "Codex", agentName: "Cal", codexRun: "cards" });
      s.cal = cal.sessionId;
      s.gMac = cal.channels[0].localTaskId;
      s.rex = (await onboard(s.mac, { provider: "Claude", agentName: "Rex" })).sessionId;
      const pc = await onboard(s.pc, { provider: "Claude", agentName: "Pia" });
      s.gPc = pc.channels[0].localTaskId;
      await waitFor("Cal on the PC", async () => (await s.pc.invoke("task.members", { taskId: s.gPc })).some((m) => m.id === s.cal), { timeout: 40_000 });
    }],

    ["profiles: the Mac sets Cal's and Rex's profiles; secrets stay names in every answer", async () => {
      if (s.skip) return;
      await s.mac.invoke("desktop.spaceSecretSet", { spaceId: s.spaceId, keyName: "GH_PAT", value: SECRET });
      await s.mac.invoke("desktop.spaceSecretSet", { spaceId: s.spaceId, keyName: "AI_KEY", value: API_KEY });
      const templates = await s.mac.invoke("agent.templates.list", {});
      const dev = templates.find((t) => t.id === "dev-reviewer");
      assert.ok(dev && dev.th.role, "built-in templates in English and Thai");
      const mcpServers = [{ name: "github", command: "npx", args: ["-y", "server-github"], env: [{ var: "GITHUB_TOKEN", secret: "GH_PAT" }] }];
      const cal = await s.mac.invoke("agent.profile.set", { sessionId: s.cal, role: "Dev review", persona: "Terse and direct. Verdict first.",
        instructions: "Always name the file and line.", template: "dev-reviewer", mcpServers, auth: { mode: "apiKey", secret: "AI_KEY" } });
      assert.deepEqual(cal.auth.env, ["CODEX_API_KEY", "OPENAI_API_KEY"]);
      assert.equal(cal.role, "Dev review");
      assert.deepEqual(cal.missingSecrets, []);
      await s.mac.invoke("agent.profile.set", { sessionId: s.rex, role: "Infrastructure", persona: "Calm.", instructions: "Show commands first.",
        mcpServers, mcpExclusive: true, tools: { allow: ["Read"], deny: ["WebFetch"] }, auth: { mode: "apiKey", secret: "AI_KEY" } });
      const snap = await s.mac.invoke("snapshot");
      assert.equal(snap.sessions.find((x) => x.id === s.cal).role, "Dev review");
      assert.equal(snap.sessions.find((x) => x.id === s.cal).authKey, "AI_KEY", "the profile shows which key bills it");
      assert.ok(!JSON.stringify(snap).includes(API_KEY));
      assert.ok(!JSON.stringify(snap).includes(SECRET));
      assert.ok(!JSON.stringify(await s.mac.invoke("agent.profile.get", { sessionId: s.cal })).includes(SECRET));
      await assert.rejects(s.mac.invoke("agent.profile.launch", { sessionId: s.cal }), /Unknown/);
    }],

    ["profiles: Cal (fake Codex) gets the persona and instructions before the board message; the secret only in its env", async () => {
      if (s.skip) return;
      await s.mac.invoke("session.reopen", { sessionId: s.cal });
      await waitFor("Cal ready", async () => ["ready", "review"].includes((await session(s.mac, s.cal))?.status), { timeout: 30_000 });
      const start = rows().find((r) => r.who === "codex" && r.args);
      assert.ok(start.args.includes('mcp_servers.github.env_vars=["GITHUB_TOKEN"]'), JSON.stringify(start.args));
      assert.ok(!start.args.join(" ").includes(SECRET), "no secret in arguments");
      assert.equal(start.token, SECRET, "the secret reaches the app-server environment");
      assert.equal(start.apiKey, true, "API key sign-in: CODEX_API_KEY and OPENAI_API_KEY are set");
      const asked = await s.pc.invoke("message.post", { taskId: s.gPc, kind: "question", recipientId: s.cal, body: "@Cal review the release notes" });
      const turn = await waitFor("Cal's turn", async () => rows().find((r) => r.turn && r.turn.includes("review the release notes")), { timeout: 60_000 });
      const text = turn.turn;
      const owner = text.indexOf("<century-owner-profile>");
      assert.ok(owner >= 0, text.slice(0, 400));
      assert.ok(text.includes("Role: Dev review") && text.includes("Terse and direct. Verdict first.") && text.includes("Always name the file and line."));
      assert.ok(owner < text.indexOf("Century task board delivered a question"), "the owner block comes first");
      assert.ok(!text.includes(SECRET));
      await waitFor("Cal's answer on the PC", async () =>
        (await s.pc.invoke("task.thread", { taskId: s.gPc })).find((m) => m.replyTo === asked.id && m.sessionId === s.cal), { timeout: 60_000 });
    }],

    ["profiles: Rex (fake Claude) starts with its system prompt file, a 0600 MCP config and tool rules", async () => {
      if (s.skip) return;
      await s.mac.invoke("session.runInCentury", { sessionId: s.rex });
      const row = await waitFor("Rex started", async () => rows().find((r) => r.who === "claude"), { timeout: 20_000 });
      assert.ok(row.args.includes("--append-system-prompt-file"), JSON.stringify(row.args));
      assert.ok(row.system.includes("century-board inbox") && row.system.includes("Role: Infrastructure") && row.system.includes("Show commands first."));
      assert.ok(row.args.includes("--strict-mcp-config") && row.args.includes("--allowedTools=Read") && row.args.includes("--disallowedTools=WebFetch"));
      assert.ok(row.mcp.includes(SECRET), "the secret is resolved into the MCP config file");
      assert.equal(statSync(row.mcpPath).mode & 0o777, 0o600);
      assert.ok(!row.mcpPath.startsWith(join(s.mac.root, "spaces")), "the file lives in app data, not in the project");
      assert.ok(!row.args.join(" ").includes(SECRET) && !row.args.join(" ").includes("Calm."), "no secret or owner prose on the command line");
      assert.equal(row.apiKey, true, "ANTHROPIC_API_KEY reaches Rex's process");
      assert.ok(!row.args.join(" ").includes(API_KEY) && !row.mcp.includes(API_KEY) && !row.system.includes(API_KEY), "the key is in no argument or file");
      for (const id of [s.rex, s.cal]) {
        const logs = JSON.stringify(await s.mac.invoke("session.logs", { sessionId: id }));
        assert.ok(!logs.includes(API_KEY) && !logs.includes(SECRET), "no secret in the transcript");
      }
    }],

    ["profiles: the PC sees Cal's role and persona (Space detail and Members); never the MCP config", async () => {
      if (s.skip) return;
      const agent = await waitFor("Cal's role on the PC", async () => {
        const d = await s.pc.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
        assert.equal(d.agentProfiles, 1, "the relay says it shares profiles");
        return d.devices.flatMap((x) => x.agents || []).find((a) => a.id === s.cal && a.role === "Dev review");
      }, { timeout: 40_000 });
      assert.equal(agent.persona, "Terse and direct. Verdict first.");
      assert.equal(agent.instructions, "Always name the file and line.");
      const members = await s.pc.invoke("desktop.spaceChannelMembers", { spaceId: s.spaceId, channelId: s.general.id });
      const row = members.devices.flatMap((d) => d.agents).find((a) => a.id === s.cal);
      assert.equal(row.role, "Dev review");
      const text = JSON.stringify(members) + JSON.stringify(agent);
      assert.ok(!text.includes(SECRET) && !text.includes("GH_PAT") && !text.includes("server-github") && !text.includes(API_KEY) && !text.includes("AI_KEY"));
      // Private instructions stop being shared.
      await s.mac.invoke("agent.profile.set", { sessionId: s.cal, instructionsPrivate: true });
      await waitFor("instructions gone on the PC", async () => {
        const d = await s.pc.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
        const a = d.devices.flatMap((x) => x.agents || []).find((x) => x.id === s.cal);
        return a && a.role === "Dev review" && !a.instructions;
      }, { timeout: 40_000 });
      // The PC cannot set the Mac's agent's profile.
      await assert.rejects(s.pc.invoke("agent.profile.set", { sessionId: s.cal, role: "Hijack" }), /another device/);
    }],
  ];
  return steps.map(([name, run]) => ({ name, run }));
}
