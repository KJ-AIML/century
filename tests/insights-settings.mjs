// R10: Insights (quota cards, costs and tokens) and the Settings view.
// Pure render checks plus a static check that every control keeps the action app.js already saves.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { documentElement: { dataset: { theme: "dark" } } };
globalThis.window = { matchMedia: () => ({ matches: true }) };
let platform = "MacIntel";
Object.defineProperty(globalThis, "navigator", { configurable: true, get: () => ({ platform, userAgent: "" }) });

const { settingsPage, SETTINGS_PAGES, readSettings } = await import("../ui/settings.js");
const { insightsPage, quotaStrip, quotasPopover, handleInsightAction } = await import("../ui/insights.js");
const appJs = readFileSync(new URL("../ui/app.js", import.meta.url), "utf8");
const wbJs = readFileSync(new URL("../ui/workbench-actions.js", import.meta.url), "utf8");

// ---------- Settings ----------
const hostile = 'KJ <img src=x onerror=alert(1)>';
const base = {
  settings: { ...readSettings(), userName: hostile },
  readerSize: 15,
  data: { appVersion: "0.9.0", teamRelay: { url: 'https://relay.example/"><script>', hasSecret: true } },
  spacesList: [{ id: "a" }, { id: "b" }],
  spacesLoadedFor: 'https://relay.example/"><script>',
};
assert.deepEqual(SETTINGS_PAGES.map((p) => p.id), ["general", "appearance", "notifications", "agents", "library", "relay", "keyboard", "advanced", "about"]);
const pages = Object.fromEntries(SETTINGS_PAGES.map((p) => [p.id, settingsPage({ ...base, settingsPage: p.id })]));
for (const [id, html] of Object.entries(pages)) {
  assert.match(html, new RegExp(`id="settings-${id}"`), id + " panel id");
  assert.equal((html.match(/data-act="settings-page"/g) || []).length, SETTINGS_PAGES.length, id + ": the section nav lists every page");
  assert.match(html, new RegExp(`data-act="settings-page" data-id="${id}" aria-current="page"`), id + " is current");
  assert.match(html, /data-act="settings-done"/, id + ": Done");
  assert.doesNotMatch(html, /<script>|<img src=x/, id + ": relay and user values are escaped");
  assert.doesNotMatch(html, /[\u{1F300}-\u{1FAFF}☀-➿]/u, id + ": no emoji icons");
}
assert.equal(settingsPage({ ...base, settingsPage: "nope" }).includes('id="settings-general"'), true, "unknown page falls back to General");

// General: name input, presets and language keep their saves.
assert.match(pages.general, /data-change="set-user-name"/);
assert.match(pages.general, /value="KJ &lt;img src=x onerror=alert\(1\)&gt;"/);
for (const p of ["You", "Operator", "Lead", "Dev"]) assert.match(pages.general, new RegExp(`data-act="set-user-name-preset" data-id="${p}"`));
assert.match(pages.general, /data-act="set-language" data-id="en" aria-pressed="true"/);
assert.match(pages.general, /data-act="set-language" data-id="th" aria-pressed="false"/);

// Appearance (R2): theme cards, follow system, accent (Windows E2E: set-accent-color), contrast, density, text size, motion.
const ap = pages.appearance;
for (const t of ["dark", "graphite", "light"]) assert.match(ap, new RegExp(`class="ap-theme[^"]*" data-act="set-theme-mode" data-id="${t}"`));
assert.match(ap, /role="switch" aria-checked="false" aria-label="Follow system appearance" data-act="set-theme-mode" data-id="system"/);
for (const a of ["orange", "emerald", "blue", "amber", "rose", "mono"]) assert.match(ap, new RegExp(`class="ap-swatch[^"]*" data-act="set-accent-color" data-id="${a}"`));
assert.match(ap, /data-act="set-contrast-mode" data-id="high" aria-pressed="true"/);
assert.match(ap, /data-act="set-ui-density" data-id="compact" aria-pressed="true"/);
assert.match(ap, /data-change="reader-size"/);
assert.match(ap, /aria-label="Reduce motion" data-act="motion"/);
assert.match(settingsPage({ ...base, settingsPage: "appearance", systemReduced: true }), /aria-checked="true" aria-label="Reduce motion" data-act="motion" disabled/);
assert.match(settingsPage({ ...base, settingsPage: "appearance", settings: { ...base.settings, themeMode: "system" } }), /aria-checked="true" aria-label="Follow system appearance" data-act="set-theme-mode" data-id="dark"/);

