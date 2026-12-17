import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  members,redeemCodes,searchVisits,mailEvents,adCampaigns,
  adEvents,
  auditLogs,
  createDb,
  eq,
  inArray,
  downloadAttempts,
  downloadFeedback,
  downloadTickets,
  migrationsFolder,
  projects,
  projectClassifications,
  releaseAssets,
  releases,
  sites,
} from '@cncopy/db';
import { createRedeemBatch } from '@cncopy/services';
import { siteUpdateSchema, adCampaignUpdateSchema } from './validation';
import { getPool } from './db';
import { issueSession, SESSION_COOKIE } from './auth';
import {GET as operations, POST as mailAction} from '../app/api/operations/route'
import { POST as lookup } from '../app/api/redeem-codes/lookup/route';
import { PATCH as change } from '../app/api/redeem-codes/[id]/route';
import { PATCH as resolve } from '../app/api/download-feedback/[id]/route';
import { GET as performance } from '../app/api/ad-performance/route';
import {POST as batch,GET as workspace} from '../app/api/workspace/route'
import {PUT as setPolicy} from '../app/api/publication/route'
import {PATCH as releaseChange} from '../app/api/releases/[id]/route'
import {diagnostics} from './seo-diagnostics'
import {parseSiteContent} from '@cncopy/site-bundle'
import { POST as manual,GET as listReleases } from '../app/api/releases/route';
import { POST as createProject } from '../app/api/projects/route';
import { PATCH as updateProject } from '../app/api/projects/[id]/route';
import { POST as manageClassification } from '../app/api/projects/classifications/route';
import { POST as classify } from '../app/api/projects/batch-classification/route';
import { getDashboardOverview } from './dashboard';

process.env.DATABASE_URL = 'file::memory:';
process.env.SESSION_SECRET = 'test-session-secret';
process.env.REDEEM_CODE_PEPPER = 'test-pepper';
let cookie: string;
before(async () => {
  const pool = getPool();
  assert.ok(pool.memory);
  for (const file of readdirSync(migrationsFolder())
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    pool.exec(readFileSync(path.join(migrationsFolder(), file), 'utf8'));
  }
  const db = createDb(pool);
  db.insert(projects).values({ name: 'Demo', key: 'demo' }).run();
  db.insert(sites).values({ project_id: 1, domain: 'demo.test' }).run();
  cookie = SESSION_COOKIE + '=' + (await issueSession()).token;
});

