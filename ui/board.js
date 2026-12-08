import { attentionItems, sessionAttention } from "./portfolio.js";
import { avatar, btn, esc, icon, sessionMark, sessionSignal, stageDistribution, stageLegend, stageName, stageTone } from "./visuals.js";

function memberStrip(members, taskId, attention) {
  if (!members.length) return btn("Add sessions", "task-people", {id:taskId, cls:"board-add-members", glyph:"plus", title:"Add participants to this task"});
  return '<div class="board-members" aria-label="Participating sessions">' + members.map(peer => {
    const {state,label} = sessionSignal(peer,attention.get(peer.id));
    let status = label;
    if (state === "working" && peer.taskId !== taskId) status = peer.taskId ? "Working on another task" : "Working in workspace";
    return `<button type="button" data-act="session" data-id="${esc(peer.id)}" class="board-member" title="${esc(peer.name + " · " + status)}">
      ${avatar(peer.provider,"tiny")}<span><strong>${esc(peer.name)}</strong><small>${sessionMark(state)}${esc(status)}</small></span></button>`;
  }).join("") + '</div>';
}

function exchangePreview(exchange, names) {
  if (!exchange) return "";
  const sender = names.get(exchange.sessionId) || exchange.author;
  const target = exchange.recipientId ? names.get(exchange.recipientId) || "Session" : "Everyone on task";
  const label = exchange.unanswered ? exchange.unanswered + (exchange.unanswered === 1 ? " open question" : " open questions") : "Latest exchange";
  return `<button type="button" class="board-exchange" data-act="task" data-id="${esc(exchange.taskId)}" data-at="${esc(exchange.questionId)}">
    <span class="exchange-label">${icon("chat",13)}${label}${icon("right",12)}</span>
    <span class="exchange-thread"><span class="exchange-route"><b>${esc(sender)}</b> <span aria-label="asked">→</span> ${esc(target)}</span>
    <span class="exchange-body">${esc(exchange.question)}</span>
    ${exchange.replyId ? `<span class="board-answer">${icon("corner",12)}<span><b>${esc(names.get(exchange.replySessionId) || exchange.replyAuthor)}</b> · ${esc(exchange.reply)}</span></span>` : ""}</span></button>`;
}

function requestPreview({kind,row,session}) {
  const approval = kind === "approval", terminal = kind === "terminal", sending = row.status === "sending", external = !approval && !terminal && row.target !== "you";
  const label = sending ? "Awaiting confirmation" : terminal ? "Terminal needs input" : external ? "Waiting on " + (row.target || "response") : approval ? "Needs your approval" : "Needs your answer";
  const verb = sending ? "View request" : terminal ? "Review in terminal" : approval ? "Review" : external ? "Record response" : "Answer";
  const act = approval ? "request" : terminal ? "open-session-terminal" : "input";
  const glyph = approval ? "prompt" : terminal ? "terminal" : "inbox";
  return `<button type="button" class="board-request${external || sending ? ' delegated' : ''}" data-act="${act}" data-id="${esc(row.id)}">
    <span class="request-label">${icon(glyph,14)}${esc(label)}</span>
    <strong>${esc(row.label)}</strong>${approval && row.detail && row.detail !== row.label ? `<span class="request-detail">${esc(row.detail)}</span>` : ""}
    <span class="request-from">${esc(session.name)}<b>${verb} ${icon("arrow",12)}</b></span></button>`;
}

