// Offline provider fixture. Two processes deliberately use the same thread, turn, and request identifiers.
const readline = require("node:readline");
const write = (frame) => process.stdout.write(JSON.stringify(frame) + "\n");
const threadId = "fixture-thread";
let turnId;
let requestId = 6;
let initialized = false;
let waiting = false;
let turns = 0;

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  if (request.method === "initialize") {
    write({ id: request.id, result: { userAgent: "century-offline-test" } });
  } else if (request.method === "initialized") {
    initialized = true;
  } else if (request.method === "thread/start" && initialized) {
    write({ id: request.id, result: { thread: { id: threadId }, model:"fixture-basic", reasoningEffort:"low", approvalPolicy:"on-request" } });
  } else if (request.method === "configRequirements/read") {
    write({id:request.id,result:{requirements:null}});
  } else if (request.method === "model/list") {
    const model=(id,efforts)=>({id,model:id,displayName:id,defaultReasoningEffort:efforts[0],supportedReasoningEfforts:efforts.map(reasoningEffort=>({reasoningEffort})),hidden:false});
    write({id:request.id,result:{data:[model("fixture-basic",["low"]),model("fixture-deep",["medium","high"])],nextCursor:null}});
  } else if (request.method === "account/rateLimits/read") {
    write({id:request.id,result:{accountId:"fixture-account",rateLimits:{limitId:"codex",primary:{usedPercent:23,windowDurationMins:300,resetsAt:2000000000}}}});
  } else if (request.method === "turn/start" && request.params.threadId === threadId) {
    requestId += 1;
    turnId = "fixture-turn-" + requestId;
    write({ id: request.id, result: { turn: { id: turnId } } });
    turns++;
    const totals={inputTokens:turns*120,cachedInputTokens:turns*20,outputTokens:turns*35,reasoningOutputTokens:turns*6,totalTokens:turns*155};
    const report={method:"thread/tokenUsage/updated",params:{threadId,turnId,tokenUsage:{total:totals,last:totals,modelContextWindow:10000}}};
    write(report); write(report);
    write({method:"turn/plan/updated",params:{threadId,turnId,plan:[{step:"Inspect the shared checkout",status:"inProgress"}]}});
    if (request.params.input[0].text==="settings-proof") {
      write({method:"item/completed",params:{threadId,turnId,item:{id:"settings-proof",type:"agentMessage",text:JSON.stringify(request.params)}}});
    }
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
