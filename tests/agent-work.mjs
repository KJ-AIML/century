// Hand work to agents (ui/agent-work.js): issue <-> card links on new and old relays, the close
// offer, Mine filters, the assignee pickers, Ask an agent payloads, Thai strings and escaping of
// every relay value. Pure rendering, no backend.
import assert from "node:assert/strict";
import {
  markerNumber, issueCard, cardIssue, closable, workingStatus, cardNotes, mineSet, isMine, pickerChoices,
  cardBrief, askPayload, issueWork, issueAssignee, cardIssueChips, agentWorkDialog, askButton, mineIssues,
  isMineRow, mineCards, spaceSettingsDialog,
} from "../ui/agent-work.js";
import { spaceIssues } from "../ui/space-work.js";
import { spaceBoard } from "../ui/board.js";

const EVIL = `<img src=x onerror="alert(1)">`;

// ---- links ----
assert.equal(markerNumber("From issue #12\n\nRepro"), 12);
assert.equal(markerNumber("From issue #3."), 3);
assert.equal(markerNumber("see From issue #3"), null);
assert.equal(markerNumber(""), null);

const detail = {
  issueWork: 1,
  space: { id: "sp1", name: "Launch Crew" },
  channels: [{ id: "c-board", name: "task-board", kind: "board" }, { id: "c-issues", name: "issues", kind: "issues" }],
  issues: [
    { id: "i1", number: 1, title: "Linked by relay", status: "in_progress", priority: "high", assignee: "Claude-B", cardId: "b1" },
    { id: "i2", number: 2, title: "Linked by marker", status: "open", priority: "medium", assignee: "", cardId: "" },
    { id: "i3", number: 3, title: "Not on the board", status: "open", priority: "low", assignee: "KJ-MBP", cardId: "" },
    { id: "i4", number: 4, title: "Fixed", status: "fixed", priority: "low", assignee: "", cardId: "b4" },
  ],
  boardCards: [
    { id: "b1", title: "Linked by relay", body: "From issue #1\n\nRepro", stage: "done", assignee: "Claude-B", issueId: "i1" },
    { id: "b2", title: "Linked by marker", body: "From issue #2", stage: "review", assignee: "" },
    { id: "b3", title: "Plain card", body: "Notes", stage: "open", assignee: "Claude-A", issueId: "" },
    { id: "b4", title: "Fixed", body: "", stage: "done", assignee: "", issueId: "i4" },
  ],
  devices: [{ deviceName: "Mac B", agents: [{ id: "sb", name: "Claude-B", provider: "Claude" }] }],
  local: { workspaceId: "ws1" },
};
const iss = (id) => detail.issues.find((i) => i.id === id);
const card = (id) => detail.boardCards.find((c) => c.id === id);
assert.equal(issueCard(detail, iss("i1")).id, "b1");
assert.equal(issueCard(detail, iss("i2")).id, "b2", "old relay: the marker links");
assert.equal(issueCard(detail, iss("i3")), null);
assert.equal(cardIssue(detail, card("b1")).id, "i1");
assert.equal(cardIssue(detail, card("b2")).id, "i2");
assert.equal(cardIssue(detail, card("b3")), null);
assert.equal(closable(iss("i1"), card("b1")), true);
assert.equal(closable(iss("i2"), card("b2")), false, "review is not done");
assert.equal(closable(iss("i4"), card("b4")), false, "fixed issues are not offered");
assert.equal(workingStatus(detail), "in_progress");
assert.equal(workingStatus({}), "investigating");
assert.equal(cardNotes(card("b1")), "Repro");
assert.equal(cardNotes(card("b3")), "Notes");

