// Shared plumbing for the real-use E2E harness: a local relay (wrangler dev behind a TLS
// proxy, throwaway secret) and isolated Century "devices" (century-e2e-host processes, each
// with its own temp HOME + CENTURY_DB). Nothing here touches the owner's real app data.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import https from "node:https";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const targetDir =
  process.env.CARGO_TARGET_DIR || join(repoRoot, "src-tauri", "target");
const exe = (name) => join(targetDir, "debug", process.platform === "win32" ? name + ".exe" : name);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(label, fn, { timeout = 30_000, every = 300 } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await sleep(every);
  }
  throw new Error(`Timed out waiting for ${label}${last ? ": " + last.message : ""}`);
}

export function workDir() {
  const dir = mkdtempSync(join(tmpdir(), "century-e2e-real-"));
  return dir;
}

export async function startRelay(work, { port, secret: fixedSecret, relayDir: dir = "" } = {}) {
  const certPath = join(work, "relay-cert.pem");
  const keyPath = join(work, "relay-key.pem");
  if (!existsSync(certPath)) execFileSync(
    process.env.OPENSSL_BIN || "openssl",
    ["req", "-new", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
      "-addext", "subjectAltName=IP:127.0.0.1", "-addext", "basicConstraints=critical,CA:FALSE",
      "-keyout", keyPath, "-out", certPath],
    { stdio: "pipe" },
  );
  const cert = readFileSync(certPath, "utf8");
  const key = readFileSync(keyPath, "utf8");
  const secret = fixedSecret || "e2e-throwaway-" + randomUUID();
  const devPort = port || 19000 + Math.floor(Math.random() * 2000);
  // `relayDir` runs another relay build (e.g. the one deployed before W3) for fallback checks.
  const relayDir = dir || join(repoRoot, "relay");
  // Windows Node cannot spawn the .cmd shim directly.
  const wranglerBin = join(relayDir, "node_modules", "wrangler", "bin", "wrangler.js");
  // wrangler serves HTTPS itself with a throwaway self-signed cert, so request origins (and
  // the room URLs the relay hands out) are https:// exactly like on Cloudflare.
  const wrangler = spawn(
    process.execPath,
    [wranglerBin, "dev", "--local", "--ip", "127.0.0.1", "--port", String(devPort), "--persist-to", join(work, "wrangler-state"),
      "--local-protocol", "https", "--https-key-path", keyPath, "--https-cert-path", certPath,
      "--var", `RELAY_SECRET:${secret}`, "--inspector-port", "0", "--show-interactive-dev-session=false"],
    { cwd: relayDir, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
  );
  let logs = "";
  wrangler.stdout.on("data", (d) => (logs += d));
  wrangler.stderr.on("data", (d) => (logs += d));
  const stop = async () => {
    if (!wrangler.pid || wrangler.exitCode !== null || wrangler.signalCode) return;
    const closed = once(wrangler, "close");
    wrangler.kill("SIGTERM");
    await Promise.race([closed, sleep(5000)]);
  };
  const url = `https://127.0.0.1:${devPort}`;
  const agent = new https.Agent({ ca: cert });
  const request = (method, path, body, headers = {}) =>
    new Promise((resolveReq, reject) => {
      const data = body === undefined ? undefined : JSON.stringify(body);
      const req = https.request(url + path, {
        method, agent,
        headers: { ...headers, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}) },
      }, (res) => {
        let raw = "";
        res.on("data", (d) => (raw += d));
        res.on("end", () => {
          try { resolveReq({ status: res.statusCode, json: JSON.parse(raw || "{}") }); }
          catch (e) { reject(e); }
        });
      });
      req.on("error", reject);
      req.end(data);
    });
  try {
    await waitFor("wrangler dev", async () => {
      const res = await request("GET", "/health");
      return res.status === 200 && res.json.configured;
    }, { timeout: 60_000, every: 400 });
  } catch (error) {
    await stop();
    throw new Error(error.message + "\n" + logs.slice(-3000));
  }
  return {
    url,
    port: devPort,
    secret,
    certPath,
    logs: () => logs,
    async api(method, path, body) {
      const res = await request(method, path, body, { authorization: "Bearer " + secret });
      if (res.status !== 200) throw new Error(`${method} ${path} -> ${res.status} ${res.json.error}`);
      return res.json;
    },
    stop,
  };
}

