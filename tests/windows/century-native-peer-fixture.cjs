// Two independent native test terminals run this same program in a temporary checkout.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const id = process.env.CENTURY_SESSION_ID;
const board = (...args) =>
  JSON.parse(
    execFileSync("century-board.exe", args, {
      encoding: "utf8",
      windowsHide: true,
      timeout: 8000,
    }),
  );

const [task] = board("joined");
assert.ok(task?.id);
let cursor = 0,
  asked,
  original;
const deadline = Date.now() + 22000;
while (Date.now() < deadline) {
  for (const message of board(
    "wait",
    "--after",
    String(cursor),
    "--timeout",
    "2",
  )) {
    cursor = message.seq;
    if (message.kind === "question" && !message.sessionId) {
      const peer = board("members", task.id).find((s) => s.id !== id);
      assert.ok(peer);
      original = message.id;
      asked = board(
        "post",
        task.id,
        "--kind",
        "question",
        "--to",
        peer.id,
        "--body",
        "Which key does the consumer use? Please check the working copy.",
      ).id;
    } else if (message.kind === "question" && message.sessionId) {
      const field = fs.readFileSync("consumer-field.txt", "utf8").trim();
      board(
        "reply",
        message.id,
        "--body",
        "consumer-field.txt identifies " + field + ".",
      );
      process.exit(0);
    } else if (message.kind === "reply" && asked && message.replyTo === asked) {
      fs.writeFileSync("joint-finding.txt", message.body + "\n");
      board(
        "reply",
        original,
        "--body",
        "We checked the working copy together. " + message.body,
      );
      process.exit(0);
    }
  }
}
throw Error("Native participants did not complete their conversation.");
