import { projectAdminDialog } from "./project-admin.js";
import {
  icon,
  esc,
  approvalOrigin,
  projectStages,
  statuses,
  modes,
  statusPill,
  roomDeviceLabel,
  stageName,
  avatar,
  btn,
  noItems,
} from "./visuals.js";
import { workspace, sessions, tasks, alphabeticalSessions, taskGroups, spaceChannelBinding } from "./views.js";
import {attentionItems, isGlobal, realProjects, sessionAttention} from "./portfolio.js";
import { readingPanel } from "./reader.js";
import { renderSpaceDialog } from "./spaces.js";
import { agentWorkDialog } from "./agent-work.js";
import { paletteShell } from "./search-palette.js";
import { taskDeleteDialog } from "./task-menu.js";
import { agentProfileDialog } from "./agent-profile.js";
import { agentLibraryDialog, startFromField, startTemplate, fromTemplateTag, uniqueName, words as templateWords } from "./agent-library.js";

/**
 * Blind user 2 #10: agents of the open Space's other devices that are not in this channel yet
 * ({name, provider, device}). They are added on their own device; see the members dialog.
 */
export function otherDeviceAgents(s, space, joinedIds) {
  const detail = s.spaceDetail?.space?.id === space?.spaceId ? s.spaceDetail : null;
  if (!detail) return [];
  const all = s.data?.sessions || [];
  const lower = (v) => String(v || "").toLowerCase();
  const mine = new Set(all.filter((x) => !x.roomPeer).map((x) => lower(x.name)));
  const inChannel = new Set(all.filter((x) => joinedIds?.has?.(x.id)).map((x) => lower(x.name)));
  const out = [], seen = new Set();
  for (const dev of detail.devices || []) {
    if (dev.isThisDevice || !dev.deviceName) continue;
    for (const a of dev.agents || []) {
      const key = lower(a?.name);
      if (!key || mine.has(key) || inChannel.has(key) || seen.has(key)) continue;
      seen.add(key);
      out.push({ name: String(a.name), provider: a.provider || "", device: String(dev.deviceName) });
    }
  }
  return out;
}
/** The request "Ask <device> to add it" posts in the channel (plain text, no @, so no agent is woken). */
export function askDeviceNote(th, { agent, device, channel }) {
  return th
    ? `ฝากถึง ${device}: ช่วยเพิ่ม ${agent} เข้าห้อง #${channel} หน่อย บน ${device} เปิด #${channel} กด เพิ่ม (ข้าง "ในห้องนี้") แล้วกด เพิ่ม ข้าง ${agent}`
    : `Request for ${device}: please add ${agent} to #${channel}. On ${device}, open #${channel}, press Add (next to "In this channel"), then Add next to ${agent}.`;
}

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
function originList(rows) {
  return '<dl class="portfolio-form-context">' + rows.map(([label,value]) =>
    '<div><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd></div>').join("")+'</dl>';
}
function projectChoice(p, action) {
  return '<button type="button" class="workspace-choice" data-act="'+action+'" data-id="'+esc(p.id)+'"><span class="ws-ico">'+
    icon(p.folderless ? "stack" : "folder")+'</span><span class="row-text"><strong>'+esc(p.name)+'</strong><small>'+
    esc(p.sample ? "Sample project · recorded sessions" : p.path || "No folder attached")+'</small></span>'+icon("right",14)+'</button>';
}

