import { getBuildInfo } from '@cncopy/shared/build-info';
import crypto from 'node:crypto';
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import type { InstalledVersionInfo, UpdateRuntimeState } from './types';
import { compareSemver, normalizeVersion, parseSemver } from './crypto';

const LOCK_FILENAME = 'update.lock';
const STATE_FILENAME = 'update-state.json';
const LOCK_STALE_MS = 30 * 60 * 1000; // 30 分钟视为异常遗留锁

export interface UpdateLockHandle {
  lockPath: string;
  release: () => void;
}

export function ensureRuntimeLayout(runtimeDir: string): void {
  mkdirSync(path.join(runtimeDir, 'releases'), { recursive: true });
  mkdirSync(path.join(runtimeDir, 'tmp'), { recursive: true });
}

/**
 * 获取独占更新锁（原子 O_EXCL 文件锁），防止并发更新/回滚。
 */
export function acquireUpdateLock(runtimeDir: string): UpdateLockHandle {
  ensureRuntimeLayout(runtimeDir);
  const lockPath = path.join(runtimeDir, LOCK_FILENAME);
  const payload = JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() });

  const tryCreate = (): number => {
    const fd = openSync(lockPath, 'wx', 0o600);
    writeFileSync(fd, payload, 'utf8');
    return fd;
  };

  let fd: number;
  try {
    fd = tryCreate();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    // 检查是否为陈旧遗留锁
    let stale = false;
    try {
      const stat = lstatSync(lockPath);
      if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) stale = true;
    } catch {
      stale = true;
    }
    if (!stale) {
      throw new Error('Another update or rollback task is currently in progress');
    }
    try {
      unlinkSync(lockPath);
    } catch {
      // ignore
    }
    fd = tryCreate();
  }

  closeSync(fd);
  let released = false;
  return {
    lockPath,
    release: () => {
      if (released) return;
      released = true;
      try {
        unlinkSync(lockPath);
      } catch {
        // ignore
      }
    },
  };
}

export function readUpdateState(runtimeDir: string, fallbackVersion = getBuildInfo(runtimeDir).version): UpdateRuntimeState {
  const statePath = path.join(runtimeDir, STATE_FILENAME);
  if (!existsSync(statePath)) {
    return {
      schemaVersion: 1,
      currentVersion: normalizeVersion(fallbackVersion),
      generation: 0,
      crashCount: 0,
    };
  }
  try {
    const raw = JSON.parse(readFileSync(statePath, 'utf8')) as Partial<UpdateRuntimeState>;
    return {
      schemaVersion: 1,
      currentVersion: normalizeVersion(raw.currentVersion ?? fallbackVersion),
      previousVersion: raw.previousVersion,
      pendingVersion: raw.pendingVersion,
      generation: typeof raw.generation === 'number' ? raw.generation : 0,
      crashCount: typeof raw.crashCount === 'number' ? raw.crashCount : 0,
      lastBootAt: raw.lastBootAt,
      autoRolledBackFrom: raw.autoRolledBackFrom,
      task: raw.task,
    };
  } catch {
    return {
      schemaVersion: 1,
      currentVersion: normalizeVersion(fallbackVersion),
      generation: 0,
      crashCount: 0,
    };
  }
}

/** 原子写入 update-state.json（同目录临时文件 + rename）。 */
export function writeUpdateState(runtimeDir: string, state: UpdateRuntimeState): void {
  ensureRuntimeLayout(runtimeDir);
  const statePath = path.join(runtimeDir, STATE_FILENAME);
  const tmpPath = path.join(runtimeDir, `${STATE_FILENAME}.tmp.${process.pid}.${crypto.randomUUID()}`);
  writeFileSync(tmpPath, JSON.stringify(state, null, 2) + '\n', 'utf8');
  renameSync(tmpPath, statePath);
}

