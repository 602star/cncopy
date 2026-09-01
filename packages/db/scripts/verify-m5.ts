import 'dotenv/config';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import {
  DistributionStatus,
  DistributionType,
  HostType,
  PanProvider,
  ProjectStatus,
  SiteStatus,
} from '@cncopy/shared';
import { createDb } from '../src/client';
import {
  findGithubRedirectUrl,
  findPanRedirect,
  listDistributionsForAssets,
  listPanDistributionsForProject,
} from '../src/distributions';
import {
  assetDistributions,
  projects,
  releaseAssets,
  releases,
  siteHosts,
  sites,
} from '../src/schema';

/**
 * M5 运行时验收(Distribution + Redirect Tracking)。
 *
 * 覆盖 V1_IMPLEMENTATION_PLAN.md §20.5:
 *   - GitHub / PAN 重定向目标解析正确;
 *   - 无任意 URL redirect(只允许 DB 中已审批的 http/https 目标);
 *   - PAN 失效(PENDING/DISABLED/INVALID/不安全 url)不影响其它 Distribution;
 *   - 跨租户访问被拒绝(asset/distribution 不属于当前 project 一律 null)。
 *
 * 用法:  pnpm --filter @cncopy/db verify:m5
 */
function applyMigrations(db: Database.Database): void {
  const dir = path.resolve(process.cwd(), 'migrations');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    const sql = readFileSync(path.join(dir, file), 'utf8');
    const statements = sql
      .split('--> statement-breakpoint')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const stmt of statements) db.exec(stmt);
  }
}

