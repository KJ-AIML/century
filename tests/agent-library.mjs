#!/usr/bin/env node
// Agent library (Batch 1 S4, ui/agent-library.js): pure logic (names, merge, diff, payload, usage),
// the Settings page, the dialogs and the drift notice in EN / TH with escaping. With CHROME_PATH
// set, the real app (tests/visual fixtures) drives Settings › Agent library, Save as template
// (built-in name clash, nothing ticked), Apply to a working session (Add / Replace, next turn) and
// New session › Start from, and writes screenshots for frames 01, 03 and 04 to SHOTS_DIR (or the
// OS temp folder).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import {
  words, initials, lineCount, usageCount, setupLine, uniqueName, nameCheck, templateFromProfile, hasContent,
  mergedInstructions, applyDiff, libraryPanel, agentLibraryDialog, startFromField, driftNotice, saveTemplateButton, localSessions,
} from "../ui/agent-library.js";
import { SETTINGS_PAGES } from "../ui/settings.js";
import { dialogContent } from "../ui/dialogs.js";
import { agentProfileCard } from "../ui/agent-profile.js";

const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../ui");
const evil = '<img src=x onerror=alert(1)>';
const now = Date.now();
const BUILT = [
  { id: "dev-reviewer", builtin: true, name: "Dev reviewer", role: "Dev review", persona: "Careful senior reviewer.", instructions: "Review changes for correctness, security and missing tests before style. Run the tests you can.", th: { name: "ผู้รีวิวโค้ด", role: "รีวิวโค้ด", persona: "ละเอียด", instructions: "ดูความถูกต้องก่อน" }, provider: "", model: "", effort: "", mcpServers: [], tools: { allow: [], deny: [] }, updatedAt: 0 },
  { id: "pm", builtin: true, name: "PM", role: "Product manager", persona: "Organised.", instructions: "Keep the checklist current.", th: { name: "PM", role: "ผู้จัดการผลิตภัณฑ์", persona: "เป็นระบบ", instructions: "อัปเดตเช็กลิสต์" }, provider: "", model: "", effort: "", mcpServers: [], tools: { allow: [], deny: [] }, updatedAt: 0 },
];
const MINE = { id: "t-rr", builtin: false, name: "Rust reviewer", role: "Dev review", persona: "Terse, cites file:line.", instructions: "Run cargo xtask verify.\nCheck deny lints.\nCheck L0-L5 layering.",
  provider: "Codex", model: "gpt-6.3-astra", effort: "high", mcpServers: [{ name: "github", transport: "stdio", command: "npx" }], tools: { allow: [], deny: ["WebFetch", "Bash(rm *)"] }, source: "Codex-EH", updatedAt: now - 3 * 86400000 };
const sessions = [
  { id: "cx", workspaceId: "w", name: "Codex-EH", provider: "Codex", mode: "linked", runner: "in_app", status: "working", model: "gpt-6.3-astra", effort: "medium", template: "dev-reviewer" },
  { id: "cl", workspaceId: "w", name: "Claude-EH", provider: "Claude", mode: "linked", runner: "in_app", status: "ready", template: "t-rr", templateDrift: true, role: "Dev review", hasProfile: true },
  { id: "rr", workspaceId: "w", name: "Rust-reviewer", provider: "Codex", mode: "managed", status: "ready", template: "t-rr" },
  { id: "peer", workspaceId: "w", name: "Mave", provider: "Claude", mode: "linked", status: "ready", template: "t-rr", roomPeer: { device: "SAM" } },
  { id: "smp", workspaceId: "w", name: "Sample", provider: "Codex", mode: "sample", status: "ready" },
];
const st = (extra = {}) => ({ data: { workspaces: [{ id: "w", name: "W", path: "/tmp/w" }], sessions, tasks: [], participants: [], messages: [], requests: [], inputs: [], terminalTasks: ["session:cx"] },
  settings: {}, library: { loaded: true, templates: [...BUILT, MINE] }, ...extra });

