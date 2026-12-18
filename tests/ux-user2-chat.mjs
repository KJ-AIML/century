// Blind first-time-user test 2 (docs/team/2026-12-11-blind-user2-report.md), items 10, 12, 13:
//   #13 the chat lands at the newest posts and follows new replies (or shows "New messages"),
//   #12 the Space setup summary shows the typed agent name, and picking a tool keeps it,
//   #10 the device that creates a channel joins it with its own agents; another device's agents
//       are listed in the members dialog with "Ask <device> to add it".
//
//   node tests/ux-user2-chat.mjs                     # render and logic checks
//   CHROME_PATH=... node tests/ux-user2-chat.mjs     # also scrolls a real conversation in headless Chrome
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { resolve, extname, sep, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { followDecision, nearBottom } from "../ui/chat-follow.js";
import { spaceSetup, isAutoAgentName, namesAfterToolPick, summaryAgentName, deviceTag } from "../ui/first-run.js";
import { creatorAgents } from "../ui/spaces.js";
import { dialogContent, otherDeviceAgents, askDeviceNote } from "../ui/dialogs.js";
import { drawer } from "../ui/views.js";
import { setChatLang } from "../ui/chat-th.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (p) => readFileSync(resolve(HERE, "..", p), "utf8").replace(/\r\n/g, "\n");

// ---------- #13: follow decisions ----------
const fresh = { taskId: "", lastId: "", near: true, pinned: true, unseen: false };
let r = followDecision(fresh, { taskId: "t1", lastId: "m6", loaded: false });
assert.equal(r.action, "none", "nothing until the thread is loaded");
r = followDecision(fresh, { taskId: "t1", lastId: "m6", loaded: true });
assert.equal(r.action, "land", "opening a conversation lands at its newest posts (or its unread divider)");
r = followDecision(fresh, { taskId: "t1", lastId: "m6", loaded: true, jumping: true });
assert.equal(r.action, "none", "a jump to one post (search, Go to message) keeps its own target");
assert.equal(r.memory.pinned, false, "and a later paint does not pull it back to the bottom");
let m = { taskId: "t1", lastId: "m6", near: true, pinned: true, unseen: false };
r = followDecision(m, { taskId: "t1", lastId: "m7", loaded: true });
assert.equal(r.action, "bottom", "a new reply while you read the bottom scrolls into view");
r = followDecision({ ...m, near: false, pinned: false }, { taskId: "t1", lastId: "m7", loaded: true });
assert.deepEqual([r.action, r.memory.unseen], ["show", true], "reading further up: keep the place, show New messages");
r = followDecision(r.memory, { taskId: "t1", lastId: "m7", loaded: true });
assert.deepEqual([r.action, r.memory.unseen], ["keep", true], "the button stays until you go down");
r = followDecision({ ...m, near: false, pinned: false }, { taskId: "t1", lastId: "m6", loaded: true });
assert.equal(r.action, "keep", "Load earlier messages (same newest post) keeps the place");
r = followDecision(m, { taskId: "t2", lastId: "n3", loaded: true });
assert.equal(r.action, "land", "switching to another channel lands at its newest posts, not the top");
r = followDecision(m, { taskId: "", lastId: "", loaded: false });
assert.deepEqual([r.action, r.memory.taskId], ["none", ""], "closing the conversation forgets it, so reopening lands again");
assert.equal(nearBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 560 }), true);
assert.equal(nearBottom({ scrollHeight: 1000, clientHeight: 400, scrollTop: 100 }), false);

// The button: tokens-only CSS, Thai label, aria-label, data-act; hidden until needed.
const sess = [{ id: "s1", workspaceId: "w", name: "Jackal", provider: "Codex", mode: "managed", status: "ready", taskId: "t" }];
const convState = (lang) => ({ workspaceId: "w", view: "desk", taskId: "t", threadFor: "t", thread: [], settings: { language: lang },
  data: { workspaces: [{ id: "w", name: "W", path: "/w" }], sessions: sess, tasks: [{ id: "t", workspaceId: "w", title: "Card", stage: "open" }],
    participants: [{ taskId: "t", sessionId: "s1" }], projectStages: [], requests: [], inputs: [], messages: [] } });
