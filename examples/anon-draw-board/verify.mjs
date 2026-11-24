// AnonDraw E2E verification — self-spawned sub-process QA (CONTRACT.md §8).
// Usage: node verify.mjs   → exits 0 and prints ALL_E2E_CHECKS_PASSED on success.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import path from "node:path";
import assert from "node:assert/strict";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOM = "lobby";

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const withTimeout = (p, ms, label) =>
  Promise.race([
    p,
    new Promise((_, rej) => setTimeout(() => rej(new Error(`timeout (${ms}ms): ${label}`)), ms)),
  ]);

let passed = 0;
const ok = (label) => console.log(`  ✓ ${label}`) || passed++;

// Minimal SSE client over fetch: parses `event:`/`data:` frames, lets tests await a named event.
function openSSE(base, nick) {
  const ctrl = new AbortController();
  const queue = [];
  const waiters = [];
  const deliver = (ev) => {
    const i = waiters.findIndex((w) => w.match(ev));
    if (i >= 0) waiters.splice(i, 1)[0].resolve(ev);
    else queue.push(ev);
  };
  const ready = fetch(`${base}/events?room=${encodeURIComponent(ROOM)}&nick=${encodeURIComponent(nick)}`, {
    signal: ctrl.signal,
    headers: { Accept: "text/event-stream" },
  }).then((res) => {
    assert.equal(res.status, 200, `${nick} SSE status`);
    assert.match(res.headers.get("content-type") || "", /^text\/event-stream/, `${nick} SSE content-type`);
    (async () => {
      const decoder = new TextDecoder();
      let buf = "";
      try {
        for await (const chunk of res.body) {
          buf += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, "\n");
          let idx;
          while ((idx = buf.indexOf("\n\n")) >= 0) {
            const frame = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            let name = "message";
            const data = [];
            for (const line of frame.split("\n")) {
              if (line.startsWith("event:")) name = line.slice(6).trim();
              else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
            }
            if (!data.length) continue; // heartbeat comment
            deliver({ name, data: JSON.parse(data.join("\n")) });
          }
        }
      } catch (e) {
        if (e.name !== "AbortError") console.error(`[${nick}] SSE error:`, e.message);
      }
    })();
  });
  return {
    nick,
    ready,
    close: () => ctrl.abort(),
    next(name, pred = () => true, ms = 3000) {
      const match = (ev) => ev.name === name && pred(ev.data);
      const i = queue.findIndex(match);
      if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0].data);
      return withTimeout(
        new Promise((resolve) => waiters.push({ match, resolve: (ev) => resolve(ev.data) })),
        ms,
        `${nick} waiting for "${name}"`,
      );
    },
  };
}

