// Agent requests: "Loki needs your answer" (docs/team/2026-12-11-loki-terminal-prompts.md).
//
// A terminal agent's permission prompt, question or choice menu appears as a request card in the
// conversation where you talked to it, with its options as buttons; Needs you lists it and a
// notification opens it. The answer goes back to the agent (Claude Code through its hook, other
// terminal agents as keystrokes, managed Codex as its approval), from this device or another one.
//
// Data: `snapshot.prompts` (this device's requests, and other devices' open ones read from the
// channel) and the thread's request / answer / outcome posts. Those posts end with a tagged line
// (`century-request:`, `century-answer:`, `century-request-status:`); answer and outcome posts
// are folded into their card. Everything an agent wrote is untrusted: every string goes
// through esc().
import { esc, icon, time } from "./visuals.js";
import { chatTh } from "./chat-th.js";
import { lineDiff } from "./space-work.js";
import { agentFace } from "./faces.js";
import { MACHINES } from "./colab.js";
import { cleanRun, runCard, runWords } from "./run-request.js";
import { cardPeople, cardsWords, cleanCards, mergeAdded, suggestedCards } from "./suggested-cards.js";

const TAGS = [["request", "century-request:"], ["answer", "century-answer:"], ["status", "century-request-status:"], ["memory", "century-memory:"]];
const ID = /^[A-Za-z0-9-]{1,64}$/;

const T = (en, th) => (chatTh() ? th : en);
const words = {
  needs: (agent) => T(`${agent} needs your answer`, `${agent} รอคำตอบจากคุณ`),
  kind: { permission: () => T("Permission", "ขออนุญาต"), question: () => T("Question", "คำถาม"), choice: () => T("Terminal menu", "เมนูในเทอร์มินัล"), text: () => T("Terminal is waiting", "เทอร์มินัลรอคำตอบ"), setup: () => T("Space setup", "การตั้งค่า Space"), cards: () => cardsWords.kind(), run: () => runWords.kind() },
  option: {
    allow: () => T("Allow once", "อนุญาตครั้งนี้"), always: () => T("Always allow", "อนุญาตเสมอ"), deny: () => T("Deny", "ปฏิเสธ"),
    approve: () => T("Approve", "อนุญาต"), decline: () => T("Decline", "ไม่อนุญาต"),
  },
  scope: () => T("Scope", "ขอบเขต"),
  reason: () => T("Reason for Deny (optional)", "เหตุผลที่ปฏิเสธ (ไม่บังคับ)"),
  other: () => T("Other answer", "คำตอบอื่น"),
  typeHere: () => T("Type what the terminal asks for", "พิมพ์สิ่งที่เทอร์มินัลถาม"),
  send: () => T("Send", "ส่ง"),
  sendAnswer: () => T("Send answer", "ส่งคำตอบ"),
  stillTerminal: () => T("You can still answer in the terminal.", "ยังตอบในเทอร์มินัลได้เหมือนเดิม"),
  answered: (label, by, device, at) => T(`Answered: ${label} · by ${by === "You" ? "You" : by} on ${device}`, `ตอบแล้ว: ${label} · โดย${by === "You" ? "คุณ" : " " + by} บน ${device}`) + (at ? " · " + time(at) : ""),
  terminal: () => T("Answered in the terminal", "ตอบในเทอร์มินัลแล้ว"),
  timeout: () => T("No answer in time: answer it in the agent's terminal", "ไม่มีคำตอบทันเวลา ตอบในเทอร์มินัลของเอเจนต์แทน"),
  changed: () => T("The terminal moved on: this question is no longer on screen", "เทอร์มินัลไปต่อแล้ว คำถามนี้ไม่อยู่บนจอแล้ว"),
  expired: () => T("The agent stopped before an answer", "เอเจนต์หยุดก่อนได้คำตอบ"),
  replied: () => T("Answered in the conversation", "ตอบในแชทแล้ว"),
  sent: (agent) => T(`Sent · waiting for ${agent}'s device`, `ส่งแล้ว · รออุปกรณ์ของ ${agent}`),
  waitingLine: (names) => T(`${names} needs your answer`, `${names} รอคำตอบจากคุณ`),
  show: () => T("Show", "ดู"),
  // `century-board ask` cards.
  recommended: () => T("Recommended", "แนะนำ"),
  otherOption: () => T("Other", "อื่น ๆ"),
  otherPlaceholder: () => T("Type your answer", "พิมพ์คำตอบของคุณ"),
  submit: () => T("Submit", "ส่งคำตอบ"),
  useRecommended: () => T("Use recommended", "ใช้ตัวเลือกที่แนะนำ"),
  pickOne: () => T("Choose one", "เลือกหนึ่งข้อ"),
  pickMany: () => T("Choose any", "เลือกได้หลายข้อ"),
  keys: () => T("Arrow keys move, Space picks, Enter submits.", "ใช้ลูกศรเลื่อน เว้นวรรคเพื่อเลือก Enter เพื่อส่ง"),
  // A first-run trust prompt in an agent's terminal (terminal/menu.rs Trust): the owner's click trusts.
  trustTitle: (cli, what) => what === "hooks" ? T(`${cli} asks to trust its hooks`, `${cli} ขอให้เชื่อถือ hooks ของตัวเอง`)
    : T(`${cli} asks to trust this folder`, `${cli} ขอให้เชื่อถือโฟลเดอร์นี้`),
  trustButton: (what) => what === "hooks" ? T("Trust the hooks", "เชื่อถือ hooks") : T("Trust this folder", "เชื่อถือโฟลเดอร์นี้"),
  trustKind: () => T("First start", "เริ่มครั้งแรก"),
  reviewHooks: () => T("Hooks can run outside the sandbox after you trust them. Open the terminal to review them before you choose.",
    "hooks รันนอก sandbox ได้หลังจากเชื่อถือ เปิดเทอร์มินัลเพื่อดูรายการก่อนเลือก"),
  answerAll: () => T("Answer every question first.", "ตอบให้ครบทุกข้อก่อน"),
};
export const requestWords = words;

