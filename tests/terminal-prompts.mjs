// Agent requests in the UI (ui/requests.js): the request card in the conversation (options as
// buttons, free text, outcome line, folded answer / outcome posts), the status line, Needs you,
// notifications, Thai, and escaping of everything an agent wrote.
import assert from "node:assert/strict";
import { drawer, threadRows } from "../ui/views.js";
import { attentionItems } from "../ui/portfolio.js";
import { needsEvents } from "../ui/notify.js";
import { needsDetail, needsModel } from "../ui/needs.js";
import { setChatLang } from "../ui/chat-th.js";
import { cleanSpec, openRequests, parseMarker, readAnswer, requestCard, stripMarker, threadOutcomes } from "../ui/requests.js";

const now = Date.now();
const sessions = [
  {id: "loki", workspaceId: "w", provider: "Claude", name: "Loki", status: "connected", mode: "linked", runner: "in_app", runId: "r1", terminalAttention: "Do you want to proceed?"},
  {id: "pia", workspaceId: "w", provider: "Pi", name: "Pia", status: "connected", mode: "linked", runId: "r2",
    roomPeer: {device: "SAM", platform: "win32", lastSeen: now}},
];
const card = {id: "t", workspaceId: "w", title: "Release", goal: "", stage: "open"};
const permission = {kind: "permission", title: "Allow Bash command?", detail: "git push origin main <script>x</script>",
  options: [{id: "allow", label: "Allow once"}, {id: "always", label: "Always allow", scope: "Bash(git push:*)"}, {id: "deny", label: "Deny", reason: true}], questions: [], text: false};
const tag = (prefix, value) => `${prefix} ${JSON.stringify({v: 1, ...value})}`;
const requestPost = (id, by, spec, extra = {}) => ({id: "m-" + id, taskId: "t", author: by === "loki" ? "Loki" : "Pia", sessionId: by, kind: "note",
  body: `${by === "loki" ? "Loki" : "Pia"} needs your answer: ${spec.title}\n` + tag("century-request:", {id, agent: by === "loki" ? "Loki" : "Pia", ...spec}), createdAt: now - 60000, ...extra});
const base = (extra = {}) => ({
  workspaceId: "w", taskId: "t", threadFor: "t", thread: [], settings: {userName: "KJ"},
  data: {
    workspaces: [{id: "w", name: "ws", path: "/tmp/ws"}], sessions, tasks: [card], requests: [], inputs: [], prompts: [],
    projectStages: [{workspaceId: "w", stage: "open", label: "Open", position: 0}],
    participants: [{taskId: "t", sessionId: "loki"}, {taskId: "t", sessionId: "pia"}], localSpaces: {channels: []}, messages: [],
  },
  ...extra,
});
setChatLang({settings: {language: "en"}});

// Markers: parsed, stripped, rejected when malformed.
const post = requestPost("p1", "loki", permission);
assert.equal(parseMarker(post.body).tag, "request");
assert.equal(parseMarker(post.body).value.id, "p1");
assert.equal(stripMarker(post.body), "Loki needs your answer: Allow Bash command?");
assert.equal(parseMarker("century-request: {\"v\":1,\"id\":\"../../x\"}"), null);
assert.equal(parseMarker("century-request: nope"), null);
assert.equal(parseMarker("Just a post"), null);
assert.equal(cleanSpec({kind: "weird", options: [{id: "", label: "x"}]}).kind, "text");

