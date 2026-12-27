// Suggested cards (century-board cards-propose): one list under the agent's post, in Needs you and
// above the board; ticks and titles are one draft; nothing an agent wrote is markup; agents have
// no command that accepts a list.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { collaborationBoard } from "../ui/board.js";
import { setChatLang } from "../ui/chat-th.js";
import { attentionItems } from "../ui/portfolio.js";
import { cleanSpec, isAskReply, openRequests, requestCard, requestFromPost, threadOutcomes, waitingAgents } from "../ui/requests.js";
import { cardDrafts, cardPicks, cardsStrip, cleanCards, mergeAdded, suggestedCards } from "../ui/suggested-cards.js";
import { threadRows } from "../ui/views.js";

const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");
const now = Date.now();
setChatLang({ settings: { language: "en" } });

const spec = {
  kind: "choice", title: "Loki suggests 3 cards", detail: "1. One\n2. <img src=x onerror=alert(1)>\n3. Members drawer",
  options: [{ id: "reject", label: "Do not use these cards" }], questions: [], text: false,
  cards: [
    { title: "One", goal: "Why", assignee: "", assigneeId: "" },
    { title: "<img src=x onerror=alert(1)>", goal: "\"><script>x</script>", assignee: "Molt", assigneeId: "molt" },
    { title: "Members drawer", goal: "", similar: "Members <b>drawer</b>" },
  ],
};
const request = `Loki suggests 3 cards\ncentury-request: ${JSON.stringify({ v: 1, id: "p1", agent: "Loki", ...spec })}`;
const post = { id: "m1", seq: 1, taskId: "t", author: "Loki", sessionId: "loki", kind: "note", createdAt: now, body: request };
const row = { id: "p1", sessionId: "loki", runId: "r", taskId: "t", messageId: "m1", source: "cards", spec, status: "pending", agent: "Loki", workspaceId: "w", createdAt: now };
const make = (over = {}) => ({
  workspaceId: "w", taskId: "t", threadFor: "t", thread: [post], settings: { userName: "KJ" },
  data: {
    workspaces: [{ id: "w", name: "ws", path: "/tmp/ws" }],
    sessions: [
      { id: "loki", workspaceId: "w", provider: "Claude", name: "Loki", status: "connected", mode: "linked", runId: "r" },
      { id: "molt", workspaceId: "w", provider: "Codex", name: "Molt", status: "connected", mode: "linked", runId: "r2" },
      { id: "other", workspaceId: "w2", provider: "Codex", name: "Elsewhere", status: "connected", mode: "linked", runId: "r3" },
    ],
    tasks: [{ id: "t", workspaceId: "w", title: "Plan", goal: "", stage: "open" }], requests: [], inputs: [], prompts: [row],
    projectStages: [{ workspaceId: "w", stage: "open", label: "Open", position: 0 }],
    participants: [{ taskId: "t", sessionId: "loki" }], localSpaces: { channels: [] }, messages: [], ...over,
  },
});
const reqOf = (s, thread = s.thread) => requestFromPost(s, thread[0], threadOutcomes(thread));
const ticked = (html) => [...html.matchAll(/data-cards-tick[^>]*?( checked)?>/g)].map((m) => Boolean(m[1]));

// The spec: a choice with `cards` becomes its own kind; anything else stays what it was.
assert.equal(cleanSpec(spec).kind, "cards");
assert.equal(cleanSpec({ ...spec, cards: undefined }).kind, "choice");
assert.deepEqual(cleanCards({ kind: "choice", cards: Array(13).fill({ title: "x" }) }), [], "more than 12 is not a list");
assert.deepEqual(cleanCards({ kind: "choice", cards: [{ title: " " }] }), []);
assert.equal(cleanCards({ kind: "choice", cards: [{ title: "x".repeat(900) }] })[0].title.length, 200);
assert.equal(cleanCards({ kind: "choice", cards: [{ title: "x", assigneeId: "a\"b" }] })[0].assigneeId, "");

// Under the post: ticked by default, the similar one is not and names the card, all escaped.
const s = make();
let html = threadRows(s, s.data.tasks[0]);
assert.match(html, /data-cards="p1" data-place="chat" data-state="pending"/);
assert.deepEqual(ticked(html), [true, true, false]);
assert.match(html, /Add 2 cards/);
assert.match(html, /Do not use/);
assert.match(html, /Close to “Members &lt;b&gt;drawer&lt;\/b&gt;”/);
assert.ok(!/<img src=x|<script>|<b>drawer/.test(html), "titles and goals are text");
assert.ok(!html.includes("century-request:"));
assert.ok(!html.includes("Elsewhere"), "only this project's agents are offered");

// The same list, and the same draft, in Needs you and on the board.
cardDrafts.set("p1", { on: { 0: false }, title: { 1: "Renamed" }, who: { 1: { id: "loki", name: "Loki" } }, editing: null });
const open = openRequests(s.data);
const everywhere = [threadRows(s, s.data.tasks[0]), requestCard(open[0], { compact: true }), cardsStrip(open, s.data, { project: "w" }), collaborationBoard(s, { project: s.data.workspaces[0], cards: s.data.tasks, workflow: s.data.projectStages, groups: new Map() })];
for (const copy of everywhere) {
  assert.deepEqual(ticked(copy), [false, true, false]);
  assert.match(copy, /Add 1 card</);
  assert.match(copy, />Renamed</);
}
assert.deepEqual(cardPicks(open[0]), [{ i: 1, title: "Renamed", assignee: "Loki", assigneeId: "loki" }]);
cardDrafts.clear();
assert.equal(attentionItems(s.data).owner.filter((x) => JSON.stringify(x).includes("p1")).length, 1);
assert.equal(waitingAgents(s.data).size, 0, "a list does not mark the agent as stopped");

