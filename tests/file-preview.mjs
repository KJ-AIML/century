#!/usr/bin/env node
// Batch 2 · P3 Files + preview in the right work panel (ui/file-preview.js, right-panel.js).
// Plain Node: hostile Markdown renders inert (no raw HTML, remote embeds or navigation; escaped
// fallback), code is escaped text with line numbers and a truncation note, image type / 4 MiB /
// 24 MP caps, the missing (08a), expired, error and not-supported states, Open file enabled in
// the launcher without the dev flag, browsing never attaches or posts. With CHROME_PATH: the real app through the
// picker stub, a file from Details > Files opening as a tab, Preview/Source, code, image, the
// missing state and Close tab, with screenshots in tests/visual/out/file-preview/ for frames
// 03a, 03b, 03c and 08a.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const memory = new Map();
globalThis.localStorage = { getItem: (k) => (memory.has(k) ? memory.get(k) : null), setItem: (k, v) => memory.set(k, String(v)), removeItem: (k) => memory.delete(k) };
const listeners = [];
globalThis.document = { addEventListener: (type, fn) => listeners.push([type, fn]) };

const FP = await import("../ui/file-preview.js");
const RP = await import("../ui/right-panel.js");
const { region, excerpt, digest, anchorDigest, attachmentLabel, commentsAvailable } = await import("../ui/panel-comments.js");
assert.equal(commentsAvailable({taskId:"t",data:{desktopHosts:[{taskId:"t"}]}}),false);
assert.equal(commentsAvailable({taskId:"t",data:{teamLinks:[{taskId:"t",anchorVersion:0}]}}),false);
assert.equal(commentsAvailable({taskId:"t",data:{teamLinks:[{taskId:"t",anchorVersion:1}]}}),true);
{
  const box = { left:50, top:25, width:200, height:100 };
  assert.deepEqual(region(box,{x:150,y:100},{x:0,y:0}),{x:0,y:0,w:0.5,h:0.75});
  assert.equal(region(box,{x:0,y:0},{x:25,y:12}),null,"letterboxing is outside the image");
  assert.equal(region(box,{x:NaN,y:25},{x:100,y:70}),null);
  const patch = {hunks:[{lines:[{o:7,n:null,s:"deleted"},{o:null,n:7,s:"added"},{o:9,n:9,s:"after gap"}]}]};
  assert.equal(excerpt(patch,{side:"old",startLine:7,endLine:7}),"deleted");
  assert.equal(excerpt(patch,{side:"new",startLine:7,endLine:7}),"added");
  assert.equal(excerpt(patch,{side:"new",startLine:7,endLine:9}),null,"never fill an omitted line");
  assert.equal(excerpt({text:"a\r\nb"},{startLine:1,endLine:2}),"a\nb");
  assert.notEqual(await digest({text:"a"}),await digest({text:"b"}));
  const data = {text:"private"};
  const tag = await anchorDigest(data,"room");
  assert.match(tag,/^[a-f0-9]{64}$/);
  assert.notEqual(tag,await digest(data));
  assert.equal(tag,await anchorDigest(data,"room"));
  assert.notEqual(tag,await anchorDigest(data,"other"));
  assert.equal(await anchorDigest({...data,attachmentId:"shared"},"room"),await digest(data));
  assert.equal(attachmentLabel('photo:*?|"..'),"photo_____");
}
const HERE = dirname(fileURLToPath(import.meta.url));
const tick = () => new Promise((r) => setTimeout(r, 0));

