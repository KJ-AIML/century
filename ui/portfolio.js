import { ago, btn, esc, icon, modes, projectStages, sessionMark, sessionSignal, stageDistribution, stageLegend, stageTone, stageWord } from "./visuals.js";
import { T } from "./chat-th.js";
import { exampleMenu } from "./examples.js";
import { needsView } from "./needs.js";
import { goesOn, openRequests, requestWords } from "./requests.js";
import { runWords } from "./run-request.js";
import { contextItems } from "./context-care.js";
import { failureItems } from "./failures.js";
import { swapItems } from "./swap.js";
import { planItems } from "./paused.js";
import { agentFace } from "./faces.js";
import { awayCard } from "./away.js";

const UNITS_TH = { project: "โปรเจกต์", task: "งาน", session: "เซสชัน" };
const amount = (n, unit) => n + " " + T(n === 1 ? unit : unit + "s", UNITS_TH[unit]);
const orderedNames = new Intl.Collator(undefined, {numeric:true, sensitivity:"base"});
export const realProjects = data => data.workspaces.filter(project => !project.sample)
  .sort((a,b) => orderedNames.compare(a.name,b.name) || a.id.localeCompare(b.id));
export function isGlobal(s) {
  return s.view === "projects" || s.view === "examples" || (s.view === "inbox" && s.inboxGlobal);
}

export function attentionItems(data, sample = false) {
  const projectMap = new Map(data.workspaces.filter(project => Boolean(project.sample) === sample).map(row => [row.id,row]));
  const taskMap = new Map(data.tasks.map(row => [row.id,row]));
  const sessionMap = new Map(data.sessions.map(row => [row.id,row]));
  const owner = [], external = [];
  for (const row of data.requests) {
    if (row.status !== "pending" && row.status !== "sending") continue;
    const session = sessionMap.get(row.sessionId);
    const project = projectMap.get(row.workspaceId ?? session?.workspaceId);
    if (!project || !session || session.workspaceId !== project.id) continue;
    const candidate = taskMap.get(Object.hasOwn(row, "taskId") ? row.taskId : session.taskId);
    owner.push({kind:"approval", row, project, session, task:candidate?.workspaceId === project.id ? candidate : null});
  }
  for (const row of data.inputs || []) {
    const project = projectMap.get(row.workspaceId), task = taskMap.get(row.taskId), session = sessionMap.get(row.sessionId);
    if (!project || task?.workspaceId !== project.id || session?.workspaceId !== project.id) continue;
    (row.target === "you" ? owner : external).push({kind:"input",row,project,session,task});
  }
  // Agent requests (requests.js): permission prompts, questions and terminal menus with their
  // options. A Codex approval is already listed above; a terminal with a request is not listed
  // again as "Terminal needs input".
  const prompted = new Set();
  for (const request of openRequests(data)) {
    if (request.source === "codex") continue;
    const session = sessionMap.get(request.sessionId);
    const project = projectMap.get(request.workspaceId ?? session?.workspaceId);
    if (!project || !session) continue;
    const cards = goesOn(request);
    if (!cards) prompted.add(session.id);
    const candidate = request.taskId ? taskMap.get(request.taskId) : null;
    owner.push({
      kind: "prompt",
      row: {id: request.id, label: request.spec.title, createdAt: request.createdAt, status: "pending", target: "you",
        ...(request.remote || cards ? {} : {runId: request.runId}), questionId: request.messageId || undefined},
      request, project, session, task: candidate?.workspaceId === project.id ? candidate : null,
    });
  }
  // Context care: an agent that stopped because its context is full (Restart with summary).
  const full = contextItems(data, projectMap, taskMap);
  for (const item of full) { owner.push(item); prompted.add(item.session.id); }
  // Agents that failed, are running out of their plan, or can have their work back.
  owner.push(...failureItems(data, projectMap, taskMap), ...swapItems(data, projectMap, taskMap), ...(sample ? [] : planItems(data, projectMap)));
  for (const session of data.sessions || []) {
    if (!session.terminalAttention || prompted.has(session.id)) continue;
    const project = projectMap.get(session.workspaceId);
    if (!project) continue;
    const candidate = session.taskId ? taskMap.get(session.taskId) : null;
    owner.push({
      kind: "terminal",
      row: {
        id: session.id,
        label: session.terminalAttention,
        createdAt: session.updatedAt || Date.now(),
        status: "pending",
        runId: session.runId,
        target: "you",
      },
      project,
      session,
      task: candidate?.workspaceId === project.id ? candidate : null,
    });
  }
  const byAge = (a,b) => Number(a.row.status === "sending") - Number(b.row.status === "sending")
    || a.row.createdAt - b.row.createdAt || String(a.row.id).localeCompare(String(b.row.id));
  return {owner:owner.sort(byAge),external:external.sort(byAge)};
}

