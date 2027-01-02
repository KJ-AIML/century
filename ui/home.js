// R8 Home: one landing view for a Local project. It merges today's Overview (KPIs, attention card,
// shared work, session signal monitor, recent posts) and the Desk workspace hub (group-chat composer,
// session actions, tasks). Design: century-brand/app-redesign IA.md §2 "Home", COMPONENTS.md
// "View header", "KPI tile", "Inbox item", "Status", "Avatar", "Composer", "Segmented"; renders
// desk-*. Kept selectors (Windows E2E and tests/*.mjs): .attention-card[data-active][data-request-id],
// .attention-button[data-beam], .request-excerpt, .queue-clear, .channel[data-id][data-state]
// .channel-state / .history-plot i, [data-act=motion], .shared-work .open-conversation[data-at],
// .exchange-preview, .board-feed .feed-filters [data-filter], .updates-list .activity-row .event-icon
// .activity-route, [data-act=quick-start], [data-act=attach-project], form[data-form=group-chat].
import { pausedBar } from "./paused.js";
import { word } from "./words.js";
import { firstDayCard } from "./first-day.js";
import { ago, btn, esc, icon, kinds, noItems, projectStages, sessionMark, stageTone, stageWord, time } from "./visuals.js";
import { T, chatTh, personName } from "./chat-th.js";
import { signalHistory } from "./signals.js";
import { stageRing, presenceOf, withPresence } from "./sidebar.js";
import { attentionItems, sessionAttention } from "./portfolio.js";
import { workspace, tasks, alphabeticalSessions, taskGroups, sortNew, effectiveSessionSignal, isInApp, isNative } from "./views.js";
import { needsMeta, sessionMode } from "./needs.js";
import { agentFace } from "./faces.js";
import { awayCard } from "./away.js";

const named = (s, id) => s.data.sessions.find((x) => x.id === id);
const plural = (n, one, thai) => (chatTh() ? thai.replace("{n}", n) : n + " " + (n === 1 ? one : one + "s"));
const link = (label, action, view, extra = "") => btn(label, action, { cls: "text-button hm-link", attrs: (view ? 'data-view="' + view + '" ' : "") + extra });

/** Numbers for the Home stat row (pure, tested in tests/home-needs.mjs). */
export function homeStats(s) {
  const cards = tasks(s), workflow = projectStages(s.data, s.workspaceId);
  const finals = new Set(workflow.filter((row) => row.done).map((row) => row.stage));
  const roster = alphabeticalSessions(s);
  const sample = Boolean(workspace(s)?.sample);
  const { owner, external } = attentionItems(s.data, sample);
  const here = (item) => item.project.id === s.workspaceId;
  const mine = owner.filter(here), theirs = external.filter(here);
  const attention = sessionAttention(owner);
  const working = roster.filter((x) => effectiveSessionSignal(x, attention.get(x.id)).state === "working");
  const done = sortNew(cards.filter((c) => finals.has(c.stage)));
  const byStage = workflow.map((step) => ({ stage: step.stage, label: stageWord(step.stage, step.label), tone: stageTone(step), n: cards.filter((c) => c.stage === step.stage).length }));
  const count = (kind) => mine.filter((item) => item.kind === kind).length;
  return {
    total: cards.length, open: cards.length - done.length, byStage,
    agents: roster.length, working: working.map((x) => x.name),
    needs: mine.length,
    approvals: count("approval"), terminals: count("terminal"), questions: count("input"), waiting: theirs.length,
    done: done.length, latestDone: done[0]?.title || "",
    owner, mine, theirs, attention,
  };
}

