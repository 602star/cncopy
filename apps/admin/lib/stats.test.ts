import { getDashboardOverview } from './dashboard';
import { syncHealth } from './sync-health';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createConnection,
  createDb,
  migrationsFolder,
  projects,
  sites,
  releases,
  releaseAssets,
  adCampaigns,
  redeemBatches,
  redeemCodes,
  downloadTickets,
  downloadSessions,
} from '@cncopy/db';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseStatsRange, StatsRangeError } from './stats-range';
import { readStats } from './stats';
import { rankSites } from './site-ranking';
import { statsCsv } from './stats-csv';

const now = new Date('2026-12-12T12:00:00Z');
const start = Date.parse('2026-12-08T16:00:00Z') / 1000;
const end = start + 86400;
function fixture() {
  const pool = createConnection(':memory:');
  for (const file of readdirSync(migrationsFolder())
    .filter((file) => file.endsWith('.sql'))
    .sort()) {
    pool.exec(readFileSync(path.join(migrationsFolder(), file), 'utf8'));
  }
  const db = createDb(pool);
  db.insert(projects).values({ id: 1, key: 'stats', name: 'Stats' }).run();
  db.insert(sites)
    .values([
      { id: 1, project_id: 1, domain: 'one.test' },
      { id: 2, project_id: 1, domain: 'two.test' },
    ])
    .run();
  db.insert(releases).values({ id: 1, project_id: 1, tag: 'v1' }).run();
  db.insert(releaseAssets)
    .values({
      id: 1,
      release_id: 1,
      project_id: 1,
      name: 'app.exe',
      size: 100,
      browser_download_url: 'https://example.com/app.exe',
    })
    .run();
  db.insert(adCampaigns).values({ id: 1, name: 'ads', creative: {} }).run();
  const visit = pool.prepare(
    'INSERT INTO conversion_visits(id,site_id,visitor_hash,guide_slug,guide_title,viewed_at,clicked_at) VALUES(?,?,?, ?,?,?,?)',
  );
  const ticket = pool.prepare(
    'INSERT INTO download_tickets(id,token_hash,site_id,asset_id,conversion_visit_id,created_at,expires_at) VALUES(?,?,?,1,?,?,?)',
  );
  const grant = pool.prepare(
    'INSERT INTO free_quota_grants(site_id,asset_id,ticket_id,visitor_id_hash,ip_hash,created_at) VALUES(?,1,?,?,?,?)',
  );
  const attempt = pool.prepare(
    'INSERT INTO download_attempts(id,ticket_id,state,is_range,bytes_sent,outcome,started_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',
  );
  return { pool, db, visit, ticket, grant, attempt };
}
const selected = () =>
  parseStatsRange(new URLSearchParams('range=custom&from=2026-12-09&to=2026-12-09&site_id=1'), now);

test('Shanghai day boundaries, inclusive end date and invalid inputs are independent of host TZ', () => {
  const at = new Date('2026-12-09T04:00:00Z');
  const today = parseStatsRange(new URLSearchParams('range=today'), at);
  assert.equal(today.from?.toISOString(), '2026-12-08T16:00:00.000Z');
  assert.equal(
    parseStatsRange(new URLSearchParams('range=7d'), at).from?.toISOString(),
    '2026-12-02T16:00:00.000Z',
  );
  assert.equal(selected().to.toISOString(), '2026-12-09T16:00:00.000Z');
  for (const query of [
    'range=invalid',
    'range=all&site_id=no',
    'range=all&site_id=0',
    'range=custom&from=2026-02-30&to=2026-03-01',
    'range=custom&from=2026-02-30T00:00:00Z&to=2026-03-01',
    'range=custom&from=2026-12-10&to=2026-12-09',
    'range=custom&from=2026-12-09T00:00:00&to=2026-12-10',
    'range=custom&from=2026-12-09',
  ]) {
    assert.throws(() => parseStatsRange(new URLSearchParams(query), now), StatsRangeError, query);
  }
});