export function sessionAttention(items) {
  const bySession = new Map();
  for (const item of items) {
    const {session,row} = item;
    if (row.runId && row.runId !== session.runId) continue;
    if (goesOn(item.request)) continue; // The agent goes on working.
    if (["failed", "swap", "held", "back", "plan"].includes(item.kind)) continue; // Its own status says it.
    if (!bySession.has(session.id)) bySession.set(session.id,item);
  }
  return bySession;
}

export function attentionRow(item) {
  const {kind, row, project, session, task} = item;
  const run = item.request?.spec.kind === "run";
  if (kind === "prompt") {
    return '<article class="portfolio-request" data-request-kind="prompt" data-project="' + esc(project.id) + '">' +
      '<div class="portfolio-request-top"><span class="portfolio-request-kind approval">' + icon("ask",14) + esc(run ? runWords.asks(session.name) : item.request?.spec.kind === "cards" ? requestWords.kind.cards() : requestWords.needs(session.name)) +
      '</span><time>' + esc(ago(row.createdAt)) + '</time></div><h3>' + esc(row.label) + '</h3><div class="portfolio-origin">' +
      [project.name, task?.title || T("No recorded task", "ไม่ได้ผูกกับงาน"), session.name].map(name => '<span>' + esc(name) + '</span>').join('<i aria-hidden="true">/</i>') +
      '</div><div class="portfolio-request-actions">' +
      (run ? btn(runWords.review(),"run-open",{id:row.id,cls:"button compact",tail:"right"}) : task ? btn(item.request?.spec.kind === "cards" ? requestWords.kind.cards() : T("Answer", "ตอบ"),"task",{id:task.id,cls:"button compact",tail:"right",attrs:row.questionId ? 'data-at="'+esc(row.questionId)+'"' : ""})
        : btn(T("Answer", "ตอบ"),"needs-you",{cls:"button compact",tail:"right"})) +
      btn(T("Open session", "เปิดเซสชัน"),"session",{id:session.id,cls:"text-button"}) + '</div></article>';
  }
  const approval = kind === "approval", terminal = kind === "terminal", external = !approval && !terminal && row.target !== "you", sending = row.status === "sending";
  const label = approval ? (sending ? T("Awaiting confirmation", "รอการยืนยัน") : T("Approval requested", "ขออนุญาต")) : terminal ? T("Terminal needs input", "เทอร์มินัลรอคุณตอบ") : external ? T("Waiting on ", "รอ ") + (row.target || T("response", "คำตอบ")) : T("Question for you", "คำถามถึงคุณ");
  const action = approval ? "request" : terminal ? "open-session-terminal" : "input";
  const verb = approval ? (sending ? T("View request", "เปิดดูคำขอ") : T("Review request", "ดูคำขอ")) : terminal ? T("Review in terminal", "ดูในเทอร์มินัล") : external ? T("Record response", "บันทึกคำตอบ") : T("Answer", "ตอบ");
  const glyph = approval ? "prompt" : terminal ? "terminal" : "chat";
  return '<article class="portfolio-request" data-request-kind="' + kind + '" data-project="' + esc(project.id) + '">' +
    '<div class="portfolio-request-top"><span class="portfolio-request-kind ' + (approval ? "approval" : terminal ? "terminal" : "") + '">' +
    icon(glyph,14) + esc(label) + '</span><time>' + esc(ago(row.createdAt)) + '</time></div>' +
    '<h3>' + esc(row.label) + '</h3><div class="portfolio-origin">' +
    [project.name, task?.title || T("No recorded task", "ไม่ได้ผูกกับงาน"), session.name].map(name => '<span>' + esc(name) + '</span>').join('<i aria-hidden="true">/</i>') +
    '</div><div class="portfolio-request-actions">' + btn(verb, action, {id:row.id,cls:"button compact",tail:"right"}) +
    (terminal ? btn(T("Open session", "เปิดเซสชัน"),"session",{id:session.id,cls:"text-button"}) : "") +
    (task ? btn(T("Open card", "เปิดการ์ด"),"task",{id:task.id,cls:"text-button",attrs:row.questionId ? 'data-at="'+esc(row.questionId)+'"' : ""}) : "") +
    '</div></article>';
}