export function dialogContent(s) {
  const d = s.dialog;
  if (!d) return "";
  if (typeof d.type === "string" && d.type.startsWith("aw-")) return agentWorkDialog(s);
  if (d.type === "task-delete") return taskDeleteDialog(s);
  if (d.type === "ap-profile") return agentProfileDialog(s);
  if (typeof d.type === "string" && d.type.startsWith("al-")) return agentLibraryDialog(s);
  if (typeof d.type === "string" && d.type.startsWith("pa-")) return projectAdminDialog(s);
  if (typeof d.type === "string" && d.type.startsWith("space-")) {
    return renderSpaceDialog(s);
  }
  if (d.type === "project") {
    return shell(d,title("New project")+'<form class="form-grid" data-form="project">'+
      field("Project name",'<input autofocus name="name" required autocomplete="off" placeholder="e.g. Store API">')+
      field("Workflow stages (optional)",'<input name="stages" aria-describedby="workflow-hint" placeholder="Open, In progress, In review, Done">')+
      '<p class="field-note" id="workflow-hint">Separate stages with commas, in working order. Tasks in the last stage count as complete.</p>'+
      field("Checkout folder (optional)",'<span class="input-with-button"><input name="path" autocomplete="off" placeholder="Attach a folder now or later">'+
        btn("Browse…","pick-folder",{glyph:"folder"})+'</span>')+footer("Create project")+'</form>');
  }
  if (d.type === "attach-project") {
    const project = s.data.workspaces.find(p => p.id === d.id);
    // Batch 1 S3: Locate… for a project whose folder is gone from disk uses the same form.
    return shell(d,title(project?.missing ? "Locate the folder" : "Attach a folder")+'<p class="form-hint">'+esc(project?.name)+
      (project?.missing ? ' · '+esc("Was at "+project.path) : '')+'</p><form class="form-grid" data-form="attach-project" data-id="'+esc(d.id)+'">'+
      field("Checkout folder",'<span class="input-with-button"><input autofocus name="path" required autocomplete="off" placeholder="Select the project checkout">'+
        btn("Browse…","pick-folder",{glyph:"folder"})+'</span>')+footer("Attach folder")+'</form>');
  }
  if (d.type === "capture-idea") {
    return shell(d,title("Capture idea")+'<form class="form-grid" data-form="idea">'+
      field("Idea",'<input autofocus name="title" required placeholder="What would you like to work on?">')+
      '<p class="field-note">Find this in Unassigned ideas until you choose a project.</p>'+footer("Save idea")+'</form>');
  }
  if (d.type === "assign-idea") {
    const item = (s.data.ideas || []).find(row=>row.id===d.id), projects = realProjects(s.data);
    if (!item) return shell(d,title("Idea assigned")+noItems("This idea is no longer unassigned."));
    return shell(d,title("Assign idea")+'<p class="form-hint">'+esc(item.title)+'</p>'+(projects.length ?
      '<form class="form-grid" data-form="assign-idea" data-id="'+esc(item.id)+'">'+
      field("Project",'<select autofocus name="workspaceId" required><option value="">Choose a project…</option>'+
        opts(projects.map(p=>[p.id,p.name]))+'</select>')+'<p class="field-note">Creates a task in the project’s first stage.</p>'+footer("Create task")+'</form>' :
      '<p class="form-hint">Create a project first. This idea will stay in your list.</p><div class="modal-foot">'+btn("New project","new-project",{cls:"button primary"})+'</div>'));
  }
  if (d.type === "project-target") {
    const projects = realProjects(s.data);
    return shell(d,title("Choose a project")+'<p class="form-hint">Where should the new session work?</p><div class="workspace-list">'+
      (projects.length ? projects.map(p=>projectChoice(p,"start-project-session")).join("") : noItems("No projects yet"))+
      '</div><div class="modal-foot">'+btn("New project","new-project",{cls:"button primary",glyph:"plus"})+'</div>');
  }
  if (d.type === "input") {
    const row = (s.data.inputs || []).find(item=>item.id===d.id && item.questionId === d.questionId);
    if (!row) return shell(d,title("Request closed")+noItems("This question already has a recorded response.")+
      '<div class="modal-foot">'+btn("Done","close-modal",{cls:"button primary"})+'</div>');
    const project = s.data.workspaces.find(p=>p.id===row.workspaceId), task = s.data.tasks.find(t=>t.id===row.taskId && t.workspaceId===row.workspaceId);
    const person = s.data.sessions.find(x=>x.id===row.sessionId && x.workspaceId===row.workspaceId), external = row.target !== "you";
    return shell(d,title(external ? "Record an external response" : "Answer question")+'<h3 class="portfolio-question">'+esc(row.label)+'</h3>'+
      originList([["Project",project?.name],["Task",task?.title],["Asked by",person?.name],["For",external ? row.target : "You"],
        ...(row.runId ? [["Run",row.runId]] : [])])+
      '<form class="form-grid" data-form="input" data-id="'+esc(row.id)+'" data-question="'+esc(row.questionId)+'">'+
      field(external ? "Response from "+row.target : "Your answer",'<textarea autofocus name="body" required rows="4" data-draft="input-'+esc(row.id)+'"></textarea>')+
      '<p class="field-note">Your response is posted as a reply to this question on the original card, addressed to '+esc(person?.name)+'.</p>'+
      footer(external ? "Record response" : "Post answer")+'</form>');
  }
  if (d.type === "investigate") {
    const task = tasks(s).find(t=>t.id===d.id);
    const members = taskGroups(s).get(d.id) || [];
    if (!task || !members.length) return shell(d,title("Ask a participant")+noItems("Add a participant to this task first."));
    return shell(d,title("Ask a participant")+'<p class="form-hint">'+esc(task.title)+'</p><form class="form-grid" data-form="investigate" data-task="'+esc(task.id)+'">'+
      field("Ask",'<select name="recipientId" required>'+opts(members.map(p=>[p.id,p.name+" · "+(modes[p.mode]||p.provider)]))+'</select>')+
      field("What should they investigate?",'<textarea autofocus name="body" rows="3" required maxlength="12000" data-draft="investigate-'+esc(task.id)+'" placeholder="Which test failed, and what does its output tell us?"></textarea>')+
      '<p class="field-note">Managed sessions pick up questions between turns. Linked sessions can read them through their board connection.</p>'+
      footer("Post question")+'</form>');
  }
  if (d.type === "quick-start") {
    const sample = Boolean(workspace(s)?.sample);
    const members = taskGroups(s);
    const done = new Set(projectStages(s.data,s.workspaceId).filter(p=>p.done).map(p=>p.stage));
    const shared = tasks(s).find(task => !done.has(task.stage) && members.get(task.id)?.length > 1);
    const explore = shared ? btn(sample ? "Explore sample conversation" : "Open shared task", "task", {id:shared.id, cls:"button"}) : "";
    const next = sample ? btn("Open your folder","new-workspace",{cls:"button primary",glyph:"folder-plus"})
      : sessions(s).length < 2 ? btn("New session","new-session",{cls:"button primary",glyph:"plus"})
      : btn("New task","new-task",{cls:"button primary",glyph:"plus"});
    return shell(d, title("Work together in Century") +
      (sample ? '<p class="guide-intro">This workspace contains recorded sessions. Open your project folder to work with live agents.</p>' : "") +
      '<ol class="guide-steps"><li><div><strong>Choose a project</strong><p>A project can start with ideas and tasks. Attach its checkout to open an in-window terminal from a card or launch coding tools in the same folder.</p></div></li>' +
      '<li><div><strong>Add two sessions</strong><p>In New session, choose In Century to run Codex, Claude or Grok in Century\'s terminal, Native terminal for a separate window, or Link existing for an open terminal. You can add the same tool twice.</p></div></li>' +
      '<li><div><strong>Start a conversation on a task</strong><p>Choose New task, select both participants, then post a Question to Everyone on task. Use Reply to answer a specific question.</p></div></li></ol>' +
      '<p class="guide-delivery">Managed Codex picks up questions between turns. For a native or linked terminal, open its session and choose <strong>Board connection</strong> for the inbox and reply commands.</p>' +
      '<div class="modal-foot">'+explore+next+'</div>');
  }
  if (d.type === "members") {
    const task = tasks(s).find(task => task.id === d.id);
    if (!task) return shell(d, title("Task unavailable"));
    const joined = new Set(taskGroups(s).get(task.id).map(person => person.id));
    const roster = alphabeticalSessions(s).filter(person => !person.roomPeer || joined.has(person.id));
    const locals = roster.filter(person => person.mode !== "sample" && !person.roomPeer);
    const th = s.settings?.language === "th";
    const relay = s.data.teamRelay || { url: "", hasSecret: false };
    const relayReady = Boolean(relay.url && relay.hasSecret);
    const taskLinks = (s.data.teamLinks || []).filter(link => link.taskId === task.id);
    const hostedCloud = (s.data.teamRelayRooms || []).some(r => r.taskId === task.id);
    const canCloudInvite = hostedCloud || taskLinks.length === 0;
    const showRelayForm = Boolean(d.relayConfigOpen);
    const relayConfigForm = showRelayForm
      ? '<form class="form-grid team-relay-form" data-form="team-relay-config">' +
        field(th ? "URL ของ Cloudflare Relay" : "Cloud Relay URL",
          '<input name="url" type="url" required autocomplete="off" placeholder="https://century-relay.your-name.workers.dev" value="' + esc(relay.url || "") + '">') +
        field(th ? "รหัสผ่าน Relay Secret" : "Relay access secret",
          '<input name="secret" type="password" autocomplete="off" placeholder="' +
          esc(relay.hasSecret ? (th ? "ตั้งค่าไว้แล้ว (เว้นว่างเพื่อใช้ค่าเดิม)" : "Saved (leave blank to keep current)") : "RELAY_SECRET") + '">') +
        '<div class="team-relay-form-actions">' +
        (relay.url ? btn(th ? "ล้างค่า" : "Clear", "clear-relay-config", { cls: "button compact" }) : "") +
        '<button type="submit" class="button primary compact">' + esc(th ? "บันทึกและทดสอบ" : "Save & test") + '</button></div></form>'
      : "";
    const codeBanner = d.relayCode
      ? '<div class="team-code-box">' +
        '<span class="team-code-label">' + esc(th ? "โค้ดเชิญใช้ครั้งเดียว (อายุ 24 ชม.) — ส่งให้เครื่องอื่นวางเพื่อเข้าร่วม" : "One-use invite code (valid 24h) — paste on another Mac or Windows PC") + '</span>' +
        '<div class="input-with-button"><input type="text" readonly value="' + esc(d.relayCode) + '" onclick="this.select()">' +
        btn(th ? "คัดลอก" : "Copy", "copy-relay-code", { cls: "button compact", glyph: "copy" }) + '</div></div>'
      : "";
    const remoteActions = workspace(s)?.sample === false ?
      '<div class="team-remote-section">' +
        '<div class="team-relay-card">' +
          '<div class="team-relay-head">' +
            '<div class="team-relay-title">' +
              '<strong>' + esc(th ? "Cloud Relay (ข้ามอินเทอร์เน็ต)" : "Cloud Relay") + '</strong>' +
              '<span class="team-relay-badge ' + (relayReady ? "is-ready" : "") + '">' +
                esc(relayReady ? (hostedCloud ? (th ? "ห้องแชร์ออนไลน์แล้ว" : "Room shared") : (th ? "พร้อมใช้งาน" : "Ready")) : (th ? "ยังไม่ตั้งค่า" : "Not configured")) +
              '</span>' +
            '</div>' +
            btn(showRelayForm ? (th ? "ซ่อน" : "Hide") : (th ? "ตั้งค่า" : "Configure"), "toggle-relay-setup", { cls: "button compact" }) +
          '</div>' +
          relayConfigForm +
          (canCloudInvite
            ? '<div class="team-relay-actions">' +
                btn(
                  hostedCloud
                    ? (th ? "สร้างโค้ดเชิญเพิ่ม (Cloud)" : "Create another Cloud invite code")
                    : (th ? "แชร์ห้องผ่าน Cloud และสร้างโค้ดเชิญ" : "Share via Cloud Relay & copy code"),
                  "team-relay-invite",
                  { id: task.id, cls: "button" + (relayReady ? " primary" : ""), glyph: "plus" },
                ) +
              '</div>'
            : "") +
          codeBanner +
        '</div>' +
        (locals.length ? '<form class="form-grid team-join-form" data-form="team-join" data-task="'+esc(task.id)+'">'+
          field(th ? "เข้าร่วมด้วยเซสชันบนเครื่องนี้" : "Join with session on this device",
            '<select name="sessionId" required><option value="">'+(th ? "เลือกเซสชัน" : "Choose a session")+'</option>'+
            opts(locals.map(person => [person.id, person.name+" · "+person.provider]))+'</select>')+
          field(th ? "โค้ดเชิญ (วาง century1:... หรือเว้นว่างเพื่อเลือกไฟล์ .json)" : "Invite code (paste century1:... or leave blank for .json file)",
            '<input name="code" autocomplete="off" spellcheck="false" placeholder="century1:...">')+
          '<button type="submit" class="button">'+(th ? "เข้าร่วมด้วยโค้ดเชิญ…" : "Join with invitation…")+'</button></form>' : "") +
        (taskLinks.length ? "" :
          '<div class="team-lan-row">' +
            '<span class="team-lan-label">' + esc(th ? "หรือแชร์ในวง LAN:" : "Or local LAN gateway:") + '</span>' +
            btn(th ? "สร้างไฟล์เชิญ .json…" : "Invite via LAN (.json)…",
              "team-invite", { id: task.id, cls: "button compact" }) +
          '</div>') +
      '</div>' : "";
    // Blind test #11/#16: on a Space #channel, Add joins the agent to the channel on every device
    // (desktop.spaceJoinChannel); the team-room invite tools below are for plain cards only.
    const space = spaceChannelBinding(s.data, task.id);
    const rows = roster.map(person => {
      const isMember = joined.has(person.id);
      const link = (s.data.teamLinks || []).find(v=>v.taskId===task.id && v.sessionId===person.id);
      const localOnly = Boolean(space && isMember && !link && !person.roomPeer);
      const connection = link ? (link.error || (th ? "แชร์กับกลุ่มแล้ว" : space ? "On every device" : "Shared with team"))
        : localOnly ? (th ? "อยู่แค่เครื่องนี้" : "Only on this device") : "";
      const detail = [person.provider,person.roomPeer && roomDeviceLabel(person.roomPeer),connection].filter(Boolean).join(" · ");
      const share = localOnly ? btn(th ? "แชร์" : "Share", "participate", {id:person.id,cls:"button compact primary",
        title:(th ? "แชร์ " : "Share ")+person.name+(th ? " กับทุกเครื่อง" : " with every device"),
        attrs:'data-task="'+esc(task.id)+'" data-joined="true" aria-label="Share '+esc(person.name)+' with every device"'}) : "";
      return `<div class="member-choice" role="listitem" aria-label="${esc(person.name + " · " + detail)}">${avatar(person.provider,"small")}
        <span class="row-text"><strong>${esc(person.name)}</strong><small>${esc(detail)}</small></span>
        ${share}${btn(isMember ? (th ? "นำออก" : "Remove") : (th ? "เพิ่ม" : "Add"), "participate", {id:person.id,cls:"button compact",
          title:(isMember ? "Remove " : "Add ")+person.name,
          attrs:'data-task="'+esc(task.id)+'" data-joined="'+(!isMember)+'" aria-label="'+
            (isMember ? 'Remove ' : 'Add ')+esc(person.name)+(isMember ? (space ? ' from this channel' : ' from task') : (space ? ' to this channel' : ' to task'))+'"'})}</div>`;
    }).join("");
    // Blind user 2 #10: an agent of another device can only be seated from that device (Add runs
    // the agent's own enrollment there: its folder, its CLI, its relay link), so this dialog lists
    // those agents with their device and an "Ask <device> to add it" button that posts a short
    // request in the channel, which the other device's people read. Decided: a request note, not a
    // remote enrollment, because no device may start or bind another device's agent.
    const elsewhere = space ? otherDeviceAgents(s, space, joined) : [];
    const remoteRows = elsewhere.map(a => {
      const label = th ? `ขอให้ ${a.device} เพิ่ม` : `Ask ${a.device} to add it`;
      return `<div class="member-choice is-elsewhere" role="listitem" aria-label="${esc(a.name + " · " + (a.provider ? a.provider + " · " : "") + (th ? "บน " : "on ") + a.device)}">${avatar(a.provider || "Codex","small")}
        <span class="row-text"><strong>${esc(a.name)}</strong><small>${esc([a.provider, (th ? "เพิ่มได้จาก " : "Added from ") + a.device].filter(Boolean).join(" · "))}</small></span>
        ${d.asked?.[a.name] ? `<span class="member-asked" role="status">${esc(th ? "ส่งคำขอแล้ว" : "Asked")}</span>`
          : btn(label, "ask-device-add", {id:a.name, cls:"button compact", title:label,
            attrs:'data-task="'+esc(task.id)+'" data-device="'+esc(a.device)+'" aria-label="'+esc((th ? `ขอให้ ${a.device} เพิ่ม ` : `Ask ${a.device} to add `) + a.name)+'"'})}</div>`;
    }).join("");
    const devices = [...new Set(elsewhere.map(a => a.device))];
    const spaceHint = space ? '<p class="form-hint">' + esc(th
      ? "เพิ่ม = ให้เอเจนต์ของเครื่องนี้เข้าห้องนี้บนทุกเครื่อง" + (devices.length ? ` เอเจนต์ของ ${devices.join(", ")} เพิ่มได้จากเครื่องนั้นเท่านั้น: เปิดห้องนี้บนเครื่องนั้นแล้วกด เพิ่ม หรือกด ขอให้…เพิ่ม ด้านล่างเพื่อโพสต์คำขอในห้องนี้` : " เอเจนต์ของเครื่องอื่นเพิ่มจากเครื่องของมันเอง")
      : "Add puts an agent of this device in this channel on every device." + (devices.length ? ` Agents of ${devices.join(", ")} can only be added on that device: open this channel there and press Add, or press Ask below to post a request here.` : " Agents of another device are added there.")) + "</p>" : "";
    const elsewhereList = remoteRows ? '<h3 class="member-sub">' + esc(th ? "เอเจนต์บนเครื่องอื่น" : "Agents on other devices") + '</h3><div class="member-choices member-elsewhere" role="list" aria-label="' + esc(th ? "เอเจนต์บนเครื่องอื่น" : "Agents on other devices") + '">' + remoteRows + '</div>' : "";
    // Blind test 2 #11: on a Space #channel this is the channel's members, not a task's participants.
    const heading = space ? (th ? "สมาชิกในห้อง" : "Channel members") : (th ? "ผู้ร่วมงานในการ์ด" : "Task participants");
    return shell(d, title(heading) + '<p class="form-hint">'+ esc(task.title) + '</p>' + spaceHint +
      '<div class="member-choices" role="list" aria-label="'+esc(th ? "ผู้ร่วมงาน" : "People")+'">'+(rows || noItems(th ? "ยังไม่มี session ในเวิร์กสเปซนี้" : "No sessions in this workspace"))+'</div>' + elsewhereList +
      (space && remoteActions ? '<details class="team-advanced"><summary>' + esc(th ? "วิธีเข้าร่วมอื่น: relay และโค้ดเชิญ (ขั้นสูง)" : "Other ways to join: relay and invite codes (advanced)") + "</summary>" + remoteActions + "</details>" : remoteActions) +
      '<div class="modal-foot">' + btn(th ? "เสร็จ" : "Done","close-modal",{cls:"button primary"}) + '</div>');
  }
  if (d.type === "choose-session") {
    const allowed = new Set(realProjects(s.data).map(p=>p.id));
    const roster = isGlobal(s) ? s.data.sessions.filter(x=>allowed.has(x.workspaceId)) : alphabeticalSessions(s);
    const attention = sessionAttention(attentionItems(s.data,!isGlobal(s) && Boolean(workspace(s)?.sample)).owner);
    const rows = roster.map(session =>
      `<button type="button" class="workspace-choice session-choice" data-act="session" data-id="${esc(session.id)}"
        aria-current="${session.id === s.sessionId}">
        ${avatar(session.provider, "small")}<span class="row-text"><strong>${esc(session.name)}</strong>
        <small>${esc(isGlobal(s) ? s.data.workspaces.find(p=>p.id===session.workspaceId)?.name : modes[session.mode] || session.provider)}</small></span>${statusPill(session,attention.get(session.id))}</button>`).join("");
    return shell(d, title("Switch session") + '<div class="workspace-list">' + rows + "</div>");
  }
  if (d.type === "workspaces") {
    const real = realProjects(s.data);
    return shell(
      d,
      title("Projects") +
        '<div class="workspace-list">' +
        (real.length
          ? real
              .map(
                (w) =>
                  '<button class="workspace-choice" data-act="switch-workspace" data-id="' +
                  esc(w.id) +
                  '"><span class="ws-ico">' +
                  icon(w.folderless ? "stack" : "folder") +
                  '</span><span class="row-text"><strong>' +
                  esc(w.name) +
                  "</strong><small>" +
                  esc(w.path || "No folder attached") +
                  "</small></span>" +
                  (w.id === s.workspaceId ? icon("check") : icon("right", 14)) +
                  "</button>",
              )
              .join("")
          : noItems("No workspaces yet", "Open a local folder or create a project to get started.")) +
        '</div><div class="modal-foot">' +
        btn("New project","new-project",{cls:"button primary",glyph:"plus"})+
        btn("Open workspace", "new-workspace", {
          cls: "button",
          glyph: "folder-plus",
        }) +
        "</div>",
    );
  }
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
    const workflow = projectStages(s.data,s.workspaceId);
    const people = roster.length ? `<fieldset class="new-task-members"><legend>Participants <small>(optional)</small></legend>
      <div>${roster.map(person=>`<label><input type="checkbox" name="participantIds" value="${esc(person.id)}">
        ${avatar(person.provider,"tiny")}<span>${esc(person.name)}</span></label>`).join("")}</div></fieldset>` : "";
    return shell(
      d,
      title("New task") +
        '<form data-form="task" data-project="'+esc(s.workspaceId)+'" class="form-grid">' +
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
            opts(workflow.map(row=>[row.stage,row.label]), d.stage || workflow[0].stage) +
            "</select>",
        ) +
        people + footer("Create task") +
        "</form>",
    );
  }
  if (d.type === "new-session") {
    const w = workspace(s),
      type = w?.sample ? "sample" : w?.folderless ? "linked" : d.mode || "managed";
    const th = s.settings?.language === "th", T = (en, thai) => (th ? thai : en);
    const choices = [
      ["managed", "In Century"],
      ["native", "Native terminal"],
      ["linked", "Track external"],
    ];
    const descriptions = {
      managed: "Runs inside Century. Codex, Claude, Grok, Agy, OpenCode and Pi open in Century's own terminal, where you type slash commands and answer their prompts, on call for the board: they answer posts addressed to them or to everyone on their card. Codex can also run without a terminal, with its transcript and approvals as cards here.",
      native: "Opens Agy, Claude, Codex, OpenCode, Pi or Grok in a separate terminal window in this folder, connected to the board.",
      linked: "Only records a terminal or IDE you run yourself. Century does not start anything, so the session sees board posts only if that terminal runs century-board.",
      sample:
        "This session belongs to the sample workspace. Open a local folder to run an installed tool.",
    };
    const installedMap = new Map(
      (s.data?.installedTools || []).map((t) => [t.provider, Boolean(t.installed)]),
    );
    const list =
      type === "managed"
        ? ["Codex", "Claude", "Grok", "Agy", "OpenCode", "Pi"]
        : type === "native"
          ? ["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok"]
          : ["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok", "Other"];
    const toolOptions = list.map((p) => {
      const known = installedMap.has(p);
      const label = known
        ? p + (installedMap.get(p) ? " · installed" : " · not found")
        : p;
      return [p, label];
    });
    const cards = tasks(s);
    // Agent library (Batch 1 S4): Start from a template; the fields it fills are tagged.
    if (d.template === undefined && s.library?.pending) { d.template = s.library.pending; s.library.pending = ""; }
    const tpl = type === "sample" ? null : startTemplate(s, d);
    const tplProvider = tpl && list.includes(tpl.provider) ? tpl.provider : "";
    const tag = (on) => (on ? fromTemplateTag() : "");
    const tuneOpt = (name) => tpl?.[name] && tplProvider ? ' data-provider="' + esc(tplProvider) + '"><option value="">Provider default</option><option value="' + esc(tpl[name]) + '" selected>' + esc(tpl[name]) + "</option>" : "><option value=\"\">Provider default</option>";
    const codexFirst = (tplProvider || (list.includes(s.defaultProvider) ? s.defaultProvider : list[0])) === "Codex";
    return shell(
      d,
      title("New session") +
        (type !== "sample" ? startFromField(s, d) : "") +
        (type !== "sample"
          ? '<div class="mode-tabs" aria-label="Session connection">' +
            choices.filter(([mode]) => !w.folderless || mode === "linked")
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
        esc(descriptions[type]) + (w?.folderless ? ' Attach a folder to run an installed tool here.' : '') +
        '</p><form class="form-grid" data-form="session" data-project="'+esc(w?.id)+'" data-mode="' +
        type +
        '">' +
        '<label class="field"><span>Tool' + tag(tplProvider) + '</span><select name="provider"' + (tplProvider ? "" : ' data-draft="provider-' + type + '"') + ">" +
          opts(toolOptions, tplProvider || s.defaultProvider || "") + "</select></label>" +
        '<label class="field"><span>Nickname (optional)' + tag(tpl) + '</span><input name="name" maxlength="100" data-draft="new-session-name" placeholder="Leave blank for a numbered name" autocomplete="off"' +
          (tpl ? ' value="' + esc(uniqueName(templateWords(tpl, s.settings?.language === "th").name, s.data?.sessions)) + '"' : "") + "></label>" +
        (type === "linked"
          ? field(
              "Terminal or IDE location (optional)",
              '<input name="locator" maxlength="500" data-draft="new-session-locator" placeholder="Leave blank to use provider + folder, or e.g. VS Code · Terminal 2">',
            )
          : "") +
        field(
          "Task",
          '<select name="taskId" data-draft="new-session-task"><option value="">No task selected</option>' +
            opts(cards.map((t) => [t.id, t.title])) +
            "</select>",
        ) +
        (type === "managed"
          ? '<fieldset class="codex-run"' + (codexFirst ? "" : " hidden") + '><legend>' + T("How Codex runs", "Codex รันแบบไหน") + "</legend>" +
            [["terminal", T("In Century terminal", "เทอร์มินัลใน Century"),
              T("Type slash commands and set /approvals yourself. Its prompts show as Needs you.", "พิมพ์ slash command และตั้ง /approvals เองได้ คำถามของมันขึ้นใน รอคุณ")],
             ["cards", T("No terminal, approvals as cards", "ไม่มีเทอร์มินัล อนุมัติผ่านการ์ด"),
              T("Century drives Codex directly. Each command to approve arrives as a card.", "Century สั่ง Codex โดยตรง ทุกคำสั่งที่ต้องอนุมัติมาเป็นการ์ด")]]
              .map(([id, label, note]) => '<label class="codex-run-opt"><input type="radio" name="codexRun" value="' + id + '"' + (id === "terminal" ? " checked" : "") +
                '> <span><strong>' + label + "</strong><small>" + note + "</small></span></label>").join("") +
            "</fieldset>"
          : "") +
        (type === "managed" || type === "native"
          ? '<div class="session-tuning" hidden>' +
            '<label class="field"><span>Model' + tag(tpl?.model && tplProvider) + '</span><select name="model" data-menu-search="Search models" data-menu-error-title="Couldn\'t list models"' + tuneOpt("model") + "</select></label>" +
            '<label class="field"><span>Effort' + tag(tpl?.effort && tplProvider) + '</span><select name="effort" data-menu-error-title="Couldn\'t list efforts"' + tuneOpt("effort") + "</select></label>" +
            '<p class="field-note session-tuning-note">Claude, Grok, Agy and Codex in a terminal start on this model and effort. Change it later on the session page.</p>' +
            '<div class="field-note session-tuning-error" hidden></div></div>' +
            field(
              "First message (optional)",
              '<textarea name="firstMessage" rows="2" maxlength="12000" data-draft="new-session-first" placeholder="What should this session start on? Needs a task."></textarea>',
            ) +
            '<p class="field-note">Posted on the task as a question to this session. ' +
            (type === "native"
              ? "Claude, Codex, Grok and Agy start on it as soon as their terminal opens. OpenCode and Pi open as usual."
              : "Terminal agents read it as soon as they start; Codex without a terminal takes it as its first turn.") +
            "</p>" +
            (type === "native"
              ? '<label class="check-row"><input type="checkbox" name="onCall" value="1" checked> <span><strong>Stay on call</strong> — Claude, Codex, Grok and Agy read the board when they start and keep answering posts addressed to them or to everyone on their card.</span></label>'
              : "") +
            '<label class="check-row"><input type="checkbox" name="worktree" value="1"> <span><strong>Own git worktree</strong> — work on a new branch in a separate checkout beside the project, so it never edits the same files as other sessions. The project must be a git repository with at least one commit.</span></label>'
          : "") +
        '<div class="checkout-note">' +
        icon("folder", 14) +
        "<span>" +
        esc(w?.path || w?.name) +
        "</span></div>" +
        footer(
          type === "linked"
            ? "Link session"
            : type === "native"
              ? "Open terminal"
              : type === "sample"
                ? "Create sample session"
                : "Start " + (tplProvider || (list.includes(s.defaultProvider) ? s.defaultProvider : list[0] || "session")),
        ) +
        "</form>",
    );
  }
  if (d.type === "read-message") {
    return readingPanel(s, {
      kind: d.kind, title: d.title, person: d.person, context: d.context,
      createdAt: d.createdAt, body: d.fullBody,
    });
  }
  if (d.type === "approval") {
    const r = s.data.requests.find((x) => x.id === d.id && x.runId === d.runId);
    if (!r) return readingPanel(s, {kind:"Review request",title:"Request closed",context:[],
      body:"This request is no longer available."});
    const {project,session,task} = approvalOrigin(s.data,r);
    const pending = r.status === "pending", sending = r.status === "sending";
    const status = pending ? "Needs your approval" : sending ? "Awaiting confirmation" : r.status === "expired" ? "Expired" : "Resolved";
    const body = r.detailTruncated ? d.fullBody : r.detail || "";
    const run = 'data-run="' + esc(r.runId) + '"';
    const actions = pending ? btn("Decline","answer",{id:r.id,attrs:'data-allow="no" ' + run}) +
      btn("Approve once","answer",{cls:"button primary",glyph:"check",id:r.id,
        attrs:'data-allow="yes" ' + run + (body == null ? " disabled" : "")}) : "";
    return readingPanel(s,{
      kind:"Review request", title:r.label, person:session,
      context:[project?.name, task?.title, session?.mode === "sample" ? "Sample run" : ""],
      createdAt:r.createdAt, body, actions,
      status:'<i class="light ' + (pending || sending ? "amber" : "positive") + '" aria-hidden="true"></i>' + status +
        ' <small title="' + esc(r.runId) + '">Run ' + esc(String(r.runId || "").slice(-8)) + '</small>',
    });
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
                    // Plain words for what happens next (blind test 2 #1: "Linked · read-only" meant nothing).
                    x.name + " · " + (x.roomPeer ? roomDeviceLabel(x.roomPeer)
                      : x.mode === "managed" ? "gets it as its next turn" : x.mode === "linked" ? "you copy the context" : modes[x.mode] || x.mode),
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
  if (d.type === "rename-session")
    return shell(
      d,
      title("Rename session") +
        '<p class="form-hint">' + esc(d.provider) + " · " + esc(d.mode) +
        '. Earlier posts keep the name they were written with.</p><form class="form-grid" data-form="rename-session" data-id="' + esc(d.id) + '">' +
        field("Session name", '<input autofocus required maxlength="100" name="name" autocomplete="off" value="' + esc(d.name) + '">') +
        footer("Rename") + "</form>",
    );
  if (d.type === "delete-session") {
    const live = d.mode === "managed" && !["stopped", "failed", "offline"].includes(d.status);
    return shell(
      d,
      title("Delete " + d.name + "?") +
        '<p class="form-hint">The session leaves the sidebar and every task it joined. ' +
        "Its posts, transcript and usage history stay readable on their cards." +
        (live ? " Its managed run stops first, and any open approval expires." : "") +
        (d.mode === "linked" ? " The external terminal or IDE keeps running on its own." : "") +
        (d.branch ? " Its worktree on " + esc(d.branch) + " stays on disk." : "") +
        '</p><div class="modal-foot">' +
        btn("Cancel", "close-modal") +
        btn("Delete session", "confirm-delete-session", { cls: "button danger", glyph: "trash", id: d.id }) +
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
  if (d.type === "worktree-commit") {
    const rawFiles = (d.dirtyFiles || []).slice(0, 14);
    const parsePorcelain = (line) => {
      const m = String(line || "").match(/^\s*([^\s]+)\s+(.+)$/);
      if (!m) return { status: "M", path: String(line || "").trim() };
      const code = m[1] === "??" ? "A" : m[1].charAt(0).toUpperCase();
      return { status: code, label: m[1], path: m[2].trim() };
    };
    const listHtml = rawFiles.length
      ? '<ul class="wt-dialog-files">' + rawFiles.map(line => {
          const f = parsePorcelain(line);
          return `<li><code data-status="${esc(f.status)}">${esc(f.label || f.status)}</code> <span>${esc(f.path)}</span></li>`;
        }).join("") +
        ((d.dirtyFiles || []).length > 14 ? `<li class="wt-dialog-more">+${d.dirtyFiles.length - 14} more files</li>` : "") + "</ul>"
      : "";
    const n = d.dirtyCount || rawFiles.length;
    return shell(
      d,
      title(`Commit changes on ${d.branch}?`) +
        `<div class="wt-modal-stack"><p class="form-hint">Stages and commits <strong>${esc(String(n))}</strong> uncommitted ${n === 1 ? "file" : "files"} inside <code class="wt-branch-code">${esc(d.branch)}</code> so the branch is ready to merge.</p>` +
        listHtml +
        `<form class="form-grid" data-form="worktree-commit" data-id="${esc(d.id)}">` +
        field(
          "Commit message",
          `<input autofocus required maxlength="500" name="message" placeholder="Describe what changed on this branch" autocomplete="off">`,
        ) +
        footer(`Commit ${n} ${n === 1 ? "file" : "files"}`, "button primary") +
        "</form></div>",
    );
  }
  if (d.type === "worktree-merge") {
    const files = (d.changedFiles || []).slice(0, 12);
    const listHtml = files.length
      ? '<ul class="wt-dialog-files">' + files.map(f => `<li><code data-status="${esc(String(f.status || "").charAt(0).toUpperCase())}">${esc(f.status)}</code> <span>${esc(f.path)}</span></li>`).join("") +
        ((d.changedFiles || []).length > 12 ? `<li class="wt-dialog-more">+${d.changedFiles.length - 12} more files</li>` : "") + "</ul>"
      : "";
    return shell(
      d,
      title(`Merge ${d.branch} into ${d.baseBranch}?`) +
        `<div class="wt-modal-stack"><p class="form-hint">Merges <strong>${esc(String(d.ahead || 0))}</strong> ${d.ahead === 1 ? "commit" : "commits"} from <code class="wt-branch-code">${esc(d.branch)}</code> into <code class="wt-branch-code">${esc(d.baseBranch)}</code> with a conflict dry-run check first.${d.stat ? " " + esc(d.stat) + "." : ""}</p>` +
        listHtml +
        `<form class="form-grid" data-form="worktree-merge" data-id="${esc(d.id)}">` +
        `<label class="check-row"><input type="checkbox" name="removeAfter" value="1" checked> <span><strong>Remove worktree and delete branch after merging</strong> — cleans up <code class="wt-branch-code">${esc(d.branch)}</code> once merged cleanly.</span></label>` +
        footer(`Merge into ${d.baseBranch}`, "button primary") +
        "</form></div>",
    );
  }
  if (d.type === "worktree-remove") {
    const risky = (d.dirtyCount || 0) > 0 || (d.ahead || 0) > 0;
    const riskNote = risky
      ? `<p class="form-hint"><strong>Warning:</strong> This worktree still has ${[
          d.dirtyCount > 0 ? `${esc(d.dirtyCount)} uncommitted ${d.dirtyCount === 1 ? "file" : "files"}` : "",
          d.ahead > 0 ? `${esc(d.ahead)} unmerged ${d.ahead === 1 ? "commit" : "commits"} ahead of ${esc(d.baseBranch || "main")}` : "",
        ].filter(Boolean).join(" and ")}. Tick Force remove below if you want to discard that work.</p>`
      : `<p class="form-hint">Removes the separate checkout folder for <code class="wt-branch-code">${esc(d.branch)}</code> and deletes its branch. Your session history and messages stay on the board.</p>`;
    return shell(
      d,
      title(`Remove worktree for ${d.name}?`) +
        `<div class="wt-modal-stack">` +
        riskNote +
        `<form class="form-grid" data-form="worktree-remove" data-id="${esc(d.id)}">` +
        (risky
          ? `<label class="check-row"><input type="checkbox" name="force" value="1" required> <span><strong>Force remove and discard unmerged work</strong> — permanently deletes uncommitted files and branch <code class="wt-branch-code">${esc(d.branch)}</code>.</span></label>`
          : "") +
        footer(risky ? "Force remove worktree" : "Remove worktree", risky ? "button danger" : "button primary") +
        "</form></div>",
    );
  }
  // ⌘K palette (ui/search-palette.js): a static shell; app.js patches scopes and results.
  if (d.type === "search") return paletteShell(s);
  return "";
}
export function searchRows(s, q = "") {
  const term = q.trim().toLowerCase();
  const sample = !isGlobal(s) && Boolean(workspace(s)?.sample);
  const projects = s.data.workspaces.filter(p=>!p.sample || sample);
  const projectMap = new Map(projects.map(p=>[p.id,p]));
  const matches = (...text) => text.filter(Boolean).join(" ").toLowerCase().includes(term);
  const cs = s.data.tasks
      .filter(t => projectMap.has(t.workspaceId) && matches(t.title,t.goal,projectMap.get(t.workspaceId).name))
      .slice(0, 9),
    ss = s.data.sessions
      .filter(x => projectMap.has(x.workspaceId) && matches(x.name,x.provider,projectMap.get(x.workspaceId).name))
      .slice(0, 8);
  const foundProjects = projects.filter(p=>matches(p.name,p.path)).slice(0,8);
  const scoped = attentionItems(s.data,false);
  const sampleItems = sample ? attentionItems(s.data,true) : {owner:[],external:[]};
  const attention = sessionAttention([...scoped.owner,...sampleItems.owner]);
  const needs = [...scoped.owner,...sampleItems.owner,...scoped.external,...sampleItems.external].filter(item=>
    matches(item.row.label,item.project.name,item.task?.title,item.session.name,item.row.target)).slice(0,8);
  function resultName(name,project) {
    return '<span>'+esc(name)+'<small class="search-project-name"> · '+esc(project.name)+(project.sample ? ' · Sample' : '')+'</small></span>';
  }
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
              resultName(t.title,projectMap.get(t.workspaceId)) +
              stageName(t.stage,projectStages(s.data,t.workspaceId)) +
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
              resultName(x.name,projectMap.get(x.workspaceId)) +
              statusPill(x,attention.get(x.id)) +
              "</button>",
          )
          .join("")
      : "") +
    (needs.length ? "<h3>Requests</h3>"+needs.map(item=>'<button data-act="'+(item.kind === "approval" ? "request" : item.kind === "terminal" ? "open-session-terminal" : "input")+
      '" data-id="'+esc(item.row.id)+'">'+icon(item.kind === "approval" ? "prompt" : item.kind === "terminal" ? "terminal" : "ask")+resultName(item.row.label,item.project)+'</button>').join("") : "")+
    (foundProjects.length ? "<h3>Projects</h3>"+foundProjects.map(p=>projectChoice(p,"switch-workspace")).join("") : "")+
    (!cs.length && !ss.length && !foundProjects.length && !needs.length ? noItems("No matches") : "")
  );
}
