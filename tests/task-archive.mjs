// Archive / Delete for local tasks: the Board's "…" button and Archived section (ui/board.js), the
// Delete… dialog (ui/task-menu.js), and the op, CLI and skill wiring.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { collaborationBoard } from "../ui/board.js";
import { taskDeleteDialog } from "../ui/task-menu.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(join(root, path), "utf8");

const data = (archivedTasks) => ({ workspaces: [], tasks: [], sessions: [], messages: [], inputs: [], requests: [], participants: [], archivedTasks });
const cards = [{ id: "t1", title: "Live <card>", stage: "open", rank: 1, updatedAt: 9 }];
const archived = [
  { id: "a1", workspaceId: "ws1", title: "#dev-macos-win · MIB", stage: "open", archivedAt: Date.now() - 7_200_000 },
  { id: "a2", workspaceId: "other", title: "Elsewhere", stage: "open", archivedAt: 1 },
];
const board = (state) => collaborationBoard({ data: data(archived), workspaceId: "ws1", ...state }, {
  project: { id: "ws1" }, workflow: [{ stage: "open", label: "Open" }], groups: new Map(), cards,
});

// Every card has a keyboard-reachable "…" button that names the card.
const all = board({});
assert.match(all, /<button type="button" class="board-card-more bd-icon" data-task-more data-id="t1" aria-haspopup="menu"/);
assert.match(all, /aria-label="More actions for Live &lt;card&gt;"/);
// The Archived filter counts this project's archived tasks only.
assert.match(all, /data-filter="archived" aria-pressed="false">Archived <span class="n" data-nonzero>1<\/span>/);
assert.ok(!all.includes("#dev-macos-win"), "archived tasks stay off the board");
// The list layout has the button too.
assert.match(board({ boardLayout: "list" }), /bd-lrow[\s\S]*data-task-more data-id="t1"/);

// Archived section: the project's archived tasks with Restore and Delete…, no live cards.
const section = board({ boardFilter: "archived" });
assert.match(section, /class="bd-archived" aria-label="Archived tasks"/);
assert.match(section, /data-archived-id="a1"/);
assert.ok(!section.includes('data-archived-id="a2"'), "other projects stay out");
assert.ok(!section.includes('data-id="t1"'), "live cards are not listed in the Archived section");
assert.match(section, /data-task-restore data-id="a1" aria-label="Restore #dev-macos-win · MIB"/);
assert.match(section, /data-task-delete data-id="a1" aria-label="Delete #dev-macos-win · MIB"/);
assert.match(section, /Archived 2h ago/);
const thai = board({ boardFilter: "archived", settings: { language: "th" } });
assert.match(thai, /กู้คืน/);
assert.match(thai, /เก็บถาวร <span class="n"/);
// No archived tasks: an empty state that says how to archive.
const empty = collaborationBoard({ data: data([]), workspaceId: "ws1", boardFilter: "archived" }, {
  project: { id: "ws1" }, workflow: [{ stage: "open", label: "Open" }], groups: new Map(), cards,
});
assert.match(empty, /No archived tasks/);

// Delete… names the task, offers Archive instead, and is one click (nothing to type).
const dialog = taskDeleteDialog({ dialog: { type: "task-delete", id: "t1", title: "Stray <dup>" } });
assert.match(dialog, /Delete “Stray &lt;dup&gt;”\?/);
assert.match(dialog, /data-task-archive data-id="t1"/);
assert.match(dialog, /class="button danger" data-task-confirm-delete data-id="t1"/);
assert.ok(!dialog.includes("<input"), "no typed confirmation");
assert.match(dialog, /id="modal-error"/);
const already = taskDeleteDialog({ dialog: { type: "task-delete", id: "a1", title: "Old", archived: true } });
assert.ok(!already.includes("data-task-archive"), "an archived task has no Archive instead");
assert.match(taskDeleteDialog({ settings: { language: "th" }, dialog: { type: "task-delete", id: "t1", title: "X" } }), /ลบงาน/);
assert.match(read("ui/dialogs.js"), /d\.type === "task-delete"\) return taskDeleteDialog\(s\)/);

// No emoji in the new UI.
const emoji = /\p{Extended_Pictographic}/u;
assert.ok(!emoji.test(read("ui/task-menu.js")), "task-menu.js has no emoji");

// Ops, CLI and skill.
const controller = read("src-tauri/src/controller.rs");
assert.match(controller, /"task\.archive" => self\.store\.apply\(op, pick\(&p, &\["taskId", "archived"\]\)\)/);
assert.match(controller, /"task\.delete" => self\.store\.apply\(op, pick\(&p, &\["taskId"\]\)\)/);
const cli = read("src-tauri/src/bin/century-board.rs");
assert.match(cli, /century-board task-archive TASK_ID \[--undo\]/);
assert.match(cli, /century-board task-delete TASK_ID/);
const skill = read("src-tauri/src/controller/board.rs");
assert.equal((skill.match(/task-archive 'TASK_ID' --undo/g) || []).length, 2, "both skill variants document --undo");
assert.equal((skill.match(/task-delete 'TASK_ID'/g) || []).length, 2);

console.log("PASS task archive / delete: board menu, Archived section, delete dialog, ops, CLI and skill");
