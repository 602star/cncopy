import { createDb, createPool } from '@cncopy/db';
import { submitAllActiveSites } from './runner';

/**
 * seo-submit worker CLI 入口:
 *  1. 扫描 ACTIVE 站点,构造每个站最近的公开 Release URL(与 sitemap 同源);
 *  2. 若配置 INDEXNOW_KEY,逐条提交到 IndexNow(indexnow.org);
 *  3. 全程 best-effort:单站失败不影响其他站,不阻塞发布。
 *
 * 注:github-sync 在同步到新增/更新 Release 时也会自动调用 submitProjectReleases
 * 执行增量推送;本 CLI 用于人工或定时全量补推。
 */

async function main(): Promise<void> {
  const pool = createPool();
  const db = createDb(pool);
  try {
    const summary = await submitAllActiveSites(db);
    if (summary.skipped) {
      console.log(JSON.stringify({ event: 'seo_submit_skipped', reason: summary.reason }));
      return;
    }

    for (const outcome of summary.outcomes) {
      if (outcome.error) {
        console.error(
          JSON.stringify({ event: 'seo_submit_error', site: outcome.domain, message: outcome.error }),
        );
      }
    }

    console.log(
      JSON.stringify({
        event: 'seo_submit_completed',
        sites: summary.sites,
        submitted: summary.submitted,
        errored: summary.errored,
      }),
    );
  } finally {
    pool.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