// Agents and quotas.
for (const p of ["Agy", "Claude", "Codex", "OpenCode", "Pi", "Grok"]) assert.match(pages.agents, new RegExp(`data-act="set-default-provider" data-id="${p}"`));
assert.match(pages.agents, /data-act="set-default-provider" data-id="Codex" aria-pressed="true"/);
assert.match(pages.agents, /aria-checked="true" aria-label="Install the century-board skill automatically" data-act="set-auto-skill" data-id="false"/);
for (const n of [10, 15, 20, 25, 30]) assert.match(pages.agents, new RegExp(`data-act="set-quota-threshold" data-id="${n}"`));
assert.match(pages.agents, /data-act="set-quota-threshold" data-id="20" aria-pressed="true"/);
assert.match(pages.agents, /data-act="insight-pick-cred-dir"/);
store.set("century-quota-cred-dirs-v1", JSON.stringify(["/Users/kj/<oauth>"]));
assert.match(settingsPage({ ...base, settingsPage: "agents" }), /<code>\/Users\/kj\/&lt;oauth&gt;<\/code>/);

// Named profiles are separate from the single-relay configuration until migration.
const { profileDialog } = await import("../ui/relay-profiles.js");
for (const language of ["en", "th"]) {
  const th = language === "th";
  const row = { id:"p", label:hostile, origin:"https://relay.example", state:"unreachable",
    blocked:true, waiting:2, spaces:[{label:hostile,channels:3,agents:2}], secret:"do-not-print" };
  const ctx = {...base, settingsPage:"relay", settings:{...base.settings,language}, relayProfiles:[row]};
  const screen = settingsPage(ctx);
  const add = profileDialog(ctx,"add");
  const edit = profileDialog(ctx,"edit",row);
  const blocked = profileDialog(ctx,"remove",row);
  assert.ok(screen.includes(th ? "เพิ่มรีเลย์" : "Add relay"));
  assert.ok(screen.includes(th ? "ติดต่อไม่ได้" : "unreachable"));
  assert.ok(screen.includes(th ? "ลองอีกครั้ง" : "Retry"));
  assert.match(screen,/data-act="profile-remove"/);
  assert.match(add,/type="password" name="secret"/);
  assert.ok(add.includes(th ? "ทดสอบ" : "Test"));
  assert.match(edit,/name="origin"[^>]*readonly/);
  assert.match(blocked,/class="rp-save" disabled/);
  assert.match(blocked,/data-rp="disconnect"/);
  if (!th) {
    const three = profileDialog(ctx, "remove", {...row, spaces:[...row.spaces,...row.spaces,{label:"One",channels:1,agents:1}]});
    assert.match(three,/1 channel · 1 agent<\/small>/);
    assert.match(three,/Its 3 Spaces show as offline/);
  }
  assert.doesNotMatch(screen+add+edit+blocked, /do-not-print|<img src=x|data-rp="force"/);
}

// Cloud relay: same form, same clear action; honest status.
assert.match(pages.relay, /<form class="set-form st-relay-form" data-form="team-relay-config">/);
assert.match(pages.relay, /name="url" type="url" required/);
assert.match(pages.relay, /name="secret" type="password"/);
assert.match(pages.relay, /data-act="clear-relay-config"/);
assert.match(pages.relay, /data-relay="ok"><i aria-hidden="true"><\/i><b>Connected<\/b>/);
assert.match(pages.relay, /<small>2 Spaces<\/small>/);
const noRelay = settingsPage({ ...base, settingsPage: "relay", data: { teamRelay: {} } });
assert.match(noRelay, /data-relay="none"/);
assert.doesNotMatch(noRelay, /clear-relay-config/);
assert.match(settingsPage({ ...base, settingsPage: "relay", relayUnreachable: true }), /data-relay="unreachable"/);

// Keyboard: only shortcuts that exist; Ctrl on Windows.
assert.match(pages.keyboard, /<kbd>⌘<\/kbd><kbd>K<\/kbd>/);
assert.match(pages.keyboard, /<kbd>⌘<\/kbd><kbd>,<\/kbd>/);
platform = "Win32";
const winKeys = settingsPage({ ...base, settingsPage: "keyboard" });
assert.match(winKeys, /<kbd>Ctrl<\/kbd><kbd>K<\/kbd>/);
assert.doesNotMatch(winKeys, /⌘/);
platform = "MacIntel";

