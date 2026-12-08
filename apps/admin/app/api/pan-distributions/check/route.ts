import { and, assetDistributions, eq, inArray, isNotNull } from '@cncopy/db';
import { DistributionStatus, DistributionType } from '@cncopy/shared';
import { z } from 'zod';
import { defineApi, ok } from '@/lib/api';

export const runtime = 'nodejs';

const bodySchema = z.object({
  ids: z.array(z.number().int().positive()).max(50).optional(),
  markInvalid: z.boolean().optional(),
});

const DEAD_LINK_PATTERNS = [
  /分享的文件已经被取消/i,
  /分享已取消/i,
  /链接不存在/i,
  /链接已失效/i,
  /链接已过期/i,
  /文件已被删除/i,
  /提取码错误或已失效/i,
  /该分享已失效/i,
  /page not found/i,
];

interface CheckResult {
  id: number;
  url: string;
  ok: boolean;
  httpStatus: number | null;
  reason: string;
}

async function probePanUrl(url: string): Promise<Omit<CheckResult, 'id' | 'url'>> {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, httpStatus: null, reason: '非 http(s) 链接' };
    }
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; CnCopyLinkChecker/1.0)',
        Accept: 'text/html,application/xhtml+xml,*/*',
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status === 404 || res.status === 410) {
      return { ok: false, httpStatus: res.status, reason: `HTTP ${res.status}` };
    }
    const text = (await res.text().catch(() => '')).slice(0, 16_384);
    for (const re of DEAD_LINK_PATTERNS) {
      if (re.test(text)) {
        return { ok: false, httpStatus: res.status, reason: '页面提示链接已失效/取消分享' };
      }
    }
    if (res.status >= 500) {
      return { ok: false, httpStatus: res.status, reason: `网盘服务异常 (HTTP ${res.status})` };
    }
    return { ok: true, httpStatus: res.status, reason: '正常' };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      reason: err instanceof Error ? err.message.slice(0, 80) : '请求超时或网络异常',
    };
  }
}

/**
 * POST /api/pan-distributions/check — 批量检测网盘分享链接存活状态。
 */
export const POST = defineApi({
  body: bodySchema,
  handler: async ({ db }, body) => {
    const conds = [
      eq(assetDistributions.type, DistributionType.PAN),
      isNotNull(assetDistributions.url),
    ];
    if (body.ids && body.ids.length > 0) {
      conds.push(inArray(assetDistributions.id, body.ids));
    } else {
      conds.push(
        inArray(assetDistributions.status, [
          DistributionStatus.READY,
          DistributionStatus.AUTH_REQUIRED,
          DistributionStatus.INVALID,
        ]),
      );
    }

    const rows = await db
      .select({ id: assetDistributions.id, url: assetDistributions.url })
      .from(assetDistributions)
      .where(and(...conds))
      .limit(30);

    const results: CheckResult[] = [];
    for (const row of rows) {
      if (!row.url) continue;
      const probe = await probePanUrl(row.url);
      results.push({ id: row.id, url: row.url, ...probe });
      if (body.markInvalid && !probe.ok) {
        await db
          .update(assetDistributions)
          .set({ status: DistributionStatus.INVALID, updated_at: new Date() })
          .where(eq(assetDistributions.id, row.id));
      }
    }

    return ok({
      checked: results.length,
      invalidCount: results.filter((r) => !r.ok).length,
      results,
    });
  },
});
