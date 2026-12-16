import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  assetDistributions,
  auditLogs,
  createDb,
  eq,
  migrationsFolder,
  projects,
  releaseAssets,
  releases,
} from '@cncopy/db';
import { parsePanBatch, parsePanShare, validPanUrl } from './pan-share';
import { getPool } from './db';
import { SESSION_COOKIE, issueSession } from './auth';
import { GET, POST } from '../app/api/pan-distributions/route';
import { POST as batch } from '../app/api/pan-distributions/batch/route';
import { POST as bulk } from '../app/api/pan-distributions/bulk/route';
import { panReminderCount } from './pan-directory';
import { PATCH } from '../app/api/pan-distributions/[id]/route';
import { GET as files } from '../app/api/pan-distributions/files/route';

process.env.DATABASE_URL = 'file::memory:';
process.env.SESSION_SECRET = 'pan-test-session-secret';
let cookie: string;
before(async () => {
  const pool = getPool();
  assert.ok(pool.memory);
  const folder = migrationsFolder();
  for (const file of readdirSync(folder)
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    pool.exec(readFileSync(join(folder, file), 'utf8'));
  }
  createDb(pool)
    .insert(projects)
    .values([
      { key: 'one', name: 'One' },
      { key: 'two', name: 'Two' },
    ])
    .run();
  cookie = SESSION_COOKIE + '=' + (await issueSession()).token;
});

const base = 'https://admin.test/api/pan-distributions';
const url = 'https://pan.baidu.com/s/Share?src=abc#folder';
function create(data: object) {
  return POST(
    new Request(base, {
      method: 'POST',
      headers: { cookie },
      body: JSON.stringify({ project_id: 1, ...data }),
    }),
  );
}
function update(id: number, data: object) {
  return PATCH(
    new Request(base + '/' + id, {
      method: 'PATCH',
      headers: { cookie },
      body: JSON.stringify(data),
    }),
    { params: Promise.resolve({ id: String(id) }) },
  );
}

test('解析完整分享文案、提取码和 URL 参数，按确切域名匹配', () => {
  assert.deepEqual(parsePanShare('我分享了文件\n链接：' + url + '，提取码：Ab29。打开网盘'), {
    url,
    provider: 'BAIDU',
    code: 'Ab29',
  });
  const link = 'https://pan.quark.cn/s/file?pwd=3gF7#test';
  assert.deepEqual(parsePanShare(link), { url: link, provider: 'QUARK', code: '3gF7' });
  assert.deepEqual(parsePanShare(url + '提取码：90kT'), { url, provider: 'BAIDU', code: '90kT' });
  const other = 'https://pan.baidu.com.example.test/a?token=secret';
  assert.deepEqual(parsePanShare(other), { url: other, provider: undefined, code: undefined });
  const ali = 'https://www.alipan.com/s/example';
  assert.deepEqual(parsePanShare('「' + ali + '」 访问码: b92A'), {
    url: ali,
    provider: 'ALIYUN',
    code: 'b92A',
  });
});

test('分行识别多网盘文案，同一行混入多条链接时拒绝猜测提取码', () => {
  const quark = 'https://pan.quark.cn/s/a?pwd=1aBC';
  assert.deepEqual(parsePanBatch('分享文件\r\n' + url + '\r\n提取码：12Ab\n\n' + quark), [
    { url, provider: 'BAIDU', code: '12Ab' },
    { url: quark, provider: 'QUARK', code: '1aBC' },
  ]);
  assert.ok('error' in parsePanBatch(url + ' ' + quark)[0]!);
});

test('拒绝混入的多个链接、不安全协议、账号和非链接内容', async () => {
  for (const bad of [
    url + '\nhttps://pan.quark.cn/s/new',
    'javascript:alert(1)',
    'https://user@domain.test/s/a',
    '仅提取码：1234',
    '//pan.baidu.com/file',
  ]) {
    assert.ok('error' in parsePanShare(bad));
    assert.equal(validPanUrl(bad), false);
    assert.equal((await create({ url: bad })).status, 400);
  }
});

test('新增分享复用空占位，更新查重并重置旧码和巡检结果', async () => {
  const db = createDb(getPool());
  const pending = db
    .insert(assetDistributions)
    .values({ project_id: 1, type: 'PAN', provider: 'NONE' })
    .returning()
    .get();
  const created = await create({ provider: 'BAIDU', url, access_code: ' xT56 ' });
  assert.equal(created.status, 201);
  assert.equal((await created.json()).id, pending.id);
  const current = () =>
    db.select().from(assetDistributions).where(eq(assetDistributions.id, pending.id)).get()!;
  assert.equal(current().access_code, 'xT56');
  assert.equal(current().status, 'READY');
  assert.equal((await create({ provider: 'BAIDU', url })).status, 409);
  const second = await create({ provider: 'QUARK' });
  assert.equal(second.status, 201);
  assert.equal((await update(pending.id, { provider: 'QUARK' })).status, 409);
  assert.equal((await update(pending.id, { url: null })).status, 400);
  assert.equal(current().provider, 'BAIDU');
  db.update(assetDistributions)
    .set({ pan_health: 'dead', verified_at: new Date() })
    .where(eq(assetDistributions.id, pending.id))
    .run();
  assert.equal((await update(pending.id, { url: url + '2' })).status, 200);
  assert.equal(current().pan_health, null);
  assert.equal(current().verified_at, null);
  assert.equal(current().access_code, null);
  assert.equal(
    db
      .select()
      .from(auditLogs)
      .all()
      .filter((a) => a.entity_type === 'asset_distribution').length,
    3,
  );
});

