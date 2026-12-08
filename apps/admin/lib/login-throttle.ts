import { SETTINGS_KEYS } from '@cncopy/db';
import { getIntSetting } from './settings';

/**
 * 登录防爆破（V2）：单节点内存滑动窗口。
 *
 * 阈值与锁定时长由 settings 表（auth.login_max_attempts /
 * auth.login_lockout_minutes）决定；多节点防爆破需外置共享存储，
 * 列为已知边界（见计划风险）。
 */

interface ThrottleEntry {
  failures: number[];
  lockedUntil: number;
  lastTouched: number;
}

const MAX_STORE_ENTRIES = 10_000;
const STORE = new Map<string, ThrottleEntry>();

function pruneStore(now: number, maxAgeMs: number): void {
  for (const [k, entry] of STORE) {
    const expiredLock = entry.lockedUntil > 0 && entry.lockedUntil <= now;
    const stale = now - entry.lastTouched > maxAgeMs;
    if ((expiredLock && entry.failures.length === 0) || stale) {
      STORE.delete(k);
    }
  }
  while (STORE.size >= MAX_STORE_ENTRIES) {
    const oldest = STORE.keys().next().value;
    if (oldest === undefined) break;
    STORE.delete(oldest);
  }
}

export interface ThrottleConfig {
  maxAttempts: number;
  lockoutMs: number;
}

export async function getThrottleConfig(): Promise<ThrottleConfig> {
  const maxAttempts = await getIntSetting(SETTINGS_KEYS.LOGIN_MAX_ATTEMPTS);
  const lockoutMinutes = await getIntSetting(SETTINGS_KEYS.LOGIN_LOCKOUT_MINUTES);
  return {
    maxAttempts: maxAttempts > 0 ? maxAttempts : 5,
    lockoutMs: (lockoutMinutes > 0 ? lockoutMinutes : 15) * 60 * 1000,
  };
}

/** 若该 IP 处于锁定，返回剩余秒数；否则返回 null。 */
export function checkLocked(ip: string): number | null {
  const entry = STORE.get(ip);
  if (!entry || !entry.lockedUntil) return null;
  const remaining = entry.lockedUntil - Date.now();
  if (remaining <= 0) {
    entry.lockedUntil = 0;
    if (entry.failures.length === 0) STORE.delete(ip);
    return null;
  }
  return Math.ceil(remaining / 1000);
}

/**
 * 记录一次失败。返回是否因达到阈值而触发锁定。
 */
export function recordLoginFailure(ip: string, maxAttempts: number, lockoutMs: number): boolean {
  const now = Date.now();
  if (STORE.size >= MAX_STORE_ENTRIES) {
    pruneStore(now, Math.max(lockoutMs, 3_600_000));
  }
  let entry = STORE.get(ip);
  if (!entry) {
    entry = { failures: [], lockedUntil: 0, lastTouched: now };
    STORE.set(ip, entry);
  }
  entry.lastTouched = now;
  entry.failures = entry.failures.filter((t) => now - t < lockoutMs);
  entry.failures.push(now);

  if (entry.failures.length >= maxAttempts) {
    entry.lockedUntil = now + lockoutMs;
    entry.failures = [];
    return true;
  }
  return false;
}

/** 登录成功后清空该 IP 的失败计数与锁定。 */
export function recordLoginSuccess(ip: string): void {
  STORE.delete(ip);
}

/** 测试/管理用：清空单个或全部计数。 */
export function resetThrottle(ip?: string): void {
  if (ip) STORE.delete(ip);
  else STORE.clear();
}
