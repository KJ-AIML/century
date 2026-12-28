// Four small items: move and send back from a card's menu (task-menu.js), one line for each of our
// words (words.js), the app size (app-size.js) and the first-day list (first-day.js).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const { APP_SIZES, appSizeOf, fitZoom, sizeKey, stepSize } = await import("../ui/app-size.js");
const { agentsTalked, firstDayCard, firstDayMark, markFirstDay } = await import("../ui/first-day.js");
const { sendBackTo, taskBackDialog } = await import("../ui/ready-check.js");
globalThis.window = { localStorage: globalThis.localStorage };
const read = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8");

// ---------- app size ----------
assert.deepEqual(APP_SIZES, [90, 100, 110, 125, 150]);
assert.equal(appSizeOf("125"), 125);
assert.equal(appSizeOf(900), 100, "a damaged setting is 100%");
assert.deepEqual([stepSize(100, 1), stepSize(150, 1), stepSize(90, -1), stepSize(125, 0)], [110, 150, 90, 100]);
assert.equal(fitZoom(150, 1360), 1.5);
assert.equal(fitZoom(150, 1050), 1.25, "a narrow window zooms less");
assert.equal(fitZoom(150, 840), 1, "never below 100% because of the window");
assert.equal(fitZoom(90, 840), 0.9);
const key = (code, k, more = {}) => ({ code, key: k, metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...more });
assert.equal(sizeKey(key("Equal", "="), true), 1);
assert.equal(sizeKey(key("Equal", "+", { shiftKey: true }), true), 1);
assert.equal(sizeKey(key("Minus", "ข"), true), -1, "the physical key counts on a Thai layout");
assert.equal(sizeKey(key("Digit0", "0"), true), 0);
assert.equal(sizeKey(key("Digit0", "0"), false), null, "the Windows key is not Ctrl");
assert.equal(sizeKey(key("Minus", "-", { metaKey: false, ctrlKey: true }), false), -1);
assert.equal(sizeKey(key("Minus", "-", { metaKey: false, ctrlKey: true }), true), null, "Ctrl+- stays the terminal's on a Mac");
assert.equal(sizeKey(key("KeyK", "k"), true), null);
assert.ok(JSON.parse(read("src-tauri/capabilities/desktop.json")).permissions.includes("core:webview:allow-set-webview-zoom"), "the window may zoom");
for (const name of ["inner-size", "scale-factor"]) assert.ok(read("src-tauri/capabilities/desktop.json").includes("core:window:allow-" + name), "the window's width is readable");

