import { ago, avatar, btn, esc, icon, modes, projectStages, sessionMark, sessionSignal, stageDistribution, stageLegend, stageTone } from "./visuals.js";
import { exampleMenu } from "./examples.js";
import { needsView } from "./needs.js";
import { openRequests, requestWords } from "./requests.js";
import { contextItems } from "./context-care.js";

const amount = (n, singular, plural = singular + "s") => n + " " + (n === 1 ? singular : plural);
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
    const cards = request.spec.kind === "cards";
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
    if (item.request?.spec.kind === "cards") continue; // The agent goes on working.
    if (!bySession.has(session.id)) bySession.set(session.id,item);
  }
  return bySession;
}

export function attentionRow(item) {
  const {kind, row, project, session, task} = item;
  if (kind === "prompt") {
    return '<article class="portfolio-request" data-request-kind="prompt" data-project="' + esc(project.id) + '">' +
      '<div class="portfolio-request-top"><span class="portfolio-request-kind approval">' + icon("ask",14) + esc(item.request?.spec.kind === "cards" ? requestWords.kind.cards() : requestWords.needs(session.name)) +
      '</span><time>' + esc(ago(row.createdAt)) + '</time></div><h3>' + esc(row.label) + '</h3><div class="portfolio-origin">' +
      [project.name, task?.title || "No recorded task", session.name].map(name => '<span>' + esc(name) + '</span>').join('<i aria-hidden="true">/</i>') +
      '</div><div class="portfolio-request-actions">' +
      (task ? btn(item.request?.spec.kind === "cards" ? requestWords.kind.cards() : "Answer","task",{id:task.id,cls:"button compact",tail:"right",attrs:row.questionId ? 'data-at="'+esc(row.questionId)+'"' : ""})
        : btn("Answer","needs-you",{cls:"button compact",tail:"right"})) +
      btn("Open session","session",{id:session.id,cls:"text-button"}) + '</div></article>';
  }
  const approval = kind === "approval", terminal = kind === "terminal", external = !approval && !terminal && row.target !== "you", sending = row.status === "sending";
  const label = approval ? (sending ? "Awaiting confirmation" : "Approval requested") : terminal ? "Terminal needs input" : external ? "Waiting on " + (row.target || "response") : "Question for you";
  const action = approval ? "request" : terminal ? "open-session-terminal" : "input";
  const verb = approval ? (sending ? "View request" : "Review request") : terminal ? "Review in terminal" : external ? "Record response" : "Answer";
  const glyph = approval ? "prompt" : terminal ? "terminal" : "chat";
  return '<article class="portfolio-request" data-request-kind="' + kind + '" data-project="' + esc(project.id) + '">' +
    '<div class="portfolio-request-top"><span class="portfolio-request-kind ' + (approval ? "approval" : terminal ? "terminal" : "") + '">' +
    icon(glyph,14) + esc(label) + '</span><time>' + esc(ago(row.createdAt)) + '</time></div>' +
    '<h3>' + esc(row.label) + '</h3><div class="portfolio-origin">' +
    [project.name, task?.title || "No recorded task", session.name].map(name => '<span>' + esc(name) + '</span>').join('<i aria-hidden="true">/</i>') +
    '</div><div class="portfolio-request-actions">' + btn(verb, action, {id:row.id,cls:"button compact",tail:"right"}) +
    (terminal ? btn("Open session","session",{id:session.id,cls:"text-button"}) : "") +
    (task ? btn("Open card","task",{id:task.id,cls:"text-button",attrs:row.questionId ? 'data-at="'+esc(row.questionId)+'"' : ""}) : "") +
    '</div></article>';
}

