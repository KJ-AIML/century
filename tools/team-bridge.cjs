const https = require("node:https");
const { execFile } = require("node:child_process");
const { hostname } = require("node:os");
const { isAbsolute, basename } = require("node:path");
const fs = require("node:fs");

const REQUEST_LIMIT = 1024 * 1024;
const PAGE_LIMIT = 8 * 1024 * 1024;
// Chat attachments: one file is 25 MiB at most (relay/src/files.ts).
const FILE_LIMIT = 25 * 1024 * 1024;
const FILE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function assertHttpsUrl(rawUrl, label = "Century team URL") {
  let parsed;
  try { parsed = new URL(rawUrl); }
  catch { throw new Error(`Invalid ${label}.`); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) {
    throw new Error(`Invalid ${label}. Use an https:// URL without credentials or query parameters.`);
  }
  return parsed;
}

function resolveCa(ca) {
  if (ca === "system" || ca === undefined || ca === null) return undefined;
  if (typeof ca === "string" && ca.includes("-----BEGIN CERTIFICATE-----")) return ca;
  throw new Error("Invalid Century team invitation.");
}

function joinUrlPath(baseUrl, suffix) {
  const basePath = baseUrl.pathname.replace(/\/+$/, "");
  if (basePath.endsWith(suffix)) return new URL(basePath, baseUrl.origin);
  return new URL(basePath + suffix, baseUrl.origin);
}

// Socket-level failures ("connect ECONNREFUSED 127.0.0.1:8787") reached the UI as raw Node text.
// Say what happened in words, keep the code for support.
const UNREACHABLE = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN", "ETIMEDOUT", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH"]);
function networkError(error, targetUrl) {
  const code = error && (error.code || error.name);
  if (!UNREACHABLE.has(code) && code !== "TimeoutError" && code !== "AbortError") return error;
  let host = "";
  try { host = new URL(targetUrl).host; } catch {}
  const friendly = new Error(
    `Can't reach the Cloud Relay${host ? " at " + host : ""} (${code === "AbortError" ? "TimeoutError" : code}). ` +
    "Check your connection or the relay URL. Work on this computer is kept.",
  );
  friendly.code = error.code;
  return friendly;
}

function requestJson(targetUrl, { method = "POST", headers = {}, body, ca } = {}) {
  const options = {
    method,
    rejectUnauthorized: true,
    minVersion: "TLSv1.2",
    signal: AbortSignal.timeout(20_000),
    headers: { ...headers },
  };
  if (ca) options.ca = ca;
  if (body !== undefined) {
    options.headers["content-type"] = "application/json";
    options.headers["content-length"] = body.length;
  }
  return new Promise((resolve, reject) => {
    const request = https.request(targetUrl, options, response => {
      const chunks = [];
      let length = 0;
      response.on("error", reject);
      response.on("data", chunk => {
        length += chunk.length;
        if (length > PAGE_LIMIT) response.destroy(new Error("Century team response is too large."));
        else chunks.push(chunk);
      });
      response.on("end", () => {
        const raw = Buffer.concat(chunks, length);
        let parsed;
        try { parsed = raw.length ? JSON.parse(raw) : {}; }
        catch { parsed = null; }
        if (response.statusCode !== 200) {
          const detail = parsed && typeof parsed.error === "string" && parsed.error.trim()
            ? parsed.error.trim()
            : "Century team host returned HTTP " + response.statusCode + ".";
          const error = new Error(detail);
          error.status = response.statusCode;
          return reject(error);
        }
        if (parsed === null) {
          return reject(new Error("Invalid JSON from the Century team host."));
        }
        resolve(parsed);
      });
    });
    request.on("error", error => reject(networkError(error, targetUrl)));
    if (body !== undefined) request.end(body);
    else request.end();
  });
}

