// Agents ask (`century-board ask`) and quick replies (ui/requests.js, ui/option-chips.js):
// the question card (rows, Recommended, Other, Submit readiness, Use recommended, answered
// summary, quote of the owner's message), Thai, escaping, the folded inbox reply, and the
// plain-text option list parser on KJ's real example with its chips.
import assert from "node:assert/strict";
import { threadRows } from "../ui/views.js";
import { setChatLang } from "../ui/chat-th.js";
import { OTHER, answeredHere, askDrafts, cleanSpec, deviceWords, foldedPost, isAskReply, openRequests, readAnswer, recommendedAnswer, requestCard, waitingAgents } from "../ui/requests.js";
import { attentionItems, sessionAttention } from "../ui/portfolio.js";
import { located, locatedFilesHtml, namesFiles } from "../ui/located-files.js";
import { chipDrafts, chipReply, chipsFor, chipsHtml, parseOptionList, replyCode } from "../ui/option-chips.js";

const now = Date.now();
setChatLang({settings: {language: "en"}});

// KJ's real exchange: he asked Loki for options; Loki answered with a plain-text list.
const KJ_ASK = "before reply give me an option to choose";
const LOKI_LIST = `Before I write the guide, pick what you want:

A. Language: (1) English (2) Thai (3) both
B. Content: (1) quick start only (2) full guide (3) full guide + troubleshooting
C. Where to save: (1) docs/guide.md in the repo (2) Desktop

My picks are A3, B3, C1. Reply with e.g. "A3 B3 C1".`;

// ---- The fallback parser: exactly KJ's example.
const parsed = parseOptionList(LOKI_LIST);
assert.ok(parsed, "KJ's list is recognised");
assert.deepEqual(parsed.groups.map((g) => [g.code, g.header, g.options.map((o) => o.n + " " + o.label)]), [
  ["A", "Language", ["1 English", "2 Thai", "3 both"]],
  ["B", "Content", ["1 quick start only", "2 full guide", "3 full guide + troubleshooting"]],
  ["C", "Where to save", ["1 docs/guide.md in the repo", "2 Desktop"]],
]);
assert.deepEqual(parsed.suggested, {A: "3", B: "3", C: "1"});
assert.equal(replyCode(parsed, parsed.suggested), "A3 B3 C1");
assert.equal(replyCode(parsed, {A: "1", B: "2"}), "", "every group needs a pick");
assert.equal(replyCode(parsed, {A: "1", B: "2", C: "2"}), "A1 B2 C2");
// Options on their own lines, bold letters, Thai ask.
const stacked = parseOptionList("**A.** Language\n1. English\n2. Thai\n\n**B.** Tone\n1) formal\n2) casual\n\nเลือกได้เลยครับ เช่น A2 B1");
assert.deepEqual(stacked.groups.map((g) => g.code + ":" + g.header + ":" + g.options.length), ["A:Language:2", "B:Tone:2"]);
// One numbered list with an explicit ask and a suggestion.
const numbered = parseOptionList("Which one should I do first?\n1. Fix the login bug\n2. Write the guide\n3. Ship 0.9\nI'd go with 2. Reply with the number.");
assert.deepEqual(numbered.groups[0].options.map((o) => o.label), ["Fix the login bug", "Write the guide", "Ship 0.9"]);
assert.deepEqual(numbered.suggested, {"": "2"});
assert.equal(replyCode(numbered, {"": "3"}), "3");
// Conservative: no explicit ask, a plain step list, broken numbering, letter gaps, one option.
assert.equal(parseOptionList("A. Language: (1) English (2) Thai (3) both"), null, "no ask, no chips");
assert.equal(parseOptionList("Done. Steps I took:\n1. Ran the tests\n2. Fixed the build\n3. Pushed"), null);
assert.equal(parseOptionList("Pick one:\n1. Alpha\n3. Gamma"), null, "numbered from 1 with no gaps");
assert.equal(parseOptionList("Choose:\nA. Size: (1) S (2) M\nC. Colour: (1) red (2) blue"), null, "letters in order");
assert.equal(parseOptionList("Choose:\nA. Size: (1) S"), null);
assert.equal(parseOptionList("Pick: " + "x".repeat(7000) + "\n1. a\n2. b"), null, "very long posts are skipped");

