import {
  icon,
  esc,
  stages,
  statuses,
  modes,
  statusPill,
  stageName,
  avatar,
  btn,
  noItems,
  time,
} from "./visuals.js";
import { workspace, sessions, tasks, alphabeticalSessions, taskGroups } from "./views.js";

function title(text) {
  return (
    '<div class="modal-head"><h2 id="modal-title">' +
    esc(text) +
    "</h2>" +
    btn("", "close-modal", {
      cls: "icon-button",
      glyph: "x",
      title: "Close dialog",
    }) +
    "</div>"
  );
}
function footer(label) {
  return (
    '<div class="modal-foot">' +
    btn("Cancel", "close-modal", { cls: "button" }) +
    '<button type="submit" class="button primary">' +
    esc(label) +
    "</button></div>"
  );
}
const opts = (list, val = "") =>
  list
    .map((item) => {
      const [value, label] = Array.isArray(item) ? item : [item, item];
      return (
        '<option value="' +
        esc(value) +
        '" ' +
        (val === value ? "selected" : "") +
        ">" +
        esc(label) +
        "</option>"
      );
    })
    .join("");
function field(label, input) {
  return (
    '<label class="field"><span>' + esc(label) + "</span>" + input + "</label>"
  );
}
function shell(d, body) {
  return (
    '<div class="modal-inner" data-dialog="' +
    esc(d.type) +
    '">' +
    body +
    '<div id="modal-error" class="form-error" role="alert" hidden></div></div>'
  );
}

