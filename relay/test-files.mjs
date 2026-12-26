// Unit tests for chat attachments in a room (no workerd needed).
// Run: node test-files.mjs  (Node 22.6+ strips the TypeScript types.)
import assert from "node:assert/strict";
import {
  FILE_MIMES, IMAGE_MIMES, MAX_FILE_BYTES, MAX_ROOM_FILE_BYTES, FILE_CHUNK_BYTES,
  MAX_DELETE_FILES, baseMime, cleanFileName, deleteIds, deletedBy, firstPosts, kindOf, magicMatches, normalizeAttachments, serveHeaders, sha256HexBytes,
} from "./src/files.ts";

import { anchorJson } from "./src/anchor.ts";

const region = { version: 1, kind: "image", path: "docs/หน้า 2.png", contentHash: "a".repeat(64), x: 0.25, y: 0, w: 0.75, h: 1 };
assert.deepEqual(JSON.parse(anchorJson(region)), region);
for (const change of [{ x: -1 }, { x: 1 }, { w: 0 }, { y: NaN }, { h: Infinity }, { h: 1.01 }, { x: "0" },
  { kind: "other" }, { version: 2 }, { contentHash: "oops" }, { side: "new" }, { attachmentId: "" }]) {
  assert.equal(anchorJson({ ...region, ...change }), null);
}
for (const path of ["", "../x", "a/./b", "x//y", "C:/x", "/root", "dir\\..\\x", "x\0.png", "a/.. /x", "x".repeat(1025)]) {
  assert.equal(anchorJson({ ...region, path }), null, path);
}
const code = { version: 1, kind: "code", path: "a.js", contentHash: region.contentHash, startLine: 1, endLine: 100 };
const diff = { ...code, kind: "diff", side: "old", commit: "b".repeat(40) };
for (const item of [code, diff]) {
  assert.deepEqual(JSON.parse(anchorJson(item)), item);
  assert.equal(anchorJson(Object.fromEntries(Object.entries(item).reverse())), anchorJson(item));
  for (const change of [{ startLine: 0 }, { endLine: 101 }, { startLine: 1.5 }, { endLine: 1e20 }, { startLine: 101 }]) {
    assert.equal(anchorJson({ ...item, ...change }), null);
  }
}
for (const change of [{ side: "both" }, { commit: "HEAD" }, { commit: null }]) assert.equal(anchorJson({ ...diff, ...change }), null);
console.log("Comment anchors passed");

const bytes = (...parts) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "rest");
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0], "rest");
const GIF = bytes("GIF89a", "rest");
const WEBP = bytes("RIFF", [1, 2, 3, 4], "WEBPVP8 ");
const PDF = bytes("%PDF-1.7\n");
const ZIP = bytes([0x50, 0x4b, 0x03, 0x04], "rest");

// ---------- caps ----------
assert.equal(MAX_FILE_BYTES, 25 * 1024 * 1024);
assert.equal(MAX_ROOM_FILE_BYTES, 200 * 1024 * 1024);
assert.ok(FILE_CHUNK_BYTES <= 1024 * 1024, "chunk rows stay at 1 MB or less");

// ---------- deleting files ----------
const ID_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", ID_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
assert.deepEqual(deleteIds([ID_A, ID_A.toUpperCase(), ID_B]), [ID_A, ID_B], "lowercase, no repeats");
for (const raw of [undefined, null, [], "x", {}]) assert.equal(deleteIds(raw), "Choose the files to delete.");
for (const raw of [["x"], [ID_A, 1], [ID_A, "../" + ID_B]]) assert.equal(deleteIds(raw), "Invalid file ID.");
assert.match(deleteIds(Array(MAX_DELETE_FILES + 1).fill(ID_A)), /at most 500/);
assert.equal(deletedBy("  KJ\nJackal "), "KJ Jackal");
assert.equal(deletedBy(null), "");
assert.equal([...deletedBy("ก".repeat(200))].length, 80);
const posts = firstPosts([
  { id: "m1", author: "Molt", attachments: JSON.stringify([{ id: ID_A }, { id: ID_B }]) },
  { id: "m2", author: "You", attachments: JSON.stringify([{ id: ID_A }]) },
  { id: "m3", author: "You", attachments: "not json" },
  { id: "m4", author: "You", attachments: "[null,1,{}]" },
]);
assert.deepEqual([...posts], [[ID_A, { author: "Molt", messageId: "m1" }], [ID_B, { author: "Molt", messageId: "m1" }]], "the first post names the author");

// ---------- types ----------
assert.equal(baseMime("Image/PNG; charset=binary"), "image/png");
assert.equal(baseMime(null), "");
for (const m of ["image/svg+xml", "text/html", "application/javascript", "text/javascript", "application/x-msdownload", ""]) {
  assert.ok(!FILE_MIMES.has(m), `${m} is refused`);
}
assert.deepEqual([...IMAGE_MIMES].sort(), ["image/gif", "image/jpeg", "image/png", "image/webp"]);
assert.equal(kindOf("image/png"), "image");
assert.equal(kindOf("application/pdf"), "file");