function kpis(st) {
  const bar = st.total ? `<span class="hm-stagebar" aria-hidden="true">${st.byStage.filter((b) => b.n).map((b) =>
    `<i data-tone="${esc(b.tone)}" style="flex-grow:${b.n}" title="${esc(b.label)} · ${b.n}"></i>`).join("")}</span>` : "";
  const breakdown = [st.approvals && plural(st.approvals, "approval", "คำขออนุญาต {n}"), st.terminals && plural(st.terminals, "terminal", "เทอร์มินัล {n}"),
    st.questions && plural(st.questions, "question", "คำถาม {n}"), st.waiting && T(st.waiting + " waiting on others", "รอคนอื่น " + st.waiting)].filter(Boolean).join(" · ");
  const names = st.working.slice(0, 3).join(", ") + (st.working.length > 3 ? " +" + (st.working.length - 3) : "");
  const tile = (label, value, sub, extra = "", cls = "") =>
    `<div class="hm-kpi${cls}"><span class="hm-kpi-label">${esc(label)}</span><strong class="hm-kpi-value">${value}</strong>${sub ? `<span class="hm-kpi-sub">${sub}</span>` : ""}${extra}</div>`;
  return `<section class="hm-kpis" aria-label="${T("Workspace metrics", "ตัวเลขสรุปของโปรเจกต์")}">` +
    tile(T("Open tasks", "งานที่เปิดอยู่"), st.open + (st.total ? `<small> ${T("of", "จาก")} ${st.total}</small>` : ""), "", bar) +
    tile(T("Agents working", "เอเจนต์ที่กำลังทำงาน"), st.working.length + `<small> ${T("of", "จาก")} ${st.agents}</small>`, esc(names || (st.agents ? T("None working now", "ตอนนี้ยังไม่มีเอเจนต์ทำงาน") : T("No sessions yet", "ยังไม่มีเซสชัน")))) +
    tile(T("Needs you", "รอคุณอยู่"), String(st.needs), esc(breakdown || T("Nothing waiting", "ไม่มีอะไรรอคุณ")), "", st.needs ? " is-needs" : "") +
    tile(T("Done", "เสร็จแล้ว"), String(st.done), esc(st.latestDone || T("Nothing done yet", "ยังไม่มีงานที่เสร็จ"))) + "</section>";
}

// ---------- Needs you block ----------
function needRow(s, item, first) {
  const m = needsMeta(item), { row, project, task } = item;
  const origin = [task?.title || T("No recorded task", "ไม่ได้ผูกกับงาน"), project.name].map(esc).join(" · ");
  const r = m.approval ? s.data.requests.find((q) => q.id === row.id) || row : null;
  const excerpt = r ? String(r.detail || "").trim().split(/\r?\n/, 1)[0] : "";
  const lead = `<span class="hm-need-icon" aria-hidden="true">${icon(m.glyph, 15)}</span>`;
  const text = `<span class="hm-need-text"><span class="hm-need-line"><strong>${esc(row.label)}</strong><span class="hm-need-origin">${origin}</span></span>` +
    (excerpt ? `<span class="request-excerpt">${icon("terminal", 12)}<code>${esc(excerpt)}</code></span>` : "") + "</span>";
  const when = `<time>${esc(ago(row.createdAt))}</time>`;
  if (first) {
    // The oldest approval keeps today's attention card hooks (one beam pass on its button).
    const active = !m.sending;
    const tag = m.sending ? '<span class="hm-tag">' + T("Awaiting confirmation", "รอการยืนยัน") + '</span>' : "";
    return `<div class="hm-need attention-card" data-request-id="${esc(row.id)}" ${active ? "data-active" : ""} data-request-kind="approval">${lead}${text.replace("</strong>", "</strong>" + tag)}${when}` +
      `<button type="button" class="hm-btn attention-button" data-act="request" data-id="${esc(row.id)}" ${active ? 'data-beam="attention" data-active' : ""}>` +
      `<span>${m.sending ? T("View request", "เปิดดูคำขอ") : T("Review request", "ดูคำขอ")}</span>${active ? '<i data-beam-bloom aria-hidden="true"></i>' : ""}</button>` +
      "</div>";
  }
  const at = row.questionId ? 'data-at="' + esc(row.questionId) + '"' : "";
  return `<div class="hm-need" data-request-kind="${esc(item.kind)}"${m.external ? ' data-external=""' : ""}>${lead}${text}${when}` +
    btn(m.short, m.action, { id: row.id, cls: "hm-btn", title: m.label + " · " + m.verb }) +
    (m.terminal && task ? btn("", "task", { id: task.id, cls: "hm-icon", glyph: "card", title: T("Open card", "เปิดการ์ด"), attrs: 'aria-label="' + T("Open card", "เปิดการ์ด") + '" ' + at }) : "") + "</div>";
}