async function main(): Promise<void> {
  const raw = new Database(':memory:');
  raw.pragma('foreign_keys = ON');
  applyMigrations(raw);
  const db = createDb(raw);

  const results: Array<{ check: string; ok: boolean; detail: string }> = [];
  const check = (name: string, ok: boolean, detail: string): void => {
    results.push({ check: name, ok, detail });
  };

  // --- seed:两个租户 + release/asset/distribution ---
  const [projA] = await db
    .insert(projects)
    .values({ key: 'a', name: 'Project A', status: ProjectStatus.ACTIVE })
    .returning({ id: projects.id });
  const [projB] = await db
    .insert(projects)
    .values({ key: 'b', name: 'Project B', status: ProjectStatus.ACTIVE })
    .returning({ id: projects.id });
  if (!projA || !projB) throw new Error('seed failed: projects');

  const [siteA] = await db
    .insert(sites)
    .values({ project_id: projA.id, domain: 'a.example.cn', slug: 'a', status: SiteStatus.ACTIVE })
    .returning({ id: sites.id });
  const [siteB] = await db
    .insert(sites)
    .values({ project_id: projB.id, domain: 'b.example.cn', slug: 'b', status: SiteStatus.ACTIVE })
    .returning({ id: sites.id });
  if (!siteA || !siteB) throw new Error('seed failed: sites');

  await db.insert(siteHosts).values({
    site_id: siteA.id,
    hostname: 'a.example.cn',
    host_type: HostType.PRIMARY,
    is_canonical: true,
    enabled: true,
  });
  await db.insert(siteHosts).values({
    site_id: siteB.id,
    hostname: 'b.example.cn',
    host_type: HostType.PRIMARY,
    is_canonical: true,
    enabled: true,
  });

  const [relA] = await db
    .insert(releases)
    .values({ project_id: projA.id, github_release_id: 100, tag: 'v1.0.0' })
    .returning({ id: releases.id });
  const [relB] = await db
    .insert(releases)
    .values({ project_id: projB.id, github_release_id: 200, tag: 'v1.0.0' })
    .returning({ id: releases.id });
  if (!relA || !relB) throw new Error('seed failed: releases');

  const ghA1 = 'https://github.com/a/app/releases/download/v1.0.0/app-x64.exe';
  const [assetA1] = await db
    .insert(releaseAssets)
    .values({
      release_id: relA.id,
      project_id: projA.id,
      github_asset_id: 1001,
      name: 'app-x64.exe',
      size: 1000,
      browser_download_url: ghA1,
    })
    .returning({ id: releaseAssets.id });
  const [assetA2] = await db
    .insert(releaseAssets)
    .values({
      release_id: relA.id,
      project_id: projA.id,
      github_asset_id: 1002,
      name: 'app-arm64.dmg',
      size: 2000,
      browser_download_url: 'https://github.com/a/app/releases/download/v1.0.0/app-arm64.dmg',
    })
    .returning({ id: releaseAssets.id });
  const [assetB1] = await db
    .insert(releaseAssets)
    .values({
      release_id: relB.id,
      project_id: projB.id,
      github_asset_id: 2001,
      name: 'b-app.exe',
      size: 3000,
      browser_download_url: 'https://github.com/b/bapp/releases/download/v1.0.0/b-app.exe',
    })
    .returning({ id: releaseAssets.id });
  if (!assetA1 || !assetA2 || !assetB1) throw new Error('seed failed: release_assets');

  const [ghDist] = await db
    .insert(assetDistributions)
    .values({ asset_id: assetA1.id, type: DistributionType.GITHUB, provider: PanProvider.NONE, url: ghA1, status: DistributionStatus.READY })
    .returning({ id: assetDistributions.id });
  const [panReady] = await db
    .insert(assetDistributions)
    .values({ project_id: projA.id, type: DistributionType.PAN, provider: PanProvider.BAIDU, url: 'https://pan.baidu.com/s/abc', status: DistributionStatus.READY })
    .returning({ id: assetDistributions.id });
  const [panPending] = await db
    .insert(assetDistributions)
    .values({ project_id: projA.id, type: DistributionType.PAN, provider: PanProvider.QUARK, url: 'https://pan.quark.cn/s/pending', status: DistributionStatus.PENDING })
    .returning({ id: assetDistributions.id });
  const [panUnsafe] = await db
    .insert(assetDistributions)
    .values({ project_id: projA.id, type: DistributionType.PAN, provider: PanProvider.ALIYUN, url: 'javascript:alert(1)', status: DistributionStatus.READY })
    .returning({ id: assetDistributions.id });
  const [panCrossTenant] = await db
    .insert(assetDistributions)
    .values({ project_id: projB.id, type: DistributionType.PAN, provider: PanProvider.BAIDU, url: 'https://pan.baidu.com/s/b1', status: DistributionStatus.READY })
    .returning({ id: assetDistributions.id });
  if (!ghDist || !panReady || !panPending || !panUnsafe || !panCrossTenant) {
    throw new Error('seed failed: asset_distributions');
  }

  // --- assertions ---
  const githubUrl = await findGithubRedirectUrl(db, projA.id, assetA1.id);
  check('github-redirect-resolves', githubUrl === ghA1, `target=${githubUrl}`);

  const githubCross = await findGithubRedirectUrl(db, projB.id, assetA1.id);
  check('github-redirect-cross-tenant', githubCross === null, `target=${githubCross}`);

  const panUrl = (await findPanRedirect(db, projA.id, panReady.id))?.url ?? null;
  check('pan-redirect-resolves', panUrl === 'https://pan.baidu.com/s/abc', `target=${panUrl}`);

  const panProvider = (await findPanRedirect(db, projA.id, panReady.id))?.provider ?? null;
  check('pan-redirect-provider', panProvider === PanProvider.BAIDU, `provider=${panProvider}`);

  const panPendingUrl = (await findPanRedirect(db, projA.id, panPending.id))?.url ?? null;
  check('pan-pending-rejected', panPendingUrl === null, `target=${panPendingUrl}`);

  const panUnsafeUrl = (await findPanRedirect(db, projA.id, panUnsafe.id))?.url ?? null;
  check('pan-unsafe-rejected', panUnsafeUrl === null, `target=${panUnsafeUrl}`);

  const panCross = (await findPanRedirect(db, projB.id, panReady.id))?.url ?? null;
  check('pan-redirect-cross-tenant', panCross === null, `target=${panCross}`);

  const panCrossAsset = (await findPanRedirect(db, projA.id, panCrossTenant.id))?.url ?? null;
  check('pan-redirect-cross-project', panCrossAsset === null, `target=${panCrossAsset}`);

  const panCrossOk = (await findPanRedirect(db, projB.id, panCrossTenant.id))?.url ?? null;
  check('pan-redirect-own-project', panCrossOk === 'https://pan.baidu.com/s/b1', `target=${panCrossOk}`);

  const missingAsset = await findGithubRedirectUrl(db, projA.id, 999_999);
  check('github-redirect-missing-asset', missingAsset === null, `target=${missingAsset}`);

  const map = await listDistributionsForAssets(db, [assetA1.id]);
  const a1Dists = map.get(assetA1.id) ?? [];
  check(
    'list-distributions-by-asset',
    a1Dists.length === 1 && a1Dists.every((d) => d.type === DistributionType.GITHUB),
    `count=${a1Dists.length}`,
  );

  const panList = await listPanDistributionsForProject(db, projA.id);
  check(
    'list-pan-distributions-by-project',
    panList.length === 3 && panList.every((d) => d.projectId === projA.id),
    `count=${panList.length}`,
  );

  const emptyMap = await listDistributionsForAssets(db, []);
  check('list-distributions-empty', emptyMap.size === 0, `size=${emptyMap.size}`);

  // --- report ---
  const failed = results.filter((r) => !r.ok);
  console.log(
    JSON.stringify({ event: 'm5_acceptance', total: results.length, failed: failed.length }),
  );
  for (const r of results) {
    console.log(JSON.stringify(r));
  }
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
