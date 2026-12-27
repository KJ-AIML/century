#!/usr/bin/env node
// File space of a Space channel (ui/channel-files.js): how full it is and deleting files by hand.
// Pure checks always run: the numbers, find and sort, who sees what, markup and escaping. With
// CHROME_PATH set the real app (tests/visual fixtures) runs the flow: the notice, the dialog,
// find, pick, cancel, delete, the old posts, and a device without full access.
// SHOTS=dir also saves PNGs (SHOT_THEME=light, SHOT_LANG=th).
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve, extname, sep, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { mb, sizeText, isAlmostFull, leftMb, shownFiles, oldFiles, picked, channelSpace, filesUsage, fullNotice, filesDialog, dayText } from "../ui/channel-files.js";
import { attachmentsHtml, threadAttachments } from "../ui/chat-images.js";

const UI = resolve(dirname(fileURLToPath(import.meta.url)), "../ui");
const MIB = 1024 * 1024, DAY = 86_400_000, NOW = Date.UTC(2026, 11, 9, 10);
const usage = (used, count = 212) => ({ used: used * MIB, count, cap: 200 * MIB });
const state = (u, { detail = {}, language = "en", archived = false } = {}) => ({
  view: "desk", taskId: "t1", settings: { language },
  data: { localSpaces: { channels: [{ spaceId: "sp1", channelId: "c1", localTaskId: "t1", kind: "chat" }] } },
  spaceDetail: { space: { id: "sp1" }, channelManage: 1, channelFiles: 1, canManage: true, channels: [{ id: "c1", name: "general", kind: "chat", archived }], ...detail },
  chanFiles: { usage: u ? { "sp1:c1": u } : {} },
});

// ---------- numbers ----------
{
  assert.equal(mb(196.4 * MIB), 196.4);
  assert.equal(sizeText(24.6 * MIB), "24.6 MB");
  assert.equal(sizeText(6 * MIB), "6.0 MB");
  assert.equal(sizeText(900), "900 B");
  assert.equal(leftMb(usage(196.4)), 3.6, "used and left add up to the cap");
  assert.equal(leftMb(usage(200)), 0);
  assert.equal(isAlmostFull(usage(179.9)), false);
  assert.equal(isAlmostFull(usage(180)), true);
  assert.equal(isAlmostFull(undefined), false);
}

// ---------- find, sort, pick ----------
const file = (id, name, author, size, days, extra = {}) => ({ id, name, author, size, createdAt: NOW - days * DAY, messageId: "m1", ...extra });
const files = [file("a", "build.zip", "Molt", 30 * MIB, 40), file("b", "report.pdf", "Jackal", 10 * MIB, 5), file("c", "ภาพ.png", "You", 20 * MIB, 31), file("d", "build.zip", "Molt", 30 * MIB, 1)];
{
  const ids = (list) => list.map((f) => f.id).join("");
  assert.equal(ids(shownFiles(files)), "adcb", "largest first, ties stay in one order");
  assert.equal(ids(shownFiles(files, "", "old")), "acbd");
  assert.equal(ids(shownFiles(files, "", "new")), "dbca");
  assert.equal(ids(shownFiles(files, "MOLT build")), "ad", "every word, in the name or the author");
  assert.equal(ids(shownFiles(files, "ภาพ")), "c");
  assert.equal(ids(files), "abcd", "the list itself keeps its order");
  assert.equal(ids(oldFiles(files, NOW)), "ac");
  assert.deepEqual(picked({ files, picked: new Set(["a", "b", "gone"]) }), { files: [files[0], files[1]], bytes: 40 * MIB });
}

