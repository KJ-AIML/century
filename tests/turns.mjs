// Turn-taking in channels (ui/turns.js, backend src-tauri/src/store/turns.rs): the "Who should
// take this?" chip, "Owner: Loki" with its menu, "Loki is handling this", held replies, the
// hop-limit notice, a second agent's ask inside the open card, the delivery line of a routed
// post, the channel's "Who answers" settings and the Space's routing assistant, in EN and TH.
import assert from "node:assert/strict";
import { deliveryTargets, threadRows } from "../ui/views.js";
import { setChatLang } from "../ui/chat-th.js";
import { agentCards, channelAgents, heldWrap, hopNotice, isTurnMarker, ownerLine, pickChip, readTurns, routedTargets, routerSection, turnsSection } from "../ui/turns.js";
import { channelTurnsOf, localTaskOf } from "../ui/channels.js";

const now = Date.now();
const sessions = [
  {id: "loki", workspaceId: "w", provider: "Claude", name: "Loki", status: "connected", mode: "linked", runId: "r1"},
  {id: "wings", workspaceId: "w", provider: "Codex", name: "Wings", status: "ready", mode: "managed", runId: "r2"},
];
const card = {id: "t", workspaceId: "w", title: "#general · MIB", goal: "", stage: "open"};
const base = (thread, lang = "en") => {
  const s = {
    workspaceId: "w", taskId: "t", threadFor: "t", thread, settings: {userName: "KJ", language: lang},
    data: {workspaces: [{id: "w", name: "MIB", path: "/tmp/mib"}], sessions, tasks: [card], requests: [], inputs: [], prompts: [],
      projectStages: [{workspaceId: "w", stage: "open", label: "Open", position: 0}],
      participants: [{taskId: "t", sessionId: "loki"}, {taskId: "t", sessionId: "wings"}],
      localSpaces: {channels: [{spaceId: "mib", channelId: "general", localTaskId: "t", kind: "chat"}]}, messages: []},
  };
  setChatLang(s);
  return s;
};
const post = (id, extra) => ({id, seq: Number(id.slice(1)) || 1, taskId: "t", author: "You", sessionId: null, recipientId: null, replyTo: null, kind: "question", body: "Can someone look?", createdAt: now - 60000, ...extra});

// ---- Nobody fits: the chip asks who should take it; no "Sent to" line.
const asked = post("m1", {route: {v: 1, to: [], by: "ask"}, turn: {rootId: "m1", owner: null, leaseUntil: 0, handling: false, held: [], picked: null, pickedEveryone: false}});
let s = base([asked]);
let html = threadRows(s, card);
assert.match(html, /<div class="turn-chip" role="group" aria-label="Who should take this\?">/);
assert.match(html, /data-act="turn-pick" data-id="m1" data-task="t" data-agent="loki">Loki<\/button>/);
assert.match(html, /data-act="turn-pick" data-id="m1" data-task="t" data-agent="wings">Wings<\/button>/);
assert.match(html, /data-act="turn-pick" data-id="m1" data-task="t" data-everyone="1">Everyone<\/button>/);
assert.deepEqual(deliveryTargets(s, card, asked), [], "nobody was woken");
assert.doesNotMatch(html, /delivery-line/);

