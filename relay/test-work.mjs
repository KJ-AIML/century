// Unit tests for the W3 work rules (no workerd needed). Run: node test-work.mjs
import assert from "node:assert/strict";
import { nextAssigneeId, doneIssueOf, DONE_ISSUE } from "./src/work.ts";

// ---------- assignee ids: agent session id or person device id, name fallback ----------
const agent = "6f1c2a9e-1111-4c4c-9a9a-000000000001";
assert.equal(nextAssigneeId({ assigneeId: agent }, "Claude-B", null), agent, "create with an id");
assert.equal(nextAssigneeId({}, "Claude-B", null), "", "create by name only (old desktop)");
assert.equal(nextAssigneeId({ assigneeId: agent }, "", null), "", "no name, no id");
assert.equal(nextAssigneeId({ assigneeId: "../x" }, "Claude-B", null), undefined, "invalid id");
assert.equal(nextAssigneeId({ assigneeId: 7 }, "Claude-B", null), undefined, "not a string");
assert.equal(nextAssigneeId({ assigneeId: 7 }, "", null), undefined, "not a string, even unassigning");
const stored = { assignee: "Claude-B", assigneeId: agent };
assert.equal(nextAssigneeId({}, "Claude-B", stored), agent, "an unrelated change keeps the id");
assert.equal(nextAssigneeId({ assignee: "KJ" }, "KJ", stored), "", "a new name without an id drops the old id");
assert.equal(nextAssigneeId({ assigneeId: "" }, "Claude-B", stored), "", "explicit clear");
assert.equal(nextAssigneeId({ assigneeId: "dev-2" }, "KJ", stored), "dev-2");

// ---------- Space setting: an issue whose card is done ----------
assert.deepEqual([...DONE_ISSUE], ["ask", "close"]);
assert.equal(doneIssueOf("close"), "close");
assert.equal(doneIssueOf("ask"), "ask");
assert.equal(doneIssueOf(undefined), "ask", "default: ask the owner");
assert.equal(doneIssueOf("delete"), "ask");

console.log("PASS work rules: assignee ids and the done-issue setting");
