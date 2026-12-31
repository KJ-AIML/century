// "Run this for me" (century-board run-for-me): an agent asks you to run a command. Nothing runs
// before the button; the whole command shows as text; the terminal opens in the Needs you pane;
// the agent hears back when you press Done; another computer's request can only be declined.
// Chrome (CHROME_PATH): the click-through with a fake terminal, in Needs you and from the channel.
import assert from "node:assert/strict";
import { collaborationBoard } from "../ui/board.js";
import { setChatLang } from "../ui/chat-th.js";
import { needsDetail, needsMeta } from "../ui/needs.js";
import { needsEvents } from "../ui/notify.js";
import { attentionItems, sessionAttention } from "../ui/portfolio.js";
import { cleanSpec, isAskReply, openRequests, requestCard, requestFromPost, threadOutcomes, waitingAgents } from "../ui/requests.js";
import { cleanRun, runDetail, runFiles, runOpen, runPlace } from "../ui/run-request.js";
import { terminalMode, exitNote, terminalStatus } from "../ui/terminal-view.js";
import { startApp } from "./visual/app-page.mjs";

const lang = (l) => setChatLang({ settings: { language: l } });
lang("en");
const evil = "<img src=x onerror=alert(1)>";
const spec = { kind: "run", title: "Sign in " + evil, detail: "Only you can. " + evil, options: [], questions: [], text: false,
  run: { command: `echo "${evil}" &&\n  gh auth login`, cwd: "/tmp/ws/repos/app" } };
const post = { id: "m1", seq: 1, taskId: "t", author: "Loki", sessionId: "loki", kind: "note", createdAt: 1, body: `Loki asks you to run a command: x\ncentury-request: ${JSON.stringify({ v: 1, id: "p1", agent: "Loki", ...spec })}` };
const row = (over = {}) => ({ id: "p1", sessionId: "loki", runId: "r", taskId: "t", messageId: "m1", source: "run", spec, status: "pending", agent: "Loki", workspaceId: "w", createdAt: 1, ...over });
const make = (prompts = [row()]) => ({ workspaceId: "w", taskId: "t", settings: {}, data: {
  thisDevice: "KJ-MBP.local", thisPlatform: "darwin", workspaces: [{ id: "w", name: "ws", path: "/tmp/ws" }],
  sessions: [{ id: "loki", workspaceId: "w", provider: "Claude", name: "Loki", status: "connected", mode: "linked", runId: "r2" }],
  tasks: [{ id: "t", workspaceId: "w", title: "Plan", goal: "", stage: "open" }], requests: [], inputs: [], prompts, messages: [],
  projectStages: [{ workspaceId: "w", stage: "open", label: "Open", position: 0 }], participants: [], localSpaces: { channels: [] } } });
const itemOf = (s) => attentionItems(s.data).owner[0];
const acts = (html) => [...html.matchAll(/data-act="(run-[a-z]+)"/g)].map((m) => m[1]);

// The spec: the command is kept whole or not at all.
assert.equal(cleanSpec(spec).run.command, spec.run.command);
assert.equal(cleanRun({ command: "x".repeat(32001) }), null, "never shortened");
assert.equal(cleanRun({ command: " " }), null);
assert.equal(cleanRun({ command: ["ls"] }), null);
assert.equal(runPlace("/tmp/ws/repos/app", "/tmp/ws"), "repos/app");
assert.equal(runPlace("/private/tmp/ws", "/tmp/ws"), "ws");
assert.equal(runPlace("C:\\work\\ws\\app", "C:\\work\\ws"), "app");
assert.equal(runPlace("/tmp/ws-other/app", "/tmp/ws"), "ws-other/app", "a folder that only starts alike");

// Needs you: the whole command as text, where it runs, Run / Copy / Decline. It stays through a
// restart of the agent (its run changed), and does not mark the agent as stopped.
let s = make();
let html = needsDetail(s, itemOf(s));
assert.deepEqual(acts(html), ["run-start", "run-copy", "run-decline"]);
assert.ok(!html.includes(evil), "nothing an agent wrote is markup");
assert.match(html, /echo &quot;&lt;img src=x onerror=alert\(1\)&gt;&quot; &amp;&amp;\n  gh auth login<\/pre>/);
assert.match(html, /This Mac · repos\/app/);
assert.match(html, /Nothing runs until you press the button/);
assert.match(html, /It runs with your rights/);
assert.match(html, /Loki · Claude/, "who asks");
assert.ok(!html.includes("data-term-slot"));
assert.equal(waitingAgents(s.data).size, 0);
assert.equal(sessionAttention(attentionItems(s.data).owner).size, 0);
// Copied: it can be finished without running it here.
runOpen.copied.add("p1");
assert.deepEqual(acts(needsDetail(s, itemOf(s))), ["run-start", "run-copy", "run-done", "run-failed", "run-decline"]);
runOpen.copied.clear();

