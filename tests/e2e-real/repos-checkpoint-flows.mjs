// Round 2 E2E (local relay + two isolated devices + local bare git remote, NO network git, NO real CLIs):
// 1. Space repos list set on A -> B sees "missing" -> B runs "Clone missing" -> B sees "cloned".
// 2. Device A session with own worktree edits a file -> turn ends (checkpoint) -> pushes to bare origin
//    -> "Saved to git" card appears on device B -> B runs "Continue here" -> B's new worktree on a
//    new branch has the file and posts "<agent> continues on <B> from <branch>".
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { waitFor } from "./lib.mjs";

function git(cwd, args, env = process.env) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env }).trim();
}

export function reposCheckpointFlows({ relay, work, startExtra }) {
  const s = {};
  const remoteUrl = "https://example.test/org/loom-pitch.git";

  return [
    ["repos & checkpoint: prepare local bare remote and two isolated devices", async () => {
      const bare = join(work, "bare-remotes", "loom-pitch.git");
      mkdirSync(bare, { recursive: true });
      git(bare, ["init", "--bare", "-q"]);

      // Seed initial commit in a temporary clone so origin has `main`
      const seed = join(work, "bare-remotes", "seed");
      mkdirSync(seed, { recursive: true });
      const gitEnv = {
        ...process.env,
        GIT_AUTHOR_NAME: "Century E2E",
        GIT_AUTHOR_EMAIL: "e2e@century.local",
        GIT_COMMITTER_NAME: "Century E2E",
        GIT_COMMITTER_EMAIL: "e2e@century.local",
      };
      git(seed, ["init", "-q", "-b", "main"], gitEnv);
      writeFileSync(join(seed, "README.md"), "# Loom Pitch\n");
      git(seed, ["add", "."], gitEnv);
      git(seed, ["commit", "-qm", "initial commit"], gitEnv);
      git(seed, ["remote", "add", "origin", bare], gitEnv);
      git(seed, ["push", "-u", "origin", "main"], gitEnv);

      // Map https://example.test/org/loom-pitch.git -> local bare repo via GIT_CONFIG_* env vars
      // (zero network git, zero global git config modified).
      const bareUrl = bare.replace(/\\/g, "/");
      const devEnv = {
        GIT_CONFIG_COUNT: "1",
        GIT_CONFIG_KEY_0: `url.${bareUrl}.insteadOf`,
        GIT_CONFIG_VALUE_0: remoteUrl,
        GIT_AUTHOR_NAME: "Century E2E",
        GIT_AUTHOR_EMAIL: "e2e@century.local",
        GIT_COMMITTER_NAME: "Century E2E",
        GIT_COMMITTER_EMAIL: "e2e@century.local",
      };

      s.bare = bare;
      s.devA = await startExtra("R2 PC A", { dir: "r2-dev-a", env: devEnv });
      s.devB = await startExtra("R2 Mac B", { dir: "r2-dev-b", env: devEnv });
      await s.devA.invoke("desktop.teamRelayConfig", { url: relay.url, secret: relay.secret });
      await s.devB.invoke("desktop.teamRelayConfig", { url: relay.url, secret: relay.secret });

      const created = await s.devA.invoke("desktop.spaceCreate", { name: "Loom R2", wsFolderName: "loom-r2-ws", description: "" });
      s.spaceId = created.space.id;
      s.general = created.channels.find((c) => c.kind === "chat");

      // Onboard A and B (both join #general)
      s.onA = await s.devA.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "default", wsFolderName: "", channelIds: [s.general.id],
        credMode: "local", agentMode: "clean", provider: "Claude", agentName: "Cutter", autoBrief: false,
      });
      s.onB = await s.devB.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "default", wsFolderName: "", channelIds: [s.general.id],
        credMode: "local", agentMode: "clean", provider: "Claude", agentName: "Helper-B", autoBrief: false,
      });
      s.taskA = s.onA.channels.find((c) => c.channelId === s.general.id || c.name === s.general.name)?.localTaskId;
      s.taskB = s.onB.channels.find((c) => c.channelId === s.general.id || c.name === s.general.name)?.localTaskId;
      assert.ok(s.taskA && s.taskB);
    }],

    ["repos & checkpoint: A sets Space repos list; B sees missing, clones, and sees cloned", async () => {
      await s.devA.invoke("desktop.spaceUpdate", {
        spaceId: s.spaceId,
        repos: [{ name: "loom-pitch", url: remoteUrl, branch: "main" }],
      });

      // Verify docs/SETUP.md generated block was updated
      const detailA = await s.devA.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
      assert.equal(detailA.setupRepos, 1);
      const setupMd = detailA.files.find((f) => f.relPath === "docs/SETUP.md")?.content || "";
      assert.match(setupMd, /<!-- century:repos -->/);
      assert.match(setupMd, /loom-pitch/);

      // Both A and B see "missing" before cloning
      const stB0 = await s.devB.invoke("desktop.spaceReposStatus", { spaceId: s.spaceId });
      assert.equal(stB0.gitAvailable, true);
      assert.equal(stB0.repos.length, 1);
      assert.equal(stB0.repos[0].state, "missing");

      // Clone on both A and B
      const clA = await s.devA.invoke("desktop.spaceRepoClone", { spaceId: s.spaceId, name: "loom-pitch" });
      assert.equal(clA.ok, true, JSON.stringify(clA));
      const clB = await s.devB.invoke("desktop.spaceRepoClone", { spaceId: s.spaceId });
      assert.equal(clB.ok, true, JSON.stringify(clB));
      assert.equal(clB.results[0].state, "cloned");

      const stB1 = await s.devB.invoke("desktop.spaceReposStatus", { spaceId: s.spaceId });
      assert.equal(stB1.repos[0].state, "cloned");
      s.repoA = clA.results[0].path;
      assert.ok(existsSync(join(s.repoA, "README.md")));
    }],

    ["repos & checkpoint: A edits in worktree -> checkpoint pushes -> B sees card -> Continue here", async () => {
      // Create a worktree session on device A inside repos/loom-pitch
      const sessA = await s.devA.invoke("session.create", {
        workspaceId: s.onA.workspaceId,
        provider: "Claude",
        mode: "linked",
        name: "Cutter-Deck",
        locator: "Claude · loom-pitch",
        taskId: s.taskA,
        worktree: true,
        worktreeRepo: s.repoA,
        inApp: false,
        startTerminal: false,
      });
      assert.ok(sessA.worktree && sessA.branch, JSON.stringify(sessA));
      s.branchA = sessA.branch;

      // Join Cutter-Deck to #general on the Space relay so its thread posts sync to B
      await s.devA.invoke("desktop.spaceJoinChannel", {
        spaceId: s.spaceId,
        channelId: s.general.id,
        sessionId: sessA.id,
      });

      // Agent edits a slide file inside its worktree
      writeFileSync(join(sessA.worktree, "slide-1.md"), "# Century Pitch\nBuilt on PC A.\n");

      // Turn ends -> auto checkpoint runs
      const cp = await s.devA.invoke("worktree.checkpoint", { sessionId: sessA.id, force: true, taskId: s.taskA });
      assert.equal(cp.ok, true, JSON.stringify(cp));
      assert.equal(cp.card.pushed, true, JSON.stringify(cp.card));
      assert.equal(cp.card.branch, s.branchA);
      assert.equal(cp.card.files, 1);

      // Device B receives the checkpoint card in #general via the relay
      let cardOnB = null;
      await waitFor("B receives Saved to git card", async () => {
        const threadB = await s.devB.invoke("task.thread", { taskId: s.taskB });
        const found = (threadB || []).find((m) => String(m.body || "").includes("century-checkpoint:"));
        if (!found) return false;
        const line = found.body.trimEnd().split("\n").pop();
        cardOnB = JSON.parse(line.slice("century-checkpoint:".length).trim());
        return cardOnB.branch === s.branchA;
      }, { timeout: 60_000 });

      assert.equal(cardOnB.repo, "loom-pitch");
      assert.equal(cardOnB.pushed, true);

      // Owner on B presses "Continue here" (skipLaunch: true so no real provider CLI is launched!)
      const cont = await s.devB.invoke("desktop.checkpointContinue", {
        spaceId: s.spaceId,
        taskId: s.taskB,
        card: cardOnB,
        mode: "linked",
        skipLaunch: true,
      });
      assert.equal(cont.ok, true, JSON.stringify(cont));
      assert.notEqual(cont.branch, s.branchA, "Continue here creates a NEW branch, never reuses A's branch");
      assert.ok(existsSync(join(cont.worktree, "slide-1.md")), "B's new worktree has A's edited file");
      assert.match(readFileSync(join(cont.worktree, "slide-1.md"), "utf8"), /Built on PC A/);

      // Thread on B has "<agent> continues on <this device> from <branch>"
      const threadB2 = await s.devB.invoke("task.thread", { taskId: s.taskB });
      assert.ok(
        threadB2.some((m) => String(m.body || "").includes(`continues on R2 Mac B from ${s.branchA}`)),
        "expected continues note in thread",
      );
    }],
  ].map(([name, run]) => ({ name, run }));
}
