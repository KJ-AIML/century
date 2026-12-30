// Context care (ui/context-care.js and its places): the read-only "context 78%" meter (amber from
// 80%) on the session list, the agent rows and the status chip; "Stopped · context full" and its
// Needs you item with Restart with summary; the session page's Context row. English and Thai,
// escaped. Century never compacts: no Compact button, no auto-compact setting.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { documentElement: { dataset: { theme: "dark" } } };
globalThis.window = { matchMedia: () => ({ matches: true }), addEventListener() {}, removeEventListener() {} };
Object.defineProperty(globalThis, "navigator", { configurable: true, get: () => ({ platform: "MacIntel", userAgent: "" }) });

const { contextOf, contextWords, contextMeter, contextCard, contextItems } = await import("../ui/context-care.js");
const { sessionSignal, statusWords, statusPill } = await import("../ui/visuals.js");
const { setChatLang } = await import("../ui/chat-th.js");
const { needsModel, needsDetail, needsMeta, needsKey } = await import("../ui/needs.js");
const { sessionsPage } = await import("../ui/views.js");
const { settingsPage, readSettings } = await import("../ui/settings.js");
const { agentProfileDialog, draftFrom, profilePayload } = await import("../ui/agent-profile.js");

const now = Date.now();
const ctx = (c) => ({ restarts: 0, source: "statusline", state: "", reason: "", ...c });
const sessions = [
  { id: "cal", workspaceId: "w", name: "Cal <b>", provider: "Claude", mode: "linked", runner: "in_app", status: "connected", listening: true, runId: "r1", updatedAt: now, context: ctx({ pct: 78.4 }) },
  { id: "max", workspaceId: "w", name: "Max", provider: "Claude", mode: "linked", runner: "in_app", status: "connected", runId: "r2", updatedAt: now, context: ctx({ pct: 82 }) },
  { id: "gus", workspaceId: "w", name: "Gus", provider: "Grok", mode: "linked", runner: "in_app", status: "connected", runId: "r3", updatedAt: now, context: ctx({ pct: 99, state: "full", reason: "Context limit <reached>", stateAt: now - 5000 }) },
  { id: "cx", workspaceId: "w", name: "Codex-MI", provider: "Codex", mode: "managed", status: "working", runId: "r4", updatedAt: now, context: ctx({ pct: 71, state: "restarting", source: "codex" }) },
  { id: "new", workspaceId: "w", name: "Fresh", provider: "Pi", mode: "linked", runner: "in_app", status: "connected", runId: "r5", updatedAt: now },
  { id: "far", workspaceId: "w", name: "Remote", provider: "Claude", mode: "linked", status: "ready", roomPeer: "PC", runId: "r6", updatedAt: now, context: ctx({ pct: 90 }) },
];
const by = (id) => sessions.find((s) => s.id === id);

// ---------- meter ----------
assert.equal(contextOf(by("new")), null, "no reading, no meter");
assert.equal(contextOf(by("far")), null, "another device's agent: not ours to show");
assert.equal(contextWords(by("cal")), "context 78%");
assert.match(contextMeter(by("cal")), /class="ctx-meter" data-level="ok"[^>]*>.*context 78%/);
assert.match(contextMeter(by("max")), /data-level="warn"/, "amber from 80%");
assert.match(contextMeter(by("gus")), /data-level="full".*context full/);
assert.match(contextMeter(by("gus")), /Context limit &lt;reached&gt;/, "reason escaped in the tooltip");
assert.match(contextMeter(by("cal")), /title="Context 78% used · from Claude Code status line. The CLI compacts it by itself."/);
assert.equal(contextMeter(by("new")), "");
assert.equal(contextWords(by("cal"), true), "บริบท 78%");
assert.match(contextMeter(by("gus"), true), /บริบทเต็ม/);

// ---------- status: chip, Stopped · context full, compacting ----------
setChatLang({});
assert.equal(statusWords(sessionSignal(by("gus"), null)), "Stopped · context full");
assert.equal(sessionSignal(by("gus"), null).state, "needsYou");
assert.equal(statusWords(sessionSignal(by("cx"), null)), "Restarting with a summary…");
assert.match(statusPill(by("cal")), /On call · waiting for messages<\/span><span class="ctx-meter"/);
setChatLang({ settings: { language: "th" } });
assert.equal(statusWords(sessionSignal(by("gus"), null)), "หยุด · บริบทเต็ม");
assert.equal(statusWords(sessionSignal(by("cx"), null)), "กำลังเริ่มใหม่พร้อมสรุป…");
setChatLang({});

// ---------- Needs you: one item per full context, with Restart with summary / Compact ----------
const data = { workspaces: [{ id: "w", name: "Shop", path: "/tmp/shop" }], sessions, tasks: [], participants: [], messages: [], requests: [], inputs: [], terminalTasks: ["session:cal", "session:gus"] };
const projectMap = new Map(data.workspaces.map((p) => [p.id, p]));
assert.deepEqual(contextItems(data, projectMap, new Map()).map((i) => i.session.id), ["gus"]);
const model = needsModel({ workspaceId: "w", view: "inbox", data, settings: {} });
const item = model.owner.find((i) => i.kind === "context");
assert.ok(item, "a Needs you item");
assert.equal(needsKey(item), "context:gus");
assert.equal(model.owner.filter((i) => i.session?.id === "gus").length, 1, "not listed again as a terminal prompt");
const m = needsMeta(item);
assert.deepEqual([m.label, m.verb], ["Context full", "Restart with summary"]);
const detail = needsDetail({ data, settings: {} }, item);
assert.match(detail, /data-act="context-restart" data-id="gus"/);
assert.doesNotMatch(detail, /compact/i, "Century never compacts");
assert.match(detail, /Gus stopped because its context is full \(Context limit &lt;reached&gt;\)/);
setChatLang({ settings: { language: "th" } });
assert.match(needsDetail({ data, settings: { language: "th" } }, item), /เริ่มใหม่พร้อมสรุป/);
assert.equal(needsMeta(item).label, "บริบทเต็ม");
setChatLang({});