function needsBlock(s, st) {
  // Your queue only (same count as the stat tile and the Needs you view's "Your queue" tab);
  // questions waiting on someone else get one subrow that opens the "Waiting on others" tab.
  const rows = st.mine;
  const others = st.theirs.length
    ? `<div class="hm-need-sub">${icon("clock", 14)}<span>${T("Waiting on others", "รอคนอื่น")}</span><span class="hm-n">${st.theirs.length}</span>` +
      link(T("Open", "เปิดดู"), "nav", "inbox", `data-needs-tab="others" aria-label="${T("Open Waiting on others", "เปิดดูรายการที่รอคนอื่น")}"`) + "</div>" : "";
  const head = (more) => `<header class="hm-sec-h"><h2 id="hm-needs-h">${word("needs", T("Needs you", "รอคุณอยู่"))}</h2><span class="hm-n">${T(rows.length + " here", rows.length + " เรื่องที่นี่")}</span>${more}</header>`;
  if (!rows.length) {
    const elsewhere = attentionItems(s.data, Boolean(workspace(s)?.sample)).owner.filter((item) => item.project.id !== s.workspaceId).length;
    const status = elsewhere
      ? T("<strong>This workspace is clear.</strong> " + (elsewhere === 1 ? "One request is waiting in another workspace." : elsewhere + " requests are waiting in other workspaces."), `<strong>ที่นี่ไม่มีอะไรค้าง</strong> มี ${elsewhere} เรื่องรอคุณในโปรเจกต์อื่น`)
      : T("<strong>All caught up.</strong> No requests need your response in this workspace.", "<strong>ไม่มีอะไรค้าง</strong> โปรเจกต์นี้ไม่มีเรื่องที่รอคุณ");
    return `<section class="hm-sec hm-needs" aria-labelledby="hm-needs-h">${head("")}` +
      `<div class="hm-list"><div class="queue-clear" role="status">${icon(elsewhere ? "inbox" : "check", 16)}<span>${status}</span>${link(T("Open inbox", "เปิดคิว"), "nav", "inbox")}</div>${others}</div></section>`;
  }
  const firstApproval = rows.find((item) => item.kind === "approval");
  const shown = rows.slice(0, 4);
  if (firstApproval && !shown.includes(firstApproval)) shown[shown.length - 1] = firstApproval;
  const more = rows.length > 1 ? link(T("All " + rows.length + " requests", "ดูทั้งหมด " + rows.length + " เรื่อง"), "nav", "inbox") : link(T("Open all", "เปิดทั้งหมด"), "nav", "inbox");
  return `<section class="hm-sec hm-needs" aria-labelledby="hm-needs-h">${head(more)}` +
    `<div class="hm-list">${shown.map((item) => needRow(s, item, item === firstApproval)).join("")}${others}</div></section>`;
}

