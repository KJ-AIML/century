// Security: HTML injection in the UI renderers. Every renderer that shows relay, other-device,
// agent or provider data is fed hostile strings in every string field (and in the numeric fields
// a relay could send as strings), then its markup is tokenised the way a browser would and checked:
// no injected elements (<img src=x>, <script>, <svg onload>), no event-handler attributes, no
// attribute breakout (a planted data-pwn attribute), no javascript: URLs, no url() in style, and
// no "${" left over from a template literal written in plain quotes.
// Plain Node, no DOM: `node tests/security-render.mjs`.
import assert from "node:assert/strict";

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };

const { markdown, inlineMarkdown, readingPanel } = await import("../ui/reader.js");
const { highlight, resultsHtml, paletteItems, paletteDialog } = await import("../ui/search-palette.js");
const { needsEvents, detectEvents, assignedEvents, conflictEvents, coalesce } = await import("../ui/notify.js");
const { notificationsPanel } = await import("../ui/notify-prefs.js");
const { unreadRow, railMark, newDivider } = await import("../ui/unread.js");
const { membersDrawer, memberRemoveDialog } = await import("../ui/members.js");
const { channelDialog, pinnedBar, messageTools, linkifyMessageLinks } = await import("../ui/channels.js");
const { threadRows, drawer, logRows, sessionsPage, sessionBoardRows, taskEvidence, workflowOutline, rail } = await import("../ui/views.js");
const { spaceResources, spaceIssues, issueDialog, resolveDialog } = await import("../ui/space-work.js");
const { welcomePage, spaceSetup } = await import("../ui/first-run.js");
const { spaceBoard, collaborationBoard } = await import("../ui/board.js");
const { home } = await import("../ui/home.js");
const { agentWorkDialog, cardIssueChips, issueWork } = await import("../ui/agent-work.js");
const { renderServerRail, renderSpaceSidebar, renderSpaceStage, renderSpaceDialog } = await import("../ui/spaces.js");
const { needsView, needsDetail, needsModel } = await import("../ui/needs.js");
const { dialogContent, searchRows } = await import("../ui/dialogs.js");
const { projects } = await import("../ui/portfolio.js");
const { sidebarFooter } = await import("../ui/sidebar.js");

// ---------------------------------------------------------------- the checker

const PAYLOADS = [
  `"><img src=x onerror=alert(1)>`,
  `' onmouseover='x`,
  `" data-pwn="1`,
  `' data-pwn='1`,
  `</textarea><script>alert(1)</script>`,
  `</title></style><svg/onload=alert(1)>`,
  `javascript:alert(1)//`,
  `{{x}} #{x} <b>bold</b> &amp; &lt;`,
  `ทดสอบ \u202Egnp.exe\u202C \u0000 null`,
  "A".repeat(5000) + `"><img src=x onerror=alert(1)>`,
];

const ENTITIES = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", colon: ":", tab: "\t", newline: "\n", nbsp: " " };
const decode = (v) => v.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (all, e) => {
  if (e[0] === "#") return String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return ENTITIES[e.toLowerCase()] ?? all;
});
const URL_ATTRS = new Set(["href", "src", "action", "formaction", "xlink:href", "poster", "srcset", "data", "background"]);
const BAD_TAGS = new Set(["script", "iframe", "object", "embed", "frame", "frameset", "base", "meta", "link", "style", "applet", "math", "portal"]);
const RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp", "noscript"]);