// A project's board shows its own lists; a Space board shows only that Space's.
assert.equal(cardsStrip(open, s.data, { project: "w2" }), "");
const inSpace = make({ localSpaces: { channels: [{ localTaskId: "t", spaceId: "sp" }] } });
const spaceOpen = openRequests(inSpace.data);
assert.equal(cardsStrip(spaceOpen, inSpace.data, { project: "w" }), "");
assert.match(cardsStrip(spaceOpen, inSpace.data, { space: "sp" }), /Loki suggests 3 cards/);
assert.equal(cardsStrip(spaceOpen, inSpace.data, { space: "sp2" }), "");

// Answered: what was added, and what was left can still be ticked (nothing is ticked for you).
const added = [{ i: 0, id: "c1", title: "One", assignee: "" }];
const done = make({ prompts: [{ ...row, status: "answered", answer: { choice: "add", added }, answeredAt: now }], tasks: [{ id: "t", workspaceId: "w", title: "Plan", stage: "open" }, { id: "c1", workspaceId: "w", title: "One", stage: "open" }] });
let r = reqOf(done);
html = suggestedCards(r);
assert.match(html, /Added 1 of 3 cards/);
assert.match(html, /data-act="task" data-id="c1"/);
assert.deepEqual(ticked(html), [false, false]);
assert.match(html, /data-act="cards-add" disabled>Add to board/);
assert.ok(!html.includes('data-act="cards-dismiss"'));
cardDrafts.set("p1", { on: { 2: true }, title: {}, who: {}, editing: null });
assert.match(suggestedCards(r), /data-act="cards-add">Add 1 card</);
assert.deepEqual(cardPicks(r).map((p) => p.i), [2]);
cardDrafts.clear();

// Turned down: still there, still possible to add.
r = reqOf(make({ prompts: [{ ...row, status: "answered", answer: { choice: "reject" }, answeredAt: now }] }));
assert.match(suggestedCards(r), /Not used/);
assert.equal(ticked(suggestedCards(r)).length, 3);

// Another computer: the choice is sent, then the agent's device reports what it added.
const away = make({ prompts: [] });
const answer = { id: "m2", seq: 2, taskId: "t", author: "You", sessionId: null, createdAt: now, body: `Add 1\ncentury-answer: ${JSON.stringify({ v: 1, id: "p1", choice: "add", picks: [{ i: 1, title: "B" }] })}` };
r = reqOf(away, [post, answer]);
assert.equal(r.status, "sent");
assert.deepEqual(cardPicks(r), [], "a sent card is not sent again");
const status = { id: "m3", seq: 3, taskId: "t", author: "Loki", sessionId: "loki", createdAt: now, body: `Added\ncentury-request-status: ${JSON.stringify({ v: 1, id: "p1", status: "answered", added: [{ i: 1, id: "c9", title: "B" }] })}` };
r = reqOf(away, [post, answer, status]);
assert.equal(r.status, "answered");
assert.deepEqual(r.added.map((a) => a.id), ["c9"]);
assert.deepEqual(mergeAdded([{ i: 0, id: "a" }], [{ i: 0, id: "b" }, { i: 99 }, { i: "1" }, null]).map((a) => a.id), ["a"]);

// The inbox message to the agent is folded into the list; a look-alike with more text is not.
const reply = { id: "m4", body: "The owner did not use your suggested cards.\n```century-cards\n{\"id\":\"p1\"}\n```" };
assert.equal(isAskReply(reply), true);
assert.equal(isAskReply({ ...reply, body: reply.body + "\nmore" }), false);
assert.equal(isAskReply({ ...reply, sessionId: "loki" }), false);

// Thai.
setChatLang({ settings: { language: "th" } });
html = suggestedCards(reqOf(s)) + cardsStrip(openRequests(s.data), s.data, { project: "w" });
for (const word of ["เสนอการ์ด 3 ใบ", "รอคุณเลือก", "เพิ่ม 2 ใบ", "ไม่ใช้", "ยังไม่มีคนทำ", "ยังไม่ขึ้นบอร์ดจนกว่าคุณจะเลือก"]) assert.ok(html.includes(word), word);
assert.ok(!/Waiting for you|No one yet|Do not use/.test(html));
setChatLang({ settings: { language: "en" } });

// The CLI proposes; nothing in it (or in the bridge) accepts.
const cli = read("src-tauri/src/bin/century-board.rs");
assert.match(cli, /cards-propose TASK_ID/);
for (const file of [cli, read("tools/team-bridge.cjs")]) assert.ok(!/cardsAdd|cardsDismiss|cards\.(add|claim|sent|record)/.test(file));
assert.match(read("src-tauri/src/controller/board.rs"), /cards-propose/);
assert.match(read("ui/index.html"), /suggested-cards\.css/);
console.log("suggested-cards: ok");
