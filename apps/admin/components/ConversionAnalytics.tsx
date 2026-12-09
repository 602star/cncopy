'use client';
import { Badge, Card } from '@cncopy/ui';
import type { readConversionStats } from '@/lib/conversion-stats';
export type ConversionData = ReturnType<typeof readConversionStats>;
export const failureLabel = (reason: string) =>
  (
    ({
      CLIENT_ABORT: '客户端中断',
      UPSTREAM_ERROR: '来源服务异常',
      DIGEST_FAIL: '文件校验失败',
      WAITER_TIMEOUT: '准备文件超时',
      DRAINING: '服务维护中',
      TOO_MANY_REQUESTS: '服务繁忙',
      HTTP_404: '文件未找到',
      HTTP_410: '文件已下架',
      HTTP_416: '续传范围不合法',
      HTTP_500: '内部错误',
      HTTP_502: '来源响应异常',
      HTTP_503: '服务暂不可用',
      INTERNAL: '内部错误',
      UNKNOWN: '原因未记录',
    }) as Record<string, string>
  )[reason] ?? '其他错误';
const pct = (value: number | null) => (value === null ? '—' : `${(value * 100).toFixed(1)}%`);
export default function ConversionAnalytics({
  data,
  siteNames,
}: {
  data: ConversionData;
  siteNames: Record<number, string>;
}) {
  const stages = [
    ['教程访问', data.funnel.visits],
    ['点击下载入口', data.funnel.clicked],
    ['领取直链', data.funnel.issued],
    ['发起直链请求', data.funnel.started],
    ['整文件请求成功', data.funnel.succeeded],
  ] as const;
  return (
    <div className="mb-6 space-y-4">
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-semibold">教程转化漏斗</h2>
          <p className="mb-4 text-xs text-[var(--color-muted-foreground)]">
            按所选时间内首次访问教程的会话统计；同一浏览会话每篇教程计一次，重试和分段请求不重复增加人数。后续行为只观察至统计结束时间。
          </p>
          <ol className="space-y-3">
            {stages.map(([label, value], index) => (
              <li key={label}>
                <div className="mb-1 flex justify-between gap-3 text-sm">
                  <span>{label}</span>
                  <span>
                    <strong>{value}</strong>
                    {index > 0 && (
                      <span className="ml-2 text-xs text-[var(--color-muted-foreground)]">
                        上一步{' '}
                        {pct(
                          (stages[index - 1]?.[1] ?? 0)
                            ? value / (stages[index - 1]?.[1] ?? 1)
                            : null,
                        )}
                      </span>
                    )}
                  </span>
                </div>
                <div className="h-2 rounded bg-[var(--color-background)]">
                  <div
                    className="h-2 rounded bg-[var(--color-primary)]"
                    style={{
                      width: `${data.funnel.visits ? Math.min(100, (value / data.funnel.visits) * 100) : 0}%`,
                    }}
                  />
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-4 text-xs text-[var(--color-muted-foreground)]">
            整文件请求成功依据服务端传输字节判断，不代表浏览器已经保存文件。仅有 Range
            请求的下载不会被推断为整文件完成。
          </p>
          <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">
            {data.firstVisit
              ? `所选站点首次采集：${new Date(data.firstVisit).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}`
              : '尚未采集到教程访问，历史流量不会补算。'}{' '}
            · 浏览会话 {data.sessionMinutes} 分钟。
          </p>
        </Card>
        <Card>
          <h2 className="mb-3 font-semibold">免费直链领取后行为</h2>
          <div className="grid grid-cols-2 gap-4">
            {[
              ['领取链接', data.freeDirect.issued],
              ['已发起请求', data.freeDirect.started],
              ['整文件请求成功', data.freeDirect.succeeded],
              ['已过期且未发起', data.freeDirect.expiredUnused],
              ['有效期内待下载', data.freeDirect.pendingUnused],
              ['过期链接未发起占比', pct(data.freeDirect.unusedRate)],
            ].map(([label, value]) => (
              <div key={label}>
                <p className="text-xs text-[var(--color-muted-foreground)]">{label}</p>
                <p className="mt-1 text-xl font-semibold">{value}</p>
              </div>
            ))}
          </div>
          <p className="mt-4 text-xs text-[var(--color-muted-foreground)]">
            按所选时间内领取的链接去重。未发起占比的分母只包含截至统计结束时间已过期的{' '}
            {data.freeDirect.settled} 个链接，有效链接单独列为待下载。
          </p>
          <h3 className="mb-2 mt-5 text-sm font-semibold">教程引导的外部渠道跳转会话</h3>
          <p className="text-sm">
            GitHub：{data.funnel.github} · 网盘：{data.funnel.pan}
          </p>
          <p className="mt-2 text-xs text-[var(--color-muted-foreground)]">
            外部渠道只记录跳转，下载结果不可观测，不纳入直链成功阶段。
          </p>
        </Card>
      </div>
      <Card>
        <h2 className="mb-3 font-semibold">教程转化排行</h2>
        <p className="mb-3 text-xs text-[var(--color-muted-foreground)]">
          按整文件请求成功会话数排序，最多显示 20 篇。访问不足 {data.sampleMinimum}{' '}
          个会话时标记为样本少。
        </p>
        {data.guides.length === 0 ? (
          <p className="py-5 text-center text-sm text-[var(--color-muted-foreground)]">
            暂无教程转化数据
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--color-border)]">
                  {[
                    '教程 / 站点',
                    '访问',
                    '点击入口',
                    '领取',
                    '发起请求',
                    '整文件请求成功',
                    '访问至成功',
                  ].map((label) => (
                    <th key={label} className="whitespace-nowrap px-2 py-2 font-medium">
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.guides.map((row) => (
                  <tr
                    key={`${row.siteId}:${row.slug}`}
                    className="border-b border-[var(--color-border)] last:border-0"
                  >
                    <td className="min-w-48 px-2 py-3">
                      <p className="font-medium">
                        {row.title} {row.lowSample && <Badge variant="warning">样本少</Badge>}
                      </p>
                      <p className="mt-1 text-[var(--color-muted-foreground)]">
                        {siteNames[row.siteId] ?? `站点 #${row.siteId}`} · {row.slug}
                      </p>
                    </td>
                    {[
                      row.visits,
                      row.clicked,
                      row.issued,
                      row.started,
                      row.succeeded,
                      pct(row.conversionRate),
                    ].map((value, index) => (
                      <td key={index} className="px-2 py-3">
                        {value}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Card>
        <h2 className="mb-3 font-semibold">直链失败原因排行</h2>
        <p className="mb-3 text-xs text-[var(--color-muted-foreground)]">
          按所选时间内发起并已确认失败的请求统计，重试按不同请求计数，旧版会话与网关记录去重。
        </p>
        {data.failures.length === 0 ? (
          <p className="py-4 text-center text-sm text-[var(--color-muted-foreground)]">
            暂无已确认失败的下载请求
          </p>
        ) : (
          <ul className="space-y-2">
            {data.failures.map((row) => (
              <li key={row.reason} className="flex justify-between gap-3 text-sm">
                <span>{failureLabel(row.reason)}</span>
                <Badge variant="danger">{row.count}</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
