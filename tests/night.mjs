// Night shift and routines (ui/night.js): what the page says before, during and after a shift.
import assert from "node:assert/strict";
import { cardState, dayWords, nightAgents, nightPage, quietAgents, routineDialog, shiftCards } from "../ui/night.js";
import { needsEvents } from "../ui/notify.js";
import { setChatLang } from "../ui/chat-th.js";

const now = Date.now(), H = 3_600_000, evil = '<img src=x onerror=alert(1)>';
const session = (id, more = {}) => ({ id, name: id[0].toUpperCase() + id.slice(1), workspaceId: "a", provider: "Claude", mode: "linked", runner: "in_app", status: "ready", runId: "r", updatedAt: now, ...more });
const task = (id, title, stage = "open") => ({ id, workspaceId: "a", title, stage });
const data = (night = {}, more = {}) => ({
  workspaces: [{ id: "a", name: "Alpha", path: "/a" }], sessions: [session("molt", { worktree: "/w" }), session("jackal", { mode: "managed" }), session("far", { roomPeer: { device: "PC" } }), session("own", { runner: "external" })],
  tasks: [task("1", "Hibernation " + evil), task("2", "Old", "done"), task("3", "#general"), task("4", "Checked", "review"), task("5", "Morning")],
  projectStages: ["open", "review", "done"].map((stage, position) => ({ workspaceId: "a", stage, label: stage, position, done: stage === "done" })),
  review: [{ taskId: "4" }], participants: [{ taskId: "1", sessionId: "molt" }], swaps: [], requests: [], inputs: [], prompts: [], messages: [],
  night: { shifts: [], cards: [], routines: [{ id: "r", workspaceId: "a", sessionId: "molt", taskId: "5", title: "Morning " + evil, body: "x", days: 127, atMin: 510, onlyNew: 1, enabled: 1, offReason: "", runs: [{ at: now, state: "skipped", note: "nothing" }] }], ...night }, ...more,
});
const page = (d) => nightPage({ data: d, workspaceId: "a", settings: { language: "en" } });
const card = (more) => ({ workspaceId: "a", taskId: "1", sessionId: "molt", picked: 1, state: "", note: "", title: "Hibernation " + evil, sentAt: 0, doneAt: 0, ...more });
const shift = (more) => ({ workspaceId: "a", keep: 30, usd: 3, startMin: 1380, endMin: 420, nightly: 0, state: "off", startsAt: 0, endsAt: 0, lastFrom: 0, lastUntil: 0, note: "", ...more });

const d = data();
assert.deepEqual(nightAgents(d, "a").map((x) => x.id), ["molt", "jackal"], "only agents Century runs on this computer");
assert.deepEqual(shiftCards(d, "a").map((t) => t.id), ["1"], "no finished card, channel, card to check or routine");
let html = page(d);
assert.doesNotMatch(html, /<img src=x/);
assert.match(html, /data-night="pick" data-id="1" data-session="molt"[^>]*>/, "the agent on the card is offered");
assert.doesNotMatch(html, /data-night="pick"[^>]* checked/, "nothing is handed out unless ticked");
assert.match(html, /data-act="night-go" data-id="plan"[\s\S]*Start at 23:00/);
assert.match(html, /<option value="30" selected>30%/);
assert.match(html, /Every day 08:30 · skipped when nothing is new · skipped .*: nothing new/);

html = page(data({ shifts: [shift({ state: "running", endsAt: now + H, lastFrom: now - H })], cards: [card({ state: "sent", sentAt: now - H })] }));
assert.match(html, /On shift until/);
assert.match(html, /data-night="pick"[^>]* checked disabled/, "a card in hand can't be taken back");
assert.match(html, /Working since/);
assert.match(html, /data-act="night-go" data-id="stop"[\s\S]*End the shift/);

html = page(data({ shifts: [shift({ lastFrom: now - 9 * H, lastUntil: now - H, note: "" })], cards: [card({ state: "done", sentAt: now - 8 * H, doneAt: now - 5 * H, answerId: "m9", answer: "Done " + evil })] },
  { inputs: [{ id: "i", workspaceId: "a", taskId: "1", sessionId: "molt", questionId: "q", target: "you", label: "Which?", status: "pending", createdAt: now }] }));
assert.match(html, /Last shift/);
assert.match(html, /1 thing waits for your answer/);
assert.match(html, /data-act="task" data-id="1"[^>]*data-at="m9"/, "opens at the answer");
assert.doesNotMatch(html, /<img src=x/);
assert.match(page(data({ shifts: [shift({ note: "missed" })] })), /did not start: Century was closed[\s\S]*Start now/);

assert.equal(cardState(card({ state: "sent", sentAt: now }), session("molt", { status: "failed" }), true).words, "Stopped before it answered");
assert.equal(cardState(card({ state: "held", note: "line" }), null, true).tone, "warn");
assert.deepEqual([dayWords(127), dayWords(62), dayWords(2 | 32)], ["Every day", "Weekdays", "Mon, Fri"]);

// During a shift its questions make no notice; afterwards they do.
const asking = (state) => data({ shifts: [shift({ state })], cards: [card({ state: "sent" })] }, { inputs: [{ id: "i", workspaceId: "a", taskId: "1", sessionId: "molt", questionId: "q", target: "you", label: "Which?", status: "pending", createdAt: now }] });
assert.equal(quietAgents(asking("running")).has("molt"), true);
assert.equal(needsEvents(asking("running")).size, 0);
assert.equal(needsEvents(asking("off")).size, 1);

const dialog = routineDialog({ data: d, dialog: { type: "routine", ...d.night.routines[0] }, settings: {} });
assert.match(dialog, /value="08:30"/);
assert.equal((dialog.match(/name="day"[^>]* checked/g) || []).length, 7);
assert.doesNotMatch(dialog, /<img src=x|(jackal|molt)" selected.*(jackal|molt)" selected/);
setChatLang({ settings: { language: "th" } });
assert.match(page(d), /กะกลางคืน[\s\S]*งานที่ทำได้คืนนี้[\s\S]*กฎของกะ[\s\S]*งานประจำ/);
setChatLang({});
console.log("PASS night shift");
