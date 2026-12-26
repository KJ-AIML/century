#!/usr/bin/env node
// Order and groups of the Space rail (ui/space-groups.js). Pure checks always run: storage on
// this device, the move / group / ungroup rules, Spaces that come and go, unread marks and
// escaping. With CHROME_PATH set the real app (tests/visual fixtures) runs the flows with a real
// pointer and keys: reorder, group, open, drag out, cancel, rename, menus, a reload.
// SHOTS=dir also saves PNGs (SHOT_THEME=light, SHOT_LANG=th).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  LAYOUT_KEY, readLayout, writeLayout, withSpaces, railRows, moveItem, combine, ungroup, renameGroup, toggleGroup, step, freeName, groupOf, railItems, groupDialog,
} from "../ui/space-groups.js";

const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../ui");
const memStore = (value) => { const m = new Map(value === undefined ? [] : [[LAYOUT_KEY, value]]); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)) }; };
const sps = (...ids) => ids.map((id) => ({ id, name: id }));
const none = { items: [], open: {} };
// "a [G b c] d": what the rail shows.
const seen = (layout, spaces) => railRows(layout, spaces).map((r) => (r.group ? `[${r.group.name} ${r.spaces.map((x) => x.id).join(" ")}]` : r.space.id)).join(" ");

// ---------- storage ----------
{
  assert.deepEqual(readLayout(memStore()), none);
  assert.deepEqual(readLayout(memStore("{broken")), none);
  assert.deepEqual(readLayout(null), none);
  const messy = { items: ["a", "a", 7, null, { id: "g", name: " Pro\nducts ", spaces: ["b", "a", "c", 3] }, { id: "g", name: "again", spaces: ["d", "e"] }, { id: "h", name: "", spaces: ["d"] }, { id: "k", name: "One", spaces: ["f"] }], open: { g: true, h: true, k: "yes" } };
  assert.deepEqual(readLayout(memStore(JSON.stringify(messy))), { items: ["a", { id: "g", name: "Pro ducts", spaces: ["b", "c"] }, "f"], open: { g: true } });
  const store = memStore(), saved = { items: ["a", { id: "g", name: "G", spaces: ["b", "c"] }], open: { g: true } };
  writeLayout(saved, store);
  assert.deepEqual(readLayout(store), saved, "round trip");
  assert.throws(() => writeLayout(saved, null));
}

// ---------- rules ----------
{
  const all = sps("a", "b", "c", "d");
  const base = withSpaces(none, all.map((x) => x.id));
  assert.equal(seen(none, all), "a b c d", "no saved layout keeps the rail's own order");
  assert.equal(seen(moveItem(base, "d", { ref: "b" }), all), "a d b c");
  assert.equal(seen(moveItem(base, "a", { ref: "c", after: true }), all), "b c a d");
  assert.equal(moveItem(base, "a", { ref: "a" }), base);
  const g = combine(base, "d", "b", "G", "g");
  assert.equal(seen(g, all), "a [G b d] c", "the group takes the target's place");
  assert.equal(seen(moveItem(g, "a", { into: "g" }), all), "[G b d a] c");
  assert.equal(seen(moveItem(g, "a", { ref: "d", into: "g" }), all), "[G b a d] c");
  assert.equal(seen(combine(g, "c", "d", "X", "x"), all), "a [G b d c]", "grouping with a member joins its group");
  assert.equal(seen(moveItem(g, "g", { ref: "c", after: true }), all), "a c [G b d]", "a group moves whole");
  assert.equal(seen(moveItem(combine(g, "c", "a", "H", "h"), "h", { into: "g" }), all), "[G b d] [H a c]", "groups never nest");
  assert.equal(seen(moveItem(g, "d", { ref: "g", after: true }), all), "a b d c", "a group of one is that Space again");
  assert.equal(seen(ungroup(g, "g"), all), "a b d c");
  assert.equal(seen(renameGroup(g, "g", "  New\tname "), all), "a [New name b d] c");
  assert.equal(seen(renameGroup(g, "g", "  "), all), "a [G b d] c");
  assert.equal(railRows(toggleGroup(g, "g"), all)[1].open, true);
  assert.equal(toggleGroup(toggleGroup(g, "g"), "g").open.g, false);
  assert.equal(freeName(renameGroup(g, "g", "Group 1"), "Group"), "Group 2");

  // Spaces come and go: a new one is last, a missing one keeps its place.
  assert.equal(seen(g, sps("a", "b", "c", "d", "e")), "a [G b d] c e");
  assert.equal(seen(g, sps("a", "b", "c")), "a b c", "one visible member is a plain tile");
  assert.equal(seen(moveItem(withSpaces(g, []), "c", { ref: "a" }), all), "c a [G b d]", "moving others keeps the hidden member");
  // Every Space is on the rail exactly once after any move.
  for (const l of [g, combine(g, "a", "c", "H", "h"), moveItem(g, "d", {}), ungroup(g, "g")])
    assert.deepEqual(railRows(l, all).flatMap((r) => (r.group ? r.spaces : [r.space]).map((x) => x.id)).sort(), ["a", "b", "c", "d"]);

  // Keyboard steps.
  assert.equal(step(none, all, "a", -1), null);
  assert.equal(step(none, all, "d", 1), null);
  assert.equal(seen(step(none, all, "a", 1), all), "b a c d");
  assert.equal(seen(step(g, all, "a", 1), all), "[G b d] a c", "past a whole group");
  assert.equal(seen(step(g, all, "g", -1), all), "[G b d] a c");
  assert.equal(seen(step(g, all, "b", 1), all), "a [G d b] c");
  assert.equal(seen(step(g, all, "b", -1), all), "a b d c", "past the edge leaves the group");
  assert.equal(groupOf(g, "a"), null);
}

