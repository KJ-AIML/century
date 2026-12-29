// The real ui/ in headless Chrome, wired to device A's real backend: window.__TAURI__.core.invoke
// forwards `dispatch(op, payload)` to century-e2e-host over a same-origin /__invoke shim, and
// `century-changed` events come from polling the host's change counter. Ops that would open a
// native dialog are answered by the shim (e.g. workspace.pick -> a temp folder). Every op the UI
// sends is recorded; an "Unknown ... operation/action" answer or a console error fails the run.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { extname, join, resolve, sep } from "node:path";
import { launch } from "../visual/cdp.mjs";
import { repoRoot, waitFor } from "./lib.mjs";
import { agentWorkUi } from "./agent-work-flows.mjs";

const UI = join(repoRoot, "ui");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".woff2": "font/woff2", ".json": "application/json", ".ico": "image/x-icon" };

export function serve(device) {
  const server = createServer(async (req, res) => {
    try {
      if (req.method === "POST" && req.url === "/__invoke") {
        let body = "";
        for await (const chunk of req) body += chunk;
        const up = await fetch(device.base + "/invoke", { method: "POST", headers: { "content-type": "application/json" }, body });
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(await up.text());
      }
      if (req.url === "/__changes") {
        const up = await fetch(device.base + "/changes");
        res.writeHead(200, { "content-type": "application/json" });
        return res.end(await up.text());
      }
      const path = resolve(UI, "." + decodeURIComponent(new URL(req.url, "http://x").pathname.replace(/\/$/, "/index.html")));
      if (!path.startsWith(UI + sep)) throw new Error("outside ui/");
      res.writeHead(200, { "content-type": TYPES[extname(path)] || "application/octet-stream" });
      res.end(readFileSync(path));
    } catch {
      res.writeHead(404);
      res.end();
    }
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r(server)));
}

export const bridge = (pickDir) => `(() => {
  const calls = [];
  window.__e2e = { calls };
  // Native dialogs: answered here so the host never opens a window on the owner's screen.
  const DIALOGS = {
    "workspace.pick": () => ${JSON.stringify(pickDir)},
    "file.pick": () => null, "quotas.pickDir": () => ({ path: null }),
    // The desktop shell answers this one (lib.rs), not the backend.
    "desktop.updateStatus": () => ({}),
    "desktop.teamInvite": () => false, "desktop.teamJoin": () => false, "desktop.voiceTyping": () => true,
  };
  async function invoke(cmd, args) {
    if (cmd !== "dispatch") throw "Unknown Tauri command " + cmd;
    const { op, payload } = args || {};
    const row = { op, payload, ok: true };
    calls.push(row);
    if (DIALOGS[op]) return DIALOGS[op](payload);
    const res = await fetch("/__invoke", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, payload: payload ?? {} }) });
    const answer = await res.json();
    if (!answer.ok) { row.ok = false; row.error = answer.error; throw answer.error; }
    return answer.value;
  }
  const listeners = [];
  let seen = -1;
  setInterval(async () => {
    try {
      const { changes } = await (await fetch("/__changes")).json();
      if (seen >= 0 && changes !== seen) listeners.forEach((cb) => cb({ payload: null }));
      seen = changes;
    } catch {}
  }, 400);
  const win = { setTheme: async () => {}, isFullscreen: async () => false, isMaximized: async () => false,
    onResized: async () => () => {}, minimize: async () => {}, close: async () => {}, toggleMaximize: async () => {},
    startDragging: async () => {} };
  window.__TAURI__ = {
    core: { invoke },
    event: { listen: async (name, cb) => { if (name === "century-changed") listeners.push(cb); return () => {}; } },
    window: { getCurrentWindow: () => win },
  };
})();`;

