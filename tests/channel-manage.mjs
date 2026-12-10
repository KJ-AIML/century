// W2 channel management (ui/channels.js) and its hooks in views.js (conversation) and
// spaces.js (sidebar, dialogs). Pure functions and rendered markup, no DOM.
import assert from "node:assert/strict";
import {
  channelSlug, channelNameError, isChannelMuted, toggleMuted, readMuted, moveChannel, sortedChannelIds,
  messageLink, parseMessageLink, linkifyMessageLinks, overlay, isOwnPost, channelContext, messageTools, pinnedBar,
  headButton, channelDialog, NAME_MAX,
} from "../ui/channels.js";
import { drawer, threadRows } from "../ui/views.js";
import { renderSpaceSidebar, renderSpaceDialog } from "../ui/spaces.js";

// ---------- names: the vectors of relay/test-channels.mjs and space_channels.rs ----------
for (const [raw, want] of [
  ["dev", "dev"], ["Backend API", "backend-api"], ["  Release / QA!! ", "release-qa"], ["design_qa", "design_qa"],
  ["--x--", "x"], ["ทีม ออกแบบ", "ทีม-ออกแบบ"], ["ทดสอบ-Windows", "ทดสอบ-windows"], ["แจ้งเตือน ๒๕๖๙", "แจ้งเตือน-๒๕๖๙"],
  ["build ✅ status", "build-status"], ["฿ price", "price"], ["!!!", ""], ["---", ""], ["", ""],
]) assert.equal(channelSlug(raw), want, `channelSlug(${JSON.stringify(raw)})`);
assert.equal(channelSlug("a".repeat(60)), "a".repeat(NAME_MAX));
assert.equal(channelSlug("a".repeat(47) + " b"), "a".repeat(47));
assert.equal(channelNameError("ทีม"), "");
assert.match(channelNameError(""), /required/);
assert.match(channelNameError("!!!"), /letters or digits/);
assert.match(channelNameError("!!!", true), /ตัวอักษร/);

// ---------- mute is local (a Storage stand-in) ----------
const mem = new Map();
const storage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)) };
assert.equal(toggleMuted("sp1", "c-dev", storage), true);
assert.equal(isChannelMuted("sp1", "c-dev", readMuted(storage)), true);
assert.equal(isChannelMuted("sp1", "c-general", readMuted(storage)), false);
assert.equal(toggleMuted("sp1", "c-dev", storage), false);
assert.deepEqual(readMuted(storage), {});
assert.deepEqual(readMuted({ getItem: () => "{oops" }), {}, "a broken value reads as nothing muted");

// ---------- order: moves stay inside the sidebar group, archived rows are skipped ----------
const chans = [
  { id: "g", name: "general", kind: "chat" }, { id: "d", name: "dev", kind: "chat" },
  { id: "b", name: "task-board", kind: "board" }, { id: "old", name: "old", kind: "chat", archived: true },
  { id: "a", name: "api", kind: "chat" }, { id: "r", name: "share", kind: "resources" },
];
assert.deepEqual(moveChannel(chans, "d", -1), ["d", "g", "b", "old", "a", "r"]);
assert.deepEqual(moveChannel(chans, "a", -1), ["g", "a", "b", "old", "d", "r"], "skips the archived row");
assert.equal(moveChannel(chans, "g", -1), null, "top edge");
assert.equal(moveChannel(chans, "b", 1), null, "board has no work neighbour below");
assert.equal(moveChannel(chans, "old", 1), null, "archived rows do not move");
assert.deepEqual(sortedChannelIds(chans), ["a", "d", "b", "g", "old", "r"]);

// ---------- links ----------
const link = messageLink("sp1", "c-general", "m1");
assert.equal(link, "century://space/sp1/channel/c-general/message/m1");
assert.deepEqual(parseMessageLink("see " + link + " please"), { spaceId: "sp1", channelId: "c-general", messageId: "m1" });
assert.equal(parseMessageLink("century://space/a/b"), null);
const linked = linkifyMessageLinks(`<p>see ${link}</p><code>${link}</code>`);
assert.match(linked, /data-act="chan-jump" data-link="century:\/\/space\/sp1\/channel\/c-general\/message\/m1"/);
assert.equal((linked.match(/chan-jump/g) || []).length, 1, "code spans stay text");
assert.equal(linkifyMessageLinks("<p>x</p>"), "<p>x</p>");

