const https = require("node:https");
const { execFile } = require("node:child_process");
const { hostname } = require("node:os");
const { isAbsolute, basename } = require("node:path");

const REQUEST_LIMIT = 1024 * 1024;
const PAGE_LIMIT = 8 * 1024 * 1024;

function encode(value, limit) {
  const bytes = Buffer.from(JSON.stringify(value), "utf8");
  if (bytes.length > limit) throw new Error("Century team message exceeds the transport limit.");
  return bytes;
}

function identity(binding) {
  return {
    deviceId: binding.deviceId,
    device: binding.device || hostname(),
    localSessionId: binding.sessionId,
    provider: binding.provider,
    name: binding.name,
    status: binding.status,
  };
}

async function exchange(invite, action) {
  const url = new URL(invite.url);
  if (url.protocol !== "https:" || url.username || url.password ||
      typeof invite.ca !== "string" || !invite.ca.includes("-----BEGIN CERTIFICATE-----") ||
      typeof invite.token !== "string" || !/^[a-f0-9]{64}$/.test(invite.token)) {
    throw new Error("Invalid Century team invitation.");
  }
  const body = encode({ ...action, platform: process.platform }, REQUEST_LIMIT);
  const options = {
    method: "POST", ca: invite.ca, rejectUnauthorized: true, minVersion: "TLSv1.2",
    signal: AbortSignal.timeout(20_000),
    headers: {
      authorization: "Bearer " + invite.token,
      "content-type": "application/json",
      "content-length": body.length,
    },
  };
  return new Promise((resolve, reject) => {
    const request = https.request(new URL("/v1/card", url.origin), options, response => {
      const chunks = [];
      let length = 0;
      response.on("error", reject);
      response.on("data", chunk => {
        length += chunk.length;
        if (length > PAGE_LIMIT) response.destroy(new Error("Century team response is too large."));
        else chunks.push(chunk);
      });
      response.on("end", () => {
        if (response.statusCode !== 200) {
          const error = new Error("Century team host returned HTTP " + response.statusCode + ".");
          error.status = response.statusCode;
          return reject(error);
        }
        try { resolve(JSON.parse(Buffer.concat(chunks, length))); }
        catch { reject(new Error("Invalid JSON from the Century team host.")); }
      });
    });
    request.on("error", reject);
    request.end(body);
  });
}

function board(boardPath, args, payload) {
  if (!isAbsolute(boardPath) || !/^century-board(?:\.exe)?$/i.test(basename(boardPath))) {
    throw new Error("An absolute path to the Century board executable is required.");
  }
  const input = payload === undefined ? undefined : encode(payload, PAGE_LIMIT);
  return new Promise((resolve, reject) => {
    const child = execFile(boardPath, args, {
      encoding: "utf8", windowsHide: true, shell: false, timeout: 15_000,
      maxBuffer: PAGE_LIMIT,
    }, (error, stdout, stderr) => {
      if (error) return reject(new Error(stderr.trim() || "Local Century board action failed."));
      try { resolve(JSON.parse(stdout)); }
      catch { reject(new Error("Invalid JSON from the local Century board.")); }
    });
    child.stdin.on("error", reject);
    child.stdin.end(input);
  });
}

async function synchronize(boardPath, binding) {
  const { invite, taskId, hostTask, sessionId, after } = binding;
  if (typeof taskId !== "string" || !taskId || typeof hostTask !== "string" || !hostTask ||
      typeof sessionId !== "string" || !sessionId ||
      !Number.isSafeInteger(after) || after < 0) {
    throw new Error("Invalid local Century team binding.");
  }
  const outbox = await board(boardPath, ["team-outbox", taskId, sessionId]);
  if (!Array.isArray(outbox)) throw new Error("Invalid local Century team outbox.");
  const request = { op: "sync", ...identity(binding), after, posts: [] };
  let remaining = REQUEST_LIMIT - encode({ ...request, platform: process.platform }, REQUEST_LIMIT).length;
  for (const post of outbox) {
    const length = Buffer.byteLength(JSON.stringify(post)) + (request.posts.length ? 1 : 0);
    if (length > remaining) {
      if (!request.posts.length) throw new Error("One Century post exceeds the request limit.");
      break;
    }
    request.posts.push(post);
    remaining -= length;
  }
  const page = await exchange(invite, request);
  if (!page || page.taskId !== hostTask || !Array.isArray(page.members) ||
      !Array.isArray(page.messages) || !Array.isArray(page.acked) || typeof page.more !== "boolean") {
    throw new Error("Invalid page for this Century team card.");
  }
  await board(boardPath, ["team-import"], { taskId, sessionId, page });
  return page;
}

async function run(input) {
  const { op, boardPath, binding } = input;
  if (op === "sync") return synchronize(boardPath, binding);
  if (op === "enroll") {
    const result = await exchange(binding.invite, { op, ...identity(binding) });
    if (typeof result?.taskId !== "string" || !result.taskId) {
      throw new Error("Invalid enrollment response from the Century team host.");
    }
    if (!Number.isSafeInteger(result.liveAfter) || result.liveAfter < 0) throw new Error("Invalid enrollment cursor.");
    return { taskId: result.taskId, liveAfter:result.liveAfter };
  }
  throw new Error("Unknown Century team bridge operation.");
}

async function runStdin() {
  const chunks = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    total += chunk.length;
    if (total > PAGE_LIMIT) throw new Error("Century team bridge input is too large.");
    chunks.push(chunk);
  }
  const result = await run(JSON.parse(Buffer.concat(chunks, total)));
  process.stdout.write(JSON.stringify(result) + "\n");
}

module.exports = { exchange, synchronize, run, runStdin };
