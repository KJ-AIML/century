// Blind first-time-user test 1 (docs/team/2026-12-11-blind-user1-report.md): a naive tester on
// a Mac and a Windows PC could not get an answer from an agent on the other machine. These are
// the UI halves of the fixes (the store and controller halves are Rust tests in
// src-tauri/src/store/tests/ux_user1.rs and controller/tests.rs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sessionSignal, setDevicePresence } from "../ui/visuals.js";
import { threadRows, sessionsPage, spaceChannelBinding } from "../ui/views.js";
import { dialogContent } from "../ui/dialogs.js";
import { setupCheck } from "../ui/first-run.js";
import { membersDrawer } from "../ui/members.js";
import { renderServerRail } from "../ui/spaces.js";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const now = Date.now();
setDevicePresence([]);

// ---------- #5/#15: one agent status everywhere: Running / Ready / Needs you / Offline (why) ----------
const pc = { device: "PC", platform: "win32", lastSeen: now };
const label = (x, item) => sessionSignal(x, item).label;
assert.equal(label({ mode: "managed", status: "ready" }), "Ready");
assert.equal(label({ mode: "managed", status: "review" }), "Ready");
assert.equal(label({ mode: "managed", status: "working" }), "Running");
assert.equal(label({ mode: "managed", status: "starting" }), "Running · starting");
assert.equal(label({ mode: "managed", status: "offline" }), "Offline · not started");
assert.equal(label({ mode: "managed", status: "stopped" }), "Offline · stopped");
assert.equal(label({ mode: "managed", status: "failed", statusReason: "Codex did not finish opening the thread within 45 seconds." }),
  "Offline · failed: Codex did not finish opening the thread within 45 seconds.", "#4: the reason is on the card and the chip");
assert.equal(label({ mode: "linked", runner: "in_app", status: "connected" }), "Ready");
assert.equal(label({ mode: "linked", runner: "in_app", status: "stopped" }), "Offline · stopped");
assert.equal(label({ mode: "linked", status: "unknown", locator: "Claude · ~/x" }), "Offline · not run by Century");
assert.equal(label({ status: "ready", terminalAttention: "Allow? (y/n)" }), "Needs you · terminal input");
assert.equal(label({ status: "ready" }, { kind: "approval", row: { status: "pending" } }), "Needs you · approval");
// A remote agent reads the same as on its own device, then says where it runs (Windows from win32, #3).
assert.equal(label({ mode: "managed", status: "ready", roomPeer: pc }), "Ready · PC · Windows");
assert.equal(label({ mode: "managed", status: "offline", roomPeer: pc }), "Offline · not started · PC · Windows",
  "#5: the Mac no longer says Idle / Device online for a PC agent that is not running");
assert.equal(label({ mode: "managed", status: "ready", roomPeer: { ...pc, lastSeen: 0 } }), "Offline · device offline · PC · Windows");

// The open Space's "N online" comes from its live device list, not the list read at start.
const rail = (devices) => renderServerRail({ settings: {}, activeSpaceId: "sp", spacesList: [{ id: "sp", name: "Home", channelCount: 5, onlineDevices: 1 }],
  spaceDetail: devices && { space: { id: "sp" }, devices }, data: {} });
assert.match(rail([{ deviceName: "Mac", isThisDevice: true }, { deviceName: "PC", online: true }]), /title="Home · 5 channels · 2 online"/);
assert.match(rail(null), /title="Home · 5 channels · 1 online"/);