// ---------- overlay: edits, tombstones, pins ----------
const thread = [
  { id: "m1", author: "You", sessionId: null, kind: "note", body: "Deploy at 5pm", createdAt: 1 },
  { id: "m2", author: "Molt", sessionId: "s2", kind: "note", body: "ok", createdAt: 2 },
  { id: "m3", author: "You · KJ-WIN", sessionId: null, kind: "note", body: "from Windows", createdAt: 3 },
];
const rows = new Map([
  ["m1", { messageId: "m1", body: "Deploy at 6pm", editedAt: 5, deletedAt: null, pinnedAt: 7, pinnedBy: "KJ", pinAuthor: "You · KJ-MBP", pinExcerpt: "Deploy at 6pm" }],
  ["m2", { messageId: "m2", body: null, editedAt: null, deletedAt: 9, pinnedAt: null }],
]);
const over = overlay(thread, rows);
assert.equal(over[0].body, "Deploy at 6pm");
assert.equal(over[0].edited, true);
assert.equal(over[0].pinned, true);
assert.equal(over[1].deleted, true);
assert.equal(over[1].body, "");
assert.equal(over[2], thread[2], "untouched rows are the same objects");
assert.equal(overlay(thread, new Map()), thread);
assert.equal(isOwnPost(thread[0]), true);
assert.equal(isOwnPost(thread[1]), false, "agent post");
assert.equal(isOwnPost(thread[2]), false, "another device's post");

// ---------- rendered: conversation with a channel-managing relay ----------
const detail = (extra = {}) => ({
  space: { id: "sp1", name: "Century Jang", pinnedBrief: "Read rules first." },
  channels: [
    { id: "c-general", name: "general", kind: "chat", topic: "Team" },
    { id: "c-dev", name: "dev", kind: "chat", topic: "" },
    { id: "c-old", name: "old-<b>x</b>", kind: "chat", topic: "", archived: true },
    { id: "c-board", name: "task-board", kind: "board", topic: "" },
  ],
  localChannels: [{ spaceId: "sp1", channelId: "c-general", localTaskId: "t1", roomId: "r", kind: "chat" }],
  devices: [], issues: [], boardCards: [], files: [],
  ...extra,
});
const state = (d, settings = {}) => ({
  view: "desk", taskId: "t1", threadFor: "t1", thread, settings, activeSpaceId: "sp1", activeSpaceChannelId: "c-general",
  spaceDetail: d,
  chan: { meta: { "sp1:c-general": { rows, rev: 9 } }, muted: { "sp1:c-dev": true } },
  data: {
    tasks: [{ id: "t1", workspaceId: "ws1", title: "#general · Century Jang", stage: "todo" }], sessions: [{ id: "s2", workspaceId: "ws1", name: "Molt", provider: "Claude" }],
    workspaces: [{ id: "ws1", name: "ws", path: "/x" }], participants: [], projectStages: [], requests: [], inputs: [],
    localSpaces: { channels: [{ spaceId: "sp1", channelId: "c-general", localTaskId: "t1", roomId: "r", kind: "chat" }] },
  },
  members: { open: {} }, briefHidden: new Set(),
});
const s = state(detail({ channelManage: 1 }));
const t = s.data.tasks[0];
assert.equal(channelContext(s).supported, true);
const html = threadRows(s, t);
assert.match(html, /Deploy at 6pm/);
assert.doesNotMatch(html, /Deploy at 5pm/);
assert.match(html, /class="chan-edited"[^>]*>edited</);
assert.match(html, /This message was deleted\./);
assert.match(html, /Pinned by KJ/);
assert.match(html, /data-act="chan-msg-edit" data-id="m1"/, "own post can be edited");
assert.match(html, /data-act="chan-msg-delete" data-id="m1"/);
assert.doesNotMatch(html, /data-act="chan-msg-edit" data-id="m3"/, "another device's post cannot");
assert.doesNotMatch(html, /data-act="chan-msg-(link|pin)" data-id="m2"/, "a tombstone has no tools");
assert.match(html, /data-act="chan-msg-pin" data-id="m1"[^>]*data-pinned="true"/);
assert.match(html, /data-act="chan-msg-link" data-id="m3"/);
const desk = drawer(s, t);
assert.match(desk, /class="chan-pins"/);
assert.match(desk, /1 pinned/);
assert.match(desk, /data-act="chan-jump-msg" data-id="m1"/);
assert.match(desk, /data-act="chan-settings" data-id="c-general"/);
assert.doesNotMatch(desk, /data-archived="true"/);