function request(body?: unknown, method = 'POST') {
  return new Request('https://admin.test/api/test', {
    method,
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}
const ctx = { params: Promise.resolve({ id: '1' }) };

test('后台单码反查鉴权、摘要脱敏、下载记录、补次延期及禁用', async () => {
  const db = createDb(getPool());
  const created = createRedeemBatch({
    db,
    siteId: 1,
    name: 'sales',
    quantity: 1,
    maxUses: 2,
    validFrom: null,
    expiresAt: new Date(Date.now() - 1000),
    scopeType: 'site',
    scopeId: null,
    salesChannel: null,
    note: null,
    createdBy: null,
    codePepper: 'test-pepper',
  });
  const code = created.codes[0]!;
  db.insert(releases).values({ project_id: 1, tag: 'stable' }).run();
  db.insert(releaseAssets)
    .values({
      project_id: 1,
      release_id: 1,
      name: 'f',
      size: 1,
      browser_download_url: 'https://demo.test/f',
    })
    .run();
  db.insert(downloadTickets)
    .values({ code_id: 1, site_id: 1, asset_id: 1, token_hash: 'hidden', expires_at: new Date() })
    .run();
  db.insert(downloadAttempts)
    .values({
      id: 'x',
      ticket_id: 1,
      state: 'failed',
      started_at: new Date(),
      updated_at: new Date(),
    })
    .run();
  assert.equal(
    (await lookup(new Request('https://admin.test/api/test', { method: 'POST' }))).status,
    401,
  );
  const res = await lookup(request({ code: code.toLowerCase().replaceAll('-', ' ') }));
  assert.equal(res.status, 200);
  const detail = await res.json();
  assert.equal(detail.attempts[0].state, 'failed');
  assert.equal(detail.tickets[0].id, 1);
  assert.doesNotMatch(JSON.stringify(detail), /code_hash|token_hash|hidden/);
  assert.equal((await change(request({ add_uses: -1 }, 'PATCH'), ctx)).status, 400);
  for (const patch of [{ add_uses: 3 }, { extend_days: 7 }, { enabled: false }]) {
    assert.equal((await change(request(patch, 'PATCH'), ctx)).status, 200);
  }
  const updated = await (await lookup(request({ code }))).json();
  assert.equal(updated.enabled, false);
  assert.equal(updated.max_uses, 5);
  assert.ok(Date.parse(updated.expires_at) > Date.now() + 6 * 86400000);
  const logs = db.select().from(auditLogs).all();
  assert.equal(logs.length, 5);
  assert.ok(!JSON.stringify(logs).includes(code));
});

test('Dashboard 反馈处理校验版本，防止覆盖刚收到的反馈', async () => {
  const db = createDb(getPool());
  db.insert(downloadFeedback)
    .values({
      site_id: 1,
      target: '下载页',
      reason: '下载异常',
      reports: 2,
      updated_at: new Date(),
    })
    .run();
  assert.equal((await getDashboardOverview(db)).todos.feedback.length, 1);
  assert.equal((await resolve(request({ reports: 1 }, 'PATCH'), ctx)).status, 409);
  assert.equal((await resolve(request({ reports: 2 }, 'PATCH'), ctx)).status, 200);
  assert.equal((await getDashboardOverview(db)).todos.feedback.length, 0);
});

test('广告对比按站点与广告位分组，排除 30 天前的事件并且提醒到期', async () => {
  const db = createDb(getPool());
  db.insert(adCampaigns)
    .values({ name: 'campaign', end_at: new Date(Date.now() + 86400000) })
    .run();
  for (const event_type of ['rendered', 'rendered', 'viewable', 'click']) {
    db.insert(adEvents).values({ site_id: 1, campaign_id: 1, slot_key: 'home', event_type }).run();
  }
  db.insert(adEvents)
    .values({
      site_id: 1,
      campaign_id: 1,
      slot_key: 'old',
      event_type: 'rendered',
      created_at: new Date(0),
    })
    .run();
  const result = await (await performance(request(undefined, 'GET'))).json();
  assert.equal(result.expiring.length, 1);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].rendered, 2);
  assert.equal(result.rows[0].viewable, 1);
  assert.equal(result.rows[0].clicks, 1);
});

test('更新公告或频控不回填创建时默认值，拒绝不安全的链接、无效时间和限额', () => {
  const announcement = { text: '维护通知' };
  assert.deepEqual(siteUpdateSchema.parse({ announcement }), { announcement });
  assert.ok(
    !siteUpdateSchema.safeParse({ announcement: { ...announcement, url: 'javascript:alert(1)' } })
      .success,
  );
  assert.ok(
    !siteUpdateSchema.safeParse({
      announcement: {
        ...announcement,
        start: '2026-12-14T01:00:00Z',
        end: '2026-12-14T00:00:00Z',
      },
    }).success,
  );
  const frequency_cap = { max_impressions: 1, window_minutes: 1440 };
  assert.deepEqual(adCampaignUpdateSchema.parse({ frequency_cap }), { frequency_cap });
  assert.deepEqual(adCampaignUpdateSchema.parse({ frequency_cap: null }), { frequency_cap: null });
  assert.ok(
    !adCampaignUpdateSchema.safeParse({ frequency_cap: { ...frequency_cap, window_minutes: 0 } })
      .success,
  );
});

