// Wave 2 flows on the real Century window (W3 Windows coverage): Ctrl K palette (US and Thai
// keyboard layouts, search in English and Thai, Enter opens, Ctrl K and Esc close, caption
// buttons stay usable above it), task archive / restore / delete from the board menus, Settings ›
// Notifications, and unread counts, the Needs you badge and the taskbar overlay.
//
// Local-only: no Space relay. The launcher (tests/windows/test-century-wave2.mjs) passes CDP
// helpers bound to the WebView2 page; every selector here is the app's own, as in
// test-century-smoke.mjs. `t.platform` is "win32" on the Windows runner.
import assert from "node:assert/strict";

const q = JSON.stringify;

/**
 * @param {{ value: (expr: string) => Promise<any>, send: (method: string, params?: any) => Promise<any>,
 *   invoke: (op: string, payload?: any) => Promise<any>, act: (action: string, data?: any) => Promise<any>,
 *   until: (fn: () => any, message: string, limit?: number) => Promise<any>, step: (name: string) => void,
 *   board: (args: string[], session?: string) => any, folder: string, platform: string,
 *   notifyLog?: () => Promise<any> }} t
 */
export async function wave2Flows(t) {
  const { value, send, invoke, act, until, step, board, folder, platform } = t;
  const windows = platform === "win32";
  const snapshot = () => invoke("snapshot");
  const key = async (key, code, vk, modifiers = 0) => {
    const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
    await send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...base });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
  };
  const CTRL = 2;
  const paletteOpen = () => value("!!document.querySelector('#modal[open] [data-dialog=search]') && document.activeElement?.id === 'search-box'");
  const paletteClosed = () => value("!document.querySelector('#modal').open");

  // ---- A project in a real folder, a linked session and three cards (one in Thai) ----
  const project = await invoke("workspace.create", { name: "Wave Two", path: folder });
  if (process.platform === "win32") {
    // Canonical Windows form: a drive path, never the \\?\ verbatim prefix or a short 8.3 name.
    assert.match(project.path, /^[A-Za-z]:\\/, "a drive-letter path");
    assert.doesNotMatch(project.path, /^\\\\\?\\|~\d/, "no verbatim prefix or 8.3 short name");
  }
  await act("switch-workspace", { id: project.id });
  await until(() => value("document.querySelector('.hm-head .home-place')?.textContent === 'Wave Two' && !document.querySelector('#modal').open"),
    "Show the Wave Two project", 30000);
  const reviewer = await invoke("session.create", { workspaceId: project.id, provider: "Claude", mode: "linked", name: "Reviewer", locator: "QA terminal" });
  const card = await invoke("task.create", { workspaceId: project.id, title: "Caption overlap fix", goal: "Wave two Windows check" });
  const thai = await invoke("task.create", { workspaceId: project.id, title: "ประชุมทีมพรุ่งนี้เวลาสิบโมง", goal: "ทดสอบการค้นหาภาษาไทย" });
  const spike = await invoke("task.create", { workspaceId: project.id, title: "Old spike to archive", goal: "Archive, restore, delete" });
  await invoke("task.participate", { taskId: card.id, sessionId: reviewer.id, joined: true });
  // The window learns about them from its change event; wait for its sidebar, as a user would.
  // Cards nobody has started are folded behind one "Show 3 more" row; open it, as a user would.
  await until(() => value("document.querySelector('.rail [data-act=rail-tasks-more]')?.textContent.includes('3') === true"),
    "Fold the three new cards in the sidebar", 20000);
  await act("rail-tasks-more");
  await until(() => value(`[${[card, thai, spike].map((x) => q(x.id)).join(",")}].every(id=>document.querySelector('.rail [data-act=task][data-id="'+id+'"]'))`),
    "Show the three cards in the sidebar", 20000);
  step("sets up a project from a Windows folder with three cards");

  // ---- Ctrl K palette ----
  if (windows) assert.equal(await value("document.querySelector('.topbar .search-trigger kbd')?.textContent.trim()"), "Ctrl K", "Windows shows Ctrl K");
  await value("document.activeElement?.blur?.(); true");
  await key("k", "KeyK", 75, CTRL);
  await until(paletteOpen, "Ctrl K opens the palette with the search box focused");
  if (windows) {
    // The custom caption buttons ride above the modal palette (the rest of the page is inert).
    assert.equal(await value(`(()=>{const c=document.querySelector('#modal > #window-actions');
      return !!c && c.matches(':popover-open') && !c.closest('[inert]') && !!c.querySelector('[data-window=close]')?.getClientRects().length})()`),
    true, "caption buttons stay usable above the palette");
  }
  // Commands list their keys as Ctrl on Windows, ⌘ on macOS.
  await send("Input.insertText", { text: ">new session" });
  await until(() => value("[...document.querySelectorAll('#results .pal-row[data-kind=commands] kbd')].length > 0"), "List New session under Commands");
  const mod = await value("document.querySelector('#results .pal-row[data-kind=commands] kbd')?.textContent");
  if (windows) assert.equal(mod, "Ctrl");
  await key("Escape", "Escape", 27);
  await until(paletteClosed, "Esc closes the palette");
  step("Ctrl K opens the palette, commands show Ctrl keys, Esc closes it");

  // English query, then Enter on the task row opens its card.
  await act("search"); // the title-bar box
  await until(paletteOpen, "The title-bar search box opens the palette");
  await send("Input.insertText", { text: "Caption overlap" });
  const index = await until(() => value(`(()=>{const rows=[...document.querySelectorAll('#results .pal-row')];
    const i=rows.findIndex(r=>r.dataset.kind==='task'&&r.textContent.includes('Caption overlap fix'));return i<0?null:String(i)})()`),
  "Find the card by title");
  for (let i = 0; i < Number(index); i++) await key("ArrowDown", "ArrowDown", 40);
  await until(() => value(`document.querySelector('#results .pal-row.is-sel')?.textContent.includes('Caption overlap fix')`), "Select the card row");
  await key("Enter", "Enter", 13);
  await until(() => value(`document.querySelector('#message')?.form?.dataset.task === ${q(card.id)} && !document.querySelector('#modal').open`),
    "Enter opens the card from the palette");
  step("finds a card in the palette and Enter opens it");

  // Thai keyboard layout: Ctrl + the K key reports "า" in e.key; the palette still opens. A Thai
  // query (no spaces between words) finds the Thai card through the trigram index.
  await value("document.activeElement?.blur?.(); true");
  await key("า", "KeyK", 75, CTRL);
  await until(paletteOpen, "Ctrl K on a Thai keyboard layout opens the palette");
  await send("Input.insertText", { text: "พรุ่งนี้" });
  await until(() => value(`[...document.querySelectorAll('#results .pal-row[data-kind=task]')].some(r=>r.textContent.includes(${q(thai.title)}) && r.querySelector('mark')?.textContent==='พรุ่งนี้')`),
    "Find the Thai card by a Thai word inside its title");
  // Ctrl K again toggles it closed.
  await key("k", "KeyK", 75, CTRL);
  await until(paletteClosed, "Ctrl K closes the open palette");
  step("Thai layout Ctrl K, a Thai search, and Ctrl K toggles the palette closed");

  // ---- Task archive, restore and delete (board "…" menu, Archived section, right-click) ----
  await act("nav", { view: "board" });
  const cardSel = (id) => `#page .bd[data-kind="local"] .bd-card[data-id=${q(id)}], #page .bd[data-kind="local"] .bd-lrow[data-id=${q(id)}]`;
  await until(() => value(`!!document.querySelector(${q(cardSel(spike.id))})`), "Show the spike on the board");
  // Open the menu and pick the item in one evaluate: a repaint, scroll or blur closes the menu
  // between two CDP calls (seen on Server 2022 in the smoke test).
  const pick = (opener, item) => until(() => value(`(()=>{
    const menuItem=()=>document.querySelector('.task-menu ${item}');
    if(!menuItem()){${opener}}
    const b=menuItem();if(!b||b.disabled)return false;b.click();return true})()`), "Pick " + item);
  await pick(`document.querySelector(${q(cardSel(spike.id))})?.querySelector('[data-task-more]')?.click();`, "[data-task-archive]");
  await until(async () => (await snapshot()).archivedTasks?.some((x) => x.id === spike.id), "Archive the spike");
  await until(() => value(`!document.querySelector(${q(cardSel(spike.id))}) && !!document.querySelector('.bd-toast [data-task-undo][data-id=${q(spike.id)}]')`),
    "The card leaves the board and the toast offers Undo");
  await act("board-filter", { filter: "archived" });
  await until(() => value(`!!document.querySelector('.bd-archived [data-archived-id=${q(spike.id)}] [data-task-restore]')`), "List it under Archived");
  await value(`document.querySelector('.bd-archived [data-archived-id=${q(spike.id)}] [data-task-restore]').click(); true`);
  await until(async () => (await snapshot()).tasks.some((x) => x.id === spike.id), "Restore the spike");
  await act("board-filter", { filter: "all" });
  await until(() => value(`!!document.querySelector(${q(cardSel(spike.id))})`), "The restored card is back on the board");
  step("archives a card from its menu, then restores it from Archived");

  await pick(`const row=document.querySelector(${q(cardSel(spike.id))});if(row){const r=row.getBoundingClientRect();
    row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}));}`, "[data-task-delete]");
  await until(() => value("!!document.querySelector('#modal[open] [data-dialog=task-delete] [data-task-confirm-delete]')"), "Open the Delete dialog");
  if (windows) assert.equal(await value("!!document.querySelector('#modal > #window-actions')?.matches(':popover-open')"), true, "caption buttons above the Delete dialog");
  await value("document.querySelector('#modal [data-task-confirm-delete]').click(); true");
  await until(async () => {
    const s = await snapshot();
    return !s.tasks.some((x) => x.id === spike.id) && !(s.archivedTasks || []).some((x) => x.id === spike.id);
  }, "Delete the spike");
  await until(() => value(`!document.querySelector('#modal').open && !document.querySelector(${q(cardSel(spike.id))})`), "Close the dialog and drop the card");
  await assert.rejects(invoke("task.get", { taskId: spike.id }), "the card is gone for good");
  step("deletes a card from the right-click menu after the confirm dialog");

  // ---- Unread counts, Needs you badge, taskbar overlay ----
  const counts = async () => (await invoke("unread.counts", { names: ["You"], taskIds: [card.id] })).tasks[card.id];
  assert.equal((await counts())?.unread ?? 0, 0, "a card seen for the first time starts read");
  board(["post", card.id, "--kind", "note", "--body", "@You the caption fix is ready for review"], reviewer.id);
  const unread = await until(async () => { const row = await counts(); return row?.unread === 1 && row; }, "Count the agent's post as unread");
  assert.equal(unread.mentions, 1, "an @You mention");
  await invoke("unread.mark", { taskId: card.id });
  assert.equal((await counts())?.unread ?? 0, 0, "marked read");
  // A question for you is a Needs you item: the title-bar chip shows the number.
  board(["ask", card.id, "--session", reviewer.id, "--for", "you", "--body", "ยืนยันขนาดปุ่ม caption ได้ไหม"], reviewer.id);
  await until(() => value("document.querySelector('#needs-chip .needs-chip .num')?.textContent === '1'"), "The Needs you chip shows 1");
  if (t.notifyLog) await until(async () => (await t.notifyLog()).badge === 1, "The badge follows Needs you");
  // The taskbar overlay (Windows) / dock badge (macOS) on the real window: set, then cleared.
  assert.deepEqual(await invoke("desktop.badge", { count: 3 }), { count: 3, label: "3" });
  assert.deepEqual(await invoke("desktop.badge", { count: 0 }), { count: 0, label: null });
  await invoke("desktop.badge", { count: 1 });
  step("counts unread and @mentions, shows the Needs you number and sets the taskbar badge");

  // ---- Settings › Notifications ----
  await act("settings-page", { id: "notifications" });
  await until(() => value("!!document.querySelector('#page .set-panel[data-settings-page=notifications]')"), "Open Settings › Notifications");
  const panel = await value(`(()=>{const p=document.querySelector('#page .set-panel[data-settings-page=notifications]');
    return {types:p.querySelectorAll('[data-act=notify-type][role=switch]').length, text:p.textContent,
      turn:p.querySelector('[data-act=notify-type][data-id=turn]')?.getAttribute('aria-checked'),
      badge:p.querySelector('[data-act=notify-badge]')?.getAttribute('aria-checked'),
      times:p.querySelectorAll('input[type=time]').length, test:!!p.querySelector('[data-act=notify-test]')}})()`);
  assert.equal(panel.types, 5, "one switch per notification type");
  assert.equal(panel.turn, "false", "finished turns are off by default");
  assert.equal(panel.badge, "true");
  assert.equal(panel.times, 2, "quiet hours from / until");
  assert.ok(panel.test, "Send test");
  if (windows) {
    assert.match(panel.text, /Taskbar badge/);
    assert.match(panel.text, /Windows notifications/);
  }
  await value("document.querySelector('#page [data-act=notify-type][data-id=turn]').click(); true");
  await until(() => value("document.querySelector('#page [data-act=notify-type][data-id=turn]')?.getAttribute('aria-checked') === 'true'"), "Turn on finished-turn notifications");
  assert.equal(await value("JSON.parse(localStorage.getItem('century-notify-v1')||'{}').types?.turn"), true, "saved on this device");
  await value("document.querySelector('#page [data-act=notify-test]').click(); true");
  const sent = await until(() => value("(()=>{const n=document.querySelector('#notice')?.textContent||'';return /Test notification sent|Too many notifications/.test(n)&&n})()"),
    "Send a test notification");
  assert.match(sent, /Test notification sent/, "the OS accepted the test notification");
  if (t.notifyLog) assert.ok((await t.notifyLog()).notes.some((n) => n.kind === "test"), "recorded the test notification");
  step("renders Settings › Notifications, saves a switch and sends a test notification");
}