// ---- Picked Wings: the marker post is hidden; Wings owns it and is handling it.
const picked = {...asked, turn: {...asked.turn, owner: "wings", picked: ["wings"], handling: true, leaseUntil: now + 300000}};
const marker = post("m2", {kind: "note", body: "Asked Wings to take this.", turnMarker: {v: 1, id: "m1", to: ["wings"]}});
s = base([picked, marker]);
html = threadRows(s, card);
assert.doesNotMatch(html, /turn-chip/);
assert.doesNotMatch(html, /data-message="m2"/, "the choice post is not shown as a post");
assert.ok(isTurnMarker(marker));
assert.match(html, /<details class="turn-owner-menu"><summary title="Change the thread owner" aria-label="Owner: Wings · Change the thread owner">Owner: Wings/);
assert.match(html, /data-act="turn-owner" data-id="m1" data-task="t" data-agent="loki">Loki<\/button>/, "the menu lists the other agents");
assert.match(html, /<span class="turn-handling" role="status"><i aria-hidden="true"><\/i>Wings is handling this<\/span>/);
assert.deepEqual(deliveryTargets(s, card, picked).map((x) => x.name), ["Wings"]);
assert.match(html, /Sent to <strong>Wings<\/strong>/);
// The lease ran out (or Wings answered): no "handling".
assert.doesNotMatch(ownerLine(s, card, {...picked, turn: {...picked.turn, leaseUntil: now - 1}}), /turn-handling/);
assert.doesNotMatch(ownerLine(s, card, {...picked, turn: {...picked.turn, handling: false}}), /turn-handling/);
// Routed by the rules: the delivery line names the agent; no chip.
const routed = post("m3", {route: {v: 1, to: ["loki"], by: "rule"}, turn: {rootId: "m3", owner: "loki", handling: true, leaseUntil: now + 1000, held: []}});
assert.deepEqual(routedTargets(base([routed]), routed).map((x) => x.id), ["loki"]);
assert.equal(pickChip(base([routed]), card, routed), "");

// ---- Another agent's reply while Loki held the thread folds under "Wings also replied".
const lokiReply = {id: "m4", seq: 4, taskId: "t", author: "Loki", sessionId: "loki", replyTo: "m3", kind: "reply", body: "On it.", createdAt: now - 50000};
const wingsReply = {id: "m5", seq: 5, taskId: "t", author: "Wings", sessionId: "wings", replyTo: "m3", kind: "reply", body: "I can do it too.", createdAt: now - 40000, held: true};
html = threadRows(base([routed, lokiReply, wingsReply]), card);
assert.match(html, /<details class="turn-held" data-held="m5"><summary>[\s\S]*?<span>Wings also replied<\/span><\/summary><article class="message chat-message[^"]*" data-kind="reply"[^>]*data-message="m5"/);
assert.doesNotMatch(html, /data-held="m4"/, "the owner's reply shows as usual");
assert.match(heldWrap("<p>x</p>", {id: "z", held: true}, "Lo<ki>"), /Lo&lt;ki&gt; also replied/, "names are escaped");

// ---- KJ's real thread: "@Loki …" answered first by Wings (noise). The backend says Loki owns it
// and Wings's reply is held; a request card marked held (as an older build did) is never folded.
const kjRoot = post("k1", {body: "@Loki ช่วยเขียน README ก่อนเริ่มขอตัวเลือก", turn: {rootId: "k1", owner: "loki", handling: false, leaseUntil: 0, held: ["k2"]}});
const kjNoise = {id: "k2", seq: 2, taskId: "t", author: "Wings", sessionId: "wings", replyTo: "k1", kind: "reply", body: "I'll write the README now.", createdAt: now - 50000, held: true};
const kjCard = {id: "k3", seq: 3, taskId: "t", author: "Loki", sessionId: "loki", replyTo: null, kind: "note", createdAt: now - 40000, held: true,
  body: "Loki needs your answer\ncentury-request: " + JSON.stringify({v: 1, id: "a9", agent: "Loki", kind: "question", ask: true, title: "Language", re: "k1", options: [], questions: [{question: "Which language?", header: "Language", options: [{label: "Thai"}, {label: "English"}]}]})};
html = threadRows(base([kjRoot, kjNoise, kjCard]), card);
assert.match(html, /Owner: Loki/);
assert.match(html, /<details class="turn-held" data-held="k2"><summary>[\s\S]*?Wings also replied/);
assert.doesNotMatch(html, /data-held="k3"/, "the ask card is the owner's question: never folded");
assert.match(html, /data-request="a9"/);

