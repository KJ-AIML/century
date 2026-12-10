// W2 notifications and unread state: pure logic in ui/notify.js and ui/unread.js, the
// Settings > Notifications panel, the sidebar / rail marks and the "New messages" divider.
//   node tests/notifications.mjs
import assert from "node:assert/strict";
import {
  NOTIFY_KEY, NOTIFY_TYPES, readNotifyPrefs, saveNotifyPrefs, inQuietHours, myNames, mentionsMe,
  needsEvents, detectEvents, assignedEvents, conflictEvents, coalesce, targetVisible, notificationsPanel,
} from "../ui/notify.js";
import { taskUnread, channelUnread, spaceUnread, unreadRow, railMark, newDivider, MUTE_KEY, mutedMap, taskMuted } from "../ui/unread.js";
import { threadRows } from "../ui/views.js";

const memory = (init = {}) => {
  const data = { ...init };
  return { getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => { data[k] = String(v); }, data };
};

// ---- settings on this device ----
{
  const s = memory();
  const d = readNotifyPrefs(s);
  assert.deepEqual(d.types, { needs: true, mention: true, assigned: true, conflict: true, turn: false }, "turn is opt-in");
  assert.equal(d.sound, true);
  assert.equal(d.badge, true);
  assert.deepEqual(d.quiet, { on: false, from: "22:00", to: "08:00" });
  const next = saveNotifyPrefs({ types: { turn: true }, quiet: { on: true, from: "23:30" } }, s);
  assert.equal(next.types.turn, true);
  assert.equal(next.types.needs, true, "other types keep their value");
  assert.deepEqual(readNotifyPrefs(s).quiet, { on: true, from: "23:30", to: "08:00" });
  const bad = memory({ [NOTIFY_KEY]: JSON.stringify({ types: { needs: "yes", spam: true }, sound: 0, quiet: { on: 1, from: "25:00", to: "7:00" } }) });
  const fixed = readNotifyPrefs(bad);
  assert.equal(fixed.types.needs, true);
  assert.equal("spam" in fixed.types, false);
  assert.equal(fixed.sound, true);
  assert.deepEqual(fixed.quiet, { on: false, from: "22:00", to: "08:00" });
  assert.deepEqual(readNotifyPrefs(memory({ [NOTIFY_KEY]: "{not json" })).types.mention, true);
}

// ---- quiet hours (local time, wrapping midnight) ----
{
  const at = (h, m = 0) => new Date(2026, 11, 10, h, m);
  const night = { quiet: { on: true, from: "22:00", to: "08:00" } };
  assert.equal(inQuietHours(night, at(23)), true);
  assert.equal(inQuietHours(night, at(7, 59)), true);
  assert.equal(inQuietHours(night, at(8)), false);
  assert.equal(inQuietHours(night, at(12)), false);
  const lunch = { quiet: { on: true, from: "12:00", to: "13:00" } };
  assert.equal(inQuietHours(lunch, at(12, 30)), true);
  assert.equal(inQuietHours(lunch, at(13)), false);
  assert.equal(inQuietHours({ quiet: { on: false, from: "00:00", to: "23:59" } }, at(12)), false);
  assert.equal(inQuietHours({ quiet: { on: true, from: "09:00", to: "09:00" } }, at(9)), false);
}

// ---- mentions of you (same rule as the Rust read marks and the thread highlight) ----
{
  assert.deepEqual(myNames({ userName: "KJ" }), ["You", "KJ"]);
  assert.deepEqual(myNames({ userName: "You" }), ["You"]);
  const names = ["You", "KJ"];
  assert.equal(mentionsMe("@KJ please look", names), true);
  assert.equal(mentionsMe("(@You)", names), true);
  assert.equal(mentionsMe("@KJx", names), false);
  assert.equal(mentionsMe("mail a@KJ.dev", names), false);
  assert.equal(mentionsMe("run `@KJ`", names), false);
  assert.equal(mentionsMe("```\n@You\n```", names), false);
  assert.equal(mentionsMe("@kj", names), false);
}

