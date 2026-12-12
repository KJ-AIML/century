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
import { avatar, esc, icon, time } from "./visuals.js";
import { chatTh } from "./chat-th.js";

const TAGS = [["request", "century-request:"], ["answer", "century-answer:"], ["status", "century-request-status:"]];
const ID = /^[A-Za-z0-9-]{1,64}$/;

const T = (en, th) => (chatTh() ? th : en);
const words = {
  needs: (agent) => T(`${agent} needs your answer`, `${agent} รอคำตอบจากคุณ`),
  kind: { permission: () => T("Permission", "ขออนุญาต"), question: () => T("Question", "คำถาม"), choice: () => T("Terminal menu", "เมนูในเทอร์มินัล"), text: () => T("Terminal is waiting", "เทอร์มินัลรอคำตอบ") },
  option: {
    allow: () => T("Allow once", "อนุญาตครั้งนี้"), always: () => T("Always allow", "อนุญาตเสมอ"), deny: () => T("Deny", "ปฏิเสธ"),
    approve: () => T("Approve", "อนุมัติ"), decline: () => T("Decline", "ไม่อนุมัติ"),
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
  sent: (agent) => T(`Sent · waiting for ${agent}'s device`, `ส่งแล้ว · รออุปกรณ์ของ ${agent}`),
  waitingLine: (names) => T(`${names} needs your answer`, `${names} รอคำตอบจากคุณ`),
  show: () => T("Show", "ดู"),
};
export const requestWords = words;

/** The tagged line of a post: { tag: "request" | "answer" | "status", value } or null. */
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
/** A request spec from a post or a snapshot row, bounded (it comes from an agent). */
export function cleanSpec(raw = {}) {
  const kind = ["permission", "question", "choice", "text"].includes(raw.kind) ? raw.kind : "text";
  const options = (Array.isArray(raw.options) ? raw.options : []).slice(0, 9)
    .map((o) => ({ id: str(o?.id, 16), label: str(o?.label), scope: str(o?.scope), description: str(o?.description), reason: o?.reason === true }))
    .filter((o) => o.id && o.label);
  const questions = (Array.isArray(raw.questions) ? raw.questions : []).slice(0, 4).map((q) => ({
    question: str(q?.question), header: str(q?.header, 40), multiSelect: q?.multiSelect === true,
    options: (Array.isArray(q?.options) ? q.options : []).slice(0, 6).map((o) => ({ label: str(o?.label), description: str(o?.description) })).filter((o) => o.label),
  })).filter((q) => q.question && q.options.length);
  return { kind, title: str(raw.title) || words.kind[kind](), detail: str(raw.detail, 1500), options, questions, text: raw.text === true };
}

/**
 * Outcomes and answers in a thread, per request id: { status, label, by, device, at } from the
 * agent device's outcome post, and `sent` when this device already posted an answer.
 */
export function threadOutcomes(thread = []) {
  const out = new Map();
  for (const m of thread) {
    const mark = parseMarker(m.body);
    if (!mark) continue;
    const id = mark.value.id;
    const row = out.get(id) || {};
    if (mark.tag === "status" && m.sessionId) {
      const v = mark.value;
      Object.assign(row, { status: str(v.status, 16), label: str(v.label), by: str(v.by, 120), device: str(v.device, 80), at: Number(v.at) || Number(m.createdAt) || 0 });
    } else if (mark.tag === "answer" && !m.sessionId && m.author === "You") {
      row.sent = true;
    }
    out.set(id, row);
  }
  return out;
}

/** A post the thread folds into its request card (an answer or an outcome). */
export const foldedPost = (m) => { const mark = parseMarker(m?.body); return Boolean(mark && mark.tag !== "request"); };

/** The request a card post shows, merged with this device's own record when it has one. */
export function requestFromPost(s, message, outcomes) {
  const mark = parseMarker(message?.body);
  if (!mark || mark.tag !== "request" || !message.sessionId) return null;
  const v = mark.value;
  const local = (s.data?.prompts || []).find((p) => p.id === v.id && !p.remote);
  const seen = outcomes?.get(v.id) || {};
  const base = {
    id: v.id, agent: str(v.agent, 120) || "Agent", sessionId: message.sessionId, taskId: message.taskId, messageId: message.id,
    createdAt: message.createdAt, spec: cleanSpec(local?.spec || v), source: local?.source || "", remote: !local,
  };
  if (local) {
    return { ...base, status: local.status, label: local.answerLabel || "", by: local.answeredBy || "", device: local.answeredDevice || "", at: local.answeredAt || 0 };
  }
  return { ...base, status: seen.status || (seen.sent ? "sent" : "pending"), label: seen.label || "", by: seen.by || "", device: seen.device || "", at: seen.at || 0 };
}

/** Requests still waiting for an answer (this device's and other devices'), for Needs you. */
export function openRequests(data) {
  return (data?.prompts || []).filter((p) => p.status === "pending").map((p) => ({
    id: p.id, agent: p.agent || "Agent", sessionId: p.sessionId, taskId: p.taskId || null, messageId: p.messageId || null,
    workspaceId: p.workspaceId, createdAt: Number(p.createdAt) || 0, spec: cleanSpec(p.spec), source: p.source || "", remote: Boolean(p.remote),
    status: "pending", runId: p.runId || "",
  }));
}

/** Sessions with a request waiting for you (the conversation's status line). */
export function waitingAgents(data) {
  return new Map(openRequests(data).map((r) => [r.sessionId, r]));
}

const optionLabel = (spec, o, source) => {
  // Claude permission and Codex approval options have fixed ids: say them in the app's language.
  if (spec.kind === "permission" && ["allow", "always", "deny"].includes(o.id)) {
    if (source === "codex" || o.label === "Approve" || o.label === "Decline") return o.id === "allow" ? words.option.approve() : words.option.decline();
    return words.option[o.id]();
  }
  return o.label;
};

function outcomeLine(r) {
  const text = r.status === "answered" ? words.answered(r.label, r.by || "You", r.device || "", r.at)
    : r.status === "sent" ? words.sent(r.agent)
    : (words[r.status] || words.expired)();
  const glyph = r.status === "answered" ? "check" : r.status === "sent" ? "clock" : "terminal";
  return `<p class="rq-outcome" data-outcome="${esc(r.status)}">${icon(glyph, 13)}<span>${esc(text)}</span></p>`;
}

function optionsForm(r, { compact = false } = {}) {
  const { spec } = r;
  const attrs = `data-id="${esc(r.id)}" data-task="${esc(r.taskId || "")}" data-message="${esc(r.messageId || "")}" data-remote="${r.remote ? "1" : ""}"`;
  const field = (name, label, placeholder = "") => `<label class="rq-field"><span>${esc(label)}</span><input name="${name}" maxlength="2000" autocomplete="off" placeholder="${esc(placeholder)}"></label>`;
  if (spec.kind === "question") {
    const single = spec.questions.length === 1 && !spec.questions[0].multiSelect;
    if (single) {
      const q = spec.questions[0];
      const buttons = q.options.map((o) => `<button type="button" class="rq-opt" data-act="prompt-answer" data-answer="${esc(o.label)}" title="${esc(o.description || o.label)}"><span>${esc(o.label)}</span>${o.description && !compact ? `<small>${esc(o.description)}</small>` : ""}</button>`).join("");
      return `<form class="rq-form" data-prompt-form ${attrs}><div class="rq-options">${buttons}</div>` +
        `<div class="rq-row">${field("text", words.other())}<button type="button" class="rq-send" data-act="prompt-send">${icon("send", 13)}${esc(words.send())}</button></div></form>`;
    }
    const sets = spec.questions.map((q, i) => `<fieldset class="rq-q"><legend>${q.header ? `<b>${esc(q.header)}</b> ` : ""}${esc(q.question)}</legend>` +
      q.options.map((o) => `<label class="rq-check"><input type="${q.multiSelect ? "checkbox" : "radio"}" name="q${i}" value="${esc(o.label)}"><span>${esc(o.label)}</span>${o.description ? `<small>${esc(o.description)}</small>` : ""}</label>`).join("") +
      `<label class="rq-field"><span>${esc(words.other())}</span><input name="q${i}-other" maxlength="2000" autocomplete="off"></label></fieldset>`).join("");
    return `<form class="rq-form" data-prompt-form ${attrs}>${sets}<div class="rq-row"><span></span><button type="button" class="rq-send is-primary" data-act="prompt-send">${icon("send", 13)}${esc(words.sendAnswer())}</button></div></form>`;
  }
  if (spec.kind === "text" || !spec.options.length) {
    return `<form class="rq-form" data-prompt-form ${attrs}><div class="rq-row">${field("text", words.typeHere())}` +
      `<button type="button" class="rq-send is-primary" data-act="prompt-send">${icon("send", 13)}${esc(words.send())}</button></div></form>`;
  }
  const buttons = spec.options.map((o, i) => {
    const tone = o.id === "deny" ? " is-danger" : i === 0 ? " is-primary" : "";
    const sub = o.scope ? `<small>${esc(words.scope())}: ${esc(o.scope)}</small>` : o.description && !compact ? `<small>${esc(o.description)}</small>` : "";
    return `<button type="button" class="rq-opt${tone}" data-act="prompt-answer" data-choice="${esc(o.id)}"><span>${esc(optionLabel(spec, o, r.source))}</span>${sub}</button>`;
  }).join("");
  const reason = spec.options.some((o) => o.reason) ? field("text", words.reason()) : "";
  return `<form class="rq-form" data-prompt-form ${attrs}><div class="rq-options">${buttons}</div>${reason}</form>`;
}

/** The request card (in the thread, and in Needs you with `compact`). */
export function requestCard(r, { compact = false, provider = "" } = {}) {
  const pending = r.status === "pending";
  const detail = r.spec.detail ? `<pre class="rq-detail">${esc(r.spec.detail)}</pre>` : "";
  const head = `<header class="rq-head">${provider ? avatar(provider, "tiny") : icon("ask", 14)}<strong>${esc(words.needs(r.agent))}</strong>` +
    `<span class="rq-kind">${esc(words.kind[r.spec.kind]())}</span></header>`;
  const body = pending ? optionsForm(r, { compact }) + (r.source === "codex" ? "" : `<p class="rq-note">${esc(words.stillTerminal())}</p>`) : outcomeLine(r);
  return `<section class="rq" data-request="${esc(r.id)}" data-state="${esc(r.status)}" aria-label="${esc(words.needs(r.agent))}">` +
    head + `<p class="rq-title">${esc(r.spec.title)}</p>` + detail + body + "</section>";
}

/** "Loki needs your answer" under the posts, instead of "thinking", with a jump to the card. */
export function waitingLine(members, waiting) {
  const who = members.filter((p) => waiting.has(p.id));
  if (!who.length) return "";
  const names = who.slice(0, 2).map((p) => p.name).join(T(" and ", " และ ")) + (who.length > 2 ? ` +${who.length - 2}` : "");
  const target = waiting.get(who[0].id);
  const jump = target?.messageId ? `<button type="button" class="text-button" data-act="jump-question" data-id="${esc(target.messageId)}">${esc(words.show())}</button>` : "";
  return `<div class="conv-typing is-waiting" role="status">${avatar(who[0].provider, "tiny")}<span>${esc(words.waitingLine(names))}</span>${jump}</div>`;
}

/** What an answer form holds: `{choice}`, `{text}` or `{answers}` for the request it belongs to. */
export function readAnswer(form, button, spec) {
  const out = {};
  const text = String(form.querySelector('input[name="text"]')?.value || "").trim();
  if (spec.kind === "question") {
    const answers = {};
    spec.questions.forEach((q, i) => {
      if (button?.dataset.answer && spec.questions.length === 1) { answers[q.question] = button.dataset.answer; return; }
      const picked = [...form.querySelectorAll(`input[name="q${i}"]:checked`)].map((x) => x.value);
      const other = String(form.querySelector(`input[name="q${i}-other"]`)?.value || "").trim() || (spec.questions.length === 1 ? text : "");
      const value = other || picked.join(", ");
      if (value) answers[q.question] = value;
    });
    if (Object.keys(answers).length < spec.questions.length) return null;
    return { answers };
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
export function installRequests({ state, invoke, refresh, announce }) {
  const busy = new Set();
  const specOf = (form) => {
    const id = form.dataset.id;
    const local = (state.data?.prompts || []).find((p) => p.id === id);
    if (local) return cleanSpec(local.spec);
    const post = (state.thread || []).find((m) => m.id === form.dataset.message);
    const mark = parseMarker(post?.body);
    return mark?.tag === "request" ? cleanSpec(mark.value) : null;
  };
  const submit = async (form, button) => {
    const spec = specOf(form);
    if (!spec) return;
    const answer = readAnswer(form, button, spec);
    if (!answer) {
      announce(T("Choose an answer first.", "เลือกคำตอบก่อน"), true);
      return;
    }
    const id = form.dataset.id;
    if (busy.has(id)) return;
    busy.add(id);
    form.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    try {
      if (form.dataset.remote) {
        await invoke("prompt.relay", { taskId: form.dataset.task, messageId: form.dataset.message, ...answer });
        announce(T("Answer sent to the agent's device.", "ส่งคำตอบไปที่อุปกรณ์ของเอเจนต์แล้ว"));
      } else {
        await invoke("prompt.answer", { id, ...answer });
        announce(T("Answer sent.", "ส่งคำตอบแล้ว"));
      }
      await refresh();
    } catch (err) {
      announce(String(err?.message || err), true);
      form.querySelectorAll("button").forEach((b) => { b.disabled = false; });
      await refresh().catch(() => {});
    } finally {
      busy.delete(id);
    }
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act="prompt-answer"], [data-act="prompt-send"]');
    const form = b?.closest("form[data-prompt-form]");
    if (!b || !form) return;
    e.preventDefault();
    e.stopPropagation();
    submit(form, b.dataset.act === "prompt-answer" ? b : null);
  }, true);
  document.addEventListener("submit", (e) => {
    const form = e.target.closest?.("form[data-prompt-form]");
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    submit(form, null);
  }, true);
}
