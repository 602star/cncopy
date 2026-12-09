import { NextResponse } from 'next/server';
import { resolvePrimarySiteForRoute } from '@/lib/site-context';
import { listPublicReleases } from '@/lib/releases';

export const dynamic = 'force-dynamic';

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function rfc822Date(d: Date): string {
  return d.toUTCString();
}

/**
 * 站点级 RSS 2.0 更新订阅。
 * 按 Host 解析站点,仅输出该站公开 Release;unknown/disabled 一律 404 不 fallback。
 */
export async function GET(): Promise<NextResponse> {
  const site = await resolvePrimarySiteForRoute(false);
  if (!site) {
    return new NextResponse('not found', { status: 404 });
  }

  const releases = await listPublicReleases(site.projectId);
  const brand = site.brandName ?? site.nameZh ?? site.projectName ?? site.domain;
  const baseUrl = `https://${site.domain}`;

  const items = releases
    .map((r) => {
      const title = r.name ?? r.tag;
      const link = `${baseUrl}/releases/${encodeURIComponent(r.tag)}`;
      const pubDate = r.publishedAt ? rfc822Date(r.publishedAt) : null;
      return `    <item>
      <title>${esc(title)}</title>
      <link>${esc(link)}</link>
      <guid isPermaLink="true">${esc(link)}</guid>${pubDate ? `\n      <pubDate>${esc(pubDate)}</pubDate>` : ''}
      <description>${esc(`${brand} 发布了新版本 ${r.tag}`)}</description>
    </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${esc(`${brand} 更新日志`)}</title>
    <link>${esc(baseUrl)}</link>
    <description>${esc(`${brand} 官方中文站更新订阅`)}</description>
    <language>zh-cn</language>
${items}
  </channel>
</rss>`;

  return new NextResponse(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300',
      'X-Robots-Tag': 'index, follow',
    },
  });
}
