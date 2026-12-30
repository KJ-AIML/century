// Context care (src-tauri/src/context_care.rs): the read-only context meter on an agent
// ("context 78%", warning color from 80%; Claude Code and Codex compact themselves, Century only
// shows it), its Needs you item when it stopped because its context is full, and the owner's
// [Restart with summary]. Words in English and Thai; values through esc().
import { esc, icon } from "./visuals.js";
import { chatTh } from "./chat-th.js";

export const WARN_AT = 80;
const T = (en, th, isTh = chatTh()) => (isTh ? th : en);

/** The session's reading and care state, or null when Century knows nothing about its context. */
export function contextOf(session) {
  const c = session?.context;
  if (!c || session.roomPeer) return null;
  const pct = c.pct === null || c.pct === undefined || !Number.isFinite(Number(c.pct)) ? null : Math.round(Number(c.pct));
  const state = String(c.state || "");
  if (pct === null && !state) return null;
  const level = state === "full" ? "full" : pct !== null && pct >= WARN_AT ? "warn" : "ok";
  return { pct, state, level, source: String(c.source || ""), reason: String(c.reason || ""), restarts: Number(c.restarts) || 0 };
}

/** "context 78%" (or "context full"), in words. */
export function contextWords(session, th = chatTh()) {
  const c = contextOf(session);
  if (!c) return "";
  if (c.state === "full") return T("context full", "บริบทเต็ม", th);
  return c.pct === null ? "" : T(`context ${c.pct}%`, `บริบท ${c.pct}%`, th);
}

const SOURCE = { statusline: ["Claude Code status line", "status line ของ Claude Code"], codex: ["Codex token usage", "จำนวน token ของ Codex"], screen: ["the terminal footer", "บรรทัดล่างของเทอร์มินัล"] };

/** The meter chip: "context 78%", amber from 80%, red when full. Empty when unknown. */
export function contextMeter(session, th = chatTh()) {
  const c = contextOf(session);
  const words = contextWords(session, th);
  if (!c || !words) return "";
  const from = SOURCE[c.source] ? T(SOURCE[c.source][0], SOURCE[c.source][1], th) : "";
  const tip = c.state === "full"
    ? T(`Stopped because its context is full${c.reason ? " (" + c.reason + ")" : ""}`, `หยุดเพราะบริบทเต็ม${c.reason ? " (" + c.reason + ")" : ""}`, th)
    : T(`Context ${c.pct}% used${from ? " · from " + from : ""}. The CLI compacts it by itself.`, `ใช้บริบทไป ${c.pct}%${from ? " · จาก" + from : ""} CLI บีบอัดเองอัตโนมัติ`, th);
  // Often inside a row's button, so not a button itself; the session page has one for the keyboard.
  return `<span class="ctx-meter" data-level="${c.level}" data-act="context-panel" data-id="${esc(session.id)}" title="${esc(tip)}"><i aria-hidden="true" style="--ctx:${c.pct ?? 100}%"></i>${esc(words)}</span>`;
}

const restartButton = (id, label, cls, disabled = false) =>
  `<button type="button" class="${cls}" data-act="context-restart" data-id="${esc(id)}"${disabled ? " disabled" : ""}>${icon("play", 13)}${esc(label)}</button>`;

