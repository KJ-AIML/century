import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const read = path => readFileSync(path, 'utf8').trim();
const decode = encoded => Buffer.from(encoded, 'base64').toString('utf8');

export function windowsConfig(tag) {
  return { bundle: { windows: { allowDowngrades: tag === 'v0.1.0' } } };
}

export function validate(tag, config, cargo) {
  assert.match(config.version, /^\d+\.\d+\.\d+$/);
  assert.equal(tag, 'v' + config.version);
  assert.equal(cargo.match(/^version = "([^"]+)"/m)?.[1], config.version);
  if (config.plugins.updater.pubkey === '') {
    assert.equal(tag, 'v0.1.0', 'A Tauri updater public key is required for releases after v0.1.0');
    return null;
  }
  const key = decode(config.plugins.updater.pubkey).split(/\r?\n/)[1];
  assert.equal(Buffer.from(key || '', 'base64').length, 42, 'Invalid Tauri updater public key');
  return key;
}

export function manifest(version, files, signature) {
  const base = 'Century_' + version + '_';
  const expected = [
    base + 'x64-setup.exe', base + 'x64_en-US.msi',
    base + 'aarch64.app.tar.gz', base + 'x86_64.app.tar.gz',
  ];
  const assets = [expected[0], expected[1], base + 'aarch64.dmg', base + 'x86_64.dmg'];
  if (signature !== null) assets.push(...expected.slice(2), ...expected.map(name => name + '.sig'));
  assert.deepEqual([...files].sort(), assets.sort(), 'Unexpected or missing release assets');
  if (signature === null) return null;
  const [nsis, msi, arm, intel] = expected.map(name => ({
    url: 'https://github.com/KJ-AIML/century/releases/download/v' + version + '/' + name,
    signature: signature(name),
  }));
  return {
    version,
    notes: version === '0.1.0'
      ? 'If you have a dev build (0.8.x), the installer replaces it; auto-update starts from 0.1.0.'
      : 'Century ' + version,
    pub_date: new Date().toISOString(),
    platforms: {
      'windows-x86_64': nsis,
      'windows-x86_64-nsis': nsis,
      'windows-x86_64-msi': msi,
      'darwin-aarch64': arm,
      'darwin-x86_64': intel,
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = JSON.parse(read('src-tauri/tauri.conf.json'));
  const key = validate(process.env.GITHUB_REF_NAME, config, read('src-tauri/Cargo.toml'));
  if (process.argv[2] === 'validate' && process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, 'signed=' + Boolean(key) + '\n');
  }
  if (process.argv[2] === 'windows-config') {
    writeFileSync(join(process.env.RUNNER_TEMP, 'build.json'), JSON.stringify(windowsConfig(process.env.GITHUB_REF_NAME)));
  }
  if (process.argv[2] === 'manifest') {
    const data = manifest(config.version, readdirSync('out'), key === null ? null : name => {
      const sig = join(process.env.RUNNER_TEMP, 'update.minisig');
      const encoded = read('out/' + name + '.sig');
      const decoded = decode(encoded);
      const comment = decoded.split(/\r?\n/)[2];
      assert.ok(comment.split('\t').includes('version:' + config.version));
      writeFileSync(sig, decoded);
      execFileSync('minisign', ['-Vm', 'out/' + name, '-P', key, '-x', sig]);
      return encoded;
    });
    if (data) writeFileSync('out/latest.json', JSON.stringify(data, null, 2));
    const notes = data?.notes ?? (config.version === '0.1.0' ? 'The installer replaces 0.8.x dev builds. ' : '') +
      'Updates are off in this build. Install the next version manually.';
    writeFileSync('release-notes.md', notes + '\n\nWindows users should choose the NSIS setup executable for a per-user install. macOS builds are ad-hoc signed and have no Apple notarization. Windows binaries have no Authenticode signature.\n');
  }
}
