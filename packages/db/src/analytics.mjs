// Shared by the standalone migrator and the application. No ORM dependency.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { lstatSync } from 'node:fs';

const tables = [
  'system_logs',
  'service_metrics',
  'gateway_metrics',
  'ad_events',
  'search_visits',
  'conversion_visits',
  'download_events',
  'download_sessions',
];

function analyticsPath(file) {
  return path.basename(file) === 'cncopy.db'
    ? path.join(path.dirname(file), 'analytics.db')
    : file + '.analytics.db';
}

function pair(db, schema) {
  if (
    !db
      .prepare(`SELECT 1 FROM ${schema}.sqlite_master WHERE type='table' AND name='cncopy_storage'`)
      .get()
  )
    return;
  return db.prepare(`SELECT id FROM ${schema}.cncopy_storage`).pluck().get();
}

function attach(db, file, create) {
  const dest = analyticsPath(file);
  const info = lstatSync(dest, { throwIfNoEntry: !create });
  if (info && !info.isFile()) throw new Error('Invalid analytics database path');
  db.prepare('ATTACH DATABASE ? AS analytics').run(dest);
  db.pragma('analytics.journal_mode = WAL');
}

const detach = `TRIGGER detach_conversion AFTER DELETE ON conversion_visits BEGIN
  UPDATE download_tickets SET conversion_visit_id=NULL WHERE conversion_visit_id=OLD.id;
END`;

function attachAnalytics(db, file) {
  if (file === ':memory:') return;
  const id = pair(db, 'main');
  if (!id) return; // Legacy database, portable snapshot, or independent event queue.
  attach(db, file, false);
  if (pair(db, 'analytics') !== id)
    throw new Error('Analytics database belongs to another installation');
  db.exec('CREATE TEMP ' + detach);
}

function copyTables(db, source, target) {
  for (const name of tables) {
    const objects = db
      .prepare(
        `SELECT type,sql FROM ${source}.sqlite_master
      WHERE tbl_name=? AND sql IS NOT NULL AND name!='detach_conversion' ORDER BY type DESC`,
      )
      .all(name);
    if (objects[0]?.type !== 'table') throw new Error('Missing analytics table: ' + name);
    for (const obj of objects) {
      if (obj.type === 'table') {
        // SQLite cannot enforce references to a different file. Preserve all
        // column definitions, defaults, primary keys and event deduplication indexes.
        const ddl = obj.sql.replace(/,\s*FOREIGN KEY [^,\n]+/gi, '');
        db.prepare(ddl.replace(/^CREATE TABLE /i, 'CREATE TABLE ' + target + '.')).run();
        db.exec(`INSERT INTO ${target}.${name} SELECT * FROM ${source}.${name}`);
        db.prepare(`DELETE FROM ${target}.sqlite_sequence WHERE name=?`).run(name);
        db.prepare(
          `INSERT INTO ${target}.sqlite_sequence SELECT * FROM ${source}.sqlite_sequence WHERE name=?`,
        ).run(name);
      } else if (obj.type === 'index') {
        db.prepare(obj.sql.replace(/^(CREATE (?:UNIQUE )?INDEX )/i, '$1' + target + '.')).run();
      } else throw new Error('Unexpected analytics object: ' + obj.type);
    }
  }
}

function splitAnalytics(db, file) {
  if (file === ':memory:') return;
  if (pair(db, 'main')) {
    if (!db.pragma('database_list').some((row) => row.name === 'analytics'))
      attachAnalytics(db, file);
    for (const name of tables) db.prepare(`SELECT 1 FROM analytics.${name} LIMIT 0`).get();
    return;
  }
  // WAL commits are atomic per file only. Commit the copy first, then retire
  // the source after rechecking the main database under a new write lock.
  const id = db
    .transaction(() => {
      db.exec('CREATE TABLE IF NOT EXISTS cncopy_split_pending (id TEXT PRIMARY KEY NOT NULL)');
      const pending = db.prepare('SELECT id FROM cncopy_split_pending').pluck().get();
      if (pending) return pending;
      const next = randomUUID();
      db.prepare('INSERT INTO cncopy_split_pending VALUES (?)').run(next);
      return next;
    })
    .immediate();
  attach(db, file, true);
  db.pragma('analytics.synchronous = FULL');
  const version = db
    .transaction(() => {
      const existing = pair(db, 'analytics');
      if (existing && existing !== id)
        throw new Error('Refusing to overwrite unrelated analytics.db');
      if (!existing) {
        if (db.prepare('SELECT 1 FROM analytics.sqlite_master LIMIT 1').get())
          throw new Error('Unexpected analytics file');
        db.exec('CREATE TABLE analytics.cncopy_storage (id TEXT PRIMARY KEY NOT NULL)');
        db.prepare('INSERT INTO analytics.cncopy_storage VALUES (?)').run(id);
      } else {
        for (const name of [...tables].reverse()) db.exec(`DROP TABLE analytics.${name}`);
      }
      copyTables(db, 'main', 'analytics');
      return db.pragma('main.data_version', { simple: true });
    })
    .immediate();
  db.transaction(() => {
    // Old processes may have written between commits. Never silently lose those rows.
    if (db.pragma('main.data_version', { simple: true }) !== version) {
      throw new Error('Concurrent writes, retry analytics migration');
    }
    for (const name of [...tables].reverse()) db.exec(`DROP TABLE main.${name}`);
    db.prepare('INSERT INTO main.cncopy_storage VALUES (?)').run(id);
    db.exec('DROP TABLE main.cncopy_split_pending');
  }).immediate();
}

function mergeAnalytics(db, snapshot) {
  const id = pair(db, 'main');
  if (!id) return;
  db.prepare('ATTACH DATABASE ? AS analytics').run(snapshot);
  db.transaction(() => {
    if (pair(db, 'analytics') !== id) throw new Error('Analytics snapshot mismatch');
    copyTables(db, 'analytics', 'main');
    db.exec('DELETE FROM main.cncopy_storage');
    db.exec('CREATE ' + detach);
  })();
}

export { analyticsPath, attachAnalytics, splitAnalytics, mergeAnalytics };
