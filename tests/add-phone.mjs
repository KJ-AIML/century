#!/usr/bin/env node
// Settings > Relays > Add phone: the warning comes first, the QR code stays for a minute, and nothing of
// it is left when the time is up, the window is hidden or the dialog closes. The real app runs on the
// tests/visual fixtures with CHROME_PATH set. SHOTS=dir also saves the dialog as PNGs.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.CHROME_PATH) {
  console.log("SKIP add phone in Chrome (set CHROME_PATH to run it).");
  process.exit(0);
}
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../ui");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
  if (!file.startsWith(UI + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = await launch();
try {
  for (const lang of ["en", "th"]) {
    const page = await browser.newPage();
    await page.send("Page.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 1, mobile: false });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "local", rich: true, theme: lang === "th" ? "light" : "dark", platform: "mac", lang, view: { view: "overview", workspaceId: "ws1" } }) });
    await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
    const until = async (what, js) => { for (let n = 0; n < 100; n++) { if (await page.evaluate(`Boolean(${js})`)) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error("Not reached: " + what); };
    const click = (sel) => page.evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`);
    const shot = async (name) => { if (process.env.SHOTS) writeFileSync(join(resolve(process.env.SHOTS), `add-phone-${name}-${lang}.png`), Buffer.from((await page.send("Page.captureScreenshot", { format: "png" })).data, "base64")); };
    const code = `document.querySelector(".rp-code svg path")`, warning = `document.querySelector(".rp-dialog[open] .rp-warn")`;

    await until("settings", `document.querySelector('#rail-profile [data-view="settings"]')`);
    await click('#rail-profile [data-view="settings"]');
    await until("relays", `document.querySelector('.set-nav-item[data-id="relay"]')`);
    await click('.set-nav-item[data-id="relay"]');
    await until("rows", `document.querySelector(".rp-row")`);
    assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('[data-act="profile-phone"]')].map((b) => b.dataset.id)`), ["home", "sandbox"], "only a connected relay can take a phone");

    const open = async () => { await click('[data-act="profile-phone"][data-id="home"]'); await until("the warning", warning); };
    const show = async () => { await click(".rp-dialog .rp-save"); await until("the code", code); };
    const asked = () => page.evaluate(`window.__mockLog.filter((x) => (x.op || x) === "relay.phoneCode").length`);
    await open();
    assert.equal(await asked(), 0, "nothing is read from the vault before the owner agrees");
    await shot("warning");
    await show();
    assert.equal(await asked(), 1);
    await shot("code");
    // A minute later.
    await page.evaluate(`{ const now = Date.now; Date.now = () => now() + 61000; }`);
    await until("the code to go", `${warning} && !${code}`);
    await show();
    await page.evaluate(`{ Object.defineProperty(document, "hidden", { configurable: true, value: true }); document.dispatchEvent(new Event("visibilitychange")); }`);
    assert.equal(await page.evaluate(`Boolean(${code})`), false, "a hidden window shows no code");
    await page.evaluate(`delete document.hidden`);
    await show();
    await click(".rp-dialog .rp-save");
    await until("the dialog to close", `!document.querySelector(".rp-dialog")`);
    assert.equal(await page.evaluate(`document.documentElement.outerHTML.includes("M0 0h7v1h-7z") || JSON.stringify({ ...localStorage, ...sessionStorage }).includes("M0 0h7v1h-7z")`), false, "nothing of the code is left");
    await page.close?.();
  }
  console.log("ok - add phone: a warning, a code for a minute, nothing left behind (en, th)");
} finally { await browser.close?.(); server.close(); }
process.exit(0);