async function exchange(invite, action) {
  const url = assertHttpsUrl(invite.url, "Century team invitation");
  if (typeof invite.ca !== "string" ||
      (invite.ca !== "system" && !invite.ca.includes("-----BEGIN CERTIFICATE-----")) ||
      typeof invite.token !== "string" || !/^[a-f0-9]{64}$/.test(invite.token)) {
    throw new Error("Invalid Century team invitation.");
  }
  const ca = resolveCa(invite.ca);
  const body = encode({ ...action, platform: process.platform }, REQUEST_LIMIT);
  const target = joinUrlPath(url, "/v1/card");
  return requestJson(target, {
    method: "POST",
    ca,
    body,
    headers: { authorization: "Bearer " + invite.token },
  });
}

function roomInvite(invite) {
  const url = assertHttpsUrl(invite && invite.url, "Century team invitation");
  if (typeof invite.ca !== "string" ||
      (invite.ca !== "system" && !invite.ca.includes("-----BEGIN CERTIFICATE-----")) ||
      typeof invite.token !== "string" || !/^[a-f0-9]{64}$/.test(invite.token)) {
    throw new Error("Invalid Century team invitation.");
  }
  return { url, ca: resolveCa(invite.ca), token: invite.token };
}

// Raw request for the room file routes: the body is bytes, the answer is JSON (upload) or
// the file written to `dest` (download, created new with mode 0600).
function requestFile(targetUrl, { method, headers, body, ca, dest }) {
  const options = {
    method,
    rejectUnauthorized: true,
    minVersion: "TLSv1.2",
    signal: AbortSignal.timeout(120_000),
    headers: { ...headers },
  };
  if (ca) options.ca = ca;
  if (body !== undefined) options.headers["content-length"] = body.length;
  return new Promise((resolve, reject) => {
    const request = https.request(targetUrl, options, response => {
      const chunks = [];
      let length = 0;
      response.on("error", reject);
      response.on("data", chunk => {
        length += chunk.length;
        if (length > FILE_LIMIT + 1024) response.destroy(new Error("The file from the Cloud Relay is too large."));
        else chunks.push(chunk);
      });
      response.on("end", () => {
        const raw = Buffer.concat(chunks, length);
        if (response.statusCode !== 200) {
          let detail = "";
          try { detail = JSON.parse(raw).error || ""; } catch {}
          const error = new Error(detail || (response.statusCode === 404 && !dest
            ? "This Cloud Relay does not take files yet. Ask the owner to update the relay."
            : "Century team host returned HTTP " + response.statusCode + "."));
          error.status = response.statusCode;
          return reject(error);
        }
        if (dest) {
          try {
            fs.writeFileSync(dest, raw, { flag: "wx", mode: 0o600 });
          } catch (error) { return reject(error); }
          return resolve({
            path: dest,
            size: raw.length,
            mime: String(response.headers["content-type"] || "").split(";")[0].trim(),
          });
        }
        try { resolve(JSON.parse(raw)); }
        catch { reject(new Error("Invalid JSON from the Century team host.")); }
      });
    });
    request.on("error", error => reject(networkError(error, targetUrl)));
    if (body !== undefined) request.end(body);
    else request.end();
  });
}

async function fileUpload(binding) {
  const { url, ca, token } = roomInvite(binding.invite);
  if (typeof binding.file !== "string" || !isAbsolute(binding.file)) throw new Error("Invalid attachment file.");
  if (typeof binding.mime !== "string" || !/^[a-z]+\/[a-z0-9.+-]+$/.test(binding.mime)) throw new Error("Invalid attachment type.");
  const stat = fs.statSync(binding.file);
  if (!stat.isFile() || stat.size > FILE_LIMIT) throw new Error("Files are 25 MB at most.");
  const body = fs.readFileSync(binding.file);
  return requestFile(joinUrlPath(url, "/v1/files"), {
    method: "POST",
    ca,
    body,
    headers: {
      authorization: "Bearer " + token,
      "content-type": binding.mime,
      "x-file-name": encodeURIComponent(typeof binding.name === "string" ? binding.name : "file"),
      ...(binding.excerptPost ? { "x-century-excerpt": binding.excerptPost } : {}),
    },
  });
}