// ---------- pure helpers ----------
assert.equal(initials("Rust reviewer"), "RR");
assert.equal(initials("PM"), "PM");
assert.equal(initials("Infrastructure"), "IN");
assert.equal(lineCount("a\n\n b \nc"), 3);
assert.equal(words(BUILT[0], true).name, "ผู้รีวิวโค้ด");
assert.equal(words(MINE, true).name, "Rust reviewer", "your templates have no Thai copy");
assert.equal(usageCount(sessions, "t-rr"), 2, "remote agents do not count");
assert.equal(usageCount(sessions, "pm"), 0);
assert.equal(setupLine(MINE), "Codex · gpt-6.3-astra · effort high · MCP: github");
assert.equal(setupLine(BUILT[0]), "Any provider · model: session default · no MCP");
assert.equal(uniqueName("Rust reviewer", sessions), "Rust-reviewer-2", "the name gets a unique suffix");
assert.equal(uniqueName("Thai copy editor", sessions), "Thai-copy-editor");
assert.deepEqual(localSessions(st()).map((x) => x.id), ["cx", "cl", "rr"], "this device's sessions only, no samples");

// Name checks reuse agent_profiles.rs words.
const all = [...BUILT, MINE];
assert.equal(nameCheck("", all).error, "Name the template (up to 60 characters).");
assert.equal(nameCheck("x".repeat(61), all).error, "Name the template (up to 60 characters).");
assert.equal(nameCheck("dev REVIEWER", all).error, '"dev REVIEWER" is built in. Built-in templates stay as they are. Save it under a new name.');
assert.ok(nameCheck("ผู้รีวิวโค้ด", all).builtin, "the Thai name of a built-in is taken too");
assert.equal(nameCheck("rust reviewer", all).replaces.id, "t-rr", "a name you already use replaces it");
assert.deepEqual(nameCheck("Thai copy editor", all), {});

// Save as template: the parts ticked, never secrets or sign-in.
const profile = { role: "Dev review", persona: "Terse, cites lines.", instructions: "One\nTwo\nThree", mcpServers: MINE.mcpServers, tools: MINE.tools, auth: { mode: "apiKey", secret: "OPENAI_KEY" } };
const full = templateFromProfile(profile, sessions[0], { who: true, instructions: true, model: true, mcp: true }, " Rust reviewer ");
assert.deepEqual(full, { name: "Rust reviewer", source: "Codex-EH", role: "Dev review", persona: "Terse, cites lines.", instructions: "One\nTwo\nThree",
  provider: "Codex", model: "gpt-6.3-astra", effort: "medium", mcpServers: MINE.mcpServers, tools: MINE.tools });
assert.ok(!JSON.stringify(full).includes("OPENAI_KEY"), "sign-in never goes in a template");
const bare = templateFromProfile(profile, sessions[0], { model: true, mcp: true }, "X");
assert.equal(hasContent(bare), false, "model and MCP alone are not a template");
assert.equal(hasContent(full), true);

// Instructions: Add to mine (once) or Replace; the same rule as merged_instructions in Rust.
assert.equal(mergedInstructions("Own.", "Theirs.", "add"), "Own.\n\nTheirs.");
assert.equal(mergedInstructions("Own.\n\nTheirs.", "Theirs.", "add"), "Own.\n\nTheirs.");
assert.equal(mergedInstructions("", "Theirs.", "add"), "Theirs.");
assert.equal(mergedInstructions("Own.", "Theirs.", "replace"), "Theirs.");

// Apply diff (frame 03): before → after per part; model and MCP changes need a restart.
const own = { role: "", persona: "", instructions: "a\nb\nc", mcpServers: [{ name: "github" }], tools: { allow: [], deny: [] } };
let diff = applyDiff(own, sessions[0], BUILT[0], "add");
const by = (k) => diff.rows.find((r) => r.key === k);
assert.deepEqual([by("role").before, by("role").after], ["none", "→ Dev review"]);
assert.deepEqual([by("instructions").before, by("instructions").after], ["3 lines of its own", "→ + 1 line"]);
assert.equal(by("model").after, "unchanged (template uses the session's)");
assert.equal(by("mcp").after, "unchanged");
assert.equal(diff.restart, false, "role, persona and instructions apply from the next turn");
diff = applyDiff(own, sessions[0], BUILT[0], "replace");
assert.equal(by("instructions").after, "→ 1 line (replaces its own)");
diff = applyDiff({ ...own, mcpServers: [] }, sessions[0], MINE, "add");
assert.equal(by("model").after, "→ gpt-6.3-astra · high");
assert.equal(by("mcp").after, "→ + github");
assert.equal(diff.restart, true, "model or MCP changes need Save and restart");
diff = applyDiff(own, sessions[1], MINE, "add");
assert.equal(by("model").after, "unchanged (the template is for Codex)", "a provider mismatch keeps the session's model");
diff = applyDiff(own, sessions[0], BUILT[0], "add", true);
assert.equal(by("role").after, "→ รีวิวโค้ด", "built-ins apply in the UI language");

