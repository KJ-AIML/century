// Bundle config contract (W3 bundle): the macOS .app and the Windows installers share one
// identity. The identifier is the macOS bundle id (notification identity, dock), the Windows
// AppUserModelID stamped on the installer's Start-menu shortcut, and the toast app id the
// notification plugin uses outside target/. This runs on every CI OS, so the Windows job
// validates the Windows half of the config even though only macOS builds the .app locally.
import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tauri = join(root, "src-tauri");
const conf = JSON.parse(readFileSync(join(tauri, "tauri.conf.json"), "utf8"));
const cargo = readFileSync(join(tauri, "Cargo.toml"), "utf8");
const bundle = conf.bundle;

assert.equal(conf.productName, "Century");
assert.equal(conf.identifier, "dev.century.desktop");
assert.equal(conf.version, /^version = "([^"]+)"/m.exec(cargo)[1], "tauri.conf.json and Cargo.toml versions match");

// One identity across the OS surfaces.
const notify = readFileSync(join(tauri, "src", "notify.rs"), "utf8");
assert.equal(/pub const APP_ID: &str = "([^"]+)";/.exec(notify)?.[1], conf.identifier, "notify::APP_ID is the identifier");
assert.match(readFileSync(join(tauri, "src", "lib.rs"), "utf8"), /pub fn run\(\) \{\s*#\[cfg\(windows\)\]\s*notify::claim_process_app_id\(\);/,
  "Windows claims the AUMID before any window exists");

assert.equal(bundle.active, true);
for (const target of ["app", "nsis", "msi"]) assert.ok(bundle.targets.includes(target), `bundle target ${target}`);
for (const icon of ["icons/icon.icns", "icons/icon.ico", "icons/icon.png"]) {
  assert.ok(bundle.icon.includes(icon), `bundle icon ${icon}`);
  assert.ok(statSync(join(tauri, icon)).size > 1000, `${icon} exists`);
}
assert.ok(bundle.category && bundle.copyright && bundle.publisher, "category, copyright and publisher are set");

// macOS: a minimum OS that matches the Rust toolchain default, and the merged Info.plist.
assert.equal(bundle.macOS.minimumSystemVersion, "11.0");
const plist = readFileSync(join(tauri, bundle.macOS.infoPlist), "utf8");
for (const key of ["NSAppleEventsUsageDescription", "NSDesktopFolderUsageDescription", "NSDocumentsFolderUsageDescription"]) {
  assert.match(plist, new RegExp(`<key>${key}</key>\\s*<string>[^<]{20,}</string>`), `${key} has a usage string`);
}
assert.doesNotMatch(plist, /CFBundleIdentifier/, "the identifier comes from tauri.conf.json only");

// Windows: a per-user NSIS install puts the AUMID shortcut in the user's Start menu without
// UAC; the MSI's shortcut carries the same System.AppUserModel.ID (tauri-bundler templates).
assert.equal(bundle.windows.nsis.installMode, "currentUser");
assert.ok(!bundle.windows.certificateThumbprint && !bundle.windows.signCommand, "no signing config in the repo");
assert.ok(!bundle.macOS.signingIdentity, "no signing identity in the repo");

assert.ok(existsSync(join(root, "tools", "build-mac-app.sh")), "the macOS app build script exists");
console.log("bundle-config: ok");
