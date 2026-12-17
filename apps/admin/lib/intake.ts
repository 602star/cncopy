import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { z } from 'zod';
import { PanProvider } from '@cncopy/shared';
import { contentFilePath, emptyContent, serializeSiteContent } from '@cncopy/site-bundle';
import {
  and,
  eq,
  inArray,
  sql,
  projects,
  sites,
  siteHosts,
  siteRules,
  publicationRules,
  projectPolicy,
  directorySites,
  importRows as rows,
  contentRevision,
  contentState,
  ensureContentBaseline,
  saveContentDraft,
  type Db,
} from '@cncopy/db';
import { enqueue } from '@cncopy/github-sync';
import { writeAuditInTransaction } from './audit';
import { isDeepStrictEqual } from 'node:util';

const domain = z
  .string()
  .trim()
  .toLowerCase()
  .max(253)
  .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/);
const key = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
export const manifest = z
  .object({
    key,
    name: z.string().trim().min(1).max(128),
    repo: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][\w-]{0,99}\/[A-Za-z0-9_][\w.-]{0,99}$/),
    domain,
    slug: key.optional(),
    aliases: z.array(domain).max(6).default([]),
    download_domain: domain.optional(),
    group: z.string().trim().max(32).optional(),
    authorization: z.string().trim().min(1, '缺少授权依据').max(1000),
    expires: z.string().datetime({ offset: true }).nullable().optional(),
    license: z.string().trim().max(100).optional(),
    tier: z.enum(['priority', 'normal', 'low']).optional(),
    mode: z.enum(['review', 'auto', 'delay']).optional(),
    hours: z.number().int().min(1).max(720).optional(),
    platforms: z
      .array(z.enum(['windows', 'macos', 'linux', 'android', 'other']))
      .max(5)
      .optional(),
    providers: z
      .array(z.enum(PanProvider).exclude(['NONE']))
      .max(9)
      .optional(),
    github: z.boolean().optional(),
    direct: z.boolean().optional(),
    listed: z.boolean().optional(),
  })
  .strict();
