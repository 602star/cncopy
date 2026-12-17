/**
 * maintenance.ts 单元测试
 *
 * 使用 :memory: SQLite，每个测试独立创�?销毁，验证 5 个清理任务�?
 */

import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync, writeFileSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createPool, createDb, SETTINGS_KEYS } from '@cncopy/db';
import type { Db } from '@cncopy/db';

type Pool = ReturnType<typeof createPool>;
import {
  expireTickets,
  rotateAuditLogs,
  disableExpiredCodes,
  cleanMetrics,
  checkConsistency,
  runMaintenance,
  runBackupTask,
  readBackupSettings,
  pruneAutoBackups,
  backupsDir,
  pruneAdminSessions,
  pruneDownloadRecovery,
  AUTO_BACKUP_PREFIX,
} from './maintenance';

// ---- 辅助 ----

function createTestDb() {
  const pool = createPool('file::memory:');
  const db = createDb(pool);
  return { pool, db };
}

async function ensureTables(pool: ReturnType<typeof createPool>) {
  const statements = [
    `CREATE TABLE IF NOT EXISTS search_visits (id TEXT,created_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS members (id INTEGER PRIMARY KEY,bounced_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS mail_events (id INTEGER,member_id INTEGER,status TEXT,created_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS member_sessions (expires_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS member_challenges (expires_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS asset_distributions (id INTEGER PRIMARY KEY, project_id INTEGER, asset_id INTEGER, type TEXT, provider TEXT, url TEXT, access_code TEXT, status TEXT, sort_order INTEGER, operator_note TEXT, pan_health TEXT, verified_at INTEGER, created_at INTEGER, updated_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS conversion_visits (id INTEGER PRIMARY KEY, site_id INTEGER NOT NULL, visitor_hash TEXT NOT NULL, guide_slug TEXT NOT NULL, guide_title TEXT NOT NULL, viewed_at INTEGER NOT NULL, clicked_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS download_request_charges (request_hash TEXT PRIMARY KEY, ticket_id INTEGER NOT NULL, expires_at INTEGER NOT NULL,pending INTEGER DEFAULT 0)`,
    `CREATE TABLE IF NOT EXISTS ticket_issue_replays (key_hash TEXT PRIMARY KEY, binding_hash TEXT NOT NULL, response_ciphertext TEXT NOT NULL, expires_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS quota_recoveries (id INTEGER PRIMARY KEY,total INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS download_attempts (charge_hash TEXT,refunded INTEGER DEFAULT 0,id TEXT PRIMARY KEY, ticket_id INTEGER NOT NULL, state TEXT NOT NULL, is_range INTEGER NOT NULL DEFAULT 0, bytes_sent INTEGER NOT NULL DEFAULT 0, outcome TEXT, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)`,
    `CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      group_name TEXT, tags TEXT NOT NULL DEFAULT '[]',
      github_owner TEXT, github_repo TEXT, official_url TEXT, license_name TEXT,
      authorization_expires_at INTEGER, authorization_note TEXT, github_visibility TEXT NOT NULL DEFAULT 'PUBLIC',
      source_auth_mode TEXT NOT NULL DEFAULT 'NONE', status TEXT NOT NULL DEFAULT 'ACTIVE',
      last_sync_at INTEGER, next_sync_at INTEGER, sync_status TEXT,
      consecutive_failures INTEGER NOT NULL DEFAULT 0, last_error TEXT,
      github_etag TEXT, github_last_modified TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS sites (
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id),
      domain TEXT DEFAULT 'demo.test',slug TEXT, name_zh TEXT, brand_name TEXT, locale TEXT NOT NULL DEFAULT 'zh-CN',
      theme_json TEXT DEFAULT '{}', seo_json TEXT DEFAULT '{}', analytics_json TEXT DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS release_checks (url TEXT PRIMARY KEY,status TEXT,checked_at INTEGER,last_ok INTEGER,retries INTEGER DEFAULT 0,next_at INTEGER,lease_until INTEGER)`,
    `CREATE TABLE IF NOT EXISTS site_rules (site_id INTEGER PRIMARY KEY,github INTEGER,direct INTEGER)`,
    `CREATE TABLE IF NOT EXISTS releases (awaiting_assets INTEGER DEFAULT 0,
      id INTEGER PRIMARY KEY AUTOINCREMENT, project_id INTEGER NOT NULL REFERENCES projects(id),
      scheduled_at INTEGER,visible_since INTEGER,issue_note TEXT,upstream_missing INTEGER DEFAULT 0,
      github_release_id INTEGER NOT NULL, tag TEXT NOT NULL, name TEXT, body TEXT,
      published_at INTEGER, prerelease INTEGER NOT NULL DEFAULT 0, draft INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), updated_at INTEGER NOT NULL DEFAULT (unixepoch()),
      UNIQUE(project_id, github_release_id)
    )`,
    `CREATE TABLE IF NOT EXISTS release_assets (withdrawn INTEGER DEFAULT 0,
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
      code_id INTEGER REFERENCES redeem_codes(id),
      site_id INTEGER NOT NULL REFERENCES sites(id),
      asset_id INTEGER NOT NULL REFERENCES release_assets(id),
      expires_at INTEGER NOT NULL, consumed_at INTEGER,
      max_requests INTEGER NOT NULL DEFAULT 16, status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS free_quota_grants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      site_id INTEGER NOT NULL REFERENCES sites(id),
      asset_id INTEGER NOT NULL REFERENCES release_assets(id),
      ticket_id INTEGER NOT NULL REFERENCES download_tickets(id),
      visitor_id_hash TEXT NOT NULL,
      fp_hash TEXT,
      ip_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT NOT NULL, action TEXT NOT NULL,
      entity_type TEXT NOT NULL, entity_id INTEGER, before TEXT, after TEXT, ip_hash TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS obs_alert_states (
        fingerprint TEXT PRIMARY KEY, status TEXT, severity TEXT, summary TEXT, messages_json TEXT,
        first_fired_at INTEGER,last_fired_at INTEGER,last_notified_at INTEGER,resolved_at INTEGER,dedupe_count INTEGER,updated_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS download_feedback (id INTEGER PRIMARY KEY, site_id INTEGER, target TEXT, reason TEXT, reports INTEGER, resolved_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS card_inventory (code_id INTEGER PRIMARY KEY, issued_at INTEGER)`,
    `CREATE TABLE IF NOT EXISTS redeem_batches (id INTEGER PRIMARY KEY, name TEXT, sales_channel TEXT, quantity INTEGER)`,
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
      cpu_percent REAL,memory_bytes INTEGER,healthy INTEGER NOT NULL DEFAULT 1,reported_at INTEGER NOT NULL DEFAULT (unixepoch())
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
    `CREATE TABLE IF NOT EXISTS download_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, site_id INTEGER NOT NULL REFERENCES sites(id),
      asset_id INTEGER REFERENCES release_assets(id),
      channel TEXT NOT NULL, code_id INTEGER, ticket_id INTEGER, cache_status TEXT,
      bytes_sent INTEGER NOT NULL DEFAULT 0, country TEXT, referrer TEXT, ip_hash TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS system_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, level TEXT NOT NULL DEFAULT 'info',
      service TEXT NOT NULL, message TEXT NOT NULL, context TEXT,
      created_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL DEFAULT (unixepoch())
    )`,
    `CREATE TABLE IF NOT EXISTS admin_sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, sid_hash TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL DEFAULT (unixepoch()), expires_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL DEFAULT (unixepoch()), ip_hash TEXT, user_agent TEXT, revoked_at INTEGER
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
    assert.equal(report.results.length, 18);
    assert.equal(report.results.find(r => r.task === 'member-mail')?.status, 'ok');
    assert.ok(!report.results.some(r => r.task==='full-backup'));
    assert.equal(report.results.find(r=>r.task==='check-alerts')?.status,'ok');
    assert.equal(report.results.find(r => r.task === 'check-pan-health')?.status, 'ok');
    for (const r of report.results) {
      assert.ok(r.status === 'ok' || r.status === 'error');
    }
  });
});

describe('pruneAdminSessions', () => {
  let pool: Pool;
  let db: Db;

  before(async () => {
    const t = createTestDb();
    pool = t.pool;
    db = t.db;
    await ensureTables(pool);
  });

  after(() => { pool.close(); });

  it('删除已撤销与已过期的会话，保留有效会话', async () => {
    const now = Math.floor(Date.now() / 1000);
    const insert = pool.prepare(
      `INSERT INTO admin_sessions (sid_hash, expires_at, revoked_at) VALUES (?, ?, ?)`,
    );
    // 有效（未过期、未撤销）
    insert.run('active-1', now + 3600, null);
    // 已过期（未撤销）
    insert.run('expired-1', now - 3600, null);
    // 已撤销（未过期）
    insert.run('revoked-1', now + 3600, now);
    // 已撤销且已过期
    insert.run('revoked-expired-1', now - 3600, now);

    const result = await pruneAdminSessions(db);
    assert.equal(result.status, 'ok');
    assert.equal(result.count, 3);

    const rows = pool
      .prepare(`SELECT sid_hash FROM admin_sessions ORDER BY sid_hash`)
      .all() as Array<{ sid_hash: string }>;
    assert.deepEqual(rows.map((r) => r.sid_hash), ['active-1']);
  });
});

// ---- 定时备份任务（runBackupTask）----
// 快照目录由 resolveDbFile() 推导，故用临时文件 DB 并临时切换 DATABASE_URL。

describe('runBackupTask', () => {
  let dir: string;
  let dbFile: string;
  let pool: Pool;
  let db: Db;
  let prevDbUrl: string | undefined;

  before(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'cncopy-auto-backup-'));
    dbFile = path.join(dir, 'cncopy.db');
    prevDbUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = dbFile;
    pool = createPool(dbFile);
    db = createDb(pool);
    await ensureTables(pool);
  });

  after(() => {
    pool.close();
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    rmSync(dir, { recursive: true, force: true });
  });

  function setSettings(entries: Record<string, string>): void {
    const upsert = pool.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    );
    for (const [k, v] of Object.entries(entries)) upsert.run(k, v);
  }

  it('readBackupSettings: settings 优先，缺失回退默认', async () => {
    setSettings({
      [SETTINGS_KEYS.BACKUP_ENABLED]: 'true',
      [SETTINGS_KEYS.BACKUP_INTERVAL_HOURS]: '6',
      [SETTINGS_KEYS.BACKUP_RETENTION_DAYS]: '3',
    });
    const cfg = await readBackupSettings(db);
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.intervalHours, 6);
    assert.equal(cfg.retentionDays, 3);

    pool.prepare('DELETE FROM settings').run();
    const def = await readBackupSettings(db);
    assert.equal(def.enabled, false);
    assert.equal(def.intervalHours, 24);
    assert.equal(def.retentionDays, 14);
  });

  it('关闭时不生成快照', async () => {
    setSettings({ [SETTINGS_KEYS.BACKUP_ENABLED]: 'false' });
    const result = await runBackupTask(db);
    assert.equal(result.status, 'ok');
    assert.equal(result.message, 'disabled');
    assert.equal(existsSync(backupsDir()), false);
  });

  it('开启且到期时生成快照；周期内重复执行不重复快照', async () => {
    setSettings({
      [SETTINGS_KEYS.BACKUP_ENABLED]: 'true',
      [SETTINGS_KEYS.BACKUP_INTERVAL_HOURS]: '24',
      [SETTINGS_KEYS.BACKUP_RETENTION_DAYS]: '14',
    });
    const r1 = await runBackupTask(db);
    assert.equal(r1.status, 'ok');
    const files = readdirSync(backupsDir()).filter((f) => f.startsWith(AUTO_BACKUP_PREFIX));
    assert.equal(files.length, 1);

    // 第二次运行（周期内）应跳过。
    const r2 = await runBackupTask(db);
    assert.equal(r2.status, 'ok');
    assert.match(r2.message, /not due yet/);
    const files2 = readdirSync(backupsDir()).filter((f) => f.startsWith(AUTO_BACKUP_PREFIX));
    assert.equal(files2.length, 1);
  });

  it('pruneAutoBackups 只删保留窗口外的自动快照，不动手动/导入快照', () => {
    const backupDir = backupsDir();
    const mk = (name: string, mtime: Date) => {
      const p = path.join(backupDir, name);
      writeFileSync(p, 'x');
      utimesSync(p, mtime, mtime);
    };
    const old = new Date(Date.now() - 20 * 86400_000);
    const fresh = new Date();
    mk(`${AUTO_BACKUP_PREFIX}old.db`, old);
    mk(`${AUTO_BACKUP_PREFIX}fresh.db`, fresh);
    mk('cncopy-manual.db', old); // 手动快照，超出窗口也不删
    mk('cncopy-import-old.db', old); // 导入快照
    mk('readme.txt', old); // 非快照文件

    const removed = pruneAutoBackups(backupDir, 14);
    assert.equal(removed, 1);
    const names = readdirSync(backupDir);
    assert.ok(!names.includes(`${AUTO_BACKUP_PREFIX}old.db`));
    assert.ok(names.includes(`${AUTO_BACKUP_PREFIX}fresh.db`));
    assert.ok(names.includes('cncopy-manual.db'));
    assert.ok(names.includes('cncopy-import-old.db'));
    assert.ok(names.includes('readme.txt'));
  });

  it('目录中已有周期内的旧快照时，到期前不新建', async () => {
    // 上一条用例已写入 fresh 自动快照；周期内再跑应 not due yet。
    const r = await runBackupTask(db);
    assert.equal(r.status, 'ok');
    assert.match(r.message, /not due yet/);
  });
});

it('清理已确认记录，过期的在途预占只返还一次，保留有效预占', async () => {
  const { pool, db } = createTestDb();
  try {
    await ensureTables(pool);
    seedBase(pool);
    pool.exec(
      "INSERT INTO download_tickets (token_hash,code_id,site_id,asset_id,expires_at,consumed_at,max_requests) VALUES ('hold',1,1,1,unixepoch()+1000,unixepoch(),0)",
    );
    pool.exec(
      "INSERT INTO download_request_charges VALUES ('expired',1,0,0), ('abandoned',1,0,2), ('active',1,unixepoch()+60,1)",
    );
    pool.exec(
      "INSERT INTO download_attempts(id,ticket_id,charge_hash,state,started_at,updated_at) VALUES ('crash',1,'abandoned','transferring',1,1)",
    );
    const result = await pruneDownloadRecovery(db);
    assert.deepEqual(
      pool.prepare("SELECT state,refunded FROM download_attempts WHERE id='crash'").get(),
      { state: 'failed', refunded: 1 },
    );
    assert.equal(pool.prepare('SELECT total FROM quota_recoveries').pluck().get(), 1);
    assert.equal(result.status, 'ok', result.message);
    assert.equal(result.count, 2);
    assert.equal((await pruneDownloadRecovery(db)).count, 0);
    assert.deepEqual(pool.prepare('SELECT max_requests,consumed_at FROM download_tickets').get(), {
      max_requests: 1,
      consumed_at: null,
    });
    assert.deepEqual(pool.prepare('SELECT request_hash FROM download_request_charges').all(), [
      { request_hash: 'active' },
    ]);
  } finally {
    pool.close();
  }
});
