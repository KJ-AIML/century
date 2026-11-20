// An offline provider for the desktop integration check. All IDs and responses are test data.
const readline = require("node:readline");
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const thread = "qa-" + process.env.CENTURY_SESSION_ID;
let turn,
  count = 0,
  approvalCount = 0,
  pendingQuestion,
  requestId;
function write(event) {
  process.stdout.write(JSON.stringify(event) + "\n");
}
const notify = (method, params) =>
  write({ method, params: { threadId: thread, ...params } });
function board(args) {
  return JSON.parse(
    execFileSync("century-board.exe", args, {
      encoding: "utf8",
      windowsHide: true,
      timeout: 10000,
    }),
  );
}
function finish(text) {
  const item = { id: "result-" + count, type: "agentMessage", text };
  notify("item/completed", { turnId: turn, item });
  notify("turn/completed", {
    turn: { id: turn, status: "completed", items: [item] },
  });
}
function boardMessage(inputs) {
  for (const input of inputs) {
    for (const line of (input.text || "").split("\n")) {
      if (!line.startsWith("{")) continue;
      let data;
      try {
        data = JSON.parse(line);
      } catch {
        continue;
      }
      if (
        data.messageId &&
        data.taskId &&
        data.sessionId === process.env.CENTURY_SESSION_ID &&
        ["question", "reply"].includes(data.kind)
      )
        return data;
    }
  }
}
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const r = JSON.parse(line);
  if (r.method === "initialize") {
    write({ id: r.id, result: { userAgent: "century-integration-fixture" } });
    return;
  }
  if (r.method === "thread/start") {
    write({ id: r.id, result: { thread: { id: thread } } });
    return;
  }
  if (r.method === "turn/start") {
    turn = "turn-" + ++count;
    write({ id: r.id, result: { turn: { id: turn, status: "inProgress" } } });
    notify("turn/started", { turn: { id: turn, status: "inProgress" } });
    const first = r.params.input[0].text;
    if (first.startsWith("FIXTURE ASK PEER ")) {
      const { taskId, peerId } = JSON.parse(
        first.slice("FIXTURE ASK PEER ".length),
      );
      pendingQuestion = board([
        "post",
        taskId,
        "--to",
        peerId,
        "--kind",
        "question",
        "--body",
        "What does job-policy.txt require after the first acknowledgement is lost?",
      ]).id;
      finish("I asked my peer about the shared checkout.");
      return;
    }
    const message = boardMessage(r.params.input);
    if (message) {
      if (message.kind === "question") {
        const evidence = readFileSync(
          path.join(process.cwd(), "job-policy.txt"),
          "utf8",
        ).trim();
        board([
          "reply",
          message.messageId,
          "--body",
          "job-policy.txt says: " + evidence,
        ]);
        finish("I checked the shared file and replied on the task.");
      } else if (pendingQuestion && message.replyTo === pendingQuestion) {
        writeFileSync("retry-note.txt", message.body + "\n");
        board([
          "post",
          message.taskId,
          "--kind",
          "decision",
          "--body",
          "Updated retry-note.txt using the peer's evidence. " + message.body,
        ]);
        pendingQuestion = undefined;
        finish("I revised our shared note using the answer.");
      } else {
        finish("I received the reply.");
      }
      return;
    }
    if (r.params.input.some((x) => x.text === "FIXTURE BUILD OUTPUT")) {
      const fragment = "build output ".repeat(165);
      const marker = path.join(process.cwd(), "fixture-build-frames.txt");
      let frames = 0;
      setInterval(() => {
        notify("item/commandExecution/outputDelta", {
          turnId: turn,
          itemId: "build",
          delta: fragment,
        });
        if (++frames % 16 === 0) writeFileSync(marker, String(frames));
      }, 12);
      return;
    }
    requestId = 10 + ++approvalCount;
    write({
      id: requestId,
      method: "item/commandExecution/requestApproval",
      params: {
        threadId: thread,
        turnId: turn,
        itemId: "check",
        reason: "Run the offline integration check",
        command: "cargo test lost_reply_keeps_one_job",
        cwd: process.cwd(),
      },
    });
    return;
  }
  if (r.id === requestId && r.result) {
    appendFileSync(
      path.join(
        process.cwd(),
        "fixture-" + process.env.CENTURY_SESSION_ID + ".log",
      ),
      r.result.decision + "\n",
    );
    notify("serverRequest/resolved", { requestId });
    finish("The approved test completed. Two attempts left one job.");
  }
});