// ---------- Agents table (today's signal monitor + the Desk hub's session actions) ----------
/** The Desk hub's one runtime action per session: terminal (start / open / review), restart or reopen. */
export function agentAction(x, canTerm, live) {
  const stopped = ["stopped", "failed", "offline"].includes(x.status);
  const native = isNative(x);
  if (canTerm && isInApp(x)) {
    const label = live ? (x.terminalAttention ? T("Review in terminal", "ดูในเทอร์มินัล") : T("Open terminal", "เปิดเทอร์มินัล")) : T("Start terminal", "เริ่มเทอร์มินัล");
    return `<button type="button" class="hm-btn${x.terminalAttention ? " is-attn" : ""}" data-act="open-session-terminal" data-id="${esc(x.id)}" title="${esc(label)} ${T("for", "ของ")} ${esc(x.name)}">${icon("terminal", 12)}<span>${esc(label)}</span></button>`;
  }
  if (canTerm && x.mode === "managed" && stopped)
    return `<button type="button" class="hm-btn" data-act="reopen-session" data-id="${esc(x.id)}" title="${T("Restart run for", "เริ่มรันใหม่ของ")} ${esc(x.name)}">${icon("refresh", 12)}<span>${T("Restart run", "เริ่มรันใหม่")}</span></button>`;
  if (canTerm && !x.roomPeer && (native || x.mode === "linked"))
    return `<button type="button" class="hm-btn" data-act="reopen-session" data-id="${esc(x.id)}" title="${T("Reopen terminal for", "เปิดเทอร์มินัลอีกครั้งของ")} ${esc(x.name)}">${icon("refresh", 12)}<span>${T("Reopen terminal", "เปิดเทอร์มินัลอีกครั้ง")}</span></button>`;
  return "";
}
function agentsTable(s, roster, messages, attention) {
  const sample = Boolean(workspace(s)?.sample);
  const { history, start, end } = signalHistory(roster, messages, s.data.requests, sample, Date.now(), s.data.signalLogBins);
  const paused = s.motionOff || s.systemReduced;
  const motion = s.systemReduced ? T("Reduced motion is enabled in system settings", "เปิดลดการเคลื่อนไหวไว้ในการตั้งค่าระบบ") : paused ? T("Play motion", "เล่นภาพเคลื่อนไหว") : T("Pause motion", "หยุดภาพเคลื่อนไหว");
  const range = (sample ? T("Recorded hour", "ชั่วโมงที่บันทึกไว้") : T("Last hour", "ชั่วโมงล่าสุด"));
  const help = time(start) + " – " + time(end) + T(". Each bar covers five minutes: transcript entries, messages, requests and status updates (up to eight).", " แต่ละแท่งคือ 5 นาที นับบันทึกการทำงาน ข้อความ คำขอ และการเปลี่ยนสถานะ (สูงสุด 8)");
  const liveTerminals = new Set(s.data.terminalTasks || []);
  const w = workspace(s), canTerm = Boolean(w?.path && !w.sample && !w.folderless);
  const rows = roster.slice(0, 8).map((x) => {
    const task = s.data.tasks.find((t) => t.id === x.taskId);
    const { state, label } = effectiveSessionSignal(x, attention.get(x.id));
    const bins = history.get(x.id) || [];
    const n = bins.reduce((sum, v) => sum + v, 0);
    const live = liveTerminals.has("session:" + x.id);
    const hint = T(x.name + ". " + label + ". " + plural(n, "event", "") + " in the displayed hour. Open session.", `${x.name} · ${label} · ${n} เหตุการณ์ในชั่วโมงที่แสดง · เปิดเซสชัน`);
    const unread = x.terminalUnread && !x.terminalAttention ? '<i class="rail-unread-dot" title="' + T("Unread terminal output", "มีข้อความใหม่ในเทอร์มินัล") + '" aria-label="' + T("New terminal output", "มีข้อความใหม่ในเทอร์มินัล") + '"></i>' : "";
    const branch = x.branch ? `<span class="hm-branch" title="${T("Git worktree branch", "branch ของ Git worktree")}">${icon("branch", 11)}<span>${esc(x.branch)}</span></span>` : "";
    return `<div class="hm-agent${x.terminalAttention ? " has-attention" : ""}" role="listitem">` +
      `<button type="button" class="channel" data-act="session" data-id="${esc(x.id)}" data-state="${esc(x.status)}" title="${esc(hint)}" aria-label="${esc(hint)}">` +
      `<span class="hm-agent-av">${withPresence(agentFace(x, "hm-provider"), presenceOf(state))}</span>` +
      `<span class="hm-agent-name"><span>${esc(x.name)}</span>${unread}</span>` +
      `<span class="hm-agent-mode"><span>${esc([x.provider, sessionMode(x, live)].filter(Boolean).join(" · "))}</span>${branch}</span>` +
      `<span class="history-plot" aria-hidden="true">${bins.map((v) => `<i data-level="${Math.min(8, v)}" style="--dots:${Math.min(8, v)}"></i>`).join("")}</span>` +
      `<span class="channel-state" title="${esc(label)}">${sessionMark(state)}<span class="hm-state-text">${esc(label)}</span></span>` +
      `<span class="hm-agent-task">${esc(task?.title || "—")}</span></button>` +
      `<span class="hm-agent-act">${agentAction(x, canTerm, live)}</span></div>`;
  }).join("");
  const controls = roster.length ? `<span class="hm-range" title="${esc(help)}">${esc(range)}</span>` +
    `<button type="button" class="hm-icon motion-switch" data-act="motion" aria-label="${motion}" title="${motion}" ${s.systemReduced ? "disabled" : ""}>${icon(paused ? "play" : "pause", 12)}</button>` : "";
  return `<section class="hm-sec monitor" aria-labelledby="hm-agents-h"><header class="hm-sec-h monitor-head"><h2 id="hm-agents-h">${word("agent", T("Agents", "เอเจนต์"))}</h2><span class="hm-n">${roster.length}</span><span class="hm-sp"></span>${controls}</header>` +
    (roster.length ? `<div class="hm-table channels" role="list" aria-label="${T("Agents in this workspace", "เอเจนต์ในโปรเจกต์นี้")}">${rows}</div>` +
      (roster.length > 8 ? `<div class="hm-more">${btn(T("View all " + roster.length + " sessions", "ดูทั้งหมด " + roster.length + " เซสชัน"), "choose-session", { cls: "text-button hm-link" })}</div>` : "")
      : `<div class="hm-empty monitor-empty"><p>${T("Sessions you launch or link in this folder will appear here.", "เซสชันที่คุณเปิดหรือเชื่อมในโฟลเดอร์นี้จะแสดงที่นี่")}</p>${btn(T("New session", "เซสชันใหม่"), "new-session", { cls: "hm-btn", glyph: "plus" })}</div>`) + "</section>";
}