// What looks like a file is named, by its text only.
assert.deepEqual(runFiles("sh ./setup.sh && node 'tools/build.mjs' --out=/tmp/x https://a.b/c.sh"), ["./setup.sh", "tools/build.mjs", "/tmp/x"]);
assert.deepEqual(runFiles("gh auth login --hostname github.com --web"), []);
s = make([row({ spec: { ...spec, run: { ...spec.run, command: `sh ./setup.sh "./${evil}"` } } })]);
html = needsDetail(s, itemOf(s));
assert.match(html, /This may use files[\s\S]*\.\/setup\.sh/);
assert.ok(!html.includes(evil));

// Running, finished, failed, stopped.
const at = (terminal) => { const x = make([row({ terminal })]); return { html: needsDetail(x, itemOf(x)), meta: needsMeta(itemOf(x)) }; };
let v = at({ state: "running", exit: null, stopped: false, seconds: 3 });
assert.match(v.html, /data-term-slot="run:p1"/);
assert.deepEqual(acts(v.html), ["run-done", "run-failed", "run-note", "run-stop"]);
assert.deepEqual([v.meta.label, v.meta.tone], ["Running · waiting for you", "warn"]);
v = at({ state: "finished", exit: 0, stopped: false, seconds: 72 });
assert.match(v.html, /Finished · 1 min 12 s/);
assert.deepEqual(acts(v.html), ["run-done", "run-failed", "run-note", "run-start"]);
assert.equal(v.meta.tone, "ok");
v = at({ state: "finished", exit: 2, stopped: false, seconds: 1 });
assert.match(v.html, /Ended with an error \(exit code 2\)/);
assert.equal(acts(v.html)[0], "run-start", "Run again comes first after an error");
assert.equal(v.meta.tone, "danger");
assert.match(at({ state: "finished", exit: null, stopped: true, seconds: 1 }).html, /Stopped/);

// A Heli permission: what, where, how long; the command on request.
const heli = { ...spec, run: { command: "sample-approve --action git.push", cwd: "/tmp/ws", heli: { actions: ["git.push"], folders: ["/tmp/ws/a", "/tmp/ws/b"], minutes: 1440 } } };
s = make([row({ spec: heli })]);
html = needsDetail(s, itemOf(s));
assert.match(html, /git push[\s\S]*a, b[\s\S]*24 hours/);
assert.match(html, /Century wrote the command from this list; Loki did not/);
assert.ok(!html.includes("sample-approve"));
runOpen.command.add("p1");
assert.match(needsDetail(s, itemOf(s)), /sample-approve --action git\.push/);
runOpen.command.clear();
s = make([row({ spec: { ...heli, run: { ...heli.run, heli: { ...heli.run.heli, minutes: null } } } })]);
assert.match(needsDetail(s, itemOf(s)), /One use each/);

