// End-to-end smoke test for the current Century desktop UI.
// Drives the packaged window over the WebView2 debugging port with an isolated
// board, an offline Codex fixture and a throwaway git checkout. No real
// provider accounts are used.
//
//   node tests/windows/test-century-smoke.mjs [path\to\Century.exe]
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const executable = path.resolve(process.argv[2] || path.join(here, "../../src-tauri/target/release/Century.exe"));
const test = fs.mkdtempSync(path.join(process.env.CENTURY_TEST_OUTPUT || os.tmpdir(), "century-smoke-"));
const checkout = path.join(test, "shop");
const roaming = path.join(test, "roaming");
const shim = path.join(roaming, "npm/node_modules/@openai/codex/bin");
fs.mkdirSync(shim, { recursive: true });
fs.mkdirSync(checkout);
fs.copyFileSync(path.join(here, "century-provider-fixture.cjs"), path.join(shim, "codex.js"));

// A real git checkout with one commit, so a session can get its own worktree.
const git = (...args) => execFileSync("git", ["-C", checkout, ...args], { windowsHide: true, encoding: "utf8" }).trim();
git("init", "-q");
git("config", "user.email", "qa@example.test");
git("config", "user.name", "QA");
fs.writeFileSync(path.join(checkout, "README.md"), "# shop\n");
git("add", ".");
git("commit", "-qm", "init");

const port = await new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const env = {
  ...process.env,
  APPDATA: roaming,
  CENTURY_BOARD_DB: path.join(test, "board.sqlite3"),
  WEBVIEW2_USER_DATA_FOLDER: path.join(test, "webview"),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port,
};
const app = spawn(executable, [], { env, cwd: test, windowsHide: true, stdio: ["ignore", "ignore", "inherit"] });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, message, limit = 15000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < limit) {
    if (app.exitCode !== null) throw Error("Century exited with " + app.exitCode + ": " + message);
    try { last = await fn(); if (last) return last; } catch (e) { last = String(e); }
    await sleep(120);
  }
  throw Error(message + " (last: " + JSON.stringify(last) + ")");
}

