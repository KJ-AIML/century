// Quick replies for plain-text option lists (KJ's real use, docs/team/2026-12-11-loki-terminal-prompts.md, "Agents ask").
//
// Agents should ask with `century-board ask` (a request card), but some still write the choices
// as text: "A. Language: (1) English (2) Thai (3) both … My picks are A3, B3, C1. Reply with e.g.
// 'A3 B3 C1'". When an agent's post has such a list *and* explicitly asks the owner to pick, chips
// appear under it; Send posts the chosen codes ("A3 B3 C1") as a message addressed to that agent.
//
// The parser is conservative: lettered groups (A., B), …) with numbered options inline or on the
// following lines, or one numbered list, 2–9 options each, numbered from 1, and a "pick / choose /
// reply with / เลือก" ask in the same post. Anything else shows nothing. Agent text is untrusted:
// labels are bounded and everything goes through esc().
import { esc, icon } from "./visuals.js";
import { chatTh } from "./chat-th.js";

const T = (en, th) => (chatTh() ? th : en);
const words = {
  label: () => T("Quick reply", "ตอบด่วน"),
  suggested: () => T("Suggested", "แนะนำ"),
  send: (code) => T(`Send ${code}`, `ส่ง ${code}`),
  sendEmpty: () => T("Send", "ส่ง"),
  useSuggested: (code) => T(`Use ${code}`, `ใช้ ${code}`),
  sent: (code, agent) => T(`Sent ${code} to ${agent}.`, `ส่ง ${code} ถึง ${agent} แล้ว`),
  pickAll: () => T("Pick one option in each group first.", "เลือกให้ครบทุกกลุ่มก่อน"),
};

const ASK = /\b(?:pick|choose|select|reply with|answer with|let me know which|tell me which|which (?:one|option)s?)\b|เลือก|ตอบกลับ(?:ด้วย)?/i;
const LABEL_MAX = 120;
const clip = (text) => {
  const clean = String(text || "").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim().replace(/[,;]$/, "");
  return clean.length > LABEL_MAX ? clean.slice(0, LABEL_MAX - 1) + "…" : clean;
};

/** `(1) English (2) Thai (3) both` → options, or null when it is not a clean 1..n list. */
function inlineOptions(text) {
  const parts = [...String(text).matchAll(/\((\d)\)\s*([^()]+?)(?=\s*\(\d\)|$)/g)];
  if (parts.length < 2) return null;
  const options = parts.map((m) => ({ n: m[1], label: clip(m[2]) }));
  return sequential(options) ? options : null;
}

const sequential = (options) => options.length >= 2 && options.length <= 9 && options.every((o, i) => o.n === String(i + 1) && o.label);
const OPTION_LINE = /^\s*(?:[-*•]\s*)?(?:\((\d)\)|(\d)[.)])\s+(.+)$/;
const GROUP_LINE = /^\s*(?:[-*•]\s*)?(?:\*\*)?([A-H])[.)](?:\*\*)?\s+(.+)$/;

/**
 * The option list in an agent's post: `{ groups: [{ code, header, options: [{n, label}] }],
 * suggested: {code: n} }` (code "" for a single numbered list), or null.
 */
export function parseOptionList(body) {
  const text = String(body || "");
  if (text.length > 6000 || !ASK.test(text)) return null;
  const lines = text.split(/\r?\n/);
  const groups = [];
  for (let i = 0; i < lines.length; i++) {
    const g = GROUP_LINE.exec(lines[i]);
    if (!g) continue;
    const code = g[1].toUpperCase();
    let rest = g[2].trim();
    let options = inlineOptions(rest);
    let header;
    if (options) {
      header = rest.slice(0, rest.indexOf("(1)"));
    } else {
      header = rest;
      options = [];
      for (let j = i + 1; j < lines.length; j++) {
        const o = OPTION_LINE.exec(lines[j]);
        if (!o) { if (!lines[j].trim() && !options.length) continue; break; }
        options.push({ n: o[1] || o[2], label: clip(o[3]) });
        i = j;
      }
      if (!sequential(options)) return null;
    }
    groups.push({ code, header: clip(header.replace(/[:\-–—]\s*$/, "")), options });
  }
  if (groups.length) {
    // Letters in order from A, no gaps.
    if (groups.length > 8 || !groups.every((g, i) => g.code === "ABCDEFGH"[i])) return null;
  } else {
    // One numbered list (consecutive lines from "1.").
    let options = [];
    for (const line of lines) {
      const o = OPTION_LINE.exec(line);
      if (o) { options.push({ n: o[1] || o[2], label: clip(o[3]) }); continue; }
      if (options.length) break;
    }
    if (!sequential(options)) {
      const inline = lines.map(inlineOptions).find(Boolean);
      if (!inline) return null;
      options = inline;
    }
    groups.push({ code: "", header: "", options });
  }
  return { groups, suggested: suggestedPicks(text, groups) };
}

