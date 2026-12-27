// Hand work to agents (loki/w2-agent-issues): the core loop of a table where agents work.
//
// Space #issues: "Start work" puts an issue on #task-board as a linked card; "Assign" picks an
// agent on any device in the Space (or a person) and sends the agent the issue as a brief in its
// inbox (desktop.spaceIssueAssign, delivered through a shared channel like any mention). The
// issue shows its card and stage; when the card is done the issue offers to close.
// Space #task-board: cards show "From issue #N", an editable assignee, and Close issue on done.
// Both lists filter "Mine" (this device and its agents).
// Local board: "Ask an agent" starts a fresh session on the card (the same session.create
// payload as the New session form, with taskId + firstMessage + worktree) or adds an existing
// session (task.participate) and asks it the card brief.
//
// Every relay or user value goes through esc(). Thai strings via T(en, th). Pure helpers are
// exported for tests/agent-work.mjs.
import { esc, icon, avatar, statuses } from "./visuals.js";
import { T as say } from "./chat-th.js";
import * as sk from "./skeleton.js";

let TH = false;
const T = (en, th) => (TH ? th : en);
const setLang = (s) => { TH = s?.settings?.language === "th"; };

export const STAGE_LABELS = { open: ["Open", "รอทำ"], in_progress: ["In progress", "กำลังทำ"], review: ["Review", "รอตรวจ"], done: ["Done", "เสร็จแล้ว"] };
const stageText = (stage) => { const row = STAGE_LABELS[stage]; return row ? T(row[0], row[1]) : String(stage || ""); };
const FINISHED = new Set(["fixed", "closed"]);

// ------------------------------------------------------------------ pure helpers

/** "From issue #N" on the first line of a card body (cards started on an older relay). */
export function markerNumber(body) {
  const m = /^From issue #(\d+)\.?\s*$/.exec(String(body || "").split("\n")[0].trim());
  return m ? Number(m[1]) : null;
}

/** The card an issue is on: the relay link either way round, else the body marker. */
export function issueCard(detail, issue) {
  if (!issue) return null;
  const cards = detail?.boardCards || [];
  return cards.find((c) => issue.id && c.issueId === issue.id)
    || cards.find((c) => issue.cardId && c.id === issue.cardId)
    || cards.find((c) => !c.issueId && markerNumber(c.body) === Number(issue.number))
    || null;
}

/** The issue a card came from. */
export function cardIssue(detail, card) {
  if (!card) return null;
  const issues = detail?.issues || [];
  if (card.issueId) return issues.find((i) => i.id === card.issueId) || null;
  const byLink = issues.find((i) => i.cardId && i.cardId === card.id);
  if (byLink) return byLink;
  const n = markerNumber(card.body);
  return n === null ? null : issues.find((i) => Number(i.number) === n && !i.cardId) || null;
}

/** The card is done and the issue is still open: offer to close it. */
export const closable = (issue, card) => Boolean(issue && card && card.stage === "done" && !FINISHED.has(issue.status));

/** Status for "work started": in_progress on relays with issue work links, else investigating. */
export const workingStatus = (detail) => (Number(detail?.issueWork) >= 1 ? "in_progress" : "investigating");

/** Card text after the "From issue #N" marker line (the marker shows as a chip instead). */
export function cardNotes(card) {
  const body = String(card?.body || "");
  const notes = markerNumber(body) === null ? body : body.split("\n").slice(1).join("\n").trim();
  // Blind user 3 #3: an older relay keeps the agent's summary under the notes ("Result: ...").
  if (card?.result) return notes;
  return notes.startsWith("Result: ") ? "" : notes.split("\n\nResult: ")[0];
}

/**
 * Blind user 3 #3: what the agent reported when it finished the card (`century-board card-move
 * CARD done --summary TEXT`): `result` on a current relay, else the "Result: " part of the notes.
 */
export function cardResult(card) {
  if (card?.result) return String(card.result).trim();
  const body = String(card?.body || "");
  const at = body.startsWith("Result: ") ? 0 : body.indexOf("\n\nResult: ");
  return at < 0 ? "" : body.slice(at + (at ? 2 : 0) + "Result: ".length).trim();
}