// ---- Mine ----
const s = {
  data: { sessions: [{ id: "sa", name: "Claude-A", workspaceId: "ws1" }, { id: "sb", name: "Claude-B", workspaceId: "ws1", roomPeer: { device: "Mac B" } }] },
  awAgents: { sp1: { data: { thisDevice: "KJ-MBP", agents: [
    { id: "sa", name: "Claude-A", provider: "Claude", device: "KJ-MBP", isThisDevice: true, reachable: true },
    { id: "sb", name: "Claude-B", provider: "Claude", device: "Mac B", isThisDevice: false, reachable: true },
    { id: "sc", name: EVIL, provider: "Codex", device: EVIL, isThisDevice: false, reachable: false },
  ], devices: [{ deviceName: "KJ-MBP", isThisDevice: true }, { deviceName: "Mac B" }] } } },
};
const mine = mineSet(s, detail);
assert.ok(isMine("kj-mbp", mine) && isMine("Claude-A", mine));
assert.ok(!isMine("Claude-B", mine), "a remote proxy is not mine");
assert.deepEqual(mineIssues({ ...s, awMine: true }, detail, detail.issues).map((i) => i.id), ["i3"]);
assert.equal(mineIssues(s, detail, detail.issues).length, 4, "off: every issue");

// ---- W3: Mine by id (agent session id, device id), name fallback for rows without one ----
{
  const sId = { ...s, awAgents: { sp1: { data: { ...s.awAgents.sp1.data, thisDeviceId: "dev-a" } } } };
  const ids = mineSet(sId, detail);
  assert.ok(ids.ids.has("sa") && ids.ids.has("dev-a") && !ids.ids.has("sb"));
  assert.ok(isMineRow({ assignee: "Claude-A", assigneeId: "sa" }, ids));
  assert.ok(!isMineRow({ assignee: "Claude-A", assigneeId: "other-device-agent" }, ids), "same name, another agent");
  assert.ok(isMineRow({ assignee: "Someone renamed", assigneeId: "sa" }, ids), "the id wins over the name");
  assert.ok(isMineRow({ assignee: "KJ-MBP", assigneeId: "dev-a" }, ids), "this device's person");
  assert.ok(isMineRow({ assignee: "claude-a" }, ids), "old rows: the name");
  assert.ok(isMineRow({ assignee: "Claude-A", assigneeId: "" }, ids));
  assert.ok(!isMineRow({ assignee: "" }, ids));
  const twin = { ...detail, issues: [
    { id: "t1", number: 9, title: "Twin", status: "open", assignee: "Claude-A", assigneeId: "remote-claude-a" },
    { id: "t2", number: 10, title: "Mine", status: "open", assignee: "Claude-A", assigneeId: "sa" },
  ] };
  assert.deepEqual(mineIssues({ ...sId, awMine: true }, twin, twin.issues).map((i) => i.id), ["t2"]);
  assert.deepEqual(mineCards(sId, detail, [
    { id: "c1", assignee: "Claude-A", assigneeId: "remote" }, { id: "c2", assignee: "Claude-A" }, { id: "c3", assignee: "x", assigneeId: "sa" },
  ]).map((c) => c.id), ["c2", "c3"]);
}

// ---- W3: Space settings dialog (done card -> issue) ----
{
  const base = { settings: { language: "en" }, spaceDetail: { space: { id: "sp1", name: EVIL, settings: { doneIssue: "close" } }, spaceSettings: 1 } };
  let html = spaceSettingsDialog({ ...base, dialog: { type: "aw-space-settings", spaceId: "sp1" } });
  assert.match(html, /data-form="aw-space-settings"/);
  assert.match(html, /value="close" checked/);
  assert.match(html, /Ask the owner/);
  assert.ok(!html.includes(EVIL), "the Space name is escaped");
  html = spaceSettingsDialog({ ...base, settings: { language: "th" }, dialog: { type: "aw-space-settings", spaceId: "sp1" } });
  assert.match(html, /ปิด Issue อัตโนมัติ/);
  const old = { settings: {}, spaceDetail: { space: { id: "sp1", name: "S" } }, dialog: { type: "aw-space-settings", spaceId: "sp1" } };
  html = spaceSettingsDialog(old);
  assert.match(html, /value="ask" checked/, "default: ask");
  assert.match(html, /Update the relay/);
  assert.match(html, /disabled/);
  assert.equal(agentWorkDialog({ ...base, dialog: { type: "aw-space-settings", spaceId: "sp1" } }), spaceSettingsDialog({ ...base, dialog: { type: "aw-space-settings", spaceId: "sp1" } }));
}

