// Real-use flows on two Century devices sharing one local relay. Each step drives the same
// ops the UI calls (`invoke("desktop.*" | "task.*" | ...)`) and checks what the relay, the
// device's own board and files on disk, and the *other* device see.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sleep, targetDir, waitFor } from "./lib.mjs";
import { channelFlows } from "./channel-flows.mjs";
import { attachmentFlows } from "./attachment-flows.mjs";

// W3 perf: cross-device latency bounds for a chat post (sync engine cadence, space_sync.rs).
const HOT_MS = 92_000;
const MAX_VISIBLE_LATENCY_MS = 22_000;
const MAX_ACTIVE_LATENCY_MS = 10_000;
const DEFAULT_DESCRIPTION = "Cross-device AI agent Space with standardized workspace starter kit.";
const boardBin = join(targetDir, "debug", process.platform === "win32" ? "century-board.exe" : "century-board");

/** The scripted agent: what a Claude/Codex session does through the century-board skill. */
export function agentCli(device, sessionId, args) {
  const out = execFileSync(boardBin, args, {
    env: { ...process.env, HOME: device.home, CENTURY_BOARD_DB: device.db, CENTURY_SESSION_ID: sessionId },
    encoding: "utf8",
    timeout: 15_000,
  });
  return out.trim() ? JSON.parse(out) : null;
}


