import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  acquireUpdateLock,
  assertTrustedUrl,
  atomicSwitchCurrent,
  compareSemver,
  createDefaultUpdater,
  listInstalledVersions,
  pruneOldReleases,
  sha256File,
  signManifest,
  SystemUpdater,
  verifyManifestSignature,
  writeUpdateState,
  type ReleaseManifest,
  type ReleaseMetadata,
  type UpdateProvider,
} from './index';

function makeKeypair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return {
    publicPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
    privatePem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };
}

function makeFakeReleaseTarGz(dir: string, version: string): string {
  const stage = path.join(dir, `stage-${version}`);
  mkdirSync(path.join(stage, 'admin', 'apps', 'admin'), { recursive: true });
  mkdirSync(path.join(stage, 'web', 'apps', 'web'), { recursive: true });
  mkdirSync(path.join(stage, 'gateway'), { recursive: true });
  writeFileSync(path.join(stage, 'admin', 'apps', 'admin', 'server.js'), '// admin');
  writeFileSync(path.join(stage, 'web', 'apps', 'web', 'server.js'), '// web');
  writeFileSync(path.join(stage, 'gateway', 'gateway'), 'binary', { mode: 0o755 });
  writeFileSync(path.join(stage, 'admin', 'apps', 'admin', 'run-migrate.mjs'), '');
  writeFileSync(
    path.join(stage, 'meta.json'),
    JSON.stringify({ version, commit: `commit-${version}`, builtAt: new Date().toISOString() }),
  );
  const tarPath = path.join(dir, `cncopy_${version}_linux_amd64.tar.gz`);
  execFileSync('tar', ['-czf', tarPath, '-C', stage, '.']);
  return tarPath;
}

describe('crypto & semver', () => {
  it('compares SemVer versions accurately', () => {
    assert.equal(compareSemver('1.2.0', '1.1.9'), 1);
    assert.equal(compareSemver('v1.2.0', '1.2.0'), 0);
    assert.equal(compareSemver('1.2.0-rc.1', '1.2.0'), -1);
    assert.equal(compareSemver('1.2.0-rc.2', '1.2.0-rc.1'), 1);
  });

  it('verifies Ed25519 manifest signatures and supports key rotation', () => {
    const k1 = makeKeypair();
    const k2 = makeKeypair();
    const manifest: ReleaseManifest = {
      schemaVersion: 1,
      version: '1.2.0',
      channel: 'stable',
      minUpdaterVersion: '1.0.0',
      assets: {
        'linux-amd64': {
          name: 'cncopy_1.2.0_linux_amd64.tar.gz',
          sha256: 'a'.repeat(64),
          size: 1234,
        },
      },
    };
    const sig = signManifest(manifest, k2.privatePem);
    assert.equal(verifyManifestSignature(manifest, sig, [k1.publicPem, k2.publicPem]), true);
    assert.equal(verifyManifestSignature(manifest, sig, [k1.publicPem]), false);
    assert.equal(
      verifyManifestSignature({ ...manifest, version: '1.2.1' }, sig, [k2.publicPem]),
      false,
    );
  });
});

describe('SSRF protection', () => {
  it('allows only HTTPS trusted hosts', () => {
    assert.ok(assertTrustedUrl('https://api.github.com/repos/org/app/releases'));
    assert.ok(assertTrustedUrl('https://objects.githubusercontent.com/file.tar.gz'));
    assert.throws(() => assertTrustedUrl('http://api.github.com/repos/org/app'));
    assert.throws(() => assertTrustedUrl('https://127.0.0.1/evil.tar.gz'));
    assert.throws(() => assertTrustedUrl('https://evil.example.com/file.tar.gz'));
  });
});

