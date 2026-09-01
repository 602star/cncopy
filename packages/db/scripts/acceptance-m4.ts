import 'dotenv/config';
import { eq } from 'drizzle-orm';
import {
  resolveHost,
  type HostRecord,
  type SiteRecord,
} from '@cncopy/shared';
import { createDb, createPool } from '../src/client';
import { projects, siteHosts, sites } from '../src/schema';

/**
 * M4 运行时验收(多站点 / 跨站隔离 / 无默认回退)。
 *
 * 运行前提:
 *   - DATABASE_URL 指向已迁移(migrate)并已 seed 的 SQLite 文件;
 *   - seed 至少包含两个租户(demo-project / project-b)。
 *
 * 覆盖 V1_IMPLEMENTATION_PLAN.md §0.3 成功标准 #2 与 #12 的数据层部分:
 *   1. 每个启用 PRIMARY Host 稳定解析到正确 site_id;
 *   2. 未知 Host 绝不 fallback 到任何默认站点;
 *   3. 不同租户(project_id 不同)的 Host 解析互不串数据。
 *
 * 用法:  pnpm --filter @cncopy/db verify:m4
 */
async function main(): Promise<void> {
  const pool = createPool();
  const db = createDb(pool);
  try {
    const rows = await db
      .select({
        hostname: siteHosts.hostname,
        host_type: siteHosts.host_type,
        site_id: siteHosts.site_id,
        enabled: siteHosts.enabled,
        is_canonical: siteHosts.is_canonical,
        domain: sites.domain,
        project_id: sites.project_id,
        status: sites.status,
      })
      .from(siteHosts)
      .innerJoin(sites, eq(siteHosts.site_id, sites.id))
      .innerJoin(projects, eq(sites.project_id, projects.id));

    if (rows.length === 0) {
      throw new Error('acceptance: 数据库中没有 site_hosts 数据,请先执行 migrate + seed');
    }

    const hosts: HostRecord[] = rows.map((r) => ({
      hostname: r.hostname,
      host_type: r.host_type,
      site_id: r.site_id,
      enabled: r.enabled,
      is_canonical: r.is_canonical,
    }));

    const siteMap = new Map<number, SiteRecord>();
    const projectBySite = new Map<number, number>();
    for (const r of rows) {
      if (!siteMap.has(r.site_id)) {
        siteMap.set(r.site_id, { id: r.site_id, domain: r.domain, status: r.status });
        projectBySite.set(r.site_id, r.project_id);
      }
    }
    const sitesList = [...siteMap.values()];
    const distinctProjects = new Set(projectBySite.values());

    const results: Array<{ check: string; ok: boolean; detail: string }> = [];
    const check = (name: string, ok: boolean, detail: string): void => {
      results.push({ check: name, ok, detail });
    };

    // 1. 每个 PRIMARY Host 解析到正确 site_id。
    for (const r of rows) {
      if (r.host_type === 'PRIMARY' && r.enabled) {
        const res = resolveHost(r.hostname, hosts, sitesList);
        check(
          `primary:${r.hostname}`,
          res.kind === 'primary' && res.site.id === r.site_id,
          `kind=${res.kind}`,
        );
      }
    }

    // 2. 未知 Host 绝不 fallback。
    const unknownRes = resolveHost('unknown.invalid.cn', hosts, sitesList);
    check('unknown-no-fallback', unknownRes.kind === 'unknown', `kind=${unknownRes.kind}`);

    // 3. 跨租户隔离:不同 project 的 PRIMARY Host 解析互不串。
    const primaryByProject = new Map<number, string>();
    for (const r of rows) {
      if (r.host_type === 'PRIMARY' && r.enabled) {
        primaryByProject.set(r.project_id, r.hostname);
      }
    }
    if (primaryByProject.size >= 2) {
      for (const [projectId, hostname] of primaryByProject) {
        const res = resolveHost(hostname, hosts, sitesList);
        const resolvedProject = res.kind === 'primary' ? projectBySite.get(res.site.id) : undefined;
        check(
          `isolation:${hostname}`,
          resolvedProject === projectId,
          `project_id=${resolvedProject}`,
        );
      }
    } else {
      check('isolation:two-tenants', false, `only ${primaryByProject.size} distinct project(s) seeded`);
    }

    const failed = results.filter((r) => !r.ok);
    console.log(
      JSON.stringify({
        event: 'm4_acceptance',
        total: results.length,
        failed: failed.length,
        distinct_projects: distinctProjects.size,
      }),
    );
    for (const r of results) {
      console.log(JSON.stringify(r));
    }
    if (failed.length > 0) {
      process.exitCode = 1;
    }
  } finally {
    pool.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
