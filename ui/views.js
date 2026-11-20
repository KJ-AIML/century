import {
  icon,
  esc,
  approvalOrigin,
  projectStages,
  statuses,
  kinds,
  modes,
  mood,
  statusPill,
  stageName,
  avatar,
  ago,
  time,
  btn,
  noItems,
} from "./visuals.js";
import { signalHistory } from "./signals.js";
import { attentionItems, attentionRow, attentionView, isGlobal, realProjects } from "./portfolio.js";

export const workspace = (s) =>
  s.data.workspaces.find((w) => w.id === s.workspaceId);
export const sessions = (s) =>
  s.data.sessions.filter((x) => x.workspaceId === s.workspaceId);
const sessionNameOrder = new Intl.Collator(undefined, {numeric:true, sensitivity:"base"});
export const alphabeticalSessions = (s) => sessions(s).sort((a, b) =>
  sessionNameOrder.compare(a.name, b.name) || a.id.localeCompare(b.id));
export const tasks = (s) =>
  s.data.tasks.filter((x) => x.workspaceId === s.workspaceId);

// Older snapshots only recorded a session's current focus. A v3 snapshot
// explicitly distinguishes that focus from the tasks a session participates in.
export function taskGroups(s) {
  const roster = alphabeticalSessions(s);
  const groups = new Map(tasks(s).map(task => [task.id, []]));
  const links = s.data.participants ?? roster.map(session => ({taskId: session.taskId, sessionId: session.id}));
  const joinedTasks = new Map();
  for (const {taskId, sessionId} of links) {
    if (!groups.has(taskId)) continue;
    if (!joinedTasks.has(sessionId)) joinedTasks.set(sessionId, new Set());
    joinedTasks.get(sessionId).add(taskId);
  }
  for (const session of roster) {
    for (const id of joinedTasks.get(session.id) || []) groups.get(id).push(session);
  }
  return groups;
}

function peopleSummary(peers) {
  if (!peers.length) return "No participants";
  return peers.slice(0, 2).map(peer => peer.name).join(", ") +
    (peers.length > 2 ? " +" + (peers.length - 2) : "");
}

function sharedTaskPanel(s, cards, roster, messages) {
  const workflow = projectStages(s.data,s.workspaceId);
  const finalStages = new Set(workflow.filter(row => row.done).map(row => row.stage));
  const groups = taskGroups(s);
  const ordered = sortNew(cards);
  const shared = ordered.filter(task => groups.get(task.id).length >= 2);
  const task = shared.find(task => !finalStages.has(task.stage)) || shared[0];
  if (!task) {
    const existing = ordered.find(card => !finalStages.has(card.stage));
    const needsSession = roster.length < 2;
    const title = needsSession
      ? (roster.length ? "Add a second session" : workspace(s)?.folderless ? "Link a session to this project" : "Start a session in this folder")
      : (existing ? "Bring your sessions onto a task" : "Give your sessions a shared task");
    const hint = needsSession
      ? (workspace(s)?.folderless ? "Link an existing terminal, or attach a folder to launch a coding tool." : "Launch a coding tool or link a terminal. Two sessions can use the same tool and checkout.")
      : "Choose the participants who should receive questions on this task.";
    const action = needsSession ? addSession() : existing
      ? btn("Choose participants", "task-people", {id: existing.id, cls: "button primary", glyph: "chat"})
      : btn("Create a task", "new-task", {cls: "button primary", glyph: "plus"});
    return `<section class="shared-work getting-started"><div class="shared-label">${icon("chat",16)} Shared work</div>
      <h2>${title}</h2><p>${esc(hint)}</p>${action}</section>`;
  }
  const members = groups.get(task.id);
  const names = members.slice(0, 3).map(person => person.name).join(", ");
  const memberNames = names + (members.length > 3 ? " +" + (members.length - 3) : "");
  const posts = messages.filter(message => message.taskId === task.id);
  const latest = posts.find(message => message.kind === "question" || message.kind === "reply") || posts[0];
  const parent = latest?.replyTo && posts.find(message => message.id === latest.replyTo && message.kind === "question");
  const exchange = parent ? [parent, latest] : latest ? [latest] : [];
  const label = parent ? "Latest exchange" : latest?.kind === "question" ? "Latest question"
    : latest?.kind === "reply" ? "Latest reply" : "Conversation";
  const preview = exchange.map(message => {
    const author = namedSession(s, message.sessionId)?.name || message.author;
    const to = namedSession(s, message.recipientId);
    const verb = message.kind === "question" ? "asked " + (to?.name || "the group")
      : message.kind === "reply" ? "replied" : "posted";
    return `<div class="exchange-turn"><span class="exchange-point" aria-hidden="true"></span>
      <div><span class="exchange-byline"><strong>${esc(author)}</strong> ${esc(verb)}</span>
      <p>${esc(message.body)}</p></div></div>`;
  }).join("");
  const target = exchange[0]?.id;
  const extra = shared.length - 1;
  return `<section class="shared-work" aria-labelledby="shared-title">
    <div class="shared-intro"><div class="shared-label">${icon("chat",16)} Shared task ${stageName(task.stage,workflow)}</div>
      <h2 id="shared-title">${esc(task.title)}</h2>${task.goal ? `<p class="shared-goal">${esc(task.goal)}</p>` : ""}
      <div class="shared-people" title="${esc(members.map(person => person.name).join(", "))}">
        <span class="shared-avatars">${members.slice(0,3).map(person => avatar(person.provider,"tiny")).join("")}</span>
        <span>${esc(memberNames)}</span></div>
      <div class="shared-actions">${btn("Open conversation","task",{id:task.id,cls:"button primary open-conversation",tail:"arrow",
        attrs:target ? 'data-at="'+esc(target)+'"' : ""})}
      ${extra ? actionLink("Open task board","nav","board") : ""}</div>
    </div>
    <div class="exchange-preview"><h3>${label}</h3>
      ${preview || '<p class="exchange-empty">Open the thread to ask a participant a question or share a file reference.</p>'}</div>
  </section>`;
}
const namedSession = (s, id) => s.data.sessions.find((x) => x.id === id);
const namedTask = (s, id) => s.data.tasks.find((x) => x.id === id);
export const requests = (s) => {
  const sample = !isGlobal(s) && Boolean(workspace(s)?.sample);
  const scope = new Set(
    s.data.workspaces
      .filter((w) => Boolean(w.sample) === sample)
      .map((w) => w.id),
  );
  const agents = new Set(
    s.data.sessions.filter((x) => scope.has(x.workspaceId)).map((x) => x.id),
  );
  return s.data.requests.filter(
    (x) => agents.has(x.sessionId) && ["pending", "sending"].includes(x.status),
  );
};
const currentRequests = (s) =>
  requests(s).filter(
    (r) => namedSession(s, r.sessionId)?.workspaceId === s.workspaceId,
  );
