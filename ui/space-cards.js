// Space #task-board card detail (QA play O1): open a card (click or Enter), edit its title, notes
// and assignee, or delete it after a confirm step. Relays with `boardEdit` accept title/body on
// PATCH board/:id and DELETE board/:id; on an older relay the dialog is read-only and says why.
// The assignee is a picker of the Space's agents and people (blind user 2 #2: an agent picked
// here gets the card in its inbox); the inline assignee picker on the card (agent-work, #30)
// stays the quick path.
//
// Every relay or user value goes through esc(). Thai strings via T(en, th).
import { esc, icon } from "./visuals.js";
import { personName } from "./chat-th.js";
import { cardIssue, assigneeSelect, cardProgress, cardNotes, cardResult, resultHtml } from "./agent-work.js";

export const cardEditable = (detail) => Number(detail?.boardEdit) >= 1;

const STAGES = { open: ["Open", "รอทำ"], in_progress: ["In progress", "กำลังทำ"], review: ["In review", "รอตรวจ"], done: ["Done", "เสร็จแล้ว"] };

/** The card dialog body. `head(title)` is the shared Space dialog header (close button). */
export function cardDialog(s, head) {
  const th = s.settings?.language === "th";
  const T = (en, thai) => (th ? thai : en);
  const d = s.dialog || {};
  const detail = s.spaceDetail || {};
  const card = (detail.boardCards || []).find((c) => c.id === d.cardId);
  if (!card) {
    return `<div class="modal-inner sx-dialog" data-dialog="space-card">${head(T("Card", "การ์ด"))}
      <p class="form-hint">${T("This card is no longer on the board. Another device may have deleted it.", "การ์ดนี้ไม่อยู่บนบอร์ดแล้ว อาจถูกลบจากอีกเครื่อง")}</p>
      <div class="modal-foot"><button type="button" class="button" data-act="close-modal">${T("Close", "ปิด")}</button></div></div>`;
  }
  const editable = cardEditable(detail);
  const stage = Object.hasOwn(STAGES, card.stage) ? T(...STAGES[card.stage]) : card.stage;
  const ro = editable ? "" : " readonly";
  if (d.confirmDelete) {
    const issue = cardIssue(detail, card);
    const issueLine = issue ? `<p class="form-hint">${T(`Issue #${esc(issue.number)} is worked on this card. It goes back to not started (no card).`, `Issue #${esc(issue.number)} ทำงานอยู่บนการ์ดนี้ จะกลับไปเป็นยังไม่เริ่ม (ไม่มีการ์ด)`)}</p>` : "";
    return `<div class="modal-inner sx-dialog" data-dialog="space-card">${head(T("Delete this card?", "ลบการ์ดนี้?"))}
      <p class="form-hint">${T(`"${esc(card.title)}" is removed from #task-board on every device in the Space. This cannot be undone.`, `"${esc(card.title)}" จะถูกลบจาก #task-board ในทุกเครื่องของ Space และย้อนกลับไม่ได้`)}</p>${issueLine}
      <div class="modal-foot"><button type="button" class="button" data-act="space-card-delete-cancel" data-id="${esc(card.id)}">${T("Keep card", "เก็บการ์ดไว้")}</button>
      <button type="button" class="button danger" data-act="space-card-delete-confirm" data-id="${esc(card.id)}" autofocus>${icon("trash", 14)}${T("Delete card", "ลบการ์ด")}</button></div>
      <div id="modal-error" class="form-error" role="alert" hidden></div></div>`;
  }
  return `<div class="modal-inner sx-dialog" data-dialog="space-card">${head(T("Card", "การ์ด"))}
    <p class="form-hint sx-card-meta">${esc(stage)}${card.author ? ` · ${T("added by", "เพิ่มโดย")} ${esc(personName(card.author))}` : ""}</p>
    ${cardProgress(card, th) ? `<p class="aw-progress" data-stage="${esc(card.stage)}" role="status">${esc(cardProgress(card, th))}</p>` : ""}
    ${cardResult(card) ? `<section class="sx-card-result" aria-label="${T("Result", "ผลลัพธ์")}"><h3>${T("Result", "ผลลัพธ์")}${card.assignee ? ` <small>${T(`from ${esc(card.assignee)}`, `จาก ${esc(card.assignee)}`)}</small>` : ""}</h3><p>${resultHtml(cardResult(card))}</p></section>` : ""}
    <form class="form-grid space-inline-form sx-form" data-form="space-card-edit" data-space="${esc(detail.space?.id || d.spaceId || "")}" data-id="${esc(card.id)}">
      <label class="field"><span>${T("Title", "หัวข้อ")}</span><input name="title" required maxlength="200" autocomplete="off" value="${esc(card.title)}"${ro} autofocus /></label>
      <label class="field"><span>${T("Notes", "รายละเอียด")}</span><textarea name="body" rows="5"${ro}>${esc(card.body || "")}</textarea></label>
      <label class="field"><span>${T("Assignee", "ผู้รับผิดชอบ")}</span>${assigneeSelect(s, detail, card, editable ? "" : " disabled")}</label>
      <p class="field-note sx-card-agent-note">${T("An agent you pick gets the card in its inbox and can take and finish it.", "เอเจนต์ที่เลือกจะได้รับการ์ดใน inbox และรับงานจนเสร็จได้เอง")}</p>
      ${editable ? "" : `<p class="form-hint">${T("This relay cannot edit cards yet. Deploy the latest relay to edit or delete cards.", "Relay นี้ยังแก้ไขการ์ดไม่ได้ อัปเดต Relay เป็นเวอร์ชันล่าสุดเพื่อแก้ไขหรือลบการ์ด")}</p>`}
      <div class="modal-foot">
        ${editable ? `<button type="button" class="button danger sx-card-delete" data-act="space-card-delete" data-id="${esc(card.id)}">${icon("trash", 14)}${T("Delete", "ลบ")}</button>` : ""}
        <button type="button" class="button" data-act="close-modal">${T(editable ? "Cancel" : "Close", editable ? "ยกเลิก" : "ปิด")}</button>
        ${editable ? `<button type="submit" class="button primary">${T("Save", "บันทึก")}</button>` : ""}
      </div>
    </form><div id="modal-error" class="form-error" role="alert" hidden></div></div>`;
}

/**
 * Click or Enter on a Space board card opens its dialog. Clicks on controls inside the card
 * (assignee picker, chips) and the click the board swallows after a drag do not.
 */
export function installSpaceCards({ state, open }) {
  const onBoard = () => state.view === "space" && state.activeSpaceId && state.activeSpaceChannelKind === "board";
  const cardOf = (el) => el?.closest?.("#page .bd-card, #page .bd-lrow");
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || !onBoard() || e.button !== 0) return;
    const card = cardOf(e.target);
    if (!card?.dataset.id) return;
    if (e.target.closest("button, a, input, select, textarea, label, [data-act], [role=menu]")) return;
    open(card.dataset.id);
  });
  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.key !== "Enter" || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !onBoard()) return;
    const card = cardOf(e.target);
    if (!card || e.target !== card || !card.dataset.id) return;
    e.preventDefault();
    open(card.dataset.id);
  });
}
