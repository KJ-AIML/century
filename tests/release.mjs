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

test('tag, package version and public key are required', () => {
  assert.equal(validate('v0.1.0', config, cargo), key);
  assert.throws(() => validate('v0.1.1', config, cargo));
  assert.throws(() => validate('v0.1.0', config, 'version = "0.8.1"'));
  assert.throws(() => validate('v0.1.0', {version, plugins:{updater:{pubkey:''}}}, cargo));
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