test('项目分类支持清空、去重和局部更新，保留源码访问设置', async () => {
  const created = await createProject(
    request({
      name: '编辑器',
      key: 'editor',
      group_name: ' 开发工具 ',
      tags: [' 重点 ', '重点', '维护中'],
      github_visibility: 'AUTH_REQUIRED',
      source_auth_mode: 'GITHUB_TOKEN',
    }),
  );
  assert.equal(created.status, 201);
  const project = await created.json();
  assert.equal(project.group_name, '开发工具');
  assert.deepEqual(project.tags, ['重点', '维护中']);
  const context = { params: Promise.resolve({ id: String(project.id) }) };
  const patch = async (body: object) => updateProject(request(body, 'PATCH'), context);
  assert.equal((await patch({ tags: ['   '] })).status, 400);
  assert.equal((await patch({ tags: ['a,b'] })).status, 400);
  const moved = await (await patch({ group_name: ' ' })).json();
  assert.equal(moved.group_name, null);
  assert.deepEqual(moved.tags, project.tags);
  assert.equal(moved.github_visibility, 'AUTH_REQUIRED');
  assert.equal(moved.source_auth_mode, 'GITHUB_TOKEN');
  const cleared = await (await patch({ tags: [] })).json();
  assert.deepEqual(cleared.tags, []);
});

test('批量整理项目校验全部记录后再写入，保留其他标签并记录审计', async () => {
  const db = createDb(getPool());
  const ids = db
    .insert(projects)
    .values([
      { name: '甲', key: 'one', tags: ['原有'] },
      { name: '乙', key: 'two', tags: Array.from({ length: 20 }, (_, i) => String(i)) },
    ])
    .returning({ id: projects.id })
    .all()
    .map((p) => p.id);
  const batch = (action: string, data: object) => classify(request({ ids, action, ...data }));
  const read = () =>
    db.select().from(projects).where(inArray(projects.id, ids)).orderBy(projects.id).all();
  const initial = read();
  assert.equal((await classify(new Request('https://admin.test', { method: 'POST' }))).status, 401);
  assert.equal((await batch('group', { group_name: 'x', ids: [...ids, 99999] })).status, 404);
  assert.equal((await batch('add', { tags: ['超出'] })).status, 409);
  assert.equal((await batch('remove', { tags: [] })).status, 400);
  assert.deepEqual(read(), initial);

  assert.equal((await batch('group', { group_name: '工具' })).status, 200);
  assert.equal((await batch('remove', { tags: ['0'] })).status, 200);
  assert.equal((await batch('add', { tags: ['重点', '重点'] })).status, 200);
  const [one, two] = read();
  assert.deepEqual(one?.tags, ['原有', '重点']);
  assert.equal(two?.tags.length, 20);
  assert.ok(two?.tags.includes('重点') && !two.tags.includes('0'));
  assert.equal(one?.group_name, '工具');
  assert.equal(two?.group_name, '工具');
  assert.equal((await batch('group', { group_name: null })).status, 200);
  assert.ok(read().every((p) => p.group_name === null));
  const audits = db
    .select()
    .from(auditLogs)
    .where(eq(auditLogs.action, 'project.batch_classification'))
    .all();
  assert.equal(audits.length, 4);
});

