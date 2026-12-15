import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import console from 'node:console';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

/* global fetch, AbortSignal */

const root = fileURLToPath(new URL('../', import.meta.url));
const fixture = mkdtempSync(path.join(tmpdir(), 'cncopy-standalone-'));
const dbRequire = createRequire(path.join(root, 'packages/db/package.json'));
const Database = dbRequire('better-sqlite3');
const { drizzle } = dbRequire('drizzle-orm/better-sqlite3');
const { migrate } = dbRequire('drizzle-orm/better-sqlite3/migrator');
const dbFile = path.join(fixture, 'data', 'cncopy.db');
mkdirSync(path.dirname(dbFile), { recursive: true });
const db = new Database(dbFile);
migrate(drizzle(db), { migrationsFolder: path.join(root, 'packages/db/migrations') });
db.close();
const env = {
  ...process.env, NODE_ENV: 'production', NODE_PATH: '', DATABASE_URL: dbFile,
  UPLOAD_ROOT: path.join(fixture, 'data', 'uploads'),
  ADMIN_USERNAME: 'admin', ADMIN_PASSWORD: 'standalone-smoke-password', SESSION_SECRET: 'standalone-smoke-session-secret',
  CARD_SIGNING_SECRET: randomBytes(32).toString('hex'),
  CARD_DERIVATION_SECRET: randomBytes(32).toString('hex'),
  REDEEM_CODE_PEPPER: randomBytes(32).toString('hex'),
  TICKET_SIGNING_SECRET: 'standalone-smoke-ticket-secret',
};
const seeded = spawnSync(process.execPath, [dbRequire.resolve('tsx/cli'), path.join(root, 'packages/db/scripts/seed.ts')], {
  cwd: fixture, env, encoding: 'utf8',
});
assert.equal(seeded.status, 0, seeded.stderr);

