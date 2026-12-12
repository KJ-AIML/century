// Chat attachments on two real devices: A posts an image (and a file) to #general through the
// desktop ops the UI uses; B's snapshot has them and B's agent reads a local path through
// century-board; B's agent replies with --image; A gets it. Uses flows.mjs's shared state `s`.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { targetDir, waitFor } from "./lib.mjs";

const boardBin = join(targetDir, "debug", process.platform === "win32" ? "century-board.exe" : "century-board");

/** A small PNG header (w x h) with a unique tail, enough for the type and size checks. */
function png(w, h, tag) {
  const head = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const dims = Buffer.alloc(8);
  dims.writeUInt32BE(w, 0);
  dims.writeUInt32BE(h, 4);
  return Buffer.concat([head, dims, Buffer.from([8, 6, 0, 0, 0, 0, 0, 0, 0]), Buffer.from(tag)]);
}

export function attachmentFlows({ relay, A, B, s }) {
  const cli = (device, sessionId, args) => JSON.parse(execFileSync(boardBin, args, {
    env: { ...process.env, HOME: device.home, CENTURY_BOARD_DB: device.db, CENTURY_SESSION_ID: sessionId || "",
      NODE_EXTRA_CA_CERTS: relay.certPath },
    encoding: "utf8", timeout: 30_000, stdio: ["ignore", "pipe", "pipe"],
  }));
  const thread = (dev, taskId) => dev.invoke("task.thread", { taskId });

  return [
    ["attachments: A posts an image and a PDF to #general; B's snapshot has them and B's agent reads local paths", async () => {
      const shot = png(640, 480, "A-shot-" + Date.now());
      const pdfPath = join(A.root, "spec.pdf");
      writeFileSync(pdfPath, "%PDF-1.4\n% e2e " + Date.now() + "\n");
      // The UI path: pasted bytes (base64) and a picked file (path).
      const image = await A.invoke("attachment.add", { taskId: s.gA, dataBase64: shot.toString("base64"), name: "login after fix.png" });
      assert.equal(image.kind, "image");
      assert.equal(image.w, 640);
      assert.equal(image.h, 480);
      const pdf = await A.invoke("attachment.add", { taskId: s.gA, path: pdfPath });
      assert.equal(pdf.kind, "file");
      assert.equal(pdf.mime, "application/pdf");
      const post = await A.invoke("message.post", { taskId: s.gA, kind: "note", body: "Login page after the fix", attachments: [image.id, pdf.id] });
      assert.deepEqual(post.attachments.map((a) => a.id), [image.id, pdf.id]);
      s.imagePost = post.id;

      const onB = await waitFor("A's image post in B's snapshot", async () =>
        (await B.invoke("snapshot")).messages.find((m) => m.id === post.id));
      assert.deepEqual(onB.attachments, post.attachments);
      const got = await B.invoke("attachment.get", { taskId: s.gB, id: image.id, dataUrl: true });
      assert.ok(readFileSync(got.path).equals(shot), "B downloaded the same bytes");
      assert.ok(got.dataUrl.startsWith("data:image/png;base64,"));
      if (process.platform !== "win32") assert.equal(statSync(got.path).mode & 0o777, 0o600);
      assert.ok(got.path.startsWith(B.root), "cached in B's own app data");

      // B's agent reads the post through century-board: one readable local path per file.
      const row = cli(B, s.onB.sessionId, ["thread", s.gB]).find((m) => m.id === post.id);
      assert.match(row.files[0], /^\[image: .+ \(login after fix\.png, 640x480\)\]$/);
      assert.match(row.files[1], /^\[file: .+ \(spec\.pdf, \d+ B\)\]$/);
      const pdfLocal = row.files[1].slice("[file: ".length, row.files[1].lastIndexOf(" ("));
      assert.ok(readFileSync(pdfLocal).equals(readFileSync(pdfPath)));
      const context = execFileSync(boardBin, ["context", s.gB], {
        env: { ...process.env, HOME: B.home, CENTURY_BOARD_DB: B.db, NODE_EXTRA_CA_CERTS: relay.certPath }, encoding: "utf8", timeout: 30_000,
      });
      assert.match(context, /\[image: .+ \(login after fix\.png, 640x480\)\]/);
    }],

    ["attachments: B's agent replies with --image; A gets the image and can open its local copy", async () => {
      const reply = png(32, 16, "B-reply-" + Date.now());
      const file = join(B.root, "b-result.png");
      writeFileSync(file, reply);
      const posted = cli(B, s.onB.sessionId, ["post", s.gB, "--kind", "result", "--body", "Matches on Windows", "--image", file]);
      assert.equal(posted.attachments[0].w, 32);
      assert.match(posted.files[0], /^\[image: .+ \(b-result\.png, 32x16\)\]$/);
      const onA = await waitFor("B's image reply on A", async () =>
        (await thread(A, s.gA)).find((m) => m.id === posted.id));
      assert.equal(onA.attachments[0].name, "b-result.png");
      const opened = await A.invoke("attachment.open", { taskId: s.gA, id: onA.attachments[0].id });
      assert.equal(opened.opened, false, "the headless device never launches an app");
      assert.ok(readFileSync(opened.path).equals(reply));
      // A's agent reads it too.
      const row = cli(A, s.onA.sessionId, ["thread", s.gA]).find((m) => m.id === posted.id);
      assert.equal(row.files[0], `[image: ${opened.path} (b-result.png, 32x16)]`);
    }],

    ["attachments: unsafe types and oversize files are refused or neutralised", async () => {
      const svg = await A.invoke("attachment.add", { taskId: s.gA, dataBase64: Buffer.from("<svg onload='x()'/>").toString("base64"), name: "x.svg", mime: "image/svg+xml" });
      assert.equal(svg.kind, "file");
      assert.equal(svg.mime, "application/octet-stream");
      const big = join(A.root, "big.bin");
      writeFileSync(big, Buffer.alloc(25 * 1024 * 1024 + 1));
      await assert.rejects(A.invoke("attachment.add", { taskId: s.gA, path: big }), /25 MB/);
      await assert.rejects(A.invoke("message.post", { taskId: s.gA, body: "x", attachments: ["11111111-1111-4111-8111-111111111111"] }), /Add the file/);
    }],
  ].map(([name, run]) => ({ name, run }));
}
