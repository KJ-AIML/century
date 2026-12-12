// Turn-taking in group channels (docs/team/2026-12-12-loki-turn-taking.md; backend
// src-tauri/src/store/turns.rs). KJ's real use: a post that named no one woke every agent in
// #general; two agents both did the work and both sent him a choice card.
//
// The backend annotates `task.thread` rows: `route` (who the post went to and why, written by
// the posting device), `turn` on a thread's first post (owner, lease, the chip's pick), `held`
// on another agent's reply during the owner's lease, and `turnMarker` on the small posts that
// record a later choice (hidden here; their effect shows on the post they are about).
//
// This module renders: the "Who should take this?" chip, "Owner: Loki" with a menu to change
// it, "Loki is handling this", the hop-limit notice, held replies folded under "Wings also
// replied", the channel's "Who answers" settings and the Space's optional routing assistant.
// Everything an agent wrote is untrusted: every string goes through esc().
import { esc, icon } from "./visuals.js";
import { chatTh } from "./chat-th.js";

const T = (en, th) => (chatTh() ? th : en);
const L = (s, en, th) => (s?.settings?.language === "th" ? th : en);

export const MODES = ["routed", "mentions", "open", "pipeline"];

export const turnWords = {
  who: () => T("Who should take this?", "ใครควรรับเรื่องนี้?"),
  everyone: () => T("Everyone", "ทุกคน"),
  owner: (name) => T(`Owner: ${name}`, `เจ้าของเธรด: ${name}`),
  changeOwner: () => T("Change the thread owner", "เปลี่ยนเจ้าของเธรด"),
  handling: (name) => T(`${name} is handling this`, `${name} กำลังดูเรื่องนี้`),
  alsoReplied: (name) => T(`${name} also replied`, `${name} ตอบด้วย`),
  picked: (names) => T(`Asked ${names}`, `ขอให้ ${names} รับเรื่องนี้`),
  pickedEveryone: () => T("Asked everyone", "ขอให้ทุกคนรับเรื่องนี้"),
  hops: (n) => T(`Stopped after ${n} agent handoffs in a row. Reply or @mention an agent to continue.`,
    `หยุดแล้วหลังเอเจนต์ส่งต่อกันเอง ${n} ครั้งติดกัน ตอบหรือ @mention เอเจนต์เพื่อไปต่อ`),
  nobody: () => T("No agent was woken: @mention one to ask it.", "ยังไม่ปลุกเอเจนต์ตัวไหน @mention เพื่อถาม"),
  routedTo: (name, why) => T(`Sent to ${name}${why ? " · " + why : ""}`, `ส่งให้ ${name}${why ? " · " + why : ""}`),
  why: {
    single: () => T("the only agent on call", "เอเจนต์เดียวที่พร้อมรับงาน"),
    rule: () => T("fits its role", "ตรงกับบทบาท"),
    ai: () => T("picked by the routing assistant", "ผู้ช่วยจัดเส้นทางเลือกให้"),
    pipeline: () => T("next in the pipeline", "ขั้นถัดไปของลำดับงาน"),
    owner: () => T("owns this thread", "เจ้าของเธรดนี้"),
  },
};

const agentName = (s, id) => (s?.data?.sessions || []).find((x) => x.id === id)?.name || T("an agent", "เอเจนต์");

/** The channel's agents (participants of the card that are named sessions). */
export function channelAgents(s, taskId) {
  const ids = new Set((s?.data?.participants || []).filter((p) => p.taskId === taskId).map((p) => p.sessionId));
  return (s?.data?.sessions || []).filter((x) => ids.has(x.id) && x.name);
}

/** A post that only records a later choice (a chip pick, a new owner): not shown as a post. */
export const isTurnMarker = (m) => Boolean(m && m.turnMarker);

/** Who a post is a turn for when its device routed it (deliveryTargets in views.js). */
export function routedTargets(s, message) {
  if (!message?.route || !Array.isArray(message.route.to)) return null;
  const picked = message.turn?.picked;
  const ids = message.route.to.length ? message.route.to : Array.isArray(picked) && picked.length ? picked
    : message.turn?.pickedEveryone ? channelAgents(s, message.taskId).map((a) => a.id) : [];
  return ids.map((id) => (s?.data?.sessions || []).find((x) => x.id === id)).filter(Boolean);
}

