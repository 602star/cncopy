import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createConnection } from '@cncopy/db';
import { eventQueues, replayIsolated } from './event-queues';

test('队列只重放当前数据库的隔离记录，保持编号、容量上限和操作幂等', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'cncopy-queues-'));
  const control = path.join(root, 'test.db');
  const name = 'gateway-1234567890abcdef.db';
  const file = control + '.' + name;
  const q = createConnection(file);
  t.after(() => {
    q.close();
    rmSync(root, { recursive: true, force: true });
  });
  q.exec(`CREATE TABLE pending(event_id TEXT PRIMARY KEY,queued_at INTEGER,failures INTEGER,ready INTEGER,generation INTEGER,reason TEXT);
 CREATE TABLE dead AS SELECT * FROM pending;
 CREATE TABLE stats(id,n);
 INSERT INTO stats VALUES(1,0);
 CREATE TRIGGER counted AFTER INSERT ON pending BEGIN UPDATE stats SET n=n+1;END;
 CREATE TABLE config(capacity);
 INSERT INTO config VALUES(1);
 INSERT INTO dead VALUES('a',12,3,120,0,'RESTORED'),('b',13,3,120,0,'INVALID_JSON'),('c',14,3,120,1,'SQLITE_CONSTRAINT'),('d',15,3,120,1,'INVALID_JSON');`);
  symlinkSync(file, control + '.web-ad.db');
  assert.equal(eventQueues(1, control).length, 1);
  assert.equal(eventQueues(1, control)[0]?.replayable, 2);
  assert.throws(() => replayIsolated('web-ad.db', 1, control));
  assert.throws(() => replayIsolated('../test.db', 1, control));
  assert.equal(replayIsolated(name, 1, control), 1);
  assert.equal(replayIsolated(name, 1, control), 0);
  assert.deepEqual(q.prepare('SELECT * FROM pending').get(), {
    event_id: 'c',
    queued_at: 14,
    failures: 0,
    ready: 0,
    generation: 1,
    reason: '',
  });
  assert.equal(eventQueues(1, control)[0]?.oldest, 14);
  assert.equal(eventQueues(1, control)[0]?.isolated, 3);
});
