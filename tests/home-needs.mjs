// R8: Home, Needs you and Sessions (pure model + markup).
import assert from "node:assert/strict";
import { needsMeta, needsKey, needsGroups, needsModel, needsDetail, needsView, sessionMode } from "../ui/needs.js";
import { home, homeStats, agentAction } from "../ui/home.js";
import { sessionsPage, sessionShortState, overview, inbox } from "../ui/views.js";
import { renderOnboardingDesk } from "../ui/onboard-variants.js";

const now = Date.now();
const data = {
  workspaces: [{ id: "w", name: "Shop <main>", path: "/tmp/shop" }, { id: "a", name: "Api", path: "/tmp/api" }, { id: "s", name: "Sample", sample: 1 }],
  sessions: [
    { id: "j", workspaceId: "w", name: "Jackal", provider: "Codex", mode: "managed", status: "waiting", runId: "r1", taskId: "t1", updatedAt: now - 1000, branch: "century/jackal", worktree: "/tmp/shop-wt/jackal" },
    { id: "v", workspaceId: "w", name: "Vega", provider: "Agy", mode: "linked", runner: "native", status: "waiting", runId: "r2", taskId: "t2", terminalAttention: "Trust <this> folder?", updatedAt: now - 5000 },
    { id: "k", workspaceId: "w", name: "Kite", provider: "Grok", mode: "linked", runner: "in_app", status: "working", runId: "r3", taskId: "t3", updatedAt: now - 2000 },
    { id: "o", workspaceId: "w", name: "Ember", provider: "OpenCode", mode: "managed", status: "stopped", runId: "r4", updatedAt: now - 9000 },
    { id: "x", workspaceId: "a", name: "Api bot", provider: "Claude", mode: "linked", status: "ready", runId: "r9", updatedAt: now },
  ],
  tasks: [
    { id: "t1", workspaceId: "w", title: "Caption fix", stage: "in_progress", updatedAt: now - 100 },
    { id: "t2", workspaceId: "w", title: "Tokens", stage: "review", updatedAt: now - 200 },
    { id: "t3", workspaceId: "w", title: "Release notes", stage: "done", updatedAt: now - 300 },
    { id: "t9", workspaceId: "a", title: "Retry", stage: "open", updatedAt: now },
  ],
  participants: [{ taskId: "t1", sessionId: "j" }, { taskId: "t1", sessionId: "k" }, { taskId: "t2", sessionId: "v" }],
  messages: [{ id: "m1", taskId: "t1", sessionId: "j", author: "Jackal", kind: "question", body: "Same <card>?", createdAt: now - 500 }],
  requests: [
    { id: "q1", workspaceId: "w", taskId: "t1", sessionId: "j", runId: "r1", label: "Run <cargo build>", detail: "cargo build --release\nsecond line", status: "pending", createdAt: now - 3000 },
    { id: "q2", workspaceId: "a", sessionId: "x", runId: "r9", label: "Api approval", detail: "x", detailTruncated: true, status: "pending", createdAt: now - 9000 },
  ],
  inputs: [
    { id: "i1", workspaceId: "w", taskId: "t1", sessionId: "j", questionId: "m1", target: "you", label: "Same card?", createdAt: now - 4000 },
    { id: "i2", workspaceId: "w", taskId: "t2", sessionId: "v", questionId: "m2", target: "Design <team>", label: "Which accent?", createdAt: now - 6000 },
  ],
  terminalTasks: ["session:k"],
};
const base = { workspaceId: "w", view: "inbox", data, settings: {} };

// ---------- Needs you model ----------
const m = needsModel(base);
assert.equal(m.tab, "you");
assert.deepEqual(m.owner.map(needsKey).sort(), ["approval:q1", "approval:q2", "input:i1", "terminal:v"]);
assert.deepEqual(m.external.map(needsKey), ["input:i2"]);
// Grouped per place: the current project first, then by name.
assert.deepEqual(m.groups.map((g) => g.name), ["Shop <main>", "Api"]);
assert.deepEqual(needsGroups(m.owner, "a").map((g) => g.id), ["a", "w"]);
assert.equal(needsKey(m.selected), needsKey(m.groups[0].items[0]), "first item of the first group is selected by default");
assert.equal(needsKey(needsModel({ ...base, needsSel: "input:i1" }).selected), "input:i1");
assert.equal(needsKey(needsModel({ ...base, needsSel: "gone:x" }).selected), needsKey(m.ordered[0]), "a stale selection falls back to the first item");
assert.equal(needsModel({ ...base, needsTab: "others" }).selected.row.id, "i2");