// ---------- session page and list ----------
assert.match(contextCard(by("gus")), /Stopped · context full \(Context limit &lt;reached&gt;\)/);
assert.match(contextCard(by("gus")), /data-act="context-restart" data-id="gus"/);
assert.match(contextCard(by("cx")), /Restarting with a summary…/);
assert.match(contextCard(by("cx")), /data-act="context-restart" data-id="cx" disabled/, "no second restart while it runs");
assert.match(contextCard(by("cal")), /Display only: the CLI compacts its own context/);
assert.doesNotMatch(contextCard(by("cal")), /context-restart/, "no action while it works normally");
assert.equal(contextCard(by("new")), "", "unknown: nothing");
assert.equal(contextCard(by("far")), "", "another device's agent");
const page = sessionsPage({ workspaceId: "w", view: "sessions", sessionId: "cal", data, settings: {} });
assert.match(page, /Cal &lt;b&gt;.*<span class="ss-row-sub"><span class="ctx-meter"/s, "the session list shows the meter on the second line");
assert.match(page, /class="ctx-row"/, "the Context row on the session page");

// ---------- no compaction controls anywhere ----------
const agents = settingsPage({ settings: { ...readSettings() }, readerSize: 15, data: { appVersion: "1", teamRelay: {} }, settingsPage: "agents" });
assert.doesNotMatch(agents, /Context care|set-context/);
const prof = { sessionId: "gus", provider: "Grok", role: "", persona: "", instructions: "", instructionsPrivate: false, template: "",
  tools: { allow: [], deny: [] }, mcpServers: [], mcpExclusive: false, secretKeys: [], missingSecrets: [], editable: true, support: { instructions: "pointer", mcp: false, tools: true } };
assert.doesNotMatch(agentProfileDialog({ data, settings: {}, ap: { sessionId: "gus", data: prof, draft: draftFrom(prof), templates: [], checks: {} } }), /contextMode|Compact/);
assert.equal(profilePayload("gus", draftFrom(prof)).contextCare, undefined);

// ---------- the panel behind the meter: context, and the limits of the agent's account ----------
const { contextPanel } = await import("../ui/context-panel.js");
const rows = (left, week) => [{ title: "Usage", rows: [{ label: "5-hour limit", remainingPercent: left, resetAtMs: now + 38 * 60000 }, { label: "Weekly limit", remainingPercent: week, resetAtMs: now + 3 * 86400000 }] }, { title: "Code review", rows: [{ label: "Weekly limit", remainingPercent: 1 }] }];
const pane = (id, over = {}) => contextPanel({ data, liveQuotas: { accounts: [{ id: "native:Claude", provider: "Claude", groups: rows(82, 40) }, { id: "file:x", provider: "Claude", groups: rows(3, 3) }, { id: "native:Codex", provider: "Codex", groups: rows(12, 61) }] }, ...over }, id, now);
by("cal").context = ctx({ pct: 62, used: 248000, window: 400000 });
assert.match(pane("cal"), /<h2>Cal &lt;b&gt;<\/h2><span>Claude Code<\/span>/, "name escaped");
assert.match(pane("cal"), /248k of 400k tokens.*62% used.*ix-meter info.*Claude Code makes room by itself/);
assert.match(pane("cal"), /5-hour limit.*82% left.*ix-meter ok.*Resets in 38 min.*Weekly limit.*40% left.*ix-meter warn/);
assert.doesNotMatch(pane("cal"), /[^0-9][13]% left/, "only its own account, without code review");
assert.match(pane("cx"), /12% left.*ix-meter danger/);
by("cal").context = ctx({ pct: 30, used: 248000, window: 400000 });
assert.doesNotMatch(pane("cal"), /248k/, "an old token count does not stand beside a newer percentage");
assert.match(pane("gus"), /ix-meter danger.*Stopped because its context is full/);
assert.match(pane("gus"), /No limit report for Grok on this computer/);
assert.match(pane("gus", { liveQuotas: null, liveQuotasLoading: "all" }), /Checking limits/);
assert.match(pane("new"), /No reading yet/);
by("max").authKey = "KEY";
assert.match(pane("max"), /uses an API key, so it has no plan limits/);
assert.equal(pane("gone"), "");
setChatLang({ settings: { language: "th" } });
assert.match(pane("cal"), /โควตาของบัญชีนี้.*รอบ 5 ชั่วโมง.*เหลือ 82%/);
setChatLang({});
assert.match(contextMeter(by("cal")), /data-act="context-panel" data-id="cal"/);
assert.match(contextCard(by("cal")), /<button type="button"[^>]*data-act="context-panel" data-id="cal"/, "the session page has a button for the keyboard");

// ---------- the app wires the actions ----------
const appJs = readFileSync(new URL("../ui/app.js", import.meta.url), "utf8");
assert.match(appJs, /installContextCare\(/);
const careJs = readFileSync(new URL("../ui/context-care.js", import.meta.url), "utf8");
assert.ok(careJs.includes('"session.context.restart"'));
assert.doesNotMatch(careJs, /session\.context\.compact|context\.settings/);
const html = readFileSync(new URL("../ui/index.html", import.meta.url), "utf8");
assert.match(html, /context-care\.css/);

console.log("context-care: ok");
