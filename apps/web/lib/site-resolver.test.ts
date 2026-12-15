import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool } from '@cncopy/db';

// 持有 in-memory SQLite 实例,供 mocked getPool 返回。
const holder = vi.hoisted(() => ({
  db: undefined as unknown as ReturnType<typeof createPool>,
}));

vi.mock('./db', () => ({
  getPool: () => holder.db,
}));

import { resolveSiteByHost } from './site-resolver';

function setupDb(): ReturnType<typeof createPool> {
  const db = createPool(':memory:');
  db.exec(`
    CREATE TABLE projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      key TEXT NOT NULL,
      name TEXT NOT NULL,
      github_visibility TEXT NOT NULL DEFAULT 'PUBLIC',
      license_name TEXT,
      official_url TEXT,
      docs_url TEXT,
      group_name TEXT, tags TEXT NOT NULL DEFAULT '[]',
      github_owner TEXT,
      github_repo TEXT
    );
    CREATE TABLE sites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      domain TEXT NOT NULL,
      slug TEXT,
      download_domain TEXT,
      name_zh TEXT,
      brand_name TEXT,
      locale TEXT NOT NULL DEFAULT 'zh-CN',
      logo_url TEXT,
      announcement TEXT,
      theme_json TEXT NOT NULL DEFAULT '{}',
      seo_json TEXT NOT NULL DEFAULT '{}',
      analytics_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'DRAFT'
    );
    CREATE TABLE site_hosts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id INTEGER NOT NULL,
      hostname TEXT NOT NULL,
      host_type TEXT NOT NULL DEFAULT 'PRIMARY',
      is_canonical INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX site_hosts_hostname_idx ON site_hosts(hostname);
    CREATE INDEX site_hosts_site_id_idx ON site_hosts(site_id);
  `);

  db.exec(`
    INSERT INTO projects (id, key, name, github_visibility) VALUES (1, 'demo', 'Demo Project', 'PUBLIC');
    INSERT INTO sites (id, project_id, domain, slug, download_domain, name_zh, brand_name, locale, status) VALUES
      (1, 1, 'demo.example.cn', 'demo', 'dl.demo.example.cn', '演示', '演示', 'zh-CN', 'ACTIVE'),
      (2, 1, 'disabled.example.cn', 'disabled', NULL, NULL, NULL, 'zh-CN', 'DISABLED'),
      (3, 1, 'mixed.example.cn', 'mixed', NULL, NULL, NULL, 'zh-CN', 'ACTIVE');
    UPDATE sites SET announcement = '{"text":"公告"}' WHERE id = 1;
    INSERT INTO site_hosts (site_id, hostname, host_type, is_canonical, enabled) VALUES
      (1, 'demo.example.cn', 'PRIMARY', 1, 1),
      (1, 'www.demo.example.cn', 'ALIAS', 0, 1),
      (1, 'dl.demo.example.cn', 'DOWNLOAD', 0, 1),
      (2, 'disabled.example.cn', 'PRIMARY', 1, 1),
      (3, 'MiXeD.eXaMpLe.cn', 'PRIMARY', 1, 1);
  `);
  return db;
}

beforeEach(() => {
  holder.db = setupDb();
});

describe('resolveSiteByHost', () => {
  it('解析 PRIMARY host', async () => {
    const res = await resolveSiteByHost('demo.example.cn');
    expect(res.kind).toBe('primary');
    if (res.kind === 'primary') {
      expect(res.site.id).toBe(1);
      expect(res.site.announcement?.text).toBe('公告');
      expect(res.site.domain).toBe('demo.example.cn');
    }
  });

  it('解析 ALIAS host 并 301 到 canonical PRIMARY', async () => {
    const res = await resolveSiteByHost('www.demo.example.cn');
    expect(res.kind).toBe('alias');
    if (res.kind === 'alias') {
      expect(res.redirectTo).toBe('demo.example.cn');
    }
  });

  it('解析 DOWNLOAD host', async () => {
    const res = await resolveSiteByHost('dl.demo.example.cn');
    expect(res.kind).toBe('download');
  });

  it('未知 host 返回 unknown(负缓存)', async () => {
    const res = await resolveSiteByHost('nope.invalid.cn');
    expect(res.kind).toBe('unknown');
  });

  it('DISABLED 站点返回 disabled', async () => {
    const res = await resolveSiteByHost('disabled.example.cn');
    expect(res.kind).toBe('disabled');
  });

  it('hostname 大小写 + 端口规范化', async () => {
    const res = await resolveSiteByHost('WWW.DEMO.EXAMPLE.CN:8080');
    expect(res.kind).toBe('alias');
    if (res.kind === 'alias') {
      expect(res.redirectTo).toBe('demo.example.cn');
    }
  });

  it('历史混合大小写 hostname 经 lower() 兜底命中', async () => {
    const res = await resolveSiteByHost('mixed.example.cn');
    expect(res.kind).toBe('primary');
    if (res.kind === 'primary') {
      expect(res.site.id).toBe(3);
      expect(res.site.domain).toBe('mixed.example.cn');
    }
  });
});