const meta = (kind, row) => needsMeta({ kind, row });
assert.deepEqual([meta("approval", { status: "pending" }).verb, meta("approval", { status: "sending" }).label], ["Review request", "Awaiting confirmation"]);
assert.equal(meta("terminal", {}).verb, "Review in terminal");
assert.equal(meta("input", { target: "you" }).verb, "Answer");
assert.equal(meta("input", { target: "Ops" }).label, "Waiting on Ops");
assert.equal(sessionMode(data.sessions[2], true), "In Century · On call");
assert.equal(sessionMode(data.sessions[1]), "Native terminal");

// ---------- Needs you markup ----------
const view = needsView(base);
assert.match(view, /class="ny-group"[\s\S]*Local · Shop &lt;main&gt;[\s\S]*Local · Api/);
assert.match(view, /data-act="needs-select" data-id="q1" data-kind="approval"/);
assert.match(view, /role="tab" data-act="needs-tab" data-id="you" aria-selected="true"[^>]*>Your queue <span class="n">4<\/span>/);
assert.match(view, /Waiting on others <span class="n">1<\/span>/);
assert.doesNotMatch(view, /<cargo|Trust <this>|Shop <main>/, "every relay / user value is escaped");
assert.equal(inbox(base), view);

const item = (key, s = base) => needsModel({ ...s, needsSel: key }).selected;
const approval = needsDetail(base, item("approval:q1"));
assert.match(approval, /data-act="answer" data-id="q1" data-allow="yes" data-run="r1" data-key="a"/);
assert.match(approval, /data-act="answer" data-id="q1" data-allow="no" data-run="r1" data-key="d"/);
assert.match(approval, /cargo build --release\nsecond line/);
assert.match(approval, /Runs in <code>\/tmp\/shop-wt\/jackal<\/code>/);
assert.match(approval, /data-act="task" data-id="t1"[\s\S]*data-act="session" data-id="j"/);
const truncated = needsDetail(base, item("approval:q2"));
assert.doesNotMatch(truncated, /data-allow="yes"/, "a shortened request cannot be approved inline");
assert.match(truncated, /data-act="request" data-id="q2"[^>]*>.*Read full request/);
assert.match(truncated, /data-allow="no"/);
const sending = needsDetail(base, { ...item("approval:q1"), row: { ...data.requests[0], status: "sending" } });
assert.doesNotMatch(sending, /data-act="answer"/);
assert.match(sending, /Awaiting confirmation from the run/);
const terminal = needsDetail(base, item("terminal:v"));
assert.match(terminal, /data-act="open-session-terminal" data-id="v"[^>]*>.*Review in terminal/);
assert.match(terminal, /Trust &lt;this&gt; folder\?/);
const question = needsDetail(base, item("input:i1"));
assert.match(question, /<form class="ny-answer" data-form="input" data-id="i1" data-question="m1">/);
assert.match(question, /name="body"[\s\S]*Post answer/);
assert.match(question, /data-act="task" data-id="t1" data-at="m1"/);
const others = needsDetail(base, needsModel({ ...base, needsTab: "others" }).selected);
assert.match(others, /Response from Design &lt;team&gt;[\s\S]*Record response/);
// Empty queue and the sample project.
const empty = needsView({ ...base, data: { ...data, requests: [], inputs: [], sessions: data.sessions.map((x) => ({ ...x, terminalAttention: "" })) } });
assert.match(empty, /class="ny-empty"[\s\S]*No approvals or questions need your response\./);
assert.match(needsView({ ...base, needsTab: "others", data: { ...data, inputs: [] } }), /No outstanding external requests\./);
console.log("PASS Needs you: grouping per place, tabs, selection, inline approve / decline / answer, escaping, empty");