// ---------- Settings › Agent library (frames 01, 05) ----------
const nav = SETTINGS_PAGES.find((p) => p.id === "library");
assert.deepEqual([nav.name, nav.glyph], ["Agent library", "user"]);
let page = libraryPanel(st());
assert.match(page.body, /Your templates · 1/);
assert.match(page.body, /Built in · 2/);
assert.match(page.body, /Yours · from Codex-EH/);
assert.match(page.body, /used by 2/);
assert.match(page.body, /not used/);
assert.match(page.body, /data-act="al-new-session" data-id="t-rr"/);
assert.match(page.body, /data-act="al-apply" data-id="dev-reviewer"/);
assert.match(page.body, /data-act="al-delete" data-id="t-rr"/);
assert.ok(!/data-act="al-(delete|edit)" data-id="dev-reviewer"/.test(page.body), "built-in templates stay read-only");
assert.match(page.body, /data-act="al-duplicate" data-id="dev-reviewer"/);
const empty = libraryPanel(st({ library: { loaded: true, templates: BUILT } }));
assert.match(empty.body, /No templates of your own yet/);
assert.match(empty.body, /Your templates · 0/);
assert.match(libraryPanel(st({ library: { loaded: false } })).body, /Loading the library/);
const evilT = { ...MINE, id: "t-e", name: evil, role: evil, instructions: evil, source: evil, model: evil, mcpServers: [{ name: evil }] };
page = libraryPanel(st({ library: { loaded: true, templates: [evilT] } }));
assert.ok(!page.body.includes(evil), "every value is escaped");
const th = libraryPanel(st({ settings: { language: "th" } }));
assert.match(th.body, /เทมเพลตของคุณ · 1/);
assert.match(th.body, /ผู้รีวิวโค้ด/);