test('site and upper/lower bounds apply to ads, redirects, daily trend and CSV scope', () => {
  const { pool, db } = fixture();
  try {
    const ad = pool.prepare(
      "INSERT INTO ad_events(site_id,campaign_id,slot_key,event_type,created_at) VALUES(?,1,'slot','rendered',?)",
    );
    for (const [site, time] of [
      [1, start - 1],
      [1, start],
      [1, end - 1],
      [1, end],
      [2, start + 1],
    ])
      ad.run(site, time);
    const event = pool.prepare(
      "INSERT INTO download_events(site_id,channel,created_at) VALUES(?,'github',?)",
    );
    event.run(1, start);
    event.run(1, end);
    event.run(2, start);
    const session = pool.prepare(
      "INSERT INTO download_sessions(site_id,asset_id,started_at,completed_at,created_at,request_count,outcome) VALUES(1,1,?,?,?,1,'success')",
    );
    session.run(start, start, start);
    session.run(end - 1, end - 1, end - 1);
    session.run(end, end, end);
    const result = readStats(db, selected());
    assert.equal(result.ads.views, 2);
    assert.equal(result.redirectChannels.find((row) => row.channel === 'github')?.count, 1);
    assert.equal(result.downloads.total, 2);
    assert.deepEqual(result.trend, [{ date: '2026-12-09', count: 2 }]);
    assert.equal(readStats(db, { ...selected(), siteId: 2 }).ads.views, 1);
    const csv = statsCsv(result, '=bad,"title"');
    assert.ok(csv.startsWith('\uFEFF'));
    assert.ok(csv.includes('时区,Asia/Shanghai'));
    assert.ok(csv.includes('结束时间（不含）,2026-12-09T16:00:00.000Z'));
    assert.ok(csv.includes('"\'=bad,""title"""'));
  } finally {
    pool.close();
  }
});

test('funnel is a visit cohort, retries deduplicate, Range/zero-byte success do not count as a full file', () => {
  const { pool, db, visit, ticket, grant, attempt } = fixture();
  try {
    visit.run(1, 1, 'v1', 'guide', '实用教程', start + 1, start + 2);
    visit.run(2, 1, 'v2', 'guide', '实用教程', start + 1, start + 2);
    visit.run(3, 1, 'v3', 'guide', '实用教程', start + 1, start + 2);
    visit.run(4, 1, 'v4', 'guide', '实用教程', start + 1, null);
    visit.run(5, 1, 'old', 'old-guide', '旧队列', start - 1, start + 1);
    visit.run(6, 2, 'other', 'guide', '其他站点', start + 1, start + 2);
    ticket.run(1, 't1', 1, 1, start + 3, start + 600);
    ticket.run(2, 't2', 1, 1, start + 4, start + 600); // same visit: another ticket must not increase people
    ticket.run(3, 't3', 1, 2, start + 3, start + 600);
    ticket.run(4, 't4', 1, null, start + 3, start + 600); // expired unused
    ticket.run(5, 't5', 1, null, end - 10, end + 600); // still valid at observation end
    ticket.run(6, 'old-ticket', 1, 5, start + 3, start + 600);
    ticket.run(7, 'other-ticket', 2, 6, start + 3, start + 600);
    ticket.run(8, 'zero-byte', 1, 3, start + 3, start + 600);
    for (const id of [1, 3, 4, 5])
      grant.run(1, id, `visitor-${id}`, 'ip', id === 5 ? end - 10 : start + 3);
    attempt.run('full', 1, 'ended', 0, 100, 'success', start + 5, start + 6);
    attempt.run('retry', 2, 'ended', 0, 100, 'success', start + 6, start + 7);
    attempt.run('range', 3, 'ended', 1, 50, 'success', start + 5, start + 6);
    attempt.run('old-full', 6, 'ended', 0, 100, 'success', start + 5, start + 6);
    attempt.run('other-full', 7, 'ended', 0, 100, 'success', start + 5, start + 6);
    attempt.run('not-modified', 8, 'ended', 0, 0, 'success', start + 5, start + 6);
    pool
      .prepare(
        "INSERT INTO download_events(site_id,channel,conversion_visit_id,created_at) VALUES(1,'github',4,?)",
      )
      .run(start + 7);
    const result = readStats(db, selected());
    assert.deepEqual(result.conversions.funnel, {
      visits: 4,
      clicked: 3,
      issued: 3,
      started: 3,
      succeeded: 1,
      github: 0,
      pan: 0,
    });
    assert.equal(result.conversions.guides.length, 1);
    assert.equal(result.conversions.guides[0]?.conversionRate, 0.25);
    assert.equal(result.conversions.freeDirect.issued, 4);
    assert.equal(result.conversions.freeDirect.started, 2);
    assert.equal(result.conversions.freeDirect.succeeded, 1);
    assert.equal(result.conversions.freeDirect.expiredUnused, 1);
    assert.equal(result.conversions.freeDirect.pendingUnused, 1);
    assert.equal(result.conversions.freeDirect.unusedRate, 1 / 3);
    // External jump only counts when linked to an actual click; it cannot raise the direct-success stage.
    pool.prepare('UPDATE conversion_visits SET clicked_at=? WHERE id=4').run(start + 2);
    const external = readStats(db, selected()).conversions.funnel;
    assert.equal(external.github, 1);
    assert.equal(external.succeeded, 1);
  } finally {
    pool.close();
  }
});

