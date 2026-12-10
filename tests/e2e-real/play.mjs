#!/usr/bin/env node
// Century "play session" driver: the real-use harness (local relay + two real windowless
// backends) with the real ui/ in headless Chrome for device A (and optionally B), driven by real
// mouse clicks and key presses, with a screenshot at each step. Used for the QA play sessions in
// docs/team/2026-12-10-loki-qa-play.md.
//
//   CHROME_PATH=... CARGO_TARGET_DIR=... node tests/e2e-real/play.mjs [--no-build] [--port 47900]
//       Starts everything and listens on 127.0.0.1:<port>. POST a JS body to /run; it runs as an
//       async function with the helpers below in scope and answers { ok, value, errors }.
//         curl -s localhost:47900/run --data-binary 'await click("[data-act=intro-next]"); return shot("intro-2")'
//   ... play.mjs --script journeys.mjs     run a script module (default export: async (h) => {})
//       and exit; the exit code is 1 when a step throws or the console reported an error.
//
// Helpers (all take an optional { page } = pageA | pageB):
//   click(sel) real mouse click at the element centre (scrolled into view)   drag(from, to)
//   type(text) insert text into the focused element    key("Meta+K"), key("Tab"), key("Escape")
//   fill(sel, text) focus + select all + type          wait(sel|fn-expr, ms)   ev(expr)
//   shot(name) -> PNG path under $PLAY_OUT (default /tmp/w2-qa-play)
//   size(w, h)   prefs({ themeMode, language, accentColor, uiDensity }) + reload
//   focused() a short description of document.activeElement
//   overflow() elements wider than their scroll parent / the viewport (layout bugs)
//   relayStop() / relayStart() take the local relay down and back on the same port
//   seed() runs the backend flows from flows.mjs (two onboarded devices, chat, board, issues...)
//   A, B, relay, work, pageA, pageB (null until openB()), openB() -> page B, onB() -> { page: pageB }
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { launch } from "../visual/cdp.mjs";
import { flows } from "./flows.mjs";
import { repoRoot, sleep, startDevice, startRelay, targetDir, waitFor, workDir } from "./lib.mjs";
import { bridge, serve } from "./ui.mjs";

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const PORT = Number(opt("--port", 47900));
const SCRIPT = opt("--script");
const OUT = resolve(process.env.PLAY_OUT || "/tmp/w2-qa-play");
mkdirSync(OUT, { recursive: true });

if (!args.includes("--no-build")) {
  execFileSync("cargo", ["build", "--locked", "--manifest-path", join(repoRoot, "src-tauri", "Cargo.toml"),
    "--bin", "century-e2e-host", "--bin", "century-board"], { stdio: "inherit", env: { ...process.env, CARGO_TARGET_DIR: targetDir } });
}

const work = workDir();
let relay = await startRelay(work);
const A = await startDevice(work, "Play Mac A", relay);
const B = await startDevice(work, "Play Mac B", relay);
console.log(`work ${work}\nrelay ${relay.url} secret ${relay.secret}\nA ${A.base}  B ${B.base}`);

const browser = await launch();
const errors = [];
let shotNo = readdirSync(OUT).filter((f) => f.endsWith(".png")).length; // keep earlier sessions' shots

async function openPage(device, tag) {
  const server = await serve(device);
  const page = await browser.newPage();
  page.tag = tag;
  await page.send("Runtime.enable");
  await page.send("Log.enable");
  await page.send("Page.enable");
  page.on("Runtime.consoleAPICalled", (e) => {
    if (["error", "warning"].includes(e.type)) errors.push(`[${tag}] console.${e.type}: ` + e.args.map((a) => a.value ?? a.description).join(" "));
  });
  page.on("Runtime.exceptionThrown", (e) => errors.push(`[${tag}] exception: ` + (e.exceptionDetails.exception?.description || e.exceptionDetails.text)));
  page.on("Log.entryAdded", (e) => { if (e.entry.level === "error") errors.push(`[${tag}] log: ${e.entry.text} ${e.entry.url || ""}`); });
  const pickDir = join(work, `picked-${tag}`);
  mkdirSync(pickDir, { recursive: true });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: bridge(pickDir) });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 880, deviceScaleFactor: 1, mobile: false });
  page.url = `http://127.0.0.1:${server.address().port}/index.html`;
  await page.send("Page.navigate", { url: page.url });
  await waitFor("app boot", () => page.evaluate(`!document.querySelector('#page .boot')`), { timeout: 30_000 });
  return page;
}