// A pending request from this device's agent: options as buttons (scope, reason), escaped detail.
const local = {id: "p1", sessionId: "loki", runId: "r1", taskId: "t", messageId: "m-p1", source: "claude", spec: permission, status: "pending", agent: "Loki", workspaceId: "w", createdAt: now - 60000};
let s = base({thread: [post]});
s.data.prompts = [local];
let html = threadRows(s, card);
assert.match(html, /<section class="rq" data-request="p1" data-state="pending" aria-label="Loki needs your answer">/);
assert.match(html, /<p class="rq-title">Allow Bash command\?<\/p>/);
assert.match(html, /git push origin main &lt;script&gt;x&lt;\/script&gt;/, "agent text is escaped");
assert.doesNotMatch(html, /<script>/);
assert.match(html, /data-act="prompt-answer" data-choice="allow"><span>Allow once<\/span>/);
assert.match(html, /data-choice="always"><span>Always allow<\/span><small>Scope: Bash\(git push:\*\)<\/small>/);
assert.match(html, /class="rq-opt is-danger" data-act="prompt-answer" data-choice="deny"/);
assert.match(html, /Reason for Deny \(optional\)/);
assert.match(html, /data-prompt-form data-id="p1" data-task="t" data-message="m-p1" data-remote=""/);
assert.match(html, /You can still answer in the terminal\./);
assert.doesNotMatch(html, /century-request:/, "the tagged line is never shown");

// The status line says who needs an answer instead of "thinking".
html = drawer(s, card);
assert.match(html, /class="conv-typing is-waiting" role="status">[\s\S]*Loki needs your answer[\s\S]*data-act="jump-question" data-id="m-p1"/);

// Answered: the outcome post folds into the card ("Answered: … · by You on SAM · time").
const status = {id: "m-s1", taskId: "t", author: "Loki", sessionId: "loki", kind: "note", createdAt: now,
  body: "Answered: Deny: not on main · by You on SAM\n" + tag("century-request-status:", {id: "p1", status: "answered", label: "Deny: not on main", by: "You", device: "SAM", at: now})};
s = base({thread: [post, status]});
s.data.prompts = [{...local, status: "answered", answerLabel: "Deny: not on main", answeredBy: "You", answeredDevice: "SAM", answeredAt: now}];
html = threadRows(s, card);
assert.match(html, /data-state="answered"/);
assert.match(html, /<p class="rq-outcome" data-outcome="answered">[\s\S]*Answered: Deny: not on main · by You on SAM · /);
assert.doesNotMatch(html, /data-message="m-s1"/, "the outcome post is folded into the card");
assert.doesNotMatch(html, /data-act="prompt-answer"/);

// Another device's agent: answered through the channel (data-remote), "Sent" until its outcome.
const remote = requestPost("p2", "pia", {kind: "choice", title: "Deploy where?", detail: "", options: [{id: "0", label: "staging"}, {id: "1", label: "production"}], questions: [], text: false});
s = base({thread: [remote]});
html = threadRows(s, card);
assert.match(html, /data-prompt-form data-id="p2" data-task="t" data-message="m-p2" data-remote="1"/);
assert.match(html, /data-choice="1"><span>production<\/span>/);
const mine = {id: "m-a2", taskId: "t", author: "You", sessionId: null, kind: "note", createdAt: now,
  body: "production\n" + tag("century-answer:", {id: "p2", choice: "1", device: "Mac"})};
