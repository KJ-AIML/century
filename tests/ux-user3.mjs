// Blind user 3 (docs/team/2026-12-11-blind-user3-report.md): the UI helpers behind the fixes,
// and the blind stand-in agent's answers. Backend parts are tested in Rust (space_admin,
// space_members, space_work, store/agent_activity) and in tests/e2e-real.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { cardNotes, cardResult, resultHtml, cardResultLine } from "../ui/agent-work.js";
import { fileElsewhere, missingFileText, shareRequestBody, sharedInSpace } from "../ui/workbench.js";
import { asksQuestion, threadRows } from "../ui/views.js";
import { withHeartbeat, activityLine, sessionSignal, statusWords } from "../ui/visuals.js";
import { renderSpaceSidebar } from "../ui/spaces.js";
import { membersDrawer } from "../ui/members.js";
import { profileStyle, styled, answerFor } from "./blind/fake-agent.mjs";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

// ---------- #3: a done card shows the agent's result ----------
{
  const current = { id: "c", title: "hello", body: "Write it", stage: "done", assignee: "WinCodex", result: "Wrote hello.txt in team-ws (2 lines). See https://x.dev/a" };
  assert.equal(cardResult(current), current.result);
  assert.equal(cardNotes(current), "Write it");
  // An older relay keeps it under the notes.
  const old = { ...current, result: undefined, body: "Write it\n\nResult: Wrote hello.txt." };
  assert.equal(cardResult(old), "Wrote hello.txt.");
  assert.equal(cardNotes(old), "Write it");
  assert.equal(cardResult({ body: "Result: only" }), "only");
  assert.equal(cardNotes({ body: "Result: only" }), "");
  assert.equal(cardResult({ body: "plain" }), "");
  const html = resultHtml(current.result + " <img src=x>");
  assert.match(html, /<code class="aw-ref">hello\.txt<\/code>/);
  assert.match(html, /<code class="aw-ref">https:\/\/x\.dev\/a<\/code>/);
  assert.ok(!html.includes("<img"), "escaped");
  assert.match(resultHtml("see docs/SETUP.md"), /<code class="aw-ref">docs\/SETUP\.md<\/code>/);
  assert.match(cardResultLine({ settings: {} }, current), /class="aw-result".*Result<\/span>/);
  assert.equal(cardResultLine({ settings: {} }, { body: "x" }), "");
  assert.match(read("ui/space-cards.js"), /sx-card-result/);
  assert.match(read("ui/board.js"), /cardResultLine\(s, c\)/);
}

