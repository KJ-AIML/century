// Which agy CLI account an Agy agent runs on (AGY Swap, src-tauri/src/agy_accounts.rs): the field in
// New session and in the agent's profile. "" is this computer's main account, the one agy uses by
// itself. Without AGY Swap, or with one account only, there is nothing to choose and no field.
import { esc, icon } from "./visuals.js";

const words = (th) => (en, thai) => (th ? thai : en);
const main = (a) => (a.main ? "" : a.id);

/** The account a new agent starts on: the one the CLI uses now. */
export function activeAccount(list) {
  const on = (list?.accounts || []).find((a) => a.active);
  return on ? main(on) : "";
}

/** `saved`: an account an agent has already, shown even when AGY Swap no longer has it. */
export function hasAccounts(list, saved = "") {
  return Boolean(saved) || (list?.accounts || []).some((a) => !a.main);
}

const rowOf = (list, value) => (list?.accounts || []).find((a) => main(a) === value);

/** The field and what goes with it. `changedFrom`: the saved account when this one is another. */
export function accountField(list, value, { th = false, saved = "", changedFrom, act = "agy-sign-in" } = {}) {
  if (!hasAccounts(list, saved)) return "";
  const T = words(th), rows = list?.accounts || [];
  const own = rowOf(list, "") || { main: true, id: "" };
  const all = [own, ...rows.filter((a) => !a.main)];
  for (const id of new Set([saved, value])) if (id && !rowOf(list, id)) all.push({ id, name: id, gone: true });
  const label = (a) => [a.main ? T("This computer's main account", "บัญชีหลักของเครื่อง") : a.name,
    a.gone ? (list ? T("not in AGY Swap", "ไม่มีใน AGY Swap") : "") : "",
    a.active ? T("active for the CLI", "CLI ใช้อยู่ตอนนี้") : "",
    a.signedIn === false ? T("CLI not signed in", "CLI ยังไม่ได้ล็อกอิน") : ""].filter(Boolean).join(" · ");
  const note = (text, warn) => `<p class="field-note agy-note${warn ? " is-warn" : ""}">${icon(warn ? "alert" : "info", 13)}<span>${esc(text)}</span></p>`;
  const chosen = all.find((a) => main(a) === value) || own;
  return `<label class="field"><span>${T("agy CLI account", "บัญชี agy CLI")}</span><select name="agyAccount">${all.map((a) =>
    `<option value="${esc(main(a))}"${a === chosen ? " selected" : ""}>${esc(label(a))}</option>`).join("")}</select></label>
    <p class="field-note">${esc(T("The list comes from AGY Swap. This is the agy CLI sign-in, not the Antigravity app's. The agent stays on this account when you switch later.",
      "รายชื่อมาจาก AGY Swap ใช้ล็อกอินของ agy CLI ไม่เกี่ยวกับบัญชีในแอป Antigravity เอเจนต์จะอยู่บัญชีนี้แม้คุณสลับภายหลัง"))}</p>` +
    (changedFrom !== undefined && changedFrom !== value
      ? note(T("Each account keeps its own conversations. After a change the agent starts a new one. The old one stays, and comes back when you choose its account again.",
        "แต่ละบัญชีเก็บบทสนทนาแยกกัน เปลี่ยนแล้วเอเจนต์จะเริ่มบทสนทนาใหม่ บทสนทนาเดิมยังอยู่ และกลับมาเมื่อเลือกบัญชีเดิม")) : "") +
    (list && chosen.gone
      ? note(T("AGY Swap does not have this account any more, so the agent cannot start. Choose another one.", "AGY Swap ไม่มีบัญชีนี้แล้ว เอเจนต์จึงเริ่มไม่ได้ เลือกบัญชีอื่น"), true) : "") +
    (chosen.signedIn === false
      ? note(T("The agy CLI is not signed in to this account, even if the Antigravity app is. Sign in before the agent starts.",
        "agy CLI ของบัญชีนี้ยังไม่ได้ล็อกอิน แม้แอป Antigravity จะล็อกอินแล้ว ล็อกอินก่อนเริ่มเอเจนต์"), true) +
        `<button type="button" class="button compact agy-sign-in" data-act="${act}" data-id="${esc(chosen.id)}">${T("Sign in", "ล็อกอิน")}</button>` : "");
}

/** The command that signs the agy CLI in to an account ("" for a name that is not one). */
export const signInCommand = (id) => (/^[A-Za-z0-9][\w-]*$/.test(id || "") ? `agswitch cli login --profile ${id}` : "");

/**
 * Keeps `state.agyAccounts` and the field in New session. `openShell(workspaceId, command)` types the
 * command in the project's terminal; the owner presses Enter.
 */
export function installAgyAccounts({ state, invoke, detailError, announce, closeModal, openShell }) {
  const th = () => state.settings?.language === "th";
  const t = (en, thai) => (th() ? thai : en);
  let loading = null;
  const form = () => document.querySelector('#modal form[data-form="session"]');

  /** Asked again every time a dialog opens: the owner may have switched or signed in since. */
  const load = () => (loading ||= invoke("agent.agyAccounts", {})
    .then((list) => { state.agyAccounts = list && Array.isArray(list.accounts) ? list : null; })
    .catch(() => { state.agyAccounts = null; })
    .finally(() => { loading = null; }));

  /** New session: the field shows for Agy that Century starts. */
  function fill() {
    const f = form(), box = f?.querySelector(".agy-account");
    if (!box) return;
    const agy = f.elements.provider?.value === "Agy";
    if (agy && !box.dataset.asked) {
      box.dataset.asked = "1";
      load().then(fill);
    }
    const list = state.agyAccounts;
    const value = box.dataset.value ?? activeAccount(list);
    const html = agy && list ? accountField(list, value, { th: th() }) : "";
    if (box._html !== html) { box._html = html; box.innerHTML = html; }
    box.hidden = !html;
  }

  document.addEventListener("change", (e) => {
    if (!e.target.matches?.('#modal form[data-form="session"] select[name="agyAccount"]')) return;
    e.target.closest(".agy-account").dataset.value = e.target.value;
    fill();
    form()?.elements.agyAccount?.focus();
  });
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.('[data-act="agy-sign-in"]');
    if (!b) return;
    e.preventDefault();
    e.stopPropagation();
    signIn(b.closest("form")?.dataset.project, b.dataset.id).catch((err) => announce(detailError(err), true));
  }, true);

  async function signIn(workspaceId, id) {
    const command = signInCommand(id);
    if (!command || !workspaceId) return;
    closeModal();
    await openShell(workspaceId, command);
    announce(t("Press Enter in the terminal to sign in, then start the agent.", "กด Enter ในเทอร์มินัลเพื่อล็อกอิน เสร็จแล้วค่อยเริ่มเอเจนต์"));
  }
  return { load, fill, signIn };
}