/** The tagged line of a post: { tag: "request" | "answer" | "status" | "memory", value } or null. */
export function parseMarker(body) {
  const text = String(body || "").trimEnd();
  const line = text.slice(text.lastIndexOf("\n") + 1).trim();
  for (const [tag, prefix] of TAGS) {
    if (!line.startsWith(prefix)) continue;
    try {
      const value = JSON.parse(line.slice(prefix.length));
      if (value && value.v === 1 && ID.test(String(value.id || ""))) return { tag, value };
    } catch { /* not a request line */ }
    return null;
  }
  return null;
}

/** A post's text without its tagged line. */
export function stripMarker(body) {
  const text = String(body || "").trimEnd();
  return parseMarker(text) ? text.slice(0, Math.max(0, text.lastIndexOf("\n"))) : text;
}

const str = (v, n = 300) => String(v ?? "").slice(0, n);
/** Limits of src-tauri/src/prompts.rs, counted in characters as it does. */
const LABEL_MAX = 300, QUESTION_MAX = 1000;
/**
 * Text the backend already clipped to `n` characters plus "…", kept whole: a question and an
 * option label are also what an answer is matched by, so losing the "…" gets it refused.
 */
const clipped = (v, n = LABEL_MAX) => Array.from(String(v ?? "").slice(0, 2 * (n + 1))).slice(0, n + 1).join("");
/** A request spec from a post or a snapshot row, bounded (it comes from an agent). */
export function cleanSpec(raw = {}) {
  const kind = ["permission", "question", "choice", "text", "setup", "run"].includes(raw.kind) ? raw.kind : "text";
  const options = (Array.isArray(raw.options) ? raw.options : []).slice(0, 9)
    .map((o) => ({ id: str(o?.id, 16), label: str(o?.label), scope: str(o?.scope), description: str(o?.description), reason: o?.reason === true, trust: o?.trust === true }))
    .filter((o) => o.id && o.label);
  const questions = (Array.isArray(raw.questions) ? raw.questions : []).slice(0, 4).map((q) => {
    const out = {
      question: clipped(q?.question, QUESTION_MAX), header: str(q?.header, 40), multiSelect: q?.multiSelect === true,
      options: (Array.isArray(q?.options) ? q.options : []).slice(0, 6).map((o) => ({ label: clipped(o?.label), description: clipped(o?.description) })).filter((o) => o.label),
      other: q?.other !== false,
    };
    const rec = clipped(q?.recommended);
    if (rec && out.options.some((o) => o.label === rec)) out.recommended = rec;
    return out;
  }).filter((q) => q.question && q.options.length);
  const spec = { kind, title: clipped(raw.title) || words.kind[kind](), detail: str(raw.detail, 1500), options, questions, text: raw.text === true };
  const CLIS = ["Claude", "Codex", "Grok", "Agy", "OpenCode", "Pi"];
  if (kind === "choice" && ["folder", "hooks"].includes(raw.trust) && options.some((o) => o.trust)) {
    spec.trust = raw.trust;
    spec.cli = CLIS.includes(raw.cli) ? raw.cli : "";
    if (spec.cli) spec.title = words.trustTitle(spec.cli, spec.trust);
  }
  // `century-board ask`: the agent's own question(s), and the owner's message it answers.
  if (raw.ask === true && kind === "question") spec.ask = true;
  if (ID.test(String(raw.re || ""))) spec.re = String(raw.re);
  // One open question per thread: this card is a section of the open card `joins` (a post id).
  if (ID.test(String(raw.joins || ""))) spec.joins = String(raw.joins);
  // Suggested cards (suggested-cards.js): older versions of Century see only the choice "do not use".
  const cards = cleanCards(raw);
  if (cards.length) {
    spec.kind = "cards";
    spec.cards = cards;
  }
  // A computer an agent asks for (store/colab_ask.rs).
  const asked = raw.computer;
  if (kind === "choice" && MACHINES[asked?.machine]) {
    const n = (v) => (Number.isFinite(v) && v > 0 ? v : 0);
    spec.computer = { machine: asked.machine, minutes: n(asked.minutes), most: n(asked.most), units: n(asked.units), instead: str(asked.instead, 60) };
  }
  if (kind === "run") spec.run = cleanRun(raw.run);
  if (kind === "setup") {
    spec.proposal = raw.proposal && typeof raw.proposal === "object" ? raw.proposal : {};
    spec.before = raw.before && typeof raw.before === "object" ? raw.before : {};
    spec.spaceId = ID.test(String(raw.spaceId || "")) ? String(raw.spaceId) : "";
    spec.steps = Array.isArray(raw.steps) ? raw.steps.slice(0, 40) : [];
  }
  return spec;
}

const ASK_REPLY_RE = /^Answer to your question:(?:\n[^\n]*)*\n```century-answers\n\{[^\n]*\}\n```\s*$/;
const SETUP_REPLY_RE = /^(?:The owner (?:applied|rejected|tried to apply) your Space setup proposal[^\n]*|The Space setup proposal was closed\.)\n```century-setup\n\{[^\n]*\}\n```\s*$/;
const CARDS_REPLY_RE = /^The owner (?:chose from your suggested cards|added \d+ more of your suggested cards|did not use your suggested cards)[^\n]*(?:\n[^\n]*)*\n```century-cards\n\{[^\n]*\}\n```\s*$/;
const RUN_REPLY_RE = /^Your command request "[^\n]*(?:\n[^\n]*)*\n```century-run\n\{[^\n]*\}\n```\s*$/;
/** The answer an agent's inbox gets for `century-board ask`, `run-for-me` or `setup propose` (folded into the card). */
export const isAskReply = (m) => {
  if (!m || m.quoteOf || m.sessionId) return false;
  const body = String(m.body || "");
  return ASK_REPLY_RE.test(body) || SETUP_REPLY_RE.test(body) || CARDS_REPLY_RE.test(body) || RUN_REPLY_RE.test(body);
};

/**
 * Outcomes and answers in a thread, per request id: { status, label, by, device, at } from the
 * agent device's outcome post, and `sent` when this device already posted an answer.
 */
