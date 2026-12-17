// Drafts stay in file-preview's per-task in-memory views, never in the chat draft store.
import { chatTh } from "./chat-th.js";
import { esc } from "./visuals.js";

const t = (en, th) => chatTh() ? th : en;
const normal = value => value.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
const editable = d => d?.state === "ok" && typeof d.text === "string" && !d.attachmentId && !d.truncated && !!d.baseHash;
const button = (action, text, extra = "", cls = "fp-format") =>
  '<button type="button" class="' + cls + '" data-act="fp-' + action + '"' + extra + ">" + esc(text) + "</button>";

export function editorTools(v) {
  const d = v.data;
  if (!editable(d)) return "";
  const hidden = d.private && !d.revealed;
  const disabled = v.saving ? " disabled" : "";
  const toggle = d.private ? button("values", hidden ? t("Show values", "แสดงค่า") : t("Hide values", "ซ่อนค่า"), disabled) : "";
  return '<div class="fp-formats">' + toggle +
    button("view", t("View", "ดู"), ' aria-pressed="' + !v.editing + '"' + disabled) +
    button("edit", t("Edit", "แก้ไข"), ' aria-pressed="' + !!v.editing + '"' + (hidden ? " disabled" : disabled)) + "</div>";
}

export function editorBody(v) {
  const text = v.draft ?? normal(v.data.text);
  return '<div class="fp-editor"><pre aria-hidden="true">' + numbers(text) +
    '</pre><textarea data-focus="file-editor" data-scroll="file-editor" data-follow="off" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" wrap="off" aria-label="' +
    esc(t("Edit file", "แก้ไขไฟล์")) + '"' + (v.saving ? " readonly" : "") + '>\n' + esc(text) + "</textarea></div>";
}
const numbers = text => Array.from({ length: text.split("\n").length }, (_, i) => i + 1).join("\n");

export function editorFoot(v) {
  const d = v.data;
  if (!d || d.state !== "ok") return "";
  const disabled = v.saving ? " disabled" : "";
  const copy = d.attachmentId;
  if (!copy && !v.editing && !v.dirty && !v.notice) return "";
  const status = v.saving ? t("Saving…", "กำลังบันทึก…") : v.notice || (copy ? t("Read only", "อ่านอย่างเดียว") : v.dirty ? t("Unsaved changes", "ยังไม่ได้บันทึก") : t("No changes", "ไม่มีการเปลี่ยนแปลง"));
  return '<div class="fp-save-bar"><span role="status">' + esc(status) + "</span>" +
    (copy ? button("save-copy", t("Save a copy to the project…", "บันทึกสำเนาในโปรเจกต์…"), disabled, "button compact") :
      button("discard", t("Discard", "ละทิ้ง"), disabled, "button compact") +
      button("save", t("Save", "บันทึก"), !v.dirty || v.saving || (d.private && !d.revealed) ? " disabled" : disabled, "button compact primary")) + "</div>";
}

export function installEditor({ current, invoke, paint }) {
  async function action(act) {
    const ctx = current();
    if (!ctx) return;
    const { v, taskId, resource, selectionId } = ctx;
    const d = v.data;
    if (v.saving || !d || !(act === "save-copy" ? d.attachmentId : editable(d))) return;
    v.notice = "";
    if (act === "edit" && (!d.private || d.revealed)) {
      v.editing = true;
      v.draft ??= normal(d.text);
      paint();
      document.querySelector(".fp-editor textarea")?.focus();
      return;
    }
    if (act === "discard" || act === "view") {
      if (act === "discard") { v.draft = undefined; v.dirty = false; }
      v.editing = false;
      paint();
      return;
    }
    const payload = { taskId, resource };
    if (selectionId) payload.selectionId = selectionId;
    v.saving = true;
    paint();
    try {
      if (act === "values" && d.private && selectionId) {
        if (d.revealed) {
          v.editing = false;
          v.data = { ...d, text: v.masked, revealed: false };
        } else {
          const shown = await invoke("file.view", { taskId, selectionId, showValues: true });
          if (!shown?.private || !shown.revealed || shown.baseHash !== d.baseHash) throw Error(t("File changed. Reopen it.", "ไฟล์เปลี่ยนไป โปรดเปิดใหม่"));
          v.masked = d.text;
          v.data = shown;
        }
      } else if (act === "save-copy") {
        const saved = await invoke("file.saveCopy", payload);
        if (saved) v.notice = t("Saved ", "บันทึกแล้ว ") + saved.path;
      } else if (act === "save" && v.dirty && (!d.private || d.revealed)) {
        const text = v.draft;
        const result = await invoke("file.save", { ...payload, text, baseHash: d.baseHash });
        d.baseHash = result.baseHash;
        d.text = text;
        v.dirty = false;
        v.editing = false;
        v.draft = undefined;
        if (d.private) {
          // Drop the revealed values after saving and obtain a fresh mask.
          d.text = ""; d.revealed = false;
          v.data = await invoke("file.view", { taskId, selectionId });
        }
      }
    } catch (e) {
      v.notice = String(e?.message || e);
    } finally {
      v.saving = false;
      paint();
    }
  }

  document.addEventListener("click", e => {
    const el = e.target.closest?.(".file-view [data-act^='fp-']");
    const act = el?.dataset?.act?.slice(3);
    if (!["edit", "view", "discard", "save", "save-copy", "values"].includes(act) || el.disabled) return;
    e.preventDefault(); e.stopPropagation();
    void action(act);
  }, true);
  document.addEventListener("input", e => {
    const area = e.target;
    if (!area.matches?.(".fp-editor textarea")) return;
    const ctx = current();
    if (!ctx?.v.editing) return;
    const { v } = ctx;
    v.draft = area.value;
    v.dirty = area.value !== normal(v.data.text);
    v.notice = "";
    area.previousElementSibling.textContent = numbers(area.value);
    const root = area.closest(".work-panel");
    root.querySelector(".panel-tab[aria-pressed=true]")?.classList.toggle("fp-dirty", v.dirty);
    root.querySelector(".fp-save-bar").outerHTML = editorFoot(v);
  });
  document.addEventListener("scroll", e => {
    if (e.target.matches?.(".fp-editor textarea")) e.target.previousElementSibling.scrollTop = e.target.scrollTop;
  }, true);
  document.addEventListener("keydown", e => {
    if (!e.isComposing && (e.ctrlKey || e.metaKey) && e.key?.toLowerCase() === "s" && e.target.matches?.(".fp-editor textarea")) {
      e.preventDefault(); e.stopPropagation();
      void action("save");
    }
  }, true);
}
