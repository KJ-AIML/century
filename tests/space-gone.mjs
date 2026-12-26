#!/usr/bin/env node
// A Space deleted on the relay while this device still has it set up: its rail tile, its menu's
// Leave / Delete and its settings all offer to remove it from this device (they used to stop at a
// "Space not found." toast). The real app runs on the tests/visual fixtures with CHROME_PATH set.
// SHOTS=dir also saves the dialog as a PNG.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.CHROME_PATH) {
  console.log("SKIP deleted Space in Chrome (set CHROME_PATH to run it).");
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One more Space bound here ("old") that the relay no longer has; "down" is only unreachable.
const GONE = `(() => {
  const real = window.__TAURI__.core.invoke;
  window.__left = [];
  window.__TAURI__.core.invoke = async (cmd, args) => {
    const op = args?.op, id = args?.payload?.spaceId;
    if (op === "desktop.spaceDetail" && id === "old") throw "Space not found.";
    if (op === "desktop.spaceDetail" && id === "down") throw "Can't reach the Cloud Relay.";
    if (op === "desktop.spaceLeave" || op === "desktop.spaceDelete") { window.__left.push([op, id]); return { left: true, spaceId: id }; }
    const out = await real(cmd, args);
    if (op !== "relay.list" || !Array.isArray(out)) return out;
    const extra = [{ label: "Old crew", localSpaceId: "old" }, { label: "Down crew", localSpaceId: "down" }]
      .filter((sp) => !window.__left.some(([, left]) => left === sp.localSpaceId));
    return out.map((r) => (r.id === "home" ? { ...r, spaces: [...r.spaces, ...extra] } : r));
  };
})();`;
const browser = await launch();
try {
  const page = await browser.newPage();
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const source of [initScript({ kind: "space", theme: "dark", platform: "windows", lang: process.env.SHOT_LANG || "", view: { view: "space", activeSpaceId: "sp1" } }), GONE])
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  const until = async (expr, what, ms = 5000) => {
    for (let t = 0; t < ms; t += 50) { if (await page.evaluate(`Boolean(${expr})`)) return; await sleep(50); }
    throw Error("Timed out: " + what);
  };
  const pill = (id) => `document.querySelector('#server-rail .server-pill[data-id="${id}"]')`;
  const dialog = `document.querySelector('#modal[open] [data-dialog="space-admin-gone"]')`;
  const cancel = async () => {
    await page.evaluate(`document.querySelector('#modal [data-act="close-modal"]').click()`);
    await until(`!document.getElementById("modal").open`, "the dialog closes");
  };
  await until(pill("old"), "the deleted Space is on the rail");

  // Opening it offers to remove it, and Cancel changes nothing.
  await page.evaluate(`${pill("old")}.click()`);
  await until(dialog, "opening a deleted Space offers to remove it");
  if (process.env.SHOTS) {
    mkdirSync(process.env.SHOTS, { recursive: true });
    await sleep(400);
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(resolve(process.env.SHOTS), `space-gone${process.env.SHOT_LANG ? "-" + process.env.SHOT_LANG : ""}.png`), Buffer.from(data, "base64"));
  }
  await cancel();
  assert.deepEqual(await page.evaluate("window.__left"), []);

  // Leave and Delete in the rail menu get there too.
  for (const then of ["leave", "delete"]) {
    await page.evaluate(`${pill("old")}.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 200 }))`);
    const item = `document.querySelector('.ctx-item[data-then="${then}"]')`;
    await until(item, `the rail menu has ${then}`);
    await page.evaluate(`${item}.click()`);
    await until(dialog, `${then} offers to remove it`);
    if (then === "leave") await cancel();
  }

  // Removing it is local only (never a relay-wide delete) and takes it off the rail.
  await page.evaluate(`document.querySelector('[data-act="sa-gone-confirm"]').click()`);
  await until(`!${pill("old")}`, "the tile goes");
  assert.deepEqual(await page.evaluate("window.__left"), [["desktop.spaceLeave", "old"]]);
  assert.equal(await page.evaluate(`document.getElementById("modal").open`), false);

  // A relay that can't be reached is not a deleted Space.
  await page.evaluate(`${pill("down")}.click()`);
  await sleep(600);
  assert.equal(await page.evaluate(`document.getElementById("modal").open`), false, "an unreachable Space is never offered for removal");
  assert.ok(await page.evaluate(`Boolean(${pill("down")})`));
  console.log("PASS deleted Space: open, Leave and Delete offer a local removal; an unreachable one does not");
} finally {
  await browser.close();
  server.close();
}
