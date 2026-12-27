// Say failures plainly (ui/failures.js) and Swap this agent (ui/swap.js).
import assert from "node:assert/strict";
import { failureCard, failureItems, failureOf } from "../ui/failures.js";
import { candidates, limitOf, noteQuotas, openCards, swapCard, swapDialog, swapItems, swapReason } from "../ui/swap.js";
import { needsView } from "../ui/needs.js";
import { attentionItems, sessionAttention } from "../ui/portfolio.js";
import { sessionSignal } from "../ui/visuals.js";
import { setChatLang } from "../ui/chat-th.js";

const now = Date.now(), H = 3_600_000, evil = '<img src=x onerror=alert(1)>';
const session = (id, provider = "Claude", more = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), workspaceId: "a", provider, mode: "managed", status: "ready", runId: "r", updatedAt: now - 1000, ...more });
const data = (more = {}) => ({
  workspaces: [{ id: "a", name: "Alpha", path: "/a" }, { id: "s", name: "Sample", sample: true }],
  sessions: [session("molt"), session("jackal", "Codex"), session("loki", "Claude")],
  tasks: [{ id: "1", workspaceId: "a", title: "Hibernation", stage: "open" }, { id: "2", workspaceId: "a", title: "Old", stage: "done" }, { id: "3", workspaceId: "a", title: "#general", stage: "open" }],
  projectStages: [{ workspaceId: "a", stage: "open", label: "Open", position: 0, done: false }, { workspaceId: "a", stage: "done", label: "Done", position: 1, done: true }],
  participants: ["1", "2", "3"].map((taskId) => ({ taskId, sessionId: "molt" })), swaps: [], requests: [], inputs: [], prompts: [], messages: [], ...more,
});
const quota = (claude, codex = 71, resetAtMs = now + 2 * H) => ({ accounts: [["Claude", claude], ["Codex", codex]].map(([provider, remainingPercent]) => ({ id: "native:" + provider, provider, status: "ok",
  groups: [{ title: "Usage", rows: [{ label: "5-hour limit", remainingPercent, resetAtMs }, { label: "Weekly limit", remainingPercent: 90, resetAtMs }] }, { title: "Code review", rows: [{ label: "Weekly limit", remainingPercent: 0, resetAtMs }] }] })) });
const maps = (d) => [new Map(d.workspaces.filter((p) => !p.sample).map((p) => [p.id, p])), new Map(d.tasks.map((t) => [t.id, t]))];

// ---- the reason, from sentences Century and the CLIs really write ----
const failed = (statusReason, more = {}) => session("molt", "Codex", { status: "failed", statusReason, ...more });
for (const [text, id, act] of [
  ["Codex was not found on this device.", "missing", "shell"],
  ["Could not launch the installed Codex CLI (No such file).", "missing", "shell"],
  ["Choose an existing folder using its full path.", "folder", "folder"],
  ["Select an existing checkout folder for the Codex session.", "folder", "folder"],
  ["401 Unauthorized", "signin", "signin"],
  ["Not logged in · Please run /login", "signin", "signin"],
  ["You've hit your usage limit. Try again at 3:05 PM.", "limit", "swap"],
  ["The model gpt-9 does not exist or you do not have access", "model", "session"],
  ["write failed: No space left on device", "disk", "restart"],
  ["EACCES: permission denied, open '/a/b'", "denied", "shell"],
  ["API Error: 529 Overloaded", "busy", "restart"],
  ["getaddrinfo ENOTFOUND api.openai.com", "network", "restart"],
  ["Codex did not finish opening the thread within 45 seconds.", "slow", "restart"],
  ["Codex stopped right after it started.", "early", "restart"],
  ["The Codex connection closed before confirming delivery.", "lost", "restart"],
  ["Something nobody has seen", "other", "restart"],
]) {
  const f = failureOf(failed(text));
  assert.deepEqual([f.id, f.act], [id, act], text);
  assert.equal(f.raw, text, "the raw sentence stays available");
}
assert.equal(failureOf(failed("Not restarted when Century opened: Codex stopped right after it started. Check that Codex is installed and signed in, then press Restart run.")).id, "early", "Century's advice is not the cause");
assert.equal(failureOf(failed("401 Unauthorized", { authKey: "OPENAI" })).act, "profile", "an API key is not signed in to");
assert.equal(failureOf(failed("Please sign in", { provider: "Pi", mode: "linked" })).act, "terminal", "Pi signs in from its own terminal");
// Only a known reason turns a normal stop into a failure.
const ended = (exitTail) => session("molt", "Claude", { mode: "linked", runner: "in_app", status: "stopped", exitTail });
assert.equal(failureOf(ended("Resume this session with: claude --resume 1")), null);
assert.equal(failureOf(ended("Invalid API key · Please run /login")).id, "signin");
assert.equal(failureOf(ended("API Error: 401 OAuth token has expired")).id, "signin");
assert.equal(failureOf(ended("unexpected status 503 Service Unavailable")).id, "busy");
assert.equal(failureOf(ended("zsh: command not found: claude")).id, "missing");
// A terminal's last lines are often some program's output, not the reason the agent stopped.
for (const noise of ["test result: ok. 401 passed; 0 failed", "429 filtered out", "src/store.rs:502", "finished in 503 ms", "Error: ENOENT: no such file, open 'config.json'",
  "sh: npm: command not found", "rm: a.txt: Permission denied", "the refresh token test", "assert insufficient_quota is handled", "Unauthorized users see a login page"])
  assert.equal(failureOf(ended(noise)), null, noise);