// ---------- Shared work + group chat card ----------
function sharedWork(s, cards, roster, messages) {
  const w = workspace(s), workflow = projectStages(s.data, s.workspaceId);
  const finals = new Set(workflow.filter((row) => row.done).map((row) => row.stage));
  const groups = taskGroups(s), ordered = sortNew(cards);
  const shared = ordered.filter((task) => groups.get(task.id).length >= 2);
  const task = shared.find((t) => !finals.has(t.stage)) || shared[0];
  if (!task) {
    const existing = ordered.find((c) => !finals.has(c.stage));
    const needsSession = roster.length < 2;
    const title = needsSession
      ? (roster.length ? T("Add a second session", "เพิ่มเซสชันที่สอง") : w?.folderless ? T("Link a session to this project", "เชื่อมเซสชันกับโปรเจกต์นี้") : T("Start a session in this folder", "เริ่มเซสชันในโฟลเดอร์นี้"))
      : (existing ? T("Bring your sessions onto a task", "ให้เซสชันของคุณทำงานร่วมกัน") : T("Give your sessions a shared task", "สร้างงานให้เซสชันของคุณทำร่วมกัน"));
    const hint = needsSession
      ? (w?.folderless ? T("Link an existing terminal, or attach a folder to launch a coding tool.", "เชื่อมเทอร์มินัลที่มีอยู่ หรือแนบโฟลเดอร์เพื่อเปิดเครื่องมือเขียนโค้ด") : T("Launch a coding tool or link a terminal. Two sessions can use the same tool and checkout.", "เปิดเครื่องมือเขียนโค้ดหรือเชื่อมเทอร์มินัล สองเซสชันใช้เครื่องมือและโฟลเดอร์เดียวกันได้"))
      : T("Choose the agents who should receive questions on this task.", "เลือกเอเจนต์ที่จะรับคำถามของงานนี้");
    const action = needsSession ? btn(T("New session", "เซสชันใหม่"), "new-session", { cls: "hm-btn", glyph: "plus" }) : existing
      ? btn(T("Choose agents", "เลือกเอเจนต์"), "task-people", { id: existing.id, cls: "hm-btn", glyph: "chat" })
      : btn(T("Create a task", "สร้างงาน"), "new-task", { cls: "hm-btn", glyph: "plus" });
    return `<div class="shared-work getting-started"><div class="shared-label">${icon("chat", 14)}<span>${T("Shared work", "งานที่ทำร่วมกัน")}</span></div><h3>${esc(title)}</h3><p>${esc(hint)}</p>${action}</div>`;
  }
  const members = groups.get(task.id);
  const stepOf = workflow.find((x) => x.stage === task.stage);
  const posts = messages.filter((m) => m.taskId === task.id);
  const latest = posts.find((m) => m.kind === "question" || m.kind === "reply") || posts[0];
  const parent = latest?.replyTo && posts.find((m) => m.id === latest.replyTo && m.kind === "question");
  const exchange = parent ? [parent, latest] : latest ? [latest] : [];
  const label = parent ? T("Latest exchange", "คำถามและคำตอบล่าสุด") : latest?.kind === "question" ? T("Latest question", "คำถามล่าสุด") : latest?.kind === "reply" ? T("Latest reply", "คำตอบล่าสุด") : T("Conversation", "บทสนทนา");
  const preview = exchange.map((m) => {
    const author = named(s, m.sessionId);
    const to = named(s, m.recipientId);
    const verb = m.kind === "question" ? T("asked " + (to?.name || "the group"), to ? "ถาม " + to.name : "ถามในห้อง") : m.kind === "reply" ? T("replied", "ตอบ") : T("posted", "โพสต์");
    const badge = Object.hasOwn(kinds, m.kind) && m.kind !== "note" && m.kind !== "reply" ? `<span class="hm-kind" data-kind="${esc(m.kind)}">${esc(kinds[m.kind])}</span>` : "";
    return `<div class="exchange-turn">${author ? agentFace(author, "hm-msg-av") : '<span class="hm-msg-av is-you" aria-hidden="true">' + icon("user", 14) + "</span>"}` +
      `<div><span class="exchange-byline"><strong>${esc(author?.name || personName(m.author))}</strong> ${esc(verb)}${m.createdAt ? ` <time>${esc(time(m.createdAt))}</time>` : ""}${badge}</span>` +
      `<p translate="no">${esc(m.body)}</p></div></div>`;
  }).join("");
  const target = exchange[0]?.id;
  return `<div class="shared-work" aria-labelledby="shared-title"><div class="shared-intro">` +
    `<div class="shared-label"><span class="hm-stage">${stageRing(stageTone(stepOf), stageWord(task.stage, stepOf?.label))}${esc(stageWord(task.stage, stepOf?.label))}</span><span>${esc(plural(members.length, "agent", "เอเจนต์ {n}"))}</span></div>` +
    `<h3 id="shared-title">${esc(task.title)}</h3></div>` +
    `<div class="exchange-preview"><h4>${label}</h4>${preview || '<p class="exchange-empty">' + T("Open the thread to ask an agent a question or share a file reference.", "เปิดบทสนทนาเพื่อถามเอเจนต์หรือแชร์ไฟล์อ้างอิง") + '</p>'}</div>` +
    `<div class="shared-actions">${btn(T("Open conversation", "เปิดบทสนทนา"), "task", { id: task.id, cls: "button primary open-conversation", tail: "arrow", attrs: target ? 'data-at="' + esc(target) + '"' : "" })}` +
    `${btn("", "copy-task-brief", { id: task.id, cls: "hm-icon", glyph: "copy", title: T("Copy ready-to-paste brief & board commands for any AI agent", "คัดลอก brief และคำสั่งบอร์ดไปวางให้เอเจนต์ตัวไหนก็ได้"), attrs: `aria-label="${T("Copy agent brief", "คัดลอก brief ให้เอเจนต์")}"` })}` +
    `${shared.length > 1 ? link(T("Open task board", "เปิดบอร์ดงาน"), "nav", "board") : ""}</div></div>`;
}

