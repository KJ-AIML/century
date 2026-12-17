// Exercise the shipped PDF.js worker and the real video element without an external server.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { launch } from "./visual/cdp.mjs";
import { mediaKind } from "../ui/file-media.js";

for (const ext of ["mp4", "WEBM", "mov"]) assert.equal(mediaKind("clip." + ext), "video");
assert.equal(mediaKind("report.PDF"), "pdf");
assert.equal(mediaKind("report.pdf.exe"), "");
console.log("PASS media extensions");
if (!process.env.CHROME_PATH) {
  console.log("SKIP media in Chrome (set CHROME_PATH)");
  process.exit(0);
}

function documentBytes() {
  const paint = "0 0 1 rg 20 20 100 100 re f";
  const page = "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] /Contents 5 0 R >>";
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    page, page, "<< /Length " + paint.length + " >>\nstream\n" + paint + "\nendstream"];
  let text = "%PDF-1.4\n", table = "xref\n0 6\n0000000000 65535 f \n";
  objects.forEach((obj, i) => {
    table += String(text.length).padStart(10, "0") + " 00000 n \n";
    text += (i + 1) + " 0 obj\n" + obj + "\nendobj\n";
  });
  return Buffer.from(text + table + "trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n" + text.length + "\n%%EOF");
}
const bytes = documentBytes();
const root = fileURLToPath(new URL("../ui/", import.meta.url));
const server = createServer((req, res) => {
  res.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self'; media-src blob:; object-src 'none'");
  if (req.url === "/") return res.end('<!doctype html><link rel="stylesheet" href="/file-preview.css"><body></body>');
  if (req.url === "/book") {
    assert.equal(req.headers.range, "bytes=0-");
    res.writeHead(206, { "Content-Type": "application/pdf", "Content-Range": "bytes 0-" + (bytes.length - 1) + "/" + bytes.length });
    return res.end(bytes);
  }
  const path = resolve(root, "." + req.url);
  if (!path.startsWith(root) || !/\.(m?js|css)$/.test(path)) return res.writeHead(404).end();
  res.setHeader("Content-Type", path.endsWith(".css") ? "text/css" : "text/javascript");
  res.end(readFileSync(path));
});
await new Promise(r => server.listen(0, "127.0.0.1", r));
let browser;
try {
  browser = await launch();
  const page = await browser.newPage();
  await page.send("Page.enable");
  await page.send("Page.navigate", { url: "http://127.0.0.1:" + server.address().port + "/" });
  const wait = async expression => {
    for (let i = 0; i < 100; i++) {
      if (await page.evaluate(expression)) return;
      await new Promise(r => setTimeout(r, 80));
    }
    throw Error(expression + ": " + await page.evaluate("document.body.innerText"));
  };
  await wait("location.protocol === 'http:' && document.readyState === 'complete'");
  await page.evaluate(`(async () => {
    const { installMedia } = await import("/file-media.js");
    window.released = [];
    window.__TAURI__ = { core: { convertFileSrc: token => token === 'book' ? '/book' : window.movie } };
    installMedia(async (op,p) => {
      if (op === 'file.releaseMedia') return released.push(p.token);
      return p.resource.endsWith('.pdf') ? {token:'book',mime:'application/pdf',size:${bytes.length}} : {token:'clip',mime:'video/webm'};
    });
    window.mount = (resource,kind) => {
      document.body.dataset.kind = kind;
      document.body.style.cssText = 'width:500px;height:600px';
      const view = document.createElement('century-media');
      view.dataset.task = 't'; view.dataset.resource = resource;
      document.body.replaceChildren(view);
    };
    mount('located:m:D:/book.pdf','pdf');
  })()`);
  await wait("document.querySelector('canvas') && document.body.innerText.includes('1 / 2')");
  const initial = await page.evaluate("document.querySelector('canvas').width");
  assert.ok(initial > 0);
  await page.evaluate("document.querySelectorAll('button')[1].click()");
  await wait("document.querySelector('canvas').getAttribute('aria-label').includes('2 / 2')");
  await page.evaluate("document.querySelectorAll('button')[3].click()");
  await wait("document.querySelector('canvas').width > " + initial);
  await page.evaluate("document.querySelectorAll('button')[4].click()");
  await wait("document.querySelector('canvas').width === " + initial);
  await page.evaluate(`(async () => {
    const c = document.createElement('canvas'), context = c.getContext('2d');
    const recorder = new MediaRecorder(c.captureStream(10), {mimeType:'video/webm'});
    const done = new Promise(r => recorder.ondataavailable = e => r(e.data));
    recorder.start();
    for(let i=0;i<6;i++){context.fillRect(i*10,0,10,10);await new Promise(r=>setTimeout(r,110));}
    recorder.stop();
    window.movie = URL.createObjectURL(await done);
    mount('attachment:m:clip','video');
  })()`);
  await wait("document.querySelector('video')?.readyState >= 1");
  await page.evaluate(`(async () => {
    const v = document.querySelector('video'), speed = document.querySelector('select');
    speed.value = '1.5'; speed.onchange(); v.muted = true; await v.play();
  })()`);
  await wait("document.querySelector('video').currentTime > 0");
  assert.equal(await page.evaluate("document.querySelector('video').playbackRate"), 1.5);
  await page.evaluate("document.body.replaceChildren()");
  await wait("released.join(',') === 'book,clip'");
  console.log("PASS Chrome offline PDF render, page, zoom, fit width, WebM playback, speed and both releases");
} finally {
  await browser?.close();
  server.close();
}