test('failure ranking deduplicates gateway/session records, respects observation end, and retention can detach attribution', () => {
  const { pool, db, visit, ticket, attempt } = fixture();
  try {
    visit.run(1, 1, 'v', 'guide', '教程', start, start + 1);
    ticket.run(1, 't', 1, 1, start + 2, start + 600);
    attempt.run('failed', 1, 'failed', 0, 0, 'UPSTREAM_ERROR', start + 3, start + 4);
    pool
      .prepare(
        "INSERT INTO download_sessions(site_id,asset_id,ticket_id,request_count,range_count,outcome,started_at,completed_at,created_at) VALUES(1,1,1,1,0,'UPSTREAM_ERROR',?,?,?)",
      )
      .run(start + 3, start + 4, start + 4);
    attempt.run('later', 1, 'failed', 0, 0, 'CLIENT_ABORT', end + 1, end + 2);
    assert.deepEqual(readStats(db, selected()).conversions.failures, [
      { reason: 'UPSTREAM_ERROR', count: 1 },
    ]);
    pool.prepare('DELETE FROM conversion_visits WHERE id=1').run();
    assert.equal(
      (
        pool.prepare('SELECT conversion_visit_id FROM download_tickets WHERE id=1').get() as {
          conversion_visit_id: null;
        }
      ).conversion_visit_id,
      null,
    );
  } finally {
    pool.close();
  }
});

test('redemption channel metrics use the selected issuance cohort and cannot include later redemptions', () => {
  const { pool, db } = fixture();
  try {
    db.insert(redeemBatches)
      .values({ id: 1, name: '渠道', quantity: 2, sales_channel: '渠道A' })
      .run();
    db.insert(redeemCodes)
      .values([
        {
          id: 1,
          site_id: 1,
          code_hash: 'one',
          code_prefix: 'ONE',
          batch_id: 1,
          used_count: 2,
          created_at: new Date(start * 1000),
        },
        {
          id: 2,
          site_id: 1,
          code_hash: 'old',
          code_prefix: 'OLD',
          batch_id: 1,
          used_count: 1,
          created_at: new Date((start - 1) * 1000),
        },
      ])
      .run();
    db.insert(downloadTickets)
      .values([
        {
          id: 1,
          token_hash: 'before-end',
          site_id: 1,
          asset_id: 1,
          code_id: 1,
          created_at: new Date((start + 10) * 1000),
          expires_at: new Date((end + 100) * 1000),
        },
        {
          id: 2,
          token_hash: 'after-end',
          site_id: 1,
          asset_id: 1,
          code_id: 1,
          created_at: new Date((end + 10) * 1000),
          expires_at: new Date((end + 100) * 1000),
        },
      ])
      .run();
    db.insert(downloadSessions)
      .values({
        site_id: 1,
        asset_id: 1,
        ticket_id: 1,
        code_id: 1,
        request_count: 1,
        bytes_sent: 100,
        outcome: 'success',
        started_at: new Date((start + 20) * 1000),
        completed_at: new Date((start + 21) * 1000),
        created_at: new Date((start + 21) * 1000),
      })
      .run();
    const channel = readStats(db, selected()).redeemChannels[0]!;
    assert.equal(channel.totalCodes, 1);
    assert.equal(channel.redeemedCodes, 1);
    assert.equal(channel.totalUses, 1);
    assert.equal(channel.avgBytesPerRedeemed, 100);
  } finally {
    pool.close();
  }
});

