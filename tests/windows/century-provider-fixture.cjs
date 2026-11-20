// An offline provider for the desktop integration check. All IDs and responses are test data.
const readline = require("node:readline");
const { appendFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const thread = "qa-" + process.env.CENTURY_SESSION_ID;
let turn,
  count = 0,
  requestId;
function write(event) {
  process.stdout.write(JSON.stringify(event) + "\n");
}
const notify = (method, params) =>
  write({ method, params: { threadId: thread, ...params } });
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
    requestId = 10 + count;
    write({ id: r.id, result: { turn: { id: turn, status: "inProgress" } } });
    notify("turn/started", { turn: { id: turn, status: "inProgress" } });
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
    const item = {
      id: "result-" + count,
      type: "agentMessage",
      text: "The approved test completed. Two attempts left one job.",
    };
    notify("item/completed", { turnId: turn, item });
    notify("turn/completed", {
      turn: { id: turn, status: "completed", items: [item] },
    });
  }
});