// ---------- #3: a file named on another device ----------
{
  const win = { id: "win", name: "WinCodex", provider: "Codex", roomPeer: { device: "PC", platform: "win32" } };
  const s = {
    taskId: "t", threadFor: "t", settings: {},
    data: { sessions: [win], localSpaces: { channels: [{ localTaskId: "t", kind: "chat" }] } },
    thread: [{ id: "m1", author: "You", kind: "question", recipientId: "win", body: "Assigned a card to @WinCodex: write hello.txt" }],
    spaceDetail: { files: [{ relPath: "share-resources/notes.md" }] },
  };
  const owner = fileElsewhere(s, "hello.txt");
  assert.deepEqual(owner, { agentId: "win", agentName: "WinCodex", device: "PC" }, "the agent it was asked of");
  assert.equal(missingFileText(s, "hello.txt", owner), "This file is on PC. Ask WinCodex (PC) to share it to share-resources/ so this device can open it.");
  assert.ok(!/checkout/.test(missingFileText(s, "x.txt", null)), "no 'Attach its checkout' in a channel");
  assert.match(shareRequestBody(owner, "hello.txt"), /^@WinCodex please copy hello\.txt into share-resources\//);
  // An agent's own post on the other device names the file: that device has it.
  s.thread.push({ id: "m2", author: "WinCodex", sessionId: "win", kind: "reply", body: "Wrote report.md" });
  assert.equal(fileElsewhere(s, "report.md").device, "PC");
  assert.equal(fileElsewhere(s, "nowhere.md"), null);
  // A path the Space already shares opens in #share-resources.
  assert.equal(sharedInSpace(s, "share-resources/notes.md"), "share-resources/notes.md");
  assert.equal(sharedInSpace(s, "share-resources/other.md"), "");
  assert.match(missingFileText(s, "share-resources/notes.md", null), /Open it in #share-resources/);
  // A Local card keeps its wording.
  assert.match(missingFileText({ ...s, data: { sessions: [] } }, "x.txt", null), /Attach its checkout/);
  assert.match(read("ui/workbench-actions.js"), /act==="ask-share-file"/);
  assert.match(read("ui/app.js"), /action === "open-shared-file"/);
}

// ---------- #6: only a post that asks something wears "Question" ----------
{
  const q = (body) => asksQuestion({ kind: "question", body });
  assert.equal(q("@WinCodex what OS are you on?"), true);
  assert.equal(q("@WinCodex ใช้ระบบอะไรอยู่"), true, "Thai question word");
  assert.equal(q("@WinCodex list the files"), false, "an @mention is not a question by itself");
  assert.equal(q("Assigned a card to @WinCodex: Release notes?\nbrief"), false, "a work brief");
  assert.equal(q("Please review the release"), true, "picked Question with no @mention");
  assert.equal(asksQuestion({ kind: "note", body: "what?" }), false);
  const task = { id: "t", workspaceId: "w", title: "#general · Team", stage: "open" };
  const st = (body) => ({ threadFor: "t", taskId: "t", settings: {}, thread: [{ id: "m", taskId: "t", author: "You", kind: "question", body, createdAt: Date.now() }],
    data: { sessions: [], tasks: [task], participants: [], terminalTasks: [], workspaces: [{ id: "w", name: "W" }], messages: [], requests: [] } });
  assert.doesNotMatch(threadRows(st("@A list the files"), task), /data-outcome="question"/);
  assert.match(threadRows(st("@A which OS?"), task), /data-outcome="question"/);
}

// ---------- #4: what each agent is doing, at a glance ----------
{
  const hb = { id: "win", name: "WinCodex", provider: "Codex", status: "ready", activity: "listening", lastActiveAt: Date.now() - 120_000 };
  const proxy = { id: "win", name: "WinCodex", status: "ready", roomPeer: { device: "PC", lastSeen: Date.now() } };
  assert.equal(withHeartbeat(proxy, hb).listening, true, "another device's wait shows here");
  const mine = { id: "s", name: "Cal", status: "ready" };
  assert.equal(withHeartbeat(mine, { ...hb, id: "s" }), mine, "this device's agents keep their live state");
  assert.equal(withHeartbeat(null, hb).name, "WinCodex", "no session yet: the heartbeat row");
  assert.ok(withHeartbeat(proxy, { ...hb, activity: "replying" }).awaitingReply);
  const signal = sessionSignal(withHeartbeat(null, hb), null);
  assert.equal(statusWords(signal), "On call · waiting for messages");
  assert.equal(activityLine(signal, hb, false), "On call · waiting for messages · active 2m ago");
  const detail = {
    space: { id: "sp", name: "Team" }, channels: [{ id: "ch", name: "general", kind: "chat" }], localChannels: [{ channelId: "ch", localTaskId: "t", kind: "chat" }],
    devices: [{ deviceName: "PC", platform: "win32", online: true, agents: [hb] }, { deviceName: "Old", platform: "darwin", online: false, agents: [{ id: "o", name: "Gone", provider: "Claude", status: "ready" }] }],
    local: { localWsPath: "/ws" },
  };
  const html = renderSpaceSidebar({ spaceDetail: detail, activeSpaceChannelId: "ch", settings: {}, data: { sessions: [] } });
  assert.match(html, /<span class="sb-sub">On call<\/span>/, "on the row, no hover");
  assert.match(html, /title="WinCodex[^"]*On call · waiting for messages · active 2m ago"/, "all of it on hover; Medium and Full show more on the row (agent-lists.mjs)");
  assert.match(html, /PC \(online\)/);
  assert.match(html, /<span class="sb-sub">Offline<\/span>/);
  // Members drawer: the heartbeat row from the Space detail adds what it does.
  const members = { fetchedAt: Date.now(), devices: [{ deviceId: "pc", deviceName: "PC", platform: "win32", online: true, lastSeen: Date.now(), workspace: { onboarded: true, path: "C:\\ws" },
    agents: [{ id: "win", name: "WinCodex", provider: "Codex", status: "idle", inChannel: true }] }] };
  const drawer = membersDrawer({ data: members, error: "", okAt: Date.now() }, { spaceId: "sp", channelId: "ch", channelName: "general" }, Date.now(), { sessions: [proxy], devices: detail.devices });
  assert.match(drawer, /class="mb-state"[^>]*><i aria-hidden="true"><\/i>On call · waiting for messages · active 2m ago<\/span>/);
}

// ---------- #2: an agent clicked in a Space stays in the Space ----------
{
  const app = read("ui/app.js");
  assert.match(app, /if \(action === "session" && !button\.dataset\.leave && openSpaceAgent\(id\)\) return;/);
  assert.match(app, /function openSpaceAgent\(id\)/);
  assert.match(read("ui/space-admin.js"), /data-act="session" data-leave="1"/);
  assert.match(read("tests/nav-map.mjs"), /space-agent-dialog/);
}

// ---------- the blind stand-in agent: persona, real-ish answers ----------
{
  const block = "Owner profile ...\n<century-owner-profile>\nRole: Code reviewer\nPersona (tone and how to answer): Terse. Start every reply with REVIEW:\nInstructions:\nBe kind.\n</century-owner-profile>";
  const st = profileStyle(block);
  assert.deepEqual(st, { role: "Code reviewer", prefix: "REVIEW:", terse: true });
  assert.equal(styled("On call.", st), "REVIEW: [Code reviewer] On call.");
  assert.deepEqual(profileStyle("No owner profile is set for this session."), { role: "", prefix: "", terse: false });
  assert.equal(answerFor("@WinCodex what OS are you on?", { os: "Windows" }), "I'm on Windows.");
  const files = answerFor("@A list the files", { cwd: fileURLToPath(new URL("../ui/", import.meta.url)) });
  assert.match(files, /^In ui: agent-autostart\.js, .* and \d+ more\.$/, "real file names, in order");
  assert.equal(answerFor("@A hello", {}), "Hi, I'm on call and listening.");
  assert.doesNotMatch(answerFor("@A review the plan", {}), /^On it:/, "never an echo");
}

console.log("ux-user3 ok");
