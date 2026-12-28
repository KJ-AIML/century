// The Taskboard (ui/all-boards.js): one board of every Space's cards and this computer's own, and
// a move on it (needs CHROME_PATH for the clicks; the rest runs without).
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { allBoards, allCards, boardPlace, hasTaskboard, stageFor } from "../ui/all-boards.js";
import { collaborationBoard } from "../ui/board.js";

const X = `<img src=x onerror="alert(1)">`;
const flow = [{ stage: "open", label: "Open", position: 0 }, { stage: "in_progress", label: "Doing", position: 1 }, { stage: "review", label: "Review", position: 2 }, { stage: "done", label: "Done", position: 3, done: true }];
const own = [{ workspaceId: "w2", stage: "todo", label: "To do", position: 0 }, { workspaceId: "w2", stage: "building", label: "Building", position: 1 }, { workspaceId: "w2", stage: "shipped", label: "Shipped", position: 2, done: true }];
const state = (more = {}) => ({
  settings: { language: "en", userName: "KJ" }, workspaceId: "w1", boardPlace: "all",
  spacesList: [{ id: "sa", name: "Century", color: "coral" }, { id: "sb", name: "Loom " + X, color: X }, { id: "sc", name: "Slow" }],
  boards: {
    sa: { detail: { space: { id: "sa" }, cardActivity: 1, boardCards: [{ id: "c1", title: "One " + X, body: X, stage: "open", updatedAt: 5, notes: 2 }, { id: "c2", title: "Two", stage: "review", assignee: "Molt", assigneeId: "s2", updatedAt: 9 }], devices: [{ deviceName: "PC", agents: [{ id: "s2", name: "Molt", provider: "Claude" }] }] } },
    sb: { detail: { space: { id: "sb" }, boardCards: [{ id: "c3", title: "Three", stage: "done", updatedAt: 1 }], devices: [] }, error: "Relay unreachable " + X },
  },
  data: {
    workspaces: [{ id: "w1", name: "App" }, { id: "w2", name: "Site" }, { id: "sample", name: "S", sample: true }],
    tasks: [{ id: "t1", workspaceId: "w1", title: "#general", stage: "open" }, { id: "t2", workspaceId: "w1", title: "Local", stage: "in_progress", updatedAt: 3 }, { id: "t3", workspaceId: "w2", title: "Page", stage: "shipped", updatedAt: 2 }, { id: "t4", workspaceId: "sample", title: "Sample", stage: "open" }],
    localSpaces: { channels: [{ spaceId: "sa", localTaskId: "t1" }] }, sessions: [], requests: [], inputs: [], projectStages: own,
  }, ...more,
});

// Every card once; a channel's conversation and the sample project are not work on a board.
const cards = allCards(state());
assert.deepEqual(cards.map((c) => c.id), ["c2", "c1", "t2", "t3", "c3"]);
assert.deepEqual(cards.map((c) => [c.home, c.stage]), [["sa", "review"], ["sa", "open"], ["mac", "in_progress"], ["mac", "done"], ["sb", "done"]]);
// A project with its own stages: columns and back.
assert.equal(stageFor(state(), "w2", "done"), "shipped");
assert.equal(stageFor(state(), "w2", "review"), "");

// Places: without a Space the project's board stays as it was.
assert.equal(hasTaskboard({ data: {}, spacesList: [] }), false);
assert.equal(boardPlace({ data: {}, spacesList: [], boardPlace: "all" }), "project");
assert.equal(boardPlace(state({ boardPlace: "gone" })), "all");
// Board opens the open project's own board, as before; without a project there is only the whole one.
assert.equal(boardPlace(state({ boardPlace: undefined })), "project");
assert.equal(boardPlace(state({ boardPlace: undefined, workspaceId: "" })), "all");
assert.equal(boardPlace(state({ boardPlace: "sb" })), "sb");

const html = allBoards(state());
assert.ok(!/<img src=x/i.test(html), "relay text stays text");
assert.ok(!html.includes(`data-color="&lt;`), "an unknown colour is dropped");
assert.match(html, /data-act="ab-place" data-id="sc"[^>]*>.*?Slow <span class="n">…/, "a Space still loading has no count");
assert.match(html, /Could not read Loom .*?Its cards may be old/s);
assert.match(html, /data-act="ab-open" data-place="sa" data-id="c1"/);
assert.match(html, /data-act="task" data-id="t2"/);
assert.match(html, /<span class="ab-who" title="on PC">.*?<strong>Molt<\/strong>/s);
// The same card as on the project's board: its buttons, its members, its latest post.
const cardOf = (page, id) => page.match(new RegExp(`<article [^>]*data-id="${id}".*?</article>`, "s"))[0];
const talk = state(); talk.data.sessions = [{ id: "s9", name: "Kite", provider: "Codex", workspaceId: "w1", taskId: "t2" }]; talk.data.messages = [{ id: "m1", taskId: "t2", seq: 1, author: "KJ", kind: "note", body: "Hello " + X }];
const plain = (h) => h.replace(/<span class="ab-place".*?<\/span><\/span>/s, "").replace(" ab-card", "").replace(/aria-(label|keyshortcuts)="[^"]*"/, "").replace(/aria-(label|keyshortcuts)="[^"]*"/, "");
const own2 = collaborationBoard(talk, { project: talk.data.workspaces[0], cards: talk.data.tasks.filter((x) => x.workspaceId === "w1"), workflow: flow, groups: new Map([["t2", talk.data.sessions]]) });
assert.equal(plain(cardOf(allBoards(talk), "t2")), plain(cardOf(own2, "t2")));
const of = (more) => [...allBoards(state(more)).matchAll(/<article [^>]*data-id="([^"]+)"/g)].map((m) => m[1]).sort();
assert.deepEqual(of({ boardPlace: "sa" }), ["c1", "c2"]);
assert.deepEqual(of({ boardPlace: "mac" }), ["t2", "t3"]);
assert.deepEqual(of({ boardPeople: "check" }), ["c2"]);
assert.match(allBoards(state({ boardPeople: "needs" })), /No cards need you/);
// The agent that holds a Space card waits for the owner: the card says so.
const asking = state(); asking.data.sessions = [{ id: "s2", name: "Molt", workspaceId: "w1", taskId: "t1" }]; asking.data.requests = [{ id: "r1", sessionId: "s2", status: "pending", label: "Run it? " + X }];
assert.match(allBoards({ ...asking, boardPeople: "needs" }), /needs-owner[^>]*data-id="c2".*?Needs you: Run it\? &lt;img/s);
assert.match(allBoards(state({ boardNew: "review" })), /<option value="review" selected>/);
const thai = allBoards(state({ settings: { language: "th" } }));
for (const words of ["ทั้งหมด", "ของฉัน", "รอตรวจ", "การ์ดใหม่"]) assert.ok(thai.includes(words), words);

