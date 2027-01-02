// R4 conversation: one view for task cards and joined Space #channels (views.js drawer / threadRows).
import assert from "node:assert/strict";
import { messageSubmission } from "../ui/forms.js";
import { drawer, threadRows, draftKey } from "../ui/views.js";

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

{
  const source = {taskId:"t",id:"src",kind:"result",author:"Jackal",body:"ตรวจสอบ <ok>",createdAt:now};
  const note = {...source,id:"note",kind:"note",quoteOf:"src",body:"Comment"};
  const quoted = threadRows(base({thread:[source,note]}),card);
  assert.match(quoted, /data-act="quote-message"/);
  assert.match(quoted, /data-act="jump-question" data-id="src"/);
  assert.match(quoted, /<small>ตรวจสอบ &lt;ok&gt;<\/small>/);
  assert.match(threadRows(base({thread:[{...source,deleted:true},note]}),card), /Message unavailable/);
  assert.match(threadRows(base({thread:[note]}),card), /Try again/);
  assert.match(threadRows(base({thread:[{...note,quotePreview:source}]}),card), /jump-question/);
  assert.doesNotMatch(threadRows(base({thread:[{...note,quotePreview:{...source,taskId:"other"}}]}),card), /reply-quote|ตรวจสอบ/);
  const composer = drawer(base({thread:[source],replyTargets:new Map([["t",{id:"src",quoting:true,request:true}]])}),card);
  assert.match(composer,/Comment only/);
  assert.match(composer,/data-quote="yes"/);
  assert.notEqual(draftKey("t","src",true),draftKey("t","src"));
  const fields = new Map([["body","@Jackal"],["kind","question"],["recipientId","other"]]);
  assert.deepEqual(messageSubmission(fields,"t","",[],"src"),{taskId:"t",body:"@Jackal",kind:"note",quoteOf:"src"});
  assert.throws(()=>messageSubmission(fields,"t","src",[],"src"));
}

// Local card: header with stage ring + chip, escaped title and goal as topic, roster strip, Files tab, footer hint.
let html = drawer(base(), card);
assert.match(html, /<h2 id="desk-title" tabindex="-1" class="conv-title"><svg class="glyph sb-stage" data-tone="open"/);
assert.match(html, /<span>Fix &lt;caption&gt;<\/span><\/h2><span class="conv-stage" data-tone="open">open<\/span>/);
assert.match(html, /class="conv-topic" title="Buttons &amp; search"/);
assert.match(html, /<span class="conv-roster-label">On this card<\/span>/);
assert.match(html, /data-act="manage-members" data-id="t"/);
assert.match(html, /data-act="desk-tab" data-id="evidence"[^>]*>Files</);
assert.match(html, /<kbd class="k-mac">↵<\/kbd><kbd class="k-win">Enter<\/kbd> to post · <kbd class="k-mac">⇧↵<\/kbd><kbd class="k-win">Shift Enter<\/kbd> new line/);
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
assert.match(html, /class="desk-roster-bar conv-roster ar-strip" data-strip="row"[\s\S]*<span class="ar-name">In this channel<\/span>/);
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

// W3 perf: long conversations load their newest page; "Load earlier messages" sits above it.
{
  const { THREAD_PAGE, threadPage, windowFor } = await import("../ui/thread-window.js");
  const rows = Array.from({length: 450}, (_, i) => ({id: "p" + i, seq: i + 1}));
  assert.equal(THREAD_PAGE, 200);
  let page = threadPage(rows.slice(-201), 200);
  assert.equal(page.more, true);
  assert.deepEqual([page.thread.length, page.thread[0].id, page.thread.at(-1).id], [200, "p250", "p449"]);
  page = threadPage(rows.slice(0, 120), 200);
  assert.deepEqual([page.more, page.thread.length], [false, 120], "a short thread is shown whole");
  page = threadPage(rows, 200);
  assert.equal(page.thread[0].id, "p250", "an older backend that ignores limit still shows one page");
  assert.equal(windowFor(rows, "p449", 200), 200, "a recent post is already in the window");
  assert.equal(windowFor(rows, "p100", 200), 400, "an old post widens the window by whole pages");
  assert.ok(threadPage(rows, windowFor(rows, "p100", 200)).thread.some((m) => m.id === "p100"));
  assert.equal(windowFor(rows, "nope", 200), 200);
  const one = [{id: "m1", seq: 1, taskId: "t", author: "You", sessionId: null, kind: "note", body: "Hello", createdAt: now}];
  const more = threadRows(base({thread: one, threadMore: true}), card);
  assert.match(more, /^<div class="thread-earlier"><button type="button" class="button compact" data-act="thread-earlier"/);
  assert.doesNotMatch(threadRows(base({thread: one}), card), /thread-earlier/);
}
console.log("thread window: ok");

// Chat attachments (ui/chat-images.js) render under the text, and under an agent's request card.
{
  const shot = {id: "img1", kind: "image", name: "rail <1040>.png", mime: "image/png", size: 2048, w: 800, h: 500};
  const pdf = {id: "f1", kind: "file", name: "report.pdf", mime: "application/pdf", size: 4096};
  const ask = 'Allow running tests?\ncentury-request:' + JSON.stringify({v: 1, id: "rq-1", agent: "Molt", kind: "choice", title: "Allow running tests?", detail: "", options: [{id: "0", label: "Yes"}, {id: "1", label: "No"}], questions: [], text: false});
  const rows = threadRows(base({thread: [
    {id: "p1", taskId: "t", author: "You", sessionId: null, kind: "note", body: "", createdAt: at, attachments: [shot, pdf]},
    {id: "p2", taskId: "t", author: "Molt", sessionId: "m", kind: "question", body: ask, createdAt: at + 1000, attachments: [shot]},
  ]}), card);
  const p1 = rows.slice(rows.indexOf('data-message="p1"'), rows.indexOf('data-message="p2"'));
  assert.match(p1, /class="ci-grid" data-layout="one"/, "an image-only post shows its image");
  assert.match(p1, /alt="rail &lt;1040&gt;.png"/);
  assert.match(p1, /data-act="ci-file-open" data-task="t" data-id="f1"/);
  const p2 = rows.slice(rows.indexOf('data-message="p2"'));
  assert.match(p2, /class="rq-head"/, "p2 renders as a request card");
  assert.match(p2, /data-act="ci-view" data-task="t" data-message="p2"/, "a request card keeps its attachments");
}
