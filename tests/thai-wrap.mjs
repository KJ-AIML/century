#!/usr/bin/env node
// Batch 1 · S2 language: Thai loanwords stay whole at a line end, only in Century's own copy.
// Static: ICU (Intl.Segmenter "th", the same family as WebView2) splits all six loanwords in the
// frame 04 dialog copy; after glue each one has a WORD JOINER at every inner grapheme boundary, so
// no line may break inside it; glue is a no-op in English and when the switch is off; agent and
// message text (Markdown, translate="no", terminals, inputs) is never touched; Settings › General
// has "Language · ภาษา", the switch (default on) and the preview; Noto Sans Thai (OFL) is bundled.
// With CHROME_PATH set, in the real app: the font loads, the frame 04 copy wraps at 284 px and
// every width from 160 to 420 px without splitting a loanword, agent text keeps no joiners, and
// English, the switch and the language button apply at once.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, readdirSync, existsSync, statSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../ui");
const read = (f) => readFileSync(join(UI, f), "utf8");
const WJ = "⁠";

// The six loanwords the mockup's ICU check found split, in the frame 04 "New card" help text.
const SIX = ["เอเจนต์", "โปรเจกต์", "เทอร์มินัล", "อัปโหลด", "คลาวด์", "แดชบอร์ด"];
const FRAME04 = "มอบหมายให้เอเจนต์ในโปรเจกต์นี้ แล้วเปิดเทอร์มินัลเพื่อดูความคืบหน้า ผลลัพธ์จะอัปโหลดขึ้นคลาวด์และแสดงบนแดชบอร์ดให้อัตโนมัติ";

const { thaiKeepWords, thaiUnglue, thaiWrapOn, syncThaiWrap, THAI_LOANWORDS, AGENT_TEXT } = await import("../ui/thai-wrap.js");

// ---------- glue ----------
assert.equal(typeof Intl.Segmenter, "function", "Node has Intl.Segmenter");
const words = new Intl.Segmenter("th", { granularity: "word" });
const graphemes = new Intl.Segmenter("th", { granularity: "grapheme" });
const wordsOf = (s) => [...words.segment(s)].map((x) => x.segment);
const inner = (w) => [...graphemes.segment(w)].map((x) => x.segment); // where a line could break
const glued = (w) => inner(w).join(WJ);

for (const w of SIX) assert.ok(THAI_LOANWORDS.includes(w), w + " is in the glue list");
// Each listed word really needs it: ICU splits it, on its own and in the frame 04 sentence.
for (const w of THAI_LOANWORDS) assert.ok(wordsOf(w).length > 1, w + " is already one word for ICU");
const before = wordsOf(FRAME04);
for (const w of SIX) assert.ok(!before.includes(w), w + " is split by ICU in the frame 04 copy (today)");

const out = thaiKeepWords(FRAME04);
for (const w of SIX) {
  assert.ok(out.includes(glued(w)), w + " stays whole: a word joiner at every inner grapheme boundary");
  // No joiner in front of a vowel or tone mark (shaping is untouched).
  assert.ok(!/⁠[ัำ-ฺ็-๎]/.test(glued(w)), w + ": no joiner before a mark");
}
assert.equal(out.replaceAll(WJ, ""), FRAME04, "only joiners are added");
assert.equal((out.match(/⁠/g) || []).length, SIX.reduce((n, w) => n + inner(w).length - 1, 0), "joiners only inside the six loanwords");
for (const native of ["มอบหมาย", "ความคืบหน้า", "อัตโนมัติ", "ผลลัพธ์"]) assert.ok(out.includes(native), native + " (ordinary Thai) is untouched");
assert.equal(thaiKeepWords(out), out, "idempotent");
assert.equal(thaiUnglue(out), FRAME04, "unglue restores the copy");
console.log("PASS glue: all 6 loanwords from the mockup's ICU check stay whole; ordinary Thai untouched.");

// ---------- English: a no-op ----------
assert.equal(thaiWrapOn({ language: "en", thaiWrap: true }), false, "English: glue is off");
assert.equal(thaiWrapOn({ language: "th", thaiWrap: false }), false, "switch off: glue is off");
assert.equal(thaiWrapOn({ language: "th" }), true, "Thai: on by default");
assert.equal(thaiWrapOn({ language: "th", thaiWrap: true }), true);
for (const s of ["Project terminal", "Upload to the cloud dashboard", "", "Codex-EH · 3"]) assert.equal(thaiKeepWords(s), s, "English text is unchanged: " + s);
assert.equal(thaiKeepWords(null), "");

