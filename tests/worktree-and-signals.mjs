import assert from "node:assert/strict";
import { drawer, rail, sessionsPage } from "../ui/views.js";
import { renderOnboardingDesk } from "../ui/onboard-variants.js";
import { attentionItems, attentionView } from "../ui/portfolio.js";
import { collaborationBoard } from "../ui/board.js";
import { dialogContent, searchRows } from "../ui/dialogs.js";

const ws = { id: "w", name: "Shop", path: "D:/shop", sample: false, folderless: false };
const wtSession = {
  id: "s-wt",
  workspaceId: "w",
  provider: "Claude",
  name: "Claude · Feat",
  mode: "linked",
  runner: "in_app",
  status: "waiting",
  runId: "r1",
  locator: "Claude · in Century · D:/shop.century-worktrees/claude-feat",
  worktree: "D:/shop.century-worktrees/claude-feat",
  branch: "century/claude-feat",
  terminalAttention: "Do you want to run npm test? (y/n)",
  terminalUnread: true,
  updatedAt: Date.now(),
};
const unreadSession = {
  id: "s-un",
  workspaceId: "w",
  provider: "Agy",
  name: "Agy · UI",
  mode: "linked",
  runner: "in_app",
  status: "connected",
  runId: "r2",
  locator: "Agy · in Century · D:/shop",
  terminalUnread: true,
  updatedAt: Date.now(),
};

const makeState = (worktreeStatus = {}) => ({
  view: "sessions",
  workspaceId: "w",
  sessionId: "s-wt",
  taskId: "",
  inboxGlobal: false,
  settings: {},
  modelCatalog: { Claude: { models: [{ id: "opus", label: "Opus" }], efforts: ["high"] } },
  worktreeStatus,
  data: {
    workspaces: [ws],
    sessions: [wtSession, unreadSession],
    tasks: [],
    participants: [],
    messages: [],
    requests: [],
    inputs: [],
    terminalTasks: ["session:s-wt", "session:s-un"],
  },
});

// 1. Sidebar surfaces attention state ("Terminal needs input") and unread dot for non-attention unread sessions.
const nav = rail(makeState());
assert.match(nav.peers, /has-attention/);
assert.match(nav.peers, /Needs you · terminal input/);
assert.match(nav.peers, /rail-unread-dot/);

// 2. Sessions page shows ConPTY attention callout, Review in terminal CTA, and full Worktree panel controls.
const pageReady = sessionsPage(makeState({
  "s-wt": {
    exists: true,
    branch: "century/claude-feat",
    baseBranch: "main",
    ahead: 2,
    behind: 0,
    dirtyCount: 0,
    changedFiles: [{ status: "M", path: "src/app.js" }, { status: "A", path: "src/cart.js" }],
    stat: "2 files changed, 48 insertions(+)",
    canMerge: true,
    mergeBlocker: null,
  },
}));
assert.match(pageReady, /terminal-attention-note/);
assert.match(pageReady, /Do you want to run npm test\? \(y\/n\)/);
assert.match(pageReady, /Review in terminal/);
assert.match(pageReady, /worktree-panel/);
assert.match(pageReady, /\+2 commits/);
assert.match(pageReady, /data-act="worktree-diff"/);
assert.match(pageReady, /data-act="worktree-merge-dialog"[^>]*>.*Merge into main/);
assert.doesNotMatch(pageReady, /data-act="worktree-merge-dialog"[^>]*disabled/);
assert.doesNotMatch(pageReady, /data-act="worktree-commit-dialog"/);

// 3. When worktree has uncommitted files, Commit changes… is shown and Merge button is disabled with clear blocker note.
const pageDirty = sessionsPage(makeState({
  "s-wt": {
    exists: true,
    branch: "century/claude-feat",
    baseBranch: "main",
    ahead: 1,
    behind: 0,
    dirtyCount: 2,
    dirtyFiles: ["?? draft.md", " M src/app.js"],
    changedFiles: [],
    stat: "",
    canMerge: false,
    mergeBlocker: "Commit or discard 2 uncommitted files in the worktree before merging.",
  },
}));
assert.match(pageDirty, /2 uncommitted/);
assert.match(pageDirty, /data-act="worktree-commit-dialog"[^>]*>.*Commit changes/);
assert.match(pageDirty, /data-act="worktree-merge-dialog"[^>]*disabled/);
assert.match(pageDirty, /Commit or discard 2 uncommitted files/);

