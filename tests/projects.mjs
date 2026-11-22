import assert from "node:assert/strict";
import {attentionItems, projects, attentionView} from "../ui/portfolio.js";
import {board, drawer, overview, rail, threadRows} from "../ui/views.js";
import {dialogContent,searchRows} from "../ui/dialogs.js";
import {newProjectSubmission,newTaskSubmission} from "../ui/forms.js";
import {approvalOrigin, projectStages} from "../ui/visuals.js";

const w1 = {id:"a",name:"Store API",path:"C:\\dev\\store-api",sample:false,folderless:false};
const w2 = {id:"b",name:"Notes",path:"",sample:false,folderless:true};
const sample = {id:"s",name:"Retry Lab",path:"",sample:true};
const stageRows = [
  {workspaceId:"a",stage:"shipped",position:1,label:"Shipped",done:true},
  {workspaceId:"a",stage:"draft",position:0,label:"Investigate <retry>",done:false},
];
const cards = [
  {id:"original",workspaceId:"a",title:"Retry job",stage:"draft"},
  {id:"later",workspaceId:"a",title:"Later focus",stage:"shipped"},
  {id:"notes",workspaceId:"b",title:"Notes index",stage:"done"},
  {id:"fake",workspaceId:"s",title:"Sample-only card",stage:"review"},
];
const peers = [
  {id:"ac",workspaceId:"a",name:"Codex 1",provider:"Codex",mode:"managed",status:"working",runId:"ra",taskId:"later"},
  {id:"bc",workspaceId:"b",name:"Codex 1",provider:"Codex",mode:"linked",status:"unknown",runId:"rb",taskId:"notes"},
  {id:"sc",workspaceId:"s",name:"Recorded worker",provider:"Claude",mode:"sample",status:"waiting",taskId:"fake"},
];
const approvals = [
  {id:"real-approval",workspaceId:"a",taskId:"original",sessionId:"ac",runId:"ra",label:"Run the retry test",status:"pending",createdAt:2},
  {id:"no-task",workspaceId:"a",taskId:null,sessionId:"ac",runId:"ra",label:"Unassigned request",status:"pending",createdAt:4},
  {id:"sample-approval",workspaceId:"s",taskId:"fake",sessionId:"sc",runId:"rs",label:"Recorded approval",status:"pending",createdAt:1},
];
const inputs = [
  {id:"owner-q",workspaceId:"a",taskId:"original",sessionId:"ac",runId:"ra",target:"you",label:"Which retry count?",questionId:"question-a",createdAt:3},
  {id:"external-q",workspaceId:"b",taskId:"notes",sessionId:"bc",target:"Design <team>",label:"Which icon?",questionId:"question-b",createdAt:1},
  {id:"bad-scope",workspaceId:"b",taskId:"original",sessionId:"ac",target:"you",label:"Wrong project"},
];
const data = {workspaces:[sample,w2,w1],projectStages:stageRows,tasks:cards,sessions:peers,requests:approvals,inputs,
  participants:[{taskId:"original",sessionId:"ac"}],messages:[],ideas:[{id:"idea",title:"Compare retry logs <later>"}]};