// ---------- Home ----------
const hs = { ...base, view: "overview" };
const st = homeStats(hs);
assert.deepEqual([st.total, st.open, st.done, st.latestDone], [3, 2, 1, "Release notes"]);
assert.deepEqual(st.working, ["Kite"]);
assert.deepEqual([st.needs, st.approvals, st.terminals, st.questions, st.waiting], [3, 1, 1, 1, 1], "Home counts this project only");
const page = home(hs);
assert.equal(overview(hs), page);
assert.match(page, /<span class="home-place">Shop &lt;main&gt;<\/span> · 4 agents · 2 open tasks/);
assert.match(page, /class="hm-need attention-card" data-request-id="q1" data-active/);
assert.match(page, /data-beam="attention" data-active/);
assert.match(page, /class="request-excerpt">[\s\S]*<code>cargo build --release<\/code>/);
assert.match(page, /<span class="hm-n">3 here<\/span>[\s\S]*All 3 requests/, "the Home block counts your queue only, like the tile");
assert.doesNotMatch(page, /data-act="input" data-id="i2"/, "waiting-on-others items are not rows in Home's block");
assert.match(page, /class="hm-need-sub">[\s\S]*Waiting on others<\/span><span class="hm-n">1<\/span>[\s\S]*data-view="inbox" data-needs-tab="others"/);
assert.match(page, /<span class="hm-kpi-label">Needs you<\/span><strong class="hm-kpi-value">3<\/strong>/);
assert.doesNotMatch(page, /Api approval/, "other projects' requests stay in the Needs you view");
assert.match(page, /class="channel" data-act="session" data-id="k" data-state="working"/);
assert.equal((page.match(/class="history-plot"/g) || []).length, 4);
assert.match(page, /Kite<\/span><\/span><span class="hm-agent-mode"><span>Grok · In Century · On call/);
assert.match(page, /<form class="hm-compose" data-form="group-chat" data-project="w">/);
assert.match(page, /class="hm-task" data-act="task" data-id="t1"[\s\S]*class="hm-badge"/);
assert.match(page, /class="updates-list hm-list"[\s\S]*class="activity-row" data-act="task" data-id="t1" data-at="m1"/);
assert.match(page, /data-act="quick-start"/);
assert.doesNotMatch(page, /Same <card>|<main>/);
// Desk without an open task is Home too (R8 merge); no workspace keeps the start card.
assert.match(renderOnboardingDesk({ ...hs, view: "desk" }), /class="hm"/);
assert.match(renderOnboardingDesk({ ...hs, view: "desk", workspaceId: "", data: { ...data, workspaces: [] } }), /class="fr-welcome"/);
// Agents table actions (the old Desk hub's per-session runtime button).
assert.match(agentAction(data.sessions[2], true, true), /data-act="open-session-terminal"[\s\S]*Open terminal/);
assert.match(agentAction(data.sessions[2], true, false), /Start terminal/);
assert.match(agentAction({ ...data.sessions[2], terminalAttention: "y/n" }, true, true), /is-attn[\s\S]*Review in terminal/);
assert.match(agentAction(data.sessions[3], true, false), /data-act="reopen-session"[\s\S]*Restart run/);
assert.match(agentAction(data.sessions[1], true, false), /Reopen terminal/);
assert.equal(agentAction(data.sessions[1], false, false), "", "no terminal actions without a folder");
// Thai copy kept for the group chat composer.
assert.match(home({ ...hs, settings: { language: "th" } }), /ห้องแชทรวม/);
console.log("PASS Home: stats, attention card hooks, agents table + actions, group chat, tasks, recent, desk merge");

// ---------- Sessions ----------
// One agent status everywhere (blind test #5/#15): Running, Ready, Needs you or Offline.
assert.deepEqual(["working", "starting", "ready", "needsYou", "offline"].map(sessionShortState),
  ["Running", "Running", "Ready", "Needs you", "Offline"]);
const ss = { ...base, view: "sessions", sessionId: "j", logs: [], logFor: "", worktreeStatus: {}, modelCatalog: {} };
const sp = sessionsPage(ss);
assert.match(sp, /class="ss-row is-on" data-act="session" data-id="j" aria-current="true"/);
assert.equal((sp.match(/class="ss-row[^"]*" data-act="session"/g) || []).length, 4, "only this project's sessions are listed");
assert.match(sp, /<h1>Jackal<\/h1><span class="status">/);
assert.match(sp, /role="tab" id="ss-tab-overview" data-act="session-tab" data-id="overview" aria-selected="true"/);
assert.match(sp, /data-id="worktree"/, "a worktree session gets the Worktree tab");
assert.match(sp, /id="logs"[\s\S]*id="session-board-messages"/, "Overview shows the transcript and board messages");
assert.match(sp, /class="hm-mi|class="ss-mi switch-session" data-act="choose-session"/);
for (const tab of ["transcript", "board", "worktree"]) assert.match(sessionsPage({ ...ss, sessionTab: tab }), new RegExp(`data-tab="${tab}"`));
assert.doesNotMatch(sessionsPage({ ...ss, sessionTab: "board" }), /id="logs"/);
assert.match(sessionsPage({ ...ss, sessionId: "k", sessionTab: "worktree" }), /data-tab="overview"/, "no worktree: falls back to Overview");
assert.match(sessionsPage({ ...ss, sessionId: "k" }), /Stop run|In-App Terminal|Open terminal/);
assert.match(sessionsPage({ ...ss, workspaceId: "s", data: { ...data, sessions: [] } }), /No session selected[\s\S]*New session/);
console.log("PASS Sessions: list, short states, detail tabs, menu, empty");
