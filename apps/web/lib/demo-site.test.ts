import { describe, expect, it } from 'vitest';
import { createPool, SETTINGS_KEYS } from '@cncopy/db';
import {
  buildDemoSite,
  DEMO_SITE_CONTENT,
  DEMO_SITE_ID,
  getDemoDistributionsForAssets,
  getDemoReleaseByTag,
  listDemoReleases,
  shouldServeDemoSite,
} from './demo-site';

function createTestPool() {
  const pool = createPool(':memory:');
  pool.exec(`
    CREATE TABLE settings (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE sites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      status TEXT NOT NULL DEFAULT 'DRAFT'
    );
  `);
  return pool;
}

describe('demo-site', () => {
  it('无已上线站点且默认开启时展示示范测试站', () => {
    const pool = createTestPool();
    expect(shouldServeDemoSite(pool)).toBe(true);

    // 仅存在 DRAFT / DISABLED 站点时仍允许展示示范站
    pool.prepare("INSERT INTO sites (status) VALUES ('DRAFT')").run();
    expect(shouldServeDemoSite(pool)).toBe(true);

    // 一旦存在 ACTIVE 正式站点，自动关闭示范站回退
    pool.prepare("INSERT INTO sites (status) VALUES ('ACTIVE')").run();
    expect(shouldServeDemoSite(pool)).toBe(false);
  });

  it('在后台关闭 web.demo_site_enabled 后不再展示示范测试站', () => {
    const pool = createTestPool();
    pool
      .prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
      .run(SETTINGS_KEYS.WEB_DEMO_SITE_ENABLED, 'false', Date.now());
    expect(shouldServeDemoSite(pool)).toBe(false);
  });

  it('构造完整的示范站点、内容与多平台发布资产', () => {
    const site = buildDemoSite('192.168.1.20:3456');
    expect(site.id).toBe(DEMO_SITE_ID);
    expect(site.domain).toBe('192.168.1.20');
    expect(DEMO_SITE_CONTENT.home.features.length).toBeGreaterThan(0);

    const releases = listDemoReleases('changelog');
    expect(releases.length).toBeGreaterThanOrEqual(2);
    const detail = getDemoReleaseByTag(releases[0]!.tag);
    expect(detail).not.toBeNull();
    expect(detail!.assets.length).toBeGreaterThanOrEqual(3);

    const dists = getDemoDistributionsForAssets(detail!.assets.map((a) => a.id));
    expect(dists.size).toBe(detail!.assets.length);
  });
});