const actionLink = (label, action, view) =>
  btn(label, action, {
    cls: "text-button",
    tail: "right",
    attrs: view ? 'data-view="' + view + '"' : "",
  });
const safe = (value, map, fallback = "") =>
  Object.hasOwn(map, value) ? value : fallback;
function badge(kind) {
  return (
    '<span class="kind ' +
    safe(kind, kinds, "note") +
    '">' +
    esc(kinds[kind] || kind) +
    "</span>"
  );
}
function sortNew(list) {
  return [...list].sort(
    (a, b) =>
      (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0) || (b.seq || 0) - (a.seq || 0),
  );
}

export function rail(s) {
  const w = workspace(s);
  const global = isGlobal(s), real = realProjects(s.data);
  const projectMap = new Map(real.map(project => [project.id,project.name]));
  const roster = global ? s.data.sessions.filter(peer => projectMap.has(peer.workspaceId)).sort((a,b) =>
    sessionNameOrder.compare(a.name,b.name) || sessionNameOrder.compare(projectMap.get(a.workspaceId),projectMap.get(b.workspaceId))) : alphabeticalSessions(s);
  const names = {
    projects: ["Projects", "stack"],
    overview: ["Overview", "overview"],
    inbox: ["Needs you", "inbox"],
    board: ["Task board", "board"],
    sessions: ["Sessions", "terminal"],
  };
  const waiting = attentionItems(s.data,!global && Boolean(w?.sample)).owner.length;
  return {
    ws:
      '<button class="switch" data-act="workspace-menu" aria-label="Switch workspace"><span class="ws-ico">' +
      icon("folder", 19) +
      '</span><span class="switch-text"><strong>' +
      esc(global ? "Switch project" : w?.name || "Choose project") +
      "</strong><small>" +
      (global ? real.length + (real.length === 1 ? " project" : " projects") : w?.sample ? "Sample workspace" : w?.folderless ? "No folder attached" : "Local workspace") +
      "</small></span>" +
      icon("chevrons", 14) +
      "</button>",
    nav: Object.entries(names).filter(([id]) => !global || ["projects","inbox"].includes(id))
      .map(
        ([id, [name, glyph]]) =>
          '<button data-act="nav" data-view="' +
          id +
          '" class="nav-item ' +
          (s.view === id ? "current" : "") +
          '" ' +
          (s.view === id ? 'aria-current="page"' : "") +
          ">" +
          icon(glyph, 18) +
          "<span>" +
          name +
          "</span>" +
          (id === "inbox" && waiting
            ? '<span class="nav-count">' + waiting + "</span>"
            : "") +
          "</button>",
      )
      .join(""),
    peers: roster.length
      ? roster
          .slice(0, 12)
          .map(
            (x) =>
              '<button data-act="session" data-id="' +
              esc(x.id) +
              '" class="rail-peer ' +
              (s.view === "sessions" && s.sessionId === x.id
                ? "selected"
                : "") +
              '" ' + (s.view === "sessions" && s.sessionId === x.id ? 'aria-current="page" ' : "") + 'title="' +
              esc((global ? projectMap.get(x.workspaceId) + " · " : "") + x.name + " · " + (statuses[x.status] || x.status)) +
              '">' + avatar(x.provider, "rail-terminal") + '<span class="rail-peer-copy"><span class="rail-peer-name">' + esc(x.name) +
              '</span><span class="rail-peer-state"><i class="light ' +
              mood(x.status) + '"></i><span class="rail-peer-caption">' + esc((global ? projectMap.get(x.workspaceId) + " · " : "") + (statuses[x.status] || x.status)) + "</span></span></span></button>",
          )
          .join("") + (roster.length > 12 ? btn("All " + roster.length + " sessions", "choose-session", {cls:"text-button",tail:"right"}) : "")
      : '<span class="rail-note">No sessions yet</span>',
    crumbs:
      (s.view === "projects" ? icon("stack",16) + "<strong>All projects</strong>" :
        btn("Projects","nav",{cls:"crumb-projects",glyph:"stack",attrs:'data-view="projects"'}) + icon("right",12) +
        (global ? "" : "<span>" + esc(w?.name || "Project") + "</span>" + icon("right",12)) +
        "<strong>" + esc(names[s.view]?.[0] || "Overview") + "</strong>"),
  };
}
function head(title, detail, buttons = "") {
  return (
    '<div class="page-head"><div><h1>' +
    esc(title) +
    "</h1>" +
    (detail ? '<div class="page-detail">' + detail + "</div>" : "") +
    '</div><div class="actions">' +
    buttons +
    "</div></div>"
  );
}
function addSession() {
  return btn("New session", "new-session", {
    cls: "button primary",
    glyph: "plus",
  });
}
function signalPanel(s, roster, needs, messages) {
  const sample = Boolean(workspace(s)?.sample);
  const {history, start, end} = signalHistory(roster, messages, s.data.requests, sample, Date.now(), s.data.signalLogBins);
  const paused = s.motionOff || s.systemReduced;
  const motion = s.systemReduced ? "Reduced motion is enabled in Windows" : paused ? "Play motion" : "Pause motion";
  const controls = `<div class="monitor-controls"><details class="signal-help" data-expand="signal-hour">
    <summary class="monitor-range" title="How activity is counted">${icon("waves", 14)} ${sample ? "Recorded hour" : "Past hour"}</summary>
    <div><strong>${esc(time(start) + " – " + time(end))}</strong><p>Each column covers five minutes. A dot is a recorded transcript entry, message sent or received, request, or status update. Each column shows up to eight.</p></div></details>
    <button type="button" class="motion-switch" data-act="motion" aria-label="${motion}" title="${motion}" ${s.systemReduced ? "disabled" : ""}>
      ${icon(paused ? "play" : "pause", 13)}</button></div>`;
  const channels = roster.slice(0, 6).map(session => {
    const task = namedTask(s, session.taskId);
    const pending = needs.filter(request => request.sessionId === session.id && (!request.runId || request.runId === session.runId));
    const prompt = pending.find(request => request.status === "pending") || pending[0];
    const stateLabel = prompt?.status === "pending" ? "Needs your approval" : prompt ? "Awaiting confirmation"
      : statuses[session.status] || statuses.unknown;
    const bins = history.get(session.id);
    const count = bins.reduce((sum, n) => sum + n, 0);
    const hint = session.name + ". " + stateLabel + ". " + count + (count === 1 ? " event" : " events") + " in the displayed hour. Open session.";
    return `<button type="button" class="channel" data-act="session" data-id="${esc(session.id)}" data-state="${esc(session.status)}"
      title="${esc(hint)}" aria-label="${esc(hint)}">
      ${avatar(session.provider,"station-terminal")}
      <span class="channel-caption"><strong>${esc(session.name)}</strong><small>${esc(task?.title || modes[session.mode] || session.provider)}</small></span>
      <span class="channel-state ${prompt ? "amber" : mood(session.status)}"><i class="light ${prompt ? "amber" : mood(session.status)}"></i>${esc(stateLabel)}</span>
      <span class="history-plot" aria-hidden="true">${bins.map(n => `<i data-level="${Math.min(8,n)}" style="--dots:${Math.min(8,n)}"></i>`).join("")}</span>
      <span class="channel-open" aria-hidden="true">${icon("right",14)}</span></button>`;
  }).join("");
  return `<section class="monitor" aria-label="Session activity"><header class="monitor-head">
      <h2>Sessions <span class="section-count">${roster.length}</span></h2>${roster.length ? controls : ""}</header>
    ${roster.length ? `<div class="channels">${channels}</div>`
      : '<p class="monitor-empty">Sessions you launch or link in this folder will appear here.</p>'}
    ${roster.length > 6 ? `<div class="monitor-more">${actionLink("View all " + roster.length + " sessions", "choose-session")}</div>` : ""}
  </section>`;
}