export async function uiFlows({ relay, A, B, work }) {
  const s = {};
  const steps = [];
  const step = (name, run, opts = {}) => steps.push({ name: "ui: " + name, run, ...opts });
  let browser, page, server;
  const errors = [];
  const ev = (expr) => page.evaluate(expr);
  const q = JSON.stringify;
  const until = (label, expr, timeout = 20_000) => waitFor(label, () => ev(expr), { timeout, every: 250 });
  const click = async (sel) => {
    await until(`${sel} to appear`, `!!document.querySelector(${q(sel)})`);
    await ev(`document.querySelector(${q(sel)}).click()`);
  };
  const fill = (form, values) => ev(`(() => {
    const f = document.querySelector(${q(form)});
    if (!f) throw new Error("missing form " + ${q(form)});
    for (const [k, v] of Object.entries(${q(values)})) {
      const el = f.elements[k];
      el.value = v;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }
    f.requestSubmit();
  })()`);
  const text = (sel) => ev(`document.querySelector(${q(sel)})?.innerText || ""`);
  const spaceId = async () => (await A.invoke("desktop.spaceList")).spaces.find((x) => x.name === "Launch Crew").id;
  const detailB = async () => B.invoke("desktop.spaceDetail", { spaceId: await spaceId() });
  const channelId = async (name) => (await A.invoke("desktop.spaceDetail", { spaceId: await spaceId() })).channels.find((c) => c.name === name).id;
  const openChannel = async (name) => {
    const id = await channelId(name);
    await click(`.space-ch-btn[data-id="${id}"]`);
    await until(`#${name} active`, `!!document.querySelector('.space-ch-btn.is-active[data-id="${id}"]')`);
    return id;
  };

  step("loads against device A's real backend with no console errors", async () => {
    server = await serve(A);
    browser = await launch();
    page = await browser.newPage();
    await page.send("Runtime.enable");
    await page.send("Log.enable");
    await page.send("Page.enable");
    page.on("Runtime.consoleAPICalled", (e) => {
      if (["error", "warning"].includes(e.type)) errors.push(`console.${e.type}: ` + e.args.map((a) => a.value ?? a.description).join(" "));
    });
    page.on("Runtime.exceptionThrown", (e) => errors.push("exception: " + (e.exceptionDetails.exception?.description || e.exceptionDetails.text)));
    page.on("Log.entryAdded", (e) => { if (e.entry.level === "error") errors.push("log: " + e.entry.text + " " + (e.entry.url || "")); });
    const pickDir = join(work, "ui-picked-folder");
    mkdirSync(pickDir, { recursive: true });
    s.pickDir = pickDir;
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: bridge(pickDir) });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 880, deviceScaleFactor: 1, mobile: false });
    await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
    await until("the Space pill", `!!document.querySelector('.server-pill[data-act="select-space"]')`, 30_000);
  });

  step("opens the Space and lists every channel from the relay", async () => {
    // Earlier steps leave other Spaces on the rail: this is the one the UI steps work in.
    await click('.server-pill[data-act="select-space"][title^="Launch Crew"]');
    await until("channel list", `document.querySelectorAll('.space-ch-btn').length >= 6`);
    const names = await ev(`[...document.querySelectorAll('.space-ch-btn')].map((b) => b.innerText.trim())`);
    for (const n of ["general", "dev", "task-board", "issues", "share-resources"]) {
      assert.ok(names.some((x) => x.includes(n)), `#${n} in ${names.join(" | ")}`);
    }
  });

  step("#general shows B's message; a post from the composer reaches device B", async () => {
    await openChannel("general");
    await until("B's message in the thread", `document.querySelector('#thread')?.innerText.includes("B here, pulling now.")`);
    await fill('form[data-form="message"]', { body: "Posted from the real UI on A @Claude-B" });
    await until("the post in A's thread", `document.querySelector('#thread')?.innerText.includes("Posted from the real UI on A")`);
    const gB = (await B.invoke("snapshot")).tasks.find((t) => t.title === "#general · Launch Crew").id;
    await waitFor("UI post on B", async () =>
      (await B.invoke("task.thread", { taskId: gB })).find((m) => m.body === "Posted from the real UI on A @Claude-B"));
  });

  step("#general members drawer lists both devices and their agents (R7)", async () => {
    await openChannel("general");
    await click('#sheet [data-act="members-toggle"]');
    await until("members drawer with B's agent", `(() => { const t = document.querySelector('#members-title')?.closest('aside, section, div')?.innerText || ""; return t.includes("Claude-B") && t.includes("E2E Mac B") && t.includes("Claude-A"); })()`);
    await click('#sheet [data-act="members-toggle"]');
  });

  step("notifications: B mentions A -> unread + @mention badge on #general and a notification event (W2)", async () => {
    await openChannel("task-board");
    const general = await channelId("general");
    const gA = (await A.invoke("snapshot")).tasks.find((t) => t.title === "#general · Launch Crew").id;
    const gB = (await B.invoke("snapshot")).tasks.find((t) => t.title === "#general · Launch Crew").id;
    await B.invoke("message.post", { taskId: gB, body: "@You can you review the release notes?", kind: "note" });
    const row = `.space-ch-btn[data-id="${general}"]`;
    await until("unread + mention badge on #general", `(() => { const r = document.querySelector(${q(row)}); return r?.classList.contains("is-unread") && r.querySelector(".sb-badge")?.innerText.trim() === "@1"; })()`, 40_000);
    const note = await waitFor("a mention notification on A", async () =>
      (await A.invoke("desktop.notifyLog")).notes.find((n) => n.kind === "mention" && n.target?.taskId === gA), { timeout: 30_000 });
    assert.match(note.body, /@You can you review the release notes/);
    assert.match(note.title, /mentioned you/);
    const counts = (await A.invoke("unread.counts", { names: ["You"], taskIds: [gA] })).tasks[gA];
    assert.ok(counts.unread >= 1 && counts.mentions >= 1, JSON.stringify(counts));
    // Opening the channel shows the "New messages" divider and marks it read.
    await click(row);
    await until("new messages divider", `!!document.querySelector('#thread .chat-new')`);
    await waitFor("#general read on A", async () => (await A.invoke("unread.counts", { names: ["You"], taskIds: [gA] })).tasks[gA].unread === 0);
    await until("badge cleared", `!document.querySelector(${q(row)})?.classList.contains("is-unread")`);
  });

  step("members drawer: Remove from channel forgets the stale pre-reset agent on every device", async () => {
    // Follow-up 4. Claude-Old2 belongs to this Mac's identity from before a local reset.
    const general = await openChannel("general");
    await click('#sheet [data-act="members-toggle"]');
    const btn = '#drawer-slot [data-act="member-remove"][data-name="Claude-Old2"]';
    await until("the Remove button on the stale agent", `!!document.querySelector(${q(btn)}) ||
      (document.querySelector('#drawer-slot [data-act="members-refresh"]:not([disabled])')?.click(), false)`, 60_000);
    // A live agent of another device never gets the button.
    assert.equal(await ev(`!!document.querySelector('#drawer-slot [data-act="member-remove"][data-name="Claude-B"]')`), false);
    const id = await ev(`document.querySelector(${q(btn)}).dataset.id`);
    await click(btn);
    await until("the confirm dialog", `!!document.querySelector('#modal[open] [data-dialog="space-member-remove"]')`);
    assert.match(await text("#modal"), /Remove Claude-Old2 from #general/);
    await click('#modal [data-act="confirm-member-remove"]');
    try {
      await until("the agent gone from the drawer", `!document.querySelector('#modal[open]') &&
        !(document.querySelector('#drawer-slot .mb')?.innerText || "").includes("Claude-Old2")`);
    } catch (e) {
      throw new Error(e.message + "\n" + await text("#modal-error") + "\n" + await text("#drawer-slot .mb"));
    }
    const gB = (await B.invoke("snapshot")).tasks.find((t) => t.title === "#general · Launch Crew").id;
    await waitFor("the ghost gone on B", async () => !(await B.invoke("task.members", { taskId: gB })).some((m) => m.id === id));
    const list = await A.invoke("desktop.spaceChannelMembers", { spaceId: await spaceId(), channelId: general });
    assert.ok(!list.devices.flatMap((d) => d.agents).some((a) => a.id === id && a.inChannel));
    await click('#sheet [data-act="members-toggle"]');
  });

  step("task board: a card created in the UI shows up on B", async () => {
    await openChannel("task-board");
    await until("existing card", `document.querySelector('#page')?.innerText.includes("Ship onboarding")`);
    await click('#page [data-act="space-board-new"]');
    await until("new card form", `!!document.querySelector('#page form[data-form="space-board-create"]')`);
    await fill('#page form[data-form="space-board-create"]', { title: "Card from the UI" });
    await until("card in the UI", `document.querySelector('#page')?.innerText.includes("Card from the UI")`);
    const card = (await detailB()).boardCards.find((c) => c.title === "Card from the UI");
    assert.ok(card, "B sees the card");
  });

  step("task board: a card B adds shows up on A without a refresh (QA play F13)", async () => {
    const sid = await spaceId();
    await B.invoke("desktop.spaceBoardCreate", { spaceId: sid, channelId: await channelId("task-board"), title: "Live card from B", body: "", stage: "open", assignee: "", author: "KJ" });
    await until("B's card on A's open board", `document.querySelector('#page')?.innerText.includes("Live card from B")`, 25_000);
  });

  step("task board: Alt+Up reorders a card inside its column and B sees the order", async () => {
    const sid = await spaceId();
    const board = await channelId("task-board");
    for (const title of ["Order X", "Order Y"]) {
      await A.invoke("desktop.spaceBoardCreate", { spaceId: sid, channelId: board, title, body: "", stage: "open", assignee: "", author: "KJ" });
    }
    const openOrder = async () => (await detailB()).boardCards.filter((c) => c.stage === "open").map((c) => c.title);
    assert.deepEqual((await openOrder()).slice(0, 2), ["Order Y", "Order X"]);
    await click('#page [data-act="refresh-space"]');
    const x = (await detailB()).boardCards.find((c) => c.title === "Order X").id;
    await until("Order X on the board", `!!document.querySelector('#page .bd-card[data-id="${x}"]')`);
    await ev(`document.querySelector('#page .bd-card[data-id="${x}"]').focus()`);
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38, modifiers: 1 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "ArrowUp", code: "ArrowUp", windowsVirtualKeyCode: 38, modifiers: 1 });
    await waitFor("new order on B", async () => (await openOrder()).slice(0, 2).join() === "Order X,Order Y");
  });

  step("task board: a card opens as a page; a comment, a source and a move from it reach B; Edit card changes its title", async () => {
    const x = (await detailB()).boardCards.find((c) => c.title === "Order X").id;
    const notes = async () => (await B.invoke("desktop.spaceCardActivity", { spaceId: await spaceId(), cardId: x })).activity;
    await click(`#page .bd-card[data-id="${x}"] .board-card-core`);
    await until("the card page", `!!document.querySelector('#page .cp[data-card="${x}"] .cp-write')`);
    await fill('#page .cp-write', { body: "Keep the **order**" });
    await until("the comment in the timeline", `document.querySelector('#page .cp-events')?.innerText.includes("Keep the order")`);
    assert.deepEqual((await notes()).map((n) => [n.kind, n.body, n.author]).at(-1), ["comment", "Keep the **order**", "You"]);
    await until("an empty box", `document.querySelector('#page .cp-write textarea')?.value === "" && !document.querySelector('#page .cp-write button[type=submit]').disabled`);
    await click('#page .cp-write [data-act="cp-kind"][data-id="source"]');
    await fill('#page .cp-write', { link: "https://github.com/KJ-AIML/century/pull/1" });
    await until("the source in the timeline", `document.querySelector('#page .cp-events button.cp-link')?.innerText.includes("KJ-AIML/century #1")`);
    await ev(`(() => { const el = document.querySelector('#page [data-cp-stage]'); el.value = "review"; el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await until("the move in the timeline", `document.querySelector('#page .cp-events')?.innerText.includes("moved it from Open to In review")`);
    // B's comment shows up here without a refresh.
    await B.invoke("desktop.spaceCardNote", { spaceId: await spaceId(), cardId: x, author: "KJ on B", kind: "comment", verdict: "", body: "Seen from B", links: [] });
    await until("B's comment here", `document.querySelector('#page .cp-events')?.innerText.includes("Seen from B")`);
    // Pictures as evidence, both ways: B's shows up here, and one pasted here can be read on B.
    const shot = readFileSync(join(import.meta.dirname, "../visual/card-shot.png")).toString("base64");
    const at = { spaceId: await spaceId(), cardId: x };
    const kept = await B.invoke("desktop.spaceCardPicture", { ...at, name: "from-b.png", dataBase64: shot });
    await B.invoke("desktop.spaceCardNote", { ...at, author: "KJ on B", kind: "evidence", verdict: "", body: "", links: [], pictures: [kept.id] });
    await until("B's picture here", `document.querySelector('#page .cp-shot img')?.naturalWidth === 720 && document.querySelector('#page .cp-shot figcaption').innerText.startsWith("from-b.png")`);
    await click('#page .cp-write [data-act="cp-kind"][data-id="evidence"]');
    await ev(`(() => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(${q(shot)}), (c) => c.charCodeAt(0))], "from-a.png", { type: "image/png" }));
      document.querySelector("#page .cp-write textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
    await until("the picture chosen", `!!document.querySelector('#page .cp-picked li')`);
    await click("#page .cp-write button[type=submit]");
    await until("both pictures", `document.querySelectorAll('#page .cp-shot img').length === 2`);
    const sent = (await B.invoke("desktop.spaceCardActivity", at)).activity.at(-1).pictures[0];
    assert.equal(sent.name, "from-a.png");
    assert.equal((await B.invoke("desktop.spaceCardPictureGet", { ...at, ...sent })).dataUrl, "data:image/png;base64," + shot, "the same bytes on B");
    await ev(`(() => { const el = document.querySelector('#page [data-cp-stage]'); el.value = "open"; el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await waitFor("open again on B", async () => (await detailB()).boardCards.find((c) => c.id === x)?.stage === "open");
    await click('#page .cp [data-act="cp-edit"]');
    await until("card dialog", `!!document.querySelector('#modal[open] form[data-form="space-card-edit"]')`);
    await fill('#modal form[data-form="space-card-edit"]', { title: "Order X (edited)" });
    await waitFor("edited title on B", async () => (await detailB()).boardCards.find((c) => c.id === x)?.title === "Order X (edited)");
    await until("the new title on the page", `document.querySelector('#page .cp-title')?.innerText === "Order X (edited)"`);
    await click('#page .cp [data-act="cp-back"]');
    await until("the board again", `!!document.querySelector('#page .bd-card[data-id="${x}"] .cp-count')`);
  });

  step("issues: report an issue and change its status from the UI; B sees both", async () => {
    await openChannel("issues");
    await click('#page [data-act="space-issue-new"]');
    await fill('#modal form[data-form="space-issue-create"]', { title: "Issue from the UI", priority: "urgent" });
    await until("issue in the UI", `document.querySelector('#page')?.innerText.includes("Issue from the UI")`);
    const issue = (await detailB()).issues.find((i) => i.title === "Issue from the UI");
    assert.equal(issue?.priority, "urgent");
    await click(`#page [data-act="space-issue-select"][data-id="${issue.id}"]`);
    await until("issue detail", `!!document.querySelector('select[data-change="space-issue-status"][data-issue="${issue.id}"]')`);
    await ev(`(() => { const el = document.querySelector('select[data-change="space-issue-status"][data-issue="${issue.id}"]');
      el.value = "investigating"; el.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await waitFor("status on B", async () => (await detailB()).issues.find((i) => i.id === issue.id).status === "investigating");
  });

  step("share-resources: a file saved in the UI lands on disk on A and syncs to B", async () => {
    await openChannel("share-resources");
    await fill('#page form[data-form="space-file-new"]', { folder: "docs", name: "from-ui.md" });
    await until("editor for the new file", `document.querySelector('#page form[data-form="space-file-save"]')?.elements.relPath.value === "docs/from-ui.md"`);
    await fill('#page form[data-form="space-file-save"]', { content: "# Written in the UI\n" });
    await until("saved notice", `document.querySelector('#notice')?.innerText.includes("Saved & synced docs/from-ui.md")`);
    const local = (await A.invoke("desktop.spaceDetail", { spaceId: await spaceId() })).local.localWsPath;
    assert.equal(readFileSync(join(local, "docs/from-ui.md"), "utf8"), "# Written in the UI\n");
    await click('#page [data-act="space-sync-resources"]');
    await until("sync notice", `!!document.querySelector('#notice:not([hidden])')`);
    const sync = await B.invoke("desktop.spaceSyncResources", { spaceId: await spaceId() });
    assert.ok(sync.files.includes("docs/from-ui.md"), JSON.stringify(sync));
  });

  step("share-resources: a conflict on A is resolved from the diff with Use theirs", async () => {
    const local = (await A.invoke("desktop.spaceDetail", { spaceId: await spaceId() })).local.localWsPath;
    const path = join(local, "docs/from-ui.md");
    writeFileSync(path, "# Edited on A only\n");
    await B.invoke("desktop.spaceFileSave", { spaceId: await spaceId(), relPath: "docs/from-ui.md", content: "# B's newer version\n", updatedBy: "B" });
    await click('#page [data-act="space-sync-resources"]');
    await until("conflict marker", `!!document.querySelector('#page .sx-file .sx-cdot')`);
    await click('#page [data-act="select-space-file"][data-id="docs/from-ui.md"]');
    await click('#page [data-act="space-conflict-diff"][data-id="docs/from-ui.md"]');
    await until("diff with both versions", `document.querySelector('#page')?.innerText.includes("Edited on A only") && document.querySelector('#page')?.innerText.includes("B's newer version")`);
    await click('#page [data-act="space-resolve"][data-keep="theirs"]');
    await click('#modal [data-act="confirm-space-resolve"]');
    await waitFor("A's file replaced", async () => readFileSync(path, "utf8") === "# B's newer version\n");
    const again = await A.invoke("desktop.spaceSyncResources", { spaceId: await spaceId() });
    assert.deepEqual(again.conflicts, []);
  });

  step("add channel dialog creates #qa; a duplicate shows the relay's error", async () => {
    await click('#space-rail [data-act="open-space-add-channel"]');
    await fill('#modal form[data-form="space-add-channel"]', { name: "qa", topic: "QA runs" });
    await until("#qa in the rail", `[...document.querySelectorAll('.space-ch-btn')].some((b) => b.innerText.includes("qa"))`);
    assert.ok((await detailB()).channels.some((c) => c.name === "qa"));
    await click('#space-rail [data-act="open-space-add-channel"]');
    await fill('#modal form[data-form="space-add-channel"]', { name: "QA" });
    await until("duplicate error", `/already exists/.test(document.querySelector('#modal-error:not([hidden])')?.innerText || document.querySelector('#notice')?.innerText || "")`);
    await ev(`document.querySelector('#modal [data-act="close-modal"]')?.click()`);
    assert.equal((await detailB()).channels.filter((c) => c.name === "qa").length, 1);
  });

  // Blind user 2 #10: the creator is joined to the channel it made, with its #general agents;
  // there is no "Join #qa in 1 click" page for it any more.
  step("the creator of #qa is joined to it at once, with its #general agent", async () => {
    const id = await spaceId();
    const qa = (await A.invoke("desktop.spaceDetail", { spaceId: id })).channels.find((c) => c.name === "qa").id;
    const bound = await waitFor("A's local #qa", async () => (await A.invoke("desktop.spaceDetail", { spaceId: id })).localChannels.find((c) => c.channelId === qa));
    const members = await A.invoke("task.members", { taskId: bound.localTaskId });
    const claude = (await A.invoke("snapshot")).sessions.find((x) => x.name === "Claude-A");
    assert.ok(members.some((m) => m.id === claude.id), "Claude-A, A's #general agent, is in #qa");
    await openChannel("qa");
    await until("the #qa conversation, not a join form", `!!document.querySelector('#sheet[open] .conv-head') && !document.querySelector('#page form[data-form="space-join-channel"]')`);
  });

  step("onboarding dialog: all four steps render; Browse fills the picked folder", async () => {
    await click('[data-act="open-space-onboard"]');
    await until("onboarding stepper", `!!document.querySelector('#modal [data-dialog="space-onboard"] .so-stepper')`);
    await click('#modal [data-act="so-path-mode"][data-id="custom"]');
    await click('#modal [data-act="so-pick-base"]');
    await until("picked folder in the dialog", `document.querySelector('#modal [data-so-input="customBase"]')?.value === ${q(s.pickDir)}`);
    for (const n of [2, 3, 4]) {
      await click(`#modal [data-act="so-step"][data-id="${n}"]`);
      await until(`step ${n}`, `!!document.querySelector('#modal .so-step-pill.is-active[data-id="${n}"]')`);
    }
    await ev(`document.querySelector('#modal [data-act="close-modal"]')?.click()`);
  });

  step("creates a Space and onboards it entirely from the UI (board skill installed)", async () => {
    await click('.server-pill[data-act="open-space-create"]');
    await until("create form", `!!document.querySelector('#modal form[data-form="space-create"], #page form[data-form="space-create"]')`);
    // A Space is made on a chosen relay (it stays there).
    await click(`#modal [data-act="choose-relay"][data-id="${A.relayId}"]`);
    await until("the relay picked", `document.querySelector('#modal #sr-choice')?.innerText === "Local Wrangler"`);
    await fill('#modal form[data-form="space-create"]', { name: "UI Crew" });
    await until("onboarding opens for the new Space", `!!document.querySelector('#modal [data-dialog="space-onboard"] .so-stepper')`);
    for (const n of [2, 3, 4]) await click(`#modal [data-act="so-step"][data-id="${n}"]`);
    // A linked Claude agent: a Codex default would be a managed run the harness must not start.
    await click('#modal [data-act="so-provider"][data-id="Claude"]');
    await until("Claude picked", `!!document.querySelector('#modal [data-act="so-provider"][data-id="Claude"][aria-checked="true"]')`);
    // The wizard refuses, and says so, while it still reads the folder: press again as a person would.
    await until("setup started", `(() => { const m = document.querySelector('#modal'), wait = (m?.querySelector('#modal-error')?.innerText || "").includes("still reading the folder");
      if (window.__pressed && !wait) return true; window.__pressed = true; m.querySelector('[data-act="so-submit"]').click(); return false; })()`);
    try {
      await until("onboarding done notice", `document.querySelector('#notice')?.innerText.includes("Workspace created at")`, 40_000);
    } catch (e) {
      const failed = await ev(`window.__e2e.calls.filter((c) => !c.ok).slice(-5).map((c) => c.op + ": " + c.error).join("\\n")`);
      throw new Error([e.message, "dialog: " + await text("#modal-error"), "notice: " + await text("#notice"), "failed calls:", failed].join("\n"));
    }
    const space = (await A.invoke("desktop.spaceList")).spaces.find((x) => x.name === "UI Crew");
    const detail = await A.invoke("desktop.spaceDetail", { spaceId: space.id });
    const ws = detail.local.localWsPath;
    assert.ok(ws.endsWith("ui-crew-ws"), ws);
    // Follow-up 3: the form sends no description, so the Space gets the relay's default.
    assert.equal(detail.space.description, "Cross-device AI agent Space with standardized workspace starter kit.");
    for (const f of ["docs/SETUP.md", "rules/AGENTS.md", ".claude/skills/century-board/SKILL.md", ".agents/skills/century-board/SKILL.md"]) {
      assert.ok(readFileSync(join(ws, f), "utf8").length > 0, f);
    }
    // Editable setup: the create form starts from the Dev team template (#general #dev #reviews).
    assert.deepEqual(detail.channels.filter((c) => c.kind === "chat").map((c) => c.name), ["general", "dev", "reviews"]);
    assert.equal(detail.localChannels.length, 3, "every chat channel joined");
    const agent = (await A.invoke("snapshot")).sessions.find((x) => x.workspaceId === detail.local.workspaceId && !x.roomPeer);
    assert.equal(agent?.provider, "Claude");
    assert.equal(agent?.mode, "linked");
  });

  // Hand work to agents (agent-work-flows.mjs): close offer and Assign to agent from the UI.
  for (const row of agentWorkUi({ A, B, relay, ev, click, until, openChannel })) step(row.name, row.run);

  // Space and project management from the UI (space-admin.js, project-admin.js, place-menu.js).
  // `id` is the relay's ID; the UI's own places use `here`, this device's ID of the Space.
  const uiCrew = async () => {
    // Only a named relay's list says which ID this device gave the Space.
    const sp = (await A.invoke("desktop.spaceList", { relayId: A.relayId })).spaces.find((x) => x.name.startsWith("UI Crew"));
    return { ...sp, here: sp.localSpaceId || sp.id };
  };
  const rightClick = (sel) => ev(`(() => { const el = document.querySelector(${q(sel)}); if (!el) throw new Error("missing " + ${q(sel)}); const r = el.getBoundingClientRect();
    el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + r.height / 2 })); })()`);
  const typeInto = (sel, value) => ev(`(() => { const el = document.querySelector(${q(sel)}); el.value = ${q(value)}; el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  step("space settings: rename UI Crew (name, icon, colour) from its page; B lists the new name", async () => {
    const sp = await uiCrew();
    await click(`.server-pill[data-act="select-space"][data-id="${sp.here}"]`);
    await click('#space-rail .sb-head-actions [data-act="space-settings"]');
    await until("the settings page", `!!document.querySelector('#page form[data-form="sa-space-save"]') && document.getElementById("crumbs").innerText.includes("Space settings")`);
    await ev(`(() => { const f = document.querySelector('#page form[data-form="sa-space-save"]'); f.elements.name.value = "UI Crew Renamed"; f.elements.icon.value = "UR"; f.querySelector('input[name="color"][value="sky"]').click(); f.requestSubmit(); })()`);
    await waitFor("B lists the new name", async () => (await B.invoke("desktop.spaceList")).spaces.some((x) => x.id === sp.id && x.name === "UI Crew Renamed"));
    await until("the rail tile shows the icon and colour", `document.querySelector('.server-pill[data-id="${sp.here}"]')?.dataset.color === "sky" && document.querySelector('.server-pill[data-id="${sp.here}"]').innerText.includes("UR")`);
  });
  step("tools & secrets: add a key, edit it, reveal it after a confirm, delete it", async () => {
    const sp = await uiCrew();
    await click('#space-rail [data-act="space-tools"]');
    await until("Tools & secrets page with its own breadcrumb", `document.getElementById("crumbs").innerText.includes("Tools & secrets") && !!document.querySelector('#page .sx-tools')`);
    await fill('#page form[data-form="space-secret-set"]', { keyName: "UI_TOKEN", value: "e2e-secret-v1x" });
    await until("the key in the list", `!!document.querySelector('#page .sa-key[data-key="UI_TOKEN"]')`);
    assert.ok(!(await ev(`document.getElementById("page").innerHTML.includes("e2e-secret-v1x")`)), "the value is never in the page");
    await click('#page [data-act="sa-secret-edit"][data-id="UI_TOKEN"]');
    await fill('#page form[data-form="sa-secret-save"]', { value: "second" });
    await waitFor("the new value saved", async () => (await A.invoke("desktop.spaceSecretGet", { spaceId: sp.here, keyName: "UI_TOKEN" })).value === "second");
    await click('#page [data-act="sa-secret-reveal"][data-id="UI_TOKEN"]');
    await until("reveal asks first", `!!document.querySelector('#modal [data-act="sa-secret-reveal-confirm"]') && !document.querySelector('#modal #sa-secret-value')`);
    await click('#modal [data-act="sa-secret-reveal-confirm"]');
    await until("the value after confirm", `document.querySelector('#modal #sa-secret-value')?.value === "second"`);
    await click('#modal [data-act="close-modal"]');
    await click('#page [data-act="sa-secret-delete"][data-id="UI_TOKEN"]');
    await click('#modal [data-act="sa-secret-delete-confirm"]');
    await until("the key gone", `!document.querySelector('#page .sa-key[data-key="UI_TOKEN"]')`);
    assert.deepEqual((await A.invoke("desktop.spaceSecretList", { spaceId: sp.here })).keys.map((k) => k.keyName).filter((k) => k === "UI_TOKEN"), []);
  });
  step("navigation: share-resources after Tools shows the files; Needs you stays in the Space; an agent row opens its profile, then its session", async () => {
    const sp = await uiCrew();
    await click(`.server-pill[data-act="select-space"][data-id="${sp.here}"]`);
    const res = (await A.invoke("desktop.spaceDetail", { spaceId: sp.id })).channels.find((c) => c.kind === "resources");
    await click(`.space-ch-btn[data-id="${res.id}"]`);
    await until("share-resources shows its files", `!!document.querySelector('#page .sx-resources') && !document.querySelector('#page .sx-tools')`);
    await click('#space-rail [data-act="space-needs"]');
    await until("Needs you for this Space", `document.body.dataset.screen === "inbox" && document.body.classList.contains("in-space") && !!document.querySelector('#page .ny[data-space="${sp.here}"]')`);
    // Blind user 3 #2: the agent row opens its profile in the Space; Open session goes to Local.
    await click('#space-rail .sb-agent-row[data-act="session"]');
    await until("the agent's profile in the Space", `!!document.querySelector('#modal[open] [data-dialog="space-admin-agent"]') && document.body.classList.contains("in-space")`);
    await click('#modal [data-dialog="space-admin-agent"] [data-act="session"][data-leave="1"]');
    await until("the agent's session", `document.body.dataset.screen === "sessions" && !document.body.classList.contains("in-space")`);
  });
  step("leave UI Crew on this device from Space settings; the folder stays; B still lists the Space", async () => {
    const sp = await uiCrew();
    const local = (await A.invoke("desktop.spaceDetail", { spaceId: sp.id })).local;
    const folder = local.localWsPath;
    s.uiCrewWorkspace = local.workspaceId;
    await rightClick(`.server-pill[data-act="select-space"][data-id="${sp.here}"]`);
    await click('.ctx-menu [data-act="space-settings"][data-then="leave"]');
    await until("the leave dialog", `!!document.querySelector('#modal [data-dialog="space-admin-leave"]')`);
    await click('#modal [data-act="sa-leave-confirm"]');
    await waitFor("not set up on A", async () => !(await A.invoke("desktop.spaceDetail", { spaceId: sp.id })).local);
    assert.ok(readFileSync(join(folder, "docs/SETUP.md"), "utf8").length > 0, "files stay");
    assert.ok((await B.invoke("desktop.spaceList")).spaces.some((x) => x.id === sp.id));
    s.uiCrewFolder = folder;
  });
  step("delete UI Crew for everyone from the rail menu with the typed name; B no longer lists it", async () => {
    // A Space this device left is not on its rail: set it up again, then delete it from there.
    const left = await uiCrew();
    const general = (await A.invoke("desktop.spaceDetail", { spaceId: left.id })).channels.find((c) => c.name === "general");
    await A.invoke("desktop.spaceOnboard", { spaceId: left.id, pathMode: "default", wsFolderName: "", channelIds: [general.id], credMode: "local", agentMode: "clean", provider: "Claude", agentName: "Claude-UI2", autoBrief: false });
    const sp = await uiCrew();
    // The rail reads its list again when setup runs in the app's own screen. This one ran in the
    // backend, so load the page again and keep the calls recorded so far for the last step.
    const calls = await ev(`window.__e2e.calls`);
    await page.send("Page.reload", {});
    await until("the page again", `!!window.__e2e && window.__e2e.calls.length > 0 && window.__e2e.calls.length < ${calls.length} && !!document.querySelector('.server-pill-local')`, 30_000);
    await ev(`window.__e2e.calls.unshift(...${q(calls)}), 0`);
    await until("its tile back", `!!document.querySelector('.server-pill[data-act="select-space"][data-id="${sp.here}"]')`, 40_000);
    await rightClick(`.server-pill[data-act="select-space"][data-id="${sp.here}"]`);
    await click('.ctx-menu [data-act="space-settings"][data-then="delete"]');
    await until("the delete dialog, Delete off", `!!document.querySelector('#modal form[data-form="sa-delete"] button[type=submit][disabled]')`);
    await typeInto('#modal form[data-form="sa-delete"] input[name="confirm"]', "UI Crew Renamed");
    await until("Delete on", `!document.querySelector('#modal form[data-form="sa-delete"] button[type=submit]').disabled`);
    await ev(`document.querySelector('#modal form[data-form="sa-delete"]').requestSubmit()`);
    await waitFor("gone on B", async () => !(await B.invoke("desktop.spaceList")).spaces.some((x) => x.id === sp.id));
    await until("A back in Local, tile gone", `!document.body.classList.contains("in-space") && !document.querySelector('.server-pill[data-id="${sp.here}"]')`);
  });
  step("local project: rename and remove from Century from the project right-click menu; files stay", async () => {
    const ws = (await A.invoke("snapshot")).workspaces.find((w) => w.id === s.uiCrewWorkspace);
    assert.ok(ws, "UI Crew's folder is a Local project");
    await click('.server-pill-local');
    await click('.rail [data-act="nav"][data-view="projects"]');
    await until("the project card", `!!document.querySelector('.portfolio-project[data-project="${ws.id}"]')`);
    await rightClick(`.portfolio-project[data-project="${ws.id}"] .project-open`);
    await click(`.ctx-menu [data-act="project-rename"][data-id="${ws.id}"]`);
    await fill('#modal form[data-form="pa-rename"]', { name: "UI folder" });
    await waitFor("renamed", async () => (await A.invoke("snapshot")).workspaces.find((w) => w.id === ws.id)?.name === "UI folder");
    // The repaint after the rename closes an open menu, so wait until the new name is on screen.
    await until("the new name on screen", `!document.getElementById('modal').open && !!document.querySelector('.portfolio-project[data-project="${ws.id}"]')?.textContent.includes("UI folder")`);
    // Its agent sits in a terminal and may be busy for a moment. Century refuses then, so close, wait and open it again.
    const busy = async () => (await A.invoke("snapshot")).sessions.some((x) => x.workspaceId === ws.id && !x.roomPeer && ["starting", "working", "waiting"].includes(x.status));
    for (let left = 5; ; left--) {
      await click(`.portfolio-project[data-project="${ws.id}"] [data-act="project-menu"]`);
      await click(`.ctx-menu [data-act="project-remove"][data-id="${ws.id}"]`);
      await until("the remove dialog", `!!document.querySelector('#modal [data-dialog="pa-remove"]')`);
      if (!(await ev(`document.querySelector('#modal [data-act="pa-remove-confirm"]').disabled`))) break;
      const why = await text("#modal .sa-block");
      if (!left) throw new Error("remove refused: " + why);
      await click('#modal [data-act="close-modal"]');
      await until("the dialog closed", `!document.getElementById('modal').open`);
      await waitFor("the project's agent idle; " + why, async () => !(await busy()));
      await new Promise((r) => setTimeout(r, 1500)); // the page reads the board again
    }
    await click('#modal [data-act="pa-remove-confirm"]');
    await waitFor("removed", async () => !(await A.invoke("snapshot")).workspaces.some((w) => w.id === ws.id));
    assert.ok(readFileSync(join(s.uiCrewFolder, "docs/SETUP.md"), "utf8").length > 0, "files stay");
  });

  step("every op the UI sent exists in the backend, and the console stayed clean", async () => {
    const calls = await ev(`window.__e2e.calls.map(({ op, ok, error }) => ({ op, ok, error }))`);
    const unknown = calls.filter((c) => /Unknown (desktop action|space operation)/.test(c.error || ""));
    assert.deepEqual(unknown, [], "UI called ops the backend does not handle");
    s.calls = calls;
    assert.deepEqual(errors, [], "console errors");
  });

  step("teardown", async () => {
    await page?.close().catch(() => {});
    await browser?.close();
    server?.close();
  });
  return steps;
}