// The session list shows the short state once and tells a screen reader the reason.
const data = {
  workspaces: [{ id: "w", name: "Home", path: "/tmp/home-ws", sample: false }],
  sessions: [
    { id: "cx", workspaceId: "w", name: "PcCodex", provider: "Codex", mode: "managed", status: "failed", runId: "r", updatedAt: now,
      statusReason: "Codex did not finish opening the thread within 45 seconds." },
    { id: "st", workspaceId: "w", name: "Stuck", provider: "Codex", mode: "managed", status: "starting", runId: "r2", updatedAt: now },
  ],
  tasks: [], participants: [], messages: [], requests: [], inputs: [], terminalTasks: [],
};
const page = (id) => sessionsPage({ workspaceId: "w", view: "sessions", sessionId: id, data, settings: {}, logs: [], logFor: "", worktreeStatus: {}, modelCatalog: {} });
let html = page("cx");
assert.match(html, /Offline<span class="sr-only"> · failed: Codex did not finish/);
assert.match(html, /class="run-reason" role="status">.*Codex did not finish opening the thread within 45 seconds\./, "#4: why, on the session card");
assert.match(page("st"), /data-act="reopen-session" data-id="st"/, "#4: a run stuck on Starting can be restarted");

// ---------- #10: the delivery line offers the button that starts an agent that is not running ----------
const conv = (sessions, terminalTasks = []) => {
  const t = { id: "t", workspaceId: "w", title: "#general · Home", stage: "open" };
  const thread = [{ id: "m1", taskId: "t", author: "You", kind: "question", body: "@A hi", createdAt: now, recipientId: sessions[0].id }];
  return threadRows({ threadFor: "t", thread, taskId: "t", settings: {}, data: { ...data, sessions, tasks: [t], terminalTasks,
    participants: sessions.map((x) => ({ taskId: "t", sessionId: x.id })) } }, t);
};
assert.match(conv([{ id: "a", workspaceId: "w", name: "A", provider: "Claude", mode: "linked", runner: "in_app", status: "stopped" }]),
  /terminal not running<button type="button" class="text-button delivery-start" data-act="open-session-terminal" data-id="a"/);
assert.match(conv([{ id: "a", workspaceId: "w", name: "A", provider: "Codex", mode: "managed", status: "offline" }]),
  /run not started<button type="button" class="text-button delivery-start" data-act="reopen-session" data-id="a"/);
assert.match(conv([{ id: "a", workspaceId: "w", name: "A", provider: "Codex", mode: "managed", status: "ready" }]), /Sent to <strong>A<\/strong> · Ready<\/span>/);
assert.match(conv([{ id: "a", workspaceId: "w", name: "A", provider: "Claude", mode: "linked", runner: "in_app", status: "connected" }], ["session:a"]), /Sent to <strong>A<\/strong> · Ready<\/span>/);

// ---------- #11/#16: Add on a Space #channel shares the agent with every device ----------
const space = { ...data, localSpaces: { channels: [{ localTaskId: "t", kind: "chat", spaceId: "sp", channelId: "ch" }] },
  tasks: [{ id: "t", workspaceId: "w", title: "#general · Home", stage: "open" }],
  sessions: [
    { id: "mine", workspaceId: "w", name: "PcClaude", provider: "Claude", mode: "linked", runner: "in_app", status: "connected" },
    { id: "old", workspaceId: "w", name: "Kept", provider: "Claude", mode: "linked", runner: "in_app", status: "connected" },
    { id: "cx", workspaceId: "w", name: "PcCodex", provider: "Codex", mode: "managed", status: "ready" },
  ],
  participants: [{ taskId: "t", sessionId: "old" }, { taskId: "t", sessionId: "cx" }],
  teamLinks: [{ taskId: "t", sessionId: "cx" }], teamRelay: {} };