/** Tokenises markup like the HTML parser (tags, attributes, raw-text elements) and lists what is unsafe. */
export function problems(html) {
  const out = [];
  if (typeof html !== "string") return ["renderer returned " + typeof html];
  if (html.includes("${")) out.push('a literal "${" (template literal in plain quotes)');
  let i = 0;
  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) break;
    if (html.startsWith("<!--", lt)) { const e = html.indexOf("-->", lt + 4); i = e < 0 ? html.length : e + 3; continue; }
    const m = /^<(\/?)([a-zA-Z][^\s/>]*)/.exec(html.slice(lt, lt + 120));
    if (!m) { i = lt + 1; continue; }
    const closing = Boolean(m[1]), name = m[2].toLowerCase();
    let j = lt + m[0].length;
    const attrs = [];
    while (j < html.length) {
      while (j < html.length && /[\s/]/.test(html[j])) j++;
      if (j >= html.length) break;
      if (html[j] === ">") { j++; break; }
      const nm = /^[^\s/>][^\s/>=]*/.exec(html.slice(j, j + 400));
      const attr = nm[0];
      j += attr.length;
      while (/\s/.test(html[j] || "")) j++;
      let value = "";
      if (html[j] === "=") {
        j++;
        while (/\s/.test(html[j] || "")) j++;
        const q = html[j];
        if (q === '"' || q === "'") {
          const end = html.indexOf(q, j + 1);
          value = html.slice(j + 1, end < 0 ? html.length : end);
          j = end < 0 ? html.length : end + 1;
        } else {
          const v = /^[^\s>]*/.exec(html.slice(j))[0];
          value = v;
          j += v.length;
        }
      }
      attrs.push([attr.toLowerCase(), value]);
    }
    if (!closing) {
      const where = `<${name}> near ${JSON.stringify(html.slice(lt, lt + 90))}`;
      if (BAD_TAGS.has(name)) out.push("injected element " + where);
      for (const [a, v] of attrs) {
        const val = decode(v);
        if (a.startsWith("on")) out.push(`event handler ${a}= on ${where}`);
        if (a === "data-pwn") out.push(`attribute breakout (data-pwn) on ${where}`);
        if (/["'<`]/.test(a)) out.push(`malformed attribute name ${JSON.stringify(a)} on ${where}`);
        const scheme = val.replace(/[\u0000-\u0020\u007f-\u009f]+/g, "").toLowerCase();
        if (URL_ATTRS.has(a) && /^(javascript|vbscript|data:text|data:application)/.test(scheme)) out.push(`script URL in ${a}= on ${where}`);
        if (a === "style" && /url\(|expression\(|javascript:|@import/i.test(val)) out.push(`style injection on ${where}`);
      }
      if (name === "img") {
        const src = decode(attrs.find(([a]) => a === "src")?.[1] ?? "");
        if (!FACE.test(src) && !/^(assets\/|data:image\/(png|jpeg|gif|webp);base64,)/i.test(src)) out.push(`<img> with src ${JSON.stringify(src.slice(0, 40))} near ${JSON.stringify(html.slice(lt, lt + 90))}`);
      }
      if (RAW_TEXT.has(name)) {
        const close = html.toLowerCase().indexOf("</" + name, j);
        j = close < 0 ? html.length : close;
      }
    }
    i = j;
  }
  return out;
}

// The one inline SVG that may appear: an agent's face (ui/faces.js), three paths of digits with no text from outside.
const FACE = /^data:image\/svg\+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww\.w3\.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2012%2012%22%20shape-rendering%3D%22crispEdges%22%3E(%3Cpath%20fill%3D%22%23[0-9a-f]{6}%22%20d%3D%22([MHVhvz\d]|-|%20)+%22%2F%3E){3}%3C%2Fsvg%3E$/;

let checks = 0;
// SECURITY_RENDER_REPORT=1 lists every unsafe render (first problem each) instead of stopping at the first.
const REPORT = Boolean(process.env.SECURITY_RENDER_REPORT);
const reported = new Set();
function safe(html, label) {
  checks++;
  const found = problems(html);
  if (REPORT) {
    const key = label.replace(/ \[.*$/, "") + ": " + (found[0] || "").replace(/ near .*$/, "");
    if (found.length && !reported.has(key)) { reported.add(key); console.log("UNSAFE " + label + "\n  " + found[0]); }
    return;
  }
  assert.deepEqual(found, [], `${label}: unsafe markup\n  ${found.slice(0, 6).join("\n  ")}`);
}

// The checker itself catches what it should (and passes what the app emits).
{
  const P = PAYLOADS[0];
  assert.notDeepEqual(problems(`<div title="${P}">x</div>`), []);
  assert.notDeepEqual(problems(`<div>${P}</div>`), []);
  assert.notDeepEqual(problems(`<button data-id='${PAYLOADS[1]}'>`), []);
  assert.notDeepEqual(problems(`<button data-id="${PAYLOADS[2]}">`), []);
  assert.notDeepEqual(problems(`<textarea>${PAYLOADS[4]}</textarea>`), []);
  assert.notDeepEqual(problems(`<p>${PAYLOADS[5]}</p>`), []);
  assert.notDeepEqual(problems(`<a href="${PAYLOADS[6]}">x</a>`), []);
  assert.notDeepEqual(problems(`<a href="&#106;avascript:x">x</a>`), []);
  assert.notDeepEqual(problems(`<span>\${L("Deleted")}</span>`), []);
  assert.notDeepEqual(problems(`<i style="background:url(x)">`), []);
  assert.notDeepEqual(problems(`<span data-n=a onmouseover=x>`), [], "unquoted attribute");
  assert.deepEqual(problems(`<img class="avatar" src="assets/providers/codex.svg" alt="x"><svg class="glyph"><path d="M1 1"/></svg><textarea>&lt;/textarea&gt;</textarea>`), []);
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  for (const p of PAYLOADS) assert.deepEqual(problems(`<b title="${esc(p)}" data-x='${esc(p)}'>${esc(p)}</b><textarea>${esc(p)}</textarea>`), [], "escaped payload is safe");
}

// ---------------------------------------------------------------- hostile data

// UI state the user picks locally (never from the relay): kept so the renderers reach their views.
const UI_KEYS = new Set([
  "view", "type", "language", "tab", "format", "sessionTab", "inspectorTab", "scope", "settingsPage", "issueFilter",
  "issueSort", "resView", "keep", "pathMode", "agentMode", "spaceSection", "boardLayout", "boardFilter", "spaceBoardFilter",
  "activeSpaceChannelKind", "needsTab", "introChoice", "themeMode", "deskFigure", "artifactFilter", "run",
]);
// Remote enums (kind, stage, status...) stay valid in the "enum" pass so every branch renders;
// the "all" pass makes them hostile too.
const ENUM_KEYS = new Set(["kind", "stage", "status", "mode", "provider", "priority", "platform", "role", "runner", "target", "inputTarget", "handoffDelivery", "source"]);
// Numbers a relay or the backend could send as strings.
const NUMERIC_KEYS = new Set(["channelCount", "onlineDevices", "number", "version", "nextVersion", "ahead", "behind", "dirtyCount", "syncedCount", "count", "unread", "mentions"]);

const KEYED = new Set(["meta", "muted", "unread", "spaceSync", "resConflicts", "awAgents", "spaceConflicts", "resStale"]);
function hostile(value, payload, mode, key = "") {
  const tx = (s) => (payload.startsWith("javascript:") ? payload + s : payload + "·" + s);
  if (typeof value === "string") {
    if (UI_KEYS.has(key)) return value;
    if (mode === "enum" && ENUM_KEYS.has(key)) return value;
    return tx(value);
  }
  if (typeof value === "number" && mode === "numbers" && NUMERIC_KEYS.has(key)) return tx(String(value));
  if (Array.isArray(value)) return value.map((v) => hostile(v, payload, mode, key));
  if (value instanceof Map) return new Map([...value].map(([k, v]) => [hostile(k, payload, mode), hostile(v, payload, mode)]));
  if (value instanceof Set) return new Set([...value].map((v) => hostile(v, payload, mode)));
  if (value && typeof value === "object") {
    // Lookup tables keyed by relay ids ("space:channel", task id, file path) get the same treatment as the ids.
    const keyed = KEYED.has(key);
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [keyed ? k.split(":").map((part) => hostile(part, payload, mode)).join(":") : k, hostile(v, payload, mode, keyed ? "" : k)]));
  }
  return value;
}

/** Renders `fn(...hostile args)` for every payload in three passes (valid enums, all strings, numbers as strings). */
function fuzz(label, args, fn, { modes = ["enum", "all", "numbers"], reach = true } = {}) {
  let reached = false;
  for (const mode of modes) {
    for (const [n, payload] of PAYLOADS.entries()) {
      const bad = hostile(args, payload, mode);
      let html;
      try {
        html = fn(...bad);
      } catch (error) {
        assert.fail(`${label} [${mode} #${n}] threw: ${error.stack}`);
      }
      safe(html, `${label} [${mode} #${n}]`);
      if (n === 0) reached ||= html.includes("&lt;img src=x onerror=alert(1)&gt;");
    }
  }
  // The hostile data really reached the markup (as text), so the render above was not a loading or empty state.
  if (process.env.LIST_UNREACHED && reach && !reached) console.log("UNREACHED " + label);
  else assert.ok(reached || !reach, `${label}: no hostile value was rendered; the fixture does not exercise this renderer`);
}

// ---------------------------------------------------------------- fixtures

const now = Date.now();
const sessions = [
  { id: "j", workspaceId: "w", name: "Jackal", provider: "Codex", mode: "managed", status: "waiting", runId: "r1", taskId: "t1", updatedAt: now - 1000, branch: "century/jackal", worktree: "/tmp/w/jackal", model: "gpt", effort: "high" },
  { id: "v", workspaceId: "w", name: "Vega", provider: "Agy", mode: "linked", runner: "native", status: "waiting", runId: "r2", taskId: "t2", terminalAttention: "Trust this folder?", updatedAt: now - 5000, locator: "VS Code · Terminal 2" },
  { id: "k", workspaceId: "w", name: "Kite", provider: "Grok", mode: "linked", runner: "in_app", status: "working", runId: "r3", taskId: "t1", updatedAt: now - 2000 },
  { id: "p", workspaceId: "w", name: "Molt", provider: "Claude", mode: "managed", status: "ready", runId: "r5", taskId: "t1", roomPeer: { device: "KJ-WIN", platform: "win32", lastSeen: now } },
];
const thread = [
  { id: "m1", seq: 1, taskId: "t1", sessionId: "j", author: "Jackal", kind: "question", body: "Can you check `x` and **this** [link](javascript:alert(1)) <img src=x> @Molt?", createdAt: now - 9000 },
  { id: "m2", seq: 2, taskId: "t1", sessionId: null, author: "You · KJ-WIN", kind: "reply", replyTo: "m1", body: "See century://space/sp1/channel/c-general/message/m1 and docs/notes.md", createdAt: now - 8000 },
  { id: "m3", seq: 3, taskId: "t1", sessionId: "gone", author: "Old bot", kind: "result", body: "Done in src/app.js", createdAt: now - 7000, handoffContext: "context here", handoffDelivery: "sent", queuedCount: 1 },
  { id: "m4", seq: 4, taskId: "t1", sessionId: null, author: "You", kind: "note", body: "Thanks", createdAt: now - 6000, recipientId: "j", inputTarget: "you", inputId: "i1" },
  { id: "m5", seq: 5, taskId: "t1", sessionId: "k", author: "Kite", kind: "decision", body: "Ship it", createdAt: now - 5000, recipientId: "j" },
];
const data = {
  appVersion: "1.2.3",
  workspaces: [{ id: "w", name: "Shop", path: "/tmp/shop" }, { id: "a", name: "Api", path: "/tmp/api" }],
  sessions,
  tasks: [
    { id: "t1", workspaceId: "w", title: "Caption fix", goal: "Make captions fit", stage: "in_progress", updatedAt: now - 100 },
    { id: "t2", workspaceId: "w", title: "Tokens", stage: "review", updatedAt: now - 200 },
    { id: "t3", workspaceId: "w", title: "Team chat", stage: "done", updatedAt: now - 300, archived: true, archivedAt: now },
    { id: "g", workspaceId: "w", title: "#general · Launch", stage: "open", updatedAt: now - 50 },
  ],
  projectStages: ["open", "in_progress", "review", "done"].map((stage, position) => ({ workspaceId: "w", stage, label: stage, position, done: stage === "done" })),
  participants: [{ taskId: "t1", sessionId: "j" }, { taskId: "t1", sessionId: "k" }, { taskId: "t1", sessionId: "p" }, { taskId: "t2", sessionId: "v" }, { taskId: "g", sessionId: "j" }],
  messages: thread,
  requests: [{ id: "q1", workspaceId: "w", taskId: "t1", sessionId: "j", runId: "r1", label: "Run cargo build", detail: "cargo build --release", status: "pending", createdAt: now - 3000 }],
  inputs: [
    { id: "i1", workspaceId: "w", taskId: "t1", sessionId: "j", questionId: "m1", target: "you", label: "Same card?", createdAt: now - 4000 },
    { id: "i2", workspaceId: "w", taskId: "t2", sessionId: "v", questionId: "m2", target: "Design team", label: "Which accent?", createdAt: now - 6000 },
  ],
  ideas: [{ id: "id1", title: "An idea", createdAt: now }],
  terminalTasks: ["session:k"],
  installedTools: [{ provider: "Codex", installed: true }, { provider: "Claude", installed: false }],
  teamRelay: { url: "https://relay.example", hasSecret: true },
  localSpaces: { channels: [{ spaceId: "sp1", channelId: "c-general", localTaskId: "g", roomId: "r", kind: "chat" }] },
};
const spaceDetail = {
  channelManage: 1, issueWork: 1, boardEdit: 1, boardOrder: 1,
  space: { id: "sp1", name: "Launch Crew", icon: "LC", pinnedBrief: "Read rules first.", description: "Cross OS", wsFolderName: "launch-ws" },
  channels: [
    { id: "c-general", name: "general", kind: "chat", topic: "Team talk", brief: "Pinned brief" },
    { id: "c-dev", name: "dev", kind: "chat", topic: "" },
    { id: "c-old", name: "old", kind: "chat", topic: "", archived: true },
    { id: "c-board", name: "task-board", kind: "board", topic: "Board" },
    { id: "c-issues", name: "issues", kind: "issues", topic: "Bugs" },
    { id: "c-res", name: "share-resources", kind: "resources", topic: "Files" },
  ],
  localChannels: [{ spaceId: "sp1", channelId: "c-general", localTaskId: "g", roomId: "r", kind: "chat" }],
  local: { spaceId: "sp1", workspaceId: "w", localWsPath: "/tmp/launch-ws" },
  devices: [
    { deviceName: "KJ-MBP", platform: "darwin", online: true, isThisDevice: true, agents: [{ id: "j", name: "Jackal", provider: "Codex", status: "running", inChannel: true }] },
    { deviceName: "Mac B", platform: "win32", online: false, lastSeen: now - 60_000, agents: [{ id: "sb", name: "Claude-B", provider: "Claude", status: "idle", inChannel: true, lastSeen: now - 600_000_000 }] },
  ],
  issues: [
    { id: "i1", number: 1, title: "Crash on start", body: "Steps", status: "in_progress", priority: "high", assignee: "Claude-B", cardId: "b1", device: "Mac B", author: "KJ", createdAt: now - 5000, updatedAt: now - 1000 },
    { id: "i2", number: 2, title: "Typo", status: "open", priority: "urgent", assignee: "", device: "", createdAt: now - 9000 },
  ],
  boardCards: [
    { id: "b1", title: "Fix crash", body: "From issue #1\n\nRepro", stage: "done", assignee: "Claude-B", issueId: "i1", author: "KJ", updatedAt: now },
    { id: "b2", title: "Plain", body: "Notes", stage: "open", assignee: "Jackal", updatedAt: now - 100 },
  ],
  files: [
    { relPath: "rules/agents.md", content: "# Rules\n<script>alert(1)</script>", version: 3, updatedBy: "Mac B", updatedAt: now },
    { relPath: "docs/notes.md", content: "notes", version: 1, updatedBy: "KJ", updatedAt: now },
    { relPath: "elsewhere/x.txt", content: "x", version: 1 },
  ],
  secretKeys: ["SPACE_TOOL_KEY"],
};
const metaRows = new Map([
  ["m2", { messageId: "m2", body: "Edited body", editedAt: now, pinnedAt: now, pinnedBy: "KJ", pinAuthor: "You · KJ-MBP", pinExcerpt: "Edited body" }],
  ["m5", { messageId: "m5", deletedAt: now }],
]);
const base = {
  workspaceId: "w", view: "desk", taskId: "t1", threadFor: "t1", thread, settings: { userName: "KJ Jang" },
  data, spaceDetail, activeSpaceId: "sp1", activeSpaceChannelId: "c-general",
  spacesList: [{ id: "sp1", name: "Launch Crew", icon: "LC", channelCount: 6, onlineDevices: 1 }, { id: "sp2", name: "Other", channelCount: 2 }],
  chan: { meta: { "sp1:c-general": { rows: metaRows, rev: 3 } }, muted: { "sp1:c-dev": true } },
  unread: { g: { unread: 3, mentions: 1, readSeq: 1, lastSeq: 5 } },
  unreadDivider: { taskId: "t1", afterSeq: 1 },
  briefHidden: new Set(), members: { open: {} },
  logFor: "j", sessionId: "j",
  logs: [{ seq: 1, role: "agent", body: "Hello **there**", createdAt: now }, { seq: 2, role: "system", body: "exit 1", createdAt: now, hasMore: true },
    { seq: 3, role: "user", body: 'Group Chat delivery {"author":"Molt","kind":"note","body":"hi"}', createdAt: now }],
  inboxFor: "", inboxRows: [],
  spaceSync: { sp1: { conflicts: ["rules/agents.md", "docs/notes.md"], resolved: [], syncedCount: 4, unchanged: ["a"], skipped: ["b"] } },
  resConflicts: { "rules/agents.md": { local: { content: "a\nb", updatedAt: now }, remote: { content: "a\nc", version: 2, updatedBy: "Mac B", updatedAt: now } } },
  awAgents: { sp1: { data: { thisDevice: "KJ-MBP", agents: [{ id: "j", name: "Jackal", provider: "Codex", device: "KJ-MBP", isThisDevice: true, reachable: true }], devices: [{ deviceName: "KJ-MBP", isThisDevice: true }, { deviceName: "Mac B" }] } } },
  modelCatalog: { Claude: { error: "Could not list models" } },
};
const task = data.tasks[0], channelTask = data.tasks[3];

// ---------------------------------------------------------------- Markdown (reader.js)

for (const p of PAYLOADS) {
  for (const md of [p, `[x](${p})`, `![x](${p})`, `<${p}>`, "```" + p + "\n" + p + "\n```", `# ${p}\n\n| a | b |\n|---|---|\n| ${p} | x |`, `[x](javascript:alert(1))`, `<a href="javascript:alert(1)">x</a>`]) {
    safe(markdown(md), "markdown()");
    safe(inlineMarkdown(md), "inlineMarkdown()");
  }
}
fuzz("readingPanel", [{ ...base, dialog: { type: "read-message", id: "m1", format: "markdown" } }, { kind: "Message", title: "Title", person: sessions[0], context: ["Shop", "Caption fix"], createdAt: now, body: "body **x**" }],
  (s, o) => readingPanel({ ...s, dialog: { type: "read-message", id: s.dialog.id, format: "markdown" } }, o));
console.log("PASS markdown / inlineMarkdown / reader");

// ---------------------------------------------------------------- search palette

const rows = [
  { kind: "task", id: "t1", title: "Caption fix", snippet: "fix the caption", channelId: "", projectName: "Shop" },
  { kind: "message", id: "m1", taskId: "t1", title: "Caption fix", author: "Jackal", snippet: "caption thing", channelName: "general", spaceName: "Launch", createdAt: now },
  { kind: "session", id: "j", title: "Jackal", provider: "Codex", projectName: "Shop" },
  { kind: "channel", id: "c-dev", title: "dev", spaceId: "sp1", spaceName: "Launch" },
  { kind: "issue", id: "i1", title: "Crash", spaceId: "sp1", spaceName: "Launch", channelName: "issues", meta: { number: 1, status: "open" }, snippet: "crash caption" },
  { kind: "card", id: "b1", title: "Fix crash", spaceId: "sp1", spaceName: "Launch", meta: { stage: "open" }, snippet: "x" },
  { kind: "file", id: "docs/notes.md", title: "notes.md", spaceId: "sp1", spaceName: "Launch", snippet: "caption notes" },
  { kind: "project", id: "w", title: "Shop" },
];
fuzz("search palette results", [base, rows, "caption"], (s, r, q) => {
  const d = { ...paletteDialog("all"), q, results: r, resultsFor: q + "\u0000all" };
  return resultsHtml(s, d, paletteItems(s, d, () => false), [q, "recent <b>"]);
}, { modes: ["enum", "all"] });
fuzz("search palette error", [base, "relay said no"], (s, e) => resultsHtml(s, { ...paletteDialog("all"), q: "x", error: e }, [], []));
for (const p of PAYLOADS) {
  safe(highlight(p + " caption " + p, "caption"), "highlight(text)");
  safe(highlight("caption " + p, p), "highlight(query)");
  safe(highlight(p, p.slice(2, 12)), "highlight(partial)");
}
fuzz("legacy searchRows", [base, "a"], (s, q) => searchRows(s, ""), { modes: ["enum", "all"] });
console.log("PASS search palette: results, highlight, recent, errors");

// ---------------------------------------------------------------- notifications

// The OS notification builders produce plain text (title/body), never markup; they must not throw
// on hostile data and must keep the text as text (escaping is the OS toast's job, not HTML's).
for (const mode of ["enum", "all"]) {
  for (const p of PAYLOADS) {
    const prev = hostile({ ...data, messages: [] }, p, mode), next = hostile(data, p, mode);
    const events = [...needsEvents(next).values(), ...detectEvents(prev, next, { names: ["You", "Molt", p + "·Molt"] }),
      ...assignedEvents(hostile({ space: spaceDetail.space, boardCards: [], issues: [] }, p, mode), hostile({ ...spaceDetail, boardCards: [{ id: "b9", title: "T", assignee: "You" }] }, p, mode), { names: ["You"] }),
      ...conflictEvents({}, { sp1: 2 }, { spaces: hostile([{ id: "sp1", name: "Launch" }], p, mode) })];
    for (const ev of [...events, ...coalesce(events)]) {
      assert.equal(typeof ev.title, "string");
      assert.equal(typeof ev.body, "string");
    }
  }
}
// Settings > Notifications (the panel) and the unread marks.
const helpers = { row: (a, b, c) => `<div><b>${a}</b><small>${b}</small>${c}</div>`, group: (t, r) => `<h3>${t}</h3>${r}`, sw: () => "<button></button>", t: (en) => en };
safe(notificationsPanel({ settings: {} }, helpers).body, "notificationsPanel");
fuzz("unread rail mark", [base], (s) => railMark(s, "sp1", false).html + railMark(s, "sp1", true).html, { reach: false });
fuzz("unread divider", [base, task], (s, t) => s.thread.map(newDivider(s, t)).join(""), { reach: false });
// unreadRow() returns sideRow options (numbers + fixed copy); the Space sidebar fuzz below renders them.
assert.deepEqual(Object.keys(unreadRow({}, { unread: 3, mentions: 2 }, false)).sort(), ["badge", "unread", "unreadLabel"]);
console.log("PASS notifications: text builders, settings panel, unread marks");

// ---------------------------------------------------------------- members drawer

const membersData = { source: "relay", fetchedAt: now, devices: spaceDetail.devices.map((d) => ({ ...d, workspace: { onboarded: true, path: "/Users/kj/ws/launch" } })) };
const mctx = { spaceId: "sp1", channelId: "c-general", channelName: "general" };
fuzz("members drawer", [{ data: membersData, okAt: now }, mctx], (m, ctx) => membersDrawer(m, ctx, now));
fuzz("members drawer stale", [{ data: membersData, error: "relay timeout", okAt: now }, mctx], (m, ctx) => membersDrawer(m, ctx, now, { th: true }));
fuzz("members drawer error", [{ error: "relay said <no>" }, mctx], (m, ctx) => membersDrawer(m, ctx, now));
fuzz("member remove dialog", [{ settings: {}, dialog: { type: "space-member-remove", name: "Claude-B", channelName: "general", device: "Mac B", sessionId: "sb", lastSeen: now - 9000 } }],
  (s) => memberRemoveDialog(s, (t) => `<h2>${t.replace(/[&<>"']/g, "")}</h2>`, now));
console.log("PASS members drawer + remove dialog");

// ---------------------------------------------------------------- channels

const head = (text) => `<div class="modal-head"><h2>${String(text).replace(/[&<>"']/g, "")}</h2></div>`; // spaces.js passes an escaping head
for (const type of ["space-ch-settings", "space-ch-delete", "space-ch-manage", "space-msg-edit", "space-msg-delete"]) {
  fuzz("channel dialog " + type, [{ ...base, dialog: { type, spaceId: "sp1", channelId: "c-dev", body: "old text", excerpt: "old text" } }],
    (s) => channelDialog({ ...s, dialog: { ...s.dialog, type } }, head));
  fuzz("space dialog " + type, [{ ...base, dialog: { type, spaceId: "sp1", channelId: "c-dev", body: "old text", excerpt: "old text" } }],
    (s) => renderSpaceDialog({ ...s, dialog: { ...s.dialog, type } }));
}
fuzz("pinned bar", [{ ...base, taskId: "g", threadFor: "g" }, channelTask], (s, t) => pinnedBar({ ...s, view: "desk" }, t));
fuzz("message tools", [{ ...base, taskId: "g" }, thread[1]], (s, m) => messageTools({ ...s, view: "desk" }, m));
for (const p of PAYLOADS) safe(linkifyMessageLinks(`<p>${p.replace(/[&<>"']/g, "")} century://space/sp1/channel/c1/message/m1</p>`), "linkifyMessageLinks");
console.log("PASS channels: settings, delete, manage, edit / delete message, pins, tools, links");

// ---------------------------------------------------------------- conversation (views.js)

const channelState = { ...base, taskId: "g", threadFor: "g", thread: thread.map((m) => ({ ...m, taskId: "g" })) };
fuzz("thread rows (task)", [base, task], (s, t) => threadRows(s, t));
fuzz("thread rows (Space channel)", [channelState, channelTask], (s, t) => threadRows({ ...s, view: "desk" }, t));
fuzz("conversation drawer (task)", [base, task], (s, t) => drawer(s, t));
fuzz("conversation drawer (Space channel)", [channelState, channelTask], (s, t) => drawer({ ...s, view: "desk" }, t));
fuzz("task evidence", [{ ...base, inspectPost: "m3" }, task], (s, t) => taskEvidence(s, t));
fuzz("workflow outline", [base, task], (s, t) => workflowOutline(s, t));
fuzz("session log rows", [base], (s) => logRows(s));
fuzz("sessions page", [{ ...base, view: "sessions" }], (s) => sessionsPage(s));
fuzz("sessions page (linked)", [{ ...base, view: "sessions", sessionId: "v" }], (s) => sessionsPage(s));
fuzz("sessions page (in app)", [{ ...base, view: "sessions", sessionId: "k" }], (s) => sessionsPage(s));
fuzz("session board rows", [base, sessions[0]], (s, x) => sessionBoardRows(s, x));
fuzz("local sidebar", [{ ...base, activeSpaceId: "" }], (s) => { const r = rail(s); return r.nav + r.cards + r.peers + r.crumbs + r.presence; });
fuzz("sidebar footer", [base], (s) => sidebarFooter(s));
console.log("PASS conversation: thread rows, drawer, evidence, outline, logs, sessions, sidebar");

// ---------------------------------------------------------------- Space resources / issues (space-work.js)

const resCh = spaceDetail.channels[5], issCh = spaceDetail.channels[4];
fuzz("space files (editor)", [{ ...base, spaceSelectedFile: "rules/agents.md", resStale: {} }, spaceDetail, resCh], (s, d, c) => spaceResources(s, d, c));
fuzz("space files (preview)", [{ ...base, spaceSelectedFile: "rules/agents.md", resPreview: true, resNewError: "bad name", resSaveError: "conflict" }, spaceDetail, resCh], (s, d, c) => spaceResources(s, d, c));
fuzz("space file conflicts", [{ ...base, resView: "conflicts" }, spaceDetail, resCh], (s, d, c) => spaceResources(s, d, c));
fuzz("space file diff", [{ ...base, resView: "diff", resDiff: { relPath: "rules/agents.md", local: { content: "a\nb\nc", updatedAt: now }, remote: { content: "a\nX\nc", version: 2, updatedBy: "Mac B", updatedAt: now } } }, spaceDetail, resCh], (s, d, c) => spaceResources(s, d, c));
fuzz("space file diff error", [{ ...base, resView: "diff", resDiff: { relPath: "rules/agents.md", error: "relay <down>" } }, spaceDetail, resCh], (s, d, c) => spaceResources(s, d, c));
fuzz("space tools", [{ ...base, spaceSection: "tools" }, spaceDetail, resCh], (s, d, c) => spaceResources(s, d, c));
fuzz("resolve dialog", [{ ...base, dialog: { type: "space-resolve", relPath: "rules/agents.md", keep: "mine", nextVersion: 4, updatedBy: "Mac B", version: 3 } }], (s) => resolveDialog(s, head));
fuzz("resolve dialog (theirs)", [{ ...base, dialog: { type: "space-resolve", relPath: "docs/a.md", keep: "theirs", version: 3 } }], (s) => renderSpaceDialog(s));
fuzz("space issues", [{ ...base, issueSel: "i1", issueOpen: true }, spaceDetail, issCh], (s, d, c) => spaceIssues(s, d, c));
fuzz("new issue dialog", [{ ...base, dialog: { type: "space-issue-new", spaceId: "sp1", channelId: "c-issues" } }], (s) => issueDialog(s, head));
console.log("PASS Space work: file list, editor, preview, conflicts, diff, tools, issues");

// ---------------------------------------------------------------- first run

fuzz("welcome (Spaces + projects)", [{ ...base, introChoice: "cloud" }], (s) => welcomePage(s));
fuzz("welcome (relay form)", [{ ...base, data: { ...data, teamRelay: { url: "https://r.example" } } }], (s) => welcomePage(s));
for (const step of [1, 2, 3, 4]) {
  fuzz("space setup step " + step, [base, { type: "space-onboard", step, detail: spaceDetail, platform: "windows", pathMode: "custom", customBase: "D:\\KJ", defaultBase: "/ws", wsFolderName: "launch-ws",
    tools: [{ name: "git", ok: true, version: "2.4" }, { name: "node", ok: false }], previewFile: "rules/agents.md", agentName: "Codex-LC", secretToolKey: "sk-1" }],
  (s, d) => spaceSetup(s, { ...d, step }));
  fuzz("space setup step " + step + " (existing session)", [base, { type: "space-onboard", step, detail: spaceDetail, agentMode: "existing", existingSessionId: "j" }],
    (s, d) => spaceSetup(s, { ...d, step, agentMode: "existing" }));
}
console.log("PASS first run: welcome Space / project pick lists, setup steps 1-4");

// ---------------------------------------------------------------- board

fuzz("Space board", [base, spaceDetail, spaceDetail.channels[3]], (s, d, c) => spaceBoard(s, d, c));
fuzz("Space board (list, composer)", [{ ...base, boardLayout: "list", spaceBoardNew: "open" }, spaceDetail, spaceDetail.channels[3]], (s, d, c) => spaceBoard(s, d, c));
fuzz("Space card dialog", [{ ...base, dialog: { type: "space-card", cardId: "b1" } }], (s) => renderSpaceDialog(s));
fuzz("Space card delete dialog", [{ ...base, dialog: { type: "space-card", cardId: "b1", confirmDelete: true } }], (s) => renderSpaceDialog(s));
const localBoard = (s) => {
  const groups = new Map(s.data.tasks.map((t) => [t.id, s.data.sessions.filter((x) => s.data.participants.some((p) => p.taskId === t.id && p.sessionId === x.id))]));
  return collaborationBoard({ ...s, workflow: s.data.projectStages }, { project: s.data.workspaces[0], cards: s.data.tasks, workflow: s.data.projectStages, groups });
};
fuzz("local board", [base], localBoard);
fuzz("local board (list)", [{ ...base, boardLayout: "list" }], localBoard);
fuzz("local board (archived)", [{ ...base, boardFilter: "archived" }], localBoard);
console.log("PASS board: Space cards, list, composer, card dialogs, local board");

// ---------------------------------------------------------------- home, needs you, projects

fuzz("home", [{ ...base, view: "overview" }], (s) => home(s));
fuzz("needs view", [{ ...base, view: "inbox" }], (s) => needsView(s));
fuzz("needs view (others)", [{ ...base, view: "inbox", needsTab: "others" }], (s) => needsView(s));
fuzz("needs detail (question)", [{ ...base, view: "inbox", needsSel: "input:i1" }], (s) => needsDetail(s, needsModel(s).selected));
fuzz("projects", [{ ...base, view: "projects", workspaceId: "" }], (s) => projects(s));
console.log("PASS home, needs you, projects");

// ---------------------------------------------------------------- agent work

fuzz("assign dialog (issue)", [{ ...base, dialog: { type: "aw-assign", kind: "issue", id: "i1" } }], (s) => agentWorkDialog(s));
fuzz("assign dialog (card)", [{ ...base, dialog: { type: "aw-assign", kind: "card", id: "b2" } }], (s) => agentWorkDialog(s));
fuzz("ask dialog (new)", [{ ...base, dialog: { type: "aw-ask", id: "t1" } }], (s) => agentWorkDialog(s));
fuzz("ask dialog (existing)", [{ ...base, dialog: { type: "aw-ask", id: "t2", tab: "existing" } }], (s) => agentWorkDialog(s));
fuzz("issue work", [base, spaceDetail, spaceDetail.issues[0]], (s, d, i) => issueWork(s, d, i));
fuzz("card issue chips", [base, spaceDetail, spaceDetail.boardCards[0]], (s, d, c) => cardIssueChips(s, d, c));
console.log("PASS agent work: assign / ask dialogs, issue work, card chips");

// ---------------------------------------------------------------- Space shell, dialogs

fuzz("server rail", [base], (s) => renderServerRail(s));
fuzz("Space sidebar", [{ ...base, spaceConflicts: { sp1: 2 } }], (s) => renderSpaceSidebar(s));
fuzz("Space stage (unjoined chat)", [{ ...base, activeSpaceChannelId: "c-dev" }], (s) => renderSpaceStage(s));
fuzz("Space stage (not set up)", [{ ...base, activeSpaceChannelId: "c-dev", spaceDetail: { ...spaceDetail, local: null } }], (s) => renderSpaceStage(s));
// Discovery results live on the dialog for the selected relay, separate from the local rail.
fuzz("Space create dialog (your Spaces)", [base.spacesList], (spaces) => {
  const html = renderSpaceDialog({ ...base, relayProfiles: [{id:"home",label:"Home",origin:"https://relay.example",state:"connected"}],
    dialog: { type:"space-create", relayId:"home", spaces } });
  assert.ok(html.includes('data-act="open-relay-space"'), "fixture must render discovered Spaces");
  return html;
});
fuzz("Space add channel dialog", [{ ...base, dialog: { type: "space-add-channel", spaceId: "sp1" } }], (s) => renderSpaceDialog(s));
const wt = { id: "j", name: "Jackal", branch: "century/jackal", baseBranch: "main", runId: "r1", ahead: 2, dirtyCount: 3,
  dirtyFiles: [" M src/a.js", "?? new.txt"], changedFiles: [{ status: "M", path: "src/a.js" }] };
for (const type of ["worktree-remove", "worktree-commit", "worktree-merge"]) fuzz("dialog " + type, [{ ...base, dialog: { ...wt, type } }], (s) => dialogContent(s));
for (const type of ["rename-session", "delete-session", "stop", "investigate", "members", "choose-session", "workspaces", "context", "task-delete", "input", "handoff", "attach-project", "assign-idea", "read-message"]) {
  fuzz("dialog " + type, [{ ...base, dialog: { type, id: ["investigate", "handoff", "members", "context", "task-delete"].includes(type) ? "t1" : type === "input" ? "i1" : type === "assign-idea" ? "id1" : "j", questionId: "m1",
    name: "Jackal", provider: "Codex", mode: "managed", branch: "century/jackal", runId: "r1", kind: "Message", title: "T", person: sessions[0], context: ["Shop"], createdAt: now, fullBody: "x" } }],
  (s) => dialogContent({ ...s, dialog: { ...s.dialog, type } }), { modes: ["enum"] });
}
fuzz("dialog approval", [{ ...base, dialog: { type: "approval", id: "q1", runId: "r1", fullBody: "cargo build" } }], (s) => dialogContent(s), { modes: ["enum"] });
console.log("PASS Space rail, sidebar, stage, create / add-channel dialogs, worktree and session dialogs");

// ---------------------------------------------------------------- object-key names from the relay

// A relay value that names an Object.prototype member must not crash a renderer.
for (const stage of ["constructor", "__proto__", "toString", "hasOwnProperty"]) {
  const d = { ...spaceDetail, boardCards: [{ id: "b1", title: "x", stage, assignee: "" }] };
  assert.doesNotThrow(() => renderSpaceDialog({ ...base, spaceDetail: d, dialog: { type: "space-card", cardId: "b1" } }), `card dialog with stage ${stage}`);
  safe(renderSpaceDialog({ ...base, spaceDetail: d, dialog: { type: "space-card", cardId: "b1" } }), `card dialog with stage ${stage}`);
  assert.doesNotThrow(() => spaceBoard(base, d, spaceDetail.channels[3]), `board with stage ${stage}`);
}

if (REPORT && reported.size) { console.log(`FAIL security render: ${reported.size} unsafe renderers`); process.exit(1); }
console.log(`PASS security render: ${checks} renders checked, no injected markup`);
