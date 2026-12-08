import crypto from 'node:crypto';
import { createReadStream } from 'node:fs';
import type { PlatformKey, ReleaseManifest } from './types';

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

const SEMVER_RE =
  /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/, '');
}

export function parseSemver(raw: string): ParsedSemver | null {
  const match = SEMVER_RE.exec(raw.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
  };
}

/**
 * 标准 SemVer 比较：返回 -1 (a < b), 0 (a == b), 1 (a > b)。
 */
export function compareSemver(aRaw: string, bRaw: string): number {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) {
    throw new Error(`Invalid SemVer comparison: "${aRaw}" vs "${bRaw}"`);
  }
  if (a.major !== b.major) return a.major > b.major ? 1 : -1;
  if (a.minor !== b.minor) return a.minor > b.minor ? 1 : -1;
  if (a.patch !== b.patch) return a.patch > b.patch ? 1 : -1;

  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;

  const len = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const ai = a.prerelease[i];
    const bi = b.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const aNum = /^\d+$/.test(ai);
    const bNum = /^\d+$/.test(bi);
    if (aNum && bNum) return Number(ai) > Number(bi) ? 1 : -1;
    if (aNum) return -1;
    if (bNum) return 1;
    return ai > bi ? 1 : -1;
  }
  return 0;
}

export function detectPlatform(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): PlatformKey {
  if (platform === 'linux' && arch === 'arm64') return 'linux-arm64';
  if (platform === 'linux' && arch === 'x64') return 'linux-amd64';
  // 非 Linux 开发机上默认回退到架构对应的 linux 标识，便于后台展示检查结果
  return arch === 'arm64' ? 'linux-arm64' : 'linux-amd64';
}

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) sorted[key] = sortDeep(v);
    }
    return sorted;
  }
  return value;
}

/** 规范化 JSON 序列化，确保签名与验签字节完全一致。 */
export function canonicalizeManifest(manifest: ReleaseManifest): string {
  return JSON.stringify(sortDeep(manifest));
}

export function signManifest(manifest: ReleaseManifest, privateKeyPem: string): string {
  const payload = Buffer.from(canonicalizeManifest(manifest), 'utf8');
  const signature = crypto.sign(null, payload, privateKeyPem);
  return signature.toString('base64');
}

/**
 * 使用一组可信 Ed25519 公钥（支持密钥轮换）验证清单签名。
 */
export function verifyManifestSignature(
  manifest: ReleaseManifest,
  signatureBase64: string,
  publicKeysPem: string[],
): boolean {
  if (!publicKeysPem.length || !signatureBase64.trim()) return false;
  const payload = Buffer.from(canonicalizeManifest(manifest), 'utf8');
  let sigBuf: Buffer;
  try {
    sigBuf = Buffer.from(signatureBase64.trim(), 'base64');
  } catch {
    return false;
  }
  if (sigBuf.length === 0) return false;

  for (const pubPem of publicKeysPem) {
    try {
      if (crypto.verify(null, payload, pubPem, sigBuf)) {
        return true;
      }
    } catch {
      // 尝试下一把公钥
    }
  }
  return false;
}

export function sha256File(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}
