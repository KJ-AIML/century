// Minimal Chrome DevTools Protocol client: launches a local Chrome/Chromium headless and
// talks to it over Node's built-in WebSocket. No npm packages, no browser download.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function chromePath() {
  const p = process.env.CHROME_PATH;
  if (!p) {
    throw new Error(
      "CHROME_PATH is not set. Point it at a Chrome, Chrome for Testing or Chromium binary, e.g.\n" +
        '  macOS:   CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"\n' +
        '  Windows: $env:CHROME_PATH="C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"\n' +
        "  Linux:   CHROME_PATH=$(which chromium)\n" +
        "See tests/visual/README.md.",
    );
  }
  if (!existsSync(p)) throw new Error(`CHROME_PATH does not exist: ${p}`);
  return p;
}

export async function launch() {
  if (typeof WebSocket !== "function") throw new Error("Node 22+ is required (global WebSocket).");
  const userDir = mkdtempSync(join(tmpdir(), "century-visual-"));
  const proc = spawn(chromePath(), [
    "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${userDir}`,
    "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--disable-background-networking", "--disable-component-update", "--mute-audio",
    "--font-render-hinting=none", "--force-color-profile=srgb",
    // Deterministic raster so two runs of the same UI give identical pixels.
    "--disable-gpu", "--disable-partial-raster", "--run-all-compositor-stages-before-draw", "--disable-threaded-animation", "--disable-checker-imaging", "about:blank",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  const wsUrl = await new Promise((resolve, reject) => {
    let buf = "";
    const timer = setTimeout(() => reject(new Error("Chrome did not start within 20s:\n" + buf)), 20000);
    proc.stderr.on("data", (d) => {
      buf += d;
      const m = buf.match(/DevTools listening on (ws:\/\/\S+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on("exit", (code) => { clearTimeout(timer); reject(new Error(`Chrome exited (${code}):\n${buf}`)); });
  });
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(`${msg.error.message} ${msg.error.data || ""}`)) : resolve(msg.result);
    } else if (msg.method) for (const l of listeners) l(msg);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

  async function newPage() {
    const { browserContextId } = await send("Target.createBrowserContext", { disposeOnDetach: true });
    const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
    const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
    const handlers = new Map();
    const fn = (msg) => { if (msg.sessionId === sessionId) handlers.get(msg.method)?.forEach((h) => h(msg.params)); };
    listeners.add(fn);
    const page = {
      send: (m, p) => send(m, p, sessionId),
      on(method, h) { if (!handlers.has(method)) handlers.set(method, []); handlers.get(method).push(h); },
      once(method) { return new Promise((r) => { const h = (p) => { handlers.set(method, handlers.get(method).filter((x) => x !== h)); r(p); }; page.on(method, h); }); },
      async evaluate(expression) {
        const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, sessionId);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      },
      async close() {
        listeners.delete(fn);
        await send("Target.closeTarget", { targetId }).catch(() => {});
        await send("Target.disposeBrowserContext", { browserContextId }).catch(() => {});
      },
    };
    return page;
  }

  async function close() {
    // Chrome may quit before it answers: never wait for the reply alone.
    // The timer keeps Node running: once Chrome is gone nothing else does.
    let timer;
    await Promise.race([send("Browser.close").catch(() => {}), new Promise((r) => { timer = setTimeout(r, 2000); })]);
    clearTimeout(timer);
    ws.close();
    await new Promise((r) => { if (proc.exitCode !== null) r(); else { proc.on("exit", r); setTimeout(() => { proc.kill("SIGKILL"); r(); }, 5000).unref(); } });
    try { rmSync(userDir, { recursive: true, force: true }); } catch {}
  }
  return { newPage, close };
}