// ---------- first-day list ----------
const w = { id: "w", name: "Shop", path: "/shop" }, s = { spacesList: [] };
const crab = { id: "a", name: "Crab", provider: "Claude" }, hussle = { id: "b", name: "Hussle <x>", provider: "Codex" };
const card = (agents, messages = [], cards = [], state = s) => firstDayCard(state, w, agents, cards, messages);
assert.match(card([]), /0 \/ 4[\s\S]*data-act="new-session"/);
const one = card([crab]);
assert.match(one, /1 \/ 4/);
assert.match(one, /Crab · Claude/);
assert.equal(one.match(/data-act="new-session"/g).length, 1, "only the next step has its button");
const two = card([crab, hussle]);
assert.match(two, /2 \/ 4[\s\S]*Hussle &lt;x&gt;[\s\S]*“@Crab ask @Hussle &lt;x&gt; to check this”[\s\S]*data-act="open-group-chat"/);
assert.match(card([crab, hussle], [], [{ id: "g", title: "#general" }]), /data-act="task" data-id="g"[\s\S]*Open #general|Open #general/);
assert.match(card([crab], [], [], { spacesList: [{ id: "sp" }] }), /2 \/ 4[\s\S]*Connected through a Space/);
assert.equal(card([crab], [], Array.from({ length: 11 }, (_, i) => ({ id: "c" + i, title: "x" }))), "", "a project with many cards is not new");
assert.equal(card([]), "", "and it stays away when cards are archived later");
store.clear();
assert.equal(card([], [], [], { ...s, data: { archivedTasks: Array.from({ length: 11 }, () => ({ workspaceId: "w" })) } }), "", "archived cards count");
store.clear();
assert.equal(firstDayCard(s, { ...w, sample: true }, [], [], []), "");
const ids = [crab, hussle];
assert.equal(agentsTalked([{ id: "1", sessionId: null, recipientId: "a" }, { id: "2", sessionId: "a", replyTo: "1" }], ids), false, "the owner's own posts do not count");
assert.equal(agentsTalked([{ id: "1", sessionId: "a", recipientId: "a" }], ids), false);
assert.equal(agentsTalked([{ id: "1", sessionId: "a" }, { id: "2", sessionId: "b", replyTo: "1" }], ids), true);
assert.equal(agentsTalked([{ id: "1", sessionId: "a", body: "@Hussle <x> please check" }], ids), true, "a tag counts");
assert.equal(agentsTalked([{ id: "1", sessionId: "a", body: "I am @Crab" }], ids), false);
assert.equal(card([crab, hussle], [{ id: "1", sessionId: "a", recipientId: "b" }]), "", "complete: the list goes away");
assert.equal(firstDayMark("w"), "done");
assert.equal(card([]), "", "and does not come back");
markFirstDay("v", "hidden");
assert.deepEqual([firstDayMark("w"), firstDayMark("v"), firstDayMark("z")], ["done", "hidden", ""]);
store.set("century-first-day", "[broken");
assert.equal(firstDayMark("w"), "", "a damaged setting does not break Home");

// ---------- send back ----------
const data = {
  sessions: [crab], tasks: [{ id: "t" }], review: [{ taskId: "t", title: "Card", workspaceId: "w", stage: "review", sessionId: "a" }],
  projectStages: ["open", "review", "done"].map((stage, position) => ({ workspaceId: "w", stage, label: stage, position, done: stage === "done" })),
};
assert.equal(sendBackTo(data, "t").back.stage, "open");
assert.equal(sendBackTo(data, "t").agent.name, "Crab");
assert.equal(sendBackTo(data, "none"), null);
assert.match(taskBackDialog({ data, dialog: { id: "t", title: "Card <1>" } }), /Send back to Crab[\s\S]*Card &lt;1&gt;[\s\S]*data-form="check-back" data-id="t"/);
assert.match(taskBackDialog({ data: { ...data, review: [] }, dialog: { id: "t", title: "Card" } }), /no longer waiting/);

const { setChatLang } = await import("../ui/chat-th.js");
setChatLang({ settings: { language: "th" } });
assert.match(taskBackDialog({ data, dialog: { id: "t", title: "Card" } }), /ส่งกลับให้ Crab[\s\S]*การ์ดจะกลับไปที่ รอทำ/, "the column has its Thai name");
setChatLang({});

// ---------- one thing, one name ----------
for (const f of ["board", "chat-th", "dialogs", "home", "views", "right-panel", "examples", "workbench"])
  assert.ok(!read(`ui/${f}.js`).includes("ผู้ร่วมงาน"), f + ".js says เอเจนต์");

// ---------- in Chrome ----------
const { startApp } = await import("./visual/app-page.mjs");
const app = await startApp();
if (!app) console.log("SKIP small-four in Chrome: set CHROME_PATH");
else try {
  const spy = `(() => { const core = window.__TAURI__.core, real = core.invoke; window.calls = [];
    core.invoke = (name, p) => { window.calls.push([p?.op, p?.payload]); return p?.op === "message.post" ? Promise.resolve({ id: "x" }) : real(name, p); }; })()`;
  const calls = (op) => `window.calls.filter(([o]) => o === ${JSON.stringify(op)}).map(([, p]) => p)`;
  const flow = async () => {
    const p = await app.open({ kind: "local", rich: "back", view: { view: "desk", workspaceId: "ws1" } });
    await p.until(p.q('#nav [data-view="board"]'), "the sidebar");
    await p.run(spy);
    await p.click('#nav [data-view="board"]');
    // Move from the menu.
    await p.click('#page .bd-card[data-id="t2"] [data-task-more]');
    await p.until(p.q(".task-menu"), "the card menu");
    assert.equal(await p.run('document.querySelectorAll(".task-menu [data-task-move]").length'), 4);
    assert.equal(await p.run('document.querySelector(".task-menu [aria-checked=true]").dataset.taskMove'), "todo");
    assert.equal(await p.run('document.querySelector(".task-menu [data-task-back]")'), null, "nothing to send back");
    await p.click('.task-menu [data-task-move="in_progress"]');
    await p.until('document.querySelector(\'#page .bd-card[data-id="t2"]\')?.dataset.stage === "in_progress"', "the card in its new column");
    assert.deepEqual(await p.run(calls("task.move")), [{ taskId: "t2", stage: "in_progress" }]);
    await p.until(p.q(".bd-toast [data-bd-undo]"), "Undo");
    await p.click(".bd-toast [data-bd-undo]");
    await p.until('document.querySelector(\'#page .bd-card[data-id="t2"]\')?.dataset.stage === "todo"', "the card back after Undo");
    // From the sidebar with no board on screen: Undo puts it back in its place, by key too.
    await p.click('#nav [data-view="overview"]');
    await p.until(p.q("#page .hm") + " && !" + p.q("#page .bd"), "Home");
    await p.run("window.calls.length = 0");
    await p.run(`document.querySelector('#rail-tasks .rail-task[data-id="t2"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 90, clientY: 300 }))`);
    await p.click('.task-menu [data-task-move="done"]');
    await p.until(p.q("#board-toasts [data-bd-undo]"), "Undo on Home");
    await p.run('document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "z", code: "KeyZ", metaKey: true, bubbles: true, cancelable: true }))');
    await p.until(calls("task.move") + ".length === 2", "Undo by key");
    const [, undone] = await p.run(calls("task.move"));
    assert.equal(undone.stage, "todo");
    assert.ok("before" in undone, "Undo knows the card's old place");
    await p.click('#nav [data-view="board"]');
    // Send back from the menu: the note goes to the agent.
    await p.click('#page .bd-card[data-id="t3"] [data-task-more]');
    await p.click(".task-menu [data-task-back]");
    await p.until('document.activeElement?.id === "task-back-note"', "focus in the note");
    await p.type("#task-back-note", "Use the new token names");
    await p.run("window.calls.length = 0");
    await p.click('#modal button[type="submit"]');
    await p.until(calls("message.post") + ".length", "the note");
    assert.deepEqual(await p.run(calls("task.move")), [{ taskId: "t3", stage: "in_progress", fromStage: "review" }]);
    assert.deepEqual(await p.run(calls("message.post")), [{ taskId: "t3", body: "Use the new token names", kind: "question", recipientId: "s2" }]);
    await p.until('!document.querySelector("#modal").open', "the dialog closed");
    await p.done();
  };
  const size = async () => {
    const p = await app.open({ kind: "local", view: { view: "desk", workspaceId: "ws1" } });
    await p.until(p.q('#nav [data-view="board"]'), "the sidebar");
    await p.run("window.zooms = []; window.__TAURI__.webview = { getCurrentWebview: () => ({ setZoom: async (z) => { window.zooms.push(z); } }) }; window.__TAURI__.window = { getCurrentWindow: () => ({ innerSize: async () => ({ width: (window.fake || 1400) * 2, height: 1600 }), scaleFactor: async () => 2 }) }; 0");
    const press = (code, key) => p.run(`document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "${code}", key: "${key}", metaKey: true, bubbles: true, cancelable: true }))`);
    await press("Equal", "="); await press("Equal", "="); await press("Equal", "=");
    await p.until("window.zooms.at(-1) === 1.5", "150%");
    await p.until('document.documentElement.style.getPropertyValue("--app-zoom") === "1.5"', "the zoom in CSS");
    assert.equal(await p.run('JSON.parse(localStorage.getItem("century-user-settings") || Object.entries(localStorage).find(([, v]) => v.includes("appSize"))[1]).appSize'), 150);
    await p.run('window.fake = 1050; window.dispatchEvent(new Event("resize"))');
    await p.until("window.zooms.at(-1) === 1.25", "less zoom in a narrow window");
    await p.click('[data-act="nav"][data-view="settings"]');
    await p.click('#page [data-act="settings-page"][data-id="appearance"]');
    await p.until('document.querySelector("#page").textContent.includes("too narrow for 150%")', "why it is smaller");
    // Two quick changes while a slow zoom is running end on the last one, on screen and in CSS.
    await p.run("window.fake = 1400; window.__TAURI__.webview.getCurrentWebview = () => ({ setZoom: (z) => new Promise((r) => setTimeout(() => { window.zooms.push(z); r(); }, window.zooms.length % 2 ? 10 : 120)) }); 0");
    await press("Minus", "-"); await press("Minus", "-"); await press("Minus", "-");
    await p.until('window.zooms.at(-1) === 1 && document.documentElement.style.getPropertyValue("--app-zoom") === "1"', "the last size");
    await press("Equal", "=");
    await p.until("window.zooms.at(-1) === 1.1", "110%");
    await press("Digit0", "0");
    await p.until("window.zooms.at(-1) === 1", "⌘0");
    await p.done();
  };
  await Promise.all([flow(), size()]);
} finally { await app.stop(); }
console.log("small-four ok");
