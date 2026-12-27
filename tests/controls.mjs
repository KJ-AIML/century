#!/usr/bin/env node
// Batch 1 · controls: the shared Select (ui/select-menu.js), the shared switch and checkbox
// (ui/controls.css) and the date helper (ui/dates.js). Static and pure checks always run; with
// CHROME_PATH set, the real app (tests/visual fixtures) drives the menu with real keys: open,
// search threshold, filter + count, ↑/↓/Home/End/Enter/Esc, type-ahead, free text, ARIA, focus
// return, change events, and the New session dialog's Model and Effort pickers.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SEARCH_AT, showsSearch, readOptions, filterRows, startIndex, typeahead, menuKey, menuHtml } from "../ui/select-menu.js";
import { clockTime, fullStamp, stamp } from "../ui/dates.js";

const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../ui");
const read = (f) => readFileSync(join(UI, f), "utf8");

// ---------- search threshold ----------
assert.equal(SEARCH_AT, 10);
assert.equal(showsSearch(10), false, "10 options: no search");
assert.equal(showsSearch(11), true, "11 options: search and count");
assert.equal(showsSearch(4, "model id"), true, "free text needs somewhere to type");

// ---------- rows from a <select>-like object (optgroups, hints, disabled) ----------
const opt = (value, label, group, extra = {}) => ({ value, label, textContent: label, dataset: extra.hint ? { hint: extra.hint } : {}, disabled: !!extra.disabled,
  parentElement: group ? { tagName: "OPTGROUP", label: group } : { tagName: "SELECT" } });
const fake = { options: [opt("", "Provider default"), opt("fable", "fable", "Aliases", { hint: "most capable" }), opt("opus", "opus", "Aliases"),
  opt("sonnet", "sonnet", "Aliases"), opt("haiku", "haiku", "Aliases", { disabled: true }), opt("claude-sonnet-5-5", "claude-sonnet-5-5", "From claude models")] };
const rows = readOptions(fake);
assert.deepEqual(rows.map((r) => r.group), ["", "Aliases", "Aliases", "Aliases", "Aliases", "From claude models"]);
assert.equal(rows[1].hint, "most capable");
assert.equal(rows[4].disabled, true);

// ---------- filter, start, type-ahead ----------
assert.deepEqual(filterRows(rows, "SON").map((r) => r.value), ["sonnet", "claude-sonnet-5-5"], "case-insensitive, label or value");
assert.deepEqual(filterRows(rows, "claude 5").map((r) => r.value), ["claude-sonnet-5-5"], "every word must match");
assert.equal(filterRows(rows, "  ").length, rows.length);
assert.equal(startIndex(rows, "opus"), 2, "opens on the current value");
assert.equal(startIndex(rows, "nope"), 0, "else the first enabled row");
assert.equal(startIndex(rows, "haiku"), 0, "a disabled current value is not highlighted");
assert.equal(typeahead(rows, "s", 0), 3);
assert.equal(typeahead(rows, "s", 3), 3, "wraps round to the only match");
assert.equal(typeahead(rows, "h", -1), -1, "disabled rows are skipped");
assert.equal(typeahead(rows, "cl", 3), 5);

// ---------- keys ----------
const m = { rows, active: 2, query: "", freeText: "" };
assert.deepEqual(menuKey(m, "ArrowDown"), { active: 3, action: "move" });
assert.deepEqual(menuKey({ ...m, active: 3 }, "ArrowDown"), { active: 5, action: "move" }, "↓ skips a disabled row");
assert.deepEqual(menuKey({ ...m, active: 5 }, "ArrowDown"), { active: 5, action: "move" }, "↓ stops at the end");
assert.deepEqual(menuKey(m, "ArrowUp"), { active: 1, action: "move" });
assert.deepEqual(menuKey({ ...m, active: 0 }, "ArrowUp"), { active: 0, action: "move" }, "↑ stops at the top");
assert.deepEqual(menuKey(m, "Home"), { active: 0, action: "move" });
assert.deepEqual(menuKey(m, "End"), { active: 5, action: "move" });
assert.deepEqual(menuKey(m, "Enter"), { active: 2, action: "choose" });
assert.deepEqual(menuKey({ ...m, active: 4 }, "Enter").action, null, "Enter on a disabled row does nothing");
assert.deepEqual(menuKey(m, "Escape"), { active: 2, action: "close" });
assert.deepEqual(menuKey(m, "Tab"), { active: 2, action: "tab" });
assert.equal(menuKey(m, "x").action, null);
assert.equal(menuKey({ rows: [], active: -1, query: "gpt-9", freeText: "" }, "Enter").action, null, "no free text: Enter on an empty list does nothing");
assert.equal(menuKey({ rows: [], active: -1, query: "gpt-9", freeText: "model id" }, "Enter").action, "use", "free text: Enter uses what was typed");
assert.equal(menuKey({ rows: [], active: -1, query: "", freeText: "model id" }, "ArrowDown").active, -1);

