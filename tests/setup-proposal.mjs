// Space setup proposals (century-board setup propose): the diff card, Needs you item,
// Apply for everyone / Reject, Thai, and reuse of setup-edit.js on Space settings.
import assert from "node:assert/strict";
import { taskEvidence, threadRows } from "../ui/views.js";
import { setChatLang } from "../ui/chat-th.js";
import { cleanSpec, foldedPost, isAskReply, openRequests, requestCard } from "../ui/requests.js";
import { attentionItems } from "../ui/portfolio.js";
import { needsMeta } from "../ui/needs.js";
import { spaceSettingsPage } from "../ui/space-admin.js";
import { spaceSetupSections, spaceSetupState } from "../ui/setup-edit.js";

const now = Date.now();
setChatLang({ settings: { language: "en" } });

const spec = {
  kind: "setup",
  title: "Add #design and clone note",
  detail: "Pinned brief · Add 1 channel(s) · docs/SETUP.md",
  spaceId: "sp1",
  proposal: {
    summary: "Add #design and clone note",
    brief: "Start in #design.",
    channels: { add: [{ name: "design", topic: "UI" }] },
    files: [{ relPath: "docs/SETUP.md", content: "# Setup\nclone github.com/x/y\n" }],
  },
  before: {
    brief: "Read rules.",
    channels: [{ id: "c1", name: "general", topic: "" }],
    files: [{ relPath: "docs/SETUP.md", content: "# Setup\nclone nothing\n" }],
  },
  options: [{ id: "apply", label: "Apply for everyone" }, { id: "reject", label: "Reject" }],
  questions: [],
  text: false,
};
const clean = cleanSpec(spec);
assert.equal(clean.kind, "setup");
assert.equal(clean.proposal.channels.add[0].name, "design");
assert.equal(clean.before.brief, "Read rules.");

