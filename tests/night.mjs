// Night shift and routines (ui/night.js): what the page says before, during and after a shift.
import assert from "node:assert/strict";
import { cardState, dayWords, nightAgents, nightAsks, nightPage, quietAgents, routineDialog, shiftCards } from "../ui/night.js";
import { detectEvents, needsEvents } from "../ui/notify.js";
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

assert.match(html, /<details[^>]*data-expand="routine-menu-r"/, "an open menu stays open when the page is painted again");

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

// An agent that waits for an answer: a permission stops it, a question it left does not.
const input = (sessionId, label) => ({ id: "i" + sessionId, workspaceId: "a", taskId: "1", sessionId, questionId: "q", target: "you", label, status: "pending", createdAt: now });
const request = { id: "p", workspaceId: "a", taskId: "1", sessionId: "molt", runId: "r", label: "Run " + evil, status: "pending", createdAt: now };
const onShift = { shifts: [shift({ state: "running", endsAt: now + H, lastFrom: now - H })], cards: [card({ state: "sent", sentAt: now - H }), card({ taskId: "4", title: "Checked", sessionId: "jackal", state: "sent", sentAt: now - H })] };
const waits = data(onShift, { inputs: [input("molt", "Later?"), input("jackal", "Comma?")], requests: [request] });
assert.deepEqual(nightAsks(waits, "a").get("molt").map((x) => x.stopped), [true, false], "what stops it comes first");
html = page(waits);
assert.match(html, /1 agent is stopped until you answer\. 2 more questions can wait until morning\./);
assert.match(html, /data-card="1"[\s\S]*Asks: Run &lt;img[\s\S]*Stopped until you answer[\s\S]*data-act="needs-you"[\s\S]*data-card="4"[\s\S]*Asks: Comma\?[\s\S]*Working, 1 question/);
assert.doesNotMatch(html, /<img src=x/);
assert.doesNotMatch(page(data(onShift)), /Asks:|can wait|stopped until/);
assert.doesNotMatch(page(data({ ...onShift, cards: [card({ state: "done" })] }, { inputs: [input("molt", "Later?")] })), /Asks:/, "only of a card in hand");