/** One isolated Century device: the real desktop backend over its own temp board. */
export async function startDevice(work, name, relay, { dir = "", env = {} } = {}) {
  // `dir` gives a second device with the same name (one Mac before and after a local reset).
  // `env` adds variables (e.g. a PATH with provider CLI fixtures in front).
  const root = join(work, dir || name.replace(/\W+/g, "-").toLowerCase());
  const home = join(root, "home");
  mkdirSync(home, { recursive: true });
  const db = join(root, "data", "century.sqlite3");
  const child = spawn(exe("century-e2e-host"), [], {
    env: {
      ...process.env,
      HOME: home,
      USERPROFILE: home,
      CENTURY_DB: db,
      CENTURY_BOARD_DB: db,
      HOSTNAME: name,
      COMPUTERNAME: name,
      NODE_EXTRA_CA_CERTS: relay.certPath,
      CENTURY_E2E_RELAY_ORIGIN: relay.url,
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stderr.on("data", (d) => (logs += d));
  const port = await new Promise((resolvePort, reject) => {
    let out = "";
    child.stdout.on("data", (d) => {
      out += d;
      const m = /LISTENING (\d+)/.exec(out);
      if (m) resolvePort(Number(m[1]));
    });
    child.on("exit", (code) => reject(new Error(`${name} host exited ${code}: ${logs}`)));
  });
  const base = `http://127.0.0.1:${port}`;
  // One explicit fixture profile per device. Never reuse another device's ID.
  let relayId;
  const localIds = new Map();
  const device = {
    name,
    child,
    root,
    home,
    db,
    base,
    logs: () => logs,
    async addRelay() {
      const rows = await device.invoke("relay.add", {
        label: "Local Wrangler", origin: relay.url, secret: relay.secret,
      });
      if (rows.length !== 1 || rows[0].origin !== relay.url) throw new Error("Unexpected fixture profiles");
      relayId = rows[0].id;
      return rows[0];
    },
    async restoreRelay(previous) {
      // Restarting the test host clears its process-local vault. Restore the same
      // throwaway secret through the real profile operation, preserving bindings.
      const [row] = await device.invoke("relay.list");
      if (!row || row.id !== previous || row.origin !== relay.url) throw new Error("Fixture relay changed");
      await device.invoke("relay.rotate", { id: row.id, generation: row.generation, label: row.label, secret: relay.secret });
      relayId = row.id;
      const { spaces } = await device.invoke("desktop.spaceList");
      for (const sp of spaces) if (sp.localSpaceId) localIds.set(sp.id, sp.localSpaceId);
    },
    get relayId() { return relayId; },
    localSpaceId(remote) { return localIds.get(remote) ?? remote; },
    async invoke(op, payload = {}) {
      const remote = payload.spaceId;
      if (localIds.has(remote) && (!payload.relayId || payload.relayId === relayId)) {
        payload = { ...payload, spaceId: localIds.get(remote) };
      }
      // Discovery and onboarding have no stored binding yet. Subsequent work
      // on a bound Space uses its saved route, like the desktop.
      if (relayId && ["desktop.spaceList", "desktop.spaceCreate", "desktop.spaceDetail",
        "desktop.spaceOnboard", "desktop.teamRelayInvite", "desktop.teamJoinCode"].includes(op)) {
        payload = { relayId, ...payload };
      }
      // A Space this device has not set up is named by the relay's ID, so its relay is named too.
      else if (relayId && remote && op.startsWith("desktop.space") && !localIds.has(remote) && ![...localIds.values()].includes(remote)) {
        payload = { relayId, ...payload };
      }
      const res = await fetch(base + "/invoke", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ op, payload }),
      });
      const answer = await res.json();
      if (!answer.ok) {
        const error = new Error(answer.error);
        error.op = op;
        throw error;
      }
      if (op === "desktop.spaceOnboard" && relayId && payload.relayId === relayId) {
        if (answer.value.relayId !== relayId || !answer.value.spaceId) throw new Error("Missing local relay binding");
        if (remote !== answer.value.spaceId) localIds.set(remote, answer.value.spaceId);
      }
      if (op === "desktop.spaceLeave" || op === "desktop.spaceDelete") localIds.delete(remote);
      return answer.value;
    },
    /** A century-board command that talks to the relay, run as an agent of this device. */
    async agent(sessionId, args) {
      const res = await fetch(base + "/agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId, args }) });
      const answer = await res.json();
      if (!answer.ok) throw new Error(answer.error);
      return answer.value;
    },
    async stop() {
      if (child.exitCode !== null || child.signalCode) return;
      try {
        await fetch(base + "/shutdown", { method: "POST" });
      } catch {}
      await Promise.race([once(child, "exit"), sleep(5000)]);
      if (child.exitCode === null) child.kill();
    },
  };
  return device;
}

export function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2));
}