const tag = (prefix, value) => `${prefix} ${JSON.stringify({ v: 1, ...value })}`;
const post = {
  id: "m-setup", seq: 4, taskId: "t", author: "Loki", sessionId: "loki", kind: "note", createdAt: now - 30000,
  body: "Loki needs your answer: " + spec.title + "\n" + tag("century-request:", { id: "s1", agent: "Loki", ...spec }),
};
const local = {
  id: "s1", sessionId: "loki", runId: "r1", taskId: "t", messageId: "m-setup", source: "setup", spec, status: "pending",
  agent: "Loki", workspaceId: "w", createdAt: now - 30000,
};
const sessions = [{ id: "loki", workspaceId: "w", provider: "Claude", name: "Loki", status: "connected", mode: "linked", runId: "r1" }];
const card = { id: "t", workspaceId: "w", title: "Setup", goal: "", stage: "open" };
const s = {
  workspaceId: "w", taskId: "t", threadFor: "t", thread: [post], settings: { userName: "KJ" },
  data: {
    workspaces: [{ id: "w", name: "ws", path: "/tmp/ws" }], sessions, tasks: [card], requests: [], inputs: [],
    prompts: [local], projectStages: [{ workspaceId: "w", stage: "open", label: "Open", position: 0 }],
    participants: [{ taskId: "t", sessionId: "loki" }], localSpaces: { channels: [] }, messages: [],
  },
};
let html = threadRows(s, card);
assert.match(html, /data-setup-form/);
assert.match(html, /data-act="setup-apply"/);
assert.match(html, /Apply for everyone/);
assert.match(html, /data-act="setup-reject"/);
assert.match(html, />Reject</);
assert.match(html, /docs\/SETUP\.md/);
assert.match(html, /clone github.com\/x\/y/);
assert.match(html, /Start in #design/);
assert.doesNotMatch(html, /century-request:/);
assert.doesNotMatch(html, /data-option-chips/);

// Applied/rejected: the inbox reply with ```century-setup JSON is folded into the card.
const setupStatus = {
  id: "m-setup-status", seq: 5, taskId: "t", author: "Loki", sessionId: "loki", kind: "note", createdAt: now - 20000,
  body: "Answered: Applied for everyone · by You on Mac\n" + tag("century-request-status:", { id: "s1", status: "answered", label: "Applied for everyone", by: "You", device: "Mac", at: now - 20000 }),
};
const setupReply = {
  id: "m-setup-reply", seq: 6, taskId: "t", author: "You", sessionId: null, recipientId: "loki", kind: "note", createdAt: now - 19000,
  body: 'The owner applied your Space setup proposal for everyone.\n```century-setup\n{"id":"s1","status":"applied","report":{"ok":true,"done":[{"label":"Save docs/SETUP.md"}]},"by":"You","device":"Mac"}\n```',
};
assert.ok(isAskReply(setupReply) && foldedPost(setupReply));
assert.ok(!isAskReply({ ...setupReply, sessionId: "loki" }), "only the owner's side is folded");
// A person pasting a ```century-setup block inside their own message is NOT folded away.
const ownerPaste = {
  id: "m-owner-paste", seq: 7, taskId: "t", author: "You", sessionId: null, recipientId: null, kind: "note", createdAt: now - 18000,
  body: 'Why did I see this?\n```century-setup\n{"id":"s1","status":"applied"}\n```',
};
assert.ok(!isAskReply(ownerPaste) && !foldedPost(ownerPaste), "human commentary containing a pasted block stays visible");
const answeredState = {
  ...s,
  thread: [post, setupStatus, setupReply],
  data: { ...s.data, prompts: [{ ...local, status: "answered", answerLabel: "Applied for everyone", answeredBy: "You", answeredDevice: "Mac", answeredAt: now - 20000 }] },
};
const answeredHtml = threadRows(answeredState, card);
assert.match(answeredHtml, /data-request="s1" data-state="answered"/);
assert.doesNotMatch(answeredHtml, /data-message="m-setup-reply"/, "the setup inbox reply is folded into the card");
assert.doesNotMatch(answeredHtml, /century-setup|Save docs\/SETUP\.md/);
// Evidence panel also ignores folded setup replies (no raw JSON or file mentions leaked).
const evHtml = taskEvidence({ ...answeredState, thread: [setupStatus, setupReply] }, card);
assert.doesNotMatch(evHtml, /century-setup|SETUP\.md/);
// A failed apply preserves the failed step and error on the card (EN + TH).
html = requestCard({ ...local, spec: cleanSpec(spec), remote: false, status: "answered", label: "Apply failed: Save repos — relay 500", by: "You", at: now });
assert.match(html, /Apply failed: Save repos — relay 500/);
setChatLang({ settings: { language: "th" } });
html = requestCard({ ...local, spec: cleanSpec(spec), remote: false, status: "answered", label: "Apply failed: Save repos — relay 500", by: "You", at: now });
assert.match(html, /ใช้ไม่สำเร็จ: Save repos — relay 500/);
html = requestCard({ ...local, spec: cleanSpec(spec), remote: false, status: "answered", label: "Apply failed", by: "You", at: now });
assert.match(html, /ใช้ไม่สำเร็จ/);
setChatLang({ settings: { language: "en" } });

setChatLang({ settings: { language: "th" } });
html = requestCard({ ...local, spec: cleanSpec(spec), remote: false, status: "pending" });
assert.match(html, /ใช้กับทุกคน/);
assert.match(html, /ไม่ใช้/);
html = requestCard({ ...local, spec: cleanSpec(spec), remote: false, status: "answered", label: "Applied for everyone", by: "You", at: now });
assert.match(html, /ใช้กับทุกคนแล้ว/);
setChatLang({ settings: { language: "en" } });

const open = openRequests(s.data);
assert.equal(open[0].spec.kind, "setup");
const items = attentionItems(s.data);
assert.equal(items.owner[0].kind, "prompt");
assert.equal(items.owner[0].row.label, spec.title);
const meta = needsMeta(items.owner[0]);
assert.equal(meta.verb, "Review");
setChatLang({ settings: { language: "th" } });
assert.equal(needsMeta(items.owner[0]).verb, "ตรวจสอบ");
setChatLang({ settings: { language: "en" } });

// Space settings reuses the same editors (no copy).
const detail = {
  setupEdit: 1, channelManage: 1, spaceEdit: 1, spaceDelete: 1,
  space: { id: "sp1", name: "Crew", icon: "CR", wsFolderName: "crew-ws", pinnedBrief: "Read rules." },
  channels: [{ id: "c1", name: "general", kind: "chat", topic: "" }],
  files: [{ relPath: "docs/SETUP.md", content: "# Setup" }],
  devices: [{ deviceName: "Mac A", isThisDevice: true, agents: [] }],
  secretKeys: [],
};
const page = spaceSettingsPage({ settings: {}, data: { sessions: [] }, spaceDetail: detail }, detail);
assert.match(page, /id="sa-setup"/);
assert.ok(page.indexOf('id="sa-setup"') < page.indexOf('id="sa-device"'));
assert.match(page, /data-act="se-brief-save"/);
assert.match(page, /data-act="se-ch-add"/);
assert.match(page, /data-act="se-folder-add"/);
assert.match(page, /Applies to everyone in the Space/);
const st = { settings: {} };
const draft = spaceSetupState(st, detail);
assert.equal(draft.spaceId, "sp1");
assert.match(spaceSetupSections(draft, false, "crew-ws", "Read rules."), /data-act="se-file-save"/);
assert.match(spaceSettingsPage({ settings: { language: "th" }, data: { sessions: [] } }, detail), /การตั้งค่า Space/);

console.log("setup-proposal ok");