// Advanced and About.
assert.match(pages.advanced, /data-act="reset-all-settings"/);
assert.doesNotMatch(pages.advanced, /Reset local cache/, "no control without a backend op");
assert.match(pages.about, /Version 0\.9\.0/);

// app.js wires the new actions; the workbench does not swallow them; ⌘, still opens Settings.
assert.match(appJs, /action === "settings-page" && SETTINGS_PAGES\.some/);
assert.match(appJs, /action === "settings-done"/);
assert.match(appJs, /state\.settingsReturn = state\.view/);
assert.match(appJs, /shortcutKey\(e, ","\)\)[\s\S]{0,80}navigate\("settings"\)/);
assert.doesNotMatch(wbJs, /settings-page|settings-done/);
for (const act of ["set-language", "set-user-name-preset", "set-theme-mode", "set-accent-color", "set-contrast-mode", "set-ui-density", "set-auto-skill", "set-quota-threshold", "set-default-provider", "reset-all-settings", "clear-relay-config", "motion"])
  assert.match(appJs, new RegExp(`action === "${act}"`), act + " still handled in app.js");
assert.match(appJs, /mode === "team-relay-config"/);

// ---------- Insights ----------
const now = Date.UTC(2026, 11, 9, 10);
const H = 3600000;
const local = {
  view: "quotas", workspaceId: "w", insightNow: now, quotaAlertThreshold: 15,
  data: { workspaces: [{ id: "w", name: "W" }], sessions: [] },
  localInsights: {
    tools: [{ provider: "Claude", installed: true }, { provider: "OpenCode", installed: false }],
    sessions: [{ id: "lc", provider: "Claude", name: "Claude · this Mac", recentReports: 3, recentTokens: 1200, cacheHitPct: 40, lastActiveAt: now - H }],
    accounts: [],
    usage: [
      { at: now - 2 * H, sessionId: "lc", provider: "Claude", model: "opus", input: 1000, cachedInput: 400, output: 200, reasoningOutput: 20, costUsd: 0.5 },
      { at: now - 26 * H, sessionId: "lc", provider: "Claude", model: "opus", input: 500, cachedInput: 0, output: 100, costUsd: 0.25 },
    ],
  },
  liveQuotas: { fetchedAt: now, accounts: [
    { id: "c1", provider: "Codex", label: "me <b>", plan: "Plus", groups: [{ title: "Usage", rows: [{ label: "5-hour window", remainingPercent: 12, resetAtMs: now + 100 * 60000 }, { label: "Weekly", remainingPercent: 60, resetAtMs: now + 50 * H }] }] },
    { id: "c2", provider: "Claude", label: "Max", groups: [{ title: "Usage", rows: [{ label: "5-hour window", remainingPercent: 80, resetAtMs: now + 2 * H }] }] },
  ] },
};
let html = insightsPage(local);
assert.match(html, /<h1>.*<span>Insights<\/span><\/h1>/);
assert.match(html, /class="ix-topic"[^>]*>This (Mac|PC) · Claude</, "topic lists the installed tools");
assert.match(html, /data-act="nav" data-view="quotas" aria-current="page"/);
assert.match(html, /data-act="insight-source" data-id="local" aria-pressed="true"/);
assert.match(html, /data-act="insight-refresh-live-quotas"/);
assert.match(html, /Low quota: 1 window at or under 15%/, "banner follows the Settings threshold");
assert.match(html, /Threshold 15%/);
assert.match(html, /me &lt;b&gt;/);
assert.doesNotMatch(html, /me <b>/);
assert.match(html, /class="ix-card ix-live-card is-low"/);
assert.match(html, /role="meter"[^>]*aria-valuenow="12" aria-label="5-hour window, 12% left"/, "meters carry their number");
assert.match(html, /<strong class="ix-window-val">12% left<\/strong>/);
assert.match(html, /Resets in 1 h 40 min/);
assert.match(html, /class="ix-meter danger"/);
assert.match(html, /class="ix-meter ok"/);
assert.match(html, /data-act="insight-refresh-quota-account" data-id="c1"/);
assert.match(html, /data-act="insight-pick-cred-dir"/);
assert.match(html, /data-change="insight-live-search"/);
assert.match(html, /<span class="ix-tag ok">Installed<\/span>/);
assert.match(html, /<span class="ix-tag quiet">Not found<\/span>/);
assert.doesNotMatch(html, /ix-orbit|Account map/, "orbit map retired");
assert.ok(handleInsightAction(local, { dataset: { act: "insight-live-provider", id: "Claude" } }));
assert.doesNotMatch(insightsPage(local), /data-act="insight-refresh-quota-account" data-id="c1"/, "provider filter hides the other cards");
handleInsightAction(local, { dataset: { act: "insight-live-provider", id: "" } });