for (const lang of ["en", "th"]) {
  const s = convState(lang);
  setChatLang(s);
  const html = drawer(s, s.data.tasks[0]);
  const btnHtml = html.match(/<button[^>]*data-act="chat-jump"[^>]*>.*?<\/button>/)?.[0] || "";
  assert.ok(btnHtml, "the conversation has the New messages button");
  assert.match(btnHtml, / hidden /, "hidden until a post arrives while you read further up");
  assert.match(btnHtml, lang === "th" ? /aria-label="ไปที่ข้อความล่าสุด"/ : /aria-label="Jump to the newest messages"/);
  assert.match(btnHtml, lang === "th" ? /<span>ข้อความใหม่<\/span>/ : /<span>New messages<\/span>/);
  assert.ok(html.indexOf("chat-jump-dock") > html.indexOf('id="thread"'), "the dock sits after the thread, inside the scroller");
}
setChatLang({ settings: {} });
const css = read("ui/notify.css");
const jumpCss = css.slice(css.indexOf("#sheet .chat-jump-dock"));
assert.ok(jumpCss.length > 10);
assert.ok(!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(jumpCss), "tokens only");
const appJs = read("ui/app.js");
assert.match(appJs, /patch\(\$\("sheet"\), drawer\(state, t\), \(sheet\) => \{ keepThread\(sheet, shown\); paintThread\(false\); \}\);[\s\S]{0,200}chatFollow\.after\(\);\s+focusThreadPost\(t\.id\);/,
  "follow runs after the sheet's scroll restore and before a jump to one post");
assert.match(appJs, /chatFollow\.after\(\);\n\s+if \(focus\) focusThreadPost\(t\.id\);/);
assert.match(appJs, /if \(action === "chat-jump"\) \{\n\s+chatFollow\.jump\(\);/);

// ---------- #12: the setup summary follows the typed name; a typed name survives a tool pick ----------
const sp = { id: "sp", name: "Siam Dev", icon: "SD", wsFolderName: "siam-ws" };
const detail = { space: sp, channels: [{ id: "g", name: "general", kind: "chat" }], devices: [] };
const d4 = (extra) => ({ type: "space-onboard", spaceId: "sp", step: 4, detail, agentMode: "clean", provider: "Codex", agentName: "Codex-SD", agentNameAuto: "Codex-SD", folders: {}, channelIds: {}, tools: [], ...extra });
let html = spaceSetup({ settings: {}, data: { sessions: [] } }, d4({ agentName: "WinBot" }));
assert.match(html, /<dd class="sw-agent">.*<span data-so-live="agentName">WinBot<\/span> · Codex/s, "the Summary shows the typed name");
assert.match(html, /data-so-input="agentName" value="WinBot"/);
html = spaceSetup({ settings: { language: "th" }, data: { sessions: [] } }, d4({ agentName: "" }));
// UX user 3: the default name is the tool and the device ("Codex-Mac"), not the Space icon.
const tag = deviceTag();
assert.match(html, new RegExp(`<span data-so-live="agentName">Codex-${tag}</span>`), "an empty field shows the name setup will use");
assert.match(html, /data-so-input="agentName" value=""/, "a cleared field stays empty instead of refilling");
assert.equal(summaryAgentName({ agentName: "  WinBot " }, "Codex", sp), "WinBot");
assert.equal(isAutoAgentName("Codex-SD", d4()), true);
assert.equal(isAutoAgentName("Claude-SD-2", d4()), true);
assert.equal(isAutoAgentName("WinBot", d4()), false);
assert.deepEqual(namesAfterToolPick(d4({ agentName: "WinBot" }), "Claude", []), { agentName: "WinBot", agentNameAuto: "Codex-SD" }, "a typed name stays");
assert.deepEqual(namesAfterToolPick(d4(), "Claude", []), { agentName: `Claude-${tag}`, agentNameAuto: `Claude-${tag}` }, "the default follows the tool");
assert.deepEqual(namesAfterToolPick(d4({ agentName: "" }), "Claude", [{ name: `Claude-${tag}` }]).agentName, `Claude-${tag}-2`, "still unique");
assert.equal(isAutoAgentName("Codex-Mac", d4()), true);
assert.equal(isAutoAgentName("Grok-PC-3", d4()), true);
assert.deepEqual(namesAfterToolPick(d4({ agentName: `Codex-${tag}` }), "Pi", []).agentName, `Pi-${tag}`, "a device default follows the tool too");
assert.match(appJs, /Object\.assign\(state\.dialog, namesAfterToolPick\(state\.dialog, id, state\.data\?\.sessions\)\);/);
assert.match(appJs, /querySelectorAll\('\[data-so-live="agentName"\]'\)\) live\.textContent = name;/, "typing updates the Summary (textContent, no HTML)");

// ---------- #10: the creating device joins its new channel with its own agents ----------
const spData = (extra = {}) => ({ sessions: [
    { id: "a", name: "Claude-SD", provider: "Claude", workspaceId: "sw", mode: "managed", createdAt: 2 },
    { id: "b", name: "Helper", provider: "Codex", workspaceId: "sw", mode: "managed", createdAt: 3 },
    { id: "o", name: "Elsewhere", provider: "Codex", workspaceId: "other", mode: "linked", createdAt: 9 },
    { id: "p", name: "WinBot", provider: "Codex", workspaceId: "sw", mode: "managed", roomPeer: { device: "PC", platform: "win32" } },
  ], participants: [{ taskId: "tg", sessionId: "a" }, { taskId: "tg", sessionId: "p" }], ...extra });