describe('runtime lock, symlink switch, and pruning', () => {
  it('counts current and previous first even when a rollback target sorts last', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cncopy-prune-'));
    try {
      for (const name of ['v0.0.1', 'v0.0.1-old', 'v0.0.1-new', 'v0.0.1-rc.1']) {
        const release = path.join(dir, 'releases', name);
        mkdirSync(release, { recursive: true });
        const version = name.endsWith('rc.1') ? '0.0.1-rc.1' : '0.0.1';
        writeFileSync(path.join(release, 'meta.json'), JSON.stringify({ version }));
      }
      atomicSwitchCurrent(dir, 'v0.0.1-rc.1');
      atomicSwitchCurrent(dir, 'v0.0.1-new');
      assert.equal(pruneOldReleases(dir, 3).length, 1);
      assert.equal(listInstalledVersions(dir).length, 3);
      assert.equal(pruneOldReleases(dir, 2).length, 1);
      const kept = listInstalledVersions(dir);
      assert.equal(kept.length, 2);
      assert.equal(kept.find((v) => v.isCurrent)?.dirName, 'v0.0.1-new');
      assert.equal(kept.find((v) => v.isPrevious)?.dirName, 'v0.0.1-rc.1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces exclusive lock and atomically switches/prunes releases', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cncopy-runtime-'));
    try {
      const lock = acquireUpdateLock(dir);
      assert.throws(() => acquireUpdateLock(dir), /in progress/);
      lock.release();

      for (const v of ['1.0.0', '1.1.0', '1.2.0', '1.3.0']) {
        const relDir = path.join(dir, 'releases', `v${v}`);
        mkdirSync(path.join(relDir, 'admin', 'apps', 'admin'), { recursive: true });
        mkdirSync(path.join(relDir, 'web', 'apps', 'web'), { recursive: true });
        writeFileSync(path.join(relDir, 'admin', 'apps', 'admin', 'server.js'), '');
        writeFileSync(path.join(relDir, 'web', 'apps', 'web', 'server.js'), '');
        writeFileSync(path.join(relDir, 'meta.json'), JSON.stringify({ version: v }));
      }

      atomicSwitchCurrent(dir, 'v1.2.0');
      atomicSwitchCurrent(dir, 'v1.3.0');
      assert.equal(readlinkSync(path.join(dir, 'current')), 'releases/v1.3.0');
      assert.equal(readlinkSync(path.join(dir, 'previous')), 'releases/v1.2.0');

      const removed = pruneOldReleases(dir, 3);
      assert.deepEqual(removed, ['v1.0.0']);
      const remaining = listInstalledVersions(dir).map((v) => v.version);
      assert.deepEqual(remaining, ['1.3.0', '1.2.0', '1.1.0']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('SystemUpdater end-to-end apply and rollback', () => {
  it('verifies signature + sha256, backs up, migrates, switches, and rolls back', async () => {
    const root = mkdtempSync(path.join(tmpdir(), 'cncopy-updater-e2e-'));
    try {
      const runtimeDir = path.join(root, 'runtime');
      const remoteDir = path.join(root, 'remote');
      mkdirSync(remoteDir, { recursive: true });

      // Use the exact image initializer, including a first install with no gateway profile.
      const init = path.join(root, 'init-runtime.mjs');
      copyFileSync(fileURLToPath(new URL('../../../deploy/runtime/init-runtime.mjs', import.meta.url)), init);
      const bootstrap = path.join(root, 'bootstrap');
      mkdirSync(bootstrap);
      execFileSync('tar', ['-xzf', makeFakeReleaseTarGz(root, '1.0.0'), '-C', bootstrap]);
      const boot = (version: string, commit: string) => execFileSync(process.execPath, [init], {
        env: { ...process.env, APP_RUNTIME_DIR: runtimeDir, APP_VERSION: version, APP_COMMIT: commit },
      });
      boot('1.0.0', 'abc123');
      assert.ok(existsSync(path.join(runtimeDir, 'current', 'gateway', 'gateway')));

      const { publicPem, privatePem } = makeKeypair();
      const tarPath = makeFakeReleaseTarGz(remoteDir, '1.2.0');
      const tarSha = await sha256File(tarPath);
      const manifest: ReleaseManifest = {
        schemaVersion: 1,
        version: '1.2.0',
        channel: 'stable',
        minUpdaterVersion: '1.0.0',
        assets: {
          'linux-amd64': {
            name: path.basename(tarPath),
            sha256: tarSha,
            size: 1024,
          },
        },
      };
      const manifestPath = path.join(remoteDir, 'manifest.json');
      const sigPath = path.join(remoteDir, 'manifest.json.sig');
      writeFileSync(manifestPath, JSON.stringify(manifest));
      writeFileSync(sigPath, signManifest(manifest, privatePem));

      const releaseMeta: ReleaseMetadata = {
        version: '1.2.0',
        tag: 'v1.2.0',
        name: 'v1.2.0',
        notes: 'Release notes',
        publishedAt: new Date().toISOString(),
        prerelease: false,
        assets: [
          { name: 'manifest.json', size: 100, downloadUrl: manifestPath },
          { name: 'manifest.json.sig', size: 100, downloadUrl: sigPath },
          { name: path.basename(tarPath), size: 1024, downloadUrl: tarPath },
        ],
      };

      const fakeProvider: UpdateProvider = {
        getLatestRelease: async () => releaseMeta,
        getRelease: async () => releaseMeta,
        downloadAsset: async (src, dest) => {
          copyFileSync(src, dest);
        },
      };

      let restarted = 0;
      let migratedDir = '';
      let compatible = false;
      const updater = new SystemUpdater({
        checkRollbackDatabase: async () => ({
          compatible, reason: compatible ? '' : 'schema mismatch', snapshot: null, snapshotError: 'no backup',
        }),
        runtimeDir,
        currentVersion: '1.0.0',
        currentCommit: 'abc123',
        platform: 'linux-amd64',
        publicKeysPem: [publicPem],
        provider: fakeProvider,
        onRestartRequested: () => {
          restarted += 1;
        },
        backupDatabase: async (ver) => `/data/backups/pre-update-v${ver}.db`,
        runReleaseMigrations: async (dir) => {
          migratedDir = dir;
        },
      });

      const check = await updater.checkForUpdate();
      assert.equal(check.updateAvailable, true);
      assert.equal(check.latestVersion, '1.2.0');

      const task = await updater.startApplyUpdate('1.2.0', { waitForCompletion: true });
      assert.equal(task.status, 'restarting', task.error ?? 'expected restarting status');
      assert.equal(restarted, 1);
      assert.ok(migratedDir.endsWith('releases/v1.2.0'));
      assert.equal(readlinkSync(path.join(runtimeDir, 'current')), 'releases/v1.2.0');
      assert.equal(readlinkSync(path.join(runtimeDir, 'previous')), 'releases/v1.0.0');
      assert.ok(existsSync(path.join(runtimeDir, 'releases', 'v1.2.0', 'gateway', 'gateway')));

      boot('1.0.0', 'abc123');
      assert.equal(readlinkSync(path.join(runtimeDir, 'current')), 'releases/v1.2.0');

      // Rollback to v1.0.0
      await assert.rejects(updater.startRollback('1.0.0'), /in progress/);
      writeUpdateState(runtimeDir, { ...updater.getStatus(), task: { ...task, status: 'completed' } });
      await assert.rejects(updater.startRollback('1.0.0'), /schema mismatch/);
      await assert.rejects(updater.startRollback('1.0.0', 'f'.repeat(64)), /快照/);
      assert.equal(readlinkSync(path.join(runtimeDir, 'current')), 'releases/v1.2.0');
      compatible = true;
      const rb = await updater.startRollback('1.0.0');
      assert.equal(rb.status, 'restarting');
      assert.equal(restarted, 2);
      boot('1.0.0', 'abc123');
      assert.equal(readlinkSync(path.join(runtimeDir, 'current')), 'releases/v1.0.0');
      boot('2.0.0', 'new');
      assert.equal(updater.getStatus().currentVersion, '2.0.0');
      assert.equal(readlinkSync(path.join(runtimeDir, 'current')), 'releases/v2.0.0');
      boot('2.0.0', 'rebuild');
      assert.equal(updater.listVersions().find((v) => v.isCurrent)?.commit, 'rebuild');
      assert.equal(updater.getStatus().generation, 4);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('prefers runtime/current/meta.json version over ENV APP_VERSION', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'cncopy-updater-ver-'));
    const prevVersion = process.env.APP_VERSION;
    const prevRuntimeDir = process.env.APP_RUNTIME_DIR;
    const prevRelease = process.env.CNCOPY_RELEASE_DIR;
    try {
      const relDir = path.join(root, 'releases', 'v1.2.3');
      mkdirSync(relDir, { recursive: true });
      writeFileSync(
        path.join(relDir, 'meta.json'),
        JSON.stringify({ version: '1.2.3', commit: 'newcommit' }),
      );
      atomicSwitchCurrent(root, 'v1.2.3');

      process.env.APP_VERSION = '1.0.0';
      process.env.APP_RUNTIME_DIR = root;
      const cfg = createDefaultUpdater();
      assert.equal(cfg.currentVersion, '1.2.3');
      assert.equal(cfg.currentCommit, 'newcommit');

      // During cutover an old process must keep reporting its own launch directory.
      process.env.CNCOPY_RELEASE_DIR = relDir;
      const next = path.join(root, 'releases', 'v1.2.4');
      mkdirSync(next);
      writeFileSync(path.join(next, 'meta.json'), JSON.stringify({ version: '1.2.4', commit: 'next' }));
      atomicSwitchCurrent(root, 'v1.2.4');
      assert.equal(createDefaultUpdater().currentVersion, '1.2.3');
    } finally {
      if (prevVersion === undefined) delete process.env.APP_VERSION;
      else process.env.APP_VERSION = prevVersion;
      if (prevRelease === undefined) delete process.env.CNCOPY_RELEASE_DIR;
      else process.env.CNCOPY_RELEASE_DIR = prevRelease;
      if (prevRuntimeDir === undefined) delete process.env.APP_RUNTIME_DIR;
      else process.env.APP_RUNTIME_DIR = prevRuntimeDir;
      rmSync(root, { recursive: true, force: true });
    }
  });
});
