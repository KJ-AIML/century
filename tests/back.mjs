// What the owner comes back to: "While you were away" (ui/away.js) and "Ready to check" (ui/ready-check.js).
import assert from "node:assert/strict";
import { awayCard, awayRows, sinceWords } from "../ui/away.js";
import { checkItems, checkStages, resultLine } from "../ui/ready-check.js";
import { needsModel, needsView } from "../ui/needs.js";
import { setChatLang } from "../ui/chat-th.js";

const H = 3_600_000, now = Date.now(), evil = '<img src=x onerror=alert(1)>';
const stages = (id) => ["open", "in_progress", "review", "done"].map((stage, position) => ({ workspaceId: id, stage, label: stage.replace("_", " "), position, done: stage === "done" }));
const task = (id, workspaceId, stage = "review") => ({ id, workspaceId, title: "Card " + id, goal: "", stage, updatedAt: now });
const session = (id, name, workspaceId = "a", more = {}) => ({ id, name, workspaceId, provider: "Claude", mode: "managed", status: "ready", runId: "r", updatedAt: now, ...more });
const data = (more = {}) => ({
  workspaces: [{ id: "a", name: "Alpha", path: "/a" }, { id: "b", name: "Beta", path: "/b" }, { id: "s", name: "Sample", sample: true }],
  sessions: [session("loki", "Loki"), session("molt", "Molt", "b"), session("kite", "Kite")],
  tasks: [task("1", "a"), task("2", "b"), task("3", "a", "done"), task("9", "s")],
  projectStages: [...stages("a"), ...stages("b"), ...stages("s")], requests: [], inputs: [], prompts: [], messages: [], review: [], away: null, ...more,
});
const card = (taskId, workspaceId, since, sessionId, body) => ({ taskId, workspaceId, title: "Card " + taskId, goal: "", stage: "review", since, sessionId,
  result: body ? { id: "m" + taskId, sessionId, createdAt: since, body, attachments: [] } : null });
const state = (d, more = {}) => ({ data: d, view: "inbox", inboxGlobal: true, workspaceId: "a", needsTab: "check", needsSel: "", settings: { language: "en" }, ...more });

