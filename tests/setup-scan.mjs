// Setup step 1 reads the picked folder: what matches the Space, what is only here, what is missing.
// The logic runs everywhere; the wizard run (EN + TH) needs CHROME_PATH (tests/visual/README.md).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { folderChoice, folderSection, scanBlocks, scanGroups, scanNote, scanPlan, setupTarget } from "../ui/setup-edit.js";

const WS = "/Users/me/work/team-ws";
const SCAN = {
  path: WS, display: "~/work/team-ws", exists: true, empty: false, isRepo: false, workspace: true, differs: ["docs/SETUP.md"],
  folders: [{ name: "Bad Name", known: null }, { name: "designs", known: null }, { name: "docs", known: "docs", files: 12 }, { name: "repos", known: "repos", files: 500 }, { name: "rules", known: "rules", files: 1 }],
  repos: [
    { at: "loom-api", name: "loom-api", path: WS + "/loom-api", origin: "git@github.com:org/loom-api.git", branch: "main", spaceRepo: "loom-api" },
    { at: "repos/landing", name: "landing", path: WS + "/repos/landing", origin: "https://github.com/org/landing.git", branch: "main", spaceRepo: null },
    { at: "site", name: "site", path: WS + "/site", origin: "https://github.com/org/site.git", branch: "main", spaceRepo: null },
  ],
};
const detail = { setupEdit: 1, setupRepos: 1, files: [{ relPath: "docs/SETUP.md", content: "x" }, { relPath: "share-resources/a.json", content: "{}" }],
  space: { id: "sp1", name: "Team", wsFolderName: "team-ws", blueprint: { folders: ["repos", "docs", "rules", "share-resources", "assets"],
    repos: [{ name: "loom-pitch", url: "https://github.com/org/loom-pitch.git" }, { name: "loom-api", url: "git@github.com:org/loom-api.git" }] } } };
const d = { type: "space-onboard", detail, pathMode: "custom", customBase: WS, exact: true, defaultBase: "/base", platform: "macos" };
d.scan = { ...SCAN, key: setupTarget(d) };

