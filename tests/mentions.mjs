import assert from "node:assert/strict";
import { threadRows, mentionedSessions } from "../ui/views.js";
import { composerMatches, composerInsertion, composerToken } from "../ui/composer-shortcuts.js";
import { sessionSignal } from "../ui/visuals.js";

// Blind test #3/#5: a Windows device says Windows, and a remote agent's status is the same words
// as on its own device (Running / Ready / Needs you / Offline why), then where it runs.
for (const [platform, device, os] of [["darwin", "Studio Mac", "macOS"], ["win32", "Build PC", "Windows"]]) {
  const member = {status:"ready", roomPeer:{device, platform, lastSeen:Date.now()}};
  assert.equal(sessionSignal(member).label, "Ready · " + device + " · " + os);
  assert.equal(sessionSignal({...member, status:"unknown"}).label, "Offline · not running · " + device + " · " + os);
  member.roomPeer.lastSeen = 0;
  assert.equal(sessionSignal(member).label, "Offline · device offline · " + device + " · " + os);
}

const sessions = [
  {id: "a", workspaceId: "w", provider: "Claude", name: "Claude · Backend", status: "ready", mode: "linked"},
  {id: "b", workspaceId: "w", provider: "Codex", name: "Codex", status: "ready", mode: "managed"},
  {id: "z", workspaceId: "other", provider: "Grok", name: "Grok", status: "ready", mode: "linked"},
];
const task = {id: "t", workspaceId: "w", title: "Chat", stage: "open"};
const at = Date.UTC(2026, 10, 24, 9, 0);
const post = (id, sessionId, body, extra = {}) =>
  ({id, taskId: "t", author: sessions.find(x => x.id === sessionId)?.name || "You", sessionId, kind: "note", body, createdAt: at, ...extra});
const state = (thread) => ({threadFor: "t", thread, settings: {userName: "Sam"},
  data: {sessions, tasks: [task], participants: [], workspaces: [{id: "w", name: "W"}], messages: [], requests: []}});

// Session mentions become chips that open the session; longest name wins.
let html = threadRows(state([post("1", null, "Hey @Claude · Backend and @Codex, please look.")]), task);
assert.match(html, /<button type="button" class="mention" data-act="session" data-id="a"[^>]*>@Claude · Backend<\/button>/);
assert.match(html, /data-id="b"[^>]*>@Codex<\/button>/);
// Sessions from another workspace and e-mail addresses stay plain text.
html = threadRows(state([post("1", null, "Ask @Grok or mail ops@Codex.dev")]), task);
assert.doesNotMatch(html, /class="mention"/);
// Code keeps its literal text.
html = threadRows(state([post("1", null, "Run `@Codex test`")]), task);
assert.doesNotMatch(html, /class="mention"/);
// An agent mentioning you (by "You" or the profile name) marks the row.
html = threadRows(state([post("1", "a", "@Sam can you approve?")]), task);
assert.match(html, /data-mentions-me="true"/);
assert.match(html, /<span class="mention is-me">@Sam<\/span>/);
html = threadRows(state([post("1", null, "@You note to self")]), task);
assert.doesNotMatch(html, /data-mentions-me/, "Your own posts are not highlighted for you.");

// The @ picker lists people first, then files, and inserts @Name.
const people = [{key: "person:a", id: "a", name: "Claude · Backend", label: "Claude · Backend", detail: "Claude", kind: "person"}];
const files = {files: [{key: "src/cl.rs", name: "cl.rs", label: "src/cl.rs", path: "src/cl.rs", kind: "file"}], skills: []};
const token = composerToken("Hi @cl", 6);
const found = composerMatches(token, files, "t", null, people);
assert.deepEqual(found.items.map(x => x.kind), ["person", "file"]);
const insert = composerInsertion("Hi @cl", token, people[0]);
assert.equal(insert.text, "@Claude · Backend ");
assert.equal(insert.caret, 3 + insert.text.length);

// Prefix collision regression: "@Claude 2" must match only "Claude 2", never "Claude".
const prefixTeam = [
  {id: "c1", name: "Claude"},
  {id: "c2", name: "Claude 2"},
  {id: "cx", name: "Codex"},
];
assert.deepEqual(mentionedSessions("Hey @Claude 2 please review", prefixTeam).map(x => x.id), ["c2"]);
assert.deepEqual(mentionedSessions("Hey @Claude and @Claude 2", prefixTeam).map(x => x.id), ["c1", "c2"]);
assert.deepEqual(mentionedSessions("Mail ops@Claude.dev or run `@Claude test`", prefixTeam).map(x => x.id), []);
assert.deepEqual(mentionedSessions("```\n@Codex inside fence\n```", prefixTeam).map(x => x.id), []);
console.log("mentions ok");
