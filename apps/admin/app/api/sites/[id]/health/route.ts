import { NextResponse } from 'next/server';
import { eq } from '@cncopy/db';
import {
  createDb,
  sites,
  projects,
  releaseAssets,
  siteHosts,
  assetDistributions,
  adPlacements,
} from '@cncopy/db';
import { getPool } from '@/lib/db';
import { isAuthenticated } from '@/lib/auth';

export const runtime = 'nodejs';

type Params = { params: Promise<{ id: string }> };

function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

interface HealthCheckResult {
  check: string;
  label: string;
  status: 'pass' | 'fail' | 'warn' | 'skip';
  detail: string;
}

/**
 * 对单个站点执行 10 项健康检查。
 *
 * 检查项依据 AI_DEVELOPMENT_SPEC.md §13.4：
 * 1.  DNS/HTTPS
 * 2.  Canonical
 * 3.  robots
 * 4.  Sitemap
 * 5.  Metadata
 * 6.  Schema
 * 7.  GitHub
 * 8.  Downloads
 * 9.  Analytics
 * 10. Ads
 */
export async function GET(
  request: Request,
  { params }: Params,
): Promise<NextResponse> {
  if (!(await isAuthenticated(request))) return unauthorized();

  const { id } = await params;
  const siteId = Number(id);
  if (!Number.isInteger(siteId)) {
    return NextResponse.json({ error: 'invalid_id' }, { status: 400 });
  }

  const db = createDb(getPool());

  // 获取站点信息
  const siteRows = await db
    .select()
    .from(sites)
    .where(eq(sites.id, siteId))
    .limit(1);
  const site = siteRows[0];
  if (!site) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  // 获取关联项目
  const projectRows = await db
    .select()
    .from(projects)
    .where(eq(projects.id, site.project_id))
    .limit(1);
  const project = projectRows[0];

  // 获取 Host 记录
  const hosts = await db
    .select()
    .from(siteHosts)
    .where(eq(siteHosts.site_id, siteId));

  const primaryHost = hosts.find((h) => h.host_type === 'PRIMARY');
  const wwwHost = hosts.find((h) => h.host_type === 'ALIAS');
  const downloadHost = hosts.find((h) => h.host_type === 'DOWNLOAD');

  const baseUrl = primaryHost
    ? `https://${primaryHost.hostname}`
    : site.domain
      ? `https://${site.domain}`
      : null;

  const results: HealthCheckResult[] = [];

  // ── 1. DNS/HTTPS ──
  // 用结构化结果(host + status code)判定可达性:2xx/3xx 视为可达,
  // 4xx 表示域名解析与 HTTPS 已通(站点可访问)、但该路径未授权,同样视为可达服务;
  // 仅当请求抛出异常(解析失败/连接拒绝/超时)时记不可达。避免用中文文案耦合逻辑。
  const dnsResults: string[] = [];
  const dnsReachable: boolean[] = [];
  const probeHost = async (url: string, label: string) => {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const resp = await fetch(url, {
        method: 'HEAD',
        signal: controller.signal,
        redirect: 'manual',
      });
      clearTimeout(timeout);
      dnsResults.push(`${label} ${url}: ${resp.status} ${resp.statusText}`);
      // 2xx/3xx/4xx 均表示 Host 可达(解析、TLS、路由正常)。
      dnsReachable.push(resp.status >= 200 && resp.status < 500);
    } catch (e: unknown) {
      const errMsg = e instanceof Error ? e.message : String(e);
      dnsResults.push(`${label} ${url}: 不可达 (${errMsg})`);
      dnsReachable.push(false);
    }
  };

  if (baseUrl) {
    await probeHost(baseUrl, '主站');
    if (wwwHost) await probeHost(`https://${wwwHost.hostname}`, 'www');
  }

  const dnsOk = dnsReachable.length > 0 && dnsReachable.every((r) => r === true);
  results.push({
    check: 'dns_https',
    label: 'DNS/HTTPS',
    status: baseUrl ? (dnsOk ? 'pass' : 'fail') : 'skip',
    detail: dnsResults.length > 0 ? dnsResults.join('; ') : '未配置主域',
  });

  // ── 2. Canonical ──
  if (baseUrl && primaryHost) {
    const canonicalUrl = `https://${primaryHost.hostname}`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const resp = await fetch(baseUrl, {
        signal: controller.signal,
        redirect: 'manual',
      });
      clearTimeout(timeout);
      const html = await resp.text();
      const canonicalMatch = html.match(
        /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i,
      );
      const canonical = canonicalMatch ? canonicalMatch[1] : null;

      if (canonical) {
        const canonicalOk = canonical.startsWith(canonicalUrl);
        results.push({
          check: 'canonical',
          label: 'Canonical',
          status: canonicalOk ? 'pass' : 'warn',
          detail: canonicalOk
            ? `canonical 指向 ${canonical}`
            : `canonical 指向 ${canonical}，期望 ${canonicalUrl}`,
        });
      } else {
        results.push({
          check: 'canonical',
          label: 'Canonical',
          status: 'warn',
          detail: '页面未设置 canonical 标签',
        });
      }
    } catch {
      results.push({
        check: 'canonical',
        label: 'Canonical',
        status: 'skip',
        detail: '无法获取页面内容',
      });
    }
  } else {
    results.push({
      check: 'canonical',
      label: 'Canonical',
      status: 'skip',
      detail: '未配置主域',
    });
  }

  // ── 3. robots ──
  if (baseUrl) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const resp = await fetch(`${baseUrl}/robots.txt`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const txt = await resp.text();

      const hasDisallowGo = txt.includes('Disallow: /go/');
      const hasDisallowApi = txt.includes('Disallow: /api/');
      const hasDisallowD = txt.includes('Disallow: /d/');
      const hasDisallowAdmin = txt.includes('Disallow: /admin');
      const hasDisallowRedeem = txt.includes('Disallow: /redeem');
      const sensitiveOk =
        hasDisallowGo || hasDisallowApi || hasDisallowD || hasDisallowAdmin || hasDisallowRedeem;

      const hasSitemap = txt.includes('Sitemap:');

      results.push({
        check: 'robots',
        label: 'robots.txt',
        status: resp.ok ? (sensitiveOk ? 'pass' : 'warn') : 'fail',
        detail: `${resp.status}${sensitiveOk ? '，敏感路径已屏蔽' : '，敏感路径未完全屏蔽'}${hasSitemap ? '，含 Sitemap' : ''}`,
      });
    } catch {
      results.push({
        check: 'robots',
        label: 'robots.txt',
        status: 'fail',
        detail: '无法获取 robots.txt',
      });
    }
  } else {
    results.push({
      check: 'robots',
      label: 'robots.txt',
      status: 'skip',
      detail: '未配置主域',
    });
  }

  // ── 4. Sitemap ──
  if (baseUrl) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const resp = await fetch(`${baseUrl}/sitemap.xml`, {
        signal: controller.signal,
      });
      clearTimeout(timeout);
      const xml = await resp.text();
      const hasUrl = xml.includes('<url>');
      const hasPrimaryHost = primaryHost
        ? xml.includes(primaryHost.hostname)
        : true;
      results.push({
        check: 'sitemap',
        label: 'Sitemap',
        status: resp.ok && hasUrl ? (hasPrimaryHost ? 'pass' : 'warn') : 'fail',
        detail: `${resp.status}${hasUrl ? `，${(xml.match(/<url>/g) || []).length} 个 URL` : ''}${!hasPrimaryHost ? '，URL 不含主域' : ''}`,
      });
    } catch {
      results.push({
        check: 'sitemap',
        label: 'Sitemap',
        status: 'fail',
        detail: '无法获取 sitemap.xml',
      });
    }
  } else {
    results.push({
      check: 'sitemap',
      label: 'Sitemap',
      status: 'skip',
      detail: '未配置主域',
    });
  }

  // ── 5. Metadata ──
  if (baseUrl) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const resp = await fetch(baseUrl, {
        signal: controller.signal,
        redirect: 'manual',
      });
      clearTimeout(timeout);
      const html = await resp.text();

      const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
      const descMatch = html.match(
        /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i,
      );
      const ogTitleMatch = html.match(
        /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i,
      );
      const ogDescMatch = html.match(
        /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i,
      );

      const hasTitle = !!titleMatch?.[1]?.trim().length;
      const hasDesc = !!descMatch?.[1]?.trim().length;
      const hasOg = !!ogTitleMatch || !!ogDescMatch;

      const issues: string[] = [];
      if (!hasTitle) issues.push('缺少 title');
      if (!hasDesc) issues.push('缺少 description');
      if (!hasOg) issues.push('缺少 OG 标签');

      results.push({
        check: 'metadata',
        label: 'Metadata',
        status: issues.length === 0 ? 'pass' : 'warn',
        detail: issues.length > 0 ? issues.join('; ') : 'title/description/OG 均正常',
      });
    } catch {
      results.push({
        check: 'metadata',
        label: 'Metadata',
        status: 'skip',
        detail: '无法获取页面内容',
      });
    }
  } else {
    results.push({
      check: 'metadata',
      label: 'Metadata',
      status: 'skip',
      detail: '未配置主域',
    });
  }

  // ── 6. Schema ──
  if (baseUrl) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10000);
      const resp = await fetch(baseUrl, {
        signal: controller.signal,
        redirect: 'manual',
      });
      clearTimeout(timeout);
      const html = await resp.text();
      const jsonLdMatches = html.match(
        /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
      );

      if (jsonLdMatches && jsonLdMatches.length > 0) {
        let parseOk = true;
        for (const match of jsonLdMatches) {
          const jsonStr = match.replace(
            /<script[^>]+type=["']application\/ld\+json["'][^>]*>/i,
            '',
          ).replace(/<\/script>/i, '');
          try {
            JSON.parse(jsonStr);
          } catch {
            parseOk = false;
          }
        }
        results.push({
          check: 'schema',
          label: 'Schema',
          status: parseOk ? 'pass' : 'warn',
          detail: `${jsonLdMatches.length} 个 JSON-LD${parseOk ? '，均可解析' : '，部分解析失败'}`,
        });
      } else {
        results.push({
          check: 'schema',
          label: 'Schema',
          status: 'warn',
          detail: '未找到 JSON-LD 结构化数据',
        });
      }
    } catch {
      results.push({
        check: 'schema',
        label: 'Schema',
        status: 'skip',
        detail: '无法获取页面内容',
      });
    }
  } else {
    results.push({
      check: 'schema',
      label: 'Schema',
      status: 'skip',
      detail: '未配置主域',
    });
  }

  // ── 7. GitHub ──
  if (project && project.github_owner && project.github_repo) {
    const githubOk =
      project.sync_status !== 'error' &&
      (project.consecutive_failures ?? 0) === 0;
    results.push({
      check: 'github',
      label: 'GitHub',
      status: githubOk ? 'pass' : 'fail',
      detail: githubOk
        ? `${project.github_owner}/${project.github_repo} 同步正常${project.last_sync_at ? ` (${new Date(project.last_sync_at).toLocaleString('zh-CN')})` : ''}`
        : `同步异常: ${project.last_error ?? `连续失败 ${project.consecutive_failures} 次`}`,
    });
  } else {
    results.push({
      check: 'github',
      label: 'GitHub',
      status: 'skip',
      detail: '项目未配置 GitHub 仓库',
    });
  }

  // ── 8. Downloads ──
  // 检查是否有 GITHUB Distribution 和直接下载资产
  const dists = await db
    .select({ type: assetDistributions.type, status: assetDistributions.status })
    .from(assetDistributions)
    .innerJoin(releaseAssets, eq(assetDistributions.asset_id, releaseAssets.id))
    .where(eq(releaseAssets.project_id, site.project_id));

  const hasGithubDist = dists.some(
    (d) => d.type === 'GITHUB' && d.status === 'READY',
  );
  const hasPanDist = dists.some(
    (d) => d.type === 'PAN' && d.status === 'READY',
  );
  const pendingPanDists = dists.filter(
    (d) => d.type === 'PAN' && d.status === 'PENDING',
  ).length;

  const downloadIssues: string[] = [];
  if (hasGithubDist) downloadIssues.push('GitHub 渠道正常');
  else downloadIssues.push('无 GitHub 渠道');
  if (hasPanDist) downloadIssues.push('网盘渠道正常');
  if (pendingPanDists > 0) downloadIssues.push(`${pendingPanDists} 个网盘待上传`);

  // 检查下载网关 Host
  if (downloadHost) {
    downloadIssues.push(`下载域: ${downloadHost.hostname}`);
  }

  results.push({
    check: 'downloads',
    label: 'Downloads',
    status:
      hasGithubDist || hasPanDist
        ? pendingPanDists > 0
          ? 'warn'
          : 'pass'
        : 'warn',
    detail: downloadIssues.join('; ') || '无下载渠道',
  });

  // ── 9. Analytics ──
  const analyticsJson = site.analytics_json as Record<string, unknown> | null;
  const umamiId = analyticsJson?.['umami_website_id'] as string | undefined;
  results.push({
    check: 'analytics',
    label: 'Analytics',
    status: umamiId ? 'pass' : 'warn',
    detail: umamiId
      ? `Umami website_id: ${umamiId}`
      : '未配置 Umami website_id',
  });

  // ── 10. Ads ──
  // 检查是否有广告位投放
  const placementRows = await db
    .select({ id: adPlacements.id })
    .from(adPlacements)
    .where(eq(adPlacements.site_id, siteId));

  const hasAdSlots = placementRows.length > 0;

  results.push({
    check: 'ads',
    label: 'Ads',
    status: site.status === 'ACTIVE' ? (hasAdSlots ? 'pass' : 'warn') : 'skip',
    detail: hasAdSlots
      ? `已配置广告位`
      : site.status === 'ACTIVE'
        ? '未配置广告投放'
        : '站点未上线',
  });

  // ── 汇总 ──
  const passCount = results.filter((r) => r.status === 'pass').length;
  const failCount = results.filter((r) => r.status === 'fail').length;
  const warnCount = results.filter((r) => r.status === 'warn').length;
  const skipCount = results.filter((r) => r.status === 'skip').length;

  return NextResponse.json({
    site_id: siteId,
    site_domain: site.domain,
    site_name: site.name_zh ?? site.brand_name ?? site.domain,
    overall:
      failCount === 0 && warnCount === 0
        ? 'healthy'
        : failCount > 0
          ? 'unhealthy'
          : 'warning',
    summary: `通过 ${passCount} · 警告 ${warnCount} · 失败 ${failCount} · 跳过 ${skipCount}`,
    checks: results,
  });
}