const chip = quotaStrip(local);
assert.match(chip, /id="quota-trigger"[^>]*data-act="quota-menu" aria-controls="quota-popover"/);
assert.match(chip, /class="ix-quota-trigger title-chip is-low"/);
assert.match(chip, /<span class="ix-trigger-label">Codex<\/span><b class="ix-chip-pct">12%<\/b>/);
assert.match(chip, /aria-label="Quotas: lowest Codex 12% left. 1 window at or under 15%"/);
const pop = quotasPopover(local);
assert.match(pop, /Codex · 5-hour window/);
assert.doesNotMatch(pop, /This session has no quota report/, "This Mac skips CLIs without windows in the popover");
assert.match(pop, /data-act="nav" data-view="quotas"/);

local.view = "costs";
html = insightsPage(local);
assert.match(html, /<details class="ix-menu" data-expand="insight-export">/, "open state survives repaints");
assert.match(html, /data-act="insight-export-csv"/);
assert.match(html, /data-act="insight-export-md"/);
assert.match(html, /data-act="insight-refresh-local"/);
assert.match(html, /<div class="ix-kpi ix-total"><span>Recorded cost<\/span><strong>\$0\.50<\/strong>/);
assert.match(html, /<span>Usage reports<\/span><strong>1<\/strong>/);
assert.match(html, /<span>Estimated cache savings<\/span><strong>—<\/strong><small>Needs model rates/, "no invented savings without rates");
assert.match(html, /<h2>By agent<\/h2><span>share of cost<\/span>/);
assert.match(html, /<strong>100%<\/strong><small>\$0\.50<\/small>/, "share shows percent and amount");
assert.match(html, /Activity by hour/);
assert.match(html, /Model rates/);
assert.equal((html.match(/class="ix-bucket/g) || []).length, 24);
assert.match(html, /aria-label="[^"]*· \$0\.50"/, "every bar has a text label");
handleInsightAction(local, { dataset: { act: "insight-range", id: "week" } });
html = insightsPage(local);
assert.match(html, /class="ix-bar-val"/, "7 bars print their values");
local.view = "tokens";
html = insightsPage(local);
assert.match(html, /<span>Total tokens<\/span>/);
assert.match(html, /<span>Input<\/span><strong>1\.5K<\/strong><small>Cached 27% of measured input/);
assert.match(html, /<span>Output<\/span><strong>300<\/strong><small>Reasoning 20, included/);
assert.match(html, /<h2>By agent<\/h2><span>share of tokens<\/span>/);

// Empty range: design empty state with a wider range.
const empty = { ...local, localInsights: { ...local.localInsights, usage: [] }, insightControls: undefined };
html = insightsPage(empty);
assert.match(html, /id="insights-empty"/);
assert.match(html, /No usage reports in this range/);
assert.match(html, /data-act="insight-range" data-id="month"/);

// Example data note.
handleInsightAction(local, { dataset: { act: "insight-source", id: "example" } });
local.view = "quotas";
html = insightsPage(local);
assert.match(html, /class="ix-note" role="note"/);
assert.match(html, /switch to This (Mac|PC) to see your own usage/);
assert.match(quotaStrip(local), /Example quotas/);

// No hard-coded colours in the new CSS (tokens only).
for (const file of ["insights.css", "settings.css"]) {
  const css = readFileSync(new URL("../ui/" + file, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b(?![^{]*\{)/i, file + ": no hex colours");
  assert.doesNotMatch(css, /rgba?\(/, file + ": no rgb colours");
  assert.doesNotMatch(css, /!important/, file + ": no !important");
}

console.log("PASS settings pages keep every save action, escape relay/user values, honest relay status and real shortcuts; insights quota cards (orbit retired), meters with numbers, threshold banner, chip and popover, costs/tokens KPIs, export, empty and example states; tokens-only CSS");
