import { parseSiteBundle } from './validate';
import { isDeepStrictEqual } from 'node:util';
import { contentRevision, contentState, publicationRules, eq } from '@cncopy/db';
import {
  projects,
  siteHosts,
  sites,
  ensureContentBaseline,
  saveContentDraft,
  publishContentDraft,
  type Db,
} from '@cncopy/db';
import { ProjectStatus, SiteStatus } from '@cncopy/shared';
import { contentSlug } from './io';
import type { SiteBundle } from './schema';
import { serializeSiteContent } from './content';
import { readSiteContentFile } from './io';
import { syncPublishedContentFile } from './workflow';

/**
 * 导入站点定义包:按自然键幂等 upsert 到控制库并写回内容文件,「导入即可建站」。
 *
 * 幂等/冲突语义(§4.2 / §4.3):
 *  - project 自然键 key;site 自然键 domain(+slug);host 自然键 hostname。
 *  - onConflict='error'(默认):key/domain/slug 已存在即中止,无部分写入。
 *  - onConflict='update':覆盖可编辑字段;status 保留现有值。
 *  - 新站默认 DRAFT(不自动上线);hosts 始终 upsert(不删除未列出 host)。
 *  - DB 写入单事务;内容文件在提交后写入(文件写失败可幂等重跑)。
 */

export type OnConflictMode = 'error' | 'update';

export interface ImportSiteBundleOptions {
  onConflict?: OnConflictMode;
}

export interface ImportSiteBundleResult {
  site_id: number;
  project_id: number;
  domain: string;
  slug: string | null;
  created_project: boolean;
  created_site: boolean;
}

export class SiteBundleConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SiteBundleConflictError';
  }
}

export class SiteBundleImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SiteBundleImportError';
  }
}