assert.equal(setupTarget(d), WS, "an existing workspace is used itself, not nested in itself");
assert.equal(folderChoice(d).pathMode, "folder");
assert.deepEqual([folderChoice({ ...d, exact: false }).pathMode, setupTarget({ ...d, exact: false })], ["custom", WS + "/team-ws"]);
const g = scanGroups(d);
assert.deepEqual(g.here.map((x) => x.name), ["docs", "repos", "rules"]);
assert.deepEqual(g.mine.map((x) => [x.name, x.blocked]), [["Bad Name", true], ["designs", false], ["repos/landing", false], ["site", false]]);
assert.deepEqual(g.missing.map((x) => x.name), ["share-resources", "assets", "repos/loom-pitch", "repos/loom-api"]);
// Nothing is shared or cloned unless it is ticked.
assert.deepEqual(scanPlan(d), { folders: detail.space.blueprint.folders, addFolders: [], addRepos: [], clone: [] });
const plan = scanPlan({ ...d, scanTicks: { "add:designs": true, "add:Bad Name": true, "add:repos/landing": true, "make:assets": false, "make:share-resources": false, "clone:loom-pitch": true, "clone:loom-api": true } });
assert.deepEqual(plan.folders, ["repos", "docs", "rules", "share-resources", "designs"], "synced folders are always made");
assert.deepEqual([plan.addFolders, plan.addRepos.map((r) => r.name), plan.clone], [["designs"], ["landing"], ["loom-pitch"]]);
// An old relay can't share a layout or repos, so nothing is offered.
assert.ok(scanGroups({ ...d, detail: { ...detail, setupEdit: 0, setupRepos: 0 } }).mine.every((m) => m.blocked));
assert.ok(scanGroups({ ...d, detail: { ...detail, canManage: false } }).mine.every((m) => m.blocked), "nor for a guest");
// A folder name the Space can't use falls back to the remote's name.
const odd = { ...SCAN.repos[1], at: "repos/My Code", name: "My Code" };
assert.deepEqual(scanPlan({ ...d, scan: { ...d.scan, repos: [odd] }, scanTicks: { "add:repos/My Code": true } }).addRepos.map((r) => r.name), ["landing"]);
// A scan of another folder is never used for this one.
assert.match(folderSection({ ...d, customBase: "/other" }, false, "other"), /se-h-layout/);
const html = folderSection({ ...d, scan: { ...d.scan, folders: [{ name: "<img>", known: null }] } }, false, "team-ws");
assert.doesNotMatch(html, /<img>/);
assert.match(scanNote(d, false), /Found 5 folders and 3 repos\./);
assert.match(scanNote({ ...d, scan: { ...d.scan, exists: true, empty: true } }, false), /This folder is empty/);
// Two checkouts can't take one name; case alone does not make another folder.
const twin = { ...SCAN.repos[1], at: "landing", path: WS + "/landing" };
assert.deepEqual(scanGroups({ ...d, scan: { ...d.scan, repos: [SCAN.repos[1], twin] } }).mine.filter((m) => m.kind === "repo").map((m) => m.blocked), [false, true]);
assert.ok(scanGroups({ ...d, scan: { ...d.scan, repos: [{ ...SCAN.repos[0], at: "repos/Loom-API" }] } }).here.some((h) => h.name === "repos/Loom-API"));
assert.match(scanBlocks({ ...d, scan: { ...d.scan, isRepo: true, workspace: false } }, false), /git repository/);
assert.match(scanBlocks({ ...d, scanning: WS }, false), /still reading/);
assert.equal(scanBlocks(d, false), "");
assert.equal(setupTarget({ ...d, exact: false, wsFolderName: "My Crew" }), WS + "/My-Crew", "the name as the desktop makes it");
// Select all takes only what can be added; past the Space's limit it says so at once.
const every = { "add:designs": true, "add:repos/landing": true, "add:site": true };
assert.match(folderSection(d, false, "team-ws"), /data-act="se-scan-all" data-id="all">Select all</);
assert.match(folderSection({ ...d, scanTicks: every }, false, "team-ws"), /data-id="none">Clear all</);
const many = { ...d, scan: { ...d.scan, folders: Array.from({ length: 9 }, (_, i) => ({ name: "f" + i, known: null })), repos: [] }, scanTicks: Object.fromEntries(Array.from({ length: 9 }, (_, i) => ["add:f" + i, true])) };
assert.match(scanBlocks(many, false), /at most 12 folders. Untick 2 in step 1/);
assert.match(folderSection(many, false, "team-ws"), /role="alert">A Space keeps at most 12 folders/);
assert.equal(scanBlocks({ ...many, scanTicks: { ...many.scanTicks, "add:f0": false, "add:f1": false } }, false), "");
console.log("PASS setup scan logic");

if (!process.env.CHROME_PATH) process.exit(0);
const HERE = dirname(fileURLToPath(import.meta.url));
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const UI = resolve(HERE, "../ui"), OUT = join(HERE, "visual/out/setup-scan");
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


