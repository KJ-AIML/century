// Wave 2 features on the packaged Windows window (W3): Ctrl K palette, task archive / delete,
// Settings › Notifications, unread counts and the taskbar badge (flows: ./wave2-flows.mjs).
// Same isolation as test-century-smoke.mjs: a throwaway APPDATA, board database and WebView2
// profile under the test folder, an offline Codex fixture, no real provider accounts, no relay.
//
//   node tests/windows/test-century-wave2.mjs [path\to\Century.exe]
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { wave2Flows } from "./wave2-flows.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const executable = path.resolve(process.argv[2] || path.join(here, "../../src-tauri/target/release/Century.exe"));
const boardBin = path.join(path.dirname(executable), process.platform === "win32" ? "century-board.exe" : "century-board");
const test = fs.mkdtempSync(path.join(process.env.CENTURY_TEST_OUTPUT || os.tmpdir(), "century-wave2-"));
const folder = path.join(test, "wave two");
const roaming = path.join(test, "roaming");
const db = path.join(test, "board.sqlite3");
const shim = path.join(roaming, "npm/node_modules/@openai/codex/bin");
fs.mkdirSync(shim, { recursive: true });
fs.mkdirSync(folder);
fs.copyFileSync(path.join(here, "century-provider-fixture.cjs"), path.join(shim, "codex.js"));
fs.accessSync(boardBin);

const port = await new Promise((resolve) => {
  const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); });
});
const env = {
  ...process.env,
  APPDATA: roaming,
  CENTURY_BOARD_DB: db,
  CENTURY_BOARD_BIN: boardBin,
  WEBVIEW2_USER_DATA_FOLDER: path.join(test, "webview"),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port,
};
delete env.CENTURY_SESSION_ID; delete env.CENTURY_RUN_ID; delete env.CENTURY_TASK_ID;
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
// The agent's side, as an agent runs it: century-board on the same board, as its own session.
function board(args, session) {
  try {
    return JSON.parse(execFileSync(boardBin, args, { env: { ...env, CENTURY_SESSION_ID: session }, encoding: "utf8", windowsHide: true, timeout: 20000 }));
  } catch (e) {
    throw Error("century-board " + args[0] + " failed: " + String(e.stderr || e.message).slice(0, 600));
  }
}

let socket;
let diagnose = async () => "(no window yet)";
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
  diagnose = () => value(`JSON.stringify({screen:document.body.dataset.screen, view:document.body.dataset.view, modal:document.querySelector('#modal')?.open,
    dialog:document.querySelector('#modal .modal-inner')?.dataset.dialog, error:document.querySelector('#modal-error')?.textContent,
    notice:document.querySelector('#notice')?.textContent, focus:document.activeElement?.id || document.activeElement?.tagName})`).catch(String);
  await send("Runtime.enable");

  await until(() => value("document.body.dataset.screen === 'desk' && !!document.querySelector('#page')"), "Open on the Desk", 30000);
  step("opens on the Desk");

  await wave2Flows({ value, send, invoke, act, until, step, board, folder, platform: process.platform });

  assert.deepEqual(errors, [], "No uncaught errors in the page");
  const closed = once(app, "exit", { signal: AbortSignal.timeout(12000) });
  // Back in the title bar after the palette and dialogs: the one visible caption close button.
  assert.equal(await value(`(()=>{const b=document.querySelector('#caption-slot > #window-actions:not([hidden]) [data-window=close]');
    if(!b||!b.getClientRects().length||document.querySelectorAll('[data-window=close]').length!==1)return false;
    setTimeout(()=>b.click(),50);return true})()`), true, "The caption close button is back in the title bar");
  const [code] = await closed;
  assert.equal(code, 0, "Closes cleanly from its own caption button");
  step("closes cleanly");
  console.log("PASS Century wave 2 test. Results in " + test);
} catch (error) {
  console.error("Century " + (app.exitCode === null ? "still running" : "exited with " + app.exitCode) + ": " + (error?.message || error));
  try { console.error("On screen: " + await Promise.race([diagnose(), sleep(5000).then(() => "(no answer from the window)")])); }
  catch (diagnosticError) { console.error("Window diagnostics unavailable: " + diagnosticError.message); }
  if (errors.length) console.error("Page errors: " + JSON.stringify(errors));
  throw error;
} finally {
  socket?.close();
  if (app.exitCode === null) app.kill();
}
