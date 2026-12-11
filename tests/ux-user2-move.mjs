// Blind user 2, item 1: "Move to channel…" on a message in a Space chat channel
// (ui/channels.js: hover tool, dialog, targets; the right-click menu mirrors the hover tools).
// Backend: desktop.spaceMessageMove -> store op space-message-move (src-tauri/src/store/space_move.rs).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { messageTools, moveTargets, channelDialog, threadReplies } from "../ui/channels.js";
import { threadRows } from "../ui/views.js";
import { renderSpaceDialog } from "../ui/spaces.js";

const thread = [
  { id: "m1", author: "You", sessionId: null, kind: "question", recipientId: "s2", body: "Is 0.2 <ready>?", createdAt: 1 },
  { id: "m2", author: "Molt", sessionId: "s2", kind: "reply", replyTo: "m1", body: "Tests are green.", createdAt: 2 },
  { id: "m3", author: "You · PC", sessionId: null, kind: "note", body: "from the PC", createdAt: 3 },
  { id: "m4", author: "Molt", sessionId: "s2", kind: "note", body: "agent note", createdAt: 4 },
  { id: "m5", author: "Molt", sessionId: "s2", kind: "reply", replyTo: "m1", body: "gone", createdAt: 5 },
];
const rows = new Map([["m5", { messageId: "m5", deletedAt: 9 }]]);
const detail = (extra = {}) => ({
  space: { id: "sp1", name: "Siam Team" },
  channels: [
    { id: "c-general", name: "general", kind: "chat" },
    { id: "c-rel", name: "releases", kind: "chat" },
    { id: "c-dev", name: "dev-<b>x</b>", kind: "chat" },
    { id: "c-old", name: "old", kind: "chat", archived: true },
    { id: "c-board", name: "task-board", kind: "board" },
  ],
  localChannels: [
    { spaceId: "sp1", channelId: "c-general", localTaskId: "t1", roomId: "r1", kind: "chat" },
    { spaceId: "sp1", channelId: "c-rel", localTaskId: "t2", roomId: "r2", kind: "chat" },
    { spaceId: "sp1", channelId: "c-old", localTaskId: "t3", roomId: "r3", kind: "chat" },
  ],
  channelManage: 1,
  ...extra,
});
const state = (d, settings = {}) => ({
  view: "desk", taskId: "t1", threadFor: "t1", thread, settings, activeSpaceId: "sp1", spaceDetail: d,
  chan: { meta: { "sp1:c-general": { rows, rev: 9 } }, muted: {} },
  data: {
    tasks: [{ id: "t1", workspaceId: "ws1", title: "#general · Siam Team", stage: "todo" }],
    sessions: [{ id: "s2", workspaceId: "ws1", name: "Molt", provider: "Claude" }],
    workspaces: [{ id: "ws1", name: "ws", path: "/x" }], participants: [], projectStages: [], requests: [], inputs: [],
    localSpaces: { channels: d.localChannels },
  },
  members: { open: {} }, briefHidden: new Set(),
});
const s = state(detail());
const t = s.data.tasks[0];