async function main() {
  const port = await freePort();
  const BASE = `http://127.0.0.1:${port}`;
  console.log(`Spawning: node server.js (PORT=${port})`);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: DIR,
    env: { ...process.env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverLog = "";
  child.stdout.on("data", (d) => (serverLog += d));
  child.stderr.on("data", (d) => (serverLog += d));
  const exited = new Promise((r) => child.once("exit", (code, sig) => r({ code, sig })));

  const clients = [];
  try {
    // Wait for the server to accept connections.
    const deadline = Date.now() + 8000;
    for (;;) {
      if (child.exitCode !== null) throw new Error(`server.js exited early (code ${child.exitCode})`);
      try {
        await fetch(`${BASE}/api/rooms`);
        break;
      } catch {
        if (Date.now() > deadline) throw new Error("server.js did not start listening within 8s");
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    ok(`server.js child process listening (pid ${child.pid})`);

    const get = (p) => fetch(BASE + p);
    const post = async (p, body) => {
      const res = await fetch(BASE + p, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return { status: res.status, json: await res.json() };
    };
    const state = async () => (await get(`/api/state?room=${ROOM}`)).json();

    // --- Static files + rooms ---
    for (const [p, type] of [
      ["/", /^text\/html/],
      ["/app.js", /^(text|application)\/javascript/],
      ["/styles.css", /^text\/css/],
    ]) {
      const r = await get(p);
      const body = await r.text();
      assert.equal(r.status, 200, `GET ${p} status`);
      assert.match(r.headers.get("content-type") || "", type, `GET ${p} content-type`);
      assert.ok(body.length > 0, `GET ${p} non-empty`);
      ok(`GET ${p} → 200 ${r.headers.get("content-type")}`);
    }
    const rooms = await (await get("/api/rooms")).json();
    assert.deepEqual(rooms.rooms, ["lobby", "sketch", "night-owl"]);
    ok(`GET /api/rooms → ${JSON.stringify(rooms.rooms)}`);
    assert.equal((await get("/api/state?room=nope")).status, 404);
    ok("GET /api/state?room=nope → 404");
    const leak = await (await get("/../server.js")).text();
    assert.ok(!leak.includes("createServer"), "path traversal leaked server.js");
    ok("GET /../server.js does not leak source");

    // --- Two live SSE clients ---
    const A = openSSE(BASE, "AnonFox");
    clients.push(A);
    await A.ready;
    const initA = await A.next("init");
    assert.equal(initA.room, ROOM);
    assert.equal(initA.nick, "AnonFox");
    assert.ok(Array.isArray(initA.messages) && Array.isArray(initA.strokes) && initA.clientId);
    ok(`UserA AnonFox got init (online=${initA.online})`);

    const B = openSSE(BASE, "AnonOwl");
    clients.push(B);
    await B.ready;
    const initB = await B.next("init");
    assert.equal(initB.nick, "AnonOwl");
    ok(`UserB AnonOwl got init (online=${initB.online})`);
    await A.next("presence", (d) => d.online === 2);
    await B.next("presence", (d) => d.online === 2);
    ok("both clients received presence online=2");

    // --- Chat ---
    const text = `hello from fox ${Date.now()}`;
    const chat = await post("/api/chat", { room: ROOM, nick: "AnonFox", color: "#ff8800", text });
    assert.equal(chat.status, 201);
    assert.equal(chat.json.ok, true);
    const gotChat = await B.next("chat", (m) => m.id === chat.json.message.id);
    assert.equal(gotChat.text, text);
    assert.equal(gotChat.nick, "AnonFox");
    assert.equal(gotChat.color, "#ff8800");
    await A.next("chat", (m) => m.id === chat.json.message.id); // sender also receives
    ok("POST /api/chat → 201; UserB received real-time chat event");
    assert.equal((await post("/api/chat", { room: ROOM, nick: "AnonFox", color: "#ff8800", text: "   " })).status, 400);
    assert.equal((await post("/api/chat", { room: ROOM, nick: "AnonFox", color: "red", text: "x" })).status, 400);
    ok("chat validation: empty text → 400, bad color → 400");

    // --- Draw ---
    const stroke = {
      room: ROOM, nick: "AnonFox", color: "#3366ff", size: 6, tool: "pen",
      points: [{ x: 0.1, y: 0.1 }, { x: 0.5, y: 0.4 }, { x: 0.9, y: 0.8 }],
    };
    const d1 = await post("/api/draw", stroke);
    assert.equal(d1.status, 201);
    const gotStroke = await B.next("stroke", (s) => s.id === d1.json.stroke.id);
    assert.equal(gotStroke.tool, "pen");
    assert.equal(gotStroke.size, 6);
    assert.equal(gotStroke.points.length, 3);
    ok("POST /api/draw → 201; UserB received real-time stroke event");
    for (const bad of [{ tool: "brush" }, { size: 0 }, { points: [] }]) {
      assert.equal((await post("/api/draw", { ...stroke, ...bad })).status, 400, JSON.stringify(bad));
    }
    ok("draw validation: bad tool / size 0 / empty points → 400");

    // --- Undo ---
    const d2 = await post("/api/draw", { ...stroke, tool: "eraser", size: 12 });
    assert.equal(d2.status, 201);
    await B.next("stroke", (s) => s.id === d2.json.stroke.id);
    const undo = await post("/api/undo", { room: ROOM, nick: "AnonFox" });
    assert.equal(undo.status, 200);
    assert.equal(undo.json.strokeId, d2.json.stroke.id, "undo removes newest stroke");
    const gotUndo = await B.next("undo", (u) => u.strokeId === d2.json.stroke.id);
    assert.equal(gotUndo.room, ROOM);
    let s = await state();
    assert.ok(!s.strokes.some((x) => x.id === d2.json.stroke.id), "undone stroke still in state");
    assert.ok(s.strokes.some((x) => x.id === d1.json.stroke.id), "older stroke should remain");
    ok("POST /api/undo → 200; undo event broadcast; /api/state updated");

    // --- Clear ---
    const clear = await post("/api/clear", { room: ROOM, nick: "AnonOwl" });
    assert.equal(clear.status, 200);
    const gotClear = await A.next("clear");
    assert.equal(gotClear.by, "AnonOwl");
    s = await state();
    assert.deepEqual(s.strokes, []);
    assert.ok(s.messages.some((m) => m.id === chat.json.message.id), "clear must keep messages");
    ok("POST /api/clear → 200; clear event broadcast; strokes [] and messages kept");
    assert.equal((await post("/api/undo", { room: ROOM })).status, 404);
    ok("POST /api/undo on empty board → 404");

    // --- Disconnect presence ---
    B.close();
    await A.next("presence", (d) => d.online === 1);
    ok("UserB disconnect → presence online=1");

    console.log(`\n${passed} checks passed.`);
    console.log("ALL_E2E_CHECKS_PASSED");
    process.exitCode = 0;
  } catch (err) {
    console.error(`\nE2E FAILED: ${err.message}`);
    if (serverLog.trim()) console.error(`--- server.js output ---\n${serverLog.trim()}`);
    process.exitCode = 1;
  } finally {
    for (const c of clients) c.close();
    if (child.exitCode === null) {
      child.kill();
      const t = setTimeout(() => child.kill("SIGKILL"), 2000);
      await exited;
      clearTimeout(t);
    }
    console.log(`server.js child process stopped (pid ${child.pid}).`);
  }
}

main();
