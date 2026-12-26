// Sessions > Overview and Board in the real app (Chrome): cards keep their height and the panel
// scrolls. They once shrank to fit the window, which cut off cards and put board rows on top of
// each other.
// Run: CHROME_PATH=... node tests/session-overview-layout.mjs [SHOTS=folder]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.CHROME_PATH) {
  console.log("session-overview-layout: skipped (set CHROME_PATH).");
  process.exit(0);
}
const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../ui");
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = createServer((q, r) => {
  const p = decodeURIComponent(new URL(q.url, "http://x").pathname), f = resolve(UI, "." + (p === "/" ? "/index.html" : p));
  if (!(f + sep).startsWith(UI + sep) || !existsSync(f) || !statSync(f).isFile()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream" });
  r.end(readFileSync(f));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const shots = process.env.SHOTS, wait = (ms) => new Promise((r) => setTimeout(r, ms));
if (shots) mkdirSync(shots, { recursive: true });
const browser = await launch();
try {
  for (const [theme, lang, width, height] of [["dark", "", 1440, 900], ["light", "th", 1440, 700], ["dark", "", 900, 600]]) {
    const page = await browser.newPage(), at = `${theme} ${width}x${height}`;
    await page.send("Page.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "local", theme, lang, platform: "windows", rich: true, boardPosts: 8, view: { view: "desk", workspaceId: "ws1" } }) });
    await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
    const until = async (expr, what) => {
      for (let i = 0; i < 80; i++) { if (await page.evaluate(expr)) return; await wait(100); }
      throw new Error(`${at}: timed out: ${what}`);
    };
    const shot = async (name) => {
      if (!shots) return;
      const { data } = await page.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(shots, `${name}-${theme}-${width}${lang ? "-" + lang : ""}.png`), Buffer.from(data, "base64"));
    };
    await until(`Boolean(document.querySelector('#nav [data-view="sessions"]'))`, "the app");
    await page.evaluate(`document.querySelector('#nav [data-view="sessions"]').click()`);
    await until(`Boolean(document.querySelector('#page .ss-panel[data-tab="overview"] .console-board .peer-post'))`, "Overview with board messages");
    for (const tab of ["overview", "board"]) {
      if (tab === "board") {
        await page.evaluate(`document.querySelector('#page [data-act="session-tab"][data-id="board"]').click()`);
        await until(`Boolean(document.querySelector('#page .ss-panel[data-tab="board"] .peer-post'))`, "Board tab");
      }
      await wait(300);
      await shot(`${tab}-top`);
      const seen = JSON.parse(await page.evaluate(`JSON.stringify((() => {
        const panel = document.querySelector('#page .ss-panel'), name = (el) => (el.className || el.tagName) + ' ' + el.innerText.trim().slice(0, 24);
        const cut = [...panel.querySelectorAll('.ss-card, .console-groups, .peer-post, .session-team-task')].filter((el) => el.scrollHeight > el.clientHeight + 2).map(name);
        const rows = [...panel.querySelectorAll('.peer-post')], over = rows.filter((el, i) => i && el.getBoundingClientRect().top < rows[i - 1].getBoundingClientRect().bottom - 1).map(name);
        panel.scrollTop = panel.scrollHeight;
        const end = rows.at(-1).getBoundingClientRect().bottom <= panel.getBoundingClientRect().bottom + 1;
        return { cut, over, end, rows: rows.length, scrolls: panel.scrollHeight > panel.clientHeight };
      })())`));
      await wait(100);
      await shot(`${tab}-end`);
      assert.deepEqual(seen.cut, [], `${at} ${tab}: nothing is cut off`);
      assert.deepEqual(seen.over, [], `${at} ${tab}: board rows do not overlap`);
      assert.ok(seen.end, `${at} ${tab}: the last message can be scrolled into view`);
      if (tab === "overview") assert.ok(seen.scrolls, `${at}: the test window is short enough to need scrolling`);
    }
  }
  console.log("session-overview-layout: Chrome PASS");
} finally {
  await browser.close?.();
  server.close();
}
process.exit(0);