test('只返回当前项目公开稳定版可下载文件，隐藏本机路径和受限来源', async () => {
  const db = createDb(getPool());
  const endpoint = base + '/files?project_id=1';
  const read = async () => (await files(new Request(endpoint, { headers: { cookie } }))).json();
  assert.equal((await files(new Request(endpoint))).status, 401);
  assert.deepEqual(await read(), { release: null, files: [] });
  const release = db.insert(releases).values({ project_id: 1, tag: 'stable' }).returning().get();
  db.insert(releases)
    .values([
      { project_id: 1, tag: 'beta', prerelease: true, status: 'PRERELEASE' },
      { project_id: 1, tag: 'draft', status: 'DRAFT' },
    ])
    .run();
  const github = 'https://github.com/owner/app/releases/download/stable/app.zip';
  const common = { release_id: release.id, project_id: 1, size: 100, browser_download_url: github };
  const file = db
    .insert(releaseAssets)
    .values({ ...common, name: 'app.zip' })
    .returning()
    .get();
  db.insert(releaseAssets)
    .values([
      { ...common, name: 'readme.md' },
      { ...common, name: 'zero.zip', size: 0 },
      { ...common, name: 'local.exe', browser_download_url: 'local://1/private.exe' },
      { ...common, name: 'other.zip', project_id: 2 },
    ])
    .run();
  const channel = db
    .insert(assetDistributions)
    .values({ asset_id: file.id, type: 'GITHUB', status: 'READY' })
    .returning()
    .get();
  assert.equal((await update(channel.id, { status: 'DISABLED' })).status, 400);
  const result = await read();
  assert.equal(result.release.tag, 'stable');
  assert.deepEqual(
    result.files.map((f: { name: string }) => f.name),
    ['app.zip', 'local.exe'],
  );
  assert.equal(result.files[0].github_url, github);
  assert.equal(result.files[1].github_url, null);
  assert.ok(!JSON.stringify(result).includes('local://'));
  db.update(projects).set({ github_visibility: 'AUTH_REQUIRED' }).where(eq(projects.id, 1)).run();
  assert.equal((await read()).files[0].github_url, null);
  db.update(releases).set({ status: 'ARCHIVED' }).where(eq(releases.id, release.id)).run();
  assert.equal((await read()).release.tag, 'beta');
});

test('多网盘整批提交、冲突回滚、按渠道确认版本且不能覆盖并发编辑', async () => {
  const db = createDb(getPool());
  const project_id = db
    .insert(projects)
    .values({ key: 'batch', name: 'Batch' })
    .returning()
    .get().id;
  const pending = db
    .insert(assetDistributions)
    .values({ project_id, type: 'PAN', provider: 'NONE' })
    .returning()
    .get();
  const first = db.insert(releases).values({ project_id, tag: '1.0' }).returning().get();
  const list = async () => {
    const response = await GET(new Request(base, { headers: { cookie } }));
    assert.equal(response.status, 200);
    return (await response.json()).distributions.filter(
      (d: { project_id: number }) => d.project_id === project_id,
    );
  };
  const send = (items: object[], release_id?: number) =>
    batch(
      new Request(base + '/batch', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify({ project_id, release_id, items }),
      }),
    );
  const baidu = { provider: 'BAIDU', url, access_code: 'Ab12' };
  const quark = { provider: 'QUARK', url: 'https://pan.quark.cn/s/a' };
  const start = panReminderCount(db);
  assert.equal((await send([baidu, baidu])).status, 409);
  assert.equal((await send([baidu, { ...quark, url: 'javascript:alert(1)' }])).status, 400);
  assert.equal((await list())[0].provider, 'NONE');
  assert.equal((await send([baidu, quark, { provider: 'UC', url: null }], first.id)).status, 201);
  const [a, b, c] = await list();
  assert.equal(a.id, pending.id);
  assert.equal(b.uploaded.tag, '1.0');
  assert.equal(c.status, 'PENDING');
  assert.equal(c.uploaded, null);
  assert.equal(panReminderCount(db), start);
  const second = db
    .insert(releases)
    .values({ project_id, tag: '2.0', status: 'DRAFT' })
    .returning()
    .get();
  assert.equal(panReminderCount(db), start);
  db.update(releases).set({ status: 'ACTIVE' }).where(eq(releases.id, second.id)).run();
  assert.equal(panReminderCount(db), start + 2);
  assert.equal((await list())[0].release.id, second.id);
  assert.equal((await update(a.id, { release_id: first.id })).status, 409);
  assert.equal((await update(a.id, { sort_order: 1 })).status, 200);
  assert.equal(panReminderCount(db), start + 2);
  assert.equal((await update(a.id, { release_id: second.id })).status, 200);
  assert.equal(panReminderCount(db), start + 1);
  assert.equal(
    (
      await send(
        [
          { provider: 'ALIYUN', url: null },
          { ...baidu, id: a.id, revision: a.revision },
        ],
        second.id,
      )
    ).status,
    409,
  );
  assert.equal((await list()).length, 3);
  assert.equal((await update(a.id, { status: 'AUTH_REQUIRED' })).status, 200);
  const before = (await list())[0];
  const same = { provider: a.provider, id: a.id, revision: before.revision, url: a.url };
  assert.equal((await send([same], first.id)).status, 409);
  assert.equal((await send([same], second.id)).status, 201);
  const after = (await list())[0];
  assert.equal(after.access_code, 'Ab12');
  assert.equal(after.status, 'AUTH_REQUIRED');
  assert.equal(after.sort_order, 1);
  db.update(assetDistributions)
    .set({ pan_health: 'dead' })
    .where(eq(assetDistributions.id, a.id))
    .run();
  assert.equal((await send([same], second.id)).status, 409);
  assert.equal((await update(a.id, { release_id: second.id })).status, 409);
  assert.equal((await update(b.id, { status: 'DISABLED' })).status, 200);
  const disabled = (await list())[1];
  assert.equal((await send([{ ...quark, id: b.id, revision: disabled.revision }])).status, 409);
  assert.equal(panReminderCount(db), start);
  assert.equal((await update(a.id, { url: url + '3' })).status, 200);
  assert.equal((await list())[0].uploaded, null);
  assert.equal(panReminderCount(db), start + 1);
});