function attention(s, needs) {
  if (!needs.length) {
    const elsewhere = attentionItems(s.data,Boolean(workspace(s)?.sample)).owner.filter(item=>item.project.id!==s.workspaceId).length;
    const status = elsewhere
      ? "<strong>This workspace is clear.</strong> " +
        (elsewhere === 1 ? "One request is waiting in another workspace." : elsewhere + " requests are waiting in other workspaces.")
      : "<strong>All caught up.</strong> No requests need your response in this workspace.";
    return `<section class="queue-clear" aria-label="Request status">${icon(elsewhere ? "inbox" : "check", 17)}
      <span>${status}</span>${actionLink("Open inbox", "nav", "inbox")}</section>`;
  }
  const ordered = [...needs].sort((a, b) =>
    Number(a.status === "sending") - Number(b.status === "sending") || a.createdAt - b.createdAt);
  const r = ordered[0], {session:agent,task} = approvalOrigin(s.data,r);
  const sending = r.status === "sending";
  const excerpt = String(r.detail || "").trim().split(/\r?\n/, 1)[0];
  const title = sending ? "Awaiting confirmation" : "Needs your review";
  return `<section class="attention-card" data-request-id="${esc(r.id)}" ${sending ? "" : "data-active"} aria-labelledby="attention-title">
    <div class="request-emblem" aria-hidden="true">${icon(sending ? "clock" : "prompt", 20)}</div>
    <div class="request-copy"><div class="request-state-line"><strong>${title}</strong><span class="state-space"></span>
      <time>${esc(ago(r.createdAt))}</time>${needs.length > 1 ? actionLink("All " + needs.length + " requests", "nav", "inbox") : ""}</div>
      <h2 id="attention-title">${esc(r.label)}</h2>
      <div class="request-origin">${btn(agent?.name || "Session", "session", {id: r.sessionId, cls: "origin-link"})}
        ${task ? '<span aria-hidden="true">/</span>' + btn(task.title, "task", {id: task.id, cls: "origin-link"}) : ""}</div>
      ${excerpt ? `<div class="request-excerpt">${icon("terminal", 13)}<code>${esc(excerpt)}</code></div>` : ""}
    </div>
    <button type="button" class="button attention-button" data-act="request" data-id="${esc(r.id)}" ${sending ? "" : 'data-beam="attention" data-active'}>
      <span>${sending ? "View request" : "Review request"}</span>${icon("arrow", 15)}${sending ? "" : '<i data-beam-bloom aria-hidden="true"></i>'}</button>
  </section>`;
}
const eventIcons = {question:"ask", reply:"corner", decision:"branch", result:"check", handoff:"corner", note:"chat", reference:"link"};
function activityRow(s, m) {
  const task = namedTask(s, m.taskId), recipient = namedSession(s, m.recipientId);
  const author = namedSession(s, m.sessionId)?.name || m.author;
  const kind = safe(m.kind, kinds, "note");
  return `<button class="activity-row" data-act="task" data-id="${esc(m.taskId)}" data-at="${esc(m.id)}">
    <span class="event-icon ${kind}" aria-hidden="true">${icon(eventIcons[kind], 17)}</span>
    <span class="activity-text"><span class="activity-title">${esc(task?.title)}</span>
      <span class="activity-summary">${esc(m.body)}</span></span>
    <span class="activity-route"><span class="sr-only">${esc(kinds[kind])} from </span>${esc(author)}${recipient
      ? ' <span class="address-arrow" aria-label="to">→</span> ' + esc(recipient.name) : ""}</span>
    <time>${esc(ago(m.createdAt))}</time>${icon("right", 12)}
  </button>`;
}