// ---- Chips under Loki's post in the conversation.
const sessions = [{id: "loki", workspaceId: "w", provider: "Claude", name: "Loki", status: "connected", mode: "linked", runId: "r1"}];
const card = {id: "t", workspaceId: "w", title: "Guide", goal: "", stage: "open"};
const base = (thread, extra = {}) => ({
  workspaceId: "w", taskId: "t", threadFor: "t", thread, settings: {userName: "KJ"},
  data: {workspaces: [{id: "w", name: "ws", path: "/tmp/ws"}], sessions, tasks: [card], requests: [], inputs: [], prompts: [],
    projectStages: [{workspaceId: "w", stage: "open", label: "Open", position: 0}], participants: [{taskId: "t", sessionId: "loki"}],
    localSpaces: {channels: []}, messages: []},
  ...extra,
});
const ask = {id: "m1", seq: 1, taskId: "t", author: "You", sessionId: null, recipientId: "loki", kind: "question", body: KJ_ASK, createdAt: now - 90000};
const list = {id: "m2", seq: 2, taskId: "t", author: "Loki", sessionId: "loki", recipientId: null, kind: "note", body: LOKI_LIST, createdAt: now - 60000};
let html = threadRows(base([ask, list]), card);
assert.match(html, /<div class="oc" data-option-chips data-message="m2" data-task="t" data-agent="loki" data-agent-name="Loki" data-kind="note" aria-label="Quick reply">/);
assert.match(html, /role="radiogroup" aria-label="A Language"/);
assert.match(html, /data-act="oc-pick" data-group="A" data-n="3"><b>A3<\/b><span>both<\/span><em class="oc-rec">Suggested<\/em>/);
assert.match(html, /data-act="oc-suggested" data-code="A3 B3 C1">[\s\S]*Use A3 B3 C1/);
assert.match(html, /data-act="oc-send" disabled>[\s\S]*Send<\/button>/, "Send waits for a pick in each group");
// Picks made so far survive a repaint; Send names the code.
chipDrafts.set("m2", {A: "2", B: "1", C: "2"});
html = threadRows(base([ask, list]), card);
assert.match(html, /class="oc-chip is-on" role="radio" aria-checked="true" data-act="oc-pick" data-group="A" data-n="2"/);
assert.match(html, /data-act="oc-send">[\s\S]*Send A2 B1 C2<\/button>/);
chipDrafts.clear();
// The reply is a question addressed to Loki (a reply when Loki's post was a question).
const box = {dataset: {task: "t", agent: "loki", message: "m2", kind: "note"}};
assert.deepEqual(chipReply(box, "A3 B3 C1"), {taskId: "t", kind: "question", body: "A3 B3 C1", recipientId: "loki"});
assert.deepEqual(chipReply({dataset: {...box.dataset, kind: "question"}}, "2"), {taskId: "t", body: "2", replyTo: "m2"});
// Once the owner posted after it, or for a person's post, no chips.
const answered = {id: "m3", seq: 3, taskId: "t", author: "You", sessionId: null, recipientId: "loki", kind: "question", body: "A3 B3 C1", createdAt: now};
assert.equal(chipsFor([ask, list, answered], list), null);
assert.ok(chipsFor([ask, list, {...answered,quoteOf:"list"}], list));
assert.doesNotMatch(threadRows(base([ask, list, answered]), card), /data-option-chips/);
assert.equal(chipsFor([{...list, sessionId: null}], {...list, sessionId: null}), null);
// Agent text is escaped in chips.
const evil = {...list, id: "m9", body: 'Pick one:\n1. <img src=x onerror=alert(1)>\n2. "quoted" & more'};
html = chipsHtml(evil, parseOptionList(evil.body), "Lo<ki>");
assert.doesNotMatch(html, /<img/);
assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
assert.match(html, /data-agent-name="Lo&lt;ki&gt;"/);