export function threadOutcomes(thread = []) {
  const out = new Map();
  for (const m of thread) {
    if (m.quoteOf) continue;
    const mark = parseMarker(m.body);
    if (!mark) continue;
    const id = mark.value.id;
    const row = out.get(id) || {};
    if (mark.tag === "status" && m.sessionId) {
      const v = mark.value;
      Object.assign(row, { status: str(v.status, 16), label: str(v.label), by: str(v.by, 120), device: str(v.device, 80), at: Number(v.at) || Number(m.createdAt) || 0 });
      row.added = mergeAdded(row.added, v.added);
    } else if (mark.tag === "answer" && !m.sessionId && m.author === "You") {
      row.sent = true;
    }
    // Suggested cards: a person's choice, from this device or another of yours.
    if (mark.tag === "answer" && !m.sessionId) {
      const v = mark.value;
      if (Array.isArray(v.added)) row.added = mergeAdded(row.added, v.added);
      if (Array.isArray(v.picks)) { row.picked = [...(row.picked || []), ...v.picks.map((p) => p?.i)]; row.sent = true; }
      if (!row.device) Object.assign(row, { device: str(v.device, 80), at: Number(m.createdAt) || 0 });
    }
    out.set(id, row);
  }
  return out;
}

/** A post the thread folds into its request card (an answer or an outcome). */
export const foldedPost = (m) => { const mark = parseMarker(m?.body); return Boolean(mark && mark.tag !== "request" && mark.tag !== "memory") || isAskReply(m); };

const IS_MAC = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent || "");
/**
 * The device an answer came from, as people see it elsewhere: "This Mac" / "This PC" for this
 * device (the board signs answers with the host name, e.g. KJCTs-MacBook-Air.local), else the
 * device's name without the ".local" suffix.
 */
export function deviceWords(s, device) {
  const raw = String(device || "").trim();
  if (!raw) return "";
  const bare = (name) => String(name || "").trim().replace(/\.local\.?$/i, "").toLowerCase();
  const space = (s?.spaceDetail?.devices || []).find((d) => d?.isThisDevice);
  const mine = [s?.data?.thisDevice, space?.deviceName].filter(Boolean).map(bare);
  if (mine.includes(bare(raw))) {
    const platform = space?.platform || s?.data?.thisPlatform || (IS_MAC ? "darwin" : "win32");
    return platform === "darwin" ? T("This Mac", "Mac เครื่องนี้") : platform === "win32" ? T("This PC", "PC เครื่องนี้") : T("This device", "เครื่องนี้");
  }
  return raw.replace(/\.local\.?$/i, "");
}

/** The request a card post shows, merged with this device's own record when it has one. */
export function requestFromPost(s, message, outcomes) {
  const mark = parseMarker(message?.body);
  if (!mark || mark.tag !== "request" || !message.sessionId) return null;
  const v = mark.value;
  const local = (s.data?.prompts || []).find((p) => p.id === v.id && !p.remote);
  const seen = outcomes?.get(v.id) || {};
  const base = {
    id: v.id, agent: str(v.agent, 120) || T("Agent", "เอเจนต์"), sessionId: message.sessionId, taskId: message.taskId, messageId: message.id,
    createdAt: message.createdAt, spec: cleanSpec(local?.spec || v), source: local?.source || "", remote: !local,
  };
  if (base.spec.kind === "run") Object.assign(base, runWhere(s.data, message.sessionId, local));
  if (base.spec.kind === "cards") return cardsRequest(s, base, local, seen);
  if (local) {
    return { ...base, status: local.status, label: local.answerLabel || "", by: local.answeredBy || "", device: deviceWords(s, local.answeredDevice), at: local.answeredAt || 0 };
  }
  return { ...base, status: seen.status || (seen.sent ? "sent" : "pending"), label: seen.label || "", by: seen.by || "", device: deviceWords(s, seen.device), at: seen.at || 0 };
}

/** Where a command would run, and how it is doing: this device, the project's folder, its terminal. */
function runWhere(data, sessionId, row) {
  const session = (data?.sessions || []).find((x) => x.id === sessionId);
  const project = (data?.workspaces || []).find((w) => w.id === (row?.workspaceId || session?.workspaceId));
  return { here: deviceWords({ data }, data?.thisDevice), root: session?.worktree || project?.path || "", terminal: row?.terminal || null };
}

/** A list of suggested cards with what was added so far, from this device's row and the thread. */
function cardsRequest(s, base, local, seen) {
  const added = mergeAdded(local?.answer?.added, seen.added);
  const status = added.length || local?.status === "answered" || seen.status === "answered" ? "answered" : seen.sent ? "sent" : "pending";
  const picked = (seen.picked || []).filter((i) => !added.some((a) => a.i === i));
  return { ...base, status: status === "answered" && picked.length && !added.length ? "sent" : status, added, picked,
    ...(local?.workspaceId ? { workspaceId: local.workspaceId } : {}),
    people: cardPeople(s.data, { ...base, workspaceId: local?.workspaceId }), boardTasks: new Set((s.data?.tasks || []).map((t) => t.id)),
    by: "You", device: deviceWords(s, local?.answeredDevice || seen.device), at: local?.answeredAt || seen.at || 0 };
}

/** Requests still waiting for an answer (this device's and other devices'), for Needs you. */
/**
 * Requests answered from this device whose answer the next snapshot has not settled yet: the
 * agent's "Needs you · answer" chip and the waiting line clear as soon as you submit.
 */
export const answeredHere = new Set();

export function openRequests(data) {
  return (data?.prompts || []).filter((p) => p.status === "pending" && !answeredHere.has(p.id)).map((p) => ({
    id: p.id, agent: p.agent || T("Agent", "เอเจนต์"), sessionId: p.sessionId, taskId: p.taskId || null, messageId: p.messageId || null,
    workspaceId: p.workspaceId, createdAt: Number(p.createdAt) || 0, spec: cleanSpec(p.spec), source: p.source || "", remote: Boolean(p.remote),
    status: "pending", runId: p.runId || "",
  })).map((r) => (r.spec.kind === "cards"
    ? { ...r, spec: { ...r.spec, title: cardsWords.title(r.agent, r.spec.cards.length) }, people: cardPeople(data, r) } : r.spec.kind === "run" ? { ...r, ...runWhere(data, r.sessionId, data.prompts.find((p) => p.id === r.id)) } : r));
}