const backend = `(() => {
  const core = window.__TAURI__.core, real = core.invoke, SCAN = ${JSON.stringify(SCAN)};
  window.__calls = []; window.__pick = null; window.__linked = false; window.__fails = 1;
  core.invoke = async (cmd, args) => {
    const op = args?.op || cmd, p = args?.payload || {};
    if (op === "workspace.pick") return window.__pick;
    if (op === "desktop.spaceFolderScan") {
      if (p.pathMode === "folder" && p.customBase === "${WS}") return { ...SCAN, repos: SCAN.repos.map((r) => window.__linked && r.spaceRepo ? { ...r, at: "repos/loom-api" } : r) };
      if (p.pathMode === "folder" && p.customBase === "/") throw "Choose a folder inside a drive or your home folder.";
      if (p.pathMode === "folder" && p.customBase.endsWith("/a-repo")) return { ...SCAN, isRepo: true, workspace: false, folders: [], repos: [] };
      const parent = p.pathMode === "folder" && p.customBase.endsWith("/Developer");
      const empty = p.pathMode === "folder" && p.customBase.endsWith("/empty");
      return { ...SCAN, exists: parent || empty, empty: !parent, workspace: false, folders: [], repos: [], differs: [] };
    }
    if (op === "desktop.spaceFolderCompare") return { relPath: p.relPath, local: { content: "same\\nmy <b>line</b>\\n" }, remote: { content: "same\\nspace line\\n" } };
    if (["desktop.spaceUpdate", "desktop.spaceOnboard", "desktop.spaceRepoLink", "desktop.spaceRepoClone"].includes(op)) window.__calls.push([op, p]);
    if (op === "desktop.spaceRepoLink") { window.__linked = true; return { ok: true }; }
    if (op === "desktop.spaceOnboard" && window.__fails-- > 0) throw "Relay unreachable.";
    if (op === "desktop.spaceRepoClone") return { ok: false, results: [{ name: p.name, ok: false, error: "no access" }] };
    if (op === "desktop.spaceOnboard") return { spaceId: "sp1", workspaceId: "ws1", localWsPath: "${WS}", channels: [] };
    return real(cmd, args);
  };
})();`;

