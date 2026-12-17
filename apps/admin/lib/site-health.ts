import { syncHealth } from './sync-health';
import { probeReleaseLinks,downloadHealth,gatewaySnapshot,availablePanLinks, listPanDistributionsForProject } from '@cncopy/services';
import {
  adPlacements,
  eq,
  projects,
  siteRules,siteHosts,
  sites,
} from '@cncopy/db';
import type { ApiDb } from './api';

export interface HealthCheckResult {
  check: string;
  label: string;
  status: 'pass' | 'fail' | 'warn' | 'skip';
  detail: string;
}

export interface SiteHealthReport {
  site_id: number;
  site_domain: string;
  site_name: string;
  overall: 'healthy' | 'warning' | 'unhealthy';
  summary: string;
  checks: HealthCheckResult[];
}

async function fetchText(url: string, opts?: { redirect?: RequestRedirect }): Promise<{ ok: boolean; status: number; text: string } | null> {
  try {
    const resp = await fetch(url, {
      signal: AbortSignal.timeout(10_000),
      redirect: opts?.redirect,
    });
    return { ok: resp.ok, status: resp.status, text: await resp.text() };
  } catch {
    return null;
  }
}

/**
 * 对单个站点执行 10 项健康检查（单次拉取首页 HTML 并复用给 Canonical / Metadata / Schema）。
 */
