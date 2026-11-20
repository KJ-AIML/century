import assert from "node:assert/strict";
import { overview, inbox, board } from "../ui/views.js";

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
assert.match(board(state), /src\/data\.rs/);
assert.doesNotMatch(board(state), /Which file\?/);
state.data.requests = state.data.requests.filter(r => ["sending", "elsewhere"].includes(r.id));
assert.match(overview(state), /Awaiting confirmation/);
assert.doesNotMatch(overview(state), /data-beam=/);
state.data.requests = state.data.requests.filter(r => r.id === "elsewhere");
assert.match(overview(state), /queue-clear/);
assert.match(overview(state), /One request is waiting in another workspace/);
assert.doesNotMatch(overview(state), /attention-card/);
state.data.requests = [];
assert.match(overview(state), /All caught up/);
console.log("PASS request order and scope, shared-provider names, and latest task replies");
