// Blind first-time-user test 1 (docs/team/2026-12-11-blind-user1-report.md): a Mac and a PC
// in one Space, each with the agent its setup made. Two devices of their own ("UX Mac", "UX
// PC") on the shared local relay. Provider CLIs are stand-ins on the device's PATH (never a
// real CLI): `codex` is tests/blind/fake-agent.mjs speaking the app-server protocol, and on the
// PC's second checkout a `codex` that exits at once.
//
// - #4: "@PcCodex hi" from the Mac reached a Codex run nobody had started; Restart run now
//   gives it that question as a turn and the answer reaches the Mac. A run that cannot start
//   says why (statusReason).
// - #11: an agent the PC adds to #general (desktop.spaceJoinChannel, what Add now does on a
//   Space channel) is a member on the Mac within one sync, and its answers reach the Mac.
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { repoRoot, waitFor } from "./lib.mjs";

export function uxUser1Flows({ relay, work, startExtra }) {
  const s = {};
  const sep = process.platform === "win32" ? ";" : ":";
  const shim = (dir, body) => {
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "codex");
    writeFileSync(file, body);
    chmodSync(file, 0o755);
    return dir;
  };
  const thread = (dev, taskId) => dev.invoke("task.thread", { taskId });
  const members = async (dev, taskId) => (await dev.invoke("task.members", { taskId })).map((m) => m.id);
  const session = async (dev, id) => (await dev.invoke("snapshot")).sessions.find((x) => x.id === id);
  const onboard = (dev, extra) => dev.invoke("desktop.spaceOnboard", {
    spaceId: s.spaceId, pathMode: "default", wsFolderName: "home-ws", channelIds: [s.general.id],
    credMode: "local", agentMode: "clean", autoBrief: false, ...extra,
  });
  const steps = [
    ["ux1 (setup): a Mac and a PC set up Space Home; the PC seats PcCodex (managed Codex)", async () => {
      // The stand-ins are shell scripts; Windows looks for codex.exe / codex.cmd.
      if (process.platform === "win32") { s.skip = true; return; }
      const good = shim(join(work, "ux1-bin"), `#!/bin/sh\nexec "${process.execPath}" "${join(repoRoot, "tests", "blind", "fake-agent.mjs")}" codex "$@"\n`);
      const env = { PATH: good + sep + process.env.PATH, CENTURY_E2E_CODEX_STAND_IN: good };
      s.mac = await startExtra("UX Mac", { dir: "ux1-mac", env });
      s.pc = await startExtra("UX PC", { dir: "ux1-pc", env });
      for (const dev of [s.mac, s.pc]) await dev.invoke("desktop.teamRelayConfig", { url: relay.url, secret: relay.secret, verify: true });
      const made = await s.mac.invoke("desktop.spaceCreate", { name: "Home", wsFolderName: "", description: "" });
      s.spaceId = made.space.id;
      s.general = made.channels.find((c) => c.name === "general");
      const mac = await onboard(s.mac, { provider: "Claude", agentName: "MacClaude" });
      s.gMac = mac.channels[0].localTaskId;
      const pc = await onboard(s.pc, { provider: "Codex", agentName: "PcCodex", codexRun: "cards" });
      s.codex = pc.sessionId;
      s.gPc = pc.channels[0].localTaskId;
      assert.equal((await session(s.pc, s.codex)).status, "offline", "nobody started it yet");
      await waitFor("PcCodex on the Mac", async () => (await members(s.mac, s.gMac)).includes(s.codex), { timeout: 40_000 });
    }],

    ["ux1 (#4): the Mac @mentions PcCodex before its run starts; Restart run answers it on the Mac", async () => {
      if (s.skip) return;
      const asked = await s.mac.invoke("message.post", { taskId: s.gMac, kind: "question", recipientId: s.codex, body: "@PcCodex hi, which OS?" });
      await waitFor("the question on the PC", async () => (await thread(s.pc, s.gPc)).some((m) => m.id === asked.id), { timeout: 40_000 });
      // What the PC's Restart run button sends.
      await s.pc.invoke("session.reopen", { sessionId: s.codex });
      await waitFor("PcCodex ready", async () => ["ready", "review"].includes((await session(s.pc, s.codex))?.status), { timeout: 30_000 });
      const answer = await waitFor("PcCodex's answer on the Mac", async () =>
        (await thread(s.mac, s.gMac)).find((m) => m.replyTo === asked.id && m.sessionId === s.codex), { timeout: 60_000 });
      // Blind user 3: the stand-in answers (its OS), not "On it: <echo>".
      assert.match(answer.body, /^I'm on (macOS|Windows|Linux)\.$/);
    }],

    ["ux1 (#11): an agent the PC adds to #general is on the Mac within one sync and answers the Mac", async () => {
      if (s.skip) return;
      const ws = (await s.pc.invoke("snapshot")).workspaces.find((w) => w.name === "Home");
      const added = await s.pc.invoke("session.create", { workspaceId: ws.id, provider: "Codex", mode: "managed", name: "PcCodex2" });
      await s.pc.invoke("desktop.spaceJoinChannel", { spaceId: s.spaceId, channelId: s.general.id, sessionId: added.id });
      await waitFor("PcCodex2 on the Mac", async () => (await members(s.mac, s.gMac)).includes(added.id), { timeout: 40_000 });
      await waitFor("PcCodex2 ready", async () => ["ready", "review"].includes((await session(s.pc, added.id))?.status), { timeout: 30_000 });
      const asked = await s.mac.invoke("message.post", { taskId: s.gMac, kind: "question", recipientId: added.id, body: "@PcCodex2 ping" });
      await waitFor("PcCodex2's answer on the Mac", async () =>
        (await thread(s.mac, s.gMac)).find((m) => m.replyTo === asked.id && m.sessionId === added.id), { timeout: 60_000 });
    }],

    ["ux1 (#4): a Codex run that cannot start says why on its card", async () => {
      if (s.skip) return;
      const broken = shim(join(work, "ux1-broken-bin"), "#!/bin/sh\nexit 3\n");
      const dev = await startExtra("UX PC 2", { dir: "ux1-pc2", env: { PATH: broken + sep + process.env.PATH, CENTURY_E2E_CODEX_STAND_IN: broken } });
      const ws = await dev.invoke("workspace.create", { name: "Broken", path: join(work, "ux1-pc2") });
      // The start can fail at once (the create call says why) or a moment later (the run ends).
      await dev.invoke("session.create", { workspaceId: ws.id, provider: "Codex", mode: "managed", name: "Dead" }).catch(() => {});
      const failed = await waitFor("the run to fail", async () => {
        const row = (await dev.invoke("snapshot")).sessions.find((x) => x.name === "Dead");
        return row?.status === "failed" && row;
      }, { timeout: 60_000 });
      assert.match(failed.statusReason || "", /Codex/, "the card says why: " + JSON.stringify(failed));
    }],
  ];
  return steps.map(([name, run]) => ({ name, run }));
}