/** File paths and links in a result, marked so they stand out; everything else plain. Escaped. */
export function resultHtml(text) {
  const parts = String(text || "").split(/(https?:\/\/[^\s<>"']+|(?:[\w.-]+\/)+[\w.-]+\.\w+|\b[\w-]+\.(?:md|txt|json|rs|js|mjs|ts|py|html|css|toml|yml|yaml|png|jpg|pdf|csv)\b)/);
  return parts.map((part, i) => (i % 2 ? `<code class="aw-ref">${esc(part)}</code>` : esc(part))).join("");
}

/** The result under a done card on the board (one or two lines; the dialog has all of it). */
export function cardResultLine(s, card) {
  setLang(s);
  const text = cardResult(card);
  return text ? `<p class="aw-result" title="${esc(text)}"><span class="aw-result-k">${T("Result", "ผลลัพธ์")}</span> ${resultHtml(text)}</p>` : "";
}

/**
 * Who counts as "me": this device and its own agents. A Set of lowercased names (the fallback
 * for rows without an id) with `.ids`: this device's id and its agents' session ids (W3).
 */
export function mineSet(s, detail) {
  const out = new Set();
  out.ids = new Set();
  const info = s?.awAgents?.[detail?.space?.id]?.data;
  if (info?.thisDevice) out.add(String(info.thisDevice).toLowerCase());
  if (info?.thisDeviceId) out.ids.add(String(info.thisDeviceId));
  for (const a of info?.agents || []) {
    if (!a.isThisDevice) continue;
    if (a.name) out.add(String(a.name).toLowerCase());
    if (a.id) out.ids.add(String(a.id));
  }
  const ws = detail?.local?.workspaceId;
  for (const x of s?.data?.sessions || []) {
    if (!ws || x.workspaceId !== ws || x.roomPeer) continue;
    if (x.name) out.add(String(x.name).toLowerCase());
    if (x.id) out.ids.add(String(x.id));
  }
  return out;
}
export const isMine = (name, mine) => Boolean(name) && mine.has(String(name).trim().toLowerCase());
/** An issue or card is mine by its `assigneeId` when it has one, else by the assignee name. */
export const isMineRow = (row, mine) => (row?.assigneeId ? Boolean(mine.ids?.has(String(row.assigneeId))) : isMine(row?.assignee, mine));

/**
 * Who a picker offers: agents (with provider, device, reachable) and people (device names).
 * Uses desktop.spaceAgents once loaded; until then the Space detail heartbeats.
 */
export function pickerChoices(s, detail) {
  const info = s?.awAgents?.[detail?.space?.id]?.data;
  const agents = [];
  const seen = new Set();
  const push = (a) => {
    const key = a.id || `${a.device}/${a.name}`.toLowerCase();
    if (!a.name || seen.has(key)) return;
    seen.add(key);
    agents.push(a);
  };
  if (info) {
    for (const a of info.agents || []) push({ id: a.id || "", name: a.name, provider: a.provider || "", device: a.device || "", isThisDevice: Boolean(a.isThisDevice), reachable: Boolean(a.reachable) });
  } else {
    for (const d of detail?.devices || []) for (const a of d.agents || []) push({ id: a.id || "", name: a.name, provider: a.provider || "", device: d.deviceName || "", isThisDevice: false, reachable: false });
  }
  agents.sort((a, b) => Number(b.isThisDevice) - Number(a.isThisDevice) || Number(b.reachable) - Number(a.reachable) || a.name.localeCompare(b.name));
  const people = [...new Set([info?.thisDevice, ...(info?.devices || []).map((d) => d.deviceName), ...(detail?.devices || []).map((d) => d.deviceName)].filter(Boolean))];
  return { agents, people, thisDevice: info?.thisDevice || "", loaded: Boolean(info) };
}

/** The brief a local card gives a session: title, goal and the card id for century-board. */
export function cardBrief(task) {
  const goal = String(task?.goal || "").trim();
  return `${task?.title || "Task"}\n\n${goal ? goal + "\n\n" : ""}Read the card with century-board thread ${task?.id || "TASK_ID"} and post your result there.`;
}

export const ASK_PROVIDERS = ["Claude", "Codex", "Grok", "Agy", "OpenCode", "Pi"];
const NATIVE = ["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok"];

/**
 * session.create payload for "Ask an agent" > New session: the same fields the New session
 * form sends (ui/app.js mode "session"), with the card as taskId and the brief as firstMessage.
 */
export function askPayload(data, workspace) {
  // "managed" = In Century terminal (every tool, Codex included); "cards" = Codex without a
  // terminal (app-server, approvals as cards: session mode "managed").
  const run = ["managed", "cards", "native", "linked"].includes(data.run) ? data.run : "managed";
  const provider = String(data.provider || "Claude");
  if (run === "native" && !NATIVE.includes(provider)) throw new Error(T(`${provider} cannot open in a native terminal. Choose In Century.`, `${provider} เปิดในเทอร์มินัลแยกไม่ได้ เลือก In Century`));
  if (run === "cards" && provider !== "Codex") throw new Error(T("Only Codex runs without a terminal. Choose In Century terminal.", "รันแบบไม่มีเทอร์มินัลได้เฉพาะ Codex เลือก เทอร์มินัลใน Century"));
  const inApp = run === "managed";
  const p = { workspaceId: workspace.id, name: String(data.name || "").trim(), provider, mode: run === "cards" ? "managed" : run === "native" || inApp ? "linked" : run };
  if (inApp) p.inApp = true;
  if (run === "native") { p.openTerminal = true; p.onCall = true; }
  if (data.taskId) p.taskId = data.taskId;
  const brief = String(data.brief || "").trim();
  if (brief) p.firstMessage = brief;
  if (data.worktree && run !== "linked" && !workspace.folderless) p.worktree = true;
  if (run === "linked") p.locator = `${provider} · ${workspace.path || workspace.name || "External terminal"}`;
  return p;
}

// ------------------------------------------------------------------ marks

function initials(name) {
  return String(name || "").trim().split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
}
function who(name, s, detail) {
  const choice = pickerChoices(s, detail).agents.find((a) => a.name.toLowerCase() === String(name || "").toLowerCase());
  if (choice?.provider) return avatar(choice.provider, "tiny");
  const ini = initials(name);
  return `<span class="aw-initials${ini ? "" : " is-empty"}" aria-hidden="true">${esc(ini)}</span>`;
}

// ------------------------------------------------------------------ Space #issues

/** "Mine" toggle for the issues toolbar. */
export function issueMineToggle(s, count) {
  setLang(s);
  return `<button type="button" class="sx-ghost aw-mine" data-act="aw-mine" aria-pressed="${s.awMine ? "true" : "false"}" title="${T("Assigned to me or my agents", "มอบให้ฉันหรือเอเจนต์ของฉัน")}">${icon("user", 13)}<span>${T("Mine", "ของฉัน")}</span><span class="n">${esc(count)}</span></button>`;
}

/** Issues narrowed to "Mine" when the toggle is on. */
export function mineIssues(s, detail, issues) {
  if (!s.awMine) return issues;
  const mine = mineSet(s, detail);
  return issues.filter((i) => isMineRow(i, mine));
}

/** The assignee row in the issue detail: current assignee as a button that opens the picker. */
export function issueAssignee(s, detail, iss) {
  setLang(s);
  const label = iss.assignee ? esc(iss.assignee) : `<span class="muted">${T("Unassigned", "ยังไม่มีผู้รับผิดชอบ")}</span>`;
  return `<button type="button" class="aw-who" data-act="aw-assign" data-kind="issue" data-id="${esc(iss.id)}" aria-label="${esc(T(`Assignee: ${iss.assignee || "Unassigned"}. Change`, `ผู้รับผิดชอบ: ${iss.assignee || "ยังไม่มี"} เปลี่ยน`))}">` +
    `${iss.assignee ? who(iss.assignee, s, detail) : ""}<span>${label}</span>${icon("pencil", 12)}</button>`;
}

/** The Work section of the issue detail: linked card, close offer, Start work / Assign. */
export function issueWork(s, detail, iss) {
  setLang(s);
  const card = issueCard(detail, iss);
  const finished = FINISHED.has(iss.status);
  const offer = closable(iss, card) && !(s.awDismissed || []).includes(iss.id);
  const cardRow = card
    ? `<button type="button" class="aw-cardlink" data-act="aw-open-card" data-id="${esc(card.id)}">${icon("board", 13)}<span class="aw-cardlink-t">${esc(card.title)}</span><span class="aw-stage" data-stage="${esc(card.stage)}">${esc(stageText(card.stage))}</span>${card.assignee ? `<span class="aw-cardlink-who">${who(card.assignee, s, detail)}${esc(card.assignee)}</span>` : ""}</button>`
    : `<p class="sx-note">${finished ? T("Not on the board.", "ไม่ได้อยู่บนบอร์ด") : T("Not on the board yet. Start work to track it on #task-board.", "ยังไม่อยู่บนบอร์ด กดเริ่มงานเพื่อติดตามใน #task-board")}</p>`;
  const banner = offer
    ? `<div class="aw-offer" role="status">${icon("check", 14)}<p>${T("The card is done. Close this issue?", "การ์ดเสร็จแล้ว ปิด Issue นี้เลยไหม")}</p>` +
      `<button type="button" class="button primary aw-close" data-act="aw-close-issue" data-id="${esc(iss.id)}">${T(`Close #${esc(iss.number)} as fixed`, `ปิด #${esc(iss.number)} ว่าแก้แล้ว`)}</button>` +
      `<button type="button" class="button" data-act="aw-dismiss-close" data-id="${esc(iss.id)}">${T("Not yet", "ยังก่อน")}</button></div>`
    : "";
  const acts = finished ? "" : `<div class="aw-acts">` +
    (card ? "" : `<button type="button" class="button aw-start" data-act="aw-start" data-id="${esc(iss.id)}">${icon("play", 13)}${T("Start work", "เริ่มงาน")}</button>`) +
    `<button type="button" class="button primary aw-assign" data-act="aw-assign" data-kind="issue" data-id="${esc(iss.id)}" data-brief="1">${icon("send", 13)}${T("Assign to agent", "มอบให้เอเจนต์")}</button></div>`;
  return `<section class="aw-work" aria-label="${T("Work", "งาน")}"><h3>${T("Work", "งาน")}</h3>${banner}${cardRow}${acts}</section>`;
}

// ------------------------------------------------------------------ Space #task-board

/** "From issue #N" chip and Close issue offer on a Space card. */
export function cardIssueChips(s, detail, card) {
  setLang(s);
  const iss = cardIssue(detail, card);
  if (!iss) return "";
  const offer = closable(iss, card) && !(s.awDismissed || []).includes(iss.id);
  return `<span class="aw-chips"><button type="button" class="aw-chip" data-act="aw-open-issue" data-id="${esc(iss.id)}" title="${esc(iss.title)}">${icon("flag", 11)}${T(`From issue #${esc(iss.number)}`, `จาก Issue #${esc(iss.number)}`)}</button>` +
    (offer ? `<button type="button" class="aw-chip is-offer" data-act="aw-close-issue" data-id="${esc(iss.id)}">${icon("check", 11)}${T(`Close #${esc(iss.number)}`, `ปิด #${esc(iss.number)}`)}</button>` : "") + `</span>`;
}

/** Editable assignee on a Space card (same picker as issues). */
export function cardAssignee(s, detail, card, mark) {
  setLang(s);
  const name = card.assignee || "";
  return `<button type="button" class="bd-assignee aw-card-who" data-act="aw-assign" data-kind="card" data-id="${esc(card.id)}" aria-label="${esc(T(`Assignee: ${name || "Unassigned"}. Change`, `ผู้รับผิดชอบ: ${name || "ยังไม่มี"} เปลี่ยน`))}">` +
    (name ? `${mark}<strong>${esc(name)}</strong>` : `${icon("plus", 12)}<span>${T("Unassigned", "ยังไม่มีผู้รับผิดชอบ")}</span>`) + `</button>`;
}

/**
 * Blind user 2 #2: what an agent's card is doing, shown on the card: waiting for the agent to
 * take it, the agent working on it, ready for review, or done. Plain text (escaped by callers'
 * esc); "" for a card nobody has.
 */
export function cardProgress(card, th = TH) {
  const t = (en, thai) => (th ? thai : en);
  const name = String(card?.assignee || "").trim();
  if (!name) return "";
  switch (card.stage) {
    case "open": return t(`Waiting for ${name} to start`, `รอ ${name} เริ่มงาน`);
    case "in_progress": return t(`${name} is working on it`, `${name} กำลังทำ`);
    case "review": return t(`${name}: ready for review`, `${name}: รอตรวจ`);
    case "done": return t(`Done by ${name}`, `${name} ทำเสร็จแล้ว`);
    default: return "";
  }
}

/** The progress line under a Space card (blind user 2 #2). */
export function cardProgressLine(s, card) {
  setLang(s);
  const text = cardProgress(card);
  return text ? `<p class="aw-progress" data-stage="${esc(card.stage)}">${esc(text)}</p>` : "";
}

/**
 * Blind user 2 #2: the assignee picker on cards (card dialog and New card): a select of the
 * Space's agents (name, device, whether it can get the card), people and Unassigned, never
 * plain text. Values: "agent:<id or name>", "name:<person>", "".
 */
export function assigneeSelect(s, detail, row, attrs = "") {
  setLang(s);
  const { agents, people, loaded } = pickerChoices(s, detail);
  const current = String(row?.assignee || "");
  const held = (row?.assigneeId && agents.find((a) => a.id === row.assigneeId)) || (current && agents.find((a) => a.name.toLowerCase() === current.toLowerCase()));
  const pick = held ? `agent:${held.id || held.name}` : current ? `name:${current}` : "";
  const opt = (value, label) => `<option value="${esc(value)}"${pick === value ? " selected" : ""}>${esc(label)}</option>`;
  const agentOpts = agents.map((a) => opt(`agent:${a.id || a.name}`,
    `${a.name} · ${a.device || T("agent", "agent")}${loaded && !a.reachable ? T(" (no shared channel)", " (ไม่มีห้องร่วม)") : ""}`)).join("");
  const others = people.filter((p) => p !== current).map((p) => opt(`name:${p}`, p)).join("");
  const keep = current && !held ? opt(`name:${current}`, current) : "";
  return `<select name="assignee"${attrs}>${opt("", T("Unassigned", "ยังไม่มีผู้รับผิดชอบ"))}` +
    (agentOpts ? `<optgroup label="${T("Agents (get the card)", "เอเจนต์ (ได้รับการ์ด)")}">${agentOpts}</optgroup>` : "") +
    (others || keep ? `<optgroup label="${T("People", "คน")}">${keep}${others}</optgroup>` : "") + `</select>`;
}

/** The picked assignee: name, id to store, and the agent to deliver to (reachable agents only). */
export function readAssignee(s, detail, value) {
  const v = String(value || "");
  const info = s?.awAgents?.[detail?.space?.id]?.data;
  if (v.startsWith("agent:")) {
    const key = v.slice(6);
    const list = pickerChoices(s, detail).agents;
    // Before desktop.spaceAgents loads, options carry the name only: match it either way.
    const a = list.find((x) => (x.id || x.name) === key) || list.find((x) => x.name === key);
    if (!a) return { name: "", assigneeId: "", agentId: "", reachable: false };
    return { name: a.name, assigneeId: a.id || "", agentId: a.id && a.reachable ? a.id : "", reachable: Boolean(a.reachable), agent: a };
  }
  const name = v.startsWith("name:") ? v.slice(5) : v;
  const assigneeId = name && info?.thisDeviceId && name === info.thisDevice ? info.thisDeviceId : "";
  return { name, assigneeId, agentId: "", reachable: false };
}

/** Space board cards for the "Mine" filter. */
export function mineCards(s, detail, cards) {
  const mine = mineSet(s, detail);
  return cards.filter((c) => isMineRow(c, mine));
}

// ------------------------------------------------------------------ Local board

export function askButton(taskId) {
  return `<button type="button" class="board-card-ask bd-icon aw-ask" data-act="aw-ask" data-id="${esc(taskId)}" title="${say("Ask an agent", "ขอให้เอเจนต์ช่วย")}" aria-label="${say("Ask an agent", "ขอให้เอเจนต์ช่วย")}">${icon("user", 13)}</button>`;
}

// ------------------------------------------------------------------ dialogs

function head(text) {
  return `<div class="modal-head"><h2 id="modal-title">${esc(text)}</h2><button type="button" class="icon-button" data-act="close-modal" title="${T("Close", "ปิด")}" aria-label="${T("Close", "ปิด")}">${icon("x")}</button></div>`;
}
const foot = (label) => `<div class="modal-foot"><button type="button" class="button" data-act="close-modal">${T("Cancel", "ยกเลิก")}</button><button type="submit" class="button primary">${esc(label)}</button></div>`;
const errorSlot = '<div id="modal-error" class="form-error" role="alert" hidden></div>';

export function agentWorkDialog(s) {
  setLang(s);
  const d = s.dialog;
  if (d.type === "aw-assign") return assignDialog(s, d);
  if (d.type === "aw-ask") return askDialog(s, d);
  if (d.type === "aw-space-settings") return spaceSettingsDialog(s);
  return "";
}

/**
 * W3 Space settings: what an open issue does when its linked card reaches Done (any device,
 * the app or an agent's century-board). Relays without `spaceSettings` show it read only.
 */
export function spaceSettingsDialog(s) {
  setLang(s);
  const d = s.dialog || {};
  const detail = s.spaceDetail?.space?.id === d.spaceId ? s.spaceDetail : null;
  const supported = Number(detail?.spaceSettings) >= 1;
  const value = detail?.space?.settings?.doneIssue === "close" ? "close" : "ask";
  const off = supported ? "" : " disabled";
  const opt = (id, title, sub) =>
    `<label class="aw-opt"><input type="radio" name="doneIssue" value="${id}"${value === id ? " checked" : ""}${off}><span class="aw-opt-t"><strong>${title}</strong><small>${sub}</small></span></label>`;
  return `<div class="modal-inner aw-dialog" data-dialog="aw-space-settings">${head(T("Space settings", "ตั้งค่า Space"))}` +
    `<p class="form-hint aw-subject">${esc(detail?.space?.name || "")}</p>` +
    `<form class="form-grid" data-form="aw-space-settings" data-space="${esc(d.spaceId || "")}">` +
    `<fieldset class="aw-pick"><legend>${T("When a linked card reaches Done", "เมื่อการ์ดที่ลิงก์กับ Issue ไปถึงเสร็จแล้ว")}</legend>` +
    opt("ask", T("Ask the owner to close the issue", "ให้เจ้าของเป็นคนปิด Issue"), T("The issue stays open and offers Close. Agents are told the owner closes it.", "Issue ยังเปิดอยู่และมีปุ่มปิดให้ เอเจนต์จะได้รู้ว่าเจ้าของเป็นคนปิด")) +
    opt("close", T("Close the issue automatically", "ปิด Issue อัตโนมัติ"), T("Moving the card to Done closes the issue as fixed, from the app or an agent's century-board.", "ย้ายการ์ดไปเสร็จแล้วจะปิด Issue ว่าแก้แล้ว ทั้งจากแอปและจาก century-board ของเอเจนต์")) +
    `</fieldset>` +
    (supported ? "" : `<p class="field-note">${T("This Cloud Relay does not support Space settings yet. Update the relay to change this.", "Cloud Relay นี้ยังไม่รองรับการตั้งค่า Space อัปเดตรีเลย์ก่อนจึงจะเปลี่ยนได้")}</p>`) +
    `<div class="modal-foot"><button type="button" class="button" data-act="close-modal">${T("Cancel", "ยกเลิก")}</button><button type="submit" class="button primary"${off}>${T("Save", "บันทึก")}</button></div>` +
    `</form>${errorSlot}</div>`;
}

function assignDialog(s, d) {
  const detail = s.spaceDetail || {};
  const isIssue = d.kind === "issue";
  const row = isIssue ? (detail.issues || []).find((i) => i.id === d.id) : (detail.boardCards || []).find((c) => c.id === d.id);
  if (!row) return `<div class="modal-inner aw-dialog" data-dialog="aw-assign">${head(T("Assign", "มอบหมาย"))}<p class="form-hint">${T("This item is no longer in the Space.", "รายการนี้ไม่อยู่ใน Space แล้ว")}</p>${errorSlot}</div>`;
  const { agents, people, thisDevice, loaded } = pickerChoices(s, detail);
  const current = String(row.assignee || "").toLowerCase();
  const held = (row.assigneeId && agents.find((a) => a.id === row.assigneeId)) || (current && agents.find((a) => a.name.toLowerCase() === current));
  const pick = d.pick ?? (held ? `agent:${held.id || held.name}` : current ? `name:${row.assignee}` : "");
  const card = isIssue ? issueCard(detail, row) : null;
  const radio = (value, body, extra = "") =>
    `<label class="aw-opt${extra}"><input type="radio" name="who" value="${esc(value)}"${pick === value ? " checked" : ""}>${body}</label>`;
  const agentRows = agents.map((a) => radio(`agent:${a.id || a.name}`,
    `${avatar(a.provider, "tiny")}<span class="aw-opt-t"><strong>${esc(a.name)}</strong><small>${esc(a.device || "")}${a.isThisDevice ? ` · ${T("this device", "เครื่องนี้")}` : ""}</small></span>` +
    `<span class="aw-reach" data-reach="${a.reachable ? "yes" : "no"}">${a.reachable ? (isIssue ? T("Gets the brief", "ส่ง brief ได้") : T("Gets the card", "ส่งการ์ดให้ได้")) : loaded ? T("No shared channel", "ไม่มีห้องร่วม") : sk.line(84)}</span>`,
    a.reachable ? "" : " is-far")).join("");
  const peopleRows = people.map((p) => radio(`name:${p}`, `<span class="aw-initials" aria-hidden="true">${icon("monitor", 12)}</span><span class="aw-opt-t"><strong>${esc(p)}</strong><small>${p === thisDevice ? T("Person at this device", "คนที่เครื่องนี้") : T(`Person at ${esc(p)}`, `คนที่เครื่อง ${esc(p)}`)}</small></span>`)).join("");
  const title = isIssue ? T(`Assign issue #${row.number}`, `มอบหมาย Issue #${row.number}`) : T("Assign card", "มอบหมายการ์ด");
  const options = isIssue
    ? `<label class="check-row"><input type="checkbox" name="brief" value="1"${d.brief === false ? "" : " checked"}> <span><strong>${T("Send the issue as a brief", "ส่ง Issue เป็น brief")}</strong> ${T("to the agent's inbox, on its own device, through a channel you share.", "ไปที่ inbox ของเอเจนต์บนเครื่องของมัน ผ่านห้องที่อยู่ร่วมกัน")}</span></label>` +
      (card ? `<p class="field-note">${icon("board", 12)} ${T("On #task-board", "อยู่ใน #task-board")}: ${esc(card.title)} · ${esc(stageText(card.stage))}</p>`
        : `<label class="check-row"><input type="checkbox" name="card" value="1" checked> <span><strong>${T("Put it on #task-board", "ใส่ใน #task-board")}</strong> ${T("as a linked card in progress.", "เป็นการ์ดที่ลิงก์กับ Issue สถานะกำลังทำ")}</span></label>`)
    : `<label class="check-row"><input type="checkbox" name="brief" value="1"${d.brief === false ? "" : " checked"}> <span><strong>${T("Send the card to the agent", "ส่งการ์ดให้เอเจนต์")}</strong> ${T("in its inbox, on its own device, through a channel you share. It can take and finish the card with century-board.", "ไปที่ inbox ของเอเจนต์บนเครื่องของมัน ผ่านห้องที่อยู่ร่วมกัน เอเจนต์รับและปิดงานได้ด้วย century-board")}</span></label>`;
  return `<div class="modal-inner aw-dialog" data-dialog="aw-assign">${head(title)}` +
    `<p class="form-hint aw-subject">${esc(row.title)}</p>` +
    `<form class="form-grid" data-form="aw-assign" data-kind="${isIssue ? "issue" : "card"}" data-id="${esc(row.id)}" data-space="${esc(detail.space?.id || "")}">` +
    // K-8: while devices load, each agent's reach is a short line; the status is for screen readers.
    `<fieldset class="aw-pick"${loaded ? "" : ' aria-busy="true"'}><legend>${T("Agents", "Agent")}</legend>${loaded ? "" : sk.status(T("Loading devices…", "กำลังโหลดเครื่อง…"))}` +
    (agentRows || `<p class="field-note">${T("No agents in this Space yet.", "ยังไม่มีเอเจนต์ใน Space นี้")}</p>`) + `</fieldset>` +
    (peopleRows ? `<fieldset class="aw-pick"><legend>${T("People", "คน")}</legend>${peopleRows}</fieldset>` : "") +
    `<fieldset class="aw-pick">${radio("", `<span class="aw-initials is-empty" aria-hidden="true"></span><span class="aw-opt-t"><strong>${T("Unassigned", "ยังไม่มีผู้รับผิดชอบ")}</strong></span>`)}</fieldset>` +
    options + (s.awAgents?.[detail.space?.id]?.error ? `<p class="field-note">${esc(s.awAgents[detail.space.id].error)}</p>` : "") +
    foot(isIssue ? T("Assign", "มอบหมาย") : T("Save", "บันทึก")) + `</form>${errorSlot}</div>`;
}

function askDialog(s, d) {
  const task = (s.data?.tasks || []).find((t) => t.id === d.id);
  const ws = task && (s.data?.workspaces || []).find((w) => w.id === task.workspaceId);
  if (!task || !ws) return `<div class="modal-inner aw-dialog" data-dialog="aw-ask">${head(T("Ask an agent", "ขอให้เอเจนต์ช่วย"))}<p class="form-hint">${T("This card is gone.", "การ์ดนี้ไม่มีแล้ว")}</p>${errorSlot}</div>`;
  const tab = d.tab === "existing" ? "existing" : "new";
  const links = s.data?.participants ?? (s.data?.sessions || []).map((x) => ({ taskId: x.taskId, sessionId: x.id }));
  const onCard = new Set(links.filter((p) => p.taskId === task.id).map((p) => p.sessionId));
  const others = (s.data?.sessions || []).filter((x) => x.workspaceId === ws.id && !x.roomPeer && x.mode !== "sample" && !onCard.has(x.id));
  const installed = new Map((s.data?.installedTools || []).map((t) => [t.provider, Boolean(t.installed)]));
  const brief = `<label class="field"><span>${T("Brief", "Brief")}</span><textarea name="brief" rows="4" maxlength="12000" data-draft="aw-ask-${esc(task.id)}">${esc(d.brief ?? cardBrief(task))}</textarea></label>`;
  const tabs = `<div class="mode-tabs aw-tabs" role="group" aria-label="${T("Who works on it", "ใครทำงานนี้")}">` +
    [["new", T("New session", "เซสชันใหม่")], ["existing", T("Existing session", "เซสชันที่มีอยู่")]].map(([id, label]) =>
      `<button type="button" class="tab${tab === id ? " selected" : ""}" data-act="aw-ask-tab" data-id="${id}" aria-pressed="${tab === id}">${label}</button>`).join("") + `</div>`;
  let body;
  if (tab === "new") {
    const provider = d.provider || s.settings?.defaultProvider || "Claude";
    const codex = provider === "Codex";
    const run = d.run === "cards" && !codex ? "managed" : d.run || "managed";
    // "No terminal" is Codex only: shown when Codex is the tool (toggled on change).
    const runs = [["managed", T("In Century terminal", "เทอร์มินัลใน Century")], ["cards", T("In Century, no terminal (approvals as cards)", "ใน Century ไม่มีเทอร์มินัล (อนุญาตผ่านการ์ด)")],
      ["native", T("Native terminal", "เทอร์มินัลแยก")], ["linked", T("Track external", "ติดตามจากภายนอก")]];
    body = `<form class="form-grid" data-form="aw-ask" data-mode="new" data-task="${esc(task.id)}">` +
      `<div class="sx-field-row aw-row"><label class="field"><span>${T("Tool", "เครื่องมือ")}</span><select name="provider">${ASK_PROVIDERS.map((p) =>
        `<option value="${p}"${provider === p ? " selected" : ""}>${p}${installed.has(p) ? (installed.get(p) ? T(" · installed", " · ติดตั้งแล้ว") : T(" · not found", " · ไม่พบ")) : ""}</option>`).join("")}</select></label>` +
      `<label class="field"><span>${T("Name", "ชื่อ")} <em>${T("optional", "ไม่บังคับ")}</em></span><input name="name" maxlength="100" autocomplete="off" placeholder="${T("e.g. Fixer", "เช่น มะลิ")}" data-draft="aw-ask-name"></label></div>` +
      `<fieldset class="aw-run"><legend>${T("Run", "รันที่")}</legend>${runs.map(([id, label]) => `<label class="aw-run-opt"${id === "cards" ? ` data-codex-only${codex ? "" : " hidden"}` : ""}><input type="radio" name="run" value="${id}"${run === id ? " checked" : ""}> ${label}</label>`).join("")}</fieldset>` +
      `<label class="check-row"><input type="checkbox" name="worktree" value="1"${ws.folderless ? ' disabled data-lock="1"' : run === "linked" ? " checked disabled" : " checked"}> <span><strong>${T("Own git worktree", "Git worktree ของตัวเอง")}</strong> ${ws.folderless ? T("needs a project folder.", "ต้องมีโฟลเดอร์โปรเจกต์") : T("a new branch in its own checkout, so it never edits the same files as other sessions. Not for Track external.", "branch ใหม่ในโฟลเดอร์แยก จะได้ไม่แก้ไฟล์ชนกับเซสชันอื่น (ไม่ใช้กับติดตามจากภายนอก)")}</span></label>` +
      brief + `<p class="field-note">${T("Posted on the card as a question to the new session.", "โพสต์บนการ์ดเป็นคำถามถึงเซสชันใหม่")}</p>` +
      foot(T("Start session", "เริ่มเซสชัน")) + `</form>`;
  } else {
    const pick = d.pick || others[0]?.id || "";
    body = `<form class="form-grid" data-form="aw-ask" data-mode="existing" data-task="${esc(task.id)}">` +
      (others.length ? `<fieldset class="aw-pick"><legend>${T("Sessions not on this card", "เซสชันที่ยังไม่อยู่ในการ์ดนี้")}</legend>${others.map((x) =>
        `<label class="aw-opt"><input type="radio" name="sessionId" value="${esc(x.id)}"${pick === x.id ? " checked" : ""}>${avatar(x.provider, "tiny")}<span class="aw-opt-t"><strong>${esc(x.name)}</strong><small>${esc(x.provider)} · ${esc(T(x.status || "", statuses[x.status] || x.status || ""))}</small></span></label>`).join("")}</fieldset>`
        : `<p class="form-hint">${T("Every session in this project is already on the card. Start a new one instead.", "ทุกเซสชันในโปรเจกต์นี้อยู่ในการ์ดแล้ว เริ่มเซสชันใหม่แทน")}</p>`) +
      brief + `<p class="field-note">${T("Adds the session to the card and asks it the brief.", "เพิ่มเซสชันเข้าการ์ดแล้วถาม brief นี้")}</p>` +
      foot(T("Add and ask", "เพิ่มและถาม")) + `</form>`;
  }
  return `<div class="modal-inner aw-dialog" data-dialog="aw-ask">${head(T("Ask an agent", "ขอให้เอเจนต์ช่วย"))}<p class="form-hint aw-subject">${esc(task.title)}</p>${tabs}${body}${errorSlot}</div>`;
}

// ------------------------------------------------------------------ controller

/**
 * Wire the actions once. `app` gives: state, paint(), paintDialog(), invoke(op, payload),
 * refresh(), loadSpace(spaceId), openDialog(d), closeModal(), announce(text), detailError(err),
 * openTerminal(row) (In Century sessions), selectChannel(channelId).
 */
export function installAgentWork(app) {
  const { state } = app;
  state.awAgents = state.awAgents || {};
  state.awDismissed = state.awDismissed || [];

  async function loadAgents(spaceId, force = false) {
    if (!spaceId) return;
    const slot = state.awAgents[spaceId] || (state.awAgents[spaceId] = {});
    if (slot.loading || (slot.data && !force && Date.now() - slot.at < 30_000)) return;
    slot.loading = true;
    try {
      slot.data = await app.invoke("desktop.spaceAgents", { spaceId });
      slot.error = "";
      slot.at = Date.now();
    } catch (err) {
      slot.error = app.detailError(err);
    } finally {
      slot.loading = false;
      if (state.dialog?.type === "aw-assign") app.paintDialog();
      else app.paint();
    }
  }

  const modalError = (err) => {
    const region = document.getElementById("modal-error");
    const text = app.detailError(err);
    if (region && document.getElementById("modal")?.open) { region.textContent = text; region.hidden = false; }
    else app.announce(text, true);
  };
  const th = () => state.settings?.language === "th";
  const t = (en, thai) => (th() ? thai : en);

  async function closeIssue(id, button) {
    const spaceId = state.activeSpaceId;
    const iss = (state.spaceDetail?.issues || []).find((i) => i.id === id);
    if (!iss) return;
    if (button) button.disabled = true;
    try {
      await app.invoke("desktop.spaceIssueUpdate", { spaceId, issueId: id, status: "fixed" });
      app.announce(t(`Closed issue #${iss.number} as fixed.`, `ปิด Issue #${iss.number} ว่าแก้แล้ว`));
      await app.loadSpace(spaceId);
    } catch (err) {
      app.announce(app.detailError(err), true);
    } finally {
      if (button?.isConnected) button.disabled = false;
    }
  }

  async function act(el) {
    const { act: action, id } = el.dataset;
    const spaceId = state.activeSpaceId;
    switch (action) {
      case "aw-mine":
        state.awMine = !state.awMine;
        state.issueSel = "";
        loadAgents(spaceId);
        app.paint();
        return;
      case "aw-start": {
        el.disabled = true;
        try {
          const res = await app.invoke("desktop.spaceIssueStart", { spaceId, issueId: id });
          app.announce(res?.created === false ? t("This issue is already on #task-board.", "Issue นี้อยู่ใน #task-board แล้ว") : t("Started: the issue is on #task-board in progress.", "เริ่มแล้ว: Issue อยู่ใน #task-board สถานะกำลังทำ"));
          await app.loadSpace(spaceId);
        } catch (err) {
          app.announce(app.detailError(err), true);
        } finally {
          if (el.isConnected) el.disabled = false;
        }
        return;
      }
      case "aw-assign":
        app.openDialog({ type: "aw-assign", kind: el.dataset.kind === "card" ? "card" : "issue", id });
        loadAgents(spaceId);
        return;
      case "aw-close-issue": return closeIssue(id, el);
      case "aw-dismiss-close":
        if (!state.awDismissed.includes(id)) state.awDismissed.push(id);
        app.paint();
        return;
      case "aw-open-card": {
        const board = (state.spaceDetail?.channels || []).find((c) => c.kind === "board");
        if (board) app.selectChannel(board.id);
        requestAnimationFrame(() => document.querySelector(`#page .bd-card[data-id="${CSS.escape(id || "")}"]`)?.focus({ preventScroll: false }));
        return;
      }
      case "aw-open-issue": {
        const ch = (state.spaceDetail?.channels || []).find((c) => c.kind === "issues");
        const iss = (state.spaceDetail?.issues || []).find((i) => i.id === id);
        state.issueSel = id;
        state.issueOpen = true;
        state.awMine = false;
        if (iss && FINISHED.has(iss.status)) state.issueFilter = "all";
        if (ch) app.selectChannel(ch.id);
        else app.paint();
        return;
      }
      case "aw-ask":
        app.openDialog({ type: "aw-ask", id, tab: "new" });
        return;
      case "aw-space-settings":
        el.closest("details")?.removeAttribute("open");
        app.openDialog({ type: "aw-space-settings", spaceId: id || spaceId });
        return;
      case "aw-ask-tab": {
        const d = state.dialog;
        if (d?.type !== "aw-ask") return;
        const text = document.querySelector('#modal textarea[name="brief"]')?.value;
        if (typeof text === "string") d.brief = text;
        d.tab = id === "existing" ? "existing" : "new";
        app.paintDialog();
        return;
      }
    }
  }

  async function submitAssign(form) {
    const spaceId = form.dataset.space || state.activeSpaceId;
    const data = Object.fromEntries(new FormData(form));
    const value = String(data.who || "");
    const detail = state.spaceDetail || {};
    const { agents } = pickerChoices(state, detail);
    const agent = value.startsWith("agent:") ? agents.find((a) => (a.id || a.name) === value.slice(6)) : null;
    const name = agent ? agent.name : value.startsWith("name:") ? value.slice(5) : "";
    // W3: who it is beside the name (agent session id, or this device's id for its person).
    const info = state.awAgents[spaceId]?.data;
    const assigneeId = agent?.id || (name && info?.thisDeviceId && name === info.thisDevice ? info.thisDeviceId : "");
    if (form.dataset.kind === "card") {
      // Blind user 2 #2: an agent gets the card in its inbox (desktop.spaceCardAssign).
      const send = Boolean(data.brief) && Boolean(agent?.id);
      if (send && !agent.reachable && state.awAgents[spaceId]?.data) {
        throw new Error(t(`${agent.name} is not in a channel this device has joined, so the card cannot reach it. Untick "Send the card to the agent" to only assign it.`,
          `${agent.name} ไม่ได้อยู่ในห้องที่เครื่องนี้เข้าร่วม จึงส่งการ์ดไม่ถึง เอาเครื่องหมายออกจาก "ส่งการ์ดให้เอเจนต์" เพื่อมอบหมายอย่างเดียว`));
      }
      const res = await app.invoke("desktop.spaceCardAssign", { spaceId, cardId: form.dataset.id, assignee: name, assigneeId, author: state.settings?.userName || "You", ...(send ? { agentId: agent.id } : {}) });
      app.closeModal();
      app.announce(res?.delivered ? t(`Sent the card to ${name} in #${res.delivered.channel || "general"}.`, `ส่งการ์ดให้ ${name} ใน #${res.delivered.channel || "general"} แล้ว`)
        : name ? t(`Assigned the card to ${name}.`, `มอบการ์ดให้ ${name} แล้ว`) : t("The card is unassigned.", "การ์ดนี้ไม่มีผู้รับผิดชอบแล้ว"));
      await app.loadSpace(spaceId);
      return;
    }
    const brief = Boolean(data.brief) && Boolean(agent?.id);
    if (data.brief && agent && !agent.reachable && state.awAgents[spaceId]?.data) {
      throw new Error(t(`${agent.name} is not in a channel this device has joined, so the brief cannot reach it. Untick "Send the issue as a brief" to only assign it.`,
        `${agent.name} ไม่ได้อยู่ในห้องที่เครื่องนี้เข้าร่วม จึงส่ง brief ไม่ถึง เอาเครื่องหมายออกจาก "ส่ง Issue เป็น brief" เพื่อมอบหมายอย่างเดียว`));
    }
    const payload = { spaceId, issueId: form.dataset.id, assignee: name, assigneeId, card: Boolean(data.card) || Boolean(issueCard(detail, (detail.issues || []).find((i) => i.id === form.dataset.id))) };
    if (brief) payload.agentId = agent.id;
    const res = await app.invoke("desktop.spaceIssueAssign", payload);
    app.closeModal();
    app.announce(brief
      ? t(`Sent issue #${res?.issue?.number ?? ""} to ${name} in #${res?.delivered?.channel || "general"}.`, `ส่ง Issue #${res?.issue?.number ?? ""} ให้ ${name} ใน #${res?.delivered?.channel || "general"} แล้ว`)
      : name ? t(`Assigned to ${name}.`, `มอบหมายให้ ${name} แล้ว`) : t("The issue is unassigned.", "Issue นี้ไม่มีผู้รับผิดชอบแล้ว"));
    await app.loadSpace(spaceId);
  }

  async function submitSettings(form) {
    const spaceId = form.dataset.space || state.activeSpaceId;
    const doneIssue = new FormData(form).get("doneIssue") === "close" ? "close" : "ask";
    await app.invoke("desktop.spaceSettingsUpdate", { spaceId, doneIssue });
    app.closeModal();
    app.announce(doneIssue === "close"
      ? t("Saved. A card moved to Done now closes its issue.", "บันทึกแล้ว ย้ายการ์ดไปเสร็จแล้วจะปิด Issue ให้")
      : t("Saved. The owner closes issues when their card is done.", "บันทึกแล้ว เจ้าของเป็นคนปิด Issue เมื่อการ์ดเสร็จ"));
    await app.loadSpace(spaceId);
  }

  async function submitAsk(form) {
    const taskId = form.dataset.task;
    const task = (state.data?.tasks || []).find((x) => x.id === taskId);
    const ws = task && (state.data?.workspaces || []).find((w) => w.id === task.workspaceId);
    if (!task || !ws) throw new Error(t("This card is gone.", "การ์ดนี้ไม่มีแล้ว"));
    const data = Object.fromEntries(new FormData(form));
    const brief = String(data.brief || "").trim();
    if (form.dataset.mode === "existing") {
      const sessionId = String(data.sessionId || "");
      const person = (state.data?.sessions || []).find((x) => x.id === sessionId);
      if (!person) throw new Error(t("Choose a session.", "เลือกเซสชัน"));
      await app.invoke("task.participate", { taskId, sessionId, joined: true });
      if (brief) await app.invoke("message.post", { taskId, kind: "question", recipientId: sessionId, body: brief });
      app.closeModal();
      app.announce(t(`${person.name} is on the card${brief ? " and has the brief" : ""}.`, `${person.name} อยู่ในการ์ดแล้ว${brief ? " และได้รับ brief" : ""}`));
      await app.refresh();
      return;
    }
    const payload = askPayload({ ...data, taskId, brief }, ws);
    const row = await app.invoke("session.create", payload);
    app.closeModal();
    app.announce(t(`${row?.name || "The session"} started on ${task.title}.`, `${row?.name || "Session"} เริ่มงานใน ${task.title} แล้ว`));
    await app.refresh();
    if (payload.inApp && row) await app.openTerminal(row);
  }

  document.addEventListener("click", (e) => {
    const el = e.target.closest?.("[data-act^='aw-']");
    if (!el || el.disabled) return;
    e.preventDefault();
    e.stopPropagation();
    act(el).catch((err) => app.announce(app.detailError(err), true));
  }, true);

  document.addEventListener("submit", (e) => {
    const form = e.target;
    const mode = form?.dataset?.form;
    if (mode !== "aw-assign" && mode !== "aw-ask" && mode !== "aw-space-settings") return;
    e.preventDefault();
    e.stopPropagation();
    const submit = form.querySelector("button[type=submit]");
    if (submit?.disabled) return;
    if (submit) submit.disabled = true;
    (mode === "aw-assign" ? submitAssign(form) : mode === "aw-space-settings" ? submitSettings(form) : submitAsk(form))
      .catch(modalError)
      .finally(() => { if (submit?.isConnected) submit.disabled = false; });
  }, true);

  // Remember the picked option across a repaint (devices load after the dialog opens).
  document.addEventListener("change", (e) => {
    const d = state.dialog;
    if (!d || !e.target.closest?.("form[data-form^='aw-']")) return;
    const el = e.target;
    if (el.name === "who") d.pick = el.value;
    if (el.name === "sessionId") d.pick = el.value;
    if (el.name === "brief" && el.type === "checkbox") d.brief = el.checked;
    if (el.name === "run") {
      d.run = el.value;
      const wt = el.form.elements.worktree;
      if (wt && !wt.dataset.lock) wt.disabled = el.value === "linked";
    }
    if (el.name === "provider") {
      d.provider = el.value;
      const only = el.form.querySelector("[data-codex-only]");
      if (only) {
        only.hidden = el.value !== "Codex";
        const radio = only.querySelector("input");
        if (only.hidden && radio?.checked) {
          el.form.querySelector('input[name="run"][value="managed"]').checked = true;
          d.run = "managed";
        }
      }
    }
  }, true);

  return { loadAgents };
}