// ---- The ask card (century-board ask) the way Loki should have asked.
const spec = {kind: "question", ask: true, title: "Language · Content · Where to save", detail: "", options: [], text: true, re: "m1", questions: [
  {question: "Which language?", header: "Language", multiSelect: false, options: [{label: "English", description: ""}, {label: "Thai", description: ""}, {label: "Both", description: "two files"}], recommended: "Both"},
  {question: "What should it cover?", header: "Content", multiSelect: true, options: [{label: "Quick start", description: ""}, {label: "Full guide", description: ""}, {label: "Troubleshooting", description: ""}], recommended: "Troubleshooting"},
  {question: "Where should I save it?", header: "Where to save", multiSelect: false, other: false, options: [{label: "docs/guide.md", description: ""}, {label: "Desktop", description: ""}], recommended: "docs/guide.md"},
]};
const clean = cleanSpec(spec);
assert.equal(clean.ask, true);
assert.equal(clean.re, "m1");
assert.equal(clean.questions[0].recommended, "Both");
assert.equal(clean.questions[0].other, true, "Other is allowed by default");
assert.equal(clean.questions[2].other, false);
assert.equal(cleanSpec({...spec, re: "../x", questions: [{...spec.questions[0], recommended: "Klingon"}]}).questions[0].recommended, undefined);
assert.equal(cleanSpec({...spec, re: "../x"}).re, undefined);
const tag = (prefix, value) => `${prefix} ${JSON.stringify({v: 1, ...value})}`;
const askPost = {id: "m4", seq: 4, taskId: "t", author: "Loki", sessionId: "loki", kind: "note", createdAt: now - 30000,
  body: "Loki needs your answer: " + spec.title + "\n" + tag("century-request:", {id: "a1", agent: "Loki", ...spec})};
const local = {id: "a1", sessionId: "loki", runId: "r1", taskId: "t", messageId: "m4", source: "ask", spec, status: "pending", agent: "Loki", workspaceId: "w", createdAt: now - 30000};
let s = base([ask, askPost]);
s.data.prompts = [local];
html = threadRows(s, card);
assert.match(html, /<button class="reply-quote" data-act="jump-question" data-id="m1"[\s\S]*Reply to You[\s\S]*before reply give me an option to choose/, "the card quotes KJ's message");
assert.match(html, /<form class="rq-form rq-ask" data-prompt-form data-ask="1" data-id="a1" data-task="t" data-message="m4" data-remote="">/);
assert.match(html, /<fieldset class="rq-q" data-q="0" role="radiogroup"><legend class="rq-qhead"><b class="rq-chip" translate="no">Language<\/b><span class="rq-qtext" translate="no">Which language\?<\/span><small class="rq-hint">Choose one<\/small>/);
assert.match(html, /<fieldset class="rq-q" data-q="1" role="group">[\s\S]*?Choose any/);
assert.match(html, /<input type="radio" name="q0" value="Both"><span class="rq-mark" aria-hidden="true"><\/span><span class="rq-choice-text"><span>Both<\/span><small>two files<\/small><em class="rq-rec">Recommended<\/em>/);
assert.match(html, /<input type="checkbox" name="q1" value="Troubleshooting">/);
assert.match(html, new RegExp(`<input type="radio" name="q0" value="${OTHER}">[\\s\\S]*?<span>Other</span>[\\s\\S]*?<input class="rq-other-text" name="q0-other"`));
assert.doesNotMatch(html.slice(html.indexOf('data-q="2"')), new RegExp(`name="q2" value="${OTHER}"`), "no Other where the agent turned it off");
assert.match(html, /data-act="prompt-recommended">[\s\S]*?Use recommended<\/button>/);
assert.match(html, /class="rq-send is-primary" data-act="prompt-send" disabled>[\s\S]*?Submit<\/button>/, "Submit waits for every answer");
assert.match(html, /Arrow keys move, Space picks, Enter submits\./);
assert.doesNotMatch(html, /century-request:/);
assert.doesNotMatch(html, /data-option-chips/, "a card is not parsed for chips");

