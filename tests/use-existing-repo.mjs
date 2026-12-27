// "Use existing…" in Space settings › This device: pick a folder, different repo, match, link, unlink (EN + TH).
// Needs CHROME_PATH (tests/visual/README.md); skipped without it. Screenshots go to tests/visual/out/use-existing-repo.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.CHROME_PATH) { console.log("SKIP use-existing-repo: CHROME_PATH is not set"); process.exit(0); }
const HERE = dirname(fileURLToPath(import.meta.url));
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const UI = resolve(HERE, "../ui"), OUT = join(HERE, "visual/out/use-existing-repo");
mkdirSync(OUT, { recursive: true });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
  if (!file.startsWith(UI + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The desktop side: what each picked folder is, and the links made so far.
const backend = `(() => {
  const core = window.__TAURI__.core, real = core.invoke, links = {};
  window.__calls = []; window.__pick = null;
  core.invoke = async (cmd, args) => {
    const op = args?.op || cmd, p = args?.payload || {};
    if (op === "workspace.pick") return window.__pick;
    if (!op.startsWith("desktop.spaceRepo") || op === "desktop.spaceRepoClone") return real(cmd, args);
    if (op === "desktop.spaceReposStatus") {
      const res = await real(cmd, args);
      for (const r of res.repos) if (links[r.name]) Object.assign(r, { state: "cloned", linkedTo: links[r.name] });
      return res;
    }
    window.__calls.push([op, p]);
    const folder = String(p.path || "").split("/").pop();
    if (op === "desktop.spaceRepoInspect") return { state: folder === p.name ? "match" : "different", path: p.path, display: "~/code/" + folder,
      folder, origin: "https://github.com/org/" + folder + ".git", branch: "fix/login", changed: 3 };
    if (op === "desktop.spaceRepoLink") links[p.name] = "~/code/" + folder;
    if (op === "desktop.spaceRepoUnlink") delete links[p.name];
    return { ok: true };
  };
})();`;

const browser = await launch();
try {
  for (const lang of ["en", "th"]) {
    const page = await browser.newPage();
    const errors = [];
    page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
    await page.send("Page.enable"); await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ lang, kind: "space", rich: true, repos: true, chanMode: "on", theme: "dark", platform: "macos", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" } }) });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: backend });
    const loaded = page.once("Page.loadEventFired");
    await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
    await loaded;
    const until = async (expr, what) => { for (let t = 0; t < 6000; t += 50) { if (await page.evaluate(`Boolean(${expr})`)) return; await sleep(50); } throw Error("Timed out: " + what); };
    const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
    const click = async (sel) => { await until(q(sel), sel); await page.evaluate(`${q(sel)}.click()`); };
    const text = (sel) => page.evaluate(`${q(sel)}?.innerText || ""`);
    const DEV = '#sa-device [aria-labelledby="se-h-dev-repos"]', ROW = `${DEV} [data-repo="loom-pitch"]`;
    const shot = async (name) => {
      await page.evaluate(`document.activeElement?.blur(); ${q(DEV)}.scrollIntoView({ block: "center" })`);
      await sleep(250);
      const clip = await page.evaluate(`(() => { const r = ${q(DEV)}.getBoundingClientRect(); return { x: r.x - 16, y: r.y - 16 + scrollY, width: r.width + 32, height: r.height + 32, scale: 2 }; })()`);
      const { data } = await page.send("Page.captureScreenshot", { format: "png", clip });
      writeFileSync(join(OUT, `${name}-${lang}.png`), Buffer.from(data, "base64"));
      const over = await page.evaluate(`[...document.querySelectorAll(${JSON.stringify(DEV + " .se-row")})].filter((r) => r.scrollWidth > r.clientWidth + 1).length`);
      assert.equal(over, 0, `${name} ${lang}: a row overflows`);
    };

    await click("#space-rail .sb-head-actions [data-act=space-settings]");
    await until(q(`${ROW} [data-act="se-repo-pick"]`), "Use existing");
    await shot("1-missing");

    await click(`${ROW} [data-act="se-repo-pick"]`); // the picker was cancelled
    await sleep(100);
    assert.equal(await page.evaluate("window.__calls.length"), 0);

    await page.evaluate('window.__pick = "/Users/me/code/loom-site"');
    await click(`${ROW} [data-act="se-repo-pick"]`);
    await until(q(`${DEV} .se-picked`), "picked folder");
    assert.equal(await page.evaluate(`Boolean(${q(`${DEV} [data-act="se-repo-link"]`)})`), false);
    await shot("2-different");

    await page.evaluate('window.__pick = "/Users/me/code/loom-pitch"');
    await click(`${DEV} .se-picked [data-act="se-repo-pick"]`);
    await until(q(`${DEV} [data-act="se-repo-link"]`), "match");
    await shot("3-match");

    await click(`${DEV} [data-act="se-repo-link"]`);
    await until(q(`${ROW} [data-act="se-repo-unlink"]`), "linked");
    assert.match(await text(ROW), /~\/code\/loom-pitch/);
    await shot("4-linked");

    await click(`${ROW} [data-act="se-repo-unlink"]`);
    await until(q(`${ROW} [data-act="se-repo-pick"]`), "unlinked");
    const calls = await page.evaluate("window.__calls");
    assert.deepEqual(calls.map(([op]) => op.replace("desktop.spaceRepo", "")), ["Inspect", "Inspect", "Link", "Unlink"]);
    assert.equal(calls[2][1].path, "/Users/me/code/loom-pitch");
    assert.ok(calls[2][1].wsPath, "the workspace folder is sent");
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS use existing repo (${lang})`);
  }
} finally {
  await browser.close?.();
  server.close();
}
process.exit(0);
