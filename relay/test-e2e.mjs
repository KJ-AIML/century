import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { rm } from "node:fs/promises";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

async function waitForHealth(port, timeoutMs = process.platform === "win32" ? 90_000 : 20_000) {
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
    "wrangler", "bin", "wrangler.js",
  );

  // Start real Cloudflare Workers + SQLite Durable Objects locally via wrangler dev.
  const wrangler = spawn(
    process.execPath,
    [
      wranglerBin,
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

    // 7b. Chat attachments: room files (upload, get, caps, wrong type / magic, dedupe, auth),
    // then a post with an image synced from Mac to Windows, readable on Windows' disk.
    function fileReq(method, path, { base = roomUrl, token, body, headers = {} } = {}) {
      return new Promise((resolveReq, reject) => {
        const req = https.request(`${base}${path}`, {
          method, ca: caPem,
          headers: { ...headers, ...(token ? { authorization: "Bearer " + token } : {}),
            ...(body ? { "content-length": body.length } : {}) },
        }, (res) => {
          const chunks = [];
          res.on("data", (d) => chunks.push(d));
          res.on("end", () => {
            const raw = Buffer.concat(chunks);
            let json = null;
            try { json = JSON.parse(raw.toString("utf8")); } catch {}
            resolveReq({ status: res.statusCode, headers: res.headers, raw, json });
          });
        });
        req.on("error", reject);
        req.end(body);
      });
    }
    const pngBytes = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from("IHDR"),
      Buffer.from([0, 0, 0, 4, 0, 0, 0, 5, 8, 6, 0, 0, 0, 0, 0, 0, 0]), Buffer.from(randomUUID()),
    ]);
    const macToken = macPeer.invite.token;
    const winToken = winPeer.invite.token;
    const up = (token, body, type, name) =>
      fileReq("POST", "/v1/files", { token, body, headers: { "content-type": type, "x-file-name": encodeURIComponent(name) } });
    const health = await (await fetch(`http://127.0.0.1:${devPort}/health`)).json();
    assert.equal(health.files, 1, "/health advertises files");
    const shot = await up(macToken, pngBytes, "image/png", "../../ภาพ shot.png");
    assert.equal(shot.status, 200, shot.raw.toString());
    assert.match(shot.json.id, /^[0-9a-f-]{36}$/);
    assert.equal(shot.json.kind, "image");
    assert.equal(shot.json.name, "ภาพ shot.png", "no path in the name");
    assert.equal(shot.json.mime, "image/png");
    assert.equal(shot.json.size, pngBytes.length);
    assert.match(shot.json.sha256, /^[0-9a-f]{64}$/);
    const dedupe = await up(winToken, pngBytes, "image/png", "copy.png");
    assert.equal(dedupe.json.id, shot.json.id, "the same bytes in a room are one file");
    const got = await fileReq("GET", `/v1/files/${shot.json.id}`, { token: winToken });
    assert.equal(got.status, 200);
    assert.ok(got.raw.equals(pngBytes));
    assert.equal(got.headers["content-type"], "image/png");
    assert.equal(got.headers["cache-control"], "private, max-age=31536000, immutable");
    assert.equal(got.headers["x-content-type-options"], "nosniff");
    const pdf = await up(macToken, Buffer.from("%PDF-1.4\n" + randomUUID()), "application/pdf", "spec.pdf");
    assert.equal(pdf.json.kind, "file");
    const pdfGot = await fileReq("GET", `/v1/files/${pdf.json.id}`, { token: macToken });
    assert.match(pdfGot.headers["content-disposition"], /^attachment;/);
    assert.equal((await up(macToken, Buffer.from("<svg/>"), "image/svg+xml", "x.svg")).status, 415);
    assert.equal((await up(macToken, Buffer.from("<html>"), "text/html", "x.html")).status, 415);
    assert.equal((await up(macToken, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]), "image/png", "x.png")).status, 415, "magic bytes must match");
    assert.equal((await up(macToken, Buffer.from("not a pdf"), "application/pdf", "x.pdf")).status, 415);
    assert.equal((await up(macToken, Buffer.alloc(25 * 1024 * 1024 + 1, 1), "application/octet-stream", "big.bin")).status, 413);
    assert.equal((await up(undefined, pngBytes, "image/png", "x.png")).status, 403);
    assert.equal((await up("a".repeat(64), pngBytes, "image/png", "x.png")).status, 403);
    assert.equal((await fileReq("GET", `/v1/files/${shot.json.id}`, { token: "b".repeat(64) })).status, 403);
    // The room's admin token manages the room. It is no way into the members' file route.
    assert.equal((await up(created.adminToken, pngBytes, "image/png", "x.png")).status, 403);
    assert.equal((await fileReq("GET", `/v1/files/${shot.json.id}`, { token: created.adminToken })).status, 403);
    assert.equal((await fileReq("GET", `/v1/files/${randomUUID()}`, { token: macToken })).status, 404);
    assert.equal((await fileReq("GET", `/v1/files/..%2F..%2Fx`, { token: macToken })).status, 400);

    // An agent on the Mac posts with --file; the Windows board gets the post and reads the file.
    const shotPath = join(work, "shot.png");
    writeFileSync(shotPath, pngBytes);
    const viaBridge = await bridge.run({ op: "file-upload", binding: { invite: macPeer.invite, file: shotPath, mime: "image/png", name: "shot.png" } });
    assert.equal(viaBridge.id, shot.json.id);
    // The CLI reaches the relay through this process's TLS proxy: run it without blocking.
    const boardAsync = async (db, args, session) => {
      const env = { ...process.env, CENTURY_BOARD_DB: db };
      if (session) env.CENTURY_SESSION_ID = session;
      const { stdout } = await promisify(execFile)(bin, args, { env, timeout: 30_000, encoding: "utf8" });
      return JSON.parse(stdout);
    };
    const withImage = await boardAsync(macDb, ["post", mac.taskId, "--body", "Screenshot of the build", "--file", shotPath], mac.sessionId);
    assert.equal(withImage.attachments.length, 1);
    assert.equal(withImage.attachments[0].id, shot.json.id, "the room deduplicated it");
    assert.equal(withImage.attachments[0].w, 4);
    await syncPeer(macDb, macPeer, mac.taskId, mac.sessionId);
    await syncPeer(winDb, winPeer, win.taskId, win.sessionId);
    const winRow = (await boardAsync(winDb, ["thread", win.taskId])).find((m) => m.id === withImage.id);
    assert.ok(winRow, "Windows received the post with the image");
    assert.deepEqual(winRow.attachments.map(({ path, ...a }) => a), withImage.attachments.map(({ path, ...a }) => a));
    const line = winRow.files[0];
    assert.match(line, /^\[image: .+ \(shot\.png, 4x5\)\]$/);
    const localPath = line.slice("[image: ".length, line.lastIndexOf(" ("));
    assert.ok(readFileSync(localPath).equals(pngBytes), "the Windows copy has the same bytes");
    assert.ok(localPath.startsWith(join(work)), "cached next to the Windows board");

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

    assert.equal((await fileReq("GET", `/v1/files/${shot.json.id}`, { token: winToken })).status, 403, "a removed member reads no files");
    assert.equal((await up(winToken, pngBytes, "image/png", "x.png")).status, 403);
    assert.equal((await fileReq("GET", `/v1/files/${shot.json.id}`, { token: macToken })).status, 200, "the others still do");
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
    // Blind user 3 #3: the agent's completion summary rides on the card.
    const finished = await boardApi("PATCH", `/v1/spaces/${spaceId}/board/${cardRes.card.id}`, { result: "  Wrote docs/hello.txt (3 lines).  " });
    assert.equal(finished.result, "Wrote docs/hello.txt (3 lines).");
    const withResult = await boardApi("GET", `/v1/spaces/${spaceId}`);
    assert.equal(withResult.boardResult, 1);
    assert.equal(withResult.boardCards.find((c) => c.id === cardRes.card.id).result, "Wrote docs/hello.txt (3 lines).");
    assert.equal((await boardApi("PATCH", `/v1/spaces/${spaceId}/board/${cardRes.card.id}`, { stage: "done" })).result, "Wrote docs/hello.txt (3 lines).", "a later patch keeps it");
    await assert.rejects(boardApi("PATCH", `/v1/spaces/${spaceId}/board/${cardRes.card.id}`, { result: 3 }), (err) => err.status === 400);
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
    // A claim says who it saw on the card (`fromAssigneeId`): the second of two claims is a 409.
    await boardApi("PATCH", `/v1/spaces/${spaceId}/board/${rb.id}`, { assignee: "Crab", assigneeId: "s-1", fromAssigneeId: "" });
    await assert.rejects(boardApi("PATCH", `/v1/spaces/${spaceId}/board/${rb.id}`, { assignee: "Rex", assigneeId: "s-2", fromAssigneeId: "" }), (err) => err.status === 409);
    await boardApi("PATCH", `/v1/spaces/${spaceId}/board/${rb.id}`, { assignee: "", assigneeId: "", fromAssigneeId: "s-1" });

    // Card activity: notes, evidence and reviews by anyone, moves by the hub itself.
    {
      const card = await addCard("Card with a history"), at = `/v1/spaces/${spaceId}/board/${card.id}`;
      const note = (body) => boardApi("POST", `${at}/activity`, { author: "Crab", authorId: "s-1", device: "Mac", ...body });
      const summary = async () => { const read = await boardApi("GET", `/v1/spaces/${spaceId}`); assert.equal(read.cardActivity, 1); const c = read.boardCards.find((x) => x.id === card.id); return [c.notes, c.review]; };
      assert.deepEqual(await summary(), [0, ""]);
      const rev = async () => (await boardApi("POST", "/v1/spaces/sync", { deviceId: "activity-dev", deviceName: "Mac", platform: "darwin", spaces: [{ id: spaceId }] })).spaces[spaceId].rev;
      const before = await rev();
      const first = await note({ id: "ca-e2e-first-1", kind: "comment", body: "Starting" });
      assert.ok((await rev()) > before, "other devices are told");
      assert.equal((await note({ id: "ca-e2e-first-1", kind: "comment", body: "Starting" })).existing, true, "sent twice, kept once");
      await note({ kind: "source", links: [{ url: "https://github.com/KJ-AIML/century/pull/1", label: "PR #1" }] });
      await note({ kind: "evidence", body: "12 of 12 tests pass" });
      await boardApi("PATCH", at, { stage: "in_progress", assignee: "Crab", by: "KJ", device: "Mac" });
      await boardApi("PATCH", at, { stage: "in_progress", by: "KJ" });
      await note({ kind: "review", verdict: "changes", body: "Fix the label", author: "Beckham" });
      assert.deepEqual(await summary(), [4, "changes"]);
      await note({ kind: "review", verdict: "approved", author: "Beckham" });
      assert.deepEqual(await summary(), [5, "approved"]);
      const { activity, more } = await boardApi("GET", `${at}/activity`);
      assert.deepEqual(activity.map((x) => x.kind), ["comment", "source", "evidence", "move", "assign", "review", "review"], "oldest first; an unchanged card adds no row");
      assert.deepEqual([activity[3].from, activity[3].to, activity[3].author, more], ["review", "in_progress", "KJ", false]);
      assert.equal(activity[1].links[0].label, "PR #1");
      const refused = (p, status) => assert.rejects(p, (err) => err.status === status);
      await refused(note({ kind: "move", body: "x" }), 400);
      await refused(boardApi("POST", `/v1/spaces/${spaceId}/board/missing-card/activity`, { kind: "comment", body: "x", author: "a" }), 404);
      await refused(boardApi("DELETE", `${at}/activity/${activity[3].id}`), 404);
      await boardApi("DELETE", `${at}/activity/${first.item.id}`);
      assert.deepEqual(await summary(), [4, "approved"]);
      // Pictures: kept with the card, shown by the note that names them, gone with the note or the card.
      const picture = (method, path, body, type = "image/png", token = secret) => fileReq(method, path, { base: relayBaseUrl, token, body, headers: body ? { "content-type": type, "x-file-name": encodeURIComponent("../board ก.png") } : {} });
      const png = Buffer.concat([pngBytes, Buffer.alloc(700_000, 7)]), shots = `${at}/pictures`;
      assert.equal((await boardApi("GET", `/v1/spaces/${spaceId}`)).cardPictures, 1);
      const shot = await picture("POST", shots, png);
      assert.deepEqual([shot.status, shot.json.name, shot.json.mime, shot.json.size], [200, "board ก.png", "image/png", png.length]);
      const shown = await note({ id: "ca-e2e-picture", kind: "evidence", pictures: [shot.json.id] });
      assert.deepEqual(shown.item.pictures, [shot.json]);
      assert.equal((await note({ id: "ca-e2e-picture", kind: "evidence", pictures: [shot.json.id] })).existing, true, "sent again after a lost answer");
      await refused(note({ kind: "evidence", pictures: [shot.json.id] }), 409);
      const back = await picture("GET", `${shots}/${shot.json.id}`);
      assert.ok(back.raw.equals(png), "the same bytes, over two chunks");
      assert.deepEqual([back.headers["content-type"], back.headers["x-content-type-options"]], ["image/png", "nosniff"]);
      assert.equal((await picture("POST", shots, Buffer.from("<svg/>"), "image/svg+xml")).status, 415);
      assert.equal((await picture("POST", shots, Buffer.from("<script>"))).status, 415, "bytes that are no PNG");
      assert.equal((await picture("POST", shots, Buffer.concat([pngBytes, Buffer.alloc(10 * 1024 * 1024)]))).status, 413);
      assert.equal((await picture("POST", `/v1/spaces/${spaceId}/board/missing-card/pictures`, pngBytes)).status, 404);
      assert.equal((await picture("GET", `${shots}/${shot.json.id}`, undefined, "", "wrong")).status, 403);
      const other = await addCard("Another card");
      assert.equal((await picture("GET", `/v1/spaces/${spaceId}/board/${other.id}/pictures/${shot.json.id}`)).status, 404, "only through its own card");
      await refused(boardApi("POST", `/v1/spaces/${spaceId}/board/${other.id}/activity`, { kind: "evidence", author: "a", pictures: [shot.json.id] }), 409);
      await boardApi("DELETE", `/v1/spaces/${spaceId}/board/${other.id}`);
      await boardApi("DELETE", `${at}/activity/ca-e2e-picture`);
      assert.equal((await picture("GET", `${shots}/${shot.json.id}`)).status, 404, "removed with its note");
      // One that no note took is gone after a day: not shown, not usable, and cleared by the next heartbeat.
      const old = (await picture("POST", shots, png)).json;
      const stored = (sql) => readdirSync(persistDir, { recursive: true }).filter((f) => f.endsWith(".sqlite")).reduce((n, f) => {
        const db = new DatabaseSync(join(persistDir, f));
        try { return db.prepare("SELECT 1 FROM sqlite_master WHERE name='space_card_pictures'").get() ? n + sql(db) : n; } finally { db.close(); }
      }, 0);
      assert.equal(stored((db) => db.prepare("UPDATE space_card_pictures SET created_at=created_at-86400001 WHERE id=?").run(old.id).changes), 1);
      assert.equal((await picture("GET", `${shots}/${old.id}`)).status, 404);
      await refused(note({ kind: "evidence", pictures: [old.id] }), 409);
      await boardApi("POST", `/v1/spaces/${spaceId}/presence`, { deviceId: "activity-dev", deviceName: "Mac", platform: "darwin", agents: [] });
      await boardApi("POST", `/v1/spaces/${spaceId}/presence`, { deviceId: "activity-dev", left: true });
      assert.equal(stored((db) => db.prepare("SELECT count(*) n FROM space_card_pictures WHERE id=?").get(old.id).n + db.prepare("SELECT count(*) n FROM space_card_picture_chunks WHERE picture_id=?").get(old.id).n), 0);
      const last = (await picture("POST", shots, png)).json;
      // The newest 500 moves are kept, and moves never push a note out or use up its room.
      for (let i = 0; i < 505; i++) await boardApi("PATCH", at, { stage: i % 2 ? "review" : "open", by: "KJ" });
      const full = await boardApi("GET", `${at}/activity`);
      assert.deepEqual([full.activity.length, full.activity.every((x) => x.kind === "move"), full.more], [500, true, true]);
      assert.deepEqual(await summary(), [4, "approved"], "the notes are all still there");
      await boardApi("DELETE", at);
      await refused(boardApi("GET", `${at}/activity`), 404);
      assert.equal((await picture("GET", `${shots}/${last.id}`)).status, 404, "removed with its card");
    }
    assert.deepEqual(await reviewOrder(), ["Review C", "Review A", "Review B"]);

    // Card edit and delete (boardEdit): title and notes change in place, an empty title is refused,
    // DELETE removes the card, and a second DELETE is a 404.
    assert.equal((await boardApi("GET", `/v1/spaces/${spaceId}`)).boardEdit, 1);
    const editedCard = await boardApi("PATCH", `/v1/spaces/${spaceId}/board/${rb.id}`, { title: "Review B (renamed)", body: "Notes", assignee: "Molt" });
    assert.equal(editedCard.title, "Review B (renamed)");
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

    // Issue work links (loki/w2-agent-issues): "Start work" puts an issue on the board as a
    // linked card; the issue records its card, a second start returns the same card, and the
    // issue takes the in_progress status. Same secret check as the neighbouring routes.
    const workIssue = await boardApi("POST", `/v1/spaces/${spaceId}/issues`, { title: "Members drawer polls while hidden", priority: "medium" });
    const started = await boardApi("POST", `/v1/spaces/${spaceId}/board`, {
      title: workIssue.issue.title, body: `From issue #${workIssue.issue.number}`, stage: "in_progress", assignee: "Claude-B", issueId: workIssue.issue.id,
    });
    assert.equal(started.card.issueId, workIssue.issue.id);
    assert.equal(started.existing, undefined);
    const again = await boardApi("POST", `/v1/spaces/${spaceId}/board`, { title: "dupe", issueId: workIssue.issue.id });
    assert.equal(again.existing, true);
    assert.equal(again.card.id, started.card.id, "an issue keeps one card");
    await assert.rejects(boardApi("POST", `/v1/spaces/${spaceId}/board`, { title: "x", issueId: "missing-issue" }), (err) => err.status === 404);
    await assert.rejects(boardApi("POST", `/v1/spaces/${spaceId}/board`, { title: "x", issueId: 7 }), (err) => err.status === 400);
    await boardApi("PATCH", `/v1/spaces/${spaceId}/issues/${workIssue.issue.id}`, { status: "in_progress", assignee: "Claude-B" });
    await boardApi("PATCH", `/v1/spaces/${spaceId}/board/${started.card.id}`, { stage: "done" });
    const linked = await boardApi("GET", `/v1/spaces/${spaceId}`);
    assert.equal(linked.issueWork, 1);
    const linkedIssue = linked.issues.find((i) => i.id === workIssue.issue.id);
    assert.equal(linkedIssue.cardId, started.card.id);
    assert.equal(linkedIssue.status, "in_progress");
    assert.equal(linked.boardCards.find((c) => c.id === started.card.id).issueId, workIssue.issue.id);
    assert.equal(linked.boardCards.find((c) => c.id === started.card.id).stage, "done");
    assert.equal(linked.issues.find((i) => i.id === issueRes.issue.id).cardId, "", "older issues stay unlinked");
    assert.ok(linked.boardCards.filter((c) => c.id !== started.card.id).every((c) => c.issueId === ""));
    await assert.rejects(
      bridge.run({ op: "relay-api", binding: { url: relayBaseUrl, ca: caPem, secret: "wrong-secret", method: "POST", path: `/v1/spaces/${spaceId}/board`, body: { title: "x", issueId: workIssue.issue.id } } }),
      (err) => err.status === 403,
    );

    // Suggested cards bring their own ID: the same card again is the card already made. Other IDs
    // are not taken from the sender.
    const cardId = `cp-${randomUUID()}-0`;
    const suggested = await boardApi("POST", `/v1/spaces/${spaceId}/board`, { id: cardId, title: "Suggested", position: "end" });
    assert.deepEqual([suggested.card.id, suggested.existing], [cardId, undefined]);
    const sentAgain = await boardApi("POST", `/v1/spaces/${spaceId}/board`, { id: cardId, title: "Suggested again" });
    assert.deepEqual([sentAgain.card.id, sentAgain.card.title, sentAgain.existing], [cardId, "Suggested", true]);
    const own = await boardApi("POST", `/v1/spaces/${spaceId}/board`, { id: "my-id", title: "Own id" });
    assert.notEqual(own.card.id, "my-id");
    // The same ID in another Space neither fails there nor shows or changes this Space's card.
    const other = await boardApi("POST", "/v1/spaces", { name: "Same card id", description: "" });
    const twin = await boardApi("POST", `/v1/spaces/${other.space.id}/board`, { id: cardId, title: "Twin" });
    assert.equal(twin.card.title, "Twin");
    assert.notEqual(twin.card.id, cardId);
    assert.equal((await boardApi("GET", `/v1/spaces/${spaceId}`)).boardCards.find((c) => c.id === cardId).title, "Suggested");
    await boardApi("DELETE", `/v1/spaces/${other.space.id}`, { confirm: "Same card id" });
    for (const id of [cardId, own.card.id]) await boardApi("DELETE", `/v1/spaces/${spaceId}/board/${id}`);

    // Deleting an issue's work card puts the issue back to "not started": no card link, and
    // in_progress returns to open. Starting work again makes a new card.
    const removed = await boardApi("DELETE", `/v1/spaces/${spaceId}/board/${started.card.id}`);
    assert.deepEqual(removed.unlinkedIssues, [{ id: workIssue.issue.id, number: workIssue.issue.number }]);
    const unlinked = (await boardApi("GET", `/v1/spaces/${spaceId}`)).issues.find((i) => i.id === workIssue.issue.id);
    assert.deepEqual([unlinked.cardId, unlinked.status], ["", "open"]);
    const restarted = await boardApi("POST", `/v1/spaces/${spaceId}/board`, { title: "again", stage: "in_progress", issueId: workIssue.issue.id });
    assert.notEqual(restarted.existing, true);
    assert.notEqual(restarted.card.id, started.card.id);

    // W3 assignee ids: who an assignee is beside the name (agent session or device id). A name
    // change without an id drops the old id; a bad id is a 400; old rows read as "".
    const agentId = randomUUID();
    const owned = await boardApi("POST", `/v1/spaces/${spaceId}/issues`, { title: "Mine by id", assignee: "Claude-B", assigneeId: agentId });
    assert.equal(owned.issue.assigneeId, agentId);
    let detailNow = await boardApi("GET", `/v1/spaces/${spaceId}`);
    assert.equal(detailNow.assigneeIds, 1);
    assert.equal(detailNow.issues.find((i) => i.id === owned.issue.id).assigneeId, agentId);
    assert.equal(detailNow.issues.find((i) => i.id === issueRes.issue.id).assigneeId, "", "older issues have no id");
    await boardApi("PATCH", `/v1/spaces/${spaceId}/issues/${owned.issue.id}`, { status: "in_progress" });
    detailNow = await boardApi("GET", `/v1/spaces/${spaceId}`);
    assert.equal(detailNow.issues.find((i) => i.id === owned.issue.id).assigneeId, agentId, "kept on an unrelated change");
    const reassigned = await boardApi("PATCH", `/v1/spaces/${spaceId}/issues/${owned.issue.id}`, { assignee: "KJ" });
    assert.equal(reassigned.assigneeId, "", "a new name without an id");
    await assert.rejects(boardApi("PATCH", `/v1/spaces/${spaceId}/issues/${owned.issue.id}`, { assignee: "KJ", assigneeId: "../x" }), (err) => err.status === 400);
    const idCard = await boardApi("POST", `/v1/spaces/${spaceId}/board`, { title: "Card by id", assignee: "Claude-B", assigneeId: agentId });
    assert.equal(idCard.card.assigneeId, agentId);
    const movedCard = await boardApi("PATCH", `/v1/spaces/${spaceId}/board/${idCard.card.id}`, { stage: "review" });
    assert.equal(movedCard.assigneeId, agentId);
    detailNow = await boardApi("GET", `/v1/spaces/${spaceId}`);
    assert.equal(detailNow.boardCards.find((c) => c.id === idCard.card.id).assigneeId, agentId);
    await boardApi("DELETE", `/v1/spaces/${spaceId}/board/${idCard.card.id}`);

    // W3 Space setting: an open issue whose linked card reaches Done (default: ask the owner).
    assert.equal(detailNow.spaceSettings, 1);
    assert.deepEqual(detailNow.space.settings, { doneIssue: "ask" });
    const set = await boardApi("PATCH", `/v1/spaces/${spaceId}`, { settings: { doneIssue: "close" } });
    assert.deepEqual(set.settings, { doneIssue: "close" });
    assert.deepEqual((await boardApi("GET", `/v1/spaces/${spaceId}`)).space.settings, { doneIssue: "close" });
    await assert.rejects(boardApi("PATCH", `/v1/spaces/${spaceId}`, { settings: { doneIssue: "delete" } }), (err) => err.status === 400);
    await assert.rejects(boardApi("PATCH", `/v1/spaces/${spaceId}`, {}), (err) => err.status === 400);
    await assert.rejects(boardApi("PATCH", `/v1/spaces/${randomUUID()}`, { settings: { doneIssue: "ask" } }), (err) => err.status === 404);
    await boardApi("PATCH", `/v1/spaces/${spaceId}`, { settings: { doneIssue: "ask" } });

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
    assert.equal(detail.issues.find((i) => i.id === issueRes.issue.id).status, "fixed");
    assert.ok(detail.boardCards.some((c) => c.id === cardRes.card.id && c.stage === "done"));
    assert.equal(detail.devices[0].online, true);

    // Blind user 3 #1: a device that quits says so (offline at once, still listed), a device
    // that leaves the Space is dropped (no "2 online" left behind).
    const presence = (body) => bridge.run({
      op: "relay-api",
      binding: { url: relayBaseUrl, ca: caPem, secret, method: "POST", path: `/v1/spaces/${spaceId}/presence`, body },
    });
    const quitter = randomUUID();
    const quitBeat = { deviceId: quitter, deviceName: "PC", platform: "win32", wsPath: "C:\\ws", agents: [{ name: "WinCodex", provider: "Codex" }] };
    await presence(quitBeat);
    const devicesNow = async () => (await bridge.run({
      op: "relay-api", binding: { url: relayBaseUrl, ca: caPem, secret, method: "GET", path: `/v1/spaces/${spaceId}` },
    })).devices;
    assert.equal((await devicesNow()).find((d) => d.deviceId === quitter).online, true);
    await presence({ ...quitBeat, offline: true });
    const quit = (await devicesNow()).find((d) => d.deviceId === quitter);
    assert.equal(quit.online, false, "a quitting device is offline at once");
    assert.equal(quit.agents.length, 1, "and keeps its agents listed");
    await presence(quitBeat);
    await presence({ deviceId: quitter, deviceName: "PC", platform: "win32", wsPath: "", agents: [], left: true });
    assert.ok(!(await devicesNow()).some((d) => d.deviceId === quitter), "a device that left is not listed");
    const spaceRow = (await bridge.run({
      op: "relay-api", binding: { url: relayBaseUrl, ca: caPem, secret, method: "GET", path: "/v1/spaces" },
    })).spaces.find((s) => s.id === spaceId);
    assert.equal(spaceRow.onlineDevices, 1, "only the device still here counts online");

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

    // 14. W2 channel management: rename / topic / archive / order / delete, and the message
    // edit / delete / pin overlay with device ownership.
    const api = (method, path, body, key = secret) =>
      bridge.run({ op: "relay-api", binding: { url: relayBaseUrl, ca: caPem, secret: key, method, path, body } });
    const chPath = (id) => `/v1/spaces/${spaceId}/channels/${id}`;
    const readSpace = () => api("GET", `/v1/spaces/${spaceId}`);
    const backendId = newCh.channel.id;
    assert.equal((await readSpace()).channelManage, 1, "detail advertises channel management");

    const renamed = await api("PATCH", chPath(backendId), { name: "Backend Platform", topic: "Contracts\nand SDKs" });
    assert.equal(renamed.channel.name, "backend-platform");
    assert.equal(renamed.channel.topic, "Contracts and SDKs");
    const thai = await api("PATCH", chPath(backendId), { name: "ทีม แบ็กเอนด์" });
    assert.equal(thai.channel.name, "ทีม-แบ็กเอนด์", "Thai channel names are kept");
    await api("PATCH", chPath(backendId), { name: "backend-platform" });
    await assert.rejects(api("PATCH", chPath(backendId), { name: "General" }), (err) => err.status === 409 && /already exists/.test(err.message));
    await assert.rejects(api("PATCH", chPath(backendId), { name: "!!!" }), (err) => err.status === 400 && /letters or digits/.test(err.message));
    await assert.rejects(api("PATCH", chPath(backendId), { topic: "x".repeat(241) }), (err) => err.status === 400);
    await assert.rejects(api("PATCH", chPath(backendId), {}), (err) => err.status === 400);
    await assert.rejects(api("PATCH", chPath(randomUUID()), { name: "ghost" }), (err) => err.status === 404 && err.message === "Channel not found.");
    await assert.rejects(api("PATCH", chPath(backendId), { name: "nope" }, "wrong-secret"), (err) => err.status === 403);
    // The room carries the new name for later invitations.
    const retitled = await api("POST", `${chPath(backendId)}/join-token`, { count: 1 });
    assert.match(retitled.title, /#backend-platform$/);

    // Turn-taking: who answers an unaddressed post, the same on every device.
    assert.equal((await readSpace()).channelTurns, 1, "detail advertises channel turns");
    assert.equal((await readSpace()).channels.find((c) => c.id === backendId).turns, null, "no setting yet: each device's default");
    const turned = await api("PATCH", chPath(backendId), { turns: { mode: "pipeline", pipeline: ["a1", "b2", "a1"], hops: 4 } });
    assert.deepEqual(turned.channel.turns, { mode: "pipeline", pipeline: ["a1", "b2"], hops: 4 });
    assert.deepEqual((await readSpace()).channels.find((c) => c.id === backendId).turns, { mode: "pipeline", pipeline: ["a1", "b2"], hops: 4 });
    await assert.rejects(api("PATCH", chPath(backendId), { turns: { mode: "chaos" } }), (err) => err.status === 400);
    await assert.rejects(api("PATCH", chPath(backendId), { turns: { mode: "pipeline", pipeline: [] } }), (err) => err.status === 400);
    await api("PATCH", chPath(backendId), { turns: null });
    assert.equal((await readSpace()).channels.find((c) => c.id === backendId).turns, null);

    // Archive hides the channel from the active count; unarchive brings it back.
    await api("PATCH", chPath(backendId), { archived: true });
    let space = await readSpace();
    assert.equal(space.channels.find((c) => c.id === backendId).archived, true);
    assert.ok((await api("GET", "/v1/spaces")).spaces.some((x) => x.id === spaceId && x.channelCount === 5));
    await api("PATCH", chPath(backendId), { archived: false });
    space = await readSpace();
    assert.equal(space.channels.find((c) => c.id === backendId).archived, false);

    // Order: the named ids first, the rest as they were; a stale list is a 409.
    await api("POST", `/v1/spaces/${spaceId}/channels/order`, { ids: [backendId] });
    space = await readSpace();
    assert.equal(space.channels[0].id, backendId);
    await assert.rejects(api("POST", `/v1/spaces/${spaceId}/channels/order`, { ids: [randomUUID()] }), (err) => err.status === 409);

    // Messages: Mac posts in the channel room; only Mac's device may edit or delete it.
    const postId = randomUUID();
    await bridge.exchange(channelInvite(joinTok.token), {
      op: "sync", deviceId: macPeer.identity.deviceId, device: "MacBook-Pro", localSessionId: mac.sessionId,
      name: "Jackal", provider: "Codex", after: 0, posts: [{ id: postId, kind: "note", body: "Deploy at 5pm" }],
    });
    const syncComment = (post) => bridge.exchange(channelInvite(joinTok.token), {
      op: "sync", deviceId: macPeer.identity.deviceId, device: "MacBook-Pro", localSessionId: mac.sessionId,
      name: "Jackal", provider: "Codex", after: 0, posts: Array.isArray(post) ? post : [post],
    });
    const comment = { id: randomUUID(), kind: "note", body: "Just a comment", quoteOf: postId };
    const comments = await syncComment(comment);
    assert.equal(comments.quoteOf, 1);
    assert.equal(comments.messages.find(m => m.id === comment.id).quoteOf, postId);
    assert.equal((await syncComment(comment)).messages.filter(m => m.id === comment.id).length, 1);
    await assert.rejects(syncComment({ ...comment, quoteOf: randomUUID() }), /Conflicting/);
    await assert.rejects(syncComment({ ...comment, id: randomUUID(), quoteOf: randomUUID() }), /unavailable/);
    await assert.rejects(syncComment({ ...comment, id: randomUUID(), replyTo: postId }), /Invalid quoted/);
    // The owner answers an agent of the Mac on the phone, then comments on that answer on a PC that has neither.
    const answered = randomUUID(), pcAgent = randomUUID(), pcId = randomUUID();
    await api("POST", `${chPath(backendId)}/posts`, { id: answered, body: "The second one", kind: "note", deviceId: randomUUID(), device: "Phone", recipientId: mac.sessionId });
    const pcTok = await api("POST", `${chPath(backendId)}/join-token`, { count: 1 });
    const fromPc = (more) => bridge.exchange(channelInvite(pcTok.token), { deviceId: pcId, device: "PC", localSessionId: pcAgent, name: "Loki", provider: "Codex", ...more });
    await fromPc({ op: "enroll" });
    const remark = { id: randomUUID(), kind: "note", body: "Good", quoteOf: answered, recipientId: mac.sessionId, sessionId: null };
    assert.equal((await fromPc({ op: "sync", after: 0, posts: [remark] })).messages.find((m) => m.id === remark.id).quoteOf, answered);
    await assert.rejects(fromPc({ op: "sync", after: 0, posts: [{ ...remark, id: randomUUID(), sessionId: pcAgent }] }), /audience/);
    await assert.rejects(fromPc({ op: "sync", after: 0, posts: [{ ...remark, id: randomUUID(), recipientId: pcAgent }] }), /audience/);
    const anchor = { version: 1, kind: "diff", path: "ui/views.js", side: "old", startLine: 737, endLine: 739,
      commit: "a".repeat(40), contentHash: "b".repeat(64) };
    const marked = { ...comment, id: randomUUID(), anchor };
    const echoed = await syncComment(marked);
    assert.equal(echoed.anchorVersion, 1);
    assert.deepEqual(echoed.messages.find(m => m.id === marked.id).anchor, anchor);
    await assert.rejects(syncComment({ ...marked, anchor: { ...anchor, side: "new" } }), /Conflicting/);
    for (const change of [{ path: "../private" }, { endLine: 9000000 }, { startLine: 0 }, { side: "both" }]) {
      await assert.rejects(syncComment({ ...marked, id: randomUUID(), anchor: { ...anchor, ...change } }), /Invalid comment anchor/);
    }
    await assert.rejects(syncComment({ ...marked, id: randomUUID(), quoteOf: null }), /Invalid comment anchor/);
    // The relay accepts excerpt+comment only as one transaction. Pagination can
    // still separate them, so the empty note carries its own marker.
    const uploadExcerpt = async (text, id = randomUUID(), mime = "text/plain") => {
      const res = await fileReq("POST","/v1/files",{base:channelRoomUrl,token:joinTok.token,
        body:Buffer.from(text),headers:{"content-type":mime,"x-century-excerpt":id,"x-file-name":"lines.txt"}});
      assert.equal(res.status,200,res.raw.toString());
      return {file:res.json.id,id};
    };
    const pair = ({file,id}) => {
      const part = { id, body:"", kind:"note", quotePart:true, attachments:[{id:file}] };
      return [part,{...marked,id:randomUUID(),quoteOf:part.id}];
    };
    const content = "737  const x = 1;\n";
    const staged = await uploadExcerpt(content);
    const excerptFile = staged.file;
    const together = pair(staged);
    assert.deepEqual(await uploadExcerpt(content,staged.id), staged);
    // Age only this test receipt in Wrangler's temporary local room database.
    let aged = 0;
    for (const f of readdirSync(persistDir,{recursive:true}).filter(f=>f.endsWith(".sqlite"))) {
      const db = new DatabaseSync(join(persistDir,f));
      try {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='excerpt_files'").get())
          aged += db.prepare("UPDATE excerpt_files SET staged_at=staged_at-3600000 WHERE id=?").run(excerptFile).changes;
      } finally { db.close(); }
    }
    assert.equal(aged,1);
    await assert.rejects(syncComment(together[0]),/Missing excerpt comment/);
    await assert.rejects(syncComment([together[0],{...together[1],anchor:{...anchor,path:"../bad"}}]),/Invalid comment anchor/);
    const receivedPair = await syncComment(together);
    const sentPart = receivedPair.messages.find(m=>m.id===together[0].id);
    assert.equal(sentPart.quotePart,true);
    assert.match(sentPart.attachmentHashes[excerptFile],/^[a-f0-9]{64}$/);
    assert.equal(receivedPair.messages.find(m=>m.id===together[1].id).seq,sentPart.seq+1);
    assert.deepEqual((await syncComment(together)).acked,together.map(m=>m.id));
    await assert.rejects(syncComment(pair({file:excerptFile,id:randomUUID()})),/fresh, unposted/);
    const repeatPath = join(work,"repeat-lines.txt");
    writeFileSync(repeatPath,content);
    const repeatId = randomUUID();
    const repeated = await bridge.run({op:"file-upload",binding:{invite:channelInvite(joinTok.token),
      file:repeatPath,mime:"text/plain",name:"lines.txt",excerptPost:repeatId}});
    const duplicate = {id:repeatId,file:repeated.id};
    assert.notEqual(duplicate.file,excerptFile);
    const secondPair = pair(duplicate);
    assert.deepEqual((await syncComment(secondPair)).acked,secondPair.map(m=>m.id));
    const download = await fileReq("GET","/v1/files/"+duplicate.file,{base:channelRoomUrl,token:joinTok.token});
    assert.equal(download.raw.toString(),content);
    await assert.rejects(syncComment(pair(await uploadExcerpt("x\n".repeat(101)))),/Invalid text excerpt/);
    await assert.rejects(syncComment(pair(await uploadExcerpt("x".repeat(131073)))),/fresh, unposted/);
    // File space: list, delete for everyone, and what the devices of the room then see.
    {
      const filesPath = `${chPath(backendId)}/files`;
      assert.equal((await api("GET", `/v1/spaces/${spaceId}`)).channelFiles, 1, "the Space advertises file space");
      const send = async (body, type, name) => {
        const res = await fileReq("POST", "/v1/files", { base: channelRoomUrl, token: joinTok.token, body,
          headers: { "content-type": type, "x-file-name": encodeURIComponent(name) } });
        assert.equal(res.status, 200, res.raw.toString());
        return res.json;
      };
      const syncFiles = (filesAfter, posts = []) => bridge.exchange(channelInvite(joinTok.token), {
        op: "sync", deviceId: macPeer.identity.deviceId, device: "MacBook-Pro", localSessionId: mac.sessionId,
        name: "Jackal", provider: "Codex", after: 0, posts, filesAfter,
      });
      const before = await api("GET", `${filesPath}?summary=1`);
      assert.deepEqual(Object.keys(before).sort(), ["cap", "count", "used"], "a summary has no file list");
      assert.equal(before.cap, 200 * 1024 * 1024);
      const bigBytes = Buffer.concat([Buffer.from(randomUUID()), Buffer.alloc(1200 * 1024, 7)]);
      const big = await send(bigBytes, "application/octet-stream", "รายงาน.bin");
      const late = await send(Buffer.from("late " + randomUUID()), "text/plain", "late.txt");
      const kept = await send(Buffer.from("kept " + randomUUID()), "text/plain", "kept.txt");
      const withFile = { id: randomUUID(), body: "Report", kind: "note", attachments: [{ id: big.id }] };
      await syncFiles(undefined, [withFile]);
      const listed = await api("GET", filesPath);
      assert.equal(listed.count, before.count + 3);
      assert.equal(listed.used, before.used + big.size + late.size + kept.size);
      assert.equal(listed.used, listed.files.reduce((sum, f) => sum + f.size, 0), "the list adds up to the space in use");
      assert.deepEqual(listed.files.map((f) => f.size), listed.files.map((f) => f.size).sort((a, b) => b - a), "largest first");
      const row = listed.files.find((f) => f.id === big.id);
      assert.equal(row.name, "รายงาน.bin");
      assert.equal(row.messageId, withFile.id);
      assert.ok(row.author);
      assert.equal(listed.files.find((f) => f.id === kept.id).messageId, null, "not posted yet");

      await assert.rejects(api("DELETE", filesPath, { ids: [] }), (err) => err.status === 400);
      await assert.rejects(api("DELETE", filesPath, { ids: ["../x"] }), (err) => err.status === 400);
      await assert.rejects(api("GET", `${chPath(randomUUID())}/files`), (err) => err.status === 404);
      assert.equal((await api("GET", filesPath)).count, listed.count, "a refused call deletes nothing");
      // A device invited to this Space sees how full the channel is but may not delete.
      const invited = await api("POST", `/v1/spaces/${spaceId}/device-invites`, { inviter: "KJ", label: "Laptop" });
      const guest = (path, method, token, body) => bridge.run({ op: "relay-api", binding: { url: relayBaseUrl, ca: caPem, secret: token, method, path, body } });
      const { key } = await guest(`/v1/spaces/${spaceId}/device-invites/redeem`, "POST", invited.token, { device: "Laptop" });
      assert.equal((await guest(`${filesPath}?summary=1`, "GET", key)).count, listed.count);
      await assert.rejects(guest(filesPath, "DELETE", key, { ids: [big.id] }), (err) => err.status === 403 && /Full access/.test(err.message));
      assert.equal((await api("GET", filesPath)).count, listed.count);
      // What an invited device does to a card is logged under its own name, whatever it says.
      const theirs = await api("POST", `/v1/spaces/${spaceId}/board`, { title: "Moved by a guest" });
      const theirCard = `/v1/spaces/${spaceId}/board/${theirs.card?.id || theirs.id}`;
      await guest(theirCard, "PATCH", key, { stage: "review", by: "KJ", device: "Boss's Mac" });
      const byGuest = (await api("GET", `${theirCard}/activity`)).activity.at(-1);
      assert.deepEqual([byGuest.kind, byGuest.to, byGuest.device], ["move", "review", "Laptop"]);
      await api("DELETE", theirCard);

      const gone = await api("DELETE", filesPath, { ids: [big.id, late.id, randomUUID()], by: "KJ" });
      assert.equal(gone.removed, 2);
      assert.equal(gone.freed, big.size + late.size);
      assert.equal(gone.used, listed.used - gone.freed);
      assert.equal(gone.count, listed.count - 2);
      assert.equal((await api("DELETE", filesPath, { ids: [big.id], by: "KJ" })).removed, 0, "a second delete is not an error");

      const read = await fileReq("GET", `/v1/files/${big.id}`, { base: channelRoomUrl, token: joinTok.token });
      assert.equal(read.status, 410);
      assert.match(read.json.error, /deleted to free space/);
      assert.equal((await fileReq("GET", `/v1/files/${kept.id}`, { base: channelRoomUrl, token: joinTok.token })).status, 200);

      // Devices learn it from the cursor; an older desktop (no cursor) gets the page it knows.
      const told = await syncFiles(0);
      assert.deepEqual(told.deletedFiles.map(({ id, by }) => [id, by]), [[big.id, "KJ"], [late.id, "KJ"]]);
      assert.ok(told.deletedFiles.every((f) => f.at > 0));
      assert.deepEqual((await syncFiles(told.deletedFiles.at(-1).seq)).deletedFiles, []);
      assert.equal((await syncFiles(undefined)).deletedFiles, undefined);
      const post = told.messages.find((m) => m.id === withFile.id) ?? null;
      if (post) assert.equal(post.attachments[0].name, "รายงาน.bin", "the post keeps the file's name");
      // A device that was offline still sends the post it wrote before the file went away.
      const latePost = { id: randomUUID(), body: "Written offline", kind: "note", attachments: [{ id: late.id }] };
      assert.deepEqual((await syncFiles(undefined, [latePost])).acked, [latePost.id]);
      // The same bytes again are a new file.
      const again = await send(bigBytes, "application/octet-stream", "again.bin");
      assert.notEqual(again.id, big.id);
      assert.equal((await fileReq("GET", `/v1/files/${again.id}`, { base: channelRoomUrl, token: joinTok.token })).raw.length, bigBytes.length);

      // An excerpt shares its stored file; one uploaded before the delete may still be posted.
      const excerptText = "excerpt " + randomUUID();
      const waiting = await uploadExcerpt(excerptText);
      const stored = (await api("GET", filesPath)).files.find((f) => f.name === "lines.txt" && f.size === excerptText.length);
      assert.ok(stored);
      const cut = await api("DELETE", filesPath, { ids: [stored.id], by: "" });
      assert.deepEqual(new Set(cut.deleted.map((f) => f.id)), new Set([stored.id, waiting.file]));
      const waitingPair = pair(waiting);
      assert.deepEqual((await syncComment(waitingPair)).acked, waitingPair.map((m) => m.id));
      console.log("Channel file space passed");
    }
    const msgPath = `${chPath(backendId)}/messages/${postId}`;
    await assert.rejects(
      api("PATCH", msgPath, { deviceId: winPeer.identity.deviceId, body: "hijack" }),
      (err) => err.status === 403 && /this device/.test(err.message),
    );
    await assert.rejects(api("PATCH", msgPath, { body: "no device" }), (err) => err.status === 403);
    await assert.rejects(api("PATCH", `${chPath(backendId)}/messages/${randomUUID()}`, { deviceId: macPeer.identity.deviceId, body: "x" }), (err) => err.status === 404);
    await assert.rejects(api("PATCH", msgPath, { deviceId: macPeer.identity.deviceId, body: "   " }), (err) => err.status === 400);
    const edited = await api("PATCH", msgPath, { deviceId: macPeer.identity.deviceId, body: "Deploy at 6pm" });
    assert.equal(edited.meta.body, "Deploy at 6pm");
    assert.ok(edited.meta.editedAt > 0);
    // Anyone in the Space may pin; the excerpt follows the edited text.
    const pinned = await api("POST", `${msgPath}/pin`, { pinned: true, by: "Loki" });
    assert.equal(pinned.meta.pinExcerpt, "Deploy at 6pm");
    assert.equal(pinned.meta.pinAuthor, "You · MacBook-Pro");
    let meta = await api("GET", `${chPath(backendId)}/messages`);
    assert.deepEqual(meta.meta.map((m) => [m.messageId, m.body, Boolean(m.pinnedAt)]), [[postId, "Deploy at 6pm", true]]);
    const since = meta.rev;
    assert.deepEqual((await api("GET", `${chPath(backendId)}/messages?after=${since}`)).meta, [], "nothing new after the cursor");
    // Delete: a tombstone without text or pin; a deleted message cannot be edited again.
    const deleted = await api("DELETE", msgPath, { deviceId: macPeer.identity.deviceId });
    assert.ok(deleted.meta.deletedAt > 0);
    assert.equal(deleted.meta.body, null);
    assert.equal(deleted.meta.pinnedAt, null);
    meta = await api("GET", `${chPath(backendId)}/messages?after=${since}`);
    assert.equal(meta.meta.length, 1);
    await assert.rejects(api("PATCH", msgPath, { deviceId: macPeer.identity.deviceId, body: "back" }), (err) => err.status === 409);
    // The room keeps the original post, so a later sync never sees a conflicting message.
    const page = await bridge.exchange(channelInvite(joinTok.token), {
      op: "sync", deviceId: macPeer.identity.deviceId, device: "MacBook-Pro", localSessionId: mac.sessionId,
      name: "Jackal", provider: "Codex", after: 0, posts: [],
    });
    assert.equal(page.messages.find((m) => m.id === postId).body, "Deploy at 5pm");

    // W3 perf: POST /v1/spaces/sync answers "what changed" for every Space in one call.
    assert.equal(healthDirect.changes, 1, "health advertises the sync route");
    const perfDevice = randomUUID();
    const beat = (status) => ({ wsPath: "/tmp/perf-ws", agents: [{ id: "perf-agent", name: "Perf", provider: "Codex", status }] });
    const syncCall = (spaces) => api("POST", "/v1/spaces/sync", { deviceId: perfDevice, deviceName: "Perf Mac", platform: "darwin", spaces });
    const s1 = await syncCall([{ id: spaceId, presence: "", heartbeat: beat("working") }]);
    const e1 = s1.spaces[spaceId];
    assert.equal(s1.v, 1);
    assert.ok(e1.rev > 0, "the Space has a revision");
    assert.ok(e1.metaRev > 0, "edits and pins move the meta revision");
    const me = e1.devices.find((d) => d.deviceId === perfDevice);
    assert.ok(me?.online, "the sync call is the heartbeat");
    assert.deepEqual(me.agents, [{ id: "perf-agent", status: "working" }]);
    const backendRoom = (await readSpace()).channels.find((c) => c.id === backendId).roomId;
    assert.ok(Array.isArray(e1.rooms[backendRoom]), "chat rooms are linked on first sync");
    const [seq1, rev1] = e1.rooms[backendRoom];
    assert.ok(seq1 >= 1 && rev1 >= 0);
    // Nothing changed: same revision, no device list.
    const s2 = await syncCall([{ id: spaceId, presence: e1.presence, heartbeat: beat("working") }]);
    assert.equal(s2.spaces[spaceId].rev, e1.rev);
    assert.equal(s2.spaces[spaceId].presence, e1.presence);
    assert.equal(s2.spaces[spaceId].devices, undefined, "an unchanged presence is not resent");
    assert.deepEqual(s2.spaces[spaceId].rooms[backendRoom], [seq1, rev1]);
    // A board card moves the Space revision; an agent status moves the presence.
    await api("POST", `/v1/spaces/${spaceId}/board`, { title: "Sync me", stage: "open" });
    const s3 = await syncCall([{ id: spaceId, presence: e1.presence, heartbeat: beat("waiting") }]);
    assert.ok(s3.spaces[spaceId].rev > e1.rev);
    assert.notEqual(s3.spaces[spaceId].presence, e1.presence);
    assert.equal(s3.spaces[spaceId].devices.find((d) => d.deviceId === perfDevice).agents[0].status, "waiting");
    // A save made on top of an older version is refused, so nobody's change is lost.
    {
      const put = (content, baseVersion) => api("PUT", `/v1/spaces/${spaceId}/files`, { relPath: "docs/versions.md", updatedBy: "Mac", content, baseVersion });
      assert.equal((await put("one", 0)).file.version, 1);
      assert.equal((await put("two", 1)).file.version, 2);
      await assert.rejects(put("three", 1), /changed in the Space since you opened it/);
      await assert.rejects(put("three", 0), /changed in the Space since you opened it/);
      assert.equal((await put("three", undefined)).file.version, 3, "an older app still saves");
      // Every replaced copy can be read again; the same text twice is not a new one.
      const past = (query = "", path = "docs/versions.md") => api("GET", `/v1/spaces/${spaceId}/files/history?path=${encodeURIComponent(path)}${query}`);
      await put("three", 3);
      assert.deepEqual((await past()).versions.map((v) => [v.version, v.updatedBy]), [[2, "Mac"], [1, "Mac"]]);
      assert.equal((await past("&version=1")).content, "one");
      await assert.rejects(past("&version=99"), /no longer kept/);
      await assert.rejects(past("", "other/secret.md"), /must be inside docs/);
      // Twenty are kept, and the copy before a big cut stays longer.
      const long = "x".repeat(3000);
      const at = (await put(long)).file.version;
      for (let i = 0; i < 24; i++) await put(`short ${i}`);
      const kept = (await past()).versions;
      assert.equal(kept.length, 21);
      assert.deepEqual([kept.at(-1).version, kept.at(-1).beforeShrink], [at, true]);
      // Deleting the file deletes its history.
      await api("DELETE", `/v1/spaces/${spaceId}/files`, { relPath: "docs/versions.md" });
      assert.deepEqual((await past()).versions, []);
    }
    // Saving a file twice (an upsert) moves the revision both times.
    await api("PUT", `/v1/spaces/${spaceId}/files`, { relPath: "docs/sync.md", content: "one" });
    const r1 = (await syncCall([{ id: spaceId }])).spaces[spaceId].rev;
    await api("PUT", `/v1/spaces/${spaceId}/files`, { relPath: "docs/sync.md", content: "two" });
    const r2 = (await syncCall([{ id: spaceId }])).spaces[spaceId].rev;
    assert.equal(r2, r1 + 1, "an updated file moves the revision");
    // A post in the room reaches the hub (room -> hub notify) without anyone reading the room.
    await bridge.exchange(channelInvite(joinTok.token), {
      op: "sync", deviceId: macPeer.identity.deviceId, device: "MacBook-Pro", localSessionId: mac.sessionId,
      name: "Jackal", provider: "Codex", after: 0, posts: [{ id: randomUUID(), kind: "note", body: "Seq bump" }],
    });
    const s4 = await syncCall([{ id: spaceId, presence: s3.spaces[spaceId].presence }]);
    assert.ok(s4.spaces[spaceId].rooms[backendRoom][0] > seq1, "the new message seq is visible in the sync answer");
    assert.equal(s4.spaces[spaceId].rev, r2, "a message does not move the Space revision");
    // A new member moves the room's member rev.
    const perfTok = await api("POST", `${chPath(backendId)}/join-token`, { count: 1 });
    await bridge.run({ op: "enroll", binding: { ...winPeer.identity, invite: channelInvite(perfTok.token) } });
    const s5 = await syncCall([{ id: spaceId, presence: "" }]);
    assert.ok(s5.spaces[spaceId].rooms[backendRoom][1] > rev1, "enrolment moves the member rev");
    // Unknown Spaces are marked, bad bodies refused, and the route needs the secret.
    const ghost = randomUUID();
    assert.equal((await syncCall([{ id: ghost }])).spaces[ghost].missing, true);
    await assert.rejects(api("POST", "/v1/spaces/sync", { spaces: [] }), (err) => err.status === 400);
    await assert.rejects(api("POST", "/v1/spaces/sync", { deviceId: perfDevice, spaces: [] }, "wrong-secret"), (err) => err.status === 403);

    // Delete: typed confirmation; the last open chat channel stays.
    await assert.rejects(api("DELETE", chPath(backendId), { confirm: "backend" }), (err) => err.status === 400 && /Type backend-platform/.test(err.message));
    const gone = await api("DELETE", chPath(backendId), { confirm: "backend-platform" });
    assert.equal(gone.roomClosed, true, "delete closes the channel room");
    // W3: devices already in the deleted channel's room are refused with a clear error, and
    // no new invitation is handed out for it.
    await assert.rejects(
      bridge.exchange(channelInvite(joinTok.token), {
        op: "sync", deviceId: macPeer.identity.deviceId, device: "MacBook-Pro", localSessionId: mac.sessionId,
        name: "Jackal", provider: "Codex", after: 0, posts: [{ id: randomUUID(), kind: "note", body: "anyone?" }],
      }),
      (err) => err.status === 410 && /channel was deleted/i.test(err.message),
    );
    await assert.rejects(api("POST", `${chPath(backendId)}/join-token`, { count: 1 }), (err) => err.status === 404);
    space = await readSpace();
    assert.ok(!space.channels.some((c) => c.id === backendId));
    await assert.rejects(api("GET", `${chPath(backendId)}/messages`), (err) => err.status === 404);
    const chats = space.channels.filter((c) => c.kind === "chat");
    await api("PATCH", chPath(chats[1].id), { archived: true });
    await assert.rejects(api("PATCH", chPath(chats[0].id), { archived: true }), (err) => err.status === 409 && /at least one chat channel/.test(err.message));
    await assert.rejects(api("DELETE", chPath(chats[0].id), { confirm: chats[0].name }), (err) => err.status === 409);
    await api("PATCH", chPath(chats[1].id), { archived: false });

    // 14. W3 security: a Space's files are capped in total so its detail stays readable.
    const quota = await api("POST", "/v1/spaces", { name: "Quota Space", description: "" });
    const big = "a".repeat(512 * 1024);
    // Nine 512 KiB files plus the starter files fit under 5 MiB; a tenth does not.
    for (let i = 0; i < 9; i++) {
      await api("PUT", `/v1/spaces/${quota.space.id}/files`, { relPath: `docs/big-${i}.md`, content: big, updatedBy: "Mac" });
    }
    // Rewriting an existing file at the cap is fine; one more file is a 413.
    await api("PUT", `/v1/spaces/${quota.space.id}/files`, { relPath: "docs/big-0.md", content: big.slice(1), updatedBy: "Mac" });
    await assert.rejects(
      api("PUT", `/v1/spaces/${quota.space.id}/files`, { relPath: "docs/one-more.md", content: big, updatedBy: "Mac" }),
      (err) => err.status === 413,
    );

    // 15. Space edit (name / icon / color / description) and Space delete (typed name).
    const editable = await api("POST", "/v1/spaces", { name: "Edit Me", description: "" });
    const eid = editable.space.id;
    const ePath = `/v1/spaces/${eid}`;
    let eDetail = await api("GET", ePath);
    assert.equal(eDetail.spaceEdit, 1, "detail advertises Space edit");
    assert.equal(eDetail.spaceDelete, 1, "detail advertises Space delete");
    assert.equal(eDetail.space.color, "");
    const eChat = eDetail.channels.find((c) => c.kind === "chat");
    const eRev = (await syncCall([{ id: eid }])).spaces[eid].rev;
    const spaceEdited = await api("PATCH", ePath, { name: "  Edited Space ", icon: "", color: "jade", description: "New words" });
    assert.equal(spaceEdited.space.name, "Edited Space");
    assert.equal(spaceEdited.space.icon, "ES", "an empty icon becomes the initials of the new name");
    assert.equal(spaceEdited.space.color, "jade");
    assert.equal(spaceEdited.space.description, "New words");
    assert.equal(spaceEdited.space.slug, editable.space.slug, "the slug never changes");
    assert.equal(spaceEdited.space.wsFolderName, editable.space.wsFolderName, "the folder name never changes");
    assert.deepEqual(spaceEdited.settings, { doneIssue: "ask" });
    assert.ok((await syncCall([{ id: eid }])).spaces[eid].rev > eRev, "an edit moves the Space revision");
    eDetail = await api("GET", ePath);
    assert.equal(eDetail.space.name, "Edited Space");
    assert.equal(eDetail.space.color, "jade");
    assert.ok((await api("GET", "/v1/spaces")).spaces.some((x) => x.id === eid && x.color === "jade" && x.name === "Edited Space"));
    // The chat rooms follow the new name (later invitations carry it).
    const eTok = await api("POST", `${ePath}/channels/${eChat.id}/join-token`, { count: 1 });
    assert.equal(eTok.title, `Edited Space · #${eChat.name}`);
    // Only the sent fields change; a settings-only PATCH answers as before.
    const iconOnly = await api("PATCH", ePath, { icon: "🚀" });
    assert.equal(iconOnly.space.icon, "🚀");
    assert.equal(iconOnly.space.color, "jade");
    assert.equal(iconOnly.space.name, "Edited Space");
    const settingsOnly = await api("PATCH", ePath, { settings: { doneIssue: "close" } });
    assert.deepEqual(settingsOnly.settings, { doneIssue: "close" });
    assert.equal(settingsOnly.space.name, "Edited Space");
    await api("PATCH", ePath, { color: "" });
    assert.equal((await api("GET", ePath)).space.color, "");
    // Blind user 2 (#9): a name-only rename moves an initials icon and the default brief, and
    // the change feed moves with it; a typed icon stays.
    const rRev = (await syncCall([{ id: eid }])).spaces[eid].rev;
    await api("PATCH", ePath, { icon: "" });
    const before = (await api("GET", ePath)).space;
    assert.equal(before.icon, "ES");
    assert.match(before.pinnedBrief, /^Space "Edited Space" · /, "the first rename (above) already moved the default brief");
    await api("PATCH", ePath, { name: "Siam Team" });
    let after = (await api("GET", ePath)).space;
    assert.equal(after.icon, "ST", "initials follow the new name");
    assert.match(after.pinnedBrief, /^Space "Siam Team" · Workspace layout/, "the default brief names the new name");
    assert.ok((await syncCall([{ id: eid }])).spaces[eid].rev > rRev, "a rename moves the Space revision");
    await api("PATCH", ePath, { icon: "🚀" });
    await api("PATCH", ePath, { name: "Edited Space" });
    after = (await api("GET", ePath)).space;
    assert.equal(after.icon, "🚀", "a typed icon stays after a rename");
    assert.match(after.pinnedBrief, /^Space "Edited Space" · /);
    for (const bad of [{ name: "  " }, { name: "x".repeat(81) }, { color: "teal" }, { icon: "ABCD" }, { description: "d".repeat(501) }, { slug: "nope" }]) {
      await assert.rejects(api("PATCH", ePath, bad), (err) => err.status === 400, JSON.stringify(bad));
    }
    await assert.rejects(api("PATCH", `/v1/spaces/${randomUUID()}`, { name: "Ghost" }), (err) => err.status === 404 && err.message === "Space not found.");
    await assert.rejects(api("PATCH", ePath, { name: "Nope" }, "wrong-secret"), (err) => err.status === 403);

    // A device in one of its chat rooms, then the delete: typed name, every row, rooms closed.
    const eInvite = {
      url: `${relayBaseUrl}/r/${eTok.roomId}`, ca: caPem, token: eTok.token, taskId: eTok.roomId, title: eTok.title,
    };
    await bridge.run({ op: "enroll", binding: { ...macPeer.identity, invite: eInvite } });
    await api("PUT", `${ePath}/files`, { relPath: "docs/extra.md", content: "x", updatedBy: "Mac" });
    await api("POST", `${ePath}/issues`, { title: "Bug", author: "KJ" });
    await api("POST", `${ePath}/board`, { title: "Card" });
    await api("POST", `${ePath}/presence`, { deviceId: "dev-e", deviceName: "Mac", agents: [] });
    await assert.rejects(api("DELETE", ePath, { confirm: "Edit Me" }), (err) => err.status === 400 && err.message === "Type the Space name to confirm.");
    await assert.rejects(api("DELETE", ePath, {}), (err) => err.status === 400);
    await assert.rejects(api("DELETE", ePath, { confirm: "Edited Space" }, "wrong-secret"), (err) => err.status === 403);
    await assert.rejects(api("DELETE", `/v1/spaces/${randomUUID()}`, { confirm: "x" }), (err) => err.status === 404);
    const eGone = await api("DELETE", ePath, { confirm: "Edited Space" });
    assert.equal(eGone.ok, true);
    assert.equal(eGone.roomsClosed, eDetail.channels.filter((c) => c.kind === "chat").length, "every chat room is closed");
    await assert.rejects(api("GET", ePath), (err) => err.status === 404);
    assert.ok(!(await api("GET", "/v1/spaces")).spaces.some((x) => x.id === eid));
    assert.equal((await syncCall([{ id: eid }])).spaces[eid].missing, true);
    await assert.rejects(api("POST", `${ePath}/channels/${eChat.id}/join-token`, { count: 1 }), (err) => err.status === 404);
    await assert.rejects(
      bridge.exchange(eInvite, {
        op: "sync", deviceId: macPeer.identity.deviceId, device: "MacBook-Pro", localSessionId: mac.sessionId,
        name: "Jackal", provider: "Codex", after: 0, posts: [],
      }),
      (err) => err.status === 410,
    );
    await assert.rejects(api("DELETE", ePath, { confirm: "Edited Space" }), (err) => err.status === 404);
    // Other Spaces are untouched.
    assert.equal((await readSpace()).space.id, spaceId);

    console.log("PASS Cloudflare Workers + Durable Objects (CenturyRoom + SpaceHub) E2E sync, chat files, spaces, channels, files, issues, board, members, member removal, channel management & revocation, Space edit & delete");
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
    // Async removal retries the individual Windows SQLite file and identifies it on failure.
    await rm(work, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
}

await main();