function sectionTitle(title, count) {
  return '<div class="portfolio-section-head"><h2>' + esc(title) + '</h2><span class="count">' + count + '</span></div>';
}
function queueSection(title, items, none, limit = Infinity) {
  return '<section class="portfolio-section portfolio-queue" aria-label="' + esc(title) + '">' +
    sectionTitle(title,items.length) + (items.length ? items.slice(0,limit).map(attentionRow).join("") :
      '<p class="portfolio-clear">' + icon("check",15) + esc(none) + '</p>') +
    (items.length > limit ? btn(T("View all " + items.length, "ดูทั้งหมด " + items.length), "nav",{cls:"text-button portfolio-more",tail:"right",attrs:'data-view="inbox"'}) : "") + '</section>';
}
// R8: the Needs you view (list grouped per place + detail with inline actions) lives in needs.js.
export function attentionView(s) {
  return needsView(s);
}
function byProject(rows) {
  const result = new Map();
  for (const row of rows) {
    if (!result.has(row.workspaceId)) result.set(row.workspaceId,[]);
    result.get(row.workspaceId).push(row);
  }
  return result;
}

function recentWork(groups, liveTerminals) {
  let selected;
  for (const {project, workflow, tasks} of groups) {
    const stages = new Map(workflow.map(step => [step.stage, step]));
    for (const task of tasks) {
      const stage = stages.get(task.stage);
      const terminal = liveTerminals.has(task.id);
      const priority = terminal ? 2 : stage?.done ? 0 : 1;
      const updated = Number(task.updatedAt) || 0;
      if (!selected || priority > selected.priority || (priority === selected.priority && updated > selected.updated))
        selected = {project, task, stage, terminal, priority, updated};
    }
  }
  return selected;
}

