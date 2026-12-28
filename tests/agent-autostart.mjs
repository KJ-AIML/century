// Auto-resume on launch (ui/agent-autostart.js, ui/agent-profile.js, ui/views.js, ui/visuals.js):
// the one notice after Century started its agents again (EN / TH, once per report, escaped by
// the notice's textContent), the Agent profile setting "Start automatically when Century opens"
// (EN / TH, only for agents Century runs itself, payload round trip), and an agent it could not
// start: Offline · not restarted, the reason on its card and Run in Century.
import assert from "node:assert/strict";
import { autostartNotice } from "../ui/agent-autostart.js";
import { agentProfileDialog, draftFrom, profilePayload, readDraft } from "../ui/agent-profile.js";
import { sessionsPage } from "../ui/views.js";
import { sessionSignal, statusWords } from "../ui/visuals.js";

// Notice: nothing until the resume is done; once per report; failures make it an error.
assert.equal(autostartNotice(null), null);
assert.equal(autostartNotice({ id: "r1", state: "starting", restarted: [], failed: [] }), null);
assert.equal(autostartNotice({ id: "r1", state: "done", restarted: [], failed: [] }), null, "nothing to say");
const done = { id: "r1", state: "done", restarted: [{ id: "a", name: "Cal" }, { id: "b", name: "Codex-MI" }], failed: [] };
assert.deepEqual(autostartNotice(done), { key: "r1", text: "Restarted Cal, Codex-MI.", error: false });
assert.equal(autostartNotice(done, false, "r1"), null, "shown once");
assert.deepEqual(autostartNotice(done, true), { key: "r1", text: "เริ่ม Cal, Codex-MI ใหม่แล้ว", error: false });
const mixed = { ...done, id: "r2", failed: [{ id: "c", name: "Flaky", reason: "Grok closed right after it started." }] };
assert.deepEqual(autostartNotice(mixed), { key: "r2", text: "Restarted Cal, Codex-MI · Could not restart Flaky: see why on its session.", error: true });
assert.match(autostartNotice(mixed, true).text, /เริ่ม Flaky ใหม่ไม่ได้ ดูเหตุผลที่หน้าเซสชัน/);

// Agent profile: the setting, default on, only for agents Century runs itself.
const now = Date.now();
const sessions = [
  { id: "cal", workspaceId: "w", name: "Cal", provider: "Claude", mode: "linked", runner: "in_app", status: "stopped", runId: "r1", updatedAt: now,
    autostartReason: "Not restarted when Century opened: Claude closed right after it started. Gave up after 3 tries. Check that Claude is installed and signed in, then press Run in Century.",
    statusReason: "Not restarted when Century opened: Claude closed right after it started. Gave up after 3 tries. Check that Claude is installed and signed in, then press Run in Century." },
  { id: "trk", workspaceId: "w", name: "Tracked", provider: "Claude", mode: "linked", runner: "external", status: "unknown", runId: "r2", updatedAt: now },
  { id: "cx", workspaceId: "w", name: "Codex-MI", provider: "Codex", mode: "managed", status: "ready", runId: "r3", updatedAt: now },
];
const data = { workspaces: [{ id: "w", name: "W", path: "/tmp/w" }], sessions, tasks: [], participants: [], messages: [], requests: [], inputs: [], terminalTasks: [] };
const profile = (id, autostart, extra = {}) => ({
  sessionId: id, provider: sessions.find((x) => x.id === id).provider, role: "", persona: "", instructions: "", instructionsPrivate: false, template: "",
  tools: { allow: [], deny: [] }, mcpServers: [], mcpExclusive: false, secretKeys: [], missingSecrets: [], editable: true,
  support: { instructions: "systemPrompt", mcp: true, tools: true }, autostart, ...extra,
});
const dialog = (id, p, lang = "") => agentProfileDialog({ data, settings: lang ? { language: lang } : {}, ap: { sessionId: id, data: p, draft: draftFrom(p), templates: [], checks: {} } });
const on = dialog("cx", profile("cx", { enabled: true, eligible: true, running: true, reason: "" }));
assert.match(on, /Start automatically when Century opens/);
assert.match(on, /name="autostart" checked/);
assert.match(on, /End agent or Stop run keeps it stopped/);
const off = dialog("cx", profile("cx", { enabled: false, eligible: true, running: false, reason: "" }));
assert.ok(!/name="autostart" checked/.test(off), "off reads back");
assert.ok(!dialog("trk", profile("trk", { enabled: true, eligible: false, running: false, reason: "" })).includes('name="autostart"'), "a tracked session cannot start by itself");
assert.ok(!dialog("cx", profile("cx", undefined)).includes('name="autostart"'), "an older backend without the field");
const th = dialog("cal", profile("cal", { enabled: true, eligible: true, running: false, reason: "Claude <b>x</b> closed" }), "th");
assert.match(th, /เริ่มอัตโนมัติเมื่อเปิด Century/);
assert.match(th, /กด รันใน Century ที่หน้าเซสชัน/);
assert.ok(th.includes("Claude &lt;b&gt;x&lt;/b&gt; closed") && !th.includes("<b>x</b>"), "the reason is escaped");
assert.match(dialog("cx", profile("cx", { enabled: true, eligible: true, running: false, reason: "gone" })), /Press Restart run on its session/);
// Payload: sent only when the setting is shown; the checkbox is read back from the form.
assert.equal(profilePayload("cx", draftFrom(profile("cx", { enabled: false, eligible: true }))).autostart, false);
assert.equal(profilePayload("cx", draftFrom(profile("cx", { enabled: true, eligible: true }))).autostart, true);
assert.ok(!("autostart" in profilePayload("trk", draftFrom(profile("trk", { enabled: true, eligible: false })))));
const fakeForm = { elements: { autostart: { checked: false } }, querySelector: () => null };
assert.equal(readDraft(fakeForm, { autostart: true }).autostart, false);

// An agent Century could not start again: Offline · not restarted, why, and Run in Century.
const signal = sessionSignal(sessions[0]);
assert.equal(signal.state, "offline");
assert.equal(statusWords(signal), "Offline · not restarted");
const page = sessionsPage({ data, workspaceId: "w", view: "sessions", sessionId: "cal", settings: {}, logs: [], logFor: "", worktreeStatus: {}, modelCatalog: {} });
assert.match(page, /class="fx"[^>]*>.*class="fx-raw".*Claude closed right after it started/s, "plain words first, the raw reason in Details");
assert.match(page, /data-act="run-in-century" data-id="cal"/);
assert.ok(!page.includes('data-act="open-session-terminal" data-id="cal"'), "Run in Century replaces Start terminal");
// Without a reason it is the usual Start terminal.
const plain = sessionsPage({ data: { ...data, sessions: [{ ...sessions[0], autostartReason: undefined, statusReason: undefined }, ...sessions.slice(1)] }, workspaceId: "w", view: "sessions", sessionId: "cal", settings: {}, logs: [], logFor: "", worktreeStatus: {}, modelCatalog: {} });
assert.match(plain, /data-act="open-session-terminal" data-id="cal"/);
assert.equal(statusWords(sessionSignal({ ...sessions[0], autostartReason: undefined })), "Offline · stopped");
console.log("PASS agent autostart: notice (EN/TH, once), profile setting (EN/TH, eligible only, payload), not restarted + Run in Century");
