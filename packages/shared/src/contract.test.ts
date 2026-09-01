import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MAX_REQUESTS,
  TICKET_TTL_MS,
  hashTicketToken,
} from './ticket';
import { codePrefix, hashCode, normalizeCode, normalizePrefix } from './redeem';
import {
  CacheStatus,
  DistributionType,
  HostType,
  ReleaseStatus,
  SiteStatus,
  TicketStatus,
} from './enums';

/**
 * 跨语言契约测试：读取仓库根 contracts/*.json，断言 TS 实现与 golden 向量、
 * 枚举规范集合一致。契约文件是 TS 与 Go 的唯一事实源；本测试保证改 TS 时不会
 * 静默偏离契约（Go 侧另有对等测试）。
 */

function findRepoRoot(start: string): string {
  let dir = path.resolve(start);
  for (let i = 0; i < 16; i++) {
    if (existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error('找不到仓库根（未发现 pnpm-workspace.yaml）');
}

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = findRepoRoot(here);

function readContract<T>(name: string): T {
  return JSON.parse(readFileSync(path.join(repoRoot, 'contracts', name), 'utf8')) as T;
}

interface TicketContract {
  ttl_ms: number;
  max_requests: number;
  golden_vectors: Array<{ secret: string; token: string; expected_hex: string }>;
}

interface RedeemContract {
  golden_vectors: Array<{ pepper: string; normalized_code: string; expected_hex: string }>;
  normalization_samples: {
    normalizeCode: Array<{ input: string | null; expected: string }>;
    normalizePrefix: Array<{ input: string | null; expected: string }>;
    codePrefix: Array<{ input: string; len: number; expected: string }>;
  };
}

interface EnumsContract {
  enums: Record<string, string[]>;
}

test('contract: ticket 常量与 golden 向量一致', () => {
  const c = readContract<TicketContract>('ticket.json');
  assert.equal(TICKET_TTL_MS, c.ttl_ms, 'TICKET_TTL_MS 与契约 ttl_ms 不一致');
  assert.equal(DEFAULT_MAX_REQUESTS, c.max_requests, 'DEFAULT_MAX_REQUESTS 与契约 max_requests 不一致');

  for (const v of c.golden_vectors) {
    assert.equal(
      hashTicketToken(v.secret, v.token),
      v.expected_hex,
      `hashTicketToken 与 golden 向量不一致: secret=${v.secret}`,
    );
  }
});

test('contract: redeem 哈希与归一化样例一致', () => {
  const c = readContract<RedeemContract>('redeem.json');

  for (const v of c.golden_vectors) {
    assert.equal(
      hashCode(v.pepper, v.normalized_code),
      v.expected_hex,
      `hashCode 与 golden 向量不一致: pepper=${v.pepper}`,
    );
  }

  for (const s of c.normalization_samples.normalizeCode) {
    assert.equal(normalizeCode(s.input), s.expected, `normalizeCode(${JSON.stringify(s.input)})`);
  }
  for (const s of c.normalization_samples.normalizePrefix) {
    assert.equal(normalizePrefix(s.input), s.expected, `normalizePrefix(${JSON.stringify(s.input)})`);
  }
  for (const s of c.normalization_samples.codePrefix) {
    assert.equal(codePrefix(s.input, s.len), s.expected, `codePrefix(${s.input}, ${s.len})`);
  }
});

test('contract: 共享枚举导出值 ⊆ 契约规范集合', () => {
  const c = readContract<EnumsContract>('enums.json');

  const pairs: Array<[string, Record<string, string>]> = [
    ['TicketStatus', TicketStatus],
    ['HostType', HostType],
    ['DistributionType', DistributionType],
    ['ReleaseStatus', ReleaseStatus],
    ['CacheStatus', CacheStatus],
    ['SiteStatus', SiteStatus],
  ];

  for (const [name, obj] of pairs) {
    const canonical = c.enums[name];
    assert.ok(Array.isArray(canonical), `契约缺少枚举 ${name}`);
    const values = Object.values(obj);
    for (const v of values) {
      assert.ok(
        canonical.includes(v),
        `枚举 ${name} 的值 "${v}" 不在契约规范集合 [${canonical.join(', ')}] 中`,
      );
    }
  }
});