/** Requests the agent does not stop for. */
export const goesOn = (r) => ["cards", "run"].includes(r?.spec?.kind);

/** Sessions with a request waiting for you (the conversation's status line). */
export function waitingAgents(data) {
  // Suggested cards and a command for you do not stop the agent: it goes on working.
  return new Map(openRequests(data).filter((r) => !goesOn(r)).map((r) => [r.sessionId, r]));
}

const optionLabel = (spec, o, source) => {
  // Claude permission and Codex approval options have fixed ids: say them in the app's language.
  if (spec.kind === "permission" && ["allow", "always", "deny"].includes(o.id)) {
    if (source === "codex" || o.label === "Approve" || o.label === "Decline") return o.id === "allow" ? words.option.approve() : words.option.decline();
    return words.option[o.id]();
  }
  if (spec.computer) return computerWords.option(spec.computer, o);
  return o.label;
};

const computerWords = {
  hours: (min) => T(min === 60 ? "1 hour" : `${min / 60} hours`, `${min / 60} ชั่วโมง`),
  option: (c, o) => o.id === "allow" ? T(`Allow for ${computerWords.hours(c.minutes)}`, `อนุญาต ${computerWords.hours(c.minutes)}`)
    : o.id === "use" ? T(`Use ${c.instead} instead`, `ให้ใช้ ${c.instead} แทน`) : T("Don't allow", "ไม่อนุญาต"),
  wants: (agent) => T(`${agent} wants a computer`, `${agent} ขอใช้คอมพิวเตอร์`),
  kind: () => T("Computer", "คอมพิวเตอร์"),
};

/** What a yes would start, and what it costs at most. */
function computerFacts(c, agent) {
  const row = (name, value) => `<dt>${esc(name)}</dt><dd>${esc(value)}</dd>`;
  return `<dl class="rq-facts">${row(T("Computer", "เครื่อง"), T(`Colab · ${MACHINES[c.machine]}, with a screen`, `Colab · ${MACHINES[c.machine]} มีหน้าจอ`))}` +
    row(T("Time", "เวลา"), T(`${computerWords.hours(c.minutes)}, then it stops by itself`, `${computerWords.hours(c.minutes)} แล้วปิดเอง`)) +
    row(T("Costs", "ค่าใช้จ่าย"), T(`At most ${c.most.toFixed(1)} units. You have ${Math.floor(c.units)}.`, `ไม่เกิน ${c.most.toFixed(1)} หน่วย คุณเหลือ ${Math.floor(c.units)} หน่วย`)) + "</dl>" +
    `<p class="rq-note">${esc(T(`Until the time is up, ${agent} may start this computer or a cheaper one again without asking.`, `ก่อนหมดเวลา ${agent} เปิดเครื่องนี้หรือเครื่องที่ถูกกว่าซ้ำได้โดยไม่ถามอีก`))}</p>`;
}

/** The backend's setup outcome label ("Applied for everyone"…), in the app's language. */
const setupOutcome = (label) => label === "Rejected" ? T("Rejected", "ไม่ใช้")
  : label === "Apply failed" ? T("Apply failed", "ใช้ไม่สำเร็จ")
  : label.startsWith("Apply failed: ") ? `${T("Apply failed", "ใช้ไม่สำเร็จ")}: ${label.slice("Apply failed: ".length)}`
  : T("Applied for everyone", "ใช้กับทุกคนแล้ว");

function outcomeLine(r) {
  const chosen = r.spec?.computer && r.spec.options.find((o) => o.label === r.label);
  const label = r.spec?.kind === "setup" ? setupOutcome(r.label) : r.spec?.kind === "run" ? runWords.outcome(r.label) : chosen ? computerWords.option(r.spec.computer, chosen) : r.label;
  const text = r.status === "answered" ? words.answered(label, r.by || "You", r.device || "", r.at)
    : r.status === "sent" ? words.sent(r.agent)
    : (words[r.status] || words.expired)();
  const glyph = r.status === "answered" || r.status === "replied" ? "check" : r.status === "sent" ? "clock" : "terminal";
  return `<p class="rq-outcome" data-outcome="${esc(r.status)}">${icon(glyph, 13)}<span>${esc(text)}</span></p>`;
}

/** The value of the "Other" row in a question's option list. */
export const OTHER = "__other__";
/** What the owner picked on an open question card so far, kept across repaints: id → {picks: {i: [labels]}, other: {i: text}}. */
export const askDrafts = new Map();

/** A question card's option rows (radio or checkbox, Claude-like): recommended tag, Other with a text field. */
function questionRows(r, q, i, compact) {
  const draft = askDrafts.get(r.id) || { picks: {}, other: {} };
  const picks = draft.picks[i] || [];
  const type = q.multiSelect ? "checkbox" : "radio";
  const head = `<legend class="rq-qhead">${q.header ? `<b class="rq-chip" translate="no">${esc(q.header)}</b>` : ""}<span class="rq-qtext" translate="no">${esc(q.question)}</span>` +
    `<small class="rq-hint">${esc(q.multiSelect ? words.pickMany() : words.pickOne())}</small></legend>`;
  const row = (value, label, extra) => {
    const on = picks.includes(value);
    return `<label class="rq-choice${on ? " is-on" : ""}${value === OTHER ? " is-other" : ""}"><input type="${type}" name="q${i}" value="${esc(value)}"${on ? " checked" : ""}>` +
      `<span class="rq-mark" aria-hidden="true"></span><span class="rq-choice-text"><span>${esc(label)}</span>${extra}</span></label>`;
  };
  const rows = q.options.map((o) => row(o.label, o.label,
    (o.description && !compact ? `<small>${esc(o.description)}</small>` : "") +
    (q.recommended === o.label ? `<em class="rq-rec">${esc(words.recommended())}</em>` : ""))).join("");
  const typed = draft.other[i] || "";
  const other = q.other ? row(OTHER, words.otherOption(), "") +
    `<input class="rq-other-text" name="q${i}-other" maxlength="2000" autocomplete="off" aria-label="${esc(words.otherOption() + ": " + q.question)}" placeholder="${esc(words.otherPlaceholder())}" value="${esc(typed)}">` : "";
  return `<fieldset class="rq-q" data-q="${i}" role="${q.multiSelect ? "group" : "radiogroup"}">${head}<div class="rq-choices">${rows}${other}</div></fieldset>`;
}

