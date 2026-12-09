// R4 conversation: one view for task cards and joined Space #channels (views.js drawer / threadRows).
import assert from "node:assert/strict";
import { drawer, threadRows } from "../ui/views.js";

const now = Date.now();
const sessions = [
  {id: "c", workspaceId: "w", provider: "Codex", name: "Jackal", status: "idle", mode: "managed", runId: "r1"},
  {id: "m", workspaceId: "w", provider: "Claude", name: "Molt", status: "working", mode: "managed", runId: "r2",
    roomPeer: {device: "KJ-WIN", platform: "win32", lastSeen: now}},
];
const card = {id: "t", workspaceId: "w", title: "Fix <caption>", goal: "Buttons & search", stage: "open"};
const channel = {id: "g", workspaceId: "w", title: "#general", goal: "", stage: "in_progress"};
const base = (extra = {}) => ({
  workspaceId: "w", taskId: "t", threadFor: "t", thread: [], settings: {userName: "KJ Jang"},
  data: {
    workspaces: [{id: "w", name: "ws", path: "/tmp/ws"}], sessions, tasks: [card, channel], requests: [], inputs: [],
    projectStages: ["open", "in_progress", "review", "done"].map((stage, position) => ({workspaceId: "w", stage, label: stage, position})),
    participants: [{taskId: "t", sessionId: "c"}, {taskId: "t", sessionId: "m"}, {taskId: "g", sessionId: "c"}],
    localSpaces: {channels: [{spaceId: "sp", channelId: "ch", localTaskId: "g", kind: "chat"}]},
    messages: [],
  },
  ...extra,
});

// Local card: header with stage ring + chip, escaped title and goal as topic, roster strip, Files tab, footer hint.
let html = drawer(base(), card);
assert.match(html, /<h2 id="desk-title" tabindex="-1" class="conv-title"><svg class="glyph sb-stage" data-tone="open"/);
assert.match(html, /<span>Fix &lt;caption&gt;<\/span><\/h2><span class="conv-stage" data-tone="open">open<\/span>/);
assert.match(html, /class="conv-topic" title="Buttons &amp; search"/);
assert.match(html, /<span class="conv-roster-label">On this card<\/span>/);
assert.match(html, /data-act="manage-members" data-id="t"/);
assert.match(html, /data-act="desk-tab" data-id="evidence"[^>]*>Files</);
assert.match(html, /<kbd class="k-mac">⌘↵<\/kbd><kbd class="k-win">Ctrl Enter<\/kbd> to post/);
assert.match(html, /<div id="steps-capsule"><\/div>[\s\S]*<div id="composer-meter"><\/div>/);
assert.match(html, /class="composer-target sr-only"[^>]*><span>Posting to<\/span><strong>Fix &lt;caption&gt;<\/strong>/);
assert.match(html, /<option value="">Everyone<\/option>/);
assert.match(html, /class="conv-typing" role="status">[\s\S]*Molt is working…/, "A working participant shows the typing line");
assert.doesNotMatch(html, /class="conv-brief"/, "Local cards have no Space brief");
assert.match(html, /id="workflow-outline"/, "The workflow outline moved into the Card tab");

// Joined #channel: hash, channel name and topic, pinned Space brief (escaped) that can be hidden and shown again.
const space = {space: {id: "sp", name: "Century Jang", pinnedBrief: "Read <rules>/AGENTS.md first."},
  channels: [{id: "ch", name: "general", kind: "chat", topic: "Team coordination"}]};
html = drawer(base({taskId: "g", threadFor: "g", spaceDetail: space}), channel);
assert.match(html, /data-place="space"/);
assert.match(html, /class="conv-title"><svg[^>]*>[\s\S]*?<\/svg><span>general<\/span><\/h2>/);
assert.doesNotMatch(html, /class="conv-stage"/);
assert.match(html, /class="conv-topic" title="Team coordination"/);
assert.match(html, /<strong>Space brief<\/strong> · Read &lt;rules&gt;\/AGENTS.md first\./);
assert.match(html, /data-act="conv-brief" data-id="g"/);
assert.match(html, /<span class="conv-roster-label">In this channel<\/span>/);
html = drawer(base({taskId: "g", threadFor: "g", spaceDetail: space, briefHidden: new Set(["g"])}), channel);
assert.doesNotMatch(html, /class="conv-brief"/);
assert.match(html, /data-act="conv-brief" data-id="g" title="Show the pinned brief"/);

// Message rows: outcome badge with glyph, device, reply-to line above the name, file chips, waiting on you.
const at = now - 120000;
const thread = [
  {id: "q", taskId: "t", author: "You", sessionId: null, kind: "question", body: "@Molt check <win>?", createdAt: at - 60000},
  {id: "r", taskId: "t", author: "Molt", sessionId: "m", replyTo: "q", kind: "result", body: "Notes in docs/qa/rail.md and `ui/styles.css`.", createdAt: at},
  {id: "a", taskId: "t", author: "Jackal", sessionId: "c", kind: "question", body: "@You ship it?", createdAt: at, inputId: "i", inputTarget: "you", inputAnswerId: null},
];
html = threadRows(base({thread}), card);
assert.match(html, /<span class="human-initial chat-avatar" aria-hidden="true">KJ<\/span>/, "Your posts use your initials");
assert.match(html, /check &lt;win&gt;\?/);
assert.match(html, /<span class="outcome" data-outcome="result"><svg[\s\S]*?<\/svg>Result<\/span>/);
assert.match(html, /<span class="chat-device" title="KJ-WIN · Windows">KJ-WIN<\/span>/);
const row = html.slice(html.indexOf('data-message="r"'));
assert.ok(row.indexOf('class="reply-quote"') > 0 && row.indexOf('class="reply-quote"') < row.indexOf("<strong>Molt</strong>"), "The reply-to line sits above the name");
assert.match(html, /data-act="open-post-files" data-id="r" title="Show docs\/qa\/rail.md in Files"/);
assert.match(html, /<span>ui\/styles.css<\/span>/);
assert.match(html, /data-message="a"[^>]*/);
assert.match(html, /data-mentions-me="true" data-waiting="true" data-message="a"/);
assert.match(html, /<span class="conv-waiting">Waiting on you · 2m ago<\/span>/);
html = threadRows(base({thread: [{...thread[2], inputAnswerId: "x"}]}), card);
assert.doesNotMatch(html, /data-waiting|Waiting on you/, "An answered question no longer waits on you");
console.log("conversation ok");