test('分类统一管理核对整个关联范围，同名分组与标签独立，合并去重且保留其他字段', async () => {
  const db = createDb(getPool());
  const rows = db
    .insert(projects)
    .values([
      { key: 'g1', name: '项目一', group_name: '客户端', tags: ['客户端', '长期', '已发布'] },
      {
        key: 'g2',
        name: '项目二',
        group_name: '客户端',
        tags: ['客户端', '待审核'],
        status: 'DISABLED',
      },
      { key: 'g3', name: '项目三', group_name: '桌面', tags: ['已发布', '客户端增强'] },
    ])
    .returning()
    .all();
  const ids = rows.map((p) => p.id);
  const firstTwo = ids.slice(0, 2);
  const read = () =>
    db.select().from(projects).where(inArray(projects.id, ids)).orderBy(projects.id).all();
  const names = (kind: 'group' | 'tag') =>
    db
      .select()
      .from(projectClassifications)
      .where(eq(projectClassifications.kind, kind))
      .all()
      .map((c) => c.name);
  const send = async (data: object, status = 200) => {
    const res = await manageClassification(request(data));
    assert.equal(res.status, status, JSON.stringify(await res.json()));
  };
  assert.equal(
    (await manageClassification(new Request('https://admin.test', { method: 'POST' }))).status,
    401,
  );
  const group = { kind: 'group', name: '客户端', project_ids: firstTwo };
  const tag = { ...group, kind: 'tag' };
  assert.ok(names('group').includes('客户端') && names('tag').includes('客户端'));
  await send({ kind: 'tag', name: ' A ', action: 'create' });
  assert.ok(names('tag').includes('A'));
  await send({ kind: 'tag', name: 'A', action: 'create' }, 409);
  await send({ kind: 'tag', name: 'A，B', action: 'create' }, 400);
  await send({ kind: 'tag', name: 'A', action: 'delete', project_ids: [] });
  await send({ ...group, action: 'rename', target: '桌面' }, 409);
  await send({ ...tag, action: 'merge', target: '客户端' }, 409);
  await send({ ...tag, action: 'merge', target: '桌面' }, 409);
  await send({ ...tag, action: 'delete', project_ids: [ids[0], ids[2]] }, 409);
  await send({ ...group, action: 'delete', project_ids: [] }, 409);
  await send({ ...tag, action: 'delete', target: '非法' }, 400);
  assert.deepEqual(read(), rows);

  await send({ ...group, action: 'rename', target: '软件' });
  assert.ok(!names('group').includes('客户端') && names('tag').includes('客户端'));
  assert.deepEqual(
    read().map((p) => p.group_name),
    ['软件', '软件', '桌面'],
  );
  await send({ ...group, name: '软件', action: 'merge', target: '桌面' });
  assert.deepEqual(
    read().map((p) => p.group_name),
    ['桌面', '桌面', '桌面'],
  );
  await send({ ...tag, action: 'rename', target: '桌面' });
  await send({ ...tag, name: '桌面', action: 'merge', target: '已发布' });
  assert.deepEqual(
    read().map((p) => p.tags),
    [
      ['已发布', '长期'],
      ['已发布', '待审核'],
      ['已发布', '客户端增强'],
    ],
  );
  await send({ ...tag, name: '已发布', action: 'delete', project_ids: ids });
  await send({ ...group, name: '桌面', action: 'delete', project_ids: ids });
  assert.deepEqual(
    read().map((p) => p.tags),
    [['长期'], ['待审核'], ['客户端增强']],
  );
  assert.ok(read().every((p) => p.group_name === null));
  assert.equal(read()[1]?.status, 'DISABLED');
  assert.ok(!names('tag').includes('已发布') && !names('group').includes('桌面'));
  assert.equal(
    db.select().from(auditLogs).where(eq(auditLogs.entity_type, 'project_classification')).all()
      .length,
    8,
  );
});