let socket;
let diagnose = () => {
  // WebView2 may fail before CDP opens. Report the native window or startup
  // dialog for this test process while it is still alive.
  return execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
    $ErrorActionPreference = 'Stop'
    $app = Get-Process -Id ${app.pid}
    Write-Output "Century pid=$($app.Id) session=$($app.SessionId) title=$($app.MainWindowTitle)"
    Get-CimInstance Win32_Process -Filter "ParentProcessId=$($app.Id)" | Select-Object -ExpandProperty Name
    Add-Type -AssemblyName UIAutomationClient
    $uia = [System.Windows.Automation.AutomationElement]
    $scope = [System.Windows.Automation.TreeScope]
    $owner = [System.Windows.Automation.PropertyCondition]::new($uia::ProcessIdProperty, $app.Id)
    $nativeText = [System.Windows.Automation.PropertyCondition]::new($uia::ControlTypeProperty, [System.Windows.Automation.ControlType]::Text)
    foreach ($win in $uia::RootElement.FindAll($scope::Children, $owner)) {
      Write-Output $win.Current.Name
      $win.FindAll($scope::Descendants, $nativeText) | Select-Object -First 12 | ForEach-Object { $_.Current.Name }
    }`], { windowsHide: true, timeout: 8000, encoding: "utf8" });
};
const errors = [];
const step = (name) => console.log("  ✓ " + name);
try {
  const page = await until(async () => {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return list.find((x) => x.type === "page" && x.webSocketDebuggerUrl && /tauri/.test(x.url));
  }, "Find the Century WebView", 30000);
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  let seq = 0;
  const pending = new Map();
  socket.onmessage = (event) => {
    const m = JSON.parse(event.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(Error(JSON.stringify(m.error))) : resolve(m.result);
    } else if (m.method === "Runtime.exceptionThrown") {
      errors.push(m.params.exceptionDetails?.exception?.description ?? m.params.exceptionDetails?.text);
    }
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params }));
  });
  const value = async (expr) => {
    const out = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (out.exceptionDetails) throw Error(out.exceptionDetails.exception?.description ?? out.exceptionDetails.text);
    return out.result.value;
  };
  const invoke = (op, payload = {}) => value(`window.__TAURI__.core.invoke('dispatch',${JSON.stringify({ op, payload })})`);
  const act = (action, data = {}) => value(`(()=>{const b=document.createElement('button');b.dataset.act=${JSON.stringify(action)};
    Object.assign(b.dataset,${JSON.stringify(data)});document.body.append(b);b.click();b.remove();return true})()`);
  const fill = (form, values) => value(`(()=>{const f=document.querySelector(${JSON.stringify(form)});
    for(const [k,v] of Object.entries(${JSON.stringify(values)})){const el=f.elements[k];
      if (k === 'codexRun') {
        // Choose the runner on the current form after changing provider, in the same
        // browser task as submit. A repaint between two CDP calls restores Terminal.
        const radio = Array.from(f.querySelectorAll('input[name=codexRun]')).find(r=>r.value===v);
        if (!radio || radio.disabled || !radio.getClientRects().length) throw Error('Codex runner is not available');
        radio.click();
        continue;
      }
      if(el.type==='checkbox'){el.checked=!!v}else{el.value=v}
      el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));}
    if (f.dataset.form === 'session') {
      const data = new FormData(f);
      if (!f.isConnected || f.dataset.mode !== 'managed' || data.get('provider') !== 'Codex' || data.get('codexRun') !== 'cards')
        throw Error('Expected the managed Codex cards runner before submitting Builder');
    }
    f.requestSubmit();return true})()`);
  const snapshot = () => invoke("snapshot");
  diagnose = () => value(`JSON.stringify({screen:document.body.dataset.screen, modal:document.querySelector('#modal')?.open,
    dialog:document.querySelector('#modal .modal-inner')?.dataset.dialog, error:document.querySelector('#modal-error')?.textContent,
    notice:document.querySelector('#notice')?.textContent})`).catch(String);
  await send("Runtime.enable");

  await until(() => value("document.body.dataset.screen === 'desk' && !!document.querySelector('#page')"), "Open on the Desk");
  step("opens on the Desk");

  // Project from a real folder, through the New project dialog.
  await act("new-project");
  await until(() => value("!!document.querySelector('#modal form[data-form=project]')"), "Open New project");
  await fill("#modal form[data-form=project]", { name: "Shop", path: checkout.replaceAll("\\", "/") });
  const project = await until(async () => (await snapshot()).workspaces.find((w) => w.name === "Shop"), "Create the project");
  // The app switches to a project created from its dialog; wait for that like a user would.
  await until(() => value("document.querySelector('.hm-head .home-place')?.textContent === 'Shop' && !document.querySelector('#modal').open"),
    "Show the new project's Home (R8)", 40000); // a cold first launch can be slow to finish the dialog
  step("creates a project from a folder and opens it");

  // A linked session to rename, mention and delete.
  const reviewer = await invoke("session.create", { workspaceId: project.id, provider: "Claude", mode: "linked", name: "Reviewer", locator: "QA terminal" });
  await until(() => value(`!!document.querySelector('.rail [data-act=session][data-id=${JSON.stringify(reviewer.id)}]')`), "Show the reviewer in the sidebar");

  // Task through the dialog, with the reviewer on it. The new card opens and its composer names it.
  await act("new-task");
  await until(() => value("!!document.querySelector('#modal form[data-form=task]')"), "Open New task");
  await value(`(()=>{for(const b of document.querySelectorAll('#modal input[name=participantIds]'))b.checked=true;return true})()`);
  await fill("#modal form[data-form=task]", { title: "Checkout flow", goal: "Smoke test card" });
  const task = await until(async () => (await snapshot()).tasks.find((t) => t.title === "Checkout flow"), "Create the task");
  await until(() => value(`document.querySelector('#message')?.form?.dataset.task === ${JSON.stringify(task.id)}`), "Open the new card");
  assert.equal(await value("document.querySelector('.composer-target strong')?.textContent"), "Checkout flow");
  assert.ok((await invoke("task.members", { taskId: task.id })).some((s) => s.id === reviewer.id), "The reviewer joined the card");
  step("creates a task, opens its card and names the card in the composer");

  // @mention: the picker lists people first, the post is addressed, and the chip renders.
  await value("document.querySelector('#message').focus()");
  await send("Input.insertText", { text: "@Rev" });
  await until(() => value("document.querySelector('#compose-shortcuts .shortcut-option.is-person')?.textContent.includes('Reviewer')"), "List the reviewer under @");
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await send("Input.insertText", { text: "please check the totals." });
  await until(() => value(`document.querySelector('[name=recipientId]').value === ${JSON.stringify(reviewer.id)}`), "Address the post from the mention");
  await value("document.querySelector('#message').form.requestSubmit()");
  await until(() => value(`[...document.querySelectorAll('#thread .mention')].some(m=>m.dataset.id===${JSON.stringify(reviewer.id)})`), "Render the mention chip");
  await until(() => value("document.querySelector('[name=recipientId]').value === ''"), "Reset the recipient after a mention post");
  step("@mention addresses the post, renders a chip and resets the recipient");

  // Right-click → Rename.
  const contextOn = (id) => value(`(()=>{const row=document.querySelector('.rail [data-act=session][data-id=${JSON.stringify(id)}]');
    const r=row.getBoundingClientRect();row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}));
    return [...document.querySelectorAll('.ctx-item')].map(b=>b.dataset.act)})()`);
  assert.deepEqual(await contextOn(reviewer.id), ["session", "rename-session", "toggle-session-checkpoint", "swap-open", "copy-session-id", "delete-session"]);
  await value("document.querySelector('.ctx-item[data-act=rename-session]').click()");
  await until(() => value("!!document.querySelector('#modal form[data-form=rename-session]')"), "Open Rename");
  await fill("#modal form[data-form=rename-session]", { name: "QA Reviewer" });
  await until(async () => (await snapshot()).sessions.some((s) => s.id === reviewer.id && s.name === "QA Reviewer"), "Rename the session");
  step("renames a session from the right-click menu");

  // Managed Codex with a first message and its own git worktree.
  await act("new-session");
  await until(() => value("!!document.querySelector('#modal form[data-form=session]')"), "Open New session");
  await value("document.querySelector('#modal [data-act=set-mode][data-mode=managed]')?.click()");
  await until(() => value("document.querySelector('#modal form[data-form=session]')?.dataset.mode === 'managed'"), "Choose In Century");
  // Codex defaults to Century's terminal; this smoke drives the no-terminal (app-server) runner.
  await fill("#modal form[data-form=session]", { provider: "Codex", name: "Builder", taskId: task.id, firstMessage: "Start on the checkout totals.", worktree: true, codexRun: "cards" });
  const builder = await until(async () => (await snapshot()).sessions.find((s) => s.name === "Builder"), "Start the managed session");
  assert.equal(builder.mode, "managed", "Builder must use the fixture app-server, not a terminal");
  assert.match(builder.branch, /^century\/builder-[0-9a-f]{6}$/);
  assert.ok(fs.existsSync(path.join(builder.worktree, "README.md")), "The worktree is a checkout of the project");
  assert.equal(git("-C", builder.worktree, "rev-parse", "--abbrev-ref", "HEAD"), builder.branch);
  const thread = await invoke("task.thread", { taskId: task.id });
  assert.ok(thread.some((m) => m.recipientId === builder.id && m.kind === "question" && m.body === "Start on the checkout totals."),
    "The first message is a question to the new session on its card");
  step("starts Codex with a first message on its own branch and worktree");

  // Write an uncommitted file inside Builder's worktree, preview it in Diff, commit via Century's UI modal, then Merge + Clean!
  fs.writeFileSync(path.join(builder.worktree, "totals.js"), "export const total = (a, b) => a + b;\n");
  await value(`document.querySelector('[data-act=worktree-refresh]')?.click(); true`);
  await until(() => value("document.querySelector('.worktree-panel')?.textContent.includes('1 uncommitted') && !!document.querySelector('[data-act=worktree-commit-dialog]') && document.querySelector('[data-act=worktree-merge-dialog]')?.disabled"),
    "Show 1 uncommitted, Commit changes button, and disabled Merge button", 15000);
  await value("document.querySelector('[data-act=worktree-diff]').click()");
  await until(() => value("document.querySelector('#modal .reader-source')?.textContent.includes('export const total') && document.querySelector('#modal .reader-source')?.textContent.includes('New untracked files')"),
    "Preview untracked worktree file inside the Reader diff modal", 15000);
  await value("document.querySelector('#modal [data-act=close-modal]').click()");
  await until(() => value("!document.querySelector('#modal').open"), "Close diff reader");
  await value("document.querySelector('[data-act=worktree-commit-dialog]').click()");
  await until(() => value("!!document.querySelector('#modal form[data-form=worktree-commit]')"), "Open Worktree Commit dialog");
  await fill("#modal form[data-form=worktree-commit]", { message: "feat: add totals helper" });
  await until(() => value("document.querySelector('.worktree-panel')?.textContent.includes('+1 commit') && !document.querySelector('[data-act=worktree-merge-dialog]')?.disabled"),
    "Commit inside worktree and enable Merge into main", 15000);
  await value("document.querySelector('[data-act=worktree-merge-dialog]').click()");
  await until(() => value("!!document.querySelector('#modal form[data-form=worktree-merge]')"), "Open Worktree Merge dialog");
  await value("document.querySelector('#modal form[data-form=worktree-merge]').requestSubmit()");
  await until(() => fs.existsSync(path.join(checkout, "totals.js")), "Merge worktree commit into main checkout", 15000);
  await until(async () => !(await snapshot()).sessions.find((s) => s.id === builder.id)?.worktree, "Clear worktree link after merge + remove", 15000);
  assert.equal(fs.existsSync(builder.worktree), false, "Merged worktree folder is cleanly removed");
  step("previews untracked diff, commits via UI, merges into main, and removes worktree cleanly");

  // Right-click → Delete. The session leaves every roster; its card stays.
  // Open the menu and pick Delete in one step: a repaint, scroll or blur closes the menu between two
  // CDP calls (seen on Server 2022 right after the merge notice), so retry until the item is there.
  await until(async () => (await contextOn(reviewer.id)).includes("delete-session") &&
    value("(()=>{const b=document.querySelector('.ctx-item[data-act=delete-session]');if(!b)return false;b.click();return true})()"), "Pick Delete from the right-click menu");
  await until(() => value("!!document.querySelector('#modal [data-act=confirm-delete-session]')"), "Open Delete");
  await value("document.querySelector('#modal [data-act=confirm-delete-session]').click()");
  await until(async () => !(await snapshot()).sessions.some((s) => s.id === reviewer.id), "Delete the session");
  await until(() => value(`!document.querySelector('.rail [data-act=session][data-id=${JSON.stringify(reviewer.id)}]')`), "Remove it from the sidebar");
  assert.ok((await invoke("task.thread", { taskId: task.id })).some((m) => m.recipientId === reviewer.id), "Its conversation history stays");
  step("deletes a session but keeps its history");

  // The accent survives a Dark/Light switch (the seven templates were retired in the rework, R2;
  // the accent is the per-user choice that must not revert to the startup value).
  await act("set-accent-color", { id: "emerald" });
  for (const mode of ["dark", "light"]) {
    await value(`(()=>{const p=document.getElementById('appearance');p.value=${JSON.stringify(mode)};p.dispatchEvent(new Event('change',{bubbles:true}));return true})()`);
    await until(() => value(`document.documentElement.dataset.theme === ${JSON.stringify(mode)}`), "Switch to " + mode);
    assert.equal(await value("document.documentElement.dataset.accentColor"), "emerald", "Accent kept in " + mode);
  }
  step("keeps the chosen accent across Dark and Light");

  await act("open-group-chat", {id:project.id});
  const team = await until(async () => (await snapshot()).tasks.find(t =>
    t.workspaceId === project.id && /team group chat/i.test(t.title)), "Open the project group chat");
  await until(() => value(`document.querySelector('#message')?.form?.dataset.task === ${JSON.stringify(team.id)}`), "Show the existing team conversation");
  await act("manage-members", {id:team.id});
  await until(() => value("!!document.querySelector('#modal form[data-form=team-join]')"), "Show remote membership actions");
  assert.equal(await value("document.querySelector('#modal [data-act=team-invite]').dataset.id"), team.id);
  const eligible = (await snapshot()).sessions.filter(p =>
    p.workspaceId === project.id && p.mode !== "sample" && !p.roomPeer).map(p => p.id).sort();
  const choices = await value("Array.from(document.querySelector('#modal [name=sessionId]').options, o=>o.value).filter(Boolean).sort()");
  assert.deepEqual(choices, eligible);
  assert.ok(choices.includes(builder.id), "An existing real Codex session can join the group");
  await act("close-modal");
  assert.equal(await value("document.querySelector('#message').form.dataset.task"), team.id);
  step("invites another device and offers this project's sessions through the team member dialog");

  assert.deepEqual(errors, [], "No uncaught errors in the page");
  const closed = once(app, "exit", { signal: AbortSignal.timeout(12000) });
  // The real, visible caption close button (in the title bar's caption slot, not a dialog). Click it
  // after this evaluate returns: closing the window can drop the CDP reply ("target closed").
  assert.equal(await value(`(()=>{const b=document.querySelector('#caption-slot > #window-actions:not([hidden]) [data-window=close]');
    if(!b||!b.getClientRects().length||document.querySelectorAll('[data-window=close]').length!==1)return false;
    setTimeout(()=>b.click(),50);return true})()`), true, "The caption close button is the only one and is visible");
  const [code] = await closed;
  assert.equal(code, 0, "Closes cleanly from its own caption button");
  step("closes cleanly");
  console.log("PASS Century smoke test. Results in " + test);
} catch (error) {
  console.error("Century " + (app.exitCode === null ? "still running" : "exited with " + app.exitCode) + ": " + (error?.message || error));
  // Bounded: once the window is gone, CDP never answers and an unbounded await hides the error.
  try { console.error("On screen: " + await Promise.race([diagnose(), sleep(5000).then(() => "(no answer from the window)")])); }
  catch (diagnosticError) { console.error("Window diagnostics unavailable: " + diagnosticError.message); }
  if (errors.length) console.error("Page errors: " + JSON.stringify(errors));
  throw error;
} finally {
  socket?.close();
  if (app.exitCode === null) app.kill();
  try { execFileSync("git", ["-C", checkout, "worktree", "prune"], { windowsHide: true }); } catch {}
}