// ---- Ready to check ----
{
  const d = data({ review: [card("1", "a", now - H, "loki", "## Done\n**All** pass"), card("2", "b", now - 3 * H, "molt"), card("9", "s", now - 9 * H), card("gone", "a", now)] });
  assert.deepEqual(checkItems(d).map((x) => x.row.id), ["2", "1"], "every real project, the longest wait first, no sample and no missing card");
  const model = needsModel(state(d));
  assert.equal(model.owner.length, 0, "a card to check is not an emergency: it is not in the queue or its count");
  assert.equal(model.selected.row.id, "2");
  assert.equal(resultLine(d.review[0]), "Done");
  assert.deepEqual([checkStages(d, d.review[0]).back.stage, checkStages(d, d.review[0]).done.stage], ["in_progress", "done"]);
  const html = needsView(state(d));
  assert.match(html, /data-id="check"[^>]*aria-selected="true"[^>]*>Ready to check <span class="n">2</);
  assert.match(html, /data-act="check-accept"[^>]*data-key="a"/);
  assert.match(html, /data-act="check-back"[^>]*data-key="d"/);
  const note = needsView(state(d, { checkBack: "2" }));
  assert.match(note, /data-form="check-back" data-id="2"/);
  assert.doesNotMatch(note, /data-key="a"/, "A does not accept while the note is open");
  assert.match(needsView(state(data())), /Nothing is waiting for your check/);
  assert.doesNotMatch(needsView(state(data({ review: undefined }))), /undefined/, "an older app without the list");
}
// A review column that is the first one has nowhere to go back to.
{
  const d = data({ projectStages: [{ workspaceId: "a", stage: "review", label: "Review", position: 0, done: false }, { workspaceId: "a", stage: "done", label: "Done", position: 1, done: true }], review: [card("1", "a", now, "loki")] });
  assert.equal(checkStages(d, d.review[0]).back, null);
  assert.doesNotMatch(needsView(state(d)), /check-back/);
}
// ---- While you were away ----
const news = (more = {}) => ({ from: now - 9 * H, until: now, cards: [], stopped: [], saved: [], ...more });
{
  assert.equal(awayCard(state(data()), []), "", "nothing to confirm");
  assert.equal(awayCard(state(data({ away: news() })), []), "", "away, but nothing happened");
  const d = data({ away: news({
    cards: [{ taskId: "1", title: "Card 1", workspaceId: "a", done: false, at: now - H, sessionId: "loki" }, { taskId: "3", title: "Card 3", workspaceId: "a", done: true, at: now - 2 * H, sessionId: "loki" },
      { taskId: "2", title: "Card 2", workspaceId: "b", done: true, at: now - 3 * H, sessionId: null }, { taskId: "9", title: "Card 9", workspaceId: "s", done: true, at: now, sessionId: null }],
    stopped: [{ sessionId: "molt", at: now - 5 * H }], saved: [{ sessionId: "kite", at: now - H }] }) });
  const asks = [{ kind: "input", row: { id: "q", label: "Which colour?", createdAt: now - H }, session: d.sessions[2] }, { kind: "input", row: { id: "old", label: "Old", createdAt: now - 20 * H }, session: d.sessions[0] }];
  const rows = awayRows(d, asks);
  assert.deepEqual(rows.map((r) => [r.session?.name || "", r.state]), [["Molt", "stopped"], ["Kite", "waiting"], ["Loki", "review"], ["", "done"]], "one line per agent, stopped first");
  assert.match(rows[2].text, /^Loki: Card 1 ready for you to check, finished Card 3$/);
  assert.match(rows[1].text, /Which colour\?/);
  assert.doesNotMatch(JSON.stringify(rows.map((r) => r.text)), /Card 9|Old/, "no sample cards, no question from before");
  const html = awayCard(state(d, { workspaceId: "a" }), asks);
  assert.match(html, /data-needs-tab="check"/);
  assert.match(html, /aw-place">Beta</, "another project is named");
  const full = awayRows(d, [{ kind: "context", row: { id: "c", label: "", createdAt: now - H }, session: d.sessions[0] }]);
  assert.match(full.find((r) => r.session?.name === "Loki").text, /stopped because its context was full, Card 1 ready/);
}
// Text from agents and owners is never markup.
{
  const d = data({ away: news({ cards: [{ taskId: "1", title: evil, workspaceId: "a", done: false, at: now, sessionId: "loki" }] }), review: [{ ...card("1", "a", now, "loki", evil), title: evil, goal: evil }] });
  d.tasks[0].title = evil; d.sessions[0].name = evil;
  assert.doesNotMatch(awayCard(state(d), []) + needsView(state(d)), /<img src=x/);
}
// Thai.
{
  const d = data({ review: [card("1", "a", now, "loki", "ok")], away: news({ cards: [{ taskId: "1", title: "Card 1", workspaceId: "a", done: false, at: now, sessionId: "loki" }] }) });
  const s = state(d, { settings: { language: "th" } });
  setChatLang(s);
  assert.match(needsView(s), /รับงาน[\s\S]*ส่งกลับ[\s\S]*เปิดการ์ด/);
  assert.match(awayCard(s, []), /ระหว่างที่คุณไม่อยู่[\s\S]*รับทราบ[\s\S]*Loki: Card 1 พร้อมให้คุณตรวจ/);
  assert.match(sinceWords(new Date(2026, 11, 27, 23, 10).getTime(), new Date(2026, 11, 28, 7).getTime()), /^ตั้งแต่เมื่อคืน /);
  setChatLang({});
}
console.log("back ok");

// ---- Also tell my phone (ui/phone-notify.js) ----
{
  const { phoneAlert, phoneGroup, phoneReason, PHONE_APPS } = await import("../ui/phone-notify.js");
  const ui = { row: (a, b, c) => `<div>${a}${b}${c}</div>`, group: (a, b) => `<h3>${a}</h3>${b}`, sw: (on, l, act) => `<button data-act="${act}" aria-checked="${on}"></button>` };
  const at = (phoneNotify, phone) => ({ data: { phoneNotify }, phone });
  assert.equal(phoneGroup(at(undefined), ui), "", "an older app without phone notices");
  for (const app of PHONE_APPS) {
    const html = phoneGroup(at({ configured: false }, { app: app.id }), ui);
    for (const f of app.fields()) assert.match(html, new RegExp(`name="${f.name}" type="${f.secret ? "password" : "text"}"`), app.id + " " + f.name);
  }
  const on = phoneGroup(at({ configured: true, app: "discord", enabled: true }), ui);
  assert.match(on, /Discord[\s\S]*phone-toggle" aria-checked="true"[\s\S]*phone-test[\s\S]*phone-remove/);
  assert.doesNotMatch(on, /<input/);
  const off = { configured: true, app: "ntfy", enabled: false, disabledReason: evil };
  assert.match(phoneAlert(at(off)), /Phone notices are off/);
  assert.doesNotMatch(phoneAlert(at(off)) + phoneGroup(at(off), ui) + phoneGroup(at({ configured: false }, { error: true, note: evil }), ui), /<img src=x/);
  assert.equal(phoneAlert(at({ ...off, enabled: true })), "");
  setChatLang({ settings: { language: "th" } });
  for (const text of ["Notification service rejected the credentials (HTTP 401).", "Notification target was not found (HTTP 404).", "Timed out reaching the notification service.", "Invalid Discord webhook path.", "Device vault is locked or unavailable.", "Notification service returned HTTP 502."])
    assert.doesNotMatch(phoneReason(text), /ส่งไม่สำเร็จ: /, text);
  setChatLang({});
}
console.log("phone ok");

// ---- Orders from my other devices (ui/remote-control.js) ----
{
  const { orderText, remoteGroup } = await import("../ui/remote-control.js");
  const ui = { row: (a, b, c) => `<div>${a}|${b}|${c}</div>`, group: (a, b) => `<h3>${a}</h3>${b}`, sw: (on, l, act, id, extra) => `<button data-act="${act}" aria-checked="${on}"${extra}></button>` };
  assert.equal(remoteGroup({}, ui), "", "before it is read, and in an app without it");
  const at = Date.now(), order = { at, op: "agent.type", name: evil, device: evil, times: 6 };
  const off = remoteGroup({ remote: { on: false, relays: [{ label: "Home", state: "on" }], orders: [order] } }, ui);
  assert.match(off, /remote-toggle" aria-checked="false"[\s\S]*Latest orders[\s\S]*Typed to [\s\S]*6 times/);
  assert.doesNotMatch(off, /Ready for orders|Home/, "no link is shown while it is off");
  const on = remoteGroup({ remoteBusy: true, remoteError: evil, remote: { on: true, relays: [{ label: evil, state: "old" }, { label: "Home", state: "on" }, { label: "x", state: "new-state" }], orders: [] } }, ui);
  assert.match(on, /aria-checked="true" disabled[\s\S]*older version[\s\S]*Home\|Ready for orders[\s\S]*Connecting/);
  assert.doesNotMatch(on, /Latest orders/);
  assert.doesNotMatch(on + off, /<img src=x/);
  assert.match(remoteGroup({ remote: { on: true, relays: [], orders: [] } }, ui), /No Space on a relay yet/);
  // Every action that is written down has words, in both languages.
  const { readFileSync } = await import("node:fs");
  const table = readFileSync(new URL("../src-tauri/src/remote.rs", import.meta.url), "utf8");
  const changes = [...table.matchAll(/^    Action\("([\w.]+)", "[^"]*", &\[[^\]]*\], true,/gm)].map((m) => m[1]);
  assert.ok(changes.length > 15, String(changes.length));
  for (const language of ["en", "th"]) {
    setChatLang({ settings: { language } });
    for (const op of changes) { assert.notEqual(orderText({ op, name: "Molt" }), op, op); assert.doesNotMatch(orderText({ op }), /undefined|null/, op); }
  }
  setChatLang({});
}
console.log("remote control ok");