export function overview(s) {
  const w = workspace(s), cards = tasks(s), needs = currentRequests(s);
  const roster = alphabeticalSessions(s);
  const pending = attentionItems(s.data,Boolean(w?.sample));
  const questionsForPeople = [...pending.owner.filter(item=>item.kind==="input"),...pending.external].filter(item=>item.project.id===s.workspaceId);
  const localQuestions = questionsForPeople.length ? '<div class="workspace-questions">'+questionsForPeople.map(attentionRow).join("")+'</div>' : "";
  const finalStages = new Set(projectStages(s.data,s.workspaceId).filter(row=>row.done).map(row=>row.stage));
  const open = cards.filter(task => !finalStages.has(task.stage)).length;
  const taskIds = new Set(cards.map(task => task.id));
  const recent = s.data.overviewWorkspace === s.workspaceId ? s.data.overviewMessages : s.data.messages;
  const allMessages = sortNew(recent.filter(m => taskIds.has(m.taskId)));
  const questions = s.feedFilter === "questions";
  const messages = (questions ? allMessages.filter(m => m.kind === "question") : allMessages).slice(0, 5);
  const counts = `<span class="overview-summary">${w?.sample ? 'Sample workspace<i></i>' : ''}${roster.length} ${w?.sample ? "recorded " : ""}${roster.length === 1 ? "session" : "sessions"}<i></i>${open} open ${open === 1 ? "task" : "tasks"}</span>`;
  const checkout = w?.sample ? "" : (w?.path || "");
  const guide = btn("Quick start","quick-start",{cls:"text-button guide-link",glyph:"guide"});
  const mainAction = w?.sample ? btn("Open your folder","new-workspace",{cls:"button top-new",glyph:"folder-plus"})
    : btn("New task","new-task",{cls:"button top-new",glyph:"plus"});
  return `<div class="overview">
    ${head(w?.name || "Workspace", counts + (checkout ? `<span class="checkout-path" title="${esc(checkout)}">${icon("folder", 13)} ${esc(checkout)}</span>` : ""),
      guide + (w?.folderless ? btn("Attach folder","attach-project",{id:w.id,cls:"button",glyph:"folder"}) : "") + mainAction)}
    <div class="workspace-activity">${needs.length ? attention(s, needs) : ""}${localQuestions}
      ${sharedTaskPanel(s, cards, roster, allMessages)}
      ${!needs.length && !questionsForPeople.some(item=>item.row.target==="you") ? attention(s, needs) : ""}
      ${signalPanel(s, roster, needs, allMessages)}</div>
    <section class="board-feed" aria-labelledby="feed-title">
      <header class="feed-head"><h2 id="feed-title">Recent posts</h2>
        <div class="feed-filters" role="group" aria-label="Filter board conversations">
          <button data-act="feed-filter" data-filter="all" aria-pressed="${!questions}">Latest</button>
          <button data-act="feed-filter" data-filter="questions" aria-pressed="${questions}">Questions</button>
        </div>${actionLink("Open board", "nav", "board")}</header>
      <div class="updates-list">${messages.length ? messages.map(m => activityRow(s, m)).join("")
        : noItems(questions ? "No questions yet" : "No conversations yet", "Open a task to post a question or a file reference.")}</div>
    </section></div>`;
}
export function inbox(s) {
  return attentionView(s);
}
export function board(s) {
  const workflow = projectStages(s.data,s.workspaceId);
  const cards = sortNew(tasks(s));
  const latest = new Map();
  for (const m of s.data.messages) {
    if (!latest.has(m.taskId) || m.createdAt >= latest.get(m.taskId).createdAt) latest.set(m.taskId, m);
  }
  const groups = taskGroups(s);
  const list = s.boardLayout === "list";
  const tabs = `<div class="board-toolbar"><div class="layout-switch" role="group" aria-label="Task layout">
    <button data-act="board-layout" data-layout="board" aria-pressed="${!list}">${icon("board", 15)}Board</button>
    <button data-act="board-layout" data-layout="list" aria-pressed="${list}">${icon("list", 15)}List</button>
    </div></div>`;
  const title = head("Task board", esc(workspace(s)?.name) + " · " + cards.length +
    (cards.length === 1 ? " task" : " tasks"), btn("New task","new-task",{cls:"button primary",glyph:"plus"}));
  function people(card) {
    const peers = groups.get(card.id) || [];
    const names = peers.map(peer => peer.name).join(", ");
    return `<span class="card-foot" title="${esc(names || 'No participants')}"><span class="mini-avatars" aria-hidden="true">${peers.slice(0,3).map(x => avatar(x.provider,"tiny")).join("")}</span>
      <span>${esc(peopleSummary(peers))}</span></span>`;
  }
  if (list) {
    const items = cards.map(c => `<button class="board-list-row" data-act="task" data-id="${esc(c.id)}">
      <span class="board-list-title"><strong>${esc(c.title)}</strong><small>${esc(c.goal)}</small></span>
      ${stageName(c.stage,workflow)}${people(c)}${icon("right",14)}</button>`).join("");
    return title + tabs + `<div class="board-list">
      ${cards.length ? '<div class="board-list-head"><span>Task</span><span>Status</span><span>Participants</span></div>' + items : noItems("No tasks yet", "Create a task to start a conversation.")}</div>`;
  }
  const columns = workflow.map(({stage:id, label}) => {
    const col = cards.filter(c => c.stage === id);
    const body = col.map(c => {
      const message = latest.get(c.id);
      return `<button type="button" draggable="true" data-act="task" data-id="${esc(c.id)}" class="task-card">
        <strong>${esc(c.title)}</strong>${c.goal ? "<p>" + esc(c.goal) + "</p>" : ""}
        ${message ? '<span class="card-conversation">' + badge(message.kind) + '<span>' + esc(message.body) + '</span></span>' : ""}
        ${people(c)}</button>`;
    }).join("");
    return `<section class="column" data-stage="${esc(id)}" aria-label="${esc(label)}">
      <div class="column-head">${stageName(id,workflow)}<span class="count">${col.length}</span>
        ${btn("", "new-task", {cls:"icon-button", glyph:"plus", title:"New task in " + label, attrs:'data-stage="' + esc(id) + '"'})}</div>
      <div class="column-cards">${body || '<div class="col-empty">No tasks</div>'}</div></section>`;
  }).join("");
  return title + tabs + '<div class="kanban workflow-board">' + columns + '</div>';
}
export function sessionBoardRows(s, chosen) {
  const localTasks = new Map(tasks(s).map(task => [task.id, task]));
  const groups = taskGroups(s);
  const joined = [...localTasks.values()].filter(task =>
    groups.get(task.id).some(member => member.id === chosen.id));
  const joinedIds = new Set(joined.map(task => task.id));
  const hasInbox = s.inboxFor === chosen.id;
  const matches = s.data.messages.filter(message => {
    if (!localTasks.has(message.taskId)) return false;
    if (message.sessionId === chosen.id) return Boolean(message.recipientId);
    if (hasInbox) return false;
    return message.recipientId === chosen.id ||
      (!message.recipientId && joinedIds.has(message.taskId) && !message.replyTo);
  });
  const rows = new Map();
  for (const message of [...matches, ...(hasInbox ? s.inboxRows : [])]) {
    if (!localTasks.has(message.taskId)) continue;
    const key = message.id ?? JSON.stringify([message.taskId, message.createdAt, message.author, message.body]);
    rows.set(key, message);
  }
  const memberships = joined.map(task => {
    const count = groups.get(task.id).length;
    return `<button type="button" class="session-team-task" data-act="task" data-id="${esc(task.id)}">
      ${icon("card", 14)}<strong>${esc(task.title)}</strong><small>${count} ${count === 1 ? "participant" : "participants"}</small></button>`;
  }).join("");
  const messages = sortNew([...rows.values()]).slice(0, 8).map(message => {
    const recipient = namedSession(s, message.recipientId);
    const audience = recipient?.name || (message.replyTo ? "Task thread" : "Everyone on task");
    return `<button class="peer-post" data-act="task" data-id="${esc(message.taskId)}">
      <span class="peer-post-meta">${badge(message.kind)}<time>${esc(ago(message.createdAt))}</time></span>
      <strong>${esc(localTasks.get(message.taskId).title)}</strong><span class="peer-excerpt">${esc(message.body)}</span>
      <small>${esc(message.author)} ${icon("arrow",11)} ${esc(audience)}</small></button>`;
  }).join("");
  return (memberships ? `<div class="console-groups"><h2>${icon("board",16)}Task conversations</h2>${memberships}</div>` : "") +
    `<h2>${icon("chat",17)}Board messages</h2>${messages || '<p class="small-empty">No board messages for this session yet.</p>'}`;
}