// ---------- hover tool: only on the author's own posts, not on archived channels ----------
const tools = (m, st = s) => messageTools(st, m);
assert.match(tools(thread[0]), /data-act="chan-msg-move" data-id="m1"/);
assert.match(tools(thread[0]), /aria-label="Move to channel…"/);
assert.doesNotMatch(tools(thread[2]), /chan-msg-move/, "another device's post");
assert.doesNotMatch(tools(thread[3]), /chan-msg-move/, "an agent's post");
const sTh = state(detail(), { language: "th" });
assert.match(tools(thread[0], sTh), /ย้ายไปห้องอื่น…/);
const arch = state(detail({ channels: [{ id: "c-general", name: "general", kind: "chat", archived: true }, { id: "c-rel", name: "releases", kind: "chat" }] }));
assert.doesNotMatch(tools(thread[0], arch), /chan-msg-move/, "archived: read only");
const alone = state(detail({ channels: [{ id: "c-general", name: "general", kind: "chat" }, { id: "c-board", name: "task-board", kind: "board" }] }));
assert.doesNotMatch(tools(thread[0], alone), /chan-msg-move/, "no other chat channel to move to");
assert.equal(messageTools(state(detail({ channelManage: 0 })), thread[0]), "", "an old relay shows nothing new");
// The rendered thread has it in the hover toolbar (.chat-tools), which the right-click menu mirrors.
const html = threadRows(s, t);
assert.match(html, /<div class="chat-tools"[^]*?data-act="chan-msg-move" data-id="m1"/);
const app = readFileSync(new URL("../ui/app.js", import.meta.url), "utf8");
assert.match(app, /"chan-msg-move": "arrow"/, "right-click menu item has its glyph");

// ---------- targets: other chat channels; not joined and archived are listed disabled ----------
const targets = moveTargets(s, "sp1", "c-general");
assert.deepEqual(targets.map((x) => [x.id, x.disabled]), [["c-rel", false], ["c-dev", true], ["c-old", true]]);
assert.match(targets.find((x) => x.id === "c-dev").why, /Join #dev-<b>x<\/b> on this device first/);
assert.match(targets.find((x) => x.id === "c-old").why, /Archived/);
assert.match(moveTargets(sTh, "sp1", "c-general").find((x) => x.id === "c-dev").why, /เข้าร่วม/);
assert.deepEqual(threadReplies(s, "m1").map((m) => m.id), ["m2"], "deleted replies are not counted");

// ---------- dialog ----------
const head = (text) => `<h2>${text}</h2>`;
const d = { type: "space-msg-move", spaceId: "sp1", channelId: "c-general", messageId: "m1", excerpt: "Is 0.2 <ready>?", replies: 1 };
const dlg = channelDialog({ ...s, dialog: d }, head);
assert.match(dlg, /data-dialog="space-msg-move"/);
assert.match(dlg, /<h2>Move thread to another channel<\/h2>/);
assert.match(dlg, /Is 0\.2 &lt;ready&gt;\?/, "excerpt escaped");
assert.match(dlg, /and 1 reply/);
assert.match(dlg, /<input type="radio" name="toChannelId" value="c-rel" checked/);
assert.match(dlg, /value="c-dev" disabled/);
assert.match(dlg, /dev-&lt;b&gt;x&lt;\/b&gt;/, "names escaped");
assert.match(dlg, /Join #dev-&lt;b&gt;x&lt;\/b&gt; on this device first/);
assert.match(dlg, /Moved from #general/);
assert.match(dlg, /data-act="close-modal"/);
assert.match(dlg, /<button type="submit" class="button primary">Move thread<\/button>/);
const dlgTh = channelDialog({ ...sTh, dialog: d }, head);
for (const th of ["ย้ายเธรดไปห้องอื่น", "ย้ายเธรด", "ยกเลิก", "ย้ายไปที่", "และคำตอบ 1 ข้อความ"]) assert.match(dlgTh, new RegExp(th));
// Through the Space dialog router too (the app paints Space dialogs with renderSpaceDialog).
assert.match(renderSpaceDialog({ ...s, dialog: d }), /data-dialog="space-msg-move"/);
// Nothing joined to move to: the submit button is disabled and the dialog says what to do.
const none = state(detail({ localChannels: [{ spaceId: "sp1", channelId: "c-general", localTaskId: "t1", roomId: "r1", kind: "chat" }] }));
const noneDlg = channelDialog({ ...none, dialog: d }, head);
assert.match(noneDlg, /type="submit" class="button primary" disabled/);
assert.match(noneDlg, /Join another channel on this device first/);

console.log("ux-user2-move: hover tool (own posts only), right-click glyph, targets (joined / not joined / archived), dialog EN + TH");