function optionsForm(r, { compact = false } = {}) {
  const { spec } = r;
  const attrs = `data-id="${esc(r.id)}" data-task="${esc(r.taskId || "")}" data-message="${esc(r.messageId || "")}" data-remote="${r.remote ? "1" : ""}"`;
  const field = (name, label, placeholder = "") => `<label class="rq-field"><span>${esc(label)}</span><input name="${name}" maxlength="2000" autocomplete="off" placeholder="${esc(placeholder)}"></label>`;
  if (spec.kind === "question" && spec.ask) {
    const sets = spec.questions.map((q, i) => questionRows(r, q, i, compact)).join("");
    const ready = Boolean(readAnswer(draftForm(r.id), null, spec));
    const recommended = spec.questions.every((q) => q.recommended)
      ? `<button type="button" class="rq-send" data-act="prompt-recommended">${icon("check", 13)}${esc(words.useRecommended())}</button>` : "";
    return `<form class="rq-form rq-ask" data-prompt-form data-ask="1" ${attrs}>${sets}<div class="rq-actions"><small class="rq-keys">${esc(words.keys())}</small>${recommended}` +
      `<button type="button" class="rq-send is-primary" data-act="prompt-send"${ready ? "" : " disabled"}>${icon("send", 13)}${esc(words.submit())}</button></div></form>`;
  }
  if (spec.kind === "question") {
    const single = spec.questions.length === 1 && !spec.questions[0].multiSelect;
    if (single) {
      const q = spec.questions[0];
      const buttons = q.options.map((o) => `<button type="button" class="rq-opt" data-act="prompt-answer" data-answer="${esc(o.label)}" title="${esc(o.description || o.label)}"><span>${esc(o.label)}</span>${o.description && !compact ? `<small>${esc(o.description)}</small>` : ""}</button>`).join("");
      return `<form class="rq-form" data-prompt-form ${attrs}><div class="rq-options">${buttons}</div>` +
        `<div class="rq-row">${field("text", words.other())}<button type="button" class="rq-send" data-act="prompt-send">${icon("send", 13)}${esc(words.send())}</button></div></form>`;
    }
    const sets = spec.questions.map((q, i) => `<fieldset class="rq-q"><legend translate="no">${q.header ? `<b>${esc(q.header)}</b> ` : ""}${esc(q.question)}</legend>` +
      q.options.map((o) => `<label class="rq-check"><input type="${q.multiSelect ? "checkbox" : "radio"}" name="q${i}" value="${esc(o.label)}"><span>${esc(o.label)}</span>${o.description ? `<small>${esc(o.description)}</small>` : ""}</label>`).join("") +
      `<label class="rq-field"><span>${esc(words.other())}</span><input name="q${i}-other" maxlength="2000" autocomplete="off"></label></fieldset>`).join("");
    return `<form class="rq-form" data-prompt-form ${attrs}>${sets}<div class="rq-row"><span></span><button type="button" class="rq-send is-primary" data-act="prompt-send">${icon("send", 13)}${esc(words.sendAnswer())}</button></div></form>`;
  }
  if (spec.kind === "text" || !spec.options.length) {
    return `<form class="rq-form" data-prompt-form ${attrs}><div class="rq-row">${field("text", words.typeHere())}` +
      `<button type="button" class="rq-send is-primary" data-act="prompt-send">${icon("send", 13)}${esc(words.send())}</button></div></form>`;
  }
  // A folder trust prompt: "Trust this folder" first and primary, the CLI's other choices after
  // it. Hooks are shell commands that run outside the sandbox once trusted (Thor, PR #63): keep
  // the CLI's own labels and order, mark nothing primary, and point to the terminal to review.
  const hooks = spec.trust === "hooks";
  const shown = spec.trust && !hooks ? [...spec.options.filter((o) => o.trust), ...spec.options.filter((o) => !o.trust)] : spec.options;
  const buttons = shown.map((o, i) => {
    const tone = o.id === "deny" ? " is-danger" : i === 0 && !hooks ? " is-primary" : "";
    if (o.trust && !hooks) return `<button type="button" class="rq-opt${tone}" data-act="prompt-answer" data-choice="${esc(o.id)}" title="${esc(o.label)}"><span>${esc(words.trustButton(spec.trust))}</span></button>`;
    const sub = o.scope ? `<small>${esc(words.scope())}: ${esc(o.scope)}</small>` : o.description && !compact ? `<small>${esc(o.description)}</small>` : "";
    return `<button type="button" class="rq-opt${tone}" data-act="prompt-answer" data-choice="${esc(o.id)}"><span>${esc(optionLabel(spec, o, r.source))}</span>${sub}</button>`;
  }).join("");
  const reason = spec.options.some((o) => o.reason) ? field("text", words.reason()) : "";
  const review = hooks ? `<p class="rq-hint">${esc(words.reviewHooks())}</p>` : "";
  return `<form class="rq-form" data-prompt-form ${attrs}>${review}<div class="rq-options">${buttons}</div>${reason}</form>`;
}

function listDelta(before = [], after = []) {
  const b = new Set(before), a = new Set(after);
  return { added: after.filter((x) => !b.has(x)), removed: before.filter((x) => !a.has(x)) };
}