test('发布列表先匹配项目分组和完整标签再取最近 500 条，版本选择器可找到更早的版本', async () => {
  const db = createDb(getPool());
  const [old, other] = db
    .insert(projects)
    .values([
      { key: 'old-release', name: '旧版', group_name: '应用', tags: ['桌面', '重点'] },
      { key: 'other-release', name: '新版', group_name: '应用', tags: ['重点维护'] },
    ])
    .returning()
    .all();
  db.insert(releases).values({ project_id: old!.id, tag: 'old' }).run();
  db.insert(releases)
    .values(
      Array.from({ length: 501 }, (_, i) => ({
        project_id: other!.id,
        tag: 'new-' + i,
        published_at: new Date(),
      })),
    )
    .run();
  const list = async (query: string) => {
    const res = await listReleases(
      new Request('https://admin.test/api/releases?' + query, { headers: { cookie } }),
    );
    assert.equal(res.status, 200);
    return (await res.json()).releases as { tag: string; asset_count?: number }[];
  };
  const recent = await list('group_name=应用');
  assert.equal(recent.length, 500);
  assert.ok(recent.every((r) => r.tag.startsWith('new-')));
  assert.deepEqual(
    (await list('group_name=应用&project_tag=重点')).map((r) => r.tag),
    ['old'],
  );
  assert.deepEqual(await list('group_name=&project_tag=重点'), []);
  assert.deepEqual(await list('group_name=应用&project_tag='), []);
  assert.deepEqual(await list('view=options&group_name=应用'),[]);
  assert.equal((await list('view=options&project_id='+other!.id)).length,30);
  assert.equal((await list('q=old&group_name=应用'))[0]?.tag,'old');
  const options = await list('view=options&project_id='+old!.id);
  assert.equal(options.length, 1);
  assert.equal(options.at(-1)?.tag, 'old');
  assert.ok(!('asset_count' in options[0]!));
});

test('按站点统计搜索转化，反馈复发保留旧备注，邮件补发检查当前投递状态', async () => {
  const db = createDb(getPool());
  const list = async (query: string) => {
    const r = await operations(
      new Request('https://admin.test/api/operations?site=1&' + query, { headers: { cookie } }),
    );
    assert.equal(r.status, 200);
    return r.json();
  };
  db.insert(searchVisits)
    .values([
      { id: 'a', term: 'demo', empty: false, site_id: 1, converted: true },
      { id: 'b', term: 'no results', empty: true, site_id: 1 },
    ])
    .run();
  const search = await list('mode=search&filter=empty');
  assert.equal(search.total.converted, 1);
  assert.equal(search.rows.length, 1);
  assert.equal(search.rows[0].term, 'no results');
  const id = db
    .insert(downloadFeedback)
    .values({
      site_id: 1,
      target: '版本 stable · #1 f',
      reason: '下载异常',
      updated_at: new Date(),
    })
    .returning()
    .get().id;
  const res = await resolve(request({ reports: 1, note: '已补包' }, 'PATCH'), {
    params: Promise.resolve({ id: String(id) }),
  });
  assert.equal(res.status, 200);
  db.update(downloadFeedback)
    .set({ reports: 2, resolved_at: null })
    .where(eq(downloadFeedback.id, id))
    .run();
  const feedback = await list('mode=feedback&filter=repeat&feedback=' + id);
  assert.match(feedback.rows[0].href, /release=1&asset=1/);
  assert.equal(feedback.rows[0].history[0].data.note, '已补包');
  const member = db
    .insert(members)
    .values({
      email: 'example@demo.test',
      site_id: 1,
      subscribed_at: new Date(),
      pending_release: 1,
      attempts: 4,
      retry_at: new Date(),
    })
    .returning()
    .get();
  const failed = db
    .insert(mailEvents)
    .values({ site_id: 1, member_id: member.id, release_id: 1, status: 'failed' })
    .returning()
    .get();
  const retry = () => mailAction(request({ id: failed.id, action: 'retry' }));
  assert.equal((await retry()).status, 200);
  assert.equal((await retry()).status, 409);
  const mail = await list('mode=mail');
  assert.equal(mail.rows[0].status, 'queued');
  assert.ok(!JSON.stringify(mail).includes(member.email));
});

