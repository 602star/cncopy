import { Buffer } from 'node:buffer';
import console from 'node:console';
import { buildInfo } from './version.mjs';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';

/**
 * 打包发布压缩包（含 admin standalone + web standalone + 可选 gateway 二进制），
 * 生成 manifest.json，并在提供 UPDATE_SIGNING_PRIVATE_KEY 时输出 Ed25519 签名 manifest.json.sig。
 *
 * 用法：
 *   node scripts/pack-release.mjs \
 *     --version 1.2.0 \
 *     --platform linux-amd64 \
 *     --out-dir dist-release \
 *     [--gateway apps/download-gateway/bin/gateway] \
 *     [--channel stable]
 */

function argValue(flag, fallback = '') {
  const i = process.argv.indexOf(flag);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).sort()) {
      if (value[k] !== undefined) out[k] = sortDeep(value[k]);
    }
    return out;
  }
  return value;
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const s = createReadStream(filePath);
    s.on('data', (chunk) => hash.update(chunk));
    s.on('end', () => resolve(hash.digest('hex')));
    s.on('error', reject);
  });
}

const root = fileURLToPath(new URL('../', import.meta.url));
const rawVersion = argValue('--version', process.env.RELEASE_VERSION || '');
if (!rawVersion) {
  throw new Error('Missing --version (e.g. --version 1.2.0)');
}
const version = rawVersion.trim().replace(/^v/, '');
const platform = argValue('--platform', 'linux-amd64');
const channel = argValue('--channel', 'stable');
const outDir = path.resolve(root, argValue('--out-dir', 'dist-release'));
const gatewayBin = argValue('--gateway', '');
const commit = argValue('--commit', process.env.GITHUB_SHA || buildInfo().commit);

const webStandalone = path.join(root, 'apps', 'web', '.next', 'standalone');
const adminStandalone = path.join(root, 'apps', 'admin', '.next', 'standalone');

if (!existsSync(path.join(webStandalone, 'apps', 'web', 'server.js'))) {
  throw new Error('Missing web standalone build. Run `pnpm --filter @cncopy/web build && node scripts/prepare-standalone.mjs web` first.');
}
if (!existsSync(path.join(adminStandalone, 'apps', 'admin', 'server.js'))) {
  throw new Error('Missing admin standalone build. Run `pnpm --filter @cncopy/admin build && node scripts/prepare-standalone.mjs admin` first.');
}

mkdirSync(outDir, { recursive: true });
const stageDir = path.join(outDir, `.stage-${version}-${platform}`);
rmSync(stageDir, { recursive: true, force: true });
mkdirSync(stageDir, { recursive: true });

try {
  // 保留 pnpm standalone 内的相对软链（verbatimSymlinks: true），避免 Node.js cpSync
  // 在 Linux/Alpine 下把相对软链改写成构建机绝对路径（/workspace/...）从而触发解压安全拦截，
  // 同时避免 dereference 导致 node_modules 体积膨胀。
  cpSync(webStandalone, path.join(stageDir, 'web'), { recursive: true, verbatimSymlinks: true });
  cpSync(adminStandalone, path.join(stageDir, 'admin'), { recursive: true, verbatimSymlinks: true });

  if (gatewayBin) {
    const resolvedGateway = path.resolve(root, gatewayBin);
    if (!existsSync(resolvedGateway)) {
      throw new Error(`Gateway binary not found: ${resolvedGateway}`);
    }
    mkdirSync(path.join(stageDir, 'gateway'), { recursive: true });
    cpSync(resolvedGateway, path.join(stageDir, 'gateway', 'gateway'));
  }

  writeFileSync(
    path.join(stageDir, 'meta.json'),
    JSON.stringify(
      {
        version,
        commit,
        platform,
        channel,
        builtAt: new Date().toISOString(),
      },
      null,
      2,
    ) + '\n',
  );

  const archiveName = `cncopy_${version}_${platform.replace('-', '_')}.tar.gz`;
  const archivePath = path.join(outDir, archiveName);
  execFileSync('tar', ['-czf', archivePath, '-C', stageDir, '.']);

  const sha256 = await sha256File(archivePath);
  const size = statSync(archivePath).size;

  const manifestPath = path.join(outDir, 'manifest.json');
  let manifest = {
    schemaVersion: 1,
    version,
    channel,
    minUpdaterVersion: '1.0.0',
    publishedAt: new Date().toISOString(),
    commit,
    assets: {},
  };
  if (existsSync(manifestPath)) {
    try {
      const existing = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (existing.version === version && existing.commit === commit && existing.channel === channel) {
        manifest = existing;
      }
    } catch {
      // overwrite invalid manifest
    }
  }
  manifest.assets[platform] = { name: archiveName, sha256, size };

  const canonical = JSON.stringify(sortDeep(manifest));
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  const privKey = (process.env.UPDATE_SIGNING_PRIVATE_KEY ?? '').trim();
  if (process.argv.includes('--require-signature') && !privKey) {
    throw new Error('Missing UPDATE_SIGNING_PRIVATE_KEY, refusing to publish an unsigned update');
  }
  if (privKey) {
    const sig = crypto
      .sign(null, Buffer.from(canonical, 'utf8'), privKey.replace(/\\n/g, '\n'))
      .toString('base64');
    if (process.argv.includes('--require-signature')) {
      const publicKey = readFileSync(path.join(root, 'deploy/runtime/update-public-key.pem'));
      if (!crypto.verify(null, Buffer.from(canonical), publicKey, Buffer.from(sig, 'base64'))) {
        throw new Error('Release signing key does not match the Admin image public key');
      }
    }
    writeFileSync(path.join(outDir, 'manifest.json.sig'), sig + '\n');
    console.log(`[pack-release] Signed manifest.json -> manifest.json.sig`);
  } else {
    console.log('[pack-release] UPDATE_SIGNING_PRIVATE_KEY not set; skipped signing.');
  }

  console.log(`[pack-release] Built ${archiveName} (${size} bytes, sha256=${sha256})`);
} finally {
  rmSync(stageDir, { recursive: true, force: true });
}
