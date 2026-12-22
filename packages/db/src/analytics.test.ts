import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, renameSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { createConnection, migrationsFolder } from './client';
import { splitAnalytics } from './analytics.mjs';
import { runMigrations } from './migrate';
import { snapshotDbTo } from './backup';

test('legacy data survives split, repeated startup, cross-file queries and portable restore', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cncopy split '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'cncopy.db');
  const aux = path.join(dir, 'analytics.db');
  const folder = migrationsFolder();
  const legacy = new Database(file);
  legacy.exec(
    'CREATE TABLE __drizzle_migrations(id SERIAL PRIMARY KEY, hash text NOT NULL, created_at numeric)',
  );
  const journal = JSON.parse(readFileSync(path.join(folder, 'meta/_journal.json'), 'utf8'));
  for (const entry of journal.entries.slice(0, 39)) {
    const sql = readFileSync(path.join(folder, entry.tag + '.sql'), 'utf8');
    legacy.exec(sql);
    legacy
      .prepare('INSERT INTO __drizzle_migrations(hash,created_at) VALUES (?,?)')
      .run(createHash('sha256').update(sql).digest('hex'), entry.when);
  }
  legacy.exec(`
    INSERT INTO projects(id,key,name,created_at,updated_at) VALUES(1,'old','Old',1,1);
    INSERT INTO sites(id,project_id,domain,theme_json,seo_json,analytics_json,created_at,updated_at) VALUES(1,1,'old.test','{}','{}','{}',1,1);
    INSERT INTO conversion_visits VALUES(1,1,'visitor','test','Test',1,1);
    INSERT INTO download_events(site_id,channel,created_at,event_id,conversion_visit_id) VALUES(1,'github',1,'once',1);
    INSERT INTO system_logs(id,service,message,created_at) VALUES (3,'admin','retain',1),(9,'admin','expire',2);
    DELETE FROM system_logs WHERE id=9;
  `);
  legacy.close();
  runMigrations(file);
  runMigrations(file);
  const db = createConnection(file);
  assert.equal(
    db
      .prepare("SELECT count(*) FROM main.sqlite_master WHERE name='download_events'")
      .pluck()
      .get(),
    0,
  );
  assert.equal(
    db.prepare('SELECT domain FROM sites JOIN download_events ON sites.id=site_id').pluck().get(),
    'old.test',
  );
  assert.equal(db.prepare('SELECT count(*) FROM analytics.system_logs').pluck().get(), 1);
  assert.equal(
    db.prepare("INSERT INTO system_logs(service,message,created_at) VALUES('web','next',3)").run()
      .lastInsertRowid,
    10,
  );
  assert.throws(
    () =>
      db.exec(
        "INSERT INTO download_events(site_id,channel,created_at,event_id) VALUES(1,'github',1,'once')",
      ),
    /UNIQUE/,
  );
  db.close();
  const backup = path.join(dir, 'snapshot.db');
  await snapshotDbTo(backup, file);
  const probe = new Database(backup, { readonly: true });
  assert.equal(probe.prepare('SELECT count(*) FROM system_logs').pluck().get(), 2);
  assert.deepEqual(probe.pragma('foreign_key_check'), []);
  probe.close();
  execFileSync(process.execPath, [path.resolve(folder, '../../../scripts/run-migrate.mjs')], {
    env: { ...process.env, DATABASE_URL: backup, APP_RUNTIME_DIR: '', CNCOPY_RELEASE_DIR: '' },
  });
  const restored = createConnection(backup);
  assert.equal(restored.prepare('SELECT count(*) FROM analytics.download_events').pluck().get(), 1);
  restored.exec('DELETE FROM conversion_visits');
  assert.equal(
    restored.prepare('SELECT conversion_visit_id FROM download_events').pluck().get(),
    null,
  );
  restored.close();
  renameSync(aux, aux + '.old');
  assert.throws(() => runMigrations(file), /ENOENT/);
  renameSync(backup + '.analytics.db', aux);
  assert.throws(() => createConnection(file), /another installation/);
});

test('retry after the analytics commit keeps the authoritative source until cutover', (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'cncopy-retry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'cncopy.db');
  const db = new Database(file);
  const folder = migrationsFolder();
  const journal = JSON.parse(readFileSync(path.join(folder, 'meta/_journal.json'), 'utf8'));
  for (const entry of journal.entries) {
    db.exec(readFileSync(path.join(folder, entry.tag + '.sql'), 'utf8'));
  }
  db.exec(`
    INSERT INTO system_logs(service,message,created_at) VALUES('web','first',1);
    CREATE TRIGGER simulate_interruption BEFORE INSERT ON cncopy_storage
      BEGIN SELECT RAISE(ABORT,'interrupted'); END;
  `);
  assert.throws(() => splitAnalytics(db, file), /interrupted/);
  assert.equal(db.prepare('SELECT count(*) FROM main.system_logs').pluck().get(), 1);
  db.exec(`
    DROP TRIGGER simulate_interruption;
    INSERT INTO system_logs(service,message,created_at) VALUES('admin','second',2);
  `);
  db.close();
  const retry = new Database(file);
  splitAnalytics(retry, file);
  assert.equal(retry.prepare('SELECT count(*) FROM analytics.system_logs').pluck().get(), 2);
  retry.close();
});