function chatCard(s, cards, roster, messages) {
  const w = workspace(s);
  const th = s.settings?.language === "th";
  const canPost = Boolean(w && !w.sample);
  const room = sortNew(cards).find((t) => /group chat|team chat/i.test(t.title)) || null;
  const members = roster.filter((x) => !x.roomPeer);
  const ready = members.length;
  const title = room ? room.title : th ? "ห้องแชทรวม" : "Group chat";
  const head = `<header class="hm-sec-h"><h2 id="hm-chat-h">${icon("hash", 14)}<span>${esc(title)}</span></h2>` +
    `<span class="hm-n">${esc(room ? T("group chat · ", "ห้องแชทรวม · ") + plural(ready, "agent", "เอเจนต์ {n}") : plural(ready, "session", "{n} เซสชันพร้อมเข้าร่วม") + T(" ready to join", ""))}</span></header>`;
  const names = members.map((x) => x.name).join(", ");
  const hint = room
    ? (th ? "ข้อความถึงทุกเอเจนต์…" : `Message ${room.title}…`)
    : ready
      ? (th ? "ข้อความถึงทุกเอเจนต์…" : "Message every session…")
      : (th ? "เริ่มห้องแชทรวมของโปรเจกต์นี้…" : "Start this project's group chat…");
  const tip = (ready && !room ? T("Starts a group chat with " + names + ". ", `เริ่มห้องแชทรวมกับ ${names} `) : "") + (room
    ? (th ? "ส่งข้อความเข้าห้องแชทรวมแล้วเปิดบทสนทนา" : "Posts to the group chat and opens the conversation.")
    : (th ? "ข้อความแรกจะสร้างห้องแชทรวมและดึงทุกเซสชันในโปรเจกต์นี้เข้าร่วม" : "Your first post creates a group chat and joins every session in this workspace."));
  const form = canPost ? `<form class="hm-compose" data-form="group-chat" data-project="${esc(w.id)}"${room ? ` data-room="${esc(room.id)}"` : ""}>` +
    `<label class="sr-only" for="hm-chat-body">${room ? T("Message ", "ข้อความถึง ") + esc(room.title) : T("Start a group chat", "เริ่มห้องแชทรวม")}</label>` +
    `<textarea id="hm-chat-body" name="body" rows="1" required maxlength="12000" placeholder="${esc(hint)}" title="${esc(tip)}"></textarea>` +
    `<button type="submit" class="hm-btn primary">${icon("send", 13)}<span>${room ? T("Post", "ส่ง") : T("Start", "เริ่ม")}</span></button>` +
    btn(T("Open", "เปิดห้องแชทรวม"), "open-group-chat", { id: w.id, cls: "hm-ghost", title: room ? T("Open ", "เปิด ") + room.title : T("Open a group chat with every session in this workspace", "เปิดห้องแชทรวมกับทุกเซสชันในโปรเจกต์นี้") }) + "</form>" : "";
  return `<section class="hm-sec hm-chat" aria-labelledby="hm-chat-h">${head}<div class="hm-card">${sharedWork(s, cards, roster, messages)}${form}</div></section>`;
}