export function dialogContent(s) {
  const d = s.dialog;
  if (!d) return "";
  if (d.type === "quick-start") {
    const sample = Boolean(workspace(s)?.sample);
    const members = taskGroups(s);
    const shared = tasks(s).find(task => task.stage !== "done" && members.get(task.id)?.length > 1);
    const explore = shared ? btn(sample ? "Explore sample conversation" : "Open shared task", "task", {id:shared.id, cls:"button"}) : "";
    const next = sample ? btn("Open your folder","new-workspace",{cls:"button primary",glyph:"folder-plus"})
      : sessions(s).length < 2 ? btn("New session","new-session",{cls:"button primary",glyph:"plus"})
      : btn("New task","new-task",{cls:"button primary",glyph:"plus"});
    return shell(d, title("Work together in Century") +
      (sample ? '<p class="guide-intro">This workspace contains recorded sessions. Open your project folder to work with live agents.</p>' : "") +
      '<ol class="guide-steps"><li><div><strong>Open one project folder</strong><p>Choose the checkout that both sessions should read and edit.</p></div></li>' +
      '<li><div><strong>Add two sessions</strong><p>In New session, choose Native terminal for Claude or Grok, In Century for Codex, or Link existing for an open terminal. You can add the same tool twice.</p></div></li>' +
      '<li><div><strong>Start a conversation on a task</strong><p>Choose New task, select both participants, then post a Question to Everyone on task. Use Reply to answer a specific question.</p></div></li></ol>' +
      '<p class="guide-delivery">Managed Codex picks up questions between turns. For a native or linked terminal, open its session and choose <strong>Board connection</strong> for the inbox and reply commands.</p>' +
      '<div class="modal-foot">'+explore+next+'</div>');
  }
  if (d.type === "members") {
    const task = tasks(s).find(task => task.id === d.id);
    if (!task) return shell(d, title("Task unavailable"));
    const joined = new Set(taskGroups(s).get(task.id).map(person => person.id));
    const roster = alphabeticalSessions(s);
    const rows = roster.map(person => {
      const isMember = joined.has(person.id);
      return `<div class="member-choice">${avatar(person.provider,"small")}
        <span class="row-text"><strong>${esc(person.name)}</strong><small>${esc(person.provider)}</small></span>
        ${btn(isMember ? "Remove" : "Add", "participate", {id:person.id,cls:"button compact",
          title:(isMember ? "Remove " : "Add ")+person.name,
          attrs:'data-task="'+esc(task.id)+'" data-joined="'+(!isMember)+'" aria-label="'+
            (isMember ? 'Remove ' : 'Add ')+esc(person.name)+(isMember ? ' from task' : ' to task')+'"'})}</div>`;
    }).join("");
    return shell(d, title("Task participants") + '<p class="form-hint">'+ esc(task.title) + '</p>' +
      '<div class="member-choices">'+(rows || noItems("No sessions in this workspace"))+'</div>' +
      '<div class="modal-foot">' + btn("Done","close-modal",{cls:"button primary"}) + '</div>');
  }
  if (d.type === "choose-session") {
    const rows = alphabeticalSessions(s).map(session =>
      `<button type="button" class="workspace-choice session-choice" data-act="session" data-id="${esc(session.id)}"
        aria-current="${session.id === s.sessionId}">
        ${avatar(session.provider, "small")}<span class="row-text"><strong>${esc(session.name)}</strong>
        <small>${esc(modes[session.mode] || session.provider)}</small></span>${statusPill(session.status)}</button>`).join("");
    return shell(d, title("Switch session") + '<div class="workspace-list">' + rows + "</div>");
  }
  if (d.type === "workspaces")
    return shell(
      d,
      title("Workspaces") +
        '<div class="workspace-list">' +
        s.data.workspaces
          .map(
            (w) =>
              '<button class="workspace-choice" data-act="switch-workspace" data-id="' +
              esc(w.id) +
              '"><span class="ws-ico">' +
              icon("folder") +
              '</span><span class="row-text"><strong>' +
              esc(w.name) +
              "</strong><small>" +
              esc(w.sample ? "Sample workspace" : w.path) +
              "</small></span>" +
              (w.id === s.workspaceId ? icon("check") : icon("right", 14)) +
              "</button>",
          )
          .join("") +
        '</div><div class="modal-foot">' +
        btn("Open workspace", "new-workspace", {
          cls: "button primary",
          glyph: "folder-plus",
        }) +
        "</div>",
    );
  if (d.type === "workspace")
    return shell(
      d,
      title("Open workspace") +
        '<form data-form="workspace" class="form-grid">' +
        field(
          "Checkout folder",
          '<span class="input-with-button"><input name="path" required placeholder="C:\\projects\\my-app" value="' +
            esc(d.path || "") +
            '" data-draft="workspace-path" autocomplete="off">' +
            btn("Browse…", "pick-folder", { cls: "button", glyph: "folder" }) +
            "</span>",
        ) +
        field(
          "Workspace name",
          '<input name="name" required maxlength="100" value="' +
            esc(d.name || "") +
            '" data-draft="workspace-name" autocomplete="off" placeholder="Workspace name">',
        ) +
        footer("Open workspace") +
        "</form>",
    );
  if (d.type === "new-task") {
    const roster = alphabeticalSessions(s);
    const people = roster.length ? `<fieldset class="new-task-members"><legend>Participants <small>(optional)</small></legend>
      <div>${roster.map(person=>`<label><input type="checkbox" name="participantIds" value="${esc(person.id)}">
        ${avatar(person.provider,"tiny")}<span>${esc(person.name)}</span></label>`).join("")}</div></fieldset>` : "";
    return shell(
      d,
      title("New task") +
        '<form data-form="task" class="form-grid">' +
        field(
          "Task name",
          '<input autofocus required maxlength="160" name="title" data-draft="new-task-title" placeholder="What needs to be done?">',
        ) +
        field(
          "Goal",
          '<textarea name="goal" rows="4" maxlength="8000" data-draft="new-task-goal" placeholder="What outcome should the next session aim for?"></textarea>',
        ) +
        field(
          "Stage",
          '<select name="stage">' +
            opts(Object.entries(stages), d.stage || "open") +
            "</select>",
        ) +
        people + footer("Create task") +
        "</form>",
    );
  }
  if (d.type === "new-session") {
    const w = workspace(s),
      type = w?.sample ? "sample" : d.mode || "managed";
    const choices = [
      ["managed", "In Century"],
      ["native", "Native terminal"],
      ["linked", "Link existing"],
    ];
    const descriptions = {
      managed: "Run Codex here with a transcript and approval inbox.",
      native: "Open Claude or Grok in its own terminal in this checkout.",
      linked: "Track an existing session by its terminal or IDE location.",
      sample:
        "This session belongs to the sample workspace. Open a local folder to run an installed tool.",
    };
    const list =
      type === "managed"
        ? ["Codex"]
        : type === "native"
          ? ["Claude", "Grok"]
          : ["Claude", "Codex", "Grok", "Other"];
    const cards = tasks(s);
    return shell(
      d,
      title("New session") +
        (type !== "sample"
          ? '<div class="mode-tabs" aria-label="Session connection">' +
            choices
              .map(([id, text]) =>
                btn(text, "set-mode", {
                  cls: "tab " + (type === id ? "selected" : ""),
                  attrs:
                    'data-mode="' +
                    id +
                    '" aria-pressed="' +
                    (type === id) +
                    '"',
                }),
              )
              .join("") +
            "</div>"
          : "") +
        '<p class="form-hint">' +
        esc(descriptions[type]) +
        '</p><form class="form-grid" data-form="session" data-mode="' +
        type +
        '">' +
        field(
          "Tool",
          '<select name="provider" data-draft="provider-' +
            type +
            '">' +
            opts(list) +
            "</select>",
        ) +
        field(
          "Nickname (optional)",
          '<input name="name" maxlength="100" data-draft="new-session-name" placeholder="Leave blank for a numbered name" autocomplete="off">',
        ) +
        (type === "linked"
          ? field(
              "Terminal or IDE location",
              '<input name="locator" required maxlength="500" data-draft="new-session-locator" placeholder="e.g. VS Code · Terminal 2">',
            )
          : "") +
        field(
          "Task",
          '<select name="taskId" data-draft="new-session-task"><option value="">No task selected</option>' +
            opts(cards.map((t) => [t.id, t.title])) +
            "</select>",
        ) +
        '<div class="checkout-note">' +
        icon("folder", 14) +
        "<span>" +
        esc(w?.path) +
        "</span></div>" +
        footer(
          type === "linked"
            ? "Link session"
            : type === "native"
              ? "Open terminal"
              : type === "sample"
                ? "Create sample session"
                : "Start Codex",
        ) +
        "</form>",
    );
  }
  if (d.type === "approval") {
    const r = s.data.requests.find((x) => x.id === d.id && x.runId === d.runId),
      session = s.data.sessions.find((x) => x.id === r?.sessionId),
      task = s.data.tasks.find((x) => x.id === session?.taskId);
    if (!r)
      return shell(
        d,
        title("Request closed") +
          noItems("This request is no longer available."),
      );
    const pending = r.status === "pending",
      sending = r.status === "sending";
    return shell(
      d,
      title("Review request") +
        '<div class="approval-detail"><div class="request-state"><i class="light ' +
        (pending || sending ? "amber" : "green") +
        '"></i>' +
        esc(
          pending
            ? "Needs you"
            : sending
              ? "Awaiting confirmation"
              : r.status === "expired"
                ? "Expired"
                : "Resolved",
        ) +
        (session?.mode === "sample" ? " · Sample run" : "") +
        "</div><h3>" +
        esc(r.label) +
        "</h3>" +
        '<div class="approval-context">' +
        (session ? avatar(session.provider, "tiny") : "") +
        "<strong>" +
        esc(session?.name) +
        "</strong>" +
        (task ? "<span>· " + esc(task.title) + "</span>" : "") +
        "</div>" +
        (r.detail
          ? '<pre class="request-detail">' + esc(r.detail) + "</pre>"
          : "") +
        '<div class="request-time">' +
        icon("clock", 13) +
        esc(time(r.createdAt)) +
        '<span title="' +
        esc(r.runId) +
        '">Run ' +
        esc(String(r.runId || "").slice(-8)) +
        '</span></div></div><div class="modal-foot">' +
        (pending
          ? btn("Decline", "answer", {
              cls: "button",
              id: r.id,
              attrs: 'data-allow="no" data-run="' + esc(r.runId) + '"',
            }) +
            btn("Approve once", "answer", {
              cls: "button primary",
              id: r.id,
              glyph: "check",
              attrs: 'data-allow="yes" data-run="' + esc(r.runId) + '"',
            })
          : btn("Done", "close-modal", { cls: "button primary" })) +
        "</div>",
    );
  }
  if (d.type === "handoff") {
    const t = s.data.tasks.find((x) => x.id === d.id);
    if (!t) return shell(d, title("Task unavailable"));
    const eligible = s.data.sessions.filter(
      (x) =>
        x.workspaceId === t.workspaceId &&
        (x.mode !== "managed" || ["ready", "review"].includes(x.status)),
    );
    return shell(
      d,
      title("Continue with another session") +
        '<p class="form-hint">' +
        esc(t.title) +
        "</p>" +
        (eligible.length
          ? '<form data-form="handoff" class="form-grid" data-task="' +
            esc(t.id) +
            '">' +
            field(
              "Destination",
              '<select name="sessionId" required>' +
                opts(
                  eligible.map((x) => [
                    x.id,
                    x.name + " · " + (modes[x.mode] || x.mode),
                  ]),
                ) +
                "</select>",
            ) +
            '<p class="field-note">A managed session receives the card as its next turn. A linked session gets a context you can copy into its own tool.</p>' +
            footer("Continue") +
            "</form>"
          : noItems(
              "No available destination",
              "Start or link a session in this workspace.",
            ) +
            '<div class="modal-foot">' +
            btn("New session", "new-session", {
              cls: "button primary",
              glyph: "plus",
            }) +
            "</div>"),
    );
  }
  if (d.type === "context" || d.type === "connection") {
    const connection = d.type === "connection";
    return shell(
      d,
      title(connection ? "Connect to the board" : "Task context") +
        '<p class="form-hint">' +
        esc(d.hint || "Copy this context into the receiving session.") +
        '</p><textarea class="context-text" aria-label="' + (connection ? "Board connection instructions" : "Task context") + '" readonly rows="12">' +
        esc(d.context) +
        '</textarea><div class="modal-foot">' +
        btn("Close", "close-modal") +
        btn(connection ? "Copy instructions" : "Copy context", "copy-prepared", {
          cls: "button primary",
          glyph: "copy",
        }) +
        "</div>",
    );
  }
  if (d.type === "stop")
    return shell(
      d,
      title("Stop this managed run?") +
        '<p class="form-hint">' +
        esc(d.name) +
        ' will stop receiving turns. Its saved task and messages stay on the board.</p><div class="modal-foot">' +
        btn("Cancel", "close-modal") +
        btn("Stop run", "confirm-stop", {
          cls: "button danger",
          id: d.id,
          attrs: 'data-run="' + esc(d.runId) + '"',
        }) +
        "</div>",
    );
  if (d.type === "search")
    return shell(
      d,
      title("Find in workspace") +
        '<div class="search-input">' +
        icon("search") +
        '<input id="search-box" aria-label="Search workspace" placeholder="Search tasks and sessions…" autocomplete="off"></div><div id="results" class="search-results"></div>',
    );
  return "";
}
export function searchRows(s, q = "") {
  const term = q.trim().toLowerCase();
  const cs = tasks(s)
      .filter((t) => (t.title + " " + t.goal).toLowerCase().includes(term))
      .slice(0, 9),
    ss = sessions(s)
      .filter((x) => (x.name + " " + x.provider).toLowerCase().includes(term))
      .slice(0, 8);
  return (
    (cs.length
      ? "<h3>Tasks</h3>" +
        cs
          .map(
            (t) =>
              '<button data-act="search-task" data-id="' +
              esc(t.id) +
              '">' +
              icon("card") +
              "<span>" +
              esc(t.title) +
              "</span>" +
              stageName(t.stage) +
              "</button>",
          )
          .join("")
      : "") +
    (ss.length
      ? "<h3>Sessions</h3>" +
        ss
          .map(
            (x) =>
              '<button data-act="search-session" data-id="' +
              esc(x.id) +
              '">' +
              avatar(x.provider, "tiny") +
              "<span>" +
              esc(x.name) +
              "</span>" +
              statusPill(x.status) +
              "</button>",
          )
          .join("")
      : "") +
    (!cs.length && !ss.length ? noItems("No matching tasks or sessions") : "")
  );
}
