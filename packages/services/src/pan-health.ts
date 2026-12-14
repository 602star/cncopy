import {
  and,
  asc,
  assetDistributions as dist,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
  type Db,
} from '@cncopy/db';
import { isSafeHttpUrl } from '@cncopy/shared';

// 定时任务只访问明确支持的分享站点。自定义域名仍可人工配置，禁止自动跟随站外跳转。
const HOSTS = new Set([
  'pan.baidu.com',
  'pan.quark.cn',
  'drive.uc.cn',
  'pan.xunlei.com',
  'www.alipan.com',
  'www.aliyundrive.com',
  'alipan.com',
  'www.terabox.com',
  'terabox.com',
]);
const DEAD =
  /分享的文件已经被取消|分享已取消|链接不存在|链接已失效|链接已过期|文件已被删除|提取码错误或已失效|该分享已失效|page not found/i;
type Health = NonNullable<typeof dist.$inferSelect.pan_health>;
type Probe = { health: Health; httpStatus: number | null; reason: string };

async function probePanUrl(url: string, request: typeof fetch): Promise<Probe> {
  const unknown = (reason: string, httpStatus: number | null = null): Probe => ({
    health: 'unknown',
    reason,
    httpStatus,
  });
  if (!isSafeHttpUrl(url)) return unknown('链接格式不正确');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.port || !HOSTS.has(parsed.hostname)) {
    return unknown('此域名或协议需人工检查');
  }
  try {
    const response = await request(parsed, {
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      headers: { Accept: 'text/html', 'User-Agent': 'CnCopyLinkChecker/1.0' },
    });
    const httpStatus = response.status;
    const reader = response.body?.getReader();
    try {
      if (httpStatus === 404 || httpStatus === 410) {
        return { health: 'dead', httpStatus, reason: 'HTTP ' + httpStatus };
      }
      if (!response.ok || !reader) return unknown('未确认，HTTP ' + httpStatus, httpStatus);
      const decoder = new TextDecoder();
      let text = '';
      let remaining = 16_384;
      while (remaining > 0) {
        const { done, value } = await reader.read();
        if (done) break;
        text += decoder.decode(value.subarray(0, remaining), { stream: true });
        remaining -= value.length;
      }
      text += decoder.decode();
      // 页面模板和脚本可能包含未展示的错误文案，截断的脚本也应忽略。
      const visible = text
        .replace(/<!--[^]*?(?:-->|$)|<(script|style)\b[^>]*>[^]*?(?:<\/\1\s*>|$)/gi, '')
        .replace(/<[^>]*>/g, '');
      if (DEAD.test(visible))
        return { health: 'dead', httpStatus, reason: '页面提示分享已取消或过期' };
      if (!visible.trim()) return unknown('响应为空', httpStatus);
      return { health: 'healthy', httpStatus, reason: '页面可访问' };
    } finally {
      await reader?.cancel().catch(() => {});
    }
  } catch {
    return unknown('超时或网络异常');
  }
}

interface CheckOptions {
  ids?: number[];
  scheduled?: boolean;
  markInvalid?: boolean;
  request?: typeof fetch;
  now?: Date;
}
export async function checkPanLinks(db: Db, options: CheckOptions = {}) {
  const now = options.now ?? new Date();
  const rows = db
    .select()
    .from(dist)
    .where(
      and(
        eq(dist.type, 'PAN'),
        isNotNull(dist.url),
        isNotNull(dist.project_id),
        inArray(
          dist.status,
          options.scheduled ? ['READY', 'AUTH_REQUIRED'] : ['READY', 'AUTH_REQUIRED', 'INVALID'],
        ),
        options.ids ? inArray(dist.id, options.ids) : undefined,
        options.scheduled
          ? or(
              isNull(dist.verified_at),
              lte(dist.verified_at, new Date(now.getTime() - 6 * 3600_000)),
            )
          : undefined,
      ),
    )
    .orderBy(asc(dist.verified_at), asc(dist.id))
    .limit(options.scheduled ? 24 : 50)
    .all();

  async function check(row: typeof dist.$inferSelect) {
    const url = row.url!;
    const result = await probePanUrl(url, options.request ?? fetch);
    // 临时错误不让失效的链接重新上线。旧请求不可覆盖检查期间管理员改过的链接。
    const health =
      result.health === 'unknown' && row.pan_health === 'dead' ? 'dead' : result.health;
    const applied =
      options.markInvalid !== false &&
      db
        .update(dist)
        .set({
          pan_health: health,
          verified_at: now,
          ...(options.markInvalid && result.health === 'dead'
            ? { status: 'INVALID' as const, updated_at: now }
            : {}),
        })
        .where(
          and(
            eq(dist.id, row.id),
            eq(dist.type, 'PAN'),
            eq(dist.url, url),
            eq(dist.status, row.status),
            row.verified_at ? eq(dist.verified_at, row.verified_at) : isNull(dist.verified_at),
          ),
        )
        .run().changes === 1;
    return { id: row.id, url, ...result, ok: result.health === 'healthy', applied };
  }

  const results = [];
  for (let i = 0; i < rows.length; i += 4) {
    results.push(...(await Promise.all(rows.slice(i, i + 4).map(check))));
  }
  return {
    checked: results.length,
    invalidCount: results.filter((r) => r.health === 'dead').length,
    unknownCount: results.filter((r) => r.health === 'unknown').length,
    results,
  };
}