test('site health only counts visible releases of each site’s project', async () => {
  const { db, pool } = fixture();
  try {
    db.insert(projects).values({ id: 2, key: 'empty', name: 'Empty' }).run();
    db.insert(sites).values({ id: 3, project_id: 2, domain: 'three.test' }).run();
    db.insert(releases)
      .values([
        { project_id: 1, tag: 'beta', status: 'PRERELEASE', prerelease: true },
        { project_id: 2, tag: 'draft', draft: true },
        { project_id: 2, tag: 'gone', status: 'REMOVED' },
      ])
      .run();
    const dashboard = await getDashboardOverview(db, now);
    assert.deepEqual(
      dashboard.site_health.map((s) => s.release_count),
      [2, 2, 0],
    );
    assert.ok(dashboard.site_health[2]?.issues.some((i) => i.label === '暂无发布'));
  } finally {
    pool.close();
  }
});

test('dashboard, stats and CSV distinguish traffic, redemptions and complete transfers', async () => {
  const { db, pool, ticket, grant } = fixture();
  try {
    const at = new Date((start + 100) * 1000);
    const t = start + 10;
    ticket.run(1, 'free', 1, null, t, t + 500);
    grant.run(1, 1, 'visitor', 'ip', t);
    pool.exec(`INSERT INTO download_events(site_id,channel,created_at) VALUES
      (1,'redeem_fail:invalid',${t}), (1,'free_direct',${t}), (1,'free_direct_fail:quota',${t}),
      (1,'github',${t}), (1,'pan:ali',${t}), (1,'github',${start - 1}), (1,'github',${start + 100})`);
    const first = (await getDashboardOverview(db, at)).today;
    assert.equal(first.downloads.total, 0);
    assert.equal(readStats(db, selected()).siteRanking[0]?.successRate, null);
    assert.equal(first.redeems.success, 0);
    assert.equal(first.redeems.failed, 1);
    assert.equal(first.free_grants, 1);
    assert.equal(first.redirects, 2);
    db.insert(redeemCodes).values({ id: 1, site_id: 1, code_hash: 'h', code_prefix: 'P' }).run();
    ticket.run(2, 'expired', 1, null, t, t + 1);
    pool.exec(`UPDATE download_tickets SET code_id=1, status='EXPIRED' WHERE id=2;
      INSERT INTO download_sessions(site_id,asset_id,request_count,range_count,bytes_sent,outcome,started_at,created_at)
      VALUES (1,1,1,0,100,'success',${t},${t}), (1,1,1,1,100,'success',${t},${t}),
      (1,1,1,0,0,'success',${t},${t}), (2,1,1,0,10,'CLIENT_ABORT',${t},${t})`);
    const today = (await getDashboardOverview(db, at)).today;
    const data = readStats(db, parseStatsRange(new URLSearchParams('range=today'), at));
    assert.equal(today.downloads.total, 4);
    assert.equal(today.downloads.total, data.downloads.total);
    assert.equal(today.downloads.completed, 3);
    assert.equal(today.downloads.full_transfers, 1);
    assert.equal(today.downloads.total_bytes, 210);
    assert.deepEqual(
      today.downloads.by_site.map((s) => s.n),
      [3, 1],
    );
    assert.deepEqual(data.redeems, { success: 1, failed: 1, total: 2 });
    assert.equal(today.redeems.success, data.redeems.success);
    assert.deepEqual(
      data.siteRanking.map((r) => [
        r.domain,
        r.total,
        r.fullTransfers,
        r.successRate,
        r.redirects,
        r.redeems,
        r.bytesSent,
      ]),
      [
        ['one.test', 3, 1, 1, 2, 1, 200],
        ['two.test', 1, 0, 0, 0, 0, 10],
      ],
    );
    assert.ok(statsCsv(data, '全部').includes('整文件传输成功,1'));
    pool.exec(`INSERT INTO download_events(site_id,channel,created_at) VALUES
      (2,'github',${t}), (2,'github',${t}), (2,'pan',${t})`);
    const all = readStats(db, parseStatsRange(new URLSearchParams('range=today'), at));
    const sorted = rankSites(all.siteRanking, 'redirects');
    assert.equal(sorted[0]?.domain, 'two.test');
    assert.equal(all.siteRanking[0]?.domain, 'one.test');
    const csv = statsCsv({ ...all, siteRanking: sorted }, '全部');
    assert.ok(csv.includes('1,2,two.test,1,0,0.0%,0,3,0,10'));
    assert.ok(csv.includes('2,1,one.test,3,3,100.0%,1,2,1,200'));
    const other = readStats(db, { ...selected(), siteId: 2 });
    assert.equal(other.redeems.total + other.freeDirect.grants, 0);
    assert.deepEqual(other.siteRanking, [sorted[0]]);
    assert.ok(!statsCsv(other, 'two.test').includes('one.test'));
  } finally {
    pool.close();
  }
});

