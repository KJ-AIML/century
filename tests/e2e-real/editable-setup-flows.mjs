// Editable Space setup on two devices (docs/team/2026-12-11-loki-editable-setup.md): A creates a
// Space from the Blank template with only #onboarding and #news, edits rules/AGENTS.md, the brief
// and the layout, and adds a required key; B sets up and sees exactly that (channels, docs,
// "1 key missing"), adds the key on its own device; both agents @mention each other across.
// Same ops the wizard sends (ui/setup-edit.js, ui/app.js so-submit).
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { waitFor } from "./lib.mjs";
import { agentCli } from "./flows.mjs";
import { layoutOf, missingKeys, requiredKeysOf } from "../../ui/setup-edit.js";

export function editableSetupFlows({ A, B }) {
  const s = {};
  const detail = (dev) => dev.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
  const thread = (dev, taskId) => dev.invoke("task.thread", { taskId });
  const chat = (d) => d.channels.filter((c) => c.kind === "chat").map((c) => c.name);
  return [
    ["editable setup: A creates a Space from the Blank template with only #onboarding and #news", async () => {
      const res = await A.invoke("desktop.spaceCreate", { name: "Blank Crew", wsFolderName: "", description: "", channels: [{ name: "onboarding", topic: "Say hello" }, { name: "news", topic: "" }] });
      s.spaceId = res.space.id;
      assert.equal(res.templateChannels, 1, "the relay made the channels asked for");
      assert.deepEqual(res.channels.map((c) => `${c.kind}:${c.name}`), ["chat:onboarding", "chat:news", "board:task-board", "issues:issues", "resources:share-resources"], "no #general forced");
      const d = await detail(A);
      assert.equal(d.setupEdit, 1);
      assert.match(d.files.find((f) => f.relPath === "docs/SETUP.md").content, /#onboarding/, "the starter docs name the first channel");
      await assert.rejects(A.invoke("desktop.spaceCreate", { name: "Twin", channels: ["dev", "Dev"] }), /twice/);
      await assert.rejects(A.invoke("desktop.spaceCreate", { name: "Nothing", channels: [] }), /1 to 10/);
    }],

    ["editable setup: A edits rules/AGENTS.md, the brief and the layout, and adds a required key", async () => {
      // Managing a Space needs it set up here: a first setup in its own folder, left again below.
      const news = (await detail(A)).channels.find((c) => c.name === "news").id;
      await A.invoke("desktop.spaceOnboard", { spaceId: s.spaceId, pathMode: "default", wsFolderName: "blank-prep-ws", channelIds: [news],
        credMode: "local", agentMode: "clean", provider: "Claude", agentName: "Claude-Prep", autoBrief: false });
      await A.invoke("desktop.spaceFileSave", { spaceId: s.spaceId, relPath: "rules/AGENTS.md", content: "# Agents\n\nPost every handoff in #news.\n", updatedBy: "KJ" });
      await A.invoke("desktop.spaceUpdate", { spaceId: s.spaceId, pinnedBrief: "Blank Crew: say hello in #onboarding, then read rules/AGENTS.md." });
      await A.invoke("desktop.spaceUpdate", { spaceId: s.spaceId, requiredKeys: [{ key: "E2E_SHARED_KEY", description: "Review bot token", required: true }, { key: "SPACE_TOOL_KEY", description: "Optional tool", required: false }] });
      await A.invoke("desktop.spaceUpdate", { spaceId: s.spaceId, folders: ["docs", "rules", "share-resources", "design"] });
      // A file added then deleted from the Space.
      await A.invoke("desktop.spaceFileSave", { spaceId: s.spaceId, relPath: "docs/SCRATCH.md", content: "# Scratch\n", updatedBy: "KJ" });
      const gone = await A.invoke("desktop.spaceFileDelete", { spaceId: s.spaceId, relPath: "docs/SCRATCH.md" });
      assert.equal(gone.localCopy, "removed", "A is set up, so its synced copy goes too");
      await assert.rejects(A.invoke("desktop.spaceFileDelete", { spaceId: s.spaceId, relPath: "docs/SCRATCH.md" }), /not found/i);
      await assert.rejects(A.invoke("desktop.spaceFileDelete", { spaceId: s.spaceId, relPath: "../x.md" }), /docs\/, rules\/ or share-resources/);
      await assert.rejects(A.invoke("desktop.spaceUpdate", { spaceId: s.spaceId, requiredKeys: [{ key: "lower" }] }), /capital letters/);
      const d = await detail(A);
      assert.deepEqual(requiredKeysOf(d).map((k) => k.key), ["E2E_SHARED_KEY", "SPACE_TOOL_KEY"]);
      assert.equal(d.space.blueprint.credentials[0].key, "CENTURY_RELAY_SECRET", "the relay key stays first");
      assert.ok(!JSON.stringify(d).includes("never-a-value"));
      assert.deepEqual(layoutOf(d), ["docs", "rules", "share-resources", "design"]);
      await A.invoke("desktop.spaceLeave", { spaceId: s.spaceId });
      // A sets up with the Space's layout; its brief goes to #onboarding (there is no #general).
      s.onA = await A.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "default", wsFolderName: "", folders: layoutOf(d), channelIds: d.channels.filter((c) => c.kind === "chat").map((c) => c.id),
        credMode: "local", secrets: { E2E_SHARED_KEY: "a-local-value" }, agentMode: "clean", provider: "Claude", agentName: "Claude-EA", autoBrief: true,
      });
      assert.ok(statSync(join(s.onA.localWsPath, "design")).isDirectory());
      assert.ok(!existsSync(join(s.onA.localWsPath, "repos")), "repos/ was taken out of the layout");
      s.aOnboarding = s.onA.channels.find((c) => c.name === "onboarding").localTaskId;
      s.aNews = s.onA.channels.find((c) => c.name === "news").localTaskId;
      assert.match((await thread(A, s.aOnboarding)).map((m) => m.body).join("\n"), /Pinned Space Brief — Blank Crew: say hello in #onboarding/);
      assert.equal((await thread(A, s.aNews)).length, 0, "the brief is posted once");
      // A deletes a file it has on disk: its synced copy goes too.
      await A.invoke("desktop.spaceFileSave", { spaceId: s.spaceId, relPath: "docs/OLD.md", content: "# Old\n", updatedBy: "KJ" });
      assert.ok(existsSync(join(s.onA.localWsPath, "docs/OLD.md")));
      assert.equal((await A.invoke("desktop.spaceFileDelete", { spaceId: s.spaceId, relPath: "docs/OLD.md" })).localCopy, "removed");
      assert.ok(!existsSync(join(s.onA.localWsPath, "docs/OLD.md")));
    }],

    ["editable setup: B sees the channels, docs and 1 key missing, adds the key, and sets up", async () => {
      const d = await detail(B);
      assert.deepEqual(chat(d), ["onboarding", "news"]);
      assert.equal(d.files.find((f) => f.relPath === "rules/AGENTS.md").content, "# Agents\n\nPost every handoff in #news.\n");
      assert.ok(!d.files.some((f) => f.relPath === "docs/SCRATCH.md" || f.relPath === "docs/OLD.md"), "deleted files are gone from the Space");
      assert.match(d.space.pinnedBrief, /say hello in #onboarding/);
      const keys = requiredKeysOf(d);
      assert.deepEqual(missingKeys(keys, d.secretKeys).map((k) => k.key), ["E2E_SHARED_KEY"], "1 key missing on B (the optional one is not counted)");
      await B.invoke("desktop.spaceSecretSet", { spaceId: s.spaceId, keyName: "E2E_SHARED_KEY", value: "b-local-value" });
      const after = await detail(B);
      assert.deepEqual(missingKeys(requiredKeysOf(after), after.secretKeys), []);
      assert.ok(!JSON.stringify(after).includes("b-local-value"), "the value never rides in the Space detail");
      assert.ok(!JSON.stringify(await detail(A)).includes("b-local-value"));
      s.onB = await B.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "custom", customBase: join(B.root, "blank-base"), wsFolderName: "blank-crew-ws", folders: layoutOf(after),
        channelIds: after.channels.filter((c) => c.kind === "chat").map((c) => c.id), credMode: "local", agentMode: "clean", provider: "Claude", agentName: "Claude-EB", autoBrief: true,
      });
      assert.equal(readFileSync(join(s.onB.localWsPath, "rules/AGENTS.md"), "utf8"), "# Agents\n\nPost every handoff in #news.\n");
      assert.ok(statSync(join(s.onB.localWsPath, "design")).isDirectory());
      assert.deepEqual(s.onB.channels.map((c) => c.name).sort(), ["news", "onboarding"]);
      s.bOnboarding = s.onB.channels.find((c) => c.name === "onboarding").localTaskId;
      // A second device edits Space-wide too (the wizard confirms first): B renames #news.
      const news = after.channels.find((c) => c.name === "news");
      await B.invoke("desktop.spaceChannelUpdate", { spaceId: s.spaceId, channelId: news.id, topic: "Release notes" });
      await waitFor("the topic on A", async () => (await detail(A)).channels.find((c) => c.id === news.id)?.topic === "Release notes");
    }],

    ["editable setup: both agents @mention each other across devices in #onboarding", async () => {
      await waitFor("Claude-EB mirrored on A", async () => (await A.invoke("task.members", { taskId: s.aOnboarding })).find((m) => m.name === "Claude-EB"), { timeout: 60_000 });
      await A.invoke("message.post", { taskId: s.aOnboarding, body: "@Claude-EB please confirm the key works on B.", kind: "note" });
      await waitFor("mention in Claude-EB's inbox", async () =>
        (await B.invoke("session.inbox", { sessionId: s.onB.sessionId })).find((m) => m.body.startsWith("@Claude-EB please confirm")), { timeout: 60_000 });
      agentCli(B, s.onB.sessionId, ["post", s.bOnboarding, "--kind", "question", "--to", s.onA.sessionId, "--body", "@Claude-EA key works on B. Does it work on A?"]);
      const q = await waitFor("B's question in Claude-EA's inbox", async () =>
        (await A.invoke("session.inbox", { sessionId: s.onA.sessionId })).find((m) => m.body === "@Claude-EA key works on B. Does it work on A?"), { timeout: 60_000 });
      agentCli(A, s.onA.sessionId, ["reply", q.id, "--body", "Works on A too."]);
      await waitFor("A's reply on B", async () => (await thread(B, s.bOnboarding)).find((m) => m.body === "Works on A too."), { timeout: 60_000 });
    }],
  ].map(([name, run]) => ({ name, run }));
}
