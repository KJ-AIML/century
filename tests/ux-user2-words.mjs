// Blind usability test 2 (docs/team/2026-12-11-blind-user2-report.md, items 11, 15, 17, goal 4):
// a Space chat channel is a "channel" in the UI, never a "card", "task" or "team room", and Thai
// mode has no English left in the top bar, the right panel and relative times.
import assert from "node:assert/strict";
import { drawer, threadRows } from "../ui/views.js";
import { dialogContent } from "../ui/dialogs.js";
import { artifactsPanel, stepsCapsule } from "../ui/workbench.js";
import { setChatLang, channelTopic } from "../ui/chat-th.js";
import { ago } from "../ui/visuals.js";
import { needsChip, searchLabel } from "../ui/shell.js";
import { quotaStrip } from "../ui/insights.js";
import { relayState } from "../ui/sidebar.js";
import { spaceBoard } from "../ui/board.js";
import { spaceTools } from "../ui/space-admin.js";
import { slashCommands } from "../ui/composer-shortcuts.js";

const now = Date.now();
const sessions = [
  { id: "c", workspaceId: "w", provider: "Codex", name: "WinBot", status: "ready", mode: "managed", runId: "r1",
    roomPeer: { device: "PC", platform: "win32", lastSeen: now } },
  { id: "m", workspaceId: "w", provider: "Claude", name: "Claude-SD", status: "connected", mode: "linked", runner: "in_app" },
];
const card = { id: "t", workspaceId: "w", title: "Fix the path bug", goal: "", stage: "open" };
const channel = { id: "g", workspaceId: "w", title: "#general · Home", goal: "", stage: "open" };
const thread = [
  { id: "q", taskId: "g", author: "You", sessionId: null, kind: "question", body: "@WinBot which OS?", createdAt: now - 60000, deliveredCount: 1 },
  { id: "r", taskId: "g", author: "WinBot", sessionId: "c", replyTo: "q", kind: "reply", body: "Windows 11", createdAt: now - 30000 },
  { id: "n", taskId: "g", author: "You", sessionId: null, kind: "note", body: "See docs/SETUP.md", createdAt: now - 20000 },
];
const space = { space: { id: "sp", name: "Home", pinnedBrief: "" },
  channels: [{ id: "ch", name: "general", kind: "chat", topic: "Main team conversation, announcements & coordination" }] };
const base = (extra = {}) => ({
  workspaceId: "w", taskId: "g", threadFor: "g", thread, settings: {}, spaceDetail: space, inspectorTab: "details",
  toolsFor: "g", cardTools: { steps: [], files: [{ path: "docs/SETUP.md", kind: "markdown", exists: true }] },
  data: {
    workspaces: [{ id: "w", name: "Home", path: "/tmp/home-ws" }], sessions, tasks: [card, channel], requests: [], inputs: [],
    projectStages: ["open", "in_progress", "review", "done"].map((stage, position) => ({ workspaceId: "w", stage, label: stage, position })),
    participants: [{ taskId: "g", sessionId: "c" }, { taskId: "g", sessionId: "m" }, { taskId: "t", sessionId: "c" }],
    localSpaces: { channels: [{ spaceId: "sp", channelId: "ch", localTaskId: "g", kind: "chat" }] },
    messages: [], terminalTasks: ["session:m"], teamLinks: [], teamRelay: {},
  },
  ...extra,
});

// What a person reads or hears: text between tags plus aria-label / title / placeholder values.
// The Back-to-board button ("Task board") names the board, not this place, so it is left out.
const words = (html) => {
  const attrs = [...html.matchAll(/(?:aria-label|title|placeholder)="([^"]*)"/g)].map((m) => m[1]);
  const text = html.replace(/<[^>]*>/g, " ");
  return (attrs.join(" \n ") + " \n " + text).replace(/task[- ]board/gi, "").replace(/\s+/g, " ");
};
const CARDY = /\b(cards?|tasks?|team room)\b/i;
const noCardWords = (html, what) => {
  const found = words(html).match(new RegExp(".{0,40}" + CARDY.source + ".{0,40}", "i"));
  assert.ok(!found, what + " says card/task/team room: \"" + (found && found[0]) + "\"");
};

