// R5 board: pure drag-and-drop / move state (ui/board-dnd.js) and the shared board markup (ui/board.js).
import assert from "node:assert/strict";
import { STAGE_LABELS, stageLabel, passedThreshold, dropStage, landingIndex, adjacentStage, stageForKey, createMoves, withStage } from "../ui/board-dnd.js";
import { spaceBoard, boardStages } from "../ui/board.js";

const stages = ["open", "in_progress", "review", "done"].map((stage) => ({ stage }));

// One label set for both boards; Local "todo" and Space "open" are the same column; custom stages keep theirs.
assert.equal(stageLabel("open"), "Open");
assert.equal(stageLabel("todo"), "Open");
assert.equal(stageLabel("in_progress"), "In progress");
assert.equal(stageLabel("review"), "In review");
assert.equal(stageLabel("done"), "Done");
assert.equal(stageLabel("qa", "Investigate <retry>"), "Investigate <retry>");
assert.equal(Object.keys(STAGE_LABELS).length, 5);
assert.deepEqual(boardStages({}, "space").map((s) => s.label), ["Open", "In progress", "In review", "Done"]);
assert.deepEqual(boardStages({ workflow: [{ stage: "todo", label: "todo" }, { stage: "draft", label: "Draft" }] }).map((s) => s.label), ["Open", "Draft"]);

// 5 px threshold keeps a press a click.
assert.equal(passedThreshold({ x: 0, y: 0 }, { x: 3, y: 3 }), false);
assert.equal(passedThreshold({ x: 0, y: 0 }, { x: 3, y: 4 }), true);

// Between columns only: own column or outside a column does nothing.
assert.equal(dropStage("open", "review", stages), "review");
assert.equal(dropStage("open", "open", stages), "");
assert.equal(dropStage("open", "", stages), "");
assert.equal(dropStage("open", "nope", stages), "");

// Landing spot = top of the column, after pinned (needs you) cards unless the card is pinned itself.
const pinned = (c) => c.pin;
assert.equal(landingIndex([{ pin: true }, { pin: true }, {}], {}, pinned), 2);
assert.equal(landingIndex([{ pin: true }, {}], { pin: true }, pinned), 0);
assert.equal(landingIndex([], {}, pinned), 0);
assert.equal(landingIndex([{}, {}], {}), 0);

// Keyboard: Alt+Left/Right and digits in the Move to… menu.
assert.equal(adjacentStage(stages, "open", 1), "in_progress");
assert.equal(adjacentStage(stages, "open", -1), "");
assert.equal(adjacentStage(stages, "done", 1), "");
assert.equal(adjacentStage(stages, "x", 1), "");
assert.equal(stageForKey(stages, "4"), "done");
assert.equal(stageForKey(stages, "5"), "");
assert.equal(stageForKey(stages, "0"), "");
assert.equal(stageForKey(stages, "m"), "");

// Lifecycle: one move at a time, success keeps an undo, failure snaps back, undo is not undoable.
const moves = createMoves();
assert.equal(moves.begin({ kind: "local", id: "a", from: "open", to: "open" }), null, "same stage is not a move");
const first = moves.begin({ kind: "local", id: "a", from: "open", to: "review", scope: "ws1" });
assert.ok(first && moves.busy);
assert.equal(moves.mark("a"), "updating");
assert.equal(moves.begin({ kind: "local", id: "b", from: "open", to: "done" }), null, "other drags are blocked while updating");
assert.equal(moves.takeUndo(), null, "nothing to undo while a move is pending");
moves.succeed();
assert.equal(moves.busy, false);
assert.equal(moves.mark("a"), "just-moved");
moves.clearMark("a", "move-failed");
assert.equal(moves.mark("a"), "just-moved", "clearMark only clears the named mark");
moves.clearMark("a", "just-moved");
assert.equal(moves.mark("a"), "");
const back = moves.takeUndo();
assert.deepEqual([back.id, back.from, back.to, back.undo, back.scope], ["a", "review", "open", true, "ws1"]);
assert.equal(moves.takeUndo(), null, "undo is consumed once");
moves.begin(back);
moves.succeed();
assert.equal(moves.last, null, "an undo cannot be undone");
moves.begin({ kind: "space", id: "c", from: "open", to: "done", scope: "sp1" });
assert.equal(moves.fail().id, "c");
assert.equal(moves.mark("c"), "move-failed");
assert.equal(moves.last, null, "a failed move is not undoable");
moves.begin({ kind: "space", id: "c", from: "open", to: "done", scope: "sp1" });
moves.succeed();
moves.forget("sp1");
assert.ok(moves.last, "same board keeps the undo");
moves.forget("ws1");
assert.equal(moves.last, null, "another board drops it");

// Optimistic stage change: new list, fresh updatedAt so it sorts first.
const cards = [{ id: "a", stage: "open", updatedAt: 1 }, { id: "b", stage: "open", updatedAt: 2 }];
const next = withStage(cards, "a", "done", 99);
assert.deepEqual(next[0], { id: "a", stage: "done", updatedAt: 99 });
assert.equal(cards[0].stage, "open");
assert.equal(next[1], cards[1]);

// Space board on the shared component: columns, cards, no stage <select>, escaped values, New card form.
const detail = {
  space: { id: "sp1", name: "Century <Jang>" },
  devices: [{ agents: [{ name: "Molt", provider: "Claude" }] }],
  boardCards: [
    { id: "b1", title: "Older <b>", body: "", stage: "open", assignee: "Molt", updatedAt: 1 },
    { id: "b2", title: "Newer", body: "x", stage: "open", assignee: "", updatedAt: 5 },
    { id: "b3", title: "Done one", stage: "done", assignee: "KJ" },
  ],
};
const ch = { id: "c-board", name: "task-board", kind: "board", topic: "" };
const html = spaceBoard({ data: {} }, detail, ch);
assert.match(html, /class="kanban workflow-board bd-board" data-kind="space"/);
assert.equal((html.match(/<section class="column bd-col/g) || []).length, 4);
assert.match(html, /aria-label="In progress"/);
assert.doesNotMatch(html, /space-board-stage|<select/);
assert.match(html, /Older &lt;b&gt;/);
assert.match(html, /Shared board for Century &lt;Jang&gt;/);
assert.ok(html.indexOf('data-id="b2"') < html.indexOf('data-id="b1"'), "newest first, as the relay lists them");
assert.match(html, /src="assets\/providers\/claude.svg"/, "assignee that is a known agent gets its provider icon");
assert.match(html, /data-act="space-board-new" data-stage="in_progress">[\s\S]*?Add card/);
assert.match(spaceBoard({ data: {}, spaceBoardNew: "review" }, detail, ch), /data-form="space-board-create"[\s\S]*<option value="review" selected>In review/);
assert.match(spaceBoard({ data: {}, spaceBoardFilter: "needs" }, detail, ch), /No cards need your response[\s\S]*data-scope="space" data-filter="all"/);
const list = spaceBoard({ data: {}, boardLayout: "list" }, detail, ch);
assert.match(list, /class="workboard-list bd-list"/);
assert.doesNotMatch(list, /class="kanban/);
const dragging = spaceBoard({ data: {}, boardDrag: { id: "b1", over: "review" } }, detail, ch);
assert.match(dragging, /bd-card placeholder" data-id="b1"/);
assert.match(dragging, /bd-col drop-target" data-stage="review"[\s\S]*?bd-drop-line/);
console.log("PASS board stages, drag/drop state, move lifecycle and the shared Space board");