function setupDiffHtml(spec, compact) {
  const p = spec.proposal || {}, before = spec.before || {};
  const blocks = [];
  if (p.brief !== undefined) {
    blocks.push(`<div class="se-prop"><h5>${esc(T("Pinned brief", "Brief ที่ปักหมุด"))}</h5><p class="se-prop-from">${esc(before.brief || T("(empty)", "(ว่าง)"))}</p><p class="se-prop-to">${esc(p.brief || T("(empty)", "(ว่าง)"))}</p></div>`);
  }
  if (p.requiredKeys) {
    const oldK = (before.requiredKeys || []).map((k) => k.key);
    const newK = p.requiredKeys.map((k) => k.key);
    const d = listDelta(oldK, newK);
    blocks.push(`<div class="se-prop"><h5>${esc(T("Required keys", "คีย์ที่ต้องใช้"))}</h5><p>${esc(T(`Add ${d.added.join(", ") || "—"} · remove ${d.removed.join(", ") || "—"}`, `เพิ่ม ${d.added.join(", ") || "—"} · เอาออก ${d.removed.join(", ") || "—"}`))}</p></div>`);
  }
  if (p.folders) {
    const d = listDelta(before.folders || [], p.folders);
    blocks.push(`<div class="se-prop"><h5>${esc(T("Starter folders", "โฟลเดอร์เริ่มต้น"))}</h5><p>${esc(T(`Add ${d.added.join(", ") || "—"} · remove ${d.removed.join(", ") || "—"}`, `เพิ่ม ${d.added.join(", ") || "—"} · เอาออก ${d.removed.join(", ") || "—"}`))}</p></div>`);
  }
  if (p.repos) {
    let added = [], removed = [];
    if (Array.isArray(p.repos)) {
      const oldNames = (before.repos || []).map((r) => r.name);
      const newNames = p.repos.map((r) => r.name);
      const d = listDelta(oldNames, newNames);
      added = d.added.map((n) => {
        const r = p.repos.find((x) => x.name === n);
        return r ? `${r.name} (${r.url})` : n;
      });
      removed = d.removed;
    } else {
      added = (p.repos.add || []).map((r) => `${r.name} (${r.url})`);
      removed = (p.repos.remove || []).map((r) => (typeof r === "string" ? r : r.name));
    }
    blocks.push(`<div class="se-prop"><h5>${esc(T("Repos", "Repos"))}</h5><p>${esc(T(`Add ${added.join(", ") || "—"} · remove ${removed.join(", ") || "—"}`, `เพิ่ม ${added.join(", ") || "—"} · เอาออก ${removed.join(", ") || "—"}`))}</p></div>`);
  }
  if (p.autoCheckpoint !== undefined) {
    blocks.push(`<div class="se-prop"><h5>${esc(T("Auto checkpoint", "บันทึกงานขึ้น git อัตโนมัติ"))}</h5><p>${esc(p.autoCheckpoint ? T("Turn on", "เปิด") : T("Turn off", "ปิด"))}</p></div>`);
  }
  if (p.channels) {
    const add = (p.channels.add || []).map((c) => "#" + (c.name || c)).join(", ");
    const rename = (p.channels.rename || []).map((c) => `#${c.from} → #${c.to}`).join(", ");
    const remove = (p.channels.remove || []).map((n) => "#" + n).join(", ");
    blocks.push(`<div class="se-prop"><h5>${esc(T("Channels", "ห้อง"))}</h5><p>${esc([add && T(`Add ${add}`, `เพิ่ม ${add}`), rename && T(`Rename ${rename}`, `เปลี่ยนชื่อ ${rename}`), remove && T(`Remove ${remove}`, `ลบ ${remove}`)].filter(Boolean).join(" · "))}</p></div>`);
  }
  for (const f of p.files || []) {
    const old = (before.files || []).find((x) => x.relPath === f.relPath)?.content || "";
    const lines = lineDiff(old, f.content || "").filter((l) => l.op !== " " || !compact).slice(0, compact ? 12 : 80);
    const rows = lines.map((l) => `<div class="se-dl" data-op="${esc(l.op)}"><b>${esc(l.op)}</b><span>${esc(l.text)}</span></div>`).join("");
    blocks.push(`<div class="se-prop"><h5 class="mono">${esc(f.relPath)}</h5><div class="se-diff" aria-label="${esc(f.relPath)}">${rows || `<p class="se-muted">${esc(T("No line changes.", "ไม่มีบรรทัดที่เปลี่ยน"))}</p>`}</div></div>`);
  }
  return blocks.join("") || `<p class="se-muted" translate="no">${esc(spec.detail || "")}</p>`;
}

function setupForm(r, { compact = false } = {}) {
  const attrs = `data-id="${esc(r.id)}" data-task="${esc(r.taskId || "")}" data-message="${esc(r.messageId || "")}" data-remote="${r.remote ? "1" : ""}" data-space="${esc(r.spec.spaceId || "")}"`;
  return `<div class="rq-form rq-setup" data-setup-form ${attrs}>${setupDiffHtml(r.spec, compact)}
    <div class="rq-actions"><button type="button" class="rq-send" data-act="setup-reject">${esc(T("Reject", "ไม่ใช้"))}</button>
    <button type="button" class="rq-send is-primary" data-act="setup-apply">${esc(T("Apply for everyone", "ใช้กับทุกคน"))}</button></div></div>`;
}

/** An ask card's title, or "" when it only repeats the start of its one question. */
function cardTitle({ ask, title, questions }) {
  const repeats = ask && questions.length === 1 && questions[0].question.startsWith(title.replace(/…$/, ""));
  return repeats ? "" : `<p class="rq-title">${esc(title)}</p>`;
}