// ---------- Tasks card ----------
function tasksCard(s, cards, st) {
  const workflow = projectStages(s.data, s.workspaceId);
  const finals = new Set(workflow.filter((row) => row.done).map((row) => row.stage));
  const groups = taskGroups(s);
  const needs = new Map();
  for (const item of st.mine) if (item.task && item.row.status !== "sending") needs.set(item.task.id, (needs.get(item.task.id) || 0) + 1);
  const ordered = sortNew(cards).sort((a, b) => Number(finals.has(a.stage)) - Number(finals.has(b.stage)));
  const rows = ordered.slice(0, 6).map((t) => {
    const step = workflow.find((x) => x.stage === t.stage);
    const members = groups.get(t.id) || [];
    const n = needs.get(t.id);
    return `<button type="button" class="hm-task" data-act="task" data-id="${esc(t.id)}" title="${esc(t.title)}">${stageRing(stageTone(step, t.stage), stageWord(t.stage, step?.label))}` +
      `<span class="hm-task-title">${esc(t.title)}</span><span class="hm-faces" aria-hidden="true">${members.slice(0, 3).map((m) => agentFace(m, "hm-face")).join("")}</span>` +
      (n ? `<span class="hm-badge" aria-label="${T(`${n} need${n === 1 ? "s" : ""} you`, `รอคุณ ${n} เรื่อง`)}">${n}</span>` : "") + "</button>";
  }).join("");
  return `<section class="hm-sec hm-tasks" aria-labelledby="hm-tasks-h"><header class="hm-sec-h"><h2 id="hm-tasks-h">${T("Tasks", "งาน")}</h2><span class="hm-n">${cards.length}</span><span class="hm-sp"></span>${link(T("Board", "บอร์ด"), "nav", "board")}</header>` +
    (rows ? `<div class="hm-list">${rows}</div>` : `<div class="hm-empty"><p>${T("No tasks yet.", "ยังไม่มีงาน")}</p>${btn(T("New task", "งานใหม่"), "new-task", { cls: "hm-btn", glyph: "plus" })}</div>`) +
    (cards.length > 6 ? `<div class="hm-more">${link(T("All " + cards.length + " tasks on the board", "ดูทั้งหมด " + cards.length + " งานบนบอร์ด"), "nav", "board")}</div>` : "") + "</section>";
}

// ---------- Recent ----------
const eventIcons = { question: "ask", reply: "corner", decision: "branch", result: "check", handoff: "corner", note: "chat", reference: "link" };
function activityRow(s, m) {
  const task = s.data.tasks.find((t) => t.id === m.taskId), recipient = named(s, m.recipientId);
  const author = named(s, m.sessionId)?.name || personName(m.author);
  const kind = Object.hasOwn(kinds, m.kind) ? m.kind : "note";
  return `<button type="button" class="activity-row" data-act="task" data-id="${esc(m.taskId)}" data-at="${esc(m.id)}">` +
    `<span class="event-icon ${kind}" aria-hidden="true">${icon(eventIcons[kind], 15)}</span>` +
    `<span class="activity-text"><span class="activity-route"><span class="sr-only">${esc(kinds[kind])} ${T("from", "จาก")} </span>${esc(author)}${recipient
      ? ` <span class="address-arrow" aria-label="${T("to", "ถึง")}">→</span> ` + esc(recipient.name) : ""}</span> <span class="activity-summary" translate="no">${esc(m.body)}</span></span>` +
    `<span class="activity-title">${esc(task?.title)}</span><time>${esc(ago(m.createdAt))}</time></button>`;
}
function recent(s, all) {
  const questions = s.feedFilter === "questions";
  const messages = (questions ? all.filter((m) => m.kind === "question") : all).slice(0, 5);
  return `<section class="hm-sec board-feed" aria-labelledby="feed-title"><header class="hm-sec-h feed-head"><h2 id="feed-title">${T("Recent", "ล่าสุด")}</h2><span class="hm-sp"></span>` +
    `<div class="feed-filters hm-seg" role="group" aria-label="${T("Filter board conversations", "กรองบทสนทนาบนบอร์ด")}">` +
    `<button type="button" data-act="feed-filter" data-filter="all" aria-pressed="${!questions}">${T("Latest", "ล่าสุด")}</button>` +
    `<button type="button" data-act="feed-filter" data-filter="questions" aria-pressed="${questions}">${T("Questions", "คำถาม")}</button></div></header>` +
    `<div class="updates-list hm-list">${messages.length ? messages.map((m) => activityRow(s, m)).join("")
      : noItems(questions ? T("No questions yet", "ยังไม่มีคำถาม") : T("No conversations yet", "ยังไม่มีบทสนทนา"), T("Open a task to post a question or a file reference.", "เปิดงานเพื่อโพสต์คำถามหรือไฟล์อ้างอิง"))}</div></section>`;
}