const spDetail = { space: { id: "sp", name: "Siam Dev" }, local: { workspaceId: "sw" },
  channels: [{ id: "g", name: "general", kind: "chat" }, { id: "r", name: "release", kind: "chat" }, { id: "bd", name: "task-board", kind: "board" }],
  localChannels: [{ channelId: "g", localTaskId: "tg", kind: "chat" }],
  devices: [{ deviceName: "Mac", agents: [{ name: "Claude-SD", provider: "Claude" }] }, { deviceName: "PC", agents: [{ name: "WinBot", provider: "Codex" }, { name: "PcHelper", provider: "Claude" }] }] };
assert.deepEqual(creatorAgents({ data: spData() }, spDetail), ["a"], "this device's agents in #general, never another device's");
assert.deepEqual(creatorAgents({ data: spData({ participants: [] }) }, spDetail), ["b"], "else the newest agent in the Space's folder");
assert.deepEqual(creatorAgents({ data: spData() }, { ...spDetail, local: null }), [], "a device that is not set up joins nothing");
assert.match(appJs, /creatorAgents\(state, detailNow\)[\s\S]{0,400}invoke\("desktop\.spaceJoinChannel", \{ spaceId, channelId: ch\.id, sessionId \}\)/,
  "Create channel reuses the 1-click join");
assert.match(appJs, /if \(joined\.length\) await refresh\(\);\n\s+await loadSpaceDetail\(spaceId, \{ selectChannel: ch\?\.id \|\| "" \}\);/, "then lands in the channel");

// The members dialog names the device for agents that are added there, with Ask <device>.
const memberState = (lang, dialog = {}) => ({ workspaceId: "sw", view: "desk", taskId: "tr", settings: { language: lang },
  spaceDetail: spDetail,
  data: { ...spData(), workspaces: [{ id: "sw", name: "siam-ws", path: "/x" }], tasks: [{ id: "tr", workspaceId: "sw", title: "#release · Siam Dev", stage: "open" }],
    participants: [{ taskId: "tr", sessionId: "a" }, { taskId: "tr", sessionId: "p" }],
    localSpaces: { channels: [{ localTaskId: "tr", kind: "chat", spaceId: "sp", channelId: "r" }] }, teamLinks: [], teamRelay: {} },
  dialog: { type: "members", id: "tr", ...dialog } });
assert.deepEqual(otherDeviceAgents(memberState("en"), { spaceId: "sp" }, new Set(["a", "p"])), [{ name: "PcHelper", provider: "Claude", device: "PC" }],
  "only another device's agents not in the channel yet");