const s={view:"projects",workspaceId:"s",data,thread:[],replyTargets:new Map()};
const dashboard = projects(s);
const featured = d => projects({...s,data:d}).match(/<section class="work-spotlight"[\s\S]*?<\/section>/)[0];
const dated = {...data, tasks:cards.map((t,i)=>({...t,updatedAt: (i+1)*1000}))};
assert.match(featured(dated),/Continue working[\s\S]*Retry job[\s\S]*data-act="task" data-id="original"/);
assert.match(featured({...dated, terminalTasks:["later"]}),/Open terminal[\s\S]*data-act="task-terminal" data-id="later"/);
assert.match(featured({...dated,tasks:dated.tasks.filter(t=>t.id==="notes"||t.id==="fake")}),/Last completed[\s\S]*Notes index/);
assert.match(featured({...dated,tasks:[]}),/data-act="project-board" data-id="b"/);
assert.match(featured({...dated,workspaces:[sample]}),/Start your first project[\s\S]*data-act="new-project"/);
assert.doesNotMatch(rail(s).ws,/Retry Lab/);
for (const projectFilter of ["needs-you","working"]) {
  const directory = projects({...s,projectFilter}).split('class="portfolio-project-list"')[1].split("</section>")[0];
  assert.match(directory,/data-project="a"/);
  assert.doesNotMatch(directory,/data-project="b"/);
}
assert.match(dashboard,/2 projects · 3 tasks · 2 sessions · 1 working · 1 linked/);
assert.match(dashboard,/1 \/ 2 tasks complete/);
assert.match(dashboard,/Investigate &lt;retry&gt;<b>1<\/b>/);
assert.match(dashboard,/data-act="assign-idea" data-id="idea"/);
assert.doesNotMatch(dashboard,/Sample-only|Retry Lab|Recorded approval|bad-scope/);
assert.match(dashboard,/data-project="b"[\s\S]+Waiting on Design &lt;team&gt;/);
const queue=attentionItems(data);
assert.deepEqual(queue.owner.map(x=>x.row.id),["real-approval","owner-q","no-task"]);
assert.deepEqual(queue.external.map(x=>x.row.id),["external-q"]);
assert.equal(queue.owner[0].task.id,"original");
assert.equal(queue.owner[2].task,null);
assert.equal(approvalOrigin(data,{sessionId:"ac"}).task.id,"later");
assert.equal(approvalOrigin(data,approvals[1]).task,undefined);
assert.doesNotMatch(rail(s).peers,/Recorded worker/);
assert.doesNotMatch(attentionView({...s,view:"inbox",inboxGlobal:true}),/Recorded approval/);
assert.match(attentionView({...s,view:"inbox",inboxGlobal:false}),/Recorded approval/);
const noReal={...s,data:{...data,workspaces:[sample],tasks:[cards[3]],sessions:[peers[2]],requests:[approvals[2]],inputs:[]}};
assert.match(projects(noReal),/0 projects · 0 tasks · 0 sessions/);
assert.match(projects(noReal),/Sample project[\s\S]*Open sample/);
assert.doesNotMatch(projects(noReal),/Recorded approval|Recorded worker/);
assert.match(searchRows(s,"Which retry count"),/data-act="input" data-id="owner-q"/);
assert.match(searchRows({...s,view:"overview",workspaceId:"a"},"Notes"),/data-act="search-task" data-id="notes"/);
assert.doesNotMatch(searchRows(s,"Recorded"),/Recorded approval/);
const local={...s,view:"board",workspaceId:"a"};
assert.deepEqual(projectStages(data,"a").map(x=>x.stage),["draft","shipped"]);
assert.match(board(local),/data-stage="draft" data-tone="open" aria-label="Investigate &lt;retry&gt;"/);
assert.match(board(local),/class="stage-segment" data-tone="done" style="flex-grow:1" title="Shipped · 1"/);
assert.doesNotMatch(board(local),/data-stage="done"/);
assert.match(board({...local,boardLayout:"list"}),/Shipped/);
assert.match(drawer(local,cards[0]),/data-act="task-terminal" data-id="original"/);
assert.match(drawer(local,cards[0]),/data-act="install-board-skill" data-id="a"/);
assert.match(drawer(local,cards[0]),/data-act="copy-task-brief" data-id="original"/);
assert.match(drawer(local,cards[0]),/data-act="investigate"/);
assert.doesNotMatch(drawer({...local,workspaceId:"b"},cards[2]),/data-act="task-terminal"|data-act="install-board-skill"/);
assert.doesNotMatch(drawer({...local,workspaceId:"s"},cards[3]),/data-act="task-terminal"|data-act="install-board-skill"/);
const questionsOnly={...local,data:{...data,requests:[]}};
assert.doesNotMatch(overview(questionsOnly),/All caught up/);
assert.match(overview(questionsOnly),/Which retry count/);
const dialog=(type,id,more={}) => dialogContent({...local,dialog:{type,id,...more}});
assert.match(dialog("approval","real-approval",{runId:"ra"}),/Store API[\s\S]*Retry job/);
assert.doesNotMatch(dialog("approval","no-task",{runId:"ra"}),/Later focus/);
assert.match(dialog("input","owner-q",{questionId:"question-a"}),/Asked by<\/dt><dd>Codex 1/);
assert.match(dialog("input","external-q",{questionId:"question-b"}),/Response from Design &lt;team&gt;/);
assert.doesNotMatch(dialog("input","owner-q",{questionId:"question-b"}),/data-form="input"/);
assert.match(dialog("investigate","original"),/name="recipientId"[\s\S]*value="ac"/);
assert.match(dialogContent({...local,workspaceId:"b",dialog:{type:"new-session"}}),/data-form="session" data-project="b" data-mode="linked"/);
assert.match(threadRows({...local,threadFor:"original",thread:[{id:"question-a",kind:"question",author:"Codex 1",inputTarget:"you",inputAnswerId:"a1"}]},cards[0]),/You[\s\S]*Response recorded/);
const fields=new FormData();
fields.set("name"," Research ");fields.set("stages"," Learn, Try, Ship ");
assert.deepEqual(newProjectSubmission(fields),{name:"Research",stages:["Learn","Try","Ship"]});
fields.set("stages","Check, check");
assert.throws(()=>newProjectSubmission(fields),/different name/);
fields.set("stages","");fields.set("path"," C:\\dev\\notes ");
assert.deepEqual(newProjectSubmission(fields),{name:"Research",path:"C:\\dev\\notes"});
assert.equal(newTaskSubmission(new FormData(),"a","draft").stage,"draft");
console.log("PASS project and sample isolation, real custom-stage progress, cross-project owner and external requests, stable approval origins, search, folderless sessions, task terminal and investigation actions.");
