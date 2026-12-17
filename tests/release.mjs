import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { manifest, validate, windowsConfig } from '../tools/release.mjs';

const version = '0.1.0';
const cargo = 'version = "0.1.0"';
const key = Buffer.alloc(42).toString('base64');
const config = { version, plugins: { updater: {
  pubkey: Buffer.from('untrusted comment: fixture\n' + key).toString('base64'),
} } };
const names = ['x64-setup.exe', 'x64_en-US.msi', 'aarch64.app.tar.gz', 'x86_64.app.tar.gz'];
const files = [...names, ...names.map(n => n + '.sig'), 'aarch64.dmg', 'x86_64.dmg']
  .map(n => 'Century_0.1.0_' + n);
const sign = name => 'signature for ' + name;

test('only the initial Windows release can replace higher-version dev builds', () => {
  const base = JSON.parse(readFileSync(new URL('../src-tauri/tauri.conf.json', import.meta.url)));
  assert.equal(base.bundle.windows.allowDowngrades, false);
  assert.equal(windowsConfig('v0.1.0').bundle.windows.allowDowngrades, true);
  for (const tag of ['v0.1.1', 'v0.1.0-beta', 'v1.0.0', undefined]) {
    assert.equal(windowsConfig(tag).bundle.windows.allowDowngrades, false);
  }
});

test('tag and package version must match and a nonempty key must be valid', () => {
  assert.equal(validate('v0.1.0', config, cargo), key);
  assert.throws(() => validate('v0.1.1', config, cargo));
  assert.throws(() => validate('v0.1.0', config, 'version = "0.8.1"'));
  assert.throws(() => validate('v0.1.0', {version, plugins:{updater:{pubkey:'broken'}}}, cargo));
});

test('an empty key requires exactly four installers and produces no update manifest', () => {
  const empty = { version, plugins: { updater: { pubkey: '' } } };
  assert.throws(() => validate('v0.1.1', empty, cargo));
  const mode = validate('v0.1.0', empty, cargo);
  assert.equal(mode, null);
  const installers = files.filter(f => /\.(exe|msi|dmg)$/.test(f));
  assert.equal(manifest(version, installers, mode), null);
  for (const file of installers) assert.throws(() => manifest(version, installers.filter(f => f !== file), mode));
  for (const extra of [files[2], files[4], 'latest.json']) {
    assert.throws(() => manifest(version, [...installers, extra], mode));
  }
});

test('a later release cannot silently publish without an updater key', () => {
  const version = '0.1.1';
  const cargo = `version = "${version}"`;
  const unsigned = { version, plugins: { updater: { pubkey: '' } } };
  assert.throws(() => validate(`v${version}`, unsigned, cargo), /public key is required/);
  assert.equal(validate(`v${version}`, { ...config, version }, cargo), key);
});

test('installer formats and architectures use matching signed assets', () => {
  const { platforms, notes } = manifest(version, files, sign);
  assert.match(notes, /0\.8\.x/);
  for (const [i, target] of ['windows-x86_64-nsis','windows-x86_64-msi','darwin-aarch64','darwin-x86_64'].entries()) {
    assert.equal(platforms[target].signature, sign(files[i]));
    assert.equal(platforms[target].url, 'https://github.com/KJ-AIML/century/releases/download/v0.1.0/' + files[i]);
  }
  assert.equal(platforms['windows-x86_64'], platforms['windows-x86_64-nsis']);
});

test('missing or unexpected assets block the draft', () => {
  for (const file of files) assert.throws(() => manifest(version, files.filter(f => f !== file), sign));
  assert.throws(() => manifest(version, [...files, 'unexpected.txt'], sign));
});
