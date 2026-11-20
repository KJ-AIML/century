import assert from "node:assert/strict";
import { spawn, execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { measure } from "./century-window-timing.mjs";
import { exerciseCommandCenter } from "./command-center.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const exeArgument = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const executable = path.resolve(
  exeArgument || path.join(here, "../../src-tauri/target/release/Century.exe"),
);
const cli = path.join(path.dirname(executable), "century-board.exe");
const results = process.env.CENTURY_TEST_OUTPUT || os.tmpdir();
fs.mkdirSync(results, { recursive: true });
const test = fs.mkdtempSync(path.join(results, "century-native-test-"));
const checkout = path.join(test, "checkout");
const roaming = path.join(test, "roaming");
const shim = path.join(roaming, "npm/node_modules/@openai/codex/bin");
fs.mkdirSync(shim, { recursive: true });
fs.mkdirSync(checkout);
fs.copyFileSync(
  path.join(here, "century-provider-fixture.cjs"),
  path.join(shim, "codex.js"),
);
const listener = net.createServer();
await new Promise((r) => listener.listen(0, "127.0.0.1", r));
const port = listener.address().port;
await new Promise((r) => listener.close(r));
const env = {
  ...process.env,
  APPDATA: roaming,
  CENTURY_BOARD_DB: path.join(test, "board.sqlite3"),
  WEBVIEW2_USER_DATA_FOLDER: path.join(test, "webview"),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
    "--remote-debugging-address=127.0.0.1 --remote-debugging-port=" + port,
};
if (process.argv.includes("--native-terminals")) {
  const bin = path.join(test, "native-tools");
  fs.mkdirSync(bin);
  execFileSync(
    "rustc",
    [
      path.join(here, "native-terminal.rs"),
      "--crate-name",
      "terminal_fixture",
      "-o",
      path.join(bin, "claude.exe"),
    ],
    { cwd: test, windowsHide: true },
  );
  fs.copyFileSync(path.join(bin, "claude.exe"), path.join(bin, "grok.exe"));
  const pathKey = Object.keys(env).find((k) => k.toLowerCase() === "path");
  env[pathKey] = bin + path.delimiter + env[pathKey];
}
const shell = spawn(executable, [], {
  env,
  cwd: test,
  windowsHide: true,
  stdio: "ignore",
});
let spawnError;
shell.on("error", (e) => {
  spawnError = e;
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, message, limit = 12000) {
  const start = Date.now();
  let last;
  while (Date.now() - start < limit) {
    if (spawnError) throw spawnError;
    if (shell.exitCode !== null)
      throw Error("Desktop exited with " + shell.exitCode + ": " + message);
    try {
      last = await fn();
      if (last) return last;
    } catch (e) {
      last = String(e);
    }
    await sleep(120);
  }
  throw Error(message + " (last: " + JSON.stringify(last) + ")");
}
let socket;
try {
  const page = await until(
    async () => {
      const list = await (
        await fetch("http://127.0.0.1:" + port + "/json/list")
      ).json();
      return list.find(
        (x) =>
          x.type === "page" &&
          x.webSocketDebuggerUrl &&
          /tauri\.localhost|tauri:\/\//.test(x.url),
      );
    },
    "Find the packaged Century webview",
    30000,
  );
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  const pending = new Map(),
    errors = [];
  let seq = 0;
  socket.addEventListener("message", (event) => {
    const m = JSON.parse(event.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      if (m.error) reject(Error(JSON.stringify(m.error)));
      else resolve(m.result);
    } else if (m.method === "Runtime.exceptionThrown")
      errors.push(
        m.params.exceptionDetails?.exception?.description ??
          m.params.exceptionDetails?.text,
      );
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });
  const value = async (expr) => {
    const out = await send("Runtime.evaluate", {
      expression: expr,
      returnByValue: true,
      awaitPromise: true,
    });
    if (out.exceptionDetails)
      throw Error(
        out.exceptionDetails.exception?.description ??
          out.exceptionDetails.text,
      );
    return out.result.value;
  };
  const invoke = (op, payload = {}) =>
    value(
      "window.__TAURI__.core.invoke('dispatch'," +
        JSON.stringify({ op, payload }) +
        ")",
    );
  const click = (selector) =>
    value(
      "(()=>{const el=document.querySelector(" +
        JSON.stringify(selector) +
        "); if(!el)throw Error('missing button');el.click();return true})()",
    );
  const clickWhen = async (s) => {
    await until(
      () => value("!!document.querySelector(" + JSON.stringify(s) + ")"),
      "Find " + s,
    );
    await click(s);
  };
  const board = (args) =>
    execFileSync(cli, args, {
      encoding: "utf8",
      cwd: checkout,
      env,
      windowsHide: true,
    }).trim();
  const boardWait = async (sessionId, after) => {
    const result = await promisify(execFile)(cli, ["wait", sessionId, "--after", String(after), "--timeout", "12"], {
      cwd: checkout, env, windowsHide: true, encoding: "utf8", timeout: 17000,
    });
    return JSON.parse(result.stdout);
  };
  async function pointerClick(selector) {
    const point = await value(`(() => {const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return {x:r.x+r.width/2, y:r.y+r.height/2};})()`);
    await send("Input.dispatchMouseEvent", {type:"mouseMoved", ...point});
    await send("Input.dispatchMouseEvent", {type:"mousePressed", button:"left", clickCount:1, ...point});
    await send("Input.dispatchMouseEvent", {type:"mouseReleased", button:"left", clickCount:1, ...point});
  }
  await send("Runtime.enable");
  await until(() => value("document.querySelector('#page .portfolio h1')?.textContent === 'Projects'"),
    "Start in the global Projects view on a fresh board");
  const before = await invoke("snapshot");
  assert.equal(before.workspaces.find((s) => s.id === "sample").sample, true);
  const capture = async (name) => {
    const shot = await send("Page.captureScreenshot", {format: "png", fromSurface: true});
    fs.writeFileSync(path.join(test, name + ".png"), Buffer.from(shot.data, "base64"));
  };
  const motionCapture = process.argv.includes("--capture-motion");
  await clickWhen('#page [data-act="switch-workspace"][data-id="sample"]');
  async function recordReview() {
    const dir = path.join(test, "motion");
    fs.mkdirSync(dir);
    const start = Date.now();
    for (let frame = 0; frame < 54; frame++) {
      await sleep(Math.max(0, start + frame * 100 - Date.now()));
      await capture("motion/frame-" + String(frame).padStart(3, "0"));
    }
  }
  await until(() => value("!!document.querySelector('.attention-card[data-active]')"), "Show the sample request");
  await until(() => value("!document.querySelector('#window-actions').hidden"), "Show the integrated window controls");
  const restoredWidth = await value("innerWidth");
  await pointerClick('[data-window="maximize"]');
  await until(() => value("window.__TAURI__.window.getCurrentWindow().isMaximized()"), "Maximize the real Windows window from its caption button");
  await until(() => value("document.querySelector('[data-window=maximize]').getAttribute('aria-label') === 'Restore down'"), "Update the restore control");
  await pointerClick('[data-window="maximize"]');
  await until(() => value("window.__TAURI__.window.getCurrentWindow().isMaximized().then(v => !v)"), "Restore the real window");
  await until(() => value("innerWidth === " + restoredWidth + " && document.querySelector('[data-window=maximize]').title === 'Maximize'"),
    "Finish restoring the WebView geometry before clicking Minimize");
  const fixtureHandle = Number(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    "(Get-Process -Id " + shell.pid + ").MainWindowHandle.ToInt64()"], {windowsHide:true, encoding:"utf8"}).trim());
  assert.ok(fixtureHandle, "Find the fixture's native window before minimizing");
  const iconCheck = execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-File",
    path.join(here, "test-century-icon.ps1"), "-CenturyProcessId", String(shell.pid),
    "-Executable", executable, "-ReferenceIco", path.resolve(here, "../../src-tauri/icons/icon.ico")],
    {windowsHide:true, encoding:"utf8"});
  console.log(iconCheck.trim());
  await value("document.querySelector('[data-window=minimize]').addEventListener('click',()=>window.minimizeClicked=true,{once:true})");
  await pointerClick('[data-window="minimize"]');
  assert.equal(await value("window.minimizeClicked"), true, "The pointer reached the minimize button");
  execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
    $ErrorActionPreference = 'Stop'
    Add-Type -Namespace CenturyTest -Name Caption -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr window);
