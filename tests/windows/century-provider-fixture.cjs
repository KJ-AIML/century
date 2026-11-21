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
    write({ id: r.id, result: { thread: { id: thread }, model:"fixture-default", reasoningEffort:"low", approvalPolicy:"on-request" } });
    return;
  }
  if (r.method === "configRequirements/read") {
    write({id:r.id,result:{requirements:null}});
    return;
  }
  if (r.method === "model/list") {
    const model=(id,levels)=>({id,model:id,displayName:id,defaultReasoningEffort:levels[0],supportedReasoningEfforts:levels.map(reasoningEffort=>({reasoningEffort}))});
    write({id:r.id,result:{data:[model("fixture-default",["low","medium"]),model("fixture-deep",["medium","high"])],nextCursor:null}});
    return;
  }
  if (r.method === "account/rateLimits/read") {
    const now=Math.floor(Date.now()/1000);
    write({id:r.id,result:{accountId:"offline-fixture",rateLimits:{limitId:"codex",
      primary:{usedPercent:25,windowDurationMins:300,resetsAt:now+3600},secondary:{usedPercent:46,windowDurationMins:10080,resetsAt:now+172800}}}});
    return;
  }
  if (r.method === "turn/start") {
    turn = "turn-" + ++count;
    write({ id: r.id, result: { turn: { id: turn, status: "inProgress" } } });
    notify("turn/started", { turn: { id: turn, status: "inProgress" } });
    const last={inputTokens:130,cachedInputTokens:35,outputTokens:44,reasoningOutputTokens:11,totalTokens:174};
    const total=Object.fromEntries(Object.entries(last).map(([k,v])=>[k,v*count]));
    notify("thread/tokenUsage/updated",{turnId:turn,tokenUsage:{last,total,modelContextWindow:16000}});
    notify("turn/plan/updated",{turnId:turn,plan:[{step:"Read the shared task",status:"completed"},{step:"Check the result",status:"inProgress"}]});
    const first = r.params.input[0].text;
    const readerPrompt = r.params.input.find(input => typeof input.text === "string" && input.text.startsWith("FIXTURE READER "))?.text;
    if (readerPrompt) {
      const content = JSON.parse(readFileSync(path.join(process.cwd(), "reader-fixture.json"), "utf8"));
      if (readerPrompt === "FIXTURE READER REPORT") {
        finish(content.report);
      } else {
        requestId = 10 + ++approvalCount;
        write({id:requestId, method:"item/commandExecution/requestApproval", params:{
          threadId:thread, turnId:turn, itemId:"reader-permission", command:content.command,
          reason:readerPrompt === "FIXTURE READER PEER" ? "Independent fixture request" : content.permission,
        }});
      }
      return;
    }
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
