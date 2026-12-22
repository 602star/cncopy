import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  count,
  createDb,
  eq,
  projectClassifications,
  projects,
  siteHosts,
  sites,
  sql,
} from '@cncopy/db';
import { readServiceUsage } from '@cncopy/observability';
import { SESSION_COOKIE, verifySession } from '@/lib/auth';
import { getPool } from '@/lib/db';
import { getDashboardOverview } from '@/lib/dashboard';
import { getActiveDemoSite } from '@/lib/demo-site';
import { workRelease } from '@/lib/fleet';
import { projectColumns } from '@/lib/project-columns';

/** 将服务端查询结果归一化为纯 JSON 对象（Date → ISO 字符串），与客户端 fetch 返回结构完全一致。 */
function toPlainJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 服务端页面级鉴权兜底（与 (admin)/layout.tsx 双重校验，按会话隔离）。 */
export async function requireAdminSession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!(await verifySession(token))) {
    redirect('/login');
  }
}

export async function loadDashboardInitialData() {
  await requireAdminSession();
  const pool = getPool();
  const db = createDb(pool);
  const [overview, fleet] = await Promise.all([
    getDashboardOverview(db),
    Promise.resolve(loadFleetWorkSync(db)),
  ]);
  const dashboard = {
    ...overview,
    services: readServiceUsage(pool),
    demoSite: getActiveDemoSite(),
  };
  return toPlainJson({ dashboard, fleet });
}

function loadFleetWorkSync(db: ReturnType<typeof createDb>) {
  const size = 20;
  const where = sql`from work_items w join projects p on p.id=w.project_id left join project_policy t on t.project_id=p.id
 where w.resolved is null`;
  const counts = db.all(sql`select w.kind,count(*) n ${where} group by w.kind`);
  const list = db.all(
    sql`select w.*,${workRelease} release_id,p.key,p.name,p.group_name,t.tier,(select group_concat(domain,', ') from sites where project_id=p.id and status!='DISABLED') domains
 ${where} order by case t.tier when 'priority' then 0 when 'low' then 2 else 1 end,w.opened,w.project_id,w.kind limit ${size} offset 0`,
  );
  const groups = db.all(
    sql`select group_name name,count(*) n from projects where group_name is not null group by group_name order by group_name`,
  );
  return { counts, list, groups, size };
}

export async function loadProjectsInitialData() {
  await requireAdminSession();
  const db = createDb(getPool());
  const data = db.transaction((tx) => {
    const list = tx.select().from(projects).orderBy(projects.id).all();
    const classifications = tx.select().from(projectClassifications).all();
    const counts = tx
      .select({
        project_id: sites.project_id,
        site_count: sql<number>`count(distinct ${sites.id})`,
        host_count: count(siteHosts.id),
      })
      .from(sites)
      .leftJoin(siteHosts, eq(siteHosts.site_id, sites.id))
      .groupBy(sites.project_id)
      .all();
    const usage = new Map(counts.map((row) => [row.project_id, row]));
    return {
      classifications,
      projects: list.map((p) => ({
        ...p,
        site_count: usage.get(p.id)?.site_count ?? 0,
        host_count: usage.get(p.id)?.host_count ?? 0,
      })),
    };
  });
  return toPlainJson(data);
}

export async function loadSitesInitialData() {
  await requireAdminSession();
  const db = createDb(getPool());
  const list = db.select().from(sites).orderBy(sites.id).all();
  const summaries = db.select(projectColumns).from(projects).orderBy(projects.id).all();
  return toPlainJson({
    sites: list,
    projects: summaries,
    demoSite: getActiveDemoSite(),
  });
}

export async function loadHostsInitialData() {
  await requireAdminSession();
  const db = createDb(getPool());
  const hostList = db.select().from(siteHosts).orderBy(siteHosts.id).all();
  const siteOptionsList = db
    .select({
      id: sites.id,
      project_id: sites.project_id,
      name_zh: sites.name_zh,
      domain: sites.domain,
      brand_name: sites.brand_name,
      slug: sites.slug,
      www_domain: sites.www_domain,
      download_domain: sites.download_domain,
    })
    .from(sites)
    .orderBy(sites.id)
    .all();
  const projectList = db.select(projectColumns).from(projects).orderBy(projects.id).all();
  return toPlainJson({
    hosts: hostList,
    directory: {
      sites: siteOptionsList,
      projects: projectList,
    },
  });
}
