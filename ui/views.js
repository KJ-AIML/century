import {
  icon,
  esc,
  stages,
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

export const workspace = (s) =>
  s.data.workspaces.find((w) => w.id === s.workspaceId);
export const sessions = (s) =>
  s.data.sessions.filter((x) => x.workspaceId === s.workspaceId);
export const tasks = (s) =>
  s.data.tasks.filter((x) => x.workspaceId === s.workspaceId);
const namedSession = (s, id) => s.data.sessions.find((x) => x.id === id);
const namedTask = (s, id) => s.data.tasks.find((x) => x.id === id);
export const requests = (s) => {
  const sample = Boolean(workspace(s)?.sample);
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
const sub = (label, count, end = "") =>
  '<div class="subhead"><h2>' +
  esc(label) +
  "</h2>" +
  (count === null ? "" : '<span class="count">' + count + "</span>") +
  '<div class="sub-actions">' +
  end +
  "</div></div>";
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
      (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0),
  );
}

export function rail(s) {
  const w = workspace(s);
  const names = {
    overview: ["Overview", "overview"],
    inbox: ["Needs you", "inbox"],
    board: ["Task board", "board"],
    sessions: ["Sessions", "terminal"],
  };
  const waiting = requests(s).length;
  return {
    ws:
      '<button class="switch" data-act="workspace-menu" aria-label="Switch workspace"><span class="ws-ico">' +
      icon("folder", 19) +
      '</span><span class="switch-text"><strong>' +
      esc(w?.name || "Choose workspace") +
      "</strong><small>" +
      (w?.sample ? "Sample workspace" : "Local workspace") +
      "</small></span>" +
      icon("chevrons", 14) +
      "</button>",
    nav: Object.entries(names)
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
    peers: sessions(s).length
      ? sessions(s)
          .slice(0, 12)
          .map(
            (x) =>
              '<button data-act="session" data-id="' +
              esc(x.id) +
              '" class="rail-peer ' +
              (s.view === "sessions" && s.sessionId === x.id
                ? "selected"
                : "") +
              '" title="' +
              esc(x.name + " · " + (statuses[x.status] || x.status)) +
              '"><i class="light ' +
              mood(x.status) +
              '"></i><span>' +
              esc(x.name) +
              "</span></button>",
          )
          .join("")
      : '<span class="rail-note">No sessions yet</span>',
    crumbs:
      icon("stack", 16) +
      "<span>" + esc(w?.name || "Workspaces") + "</span>" +
      icon("right", 12) +
      "<strong>" +
      esc(names[s.view]?.[0] || "Overview") +
      "</strong>",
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
function requestRow(s, request) {
  const session = namedSession(s, request.sessionId);
  const ws = s.data.workspaces.find(w => w.id === session?.workspaceId);
  const task = namedTask(s, session?.taskId);
  const origin = [session?.name, ws?.name, task?.title].filter(Boolean).join(" · ");
  return `<div class="request-row">
    ${avatar(session?.provider)}
    <div class="row-text"><strong>${esc(request.label)}</strong><small>${esc(origin)}</small></div>
    <span class="request-age">${request.status === "sending" ? "Awaiting confirmation" : esc(ago(request.createdAt))}</span>
    ${btn(request.status === "sending" ? "View" : "Review", "request", {
      id: request.id, cls: "button review-button", tail: "right",
    })}
  </div>`;
}
function sessionRow(s, session) {
  const task = namedTask(s, session.taskId);
  return `<button class="session-row" data-act="session" data-id="${esc(session.id)}">
    ${avatar(session.provider)}
    <span class="row-text"><strong>${esc(session.name)}</strong><small>${esc(task?.title || modes[session.mode])}</small></span>
    ${statusPill(session.status)}${icon("right", 14)}
  </button>`;
}

function attention(s, needs) {
  if (!needs.length) {
    const elsewhere = requests(s).length;
    const status = elsewhere
      ? "<strong>This workspace is clear.</strong> " +
        (elsewhere === 1 ? "One request is waiting in another workspace." : elsewhere + " requests are waiting in other workspaces.")
      : "<strong>All caught up.</strong> No open requests in this workspace.";
    return `<section class="queue-clear" aria-label="Request status">
      ${icon(elsewhere ? "inbox" : "check", 17)}<span>${status}</span>
      ${actionLink("Open inbox", "nav", "inbox")}
    </section>`;
  }
  // Show the oldest unanswered request before any decision already in flight.
  const ordered = [...needs].sort((a, b) =>
    Number(a.status === "sending") - Number(b.status === "sending") || a.createdAt - b.createdAt);
  const r = ordered[0];
  const agent = namedSession(s, r.sessionId);
  const task = namedTask(s, agent?.taskId);
  const sending = r.status === "sending";
  const detail = String(r.detail || "").trim();
  const excerpt = detail.split(/\r?\n/, 1)[0];
  const queueLink = needs.length > 1
    ? actionLink("All " + needs.length + " requests", "nav", "inbox") : "";
  return `<section class="attention-card" data-request-id="${esc(r.id)}" aria-labelledby="attention-title"
      ${sending ? "" : 'data-beam="attention" data-active'}>
    <div class="attention-content">
      <div class="attention-state">${icon(sending ? "clock" : "inbox", 16)}
        ${sending ? "Awaiting confirmation" : "Needs your review"}
        <span class="attention-age">${esc(ago(r.createdAt))}</span></div>
      <h2 id="attention-title">${esc(r.label)}</h2>
      <div class="attention-origin">
        ${btn(agent?.name || "Session", "session", {id: r.sessionId, cls: "origin-link"})}
        ${task ? '<span aria-hidden="true">/</span>' + btn(task.title, "task", {id: task.id, cls: "origin-link"}) : ""}
      </div>
      ${excerpt ? `<div class="request-excerpt">${icon("terminal", 15)}<code>${esc(excerpt)}</code></div>` : ""}
      <div class="attention-actions">
        ${btn(sending ? "View request" : "Review request", "request", {id: r.id, cls: "button attention-button", tail: "arrow"})}
        ${queueLink}
      </div>
    </div>
    <div class="portrait-stage" aria-hidden="true">${avatar(agent?.provider, "portrait")}</div>
    ${sending ? "" : '<div data-beam-bloom aria-hidden="true"></div>'}
  </section>`;
}

function activityRow(s, message) {
  const task = namedTask(s, message.taskId);
  const author = namedSession(s, message.sessionId);
  const recipient = namedSession(s, message.recipientId);
  // Keep the actual session name. Two sessions can use the same provider.
  const byline = esc(message.author) + (recipient
    ? ' <span class="address-arrow" aria-label="to">→</span> ' + esc(recipient.name) : "");
  const image = author ? avatar(author.provider, "activity-avatar") : icon("chat", 22);
  return `<button class="activity-row" data-act="task" data-id="${esc(message.taskId)}">
    <span class="activity-author">${image}</span>
    <span class="activity-copy">
      <span class="activity-meta">${badge(message.kind)}<small>${esc(ago(message.createdAt))}</small></span>
      <strong class="activity-title">${esc(task?.title)}</strong>
      <span class="activity-summary">${esc(message.body)}</span>
      <span class="activity-route">${byline}</span>
    </span>
  </button>`;
}

export function overview(s) {
  const w = workspace(s);
  const roster = sortNew(sessions(s));
  const cards = tasks(s);
  const needs = currentRequests(s);
  const open = cards.filter(task => task.stage !== "done").length;
  const taskIds = new Set(cards.map(task => task.id));
  const messages = sortNew(s.data.messages.filter(m => taskIds.has(m.taskId))).slice(0, 5);
  const counts = `<span class="overview-summary">${roster.length} ${roster.length === 1 ? "session" : "sessions"}<i></i>${open} open ${open === 1 ? "task" : "tasks"}</span>`;
  const checkout = w?.sample ? "" : (w?.path || "");
  return `<div class="overview">
    ${head(w?.name || "Workspace", counts + (checkout ? `<span class="checkout-path" title="${esc(checkout)}">${icon("folder", 13)} ${esc(checkout)}</span>` : ""), addSession())}
    ${attention(s, needs)}
    <div class="overview-grid">
      <section class="overview-roster">${sub("Sessions", roster.length, actionLink("View all", "nav", "sessions"))}
        <div class="roster-list">${roster.length ? roster.slice(0, 8).map(x => sessionRow(s, x)).join("")
          : noItems("No sessions yet", "Start a session or link a terminal to this checkout.")}</div>
      </section>
      <section class="overview-activity">${sub("From the board", null, btn("", "new-task", {cls: "icon-button", glyph: "plus", title: "New task"}) + actionLink("Open board", "nav", "board"))}
        <div class="updates-list">${messages.length ? messages.map(m => activityRow(s, m)).join("")
          : noItems("No conversations yet", "Agents can share questions and file references on a task.")}</div>
      </section>
    </div></div>`;
}
export function inbox(s) {
  const rr = sortNew(requests(s));
  return (
    head(
      "Needs you",
      workspace(s)?.sample
        ? "Requests in the sample workspace"
        : "Requests across your local workspaces",
    ) +
    sub("Open requests", rr.length) +
    '<div class="panel requests">' +
    (rr.length
      ? rr.map((r) => requestRow(s, r)).join("")
      : '<div class="clear-line">' +
        icon("check") +
        "<span>Your inbox is clear.</span></div>") +
    "</div>"
  );
}
export function board(s) {
  const cards = tasks(s),
    ss = sessions(s);
  const latest = new Map();
  for (const message of s.data.messages) {
    const previous = latest.get(message.taskId);
    if (!previous || message.createdAt > previous.createdAt) latest.set(message.taskId, message);
  }
  return (
    head(
      "Task board",
      icon("board", 15) +
        "<span>" +
        cards.length +
        " " +
        (cards.length === 1 ? "task" : "tasks") +
        " in " +
        esc(workspace(s)?.name) +
        "</span>",
      btn("New task", "new-task", { cls: "button primary", glyph: "plus" }),
    ) +
    '<div class="kanban">' +
    Object.entries(stages)
      .map(([id, label]) => {
        const col = sortNew(cards.filter((x) => x.stage === id));
        return (
          '<section class="column" data-stage="' +
          id +
          '" aria-label="' +
          label +
          '"><div class="column-head">' +
          stageName(id) +
          '<span class="count">' +
          col.length +
          "</span>" +
          btn("", "new-task", {
            cls: "icon-button",
            glyph: "plus",
            title: "New task in " + label,
            attrs: 'data-stage="' + id + '"',
          }) +
          '</div><div class="column-cards">' +
          (col.length
            ? col
                .map((c) => {
                  const owners = ss.filter((x) => x.taskId === c.id);
                  const lastMsg = latest.get(c.id);
                  return (
                    '<button type="button" draggable="true" data-act="task" data-id="' +
                    esc(c.id) +
                    '" class="task-card"><strong>' +
                    esc(c.title) +
                    "</strong>" +
                    (c.goal ? "<p>" + esc(c.goal) + "</p>" : "") +
                    (lastMsg ? '<span class="card-conversation">' +
                      badge(lastMsg.kind) + '<span>' + esc(lastMsg.body) + '</span></span>' : "") +
                    '<span class="card-foot"><span class="mini-avatars">' +
                    owners
                      .slice(0, 3)
                      .map((x) => avatar(x.provider, "tiny"))
                      .join("") +
                    "</span><span>" +
                    esc(
                      owners.length
                        ? owners.length === 1
                          ? owners[0].name
                          : owners.length + " sessions"
                        : "Unassigned",
                    ) +
                    "</span>" +
                    "</span></button>"
                  );
                })
                .join("")
            : '<div class="col-empty">No tasks</div>') +
          "</div></section>"
        );
      })
      .join("") +
    "</div>"
  );
}
export function sessionsPage(s) {
  const ss = sessions(s),
    chosen = ss.find((x) => x.id === s.sessionId);
  const picker =
    '<div class="session-picker"><div class="picker-cap">Sessions <span class="count">' +
    ss.length +
    "</span></div>" +
    ss
      .map(
        (x) =>
          '<button class="picker-row ' +
          (x.id === chosen?.id ? "picked" : "") +
          '" data-act="session" data-id="' +
          esc(x.id) +
          '">' +
          avatar(x.provider, "small") +
          '<span class="row-text"><strong>' +
          esc(x.name) +
          "</strong><small>" +
          esc(x.provider) +
          '</small></span><i class="light ' +
          mood(x.status) +
          '"></i></button>',
      )
      .join("") +
    "</div>";
  let detail;
  if (!chosen)
    detail = noItems(
      "Choose a session",
      "Its activity, task, and open requests appear here.",
    );
  else {
    const task = namedTask(s, chosen.taskId),
      pending = requests(s).filter(
        (q) => q.sessionId === chosen.id && q.runId === chosen.runId,
      );
    const canStop =
      chosen.mode === "managed" &&
      !["stopped", "failed", "offline"].includes(chosen.status);
    const canSend =
      chosen.mode === "managed" && ["ready", "review"].includes(chosen.status);
    const info =
      '<div class="session-detail-head">' +
      avatar(chosen.provider) +
      '<div class="row-text"><h2>' +
      esc(chosen.name) +
      "</h2><small>" +
      esc(chosen.provider) +
      " · " +
      esc(modes[chosen.mode]) +
      "</small></div>" +
      statusPill(chosen.status) +
      (canStop
        ? btn("Stop", "stop-session", {
            id: chosen.id,
            cls: "button compact",
            glyph: "stop",
          })
        : "") +
      "</div>" +
      '<div class="session-context"><div>' +
      icon("folder", 14) +
      '<span title="' +
      esc(workspace(s)?.path) +
      '">' +
      esc(workspace(s)?.path) +
      "</span></div>" +
      (task
        ? '<button data-act="task" data-id="' +
          esc(task.id) +
          '">' +
          icon("card", 14) +
          esc(task.title) +
          icon("right", 11) +
          "</button>"
        : "") +
      "</div>";
    const composer =
      chosen.mode === "managed"
        ? '<form class="composer live-composer" data-form="prompt" data-session="' +
          esc(chosen.id) +
          '" data-run="' +
          esc(chosen.runId) +
          '"><label class="sr-only" for="prompt">Message this run</label><textarea id="prompt" rows="2" name="text" required maxlength="16000" data-draft="prompt-' +
          esc(chosen.runId) +
          '" placeholder="' +
          (canSend
            ? "Message this run…"
            : "This run is " +
              esc((statuses[chosen.status] || chosen.status).toLowerCase()) +
              ".") +
          '"></textarea><div class="compose-foot"><small>Ctrl + Enter to send</small><button class="button primary compact" ' +
          (!canSend ? "disabled" : "") +
          ">" +
          icon("send", 14) +
          "Send</button></div></form>"
        : "";
    detail =
      info +
      (chosen.mode === "linked"
        ? '<div class="linked-locator">' +
          icon("link") +
          "<div><small>Original terminal or IDE</small><strong>" +
          esc(chosen.locator || "Location unavailable") +
          "</strong></div>" +
          btn("Copy", "copy-locator", {
            cls: "button compact",
            id: chosen.id,
            glyph: "copy",
          }) +
          "</div>"
        : "") +
      pending
        .map(
          (r) =>
            '<div class="session-request">' +
            icon("inbox") +
            "<span>" +
            esc(r.label) +
            "</span>" +
            btn("Review", "request", {
              cls: "button review-button",
              id: r.id,
            }) +
            "</div>",
        )
        .join("") +
      '<div class="transcript-cap">' +
      icon("terminal", 14) +
      "<span>Session activity</span><small>" +
      esc(
        chosen.status === "unknown"
          ? "Activity unknown"
          : ago(chosen.updatedAt),
      ) +
      '</small></div><div id="logs" class="log-list" data-scroll="log-' +
      esc(chosen.id) +
      '"></div>' +
      composer;
  }
  return (
    head(
      "Sessions",
      icon("folder", 15) +
        '<span class="mono ellip">' +
        esc(workspace(s)?.path) +
        "</span>",
      addSession(),
    ) +
    (ss.length
      ? '<div class="session-layout panel">' +
        picker +
        '<section class="session-detail">' +
        detail +
        "</section></div>"
      : '<div class="panel">' +
        noItems(
          "No sessions yet",
          "Use New session to connect a coding tool in this workspace.",
        ) +
        "</div>")
  );
}
export function logRows(s) {
  if (s.logFor !== s.sessionId)
    return '<div class="empty compact-empty">Loading session activity…</div>';
  if (!s.logs.length)
    return '<div class="empty compact-empty">No activity recorded for this session.</div>';
  return s.logs
    .map(
      (r) =>
        '<div class="log-row"><span class="log-meta"><strong>' +
        esc(r.role) +
        "</strong><time>" +
        esc(time(r.createdAt)) +
        "</time></span><pre>" +
        esc(r.body) +
        "</pre></div>",
    )
    .join("");
}
export function drawer(s, t) {
  const ss = s.data.sessions.filter((x) => x.workspaceId === t.workspaceId),
    attached = ss.filter((x) => x.taskId === t.id);
  return (
    '<div class="drawer-top"><span>' +
    icon("card") +
    "Task card</span>" +
    btn("", "close-sheet", {
      cls: "icon-button",
      glyph: "x",
      title: "Close task",
    }) +
    '</div><div class="sheet-scroll" data-scroll="task-' +
    esc(t.id) +
    '"><div class="drawer-title"><h2>' +
    esc(t.title) +
    '</h2><label class="stage-control"><span class="sr-only">Task stage</span><select data-change="move" data-task="' +
    esc(t.id) +
    '">' +
    Object.entries(stages)
      .map(
        ([id, label]) =>
          '<option value="' +
          id +
          '" ' +
          (t.stage === id ? "selected" : "") +
          ">" +
          label +
          "</option>",
      )
      .join("") +
    "</select></label></div>" +
    (t.goal ? '<p class="task-goal">' + esc(t.goal) + "</p>" : "") +
    '<div class="participants">' +
    (attached.length
      ? attached
          .map(
            (x) =>
              '<button class="person" data-act="session" data-id="' +
              esc(x.id) +
              '">' +
              avatar(x.provider, "tiny") +
              esc(x.name) +
              "</button>",
          )
          .join("")
      : '<span class="muted">No session assigned</span>') +
    '</div><div class="drawer-actions">' +
    btn("Continue with…", "handoff", {
      cls: "button primary",
      id: t.id,
      glyph: "arrow",
    }) +
    btn("Copy context", "copy-context", {
      cls: "button",
      id: t.id,
      glyph: "copy",
    }) +
    btn("Copy task ID", "copy-task-id", { cls: "text-button", id: t.id }) +
    '</div><div class="thread-head">' +
    icon("chat", 15) +
    '<h3>Conversation</h3></div><div id="thread"></div></div>' +
    '<form class="composer card-composer" data-form="message" data-task="' +
    esc(t.id) +
    '"><label class="sr-only" for="message">Post to task</label><textarea id="message" rows="2" name="body" required maxlength="12000" data-draft="message-' +
    esc(t.id) +
    '" placeholder="Add a note or ask a session…"></textarea><div class="compose-foot"><label><span class="sr-only">Message kind</span><select name="kind" data-draft="kind-' +
    esc(t.id) +
    '">' +
    Object.entries(kinds)
      .filter(([k]) => k !== "handoff")
      .map(([k, l]) => '<option value="' + k + '">' + l + "</option>")
      .join("") +
    '</select></label><label class="recipient"><span class="sr-only">Addressed session</span><select name="recipientId" data-draft="to-' +
    esc(t.id) +
    '"><option value="">Everyone on task</option>' +
    ss
      .map(
        (x) => '<option value="' + esc(x.id) + '">' + esc(x.name) + "</option>",
      )
      .join("") +
    '</select></label><button class="button primary compact">' +
    icon("send", 13) +
    "Post</button></div></form>"
  );
}
export function threadRows(s, t) {
  if (s.threadFor !== t.id)
    return '<div class="empty compact-empty">Loading conversation…</div>';
  if (!s.thread.length)
    return noItems(
      "Start the conversation",
      "A question, a decision, or a file reference can live on this card.",
    );
  return s.thread
    .map((m) => {
      const from = namedSession(s, m.sessionId),
        to = namedSession(s, m.recipientId);
      const context =
        typeof m.handoffContext === "string" ? m.handoffContext : "";
      const delivery = {
        pending: "Pending delivery",
        sent: "Sent to session",
        copied: "Prepared to copy",
        sample: "Sample handoff",
        failed: "Delivery failed",
      };
      const outcome = Object.hasOwn(delivery, m.handoffDelivery)
        ? delivery[m.handoffDelivery]
        : "Delivery unknown";
      const details = context
        ? '<details class="handoff-record" data-expand="' +
          esc(m.id) +
          '"><summary data-focus="handoff-' +
          esc(m.id) +
          '">' +
          icon("right", 13) +
          "<strong>Handoff context</strong><span>" +
          esc(outcome) +
          "</span></summary><pre>" +
          esc(context) +
          "</pre></details>"
        : "";
      const raw = String(m.body || "").trimEnd(),
        duplicate = context.trimEnd();
      const body =
        duplicate && raw.endsWith(duplicate)
          ? raw.slice(0, -duplicate.length).trimEnd()
          : raw;
      return (
        '<article class="message"><div class="message-meta">' +
        (from
          ? avatar(from.provider, "tiny")
          : '<span class="human-initial">' +
            esc((m.author || "?").charAt(0)) +
            "</span>") +
        "<strong>" +
        esc(m.author) +
        "</strong><time>" +
        esc(ago(m.createdAt)) +
        '</time></div><div class="message-badges">' +
        badge(m.kind) +
        (to
          ? '<span class="to-name">' +
            icon("arrow", 12) +
            esc(to.name) +
            "</span>"
          : "") +
        "</div>" +
        (body ? "<p>" + esc(body) + "</p>" : "") +
        details +
        "</article>"
      );
    })
    .join("");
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
