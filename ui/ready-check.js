// Ready to check: every card in a review column, from every project, the one that has waited longest
// first. A tab of the Needs you view (needs.js) with the same list, pane and A / D keys as approvals.
// The rows come from the snapshot's `review` (store/away.rs). Accept moves the card to the project's
// last column; Send back posts the owner's note to the agent and moves the card one column back.
import { ago, btn, esc, icon, projectStages } from "./visuals.js";
import { agentFace } from "./faces.js";
import { markdown } from "./reader.js";
import { chatTh } from "./chat-th.js";

const L = (en, th) => (chatTh() ? th : en);

/** Queue items `{ kind: "check", row, project, session, task, card }`, oldest first. */
export function checkItems(data, sample = false) {
  const projects = new Map(data.workspaces.filter((p) => Boolean(p.sample) === sample).map((p) => [p.id, p]));
  const sessions = new Map(data.sessions.map((x) => [x.id, x]));
  const tasks = new Map(data.tasks.map((t) => [t.id, t]));
  return (data.review || []).filter((card) => projects.has(card.workspaceId) && tasks.has(card.taskId)).map((card) => ({
    kind: "check",
    row: { id: card.taskId, label: card.title, createdAt: card.since },
    project: projects.get(card.workspaceId), session: sessions.get(card.sessionId) || null, task: tasks.get(card.taskId), card,
  })).sort((a, b) => a.row.createdAt - b.row.createdAt || a.row.id.localeCompare(b.row.id));
}

/** Where Accept and Send back put a card: the first finished column, and the one before its own. */
export function checkStages(data, card) {
  const steps = projectStages(data, card.workspaceId);
  const at = steps.findIndex((step) => step.stage === card.stage);
  return { done: steps.find((step) => step.done) || null, back: steps[Math.max(0, at - 1)]?.stage === card.stage ? null : steps[at - 1] || null };
}