// ---------- magic bytes ----------
assert.ok(magicMatches("image/png", PNG));
assert.ok(magicMatches("image/jpeg", JPEG));
assert.ok(magicMatches("image/gif", GIF));
assert.ok(magicMatches("image/webp", WEBP));
assert.ok(magicMatches("application/pdf", PDF));
assert.ok(magicMatches("application/zip", ZIP));
assert.ok(magicMatches("application/vnd.openxmlformats-officedocument.wordprocessingml.document", ZIP));
assert.ok(!magicMatches("image/png", JPEG), "a JPEG is not a PNG");
assert.ok(!magicMatches("image/jpeg", PNG));
assert.ok(!magicMatches("image/gif", bytes("<svg xmlns=")));
assert.ok(!magicMatches("image/webp", bytes("RIFF", [0, 0, 0, 0], "WAVE")));
assert.ok(!magicMatches("application/pdf", bytes("<html>")));
assert.ok(!magicMatches("application/zip", PDF));
assert.ok(!magicMatches("image/png", new Uint8Array(0)));
assert.ok(magicMatches("text/plain", bytes("hello")));
assert.ok(magicMatches("application/octet-stream", bytes([0, 1, 2])));
assert.ok(!magicMatches("text/html", bytes("<html>")), "types off the list never match");

// ---------- names ----------
assert.equal(cleanFileName("shot.png"), "shot.png");
assert.equal(cleanFileName(encodeURIComponent("ภาพ หน้าจอ.png")), "ภาพ หน้าจอ.png");
assert.equal(cleanFileName("..%2F..%2Fetc%2Fpasswd"), "passwd");
assert.equal(cleanFileName("C:\\Users\\kj\\evil.png"), "evil.png");
assert.equal(cleanFileName("../../.ssh/id_rsa"), "id_rsa");
assert.equal(cleanFileName(".hidden"), "hidden");
assert.equal(cleanFileName("a%0Ab%00c.png"), "abc.png");
assert.equal(cleanFileName("%E0%A4%A"), "%E0%A4%A", "bad escapes stay as text");
assert.equal(cleanFileName(""), "file");
assert.equal(cleanFileName("/"), "file");
const long = cleanFileName("x".repeat(300) + ".png");
assert.equal(long.length, 120);
assert.ok(long.endsWith(".png"), "a long name keeps its extension");

// ---------- serving ----------
const img = serveHeaders("image/png", "a.png");
assert.equal(img["content-type"], "image/png");
assert.equal(img["cache-control"], "private, max-age=31536000, immutable");
assert.equal(img["x-content-type-options"], "nosniff");
assert.equal(img["content-disposition"], undefined);
const pdf = serveHeaders("application/pdf", "spec.pdf");
assert.equal(pdf["content-type"], "application/pdf");
assert.match(pdf["content-disposition"], /^attachment; filename="spec.pdf"/);
assert.equal(serveHeaders("text/markdown", "x.md")["content-type"], "text/plain; charset=utf-8", "text is never HTML");
assert.equal(serveHeaders("image/svg+xml", "x.svg")["content-type"], "application/octet-stream");
assert.equal(serveHeaders("text/html", "x.html")["content-type"], "text/plain; charset=utf-8");
const quoted = serveHeaders("application/zip", 'a"b\\c ไทย.zip')["content-disposition"];
assert.ok(!/"[^"]*"[^;]*"/.test(quoted.split(";")[1]), quoted);
assert.match(quoted, /filename\*=UTF-8''/);

// ---------- message attachments ----------
const files = {
  "11111111-1111-4111-8111-111111111111": { id: "11111111-1111-4111-8111-111111111111", name: "a.png", mime: "image/png", size: 10 },
  "22222222-2222-4222-8222-222222222222": { id: "22222222-2222-4222-8222-222222222222", name: "spec.pdf", mime: "application/pdf", size: 99 },
};
const lookup = (id) => files[id] || null;
assert.deepEqual(normalizeAttachments(undefined, lookup), []);
assert.deepEqual(normalizeAttachments(null, lookup), []);
assert.deepEqual(
  normalizeAttachments([
    { id: "11111111-1111-4111-8111-111111111111", kind: "file", name: "../x.png", mime: "text/html", size: 1, w: 640, h: 480 },
    { id: "22222222-2222-4222-8222-222222222222", w: 5, h: 5 },
    { id: "11111111-1111-4111-8111-111111111111" },
  ], lookup),
  [
    { id: "11111111-1111-4111-8111-111111111111", kind: "image", name: "x.png", mime: "image/png", size: 10, w: 640, h: 480 },
    { id: "22222222-2222-4222-8222-222222222222", kind: "file", name: "spec.pdf", mime: "application/pdf", size: 99 },
  ],
  "type and size come from the room; w/h only for images; repeats dropped",
);
assert.equal(normalizeAttachments("x", lookup), "Invalid attachments.");
assert.equal(normalizeAttachments([{ id: "nope" }], lookup), "Invalid attachment ID.");
assert.equal(normalizeAttachments([{ id: "33333333-3333-4333-8333-333333333333" }], lookup), "Attachment not found in this room.");
assert.match(String(normalizeAttachments(Array.from({ length: 9 }, () => ({ id: "11111111-1111-4111-8111-111111111111" })), lookup)), /At most 8/);
const noDims = normalizeAttachments([{ id: "11111111-1111-4111-8111-111111111111", w: -1, h: 1.5 }], lookup);
assert.equal(noDims[0].w, undefined);

assert.equal(await sha256HexBytes(bytes("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");

console.log("PASS relay files: caps, type allow-list, magic bytes, names, serving headers, message attachments");