// ---------- Save as template (frames 02, 06) ----------
const save = (extra) => agentLibraryDialog(st({ dialog: { type: "al-save", sessionId: "cx", profile, name: "Rust reviewer", include: { who: true, instructions: true, model: true, mcp: true }, ...extra } }));
let html = save();
assert.match(html, /Save Codex-EH as a template/);
assert.match(html, /Role and persona<\/span><small>Dev review · Terse, cites lines\.<\/small>/);
assert.match(html, /Custom instructions<\/span><small>3 lines<\/small>/);
assert.match(html, /Provider, model and effort<\/span><small>Codex · gpt-6\.3-astra · medium<\/small>/);
assert.match(html, /MCP servers and tool rules<\/span><small>github · 2 blocked tools<\/small>/);
assert.match(html, /<input type="checkbox" disabled \/><span>Secrets and sign-in<\/span><small>never saved in a template/);
assert.match(html, /The github server is kept by name\. Each session picks its own token from “Saved on this device”/);
assert.match(html, /Replaces your “Rust reviewer” template\./);
assert.match(html, /<button type="submit" class="button primary">Save template/);
html = save({ name: "Dev reviewer" });
assert.match(html, /&quot;Dev reviewer&quot; is built in\. Built-in templates stay as they are\. Save it under a new name\./);
assert.match(html, /aria-invalid="true"/);
assert.match(html, /<button type="submit" class="button primary" disabled>/, "Save is disabled for a built-in name");
html = save({ include: { who: false, instructions: false, model: true, mcp: true } });
assert.match(html, /Nothing to save\. A template needs a role, a persona or instructions/);
assert.match(html, /<button type="submit" class="button primary" disabled>/, "nothing ticked: Save disabled");
assert.match(agentLibraryDialog(st({ dialog: { type: "al-save", sessionId: "cx", name: "", include: {} } })), /Loading the session&#39;s profile|Loading the session's profile/);
assert.ok(!save({ name: evil, profile: { ...profile, role: evil, mcpServers: [{ name: evil }] } }).includes(evil));

// ---------- Apply (frame 03) ----------
const apply = (extra) => agentLibraryDialog(st({ dialog: { type: "al-apply", templateId: "dev-reviewer", sessionId: "cx", how: "add", when: "next", profile: own, profileFor: "cx", ...extra } }));
html = apply();
assert.match(html, /Apply “Dev reviewer”/);
assert.match(html, /<select name="sessionId">/, "the shared Select draws the session picker");
assert.match(html, /data-part="role"><span role="rowheader">Role<\/span><span role="cell">none<\/span><span role="cell" class="al-after">→ Dev review/);
assert.match(html, /class="is-on" data-act="al-how" data-id="add" aria-pressed="true">Add to mine/, "instructions default to Add to mine");
assert.match(html, /Codex-EH is working\. Its current turn finishes with the old profile\./);
assert.match(html, /Apply from next turn<\/button>/);
assert.match(html, /name="when" value="restart"/);
assert.match(apply({ when: "restart" }), /Save and restart<\/button>/, "a live in-app agent can Save and restart");
html = apply({ sessionId: "rr", profileFor: "rr" });
assert.match(html, /name="when" value="restart" disabled/, "Save and restart only where Century runs the terminal");
assert.ok(!html.includes("is working"));
assert.match(apply({ profile: null, profileFor: "" }), /Loading the session/);
assert.match(apply({ how: "replace" }), /replaces its own/);

// ---------- New session › Start from (frame 04) ----------
html = startFromField(st(), { template: "t-rr" });
assert.match(html, /<select name="startFrom"><option value="">Blank — set everything yourself<\/option><optgroup label="Your templates"><option value="t-rr" data-hint="Codex · high" selected>Rust reviewer/);
assert.match(html, /<optgroup label="Built in"><option value="dev-reviewer" data-hint="any provider">Dev reviewer/);
const dlg = dialogContent(st({ dialog: { type: "new-session", mode: "managed", template: "t-rr" }, workspaceId: "w", defaultProvider: "Claude" }));
assert.match(dlg, /<option value="Codex"\s*selected>/, "the template's provider is chosen");
assert.match(dlg, /Tool<span class="al-tag">from template<\/span>/);
assert.match(dlg, /Model<span class="al-tag">from template<\/span><\/span><select name="model"[^>]*data-provider="Codex"><option value="">Provider default<\/option><option value="gpt-6\.3-astra" selected>/);
assert.match(dlg, /Effort<span class="al-tag">from template/);
assert.match(dlg, /value="Rust-reviewer-2"/, "the name gets a unique suffix");
assert.match(dlg, /Start Codex/);
const blank = dialogContent(st({ dialog: { type: "new-session", mode: "managed" }, workspaceId: "w", defaultProvider: "Claude" }));
assert.ok(!blank.includes("al-tag") && blank.includes('name="startFrom"'));

// ---------- drift (frame 06) and the header button ----------
html = driftNotice(st(), sessions[1]);
assert.match(html, /From “Rust reviewer” — updated/);
assert.match(html, /data-act="al-review" data-id="cl">Review and apply update/);
assert.match(html, /data-act="al-keep" data-id="cl">Keep mine/);
assert.equal(driftNotice(st(), sessions[0]), "");
assert.match(agentProfileCard(st(), sessions[1]), /al-drift/, "the profile card says so");
assert.match(saveTemplateButton(st(), sessions[0]), /data-act="al-save-open" data-id="cx"/);
assert.equal(saveTemplateButton(st(), sessions[3]), "", "not for another device's agent");
assert.equal(saveTemplateButton(st(), sessions[4]), "", "not for a sample");
assert.ok(readFileSync(join(UI, "index.html"), "utf8").includes('href="agent-library.css"'));
console.log("PASS agent library: names, merge, diff, payload, usage, Settings page, Save / Apply / Start from / drift (EN/TH, escaped).");

if (!process.env.CHROME_PATH) {
  console.log("SKIP agent library in Chrome (set CHROME_PATH to run it).");
  process.exit(0);
}

// ---------- Chrome ----------
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const SHOTS = process.env.SHOTS_DIR || join(tmpdir(), "century-agent-library");
mkdirSync(SHOTS, { recursive: true });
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
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "local", rich: true, theme: "dark", platform: "windows", profiles: true, view: { view: "sessions", workspaceId: "ws1", sessionId: "s1" } }) });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  await sleep(900);
  const ev = (fn) => page.evaluate(`(${fn})()`);
  const until = async (fn, what, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (await ev(fn)) return; await sleep(50); } throw Error("Timed out: " + what + " :: " + (await ev(() => document.querySelector("#page")?.innerText.slice(0, 200))) + " :: " + errors.join(" / ")); };
  const shot = async (name) => { const { data } = await page.send("Page.captureScreenshot", { format: "png" }); writeFileSync(join(SHOTS, name), Buffer.from(data, "base64")); };
  const click = (sel) => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw Error("missing " + ${JSON.stringify(sel)}); el.click(); return true; })()`);
  const setField = (sel, value, type = "input") => page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(type)}, { bubbles: true })); return true; })()`);

  await until(() => document.querySelector('#nav [data-view="sessions"]'), "the Sessions nav");
  await click('#nav [data-view="sessions"]');
  await until(() => document.querySelector('#page .ss-list [data-act="session"][data-id="s1"]'), "the Sessions page");
  await click('#page .ss-list [data-act="session"][data-id="s1"]');
  // Save as template from the session header (Jackal has a profile with two MCP servers).
  await until(() => document.querySelector('[data-act="al-save-open"][data-id="s1"]'), "Save as template… on the session header");
  await click('[data-act="al-save-open"][data-id="s1"]');
  await until(() => document.querySelector('#modal[open] form[data-form="al-save"]'), "Save dialog with the profile");
  let s = await ev(() => ({ title: document.getElementById("modal-title").textContent, rows: [...document.querySelectorAll("#modal .al-inc span")].map((x) => x.textContent),
    secrets: document.querySelector("#modal .al-inc.is-never input").disabled, info: document.querySelector("#modal .al-info")?.textContent || "" }));
  assert.equal(s.title, "Save Jackal as a template");
  assert.deepEqual(s.rows, ["Role and persona", "Custom instructions", "Provider, model and effort", "MCP servers and tool rules", "Secrets and sign-in"]);
  assert.equal(s.secrets, true);
  assert.match(s.info, /github, docs servers are kept by name/);
  // A built-in name: the backend's words inline, Save disabled.
  await setField('#modal input[name="name"]', "Dev reviewer");
  await until(() => document.querySelector("#modal .al-field-error"), "built-in name error");
  assert.equal(await ev(() => document.querySelector('#modal button[type="submit"]').disabled), true);
  await setField('#modal input[name="name"]', "Rust reviewer");
  await until(() => !document.querySelector("#modal .al-field-error"), "error clears");
  // Nothing ticked: Save disabled with the reason.
  await click('#modal input[name="inc-who"]');
  await until(() => document.querySelector('#modal input[name="inc-who"]') && !document.querySelector('#modal input[name="inc-who"]').checked, "role unticked");
  await click('#modal input[name="inc-instructions"]');
  await until(() => document.querySelector("#modal .al-alert"), "nothing to save");
  assert.equal(await ev(() => document.querySelector('#modal button[type="submit"]').disabled), true);
  assert.equal(await ev(() => document.querySelector('#modal input[name="name"]').value), "Rust reviewer", "the typed name survives a repaint");
  await click('#modal input[name="inc-who"]');
  await click('#modal input[name="inc-instructions"]');
  await until(() => !document.querySelector("#modal .al-alert"), "ticked again");
  await click('#modal button[type="submit"]');
  await until(() => !document.getElementById("modal").open, "saved and closed");
  const saved = await ev(() => window.__TAURI__.core.invoke("x", { op: "agent.templates.list" }).then((l) => l.find((t) => t.name === "Rust reviewer")));
  assert.deepEqual([saved.provider, saved.model, saved.effort, saved.source, saved.mcpServers.map((x) => x.name)], ["Codex", "gpt-5-codex", "medium", "Jackal", ["github", "docs"]]);

  // Settings › Agent library (frame 01): yours with source and usage, then the built-ins.
  await click('[data-act="nav"][data-view="settings"]');
  await until(() => document.querySelector('[data-act="settings-page"][data-id="library"]'), "Agent library nav");
  await click('[data-act="settings-page"][data-id="library"]');
  await until(() => document.querySelector("#page .al-list .al-row"), "library rows");
  s = await ev(() => ({ groups: [...document.querySelectorAll("#page .al-group")].map((x) => x.textContent), mine: [...document.querySelectorAll("#page .al-list")[0].querySelectorAll(".al-name")].map((x) => x.textContent),
    built: document.querySelectorAll("#page .al-list")[1].querySelectorAll(".al-row").length, used: document.querySelector('#page .al-row[data-id="dev-reviewer"] .al-used').textContent,
    nav: document.querySelector('[data-act="settings-page"][data-id="library"]').getAttribute("aria-current") }));
  assert.deepEqual(s, { groups: ["Your templates · 1", "Built in · 5"], mine: ["Rust reviewerYours · from Jackal"], built: 5, used: "used by 1", nav: "page" });
  // Hover: only that row's New session is coral.
  const box = await ev(() => { const r = document.querySelector('#page .al-row[data-id="dev-reviewer"]').getBoundingClientRect(); return { x: r.left + 200, y: r.top + 20 }; });
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
  await sleep(150);
  s = await ev(() => { const bg = (id) => getComputedStyle(document.querySelector(`#page .al-row[data-id="${id}"] .al-new`)).backgroundColor; return { hovered: bg("dev-reviewer"), other: bg("pm"), accent: getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() }; });
  assert.notEqual(s.hovered, s.other, "only the hovered row's New session is coral");
  await shot("01-library-filled.png");

  // Apply Dev reviewer to Molt, who is working (frame 03).
  await click('#page [data-act="al-apply"][data-id="dev-reviewer"]');
  await until(() => document.querySelector('#modal[open] form[data-form="al-apply"]'), "Apply dialog");
  await setField('#modal select[name="sessionId"]', "s2", "change");
  await until(() => document.querySelector("#modal .al-warn") && document.querySelector('#modal .al-diff-row[data-part="role"]'), "Molt's diff and the working warning");
  s = await ev(() => ({ warn: document.querySelector("#modal .al-warn").textContent, role: document.querySelector('#modal .al-diff-row[data-part="role"] .al-after').textContent,
    how: document.querySelector('#modal [data-act="al-how"].is-on').textContent, submit: document.querySelector('#modal button[type="submit"]').textContent }));
  assert.deepEqual(s, { warn: "Molt is working. Its current turn finishes with the old profile.", role: "→ Dev review", how: "Add to mine", submit: "Apply from next turn" });
  await shot("03-apply-to-session.png");
  await click('#modal [data-act="al-how"][data-id="replace"]');
  await until(() => document.querySelector('#modal [data-act="al-how"][data-id="replace"].is-on'), "Replace chosen");
  await click('#modal button[type="submit"]');
  await until(() => !document.getElementById("modal").open, "applied");
  s = await ev(() => window.__applied);
  assert.deepEqual({ ...s }, { sessionId: "s2", templateId: "dev-reviewer", instructions: "replace", lang: "en", restart: false });

  // New session from Rust reviewer (frame 04): provider and name filled and tagged.
  await click('#page [data-act="al-new-session"][data-id="' + saved.id + '"]');
  await until(() => document.querySelector('#modal[open] [data-dialog="new-session"] select[name="startFrom"]'), "New session with Start from");
  await until(() => document.querySelector('#modal select[name="provider"]').value === "Codex", "provider from the template");
  s = await ev(() => ({ start: document.querySelector('#modal select[name="startFrom"]').value, name: document.querySelector('#modal input[name="name"]').value,
    tags: [...document.querySelectorAll("#modal .al-tag")].map((x) => x.parentElement.firstChild.textContent) }));
  assert.equal(s.start, saved.id);
  assert.equal(s.name, "Rust-reviewer");
  assert.ok(s.tags.includes("Tool") && s.tags.includes("Nickname (optional)"), JSON.stringify(s.tags));
  await page.evaluate(`(() => { for (const el of [document.getElementById("modal"), ...document.querySelectorAll("#modal *")]) if (el.scrollTop) el.scrollTop = 0; document.querySelector('#modal select[name="startFrom"]').focus({ preventScroll: true }); })()`);
  const at = await ev(() => { const r = document.querySelector('#modal select[name="startFrom"]').getBoundingClientRect(); return { x: r.left + 40, y: r.top + 10 }; });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount: 1 });
  await until(() => document.querySelector("#modal .sm-menu"), "Start from menu (shared Select)");
  s = await ev(() => ({ groups: [...document.querySelectorAll("#modal .sm-menu .sm-group")].map((g) => g.textContent), current: document.querySelector("#modal .sm-menu .is-current")?.textContent }));
  assert.deepEqual(s.groups, ["Your templates", "Built in"]);
  assert.match(s.current, /^Rust reviewer/);
  await shot("04-new-session-from-template.png");
  assert.deepEqual(errors, [], "no console errors");
  console.log(`PASS agent library in Chrome: Save (built-in clash, nothing ticked), library rows + hover, Apply (working, Replace), Start from. Screenshots in ${SHOTS}`);
} finally {
  await browser.close();
  server.close();
}