// ---------- (1) A Space channel says "channel" ----------
setChatLang({ settings: {} });
for (const tab of ["evidence", "steps", "people", "details"]) noCardWords(drawer(base({ inspectorTab: tab }), channel), "channel view, " + tab + " tab");
let html = drawer(base(), channel);
assert.match(html, /<label class="sr-only" for="message">Post to #general · Home<\/label>/, "the composer is named after the channel");
assert.match(html, /data-act="desk-tab" data-id="details"[^>]*>Channel</);
assert.match(html, /Open this channel(&#39;|')s terminal/);
assert.doesNotMatch(html, /Task stage|Provider turns|Linked · read-only/);
assert.match(html, /data-act="session"[^>]* title="[^"]*Other device[^"]*"/, "a remote agent says where it is in plain words");
assert.match(html, /data-act="session"[^>]* title="[^"]*Answers @mentions[^"]*"/, "On call / Auto read as what they do");
noCardWords(threadRows(base(), channel), "channel thread");
assert.doesNotMatch(threadRows(base(), channel), /Provider turns/);
assert.match(threadRows(base(), channel), /Sent to agent · 1 delivered/);
noCardWords(artifactsPanel(base()), "Files panel in a channel");
assert.match(artifactsPanel(base()), /Files in this channel/);
noCardWords(stepsCapsule(base()), "steps capsule in a channel");
html = dialogContent({ ...base(), view: "desk", dialog: { type: "members", id: "g" } });
noCardWords(html, "channel members dialog");
assert.match(html, /Channel members/);
noCardWords(slashCommands.filter((c) => ["steps", "files", "terminal"].includes(c.name)).map((c) => c.label).join(" "), "/ commands");

// A Local board card keeps its card words.
html = drawer(base({ taskId: "t", threadFor: "t", thread: [], toolsFor: "t" }), card);
assert.match(html, /data-act="desk-tab" data-id="details"[^>]*>Card</);
assert.match(html, /Task stage/);
assert.match(html, /<label class="sr-only" for="message">Post to task Fix the path bug<\/label>/);
assert.match(artifactsPanel(base({ taskId: "t", toolsFor: "t" })), /Files on this card/);

// ---------- (2) Thai: top bar, right panel, relative times ----------
const th = { settings: { language: "th" } };
setChatLang(th);
assert.equal(ago(now - 4 * 60000), "4 นาทีที่แล้ว");
assert.equal(ago(now - 3 * 3600000), "3 ชม. ที่แล้ว");
assert.equal(ago(now - 1000), "เมื่อสักครู่");
assert.equal(searchLabel(th), "ค้นหาใน Century");
assert.equal(searchLabel({ settings: {} }), "Search Century");
html = needsChip({ ...th, data: { workspaces: [], sessions: [], tasks: [], requests: [], inputs: [] } });
assert.match(html, /<span class="chip-label">รอคุณอยู่<\/span>/);
assert.doesNotMatch(words(html), /Needs you|need you/);
html = quotaStrip({ ...th, data: { workspaces: [], sessions: [] }, localInsights: { tools: [], sessions: [], accounts: [], usage: [] } });
assert.match(html, /<span class="ix-trigger-label">โควตา<\/span>/);
assert.equal(relayState({ ...th, data: { teamRelay: { url: "https://r", hasSecret: true } }, spacesLoadedFor: "https://r" }).label, "เชื่อมต่อ Relay แล้ว");
html = artifactsPanel({ ...base(), ...th });
assert.match(html, /ไฟล์ในห้องนี้/);
assert.match(html, /<span>แสดง<\/span>/);
assert.match(html, /<option value="all">ไฟล์ทั้งหมด<\/option>/);
assert.doesNotMatch(html, /Files on this card|All files|>Show</);
html = drawer({ ...base({ inspectorTab: "evidence" }), ...th }, channel);
assert.match(html, /data-act="desk-tab" data-id="details"[^>]*>ห้อง</);
assert.match(html, /class="conv-topic" title="ห้องคุยหลักของทีม/, "the default channel topic is in Thai");
assert.equal(channelTopic("My own topic"), "My own topic", "a topic someone typed stays as typed");
html = spaceBoard({ ...th, boardLayout: "board" }, { space: { id: "sp1", name: "CJ" }, boardCards: [], devices: [] }, { id: "c-board", name: "task-board" });
assert.match(html, />รอทำ</);
assert.doesNotMatch(html, /Open · |In Progress · |Done · /, "one language per column label");
html = spaceTools({ ...th, data: { teamRelay: { hasSecret: true } } },
  { space: { id: "sp" }, secretKeys: [] });
assert.match(html, /เปลี่ยนในการตั้งค่า/);
assert.doesNotMatch(html, /เปลี่ยนใน Settings/);
setChatLang({ settings: {} });
assert.equal(ago(now - 4 * 60000), "4m ago", "English stays English");

console.log("PASS ux user 2: a channel is a channel; Thai top bar, right panel, relative times");