async function fileGet(binding) {
  const { url, ca, token } = roomInvite(binding.invite);
  if (typeof binding.id !== "string" || !FILE_ID_RE.test(binding.id)) throw new Error("Invalid attachment ID.");
  if (typeof binding.dest !== "string" || !isAbsolute(binding.dest)) throw new Error("Invalid attachment destination.");
  return requestFile(joinUrlPath(url, "/v1/files/" + binding.id.toLowerCase()), {
    method: "GET",
    ca,
    dest: binding.dest,
    headers: { authorization: "Bearer " + token },
  });
}

// A picture of a Space's card: sent from `file`, or fetched to `dest`.
async function cardPicture(binding) {
  const base = assertHttpsUrl(binding.url, "Cloud Relay URL");
  const ca = resolveCa(binding.ca);
  if (typeof binding.secret !== "string" || !binding.secret.trim()) {
    throw new Error("Configure your Cloud Relay URL and access secret first.");
  }
  if (typeof binding.path !== "string" || !/^\/v1\/spaces\/[\w-]+\/board\/[\w-]+\/pictures(?:\/[0-9a-f-]{36})?$/.test(binding.path)) {
    throw new Error("Invalid relay API path.");
  }
  const target = joinUrlPath(base, binding.path), authorization = "Bearer " + binding.secret.trim();
  if (binding.dest !== undefined) {
    if (typeof binding.dest !== "string" || !isAbsolute(binding.dest)) throw new Error("Invalid picture destination.");
    return requestFile(target, { method: "GET", ca, dest: binding.dest, headers: { authorization } });
  }
  if (typeof binding.file !== "string" || !isAbsolute(binding.file)) throw new Error("Invalid picture file.");
  if (typeof binding.mime !== "string" || !/^image\/[a-z]+$/.test(binding.mime)) throw new Error("Invalid picture type.");
  const stat = fs.statSync(binding.file);
  if (!stat.isFile() || stat.size > FILE_LIMIT) throw new Error("Pictures are 10 MB at most.");
  return requestFile(target, {
    method: "POST",
    ca,
    body: fs.readFileSync(binding.file),
    headers: { authorization, "content-type": binding.mime, "x-file-name": encodeURIComponent(typeof binding.name === "string" ? binding.name : "picture") },
  });
}

async function relayCheck(binding) {
  const base = assertHttpsUrl(binding.url, "Cloud Relay URL");
  const ca = resolveCa(binding.ca);
  const data = await requestJson(joinUrlPath(base, "/health"), { method: "GET", ca });
  if (!data || data.ok !== true || data.service !== "century-relay") {
    throw new Error("The URL did not respond as a Century Cloud Relay.");
  }
  // /health is public, so it cannot tell a wrong secret. When a secret is given, make one
  // authenticated read so "Connect" fails right away instead of every later Space call.
  if (typeof binding.secret === "string" && binding.secret.trim()) {
    await requestJson(joinUrlPath(base, "/v1/spaces"), {
      method: "GET",
      ca,
      headers: { authorization: "Bearer " + binding.secret.trim() },
    });
  }
  return data;
}

async function relayCreate(binding) {
  const base = assertHttpsUrl(binding.url, "Cloud Relay URL");
  const ca = resolveCa(binding.ca);
  if (typeof binding.secret !== "string" || !binding.secret.trim()) {
    throw new Error("Enter your Cloud Relay access secret first.");
  }
  const body = encode({
    title: typeof binding.title === "string" ? binding.title : "Team Group Chat",
    inviteCount: Number.isInteger(binding.inviteCount) ? binding.inviteCount : 2,
  }, REQUEST_LIMIT);
  return requestJson(joinUrlPath(base, "/v1/rooms"), {
    method: "POST",
    ca,
    body,
    headers: { authorization: "Bearer " + binding.secret.trim() },
  });
}