[System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool ShowWindowAsync(System.IntPtr window, int command);
'@
    $fixtureWindow = [IntPtr]${fixtureHandle}
    for ($n=0; $n -lt 20 -and -not [CenturyTest.Caption]::IsIconic($fixtureWindow); $n++) { Start-Sleep -Milliseconds 40 }
    if (-not [CenturyTest.Caption]::IsIconic($fixtureWindow)) { throw "The test window did not minimize (HWND $fixtureWindow)" }
    [CenturyTest.Caption]::ShowWindowAsync($fixtureWindow, 9) | Out-Null`], {windowsHide:true});
  await until(() => value("!document.hidden"), "Bring the minimized test window back");
  const portraits = await value(`Promise.all(['codex','claude','grok','other'].map(async provider => {
    const img=new Image(); img.src='assets/terminals/'+provider+'.webp'; await img.decode();
    const canvas=document.createElement('canvas'); canvas.width=canvas.height=24;
    const ctx=canvas.getContext('2d'); ctx.drawImage(img,0,0,24,24);
    const pixels=ctx.getImageData(0,0,24,24).data;
    return [img.naturalWidth,img.naturalHeight,pixels[3],pixels[(12*24+12)*4+3]];
  }))`);
  for (const [width,height,corner,center] of portraits) {
    assert.equal(width,384); assert.equal(height,384); assert.ok(corner<16 && center>240);
  }
  const mediaMotion = (preference) => send("Emulation.setEmulatedMedia", {
    features: [{name: "prefers-reduced-motion", value: preference}],
  });
  const motionState = (state) => until(
    () => value("document.documentElement.dataset.motion === " + JSON.stringify(state)), "Apply " + state + " motion preference");
  await mediaMotion("no-preference");
  await motionState("on");
  const emulateColors = (scheme) => send("Emulation.setEmulatedMedia", {
    features: [{name: "prefers-color-scheme", value: scheme}],
  });
  async function chooseAppearance(choice) {
    await value(`(() => {
      const picker = document.getElementById('appearance');
      picker.value = ${JSON.stringify(choice)};
      picker.dispatchEvent(new Event('change', {bubbles: true}));
    })()`);
  }
  const expectAppearance = (choice, scheme) => until(() => value(`(() => {
    const root = document.documentElement;
    const picker = document.getElementById('appearance');
    return picker?.value === ${JSON.stringify(choice)} &&
      getComputedStyle(root).colorScheme === ${JSON.stringify(scheme)} &&
      getComputedStyle(root).backgroundColor === ${JSON.stringify(scheme === "dark" ? "rgb(25, 26, 27)" : "rgb(252, 252, 251)")};
  })()`), "Show " + scheme + " for " + choice + " appearance");
  await emulateColors("light");
  await expectAppearance("dark", "dark");
  await chooseAppearance("light");
  await emulateColors("dark");
  await expectAppearance("light", "light");
  const previousLoad = await value("performance.timeOrigin");
  await send("Page.reload", {ignoreCache: true});
  await until(() => value("performance.timeOrigin !== " + previousLoad + " && !!document.querySelector('#page .portfolio')"), "Reopen Projects after viewing a workspace");
  await expectAppearance("light", "light");
  await clickWhen('#page [data-act="switch-workspace"][data-id="sample"]');
  await until(() => value("!!document.querySelector('.attention-card[data-active]')"), "Return to the sample request in the saved appearance");
  await capture("light-overview");
  await chooseAppearance("system");
  await expectAppearance("system", "dark");
  await emulateColors("light");
  await expectAppearance("system", "light");
  await emulateColors("dark");
  await expectAppearance("system", "dark");
  await chooseAppearance("dark");
  await emulateColors("light");
  await expectAppearance("dark", "dark");
  await mediaMotion("no-preference");
  assert.equal(await value("document.fonts.ready.then(() => [...document.fonts].some(f => f.family.replaceAll('\"','') === 'Century Geist' && f.status === 'loaded'))"), true);
  await until(() => value(`(() => {
    const rows = [...document.querySelectorAll('.channel')];
    return rows.length === 3 && rows.every(row => row.querySelectorAll('.history-plot i').length === 12) &&
      rows.some(row => row.querySelector('.channel-state').textContent === 'Needs your approval') &&
      rows.some(row => row.querySelector('.channel-state').textContent === 'Turn finished');
  })()`), "Show recorded activity beside plain session states");
  assert.equal(await value("document.querySelectorAll('.channel canvas').length"), 0);
  await clickWhen('[data-act="quick-start"]');
  await until(() => value("document.querySelector('#modal').open && document.querySelector('.guide-steps')?.children.length === 3"), "Show the three working steps");
  await clickWhen('#modal [data-act="new-workspace"]');
  await until(() => value("!!document.querySelector('#modal [data-form=workspace]')"), "Open a real workspace from the quick start");
  await clickWhen('#modal [data-act="close-modal"]');
  const shownQuestion = await value("document.querySelector('.open-conversation').dataset.at");
  await clickWhen('.open-conversation');
  await until(() => value("document.activeElement.dataset.message === " + JSON.stringify(shownQuestion)), "Open the precise exchange shown on the overview");
  await clickWhen('[data-act="close-sheet"]');
  const scan = "getComputedStyle(document.querySelector('.channel[data-state=working] .channel-state .light'), '::after').animationName";
  assert.equal(await value(scan), "working-pulse");
  await clickWhen("[data-act=motion]");
  await motionState("off");
  assert.equal(await value(scan), "none");
  await clickWhen("[data-act=motion]");
  await motionState("on");
  await clickWhen(".rail-group summary");
  assert.equal(await value("document.querySelector('.rail-group').open"), false);
  await clickWhen(".rail-group summary");
  const feedRows = () => value("document.querySelectorAll('.updates-list .activity-row').length");
  const allPosts = await feedRows();
  await clickWhen("[data-filter=questions]");
  assert.ok(await feedRows() < allPosts);
  assert.equal(await value("[...document.querySelectorAll('.updates-list .activity-row')].every(row => row.querySelector('.event-icon.question'))"), true);
  await clickWhen("[data-filter=all]");
  assert.equal(await feedRows(), allPosts);
  assert.match(await value("document.querySelector('.request-excerpt').textContent"), /cargo test/);
  assert.ok(await value("[...document.querySelectorAll('.activity-route')].some(el=>/Claude 1|Codex 1|Grok 1/.test(el.textContent))"));
  await sleep(1300);
  await capture("overview");
  await pointerClick('.channel[data-id="sample-tests"]');
  await until(() => value("document.querySelector('#logs')?.dataset.scroll === 'log-sample-tests' && !!document.querySelector('.log-row')"),
    "Open the terminal transcript from the workspace activity strip");
  assert.match(await value("document.querySelector('.console-heading').innerText"), /Codex 1/);
  assert.match(await value("document.querySelector('.console-byline').innerText"), /Waiting/);
  assert.match(await value("document.querySelector('.hero-terminal').getAttribute('src')"), /terminals\/codex.webp/);
  await capture("sessions");
  await pointerClick('.console-board .peer-post');
  await until(() => value("document.querySelector('#sheet').open && !!document.querySelector('#thread .message')"), "Read the full task conversation from this session");
  await until(() => value("document.querySelector('#sheet #window-actions')?.matches(':popover-open')"), "Keep the Windows caption available above the task drawer");
  assert.equal(await value("document.querySelector('#sheet [data-act=close-sheet]').getBoundingClientRect().top >= 48"), true);
  await clickWhen('[data-act="close-sheet"]');
  await clickWhen('.switch-session');
  await until(() => value("document.querySelector('#modal #window-actions')?.matches(':popover-open')"), "Keep the Windows caption available above the session switcher");
  await clickWhen('#modal [data-act="session"][data-id="sample-review"]');
  await until(() => value("document.querySelector('.console-heading h1')?.textContent.includes('Grok')"), "Switch terminal from the full roster");
  await clickWhen('#nav [data-view="overview"]');
  await mediaMotion("reduce");
  await motionState("off");
  assert.equal(await value("getComputedStyle(document.querySelector('[data-beam]')).animationName"), "none");
  assert.equal(await value(scan), "none");
  for (const width of [840, 1100]) {
    await send("Emulation.setDeviceMetricsOverride", {width, height: 650, deviceScaleFactor: 1, mobile: false});
    assert.equal(await value(`(() => {
      const page = document.querySelector('#page');
      const button = page.querySelector('.attention-button').getBoundingClientRect();
      const rows = [...page.querySelectorAll('.channel')];
      const rail = document.querySelector('.rail');
      const root = document.documentElement;
      const withinPage = el => el.getBoundingClientRect().right <= page.getBoundingClientRect().right + 1;
      return root.scrollHeight <= root.clientHeight + 1 && page.scrollWidth <= page.clientWidth + 1 &&
        button.right <= innerWidth && button.left >= 0 && rows.every(withinPage) &&
        withinPage(page.querySelector('.exchange-preview')) && rail.scrollWidth <= rail.clientWidth + 1;
    })()`), true, "Overview fits the Windows viewport at " + width + "px");
  }
  await send("Emulation.clearDeviceMetricsOverride");
  await mediaMotion("no-preference");
  await motionState("on");
  await clickWhen('.updates-list [data-act="task"][data-id="sample-retry"]');
  await until(() => value("document.querySelector('#sheet').open && !!document.querySelector('#thread .message')"),
    "Open the conversation from the addressed board post");
  await clickWhen('[data-act="close-sheet"]');
  const recording = motionCapture && recordReview();
  if (recording) await sleep(1250);
  await clickWhen('[data-act="request"][data-id="sample-approval"]');
  if (recording) await sleep(1550);
  await clickWhen('[data-act="answer"][data-allow="yes"]');
  await until(
    async () =>
      (await invoke("snapshot")).requests.find(
        (r) => r.id === "sample-approval",
      )?.status === "resolved",
    "Resolve sample approval from its dialog",
  );
  await until(() => value("!!document.querySelector('.queue-clear') && !document.querySelector('[data-beam]')"),
    "Clear the attention treatment once the response is delivered");
  await until(() => value("document.querySelector('.channel[data-id=sample-tests] .channel-state')?.textContent === 'Turn finished'"),
    "Show that the demo turn ended after its approval");
  if (recording) await recording;
  await capture("overview-clear");
  await clickWhen('[data-act="nav"][data-view="board"]');
  await until(() => value("document.querySelectorAll('.kanban .column').length === 4"), "Render the task board");
  await until(() => value("document.querySelector('#notice').hidden"), "Finish showing the approval receipt");
  await capture("board");
  const taskIds = (selector) => value("[...document.querySelectorAll(" + JSON.stringify(selector) + ")].map(el=>el.dataset.id).sort()");
  const cardIds = await taskIds(".kanban .task-card");
  await clickWhen('[data-act="board-layout"][data-layout="list"]');
  assert.deepEqual(await taskIds(".board-list-row"), cardIds);
  await capture("list");
  await clickWhen('.board-list-row[data-id="sample-retry"]');
  await until(() => value("document.querySelector('#sheet').open && !!document.querySelector('[data-form=message]')"), "Open a board conversation from the list");
  await clickWhen('[data-act="close-sheet"]');
  await clickWhen('[data-act="board-layout"][data-layout="board"]');
  await clickWhen('[data-act="task"][data-id="sample-retry"]');
  await until(
    () =>
      value(
        "document.querySelector('#sheet').open && !!document.querySelector('[data-form=message]')",
      ),
    "Open the task’s thread",
  );
  await until(
    () => value("!!document.querySelector('#thread [data-act=jump-question]')"),
    "Show a peer's answer linked to its original question",
  );
  const sampleMembers = await value(
    "document.querySelector('.task-members').innerText",
  );
  for (const peer of ["Claude 1", "Codex 1", "Grok 1"])
    assert.ok(sampleMembers.includes(peer));
  await value(
    "Promise.all(document.querySelector('#sheet').getAnimations().map(a=>a.finished)).then(()=>true)",
  );
  await capture("conversation");
  const questionId = await value(
    "document.querySelector('#thread [data-act=reply-question]').dataset.id",
  );
  await clickWhen('#thread [data-act="reply-question"]');
  await until(
    () =>
      value(
        "document.querySelector('[data-form=message]')?.dataset.reply === " +
          JSON.stringify(questionId),
      ),
    "Address the answer to the selected question",
  );
  await value(
    "(()=>{const f=document.querySelector('[data-form=message]'); f.elements.body.value='I checked both paths in the same checkout.';f.elements.body.dispatchEvent(new Event('input',{bubbles:true}));f.requestSubmit();})()",
  );
  await until(
    async () =>
      (await invoke("task.thread", { taskId: "sample-retry" })).some(
        (m) => m.replyTo === questionId && m.author === "You" && !m.sessionId,
      ),
    "Store an attributable reply from the packaged composer",
  );
  await until(
    () => value("!document.querySelector('[data-form=message]').dataset.reply"),
    "Return to the normal task composer",
  );
  await value(
    "(()=>{const f=document.querySelector('[data-form=message]');f.elements.body.value='Native UI message smoke check';f.elements.body.dispatchEvent(new Event('input',{bubbles:true}));f.requestSubmit();})()",
  );
  await until(
    async () =>
      (await invoke("task.thread", { taskId: "sample-retry" })).some(
        (m) => m.body === "Native UI message smoke check",
      ),
    "Post using the thread composer",
  );
  await clickWhen('[data-act="close-sheet"]');
  await clickWhen('[data-act="new-workspace"]');
  await value(
    "(()=>{const f=document.querySelector('[data-form=workspace]');f.elements.path.value=" +
      JSON.stringify(checkout) +
      ";f.elements.name.value='Integration workspace';f.requestSubmit();})()",
  );
  const ws = await until(
    async () =>
      (await invoke("snapshot")).workspaces.find(
        (x) => x.name === "Integration workspace",
      ),
    "Open a real local workspace from the UI",
  );
  await until(() => value("document.querySelector('.getting-started h2')?.textContent === 'Start a session in this folder'"),
    "Explain how to start in an empty real checkout");
  await clickWhen('.getting-started [data-act="new-session"]');
  await clickWhen('#modal [data-act="set-mode"][data-mode="native"]');
  assert.deepEqual(await value("[...document.querySelector('#modal select[name=provider]').options].map(option=>option.value)"), ["Claude", "Grok"]);
  await clickWhen('#modal [data-act="close-modal"]');
  const task = await invoke("task.create", {
    workspaceId: ws.id,
    title: "One retry, one job",
    goal: "Verify a stable job ID across attempts",
  });
  const make = (name, mode, provider) =>
    invoke("session.create", {
      workspaceId: ws.id,
      name,
      mode,
      provider,
      taskId: task.id,
      locator: "Existing IDE · Terminal 2",
    });
  const a = await make("", "managed", "Codex"),
    b = await make("", "managed", "Codex"),
    linked = await make("Claude 1", "linked", "Claude");
  assert.equal(a.name, "Codex 1");
  assert.equal(b.name, "Codex 2");
  await until(
    async () => {
      const s = (await invoke("snapshot")).sessions;
      return [a, b].every((x) =>
        s.some((y) => y.id === x.id && y.status === "ready"),
      );
    },
    "Start two independent managed providers in one checkout",
    18000,
  );
  const boardJson = (...args) => JSON.parse(board(args));
  const team = boardJson("members", task.id)
    .map((row) => row.id)
    .sort();
  assert.deepEqual(team, [a.id, b.id, linked.id].sort());
  const second = await invoke("task.create", {
    workspaceId: ws.id,
    title: "Second shared task",
    participantIds: [a.id, linked.id],
  });
  boardJson("join", second.id, "--session", b.id);
  boardJson("leave", second.id, "--session", linked.id);
  assert.deepEqual(
    boardJson("members", second.id)
      .map((x) => x.id)
      .sort(),
    [a.id, b.id].sort(),
  );
  assert.equal(
    (await invoke("snapshot")).sessions.find((x) => x.id === a.id).taskId,
    task.id,
  );
  const dormantPeer = await invoke("session.create", {
    workspaceId: ws.id,
    name: "Grok 1",
    mode: "linked",
    provider: "Grok",
    locator: "Existing terminal",
  });
  const lastSeq = (id) => boardJson("inbox", id).at(-1)?.seq || 0;
  const cursor = lastSeq(linked.id);
  const awaitingNote = boardWait(linked.id, cursor);
  const note = boardJson(
    "post",
    task.id,
    "--session",
    a.id,
    "--body",
    "The checkout has a reproducible lost acknowledgement.",
  );
  assert.ok((await awaitingNote).some((m) => m.id === note.id));
  assert.ok(boardJson("inbox", b.id).some((m) => m.id === note.id));
  assert.ok(!boardJson("inbox", dormantPeer.id).some((m) => m.id === note.id));
  assert.ok(!boardJson("inbox", a.id).some((m) => m.id === note.id));
  assert.deepEqual(
    boardJson(
      "wait",
      linked.id,
      "--after",
      String(lastSeq(linked.id)),
      "--timeout",
      "0",
    ),
    [],
  );
  fs.writeFileSync(
    path.join(checkout, "job-policy.txt"),
    "Reuse the same job ID for both attempts.\n",
  );
  fs.writeFileSync(
    path.join(checkout, "retry-note.txt"),
    "Pick a new ID on each attempt.\n",
  );
  await invoke("session.send", {
    sessionId: a.id,
    runId: a.runId,
    text:
      "FIXTURE ASK PEER " + JSON.stringify({ taskId: task.id, peerId: b.id }),
  });
  await until(
    async () =>
      (await invoke("task.thread", { taskId: task.id })).some(
        (m) =>
          m.kind === "decision" &&
          m.sessionId === a.id &&
          m.body.includes("peer's evidence"),
      ),
    "Two separate provider processes ask, reply and revise the shared checkout through the board",
    18000,
  );
  const thread = await invoke("task.thread", { taskId: task.id });
  const question = thread.find(
    (m) =>
      m.kind === "question" && m.sessionId === a.id && m.recipientId === b.id,
  );
  const response = thread.find(
    (m) => m.replyTo === question?.id && m.sessionId === b.id,
  );
  assert.equal(response.recipientId, a.id);
  assert.match(response.body, /job-policy\.txt/);
  assert.equal(thread.filter((m) => m.replyTo === question.id).length, 1);
  assert.match(
    fs.readFileSync(path.join(checkout, "retry-note.txt"), "utf8"),
    /Reuse the same job ID/,
  );
  assert.ok(
    !boardJson("inbox", linked.id).some(
      (m) => m.id === question.id || m.id === response.id,
    ),
  );
  await until(
    async () =>
      (await invoke("snapshot")).sessions
        .filter((s) => s.id === a.id || s.id === b.id)
        .every((s) => s.status === "review"),
    "Finish both peer turns",
  );
  console.log(
    "PASS Two same-provider sessions exchanged an anchored reply and revised a shared file. A third tool received the team note.",
  );
  assert.match(board(["context", task.id]), /Reuse the same job ID/);
  await invoke("session.send", {
    sessionId: a.id,
    runId: a.runId,
    text: "Check the retry case",
  });
  await invoke("session.send", {
    sessionId: b.id,
    runId: b.runId,
    text: "Check the same action on my separate run",
  });
  const requests = await until(async () => {
    const r = (await invoke("snapshot")).requests.filter(
      (x) => [a.id, b.id].includes(x.sessionId) && x.status === "pending",
    );
    return r.length === 2 && r;
  }, "Show two requests with identical provider IDs on independent runs");
  const ra = requests.find((r) => r.sessionId === a.id),
    rb = requests.find((r) => r.sessionId === b.id);
  assert.equal(ra.providerKey, rb.providerKey);
  const held = boardJson(
    "post",
    task.id,
    "--session",
    linked.id,
    "--to",
    a.id,
    "--kind",
    "question",
    "--body",
    "Can you confirm the job ID from the shared file?",
  );
  const queued = (await invoke("task.thread", { taskId: task.id })).find(
    (m) => m.id === held.id,
  );
  assert.equal(queued.queuedCount, 1);
  assert.equal(queued.deliveredCount, 0);
  const awaitingReply = boardWait(linked.id, lastSeq(linked.id));
  await assert.rejects(
    invoke("approval.answer", { id: ra.id, runId: b.runId, allow: true }),
  );
  await invoke("approval.answer", { id: ra.id, runId: a.runId, allow: true });
  await assert.rejects(
    invoke("approval.answer", { id: ra.id, runId: a.runId, allow: true }),
  );
  await until(
    async () =>
      (await invoke("snapshot")).requests.some(
        (x) => x.id === ra.id && x.status === "resolved",
      ),
    "Confirm the originating provider resumed",
  );
  assert.ok((await awaitingReply).some(m=>m.replyTo===held.id && m.sessionId===a.id && m.recipientId===linked.id),
    "The linked peer receives the reply once the managed session finishes its approved turn.");
  assert.equal(
    (await invoke("snapshot")).requests.find((x) => x.id === rb.id).status,
    "pending",
  );
  assert.equal(
    fs.readFileSync(path.join(checkout, "fixture-" + a.id + ".log"), "utf8"),
    "accept\n",
  );
  assert.ok(!fs.existsSync(path.join(checkout, "fixture-" + b.id + ".log")));
  assert.match(
    JSON.stringify(await invoke("session.logs", { sessionId: a.id })),
    /Two attempts left one job/,
  );
  if (process.argv.includes("--measure")) {
    const result = await measure({
      a,
      b,
      ws,
      task,
      make,
      invoke,
      until,
      value,
      clickWhen,
    });
    fs.writeFileSync(
      path.join(test, "timing.json"),
      JSON.stringify(result, null, 2),
    );
    console.log("Window timing: " + JSON.stringify(result));
  }
  const handoff = await invoke("task.handoff", {
    taskId: task.id,
    sessionId: linked.id,
  });
  assert.equal(handoff.delivery, "copied");
  assert.match(handoff.context, /Reuse the same job ID/);
  await assert.rejects(
    invoke("session.send", {
      sessionId: linked.id,
      runId: linked.runId,
      text: "try input",
    }),
  );
  await invoke("session.stop", { sessionId: b.id, runId: b.runId });
  await until(
    async () =>
      (await invoke("snapshot")).requests.find((x) => x.id === rb.id)
        ?.status === "expired",
    "Expire the stopped run’s approval",
  );
  await assert.rejects(
    invoke("approval.answer", { id: rb.id, runId: b.runId, allow: true }),
  );
  const sent = await invoke("task.handoff", {
    taskId: task.id,
    sessionId: a.id,
  });
  assert.equal(sent.delivery, "sent");
  await invoke("session.stop", { sessionId: a.id, runId: a.runId });
  if (process.argv.includes("--native-terminals")) {
    for (const tool of ["Claude", "Grok"]) {
      const t = await invoke("session.create", {
        workspaceId: ws.id,
        name: tool + " console check",
        mode: "linked",
        provider: tool,
        openTerminal: true,
      });
      assert.equal(
        t.status,
        "connected",
        "A launched terminal reports that its window is open",
      );
      const marker = path.join(checkout, "terminal-" + t.id + ".txt");
      await until(
        () => fs.existsSync(marker),
        "Start " + tool + " in its own terminal",
      );
      const [folder, stdin, stdout, db, hasBoardGuide] = fs
        .readFileSync(marker, "utf8")
        .trim()
        .split(/\r?\n/);
      assert.equal(path.resolve(folder), path.resolve(checkout));
      assert.equal(stdin, "true", "The provider needs console input");
      assert.equal(stdout, "true", "The provider needs console output");
      assert.equal(db, env.CENTURY_BOARD_DB);
      assert.equal(hasBoardGuide, String(tool === "Claude"), "Only the launcher with an additive system prompt receives a board guide");
      await until(
        async () =>
          (await invoke("snapshot")).sessions.find((s) => s.id === t.id)
            ?.status === (tool === "Grok" ? "failed" : "stopped"),
        "Track native exit status",
      );
    }
    const sharedCheckout = path.join(test, "native-peers");
    fs.mkdirSync(sharedCheckout);
    fs.copyFileSync(
      path.join(here, "century-native-peer-fixture.cjs"),
      path.join(sharedCheckout, "century-native-peer-fixture.cjs"),
    );
    fs.writeFileSync(
      path.join(sharedCheckout, "consumer-field.txt"),
      "stable_job_id\n",
    );
    const peerWs = await invoke("workspace.create", {
      name: "Two native terminals",
      path: sharedCheckout,
    });
    const peerTask = await invoke("task.create", {
      workspaceId: peerWs.id,
      title: "Identify the shared key",
    });
    const launchPeer = () =>
      invoke("session.create", {
        workspaceId: peerWs.id,
        taskId: peerTask.id,
        provider: "Claude",
        mode: "linked",
        openTerminal: true,
      });
    const one = await launchPeer(),
      two = await launchPeer();
    assert.equal(one.name, "Claude 1");
    assert.equal(two.name, "Claude 2");
    const ask = await invoke("message.post", {
      taskId: peerTask.id,
      recipientId: one.id,
      kind: "question",
      body: "Find the consumer key together.",
    });
    await until(
      async () =>
        (await invoke("task.thread", { taskId: peerTask.id })).some(
          (m) =>
            m.replyTo === ask.id &&
            m.sessionId === one.id &&
            m.body.includes("stable_job_id"),
        ),
      "Two independent native terminals wait, ask one another, and return the shared finding",
      25000,
    );
    const nativeThread = await invoke("task.thread", { taskId: peerTask.id });
    const peerQuestion = nativeThread.find(
      (m) =>
        m.kind === "question" &&
        m.sessionId === one.id &&
        m.recipientId === two.id,
    );
    assert.ok(
      nativeThread.some(
        (m) =>
          m.kind === "reply" &&
          m.replyTo === peerQuestion.id &&
          m.sessionId === two.id,
      ),
    );
    assert.match(
      fs.readFileSync(path.join(sharedCheckout, "joint-finding.txt"), "utf8"),
      /stable_job_id/,
    );
    console.log(
      "PASS two identical native Claude test terminals picked up group context, exchanged file evidence and answered the original question.",
    );
    console.log(
      "PASS native launcher console handles, working directory, board binding, and exit status for Claude and Grok fixtures.",
    );
  }
  await exerciseCommandCenter({value,send,invoke,clickWhen,until,board,capture,test});
  assert.deepEqual(errors, []);
  const hit = await value(`(() => {
    const button=document.querySelector('[data-window=close]');
    const r=button.getBoundingClientRect(), target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
    return [target?.closest('button')?.dataset.window,document.querySelector('#modal').open,document.querySelector('#sheet').open];
  })()`);
  assert.equal(hit[0],"close","The top-level Close control must receive the click: " + JSON.stringify(hit));
  await value("document.querySelector('[data-window=close]').addEventListener('click',()=>window.captionCloseClicked=true,{once:true})");
  const closed = once(shell, "exit", {signal:AbortSignal.timeout(12000)});
  await Promise.race([closed, pointerClick('[data-window="close"]')]);
  const [exitCode] = await closed.catch(async e => {
    const diagnostic = await Promise.race([value(`({clicked:!!window.captionCloseClicked, notice:document.querySelector('#notice').textContent, visible:!document.hidden})`),sleep(700).then(()=>"WebView disconnected")]);
    throw Error("Window close failed: " + JSON.stringify(diagnostic), {cause:e});
  });
  assert.equal(exitCode, 0, "The integrated close button shuts down the fixture normally");
  console.log(
    "PASS packaged WebView, native board and approval UI, two same-checkout managed fixtures, one-time scoped resume, linked and managed handoff, cross-process peer inbox. Results " +
      test,
  );
} finally {
  socket?.close();
  if (shell.exitCode === null) shell.kill();
}