// ---------- HTML and ARIA ----------
const base = { id: "sm-1", label: "Model", rows, total: rows.length, value: "opus", active: 3, query: "", search: false };
let html = menuHtml(base);
assert.match(html, /<div class="sm-list" role="listbox" id="sm-1-list" aria-label="Model">/);
assert.equal((html.match(/role="option"/g) || []).length, rows.length);
assert.equal((html.match(/aria-selected="true"/g) || []).length, 1, "one selected option");
assert.match(html, /class="sm-item is-current" role="option" id="sm-1-o2" data-i="2" aria-selected="true">/, "the current value has the check");
assert.match(html, /class="sm-item is-active" role="option" id="sm-1-o3"/);
assert.match(html, /role="group" aria-labelledby="sm-1-g1"><div class="sm-group" id="sm-1-g1" role="presentation">Aliases<\/div>/);
assert.match(html, /aria-disabled="true"/);
assert.match(html, /<small>most capable<\/small>/);
assert.doesNotMatch(html, /sm-search|sm-count/, "short list: no search box");
html = menuHtml({ ...base, search: true, query: "son", rows: filterRows(rows, "son"), active: 0, total: 14, placeholder: "Search models" });
assert.match(html, /<input type="text" class="sm-q" role="combobox" aria-expanded="true" aria-autocomplete="list" aria-controls="sm-1-list" aria-label="Search models"/);
assert.match(html, /aria-activedescendant="sm-1-o0"/);
assert.match(html, /<span class="sm-count" aria-live="polite">2 of 14<\/span>/);
html = menuHtml({ ...base, search: true, query: "gpt-9", rows: [], active: -1 });
assert.match(html, /No matches for “gpt-9”/);
assert.doesNotMatch(html, /sm-use/, "no way out unless the caller allows free text");
html = menuHtml({ ...base, search: true, query: "gpt-9", rows: [], active: -1, freeText: "model id" });
assert.match(html, /id="sm-1-use" aria-selected="false" data-use="1"><span class="sm-label">Use “gpt-9” as a model id<\/span><kbd>Enter<\/kbd>/);
assert.match(html, /aria-activedescendant="sm-1-use"/);
// K-12 skeleton: the provider text is the screen-reader status; the rows are aria-hidden blocks.
html = menuHtml({ ...base, state: "loading", loading: "Asking Grok for its models…" });
assert.match(html, /<div class="sk-region sm-state" aria-busy="true"[^>]*><span class="sr-only" role="status">Asking Grok for its models…<\/span>/);
assert.equal((html.match(/class="sk-list-row" aria-hidden="true"/g) || []).length, 4, "four option rows while the list loads");
html = menuHtml({ ...base, state: "error", errorTitle: "Couldn't list models", error: "grok was not found on PATH", retry: "retry-models", retryId: "Grok" });
assert.match(html, /role="alert"><strong>Couldn&#39;t list models<\/strong><span>grok was not found on PATH<\/span>/);
assert.match(html, /<button type="button" class="sm-retry" data-act="retry-models" data-id="Grok">Retry<\/button>/);
// Nothing from data reaches the page unescaped.
const evil = '<img src=x onerror="alert(1)">';
html = menuHtml({ ...base, label: evil, rows: [{ value: evil, label: evil, hint: evil, group: evil, disabled: false }], total: 1, query: evil, search: true, error: evil, state: "error", retry: evil, retryId: evil, freeText: evil, placeholder: evil });
assert.doesNotMatch(html, /<img/);
html = menuHtml({ ...base, rows: [], total: 1, query: evil, search: true, freeText: evil });
assert.doesNotMatch(html, /<img/);
console.log("PASS select: threshold, rows, filter, type-ahead, keys, ARIA, states, escaping.");

// ---------- wiring and shared styles ----------
const app = read("app.js"), index = read("index.html"), controls = read("controls.css"), settings = read("settings.css");
assert.match(app, /import \{ installSelectMenu \} from "\.\/select-menu\.js";/);
assert.match(app, /^installSelectMenu\(\);/m);
assert.ok(index.indexOf('href="controls.css"') > index.indexOf('href="context-care.css"'), "controls.css loads after the page stylesheets");
assert.doesNotMatch(settings, /\.ap-switch/, "the switch moved out of settings.css");
assert.doesNotMatch(read("architectural.css"), /^\.ap-switch[ :{.]/m, "one switch definition");
assert.match(controls, /\.ap-switch \{[^}]*width: 32px; height: 18px;/);
assert.match(controls, /\.ap-switch\.is-on::after \{ left: 17px;/);
assert.match(controls, /input\[type="checkbox"\]:not\(#_\) \{[^}]*appearance: none;/);
assert.match(controls, /height: var\(--h-ctl\);[^}]*border-radius: var\(--radius-6\);/, "28 px (density token) and radius 6");
assert.doesNotMatch(controls, /#[0-9a-f]{3,8}\b|rgba?\(/i, "no hard-coded colours");
const dialogs = read("dialogs.js");
assert.match(dialogs, /<select name="model" data-menu-search="' \+ T\("Search models"/);
assert.match(dialogs, /<select name="effort" data-menu-error-title=/);
assert.doesNotMatch(dialogs, /data-native-select/, "no native list left in the dialogs");
assert.match(app, /if \(name === "model" && provider === "Codex"\) d\.freeText = tr\("model id", /, "free text only where the CLI accepts any id");
console.log("PASS wiring: Select installed, New session pickers use it, one switch/checkbox set in controls.css.");

// ---------- dates ----------
const at = new Date(2026, 11, 15, 10, 42, 7).getTime();
assert.equal(clockTime(at, false), new Date(at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" }), "OS/locale clock, no forced hour cycle");
assert.equal(clockTime(0), "");
assert.equal(clockTime("nope"), "");
assert.ok(fullStamp(at, false).includes("2026"));
const now = at;
assert.equal(stamp(now - 20_000, { now, th: false }), "now");
assert.equal(stamp(now - 4 * 60_000, { now, th: false }), "4m");
assert.equal(stamp(now - 2 * 3_600_000, { now, th: false }), clockTime(now - 2 * 3_600_000, false));
assert.equal(stamp(new Date(2026, 11, 14, 16, 20).getTime(), { now, th: false }), "Yesterday " + clockTime(new Date(2026, 11, 14, 16, 20), false));
const monday = new Date(2026, 11, 10, 9, 10);
assert.equal(stamp(monday.getTime(), { now, th: false }), monday.toLocaleDateString(undefined, { weekday: "short" }) + " " + clockTime(monday, false));
assert.equal(stamp(new Date(2026, 11, 1).getTime(), { now, th: false }), new Date(2026, 11, 1).toLocaleDateString(undefined, { day: "numeric", month: "short" }));
assert.match(stamp(new Date(2025, 11, 12).getTime(), { now, th: false }), /2025/, "another year shows the year");
assert.doesNotMatch(read("members.js"), /hour12/, "members.js follows the OS clock");
assert.match(read("members.js"), /const clock = \(at\) => clockTime\(at\);/);
assert.match(read("visuals.js"), /export const time = \(ts\) => clockTime\(ts\);/);
for (const [file, sel] of [["overview.css", ".request-state-line time"], ["overview.css", ".activity-row time"], ["styles.css", ".log-meta time"]]) {
  const css = read(file), rule = css.slice(css.indexOf(sel + " {"), css.indexOf("}", css.indexOf(sel + " {")));
  assert.match(rule, /font: 400 12px\/1\.5 var\(--display\); font-variant-numeric: tabular-nums;/, `${file} ${sel}: UI font, 12 px, tabular`);
  assert.doesNotMatch(rule, /--mono/);
}
console.log("PASS dates: one helper, OS clock, ladder, UI font 12 px tabular stamps.");

if (!process.env.CHROME_PATH) {
  console.log("SKIP Select in Chrome (set CHROME_PATH to run it).");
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
const CODES = { ArrowDown: 40, ArrowUp: 38, Enter: 13, Escape: 27, Home: 36, End: 35, Tab: 9 };
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 880, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "local", theme: "dark", platform: "windows", view: { view: "desk", workspaceId: "ws1" } }) });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  await sleep(900);
  const ev = (fn) => page.evaluate(`(${fn})()`);
  const until = async (fn, what, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (await ev(fn)) return; await sleep(50); } throw Error("Timed out: " + what); };
  const key = async (k) => {
    const code = CODES[k];
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code: k, windowsVirtualKeyCode: code });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: code });
    await sleep(30);
  };
  const type = async (text) => { for (const ch of text) { await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, text: ch, unmodifiedText: ch }); await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch }); } await sleep(40); };

  // A long grouped list (14) and a short one (4), as in frames 02 and 03.
  await ev(() => {
    const more = ["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5", "m5", "m6", "m7", "m8", "m9"];
    const f = document.createElement("form");
    f.id = "ctl-test";
    f.innerHTML = '<label class="field"><span>Model</span><select name="big"><option value="">Provider default</option><optgroup label="Aliases">' +
      ["fable", "opus", "sonnet", "haiku"].map((x) => `<option value="${x}"${x === "opus" ? " selected" : ""}>${x}</option>`).join("") +
      '</optgroup><optgroup label="From claude models">' + more.map((x) => `<option>${x}</option>`).join("") + "</optgroup></select></label>" +
      '<label class="field"><span>Effort</span><select name="short"><option>low</option><option>medium</option><option selected>high</option><option>xhigh</option></select></label>';
    document.body.prepend(f);
    window.__changes = [];
    f.addEventListener("change", (e) => window.__changes.push(e.target.name + "=" + e.target.value));
    return true;
  });
  const sel = (n) => `document.querySelector('#ctl-test select[name="${n}"]')`;
  await page.evaluate(`${sel("big")}.focus()`);
  assert.equal(await page.evaluate(`${sel("big")}.options.length`), 14);

  // ↓ opens; search + count above 10; the current value is checked; focus is in the search box.
  await key("ArrowDown");
  await until(() => document.querySelector(".sm-menu"), "menu open");
  let s = await ev(() => { const m = document.querySelector(".sm-menu"), b = document.querySelector('#ctl-test select[name="big"]');
    return { expanded: b.getAttribute("aria-expanded"), controls: b.getAttribute("aria-controls"), list: m.querySelector('[role="listbox"]').id,
      count: m.querySelector(".sm-count")?.textContent, focus: document.activeElement.className, current: m.querySelector(".is-current")?.textContent,
      groups: [...m.querySelectorAll(".sm-group")].map((g) => g.textContent), popover: m.matches(":popover-open") }; });
  assert.deepEqual(s, { expanded: "true", controls: s.list, list: s.list, count: "14 of 14", focus: "sm-q", current: "opus", groups: ["Aliases", "From claude models"], popover: true });

  // Type to filter: count follows; ↓ then Enter picks; one change event; focus back on the select.
  await type("son");
  assert.equal(await ev(() => document.querySelector(".sm-count").textContent), "2 of 14");
  await key("ArrowDown");
  assert.equal(await ev(() => document.querySelector(".sm-item.is-active").textContent), "claude-sonnet-5-5");
  assert.equal(await ev(() => document.querySelector(".sm-q").getAttribute("aria-activedescendant") === document.querySelector(".sm-item.is-active").id), true);
  await key("Enter");
  s = await ev(() => ({ open: !!document.querySelector(".sm-menu"), value: document.querySelector('#ctl-test select[name="big"]').value, changes: window.__changes,
    focus: document.activeElement === document.querySelector('#ctl-test select[name="big"]'), expanded: document.querySelector('#ctl-test select[name="big"]').getAttribute("aria-expanded") }));
  assert.deepEqual(s, { open: false, value: "claude-sonnet-5-5", changes: ["big=claude-sonnet-5-5"], focus: true, expanded: "false" });

  // Esc closes without a change and returns focus.
  await key("Enter");
  await until(() => document.querySelector(".sm-menu"), "reopen with Enter");
  await key("End");
  await key("Escape");
  s = await ev(() => ({ open: !!document.querySelector(".sm-menu"), value: document.querySelector('#ctl-test select[name="big"]').value, n: window.__changes.length,
    focus: document.activeElement === document.querySelector('#ctl-test select[name="big"]') }));
  assert.deepEqual(s, { open: false, value: "claude-sonnet-5-5", n: 1, focus: true });

  // Short list: no search, focus stays on the select (aria-activedescendant), Home/End, type-ahead.
  await page.evaluate(`${sel("short")}.focus()`);
  await key("Enter");
  await until(() => document.querySelector(".sm-menu"), "short menu");
  s = await ev(() => { const b = document.querySelector('#ctl-test select[name="short"]'); return { search: !!document.querySelector(".sm-menu .sm-q"),
    focus: document.activeElement === b, ad: document.getElementById(b.getAttribute("aria-activedescendant"))?.textContent }; });
  assert.deepEqual(s, { search: false, focus: true, ad: "high" }, "opens on the current value");
  await key("End");
  assert.equal(await ev(() => document.querySelector(".sm-item.is-active").textContent), "xhigh");
  await key("Home");
  assert.equal(await ev(() => document.querySelector(".sm-item.is-active").textContent), "low");
  await key("ArrowUp");
  assert.equal(await ev(() => document.querySelector(".sm-item.is-active").textContent), "low", "↑ stops at the top");
  await type("m");
  assert.equal(await ev(() => document.querySelector(".sm-item.is-active").textContent), "medium", "type-ahead");
  await key("Enter");
  assert.equal(await ev(() => document.querySelector('#ctl-test select[name="short"]').value), "medium");
  assert.deepEqual(await ev(() => window.__changes), ["big=claude-sonnet-5-5", "short=medium"]);

  // A click opens it (no OS list) and a click on an item picks it.
  await ev(() => { document.querySelector('#ctl-test select[name="short"]').dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 })); return true; });
  await until(() => document.querySelector(".sm-menu"), "click opens");
  await ev(() => { const it = [...document.querySelectorAll(".sm-item")].find((x) => x.textContent === "xhigh"); it.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); it.click(); return true; });
  assert.equal(await ev(() => document.querySelector('#ctl-test select[name="short"]').value), "xhigh");

  // Empty with free text: "Use … as a model id" and Enter adds it as an option.
  await ev(() => { document.querySelector('#ctl-test select[name="big"]').dataset.freeText = "model id"; return true; });
  await page.evaluate(`${sel("big")}.focus()`);
  await type("g");
  await until(() => document.querySelector(".sm-menu .sm-q"), "typing a letter opens with the letter as filter");
  assert.equal(await ev(() => document.querySelector(".sm-q").value), "g");
  await type("pt-9");
  s = await ev(() => ({ empty: document.querySelector(".sm-empty")?.textContent, use: document.querySelector(".sm-use")?.textContent, count: document.querySelector(".sm-count").textContent }));
  assert.deepEqual(s, { empty: "No matches for “gpt-9”", use: "Use “gpt-9” as a model idEnter", count: "0 of 14" });
  await key("Enter");
  assert.equal(await ev(() => document.querySelector('#ctl-test select[name="big"]').value), "gpt-9");
  await ev(() => { document.getElementById("ctl-test").remove(); return true; });

  // New session: Model and Effort are Selects inside the dialog; Esc closes the menu, not the dialog.
  await ev(() => { document.querySelector('[data-act="new-session"]').click(); return true; });
  await until(() => document.querySelector('#modal[open] form[data-form="session"]'), "New session dialog");
  await ev(() => { const p = document.querySelector('#modal select[name="provider"]'); const g = [...p.options].find((o) => /Grok|Claude|Codex|Agy/.test(o.value)); if (g) { p.value = g.value; p.dispatchEvent(new Event("change", { bubbles: true })); } return true; });
  await until(() => document.querySelector('#modal .session-tuning:not([hidden])') && document.querySelector('#modal select[name="effort"]').options.length > 1, "tuning row filled");
  await page.evaluate(`document.querySelector('#modal select[name="effort"]').focus()`);
  await key("ArrowDown");
  await until(() => document.querySelector("#modal .sm-menu"), "effort menu inside the dialog");
  s = await ev(() => [...document.querySelectorAll("#modal .sm-menu .sm-item")].map((x) => x.textContent));
  assert.deepEqual(s, ["Provider default", "low", "medium", "high"]);
  await key("ArrowDown");
  await key("Enter");
  assert.equal(await ev(() => document.querySelector('#modal select[name="effort"]').value), "low");
  await page.evaluate(`document.querySelector('#modal select[name="model"]').focus()`);
  await key("ArrowDown");
  await until(() => document.querySelector("#modal .sm-menu"), "model menu");
  await key("Escape");
  s = await ev(() => ({ menu: !!document.querySelector(".sm-menu"), modal: document.getElementById("modal").open, focus: document.activeElement?.name }));
  assert.deepEqual(s, { menu: false, modal: true, focus: "model" }, "Esc closes only the menu");
  // A loading state while the CLI is asked.
  await ev(() => { const m = document.querySelector('#modal select[name="model"]'); m.dataset.menuState = "loading"; return true; });
  await key("ArrowDown");
  await until(() => document.querySelector('#modal .sm-menu [role="status"]'), "loading state");
  await key("Escape");
  assert.deepEqual(errors, [], "no console errors");
  console.log("PASS Select in Chrome: keys, filter + count, type-ahead, click, free text, ARIA, focus return, New session Model/Effort.");
} finally {
  await browser.close();
  server.close();
}