function workSpotlight(groups, liveTerminals) {
  const recent = recentWork(groups, liveTerminals);
  let label, title, detail, action;
  if (recent) {
    const {project, task, stage, terminal} = recent;
    label = terminal ? T("Open terminal", "เปิดเทอร์มินัล") : stage?.done ? T("Last completed", "เสร็จล่าสุด") : T("Continue working", "ทำงานต่อ");
    title = task.title;
    detail = [project.name, stage && stageWord(stage.stage, stage.label), ago(task.updatedAt)].filter(Boolean).map(esc).join(' <span aria-hidden="true">/</span> ');
    action = btn(terminal ? T("Resume terminal", "กลับไปที่เทอร์มินัล") : T("Open task", "เปิดงาน"), terminal ? "task-terminal" : "task", {id:task.id,cls:"button spotlight-action",tail:"arrow"});
  } else {
    const project = groups[0]?.project;
    label = project ? T("Task board", "บอร์ดงาน") : T("Get started", "เริ่มต้น");
    title = project ? project.name : T("Start your first project", "เริ่มโปรเจกต์แรกของคุณ");
    detail = project ? T("Create a task to bring your sessions together.", "สร้างงานเพื่อให้เซสชันของคุณทำงานร่วมกัน") : T("Choose a folder or start with an idea.", "เลือกโฟลเดอร์ หรือเริ่มจากไอเดีย");
    action = project ? btn(T("Open board", "เปิดบอร์ด"),"project-board",{id:project.id,cls:"button spotlight-action",tail:"arrow"}) :
      btn(T("Create project", "สร้างโปรเจกต์"),"new-project",{cls:"button spotlight-action",tail:"arrow"});
  }
  return `<section class="work-spotlight" data-tone="${recent?.terminal ? "in_progress" : stageTone(recent?.stage)}" aria-labelledby="spotlight-title">
    <div class="spotlight-art" aria-hidden="true"></div>
    <div class="spotlight-copy"><div class="spotlight-label">${icon("terminal",15)}${label}</div>
    <h2 id="spotlight-title">${esc(title)}</h2><p>${detail}</p></div>${action}</section>`;
}
function projectRow(project, workflow, tasks, sessions, liveTerminals, attention) {
  const counts = new Map();
  for (const task of tasks) counts.set(task.stage,(counts.get(task.stage)||0)+1);
  const completed = workflow.reduce((n,step) => n + (step.done ? counts.get(step.stage)||0 : 0),0);
  const sessionOrder = {working:0, waiting:1, starting:2, ready:3, connected:4, review:5};
  const people = [...sessions].sort((a,b) => (sessionOrder[a.status] ?? 6) - (sessionOrder[b.status] ?? 6) ||
    orderedNames.compare(a.name,b.name));
  const sessionTag = peer => {
    const {state,label} = sessionSignal(peer,attention.get(peer.id));
    return '<button type="button" class="portfolio-person" data-act="session" data-id="' + esc(peer.id) +
    '" title="' + esc(peer.provider + " · " + (modes[peer.mode] || peer.mode || T("Session", "เซสชัน"))) + '">' + agentFace(peer, "tiny") +
    '<span>' + esc(peer.name) + '</span>' + sessionMark(state) + '<small>' + esc(label) + '</small></button>';
  };
  const stages = stageLegend(workflow,counts);
  const shells = tasks.filter(task => liveTerminals.has(task.id));
  const agentShells = sessions.filter(peer => liveTerminals.has("session:" + peer.id));
  const dockLinks = (shells.length || agentShells.length) ? '<div class="project-terminals"><span>' + T("Open terminals", "เทอร์มินัลที่เปิดอยู่") + '</span>' +
    agentShells.map(peer=>btn(peer.name,"open-session-terminal",{id:peer.id,cls:"text-button",glyph:"terminal",title:T("Open in-app terminal for ", "เปิดเทอร์มินัลใน Century ของ ") + peer.name})).join("") +
    shells.map(task=>btn(task.title,"task-terminal",{id:task.id,cls:"text-button",glyph:"prompt",title:T("Return to the terminal for ", "กลับไปที่เทอร์มินัลของ ") + task.title})).join("") + '</div>' : "";
  const progress = tasks.length ? '<span>' + T(completed + ' / ' + amount(tasks.length,"task") + ' complete', `เสร็จแล้ว ${completed} จาก ${tasks.length} งาน`) + '</span>' : '<span>' + T("No tasks yet", "ยังไม่มีงาน") + '</span>';
  return '<article class="portfolio-project" data-project="' + esc(project.id) + '"><div class="project-overline">' +
    '<button type="button" class="project-open" data-act="switch-workspace" data-id="' + esc(project.id) + '">' +
    '<span class="project-icon">' + icon(project.folderless ? "stack":"folder",19) + '</span><span class="project-identity"><strong>' +
    esc(project.name) + '</strong><small title="' + esc(project.path || T("No folder attached", "ยังไม่ได้แนบโฟลเดอร์")) + '">' + esc(project.path || T("No folder attached", "ยังไม่ได้แนบโฟลเดอร์")) + '</small></span>' + icon("right",15) + '</button>' +
    '<div class="project-progress">' + progress + '</div>' +
    (project.sample ? '' : '<button type="button" class="icon-button project-more" data-act="project-menu" data-id="' + esc(project.id) + '" title="' + T("Project actions", "คำสั่งของโปรเจกต์") + '" aria-label="' + esc(T("Actions for ", "คำสั่งของ ") + project.name) + '" aria-haspopup="menu">' + icon("dots", 15) + '</button>') + '</div>' + stageDistribution(workflow,counts) + '<div class="portfolio-stages" aria-label="' + T("Tasks by stage", "งานตามสถานะ") + '">' + stages + '</div>' + dockLinks +
    '<div class="portfolio-project-bottom"><div class="project-sessions">' +
    (people.length ? people.slice(0,3).map(sessionTag).join("") : '<span class="portfolio-no-sessions">' + T("No sessions", "ไม่มีเซสชัน") + '</span>') +
    (people.length > 3 ? btn(T("+" + (people.length - 3) + " more", "อีก " + (people.length - 3)),"project-sessions",{id:project.id,cls:"text-button",title:T("See all sessions in ", "ดูทุกเซสชันใน ") + project.name}) : "") +
    '</div>' + btn(T("Task board", "บอร์ดงาน"),"project-board",{id:project.id,cls:"text-button",tail:"right"}) + '</div></article>';
}
function ideasSection(data, projects) {
  const ideas = [...(data.ideas || [])].sort((a,b) => b.createdAt - a.createdAt);
  const rows = ideas.map(idea => '<li><span><strong>' + esc(idea.title) + '</strong><small>' + esc(ago(idea.createdAt)) + '</small></span>' +
    btn(T("Assign", "เลือกโปรเจกต์"),"assign-idea",{id:idea.id,cls:"button compact",tail:"right"}) + '</li>').join("");
  return '<section class="portfolio-section portfolio-ideas" aria-label="' + T("Unassigned ideas", "ไอเดียที่ยังไม่มีโปรเจกต์") + '">' + sectionTitle(T("Unassigned ideas", "ไอเดียที่ยังไม่มีโปรเจกต์"),ideas.length) +
    (rows ? '<ul>' + rows + '</ul>' : '<p class="portfolio-muted">' + T("Capture an idea here, then choose its project when you’re ready.", "จดไอเดียไว้ที่นี่ แล้วค่อยเลือกโปรเจกต์เมื่อพร้อม") + '</p>') +
    (ideas.length && !projects.length ? '<p class="portfolio-muted">' + T("Create your first project to give an idea a task card.", "สร้างโปรเจกต์แรกก่อน แล้วไอเดียจะกลายเป็นการ์ดงานได้") + '</p>' : '') + '</section>';
}
export function projects(s) {
  const data = s.data, all = realProjects(data), sample = data.workspaces.find(p => p.sample);
  const tasks = byProject(data.tasks), sessions = byProject(data.sessions);
  const liveTerminals = new Set(data.terminalTasks || []);
  const work = all.map(project => ({project,workflow:projectStages(data,project.id),tasks:tasks.get(project.id)||[],sessions:sessions.get(project.id)||[]}));
  const {owner,external} = attentionItems(data);
  const attention = sessionAttention(owner);
  const filter = all.length > 1 ? s.projectFilter || "all" : "all";
  const needsYou = new Set(owner.map(item => item.project.id));
  const visible = work.filter(({project,sessions}) => filter === "needs-you" ? needsYou.has(project.id) :
    filter === "working" ? sessions.some(peer => peer.status === "working") : true);
  const filters = all.length > 1 ? '<div class="directory-filters" role="group" aria-label="' + T("Filter projects", "กรองโปรเจกต์") + '">' +
    [["all",T("All","ทั้งหมด")],["needs-you",T("Needs you","รอคุณอยู่")],["working",T("Working","กำลังทำงาน")]].map(([key,label]) =>
      btn(label,"project-filter",{cls:"directory-filter",attrs:'data-filter="' + key + '" aria-pressed="' + (key === filter) + '"'})).join("") + '</div>' : '';
  const total = work.reduce((n,group) => n+group.tasks.length,0);
  const roster = work.flatMap(group => group.sessions);
  const working = roster.filter(peer=>peer.status==="working").length,
    liveSessions = roster.filter(peer=>["working","ready","connected"].includes(peer.status)).length,
    linked = roster.filter(peer=>peer.mode==="linked").length;
  const sampleLink = !all.length && sample ? '<aside class="portfolio-sample"><div><strong>' + T("Sample project", "โปรเจกต์ตัวอย่าง") + '</strong><small>' +
    T(`Explore ${esc(sample.name)} with recorded sessions.`, `ลองดู ${esc(sample.name)} ที่มีเซสชันบันทึกไว้`) + '</small></div>' + btn(T("Open sample", "เปิดตัวอย่าง"),"switch-workspace",{id:sample.id,cls:"text-button",tail:"right"}) + '</aside>' : '';
  const projBars = work.slice(0, 4).map(g => g.tasks.length);
  const maxProj = Math.max(1, ...projBars);
  const kpiProjBars = (projBars.length ? projBars : [0, 0, 0, 0]).map(n => '<i style="height:' + Math.max(20, Math.round((n / maxProj) * 100)) + '%"></i>').join("");
  const termDots = Math.min(5, liveTerminals.size);
  const kpiTermDots = Array.from({length: 5}, (_, i) => '<i' + (i < termDots ? ' class="on"' : '') + '></i>').join("");
  const activePct = roster.length ? Math.round((liveSessions / roster.length) * 100) : 0;
  const kpiStrip = '<section class="fernhill-strip" aria-label="' + T("Portfolio summary", "สรุปทุกโปรเจกต์") + '">' +
    '<div class="fernhill-kpi"><span class="kpi-label">' + T("Active projects", "โปรเจกต์ที่ใช้งาน") + '</span><div class="kpi-row"><div class="kpi-val"><strong>' + all.length + '</strong><span class="kpi-pill neutral">' + amount(total, "task") + '</span></div><span class="kpi-bars" aria-hidden="true">' + kpiProjBars + '</span></div></div>' +
    '<div class="fernhill-kpi"><span class="kpi-label">' + T("Sessions", "เซสชัน") + '</span><div class="kpi-row"><div class="kpi-val"><strong>' + roster.length + '</strong><span class="kpi-pill mint">' + T(liveSessions + " active", "ใช้งาน " + liveSessions) + '</span></div><span class="kpi-ratio" aria-hidden="true"><i style="width:' + activePct + '%"></i></span></div></div>' +
    '<div class="fernhill-kpi"><span class="kpi-label">' + T("Open terminals", "เทอร์มินัลที่เปิดอยู่") + '</span><div class="kpi-row"><div class="kpi-val"><strong>' + liveTerminals.size + '</strong><small class="kpi-sub">' + T(linked + " linked", "เชื่อมไว้ " + linked) + '</small></div><span class="kpi-dots" aria-hidden="true">' + kpiTermDots + '</span></div></div>' +
    '<div class="fernhill-kpi"><span class="kpi-label">' + T("Requests waiting", "คำขอที่รอ") + '</span><div class="kpi-row"><div class="kpi-val"><strong>' + (owner.length + external.length) + '</strong><small class="kpi-sub">' + T(owner.length + " for you", "ถึงคุณ " + owner.length) + '</small></div><span class="kpi-chips" aria-hidden="true">' + roster.slice(0,3).map((p,i)=>'<b data-chip="'+i+'">'+esc((p.name||p.provider||"?").charAt(0).toUpperCase())+'</b>').join("") + '</span></div></div>' +
  '</section>';
  return '<div class="portfolio projects-home"><div class="page-head"><div><h1>' + T("Projects", "โปรเจกต์") + '</h1><div class="page-detail">' +
    [amount(all.length,"project"),amount(total,"task"),amount(roster.length,"session"),...(roster.length ? [T(working+" working","กำลังทำงาน "+working),T(linked+" linked","เชื่อมไว้ "+linked)] : [])].join(" · ") +
    '</div></div><div class="actions">' + btn(T("Capture idea", "จดไอเดีย"),"capture-idea",{glyph:"card"}) +
    btn(T("New project", "โปรเจกต์ใหม่"),"new-project",{glyph:"plus",cls:"button primary"}) + '</div></div>' + awayCard(s,owner) + kpiStrip + '<div class="portfolio-grid">' +
    workSpotlight(work,liveTerminals) + '<div class="portfolio-main">' +
    (all.length ? '<section class="portfolio-section project-directory" aria-label="' + T("Your projects", "โปรเจกต์ของคุณ") + '"><div class="directory-toolbar">' +
      sectionTitle(T("Your projects", "โปรเจกต์ของคุณ"),visible.length) + filters + '</div><div class="portfolio-project-list">' +
      (visible.length ? visible.map(g => projectRow(g.project,g.workflow,g.tasks,g.sessions,liveTerminals,attention)).join("") :
        '<p class="portfolio-clear">' + icon("check",15) + (filter === "working" ? T("No sessions are reporting work.", "ตอนนี้ไม่มีเซสชันที่กำลังทำงาน") : T("No projects need your response.", "ไม่มีโปรเจกต์ที่รอคุณ")) + '</p>') + '</div></section>' : '') +
    ideasSection(data,all) + sampleLink + '</div><div class="portfolio-side">' +
    queueSection(T("Needs you", "รอคุณอยู่"),owner,T("No approvals or questions need your response.", "ไม่มีคำขอหรือคำถามที่รอคุณ"),3) +
    queueSection(T("Waiting on others", "รอคนอื่น"),external,T("No outstanding external requests.", "ไม่มีคำถามที่รอคนอื่นตอบ"),2) +
    '<section class="home-examples"><h2>' + T("Examples", "ตัวอย่าง") + '</h2>'+exampleMenu()+'</section></div></div></div>';
}
