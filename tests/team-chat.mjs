import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "../tools/century-team.mjs";
import bridge from "../tools/team-bridge.cjs";
import { createTeamCertificate } from "./team-certificate.mjs";

const script = fileURLToPath(import.meta.url);
const bin = process.env.CENTURY_BOARD_BIN;
function board(db, args, input, session) {
  const env = { ...process.env, CENTURY_BOARD_DB: db };
  if (session) env.CENTURY_SESSION_ID = session;
  return JSON.parse(execFileSync(bin, args, {
    env, windowsHide: true, timeout: 15000, encoding: "utf8",
    input: input === undefined ? undefined : JSON.stringify(input),
  }));
}

// Provider fixture, running as a child on the guest with only its board and checkout.
function answer(guestDb, session, question) {
  const rows = board(guestDb, ["wait", "--after", "0", "--timeout", "1"], undefined, session);
  const row = rows.find(m => m.id === question);
  assert.equal(row?.recipientId, session);
  const evidence = readFileSync(join(dirname(guestDb), "guest-evidence.txt"), "utf8");
  return board(guestDb, ["reply", row.id, "--body", evidence], undefined, session);
}

async function test(config) {
  const c = JSON.parse(readFileSync(config, "utf8"));
  process.env.CENTURY_BOARD_DB = c.guestDb;
  const { cert, key } = createTeamCertificate(c.temp);
  let gateway, port = 0;
  async function start() {
    gateway = fork(script, ["gateway", String(port), cert, key], {
      env: { ...process.env, CENTURY_BOARD_DB: c.hostDb },
      stdio: ["ignore", "inherit", "inherit", "ipc"],
    });
    port = await new Promise((resolve, reject) => {
      gateway.once("message", resolve);
      gateway.once("error", reject);
      gateway.once("exit", code => reject(new Error("Gateway exited: " + code)));
    });
  }
  async function stop() {
    if (!gateway || gateway.exitCode !== null || gateway.signalCode) return;
    const exited = once(gateway, "exit");
    gateway.kill();
    await exited;
  }
  const invitations = new Map();
  const guest = (args, input, session) => board(c.guestDb, args, input, session);
  const host = (args, session) => board(c.hostDb, args, undefined, session);
  async function joinAgent(id) {
    const invite = host(["team-invite", c.hostTask]);
    const file = join(c.temp, id + ".json");
    writeFileSync(file, JSON.stringify(invite), { mode:0o600 });
    const identity = guest(["team-identity", c.guestTask, id]);
    const binding = { ...identity, invite, sessionId:id, taskId:c.guestTask };
    const {taskId,liveAfter} = await bridge.run({op:"enroll",binding});
    assert.equal(taskId, c.hostTask);
    guest(["team-bind"], {sessionId:id, taskId:c.guestTask, hostTask:taskId, liveAfter, path:file});
    invitations.set(id, binding);
  }
  function binding(id) {
    const link = guest(["team-bindings"]).find(l => l.sessionId === id);
    assert.ok(link);
    return { ...invitations.get(id), ...link };
  }
  const sync = id => bridge.synchronize(bin, binding(id));
  try {
    await start();
    await joinAgent(c.designer);
    await joinAgent(c.reviewer);
    await sync(c.designer);
    await sync(c.reviewer);
    const members = host(["members", c.hostTask]);
    assert.ok([c.hostAgent,c.designer,c.reviewer].every(id => members.some(m => m.id === id && m.provider === "Claude")));
    assert.notEqual(members.find(m => m.id === c.designer).name, members.find(m => m.id === c.hostAgent).name);
    // Both workspaces remain usable during a lost gateway. Deliver on reconnect.
    await stop();
    const question = host(["post", c.hostTask, "--kind", "question", "--to", c.designer,
      "--body", "Designer, report the marker in your local checkout."], c.hostAgent);
    await assert.rejects(sync(c.designer));
    await start();
    const page = await sync(c.designer);
    guest(["team-import"], {taskId:c.guestTask,sessionId:c.designer,page});
    await sync(c.reviewer);
    const addressed = id => guest(["inbox", id, "--after","0"]).filter(m => m.id === question.id);
    assert.equal(addressed(c.designer).length, 1);
    assert.equal(addressed(c.reviewer).length, 0);
    const marker = randomUUID();
    writeFileSync(join(dirname(c.guestDb), "guest-evidence.txt"), marker);
    assert.equal(existsSync(join(dirname(c.hostDb), "guest-evidence.txt")), false);
    const reply = JSON.parse(execFileSync(process.execPath,
      [script, "answer", c.guestDb, c.designer, question.id], {encoding:"utf8",windowsHide:true}));
    // The host commits the outgoing answer but the guest loses that response.
    const state = binding(c.designer);
    const posts = guest(["team-outbox",c.guestTask,c.designer]);
    assert.ok(posts.some(p => p.id === reply.id));
    const lost = await bridge.exchange(state.invite, {op:"sync",localSessionId:c.designer,
      deviceId:state.deviceId,device:state.device,name:state.name,provider:state.provider,
      after:state.after,posts});
    assert.ok(lost.acked.includes(reply.id));
    await sync(c.designer);
    const saved = host(["thread",c.hostTask]).filter(m => m.id === reply.id);
    assert.equal(saved.length, 1);
    assert.deepEqual([saved[0].replyTo,saved[0].sessionId,saved[0].recipientId,saved[0].body],
      [question.id,c.designer,c.hostAgent,marker]);
    assert.equal(lost.quoteOf, 1);
    const quoted = { id:randomUUID(), kind:"note", body:"Comment only", quoteOf:question.id, recipientId:c.designer };
    const sendQuote = post => bridge.exchange(state.invite, {op:"sync",localSessionId:c.designer,
      deviceId:state.deviceId,device:state.device,name:state.name,provider:state.provider,
      after:state.after,posts:[post]});
    assert.ok((await sendQuote(quoted)).acked.includes(quoted.id));
    await sendQuote(quoted);
    await assert.rejects(sendQuote({...quoted, quoteOf:reply.id}));
    await assert.rejects(sendQuote({...quoted, id:randomUUID(), recipientId:null}));
    await sync(c.designer);
    const comments = guest(["thread",c.guestTask]).filter(m => m.id === quoted.id);
    assert.equal(comments.length, 1);
    assert.equal(comments[0].quoteOf, question.id);
    assert.equal(comments[0].replyTo, null);
    const follow = guest(["post",c.guestTask,"--kind","question","--to",c.hostAgent,
      "--body","Did the marker arrive?"],undefined,c.designer);
    await sync(c.designer);
    assert.ok(host(["inbox",c.hostAgent,"--after","0"]).some(m => m.id === follow.id));
    const back = host(["reply",follow.id,"--body","Yes, received."],c.hostAgent);
    await sync(c.designer);
    assert.ok(guest(["inbox",c.designer,"--after","0"]).some(m => m.id === back.id && m.replyTo === follow.id));
    host(["leave",c.hostTask,"--session",c.designer]);
    await assert.rejects(sync(c.designer), e => e.status === 403);
    await sync(c.reviewer);
  } finally { await stop(); }
}

const [mode,...args] = process.argv.slice(2);
if (mode === "gateway") {
  const server = await serve("127.0.0.1", Number(args[0]), args[1], args[2]);
  process.send(server.address().port);
} else if (mode === "answer") {
  console.log(JSON.stringify(answer(...args)));
} else {
  await test(mode);
}
