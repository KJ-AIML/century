#!/usr/bin/env node
// Chat attachments (ui/chat-images.js): pending list, paste / drop helpers, post payload, message
// grid and file cards, lightbox keys, errors and Thai. The DOM wiring is covered by the visual
// scenes chat-img-* (tests/visual/shoot.mjs) and nav-map's chat-images starts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  MAX_FILES, addFiles, pendingItems, readyAttachments, isUploading, removePending, clearPending, trayHtml,
  attachmentsHtml, lightboxHtml, lightboxKey, clipboardFiles, dragHasFiles, fileType, formatSize, previewable,
  isImage, revealLabel, decodeDataUrl, brokenHtml,
} from "../ui/chat-images.js";
import { messageSubmission } from "../ui/forms.js";
import { setChatLang } from "../ui/chat-th.js";

const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const file = (name, type, size = 10) => ({ name, type, size });
const fakeRead = async (f) => `data:${f.type || "application/octet-stream"};base64,QUJD`;

// ---- pending list and upload payloads
{
  const calls = [];
  const invoke = async (op, p) => {
    calls.push([op, p]);
    if (p.name === "setup.exe") throw "This file type is not supported.";
    if (p.name === "old.png") throw new Error("Update the relay to send images and files.");
    return { id: "a-" + p.name, kind: /^image\//.test(p.mime) ? "image" : "file", name: p.name, mime: p.mime, size: 3 };
  };
  let changes = 0;
  const res = await addFiles("t1", [file("shot.png", "image/png"), file("notes.pdf", "application/pdf"), file("setup.exe", "application/x-msdownload")], { invoke, read: fakeRead, onChange: () => changes++ });
  assert.deepEqual(res, { added: 3, skipped: 0 });
  assert.ok(changes >= 4, "the tray repaints on add and after each upload");
  assert.equal(calls[0][0], "attachment.add");
  assert.deepEqual(calls[0][1], { taskId: "t1", dataBase64: "QUJD", name: "shot.png", mime: "image/png" });
  const items = pendingItems("t1");
  assert.equal(items.length, 3);
  assert.equal(items[0].thumb, "data:image/png;base64,QUJD", "an image keeps a thumbnail");
  assert.equal(items[2].status, "error");
  assert.equal(items[2].error, "This file type is not supported.");
  assert.deepEqual(readyAttachments("t1").map((a) => a.id), ["a-shot.png", "a-notes.pdf"]);
  assert.equal(isUploading("t1"), false);

  // over 25 MB never reaches the backend; a relay without support shows its message
  calls.length = 0;
  await addFiles("t1", [file("huge.mov", "video/quicktime", 26 * 1024 * 1024), file("old.png", "image/png")], { invoke, read: fakeRead });
  assert.equal(calls.length, 1, "a file over 25 MB is refused before upload");
  const errs = pendingItems("t1").filter((i) => i.status === "error").map((i) => i.error);
  assert.ok(errs.some((e) => /25 MB/.test(e)));
  assert.ok(errs.includes("Update the relay to send images and files."));

  // remove (×)
  const lid = pendingItems("t1").find((i) => i.name === "setup.exe").lid;
  assert.equal(removePending("t1", lid).name, "setup.exe");
  assert.equal(removePending("t1", "nope"), null);

  // cap: 8 per message (errors do not count)
  clearPending("t2");
  const many = Array.from({ length: 11 }, (_, i) => file(`p${i}.png`, "image/png"));
  const capped = await addFiles("t2", many, { invoke, read: fakeRead });
  assert.deepEqual(capped, { added: MAX_FILES, skipped: 3 });
  assert.equal(readyAttachments("t2").length, 8);

  // native drop: a path instead of bytes
  clearPending("t3");
  calls.length = 0;
  await addFiles("t3", [{ path: "/Users/kj/Desktop/rail.png" }], { invoke, read: fakeRead });
  assert.deepEqual(calls[0][1], { taskId: "t3", path: "/Users/kj/Desktop/rail.png", name: "rail.png", mime: "image/png" });

  // still uploading
  clearPending("t4");
  const hang = addFiles("t4", [file("slow.png", "image/png")], { invoke: () => new Promise(() => {}), read: fakeRead });
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(isUploading("t4"), true);
  void hang;

  // tray markup: thumbs, chips, spinner, error, remove buttons with names; names escaped
  clearPending("t5");
  await addFiles("t5", [file('<b>x</b>.png', "image/png"), file("a.exe", "")], { invoke: async (op, p) => { if (p.name === "a.exe") throw "This file type is not supported."; return { id: "z", kind: "image", name: p.name, mime: "image/png", size: 3 }; }, read: fakeRead });
  const tray = trayHtml(pendingItems("t5"));
  assert.match(tray, /class="ci-pend is-thumb"/);
  assert.match(tray, /class="ci-pend is-chip" data-state="error"/);
  assert.match(tray, /role="alert"/);
  assert.match(tray, /data-act="ci-remove"[^>]+aria-label="Remove &lt;b&gt;x&lt;\/b&gt;.png"/);
  assert.ok(!tray.includes("<b>x</b>"), "file names are escaped");
  assert.match(trayHtml(pendingItems("t4")), /class="ci-spin" role="status"/);
  assert.equal(trayHtml([]), "");
}

// ---- post payload
{
  const fields = new Map([["body", ""], ["kind", "note"]]);
  const atts = [{ id: "a1", kind: "image", name: "x.png" }];
  assert.throws(() => messageSubmission(fields, "t1"), /Write a message/);
  assert.deepEqual(messageSubmission(fields, "t1", undefined, atts), { taskId: "t1", kind: "note", body: "", attachments: atts }, "a post may be files only");
  assert.deepEqual(messageSubmission(new Map([["body", "hi"]]), "t1", "q1", atts), { taskId: "t1", body: "hi", replyTo: "q1", attachments: atts }, "replies carry files");
  assert.deepEqual(messageSubmission(new Map([["body", "hi"]]), "t1"), { taskId: "t1", kind: "note", body: "hi" }, "no attachments key without files");
}

// ---- paste / drop helpers
{
  const png = { name: "image.png", type: "image/png" };
  assert.deepEqual(clipboardFiles({ files: [png] }), [png]);
  assert.deepEqual(clipboardFiles({ files: [], items: [{ kind: "string" }, { kind: "file", getAsFile: () => png }] }), [png]);
  assert.deepEqual(clipboardFiles({ files: [], items: [{ kind: "string" }] }), [], "plain text paste is left alone");
  assert.equal(dragHasFiles({ types: ["Files"] }), true);
  assert.equal(dragHasFiles({ types: ["text/plain"] }), false);
}

// ---- message grid and file cards
{
  const img = (id, w = 1600, h = 1000) => ({ id, kind: "image", name: id + ".png", mime: "image/png", size: 100, w, h });
  const one = attachmentsHtml({ id: "m1", attachments: [img("a")] }, "t1");
  assert.match(one, /data-layout="one"/);
  assert.match(one, /width:360px/, "one image is up to 360 px wide");
  assert.match(attachmentsHtml({ id: "m1", attachments: [img("p", 900, 1800)] }, "t1"), /width:180px/, "a tall image keeps its aspect within 360 px");
  assert.match(one, /alt="a.png"/);
  assert.match(one, /data-act="ci-view" data-task="t1" data-message="m1" data-index="0"/);
  assert.ok(!/\ssrc=/.test(one), "images load lazily (no src in the painted markup)");
  assert.match(attachmentsHtml({ id: "m", attachments: [img("a"), img("b"), img("c")] }), /data-layout="three"/);
  const six = attachmentsHtml({ id: "m", attachments: ["a", "b", "c", "d", "e", "f"].map((x) => img(x)) }, "t1");
  assert.match(six, /data-layout="four"/);
  assert.equal((six.match(/data-act="ci-view"/g) || []).length, 4);
  assert.match(six, /class="ci-more" aria-hidden="true">\+2</);
  assert.match(six, /2 more/);
  const mixed = attachmentsHtml({ id: "m", attachments: [{ id: "f", kind: "file", name: "r.pdf", mime: "application/pdf", size: 1258291 }, img("a")] }, "t1");
  assert.ok(mixed.indexOf("ci-grid") < mixed.indexOf("ci-file"), "images first, then files");
  assert.match(mixed, /data-act="ci-file-open"/);
  assert.match(mixed, /data-act="ci-file-reveal"/);
  assert.match(mixed, /PDF document · 1.2 MB/);
  assert.match(attachmentsHtml({ id: "m", attachments: [{ id: "n", kind: "file", name: "notes.md", mime: "text/markdown", size: 900 }] }), /class="ci-preview"/);
  assert.ok(!attachmentsHtml({ id: "m", attachments: [{ id: "n", kind: "file", name: "big.md", mime: "text/markdown", size: 300000 }] }).includes("ci-preview"));
  assert.equal(attachmentsHtml({ id: "m" }), "");
  assert.equal(attachmentsHtml({ id: "m", deleted: true, attachments: [img("a")] }), "");
  const evil = attachmentsHtml({ id: "m", attachments: [{ id: '"x', kind: "file", name: '<img src=x onerror=alert(1)>.pdf', size: 1 }] });
  assert.ok(!evil.includes("<img src=x"), "names are escaped");
  const broken = brokenHtml("t1", img("gone"));
  assert.match(broken, /data-act="ci-retry"/);
  assert.match(broken, /gone.png/);

  assert.equal(fileType("a.zip").type, "zip");
  assert.equal(fileType("a.xlsx").type, "sheet");
  assert.equal(fileType("a.docx").type, "doc");
  assert.equal(fileType("x", "application/pdf").type, "pdf");
  assert.equal(fileType("blob").type, "file");
  assert.equal(formatSize(512), "512 B");
  assert.equal(formatSize(3174), "3.1 KB");
  assert.equal(formatSize(18874368), "18 MB");
  assert.equal(isImage({ mime: "image/webp" }), true);
  assert.equal(isImage({ kind: "file", mime: "image/png" }), false);
  assert.equal(previewable({ name: "a.csv", size: 10 }), true);
  assert.equal(decodeDataUrl("data:text/plain;base64,4Liq4Lin4Lix4Liq4LiU4Li1"), "สวัสดี");
  assert.equal(revealLabel("macos"), "Show in Finder");
  assert.equal(revealLabel("windows"), "Show in Explorer");
}

// ---- lightbox
{
  const lb = { taskId: "t1", index: 0, items: [{ id: "a", name: "a.png" }, { id: "b", name: "b.png" }, { id: "c", name: "c.png" }] };
  assert.equal(lightboxKey(lb, "Escape"), "close");
  assert.equal(lightboxKey(lb, "ArrowRight"), 1);
  assert.equal(lightboxKey(lb, "ArrowLeft"), 2, "wraps to the last image");
  assert.equal(lightboxKey({ ...lb, index: 2 }, "ArrowRight"), 0);
  assert.equal(lightboxKey(lb, "End"), 2);
  assert.equal(lightboxKey(lb, "x"), null);
  assert.equal(lightboxKey({ ...lb, items: [lb.items[0]] }, "ArrowRight"), null, "one image: arrows do nothing");
  const html = lightboxHtml({ ...lb, index: 1 });
  assert.match(html, /2 of 3/);
  assert.match(html, /data-act="ci-lb-prev"/);
  assert.match(html, /data-act="ci-lb-next"/);
  assert.match(html, /data-act="ci-lb-open"/);
  assert.match(html, /data-act="ci-lb-reveal"/);
  assert.match(html, /data-act="ci-lb-close" aria-label="Close \(Esc\)"/);
  assert.match(html, /alt="b.png"/);
  assert.ok(!lightboxHtml({ ...lb, items: [lb.items[0]] }).includes("ci-lb-next"));
}

// ---- Thai
{
  setChatLang({ settings: { language: "th" } });
  const lb = lightboxHtml({ taskId: "t1", index: 0, items: [{ id: "a", name: "a.png" }, { id: "b", name: "b.png" }] });
  assert.match(lb, /1 จาก 2/);
  assert.match(lb, /รูปถัดไป/);
  assert.match(lb, /ปิด \(Esc\)/);
  assert.match(attachmentsHtml({ id: "m", attachments: [{ id: "f", kind: "file", name: "r.pdf", size: 10 }] }), /เอกสาร PDF/);
  assert.match(attachmentsHtml({ id: "m", attachments: [{ id: "f", kind: "file", name: "r.pdf", size: 10 }] }), /เปิด r.pdf/);
  assert.equal(revealLabel("macos"), "แสดงใน Finder");
  assert.match(trayHtml(pendingItems("t4")), /กำลังอัปโหลด/);
  assert.match(brokenHtml("t1", { id: "g", name: "g.png" }), /ลองอีกครั้ง/);
  setChatLang({ settings: { language: "en" } });
}

// ---- wiring: composer, rows, stylesheet, reduced motion, tokens only
{
  const views = read("ui/views.js"), app = read("ui/app.js"), css = read("ui/chat-images.css");
  assert.match(views, /data-act="ci-attach"/);
  assert.match(views, /data-ci-tray=/);
  assert.match(views, /attachmentsHtml\(message, t\.id\)/);
  assert.match(app, /chatImages\.forPost\(taskId\)/);
  assert.match(read("ui/index.html"), /href="chat-images.css"/);
  assert.match(css, /prefers-reduced-motion: reduce/);
  assert.ok(!/#[0-9a-f]{3,8}\b/i.test(css), "chat-images.css uses tokens, not hex colours");
  assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(read("ui/chat-images.js")), "no emoji");
}

console.log("chat-images: ok");

// ---- Files panel: every attachment in the conversation, newest first
{
  const { threadAttachments, attachmentRowsHtml } = await import("../ui/chat-images.js");
  const { artifactsPanel } = await import("../ui/workbench.js");
  const thread = [
    { id: "m1", author: "You", createdAt: 1000, attachments: [{ id: "a", kind: "image", name: "old.png", size: 10 }] },
    { id: "m2", author: "Molt", createdAt: 3000, attachments: [{ id: "f", kind: "file", name: "new.pdf", mime: "application/pdf", size: 2048 }] },
    { id: "m3", author: "Jackal", createdAt: 2000, deleted: true, attachments: [{ id: "x", kind: "file", name: "gone.zip", size: 1 }] },
  ];
  const all = threadAttachments(thread);
  assert.deepEqual(all.map((x) => x.att.id), ["f", "a"], "newest first, deleted posts skipped");
  const rows = attachmentRowsHtml(all, "t1");
  assert.match(rows, /data-act="jump-question" data-id="m2"/, "a row jumps to its post");
  assert.match(rows, /2.0 KB · Molt/);
  assert.match(rows, /data-act="ci-file-open" data-task="t1" data-id="f"/);
  assert.match(rows, /data-act="ci-file-reveal" data-task="t1" data-id="a"/);
  const s = { taskId: "t1", threadFor: "t1", thread, data: { tasks: [{ id: "t1" }], localSpaces: { channels: [] } }, cardTools: { taskId: "t1", files: [] } };
  let html = artifactsPanel(s);
  assert.match(html, /<small>2<\/small><\/h3>/, "the count includes attachments");
  assert.match(html, /<option value="attachments" >Attachments<\/option>/);
  assert.ok(!html.includes("No files in this selection."));
  html = artifactsPanel({ ...s, artifactFilter: "attachments" });
  assert.match(html, /value="attachments" selected/);
  assert.match(html, /new\.pdf/);
  setChatLang({ settings: { language: "th" } });
  assert.match(artifactsPanel(s), />ไฟล์แนบ<\/option>/);
  setChatLang({ settings: { language: "en" } });
}
console.log("chat-images files panel: ok");

// Item 4 (KJ's real use): Loki attached README.md (2.9 KB); its Preview said "No preview on this
// device". attachment.get returns text files as `text` (never a dataUrl); the Preview shows it.
// A small text file a post only names (located-file card) previews through file.previewLocated.
{
  const { installChatImages } = await import("../ui/chat-images.js");
  const { located, locatedFilesHtml } = await import("../ui/located-files.js");
  const handlers = {};
  const stub = () => ({ setAttribute() {}, addEventListener() {}, append() {}, dataset: {} });
  const doc = { createElement: stub, body: stub(), querySelector: () => null, querySelectorAll: () => [], addEventListener: (type, f) => (handlers[type] ||= []).push(f) };
  const calls = [];
  const invoke = async (op, p) => {
    calls.push([op, p]);
    return op === "attachment.get" ? { id: p.id, kind: "file", name: "README.md", mime: "text/markdown", size: 2900, text: "# Emblem\nA browser." }
      : op === "file.previewLocated" ? { text: "# README (ไทย)" } : null;
  };
  installChatImages({ state: {}, invoke, doc, win: { MutationObserver: class { observe() {} } } });
  const open = async (dataset) => {
    const body = { textContent: "" };
    const d = { open: true, dataset, matches: (sel) => sel === "details.ci-preview", querySelector: () => body };
    await Promise.all(handlers.toggle.map((f) => f({ target: d })));
    return body.textContent;
  };
  assert.equal(await open({ ciPreview: "att1", task: "t" }), "# Emblem\nA browser.");
  assert.deepEqual(calls[0], ["attachment.get", { taskId: "t", id: "att1", dataUrl: true }]);
  // A located file: the card has a Preview, and opening it reads the file the post names.
  const post = { id: "m1", taskId: "t", sessionId: "loki", body: "Done: README.th.md and cover.pdf" };
  located.set("m1", [{ path: "/ws/README.th.md", name: "README.th.md", size: 5000 }, { path: "/ws/cover.pdf", name: "cover.pdf", size: 5000 }]);
  const cards = locatedFilesHtml(post, "t");
  assert.equal((cards.match(/class="ci-preview"/g) || []).length, 1, "only the text file previews");
  assert.match(cards, /data-lf-path="\/ws\/README.th.md" data-task="t" data-message="m1"/);
  assert.equal(await open({ ciPreview: "", lfPath: "/ws/README.th.md", task: "t", message: "m1" }), "# README (ไทย)");
  assert.deepEqual(calls[1], ["file.previewLocated", { taskId: "t", messageId: "m1", path: "/ws/README.th.md" }]);
  located.clear();
}
console.log("chat-images previews: ok");
