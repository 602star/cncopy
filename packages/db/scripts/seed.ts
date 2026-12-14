import 'dotenv/config';
import { z } from 'zod';
import { AdSlotFormat, AdSlotKey, HostType, ProjectStatus, SiteStatus } from '@cncopy/shared';
import Database from 'better-sqlite3';
import { createDb, createPool, resolveDbFile } from '../src/client';
import { adSlots, projects, siteHosts, sites, settings } from '../src/schema';
import { DEFAULT_SETTINGS } from '../src/settings';

/** 标准广告位(§24.4 + spec §12.4):系统级常量,seed 预置供后台投放引用。 */
const STANDARD_AD_SLOTS: Array<{ key: AdSlotKey; name: string; height: number | null; format: AdSlotFormat }> = [
  { key: AdSlotKey.HOME_AFTER_HERO, name: '首页 Hero 下方', height: 90, format: AdSlotFormat.BANNER },
  { key: AdSlotKey.HOME_BEFORE_DOWNLOAD, name: '首页下载区上方', height: 90, format: AdSlotFormat.BANNER },
  { key: AdSlotKey.DOWNLOAD_TOP, name: '下载页顶部', height: 90, format: AdSlotFormat.BANNER },
  { key: AdSlotKey.DOWNLOAD_AFTER_CHANNELS, name: '下载渠道下方', height: 90, format: AdSlotFormat.BANNER },
  { key: AdSlotKey.RELEASE_AFTER_INFO, name: '发布详情信息下方', height: 90, format: AdSlotFormat.BANNER },
  { key: AdSlotKey.RELEASE_SIDEBAR, name: '发布详情侧栏', height: 250, format: AdSlotFormat.SKYSCRAPER },
  { key: AdSlotKey.FOOTER_PROMO, name: '页脚推广', height: 90, format: AdSlotFormat.BANNER },
  { key: AdSlotKey.FOOTER_SPONSORS, name: '页脚合作伙伴', height: null, format: AdSlotFormat.SPONSORS },
  { key: AdSlotKey.POPUP, name: '弹窗推广', height: null, format: AdSlotFormat.POPUP },
];

// seed 输入结构校验(依据计划 step-4「zod 校验 seed 输入」)。
const SeedProjectSchema = z.object({
  key: z.string().min(1),
  name: z.string().min(1),
  github_owner: z.string().nullable(),
  github_repo: z.string().nullable(),
  official_url: z.string().nullable(),
  license_name: z.string().nullable(),
  authorization_note: z.string().nullable(),
});

const SeedSiteSchema = z.object({
  domain: z.string().min(1),
  slug: z.string().min(1),
  www_domain: z.string().nullable(),
  download_domain: z.string().nullable(),
  name_zh: z.string().min(1),
});

const SeedHostSchema = z.object({
  hostname: z.string().min(1),
  host_type: z.enum([HostType.PRIMARY, HostType.ALIAS, HostType.DOWNLOAD]),
  is_canonical: z.boolean(),
});

type SeedProject = z.infer<typeof SeedProjectSchema>;
type SeedSite = z.infer<typeof SeedSiteSchema>;

interface SeedTenant {
  project: SeedProject;
  site: SeedSite;
  hosts: Array<z.infer<typeof SeedHostSchema>>;
}

/** 由 site 生成 PRIMARY / ALIAS / DOWNLOAD Host。
 *  www_domain / download_domain 可为空：为空时跳过对应 Host，而非断言为非空。 */
function hostsFor(site: SeedSite): Array<z.infer<typeof SeedHostSchema>> {
  const hosts: Array<z.infer<typeof SeedHostSchema>> = [
    SeedHostSchema.parse({ hostname: site.domain, host_type: HostType.PRIMARY, is_canonical: true }),
  ];
  if (site.www_domain) {
    hosts.push(SeedHostSchema.parse({ hostname: site.www_domain, host_type: HostType.ALIAS, is_canonical: false }));
  }
  if (site.download_domain) {
    hosts.push(SeedHostSchema.parse({ hostname: site.download_domain, host_type: HostType.DOWNLOAD, is_canonical: false }));
  }
  return hosts;
}

// 两个租户:支撑 M4 多站点/跨站隔离验收(不同 project_id、不同品牌)。
const TENANTS: SeedTenant[] = [
  {
    project: SeedProjectSchema.parse({
      key: 'demo-project',
      name: 'Demo Project',
      github_owner: 'demo-owner',
      github_repo: 'demo-repo',
      official_url: 'https://example.com',
      license_name: 'MIT',
      authorization_note: '已获官方授权(演示)',
    }),
    site: SeedSiteSchema.parse({
      domain: 'demo.example.cn',
      slug: 'demo-project',
      www_domain: 'www.demo.example.cn',
      download_domain: 'dl.demo.example.cn',
      name_zh: '演示项目中文站',
    }),
    hosts: [],
  },
  {
    project: SeedProjectSchema.parse({
      key: 'project-b',
      name: 'Project B',
      github_owner: 'project-b-owner',
      github_repo: 'project-b-repo',
      official_url: 'https://project-b.example.com',
      license_name: 'Apache-2.0',
      authorization_note: '已获官方授权(项目 B)',
    }),
    site: SeedSiteSchema.parse({
      domain: 'project-b.cn',
      slug: 'project-b',
      www_domain: 'www.project-b.cn',
      download_domain: 'dl.project-b.cn',
      name_zh: '项目 B 中文站',
    }),
    hosts: [],
  },
];

