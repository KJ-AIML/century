// Project memory (ui/memory.js): escaping, the line under a post, then the whole flow in Chrome (EN + TH).
// The Chrome part needs CHROME_PATH (tests/visual/README.md).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, extname, sep, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { memoryPage, memoryFromPost, memoryTool, openNotes } from "../ui/memory.js";
import { foldedPost } from "../ui/requests.js";
import { backendText } from "../ui/backend-th.js";

const evil = '<img src=x onerror=alert(1)>', now = Date.now();
const row = { id: "k1", workspaceId: "w", taskId: "t", messageId: "m", sessionId: "s", agent: evil, fact: evil, ref: evil, replaces: "", state: "open", createdAt: now };
const post = { id: "m", sessionId: "s", createdAt: now, body: 'Remember: x\ncentury-memory:{"v":1,"id":"k1","fact":"x"}' };
const s = { workspaceId: "w", data: { workspaces: [{ id: "w", name: "W", path: "/w" }, { id: "f", name: "F", folderless: true }], sessions: [{ id: "s", name: "Jackal", provider: "Codex" }],
  tasks: [{ id: "t", workspaceId: "w", title: evil }], memory: [row, { ...row, id: "k2", workspaceId: "other" }] } };
assert.ok(!memoryPage(s).includes("<img src=x"), "an agent's words are escaped");
assert.equal(openNotes(s.data, "w").length, 1);
assert.match(memoryPage(s, "f"), /attach-project/);
assert.equal(foldedPost(post), false, "a suggestion is a post people read");
assert.equal(memoryFromPost(s, post).text, "Remember: x");
assert.match(memoryFromPost(s, post).html, /memory-yes/);
row.state = "no";
assert.doesNotMatch(memoryFromPost(s, post).html, /memory-yes/);
assert.equal(memoryFromPost(s, { ...post, id: "copy" }).html, "", "a copied marker offers nothing");
assert.equal(memoryFromPost(s, { ...post, sessionId: null }), null, "only an agent's post is a suggestion");
assert.equal(memoryTool(s, post, s.data.tasks[0]), "");
assert.match(memoryTool(s, { id: "n", body: "Use pnpm" }, s.data.tasks[0]), /memory-post/);
assert.equal(memoryTool(s, { id: "n", body: "Use pnpm" }, { workspaceId: "f" }), "", "nowhere to keep it without a folder");
assert.equal(backendText("Write what to remember."), "Write what to remember.");
console.log("PASS project memory markup");

if (!process.env.CHROME_PATH) { console.log("SKIP project memory flow: CHROME_PATH is not set"); process.exit(0); }
const HERE = dirname(fileURLToPath(import.meta.url)), UI = resolve(HERE, "../ui");
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname), file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
  if (!file.startsWith(UI + sep) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await launch();
try {
  for (const lang of ["en", "th"]) {
    const page = await browser.newPage(), errors = [];
    page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
    await page.send("Page.enable"); await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ lang, kind: "local", rich: "memory", theme: "dark", platform: "macos", view: { view: "desk", workspaceId: "ws1" } }) });
    const loaded = page.once("Page.loadEventFired");
    await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
    await loaded;
    const until = async (expr, what) => { for (let t = 0; t < 6000; t += 50) { if (await page.evaluate(`Boolean(${expr})`)) return; await sleep(50); } throw Error("Timed out: " + what); };
    const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
    const click = async (sel) => { await until(q(sel), sel); await page.evaluate(`${q(sel)}.click()`); };
    const rows = () => page.evaluate('document.querySelectorAll("#mm-has + .mm-list > .mm-row").length');
    const say = (sel, value) => page.evaluate(`${q(sel)}.value = ${JSON.stringify(value)}`);

    // Remember a suggestion under its post; the page and the sidebar count follow.
    await click('.rail [data-act="task"][data-id="t1"]');
    await click('#thread .mm-line [data-act="memory-yes"]');
    await until(q('#thread .mm-line[data-state="saved"]'), "saved under the post");
    await click('#thread .mm-line [data-act="memory-page"]');
    await until(q('#page [data-note="mem1"]'), "the note on the page");
    assert.equal(await rows(), 5);
    assert.equal(await page.evaluate(`Boolean(${q("#mm-ask")})`), false, "nothing left to answer");

    // A changed file: still true. Then delete one, after asking.
    await click('#page [data-note="n3"] [data-act="memory-keep"]');
    await until(`!${q("#page .mm-row.is-changed")}`, "still true");
    await click('#page [data-note="n3"] .mm-menu [data-act="memory-remove"]');
    await click('#confirm [data-confirm="no"]');
    await sleep(100);
    assert.equal(await rows(), 5, "no means no");
    await click('#page [data-note="n3"] .mm-menu [data-act="memory-remove"]');
    await click('#confirm [data-confirm="yes"]');
    await until(`!${q('#page [data-note="n3"]')}`, "deleted");

    // Add one: a refused key keeps the dialog and the words; a good one saves.
    await click('#page [data-act="memory-add"]');
    await until(q(".mm-dialog textarea"), "dialog");
    await say(".mm-dialog textarea", "Use sk-abcdefgh12345678");
    await click(".mm-dialog [type=submit]");
    await until(`${q("#modal-error")} && !${q("#modal-error")}.hidden`, "refused");
    assert.equal(await page.evaluate(`${q(".mm-dialog textarea")}.value`), "Use sk-abcdefgh12345678");
    await say(".mm-dialog textarea", "Use pnpm, not npm");
    await click(".mm-dialog [type=submit]");
    await until(`!${q("#modal[open]")}`, "closed");
    assert.equal(await rows(), 5);

    // Edit keeps the place in the list; a person's post can be remembered too.
    await click('#page [data-note="n1"] .mm-menu [data-act="memory-edit"]');
    await until(q(".mm-dialog textarea"), "edit dialog");
    await say(".mm-dialog textarea", "Always open a PR");
    await click(".mm-dialog [type=submit]");
    await until(`${q("#mm-has + .mm-list > .mm-row strong")}?.textContent === "Always open a PR"`, "edited");
    await click('.rail [data-act="task"][data-id="t1"]');
    await click('#thread [data-act="memory-post"]');
    await until(`${q(".mm-dialog textarea")}?.value.length > 3`, "the post's words are filled in");
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`PASS project memory flow (${lang})`);
  }
} finally {
  await browser.close?.();
  server.close();
}
process.exit(0);