/** The chip under a person's unaddressed post nobody took yet. */
export function pickChip(s, t, message) {
  const turn = message?.turn;
  if (message?.route?.by !== "ask" || !turn || turn.owner || turn.picked || turn.pickedEveryone || message.sessionId) return "";
  const agents = channelAgents(s, t.id);
  if (!agents.length) return "";
  const b = (label, attrs) => `<button type="button" class="turn-chip-btn" data-act="turn-pick" data-id="${esc(message.id)}" data-task="${esc(t.id)}" ${attrs}>${esc(label)}</button>`;
  return `<div class="turn-chip" role="group" aria-label="${esc(turnWords.who())}"><span class="turn-chip-q">${esc(turnWords.who())}</span>` +
    agents.map((a) => b(a.name, `data-agent="${esc(a.id)}"`)).join("") + b(turnWords.everyone(), 'data-everyone="1"') + "</div>";
}

/** "Owner: Loki ▾" (a menu of the channel's agents) and "Loki is handling this" on a thread's first post. */
export function ownerLine(s, t, message, at = Date.now()) {
  const turn = message?.turn;
  if (!turn?.owner || message.sessionId) return "";
  const name = agentName(s, turn.owner);
  const others = channelAgents(s, t.id).filter((a) => a.id !== turn.owner);
  const menu = others.length
    ? `<details class="turn-owner-menu"><summary title="${esc(turnWords.changeOwner())}" aria-label="${esc(turnWords.owner(name) + " · " + turnWords.changeOwner())}">${esc(turnWords.owner(name))}${icon("down", 11)}</summary>` +
      `<div class="turn-owner-list" role="menu">${others.map((a) => `<button type="button" role="menuitem" data-act="turn-owner" data-id="${esc(message.id)}" data-task="${esc(t.id)}" data-agent="${esc(a.id)}">${esc(a.name)}</button>`).join("")}</div></details>`
    : `<span class="turn-owner">${esc(turnWords.owner(name))}</span>`;
  const handling = turn.handling && at < Number(turn.leaseUntil || 0)
    ? `<span class="turn-handling" role="status"><i aria-hidden="true"></i>${esc(turnWords.handling(name))}</span>` : "";
  return `<div class="turn-line">${menu}${handling}</div>`;
}

/** The hop-limit notice under an agent's post that Century did not hand on. */
export function hopNotice(message) {
  if (message?.route?.by !== "hops") return "";
  return `<p class="turn-notice" role="note">${icon("clock", 12)}<span>${esc(turnWords.hops(Number(message.route.limit) || Math.max(1, Number(message.route.hop || 1) - 1)))}</span></p>`;
}

/** A reply another agent posted while the owner held the thread: folded, not noise. */
export function heldWrap(html, message, name) {
  if (!message?.held) return html;
  return `<details class="turn-held" data-held="${esc(message.id)}"><summary>${icon("corner", 12)}<span>${esc(turnWords.alsoReplied(name || T("Another agent", "เอเจนต์อีกตัว")))}</span></summary>${html}</details>`;
}

/** What a remote agent's card says (role, persona, instructions) for the router on this device. */
export function agentCards(s) {
  const out = [];
  for (const d of s?.spaceDetail?.devices || []) {
    for (const a of d?.agents || []) {
      if (!a?.id || d.isThisDevice) continue;
      const card = { id: String(a.id) };
      for (const k of ["role", "persona", "instructions"]) if (a[k]) card[k] = String(a[k]).slice(0, 1600);
      if (card.role || card.persona || card.instructions) out.push(card);
    }
  }
  return out.slice(0, 40);
}

// ---------- settings ----------

