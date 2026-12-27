import assert from "node:assert/strict";
import { overview, inbox, board, sessionsPage, rail, drawer, threadRows, taskGroups, draftKey } from "../ui/views.js";
import { dialogContent } from "../ui/dialogs.js";
import { newTaskSubmission, messageSubmission } from "../ui/forms.js";
import { signalHistory, bucketMs } from "../ui/signals.js";
import { sessionAttention } from "../ui/portfolio.js";
import { sessionSignal } from "../ui/visuals.js";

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
const signalSession = {id:"peer",runId:"now",status:"working"};
const asks = sessionAttention(["then","now"].map(runId=>({session:signalSession,kind:"input",row:{runId}})));
assert.equal(asks.get("peer").row.runId,"now");
assert.equal(sessionSignal(signalSession,asks.get("peer")).state,"needsYou");
assert.equal(sessionSignal({status:"waiting"}).state,"needsYou", "one status: waiting on an approval is Needs you");
assert.match(view, /data-request-id="old"/);
assert.match(view, /All 3 requests/);
assert.match(view, /&lt;review&gt;/);
assert.doesNotMatch(view, /data-id="elsewhere"/);
assert.match(inbox(state), /data-id="elsewhere"/);
assert.match(view, /Claude · Data.*?→.*?Claude · UI/);
assert.match(view, /Needs you · approval/);
assert.match(view, /class="history-plot"/);
assert.doesNotMatch(view, /\b(RUN|WAIT|REVIEW)\b|<canvas|data-act="session" data-id="c"/);
assert.match(overview({...state, feedFilter: "questions"}), /Which file\?/);
assert.doesNotMatch(overview({...state, feedFilter: "questions"}), /src\/data\.rs/);
assert.match(board(state), /src\/data\.rs/);
const peerPreview = {...state,data:{...state.data,boardWorkspace:"one",boardExchanges:[{taskId:"task",questionId:"q1",sessionId:"a",recipientId:"b",question:"Which file?",unanswered:1}]}};
assert.match(board(peerPreview), /1 open question[\s\S]*Which file\?/);
assert.doesNotMatch(board(peerPreview), /Latest post/);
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
assert.match(rail(localConsole).peers, /agent-face[^>]* alt="[^"]* · Claude"/);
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
assert.match(overview({...state,data:{...state.data,sessions:[]}}),/Start a session in this folder/);
assert.match(overview({...state,data:{...state.data,sessions:[localConsole.data.sessions[0]]}}),/Add a second session/);
assert.match(overview(state),/Choose participants/);
console.log("PASS request scope, conversation filtering, board layouts, real and sample signal counts");

