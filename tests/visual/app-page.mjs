// The app in headless Chrome with the visual fixtures, for tests that click through a flow:
//   const app = await startApp();                       // null without CHROME_PATH
//   const p = await app.open({ lang, kind, view, … });  // initScript options of fixtures.mjs
//   await p.click("#x"); await p.until(p.q(".y"), "y"); await p.done();
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, extname, sep, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../../ui");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function startApp() {
  if (!process.env.CHROME_PATH) return null;
  const { launch } = await import("./cdp.mjs");
  const { initScript } = await import("./fixtures.mjs");
  const server = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname), file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
    if (!file.startsWith(UI + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
    res.end(readFileSync(file));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await launch();
  return {
    async open(options) {
      const page = await browser.newPage(), errors = [];
      page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
      await page.send("Page.enable"); await page.send("Runtime.enable");
      await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ theme: "dark", platform: "macos", ...options }) });
      const loaded = page.once("Page.loadEventFired");
      await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
      await loaded;
      const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
      const run = (expr) => page.evaluate(expr);
      const until = async (expr, what) => { for (let t = 0; t < 6000; t += 50) { if (await run(`Boolean(${expr})`)) return; await sleep(50); } throw Error("Timed out: " + what); };
      return { q, run, until, sleep, screenshot: async () => Buffer.from((await page.send("Page.captureScreenshot", { format: "png" })).data, "base64"), click: async (sel) => { await until(q(sel), sel); await run(`${q(sel)}.click()`); },
        type: (sel, value) => run(`(() => { const el = ${q(sel)}; el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event("input", { bubbles: true })); })()`),
        done: async () => { assert.deepEqual(errors, []); await page.close(); } };
    },
    async stop() { await browser.close?.(); server.close(); },
  };
}