async function relayInvite(binding) {
  const roomUrl = assertHttpsUrl(binding.url, "Cloud Relay room URL");
  const ca = resolveCa(binding.ca);
  if (typeof binding.adminToken !== "string" || !/^[a-f0-9]{64}$/.test(binding.adminToken)) {
    throw new Error("Missing room admin token.");
  }
  const body = encode({
    count: Number.isInteger(binding.count) ? binding.count : 1,
  }, REQUEST_LIMIT);
  return requestJson(joinUrlPath(roomUrl, "/v1/invites"), {
    method: "POST",
    ca,
    body,
    headers: { "x-century-admin": binding.adminToken },
  });
}

async function relayRevoke(binding) {
  const roomUrl = assertHttpsUrl(binding.url, "Cloud Relay room URL");
  const ca = resolveCa(binding.ca);
  if (typeof binding.adminToken !== "string" || !/^[a-f0-9]{64}$/.test(binding.adminToken)) {
    throw new Error("Missing room admin token.");
  }
  const body = encode({ sessionId: binding.sessionId }, REQUEST_LIMIT);
  return requestJson(joinUrlPath(roomUrl, "/v1/revoke"), {
    method: "POST",
    ca,
    body,
    headers: { "x-century-admin": binding.adminToken },
  });
}

async function relayApi(binding) {
  const base = assertHttpsUrl(binding.url, "Cloud Relay URL");
  const ca = resolveCa(binding.ca);
  if (typeof binding.secret !== "string" || !binding.secret.trim()) {
    throw new Error("Configure your Cloud Relay URL and access secret first.");
  }
  const method = typeof binding.method === "string" ? binding.method.toUpperCase() : "GET";
  if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    throw new Error("Unsupported relay HTTP method.");
  }
  const apiPath = typeof binding.path === "string" && binding.path.startsWith("/") ? binding.path : "";
  if (!apiPath || apiPath.includes("..")) {
    throw new Error("Invalid relay API path.");
  }
  const body = binding.body === undefined || binding.body === null || method === "GET"
    ? undefined
    : encode(binding.body, REQUEST_LIMIT);
  return requestJson(joinUrlPath(base, apiPath), {
    method,
    ca,
    body,
    headers: { authorization: "Bearer " + binding.secret.trim() },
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
  // The last deleted room file this device knows of; the page then lists the newer ones.
  if (Number.isSafeInteger(binding.filesAfter) && binding.filesAfter >= 0) request.filesAfter = binding.filesAfter;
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

// Optional AI router for channel posts (src-tauri/src/turn_router.rs): one small Messages API
// call with the Space's saved key. Off unless the owner turns it on in Space settings.
async function aiRoute(binding) {
  const key = typeof binding.key === "string" ? binding.key.trim() : "";
  if (!key) throw new Error("No API key for the routing assistant.");
  const model = typeof binding.model === "string" && /^[a-z0-9.-]{3,80}$/.test(binding.model) ? binding.model : "claude-haiku-5-5";
  const body = encode({
    model, max_tokens: 200,
    system: String(binding.system || "").slice(0, 4000),
    messages: [{ role: "user", content: String(binding.user || "").slice(0, 20000) }],
  }, REQUEST_LIMIT);
  const answer = await requestJson("https://api.anthropic.com/v1/messages", {
    method: "POST", body,
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01" },
  });
  if (answer?.stop_reason === "refusal") return { text: "" };
  const text = (Array.isArray(answer?.content) ? answer.content : []).filter((b) => b?.type === "text").map((b) => b.text).join("");
  return { text };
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
    return { taskId: result.taskId, liveAfter: result.liveAfter };
  }
  if (op === "relay-check") return relayCheck(binding);
  if (op === "relay-create") return relayCreate(binding);
  if (op === "relay-invite") return relayInvite(binding);
  if (op === "relay-revoke") return relayRevoke(binding);
  if (op === "relay-api") return relayApi(binding);
  if (op === "ai-route") return aiRoute(binding);
  if (op === "file-upload") return fileUpload(binding);
  if (op === "file-get") return fileGet(binding);
  if (op === "card-picture") return cardPicture(binding);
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

module.exports = { exchange, synchronize, run, runStdin, networkError };