export function importSiteBundle(
  db: Db,
  bundle: SiteBundle,
  opts: ImportSiteBundleOptions = {},
): ImportSiteBundleResult {
  bundle = parseSiteBundle(bundle);
  const onConflict = opts.onConflict ?? 'error';

  const result = db.transaction(
    (tx) => {
      // --- 冲突预检(先于任何写入,保证 error 模式无部分写入) ---
      const existingProject = tx
        .select()
        .from(projects)
        .where(eq(projects.key, bundle.project.key))
        .get();
      if (existingProject && onConflict === 'error') {
        throw new SiteBundleConflictError(`project.key "${bundle.project.key}" 已存在`);
      }

      const existingSite = tx
        .select()
        .from(sites)
        .where(eq(sites.domain, bundle.site.domain))
        .get();
      if (existingSite && onConflict === 'error') {
        throw new SiteBundleConflictError(`site.domain "${bundle.site.domain}" 已存在`);
      }

      const conflict = (message: string): never => {
        throw new SiteBundleConflictError(message);
      };
      if (existingSite && existingSite.project_id !== existingProject?.id)
        conflict('站点已归属其他项目，禁止重新绑定');
      if (
        existingProject &&
        (existingProject.github_owner !== bundle.project.github_owner ||
          existingProject.github_repo !== bundle.project.github_repo)
      )
        conflict('仓库变更需要人工复核');
      const slugKey = contentSlug(bundle.site.slug, bundle.project.key);
      if (existingSite && contentSlug(existingSite.slug, bundle.project.key) !== slugKey)
        conflict('内容目录变更需要人工复核');
      const names = new Set([
        bundle.site.domain,
        bundle.site.www_domain,
        bundle.site.download_domain,
        ...bundle.hosts.map((h) => h.hostname),
      ]);
      for (const row of tx
        .select({ site: sites, key: projects.key })
        .from(sites)
        .innerJoin(projects, eq(sites.project_id, projects.id))
        .all()) {
        if (row.site.id === existingSite?.id) continue;
        if (contentSlug(row.site.slug, row.key) === slugKey) conflict('内容目录已被其他站点使用');
        if (
          [row.site.domain, row.site.www_domain, row.site.download_domain].some(
            (v) => v && names.has(v.toLowerCase()),
          )
        )
          conflict('域名已被其他站点占用');
      }
      for (const host of tx.select().from(siteHosts).all()) {
        if (host.site_id !== existingSite?.id && names.has(host.hostname.toLowerCase()))
          conflict('主机已归属其他站点');
        if (
          host.site_id === existingSite?.id &&
          host.host_type === 'PRIMARY' &&
          host.enabled &&
          host.hostname !== bundle.site.domain &&
          !bundle.hosts.some((h) => h.hostname === host.hostname)
        )
          conflict('现有主域与导入不一致');
      }
      const changed = (row: object, patch: object) =>
        Object.entries(patch).some(([k, v]) => !isDeepStrictEqual(Reflect.get(row, k), v));
      if (bundle.site.slug) {
        const slugOwner = tx
          .select({ id: sites.id })
          .from(sites)
          .where(eq(sites.slug, bundle.site.slug))
          .get();
        if (slugOwner && slugOwner.id !== existingSite?.id) {
          throw new SiteBundleConflictError(`site.slug "${bundle.site.slug}" 已被其它站点占用`);
        }
      }

      // --- 写 project ---
      const projectExpiresAt = bundle.project.authorization_expires_at
        ? new Date(bundle.project.authorization_expires_at)
        : null;
      const projectCommon = {
        name: bundle.project.name,
        github_owner: bundle.project.github_owner,
        github_repo: bundle.project.github_repo,
        official_url: bundle.project.official_url,
        license_name: bundle.project.license_name,
        authorization_expires_at: projectExpiresAt,
        authorization_note: bundle.project.authorization_note,
        github_visibility: bundle.project.github_visibility,
        source_auth_mode: bundle.project.source_auth_mode,
      };

      let projectId: number;
      let createdProject = false;
      if (existingProject) {
        if (changed(existingProject, projectCommon))
          tx.update(projects)
            .set({ ...projectCommon, updated_at: new Date() })
            .where(eq(projects.id, existingProject.id))
            .run();
        projectId = existingProject.id;
      } else {
        const inserted = tx
          .insert(projects)
          .values({ ...projectCommon, key: bundle.project.key, status: ProjectStatus.ACTIVE })
          .returning({ id: projects.id })
          .get();
        if (!inserted) throw new SiteBundleImportError('import: 插入 project 失败');
        projectId = inserted.id;
        tx.insert(publicationRules)
          .values({ project_id: projectId, mode: 'review', hours: 24 })
          .run();
        createdProject = true;
      }

      // --- 写 site ---
      const siteCommon = {
        www_domain: bundle.site.www_domain,
        download_domain: bundle.site.download_domain,
        slug: bundle.site.slug,
        name_zh: bundle.site.name_zh,
        brand_name: bundle.site.brand_name,
        locale: bundle.site.locale,
        logo_url: bundle.site.logo_url,
        theme_json: bundle.site.theme,
        seo_json: bundle.site.seo,
        analytics_json: bundle.site.analytics,
      };

      let siteId: number;
      let createdSite = false;
      if (existingSite) {
        // update 模式:覆盖可编辑字段,保留现有 status。
        if (changed(existingSite, siteCommon))
          tx.update(sites)
            .set({ ...siteCommon, updated_at: new Date() })
            .where(eq(sites.id, existingSite.id))
            .run();
        siteId = existingSite.id;
      } else {
        // 新站默认 DRAFT,不自动上线。
        const inserted = tx
          .insert(sites)
          .values({
            ...siteCommon,
            project_id: projectId,
            domain: bundle.site.domain,
            status: SiteStatus.DRAFT,
          })
          .returning({ id: sites.id })
          .get();
        if (!inserted) throw new SiteBundleImportError('import: 插入 site 失败');
        siteId = inserted.id;
        createdSite = true;
      }

      // --- 写 hosts(校验域名归属，禁止静默劫持其他站点已占用的 hostname) ---
      for (const host of bundle.hosts) {
        const existingHost = tx
          .select()
          .from(siteHosts)
          .where(eq(siteHosts.hostname, host.hostname))
          .limit(1)
          .get();
        if (existingHost && existingHost.site_id !== siteId) {
          throw new SiteBundleImportError(
            `import: 域名 "${host.hostname}" 已被站点 #${existingHost.site_id} 占用`,
          );
        }
        if (existingHost && !changed(existingHost, host)) continue;
        tx.insert(siteHosts)
          .values({
            site_id: siteId,
            hostname: host.hostname,
            host_type: host.host_type,
            is_canonical: host.is_canonical,
            enabled: host.enabled,
          })
          .onConflictDoUpdate({
            target: siteHosts.hostname,
            set: {
              site_id: siteId,
              host_type: host.host_type,
              is_canonical: host.is_canonical,
              enabled: host.enabled,
            },
          })
          .run();
      }

      const slug = contentSlug(bundle.site.slug, bundle.project.key);
      const baseline = ensureContentBaseline(
        tx,
        siteId,
        serializeSiteContent(readSiteContentFile(slug)),
      );
      const incoming = serializeSiteContent(bundle.content);
      const current = baseline.draft_revision_id
        ? contentRevision(tx, siteId, baseline.draft_revision_id)
        : null;
      if (
        current &&
        current.content_json !== baseline.content_json &&
        current.content_json !== incoming
      )
        conflict('存在未发布的内容草稿，请先处理');
      const draft =
        (current?.content_json ?? baseline.content_json) === incoming
          ? baseline
          : saveContentDraft(tx, siteId, incoming, baseline.version, 'import');
      // 新站没有线上访客，可初始化正式内容；已有站点导入仅生成草稿。
      if (createdSite) publishContentDraft(tx, siteId, draft.draft_revision_id!, draft.version);
      return {
        site_id: siteId,
        project_id: projectId,
        domain: bundle.site.domain,
        slug: bundle.site.slug,
        created_project: createdProject,
        created_site: createdSite,
      };
    },
    { behavior: 'immediate' },
  );

  // DB 已提交后写内容文件;文件写失败可由调用方幂等重跑(DB 已落库)。
  const slug = contentSlug(result.slug, bundle.project.key);
  if (result.created_site || contentState(db, result.site_id)?.file_sync_pending)
    syncPublishedContentFile(db, result.site_id, slug);

  return result;
}
