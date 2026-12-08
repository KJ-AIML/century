import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";

function opensslBinary() {
  const override = process.env.CENTURY_TEST_OPENSSL || process.env.OPENSSL_BIN;
  if (override) return override;
  if (process.platform !== "win32") return "openssl";

  const directories = (process.env.PATH || "").split(delimiter).filter(Boolean);
  const git = spawnSync("git", ["--exec-path"], { encoding: "utf8", windowsHide: true });
  if (git.status === 0) {
    const helpers = git.stdout.trim();
    directories.push(resolve(helpers, "../../bin"), resolve(helpers, "../../../usr/bin"));
  }
  const binary = directories.map(dir => join(dir, "openssl.exe")).find(existsSync);
  if (!binary) throw new Error("Install OpenSSL or set OPENSSL_BIN to run the team TLS tests.");
  return binary;
}

export function createTeamCertificate(directory) {
  const cert = join(directory, "certificate.pem");
  const key = join(directory, "key.pem");
  // Supply the request configuration so Git for Windows and Homebrew do not
  // need a machine-specific openssl.cnf to generate the loopback certificate.
  const config = "[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n" +
    "[dn]\nCN=localhost\n[ext]\nbasicConstraints=critical,CA:TRUE\nsubjectAltName=IP:127.0.0.1\n";
  const args = ["req", "-new", "-x509", "-newkey", "rsa:2048", "-nodes",
    "-days", "1", "-config", "-", "-keyout", key, "-out", cert];
  execFileSync(opensslBinary(), args, {
    input: config, windowsHide: true, stdio: "pipe", timeout: 20000,
  });
  return { cert, key };
}