// Cards of a Space whose folder is this project come first; what others work on is left out.
const spaced = (night, boards) => ({ data: data(night, { localSpaces: { spaces: [{ spaceId: "sp", workspaceId: "a" }, { spaceId: "far", workspaceId: "b" }], channels: [] } }), workspaceId: "a", settings: { language: "en" }, spacesList: [{ id: "sp", name: "Crew" }, { id: "far", name: "Far" }], boards });
const board = { sp: { detail: { boardCards: [{ id: "c1", title: "Shared " + evil, stage: "open", assignee: "Molt", assigneeId: "molt", rank: 4 }, { id: "c2", title: "Taken", stage: "in_progress", assignee: "Sam", assigneeId: "x" }, { id: "c3", title: "Over", stage: "done" }, { id: "c4", title: "For Sam", stage: "open", assignee: "Sam", assigneeId: "x" }] } }, far: { detail: { boardCards: [{ id: "f1", title: "Elsewhere", stage: "open" }] } } };
html = nightPage(spaced({}, board));
assert.deepEqual([...html.matchAll(/data-card="([^"]+)"/g)].map((m) => m[1]), ["c1", "c4", "1"]);
assert.match(html, /data-id="c1" data-session="molt" data-space="sp"[\s\S]*Space board · Molt[\s\S]*Assigned to Sam[\s\S]*This computer · Molt/);
assert.doesNotMatch(html, /<img src=x/);
const shared = { taskId: "c2", spaceId: "sp", title: "Taken" };
assert.match(nightPage(spaced({}, {})), /Reading the board of Crew/);
assert.match(nightPage(spaced({ cards: [card(shared)] }, { sp: { error: "x" } })), /data-card="c2"[\s\S]*Could not read the board of Crew/, "a ticked card stays when its board can't be read");
html = nightPage(spaced({ shifts: onShift.shifts, cards: [card({ ...shared, state: "held", note: "taken" }), card({ taskId: "c3", spaceId: "sp", title: "Over", state: "done", sessionId: "jackal" })] }, board));
assert.match(html, /data-card="c2"[\s\S]*Somebody else is on it/);
assert.match(html, /data-act="ab-open" data-id="c3"[^>]*data-place="sp"/, "opens on its Space's board");

// During a shift its questions make no notice; afterwards they do.
const asking = (state) => data({ shifts: [shift({ state })], cards: [card({ state: "sent" })] }, { inputs: [{ id: "i", workspaceId: "a", taskId: "1", sessionId: "molt", questionId: "q", target: "you", label: "Which?", status: "pending", createdAt: now }] });
assert.equal(quietAgents(asking("running")).has("molt"), true);
assert.equal(needsEvents(asking("running")).size, 0);
assert.equal(needsEvents(asking("off")).size, 1);
const done = (state) => {
  const before = asking(state), after = asking(state);
  before.sessions[0].status = "working";
  before.messages = [{ id: "q", seq: 1, taskId: "1", author: "You", body: "?" }];
  after.messages = [...before.messages, { id: "p", seq: 2, taskId: "1", author: "Molt", sessionId: "molt", replyTo: "q", body: "Done" }, { id: "p2", seq: 3, taskId: "1", author: "Molt", sessionId: "molt", body: "@You look" }];
  return detectEvents(before, after).map((e) => e.key.split(":")[0]);
};
assert.deepEqual(done("running"), [], "an answer, a mention and a finished turn are quiet too");
assert.deepEqual(done("off"), ["reply", "mention", "turn"]);
assert.match(cardState(card({ state: "held", note: "start" }), null, true).words, /Couldn't start/);

const dialog = routineDialog({ data: d, dialog: { type: "routine", ...d.night.routines[0] }, settings: {} });
assert.match(dialog, /value="08:30"/);
assert.equal((dialog.match(/name="day"[^>]* checked/g) || []).length, 7);
assert.doesNotMatch(dialog, /<img src=x|(jackal|molt)" selected.*(jackal|molt)" selected/);
setChatLang({ settings: { language: "th" } });
assert.match(page(d), /กะกลางคืน[\s\S]*งานที่ทำได้คืนนี้[\s\S]*กฎของกะ[\s\S]*งานประจำ/);
setChatLang({});

// In the app: what is typed stays when the page is painted again in the middle of it.
const { startApp } = await import("./visual/app-page.mjs");
const app = await startApp();
if (app) {
  try {
    const p = await app.open({ kind: "local", rich: "night" });
    const again = async () => {
      await p.run(`document.querySelector(".nt-rules").dataset.old = "1", document.querySelector("#page")._html = ""`);
      await p.click('#nav [data-view="night"]');
      await p.until(`!document.querySelector(".nt-rules").dataset.old`, "painted again");
    };
    await p.click('#nav [data-view="night"]');
    await p.until(p.q("#nt-startMin"), "the rules");
    // The Space's board is read when the page opens, and a ticked card goes with its Space, name and place.
    await p.until(p.q('[data-card="b1"]'), "the Space's cards");
    await p.run(`(() => { const core = window.__TAURI__.core, send = core.invoke; core.invoke = (cmd, args) => { if (args?.op === "desktop.nightCard") window.__card = args.payload; return send(cmd, args); }; })()`);
    await p.run(`(() => { const x = ${p.q('[data-card="b1"] .nt-pick')}; x.value = "s1"; x.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await p.until("window.__card", "sent");
    assert.deepEqual(await p.run("window.__card"), { workspaceId: "ws1", taskId: "b1", sessionId: "s1", picked: true, spaceId: "sp1", title: "WebSocket hibernation for rooms", rank: 0 });
    await p.run(`${p.q("#nt-startMin")}.focus()`);
    await p.type("#nt-startMin", "21:15");
    await again();
    assert.deepEqual(await p.run(`[${p.q("#nt-startMin")}.value, document.activeElement.id]`), ["21:15", "nt-startMin"]);
    await p.type("#nt-startMin", "");
    await p.run(`${p.q("#nt-startMin")}.blur()`);
    assert.equal(await p.run(`${p.q("#nt-startMin")}.value`), "23:00", "left half typed");
    await p.run(`(() => { const core = window.__TAURI__.core, send = core.invoke; core.invoke = (cmd, args) => { if (args?.op === "desktop.routineSave") window.__routine = args.payload; return send(cmd, args); }; })()`);
    await p.click('#page [data-act="night-add"]');
    await p.until(p.q('.nt-dialog [name="title"]'), "the dialog");
    await p.type('.nt-dialog [name="title"]', "Morning");
    await p.type('.nt-dialog [name="body"]', "Sum up the night.");
    await p.type('.nt-dialog [name="at"]', "07:45");
    await p.click('.nt-dialog [name="day"][value="1"]');
    await p.click(".nt-dialog button[type=submit]");
    await p.until(`!document.querySelector(".nt-dialog [name=title]") || !document.querySelector("#modal").open`, "saved");
    const { title, body, days, atMin, onlyNew } = await p.run("window.__routine");
    assert.deepEqual([title, body, days, atMin, onlyNew], ["Morning", "Sum up the night.", 63, 465, true]);
    await p.done();
  } finally { await app.stop(); }
}
console.log("PASS night shift");