/** The request card (in the thread, and in Needs you with `compact`). */
export function requestCard(r, { compact = false, provider = "", extra = "" } = {}) {
  if (r.spec.kind === "cards") return suggestedCards(r, { place: compact ? "needs" : "chat", provider });
  const pending = r.status === "pending";
  const run = r.spec.kind === "run";
  const computer = r.spec.computer, needs = run ? runWords.asks(r.agent) : computer ? computerWords.wants(r.agent) : words.needs(r.agent);
  const detail = computer ? (pending ? computerFacts(computer, r.agent) : "") : r.spec.detail ? `<pre class="rq-detail">${esc(r.spec.detail)}</pre>` : "";
  const head = `<header class="rq-head">${provider ? agentFace({ name: r.agent, provider }, "tiny") : icon("ask", 14)}<strong>${esc(needs)}</strong>` +
    `<span class="rq-kind">${esc(run ? runWords.kind(r) : computer ? computerWords.kind() : r.spec.trust ? words.trustKind() : words.kind[r.spec.kind]())}</span></header>`;
  if (run) return runCard(r, { head, outcome: pending ? "" : outcomeLine(r) });
  const body = r.spec.kind === "setup"
    ? (pending ? setupForm(r, { compact }) : outcomeLine(r))
    : pending ? optionsForm(r, { compact }) + (r.source === "codex" || r.source === "ask" || r.spec.ask || computer ? "" : `<p class="rq-note">${esc(words.stillTerminal())}</p>`) : outcomeLine(r);
  return `<section class="rq" data-request="${esc(r.id)}" data-state="${esc(r.status)}" aria-label="${esc(needs)}">` +
    head + (pending ? cardTitle(r.spec) : `<p class="rq-title">${esc(r.spec.title)}</p>`) + detail + body + extra + "</section>";
}

/** "Loki needs your answer" under the posts, instead of "thinking", with a jump to the card. */
export function waitingLine(members, waiting) {
  const who = members.filter((p) => waiting.has(p.id));
  if (!who.length) return "";
  const names = who.slice(0, 2).map((p) => p.name).join(T(" and ", " และ ")) + (who.length > 2 ? ` +${who.length - 2}` : "");
  const target = waiting.get(who[0].id);
  const jump = target?.messageId ? `<button type="button" class="text-button" data-act="jump-question" data-id="${esc(target.messageId)}">${esc(words.show())}</button>` : "";
  return `<div class="conv-typing is-waiting" role="status">${agentFace(who[0], "tiny")}<span>${esc(words.waitingLine(names))}</span>${jump}</div>`;
}