/** The session page's Context row: the meter, and [Restart with summary] once it stopped full. */
export function contextCard(session, th = chatTh()) {
  const c = contextOf(session);
  if (!c) return "";
  const restarting = c.state === "restarting";
  const note = c.state === "full"
    ? `<p class="run-reason ctx-full" role="status">${icon("alert", 13)}<span>${esc(T(`Stopped · context full${c.reason ? " (" + c.reason + ")" : ""}. Restart with summary starts a fresh session with the same name, cards and channels.`,
      `หยุด · บริบทเต็ม${c.reason ? " (" + c.reason + ")" : ""} เริ่มใหม่พร้อมสรุปจะเปิดเซสชันใหม่ที่ใช้ชื่อ การ์ด และห้องเดิม`, th))}</span></p>`
    : restarting ? `<p class="run-hint" role="status">${esc(T("Restarting with a summary…", "กำลังเริ่มใหม่พร้อมสรุป…", th))}</p>` : "";
  const line = c.pct !== null || c.state === "full"
    ? `${contextMeter(session, th)}<small>${esc(T("Display only: the CLI compacts its own context.", "แสดงอย่างเดียว: CLI บีบอัดบริบทเอง", th))}${c.restarts ? esc(T(` · restarted with a summary ${c.restarts}×`, ` · เริ่มใหม่พร้อมสรุป ${c.restarts} ครั้ง`, th)) : ""}</small>` +
      `<button type="button" class="button compact" data-act="context-panel" data-id="${esc(session.id)}" aria-haspopup="dialog">${esc(T("Context and limits", "บริบทและโควตา", th))}</button>`
    : "";
  const acts = c.state === "full" || restarting ? `<div class="ctx-acts">${restartButton(session.id, T("Restart with summary", "เริ่มใหม่พร้อมสรุป", th), "button compact primary", restarting)}</div>` : "";
  return `<div class="ctx-row" data-ctx="${esc(c.level)}">${line ? `<div class="ctx-line">${line}</div>` : ""}${note}${acts}</div>`;
}

/** Needs you: one item per agent that stopped because its context is full. */
export function contextItems(data, projectMap, taskMap) {
  const out = [];
  for (const session of data.sessions || []) {
    if (session.context?.state !== "full" || session.roomPeer) continue;
    const project = projectMap.get(session.workspaceId);
    if (!project) continue;
    const candidate = session.taskId ? taskMap.get(session.taskId) : null;
    out.push({
      kind: "context",
      row: { id: session.id, label: T(`${session.name}: stopped · context full`, `${session.name}: หยุด · บริบทเต็ม`), createdAt: Number(session.context.stateAt) || session.updatedAt || Date.now(),
        status: "pending", runId: session.runId, target: "you" },
      project, session, task: candidate?.workspaceId === project.id ? candidate : null,
    });
  }
  return out;
}

/** The Needs you detail for a context item. */
export function contextDetail(session, th = chatTh()) {
  const c = contextOf(session) || {};
  const body = `<p class="ny-note is-warn">${icon("alert", 14)}<span>${esc(T(
    `${session.name} stopped because its context is full${c.reason ? " (" + c.reason + ")" : ""}. Restart with summary starts a fresh ${session.provider} session for it with a summary of the board: same name, cards, channels and threads, and nothing addressed to it is lost.`,
    `${session.name} หยุดเพราะบริบทเต็ม${c.reason ? " (" + c.reason + ")" : ""} เริ่มใหม่พร้อมสรุปจะเปิดเซสชัน ${session.provider} ใหม่พร้อมสรุปจากบอร์ด ใช้ชื่อ การ์ด ห้อง และเธรดเดิม และไม่มีข้อความที่ส่งถึงมันหายไป`, th))}</span></p>`;
  return { body, acts: restartButton(session.id, T("Restart with summary", "เริ่มใหม่พร้อมสรุป", th), "ny-btn is-primary") };
}

/** Wires Restart with summary (Needs you, the session page). app: { state, invoke, refresh, announce, detailError } */
export function installContextCare(app) {
  const { state } = app;
  const t = (en, th) => (state.settings?.language === "th" ? th : en);
  const name = (id) => (state.data?.sessions || []).find((x) => x.id === id)?.name || t("the agent", "เอเจนต์");
  document.addEventListener("click", async (e) => {
    const b = e.target.closest?.('[data-act="context-restart"]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    if (b.disabled) return;
    b.disabled = true;
    const id = b.dataset.id || "";
    try {
      await app.invoke("session.context.restart", { sessionId: id });
      app.announce(t(`Restarting ${name(id)} with a summary. It keeps its name, cards and channels.`, `กำลังเริ่ม ${name(id)} ใหม่พร้อมสรุป ใช้ชื่อ การ์ด และห้องเดิม`));
      await app.refresh();
    } catch (err) {
      app.announce(app.detailError ? app.detailError(err) : String(err?.message || err), true);
    } finally {
      if (b.isConnected) b.disabled = false;
    }
  }, true);
}