export async function runSiteHealthCheck(db: ApiDb, siteId: number): Promise<SiteHealthReport | null> {
  const siteRows = await db.select().from(sites).where(eq(sites.id, siteId)).limit(1);
  const site = siteRows[0];
  if (!site) return null;

  const [projectRows, hosts, projectPans, placementRows] = await Promise.all([
    db.select().from(projects).where(eq(projects.id, site.project_id)).limit(1),
    db.select().from(siteHosts).where(eq(siteHosts.site_id, siteId)),
    listPanDistributionsForProject(db, site.project_id),
    db.select({ id: adPlacements.id }).from(adPlacements).where(eq(adPlacements.site_id, siteId)),
  ]);

  const project = projectRows[0];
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
  const dnsResults: string[] = [];
  const dnsReachable: boolean[] = [];
  const probeHost = async (url: string, label: string) => {
    try {
      const resp = await fetch(url, {
        method: 'HEAD',
        signal: AbortSignal.timeout(10_000),
        redirect: 'manual',
      });
      dnsResults.push(`${label} ${url}: ${resp.status} ${resp.statusText}`);
      dnsReachable.push(resp.status >= 200 && resp.status < 500);
    } catch (e: unknown) {
      const errMsg = e instanceof Error ? e.message : String(e);
      dnsResults.push(`${label} ${url}: 不可达 (${errMsg})`);
      dnsReachable.push(false);
    }
  };

  // 并行探测主站 / www / 首页 HTML / robots.txt / sitemap.xml（首页只拉 1 次）
  const [, , homeResp, robotsResp, sitemapResp] = await Promise.all([
    baseUrl ? probeHost(baseUrl, '主站') : Promise.resolve(),
    baseUrl && wwwHost ? probeHost(`https://${wwwHost.hostname}`, 'www') : Promise.resolve(),
    baseUrl ? fetchText(baseUrl, { redirect: 'manual' }) : Promise.resolve(null),
    baseUrl ? fetchText(`${baseUrl}/robots.txt`) : Promise.resolve(null),
    baseUrl ? fetchText(`${baseUrl}/sitemap.xml`) : Promise.resolve(null),
  ]);

  const dnsOk = dnsReachable.length > 0 && dnsReachable.every(Boolean);
  results.push({
    check: 'dns_https',
    label: 'DNS/HTTPS',
    status: baseUrl ? (dnsOk ? 'pass' : 'fail') : 'skip',
    detail: dnsResults.length > 0 ? dnsResults.join('; ') : '未配置主域',
  });

  // ── 2. Canonical ──
  if (baseUrl && primaryHost) {
    if (homeResp) {
      const canonicalUrl = `https://${primaryHost.hostname}`;
      const canonicalMatch = homeResp.text.match(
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
        results.push({ check: 'canonical', label: 'Canonical', status: 'warn', detail: '页面未设置 canonical 标签' });
      }
    } else {
      results.push({ check: 'canonical', label: 'Canonical', status: 'skip', detail: '无法获取页面内容' });
    }
  } else {
    results.push({ check: 'canonical', label: 'Canonical', status: 'skip', detail: '未配置主域' });
  }

  // ── 3. robots ──
  if (baseUrl) {
    if (robotsResp) {
      const txt = robotsResp.text;
      const sensitiveOk =
        txt.includes('Disallow: /go/') ||
        txt.includes('Disallow: /api/') ||
        txt.includes('Disallow: /d/') ||
        txt.includes('Disallow: /admin') ||
        txt.includes('Disallow: /redeem');
      const hasSitemap = txt.includes('Sitemap:');
      results.push({
        check: 'robots',
        label: 'robots.txt',
        status: robotsResp.ok ? (sensitiveOk ? 'pass' : 'warn') : 'fail',
        detail: `${robotsResp.status}${sensitiveOk ? '，敏感路径已屏蔽' : '，敏感路径未完全屏蔽'}${hasSitemap ? '，含 Sitemap' : ''}`,
      });
    } else {
      results.push({ check: 'robots', label: 'robots.txt', status: 'fail', detail: '无法获取 robots.txt' });
    }
  } else {
    results.push({ check: 'robots', label: 'robots.txt', status: 'skip', detail: '未配置主域' });
  }

  // ── 4. Sitemap ──
  if (baseUrl) {
    if (sitemapResp) {
      const xml = sitemapResp.text;
      const hasUrl = xml.includes('<url>');
      const hasPrimaryHost = primaryHost ? xml.includes(primaryHost.hostname) : true;
      results.push({
        check: 'sitemap',
        label: 'Sitemap',
        status: sitemapResp.ok && hasUrl ? (hasPrimaryHost ? 'pass' : 'warn') : 'fail',
        detail: `${sitemapResp.status}${hasUrl ? `，${(xml.match(/<url>/g) || []).length} 个 URL` : ''}${!hasPrimaryHost ? '，URL 不含主域' : ''}`,
      });
    } else {
      results.push({ check: 'sitemap', label: 'Sitemap', status: 'fail', detail: '无法获取 sitemap.xml' });
    }
  } else {
    results.push({ check: 'sitemap', label: 'Sitemap', status: 'skip', detail: '未配置主域' });
  }

  // ── 5. Metadata ──
  if (baseUrl) {
    if (homeResp) {
      const html = homeResp.text;
      const hasTitle = Boolean(html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim().length);
      const hasDesc = Boolean(
        html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i)?.[1]?.trim().length,
      );
      const hasOg =
        /<meta[^>]+property=["']og:(?:title|description)["'][^>]+content=["']([^"']+)["']/i.test(html);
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
    } else {
      results.push({ check: 'metadata', label: 'Metadata', status: 'skip', detail: '无法获取页面内容' });
    }
  } else {
    results.push({ check: 'metadata', label: 'Metadata', status: 'skip', detail: '未配置主域' });
  }

  // ── 6. Schema ──
  if (baseUrl) {
    if (homeResp) {
      const jsonLdMatches = homeResp.text.match(
        /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
      );
      if (jsonLdMatches && jsonLdMatches.length > 0) {
        let parseOk = true;
        for (const match of jsonLdMatches) {
          const jsonStr = match
            .replace(/<script[^>]+type=["']application\/ld\+json["'][^>]*>/i, '')
            .replace(/<\/script>/i, '');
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
        results.push({ check: 'schema', label: 'Schema', status: 'warn', detail: '未找到 JSON-LD 结构化数据' });
      }
    } else {
      results.push({ check: 'schema', label: 'Schema', status: 'skip', detail: '无法获取页面内容' });
    }
  } else {
    results.push({ check: 'schema', label: 'Schema', status: 'skip', detail: '未配置主域' });
  }

  // ── 7. GitHub ──
  if (project && project.github_owner && project.github_repo) {
    const state = syncHealth(project);
    const last = project.last_sync_at ? ' · 最近尝试 ' + project.last_sync_at.toLocaleString('zh-CN') : '';
    results.push({
      check: 'github',
      label: 'GitHub',
      status: state === '同步正常' ? 'pass' : state === '同步失败' ? 'fail' : 'warn',
      detail: project.github_owner + '/' + project.github_repo + ' · ' + state + last +
        (state === '同步失败' && project.last_error ? ' · ' + project.last_error : ''),
    });
  } else {
    results.push({ check: 'github', label: 'GitHub', status: 'skip', detail: '项目未配置 GitHub 仓库' });
  }

  // ── 8. Downloads ──
  const rules=db.select().from(siteRules).where(eq(siteRules.site_id,site.id)).get()
  const pans=rules?.pan===false?[]:projectPans
  const links = new Set<string>();
  const ready = gatewaySnapshot(db).some((n) => n.health === 'ready');
  const check = () => downloadHealth(db, site.project_id, rules?.github===false?'DISABLED':project?.github_visibility ?? 'DISABLED', rules?.direct!==false&&ready, links);
  let current = check();
  if (await probeReleaseLinks(db,links,fetch,12)) current = check();
  const hasPanDist = availablePanLinks(pans).length > 0;
  const pendingPanDists = pans.filter((d) => d.status === 'PENDING').length;
  const downloadIssues: string[] = [current.detail];
  const dead = pans.filter(d => d.status === 'INVALID' || d.health === 'dead').length;
  if (dead) downloadIssues.push(`${dead} 个网盘失效`);
  if (hasPanDist) downloadIssues.push('网盘渠道正常');
  if (pendingPanDists > 0) downloadIssues.push(`${pendingPanDists} 个网盘待上传`);
  if (downloadHost) downloadIssues.push(`下载域: ${downloadHost.hostname}`);
  results.push({
    check: 'downloads',
    label: 'Downloads',
    status: !current.ok ? 'fail' : pendingPanDists + dead > 0 || current.unverified ? 'warn' : 'pass',
    detail: downloadIssues.join('; ') || '无下载渠道',
  });

  // ── 9. Analytics ──
  const analyticsJson = site.analytics_json as Record<string, unknown> | null;
  const umamiId = analyticsJson?.['umami_website_id'] as string | undefined;
  results.push({
    check: 'analytics',
    label: 'Analytics',
    status: umamiId ? 'pass' : 'warn',
    detail: umamiId ? `Umami website_id: ${umamiId}` : '未配置 Umami website_id',
  });

  // ── 10. Ads ──
  const hasAdSlots = placementRows.length > 0;
  results.push({
    check: 'ads',
    label: 'Ads',
    status: rules?.ads===false?'skip':site.status === 'ACTIVE' ? (hasAdSlots ? 'pass' : 'warn') : 'skip',
    detail: rules?.ads===false?'本站已关闭广告':hasAdSlots ? '已配置广告位' : site.status === 'ACTIVE' ? '未配置广告投放' : '站点未上线',
  });

  const passCount = results.filter((r) => r.status === 'pass').length;
  const failCount = results.filter((r) => r.status === 'fail').length;
  const warnCount = results.filter((r) => r.status === 'warn').length;
  const skipCount = results.filter((r) => r.status === 'skip').length;

  return {
    site_id: siteId,
    site_domain: site.domain,
    site_name: site.name_zh ?? site.brand_name ?? site.domain,
    overall: failCount === 0 && warnCount === 0 ? 'healthy' : failCount > 0 ? 'unhealthy' : 'warning',
    summary: `通过 ${passCount} · 警告 ${warnCount} · 失败 ${failCount} · 跳过 ${skipCount}`,
    checks: results,
  };
}