export function flows({ relay, A, B, startExtra }) {
  const s = {}; // shared state between steps
  const thread = (dev, taskId) => dev.invoke("task.thread", { taskId });
  const detail = (dev) => dev.invoke("desktop.spaceDetail", { spaceId: s.spaceId });
  const ch = (name) => s.channels.find((c) => c.name === name);
  const bodies = (rows) => rows.map((m) => m.body);

  const steps = [
    ["relay: a wrong secret is refused, the right one connects both devices", async () => {
      // Without the E2E-only pin, dispatch follows the normal desktop trust path.
      const unpinned = await startExtra("Default TLS", { env: { CENTURY_E2E_RELAY_ORIGIN: undefined } });
      try {
        await assert.rejects(unpinned.invoke("relay.test", { origin: relay.url, secret: relay.secret }),
          /Relay unreachable/);
      } finally { await unpinned.stop(); }
      await assert.rejects(
        A.invoke("relay.add", { label: "Wrong", origin: relay.url, secret: "not-the-secret" }),
        /Relay refused the secret \(40[13]\)/,
      );
      await assert.rejects(
        A.invoke("relay.add", { label: "Invalid", origin: "http://example.invalid", secret: relay.secret }),
        /https/i,
      );
      assert.deepEqual(await A.invoke("relay.list"), []);
      for (const dev of [A, B]) {
        const profile = await dev.addRelay();
        assert.equal(profile.origin, relay.url);
        assert.equal(profile.state, "connected");
        const list = await dev.invoke("desktop.spaceList");
        assert.equal(list.relayId, profile.id);
        assert.deepEqual(list.spaces, []);
        assert.ok(!JSON.stringify(await dev.invoke("snapshot")).includes(relay.secret));
      }
    }],

    ["space: A creates a Space; B lists it with the default channels", async () => {
      const res = await A.invoke("desktop.spaceCreate", { name: "Launch Crew", wsFolderName: "", description: "" });
      s.spaceId = res.space.id;
      assert.equal(res.space.wsFolderName, "launch-crew-ws");
      // The create form sends description: "" -> the relay's default description (follow-up 3).
      assert.equal(res.space.description, DEFAULT_DESCRIPTION);
      assert.deepEqual(res.channels.map((c) => `${c.kind}:${c.name}`),
        ["chat:general", "chat:dev-macos-win", "board:task-board", "issues:issues", "resources:share-resources"]);
      const list = await B.invoke("desktop.spaceList");
      assert.deepEqual(list.spaces.map((x) => x.name), ["Launch Crew"]);
      assert.equal(list.spaces[0].channelCount, 5);
      s.channels = res.channels;
    }],

    ["onboarding A: workspace folders, starter docs, secrets, clean agent, all chat channels joined", async () => {
      const defaults = await A.invoke("desktop.spaceDefaults");
      assert.equal(defaults.deviceName, A.name);
      assert.ok(defaults.defaultBase.startsWith(A.root), "default workspaces live in the device's data dir");
      const tools = await A.invoke("desktop.spaceCheckTools");
      assert.ok(tools.tools.find((t) => t.name === "node")?.ok);
      const res = await A.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "default", customBase: "", wsFolderName: "launch-crew-ws",
        folders: ["repos", "docs", "rules", "share-resources"], channelIds: s.channels.filter((c) => c.kind === "chat").map((c) => c.id),
        credMode: "local", secrets: { OPENAI_API_KEY: "sk-e2e-not-real" }, agentMode: "clean",
        provider: "Claude", agentName: "Claude-A", existingSessionId: "", autoBrief: true,
      });
      s.onA = res;
      assert.equal(res.localWsPath, join(defaults.defaultBase, "launch-crew-ws"));
      for (const dir of ["repos", "docs", "rules", "share-resources"]) assert.ok(statSync(join(res.localWsPath, dir)).isDirectory(), dir);
      for (const file of ["docs/SETUP.md", "rules/AGENTS.md", "rules/SKILLS.md"]) {
        assert.ok(res.createdFiles.includes(file), file);
        assert.match(readFileSync(join(res.localWsPath, file), "utf8"), /Launch Crew|century|agent/i);
      }
      assert.deepEqual(res.channels.map((c) => c.name).sort(), ["dev-macos-win", "general"]);
      // What the UI does right after (ui/app.js): install the board skill into the new workspace.
      await A.invoke("board.installSkill", { workspaceId: res.workspaceId });
      assert.ok(existsSync(join(res.localWsPath, ".claude/skills/century-board/SKILL.md")));
      const snap = await A.invoke("snapshot");
      const ws = snap.workspaces.find((w) => w.id === res.workspaceId);
      // The workspace row keeps the canonical folder (/private/var/... on macOS temp dirs).
      assert.equal(ws?.path, realpathSync(res.localWsPath), JSON.stringify(snap.workspaces));
      const agent = snap.sessions.find((x) => x.id === res.sessionId);
      assert.equal(agent.name, "Claude-A");
      const general = ch("general");
      s.gA = res.channels.find((c) => c.channelId === general.id).localTaskId;
      assert.match(bodies(await thread(A, s.gA)).join("\n"), /Pinned Space Brief/);
      const d = await detail(A);
      assert.equal(d.local.localWsPath, res.localWsPath);
      assert.deepEqual(d.secretKeys, ["OPENAI_API_KEY"]);
      assert.equal(d.localChannels.length, 2);
    }],

    ["onboarding A again is idempotent (same workspace and channel cards)", async () => {
      const again = await A.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "default", wsFolderName: "launch-crew-ws", credMode: "local",
        agentMode: "existing", existingSessionId: s.onA.sessionId, provider: "Claude", autoBrief: true,
      });
      assert.equal(again.workspaceId, s.onA.workspaceId);
      assert.deepEqual(again.channels.map((c) => c.localTaskId).sort(), s.onA.channels.map((c) => c.localTaskId).sort());
      const snap = await A.invoke("snapshot");
      assert.equal(snap.workspaces.filter((w) => w.name === "Launch Crew").length, 1);
      assert.equal(snap.tasks.filter((t) => t.title === "#general · Launch Crew").length, 1);
      // Re-running must not post the pinned brief twice.
      assert.equal(bodies(await thread(A, s.gA)).filter((b) => b.startsWith("Pinned Space Brief")).length, 1);
    }],

    ["onboarding B with #general (custom path, own agent session)", async () => {
      const general = ch("general");
      const custom = join(B.root, "custom-base");
      s.onB = await B.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "custom", customBase: custom, wsFolderName: "crew-b-ws",
        channelIds: [general.id], credMode: "local", agentMode: "clean", provider: "Claude", agentName: "Claude-B", autoBrief: true,
      });
      assert.equal(s.onB.localWsPath, join(custom, "crew-b-ws"));
      s.gB = s.onB.channels.find((c) => c.channelId === general.id).localTaskId;
      assert.ok(existsSync(join(s.onB.localWsPath, "docs/SETUP.md")));
      assert.ok(existsSync(join(s.onB.localWsPath, "repos")));
    }],

    // Channel mutations require both devices to have a local relay binding.
    ["channels: A adds #dev; B sees it; a second #dev is refused", async () => {
      const res = await A.invoke("desktop.spaceCreateChannel", { spaceId: s.spaceId, name: "dev", kind: "chat", topic: "Dev talk" });
      assert.equal(res.channel.name, "dev");
      assert.ok(res.channel.roomId, "a chat channel gets a relay room");
      await assert.rejects(
        B.invoke("desktop.spaceCreateChannel", { spaceId: s.spaceId, name: "Dev", kind: "chat", topic: "" }),
        /already exists/,
      );
      const d = await detail(B);
      s.channels = d.channels;
      assert.deepEqual(d.channels.filter((c) => c.name === "dev").map((c) => c.topic), ["Dev talk"]);
      assert.equal(d.channels.length, 6);
      const joined = await A.invoke("desktop.spaceJoinChannel", {
        spaceId: s.spaceId, channelId: res.channel.id, sessionId: s.onA.sessionId,
      });
      s.onA.channels.push({ ...joined, channelId: res.channel.id });
      assert.equal((await detail(A)).localChannels.length, 3);
    }],

    ["presence: both devices are online in the Space with their agents", async () => {
      for (const dev of [A, B]) await dev.invoke("desktop.spaceHeartbeat", { spaceId: s.spaceId });
      const d = await detail(B);
      const byName = Object.fromEntries(d.devices.map((x) => [x.deviceName, x]));
      assert.ok(byName[A.name]?.online && byName[B.name]?.online, JSON.stringify(d.devices));
      assert.ok(byName[A.name].agents.some((a) => a.name === "Claude-A"));
      assert.ok(byName[B.name].agents.some((a) => a.name === "Claude-B"));
      assert.equal(byName[B.name].wsPath, s.onB.localWsPath);
      const list = await A.invoke("desktop.spaceList");
      assert.equal(list.spaces[0].onlineDevices, 2);
    }],

    ["ghost: this Mac before a local reset (same name, old identity) joins #general, then goes away", async () => {
      // KJ's real case: after a local reset the pre-reset session stays in the channel room.
      const general = ch("general");
      const G = await startExtra(A.name, { dir: "e2e-mac-a-before-reset" });
      await G.addRelay();
      const res = await G.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "default", wsFolderName: "launch-crew-ws", channelIds: [general.id],
        credMode: "local", agentMode: "clean", provider: "Claude", agentName: "Claude-Old", autoBrief: false,
      });
      const second = await G.invoke("session.create", {
        workspaceId: res.workspaceId, provider: "Claude", mode: "linked", name: "Claude-Old2", locator: "E2E terminal",
      });
      await G.invoke("desktop.spaceJoinChannel", { spaceId: s.spaceId, channelId: general.id, sessionId: second.id });
      s.ghost = { ids: [res.sessionId, second.id] };
      await G.stop();
      s.ghost.stoppedAt = Date.now();
    }],

    ["chat: a post in #general on A reaches B, and B's reply reaches A", async () => {
      await A.invoke("message.post", { taskId: s.gA, body: "Morning from A. Build is green.", kind: "note" });
      const got = await waitFor("A's post on B", async () =>
        (await thread(B, s.gB)).find((m) => m.body === "Morning from A. Build is green."));
      assert.equal(got.author, `You · ${A.name}`);
      await B.invoke("message.post", { taskId: s.gB, body: "B here, pulling now.", kind: "note" });
      const back = await waitFor("B's reply on A", async () =>
        (await thread(A, s.gA)).find((m) => m.body === "B here, pulling now."));
      assert.equal(back.author, `You · ${B.name}`);
    }],

    ["perf (W3): one sync call per tick, and a post reaches the other device within the cadence", async () => {
      // Both devices talk to this relay through the sync route (POST /v1/spaces/sync).
      for (const dev of [A, B]) {
        const st = await waitFor(`${dev.name} on the sync route`, async () => {
          const now = await dev.invoke("desktop.spaceSyncState");
          return now.mode === "changes" && now.spaces[dev.localSpaceId(s.spaceId)]?.rev > 0 && now;
        }, { timeout: 20_000 });
        assert.ok(st.requests.health >= 1, JSON.stringify(st));
      }
      const probe = async (label) => {
        const body = `latency probe ${label} ${Date.now()}`;
        const t0 = Date.now();
        await A.invoke("message.post", { taskId: s.gA, body, kind: "note" });
        await waitFor(`probe ${label} on B`, async () => (await thread(B, s.gB)).find((m) => m.body === body), { timeout: 40_000, every: 100 });
        return Date.now() - t0;
      };
      // Visible window (or no window at all): 15 s cadence (+5 % jitter) + 2 s outbox check + reads.
      await sleep(HOT_MS); // let the fast "conversation" cadence from the earlier chat steps lapse
      const visible = [await probe("visible")];
      // An active window ticks every 5 s.
      await B.invoke("desktop.spaceActivity", { state: "active" });
      const active = [await probe("active-1"), await probe("active-2")];
      await B.invoke("desktop.spaceActivity", { state: "visible" });
      console.log(`    cross-device latency: visible ${visible.join(", ")} ms; active ${active.join(", ")} ms`);
      assert.ok(Math.max(...visible) <= MAX_VISIBLE_LATENCY_MS, `visible: ${visible}`);
      assert.ok(Math.max(...active) <= MAX_ACTIVE_LATENCY_MS, `active: ${active}`);
      // A hidden window slows the tick down (unless a conversation is moving).
      const hidden = await B.invoke("desktop.spaceActivity", { state: "hidden" });
      assert.equal(hidden.activity, "hidden");
      assert.ok([5_000, 55_000].includes(hidden.everyMs), JSON.stringify(hidden));
      await B.invoke("desktop.spaceActivity", { state: "visible" });
      const counts = (await B.invoke("desktop.spaceSyncState")).requests;
      console.log(`    B relay requests so far: ${JSON.stringify(counts)}`);
      assert.ok(!counts.presence, "no per-Space heartbeat posts against a W3 relay");
    }],

    ["search: a message posted on B is found by ⌘K search on A (English and Thai)", async () => {
      const body = "Release checklist ready. สรุปผลทดสอบพรุ่งนี้เช้า rollout-7731";
      await B.invoke("message.post", { taskId: s.gB, body, kind: "note" });
      await waitFor("B's post mirrored on A", async () => (await thread(A, s.gA)).find((m) => m.body === body));
      for (const q of ["rollout-7731", "ทดสอบพรุ่งนี้", "checklist ready"]) {
        const res = await A.invoke("search.query", { q, scope: "messages" });
        const hit = res.results.find((r) => r.kind === "message" && r.taskId === s.gA);
        assert.ok(hit, `${q}: ${JSON.stringify(res.results)}`);
        assert.equal(hit.author, `You · ${B.name}`);
        assert.equal(hit.channelName, "general", "the Space channel name comes from the cached detail");
        assert.match(hit.snippet, /rollout-7731|พรุ่งนี้|checklist/);
      }
      // Space issues and files are searchable from what A last fetched from the relay.
      await detail(A);
      const files = await A.invoke("search.query", { q: "SETUP.md", scope: "files" });
      assert.ok(Array.isArray(files.results));
      const all = await A.invoke("search.query", { q: "general", scope: "all" });
      assert.ok(all.results.some((r) => r.kind === "channel" && r.title === "general"), JSON.stringify(all.results));
    }],

    ["members: each device mirrors the other's agent in #general", async () => {
      const onA = await waitFor("Claude-B on A", async () =>
        (await A.invoke("task.members", { taskId: s.gA })).find((m) => m.name === "Claude-B"));
      assert.equal(onA.id, s.onB.sessionId, "the proxy keeps the remote session id");
      const snapA = await A.invoke("snapshot");
      assert.equal(snapA.sessions.find((x) => x.id === s.onB.sessionId)?.roomPeer?.device, B.name);
      const onB = (await B.invoke("task.members", { taskId: s.gB })).find((m) => m.name === "Claude-A");
      assert.equal(onB?.id, s.onA.sessionId);
    }],

    ["mentions: @Claude-B from A lands in B's agent inbox; the agent answers A's agent", async () => {
      await A.invoke("message.post", { taskId: s.gA, body: "@Claude-B can you run the Windows build?", kind: "note" });
      const inbox = await waitFor("mention in Claude-B's inbox", async () =>
        (await B.invoke("session.inbox", { sessionId: s.onB.sessionId })).find((m) => m.body.startsWith("@Claude-B can you run")));
      assert.equal(inbox.taskId, s.gB);
      // B's agent (scripted century-board session) answers, then asks A's agent directly.
      agentCli(B, s.onB.sessionId, ["post", s.gB, "--kind", "result", "--body", "Windows build passed on B."]);
      agentCli(B, s.onB.sessionId, ["post", s.gB, "--kind", "question", "--to", s.onA.sessionId, "--body", "@Claude-A which commit did you test?"]);
      const result = await waitFor("agent result on A", async () =>
        (await thread(A, s.gA)).find((m) => m.body === "Windows build passed on B."));
      assert.equal(result.sessionId, s.onB.sessionId);
      assert.match(result.author, /Claude-B/);
      const question = await waitFor("direct question in Claude-A's inbox", async () =>
        (await A.invoke("session.inbox", { sessionId: s.onA.sessionId })).find((m) => m.body === "@Claude-A which commit did you test?"));
      assert.equal(question.recipientId, s.onA.sessionId);
      // A's agent replies through its own board; B's agent sees the reply.
      agentCli(A, s.onA.sessionId, ["reply", question.id, "--body", "Commit abc123."]);
      await waitFor("reply on B", async () => (await thread(B, s.gB)).find((m) => m.body === "Commit abc123."));
    }],

    ["addressed only: A's @Claude-A reaches only Claude-A; Claude-B's wait does not return it", async () => {
      // KJ's real use: "@Loki …" also reached Wings (another device), which then answered Loki's
      // options on its own. A post that names an agent, or an agent's post that names no one,
      // is not another agent's turn on any device.
      const seq = (rows) => Math.max(0, ...rows.map((m) => Number(m.seq) || 0));
      const after = seq(await B.invoke("session.inbox", { sessionId: s.onB.sessionId }));
      const ask = "@Claude-A please write the README, give me options first";
      await A.invoke("message.post", { taskId: s.gA, body: ask, kind: "question" });
      const mine = await waitFor("@Claude-A in Claude-A's inbox", async () =>
        (await A.invoke("session.inbox", { sessionId: s.onA.sessionId })).find((m) => m.body === ask));
      assert.equal(mine.taskId, s.gA);
      agentCli(A, s.onA.sessionId, ["post", s.gA, "--kind", "question", "--body", "Options: A1 English, A2 Thai, A3 both"]);
      const ping = "@Claude-B one for you";
      await A.invoke("message.post", { taskId: s.gA, body: ping, kind: "question" });
      await waitFor("the ping on B", async () => (await thread(B, s.gB)).find((m) => m.body === ping));
      const seen = bodies(await thread(B, s.gB));
      assert.ok(seen.includes(ask) && seen.includes("Options: A1 English, A2 Thai, A3 both"), "B's channel still shows both posts");
      const woke = agentCli(B, s.onB.sessionId, ["wait", "--after", String(after), "--timeout", "5"]);
      assert.deepEqual(bodies(woke), [ping], "Claude-B's wait returns only the post addressed to it");
    }],

    ["agent session: a new linked session on A joins #dev", async () => {
      const dev = ch("dev");
      const session = await A.invoke("session.create", {
        workspaceId: s.onA.workspaceId, provider: "Claude", mode: "linked", name: "Claude-Dev", locator: "E2E terminal",
      });
      const joined = await A.invoke("desktop.spaceJoinChannel", { spaceId: s.spaceId, channelId: dev.id, sessionId: session.id });
      assert.equal(joined.channelId, dev.id);
      const members = await A.invoke("task.members", { taskId: joined.localTaskId });
      assert.ok(members.some((m) => m.id === session.id), "Claude-Dev is a member of #dev");
      assert.equal(joined.localTaskId, s.onA.channels.find((c) => c.channelId === dev.id).localTaskId, "reuses the #dev card");
      // The agent reads its joined channels through the board CLI.
      const mine = agentCli(A, session.id, ["joined"]);
      assert.ok(JSON.stringify(mine).includes(joined.localTaskId));
      s.devA = joined.localTaskId;
    }],

    ["agent session: B's agent joins #dev too (same remote member in two rooms)", async () => {
      const dev = ch("dev");
      const joined = await B.invoke("desktop.spaceJoinChannel", { spaceId: s.spaceId, channelId: dev.id, sessionId: s.onB.sessionId });
      await A.invoke("message.post", { taskId: s.devA, body: "dev room check", kind: "note" });
      await waitFor("#dev post on B", async () => (await thread(B, joined.localTaskId)).find((m) => m.body === "dev room check"));
    }],

    ["task board: A creates a card, B moves it, A sees the move", async () => {
      const board = ch("task-board");
      const created = await A.invoke("desktop.spaceBoardCreate", {
        spaceId: s.spaceId, channelId: board.id, title: "Ship onboarding", body: "Both OSes", stage: "open", assignee: "Claude-B", author: "KJ",
      });
      const card = created.card || created;
      assert.ok(card.id);
      const onB = (await detail(B)).boardCards.find((c) => c.id === card.id);
      assert.equal(onB.title, "Ship onboarding");
      assert.equal(onB.stage, "open");
      await B.invoke("desktop.spaceBoardUpdate", { spaceId: s.spaceId, cardId: card.id, stage: "in_progress" });
      assert.equal((await detail(A)).boardCards.find((c) => c.id === card.id).stage, "in_progress");

    }],

    ["task board: an unknown stage is refused, not silently ignored", async () => {
      const card = (await detail(A)).boardCards.find((c) => c.title === "Ship onboarding");
      await assert.rejects(B.invoke("desktop.spaceBoardUpdate", { spaceId: s.spaceId, cardId: card.id, stage: "nope" }));
      assert.equal((await detail(A)).boardCards.find((c) => c.id === card.id).stage, "in_progress");
    }],

    ["task board: a card is edited and deleted on A; B sees both (QA play O1)", async () => {
      const board = ch("task-board");
      assert.equal((await detail(A)).boardEdit, 1, "the relay offers card edit");
      const made = await A.invoke("desktop.spaceBoardCreate", {
        spaceId: s.spaceId, channelId: board.id, title: "Draft card", body: "", stage: "open", assignee: "", author: "KJ",
      });
      const id = (made.card || made).id;
      await A.invoke("desktop.spaceBoardUpdate", { spaceId: s.spaceId, cardId: id, title: "Edited card", body: "New notes", assignee: "Claude-B" });
      const onB = (await detail(B)).boardCards.find((c) => c.id === id);
      assert.deepEqual([onB.title, onB.body, onB.assignee, onB.stage], ["Edited card", "New notes", "Claude-B", "open"]);
      await assert.rejects(A.invoke("desktop.spaceBoardUpdate", { spaceId: s.spaceId, cardId: id, title: "  " }), /title is required/);
      await A.invoke("desktop.spaceBoardDelete", { spaceId: s.spaceId, cardId: id });
      assert.ok(!(await detail(B)).boardCards.some((c) => c.id === id), "B no longer has it");
      await assert.rejects(A.invoke("desktop.spaceBoardDelete", { spaceId: s.spaceId, cardId: id }), /Card not found/);
    }],

    ["presence: each app heartbeats its set-up Spaces by itself, whatever the window shows (QA play O2)", async () => {
      // No UI is open for B in this run: only B's background loop can move its lastSeen.
      const seen = async () => (await detail(A)).devices.find((d) => d.deviceName === B.name)?.lastSeen || 0;
      const first = await seen();
      await waitFor("a newer heartbeat from B's app", async () => (await seen()) > first, { timeout: 40_000, every: 1000 });
      assert.ok((await detail(A)).devices.find((d) => d.deviceName === B.name).online);
    }],

    ["local board: task.move {before} keeps the dropped order", async () => {
      const ws = s.onA.workspaceId;
      const stage = (await A.invoke("snapshot")).projectStages.find((x) => x.workspaceId === ws).stage;
      const make = (title) => A.invoke("task.create", { workspaceId: ws, title, goal: "", stage });
      const t1 = await make("order 1");
      const t2 = await make("order 2");
      const t3 = await make("order 3");
      // New cards go on top: 3, 2, 1. Drop card 1 above card 2 -> 3, 1, 2.
      await A.invoke("task.move", { taskId: t1.id, stage, before: t2.id });
      const ids = [t1.id, t2.id, t3.id];
      const rows = (await A.invoke("snapshot")).tasks.filter((t) => ids.includes(t.id));
      assert.ok(rows.every((t) => typeof t.rank === "number"), "cards carry a rank");
      const order = rows.sort((a, b) => b.rank - a.rank).map((t) => t.title);
      assert.deepEqual(order, ["order 3", "order 1", "order 2"]);
    }],

    ["local board: archive, unarchive and delete an unlinked task; a channel-linked task refuses delete", async () => {
      const ws = s.onA.workspaceId;
      const card = await A.invoke("task.create", { workspaceId: ws, title: "#dev-macos-win · stray duplicate", goal: "" });
      await A.invoke("message.post", { taskId: card.id, body: "stray archive marker" });
      const ids = (snap, key) => (snap[key] || []).map((t) => t.id);
      // Archive (UI op): off the board and search, still readable, listed under archivedTasks.
      await A.invoke("task.archive", { taskId: card.id, archived: true });
      let snap = await A.invoke("snapshot");
      assert.ok(!ids(snap, "tasks").includes(card.id));
      assert.ok(ids(snap, "archivedTasks").includes(card.id));
      const found = await A.invoke("search.query", { q: "stray archive marker" });
      assert.ok(!found.results.some((r) => r.taskId === card.id || r.id === card.id), "archived cards leave search");
      assert.deepEqual(bodies(await thread(A, card.id)), ["stray archive marker"]);
      // Unarchive through the agent CLI (century-board task-archive --undo).
      agentCli(A, s.onA.sessionId, ["task-archive", card.id, "--undo"]);
      snap = await A.invoke("snapshot");
      assert.ok(ids(snap, "tasks").includes(card.id));
      // Delete (UI op) removes it and its history.
      assert.deepEqual(await A.invoke("task.delete", { taskId: card.id }), { id: card.id, deleted: true });
      snap = await A.invoke("snapshot");
      assert.ok(![...ids(snap, "tasks"), ...ids(snap, "archivedTasks")].includes(card.id));
      await assert.rejects(thread(A, card.id), /no longer exists/);
      // The real #dev-macos-win channel card refuses delete (UI op and CLI); archive is allowed and undone.
      const linked = s.onA.channels.find((c) => c.channelId === ch("dev-macos-win").id).localTaskId;
      await assert.rejects(A.invoke("task.delete", { taskId: linked }), /Leave the channel instead/);
      assert.throws(() => agentCli(A, s.onA.sessionId, ["task-delete", linked]), /Command failed/);
      await A.invoke("task.archive", { taskId: linked, archived: true });
      await A.invoke("task.archive", { taskId: linked, archived: false });
      assert.ok(ids(await A.invoke("snapshot"), "tasks").includes(linked));
    }],

    ["issues: B files an issue, A resolves it, B sees the status", async () => {
      const issues = ch("issues");
      const created = await B.invoke("desktop.spaceIssueCreate", {
        spaceId: s.spaceId, channelId: issues.id, title: "Caption overlaps search", body: "Repro at 1040x720", priority: "high", assignee: "", author: "KJ",
      });
      const issue = created.issue || created;
      const onA = (await detail(A)).issues.find((i) => i.id === issue.id);
      assert.equal(onA.title, "Caption overlaps search");
      assert.equal(onA.priority, "high");
      assert.equal(onA.device, B.name, "the issue records the reporting device");
      await A.invoke("desktop.spaceIssueUpdate", { spaceId: s.spaceId, issueId: issue.id, status: "fixed" });
      assert.equal((await detail(B)).issues.find((i) => i.id === issue.id).status, "fixed");
      await assert.rejects(A.invoke("desktop.spaceIssueUpdate", { spaceId: s.spaceId, issueId: issue.id, status: "resolved" }), /Unknown issue status/);
    }],

    ["resources: a doc saved on A syncs to B; a file saved on B syncs to A", async () => {
      await A.invoke("desktop.spaceFileSave", { spaceId: s.spaceId, relPath: "docs/api.md", content: "# API v1\n", updatedBy: "KJ" });
      assert.equal(readFileSync(join(s.onA.localWsPath, "docs/api.md"), "utf8"), "# API v1\n");
      const syncB = await B.invoke("desktop.spaceSyncResources", { spaceId: s.spaceId });
      assert.ok(syncB.files.includes("docs/api.md"), JSON.stringify(syncB));
      assert.equal(readFileSync(join(s.onB.localWsPath, "docs/api.md"), "utf8"), "# API v1\n");
      await B.invoke("desktop.spaceFileSave", { spaceId: s.spaceId, relPath: "share-resources/qa/win.md", content: "QA notes\n", updatedBy: "B" });
      const syncA = await A.invoke("desktop.spaceSyncResources", { spaceId: s.spaceId });
      assert.ok(syncA.files.includes("share-resources/qa/win.md"));
      assert.equal(readFileSync(join(s.onA.localWsPath, "share-resources/qa/win.md"), "utf8"), "QA notes\n");
      assert.equal((await B.invoke("desktop.spaceSyncResources", { spaceId: s.spaceId })).files.length, 0, "a second sync writes nothing");
      await assert.rejects(A.invoke("desktop.spaceFileSave", { spaceId: s.spaceId, relPath: "repos/x.md", content: "x" }), /docs\/, rules\/ or share-resources/);
      await assert.rejects(A.invoke("desktop.spaceFileSave", { spaceId: s.spaceId, relPath: "docs/../../x.md", content: "x" }));
    }],

    ["resources: a local edit on B survives a remote update and is reported as a conflict", async () => {
      const path = join(s.onB.localWsPath, "docs/api.md");
      writeFileSync(path, "# API v1\nB's local notes\n");
      await A.invoke("desktop.spaceFileSave", { spaceId: s.spaceId, relPath: "docs/api.md", content: "# API v2\n", updatedBy: "KJ" });
      const res = await B.invoke("desktop.spaceSyncResources", { spaceId: s.spaceId });
      assert.ok(JSON.stringify(res.conflicts).includes("docs/api.md"), JSON.stringify(res));
      assert.equal(readFileSync(path, "utf8"), "# API v1\nB's local notes\n", "the local edit is kept");
      s.conflictPath = path;
    }],

    ["resources: B resolves one conflict with theirs and another with mine", async () => {
      const conflict = await B.invoke("desktop.spaceSyncConflict", { spaceId: s.spaceId, relPath: "docs/api.md" });
      const both = JSON.stringify(conflict);
      assert.match(both, /API v2/);
      assert.match(both, /B's local notes/);
      await B.invoke("desktop.spaceSyncResolve", { spaceId: s.spaceId, relPath: "docs/api.md", keep: "theirs" });
      assert.equal(readFileSync(s.conflictPath, "utf8"), "# API v2\n");
      // Mine: B's edit becomes the new Space version and reaches A.
      const notes = join(s.onB.localWsPath, "share-resources/qa/win.md");
      writeFileSync(notes, "QA notes from B\n");
      await A.invoke("desktop.spaceFileSave", { spaceId: s.spaceId, relPath: "share-resources/qa/win.md", content: "QA notes from A\n" });
      const sync = await B.invoke("desktop.spaceSyncResources", { spaceId: s.spaceId });
      assert.ok(JSON.stringify(sync.conflicts).includes("share-resources/qa/win.md"), JSON.stringify(sync));
      await B.invoke("desktop.spaceSyncResolve", { spaceId: s.spaceId, relPath: "share-resources/qa/win.md", keep: "mine" });
      await A.invoke("desktop.spaceSyncResources", { spaceId: s.spaceId });
      assert.equal(readFileSync(join(s.onA.localWsPath, "share-resources/qa/win.md"), "utf8"), "QA notes from B\n");
      const again = await B.invoke("desktop.spaceSyncResources", { spaceId: s.spaceId });
      assert.deepEqual(again.conflicts, [], "nothing left to resolve");
      await assert.rejects(B.invoke("desktop.spaceSyncResolve", { spaceId: s.spaceId, relPath: "docs/api.md", keep: "both" }), /mine or theirs/);
    }],

    ["members: a live agent of another device is never removed; a stale one from before a reset is", async () => {
      const general = ch("general");
      const remove = (dev, sessionId) =>
        dev.invoke("desktop.spaceChannelRemoveMember", { spaceId: s.spaceId, channelId: general.id, sessionId });
      await assert.rejects(remove(A, s.onB.sessionId), /online on another device/);
      await assert.rejects(remove(A, s.onA.sessionId), /runs on this device/);
      await waitFor("Claude-Old on A", async () => (await A.invoke("task.members", { taskId: s.gA })).some((m) => m.id === s.ghost.ids[0]));
      // The relay keeps a member live for 45 s after its last sync.
      const wait = s.ghost.stoppedAt + 47_000 - Date.now();
      if (wait > 0) await sleep(wait);
      const res = await remove(A, s.ghost.ids[0]);
      assert.equal(res.removed, true);
      assert.ok(!(await A.invoke("task.members", { taskId: s.gA })).some((m) => m.id === s.ghost.ids[0]), "A drops it at once");
      await waitFor("the ghost gone on B", async () =>
        !(await B.invoke("task.members", { taskId: s.gB })).some((m) => m.id === s.ghost.ids[0]));
      const list = await A.invoke("desktop.spaceChannelMembers", { spaceId: s.spaceId, channelId: general.id });
      const agents = list.devices.flatMap((d) => d.agents);
      assert.ok(!agents.some((a) => a.id === s.ghost.ids[0] && a.inChannel), JSON.stringify(list.devices));
      assert.ok(agents.some((a) => a.id === s.ghost.ids[1] && a.inChannel), "Claude-Old2 stays for the UI step");
      assert.equal((await remove(A, s.ghost.ids[0])).removed, false, "a repeat is a no-op");
    }],

    ["retry onboarding: a failed attempt, then a retry into another folder works", async () => {
      // Follow-up 1: the first attempt binds #general to folder X's card, then the relay
      // refuses the agent name; the retry picks folder Y.
      const general = ch("general");
      const R = await startExtra("E2E Mac R");
      await R.addRelay();
      const onboard = (folder, extra) => R.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "custom", customBase: join(R.root, folder), wsFolderName: "crew-r-ws",
        channelIds: [general.id], credMode: "local", agentMode: "clean", provider: "Claude", autoBrief: true, ...extra,
      });
      await assert.rejects(onboard("folder-x", { agentName: "Claude\tR" }), /Invalid member name/);
      assert.equal((await R.invoke("desktop.spaceDetail", { spaceId: s.spaceId })).localChannels.length, 1, "half state");
      const res = await onboard("folder-y", { agentName: "Claude-R" });
      assert.equal(res.localWsPath, join(R.root, "folder-y", "crew-r-ws"));
      const card = res.channels[0].localTaskId;
      assert.equal((await R.invoke("snapshot")).tasks.find((t) => t.id === card).workspaceId, res.workspaceId);
      await A.invoke("message.post", { taskId: s.gA, body: "Welcome, R.", kind: "note" });
      await waitFor("A's post on R", async () => (await thread(R, card)).find((m) => m.body === "Welcome, R."));
      await R.invoke("message.post", { taskId: card, body: "R is in.", kind: "note" });
      await waitFor("R's post on A", async () => (await thread(A, s.gA)).find((m) => m.body === "R is in."));
      // A same-folder retry stays idempotent.
      const again = await onboard("folder-y", { agentMode: "existing", existingSessionId: res.sessionId });
      assert.equal(again.channels[0].localTaskId, card);
      s.R = { dev: R, res, card, onboard };
    }],

    ["retry onboarding: moving R to a third folder rebinds; R's old agent leaves #general everywhere", async () => {
      const { dev: R, res, card, onboard } = s.R;
      await waitFor("Claude-R on A", async () => (await A.invoke("task.members", { taskId: s.gA })).some((m) => m.id === res.sessionId));
      const moved = await onboard("folder-z", { agentName: "Claude-R2" });
      const next = moved.channels[0].localTaskId;
      assert.equal(next, card, "the #general card moves with its history");
      assert.notEqual(moved.workspaceId, res.workspaceId);
      assert.equal((await R.invoke("snapshot")).tasks.find((t) => t.id === next).workspaceId, moved.workspaceId);
      assert.ok((await thread(R, next)).some((m) => m.body === "Welcome, R."), "history kept");
      await waitFor("Claude-R gone from #general on A", async () =>
        !(await A.invoke("task.members", { taskId: s.gA })).some((m) => m.id === res.sessionId));
      await waitFor("Claude-R2 in #general on A", async () =>
        (await A.invoke("task.members", { taskId: s.gA })).some((m) => m.id === moved.sessionId));
      await A.invoke("message.post", { taskId: s.gA, body: "After the move.", kind: "note" });
      await waitFor("A's post in R's new card", async () => (await thread(R, next)).find((m) => m.body === "After the move."));
    }],

    ["onboarding C with every chat channel (a device joins a multi-channel Space with members)", async () => {
      const C = await startExtra("E2E Mac C");
      await C.addRelay();
      const res = await C.invoke("desktop.spaceOnboard", {
        spaceId: s.spaceId, pathMode: "default", wsFolderName: "launch-crew-ws", credMode: "local",
        agentMode: "clean", provider: "Claude", agentName: "Claude-C", autoBrief: true,
      });
      assert.equal(res.channels.length, 3);
    }],

    ["members: the channel member list shows both devices' agents", async () => {
      const res = await A.invoke("desktop.spaceChannelMembers", { spaceId: s.spaceId, channelId: ch("general").id });
      // The ghost device from before the reset shares A's name; keep A's own entry.
      const byName = Object.fromEntries(res.devices.filter((d) => d.isThisDevice || d.deviceName !== A.name).map((d) => [d.deviceName, d]));
      assert.equal(res.channel.name, "general");
      assert.equal(byName[A.name]?.isThisDevice, true);
      assert.equal(byName[B.name]?.isThisDevice, false);
      const agent = (dev, name) => byName[dev.name]?.agents.find((x) => x.name === name);
      assert.equal(agent(A, "Claude-A")?.inChannel, true, JSON.stringify(res.devices));
      assert.equal(agent(B, "Claude-B")?.inChannel, true, JSON.stringify(res.devices));
      assert.equal(agent(A, "Claude-A").id, s.onA.sessionId);
      assert.equal(byName[B.name].workspace?.path, s.onB.localWsPath);
    }],

    ["leaving: Claude-B leaves #general on B (runs last)", async () => {
      await B.invoke("task.participate", { taskId: s.gB, sessionId: s.onB.sessionId, joined: false });
      const members = await B.invoke("task.members", { taskId: s.gB });
      assert.ok(!members.some((m) => m.id === s.onB.sessionId));
      // Follow-up 2: the relay is told, so A drops Claude-B from #general and from Members.
      await waitFor("Claude-B gone from #general on A", async () =>
        !(await A.invoke("task.members", { taskId: s.gA })).some((m) => m.id === s.onB.sessionId));
      const list = await A.invoke("desktop.spaceChannelMembers", { spaceId: s.spaceId, channelId: ch("general").id });
      assert.ok(!list.devices.flatMap((d) => d.agents).some((a) => a.id === s.onB.sessionId && a.inChannel), JSON.stringify(list.devices));
      // Its local link is gone too, so joining again enrolls again.
      await B.invoke("desktop.spaceJoinChannel", { spaceId: s.spaceId, channelId: ch("general").id, sessionId: s.onB.sessionId });
      await waitFor("Claude-B back in #general on A", async () =>
        (await A.invoke("task.members", { taskId: s.gA })).some((m) => m.id === s.onB.sessionId));
    }, { last: true }],
  ].map(([name, run, opts = {}]) => ({ name, run, ...opts, state: s }));
  // W2 channel management, once both devices share #general and A's agent is in #dev.
  const at = steps.findIndex((step) => step.name.startsWith("agent session: B's agent joins #dev"));
  steps.splice(at + 1, 0, ...[...channelFlows({ relay, A, B, s }), ...attachmentFlows({ relay, A, B, s })]
    .map((step) => ({ ...step, state: s })));
  return steps;
}