function sectionTitle(title, count) {
  return '<div class="portfolio-section-head"><h2>' + esc(title) + '</h2><span class="count">' + count + '</span></div>';
}
function queueSection(title, items, none, limit = Infinity) {
  return '<section class="portfolio-section portfolio-queue" aria-label="' + esc(title) + '">' +
    sectionTitle(title,items.length) + (items.length ? items.slice(0,limit).map(attentionRow).join("") :
      '<p class="portfolio-clear">' + icon("check",15) + esc(none) + '</p>') +
    (items.length > limit ? btn("View all " + items.length, "nav",{cls:"text-button portfolio-more",tail:"right",attrs:'data-view="inbox"'}) : "") + '</section>';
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
    label = terminal ? "Open terminal" : stage?.done ? "Last completed" : "Continue working";
    title = task.title;
    detail = [project.name, stage?.label, ago(task.updatedAt)].filter(Boolean).map(esc).join(' <span aria-hidden="true">/</span> ');
    action = btn(terminal ? "Resume terminal" : "Open task", terminal ? "task-terminal" : "task", {id:task.id,cls:"button spotlight-action",tail:"arrow"});
  } else {
    const project = groups[0]?.project;
    label = project ? "Task board" : "Get started";
    title = project ? project.name : "Start your first project";
    detail = project ? "Create a task to bring your sessions together." : "Choose a folder or start with an idea.";
    action = project ? btn("Open board","project-board",{id:project.id,cls:"button spotlight-action",tail:"arrow"}) :
      btn("Create project","new-project",{cls:"button spotlight-action",tail:"arrow"});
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
    '" title="' + esc(peer.provider + " · " + (modes[peer.mode] || peer.mode || "Session")) + '">' + avatar(peer.provider,"tiny") +
    '<span>' + esc(peer.name) + '</span>' + sessionMark(state) + '<small>' + esc(label) + '</small></button>';
  };
  const stages = stageLegend(workflow,counts);
  const shells = tasks.filter(task => liveTerminals.has(task.id));
  const agentShells = sessions.filter(peer => liveTerminals.has("session:" + peer.id));
  const dockLinks = (shells.length || agentShells.length) ? '<div class="project-terminals"><span>Open terminals</span>' +
    agentShells.map(peer=>btn(peer.name,"open-session-terminal",{id:peer.id,cls:"text-button",glyph:"terminal",title:"Open in-app terminal for " + peer.name})).join("") +
    shells.map(task=>btn(task.title,"task-terminal",{id:task.id,cls:"text-button",glyph:"prompt",title:"Return to the terminal for " + task.title})).join("") + '</div>' : "";
  const progress = tasks.length ? '<span>' + completed + ' / ' + amount(tasks.length,"task") + ' complete</span>' : '<span>No tasks yet</span>';
  return '<article class="portfolio-project" data-project="' + esc(project.id) + '"><div class="project-overline">' +
    '<button type="button" class="project-open" data-act="switch-workspace" data-id="' + esc(project.id) + '">' +
    '<span class="project-icon">' + icon(project.folderless ? "stack":"folder",19) + '</span><span class="project-identity"><strong>' +
    esc(project.name) + '</strong><small title="' + esc(project.path || "No folder attached") + '">' + esc(project.path || "No folder attached") + '</small></span>' + icon("right",15) + '</button>' +
    '<div class="project-progress">' + progress + '</div>' +
    (project.sample ? '' : '<button type="button" class="icon-button project-more" data-act="project-menu" data-id="' + esc(project.id) + '" title="Project actions" aria-label="' + esc('Actions for ' + project.name) + '" aria-haspopup="menu">' + icon("dots", 15) + '</button>') + '</div>' + stageDistribution(workflow,counts) + '<div class="portfolio-stages" aria-label="Tasks by stage">' + stages + '</div>' + dockLinks +
    '<div class="portfolio-project-bottom"><div class="project-sessions">' +
    (people.length ? people.slice(0,3).map(sessionTag).join("") : '<span class="portfolio-no-sessions">No sessions</span>') +
    (people.length > 3 ? btn("+" + (people.length - 3) + " more","project-sessions",{id:project.id,cls:"text-button",title:"See all sessions in " + project.name}) : "") +
    '</div>' + btn("Task board","project-board",{id:project.id,cls:"text-button",tail:"right"}) + '</div></article>';
}
function ideasSection(data, projects) {
  const ideas = [...(data.ideas || [])].sort((a,b) => b.createdAt - a.createdAt);
  const rows = ideas.map(idea => '<li><span><strong>' + esc(idea.title) + '</strong><small>' + esc(ago(idea.createdAt)) + '</small></span>' +
    btn("Assign","assign-idea",{id:idea.id,cls:"button compact",tail:"right"}) + '</li>').join("");
  return '<section class="portfolio-section portfolio-ideas" aria-label="Unassigned ideas">' + sectionTitle("Unassigned ideas",ideas.length) +
    (rows ? '<ul>' + rows + '</ul>' : '<p class="portfolio-muted">Capture an idea here, then choose its project when you’re ready.</p>') +
    (ideas.length && !projects.length ? '<p class="portfolio-muted">Create your first project to give an idea a task card.</p>' : '') + '</section>';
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
  const filters = all.length > 1 ? '<div class="directory-filters" role="group" aria-label="Filter projects">' +
    [["all","All"],["needs-you","Needs you"],["working","Working"]].map(([key,label]) =>
      btn(label,"project-filter",{cls:"directory-filter",attrs:'data-filter="' + key + '" aria-pressed="' + (key === filter) + '"'})).join("") + '</div>' : '';
  const total = work.reduce((n,group) => n+group.tasks.length,0);
  const roster = work.flatMap(group => group.sessions);
  const working = roster.filter(peer=>peer.status==="working").length,
    liveSessions = roster.filter(peer=>["working","ready","connected"].includes(peer.status)).length,
    linked = roster.filter(peer=>peer.mode==="linked").length;
  const sampleLink = !all.length && sample ? '<aside class="portfolio-sample"><div><strong>Sample project</strong><small>Explore ' +
    esc(sample.name) + ' with recorded sessions.</small></div>' + btn("Open sample","switch-workspace",{id:sample.id,cls:"text-button",tail:"right"}) + '</aside>' : '';
  const projBars = work.slice(0, 4).map(g => g.tasks.length);
  const maxProj = Math.max(1, ...projBars);
  const kpiProjBars = (projBars.length ? projBars : [0, 0, 0, 0]).map(n => '<i style="height:' + Math.max(20, Math.round((n / maxProj) * 100)) + '%"></i>').join("");
  const termDots = Math.min(5, liveTerminals.size);
  const kpiTermDots = Array.from({length: 5}, (_, i) => '<i' + (i < termDots ? ' class="on"' : '') + '></i>').join("");
  const activePct = roster.length ? Math.round((liveSessions / roster.length) * 100) : 0;
  const kpiStrip = '<section class="fernhill-strip" aria-label="Portfolio summary">' +
    '<div class="fernhill-kpi"><span class="kpi-label">Active projects</span><div class="kpi-row"><div class="kpi-val"><strong>' + all.length + '</strong><span class="kpi-pill neutral">' + amount(total, "task") + '</span></div><span class="kpi-bars" aria-hidden="true">' + kpiProjBars + '</span></div></div>' +
    '<div class="fernhill-kpi"><span class="kpi-label">Sessions</span><div class="kpi-row"><div class="kpi-val"><strong>' + roster.length + '</strong><span class="kpi-pill mint">' + liveSessions + ' active</span></div><span class="kpi-ratio" aria-hidden="true"><i style="width:' + activePct + '%"></i></span></div></div>' +
    '<div class="fernhill-kpi"><span class="kpi-label">Open terminals</span><div class="kpi-row"><div class="kpi-val"><strong>' + liveTerminals.size + '</strong><small class="kpi-sub">' + linked + ' linked</small></div><span class="kpi-dots" aria-hidden="true">' + kpiTermDots + '</span></div></div>' +
    '<div class="fernhill-kpi"><span class="kpi-label">Requests waiting</span><div class="kpi-row"><div class="kpi-val"><strong>' + (owner.length + external.length) + '</strong><small class="kpi-sub">' + owner.length + ' for you</small></div><span class="kpi-chips" aria-hidden="true">' + roster.slice(0,3).map((p,i)=>'<b data-chip="'+i+'">'+esc((p.name||p.provider||"?").charAt(0).toUpperCase())+'</b>').join("") + '</span></div></div>' +
  '</section>';
  return '<div class="portfolio projects-home"><div class="page-head"><div><h1>Projects</h1><div class="page-detail">' +
    [amount(all.length,"project"),amount(total,"task"),amount(roster.length,"session"),...(roster.length ? [working+" working",linked+" linked"] : [])].join(" · ") +
    '</div></div><div class="actions">' + btn("Capture idea","capture-idea",{glyph:"card"}) +
    btn("New project","new-project",{glyph:"plus",cls:"button primary"}) + '</div></div>' + kpiStrip + '<div class="portfolio-grid">' +
    workSpotlight(work,liveTerminals) + '<div class="portfolio-main">' +
    (all.length ? '<section class="portfolio-section project-directory" aria-label="Your projects"><div class="directory-toolbar">' +
      sectionTitle("Your projects",visible.length) + filters + '</div><div class="portfolio-project-list">' +
      (visible.length ? visible.map(g => projectRow(g.project,g.workflow,g.tasks,g.sessions,liveTerminals,attention)).join("") :
        '<p class="portfolio-clear">' + icon("check",15) + (filter === "working" ? "No sessions are reporting work." : "No projects need your response.") + '</p>') + '</div></section>' : '') +
    ideasSection(data,all) + sampleLink + '</div><div class="portfolio-side">' +
    queueSection("Needs you",owner,"No approvals or questions need your response.",3) +
    queueSection("Waiting on others",external,"No outstanding external requests.",2) +
    '<section class="home-examples"><h2>Examples</h2>'+exampleMenu()+'</section></div></div></div>';
}