/** Home: header, stat row, Needs you, Agents, group chat, Tasks, Recent. */
export function home(s) {
  const w = workspace(s), cards = tasks(s), roster = alphabeticalSessions(s);
  const st = homeStats(s);
  const taskIds = new Set(cards.map((t) => t.id));
  const source = s.data.overviewWorkspace === s.workspaceId ? s.data.overviewMessages : s.data.messages;
  const all = sortNew((source || []).filter((m) => taskIds.has(m.taskId)));
  const canTerm = Boolean(w?.path && !w.sample && !w.folderless);
  const canSkill = canTerm;
  const topic = `<span class="hm-topic">${w?.sample ? `<span class="hm-sample">${T("Sample workspace", "โปรเจกต์ตัวอย่าง")}</span> · ` : ""}<span class="home-place">${esc(w?.name || T("Workspace", "โปรเจกต์"))}</span>` +
    ` · ${esc(plural(roster.length, w?.sample ? "recorded agent" : "agent", w?.sample ? "เอเจนต์ในตัวอย่าง {n}" : "เอเจนต์ {n}"))} · ${esc(plural(st.open, "open task", "งานเปิด {n}"))}</span>`;
  const menu = [
    btn(T("Quick start", "เริ่มต้นใช้งาน"), "quick-start", { cls: "hm-mi", glyph: "guide" }),
    w && !w.sample ? btn(T("Open group chat", "เปิดห้องแชทรวม"), "open-group-chat", { id: w.id, cls: "hm-mi", glyph: "chat", title: T("Open shared team chat with all sessions in this workspace", "เปิดห้องแชทรวมกับทุกเซสชันในโปรเจกต์นี้") }) : "",
    canSkill ? btn(T("Install board skill", "ติดตั้ง skill ของบอร์ด"), "install-board-skill", { id: w.id, cls: "hm-mi", glyph: "terminal", title: T("Install century-board SKILL.md into .agents/skills and .claude/skills", "ติดตั้ง SKILL.md ของ century-board ลงใน .agents/skills และ .claude/skills") }) : "",
    btn(T("All projects", "ทุกโปรเจกต์"), "nav", { cls: "hm-mi", glyph: "stack", attrs: 'data-view="projects"' }),
  ].join("");
  const actions =
    (w?.folderless ? btn(T("Attach folder", "แนบโฟลเดอร์"), "attach-project", { id: w.id, cls: "hm-ghost", glyph: "folder" }) : "") +
    (canTerm ? btn(T("Terminal", "เทอร์มินัล"), "workspace-terminal", { id: w.id, cls: "hm-ghost", glyph: "terminal", title: T("Open a terminal in this workspace", "เปิดเทอร์มินัลในโปรเจกต์นี้") }) : "") +
    (w?.sample
      ? btn(T("Open your folder", "เปิดโฟลเดอร์ของคุณ"), "new-workspace", { cls: "hm-btn primary", glyph: "folder-plus" })
      : btn(T("New task", "งานใหม่"), "new-task", { cls: "hm-btn", glyph: "plus" }) +
        `<button type="button" class="hm-btn primary" data-act="new-session" title="${T("New session", "เซสชันใหม่")} · Ctrl N">${icon("plus", 14)}<span>${T("New session", "เซสชันใหม่")}</span><kbd>${/Mac/i.test(globalThis.navigator?.platform || "") ? "⌘N" : "Ctrl N"}</kbd></button>`) +
    `<details class="hm-menu"><summary class="hm-icon" title="${T("More", "เพิ่มเติม")}" aria-label="${T("More actions", "คำสั่งเพิ่มเติม")}">${icon("dots", 14)}</summary><div class="hm-menu-pop" role="menu">${menu}</div></details>`;
  return `<div class="hm" data-place="${esc(w?.id || "")}">` +
    `<header class="hm-head"><h1>${icon("home", 15)}<span>${T("Home", "หน้าแรก")}</span></h1>${topic}<div class="hm-acts">${actions}</div></header>` +
    `<div class="hm-body">${w?.sample ? "" : awayCard(s, st.owner) + firstDayCard(s, w, roster, cards, all)}${kpis(st)}` +
    `<div class="hm-grid"><div class="hm-col">${pausedBar(s.data, s.workspaceId)}${needsBlock(s, st)}${agentsTable(s, roster, all, st.attention)}</div>` +
    `<div class="hm-col">${chatCard(s, cards, roster, all)}${tasksCard(s, cards, st)}</div></div>` +
    recent(s, all) + "</div></div>";
}