// ---------- markup ----------
{
  const evil = '<img src=x onerror=alert(1)>';
  const layout = { items: [{ id: "g", name: evil, spaces: ["a", "b"] }], open: {} };
  const s = { spacesList: sps("a", "b"), activeSpaceId: "a", unread: { t1: { unread: 3, mentions: 2 }, t2: { unread: 1, mentions: 1 } },
    data: { localSpaces: { channels: [{ spaceId: "a", channelId: "1", localTaskId: "t1" }, { spaceId: "b", channelId: "2", localTaskId: "t2" }] } } };
  const opts = { tile: (sp) => `<t ${sp.id}>`, letters: (sp) => sp.name.toUpperCase(), layout };
  const closed = railItems(s, opts);
  assert.ok(!closed.includes("<img"));
  assert.match(closed, /aria-expanded="false"/);
  assert.match(closed, /has-active/);
  assert.match(closed, /server-mention" aria-hidden="true">3</, "mentions of the whole group");
  assert.ok(!closed.includes("<t a>"));
  const open = railItems(s, { ...opts, layout: { ...layout, open: { g: true } } });
  assert.match(open, /role="group"[\s\S]*<t a><t b><\/div>$/);
  assert.ok(!open.includes("server-mention"), "an open group leaves the marks to its Spaces");
  assert.ok(!groupDialog({ dialog: { id: "g", name: `"${evil}` } }).includes("<img"));
}
console.log("PASS Space rail groups: storage, move / group / ungroup rules, keyboard steps, missing Spaces, marks, escaping.");

if (!process.env.CHROME_PATH) {
  console.log("SKIP Space rail groups in Chrome (set CHROME_PATH to run it).");
  process.exit(0);
}

// ---------- Chrome ----------
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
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
const lang = process.env.SHOT_LANG || "", theme = process.env.SHOT_THEME || "dark";
// The fixture clears localStorage on every load; keep the layout like a restart would.
const KEEP = `window.__sgKeep = localStorage.getItem(${JSON.stringify(LAYOUT_KEY)});`;
const RESTORE = `if (window.__sgKeep) localStorage.setItem(${JSON.stringify(LAYOUT_KEY)}, window.__sgKeep);`;
const EXTRA = `(() => {
  const real = window.__TAURI__.core.invoke;
  window.__marked = [];
  window.__TAURI__.core.invoke = async (cmd, args) => {
    const op = args?.op;
    if (op === "unread.mark") window.__marked.push(args.payload.taskId);
    const out = await real(cmd, args);
    // Loom has two unread posts.
    if (op === "snapshot" && out?.localSpaces && !out.localSpaces.channels.some((c) => c.spaceId === "lo")) out.localSpaces.channels.push({ spaceId: "lo", channelId: "c-lo", localTaskId: "t3", kind: "chat" });
    if (op === "unread.counts") return { tasks: window.__marked.includes("t3") ? {} : { t3: { unread: 2, mentions: 0, readSeq: 1, lastSeq: 9, firstUnreadSeq: 2 } } };
    if (op === "relay.list" && Array.isArray(out)) {
      const extra = [["Loom", "lo"], ["PanoLatch", "pa"], ["Talvyn", "ta"]].map(([label, localSpaceId]) => ({ label, localSpaceId }));
      return out.map((r) => (r.id === "home" ? { ...r, spaces: [...r.spaces, ...extra] } : r));
    }
    return out;
  };
})();`;
const browser = await launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  for (const source of [KEEP, initScript({ kind: "space", theme, platform: "windows", lang, view: { view: "space", activeSpaceId: "sp1" } }), RESTORE, EXTRA])
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
  const load = async () => {
    const loaded = page.once("Page.loadEventFired");
    await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
    await loaded;
    await until(`document.querySelector('#server-rail [data-id="ta"], #server-rail .sg-tile')`, "the rail has its Spaces");
  };
  const until = async (expr, what, ms = 5000) => {
    for (let t = 0; t < ms; t += 50) { if (await page.evaluate(`Boolean(${expr})`)) return; await sleep(50); }
    throw Error("Timed out: " + what + (errors.length ? "\n" + errors.join("\n") : "") + "\nrail: " + (await rail()));
  };
  // "sp1 [lo pa] ta": open groups in brackets, closed ones as (n).
  const rail = () => page.evaluate(`[...document.querySelectorAll('#server-rail > .sg-group, #server-rail > .sg-tile, #server-rail > [data-act="select-space"]')].map((el) =>
    el.matches(".sg-group") ? "[" + [...el.querySelectorAll('[data-act="select-space"]')].map((x) => x.dataset.id).join(" ") + "]" : el.matches(".sg-tile") ? "(" + el.querySelectorAll("i").length + ")" : el.dataset.id).join(" ")`);
  const shows = async (want, what) => { for (let t = 0; t < 2000; t += 50) { if ((await rail()) === want) return; await sleep(50); } assert.equal(await rail(), want, what); };
  const box = (sel) => page.evaluate(`(() => { const r = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, bottom: r.bottom }; })()`);
  const id = (x) => `#server-rail [data-id="${x}"]`;
  const mouse = (type, x, y, more = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...more });
  const press = async (key, code, modifiers = 0) => { for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code, modifiers }); };
  const drag = async (from, to, { drop = true, shot } = {}) => {
    const a = await box(from);
    await mouse("mousePressed", a.x, a.y);
    await mouse("mouseMoved", a.x + 3, a.y + 8);
    await mouse("mouseMoved", to.x, to.y);
    if (shot) await snap(shot);
    if (drop) { await mouse("mouseReleased", to.x, to.y); await sleep(60); }
  };
  const click = async (sel) => { const p = await box(sel); await mouse("mousePressed", p.x, p.y); await mouse("mouseReleased", p.x, p.y); };
  const snap = async (name) => {
    if (!process.env.SHOTS) return;
    mkdirSync(process.env.SHOTS, { recursive: true });
    await sleep(250);
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: 720, height: 560, scale: 1.5 } });
    writeFileSync(join(resolve(process.env.SHOTS), `${name}-${theme}${lang ? "-" + lang : ""}.png`), Buffer.from(data, "base64"));
  };
  const menuItem = async (sel, text) => {
    await page.evaluate(`document.querySelector(${JSON.stringify(sel)}).dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }))`);
    await pick(text);
  };
  const pick = async (text) => {
    const find = `[...document.querySelectorAll(".ctx-item")].find((b) => ${JSON.stringify(text)}.some((t) => b.textContent.includes(t)))`;
    await until(find, "menu item " + text[0]);
    await page.evaluate(`${find}.click()`);
  };
  const activeSpace = () => page.evaluate(`document.querySelector('#server-rail .is-active')?.dataset.id || ""`);

  await load();
  const start = await rail();
  assert.deepEqual(start.split(" ").sort(), ["lo", "pa", "sp1", "sp2", "ta"]);
  const first = start.split(" ")[0], last = start.split(" ").at(-1);

  // Reorder: the last Space above the first. The release never opens the Space.
  const top = await box(id(first));
  await drag(id(last), { x: top.x, y: top.top + 2 }, { shot: "1-reorder" });
  const order = [last, ...start.split(" ").slice(0, -1)];
  await shows(order.join(" "), "dropped above the first");
  assert.equal(await activeSpace(), "sp1", "a drag does not open the Space");
  // Esc cancels.
  await drag(id(last), { x: top.x, y: (await box(id(order[3]))).bottom }, { drop: false });
  await press("Escape", 27);
  await mouse("mouseReleased", 400, 400);
  await shows(order.join(" "), "Esc cancels");
  assert.equal(await page.evaluate(`document.querySelectorAll(".sg-ghost, .sg-line, .is-dragging, .is-drop").length`), 0);

  // Back to a known order through storage, then group Loom + PanoLatch.
  await page.evaluate(`localStorage.setItem(${JSON.stringify(LAYOUT_KEY)}, JSON.stringify({ items: ["sp1", "lo", "pa", "ta", "sp2"] }))`);
  await load();
  await shows("sp1 lo pa ta sp2", "the saved order survives a restart");
  await drag(id("pa"), await box(id("lo")), { shot: "2-group" });
  await shows("sp1 (2) ta sp2", "dropping on a Space groups them");
  await snap("3-closed");
  // Drop a third one into the closed group, then open it.
  await drag(id("ta"), await box("#server-rail .sg-tile"));
  await shows("sp1 (3) sp2");
  await click("#server-rail .sg-tile");
  await shows("sp1 [lo pa ta] sp2", "a click opens the group");
  await snap("4-open");
  // Reorder inside it, then drag one out below it.
  const lo = await box(id("lo"));
  await drag(id("ta"), { x: lo.x, y: lo.top + 2 });
  await shows("sp1 [ta lo pa] sp2");
  const sp2 = await box(id("sp2"));
  await drag(id("ta"), { x: sp2.x + 30, y: sp2.top + 1 }, { shot: "5-drag-out" });
  await shows("sp1 [lo pa] ta sp2", "dragged out of the group");
  // The whole group moves by its folder button.
  await drag("#server-rail .sg-tile", { x: sp2.x, y: (await box(id("sp2"))).bottom - 2 });
  await shows("sp1 ta sp2 [lo pa]");

  // Keyboard: Alt+arrows move and keep the focus.
  await page.evaluate(`document.querySelector('${id("sp2")}').focus()`);
  await press("ArrowUp", 38, 1);
  await shows("sp1 sp2 ta [lo pa]");
  assert.equal(await page.evaluate("document.activeElement.dataset.id"), "sp2");
  // F2 renames; the group survives a restart, open as it was.
  await page.evaluate(`document.querySelector("#server-rail .sg-tile").focus()`);
  await press("F2", 113);
  await until(`document.querySelector('#modal[open] [data-form="sg-rename"] input')`, "the rename dialog");
  await page.evaluate(`(() => { const f = document.querySelector('[data-form="sg-rename"]'); f.elements.name.value = "Products"; f.requestSubmit(); })()`);
  await until(`document.querySelector("#server-rail .sg-tile")?.title.startsWith("Products")`, "the new name");
  assert.equal(await page.evaluate(`document.getElementById("modal").open`), false);
  await load();
  await shows("sp1 sp2 ta [lo pa]");

  // Menus.
  await page.evaluate(`document.querySelector("#server-rail .sg-tile").dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 260 }))`);
  await until(`document.querySelector(".ctx-menu")`, "the group menu");
  await snap("6-group-menu");
  await press("Escape", 27);
  await page.evaluate(`document.querySelector('${id("ta")}').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }))`);
  await until(`document.querySelector('.ctx-item[data-act="space-settings"]')`, "the Space menu keeps its own items");
  await snap("7-space-menu");
  await pick(["Move to group", "ย้ายเข้ากลุ่ม"]);
  await pick(["Products"]);
  await shows("sp1 sp2 [lo pa ta]");
  await menuItem(id("ta"), ["Remove from group", "นำออกจากกลุ่ม"]);
  await shows("sp1 sp2 [lo pa] ta");
  // A closed group carries its Spaces' unread mark until they are marked read.
  await click("#server-rail .sg-tile");
  await until(`document.querySelector("#server-rail .sg-tile[aria-expanded=false] .server-unread")`, "the closed group shows the unread mark");
  await snap("8-unread");
  await menuItem("#server-rail .sg-tile", ["Mark all as read", "อ่านแล้วทั้งหมด"]);
  await until(`!document.querySelector("#server-rail .server-unread")`, "marked read");
  assert.deepEqual(await page.evaluate("window.__marked"), ["t3"]);
  await menuItem("#server-rail .sg-tile", ["Ungroup", "แยกกลุ่ม"]);
  await shows("sp1 sp2 lo pa ta");
  // A plain click still opens a Space.
  await click(id("sp2"));
  await until(`document.querySelector('#server-rail .is-active')?.dataset.id === "sp2"`, "a click opens the Space");
  assert.deepEqual(errors, []);
  console.log("PASS Space rail groups in Chrome: reorder, group, open, drag out, move a group, Esc, keyboard, rename, restart, menus.");
} finally {
  await browser.close();
  server.close();
}