// ---- picker ----
const pick = pickerChoices(s, detail);
assert.equal(pick.loaded, true);
assert.deepEqual(pick.agents.map((a) => a.name).slice(0, 2), ["Claude-A", "Claude-B"], "this device first, then reachable");
assert.deepEqual(pick.people, ["KJ-MBP", "Mac B"]);
const fallback = pickerChoices({}, detail);
assert.equal(fallback.loaded, false);
assert.deepEqual(fallback.agents.map((a) => a.name), ["Claude-B"]);

// ---- issue detail: Work section ----
let html = issueWork(s, detail, iss("i1"));
assert.match(html, /data-act="aw-open-card" data-id="b1"/);
assert.match(html, /The card is done\. Close this issue\?/);
assert.match(html, /data-act="aw-close-issue" data-id="i1"/);
assert.match(html, /data-act="aw-assign" data-kind="issue" data-id="i1"/);
assert.doesNotMatch(html, /aw-start/, "already on the board");
assert.doesNotMatch(issueWork({ ...s, awDismissed: ["i1"] }, detail, iss("i1")), /Close this issue/);
html = issueWork(s, detail, iss("i3"));
assert.match(html, /data-act="aw-start" data-id="i3"/);
assert.match(html, /Not on the board yet/);
assert.doesNotMatch(issueWork(s, detail, iss("i4")), /aw-assign|aw-start/, "a fixed issue offers no new work");
assert.match(issueAssignee(s, detail, iss("i1")), /data-act="aw-assign"[\s\S]*provider-logo[\s\S]*Claude-B/);
assert.match(issueAssignee(s, detail, iss("i2")), /Unassigned/);

// ---- issues view: Mine toggle and status options ----
html = spaceIssues({ ...s, issueSel: "i1" }, detail, { id: "c-issues", name: "issues" });
assert.match(html, /data-act="aw-mine" aria-pressed="false"[\s\S]*Mine/);
assert.match(html, /<option value="in_progress" selected>In progress/);
assert.match(html, /class="aw-work"/);
const old = { ...detail, issueWork: undefined };
assert.doesNotMatch(spaceIssues({ ...s, issueSel: "i2" }, old, { id: "c-issues", name: "issues" }), /value="in_progress"/, "older relays do not offer in_progress");
html = spaceIssues({ ...s, awMine: true, issueFilter: "active" }, detail, { id: "c-issues", name: "issues" });
assert.match(html, /aria-pressed="true"/);
assert.doesNotMatch(html, /Linked by relay/);
assert.match(html, /Not on the board/);