export function sessionsPage(s) {
  const roster = sessions(s);
  const chosen = roster.find(session => session.id === s.sessionId);
  const w = workspace(s);
  if (!chosen) {
    return head("Sessions", esc(w?.name), addSession()) +
      '<section class="console-empty">' + noItems("No session selected",
        roster.length ? "Choose a session in this workspace." : "Start a session or link an existing terminal.") +
      (roster.length ? btn("Switch session", "choose-session", {cls:"button"}) : "") + '</section>';
  }
  const task = namedTask(s, chosen.taskId);
  const pending = requests(s).filter(request => request.sessionId === chosen.id && request.runId === chosen.runId);
  const managed = chosen.mode === "managed";
  const canStop = managed && !["stopped", "failed", "offline"].includes(chosen.status);
  const canSend = managed && ["ready", "review"].includes(chosen.status);
  const stateName = statuses[chosen.status] || chosen.status;
  const switcher = roster.length > 1
    ? btn("Switch session", "choose-session", {cls:"button switch-session",tail:"chevrons"})
    : "";
  const taskLine = task ? `<button class="console-task" data-act="task" data-id="${esc(task.id)}" title="Current focus">
    ${icon("card",15)}<span>${esc(task.title)}</span>${icon("right",12)}</button>` : "";
  const locator = chosen.mode === "linked" ? `<div class="linked-locator">${icon("link")}
    <div><small>Original terminal or IDE</small><strong>${esc(chosen.locator || "Location unavailable")}</strong></div>
    ${btn("Copy", "copy-locator", {cls:"button compact",id:chosen.id,glyph:"copy"})}</div>` : "";
  const approvals = pending.map(r => `<div class="session-request">${icon("inbox",17)}
    <div><small>${r.status === "sending" ? "Awaiting confirmation" : "Needs your review"}</small>
    <strong>${esc(r.label)}</strong></div>${btn(r.status === "sending" ? "View" : "Review", "request", {
      cls:"button review-button", id:r.id, tail:"right",
    })}</div>`).join("");
  const boardMessages = `<aside class="console-board" id="session-board-messages" aria-label="Board messages for this session">${sessionBoardRows(s, chosen)}</aside>`;
  const composer = managed ? `<form class="composer live-composer" data-form="prompt"
    data-session="${esc(chosen.id)}" data-run="${esc(chosen.runId)}">
    <label class="sr-only" for="prompt">Message this run</label>
    <textarea id="prompt" name="text" rows="2" required maxlength="16000" data-draft="prompt-${esc(chosen.runId)}"
      placeholder="${canSend ? "Message this run…" : "This run is " + esc(stateName.toLowerCase()) + "."}"></textarea>
    <div class="compose-foot"><small>Ctrl + Enter to send</small>
    <button class="button primary compact" ${canSend ? "" : "disabled"}>${icon("send",14)}Send</button></div></form>` : "";
  return `<div class="console-page">
    <header class="console-identity">
      <div class="console-portrait">${avatar(chosen.provider, "hero-terminal")}</div>
      <div class="console-heading"><div class="console-byline"><span>${esc(chosen.provider)} · ${esc(modes[chosen.mode] || "Session")}</span>
        <i aria-hidden="true"></i>${statusPill(chosen.status)}</div>
        <h1>${esc(chosen.name)}</h1>
        <div class="console-context">${taskLine}
          <span class="console-path" title="${esc(w?.path)}">${icon("folder",14)}<span>${esc(w?.path)}</span></span></div>
      </div><div class="console-actions">${switcher}
      ${btn("Board connection", "session-connection", {id: chosen.id, cls: "button", glyph: "link"})}
      ${canStop ? btn("Stop run", "stop-session", {id:chosen.id,cls:"text-button",glyph:"stop"}) : ""}</div>
    </header>
    ${locator}${approvals}
    <div class="console-work with-posts"><section class="transcript" aria-label="Session transcript">
      <header class="transcript-cap"><span>${icon("terminal",17)}Transcript</span>
        <small>${esc(chosen.status === "unknown" ? "Activity unknown" : ago(chosen.updatedAt))}</small></header>
      <div id="logs" class="log-list" data-scroll="log-${esc(chosen.id)}"></div>${composer}
    </section>${boardMessages}</div></div>`;
}
export function logRows(s) {
  if (s.logFor !== s.sessionId)
    return '<div class="empty compact-empty">Loading session activity…</div>';
  if (!s.logs.length)
    return '<div class="empty compact-empty">No activity recorded for this session.</div>';
  return s.logs.map(row => {
    const role = String(row.role || "system");
    const speaker = role === "agent" || role === "user";
    return `<div class="log-row ${speaker ? "log-message" : "log-event"}">
      <span class="log-mark" aria-hidden="true">${icon(speaker ? (role === "user" ? "send" : "prompt") : "terminal", 14)}</span>
      <div class="log-entry"><div class="log-meta"><strong>${esc(role)}</strong><time>${esc(time(row.createdAt))}</time></div>
      <pre>${esc(row.body)}</pre></div></div>`;
  }).join("");
}
function excerpt(body) {
  const text = String(body || "").replace(/\s+/g, " ").trim();
  return text.length > 120 ? text.slice(0, 117) + "…" : text;
}