const people = [
  {id:"c1", name:"Claude 1", provider:"Claude", workspaceId:"one", taskId:"focus", mode:"linked", status:"connected"},
  {id:"c2", name:"Claude 2", provider:"Claude", workspaceId:"one", taskId:"focus", mode:"managed", status:"ready"},
  {id:"cx", name:"Codex 1", provider:"Codex", workspaceId:"one", mode:"managed", status:"ready"},
  {id:"g", name:"Grok 1", provider:"Grok", workspaceId:"one", mode:"linked", status:"unknown"},
  {id:"other", name:"Foreign session", provider:"Codex", workspaceId:"two", mode:"linked", status:"unknown"},
];
const question = {id:"q", taskId:"share", kind:"question", sessionId:"c1", recipientId:"c2", author:"Claude 1", body:"Does <retry> reuse its ID?", createdAt:2, queuedCount:1, deliveredCount:2};
const reply = {id:"a", taskId:"share", kind:"reply", sessionId:"c2", recipientId:"c1", replyTo:"q", author:"Claude 2", body:"Reuse the same ID.", createdAt:3};
const groupNote = {id:"note",taskId:"share",kind:"note",sessionId:"cx",recipientId:null,author:"Codex 1",body:"The shared test now passes.",createdAt:4};
const foreign = {id:"foreign",taskId:"other-task",kind:"note",sessionId:"other",recipientId:"c1",author:"Foreign session",body:"Private foreign message",createdAt:6};
const peerOnly = {id:"private",taskId:"share",kind:"note",sessionId:"cx",recipientId:"g",author:"Codex 1",body:"For Grok only",createdAt:5};
const shared = {id:"share",workspaceId:"one",title:"Queue contract",stage:"in_progress",goal:"Reuse an ID."};
const collaboration = {
  ...state, view:"sessions", sessionId:"c1", taskId:"share", threadFor:"share", thread:[question,reply,groupNote],
  data:{...state.data,sessions:people,tasks:[shared,{id:"focus",workspaceId:"one",title:"Other focus",stage:"open"},{id:"other-task",workspaceId:"two",title:"Private foreign task",stage:"open"}],
    participants:[...["c1","c2","cx","other","c1"].map(sessionId=>({taskId:"share",sessionId})),{taskId:"focus",sessionId:"c1"}],
    messages:[question,reply,groupNote,foreign,peerOnly],requests:[]},
};
assert.deepEqual(taskGroups(collaboration).get("share").map(s=>s.id),["c1","c2","cx"]);
const legacyData = {...collaboration.data};
delete legacyData.participants;
assert.deepEqual(taskGroups({...collaboration,data:legacyData}).get("focus").map(s=>s.id),["c1","c2"]);
for (const layout of ["board","list"]) {
  const rendered = board({...collaboration,boardLayout:layout});
  for (const name of ["Claude 1","Claude 2","Codex 1"]) assert.ok(rendered.includes("<strong>"+name+"</strong>"));
  assert.doesNotMatch(rendered, /Foreign session/);
}
const sharedOverview = overview(collaboration);
assert.match(sharedOverview, /class="button primary open-conversation" data-act="task" data-id="share"\s+data-at="q"/);
assert.match(sharedOverview, /Latest exchange[\s\S]*Claude 1<\/strong> asked Claude 2[\s\S]*Does &lt;retry&gt; reuse its ID\?[\s\S]*Claude 2<\/strong> replied[\s\S]*Reuse the same ID/);
assert.doesNotMatch(sharedOverview, /Private foreign/);
assert.match(dialogContent({...collaboration,dialog:{type:"quick-start"}}), /Everyone on task[\s\S]*Board connection/);
const laterQuestion = {...question,id:"other-question",body:"Which build recorded that?",createdAt:50};
const scoped = overview({...collaboration,data:{...collaboration.data,overviewWorkspace:"one",overviewMessages:[question,reply,laterQuestion]}});
assert.match(scoped,/Latest question[\s\S]*Which build recorded that\?/);
assert.doesNotMatch(scoped,/Latest exchange/);
const taskDrawer = drawer(collaboration,shared);
assert.match(taskDrawer, /class="members-heading"><h3>Participants<\/h3><span class="count">3/);
assert.match(taskDrawer, /data-act="manage-members" data-id="share"/);
assert.match(taskDrawer, /data-act="copy-task-brief" data-id="share"/);
assert.match(taskDrawer, /data-act="copy-task-brief" data-id="share"[^>]+data-session="c1"/);
assert.doesNotMatch(taskDrawer, /<option value="reply">/);
const manager = dialogContent({...collaboration,dialog:{type:"members",id:"share"}});
assert.match(manager, /data-id="c2"[^>]+data-joined="false"/);
assert.match(manager, /data-id="g"[^>]+data-joined="true"/);
assert.doesNotMatch(manager, /Foreign session/);
const newTask = dialogContent({...collaboration,dialog:{type:"new-task"}});
assert.equal((newTask.match(/name="participantIds"/g)||[]).length,4);
const fields=new FormData();
fields.set("title"," New shared task ");fields.set("stage","open");
for(const id of ["c1","c2","cx"])fields.append("participantIds",id);
assert.deepEqual(newTaskSubmission(fields,"one"),{workspaceId:"one",title:"New shared task",goal:"",stage:"open",participantIds:["c1","c2","cx"]});
const nickname=dialogContent({...collaboration,dialog:{type:"new-session",mode:"managed"}});
assert.match(nickname,/Nickname \(optional\)/);assert.doesNotMatch(nickname,/name="name" required|Queue tests/);
// Codex in New session: In Century offers its terminal (default) or no terminal with approval
// cards, shown while Codex is the tool; Native terminal lists Codex too.
const codexNew=dialogContent({...collaboration,defaultProvider:"Codex",dialog:{type:"new-session",mode:"managed"}});
assert.match(codexNew,/<fieldset class="codex-run"><legend>How Codex runs<\/legend>/);
assert.match(codexNew,/name="codexRun" value="terminal" checked> <span><strong>In Century terminal<\/strong>/);
assert.match(codexNew,/name="codexRun" value="cards"> <span><strong>No terminal, approvals as cards<\/strong>/);
assert.match(dialogContent({...collaboration,defaultProvider:"Claude",dialog:{type:"new-session",mode:"managed"}}),/<fieldset class="codex-run" hidden>/);
assert.match(dialogContent({...collaboration,dialog:{type:"new-session",mode:"native"}}),/<option value="Codex"/);
assert.doesNotMatch(dialogContent({...collaboration,dialog:{type:"new-session",mode:"native"}}),/codex-run/);
const codexTh=dialogContent({...collaboration,settings:{...collaboration.settings,language:"th"},defaultProvider:"Codex",dialog:{type:"new-session",mode:"managed"}});
assert.match(codexTh,/Codex รันแบบไหน[\s\S]*เทอร์มินัลใน Century[\s\S]*ไม่มีเทอร์มินัล อนุมัติผ่านการ์ด/);
const sessionPage=sessionsPage(collaboration);
assert.match(sessionPage, /class="session-team-task" data-act="task" data-id="share"/);
assert.match(sessionPage, /The shared test now passes/);assert.match(sessionPage,/Everyone on task/);
assert.doesNotMatch(sessionPage,/For Grok only|Private foreign/);
assert.match(sessionPage,/data-act="session-connection" data-id="c1"/);
const durable=sessionsPage({...collaboration,inboxFor:"c1",inboxRows:[reply,groupNote,foreign]});
assert.match(durable,/The shared test now passes/);assert.doesNotMatch(durable,/Private foreign/);
const pastMembership={...collaboration,data:{...collaboration.data,participants:[]},inboxFor:"c1",inboxRows:[groupNote]};
assert.match(sessionsPage(pastMembership),/The shared test now passes/);
assert.doesNotMatch(sessionsPage(pastMembership),/class="session-team-task"/);
assert.match(dialogContent({...collaboration,dialog:{type:"connection",context:"$env:DEMO = '<value>'",hint:"Claude 1"}}),/Board connection instructions[\s\S]*&lt;value&gt;/);
const thread=threadRows(collaboration,shared);
assert.match(thread,/data-act="reply-question" data-id="q"/);
assert.match(thread,/data-act="jump-question" data-id="q"/);
assert.match(thread,/Reply to Claude 1[\s\S]*Does &lt;retry&gt; reuse its ID\?/);
assert.match(thread,/Sent to agent · 1 waiting · 2 delivered/);
assert.doesNotMatch(thread,/2 answers|2 replies/);
const replyDraft=drawer({...collaboration,replyTargets:new Map([["share",question]])},shared);
assert.match(replyDraft,/Replying to Claude 1/);assert.match(replyDraft,/data-reply="q"/);
assert.doesNotMatch(replyDraft,/name="recipientId"|name="kind"/);
assert.notEqual(draftKey("share","q"),draftKey("share"));
const codePost="    cargo test\n\n";
const post=new FormData();post.set("body",codePost);post.set("kind","note");post.set("recipientId","g");
assert.deepEqual(messageSubmission(post,"share"),{taskId:"share",kind:"note",body:codePost,recipientId:"g"});
assert.deepEqual(messageSubmission(post,"share","q"),{taskId:"share",body:codePost,replyTo:"q"});
post.set("body"," \n  ");assert.throws(()=>messageSubmission(post,"share"),/Write a message/);
console.log("PASS membership, same-provider peers, multi-select task creation, group inbox, reply routing and connection instructions");
