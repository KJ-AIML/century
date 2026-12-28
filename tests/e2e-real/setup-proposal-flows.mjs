// Round 1: an agent proposes a Space setup change; the owner applies it for everyone.
// Never runs a real provider CLI. Uses the same century-board binary as other e2e flows.
import assert from "node:assert/strict";
import { waitFor } from "./lib.mjs";


export function setupProposalFlows({ A, B }) {
  const s = {};
  const detail = (dev) => dev.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
  return [
    ["setup proposal: A creates a Space, both devices set up, Claude-A can propose", async () => {
      const res = await A.invoke("desktop.spaceCreate", { name: "Setup Crew", wsFolderName: "", description: "" });
      s.spaceId = res.space.id;
      s.general = res.channels.find((c) => c.kind === "chat");
      s.onA = await A.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "default", wsFolderName: "", channelIds: [s.general.id],
        credMode: "local", agentMode: "clean", provider: "Claude", agentName: "Claude-SA", autoBrief: false,
      });
      s.agent = s.onA.sessionId;
      s.taskA = s.onA.channels.find((c) => c.channelId === s.general.id || c.name === s.general.name)?.localTaskId
        || s.onA.channels.find((c) => c.kind === "chat")?.localTaskId;
      s.onB = await B.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "default", wsFolderName: "", channelIds: [s.general.id],
        credMode: "local", agentMode: "clean", provider: "Claude", agentName: "Claude-SB", autoBrief: false,
      });
      const shown = await A.agent(s.agent, ["setup", "show", "--space", A.localSpaceId(s.spaceId)]);
      assert.equal(shown.spaceId, A.localSpaceId(s.spaceId));
      assert.ok(Array.isArray(shown.channels) && shown.channels.length >= 1);
      assert.ok(shown.files.some((f) => f.relPath === "docs/SETUP.md"));
    }],

    ["setup proposal: invalid JSON is an error, never a card", async () => {
      await assert.rejects(A.agent(s.agent, ["setup", "propose", "--json", JSON.stringify({ channels: { add: [{ name: "task-board" }] } }), "--space", A.localSpaceId(s.spaceId)]));
      const snap = await A.invoke("snapshot");
      assert.ok(!(snap.prompts || []).some((p) => p.source === "setup" && p.status === "pending"));
    }],

    ["setup proposal: propose add #design and SETUP.md; owner applies; B sees it", async () => {
      const setupMd = (await detail(A)).files.find((f) => f.relPath === "docs/SETUP.md")?.content || "# Setup\n";
      const proposal = {
        summary: "Add #design and clone github.com/x/y",
        channels: { add: [{ name: "design", topic: "UI" }] },
        files: [{ relPath: "docs/SETUP.md", content: setupMd.includes("github.com/x/y") ? setupMd : setupMd.trimEnd() + "\n\nClone github.com/x/y into repos/y.\n" }],
      };
      const opened = await A.agent(s.agent, ["setup", "propose", "--json", JSON.stringify(proposal), "--space", A.localSpaceId(s.spaceId)]);
      assert.equal(opened.status, "pending");
      const local = (await A.invoke("snapshot")).prompts.find((p) => p.id === opened.id);
      assert.equal(local.source, "setup");
      assert.equal(local.spec.kind, "setup");
      const applied = await A.invoke("desktop.spaceSetupApply", { id: opened.id });
      assert.equal(applied.status, "applied", JSON.stringify(applied.report || applied));
      await waitFor("B sees #design and the SETUP.md line", async () => {
        const d = await detail(B);
        const chats = (d.channels || []).filter((c) => c.kind === "chat").map((c) => c.name);
        const file = (d.files || []).find((f) => f.relPath === "docs/SETUP.md");
        return chats.includes("design") && file?.content?.includes("github.com/x/y");
      }, { timeout: 60_000 });
      const done = (await A.invoke("snapshot")).prompts.find((p) => p.id === opened.id);
      assert.equal(done.status, "answered");
    }],
  ].map(([name, run]) => ({ name, run }));
}