// In the conversation, and on another computer (no row here): decline only.
s = make();
const card = (x, thread = [post]) => requestCard(requestFromPost(x, thread[0], threadOutcomes(thread)));
assert.deepEqual(acts(card(s)), ["run-start", "run-copy", "run-decline"]);
assert.match(card(s), /A terminal opens in Needs you/);
assert.deepEqual(acts(card(make([row({ terminal: { state: "running" } })]))), ["run-open"]);
html = card(make([]));
assert.deepEqual(acts(html), ["run-decline"]);
assert.match(html, /data-act="run-decline" data-id="p1" data-remote="1" data-task="t" data-message="m1"/);
assert.match(html, /Loki&#39;s computer/);
assert.ok(!html.includes(evil));
// A command this version can't read has no Run button either.
assert.deepEqual(acts(runDetail({ id: "p", agent: "L", spec: { run: null, detail: "" } }).acts), ["run-decline"]);

// The outcome folds into the card, and so does the reply in the agent's inbox.
const status = { id: "m2", seq: 2, taskId: "t", author: "Loki", sessionId: "loki", createdAt: 2, body: `Answered\ncentury-request-status: ${JSON.stringify({ v: 1, id: "p1", status: "answered", label: "It didn't work", by: "You", device: "KJ-MBP" })}` };
assert.match(card(make([]), [post, status]), /It didn&#39;t work/);
lang("th");
assert.match(card(make([]), [post, status]), /ตอบแล้ว: ไม่สำเร็จ/);
assert.match(needsDetail(make(), itemOf(make())), /รันใน terminal/);
lang("en");
const reply = 'Your command request "Sign in": Done (finished without errors).\nNote: ok\n```century-run\n{"id":"p1"}\n```';
assert.ok(isAskReply({ body: reply }));
assert.ok(!isAskReply({ body: reply, sessionId: "loki" }), "an agent's own post is not folded");
assert.ok(!isAskReply({ body: "Your command request is late" }));

// The board and the notification name it and open Needs you.
s = make();
html = collaborationBoard(s, { project: s.data.workspaces[0], cards: s.data.tasks, workflow: s.data.projectStages, groups: new Map() });
assert.match(html, /data-act="run-open" data-id="p1"/);
assert.ok(!html.includes(evil));
const [event] = needsEvents(s.data).values();
assert.equal(event.title, "Loki asks you to run a command");
assert.deepEqual(event.target, { type: "needs", kind: "prompt", id: "p1" });
assert.equal(openRequests(s.data)[0].here, "This Mac");

// The terminal: docked in Needs you, and never offers a new shell when it ended.
assert.equal(terminalMode({ view: "inbox", taskId: "", panelOpen: false, count: 1, right: true }), "right");
assert.equal(terminalMode({ view: "inbox", taskId: "", panelOpen: false, count: 1, right: false }), "");
const ended = { id: "x", exited: true, options: { taskId: "run:p1" } };
assert.equal(exitNote(ended), "");
assert.equal(terminalStatus(ended).text, "Command ended");

const app = await startApp();
if (app) {
  const opts = { kind: "local", rich: true, runs: "ask", view: { view: "desk", workspaceId: "ws1" } };
  const item = '#page .ny-item[data-kind="prompt"]', docked = `document.querySelector('#terminal-dock[open][data-mode="right"]')`;
  const toNeeds = async (p) => { await p.click('#needs-chip [data-act="needs-you"]'); await p.click(item); };
  let p = await app.open(opts);
  await toNeeds(p);
  assert.equal(await p.run("window.__runs"), undefined, "opening it runs nothing");
  await p.click('#page [data-act="run-start"]');
  await p.until(docked, "the terminal opens in the pane");
  assert.deepEqual(await p.run("window.__runs.map((r) => r.id)"), ["p40"]);
  // The dialog lies exactly over its slot, with the buttons below it, and has the keyboard.
  await p.until(`(() => { const a = ${docked}.getBoundingClientRect(), b = document.querySelector("#page [data-term-slot]").getBoundingClientRect(); return a.height > 100 && Math.abs(a.top - b.top) < 2 && Math.abs(a.bottom - b.bottom) < 2 && Math.abs(a.left - b.left) < 2; })()`, "over the slot");
  await p.until(`${docked}.contains(document.activeElement)`, "typing goes to the terminal");
  assert.ok(await p.run(`${docked}.getBoundingClientRect().bottom <= document.querySelector('#page [data-act="run-done"]').getBoundingClientRect().top`));
  // Another item hides it; coming back shows the same terminal and starts nothing.
  await p.click('#page .ny-item[data-kind="approval"]');
  await p.until(`!document.querySelector("#terminal-dock[open]")`, "hidden");
  await p.click(item);
  await p.until(docked, "back");
  // Stop, run again, a note, Done.
  await p.click('#page [data-act="run-stop"]');
  await p.click('#page .ny-detail [data-act="run-start"]');
  await p.until('document.querySelector(\'#page [data-act="run-stop"]\')', "running again");
  assert.equal(await p.run("window.__runs.length"), 2);
  await p.click('#page [data-act="run-note"]');
  await p.type("#run-note-p40", "signed in as KJ-AIML");
  await p.click('#page [data-act="run-done"]');
  await p.until(`!document.querySelector('${item}')`, "the request left the queue");
  assert.deepEqual(await p.run("window.__answers"), [{ id: "p40", choice: "done", text: "signed in as KJ-AIML" }]);
  assert.equal(await p.run("document.body.dataset.screen"), "inbox");
  await p.done();

  // From the channel: the button starts it and goes to Needs you.
  p = await app.open({ kind: "space", runs: "ask", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" } });
  await p.click('#thread .rr-card [data-act="run-start"]');
  await p.until(docked, "docked from the channel");
  assert.equal(await p.run("document.body.dataset.screen"), "inbox");
  await p.done();

  // It could not start: said here, nothing moved, and it can be tried again.
  p = await app.open(opts);
  await toNeeds(p);
  await p.run('window.__runFail = "This request is closed."');
  await p.click('#page [data-act="run-start"]');
  await p.until('document.body.textContent.includes("This request is closed.")', "the reason shows");
  assert.ok(await p.run('Boolean(document.querySelector(\'#page [data-act="run-start"]:not([disabled])\'))'));
  // Decline sends no note and no run.
  await p.click('#page [data-act="run-decline"]');
  await p.until("window.__answers", "declined");
  assert.deepEqual(await p.run("window.__answers"), [{ id: "p40", choice: "decline" }]);
  await p.done();
  await app.stop();
} else console.log("run-request: CHROME_PATH not set, browser part skipped");
console.log("run-request: ok");
