// Runs the core tests against the real relay code on this computer, with a made-up password.
// node android/tools/relay-test.mjs   (JAVA_HOME needs a JDK 17 or newer)
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), ".."), relay = join(root, "../relay"), work = mkdtempSync(join(tmpdir(), "century-android-"));
const secret = randomBytes(24).toString("hex");
const port = await new Promise((done) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => done(p)); }); });
writeFileSync(join(work, "vars"), `RELAY_SECRET=${secret}\n`);
const dev = spawn(process.execPath, [join(relay, "node_modules/wrangler/bin/wrangler.js"), "dev", "--port", String(port), "--ip", "127.0.0.1", "--persist-to", join(work, "state"), "--env-file", join(work, "vars"), "--show-interactive-dev-session=false"],
  { cwd: relay, env: { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" }, stdio: ["ignore", "pipe", "pipe"], detached: true });
let log = ""; for (const s of [dev.stdout, dev.stderr]) s.on("data", (d) => (log += d));
const url = `http://127.0.0.1:${port}`;
let code = 1;
try {
  for (let n = 0; ; n++) { try { if ((await fetch(url + "/health")).ok) break; } catch {} if (n > 240) throw new Error("The relay did not start:\n" + log.slice(-1500)); await new Promise((r) => setTimeout(r, 250)); }
  const made = await fetch(url + "/v1/spaces", { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify({ name: "Phone", createdBy: "Mac" }) });
  if (!made.ok) throw new Error("No Space: " + (await made.text()));
  const gradle = spawn(join(root, "gradlew"), [":core:test", "--rerun", "--console=plain", ...process.argv.slice(2)], { cwd: root, stdio: "inherit", env: { ...process.env, CENTURY_RELAY_URL: url, CENTURY_RELAY_SECRET: secret } });
  code = await new Promise((done) => gradle.on("exit", done));
} finally { try { process.kill(-dev.pid); } catch {} rmSync(work, { recursive: true, force: true, maxRetries: 5 }); }
process.exit(code ?? 1);
