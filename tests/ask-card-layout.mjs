// A question card in the real app (Chrome): in every option row the text sits
// beside its mark, for "Choose one" and "Choose any". The shared checkbox style in controls.css
// once pulled the hidden checkbox back into the row, which left 16 px for the text.
// Run: CHROME_PATH=... node tests/ask-card-layout.mjs [SHOTS=folder]
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

if (!process.env.CHROME_PATH) {
  console.log("ask-card-layout: skipped (set CHROME_PATH).");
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
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const browser = await launch();
try {
  for (const [theme, lang, width] of [["dark", "", 1440], ["light", "th", 1440], ["dark", "", 900]]) {
    const page = await browser.newPage();
    await page.send("Page.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "space", theme, lang, platform: "windows", view: { view: "space", activeSpaceId: "sp1" }, rich: true, chanMode: "on", ask: true }) });
    await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
    for (let i = 0; ; i++) {
      if (await page.evaluate(`Boolean(document.querySelector('#thread .rq-ask input[type="checkbox"]'))`)) break;
      assert.ok(i < 80, "the question card is in the thread");
      await new Promise((r) => setTimeout(r, 100));
    }
    // A real click on the option's text picks it.
    await page.evaluate(`document.querySelector('#thread .rq-ask input[type="checkbox"]').closest('.rq-choice').querySelector('.rq-choice-text').click()`);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(await page.evaluate(`document.querySelectorAll('#thread .rq-ask .rq-choice.is-on input[type="checkbox"]:checked').length`), 1);
    await page.evaluate(`document.querySelector('#thread .rq-ask').scrollIntoView({ block: "center" })`);
    await new Promise((r) => setTimeout(r, 300));
    if (shots) {
      const { data } = await page.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(shots, `ask-${theme}-${width}${lang ? "-" + lang : ""}.png`), Buffer.from(data, "base64"));
    }
    const rows = JSON.parse(await page.evaluate(`JSON.stringify([...document.querySelectorAll('#thread .rq-ask .rq-choice')].map((row) => {
      const box = (el) => el.getBoundingClientRect(), text = box(row.querySelector('.rq-choice-text')), mark = box(row.querySelector('.rq-mark')), input = row.querySelector('input');
      return { type: input.type, label: row.innerText.trim().slice(0, 12), row: box(row).width, text: text.width, gap: text.left - mark.right, below: text.top - mark.bottom, shown: getComputedStyle(input).opacity };
    }))`));
    assert.ok(rows.some((r) => r.type === "checkbox") && rows.some((r) => r.type === "radio"));
    for (const r of rows) {
      const at = `${theme} ${width} ${r.type} "${r.label}"`;
      assert.ok(r.text > r.row - 60, `${at}: the text has the row's width (${Math.round(r.text)} of ${Math.round(r.row)})`);
      assert.ok(r.gap >= 0 && r.gap < 16 && r.below < 0, `${at}: the text is beside its mark`);
      assert.equal(r.shown, "0", `${at}: only the drawn mark shows`);
    }
  }
  console.log("ask-card-layout: Chrome PASS");
} finally {
  await browser.close?.();
  server.close();
}
process.exit(0);