test('channel report uses indexed ticket lookups on a large issuance cohort', () => {
  const { db, pool } = fixture();
  try {
    pool.exec(`WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<3000)
      INSERT INTO redeem_codes(id,site_id,code_hash,code_prefix,valid_from,created_at)
      SELECT n,1,'hash'||n,'p',1,${start} FROM seq;
      WITH RECURSIVE seq(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM seq WHERE n<12000)
      INSERT INTO download_tickets(token_hash,code_id,site_id,asset_id,expires_at,created_at)
      SELECT 'tick'||n,1+(n%3000),1,1,${end},${start} FROM seq;`);
    const plan = pool
      .prepare(
        'EXPLAIN QUERY PLAN SELECT count(*) FROM download_tickets WHERE code_id=? AND created_at<?',
      )
      .all(1, end);
    assert.match(JSON.stringify(plan), /SEARCH .*download_tickets_code_created_site_idx/);
    const row = readStats(db, { ...selected(), siteId: null }).redeemChannels[0]!;
    assert.equal(row.redeemedCodes, 3000);
    assert.equal(row.totalUses, 12000);
  } finally {
    pool.close();
  }
});

test('当前账号按站点隔离，多个码按账号去重，CSV 无邮箱', () => {
  const { pool, db } = fixture();
  try {
    pool.exec(`
      INSERT INTO members(site_id,email,created_at,subscribed_at) VALUES
        (1,'a@example.test',1,1),(1,'b@example.test',1,NULL),(2,'a@example.test',1,1);
      INSERT INTO redeem_codes(site_id,member_id,code_hash,code_prefix,valid_from,created_at)
        VALUES(1,1,'hash1','M1',1,1),(1,1,'hash2','M2',1,1);
    `);
    const stats = readStats(db, selected());
    assert.deepEqual(stats.accounts, { total: 2, subscribed: 1, bound: 1 });
    assert.equal(readStats(db, { ...selected(), siteId: 2 }).accounts.bound, 0);
    assert.ok(!statsCsv(stats, 'one.test').includes('@example.test'));
  } finally {
    pool.close();
  }
});

test('同步巡检统一检查仓库、首同步、失败和调度超时', () => {
  const project = { github_owner: 'demo', github_repo: 'repo', last_sync_at: null,
    sync_status: null, next_sync_at: null, consecutive_failures: 0 };
  assert.equal(syncHealth(project), '尚未同步');
  assert.equal(syncHealth({ ...project, github_repo: null }), '未配置仓库');
  assert.equal(syncHealth({ ...project, consecutive_failures: 1 }), '同步失败');
  const synced = { ...project, last_sync_at: new Date(1000), next_sync_at: new Date(2000) };
  assert.equal(syncHealth(synced, 2500), '同步正常');
  assert.equal(syncHealth(synced, 2000000), '同步延迟');
});