export function draftKey(taskId, questionId) {
  return questionId ? "reply-" + JSON.stringify([taskId, questionId]) : "message-" + taskId;
}

function taskComposer(s, task, roster) {
  const question = s.replyTargets?.get(task.id);
  const key = draftKey(task.id, question?.id);
  const replyBar = question ? `<div class="reply-target">${icon("corner", 15)}
    <div><strong>Replying to ${esc(question.author)}</strong><p>${esc(excerpt(question.body))}</p></div>
    ${btn("", "cancel-reply", {id:task.id,cls:"icon-button",glyph:"x",title:"Cancel reply"})}</div>` : "";
  const address = question ? "" : `<label><span class="sr-only">Message kind</span>
    <select name="kind" data-draft="kind-${esc(task.id)}">
    ${Object.entries(kinds).filter(([kind]) => !["handoff","reply"].includes(kind))
      .map(([kind,label])=>`<option value="${kind}">${label}</option>`).join("")}</select></label>
    <label class="recipient"><span class="sr-only">Addressed session</span>
    <select name="recipientId" data-draft="to-${esc(task.id)}"><option value="">Everyone on task</option>
    ${roster.map(person=>`<option value="${esc(person.id)}">${esc(person.name)}</option>`).join("")}</select></label>`;
  return `<form class="composer card-composer" data-form="message" data-task="${esc(task.id)}" data-reply="${esc(question?.id)}">
    ${replyBar}<label class="sr-only" for="message">${question ? "Reply to question" : "Post to task"}</label>
    <textarea id="message" name="body" rows="2" required maxlength="12000" data-draft="${esc(key)}"
      placeholder="${question ? "Write your reply…" : "Add a note or ask a session…"}"></textarea>
    <div class="compose-foot">${address}
      <button class="button primary compact">${icon("send",13)}${question ? "Post reply" : "Post"}</button></div></form>`;
}

