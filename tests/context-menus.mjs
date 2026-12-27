// Run with CHROME_PATH pointing at Chromium. No access to the user's clipboard.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";
import { launch } from "./visual/cdp.mjs";

if (!process.env.CHROME_PATH) {
  console.log("SKIP context menus (set CHROME_PATH).");
  process.exit(0);
}
const server = createServer((req, res) => {
  if (req.url === "/") return res.end("<!doctype html><body>Menus</body>");
  const file = new URL("../ui/" + req.url.slice(1), import.meta.url);
  if (!/^\/[\w./-]+\.js$/.test(req.url) || !existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": "text/javascript" });
  res.end(readFileSync(file));
});
const browser = await launch();
try {
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const page = await browser.newPage();
  await page.send("Page.enable");
  const loaded = page.once("Page.loadEventFired");
  await page.send("Page.navigate", { url: "http://127.0.0.1:" + server.address().port });
  await loaded;
  const check = async fn => assert.equal(await page.evaluate("(" + fn + ")()"), true, String(fn));
  await check(async () => {
    const { installPlaceMenu } = await import("/place-menu.js");
    const { editActions, conversationMenus } = await import("/context-actions.js");
    Object.defineProperty(navigator, "clipboard", { value: { readText: async () => "<b>ok</b>" } });
    const opts = { T: en => en, mac: false, announce() {}, copy(text) { window.copied = text; return true; } };
    installPlaceMenu(conversationMenus({ thread: [{ id: "m", body: "hello" }] }, opts),
      { editMenu: field => editActions(field, opts) });
    document.body.innerHTML = '<dialog><textarea>abc</textarea></dialog><input value="abc"><div contenteditable>abc</div>' +
      '<div id="thread"><article class="chat-message" data-message="m" tabindex="-1">' +
      '<div class="chat-tools"><button data-act="quote-message">Reply</button><button data-act="chan-msg-link">Link</button><button data-act="chan-msg-pin">Pin</button></div>' +
      '<div class="ci-file"><strong>a.md</strong><button data-act="panel-attachment">Open</button></div>' +
      '<div class="ci-file"><strong>b.md</strong><button data-act="panel-attachment">Open</button></div>' +
      '<button class="chan-link" data-link="century://test">message</button></article></div>';
    window.q = sel => document.querySelector(sel);
    window.items = () => [...document.querySelectorAll(".ctx-item")];
    window.openAt = el => !el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    window.key = (key, shiftKey = false) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey, bubbles: true, cancelable: true }));
    return openAt(document.body) && !items().length;
  });
  await check(() => {
    const input = q("input");
    input.focus();
    input.setSelectionRange(1, 1);
    key("F10", true);
    if (items().map(i => +i.disabled).join("") !== "11000" || document.activeElement !== items()[2]) return false;
    key("ArrowUp");
    if (document.activeElement !== items()[4]) return false;
    key("ArrowDown");
    if (document.activeElement !== items()[2]) return false;
    key("Escape");
    return !items().length && document.activeElement === input;
  });
  await check(() => {
    const input = q("input");
    input.readOnly = true;
    input.select();
    key("ContextMenu");
    const flags = items().map(i => +i.disabled).join("");
    key("Escape");
    input.type = "password";
    input.select();
    openAt(input);
    return flags === "10110" && items()[1].disabled;
  });
  await check(async () => {
    q("dialog").showModal();
    const area = q("textarea");
    area.setSelectionRange(1, 2);
    openAt(area);
    if (!q("dialog .ctx-menu") || items()[0].disabled) return false;
    items()[3].click();
    await Promise.resolve();
    q("dialog").close();
    return area.value === "a<b>ok</b>c";
  });
  await check(async () => {
    const div = q("[contenteditable]");
    div.focus();
    getSelection().selectAllChildren(div);
    openAt(div);
    items()[2].click();
    await Promise.resolve();
    return div.textContent === "<b>ok</b>" && !div.children.length;
  });
  await check(() => {
    const file = document.querySelectorAll(".ci-file")[1];
    let clicked = false;
    file.querySelector("button").onclick = () => { clicked = true; };
    openAt(file);
    if (items().map(b => b.firstElementChild.textContent).join("|") !== "Reply|Copy text|Link|Open b.md|Pin") return false;
    items()[3].click();
    openAt(q("article"));
    key("r");
    if (items().length) return false;
    openAt(q("article"));
    document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key: "c", ctrlKey: true, bubbles: true }));
    if (!clicked || window.copied !== "hello") return false;
    openAt(q(".chan-link"));
    items()[1].click();
    return window.copied === "century://test";
  });
  console.log("PASS context menus: suppression, keyboard, read-only/password, modal and editable paste, message, targeted attachment, link.");
} finally {
  server.close();
  await browser.close();
}