// ---- The hop limit.
const stopped = {id: "m6", seq: 6, taskId: "t", author: "Loki", sessionId: "loki", kind: "question", body: "@Wings again", createdAt: now, route: {v: 1, to: [], by: "hops", hop: 7, limit: 6, wanted: ["wings"]}};
assert.match(hopNotice(stopped), /Stopped after 6 agent handoffs in a row\. Reply or @mention an agent to continue\./);
assert.match(threadRows(base([stopped]), card), /class="turn-notice" role="note"/);

// ---- One open question per thread: Wings's ask is a section of Loki's open card.
const tag = (value) => "century-request: " + JSON.stringify({v: 1, ...value});
const spec = (re, extra = {}) => ({kind: "question", ask: true, title: "Language", options: [], text: true, re, ...extra,
  questions: [{question: "Which language?", header: "Language", options: [{label: "English"}, {label: "Thai"}]}]});
const lokiCard = {id: "m7", seq: 7, taskId: "t", author: "Loki", sessionId: "loki", kind: "note", createdAt: now, body: "Loki needs your answer\n" + tag({id: "a1", agent: "Loki", ...spec("m3")})};
const wingsCard = {id: "m8", seq: 8, taskId: "t", author: "Wings", sessionId: "wings", kind: "note", createdAt: now, body: "Wings needs your answer\n" + tag({id: "a2", agent: "Wings", ...spec("m3", {joins: "m7"})})};
html = threadRows(base([routed, lokiCard, wingsCard]), card);
assert.doesNotMatch(html, /<article[^>]*data-message="m8"/, "no second card in the thread");
assert.match(html, /data-request="a1"[\s\S]*Loki needs your answer[\s\S]*<div class="rq-merged"><section class="rq" data-request="a2"[\s\S]*Wings needs your answer[\s\S]*data-id="a2" data-task="t" data-message="m8"/,
  "Wings's section answers Wings's own request");
// Once Loki's card is answered, Wings's open card stands on its own.
const answered = {id: "m9", seq: 9, taskId: "t", author: "Loki", sessionId: "loki", kind: "note", createdAt: now,
  body: "Answered: Thai\ncentury-request-status: " + JSON.stringify({v: 1, id: "a1", status: "answered", label: "Thai", by: "You", device: "Mac", at: now})};
html = threadRows(base([routed, lokiCard, wingsCard, answered]), card);
assert.match(html, /<article[^>]*data-message="m8"/);

// ---- Thai.
s = base([asked], "th");
html = threadRows(s, card);
assert.match(html, /ใครควรรับเรื่องนี้\?/);
assert.match(html, />ทุกคน<\/button>/);
s = base([picked], "th");
assert.match(threadRows(s, card), /เจ้าของเธรด: Wings[\s\S]*Wings กำลังดูเรื่องนี้/);
assert.match(heldWrap("x", {id: "z", held: true}, "Wings"), /Wings ตอบด้วย/);
assert.match(hopNotice(stopped), /หยุดแล้วหลังเอเจนต์ส่งต่อกันเอง 6 ครั้งติดกัน/);

