// The composer's pending files in the real app (Chrome): an image whose upload is refused (a full
// channel, an old relay) keeps a small thumbnail. It once drew at its full size over the conversation.
// Run: CHROME_PATH=... node tests/composer-tray-layout.mjs [SHOTS=folder]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.CHROME_PATH) {
  console.log("composer-tray-layout: skipped (set CHROME_PATH).");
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
const run = async ([theme, lang, width, height]) => {
  const page = await browser.newPage(), at = `${theme} ${width}x${height}`;
  await page.send("Page.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "local", theme, lang, platform: "windows", imgMode: "old-relay", view: { view: "desk", workspaceId: "ws1" } }) });
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  const until = async (expr, what) => {
    for (let i = 0; i < 80; i++) { if (await page.evaluate(expr)) return; await wait(100); }
    throw new Error(`${at}: timed out: ${what}`);
  };
  await until(`Boolean(document.querySelector('.rail [data-act="task"][data-id="t1"]'))`, "the app");
  await page.evaluate(`document.querySelector('.rail [data-act="task"][data-id="t1"]').click()`);
  await until(`Boolean(document.querySelector('#sheet[open] [data-ci-tray]'))`, "the conversation");
  await page.evaluate(`void window.__ciPaste([{ name: "wide.png", type: "image/png", w: 2400, h: 1300, color: "#2f5d50" }, { name: "a-very-long-screenshot-name-from-the-media-player.png", type: "image/png", w: 900, h: 1600, color: "#24476b" }])`);
  await until(`document.querySelectorAll('.ci-pend[data-state="error"] img').length === 2`, "two refused images");
  await until(`[...document.querySelectorAll('.ci-pend img')].every((i) => i.complete && i.naturalWidth > 800)`, "the thumbnails");
  await wait(200);
  if (shots) {
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(shots, `tray-refused-${theme}-${width}${lang ? "-" + lang : ""}.png`), Buffer.from(data, "base64"));
  }
  const seen = JSON.parse(await page.evaluate(`JSON.stringify((() => {
    const box = (el) => { const r = el.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
    return [...document.querySelectorAll('.ci-pend')].map((el) => ({ tile: box(el), img: box(el.querySelector('img')), text: box(el.querySelector('.ci-pend-text')), x: box(el.querySelector('.ci-pend-x')) }));
  })())`));
  for (const { tile, img, text, x } of seen) {
    assert.deepEqual([img.w, img.h], [32, 32], `${at}: a refused image keeps a small thumbnail`);
    assert.ok(tile.w <= 260 && tile.h <= 120, `${at}: the tile stays small (${tile.w}x${tile.h})`);
    assert.ok(text.w >= 100, `${at}: the reason has room to read (${text.w}px)`);
    assert.ok(text.left >= img.right && text.right <= x.left + 1 && text.bottom <= tile.bottom, `${at}: picture, reason and remove button do not overlap`);
  }
};
let failed = null;
try {
  const all = await Promise.allSettled([["dark", "", 1440, 900], ["light", "th", 1040, 720], ["dark", "", 840, 570]].map(run));
  failed = all.find((r) => r.status === "rejected")?.reason || null;
  if (failed) console.error(failed.message);
  else console.log("composer-tray-layout: Chrome PASS");
} finally {
  await browser.close?.();
  server.close();
}
process.exit(failed ? 1 : 0);