// Markup checks shared by the hostile cases.
const inert = (html, what) => {
  assert.doesNotMatch(html, /<(script|iframe|img|svg|object|embed|a|form|input|video|audio|link|meta|style|base)\b/i, what + ": no active elements");
  // Attributes are checked inside tags only: escaped text may say "onerror=" harmlessly.
  const tags = (html.match(/<[^>]*>/g) || []).map((t) => t.replace(/title="[^"]*"/g, "")).join(" ");
  assert.doesNotMatch(tags, /\s(on\w+|href|src|srcset|action|formaction)\s*=/i, what + ": no handlers or URLs");
  assert.doesNotMatch(tags, /url\(|javascript:|data:/i, what + ": no URLs inside tags");
};

// ---------- hostile Markdown ----------
{
  const hostile = [
    "# Title\n<script>alert(1)</script>",
    "<img src=x onerror=alert(1)>",
    "<iframe src=\"https://evil.example\"></iframe>",
    "[click](javascript:alert(1)) and [site](https://evil.example)",
    "![remote](https://evil.example/pixel.png) ![data](data:image/svg+xml;base64,PHN2Zz4=)",
    "<a href=\"https://evil.example\">raw</a> <svg onload=alert(1)></svg>",
    "<https://evil.example> autolink and https://evil.example linkified",
    "<style>body{background:url(https://evil.example)}</style>",
    "<details open ontoggle=alert(1)>x</details>",
    "```html\n<script>alert(1)</script>\n```",
    "| a | b |\n|:-|-:|\n| <b onclick=x>1</b> | 2 |",
    "<!-- comment --><meta http-equiv=refresh content=0;url=https://evil.example>",
    "\u0000‮<form action=https://evil.example><input></form>",
  ];
  for (const md of hostile) {
    const html = FP.safeMarkdown(md);
    inert(html, JSON.stringify(md));
    assert.ok(FP.allowedMarkup(html) || html.startsWith('<pre class="fp-plain">'), "allowlisted or escaped: " + md);
  }
  // Remote references stay visible as text, never as a link or image.
  const refs = FP.safeMarkdown("[site](https://evil.example) ![pic](https://evil.example/p.png)");
  assert.match(refs, /<span class="reader-ref" title="https:\/\/evil.example">site<\/span>/);
  assert.match(refs, /<span class="reader-ref" title="https:\/\/evil.example\/p.png">pic<\/span>/);
  // The allowlist itself refuses what reader.js must never emit.
  for (const bad of ['<img src="x">', '<a href="https://x">x</a>', '<p onclick="x">x</p>', '<div style="background:url(x)">x</div>',
    '<span class="a" data-x="1">x</span>', "<p>x</p onclick=1>", '<code class="a&quot;">x</code>', "<svg></svg>", "<p>a < b</p>"]) {
    assert.equal(FP.allowedMarkup(bad), false, bad);
  }
  assert.equal(FP.allowedMarkup('<div class="reader-markdown"><h1>T</h1><ol start="3"><li><code class="language-c++">x</code></li></ol><table><tr><th style="text-align:right">a</th></tr></table></div>'), true);
}

// ---------- code: escaped text, line numbers, truncation ----------
{
  const code = FP.codeLines("const a = 1;\n</pre><script>alert(1)</script>\n\n");
  inert(code, "code");
  assert.equal((code.match(/class="fp-line"/g) || []).length, 3, "three lines (trailing newline dropped)");
  assert.match(code, /data-n="2">&lt;\/pre&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/span>/);
  assert.equal(FP.CODE_CAP, 128 * 1024);
}

// ---------- image caps ----------
{
  const png = (w, h, b64 = "iVBORw0KGgo=") => ({ dataUrl: "data:image/png;base64," + b64, width: w, height: h });
  assert.equal(FP.imageCheck(png(1440, 900)), "");
  assert.match(FP.imageCheck({ ...png(10, 10), dataUrl: "data:image/svg+xml;base64,PHN2Zz4=" }), /PNG, JPEG, WebP and GIF/);
  assert.match(FP.imageCheck({ ...png(10, 10), dataUrl: "data:image/png;base64,AAAA\" onerror=\"x" }), /PNG, JPEG/);
  assert.match(FP.imageCheck({ ...png(10, 10), dataUrl: "https://evil.example/a.png" }), /PNG, JPEG/);
  assert.match(FP.imageCheck(png(6000, 5000)), /24 megapixels/);
  assert.match(FP.imageCheck(png(0, 900)), /24 megapixels/);
  assert.match(FP.imageCheck(png(10, 10, "A".repeat(Math.ceil((4 * 1024 * 1024 + 3) / 3) * 4))), /4 MiB/);
  for (const mime of ["jpeg", "webp", "gif"]) assert.equal(FP.imageCheck({ ...png(2, 2), dataUrl: `data:image/${mime};base64,AAAA` }), "");
}

// ---------- file tab states through file.view (and nothing else) ----------
{
  const ops = [];
  const replies = {
    "docs/plan.md": { state: "ok", kind: "markdown", path: "docs/plan.md", size: 40, truncated: false, text: "# Plan\n\n<script>alert(1)</script>\n[x](https://evil.example)" },
    "cases.CSV": { state: "ok", kind: "text", path: "cases.CSV", text: '\uFEFFID,ชื่อ,Note\r\n0001,"ไทย,ไทย","He said ""Hi""\nnext"\r\n0002,<img>,\r\n' },
    "sample.tsv": { state: "ok", kind: "text", text: 'a\tb\n1\tx,y\n2\tpartial', truncated: true, size: 200000 },
    "bad.csv": { state: "ok", kind: "text", text: 'a,b\n"missing,b' },
    "big.rs": { state: "ok", kind: "text", path: "big.rs", size: 200_000, truncated: true, text: "// a\n".repeat(26_000) },
    "shot.png": { state: "ok", kind: "image", path: "shot.png", size: 12, truncated: false, dataUrl: "data:image/png;base64,iVBORw0KGgo=", width: 1440, height: 900 },
    "huge.png": { state: "ok", kind: "image", path: "huge.png", size: 12, truncated: false, dataUrl: "data:image/png;base64,iVBORw0KGgo=", width: 9000, height: 9000 },
    "old-notes.md": { state: "unavailable", path: "old-notes.md", reason: "This file is no longer available in the project." },
    "report.pdf": { state: "ok", kind: "file", path: "report.pdf", size: 2048, truncated: false },
    "broken.txt": { state: "error", path: "broken.txt", kind: "text", reason: "This file does not contain UTF-8 text." },
  };
  const invoke = async (op, p) => {
    ops.push([op, p]);
    if (op === "file.browse") return { selectionId: "sel-1", path: "src/picked.rs", kind: "text" };
    if (op === "file.view" && p.selectionId === "sel-1") return { state: "ok", kind: "text", path: "src/picked.rs", size: 9, truncated: false, text: "fn x() {}" };
    if (op === "file.view" && p.path === "unlinked.md") throw "Attach this file or reference it on the selected card first.";
    if (op === "file.view") return replies[p.path] || [];
    throw Error("unexpected " + op);
  };
  const s = { workspaceId: "w", taskId: "t1", rightPanel: { byCtx: {}, flag: false } };
  let paints = 0;
  FP.installFilePreview({ state: s, invoke, paint: () => paints++ });
  const surface = async (path) => {
    const tab = { key: "file:" + path, tool: "file", resource: path, title: path };
    const first = FP.fileSurface(s, tab);
    assert.match(first, /Loading preview…/);
    await tick(); await tick();
    return FP.fileSurface(s, tab);
  };
  const md = await surface("docs/plan.md");
  inert(md.slice(md.indexOf("class=\"fp-body\"")), "markdown tab body");
  assert.match(md, /data-act="fp-format" data-id="preview" aria-pressed="true"/);
  assert.match(md, /&lt;script&gt;/, "raw HTML shows as text");
  const csv = await surface("cases.CSV");
  assert.match(csv, /2 rows · 3 columns/);
  assert.match(csv, /<td>0001<\/td><td>ไทย,ไทย<\/td><td>He said &quot;Hi&quot;\nnext<\/td>/);
  assert.match(csv, /<td>&lt;img&gt;<\/td><td><\/td>/);
  assert.doesNotMatch(csv, /<img|\uFEFF/);
  const tsv = await surface("sample.tsv");
  assert.match(tsv, /1 row · 2 columns/);
  assert.match(tsv, /<td>x,y<\/td>/);
  assert.doesNotMatch(tsv, /partial/);
  assert.match(tsv, /fp-truncated/);
  assert.match(await surface("bad.csv"), /Invalid CSV quotes/);
  const { csvPreview, csvTable } = await import("../ui/csv-preview.js");
  assert.match(csvTable([["Ref","Time"],["001","1.7"]], 2, "x.csv"), /<td>001<\/td><td class="fp-number">1.7<\/td>/);
  assert.deepEqual(csvPreview('a,b\r1,2\r3,', ',').rows, [['a','b'],['1','2'],['3','']]);
  assert.equal(csvPreview('x\n'.repeat(8000) + 'a,b', ',').limited, true);
  assert.equal(csvPreview(','.repeat(5000), ',').limited, true);
  const tab = { key: "file:cases.CSV", resource: "cases.CSV", tool: "file" };
  s.rightPanel.byCtx["w/t1"] = { tabs: [tab], active: tab.key };
  const toggle = listeners.find(([type]) => type === "click")[1];
  for (const id of ["source", "preview"]) {
    toggle({ target: { closest: () => ({ dataset: { act: "fp-format", id } }) }, preventDefault() {}, stopPropagation() {} });
    assert.match(FP.fileSurface(s, tab), id === "source" ? /class="fp-code"/ : /class="fp-csv"/);
  }
  const big = await surface("big.rs");
  assert.match(big, /class="fp-truncated"/);
  assert.match(big, /Showing the first 128 KiB of 195 KiB/);
  assert.match(big, /26000 lines/);
  const img = await surface("shot.png");
  assert.match(img, /<div class="fp-image"><img tabindex="0" src="data:image\/png;base64,iVBORw0KGgo=" alt="shot.png" width="1440" height="900"/);
  assert.match(img, /1440 × 900/);
  assert.doesNotMatch(await surface("huge.png"), /<img/, "over 24 MP: no image");
  const gone = await surface("old-notes.md");
  assert.match(gone, /This file isn&#39;t in the worktree any more/);
  assert.match(gone, /old-notes.md was moved or deleted\./);
  assert.match(gone, /data-act="panel-open" data-id="file">.*Search files/);
  assert.match(gone, /data-act="panel-close" data-id="file:old-notes.md">Close tab/);
  assert.equal(FP.fileAlert(s, { resource: "old-notes.md" }), true, "the tab shows a warning glyph");
  assert.match(await surface("report.pdf"), /Preview isn&#39;t supported for this file type yet/, "ordinary picker previews do not grant media access");
  assert.match(await surface("broken.txt"), /Can&#39;t preview this file.*UTF-8/s);
  assert.match(await surface("unlinked.md"), /Open this file again/, "no selection after a restart");
  assert.match(await surface("odd.md"), /Preview unavailable for this file\./, "a malformed reply is an error state");
  assert.doesNotMatch(md, /class="pc-box"/, "no selection on Markdown preview");
  // Open file: the picker returns a selection ID, read by ID. Browsing never attaches or posts.
  const picked = await FP.browseFile(s);
  assert.deepEqual(picked, { path: "src/picked.rs", title: "picked.rs" });
  const pickedHtml = await surface("src/picked.rs");
  assert.match(pickedHtml, /fn x\(\) \{\}/);
  assert.deepEqual(ops.at(-1), ["file.view", { taskId: "t1", selectionId: "sel-1" }]);
  assert.deepEqual([...new Set(ops.map(([op]) => op))].sort(), ["file.browse", "file.view"], "only file.browse and file.view");
  const source = readFileSync(join(HERE, "../ui/file-preview.js"), "utf8");
  assert.doesNotMatch(source, /message\.post|file\.attach|innerHTML\s*=|location\.|window\.open|\.href\s*=/, "no posting, attaching or navigation");
  assert.ok(paints > 0);
}

// ---------- a Markdown attachment opens formatted, with who posted it and the default-app button (11b) ----------
{
  const { stamp } = await import("../ui/dates.js");
  const at = new Date(); at.setHours(0, 40, 0, 0);
  const ops = [];
  const invoke = async (op, p) => {
    ops.push([op, p]);
    if (op === "file.viewLocated") return { state: "ok", kind: "markdown", text: "# From a post", path: "doc.md" };
    if (op === "attachment.get" && p.id === "a1") return { text: "# B0 browser isolation decision\n\n- Windows: 19 of 22\n\n<script>x</script>" };
    if (op === "attachment.get") return { text: "plain *text*" };
    if (op === "attachment.open") return null;
    throw Error("unexpected " + op);
  };
  const s = { workspaceId: "w", taskId: "t1", threadFor: "t1", rightPanel: { byCtx: {}, flag: false },
    thread: [{ id: "m1", author: "Codex-EH", createdAt: at.getTime(), attachments: [{ id: "a1", name: "b0-browser-isolation.md", kind: "file", size: 8500 }, { id: "a2", name: "notes.txt", kind: "file", size: 12 }] }] };
  const before = listeners.length;
  FP.installFilePreview({ state: s, invoke, paint: () => {} });
  const surface = async (resource, title) => {
    const tab = { key: "file:" + resource, tool: "file", resource, title };
    FP.fileSurface(s, tab); await tick(); await tick();
    return FP.fileSurface(s, tab);
  };
  assert.match(await surface("located:m1:D:/folder/doc.md", "doc.md"), /<h1>From a post<\/h1>/);
  assert.deepEqual(ops.pop(), ["file.viewLocated", { taskId: "t1", messageId: "m1", path: "D:/folder/doc.md" }]);
  s.thread[0].attachments.push({id: "a3", name: "movie.mp4", kind: "file"});
  assert.match(await surface("attachment:m1:a3", "movie.mp4"), /<century-media data-task="t1" data-resource="attachment:m1:a3"/);
  assert.match(await surface("located:m1:D:/folder/book.pdf", "book.pdf"), /data-kind="pdf"/);
  assert.deepEqual(ops, [], "media bytes never go through the text or base64 loaders");
  const md = await surface("attachment:m1:a1", "b0-browser-isolation.md");
  assert.match(md, /class="file-view" data-kind="markdown"/, "a .md attachment is Markdown, not code");
  assert.match(md, /data-act="fp-format" data-id="preview" aria-pressed="true"/, "it opens on Preview");
  assert.match(md, /<h1>B0 browser isolation decision<\/h1>/);
  assert.match(md, /&lt;script&gt;/);
  inert(md.slice(md.indexOf('class="fp-body"')), "attachment markdown body");
  const crumb = md.slice(md.indexOf('class="fp-crumbs"'), md.indexOf("</nav>"));
  assert.ok(crumb.includes("<span>" + "Codex-EH · " + stamp(at.getTime()) + "</span>"), "the bar starts with author · time: " + crumb);
  assert.match(crumb, /class="fp-crumb-last">b0-browser-isolation.md</);
  assert.match(md, /data-act="fp-open-default" title="Open in default app" aria-label="Open in default app" data-id="a1"/);
  const txt = await surface("attachment:m1:a2", "notes.txt");
  assert.match(txt, /data-kind="text"/, "other attachments stay text");
  assert.doesNotMatch(txt, /data-act="fp-format"/);
  // The default-app button opens the attachment with its own app.
  const click = listeners.slice(before).find(([t]) => t === "click")[1];
  const el = { dataset: { act: "fp-open-default", id: "a1" }, disabled: false };
  click({ target: { closest: (sel) => (sel.includes("fp-") ? el : null) }, preventDefault() {}, stopPropagation() {} });
  await tick();
  assert.deepEqual(ops.at(-1), ["attachment.open", { taskId: "t1", id: "a1" }]);
}

// ---------- launcher: Open file has shipped alongside Terminal, Review changes and Browser ----------
{
  const s = { workspaceId: "w", taskId: "t", rightPanel: { byCtx: {}, flag: false } };
  const html = RP.launcher(s, { id: "t" }, {});
  assert.match(html, /data-act="panel-open" data-id="file">.*?Files in this folder/);
  for (const id of ["review", "terminal"]) assert.match(html, new RegExp('data-id="' + id + '">'), id + " shipped (P2, P4)");
  assert.match(html, /data-id="browser">/, "Browser is available");
  assert.equal(RP.toolReady(s, "file"), true);
}
console.log("PASS file preview: hostile Markdown inert, code escaped with line numbers and truncation note, image type / 4 MiB / 24 MP caps, missing / expired / error / not-supported states, Open file through a selection ID only, selection starts empty.");

// ---------- Chrome ----------
if (!process.env.CHROME_PATH) {
  console.log("SKIP file preview in Chrome (set CHROME_PATH to run it).");
  process.exit(0);
}
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const { encodePng } = await import("./visual/png.mjs");
const UI = resolve(HERE, "../ui");
const OUT = join(HERE, "visual/out/file-preview");
mkdirSync(OUT, { recursive: true });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".png": "image/png" };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = resolve(UI, "." + (path === "/" ? "/index.html" : path));
  if (!(file === UI || file.startsWith(UI + sep)) || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[extname(file)] || "application/octet-stream" });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await launch();

// A 960 × 600 screenshot-like image for the image tab.
const W = process.env.CENTURY_COMMENT_IMAGE ? 1440 : 960, H = W * 5 / 8, px = Buffer.alloc(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4, side = x < 150, bar = y < 28, card = x > 190 && x < 900 && y > 70 && y < 400 && (y - 70) % 110 < 90;
  const v = bar ? 22 : side ? 16 : card ? 30 : 11;
  px[i] = v; px[i + 1] = v; px[i + 2] = v + 2; px[i + 3] = 255;
  if (card && x > 210 && x < 214 + ((y * 7) % 300) && (y - 70) % 110 > 20 && (y - 70) % 110 < 26) { px[i] = 200; px[i + 1] = 200; px[i + 2] = 205; }
}
const reference = process.env.CENTURY_COMMENT_IMAGE;
const PNG = "data:image/png;base64," + (reference ? readFileSync(reference) : encodePng({ width: W, height: H, data: px })).toString("base64");
const viewsJs = readFileSync(join(UI, "views.js"), "utf8").split("\n").slice(732, 760).join("\n");
const NOTES = "# Right panel: tech plan\n\nThe panel grows today's desk inspector. Each tool is a tab; the Details tab keeps Files, Steps, People and Channel.\n\n### Terminal\n\n- Reuse the card's PTY from task-terminal.js. Docking moves the view, not the process.\n- Pop out returns it to the Terminal page with its scrollback.\n\n### Browser\n\n- Tauri v2 child webview, loopback only: 127.0.0.1, ::1, localhost.\n\n```\nallowed = [\"127.0.0.1\", \"::1\", \"localhost\"]\n```\n\nAny other host opens in the system browser. <script>window.__pwned = 1</script> [link](https://evil.example) ![x](https://evil.example/x.png)";
const B0_MD = "# B0 browser isolation decision\n\nNeither OS passes. An in-panel browser is unsafe for v1. A single request outside the pinned origin fails B0, even if the page never renders.\n\n- Windows WebView2: 19 of 22 escaped\n- macOS WKWebView: 12 of 22 escaped\n\n## Decision\n\n" + Array.from({ length: 40 }, (_, i) => "- Keep embedding off (" + (i + 1) + ")").join("\n") + "\n\n<img src=x onerror=\"window.__pwned=1\">";
const FILES = [
  { path: "designs/batch-2/notes/tech-right-panel.md", kind: "markdown", exists: true },
  { path: "relays/png/R-a-settings-relays.png", kind: "image", exists: true },
  { path: "designs/batch-2/notes/old-notes.md", kind: "markdown", exists: true },
];
const backend = `(() => { queueMicrotask(() => {
  const core = window.__TAURI__.core, real = core.invoke;
  window.__ops = []; window.__posts = [];
  const windowApi = window.__TAURI__.window || (window.__TAURI__.window = {});
  const originalWindow = windowApi.getCurrentWindow?.() || {};
  windowApi.getCurrentWindow = () => Object.assign(originalWindow, {label:"main", onCloseRequested: async fn => { window.__closeEditor = fn; }});
  const MD = ${JSON.stringify(B0_MD)};
  const FILES = ${JSON.stringify(FILES)}, NOTES = ${JSON.stringify(NOTES)}, PNG = ${JSON.stringify(PNG)}, CODE = ${JSON.stringify(viewsJs)};
  const view = (p) => {
    if (p.selectionId === "sel-env") return { state:"ok",path:".env.local",private:true,revealed:!!p.showValues,baseHash:"hash",kind:"text",text:p.showValues?"KEY=private-fixture":"KEY=••••••" };
    if (p.selectionId === "sel-views") return { baseHash:"original", state: "ok", kind: "text", path: "repos/century/ui/views.js", size: CODE.length, truncated: false, text: CODE };
    if (p.path === FILES[0].path) return { state: "ok", kind: "markdown", path: p.path, size: NOTES.length, truncated: false, text: NOTES };
    if (p.path === FILES[1].path) return { state: "ok", kind: "image", path: p.path, size: PNG.length, truncated: false, dataUrl: PNG, width: ${W}, height: ${H} };
    if (p.path === FILES[2].path) return { state: "unavailable", path: p.path, reason: "This file is no longer available in the project." };
    return Promise.reject("Attach this file or reference it on the selected card first.");
  };
  core.invoke = (cmd, args) => {
    const op = String(args?.op || cmd), p = args?.payload || {};
    window.__ops.push(op);
    if (op === "task.thread" && window.__csv) return Promise.resolve(real(cmd,args)).then(rows =>
      [...rows, { taskId:p.taskId, id:"csv-post", seq:955, author:"Crab", kind:"result", createdAt:Date.now(),
        body:"Desktop test results are attached.", attachments:[{id:"csv-id",name:"desktop-tests.csv",kind:"file",mime:"text/csv",size:920}] }]);
    if (op === "attachment.get" && p.id === "csv-id") return Promise.resolve({ text: 'Test ID,Area,Scenario,Platform,Result,Time (s)\\n0001,Board,"Claim, then review",macOS,Passed,4.5\\n0002,Chat,Reply,Windows,Passed,7.6\\n0003,Files,ภาษาไทย,macOS,Passed,2.6\\n0004,Sync,Reconnect,Windows,Failed,5.7' });
    if (op === "task.thread" && window.__md) return Promise.resolve(real(cmd,args)).then(rows => {
      const at = new Date(); at.setHours(0, 40, 0, 0);
      return [...rows, { taskId: p.taskId, id: "md-post", seq: 950, author: "Codex-EH", kind: "result", createdAt: at.getTime(), body: "B0 is done. The decision note is attached:",
        attachments: [{ id: "md-id", name: "b0-browser-isolation.md", kind: "file", mime: "text/markdown", size: 8500 }] }];
    });
    if (op === "attachment.get" && p.id === "md-id") return Promise.resolve({ text: MD });
    if (op === "attachment.open") { window.__opened = p; return Promise.resolve(); }
    if (op === "task.thread" && (window.__lost || window.__posts.length > 1)) return Promise.resolve(real(cmd,args)).then(rows => {
      const saved = window.__posts[1] || window.__posts[0], taskId = p.taskId;
      const m = { taskId, author:"You", kind:"note", createdAt:Date.now() };
      const code = { version:1,kind:"code",path:FILES[0].path,startLine:1,endLine:2,contentHash:saved.anchor.contentHash };
      return [...rows,
        {...m,id:saved.quoteOf,seq:901,body:"",attachments:[{id:"crop-id",name:"region.png",kind:"image",mime:"image/png",size:123,w:300,h:148}]},
        {...m,...saved,id:"posted",seq:902},
        {...m,id:"snippet",seq:903,body:"",attachments:[{id:"snippet-id",name:"lines.txt",kind:"file",mime:"text/plain",size:80}]},
        {...m,id:"stale",seq:904,body:"Please check",quoteOf:"snippet",anchor:code},
        {...m,id:"missing",seq:905,body:"Please check",quoteOf:"snippet",anchor:{...code,path:"other.js"}},
        {...m,id:"gone",seq:906,body:"Please check",quoteOf:"snippet",anchor:{...code,kind:"diff",commit:"f".repeat(40),side:"old"}},
        {...m,id:"foreign",seq:907,body:"Remote",quoteOf:"snippet",anchor:{...code,contentHash:"a".repeat(64)}}];
    });
    if (op === "attachment.get" && p.id === "snippet-id") return Promise.resolve({text:"1  const a = 1;\\n2  const b = 2;"});
    if (op === "attachment.get" && p.id === "crop-id") return Promise.resolve({ dataUrl: PNG, w:960,h:600 });
    if (op === "attachment.unstage") return Promise.resolve();
    if (op === "attachment.add") {
      window.__staged = p.excerpt;
      window.__part = p.excerptPost;
      return Promise.resolve({id:"crop-id"});
    }
    if (op === "message.post") {
      window.__posts.push(p);
      return window.__posts.length === 1 ? Promise.reject("offline") : window.__posts.length === 2 ? Promise.reject("response lost") : Promise.resolve({id:"posted"});
    }
    if (op === "task.files") return Promise.resolve(FILES);
    if (op === "file.view") { try { return Promise.resolve(view(p)); } catch (e) { return Promise.reject(e); } }
    if (op === "file.saveCopy") { window.__copy = p; return Promise.resolve({path:"notes-copy.md"}); }
    if (op === "file.save") { window.__saved = p; return window.__conflict ? Promise.reject("File changed on disk") : Promise.resolve({baseHash:"next"}); }
    if (op === "file.browse" && window.__env) return Promise.resolve({selectionId:"sel-env",path:".env.local",private:true});
    if (op === "file.browse") return Promise.resolve({ selectionId: "sel-views", path: "repos/century/ui/views.js", kind: "text" });
    return real(cmd, args);
  };
}); })();`;

async function app({ lang = "en", size = { width: 1440, height: 900 }, md = false } = {}) {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push(p.args.map((a) => a.value ?? a.description).join(" ")); });
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { ...size, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ lang, kind: "space", rich: true, chanMode: "on", theme: "dark", platform: "windows", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-general" } }) });
  if (md === "csv") await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__csv = true;" });
  else if (md) await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "window.__md = true;" });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: backend });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  await sleep(900);
  const ev = (fn) => page.evaluate(`(${fn})()`);
  const until = async (fn, what, ms = 4000) => { for (let t = 0; t < ms; t += 50) { if (await ev(fn)) return; await sleep(50); } throw Error("Timed out: " + what); };
  const click = async (sel) => { await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw Error("no " + ${JSON.stringify(sel)}); el.click(); return true; })()`); await sleep(150); };
  const shot = async (name) => {
    await page.evaluate(`document.documentElement.style.caretColor = "transparent"; document.activeElement?.blur()`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
    const { data } = await page.send("Page.captureScreenshot", { format: "png" });
    writeFileSync(join(OUT, name), Buffer.from(data, "base64"));
  };
  return { page, ev, until, click, shot, errors };
}

try {
  for (const lang of ["en", "th"]) {
    const csv = await app({ lang, md: "csv" });
    await csv.until(() => document.querySelector('[data-ci-preview="csv-id"]'), "CSV attachment");
    await csv.click('[data-ci-preview="csv-id"] summary');
    await csv.until(() => document.querySelector(".ci-csv-grid .fp-csv"), "Inline table");
    await csv.click('[data-sheet] .fp-format:last-child');
    assert.ok(await csv.ev(() => document.querySelector(".ci-csv-grid").hidden));
    await csv.click('[data-sheet] .fp-format:first-child');
    await csv.click('[data-act="panel-attachment"][data-file="csv-id"]');
    await csv.until(() => document.querySelector(".file-view .fp-csv"), "Panel table");
    assert.equal(await csv.ev(() => document.querySelector(".file-view .fp-csv td").textContent), "0001");
    assert.equal(await csv.ev(() => document.querySelector(".file-view td.fp-number").textContent), "4.5");
    assert.ok(await csv.ev(() => {
      const grid = document.querySelector(".ci-csv-grid");
      return grid.scrollWidth <= grid.clientWidth || !document.querySelector(".ci-csv-grid-hint").hidden;
    }));
    await csv.shot("csv-table-" + lang + ".png");
    await csv.click('.file-view [data-act="fp-format"][data-id="source"]');
    await csv.until(() => document.querySelector(".file-view .fp-code"), "CSV source");
    await csv.shot("csv-source-" + lang + ".png");
    assert.deepEqual(csv.errors, []);
    await csv.page.close();
  }
  const a = await app();
  await a.until(() => document.querySelector("#sheet[open] .work-panel"), "work panel");
  const surface = () => a.ev(() => document.querySelector("#sheet .work-panel").dataset.surface);
  const kind = () => a.ev(() => document.querySelector("#sheet .file-view")?.dataset.kind || "");

  // Open file from the launcher: enabled without the dev flag, picker stub, a selection-ID read.
  await a.click("#sheet .panel-add");
  assert.equal(await a.ev(() => document.querySelector('#sheet .launch-row[data-id="file"]').disabled), false, "Open file is enabled");
  await a.click('#sheet .launch-row[data-id="file"]');
  await a.until(() => document.querySelector('#sheet .file-view[data-kind="text"] .fp-line'), "code tab");
  assert.equal(await surface(), "tool");
  assert.equal(await a.ev(() => document.querySelector('#sheet .panel-bar [aria-pressed="true"][data-act="panel-tab"]').dataset.id), "file:repos/century/ui/views.js");
  const lines = await a.ev(() => [...document.querySelectorAll("#sheet .fp-line")].length);
  assert.ok(lines >= 20, "code lines: " + lines);
  assert.equal(await a.ev(() => getComputedStyle(document.querySelector("#sheet .fp-line"), "::before").content), '"1"', "line numbers");
  assert.equal(await a.ev(() => document.querySelector("#sheet .fp-line").tabIndex), 0);
  await a.shot("03c-code.png");
  await a.click('.fp-line[data-n="3"]');
  await a.ev(() => document.querySelector('.fp-line[data-n="5"]').dispatchEvent(new MouseEvent("click",{shiftKey:true,bubbles:true})));
  assert.equal(await a.ev(() => document.querySelectorAll(".fp-line.pc-selected").length),3);
  await a.shot("03c-comment.png");
  await a.click(".pc-cancel");

  await a.click('[data-act="fp-edit"]');
  await a.ev(() => {
    const area = document.querySelector('.fp-editor textarea');
    area.value = "const edited = true;";
    area.dispatchEvent(new Event("input", { bubbles:true }));
    window.confirm = () => { throw Error("window.confirm is not used"); };
    window.__conflict = true;
  });
  assert.ok(await a.ev(() => !!document.querySelector(".panel-tab.fp-dirty")));
  // Closing the window waits for the answer; the safe button has focus and Escape / Cancel keep the edits.
  await a.ev(() => { window.__stopped = false; window.__closeEditor({preventDefault(){window.__stopped=true;}}); });
  assert.equal(await a.ev(() => document.activeElement.dataset.confirm), "no", "focus starts on the safe button");
  await a.click('.confirm-dialog [data-confirm="no"]');
  await a.until(() => window.__stopped && !document.querySelector(".confirm-dialog"), "native close cancelled");
  assert.equal(await a.ev(() => {
    document.querySelector(".fp-editor textarea").dispatchEvent(new KeyboardEvent("keydown", {key:"s",ctrlKey:true,isComposing:true,bubbles:true}));
    return !window.__saved;
  }), true, "IME Ctrl+S ignored");
  await a.click('[data-act="panel-close"]');
  await a.click('.confirm-dialog [data-confirm="no"]');
  assert.equal(await a.ev(() => document.querySelector(".fp-editor textarea").value), "const edited = true;");
  await a.click('[data-act="fp-save"]');
  assert.match(await a.ev(() => document.querySelector(".fp-save-bar").textContent), /changed on disk/);
  await a.ev(() => {
    window.__conflict = false;
    document.querySelector(".fp-editor textarea").dispatchEvent(new KeyboardEvent("keydown", {key:"s",ctrlKey:true,bubbles:true}));
  });
  await a.until(() => document.querySelector(".fp-line")?.textContent === "const edited = true;", "saved text");
  assert.equal(await a.ev(() => window.__saved.baseHash), "original");
  assert.equal(await a.ev(() => window.__saved.selectionId), "sel-views");
  assert.ok(await a.ev(() => !document.querySelector(".fp-dirty")));
  // Discard: the tab closes and stays closed after a reload.
  await a.click('[data-act="fp-edit"]');
  await a.ev(() => {
    const area = document.querySelector(".fp-editor textarea");
    area.value = "thrown away";
    area.dispatchEvent(new Event("input", { bubbles:true }));
  });
  await a.click('[data-act="panel-close"]');
  await a.click('.confirm-dialog [data-confirm="yes"]');
  await a.until(() => !document.querySelector('#sheet .panel-bar [data-id="file:repos/century/ui/views.js"]'), "discarded tab closed");
  assert.ok(await a.ev(() => !localStorage.getItem("century-right-panel-v1").includes("repos/century/ui/views.js")), "the closed tab is not saved");
  await a.ev(() => { window.__env = true; });
  await a.click("#sheet .panel-add");
  await a.click('#sheet .launch-row[data-id="file"]');
  await a.until(() => document.querySelector(".fp-line")?.textContent === "KEY=••••••", "private mask");
  assert.equal(await a.ev(() => document.querySelector('[data-act="fp-edit"]').disabled), true);
  await a.click('[data-act="fp-values"]');
  await a.until(() => document.querySelector(".fp-line")?.textContent === "KEY=private-fixture", "explicit reveal");
  await a.click(".fp-line");
  assert.ok(await a.ev(() => !document.querySelector(".pc-selected,.pc-cancel")));
  assert.ok(await a.ev(() => !JSON.stringify(localStorage).includes("private-fixture") && !JSON.stringify(localStorage).includes(".env.local")));
  await a.click('[data-act="fp-edit"]');
  await a.click('[data-act="fp-discard"]');
  await a.click('[data-act="fp-values"]');
  assert.equal(await a.ev(() => document.querySelector(".fp-line").textContent), "KEY=••••••");
  await a.click('[data-act="panel-close"]');
  console.log("PASS Chrome editor dirty close, stale save, Ctrl+S, private mask, reveal, discard and exclusion from comments and storage");

  // Details > Files: a linked file opens as a tab (Markdown, inert), Preview / Source.
  await a.click('#sheet .panel-bar [data-id="details"]');
  await a.click('#sheet .work-panel .desk-tabs [data-id="evidence"]');
  await a.until(() => document.querySelector('#sheet #artifact-files [data-act="preview-file"]'), "Details Files list");
  await a.click('#sheet #artifact-files [data-act="preview-file"][data-id="designs/batch-2/notes/tech-right-panel.md"]');
  await a.until(() => document.querySelector('#sheet .file-view[data-kind="markdown"] .fp-markdown h1'), "markdown tab");
  assert.equal(await a.ev(() => document.querySelector("#sheet .artifact-preview") === null), true, "no inline preview in Details");
  assert.equal(await a.ev(() => document.querySelector("#sheet .fp-markdown").textContent.includes("<script>window.__pwned = 1</script>")), true, "raw HTML shows as text");
  assert.equal(await a.ev(() => window.__pwned === undefined && !document.querySelector("#sheet .fp-markdown :is(script, a, img, iframe)")), true, "nothing active");
  assert.equal(await a.ev(() => Math.round(document.querySelector("#sheet .work-panel").getBoundingClientRect().width)), 520);
  await a.shot("03a-markdown.png");
  await a.click('#sheet [data-act="fp-format"][data-id="source"]');
  assert.equal(await kind(), "markdown");
  assert.ok(await a.ev(() => document.querySelectorAll("#sheet .fp-code .fp-line").length > 5), "Source shows the text with line numbers");
  await a.click('#sheet [data-act="fp-format"][data-id="preview"]');

  // Image: contain sizing inside the panel.
  await a.click('#sheet .panel-bar [data-id="details"]');
  await a.click('#sheet #artifact-files [data-act="preview-file"][data-id="relays/png/R-a-settings-relays.png"]');
  await a.until(() => document.querySelector("#sheet .fp-image img")?.complete, "image tab");
  const box = await a.ev(() => { const img = document.querySelector("#sheet .fp-image img"), body = document.querySelector("#sheet .fp-body").getBoundingClientRect(), r = img.getBoundingClientRect(); return { w: r.width, h: r.height, bw: body.width, bh: body.height, fit: getComputedStyle(img).objectFit }; });
  assert.ok(box.w <= box.bw && box.h <= box.bh && Math.abs(box.w / box.h - W / H) < 0.02, "contain: " + JSON.stringify(box));
  assert.equal(box.fit, "contain");
  assert.match(await a.ev(() => document.querySelector("#sheet .fp-meta").textContent), new RegExp(W+" × "+H));
  await a.shot("03b-image.png");

  // Missing (08a): warning on the tab, why, Search files / Close tab.
  await a.click('#sheet .panel-bar [data-id="details"]');
  await a.click('#sheet #artifact-files [data-act="preview-file"][data-id="designs/batch-2/notes/old-notes.md"]');
  await a.until(() => document.querySelector('#sheet .file-view[data-kind="unavailable"]'), "missing state");
  assert.match(await a.ev(() => document.querySelector("#sheet .fp-state").textContent), /This file isn't in the worktree any more.*old-notes\.md was moved or deleted\./s);
  assert.equal(await a.ev(() => Boolean(document.querySelector('#sheet .panel-bar [aria-pressed="true"] .glyph path[d^="M12 3 2.5"]'))), true, "warning glyph on the tab");
  await a.shot("08a-missing.png");
  const before = await a.ev(() => JSON.parse(localStorage.getItem("century-right-panel-v1"))["ws1/t1"].tabs.length);
  await a.click("#sheet .fp-state .fp-close");
  assert.equal(await a.ev(() => JSON.parse(localStorage.getItem("century-right-panel-v1"))["ws1/t1"].tabs.length), before - 1, "Close tab");
  // Reopening a file selects its tab.
  await a.click('#sheet .panel-bar [data-id="details"]');
  await a.click('#sheet #artifact-files [data-act="preview-file"][data-id="designs/batch-2/notes/tech-right-panel.md"]');
  assert.equal(await a.ev(() => JSON.parse(localStorage.getItem("century-right-panel-v1"))["ws1/t1"].tabs.length), before - 1, "reopen selects the existing tab");

  // Nothing posted, attached or shared.
  const ops = await a.ev(() => window.__ops);
  assert.deepEqual(ops.filter((op) => /message\.post|file\.attach|file\.pick|attachment\.add|share/i.test(op)), [], "browsing never attaches or posts");
  assert.ok(ops.includes("file.browse") && ops.includes("file.view"));
  assert.deepEqual(a.errors, []);
  await a.page.close();
  for (const lang of ["en","th"]) {
    const b = await app({lang});
    await b.until(() => document.querySelector("#sheet[open] .work-panel"), "panel");
    await b.click('#sheet .work-panel .desk-tabs [data-id="evidence"]');
    await b.click('#sheet #artifact-files [data-act="preview-file"][data-id="relays/png/R-a-settings-relays.png"]');
    await b.until(() => document.querySelector("#sheet .fp-image img")?.naturalWidth, "image ready");
    const [x,y] = await b.ev(() => {
      const r = document.querySelector("#sheet .fp-image img").getBoundingClientRect();
      return [Math.round(r.left+98),Math.round(r.top+66)];
    });
    for (const [type,dx,dy] of [["mousePressed",0,0],["mouseMoved",150,74],["mouseReleased",150,74]])
      await b.page.send("Input.dispatchMouseEvent",{type,x:x+dx,y:y+dy,button:"left",buttons:type === "mouseReleased" ? 0 : 1, clickCount:1});
    await b.until(() => document.querySelector(".pc-image textarea"), "drag to comment");
    await b.page.send("Input.insertText",{text: lang === "en" ? 'The relay badge should say "Personal relay", not just "Personal".' : 'ป้ายรีเลย์ควรเขียนว่า “รีเลย์ส่วนตัว” ไม่ใช่แค่ “ส่วนตัว”'});
    assert.deepEqual(await b.ev(() => { const r = document.querySelector(".pc-mark"); return [r.offsetWidth,r.offsetHeight]; }),[150,74]);
    await b.shot("03b-comment-"+lang+".png");
    await b.click(".pc-send");
    await b.until(() => document.querySelector(".pc-preview img")?.naturalWidth, "consent crop");
    await b.shot("09a-consent-"+lang+".png");
    await b.click(".pc-cancel");
    assert.ok(await b.ev(() => document.querySelector(".pc-box textarea").value.length));
    assert.deepEqual(await b.ev(() => window.__ops.filter(op => ["message.post","attachment.add"].includes(op))),[]);
    await b.click(".pc-send");
    await b.click(".pc-consent .pc-send");
    await b.until(() => document.querySelector(".pc-error"), "retry keeps draft");
    await b.until(() => document.querySelector(".pc-chip img")?.naturalWidth, "failed comment keeps the crop");
    assert.deepEqual(await b.ev(() => { const img = document.querySelector(".pc-chip img"); return [img.offsetWidth,img.offsetHeight]; }),[54,27]);
    assert.equal(await b.ev(() => document.querySelectorAll(".pc-error footer button .glyph").length),2);
    assert.equal(await b.ev(() => !!document.querySelector(".pc-error .pc-cancel")),false);
    assert.ok(await b.ev(() => document.querySelector(".pc-failure[role=alert] .glyph") !== null));
    await b.shot("09d-retry-"+lang+".png");
    if (lang === "en") {
      await b.ev(() => {
        window.__lost = true;
        const input = document.querySelector(".pc-error textarea");
        input.value = "An edit after the response was lost";
        input.dispatchEvent(new Event("input",{bubbles:true}));
      });
      await b.click(".pc-send");
      await b.until(() => document.querySelector(".pc-failure")?.textContent.includes("first version"),"show already posted warning");
      assert.equal(await b.ev(() => document.querySelector(".pc-error textarea").value),"An edit after the response was lost");
      assert.equal(await b.ev(() => window.__posts.length),1);
      await b.click(".pc-send");
      await b.until(() => document.querySelector(".pc-consent .pc-send"),"new comment needs consent");
      await b.click(".pc-consent .pc-send");
    } else await b.click(".pc-send");
    await b.until(() => window.__posts.length === 2, "retry");
    const posts = await b.ev(() => window.__posts);
    assert.equal(await b.ev(() => window.__part), posts[1].quoteOf);
    if (lang === "en") {
      assert.notEqual(posts[0].quoteOf,posts[1].quoteOf);
      assert.equal(posts[1].body,"An edit after the response was lost");
    } else assert.deepEqual(posts[0], posts[1]);
    assert.equal(posts[0].anchor.kind,"image");
    assert.equal(posts[0].replyTo,undefined);
    assert.equal(posts[0].excerptId,"crop-id");
    assert.ok(posts[0].quoteOf);
    assert.equal(await b.ev(() => window.__staged),true);
    assert.equal(await b.ev(() => window.__ops.filter(op => op === "attachment.add").length),2);
    assert.equal(await b.ev(() => window.__ops.filter(op => op === "attachment.unstage").length),1);
    await b.until(() => document.querySelector('[data-act="jump-anchor"][data-id="posted"]'), "quoted post");
    await b.click('[data-act="jump-anchor"][data-id="posted"]');
    await b.until(() => document.querySelector(".pc-mark") && !document.querySelector(".pc-box"), "jump back to the region");
    await b.shot("jump-region-"+lang+".png");
    await b.click('[data-act="jump-anchor"][data-id="stale"]');
    await b.until(() => document.querySelector(".pc-warning button"), "stale file");
    assert.equal(await b.ev(() => !!document.querySelector(".pc-selected")),false);
    await b.shot("09b-stale-"+lang+".png");
    await b.click(".pc-warning button");
    await b.until(() => document.querySelector(".pc-excerpt pre"), "quoted lines");
    await b.click('[data-act="jump-anchor"][data-id="missing"]');
    await b.until(() => document.querySelector(".pc-excerpt h3") && document.querySelector(".pc-excerpt pre"), "private excerpt");
    await b.shot("09c-private-"+lang+".png");
    await b.click('[data-act="jump-anchor"][data-id="gone"]');
    await b.until(() => document.querySelector(".pc-warning") && document.querySelector(".pc-excerpt pre"), "missing commit");
    await b.shot("09b2-gone-"+lang+".png");
    await b.click('[data-act="jump-anchor"][data-id="foreign"]');
    await b.until(() => document.querySelector(".file-view .pc-excerpt pre"),"incomparable private anchor");
    assert.equal(await b.ev(() => !!document.querySelector(".pc-warning, .pc-unavailable")),false);
    await b.click('#sheet .panel-bar [data-id="details"]');
    await b.click('#sheet .work-panel .desk-tabs [data-id="evidence"]');
    await b.click('#sheet .ci-side [data-act="panel-attachment"][data-file="crop-id"]');
    await b.until(() => document.querySelector("#sheet .fp-image img")?.naturalWidth, "attached image");
    await b.ev(() => document.querySelector(".fp-image img").dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowRight",bubbles:true})));
    await b.ev(() => {
      const text = document.querySelector(".pc-box textarea");
      text.value = "Review this region"; text.dispatchEvent(new Event("input",{bubbles:true}));
    });
    await b.click(".pc-send");
    await b.until(() => window.__posts.length === 3, "quote existing image directly");
    const attached = await b.ev(() => window.__posts[2]);
    assert.equal(await b.ev(() => window.__staged),false);
    assert.equal(attached.quoteOf,posts[1].quoteOf);
    assert.equal(attached.anchor.attachmentId,"crop-id");
    assert.equal(attached.replyTo,undefined);
    assert.equal(attached.excerptId,undefined);
    assert.deepEqual(b.errors,[]);
    await b.page.close();
  }
  console.log("PASS file preview and panel comments in Chrome: EN/TH selection, consent, cancel, retry, quote jumps, excerpt fallback and attached image.");

  // Markdown card (11a, 11b): Open shows the attachment formatted in the panel, the arrow opens the
  // default app, the folded Preview renders Markdown (clipped, inert) and Esc returns to the card.
  for (const lang of ["en", "th"]) {
    const c = await app({ lang, md: true });
    const open = '#sheet .ci-file [data-act="panel-attachment"][data-file="md-id"]';
    await c.until(() => document.querySelector('#sheet .ci-file [data-act="panel-attachment"][data-file="md-id"]'), "Markdown card");
    if (await c.ev(() => !document.querySelector("#sheet .live-desk.conv.inspector-folded"))) await c.click("#sheet .desk-context-toggle");
    await c.until(() => document.querySelector("#sheet .live-desk.conv.inspector-folded"), "panel closed");
    await c.ev(() => document.querySelector('#sheet .ci-file [data-act="panel-attachment"]').scrollIntoView({ block: "center" }));
    await c.click(open);
    await c.until(() => !document.querySelector("#sheet .live-desk.conv.inspector-folded"), "the panel opens");
    await c.until(() => document.querySelector('#sheet .work-panel .file-view[data-kind="markdown"] .fp-markdown h1'), "Markdown opens formatted in the panel");
    assert.equal(await c.ev(() => document.querySelector("#sheet .fp-markdown h1").textContent), "B0 browser isolation decision");
    assert.equal(await c.ev(() => window.__pwned), undefined);
    assert.match(await c.ev(() => document.querySelector("#sheet .fp-crumbs").textContent), /^Codex-EH · \S+.*b0-browser-isolation\.md$/);
    assert.equal(await c.ev(() => document.querySelector('#sheet .fp-format[aria-pressed="true"]').dataset.id), "preview");
    await c.ev(() => document.querySelector('#sheet .ci-file [data-act="panel-attachment"]').scrollIntoView({ block: "center" }));
    await c.shot("11b-md-open-in-panel-" + lang + ".png");
    assert.equal(await c.ev(() => !!document.querySelector('[data-act="fp-edit"],[data-act="fp-save"]')), false);
    await c.click('[data-act="fp-save-copy"]');
    assert.equal(await c.ev(() => window.__copy.resource), "attachment:md-post:md-id");
    await c.click('#sheet .fp-tool[data-act="fp-open-default"]');
    assert.deepEqual(await c.ev(() => window.__opened), { taskId: await c.ev(() => window.__opened?.taskId), id: "md-id" });
    await c.ev(() => document.querySelector("#sheet .fp-body").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    await c.until(() => document.activeElement?.matches?.('[data-act="panel-attachment"][data-file="md-id"]'), "Esc returns focus to the card's Open");
    await c.ev(() => { window.__opened = null; });
    await c.click('#sheet .ci-file [data-act="ci-file-open"][data-id="md-id"]');
    assert.equal(await c.ev(() => window.__opened?.id), "md-id", "the arrow opens the default app");
    await c.click('#sheet .ci-file .ci-preview summary');
    await c.until(() => document.querySelector("#sheet .ci-preview-body.is-md h1"), "the folded Preview renders Markdown");
    assert.equal(await c.ev(() => document.querySelectorAll("#sheet .ci-preview-body.is-md li").length > 0), true);
    assert.equal(await c.ev(() => !!document.querySelector("#sheet .ci-preview-body.is-md .ci-preview-more")), true, "clip note");
    assert.equal(await c.ev(() => !!document.querySelector("#sheet .ci-preview-body img")), false);
    await c.ev(() => document.querySelector("#sheet .ci-preview-body.is-md").scrollIntoView({ block: "center" }));
    await c.shot("11a-md-file-card-" + lang + ".png");
    assert.deepEqual(c.errors, []);
    await c.page.close();
  }
  console.log("PASS Markdown attachments in Chrome (EN/TH): Open in the panel formatted with author · time, default app, inline formatted Preview with clip note, Esc focus return.");
} finally {
  await browser.close();
  server.close();
}