async function upsertTenant(
  db: ReturnType<typeof createDb>,
  tenant: SeedTenant,
): Promise<void> {
  const { project, site, hosts } = tenant;

  const projectRows = await db
    .insert(projects)
    .values({
      key: project.key,
      name: project.name,
      github_owner: project.github_owner,
      github_repo: project.github_repo,
      official_url: project.official_url,
      license_name: project.license_name,
      authorization_note: project.authorization_note,
      status: ProjectStatus.ACTIVE,
    })
    .onConflictDoUpdate({ target: projects.key, set: { updated_at: new Date() } })
    .returning({ id: projects.id });
  const insertedProject = projectRows[0];
  if (!insertedProject) {
    throw new Error(`seed: failed to upsert project ${project.key}`);
  }

  const siteRows = await db
    .insert(sites)
    .values({
      project_id: insertedProject.id,
      domain: site.domain,
      slug: site.slug,
      www_domain: site.www_domain,
      download_domain: site.download_domain,
      name_zh: site.name_zh,
      status: SiteStatus.ACTIVE,
    })
    .onConflictDoUpdate({ target: sites.domain, set: { updated_at: new Date() } })
    .returning({ id: sites.id });
  const insertedSite = siteRows[0];
  if (!insertedSite) {
    throw new Error(`seed: failed to upsert site ${site.domain}`);
  }

  for (const host of hosts) {
    await db
      .insert(siteHosts)
      .values({
        site_id: insertedSite.id,
        hostname: host.hostname,
        host_type: host.host_type,
        is_canonical: host.is_canonical,
        enabled: true,
      })
      .onConflictDoUpdate({
        target: siteHosts.hostname,
        set: { site_id: insertedSite.id, enabled: true },
      });
  }

  console.log(
    JSON.stringify({
      event: 'seed_tenant',
      project_key: project.key,
      project_id: insertedProject.id,
      site_id: insertedSite.id,
      host_count: hosts.length,
    }),
  );
}

async function seedAdSlots(db: ReturnType<typeof createDb>): Promise<void> {
  for (const slot of STANDARD_AD_SLOTS) {
    await db
      .insert(adSlots)
      .values({ slot_key: slot.key, name: slot.name, reserved_height: slot.height, format: slot.format })
      .onConflictDoUpdate({ target: adSlots.slot_key, set: { name: slot.name, reserved_height: slot.height, format: slot.format } });
  }
}

/** 预置系统设置默认值（仅插入缺失项，不覆盖已在线调整的值）。 */
async function seedSettings(db: ReturnType<typeof createDb>): Promise<void> {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await db
      .insert(settings)
      .values({ key, value })
      .onConflictDoNothing({ target: settings.key });
  }
}

async function main(): Promise<void> {
  for (const tenant of TENANTS) {
    if (tenant.hosts.length === 0) {
      tenant.hosts = hostsFor(tenant.site);
    }
  }

  // 本地开发便利：将 localhost / 127.0.0.1 作为 demo 租户的 PRIMARY Host，
  // 使 `pnpm dev` 后直接访问 http://localhost:3000 即可渲染（无需改 hosts 文件）。
  // is_canonical=false，保持 demo.example.cn 仍为 canonical PRIMARY（ALIAS 重定向目标）。
  const devHosts = ['localhost', '127.0.0.1'].map((hostname) =>
    SeedHostSchema.parse({ hostname, host_type: HostType.PRIMARY, is_canonical: false }),
  );
  const demo = TENANTS[0];
  if (demo) demo.hosts.push(...devHosts);

  if (process.argv.includes('--if-empty')) {
    const probe = new Database(resolveDbFile(), { readonly: true, fileMustExist: true });
    try {
      if (probe.prepare('SELECT 1 FROM projects LIMIT 1').get()) {
        console.log('Database already contains projects, skipping demo seed.');
        return;
      }
    } finally {
      probe.close();
    }
  }

  const pool = createPool();
  const db = createDb(pool);
  try {
    for (const tenant of TENANTS) {
      await upsertTenant(db, tenant);
    }
    await seedAdSlots(db);
    await seedSettings(db);
    console.log(
      JSON.stringify({ event: 'seed_completed', tenant_count: TENANTS.length, ad_slot_count: STANDARD_AD_SLOTS.length, settings_count: Object.keys(DEFAULT_SETTINGS).length }),
    );
  } finally {
    pool.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
