// Inherited host-agent environment (src-tauri/src/agent_env.rs). KJ's Mac: Century.app was
// opened from a Claude Code session, and the agent it started ran as that session's child
// (CLAUDECODE, CLAUDE_CODE_CHILD_SESSION, its session id and messaging token): no transcript,
// no auto-compact, and another session's token in the agent.
//
// "Env Mac" starts with a polluted environment. Its stand-in `claude` (Century's terminal) and
// `codex` (managed run) record their environment: no host markers, Century's own CENTURY_*
// variables present, the owner's CLAUDE_CONFIG_DIR / API key kept.
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot, waitFor } from "./lib.mjs";

const POLLUTION = {
  CLAUDECODE: "1",
  CLAUDE_CODE_CHILD_SESSION: "1",
  CLAUDE_CODE_SESSION_ID: "x-other-session",
  CLAUDE_CODE_ENTRYPOINT: "sdk-cli",
  CLAUDE_CODE_SESSION_ATTENDED: "0",
  CLAUDE_CODE_MESSAGING_TOKEN: "other-session-token",
  CLAUDE_PID: "4242",
  CLAUDE_EFFORT: "low",
  DISABLE_TELEMETRY: "1",
  CODEX_THREAD_ID: "other-thread",
  CODEX_SANDBOX: "seatbelt",
};
const KEPT = { CLAUDE_CONFIG_DIR: "/tmp/e2e-owner-claude-config", ANTHROPIC_BASE_URL: "http://127.0.0.1:9" };

const RECORD = (who, dir) => `#!/bin/sh
"${process.execPath}" -e 'require("node:fs").writeFileSync(process.argv[1], JSON.stringify(process.env))' "${join(dir, who + ".env.json")}"
`;

export function envScrubFlows({ work, startExtra }) {
  const s = {};
  const sep = process.platform === "win32" ? ";" : ":";
  const bin = join(work, "env-scrub-bin");
  const record = (who) => {
    const file = join(bin, who + ".env.json");
    return existsSync(file) && JSON.parse(readFileSync(file, "utf8"));
  };
  const check = (who, env) => {
    const leaked = Object.keys(env).filter((k) => k in POLLUTION || k.startsWith("CLAUDE_CODE_"));
    assert.deepEqual(leaked, [], `${who} inherited the host session: ${leaked.join(", ")}`);
    assert.equal(env.CENTURY_SESSION_ID, s.ids[who], `${who} has Century's own session id`);
    assert.ok(env.CENTURY_RUN_ID && env.CENTURY_BOARD_DB, `${who} has Century's run and board`);
    for (const [k, v] of Object.entries(KEPT)) assert.equal(env[k], v, `${who} keeps the owner's ${k}`);
  };
  const steps = [
    ["env scrub: an agent started by a Century that a Claude Code session opened gets no host markers", async () => {
      // The stand-ins are shell scripts; Windows looks for .exe / .cmd.
      if (process.platform === "win32") return;
      mkdirSync(bin, { recursive: true });
      const put = (name, body) => { writeFileSync(join(bin, name), body); chmodSync(join(bin, name), 0o755); };
      put("claude", RECORD("claude", bin) + "exec sleep 600\n");
      put("codex", RECORD("codex", bin) + `exec "${process.execPath}" "${join(repoRoot, "tests", "blind", "fake-agent.mjs")}" codex "$@"\n`);
      s.mac = await startExtra("Env Mac", {
        dir: "env-scrub-mac",
        env: { ...POLLUTION, ...KEPT, PATH: bin + sep + process.env.PATH, CENTURY_E2E_CODEX_STAND_IN: bin },
      });
      const ws = await s.mac.invoke("workspace.create", { name: "Env", path: s.mac.root });
      s.ids = {
        claude: (await s.mac.invoke("session.create", { workspaceId: ws.id, provider: "Claude", mode: "linked", name: "Loki", inApp: true })).id,
        codex: (await s.mac.invoke("session.create", { workspaceId: ws.id, provider: "Codex", mode: "managed", name: "Codex-Env" })).id,
      };
      for (const who of ["claude", "codex"]) {
        const env = await waitFor(`${who} recorded its environment`, async () => record(who), { timeout: 30_000 });
        check(who, env);
      }
    }],
  ];
  return steps.map(([name, run]) => ({ name, run }));
}