assert.deepEqual(spaceChannelBinding(space, "t"), space.localSpaces.channels[0]);
assert.equal(spaceChannelBinding(space, "other"), null);
html = dialogContent({ workspaceId: "w", view: "desk", taskId: "t", settings: {}, data: space, dialog: { type: "members", id: "t" } });
assert.match(html, /Add puts an agent of this device in this channel on every device/);
assert.match(html, /role="list" aria-label="People"/);
assert.match(html, /role="listitem" aria-label="PcCodex · Codex · On every device"/);
assert.match(html, /Kept · Claude · Only on this device/, "an agent added before the fix says it is only here");
assert.match(html, /data-act="participate" data-id="old"[^>]*data-task="t" data-joined="true" aria-label="Share Kept with every device"/);
assert.match(html, /<details class="team-advanced">/, "the team-room invite tools are folded away on a Space channel");
const app = read("ui/app.js");
assert.match(app, /if \(joined && bound && person && !person\.roomPeer && person\.mode !== "sample"\) \{\n\s+await invoke\("desktop\.spaceJoinChannel"/);

// ---------- #12: Members "Mention in the composer" addresses the post like the @ menu ----------
const drawerHtml = membersDrawer({ data: { channel: { id: "ch", name: "general" }, fetchedAt: now, devices: [
  { deviceId: "pc", deviceName: "PC", platform: "win32", online: true, lastSeen: now, workspace: {},
    agents: [{ id: "cx", name: "PcCodex", provider: "Codex", status: "idle", inChannel: true }, { id: "z", name: "Out", provider: "Pi", status: "idle", inChannel: false }] }] },
  error: "", okAt: now }, { spaceId: "sp", channelId: "ch", channelName: "general" }, now, { sessions: space.sessions });
assert.match(drawerHtml, /data-act="members-mention" data-name="PcCodex" data-id="cx" data-in="true"/);
assert.match(drawerHtml, /data-name="Out" data-id="z" data-in="false"/);
assert.match(read("ui/members.js"), /mention\(t\.dataset\.name \|\| "", t\.dataset\.id \|\| "", onMention\)/);
assert.match(app, /installMembers\(\{[^}]*onMention: addressMention \}\)/);
assert.match(app, /onMention:addressMention,/, "one function addresses both");

// ---------- #9: Enter on a dropdown never submits its form ----------
assert.match(app, /if \(e\.key === "Enter" && e\.target\.tagName === "SELECT" && e\.target\.form\) \{\n\s+e\.preventDefault\(\);/);

// ---------- #2: setup ends by starting the agent and a test ping it answers ----------
const sp = { name: "Home" };
const shell = (check) => setupCheck({ settings: {} }, { check: { sessionId: "s", name: "MacClaude", channel: "general", ...check } }, sp, "");
html = shell({ phase: "wait" });
assert.match(html, /Is MacClaude answering\?/);
assert.match(html, /data-state="done"[^]*Start MacClaude[^]*data-state="done"[^]*Send a test ping in #general[^]*data-state="now"[^]*Wait for MacClaude to answer/);
assert.match(html, />Skip</);
html = shell({ phase: "answered", answer: "On it: test ping" });
assert.match(html, /MacClaude answered\. It is on call for @mentions\./);
assert.match(html, /data-act="so-check-done">Open #general</);
html = shell({ phase: "silent" });
assert.match(html, /MacClaude has not answered yet\./);
assert.match(html, /data-act="so-check-again"/);
assert.match(html, /data-act="session" data-id="s"/);
assert.match(shell({ phase: "failed", error: "Could not launch the installed Codex CLI" }), /MacClaude could not start\.<\/b> Could not launch the installed Codex CLI/);
assert.match(shell({ phase: "manual" }), /press Run in Century/);
assert.match(setupCheck({ settings: { language: "th" } }, { check: { phase: "answered", name: "A", channel: "general" } }, sp, ""), /A ตอบแล้ว/);
assert.doesNotMatch(shell({ phase: "silent", name: "<b>x</b>" }), /<b>x<\/b>/, "names are escaped");
assert.match(app, /runSetupCheck\(d\)\.catch\(showError\)/);
assert.match(app, /invoke\("message\.post", \{ taskId: c\.taskId, recipientId: agent\.id, kind: "question"/);

console.log("PASS blind user 1: one status, reasons, start buttons, Space Add, Members mention, Enter on dropdowns, setup test ping");