// ---------- who sees what ----------
{
  assert.equal(channelSpace(state(null)), null, "nothing until the relay answered");
  assert.equal(filesUsage(state(usage(196.4), { detail: { channelFiles: undefined } })), "", "an older relay shows nothing");
  assert.equal(fullNotice(state(usage(196.4), { detail: { channelFiles: undefined } })), "");
  const owner = state(usage(196.4)), guest = state(usage(196.4), { detail: { canManage: false } });
  assert.match(filesUsage(owner), /196\.4 of 200 MB used[\s\S]*cf-open[\s\S]*Almost full/);
  assert.match(fullNotice(owner), /3\.6 MB left for files\. Delete old files[\s\S]*cf-open/);
  assert.match(filesUsage(guest), /196\.4 of 200 MB used/);
  for (const html of [filesUsage(guest), fullNotice(guest)]) assert.ok(!html.includes("cf-open"), "no Manage without full access");
  assert.match(fullNotice(guest), /full access can delete/);
  assert.equal(fullNotice(state(usage(100))), "");
  assert.ok(!filesUsage(state(usage(100))).includes("is-full"));
  assert.equal(fullNotice(state(usage(196.4), { archived: true })), "", "an archived channel takes no posts");
  assert.match(fullNotice(state(usage(200))), /no space left/);
  assert.match(fullNotice(state(usage(196.4), { language: "th" })), /เหลือที่เก็บไฟล์ 3\.6 MB/);
}

