// Default desktop trust must never inherit the test host's extra loopback certificate.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { join } from "node:path";
import test from "node:test";
import { startDevice, targetDir } from "./lib.mjs";

test("desktop TLS rejects the fixture, host pin only applies on the selected port", async (t) => {
  const work = mkdtempSync(join(targetDir, "tls-"));
  const certPath = join(work, "cert.pem"), keyPath = join(work, "key.pem");
  const hosts = [], servers = [];
  t.after(async () => {
    await Promise.all(hosts.map(d => d.stop()));
    await Promise.all(servers.map(s => new Promise(resolve => s.close(resolve))));
    rmSync(work, { recursive: true, force: true, maxRetries: 3 });
  });
  execFileSync(process.env.OPENSSL_BIN || "openssl", [
    "req", "-new", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=localhost",
    "-addext", "subjectAltName=IP:127.0.0.1", "-addext", "basicConstraints=critical,CA:FALSE",
    "-keyout", keyPath, "-out", certPath,
  ], { stdio: "pipe" });
  let requests = 0;
  async function serve() {
    const server = createServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (_, res) => {
      requests++;
      res.end(JSON.stringify({ spaces: [] }));
    });
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    return "https://127.0.0.1:" + server.address().port;
  }
  const origin = await serve(), other = await serve();
  async function host(name, pin) {
    const dev = await startDevice(work, name, { certPath }, { env: { CENTURY_E2E_RELAY_ORIGIN: pin } });
    hosts.push(dev);
    return dev;
  }
  const desktop = await host("default");
  const pinned = await host("pinned", origin);
  const probe = (dev, url) => dev.invoke("relay.test", { origin: url, secret: "fixture" });
  await assert.rejects(probe(desktop, origin), /Relay unreachable/);
  await assert.rejects(probe(pinned, other), /Relay unreachable/);
  assert.equal(requests, 0);
  assert.equal((await probe(pinned, origin)).count, 0);
  assert.equal(requests, 1);
  await assert.rejects(host("bad-host", origin.replace("127.0.0.1", "localhost")), /numeric HTTPS loopback/);
});