/** A form-like view of a card's saved picks (askDrafts), so a repaint knows whether Submit is ready. */
function draftForm(id) {
  const draft = askDrafts.get(id) || { picks: {}, other: {} };
  const index = (sel) => Number(/name="q(\d+)/.exec(sel)?.[1]);
  return {
    querySelector: (sel) => {
      if (sel.includes("-other")) return { value: draft.other[index(sel)] || "" };
      if (sel.includes(`[value="${OTHER}"]`)) return { checked: (draft.picks[index(sel)] || []).includes(OTHER) };
      return null;
    },
    querySelectorAll: (sel) => (draft.picks[index(sel)] || []).map((value) => ({ value })),
  };
}

/** The recommended answer to every question of an ask card, or null when one has none. */
export function recommendedAnswer(spec) {
  if (!spec.questions.length || !spec.questions.every((q) => q.recommended)) return null;
  const answers = {}, selected = {};
  for (const q of spec.questions) { answers[q.question] = q.recommended; selected[q.question] = [q.recommended]; }
  return { answers, selected };
}

/**
 * What an answer form holds: `{choice}`, `{text}` or `{answers}` for the request it belongs to;
 * an ask card also sends `selected` (picked labels) and `other` (typed text) per question.
 */
export function readAnswer(form, button, spec) {
  const out = {};
  const text = String(form.querySelector('input[name="text"]')?.value || "").trim();
  if (spec.kind === "question") {
    const answers = {}, selected = {}, others = {};
    spec.questions.forEach((q, i) => {
      if (button?.dataset.answer && spec.questions.length === 1) { answers[q.question] = button.dataset.answer; return; }
      const all = [...form.querySelectorAll(`input[name="q${i}"]:checked`)].map((x) => x.value);
      const picked = all.filter((v) => v !== OTHER);
      const otherOn = all.includes(OTHER) || Boolean(form.querySelector(`input[name="q${i}"][value="${OTHER}"]`)?.checked);
      const typed = String(form.querySelector(`input[name="q${i}-other"]`)?.value || "").trim() || (spec.questions.length === 1 && !spec.ask ? text : "");
      let value, free = "";
      if (spec.ask) {
        free = otherOn && q.other ? typed : "";
        const parts = q.multiSelect ? [...picked, ...(free ? [free] : [])] : free ? [free] : picked.slice(0, 1);
        if (otherOn && !free) return; // Other chosen but nothing typed yet.
        value = parts.join(", ");
        if (!q.multiSelect && free) picked.length = 0;
      } else {
        value = typed || picked.join(", ");
      }
      if (!value) return;
      answers[q.question] = value;
      if (spec.ask) { selected[q.question] = q.multiSelect ? picked : picked.slice(0, 1); if (free) others[q.question] = free; }
    });
    if (Object.keys(answers).length < spec.questions.length) return null;
    if (!spec.ask) return { answers };
    return Object.keys(others).length ? { answers, selected, other: others } : { answers, selected };
  }
  if (button?.dataset.choice) out.choice = button.dataset.choice;
  if (text) out.text = text;
  if (!out.choice && spec.kind !== "text" && spec.options.length) return null;
  return out;
}

/**
 * Clicks on request cards anywhere (thread, Needs you): answer this device's request
 * (`prompt.answer`) or another device's through its channel (`prompt.relay`).
 */
export function installRequests({ state, invoke, refresh, announce, paint = () => {} }) {
  const busy = new Set();
  const specOf = (form) => {
    const id = form.dataset.id;
    const local = (state.data?.prompts || []).find((p) => p.id === id);
    if (local) return cleanSpec(local.spec);
    const post = (state.thread || []).find((m) => m.id === form.dataset.message);
    const mark = parseMarker(post?.body);
    return mark?.tag === "request" ? cleanSpec(mark.value) : null;
  };
  const submit = async (form, button, preset = null) => {
    const spec = specOf(form);
    if (!spec) return;
    const answer = preset || readAnswer(form, button, spec);
    if (!answer) {
      announce(T("Choose an answer first.", "เลือกคำตอบก่อน"), true);
      return;
    }
    const id = form.dataset.id;
    if (busy.has(id)) return;
    busy.add(id);
    form.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    // Optimistic: the agent stops showing "Needs you · answer" now, not at the next sync.
    answeredHere.add(id);
    paint();
    try {
      if (form.dataset.remote) {
        await invoke("prompt.relay", { taskId: form.dataset.task, messageId: form.dataset.message, ...answer });
        announce(T("Answer sent to the agent's device.", "ส่งคำตอบไปที่อุปกรณ์ของเอเจนต์แล้ว"));
      } else {
        await invoke("prompt.answer", { id, ...answer });
        announce(T("Answer sent.", "ส่งคำตอบแล้ว"));
      }
      askDrafts.delete(id);
      await refresh();
    } catch (err) {
      answeredHere.delete(id);
      announce(String(err?.message || err), true);
      form.querySelectorAll("button").forEach((b) => { b.disabled = false; });
      await refresh().catch(() => {});
    } finally {
      busy.delete(id);
    }
  };
  document.addEventListener("click", (e) => {
    const setupBtn = e.target.closest?.('[data-act="setup-apply"], [data-act="setup-reject"]');
    const setupForm = setupBtn?.closest("[data-setup-form]");
    if (setupBtn && setupForm) {
      e.preventDefault();
      e.stopPropagation();
      const id = setupForm.dataset.id;
      if (busy.has(id)) return;
      busy.add(id);
      setupForm.querySelectorAll("button").forEach((x) => { x.disabled = true; });
      answeredHere.add(id);
      paint();
      const payload = setupForm.dataset.remote === "1"
        ? { taskId: setupForm.dataset.task, messageId: setupForm.dataset.message }
        : { id };
      const op = setupBtn.dataset.act === "setup-apply" ? "desktop.spaceSetupApply" : "desktop.spaceSetupReject";
      invoke(op, payload).then(async (res) => {
        if (res?.status === "failed") announce(T(`Stopped at ${res.report?.failed?.label || "a step"}: ${res.report?.failed?.error || ""}. Already applied: ${(res.report?.done || []).map((s) => s.label).join(", ") || T("nothing", "ไม่มี")}.`,
          `หยุดที่ ${res.report?.failed?.label || "ขั้นตอนหนึ่ง"}: ${res.report?.failed?.error || ""} สิ่งที่ทำไปแล้ว: ${(res.report?.done || []).map((s) => s.label).join(", ") || "ไม่มี"}`), true);
        else announce(setupBtn.dataset.act === "setup-apply" ? T("Applied for everyone.", "ใช้กับทุกคนแล้ว") : T("Rejected. Nothing changed.", "ไม่ใช้ ไม่มีการเปลี่ยน"));
        await refresh();
      }).catch((err) => {
        answeredHere.delete(id);
        announce(String(err?.message || err), true);
        setupForm.querySelectorAll("button").forEach((x) => { x.disabled = false; });
        refresh().catch(() => {});
      }).finally(() => busy.delete(id));
      return;
    }
    const b = e.target.closest?.('[data-act="prompt-answer"], [data-act="prompt-send"], [data-act="prompt-recommended"]');
    const form = b?.closest("form[data-prompt-form]");
    if (!b || !form) return;
    e.preventDefault();
    e.stopPropagation();
    if (b.dataset.act === "prompt-recommended") {
      const spec = specOf(form);
      const preset = spec && recommendedAnswer(spec);
      if (preset) submit(form, null, preset);
      return;
    }
    submit(form, b.dataset.act === "prompt-answer" ? b : null);
  }, true);
  // Ask cards: remember the picks (a repaint keeps them), typing in Other picks Other, Submit
  // is enabled once every question has an answer.
  const sync = (form) => {
    const id = form.dataset.id;
    const draft = { picks: {}, other: {} };
    form.querySelectorAll("fieldset.rq-q").forEach((set) => {
      const i = set.dataset.q;
      draft.picks[i] = [...set.querySelectorAll(`input[name="q${i}"]:checked`)].map((x) => x.value);
      draft.other[i] = String(set.querySelector(`input[name="q${i}-other"]`)?.value || "");
      set.querySelectorAll(".rq-choice").forEach((row) => row.classList.toggle("is-on", Boolean(row.querySelector("input")?.checked)));
    });
    askDrafts.set(id, draft);
    const spec = specOf(form);
    const send = form.querySelector('[data-act="prompt-send"]');
    if (spec && send) send.disabled = !readAnswer(form, null, spec);
  };
  const onEdit = (e) => {
    const form = e.target.closest?.('form[data-prompt-form][data-ask="1"]');
    if (!form) return;
    if (e.target.classList?.contains("rq-other-text") && e.type === "input") {
      const pick = form.querySelector(`input[name="${e.target.name.replace(/-other$/, "")}"][value="${OTHER}"]`);
      if (pick && !pick.checked && e.target.value.trim()) pick.checked = true;
    }
    sync(form);
  };
  document.addEventListener("change", onEdit, true);
  document.addEventListener("input", onEdit, true);
  document.addEventListener("keydown", (e) => {
    const form = e.target.closest?.('form[data-prompt-form][data-ask="1"]');
    if (!form || e.isComposing || e.target.tagName === "BUTTON") return;
    if (e.key === "Enter" && !e.shiftKey) {
      // Enter on an option picks it (a checkbox toggles) and submits once everything is answered.
      e.preventDefault();
      e.stopPropagation();
      if (e.target.type === "radio" && !e.target.checked) { e.target.checked = true; sync(form); }
      const send = form.querySelector('[data-act="prompt-send"]');
      if (send && !send.disabled) submit(form, null);
      else announce(words.answerAll(), true);
      return;
    }
    // Arrow keys move between the rows of a multi-choice question (radios move on their own).
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && e.target.type === "checkbox") {
      const rows = [...e.target.closest("fieldset").querySelectorAll('input[type="checkbox"]')];
      const next = rows[rows.indexOf(e.target) + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) { e.preventDefault(); next.focus(); }
    }
  }, true);
  document.addEventListener("submit", (e) => {
    const form = e.target.closest?.("form[data-prompt-form]");
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    submit(form, null);
  }, true);
}