test('跨项目批量确认版本和批量删除，校验版本/修订号冲突且不误删非网盘渠道', async () => {
  const db = createDb(getPool());
  const p1 = db.insert(projects).values({ key: 'bulk-1', name: 'Bulk 1' }).returning().get().id;
  const p2 = db.insert(projects).values({ key: 'bulk-2', name: 'Bulk 2' }).returning().get().id;
  const r1 = db.insert(releases).values({ project_id: p1, tag: 'v1.0' }).returning().get();
  const r2 = db.insert(releases).values({ project_id: p2, tag: 'v2.0' }).returning().get();
  const d1 = db
    .insert(assetDistributions)
    .values({ project_id: p1, type: 'PAN', provider: 'QUARK', url: 'https://pan.quark.cn/s/b1', status: 'READY' })
    .returning()
    .get();
  const d2 = db
    .insert(assetDistributions)
    .values({ project_id: p2, type: 'PAN', provider: 'BAIDU', url: 'https://pan.baidu.com/s/b2', status: 'READY' })
    .returning()
    .get();
  const gh = db
    .insert(assetDistributions)
    .values({ project_id: p1, type: 'GITHUB', provider: 'NONE', status: 'READY' })
    .returning()
    .get();

  const sendBulk = (body: object) =>
    bulk(
      new Request(base + '/bulk', {
        method: 'POST',
        headers: { cookie },
        body: JSON.stringify(body),
      }),
    );

  const listAll = async () =>
    (await (await GET(new Request(base, { headers: { cookie } }))).json()).distributions as {
      id: number;
      revision: string;
      uploaded: { id: number; tag: string } | null;
    }[];

  const rows = await listAll();
  const row1 = rows.find((r) => r.id === d1.id)!;
  const row2 = rows.find((r) => r.id === d2.id)!;

  // 错误的 release_id 或过期 revision 应整批 409 回滚
  assert.equal(
    (
      await sendBulk({
        action: 'confirm',
        items: [
          { id: d1.id, release_id: r1.id, revision: row1.revision },
          { id: d2.id, release_id: r1.id, revision: row2.revision },
        ],
      })
    ).status,
    409,
  );
  assert.equal((await listAll()).find((r) => r.id === d1.id)?.uploaded, null);

  // 跨项目批量确认成功
  const confirmRes = await sendBulk({
    action: 'confirm',
    items: [
      { id: d1.id, release_id: r1.id, revision: row1.revision },
      { id: d2.id, release_id: r2.id, revision: row2.revision },
    ],
  });
  assert.equal(confirmRes.status, 200);
  assert.equal((await confirmRes.json()).updated, 2);
  const afterConfirm = await listAll();
  assert.equal(afterConfirm.find((r) => r.id === d1.id)?.uploaded?.tag, 'v1.0');
  assert.equal(afterConfirm.find((r) => r.id === d2.id)?.uploaded?.tag, 'v2.0');

  // 批量删除只删 PAN 渠道，不误删 GITHUB 渠道
  const delRes = await sendBulk({ action: 'delete', ids: [d1.id, d2.id, gh.id] });
  assert.equal(delRes.status, 200);
  assert.equal((await delRes.json()).deleted, 2);
  assert.equal(
    db.select().from(assetDistributions).where(eq(assetDistributions.id, d1.id)).get(),
    undefined,
  );
  assert.ok(db.select().from(assetDistributions).where(eq(assetDistributions.id, gh.id)).get());
});