const pageA = await openPage(A, "A");
let pageB = null;
const q = JSON.stringify;
const pg = (o) => o?.page || pageA;
// A hung renderer (an endless loop in ui/) answers nothing: fail the step after 20 s instead.
const ev = (expr, o) => Promise.race([pg(o).evaluate(expr),
  sleep(20_000).then(() => { throw new Error(`page ${pg(o).tag} did not answer in 20 s (hung renderer?)`); })]);

async function wait(selOrExpr, ms = 10_000, o) {
  const expr = /^[#.\[a-z*]/i.test(selOrExpr) && !selOrExpr.includes("(") ? `!!document.querySelector(${q(selOrExpr)})` : selOrExpr;
  return waitFor(selOrExpr, () => ev(expr, o), { timeout: ms, every: 150 });
}
async function center(sel, o) {
  await wait(sel, 10_000, o);
  return ev(`(() => { const el = document.querySelector(${q(sel)}); el.scrollIntoView({ block: "nearest", inline: "nearest" });
    const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; })()`, o);
}
async function click(sel, o) {
  const p = await center(sel, o);
  if (!p.w || !p.h) throw new Error(`${sel} is not visible (0 size)`);
  const hit = await ev(`(() => { const el = document.elementFromPoint(${p.x}, ${p.y}); const t = document.querySelector(${q(sel)});
    return !el ? "nothing" : (t === el || t.contains(el)) ? "" : (el.id ? "#" + el.id : el.className?.toString?.() || el.tagName); })()`, o);
  if (hit) console.log(`  note: click ${sel} lands on ${hit} (covered?)`);
  const m = (type, extra = {}) => pg(o).send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1, ...extra });
  await m("mouseMoved", { button: "none" });
  await m("mousePressed", { buttons: 1 });
  await m("mouseReleased", { buttons: 0 });
  await sleep(120);
  return hit || "ok";
}
const VK = { ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Enter: 13, Home: 36, End: 35, Escape: 27, Tab: 9, Backspace: 8, Delete: 46, " ": 32, "`": 192, PageDown: 34, PageUp: 33 };
async function drag(from, to, o) {
  const a = await center(from, o), b = await center(to, o);
  const m = (type, p, extra = {}) => pg(o).send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", clickCount: 1, ...extra });
  await m("mouseMoved", a, { button: "none" });
  await m("mousePressed", a, { buttons: 1 });
  for (let i = 1; i <= 10; i++) { await m("mouseMoved", { x: a.x + (b.x - a.x) * i / 10, y: a.y + (b.y - a.y) * i / 10 }, { buttons: 1 }); await sleep(20); }
  await m("mouseReleased", b, { buttons: 0 });
  await sleep(200);
}
async function key(combo, o) {
  const parts = combo.split("+");
  let k = parts.pop();
  if (k === "" && combo.endsWith("+")) k = "+";
  const mods = (parts.includes("Alt") ? 1 : 0) | (parts.includes("Ctrl") ? 2 : 0) | (parts.includes("Meta") ? 4 : 0) | (parts.includes("Shift") ? 8 : 0);
  const code = k === "`" ? "Backquote" : k === " " ? "Space" : k.length === 1 ? (/\d/.test(k) ? "Digit" + k : "Key" + k.toUpperCase()) : k;
  const vk = VK[k] || (k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0);
  const text = k.length === 1 && !(mods & 7) ? (mods & 8 ? k.toUpperCase() : k) : k === "Enter" ? "\r" : undefined;
  await pg(o).send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key: k, code, modifiers: mods, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
  await pg(o).send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, modifiers: mods, windowsVirtualKeyCode: vk });
  await sleep(100);
}
async function type(text, o) {
  await pg(o).send("Input.insertText", { text });
  await sleep(60);
}
async function fill(sel, text, o) {
  await click(sel, o);
  await ev(`(() => { const el = document.querySelector(${q(sel)}); el.focus(); el.select?.(); })()`, o);
  await key("Backspace", o);
  await type(text, o);
}
async function shot(name, o) {
  await sleep(250);
  const { data } = await pg(o).send("Page.captureScreenshot", { format: "png" });
  const file = join(OUT, `${String(++shotNo).padStart(3, "0")}-${pg(o).tag}-${name}.png`);
  writeFileSync(file, Buffer.from(data, "base64"));
  return file;
}
async function size(w, h = Math.round(w * 0.65), o) {
  await pg(o).send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: false });
  await sleep(200);
}
async function prefs(patch, o) {
  await ev(`(() => { const k = "century-settings-v1"; const cur = JSON.parse(localStorage.getItem(k) || "{}");
    Object.assign(cur, ${q(patch)}); localStorage.setItem(k, JSON.stringify(cur));
    if (cur.themeMode) localStorage.setItem("century-appearance-v2", cur.themeMode); })()`, o);
  await reload(o);
}
async function reload(o) {
  await pg(o).send("Page.navigate", { url: pg(o).url });
  await sleep(300);
  await waitFor("app boot", () => ev(`!!document.querySelector('#page') && !document.querySelector('#page .boot')`, o), { timeout: 30_000 });
  await sleep(300);
}
const focused = (o) => ev(`(() => { const el = document.activeElement; if (!el || el === document.body) return "body";
  const r = el.getBoundingClientRect();
  return el.tagName.toLowerCase() + (el.id ? "#" + el.id : "") + (el.dataset.act ? "[data-act=" + el.dataset.act + "]" : "") +
    (el.dataset.id ? "[data-id=" + el.dataset.id + "]" : "") + " '" + (el.getAttribute("aria-label") || el.innerText || el.value || "").trim().slice(0, 40) + "'" +
    " @" + Math.round(r.left) + "," + Math.round(r.top) + " in " + (el.closest("dialog,[role=dialog],aside,nav,main,header")?.id || el.closest("dialog,aside,nav,main,header")?.className || "?"); })()`, o);