// ---------- a small DOM: Century copy is glued, agent and message text never ----------
class Text { constructor(v) { this.nodeType = 3; this.nodeValue = v; this.parentElement = null; } }
class El {
  constructor(tag, attrs = {}, kids = []) {
    Object.assign(this, { nodeType: 1, nodeName: tag.toUpperCase(), attrs, kids, parentElement: null, isContentEditable: "contenteditable" in attrs, ownerDocument: doc });
    for (const k of kids) k.parentElement = this;
  }
  matches(sel) {
    return sel.split(",").map((s) => s.trim()).some((s) => {
      let m;
      if ((m = s.match(/^\[([\w-]+)="([^"]*)"\]$/))) return this.attrs[m[1]] === m[2];
      if ((m = s.match(/^\[([\w-]+)\]$/))) return m[1] in this.attrs;
      if ((m = s.match(/^\.([\w-]+)$/))) return (this.attrs.class || "").split(" ").includes(m[1]);
      return this.nodeName === s.toUpperCase();
    });
  }
  closest(sel) { for (let e = this; e; e = e.parentElement) if (e.matches(sel)) return e; return null; }
}
const texts = (n) => (n.nodeType === 3 ? [n] : n.kids.flatMap(texts));
const doc = { createTreeWalker: (root) => { const list = texts(root); let i = 0; return { nextNode: () => list[i++] || null }; } };
let observed = 0;
globalThis.MutationObserver = class { observe() { observed++; } disconnect() { observed--; } };

const AGENT = "เอเจนต์ตอบว่า: อัปโหลดขึ้นคลาวด์แล้ว ดูที่แดชบอร์ดของโปรเจกต์";
const copy = new Text("มอบหมายให้เอเจนต์ในโปรเจกต์นี้");
const agentNodes = [new Text(AGENT), new Text(AGENT), new Text(AGENT), new Text(AGENT), new Text(AGENT), new Text(AGENT), new Text(AGENT)];
const body = new El("body", {}, [
  new El("p", { class: "set-lead" }, [copy]),
  new El("article", { class: "message chat-message" }, [new El("div", { class: "reader-markdown" }, [new El("p", {}, [agentNodes[0]])])]),
  new El("span", { class: "peer-excerpt", translate: "no" }, [agentNodes[1]]),
  new El("div", { class: "xterm" }, [new El("span", {}, [agentNodes[2]])]),
  new El("pre", {}, [agentNodes[3]]),
  new El("textarea", {}, [agentNodes[4]]),
  new El("div", { contenteditable: "" }, [agentNodes[5]]),
  new El("p", { class: "sw-callout" }, [new El("span", { translate: "no" }, [agentNodes[6]])]),
]);
const untouched = () => agentNodes.every((n) => n.nodeValue === AGENT);

syncThaiWrap({ language: "en", thaiWrap: true }, body);
assert.equal(observed, 0, "English: nothing is watched");
assert.ok(!copy.nodeValue.includes(WJ) && untouched(), "English: nothing changes");
syncThaiWrap({ language: "th", thaiWrap: false }, body);
assert.equal(observed, 0, "switch off: nothing is watched");
assert.ok(!copy.nodeValue.includes(WJ), "switch off: nothing changes");
syncThaiWrap({ language: "th" }, body);
assert.equal(observed, 1, "Thai: the body is watched");
assert.equal(copy.nodeValue, thaiKeepWords("มอบหมายให้เอเจนต์ในโปรเจกต์นี้"), "Century's copy is glued");
assert.ok(untouched(), "agent and message text (Markdown, translate=no, terminal, pre, textarea, contenteditable) is never glued");
syncThaiWrap({ language: "en" }, body);
assert.equal(observed, 0, "back to English: stops watching");
assert.equal(copy.nodeValue, "มอบหมายให้เอเจนต์ในโปรเจกต์นี้", "back to English: joiners removed at once");
assert.ok(untouched());
for (const sel of ['[translate="no"]', ".reader-markdown", ".xterm", "pre", "code", "textarea", "input", "[contenteditable]"]) assert.ok(AGENT_TEXT.includes(sel), "AGENT_TEXT covers " + sel);

// Every Markdown message body (chat, reader, previews, artifacts) sits in .reader-markdown.
globalThis.window = globalThis.window || { matchMedia: () => ({ matches: true }) };
const { markdown, inlineMarkdown } = await import("../ui/reader.js");
assert.match(markdown(AGENT), /^<div class="reader-markdown">/, "markdown() output is agent text");
assert.match(inlineMarkdown(AGENT), /^<div class="reader-markdown">/, "inlineMarkdown() output is agent text");
assert.ok(!markdown(AGENT).includes(WJ), "render never adds joiners");
// Plain-text agent excerpts are marked translate="no" where they are rendered.
const marked = [
  ["board.js", /<span class="exchange-body" translate="no">\$\{esc\(exchange\.question\)\}/], ["board.js", /<span class="exchange-body" translate="no">\$\{esc\(post\.body\)\}/],
  ["channels.js", /<blockquote class="chan-quote" translate="no">\$\{esc\(d\.excerpt/], ["home.js", /<p translate="no">\$\{esc\(m\.body\)\}/],
  ["home.js", /<span class="activity-summary" translate="no">\$\{esc\(m\.body\)\}/], ["requests.js", /<span class="rq-qtext" translate="no">\$\{esc\(q\.question/],
  ["requests.js", /<legend translate="no">\$\{q\.header/], ["space-work.js", /space-card-body" translate="no">\$\{esc\(iss\.body\)\}/],
  ["views.js", /<span class="peer-excerpt" translate="no">\$\{esc\(message\.body\)\}/], ["views.js", /<p translate="no">\$\{question\.deleted \? "" : esc\(quoteText\(question\)\)\}/],
  ["views.js", /<span class="outline-excerpt" translate="no">'\+esc\(excerpt\(newest\.body\)\)/], ["first-run.js", /<span translate="no"> \$\{esc\(c\.answer/],
];
for (const [file, re] of marked) assert.match(read(file), re, file + ": agent excerpt is opted out");
assert.match(read("requests.js"), /<b class="rq-chip" translate="no">\$\{esc\(q\.header\)\}/);
// Glue never leaves the DOM: only app.js uses the module, and only through syncThaiWrap.
const users = readdirSync(UI).filter((f) => f.endsWith(".js") && f !== "thai-wrap.js" && read(f).includes("thai-wrap.js"));
assert.deepEqual(users, ["app.js"], "only app.js imports thai-wrap.js");
assert.match(read("app.js"), /import \{ syncThaiWrap \} from "\.\/thai-wrap\.js";/);
assert.match(read("app.js"), /setChatLang\(state\);\s*syncThaiWrap\(state\.settings\);/, "synced on every paint (applies at once)");
console.log("PASS scope: no-op in English and when off; agent, CLI and message text is never glued.");

// ---------- Settings › General ----------
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.document = { documentElement: { dataset: { theme: "dark" } } };
const { settingsPage, readSettings, saveSettings } = await import("../ui/settings.js");
assert.equal(readSettings().thaiWrap, true, "loanword glue is on by default");
for (const language of ["en", "th"]) {
  const html = settingsPage({ settings: { ...readSettings(), language }, settingsPage: "general", data: {} });
  assert.match(html, /<b>Language · ภาษา<\/b>/, language + ": the row is labelled in both languages");
  assert.match(html, /<span class="set-lang"><span class="ap-seg" role="group" aria-label="Language · ภาษา">/);
  assert.match(html, new RegExp(`data-act="set-language" data-id="${language}" aria-pressed="true"`));
  assert.match(html, /role="switch" aria-checked="true" aria-label="[^"]+" data-act="set-thai-wrap" data-id="false"/, language + ": the glue switch is on");
  assert.match(html, new RegExp(`<div class="set-lang-card is-on" data-lang="${language}" lang="${language}">`), language + ": its preview card is lit");
  assert.match(html, /data-lang="th" lang="th"><small>ไทย<\/small><b>รอคุณอยู่ · 3<\/b>/, "the Thai preview");
}
assert.match(settingsPage({ settings: { ...readSettings(), language: "th" }, settingsPage: "general", data: {} }), /ภาษาของหน้าจอ · เปลี่ยนทันที ไม่ต้องรีสตาร์ต/);
saveSettings({ thaiWrap: false });
assert.equal(readSettings().thaiWrap, false, "the switch is saved");
assert.match(settingsPage({ settings: readSettings(), settingsPage: "general", data: {} }), /aria-checked="false" aria-label="[^"]+" data-act="set-thai-wrap" data-id="true"/);
assert.match(read("app.js"), /action === "set-thai-wrap" && \["true", "false"\]\.includes\(id\)\) \{\s*const next = saveSettings\(\{ thaiWrap: id === "true" \}\);\s*applySettingsToDom\(state, next\);\s*paint\(\);/, "the switch applies at once");
assert.match(read("settings.js"), /root\.lang = cfg\.language === "th" \? "th" : "en";/, "<html lang> follows the language");
const css = read("settings.css");
assert.match(css, /\.set-panel:has\(\.set-lang \[data-id="th"\]:hover\) \.set-lang-card\[data-lang="th"\]/, "hovering ไทย previews Thai");
assert.match(css, /\.set-panel:has\(\.set-lang \[data-id="en"\]:hover\) \.set-lang-card\[data-lang="en"\]/, "hovering English previews English");

// ---------- font ----------
const fonts = read("fonts.css");
assert.match(fonts, /font-family: "Noto Sans Thai";\s*src: url\("assets\/fonts\/noto-sans-thai\.woff2"\) format\("woff2"\);/);
assert.match(fonts, /unicode-range: [^;]*U\+0E01-0E5B/, "Thai letters only");
assert.ok(statSync(join(UI, "assets/fonts/noto-sans-thai.woff2")).size > 10000, "the font file is bundled");
assert.match(read("assets/fonts/NotoSansThai-OFL.txt"), /The Noto Project Authors[\s\S]*SIL Open Font License, Version 1\.1/, "OFL notice bundled");
assert.match(read("assets/THIRD-PARTY-NOTICES.txt"), /Noto Sans Thai[\s\S]*NotoSansThai-OFL\.txt/);
const styles = read("styles.css");
assert.match(styles, /--display: "Century Geist", "Noto Sans Thai", [^;]*"Leelawadee UI"/, "Noto Sans Thai ahead of Leelawadee UI");
assert.match(styles, /:root:lang\(th\) \{ line-height: 1\.6; \}/, "Thai line-height 1.6");
console.log("PASS Settings › General (Language · ภาษา, switch on by default, preview on hover) and Noto Sans Thai (OFL), line-height 1.6.");

if (!process.env.CHROME_PATH) {
  console.log("SKIP thai-wrap Chrome check (set CHROME_PATH to run it in Chrome).");
  process.exit(0);
}

// ---------- Chrome ----------
const { launch } = await import("./visual/cdp.mjs");
const { initScript } = await import("./visual/fixtures.mjs");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".png": "image/png" };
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
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("Runtime.exceptionThrown", (p) => errors.push(p.exceptionDetails.exception?.description || p.exceptionDetails.text));
  await page.send("Page.enable"); await page.send("Runtime.enable");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 880, deviceScaleFactor: 1, mobile: false });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "space", theme: "dark", platform: "windows", view: { view: "space", activeSpaceId: "sp1", activeSpaceChannelId: "c-board" }, lang: "th" }) });
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
  await loaded;
  await sleep(900);
  const ev = (fn, ...args) => page.evaluate(`(${fn})(...${JSON.stringify(args)})`);

  assert.equal(await ev(() => document.documentElement.lang), "th", "<html lang=th>");
  assert.equal(await ev(() => document.fonts.load('14px "Noto Sans Thai"', "ก").then((f) => f.length > 0 && document.fonts.check('14px "Noto Sans Thai"', "ก"))), true, "Noto Sans Thai loads from the bundle");
  assert.equal(await ev(() => getComputedStyle(document.documentElement).lineHeight), "22.4px", "Thai line-height 1.6");

  // The frame 04 help text in Century copy (glued) next to the same words as agent text (left alone).
  // Returns, for each width, the loanwords that land on more than one line.
  const splits = (copy, agent) => ev((copy, agent, six) => new Promise((done) => {
    const box = document.createElement("div");
    box.innerHTML = '<p class="t-copy" style="margin:0;font:12.5px/1.6 var(--display)"></p><div class="reader-markdown"><p class="t-agent" style="margin:0;font:12.5px/1.6 var(--display)"></p></div>';
    box.querySelector(".t-copy").textContent = copy;
    box.querySelector(".t-agent").textContent = agent;
    document.body.append(box);
    setTimeout(() => {
      const rows = (p) => {
        const node = p.firstChild, text = node.nodeValue, broken = new Set();
        for (let w = 160; w <= 420; w += 2) {
          p.style.width = w + "px";
          for (const word of six) {
            const at = text.replace(/⁠/g, "").indexOf(word);
            if (at < 0) continue;
            // Map the plain index to the (maybe glued) text.
            let i = -1, plain = -1; while (plain < at) { i++; if (text[i] !== "⁠") plain++; }
            let j = i, left = word.length; while (left > 0) { if (text[j] !== "⁠") left--; j++; }
            const tops = new Set();
            for (let k = i; k < j; k++) { if (text[k] === "⁠") continue; const r = document.createRange(); r.setStart(node, k); r.setEnd(node, k + 1); for (const rect of r.getClientRects()) if (rect.width) tops.add(Math.round(rect.top)); }
            if (tops.size > 1) broken.add(word);
          }
        }
        return [...broken];
      };
      const result = { copy: rows(box.querySelector(".t-copy")), agent: rows(box.querySelector(".t-agent")), copyText: box.querySelector(".t-copy").textContent, agentText: box.querySelector(".t-agent").textContent };
      box.remove();
      done(result);
    }, 50);
  }), copy, agent, SIX);

  const th = await splits(FRAME04, FRAME04);
  assert.deepEqual(th.copy, [], "Century copy: no loanword splits at any width from 160 to 420 px (284 px included)");
  assert.equal(th.copyText, thaiKeepWords(FRAME04), "Century copy is glued in the DOM");
  assert.equal(th.agentText, FRAME04, "agent text keeps no joiners");
  assert.ok(th.agent.length > 0, "control: unglued, Chrome splits a loanword mid-word at some width (" + th.agent.join(", ") + ")");
  console.log("  unglued agent text splits:", th.agent.join(", "), "· glued copy splits: none");
  assert.equal(await ev(() => [...document.querySelectorAll('.reader-markdown, [translate="no"], .xterm, pre, code, textarea')].some((el) => el.textContent.includes("⁠"))), false, "no agent text in the painted app carries a joiner");

  // Settings › General: the switch and the language apply at once, no restart.
  await ev(() => { document.querySelector('[data-act="nav"][data-view="settings"]').click(); });
  await sleep(300);
  assert.equal(await ev(() => document.querySelector("#settings-general .ap-row-text b")?.parentElement.parentElement.parentElement.querySelectorAll(".ap-row-text b")[2]?.textContent), "Language · ภาษา");
  const gluedCount = () => ev(() => (document.body.textContent.match(/⁠/g) || []).length);
  assert.ok(await gluedCount() > 0, "Thai Settings copy is glued (the switch's own help text)");
  await ev(() => document.querySelector('[data-act="set-thai-wrap"]').click());
  await sleep(200);
  assert.equal(await ev(() => document.querySelector('[data-act="set-thai-wrap"]').getAttribute("aria-checked")), "false");
  assert.equal(await gluedCount(), 0, "switch off: joiners gone at once");
  await ev(() => document.querySelector('[data-act="set-thai-wrap"]').click());
  await sleep(200);
  assert.ok(await gluedCount() > 0, "switch on again: glued at once");
  await ev(() => document.querySelector('[data-act="set-language"][data-id="en"]').click());
  await sleep(200);
  assert.equal(await ev(() => document.documentElement.lang), "en", "English applies at once");
  assert.equal(await gluedCount(), 0, "English: no joiners anywhere");
  assert.equal(await ev(() => getComputedStyle(document.documentElement).lineHeight), "21.7px", "English keeps its line-height");
  assert.equal(await ev(() => document.querySelector(".set-lang-card.is-on").dataset.lang), "en");
  await ev(() => document.querySelector('[data-act="set-language"][data-id="th"]').click());
  await sleep(200);
  assert.equal(await ev(() => document.documentElement.lang), "th", "Thai applies at once");
  assert.ok(await gluedCount() > 0, "Thai: glued again with no restart");
  assert.deepEqual(errors, [], "no page errors");
  console.log("PASS Chrome: font, 1.6 line-height, frame 04 copy wraps whole at 160–420 px, agent text untouched, switch and language apply at once.");
} finally {
  await browser.close?.();
  server.close();
}