// Reading the form: picks, multi-select, Other, readiness.
const form = (checked = {}, typed = {}) => ({
  querySelector: (sel) => {
    const name = /name="([^"]+)"/.exec(sel)?.[1];
    if (sel.includes(`[value="${OTHER}"]`)) return {checked: (checked[name] || []).includes(OTHER)};
    return name in typed ? {value: typed[name]} : null;
  },
  querySelectorAll: (sel) => (checked[/name="([^"]+)"/.exec(sel)?.[1]] || []).map((value) => ({value})),
});
const cs = cleanSpec(spec);
assert.equal(readAnswer(form({q0: ["Thai"], q1: ["Quick start"]}), null, cs), null, "one question unanswered");
assert.equal(readAnswer(form({q0: [OTHER], q1: ["Quick start"], q2: ["Desktop"]}), null, cs), null, "Other picked, nothing typed");
assert.deepEqual(readAnswer(form({q0: ["Thai"], q1: ["Quick start", "Troubleshooting"], q2: ["Desktop"]}), null, cs), {
  answers: {"Which language?": "Thai", "What should it cover?": "Quick start, Troubleshooting", "Where should I save it?": "Desktop"},
  selected: {"Which language?": ["Thai"], "What should it cover?": ["Quick start", "Troubleshooting"], "Where should I save it?": ["Desktop"]},
});
assert.deepEqual(readAnswer(form({q0: [OTHER], q1: ["Full guide", OTHER], q2: ["Desktop"]}, {"q0-other": " Lao ", "q1-other": "FAQ"}), null, cs), {
  answers: {"Which language?": "Lao", "What should it cover?": "Full guide, FAQ", "Where should I save it?": "Desktop"},
  selected: {"Which language?": [], "What should it cover?": ["Full guide"], "Where should I save it?": ["Desktop"]},
  other: {"Which language?": "Lao", "What should it cover?": "FAQ"},
});
// Text typed into Other without picking Other does not count (the row was not chosen).
assert.equal(readAnswer(form({q1: ["Full guide"], q2: ["Desktop"]}, {"q0-other": "Lao"}), null, cs), null);
assert.deepEqual(recommendedAnswer(cs), {
  answers: {"Which language?": "Both", "What should it cover?": "Troubleshooting", "Where should I save it?": "docs/guide.md"},
  selected: {"Which language?": ["Both"], "What should it cover?": ["Troubleshooting"], "Where should I save it?": ["docs/guide.md"]},
});
assert.equal(recommendedAnswer(cleanSpec({...spec, questions: [spec.questions[0], {...spec.questions[1], recommended: undefined}]})), null);
// Without a recommendation on every question: no Use recommended.
html = requestCard({id: "a2", agent: "Loki", taskId: "t", messageId: "m5", spec: cleanSpec({...spec, questions: [spec.questions[0], {...spec.questions[1], recommended: undefined}]}), status: "pending", source: "ask"});
assert.doesNotMatch(html, /prompt-recommended/);
// Picks made so far survive a repaint, and Submit is enabled once all are answered.
askDrafts.set("a1", {picks: {0: ["Thai"], 1: ["Quick start"], 2: ["Desktop"]}, other: {}});
html = requestCard({...local, spec: cs, status: "pending"});
assert.match(html, /<label class="rq-choice is-on"><input type="radio" name="q0" value="Thai" checked>/);
assert.match(html, /data-act="prompt-send">/);
assert.doesNotMatch(html, /data-act="prompt-send" disabled/);
askDrafts.clear();
// Claude's own AskUserQuestion keeps its one-click buttons.
html = requestCard({id: "c1", agent: "Loki", taskId: "t", messageId: "m6", status: "pending", source: "claude",
  spec: cleanSpec({kind: "question", title: "DB?", text: true, questions: [{question: "DB?", header: "DB", options: [{label: "Postgres"}, {label: "SQLite"}]}]})});
assert.match(html, /data-act="prompt-answer" data-answer="SQLite"/);
assert.doesNotMatch(html, /rq-ask/);

// Answered: the card collapses to the summary; the inbox reply to Loki is folded away.
const status = {id: "m7", seq: 7, taskId: "t", author: "Loki", sessionId: "loki", kind: "note", createdAt: now,
  body: "Answered: Language: Both · Content: Troubleshooting · Where to save: docs/guide.md · by You on Mac\n" +
    tag("century-request-status:", {id: "a1", status: "answered", label: "Language: Both · Content: Troubleshooting · Where to save: docs/guide.md", by: "You", device: "Mac", at: now})};
const inboxReply = {id: "m8", seq: 8, taskId: "t", author: "You", sessionId: null, recipientId: "loki", kind: "note", createdAt: now,
  body: "Answer to your question:\n- Language: Both\n```century-answers\n{\"id\":\"a1\",\"status\":\"answered\"}\n```"};
