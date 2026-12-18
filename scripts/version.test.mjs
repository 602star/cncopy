import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { URL } from 'node:url';

test('workspace version, untagged commit, release tag and explicit image version', (t) => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'cncopy-version-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  for (const dir of ['apps/web', 'packages', 'workers', 'scripts']) {
    mkdirSync(path.join(cwd, dir), { recursive: true });
  }
  copyFileSync(new URL('version.mjs', import.meta.url), path.join(cwd, 'scripts/version.mjs'));
  writeFileSync(path.join(cwd, 'package.json'), '{"version": "1.2.3"}');
  writeFileSync(path.join(cwd, 'apps/web/package.json'), '{"version": "1.1.0"}');
  const run = (cmd, args, env = {}) =>
    execFileSync(cmd, args, {
      cwd,
      encoding: 'utf8',
      stdio: 'pipe',
      env: { ...process.env, APP_VERSION: '', APP_COMMIT: '', GITHUB_REF_TYPE: '', ...env },
    }).trim();
  const info = (...args) => run(process.execPath, ['scripts/version.mjs', ...args]);
  assert.throws(() => info(), /version differs/);
  assert.deepEqual(JSON.parse(info('--sync')), { version: '1.2.3', commit: 'dev' });
  assert.throws(() => info('--release', 'v1.0.0'), /Release must match package.json/);
  assert.throws(() => info('--release', 'v1.0'), /Invalid release version/);
  assert.throws(
    () =>
      run(process.execPath, ['scripts/version.mjs', '--release', '1.0.0'], {
        GITHUB_REF_TYPE: 'tag',
        GITHUB_REF_NAME: 'v1.0.1',
      }),
    /Release must match the Git tag/,
  );
  assert.equal(info('--release', 'v1.2.3'), '1.2.3');
  run('git', ['init', '-q']);
  run('git', [
    '-c',
    'user.name=Test',
    '-c',
    'user.email=test@example.org',
    '-c',
    'commit.gpgsign=false',
    'commit',
    '-qm',
    'fixture',
    '--allow-empty',
  ]);
  const commit = run('git', ['rev-parse', 'HEAD']);
  const local = JSON.parse(info());
  assert.equal(local.version, '1.2.3');
  assert.equal(local.commit, commit);
  run('git', ['-c', 'tag.gpgsign=false', 'tag', 'v1.2.3']);
  assert.deepEqual(JSON.parse(info()), { version: '1.2.3', commit });
  assert.deepEqual(
    JSON.parse(
      run(process.execPath, ['scripts/version.mjs'], {
        APP_VERSION: 'v2.0.0-rc.1',
        APP_COMMIT: 'image',
      }),
    ),
    { version: '2.0.0-rc.1', commit: 'image' },
  );
});