const children = [];
const logs = [];
async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  return port;
}
async function request(base, url, options = {}) {
  const response = await fetch(base + url, { ...options, signal: AbortSignal.timeout(10000) });
  assert.equal(response.status, 200, `${url}: ${response.status} ${await response.clone().text()}`);
  return response;
}
try {
  const bases = {};
  for (const app of ['web', 'admin']) {
    const prepared = spawnSync(process.execPath, [path.join(root, 'scripts/prepare-standalone.mjs'), app], { encoding: 'utf8' });
    assert.equal(prepared.status, 0, prepared.stderr);
    const stage = path.join(fixture, app);
    cpSync(path.join(root, 'apps', app, '.next/standalone'), stage, { recursive: true, dereference: true });
    const pnpmDir = path.join(stage, 'node_modules/.pnpm');
    function runtimePackage(name) {
      const entry = readdirSync(pnpmDir).find((item) => item.startsWith(name + '@'));
      assert.ok(entry, `Missing ${name}`);
      return createRequire(path.join(stage, 'probe.cjs'))(path.join(pnpmDir, entry, 'node_modules', name));
    }
    const NativeDb = runtimePackage('better-sqlite3');
    const nativeDb = new NativeDb(':memory:');
    assert.equal(nativeDb.prepare('SELECT 1 AS ok').get().ok, 1);
    nativeDb.close();
    if (app === 'admin') {
      assert.equal(typeof runtimePackage('nodemailer').createTransport, 'function');
      // Verify standalone runtime migrator works in isolation without drizzle-kit/tsx.
      const isolatedDb = path.join(fixture, 'data', 'migrator-check.db');
      const migrated = spawnSync(process.execPath, [path.join(stage, 'apps', 'admin', 'run-migrate.mjs')], {
        cwd: stage,
        env: { ...env, DATABASE_URL: isolatedDb },
        encoding: 'utf8',
      });
      assert.equal(migrated.status, 0, migrated.stderr);
    }
    const port = await freePort();
    bases[app] = `http://127.0.0.1:${port}`;
    const child = spawn(process.execPath, [path.join(stage, 'apps', app, 'server.js')], {
      cwd: stage, env: { ...env, PORT: String(port), HOSTNAME: '127.0.0.1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    children.push(child);
    child.stdout.on('data', (chunk) => logs.push(chunk.toString()));
    child.stderr.on('data', (chunk) => logs.push(chunk.toString()));
    let ready = false;
    for (let attempt = 0; attempt < 60; attempt++) {
      if (child.exitCode !== null) throw new Error(`${app} exited: ${child.exitCode}`);
      try {
        const response = await fetch(bases[app] + '/api/health', { signal: AbortSignal.timeout(1000) });
        if (response.ok && (await response.json()).db === 'up') { ready = true; break; }
      } catch { /* Wait for the listener. */ }
      await delay(500);
    }
    assert.ok(ready, `${app} health timeout`);
  }
  const home = await (await request(bases.web, '/', { headers: { host: 'demo.example.cn' } })).text();
  const content = JSON.parse(readFileSync(path.join(fixture, 'web/content/sites/demo-project/site-content.json'), 'utf8'));
  assert.ok(content.home.heroTitle && home.includes(content.home.heroTitle), 'Homepage must render filesystem fallback content');
  await request(bases.web, '/favicon.svg');
  const loginPage = await (await request(bases.admin, '/login')).text();
  for (const [base, html] of [[bases.web, home], [bases.admin, loginPage]]) {
    const urls = [...html.matchAll(/(?:src|href)="([^"<>]+)"/g)].map((match) => match[1]).filter((url) => url.startsWith('/_next/static/'));
    assert.ok(urls.length, 'Page must reference static assets');
    for (const url of new Set(urls)) await request(base, url.replaceAll('&amp;', '&'));
  }
  const login = await request(bases.admin, '/api/auth/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: env.ADMIN_USERNAME, password: env.ADMIN_PASSWORD }),
  });
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie, 'Login must issue a session');
  await request(bases.admin, '/api/projects', { headers: { cookie } });
  const adminHeaders = { cookie, 'content-type': 'application/json' };
  const { sites } = await (await request(bases.admin, '/api/sites', { headers: adminHeaders })).json();
  const site = sites.find(s => s.domain === 'demo.example.cn');
  const webHeaders = { host: site.domain, 'content-type': 'application/json' };
  const batch = await fetch(bases.admin + '/api/redeem-batches', {
    method: 'POST', headers: adminHeaders,
    body: JSON.stringify({ site_id: site.id, name: 'smoke', auto_issue: true, quantity: 2, max_uses: 1 }),
  });
  assert.equal(batch.status, 201);
  const { batch_id, codes } = await batch.json();
  assert.deepEqual(codes, []);
  const batchKey = createHmac('sha256', env.CARD_SIGNING_SECRET)
    .update('issue-v1:' + site.id + ':' + batch_id).digest('hex');
  const issue = async (order_id) => {
    const body = JSON.stringify({ batch_id, order_id });
    const ts = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', batchKey).update([ts, order_id, body].join('\n')).digest('hex');
    return (await request(bases.web, '/api/cards/issue', {
      method: 'POST', body,
      headers: { ...webHeaders, 'idempotency-key': order_id, 'x-timestamp': ts, 'x-signature': signature },
    })).json();
  };
  const [first, retry, second] = await Promise.all([issue('o1'), issue('o1'), issue('o2')]);
  assert.ok(first.code && first.code === retry.code && first.code !== second.code);
  const detail = await (await request(bases.admin, '/api/redeem-codes/lookup', {
    method: 'POST', headers: adminHeaders, body: JSON.stringify({ code: first.code }),
  })).json();
  assert.equal(detail.order_id, 'o1');
  const feedback = await fetch(bases.web + '/api/download-feedback', {
    method: 'POST', headers: webHeaders, body: JSON.stringify({ reason: '下载异常' }),
  });
  assert.equal(feedback.status, 204);
  const dashboard = await (await request(bases.admin, '/api/dashboard', { headers: adminHeaders })).json();
  const pending = dashboard.todos.feedback[0];
  assert.equal(pending.reason, '下载异常');
  await request(bases.admin, '/api/download-feedback/' + pending.id, {
    method: 'PATCH', headers: adminHeaders, body: JSON.stringify({ reports: pending.reports, note: 'smoke' }),
  });
  const operations = async (mode) => (await request(bases.admin,
    '/api/operations?site=' + site.id + '&mode=' + mode, {headers: adminHeaders})).json();
  assert.equal((await operations('feedback')).rows[0].history[0].data.note, 'smoke');
  await request(bases.web, '/search', { headers: webHeaders });
  await request(bases.web, '/api/search?q=smoketest', {headers:{...webHeaders, 'x-directory-match': '0'}});
  assert.equal((await operations('search')).rows[0].term, 'smoketest');
  assert.equal((await operations('mail')).rows.length, 0);
  const httpSmoke = spawnSync(process.execPath, [path.join(root, 'scripts/smoke-docker-http.mjs')], {
    env: { ...env, CNCOPY_DATA_DIR: path.join(fixture, 'data'), CNCOPY_CONTENT_DIR: path.join(fixture, 'admin/content'),
      SMOKE_WEB_URL: bases.web, SMOKE_ADMIN_URL: bases.admin, SMOKE_ADMIN_PASSWORD: env.ADMIN_PASSWORD },
    encoding: 'utf8', timeout: 60000,
  });
  assert.equal(httpSmoke.status, 0, httpSmoke.stderr);
  assert.ok(!existsSync(path.join(fixture, 'web/packages')), 'Smoke output must not contain workspace source packages');
  console.log('Standalone smoke passed: isolated startup, SQLite, GeoIP, mail, login, static assets, upload and content writes.');
} catch (error) {
  console.error(logs.join(''));
  throw error;
} finally {
  for (const child of children) child.kill();
  // Keep the isolated fixture for diagnosis; it never touches the working database.
  console.log(`Smoke fixture: ${fixture}`);
}
