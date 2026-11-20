import assert from "node:assert/strict";
import { overview, inbox, board, sessionsPage, rail } from "../ui/views.js";
import { signalFace, signalHistory, bucketMs } from "../ui/signals.js";

const state = {
  workspaceId: "one",
  data: {
    workspaces: [{id: "one", name: "App"}, {id: "two", name: "Other checkout"}],
    sessions: [
      {id: "a", workspaceId: "one", provider: "Claude", name: "Claude · UI", status: "waiting"},
      {id: "b", workspaceId: "one", provider: "Claude", name: "Claude · Data", status: "working"},
      {id: "c", workspaceId: "two", provider: "Other", name: "External", status: "waiting"},
    ],
    tasks: [{id: "task", workspaceId: "one", title: "Shared task", stage: "open"}],
    messages: [
      {taskId: "task", author: "Claude · UI", sessionId: "a", recipientId: "b", kind: "question", body: "Which file?", createdAt: 100},
      {taskId: "task", author: "Claude · Data", sessionId: "b", recipientId: "a", kind: "reference", body: "src/data.rs", createdAt: 110},
    ],
    requests: [
      {id: "sending", sessionId: "a", status: "sending", createdAt: 1},
      {id: "new", sessionId: "b", status: "pending", createdAt: 40},
      {id: "old", sessionId: "a", status: "pending", createdAt: 20, label: "<review>"},
      {id: "elsewhere", sessionId: "c", status: "pending", createdAt: 5},
    ],
  },
};
const view = overview(state);
assert.match(view, /data-request-id="old"/);
assert.match(view, /All 3 requests/);
assert.match(view, /&lt;review&gt;/);
assert.doesNotMatch(view, /data-id="elsewhere"/);
assert.match(inbox(state), /data-id="elsewhere"/);
assert.match(view, /Claude · Data.*?→.*?Claude · UI/);
assert.match(view, /data-label="WAIT"/);
assert.match(view, /data-label="RUN"/);
assert.doesNotMatch(view, /data-session="c"/);
assert.match(overview({...state, feedFilter: "questions"}), /Which file\?/);
assert.doesNotMatch(overview({...state, feedFilter: "questions"}), /src\/data\.rs/);
assert.match(board(state), /src\/data\.rs/);
assert.doesNotMatch(board(state), /Which file\?/);
const list = board({...state, boardLayout: "list"});
assert.match(list, /class="board-list-row" data-act="task" data-id="task"/);
assert.match(list, /Shared task/);
assert.match(list, /data-layout="list" aria-pressed="true"/);
assert.doesNotMatch(list, /class="kanban"/);
const localConsole = {...state, view:"sessions", sessionId:"a", data:{...state.data, messages:[
  ...state.data.messages,
  {taskId:"task", author:"Claude · UI", sessionId:"a", recipientId:null, body:"Unaddressed board note"},
  {taskId:"foreign-task", author:"External", sessionId:"c", recipientId:"a", body:"Foreign thread"},
]}};
const selected = sessionsPage(localConsole);
assert.match(selected, /src\/data\.rs/);
assert.match(selected, /Which file\?/);
assert.match(selected, /class="peer-post" data-act="task" data-id="task"/);
assert.doesNotMatch(selected, /Unaddressed board note|Foreign thread/);
assert.match(rail(localConsole).peers, /assets\/terminals\/claude.webp/);
assert.match(selected, /hero-terminal/);
state.data.requests = state.data.requests.filter(r => ["sending", "elsewhere"].includes(r.id));
assert.match(overview(state), /Awaiting confirmation/);
assert.doesNotMatch(overview(state), /data-beam=/);
state.data.requests = state.data.requests.filter(r => r.id === "elsewhere");
assert.match(overview(state), /queue-clear/);
assert.match(overview(state), /One request is waiting in another workspace/);
assert.doesNotMatch(overview(state), /attention-card/);
state.data.requests = [];
assert.match(overview(state), /All caught up/);
const base = 100 * bucketMs;
const local = [{id: "a", updatedAt: base + 32}, {id: "b"}];
const messages = [
  {sessionId: "a", recipientId: "b", createdAt: base + 7},
  {sessionId: "a", recipientId: "a", createdAt: base + 17},
  {sessionId: "a", createdAt: base - 12 * bucketMs},
  {sessionId: "a", createdAt: base + bucketMs},
];
const rows = [{sessionId: "a", bucketStart: base, count: 13}, {sessionId: "c", bucketStart: base, count: 40}];
const history = signalHistory(local, messages, [{sessionId:"a", createdAt:base - bucketMs}], false, base + 48, rows);
assert.equal(history.end - history.start, 12 * bucketMs);
assert.deepEqual(history.history.get("a"), [...Array(10).fill(0), 1, 16]);
assert.deepEqual(history.history.get("b"), [...Array(11).fill(0), 1]);
assert.equal(history.history.has("c"), false);
const later = base + 60 * bucketMs;
assert.equal(signalHistory(local, [], [], false, later).history.get("a").at(-1), 0);
assert.equal(signalHistory(local, [], [], true, later).history.get("a").at(-1), 1);
assert.deepEqual(signalFace("connected"), ["OPEN", "ice"]);
assert.deepEqual(signalFace("unknown"), ["LINK", "stone"]);
assert.deepEqual(signalFace("unreported"), ["LINK", "stone"]);
console.log("PASS request scope, conversation filtering, board layouts, real and sample signal counts");