/** First line of the agent's words, for the list. */
export const resultLine = (card) => String(card.result?.body || "").split("\n").map((x) => x.replace(/^[#>*\-\s]+/, "").replace(/[*`_]/g, "").trim()).find(Boolean) || "";

export function checkListItem(item, on) {
  const { row, project, session, card } = item;
  const line = resultLine(card);
  return `<button type="button" class="ny-item${on ? " is-on" : ""}" data-act="needs-select" data-id="${esc(row.id)}" data-kind="check" aria-current="${on ? "true" : "false"}">` +
    `<span class="ny-item-av" aria-hidden="true">${session ? agentFace(session, "ny-provider") : icon("card", 15)}</span>` +
    `<span class="ny-item-main"><span class="ny-item-top"><span class="ny-kind">${esc(session?.name || L("No agent recorded", "ไม่มีชื่อเอเจนต์"))}</span><time>${esc(ago(row.createdAt))}</time></span>` +
    `<span class="ny-item-title">${esc(row.label)}</span>` +
    `<span class="ny-item-origin">${line ? esc(line) + " · " : ""}${esc(project.name)}</span></span></button>`;
}

export function checkDetail(s, item) {
  const { row, project, session, card } = item;
  const stages = checkStages(s.data, card);
  const who = session?.name || "";
  const files = card.result?.attachments || [];
  const origin = [who, session?.provider, project.name, session?.branch].filter(Boolean);
  const result = card.result
    ? `<section class="ny-box" aria-label="${esc(L("Result", "ผลงาน"))}"><header>${esc(L(`What ${who || "the agent"} says`, `${who || "เอเจนต์"} รายงานว่า`))}<time>${esc(ago(card.result.createdAt))}</time></header>` +
      `<div class="ny-result reader-markdown">${markdown(card.result.body)}</div>` +
      (files.length ? `<footer class="ny-files">${files.map((f) => `<span>${icon("file", 13)}${esc(f.name)}</span>`).join("")}</footer>` : "") + "</section>"
    : `<p class="ny-note">${icon("info", 14)}<span>${esc(L("No result was posted on this card. Open it to see what was done.", "การ์ดนี้ไม่มีรายงานผล เปิดการ์ดเพื่อดูว่าทำอะไรไป"))}</span></p>`;
  const goal = card.goal ? `<div class="ny-goal"><small>${esc(L("What was asked", "โจทย์ที่ให้ไว้"))}</small><p>${esc(card.goal)}</p></div>` : "";
  const backing = s.checkBack === row.id && stages.back;
  const acts = backing
    ? `<form class="ny-answer" data-form="check-back" data-id="${esc(row.id)}"><label for="ny-back">${esc(L("What should change?", "อยากให้แก้อะไร"))}</label>` +
      `<textarea id="ny-back" name="body" required rows="3" maxlength="12000" data-draft="check-${esc(row.id)}"></textarea>` +
      `<div class="ny-answer-foot"><small>${esc(who ? L(`${who} gets this note and the card goes back to ${stages.back.label}.`, `${who} จะได้รับข้อความนี้ และการ์ดจะกลับไปที่ ${stages.back.label}`)
        : L(`The note goes on the card and it goes back to ${stages.back.label}.`, `ข้อความจะอยู่บนการ์ด และการ์ดจะกลับไปที่ ${stages.back.label}`))}</small>` +
      `<button type="button" class="ny-ghost" data-act="check-cancel">${esc(L("Cancel", "ยกเลิก"))}</button>` +
      `<button type="submit" class="ny-btn is-primary">${icon("send", 13)}${esc(L("Send back", "ส่งกลับ"))}</button></div></form>`
    : "";
  const main = backing ? "" :
    (stages.done ? `<button type="button" class="ny-btn is-primary is-approve" data-act="check-accept" data-id="${esc(row.id)}" data-key="a" aria-keyshortcuts="A">${icon("check", 14)}${esc(L("Accept", "รับงาน"))}</button><kbd aria-hidden="true">A</kbd>` : "") +
    (stages.back ? `<button type="button" class="ny-btn" data-act="check-back" data-id="${esc(row.id)}" data-key="d" aria-keyshortcuts="D">${esc(L("Send back", "ส่งกลับ"))}</button><kbd aria-hidden="true">D</kbd>` : "");
  const changes = session && !session.roomPeer && project.path && !project.sample
    ? btn(L("See changed files", "ดูไฟล์ที่แก้"), "check-changes", { id: row.id, cls: "ny-ghost", attrs: `data-session="${esc(session.id)}"` }) : "";
  return `<article class="ny-detail" aria-labelledby="ny-title" data-request-kind="check" data-id="${esc(row.id)}">` +
    `<div class="ny-meta">${icon("check", 14)}<span>${esc(L("Ready to check", "รอตรวจ"))} · ${esc(ago(row.createdAt))}</span></div>` +
    `<h2 id="ny-title">${esc(row.label)}</h2><div class="ny-origin">${origin.map(esc).join(" · ")}</div>` +
    goal + result + acts +
    `<div class="ny-acts">${main}<span class="ny-spacer"></span>${changes}${btn(L("Open card", "เปิดการ์ด"), "task", { id: row.id, cls: "ny-ghost", attrs: card.result ? `data-at="${esc(card.result.id)}"` : "" })}</div></article>`;
}

export const checkEmpty = () => `<div class="ny-empty"><span class="ny-glyphbox" aria-hidden="true">${icon("check", 20)}</span>` +
  `<h2>${esc(L("Nothing is waiting for your check.", "ไม่มีงานรอตรวจ"))}</h2>` +
  `<p>${esc(L("When an agent moves a card to In review, it appears here with what the agent said about it.", "เมื่อเอเจนต์ย้ายการ์ดไปช่องรอตรวจ การ์ดจะมาอยู่ที่นี่พร้อมสิ่งที่เอเจนต์รายงานไว้"))}</p></div>`;

/** Accept, Send back and See changed files. `openCard(id)` opens the card, `openChanges(sessionId)` its diff. */
export function installReadyCheck({ state, invoke, refresh, paint, announce, openCard, openChanges }) {
  let busy = false;
  const cardOf = (id) => (state.data.review || []).find((card) => card.taskId === id);
  const run = async (work) => {
    if (busy) return;
    busy = true;
    try { await work(); } catch (err) { announce(String(err?.message || err), true); await refresh(); } finally { busy = false; }
  };
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act^="check-"]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    const id = b.dataset.id || "", act = b.dataset.act;
    if (act === "check-back" || act === "check-cancel") {
      state.checkBack = act === "check-back" ? id : "";
      paint();
      document.querySelector(state.checkBack ? "#ny-back" : '#page .ny-detail [data-act="check-back"]')?.focus();
    } else if (act === "check-changes") {
      openCard(id);
      openChanges(b.dataset.session);
    } else if (act === "check-accept") {
      run(async () => {
        const card = cardOf(id), done = card && checkStages(state.data, card).done;
        if (!done) return;
        await invoke("task.move", { taskId: id, stage: done.stage, fromStage: card.stage });
        await refresh();
        announce(L(`Accepted. ${card.title} is in ${done.label}.`, `รับงานแล้ว ${card.title} อยู่ที่ ${done.label}`));
      });
    }
  }, true);
  document.addEventListener("submit", (e) => {
    const form = e.target.closest?.('form[data-form="check-back"]');
    if (!form) return;
    e.preventDefault();
    e.stopPropagation();
    const id = form.dataset.id, body = String(form.elements.body.value || "").trim();
    if (!body) return;
    run(async () => {
      const card = cardOf(id), back = card && checkStages(state.data, card).back;
      if (!back) return;
      const agent = state.data.sessions.find((x) => x.id === card.sessionId);
      // The move first: if someone moved the card meanwhile, no note tells the agent to redo it.
      await invoke("task.move", { taskId: id, stage: back.stage, fromStage: card.stage });
      await invoke("message.post", { taskId: id, body, ...(agent ? { kind: "question", recipientId: agent.id } : { kind: "note" }) });
      state.checkBack = "";
      form.reset();
      form.elements.body.dispatchEvent(new Event("input", { bubbles: true }));
      await refresh();
      announce(agent ? L(`Sent back to ${agent.name}.`, `ส่งกลับให้ ${agent.name} แล้ว`) : L("Sent back.", "ส่งกลับแล้ว"));
    });
  }, true);
}