const modeText = (s, mode) => ({
  routed: [L(s, "Routed", "ส่งให้คนที่เหมาะ"), L(s, "A post that names no one goes to one agent: the only one on call, or the one whose role fits. Otherwise you pick under the post.", "โพสต์ที่ไม่ได้ระบุชื่อไปหาเอเจนต์ตัวเดียว: ตัวเดียวที่พร้อม หรือตัวที่บทบาทตรง ถ้าไม่ชัดคุณเลือกใต้โพสต์")],
  mentions: [L(s, "Mentions only", "เฉพาะที่ @mention"), L(s, "Only @mentioned agents are woken.", "ปลุกเฉพาะเอเจนต์ที่ถูก @mention")],
  open: [L(s, "Open floor", "เปิดให้ทุกคน"), L(s, "Everyone gets it, as before. The first agent to reply owns the thread; other replies fold.", "ทุกตัวได้รับเหมือนเดิม ตัวแรกที่ตอบเป็นเจ้าของเธรด คำตอบอื่นจะถูกพับไว้")],
  pipeline: [L(s, "Pipeline", "ลำดับงาน"), L(s, "A post goes to the first agent; each one's result goes to the next.", "โพสต์ไปหาเอเจนต์ตัวแรก ผลลัพธ์ของแต่ละตัวส่งต่อให้ตัวถัดไป")],
}[mode]);

/** The "Who answers" part of Channel settings. `turns` is the channel's setting (relay or this device). */
export function turnsSection(s, ch, turns, agents, { shared = true } = {}) {
  const mode = MODES.includes(turns?.mode) ? turns.mode : "routed";
  const pipeline = Array.isArray(turns?.pipeline) ? turns.pipeline : [];
  const hops = Number(turns?.hops) || 6;
  const radio = (m) => {
    const [label, hint] = modeText(s, m);
    return `<label class="turn-mode${m === mode ? " is-on" : ""}"><input type="radio" name="mode" value="${m}"${m === mode ? " checked" : ""}>` +
      `<span><strong>${esc(label)}</strong><small>${esc(hint)}</small></span></label>`;
  };
  const step = (i) => `<label class="turn-step"><span>${esc(L(s, `Step ${i + 1}`, `ขั้นที่ ${i + 1}`))}</span><select name="step${i}">` +
    `<option value="">${esc(L(s, "None", "ไม่มี"))}</option>` +
    agents.map((a) => `<option value="${esc(a.id)}"${pipeline[i] === a.id ? " selected" : ""}>${esc(a.name)}</option>`).join("") + "</select></label>";
  const where = shared
    ? L(s, "For every device in the Space.", "ใช้กับทุกเครื่องใน Space")
    : L(s, "This device only: update the relay to share it with every device.", "เฉพาะเครื่องนี้ อัปเดต relay เพื่อใช้กับทุกเครื่อง");
  return `<form class="form-grid turn-settings" data-form="space-ch-turns" data-channel="${esc(ch.id)}">
    <fieldset class="turn-modes"><legend class="sr-only">${esc(L(s, "Who answers a post that names no one", "ใครตอบโพสต์ที่ไม่ได้ระบุชื่อ"))}</legend>${MODES.map(radio).join("")}</fieldset>
    <div class="turn-pipeline"${mode === "pipeline" ? "" : " hidden"}>${[0, 1, 2, 3].map(step).join("")}</div>
    <label class="field turn-hops"><span>${esc(L(s, "Agent handoffs in a row before Century stops them", "จำนวนครั้งที่เอเจนต์ส่งต่อกันเองก่อน Century หยุด"))}</span>
      <input name="hops" type="number" min="1" max="20" step="1" value="${hops}" /></label>
    <p class="form-hint">${esc(where)} ${esc(L(s, "An @mention always reaches the agents it names.", "@mention ถึงเอเจนต์ที่ระบุชื่อเสมอ"))}</p>
    <div class="modal-foot"><button type="submit" class="button primary">${esc(L(s, "Save who answers", "บันทึกการตั้งค่า"))}</button></div>
  </form>`;
}

/** The form's value as `{mode, pipeline, hops}` (throws a readable error). */
export function readTurns(s, data) {
  const mode = MODES.includes(data.mode) ? data.mode : "routed";
  const pipeline = [0, 1, 2, 3].map((i) => String(data["step" + i] || "")).filter(Boolean).filter((id, i, all) => all.indexOf(id) === i);
  const hops = Number(data.hops || 6);
  if (!Number.isInteger(hops) || hops < 1 || hops > 20) throw new Error(L(s, "Handoffs in a row: 1 to 20.", "จำนวนการส่งต่อ: 1 ถึง 20"));
  if (mode === "pipeline" && !pipeline.length) throw new Error(L(s, "Pick the first agent of the pipeline.", "เลือกเอเจนต์ตัวแรกของลำดับงาน"));
  return { mode, pipeline: mode === "pipeline" ? pipeline : [], hops };
}

