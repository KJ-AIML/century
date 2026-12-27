#!/usr/bin/env node
// Surface: Flat (default) / Liquid (Settings > Appearance > Surface).
// Static: the Flat token block turns sheen, elevation, gradient fills and blur off, cards and
// dialogs get the 6px radius, and the card/dialog styles read the surface tokens (no hard-coded
// sheen or --shadow-3 left in ui/*.css). With CHROME_PATH set, in the real app (tests/visual
// fixtures): html[data-surface] before the first frame, the setting persists per device, the
// switch applies at once, and in Black, Graphite and Light the Flat tokens resolve to nothing
// (box-shadow none or transparent no-op layers, background-image none, backdrop-filter none).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../ui");
const read = (f) => readFileSync(join(UI, f), "utf8");

// ---------- static ----------
const semantic = read("tokens/semantic.css");
const block = (sel) => {
  const i = semantic.indexOf(sel + " {");
  assert.ok(i >= 0, `semantic.css has ${sel}`);
  const body = semantic.slice(i + sel.length + 2, semantic.indexOf("}", i));
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const flat = block(':root[data-surface="flat"]');
for (const t of ["--surface-sheen", "--surface-elev-1", "--surface-elev-2"]) assert.equal(flat[t], "var(--surface-none)", `${t} draws nothing in Flat`);
for (const t of ["--surface-fill", "--surface-fill-tall", "--surface-blur", "--surface-scrim-blur"]) assert.equal(flat[t], "none", `${t} is none in Flat`);
assert.equal(flat["--surface-elev-3"], "var(--card-frame-border)", "floating surfaces keep only the hairline");
assert.equal(flat["--surface-fill-base"], "var(--bg-surface)", "Flat fills are solid");
for (const t of ["--card-radius", "--card-radius-lg", "--dialog-radius"]) assert.equal(flat[t], "6px", `${t} is 6px in Flat`);
assert.match(semantic, /--card-frame-border: 0 0 0 1px var\(--border-subtle\);/);
assert.match(read("tokens/legacy-aliases.css"), /--shadow-lg: var\(--surface-elev-3\);/);
for (const f of readdirSync(UI).filter((f) => f.endsWith(".css"))) {
  const css = read(f);
  assert.ok(!/inset 0 1px (0 )?var\(--glint\)/.test(css), `${f}: glossy sheen goes through --surface-sheen`);
  assert.ok(!/var\(--shadow-3\)/.test(css), `${f}: floating elevation goes through --surface-elev-3`);
  // (a component fill token like first-run's --fr-card-fill may define its own gradient, with a Flat override)
  assert.ok(!/linear-gradient\(var\(--bg-inset\), var\(--bg-surface\)/.test(css.replace(/--[\w-]+:\s*linear-gradient[^;]*;/g, "")), `${f}: glossy fills go through --surface-fill`);
  assert.ok(!/backdrop-filter:\s*blur/.test(css.replace(/\.ob-solid-glass[\s\S]*?\}/g, "")), `${f}: backdrop blur goes through --surface-blur`);
}
const html = read("index.html");
assert.ok(html.indexOf('src="appearance.js"') < html.indexOf('rel="stylesheet"'), "appearance.js runs before any stylesheet");
assert.match(read("appearance.js"), /root\.dataset\.surface = cfg\.uiSurface === "liquid" \? "liquid" : "flat";/);
assert.match(read("settings.js"), /seg\("set-ui-surface", cfg\.uiSurface, \[\["liquid", t\("Liquid", "ลิควิด"\)\], \["flat", t\("Flat", "เรียบ"\)\]\]/);
assert.match(read("settings.js"), /t\("Surface", "พื้นผิว"\)/);

// readSettings / saveSettings with a stub localStorage.
const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k), clear: () => store.clear() };
const { readSettings, saveSettings, SURFACES } = await import("../ui/settings.js");
assert.deepEqual(SURFACES, ["liquid", "flat"]);
assert.equal(readSettings().uiSurface, "flat", "Flat is the default");
saveSettings({ language: "th" });
assert.equal("uiSurface" in JSON.parse(store.get("century-settings-v1")), false, "saving another setting does not record a surface nobody chose");
assert.equal(readSettings().uiSurface, "flat");
saveSettings({ uiSurface: "liquid" });
saveSettings({ language: "en" });
assert.equal(readSettings().uiSurface, "liquid", "a chosen Liquid is kept, also after another setting is saved");
saveSettings({ uiSurface: "flat" });
assert.equal(JSON.parse(store.get("century-settings-v1")).uiSurface, "flat", "saved per device");
assert.equal(readSettings().uiSurface, "flat");
store.set("century-settings-v1", JSON.stringify({ uiSurface: "glass" }));
assert.equal(readSettings().uiSurface, "flat", "an unknown value falls back to Flat");
delete globalThis.localStorage;
console.log("PASS surface tokens, Flat overrides, no hard-coded sheen/elevation/blur, setting read/save.");