export function drawer(s, t) {
  const roster = alphabeticalSessions(s), members = taskGroups(s).get(t.id) || [];
  const project = workspace(s);
  const stageOptions = projectStages(s.data,t.workspaceId).map(({stage:value,label}) =>
    `<option value="${esc(value)}" ${value === t.stage ? "selected" : ""}>${esc(label)}</option>`).join("");
  const names = members.map(person => `<button class="person" data-act="session" data-id="${esc(person.id)}"
    title="Open ${esc(person.name)}">${avatar(person.provider,"tiny")}${esc(person.name)}</button>`).join("");
  return `<div class="drawer-top"><span>${icon("card")}Task card · ${esc(project?.name)}</span>
    ${btn("", "close-sheet", {cls:"icon-button",glyph:"x",title:"Close task"})}</div>
    <div class="sheet-scroll" data-scroll="task-${esc(t.id)}">
      <div class="drawer-title"><h2>${esc(t.title)}</h2><label class="stage-control"><span class="sr-only">Task stage</span>
        <select data-change="move" data-task="${esc(t.id)}">${stageOptions}</select></label></div>
      ${t.goal ? `<p class="task-goal">${esc(t.goal)}</p>` : ""}
      <section class="task-members" aria-label="Task participants">
        <div class="members-heading"><h3>Participants</h3><span class="count">${members.length}</span>
        ${btn("Manage", "manage-members", {id:t.id,cls:"text-button",title:"Manage task participants"})}</div>
        <div class="participants">${names || '<span class="muted">No sessions have joined this task.</span>'}</div></section>
      <div class="drawer-actions">${project?.folderless && !project.sample ? btn("Attach folder","attach-project",{id:project.id,glyph:"folder"}) :
        project?.path && !project.sample ? btn("Open terminal","task-terminal",{cls:"button primary",id:t.id,glyph:"terminal"}) : ""}
        ${members.length ? btn("Ask a participant","investigate",{cls:"button",id:t.id,glyph:"ask"}) : ""}
        ${btn("Continue with…","handoff",{cls:"button",id:t.id,glyph:"arrow"})}
        ${btn("Copy context","copy-context",{cls:"button",id:t.id,glyph:"copy"})}
        ${btn("Copy task ID","copy-task-id",{cls:"text-button",id:t.id})}</div>
      <div class="thread-head">${icon("chat", 15)}<h3>Conversation</h3></div><div id="thread"></div></div>
    ${taskComposer(s, t, roster)}`;
}

