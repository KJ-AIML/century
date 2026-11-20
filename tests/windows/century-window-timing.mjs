import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

// Called only inside an isolated native interaction test, with three offline provider processes.
export async function measure({
  a,
  b,
  ws,
  make,
  invoke,
  until,
  value,
  clickWhen,
}) {
  const noise = await make("Build output", "managed", "Codex");
  const existing = (await invoke("snapshot")).sessions.filter(
    (session) => session.workspaceId === ws.id,
  ).length;
  for (let i = 0; i < 12 - existing; i++)
    await make("Linked terminal " + (i + 1), "linked", "Other");
  await until(
    async () =>
      (await invoke("snapshot")).sessions.find((s) => s.id === noise.id)
        ?.status === "ready",
    "Open the build-output fixture",
  );
  assert.equal(
    (await invoke("snapshot")).sessions.filter((s) => s.workspaceId === ws.id)
      .length,
    12,
  );
  await invoke("session.send", {
    sessionId: noise.id,
    runId: noise.runId,
    text: "FIXTURE BUILD OUTPUT",
  });
  const marker = path.join(ws.path, "fixture-build-frames.txt");
  await until(
    () => fs.existsSync(marker),
    "Confirm the build fixture is actively streaming",
  );
  await clickWhen('[data-act="nav"][data-view="inbox"]');
  await value(`(()=>{
    window.approvalsPainted={};
    const queued=new Set();
    const sample=()=>{
      for(const button of document.querySelectorAll('#page [data-act="request"][data-id]')){
        const id=button.dataset.id;
        if(queued.has(id))continue;
        queued.add(id);
        requestAnimationFrame(()=>requestAnimationFrame(()=>{window.approvalsPainted[id]=Date.now();}));
      }
    };
    window.timingObserver=new MutationObserver(sample);
    window.timingObserver.observe(document.querySelector('#page'),{childList:true,subtree:true});
    sample();
  })()`);
  const requests = [];
  for (let i = 0; i < 24; i++) {
    await invoke("session.send", {
      sessionId: a.id,
      runId: a.runId,
      text: "Timing request " + i,
    });
    const row = await until(
      async () =>
        (await invoke("snapshot")).requests.find(
          (r) => r.sessionId === a.id && r.status === "pending",
        ),
      "Receive the timestamped request",
    );
    const visible = await until(
      () => value("window.approvalsPainted[" + JSON.stringify(row.id) + "]"),
      "Paint the request",
    );
    requests.push(visible - row.createdAt);
    await invoke("approval.answer", {
      id: row.id,
      runId: a.runId,
      allow: true,
    });
    await until(
      async () =>
        (await invoke("snapshot")).sessions.some(
          (s) => s.id === a.id && s.status === "review",
        ),
      "Finish the timing turn",
    );
  }
  await value("window.timingObserver.disconnect()");
  const switches = [];
  await clickWhen('[data-act="nav"][data-view="sessions"]');
  for (let i = 0; i < 26; i++) {
    const target = i % 2 === 0 ? b : a;
    const elapsed = await value(`new Promise((resolve,reject)=>{
      const target=${JSON.stringify(target.id)};
      const button=document.querySelector('.rail-peer[data-id="'+target+'"]');
      const timer=setTimeout(()=>reject(Error('Session transcript did not load')),4000);
      const start=performance.now();
      button.click();
      function inspect(){
        const logs=document.querySelector('#logs');
        if(logs?.dataset.scroll==='log-'+target && logs.querySelector('.log-row')){
          requestAnimationFrame(()=>{clearTimeout(timer);resolve(performance.now()-start);});
        }else requestAnimationFrame(inspect);
      }
      requestAnimationFrame(inspect);
    })`);
    if (i >= 2) switches.push(Math.round(elapsed));
  }
  const p95 = (xs) =>
    [...xs].sort((a, b) => a - b)[Math.ceil(xs.length * 0.95) - 1];
  await invoke("session.stop", { sessionId: noise.id, runId: noise.runId });
  const outputFrames = Number(fs.readFileSync(marker, "utf8"));
  assert.ok(outputFrames >= 16);
  return {
    workspaceSessions: 12,
    managedFixtures: 3,
    linked: 9,
    outputFrames,
    samples: 24,
    requestP95Ms: p95(requests),
    switchP95Ms: p95(switches),
    requests,
    switches,
  };
}