// How it ended is not why: the last lines may say that.
{
  const f = failureOf(failed("The native terminal exited with exit status: 1.", { exitTail: "API Error: 401 Unauthorized" }));
  assert.equal(f.id, "signin");
  assert.equal(f.raw, "The native terminal exited with exit status: 1.\nAPI Error: 401 Unauthorized", "both under Details");
  assert.equal(failureOf(failed("The native terminal exited with exit status: 1.", { exitTail: "429 filtered out" })).id, "lost");
}
assert.match(failureCard(failed("Choose an existing folder using its full path.")), /data-act="attach-project" data-id="[^"]+"/);
assert.equal(failureOf(session("molt", "Codex", { statusReason: "401" })), null, "a running agent has not failed");
assert.equal(failureOf(failed("401", { roomPeer: { device: "X" } })), null);
assert.match(sessionSignal(failed("401 Unauthorized")).words, /Codex is not signed in/);
{
  const html = failureCard(failed("401 Unauthorized " + evil));
  assert.doesNotMatch(html, /<img src=x/);
  assert.match(html, /data-act="failure-signin"/);
  assert.match(html, /<details[^>]*data-expand/);
}
{
  const d = data({ sessions: [failed("401"), { ...failed("401"), id: "old", updatedAt: now - 9 * 24 * H }] });
  assert.deepEqual(failureItems(d, ...maps(d)).map((x) => x.row.id), ["molt"], "last month's failure is not news");
  assert.equal(sessionAttention(attentionItems(d).owner).size, 0, "a failed agent keeps its own status, not Needs you");
}

