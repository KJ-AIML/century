// Offline provider fixture. Two processes deliberately use the same thread, turn, and request identifiers.
const readline = require("node:readline");
const write = (frame) => process.stdout.write(JSON.stringify(frame) + "\n");
const threadId = "fixture-thread";
let turnId;
let requestId = 6;
let initialized = false;
let waiting = false;

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  if (request.method === "initialize") {
    write({ id: request.id, result: { userAgent: "century-offline-test" } });
  } else if (request.method === "initialized") {
    initialized = true;
  } else if (request.method === "thread/start" && initialized) {
    write({ id: request.id, result: { thread: { id: threadId } } });
  } else if (request.method === "turn/start" && request.params.threadId === threadId) {
    requestId += 1;
    turnId = "fixture-turn-" + requestId;
    write({ id: request.id, result: { turn: { id: turnId } } });
    waiting = true;
    write({
      id: requestId, method: "item/commandExecution/requestApproval",
      params: { threadId, turnId, itemId: "fixture-command", command: "cargo test", cwd: process.cwd() }
    });
  } else if (request.id === requestId && waiting && request.result) {
    waiting = false;
    write({ method: "serverRequest/resolved", params: { threadId, requestId } });
    const item = { id: "message", type: "agentMessage", text: "Fixture received " + request.result.decision };
    write({ method: "item/completed", params: { threadId, turnId, item } });
    write({ method: "turn/completed", params: { threadId, turn: { id: turnId, status: "completed", items: [item] } } });
  }
});
