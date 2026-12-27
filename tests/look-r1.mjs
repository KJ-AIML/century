// Working is not done, the approve colour rule, the short sidebar list, and the confirm dialog.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { deletesOrPublishes, approveClass } from "../ui/approve-tone.js";
import { confirmMarkup } from "../ui/confirm.js";
import { sideTasks, rail } from "../ui/views.js";
import { needsDetail } from "../ui/needs.js";
import { dialogContent } from "../ui/dialogs.js";

const read = (f) => readFileSync(new URL("../ui/" + f, import.meta.url), "utf8");

// ---------- working and done never share a colour ----------
const primitives = Object.fromEntries([...read("tokens/primitives.css").matchAll(/(--c-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
const semantic = read("tokens/semantic.css");
const block = (sel) => {
  const i = semantic.indexOf("\n" + sel + " {"), body = semantic.slice(i, semantic.indexOf("\n}", i));
  assert.ok(i >= 0, sel);
  return Object.fromEntries([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const base = block(":root");
const themes = { black: base, graphite: { ...base, ...block(':root[data-theme="graphite"]') }, light: { ...base, ...block(':root[data-theme="light"]') } };
const value = (t, name) => { let v = `var(${name})`; for (let m; (m = /^var\((--[\w-]+)\)$/.exec(v));) v = t[m[1]] ?? primitives[m[1]]; return v; };
const lum = (hex) => { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
for (const [name, t] of Object.entries(themes)) {
  const work = ["--work-fg", "--work-solid", "--meter-working"].map((k) => value(t, k));
  const others = ["--ok-fg", "--stage-done", "--meter-done", "--stage-review", "--meter-review", "--danger-fg", "--info-fg", "--approve-bg"].map((k) => value(t, k));
  for (const w of work) assert.ok(/^#/.test(w) && !others.includes(w), `${name}: working has its own colour (${w})`);
  for (const bg of ["--bg-canvas", "--bg-surface", "--bg-sidebar", "--bg-inset", "--bg-raised", "--bg-hover", "--bg-selected", "--work-bg"]) {
    assert.ok(ratio(value(t, "--work-fg"), value(t, bg)) >= 4.5, `${name}: --work-fg on ${bg}`);
    assert.ok(ratio(value(t, "--work-solid"), value(t, bg)) >= 3, `${name}: --work-solid on ${bg}`);
  }
  assert.ok(ratio(value(t, "--fg-on-approve"), value(t, "--approve-bg")) >= 4.5, `${name}: approve text`);
}
assert.ok(!/data-accent-color="[^{}]*\{[^}]*--(work|meter|ok|approve)-/.test(semantic), "accent choices leave the status colours alone");
// Every rule for a working or in-progress state stays off the done, info and accent colours.
const WORKING = /\[data-(?:signal|presence|tone|state|note|stage|status)="?(?:working|in_progress)"?\]|\.stage-mark\.in_progress/;
let checked = 0;
for (const f of readdirSync(new URL("../ui", import.meta.url)).filter((x) => x.endsWith(".css"))) {
  for (const [, sel, body] of read(f).replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!WORKING.test(sel)) continue;
    checked++;
    assert.ok(!/var\(--(?:ok|positive|done|stage-done|meter-done|info|accent|c-jade)\b/.test(body), `${f}: ${sel.trim()} {${body}}`);
    assert.ok(!/data-(?:tone|stage)="done"/.test(sel), `${f}: working and done in one rule: ${sel.trim()}`);
  }
}
assert.ok(checked >= 20, "found the working rules: " + checked);
for (const f of ["board.css", "home.css", "sidebar.css", "conversation.css"]) assert.match(read(f), /\.sb-stage\[data-tone="review"\][^{]*\{ color: var\(--stage-review\); \}/, f + ": in review is saffron");

// ---------- Approve once ----------
const command = (detail) => ({ label: "Approve a command", detail });
for (const c of ["rm -rf build", "cd x && rm a.txt", "/bin/rm x", '["rm","-rf","dist"]', "sh -c \"rm -rf x\"", "git rm a", "Remove-Item -Recurse x", "cmd /c del x.txt", "rd /s q",
  "find . -name '*.tmp' -delete", "git push", "git -C repo push origin main", "git clean -fd", "git reset --hard HEAD~1", "git branch -D old", "npm publish", "cargo publish --dry-run",
  "docker push a/b", "gh release create v1", "gh repo delete a/b", "wrangler deploy", "vercel --prod", "kubectl delete pod x", "terraform destroy", "terraform apply", "psql -c 'DROP TABLE users'", "aws s3 rm s3://b/k"]) {
  assert.equal(deletesOrPublishes(command(c + "\nWorking folder: /tmp/x")), true, c);
}
for (const c of ["npm test", "cargo build --release", "docker run --rm image", "git status", "git commit -m x", "git pull", "node tests/undelete.mjs", "ls form/", "cargo test publish_works", "python format.py", "git log --oneline", "", undefined]) {
  assert.equal(deletesOrPublishes(command(c)), false, String(c));
}
const files = (detail) => ({ label: "Approve file changes", detail });
assert.equal(deletesOrPublishes(files('a.sh\nkind: {"type":"update"}\n-rm -rf build\n+git push')), false, "diff text is not a command");
assert.equal(deletesOrPublishes(files('a.sh\nkind: {"type":"delete"}\n-x')), true);
assert.equal(approveClass(command("npm test")), " is-approve");
assert.equal(approveClass(command("x"), "rm -rf y"), "", "the full text decides once it is loaded");

const now = Date.now();
const request = { id: "q1", workspaceId: "w", taskId: "t1", sessionId: "j", runId: "r1", label: "Approve a command", detail: "npm test", status: "pending", createdAt: now };
const state = (detail, extra = {}) => ({
  workspaceId: "w", view: "inbox", settings: {}, ...extra,
  data: { workspaces: [{ id: "w", name: "Shop", path: "/x" }], sessions: [{ id: "j", workspaceId: "w", name: "Jackal", provider: "Codex", mode: "managed", status: "waiting", runId: "r1" }],
    tasks: [], participants: [], messages: [], inputs: [], projectStages: [], requests: [{ ...request, detail }] },
});
const paneOf = (detail) => { const s = state(detail); return needsDetail(s, { kind: "approval", row: s.data.requests[0], project: s.data.workspaces[0], session: s.data.sessions[0] }); };
assert.match(paneOf("npm test"), /class="ny-btn is-primary is-approve" data-act="answer"[^>]*data-allow="yes"/);
assert.match(paneOf("git push"), /class="ny-btn is-primary" data-act="answer"[^>]*data-allow="yes"/);
const dialogOf = (detail) => dialogContent(state(detail, { dialog: { type: "approval", id: "q1", runId: "r1" } }));
assert.match(dialogOf("npm test"), /class="button primary is-approve" data-act="answer"/);
assert.match(dialogOf("rm -rf x"), /class="button primary" data-act="answer"/);

// ---------- sidebar TASKS ----------
const card = (id, stage) => ({ id, stage });
const cards = [card("a", "open"), card("b", "in_progress"), card("c", "review"), card("d", "done"), card("e", "open"), card("f", "done"), card("g", "open")];
const list = (o) => { const r = sideTasks(cards, { toneOf: (c) => c.stage, ...o }); return [r.shown.map((c) => c.id).join(""), r.more.map((c) => c.id).join("")]; };
assert.deepEqual(list({}), ["bc", "aeg"], "in progress and review show, the other open cards fold, finished ones are not listed");
assert.deepEqual(list({ needs: (c) => c.id === "e", current: "g" }), ["bceg", "a"], "waiting for the owner and the open card always show");
assert.deepEqual(list({ current: "d" }), ["bcd", "aeg"], "an open finished card shows while it is open");

const railState = (tasks, extra = {}) => ({ view: "overview", workspaceId: "w", settings: {}, ...extra, data: { ...state("x").data, requests: [], tasks: tasks.map((t, i) => ({ workspaceId: "w", title: t.id, updatedAt: 100 - i, ...t })),
  projectStages: [["open", 0], ["in_progress", 0], ["review", 0], ["done", 1]].map(([stage, done], position) => ({ workspaceId: "w", stage, label: stage, position, done: Boolean(done) })) } });
const rows = (html) => [...html.matchAll(/rail-task(?: current)?"[^>]*data-id="(\w+)"/g)].map((m) => m[1]).join("");
let html = rail(railState(cards)).cards;
assert.equal(rows(html), "bc");
assert.match(html, /data-act="rail-tasks-more" aria-expanded="false"[\s\S]*Show 3 more/);
html = rail(railState(cards, { railTasksOpen: { w: true } })).cards;
assert.equal(rows(html), "bcaeg");
assert.match(html, /aria-expanded="true"[\s\S]*Show less/);
assert.match(rail(railState(cards, { railTasksOpen: { other: true } })).cards, /Show 3 more/, "remembered per project");
assert.ok(!rail(railState([cards[1]])).cards.includes("rail-tasks-more"), "nothing to fold");
assert.match(rail(railState([cards[3]])).cards, /No open tasks/);
assert.match(rail(railState([])).cards, /Create your first task/);

// ---------- confirm dialog ----------
const box = confirmMarkup({ title: "Delete <x>?", body: "a & <b>", yes: "Delete", danger: true });
assert.match(box, /<h2 id="confirm-title">Delete &lt;x&gt;\?<\/h2><p id="confirm-body">a &amp; &lt;b&gt;<\/p>/);
assert.ok(box.indexOf('data-confirm="no"') < box.indexOf('data-confirm="yes"'), "the safe button comes first");
assert.match(box, /class="button danger" data-confirm="yes">Delete</);
for (const f of readdirSync(new URL("../ui", import.meta.url)).filter((x) => x.endsWith(".js"))) assert.ok(!/window\.confirm\(/.test(read(f)), f + " asks through confirm.js");
console.log("PASS working/done colours and contrast, approve colour rule, sidebar tasks, confirm markup.");

if (!process.env.CHROME_PATH) {
  console.log("SKIP confirm and sidebar in Chrome (set CHROME_PATH to run them).");
  process.exit(0);
}

// ---------- Chrome: focus, Escape, Tab, answers, and the sidebar with the keyboard ----------
const { createServer } = await import("node:http");
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  try {
    const file = readFileSync(new URL("../ui" + (path === "/" ? "/index.html" : path), import.meta.url));
    res.writeHead(200, { "content-type": TYPES[path === "/" ? "html" : path.split(".").pop()] || "application/octet-stream" });
    res.end(file);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const browser = await launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  await page.send("Page.enable");
  await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 880, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "local", theme: "dark", platform: "macos", view: { view: "desk", workspaceId: "ws1" }, rich: true }) });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/` });
  await loaded;
  const ev = (fn) => page.evaluate(`(${fn})()`);
  const until = async (fn, what) => { for (let i = 0; i < 100; i++) { if (await ev(fn)) return; await new Promise((r) => setTimeout(r, 50)); } throw Error("Timed out: " + what); };
  const press = async (key, code = { Escape: 27, Tab: 9, ArrowDown: 40, Enter: 13 }[key]) => {
    const text = key === "Enter" ? { text: "\r" } : {};
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode: code, ...text });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: code });
  };
  const ask = () => ev(async () => {
    const { confirmDialog } = await import("/confirm.js");
    window.__answer = "";
    document.querySelector('#nav [data-view="board"]').focus();
    confirmDialog({ title: "Delete?", yes: "Delete", danger: true }).then((ok) => { window.__answer = String(ok); });
    return (await confirmDialog({ title: "Again?", yes: "Yes" })) === false && document.querySelectorAll(".confirm-dialog").length === 1;
  });
  const focused = () => ev(() => document.activeElement.dataset.confirm || document.activeElement.dataset.view || "");
  await until(() => document.querySelector("#rail-tasks .rail-task"), "sidebar");

  assert.equal(await ask(), true, "a second question while one is open answers no");
  assert.equal(await focused(), "no", "focus starts on the safe button");
  await press("Tab");
  assert.equal(await focused(), "yes");
  await press("Tab");
  assert.equal(await focused(), "no", "Tab stays inside");
  await press("Escape");
  await until(() => window.__answer === "false", "Escape answers no");
  assert.equal(await focused(), "board", "focus is back where it was");
  await ask();
  await press("Tab");
  await press("Enter");
  await until(() => window.__answer === "true", "yes");
  assert.equal(await focused(), "board");

  // Sidebar: arrows reach the fold row, Enter unfolds and keeps focus, folded cards keep their menu.
  await ev(() => [...document.querySelectorAll("#rail-tasks .rail-task")].at(-1).focus());
  await press("ArrowDown");
  assert.equal(await ev(() => document.activeElement.dataset.act), "rail-tasks-more");
  await press("Enter");
  await until(() => document.querySelector('.rail-tasks-more[aria-expanded="true"]') && document.querySelector('#rail-tasks [data-id="t4"]'), "unfolded");
  assert.equal(await ev(() => document.activeElement.dataset.act), "rail-tasks-more", "focus stays on the row");
  await ev(() => document.querySelector('#rail-tasks [data-id="t4"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 200, clientY: 400 })));
  await until(() => document.querySelector(".ctx-menu.task-menu"), "right-click menu");
  assert.deepEqual(errors, []);
  console.log("PASS confirm dialog and sidebar fold in Chrome.");
} finally {
  await browser.close();
  server.close();
}