type Input = z.infer<typeof manifest>;
const now = () => Math.floor(Date.now() / 1000);
const terminal = ['done', 'skipped'];
const reject = (why: string): never => {
  throw new Error(why);
};
function prepare(db: Db, input: unknown) {
  const parsed = manifest.safeParse(input);
  if (!parsed.success)
    return reject(
      parsed.error.issues
        .map((i) => i.path.join('.') + ' ' + i.message)
        .join('，')
        .slice(0, 350),
    );
  const v = parsed.data;
  if (v.expires && Date.parse(v.expires) <= Date.now()) reject('授权已到期');
  if (/请填写|待确认|未知|^TODO$/i.test(v.authorization)) reject('请核对授权依据');
  const [github_owner, github_repo] = v.repo.split('/') as [string, string];
  const p = db.select().from(projects).where(eq(projects.key, v.key)).get();
  const s = db
    .select()
    .from(sites)
    .where(sql`lower(domain)=${v.domain}`)
    .get();
  if (
    p &&
    (p.github_owner?.toLowerCase() !== github_owner.toLowerCase() ||
      p.github_repo?.toLowerCase() !== github_repo.toLowerCase())
  )
    reject('仓库迁移需要人工复核');
  if (
    db.get(
      sql`select 1 from projects where lower(github_owner)=lower(${github_owner}) and lower(github_repo)=lower(${github_repo}) and key<>${v.key}`,
    )
  )
    reject('同一仓库已有其他项目');
  if (s && (s.project_id !== p?.id || s.domain !== v.domain)) reject('域名归属冲突');
  const slug = v.slug ?? s?.slug ?? v.key;
  if (s && (s.slug || v.key) !== slug) reject('禁止重绑内容目录');
  if (
    db.get(
      sql`select 1 from sites s join projects p on p.id=s.project_id where lower(coalesce(nullif(s.slug,''),p.key))=${slug} and s.id<>${s?.id ?? 0}`,
    ) ||
    (!s && existsSync(contentFilePath(slug)))
  )
    reject('内容目录已占用');
  const hosts = [
    { hostname: v.domain, host_type: 'PRIMARY' as const },
    ...v.aliases.map((hostname) => ({ hostname, host_type: 'ALIAS' as const })),
    ...(v.download_domain ? [{ hostname: v.download_domain, host_type: 'DOWNLOAD' as const }] : []),
  ];
  const names = hosts.map((h) => h.hostname);
  if (new Set(names).size !== names.length) reject('域名重复');
  const owned = s ? db.select().from(siteHosts).where(eq(siteHosts.site_id, s.id)).all() : [];
  if (owned.some((h) => h.host_type === 'PRIMARY' && h.enabled && h.hostname !== v.domain))
    reject('存在其他主域');
  if (v.download_domain && s?.download_domain && s.download_domain !== v.download_domain)
    reject('下载域名变更需人工确认');
  const additions = hosts.filter((h) => {
    const old = owned.find((o) => o.hostname === h.hostname);
    if (
      old &&
      (!old.enabled ||
        old.host_type !== h.host_type ||
        (h.host_type === 'PRIMARY' && !old.is_canonical))
    )
      reject('已有主机类型或状态冲突 ' + h.hostname);
    if (
      db.get(
        sql`select 1 from site_hosts where lower(hostname)=${h.hostname} and site_id<>${s?.id ?? 0} union all select 1 from sites where id<>${s?.id ?? 0} and ${h.hostname} in (lower(domain),lower(www_domain),lower(download_domain))`,
      )
    )
      reject('域名已占用 ' + h.hostname);
    return !old;
  });
  const state = s && contentState(db, s.id);
  if (
    state &&
    state.draft_revision_id !== state.published_revision_id &&
    state.draft_revision_id &&
    contentRevision(db, s!.id, state.draft_revision_id)?.source !== 'intake'
  )
    reject('已有未发布人工草稿');
  const policy =
    p && db.select().from(projectPolicy).where(eq(projectPolicy.project_id, p.id)).get();
  const rule =
    p && db.select().from(publicationRules).where(eq(publicationRules.project_id, p.id)).get();
  const channels = s && db.select().from(siteRules).where(eq(siteRules.site_id, s.id)).get();
  const visibility =
    s && db.select().from(directorySites).where(eq(directorySites.site_id, s.id)).get();
  const existingProviders =
    p && !policy && v.providers === undefined
      ? db
          .all<{ provider: string }>(
            sql`select distinct provider from asset_distributions where project_id=${p.id} and type='PAN' and status!='DISABLED'`,
          )
          .map((d) => d.provider)
      : [];
  const pp = {
    tier: v.tier ?? policy?.tier ?? 'normal',
    providers: [...new Set(v.providers ?? policy?.providers ?? existingProviders)],
  };
  const publication = {
    mode: v.mode ?? rule?.mode ?? (p ? ('auto' as const) : ('review' as const)),
    hours: v.hours ?? rule?.hours ?? 24,
    platforms: [...new Set(v.platforms ?? rule?.platforms ?? [])],
  };
  const flags = {
    github: v.github ?? channels?.github ?? true,
    direct: v.direct ?? channels?.direct ?? true,
    pan:
      v.providers === undefined
        ? (channels?.pan ?? pp.providers.length > 0)
        : pp.providers.length > 0,
  };
  if (!flags.direct && !flags.github) reject('至少保留一个可核验的安装包渠道');
  const listed = v.listed ?? visibility?.listed ?? false;
  const project = {
    name: v.name,
    group_name: v.group === undefined ? (p?.group_name ?? null) : v.group || null,
    authorization_note: v.authorization,
    authorization_expires_at:
      v.expires === undefined
        ? (p?.authorization_expires_at ?? null)
        : v.expires
          ? new Date(Math.floor(Date.parse(v.expires) / 1000) * 1000)
          : null,
    license_name: v.license ?? p?.license_name ?? null,
  };
  const changes: string[] = [];
  function diff(source: object | undefined, target: object) {
    for (const [k, value] of Object.entries(target))
      if (!source || !isDeepStrictEqual(Reflect.get(source, k), value)) changes.push(k);
  }
  diff(p, project);
  diff(policy, pp);
  diff(rule, publication);
  diff(channels, flags);
  diff(visibility, { listed });
  if (additions.length) changes.push('hosts');
  const stateName = !s ? 'create' : changes.length ? 'update' : 'skip';
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify([
        v,
        p?.id,
        p?.name,
        existingProviders,
        p?.group_name,
        p?.authorization_note,
        p?.authorization_expires_at,
        p?.license_name,
        s,
        owned,
        state?.version,
        policy?.providers,
        policy?.tier,
        rule,
        channels,
        visibility,
      ]),
    )
    .digest('hex');
  return {
    state: stateName,
    fingerprint,
    detail:
      (stateName === 'skip' ? '无需变更' : changes.join(', ')) +
      (additions.length
        ? ' · DNS / 证书待核对 ' + additions.map((h) => h.hostname).join('、')
        : ''),
    site_id: s?.id ?? null,
    apply(tx: Db) {
      const id =
        p?.id ??
        tx
          .insert(projects)
          .values({ ...project, key: v.key, github_owner, github_repo })
          .returning()
          .get().id;
      if (p)
        tx.update(projects)
          .set({ ...project, updated_at: new Date() })
          .where(eq(projects.id, id))
          .run();
      tx.insert(projectPolicy)
        .values({ project_id: id, ...pp, history_pending: !p })
        .onConflictDoUpdate({ target: projectPolicy.project_id, set: pp })
        .run();
      tx.insert(publicationRules)
        .values({ project_id: id, ...publication })
        .onConflictDoUpdate({ target: publicationRules.project_id, set: publication })
        .run();
      const siteId =
        s?.id ??
        tx
          .insert(sites)
          .values({
            project_id: id,
            domain: v.domain,
            slug,
            name_zh: v.name,
            status: 'DRAFT',
            download_domain: v.download_domain,
            www_domain: v.aliases.find((a) => a === 'www.' + v.domain),
            seo_json: {
              title: v.name + ' 下载与版本记录',
              description: '查看 ' + v.name + ' 的版本记录、安装包和下载说明。',
            },
          })
          .returning()
          .get().id;
      if (s && v.download_domain && !s.download_domain)
        tx.update(sites)
          .set({ download_domain: v.download_domain })
          .where(eq(sites.id, s.id))
          .run();
      for (const h of additions)
        tx.insert(siteHosts)
          .values({ ...h, site_id: siteId, is_canonical: h.host_type === 'PRIMARY', enabled: true })
          .run();
      tx.insert(siteRules)
        .values({ site_id: siteId, ...flags })
        .onConflictDoUpdate({ target: siteRules.site_id, set: flags })
        .run();
      if (p && flags.pan && pp.providers.length)
        tx.run(sql`insert into asset_distributions(project_id,type,provider,status,created_at,updated_at)
          select ${id},'PAN',j.value,'PENDING',unixepoch(),unixepoch() from json_each(${JSON.stringify(pp.providers)}) j
          where exists(select 1 from releases where project_id=${id} and status='ACTIVE' and draft=0 and prerelease=0)
          and not exists(select 1 from asset_distributions where project_id=${id} and type='PAN' and provider=j.value)`);
      tx.insert(directorySites)
        .values({ site_id: siteId, listed })
        .onConflictDoUpdate({ target: directorySites.site_id, set: { listed } })
        .run();
      if (!s) {
        const baseline = ensureContentBaseline(tx, siteId, serializeSiteContent(emptyContent));
        const draft = structuredClone(emptyContent);
        draft.home.heroTitle = v.name;
        draft.home.heroSubtitle = '版本记录与安装包';
        draft.download.intro = '请核对版本号、平台和架构后再下载 ' + v.name + '。';
        draft.about.body = '上游仓库 [GitHub](https://github.com/' + v.repo + ')';
        saveContentDraft(tx, siteId, serializeSiteContent(draft), baseline.version, 'intake');
      }
      if (!p || p.status === 'ACTIVE') enqueue(tx, id, 'auto');
      return siteId;
    },
  };
}

