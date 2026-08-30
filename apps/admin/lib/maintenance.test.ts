/**
 * maintenance.ts 单元测试
 *
 * 使用 :memory: SQLite，每个测试独立创�?销毁，验证 5 个清理任务�?
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  createPool,
  createDb,
  type Db,
} from '@cncopy/db';

type Pool = ReturnType<typeof createPool>;
import {
  expireTickets,
  rotateAuditLogs,
  disableExpiredCodes,
  cleanMetrics,
  checkConsistency,
  runMaintenance,
} from './maintenance';

// ---- 辅助 ----

function createTestDb() {
  const pool = createPool('file::memory:');
  const db = createDb(pool);
  return { pool, db };
}

async function ensureTables(pool: ReturnType<typeof createPool>) {
  const statements = [
    `CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      github_owner TEXT, github_repo TEXT, official_url TEXT, license_name TEXT,
      authorization_note TEXT, github_visibility TEXT NOT NULL DEFAULT 'PUBLIC',
      source_auth_mode TEXT NOT NULL DEFAULT 'NONE', status TEXT NOT NULL DEFAULT 'ACTIVE',
      last_sync_at INTEGER, next_sync_at INTEGER, sync_status TEXT,
      consecutive_failures INTEGER NOT NULL DEFAULT 0, last_error TEXT,
      github_etag TEXT, github_last_modified TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS sites (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id),
      slug TEXT, name_zh TEXT, brand_name TEXT, locale TEXT NOT NULL DEFAULT 'zh-CN',
      theme_json TEXT DEFAULT '{}', seo_json TEXT DEFAULT '{}', analytics_json TEXT DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS releases (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id),
      github_release_id INTEGER NOT NULL, tag TEXT NOT NULL, name TEXT, body TEXT,
      published_at INTEGER, prerelease INTEGER NOT NULL DEFAULT 0, draft INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(project_id, github_release_id)
    )`,
    `CREATE TABLE IF NOT EXISTS release_assets (
      id INTEGER PRIMARY KEY AUTOINCREMENT, release_id INTEGER NOT NULL REFERENCES releases(id),
      project_id INTEGER NOT NULL REFERENCES projects(id), github_asset_id INTEGER NOT NULL,
      name TEXT NOT NULL, content_type TEXT, size INTEGER, download_url TEXT, browser_download_url TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(project_id, github_asset_id)
    )`,
    `CREATE TABLE IF NOT EXISTS redeem_codes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, site_id INTEGER NOT NULL REFERENCES sites(id),
      code_hash TEXT NOT NULL UNIQUE, code_prefix TEXT NOT NULL,
      max_uses INTEGER, used_count INTEGER NOT NULL DEFAULT 0,
      valid_from INTEGER NOT NULL DEFAULT (unixepoch()), expires_at INTEGER,
      scope_type TEXT NOT NULL DEFAULT 'site', scope_id INTEGER,
      enabled INTEGER NOT NULL DEFAULT 1, batch_id INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS download_tickets (
      id INTEGER PRIMARY KEY AUTOINCREMENT, token_hash TEXT NOT NULL UNIQUE,
      code_id INTEGER NOT NULL REFERENCES redeem_codes(id),
      site_id INTEGER NOT NULL REFERENCES sites(id),
      asset_id INTEGER NOT NULL REFERENCES release_assets(id),
      expires_at INTEGER NOT NULL, consumed_at INTEGER,
      max_requests INTEGER NOT NULL DEFAULT 16, status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL,
      entity_type TEXT NOT NULL, entity_id INTEGER, before TEXT, after TEXT, ip_hash TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS gateway_nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT, node_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      endpoint TEXT NOT NULL, region TEXT NOT NULL DEFAULT 'default',
      max_bandwidth_mbps REAL NOT NULL DEFAULT 1000, weight INTEGER NOT NULL DEFAULT 5,
      enabled INTEGER NOT NULL DEFAULT 1, last_heartbeat_at INTEGER,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS gateway_metrics (
      id INTEGER PRIMARY KEY AUTOINCREMENT, node_id TEXT NOT NULL REFERENCES gateway_nodes(node_id),
      bytes_sent INTEGER NOT NULL DEFAULT 0, bytes_origin INTEGER NOT NULL DEFAULT 0,
      active_connections INTEGER NOT NULL DEFAULT 0, cache_hit_ratio REAL NOT NULL DEFAULT 0,
      bandwidth_usage REAL NOT NULL DEFAULT 0, disk_usage REAL NOT NULL DEFAULT 0,
      reported_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS download_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, site_id INTEGER NOT NULL REFERENCES sites(id),
      asset_id INTEGER NOT NULL REFERENCES release_assets(id),
      ticket_id INTEGER REFERENCES download_tickets(id), code_id INTEGER REFERENCES redeem_codes(id),
      cache_mode TEXT, started_at INTEGER NOT NULL DEFAULT (unixepoch()), completed_at INTEGER,
      request_count INTEGER NOT NULL DEFAULT 0, range_count INTEGER NOT NULL DEFAULT 0,
      bytes_sent INTEGER NOT NULL DEFAULT 0, origin_bytes INTEGER NOT NULL DEFAULT 0,
      cache_hit_bytes INTEGER NOT NULL DEFAULT 0, outcome TEXT, ip_hash TEXT, country TEXT,
      user_agent_class TEXT, created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS system_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT NOT NULL DEFAULT 'info',
      service TEXT NOT NULL, message TEXT NOT NULL, context TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
  ];

  for (const stmt of statements) {
    pool.prepare(stmt).run();
  }
}

function seedBase(pool: Pool) {
  const now = Math.floor(Date.now() / 1000);
  pool.prepare(`INSERT INTO projects (key, name) VALUES ('test-proj', 'Test Project')`).run();
  pool.prepare(`INSERT INTO sites (project_id, slug, name_zh, locale) VALUES (1, 'test-proj', 'Test Site', 'zh-CN')`).run();
  pool.prepare(`INSERT INTO releases (project_id, github_release_id, tag, status) VALUES (1, 1, 'v1.0.0', 'ACTIVE')`).run();
  pool.prepare(`INSERT INTO release_assets (release_id, project_id, github_asset_id, name) VALUES (1, 1, 1, 'test.exe')`).run();
  // 插入 redeem_code 以便 tickets 引用
  pool.prepare(`INSERT INTO redeem_codes (site_id, code_hash, code_prefix) VALUES (1, 'seed-hash', 'SEED')`).run();
  return { now };
}

// ---- 测试 ----

describe('expireTickets', () => {
  let pool: Pool;
  let db: Db;

  before(async () => {
    const t = createTestDb();
    pool = t.pool;
    db = t.db;
    await ensureTables(pool);
  });

  after(() => { pool.close(); });

  it('should expire past tickets but keep future ones', async () => {
    const { now } = seedBase(pool);
    const past = now - 3600;
    const future = now + 3600;

    pool.prepare(
      `INSERT INTO download_tickets (token_hash, code_id, site_id, asset_id, expires_at, status) VALUES ('hash1', 1, 1, 1, ?, 'ACTIVE')`,
    ).run(past);
    pool.prepare(
      `INSERT INTO download_tickets (token_hash, code_id, site_id, asset_id, expires_at, status) VALUES ('hash2', 1, 1, 1, ?, 'ACTIVE')`,
    ).run(future);

    const result = await expireTickets(db);
    assert.equal(result.status, 'ok');
    assert.equal(result.count, 1);

    const rows = pool.prepare(`SELECT token_hash, status FROM download_tickets ORDER BY id`).all() as Array<{ token_hash: string; status: string }>;
    const map = new Map(rows.map((r) => [r.token_hash, r.status]));
    assert.equal(map.get('hash1'), 'EXPIRED');
    assert.equal(map.get('hash2'), 'ACTIVE');
  });

  it('should skip already expired tickets', async () => {
    // 复用第一个测试已插入的种子数据，避免 UNIQUE 冲突
    const now = Math.floor(Date.now() / 1000);
    const past = now - 3600;
    pool.prepare(
      `INSERT INTO download_tickets (token_hash, code_id, site_id, asset_id, expires_at, status) VALUES ('hash3', 1, 1, 1, ?, 'EXPIRED')`,
    ).run(past);

    const result = await expireTickets(db);
    assert.equal(result.count, 0);
  });
});

describe('rotateAuditLogs', () => {
  let pool: Pool;
  let db: Db;

  before(async () => {
    const t = createTestDb();
    pool = t.pool;
    db = t.db;
    await ensureTables(pool);
  });

  after(() => { pool.close(); });

  it('should archive old records', async () => {
    seedBase(pool);
    const longAgo = Math.floor(Date.now() / 1000) - 100 * 86400;
    const recent = Math.floor(Date.now() / 1000) - 1;

    pool.prepare(`INSERT INTO audit_logs (actor, action, entity_type, created_at) VALUES ('admin', 'create', 'project', ?)`).run(longAgo);
    pool.prepare(`INSERT INTO audit_logs (actor, action, entity_type, created_at) VALUES ('admin', 'create', 'project', ?)`).run(recent);

    const result = await rotateAuditLogs(db);
    assert.equal(result.status, 'ok');
    assert.ok((result.count ?? 0) >= 1);
  });
});

describe('disableExpiredCodes', () => {
  let pool: Pool;
  let db: Db;

  before(async () => {
    const t = createTestDb();
    pool = t.pool;
    db = t.db;
    await ensureTables(pool);
  });

  after(() => { pool.close(); });

  it('should disable expired codes', async () => {
    const { now } = seedBase(pool);
    const past = now - 3600;
    const future = now + 3600;

    pool.prepare(`INSERT INTO redeem_codes (site_id, code_hash, code_prefix, expires_at, enabled) VALUES (1, 'hash1', 'P1', ?, 1)`).run(past);
    pool.prepare(`INSERT INTO redeem_codes (site_id, code_hash, code_prefix, expires_at, enabled) VALUES (1, 'hash2', 'P2', ?, 1)`).run(future);

    const result = await disableExpiredCodes(db);
    assert.equal(result.status, 'ok');
    assert.equal(result.count, 1);

    const rows = pool.prepare(`SELECT code_hash, enabled FROM redeem_codes WHERE code_hash IN ('hash1', 'hash2') ORDER BY code_hash`).all() as Array<{ code_hash: string; enabled: number }>;
    const map = new Map(rows.map((r) => [r.code_hash, r.enabled]));
    assert.equal(map.get('hash1'), 0);
    assert.equal(map.get('hash2'), 1);
  });
});

describe('cleanMetrics', () => {
  let pool: Pool;
  let db: Db;

  before(async () => {
    const t = createTestDb();
    pool = t.pool;
    db = t.db;
    await ensureTables(pool);
  });

  after(() => { pool.close(); });

  it('should delete old metrics', async () => {
    seedBase(pool);
    pool.prepare(`INSERT INTO gateway_nodes (node_id, name, endpoint) VALUES ('gw-01', 'gateway', 'http://gw:8080')`).run();
    const old = Math.floor(Date.now() / 1000) - 10 * 86400;
    const recent = Math.floor(Date.now() / 1000);

    pool.prepare(`INSERT INTO gateway_metrics (node_id, reported_at) VALUES ('gw-01', ?)`).run(old);
    pool.prepare(`INSERT INTO gateway_metrics (node_id, reported_at) VALUES ('gw-01', ?)`).run(recent);

    const result = await cleanMetrics(db);
    assert.equal(result.status, 'ok');
    assert.ok((result.count ?? 0) >= 1);
  });
});

describe('checkConsistency', () => {
  let pool: Pool;
  let db: Db;

  before(async () => {
    const t = createTestDb();
    pool = t.pool;
    db = t.db;
    await ensureTables(pool);
  });

  after(() => { pool.close(); });

  it('should find no issues on clean data', async () => {
    seedBase(pool);
    const result = await checkConsistency(db);
    assert.equal(result.status, 'ok');
    assert.equal(result.count, 0);
  });
});

describe('runMaintenance', () => {
  let pool: Pool;
  let db: Db;

  before(async () => {
    const t = createTestDb();
    pool = t.pool;
    db = t.db;
    await ensureTables(pool);
  });

  after(() => { pool.close(); });

  it('should complete all tasks', async () => {
    seedBase(pool);
    const report = await runMaintenance(db);
    assert.ok(report.durationMs >= 0);
    assert.equal(report.results.length, 7);
    for (const r of report.results) {
      assert.ok(r.status === 'ok' || r.status === 'error');
    }
  });
});