// Thai strings
const sTh = state(detail({ channelManage: 1 }), { language: "th" });
assert.match(threadRows(sTh, t), /แก้ไขแล้ว/);
assert.match(threadRows(sTh, t), /ข้อความนี้ถูกลบแล้ว/);
assert.match(drawer(sTh, t), /ปักหมุด 1/);

// Archived channel: note with Unarchive, no pin / edit tools, composer hidden by data-archived.
const arch = state(detail({ channelManage: 1, channels: [{ id: "c-general", name: "general", kind: "chat", archived: true }, { id: "c-dev", name: "dev", kind: "chat" }] }));
const archDesk = drawer(arch, t);
assert.match(archDesk, /data-archived="true"/);
assert.match(archDesk, /data-act="chan-archive" data-id="c-general"[^>]*data-archived="false"/);
assert.doesNotMatch(threadRows(arch, t), /chan-msg-(pin|edit|delete)/);
assert.match(threadRows(arch, t), /chan-msg-link/, "links still work on an archived channel");

// ---------- an old relay (no channelManage): nothing new shows, the room text stays ----------
const old = state(detail());
assert.equal(channelContext(old).supported, false);
const oldHtml = threadRows(old, t);
assert.match(oldHtml, /Deploy at 5pm/);
assert.doesNotMatch(oldHtml, /chan-msg|chan-edited|deleted\./);
assert.equal(pinnedBar(old, t), "");
assert.equal(headButton(old, t), "");
assert.equal(messageTools(old, thread[0]), "");
assert.doesNotMatch(drawer(old, t), /chan-settings|chan-pins/);
assert.doesNotMatch(renderSpaceSidebar({ ...old, view: "space" }), /data-act="chan-manage"/);

// ---------- sidebar: archived group, muted mark, Manage channels ----------
const side = renderSpaceSidebar({ ...s, view: "space" });
assert.match(side, /data-act="chan-manage"/);
assert.match(side, /class="sb-section sb-archived"/);
const archivedPart = side.slice(side.indexOf("sb-archived"));
assert.match(archivedPart, /old-&lt;b&gt;x&lt;\/b&gt;/, "names are escaped");
assert.doesNotMatch(side.slice(0, side.indexOf("sb-archived")), /data-id="c-old"/, "archived rows only under Archived");
assert.match(side, /data-id="c-dev"[^>]*>.*chan-muted-mark/s);
assert.match(side, /space-ch-btn/, "Windows E2E selector kept");

// ---------- dialogs ----------
const head = (text) => `<h2>${text}</h2>`;
const dlg = (dialog, base = s) => renderSpaceDialog({ ...base, dialog });
const settings = dlg({ type: "space-ch-settings", spaceId: "sp1", channelId: "c-dev" });
assert.match(settings, /data-form="space-ch-settings"/);
assert.match(settings, /name="name"[^>]*value="dev"/);
assert.match(settings, /data-act="chan-mute"[^>]*aria-pressed="true"/, "muted on this device");
assert.match(settings, /data-act="chan-move" data-id="c-dev"[^>]*data-dir="-1"(?![^>]*disabled)/);
assert.match(settings, /data-act="chan-archive" data-id="c-dev"[^>]*data-archived="true"/);
assert.match(settings, /data-act="chan-delete"/);
assert.match(dlg({ type: "space-ch-settings", spaceId: "sp1", channelId: "c-dev" }, sTh), /ตั้งค่าห้อง/);
const del = dlg({ type: "space-ch-delete", spaceId: "sp1", channelId: "c-dev" });
assert.match(del, /data-expect="dev"/);
assert.match(del, /type="submit" class="button danger" disabled/);
assert.match(dlg({ type: "space-ch-manage", spaceId: "sp1" }), /data-act="chan-sort"/);
assert.match(dlg({ type: "space-ch-settings", spaceId: "sp1", channelId: "gone" }), /no longer in the Space/);
const edit = channelDialog({ ...s, dialog: { type: "space-msg-edit", spaceId: "sp1", channelId: "c-general", messageId: "m1", body: "a <b> & c" } }, head);
assert.match(edit, /<textarea name="body"[^>]*>a &lt;b&gt; &amp; c<\/textarea>/);
assert.match(channelDialog({ ...s, dialog: { type: "space-msg-delete", spaceId: "sp1", channelId: "c-general", messageId: "m1", excerpt: "x" } }, head), /class="button danger">Delete message/);

console.log("channel-manage: names (Thai), mute, order, links, overlay, conversation, old relay, sidebar, dialogs");