// 3b. Worktree commit modal lists files and commit message input cleanly.
const commitDialog = dialogContent({
  ...makeState(),
  dialog: {
    type: "worktree-commit",
    id: "s-wt",
    name: "Claude · Feat",
    branch: "century/claude-feat",
    dirtyCount: 2,
    dirtyFiles: ["?? draft.md", " M src/app.js"],
  },
});
assert.match(commitDialog, /data-form="worktree-commit"/);
assert.match(commitDialog, /draft\.md/);
assert.match(commitDialog, /Commit 2 files/);

// 4. Home (R8: the Desk hub merged into Home's Agents table) reflects In-Century runners, worktree branches,
// live attention, unread dots, and a single primary action in its header.
const deskHtml = renderOnboardingDesk({
  ...makeState(),
  view: "desk",
});
assert.match(deskHtml, /In Century · On call/);
assert.match(deskHtml, /century\/claude-feat/);
assert.match(deskHtml, /data-act="open-session-terminal"[^>]*>.*Review in terminal/);
assert.match(deskHtml, /Terminal needs input/);
assert.match(deskHtml, /rail-unread-dot/);
assert.equal((deskHtml.match(/<header class="hm-head">[\s\S]*?<\/header>/)[0].match(/class="hm-btn primary/g) || []).length, 1);

// 5. Card Conversation roster chips surface On call, worktree branch, attention, and unread indicator.
const task = { id: "t1", workspaceId: "w", title: "Ship checkout", stage: "open", goal: "", updatedAt: Date.now() };
const cardHtml = drawer({
  ...makeState(),
  view: "desk",
  taskId: "t1",
  thread: [],
  data: {
    ...makeState().data,
    tasks: [task],
    participants: [
      { taskId: "t1", sessionId: "s-wt" },
      { taskId: "t1", sessionId: "s-un" },
    ],
  },
}, task);
assert.match(cardHtml, /desk-roster-chip has-attention/);
assert.match(cardHtml, /Needs you · terminal input/);
assert.match(cardHtml, /desk-roster-branch[^>]*>.*century\/claude-feat/);
assert.match(cardHtml, /<small>Answers @mentions<\/small>/);
assert.match(cardHtml, /rail-unread-dot/);

// 6. Unified ConPTY Attention Hub: Needs you inbox, Sidebar badge/queue, Task Board card, and Ctrl+K Search all surface live terminalAttention.
const linkedTaskState = {
  ...makeState(),
  data: {
    ...makeState().data,
    sessions: [{ ...wtSession, taskId: "t1" }, unreadSession],
    tasks: [task],
    participants: [{ taskId: "t1", sessionId: "s-wt" }],
  },
};
const items = attentionItems(linkedTaskState.data, false);
assert.equal(items.owner.length, 1);
assert.equal(items.owner[0].kind, "terminal");
const inboxHtml = attentionView({ ...linkedTaskState, view: "inbox", inboxGlobal: true });
assert.match(inboxHtml, /Terminal needs input/);
assert.match(inboxHtml, /Do you want to run npm test\? \(y\/n\)/);
assert.match(inboxHtml, /data-act="open-session-terminal"[^>]*>.*Review in terminal/);
const navWithCount = rail(linkedTaskState);
assert.match(navWithCount.nav, /nav-count">1<\/span>/);
// R3: the sidebar "Waiting for you" queue merged into the Needs you row (count above) and the
// Needs you view, which keeps "Review in terminal" (open-session-terminal, asserted above).
assert.equal(navWithCount.queue, "");
assert.match(navWithCount.peers, /has-attention/);
const boardHtml = collaborationBoard(linkedTaskState, {
  project: ws,
  cards: [task],
  workflow: [{ stage: "open", label: "Open", done: false, position: 0 }],
  groups: new Map([["t1", [{ ...wtSession, taskId: "t1" }]]]),
});
assert.match(boardHtml, /needs-owner/);
assert.match(boardHtml, /data-act="open-session-terminal"[^>]*>[\s\S]*Review in terminal/);
const searchHtml = searchRows(linkedTaskState, "npm test");
assert.match(searchHtml, /data-act="open-session-terminal"/);

console.log("worktree-and-signals ok");