const browser = await launch();
try {
  await Promise.all(["en", "th"].map(async (lang) => {
    const page = await browser.newPage();
    const errors = [];
    page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
    await page.send("Page.enable"); await page.send("Runtime.enable");
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1500, deviceScaleFactor: 1, mobile: false });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ lang, kind: "space", rich: true, repos: true, setup: true, chanMode: "on", theme: "dark", platform: "macos", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" } }) });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: backend });
    const loaded = page.once("Page.loadEventFired");
    await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
    await loaded;
    const until = async (expr, what) => { for (let t = 0; t < 8000; t += 50) { if (await page.evaluate(`Boolean(${expr})`)) return; await sleep(50); } throw Error("Timed out: " + what); };
    const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
    const click = async (sel) => { await until(q(sel), sel); await page.evaluate(`${q(sel)}.click()`); await sleep(60); };
    const value = (sel) => page.evaluate(`${q(sel)}?.value ?? null`);
    const shot = async (name) => {
      await page.evaluate("document.activeElement?.blur()"); await sleep(200);
      const { data } = await page.send("Page.captureScreenshot", { format: "png" });
      writeFileSync(join(OUT, `${name}-${lang}.png`), Buffer.from(data, "base64"));
      assert.equal(await page.evaluate(`[...document.querySelectorAll("#modal .se-row")].filter((r) => r.scrollWidth > r.clientWidth + 1).length`), 0, `${name} ${lang}: a row overflows`);
    };
    const pick = async (path) => { await page.evaluate(`window.__pick = ${JSON.stringify(path)}`); await click('#modal [data-act="so-pick-base"]'); };

    await click('[data-act="open-space-onboard"]');
    await until(q("#modal .sw-scan-note:not(:empty)"), "the default folder is read");
    assert.ok(await page.evaluate(`Boolean(${q("#modal #se-h-layout")})`), "a new folder shows the starter layout");

    await pick("/Users/me/Developer");
    await until(`${q("#modal #sw-target code")}?.textContent.startsWith("/Users/me/Developer/")`, "a folder of other projects gets a new folder inside it");
    await pick("/");
    await until(`${q("#modal #sw-target code")}?.textContent.match(/^\\/[^/]+$/)`, "a drive root gets a new folder inside it");
    await pick("/Users/me/a-repo");
    await until(`/git rep/.test(${q("#modal .sw-scan-note")}?.textContent)`, "a repository is named as one");
    await sleep(150);
    assert.ok(await page.evaluate(`/git rep/.test(${q("#modal .sw-scan-note")}.textContent)`), "the warning stays");
    await pick("/Users/me/empty");
    await until(`${q("#modal #sw-target code")}?.textContent === "/Users/me/empty"`, "an empty folder is used itself");
    await shot("2-empty");

    await pick(WS);
    await until(q("#modal #se-h-scan-here"), "the groups");
    assert.equal(await value('#modal [data-so-input="customBase"]'), WS);
    await click('#modal [data-act="se-scan-compare"][data-id="docs/SETUP.md"]');
    await until(q('#modal .se-compare [data-op="mine"]'), "compare");
    assert.match(await page.evaluate(`${q("#modal .se-compare")}.textContent`), /my <b>line<\/b>.*space line/);
    // A tick far down the list stays where it is, also with the keyboard's place in it.
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 620, deviceScaleFactor: 1, mobile: false });
    const place = () => page.evaluate(`${q("#modal .sw-main")}.scrollTop`);
    await page.evaluate(`(() => { const t = ${q('#modal [data-se-tick="add:site"]')}; t.scrollIntoView({ block: "center" }); t.focus({ preventScroll: true }); })()`);
    const before = await place();
    assert.ok(before > 100, "the list is long enough to scroll");
    await click('#modal [data-se-tick="add:site"]');
    assert.equal(await place(), before, "a tick does not scroll the list");
    assert.equal(await page.evaluate("document.activeElement?.dataset.seTick"), "add:site");
    await click('#modal [data-act="se-scan-all"]');
    assert.equal(await place(), before, "nor does Select all");
    assert.deepEqual(await page.evaluate(`[...document.querySelectorAll('#modal [data-se-tick^="add:"]')].map((t) => t.checked)`), [true, true, true]);
    await click('#modal [data-act="se-scan-all"]');
    assert.equal(await page.evaluate(`document.querySelectorAll('#modal [data-se-tick^="add:"]:checked').length`), 0);
    await click('#modal [data-act="so-step"][data-id="2"]');
    assert.equal(await place(), 0, "the next step starts at its top");
    await click('#modal [data-act="so-step"][data-id="1"]');
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1500, deviceScaleFactor: 1, mobile: false });
    await click('#modal [data-se-tick="add:designs"]');
    await click('#modal [data-se-tick="add:repos/landing"]');
    await click('#modal [data-se-tick="add:site"]');
    await click('#modal [data-se-tick="clone:loom-pitch"]');
    await shot("1-existing");

    await click('#modal [data-act="se-scan-use"][data-id="loom-api"]');
    await until(`!${q('#modal [data-act="se-scan-use"]')}`, "the loose repo is linked");
    assert.equal(await page.evaluate(`${q('#modal [data-se-tick="add:designs"]')}.checked`), true, "ticks survive a re-read of the same folder");

    await click('#modal [data-act="so-step"][data-id="4"]');
    await click("#modal .sw-foot .fr-btn:last-child");
    await until(`${q("#modal-error")}?.textContent.includes("Relay unreachable")`, "the first try fails after the Space was changed");
    await page.evaluate("window.__firstTry = window.__calls.splice(0)");
    await click("#modal .sw-foot .fr-btn:last-child");
    await until(`window.__calls.some(([op]) => op === "desktop.spaceRepoClone")`, "finish setup");
    await until(`document.body.textContent.includes("no access")`, "a failed clone is said");
    const retry = await page.evaluate("window.__calls");
    assert.deepEqual(retry.filter(([op]) => op === "desktop.spaceRepoLink").map(([, p]) => p.name), ["site"], "a retry still links what the first try added");
    const calls = Object.fromEntries((await page.evaluate("[...window.__firstTry, ...window.__calls]")).map(([op, p]) => [op.replace("desktop.space", ""), p]));
    assert.ok(calls.Update.folders.includes("designs"));
    assert.deepEqual(calls.Update.repos.map((r) => r.name), ["loom-pitch", "loom-api", "landing", "site"]);
    assert.deepEqual([calls.Onboard.pathMode, calls.Onboard.customBase], ["folder", WS]);
    assert.ok(calls.Onboard.folders.includes("designs"));
    assert.equal(calls.RepoClone.name, "loom-pitch");
    assert.deepEqual(errors, []);
    console.log(`PASS setup scan in the wizard (${lang})`);
  }));
} finally {
  await browser.close?.();
  server.close();
}
process.exit(0);