assert.ok(isAskReply(inboxReply) && foldedPost(inboxReply));
assert.ok(!isAskReply({...inboxReply, sessionId: "loki"}), "only the owner's side is folded");
s = base([ask, askPost, status, inboxReply]);
s.data.prompts = [{...local, status: "answered", answerLabel: "Language: Both · Content: Troubleshooting · Where to save: docs/guide.md", answeredBy: "You", answeredDevice: "Mac", answeredAt: now}];
html = threadRows(s, card);
assert.match(html, /data-request="a1" data-state="answered"/);
assert.match(html, /data-outcome="answered">[\s\S]*Answered: Language: Both · Content: Troubleshooting · Where to save: docs\/guide.md · by You on Mac/);
assert.doesNotMatch(html, /rq-choice/);
assert.doesNotMatch(html, /data-message="m8"/, "the inbox reply is folded into the card");
assert.doesNotMatch(html, /century-answers/);

// KJ's real use: "by You on KJCTs-MacBook-Air.local". This device reads "This Mac"; another
// device its name without ".local".
s.data.thisDevice = "KJCTs-MacBook-Air.local";
s.data.thisPlatform = "darwin";
s.data.prompts = [{...s.data.prompts[0], answeredDevice: "KJCTs-MacBook-Air.local"}];
html = threadRows(s, card);
assert.match(html, /· by You on This Mac/);
assert.doesNotMatch(html, /KJCTs-MacBook-Air/);
assert.equal(deviceWords({data: {thisDevice: "EH"}, spaceDetail: {devices: [{deviceName: "EH", isThisDevice: true, platform: "win32"}]}}, "EH"), "This PC");
assert.equal(deviceWords({data: {thisDevice: "EH"}}, "KJCTs-MacBook-Air.local"), "KJCTs-MacBook-Air");
assert.equal(deviceWords({data: {thisDevice: "KJCTs-MacBook-Air.local"}, spaceDetail: {devices: [{deviceName: "KJCTs-MacBook-Air", isThisDevice: true, platform: "darwin"}]}}, "kjcts-macbook-air.local"), "This Mac");
assert.equal(deviceWords({data: {}}, "SAM"), "SAM");

// After answering, the agent's "Needs you · answer" clears at once (before the next sync).
{
  const data = {prompts: [{...local, remote: true}], sessions: [{id: "loki", workspaceId: "w", name: "Loki", runId: "r1"}],
    workspaces: [{id: "w", name: "W"}], tasks: [card], requests: [], inputs: []};
  assert.equal(openRequests(data).length, 1);
  assert.ok(waitingAgents(data).has("loki"));
  assert.ok(sessionAttention(attentionItems(data).owner).has("loki"), "the chip says Needs you · answer");
  answeredHere.add("a1");
  assert.equal(openRequests(data).length, 0);
  assert.ok(!waitingAgents(data).has("loki"));
  assert.ok(!sessionAttention(attentionItems(data).owner).has("loki"), "cleared on submit");
  answeredHere.delete("a1");
}

// Escaping: everything an agent wrote.
const nasty = cleanSpec({...spec, questions: [{question: "<b>Q</b>?", header: "<i>H</i>", options: [{label: '"><script>x</script>', description: "<u>d</u>"}, {label: "ok"}], recommended: '"><script>x</script>'}]});
html = requestCard({id: "e1", agent: "<Loki>", taskId: "t", messageId: "m9", spec: nasty, status: "pending", source: "ask"});
assert.doesNotMatch(html, /<script>|<b>Q|<i>H|<u>d/);
assert.match(html, /value="&quot;&gt;&lt;script&gt;x&lt;\/script&gt;"/);

// Files an agent names by path (KJ's real use: Loki posted only a path): file cards with Open
// and Show in Finder once the device found them; none for people, none until found.
const done = {id: "m10", seq: 10, taskId: "t", author: "Loki", sessionId: "loki", kind: "result", createdAt: now,
  body: "Files in emblem-ws/share-resources/tennis-brothers/: story.pdf, notes.md. Full path: /Users/kj/emblem-ws/share-resources/tennis-brothers/story.pdf"};
assert.ok(namesFiles(done));
assert.ok(!namesFiles({...done, sessionId: null}), "a person's post is not looked up");
assert.ok(!namesFiles({...done, body: "All green, nothing to share."}));
assert.equal(locatedFilesHtml(done), "", "nothing until the lookup answers");
located.set("m10", [{path: "/Users/kj/emblem-ws/share-resources/tennis-brothers/story.pdf", name: "story.pdf", size: 482133},
  {path: "/Users/kj/emblem-ws/share-resources/tennis-brothers/<b>.md", name: "<b>.md", size: 10}]);
