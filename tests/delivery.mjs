import assert from "node:assert/strict";
import { threadRows, isInApp, isNative } from "../ui/views.js";

const sessions = [
  {id: "codex", workspaceId: "w", provider: "Codex", name: "Cody", mode: "managed", status: "ready", locator: ""},
  {id: "claude", workspaceId: "w", provider: "Claude", name: "Cave", mode: "linked", status: "connected", runner: "in_app", locator: "Claude · in Century · D:/shop"},
  {id: "native", workspaceId: "w", provider: "Grok", name: "Gro", mode: "linked", status: "connected", runner: "native", locator: "Grok terminal · D:/shop"},
  {id: "agy", workspaceId: "w", provider: "Agy", name: "Mate", mode: "linked", status: "unknown", runner: "external", locator: "Agy · in Century folder · D:/shop"},
];
const task = {id: "t", workspaceId: "w", title: "Intro", stage: "open"};
const participants = sessions.map(s => ({taskId: "t", sessionId: s.id}));
const state = (thread, terminalTasks = ["session:claude"]) => ({threadFor: "t", thread, settings: {},
  data: {sessions, tasks: [task], participants, terminalTasks, workspaces: [{id: "w", name: "W"}], messages: [], requests: []}});
const post = (id, kind, extra = {}) => ({id, taskId: "t", author: "You", kind, body: "Hi", createdAt: Date.now(), ...extra});

assert.equal(isInApp(sessions[1]), true);
assert.equal(isInApp(sessions[2]), false);
assert.equal(isInApp(sessions[3]), false, "External runner with 'in Century' text must not be treated as in-app");
assert.equal(isNative(sessions[2]), true);
assert.equal(isNative(sessions[3]), false);
assert.equal(isInApp({locator: "Claude · in Century · D:/legacy"}), true, "Legacy rows without runner still resolve");

// A note to everyone: Codex only gets it in its inbox; the in-app agent is on call;
// a tracked session is not run by Century.
let html = threadRows(state([post("1", "note")]), task);
assert.match(html, /<strong>Cody<\/strong> inbox only \(note\)/);
assert.match(html, /Sent to <strong>Cave<\/strong> · Ready/, "blind user 3 #6: the same words on every device");
assert.match(html, /<strong>Gro<\/strong> own terminal/);
assert.match(html, /<strong>Mate<\/strong> tracked · not run by Century/);

// A question wakes the managed session; an in-app terminal that is not running says so.
html = threadRows(state([post("1", "question")], []), task);
assert.match(html, /Sent to <strong>Cody<\/strong> · Ready/);
// A remote agent reads the same as on its own device (no "shared with PC · macOS").
{
  const remote = {id: "win", workspaceId: "w", provider: "Codex", name: "WinCodex", mode: "linked", status: "ready", roomPeer: {device: "PC", platform: "win32", lastSeen: Date.now()}};
  const st = state([post("1", "question", {recipientId: "win"})]);
  st.data.sessions = [...sessions, remote];
  const out = threadRows(st, task);
  assert.match(out, /Sent to <strong>WinCodex<\/strong> · Ready/);
  assert.doesNotMatch(out, /shared with/);
}
assert.match(html, /<strong>Cave<\/strong> terminal not running/);

// Only the latest owner post carries the line, and agent posts never do.
html = threadRows(state([post("1", "question"), post("2", "note"), {...post("3", "note"), sessionId: "codex", author: "Cody"}]), task);
assert.equal((html.match(/class="delivery-line"/g) || []).length, 1);
assert.ok(html.indexOf('data-message="2"') < html.indexOf('class="delivery-line"'));
// KJ's real use: "@Loki …" said "Sent to Wings · Running · Sent to Loki …". A post that
// @mentions agents lists only them; @Everyone or no mention lists everyone on the card.
{
  const line = (body) => {
    const out = threadRows(state([post("1", "question", {body})]), task);
    return out.slice(out.indexOf('class="delivery-line"'));
  };
  let only = line("@Cody ช่วยเขียน README ก่อนเริ่มขอตัวเลือก");
  assert.match(only, /Sent to <strong>Cody<\/strong>/);
  assert.doesNotMatch(only, /Cave|Gro|Mate/);
  only = line("@Cody and @Gro, compare notes");
  assert.match(only, /Cody/);
  assert.match(only, /Gro/);
  assert.doesNotMatch(only, /Cave|Mate/);
  const all = line("@Everyone status? @Cody too");
  for (const name of ["Cody", "Cave", "Gro", "Mate"]) assert.match(all, new RegExp(name));
  assert.match(line("`@Cody` is a name"), /Cave/, "a mention in code addresses everyone");
}
// What became of the post: seen once the agent's wait went past it, answered once it replied.
{
  const line = (thread, readSeq) => {
    const st = state(thread);
    st.data.sessions = sessions.map(s => (s.id === "claude" ? {...s, readSeq} : s));
    const out = threadRows(st, task), from = out.indexOf('class="delivery-line"');
    return out.slice(from, out.indexOf("</div>", from));
  };
  const ask = post("1", "question", {seq: 5, body: "@Cave status?"}), cave = {sessionId: "claude", author: "Cave"};
  assert.match(line([ask], 4), /Sent to <strong>Cave<\/strong>/, "not read yet");
  assert.match(line([ask], 5), /<strong>Cave<\/strong> saw it · Ready/);
  assert.match(line([ask, {...post("2", "reply", {seq: 6, replyTo: "1"}), ...cave}], 5), /<strong>Cave<\/strong> answered/);
  assert.match(line([ask, {...post("2", "note", {seq: 6}), ...cave}], 4), /answered/, "a post without a reply link is an answer too");
  assert.doesNotMatch(line([post("0", "question", {seq: 3, sessionId: "codex"}), ask, {...post("2", "reply", {seq: 6, replyTo: "0"}), ...cave}], 4), /answered/, "it answered somebody else");
  assert.doesNotMatch(line([{...post("0", "note", {seq: 3}), ...cave}, ask], 4), /answered/, "an older post is no answer");
  assert.doesNotMatch(line([post("0", "question", {seq: 3, sessionId: "codex"}), ask, {...post("2", "note", {seq: 6, quoteOf: "0"}), ...cave}], 4), /answered/, "it quoted somebody else's post");
  assert.doesNotMatch(line([ask, {...post("2", "note", {seq: 6}), ...cave, turnMarker: true}], 4), /answered/, "a hidden system post is no answer");
}
console.log("delivery ok");