html = dialogContent(memberState("en"));
assert.match(html, /Agents of PC can only be added on that device: open this channel there and press Add, or press Ask below/);
assert.match(html, /<h3 class="member-sub">Agents on other devices<\/h3>/);
assert.match(html, /role="listitem" aria-label="PcHelper · Claude · on PC"/);
assert.match(html, /data-act="ask-device-add" data-id="PcHelper"[^>]*data-task="tr" data-device="PC" aria-label="Ask PC to add PcHelper"/);
assert.match(html, />Ask PC to add it</);
html = dialogContent(memberState("th"));
assert.match(html, /ขอให้ PC เพิ่ม/);
assert.match(html, /เอเจนต์บนเครื่องอื่น/);
html = dialogContent(memberState("en", { asked: { PcHelper: true } }));
assert.match(html, /<span class="member-asked" role="status">Asked<\/span>/);
assert.ok(!/data-act="ask-device-add"/.test(html));
// Values from the relay are escaped.
const evil = memberState("en");
evil.spaceDetail = { ...spDetail, devices: [{ deviceName: '<img src=x onerror=1>', agents: [{ name: '"><b>x', provider: "Pi" }] }] };
html = dialogContent(evil);
assert.ok(!/<img src=x/.test(html) && !/"><b>x/.test(html), "device and agent names are escaped");
assert.equal(askDeviceNote(false, { agent: "PcHelper", device: "PC", channel: "release" }),
  'Request for PC: please add PcHelper to #release. On PC, open #release, press Add (next to "In this channel"), then Add next to PcHelper.');
assert.ok(!askDeviceNote(true, { agent: "A", device: "PC", channel: "r" }).includes("@"), "no @, so no agent is woken by the request");
assert.match(appJs, /if \(action === "ask-device-add"\) \{[\s\S]{0,700}invoke\("message\.post", \{taskId, kind:"note", body:askDeviceNote/);

// ---------- #13 in a real window: land, follow, keep the place, New messages ----------
if (!process.env.CHROME_PATH) {
  console.log("ux-user2-chat: render checks passed (set CHROME_PATH for the scroll checks)");
  process.exit(0);
}
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const UI = resolve(HERE, "../ui");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
const server = await new Promise((ok) => {
  const srv = createServer((req, res) => {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
    if (!(file.startsWith(UI + sep)) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream", "cache-control": "no-store" });
    res.end(readFileSync(file));
  });
  srv.listen(0, "127.0.0.1", () => ok(srv));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await launch();
const errors = [];
try {
  const page = await browser.newPage();
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 880, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "space", theme: "dark", platform: "macos", rich: true, chanMode: "on",
    view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" } }) });
  // A long #general: 40 more posts before the window opens.
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `for (let i = 0; i < 40; i++) window.__threadPush('t1', { id: 'x' + i, seq: 10 + i, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note', body: 'Earlier post ' + i + ' with enough words to take a line or two in the channel.', createdAt: Date.now() - (60 - i) * 60000 });` });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  const until = async (expr, ms = 4000) => { for (let t = 0; t < ms; t += 100) { if (await page.evaluate(expr)) return true; await sleep(100); } return false; };
  assert.ok(await until(`!!document.querySelector('#thread [data-message="x39"]')`), "#general opens with its posts");
  await sleep(400);
  const gap = `(() => { const el = document.querySelector('#sheet .sheet-scroll'); return el.scrollHeight - el.clientHeight - el.scrollTop; })()`;
  const tall = await page.evaluate(`(() => { const el = document.querySelector('#sheet .sheet-scroll'); return el.scrollHeight > el.clientHeight + 400; })()`);
  assert.ok(tall, "the channel is longer than the window");
  assert.ok((await page.evaluate(gap)) <= 4, "opening the channel lands at the newest post, not the top of history");
  const push = (id, body) => page.evaluate(`window.__threadPush('t1', { id: '${id}', seq: ${Date.now() % 100000}, taskId: 't1', author: 'Molt', sessionId: 's2', recipientId: null, replyTo: null, kind: 'note', body: '${body}', createdAt: Date.now() }); window.__listeners['century-changed']();`);
  const hidden = `document.querySelector('#sheet .chat-jump').hidden`;
  // At the bottom: a new reply scrolls into view.
  await push("r1", "Reply one: at the bottom it scrolls into view.");
  assert.ok(await until(`!!document.querySelector('#thread [data-message="r1"]')`), "the reply arrives");
  await sleep(200);
  assert.ok((await page.evaluate(gap)) <= 4, "reading the bottom: the new reply scrolls into view");
  assert.equal(await page.evaluate(hidden), true, "no New messages button when you saw it");
  // Read further up: keep the place, show New messages.
  await page.evaluate(`document.querySelector('#sheet .sheet-scroll').scrollTop = 200`);
  await sleep(250);
  await push("r2", "Reply two: you were reading further up.");
  assert.ok(await until(`!!document.querySelector('#thread [data-message="r2"]')`));
  await sleep(200);
  assert.equal(await page.evaluate(`document.querySelector('#sheet .sheet-scroll').scrollTop`), 200, "your place is kept");
  assert.equal(await page.evaluate(hidden), false, "New messages shows");
  const visible = await page.evaluate(`(() => { const b = document.querySelector('#sheet .chat-jump').getBoundingClientRect(), s = document.querySelector('#sheet .sheet-scroll').getBoundingClientRect(); return b.height > 0 && b.top >= s.top && b.bottom <= s.bottom; })()`);
  assert.ok(visible, "the button floats inside the conversation");
  await page.evaluate(`document.querySelector('#sheet .chat-jump').click()`);
  await sleep(250);
  assert.ok((await page.evaluate(gap)) <= 4, "New messages scrolls to the newest post");
  assert.equal(await page.evaluate(hidden), true, "and hides");
  // Scrolling down yourself hides it too.
  await page.evaluate(`document.querySelector('#sheet .sheet-scroll').scrollTop = 0`);
  await sleep(250);
  await push("r3", "Reply three.");
  assert.ok(await until(`${hidden} === false`), "New messages shows again");
  await page.evaluate(`(() => { const el = document.querySelector('#sheet .sheet-scroll'); el.scrollTop = el.scrollHeight; })()`);
  assert.ok(await until(`${hidden} === true`), "reaching the bottom yourself hides it");
  assert.deepEqual(errors, [], "no page errors");
  console.log("ux-user2-chat: render checks and scroll checks passed");
} finally {
  await browser.close();
  server.close();
}
