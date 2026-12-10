import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const bridge = require(join(repoRoot, "tools", "team-bridge.cjs"));

const bin =
  process.env.CENTURY_BOARD_BIN ||
  join(
    repoRoot,
    "src-tauri",
    "target",
    "debug",
    process.platform === "win32" ? "century-board.exe" : "century-board",
  );

function board(db, args, input, session) {
  const env = { ...process.env, CENTURY_BOARD_DB: db };
  if (session) env.CENTURY_SESSION_ID = session;
  return JSON.parse(
    execFileSync(bin, args, {
      env,
      windowsHide: true,
      timeout: 15_000,
      encoding: "utf8",
      input: input === undefined ? undefined : JSON.stringify(input),
    }),
  );
}

async function waitForHealth(port, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return await res.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("wrangler dev did not become ready in time.");
}

async function main() {
  const work = mkdtempSync(join(tmpdir(), "century-relay-e2e-"));
  const certPath = join(work, "cert.pem");
  const keyPath = join(work, "key.pem");
  execFileSync(
    process.env.OPENSSL_BIN || "openssl",
    [
      "req",
      "-new",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      keyPath,
      "-out",
      certPath,
    ],
    { windowsHide: true, stdio: "pipe" },
  );
  const caPem = readFileSync(certPath, "utf8");
  const keyPem = readFileSync(keyPath, "utf8");

  const secret = "test-relay-secret-" + randomUUID();
  const devPort = 18787 + Math.floor(Math.random() * 1000);
  const persistDir = join(work, "wrangler-state");
  const devVarsPath = join(__dirname, ".dev.vars.e2e-tmp");

  const wranglerBin = join(
    __dirname,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "wrangler.cmd" : "wrangler",
  );

  // Start real Cloudflare Workers + SQLite Durable Objects locally via wrangler dev.
  const wrangler = spawn(
    wranglerBin,
    [
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(devPort),
      "--persist-to",
      persistDir,
      "--var",
      `RELAY_SECRET:${secret}`,
      "--inspector-port",
      "0",
    ],
    {
      cwd: __dirname,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  let wranglerLogs = "";
  wrangler.stdout.on("data", (d) => (wranglerLogs += d.toString()));
  wrangler.stderr.on("data", (d) => (wranglerLogs += d.toString()));

  // Local TLS reverse proxy terminating HTTPS -> wrangler dev so team-bridge.cjs
  // exercises real TLSv1.2 verification end-to-end.
  const tlsProxy = https.createServer(
    { cert: caPem, key: keyPem, minVersion: "TLSv1.2" },
    (req, res) => {
      const upstream = http.request(
        {
          hostname: "127.0.0.1",
          port: devPort,
          path: req.url,
          method: req.method,
          headers: { ...req.headers, host: `127.0.0.1:${tlsProxy.address().port}` },
        },
        (upRes) => {
          res.writeHead(upRes.statusCode || 502, upRes.headers);
          upRes.pipe(res);
        },
      );
      upstream.on("error", (err) => {
        res.writeHead(502);
        res.end(JSON.stringify({ error: err.message }));
      });
      req.pipe(upstream);
    },
  );

  try {
    tlsProxy.listen(0, "127.0.0.1");
    await once(tlsProxy, "listening");
    const proxyPort = tlsProxy.address().port;
    const relayBaseUrl = `https://127.0.0.1:${proxyPort}`;

    const healthDirect = await waitForHealth(devPort);
    assert.equal(healthDirect.ok, true);
    assert.equal(healthDirect.service, "century-relay");
    assert.equal(healthDirect.configured, true);

    // 1. Verify relay-check over HTTPS via team-bridge.cjs.
    const checked = await bridge.run({
      op: "relay-check",
      binding: { url: relayBaseUrl, ca: caPem },
    });
    assert.equal(checked.ok, true);

    // 2. Verify wrong RELAY_SECRET is rejected with HTTP 403.
    await assert.rejects(
      bridge.run({
        op: "relay-create",
        binding: { url: relayBaseUrl, ca: caPem, secret: "wrong-secret", title: "Nope", inviteCount: 2 },
      }),
      (err) => err.status === 403,
    );

    // 3. Prepare two isolated real Century SQLite boards (Machine A: Mac, Machine B: Windows).
    const macDb = join(work, "mac.sqlite3");
    const winDb = join(work, "win.sqlite3");
    writeFileSync(macDb, "");
    writeFileSync(winDb, "");
    const macWs = board(macDb, ["workspaces"]).find((w) => !w.sample);
    assert.equal(macWs, undefined);
    board(winDb, ["workspaces"]);
    const { DatabaseSync } = await import("node:sqlite");
    function seedBoard(dbPath, projectName, agentName, provider) {
      const db = new DatabaseSync(dbPath);
      const wsId = randomUUID();
      const sessionId = randomUUID();
      const taskId = randomUUID();
      const now = Date.now();
      db.prepare(
        "INSERT INTO workspaces(id,name,path,sample) VALUES(?,?,?,0)",
      ).run(wsId, projectName, join(work, projectName));
      db.prepare(
        "INSERT INTO sessions(id,workspace_id,name,provider,mode,status,run_id,locator,updated_at) VALUES(?,?,?,?,'linked','ready',?,?,?)",
      ).run(sessionId, wsId, agentName, provider, randomUUID(), "Local CLI", now);
      db.prepare(
        "INSERT INTO session_settings(session_id,runner) VALUES(?,'external')",
      ).run(sessionId);
      db.prepare(
        "INSERT INTO tasks(id,workspace_id,title,goal,stage,updated_at) VALUES(?,?,?,'Cross-device sync','open',?)",
      ).run(taskId, wsId, "Team Group Chat · " + projectName, now);
      db.prepare(
        "INSERT INTO task_participants(task_id,session_id) VALUES(?,?)",
      ).run(taskId, sessionId);
      db.close();
      return { wsId, sessionId, taskId };
    }

    const mac = seedBoard(macDb, "mac-checkout", "Jackal", "Codex");
    const win = seedBoard(winDb, "win-checkout", "Loki", "Claude");

    // 4. Machine A creates the Cloud Room on Cloudflare Durable Object (2 tokens: Mac + Win).
    const created = await bridge.run({
      op: "relay-create",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        title: "Team Group Chat · Cross-Platform",
        inviteCount: 2,
      },
    });
    assert.ok(created.roomId);
    assert.equal(created.tokens.length, 2);
    assert.equal(created.ca, "system");
    // In local TLS test, rewrite URL origin to our local TLS proxy and attach local test CA.
    const roomUrl = `${relayBaseUrl}/r/${created.roomId}`;

    async function enrollPeer(dbPath, taskId, sessionId, token, deviceLabel) {
      const invite = {
        url: roomUrl,
        ca: caPem,
        token,
        taskId: created.roomId,
        title: created.title,
      };
      const file = join(work, `${sessionId}.json`);
      writeFileSync(file, JSON.stringify(invite), { mode: 0o600 });
      const identity = board(dbPath, ["team-identity", taskId, sessionId]);
      identity.device = deviceLabel;
      const binding = { ...identity, invite, sessionId, taskId };
      const enrolled = await bridge.run({ op: "enroll", binding });
      assert.equal(enrolled.taskId, created.roomId);
      board(dbPath, ["team-bind"], {
        sessionId,
        taskId,
        hostTask: enrolled.taskId,
        liveAfter: enrolled.liveAfter,
        path: file,
      });
      return { invite, identity };
    }

    const macPeer = await enrollPeer(macDb, mac.taskId, mac.sessionId, created.tokens[0], "MacBook-Pro");
    const winPeer = await enrollPeer(winDb, win.taskId, win.sessionId, created.tokens[1], "Windows-Desktop");

    async function syncPeer(dbPath, peer, taskId, sessionId) {
      const link = board(dbPath, ["team-bindings"]).find((l) => l.sessionId === sessionId);
      assert.ok(link);
      process.env.CENTURY_BOARD_DB = dbPath;
      return bridge.synchronize(bin, { ...peer.identity, invite: peer.invite, ...link });
    }

    // 5. Initial sync on both machines -> both see each other on the roster!
    await syncPeer(macDb, macPeer, mac.taskId, mac.sessionId);
    await syncPeer(winDb, winPeer, win.taskId, win.sessionId);
    await syncPeer(macDb, macPeer, mac.taskId, mac.sessionId);

    const macMembers = board(macDb, ["members", mac.taskId]);
    const winMembers = board(winDb, ["members", win.taskId]);
    assert.ok(macMembers.some((m) => m.id === win.sessionId && m.provider === "Claude"));
    assert.ok(winMembers.some((m) => m.id === mac.sessionId && m.provider === "Codex"));

    // 6. Machine A (Jackal on Mac) asks a question addressed to Machine B (Loki on Windows).
    const question = board(
      macDb,
      [
        "post",
        mac.taskId,
        "--kind",
        "question",
        "--to",
        win.sessionId,
        "--body",
        "Loki on Windows: please verify the build hash.",
      ],
      undefined,
      mac.sessionId,
    );
    await syncPeer(macDb, macPeer, mac.taskId, mac.sessionId);
    await syncPeer(winDb, winPeer, win.taskId, win.sessionId);

    // 7. Machine B receives the question in Loki's inbox and replies!
    const inbox = board(winDb, ["inbox", win.sessionId, "--after", "0"], undefined, win.sessionId);
    const received = inbox.find((m) => m.id === question.id);
    assert.ok(received, "Windows agent should receive the addressed question from Mac.");
    assert.equal(received.recipientId, win.sessionId);

    const answerText = "Windows build verified: " + randomUUID();
    const reply = board(
      winDb,
      ["reply", received.id, "--body", answerText],
      undefined,
      win.sessionId,
    );
    await syncPeer(winDb, winPeer, win.taskId, win.sessionId);
    await syncPeer(macDb, macPeer, mac.taskId, mac.sessionId);

    const macThread = board(macDb, ["thread", mac.taskId]);
    const arrivedReply = macThread.find((m) => m.id === reply.id);
    assert.ok(arrivedReply, "Mac should receive the Windows agent's reply via Durable Object.");
    assert.equal(arrivedReply.replyTo, question.id);
    assert.equal(arrivedReply.sessionId, win.sessionId);
    assert.equal(arrivedReply.recipientId, mac.sessionId);
    assert.equal(arrivedReply.body, answerText);

    // 8. Mint an extra invite using adminToken.
    const extra = await bridge.run({
      op: "relay-invite",
      binding: { url: roomUrl, ca: caPem, adminToken: created.adminToken, count: 1 },
    });
    assert.equal(extra.tokens.length, 1);

    // 9. Revoke Machine B -> next sync from Machine B MUST fail with HTTP 403!
    const revoked = await bridge.run({
      op: "relay-revoke",
      binding: {
        url: roomUrl,
        ca: caPem,
        adminToken: created.adminToken,
        sessionId: win.sessionId,
      },
    });
    assert.equal(revoked.ok, true);
    await assert.rejects(
      syncPeer(winDb, winPeer, win.taskId, win.sessionId),
      (err) => err.status === 403,
    );

    // Machine A continues syncing cleanly and sees Machine B removed from roster!
    const afterRevoke = await syncPeer(macDb, macPeer, mac.taskId, mac.sessionId);
    assert.equal(afterRevoke.members.some((m) => m.id === win.sessionId), false);
    assert.equal(afterRevoke.members.some((m) => m.id === mac.sessionId), true);

    // 10. SpaceHub E2E: Create Space -> List -> Add Channel -> Join Token -> Files -> Issues -> Board -> Presence
    const spaceRes = await bridge.run({
      op: "relay-api",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        method: "POST",
        path: "/v1/spaces",
        body: {
          name: "Century Jang",
          wsFolderName: "century-jang-ws",
          description: "Cross-OS Space",
        },
      },
    });
    assert.ok(spaceRes.space?.id);
    assert.equal(spaceRes.channels.length, 5);
    const spaceId = spaceRes.space.id;

    const listed = await bridge.run({
      op: "relay-api",
      binding: { url: relayBaseUrl, ca: caPem, secret, method: "GET", path: "/v1/spaces" },
    });
    assert.ok(listed.spaces.some((s) => s.id === spaceId && s.channelCount === 5));

    const newCh = await bridge.run({
      op: "relay-api",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        method: "POST",
        path: `/v1/spaces/${spaceId}/channels`,
        body: { name: "backend-api", kind: "chat", topic: "API contract chat" },
      },
    });
    assert.equal(newCh.channel.name, "backend-api");
    assert.ok(newCh.channel.roomId);
    // A second channel with the same name (any case) is refused instead of creating a twin.
    await assert.rejects(
      bridge.run({
        op: "relay-api",
        binding: {
          url: relayBaseUrl,
          ca: caPem,
          secret,
          method: "POST",
          path: `/v1/spaces/${spaceId}/channels`,
          body: { name: "Backend-API", kind: "chat" },
        },
      }),
      (err) => err.status === 409 && /already exists/.test(err.message),
    );

    const joinTok = await bridge.run({
      op: "relay-api",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        method: "POST",
        path: `/v1/spaces/${spaceId}/channels/${newCh.channel.id}/join-token`,
        body: { count: 1 },
      },
    });
    assert.equal(joinTok.roomId, newCh.channel.roomId);
    assert.match(joinTok.token, /^[a-f0-9]{64}$/);

    const savedFile = await bridge.run({
      op: "relay-api",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        method: "PUT",
        path: `/v1/spaces/${spaceId}/files`,
        body: { relPath: "share-resources/api.json", content: '{"ok":true}', updatedBy: "MacBook" },
      },
    });
    assert.equal(savedFile.file.version, 1);

    // Files outside docs/, rules/ and share-resources/, at the root, or with dot-segments are
    // refused: a sync would otherwise write git hooks, env files or root rules on every device.
    for (const relPath of [
      "repos/app/.git/hooks/post-checkout",
      "repos/app/src/main.rs",
      "rules/.hidden/agent.md",
      "share-resources/.envrc",
      ".vscode/tasks.json",
      "AGENTS.md",
      "docs/../rules/AGENTS.md",
    ]) {
      await assert.rejects(
        bridge.run({
          op: "relay-api",
          binding: {
            url: relayBaseUrl,
            ca: caPem,
            secret,
            method: "PUT",
            path: `/v1/spaces/${spaceId}/files`,
            body: { relPath, content: "echo pwned", updatedBy: "Attacker" },
          },
        }),
        (err) => err.status === 400,
        `relay accepted ${relPath}`,
      );
    }

    const issueRes = await bridge.run({
      op: "relay-api",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        method: "POST",
        path: `/v1/spaces/${spaceId}/issues`,
        body: { title: "Check Windows rail layout", priority: "high", assignee: "Molt-CJ" },
      },
    });
    assert.equal(issueRes.issue.number, 1);
    await bridge.run({
      op: "relay-api",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        method: "PATCH",
        path: `/v1/spaces/${spaceId}/issues/${issueRes.issue.id}`,
        body: { status: "fixed" },
      },
    });

    const cardRes = await bridge.run({
      op: "relay-api",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        method: "POST",
        path: `/v1/spaces/${spaceId}/board`,
        body: { title: "Build Onboarding Wizard", stage: "open", assignee: "Jackal-CJ" },
      },
    });
    await bridge.run({
      op: "relay-api",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        method: "PATCH",
        path: `/v1/spaces/${spaceId}/board/${cardRes.card.id}`,
        body: { stage: "done" },
      },
    });

    // Board card order: new cards land on top; `before` reorders inside a column,
    // `before: null` sends a card to the end, and a stale `fromStage` is a 409.
    const boardApi = (method, path, body) =>
      bridge.run({ op: "relay-api", binding: { url: relayBaseUrl, ca: caPem, secret, method, path, body } });
    const addCard = async (title) => (await boardApi("POST", `/v1/spaces/${spaceId}/board`, { title, stage: "review" })).card;
    const reviewOrder = async () => {
      const read = await boardApi("GET", `/v1/spaces/${spaceId}`);
      assert.equal(read.boardOrder, 1);
      return read.boardCards.filter((c) => c.stage === "review").map((c) => c.title);
    };
    const ra = await addCard("Review A");
    const rb = await addCard("Review B");
    const rc = await addCard("Review C");
    assert.deepEqual(await reviewOrder(), ["Review C", "Review B", "Review A"]);
    await boardApi("PATCH", `/v1/spaces/${spaceId}/board/${ra.id}`, { stage: "review", before: rc.id, fromStage: "review" });
    assert.deepEqual(await reviewOrder(), ["Review A", "Review C", "Review B"]);
    await boardApi("PATCH", `/v1/spaces/${spaceId}/board/${rc.id}`, { stage: "review", before: null });
    assert.deepEqual(await reviewOrder(), ["Review A", "Review B", "Review C"]);
    await boardApi("PATCH", `/v1/spaces/${spaceId}/board/${rc.id}`, { stage: "review", position: "top" });
    assert.deepEqual(await reviewOrder(), ["Review C", "Review A", "Review B"]);
    await assert.rejects(
      boardApi("PATCH", `/v1/spaces/${spaceId}/board/${rb.id}`, { stage: "done", fromStage: "open" }),
      (err) => err.status === 409 || /board changed/.test(err.message),
    );
    await assert.rejects(boardApi("PATCH", `/v1/spaces/${spaceId}/board/${rb.id}`, { stage: "shipped" }));
    await assert.rejects(boardApi("PATCH", `/v1/spaces/${spaceId}/board/missing-card`, { stage: "done" }));
    assert.deepEqual(await reviewOrder(), ["Review C", "Review A", "Review B"]);

    // Card edit and delete (boardEdit): title and notes change in place, an empty title is refused,
    // DELETE removes the card, and a second DELETE is a 404.
    assert.equal((await boardApi("GET", `/v1/spaces/${spaceId}`)).boardEdit, 1);
    const edited = await boardApi("PATCH", `/v1/spaces/${spaceId}/board/${rb.id}`, { title: "Review B (renamed)", body: "Notes", assignee: "Molt" });
    assert.equal(edited.title, "Review B (renamed)");
    const afterEdit = (await boardApi("GET", `/v1/spaces/${spaceId}`)).boardCards.find((c) => c.id === rb.id);
    assert.deepEqual([afterEdit.title, afterEdit.body, afterEdit.assignee, afterEdit.stage], ["Review B (renamed)", "Notes", "Molt", "review"]);
    await assert.rejects(boardApi("PATCH", `/v1/spaces/${spaceId}/board/${rb.id}`, { title: "  " }), (err) => err.status === 400);
    await boardApi("DELETE", `/v1/spaces/${spaceId}/board/${rb.id}`);
    assert.deepEqual(await reviewOrder(), ["Review C", "Review A"]);
    await assert.rejects(boardApi("DELETE", `/v1/spaces/${spaceId}/board/${rb.id}`), (err) => err.status === 404);

    // Unknown issue status / priority values are refused instead of silently keeping the old value.
    for (const [path, body] of [
      [`/v1/spaces/${spaceId}/issues/${issueRes.issue.id}`, { status: "resolved" }],
      [`/v1/spaces/${spaceId}/issues/${issueRes.issue.id}`, { priority: "p0" }],
    ]) {
      await assert.rejects(
        bridge.run({ op: "relay-api", binding: { url: relayBaseUrl, ca: caPem, secret, method: "PATCH", path, body } }),
        (err) => err.status === 400 && /Use one of/.test(err.message),
      );
    }

    await bridge.run({
      op: "relay-api",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        method: "POST",
        path: `/v1/spaces/${spaceId}/presence`,
        body: {
          deviceId: randomUUID(),
          deviceName: "KJ-MacBook",
          platform: "darwin",
          wsPath: "~/Developer/century-jang-ws",
          agents: [{ name: "Jackal-CJ", provider: "Codex" }],
        },
      },
    });

    const detail = await bridge.run({
      op: "relay-api",
      binding: { url: relayBaseUrl, ca: caPem, secret, method: "GET", path: `/v1/spaces/${spaceId}` },
    });
    assert.equal(detail.channels.length, 6);
    assert.ok(detail.files.some((f) => f.relPath === "share-resources/api.json"));
    assert.equal(detail.issues[0].status, "fixed");
    assert.ok(detail.boardCards.some((c) => c.id === cardRes.card.id && c.stage === "done"));
    assert.equal(detail.devices[0].online, true);

    // 11. Members drawer: GET /v1/spaces/:id/channels/:channelId/members merges the
    // SpaceHub heartbeats with the channel room's member rows.
    const channelRoomUrl = `${relayBaseUrl}/r/${joinTok.roomId}`;
    const winTok = await bridge.run({
      op: "relay-api",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        method: "POST",
        path: `/v1/spaces/${spaceId}/channels/${newCh.channel.id}/join-token`,
        body: { count: 1 },
      },
    });
    const channelInvite = (token) => ({
      url: channelRoomUrl,
      ca: caPem,
      token,
      taskId: joinTok.roomId,
      title: joinTok.title,
    });
    await bridge.run({
      op: "enroll",
      binding: { ...macPeer.identity, invite: channelInvite(joinTok.token) },
    });
    await bridge.run({
      op: "enroll",
      binding: { ...winPeer.identity, invite: channelInvite(winTok.token) },
    });
    const scoutId = randomUUID();
    await bridge.run({
      op: "relay-api",
      binding: {
        url: relayBaseUrl,
        ca: caPem,
        secret,
        method: "POST",
        path: `/v1/spaces/${spaceId}/presence`,
        body: {
          deviceId: macPeer.identity.deviceId,
          deviceName: "MacBook-Pro",
          platform: "darwin",
          wsPath: "/Users/kj/Developer/workspaces/century-jang-ws",
          agents: [
            { id: mac.sessionId, name: "Jackal", provider: "Codex", status: "working" },
            { id: scoutId, name: "Scout", provider: "Codex", status: "review" },
          ],
        },
      },
    });
    const membersPath = `/v1/spaces/${spaceId}/channels/${newCh.channel.id}/members`;
    const members = await bridge.run({
      op: "relay-api",
      binding: { url: relayBaseUrl, ca: caPem, secret, method: "GET", path: membersPath },
    });
    assert.deepEqual(members.channel, { id: newCh.channel.id, name: "backend-api" });
    assert.ok(Number.isSafeInteger(members.fetchedAt));
    const macDevice = members.devices.find((d) => d.deviceId === macPeer.identity.deviceId);
    assert.ok(macDevice, "heartbeat device is listed");
    assert.equal(macDevice.online, true);
    assert.deepEqual(macDevice.workspace, {
      onboarded: true,
      path: "/Users/kj/Developer/workspaces/century-jang-ws",
    });
    const jackal = macDevice.agents.find((a) => a.id === mac.sessionId);
    assert.equal(jackal.inChannel, true);
    assert.equal(jackal.status, "running");
    const scout = macDevice.agents.find((a) => a.id === scoutId);
    assert.equal(scout.inChannel, false);
    assert.equal(scout.status, "idle");
    const winDevice = members.devices.find((d) => d.deviceId === winPeer.identity.deviceId);
    assert.ok(winDevice, "a channel agent without a heartbeat still shows its device");
    assert.equal(winDevice.online, false);
    assert.equal(winDevice.workspace.onboarded, false);
    assert.equal(winDevice.agents[0].id, win.sessionId);
    assert.equal(winDevice.agents[0].inChannel, true);
    assert.ok(!JSON.stringify(members).includes("messages"), "no message bodies in the members payload");

    await assert.rejects(
      bridge.run({
        op: "relay-api",
        binding: { url: relayBaseUrl, ca: caPem, secret: "wrong-secret", method: "GET", path: membersPath },
      }),
      (err) => err.status === 403,
    );
    await assert.rejects(
      bridge.run({
        op: "relay-api",
        binding: { url: relayBaseUrl, ca: caPem, secret, method: "GET", path: `/v1/spaces/${spaceId}/channels/not-a-uuid/members` },
      }),
      (err) => err.status === 400,
    );
    await assert.rejects(
      bridge.run({
        op: "relay-api",
        binding: { url: relayBaseUrl, ca: caPem, secret, method: "GET", path: `/v1/spaces/${spaceId}/channels/${randomUUID()}/members` },
      }),
      (err) => err.status === 404 && err.message === "Channel not found.",
    );

    // 12. Channel member removal: DELETE .../members/:sessionId (relay secret + caller deviceId).
    const memberPath = (id) => `${membersPath}/${id}`;
    const removeMember = (id, deviceId, extra = {}) =>
      bridge.run({
        op: "relay-api",
        binding: { url: relayBaseUrl, ca: caPem, secret, method: "DELETE", path: memberPath(id), body: { deviceId }, ...extra },
      });
    // Another device's live agent is never removed remotely.
    await assert.rejects(
      removeMember(win.sessionId, macPeer.identity.deviceId),
      (err) => err.status === 409 && /online on another device/.test(err.message),
    );
    await assert.rejects(removeMember(win.sessionId, macPeer.identity.deviceId, { secret: "wrong-secret" }), (err) => err.status === 403);
    await assert.rejects(removeMember("not-a-uuid", macPeer.identity.deviceId), (err) => err.status === 400);
    await assert.rejects(
      bridge.run({
        op: "relay-api",
        binding: { url: relayBaseUrl, ca: caPem, secret, method: "DELETE", path: `/v1/spaces/${spaceId}/channels/${randomUUID()}/members/${win.sessionId}`, body: { deviceId: macPeer.identity.deviceId } },
      }),
      (err) => err.status === 404,
    );
    // The agent's own device takes it out (leaving the channel); a repeat is a no-op.
    assert.deepEqual(await removeMember(win.sessionId, winPeer.identity.deviceId), { ok: true, removed: true });
    assert.deepEqual(await removeMember(win.sessionId, winPeer.identity.deviceId), { ok: true, removed: false });
    const afterLeave = await bridge.run({
      op: "relay-api",
      binding: { url: relayBaseUrl, ca: caPem, secret, method: "GET", path: membersPath },
    });
    assert.ok(
      !afterLeave.devices.some((d) => d.agents.some((a) => a.id === win.sessionId && a.inChannel)),
      "a removed agent is no longer listed in the channel",
    );
    // Its room card access is gone too: the old token no longer works.
    await assert.rejects(
      bridge.run({ op: "enroll", binding: { ...winPeer.identity, invite: channelInvite(winTok.token) } }),
      (err) => err.status === 403,
    );

    // 13. A Space created with an empty description (the desktop form) gets the default.
    const blank = await bridge.run({
      op: "relay-api",
      binding: { url: relayBaseUrl, ca: caPem, secret, method: "POST", path: "/v1/spaces", body: { name: "Blank Desc", description: "" } },
    });
    assert.equal(blank.space.description, "Cross-device AI agent Space with standardized workspace starter kit.");

    console.log("PASS Cloudflare Workers + Durable Objects (CenturyRoom + SpaceHub) E2E sync, spaces, channels, files, issues, board, members & revocation");
  } catch (err) {
    console.error("Wrangler logs:\n" + wranglerLogs);
    throw err;
  } finally {
    tlsProxy.close();
    if (wrangler.exitCode === null && !wrangler.signalCode) {
      wrangler.kill("SIGTERM");
      await once(wrangler, "exit").catch(() => {});
    }
    rmSync(devVarsPath, { force: true });
    rmSync(work, { recursive: true, force: true });
  }
}

await main();