if (!process.env.CHROME_PATH) {
  console.log("SKIP surface DOM check (set CHROME_PATH to run it in Chrome).");
  process.exit(0);
}

// ---------- Chrome ----------
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
  if (!(file === UI || file.startsWith(UI + sep)) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await launch();
const space = { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-board" };
const desk = { view: "desk", workspaceId: "ws1" };

async function app({ theme = "dark", surface = "", kind = "space", view = space, settings = null } = {}) {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error" || p.type === "warning") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 880, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind, theme, platform: "macos", view, surface }) });
  // A saved settings blob from an earlier run (simulates the next launch on this device).
  if (settings) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `localStorage.setItem("century-settings-v1", ${JSON.stringify(settings)});` });
  // What the first frame sees.
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `requestAnimationFrame(() => { window.__firstSurface = document.documentElement.dataset.surface; window.__firstStyled = !!document.styleSheets.length; });` });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  await sleep(900);
  const ev = (fn) => page.evaluate(`(${fn})()`);
  const until = async (fn, what, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (await ev(fn)) return; await sleep(50); } throw Error("Timed out: " + what); };
  const click = (sel) => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw Error("no " + ${JSON.stringify(sel)}); el.click(); return true; })()`);
  return { page, ev, until, click, errors };
}

// A box-shadow that draws nothing except (optionally) one 1px hairline ring.
const layers = (v) => (v === "none" ? [] : v.split(/,(?![^(]*\))/).map((s) => s.trim()));
const visible = (v) => layers(v).filter((l) => !/rgba\(\d+, \d+, \d+, 0\)/.test(l) && !/^transparent/.test(l));
const isHairline = (l) => /^rgba?\([^)]*\) 0px 0px 0px 1px$/.test(l);

try {
  // Default: Flat, decided before the first frame.
  const fresh = await app();
  assert.equal(await fresh.ev(() => window.__firstSurface), "flat", "a new install starts Flat");
  await fresh.page.close();
  // A chosen Liquid stays.
  const a = await app({ surface: "liquid" });
  assert.equal(await a.ev(() => window.__firstSurface), "liquid", "first frame is Liquid");
  assert.equal(await a.ev(() => document.documentElement.dataset.surface), "liquid");
  const liquidCard = await a.ev(() => { const s = getComputedStyle(document.querySelector("#page .bd-card")); return { shadow: s.boxShadow, image: s.backgroundImage, radius: s.borderRadius }; });
  assert.ok(visible(liquidCard.shadow).length >= 3 && /gradient/.test(liquidCard.image) && liquidCard.radius === "8px", "Liquid card keeps sheen, ring, elevation and gloss");
  assert.deepEqual(a.errors, []);
  await a.page.close();

  for (const theme of ["dark", "graphite", "light"]) {
    // Flat, saved earlier: applied before the first frame.
    const f = await app({ theme, surface: "flat" });
    assert.equal(await f.ev(() => window.__firstSurface), "flat", `${theme}: first frame is already Flat (no flash)`);
    const tokens = await f.ev(() => { const s = getComputedStyle(document.documentElement); return Object.fromEntries(["--surface-sheen", "--surface-elev-1", "--surface-elev-2", "--surface-fill", "--surface-fill-tall", "--surface-blur", "--surface-scrim-blur", "--card-radius", "--dialog-radius"].map((t) => [t, s.getPropertyValue(t).trim()])); });
    for (const t of ["--surface-fill", "--surface-fill-tall", "--surface-blur", "--surface-scrim-blur"]) assert.equal(tokens[t], "none", `${theme}: ${t}`);
    for (const t of ["--surface-sheen", "--surface-elev-1", "--surface-elev-2"]) assert.equal(tokens[t], "0 0 transparent", `${theme}: ${t} is a no-op layer`);
    assert.equal(tokens["--card-radius"], "6px"); assert.equal(tokens["--dialog-radius"], "6px");
    const card = await f.ev(() => { const s = getComputedStyle(document.querySelector("#page .bd-card")); return { shadow: s.boxShadow, image: s.backgroundImage, color: s.backgroundColor, radius: s.borderRadius }; });
    const cardLayers = visible(card.shadow);
    assert.ok(cardLayers.length === 1 && isHairline(cardLayers[0]), `${theme}: Flat card has only the hairline (${card.shadow})`);
    assert.ok(card.image.split(", ").every((l) => l === "none"), `${theme}: Flat card has no gradient (${card.image})`);
    assert.notEqual(card.color, "rgba(0, 0, 0, 0)", `${theme}: Flat card fill is solid`);
    assert.equal(card.radius, "6px");
    // A dialog and a popover: no elevation, no blur, a hairline edge.
    await f.click(".topbar .search-trigger");
    await f.until(() => document.querySelector("#modal[open] #search-box"), "search dialog");
    const dlg = await f.ev(() => { const s = getComputedStyle(document.querySelector("#modal")); const b = getComputedStyle(document.querySelector("#modal"), "::backdrop"); return { shadow: s.boxShadow, radius: s.borderRadius, blur: b.backdropFilter }; });
    assert.ok(visible(dlg.shadow).every(isHairline), `${theme}: dialog has no elevation (${dlg.shadow})`);
    assert.equal(dlg.radius, "6px", `${theme}: dialog radius`);
    assert.equal(dlg.blur, "none", `${theme}: no scrim blur`);
    assert.deepEqual(f.errors, [], `${theme}: no console errors`);
    await f.page.close();
  }

  // The switch in Settings > Appearance: instant, saved, and kept on the next launch.
  const s = await app({ kind: "local", view: desk, surface: "liquid" });
  await s.click('#rail-profile [data-view="settings"]');
  await s.until(() => document.body.dataset.screen === "settings", "settings");
  await s.click('.set-nav-item[data-id="appearance"]');
  await s.until(() => document.querySelector('[data-act="set-ui-surface"][data-id="liquid"].is-on'), "Surface row, Liquid on");
  await s.click('[data-act="set-ui-surface"][data-id="flat"]');
  await s.until(() => document.documentElement.dataset.surface === "flat", "Flat applied without restart");
  assert.equal(await s.ev(() => document.querySelector('[data-act="set-ui-surface"][data-id="flat"]').getAttribute("aria-pressed")), "true");
  assert.equal(await s.ev(() => getComputedStyle(document.querySelector("#page .ap-card")).borderRadius), "6px", "restyled at once");
  const saved = await s.ev(() => localStorage.getItem("century-settings-v1"));
  assert.equal(JSON.parse(saved).uiSurface, "flat");
  assert.deepEqual(s.errors, []);
  await s.page.close();

  const next = await app({ settings: saved });
  assert.equal(await next.ev(() => window.__firstSurface), "flat", "the saved choice is used from the first frame of the next launch");
  await next.page.close();

  const back = await app({ kind: "local", view: desk, settings: saved });
  await back.click('#rail-profile [data-view="settings"]');
  await back.until(() => document.body.dataset.screen === "settings", "settings");
  await back.click('.set-nav-item[data-id="appearance"]');
  await back.until(() => document.querySelector('[data-act="set-ui-surface"][data-id="flat"].is-on'), "Flat shown as on");
  await back.click('[data-act="set-ui-surface"][data-id="liquid"]');
  await back.until(() => document.documentElement.dataset.surface === "liquid", "back to Liquid");
  assert.equal(JSON.parse(await back.ev(() => localStorage.getItem("century-settings-v1"))).uiSurface, "liquid");
  await back.page.close();
  console.log("PASS surface in Chrome: Flat default, chosen Liquid kept, Flat before first paint in Black/Graphite/Light, cards/dialog flat, switch instant and saved.");
} finally {
  await browser.close();
  server.close();
}