html = threadRows(base([done]), card);
assert.match(html, /<div class="ci-atts lf" role="group" aria-label="Files this post names, on this device"><small class="lf-label">On this device<\/small>/);
assert.match(html, /<strong title="\/Users\/kj\/emblem-ws\/share-resources\/tennis-brothers\/story.pdf">story.pdf<\/strong><small>PDF document · 471 KB<\/small>/);
assert.match(html, /data-act="panel-located" data-task="t" data-id="m10"[^>]*data-name="&lt;b&gt;.md"/);
assert.match(html, /data-act="lf-open" data-task="t" data-message="m10" data-path="\/Users\/kj\/emblem-ws\/share-resources\/tennis-brothers\/story.pdf" title="Open in default app" aria-label="Open in default app: story.pdf">/);
assert.match(html, /data-act="lf-reveal"[^>]*title="Show in (Finder|Explorer|folder)"/);
assert.match(html, /&lt;b&gt;.md/);
assert.doesNotMatch(html, /<b>\.md/);
// A file already attached to the post is not listed twice.
assert.doesNotMatch(locatedFilesHtml({...done, attachments: [{id: "a", name: "story.pdf"}]}), /story\.pdf<\/strong>/);
located.set("m10", []);
assert.equal(locatedFilesHtml(done), "");

// Thai.
setChatLang({settings: {language: "th"}});
s = base([ask, askPost]);
s.data.prompts = [local];
html = threadRows(s, card);
assert.match(html, /Loki รอคำตอบจากคุณ/);
assert.match(html, /<em class="rq-rec">แนะนำ<\/em>/);
assert.match(html, /<span>อื่น ๆ<\/span>/);
assert.match(html, /placeholder="พิมพ์คำตอบของคุณ"/);
assert.match(html, /เลือกหนึ่งข้อ[\s\S]*เลือกได้หลายข้อ/);
assert.match(html, /ใช้ตัวเลือกที่แนะนำ<\/button>/);
assert.match(html, /ส่งคำตอบ<\/button>/);
html = threadRows(base([ask, list]), card);
assert.match(html, /aria-label="ตอบด่วน"/);
assert.match(html, /<em class="oc-rec">แนะนำ<\/em>/);
assert.match(html, /ใช้ A3 B3 C1/);
setChatLang({settings: {language: "en"}});

// ---- A long question (KJ, 2026-12-27): the backend clips text to its limit and adds "…". The
// card must send the answer back under exactly that text, or the answer is refused.
{
  setChatLang({settings: {language: "en"}});
  const long = "ก".repeat(1000) + "…", label = "😀".repeat(300) + "…";
  const spec = cleanSpec({kind: "question", ask: true, title: "ก".repeat(300) + "…", questions: [
    {question: long, header: "Start", options: [{label}, {label: "Desk"}], recommended: label}]});
  const formWith = (picks, other = "") => ({
    querySelector: (sel) => sel.includes("-other") ? {value: other} : sel.includes(OTHER) ? {checked: picks.includes(OTHER)} : null,
    querySelectorAll: () => picks.map((value) => ({value})),
  });
  assert.deepEqual(readAnswer(formWith([OTHER], "my own"), null, spec).other, {[long]: "my own"}, "Other keeps the question's exact text");
  assert.deepEqual(readAnswer(formWith([label]), null, spec).selected, {[long]: [label]}, "a long option keeps its exact label");
  assert.deepEqual(recommendedAnswer(spec).selected, {[long]: [label]});
  const card = (title, questions) => requestCard({id: "long", agent: "Q", source: "ask", status: "pending", spec: cleanSpec({kind: "question", ask: true, title, questions})});
  const one = [{question: long, header: "Start", options: [{label: "Sun"}, {label: "Desk"}]}];
  assert.doesNotMatch(card("ก".repeat(300) + "…", one), /rq-title/, "one question is not also shown as the title");
  assert.match(card("Before I start", one), /<p class="rq-title">Before I start<\/p>/, "the agent's own title stays");
}
console.log("agent ask ok");