if (process.env.CHROME_PATH) {
  const { launch } = await import("./visual/cdp.mjs");
  const { initScript } = await import("./visual/fixtures.mjs");
  const UI = resolve(import.meta.dirname, "../ui"), MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
  const server = createServer((q, r) => {
    const p = decodeURIComponent(new URL(q.url, "http://x").pathname), f = resolve(UI, "." + (p === "/" ? "/index.html" : p));
    if (!(f + sep).startsWith(UI + sep) || !existsSync(f) || !statSync(f).isFile()) { r.writeHead(404); return r.end(); }
    r.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream" }); r.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const browser = await launch(), page = await browser.newPage();
  const until = async (label, expr) => { for (let i = 0; i < 100; i++) { if (await page.evaluate(expr)) return; await new Promise((r) => setTimeout(r, 100)); } throw new Error("Timed out: " + label); };
  const click = (sel) => page.evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const calls = (op) => page.evaluate(`window.__sent.filter((x) => x.op === ${JSON.stringify(op)}).map((x) => x.payload)`);
  await page.send("Page.enable");
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "local", theme: "dark", platform: "mac", rich: true, chanMode: "on", detailMode: "activity", view: { view: "overview", workspaceId: "ws1" } }) +
    `;(() => { const core = window.__TAURI__.core, real = core.invoke; window.__sent = []; core.invoke = (cmd, args) => { window.__sent.push(args || {}); return real(cmd, args); }; })();` });
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await until("the sidebar", `!!document.querySelector('#nav [data-view="board"]')`);
  await click('#nav [data-view="board"]');
  const at = (id, stage) => `document.querySelector('#page .ab-card[data-id="${id}"]')?.dataset.stage === "${stage}"`;
  await until("the Space's cards", at("b1", "open"));
  // Alt+Right moves the card on its own Space.
  const key = (id) => page.evaluate(`(() => { const el = document.querySelector('#page .ab-card[data-id="${id}"]'); el.focus(); el.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true, cancelable: true })); })()`);
  await key("b1");
  await until("moved", at("b1", "in_progress"));
  await until("Undo offered", `!!document.querySelector("#board-toasts [data-bd-undo]")`);
  const move = (await calls("desktop.spaceBoardUpdate")).at(-1);
  assert.deepEqual([move.spaceId, move.cardId, move.stage, move.wasStage], ["sp1", "b1", "in_progress", "open"]);
  await click("#board-toasts [data-bd-undo]");
  await until("undone", at("b1", "open"));
  // A card of this computer moves with the project's own operation.
  await key("t2");
  await until("a local card moved", at("t2", "in_progress"));
  assert.equal((await calls("task.move")).at(-1).taskId, "t2");
  // A card opens as its page, and Back returns to the Taskboard.
  await click('#page .ab-card[data-id="card-export-0001"] .board-goal');
  await until("the card page", `!!document.querySelector('#page .cp[data-card="card-export-0001"] .cp-events')`);
  await click('#page [data-act="cp-back"]');
  await until("the Taskboard again", `document.body.dataset.screen === "board" && !!document.querySelector('#page .ab-card[data-id="card-export-0001"]')`);
  // A new card goes to the chosen Space.
  await click('#page [data-act="ab-new"]');
  await page.evaluate(`(() => { const f = document.querySelector('#page form[data-form="ab-new"]'); f.elements.title.value = "From the Taskboard"; f.elements.title.dispatchEvent(new Event("input", { bubbles: true })); f.requestSubmit(); })()`);
  await until("created", `!document.querySelector('#page form[data-form="ab-new"]')`);
  const made = (await calls("desktop.spaceBoardCreate")).at(-1);
  assert.deepEqual([made.spaceId, made.channelId, made.title, made.stage], ["sp1", "c-board", "From the Taskboard", "open"]);
  await browser.close();
  server.close();
}
console.log("all-boards: ok");
process.exit(0);
