// "@1" where you were named on a Local card (ui/named-marks.js): on the board card, its sidebar row
// and its project; it clears only when that post was on screen in a focused window.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { collaborationBoard } from "../ui/board.js";
import { setChatLang } from "../ui/chat-th.js";
import { createNamedMarks, namedChip, namedProject, namedRow, postInView } from "../ui/named-marks.js";
import { sideRow } from "../ui/sidebar.js";

setChatLang({ settings: { language: "en" } });
const s = {
  workspaceId: "w", view: "board",
  named: { a: { workspaceId: "w", mentions: 2, ids: ["m\"1", "m2"] }, b: { workspaceId: "w", mentions: 1, ids: ["m3"] }, c: { workspaceId: "x", mentions: 120, ids: [] } },
  data: { workspaces: [{ id: "w", name: "ws" }], tasks: [], sessions: [], messages: [], inputs: [], requests: [], participants: [], prompts: [] },
};

// The marks: count, words for screen readers, and the oldest post to open at.
assert.match(namedChip(s, "a"), /data-act="task" data-id="a" data-at="m&quot;1" title="2 mentions" aria-label="2 mentions">@2</);
assert.equal(namedChip(s, "none"), "");
assert.deepEqual(namedRow(s, "none"), {});
const row = sideRow({ act: "task", id: "b", label: "Card", badge: 3, ...namedRow(s, "b") });
assert.match(row, /data-at="m3"/);
assert.match(row, /<span class="sr-only"> · 1 mention<\/span>/);
assert.match(row, />3<\/span><span class="sb-badge nav-count is-named"[^>]*>@1</, "beside the Needs you count");
assert.match(namedProject(s, ["w"]).meta, /@3</);
assert.match(namedProject(s, ["x"]).meta, /@99\+</);
assert.deepEqual(namedProject(s, []), { meta: "", after: "" });
const cards = [{ id: "a", workspaceId: "w", title: "Card", goal: "", stage: "open" }, { id: "z", workspaceId: "w", title: "Quiet", goal: "", stage: "open" }];
const board = collaborationBoard(s, { project: s.data.workspaces[0], cards, workflow: [{ stage: "open", label: "Open", position: 0 }], groups: new Map() });
assert.equal(board.split('class="named-chip"').length - 1, 1);
setChatLang({ settings: { language: "th" } });
assert.match(namedChip(s, "a"), /กล่าวถึงคุณ 2/);
setChatLang({ settings: { language: "en" } });

// On screen: half of the post, or half the view when the post is taller than it.
const view = { top: 100, bottom: 500 };
assert.equal(postInView({ top: 450, bottom: 550 }, view), true);
assert.equal(postInView({ top: 460, bottom: 560 }, view), false);
assert.equal(postInView({ top: -900, bottom: 320 }, view), true);
assert.equal(postInView({ top: 480, bottom: 2000 }, view), false);
assert.equal(postInView({ top: 200, bottom: 200 }, view), false, "a hidden post has no height");

// Clearing.
const state = { view: "desk", taskId: "a", threadFor: "a", data: {} };
let focused = true, open = true, visible = [], answer = { a: { workspaceId: "w", mentions: 2, ids: ["m1", "m2"] } }, fail = false;
const calls = [];
const marks = createNamedMarks({
  state, doc: null, names: () => ["You"], focused: () => focused, sheetOpen: () => open, paint() {}, look: (ids) => ids.filter((id) => visible.includes(id)),
  invoke: async (op, p) => { calls.push([op, p]); if (op === "unread.named") return { tasks: structuredClone(answer) }; if (fail) throw new Error("no"); return { seen: 1 }; },
});
const reported = () => calls.filter(([op]) => op === "unread.namedSeen").map(([, p]) => p);
assert.equal(await marks.load(), true);
assert.equal(await marks.load(), false, "nothing changed");
assert.deepEqual(reported(), [], "opened, but the posts are not in view");
visible = ["m2"];
focused = false; assert.equal(marks.see(), false);
focused = true; open = false; assert.equal(marks.see(), false);
open = true; state.threadFor = "other"; assert.equal(marks.see(), false, "the conversation is still loading");
state.threadFor = "a"; state.view = "board"; assert.equal(marks.see(), false);
state.view = "desk"; assert.equal(marks.see(), true);
assert.deepEqual(reported(), [{ taskId: "a", messageIds: ["m2"] }]);
assert.deepEqual(state.named.a, { workspaceId: "w", mentions: 1, ids: ["m1"] }, "the older one stays marked");
assert.equal(await marks.load(), false, "an answer from before it was seen does not bring it back");
assert.equal(state.named.a.mentions, 1);
visible = ["m1", "m2"]; fail = true;
assert.equal(marks.see(), true);
await new Promise((r) => setTimeout(r));
await marks.load();
assert.equal(reported().length, 3, "not saved: reported again");
answer = {};
await marks.load();
assert.deepEqual(state.named, {});

// The desktop routes both operations.
const controller = readFileSync(new URL("../src-tauri/src/controller.rs", import.meta.url), "utf8");
for (const op of ["unread.named", "unread.namedSeen"]) assert.ok(controller.includes(`"${op}" =>`), op);
console.log("named-marks: ok");

// The folded task list (look-r1) never hides a card that names the owner.
{
  const { sideTasks } = await import("../ui/views.js");
  const { namedHere } = await import("../ui/named-marks.js");
  const s = { named: { t1: { taskId: "t1", workspaceId: "w", mentions: 1, ids: ["m"] } }, data: { tasks: [{ id: "t1", workspaceId: "w" }, { id: "t2", workspaceId: "w" }] } };
  const { shown, more } = sideTasks(s.data.tasks, { toneOf: () => "done", needs: (c) => Boolean(namedHere(s, c.id)), current: "" });
  assert.deepEqual([shown.map((c) => c.id), more.map((c) => c.id)], [["t1"], ["t2"]]);
}