// ---- events between snapshots ----
const ws = { id: "w", name: "Launch Crew", path: "/tmp/w", sample: false };
const base = {
  workspaces: [ws],
  sessions: [
    { id: "a", workspaceId: "w", name: "Claude-A", provider: "Claude", mode: "linked", status: "working", taskId: "t1", updatedAt: 1 },
    { id: "peer", workspaceId: "w", name: "You · Mac B", provider: "Other", mode: "linked", status: "working", roomPeer: { device: "Mac B" } },
  ],
  tasks: [{ id: "t1", workspaceId: "w", title: "#general · Launch Crew" }],
  messages: [{ id: "m1", seq: 1, taskId: "t1", author: "Claude-A", sessionId: "a", body: "@You earlier" }],
  requests: [], inputs: [],
};
{
  assert.deepEqual(detectEvents(null, base, { names: ["You"] }), [], "the first load is a baseline");
  const next = {
    ...base,
    sessions: [{ ...base.sessions[0], status: "ready", updatedAt: 2 }, { ...base.sessions[1], status: "ready" }],
    messages: [...base.messages,
      { id: "m2", seq: 2, taskId: "t1", author: "You · Mac B", sessionId: "peer", body: "@You can you review the release notes?" },
      { id: "m3", seq: 3, taskId: "t1", author: "You", sessionId: null, body: "@You note to self" },
      { id: "m4", seq: 4, taskId: "t1", author: "Claude-A", sessionId: "a", body: "no mention here" },
      { id: "m5", seq: 5, taskId: "t1", author: "You · Mac C", sessionId: null, body: "@You from a Space relay post" },
      { id: "m6", seq: 6, taskId: "t1", author: "Century", sessionId: null, body: "@You system note" }],
    requests: [{ id: "q1", sessionId: "a", workspaceId: "w", taskId: "t1", runId: "r", label: "Run npm test", status: "pending", createdAt: 5 }],
  };
  const ev = detectEvents(base, next, { names: ["You"] });
  const byType = (t) => ev.filter((e) => e.type === t);
  assert.equal(byType("mention").length, 2, "own posts, system notes and old posts never notify");
  assert.equal(byType("mention")[1].target.messageId, "m5", "a relay post from another device counts");
  assert.equal(byType("mention")[0].title, "You · Mac B mentioned you");
  assert.match(byType("mention")[0].body, /^#general · Launch Crew: @You can you review/);
  assert.deepEqual(byType("mention")[0].target, { type: "task", taskId: "t1", messageId: "m2" });
  assert.equal(byType("needs").length, 1);
  assert.deepEqual(byType("needs")[0].target, { type: "needs", kind: "approval", id: "q1" });
  assert.equal(byType("needs")[0].title, "Approval requested");
  assert.equal(byType("turn").length, 1, "a room peer is not a local turn");
  assert.equal(byType("turn")[0].title, "Claude-A finished a turn");
  const thai = detectEvents(base, next, { names: ["You"], th: true });
  assert.equal(thai.find((e) => e.type === "needs").title, "มีคำขออนุมัติ");
  assert.equal(thai.find((e) => e.type === "mention").title, "You · Mac B กล่าวถึงคุณ");
  // Sending approvals are not waiting on you.
  const sending = { ...next, requests: [{ ...next.requests[0], status: "sending" }] };
  assert.equal(needsEvents(sending).size, 0);
}

// ---- assigned to you, sync conflicts ----
{
  const space = { id: "sp", name: "Launch Crew" };
  const channels = [{ id: "c-board", kind: "board" }, { id: "c-issues", kind: "issues" }];
  const before = { space, channels, boardCards: [{ id: "b1", title: "Ship", assignee: "Claude-B" }], issues: [] };
  assert.deepEqual(assignedEvents(null, before, { names: ["You", "KJ"] }), [], "first look is a baseline");
  const after = { space, channels, boardCards: [{ id: "b1", title: "Ship", assignee: "kj" }, { id: "b2", title: "Other", assignee: "Molt" }],
    issues: [{ id: "i1", number: 12, title: "Caption overlap", assignee: "@KJ" }] };
  const ev = assignedEvents(before, after, { names: ["You", "KJ"] });
  assert.deepEqual(ev.map((e) => e.title), ["Card assigned to you", "Issue assigned to you"]);
  assert.equal(ev[1].body, "Launch Crew · #12 Caption overlap");
  assert.deepEqual(ev[0].target, { type: "space", spaceId: "sp", channelId: "c-board" });
  assert.deepEqual(ev[1].target, { type: "space", spaceId: "sp", channelId: "c-issues", issueId: "i1" });
  assert.deepEqual(assignedEvents(after, after, { names: ["KJ"] }), [], "still assigned is not new");
  const c = conflictEvents({ sp: 1 }, { sp: 3, other: 0 }, { spaces: [{ id: "sp", name: "Launch Crew" }] });
  assert.equal(c.length, 1);
  assert.equal(c[0].body, "3 files in Launch Crew need a look");
  assert.deepEqual(conflictEvents({ sp: 3 }, { sp: 2 }), []);
}

// ---- coalescing a burst ----
{
  const e = (type, n) => ({ type, title: type + n, body: "b", target: { type: "task", taskId: "t" + n } });
  assert.equal(coalesce([e("mention", 1), e("needs", 2)]).length, 2, "two go out one by one");
  const one = coalesce([e("mention", 1), e("mention", 2), e("needs", 3), e("turn", 4)]);
  assert.equal(one.length, 1);
  assert.equal(one[0].title, "4 updates in Century");
  assert.equal(one[0].body, "1 need you · 2 mentions · 1 finished turn");
  assert.deepEqual(one[0].target, { type: "needs" }, "a summary with Needs you opens the queue");
  assert.equal(coalesce([e("mention", 1), e("mention", 2), e("mention", 3)], true)[0].title, "3 รายการใหม่ใน Century");
}

// ---- visibility: a focused window showing the item gets no notification ----
{
  const s = { view: "desk", taskId: "t1", activeSpaceId: "sp", activeSpaceChannelId: "c-board", activeSpaceChannelKind: "board", sessionId: "a" };
  assert.equal(targetVisible(s, { type: "task", taskId: "t1" }), true);
  assert.equal(targetVisible(s, { type: "task", taskId: "t1" }, false), false, "a closed sheet is not on screen");
  assert.equal(targetVisible(s, { type: "task", taskId: "t2" }), false);
  assert.equal(targetVisible({ ...s, view: "inbox" }, { type: "needs" }), true);
  assert.equal(targetVisible({ ...s, view: "space" }, { type: "space", spaceId: "sp", channelId: "c-board" }), true);
  assert.equal(targetVisible({ ...s, view: "space", activeSpaceChannelKind: "resources" }, { type: "space", spaceId: "sp", resources: true }), true);
  assert.equal(targetVisible({ ...s, view: "sessions" }, { type: "session", id: "a" }), true);
}

// ---- unread marks: sidebar row, rail mark, divider ----
{
  const s = {
    settings: { language: "en" },
    unread: { t1: { unread: 3, mentions: 1, readSeq: 1, lastSeq: 4 }, t2: { unread: 0, mentions: 0 }, t3: { unread: 2, mentions: 0 } },
    data: { localSpaces: { channels: [{ spaceId: "sp", channelId: "c1", localTaskId: "t1" }, { spaceId: "sp", channelId: "c3", localTaskId: "t3" }, { spaceId: "sp2", channelId: "c2", localTaskId: "t2" }] } },
  };
  const detail = { localChannels: s.data.localSpaces.channels };
  assert.equal(taskUnread(s, "t2"), null);
  assert.equal(channelUnread(s, detail, "c1").unread, 3);
  assert.equal(channelUnread(s, detail, "nope"), null);
  assert.deepEqual(spaceUnread(s, "sp"), { unread: 5, mentions: 1 });
  assert.deepEqual(unreadRow(s, channelUnread(s, detail, "c1"), false), { unread: true, badge: "@1", unreadLabel: "3 unread · 1 mention" });
  assert.deepEqual(unreadRow(s, channelUnread(s, detail, "c3"), true), { unread: true, count: 2, unreadLabel: "ยังไม่ได้อ่าน 2 ข้อความ" });
  assert.deepEqual(unreadRow(s, null, false), {});
  assert.match(railMark(s, "sp", false).html, /class="server-mention"[^>]*>1</);
  assert.equal(railMark(s, "sp", false).label, "1 mention");
  assert.equal(railMark(s, "sp2", false).html, "");
  assert.match(railMark({ ...s, unread: { t3: { unread: 2 } } }, "sp", false).html, /server-unread/);

  const t = { id: "t1", workspaceId: "w", title: "#general" };
  const thread = [
    { id: "m1", seq: 1, taskId: "t1", author: "Claude-A", sessionId: "a", kind: "note", body: "read already", createdAt: 1000 },
    { id: "m2", seq: 2, taskId: "t1", author: "You", sessionId: null, kind: "note", body: "mine, after the mark", createdAt: 2000 },
    { id: "m3", seq: 3, taskId: "t1", author: "Claude-A", sessionId: "a", kind: "note", body: "new one", createdAt: 3000 },
    { id: "m4", seq: 4, taskId: "t1", author: "Claude-A", sessionId: "a", kind: "note", body: "another", createdAt: 4000 },
  ];
  const mark = newDivider({ ...s, unreadDivider: { taskId: "t1", afterSeq: 1 } }, t);
  assert.deepEqual(thread.map((m) => mark(m) ? m.id : ""), ["", "", "m3", ""], "once, before the first post by someone else");
  assert.equal(newDivider({ ...s, unreadDivider: { taskId: "t9", afterSeq: 1 } }, t)(thread[2]), "");
  const state = { ...s, threadFor: "t1", thread, unreadDivider: { taskId: "t1", afterSeq: 1 },
    data: { sessions: [{ id: "a", workspaceId: "w", name: "Claude-A", provider: "Claude", status: "ready", mode: "linked" }], tasks: [t], participants: [], workspaces: [ws], messages: [], requests: [] } };
  const html = threadRows(state, t);
  assert.equal((html.match(/class="chat-new"/g) || []).length, 1);
  assert.ok(html.indexOf('class="chat-new"') < html.indexOf('data-message="m3"') && html.indexOf('class="chat-new"') > html.indexOf('data-message="m2"'));
  assert.match(html, /role="separator" aria-label="New messages"/);
  // The post right after the divider starts a new group (its author line is shown).
  assert.doesNotMatch(html.slice(html.indexOf('data-message="m3"') - 120, html.indexOf('data-message="m3"')), /is-continued/);
  assert.match(threadRows({ ...state, settings: { language: "th" } }, t), /ข้อความใหม่/);
  assert.doesNotMatch(threadRows({ ...state, unreadDivider: null }, t), /chat-new/);
}

// ---- Settings > Notifications ----
{
  Object.defineProperty(globalThis, "localStorage", { value: memory(), configurable: true, writable: true });
  saveNotifyPrefs({ types: { turn: true }, quiet: { on: false } });
  const helpers = (th) => ({
    t: (en, thai) => (th ? thai : en),
    row: (title, sub, control) => `<div class="ap-row"><b>${title}</b><small>${sub}</small>${control}</div>`,
    group: (title, rows) => `<h3>${title}</h3>${rows}`,
    sw: (on, label, act, id) => `<button role="switch" aria-checked="${on}" aria-label="${label}" data-act="${act}"${id !== null ? ` data-id="${id}"` : ""}></button>`,
  });
  const en = notificationsPanel({ settings: { language: "en" } }, helpers(false));
  for (const x of NOTIFY_TYPES) assert.match(en.body, new RegExp(`data-act="notify-type" data-id="${x.id}"`));
  assert.match(en.body, /aria-checked="true" aria-label="Agent finished a turn" data-act="notify-type" data-id="turn"/);
  assert.match(en.body, /data-act="notify-sound"/);
  assert.match(en.body, /data-act="notify-badge"/);
  assert.match(en.body, /data-act="notify-quiet"/);
  assert.match(en.body, /type="time" value="22:00" data-change="notify-quiet-from"[^>]* disabled/);
  assert.match(en.body, /data-act="notify-test"/);
  const th = notificationsPanel({ settings: { language: "th" } }, helpers(true));
  for (const word of ["แจ้งเตือนเมื่อ", "ต้องการคุณ", "มีคนกล่าวถึงคุณ", "ช่วงเวลาเงียบ", "ส่งทดสอบ", "เสียง"]) assert.ok(th.body.includes(word), word);
  assert.ok(th.lead.includes("Century จะแจ้งเตือน"));
  // Every interpolated value is escaped.
  assert.doesNotMatch(en.body, /<script/);
}

// ---- channel mute (w2-channels key): no unread highlight, mentions still count and notify ----
{
  Object.defineProperty(globalThis, "localStorage", { value: memory({ [MUTE_KEY]: JSON.stringify({ "sp:c1": true }) }), configurable: true, writable: true });
  const s = { settings: {}, unread: { t1: { unread: 3, mentions: 1 }, t3: { unread: 2, mentions: 0 } },
    data: { localSpaces: { channels: [{ spaceId: "sp", channelId: "c1", localTaskId: "t1" }, { spaceId: "sp", channelId: "c3", localTaskId: "t3" }] } } };
  assert.equal(taskMuted(s, "t1"), true);
  assert.equal(taskMuted(s, "t3"), false);
  assert.deepEqual(spaceUnread(s, "sp"), { unread: 2, mentions: 1 }, "muted unread is not counted; its mention is");
  assert.deepEqual(unreadRow(s, s.unread.t1, false, true), { badge: "@1", unreadLabel: "1 mention" });
  assert.deepEqual(unreadRow(s, s.unread.t3, false, true), {}, "muted without mentions: no highlight");
  assert.deepEqual(mutedMap(memory({ [MUTE_KEY]: "nope" })), {});
  // Mentions in a muted channel still notify; a finished turn there does not.
  const prev = { ...base, sessions: [base.sessions[0]] };
  const next = { ...base, localSpaces: { channels: [{ spaceId: "sp", channelId: "c1", localTaskId: "t1" }] },
    sessions: [{ ...base.sessions[0], status: "ready", updatedAt: 9 }],
    messages: [...base.messages, { id: "m9", seq: 9, taskId: "t1", author: "Claude-A", sessionId: "a", body: "@You muted channel ping" }] };
  const ev = detectEvents(prev, next, { names: ["You"], muted: mutedMap() });
  assert.deepEqual(ev.map((e) => e.type), ["mention"]);
}

console.log("notifications: ok");
