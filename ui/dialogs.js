import { transferDialog } from "./card-transfer.js";
import { roomRelay, selectedRelay } from "./space-relay.js";
import { projectAdminDialog } from "./project-admin.js";
import { groupDialog } from "./space-groups.js";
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
  stageWord,
  avatar,
  btn,
  noItems,
} from "./visuals.js";
import { T } from "./chat-th.js";
import { workspace, sessions, tasks, alphabeticalSessions, taskGroups, spaceChannelBinding } from "./views.js";
import {attentionItems, isGlobal, realProjects, sessionAttention} from "./portfolio.js";
import { readingPanel } from "./reader.js";
import { approveClass } from "./approve-tone.js";
import { renderSpaceDialog } from "./spaces.js";
import { agentWorkDialog } from "./agent-work.js";
import { swapDialog } from "./swap.js";
import { memoryDialog } from "./memory.js";
import { routineDialog } from "./night.js";
import { colabDialog } from "./colab.js";
import { filesDialog } from "./computer-screen.js";
import { secretRows } from "./space-admin.js";
import { paletteShell } from "./search-palette.js";
import { taskDeleteDialog } from "./task-menu.js";
import { taskBackDialog } from "./ready-check.js";
import { agentProfileDialog } from "./agent-profile.js";
import { agentLibraryDialog, startFromField, startTemplate, fromTemplateTag, uniqueName, words as templateWords } from "./agent-library.js";
import { agentFace } from "./faces.js";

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
      title: T("Close dialog", "ปิดหน้าต่าง"),
    }) +
    "</div>"
  );
}
function footer(label) {
  return (
    '<div class="modal-foot">' +
    btn(T("Cancel", "ยกเลิก"), "close-modal", { cls: "button" }) +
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
    esc(p.sample ? T("Sample project · recorded sessions", "โปรเจกต์ตัวอย่าง · เซสชันที่บันทึกไว้") : p.path || T("No folder attached", "ยังไม่ได้แนบโฟลเดอร์"))+'</small></span>'+icon("right",14)+'</button>';
}

export function dialogContent(s) {
  const d = s.dialog;
  if (!d) return "";
  if (typeof d.type === "string" && d.type.startsWith("aw-")) return agentWorkDialog(s);
  if (d.type === "swap") return swapDialog(s);
  if (d.type === "bring-cards" || d.type === "save-cards") return shell(d, title(d.heading) + transferDialog(d));
  if (d.type === "memory") return memoryDialog(s);
  if (d.type === "routine") return routineDialog(s);
  if (d.type === "computer-files") return filesDialog(s);
  if (d.type === "colab-start") return colabDialog(s, secretRows(s, s.spaceDetail).map((k) => k.keyName));
  if (d.type === "task-delete") return taskDeleteDialog(s);
  if (d.type === "task-back") return taskBackDialog(s);
  if (d.type === "ap-profile") return agentProfileDialog(s);
  if (typeof d.type === "string" && d.type.startsWith("al-")) return agentLibraryDialog(s);
  if (typeof d.type === "string" && d.type.startsWith("pa-")) return projectAdminDialog(s);
  if (d.type === "sg-rename") return groupDialog(s);
  if (typeof d.type === "string" && d.type.startsWith("space-")) {
    return renderSpaceDialog(s);
  }
  if (d.type === "project") {
    return shell(d,title(T("New project", "โปรเจกต์ใหม่"))+'<form class="form-grid" data-form="project">'+
      field(T("Project name", "ชื่อโปรเจกต์"),'<input autofocus name="name" required autocomplete="off" placeholder="' + T("e.g. Store API", "เช่น ระบบร้านค้า") + '">')+
      field(T("Workflow stages (optional)", "ขั้นของงาน (ไม่บังคับ)"),'<input name="stages" aria-describedby="workflow-hint" placeholder="' + T("Open, In progress, In review, Done", "รอทำ, กำลังทำ, รอตรวจ, เสร็จแล้ว") + '">')+
      '<p class="field-note" id="workflow-hint">' + T("Separate stages with commas, in working order. Tasks in the last stage count as complete.", "คั่นแต่ละขั้นด้วยจุลภาค เรียงตามลำดับงาน งานในขั้นสุดท้ายนับว่าเสร็จแล้ว") + '</p>'+
      field(T("Checkout folder (optional)", "โฟลเดอร์งาน (ไม่บังคับ)"),'<span class="input-with-button"><input name="path" autocomplete="off" placeholder="' + T("Attach a folder now or later", "แนบตอนนี้หรือภายหลังก็ได้") + '">'+
        btn(T("Browse…", "เลือก…"),"pick-folder",{glyph:"folder"})+'</span>')+footer(T("Create project", "สร้างโปรเจกต์"))+'</form>');
  }
  if (d.type === "attach-project") {
    const project = s.data.workspaces.find(p => p.id === d.id);
    // Batch 1 S3: Locate… for a project whose folder is gone from disk uses the same form.
    return shell(d,title(project?.missing ? T("Locate the folder", "หาตำแหน่งโฟลเดอร์") : T("Attach a folder", "แนบโฟลเดอร์"))+'<p class="form-hint">'+esc(project?.name)+
      (project?.missing ? ' · '+esc(T("Was at ","เดิมอยู่ที่ ")+project.path) : '')+'</p><form class="form-grid" data-form="attach-project" data-id="'+esc(d.id)+'">'+
      field(T("Checkout folder", "โฟลเดอร์งาน"),'<span class="input-with-button"><input autofocus name="path" required autocomplete="off" placeholder="' + T("Select the project checkout", "เลือกโฟลเดอร์ของโปรเจกต์") + '">'+
        btn(T("Browse…", "เลือก…"),"pick-folder",{glyph:"folder"})+'</span>')+footer(T("Attach folder", "แนบโฟลเดอร์"))+'</form>');
  }
  if (d.type === "capture-idea") {
    return shell(d,title(T("Capture idea", "จดไอเดีย"))+'<form class="form-grid" data-form="idea">'+
      field(T("Idea", "ไอเดีย"),'<input autofocus name="title" required placeholder="' + T("What would you like to work on?", "อยากทำอะไร") + '">')+
      '<p class="field-note">' + T("Find this in Unassigned ideas until you choose a project.", "ดูได้ใน ไอเดียที่ยังไม่มีโปรเจกต์ จนกว่าคุณจะเลือกโปรเจกต์") + '</p>'+footer(T("Save idea", "บันทึกไอเดีย"))+'</form>');
  }
  if (d.type === "assign-idea") {
    const item = (s.data.ideas || []).find(row=>row.id===d.id), projects = realProjects(s.data);
    if (!item) return shell(d,title(T("Idea assigned", "เลือกโปรเจกต์ให้ไอเดียแล้ว"))+noItems(T("This idea is no longer unassigned.", "ไอเดียนี้มีโปรเจกต์แล้ว")));
    return shell(d,title(T("Assign idea", "เลือกโปรเจกต์ให้ไอเดีย"))+'<p class="form-hint">'+esc(item.title)+'</p>'+(projects.length ?
      '<form class="form-grid" data-form="assign-idea" data-id="'+esc(item.id)+'">'+
      field(T("Project", "โปรเจกต์"),'<select autofocus name="workspaceId" required><option value="">' + T("Choose a project…", "เลือกโปรเจกต์…") + '</option>'+
        opts(projects.map(p=>[p.id,p.name]))+'</select>')+'<p class="field-note">' + T("Creates a task in the project’s first stage.", "จะสร้างงานในขั้นแรกของโปรเจกต์") + '</p>'+footer(T("Create task", "สร้างงาน"))+'</form>' :
      '<p class="form-hint">' + T("Create a project first. This idea will stay in your list.", "สร้างโปรเจกต์ก่อน ไอเดียนี้จะยังอยู่ในรายการ") + '</p><div class="modal-foot">'+btn(T("New project", "โปรเจกต์ใหม่"),"new-project",{cls:"button primary"})+'</div>'));
  }
  if (d.type === "project-target") {
    const projects = realProjects(s.data);
    return shell(d,title(T("Choose a project", "เลือกโปรเจกต์"))+'<p class="form-hint">' + T("Where should the new session work?", "ให้เซสชันใหม่ทำงานที่ไหน") + '</p><div class="workspace-list">'+
      (projects.length ? projects.map(p=>projectChoice(p,"start-project-session")).join("") : noItems(T("No projects yet", "ยังไม่มีโปรเจกต์")))+
      '</div><div class="modal-foot">'+btn(T("New project", "โปรเจกต์ใหม่"),"new-project",{cls:"button primary",glyph:"plus"})+'</div>');
  }
  if (d.type === "input") {
    const row = (s.data.inputs || []).find(item=>item.id===d.id && item.questionId === d.questionId);
    if (!row) return shell(d,title(T("Request closed", "คำขอนี้ปิดแล้ว"))+noItems(T("This question already has a recorded response.", "คำถามนี้มีคำตอบแล้ว"))+
      '<div class="modal-foot">'+btn(T("Done", "เสร็จ"),"close-modal",{cls:"button primary"})+'</div>');
    const project = s.data.workspaces.find(p=>p.id===row.workspaceId), task = s.data.tasks.find(t=>t.id===row.taskId && t.workspaceId===row.workspaceId);
    const person = s.data.sessions.find(x=>x.id===row.sessionId && x.workspaceId===row.workspaceId), external = row.target !== "you";
    return shell(d,title(external ? T("Record an external response", "บันทึกคำตอบจากคนอื่น") : T("Answer question", "ตอบคำถาม"))+'<h3 class="portfolio-question">'+esc(row.label)+'</h3>'+
      originList([[T("Project", "โปรเจกต์"),project?.name],[T("Task", "งาน"),task?.title],[T("Asked by", "ถามโดย"),person?.name],[T("For", "ถึง"),external ? row.target : T("You", "คุณ")],
        ...(row.runId ? [[T("Run", "รัน"),row.runId]] : [])])+
      '<form class="form-grid" data-form="input" data-id="'+esc(row.id)+'" data-question="'+esc(row.questionId)+'">'+
      field(external ? T("Response from ","คำตอบจาก ")+row.target : T("Your answer", "คำตอบของคุณ"),'<textarea autofocus name="body" required rows="4" data-draft="input-'+esc(row.id)+'"></textarea>')+
      '<p class="field-note">'+T(`Your response is posted as a reply to this question on the original card, addressed to ${esc(person?.name)}.`,`คำตอบจะโพสต์ใต้คำถามนี้บนการ์ดเดิม ส่งถึง ${esc(person?.name)}`)+'</p>'+
      footer(external ? T("Record response", "บันทึกคำตอบ") : T("Post answer", "ส่งคำตอบ"))+'</form>');
  }
  if (d.type === "investigate") {
    const task = tasks(s).find(t=>t.id===d.id);
    const members = taskGroups(s).get(d.id) || [];
    if (!task || !members.length) return shell(d,title(T("Ask an agent", "ถามเอเจนต์"))+noItems(T("Add an agent to this task first.", "เพิ่มเอเจนต์ในงานนี้ก่อน")));
    return shell(d,title(T("Ask an agent", "ถามเอเจนต์"))+'<p class="form-hint">'+esc(task.title)+'</p><form class="form-grid" data-form="investigate" data-task="'+esc(task.id)+'">'+
      field(T("Ask", "ถาม"),'<select name="recipientId" required>'+opts(members.map(p=>[p.id,p.name+" · "+(modes[p.mode]||p.provider)]))+'</select>')+
      field(T("What should they investigate?", "อยากให้หาคำตอบเรื่องอะไร"),'<textarea autofocus name="body" rows="3" required maxlength="12000" data-draft="investigate-'+esc(task.id)+'" placeholder="' + T("Which test failed, and what does its output tell us?", "เช่น เทสต์ไหนไม่ผ่าน และผลลัพธ์บอกอะไร") + '"></textarea>')+
      '<p class="field-note">' + T("Managed sessions pick up questions between turns. Linked sessions can read them through their board connection.", "เซสชันที่ Century ดูแลจะรับคำถามระหว่างรอบ ส่วนเซสชันที่เชื่อมไว้อ่านได้ผ่านการเชื่อมต่อบอร์ด") + '</p>'+
      footer(T("Post question", "โพสต์คำถาม"))+'</form>');
  }
  if (d.type === "quick-start") {
    const sample = Boolean(workspace(s)?.sample);
    const members = taskGroups(s);
    const done = new Set(projectStages(s.data,s.workspaceId).filter(p=>p.done).map(p=>p.stage));
    const shared = tasks(s).find(task => !done.has(task.stage) && members.get(task.id)?.length > 1);
    const explore = shared ? btn(sample ? T("Explore sample conversation", "ดูบทสนทนาตัวอย่าง") : T("Open shared task", "เปิดงานที่ทำร่วมกัน"), "task", {id:shared.id, cls:"button"}) : "";
    const next = sample ? btn(T("Open your folder", "เปิดโฟลเดอร์ของคุณ"),"new-workspace",{cls:"button primary",glyph:"folder-plus"})
      : sessions(s).length < 2 ? btn(T("New session", "เซสชันใหม่"),"new-session",{cls:"button primary",glyph:"plus"})
      : btn(T("New task", "งานใหม่"),"new-task",{cls:"button primary",glyph:"plus"});
    return shell(d, title(T("Work together in Century", "ทำงานร่วมกันใน Century")) +
      (sample ? '<p class="guide-intro">' + T("This workspace contains recorded sessions. Open your project folder to work with live agents.", "โปรเจกต์นี้มีแต่เซสชันที่บันทึกไว้ เปิดโฟลเดอร์ของคุณเพื่อทำงานกับเอเจนต์จริง") + '</p>' : "") +
      '<ol class="guide-steps"><li><div><strong>' + T("Choose a project", "เลือกโปรเจกต์") + '</strong><p>' + T("A project can start with ideas and tasks. Attach its checkout to open an in-window terminal from a card or launch coding tools in the same folder.", "โปรเจกต์เริ่มจากไอเดียและงานได้เลย แนบโฟลเดอร์เมื่ออยากเปิดเทอร์มินัลจากการ์ดหรือเปิดเครื่องมือเขียนโค้ดในโฟลเดอร์นั้น") + '</p></div></li>' +
      '<li><div><strong>' + T("Add two sessions", "เพิ่มสองเซสชัน") + '</strong><p>' + T("In New session, choose In Century to run Codex, Claude or Grok in Century's terminal, Native terminal for a separate window, or Link existing for an open terminal. You can add the same tool twice.", "ใน เซสชันใหม่ เลือก ใน Century เพื่อรัน Codex, Claude หรือ Grok ในเทอร์มินัลของ Century เลือก เทอร์มินัลของระบบ ถ้าอยากเปิดหน้าต่างแยก หรือ ติดตามจากภายนอก ถ้าเปิดเทอร์มินัลไว้แล้ว เพิ่มเครื่องมือเดียวกันสองครั้งก็ได้") + '</p></div></li>' +
      '<li><div><strong>' + T("Start a conversation on a task", "เริ่มบทสนทนาในงาน") + '</strong><p>' + T("Choose New task, select both agents, then post a Question to Everyone on task. Use Reply to answer a specific question.", "กด งานใหม่ เลือกเอเจนต์ทั้งสอง แล้วโพสต์ คำถาม ถึง ทุกคนในงาน ใช้ปุ่ม ตอบ เมื่อต้องการตอบคำถามใดคำถามหนึ่ง") + '</p></div></li></ol>' +
      '<p class="guide-delivery">' + T("Managed Codex picks up questions between turns. For a native or linked terminal, open its session and choose <strong>Board connection</strong> for the inbox and reply commands.", "Codex ที่ Century ดูแลจะรับคำถามระหว่างรอบ ถ้าเป็นเทอร์มินัลของระบบหรือที่เชื่อมไว้ ให้เปิดเซสชันแล้วเลือก <strong>การเชื่อมต่อบอร์ด</strong> เพื่อดูคำสั่งอ่านและตอบข้อความ") + '</p>' +
      '<div class="modal-foot">'+explore+next+'</div>');
  }
  if (d.type === "members") {
    const task = tasks(s).find(task => task.id === d.id);
    if (!task) return shell(d, title(T("Task unavailable", "เปิดงานนี้ไม่ได้")));
    const joined = new Set(taskGroups(s).get(task.id).map(person => person.id));
    const roster = alphabeticalSessions(s).filter(person => !person.roomPeer || joined.has(person.id));
    const locals = roster.filter(person => person.mode !== "sample" && !person.roomPeer);
    const th = s.settings?.language === "th";
    const profiles = s.relayProfiles || [];
    const { hosted: hostedCloud, choose, profile, ready: relayReady } = roomRelay(s, task.id);
    const taskLinks = (s.data.teamLinks || []).filter(link => link.taskId === task.id);
    const canCloudInvite = hostedCloud || taskLinks.length === 0;
    const relayChoice = !profiles.length
      ? '<p class="form-hint">' + (th ? "เพิ่มรีเลย์เพื่อแชร์ห้องนี้กับคอมพิวเตอร์เครื่องอื่นของคุณ" : "Add a relay to share this room with your other computers.") + '</p>'
      : choose ? field(th ? "รีเลย์" : "Relay",
          '<select data-change="room-relay" required><option value="">' + (th ? "เลือกรีเลย์" : "Choose a relay") + '</option>' +
          profiles.map(r => `<option value="${esc(r.id)}" ${profile?.id === r.id ? "selected" : ""} ${selectedRelay(s, r.id) ? "" : "disabled"}>${esc(r.label)} · ${esc(r.origin)}</option>`).join("") +
          '</select>') : "";
    const codeBanner = d.relayCode
      ? '<div class="team-code-box">' +
        '<span class="team-code-label">' + esc(th ? "โค้ดเชิญใช้ครั้งเดียว (อายุ 24 ชม.) — ส่งให้เครื่องอื่นวางเพื่อเข้าร่วม" : "One-use invite code (valid 24h) — paste on another Mac or Windows PC") + '</span>' +
        '<div class="input-with-button"><input type="text" readonly value="' + esc(d.relayCode) + '" onclick="this.select()">' +
        btn(th ? "คัดลอก" : "Copy", "copy-relay-code", { cls: "button compact", glyph: "copy" }) + '</div></div>'
      : "";
    const remoteActions = [false, 0].includes(workspace(s)?.sample) ?
      '<div class="team-remote-section">' +
        '<div class="team-relay-card">' +
          '<div class="team-relay-head">' +
            '<div class="team-relay-title">' +
              '<strong>' + esc(th ? "Cloud Relay (ข้ามอินเทอร์เน็ต)" : "Cloud Relay") + '</strong>' +
              '<span class="team-relay-badge ' + (relayReady ? "is-ready" : "") + '">' +
                esc(relayReady ? (hostedCloud ? (th ? "ห้องแชร์ออนไลน์แล้ว" : "Room shared") : (th ? "พร้อมใช้งาน" : "Ready")) : (!profiles.length ? (th ? "ยังไม่มีรีเลย์" : "No relay yet") : choose ? (th ? "เลือกรีเลย์" : "Choose a relay") : (th ? "ออฟไลน์" : "Offline"))) +
              '</span>' +
            '</div>' +
            btn(th ? "เพิ่มรีเลย์…" : "Add relay…", "profile-add", { cls: "button compact" }) +
          '</div>' +
          relayChoice +
          (canCloudInvite
            ? '<div class="team-relay-actions">' +
                btn(
                  hostedCloud
                    ? (th ? "สร้างโค้ดเชิญเพิ่ม (Cloud)" : "Create another Cloud invite code")
                    : (th ? "แชร์ห้องผ่าน Cloud และสร้างโค้ดเชิญ" : "Share via Cloud Relay & copy code"),
                  "team-relay-invite",
                  { id: task.id, cls: "button" + (relayReady ? " primary" : ""), glyph: "plus", attrs: relayReady ? "" : "disabled" },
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
        attrs:'data-task="'+esc(task.id)+'" data-joined="true" aria-label="'+(th ? `แชร์ ${esc(person.name)} กับทุกเครื่อง` : `Share ${esc(person.name)} with every device`)+'"'}) : "";
      return `<div class="member-choice" role="listitem" aria-label="${esc(person.name + " · " + detail)}">${agentFace(person, "small")}
        <span class="row-text"><strong>${esc(person.name)}</strong><small>${esc(detail)}</small></span>
        ${share}${btn(isMember ? (th ? "นำออก" : "Remove") : (th ? "เพิ่ม" : "Add"), "participate", {id:person.id,cls:"button compact",
          title:(isMember ? (th ? "นำออก: " : "Remove ") : (th ? "เพิ่ม " : "Add "))+person.name,
          attrs:'data-task="'+esc(task.id)+'" data-joined="'+(!isMember)+'" aria-label="'+
            (th ? (isMember ? `นำ ${esc(person.name)} ออกจาก${space ? "ห้องนี้" : "งาน"}` : `เพิ่ม ${esc(person.name)} เข้า${space ? "ห้องนี้" : "งาน"}`) : (isMember ? 'Remove ' : 'Add ')+esc(person.name)+(isMember ? (space ? ' from this channel' : ' from task') : (space ? ' to this channel' : ' to task')))+'"'})}</div>`;
    }).join("");
    // Blind user 2 #10: an agent of another device can only be seated from that device (Add runs
    // the agent's own enrollment there: its folder, its CLI, its relay link), so this dialog lists
    // those agents with their device and an "Ask <device> to add it" button that posts a short
    // request in the channel, which the other device's people read. Decided: a request note, not a
    // remote enrollment, because no device may start or bind another device's agent.
    const elsewhere = space ? otherDeviceAgents(s, space, joined) : [];
    const remoteRows = elsewhere.map(a => {
      const label = th ? `ขอให้ ${a.device} เพิ่ม` : `Ask ${a.device} to add it`;
      return `<div class="member-choice is-elsewhere" role="listitem" aria-label="${esc(a.name + " · " + (a.provider ? a.provider + " · " : "") + (th ? "บน " : "on ") + a.device)}">${agentFace(a, "small")}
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
    const heading = space ? (th ? "สมาชิกในห้อง" : "Channel members") : (th ? "เอเจนต์ในการ์ด" : "Agents on this task");
    return shell(d, title(heading) + '<p class="form-hint">'+ esc(task.title) + '</p>' + spaceHint +
      '<div class="member-choices" role="list" aria-label="'+esc(th ? "เอเจนต์" : "People")+'">'+(rows || noItems(th ? "โปรเจกต์นี้ยังไม่มีเซสชัน" : "No sessions in this workspace"))+'</div>' + elsewhereList +
      (space && remoteActions ? '<details class="team-advanced"' + (d.advanced ? ' open' : '') + '><summary>' + esc(th ? "วิธีเข้าร่วมอื่น: รีเลย์และโค้ดเชิญ (ขั้นสูง)" : "Other ways to join: relay and invite codes (advanced)") + "</summary>" + remoteActions + "</details>" : remoteActions) +
      '<div class="modal-foot">' + btn(th ? "เสร็จ" : T("Done", "เสร็จ"),"close-modal",{cls:"button primary"}) + '</div>');
  }
  if (d.type === "choose-session") {
    const allowed = new Set(realProjects(s.data).map(p=>p.id));
    const roster = isGlobal(s) ? s.data.sessions.filter(x=>allowed.has(x.workspaceId)) : alphabeticalSessions(s);
    const attention = sessionAttention(attentionItems(s.data,!isGlobal(s) && Boolean(workspace(s)?.sample)).owner);
    const rows = roster.map(session =>
      `<button type="button" class="workspace-choice session-choice" data-act="session" data-id="${esc(session.id)}"
        aria-current="${session.id === s.sessionId}">
        ${agentFace(session, "small")}<span class="row-text"><strong>${esc(session.name)}</strong>
        <small>${esc(isGlobal(s) ? s.data.workspaces.find(p=>p.id===session.workspaceId)?.name : modes[session.mode] || session.provider)}</small></span>${statusPill(session,attention.get(session.id))}</button>`).join("");
    return shell(d, title(T("Switch session", "สลับเซสชัน")) + '<div class="workspace-list">' + rows + "</div>");
  }
  if (d.type === "workspaces") {
    const real = realProjects(s.data);
    return shell(
      d,
      title(T("Projects", "โปรเจกต์")) +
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
                  esc(w.path || T("No folder attached", "ยังไม่ได้แนบโฟลเดอร์")) +
                  "</small></span>" +
                  (w.id === s.workspaceId ? icon("check") : icon("right", 14)) +
                  "</button>",
              )
              .join("")
          : noItems(T("No workspaces yet", "ยังไม่มีโปรเจกต์"), T("Open a local folder or create a project to get started.", "เปิดโฟลเดอร์ในเครื่องหรือสร้างโปรเจกต์เพื่อเริ่มต้น"))) +
        '</div><div class="modal-foot">' +
        btn(T("New project", "โปรเจกต์ใหม่"),"new-project",{cls:"button primary",glyph:"plus"})+
        btn(T("Open workspace", "เปิดโฟลเดอร์"), "new-workspace", {
          cls: "button",
          glyph: "folder-plus",
        }) +
        "</div>",
    );
  }
  if (d.type === "workspace")
    return shell(
      d,
      title(T("Open workspace", "เปิดโฟลเดอร์")) +
        '<form data-form="workspace" class="form-grid">' +
        field(
          T("Checkout folder", "โฟลเดอร์งาน"),
          '<span class="input-with-button"><input name="path" required placeholder="C:\\projects\\my-app" value="' +
            esc(d.path || "") +
            '" data-draft="workspace-path" autocomplete="off">' +
            btn(T("Browse…", "เลือก…"), "pick-folder", { cls: "button", glyph: "folder" }) +
            "</span>",
        ) +
        field(
          T("Workspace name", "ชื่อโปรเจกต์"),
          '<input name="name" required maxlength="100" value="' +
            esc(d.name || "") +
            '" data-draft="workspace-name" autocomplete="off" placeholder="' + T("Workspace name", "ชื่อโปรเจกต์") + '">',
        ) +
        footer(T("Open workspace", "เปิดโฟลเดอร์")) +
        "</form>",
    );
  if (d.type === "new-task") {
    const roster = alphabeticalSessions(s);
    const workflow = projectStages(s.data,s.workspaceId);
    const people = roster.length ? `<fieldset class="new-task-members"><legend>${T("Agents", "เอเจนต์")} <small>${T("(optional)", "(ไม่บังคับ)")}</small></legend>
      <div>${roster.map(person=>`<label><input type="checkbox" name="participantIds" value="${esc(person.id)}">
        ${agentFace(person, "tiny")}<span>${esc(person.name)}</span></label>`).join("")}</div></fieldset>` : "";
    return shell(
      d,
      title(T("New task", "งานใหม่")) +
        '<form data-form="task" data-project="'+esc(s.workspaceId)+'" class="form-grid">' +
        field(
          T("Task name", "ชื่องาน"),
          '<input autofocus required maxlength="160" name="title" data-draft="new-task-title" placeholder="' + T("What needs to be done?", "ต้องทำอะไร") + '">',
        ) +
        field(
          T("Goal", "เป้าหมาย"),
          '<textarea name="goal" rows="4" maxlength="8000" data-draft="new-task-goal" placeholder="' + T("What outcome should the next session aim for?", "อยากได้ผลลัพธ์แบบไหน") + '"></textarea>',
        ) +
        field(
          T("Stage", "สถานะ"),
          '<select name="stage">' +
            opts(workflow.map(row=>[row.stage,stageWord(row.stage,row.label)]), d.stage || workflow[0].stage) +
            "</select>",
        ) +
        people + footer(T("Create task", "สร้างงาน")) +
        "</form>",
    );
  }
  if (d.type === "new-session") {
    const w = workspace(s),
      type = w?.sample ? "sample" : w?.folderless ? "linked" : d.mode || "managed";
    const th = s.settings?.language === "th", T = (en, thai) => (th ? thai : en);
    const choices = [
      ["managed", T("In Century", "ใน Century")],
      ["native", T("Native terminal", "เทอร์มินัลของระบบ")],
      ["linked", T("Track external", "ติดตามจากภายนอก")],
    ];
    const descriptions = {
      managed: T("Runs inside Century. Codex, Claude, Grok, Agy, OpenCode and Pi open in Century's own terminal, where you type slash commands and answer their prompts, on call for the board: they answer posts addressed to them or to everyone on their card. Codex can also run without a terminal, with its transcript and approvals as cards here.", "รันใน Century เครื่องมืออย่าง Codex, Claude, Grok, Agy, OpenCode และ Pi เปิดในเทอร์มินัลของ Century คุณพิมพ์ slash command และตอบคำถามได้ที่นั่น เอเจนต์พร้อมรับงานจากบอร์ดและตอบโพสต์ที่ส่งถึงตัวเองหรือถึงทุกคนบนการ์ด ส่วน Codex รันโดยไม่มีเทอร์มินัลได้ด้วย แล้วบันทึกการทำงานกับคำขออนุญาตจะมาเป็นการ์ดที่นี่"),
      native: T("Opens Agy, Claude, Codex, OpenCode, Pi or Grok in a separate terminal window in this folder, connected to the board.", "เปิด Agy, Claude, Codex, OpenCode, Pi หรือ Grok ในหน้าต่างเทอร์มินัลแยกที่โฟลเดอร์นี้ และเชื่อมกับบอร์ดให้"),
      linked: T("Only records a terminal or IDE you run yourself. Century does not start anything, so the session sees board posts only if that terminal runs century-board.", "บันทึกไว้ว่าคุณเปิดเทอร์มินัลหรือ IDE เองอยู่ Century ไม่ได้เปิดอะไรให้ เซสชันจะเห็นโพสต์บนบอร์ดก็ต่อเมื่อเทอร์มินัลนั้นรัน century-board"),
      sample:
        T("This session belongs to the sample workspace. Open a local folder to run an installed tool.", "เซสชันนี้อยู่ในโปรเจกต์ตัวอย่าง เปิดโฟลเดอร์ในเครื่องเพื่อรันเครื่องมือที่ติดตั้งไว้"),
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
        ? p + (installedMap.get(p) ? T(" · installed", " · ติดตั้งแล้ว") : T(" · not found", " · ไม่พบ"))
        : p === "Other" ? T("Other", "อื่น ๆ") : p;
      return [p, label];
    });
    const cards = tasks(s);
    // Agent library (Batch 1 S4): Start from a template; the fields it fills are tagged.
    if (d.template === undefined && s.library?.pending) { d.template = s.library.pending; s.library.pending = ""; }
    const tpl = type === "sample" ? null : startTemplate(s, d);
    const tplProvider = tpl && list.includes(tpl.provider) ? tpl.provider : "";
    const tag = (on) => (on ? fromTemplateTag() : "");
    const tuneOpt = (name) => tpl?.[name] && tplProvider ? ' data-provider="' + esc(tplProvider) + '"><option value="">' + T("Provider default", "ค่าเริ่มต้นของผู้ให้บริการ") + '</option><option value="' + esc(tpl[name]) + '" selected>' + esc(tpl[name]) + "</option>" : "><option value=\"\">" + T("Provider default", "ค่าเริ่มต้นของผู้ให้บริการ") + "</option>";
    const codexFirst = (tplProvider || (list.includes(s.defaultProvider) ? s.defaultProvider : list[0])) === "Codex";
    return shell(
      d,
      title(T("New session", "เซสชันใหม่")) +
        (type !== "sample" ? startFromField(s, d) : "") +
        (type !== "sample"
          ? '<div class="mode-tabs" aria-label="' + T("Session connection", "วิธีเชื่อมต่อเซสชัน") + '">' +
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
        esc(descriptions[type]) + (w?.folderless ? T(' Attach a folder to run an installed tool here.', ' แนบโฟลเดอร์ก่อนเพื่อรันเครื่องมือที่ติดตั้งไว้') : '') +
        '</p><form class="form-grid" data-form="session" data-project="'+esc(w?.id)+'" data-mode="' +
        type +
        '">' +
        '<label class="field"><span>' + T("Tool", "เครื่องมือ") + tag(tplProvider) + '</span><select name="provider"' + (tplProvider ? "" : ' data-draft="provider-' + type + '"') + ">" +
          opts(toolOptions, tplProvider || s.defaultProvider || "") + "</select></label>" +
        // Agy's CLI account (agy-accounts.js fills it when AGY Swap has several).
        (type === "managed" || type === "native" ? '<div class="agy-account" hidden></div>' : "") +
        '<label class="field"><span>' + T("Nickname (optional)", "ชื่อเรียก (ไม่บังคับ)") + tag(tpl) + '</span><input name="name" maxlength="100" data-draft="new-session-name" placeholder="' + T("Leave blank for a numbered name", "เว้นว่างไว้เพื่อใช้ชื่อพร้อมเลข") + '" autocomplete="off"' +
          (tpl ? ' value="' + esc(uniqueName(templateWords(tpl, s.settings?.language === "th").name, s.data?.sessions)) + '"' : "") + "></label>" +
        (type === "linked"
          ? field(
              T("Terminal or IDE location (optional)", "เทอร์มินัลหรือ IDE อยู่ที่ไหน (ไม่บังคับ)"),
              '<input name="locator" maxlength="500" data-draft="new-session-locator" placeholder="' + T("Leave blank to use provider + folder, or e.g. VS Code · Terminal 2", "เว้นว่างเพื่อใช้ชื่อเครื่องมือและโฟลเดอร์ หรือเช่น VS Code · Terminal 2") + '">',
            )
          : "") +
        field(
          T("Task", "งาน"),
          '<select name="taskId" data-draft="new-session-task"><option value="">' + T("No task selected", "ไม่เลือกงาน") + '</option>' +
            opts(cards.map((t) => [t.id, t.title])) +
            "</select>",
        ) +
        (type === "managed"
          ? '<fieldset class="codex-run"' + (codexFirst ? "" : " hidden") + '><legend>' + T("How Codex runs", "Codex รันแบบไหน") + "</legend>" +
            [["terminal", T("In Century terminal", "เทอร์มินัลใน Century"),
              T("Type slash commands and set /approvals yourself. Its prompts show as Needs you.", "พิมพ์ slash command และตั้ง /approvals เองได้ คำถามของมันขึ้นใน รอคุณอยู่")],
             ["cards", T("No terminal, approvals as cards", "ไม่มีเทอร์มินัล อนุญาตผ่านการ์ด"),
              T("Century drives Codex directly. Each command to approve arrives as a card.", "Century สั่ง Codex โดยตรง คำสั่งที่ต้องขออนุญาตจะมาเป็นการ์ด")]]
              .map(([id, label, note]) => '<label class="codex-run-opt"><input type="radio" name="codexRun" value="' + id + '"' + (id === "terminal" ? " checked" : "") +
                '> <span><strong>' + label + "</strong><small>" + note + "</small></span></label>").join("") +
            "</fieldset>"
          : "") +
        (type === "managed" || type === "native"
          ? '<div class="session-tuning" hidden>' +
            '<label class="field"><span>' + T("Model", "โมเดล") + tag(tpl?.model && tplProvider) + '</span><select name="model" data-menu-search="' + T("Search models", "ค้นหาโมเดล") + '" data-menu-error-title="' + esc(T("Couldn't list models", "โหลดรายการโมเดลไม่ได้")) + '"' + tuneOpt("model") + "</select></label>" +
            '<label class="field"><span>' + T("Effort", "ระดับการคิด") + tag(tpl?.effort && tplProvider) + '</span><select name="effort" data-menu-error-title="' + esc(T("Couldn't list efforts", "โหลดระดับการคิดไม่ได้")) + '"' + tuneOpt("effort") + "</select></label>" +
            '<p class="field-note session-tuning-note">' + T("Claude, Grok, Agy and Codex in a terminal start on this model and effort. Change it later on the session page.", "Claude, Grok, Agy และ Codex ในเทอร์มินัลจะเริ่มด้วยโมเดลและระดับการคิดนี้ เปลี่ยนภายหลังได้ในหน้าเซสชัน") + '</p>' +
            '<div class="field-note session-tuning-error" hidden></div></div>' +
            field(
              T("First message (optional)", "ข้อความแรก (ไม่บังคับ)"),
              '<textarea name="firstMessage" rows="2" maxlength="12000" data-draft="new-session-first" placeholder="' + T("What should this session start on? Needs a task.", "ให้เซสชันนี้เริ่มจากอะไร (ต้องเลือกงานก่อน)") + '"></textarea>',
            ) +
            '<p class="field-note">' + T("Posted on the task as a question to this session. ", "จะโพสต์ในงานเป็นคำถามถึงเซสชันนี้ ") +
            (type === "native"
              ? T("Claude, Codex, Grok and Agy start on it as soon as their terminal opens. OpenCode and Pi open as usual.", "Claude, Codex, Grok และ Agy เริ่มทำทันทีที่เทอร์มินัลเปิด ส่วน OpenCode และ Pi เปิดตามปกติ")
              : T("Terminal agents read it as soon as they start; Codex without a terminal takes it as its first turn.", "เอเจนต์ในเทอร์มินัลจะอ่านทันทีที่เริ่ม ส่วน Codex ที่ไม่มีเทอร์มินัลจะทำเป็นรอบแรก")) +
            "</p>" +
            (type === "native"
              ? '<label class="check-row"><input type="checkbox" name="onCall" value="1" checked> <span>' + T("<strong>Stay on call</strong> — Claude, Codex, Grok and Agy read the board when they start and keep answering posts addressed to them or to everyone on their card.", "<strong>พร้อมรับงานตลอด</strong> Claude, Codex, Grok และ Agy จะอ่านบอร์ดเมื่อเริ่ม และตอบโพสต์ที่ส่งถึงตัวเองหรือถึงทุกคนบนการ์ดต่อเนื่อง") + '</span></label>'
              : "") +
            '<label class="check-row"><input type="checkbox" name="worktree" value="1"> <span>' + T("<strong>Own git worktree</strong> — work on a new branch in a separate checkout beside the project, so it never edits the same files as other sessions. The project must be a git repository with at least one commit.", "<strong>แยก git worktree</strong> ทำงานบน branch ใหม่ในโฟลเดอร์แยกข้างโปรเจกต์ จึงไม่แก้ไฟล์ชนกับเซสชันอื่น โปรเจกต์ต้องเป็น git repo ที่มีอย่างน้อยหนึ่ง commit") + '</span></label>'
          : "") +
        '<div class="checkout-note">' +
        icon("folder", 14) +
        "<span>" +
        esc(w?.path || w?.name) +
        "</span></div>" +
        footer(
          type === "linked"
            ? T("Link session", "เชื่อมเซสชัน")
            : type === "native"
              ? T("Open terminal", "เปิดเทอร์มินัล")
              : type === "sample"
                ? T("Create sample session", "สร้างเซสชันตัวอย่าง")
                : T("Start ", "เริ่ม ") + (tplProvider || (list.includes(s.defaultProvider) ? s.defaultProvider : list[0] || T("session", "เซสชัน"))),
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
    if (!r) return readingPanel(s, {kind:T("Review request", "ดูคำขอ"),title:T("Request closed", "คำขอนี้ปิดแล้ว"),context:[],
      body:T("This request is no longer available.", "ไม่มีคำขอนี้แล้ว")});
    const {project,session,task} = approvalOrigin(s.data,r);
    const pending = r.status === "pending", sending = r.status === "sending";
    const status = pending ? T("Needs your approval", "รอคุณอนุญาต") : sending ? T("Awaiting confirmation", "รอการยืนยัน") : r.status === "expired" ? T("Expired", "หมดเวลาแล้ว") : T("Resolved", "จบแล้ว");
    const body = r.detailTruncated ? d.fullBody : r.detail || "";
    const run = 'data-run="' + esc(r.runId) + '"';
    const actions = pending ? btn(T("Decline", "ไม่อนุญาต"),"answer",{id:r.id,attrs:'data-allow="no" ' + run}) +
      btn(T("Approve once", "อนุญาตครั้งนี้"),"answer",{cls:"button primary" + (body == null ? "" : approveClass(r,body)),glyph:"check",id:r.id,
        attrs:'data-allow="yes" ' + run + (body == null ? " disabled" : "")}) : "";
    return readingPanel(s,{
      kind:T("Review request", "ดูคำขอ"), title:r.label, person:session,
      context:[project?.name, task?.title, session?.mode === "sample" ? T("Sample run", "รันตัวอย่าง") : ""],
      createdAt:r.createdAt, body, actions,
      status:'<i class="light ' + (pending || sending ? "amber" : "positive") + '" aria-hidden="true"></i>' + status +
        ' <small title="' + esc(r.runId) + '">' + T("Run ", "รัน ") + esc(String(r.runId || "").slice(-8)) + '</small>',
    });
  }
  if (d.type === "handoff") {
    const t = s.data.tasks.find((x) => x.id === d.id);
    if (!t) return shell(d, title(T("Task unavailable", "เปิดงานนี้ไม่ได้")));
    const eligible = s.data.sessions.filter(
      (x) =>
        x.workspaceId === t.workspaceId &&
        (x.mode !== "managed" || ["ready", "review"].includes(x.status)),
    );
    return shell(
      d,
      title(T("Continue with another session", "ส่งต่อให้เซสชันอื่น")) +
        '<p class="form-hint">' +
        esc(t.title) +
        "</p>" +
        (eligible.length
          ? '<form data-form="handoff" class="form-grid" data-task="' +
            esc(t.id) +
            '">' +
            field(
              T("Destination", "ปลายทาง"),
              '<select name="sessionId" required>' +
                opts(
                  eligible.map((x) => [
                    x.id,
                    // Plain words for what happens next (blind test 2 #1: "Linked · read-only" meant nothing).
                    x.name + " · " + (x.roomPeer ? roomDeviceLabel(x.roomPeer)
                      : x.mode === "managed" ? T("gets it as its next turn", "รับไปทำในรอบถัดไป") : x.mode === "linked" ? T("you copy the context", "คุณคัดลอกบริบทไปวาง") : modes[x.mode] || x.mode),
                  ]),
                ) +
                "</select>",
            ) +
            '<p class="field-note">' + T("A managed session receives the card as its next turn. A linked session gets a context you can copy into its own tool.", "เซสชันที่ Century ดูแลจะรับการ์ดนี้เป็นรอบถัดไป ส่วนเซสชันที่เชื่อมไว้จะมีบริบทให้คุณคัดลอกไปวางในเครื่องมือของมัน") + '</p>' +
            footer(T("Continue", "ส่งต่อ")) +
            "</form>"
          : noItems(
              T("No available destination", "ไม่มีเซสชันให้ส่งต่อ"),
              T("Start or link a session in this workspace.", "เริ่มหรือเชื่อมเซสชันในโปรเจกต์นี้ก่อน"),
            ) +
            '<div class="modal-foot">' +
            btn(T("New session", "เซสชันใหม่"), "new-session", {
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
      title(connection ? T("Connect to the board", "เชื่อมกับบอร์ด") : T("Task context", "บริบทของงาน")) +
        '<p class="form-hint">' +
        esc(d.hint || T("Copy this context into the receiving session.", "คัดลอกบริบทนี้ไปวางในเซสชันปลายทาง")) +
        '</p><textarea class="context-text" aria-label="' + (connection ? T("Board connection instructions", "วิธีเชื่อมกับบอร์ด") : T("Task context", "บริบทของงาน")) + '" readonly rows="12">' +
        esc(d.context) +
        '</textarea><div class="modal-foot">' +
        btn(T("Close", "ปิด"), "close-modal") +
        btn(connection ? T("Copy instructions", "คัดลอกคำแนะนำ") : T("Copy context", "คัดลอกบริบท"), "copy-prepared", {
          cls: "button primary",
          glyph: "copy",
        }) +
        "</div>",
    );
  }
  if (d.type === "rename-session")
    return shell(
      d,
      title(T("Rename session", "เปลี่ยนชื่อเซสชัน")) +
        '<p class="form-hint">' + esc(d.provider) + " · " + esc(T(d.mode, modes[d.mode] || d.mode)) +
        T(". Earlier posts keep the name they were written with.", " ข้อความเดิมยังแสดงชื่อที่ใช้ตอนเขียน") + '</p><form class="form-grid" data-form="rename-session" data-id="' + esc(d.id) + '">' +
        field(T("Session name", "ชื่อเซสชัน"), '<input autofocus required maxlength="100" name="name" autocomplete="off" value="' + esc(d.name) + '">') +
        footer(T("Rename", "เปลี่ยนชื่อ")) + "</form>",
    );
  if (d.type === "delete-session") {
    const live = d.mode === "managed" && !["stopped", "failed", "offline"].includes(d.status);
    return shell(
      d,
      title(T("Delete " + d.name + "?", "ลบ " + d.name + " ไหม")) +
        '<p class="form-hint">' + T("The session leaves the sidebar and every task it joined. ", "เซสชันจะหายจากแถบข้างและทุกงานที่เข้าร่วม ") +
        T("Its posts, transcript and usage history stay readable on their cards.", "โพสต์ บันทึกการทำงาน และประวัติการใช้งานยังอ่านได้บนการ์ดเดิม") +
        (live ? T(" Its managed run stops first, and any open approval expires.", " รันจะหยุดก่อน และคำขออนุญาตที่ค้างจะหมดเวลา") : "") +
        (d.mode === "linked" ? T(" The external terminal or IDE keeps running on its own.", " เทอร์มินัลหรือ IDE ภายนอกยังรันต่อเอง") : "") +
        (d.branch ? T(" Its worktree on " + esc(d.branch) + " stays on disk.", " worktree บน " + esc(d.branch) + " ยังอยู่บนดิสก์") : "") +
        '</p><div class="modal-foot">' +
        btn(T("Cancel", "ยกเลิก"), "close-modal") +
        btn(T("Delete session", "ลบเซสชัน"), "confirm-delete-session", { cls: "button danger", glyph: "trash", id: d.id }) +
        "</div>",
    );
  }
  if (d.type === "stop")
    return shell(
      d,
      title(T("Stop this managed run?", "หยุดรันนี้ไหม")) +
        '<p class="form-hint">' +
        esc(d.name) +
        T(' will stop receiving turns. Its saved task and messages stay on the board.', ' จะไม่รับรอบใหม่ งานและข้อความที่บันทึกไว้ยังอยู่บนบอร์ด') + '</p><div class="modal-foot">' +
        btn(T("Cancel", "ยกเลิก"), "close-modal") +
        btn(T("Stop run", "หยุดรัน"), "confirm-stop", {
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
        ((d.dirtyFiles || []).length > 14 ? `<li class="wt-dialog-more">${T(`+${d.dirtyFiles.length - 14} more files`, `และอีก ${d.dirtyFiles.length - 14} ไฟล์`)}</li>` : "") + "</ul>"
      : "";
    const n = d.dirtyCount || rawFiles.length;
    return shell(
      d,
      title(T(`Commit changes on ${d.branch}?`, `commit การเปลี่ยนแปลงบน ${d.branch} ไหม`)) +
        `<div class="wt-modal-stack"><p class="form-hint">${T(`Stages and commits <strong>${esc(String(n))}</strong> uncommitted ${n === 1 ? "file" : "files"} inside <code class="wt-branch-code">${esc(d.branch)}</code> so the branch is ready to merge.`, `เพิ่มและ commit <strong>${esc(String(n))}</strong> ไฟล์ที่ค้างใน <code class="wt-branch-code">${esc(d.branch)}</code> เพื่อให้พร้อมรวม`)}</p>` +
        listHtml +
        `<form class="form-grid" data-form="worktree-commit" data-id="${esc(d.id)}">` +
        field(
          T("Commit message", "ข้อความ commit"),
          `<input autofocus required maxlength="500" name="message" placeholder="${T("Describe what changed on this branch", "branch นี้เปลี่ยนอะไรบ้าง")}" autocomplete="off">`,
        ) +
        footer(T(`Commit ${n} ${n === 1 ? "file" : "files"}`, `commit ${n} ไฟล์`), "button primary") +
        "</form></div>",
    );
  }
  if (d.type === "worktree-merge") {
    const files = (d.changedFiles || []).slice(0, 12);
    const listHtml = files.length
      ? '<ul class="wt-dialog-files">' + files.map(f => `<li><code data-status="${esc(String(f.status || "").charAt(0).toUpperCase())}">${esc(f.status)}</code> <span>${esc(f.path)}</span></li>`).join("") +
        ((d.changedFiles || []).length > 12 ? `<li class="wt-dialog-more">${T(`+${d.changedFiles.length - 12} more files`, `และอีก ${d.changedFiles.length - 12} ไฟล์`)}</li>` : "") + "</ul>"
      : "";
    return shell(
      d,
      title(T(`Merge ${d.branch} into ${d.baseBranch}?`, `รวม ${d.branch} เข้า ${d.baseBranch} ไหม`)) +
        `<div class="wt-modal-stack"><p class="form-hint">${T(`Merges <strong>${esc(String(d.ahead || 0))}</strong> ${d.ahead === 1 ? "commit" : "commits"} from <code class="wt-branch-code">${esc(d.branch)}</code> into <code class="wt-branch-code">${esc(d.baseBranch)}</code> with a conflict dry-run check first.`, `รวม <strong>${esc(String(d.ahead || 0))}</strong> commit จาก <code class="wt-branch-code">${esc(d.branch)}</code> เข้า <code class="wt-branch-code">${esc(d.baseBranch)}</code> โดยลองตรวจก่อนว่าไฟล์ชนกันไหม`)}${d.stat ? " " + esc(d.stat) + "." : ""}</p>` +
        listHtml +
        `<form class="form-grid" data-form="worktree-merge" data-id="${esc(d.id)}">` +
        `<label class="check-row"><input type="checkbox" name="removeAfter" value="1" checked> <span>${T(`<strong>Remove worktree and delete branch after merging</strong> — cleans up <code class="wt-branch-code">${esc(d.branch)}</code> once merged cleanly.`, `<strong>รวมแล้วนำ worktree ออกและลบ branch</strong> ลบ <code class="wt-branch-code">${esc(d.branch)}</code> เมื่อรวมสำเร็จ`)}</span></label>` +
        footer(T(`Merge into ${d.baseBranch}`, `รวมเข้า ${d.baseBranch}`), "button primary") +
        "</form></div>",
    );
  }
  if (d.type === "worktree-remove") {
    const risky = (d.dirtyCount || 0) > 0 || (d.ahead || 0) > 0;
    const riskNote = risky
      ? `<p class="form-hint">${T("<strong>Warning:</strong> This worktree still has", "<strong>ระวัง:</strong> worktree นี้ยังมี")} ${[
          d.dirtyCount > 0 ? T(`${esc(d.dirtyCount)} uncommitted ${d.dirtyCount === 1 ? "file" : "files"}`, `ไฟล์ที่ยังไม่ commit ${esc(d.dirtyCount)} ไฟล์`) : "",
          d.ahead > 0 ? T(`${esc(d.ahead)} unmerged ${d.ahead === 1 ? "commit" : "commits"} ahead of ${esc(d.baseBranch || "main")}`, `${esc(d.ahead)} commit ที่ยังไม่รวมเข้า ${esc(d.baseBranch || "main")}`) : "",
        ].filter(Boolean).join(T(" and ", " และ "))}${T(". Tick Force remove below if you want to discard that work.", " ถ้าต้องการทิ้งงานนี้ ให้ติ๊กช่องด้านล่าง")}</p>`
      : `<p class="form-hint">${T(`Removes the separate checkout folder for <code class="wt-branch-code">${esc(d.branch)}</code> and deletes its branch. Your session history and messages stay on the board.`, `ลบโฟลเดอร์แยกของ <code class="wt-branch-code">${esc(d.branch)}</code> และลบ branch ประวัติเซสชันและข้อความยังอยู่บนบอร์ด`)}</p>`;
    return shell(
      d,
      title(T(`Remove worktree for ${d.name}?`, `นำ worktree ของ ${d.name} ออกไหม`)) +
        `<div class="wt-modal-stack">` +
        riskNote +
        `<form class="form-grid" data-form="worktree-remove" data-id="${esc(d.id)}">` +
        (risky
          ? `<label class="check-row"><input type="checkbox" name="force" value="1" required> <span>${T(`<strong>Force remove and discard unmerged work</strong> — permanently deletes uncommitted files and branch <code class="wt-branch-code">${esc(d.branch)}</code>.`, `<strong>ลบทันทีและทิ้งงานที่ยังไม่รวม</strong> ไฟล์ที่ยังไม่ commit และ branch <code class="wt-branch-code">${esc(d.branch)}</code> จะถูกลบถาวร`)}</span></label>`
          : "") +
        footer(risky ? T("Force remove worktree", "ลบ worktree ทันที") : T("Remove worktree", "นำ worktree ออก"), risky ? "button danger" : "button primary") +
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
    matches(item.row.label,item.project.name,item.task?.title,item.session?.name,item.row.target)).slice(0,8);
  function resultName(name,project) {
    return '<span>'+esc(name)+'<small class="search-project-name"> · '+esc(project.name)+(project.sample ? T(' · Sample', ' · ตัวอย่าง') : '')+'</small></span>';
  }
  return (
    (cs.length
      ? "<h3>" + T("Tasks", "งาน") + "</h3>" +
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
      ? "<h3>" + T("Sessions", "เซสชัน") + "</h3>" +
        ss
          .map(
            (x) =>
              '<button data-act="search-session" data-id="' +
              esc(x.id) +
              '">' +
              agentFace(x, "tiny") +
              resultName(x.name,projectMap.get(x.workspaceId)) +
              statusPill(x,attention.get(x.id)) +
              "</button>",
          )
          .join("")
      : "") +
    (needs.length ? "<h3>" + T("Requests", "คำขอ") + "</h3>"+needs.map(item=>'<button data-act="'+(item.kind === "approval" ? "request" : item.kind === "terminal" ? "open-session-terminal" : "input")+
      '" data-id="'+esc(item.row.id)+'">'+icon(item.kind === "approval" ? "prompt" : item.kind === "terminal" ? "terminal" : "ask")+resultName(item.row.label,item.project)+'</button>').join("") : "")+
    (foundProjects.length ? "<h3>" + T("Projects", "โปรเจกต์") + "</h3>"+foundProjects.map(p=>projectChoice(p,"switch-workspace")).join("") : "")+
    (!cs.length && !ss.length && !foundProjects.length && !needs.length ? noItems(T("No matches", "ไม่พบรายการที่ตรงกัน")) : "")
  );
}