test('换绑要求原邮箱匹配和同站目标账号，拒绝旧操作，记录审计', async () => {
  const db = createDb(getPool());
  const site = db
    .insert(sites)
    .values({ project_id: 1, domain: 'other-user.test' })
    .returning()
    .get();
  const [a, b, c] = db
    .insert(members)
    .values([
      { site_id: 1, email: 'a@demo.test' },
      { site_id: 1, email: 'b@demo.test' },
      { site_id: site.id, email: 'c@demo.test' },
    ])
    .returning()
    .all();
  const code = db
    .insert(redeemCodes)
    .values({
      site_id: 1,
      member_id: a!.id,
      code_prefix: 'user',
      code_hash: 'test-transfer',
      max_uses: 5,
      used_count: 1,
    })
    .returning()
    .get();
  const run = (target: string | null, member = a!) =>
    change(
      request(
        {
          member_id: member.id,
          current_email: member.email,
          target_email: target,
          reason: '核对订单',
        },
        'PATCH',
      ),
      { params: Promise.resolve({ id: String(code.id) }) },
    );
  assert.equal((await run(c!.email)).status, 409);
  assert.equal((await run(b!.email)).status, 200);
  assert.equal((await run(null)).status, 409);
  assert.equal((await run(null, b!)).status, 200);
  const row = db.select().from(redeemCodes).where(eq(redeemCodes.id, code.id)).get();
  assert.equal(row?.member_id, null);
  assert.equal(row?.used_count, 1);
  const logs = db.select().from(auditLogs).where(eq(auditLogs.action, 'redeem_code.rebind')).all();
  assert.equal(logs.length, 1);
  assert.ok(!JSON.stringify(logs).includes('@demo.test'));
});

test('批量建站和更新整批校验，保留未选字段，SEO 识别失效内链',async()=>{
 const first={domain:'bulk-1.test',name_zh:'批量站',project_id:1}
 const second={...first,domain:'bulk-2.test'}
 assert.equal((await batch(request({create:[first,first]}))).status,409)
 assert.equal((await batch(request({create:[first,second]}))).status,200)
 const db=createDb(getPool())
 const rows=()=>db.select().from(sites).where(inArray(sites.domain,[first.domain,second.domain])).all()
 const ids=rows().map(r=>r.id)
 assert.equal(ids.length,2)
 assert.equal((await batch(request({ids,changes:{ads:false,github:false,title:'{name} - {domain}'}}))).status,200)
 assert.equal((await batch(request({ids,changes:{direct:false,pan:false,title:'无效'}}))).status,409)
 for(const row of rows())assert.equal(row.seo_json.title,'批量站 - '+row.domain)
 assert.equal((await workspace(request(undefined,'GET'))).status,200)
 const content=parseSiteContent({articles:[{title:'重复',slug:'one',body:'[失效](/guides/missing) [可用](/releases/v1)'}]})
 const messages=diagnostics(first.domain,{title:'重复'},content,new Set(['v1'])).join(' ')
 assert.match(messages,/标题重复/)
 assert.match(messages,/缺少摘要/)
 assert.match(messages,/guides\/missing/)
 assert.doesNotMatch(messages,/releases\/v1/)
})
test('人工审核、修改公告、定时发布、归档与过期审批冲突',async()=>{
 assert.equal((await setPolicy(request({project_id:1,mode:'review',hours:24},'PUT'))).status,200)
 const created=await manual(request({project_id:1,tag:'manual-review'}))
 assert.equal(created.status,201)
 const row=await created.json()
 assert.equal(row.status,'DRAFT')
 const patch=(body:unknown)=>releaseChange(request(body,'PATCH'),{params:Promise.resolve({id:String(row.id)})})
 assert.equal((await patch({status:'ACTIVE'})).status,409)
 assert.equal((await patch({status:'DRAFT',scheduled_at:new Date(0).toISOString()})).status,400)
 assert.equal((await patch({status:'DRAFT',scheduled_at:new Date(Date.now()+60000).toISOString()})).status,200)
 assert.equal((await patch({issue_note:'暂缓'})).status,200)
 const archived=await (await patch({status:'ARCHIVED'})).json()
 assert.equal(archived.scheduled_at,null)
 assert.equal(archived.issue_note,'暂缓')
 assert.equal((await patch({status:'ACTIVE',expected:'DRAFT'})).status,409)
})
