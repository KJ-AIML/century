// One small "are you sure?" dialog, asked before something is lost:
//   if (await confirmDialog({ title, body, yes, danger: true })) …
// It opens on top of whatever is open (#modal stays as it was). Focus starts on the safe button,
// Escape or Cancel answers no, and focus goes back to where it was. A second call while one is
// open answers no, so a repeated click or close request never stacks dialogs.
import { esc } from "./visuals.js";
import { chatTh } from "./chat-th.js";

let open = null;

/** The dialog's markup; every value is escaped here. */
export function confirmMarkup({ title, body = "", yes, no = "", danger = false }) {
  return `<h2 id="confirm-title">${esc(title)}</h2>` +
    (body ? `<p id="confirm-body">${esc(body)}</p>` : "") +
    `<div class="modal-foot"><button type="button" class="button" data-confirm="no">${esc(no || (chatTh() ? "ยกเลิก" : "Cancel"))}</button>` +
    `<button type="button" class="button ${danger ? "danger" : "primary"}" data-confirm="yes">${esc(yes)}</button></div>`;
}

/** Focus the element that asked, or the same control after a repaint replaced it. */
function restoreFocus(from) {
  let el = from;
  if (el && !el.isConnected && el.dataset?.act) {
    el = document.querySelector(`[data-act="${CSS.escape(el.dataset.act)}"]` + (el.dataset.id ? `[data-id="${CSS.escape(el.dataset.id)}"]` : ""));
  }
  if (!el?.isConnected) return;
  el.focus?.({ preventScroll: true });
  // A menu item whose menu has closed cannot take focus; the menu's button can.
  if (document.activeElement !== el) el.closest?.("details")?.querySelector("summary")?.focus({ preventScroll: true });
}

/**
 * Ask; resolves true only when the person picks the `yes` button. `from` is where focus returns
 * when nothing has focus now (WebKit does not focus a clicked button).
 */
export function confirmDialog(options) {
  if (open) return Promise.resolve(false);
  const active = document.activeElement;
  const from = active && active !== document.body ? active : options.from;
  const dialog = open = document.createElement("dialog");
  dialog.id = "confirm";
  dialog.className = "confirm-dialog";
  dialog.setAttribute("role", "alertdialog");
  dialog.setAttribute("aria-labelledby", "confirm-title");
  if (options.body) dialog.setAttribute("aria-describedby", "confirm-body");
  dialog.innerHTML = confirmMarkup(options);
  return new Promise((resolve) => {
    let answer = false;
    // The app's document-wide key and click handlers (close the sheet, arrow keys …) must not see these.
    dialog.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key !== "Tab") return;
      const buttons = [...dialog.querySelectorAll("button")];
      e.preventDefault();
      buttons[(buttons.indexOf(document.activeElement) + 1) % buttons.length].focus();
    });
    dialog.addEventListener("click", (e) => {
      e.stopPropagation();
      const pick = e.target.closest?.("[data-confirm]");
      if (!pick) return;
      answer = pick.dataset.confirm === "yes";
      dialog.close();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      open = null;
      restoreFocus(from);
      resolve(answer);
    }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
    dialog.querySelector('[data-confirm="no"]').focus({ preventScroll: true });
  });
}