/** Space settings: the optional AI routing assistant (off by default, this device only). */
export function routerSection(s, router, keys = []) {
  const on = router?.enabled === true;
  const opts = keys.map((k) => `<option value="${esc(k)}"${router?.secretKey === k ? " selected" : ""}>${esc(k)}</option>`).join("");
  return `<form class="form-grid turn-router" data-form="sa-turn-router">
    <label class="turn-router-toggle"><input type="checkbox" name="enabled"${on ? " checked" : ""}>
      <span><strong>${esc(L(s, "Routing assistant (optional)", "ผู้ช่วยจัดเส้นทาง (ไม่บังคับ)"))}</strong>
      <small>${esc(L(s, "When the rules cannot tell which agent fits an unaddressed post, ask a small model with this API key. It costs a little per post; off by default. Below the confidence you still pick.",
        "เมื่อกฎเลือกไม่ได้ว่าเอเจนต์ตัวไหนเหมาะกับโพสต์ที่ไม่ได้ระบุชื่อ ให้ถามโมเดลเล็กด้วย API key นี้ มีค่าใช้จ่ายเล็กน้อยต่อโพสต์ ปิดไว้เป็นค่าเริ่มต้น ถ้าความมั่นใจต่ำกว่าที่ตั้งไว้ คุณยังเลือกเอง"))}</small></span></label>
    <label class="field"><span>${esc(L(s, "API key (saved secret)", "API key (secret ที่บันทึกไว้)"))}</span><select name="secretKey"><option value="">${esc(L(s, "Choose a saved key", "เลือก key ที่บันทึกไว้"))}</option>${opts}</select></label>
    <label class="field"><span>${esc(L(s, "Model", "โมเดล"))}</span><input name="model" autocomplete="off" spellcheck="false" maxlength="80" placeholder="claude-haiku-5-5" value="${esc(router?.model || "")}" /></label>
    <label class="field"><span>${esc(L(s, "Confidence needed (0 to 1)", "ความมั่นใจขั้นต่ำ (0 ถึง 1)"))}</span><input name="threshold" type="number" min="0" max="1" step="0.05" value="${esc(String(router?.threshold ?? 0.7))}" /></label>
    <p class="form-hint">${esc(L(s, "This device only. The key never leaves it except in the call itself.", "เฉพาะเครื่องนี้ key ไม่ออกจากเครื่องนอกจากตอนเรียกใช้"))}</p>
    <div class="modal-foot"><button type="submit" class="button">${esc(L(s, "Save routing assistant", "บันทึกผู้ช่วยจัดเส้นทาง"))}</button></div>
  </form>`;
}

// ---------- actions ----------

export function installTurns({ state, invoke, refresh, announce }) {
  const run = async (control, fn) => {
    if (control?.disabled) return;
    if (control) control.disabled = true;
    try { await fn(); } catch (err) { announce(String(err?.message || err), true); }
    finally { if (control?.isConnected) control.disabled = false; }
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act="turn-pick"], [data-act="turn-owner"]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const taskId = b.dataset.task, messageId = b.dataset.id;
    run(b, async () => {
      if (b.dataset.act === "turn-pick") {
        const everyone = b.dataset.everyone === "1";
        await invoke("turn.assign", everyone ? { taskId, messageId, everyone: true } : { taskId, messageId, to: [b.dataset.agent] });
        announce(everyone ? turnWords.pickedEveryone() : turnWords.picked(agentName(state, b.dataset.agent)));
      } else {
        b.closest("details")?.removeAttribute("open");
        await invoke("turn.owner", { taskId, messageId, sessionId: b.dataset.agent });
        announce(turnWords.owner(agentName(state, b.dataset.agent)));
      }
      await refresh();
    });
  }, true);
  // The pipeline steps show only for Pipeline.
  document.addEventListener("change", (e) => {
    const form = e.target.closest?.('form[data-form="space-ch-turns"]');
    if (!form || e.target.name !== "mode") return;
    form.querySelector(".turn-pipeline")?.toggleAttribute("hidden", e.target.value !== "pipeline");
    form.querySelectorAll(".turn-mode").forEach((row) => row.classList.toggle("is-on", Boolean(row.querySelector("input")?.checked)));
  });
}
