import { ago, avatar, btn, esc, icon, modes, mood, projectStages, statuses } from "./visuals.js";

const amount = (n, singular, plural = singular + "s") => n + " " + (n === 1 ? singular : plural);
const orderedNames = new Intl.Collator(undefined, {numeric:true, sensitivity:"base"});
export const realProjects = data => data.workspaces.filter(project => !project.sample)
  .sort((a,b) => orderedNames.compare(a.name,b.name) || a.id.localeCompare(b.id));
export function isGlobal(s) {
  return s.view === "projects" || (s.view === "inbox" && s.inboxGlobal);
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
  const byAge = (a,b) => Number(a.row.status === "sending") - Number(b.row.status === "sending")
    || a.row.createdAt - b.row.createdAt || String(a.row.id).localeCompare(String(b.row.id));
  return {owner:owner.sort(byAge),external:external.sort(byAge)};
}

export function attentionRow(item) {
  const {kind, row, project, session, task} = item;
  const approval = kind === "approval", external = !approval && row.target !== "you", sending = row.status === "sending";
  const label = approval ? (sending ? "Awaiting confirmation" : "Approval requested") : external ? "Waiting on " + row.target : "Question for you";
  const action = approval ? "request" : "input";
  const verb = approval ? (sending ? "View request" : "Review request") : external ? "Record response" : "Answer";
  return '<article class="portfolio-request" data-request-kind="' + kind + '" data-project="' + esc(project.id) + '">' +
    '<div class="portfolio-request-top"><span class="portfolio-request-kind ' + (approval ? "approval" : "") + '">' +
    icon(approval ? "prompt" : "chat",14) + esc(label) + '</span><time>' + esc(ago(row.createdAt)) + '</time></div>' +
    '<h3>' + esc(row.label) + '</h3><div class="portfolio-origin">' +
    [project.name, task?.title || "No recorded task", session.name].map(name => '<span>' + esc(name) + '</span>').join('<i aria-hidden="true">/</i>') +
    '</div><div class="portfolio-request-actions">' + btn(verb, action, {id:row.id,cls:"button compact",tail:"right"}) +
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
export function attentionView(s) {
  const sample = !isGlobal(s) && Boolean(s.data.workspaces.find(p => p.id === s.workspaceId)?.sample);
  const {owner,external} = attentionItems(s.data,sample);
  return '<div class="portfolio attention-page"><div class="page-head"><div><h1>Needs you</h1><div class="page-detail">' +
    (sample ? "Sample project" : "Across all your projects") + '</div></div></div>' +
    queueSection("Your queue",owner,"No approvals or questions need your response.") +
    queueSection("Waiting on others",external,"No outstanding external requests.") + '</div>';
}
function byProject(rows) {
  const result = new Map();
  for (const row of rows) {
    if (!result.has(row.workspaceId)) result.set(row.workspaceId,[]);
    result.get(row.workspaceId).push(row);
  }
  return result;
}
function projectRow(project, workflow, tasks, sessions, liveTerminals) {
  const counts = new Map();
  for (const task of tasks) counts.set(task.stage,(counts.get(task.stage)||0)+1);
  const completed = workflow.reduce((n,step) => n + (step.done ? counts.get(step.stage)||0 : 0),0);
  const sessionOrder = {working:0, waiting:1, starting:2, ready:3, connected:4, review:5};
  const people = [...sessions].sort((a,b) => (sessionOrder[a.status] ?? 6) - (sessionOrder[b.status] ?? 6) ||
    orderedNames.compare(a.name,b.name));
  const sessionTag = peer => '<button type="button" class="portfolio-person" data-act="session" data-id="' + esc(peer.id) +
    '" title="' + esc(peer.provider + " · " + (modes[peer.mode] || peer.mode || "Session")) + '">' + avatar(peer.provider,"tiny") +
    '<span>' + esc(peer.name) + '</span><i class="light ' + mood(peer.status) + '"></i><small>' +
    esc(statuses[peer.status] || peer.status || "Status unavailable") + '</small></button>';
  const stages = workflow.map(step => '<span class="portfolio-stage' + (step.done ? ' final' : '') +
    '"><i aria-hidden="true"></i>' + esc(step.label) + '<b>' + (counts.get(step.stage)||0) + '</b></span>').join("");
  const shells = tasks.filter(task => liveTerminals.has(task.id));
  const dockLinks = shells.length ? '<div class="project-terminals"><span>Open terminals</span>' +
    shells.map(task=>btn(task.title,"task-terminal",{id:task.id,cls:"text-button",glyph:"prompt",title:"Return to the terminal for " + task.title})).join("") + '</div>' : "";
  const progress = tasks.length ? '<span>' + completed + ' / ' + amount(tasks.length,"task") + ' complete</span>' +
    '<progress aria-label="' + esc(project.name + " completed tasks") + '" max="' + tasks.length + '" value="' + completed + '"></progress>' : '<span>No tasks yet</span>';
  return '<article class="portfolio-project" data-project="' + esc(project.id) + '"><div class="project-overline">' +
    '<button type="button" class="project-open" data-act="switch-workspace" data-id="' + esc(project.id) + '">' +
    '<span class="project-icon">' + icon(project.folderless ? "stack":"folder",19) + '</span><span class="project-identity"><strong>' +
    esc(project.name) + '</strong><small>' + esc(project.path || "No folder attached") + '</small></span>' + icon("right",15) + '</button>' +
    '<div class="project-progress">' + progress + '</div></div>' + '<div class="portfolio-stages" aria-label="Tasks by stage">' + stages + '</div>' + dockLinks +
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
  const total = work.reduce((n,group) => n+group.tasks.length,0);
  const roster = work.flatMap(group => group.sessions);
  const working = roster.filter(peer=>peer.status==="working").length, linked = roster.filter(peer=>peer.mode==="linked").length;
  const sampleLink = !all.length && sample ? '<aside class="portfolio-sample"><div><strong>Sample project</strong><small>Explore ' +
    esc(sample.name) + ' with recorded sessions.</small></div>' + btn("Open sample","switch-workspace",{id:sample.id,cls:"text-button",tail:"right"}) + '</aside>' : '';
  return '<div class="portfolio"><div class="page-head"><div><h1>Projects</h1><div class="page-detail">' +
    [amount(all.length,"project"),amount(total,"task"),amount(roster.length,"session"),...(roster.length ? [working+" working",linked+" linked"] : [])].join(" · ") +
    '</div></div><div class="actions">' + btn("Capture idea","capture-idea",{glyph:"card"}) +
    btn("New project","new-project",{glyph:"plus",cls:"button primary"}) + '</div></div><div class="portfolio-grid">' +
    '<div class="portfolio-main"><section class="portfolio-section" aria-label="Your projects">' + sectionTitle("Your projects",all.length) +
    (all.length ? '<div class="portfolio-project-list">' + work.map(g => projectRow(g.project,g.workflow,g.tasks,g.sessions,liveTerminals)).join("") + '</div>' :
      '<div class="portfolio-empty"><span class="project-icon">' + icon("folder-plus",24) + '</span><h3>Start your first project</h3>' +
      '<p>Give it a name and a workflow. You can attach a checkout whenever you’re ready to run a terminal.</p>' +
      btn("Create project","new-project",{cls:"button",tail:"right"}) + '</div>') + '</section>' +
    ideasSection(data,all) + sampleLink + '</div><div class="portfolio-side">' +
    queueSection("Needs you",owner,"No approvals or questions need your response.",3) +
    queueSection("Waiting on others",external,"No outstanding external requests.",2) + '</div></div></div>';
}