function duplicate(v: Input, seen: Set<string>) {
  const keys = [
    'k:' + v.key,
    'r:' + v.repo.toLowerCase(),
    's:' + (v.slug ?? v.key),
    ...[v.domain, ...v.aliases, v.download_domain].filter(Boolean).map((d) => 'h:' + d),
  ];
  if (keys.some((k) => seen.has(k))) return true;
  for (const k of keys) seen.add(k);
  return false;
}

export function preview(db: Db, inputs: unknown[], batch: string = randomUUID()) {
  const seen = new Set<string>();
  const prior = db.select().from(rows).where(eq(rows.batch, batch)).orderBy(rows.line).all();
  if (prior.length && prior.length !== inputs.length) reject('修正时请保留原清单行号与总行数');
  for (const row of prior)
    if (terminal.includes(row.state)) duplicate(manifest.parse(row.input), seen);
  const plans = inputs.map((input, i) => {
    const previous = prior[i];
    if (previous && terminal.includes(previous.state)) return previous;
    let state = 'conflict',
      detail = '',
      fingerprint = '',
      site_id: number | null = null;
    try {
      const plan = prepare(db, input);
      if (duplicate(manifest.parse(input), seen)) reject('同批清单内的项目、仓库、域名或目录重复');
      ({ state, detail, fingerprint, site_id } = plan);
    } catch (e) {
      detail = (e as Error).message;
    }
    return { batch, line: i + 1, input, state, detail, fingerprint, site_id, updated: now() };
  });
  db.transaction(
    (tx) => {
      for (const plan of plans) {
        if (terminal.includes(plan.state)) continue;
        tx.insert(rows)
          .values(plan)
          .onConflictDoUpdate({
            target: [rows.batch, rows.line],
            set: plan,
            setWhere: sql`state not in ('done','skipped','queued')`,
          })
          .run();
      }
    },
    { behavior: 'immediate' },
  );
  return batch;
}
export function confirmBatch(db: Db, batch: string, ip?: string | null) {
  return db.transaction(
    (tx) => {
      const count = tx
        .update(rows)
        .set({ state: 'queued', updated: now() })
        .where(and(eq(rows.batch, batch), inArray(rows.state, ['create', 'update', 'skip'])))
        .run().changes;
      if (count)
        writeAuditInTransaction(tx, {
          action: 'intake.confirm',
          entity_type: 'system',
          ip,
          after: { batch, count },
        });
      return count;
    },
    { behavior: 'immediate' },
  );
}
export function drainIntake(db: Db, limit = 20) {
  const pending = db
    .select({ batch: rows.batch, line: rows.line })
    .from(rows)
    .where(eq(rows.state, 'queued'))
    .orderBy(rows.updated, rows.line)
    .limit(limit)
    .all();
  for (const { batch, line } of pending) {
    const where = and(eq(rows.batch, batch), eq(rows.line, line), eq(rows.state, 'queued'));
    db.transaction(
      (tx) => {
        const row = tx.select().from(rows).where(where).get();
        if (!row) return;
        try {
          const plan = prepare(tx, row.input);
          if (plan.fingerprint !== row.fingerprint) reject('预览后数据发生变化，请重新预览');
          tx.transaction((unit) => {
            const site_id = plan.state === 'skip' ? plan.site_id! : plan.apply(unit);
            unit
              .update(rows)
              .set({ state: plan.state === 'skip' ? 'skipped' : 'done', site_id, updated: now() })
              .where(where)
              .run();
            if (plan.state !== 'skip')
              writeAuditInTransaction(unit, {
                action: 'intake.' + plan.state,
                entity_type: 'site',
                entity_id: site_id,
                after: { batch, line, changes: plan.detail },
              });
          });
        } catch (e) {
          tx.update(rows)
            .set({ state: 'failed', detail: (e as Error).message.slice(0, 350), updated: now() })
            .where(where)
            .run();
        }
      },
      { behavior: 'immediate' },
    );
  }
  return pending.length;
}

// 短事务分段执行，批次进度保存在 SQLite。Admin 重启后继续已确认的行。
export function kickIntake(db: Db) {
  const state = globalThis as typeof globalThis & { __processingIntake?: boolean };
  if (state.__processingIntake) return;
  state.__processingIntake = true;
  function tick() {
    try {
      if (drainIntake(db)) {
        setTimeout(tick, 40).unref();
        return;
      }
    } catch (error) {
      console.error('intake failed', error);
      setTimeout(tick, 5000).unref();
      return;
    }
    state.__processingIntake = false;
  }
  setTimeout(tick, 50).unref();
}