export function collaborationBoard(s, {project, cards, workflow, groups}) {
  const list = s.boardLayout === "list", filter = s.boardFilter || "all";
  const scoped = s.data.boardWorkspace === s.workspaceId;
  const exchanges = new Map((scoped ? s.data.boardExchanges || [] : []).map(row => [row.taskId,row]));
  const lastPost = new Map();
  for (const post of s.data.messages) {
    const previous = lastPost.get(post.taskId);
    if (!previous || (post.seq ?? post.createdAt) >= (previous.seq ?? previous.createdAt)) lastPost.set(post.taskId,post);
  }
  const names = new Map(s.data.sessions.filter(row=>row.workspaceId === s.workspaceId).map(row=>[row.id,row.name]));
  const {owner,external} = attentionItems(s.data,Boolean(project?.sample));
  const requests = new Map(), needsOwner = new Set(), collaborators = new Set();
  for (const item of [...owner,...external]) {
    if (item.project.id !== s.workspaceId || !item.task) continue;
    if (!requests.has(item.task.id)) requests.set(item.task.id,[]);
    requests.get(item.task.id).push(item);
    if (item.row.status !== "sending" && (item.kind === "approval" || item.kind === "terminal" || item.row.target === "you")) needsOwner.add(item.task.id);
  }
  for (const members of groups.values()) for (const peer of members) collaborators.add(peer.id);
  const totals = new Map();
  for (const card of cards) totals.set(card.stage,(totals.get(card.stage) || 0) + 1);
  const completed = workflow.reduce((n,step)=>n + (step.done ? totals.get(step.stage) || 0 : 0),0);
  const distribution = stageDistribution(workflow,totals);
  const visible = cards.filter(card => filter === "needs" ? needsOwner.has(card.id) : filter === "questions" ? exchanges.get(card.id)?.unanswered > 0 : true)
    .sort((a,b) => Number(needsOwner.has(b.id)) - Number(needsOwner.has(a.id)));
  const questionCards = [...exchanges.values()].filter(item => item.unanswered > 0).length;
  const featured = visible.find(card=>exchanges.get(card.id)?.unanswered > 0) ||
    visible.find(card=>(groups.get(card.id)?.length || 0) > 1 && exchanges.has(card.id));
  let conversation = "";
  if (featured) {
    const exchange = exchanges.get(featured.id);
    const sender = names.get(exchange.sessionId) || exchange.author;
    const target = names.get(exchange.recipientId) || "Everyone on task";
    conversation = `<button type="button" class="board-lead" data-act="task" data-id="${esc(featured.id)}" data-at="${esc(exchange.questionId)}">
      <span class="lead-symbol" aria-hidden="true">${icon("chat",21)}</span><span class="lead-copy"><small>${exchange.unanswered ? "Open question" : "Shared conversation"} <i>/</i> ${esc(sender)} → ${esc(target)}</small>
      <strong>${esc(exchange.question)}</strong></span><span class="lead-open">Open thread ${icon("arrow",15)}</span></button>`;
  }
  const tabs = [["all","All tasks",cards.length],["needs","Needs you",needsOwner.size],["questions","Open questions",scoped ? questionCards : "…"]];
  const canInstallSkill = Boolean(project?.path && !project.sample && !project.folderless);
  const controls = `<div class="workboard-controls"><div class="workboard-filters" role="group" aria-label="Filter tasks">${tabs.map(([id,label,n]) =>
    `<button type="button" data-act="board-filter" data-filter="${id}" aria-pressed="${filter===id}">${esc(label)} <span${id!=="all" && n>0 ? " data-nonzero" : ""}>${n}</span></button>`).join("")}</div>
    <div class="layout-switch" role="group" aria-label="Task layout">${["board","list"].map(layout =>
      `<button data-act="board-layout" data-layout="${layout}" aria-pressed="${(layout === "list") === list}">${icon(layout,14)}${layout === "list" ? "List" : "Board"}</button>`).join("")}</div>
      ${canInstallSkill ? btn("Install board skill","install-board-skill",{id:project.id,cls:"button",glyph:"terminal",title:"Install century-board SKILL.md into .agents/skills and .claude/skills"}) : ""}
      ${visible.length ? btn("Open desk","task",{id:visible[0].id,cls:"button board-open-desk",glyph:"open",title:"Read a card beside its participants and evidence"}) : ""}
      ${btn("New task","new-task",{cls:"button primary",glyph:"plus"})}</div>`;
  const header = `<header class="workboard-head"><div class="workboard-heading"><span class="workboard-project">${icon("folder",14)}${esc(project?.name || "Project")}</span><h1>Task board</h1>
    <p>${completed} of ${cards.length} tasks complete <i>·</i> ${collaborators.size} participating session${collaborators.size===1?"":"s"}</p></div>
    ${distribution ? '<figure class="board-meter"><figcaption>Tasks by stage</figcaption>'+distribution+'<div class="portfolio-stages">'+stageLegend(workflow,totals)+'</div></figure>' : ''}</header>`;
  function cardView(card) {
    const members = groups.get(card.id) || [], ask = requests.get(card.id) || [];
    const memberAttention = sessionAttention(ask.filter(item=>item.kind === "approval" || item.kind === "terminal" || item.row.target === "you"));
    const post = lastPost.get(card.id);
    const update = post && post.kind !== "question" && post.kind !== "reply" ? `<button type="button" class="board-exchange board-update" data-act="task" data-id="${esc(card.id)}" data-at="${esc(post.id)}">
      <span class="exchange-label">${icon("chat",13)}Latest post${icon("right",12)}</span><span class="exchange-route">${esc(names.get(post.sessionId) || post.author)}</span><span class="exchange-body">${esc(post.body)}</span></button>` : "";
    return `<article class="work-card ${list ? "list-card" : "task-card"}${needsOwner.has(card.id)?" needs-owner":""}" data-id="${esc(card.id)}" ${list ? "" : 'draggable="true"'}>
      <div class="board-card-core">${list ? stageName(card.stage,workflow) : ""}
      <div class="board-card-head"><button type="button" class="${list ? "board-list-row" : "board-card-title"}" data-act="task" data-id="${esc(card.id)}">${esc(card.title)}</button>
      ${btn(list ? "Copy brief" : "Brief","copy-task-brief",{id:card.id,cls:"board-card-brief",glyph:"copy",title:"Copy agent brief & board commands for "+card.title})}</div>
      ${card.goal ? `<p class="board-goal">${esc(card.goal)}</p>` : ""}
      ${memberStrip(members,card.id,memberAttention)}
      ${ask.length ? '<div class="board-requests">'+ask.map(requestPreview).join("")+'</div>' : ""}</div>
      ${exchangePreview(exchanges.get(card.id),names) || update}</article>`;
  }
  const byStage = new Map(workflow.map(step=>[step.stage,[]]));
  for (const card of visible) byStage.get(card.stage)?.push(card);
  let body;
  if (!visible.length && filter !== "all") body = `<div class="workboard-empty">${icon("check",20)}<h2>${filter === "needs" ? "No tasks need your response" : scoped ? "No open peer questions" : "Loading conversations…"}</h2>${btn("Show all tasks","board-filter",{cls:"text-button",attrs:'data-filter="all"'})}</div>`;
  else if (list) body = visible.length ? '<div class="workboard-list">'+visible.map(cardView).join("")+'</div>' :
    '<div class="workboard-empty"><h2>No tasks yet</h2>'+btn("Create a task","new-task",{cls:"button",glyph:"plus"})+'</div>';
  else body = '<div class="kanban workflow-board">' + workflow.map(step=>{
    const {stage,label} = step;
    const lane = byStage.get(stage);
    return `<section class="column" data-stage="${esc(stage)}" data-tone="${stageTone(step)}" aria-label="${esc(label)}"><div class="column-head">${stageName(stage,workflow)}<span class="count">${lane.length}</span>
      ${btn("", "new-task", {cls:"icon-button", glyph:"plus", title:"New task in " + label, attrs:'data-stage="' + esc(stage) + '"'})}</div>
      <div class="column-cards">${lane.length ? lane.map(cardView).join("") : btn("Add task","new-task",{cls:"lane-add",glyph:"plus",attrs:'data-stage="' + esc(stage) + '"'})}</div></section>`;
  }).join("") + '</div>';
  return '<div class="workboard">'+header+conversation+controls+body+'</div>';
}