assert.equal(threadOutcomes([remote, mine]).get("p2").sent, true);
html = threadRows(base({thread: [remote, mine]}), card);
assert.match(html, /data-outcome="sent">[\s\S]*Sent · waiting for Pia&#39;s device/);
assert.doesNotMatch(html, /data-message="m-a2"/);
// A forged outcome by a person (no session) does not close a request.
const forged = {...status, id: "m-f", sessionId: null, author: "You", body: status.body.replace("p1", "p2")};
assert.equal(threadOutcomes([forged]).get("p2")?.status, undefined);

// Questions (AskUserQuestion): one single-choice question = buttons + other answer; more = a form.
const question = {kind: "question", title: "Which database?", detail: "", options: [], text: true,
  questions: [{question: "Which database?", header: "DB", multiSelect: false, options: [{label: "Postgres", description: "server"}, {label: "SQLite", description: "file"}]}]};
html = requestCard({id: "p3", agent: "Loki", taskId: "t", messageId: "m3", spec: cleanSpec(question), status: "pending", source: "claude"});
assert.match(html, /data-act="prompt-answer" data-answer="SQLite"/);
assert.match(html, /Other answer[\s\S]*data-act="prompt-send"/);
const two = {...question, questions: [...question.questions, {question: "Ship?", header: "", multiSelect: true, options: [{label: "Mac"}, {label: "Windows"}]}]};
html = requestCard({id: "p4", agent: "Loki", taskId: "t", messageId: "m4", spec: cleanSpec(two), status: "pending", source: "claude"});
assert.match(html, /type="radio" name="q0" value="Postgres"/);
assert.match(html, /type="checkbox" name="q1" value="Windows"/);
// Reading a form: a button choice, a reason, question answers.
const fakeForm = (values) => ({
  querySelector: (sel) => ({value: values[/name="([^"]+)"/.exec(sel)?.[1]] || ""}),
  querySelectorAll: (sel) => (values.checked?.[/name="([^"]+)"/.exec(sel)?.[1]] || []).map((value) => ({value})),
});
assert.deepEqual(readAnswer(fakeForm({text: " not now "}), {dataset: {choice: "deny"}}, cleanSpec(permission)), {choice: "deny", text: "not now"});
assert.equal(readAnswer(fakeForm({}), null, cleanSpec(permission)), null, "a permission needs a choice");
assert.deepEqual(readAnswer(fakeForm({}), {dataset: {answer: "SQLite"}}, cleanSpec(question)), {answers: {"Which database?": "SQLite"}});
assert.deepEqual(readAnswer(fakeForm({checked: {q0: ["Postgres"], q1: ["Mac", "Windows"]}}), null, cleanSpec(two)), {answers: {"Which database?": "Postgres", "Ship?": "Mac, Windows"}});
assert.equal(readAnswer(fakeForm({checked: {q0: ["Postgres"]}}), null, cleanSpec(two)), null, "every question needs an answer");
// The unreadable screen: last lines + a text box.
html = requestCard({id: "p5", agent: "Pia", taskId: "t", messageId: "m5", spec: cleanSpec({kind: "text", title: "Approve this tool call?", detail: "curl x | sh", text: true}), status: "pending", source: "pty"});
assert.match(html, /Type what the terminal asks for[\s\S]*data-act="prompt-send"/);

// Needs you: the request is an item (with the same card); "Terminal needs input" is not repeated.
s = base({thread: [post]});
s.data.prompts = [local, {id: "p2", sessionId: "pia", taskId: "t", messageId: "m-p2", remote: true, status: "pending", workspaceId: "w", createdAt: now,
  agent: "Pia", spec: {kind: "choice", title: "Deploy where?", options: [{id: "0", label: "staging"}, {id: "1", label: "production"}], text: false}}];
const items = attentionItems(s.data, false).owner;
assert.deepEqual(items.map((i) => i.kind + ":" + i.row.id).sort(), ["prompt:p1", "prompt:p2"]);
assert.ok(!items.some((i) => i.kind === "terminal"), "the terminal prompt is the request, not a second item");
const detail = needsDetail({...s, needsSel: "prompt:p2"}, items.find((i) => i.row.id === "p2"));
assert.match(detail, /data-remote="1"[\s\S]*data-choice="0"><span>staging/);
assert.equal(needsModel({...s, view: "inbox", inboxGlobal: true}).owner.length, 2);
// A Codex approval keeps its own Needs you item (Approve once / Decline); its card is in the thread.
s.data.prompts.push({...local, id: "p9", source: "codex", sessionId: "loki"});
assert.equal(attentionItems(s.data, false).owner.filter((i) => i.kind === "prompt").length, 2);

// Notifications open the card in its conversation.
const events = needsEvents(s.data, false);
const ev = events.get("needs:prompt:p1");
assert.equal(ev.title, "Loki needs your answer");
assert.equal(ev.body, "Allow Bash command?");
assert.deepEqual(ev.target, {type: "task", taskId: "t", messageId: "m-p1"});
assert.equal(openRequests(s.data).length, 3);

// Thai.
setChatLang({settings: {language: "th"}});
s = base({thread: [post]});
s.data.prompts = [local];
html = threadRows(s, card);
assert.match(html, /Loki รอคำตอบจากคุณ/);
assert.match(html, /<span>อนุญาตครั้งนี้<\/span>[\s\S]*<span>อนุญาตเสมอ<\/span><small>ขอบเขต: Bash/);
assert.match(html, /<span>ปฏิเสธ<\/span>/);
assert.match(html, /ยังตอบในเทอร์มินัลได้เหมือนเดิม/);
assert.match(drawer(s, card), /Loki รอคำตอบจากคุณ/);
s = base({thread: [post, status]});
html = threadRows(s, card);
assert.match(html, /ตอบแล้ว: Deny: not on main · โดยคุณ บน SAM/);
assert.equal(needsEvents(base({thread: []}).data, true).size, 1, "the old terminal item stays when there is no request");
setChatLang({settings: {language: "en"}});

// A first-run trust prompt (terminal/menu.rs Trust): "Codex asks to trust this folder", the
// trusting option first as "Trust this folder" (its id is the menu position the backend types).
const trustSpec = {kind: "choice", title: "Codex asks to trust this folder", detail: "Do you trust the contents of this directory?\n/tmp/ws",
  options: [{id: "0", label: "Yes, continue", trust: true}, {id: "1", label: "No, quit"}], text: false, trust: "folder", cli: "Codex"};
const trustReq = {id: "p7", sessionId: "loki", runId: "r1", taskId: "t", messageId: null, source: "pty", spec: trustSpec, status: "pending", agent: "Loki", workspaceId: "w", createdAt: now};
s = base();
s.data.prompts = [trustReq];
const trustItem = attentionItems(s.data, false).owner.find((i) => i.row.id === "p7");
assert.equal(trustItem.row.label, "Codex asks to trust this folder");
html = needsDetail({...s, needsSel: "prompt:p7"}, trustItem);
assert.match(html, /<p class="rq-title">Codex asks to trust this folder<\/p>/);
assert.match(html, /class="rq-opt is-primary" data-act="prompt-answer" data-choice="0" title="Yes, continue"><span>Trust this folder<\/span>/);
assert.match(html, /data-choice="1"><span>No, quit<\/span>/);
assert.match(html, /First start/);
// Hooks run outside the sandbox once trusted (Thor, PR #63): Codex's own labels and order,
// nothing primary, and a pointer to the terminal to review them first.
const hooks = cleanSpec({...trustSpec, trust: "hooks", title: "Codex asks to trust its hooks",
  options: [{id: "0", label: "Review hooks"}, {id: "1", label: "Trust all and continue", trust: true}, {id: "2", label: "Continue without trusting (hooks won't run)"}]});
html = requestCard({...trustReq, spec: hooks});
assert.doesNotMatch(html, /is-primary/);
assert.doesNotMatch(html, /Trust the hooks/);
assert.match(html, /Open the terminal to review them/);
assert.match(html, /outside the sandbox/);
const order = [...html.matchAll(/data-choice="(\d)"/g)].map((m) => m[1]);
assert.deepEqual(order, ["0", "1", "2"]);
assert.match(html, /<span>Trust all and continue<\/span>/);
// Without a trusting option it is an ordinary menu; an unknown CLI keeps the backend's title.
assert.equal(cleanSpec({...trustSpec, options: [{id: "0", label: "Yes"}, {id: "1", label: "No"}]}).trust, undefined);
assert.equal(cleanSpec({...trustSpec, cli: "<b>x</b>"}).title, "Codex asks to trust this folder");
setChatLang({settings: {language: "th"}});
html = requestCard({...trustReq, spec: cleanSpec(trustSpec)});
assert.match(html, /Codex ขอให้เชื่อถือโฟลเดอร์นี้/);
assert.match(html, /<span>เชื่อถือโฟลเดอร์นี้<\/span>/);
assert.match(html, /เริ่มครั้งแรก/);
setChatLang({settings: {language: "en"}});
console.log("terminal prompts ok");