// ---------- markup ----------
{
  const s = state(usage(196.4)), head = (t) => `<h2>${t}</h2>`;
  const d = { type: "space-ch-files", spaceId: "sp1", channelId: "c1", files, usage: usage(90, 4), picked: new Set(["a", "b"]), query: "", sort: "size", confirm: false, error: "" };
  const html = filesDialog(s, head, d);
  assert.match(html, /Files in #general/);
  assert.match(html, /90 of 200 MB used[\s\S]*4 files/);
  assert.match(html, /leaves 50 MB used/);
  assert.match(html, /2 selected · frees 40\.0 MB[\s\S]*Delete 2 files…/);
  assert.equal((html.match(/ checked>/g) || []).length, 2);
  const none = filesDialog(s, head, { ...d, picked: new Set() });
  assert.match(none, /data-act="cf-ask"[^>]*disabled/);
  assert.match(filesDialog(s, head, { ...d, confirm: true, picked: new Set(["a"]) }), /Delete 1 file from #general\?[\s\S]*can&#39;t be undone|Delete 1 file from #general\?[\s\S]*can't be undone/);
  assert.match(filesDialog(s, head, { ...d, files: null, error: "Offline" }), /Offline[\s\S]*cf-reload/);
  assert.match(filesDialog(s, head, { ...d, query: "zzz" }), /No file matches/);
  const evil = '"><img src=x onerror=alert(1)>';
  const bad = filesDialog(s, head, { ...d, query: evil, error: evil, files: [file(evil, evil, evil, 1, 1)] });
  assert.ok(!bad.includes("<img"));
  assert.match(filesDialog(s, head, { ...d, files: [file("n", "x.txt", "Molt", 5, 1, { messageId: null })] }), /not in a post/);
  assert.equal(dayText(s, Date.UTC(2025, 0, 5, 12), NOW), "Jan 5, 2025", "another year is named");

  // The post of a deleted file keeps its name, without any action or picture.
  const gone = (over) => ({ id: "g1", kind: "image", name: "shot.png", mime: "image/png", size: 9, deletedBy: "KJ", deletedAt: Date.now(), ...over });
  const post = { id: "m1", taskId: "t1", createdAt: 1, attachments: [gone(), { id: "k1", kind: "image", name: "kept.png", mime: "image/png", size: 9 }] };
  const out = attachmentsHtml(post);
  assert.match(out, /is-gone[\s\S]*shot\.png[\s\S]*Deleted by KJ to free space · /);
  assert.match(out, /data-count="1"/, "only the picture that exists is in the grid");
  assert.ok(!/ci-file-open/.test(attachmentsHtml({ ...post, attachments: [gone()] })));
  assert.ok(!attachmentsHtml({ ...post, attachments: [gone({ name: evil, deletedBy: evil })] }).includes("<img"));
  assert.match(attachmentsHtml({ ...post, attachments: [gone({ deletedBy: "" })] }), />Deleted to free space · /);
  assert.deepEqual(threadAttachments([post]).map((x) => x.att.id), ["k1"], "the Files tab lists files that exist");
}
console.log("channel-files: pure checks PASS");

// ---------- the real app ----------
if (!process.env.CHROME_PATH) {
  console.log("channel-files: Chrome part skipped (set CHROME_PATH).");
} else {
  const { launch } = await import("./visual/cdp.mjs");
  const { initScript } = await import("./visual/fixtures.mjs");
  const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
  const server = createServer((q, r) => {
    const p = decodeURIComponent(new URL(q.url, "http://x").pathname), f = resolve(UI, "." + (p === "/" ? "/index.html" : p));
    if (!(f + sep).startsWith(UI + sep) || !existsSync(f) || !statSync(f).isFile()) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { "content-type": MIME[extname(f)] || "application/octet-stream" });
    r.end(readFileSync(f));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const theme = process.env.SHOT_THEME || "dark", lang = process.env.SHOT_LANG || "", shots = process.env.SHOTS;
  if (shots) mkdirSync(shots, { recursive: true });
  const browser = await launch();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const open = async (filesMode, width = 1440) => {
      const page = await browser.newPage();
      await page.send("Page.enable");
      await page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: false });
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript({ kind: "space", theme, lang, platform: "windows", view: { view: "space", activeSpaceId: "sp1" }, rich: true, chanMode: "on", filesMode }) });
      const loaded = page.once("Page.loadEventFired");
      await page.send("Page.navigate", { url: `http://127.0.0.1:${server.address().port}/index.html` });
      await loaded;
      const until = async (expr, what) => {
        for (let i = 0; i < 60; i++) { const v = await page.evaluate(expr); if (v) return v; await wait(100); }
        throw new Error("Timed out: " + what);
      };
      const shot = async (name) => {
        if (!shots) return;
        await wait(350);
        const { data } = await page.send("Page.captureScreenshot", { format: "png" });
        writeFileSync(join(shots, `${name}-${theme}${lang ? "-" + lang : ""}.png`), Buffer.from(data, "base64"));
      };
      const click = (sel) => page.evaluate(`document.querySelector(${JSON.stringify(sel)}).click()`);
      const text = (sel) => page.evaluate(`document.querySelector(${JSON.stringify(sel)})?.textContent || ""`);
      return { page, until, shot, click, text };
    };

    const a = await open("full");
    await a.until(`document.querySelector(".cf-notice")`, "the notice above the composer");
    assert.match(await a.text(".cf-notice"), /3\.6 MB/);
    await a.until(`document.querySelector("#artifact-files .cf-usage")`, "the numbers in the Files tab");
    assert.match(await a.text("#artifact-files h3"), /212/);
    assert.equal(await a.page.evaluate(`document.documentElement.scrollWidth <= innerWidth`), true);
    await a.shot("1-almost-full");

    await a.click(".cf-notice [data-act=cf-open]");
    await a.until(`document.querySelectorAll("#modal .cf-row").length === 212`, "every file in the list");
    assert.match(await a.text("#modal .cf-row"), /build-macos-0\.9\.zip/);
    for (const i of [1, 2, 4]) await a.click(`#modal .cf-list li:nth-child(${i}) input`);
    assert.match(await a.text("#modal .cf-foot"), /64\.6 MB/);
    assert.match(await a.text("#modal .cf-after"), /131\.8 MB/);
    // The keyboard: Space picks and unpicks the focused file, and focus stays on it.
    await a.page.evaluate(`document.querySelector("#modal .cf-list li:nth-child(3) input").focus()`);
    for (const files of [/(Delete|ลบ) 4 /, /(Delete|ลบ) 3 /]) {
      for (const type of ["keyDown", "keyUp"]) await a.page.send("Input.dispatchKeyEvent", { type, key: " ", code: "Space", windowsVirtualKeyCode: 32, ...(type === "keyDown" ? { text: " " } : {}) });
      assert.match(await a.text("#modal .cf-foot"), files);
      assert.equal(await a.page.evaluate(`document.activeElement === document.querySelector("#modal .cf-list li:nth-child(3) input")`), true);
    }
    // The dialog grows while it opens; measure it at rest.
    await a.until(`document.querySelector("#modal").getAnimations().every((x) => x.playState === "finished")`, "the dialog is open");
    const box = await a.page.evaluate(`(() => { const m = document.querySelector("#modal").getBoundingClientRect(), f = document.querySelector("#modal .cf-foot").getBoundingClientRect(); return { bottom: m.bottom, foot: f.bottom, h: innerHeight, w: m.width }; })()`);
    assert.ok(box.bottom <= box.h && box.foot <= box.bottom, "the buttons stay on screen: " + JSON.stringify(box));
    assert.equal(Math.round(box.w), 640);
    await a.shot("2-files");

    // Typing in Find keeps the cursor; picks survive the search.
    await a.page.evaluate(`document.querySelector("#cf-query").focus()`);
    for (const ch of "zip") await a.page.send("Input.insertText", { text: ch });
    await a.until(`document.querySelectorAll("#modal .cf-row").length === 4`, "the search result");
    assert.deepEqual(await a.page.evaluate(`[document.activeElement.id, document.activeElement.value, document.activeElement.selectionStart]`), ["cf-query", "zip", 3]);
    assert.match(await a.text("#modal .cf-foot"), /64\.6 MB/);

    await a.click("#modal [data-act=cf-ask]");
    await a.until(`document.querySelector("#modal .cf-confirm")`, "the question before deleting");
    assert.equal(await a.page.evaluate(`document.activeElement.dataset.act`), "cf-back", "Cancel has the focus");
    await a.shot("3-confirm");
    await a.click("#modal [data-act=cf-back]");
    assert.match(await a.text("#modal .cf-foot"), /64\.6 MB/, "Cancel deletes nothing and keeps the picks");
    await a.click("#modal [data-act=cf-ask]");
    await a.click("#modal [data-act=cf-delete]");
    await a.until(`/131\\.8/.test(document.querySelector("#modal .cf-total")?.textContent || "")`, "the new total");
    assert.match(await a.text("#modal .cf-total"), /209/);
    await a.click("#modal .cf-foot [data-act=close-modal]");
    await a.until(`document.querySelectorAll("#thread .ci-file.is-gone").length === 2`, "the posts say the files were deleted");
    assert.equal(await a.page.evaluate(`document.querySelector(".cf-notice")`), null, "the notice goes away");
    assert.match(await a.text("#artifact-files h3"), /209/);
    await a.shot("4-after");

    // Select 30+ days.
    await a.click("#artifact-files [data-act=cf-open]");
    await a.until(`document.querySelector("#modal .cf-row")`, "the list again");
    await a.click("#modal [data-act=cf-old]");
    assert.match(await a.text("#modal .cf-foot"), /1 selected · frees 6\.2 MB|เลือก 1 ไฟล์ · ได้พื้นที่คืน 6\.2 MB/);
    assert.equal(await a.page.evaluate(`document.querySelectorAll("#modal .cf-row.is-on").length`), 1);

    const g = await open("guest");
    await g.until(`document.querySelector(".cf-notice")`, "the notice for a device without full access");
    assert.equal(await g.page.evaluate(`document.querySelectorAll("[data-act=cf-open]").length`), 0);

    const old = await open("");
    await old.until(`document.querySelector("#artifact-files h3")`, "the Files tab on an older relay");
    await wait(600);
    assert.equal(await old.page.evaluate(`document.querySelectorAll(".cf-usage, .cf-notice").length`), 0);
    console.log("channel-files: Chrome PASS");
  } finally {
    browser.close();
    server.close();
    setTimeout(() => process.exit(process.exitCode || 0), 1500).unref();
  }
}