function handoffRecord(message) {
  const context = typeof message.handoffContext === "string" ? message.handoffContext : "";
  if (!context) return "";
  const delivery = {pending:"Pending delivery",sent:"Sent to session",copied:"Prepared to copy",sample:"Sample handoff",failed:"Delivery failed"};
  const outcome = Object.hasOwn(delivery, message.handoffDelivery) ? delivery[message.handoffDelivery] : "Delivery unknown";
  return `<details class="handoff-record" data-expand="${esc(message.id)}"><summary data-focus="handoff-${esc(message.id)}">
    ${icon("right",13)}<strong>Handoff context</strong><span>${outcome}</span></summary><pre>${esc(context)}</pre></details>`;
}

function providerSubmission(message) {
  const values = [
    [message.queuedCount, "queued"],
    [message.deliveredCount, "submitted"],
    [message.uncertainCount, "unconfirmed"],
  ].filter(([count]) => Number.isInteger(count) && count > 0);
  return values.length ? `<small class="delivery-summary">Provider turns · ${values.map(([n,label])=>n+" "+label).join(" · ")}</small>` : "";
}

export function threadRows(s, t) {
  if (s.threadFor !== t.id) return '<div class="empty compact-empty">Loading conversation…</div>';
  if (!s.thread.length) return noItems("Start the conversation", "Ask a question or share a file with the participants.");
  const questions = new Map(s.thread.filter(m => m.kind === "question").map(m => [m.id,m]));
  return s.thread.map(message => {
    const from = namedSession(s, message.sessionId), to = namedSession(s, message.recipientId);
    const parent = questions.get(message.replyTo);
    const audience = message.inputTarget ? (message.inputTarget === "you" ? "You" : message.inputTarget) :
      to?.name || (message.replyTo ? parent?.author || "Task thread" : "Everyone on task");
    const quote = parent ? `<button class="reply-quote" data-act="jump-question" data-id="${esc(parent.id)}">
      ${icon("corner",13)}<span><strong>Reply to ${esc(parent.author)}</strong><small>${esc(excerpt(parent.body))}</small></span></button>`
      : message.replyTo ? '<small class="reply-origin">Reply to an earlier question</small>' : "";
    const raw = String(message.body || "").trimEnd(), duplicate = String(message.handoffContext || "").trimEnd();
    const body = duplicate && raw.endsWith(duplicate) ? raw.slice(0,-duplicate.length).trimEnd() : raw;
    const reply = message.inputAnswerId ? '<span class="to-name">Response recorded</span>' : message.kind === "question" && message.id ? btn("Reply", "reply-question", {
      id:message.id, cls:"text-button", glyph:"corner", title:"Reply to "+String(message.author || "the question"),
      attrs:'aria-label="Reply to '+esc(message.author)+' about '+esc(excerpt(message.body))+'"',
    }) : "";
    return `<article class="message" data-message="${esc(message.id)}" tabindex="-1">
      <div class="message-meta">${from ? avatar(from.provider,"tiny") : '<span class="human-initial">'+esc((message.author || "?").charAt(0))+'</span>'}
        <strong>${esc(message.author)}</strong><time>${esc(ago(message.createdAt))}</time></div>
      <div class="message-badges">${badge(message.kind)}<span class="to-name">${icon("arrow",12)}${esc(audience)}</span></div>
      ${quote}${body ? '<p>'+esc(body)+'</p>' : ""}${handoffRecord(message)}
      <div class="thread-actions">${reply}${providerSubmission(message)}</div></article>`;
  }).join("");
}
export function startupError(error) {
  return (
    '<div class="start-error">' +
    icon("terminal", 27) +
    "<h1>Century desktop</h1><p>" +
    esc(error) +
    "</p>" +
    btn("Try again", "retry", { cls: "button" }) +
    "</div>"
  );
}