const overflow = (o) => ev(`(() => { const out = []; const W = innerWidth;
  for (const el of document.querySelectorAll("body *")) {
    if (el.closest("[hidden], dialog:not([open]), [popover]:not(:popover-open), .xterm")) continue;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) continue;
    const cs = getComputedStyle(el); if (cs.visibility === "hidden" || cs.display === "contents") continue;
    if (r.right > W + 1 && cs.position !== "fixed") out.push("past viewport: " + (el.id || el.className || el.tagName) + " right=" + Math.round(r.right));
    else if (el.scrollWidth > el.clientWidth + 2 && ["visible"].includes(cs.overflowX) && el.children.length === 0 && el.innerText?.trim())
      out.push("text overflow: " + (el.id || el.className || el.tagName) + " '" + el.innerText.trim().slice(0, 30) + "'");
  } return [...new Set(out)].slice(0, 30); })()`, o);

async function relayStop() { await relay.stop(); }
async function relayStart() { relay = await startRelay(work, { port: relay.port, secret: relay.secret }); return relay.url; }
const extras = []; // devices the seeded flows start (device C); stopped on shutdown
async function seed(only) {
  const steps = flows({ relay, A, B, startExtra: async (name) => { const dev = await startDevice(work, name, relay); extras.push(dev); return dev; } }).filter((s) => !s.last && (!only || only.test(s.name)));
  const out = [];
  for (const s of steps) {
    try { await s.run(); out.push("PASS " + s.name); } catch (e) { out.push("FAIL " + s.name + ": " + e.message.split("\n")[0]); }
  }
  return out;
}
async function openB() { pageB ||= await openPage(B, "B"); return pageB; }
const onB = () => ({ page: pageB });

const helpers = () => ({ A, B, relay, work, pageA, pageB, openB, onB, ev, wait, click, drag, key, type, fill, shot, size, prefs, reload, focused, overflow, relayStop, relayStart, seed, sleep, q });
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

async function shutdown(code) {
  await Promise.race([browser.close().catch(() => {}), sleep(5000)]);
  await Promise.allSettled([A, B, ...extras].map((d) => d.stop()));
  await relay.stop().catch(() => {});
  console.log(`kept ${work}`);
  process.exit(code);
}

if (SCRIPT) {
  const mod = await import(resolve(SCRIPT));
  let code = 0;
  try { await mod.default(helpers()); } catch (e) { console.error(e); code = 1; }
  if (errors.length) { console.error(errors.join("\n")); code = 1; }
  await shutdown(code);
} else {
  const ctl = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    if (req.url === "/stop") { res.end("bye"); return shutdown(0); }
    const h = helpers();
    let answer;
    const before = errors.length;
    try {
      const fn = new AsyncFunction(...Object.keys(h), body);
      answer = { ok: true, value: await fn(...Object.values(h)) };
    } catch (e) {
      answer = { ok: false, error: String(e?.stack || e).split("\n").slice(0, 4).join("\n") };
    }
    answer.errors = errors.slice(before);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(answer, null, 1));
  });
  ctl.listen(PORT, "127.0.0.1", () => console.log(`PLAY READY http://127.0.0.1:${PORT}/run  shots -> ${OUT}`));
}