// ---- Channel settings: Who answers.
s = base([], "en");
const ch = {id: "general", name: "general", kind: "chat"};
const agents = channelAgents(s, "t");
assert.deepEqual(agents.map((a) => a.name), ["Loki", "Wings"]);
html = turnsSection(s, ch, {mode: "pipeline", pipeline: ["wings", "loki"], hops: 4}, agents);
assert.match(html, /<form class="form-grid turn-settings" data-form="space-ch-turns" data-channel="general">/);
assert.match(html, /<label class="turn-mode is-on"><input type="radio" name="mode" value="pipeline" checked><span><strong>Pipeline<\/strong>/);
for (const label of ["Routed", "Mentions only", "Open floor"]) assert.match(html, new RegExp(`<strong>${label}</strong>`));
assert.match(html, /<div class="turn-pipeline">/, "steps show for Pipeline");
assert.match(html, /<select name="step0">[\s\S]*?<option value="wings" selected>Wings<\/option>/);
assert.match(html, /<select name="step1">[\s\S]*?<option value="loki" selected>Loki<\/option>/);
assert.match(html, /name="hops" type="number" min="1" max="20" step="1" value="4"/);
assert.match(html, /For every device in the Space\./);
html = turnsSection(s, ch, null, agents, {shared: false});
assert.match(html, /value="routed" checked/, "Routed by default");
assert.match(html, /<div class="turn-pipeline" hidden>/);
assert.match(html, /This device only: update the relay to share it with every device\./);
assert.match(turnsSection(base([], "th"), ch, null, agents), /ใครตอบโพสต์ที่ไม่ได้ระบุชื่อ[\s\S]*ส่งให้คนที่เหมาะ[\s\S]*เฉพาะที่ @mention[\s\S]*เปิดให้ทุกคน[\s\S]*ลำดับงาน/);
assert.deepEqual(readTurns(s, {mode: "pipeline", step0: "loki", step1: "", step2: "wings", step3: "loki", hops: "3"}), {mode: "pipeline", pipeline: ["loki", "wings"], hops: 3});
assert.deepEqual(readTurns(s, {mode: "open", step0: "loki", hops: "6"}), {mode: "open", pipeline: [], hops: 6});
assert.throws(() => readTurns(s, {mode: "pipeline", hops: "6"}), /first agent/);
assert.throws(() => readTurns(s, {mode: "routed", hops: "0"}), /1 to 20/);
// The relay's copy wins when it stores turns; else this device's.
const detail = {space: {id: "mib"}, channelTurns: 1, localChannels: [{spaceId: "mib", channelId: "general", localTaskId: "t"}]};
assert.equal(localTaskOf({...s, spaceDetail: detail}, "mib", "general"), "t");
assert.deepEqual(channelTurnsOf({chanTurns: {general: {mode: "open"}}}, detail, {...ch, turns: {mode: "mentions"}}), {mode: "mentions"});
assert.deepEqual(channelTurnsOf({chanTurns: {general: {mode: "open"}}}, {...detail, channelTurns: undefined}, ch), {mode: "open"});
assert.equal(channelTurnsOf({}, null, ch).mode, "routed");

// ---- Space settings: the optional routing assistant (off by default).
html = routerSection(s, null, ["ANTHROPIC_API_KEY", "OTHER"]);
assert.match(html, /data-form="sa-turn-router"/);
assert.match(html, /<input type="checkbox" name="enabled">/, "off by default");
assert.match(html, /<option value="ANTHROPIC_API_KEY">ANTHROPIC_API_KEY<\/option>/);
assert.match(html, /placeholder="claude-haiku-5-5"/);
html = routerSection(s, {enabled: true, secretKey: "OTHER", model: "claude-haiku-5-5", threshold: 0.8}, ["ANTHROPIC_API_KEY", "OTHER"]);
assert.match(html, /name="enabled" checked/);
assert.match(html, /<option value="OTHER" selected>/);
assert.match(html, /value="0.8"/);
assert.match(routerSection(base([], "th"), null, []), /ผู้ช่วยจัดเส้นทาง \(ไม่บังคับ\)/);

// ---- Other devices' agent cards travel with a post for the router.
const cards = agentCards({spaceDetail: {devices: [
  {isThisDevice: true, agents: [{id: "loki", role: "Docs"}]},
  {isThisDevice: false, agents: [{id: "wings", role: "Backend", persona: "Tests and CI", instructions: "x".repeat(2000)}, {id: "bare"}]},
]}});
assert.deepEqual(cards.map((c) => c.id), ["wings"]);
assert.equal(cards[0].instructions.length, 1600);

console.log("turns ui ok");