/** "My picks are A3, B3, C1" / "I'd go with 2" → {A: "3", …}; only codes that exist. */
function suggestedPicks(text, groups) {
  const out = {};
  const intro = /(?:my picks?(?: (?:are|is|would be))?|i(?:'d| would)? (?:pick|choose|go with|suggest|recommend)|recommend(?:ed|ation)?s?|suggest(?:ed|ion)?s?|แนะนำ|ผมเลือก|ฉันเลือก)\s*:?\s*([^\n.]*)/gi;
  for (const m of text.matchAll(intro)) {
    const tail = m[1];
    if (groups[0].code) {
      for (const c of tail.matchAll(/\b([A-H])(\d)\b/g)) {
        const g = groups.find((x) => x.code === c[1]);
        if (g?.options.some((o) => o.n === c[2]) && !out[c[1]]) out[c[1]] = c[2];
      }
    } else {
      const n = /(?:option\s*|#|\()?(\d)\b/i.exec(tail)?.[1];
      if (n && groups[0].options.some((o) => o.n === n) && !out[""]) out[""] = n;
    }
  }
  return out;
}

/** "A3 B3 C1" (or "2") from picks, or "" until every group has one. */
export function replyCode(parsed, picks) {
  if (!parsed.groups.every((g) => picks[g.code])) return "";
  return parsed.groups.map((g) => g.code + picks[g.code]).join(" ");
}

/** Picks made so far per message id (kept across repaints). */
export const chipDrafts = new Map();

/**
 * Whether a post gets chips: an agent's post (not a request card) with a recognised list that
 * the owner has not answered yet (no later post by a person in the conversation).
 */
export function chipsFor(thread, message) {
  if (!message?.sessionId || message.deleted) return null;
  const parsed = parseOptionList(message.body);
  if (!parsed) return null;
  const after = (thread || []).filter((m) => Number(m.seq) > Number(message.seq));
  if (after.some((m) => !m.sessionId && !m.quoteOf)) return null;
  return parsed;
}

/** The chips under the post: one row per group, a suggestion, Send. */
export function chipsHtml(message, parsed, agentName = "") {
  const own = chipDrafts.get(message.id) || {};
  const rows = parsed.groups.map((g) => {
    const chips = g.options.map((o) => {
      const on = own[g.code] === o.n;
      const tag = parsed.suggested[g.code] === o.n ? `<em class="oc-rec">${esc(words.suggested())}</em>` : "";
      return `<button type="button" class="oc-chip${on ? " is-on" : ""}" role="radio" aria-checked="${on}" data-act="oc-pick" data-group="${esc(g.code)}" data-n="${esc(o.n)}"><b>${esc(g.code + o.n)}</b><span>${esc(o.label)}</span>${tag}</button>`;
    }).join("");
    const head = g.code ? `<span class="oc-head"><b>${esc(g.code)}</b>${g.header ? " " + esc(g.header) : ""}</span>` : "";
    return `<div class="oc-group" role="radiogroup" aria-label="${esc(g.code ? g.code + " " + g.header : words.label())}">${head}<div class="oc-chips">${chips}</div></div>`;
  }).join("");
  const chosen = replyCode(parsed, own);
  const suggested = replyCode(parsed, parsed.suggested);
  const useSuggested = suggested && suggested !== chosen ? `<button type="button" class="oc-send" data-act="oc-suggested" data-code="${esc(suggested)}">${icon("check", 12)}${esc(words.useSuggested(suggested))}</button>` : "";
  return `<div class="oc" data-option-chips data-message="${esc(message.id)}" data-task="${esc(message.taskId || "")}" data-agent="${esc(message.sessionId)}" data-agent-name="${esc(agentName)}" data-kind="${esc(message.kind || "")}" aria-label="${esc(words.label())}">` +
    `<span class="oc-label">${esc(words.label())}</span>${rows}<div class="oc-actions">${useSuggested}` +
    `<button type="button" class="oc-send is-primary" data-act="oc-send"${chosen ? "" : " disabled"}>${icon("send", 12)}${esc(chosen ? words.send(chosen) : words.sendEmpty())}</button></div></div>`;
}

/** The post a chosen code goes out as: a reply to the agent's question, else a question to it. */
export function chipReply(box, code) {
  const { task, agent, message, kind } = box.dataset;
  return kind === "question" ? { taskId: task, body: code, replyTo: message } : { taskId: task, kind: "question", body: code, recipientId: agent };
}

export function installOptionChips({ state, invoke, refresh, announce }) {
  const busy = new Set();
  const parsedOf = (box) => {
    const m = (state.thread || []).find((x) => x.id === box.dataset.message);
    return m ? parseOptionList(m.body) : null;
  };
  const send = async (box, code) => {
    if (!code || busy.has(box.dataset.message)) return;
    busy.add(box.dataset.message);
    box.querySelectorAll("button").forEach((b) => { b.disabled = true; });
    try {
      await invoke("message.post", chipReply(box, code));
      chipDrafts.delete(box.dataset.message);
      announce(words.sent(code, box.dataset.agentName || T("the agent", "เอเจนต์")));
      await refresh();
    } catch (err) {
      announce(String(err?.message || err), true);
      box.querySelectorAll("button").forEach((b) => { b.disabled = false; });
    } finally {
      busy.delete(box.dataset.message);
    }
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act="oc-pick"], [data-act="oc-send"], [data-act="oc-suggested"]');
    const box = b?.closest("[data-option-chips]");
    if (!b || !box) return;
    e.preventDefault();
    e.stopPropagation();
    const parsed = parsedOf(box);
    if (!parsed) return;
    if (b.dataset.act === "oc-suggested") return send(box, b.dataset.code);
    const picks = { ...(chipDrafts.get(box.dataset.message) || {}) };
    if (b.dataset.act === "oc-send") {
      const code = replyCode(parsed, picks);
      return code ? send(box, code) : announce(words.pickAll(), true);
    }
    picks[b.dataset.group] = picks[b.dataset.group] === b.dataset.n ? undefined : b.dataset.n;
    if (!picks[b.dataset.group]) delete picks[b.dataset.group];
    chipDrafts.set(box.dataset.message, picks);
    box.querySelectorAll(`[data-act="oc-pick"][data-group="${CSS.escape(b.dataset.group)}"]`).forEach((chip) => {
      const on = picks[b.dataset.group] === chip.dataset.n;
      chip.classList.toggle("is-on", on);
      chip.setAttribute("aria-checked", String(on));
    });
    const code = replyCode(parsed, picks);
    const sendButton = box.querySelector('[data-act="oc-send"]');
    if (sendButton) {
      sendButton.disabled = !code;
      sendButton.lastChild.textContent = code ? words.send(code) : words.sendEmpty();
    }
  }, true);
  // Arrow keys move along a group's chips.
  document.addEventListener("keydown", (e) => {
    const chip = e.target.closest?.('[data-act="oc-pick"]');
    if (!chip || !["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key)) return;
    const chips = [...chip.closest(".oc-chips").querySelectorAll('[data-act="oc-pick"]')];
    const next = chips[chips.indexOf(chip) + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1)];
    if (next) { e.preventDefault(); next.focus(); }
  });
}