// ---- Space board ----
const ch = { id: "c-board", name: "task-board" };
html = spaceBoard(s, detail, ch);
assert.match(html, /data-act="aw-open-issue" data-id="i1"[^>]*>[\s\S]*?From issue #1/);
assert.match(html, /data-act="aw-close-issue" data-id="i1"/, "done card offers to close its issue");
assert.doesNotMatch(html, /data-act="aw-close-issue" data-id="i4"/);
assert.match(html, /data-act="aw-assign" data-kind="card" data-id="b3"/);
assert.doesNotMatch(html, /<p class="board-goal">From issue/, "the marker line shows as a chip, not as notes");
assert.match(html, /data-filter="mine"[^>]*>Mine <span class="n"[^>]*>1</);
html = spaceBoard({ ...s, spaceBoardFilter: "mine" }, detail, ch);
assert.match(html, /Plain card/);
assert.doesNotMatch(html, /Linked by marker/);
assert.match(spaceBoard({ data: {}, spaceBoardFilter: "mine" }, { ...detail, boardCards: [card("b2")] }, ch), /Nothing assigned to you or your agents/);

// ---- dialogs ----
html = agentWorkDialog({ ...s, spaceDetail: detail, dialog: { type: "aw-assign", kind: "issue", id: "i3" } });
assert.match(html, /form class="form-grid" data-form="aw-assign" data-kind="issue" data-id="i3" data-space="sp1"/);
assert.match(html, /value="agent:sb"[\s\S]*Claude-B[\s\S]*Mac B[\s\S]*Gets the brief/);
assert.match(html, /No shared channel/);
assert.match(html, /value="name:KJ-MBP" checked/, "current assignee is picked");
assert.match(html, /value="name:KJ-MBP"[^]*?Person at this device/);
assert.match(html, /value="name:Mac B"[^]*?Person at Mac B/, "another device names itself");
assert.equal((html.match(/Person at this device/g) || []).length, 1, "only this device says this device");
assert.match(html, /name="brief" value="1" checked/);
assert.match(html, /name="card" value="1" checked/);
assert.ok(!html.includes(EVIL) && html.includes("&lt;img"), "agent names and devices are escaped");
html = agentWorkDialog({ ...s, spaceDetail: detail, dialog: { type: "aw-assign", kind: "issue", id: "i1" } });
assert.match(html, /On #task-board/);
assert.doesNotMatch(html, /name="card"/);
html = agentWorkDialog({ ...s, spaceDetail: detail, dialog: { type: "aw-assign", kind: "card", id: "b3" } });
assert.match(html, /Assign card/);
// Blind user 2 #2: a card can be sent to its agent too (it was assignee text only).
assert.match(html, /name="brief" value="1" checked[^]*Send the card to the agent/);
assert.match(html, /Gets the card/);
assert.match(agentWorkDialog({ ...s, spaceDetail: detail, dialog: { type: "aw-assign", kind: "issue", id: "gone" } }), /no longer in the Space/);

// ---- Ask an agent (Local board) ----
const ws = { id: "ws1", name: "Shop", path: "/tmp/shop" };
const task = { id: "t1", title: `Fix ${EVIL}`, goal: "Make checkout pass", workspaceId: "ws1" };
const local = { data: { tasks: [task], workspaces: [ws], participants: [{ taskId: "t1", sessionId: "s1" }],
  sessions: [{ id: "s1", name: "On card", provider: "Codex", workspaceId: "ws1" }, { id: "s2", name: "Free", provider: "Grok", workspaceId: "ws1", status: "ready" }] } };
assert.match(cardBrief(task), /Make checkout pass[\s\S]*century-board thread t1/);
assert.match(askButton("t1"), /data-act="aw-ask" data-id="t1"/);
html = agentWorkDialog({ ...local, dialog: { type: "aw-ask", id: "t1" } });
assert.match(html, /data-form="aw-ask" data-mode="new" data-task="t1"/);
assert.match(html, /name="worktree" value="1" checked/);
assert.match(html, /value="Claude" selected/);
assert.ok(!html.includes(EVIL), "card text is escaped");
html = agentWorkDialog({ ...local, dialog: { type: "aw-ask", id: "t1", tab: "existing" } });
assert.match(html, /value="s2" checked/);
assert.doesNotMatch(html, /value="s1"/, "sessions already on the card are not offered");
assert.match(agentWorkDialog({ ...local, dialog: { type: "aw-ask", id: "t1", tab: "new" } }).replace(/\s+/g, " "), /In Century/);
// The no-terminal run is offered only while Codex is the tool; a stale "cards" falls back to the terminal.
const askNew = (provider, run) => agentWorkDialog({ ...local, dialog: { type: "aw-ask", id: "t1", tab: "new", provider, run } });
assert.match(askNew("Codex"), /<label class="aw-run-opt" data-codex-only><input type="radio" name="run" value="cards">/);
assert.match(askNew("Codex"), /value="managed" checked> In Century terminal/);
assert.match(askNew("Claude", "cards"), /data-codex-only hidden><input type="radio" name="run" value="cards">/);
assert.match(askNew("Claude", "cards"), /value="managed" checked/);

// Payloads match the New session form (ui/app.js mode "session").
assert.deepEqual(askPayload({ provider: "Claude", name: "Fixer", run: "managed", worktree: "1", taskId: "t1", brief: "Do it" }, ws),
  { workspaceId: "ws1", name: "Fixer", provider: "Claude", mode: "linked", inApp: true, taskId: "t1", firstMessage: "Do it", worktree: true });
// Codex: In Century terminal (the default) like the other tools; "cards" keeps the managed,
// no-terminal runner; a native terminal opens on call.
assert.deepEqual(askPayload({ provider: "Codex", run: "managed", taskId: "t1", brief: "" }, ws),
  { workspaceId: "ws1", name: "", provider: "Codex", mode: "linked", inApp: true, taskId: "t1" });
assert.deepEqual(askPayload({ provider: "Codex", taskId: "t1" }, ws).inApp, true, "terminal is the default run");
assert.deepEqual(askPayload({ provider: "Codex", run: "cards", taskId: "t1", brief: "", worktree: "1" }, ws),
  { workspaceId: "ws1", name: "", provider: "Codex", mode: "managed", taskId: "t1", worktree: true });
assert.deepEqual(askPayload({ provider: "Codex", run: "native", taskId: "t1", brief: "b" }, ws),
  { workspaceId: "ws1", name: "", provider: "Codex", mode: "linked", openTerminal: true, onCall: true, taskId: "t1", firstMessage: "b" });
assert.throws(() => askPayload({ provider: "Claude", run: "cards" }, ws), /Only Codex runs without a terminal/);
assert.deepEqual(askPayload({ provider: "Grok", run: "native", worktree: "1", taskId: "t1", brief: "b" }, ws),
  { workspaceId: "ws1", name: "", provider: "Grok", mode: "linked", openTerminal: true, onCall: true, taskId: "t1", firstMessage: "b", worktree: true });
assert.deepEqual(askPayload({ provider: "Pi", run: "linked", worktree: "1", taskId: "t1" }, ws),
  { workspaceId: "ws1", name: "", provider: "Pi", mode: "linked", taskId: "t1", locator: "Pi · /tmp/shop" }, "no worktree when only tracking");
assert.throws(() => askPayload({ provider: "Other", run: "native" }, ws), /native terminal/);
assert.equal(askPayload({ provider: "Claude", run: "managed", worktree: "1" }, { ...ws, folderless: true }).worktree, undefined);

// ---- Thai ----
const th = { settings: { language: "th" } };
assert.match(issueWork({ ...s, ...th }, detail, iss("i1")), /การ์ดเสร็จแล้ว ปิด Issue นี้เลยไหม[\s\S]*มอบให้เอเจนต์/);
assert.match(issueWork({ ...s, ...th }, detail, iss("i3")), /เริ่มงาน/);
assert.match(cardIssueChips({ ...s, ...th }, detail, card("b1")), /จาก Issue #1/);
assert.match(agentWorkDialog({ ...s, ...th, spaceDetail: detail, dialog: { type: "aw-assign", kind: "issue", id: "i3" } }), /ส่ง Issue เป็น brief/);
assert.match(agentWorkDialog({ ...s, ...th, spaceDetail: detail, dialog: { type: "aw-assign", kind: "issue", id: "i3" } }), /คนที่เครื่อง Mac B/);
assert.match(agentWorkDialog({ ...local, ...th, dialog: { type: "aw-ask", id: "t1" } }), /ขอให้เอเจนต์ช่วย[\s\S]*Git worktree ของตัวเอง/);
assert.match(spaceBoard({ ...s, ...th }, detail, ch), /ของฉัน/);
assert.doesNotMatch(issueWork({ ...s }, detail, iss("i1")), /[฀-๿]/, "English mode has no Thai");

console.log("agent-work: links, close offer, Mine, pickers, Ask an agent payloads, Thai and escaping pass");