function readSymlinkTarget(linkPath: string): string | null {
  try {
    if (!lstatSync(linkPath).isSymbolicLink()) return null;
    return readlinkSync(linkPath);
  } catch {
    return null;
  }
}

function atomicSymlink(target: string, linkPath: string): void {
  const tmpLink = `${linkPath}.tmp.${process.pid}.${crypto.randomUUID()}`;
  symlinkSync(target, tmpLink);
  renameSync(tmpLink, linkPath);
}

/**
 * 原子切换 current 软链指向 releases/<releaseDirName>，并同步更新 previous 软链。
 */
export function atomicSwitchCurrent(runtimeDir: string, releaseDirName: string): {
  previousDirName: string | null;
} {
  const targetDir = path.join(runtimeDir, 'releases', releaseDirName);
  if (!existsSync(targetDir)) {
    throw new Error(`Release directory does not exist: ${targetDir}`);
  }

  const currentLink = path.join(runtimeDir, 'current');
  const previousLink = path.join(runtimeDir, 'previous');
  const prevTarget = readSymlinkTarget(currentLink);
  const prevDirName = prevTarget ? path.basename(prevTarget) : null;

  if (prevDirName && prevDirName !== releaseDirName) {
    atomicSymlink(`releases/${prevDirName}`, previousLink);
  }
  atomicSymlink(`releases/${releaseDirName}`, currentLink);

  return { previousDirName: prevDirName };
}

export function listInstalledVersions(runtimeDir: string): InstalledVersionInfo[] {
  const releasesDir = path.join(runtimeDir, 'releases');
  if (!existsSync(releasesDir)) return [];

  const currentTarget = readSymlinkTarget(path.join(runtimeDir, 'current'));
  const previousTarget = readSymlinkTarget(path.join(runtimeDir, 'previous'));
  const currentName = currentTarget ? path.basename(currentTarget) : null;
  const previousName = previousTarget ? path.basename(previousTarget) : null;

  const entries = readdirSync(releasesDir, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d): InstalledVersionInfo => {
      const fullDir = path.join(releasesDir, d.name);
      let meta: { version?: string; commit?: string; builtAt?: string } = {};
      const metaPath = path.join(fullDir, 'meta.json');
      if (existsSync(metaPath)) {
        try {
          meta = JSON.parse(readFileSync(metaPath, 'utf8'));
        } catch {
          // ignore
        }
      }
      return {
        version: normalizeVersion(meta.version ?? d.name),
        dirName: d.name,
        isCurrent: d.name === currentName,
        isPrevious: d.name === previousName,
        installedAt: meta.builtAt,
        commit: meta.commit,
        hasWeb: existsSync(path.join(fullDir, 'web', 'apps', 'web', 'server.js')),
        hasAdmin: existsSync(path.join(fullDir, 'admin', 'apps', 'admin', 'server.js')),
        hasGateway: existsSync(path.join(fullDir, 'gateway', 'gateway')),
      };
    });

  return entries.sort((a, b) => {
    if (parseSemver(a.version) && parseSemver(b.version)) {
      return compareSemver(b.version, a.version);
    }
    return b.dirName.localeCompare(a.dirName);
  });
}

/**
 * 保留最近 keepCount 个版本，绝不删除 current 或 previous 指向的版本。
 */
export function pruneOldReleases(runtimeDir: string, keepCount = 3): string[] {
  const installed = listInstalledVersions(runtimeDir);
  const removed: string[] = [];
  // 回滚目标可能是排序最后的预发布版，先为保护目录预留名额。
  let kept = installed.filter((item) => item.isCurrent || item.isPrevious).length;

  for (const item of installed) {
    if (item.isCurrent || item.isPrevious) continue;
    if (kept < keepCount) {
      kept += 1;
      continue;
    }
    const dirPath = path.join(runtimeDir, 'releases', item.dirName);
    rmSync(dirPath, { recursive: true, force: true });
    removed.push(item.dirName);
  }
  return removed;
}