// ---- plan limits ----
assert.equal(noteQuotas(quota(4)), true);
assert.equal(noteQuotas(quota(4)), false, "the same reading does not repaint");
assert.equal(limitOf(session("molt")).left, 4, "the lowest window, without code review");
assert.equal(limitOf(session("molt", "Claude", { authKey: "K" })), null);
assert.equal(limitOf(session("molt"), now + 3 * H), null, "a reading from before the reset is not used");
{
  const d = data();
  assert.deepEqual(openCards(d, "molt").map((t) => t.id), ["1"], "no finished card and no channel");
  assert.equal(swapReason(d, d.sessions[0]), "low");
  assert.equal(swapReason(d, d.sessions[2]), "", "no open work: nothing is interrupted");
  assert.deepEqual(swapItems(d, ...maps(d)).map((x) => [x.kind, x.row.id]), [["swap", "molt"]]);
  const rows = candidates(d, d.sessions[0]);
  assert.deepEqual(rows.map((r) => [r.session.id, r.spent]), [["jackal", false], ["loki", true]], "the same plan is used up too");
  const far = data({ sessions: [...d.sessions, session("sora", "Codex", { roomPeer: { device: "Win", platform: "win32" } })] });
  assert.ok(!candidates(far, far.sessions[0]).some((r) => r.session.id === "sora"), "another device cannot open project cards");
  const s = { data: d, view: "inbox", inboxGlobal: true, workspaceId: "a", needsTab: "you", needsSel: "", settings: { language: "en" }, dialog: { type: "swap", id: "molt" } };
  assert.match(needsView(s), /Molt is almost out of quota/);
  assert.match(needsView(s), /Claude has 4% left and resets at/);
  assert.match(needsView(s), /Codex has 71% left and is free/);
  assert.match(swapDialog(s), /type="submit" class="button primary" disabled/, "not before its work is known");
  setChatLang({ settings: { language: "th" } });
  assert.match(needsView(s), /Molt ใกล้หมดโควตา/);
  assert.match(needsView(s), /รอถึง/);
  setChatLang({});
}
{
  // Past the stop line: asked once, instead of "almost out", and not at all after "Wait".
  const why = { left: 4, resetAt: now + 2 * H };
  const d = data({ stopLine: { percent: 5, usd: 0, held: [{ sessionId: "molt", what: "wake", since: now, why }, { sessionId: "loki", what: "start", since: now, why: { usd: 20.5, line: 20 } }] } });
  assert.deepEqual(swapItems(d, ...maps(d)).map((x) => [x.kind, x.row.id]), [["held", "molt"], ["held", "loki"]]);
  assert.equal(sessionAttention(attentionItems(d).owner).size, 0);
  const s = { data: d, view: "inbox", inboxGlobal: true, workspaceId: "a", needsTab: "you", needsSel: "held:molt", settings: { language: "en" } };
  assert.match(needsView(s), /Molt was not woken: it is at your stop line/);
  assert.match(needsView(s), /Claude has 4% left[\s\S]*data-act="swap-on" data-id="molt"[\s\S]*Continue anyway[\s\S]*Wait until/);
  s.needsSel = "held:loki";
  assert.match(needsView(s), /used \$20\.50 this month\. Your line is \$20[\s\S]*Start it anyway[\s\S]*Wait until next month/);
  setChatLang({ settings: { language: "th" } });
  assert.match(needsView(s), /ยังไม่เปิด Loki เพราะถึงเส้นหยุดที่ตั้งไว้/);
  setChatLang({});
}
{
  // Said by the CLI itself: no quota reading is needed.
  noteQuotas(null);
  const d = data({ sessions: [session("molt", "Claude", { context: { state: "limit", reason: "resets 2pm " + evil, stateAt: now } }), session("jackal", "Codex")] });
  const [item] = swapItems(d, ...maps(d));
  assert.equal(item.row.label, "Molt used up its limit");
  assert.doesNotMatch(swapCard({ data: d }, d.sessions[0]), /<img src=x/);
  assert.equal(sessionSignal(d.sessions[0]).state, "offline");
}
{
  const swap = { id: "w", fromId: "molt", toId: "jackal", cards: [], held: true, createdAt: now - 5 * H };
  const d = data({ swaps: [swap] });
  noteQuotas(quota(12));
  assert.deepEqual(swapItems(d, ...maps(d)), [], "not offered back before there is room to work");
  noteQuotas(quota(100));
  assert.deepEqual(swapItems(d, ...maps(d)).map((x) => x.kind), ["back"]);
  assert.match(swapCard({ data: d }, d.sessions[0]), /On hold[\s\S]*Jackal has its work[\s\S]*data-act="swap-back" data-id="w"/);
}
{
  // The replacement was deleted: the work is offered back at once.
  const d = data({ sessions: [session("molt")], swaps: [{ id: "w", fromId: "molt", toId: "jackal", toName: "Jackal", toGone: true, cards: [], held: true, createdAt: now }] });
  const [item] = swapItems(d, ...maps(d));
  assert.equal(item.kind, "back");
  assert.match(item.row.label, /Jackal was deleted/);
  assert.match(swapCard({ data: d }, d.sessions[0]), /Jackal has its work[\s\S]*swap-back/);
}
console.log("PASS agent care");
