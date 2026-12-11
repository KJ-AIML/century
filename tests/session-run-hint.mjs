// Live fix (bug 5): a session page says what the agent does with @mentions and what to press.
// KJ's Cal (Claude, made by a Space onboarding) showed "Tracked" and an "In-App Terminal" button
// that only opened a plain shell, so @Cal never got an answer.
import assert from "node:assert/strict";
import { sessionsPage, runHint, isTracked } from "../ui/views.js";
import { setChatLang } from "../ui/chat-th.js";

const now = Date.now();
const data = {
  workspaces: [{ id: "w", name: "Century", path: "/tmp/century-ws" }],
  sessions: [
    { id: "cal", workspaceId: "w", name: "Cal", provider: "Claude", mode: "linked", runner: "", locator: "Space: CE · century-ws", status: "unknown", runId: "r1", updatedAt: now },
    { id: "kit", workspaceId: "w", name: "Kit", provider: "Claude", mode: "linked", runner: "in_app", status: "stopped", runId: "r2", updatedAt: now },
    { id: "cx", workspaceId: "w", name: "Codex-MI", provider: "Codex", mode: "managed", status: "ready", runId: "r3", updatedAt: now },
    { id: "new", workspaceId: "w", name: "Codex-CE", provider: "Codex", mode: "managed", status: "offline", runId: "r4", updatedAt: now },
    { id: "mave", workspaceId: "w", name: "Mave", provider: "Claude", mode: "linked", runner: "external", status: "ready", runId: "r5", updatedAt: now,
      roomPeer: { device: "SAM", platform: "win32", lastSeen: now } },
  ],
  tasks: [], participants: [], messages: [], requests: [], inputs: [], terminalTasks: [],
};
const base = { workspaceId: "w", view: "sessions", data, settings: {}, logs: [], logFor: "", worktreeStatus: {}, modelCatalog: {} };
const page = (id, extra = {}) => sessionsPage({ ...base, sessionId: id, ...extra });

// Tracked Claude: a primary "Run in Century" and a sentence saying nothing answers until then.
assert.ok(isTracked(data.sessions[0]));
const cal = page("cal");
assert.match(cal, /data-act="run-in-century" data-id="cal"/);
assert.match(cal, /class="button primary compact" data-act="run-in-century"/);
assert.match(cal, /<p class="run-hint">Century only tracks this session, so nothing answers its @mentions\. Press Run in Century to start Claude/);
// The folder shell is named for what it is, not "In-App Terminal".
assert.doesNotMatch(cal, />In-App Terminal</);
assert.match(cal, /data-act="workspace-terminal"[^>]*title="Opens a plain shell in this folder\. It does not start the agent\."/);

// In Century's terminal but not running: Start terminal, and why.
const kit = page("kit");
assert.match(kit, /Not running\. Press Start terminal: Century opens Claude here and it answers @mentions\./);
assert.match(kit, /data-act="open-session-terminal" data-id="kit"/);
assert.doesNotMatch(kit, /run-in-century/);
assert.match(page("kit", { data: { ...data, terminalTasks: ["session:kit"] } }), /on call: it reads its inbox and answers @mentions/);

// Managed: what "Ready for input" means; an offline one gets a primary Restart run.
assert.match(page("cx"), /answers @mentions and messages by itself\. Ready for input means it is waiting for the next one\./);
assert.match(page("new"), /Press Restart run to start it\./);
assert.match(page("new"), /class="ss-btn primary" data-act="reopen-session" data-id="new"/);

// Another device's agent: no local actions, says where it answers from.
assert.match(runHint(data.sessions[4], false), /^This agent runs on SAM\b.* and answers from there\.$/);
assert.doesNotMatch(page("mave"), /run-in-century/);

// Thai.
const th = { ...base, settings: { language: "th" } };
setChatLang(th);
const calTh = sessionsPage({ ...th, sessionId: "cal" });
assert.match(calTh, />รันใน Century</);
assert.match(calTh, /กด รันใน Century เพื่อเปิด Claude ในเทอร์มินัลของ Century/);
assert.match(sessionsPage({ ...th, sessionId: "cx" }), /ตอบ @mention กับข้อความเองอัตโนมัติ/);
setChatLang(base);
console.log("PASS session run hints: tracked -> Run in Century, Start terminal, managed Ready for input, remote, Thai");
